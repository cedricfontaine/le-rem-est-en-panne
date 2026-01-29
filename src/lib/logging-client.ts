import { Logging } from "@google-cloud/logging";
import { initializeApp, getApps, cert } from "firebase-admin/app";

let loggingClient: Logging | undefined;

export function getLoggingClient(): Logging {
  if (!loggingClient) {
    const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT;

    if (!serviceAccount) {
      throw new Error(
        "FIREBASE_SERVICE_ACCOUNT environment variable is not set"
      );
    }

    try {
      const parsedServiceAccount = JSON.parse(serviceAccount);
      loggingClient = new Logging({
        projectId: parsedServiceAccount.project_id,
        credentials: parsedServiceAccount,
      });
    } catch (error) {
      throw new Error(
        `Failed to initialize Logging client: ${error instanceof Error ? error.message : "Unknown error"}`
      );
    }
  }

  return loggingClient;
}
