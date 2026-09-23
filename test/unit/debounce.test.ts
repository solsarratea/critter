import * as assert from "node:assert/strict";
import { debounceByKey } from "../../src/crit/debounce";

const tick = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite("debounceByKey", () => {
  test("collapses bursts per key, keeps keys independent, and dispose drops what is pending", async () => {
    const seen: string[] = [];
    const debounced = debounceByKey(
      (v: { k: string; n: number }) => v.k,
      30,
      (v) => seen.push(`${v.k}${v.n}`),
    );
    debounced.call({ k: "a", n: 1 });
    debounced.call({ k: "a", n: 2 });
    debounced.call({ k: "b", n: 1 });
    await tick(60);
    assert.deepEqual(seen, ["a2", "b1"]);

    debounced.call({ k: "a", n: 3 });
    debounced.dispose();
    await tick(60);
    assert.deepEqual(seen, ["a2", "b1"]);
  });
});
