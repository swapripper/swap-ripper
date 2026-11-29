import worker from "../worker.js";
const TOK=[{assetId:"usdc-sol",blockchain:"sol",symbol:"USDC",decimals:6,price:1,contractAddress:"EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"},
 {assetId:"eth-base",blockchain:"base",symbol:"ETH",decimals:18,price:2000},{assetId:"btc",blockchain:"btc",symbol:"BTC",decimals:8,price:90000},
 {assetId:"zec",blockchain:"zec",symbol:"ZEC",decimals:8,price:50}];
let relayBody=null, relayOut="0.0124", relayFail=false;
globalThis.fetch=async(u,o={})=>{u=String(u);
 if(u.endsWith("/v0/tokens"))return new Response(JSON.stringify(TOK));
 if(u.endsWith("/v0/quote"))return new Response(JSON.stringify({quote:{amountInFormatted:"25",amountOutFormatted:"0.0125",timeEstimate:20}}));
 if(u.includes("api.relay.link")){relayBody=JSON.parse(o.body); if(relayFail) return new Response("{}",{status:500}); return new Response(JSON.stringify({details:{currencyOut:{amountFormatted:relayOut},timeEstimate:1}}))}
 return new Response("{}")};
const env={FEE_RECIPIENT:"swap_ripper.near",FEE_BPS:"30"}; const B="https://x.dev";
const call=async(name,args)=>(await (await worker.fetch(new Request(B+"/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),env,{waitUntil(){}})).json()).result;
let fail=0; const ck=(l,c,x="")=>{console.log((c?"PASS ":"FAIL ")+l,c?"":x); if(!c)fail++;};
let r=await call("get_quote",{from_token:"USDC",from_chain:"solana",to_token:"ETH",to_chain:"base",amount:"25"});
let b=r.structuredContent.best_price_check;
ck("best price verdict",b.checked && b.verdict==="best_price" && b.difference_pct>0 && /Best price/.test(b.summary),JSON.stringify(b));
ck("relay body mapping",relayBody.originChainId===792703809 && relayBody.destinationChainId===8453 && relayBody.originCurrency==="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" && relayBody.destinationCurrency==="0x0000000000000000000000000000000000000000" && relayBody.amount==="25000000" && !relayBody.appFees,JSON.stringify(relayBody));
relayOut="0.0130";
r=await call("get_quote",{from_token:"USDC",from_chain:"solana",to_token:"ETH",to_chain:"base",amount:"25"});
b=r.structuredContent.best_price_check;
ck("relay cheaper honest",b.verdict==="relay_cheaper" && /0.3% service fee/.test(b.summary),JSON.stringify(b));
relayFail=true;
r=await call("get_quote",{from_token:"USDC",from_chain:"solana",to_token:"ETH",to_chain:"base",amount:"25"});
ck("relay failure graceful",!r.isError && r.structuredContent.best_price_check.checked===false);
relayFail=false; relayBody=null;
r=await call("get_quote",{from_token:"ZEC",to_token:"ETH",to_chain:"base",amount:"1"});
ck("unsupported chain skips relay",!r.isError && relayBody===null && r.structuredContent.best_price_check.checked===false);
r=await call("get_quote",{from_token:"BTC",to_token:"ETH",to_chain:"base",amount:"0.01"});
ck("btc native maps",relayBody.originCurrency==="bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmql8k8" && relayBody.user.startsWith("bc1"),JSON.stringify(relayBody));
relayBody=null;
r=await call("compare_quotes",{routes:[{from_token:"USDC",from_chain:"solana",to_token:"ETH",to_chain:"base",amount:"25"}]});
ck("compare skips relay",!r.isError && relayBody===null);
const home=await (await worker.fetch(new Request(B+"/"),env)).text();
ck("home section",home.includes("Max $1,000 per payment") && home.includes("/terms"));
console.log(fail?fail+" FAILED":"ALL v1.6 PASSED");
