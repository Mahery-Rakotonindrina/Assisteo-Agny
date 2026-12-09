import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { getSupabase, supabaseIfSignedIn } from "@/lib/supabase";
import { historyStore } from "./historyStore";
import { notify, REMINDER_ACTION_TYPE } from "./notifications";
import { getInstallId } from "./trial";
import { unsubscribeWebPush } from "./webPush";

// Server push for reminders (Android only for now). Local notifications stay
// the primary path: precise and offline. Push covers this device when a
// reminder was set elsewhere and the app hasn't been opened here since. The
// device tells the server which reminders it already holds locally, so the
// server only pushes the others (no duplicates).

/**
 * Push needs Firebase in the APK (google-services.json, see docs/push.md);
 * without it, registering would crash the app. The CI sets this flag only
 * when the file is present.
 */
export const pushAvailable = () => process.env.NEXT_PUBLIC_PUSH_ENABLED === "true" && Capacitor.getPlatform() === "android";

let listenersReady = false;
// Last list sent to the server, to skip identical updates.
let lastReported: string | null = null;

async function saveToken(token: string) {
  lastReported = null;
  const deviceId = await getInstallId();
  await (await getSupabase())
    .from("push_devices")
    .upsert({ device_id: deviceId, token, platform: "android", updated_at: new Date().toISOString() }, { onConflict: "user_id,device_id" });
  await reportScheduledReminders();
}

/** Registers this device for reminder pushes. Never prompts: notifications must already be allowed. */
/** What a tapped push opens: a scan (reminders) or a page of the app (plan reminders). */
export type PushTarget = { entryId: string } | { route: string };

export async function registerPush(onOpen: (target: PushTarget) => void) {
  if (!pushAvailable()) return;
  const { receive } = await PushNotifications.checkPermissions();
  if (receive !== "granted") return;

  if (!listenersReady) {
    listenersReady = true;
    await PushNotifications.addListener("registration", ({ value }) => void saveToken(value).catch(() => undefined));
    // Android only shows pushes by itself when the app is in the background.
    await PushNotifications.addListener("pushNotificationReceived", (notification) => {
      const entryId = typeof notification.data?.entryId === "string" ? notification.data.entryId : undefined;
      // A scan reminder gets the same "in 1 h" / "tomorrow" buttons as a local one.
      void notify({ title: notification.title ?? "", body: notification.body ?? "", entryId, actionTypeId: entryId ? REMINDER_ACTION_TYPE : undefined }).catch(
        () => undefined,
      );
    });
    await PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
      const entryId = notification.data?.entryId;
      const route = notification.data?.route;
      if (typeof entryId === "string") onOpen({ entryId });
      // Only the app's own pages.
      else if (typeof route === "string" && route.startsWith("/") && !route.startsWith("//")) onOpen({ route });
    });
    // Same look as local reminders.
    await PushNotifications.createChannel({ id: "reminders", name: "Rappels", importance: 4, visibility: 1 }).catch(() => undefined);
  }
  await PushNotifications.register();
}

/** Signing out or deleting the account: this device stops receiving the account's pushes (FCM, or Web Push on the site). */
export async function unregisterPush() {
  if (!pushAvailable()) return unsubscribeWebPush();
  const deviceId = await getInstallId();
  await (await getSupabase()).from("push_devices").delete().eq("device_id", deviceId);
  await PushNotifications.unregister().catch(() => undefined);
}

/** Tells the server which reminders this device will show by itself. */
export async function reportScheduledReminders() {
  if (!pushAvailable()) return;
  // Signed out: nothing to tell (and supabase-js is not downloaded for it).
  const db = await supabaseIfSignedIn();
  if (!db) return;
  const { data } = await db.auth.getSession();
  if (!data.session) return;
  const now = Date.now();
  const scheduled = (await historyStore.list())
    // Only reminders this device will show at the right time.
    .filter((entry) => entry.reminderId && entry.reminderAt && entry.reminderAt > now && entry.reminderScheduledAt === entry.reminderAt)
    // With the time: a recurring reminder that has fired here still needs pushing next month.
    .map((entry) => `${entry.id}@${entry.reminderAt}`)
    .sort();
  const key = scheduled.join(",");
  if (key === lastReported) return;
  const deviceId = await getInstallId();
  const { error } = await db.from("push_devices").update({ scheduled, updated_at: new Date().toISOString() }).eq("device_id", deviceId);
  if (!error) lastReported = key;
}
