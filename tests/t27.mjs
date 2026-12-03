// Push-to-phone approval alerts (ntfy.sh, Discord, Slack, signed generic webhook)
// and interactive 15s test payment demo on the homepage.
import w from "../worker.js";

const TOK = [
  { assetId: "usdc-base", blockchain: "base", symbol: "USDC", decimals: 6, price: 1, contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { assetId: "sol-sol", blockchain: "sol", symbol: "SOL", decimals: 9, price: 200 },
];
const webhookCalls = [];
globalThis.fetch = async (u, opts = {}) => {
  const url = String(u);
  if (url.endsWith("/v0/tokens")) return new Response(JSON.stringify(TOK));
  if (url.startsWith("https://ntfy.sh/") || url.startsWith("https://discord.com/") || url.startsWith("https://hooks.slack.com/") || url.startsWith("https://alerts.example.com/")) {
    webhookCalls.push({ url, method: opts.method, headers: opts.headers || {}, body: opts.body });
    return new Response("ok", { status: 200 });
  }
  return new Response("{}", { status: 500 });
};

const store = new Map();
const kv = {
  get: async (k) => store.get(k) ?? null,
  put: async (k, v) => { store.set(k, v); },
  list: async () => ({ keys: [] }),
  delete: async (k) => { store.delete(k); },
};
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", RECEIPT_SECRET: "secret-key-27", STATS: kv };
const B = "https://x.dev";
let fail = 0;
const ck = (name, ok, extra = "") => { console.log((ok ? "PASS " : "FAIL ") + name, ok ? "" : extra); if (!ok) fail++; };

async function post(path, body) {
  const pending = [];
  const res = await w.fetch(new Request(B + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }), env, { waitUntil(p) { pending.push(p); } });
  const data = await res.json();
  await Promise.allSettled(pending);
  return { status: res.status, data };
}

async function hmacSha256Hex(key, msg) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg));
  return Array.from(new Uint8Array(sig), (x) => x.toString(16).padStart(2, "0")).join("");
}

// 1. Rejects unsafe approval_webhook_url
{
  const bad = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, approval_webhook_url: "http://ntfy.sh/insecure" });
  ck("rejects non-https approval_webhook_url", bad.status === 400);
  const loop = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, approval_webhook_url: "https://swap-ripper.szydlow45.workers.dev/api/pay" });
  ck("rejects self-loop approval_webhook_url", loop.status === 400);
}

// 2. ntfy.sh mobile push alert + threshold enforcement + privacy on policy_status
{
  webhookCalls.length = 0;
  const pol = await post("/api/limits", {
    max_per_payment_usd: 50, max_per_day_usd: 100, approve_above_usd: 5,
    approval_webhook_url: "https://ntfy.sh/swapripper-test-topic", label: "Research bot",
  });
  ck("creates policy with approval_alerts", pol.status === 200 && pol.data.limits.approval_alerts_enabled === true && pol.data.approval_alerts?.url === "https://ntfy.sh/swapripper-test-topic");

  // Public policy_status must NOT leak the webhook URL
  const pub = await (await w.fetch(new Request(`${B}/api/policy?policy_id=${pol.data.policy_id}`), env, { waitUntil() {} })).json();
  ck("public policy_status hides webhook URL", pub.limits.approval_alerts_enabled === true && !("approval_webhook_url" in pub) && !JSON.stringify(pub).includes("ntfy.sh"));

  // Admin policy_status shows the webhook URL
  const adm = await (await w.fetch(new Request(`${B}/api/policy?policy_id=${pol.data.policy_id}&admin_key=${pol.data.admin_key}`), env, { waitUntil() {} })).json();
  ck("admin policy_status reveals webhook URL", adm.approval_webhook_url === "https://ntfy.sh/swapripper-test-topic");

  // Under threshold ($3 <= $5): no alert fired
  const small = await post(`/api/p/${pol.data.policy_id}/pay`, {
    token: "USDC", chain: "base", amount_out: "3", pay_with_token: "SOL", pay_with_chain: "sol",
    recipient: "0x1111111111111111111111111111111111111111", refund_address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", test: true,
  });
  ck("payment under threshold does not fire alert", small.status === 200 && !small.data.approval_required && webhookCalls.length === 0);

  // Over threshold ($12 > $5): fires ntfy push with Click + Actions headers
  const big = await post(`/api/p/${pol.data.policy_id}/pay`, {
    token: "USDC", chain: "base", amount_out: "12", pay_with_token: "SOL", pay_with_chain: "sol",
    recipient: "0x1111111111111111111111111111111111111111", refund_address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", test: true,
  });
  ck("payment over threshold fires ntfy alert", big.status === 200 && big.data.approval_required === true && big.data.approval?.alert_sent === true && webhookCalls.length === 1);
  const call = webhookCalls[0];
  ck("agent gets no wallet_link or deposit address when the owner was alerted",
    !big.data.wallet_link && !big.data.deposit_address && /^apr_[a-z0-9]{20}$/.test(big.data.payment_ref) && /approval link was sent straight to the owner/.test(big.data.next_steps.join(" ")),
    JSON.stringify(big.data).slice(0, 400));
  ck("ntfy headers include Title, Click, and Actions wallet_link",
    /^https:\/\/x\.dev\/w\/[A-Za-z0-9_-]+\.[0-9a-f]{32}$/.test(call.headers.Click || "") &&
    String(call.headers.Actions || "").includes(call.headers.Click) &&
    String(call.body || "").includes("Only approve links that start with https://x.dev/w/") &&
    String(call.headers.Title || "").includes("$12.00") &&
    String(call.body || "").includes("Research bot"),
    JSON.stringify(call));
}

