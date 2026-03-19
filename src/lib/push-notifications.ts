import { getDb, getApp, COLLECTIONS } from "@/lib/firebase-admin";
import { getMessaging } from "firebase-admin/messaging";
import { FieldValue } from "firebase-admin/firestore";
import type { GlobalStatus, NotificationTimeslot } from "@/lib/types";
import { getSectionsBetweenStations } from "@/lib/stations";

// Sections adjacent to each station — used to filter notifications by preferred station
const STATION_SECTIONS: Record<string, string[]> = {
  "brossard":             ["brossard_du-quartier"],
  "du-quartier":          ["brossard_du-quartier", "du-quartier_panama"],
  "panama":               ["du-quartier_panama", "panama_ile-des-soeurs"],
  "ile-des-soeurs":       ["panama_ile-des-soeurs", "ile-des-soeurs_gare-centrale"],
  "gare-centrale":        ["ile-des-soeurs_gare-centrale", "gare-centrale_mcgill"],
  "mcgill":               ["gare-centrale_mcgill", "mcgill_edouard-montpetit"],
  "edouard-montpetit":    ["mcgill_edouard-montpetit", "edouard-montpetit_canora"],
  "canora":               ["edouard-montpetit_canora", "canora_mont-royal"],
  "mont-royal":           ["canora_mont-royal", "mont-royal_cote-de-liesse"],
  "cote-de-liesse":       ["mont-royal_cote-de-liesse", "cote-de-liesse_montpellier"],
  "montpellier":          ["cote-de-liesse_montpellier", "montpellier_du-ruisseau"],
  "du-ruisseau":          ["montpellier_du-ruisseau", "du-ruisseau_bois-franc"],
  "bois-franc":           ["du-ruisseau_bois-franc", "bois-franc_sunnybrooke"],
  "sunnybrooke":          ["bois-franc_sunnybrooke", "sunnybrooke_roxboro-pierrefonds"],
  "roxboro-pierrefonds":  ["sunnybrooke_roxboro-pierrefonds", "roxboro-pierrefonds_ile-bigras"],
  "ile-bigras":           ["roxboro-pierrefonds_ile-bigras", "ile-bigras_sainte-dorothee"],
  "sainte-dorothee":      ["ile-bigras_sainte-dorothee", "sainte-dorothee_grand-moulin"],
  "grand-moulin":         ["sainte-dorothee_grand-moulin", "grand-moulin_deux-montagnes"],
  "deux-montagnes":       ["grand-moulin_deux-montagnes"],
};

interface NotificationContent {
  title_fr: string;
  body_fr: string;
  title_en: string;
  body_en: string;
}

const NOTIFICATION_CONTENT: Partial<Record<GlobalStatus, NotificationContent>> = {
  panne: {
    title_fr: "🚨 Le REM est en panne",
    body_fr: "Interruption de service en cours.",
    title_en: "🚨 REM is down",
    body_en: "Service interruption in progress.",
  },
  perturbation: {
    title_fr: "⚠️ Perturbation sur le REM",
    body_fr: "Des retards sont à prévoir.",
    title_en: "⚠️ REM disruption",
    body_en: "Delays expected.",
  },
  ok: {
    title_fr: "✅ Le REM est de retour",
    body_fr: "Le service a repris normalement.",
    title_en: "✅ REM service resumed",
    body_en: "Normal service has resumed.",
  },
  manyReports: {
    title_fr: "🔶 Possiblement en panne",
    body_fr: "Plusieurs utilisateurs signalent un problème.",
    title_en: "🔶 Possible issue",
    body_en: "Multiple users reported an issue.",
  },
};

// ── Timeslot helpers ──────────────────────────────────────────────────────────

