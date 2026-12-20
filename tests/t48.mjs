// Security & reliability regression tests (Batch 1 + Batch 2):
// - Atomic AccessLedger Durable Object: prevents concurrent paywall credit double-spend & double-activation
// - Invoice payment pinning: unpaid spam attempts cannot hide a real paid deposit
// - Webhook sweep cursor pagination: >50 unpaid webhook invoices never starve newer sellers
// - Post-quote policy re-check: live quote amountInUsd cannot exceed policy per-payment, daily, or approval caps
// - Secrets rejected in URL query strings (admin_key, access_key)
// - Test-mode payments cannot evict real payments from owner spending log
// - Prototype-property lookup safety, JSON body size cap, SSRF port/numeric-IP guards,
//   upstream query-string preservation, depositAddress validation, strict CSP, paused-worker AccessLedger export
import w, { PolicyLedger, AccessLedger } from "../worker.js";
import paused, { PolicyLedger as PausedPL, AccessLedger as PausedAL } from "../paused-worker.js";

const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "usdc-sol", blockchain: "sol", symbol: "USDC", decimals: 6, price: 1, contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 },
];
const evm = "0x1111111111111111111111111111111111111111";
const sol = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

let nearQuoteInUsd = null, nearDepAddr = null, statusMap = new Map(), upstreamCalls = [], upstreamStatus = 200, webhookHits = [];

globalThis.fetch = async (u, init = {}) => {
  const url = String(u);
  if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  if (url.includes("/v0/quote")) {
    const dep = nearDepAddr || ("0x" + Math.floor(Math.random() * 1e15).toString(16).padStart(40, "a"));
    const inUsd = nearQuoteInUsd ?? 10;
    return new Response(JSON.stringify({
      quote: {
        depositAddress: dep,
        amountIn: String(Math.round(inUsd * 1e6)),
        amountInFormatted: String(inUsd),
        amountInUsd: String(inUsd),
        amountOutFormatted: "9.95",
        amountOutUsd: "9.95",
        minAmountOut: "9900000",
        deadline: new Date(Date.now() + 3600e3).toISOString(),
      },
    }));
  }
  if (url.includes("/v0/status")) {
    const dep = new URL(url).searchParams.get("depositAddress");
    const st = statusMap.get(dep) || "PENDING_DEPOSIT";
    return new Response(JSON.stringify({ status: st, swapDetails: { amountInFormatted: "10", amountOutFormatted: "9.95" } }));
  }
  if (url.startsWith("https://api.example.com/")) {
    upstreamCalls.push({ url, method: init.method || "GET" });
    await new Promise((r) => setTimeout(r, 15)); // widen concurrency window
    return new Response(JSON.stringify({ ok: upstreamStatus === 200, url }), { status: upstreamStatus, headers: { "content-type": "application/json" } });
  }
  if (url.startsWith("https://hooks.example.com/")) {
    webhookHits.push({ url, body: init.body ? JSON.parse(init.body) : null });
    return new Response("ok", { status: 200 });
  }
  return new Response("{}", { status: 500 });
};

// Serialized Durable Object mock (simulates Cloudflare's single-threaded input gate)
const makeDO = (Cls) => {
  const instances = new Map();
  return {
    idFromName: (n) => n,
    get: (id) => {
      if (!instances.has(id)) {
        const d = new Map();
        const o = new Cls({
          storage: {
            get: async (k) => d.get(k),
            put: async (k, v) => { d.set(k, structuredClone(v)); },
            list: async () => new Map(d),
            delete: async (ks) => { (Array.isArray(ks) ? ks : [ks]).forEach((k) => d.delete(k)); },
          },
        });
        let queue = Promise.resolve();
        instances.set(id, {
          fetch: (u, i) => {
            const run = queue.then(() => o.fetch(new Request(u, i)));
            queue = run.catch(() => {});
            return run;
          },
        });
      }
      return instances.get(id);
    },
  };
};

