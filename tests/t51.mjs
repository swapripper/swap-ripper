// Crawl hygiene & canonical SEO tests:
// - GET /robots.txt returns 200 text/plain, 24h cache, disallows private/API routes, points to sitemap.xml, 0 KV writes
// - GET /sitemap.xml returns 200 application/xml, 24h cache, lists 7 canonical https://swapripper.com URLs, 0 KV writes
// - All public HTML pages emit <link rel="canonical" href="https://swapripper.com..."> even when served on workers.dev
// - /check canonicalizes to https://swapripper.com/exposure
// - Checkout /pay?to=... sets noindex while builder /pay stays indexable
import w from "../worker.js";

let kvWrites = 0;
const kv = {
  get: async () => null,
  put: async () => { kvWrites++; },
  delete: async () => {},
  list: async () => ({ keys: [], list_complete: true }),
};
const env = { FEE_RECIPIENT: "swap_ripper.near", FEE_BPS: "20", STATS: kv };
const WORKER_ORIGIN = "https://swap-ripper.szydlow45.workers.dev";
const PUBLIC = "https://swapripper.com";

let fail = 0;
const ck = (n, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n, ok ? "" : x); if (!ok) fail++; };
const req = async (p) => {
  const bg = [];
  const r = await w.fetch(new Request(WORKER_ORIGIN + p, { headers: { "cf-connecting-ip": "198.51.100.51" } }), env, { waitUntil: (pr) => bg.push(pr) });
  await Promise.all(bg);
  return { s: r.status, h: r.headers, t: await r.text() };
};

// 1. /robots.txt
kvWrites = 0;
const rob = await req("/robots.txt");
ck("/robots.txt returns 200 text/plain with 24h cache and 0 KV writes",
  rob.s === 200 &&
  /text\/plain/i.test(rob.h.get("content-type") || "") &&
  rob.h.get("cache-control") === "public, max-age=86400" &&
  kvWrites === 0,
  JSON.stringify({ s: rob.s, ct: rob.h.get("content-type"), cc: rob.h.get("cache-control"), kvWrites }));
ck("/robots.txt disallows /w/, /g/, /api/, /stats and declares canonical sitemap",
  rob.t.includes("Allow: /") &&
  rob.t.includes("Disallow: /w/") &&
  rob.t.includes("Disallow: /g/") &&
  rob.t.includes("Disallow: /api/") &&
  rob.t.includes("Disallow: /stats") &&
  rob.t.includes(`Sitemap: ${PUBLIC}/sitemap.xml`),
  rob.t);

// 2. /sitemap.xml
kvWrites = 0;
const sm = await req("/sitemap.xml");
const wantUrls = ["/", "/pay", "/exposure", "/sell", "/limits", "/verify", "/terms"];
ck("/sitemap.xml returns 200 application/xml with 24h cache and 0 KV writes",
  sm.s === 200 &&
  /application\/xml/i.test(sm.h.get("content-type") || "") &&
  sm.h.get("cache-control") === "public, max-age=86400" &&
  kvWrites === 0,
  JSON.stringify({ s: sm.s, ct: sm.h.get("content-type"), cc: sm.h.get("cache-control"), kvWrites }));
ck("/sitemap.xml lists all 7 canonical swapripper.com URLs and excludes private/dev paths",
  sm.t.includes("<urlset") &&
  wantUrls.every((p) => sm.t.includes(`<loc>${PUBLIC}${p}</loc>`)) &&
  !sm.t.includes("workers.dev") &&
  !sm.t.includes("/w/") &&
  !sm.t.includes("/g/") &&
  !sm.t.includes("/api/") &&
  !sm.t.includes("/stats"),
  sm.t);

// 3. Canonical tags across all public HTML pages (even when requested on workers.dev)
const canonCases = [
  ["/", `${PUBLIC}/`],
  ["/pay", `${PUBLIC}/pay`],
  ["/sell", `${PUBLIC}/sell`],
  ["/limits", `${PUBLIC}/limits`],
  ["/verify", `${PUBLIC}/verify`],
  ["/exposure", `${PUBLIC}/exposure`],
  ["/check", `${PUBLIC}/exposure`],
  ["/terms", `${PUBLIC}/terms`],
];
for (const [path, expected] of canonCases) {
  const r = await req(path);
  ck(`${path} has canonical ${expected}`,
    r.s === 200 && r.t.includes(`<link rel="canonical" href="${expected}">`),
    `status=${r.s}`);
}
const expPage = await req("/exposure");
ck("/exposure includes og:url pointing to canonical URL",
  expPage.t.includes(`<meta property="og:url" content="${PUBLIC}/exposure">`));

// 4. Checkout /pay?to=... is noindex, builder /pay is indexable
const payBuilder = await req("/pay");
const payCheckout = await req("/pay?to=0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045&token=USDC&chain=base&amount=5");
ck("/pay builder is indexable (no noindex meta)", !payBuilder.t.includes('name="robots" content="noindex"'));
ck("/pay checkout link sets noindex meta and keeps canonical /pay",
  payCheckout.t.includes('<meta name="robots" content="noindex">') &&
  payCheckout.t.includes(`<link rel="canonical" href="${PUBLIC}/pay">`));

// 5. /.well-known/mcp/server-card.json (SEP-2127)
kvWrites = 0;
const sc = await req("/.well-known/mcp/server-card.json");
const scj = JSON.parse(sc.t);
ck("/.well-known/mcp/server-card.json returns 200 JSON with 1h cache and 0 KV writes",
  sc.s === 200 &&
  /application\/json/i.test(sc.h.get("content-type") || "") &&
  sc.h.get("cache-control") === "public, max-age=3600" &&
  kvWrites === 0,
  JSON.stringify({ s: sc.s, ct: sc.h.get("content-type"), cc: sc.h.get("cache-control"), kvWrites }));
ck("server-card.json matches SEP-2127 identity, docs, no-auth, and remotes",
  scj.name === "io.github.swapripper/swap-ripper" &&
  scj.title === "Swap Ripper" &&
  typeof scj.version === "string" &&
  scj.websiteUrl === WORKER_ORIGIN &&
  scj.documentationUrl === `${WORKER_ORIGIN}/llms.txt` &&
  scj.authentication?.required === false &&
  Array.isArray(scj.remotes) &&
  scj.remotes.length === 2 &&
  scj.remotes[0].type === "streamable-http" &&
  scj.remotes[0].url === `${WORKER_ORIGIN}/mcp` &&
  scj.remotes[1].url === `${WORKER_ORIGIN}/mcp/full` &&
  scj.remotes[0].supportedProtocolVersions.includes("2025-06-18"),
  sc.t);

if (fail) process.exit(1);
console.log("ALL t51 SEO CRAWL-HYGIENE TESTS PASSED");
