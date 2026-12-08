import * as assert from "node:assert/strict";

/** A test for a defect that is known and not fixed. `desired` asserts the correct behavior.
 *  The test passes while that assertion fails, and its title shows the defect in each run.
 *  When the fix lands, the assertion holds and this test fails: change it to `test(...)`.
 *  `blockedOn` skips the test with the reason in the title, for a platform that cannot run it. */
export function knownDefect(id: string, title: string, desired: () => Promise<void>, blockedOn?: string): void {
  const name = `known defect ${id}: ${title}`;
  if (blockedOn !== undefined) {
    test.skip(`${name} (blocked: ${blockedOn})`, () => undefined);
    return;
  }
  test(name, async () => {
    try {
      await desired();
    } catch (error: unknown) {
      if (error instanceof assert.AssertionError) return;
      throw error;
    }
    assert.fail(`${id} no longer fails, so the defect looks fixed. Change knownDefect(...) to test(...).`);
  });
}
