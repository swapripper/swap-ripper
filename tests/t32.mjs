// Honest limits wording, payment rate limit, MCP batch cap, owner's pending-approval list,
// flat fee (no dead discount tiers) and version 3.8.0.
import w from "../worker.js";
import { readFileSync } from "node:fs";

const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 },
];
globalThis.fetch = async (u) => {
  const url = String(u);
  if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  if (url.startsWith("https://ntfy.sh/")) return new Response("ok");
  return new Response("{}", { status: 500 });
};
const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { store.delete(k); } };
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t32-secret" };
const B = "https://x.dev";
let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const req = (path, init = {}, ip = "198.51.100.1") => w.fetch(new Request(B + path, { ...init, headers: { "content-type": "application/json", "cf-connecting-ip": ip, ...(init.headers || {}) } }), env, { waitUntil() {} });
const post = async (path, body, ip) => { const r = await req(path, { method: "POST", body: JSON.stringify(body) }, ip); return { status: r.status, data: await r.json() }; };
const get = async (path, ip) => { const r = await req(path, {}, ip); return { status: r.status, data: await r.json() }; };
const evm = "0x1111111111111111111111111111111111111111", sol = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const TESTPAY = { token: "USDC", chain: "base", amount_out: "12", pay_with_token: "SOL", pay_with_chain: "sol", recipient: evm, refund_address: sol, test: true };

// 1. Honest wording about what limits can and can't stop
{
  const pol = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, approve_above_usd: 5 }, "198.51.100.10");
  const txt = pol.data.how_to_use.join(" ");
  ck("policy reply says limits cover payments through Swap Ripper only", /holds its own wallet keys, it could still pay without Swap Ripper/.test(txt) && !/can't skip/.test(txt), txt);
  const lim = await (await req("/limits")).text();
  ck("/limits page explains the same", lim.includes("Limits cover payments made through Swap Ripper") && !lim.includes("so your agent can't pay without you"));
  const home = await (await req("/")).text();
  ck("homepage qualifies 'wait for your tap'", home.includes("bigger ones wait for your tap (for payments made through Swap Ripper)"));
}

// 2. Pending approvals: listed for the owner (admin_key), never for anyone else
{
  const pol = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, approve_above_usd: 5, approval_webhook_url: "https://ntfy.sh/sr-abcdefghijkmnpqrstuvwxyz" }, "198.51.100.11");
  const pay = await post(`/api/p/${pol.data.policy_id}/pay`, TESTPAY, "198.51.100.11");
  ck("over-limit payment is approval-locked", pay.status === 200 && pay.data.approval_required === true && !pay.data.wallet_link, JSON.stringify(pay.data).slice(0, 200));
  const own = await post("/api/policy", { policy_id: pol.data.policy_id, admin_key: pol.data.admin_key }, "198.51.100.11");
  const p0 = own.data.pending_approvals && own.data.pending_approvals[0];
  ck("owner sees the pending approval with its link", own.status === 200 && p0 && p0.payment_ref === pay.data.payment_ref && /^https:\/\/x\.dev\/w\//.test(p0.wallet_link) && p0.usd === 12, JSON.stringify(own.data).slice(0, 300));
  const anon = await get(`/api/policy?policy_id=${pol.data.policy_id}`, "198.51.100.11");
  ck("without admin_key no pending approvals are shown", anon.status === 200 && anon.data.pending_approvals === undefined && !JSON.stringify(anon.data).includes("/w/"));
  const agent = await get(`/api/p/${pol.data.policy_id}/policy`, "198.51.100.11");
  ck("the agent's policy connection can't see them either", agent.status === 200 && !JSON.stringify(agent.data).includes("/w/"), JSON.stringify(agent.data).slice(0, 200));
}

// 3. Payment rate limit: 30 a minute per address, other addresses unaffected
{
  const ip = "198.51.100.20";
  let last;
  for (let i = 0; i < 31; i++) last = await post("/api/pay", { ...TESTPAY, amount_out: "1" }, ip);
  ck("31st payment request in a minute is refused (429)", last.status === 429 && /Too many payment requests/.test(last.data.error), JSON.stringify(last.data));
  const other = await post("/api/pay", { ...TESTPAY, amount_out: "1" }, "198.51.100.21");
  ck("another address still works", other.status === 200);
}

// 4. MCP batch cap
{
  const msgs = Array.from({ length: 21 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "ping" }));
  const big = await req("/mcp", { method: "POST", body: JSON.stringify(msgs) }, "198.51.100.30");
  const j = await big.json();
  ck("batch of 21 refused", big.status === 400 && /Batch too large/.test(j.error.message), JSON.stringify(j));
  const ok = await req("/mcp", { method: "POST", body: JSON.stringify(msgs.slice(0, 20)) }, "198.51.100.30");
  ck("batch of 20 accepted", ok.status === 200 && (await ok.json()).length === 20);
}

// 5. Flat fee, no dead discount tiers; version 3.8.0 everywhere
{
  const pay = await post("/api/pay", TESTPAY, "198.51.100.40");
  ck("fees show a flat fee with no volume_discounts", pay.status === 200 && pay.data.fees.service_fee_bps === 20 && pay.data.fees.volume_discounts === undefined, JSON.stringify(pay.data.fees));
  const h = await get("/health", "198.51.100.40");
  const sj = JSON.parse(readFileSync(new URL("../server.json", import.meta.url), "utf8"));
  ck("version 3.8.1 in /health and server.json", h.data.version === "3.8.1" && sj.version === "3.8.1");
}

console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
