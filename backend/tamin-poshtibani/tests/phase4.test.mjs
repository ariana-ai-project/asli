/* ============================================================
   طرح «خرید هوشمند، کارشناس ناظر» — فاز ۴ (مهر ۱۴۰۵): پنل تأمین‌کننده و پیش‌فاکتور تولیدی

   • پیش‌فاکتور از همان فیلدهای تأمین‌کننده ساخته می‌شود: جمع‌ها، ارزش افزودهٔ ۱۰٪، شرایط، Word و HTML
   • «خوانش هوشمند پیش‌فاکتور» خاموش (پیش‌فرض) — روی SQLite واقعی، با تلگرام، انبار، مدل و پیامکِ بدلی:
     🔒/🔓ِ نرمال‌سازی روی خطِ تأمین‌کننده (و همان عکس برای تأمین‌کنندهٔ دوم) ← فرم: مقدار 🔒 کلِ مقدار و 🔓 کمتر، واحد ثابت،
     عنوان و لایهٔ 🔓، لایهٔ کمّی با واحد ← اعتبار پیش‌فاکتور اجباری و تاریخ تحویل از تقویم ← پیش‌نمایش با خانه‌های خالی ←
     ارسال ← «تأیید» همان تأیید نهایی با مقدارهای خودِ تأمین‌کننده و Word تولیدی در پیش‌فاکتورها ← پیش‌فاکتورِ خودِ تأمین‌کننده
     فقط پیوست، پیش‌فاکتورِ کارشناس دست‌نخورده ← کارشناس هوشمند بی خوانش سند ← کلیدِ پنل پشتیبانی
   ============================================================ */
import test from "node:test";
import assert from "node:assert/strict";
import { proformaData, termRows, renderProformaDoc, proformaHtml } from "../../../worker/pfdoc.js";
import { unzip } from "../../../worker/docx.js";
import { commissionSheet } from "../../../worker/sheets.js";
import { inflateRawSync } from "node:zlib";

import { sqliteD1 } from "./run.mjs";
import { ensureSchema, route } from "../../../worker/api.js";
import { aiTick } from "../../../worker/ai-agent.js";
import { newSession, locksOfLine } from "../../../worker/sp-core.js";

const SAMPLE = {
  company: "شرکت تونل سد آریانا", supplier: "آهن الف", request: { id: "2182371", party: "پروژهٔ سد" }, date: "1405/07/14", no: 12,
  lines: [
    { no: 1, title: "میلگرد ۱۲ آجدار", layers: [{ k: "قطر", v: "12 میلی‌متر" }, { k: "رده", v: "A3" }], extras: [{ k: "برند", v: "ذوب آهن" }], qty: 5000, unit: "کیلوگرم", price: 410000, note: "تحویل از انبار" },
    { no: 2, title: "سیم آرماتوربندی", layers: [], extras: [], qty: 100, unit: "کیلوگرم", price: 950000, note: "" },
  ],
  terms: { valid_days: "3", dtime: "10", pay: "نقدی", invoice: "رسمی", vat: "دارد", place: "سایر", place_other: "کارگاه گتوند" },
  comment: "حمل با خریدار",
};

/** متنِ word/document.xml یک فایل Word */
async function docXml(bytes) {
  const files = await unzip(new Uint8Array(bytes));
  const e = files.find((x) => x.name === "word/document.xml");
  return new TextDecoder().decode(e.method === 8 ? inflateRawSync(e.raw) : e.raw);
}

test("پیش‌فاکتور تولیدی: جمع‌ها، ارزش افزوده و شرایط", () => {
  const d = proformaData(SAMPLE);
  assert.equal(d.lines[0].total, 2050000000);
  assert.equal(d.sum, 2050000000 + 95000000);
  assert.equal(d.vat, Math.round(d.sum * 0.1), "ارزش افزوده ۱۰٪، همان فرم کمیسیون");
  assert.equal(d.grand, d.sum + d.vat);
  assert.equal(d.lines[0].desc, "قطر: 12 میلی‌متر · رده: A3 · برند: ذوب آهن");
  assert.deepEqual(termRows(SAMPLE.terms).map(([k, v]) => `${k}=${v}`), ["اعتبار پیش‌فاکتور=3 روز", "زمان تحویل=10 روز پس از سفارش", "شرایط تسویه=نقدی",
    "نوع فاکتور=رسمی", "ارزش افزوده=دارد", "محل تحویل=کارگاه گتوند"]);
  assert.equal(termRows({ dtime: "1405/07/20" })[0][1], "تا تاریخ 1405/07/20");
  assert.equal(proformaData({ ...SAMPLE, terms: { ...SAMPLE.terms, vat: "ندارد" } }).vat, 0);
});

test("پیش‌فاکتور تولیدی: فایل Word و پیش‌نمایش با خانه‌های لازمِ خالی", async () => {
  const blob = await renderProformaDoc(SAMPLE);
  const doc = await docXml(await blob.arrayBuffer());
  assert.match(doc, /پیش‌فاکتور/);
  assert.match(doc, /آهن الف/);
  assert.match(doc, /۲۱۸۲۳۷۱/, "رقم فارسی، مثل بقیهٔ اسناد Word (docx.js:persianize)");
  assert.match(doc, /۲,۰۵۰,۰۰۰,۰۰۰/, "مبلغ کل ردیف");
  const html = proformaHtml({ ...SAMPLE, terms: { ...SAMPLE.terms, pay: "" } }, { missing: ["pay", "price:2"] });
  assert.match(html, /pf-miss/);
  assert.match(html, /شرایط تسویه<\/th><td>— لازم است/);
  assert.match(html, /<b>۲,۰۵۰,۰۰۰,۰۰۰<\/b>/, "قیمت‌ها درشت و با رقم فارسی");
});

test("مالیات اقلام مختلط مستقل از ترتیب، برای قیمت نقد، اعتبار و فرمول اکسل", () => {
  const rows = ["دارد", "ندارد"].map((vat, i) => ({
    item_id: i + 1, supplier_name: "الف", qty: 2, price: 50000, prices: { c1: 60000 }, vat, saved: 1, final: 1,
  }));
  for (const quotes of [rows, rows.slice().reverse()]) {
    const d = proformaData({ lines: quotes, terms: { vat: quotes[0].vat } });
    assert.deepEqual([d.sum, d.vat, d.grand], [200000, 10000, 210000]);
    assert.deepEqual(d.credit[0], { m: 1, sum: 240000, vat: 12000, grand: 252000 });
    const sheet = commissionSheet({ items: [{ id: 1 }, { id: 2 }], quotes });
    const tax = [...sheet.cells.values()].find((c) => c.f?.includes("SUMIF("));
    assert.equal(tax.v, 10000);
    assert.match(tax.f, /ارزش افزوده دارد\*/);
  }
  const rounded = proformaData({ lines: [5, 5].map((price) => ({ price, qty: 1, vat: "دارد" })) });
  assert.equal(rounded.vat, 1);
});

