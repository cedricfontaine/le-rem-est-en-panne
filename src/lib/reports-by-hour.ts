import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "./firebase-admin";

export async function incrementReportsByHour(
  db: Firestore,
  timestamp: Date
): Promise<void> {
  const hourKey = new Date(timestamp);
  hourKey.setUTCMinutes(0, 0, 0);
  await db
    .collection(COLLECTIONS.REPORTS_BY_HOUR)
    .doc(hourKey.toISOString())
    .set({ count: FieldValue.increment(1), lastAt: timestamp }, { merge: true });
}
