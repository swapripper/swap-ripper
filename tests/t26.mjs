// Regression tests for /pay test-mode & route polling, per-request waitUntil,
// webhook URL hardening, /server.json sync, and full /openapi.json coverage.
import w from "../worker.js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "usdc-sol", blockchain: "sol", symbol: "USDC", decimals: 6, price: 1, contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
];
globalThis.fetch = async (u) => {
  if (String(u).endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  return new Response("{}", { status: 500 });
};

const store = new Map();
const kv = {
  get: async (k) => store.get(k) ?? null,
  put: async (k, v) => { store.set(k, v); },
  list: async () => ({ keys: [] }),
  delete: async (k) => { store.delete(k); },
};
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", RECEIPT_SECRET: "test-secret-key-26", STATS: kv };
const B = "https://x.dev";
let fail = 0;
const ck = (name, ok, extra = "") => { console.log((ok ? "PASS " : "FAIL ") + name, ok ? "" : extra); if (!ok) fail++; };

// 1. /pay?test=1 propagates test mode and polls with route
{
  const url = `${B}/pay?to=0x1111111111111111111111111111111111111111&token=USDC&chain=base&amount=5&test=1`;
  const html = await (await w.fetch(new Request(url), env, { waitUntil() {} })).text();
  ck("/pay test=1 shows test banner", html.includes("Test payment link.") && html.includes('"test":true'));
  ck("/pay sends test:true to /api/pay", html.includes("if (C.test) body.test = true;"));
  ck("/pay polls /api/status with route", html.includes('route: j.route || ""'));

  const realHtml = await (await w.fetch(new Request(`${B}/pay?to=0x1111111111111111111111111111111111111111&token=USDC&chain=base&amount=5`), env, { waitUntil() {} })).text();
  ck("/pay without test=1 does not show test banner", !realHtml.includes("Test payment link.") && realHtml.includes('"test":false'));
}

// 2. Per-request waitUntil isolation (no shared global PENDING cross-wiring)
{
  let aCalled = 0, bCalled = 0;
  const ctxA = { waitUntil(p) { aCalled++; return p; } };
  const ctxB = { waitUntil(p) { bCalled++; return p; } };
  await Promise.all([
    w.fetch(new Request(`${B}/api/link?token=USDC&chain=base&recipient=0x1111111111111111111111111111111111111111`), env, ctxA),
    w.fetch(new Request(`${B}/api/link?token=USDC&chain=base&recipient=0x2222222222222222222222222222222222222222`), env, ctxB),
  ]);
  ck("concurrent requests each use their own ctx.waitUntil", aCalled > 0 && bCalled > 0, `a=${aCalled} b=${bCalled}`);
}

// 3. Webhook URL hardening
{
  const badUrls = [
    "https://sub.localhost/hook",
    "https://user:pass@example.com/hook",
    "https://swap-ripper.szydlow45.workers.dev/api/pay",
  ];
  for (const u of badUrls) {
    const r = await w.fetch(new Request(`${B}/api/link?token=USDC&chain=base&recipient=0x1111111111111111111111111111111111111111&webhook_url=${encodeURIComponent(u)}`), env, { waitUntil() {} });
    ck(`rejects unsafe webhook_url: ${u}`, r.status === 400, `status=${r.status}`);
  }
  const okR = await w.fetch(new Request(`${B}/api/link?token=USDC&chain=base&recipient=0x1111111111111111111111111111111111111111&webhook_url=${encodeURIComponent("https://example.com/webhook")}`), env, { waitUntil() {} });
  ck("accepts public https webhook_url", okR.status === 200, `status=${okR.status}`);
}

// 4. /server.json stays in sync with root server.json
{
  const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
  const fileJson = JSON.parse(readFileSync(join(rootDir, "server.json"), "utf8"));
  const liveJson = await (await w.fetch(new Request(`${B}/server.json`), env, { waitUntil() {} })).json();
  ck("/server.json matches schema, version, description, repository",
    liveJson.$schema === fileJson.$schema &&
    liveJson.version === fileJson.version &&
    liveJson.description === fileJson.description &&
    liveJson.repository?.url === fileJson.repository?.url &&
    liveJson.websiteUrl === B,
    JSON.stringify(liveJson));
}

// 5. /openapi.json documents all 26 REST endpoints
{
  const spec = await (await w.fetch(new Request(`${B}/openapi.json`), env, { waitUntil() {} })).json();
  const expected = [
    "tokens", "chains", "quote", "swap", "pay", "status", "prices", "compare", "text",
    "referrals", "link", "invoice", "receipt", "verify", "limits", "policy", "policy_enabled",
    "paywall", "paywalls", "buy", "access", "paywall_stats", "paywall_enabled", "gas", "x402", "payany",
  ];
  const missing = expected.filter((k) => !spec.paths[`/api/${k}`]);
  ck("/openapi.json covers all 26 REST routes", missing.length === 0, `missing: ${missing.join(", ")}`);
  const stParams = spec.paths["/api/status"].get.parameters;
  const rcParams = spec.paths["/api/receipt"].get.parameters;
  ck("/openapi.json documents payment_ref on /api/status and /api/receipt",
    stParams.some((p) => p.name === "payment_ref") && !stParams.find((p) => p.name === "deposit_address").required &&
    rcParams.some((p) => p.name === "payment_ref") && !rcParams.find((p) => p.name === "deposit_address").required);
}

// 6. verify_receipt rejects wrong-length and wrong-value signatures cleanly
{
  const r1 = await w.fetch(new Request(`${B}/api/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ receipt: { issuer: "Swap Ripper", status: "SUCCESS" }, signature: "short" }),
  }), env, { waitUntil() {} });
  const j1 = await r1.json();
  ck("verify_receipt rejects short signature", r1.status === 200 && j1.valid === false && j1.signature_valid === false);
}

console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
