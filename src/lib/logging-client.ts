import { Logging } from "@google-cloud/logging";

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
      const options: Record<string, unknown> = {
        projectId: parsedServiceAccount.project_id,
        credentials: parsedServiceAccount,
        fallback: true,
      };
      loggingClient = new Logging(options);
    } catch (error) {
      throw new Error(
        `Failed to initialize Logging client: ${error instanceof Error ? error.message : "Unknown error"}`
      );
    }
  }

  return loggingClient;
}