/* ---------- مسیرِ خاموشِ «خوانش هوشمند» روی SQLite واقعی ---------- */
const DB = await sqliteD1();
const SKIP = DB ? false : "node:sqlite در دسترس نیست (Node ≥ 22.5 لازم است)";
const env = {
  DB, TG_BOT_TOKEN: "tok", TG_SP_BOT_TOKEN: "sptok", TG_WEBHOOK_SECRET: "sec", TG_API_BASE: "https://tg.test/bot", TG_FILE_API_BASE: "https://tgfile.test/bot",
  SUPABASE_URL: "https://sb.test", SUPABASE_SERVICE_KEY: "svc", ANTHROPIC_API_KEY: "k", ANTHROPIC_API_BASE: "https://ai.test", SITE_ORIGIN: "https://site.test",
  TEXTBEE_API_KEY: "tbk", TEXTBEE_API_BASE: "https://sms.test",
};
const EX = { "X-Expert-Code": "9001" }, EXAI = { "X-Expert-Code": "7001" };
const norm = (head, layers, locks) => JSON.stringify({ v: 2, head, layers, locks, source: "catalog" });

if (DB) {
  await ensureSchema(env);
  /* بی ردیفِ aiSwitches: «خوانش هوشمند پیش‌فاکتور» خاموش — پیش‌فرضِ فاز ۴ */
  const t = Date.now();
  DB.raw.exec("DELETE FROM experts");
  DB.raw.prepare("INSERT INTO experts (id,name,label,code,active,speed,telegram_chat,created_at) VALUES (1,'کارشناس یک','آقای یک','9001',1,1,NULL,?), (2,'test','test','7001',1,1,'701',?)")
    .run(t, t);
  DB.raw.prepare("INSERT INTO requests (id,date,party) VALUES ('R-4','1405/07/14','پروژهٔ فاز ۴'), ('R-AI','1405/07/14','پروژهٔ هوشمند')").run();
  DB.raw.prepare("INSERT INTO ai_agents (expert_id,mode,on_at,updated_at) VALUES (2,'on',?,?)").run(t - 1000, t);
  /* این آزمون رفتارِ «🤖 خودکار» را می‌سنجد؛ پیش‌فرضِ تازهٔ مکاتباتِ کارشناس هوشمند «⏱ با مهلت» است (worker/ai-supervise.js) */
  DB.raw.exec(`UPDATE experts SET sup_json='{"mode":"auto","minutes":10}'`);
  DB.raw.prepare("INSERT INTO assignments (id,request_id,expert_id,days,dispatched_at,deadline_at,created_at) VALUES (1,'R-4',1,5,?,?,?), (2,'R-AI',2,5,?,?,?)")
    .run(t, t + 5 * 86400000, t, t, t + 5 * 86400000, t);
  const ins = DB.raw.prepare("INSERT INTO items (id,request_id,item_key,line_no,title,spec,qty,unit,state,assignment_id,norm_json) VALUES (?,?,?,?,?,?,?,?,'open',?,?)");
  /* عنوان و مقدار 🔓؛ «اندازه» 🔒 و «جنس» 🔓 */
  ins.run(11, "R-4", "a", 1, "پیچ آلن M8 فولادی", null, 100, "عدد", 1, norm("پیچ", { "اندازه": "M8", "جنس": "فولاد" }, { title: false, qty: false, layers: { "اندازه": true, "جنس": false } }));
  /* بی قفلِ صریح: همه 🔒 (تصمیم ۲) */
  ins.run(12, "R-4", "b", 2, "مهره M8", null, 50, "عدد", 1, norm("مهره", { "اندازه": "M8" }, {}));
  /* مقدار 🔓 برای کارشناس هوشمند */
  ins.run(31, "R-AI", "a", 1, "گریس نسوز کیلویی", null, 200, "کیلوگرم", 2, norm("گریس", { "جنس": "نسوز" }, { qty: false }));
  /* جستجوی هوشمندِ اخیرِ همان قلم (بی نتیجه): کارشناس هوشمند دوباره خرجش نمی‌کند */
  DB.raw.prepare("INSERT INTO smart_searches (id,item_id,assignment_id,expert_id,result_json,created_at) VALUES (70,31,2,2,?,?)").run(JSON.stringify({ suppliers: [] }), t);
}

/* ---------- دنیای بیرونِ بدلی ---------- */
const calls = [];
let nextMsg = 5000;
let model = () => { throw new Error("پاسخِ مدل برای این گام تعریف نشده"); };
const R = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith("https://tg.test/bot")) {
    const rest = u.slice("https://tg.test/bot".length);
    const token = rest.split("/")[0], method = rest.split("/").pop();
    const body = typeof init.body === "string" ? JSON.parse(init.body) : {};
    calls.push({ bot: token === "sptok" ? "sp" : "main", method, body });
    if (method === "getMe") return R({ ok: true, result: { id: 77, username: token === "sptok" ? "AriaSupplierBot" : "ArianaSupplyBot" } });
    return R({ ok: true, result: ["sendMessage", "sendDocument"].includes(method) ? { message_id: ++nextMsg } : true });
  }
  if (u.startsWith("https://sb.test/storage/v1/object/sign/")) return R({ signedURL: "/object/sign/proformas/x?token=abc" });
  if (u.startsWith("https://sb.test/storage/v1/object/")) {
    const method = init.method || "GET";
    calls.push({ bot: "store", method, url: u });
    if (method === "GET") return new Response("not found", { status: 404 });
    return R({ Key: "x" });
  }
  if (u.startsWith("https://ai.test/")) { const body = JSON.parse(init.body); calls.push({ bot: "ai", body }); return R(model(body)); }
  if (u.startsWith("https://sms.test/")) { calls.push({ bot: "sms", body: JSON.parse(init.body) }); return R({ data: { success: true, smsBatchId: `b${calls.length}`, recipientCount: 1 } }); }
  throw new Error(`fetch بیرونیِ پیش‌بینی‌نشده: ${u}`);
};
const pend = [];
const ctx = { waitUntil: (p) => pend.push(p) };
async function call(path, { method, body, headers, raw } = {}) {
  const h = { ...(headers || {}) };
  let b;
  if (raw !== undefined) b = raw;
  else if (body !== undefined) { b = JSON.stringify(body); h["Content-Type"] = "application/json"; }
  const res = await route(new Request(`https://site.test/tamin-poshtibani/api${path}`, { method: method || (b !== undefined ? "POST" : "GET"), headers: h, body: b }), env, ctx);
  while (pend.length) await Promise.all(pend.splice(0));
  const type = res.headers.get("content-type") || "";
  const buf = await res.arrayBuffer();
  let data = null;
  if (/json/.test(type)) { try { data = JSON.parse(new TextDecoder().decode(buf)); } catch (_) { data = null; } }
  return { status: res.status, data, type, buf };
}
const since = (n) => calls.slice(n);
let SUP = {};
if (DB) SUP = { "X-Support-Token": (await call("/support/setup", { body: { pass: "9753" } })).data.token };
const usage = { input_tokens: 6000, output_tokens: 700, cache_read_input_tokens: 3000, cache_creation_input_tokens: 0 };
const jsonOut = (o) => ({ model: "claude-opus-5-5", stop_reason: "end_turn", usage, content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify(o) }] });
const lineOf = (th, item) => DB.raw.prepare("SELECT * FROM sp_lines WHERE thread_id=? AND item_id=?").get(th, item);
const lastEvent = (th) => DB.raw.prepare("SELECT body, meta_json FROM sp_msgs WHERE thread_id=? AND kind='event' ORDER BY id DESC LIMIT 1").get(th);
const S = {};

