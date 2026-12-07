/**
 * Current time source. With FAKE_NOW the clock starts at that instant and then runs at
 * real speed, so reminders can be tested live against the static guide file.
 */
export function makeClock(fakeNow?: string): () => number {
  if (!fakeNow) return () => Date.now();
  const base = Date.parse(fakeNow);
  const realStart = Date.now();
  return () => base + (Date.now() - realStart);
}
