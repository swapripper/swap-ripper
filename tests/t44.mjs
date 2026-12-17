// Regression tests for pass-1 review fixes:
// - micro-dollar policy spend precision (sub-cent payments can't bypass daily caps)
// - paywall same-token purchase guard (never tell buyer to send directly when credits can't auto-activate)
// - OFAC sanctions & BLOCKLIST on fund_x402 and direct pay paths
// - PolicyLedger release when saveApprovalRef fails + exact receives in pending_approvals / wallet_link
// - direct-payment request_id idempotency on policy connections
// - create_swap smart-route ignores broken NEAR amountOutFormatted and malformed minAmountOut
// - paywall / webhook storage edge cases, paused-worker scheduled(), verify_receipt array guard, invalid deadline, BC1 case-insensitivity
import w, { PolicyLedger } from "../worker.js";
import paused from "../paused-worker.js";

const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "usdc-sol", blockchain: "sol", symbol: "USDC", decimals: 6, price: 1, contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 },
  { assetId: "btc-btc", blockchain: "btc", symbol: "BTC", decimals: 8, price: 60000 },
  { assetId: "noprice-base", blockchain: "base", symbol: "NOPRICE", decimals: 6, price: 0, contractAddress: "0x2222222222222222222222222222222222222222" },
];
const evm = "0x1111111111111111111111111111111111111111";
const blockedAddr = "0x9999999999999999999999999999999999999999";
const ofacAddr = "0x0330070fd38ec3bb94f58fa55d40368271e9e54a";
const sol = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const btcUpper = "BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4";

let nearMode = "ok", relayMode = "ok", upstreamStatus = 200;
globalThis.fetch = async (u) => {
  const url = String(u);
  if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  if (url.includes("/v0/quote")) {
    if (nearMode === "bad_out") {
      return new Response(JSON.stringify({ quote: { depositAddress: "0x" + "aa".repeat(20), amountIn: "10000000", amountInFormatted: "10", amountOutFormatted: "NaN", amountInUsd: "10", amountOutUsd: "10", minAmountOut: "bad" } }));
    }
    return new Response(JSON.stringify({ quote: { depositAddress: "0x" + "ab".repeat(20), amountIn: "10000000", amountInFormatted: "10", amountOutFormatted: "9.95", amountInUsd: "10", amountOutUsd: "9.95", minAmountOut: "not-a-number", deadline: "not-a-date" } }));
  }
  if (url.includes("api.relay.link/quote/v3")) {
    if (relayMode === "ok") {
      return new Response(JSON.stringify({
        requestId: "req1",
        steps: [{ id: "deposit", kind: "deposit", depositAddress: { address: "0x" + "cd".repeat(20), type: "strict" } }],
        details: { currencyIn: { amount: "10000000", amountFormatted: "10", amountUsd: "10" }, currencyOut: { amountFormatted: "9.98", amountUsd: "9.98", minimumAmount: "9900000" }, timeEstimate: 2 },
      }));
    }
    return new Response("down", { status: 502 });
  }
  if (url.startsWith("https://api.example.com/")) {
    if (upstreamStatus === 302) return new Response("", { status: 302, headers: { location: "https://evil.example.com" } });
    return new Response(JSON.stringify({ ok: upstreamStatus === 200 }), { status: upstreamStatus, headers: { "content-type": "application/json" } });
  }
  return new Response("{}", { status: 500 });
};

const makeStore = (failPrefix = null) => {
  const store = new Map();
  const kv = {
    get: async (k) => store.get(k) ?? null,
    put: async (k, v) => { if (failPrefix && k.startsWith(failPrefix)) throw new Error("KV put failed: quota"); store.set(k, v); },
    list: async ({ prefix = "" } = {}) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }),
    delete: async (k) => { store.delete(k); },
  };
  const ledgers = new Map();
  const POLICY_LEDGER = {
    idFromName: (n) => n,
    get: (id) => {
      if (!ledgers.has(id)) {
        const d = new Map();
        const o = new PolicyLedger({ storage: { get: async (k) => d.get(k), put: async (k, v) => { d.set(k, v); }, list: async () => new Map(d), delete: async () => {} } });
        ledgers.set(id, { fetch: (u, i) => o.fetch(new Request(u, i)) });
      }
      return ledgers.get(id);
    },
  };
  return { store, kv, POLICY_LEDGER };
};

