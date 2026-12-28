import test from "node:test";
import assert from "node:assert/strict";
import { sqliteD1 } from "./run.mjs";
import { ensureSchema, route } from "../../../worker/api.js";
import { avalKey, chatCompletion } from "../../../worker/expert-voice.js";
const db=await sqliteD1(), env={DB:db, AVALAI_API_KEY:"fake-key"};
await ensureSchema(env);
db.raw.exec("DELETE FROM experts; INSERT INTO experts (id,name,code,active,created_at) VALUES (1,'خرید','9012',1,1),(2,'دوم','9013',1,1)");
const api=(path,body,code="9012",mime="application/json")=>route(new Request("https://local.test/tamin-poshtibani/api/expert-assistant/"+path,{
 method:body===undefined?"GET":"POST",headers:{"X-Expert-Code":code,"Content-Type":mime},
 body:mime==="application/json"?JSON.stringify(body):body}),env,{waitUntil:p=>p.catch(()=>{})});
test("assistant voice, authenticated, bounded, dedicated AvalAI key only",async t=>{
  assert.equal(avalKey({ANTHROPIC_API_BASE:"https://other.invalid",ANTHROPIC_API_KEY:"unrelated"})||null,null);
  assert.equal(avalKey({ANTHROPIC_API_BASE:"https://api.avalai.ir/v1",ANTHROPIC_API_KEY:"aval"}),"aval");
  const calls=[];
  t.mock.method(globalThis,"fetch",async (u,o)=>{
    assert.equal(o.headers.Authorization,"Bearer fake-key"); calls.push(u);
    if(u.endsWith("/models"))return Response.json({data:[{id:"deepseek-v4.1-flash"}]});
    if(u.endsWith("/transcriptions")){assert.equal(o.body.get("language"),"fa");return Response.json({text:"سلام"});}
    if(u.endsWith("/speech"))return new Response("audio",{headers:{"content-type":"audio/mpeg"}});
    assert.equal(JSON.parse(o.body).model,"deepseek-v4.1-flash");
    return Response.json({choices:[{message:{content:JSON.stringify({reply:"سلام"})}}]});
  });
  assert.equal((await api("models",undefined,"")).status,401);
  assert.equal((await api("speak",{model:"other",text:"x"})).status,422);
  assert.equal((await api("listen",new Uint8Array(0),"9012","audio/webm")).status,422);
  assert.equal(calls.length,0);
  assert.equal((await (await api("models")).json()).count,1);
  assert.equal((await (await api("listen",new Uint8Array(300),"9012","audio/webm")).json()).text,"سلام");
  assert.equal(await (await api("speak",{text:"سلام"})).text(),"audio");
  assert.equal((await chatCompletion(env,[])).reply,"سلام");
  assert.ok(calls.every(u=>u.startsWith("https://api.avalai.ir/v1/")));
});
