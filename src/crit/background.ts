import { errorMessage } from "./errors";

/** Runs `promise` without awaiting it. A rejection reaches `log` as "`what`: message"
 *  instead of the extension host's unhandled-rejection list. */
export function background(promise: Promise<unknown>, log: (text: string) => void, what: string): void {
  promise.catch((error: unknown) => log(`${what}: ${errorMessage(error)}`));
}
