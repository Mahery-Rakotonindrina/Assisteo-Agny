import type { NextApiRequest, NextApiResponse } from "next";
import { AnalysisError } from "@/lib/ai/errors";
import { mockForwarderDetail, mockForwarderList } from "@/lib/ai/mock";
import { activeProvider, readForwarderPage } from "@/lib/ai/provider";
import { ForwarderScanRequestSchema, InstallIdSchema, type AiLocale, installIdHeader, type ForwarderReading, type ForwarderScanResponse, type TrialState } from "@/lib/ai/schema";
import { applyCors, clientIp, sendError } from "@/lib/server/http";
import { effectiveLocale } from "@/lib/localeAccess";
import { limitsFor, resolvePlan } from "@/lib/server/plan";
import { rateLimit } from "@/lib/server/rateLimit";
import { reportError } from "@/lib/server/reportError";
import { track } from "@/lib/server/stats";
import {
  countServerCall,
  releasePlanScan,
  releaseServerCall,
  releaseTrialAiCall,
  releaseTrialScan,
  reservePlanScan,
  reserveServerCall,
  reserveTrialAiCall,
  reserveTrialScan,
  type TrialSubject,
} from "@/lib/server/trialStore";

export const config = {
  // A resized JPEG is usually < 1 MB, but leave room for the 5 MB image cap.
  api: { bodyParser: { sizeLimit: "7mb" } },
  maxDuration: 60,
};

const DEMO_LATENCY_MS = 1200;

// Demo mode: each device gets the list first, then the detail, in turn (the
// two screenshots of the owner's forwarder), whatever the photo.
const demoTurns = new Map<string, number>();
function demoReading(device: string, locale: AiLocale): ForwarderReading {
  const turn = demoTurns.get(device) ?? 0;
  demoTurns.set(device, turn + 1);
  return turn % 2 === 0 ? mockForwarderList(locale) : mockForwarderDetail(locale);
}

/**
 * "Mes colis": a freight forwarder's tracking page read by the AI, to update
 * the parcels followed. Its own small schema (never the scan's). Counts as one
 * scan like any other: the month's scans of a plan, else one of the free trial's,
 * given back when the reading fails. A page with several parcels is a plan
 * feature (multiPage, like several parcel screenshots at once): without it,
 * only the first parcel is kept. The photo is read and forgotten.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse<ForwarderScanResponse | unknown>) {
  if (applyCors(req, res, ["POST"])) return;
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return sendError(res, 405, "method_not_allowed", "Use POST.");
  }

  // The scans' own limit: a forwarder page is a scan.
  const burst = await rateLimit(`analyze:${clientIp(req)}`, 12, 60_000);
  if (!burst.ok) {
    res.setHeader("Retry-After", String(burst.retryAfterS));
    return sendError(res, 429, "rate_limited", "Too many scans, try again in a moment.");
  }

  const parsed = ForwarderScanRequestSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "invalid_request", parsed.error.issues[0]?.message ?? "Invalid request.");
  const installId = InstallIdSchema.safeParse(req.headers[installIdHeader]);

  // Demo mode (no AI key on the server): the sample pages, like the demo scans (the app applies the plan).
  if (activeProvider === "demo") {
    await new Promise((resolve) => setTimeout(resolve, DEMO_LATENCY_MS));
    const reading = demoReading(installId.data ?? clientIp(req), parsed.data.locale);
    return res.status(200).json({ reading, model: "demo", demo: true } satisfies ForwarderScanResponse);
  }

  const { account, current, features, quotas, onTrial } = await resolvePlan(req);
  // Malagasy is a plan feature: without it the AI answers in French.
  parsed.data.locale = effectiveLocale(parsed.data.locale, (feature) => features.has(feature));

  // A subscriber spends one of the month's scans, anyone else one of the free trial's.
  const ip = clientIp(req);
  let quota: TrialState | null = null;
  let planScan: string | null = null;
  let trialSubject: TrialSubject | null = null;
  let trialAi = false;
  if (current.plan !== "free" && account) {
    const { scans } = await limitsFor(current.plan, undefined, quotas, features);
    quota = await reservePlanScan(account.id, scans);
    if (!quota) {
      await track({ type: "error", route: "forwarder", code: "plan_limit" });
      return sendError(res, 403, "plan_limit", "This month's scans are used up.");
    }
    planScan = account.id;
    // A Premium trial's calls share a daily cap of their own.
    if (onTrial) {
      if (!(await reserveTrialAiCall())) {
        await releasePlanScan(account.id).catch(() => undefined);
        return sendError(res, 503, "server_busy", "The trial's AI has reached today's limit: come back tomorrow.");
      }
      trialAi = true;
    }
    await countServerCall();
  } else {
    if (!installId.success) return sendError(res, 400, "invalid_request", "Missing install id: update the app.");
    trialSubject = { installId: installId.data, userId: account?.id ?? null };
    quota = await reserveTrialScan(trialSubject, ip);
    if (!quota) {
      await track({ type: "error", route: "forwarder", code: "trial_exhausted" });
      return sendError(res, 403, "trial_exhausted", "The free trial is over: choose a plan to continue.");
    }
    if (!(await reserveServerCall())) {
      await releaseTrialScan(trialSubject, ip).catch(() => undefined);
      return sendError(res, 503, "server_busy", "The free AI has reached today's limit: come back tomorrow.");
    }
  }

  const abort = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) abort.abort();
  });

  try {
    const { reading, model, usage } = await readForwarderPage(parsed.data, abort.signal);
    if (usage) await track({ type: "ai", kind: "forwarder", model, ...usage });
    // Several parcels at once is a plan feature: the first one only, otherwise.
    const truncated = reading.parcels.length > 1 && !features.has("multiPage");
    const kept = truncated ? { ...reading, parcels: reading.parcels.slice(0, 1) } : reading;
    return res.status(200).json({ reading: kept, model, demo: false, quota, ...(truncated && { truncated }) } satisfies ForwarderScanResponse);
  } catch (error) {
    // The caller hung up: the AI may already have been billed, so nothing is given back.
    if (abort.signal.aborted) return;
    // A reading that failed on the provider's side gives the scan back.
    await Promise.all([
      planScan ? releasePlanScan(planScan) : trialSubject ? releaseTrialScan(trialSubject, ip) : undefined,
      releaseServerCall(),
      trialAi && releaseTrialAiCall(),
    ]).catch(() => undefined);
    await track({ type: "error", route: "forwarder", code: error instanceof AnalysisError ? error.code : "upstream_error" });
    if (error instanceof AnalysisError) {
      if (error.code === "invalid_key") return sendError(res, 503, "unavailable", "The AI service is not configured correctly.");
      if (error.status >= 500) {
        console.error(`[forwarder:${activeProvider}]`, error.message);
        await reportError(error, { route: "forwarder", engine: activeProvider, code: error.code });
      }
      return sendError(res, error.status, error.code, error.message);
    }
    console.error("[forwarder] unexpected", error instanceof Error ? error.message : error);
    await reportError(error, { route: "forwarder", kind: "unexpected" });
    return sendError(res, 500, "upstream_error", "Something went wrong.");
  }
}
