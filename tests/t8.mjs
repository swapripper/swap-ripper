import worker from "../worker.js";
const TOK=[{assetId:"usdc-sol",blockchain:"sol",symbol:"USDC",decimals:6,price:1,contractAddress:"EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"},
 {assetId:"usdc-base",blockchain:"base",symbol:"USDC",decimals:6,price:1,contractAddress:"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"},
 {assetId:"eth-base",blockchain:"base",symbol:"ETH",decimals:18,price:2000},{assetId:"zec",blockchain:"zec",symbol:"ZEC",decimals:8,price:50}];
let nearOut="0.0125", nearIn="10.12", relayOut="0.0124", relayIn="10.07", nearFail=false, relayFail=false, relayCalls=0, nearStatus404=false;
globalThis.fetch=async(u,o={})=>{u=String(u);
 if(u.endsWith("/v0/tokens"))return new Response(JSON.stringify(TOK));
 if(u.endsWith("/v0/quote")){ if(nearFail) return new Response(JSON.stringify({message:"Failed to get quote"}),{status:400}); const b=JSON.parse(o.body);
   return new Response(JSON.stringify({quote:{depositAddress:"NEARDEP",amountIn:"1",amountInFormatted:b.swapType==="EXACT_OUTPUT"?nearIn:"25",amountOutFormatted:b.swapType==="EXACT_OUTPUT"?"10":nearOut,deadline:"x"}}))}
 if(u.includes("/v0/status")){ if(nearStatus404) return new Response(JSON.stringify({message:"Deposit address not found"}),{status:404}); return new Response(JSON.stringify({status:"PROCESSING"}))}
 if(u.includes("api.relay.link/quote")){ const b=JSON.parse(o.body); if(!b.useDepositAddress) return new Response(JSON.stringify({details:{currencyOut:{amountFormatted:"0.0124"},timeEstimate:1}}));
   relayCalls++; if(relayFail) return new Response(JSON.stringify({message:"no route"}),{status:400});
   const exact=b.tradeType==="EXACT_OUTPUT";
   return new Response(JSON.stringify({steps:[{depositAddress:"FASTDEP",requestId:"0xr"}],details:{currencyIn:{amount:"1",amountFormatted:exact?relayIn:"25",amountUsd:"25"},currencyOut:{amountFormatted:exact?"10":relayOut,amountUsd:"25"},timeEstimate:1}}))}
 if(u.includes("api.relay.link/requests")) return new Response(JSON.stringify({requests:[{status:"success",data:{}}]}));
 return new Response("{}")};
const env={FEE_RECIPIENT:"swap_ripper.near",FEE_BPS:"20",RELAY_API_KEY:"k",RELAY_FEE_TO:"0xabcdef0123456789abcdef0123456789abcdef01"}; const B="https://x.dev";
const call=async(name,args)=>(await (await worker.fetch(new Request(B+"/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),env,{waitUntil(){}})).json()).result;
let fail=0; const ck=(l,c,x="")=>{console.log((c?"PASS ":"FAIL ")+l,c?"":x); if(!c)fail++;};
const sol="9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", evm="0x1234567890abcdef1234567890abcdef12345678";
const SW={from_token:"USDC",from_chain:"solana",to_token:"ETH",to_chain:"base",amount:"25",recipient:evm,refund_address:sol};
let r=await call("create_swap",SW);
ck("near wins when it gives more",r.structuredContent.route==="best_price" && r.structuredContent.route_choice.chosen==="best_price" && r.structuredContent.deposit_address==="NEARDEP",JSON.stringify(r.structuredContent.route_choice));
relayOut="0.0127"; r=await call("create_swap",SW);
ck("fast wins when it gives more",r.structuredContent.route==="fast" && r.structuredContent.deposit_address==="FASTDEP" && r.structuredContent.route_choice.chosen==="fast");
const PE={token:"USDC",chain:"base",amount_out:"10",pay_with_token:"USDC",pay_with_chain:"solana",recipient:evm,refund_address:sol};
r=await call("pay_exact",PE);
ck("exact: cheaper input wins (fast 10.07 < 10.12)",r.structuredContent.route==="fast" && r.structuredContent.route_choice.compared.you_pay_fast_route===10.07,JSON.stringify(r.structuredContent.route_choice));
relayIn="10.20"; r=await call("pay_exact",PE);
ck("exact: near wins when cheaper",r.structuredContent.route==="best_price");
nearFail=true; r=await call("create_swap",SW);
ck("failover to fast when NEAR fails",!r.isError && r.structuredContent.route==="fast" && /backup/.test(r.structuredContent.route_choice.reason));
relayFail=true; r=await call("create_swap",SW);
ck("both fail -> NEAR error",r.isError && /Failed to get quote/.test(r.content[0].text));
nearFail=false; relayFail=false; relayOut="0.0130"; relayCalls=0;
r=await call("create_swap",{...SW,referrer:"bob.near"});
ck("referrer never costs the payer: better route wins",r.structuredContent.route==="fast" && relayCalls>0);
relayOut="0.0120"; r=await call("create_swap",{...SW,referrer:"bob.near"});
ck("referrer: NEAR wins when it is better",r.structuredContent.route==="best_price");
relayOut="0.0125"; r=await call("create_swap",{...SW,referrer:"bob.near"});
ck("referrer: exact tie goes to NEAR",r.structuredContent.route==="best_price");
nearFail=true; r=await call("create_swap",{...SW,referrer:"bob.near"});
ck("referrer: failover still works",!r.isError && r.structuredContent.route==="fast");
nearFail=false; relayCalls=0;
r=await call("create_swap",{...SW,from_token:"ZEC",from_chain:undefined,amount:"1",refund_address:"t1abc"});
ck("unsupported on relay -> NEAR only",relayCalls===0 && (r.isError? !/fast/.test(r.content[0].text):r.structuredContent.route==="best_price"),JSON.stringify(r).slice(0,200));
nearStatus404=true; r=await call("get_swap_status",{deposit_address:"FASTDEP"});
ck("status auto-detects fast route",!r.isError && r.structuredContent.route==="fast" && r.structuredContent.status==="SUCCESS",JSON.stringify(r).slice(0,200));
nearStatus404=false; r=await call("get_swap_status",{deposit_address:"NEARDEP"});
ck("status normal NEAR",!r.isError && r.structuredContent.status==="PROCESSING");
console.log(fail?fail+" FAILED":"ALL v1.9 PASSED");