const makeEnv = () => {
  const store = new Map();
  const kv = {
    get: async (k) => store.get(k) ?? null,
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix = "", limit = 1000, cursor } = {}) => {
      const all = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const slice = all.slice(start, start + limit);
      const next = start + slice.length;
      const done = next >= all.length;
      return { keys: slice.map((name) => ({ name })), list_complete: done, ...(done ? {} : { cursor: String(next) }) };
    },
  };
  return {
    store,
    env: {
      FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", RECEIPT_SECRET: "t48-secret",
      STATS: kv, POLICY_LEDGER: makeDO(PolicyLedger), ACCESS_LEDGER: makeDO(AccessLedger),
    },
  };
};

let fail = 0, ipN = 1;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const req = async (env, p, b, h = {}, ip = null) => {
  const hdrs = { "cf-connecting-ip": ip || ("198.51.100." + ((ipN++) % 240 + 1)), ...h };
  const r = await w.fetch(new Request("https://x.dev" + p, b !== undefined
    ? { method: "POST", headers: { "content-type": "application/json", ...hdrs }, body: typeof b === "string" ? b : JSON.stringify(b) }
    : { headers: hdrs }), env, { waitUntil() {} });
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch {}
  return { s: r.status, j, t, h: r.headers };
};

// 1. Atomic AccessLedger: concurrent credit double-spend & double-activation prevented
{
  const { env } = makeEnv();
  const pw = await req(env, "/api/paywall", {
    upstream_url: "https://api.example.com/v1?mode=pro",
    price_per_pack: "1", calls_per_pack: 1, recipient: evm,
  });
  ck("paywall with upstream query string created", pw.s === 200, JSON.stringify(pw.j));
  const buy = await req(env, "/api/buy", {
    paywall_id: pw.j.paywall_id, pay_with_token: "USDC", pay_with_chain: "sol", refund_address: sol,
  });
  const ak = buy.j.access_key;
  const dep = buy.j.payment.deposit_address;
  statusMap.set(dep, "SUCCESS");

  // 10 simultaneous access_status calls right after payment finishes -> must activate ONCE (calls_left === 1, bought === 1)
  const acts = await Promise.all(Array.from({ length: 10 }, () => req(env, "/api/access", { access_key: ak })));
  ck("10 concurrent activations credit pack exactly once", acts.every((r) => r.s === 200 && r.j.calls_left === 1 && r.j.total_calls_bought === 1),
    JSON.stringify(acts.map((r) => [r.j?.calls_left, r.j?.total_calls_bought])));
  const st1 = await req(env, "/api/paywall_stats", { paywall_id: pw.j.paywall_id, admin_key: pw.j.admin_key });
  ck("concurrent activation counts pwstats pack exactly once", st1.j.stats.packs === 1 && st1.j.stats.calls_sold === 1, JSON.stringify(st1.j.stats));

  // 20 simultaneous paid API calls on 1 credit left -> EXACTLY 1 succeeds (200), 19 get 402!
  upstreamCalls.length = 0;
  const burst = await Promise.all(Array.from({ length: 20 }, () =>
    req(env, `/g/${pw.j.paywall_id}/forecast?city=NYC`, undefined, { "X-Access-Key": ak })
  ));
  const okCount = burst.filter((r) => r.s === 200).length;
  const payCount = burst.filter((r) => r.s === 402).length;
  ck("20 concurrent calls on 1 credit: exactly 1 succeeds, 19 get 402", okCount === 1 && payCount === 19 && upstreamCalls.length === 1,
    JSON.stringify({ okCount, payCount, forwarded: upstreamCalls.length }));
  ck("upstream URL with existing query string preserves query & path cleanly",
    upstreamCalls[0]?.url === "https://api.example.com/v1/forecast?mode=pro&city=NYC", upstreamCalls[0]?.url);
}