/** Returns current time in Eastern timezone (America/Toronto). */
function nowInEastern(): { dayOfWeek: number; minutes: number } {
  const d = new Date();
  // en-US gives reliable 3-letter weekday names (Mon, Tue, …) without periods
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Toronto",
    weekday: "short",
    hour: "numeric",
    minute: "numeric",
    hour12: false,
  }).formatToParts(d);

  const weekday = parts.find((p) => p.type === "weekday")?.value ?? "Mon";
  // Some engines return "24" for midnight with hour12:false — normalise with % 24
  const hour = parseInt(parts.find((p) => p.type === "hour")?.value ?? "0", 10) % 24;
  const minute = parseInt(parts.find((p) => p.type === "minute")?.value ?? "0", 10);

  const dayMap: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
  };

  return { dayOfWeek: dayMap[weekday] ?? 0, minutes: hour * 60 + minute };
}

/**
 * Returns true if the given timeslot matches the current Eastern time.
 * Handles slots that cross midnight (endMinutes > 1440).
 */
function timeslotMatchesNow(
  slot: NotificationTimeslot,
  { dayOfWeek, minutes }: { dayOfWeek: number; minutes: number }
): boolean {
  const yesterday = (dayOfWeek - 1 + 7) % 7;

  if (slot.endMinutes <= 1440) {
    // Normal slot (no midnight crossing)
    return slot.days.includes(dayOfWeek) && minutes >= slot.startMinutes && minutes <= slot.endMinutes;
  } else {
    // Slot crosses midnight: active on slot day from startMinutes to midnight,
    // and on the following day from midnight to (endMinutes - 1440)
    return (
      (slot.days.includes(dayOfWeek) && minutes >= slot.startMinutes) ||
      (slot.days.includes(yesterday) && minutes <= slot.endMinutes - 1440)
    );
  }
}

/**
 * Returns true if the token should receive a notification based on its timeslots.
 * - No timeslots → always notify (backward-compat)
 * - Has timeslots → only notify if current Eastern time falls within a matching timeslot
 *   AND the incident affects at least one section on that timeslot's route.
 */
function isRelevantForTimeslots(
  timeslots: NotificationTimeslot[],
  affectedSections: string[],
  now: { dayOfWeek: number; minutes: number }
): boolean {
  if (timeslots.length === 0) return true;

  const affectedSet = new Set(affectedSections);

  for (const slot of timeslots) {
    if (!timeslotMatchesNow(slot, now)) continue;

    // If the incident scope is unknown, notify
    if (affectedSections.length === 0) return true;

    // Check if any section on this timeslot's route is affected
    const routeSections = getSectionsBetweenStations(slot.boardingStationId, slot.alightingStationId);
    if (routeSections.some((s) => affectedSet.has(s))) return true;
  }

  return false;
}

// ── Station helpers ───────────────────────────────────────────────────────────

/** Returns true if any of the user's preferred stations is adjacent to an affected section. */
function isRelevantForStations(
  preferredStations: string[],
  affectedSections: string[]
): boolean {
  if (preferredStations.length === 0) return true; // no preference → always notify
  if (affectedSections.length === 0) return true;  // unknown scope → notify everyone

  const affected = new Set(affectedSections);
  return preferredStations.some((stationId) =>
    (STATION_SECTIONS[stationId] ?? []).some((s) => affected.has(s))
  );
}

/**
 * Sends push notifications to all registered devices when the global status changes.
 * No-op if oldStatus === newStatus or the new status has no notification template.
 * Non-blocking: errors are logged but never thrown.
 */