test("قفل‌ها: 🔒/🔓ِ نرمال‌سازی روی خطِ تأمین‌کننده؛ تأمین‌کنندهٔ دوم عینِ همان را می‌گیرد", { skip: SKIP }, async () => {
  const r = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [11, 12], supplier_name: "آهن‌آلات الف", phone: "09121110001", label: "فروش", text: "سلام" } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  S.th = r.data.thread_id;
  assert.deepEqual(JSON.parse(lineOf(S.th, 11).locks_json), { title: false, qty: false, layers: { "اندازه": true, "جنس": false } });
  assert.deepEqual(JSON.parse(lineOf(S.th, 12).locks_json), { title: true, qty: true, layers: { "اندازه": true } }, "پیش‌فرض همه 🔒");
  /* ساختارِ قلم بعداً عوض شود هم، تأمین‌کنندهٔ دوم عکسِ اولین خط را می‌گیرد (itemLocks) */
  DB.raw.prepare("UPDATE items SET norm_json=? WHERE id=11").run(norm("پیچ", { "اندازه": "M8", "جنس": "فولاد" }, {}));
  const r2 = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [11, 12], supplier_name: "فولاد ب", phone: "09121110002", label: "فروش" } });
  assert.equal(r2.status, 200, JSON.stringify(r2.data));
  S.th2 = r2.data.thread_id;
  assert.deepEqual(JSON.parse(lineOf(S.th2, 11).locks_json), { title: false, qty: false, layers: { "اندازه": true, "جنس": false } });
  S.sess = await newSession(env, r.data.phone.id, "web");
  S.sess2 = await newSession(env, r2.data.phone.id, "web");
  const th = (await call(`/sp/thread/${S.th}`, { headers: { "X-SP-Session": S.sess } })).data;
  const l = th.lines.find((x) => x.item_id === 11);
  assert.deepEqual(l.locks, { title: false, qty: false, unit: true, legacy: false });
  assert.deepEqual(l.layers.map((x) => [x.k, x.lock]), [["اندازه", true], ["جنس", false]]);
  assert.equal(th.pf_read, false, "پیش‌فرضِ فاز ۴: خوانش هوشمند خاموش");
  const me = (await call("/sp/me", { headers: { "X-SP-Session": S.sess } })).data;
  assert.deepEqual([me.term_required, me.pf_read], [["dtime", "pay", "invoice", "vat", "valid_days"], false]);
  /* خطِ پیش از فاز ۴ (بی locks_json): عنوان و لایه‌ها 🔒، مقدار و واحد آزاد — همان رفتارِ پیشین */
  assert.deepEqual(locksOfLine({ layers_json: JSON.stringify([{ k: "اندازه", v: "M8" }]), req_unit: "عدد" }),
    { legacy: true, title: true, qty: false, unit: false, layers: { "اندازه": true } });
});

test("یادآوری استعلام فقط برای کارشناس همان استعلام است و رمز در پاسخ نمی‌آید", { skip: SKIP }, async () => {
  const path = "/sp/x/thread/" + S.th + "/remind";
  assert.equal((await call(path, { headers: EXAI, body: {} })).status, 403);
  assert.equal((await call(path, { headers: EX, body: {} })).status, 429);
  DB.raw.prepare("UPDATE sp_sms SET at=at-61000 WHERE thread_id=? AND kind='rfq'").run(S.th);
  const sent = await call(path, { headers: EX, body: {} });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.deepEqual(Object.keys(sent.data).sort(), ["note", "ok"]);
  const saved = DB.raw.prepare("SELECT body FROM sp_sms WHERE thread_id=? ORDER BY id DESC LIMIT 1").get(S.th);
  assert.match(saved.body, /••••••/);
  assert.equal((await call(path, { headers: EX, body: {} })).status, 429);
});

test("پایان نشست مرورگر رمزهای پیامک شماره را حذف نمی‌کند", { skip: SKIP }, async () => {
  const phone = DB.raw.prepare("SELECT phone_id FROM sp_threads WHERE id=?").get(S.th).phone_id;
  const token = await newSession(env, phone, "web");
  const headers = { "X-SP-Session": token };
  const count = () => DB.raw.prepare("SELECT COUNT(*) AS n FROM sp_passes WHERE phone_id=?").get(phone).n;
  const before = count();
  assert.ok(before > 0);
  assert.equal((await call("/sp/logout", { headers, body: { session_only: true } })).status, 200);
  assert.equal((await call("/sp/me", { headers })).status, 401);
  assert.equal(count(), before);
  assert.equal((await call("/sp/me", { headers: { "X-SP-Session": S.sess } })).status, 200);
});

