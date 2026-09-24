import * as assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { callDaemon } from "../../src/crit/daemon";

suite("callDaemon", () => {
  let server: http.Server;
  let port: number;
  let seen: { method: string | undefined; url: string | undefined; body: string; contentType: string | undefined };

  setup(async () => {
    seen = { method: undefined, url: undefined, body: "", contentType: undefined };
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        seen = {
          method: req.method,
          url: req.url,
          body: Buffer.concat(chunks).toString("utf8"),
          contentType: req.headers["content-type"],
        };
        if (req.url?.includes("c_missing")) res.writeHead(404).end("Comment not found\n");
        else if (req.method === "DELETE") res.writeHead(204).end();
        else res.writeHead(200, { "content-type": "application/json" }).end('{"id":"c_1"}\n');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });
  teardown(() => new Promise<void>((resolve) => server.close(() => resolve())));

  test("sends the JSON body with PUT and returns the answer", async () => {
    const outcome = await callDaemon(
      { port },
      { method: "PUT", path: "/api/comment/c_1?path=a.ts", body: '{"body":"x"}' },
    );
    assert.deepEqual(outcome, { kind: "ok", body: '{"id":"c_1"}\n' });
    assert.deepEqual(seen, {
      method: "PUT",
      url: "/api/comment/c_1?path=a.ts",
      body: '{"body":"x"}',
      contentType: "application/json",
    });
    const deleted = await callDaemon({ port }, { method: "DELETE", path: "/api/comment/c_1?path=a.ts", body: "" });
    assert.deepEqual(deleted, { kind: "ok", body: "" });
    assert.equal(seen.method, "DELETE");
    assert.equal(seen.contentType, undefined, "no content type without a body");
  });

  test("reports a non-2xx answer and a refused connection as failures, never throws", async () => {
    const notFound = await callDaemon(
      { port },
      { method: "PUT", path: "/api/comment/c_missing?path=a.ts", body: "{}" },
    );
    assert.ok(notFound.kind === "failed" && notFound.message.includes("404") && notFound.message.includes("not found"));
    await new Promise<void>((resolve) => server.close(() => resolve()));
    server = http.createServer();
    const refused = await callDaemon({ port }, { method: "PUT", path: "/api/comment/c_1?path=a.ts", body: "{}" });
    assert.equal(refused.kind, "failed");
  });
});
