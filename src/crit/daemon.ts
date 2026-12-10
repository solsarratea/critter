import * as http from "node:http";
import type { Failed } from "./cli";
import type { DaemonRequest } from "./reviewEdit";

type DaemonOutcome = { readonly kind: "ok"; readonly body: string } | Failed;

const TIMEOUT_MS = 5_000;
const HOST = "127.0.0.1";
const MAX_ANSWER_BYTES = 1024 * 1024;

export function callDaemon(
  endpoint: { readonly port: number },
  request: DaemonRequest,
  timeoutMs = TIMEOUT_MS,
): Promise<DaemonOutcome> {
  return new Promise((resolve) => {
    const at = `crit daemon at ${HOST}:${endpoint.port}`;
    let done = false;
    const settle = (outcome: DaemonOutcome): void => {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      resolve(outcome);
    };
    const req = http.request(
      {
        host: HOST,
        port: endpoint.port,
        path: request.path,
        method: request.method,
        headers: {
          ...(request.body === "" ? {} : { "content-type": "application/json" }),
          "content-length": Buffer.byteLength(request.body),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_ANSWER_BYTES) {
            settle({ kind: "failed", message: `${at}: the answer is larger than ${MAX_ANSWER_BYTES} bytes` });
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          const status = res.statusCode ?? 0;
          if (status >= 200 && status < 300) settle({ kind: "ok", body });
          else settle({ kind: "failed", message: `crit daemon answered ${status}: ${body.trim() || "no detail"}` });
        });
        // a connection that ends before the answer does gives no "end"
        res.on("close", () => settle({ kind: "failed", message: `${at}: the answer broke off` }));
      },
    );
    // for the whole call: the idle limit of a socket does not stop an answer that comes slowly
    const deadline = setTimeout(() => {
      settle({ kind: "failed", message: `${at}: no full answer within ${timeoutMs}ms` });
      req.destroy();
    }, timeoutMs);
    req.on("error", (error) => settle({ kind: "failed", message: `${at}: ${error.message}` }));
    req.end(request.body);
  });
}