export async function maybeSendNotifications(
  oldStatus: GlobalStatus,
  newStatus: GlobalStatus,
  affectedSections: string[]
): Promise<void> {
  if (oldStatus === newStatus) return;

  const content = NOTIFICATION_CONTENT[newStatus];
  if (!content) return;

  try {
    const db = getDb();
    const tokensSnap = await db.collection(COLLECTIONS.FCM_TOKENS).get();
    if (tokensSnap.empty) return;

    // Build filtered token list
    const now = nowInEastern();
    const tokens: string[] = [];
    tokensSnap.docs.forEach((doc) => {
      const data = doc.data();
      if (!data.token) return;

      const timeslots: NotificationTimeslot[] = data.preferences?.timeslots ?? [];
      const preferredStations: string[] = data.preferences?.stations ?? [];

      let relevant: boolean;
      if (timeslots.length > 0) {
        relevant = isRelevantForTimeslots(timeslots, affectedSections, now);
      } else {
        relevant = isRelevantForStations(preferredStations, affectedSections);
      }

      if (relevant) tokens.push(data.token as string);
    });

    if (tokens.length === 0) return;

    const messaging = getMessaging(getApp());

    // FCM multicast limit is 500 tokens per call
    const BATCH_SIZE = 500;
    const invalidTokens: string[] = [];
    let totalSuccess = 0;
    let totalFailure = 0;
    const errorCounts: Record<string, number> = {};

    for (let i = 0; i < tokens.length; i += BATCH_SIZE) {
      const batch = tokens.slice(i, i + BATCH_SIZE);
      const response = await messaging.sendEachForMulticast({
        tokens: batch,
        // notification payload → displayed by Android even when app is killed
        notification: {
          title: content.title_fr,
          body: content.body_fr,
        },
        // data payload → available in onMessageReceived for locale-aware display
        data: {
          title_fr: content.title_fr,
          body_fr: content.body_fr,
          title_en: content.title_en,
          body_en: content.body_en,
          status: newStatus,
        },
        android: {
          priority: "high",
          notification: {
            channelId: "rem_alerts",
            sound: "default",
          },
        },
        fcmOptions: {
          // Enables segmentation in the FCM Data API (delivery rate, delay, priority downgrade)
          // per status type — visible in the admin dashboard analytics
          analyticsLabel: newStatus,
        },
      });

      const batchSuccess = response.successCount;
      const batchFailure = response.failureCount;
      totalSuccess += batchSuccess;
      totalFailure += batchFailure;

      console.log(
        `FCM batch ${Math.floor(i / BATCH_SIZE) + 1}: ${batchSuccess} ok, ${batchFailure} failed (tokens ${i}–${i + batch.length - 1})`
      );

      response.responses.forEach((res, idx) => {
        if (!res.success) {
          const code = res.error?.code ?? "unknown";
          errorCounts[code] = (errorCounts[code] ?? 0) + 1;
          if (
            code === "messaging/invalid-registration-token" ||
            code === "messaging/registration-token-not-registered" ||
            code === "messaging/mismatched-credential"
          ) {
            invalidTokens.push(batch[idx]);
          } else {
            console.warn(
              `FCM send failed for token[${i + idx}]: ${code} — ${res.error?.message}`
            );
          }
        }
      });
    }

    if (totalFailure > 0) {
      console.warn(
        `FCM failure breakdown:`,
        JSON.stringify(errorCounts)
      );
    }

    // Clean up stale tokens (Firestore "in" limit is 30 per query — batch if needed)
    if (invalidTokens.length > 0) {
      const FIRESTORE_IN_LIMIT = 30;
      let removed = 0;
      for (let j = 0; j < invalidTokens.length; j += FIRESTORE_IN_LIMIT) {
        const chunk = invalidTokens.slice(j, j + FIRESTORE_IN_LIMIT);
        const staleSnap = await db
          .collection(COLLECTIONS.FCM_TOKENS)
          .where("token", "in", chunk)
          .get();
        const cleanupBatch = db.batch();
        staleSnap.docs.forEach((doc) => cleanupBatch.delete(doc.ref));
        await cleanupBatch.commit();
        removed += staleSnap.size;
      }
      console.log(`Removed ${removed} stale FCM tokens`);
    }

    // Persist a log entry for the admin dashboard
    await db.collection(COLLECTIONS.NOTIFICATION_LOGS).add({
      timestamp: FieldValue.serverTimestamp(),
      oldStatus,
      newStatus,
      attempted: tokens.length,
      sentCount: totalSuccess,
      failureCount: totalFailure,
      ...(Object.keys(errorCounts).length > 0 && { errorCounts }),
    });

    console.log(
      `Push notifications: ${totalSuccess}/${tokens.length} delivered (${totalFailure} failed): ${oldStatus} → ${newStatus}`
    );
  } catch (error) {
    // Notifications are non-critical — log but never propagate
    console.error("push-notifications: failed to send:", error);
  }
}
