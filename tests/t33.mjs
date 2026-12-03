// Everything that is paid in one payment must fit the $1,000 cap (paywall packs, payment links),
// and the cap tolerates small price moves (a stablecoin slightly above $1).
import w from "../worker.js";

const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1.0003, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 },
];
globalThis.fetch = async (u) => (String(u).endsWith("/v0/tokens") ? new Response(JSON.stringify(TOK)) : new Response("{}", { status: 500 }));
const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { store.delete(k); } };
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t33-secret" };
const B = "https://x.dev";
let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const post = async (path, body) => { const r = await w.fetch(new Request(B + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env, { waitUntil() {} }); return { status: r.status, data: await r.json() }; };
const get = async (path) => { const r = await w.fetch(new Request(B + path), env, { waitUntil() {} }); return { status: r.status, data: await r.json() }; };
const evm = "0x1111111111111111111111111111111111111111", sol = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const PW = { upstream_url: "https://api.example.com/v1", calls_per_pack: 100, recipient: evm };
let r = await post("/api/paywall", { ...PW, price_per_pack: "2000" });
ck("paywall pack over $1,000 refused (it could never be bought)", r.status === 400 && /at most \$1000/.test(r.data.error), JSON.stringify(r.data));
r = await post("/api/paywall", { ...PW, price_per_pack: "1000" });
ck("paywall pack of 1,000 USDC accepted", r.status === 200, JSON.stringify(r.data));

r = await get(`/api/link?token=USDC&chain=base&recipient=${evm}&amount=2000`);
ck("payment link over $1,000 refused", r.status === 400 && /at most \$1000/.test(r.data.error), JSON.stringify(r.data));
r = await get(`/api/link?token=USDC&chain=base&recipient=${evm}&amount=1000`);
ck("payment link for 1,000 USDC accepted (USDC at $1.0003)", r.status === 200 && r.data.payment_link.includes("amount=1000"), JSON.stringify(r.data));
r = await get(`/api/link?token=USDC&chain=base&recipient=${evm}`);
ck("payment link without an amount still works", r.status === 200);

r = await post("/api/pay", { token: "USDC", chain: "base", amount_out: "1000", pay_with_token: "SOL", pay_with_chain: "sol", recipient: evm, refund_address: sol, test: true });
ck("pay_exact 1,000 USDC with USDC slightly above $1 is allowed", r.status === 200, JSON.stringify(r.data).slice(0, 200));
r = await post("/api/pay", { token: "USDC", chain: "base", amount_out: "1020", pay_with_token: "SOL", pay_with_chain: "sol", recipient: evm, refund_address: sol, test: true });
ck("pay_exact 1,020 USDC is refused", r.status === 400 && /max per payment/.test(r.data.error), JSON.stringify(r.data));

console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
