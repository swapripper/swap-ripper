// A paid pack activates even when it sits behind several unpaid packs on the same access key.
import w from "../worker.js";

const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 },
];
globalThis.fetch = async (u) => {
  const url = String(u);
  if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  if (url.startsWith("https://api.example.com/")) return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } });
  return new Response("{}", { status: 500 });
};
const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { store.delete(k); } };
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t34-secret" };
const B = "https://x.dev";
let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const post = async (path, body) => { const r = await w.fetch(new Request(B + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env, { waitUntil() {} }); return { status: r.status, data: await r.json() }; };
const evm = "0x1111111111111111111111111111111111111111", sol = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const pw = await post("/api/paywall", { upstream_url: "https://api.example.com/v1", price_per_pack: "1", calls_per_pack: 10, recipient: evm, test: true });
const first = await post("/api/buy", { paywall_id: pw.data.paywall_id });
const key = first.data.access_key;
let last;
for (let i = 0; i < 3; i++) last = await post("/api/buy", { paywall_id: pw.data.paywall_id, access_key: key });
ck("key has 4 pending packs", last.status === 200 && JSON.parse(store.get(`ak:${key}`)).pending.length === 4);

// pay only the 4th (newest) pack, in test mode
const paid = await post("/api/payany", { request: last.data.payment_link, pay_with_token: "SOL", pay_with_chain: "sol", refund_address: sol, test: true });
ck("4th pack paid (test mode)", paid.status === 200 && !!paid.data.deposit_address, JSON.stringify(paid.data).slice(0, 200));
await new Promise((r) => setTimeout(r, 16000)); // test deposits complete after ~15s

const res = await w.fetch(new Request(`${B}/g/${pw.data.paywall_id}/data`, { headers: { "X-Access-Key": key } }), env, { waitUntil() {} });
ck("the paid 4th pack activates right away", res.status === 200 && res.headers.get("X-Credits-Remaining") === "9", `${res.status} ${res.headers.get("X-Credits-Remaining")}`);

console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
