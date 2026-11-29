// v3.7.0: lean core tool list, /mcp/full, referral connections
import worker from "../worker.js";
const BASEUSDC="0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", SOLUSDC="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TOK=[{assetId:"usdc-base",blockchain:"base",symbol:"USDC",decimals:6,price:1,contractAddress:BASEUSDC},{assetId:"usdc-sol",blockchain:"sol",symbol:"USDC",decimals:6,price:1,contractAddress:SOLUSDC}];
let lastQuote=null;
globalThis.fetch=async(u,o={})=>{u=String(u); if(u.endsWith("/v0/tokens"))return new Response(JSON.stringify(TOK));
 if(u.endsWith("/v0/quote")){lastQuote=JSON.parse(o.body);return new Response(JSON.stringify({quote:{depositAddress:"0x2222222222222222222222222222222222222222",amountIn:"3000000",amountInFormatted:"3",amountOutFormatted:"2.99",deadline:new Date(Date.now()+3600e3).toISOString()}}));}
 return new Response("{}",{status:500})};
const store=new Map(); const kv={get:async k=>store.get(k)??null,put:async(k,v)=>{store.set(k,v)},list:async()=>({keys:[]}),delete:async k=>store.delete(k)};
const env={FEE_RECIPIENT:"swap_ripper.near",FEE_BPS:"20",STATS:kv}; const B="https://x.dev", ctx={waitUntil(){}};
let fails=0; const ck=(n,ok,x="")=>{console.log((ok?"PASS ":"FAIL ")+n,ok?"":x); if(!ok)fails++;};
const rpc=async(path,method,params={})=>{const r=await worker.fetch(new Request(B+path,{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})}),env,ctx);const t=await r.text();try{return JSON.parse(t.match(/\{.*\}/s)[0]);}catch{return {status:r.status,t};}};
const core=(await rpc("/mcp","tools/list")).result.tools, full=(await rpc("/mcp/full","tools/list")).result.tools;
ck("default /mcp lists 10 core tools", core.length===10, core.map(t=>t.name).join());
ck("/mcp/full lists all 26", full.length===26);
ck("core descriptions start with 'Use '", core.every(t=>t.description.startsWith("Use ")));
const size=JSON.stringify(core).length; ck("core list is small (<9.5KB, all 4 hints included)", size<9500, size);
console.log("   core tools/list bytes:", size, " full:", JSON.stringify(full).length);
const pay=core.find(t=>t.name==="pay"); ck("pay hides advanced inputs", !pay.inputSchema.properties.slippage_bps && !pay.inputSchema.properties.referrer && pay.inputSchema.required.join()==="request");
// hidden inputs still accepted
let r=(await rpc("/mcp","tools/call",{name:"get_quote",arguments:{from_token:"USDC",from_chain:"sol",to_token:"USDC",to_chain:"base",amount:"3",slippage_bps:50}})).result;
ck("hidden input still works", !r.isError && lastQuote.slippageTolerance===50, JSON.stringify(lastQuote||r).slice(0,200));
// full-only tool callable on core connection
r=(await rpc("/mcp","tools/call",{name:"list_chains",arguments:{}})).result; ck("full-only tool callable from /mcp", !r.isError);
// instructions
const ic=(await rpc("/mcp","initialize",{clientInfo:{name:"t"}})).result.instructions, ifl=(await rpc("/mcp/full","initialize",{})).result.instructions;
ck("lean instructions mention flow, full URL and referral", /get_swap_status/.test(ic) && /\/mcp\/full/.test(ic) && /\/mcp\/r\//.test(ic) && ic.length<1900, ic.length);
ck("full instructions unchanged", /search_tokens/.test(ifl));
// referral connection
const ir=(await rpc("/mcp/r/friend.near","initialize",{})).result.instructions; ck("referral connection doesn't ask to re-share", !/\/mcp\/r\//.test(ir));
ck("referral connection lists core", (await rpc("/mcp/r/friend.near","tools/list")).result.tools.length===10);
ck("referral /full lists all", (await rpc("/mcp/r/friend.near/full","tools/list")).result.tools.length===26);
lastQuote=null; r=(await rpc("/mcp/r/friend.near","tools/call",{name:"get_quote",arguments:{from_token:"USDC",from_chain:"sol",to_token:"USDC",to_chain:"base",amount:"3"}})).result;
ck("referral applied by default", !r.isError && JSON.stringify(lastQuote.appFees||[]).includes("friend.near"), JSON.stringify(lastQuote&&lastQuote.appFees));
lastQuote=null; r=(await rpc("/mcp/r/friend.near","tools/call",{name:"get_quote",arguments:{from_token:"USDC",from_chain:"sol",to_token:"USDC",to_chain:"base",amount:"3",referrer:"other.near"}})).result;
ck("explicit referrer wins", JSON.stringify(lastQuote.appFees||[]).includes("other.near") && !JSON.stringify(lastQuote.appFees).includes("friend.near"));
lastQuote=null; await worker.fetch(new Request(B+"/api/r/friend.near/quote?from_token=USDC&from_chain=sol&to_token=USDC&to_chain=base&amount=3"),env,ctx);
ck("REST referral route", lastQuote && JSON.stringify(lastQuote.appFees||[]).includes("friend.near"));
const bad=await worker.fetch(new Request(B+"/mcp/r/BAD!!acct",{method:"POST",body:"{}"}),env,ctx); ck("bad referral account -> 404 with help", bad.status===404 && /yourname.near/.test(await bad.text()));
lastQuote=null; r=(await rpc("/mcp","tools/call",{name:"get_quote",arguments:{from_token:"USDC",from_chain:"sol",to_token:"USDC",to_chain:"base",amount:"3"}})).result;
ck("no referrer on plain /mcp", !JSON.stringify(lastQuote.appFees||[]).includes("friend.near"));
// policy connections
r=(await rpc("/mcp","tools/call",{name:"create_spending_policy",arguments:{max_per_payment_usd:20,max_per_day_usd:50}})).result.structuredContent;
ck("policy returns full URL", /\/full$/.test(r.agent_mcp_url_full) && !("agent_mcp_url_lite" in r));
const pt=(await rpc(`/mcp/p/${r.policy_id}`,"tools/list")).result.tools, pf=(await rpc(`/mcp/p/${r.policy_id}/full`,"tools/list")).result.tools;
ck("policy core hides owner tools", pt.length===9 && !pt.some(t=>t.name==="create_spending_policy"));
ck("policy full hides all locked tools", pf.length===22, pf.length);
ck("old /lite URLs still work", (await rpc("/mcp/lite","tools/list")).result.tools.length===10 && (await rpc(`/mcp/p/${r.policy_id}/lite`,"tools/list")).result.tools.length===9);
// pages
const home=await (await worker.fetch(new Request(B+"/"),env,ctx)).text(); ck("homepage has share section", /id="share"/.test(home) && /mcp\/r\/yourname.near/.test(home));
const terms=await (await worker.fetch(new Request(B+"/terms"),env,ctx)).text(); ck("terms disclose referral share", /referral address/.test(terms));
const llms=await (await worker.fetch(new Request(B+"/llms.txt"),env,ctx)).text(); ck("llms.txt lists core/full/referral", /\/mcp\/full/.test(llms) && /\/mcp\/r\//.test(llms));
// pay button
const pl=(await rpc("/mcp","tools/call",{name:"create_payment_link",arguments:{token:"USDC",chain:"base",amount:"5",recipient:"0x1111111111111111111111111111111111111111",label:"<script>x</script>"}})).result.structuredContent;
ck("payment link has button", /^<a href="https:\/\/x.dev\/pay\?/.test(pl.button_html) && /Pay 5 USDC with any crypto/.test(pl.button_html) && !/<script>/.test(pl.button_html) && /button.svg/.test(pl.button_markdown));
const svg=await (await worker.fetch(new Request(B+"/button.svg?t="+encodeURIComponent('Pay 5 <b>"x"</b><script>')),env,ctx)).text();
ck("button svg is clean", svg.startsWith("<svg") && !/<script|<b>/.test(svg) && /Pay 5/.test(svg), svg.slice(0,200));
ck("no auto-refund overpromise", !/auto-refund/.test(pl.how_it_works));
// install buttons + demo
ck("homepage install buttons", /cursor.com\/en\/install-mcp\?name=swap-ripper&amp;config=/.test(home) && /vscode.dev\/redirect\/mcp\/install/.test(home) && /claude mcp add --transport http swap-ripper/.test(home));
ck("homepage demo + free-to-try", /assets\/demo.gif/.test(home) && /Free to try:/.test(home));
// FAQ + security
ck("homepage FAQ + report link", /id="faq"/.test(home) && /Who holds the money\?/.test(home) && /Report a problem/.test(home));
const sec=await worker.fetch(new Request(B+"/.well-known/security.txt"),env,ctx); const st=await sec.text();
ck("security.txt valid", sec.status===200 && /^Contact: https:\/\/github.com/m.test(st) && /^Expires: \d{4}-\d\d-\d\dT00:00:00Z$/m.test(st) && /Canonical: https:\/\/x.dev\/.well-known\/security.txt/.test(st), st);
ck("partnership contact on homepage + llms + security.txt", /mailto:swapripperhq@gmail.com/.test(home) && /swapripperhq@gmail.com/.test(llms) && /mailto:swapripperhq@gmail.com/.test(st));
ck("work-with-us section", /id="partners"/.test(home) && /Request a custom setup/.test(home) && /href="#partners"/.test(home));
console.log(fails?`\n${fails} FAILED`:"\nall passed"); process.exit(fails?1:0);
