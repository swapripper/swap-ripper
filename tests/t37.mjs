// Admin keys never travel in URLs: the pages POST them, and POST works for policy_status and paywall_stats.
import w from "../worker.js";
const TOK = [{ assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" }];
globalThis.fetch = async (u) => (String(u).endsWith("/v0/tokens") ? new Response(JSON.stringify(TOK)) : new Response("{}", { status: 500 }));
const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { store.delete(k); } };
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv };
const B = "https://x.dev";
let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const post = async (path, body) => { const r = await w.fetch(new Request(B + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env, { waitUntil() {} }); return { status: r.status, data: await r.json() }; };
const page = async (p) => (await w.fetch(new Request(B + p), env, { waitUntil() {} })).text();

const pol = await post("/api/limits", { max_per_payment_usd: 20, max_per_day_usd: 50 });
const st = await post("/api/policy", { policy_id: pol.data.policy_id, admin_key: pol.data.admin_key });
ck("POST /api/policy with admin_key in the body returns the log", st.status === 200 && Array.isArray(st.data.log), JSON.stringify(st.data));
const pw = await post("/api/paywall", { upstream_url: "https://api.example.com/v1", price_per_pack: "1", calls_per_pack: 10, recipient: "0x1111111111111111111111111111111111111111" });
const ps = await post("/api/paywall_stats", { paywall_id: pw.data.paywall_id, admin_key: pw.data.admin_key });
ck("POST /api/paywall_stats with admin_key in the body works", ps.status === 200 && ps.data.stats, JSON.stringify(ps.data).slice(0, 200));
const lim = await page("/limits"), sell = await page("/sell");
ck("/limits and /sell never put admin_key in a URL", !/URLSearchParams\(\{[^}]*admin_key/.test(lim + sell) && /post\("\/api\/policy"/.test(lim) && /post\("\/api\/paywall_stats"/.test(sell));
const spec = JSON.parse(await page("/openapi.json"));
ck("OpenAPI has no admin_key query parameters", !JSON.stringify(spec).includes('"name":"admin_key","in":"query"'));
console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
