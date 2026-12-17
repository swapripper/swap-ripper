// Retry safety and limits: paywall purchases are idempotent on request_id, a retry while the first
// payment is still being set up is refused (no second payment), the Durable Object daily limit holds
// under simultaneous payments, and wallet links never treat a contract-less token as the native coin.
import w, { PolicyLedger } from "../worker.js";

const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "usdc-sol", blockchain: "sol", symbol: "USDC", decimals: 6, price: 1, contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 },
  { assetId: "foo-base", blockchain: "base", symbol: "FOO", decimals: 6, price: 1 }, // no contract address
];
let gate = null, quotes = 0;
globalThis.fetch = async (u) => {
  const url = String(u);
  if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  if (url.endsWith("/v0/quote")) {
    quotes++;
    if (gate) await gate.wait;
    return new Response(JSON.stringify({ quote: { depositAddress: `0x${String(quotes).padStart(40, "a")}`, amountIn: "50000000", amountInFormatted: "0.05",
      amountInUsd: "10.02", amountOutFormatted: "10", amountOutUsd: "10", deadline: new Date(Date.now() + 3600e3).toISOString() } }));
  }
  return new Response("{}", { status: 500 });
};
const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { store.delete(k); } };

// Fake Durable Object namespace: one PolicyLedger per name, requests handled one at a time like the real thing.
const ledgers = new Map();
const POLICY_LEDGER = {
  idFromName: (n) => n,
  get: (id) => {
    if (!ledgers.has(id)) {
      const data = new Map();
      const storage = { get: async (k) => data.get(k), put: async (k, v) => { data.set(k, v); },
        list: async () => new Map(data), delete: async (ks) => { for (const k of [].concat(ks)) data.delete(k); } };
      const obj = new PolicyLedger({ storage });
      let chain = Promise.resolve();
      ledgers.set(id, { fetch: (url, init) => { const p = chain.then(() => obj.fetch(new Request(url, init))); chain = p.catch(() => {}); return p; } });
    }
    return ledgers.get(id);
  },
};
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t31-secret", POLICY_LEDGER };
const B = "https://x.dev";
let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const post = async (path, body) => { const r = await w.fetch(new Request(B + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env, { waitUntil() {} }); return { status: r.status, data: await r.json() }; };
const get = async (path) => { const r = await w.fetch(new Request(B + path), env, { waitUntil() {} }); return { status: r.status, data: await r.json() }; };
const evm = "0x1111111111111111111111111111111111111111", sol = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

// 1. Paywall purchase retried with the same request_id returns the same key, invoice and payment
{
  const pw = await post("/api/paywall", { upstream_url: "https://api.example.com/v1", price_per_pack: "1", calls_per_pack: 100, recipient: evm, test: true });
  const buy = { paywall_id: pw.data.paywall_id, pay_with_token: "SOL", pay_with_chain: "sol", refund_address: sol, request_id: "buy-1" };
  const a = await post("/api/buy", buy), b = await post("/api/buy", buy);
  ck("retried buy_access returns the same access_key and invoice", a.status === 200 && b.status === 200 && a.data.access_key === b.data.access_key && a.data.invoice_id === b.data.invoice_id && b.data.idempotent_replay === true,
    JSON.stringify({ a: a.data.access_key, b: b.data.access_key, ai: a.data.invoice_id, bi: b.data.invoice_id }));
  ck("retried buy_access replays the same payment", a.data.payment.deposit_address && a.data.payment.deposit_address === b.data.payment.deposit_address && b.data.payment.idempotent_replay === true);
  const st = await post("/api/access", { access_key: a.data.access_key });
  ck("the key has exactly one pending pack", st.status === 200 && st.data.unpaid_packs.length === 1, JSON.stringify(st.data));
}

// 2. A retry while the first payment is still being quoted is refused instead of creating a second payment
{
  const PAY = { token: "USDC", chain: "base", amount_out: "10", pay_with_token: "SOL", pay_with_chain: "sol", recipient: evm, refund_address: sol, request_id: "pay-1" };
  let release; gate = { wait: new Promise((r) => { release = r; }) };
  quotes = 0;
  const first = post("/api/pay", PAY);
  while (quotes === 0) await new Promise((r) => setTimeout(r, 5));
  const second = await post("/api/pay", PAY);
  ck("retry during setup is refused", second.status === 400 && /still being set up/.test(second.data.error), JSON.stringify(second.data));
  release(); gate = null;
  const one = await first;
  const third = await post("/api/pay", PAY);
  ck("only one quote was created and the later retry replays it", quotes === 1 && one.status === 200 && third.data.deposit_address === one.data.deposit_address && third.data.idempotent_replay === true,
    JSON.stringify({ quotes, one: one.data.deposit_address, third: third.data.deposit_address }));
}

// 3. Daily limit holds when payments arrive at the same moment
{
  const pol = await post("/api/limits", { max_per_payment_usd: 45, max_per_day_usd: 50 });
  const P = { token: "USDC", chain: "base", amount_out: "40", pay_with_token: "SOL", pay_with_chain: "sol", recipient: evm, refund_address: sol, test: true };
  const res = await Promise.all([1, 2, 3, 4, 5].map(() => post(`/api/p/${pol.data.policy_id}/pay`, P)));
  const ok = res.filter((r) => r.status === 200).length;
  ck("5 simultaneous $40 payments on a $50/day limit: exactly 1 goes through", ok === 1, JSON.stringify(res.map((r) => r.status)));
  const later = await post(`/api/p/${pol.data.policy_id}/pay`, { ...P, amount_out: "5" });
  ck("a $5 payment afterwards still fits ($40 + $5 <= $50)", later.status === 200, JSON.stringify(later.data));
  const st = await get(`/api/p/${pol.data.policy_id}/policy?policy_id=${pol.data.policy_id}`);
  ck("policy_status reads real-money totals from the ledger (test payments don't count)", st.status === 200 && st.data.spent_today_usd === 0, JSON.stringify(st.data));
}

// 4. Wallet links never turn a contract-less token into a native-coin transfer
{
  const r = await post("/api/pay", { token: "USDC", chain: "sol", amount_out: "5", pay_with_token: "FOO", pay_with_chain: "base", recipient: sol, refund_address: evm, test: true });
  const page = r.data.wallet_link ? await (await w.fetch(new Request(r.data.wallet_link), env, { waitUntil() {} })).text() : "";
  ck("wallet page for a contract-less token has no native 'value=' transfer", r.status === 200 && page.length > 0 && !/ethereum:[^"']*\?value=/.test(page), JSON.stringify(r.data).slice(0, 200));
}

console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
