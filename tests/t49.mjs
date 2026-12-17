// Live cross-chain benchmark (/benchmark, /api/benchmark) and receipt verifier (/verify) tests
import w from "../worker.js";

const TOK = [
  { assetId: "usdc-sol", blockchain: "sol", symbol: "USDC", decimals: 6, price: 1, contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 },
  { assetId: "eth-base", blockchain: "base", symbol: "ETH", decimals: 18, price: 2500 },
  { assetId: "usdc-arb", blockchain: "arb", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" },
  { assetId: "eth-arb", blockchain: "arb", symbol: "ETH", decimals: 18, price: 2500 },
  { assetId: "usdc-eth", blockchain: "eth", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" },
];

globalThis.fetch = async (u, init = {}) => {
  const url = String(u);
  if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  if (url.includes("/v0/quote")) {
    const b = JSON.parse(init.body || "{}");
    const dstIsEth = String(b.destinationAsset || "").startsWith("eth");
    const outAmt = dstIsEth ? "0.0199" : "49.92";
    const inUsd = b.originAsset === "sol-sol" ? 50 : 50;
    return new Response(JSON.stringify({
      quote: {
        amountInFormatted: b.originAsset === "sol-sol" ? "0.25" : (b.originAsset === "eth-base" ? "0.02" : "50"),
        amountInUsd: String(inUsd),
        amountOutFormatted: outAmt,
        amountOutUsd: "49.92",
        minAmountOut: "1000000",
        timeEstimate: 14,
      },
    }));
  }
  if (url.includes("api.relay.link/quote/v3")) {
    const b = JSON.parse(init.body || "{}");
    // Alternate winners: Relay wins Arbitrum -> Base (destinationChainId 8453 & originChainId 42161), NEAR wins others
    const relayWinsThis = b.originChainId === 42161 && b.destinationChainId === 8453;
    const isEthDst = b.destinationCurrency === "0x0000000000000000000000000000000000000000";
    const out = isEthDst ? "0.0198" : (relayWinsThis ? "49.97" : "49.85");
    return new Response(JSON.stringify({
      details: {
        currencyIn: { amount: b.amount, amountFormatted: "50", amountUsd: "50" },
        currencyOut: { amountFormatted: out, amountUsd: "49.90", minimumAmount: "49000000" },
        timeEstimate: 2,
      },
    }));
  }
  return new Response("{}", { status: 500 });
};

const store = new Map();
let benchWrites = 0;
const kv = {
  get: async (k) => store.get(k) ?? null,
  put: async (k, v) => { if (k === "bench:v1") benchWrites++; store.set(k, v); },
  delete: async (k) => { store.delete(k); },
  list: async () => ({ keys: [], list_complete: true }),
};
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", RELAY_API_KEY: "rk", RELAY_FEE_TO: "0x1111111111111111111111111111111111111111", RECEIPT_SECRET: "t49-sec", STATS: kv };

let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const req = async (p, method = "GET") => {
  const r = await w.fetch(new Request("https://x.dev" + p, { method, headers: { "cf-connecting-ip": "198.51.100.49" } }), env, { waitUntil() {} });
  return { s: r.status, h: r.headers, t: await r.text() };
};

// 1. Initial GET /api/benchmark computes 6 routes and writes bench:v1 once
const b1 = await req("/api/benchmark");
const j1 = JSON.parse(b1.t);
ck("GET /api/benchmark 200", b1.s === 200 && j1.live === false, b1.t.slice(0, 200));
ck("benchmark returns 6 ok routes compared head-to-head", j1.latest?.routes?.length === 6 && j1.latest?.summary?.routes_ok === 6 && j1.latest?.summary?.both_quoted === 6, JSON.stringify(j1.latest?.summary));
ck("benchmark tallies both NEAR and Relay winners", j1.latest?.summary?.near_wins === 5 && j1.latest?.summary?.relay_wins === 1, JSON.stringify(j1.latest?.summary));
ck("benchmark persisted 1 snapshot to bench:v1", benchWrites === 1 && Array.isArray(j1.history) && j1.history.length === 1, JSON.stringify({ benchWrites, hist: j1.history?.length }));

// 2. GET /api/benchmark?live=1&usd=100 runs live without touching bench:v1
const b2 = await req("/api/benchmark?live=1&usd=100");
const j2 = JSON.parse(b2.t);
ck("GET /api/benchmark?live=1&usd=100 200 with no KV write", b2.s === 200 && j2.live === true && j2.latest?.usd_size === 100 && benchWrites === 1, JSON.stringify({ s: b2.s, live: j2.live, usd: j2.latest?.usd_size, benchWrites }));

// 3. POST /api/benchmark rejected with 405
const bPost = await req("/api/benchmark", "POST");
ck("POST /api/benchmark returns 405", bPost.s === 405, bPost.s);

// 4. scheduled() skips rewriting bench:v1 when <55 min old
const bg = [];
await w.scheduled({}, env, { waitUntil: (p) => bg.push(p) });
await Promise.all(bg);
ck("scheduled() respects 55-minute guard (zero extra KV writes)", benchWrites === 1, benchWrites);

// 5. HTML pages /benchmark, /live, /verify return 200 with strict CSP & expected UI
const hp = await req("/benchmark");
const hl = await req("/live");
const hv = await req("/verify");
ck("/benchmark returns 200 with strict CSP & UI", hp.s === 200 && hp.h.get("content-security-policy").includes("default-src 'self'") && hp.t.includes("/api/benchmark") && hp.t.includes("Race both networks live"));
ck("/live alias returns 200", hl.s === 200 && hl.t.includes("Cross-chain agent routing benchmark"));
ck("/verify returns 200 with strict CSP & UI", hv.s === 200 && hv.h.get("content-security-policy").includes("default-src 'self'") && hv.t.includes("/api/verify") && hv.t.includes("/.well-known/receipt-keys.json"));

if (fail) process.exit(1);
console.log("ALL t49 BENCHMARK & VERIFY TESTS PASSED");
