// v3.5.0: OFAC sanctioned-address screening
import worker from "../worker.js";
const BASEUSDC="0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", SOLUSDC="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TOK=[{assetId:"usdc-base",blockchain:"base",symbol:"USDC",decimals:6,price:1,contractAddress:BASEUSDC},{assetId:"usdc-sol",blockchain:"sol",symbol:"USDC",decimals:6,price:1,contractAddress:SOLUSDC},{assetId:"eth-eth",blockchain:"eth",symbol:"ETH",decimals:18,price:2000}];
let quotes=0;
globalThis.fetch=async(u,o={})=>{u=String(u); if(u.endsWith("/v0/tokens"))return new Response(JSON.stringify(TOK));
 if(u.endsWith("/v0/quote")){quotes++;return new Response(JSON.stringify({quote:{depositAddress:"0x2222222222222222222222222222222222222222",amountIn:"10000000",amountInFormatted:"10",amountOutFormatted:"9.9",deadline:new Date(Date.now()+3600e3).toISOString()}}))}
 return new Response("{}")};
const LAZARUS="0x098B716B8Aaf21512996dC57EB0615e2383E2f96", clean="0x1111111111111111111111111111111111111111", sol="7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV";
const store=new Map(); const kv={get:async k=>store.get(k)??null,put:async(k,v)=>{store.set(k,v)},list:async()=>({keys:[]}),delete:async k=>store.delete(k)};
const env={FEE_RECIPIENT:"swap_ripper.near",FEE_BPS:"20",STATS:kv}; const B="https://x.dev", ctx={waitUntil(){}};
let fails=0; const ck=(n,ok,x="")=>{console.log((ok?"PASS ":"FAIL ")+n,ok?"":x); if(!ok)fails++;};
const call=async(name,args)=>{const r=await worker.fetch(new Request(B+"/mcp",{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),env,ctx);const t=await r.text();return JSON.parse(t.match(/\{.*\}/s)[0]).result;};
const isOfac=(r)=>r.isError && /OFAC/.test(r.content[0].text);
let r=await call("create_swap",{from_token:"USDC",from_chain:"sol",to_token:"USDC",to_chain:"base",amount:"10",recipient:LAZARUS,refund_address:sol});
ck("pay to sanctioned recipient refused (mixed case)", isOfac(r) && quotes===0, JSON.stringify(r).slice(0,200));
r=await call("create_swap",{from_token:"USDC",from_chain:"base",to_token:"USDC",to_chain:"sol",amount:"10",recipient:sol,refund_address:LAZARUS});
ck("sanctioned refund address refused", isOfac(r), JSON.stringify(r).slice(0,200));
r=await call("pay",{request:`send 10 USDC to ${LAZARUS} on base`,pay_with_token:"USDC",pay_with_chain:"sol",refund_address:sol});
ck("pay tool (plain English) refused", isOfac(r), JSON.stringify(r).slice(0,200));
r=await call("create_payment_link",{token:"USDC",chain:"base",amount:"5",recipient:LAZARUS});
ck("payment link for sanctioned address refused", isOfac(r), JSON.stringify(r).slice(0,200));
r=await call("create_paywall",{upstream_url:"https://api.example.com/v1",price_per_pack:"1",calls_per_pack:100,token:"USDC",chain:"base",recipient:LAZARUS,test:true});
ck("paywall for sanctioned seller refused", isOfac(r), JSON.stringify(r).slice(0,200));
let p=await worker.fetch(new Request(`${B}/pay?to=${LAZARUS}&token=USDC&chain=base&amount=5`),env,ctx); ck("pay page refused", p.status===410);
r=await call("create_swap",{from_token:"USDC",from_chain:"sol",to_token:"USDC",to_chain:"base",amount:"10",recipient:clean,refund_address:sol});
ck("clean address still works", !r.isError && quotes===1, JSON.stringify(r).slice(0,200));
const h=await (await worker.fetch(new Request(B+"/health"),env,ctx)).json(); ck("health reports screening", h.sanctions_screening && h.sanctions_screening.addresses>1000, JSON.stringify(h));
console.log(fails?fails+" FAILED":"ALL v3.5.0 PASSED");
