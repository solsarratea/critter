/** The message of whatever a `catch` hands over. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
