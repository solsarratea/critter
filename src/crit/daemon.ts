import * as http from "node:http";
import type { Failed } from "./cli";
import type { DaemonRequest } from "./reviewEdit";

type DaemonOutcome = { readonly kind: "ok"; readonly body: string } | Failed;

const TIMEOUT_MS = 5_000;
const HOST = "127.0.0.1";

export function callDaemon(endpoint: { readonly port: number }, request: DaemonRequest): Promise<DaemonOutcome> {
  return new Promise((resolve) => {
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
        timeout: TIMEOUT_MS,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          const status = res.statusCode ?? 0;
          if (status >= 200 && status < 300) resolve({ kind: "ok", body });
          else resolve({ kind: "failed", message: `crit daemon answered ${status}: ${body.trim() || "no detail"}` });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error(`no answer within ${TIMEOUT_MS}ms`)));
    req.on("error", (error) =>
      resolve({ kind: "failed", message: `crit daemon at ${HOST}:${endpoint.port}: ${error.message}` }),
    );
    req.end(request.body);
  });
}
