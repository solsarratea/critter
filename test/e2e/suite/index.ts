import * as fs from "node:fs";
import * as path from "node:path";
import Mocha from "mocha";

export async function run(): Promise<void> {
  const mocha = new Mocha({ ui: "tdd", color: true, timeout: 20_000 });
  const suiteDir = __dirname;
  for (const file of fs.readdirSync(suiteDir)) {
    if (file.endsWith(".test.js")) {
      mocha.addFile(path.join(suiteDir, file));
    }
  }
  try {
    await mocha.loadFilesAsync();
  } catch (error: unknown) {
    console.error("failed to load a suite file:", error);
    throw error;
  }
  const resultsFile = process.env["CRIT_TEST_RESULTS"];
  const trace = (line: string): void => {
    if (resultsFile !== undefined && resultsFile !== "")
      fs.appendFileSync(`${resultsFile}.log`, `${new Date().toISOString()} ${line}\n`);
  };
  process.on("unhandledRejection", (reason) =>
    trace(`unhandledRejection ${reason instanceof Error ? reason.stack : String(reason)}`),
  );
  process.on("uncaughtException", (error) => trace(`uncaughtException ${error.stack ?? error.message}`));
  await new Promise<void>((resolve, reject) => {
    const runner = mocha.run((failures) => {
      // The host's stdout can be cut off; the results file is what runTest.ts trusts.
      if (resultsFile !== undefined && resultsFile !== "") {
        const stats = runner.stats ?? { passes: 0, failures, tests: 0, pending: 0 };
        fs.writeFileSync(
          resultsFile,
          JSON.stringify({
            passes: stats.passes,
            failures: stats.failures,
            tests: stats.tests,
            pending: stats.pending,
          }),
        );
      }
      trace(`mocha done failures=${failures}`);
      if (failures > 0) reject(new Error(`${failures} test(s) failed.`));
      else resolve();
    });
    runner.on("hook", (hook) => trace(`hook start ${hook.fullTitle()}`));
    runner.on("hook end", (hook) => trace(`hook end ${hook.fullTitle()}`));
    runner.on("test", (test) => trace(`test start ${test.fullTitle()}`));
    runner.on("test end", (test) => trace(`test end ${test.fullTitle()} ${test.state ?? ""}`));
  });
}
