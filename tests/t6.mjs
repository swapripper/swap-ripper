import worker from "../worker.js";
const TOK=[{assetId:"usdc-sol",blockchain:"sol",symbol:"USDC",decimals:6,price:1,contractAddress:"EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"},
 {assetId:"usdc-base",blockchain:"base",symbol:"USDC",decimals:6,price:1,contractAddress:"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"},
 {assetId:"eth-base",blockchain:"base",symbol:"ETH",decimals:18,price:2000},{assetId:"zec",blockchain:"zec",symbol:"ZEC",decimals:8,price:50}];
let relayQ=null, relayHdr=null, oneclickCalls=0, reqStatus="success";
globalThis.fetch=async(u,o={})=>{u=String(u);
 if(u.endsWith("/v0/tokens"))return new Response(JSON.stringify(TOK));
 if(u.endsWith("/v0/quote")){oneclickCalls++;return new Response(JSON.stringify({quote:{amountInFormatted:"25",amountOutFormatted:"0.0125",timeEstimate:20,depositAddress:"NEARDEP",amountIn:"25000000"}}))}
 if(u.includes("api.relay.link/quote")){relayQ=JSON.parse(o.body); relayHdr=o.headers;
   if(relayQ.useDepositAddress) return new Response(JSON.stringify({steps:[{id:"deposit",requestId:"0xreq",depositAddress:"FASTDEP111"}],details:{currencyIn:{amount:"25000000",amountFormatted:"25",amountUsd:"25"},currencyOut:{amountFormatted:"0.01238",amountUsd:"24.7",minimumAmount:"12300000000000000"},timeEstimate:2}}));
   return new Response(JSON.stringify({details:{currencyOut:{amountFormatted:"0.0124"},timeEstimate:1}}));}
 if(u.includes("api.relay.link/requests/v3")){relayHdr=o.headers; return new Response(JSON.stringify({requests:[{status:reqStatus,data:{inTxs:[{txHash:"0xin"}],outTxs:[{txHash:"0xout"}]}}]}))}
 return new Response("{}")};
const B="https://x.dev";
const mk=(env)=>async(name,args)=>(await (await worker.fetch(new Request(B+"/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),env,{waitUntil(){}})).json()).result;
let fail=0; const ck=(l,c,x="")=>{console.log((c?"PASS ":"FAIL ")+l,c?"":x); if(!c)fail++;};
const sol="9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", evm="0x1234567890abcdef1234567890abcdef12345678";
const off=mk({FEE_RECIPIENT:"swap_ripper.near",FEE_BPS:"20"});
const on=mk({FEE_RECIPIENT:"swap_ripper.near",FEE_BPS:"20",RELAY_API_KEY:"k123",RELAY_FEE_TO:"0xAbCdEf0123456789abcdef0123456789ABCDEF01"});
let r=await off("create_swap",{from_token:"USDC",from_chain:"solana",to_token:"ETH",to_chain:"base",amount:"25",recipient:evm,refund_address:sol,speed:"fast"});
ck("fast disabled -> clear error",r.isError && /isn't available/.test(r.content[0].text),JSON.stringify(r).slice(0,200));
r=await off("get_quote",{from_token:"USDC",from_chain:"solana",to_token:"ETH",to_chain:"base",amount:"25"});
ck("no fast_option when disabled",!r.isError && r.structuredContent.fast_option===undefined);
r=await on("get_quote",{from_token:"USDC",from_chain:"solana",to_token:"ETH",to_chain:"base",amount:"25"});
ck("fast_option when enabled",r.structuredContent.fast_option && r.structuredContent.fast_option.estimated_seconds===1 && Math.abs(r.structuredContent.fast_option.estimated_amount_out-0.0124*0.998)<1e-9,JSON.stringify(r.structuredContent.fast_option));
oneclickCalls=0;
r=await on("create_swap",{from_token:"USDC",from_chain:"solana",to_token:"ETH",to_chain:"base",amount:"25",recipient:evm,refund_address:sol,speed:"fast"});
const s=r.structuredContent;
ck("fast swap reply",!r.isError && s.route==="fast" && s.deposit_address==="FASTDEP111" && s.send_exactly==="25" && s.estimated_seconds===2 && oneclickCalls===0,JSON.stringify(r).slice(0,300));
ck("relay body: deposit addr, strict, fee to wallet, key header",relayQ.useDepositAddress && relayQ.strict && relayQ.refundTo===sol && relayQ.recipient===evm && relayQ.appFees[0].recipient==="0xabcdef0123456789abcdef0123456789abcdef01" && relayQ.appFees[0].fee==="20" && relayHdr["x-api-key"]==="k123" && relayQ.tradeType==="EXACT_INPUT",JSON.stringify(relayQ));
ck("min out formatted",s.minimum_amount_out==="0.0123");
r=await on("pay_exact",{token:"USDC",chain:"base",amount_out:"10",pay_with_token:"USDC",pay_with_chain:"solana",recipient:evm,refund_address:sol,speed:"fast"});
ck("fast pay_exact uses EXACT_OUTPUT",!r.isError && relayQ.tradeType==="EXACT_OUTPUT" && relayQ.amount==="10000000" && r.structuredContent.recipient_receives_exactly==="10 USDC on base",JSON.stringify(relayQ));
r=await on("refuel_gas",{chain:"base",recipient:evm,pay_with_token:"USDC",pay_with_chain:"solana",refund_address:sol,speed:"fast"});
ck("fast refuel",!r.isError && r.structuredContent.route==="fast" && relayQ.tradeType==="EXACT_OUTPUT");
r=await on("create_swap",{from_token:"ZEC",to_token:"ETH",to_chain:"base",amount:"1",recipient:evm,refund_address:"t1abc",speed:"fast"});
ck("unsupported fast route clear error",r.isError && /doesn't support/.test(r.content[0].text),JSON.stringify(r).slice(0,200));
r=await on("get_swap_status",{deposit_address:"FASTDEP111",route:"fast"});
ck("fast status success",!r.isError && r.structuredContent.status==="SUCCESS" && r.structuredContent.final && r.structuredContent.destination_tx[0]==="0xout",JSON.stringify(r).slice(0,300));
reqStatus="pending"; r=await on("get_swap_status",{deposit_address:"FASTDEP111",route:"fast"});
ck("fast status pending",r.structuredContent.status==="PROCESSING" && !r.structuredContent.final);
oneclickCalls=0;
r=await on("create_swap",{from_token:"USDC",from_chain:"solana",to_token:"ETH",to_chain:"base",amount:"25",recipient:evm,refund_address:sol});
ck("default still best-price route",!r.isError && r.structuredContent.deposit_address==="NEARDEP" && oneclickCalls===1);
const tl=(await (await worker.fetch(new Request(B+"/mcp/full",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})}),{})).json()).result.tools;
ck("speed in schemas",["create_swap","pay_exact","refuel_gas","fund_x402"].every(n=>tl.find(t=>t.name===n).inputSchema.properties.speed) && tl.find(t=>t.name==="get_swap_status").inputSchema.properties.route);
console.log(fail?fail+" FAILED":"ALL v1.7 PASSED");
