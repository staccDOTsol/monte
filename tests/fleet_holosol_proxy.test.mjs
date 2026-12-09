import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "holosol-proxy-"));
const session = path.join(dir, "session.json");
fs.writeFileSync(
  session,
  JSON.stringify({
    sessionToken: "uat-token-a",
    sessionsByFeePayer: { other: { sessionToken: "uat-token-b" }, blank: { sessionToken: "  " } },
  }),
);
process.env.HOLOSOL_SESSION_FILE = session;
process.env.HOLOSOL_PROXY_PORT = "0";

const proxy = await import("../ops/holosol/local_proxy.mjs");

test("session tokens stay out of the health body", () => {
  assert.deepEqual(proxy.loadSessionTokens(JSON.parse(fs.readFileSync(session, "utf8"))), [
    "uat-token-a",
    "uat-token-b",
  ]);
  const body = proxy.healthBody();
  const encoded = JSON.stringify(body);
  assert.equal(body.tokensLoaded, 2);
  assert.equal(body.sessionConfigured, true);
  assert.equal(encoded.includes("uat-token-a"), false);
  assert.equal(encoded.includes("uat-token-b"), false);
});

test("loopback health does not read a home-directory session", async () => {
  const server = proxy.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const response = await new Promise((resolve, reject) => {
    http
      .get(`http://127.0.0.1:${port}/health`, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))));
      })
      .on("error", reject);
  });
  server.close();
  assert.equal(response.ok, true);
  assert.equal(response.tokensLoaded, 2);
  assert.equal(JSON.stringify(response).includes("uat-token"), false);
});
