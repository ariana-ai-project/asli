import test from "node:test";
import assert from "node:assert/strict";
import { checkTotals, differentUnits } from "../../../worker/invoice-reader.js";
import { runAiCheck } from "../../../worker/sp-ai.js";

test("invoice unit aliases and conflicting row totals",()=>{
  assert.equal(differentUnits("كيلو گرم","kg"),false);
  assert.equal(differentUnits("کیلو","m"),true);
  assert.equal(differentUnits("متر","متر مربع"),true);
  const r={qty:12,unit_price:200,total_price:24000,confidence:"high"};
  const cells={qty:{value:12,sure:true},unit_price:{value:200,sure:true},total_price:{value:24000,sure:true}};
  checkTotals({lines:[r,cells]});
  assert.equal(r.confidence,"low");
  assert.equal(cells.unit_price.sure,false);
});

test("supplier draft via AvalAI rejects incomplete reads and blocks price for mismatched units",async t=>{
  const line={id:1,title:"لوله",qty:12,unit:"متر",req_unit:"متر",layers_json:"[]"};
  const row={key:"L1",found:true,doc_title:line.title,unit:{value:"کیلو",same:true,sure:true},qty:{value:12,sure:true},unit_price:{value:150000,sure:true}};
  const result={readable:true,currency:"تومان",vat_included:false,lines:[row]};
  let status="completed";
  const bodies=[];
  t.mock.method(globalThis,"fetch",async (url,opts)=>{
    const data=JSON.parse(opts.body);
    bodies.push({url,data});
    return Response.json({status,output:[{type:"function_call",name:data.tools[0].name,arguments:JSON.stringify(result)}]});
  });
  const read=()=>runAiCheck({AVALAI_API_KEY:"fake"},{mime:"image/png",draftFile:"aQ==",lines:[line],terms:{}});
  const price=async()=>(await read()).suggestions[0].fields.find(x=>x.key==="price");
  assert.match((await price()).blocked,/واحد/);
  assert.equal(bodies[0].url,"https://api.avalai.ir/v1/responses");
  assert.equal(bodies[0].data.store,false);
  assert.equal(bodies[0].data.model,"gpt-5.4");
  row.unit.value="متر";
  assert.equal((await price()).value,1500000);
  assert.equal((await price()).blocked,undefined);
  status="incomplete";
  await assert.rejects(read,/ناقص/);
});
