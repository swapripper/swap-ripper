// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Swap Ripper. Source: https://github.com/swapripper/swap-ripper
//
// PAUSED VERSION. Paste this into Cloudflare to pause Swap Ripper.
// To resume, paste the full worker.js back in. Nothing else needs to change.

const MSG = "Swap Ripper is paused for now and is not creating new payments. " +
  "Payments already sent to a deposit address are settled or refunded by the payment networks (NEAR Intents or Relay), not by Swap Ripper. " +
  "Source code: https://github.com/swapripper/swap-ripper";

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Swap Ripper is paused</title>
<style>
:root{color-scheme:light dark;--bg:#fafaf7;--fg:#1b1b1f;--muted:#5d5d66;--line:rgba(127,127,127,.3)}
@media (prefers-color-scheme:dark){:root{--bg:#141417;--fg:#ececf0;--muted:#a3a3ad}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,sans-serif}
main{max-width:560px;margin:12vh auto;padding:0 16px}
h1{font-size:28px;margin:0 0 12px}p{margin:0 0 14px;color:var(--muted)}
.box{border:1px solid var(--line);border-radius:12px;padding:14px 18px;margin:20px 0}
a{color:inherit}
</style></head><body><main>
<h1>Swap Ripper is paused</h1>
<p>Swap Ripper isn't creating new payments right now.</p>
<div class="box"><p style="margin:0"><b>Already sent a payment?</b> Payments sent to a Swap Ripper deposit address are settled or refunded automatically by the payment network (NEAR Intents or Relay). Swap Ripper never held your funds. For a Relay payment that didn't complete, you can use <a href="https://relay.link/withdraw">relay.link/withdraw</a>.</p></div>
<p>The code stays open source on <a href="https://github.com/swapripper/swap-ripper">GitHub</a>.</p>
</main></body></html>`;

export default {
  async scheduled() {},
  async fetch(request) {
    const url = new URL(request.url);

    // MCP clients: answer every JSON-RPC call with a clear error instead of tools.
    if (url.pathname.startsWith("/mcp")) {
      let id = null;
      try { const body = await request.json(); id = Array.isArray(body) ? null : (body && body.id) ?? null; } catch {}
      return new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message: MSG } }), {
        status: 503,
        headers: { "content-type": "application/json", "retry-after": "86400", "access-control-allow-origin": "*", "strict-transport-security": "max-age=31536000; includeSubDomains" },
      });
    }

    // REST API and other machine clients.
    if (url.pathname.startsWith("/api")) {
      return new Response(JSON.stringify({ paused: true, error: MSG }), {
        status: 503,
        headers: { "content-type": "application/json", "retry-after": "86400", "access-control-allow-origin": "*", "strict-transport-security": "max-age=31536000; includeSubDomains" },
      });
    }

    if (url.pathname === "/icon.svg") {
      return new Response('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#14213D"/><path d="M22 20h20v6H22zm0 18h20v6H22z" fill="#fff"/></svg>', {
        headers: { "content-type": "image/svg+xml", "strict-transport-security": "max-age=31536000; includeSubDomains" },
      });
    }

    return new Response(PAGE, {
      status: 503,
      headers: { "content-type": "text/html; charset=utf-8", "retry-after": "86400", "strict-transport-security": "max-age=31536000; includeSubDomains" },
    });
  },
};

// Stub of the full worker's spending-limit Durable Object. wrangler.toml binds this class, so the paused
// version must export it too; while paused nothing calls it, and stored totals are kept for when it resumes.
export class PolicyLedger {
  constructor(state) { this.state = state; }
  async fetch() { return new Response("Swap Ripper is paused", { status: 503 }); }
}

export class AccessLedger {
  constructor(state) { this.state = state; }
  async fetch() { return new Response("Swap Ripper is paused", { status: 503 }); }
}