// 2. Invoice payment pinning: 15 unpaid spam attempts cannot hide a paid invoice
{
  const { env } = makeEnv();
  const inv = await req(env, "/api/link", { token: "USDC", chain: "base", recipient: evm, amount: "10" });
  const invId = inv.j.invoice_id;
  const paidSwap = await req(env, "/api/pay", {
    token: "USDC", chain: "base", amount_out: "10", pay_with_token: "USDC", pay_with_chain: "sol",
    recipient: evm, refund_address: sol, invoice: invId,
  });
  statusMap.set(paidSwap.j.deposit_address, "SUCCESS");
  const check1 = await req(env, `/api/invoice?invoice_id=${invId}`);
  ck("invoice initially reports paid", check1.s === 200 && check1.j.paid === true);

  // Spam 15 unpaid deposit attempts from rotating IPs
  for (let i = 0; i < 15; i++) {
    await req(env, "/api/pay", {
      token: "USDC", chain: "base", amount_out: "10", pay_with_token: "USDC", pay_with_chain: "sol",
      recipient: evm, refund_address: sol, invoice: invId,
    });
  }
  const check2 = await req(env, `/api/invoice?invoice_id=${invId}`);
  ck("invoice still reports paid after 15 unpaid spam attempts", check2.s === 200 && check2.j.paid === true, JSON.stringify(check2.j));
}

// 3. Webhook sweep cursor pagination: >50 unpaid hooks never starve newer sellers
{
  const { store, env } = makeEnv();
  webhookHits.length = 0;
  // Seed 60 unpaid webhook hooks sorting before inv_zzzzzzzzzzzz
  for (let i = 0; i < 60; i++) {
    const id = "inv_aaaaaaaaaa" + String(i).padStart(2, "0");
    store.set(`inv:${id}`, JSON.stringify({ to: evm, token: "USDC", chain: "base", amount: "5", deposits: [], webhook: "https://hooks.example.com/unpaid", webhook_secret: "whsec_a", test: false }));
    store.set(`hook:${id}`, "1");
  }
  const targetId = "inv_zzzzzzzzzzzz";
  const dep = "0x" + "ef".repeat(20);
  statusMap.set(dep, "SUCCESS");
  store.set(`dep:${dep}`, JSON.stringify({ deposit_address: dep, route: "best_price", receive: { exact: "5 USDC on base", token: { symbol: "USDC", chain: "base" } }, recipient: evm, test: false }));
  store.set(`inv:${targetId}`, JSON.stringify({ to: evm, token: "USDC", chain: "base", amount: "5", deposits: [dep], webhook: "https://hooks.example.com/paid-target", webhook_secret: "whsec_target", test: false }));
  store.set(`hook:${targetId}`, "1");

  // Run two scheduled sweeps: sweep 1 checks first 50 and saves hook_cursor; sweep 2 reaches the 61st!
  let p1, p2;
  await w.scheduled({}, env, { waitUntil: (p) => { p1 = p; } }); await p1;
  await w.scheduled({}, env, { waitUntil: (p) => { p2 = p; } }); await p2;
  ck("paginated webhook sweep reaches 61st invoice and delivers webhook",
    webhookHits.some((h) => h.url === "https://hooks.example.com/paid-target" && h.body?.invoice_id === targetId),
    JSON.stringify(webhookHits));
}

