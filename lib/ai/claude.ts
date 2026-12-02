import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { AnalysisError } from "./errors";
import {
  askSystemPrompt,
  buildForwarderPrompt,
  buildLoanScanPrompt,
  buildObjectAdPrompt,
  buildStatementPrompt,
  buildSummaryPrompt,
  buildUserPrompt,
  firstAskText,
  buildPlantDiagnosisPrompt,
  PLANT_DIAGNOSIS_SYSTEM_PROMPT,
  isReadTask,
  FORWARDER_SYSTEM_PROMPT,
  LOAN_SCAN_SYSTEM_PROMPT,
  OBJECT_AD_SYSTEM_PROMPT,
  STATEMENT_SYSTEM_PROMPT,
  SUMMARY_SYSTEM_PROMPT,
  SYSTEM_PROMPT,
} from "./prompt";
import {
  AnalysisSchema,
  ExpenseSummarySchema,
  PlantDiagnosisSchema,
  type PlantDiagnosis,
  type PlantDiagnosisRequest,
  imagesOf,
  ForwarderReadingSchema,
  LoanReadingSchema,
  ObjectAdSchema,
  StatementSchema,
  type Analysis,
  type AnalyzeRequest,
  type AskRequest,
  type ExpenseSummary,
  type ExpenseSummaryRequest,
  type ForwarderReading,
  type ForwarderScanRequest,
  type LoanReading,
  type LoanScanRequest,
  type ObjectAd,
  type ObjectAdRequest,
  type PageImage,
  type Statement,
  type StatementRequest,
} from "./schema";

const imageBlock = (page: PageImage) => ({ type: "image" as const, source: { type: "base64" as const, media_type: page.mediaType, data: page.image } });

export const CLAUDE_MODEL = process.env.ANTHROPIC_MODEL ?? "claude-opus-5-5";

const effort = (["low", "medium", "high"] as const).find((level) => level === process.env.AI_EFFORT) ?? "medium";

// Users can name any Claude model, so only send what that model accepts:
// `effort` exists on Opus 4.5+, Sonnet 4.6+ and Fable/Mythos; server-side
// fallbacks ("default" form) on the Opus 5, Fable 5, Mythos 5 and Sonnet 5.5 lines.
const supportsEffort = (model: string) => /^claude-(opus-(4-[5-9]|5)|sonnet-(4-6|5)|fable|mythos)/.test(model);
const supportsFallbacks = (model: string) => /^claude-(opus-5|fable-5|mythos-5|sonnet-5-5)/.test(model);

/** Tokens an AI call used (to know what the server's key costs). */
export type AiUsage = { inputTokens: number; outputTokens: number };

export type EngineOptions = {
  /** A key supplied by the user for this request only. */
  apiKey?: string;
  model?: string;
  /** A deep analysis: a bigger model, given more time. */
  deep?: boolean;
  /** OpenAI-compatible APIs only. */
  baseUrl?: string;
};

let serverClient: Anthropic | null = null;
function getClient(apiKey?: string) {
  if (apiKey) return new Anthropic({ apiKey, timeout: 60_000, maxRetries: 1 });
  serverClient ??= new Anthropic({ timeout: 60_000, maxRetries: 1 });
  return serverClient;
}