test("خوانش فایل فقط برای صاحب استعلام است و هر تأمین‌کننده یک بار می‌تواند استفاده کند", { skip: SKIP }, async () => {
  const path = "/sp/thread/" + S.th + "/read-pdf";
  const headers = { "X-SP-Session": S.sess, "Content-Type": "application/pdf" };
  const raw = new TextEncoder().encode("%PDF-1.4\n%%EOF");
  const line = lineOf(S.th, 11);
  const orig = model;
  const v = value => ({value, sure:true});
  const record = {readable:true, currency:"تومان", vat_included:true, vat_rate:10, delivery:v("10"), invoice:v("رسمی"), pay:v("نقدی"), vat:v("دارد"), valid_days:v(7), lines:[
    {key:"L1", found:true, doc_title:"پیچ آلن M8 فولادی", unit_price:v(1375), qty:v(60), unit:v("عدد"), layers:[{name:"اندازه",seen:"M8",sure:true,status:"explicit"},{name:"جنس",seen:"فولاد",sure:true,status:"explicit"}]},
    {key:"L2",found:false}
  ]};
  delete record.invoice;
  const sources = [];
  model = (body) => {
    sources.push(body.messages[0].content[0]);
    return { content: [{ type: "tool_use", name: body.tools[0].name, input: record }] };
  };
  try {
    assert.ok((await call(path, { headers: { ...headers, "X-SP-Session": S.sess2 }, raw })).status >= 400);
    assert.equal((await call(path, { headers, raw: "" })).status, 422);
    const results = await Promise.all([call(path, { headers, raw }), call(path, { headers, raw })]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    const r = results.find(r => r.status === 200);
    assert.deepEqual(sources.map(s => [s.type, s.source.type, s.source.media_type]), [["document", "base64", "application/pdf"]]);
    const [item] = r.data.suggestions;
    assert.equal(r.data.suggestions.length, 1);
    assert.equal(item.line_id, line.id);
    assert.equal(item.fields.find(f => f.key === "price").value, 12500);
    assert.ok(!item.fields.some(f => f.key === "invoice"));
    assert.deepEqual(lineOf(S.th, 11), line);
    record.lines[0].vat = v("ندارد");
    assert.equal((await call("/sp/thread/" + S.th, { headers })).data.draft_read_used, true);
    const second = await call("/sp/thread/" + S.th2 + "/read-pdf", {
      headers: { "X-SP-Session": S.sess2, "Content-Type": "image/png" }, raw: Uint8Array.of(137, 80, 78, 71),
    });
    assert.equal(second.status, 200, JSON.stringify(second.data));
    assert.deepEqual([sources[1].type, sources[1].source.media_type], ["image", "image/png"]);
    assert.equal(second.data.suggestions[0].fields.find(f => f.key === "price").value, 13750);
  } finally { model = orig; }
});

test("فرم تأمین‌کننده: مقدار 🔒 کلِ مقدار و 🔓 کمتر، واحد ثابت، عنوان و لایهٔ 🔓، لایهٔ کمّی با واحد", { skip: SKIP }, async () => {
  const H = { "X-SP-Session": S.sess };
  S.l11 = lineOf(S.th, 11).id; S.l12 = lineOf(S.th, 12).id;
  const put = (id, body) => call(`/sp/line/${id}`, { method: "PUT", headers: H, body });
  /* مقدارِ 🔓: بیشتر از صفر و حداکثر همان مقدارِ درخواست */
  let r = await put(S.l11, { qty: 120 });
  assert.equal(r.status, 422);
  assert.equal(r.data.field, "qty");
  assert.match(r.data.error, /حداکثر ۱۰۰ عدد/);
  assert.equal((await put(S.l11, { qty: 0 })).status, 422);
  assert.equal((await put(S.l11, { qty: "۶۰" })).status, 200, "کمتر از درخواست پذیرفته است");
  /* مقدارِ 🔒: کلِ همان مقدار */
  r = await put(S.l12, { qty: 40 });
  assert.equal(r.status, 422);
  assert.match(r.data.error, /مقدارِ این قلم 🔒 است/);
  assert.equal((await put(S.l12, { qty: 50 })).status, 200);
  /* واحد همان واحدِ درخواست است */
  r = await put(S.l12, { unit: "کیلوگرم" });
  assert.equal(r.status, 422);
  assert.equal(r.data.field, "unit");
  /* عنوان: 🔓 در قلم اول، 🔒 در قلم دوم */
  r = await put(S.l11, { title: "پیچ آلن M8 استیل" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.line.s_title, "پیچ آلن M8 استیل");
  assert.equal(r.data.line.title, "پیچ آلن M8 فولادی", "عنوانِ درخواست سرِ جایش");
  assert.equal((await put(S.l12, { title: "مهرهٔ دیگر" })).status, 422);
  /* لایه‌ها: 🔒 عوض نمی‌شود، 🔓 سرِ جای خودش؛ همان مقدارِ درخواست یعنی بی تغییر */
  r = await put(S.l11, { layers: { "اندازه": "M10" } });
  assert.equal(r.status, 422);
  assert.match(r.data.error, /«اندازه» لایهٔ قفل‌شدهٔ کارشناس/);
  assert.equal((await put(S.l11, { layers: { "رنگ": "مشکی" } })).status, 422, "لایهٔ تازه با «➕ لایهٔ تازه»، نه این‌جا");
  r = await put(S.l11, { layers: { "جنس": "استیل" } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.line.layers.map((x) => [x.k, x.v, x.s || null]), [["اندازه", "M8", null], ["جنس", "فولاد", "استیل"]]);
  assert.equal((await put(S.l11, { layers: { "اندازه": "M8" } })).status, 200, "همان مقدارِ 🔒 بی‌خطر است");
  /* لایهٔ افزوده: نامِ لایه‌های همین بسته نه؛ لایهٔ کمّی عدد است و واحد دارد */
  r = await put(S.l11, { extra: [{ k: "اندازه", v: "M10" }] });
  assert.equal(r.status, 422);
  assert.match(r.data.error, /قفل‌شده/);
  r = await put(S.l11, { extra: [{ k: "جنس", v: "استیل" }] });
  assert.equal(r.status, 422);
  assert.match(r.data.error, /سرِ جای خودش/);
  assert.equal((await put(S.l11, { extra: [{ k: "وزن", v: "زیاد", t: "num", u: "کیلوگرم" }] })).status, 422, "لایهٔ کمّی عدد می‌خواهد");
  r = await put(S.l11, { price: "12,500", note: "تحویل از انبار تهران", extra: [{ k: "برند", v: "البرز" }, { k: "وزن", v: "۵", t: "num", u: "کیلوگرم" }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.line.extra, [{ k: "برند", v: "البرز" }, { k: "وزن", v: "5", t: "num", u: "کیلوگرم" }]);
  assert.equal(r.data.line.total, 60 * 12500);
  assert.equal((await put(S.l12, { price: 3000 })).status, 200);
});

test("شرایط و پیش‌نمایش: اعتبار پیش‌فاکتور اجباری، تاریخ تحویل از تقویم، خانه‌های لازمِ خالی", { skip: SKIP }, async () => {
  const H = { "X-SP-Session": S.sess };
  const terms = (body) => call(`/sp/thread/${S.th}/terms`, { headers: H, body });
  let r = await terms({ valid_days: "۰" });
  assert.equal(r.status, 422);
  assert.match(r.data.error, /دست‌کم ۱/);
  r = await terms({ dtime: "1405/07/31" });
  assert.equal(r.status, 422);
  assert.match(r.data.error, /در تقویم نیست/, "مهر سی روز است");
  r = await terms({ dtime: "۱۴۰۵/۸/۱", pay: "نقدی" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.terms.dtime, "1405/08/01", "تاریخ یکدست با دو رقم");
  /* پیش‌نمایش پیش از کامل شدن: خانه‌های لازمِ خالی قرمز */
  const pv = await call(`/sp/thread/${S.th}/preview`, { headers: H, body: {} });
  assert.equal(pv.status, 200, JSON.stringify(pv.data));
  assert.equal(pv.data.ready, false);
  assert.deepEqual(pv.data.missing, ["invoice", "vat", "valid_days"]);
  assert.match(pv.data.html, /pf-miss/);
  assert.match(pv.data.html, /آهن‌آلات الف/);
  assert.match(pv.data.html, /پیچ آلن M۸ استیل/, "عنوانِ 🔓ِ پیشنهادیِ تأمین‌کننده (رقم فارسی، مثل Word)");
  assert.ok(pv.data.css.length > 100);
  assert.deepEqual(pv.data.line_ids, [S.l11, S.l12], "بی «آمادهٔ ارسال»: همهٔ قلم‌های قابل ویرایش");
  r = await terms({ invoice: "رسمی", vat: "دارد", valid_days: "۷" });
  assert.deepEqual(r.data.missing, []);
  const one = await call(`/sp/thread/${S.th}/preview`, { headers: H, body: { line_ids: [S.l12] } });
  assert.deepEqual([one.data.ready, one.data.line_ids], [true, [S.l12]]);
  assert.doesNotMatch(one.data.html, /pf-miss/);
  /* همان پیش‌نمایش به‌شکل Word، پیش از ارسال */
  const w = await call(`/sp/thread/${S.th}/preview?format=docx`, { headers: H, body: { line_ids: [S.l12] } });
  assert.equal(w.status, 200);
  assert.match(w.type, /wordprocessingml/);
  assert.match(await docXml(w.buf), /مهره/);
});

test("ارسال ← «تأیید» همان تأیید نهایی با مقدارهای خودِ تأمین‌کننده و Word تولیدی در پیش‌فاکتورها", { skip: SKIP }, async () => {
  const H = { "X-SP-Session": S.sess };
  for (const [id, vat] of [[S.l11, "دارد"], [S.l12, "ندارد"]]) {
    assert.equal((await call(`/sp/line/${id}`, { method: "PUT", headers: H, body: { terms: { vat } } })).status, 200);
  }
  assert.equal((await call(`/sp/thread/${S.th}/terms`, { headers: H, body: { vat: "" } })).status, 200);
  const preview = await call(`/sp/thread/${S.th}/preview`, { headers: H, body: {} });
  assert.match(preview.data.html, /۹۷۵,۰۰۰/);
  for (const id of [S.l11, S.l12]) assert.equal((await call(`/sp/line/${id}/ready`, { headers: H, body: { on: true } })).status, 200);
  const sub = await call(`/sp/thread/${S.th}/submit`, { headers: H, body: {} });
  assert.equal(sub.status, 200, JSON.stringify(sub.data));
  assert.equal(sub.data.state, "pending");
  S.b = sub.data.bundle_id;
  const ev = lastEvent(S.th);
  assert.match(ev.body, /^📤 پیشنهادِ ۲ قلم با پیش‌فاکتورِ سامانه برای بررسی فرستاده شد:/);
  assert.equal(JSON.parse(ev.meta_json).gen, true, "کارتِ پیام دکمهٔ «👁 پیش‌فاکتور» می‌گیرد");
  /* پیش‌فاکتورِ همین بسته: HTML برای دیدن و چاپ به PDF، و Word — هر دو طرف */
  const html = await call(`/sp/bundle/${S.b}/proforma`, { headers: H });
  assert.equal(html.status, 200);
  assert.match(html.data.html, /۷۵۰,۰۰۰/, "۶۰ × ۱۲٬۵۰۰");
  assert.match(html.data.name, /آهن‌آلات الف — درخواست R-4/);
  const doc = await call(`/sp/bundle/${S.b}/proforma?format=docx`, { headers: EX });
  assert.equal(doc.status, 200);
  assert.match(doc.type, /wordprocessingml/);
  assert.match(await docXml(doc.buf), /آهن‌آلات الف/);
  for (const output of [html.data.html, await docXml(doc.buf)]) {
    for (const amount of ["۹۰۰,۰۰۰", "۷۵,۰۰۰", "۹۷۵,۰۰۰"]) assert.ok(output.includes(amount));
  }
  /* کارشناس: «آماده برای تأیید نهایی» از خودِ مقدارها، بی جدول تطابق */
  const xb = (await call(`/sp/thread/${S.th}`, { headers: EX })).data;
  assert.equal(xb.pf_read, false);
  const b = xb.bundles.find((x) => x.id === S.b);
  assert.deepEqual(b.totals, { sum: 900000, vat: 75000, grand: 975000 });
  assert.deepEqual([b.state, b.ready, b.problems, b.gen], ["pending", true, [], true]);
  const n = calls.length;
  const fin = await call(`/sp/x/bundle/${S.b}/decide`, { headers: EX, body: { action: "approve" } });
  assert.equal(fin.status, 200, JSON.stringify(fin.data));
  assert.equal(fin.data.state, "final", "مرحلهٔ «تأیید و درخواست پیش‌فاکتور» نیست (تصمیم ۱۳)");
  assert.equal(fin.data.quote_ids.length, 2);
  assert.equal(fin.data.gen, true, "صفحهٔ مکاتبات می‌داند Word تولیدی نشست");
  const q = (item) => DB.raw.prepare("SELECT * FROM quotes WHERE assignment_id=1 AND item_id=? AND supplier_name='آهن‌آلات الف'").get(item);
  const q11 = q(11), q12 = q(12);
  assert.equal(q12.vat, "ندارد");
  assert.deepEqual([q11.qty, q11.unit, q11.price, q11.dtime, q11.pay, q11.invoice, q11.vat, q11.valid_days, q11.saved, q11.final, q11.origin],
    [60, "عدد", 12500, "1405/08/01", "نقدی", "رسمی", "دارد", "7", 1, 1, "supplier"]);
  assert.equal(q11.spec, "نوع قلم: پیچ، عنوان پیشنهادی: پیچ آلن M8 استیل، اندازه: M8، جنس: استیل، برند: البرز، وزن: 5 کیلوگرم، توضیح تأمین‌کننده: تحویل از انبار تهران",
    "عنوان و لایهٔ 🔓 با مقدارِ تأمین‌کننده، لایه‌های افزوده با واحد و توضیحِ زیرِ قلم");
  assert.deepEqual([q12.qty, q12.price, q12.spec], [50, 3000, "نوع قلم: مهره، اندازه: M8"]);
  const p = DB.raw.prepare("SELECT * FROM proformas WHERE assignment_id=1 AND supplier_name='آهن‌آلات الف'").get();
  assert.equal(p.source, "generated");
  assert.equal(p.filename, "پیش‌فاکتور آهن‌آلات الف — درخواست R-4.docx");
  assert.match(p.storage_key, new RegExp(`sp-gen-${S.b}`));
  assert.deepEqual(JSON.parse(p.item_ids), [11, 12]);
  assert.ok(since(n).some((c) => c.bot === "store" && c.method === "POST" && c.url.includes(`sp-gen-${S.b}`)), "Word در انبار");
  assert.match(lastEvent(S.th).body, /^🏁 تأیید نهایی شد — ممنون از همکاری‌تان؛ پیشنهادتان ثبت شد/);
  const sup = (await call(`/sp/thread/${S.th}`, { headers: H })).data;
  assert.deepEqual(sup.lines.map((l) => l.state), ["final", "final"]);
});

test("افزودن قلم و استعلام مجدد انتخابی با حفظ قیمت، سند و پاسخ‌های قبلی", { skip: SKIP }, async () => {
  const invite = (body, headers = EX) => call("/sp/x/send", { headers, body: { assignment_id: 1, ...body } });
  const supplier_name = "فروشگاه آزمایش دور دوم";
  const first = (await invite({ supplier_name, phone: "09121110888", label: "فروش", item_ids: [11] })).data;
  const tid = first.thread_id, H = { "X-SP-Session": await newSession(env, first.phone.id, "web") };
  const full = async (headers = EX) => (await call(`/sp/thread/${tid}`, { headers })).data;
  const extend = { follow_thread: tid, thread_rev: (await full()).thread.rev, item_ids: [12] };
  assert.equal((await invite(extend, EXAI)).status, 403);
  assert.equal((await invite({ ...extend, item_ids: [31] })).status, 409);
  const added = await invite(extend);
  assert.equal(added.status, 200, JSON.stringify(added.data));
  assert.equal(added.data.phone.id, first.phone.id);
  assert.equal(added.data.added, 1);
  assert.equal((await invite(extend)).status, 409);
  const ls = (await full(H)).lines;
  assert.equal(ls.length, 2);
  const terms = { dtime: "10", pay: "نقدی", invoice: "رسمی", vat: "دارد", valid_days: 5 };
  const fill = async (id, price) => {
    assert.equal((await call(`/sp/line/${id}`, { method: "PUT", headers: H, body: { price, terms } })).status, 200);
    assert.equal((await call(`/sp/line/${id}/ready`, { headers: H, body: { on: true } })).status, 200);
  };
  const finalize = async bid => {
    const r = await call(`/sp/x/bundle/${bid}/decide`, { headers: EX, body: { action: "final" } });
    assert.equal(r.data.state, "final", JSON.stringify(r.data));
  };
  await fill(ls[0].id, 11000);
  await fill(ls[1].id, 2500);
  const ids = ls.map(l => l.id);
  const sub = await call(`/sp/thread/${tid}/submit-pf?ids=${ids.join(",")}&filename=old.pdf`, { headers: { ...H, "Content-Type": "application/pdf" }, raw: "PDF" });
  const bid = sub.data.bundle_id;
  const repeat = async () => invite({ follow_thread: tid, thread_rev: (await full()).thread.rev, item_ids: [11], renew_ids: [ids[0]] });
  assert.equal((await repeat()).status, 409);
  await finalize(bid);
  const quote = () => DB.raw.prepare("SELECT id,price FROM quotes WHERE supplier_name=? AND item_id=11").all(supplier_name);
  const original = quote();
  assert.equal(original[0].price, 11000);
  const oldDoc = async () => (await call(`/sp/bundle/${bid}/proforma`, { headers: EX })).data.html;
  const before = await oldDoc();
  assert.ok(before);
  const quotePath = `/sp/x/quote/${original[0].id}`;
  assert.equal((await call(quotePath, { headers: EXAI })).status, 409);
  assert.equal((await call(quotePath, { headers: EX })).data.id, ids[0]);
  const r = await repeat();
  assert.equal((await call(quotePath, { headers: EX })).status, 409);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.renewed, 1);
  assert.equal((await repeat()).status, 409);
  const d = await full(H);
  const active = d.lines.find(l => l.item_id === 11);
  assert.notEqual(active.id, ids[0]);
  assert.deepEqual([active.state, active.price, active.bundle_id], ["new", null, null]);
  assert.equal(d.lines.find(l => l.id === ids[1]).state, "final");
  assert.equal(d.bundles[0].pf.name, "old.pdf");
  assert.equal(d.archived[0].price, 11000);
  const also = await invite({ follow_thread: tid, thread_rev: d.thread.rev, item_ids: [12], renew_ids: [ids[1]] });
  assert.equal(also.status, 200);
  assert.equal((await full()).lines.filter(l => l.state === "new").length, 2);
  assert.equal(d.bundles[0].totals.sum, 1225000);
  await fill(active.id, 13000);
  const send = () => call(`/sp/thread/${tid}/submit`, { headers: H, body: { line_ids: [active.id] } });
  const results = await Promise.all([send(), send()]);
  const second = results.find(r => r.status === 200);
  assert.equal(results.filter(r => r.status === 200).length, 1);
  assert.ok(results.some(r => [409,422].includes(r.status)));
  assert.equal((await full()).bundles.length, 2);
  assert.equal(JSON.parse(lastEvent(tid).meta_json).bundle, second.data.bundle_id);
  assert.deepEqual(quote(), original);
  await finalize(second.data.bundle_id);
  assert.deepEqual(quote().map(q => [q.id,q.price]), [[original[0].id,13000]]);
  assert.equal(await oldDoc(), before);
  const combined = DB.raw.prepare("SELECT item_ids FROM proformas WHERE assignment_id=1 AND supplier_name=?").get(supplier_name);
  assert.deepEqual(JSON.parse(combined.item_ids), [11,12]);
});

test("پیش‌فاکتورِ خودِ تأمین‌کننده فقط پیوست است، پیش‌فاکتورِ کارشناس دست نمی‌خورد و خوانش هوشمند خاموش است", { skip: SKIP }, async () => {
  const H = { "X-SP-Session": S.sess2 };
  const l11 = lineOf(S.th2, 11).id, l12 = lineOf(S.th2, 12).id;
  await call(`/sp/thread/${S.th2}/terms`, { headers: H, body: { dtime: "10", pay: "نقدی", invoice: "رسمی", vat: "دارد", valid_days: 5 } });
  await call(`/sp/line/${l11}`, { method: "PUT", headers: H, body: { price: 11000 } });
  await call(`/sp/line/${l12}`, { method: "PUT", headers: H, body: { price: 2800 } });
  for (const id of [l11, l12]) assert.equal((await call(`/sp/line/${id}/ready`, { headers: H, body: { on: true } })).status, 200);
  /* ارسال همراه با پیش‌فاکتورِ خودش: بسته «در انتظار بررسی» می‌ماند، نه «پیش‌فاکتور رسید» */
  const sub = await call(`/sp/thread/${S.th2}/submit-pf?ids=${l11}&filename=own.pdf`, { headers: { ...H, "Content-Type": "application/pdf" }, raw: "PDF" });
  assert.equal(sub.status, 200, JSON.stringify(sub.data));
  assert.equal(sub.data.state, "pending");
  const b1 = sub.data.bundle_id;
  assert.equal(lineOf(S.th2, 11).state, "submitted");
  assert.match(lastEvent(S.th2).body, /\(پیوست: پیش‌فاکتورِ خودِ تأمین‌کننده «own\.pdf»\)/);
  /* پیوستِ تازه روی بستهٔ باز: فقط پیوست عوض می‌شود */
  const att = await call(`/sp/bundle/${b1}/proforma?filename=own2.pdf`, { headers: { ...H, "Content-Type": "application/pdf" }, raw: "PDF2" });
  assert.equal(att.status, 200, JSON.stringify(att.data));
  assert.deepEqual(Object.values(DB.raw.prepare("SELECT state, pf_name FROM sp_bundles WHERE id=?").get(b1)), ["pending", "own2.pdf"]);
  assert.match(lastEvent(S.th2).body, /^📎 پیش‌فاکتورِ خودِ تأمین‌کننده «own2\.pdf» عوض شد/);
  const ai = await call(`/sp/x/bundle/${b1}/ai`, { headers: EX, body: { confirm: true } });
  assert.equal(ai.status, 409);
  assert.match(ai.data.error, /خاموش است/);
  /* برگشت با توضیح ← دوباره آماده ← ارسالِ هر دو قلم */
  const ret = await call(`/sp/x/bundle/${b1}/decide`, { headers: EX, body: { action: "return", comment: "قیمت را با حمل بنویسید." } });
  assert.equal(ret.data.state, "returned");
  assert.equal((await call(`/sp/line/${l11}/ready`, { headers: H, body: { on: true } })).status, 200);
  const sub2 = await call(`/sp/thread/${S.th2}/submit`, { headers: H, body: {} });
  const b2 = sub2.data.bundle_id;
  assert.equal((await call(`/sp/bundle/${b2}/proforma?filename=own3.pdf`, { headers: { ...H, "Content-Type": "application/pdf" }, raw: "PDF3" })).status, 200);
  /* پیش‌فاکتوری که کارشناس خودش برای همین تأمین‌کننده بارگذاری کرده (تب استعلامات) */
  DB.raw.prepare("INSERT INTO proformas (assignment_id,supplier_name,filename,storage_key,mime,source,uploaded_at) VALUES (1,'فولاد ب','expert.pdf','1/expert.pdf','application/pdf','panel',?)").run(Date.now());
  const n = calls.length;
  const fin = await call(`/sp/x/bundle/${b2}/decide`, { headers: EX, body: { action: "final" } });
  assert.equal(fin.status, 200, JSON.stringify(fin.data));
  assert.equal(fin.data.gen, false);
  const p = DB.raw.prepare("SELECT * FROM proformas WHERE assignment_id=1 AND supplier_name='فولاد ب'").get();
  assert.deepEqual([p.source, p.filename, p.storage_key], ["panel", "expert.pdf", "1/expert.pdf"], "نه Word تولیدی جایش می‌نشیند، نه پیوستِ تأمین‌کننده");
  assert.ok(!since(n).some((c) => c.bot === "store" && c.method === "POST"), "Word تازه ساخته نشد");
  assert.deepEqual([...new Set(DB.raw.prepare("SELECT final FROM quotes WHERE assignment_id=1 AND supplier_name='فولاد ب'").all().map((x) => x.final))], [1]);
});

test("کارشناس هوشمند بی خوانش پیش‌فاکتور: دعوتِ تازه، و بستهٔ ارسالی همان لحظه تأیید نهایی با پیش‌فاکتورِ تولیدی — بی مدل (فاز ۴ب گام ۳)", { skip: SKIP }, async () => {
  const ho = await call("/assignments/2/handoff", { headers: EXAI, body: {} });
  assert.equal(ho.status, 200, JSON.stringify(ho.data));
  const run = DB.raw.prepare("SELECT id FROM ai_runs WHERE assignment_id=2").get().id;
  const state = () => DB.raw.prepare("SELECT state FROM ai_runs WHERE id=?").get(run).state;
  for (let i = 0; i < 6 && state() !== "work"; i++) await aiTick(env);
  assert.equal(state(), "work");
  const add = await call(`/support/ai/2/runs/${run}/supplier`, { headers: SUP, body: { supplier_name: "روانکار ج", phone: "09121110003", label: "شمارهٔ من" } });
  assert.equal(add.status, 200, JSON.stringify(add.data));
  let n = calls.length;
  const r = await aiTick(env);
  assert.equal(r.step, "invite", JSON.stringify(r));
  const sms = since(n).find((c) => c.bot === "sms");
  assert.ok(sms, "پیامکِ دعوت");
  const thId = DB.raw.prepare("SELECT thread_id FROM ai_threads WHERE run_id=?").get(run).thread_id;
  assert.match(DB.raw.prepare("SELECT body FROM sp_msgs WHERE thread_id=? ORDER BY id LIMIT 1").get(thId).body, /پیش‌نمایش پیش‌فاکتور رو ببینید و «ارسال» رو بزنید/, "دعوتِ فاز ۴");
  const login = await call("/sp/login", { body: { k: /#k=([0-9a-f]{12})/.exec(sms.body.message)[1], password: /رمز ورود: (\d{6})/.exec(sms.body.message)[1] } });
  const H = { "X-SP-Session": login.data.session };
  const line = (await call(`/sp/thread/${thId}`, { headers: H })).data.lines[0];
  await call(`/sp/thread/${thId}/terms`, { headers: H, body: { dtime: "1405/08/20", pay: "نقدی", invoice: "رسمی", vat: "دارد", valid_days: 7 } });
  const saved = await call(`/sp/line/${line.id}`, { method: "PUT", headers: H, body: { qty: 150, price: 1250000, note: "بقیه تا دو هفته بعد" } });
  assert.equal(saved.status, 200, "مقدارِ 🔓: کمتر از درخواست");
  await call(`/sp/line/${line.id}/ready`, { headers: H, body: { on: true } });
  /* گامِ فوریِ بعد از ارسال فقط گفت‌وگوست (گام ۳): مدل کاری روی بسته می‌نویسد ولی اجرا نمی‌شود */
  let seen = null;
  model = (b) => {
    seen = b;
    return jsonOut({ reply: "ممنون از پیشنهادتون 🌷 اگه با تسویهٔ نقدی تخفیفی ممکنه، خبرم کنید.", actions: [{ type: "reject", bundle_id: 1, comment: "", rows: [] }], thread_status: "active",
      memo: "یک بار تخفیف خواستم.", note: "کامل و منطبق؛ مقدارِ کمتر پذیرفتنی است.", ask_expert: "" });
  };
  n = calls.length;
  const sub = await call(`/sp/thread/${thId}/submit`, { headers: H, body: {} });
  assert.equal(sub.status, 200, JSON.stringify(sub.data));
  assert.equal(sub.data.state, "final", "در کارِ کارشناس هوشمند بستهٔ ارسالی همان لحظه تأیید نهایی می‌شود");
  assert.equal(DB.raw.prepare("SELECT state FROM sp_bundles WHERE id=?").get(sub.data.bundle_id).state, "final");
  assert.ok(seen, "گامِ فوری فقط برای گفت‌وگو مدل را صدا زد");
  assert.match(seen.system[0].text, /تصمیم دربارهٔ بسته‌ها با تو نیست/, "پرامپتِ «فقط گفت‌وگو»");
  assert.match(seen.system[0].text, /اصلاحِ پیشنهاد/);
  assert.doesNotMatch(seen.system[0].text, /• comment در return/);
  const ctxText = seen.messages[0].content[0].text;
  assert.match(ctxText, /عنوان: 🔒/);
  assert.match(ctxText, /لایه‌ها: 🔒 جنس = نسوز/);
  assert.match(ctxText, /\(مقدار 🔓: کمتر هم پذیرفتنی است\)/);
  assert.match(ctxText, /توضیحِ تأمین‌کننده زیرِ همین قلم: بقیه تا دو هفته بعد/);
  assert.match(ctxText, /کارهای ممکن: هیچ — تصمیمِ بسته با سامانه است/);
  assert.match(ctxText, /جوابِ این دور را بنویس\./);
  assert.ok(DB.raw.prepare("SELECT 1 AS x FROM sp_msgs WHERE thread_id=? AND who='e' AND body LIKE '%با تسویهٔ نقدی تخفیفی%'").get(thId), "پاسخِ گفت‌وگو رفت");
  assert.ok(DB.raw.prepare("SELECT 1 AS x FROM ai_log WHERE run_id=? AND kind='decide'").get(run), "تصمیمِ سامانه در رخدادهای کار");
  assert.equal(DB.raw.prepare("SELECT state FROM sp_bundles WHERE id=?").get(sub.data.bundle_id).state, "final", "کارِ مدل روی بسته اجرا نشد");
  const q = DB.raw.prepare("SELECT * FROM quotes WHERE assignment_id=2 AND supplier_name='روانکار ج'").get();
  assert.deepEqual([q.qty, q.price, q.saved, q.final], [150, 1250000, 1, 1]);
  assert.match(q.spec, /توضیح تأمین‌کننده: بقیه تا دو هفته بعد/);
  assert.equal(DB.raw.prepare("SELECT source FROM proformas WHERE assignment_id=2 AND supplier_name='روانکار ج'").get().source, "generated");
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM ai_calls WHERE purpose='proforma'").get().n, 0, "هیچ سندی خوانده نشد");
  assert.equal(DB.raw.prepare("SELECT state FROM ai_threads WHERE thread_id=?").get(thId).state, "final");
  assert.match(DB.raw.prepare("SELECT body FROM sp_msgs WHERE thread_id=? AND kind='event' AND who='e' ORDER BY id DESC LIMIT 1").get(thId).body, /^🏁 تأیید نهایی شد — ممنون از همکاری‌تان/);
});

test("قلم بی‌پاسخ، حفظ قیمت، پیش‌نویس ناقص و اعلام عدم تأمین بدون پیش‌فاکتور", { skip: SKIP }, async () => {
  const invite = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [11, 12], supplier_name: "تأمین آزمایشی", phone: "09121110017", label: "فروش" } });
  const th = invite.data.thread_id, headers = { "X-SP-Session": await newSession(env, invite.data.phone.id, "web") };
  const a = lineOf(th, 11).id, b = lineOf(th, 12).id;
  const state = (id, available) => call("/sp/line/" + id + "/availability", { headers, body: { available } });
  const put = body => call("/sp/line/" + a, { headers, method: "PUT", body });
  const submit = line_ids => call("/sp/thread/" + th + "/submit", { headers, body: { line_ids } });
  await state(a, true);
  await put({ price: 1200 });
  const reviewed_at = lineOf(th, 11).updated_at;
  await state(b, false);
  assert.equal((await submit([b])).status, 422);
  await state(a, null);
  assert.equal(lineOf(th, 11).state, "new");
  assert.equal((await put({ reviewed_at, price: 1300 })).status, 409);
  assert.equal((await submit([])).status, 422);
  assert.equal((await submit([a, b])).status, 422);
  await state(a, true);
  assert.equal(lineOf(th, 11).price, 1200);
  await state(a, false);
  assert.equal((await call("/sp/thread/" + th + "/preview", { headers, body: { line_ids: [a, b] } })).status, 422);
  const r = await submit([a, b]);
  assert.equal(r.status, 200);
  const event = JSON.parse(lastEvent(th).meta_json);
  assert.equal(event.declined, true);
  assert.equal(event.items[0].price, null);
  const fin = await call("/sp/x/bundle/" + r.data.bundle_id + "/decide", { headers: EX, body: { action: "approve" } });
  assert.equal(fin.status, 200);
  assert.equal(fin.data.gen, false);
  assert.equal(fin.data.state, "final");
});

test("کلیدِ «خوانش هوشمند پیش‌فاکتور» در پنل پشتیبانی: پیش‌فرض خاموش، روشن و خاموش با رخداد", { skip: SKIP }, async () => {
  assert.equal((await call("/support/ai/switches")).status, 401, "فقط پشتیبانی");
  const g = await call("/support/ai/switches", { headers: SUP });
  assert.equal(g.status, 200, JSON.stringify(g.data));
  assert.equal(g.data.pfRead, false);
  assert.match(g.data.fa.pfRead, /خوانش هوشمند پیش‌فاکتور/);
  const on = await call("/support/ai/switches", { method: "PUT", headers: SUP, body: { pfRead: true } });
  assert.equal(on.data.pfRead, true);
  assert.equal((await call("/support/ai/switches", { headers: SUP })).data.pfRead, true);
  assert.equal((await call("/sp/me", { headers: { "X-SP-Session": S.sess } })).data.pf_read, true, "صفحه‌ها همان لحظه می‌فهمند");
  assert.ok(DB.raw.prepare("SELECT 1 AS x FROM events WHERE kind='ai_switches'").get(), "رخداد برای گزارشِ پشتیبانی");
  assert.equal((await call("/support/ai/switches", { method: "PUT", headers: SUP, body: { pfRead: false } })).data.pfRead, false);
  assert.equal((await call("/sp/me", { headers: { "X-SP-Session": S.sess } })).data.pf_read, false);
});
