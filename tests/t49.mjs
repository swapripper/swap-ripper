// Benchmark removal (/benchmark, /live, /api/benchmark return 404; no scheduled KV polling) and receipt verifier (/verify) tests
import w from "../worker.js";

const store = new Map();
let benchWrites = 0;
const kv = {
  get: async (k) => store.get(k) ?? null,
  put: async (k, v) => { if (k === "bench:v1") benchWrites++; store.set(k, v); },
  delete: async (k) => { store.delete(k); },
  list: async () => ({ keys: [], list_complete: true }),
};
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", RECEIPT_SECRET: "t49-sec", STATS: kv };

let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const req = async (p, method = "GET") => {
  const r = await w.fetch(new Request("https://x.dev" + p, { method, headers: { "cf-connecting-ip": "198.51.100.49" } }), env, { waitUntil() {} });
  return { s: r.status, h: r.headers, t: await r.text() };
};

// 1. Public aggregate benchmark routes and cron writes are removed (404, 0 writes)
const b1 = await req("/api/benchmark");
const b2 = await req("/api/benchmark?live=1&usd=100");
const bPost = await req("/api/benchmark", "POST");
const hp = await req("/benchmark");
const hl = await req("/live");
ck("GET /api/benchmark returns 404", b1.s === 404, b1.s);
ck("GET /api/benchmark?live=1 returns 404", b2.s === 404, b2.s);
ck("POST /api/benchmark returns 404", bPost.s === 404, bPost.s);
ck("GET /benchmark returns 404", hp.s === 404, hp.s);
ck("GET /live returns 404", hl.s === 404, hl.s);
ck("zero bench:v1 KV writes", benchWrites === 0, benchWrites);

// 2. scheduled() runs cleanly without writing bench:v1
const bg = [];
await w.scheduled({}, env, { waitUntil: (p) => bg.push(p) });
await Promise.all(bg);
ck("scheduled() runs with zero bench:v1 KV writes", benchWrites === 0, benchWrites);

// 3. /verify returns 200 with strict CSP & expected UI and no /benchmark link
const hv = await req("/verify");
ck("/verify returns 200 with strict CSP & UI and no /benchmark", hv.s === 200 && hv.h.get("content-security-policy").includes("default-src 'self'") && hv.t.includes("/api/verify") && hv.t.includes("/.well-known/receipt-keys.json") && !hv.t.includes("/benchmark"));

// 4. Primary discovery & UI endpoints contain no /benchmark or /api/benchmark references
for (const p of ["/", "/pay", "/llms.txt", "/openapi.json"]) {
  const r = await req(p);
  ck(p + " returns 200 with no /benchmark links", r.s === 200 && !r.t.includes("/benchmark"), "status=" + r.s);
}

if (fail) process.exit(1);
console.log("ALL t49 BENCHMARK-REMOVAL & VERIFY TESTS PASSED");
