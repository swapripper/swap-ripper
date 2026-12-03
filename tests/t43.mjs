// End-to-end walk of the four real flows in test mode, checking each step's reply makes sense to its user.
import w, { PolicyLedger } from "../worker.js";
const TOK = [{ assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 }];
globalThis.fetch = async (u) => { const url = String(u); if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  if (url.startsWith("https://ntfy.sh/")) return new Response("ok"); if (url.startsWith("https://api.example.com/")) return new Response(JSON.stringify({ data: 1 }), { headers: { "content-type": "application/json" } });
  return new Response("{}", { status: 500 }); };
const store = new Map();
const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { store.delete(k); } };
const ledgers = new Map();
const POLICY_LEDGER = { idFromName: (n) => n, get: (id) => { if (!ledgers.has(id)) { const d = new Map(); const o = new PolicyLedger({ storage: { get: async (k) => d.get(k), put: async (k, v) => { d.set(k, v); }, list: async () => new Map(d), delete: async () => {} } }); ledgers.set(id, { fetch: (u, i) => o.fetch(new Request(u, i)) }); } return ledgers.get(id); } };
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "flows", POLICY_LEDGER };
const B = "https://x.dev"; let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const req = async (p, b, h = {}) => { const r = await w.fetch(new Request(B + p, b ? { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(b) } : { headers: h }), env, { waitUntil() {} }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { s: r.status, j, h: r.headers }; };
const mcp = async (path, name, args) => (await req(path, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).j.result;
const evm = "0x1111111111111111111111111111111111111111", sol = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// SELLER
const pw = await req("/api/paywall", { upstream_url: "https://api.example.com/v1", price_per_pack: "1", calls_per_pack: 3, recipient: evm, name: "Data API", listed: true, test: true });
ck("seller: paywall created with gateway and admin key", pw.s === 200 && pw.j.gateway_url && pw.j.admin_key);
const g402 = await req(`/g/${pw.j.paywall_id}/x`);
ck("seller: unpaid call gets 402 with how to pay", g402.s === 402 && g402.j.how_to_pay);
// AGENT buys via pay tool
const buy = await mcp("/mcp", "pay", { request: `${B}/g/${pw.j.paywall_id}/x`, pay_with_token: "SOL", pay_with_chain: "sol", refund_address: sol, request_id: "flow-buy" });
ck("agent: pay on a /g/ URL buys a pack", buy && !buy.isError && /^ak_/.test(buy.structuredContent.access_key), JSON.stringify(buy).slice(0, 200));
await wait(16000);
const call = await req(`/g/${pw.j.paywall_id}/x`, null, { "X-Access-Key": buy.structuredContent.access_key });
ck("agent: paid call forwarded, credits shown", call.s === 200 && call.h.get("X-Credits-Remaining") === "2", `${call.s}`);
const stats = await req("/api/paywall_stats", { paywall_id: pw.j.paywall_id, admin_key: pw.j.admin_key });
ck("seller: stats show the sale", stats.s === 200 && stats.j.stats.packs === 1, JSON.stringify(stats.j).slice(0, 200));

// OWNER + AGENT with limits
const pol = await req("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, approve_above_usd: 5, approval_webhook_url: "https://ntfy.sh/sr-flowsflowsflowsflows01", label: "bot" });
const small = await mcp(`/mcp/p/${pol.j.policy_id}`, "pay", { request: `send 2 USDC to ${evm} on base`, pay_with_token: "SOL", pay_with_chain: "sol", refund_address: sol, test: true });
ck("agent: small payment goes through with deposit instructions", small && !small.isError && small.structuredContent.deposit_address && small.structuredContent.send_exactly);
const big = await mcp(`/mcp/p/${pol.j.policy_id}`, "pay", { request: `send 20 USDC to ${evm} on base`, pay_with_token: "SOL", pay_with_chain: "sol", refund_address: sol, test: true });
const bs = big && big.structuredContent;
ck("agent: big payment is locked and trackable", bs && bs.approval_required && !bs.deposit_address && !bs.wallet_link && /^apr_/.test(bs.payment_ref));
const own = await req("/api/policy", { policy_id: pol.j.policy_id, admin_key: pol.j.admin_key });
const link = own.j.pending_approvals[0].wallet_link;
const pg = await req(link.replace(B, ""));
ck("owner: approval page opens from the pending list", pg.s === 200 && String(pg.j).includes("Your approval is needed"));
await wait(16000);
const st = await mcp(`/mcp/p/${pol.j.policy_id}`, "get_swap_status", { payment_ref: bs.payment_ref });
const rc = await mcp(`/mcp/p/${pol.j.policy_id}`, "get_receipt", { payment_ref: bs.payment_ref });
ck("agent: status and signed receipt via payment_ref", st.structuredContent.status === "SUCCESS" && rc.structuredContent.receipt && rc.structuredContent.signature);
ck("owner: log has both payments, totals match", own.j.log.length === 2 && own.j.spent_today_usd === 0, JSON.stringify(own.j).slice(0, 200)); // test-mode spend is in the test bucket

// PAYER via payment link
const pl = await req(`/api/link?token=USDC&chain=base&recipient=${evm}&amount=5&test=1`);
const page = await req(new URL(pl.j.payment_link).pathname + new URL(pl.j.payment_link).search);
ck("payer: link page loads with test banner", page.s === 200 && String(page.j).includes("Test payment link"));
const pay = await req("/api/pay", { token: "USDC", chain: "base", amount_out: "5", pay_with_token: "SOL", pay_with_chain: "sol", recipient: evm, refund_address: sol, invoice: pl.j.invoice_id, test: true });
await wait(16000);
const inv = await req(`/api/invoice?invoice_id=${pl.j.invoice_id}`);
ck("payer/seller: invoice shows paid", inv.s === 200 && inv.j.paid === true, JSON.stringify(inv.j).slice(0, 200));
console.log(fail ? `\n${fail} FAILED` : "\nall flows passed");
process.exit(fail ? 1 : 0);
