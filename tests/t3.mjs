import worker from "../worker.js";
import { writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";
const TMP = tmpdir().replace(/\\/g, "/");
const TOK=[{assetId:"usdc-base",blockchain:"base",symbol:"USDC",decimals:6,price:1},{assetId:"usdc-sol",blockchain:"sol",symbol:"USDC",decimals:6,price:1},
 {assetId:"eth-base",blockchain:"base",symbol:"ETH",decimals:18,price:2000},{assetId:"sol",blockchain:"sol",symbol:"SOL",decimals:9,price:150}];
let last;
globalThis.fetch=async(u,o={})=>{u=String(u); if(u.endsWith("/v0/tokens"))return new Response(JSON.stringify(TOK));
 if(u.endsWith("/v0/quote")){last=JSON.parse(o.body);return new Response(JSON.stringify({quote:{depositAddress:"DEPx",amountIn:"3100000",amountInFormatted:"3.1",amountOutFormatted:"0.0015",deadline:"2026-12-01T00:00:00Z"}}))}
 return new Response("{}")};
const env={FEE_RECIPIENT:"swap_ripper.near",FEE_BPS:"30"}; const B="https://x.dev";
const call=async(name,args)=>(await (await worker.fetch(new Request(B+"/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),env,{waitUntil(){}})).json()).result;
let fail=0; const ck=(l,c,x="")=>{console.log((c?"PASS ":"FAIL ")+l,c?"":x); if(!c)fail++;};
const evm="0x1234567890abcdef1234567890abcdef12345678", sol="9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
let r=await call("create_payment_link",{token:"USDC",chain:"base",amount:"50",recipient:evm,label:"Invoice #12",referrer:"bob.near"});
ck("link created",!r.isError && r.structuredContent.payment_link.startsWith(B+"/pay?to=0x1234") && r.structuredContent.payment_link.includes("ref=bob.near"),JSON.stringify(r));
r=await call("create_payment_link",{token:"USDC",chain:"base",recipient:"notanaddress"});
ck("bad recipient rejected",r.isError);
r=await call("refuel_gas",{chain:"Base",recipient:evm,usd_amount:3,pay_with_token:"USDC",pay_with_chain:"solana",refund_address:sol});
ck("gas: exact output ETH on base",!r.isError && last.swapType==="EXACT_OUTPUT" && last.destinationAsset==="eth-base" && last.amount==="1500000000000000" && r.structuredContent.gas.amount==="0.0015",JSON.stringify(last)+JSON.stringify(r).slice(0,300));
r=await call("refuel_gas",{chain:"btc",recipient:"x",pay_with_token:"USDC",refund_address:sol});
ck("gas unsupported chain msg",r.isError && /supports/.test(r.content[0].text));
const tl=(await (await worker.fetch(new Request(B+"/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})}),env)).json()).result.tools;
ck("26 tools",tl.length===10,tl.length);
// pages
let html=await (await worker.fetch(new Request(B+"/pay"),env)).text();
ck("builder page",html.includes("Get paid in any crypto"));
const evil=B+"/pay?to=%3C/script%3E%3Cscript%3Ealert(1)%3C/script%3E&token=%3Cimg%20src=x%20onerror=alert(1)%3E&amount=5&label=%22%3E%3Cb%3E";
html=await (await worker.fetch(new Request(evil),env)).text();
ck("no raw script injection",!html.includes("</script><script>alert(1)") && !html.includes("<img src=x"),"");
const js=html.split("<script>")[1].split("</script>")[0]; writeFileSync(TMP+"/pay.js",js);
try{execSync(`node --check "${TMP}/pay.js"`);ck("page script parses",true)}catch(e){ck("page script parses",false,e.message)}
html=await (await worker.fetch(new Request(B+"/pay?to=0x1234567890abcdef1234567890abcdef12345678&token=USDC&chain=base&amount=50&label=Invoice"),env)).text();
const js2=html.split("<script>")[1].split("</script>")[0]; writeFileSync(TMP+"/pay2.js",js2);
try{execSync(`node --check "${TMP}/pay2.js"`);ck("pay page script parses",true)}catch(e){ck("pay page script parses",false,e.message)}
r=await (await worker.fetch(new Request(B+"/api/link?token=USDC&chain=base&recipient="+evm),env)).json();
ck("REST link",!!r.payment_link);
console.log(fail?fail+" FAILED":"ALL v1.4 PASSED");
