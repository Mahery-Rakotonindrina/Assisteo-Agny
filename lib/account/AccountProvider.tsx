import { App } from "@capacitor/app";
import type { Session } from "@supabase/supabase-js";
import Router from "next/router";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { noHealth, planSettingsSync } from "@/lib/healthSync";
import { syncedSettingKeys, useSettings, type SyncedSettings } from "@/lib/settings/SettingsProvider";
import { accountsAvailable, getSupabase } from "@/lib/supabase";
import { deleteAccountOnServer, onSessionChange, signOutAccount } from "@/services/account";
import { aiKeyStore } from "@/services/aiKeyStore";
import { isNative } from "@/services/device";
import { accountKeyApi } from "@/services/accountKeyApi";
import { cancelAllNotifications } from "@/services/notifications";
import { listStore, sharedListStore } from "@/services/listStore";
import { startSharedListSync, syncSharedLists } from "@/services/sharedLists";
import { refreshSharedParcels, sharedParcelStore, startSharedParcelSync, stopSharesOf, syncSharedParcels } from "@/services/sharedParcels";
import { loanStore } from "@/services/loanStore";
import { startLoanSync, syncLoans } from "@/services/loanSync";
import { startListSync, syncLists } from "@/services/listSync";
import { vehicleStore } from "@/services/vehicleStore";
import { plantStore } from "@/services/plantStore";
import { startPlantSync, syncPlants } from "@/services/plantSync";
import { shopStore } from "@/services/shopStore";
import { startShopSync, syncShop } from "@/services/shopSync";
import { healthSpendStore } from "@/services/healthSpendStore";
import { startHealthSpendSync, syncHealthSpending } from "@/services/healthSpendSync";
import { measureStore } from "@/services/measureStore";
import { startMeasureSync, syncMeasures } from "@/services/measureSync";
import { meterStore } from "@/services/meterStore";
import { startMeterSync, syncMeters } from "@/services/meterSync";
import { startVehicleSync, syncVehicles } from "@/services/vehicleSync";
import { homeItemStore } from "@/services/homeItemStore";
import { startHomeItemSync, syncHomeItems } from "@/services/homeItemSync";
import { wipeReviews } from "@/services/expenseReview";
import { recentSearches } from "@/services/recentSearches";
import { expenseStore } from "@/services/expenseStore";
import { startExpenseSync, syncExpenses } from "@/services/expenseSync";
import { householdStore } from "@/services/household";
import { householdExpenseStore, startHouseholdExpenseSync, syncHouseholdExpenses } from "@/services/householdExpenseStore";
import { householdLoanStore, syncHouseholdLoans } from "@/services/householdLoanStore";
import { loanSharing } from "@/services/loanSharing";
import { parcelStore } from "@/services/parcelStore";
import { startParcelSync, syncParcels } from "@/services/parcelSync";
import { registerPush, unregisterPush } from "@/services/push";
import { sync, type SyncStatus } from "@/services/sync";
import { planStore } from "@/services/plan";

type AccountContextValue = {
  /** Accounts are configured for this build (Supabase env present). */
  available: boolean;
  /** Undefined while the stored session is being read. */
  session: Session | null | undefined;
  email: string | null;
  syncStatus: SyncStatus;
  syncNow: () => void;
  /** Syncs every screen now, history first (before a copy of one's data); never throws. */
  syncAll: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Deletes the account on the server, then wipes this device. Throws if the server refuses. */
  deleteAccount: () => Promise<void>;
};

const AccountContext = createContext<AccountContextValue | null>(null);


/**
 * Wires the signed-in account to the device: history sync, settings and the
 * user's own AI key. Signing out stops syncing and wipes the device (the
 * account keeps everything).
 */
