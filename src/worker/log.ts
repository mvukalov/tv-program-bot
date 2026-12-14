/** Logs an error as name and message only, never the object (request details could carry the token). */
export function logError(where: string, err: unknown): void {
  if (err instanceof Error) console.error(`${where}: ${err.name}: ${err.message}`);
  else console.error(`${where}: non-Error thrown (${typeof err})`);
}
