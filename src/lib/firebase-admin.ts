import { initializeApp, getApps, cert, App } from "firebase-admin/app";
import { getFirestore, Firestore } from "firebase-admin/firestore";

let app: App | undefined;
let db: Firestore | undefined;

function getFirebaseAdmin(): { app: App; db: Firestore } {
  if (!app || !db) {
    const existingApps = getApps();

    if (existingApps.length > 0) {
      app = existingApps[0];
    } else {
      const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT;

      if (!serviceAccount) {
        throw new Error(
          "FIREBASE_SERVICE_ACCOUNT environment variable is not set"
        );
      }

      try {
        const parsedServiceAccount = JSON.parse(serviceAccount);
        app = initializeApp({
          credential: cert(parsedServiceAccount),
        });
      } catch (error) {
        throw new Error(
          `Failed to parse FIREBASE_SERVICE_ACCOUNT: ${error instanceof Error ? error.message : "Unknown error"}`
        );
      }
    }

    db = getFirestore(app);
  }

  return { app, db };
}

export function getDb(): Firestore {
  return getFirebaseAdmin().db;
}

export function getApp() {
  return getFirebaseAdmin().app;
}

// Collection references
export const COLLECTIONS = {
  STATIONS: "stations",
  SECTIONS: "sections",
  INCIDENTS: "incidents",
  MAINTENANCES: "maintenances",
  USER_REPORTS: "userReports",
  REPORTS_BY_HOUR: "reportsByHour",
  STATUS: "status",
  CONTACT_MESSAGES: "contactMessages",
  FCM_TOKENS: "fcmTokens",
  NOTIFICATION_LOGS: "notificationLogs",
  PENDING_NOTIFICATIONS: "pendingNotifications",
  STATS: "stats",
  STATS_MONTHS: "statsMonths",
} as const;

export const STATUS_DOC_ID = "current";
export const CURRENT_MONTH_STATS_DOC_ID = "currentMonth";
