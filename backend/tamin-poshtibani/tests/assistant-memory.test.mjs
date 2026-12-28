import test from "node:test";
import assert from "node:assert/strict";
import {sqliteD1} from "./run.mjs";
import {ensureSchema,route} from "../../../worker/api.js";
import {recent,remember,recallIntent} from "../../../worker/assistant-memory.js";

const db=await sqliteD1(),env={DB:db,AVALAI_API_KEY:"fake-key"};
await ensureSchema(env);
db.raw.exec("DELETE FROM experts; INSERT INTO experts (id,name,code,active,created_at) VALUES (1,'خرید','9012',1,1),(2,'دوم','9013',1,1)");
for(const id of [1,2,3]){
  db.raw.prepare("INSERT INTO requests(id,date,party) VALUES (?,'1405/01/01','آزمایش')").run("R"+id);
  db.raw.prepare("INSERT INTO assignments (id,request_id,expert_id,dispatched_at,created_at) VALUES (?,?,?,?,?)").run(id,"R"+id,id===2?2:1,1,1);
  db.raw.prepare("INSERT INTO items(id,request_id,assignment_id,item_key,line_no,title,qty,unit,state) VALUES(?,?,?,?,1,'میلگرد',100,'کیلو','open')").run(id,"R"+id,id,"one");
}
const api=(path,body,code="9012")=>route(new Request("https://local.test/tamin-poshtibani/api/expert-assistant/"+path,{
 method:"POST",headers:{"X-Expert-Code":code,"Content-Type":"application/json"},body:JSON.stringify(body)
}),env,{waitUntil:p=>p.catch(()=>{})});
const ask=async(text,aid=1,item=1)=> (await api("ask",{text,aid,item})).json();
const log=(kind,aid=1,item=1,info={})=>api("memory",{kind,aid,item,...info});

test("task journal excludes contact data, rejects impersonation, closed assignments and unverified sends",async()=>{
  assert.equal((await api("memory",{kind:"list"},"")).status,401);
  assert.equal((await log("layer",2,2)).status,403);
  assert.equal((await log("layer",1,3)).status,403);
  assert.equal((await log("rfq")).status,422);
  assert.equal((await log("message")).status,422);
  assert.equal((await log("layer",1,1,{expert_id:2,feature:"ضخامت",phone:"09120000000",text:"secret"})).status,200);
  assert.equal((await log("draft",1,1,{feature:"09120000000"})).status,200);
  assert.doesNotMatch(JSON.stringify(db.raw.prepare("SELECT * FROM assistant_steps").all()),/0912|secret/);
  const a=await ask("دفعه قبل چی ازت خواستم؟");
  assert.match(a.reply,/ضخامت/);assert.match(a.reply,/بدون تأیید/);assert.equal(a.action,undefined);
  assert.doesNotMatch((await ask("آخرین کار",3,3)).reply,/ضخامت/);
  assert.equal((await recent(env,{id:2})).length,0);
  db.raw.exec("UPDATE assignments SET closed_at=2 WHERE id=1");
  assert.equal((await recent(env,{id:1})).length,0);
  db.raw.exec("UPDATE assignments SET closed_at=NULL WHERE id=1");
});

test("next step uses current item state, keeps recommendations read-only and carries context across sessions",async()=>{
  assert.match((await ask("قدم بعدی چیه؟")).reply,/تأیید/);
  const pending=await (await api("ask",{text:"قدم بعد؟",aid:1,item:1,pendingStep:"reason",dirty:true})).json();
  assert.match(pending.reply,/علت/);
  assert.equal(pending.action,undefined);
  db.raw.prepare("UPDATE items SET norm_json=? WHERE id=1").run(JSON.stringify({head:"میلگرد",source:"edit"}));
  assert.match((await ask("بعدش چی؟")).reply,/سوابق/);
  db.raw.exec("UPDATE items SET hist_done_at=1 WHERE id=1");
  assert.match((await ask("مرحله بعد چیه؟")).reply,/تأمین‌کننده/);
  const tray=await ask("ادامه بده",0,0);
  assert.match(tray.reply,/R1/);assert.equal(tray.action,undefined);
  assert.equal(db.raw.prepare("SELECT count(*) n FROM sp_sms").get().n,0);
  assert.equal(recallIntent("تو صحبت قبلی ازت خواستم چیکار کنی؟"),"recall");
  assert.equal(recallIntent("تأیید می‌کنم"),"");
});

test("model receives only the current expert's scoped summaries",async t=>{
  await log("layer",3,3,{feature:"رنگ"});
  let prompt;
  t.mock.method(globalThis,"fetch",async(u,o)=>{
    prompt=JSON.parse(JSON.parse(o.body).messages.at(-1).content);
    return Response.json({choices:[{message:{content:JSON.stringify({reply:"راهنمایی"})}}]});
  });
  await ask("نحوه ورود اطلاعات را توضیح بده");
  assert.ok(prompt.activity.some(r=>r.task.includes("ضخامت")));
  assert.ok(prompt.activity.every(r=>r.request==="R1"));
});

test("bounded journal and clear affect only the authenticated expert",async()=>{
  for(let i=0;i<55;i++)await remember(env,{id:1},"list",0,0);
  await remember(env,{id:2},"list",0,0);
  assert.equal(db.raw.prepare("SELECT count(*) n FROM assistant_steps WHERE expert_id=1").get().n,50);
  db.raw.exec("UPDATE assistant_steps SET at=1 WHERE expert_id=1");
  assert.equal((await recent(env,{id:1})).length,0);
  await log("clear");
  assert.equal(db.raw.prepare("SELECT count(*) n FROM assistant_steps WHERE expert_id=1").get().n,0);
  assert.equal((await recent(env,{id:2})).length,1);
});
