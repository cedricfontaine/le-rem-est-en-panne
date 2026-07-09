import { getDb, getApp, COLLECTIONS, STATUS_DOC_ID } from "@/lib/firebase-admin";
import { getMessaging } from "firebase-admin/messaging";
import { FieldValue, type QueryDocumentSnapshot, type DocumentData } from "firebase-admin/firestore";
import { createHash } from "crypto";
import type { GlobalStatus, IncidentType, NotificationTimeslot } from "@/lib/types";
import { sections, getSectionsBetweenStations } from "@/lib/stations";

// Derived at module load time from rem-stations.json — single source of truth.
// Maps each station ID to the IDs of all adjacent sections.
const STATION_SECTIONS: Record<string, string[]> = {};
for (const section of sections) {
  (STATION_SECTIONS[section.fromStation] ??= []).push(section.id);
  (STATION_SECTIONS[section.toStation] ??= []).push(section.id);
}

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
  maintenance: {
    title_fr: "🔧 Maintenance planifiée sur le REM",
    body_fr: "Un arrêt planifié est en cours.",
    title_en: "🔧 REM planned maintenance",
    body_en: "A scheduled service stop is in progress.",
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
 * - For deviations: only notify if the incident touches the alighting (destination) station,
 *   not just any intermediate section on the route.
 */
function isRelevantForTimeslots(
  timeslots: NotificationTimeslot[],
  affectedSections: string[],
  now: { dayOfWeek: number; minutes: number },
  incidentType?: IncidentType
): boolean {
  if (timeslots.length === 0) return true;

  const affectedSet = new Set(affectedSections);

  for (const slot of timeslots) {
    if (!timeslotMatchesNow(slot, now)) continue;

    // If the incident scope is unknown, notify
    if (affectedSections.length === 0) return true;

    // For deviations, only alert if the destination station itself is affected
    if (incidentType === "deviation") {
      const destinationSections = STATION_SECTIONS[slot.alightingStationId] ?? [];
      if (destinationSections.some((s) => affectedSet.has(s))) return true;
    } else {
      // Check if any section on this timeslot's route is affected
      const routeSections = getSectionsBetweenStations(slot.boardingStationId, slot.alightingStationId);
      if (routeSections.some((s) => affectedSet.has(s))) return true;
    }
  }

  return false;
}

/**
 * Returns the earliest future timeslot starting later today that is relevant
 * to the given affected sections. Returns null if none found.
 */
function findNextRelevantSlot(
  timeslots: NotificationTimeslot[],
  affectedSections: string[],
  now: { dayOfWeek: number; minutes: number },
  incidentType?: IncidentType
): { notifyAtDay: number; notifyAtMinutes: number } | null {
  const affectedSet = new Set(affectedSections);
  let best: { notifyAtDay: number; notifyAtMinutes: number } | null = null;

  for (const slot of timeslots) {
    if (!slot.days.includes(now.dayOfWeek)) continue;
    if (slot.startMinutes <= now.minutes) continue;

    if (affectedSections.length > 0) {
      if (incidentType === "deviation") {
        const destinationSections = STATION_SECTIONS[slot.alightingStationId] ?? [];
        if (!destinationSections.some((s) => affectedSet.has(s))) continue;
      } else {
        const routeSections = getSectionsBetweenStations(slot.boardingStationId, slot.alightingStationId);
        if (!routeSections.some((s) => affectedSet.has(s))) continue;
      }
    }

    if (best === null || slot.startMinutes < best.notifyAtMinutes) {
      best = { notifyAtDay: now.dayOfWeek, notifyAtMinutes: slot.startMinutes };
    }
  }

  return best;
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
  affectedSections: string[],
  incidentType?: IncidentType,
  extraLogFields?: Record<string, unknown>
): Promise<void> {
  if (oldStatus === newStatus) return;

  const content = NOTIFICATION_CONTENT[newStatus];
  if (!content) return;

  try {
    const db = getDb();
    const isResolution = newStatus === "ok";

    // Build filtered token list; also collect deferred candidates (timeslot-only).
    // Stream instead of .get() to avoid loading all documents into memory at once.
    const now = nowInEastern();
    const tokensByLocale: { fr: string[]; en: string[] } = { fr: [], en: [] };
    const deferredCandidates: Array<{
      token: string;
      locale: "fr" | "en";
      notifyAtDay: number;
      notifyAtMinutes: number;
    }> = [];
    let totalTokens = 0;

    const tokenStream = db.collection(COLLECTIONS.FCM_TOKENS).stream() as unknown as AsyncIterable<QueryDocumentSnapshot<DocumentData>>;
    for await (const doc of tokenStream) {
      totalTokens++;
      const data = doc.data();
      if (!data.token) continue;

      const timeslots: NotificationTimeslot[] = data.preferences?.timeslots ?? [];
      const preferredStations: string[] = data.preferences?.stations ?? [];
      const locale: "fr" | "en" = data.locale === "en" ? "en" : "fr";

      if (timeslots.length > 0) {
        if (isRelevantForTimeslots(timeslots, affectedSections, now, incidentType)) {
          tokensByLocale[locale].push(data.token as string);
        } else if (!isResolution) {
          // Skipped by timeslot — check for a relevant slot later today
          const futureSlot = findNextRelevantSlot(timeslots, affectedSections, now, incidentType);
          if (futureSlot) {
            deferredCandidates.push({ token: data.token as string, locale, ...futureSlot });
          }
        }
      } else {
        if (isRelevantForStations(preferredStations, affectedSections)) {
          tokensByLocale[locale].push(data.token as string);
        }
      }
    }

    // Always clear pending notifications on any status change
    const pendingSnap = await db.collection(COLLECTIONS.PENDING_NOTIFICATIONS).get();
    if (!pendingSnap.empty) {
      const clearBatch = db.batch();
      pendingSnap.docs.forEach((doc) => clearBatch.delete(doc.ref));
      await clearBatch.commit();
      console.log(`[push] Cleared ${pendingSnap.size} pending notifications (${isResolution ? "resolution" : "new incident"})`);
    }

    const totalTokensToSend = tokensByLocale.fr.length + tokensByLocale.en.length;
    if (totalTokensToSend === 0 && deferredCandidates.length === 0) return;

    const messaging = getMessaging(getApp());

    // FCM multicast limit is 500 tokens per call
    const BATCH_SIZE = 500;
    const invalidTokens: string[] = [];
    let totalSuccess = 0;
    let totalFailure = 0;
    const errorCounts: Record<string, number> = {};

    if (totalTokensToSend > 0) {
      // Send one multicast per locale so the system notification title/body matches the device language.
      // Tokens without a stored locale default to French.
      for (const [loc, locTokens] of Object.entries(tokensByLocale) as ["fr" | "en", string[]][]) {
        if (locTokens.length === 0) continue;
        const locContent = loc === "en"
          ? { title: content.title_en, body: content.body_en }
          : { title: content.title_fr, body: content.body_fr };

        for (let i = 0; i < locTokens.length; i += BATCH_SIZE) {
          const batch = locTokens.slice(i, i + BATCH_SIZE);
          const response = await messaging.sendEachForMulticast({
            tokens: batch,
            // notification payload → displayed by Android even when app is killed
            notification: locContent,
            // data payload → available in onMessageReceived for locale-aware display
            data: {
              title_fr: content.title_fr,
              body_fr: content.body_fr,
              title_en: content.title_en,
              body_en: content.body_en,
              status: newStatus,
              path: "/",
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
            `FCM batch [${loc}] ${Math.floor(i / BATCH_SIZE) + 1}: ${batchSuccess} ok, ${batchFailure} failed (tokens ${i}–${i + batch.length - 1})`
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
        totalTokens,
        attempted: totalTokensToSend,
        sentCount: totalSuccess,
        failureCount: totalFailure,
        ...(Object.keys(errorCounts).length > 0 && { errorCounts }),
        ...(extraLogFields ?? {}),
      });

      console.log(
        `Push notifications: ${totalSuccess}/${totalTokensToSend} delivered (${totalFailure} failed): ${oldStatus} → ${newStatus}`
      );
    }

    // Write deferred candidates (only for new incidents, not resolutions)
    if (!isResolution && deferredCandidates.length > 0) {
      const deferBatch = db.batch();
      for (const c of deferredCandidates) {
        const docId = createHash("sha256").update(c.token).digest("hex").substring(0, 32);
        deferBatch.set(db.collection(COLLECTIONS.PENDING_NOTIFICATIONS).doc(docId), {
          token: c.token,
          locale: c.locale,
          newStatus,
          oldStatus,
          affectedSections,
          notifyAtDay: c.notifyAtDay,
          notifyAtMinutes: c.notifyAtMinutes,
          createdAt: FieldValue.serverTimestamp(),
        });
      }
      await deferBatch.commit();
      console.log(`[push] Queued ${deferredCandidates.length} deferred notifications (earliest slot at ${Math.min(...deferredCandidates.map((c) => c.notifyAtMinutes))} min)`);
    }
  } catch (error) {
    // Notifications are non-critical — log but never propagate
    console.error("push-notifications: failed to send:", error);
  }
}

/**
 * Sends push notifications to users whose deferred timeslot has now started.
 * Called every minute by the cron endpoint.
 */
export async function sendDeferredNotifications(): Promise<{ sent: number; skipped: number }> {
  try {
    const db = getDb();
    const now = nowInEastern();

    const pendingSnap = await db
      .collection(COLLECTIONS.PENDING_NOTIFICATIONS)
      .where("notifyAtDay", "==", now.dayOfWeek)
      .where("notifyAtMinutes", "<=", now.minutes)
      .get();

    if (pendingSnap.empty) return { sent: 0, skipped: 0 };

    // Don't send stale deferred notifications if the status is back to normal
    const statusDoc = await db.collection(COLLECTIONS.STATUS).doc(STATUS_DOC_ID).get();
    const currentStatus: string = statusDoc.data()?.globalStatus ?? "ok";
    if (currentStatus === "ok") {
      const cancelBatch = db.batch();
      pendingSnap.docs.forEach((doc) => cancelBatch.delete(doc.ref));
      await cancelBatch.commit();
      console.log(`[push-deferred] Status is ok — cancelled ${pendingSnap.size} pending notification(s)`);
      return { sent: 0, skipped: pendingSnap.size };
    }

    const messaging = getMessaging(getApp());
    let totalSent = 0;
    let totalFailed = 0;
    const errorCounts: Record<string, number> = {};
    const BATCH_SIZE = 500;

    // Group by newStatus + locale so each group gets content in the right language.
    // Tokens without a stored locale default to French.
    const groups = new Map<
      string,
      { docs: FirebaseFirestore.QueryDocumentSnapshot[]; content: NotificationContent; locale: "fr" | "en" }
    >();
    let skipped = 0;

    for (const doc of pendingSnap.docs) {
      const status = doc.data().newStatus as GlobalStatus;
      const content = NOTIFICATION_CONTENT[status];
      if (!content) { skipped++; continue; }
      const locale: "fr" | "en" = doc.data().locale === "en" ? "en" : "fr";
      const key = `${status}_${locale}`;
      if (!groups.has(key)) groups.set(key, { docs: [], content, locale });
      groups.get(key)!.docs.push(doc);
    }

    const invalidTokens: string[] = [];
    const deleteBatch = db.batch();

    for (const [, { docs, content, locale }] of groups) {
      const tokens = docs.map((d) => d.data().token as string);
      const locContent = locale === "en"
        ? { title: content.title_en, body: content.body_en }
        : { title: content.title_fr, body: content.body_fr };
      const status = docs[0].data().newStatus as string;

      for (let i = 0; i < tokens.length; i += BATCH_SIZE) {
        const batch = tokens.slice(i, i + BATCH_SIZE);
        const resp = await messaging.sendEachForMulticast({
          tokens: batch,
          notification: locContent,
          data: {
            title_fr: content.title_fr,
            body_fr: content.body_fr,
            title_en: content.title_en,
            body_en: content.body_en,
            status,
            path: "/",
          },
          android: {
            priority: "high",
            notification: { channelId: "rem_alerts", sound: "default" },
          },
          fcmOptions: { analyticsLabel: `${status}_deferred` },
        });

        totalSent += resp.successCount;
        totalFailed += resp.failureCount;

        resp.responses.forEach((r, idx) => {
          if (!r.success) {
            const c = r.error?.code ?? "unknown";
            errorCounts[c] = (errorCounts[c] ?? 0) + 1;
            if (
              c === "messaging/invalid-registration-token" ||
              c === "messaging/registration-token-not-registered" ||
              c === "messaging/mismatched-credential"
            ) {
              invalidTokens.push(batch[idx]);
            }
          }
        });
      }

      docs.forEach((d) => deleteBatch.delete(d.ref));
    }

    await deleteBatch.commit();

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
      console.warn(`[push-deferred] Removed ${removed} stale FCM tokens`);
    }

    const first = pendingSnap.docs[0].data();
    await db.collection(COLLECTIONS.NOTIFICATION_LOGS).add({
      timestamp: FieldValue.serverTimestamp(),
      oldStatus: first.oldStatus,
      newStatus: first.newStatus,
      totalTokens: pendingSnap.size,
      attempted: pendingSnap.size - skipped,
      sentCount: totalSent,
      failureCount: totalFailed,
      deferred: true,
      ...(Object.keys(errorCounts).length > 0 && { errorCounts }),
    });

    console.log(`[push-deferred] Sent ${totalSent}/${pendingSnap.size - skipped} deferred notifications`);
    return { sent: totalSent, skipped };
  } catch (error) {
    console.error("[push-deferred] Failed:", error);
    return { sent: 0, skipped: 0 };
  }
}
