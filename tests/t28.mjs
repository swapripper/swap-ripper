// Approval lock and ntfy safety: weak ntfy topics refused, failed alerts fall back honestly,
// alert URL with a threshold at/above the per-payment cap refused, receipts work by payment_ref.
import w from "../worker.js";

const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 },
];
let alertStatus = 200;
globalThis.fetch = async (u) => {
  const url = String(u);
  if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  if (url.startsWith("https://ntfy.sh/")) return new Response("x", { status: alertStatus });
  return new Response("{}", { status: 500 });
};
const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { store.delete(k); } };
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "unit-test-secret" };
const B = "https://x.dev";
let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const post = async (path, body) => { const r = await w.fetch(new Request(B + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env, { waitUntil() {} }); return { status: r.status, data: await r.json() }; };
const get = async (path) => { const r = await w.fetch(new Request(B + path), env, { waitUntil() {} }); return { status: r.status, data: await r.json() }; };
const PAY = { token: "USDC", chain: "base", amount_out: "12", pay_with_token: "SOL", pay_with_chain: "sol",
  recipient: "0x1111111111111111111111111111111111111111", refund_address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", test: true };

const weak = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, approve_above_usd: 5, approval_webhook_url: "https://ntfy.sh/my-agent-approvals" });
ck("guessable ntfy topic refused", weak.status === 400 && /ntfy\.sh topics are public/.test(weak.data.error) && /https:\/\/ntfy\.sh\/sr-[a-z0-9]{24}/.test(weak.data.error), JSON.stringify(weak.data));

const never = await post("/api/limits", { max_per_payment_usd: 20, max_per_day_usd: 100, approve_above_usd: 20, approval_webhook_url: "https://ntfy.sh/sr-abcdefghijkmnpqrstuvwxyz" });
ck("alert URL with threshold >= per-payment cap refused", never.status === 400 && /would never be used/.test(never.data.error), JSON.stringify(never.data));

const pol = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, approve_above_usd: 5, approval_webhook_url: "https://ntfy.sh/sr-abcdefghijkmnpqrstuvwxyz" });
ck("long random ntfy topic accepted, with safety note", pol.status === 200 && /Only approve links that start with https:\/\/x\.dev\/w\//.test(pol.data.approval_alerts.safety), JSON.stringify(pol.data).slice(0, 300));

alertStatus = 500;
const failed = await post(`/api/p/${pol.data.policy_id}/pay`, PAY);
ck("failed alert: alert_sent=false and agent gets wallet_link to hand over", failed.status === 200 && failed.data.approval.alert_sent === false &&
  !!failed.data.wallet_link && !failed.data.deposit_address && /alert couldn't be delivered/.test(failed.data.next_steps.join(" ")), JSON.stringify(failed.data).slice(0, 400));

alertStatus = 200;
const ok = await post(`/api/p/${pol.data.policy_id}/pay`, PAY);
ck("delivered alert: no wallet_link, no deposit address", ok.status === 200 && ok.data.approval.alert_sent === true && !ok.data.wallet_link && !ok.data.deposit_address);

// test deposits complete after ~15s; wait so the receipt is issued
await new Promise((r) => setTimeout(r, 16000));
const rc = await get(`/api/receipt?payment_ref=${ok.data.payment_ref}`);
ck("receipt by payment_ref after completion", rc.status === 200 && rc.data.receipt && rc.data.receipt.status === "SUCCESS" && !!rc.data.signature, JSON.stringify(rc.data).slice(0, 300));

const lim = await (await w.fetch(new Request(`${B}/limits`), env, { waitUntil() {} })).text();
ck("/limits page offers a private ntfy link and no guessable example", lim.includes('id="ntfy"') && !lim.includes("my-agent-approvals"));

console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