export async function analyzeWithClaude(
  input: AnalyzeRequest,
  signal?: AbortSignal,
  options: EngineOptions = {},
): Promise<{ analysis: Analysis; model: string; usage?: AiUsage }> {
  const model = options.model ?? CLAUDE_MODEL;
  let response;
  try {
    response = await getClient(options.apiKey).beta.messages.parse(
      {
        model,
        max_tokens: 16000,
        // On a safety decline, let the API re-run the request on its recommended
        // fallback model instead of returning a refusal straight away.
        ...(supportsFallbacks(model) && { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
        output_config: {
          ...(supportsEffort(model) && { effort }),
          format: betaZodOutputFormat(AnalysisSchema),
        },
        system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [
          {
            role: "user",
            content: [
              ...imagesOf(input).map(imageBlock),
              { type: "text", text: buildUserPrompt(input.mode, input.locale, imagesOf(input).length) },
            ],
          },
        ],
      },
      { signal },
    );
  } catch (error) {
    throw toAnalysisError(error, model);
  }

  if (response.stop_reason === "refusal") {
    throw new AnalysisError("refused", 422, response.stop_details?.explanation ?? "The model declined this image.");
  }
  if (response.stop_reason === "max_tokens" || !response.parsed_output) {
    throw new AnalysisError("upstream_error", 502, `Unusable model output (stop_reason: ${response.stop_reason}).`);
  }

  return { analysis: response.parsed_output, model: response.model, usage: claudeUsage(response.usage) };
}

/** "Mes dépenses": the month's review from its totals (low effort: a short text task). */
export async function summarizeWithClaude(input: ExpenseSummaryRequest, signal?: AbortSignal): Promise<{ summary: ExpenseSummary; model: string; usage?: AiUsage }> {
  const model = process.env.ANTHROPIC_SUMMARY_MODEL ?? CLAUDE_MODEL;
  let response;
  try {
    response = await getClient().beta.messages.parse(
      {
        model,
        max_tokens: 4000,
        ...(supportsFallbacks(model) && { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
        output_config: {
          ...(supportsEffort(model) && { effort: "low" as const }),
          format: betaZodOutputFormat(ExpenseSummarySchema),
        },
        system: [{ type: "text", text: SUMMARY_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: buildSummaryPrompt(input) }],
      },
      { signal },
    );
  } catch (error) {
    throw toAnalysisError(error, model);
  }
  if (response.stop_reason === "refusal") {
    throw new AnalysisError("refused", 422, response.stop_details?.explanation ?? "The model declined this review.");
  }
  if (response.stop_reason === "max_tokens" || !response.parsed_output) {
    throw new AnalysisError("upstream_error", 502, `Unusable model output (stop_reason: ${response.stop_reason}).`);
  }
  return { summary: response.parsed_output, model: response.model, usage: claudeUsage(response.usage) };
}

/** "Mes dépenses": every operation of a statement (screenshots or a PDF), on the server's key. */
export async function readStatementWithClaude(input: StatementRequest, signal?: AbortSignal): Promise<{ statement: Statement; model: string; usage?: AiUsage }> {
  const model = CLAUDE_MODEL;
  const files = input.pdf
    ? [{ type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: input.pdf } }]
    : (input.pages ?? []).map(imageBlock);
  let response;
  try {
    response = await getClient().beta.messages.parse(
      {
        model,
        max_tokens: 32000,
        ...(supportsFallbacks(model) && { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
        output_config: {
          ...(supportsEffort(model) && { effort: "low" as const }),
          format: betaZodOutputFormat(StatementSchema),
        },
        system: [{ type: "text", text: STATEMENT_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: [...files, { type: "text", text: buildStatementPrompt(input) }] }],
      },
      { signal },
    );
  } catch (error) {
    throw toAnalysisError(error, model);
  }
  if (response.stop_reason === "refusal") {
    throw new AnalysisError("refused", 422, response.stop_details?.explanation ?? "The model declined this statement.");
  }
  if (response.stop_reason === "max_tokens" || !response.parsed_output) {
    throw new AnalysisError("upstream_error", 502, `Unusable model output (stop_reason: ${response.stop_reason}).`);
  }
  return { statement: response.parsed_output, model: response.model, usage: claudeUsage(response.usage) };
}

/** "Mes plantes": what is wrong with a plant, from its photo. */
export async function diagnosePlantWithClaude(input: PlantDiagnosisRequest, signal?: AbortSignal): Promise<{ diagnosis: PlantDiagnosis; model: string; usage?: AiUsage }> {
  const model = CLAUDE_MODEL;
  let response;
  try {
    response = await getClient().beta.messages.parse(
      {
        model,
        max_tokens: 3000,
        ...(supportsFallbacks(model) && { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
        output_config: {
          ...(supportsEffort(model) && { effort: "low" as const }),
          format: betaZodOutputFormat(PlantDiagnosisSchema),
        },
        system: [{ type: "text", text: PLANT_DIAGNOSIS_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: [imageBlock(input), { type: "text", text: buildPlantDiagnosisPrompt(input) }] }],
      },
      { signal },
    );
  } catch (error) {
    throw toAnalysisError(error, model);
  }
  if (response.stop_reason === "refusal") {
    throw new AnalysisError("refused", 422, response.stop_details?.explanation ?? "The model declined this photo.");
  }
  if (response.stop_reason === "max_tokens" || !response.parsed_output) {
    throw new AnalysisError("upstream_error", 502, `Unusable model output (stop_reason: ${response.stop_reason}).`);
  }
  return { diagnosis: response.parsed_output, model: response.model, usage: claudeUsage(response.usage) };
}

/** "Prêts": a debt acknowledgment read from its photo (low effort: a reading task). */
export async function readLoanWithClaude(input: LoanScanRequest, signal?: AbortSignal): Promise<{ reading: LoanReading; model: string; usage?: AiUsage }> {
  const model = CLAUDE_MODEL;
  let response;
  try {
    response = await getClient().beta.messages.parse(
      {
        model,
        max_tokens: 4000,
        ...(supportsFallbacks(model) && { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
        output_config: {
          ...(supportsEffort(model) && { effort: "low" as const }),
          format: betaZodOutputFormat(LoanReadingSchema),
        },
        system: [{ type: "text", text: LOAN_SCAN_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: [imageBlock(input), { type: "text", text: buildLoanScanPrompt(input.locale) }] }],
      },
      { signal },
    );
  } catch (error) {
    throw toAnalysisError(error, model);
  }
  if (response.stop_reason === "refusal") {
    throw new AnalysisError("refused", 422, response.stop_details?.explanation ?? "The model declined this document.");
  }
  if (response.stop_reason === "max_tokens" || !response.parsed_output) {
    throw new AnalysisError("upstream_error", 502, `Unusable model output (stop_reason: ${response.stop_reason}).`);
  }
  return { reading: response.parsed_output, model: response.model, usage: claudeUsage(response.usage) };
}

/** "Mes colis": a forwarder's tracking page read from its screenshot (low effort: a reading task). */
export async function readForwarderWithClaude(input: ForwarderScanRequest, signal?: AbortSignal): Promise<{ reading: ForwarderReading; model: string; usage?: AiUsage }> {
  const model = CLAUDE_MODEL;
  let response;
  try {
    response = await getClient().beta.messages.parse(
      {
        model,
        max_tokens: 4000,
        ...(supportsFallbacks(model) && { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
        output_config: {
          ...(supportsEffort(model) && { effort: "low" as const }),
          format: betaZodOutputFormat(ForwarderReadingSchema),
        },
        system: [{ type: "text", text: FORWARDER_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: [imageBlock(input), { type: "text", text: buildForwarderPrompt(input.locale) }] }],
      },
      { signal },
    );
  } catch (error) {
    throw toAnalysisError(error, model);
  }
  if (response.stop_reason === "refusal") {
    throw new AnalysisError("refused", 422, response.stop_details?.explanation ?? "The model declined this page.");
  }
  if (response.stop_reason === "max_tokens" || !response.parsed_output) {
    throw new AnalysisError("upstream_error", 502, `Unusable model output (stop_reason: ${response.stop_reason}).`);
  }
  return { reading: response.parsed_output, model: response.model, usage: claudeUsage(response.usage) };
}

/** Selling an object: the classified ad from its photo and analysis (low effort: a short writing task). */
export async function writeAdWithClaude(input: ObjectAdRequest & { analysis: Analysis }, signal?: AbortSignal): Promise<{ ad: ObjectAd; model: string; usage?: AiUsage }> {
  const model = CLAUDE_MODEL;
  let response;
  try {
    response = await getClient().beta.messages.parse(
      {
        model,
        max_tokens: 3000,
        ...(supportsFallbacks(model) && { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
        output_config: {
          ...(supportsEffort(model) && { effort: "low" as const }),
          format: betaZodOutputFormat(ObjectAdSchema),
        },
        system: [{ type: "text", text: OBJECT_AD_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: [imageBlock(input), { type: "text", text: buildObjectAdPrompt(input, input.analysis) }] }],
      },
      { signal },
    );
  } catch (error) {
    throw toAnalysisError(error, model);
  }
  if (response.stop_reason === "refusal") {
    throw new AnalysisError("refused", 422, response.stop_details?.explanation ?? "The model declined this ad.");
  }
  if (response.stop_reason === "max_tokens" || !response.parsed_output) {
    throw new AnalysisError("upstream_error", 502, `Unusable model output (stop_reason: ${response.stop_reason}).`);
  }
  return { ad: response.parsed_output, model: response.model, usage: claudeUsage(response.usage) };
}

/** Cheapest call that proves a key works and its account has credit. */
export async function verifyClaudeKey(apiKey: string, model: string) {
  try {
    await getClient(apiKey).messages.create({
      model,
      max_tokens: 64,
      ...(supportsEffort(model) && { output_config: { effort: "low" as const } }),
      messages: [{ role: "user", content: "Reply with OK." }],
    });
  } catch (error) {
    throw toAnalysisError(error, model);
  }
}

/** Answers a follow-up question about a scan; the photo goes with the first question. */
export async function askWithClaude(
  input: AskRequest,
  signal?: AbortSignal,
  options: EngineOptions = {},
): Promise<{ answer: string; model: string; usage?: AiUsage }> {
  const model = options.model ?? CLAUDE_MODEL;
  const messages: Anthropic.Beta.BetaMessageParam[] = input.messages.map((message, index) =>
    index === 0
      ? {
          role: "user",
          content: [
            ...imagesOf(input).map(imageBlock),
            { type: "text", text: firstAskText(input, message.content) },
          ],
        }
      : { role: message.role, content: message.content },
  );

  let response;
  try {
    response = await getClient(options.apiKey).beta.messages.create(
      {
        model,
        // The full text of a long document needs more room than a reply.
        max_tokens: isReadTask(input.task) ? 16000 : 4000,
        ...(supportsFallbacks(model) && { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
        // Conversation replies favour speed over depth.
        ...(supportsEffort(model) && { output_config: { effort: "low" as const } }),
        system: [{ type: "text", text: askSystemPrompt(input.task), cache_control: { type: "ephemeral" } }],
        messages,
      },
      { signal },
    );
  } catch (error) {
    throw toAnalysisError(error, model);
  }

  if (response.stop_reason === "refusal") {
    throw new AnalysisError("refused", 422, response.stop_details?.explanation ?? "The model declined this question.");
  }
  const answer = response.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("")
    .trim();
  if (!answer) throw new AnalysisError("upstream_error", 502, `Empty answer (stop_reason: ${response.stop_reason}).`);
  return { answer, model: response.model, usage: claudeUsage(response.usage) };
}

export async function listClaudeModels(apiKey: string) {
  try {
    const ids: string[] = [];
    for await (const model of getClient(apiKey).models.list({ limit: 100 })) ids.push(model.id);
    return ids;
  } catch (error) {
    throw toAnalysisError(error, "");
  }
}

function toAnalysisError(error: unknown, model: string): unknown {
  // The API reports an empty balance as a 400; surface it instead of blaming the image.
  if (error instanceof Anthropic.BadRequestError && /credit balance/i.test(error.message)) {
    return new AnalysisError("billing", 402, "The Anthropic account has no credit left.");
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new AnalysisError("rate_limited", 429, "Claude is busy, try again in a moment.");
  }
  if (error instanceof Anthropic.NotFoundError) {
    return new AnalysisError("unavailable", 404, `The model ${model} isn't available for this key.`);
  }
  if (error instanceof Anthropic.BadRequestError) {
    console.error("[claude] bad request:", error.message);
    return new AnalysisError("invalid_request", 400, "The AI could not read this request.", error.message);
  }
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new AnalysisError("invalid_key", 401, "Claude rejected this API key.");
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new AnalysisError("unavailable", 503, "Claude can't be reached right now.");
  }
  if (error instanceof Anthropic.APIError) {
    console.error(`[claude] API error ${error.status}:`, error.message);
    return new AnalysisError("upstream_error", 502, "The AI service had a problem, try again in a moment.", `Claude API error ${error.status}: ${error.message}`);
  }
  return error;
}

/** Cached prompt tokens count as input (an upper bound: they cost less). */
function claudeUsage(usage: { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null }): AiUsage {
  return {
    inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
    outputTokens: usage.output_tokens,
  };
}