// 4. Post-quote policy re-check: live quote amountInUsd enforces per-payment, daily, and approval limits
{
  const { env } = makeEnv();
  const pol = await req(env, "/api/limits", { max_per_payment_usd: 15, max_per_day_usd: 20, approve_above_usd: 10 });
  const pid = pol.j.policy_id, ak = pol.j.admin_key;

  // Pre-quote dst=9 USDC ($9), live quote returns amountInUsd=18 (> $15 max_per_payment_usd) -> BLOCKED & released!
  nearQuoteInUsd = 18;
  const over = await req(env, `/api/p/${pid}/pay`, {
    token: "USDC", chain: "base", amount_out: "9", pay_with_token: "USDC", pay_with_chain: "sol", recipient: evm, refund_address: sol,
  });
  const stOver = await req(env, "/api/policy", { policy_id: pid, admin_key: ak });
  ck("post-quote over max_per_payment_usd blocked & ledger released",
    over.s === 400 && /per-payment limit/.test(over.j.error) && stOver.j.spent_today_usd === 0,
    JSON.stringify({ over: over.j, spent: stOver.j.spent_today_usd }));

  // Pre-quote dst=9 USDC ($9 <= $10 threshold), live quote returns amountInUsd=12 (> $10 approve_above_usd) -> approval-locked & $12 reserved!
  nearQuoteInUsd = 12;
  const apr = await req(env, `/api/p/${pid}/pay`, {
    token: "USDC", chain: "base", amount_out: "9", pay_with_token: "USDC", pay_with_chain: "sol", recipient: evm, refund_address: sol,
  });
  const stApr = await req(env, "/api/policy", { policy_id: pid, admin_key: ak });
  ck("post-quote over approve_above_usd locks payment and reserves live USD",
    apr.s === 200 && apr.j.approval_required === true && !apr.j.deposit_address && stApr.j.spent_today_usd === 12,
    JSON.stringify({ apr: apr.j, spent: stApr.j.spent_today_usd }));

  // Next payment: pre-quote dst=7 ($12+$7=$19 <= $20), live quote returns amountInUsd=10 ($12+$10=$22 > $20 daily cap) -> BLOCKED & $7 released!
  nearQuoteInUsd = 10;
  const overDay = await req(env, `/api/p/${pid}/pay`, {
    token: "USDC", chain: "base", amount_out: "7", pay_with_token: "USDC", pay_with_chain: "sol", recipient: evm, refund_address: sol,
  });
  const stDay = await req(env, "/api/policy", { policy_id: pid, admin_key: ak });
  ck("post-quote delta over daily cap blocked & pre-reserved spend released",
    overDay.s === 400 && /daily limit/.test(overDay.j.error) && stDay.j.spent_today_usd === 12,
    JSON.stringify({ overDay: overDay.j, spent: stDay.j.spent_today_usd }));
  nearQuoteInUsd = null;
}

