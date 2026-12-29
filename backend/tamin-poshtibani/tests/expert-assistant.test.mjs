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
    if(u.endsWith("/transcriptions")){
      assert.equal(o.body.get("language"),["gpt-transcribe","scribe_v3"].includes(o.body.get("model"))?null:"fa");
      if(o.body.has("prompt")){
        assert.match(o.body.get("prompt"),/کارتابل.*استعلامات/);
        assert.doesNotMatch(o.body.get("prompt"),/تأیید می‌کنم|[0-9]/);
      }
      return Response.json({text:"سلام"});
    }
    if(u.endsWith("/speech")){
      assert.equal(JSON.parse(o.body).voice,"PEdcOLzbXYhL8IKOswXB");
      return new Response("audio",{headers:{"content-type":"audio/mpeg"}});
    }
    assert.equal(JSON.parse(o.body).model,"deepseek-v4.1-flash");
    return Response.json({choices:[{message:{content:JSON.stringify({reply:"سلام"})}}]});
  });
  assert.equal((await api("models",undefined,"")).status,401);
  assert.equal((await api("speak",{model:"other",text:"x"})).status,422);
  assert.equal((await api("listen",new Uint8Array(0),"9012","audio/webm")).status,422);
  assert.equal(calls.length,0);
  assert.equal((await (await api("models")).json()).count,1);
  assert.equal((await (await api("listen",new Uint8Array(300),"9012","audio/webm")).json()).text,"سلام");
  for(const id of ["gpt-4o-transcribe","scribe_v3","groq.whisper-large-v3-turbo","groq.whisper-large-v3","gpt-transcribe"]){
    const res=await api("listen?model="+id+"&turn=1",new Uint8Array(300),"9012","audio/wav");
    assert.equal(res.status,200);
    assert.equal((await res.json()).model,id);
  }
  assert.equal(await (await api("speak",{text:"سلام"})).text(),"audio");
  assert.equal((await chatCompletion(env,[])).reply,"سلام");
  assert.ok(calls.every(u=>u.startsWith("https://api.avalai.ir/v1/")));
});
test("Scribe V2 and Aran Turbo use the configured gateway, not the dialogue model",async t=>{
  const seen=[];
  t.mock.method(globalThis,"fetch",async(u,o)=>{
    assert.equal(o.headers.Authorization,"Bearer fake-key");
    if(u.endsWith("/transcriptions")){
      assert.equal(o.body.get("model"),"scribe_v2");
      assert.equal(o.body.get("language"),"fa");
      assert.equal(o.body.has("prompt"),false);
      seen.push("listen");return Response.json({text:"کارتابل"});
    }
    assert.ok(u.endsWith("/speech"));
    const data=JSON.parse(o.body);
    assert.equal(data.model,"eleven_v4_turbo");
    assert.equal(data.voice,"PEdcOLzbXYhL8IKOswXB");
    assert.equal(data.speed,undefined);
    seen.push("speak");return new Response("mp3",{headers:{"content-type":"audio/mpeg"}});
  });
  assert.equal((await (await api("listen?turn=1",new Uint8Array(300),"9012","audio/wav")).json()).model,"scribe_v2");
  assert.equal((await api("listen?model=scribe_v2_realtime",new Uint8Array(300),"9012","audio/wav")).status,400);
  assert.equal((await api("speak",{text:"کارتابل"})).status,200);
  assert.deepEqual(seen,["listen","speak"]);
});
test("Scribe realtime token is authenticated, single-use scoped and never cached",async t=>{
  const name="realtime-token";
  assert.equal((await api(name,{},"")).status,401);
  let calls=0;
  t.mock.method(globalThis,"fetch",async(u,o)=>{
    assert.equal(u,"https://api.elevenlabs.io/v1/single-use-token/realtime_scribe?max_session_duration_seconds=90");
    assert.equal(o.headers["xi-api-key"],"direct-test");assert.equal(o.method,"POST");
    assert.equal(o.redirect,"error");calls++;
    if(calls===2)return Response.json({error:"private failure"},{status:403});
    return Response.json({token:"once",other:"private"});
  });
  try{
    assert.equal((await (await api(name,{})).json()).available,false);
    env.ELEVENLABS_API_KEY="direct-test";env.ELEVENLABS_API_BASE="https://other.invalid";
    assert.equal((await (await api(name,{})).json()).available,false);assert.equal(calls,0);
    delete env.ELEVENLABS_API_BASE;
    const r=await api(name,{});
    assert.match(r.headers.get("cache-control"),/no-store/);
    assert.deepEqual(await r.json(),{available:true,token:"once",model:"scribe_v2_realtime"});
    assert.deepEqual(await (await api(name,{})).json(),{available:false,providerStatus:403});
  }finally{delete env.ELEVENLABS_API_KEY;delete env.ELEVENLABS_API_BASE;}
});
test("RFQ preview is scoped, immutable, single use and revalidates items before sending",async t=>{
  const ts=Date.now();
  db.raw.exec("INSERT INTO requests(id,date,party) VALUES ('R1','1405/01/01','آزمایش'),('R2','1405/01/01','آزمایش دوم')");
  for(const id of [1,2]){
    db.raw.prepare("INSERT INTO assignments (id,request_id,expert_id,dispatched_at,created_at) VALUES (?,?,?,?,?)").run(id,"R"+id,id,ts,ts);
    db.raw.prepare("INSERT INTO items(id,request_id,assignment_id,item_key,line_no,title,qty,unit,state) VALUES(?,?,?,?,1,'میلگرد',100,'کیلو','open')").run(id,"R"+id,id,"one");
  }
  const action={kind:"rfq",aid:1,ids:[1],phone:"09121110001",supplier:"فروشگاه آزمایشی",text:"لطفاً قیمت میلگرد را اعلام کنید."};
  t.mock.method(globalThis,"fetch",async (u,o)=>{
    if(!u.endsWith("/chat/completions"))throw Error("unexpected network");
    assert.ok(!o.body.includes("R2"));
    return Response.json({choices:[{message:{content:JSON.stringify({...action,action:"rfq",reply:"بررسی کنید",phone:"09123333333"})}}]});
  });
  const result=await (await api("ask",{aid:1,page:"expert.history",text:"قیمت میلگرد را از فروشگاه آزمایشی به شماره ۰۹۱۲۱۱۱۰۰۰۱ بگیر"})).json();
  assert.equal(result.action.phone,action.phone);
  assert.equal(result.action.items.length,1);
  assert.equal((await api("prepare",{...action,ids:[2]})).status,409);
  assert.equal((await api("prepare",action,"9013")).status,403);
  const draft=async a=>{
    const r=await api("prepare",a);const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return {token:d.token,approved:true};
  };
  const old=await draft(action);
  assert.equal((await api("confirm",old,"9013")).status,409);
  assert.equal((await api("confirm",{...old,approved:false})).status,409);
  db.raw.exec("UPDATE items SET qty=120 WHERE id=1");
  assert.equal((await api("confirm",old)).status,409);
  assert.equal(db.raw.prepare("SELECT count(*) n FROM sp_sms").get().n,0);
  const confirm=await draft(action);
  const posted=await api("confirm",{...confirm,phone:"09120000000"});
  const data=await posted.json();
  assert.equal(posted.status,200,JSON.stringify(data)); assert.ok(data.thread);
  assert.equal((await api("confirm",confirm)).status,409);
  assert.equal(db.raw.prepare("SELECT phone FROM sp_phones").get().phone,action.phone);
  assert.equal(db.raw.prepare("SELECT count(*) n FROM sp_sms").get().n,1);
  const msg={kind:"message",text:"زمان تحویل چقدر است؟",thread:data.thread,aid:1};
  const send=await draft(msg);
  assert.equal((await api("confirm",send)).status,200);
  assert.equal(db.raw.prepare("SELECT count(*) n FROM sp_msgs WHERE body=?").get(msg.text).n,1);
  assert.equal((await api("confirm",send)).status,409);
});
test("spoken Persian phone, restricted model plans, and append-only commission notes",async t=>{
  let plan={action:"rfq",aid:1,ids:[1],reply:"لطفاً بررسی کنید.",supplier:"نمونه"};
  t.mock.method(globalThis,"fetch",async (u,o)=>{
    assert.match(u,/chat\/completions$/);
    const body=JSON.parse(o.body);
    assert.ok(body.messages[0].content.includes("راهنمای سامانه"));
    return Response.json({choices:[{message:{content:JSON.stringify(plan)}}]});
  });
  const ask=async text=>(await api("ask",{aid:1,item:1,page:"expert.history",text})).json();
  const r=await ask("استعلام از نمونه صفر، نه، یک، دو، صفر، صفر، صفر، یک، دو، سه، چهار.");
  assert.equal(r.action.phone,"09120001234");
  plan.phone="09120003456";
  const missing=(await ask("میلگرد را استعلام کن")).action;
  assert.equal(missing.phone,"");
  assert.equal(missing.supplier,""); // Never accept a name invented by the model.
  plan.action="delete";
  assert.equal((await ask("راهنمایی")).action,undefined);
  plan.action="rfq";plan.ids=[2];
  assert.equal((await ask("قیمت بگیر")).action,undefined);
  const a={kind:"notes",aid:1,text:"شرایط تحویل بررسی شود."};
  const get=()=>db.raw.prepare("SELECT notes FROM assignments WHERE id=1").get().notes;
  const draft=async()=>({token:(await (await api("prepare",a)).json()).token,approved:true});
  const old=await draft();
  db.raw.exec("UPDATE assignments SET notes='قبلی' WHERE id=1");
  assert.equal((await api("confirm",old)).status,409);
  assert.equal(get(),"قبلی");
  assert.equal((await api("confirm",await draft())).status,200);
  assert.equal(get(),"قبلی\n"+a.text);
  assert.equal((await api("prepare",{kind:"commission",aid:1})).status,200);
});
test("commission requires a fresh confirmation for the current quote set",async ()=>{
  const ts=Date.now();
  for(let j=1;j<=6;j++)db.raw.prepare("INSERT INTO quotes (assignment_id,item_id,supplier_name,unit,qty,price,dtime,pay,invoice,vat,saved,final,source,origin,created_at,updated_at) VALUES (1,1,?,'کیلو',120,?,'5','نقدی','رسمی','دارد',1,1,'panel','manual',?,?)").run("نمونه "+j,20000+j,ts,ts);
  const draft=async()=>({approved:true,token:(await (await api("prepare",{kind:"commission",aid:1})).json()).token});
  const old=await draft();
  db.raw.exec("UPDATE quotes SET price=price+100 WHERE assignment_id=1");
  assert.equal((await api("confirm",old)).status,409);
  assert.equal(db.raw.prepare("SELECT commission_at FROM assignments WHERE id=1").get().commission_at,null);
  const result=await api("confirm",await draft());
  assert.equal(result.status,200,await result.text());
  assert.ok(db.raw.prepare("SELECT commission_at FROM assignments WHERE id=1").get().commission_at);
});
test("own open requests, explicit number and voice follow-ups use live records without committing",async t=>{
  db.raw.exec(`
    INSERT INTO requests(id,date,party) VALUES ('1380138','1405/01/01','خرید'),('1380139','1405/01/01','خرید');
    INSERT INTO assignments(id,request_id,expert_id,dispatched_at,created_at) VALUES (10,'1380138',1,10,1),(11,'1380139',2,10,1);
    INSERT INTO items(id,request_id,assignment_id,item_key,line_no,title,qty,unit,state)
    VALUES(10,'1380138',10,'a',1,'ورق فولاد',10,'تن','open'),(11,'1380138',10,'b',2,'تیرآهن',20,'شاخه','open'),
    (12,'1380139',11,'c',1,'قلم خصوصی',50,'کیلو','open');
  `);
  const ask=async (text,draft)=> (await api("ask",{aid:1,page:"expert.quotes",text,draft})).json();
  let requests=0;
  t.mock.method(globalThis,"fetch",async (u,o)=>{
    requests++;
    assert.doesNotMatch(o.body,/قلم خصوصی/);
    return Response.json({choices:[{message:{content:JSON.stringify({reply:"راهنمایی",action:"help"})}}]});
  });
  const result=await ask("من چه درخواست‌هایی دارم؟");
  assert.match(result.reply,/۱۳۸۰۱۳۸|1380138/);
  assert.match(result.reply,/تیرآهن/);
  assert.doesNotMatch(result.reply,/قلم خصوصی|1380139/);
  assert.ok(result.speech.length);
  assert.equal((await ask("درخواست شماره ۱۳۸۰۱۳۸ رو باز کن")).action.aid,10);
  assert.equal((await ask("درخواست ۱۳۸۰۱۳۹ رو باز کن")).action,undefined);
  assert.equal(requests,0);
  const count=()=>db.raw.prepare("SELECT COUNT(*) AS n FROM sp_sms").get().n;
  const before=count();
  const {action:a}=await ask("درخواست ۱۳۸۰۱۳۸ رو باز کن و برای همه اقلام استعلام بفرست");
  assert.equal(a.kind,"rfq");assert.equal(a.aid,10);assert.deepEqual(a.ids,[10,11]);
  assert.equal(a.phone,"");
  const {action:b}=await ask("فروشگاه آزمایشی",a);
  assert.equal(b.supplier,"فروشگاه آزمایشی");
  const {action:c}=await ask("صفر نه یک دو صفر صفر صفر یک دو سه چهار",b);
  assert.equal(c.phone,"09120001234");assert.equal(c.aid,10);assert.deepEqual(c.ids,[10,11]);
  assert.equal((await api("prepare",c)).status,200);
  assert.equal(count(),before);assert.equal(requests,1);
  const named=await ask("درخواست ۱۳۸۰۱۳۸ رو باز کن و برای فروشگاه آزمایشی یه استعلام بفرست، شماره‌ش رو می‌گم");
  assert.equal(named.action.supplier,"فروشگاه آزمایشی");
  const generic=await ask("برای این تأمین‌کننده استعلام بفرست");
  assert.equal(generic.action.supplier,"");
  const compound=await ask("برای میلگرد از فروشگاه نمونه استعلام بگیر");
  assert.equal(compound.action.supplier,"فروشگاه نمونه");
  assert.equal(count(),before);
});
