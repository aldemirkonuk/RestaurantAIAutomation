/** Waits for every read, then rejects with the first refusal: one that failed early must not end the wait for the rest. */
export async function allRead(reads: readonly unknown[]): Promise<void> {
  for (const r of await Promise.allSettled(reads)) if (r.status === 'rejected') throw r.reason;
}