// 5. Secrets rejected in URL query strings
{
  const { env } = makeEnv();
  const r1 = await req(env, "/api/policy?policy_id=pol_aaaaaaaaaaaaaa&admin_key=adm_aaaaaaaaaaaaaaaaaaaaaaaa");
  const r2 = await req(env, "/api/access?access_key=ak_aaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  const r3 = await req(env, "/api/paywall_stats?paywall_id=pw_aaaaaaaaaaaa");
  const pw = await req(env, "/api/paywall", { upstream_url: "https://api.example.com/v1", price_per_pack: "1", calls_per_pack: 10, recipient: evm });
  const r4 = await req(env, `/g/${pw.j.paywall_id}/test?access_key=ak_aaaaaaaaaaaaaaaaaaaaaaaaaaaa`);
  ck("admin_key in URL rejected with 400", r1.s === 400 && /URL/.test(r1.j.error), JSON.stringify(r1));
  ck("access_key in /api/access URL rejected with 400", r2.s === 400 && /URL/.test(r2.j.error), JSON.stringify(r2));
  ck("GET /api/paywall_stats rejected with 405", r3.s === 405, JSON.stringify(r3));
  ck("access_key in /g/ URL rejected with 400", r4.s === 400 && /URL/.test(r4.j.error), JSON.stringify(r4));
}

// 6. Test-mode payments cannot evict real payments from policy log
{
  const { env } = makeEnv();
  const pol = await req(env, "/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 1000 });
  const pid = pol.j.policy_id, ak = pol.j.admin_key;
  await req(env, `/api/p/${pid}/pay`, { token: "USDC", chain: "base", amount_out: "5", pay_with_token: "USDC", pay_with_chain: "sol", recipient: evm, refund_address: sol });
  for (let i = 0; i < 15; i++) {
    await req(env, `/api/p/${pid}/pay`, { token: "USDC", chain: "base", amount_out: "2", pay_with_token: "USDC", pay_with_chain: "sol", recipient: evm, refund_address: sol, test: true });
  }
  const st = await req(env, "/api/policy", { policy_id: pid, admin_key: ak });
  const realEntries = st.j.log.filter((x) => !x.test && x.route !== "test");
  const testEntries = st.j.log.filter((x) => x.test === true);
  ck("test payments stay tagged, capped at 10, and never evict real payments",
    realEntries.length === 1 && testEntries.length === 10, JSON.stringify({ real: realEntries.length, test: testEntries.length }));
}

// 7. Prototype safety, oversized payloads, SSRF port/numeric-IP guards, depositAddress validation, strict CSP, paused worker
{
  const { env } = makeEnv();
  const m1 = await req(env, "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "toString", arguments: {} } });
  const m2 = await req(env, "/mcp", { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "constructor", arguments: {} } });
  const rProto = await req(env, "/api/constructor");
  ck("MCP tools/call rejects prototype properties cleanly", m1.s === 200 && m1.j.error?.code === -32602 && m2.j.error?.code === -32602, JSON.stringify([m1.j, m2.j]));
  ck("REST rejects prototype route names with 404", rProto.s === 404, JSON.stringify(rProto));

  const big = await req(env, "/mcp", JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping", pad: "x".repeat(70000) }));
  ck("oversized >64KB JSON body rejected with 413", big.s === 413, JSON.stringify(big));

  const longTok = await req(env, `/api/quote?from_token=${"A".repeat(200)}&to_token=USDC&to_chain=base&amount=1`);
  ck("oversized token name rejected cleanly", longTok.s === 400 && /too long/.test(longTok.j.error), JSON.stringify(longTok));

  const badPort = await req(env, "/api/link", { token: "USDC", chain: "base", recipient: evm, webhook_url: "https://example.com:8443/hook" });
  const badNumIp = await req(env, "/api/paywall", { upstream_url: "https://2130706433/api", price_per_pack: "1", calls_per_pack: 10, recipient: evm });
  ck("non-standard HTTPS port rejected on webhook_url", badPort.s === 400 && /443/.test(badPort.j.error), JSON.stringify(badPort));
  ck("numeric IP hostname rejected on upstream_url", badNumIp.s === 400, JSON.stringify(badNumIp));

  nearDepAddr = "0x1111</script><script>alert(1)</script>";
  const badDep = await req(env, "/api/pay", { token: "USDC", chain: "base", amount_out: "5", pay_with_token: "USDC", pay_with_chain: "sol", recipient: evm, refund_address: sol });
  nearDepAddr = null;
  ck("malformed upstream depositAddress rejected", badDep.s === 400 && /invalid deposit address/.test(badDep.j.error), JSON.stringify(badDep));

  const home = await req(env, "/");
  const csp = home.h.get("content-security-policy") || "";
  ck("strict CSP present on HTML pages", csp.includes("default-src 'self'") && csp.includes("object-src 'none'") && csp.includes("frame-ancestors 'none'"), csp);

  const health = await req(env, "/health");
  const limits = await req(env, "/limits");
  const wantHsts = "max-age=31536000; includeSubDomains";
  ck("HSTS header present on /, /health, and /limits", home.h.get("strict-transport-security") === wantHsts && health.h.get("strict-transport-security") === wantHsts && limits.h.get("strict-transport-security") === wantHsts, JSON.stringify({ home: home.h.get("strict-transport-security"), health: health.h.get("strict-transport-security"), limits: limits.h.get("strict-transport-security") }));

  ck("paused-worker exports both PolicyLedger and AccessLedger", typeof PausedPL === "function" && typeof PausedAL === "function" && typeof paused.fetch === "function");
}

if (fail) process.exit(1);
console.log("ALL t48 SECURITY TESTS PASSED");
