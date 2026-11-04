/**
 * Rejects with UpstreamTimeoutError when the promise doesn't settle within
 * timeoutMs. The underlying promise keeps running detached: this bounds how
 * long a request may occupy a Cloud Run instance, it does not cancel work.
 * Detached hangs are what pinned ~10 instances at 24/7 billable time when a
 * downstream call (Firestore, FCM, an external fetch) silently stalled, so
 * every request that awaits unbounded I/O should race against this.
 */
export class UpstreamTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UpstreamTimeoutError";
  }
}

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new UpstreamTimeoutError(`${label} did not complete within ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}