// 3. Setting approval_webhook_url without approve_above_usd defaults approve_above_usd to 0 + Discord/Slack/Generic signed webhook formats
{
  // Discord
  webhookCalls.length = 0;
  const dp = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, approval_webhook_url: "https://discord.com/api/webhooks/123/abc" });
  ck("webhook without approve_above_usd defaults to 0", dp.data.limits.you_approve_above_usd === 0);
  const dr = await post(`/api/p/${dp.data.policy_id}/pay`, {
    token: "USDC", chain: "base", amount_out: "2", pay_with_token: "SOL", pay_with_chain: "sol",
    recipient: "0x1111111111111111111111111111111111111111", refund_address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", test: true,
  });
  ck("Discord webhook receives content with wallet_link", webhookCalls.length === 1 && /https:\/\/x\.dev\/w\//.test(JSON.parse(webhookCalls[0].body).content) && !dr.data.wallet_link);

  // Slack
  webhookCalls.length = 0;
  const sp = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, approval_webhook_url: "https://hooks.slack.com/services/T0/B0/XX" });
  const sr = await post(`/api/p/${sp.data.policy_id}/pay`, {
    token: "USDC", chain: "base", amount_out: "2", pay_with_token: "SOL", pay_with_chain: "sol",
    recipient: "0x1111111111111111111111111111111111111111", refund_address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", test: true,
  });
  ck("Slack webhook receives text with wallet_link", webhookCalls.length === 1 && /https:\/\/x\.dev\/w\//.test(JSON.parse(webhookCalls[0].body).text) && !sr.data.wallet_link);

  // Generic signed webhook
  webhookCalls.length = 0;
  const gp = await post("/api/limits", { max_per_payment_usd: 50, max_per_day_usd: 100, approval_webhook_url: "https://alerts.example.com/hook" });
  const gr = await post(`/api/p/${gp.data.policy_id}/pay`, {
    token: "USDC", chain: "base", amount_out: "4", pay_with_token: "SOL", pay_with_chain: "sol",
    recipient: "0x1111111111111111111111111111111111111111", refund_address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", test: true,
  });
  const gc = webhookCalls[0];
  const expectedSig = "sha256=" + await hmacSha256Hex(gp.data.approval_alerts.secret, gc.body);
  const parsed = JSON.parse(gc.body);
  ck("generic webhook carries valid HMAC signature & payload",
    gc.headers["X-SwapRipper-Event"] === "approval.required" &&
    gc.headers["X-SwapRipper-Signature"] === expectedSig &&
    parsed.event === "approval.required" &&
    /^https:\/\/x\.dev\/w\//.test(parsed.wallet_link) && !gr.data.wallet_link && !!parsed.deposit_address &&
    parsed.payment_usd === 4,
    JSON.stringify({ h: gc.headers, parsed }));
}

// 4. UI pages (/limits and /) expose the new features
{
  const lim = await (await w.fetch(new Request(`${B}/limits`), env, { waitUntil() {} })).text();
  ck("/limits page includes approval_webhook_url input", lim.includes('id="aw"') && lim.includes("approval_webhook_url"));

  const home = await (await w.fetch(new Request(`${B}/`), env, { waitUntil() {} })).text();
  ck("homepage demo includes Run 15s test payment button and receipt verify flow",
    home.includes('id="trytest"') && home.includes("Run 15s test payment") && home.includes("runTestPay") && home.includes("/api/verify"));
}

console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
