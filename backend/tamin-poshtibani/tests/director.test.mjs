import test from "node:test";
import assert from "node:assert/strict";
import {sqliteD1} from "./run.mjs";
import {ensureSchema,route} from "../../../worker/api.js";
const db=await sqliteD1(),env={DB:db,MANAGER_CODE:"test-admin"};
await ensureSchema(env);
const api=async(path,body,code="")=>{
 const res=await route(new Request("https://local.test/tamin-poshtibani/api/"+path,{
 method:body===undefined?"GET":"POST",headers:{"X-Manager-Code":code,"Content-Type":"application/json"},
 body:JSON.stringify(body)}),env,{waitUntil:p=>p.catch(()=>{})});
 return {status:res.status,...await res.json()};
};
const grant=()=>api("director/link",{action:"issue",pin:"5639"},"test-admin");
const login=g=>api("director/login",{secret:g.secret,pin:"۵۶۳۹"});
db.raw.exec(`
DELETE FROM experts;
INSERT INTO experts(id,name,code,active,created_at) VALUES (1,'خرید الف','9201',1,1),(2,'خرید ب','9202',1,1);
INSERT INTO requests(id,date,party) VALUES ('991001','1405/08/01','هروی'),('991002','1405/08/02','ساختمان هروی'),('991003','1405/08/03','دیگر'),('991004','1405/08/04','هروی');
INSERT INTO assignments (id,request_id,expert_id,days,created_at,dispatched_at,commission_at,deadline_at) VALUES
 (1,'991001',1,2,1,1,100,2),(2,'991001',2,3,1,1,NULL,NULL),(3,'991002',2,3,1,1,NULL,NULL);
INSERT INTO items(id,request_id,assignment_id,item_key,line_no,title,qty,unit,state) VALUES
 (1,'991001',1,'i1',1,'میله',100,'متر','open'),(2,'991001',2,'i2',2,'سیم',200,'متر','open'),
 (3,'991002',3,'i3',1,'تیر',1,'عدد','open'),(4,'991003',NULL,'i4',1,'فولاد',2,'تن','hold'),(5,'991004',NULL,'i5',1,'آهن',2,'تن','closed');
INSERT INTO events(at,kind,actor,request_id,payload_json) VALUES (123,'dispatch','manager','991001','{"pin":"secret"}'),(124,'commission_ok','support','991001',null);
`);
test("link plus PIN required, full manager session, logout, lockout and revocation",async()=>{
 assert.equal((await api("director/link",{action:"issue",pin:"5639"})).status,401);
 const g=await grant();assert.equal(g.status,200);
 assert.equal((await login({})).status,401);
 const s=await login(g);
 assert.equal(s.status,200);
 assert.equal((await api("director/ask",{text:"مکاتبات"},g.secret)).status,401);
 assert.equal((await api("director/link",{action:"issue",pin:"5639"},s.token)).status,403);
 assert.equal((await api("decisions",undefined,s.token)).status,200);
 assert.equal((await api("director/logout",{},s.token)).status,200);
 assert.equal((await api("decisions",undefined,s.token)).status,401);
 const s2=await login(g);
 for(let i=0;i<5;i++)assert.equal((await api("director/login",{secret:g.secret,pin:"5678"})).status,401);
 assert.equal((await login(g)).status,429);
 await api("director/link",{action:"revoke",id:g.id},"test-admin");
 assert.equal((await api("decisions",undefined,s2.token)).status,401);
 assert.equal((await login(g)).status,401);
});
test("project status, disjoint request totals, scoped memory, every report schema",async()=>{
 const {token}=await login(await grant());
 const ask=text=>api("director/ask",{text},token);
 const view=await ask("وضعیت درخواست های پروژه هروی");
 assert.equal(view.status,200,JSON.stringify(view));
 assert.deepEqual(view.kpis.map(pair=>pair[1]),[3,2,1,1,1,1]);
 assert.equal((await ask("فقط بازها")).total,2);
 assert.equal((await ask("نمودار دایره ای همین ها")).style,"donut");
 assert.equal((await ask("درخواست ۹۹۱۰۰۱")).total,1);
 assert.equal((await ask("پروژه ناشناس")).total,0);
 const log=await ask("فعالیت مدیر پشتیبانی");assert.equal(log.total,1);
 assert.doesNotMatch(JSON.stringify(log),/secret/);
 const other=await login(await grant());
 assert.deepEqual((await api("director/session",{},other.token)).history,[]);
 for(const name of ["مقایسه پروژه ها","عملکرد کارشناسان","اقلام","رویدادها","استعلام قیمت","پاسخ تامین کنندگان","تصمیم های مدیریتی","هشدارها","نتایج کمیسیون","مناقصات","پیش فاکتورها","مکاتبات","روند درخواست ها","سوابق ارجاع","جدول های کمیسیون"]){
   const r=await api("director/ask",{text:name},other.token);assert.equal(r.status,200,name+JSON.stringify(r));assert.ok(r.columns.length);
 }
 assert.equal((await api("director/forget",{},token)).status,200);
 assert.deepEqual((await api("director/session",{},token)).history,[]);
});
test("live refresh keeps scope, rejects stale results, remembers across sessions and supports manual confirmation",async()=>{
 const g=await grant(),{token}=await login(g);
 const ask=body=>api("director/ask",body,token);
 const one=await ask({text:"وضعیت درخواست‌های پروژه هروی"});
 assert.equal(one.total,3);
 const second=await login(g);
 const part=await api("director/ask",{text:"فقط اونایی که تو کمیسیونن"},second.token);
 assert.equal(part.total,1);
 assert.equal(part.rows[0][0],"991001");
 assert.equal((await ask({refresh:true,version:one.version})).status,409);
 db.raw.exec("UPDATE assignments SET commission_at=300 WHERE id=3");
 assert.equal((await ask({refresh:true,version:part.version})).total,2);
 assert.equal((await ask({text:"این درخواست را تایید کن"})).panel,"log");
 assert.equal((await ask({text:"چی پرسیدم"})).history,true);
 assert.equal((await api("director/session",{},token)).history.length,2);
 assert.equal((await ask({text:"فعالیت پشتیبان"})).rows[0][1],"پشتیبانی");
 assert.equal((await ask({text:"فعالیت مدیر پشتیبانی"})).rows[0][1],"مدیر تدارکات");
 assert.equal((await ask({text:"اقلام درخواست ۹۹۱۰۰۱",detail:"991001"})).total,2);
 db.raw.exec("UPDATE director_links SET expires=1 WHERE id="+Number(g.id));
 assert.equal((await login(g)).status,401);
 assert.equal((await api("decisions",undefined,token)).status,401);
});
test("each director shortcut selects its intended report and plural supplier forms never fall back to all requests",async()=>{
 const {token}=await login(await grant());
 const cases=[
  ["وضعیت درخواست‌ها","requests"],["مقایسه پروژه‌ها","projects"],["عملکرد کارشناسان","experts"],["درخواست‌های عقب‌افتاده","requests"],
  ["تصمیم‌های مدیریتی","decisions"],["نتایج کمیسیون","results"],["فعالیت مدیر پشتیبانی","activity"],["فعالیت پشتیبان","activity"],
  ["رویدادها","activity"],["استعلام قیمت","quotes"],["پاسخ تأمین‌کنندگان","suppliers"],["مکاتبات","messages"],["هشدارها","alerts"],
  ["پیش‌فاکتورها","files"],["مناقصات","tenders"],["روند درخواست‌ها","trend"],["فروشندگان","suppliers"],["تامین کنندگان","suppliers"],
  ["سوابق ارجاع","assignments"],["جدول‌های کمیسیون","commission"]
 ];
 for(const [text,view] of cases){
  const r=await api("director/ask",{text},token);
  assert.equal(r.view,view,text);
 }
});
async function executive(){
 const g=await grant();
 db.raw.prepare("INSERT INTO executive_owners(owner,created) SELECT id,created FROM director_links WHERE id=?").run(g.id);
 return {...await login(g),g};
}
test("CEO is a separate principal, with no delegation to a procurement session",async()=>{
 const m=await login(await grant()),{g,token,executive:isCEO}=await executive();
 const support=async token=>(await route(new Request("https://local.test/tamin-poshtibani/api/support/experts",{headers:{"X-Support-Token":token}}),env,{})).status;
 assert.equal(isCEO,true);
 assert.equal((await api("director/pulse",{},token)).status,200);
 assert.equal((await api("director/pulse",{},m.token)).status,403);
 assert.equal((await api("director/ask",{text:"امور حقوقی",view:"law"},m.token)).status,403);
 assert.equal((await api("director/ask",{text:"امور حقوقی"},m.token)).status,403);
 assert.equal(await support(m.token),403);
 assert.equal(await support(token),200);
 assert.equal((await api("director/link",{action:"revoke",id:g.id},"test-admin")).status,403);
 assert.equal((await api("director/link",{action:"list"},"test-admin")).links.some(x=>x.id===g.id),false);
 assert.equal((await api("director/extend",{},token)).status,200);
 assert.equal((await api("director/extend",{},m.token)).status,403);
 env.MANAGER_CODE="updated";
 try{
  assert.equal((await api("decisions",undefined,token)).status,200);
  assert.equal((await api("decisions",undefined,m.token)).status,401);
  assert.equal((await login(g)).executive,true);
 }finally{env.MANAGER_CODE="test-admin";}
 await api("director/logout",{},token);
 assert.equal(await support(token),401);
});
test("executive catalog compiles every available projection, without credential columns",async()=>{
 const {ensureLegalSchema}=await import("../../../worker/legal.js");
 await ensureLegalSchema(env);
 const {catalog}=await executive();
 assert.ok(catalog.length>30);
 let token;
 for(const [i,{view,title}] of catalog.entries()){
  if(i%15===0)token=(await executive()).token;
  const r=await api("director/ask",{text:title,view},token);
  assert.equal(r.status,200,view+" "+JSON.stringify(r));
  assert.equal(r.view,view);
  assert.ok(!r.unavailable,view);
  assert.doesNotMatch(JSON.stringify(r),/password_hash|secret|pin_hash|pass_hash|token_hash/);
 }
});
test("executive financial totals, server search, pagination and legal summaries",async()=>{
 const {token}=await executive();
 const run=body=>api("director/ask",body,token);
 const insert=db.raw.prepare("INSERT INTO purchases(head,item_code,h,title,supplier,amount,amount_adj,qty,order_date) VALUES ('الف','1',?,?,'ب',100,125,1,'1404/09/10')");
 for(let i=0;i<62;i++)insert.run(String(i),i===0?"بتن":"فولاد");
 const r=await run({view:"spend",term:"فولاد"});
 assert.equal(r.total,61);assert.equal(r.rows.length,60);
 assert.deepEqual(r.kpis.map(k=>k[1]),[61,6100,7625]);
 assert.equal((await run({refresh:true,version:r.version,page:1})).rows.length,1);
 assert.equal((await run({view:"spend",term:"' OR 1=1"})).total,0);
 assert.equal((await run({text:"مبلغ خرید از ۱۴۰۴/۱۰/۱۰"})).total,0);
 db.raw.exec("INSERT INTO legal_chats(id,ws,title,created_at,updated_at,memory) VALUES ('abcdefghijk','private','نمونه',1,2,'hidden-test')");
 const legal=await run({text:"امور حقوقی"});
 assert.equal(legal.total,1);
 assert.doesNotMatch(JSON.stringify(legal),/hidden-test|private/);
});
test("spoken counts use current filters, reject ambiguous nouns and do not invent pending or active rows",async()=>{
 const {token}=await executive();
 const ask=text=>api("director/ask",{text,preview:true},token);
 const queries=[
  ["چند تا هشدار دیده‌نشده داریم.","alerts",0],
  ["چند تا تصمیم در انتظار تایید داریم.","decisions",0],
  ["چند تا مناقصه‌ی جاری داریم؟","tenders",0],
  ["چند تا درخواست از مهلتشون گذشته.","requests",1],
  ["از درخواست‌های هروی چند تا تو کمیسیون هستن؟","requests",2],
  ["چند درخواست باز داریم؟","requests",2]
 ];
 for(const [q,view,n] of queries){
  const r=await ask(q);
  assert.equal(r.view,view,q);assert.equal(r.total,n,q);assert.equal(r.spokenCount,n,q);
 }
 const unclear=await ask("چند تا مراوده جاری داریم.");
 assert.ok(unclear.clarify);assert.equal(unclear.rows,undefined);
 assert.ok((await ask("چند تا گزینه جاری داریم؟")).clarify);
 assert.equal((await ask("وضعیت درخواست‌های پروژه هروی چطوره؟")).spokenCount,undefined);
 assert.deepEqual((await api("director/session",{},token)).history,[]);
 db.raw.exec("INSERT INTO alarms(at,kind,title) VALUES (10,'test','اول'),(11,'test','دوم')");
 assert.equal((await ask(queries[0][0])).spokenCount,2);
 db.raw.exec("UPDATE alarms SET ack_m=99 WHERE title='اول'");
 assert.equal((await ask(queries[0][0])).spokenCount,1);
});