const B = "https://x.dev";
let fail = 0, ipN = 1;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const req = async (env, p, b, h = {}) => {
  const r = await w.fetch(new Request(B + p, b !== undefined
    ? { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100." + ((ipN++) % 250), ...h }, body: JSON.stringify(b) }
    : { headers: { "cf-connecting-ip": "198.51.100." + ((ipN++) % 250), ...h } }), env, { waitUntil() {} });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { s: r.status, j, h: r.headers };
};

// 1. Sub-cent payments cannot bypass daily spending cap (PolicyLedger DO + KV fallback)
for (const withDO of [true, false]) {
  const { kv, POLICY_LEDGER } = makeStore();
  const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t44", ...(withDO ? { POLICY_LEDGER } : {}) };
  const pol = await req(env, "/api/limits", { max_per_payment_usd: 1, max_per_day_usd: 0.01 });
  const p1 = await req(env, `/api/p/${pol.j.policy_id}/payany`, { request: `send 0.004 USDC to ${evm} on base`, pay_with_token: "USDC", pay_with_chain: "base", refund_address: evm });
  const p2 = await req(env, `/api/p/${pol.j.policy_id}/payany`, { request: `send 0.004 USDC to ${evm} on base`, pay_with_token: "USDC", pay_with_chain: "base", refund_address: evm });
  const p3 = await req(env, `/api/p/${pol.j.policy_id}/payany`, { request: `send 0.004 USDC to ${evm} on base`, pay_with_token: "USDC", pay_with_chain: "base", refund_address: evm });
  const st = await req(env, "/api/policy", { policy_id: pol.j.policy_id, admin_key: pol.j.admin_key });
  ck(`sub-cent daily limit enforced (${withDO ? "DO" : "KV"})`, p1.s === 200 && p2.s === 200 && p3.s === 400 && /daily limit/.test(p3.j.error) && st.j.spent_today_usd === 0.008, JSON.stringify({ p1: p1.s, p2: p2.s, p3: p3.j, st: st.j.spent_today_usd }));
}

// 2. Paywall same-token purchase guard (never tell buyer to send directly)
{
  const { store, kv } = makeStore();
  const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t44" };
  const pw = await req(env, "/api/paywall", { upstream_url: "https://api.example.com/v1", price_per_pack: "1", calls_per_pack: 5, recipient: evm, token: "USDC", chain: "base" });
  const beforeInv = [...store.keys()].filter((k) => k.startsWith("inv:")).length;
  const badBuy = await req(env, "/api/buy", { paywall_id: pw.j.paywall_id, pay_with_token: "USDC", pay_with_chain: "base", refund_address: evm });
  const afterInv = [...store.keys()].filter((k) => k.startsWith("inv:")).length;
  ck("buy_access refuses same-token purchase without creating orphan invoice", badBuy.s === 400 && /different token or chain/.test(badBuy.j.error) && beforeInv === afterInv, JSON.stringify(badBuy.j));
}

// 3. OFAC sanctions & BLOCKLIST on fund_x402 and direct pay paths
{
  const { kv } = makeStore();
  const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t44", BLOCKLIST: blockedAddr };
  const x402Ofac = { x402Version: 2, accepts: [{ scheme: "exact", network: "eip155:8453", amount: "1000000", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", payTo: ofacAddr }] };
  const r1 = await req(env, "/api/x402", { payment_required: x402Ofac, pay_with_token: "USDC", pay_with_chain: "base" });
  ck("fund_x402 blocks OFAC pay_to on direct path", r1.s === 400 && /OFAC|sanctions/i.test(r1.j.error), JSON.stringify(r1.j));
  const r2 = await req(env, "/api/x402", { payment_required: x402Ofac, pay_with_token: "SOL", pay_with_chain: "sol", wallet: evm, refund_address: sol, test: true });
  ck("fund_x402 blocks OFAC pay_to on swap path", r2.s === 400 && /OFAC|sanctions/i.test(r2.j.error), JSON.stringify(r2.j));
  const x402Blk = { x402Version: 2, accepts: [{ scheme: "exact", network: "eip155:8453", amount: "1000000", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", payTo: blockedAddr }] };
  const r3 = await req(env, "/api/x402", { payment_required: x402Blk, pay_with_token: "USDC@base" });
  ck("fund_x402 blocks BLOCKLIST pay_to", r3.s === 400 && /blocked/i.test(r3.j.error), JSON.stringify(r3.j));
  const r4 = await req(env, "/api/payany", { request: `send 5 USDC to ${blockedAddr} on base`, pay_with_token: "USDC", pay_with_chain: "base", refund_address: evm });
  ck("pay direct path enforces operator BLOCKLIST", r4.s === 400 && /blocked/i.test(r4.j.error), JSON.stringify(r4.j));
  const x402Ok = { x402Version: 2, accepts: [{ scheme: "exact", network: "eip155:8453", amount: "1000000", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", payTo: evm }] };
  const r5 = await req(env, "/api/x402", { payment_required: x402Ok, pay_with_token: "USDC@base" });
  ck("fund_x402 detects same token with inline @chain syntax", r5.s === 200 && r5.j.no_swap_needed === true, JSON.stringify(r5.j));
}

// 4. PolicyLedger spend released when saveApprovalRef fails, and exact receives populated when it succeeds
{
  const { kv, POLICY_LEDGER } = makeStore("apr:");
  const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t44", POLICY_LEDGER };
  const pol = await req(env, "/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 50, approve_above_usd: 5 });
  const bad = await req(env, `/api/p/${pol.j.policy_id}/pay`, { token: "USDC", chain: "base", amount_out: "20", pay_with_token: "SOL", pay_with_chain: "sol", recipient: evm, refund_address: sol });
  const st = await req(env, "/api/policy", { policy_id: pol.j.policy_id, admin_key: pol.j.admin_key });
  ck("failed saveApprovalRef releases PolicyLedger spend and does not pollute plog", bad.s === 400 && st.j.spent_today_usd === 0 && st.j.log.length === 0, JSON.stringify({ bad: bad.j, st: st.j }));
}
{
  const { kv, POLICY_LEDGER } = makeStore();
  const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t44", POLICY_LEDGER };
  const pol = await req(env, "/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 50, approve_above_usd: 5 });
  const ok = await req(env, `/api/p/${pol.j.policy_id}/pay`, { token: "USDC", chain: "base", amount_out: "20", pay_with_token: "SOL", pay_with_chain: "sol", recipient: evm, refund_address: sol, test: true });
  const st = await req(env, "/api/policy", { policy_id: pol.j.policy_id, admin_key: pol.j.admin_key });
  const wlPath = new URL(ok.j.wallet_link).pathname;
  const page = await req(env, wlPath);
  ck("exact receives populated in pending_approvals and wallet_link", st.j.pending_approvals[0].receives === "20 USDC on base" && String(page.j).includes("20 USDC on Base") && !String(page.j).includes("about 20"), JSON.stringify(st.j.pending_approvals[0]));
}

// 5. Direct-payment request_id idempotency on policy connections
{
  const { kv, POLICY_LEDGER } = makeStore();
  const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t44", POLICY_LEDGER };
  const pol = await req(env, "/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 10 });
  const body = { request: `send 6 USDC to ${evm} on base`, pay_with_token: "USDC", pay_with_chain: "base", refund_address: evm, request_id: "direct-1" };
  const r1 = await req(env, `/api/p/${pol.j.policy_id}/payany`, body);
  const r2 = await req(env, `/api/p/${pol.j.policy_id}/payany`, body);
  const r3 = await req(env, `/api/p/${pol.j.policy_id}/payany`, { ...body, request: `send 4 USDC to ${evm} on base` });
  const st = await req(env, "/api/policy", { policy_id: pol.j.policy_id, admin_key: pol.j.admin_key });
  ck("direct payment request_id replays without double-charging and rejects reuse", r1.s === 200 && r2.s === 200 && r2.j.idempotent_replay === true && r3.s === 400 && st.j.spent_today_usd === 6 && st.j.log.length === 1, JSON.stringify({ r2: r2.j, r3: r3.j, st: st.j }));
}

// 6. Smart-route ignores broken NEAR amountOutFormatted and guards malformed minAmountOut
{
  nearMode = "bad_out"; relayMode = "ok";
  const { kv } = makeStore();
  const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t44", RELAY_API_KEY: "k", RELAY_FEE_TO: "0x" + "ee".repeat(20) };
  const sw = await req(env, "/api/swap", { from_token: "USDC", from_chain: "sol", to_token: "USDC", to_chain: "base", amount: "10", recipient: evm, refund_address: sol });
  ck("create_swap picks valid Relay quote when NEAR returns NaN amountOutFormatted", sw.s === 200 && sw.j.route === "fast" && sw.j.estimated_amount_out === "9.98", JSON.stringify(sw.j));
  nearMode = "ok"; relayMode = "down";
  const sw2 = await req(env, "/api/swap", { from_token: "USDC", from_chain: "sol", to_token: "USDC", to_chain: "base", amount: "10", recipient: evm, refund_address: sol });
  const wp = await req(env, new URL(sw2.j.wallet_link).pathname);
  ck("malformed minAmountOut becomes null and invalid deadline never renders Invalid Date", sw2.s === 200 && sw2.j.minimum_amount_out === null && !String(wp.j).includes("Invalid Date"), JSON.stringify({ min: sw2.j.minimum_amount_out }));
  relayMode = "ok";
}

// 7. Paywall & webhook storage edge cases + gateway error hygiene + calls_served on refunded errors
{
  const { store, kv } = makeStore();
  const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t44" };
  const noPricePw = await req(env, "/api/paywall", { upstream_url: "https://api.example.com/v1", price_per_pack: "10", calls_per_pack: 10, recipient: evm, token: "NOPRICE", chain: "base" });
  ck("create_paywall rejects unpriced token on live paywall", noPricePw.s === 400 && /USD price/.test(noPricePw.j.error), JSON.stringify(noPricePw.j));

  const pw = await req(env, "/api/paywall", { upstream_url: "https://api.example.com/v1", price_per_pack: "1", calls_per_pack: 5, recipient: evm, token: "USDC", chain: "base", test: true });
  const b1 = await req(env, "/api/buy", { paywall_id: pw.j.paywall_id, request_id: "buy-1" });
  const b2 = await req(env, "/api/buy", { paywall_id: pw.j.paywall_id, request_id: "buy-1", access_key: "ak_aaaaaaaaaaaaaaaaaaaaaaaaaaaa" });
  ck("buy_access rejects request_id reused with different access_key", b1.s === 200 && b2.s === 400 && /different access_key/.test(b2.j.error), JSON.stringify(b2.j));

  // Refunded 500/302 gateway calls must not increment calls_served
  const ak = b1.j.access_key;
  const rec = JSON.parse(store.get(`ak:${ak}`));
  rec.calls_left = 10; rec.pending = [{ invoice: "inv_deaddeaddead", calls: 5, at: new Date(Date.now() - 3 * 864e5).toISOString() }];
  store.set(`ak:${ak}`, JSON.stringify(rec));
  const acc = await req(env, "/api/access", { access_key: ak });
  ck("activateCredits prunes expired/missing pending invoices", acc.s === 200 && acc.j.unpaid_packs.length === 0, JSON.stringify(acc.j));
  upstreamStatus = 500;
  const origRand = Math.random; Math.random = () => 0; // force sampling branch
  await req(env, `/g/${pw.j.paywall_id}/test`, undefined, { "X-Access-Key": ak });
  upstreamStatus = 302;
  const redir = await req(env, `/g/${pw.j.paywall_id}/test`, undefined, { "X-Access-Key": ak });
  Math.random = origRand; upstreamStatus = 200;
  const stats = await req(env, "/api/paywall_stats", { paywall_id: pw.j.paywall_id, admin_key: pw.j.admin_key });
  ck("refunded 500/302 calls do not increment calls_served", stats.j.stats.calls_served === 0 && /not used/.test(redir.j.error), JSON.stringify({ stats: stats.j.stats, redir: redir.j }));
}
{
  const { kv } = makeStore("inv:");
  const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t44" };
  const wh = await req(env, "/api/link", { token: "USDC", chain: "base", recipient: evm, amount: "5", webhook_url: "https://hooks.example.com/paid" });
  ck("create_payment_link throws if requested webhook cannot be stored", wh.s === 400 && /notifications couldn't be saved/i.test(wh.j.error), JSON.stringify(wh.j));
  // buyAccess with failing inv: put must not store null invoice
  const pw = await req(env, "/api/paywall", { upstream_url: "https://api.example.com/v1", price_per_pack: "1", calls_per_pack: 5, recipient: evm, token: "USDC", chain: "base" });
  const buy = await req(env, `/g/${pw.j.paywall_id}/_buy`, {});
  ck("buyAccess fails cleanly when invoice storage fails", buy.s === 400 && /storage unavailable/i.test(buy.j.error), JSON.stringify(buy.j));
}

// 8. paused-worker.js exports scheduled()
{
  let ok = typeof paused.scheduled === "function";
  if (ok) { try { await paused.scheduled({}, {}, { waitUntil() {} }); } catch { ok = false; } }
  ck("paused-worker exports working scheduled() handler", ok);
}

// 9. verify_receipt rejects array, BC1 uppercase allowed_recipients matches lowercase
{
  const { kv } = makeStore();
  const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv, RECEIPT_SECRET: "t44" };
  const vr = await req(env, "/api/verify", { receipt: [], signature: "00".repeat(32) });
  ck("verify_receipt rejects array receipt", vr.s === 400, JSON.stringify(vr.j));
  const pol = await req(env, "/api/limits", { max_per_payment_usd: 1000, max_per_day_usd: 1000, allowed_recipients: [btcUpper] });
  const payBtc = await req(env, `/api/p/${pol.j.policy_id}/payany`, { request: `send 0.001 BTC to ${btcUpper.toLowerCase()} on btc`, pay_with_token: "BTC", pay_with_chain: "btc", refund_address: btcUpper });
  ck("uppercase BC1 in allowed_recipients matches normalized lowercase bc1", payBtc.s === 200 && payBtc.j.no_swap_needed === true, JSON.stringify(payBtc.j));
}

console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