export function AccountProvider({ children }: { children: ReactNode }) {
  // The stored settings, not the shown ones: a language the plan does not allow now is still the chosen one.
  const { stored: settings, ready, update } = useSettings();
  const [session, setSession] = useState<Session | null | undefined>(accountsAvailable ? undefined : null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(sync.status());
  const userId = session?.user.id ?? null;
  const settingsRef = useRef(settings);
  // Settings reconciliation happens once per sign-in before local pushes start.
  const [settingsReady, setSettingsReady] = useState(false);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => onSessionChange(setSession), []);

  // The plan (and the free trial, also counted per account) comes with the
  // account: refresh it on sign-in and sign-out.
  const sessionKnown = session !== undefined;
  useEffect(() => {
    if (sessionKnown) void planStore.refresh();
  }, [userId, sessionKnown]);
  // So is the household of "Mes dépenses" (signed out, none: no request; its screen asks itself).
  useEffect(() => {
    if (!sessionKnown) return;
    void (userId ? householdStore.refresh() : householdStore.signedOut());
  }, [userId, sessionKnown]);
  const householdId = useSyncExternalStore(householdStore.subscribe, () => householdStore.get()?.household?.id ?? null, () => null);
  useEffect(() => sync.subscribe(() => setSyncStatus(sync.status())), []);

  // Reminder pushes on this device (Android builds with Firebase only).
  useEffect(() => {
    if (!userId) return;
    void registerPush((target) =>
      void Router.push("entryId" in target ? { pathname: "/result", query: { id: target.entryId, reminded: "1" } } : target.route),
    ).catch(() => undefined);
  }, [userId]);

  // "Mes colis".
  useEffect(() => {
    if (!userId) return;
    return startParcelSync(userId);
  }, [userId]);

  // "Mes listes".
  useEffect(() => {
    if (!userId) return;
    return startListSync(userId);
  }, [userId]);

  // "Mon garage".
  useEffect(() => {
    if (!userId) return;
    return startVehicleSync(userId);
  }, [userId]);

  // "Ma maison" (fails quietly before migration 0014).
  useEffect(() => {
    if (!userId) return;
    return startHomeItemSync(userId);
  }, [userId]);

  // "Mes plantes".
  useEffect(() => {
    if (!userId) return;
    return startPlantSync(userId);
  }, [userId]);

  // "Ma boutique" (fails quietly before migration 0022).
  useEffect(() => {
    if (!userId) return;
    return startShopSync(userId);
  }, [userId]);

  // "Mes mesures" (fails quietly before migration 0024).
  useEffect(() => {
    if (!userId) return;
    return startMeasureSync(userId);
  }, [userId]);

  // "Mes compteurs" (fails quietly before migration 0027).
  useEffect(() => {
    if (!userId) return;
    return startMeterSync(userId);
  }, [userId]);

  // Ma santé's own health expenses (fails quietly before migration 0025).
  useEffect(() => {
    if (!userId) return;
    return startHealthSpendSync(userId);
  }, [userId]);

  // "Prêts".
  useEffect(() => {
    if (!userId) return;
    return startLoanSync(userId);
  }, [userId]);

  // "Mes dépenses".
  useEffect(() => {
    if (!userId) return;
    return startExpenseSync(userId);
  }, [userId]);

  // The expenses shared with the household, while a member.
  useEffect(() => {
    if (!userId || !householdId) return;
    return startHouseholdExpenseSync(userId, householdId);
  }, [userId, householdId]);

  // The lists and parcels shared with the household (fail quietly before migration 0023).
  useEffect(() => {
    if (!userId || !householdId) return;
    const stops = [startSharedListSync(userId, householdId), startSharedParcelSync(userId, householdId)];
    // The copies of one's shared parcels follow them (a moment after a change, from here or synced).
    let timer: ReturnType<typeof setTimeout> | undefined;
    const follow = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void parcelStore.list().then((parcels) => refreshSharedParcels(parcels, userId)).catch(() => undefined), 1500);
    };
    follow();
    const unsubscribe = parcelStore.subscribe(follow);
    // A parcel removed by the user here: its share stops (never because a parcel is not here yet).
    const unsubscribeRemoved = parcelStore.onRemoved((ids) => void stopSharesOf(ids, userId).catch(() => undefined));
    return () => {
      clearTimeout(timer);
      unsubscribe();
      unsubscribeRemoved();
      stops.forEach((stop) => stop());
    };
  }, [userId, householdId]);

  // History.
  useEffect(() => {
    if (!userId) return;
    sync.start(userId);
    const resume = () => {
      if (document.visibilityState === "visible") void sync.now();
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [userId]);

  // Settings: always read the account's first, then merge (lib/healthSync.ts):
  // the newer side wins for the plain settings, the emergency card and the
  // appointments are merged, so a device left open never erases what another
  // wrote. Done at sign-in, before each send and when the app comes back; one
  // at a time.
  const settingsChain = useRef<Promise<void>>(Promise.resolve());
  // Signed out (or another account) meanwhile: what was read is not applied.
  const ownerRef = useRef(userId);
  useEffect(() => {
    ownerRef.current = userId;
  }, [userId]);
  const syncSettings = useCallback(
    (owner: string) => {
      const run = async () => {
        const { data, error } = await (await getSupabase()).from("user_settings").select("data, updated_at").maybeSingle();
        if (error) return;
        const row = data ? { data: data.data, updatedAt: new Date(data.updated_at).getTime() } : null;
        if (ownerRef.current !== owner) return;
        const plan = planSettingsSync(settingsRef.current, row, syncedSettingKeys, Date.now());
        if (plan.apply) update(plan.apply.patch as Partial<SyncedSettings>, { fromSync: true, updatedAt: plan.apply.updatedAt });
        if (plan.write) await (await getSupabase()).from("user_settings").upsert({ user_id: owner, data: plan.write.data, updated_at: new Date(plan.write.updatedAt).toISOString() });
      };
      const next = settingsChain.current.then(run).catch(() => undefined);
      settingsChain.current = next;
      return next;
    },
    [update],
  );

  useEffect(() => {
    if (!userId || !ready) return;
    let cancelled = false;
    void syncSettings(userId).then(() => {
      if (!cancelled) setSettingsReady(true);
    });
    const resume = () => {
      if (document.visibilityState === "visible") void syncSettings(userId);
    };
    document.addEventListener("visibilitychange", resume);
    const appResume = isNative() ? App.addListener("resume", () => void syncSettings(userId)) : null;
    return () => {
      cancelled = true;
      setSettingsReady(false);
      document.removeEventListener("visibilitychange", resume);
      void appResume?.then((handle) => handle.remove());
    };
  }, [userId, ready, syncSettings]);

  useEffect(() => {
    if (!userId || !settingsReady || !settings.updatedAt) return;
    const timer = setTimeout(() => void syncSettings(userId), 800);
    return () => clearTimeout(timer);
  }, [userId, settingsReady, settings, syncSettings]);

  // Own AI key: reconcile on sign-in, then mirror local saves and removals.
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void (async () => {
      const [remote, local] = await Promise.all([accountKeyApi.get(), aiKeyStore.get()]);
      if (cancelled) return;
      if (remote && (!local || remote.updatedAt > (local.updatedAt ?? 0))) {
        await aiKeyStore.save({ ...remote.key, presetId: remote.presetId, updatedAt: remote.updatedAt }, { fromSync: true });
      } else if (local && (!remote || (local.updatedAt ?? 0) > remote.updatedAt)) {
        await accountKeyApi.put(local);
      }
    })().catch(() => undefined);
    const unsubscribe = aiKeyStore.onLocalChange((change) => {
      void (change.type === "save" ? accountKeyApi.put(change.key) : accountKeyApi.remove()).catch(() => undefined);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [userId]);

  /** Every screen's rows, now (the history apart: sync.now). */
  const syncRows = useCallback(async () => {
    if (userId)
      await Promise.all([
        syncParcels(userId).catch(() => undefined),
        syncLists(userId).catch(() => undefined),
        syncVehicles(userId).catch(() => undefined),
        syncHomeItems(userId).catch(() => undefined),
        syncPlants(userId).catch(() => undefined),
        syncShop(userId).catch(() => undefined),
        syncMeasures(userId).catch(() => undefined),
        syncMeters(userId).catch(() => undefined),
        syncHealthSpending(userId).catch(() => undefined),
        syncLoans(userId).catch(() => undefined),
        syncExpenses(userId).catch(() => undefined),
        householdId ? syncHouseholdExpenses(userId, householdId).catch(() => undefined) : undefined,
        // Fails quietly before migration 0012.
        householdId ? syncHouseholdLoans(userId, householdId).catch(() => undefined) : undefined,
        householdId ? syncSharedLists(userId, householdId).catch(() => undefined) : undefined,
        householdId ? syncSharedParcels(userId, householdId).catch(() => undefined) : undefined,
      ]);
  }, [userId, householdId]);

  const syncAll = useCallback(async () => {
    await sync.now()?.catch(() => undefined);
    await syncRows();
  }, [syncRows]);

  const signOut = useCallback(async () => {
    await unregisterPush().catch(() => undefined);
    await sync.now()?.catch(() => undefined);
    await sync.stop({ wipe: true });
    await syncRows();
    await parcelStore.wipe();
    await listStore.wipe();
    await vehicleStore.wipe();
    await homeItemStore.wipe();
    await plantStore.wipe();
    await shopStore.wipe();
    await measureStore.wipe();
    await meterStore.wipe();
    await healthSpendStore.wipe();
    await loanStore.wipe();
    await expenseStore.wipe();
    await householdExpenseStore.wipe();
    await householdLoanStore.wipe();
    await sharedListStore.wipe();
    await sharedParcelStore.wipe();
    await loanSharing.wipe();
    await householdStore.wipe();
    await wipeReviews().catch(() => undefined);
    recentSearches.clear();
    await aiKeyStore.clear({ fromSync: true });
    await signOutAccount();
    ownerRef.current = null;
    // The emergency card and the appointments are the account's, like the scans: not left on the device.
    // After the sign-out, so the account's copy is never overwritten.
    update(noHealth, { fromSync: true });
  }, [syncRows, update]);

  const deleteAccount = useCallback(async () => {
    // Stop pushing first so nothing is re-uploaded while the server deletes.
    await sync.stop({ wipe: false });
    await unregisterPush().catch(() => undefined);
    try {
      await deleteAccountOnServer();
    } catch (error) {
      if (userId) sync.start(userId);
      throw error;
    }
    await sync.stop({ wipe: true });
    await parcelStore.wipe();
    await listStore.wipe();
    await vehicleStore.wipe();
    await homeItemStore.wipe();
    await plantStore.wipe();
    await shopStore.wipe();
    await measureStore.wipe();
    await meterStore.wipe();
    await healthSpendStore.wipe();
    await loanStore.wipe();
    await expenseStore.wipe();
    await householdExpenseStore.wipe();
    await householdLoanStore.wipe();
    await sharedListStore.wipe();
    await sharedParcelStore.wipe();
    await loanSharing.wipe();
    await householdStore.wipe();
    await wipeReviews().catch(() => undefined);
    recentSearches.clear();
    await aiKeyStore.clear({ fromSync: true });
    ownerRef.current = null;
    update(noHealth, { fromSync: true });
    await cancelAllNotifications();
    // The user no longer exists on the server: only forget the session here.
    await signOutAccount().catch(() => undefined);
  }, [userId, update]);

  const value = useMemo<AccountContextValue>(
    () => ({
      available: accountsAvailable,
      session,
      email: session?.user.email ?? null,
      syncStatus,
      syncNow: () => void sync.now(),
      syncAll,
      signOut,
      deleteAccount,
    }),
    [session, signOut, deleteAccount, syncStatus, syncAll],
  );

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccount() {
  const context = useContext(AccountContext);
  if (!context) throw new Error("useAccount must be used inside <AccountProvider>.");
  return context;
}
