import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "./firebase-admin";

export async function incrementReportsByHour(
  db: Firestore,
  timestamp: Date
): Promise<void> {
  const hourKey = new Date(timestamp);
  hourKey.setUTCMinutes(0, 0, 0);
  const ref = db
    .collection(COLLECTIONS.REPORTS_BY_HOUR)
    .doc(hourKey.toISOString());
  // Keep firstAt (set once per hour) so inferred disruption durations can be
  // measured from the first to the last report.
  const existing = await ref.get();
  const update: Record<string, unknown> = {
    count: FieldValue.increment(1),
    lastAt: timestamp,
  };
  if (!existing.exists || !existing.data()?.firstAt) {
    update.firstAt = timestamp;
  }
  await ref.set(update, { merge: true });
}
