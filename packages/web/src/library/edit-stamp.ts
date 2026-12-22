/** The time to record for an edit. Always later than the version it replaces:
 *  that one may come from a device whose clock runs ahead, and cloud sync keeps
 *  the later of two edits. A song never edited counts from when it was added. */
export function editStamp(previous: { updatedAt?: number; addedAt?: number }, now: number): number {
  return Math.max(now, (previous.updatedAt ?? previous.addedAt ?? 0) + 1);
}
