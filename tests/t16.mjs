// v3.3.1: operator blocklist
import worker from "../worker.js";
const BASEUSDC="0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", SOLUSDC="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TOK=[{assetId:"usdc-base",blockchain:"base",symbol:"USDC",decimals:6,price:1,contractAddress:BASEUSDC},{assetId:"usdc-sol",blockchain:"sol",symbol:"USDC",decimals:6,price:1,contractAddress:SOLUSDC}];
let quotes=0;
globalThis.fetch=async(u,o={})=>{u=String(u); if(u.endsWith("/v0/tokens"))return new Response(JSON.stringify(TOK));
 if(u.endsWith("/v0/quote")){quotes++;return new Response(JSON.stringify({quote:{depositAddress:"DEPx",amountIn:"10000000",amountInFormatted:"10",amountOutFormatted:"9.9",deadline:"2026-12-01T00:00:00Z"}}))}
 return new Response("{}")};
const bad="0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045", good="0x1111111111111111111111111111111111111111", sol="7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV";
const env={FEE_RECIPIENT:"swap_ripper.near",FEE_BPS:"20",BLOCKLIST:`${bad.toLowerCase()}, pw_aaaaaaaaaaaa`}; const B="https://x.dev", ctx={waitUntil(){}};
let fails=0; const ck=(n,ok,x="")=>{console.log((ok?"PASS ":"FAIL ")+n,ok?"":x); if(!ok)fails++;};
const call=async(name,args)=>{const r=await worker.fetch(new Request(B+"/mcp",{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),env,ctx);const t=await r.text();const m=t.match(/\{.*\}/s);return JSON.parse(m[0]).result;};
let r=await call("create_swap",{from_token:"USDC",from_chain:"sol",to_token:"USDC",to_chain:"base",amount:"10",recipient:bad,refund_address:sol});
ck("blocked recipient refused",r.isError && /blocked by Swap Ripper/.test(r.content[0].text) && quotes===0,JSON.stringify(r).slice(0,200));
r=await call("create_swap",{from_token:"USDC",from_chain:"sol",to_token:"USDC",to_chain:"base",amount:"10",recipient:good,refund_address:sol});
ck("other recipient works",!r.isError && quotes===1,JSON.stringify(r).slice(0,200));
let p=await worker.fetch(new Request(`${B}/pay?to=${bad}&token=USDC&chain=base&amount=5`),env,ctx); ck("blocked pay link 410",p.status===410);
p=await worker.fetch(new Request(`${B}/pay?to=${good}&token=USDC&chain=base&amount=5`),env,ctx); ck("pay link warns it was made by someone else",p.status===200 && (await p.text()).includes("created by someone else"));
p=await worker.fetch(new Request(`${B}/g/pw_aaaaaaaaaaaa`),env,ctx); ck("blocked paywall 404",p.status===404);
p=await worker.fetch(new Request(`${B}/terms`),env,ctx); ck("terms has privacy",(await p.text()).includes("Privacy"));
console.log(fails?fails+" FAILED":"ALL v3.3.1 PASSED");
