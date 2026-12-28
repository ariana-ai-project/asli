/* ============================================================
   دموی پنل تأمین‌کننده — worker/sp-*.js (مهر ۱۴۰۵)

   کل مسیر روی SQLite واقعی (همان طرحِ ensureSchema)، تلگرامِ بدلی، انبارِ بدلی و مدلِ بدلی:
   «ارسال» کارشناس ← پیامکِ شبیه‌سازی‌شده با لینک و رمز ← ورود تأمین‌کننده ← لایه‌های قفل و لایهٔ تازه ←
   آمادهٔ ارسال و ارسال چند قلم با هم ← تأیید و درخواست پیش‌فاکتور ← پیش‌فاکتور ← خوانش هوشمند و جدول
   تطابق (✅/⚠️/❌) ← پذیرش مغایرت‌ها (پیش‌فاکتور ملاک) ← تأیید نهایی ← خط استعلام با مقدارهای پیش‌فاکتور؛
   کدِ افزایشیِ قلم در پنل هر تأمین‌کننده و در همهٔ پیام‌ها؛ بات مکاتبات در هر دو نقش (و هر دو در یک
   گفت‌وگو)، پیامکِ شبیه‌سازی‌شده فقط در بات مکاتبات، مینی‌اپ (initData هر دو بات)، «ارسال» از بات
   کارشناسان، رمز تازه، خروج و قفل بعد از پنج رمز اشتباه.
   ============================================================ */
import test from "node:test";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

import { sqliteD1 } from "./run.mjs";
import { ensureSchema, route } from "../../../worker/api.js";
import { handleUpdate } from "../../../worker/bot.js";
import { handleSpUpdate } from "../../../worker/sp-bot.js";
import { verifyInitData } from "../../../worker/sp-api.js";
import { normPhone, toNum, RESERVED_PHONE, sha256hex } from "../../../worker/sp-core.js";
import { e164, isMobile } from "../../../worker/sms.js";
import { msgEntry } from "../../../worker/ai-md.js";
import { runVoiceJobs } from "../../../worker/voice-core.js";
import { handler as spVoiceHandler } from "../../../worker/sp-voicemode.js";

const DB = await sqliteD1();
const SKIP = DB ? false : "node:sqlite در دسترس نیست (Node ≥ 22.5 لازم است)";
const env = {
  DB, TG_BOT_TOKEN: "tok", TG_SP_BOT_TOKEN: "sptok", TG_WEBHOOK_SECRET: "sec", TG_API_BASE: "https://tg.test/bot", TG_FILE_API_BASE: "https://tgfile.test/bot",
  SUPABASE_URL: "https://sb.test", SUPABASE_SERVICE_KEY: "svc", ANTHROPIC_API_KEY: "k", ANTHROPIC_API_BASE: "https://ai.test", SITE_ORIGIN: "https://site.test",
};
const EXPERT_CHAT = 555, EXPERT2_CHAT = 556;

if (DB) {
  await ensureSchema(env);
  /* این فایل مسیرِ پیشین را می‌آزماید: «خوانش هوشمند پیش‌فاکتور» روشن (پنل پشتیبانی). فاز ۴ — خاموش، پیش‌فرض — در phase4.test.mjs */
  DB.raw.prepare("INSERT INTO settings (key,value,updated_at) VALUES ('aiSwitches',?,?)").run(JSON.stringify({ pfRead: true, by: "test" }), Date.now());
  const t = Date.now();
  DB.raw.exec("DELETE FROM experts");
  DB.raw.prepare("INSERT INTO experts (id,name,label,code,active,speed,telegram_chat,created_at) VALUES (1,'کارشناس یک','آقای یک','9001',1,1,?,?), (2,'کارشناس دو','آقای دو','9002',1,1,?,?)")
    .run(String(EXPERT_CHAT), t, String(EXPERT2_CHAT), t);
  DB.raw.prepare("INSERT INTO requests (id,date,party) VALUES ('R-1','1405/07/01','پروژهٔ یک'), ('R-2','1405/07/02','پروژهٔ دو')").run();
  DB.raw.prepare("INSERT INTO assignments (id,request_id,expert_id,dispatched_at,created_at) VALUES (1,'R-1',1,?,?), (2,'R-2',2,?,?)").run(t, t, t, t);
  const ins = DB.raw.prepare("INSERT INTO items (id,request_id,item_key,line_no,code,title,spec,qty,unit,state,assignment_id,norm_json) VALUES (?,?,?,?,?,?,?,?,?,'open',?,?)");
  ins.run(11, "R-1", "a", 1, null, "پیچ آلن M8 فولادی", null, 100, "عدد", 1, JSON.stringify({ v: 2, head: "پیچ", layers: { "اندازه": "M8", "جنس": { v: "فولاد", i: 1 } } }));
  ins.run(12, "R-1", "b", 2, null, "مهره M8", "گرید 8.8", 50, "عدد", 1, null);
  ins.run(21, "R-2", "a", 1, null, "واشر", null, 10, "عدد", 2, null);
  DB.raw.prepare("INSERT INTO templates (id,expert_id,title,body,created_at) VALUES (7,1,'رسمی','سلام {تامین‌کننده}؛ برای {عنوان قلم} به مقدار {مقدار} {واحد} قیمت بدهید.',?)").run(t);
  DB.raw.prepare("INSERT INTO smart_searches (id,item_id,assignment_id,expert_id,result_json,created_at) VALUES (50,11,1,1,?,?)")
    .run(JSON.stringify({ suppliers: [{ name: "آهن‌آلات نمونه", phones: [{ e164: "+989121112233" }] }] }), t);
}

/* ---------- دنیای بیرونِ بدلی ---------- */
const calls = [];
let nextMsg = 3000;
let aiReply = null;
let sttReply = { status: 200, body: { text: "" } };
let smsReply = { status: 200, body: { data: { success: true, message: "SMS added to queue for processing", smsBatchId: "batch-1", recipientCount: 1 } } };
let elStt = null;                 /* پاسخِ تبدیلِ بعدی */
const elStore = {};               /* متن‌هایی که ElevenLabs نگه داشته (شناسه ← متن) */
const R = (o, status = 200) => ({ ok: status < 300, status, json: async () => o, text: async () => JSON.stringify(o), headers: new Headers({ "content-type": "application/json" }), body: null });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith("https://tg.test/bot")) {
    const rest = u.slice("https://tg.test/bot".length);
    const token = rest.split("/")[0], method = rest.split("/").pop();
    const body = typeof init.body === "string" ? JSON.parse(init.body) : {};
    calls.push({ bot: token === "sptok" ? "sp" : "main", method, body });
    if (method === "getMe") return R({ ok: true, result: { id: 77, username: token === "sptok" ? "AriaSupplierBot" : "ArianaSupplyBot" } });
    if (method === "getFile") return R({ ok: true, result: { file_path: "documents/pf.pdf" } });
    return R({ ok: true, result: method === "sendMessage" ? { message_id: ++nextMsg } : true });
  }
  if (u.startsWith("https://tgfile.test/")) return new Response("PDFDATA");
  /* ElevenLabs بدلی (پیاده کردنِ پیامِ صوتی) */
  if (u.startsWith("https://el.test/")) { const fd = init.body; calls.push({ bot: "stt", url: u, headers: init.headers, model: fd.get("model_id"), lang: fd.get("language_code"), size: fd.get("file").size }); return R(sttReply.body, sttReply.status); }
  if (u.startsWith("https://sb.test/storage/v1/object/sign/")) return R({ signedURL: "/object/sign/proformas/x?token=abc" });
  if (u.startsWith("https://sb.test/storage/v1/object/")) {
    const request = new Request(u, init);
    calls.push({ bot: "store", method: request.method, url: u, bytes: await request.arrayBuffer() });
    if (request.method === "GET") {
      const upload = calls.findLast(c => c.bot === "store" && c.method === "POST" && c.url === u);
      if (upload) return new Response(upload.bytes);
    }
    return R({ Key: "x" });
  }
  if (u.startsWith("https://ai.test/")) { calls.push({ bot: "ai", body: JSON.parse(init.body) }); return R(aiReply); }
  /* درگاه پیامکِ بدلی (TextBee) */
  if (u.startsWith("https://sms.test/")) { calls.push({ bot: "sms", url: u, headers: init.headers, body: JSON.parse(init.body) }); return R(smsReply.body, smsReply.status); }
  /* ElevenLabs بدلی: تبدیل (POST، فرم با source_url)، خواندن و پاک کردنِ متن با شناسه */
  if (u.startsWith("https://api.elevenlabs.io/")) {
    const method = init.method || "GET";
    calls.push({ bot: "el", url: u, method, form: init.body instanceof FormData ? Object.fromEntries(init.body.entries()) : null });
    const id = decodeURIComponent(u.split("/").pop());
    if (method === "POST") return R(elStt);
    if (method === "GET") return elStore[id] ? R({ text: elStore[id] }) : R({ detail: { message: "not found" } }, 404);
    if (method === "DELETE") { delete elStore[id]; return R({}); }
  }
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
  await Promise.all(pend.splice(0));
  const data = await res.json();
  return { status: res.status, data };
}
const EX = { "X-Expert-Code": "9001" };
async function checkAttachment(path, headers, name, bytes) {
  const preview = (h) => route(new Request("https://site.test/tamin-poshtibani/api" + path + "?content=1", { headers: h }), env, ctx);
  const n = calls.length;
  assert.ok((await preview({ "X-Expert-Code": "9002" })).status >= 400);
  assert.ok((await preview({})).status >= 400);
  assert.equal(calls.slice(n).filter(c => c.bot === "store").length, 0);
  for (const h of [EX, headers]) {
    const r = await preview(h);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "application/pdf");
    assert.equal(r.headers.get("content-disposition"), "attachment; filename*=UTF-8''" + encodeURIComponent(name));
    assert.match(r.headers.get("cache-control"), /no-store/);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), Buffer.from(bytes));
  }
  assert.match((await call(path, { headers })).data.url, /^https:\/\/sb.test\//);
}
const since = (n) => calls.slice(n);
const sent = (from, bot, chat) => since(from).filter((c) => c.bot === bot && c.method === "sendMessage" && (chat == null || String(c.body.chat_id) === String(chat)));
/** هر پیامی که به گفت‌وگو رسید — تازه یا ویرایشِ همان کارت */
const shown = (from, bot, chat) => since(from).filter((c) => c.bot === bot && (c.method === "sendMessage" || c.method === "editMessageText") && String(c.body.chat_id) === String(chat));
const btns = (m) => (m && m.body.reply_markup && m.body.reply_markup.inline_keyboard ? m.body.reply_markup.inline_keyboard.flat() : []);
const passOf = (sms) => /رمز ورود: (\d{6})/.exec(sms)[1];
const keyOf = (sms) => /#k=([0-9a-f]{12})/.exec(sms)[1];
const v = (value, sure = true) => ({ value, sure });
/** پاسخِ بدلیِ مدل (ابزار record_check) */
const aiOut = (input) => ({ model: "claude-haiku-4-5", usage: { input_tokens: 4000, output_tokens: 600 }, content: [{ type: "tool_use", name: "record_check", input }] });
const terms = (over = {}) => ({ delivery: v("۱۰ روز کاری"), pay: { value: "نقدی", text: "نقد", sure: true }, invoice: v(null), vat: v("دارد"), valid_days: v(7), ...over });
const S = {};
/* تأمین‌کنندهٔ آزمونیِ اصلیِ این فایل — جای «تأمین‌کنندهٔ فرضی (دمو)» که برداشته شد (مهر ۱۴۰۵): تأمین‌کننده‌ای معمولی با شمارهٔ عادی */
const TS = { supplier_name: "پیچ و مهرهٔ آزمون", phone: "09120000001", label: "فروش" };

test("ابزارها: شماره و عدد", () => {
  assert.equal(normPhone("۰۹۱۲ ۱۲۳ ۴۵۶۷"), "09121234567");
  assert.equal(normPhone("+98 912-123-4567"), "09121234567");
  assert.equal(normPhone("9121234567"), "09121234567");
  assert.equal(normPhone("021 8888 1234"), "02188881234");
  assert.equal(normPhone("12345"), null);
  /* شمارهٔ کپی‌شده از دفترچهٔ تلفن، تلگرام یا واتس‌اپ جهت‌نماهای نامرئی دارد (گزارشِ کاربر، مهر ۱۴۰۵) */
  assert.equal(normPhone("+989220022560"), "09220022560");
  assert.equal(normPhone("‪+98 922 002 2560‬"), "09220022560", "LRE…PDF");
  assert.equal(normPhone("⁦+989220022560⁩"), "09220022560", "LRI…PDI");
  assert.equal(normPhone("‏+98‎9220022560﻿"), "09220022560", "RLM، LRM، BOM");
  assert.equal(normPhone("+98 (0) 922 002 2560"), "09220022560", "صفرِ اضافه بعد از +98");
  assert.equal(normPhone("0098 922 002 2560"), "09220022560");
  assert.equal(normPhone("+98 21 8888 1234"), "02188881234");
  assert.equal(normPhone("+14155550101"), "+14155550101", "شمارهٔ خارجی همان می‌ماند");
  assert.equal(normPhone("0912 123 4567 / 0935 111 2233"), null, "دو شماره در یک خانه نه");
  assert.equal(e164("‪+98 922 002 2560‬"), "+989220022560");
  assert.equal(e164("+98 0922 002 2560"), "+989220022560");
  assert.equal(isMobile("⁦۰۹۲۲۰۰۲۲۵۶۰⁩"), true);
  assert.equal(isMobile("02188881234"), false, "ثابت پیامک نمی‌گیرد");
  assert.equal(toNum("۱۲٬۵۰۰"), 12500);
  assert.ok(Number.isNaN(toNum("abc")));
  assert.equal(toNum(""), null);
});

test("ارسال به تأمین‌کنندهٔ آزمون: گفت‌وگو، خط با لایه‌های قفل و کدِ قلم، و متن پیامک با لینک و رمز", { skip: SKIP }, async () => {
  const r = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [11, 12], ...TS, text: "سلام، استعلام داریم." } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.added, 2);
  assert.deepEqual([r.data.supplier.name, r.data.supplier.demo], [TS.supplier_name, undefined], "تأمین‌کنندهٔ معمولی؛ نشانِ «فرضی» دیگر نیست");
  /* پیامک کالا را نمی‌گوید، فقط «درخواست خرید دارد» (درخواست مالک، ۸ آبان ۱۴۰۵)؛ متنِ کارشناس اولین پیامِ گفت‌وگوست */
  assert.match(r.data.sms.text, /^شرکت .+ درخواست خرید دارد\.\n/);
  assert.doesNotMatch(r.data.sms.text, /سلام، استعلام داریم/);
  assert.match(r.data.sms.text, /🔗 پنل تأمین‌کننده: https:\/\/site\.test\/tamin-poshtibani\/supplier#k=[0-9a-f]{12}/);
  assert.match(r.data.sms.text, /🔑 رمز ورود: \d{6}/);
  S.tsK = keyOf(r.data.sms.text); S.tsPass = passOf(r.data.sms.text); S.th = r.data.thread_id;
  const sms = DB.raw.prepare("SELECT body FROM sp_sms ORDER BY id DESC LIMIT 1").get();
  assert.ok(!sms.body.includes(S.tsPass), "رمز خام در دیتابیس نمی‌ماند");
  const pp = DB.raw.prepare("SELECT hash FROM sp_passes WHERE phone_id=(SELECT id FROM sp_phones WHERE k=?)").all(S.tsK);
  assert.equal(pp.length, 1);
  assert.match(pp[0].hash, /^[0-9a-f]{16}:[0-9a-f]{64}$/, "نمک:هش، نه رمز خام");
  const lines = DB.raw.prepare("SELECT * FROM sp_lines WHERE thread_id=? ORDER BY item_id").all(S.th);
  assert.equal(lines[0].head, "پیچ");
  assert.deepEqual(JSON.parse(lines[0].layers_json), [{ k: "اندازه", v: "M8" }, { k: "جنس", v: "فولاد" }], "لایهٔ ضمنی هم بی علامت «ضمنی»");
  assert.deepEqual(JSON.parse(lines[1].layers_json), [{ k: "مشخصات فنی", v: "گرید 8.8" }], "قلم بی‌ساختار: مشخصات همان سطر");
  assert.equal(lines[0].qty, 100); assert.equal(lines[0].unit, "عدد");
  assert.deepEqual(lines.map((l) => l.no), [1, 2], "کدِ افزایشیِ قلم در پنل همین تأمین‌کننده");
  const ev = r.data.msgs.find((m) => m.kind === "event");
  assert.match(ev.body, /📦 استعلام ۲ قلم:\n▫️ کد ۱ — پیچ آلن M8 فولادی\n {4}۱۰۰ عدد\n {4}اندازه: M8 · جنس: فولاد\n▫️ کد ۲ — مهره M8\n {4}۵۰ عدد\n {4}مشخصات فنی: گرید 8\.8/, "پیامِ استعلام: کد و عنوان، زیرش مقدار و مشخصات اصلی");
  assert.deepEqual(ev.meta.items.map((x) => [x.no, x.title, x.qty, x.unit]), [[1, "پیچ آلن M8 فولادی", 100, "عدد"], [2, "مهره M8", 50, "عدد"]], "عکسِ اقلام برای کارتِ پیام");

  const again = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [11], ...TS } });
  assert.equal(again.data.added, 0, "قلمِ رفته دوباره ساخته نمی‌شود — یادآوری");
  assert.match(again.data.msgs.find((m) => m.kind === "event").body, /یادآوری استعلام:\n▫️ کد ۱ — پیچ آلن M8 فولادی\n {4}۱۰۰ عدد\n {4}اندازه: M8/, "یادآوری هم با همان کد و لایه‌ها");
  assert.notEqual(passOf(again.data.sms.text), S.tsPass, "هر ارسال رمز تازه");
  S.tsPass1 = S.tsPass;
  S.tsPass = passOf(again.data.sms.text);

  const other = await call("/sp/x/send", { headers: EX, body: { assignment_id: 2, item_ids: [21], ...TS } });
  assert.equal(other.status, 403, "درخواستِ کارشناس دیگر");
});

test("«تأمین‌کنندهٔ فرضی» برداشته شد: درخواستِ demo ← ۴۱۰ بی ساختنِ چیزی؛ شمارهٔ رزرو نه برای ارسال و نه برای دفترچه", { skip: SKIP }, async () => {
  const count = () => ({ ...DB.raw.prepare("SELECT (SELECT COUNT(*) FROM sp_threads) AS t, (SELECT COUNT(*) FROM sp_sms) AS m, (SELECT COUNT(*) FROM sp_suppliers WHERE demo=1) AS d").get() });
  const n0 = count();
  const demo = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [11], demo: true, text: "سلام" } });
  assert.equal(demo.status, 410, JSON.stringify(demo.data));
  assert.match(demo.data.error, /تأمین‌کنندهٔ فرضی[\s\S]*برداشته شده/);
  const reserved = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [11], supplier_name: "شرکت رزرو", phone: RESERVED_PHONE, label: "دفتر" } });
  assert.equal(reserved.status, 400);
  assert.match(reserved.data.error, /رزرو/);
  assert.equal((await call("/sp/x/phones", { headers: EX, body: { supplier_name: "شرکت رزرو", phone: "0900 000 0000", label: "دفتر" } })).status, 400, "دفترچهٔ شماره‌ها هم");
  assert.deepEqual(count(), { ...n0, d: 0 }, "نه ردیفِ فرضی، نه گفت‌وگو، نه پیامک");
  const desk = (await call("/sp/x/threads", { headers: EX })).data;
  assert.equal(desk.demo, undefined, "صفحهٔ مکاتبات نامِ «تأمین‌کنندهٔ فرضی» نمی‌گیرد");
  assert.ok(desk.requests.flatMap((g) => g.threads).every((t) => !("demo" in t)));
});

test("ورود تأمین‌کننده: رمز اشتباه، رمز درست، نشست و فهرست استعلام‌ها", { skip: SKIP }, async () => {
  const bad = await call("/sp/login", { body: { k: S.tsK, password: "000000" === S.tsPass ? "111111" : "000000" } });
  assert.equal(bad.status, 401);
  const ok = await call("/sp/login", { body: { k: S.tsK, password: S.tsPass.replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d]) } });
  assert.equal(ok.status, 200, "رقم فارسی هم پذیرفته است");
  S.sess = ok.data.session;
  const older = await call("/sp/login", { body: { k: S.tsK, password: S.tsPass1 } });
  assert.equal(older.status, 200, "رمزِ پیامکِ قبلی هم تا خروج یا انقضا معتبر است — پیامک تازه باطلش نمی‌کند");
  const me = await call("/sp/me", { headers: { "X-SP-Session": S.sess } });
  assert.deepEqual([me.data.me.name, me.data.me.demo], [TS.supplier_name, undefined]);
  assert.equal(me.data.threads.length, 1);
  assert.equal(me.data.threads[0].request_id, "R-1");
  const nope = await call("/sp/x/threads", { headers: { "X-SP-Session": S.sess } });
  assert.equal(nope.status, 404, "تأمین‌کننده به مسیرهای کارشناس راه ندارد");
});

test("مشخصات: لایهٔ قفل تغییر نمی‌کند، لایهٔ تازه و قیمت ذخیره می‌شود، آماده فقط با فیلدهای ضروری", { skip: SKIP }, async () => {
  const H = { "X-SP-Session": S.sess };
  const th = (await call(`/sp/thread/${S.th}`, { headers: H })).data;
  const [l1, l2] = th.lines;
  S.l1 = l1.id; S.l2 = l2.id;
  assert.deepEqual([l1.no, l2.no], [1, 2], "کد در خروجیِ پنل");
  assert.equal(th.thread.phone, "0912•••0001", "شماره برای تأمین‌کننده پوشیده");
  const locked = await call(`/sp/line/${l1.id}`, { method: "PUT", headers: H, body: { extra: [{ k: "جنس", v: "استیل" }] } });
  assert.equal(locked.status, 422);
  assert.match(locked.data.error, /قفل‌شده/);
  const saved = await call(`/sp/line/${l1.id}`, { method: "PUT", headers: H, body: { qty: "۱۰۰", price: "12,500", unit: "عدد", extra: [{ k: "برند", v: "فولاد البرز" }] } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.line.total, 1250000);
  assert.equal(saved.data.line.state, "draft");
  const notReady = await call(`/sp/line/${l2.id}/ready`, { headers: H, body: { on: true } });
  assert.equal(notReady.status, 422);
  assert.deepEqual(notReady.data.missing, ["قیمت واحد", "زمان تحویل", "شرایط تسویه", "نوع فاکتور", "ارزش افزوده", "اعتبار پیش‌فاکتور (روز)"],
    "شرایطِ اجباریِ فاکتور هم لازم است — فاز ۴: اعتبار پیش‌فاکتور هم");
  /* کادر دومِ کارت‌ها: شرایطِ فاکتور برای همهٔ اقلامِ این استعلام */
  assert.equal((await call(`/sp/thread/${S.th}/terms`, { headers: H, body: { dtime: "فوری" } })).status, 422, "زمان تحویل: تاریخ شمسی یا شمار روز");
  assert.equal((await call(`/sp/thread/${S.th}/terms`, { headers: H, body: { pay: "چک" } })).status, 422, "فقط گزینه‌های تب استعلامات");
  assert.equal((await call(`/sp/thread/${S.th}/terms`, { headers: EX, body: { pay: "نقدی" } })).status, 404, "شرایط را فقط خودِ تأمین‌کننده اعلام می‌کند");
  const okT = await call(`/sp/thread/${S.th}/terms`, { headers: H, body: { dtime: "۱۰ روز کاری", pay: "نقدی", invoice: "رسمی", vat: "دارد", valid_days: "۷" } });
  assert.equal(okT.status, 200, JSON.stringify(okT.data));
  assert.deepEqual(okT.data.terms, { dtime: "10 روز کاری", pay: "نقدی", invoice: "رسمی", vat: "دارد", valid_days: 7 });
  assert.deepEqual(okT.data.missing, []);
  assert.deepEqual((await call(`/sp/thread/${S.th}`, { headers: EX })).data.thread.terms.pay, "نقدی", "کارشناس هم شرایطِ اعلامی را می‌بیند");
  await call(`/sp/line/${l2.id}`, { method: "PUT", headers: H, body: { price: 3000 } });
  for (const id of [l1.id, l2.id]) assert.equal((await call(`/sp/line/${id}/ready`, { headers: H, body: { on: true } })).status, 200);
  const up = await call(`/sp/line/${l1.id}/file?filename=cert.pdf&label=${encodeURIComponent("گواهی کیفیت")}&note=x`, { headers: { ...H, "Content-Type": "application/pdf" }, raw: "PDF" });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  await checkAttachment(`/sp/file/${up.data.id}/url`, H, "cert.pdf", "PDF");
  const noLabel = await call(`/sp/line/${l1.id}/file?filename=a.pdf`, { headers: H, raw: "PDF" });
  assert.equal(noLabel.status, 400, "پیوست بی برچسب نه");
});

test("ارسال چند قلم ← تأیید ← پیش‌فاکتور ← خوانش هوشمند و جدول تطابق ← پذیرش مغایرت ← تأیید نهایی ← تب استعلامات", { skip: SKIP }, async () => {
  const H = { "X-SP-Session": S.sess };
  const sub = await call(`/sp/thread/${S.th}/submit`, { headers: H, body: { line_ids: [S.l1, S.l2] } });
  assert.equal(sub.status, 200, JSON.stringify(sub.data));
  S.b = sub.data.bundle_id;
  const edit = await call(`/sp/line/${S.l1}`, { method: "PUT", headers: H, body: { price: 1 } });
  assert.equal(edit.status, 409, "فرستاده‌شده قابل ویرایش نیست");

  const desk = (await call("/sp/x/threads", { headers: EX })).data;
  const g = desk.requests.find((x) => x.request_id === "R-1");
  assert.equal(g.threads[0].waiting, 1);
  assert.ok(g.threads[0].unread >= 1, "رخدادِ ارسالِ تأمین‌کننده نخوانده است");
  const evs = () => (DB.raw.prepare("SELECT body FROM sp_msgs WHERE thread_id=? AND kind='event' ORDER BY id").all(S.th)).map((m) => m.body);
  assert.match(evs().pop(), /مشخصات ۲ قلم برای بررسی فرستاده شد:\n▫️ کد ۱ — پیچ آلن M8 فولادی\n {4}۱۰۰ عدد × ۱۲٬۵۰۰ ریال = ۱٬۲۵۰٬۰۰۰ ریال\n {4}اندازه: M8 · جنس: فولاد · برند: فولاد البرز\n▫️ کد ۲ — مهره M8[\s\S]*\nشرایط: زمان تحویل: ۱۰ روز کاری · شرایط تسویه: نقدی · نوع فاکتور: رسمی · ارزش افزوده: دارد · اعتبار پیش‌فاکتور: ۷ روز/);
  assert.deepEqual(JSON.parse(DB.raw.prepare("SELECT terms_json FROM sp_bundles WHERE id=?").get(S.b).terms_json), { dtime: "10 روز کاری", pay: "نقدی", invoice: "رسمی", vat: "دارد", valid_days: 7 }, "عکسِ شرایطِ همین لحظه روی بسته");
  const subMeta = JSON.parse(DB.raw.prepare("SELECT meta_json FROM sp_msgs WHERE thread_id=? AND kind='event' ORDER BY id DESC LIMIT 1").get(S.th).meta_json);
  assert.deepEqual([subMeta.ev, subMeta.bundle, subMeta.items.length, subMeta.items[0].price, subMeta.sum], ["submit", S.b, 2, 12500, 1400000], "کارتِ پیام: اقلام با قیمت، و کلیکش به همین بسته");

  assert.equal((await call(`/sp/x/bundle/${S.b}/decide`, { headers: EX, body: { action: "return" } })).status, 400, "برگشت بی توضیح نه");
  const ap = await call(`/sp/x/bundle/${S.b}/decide`, { headers: EX, body: { action: "approve" } });
  assert.equal(ap.data.state, "approved");
  assert.match(evs().pop(), /✅ مشخصات تأیید شد؛ لطفاً پیش‌فاکتورِ این اقلام را بارگذاری کنید:\n• کد ۱ — پیچ آلن M8 فولادی\n• کد ۲ — مهره M8/);
  const early = await call(`/sp/x/bundle/${S.b}/decide`, { headers: EX, body: { action: "final" } });
  assert.equal(early.status, 409, "بی پیش‌فاکتور تأیید نهایی نیست");

  const pf = await call(`/sp/bundle/${S.b}/proforma?filename=pf.pdf`, { headers: { ...H, "Content-Type": "application/pdf" }, raw: "PDF" });
  assert.equal(pf.status, 200, JSON.stringify(pf.data));
  assert.match(evs().pop(), /📄 پیش‌فاکتور «pf\.pdf» رسید برای:\n• کد ۱ — پیچ آلن M8 فولادی\n• کد ۲ — مهره M8/);
  const guard = await call(`/sp/x/bundle/${S.b}/decide`, { headers: EX, body: { action: "final" } });
  assert.equal(guard.status, 422);
  assert.match(guard.data.error, /خوانش هوشمند پیش‌فاکتور هنوز انجام نشده است/, "تأیید نهایی فقط با جدول تطابق");
  assert.equal((await call(`/sp/x/bundle/${S.b}/accept`, { headers: EX, body: { all: true } })).status, 409, "بی جدول، چیزی برای پذیرفتن نیست");

  const noConfirm = await call(`/sp/x/bundle/${S.b}/ai`, { headers: EX, body: {} });
  assert.equal(noConfirm.status, 428, "مدل فقط با تأیید صریح کارشناس");
  /* خوانش ۱: تومان؛ قلم اول همه ✅ (لایهٔ افزوده هم)، قلم دوم قیمت ۳۲۰ تومان = ۳٬۲۰۰ ریال ≠ ۳٬۰۰۰ ❌؛ ارزش افزوده نیامده ⚠️ */
  const lines1 = [
    { key: "L1", found: true, qty: v(100), unit: { value: "عدد", same: true, sure: true }, unit_price: v(1250),
      layers: [{ name: "اندازه", status: "explicit", seen: "M8", sure: true }, { name: "جنس", status: "explicit", seen: "فولادی", sure: true }, { name: "برند", status: "explicit", seen: "فولاد البرز", sure: true }] },
    { key: "L2", found: true, qty: v(50), unit: { value: "عدد", same: true, sure: true }, unit_price: v(320), layers: [{ name: "مشخصات فنی", status: "explicit", seen: "گرید 8.8", sure: true }] },
  ];
  aiReply = aiOut({ readable: true, currency: "تومان", vat_included: false, ...terms({ vat: v(null, false) }), lines: lines1 });
  const ai = await call(`/sp/x/bundle/${S.b}/ai`, { headers: EX, body: { confirm: true } });
  assert.equal(ai.status, 200, JSON.stringify(ai.data));
  assert.equal(ai.data.ai.ok, false);
  assert.equal(ai.data.ai.cost_usd, 0.007);
  const rowOf = (a, lineId, key) => (lineId ? a.lines.find((l) => l.line_id === lineId).rows : a.header).find((r) => r.key === key);
  assert.deepEqual(["L:اندازه", "L:جنس", "X:برند", "qty", "unit", "price"].map((k) => rowOf(ai.data.ai, S.l1, k).status), ["ok", "ok", "ok", "ok", "ok", "ok"]);
  assert.equal(rowOf(ai.data.ai, S.l1, "price").got, 12500, "تومان ← ریال");
  assert.deepEqual([rowOf(ai.data.ai, S.l2, "price").status, rowOf(ai.data.ai, S.l2, "price").got], ["bad", 3200]);
  assert.equal(rowOf(ai.data.ai, null, "vat").status, "warn");
  assert.equal(rowOf(ai.data.ai, null, "invoice").got, "رسمی", "نوع فاکتور: رسمی مگر سند خلافش را بگوید");
  const req = calls.filter((c) => c.bot === "ai").pop().body;
  assert.match(JSON.stringify(req.messages), /\[L1\] عنوانِ ثبت‌شده: «پیچ آلن M8 فولادی»\\n  نوع قلم: پیچ\\n  لایه‌های ویژگیِ قفل‌شدهٔ خریدار: اندازه = M8 · جنس = فولاد/, "قلم با نوع و لایه‌هایش به مدل می‌رود، نه عنوانِ خام");
  assert.match(JSON.stringify(req.messages), /شرایطِ اعلامیِ تأمین‌کننده برای کلِ بسته: زمان تحویل «10 روز کاری»/);
  assert.match(req.system, /از دریچهٔ همین لایه‌ها بخوان/, "پرامپت: سطرِ سند از دریچهٔ لایه‌ها");

  const xb = async () => (await call(`/sp/thread/${S.th}`, { headers: EX })).data.bundles.find((b) => b.id === S.b);
  let b = await xb();
  assert.equal(b.ready, false);
  assert.ok(b.problems.some((p) => /«مهره M8» \(کد ۲\): «قیمت واحد \(ریال، بی ارزش افزوده\)» با پیش‌فاکتور فرق دارد/.test(p)), b.problems.join(" | "));
  assert.ok(b.problems.some((p) => /«ارزش افزوده» خوانش مطمئن نیست/.test(p)));
  assert.equal((await call(`/sp/x/bundle/${S.b}/accept`, { headers: EX, body: { keys: [`${S.l1}|qty`] } })).status, 422, "ردیفِ ✅ تیک نمی‌خواهد");
  const vat = await call(`/sp/x/bundle/${S.b}/accept`, { headers: EX, body: { keys: ["h|vat"] } });
  assert.equal(vat.status, 200, "هر ردیفِ غیرسبز تیک می‌خورد — پیش‌فاکتور ملاک");
  assert.ok(vat.data.gaps.includes("«ارزش افزوده»"), "آنچه سند نگفته خالی می‌ماند، نه پر از اعلامِ تأمین‌کننده");
  assert.equal((await call(`/sp/x/bundle/${S.b}/accept`, { headers: EX, body: { keys: ["h|vat"], on: false } })).status, 200, "برداشتنِ تیک");
  const acc = await call(`/sp/x/bundle/${S.b}/accept`, { headers: EX, body: { keys: [`${S.l2}|price`] } });
  assert.equal(acc.status, 200, JSON.stringify(acc.data));
  assert.equal(acc.data.ready, false, "ارزش افزوده هنوز مانع است");
  const stillNo = await call(`/sp/x/bundle/${S.b}/decide`, { headers: EX, body: { action: "final" } });
  assert.equal(stillNo.status, 422);
  assert.match(stillNo.data.error, /ارزش افزوده/);

  /* خوانش ۲ (سند کامل‌تر): پذیرش‌های قبلی پاک می‌شوند — سند تازه، بررسی تازه */
  aiReply = aiOut({ readable: true, currency: "تومان", vat_included: false, ...terms(), lines: lines1 });
  assert.equal((await call(`/sp/x/bundle/${S.b}/ai`, { headers: EX, body: { confirm: true } })).status, 200);
  b = await xb();
  assert.deepEqual(b.accept, {}, "خوانش تازه، پذیرش‌ها از نو");
  assert.equal(b.problems.length, 1);
  const all = await call(`/sp/x/bundle/${S.b}/accept`, { headers: EX, body: { all: true } });
  assert.equal(all.data.ready, true, JSON.stringify(all.data));

  const fin = await call(`/sp/x/bundle/${S.b}/decide`, { headers: EX, body: { action: "final" } });
  assert.equal(fin.status, 200, JSON.stringify(fin.data));
  assert.equal(fin.data.quote_ids.length, 2, "هر دو قلم به تب استعلامات می‌روند");
  const q = (item) => DB.raw.prepare("SELECT * FROM quotes WHERE assignment_id=1 AND item_id=? AND supplier_name=?").get(item, TS.supplier_name);
  const q11 = q(11), q12 = q(12);
  assert.deepEqual([q11.price, q11.qty, q11.unit, q11.dtime, q11.pay, q11.invoice, q11.vat, q11.valid_days], [12500, 100, "عدد", "10 روز کاری", "نقدی", "رسمی", "دارد", "7"]);
  assert.equal(q11.spec, "نوع قلم: پیچ، اندازه: M8، جنس: فولاد، برند: فولاد البرز", "لایه‌های ✅ و لایهٔ افزوده‌ای که سند تأییدش کرد");
  assert.deepEqual([q11.saved, q11.final, q11.origin, q11.source], [1, 1, "supplier", "supplier"], "ثبت موقت (همهٔ اجباری‌ها پر) و تیک تأیید نهایی");
  assert.equal(q12.price, 3200, "مغایرتِ پذیرفته: قیمتِ پیش‌فاکتور، نه قیمتِ اعلامی");
  assert.equal(q12.spec, "مشخصات فنی: گرید 8.8");
  assert.equal(DB.raw.prepare("SELECT source FROM proformas WHERE assignment_id=1 AND supplier_name=?").get(TS.supplier_name).source, "supplier", "پیش‌فاکتور در تب استعلامات");
  assert.match(evs().pop(), /🏁 تأیید نهایی شد:\n• کد ۱ — پیچ آلن M8 فولادی\n• کد ۲ — مهره M8/);

  const sup = (await call(`/sp/thread/${S.th}`, { headers: H })).data;
  assert.ok(sup.msgs.every((m) => m.kind !== "note"), "یادداشتِ بررسی هوشمند را تأمین‌کننده نمی‌بیند");
  assert.ok(sup.bundles.every((x) => !("ai" in x) && !("accept" in x)), "جدول تطابق در خروجیِ تأمین‌کننده نیست");
  assert.deepEqual(sup.lines.map((l) => l.state), ["final", "final"]);
});

test("تأمین‌کنندهٔ واقعی: کد از ۱ در پنل خودش؛ خطِ استعلامِ موجود با مقدارهای پیش‌فاکتور به‌روز می‌شود (ارزش افزوده از قیمت کم)", { skip: SKIP }, async () => {
  const noLabel = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [11], supplier_name: "آزمایش بدون برچسب", phone: "09121234562" } });
  assert.equal(noLabel.status, 200);
  assert.equal(noLabel.data.phone.label, null);
  /* «انتخاب جهت استعلام» از پیش: خطی بی قیمت برای همین تأمین‌کننده و قلم */
  const pre = await call("/quotes", { headers: EX, body: { assignment_id: 1, item_ids: [11], supplier_name: "شرکت نمونه", origin: "history" } });
  assert.equal(pre.status, 200, JSON.stringify(pre.data));
  const r = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [11], supplier_name: "شرکت نمونه", phone: "۰۹۱۲۱۲۳۴۵۶۷", label: "فروش", text: "سلام" } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.phone.label, "فروش");
  /* آبان ۱۴۰۵: یک شماره برای چند تأمین‌کننده هم ثبت می‌شود — ردیفِ جدا با کلیدِ ورودِ خودش */
  const shared = await call("/sp/x/phones", { headers: EX, body: { supplier_name: "شرکت دیگر", phone: "09121234567", label: "x" } });
  assert.equal(shared.status, 200, JSON.stringify(shared.data));
  assert.notEqual(shared.data.phone.id, r.data.phone.id, "ردیفِ جدا");
  const s = (await call("/sp/login", { body: { k: keyOf(r.data.sms.text), password: passOf(r.data.sms.text) } })).data.session;
  const H = { "X-SP-Session": s };
  const th = (await call(`/sp/thread/${r.data.thread_id}`, { headers: H })).data;
  const id = th.lines[0].id;
  assert.equal(th.lines[0].no, 1, "شمارشِ کد مالِ هر تأمین‌کننده است");
  await call(`/sp/thread/${r.data.thread_id}/terms`, { headers: H, body: { dtime: "1405/08/15", pay: "۵۰٪ پیش‌پرداخت", invoice: "رسمی", vat: "دارد", valid_days: 7 } });
  await call(`/sp/line/${id}`, { method: "PUT", headers: H, body: { qty: 100, price: 11000 } });
  await call(`/sp/line/${id}/ready`, { headers: H, body: { on: true } });
  const b = (await call(`/sp/thread/${r.data.thread_id}/submit`, { headers: H, body: {} })).data.bundle_id;
  await call(`/sp/x/bundle/${b}/decide`, { headers: EX, body: { action: "approve" } });
  await call(`/sp/bundle/${b}/proforma?filename=pf2.pdf`, { headers: { ...H, "Content-Type": "application/pdf" }, raw: "PDF" });
  const manual = await call(`/sp/x/bundle/${b}/decide`, { headers: EX, body: { action: "final", manual_ok: true } });
  assert.equal(manual.status, 422, "تیکِ «خودم بررسی کردم» دیگر راهِ تأیید نهایی نیست");
  /* سند ریالی با ارزش افزودهٔ داخل قیمت: ۱۲٬۱۰۰ ← ۱۱٬۰۰۰ بی ارزش افزوده = همان اعلامی ✅ */
  aiReply = aiOut({ readable: true, currency: "ریال", vat_included: true, vat_rate: 10, ...terms({ delivery: v("۱۴۰۵/۰۸/۱۵"), pay: { value: "۵۰٪ پیش‌پرداخت", sure: true }, invoice: v("رسمی") }),
    lines: [{ key: "L1", found: true, qty: v(100), unit: { value: "عدد", same: true, sure: true }, unit_price: v(12100),
      layers: [{ name: "اندازه", status: "explicit", seen: "M8", sure: true }, { name: "جنس", status: "explicit", seen: "فولاد", sure: true }] }] });
  const ai = await call(`/sp/x/bundle/${b}/ai`, { headers: EX, body: { confirm: true } });
  assert.equal(ai.data.ai.ok, true, JSON.stringify(ai.data.ai.lines));
  const fin = await call(`/sp/x/bundle/${b}/decide`, { headers: EX, body: { action: "final" } });
  assert.equal(fin.status, 200, JSON.stringify(fin.data));
  assert.deepEqual(fin.data.quote_ids, [pre.data.id], "همان خطِ «انتخاب جهت استعلام»، نه خط تازه");
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM quotes WHERE assignment_id=1 AND item_id=11 AND supplier_name='شرکت نمونه'").get().n, 1);
  const q = DB.raw.prepare("SELECT * FROM quotes WHERE id=?").get(pre.data.id);
  assert.deepEqual([q.price, q.qty, q.dtime, q.pay, q.invoice, q.vat, q.saved, q.final, q.origin], [11000, 100, "1405/08/15", "۵۰٪ پیش‌پرداخت", "رسمی", "دارد", 1, 1, "supplier"]);
  assert.match(q.spec, /نوع قلم: پیچ، اندازه: M8، جنس: فولاد/);
  const p = DB.raw.prepare("SELECT * FROM proformas WHERE assignment_id=1 AND supplier_name='شرکت نمونه'").get();
  assert.equal(p.source, "supplier");
  assert.equal(DB.raw.prepare("SELECT quote_id FROM sp_lines WHERE id=?").get(id).quote_id, q.id);
  S.realK = keyOf(r.data.sms.text); S.realSess = s; S.realTh = r.data.thread_id;
});

test("بات مکاتبات: اتصال کارشناس و تأمین‌کننده، پیامکِ شبیه‌سازی‌شده همان‌جا، پیام دوطرفه، هشدار و «رفتن به این گفت‌وگو»", { skip: SKIP }, async () => {
  const link = (await call("/sp/x/tglink", { headers: EX, body: {} })).data;
  assert.match(link.url, /^https:\/\/t\.me\/AriaSupplierBot\?start=e[0-9a-f]{24}$/, "نام بات از getMe");
  const token = link.url.split("start=")[1];
  const EC = 900, SC = 901;
  let n = calls.length;
  await handleSpUpdate(env, { update_id: 1, message: { message_id: 10, chat: { id: EC, type: "private" }, text: `/start ${token}` } });
  assert.equal(DB.raw.prepare("SELECT role, expert_id FROM sp_tg WHERE chat=?").get(String(EC)).role, "e");
  assert.ok(since(n).some((c) => c.bot === "sp" && c.method === "setChatMenuButton" && c.body.menu_button.web_app.url === "https://site.test/tamin-poshtibani/correspond?tg=1"));
  const kb = sent(n, "sp", EC)[0].body.reply_markup.keyboard;
  assert.deepEqual(kb[0].map((b) => b.text), ["📋 لیست درخواست‌ها", "🏷 لیست تأمین‌کنندگان"], "منوی ثابت پایین");
  n = calls.length;
  await handleSpUpdate(env, { update_id: 2, message: { message_id: 11, chat: { id: EC, type: "private" }, text: `/start ${token}` } });
  assert.match(sent(n, "sp", EC).pop().body.text, /معتبر نیست/, "لینک یک‌بارمصرف");

  /* «ارسال رمز به پیامک»: پیامکِ شبیه‌سازی‌شده در بات مکاتباتِ کارشناس — نه در بات کارشناسان */
  n = calls.length;
  const resend = await call("/sp/resend", { body: { k: S.realK } });
  assert.equal(resend.status, 200);
  assert.match(resend.data.note, /بات مکاتبات/);
  const simSms = sent(n, "sp", EC).find((c) => /پیامک شبیه‌سازی‌شده/.test(c.body.text));
  assert.ok(simSms, "دمو: رمز تازه در گفت‌وگوی کارشناس در بات مکاتبات");
  assert.ok(btns(simSms).some((b) => b.callback_data === `go:${S.realTh}:e`), "و دکمهٔ رفتن به همان گفت‌وگو");
  assert.equal(sent(n, "main").length, 0, "بات کارشناسان از مکاتبات چیزی نمی‌گیرد");
  const pass = /رمز ورود: (\d{6})/.exec(simSms.body.text)[1];
  await handleSpUpdate(env, { update_id: 3, message: { message_id: 20, chat: { id: SC, type: "private" }, text: `/start s${S.realK}` } });
  assert.equal(DB.raw.prepare("SELECT role FROM sp_tg WHERE chat=?").get(String(SC)).role, "p");
  n = calls.length;
  await handleSpUpdate(env, { update_id: 4, message: { message_id: 21, chat: { id: SC, type: "private" }, text: pass } });
  const row = DB.raw.prepare("SELECT * FROM sp_tg WHERE chat=?").get(String(SC));
  assert.equal(row.role, "s");
  assert.equal(row.focus, S.realTh, "تنها استعلام همان لحظه باز می‌شود");
  assert.ok(sent(n, "sp", SC).some((c) => /اقلام استعلام R-1/.test(c.body.text) && /کد ۱ · پیچ آلن M8 فولادی/.test(c.body.text)), "کارت اقلام با کد");

  /* پیام تأمین‌کننده ← کارشناس (گفت‌وگوی دیگری باز ندارد: هشدار با دکمهٔ رفتن) */
  n = calls.length;
  await handleSpUpdate(env, { update_id: 5, message: { message_id: 22, chat: { id: SC, type: "private" }, text: "قیمت با حمل است؟" } });
  const alert = sent(n, "sp", EC)[0];
  assert.match(alert.body.text, /🔔 <b>شرکت نمونه<\/b>/);
  assert.equal(alert.body.reply_markup.inline_keyboard[0][0].callback_data, `go:${S.realTh}:e`);
  assert.equal(sent(n, "main").length, 0, "پیامِ تأمین‌کننده در بات کارشناسان نمی‌آید");

  n = calls.length;
  await handleSpUpdate(env, { update_id: 6, callback_query: { id: "c1", data: `go:${S.realTh}:e`, message: { message_id: 1, chat: { id: EC } } } });
  const del = since(n).find((c) => c.bot === "sp" && c.method === "deleteMessages");
  assert.ok(del && del.body.message_ids.includes(10), "پیام‌های قبلیِ صفحه پاک می‌شوند");
  const text = sent(n, "sp", EC).map((c) => c.body.text).join("\n");
  assert.match(text, /💬 <b>شرکت نمونه<\/b>/);
  assert.match(text, /قیمت با حمل است؟/, "تاریخچهٔ کامل");
  assert.equal(DB.raw.prepare("SELECT focus FROM sp_tg WHERE chat=?").get(String(EC)).focus, S.realTh);

  /* پاسخ کارشناس ← تأمین‌کننده (همین گفت‌وگو جلوی چشم اوست: خودِ پیام) */
  n = calls.length;
  await handleSpUpdate(env, { update_id: 7, message: { message_id: 30, chat: { id: EC, type: "private" }, text: "بله، تا انبار." } });
  assert.match(sent(n, "sp", SC)[0].body.text, /کارشناس — آقای یک<\/b>.*\nبله، تا انبار\./s);
  const web = (await call(`/sp/thread/${S.realTh}`, { headers: { "X-SP-Session": S.realSess } })).data;
  assert.equal(web.msgs.filter((m) => m.kind === "text").pop().body, "بله، تا انبار.", "وب و بات یک وضعیت");
});

test("بات خالص، سراسر: پر کردن گام‌به‌گام، «آمادهٔ ارسال» ← فقط «ویرایش» و «ارسال»؛ جدول تطابق و پذیرش در بات کارشناس", { skip: SKIP }, async () => {
  const EC = 900, SC = 901;
  const sp = async (u) => { await handleSpUpdate(env, { update_id: 100 + calls.length, ...u }); };
  const cb = (chat, data) => sp({ callback_query: { id: `q${calls.length}`, data, message: { message_id: 1, chat: { id: chat } } } });
  const txt = (chat, text, extra) => sp({ message: { message_id: 500 + calls.length, chat: { id: chat, type: "private" }, text, ...(extra || {}) } });
  const lastTo = (n, chat) => shown(n, "sp", chat).pop();

  /* قلم دوم به همان تأمین‌کننده: همان گفت‌وگو (درخواست × تأمین‌کننده)، خطِ تازه با کدِ بعدی */
  const r = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [12], supplier_name: "شرکت نمونه", phone: "09121234567" } });
  assert.equal(r.data.thread_id, S.realTh);
  const line = DB.raw.prepare("SELECT id, no FROM sp_lines WHERE thread_id=? AND item_id=12").get(S.realTh);
  assert.equal(line.no, 2);

  let n = calls.length;
  await cb(SC, `si:${line.id}`);
  assert.match(lastTo(n, SC).body.text, /کد ۲ · مهره M8[\s\S]*📦 <b>مقدار، واحد و قیمت<\/b>[\s\S]*قیمت واحد \(ریال، بدون ارزش افزوده\)[\s\S]*🧾 <b>شرایط فاکتور<\/b>[\s\S]*🔒 <b>نوع قلم و لایه‌های ویژگی<\/b>[^\n]*\n• مشخصات فنی: گرید 8\.8/, "سه بخش: مقدار و قیمت، شرایط، نوع قلم و لایه‌ها");
  /* «🔢 مقدار» ← دکمهٔ «همان مقدار درخواست» ← بات خودش قیمت را می‌پرسد */
  n = calls.length;
  await cb(SC, `sv:${line.id}:q`);
  const ask = lastTo(n, SC);
  assert.ok(btns(ask).some((b) => b.callback_data === `sv:${line.id}:qd` && /همان مقدار درخواست \(۵۰ عدد\)/.test(b.text)));
  n = calls.length;
  await cb(SC, `sv:${line.id}:qd`);
  assert.match(lastTo(n, SC).body.text, /مقدار ثبت شد[\s\S]*ریال و بدون ارزش افزوده/, "گام بعد خودکار: قیمت واحد");
  n = calls.length;
  await txt(SC, "3,200");
  assert.match(lastTo(n, SC).body.text, /همه‌چیز پر است/);
  await cb(SC, `sv:${line.id}:l`); await txt(SC, "برند: نمونه‌سازان");
  let L = DB.raw.prepare("SELECT * FROM sp_lines WHERE id=?").get(line.id);
  assert.equal(L.qty, 50); assert.equal(L.price, 3200); assert.equal(L.unit, "عدد");
  assert.deepEqual(JSON.parse(L.extra_json), [{ k: "برند", v: "نمونه‌سازان" }]);
  await cb(SC, `sv:${line.id}:l`);
  n = calls.length;
  await txt(SC, "مشخصات فنی: گرید 10");
  assert.match(lastTo(n, SC).body.text, /قفل‌شدهٔ کارشناس/, "لایهٔ قفل از بات هم تغییر نمی‌کند");
  await cb(SC, "xc:0");

  /* پیوست با برچسب از فهرست، و کپشن = توضیح */
  await cb(SC, `sa:${line.id}`);
  await cb(SC, `sa:${line.id}:0`);
  await sp({ message: { message_id: 900, chat: { id: SC, type: "private" }, document: { file_id: "F1", file_size: 10, file_name: "cert.pdf", mime_type: "application/pdf" }, caption: "گواهی ۱۴۰۵" } });
  const f = DB.raw.prepare("SELECT * FROM sp_files WHERE line_id=?").get(line.id);
  assert.deepEqual([f.label, f.note, f.filename], ["گواهی کیفیت", "گواهی ۱۴۰۵", "cert.pdf"]);
  assert.ok(calls.some((c) => c.bot === "store" && c.method === "POST"), "فایل تلگرام جریانی به انبار رفت");

  /* «آمادهٔ ارسال» ← دو راه: «✏️ ویرایش» و «📤 ارسال» */
  n = calls.length;
  await cb(SC, `sr:${line.id}:1`);
  const ready = lastTo(n, SC);
  assert.match(ready.body.text, /این قلم آمادهٔ ارسال است/);
  assert.deepEqual(ready.body.reply_markup.inline_keyboard[0].map((b) => [b.text, b.callback_data]), [["✏️ ویرایش", `sr:${line.id}:0`], ["📤 ارسال", `ss:${S.realTh}`]]);
  assert.ok(!btns(ready).some((b) => /^sv:/.test(b.callback_data)), "قلمِ آماده دیگر دکمهٔ ویرایشِ تک‌فیلد ندارد");
  n = calls.length;
  await cb(SC, `sr:${line.id}:0`);
  assert.ok(btns(lastTo(n, SC)).some((b) => b.callback_data === `sv:${line.id}:p`), "«✏️ ویرایش»: دوباره پیش‌نویس");
  await cb(SC, `sr:${line.id}:1`);
  n = calls.length;
  await cb(SC, `ss:${S.realTh}`);
  const askPf = lastTo(n, SC);
  assert.match(askPf.body.text, /پیش‌فاکتورِ همین اقلام را هم دارید؟/);
  assert.deepEqual(btns(askPf).slice(0, 2).map((b) => b.callback_data), [`sq:${S.realTh}:pf`, `sq:${S.realTh}:go`], "با پیش‌فاکتور یا فقط مشخصات");
  n = calls.length;
  await cb(SC, `sq:${S.realTh}:go`);
  const bid = DB.raw.prepare("SELECT bundle_id FROM sp_lines WHERE id=?").get(line.id).bundle_id;
  assert.ok(bid);
  const toExpert = sent(n, "sp", EC);
  assert.ok(toExpert.some((m) => /مشخصات ۱ قلم برای بررسی فرستاده شد:\n▫️ کد ۲ — مهره M8\n {4}۵۰ عدد × ۳٬۲۰۰ ریال/.test(m.body.text)), "پیامِ ارسال: کد و عنوان، زیرش مقدار و قیمت");
  assert.ok(toExpert.some((m) => btns(m).some((b) => b.callback_data === `xd:${bid}:ok`)), "کارشناسِ همان گفت‌وگو کارت بسته را با دکمه‌های تصمیم می‌گیرد");

  n = calls.length;
  await cb(EC, `xd:${bid}:ok`);
  const toSup = sent(n, "sp", SC);
  assert.ok(toSup.some((m) => /مشخصات تأیید شد[\s\S]*کد ۲ — مهره M8/.test(m.body.text) && btns(m).some((b) => b.callback_data === `sp:${bid}`)), "تأمین‌کننده: نام و کد، و دکمهٔ «ارسال پیش‌فاکتور»");
  await cb(SC, `sp:${bid}`);
  n = calls.length;
  await sp({ message: { message_id: 901, chat: { id: SC, type: "private" }, document: { file_id: "F2", file_size: 10, file_name: "pf.pdf", mime_type: "application/pdf" } } });
  assert.equal(DB.raw.prepare("SELECT state FROM sp_bundles WHERE id=?").get(bid).state, "proforma");
  assert.ok(sent(n, "sp", EC).some((m) => /پیش‌فاکتور «pf\.pdf» رسید برای:\n• کد ۲ — مهره M8/.test(m.body.text)));
  assert.ok(sent(n, "sp", EC).some((m) => btns(m).some((b) => b.callback_data === `xd:${bid}:ai`)));

  n = calls.length;
  await cb(EC, `xd:${bid}:fn`);
  const warn = lastTo(n, EC);
  assert.match(warn.body.text, /تأیید نهایی هنوز ممکن نیست/);
  assert.ok(btns(warn).some((b) => b.callback_data === `xd:${bid}:rt`) && btns(warn).some((b) => b.callback_data === `xd:${bid}:card`), "راه‌ها: برگرداندن یا کارت و جدول");
  n = calls.length;
  await cb(EC, `xd:${bid}:ai`);
  const cost = lastTo(n, EC);
  assert.match(cost.body.text, /انجام شود؟/, "پیش از مدل تأیید می‌خواهد");
  assert.doesNotMatch(cost.body.text, /هزینه|دلار/, "هزینهٔ کار با مدل به کاربر گفته نمی‌شود");
  assert.ok(btns(cost).some((b) => b.callback_data === `xd:${bid}:ai2`));
  /* سند: قیمت ۳٬۳۰۰ ≠ ۳٬۲۰۰ ❌؛ برند «سازه‌گستر» ≠ «نمونه‌سازان» (ردیف اطلاعاتی) */
  /* شرایطِ سند همان شرایطِ اعلامیِ این گفت‌وگو (آزمون «تأمین‌کنندهٔ واقعی») */
  aiReply = aiOut({ readable: true, currency: "ریال", vat_included: false, ...terms({ delivery: v("۱۴۰۵/۰۸/۱۵"), pay: { value: "۵۰٪ پیش‌پرداخت", sure: true } }),
    lines: [{ key: "L1", found: true, qty: v(50), unit: { value: "عدد", same: true, sure: true }, unit_price: v(3300),
      layers: [{ name: "مشخصات فنی", status: "explicit", seen: "گرید 8.8", sure: true }, { name: "برند", status: "different", seen: "سازه‌گستر", sure: true }] }] });
  n = calls.length;
  await cb(EC, `xd:${bid}:ai2`);
  const card = lastTo(n, EC);
  assert.match(card.body.text, /جدول تطابق با پیش‌فاکتور/);
  assert.match(card.body.text, /✅ مشخصات فنی: گرید 8\.8/);
  assert.match(card.body.text, /❌ قیمت واحد \(ریال، بی ارزش افزوده\): ۳٬۲۰۰ ← سند: ۳٬۳۰۰/);
  assert.match(card.body.text, /❌ برند: نمونه‌سازان ← سند: سازه‌گستر <i>\(اطلاعاتی\)<\/i>/);
  assert.match(card.body.text, /✅ نوع فاکتور: رسمی <i>\(پیش‌فرضِ شرکت\)<\/i>/);
  const priceBtn = btns(card).find((b) => /^xa:/.test(b.callback_data) && /قیمت واحد/.test(b.text));
  assert.ok(priceBtn, "دکمهٔ پذیرشِ همان ردیف");
  assert.ok(btns(card).some((b) => b.callback_data === `xd:${bid}:aa`), "و «پذیرش همه»");
  n = calls.length;
  await cb(EC, priceBtn.callback_data);
  const accepted = lastTo(n, EC);
  assert.match(accepted.body.text, /❌☑️ قیمت واحد/, "نشانهٔ وضعیت می‌ماند و تیک کنارش");
  assert.doesNotMatch(accepted.body.text, /دلار/);
  assert.match(accepted.body.text, /همه‌چیز برای تأیید نهایی آماده است/);
  n = calls.length;
  await cb(EC, `xd:${bid}:fn`);
  assert.equal(DB.raw.prepare("SELECT state FROM sp_bundles WHERE id=?").get(bid).state, "final");
  L = DB.raw.prepare("SELECT * FROM sp_lines WHERE id=?").get(line.id);
  const q = DB.raw.prepare("SELECT * FROM quotes WHERE id=?").get(L.quote_id);
  assert.equal(q.price, 3300, "قیمتِ پیش‌فاکتور");
  assert.equal(q.spec, "مشخصات فنی: گرید 8.8", "لایهٔ افزوده‌ای که سند چیز دیگری گفت و پذیرفته نشد، وارد نمی‌شود");
  assert.ok(sent(n, "sp", SC).some((m) => /🏁 تأیید نهایی شد:\n• کد ۲ — مهره M8/.test(m.body.text)), "تأمین‌کننده: نام و کدِ قلمِ تأییدشده");

  /* فهرست درخواست‌های کارشناس در بات */
  n = calls.length;
  await cb(EC, "xl:r");
  const list = lastTo(n, EC);
  assert.match(list.body.text, /درخواست‌هایی که گفت‌وگو دارند/);
  assert.ok(btns(list).some((b) => b.callback_data === "xr:1"));
});

test("مذاکره: برگشت با توضیح ← اصلاح و ارسال دوباره ← رد با دلیلِ نوشتاری در بات", { skip: SKIP }, async () => {
  const EC = 900;
  const r = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [11], supplier_name: "شرکت سوم", phone: "09120000003", label: "همراه" } });
  const H = { "X-SP-Session": (await call("/sp/login", { body: { k: keyOf(r.data.sms.text), password: passOf(r.data.sms.text) } })).data.session };
  const id = (await call(`/sp/thread/${r.data.thread_id}`, { headers: H })).data.lines[0].id;
  await call(`/sp/thread/${r.data.thread_id}/terms`, { headers: H, body: { dtime: "20", pay: "نقدی", invoice: "رسمی", vat: "ندارد", valid_days: 7 } });
  await call(`/sp/line/${id}`, { method: "PUT", headers: H, body: { price: 99000 } });
  await call(`/sp/line/${id}/ready`, { headers: H, body: { on: true } });
  const b1 = (await call(`/sp/thread/${r.data.thread_id}/submit`, { headers: H, body: {} })).data.bundle_id;
  const ret = await call(`/sp/x/bundle/${b1}/decide`, { headers: EX, body: { action: "return", comment: "قیمت با حمل تا کارگاه باشد." } });
  assert.equal(ret.data.state, "returned");
  const th = (await call(`/sp/thread/${r.data.thread_id}`, { headers: H })).data;
  assert.equal(th.lines[0].state, "returned");
  assert.match(th.msgs.pop().body, /برای اصلاح برگشت خورد:\n• کد ۱ — پیچ آلن M8 فولادی\n💬 قیمت با حمل تا کارگاه باشد/);
  assert.equal((await call(`/sp/line/${id}`, { method: "PUT", headers: H, body: { price: 105000 } })).status, 200, "برگشت‌خورده دوباره قابل ویرایش");
  await call(`/sp/line/${id}/ready`, { headers: H, body: { on: true } });
  const b2 = (await call(`/sp/thread/${r.data.thread_id}/submit`, { headers: H, body: {} })).data.bundle_id;
  assert.notEqual(b2, b1);
  await handleSpUpdate(env, { update_id: 9001, callback_query: { id: "rj", data: `xd:${b2}:rj`, message: { message_id: 1, chat: { id: EC } } } });
  await handleSpUpdate(env, { update_id: 9002, message: { message_id: 9002, chat: { id: EC, type: "private" }, text: "قیمت از بازار بالاتر است." } });
  const b = DB.raw.prepare("SELECT state, comment FROM sp_bundles WHERE id=?").get(b2);
  assert.deepEqual({ ...b }, { state: "rejected", comment: "قیمت از بازار بالاتر است." });
  assert.equal(DB.raw.prepare("SELECT flow_json FROM sp_tg WHERE chat=?").get(String(EC)).flow_json, null, "پرسشِ دلیل بسته شد");
  assert.match(DB.raw.prepare("SELECT body FROM sp_msgs WHERE thread_id=? ORDER BY id DESC LIMIT 1").get(r.data.thread_id).body, /❌ رد شد:\n• کد ۱ — پیچ آلن M8 فولادی\n💬 قیمت از بازار بالاتر است\./);
});

/* initData امضاشده، همان‌طور که تلگرام می‌سازد */
const enc = (s) => new TextEncoder().encode(s);
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function initData(token, user, at = Math.floor(Date.now() / 1000)) {
  const p = new URLSearchParams({ auth_date: String(at), query_id: "q", user: JSON.stringify(user), signature: "sig" });
  const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${k}=${x}`).join("\n");
  const k1 = await crypto.subtle.importKey("raw", enc("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sec = await crypto.subtle.sign("HMAC", k1, enc(token));
  const k2 = await crypto.subtle.importKey("raw", sec, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  p.set("hash", hex(await crypto.subtle.sign("HMAC", k2, enc(dcs))));
  return p.toString();
}

test("مینی‌اپ: initData امضاشده با توکن همان بات؛ دستکاری‌شده یا کهنه پذیرفته نیست؛ پنل کارشناس داخل بات کارشناسان بی کد ورود", { skip: SKIP }, async () => {
  const good = await initData("sptok", { id: 901, first_name: "x" });
  assert.equal((await verifyInitData("sptok", good)).id, 901);
  assert.equal(await verifyInitData("other", good), null, "توکن دیگر");
  assert.equal(await verifyInitData("sptok", good.replace("901", "902")), null, "دستکاری");
  assert.equal(await verifyInitData("sptok", await initData("sptok", { id: 901 }, Math.floor(Date.now() / 1000) - 3 * 86400)), null, "کهنه");
  const me = await call("/sp/me", { headers: { "X-TG-Init": good } });
  assert.equal(me.status, 200, JSON.stringify(me.data));
  assert.equal(me.data.via, "telegram");
  assert.equal(me.data.me.name, "شرکت نمونه");
  const ex = await call("/sp/x/threads", { headers: { "X-TG-Init": await initData("sptok", { id: 900 }) } });
  assert.equal(ex.status, 200, "کارشناسِ وصل‌شده به بات مکاتبات");
  const stranger = await call("/sp/me", { headers: { "X-TG-Init": await initData("sptok", { id: 999 }) } });
  assert.equal(stranger.status, 401);

  /* مینی‌اپِ بات کارشناسان: کارشناسی که گفت‌وگویش به حسابش گره خورده — پنل کارشناس و صفحهٔ مکاتبات */
  const main = await initData("tok", { id: EXPERT_CHAT });
  const pm = await call("/me", { headers: { "X-TG-Init": main } });
  assert.equal(pm.status, 200, JSON.stringify(pm.data));
  assert.equal(pm.data.expert.id, 1);
  assert.equal(pm.data.expert.code, undefined, "کد ورود به مینی‌اپ برنمی‌گردد");
  assert.equal((await call("/tray?full=1", { headers: { "X-TG-Init": main } })).status, 200, "کارتابل پنل کارشناس");
  assert.equal((await call("/sp/x/threads", { headers: { "X-TG-Init": main } })).status, 200, "صفحهٔ مکاتبات از همان مینی‌اپ");
  assert.equal((await call("/me", { headers: { "X-TG-Init": await initData("tok", { id: 4242 }) } })).status, 401, "حسابِ وصل‌نشده");
  assert.equal((await call("/me", { headers: { "X-TG-Init": await initData("sptok", { id: EXPERT_CHAT }) } })).status, 401, "امضای بات دیگر برای همان شناسه");
});

test("«📨 ارسال» از «بررسی سوابق» برای همهٔ کارشناسان؛ پیامکِ شبیه‌سازی‌شده در بات مکاتبات، نه در بات کارشناسان", { skip: SKIP }, async () => {
  const isMenu = (c) => !!(c.body.reply_markup && c.body.reply_markup.keyboard);
  const press = async (data, mid = 700) => {
    const n = calls.length;
    await handleUpdate(env, { callback_query: { id: `m${n}`, data, message: { message_id: mid, chat: { id: EXPERT_CHAT } } } });
    const mine = since(n).filter((c) => c.bot === "main");
    const msgs = mine.filter((c) => (c.method === "sendMessage" || c.method === "editMessageText") && !isMenu(c));
    const last = msgs[msgs.length - 1];
    const ackCall = mine.find((c) => c.method === "answerCallbackQuery");
    return { n, text: last ? last.body.text : "", kb: last && last.body.reply_markup ? last.body.reply_markup.inline_keyboard : [], ack: ackCall ? ackCall.body : null };
  };
  const btn = (kb, t) => { const b = kb.flat().find((x) => x.text.includes(t)); return b && (b.callback_data || b.url || b.copy_text); };
  const flowOf = (kb) => /hx:(\d+):t:/.exec(JSON.stringify(kb))[1];
  /** پاسخِ متنیِ کارشناس در بات کارشناسان (گامِ پرسیدنی) و آخرین پیامِ بات */
  const say = async (text) => {
    const n = calls.length;
    await handleUpdate(env, { message: { message_id: 800 + n, chat: { id: EXPERT_CHAT, type: "private" }, text } });
    const msgs = since(n).filter((c) => c.bot === "main" && (c.method === "sendMessage" || c.method === "editMessageText") && !isMenu(c));
    const last = msgs[msgs.length - 1];
    return { n, text: last ? last.body.text : "", kb: last && last.body.reply_markup ? last.body.reply_markup.inline_keyboard : [] };
  };

  /* از مهر ۱۴۰۵ برای همهٔ کارشناسان، بی /azmayesh */
  const sel0 = await press("hs:a:1");
  const card0 = await press(`hv:${flowOf(sel0.kb)}:11:h:0`);
  assert.match(card0.text, /سوابق «پیچ آلن M8 فولادی»/);
  assert.ok(btn(card0.kb, "ارسال به تأمین‌کننده"), "کارتِ قلمِ سوابق «📨 ارسال» دارد");

  const az = calls.length;
  await handleUpdate(env, { message: { message_id: 1, chat: { id: EXPERT_CHAT, type: "private" }, text: "/azmayesh" } });
  assert.match(sent(az, "main", EXPERT_CHAT).pop().body.text, /برای همهٔ کارشناسان روشن است/);
  const smart = await press("sg:50:t:0:7:11");
  assert.ok(btn(smart.kb, "کپی پیام"));
  assert.ok(!btn(smart.kb, "ارسال به تأمین‌کننده"), "جستجوی هوشمند دیگر «ارسال» ندارد");
  const legacy = await press("spx:50:0:7:11");
  assert.match(legacy.ack.text, /بررسی سوابق/, "دکمهٔ قدیمیِ جستجو راه تازه را نشان می‌دهد");

  const sel = await press("hs:a:1");
  const fid = flowOf(sel.kb);
  const card = await press(`hv:${fid}:11:h:0`);
  const hz = btn(card.kb, "ارسال به تأمین‌کننده");
  assert.equal(hz, `hz:${fid}:11:h`);
  const sup = await press(hz);
  assert.match(sup.text, /ارسال استعلام<\/b> — «پیچ آلن M8 فولادی»/);
  assert.equal(btn(sup.kb, "بازگشت به کارت قلم"), `hv:${fid}:11:h:0`);
  assert.ok(!btn(sup.kb, "فرضی"), "گزینهٔ «🧪 تأمین‌کنندهٔ فرضی» برداشته شد");
  /* دکمهٔ «sd»ِ پیام‌های قدیمی: هشدار و برگشت به انتخابِ تأمین‌کننده، نه ارسال */
  const sf = /spf:(\d+):sn:0/.exec(JSON.stringify(sup.kb))[1];
  const old = await press(`spf:${sf}:sd:0`);
  assert.equal(old.ack.show_alert, true);
  assert.match(old.ack.text, /برداشته شده/);
  assert.match(old.text, /به کدام تأمین‌کننده؟/);
  /* «✏️ تأمین‌کنندهٔ دیگر»: نامش را می‌نویسد ← قالب ← شمارهٔ برچسب‌خورده‌اش ← تأیید */
  const ask = await press(btn(sup.kb, "تأمین‌کنندهٔ دیگر"));
  assert.match(ask.text, /نام تأمین‌کننده را بنویسید/);
  assert.match((await say("0912 123 4567")).text, /نه شماره/, "شماره به‌جای نام پذیرفته نیست");
  const tpl = await say(TS.supplier_name);
  assert.match(tpl.text, /پیام برای <b>پیچ و مهرهٔ آزمون<\/b>[\s\S]*کدام قالب؟/);
  const pick = await press(btn(tpl.kb, "رسمی"));
  assert.match(pick.text, /به کدام شماره؟/);
  const conf = await press(btn(pick.kb, `${TS.phone} (${TS.label})`));
  /* قالب با همان پرکنندهٔ «✉️ پیام اول» (msg-fill.mjs) پر می‌شود — مقدار با رقمِ فارسی */
  assert.match(conf.text, /ارسال به پیچ و مهرهٔ آزمون[\s\S]*09120000001 \(فروش\)[\s\S]*سلام پیچ و مهرهٔ آزمون؛ برای پیچ آلن M8 فولادی به مقدار ۱۰۰ عدد/);
  const done = await press(btn(conf.kb, "ارسال"));
  assert.match(done.text, /فرستاده شد<\/b> — استعلام «پیچ آلن M8 فولادی»/);
  assert.match(done.text, /همین الان در «بات مکاتبات» برایتان آمد/);
  assert.doesNotMatch(done.text, /رمز ورود/, "متنِ پیامک (با رمز) در بات کارشناسان نمی‌آید");
  assert.equal(btn(done.kb, "بات مکاتبات"), "https://t.me/AriaSupplierBot");
  assert.equal(btn(done.kb, "صفحهٔ مکاتبات"), "https://site.test/tamin-poshtibani/correspond");
  assert.equal(btn(done.kb, "بازگشت به کارت قلم"), `hv:${fid}:11:h:0`);
  const sms = sent(done.n, "sp", 900).find((c) => /پیامک شبیه‌سازی‌شده/.test(c.body.text));
  assert.ok(sms, "پیامکِ شبیه‌سازی‌شده در بات مکاتباتِ همین کارشناس");
  assert.match(btns(sms).find((b) => /پنل تأمین‌کننده/.test(b.text)).url, /^https:\/\/site\.test\/tamin-poshtibani\/supplier#k=/);
  assert.match(btns(sms).find((b) => /بات تأمین‌کننده/.test(b.text)).url, /^https:\/\/t\.me\/AriaSupplierBot\?start=s/);
  const latest = /رمز ورود: (\d{6})/.exec(sms.body.text)[1];
  assert.equal((await call("/sp/login", { body: { k: S.tsK, password: latest } })).status, 200, "رمزِ همین پیامک");
  assert.equal((await call("/sp/login", { body: { k: S.tsK, password: S.tsPass } })).status, 200, "و رمزِ پیامک‌های قبلی هم هنوز");
  S.tsLatest = latest;
});

test("کارشناسی که بات مکاتبات را وصل نکرده: پیامک با لینکِ اتصال نگه داشته و بعد از اتصال همان‌جا نشان داده می‌شود", { skip: SKIP }, async () => {
  const EX2 = { "X-Expert-Code": "9002" };
  const r = await call("/sp/x/send", { headers: EX2, body: { assignment_id: 2, item_ids: [21], supplier_name: "شرکت چهارم", phone: "09120000004", label: "دفتر" } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let n = calls.length;
  const rs = await call("/sp/resend", { body: { k: keyOf(r.data.sms.text) } });
  assert.match(rs.data.note, /بعد از اتصالِ کارشناس/);
  const pointer = sent(n, "main", EXPERT2_CHAT)[0];
  assert.ok(pointer, "بات کارشناسان فقط خبر می‌دهد");
  assert.doesNotMatch(pointer.body.text, /رمز ورود/, "بی متنِ پیامک");
  const url = btns(pointer).find((b) => /بات مکاتبات/.test(b.text)).url;
  const token = url.split("start=")[1];
  assert.ok(DB.raw.prepare("SELECT payload FROM sp_links WHERE token=?").get(token).payload, "پیامک منتظرِ اتصال");
  n = calls.length;
  await handleSpUpdate(env, { update_id: 7001, message: { message_id: 70, chat: { id: 902, type: "private" }, text: `/start ${token}` } });
  const got = sent(n, "sp", 902).find((c) => /پیامک شبیه‌سازی‌شده/.test(c.body.text));
  assert.ok(got && /رمز ورود: \d{6}/.test(got.body.text), "بعد از اتصال، پیامک همان‌جا");
  assert.equal(DB.raw.prepare("SELECT payload FROM sp_links WHERE token=?").get(token).payload, null, "و از جدول پاک شد");
});

test("یک گفت‌وگو، دو نقش: کارشناس همان حساب را تأمین‌کنندهٔ آزمون هم می‌کند؛ هشدارِ نقشِ دیگر، «🔁»، و خروجی که نقش کارشناس را نگه می‌دارد", { skip: SKIP }, async () => {
  const EC = 900;
  const txt = (text) => handleSpUpdate(env, { update_id: 8000 + calls.length, message: { message_id: 800 + calls.length, chat: { id: EC, type: "private" }, text } });
  const tg = () => DB.raw.prepare("SELECT role, expert_id, phone_id, focus FROM sp_tg WHERE chat=?").get(String(EC));
  const tsPhone = DB.raw.prepare("SELECT id FROM sp_phones WHERE k=?").get(S.tsK).id;

  await txt(`/start s${S.tsK}`);
  assert.deepEqual({ ...tg(), focus: undefined }, { role: "p", expert_id: 1, phone_id: null, focus: undefined }, "منتظر رمز؛ هویتِ کارشناس می‌ماند");
  let n = calls.length;
  await txt("📋 لیست درخواست‌ها");
  assert.equal(tg().role, "e", "دکمهٔ منوی کارشناس وسطِ ورود: برگشت به نقش کارشناس، نه «رمز اشتباه»");
  assert.ok(sent(n, "sp", EC).some((c) => /درخواست‌هایی که گفت‌وگو دارند/.test(c.body.text)));

  await txt(`/start s${S.tsK}`);
  n = calls.length;
  await txt(S.tsLatest);
  assert.deepEqual({ ...tg(), focus: undefined }, { role: "s", expert_id: 1, phone_id: tsPhone, focus: undefined });
  const menu = sent(n, "sp", EC).find((c) => c.body.reply_markup && c.body.reply_markup.keyboard);
  assert.ok(menu.body.reply_markup.keyboard.flat().some((b) => b.text === "🔁 نقش کارشناس"), "دکمهٔ عوض کردن نقش");

  /* پیامِ تأمین‌کنندهٔ آزمون (همین گفت‌وگو) ← هشدار برای نقشِ کارشناسِ همین گفت‌وگو */
  n = calls.length;
  await txt("سلام از طرف تأمین‌کننده");
  const alert = sent(n, "sp", EC).find((c) => /🔔/.test(c.body.text));
  assert.match(alert.body.text, /\(نقش کارشناس\)/);
  assert.equal(btns(alert)[0].callback_data, `go:${S.th}:e`);
  await handleSpUpdate(env, { update_id: 8500, callback_query: { id: "sw", data: `go:${S.th}:e`, message: { message_id: 1, chat: { id: EC } } } });
  assert.deepEqual([tg().role, tg().focus], ["e", S.th], "«رفتن به این گفت‌وگو» نقش را هم عوض کرد");
  await txt("🔁 نقش تأمین‌کننده");
  assert.equal(tg().role, "s");

  n = calls.length;
  await txt("🚪 خروج");
  assert.deepEqual({ ...tg(), focus: undefined }, { role: "e", expert_id: 1, phone_id: null, focus: undefined }, "خروجِ تأمین‌کننده؛ کارشناس می‌ماند");
  assert.ok(sent(n, "sp", EC).some((c) => c.body.reply_markup && c.body.reply_markup.keyboard && c.body.reply_markup.keyboard[0][0].text === "📋 لیست درخواست‌ها"), "منوی کارشناس برمی‌گردد");
  assert.equal((await call("/sp/login", { body: { k: S.tsK, password: S.tsLatest } })).status, 401, "رمزهای پیامک باطل شد");
});

test("تب استعلامات پنل کارشناس: ورودِ دستیِ هر خانه با منبعِ ثبت‌شده؛ جایگزینیِ مقدارِ تأمین‌کننده علت می‌خواهد و مقدارِ قبلی می‌ماند", { skip: SKIP }, async () => {
  const q = DB.raw.prepare("SELECT * FROM quotes WHERE origin='supplier' ORDER BY id LIMIT 1").get();
  /* منبعِ خانه‌های بسته (quote-src.js) */
  const sm = JSON.parse(q.src_json || "{}");
  assert.equal(sm.price && sm.price.s, "bundle", "قیمت از بستهٔ پنلِ تأمین‌کننده");
  /* جایگزینیِ قیمتِ تأمین‌کننده بی علت نه */
  const noWhy = await call(`/quotes/${q.id}`, { method: "PUT", headers: EX, body: { price: 1234 } });
  assert.equal(noWhy.status, 422);
  assert.deepEqual(noWhy.data.need_reason, ["price"]);
  const ok = await call(`/quotes/${q.id}`, { method: "PUT", headers: EX, body: { price: 1234, reason: "تخفیفِ تلفنی، نامه دارد" } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const row = DB.raw.prepare("SELECT price, saved, src_json FROM quotes WHERE id=?").get(q.id);
  assert.equal(row.price, 1234);
  assert.equal(row.saved, 0, "هر ویرایش ثبت موقت را برمی‌دارد");
  const ps = JSON.parse(row.src_json).price;
  assert.equal(ps.s, "manual");
  assert.deepEqual(ps.prev, { v: q.price, s: "bundle" }, "مقدار و منبعِ قبلی");
  const ed = DB.raw.prepare("SELECT * FROM quote_edits WHERE quote_id=? ORDER BY id DESC LIMIT 1").get(q.id);
  assert.equal(ed.reason, "تخفیفِ تلفنی، نامه دارد");
  assert.equal(JSON.parse(ed.fields_json).price.src, "bundle");
  assert.ok(ok.data.quotes.find((x) => x.id === q.id).src.price.prev, "پاسخ منبع و مقدارِ قبلی را برای پنل دارد");
  /* نامِ تأمین‌کننده و قلمِ خط دستی عوض نمی‌شوند */
  const many = await call(`/quotes/${q.id}`, { method: "PUT", headers: EX, body: { item_id: 12, reason: "x y z" } });
  assert.equal(many.status, 403);
  assert.deepEqual(many.data.locked, ["item_id"]);
  assert.equal((await call(`/quotes/${q.id}`, { method: "PUT", headers: EX, body: { final: 1 } })).status, 200, "تیک تأیید نهایی");
  assert.equal((await call(`/quotes/${q.id}`, { method: "PUT", headers: EX, body: { save: true } })).status, 200, "خطِ کامل: ثبت موقت");
  /* خطِ دستیِ تازه با خانه‌هایش: منبع «دستی»، واحد و مقدارِ نیامده «خواستهٔ درخواست» */
  const created = await call("/quotes", { headers: EX, body: { assignment_id: 1, item_ids: [12], supplier_name: "تأمین‌کنندهٔ دستی", price: 999, spec: "دستی" } });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const c = DB.raw.prepare("SELECT price, qty, unit, spec, src_json FROM quotes WHERE id=?").get(created.data.id);
  assert.deepEqual([c.price, c.qty, c.unit, c.spec], [999, 50, "عدد", "دستی"]);
  const cs = JSON.parse(c.src_json);
  assert.deepEqual([cs.price.s, cs.spec.s, cs.qty.s, cs.unit.s, cs.invoice.s], ["manual", "manual", "req", "req", "def"]);
  /* خانهٔ دستی با خانهٔ دستیِ دیگر: بی علت */
  assert.equal((await call(`/quotes/${created.data.id}`, { method: "PUT", headers: EX, body: { price: 950 } })).status, 200);
  const save = await call(`/quotes/${created.data.id}`, { method: "PUT", headers: EX, body: { save: true } });
  assert.equal(save.status, 422, "ثبت موقت فقط با فیلدهای اجباریِ پر");
  assert.ok((save.data.missing || []).includes("dtime"));
  /* شرایطِ فاکتور روی خط‌های دیگرِ همان تأمین‌کننده هم می‌نشیند، جز خانه‌ای که مقدارِ بیرونی دارد */
  const two = await call("/quotes", { headers: EX, body: { assignment_id: 1, item_ids: [11], supplier_name: "تأمین‌کنندهٔ دستی", price: 500 } });
  assert.equal(two.status, 200, JSON.stringify(two.data));
  const sync = await call(`/quotes/${created.data.id}`, { method: "PUT", headers: EX, body: { pay: "نقدی" } });
  assert.equal(sync.status, 200);
  assert.equal(sync.data.synced, 1);
  assert.equal(DB.raw.prepare("SELECT pay FROM quotes WHERE id=?").get(two.data.id).pay, "نقدی");
});

test("خروج: رمز باطل؛ ورود دوباره فقط با رمز تازه؛ پنج رمز اشتباه ← قفل", { skip: SKIP }, async () => {
  const H = { "X-SP-Session": S.realSess };
  assert.equal((await call("/sp/logout", { headers: H, body: {} })).status, 200);
  assert.equal((await call("/sp/me", { headers: H })).status, 401, "نشست باطل");
  const r = await call("/sp/login", { body: { k: S.realK, password: "123456" } });
  assert.equal(r.status, 401);
  assert.match(r.data.error, /رمز فعالی/);
  for (let i = 0; i < 3; i++) await call("/sp/login", { body: { k: S.realK, password: "123456" } });
  const locked = await call("/sp/login", { body: { k: S.realK, password: "123456" } });
  assert.equal(locked.status, 429);
  const still = await call("/sp/login", { body: { k: S.realK, password: "123456" } });
  assert.equal(still.status, 429, "تا ۱۵ دقیقه بسته");
});

test("«📄 پیش‌فاکتور +» در پنل وب: مشخصات و پیش‌فاکتور با هم — بسته یک‌راست «پیش‌فاکتور رسید»؛ خوانش و تأیید نهایی بی مرحلهٔ تأیید", { skip: SKIP }, async () => {
  const r = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [12], supplier_name: "شرکت ششم", phone: "09120000006", label: "فروش" } });
  const H = { "X-SP-Session": (await call("/sp/login", { body: { k: keyOf(r.data.sms.text), password: passOf(r.data.sms.text) } })).data.session };
  const th = r.data.thread_id;
  const id = (await call(`/sp/thread/${th}`, { headers: H })).data.lines[0].id;
  await call(`/sp/line/${id}`, { method: "PUT", headers: H, body: { qty: 50, price: 2900 } });
  await call(`/sp/thread/${th}/terms`, { headers: H, body: { dtime: "5", pay: "نقدی", invoice: "رسمی", vat: "دارد", valid_days: 7 } });
  assert.equal((await call(`/sp/line/${id}/ready`, { headers: H, body: { on: true } })).status, 200);
  /* شرطی بعد از «آماده» پاک شد: ارسال نمی‌شود و فایلِ انبارشده برداشته می‌شود */
  await call(`/sp/thread/${th}/terms`, { headers: H, body: { vat: "" } });
  let n = calls.length;
  const no = await call(`/sp/thread/${th}/submit-pf?ids=${id}&filename=pf6.pdf`, { headers: { ...H, "Content-Type": "application/pdf" }, raw: "PDF" });
  assert.equal(no.status, 422);
  assert.match(no.data.error, /شرایط فاکتور کامل نیست: ارزش افزوده/);
  assert.ok(since(n).some((c) => c.bot === "store" && c.method === "DELETE"), "فایلِ بی‌صاحب در انبار نمی‌ماند");
  await call(`/sp/thread/${th}/terms`, { headers: H, body: { vat: "دارد" } });
  const pdf = await readFile(new URL("./fixtures/supplier-upload.pdf", import.meta.url));
  const sub = await call(`/sp/thread/${th}/submit-pf?ids=${id}&filename=pf6.pdf`, { headers: { ...H, "Content-Type": "application/pdf" }, raw: pdf });
  assert.equal(sub.status, 200, JSON.stringify(sub.data));
  assert.deepEqual(Buffer.from(calls.filter(c => c.bot === "store" && c.method === "POST").at(-1).bytes), pdf);
  assert.equal(sub.data.state, "proforma");
  const b = DB.raw.prepare("SELECT * FROM sp_bundles WHERE id=?").get(sub.data.bundle_id);
  assert.deepEqual([b.state, b.pf_name], ["proforma", "pf6.pdf"]);
  await checkAttachment(`/sp/bundle/${b.id}/pf-url`, H, "pf6.pdf", pdf);
  assert.equal(DB.raw.prepare("SELECT state FROM sp_lines WHERE id=?").get(id).state, "proforma");
  const ev = (await call(`/sp/thread/${th}`, { headers: EX })).data.msgs.filter((m) => m.kind === "event").pop();
  assert.match(ev.body, /مشخصات ۱ قلم برای بررسی فرستاده شد همراه با پیش‌فاکتور «pf6\.pdf»/);
  assert.equal(ev.meta.pf, "pf6.pdf");
  assert.equal((await call(`/sp/x/bundle/${b.id}/decide`, { headers: EX, body: { action: "approve" } })).status, 409, "مرحلهٔ «تأیید و درخواست پیش‌فاکتور» لازم نیست");
  aiReply = aiOut({ readable: true, currency: "ریال", vat_included: false, ...terms({ delivery: v("5") }),
    lines: [{ key: "L1", found: true, qty: v(50), unit: { value: "عدد", same: true, sure: true }, unit_price: v(2900), layers: [{ name: "مشخصات فنی", status: "explicit", seen: "گرید 8.8", sure: true }] }] });
  assert.equal((await call(`/sp/x/bundle/${b.id}/ai`, { headers: EX, body: { confirm: true } })).status, 200);
  const fin = await call(`/sp/x/bundle/${b.id}/decide`, { headers: EX, body: { action: "final" } });
  assert.equal(fin.status, 200, JSON.stringify(fin.data));
  const q = DB.raw.prepare("SELECT * FROM quotes WHERE id=?").get(fin.data.quote_ids[0]);
  assert.deepEqual([q.price, q.dtime, q.saved, q.final], [2900, "5", 1, 1]);
  assert.equal(DB.raw.prepare("SELECT source FROM proformas WHERE assignment_id=1 AND supplier_name='شرکت ششم'").get().source, "supplier");
});

test("تأیید نهایی با فیلدِ اجباریِ خالی (کارشناس «نیامده» را تیک زد): خط استعلام می‌آید ولی «ثبت موقت» و «تأیید نهایی» نمی‌خورد", { skip: SKIP }, async () => {
  const r = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [11], supplier_name: "شرکت هفتم", phone: "09120000007", label: "فروش" } });
  const H = { "X-SP-Session": (await call("/sp/login", { body: { k: keyOf(r.data.sms.text), password: passOf(r.data.sms.text) } })).data.session };
  const th = r.data.thread_id;
  const id = (await call(`/sp/thread/${th}`, { headers: H })).data.lines[0].id;
  await call(`/sp/thread/${th}/terms`, { headers: H, body: { dtime: "7", pay: "نقدی", invoice: "رسمی", vat: "دارد", valid_days: 7 } });
  await call(`/sp/line/${id}`, { method: "PUT", headers: H, body: { price: 12000 } });
  await call(`/sp/line/${id}/ready`, { headers: H, body: { on: true } });
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=", "base64");
  const upload = await call(`/sp/thread/${th}/submit-pf?ids=${id}&filename=pf7.png`, { headers: { ...H, "Content-Type": "image/png" }, raw: png });
  assert.equal(upload.status, 200);
  const bid = upload.data.bundle_id;
  assert.deepEqual(Buffer.from(calls.filter(c => c.bot === "store" && c.method === "POST").at(-1).bytes), png);
  assert.equal(DB.raw.prepare("SELECT pf_mime FROM sp_bundles WHERE id=?").get(bid).pf_mime, "image/png");
  aiReply = aiOut({ readable: true, currency: "ریال", ...terms({ delivery: v(null, true) }),
    lines: [{ key: "L1", found: true, qty: v(100), unit: { value: "عدد", same: true, sure: true }, unit_price: v(12000),
      layers: [{ name: "اندازه", status: "explicit", sure: true }, { name: "جنس", status: "missing", sure: true }] }] });
  await call(`/sp/x/bundle/${bid}/ai`, { headers: EX, body: { confirm: true } });
  const bx = (await call(`/sp/thread/${th}`, { headers: EX })).data.bundles.find((x) => x.id === bid);
  assert.deepEqual(bx.ai.header.find((x) => x.key === "dtime").status, "none", "⚪ مطمئن است که زمان تحویل نیامده");
  assert.equal(bx.ai.lines[0].rows.find((x) => x.key === "L:جنس").status, "none");
  const all = await call(`/sp/x/bundle/${bid}/accept`, { headers: EX, body: { all: true } });
  assert.equal(all.data.ready, true);
  assert.deepEqual(all.data.gaps, ["«زمان تحویل»"]);
  const fin = await call(`/sp/x/bundle/${bid}/decide`, { headers: EX, body: { action: "final" } });
  assert.deepEqual(fin.data.gaps, ["«زمان تحویل»"]);
  const q = DB.raw.prepare("SELECT * FROM quotes WHERE id=?").get(fin.data.quote_ids[0]);
  assert.deepEqual([q.dtime, q.saved, q.final, q.price], [null, 0, 0, 12000], "زمانِ تحویلی که سند نگفت از اعلامِ تأمین‌کننده پر نمی‌شود");
  assert.equal(q.spec, "نوع قلم: پیچ، اندازه: M8", "«جنس» که سند نگفت در مشخصات نیست");
});

test("«🧹 پاک کردن گفت‌وگو»: پیام‌ها از صفحهٔ همان طرف می‌روند، در دیتابیس و پیش طرفِ دیگر می‌مانند؛ پیامِ تازه دوباره دیده می‌شود", { skip: SKIP }, async () => {
  const r = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [12], supplier_name: "شرکت هشتم", phone: "09120000008", label: "فروش", text: "سلام" } });
  const H = { "X-SP-Session": (await call("/sp/login", { body: { k: keyOf(r.data.sms.text), password: passOf(r.data.sms.text) } })).data.session };
  const th = r.data.thread_id;
  await call(`/sp/thread/${th}/msg`, { headers: H, body: { text: "پیامِ قدیمیِ تأمین‌کننده" } });
  const before = DB.raw.prepare("SELECT COUNT(*) AS c FROM sp_msgs WHERE thread_id=?").get(th).c;
  const c = await call(`/sp/thread/${th}/clear`, { headers: H, body: {} });
  assert.equal(c.status, 200);
  assert.equal((await call(`/sp/thread/${th}`, { headers: H })).data.msgs.length, 0, "صفحهٔ تأمین‌کننده خالی");
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS c FROM sp_msgs WHERE thread_id=?").get(th).c, before, "چیزی از دیتابیس پاک نشد");
  assert.equal((await call(`/sp/thread/${th}`, { headers: EX })).data.msgs.length, before, "کارشناس همه را می‌بیند");
  assert.equal((await call(`/sp/poll?t=${th}&since=0`, { headers: H })).data.msgs.length, 0, "نظرسنجی هم پاک‌شده‌ها را برنمی‌گرداند");
  await call(`/sp/thread/${th}/msg`, { headers: EX, body: { text: "پیامِ تازهٔ کارشناس" } });
  const after = (await call(`/sp/thread/${th}`, { headers: H })).data.msgs;
  assert.deepEqual(after.map((m) => m.body), ["پیامِ تازهٔ کارشناس"], "پیامِ بعد از پاک کردن دیده می‌شود");
  assert.equal((await call(`/sp/thread/${th}/clear`, { headers: EX, body: {} })).status, 200);
  assert.equal((await call(`/sp/thread/${th}`, { headers: EX })).data.msgs.length, 0, "کارشناس هم صفحهٔ خودش را پاک می‌کند");
  assert.equal((await call(`/sp/thread/${th}`, { headers: H })).data.msgs.length, 1, "و صفحهٔ تأمین‌کننده دست نمی‌خورد");
});

test("بات تأمین‌کننده: شرایط فاکتور گام‌به‌گام (نوشتن و دکمه)، «📤 ارسال» همراه با پیش‌فاکتور، و «🧹 پاک کردن گفت‌وگو»", { skip: SKIP }, async () => {
  const C9 = 909;
  const r = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [12], supplier_name: "شرکت نهم", phone: "09120000009", label: "فروش" } });
  const sp = async (u) => { await handleSpUpdate(env, { update_id: 20000 + calls.length, ...u }); };
  const cb = (data) => sp({ callback_query: { id: `n${calls.length}`, data, message: { message_id: 1, chat: { id: C9 } } } });
  const txt = (text, extra) => sp({ message: { message_id: 7000 + calls.length, chat: { id: C9, type: "private" }, text, ...(extra || {}) } });
  const lastTo = (n) => shown(n, "sp", C9).pop();
  await txt(`/start s${keyOf(r.data.sms.text)}`);
  await txt(passOf(r.data.sms.text));
  const th = r.data.thread_id;
  const line = DB.raw.prepare("SELECT id FROM sp_lines WHERE thread_id=?").get(th).id;
  let n = calls.length;
  await cb(`si:${line}`);
  const card = lastTo(n);
  assert.match(card.body.text, /📦 <b>مقدار، واحد و قیمت<\/b>[\s\S]*🧾 <b>شرایط فاکتور<\/b>[\s\S]*🔒 <b>نوع قلم و لایه‌های ویژگی<\/b>/, "کارت قلم در سه بخش");
  assert.doesNotMatch(card.body.text, /مشخصات کارشناس|برای مذاکره در گفت‌وگو/, "توضیحِ «مشخصات کارشناس — قفل» برداشته شد");
  assert.ok(btns(card).some((b) => b.callback_data === `tk:${line}:d`) && btns(card).some((b) => b.callback_data === `tk:${line}:p`));
  await cb(`sv:${line}:qd`);
  n = calls.length;
  await txt("2,900");
  assert.match(lastTo(n).body.text, /زمان تحویل<\/b> را بنویسید/, "بعد از قیمت، خودش شرطِ فاکتور را می‌پرسد");
  n = calls.length;
  await txt("فوری");
  assert.match(lastTo(n).body.text, /تاریخ شمسی/, "قالبِ نادرست");
  n = calls.length;
  await txt("۱۰");
  const payAsk = lastTo(n);
  assert.match(payAsk.body.text, /شرایط تسویه<\/b> را انتخاب کنید/);
  await cb(btns(payAsk).find((b) => b.text === "نقدی").callback_data);
  n = calls.length;
  await cb(`tv:${line}:i:0`);
  await cb(`tv:${line}:v:0`);
  assert.deepEqual(JSON.parse(DB.raw.prepare("SELECT terms_json FROM sp_lines WHERE id=?").get(line).terms_json), { dtime: "10", pay: "نقدی", invoice: "رسمی", vat: "دارد" });
  assert.equal(DB.raw.prepare("SELECT terms_json FROM sp_threads WHERE id=?").get(th).terms_json, null, "شرایط روی خود قلم است، نه مشترکِ گفت‌وگو");
  /* فاز ۴: «اعتبار پیش‌فاکتور» هم اجباری است — بات همان را می‌پرسد */
  assert.match(lastTo(n).body.text, /اعتبار پیش‌فاکتور<\/b> را به روز بنویسید/);
  n = calls.length;
  await txt("۰");
  assert.match(lastTo(n).body.text, /دست‌کم ۱/, "اعتبارِ صفر روز نه");
  n = calls.length;
  await txt("۷");
  assert.match(lastTo(n).body.text, /همه‌چیز پر است/);
  await cb(`sr:${line}:1`);
  await cb(`ss:${th}`);
  n = calls.length;
  await cb(`sq:${th}:pf`);
  assert.match(lastTo(n).body.text, /فایل پیش‌فاکتور را بفرستید/);
  await sp({ message: { message_id: 7999, chat: { id: C9, type: "private" }, document: { file_id: "F9", file_size: 10, file_name: "pf9.pdf", mime_type: "application/pdf" } } });
  const b = DB.raw.prepare("SELECT * FROM sp_bundles WHERE thread_id=? ORDER BY id DESC LIMIT 1").get(th);
  assert.deepEqual([b.state, b.pf_name], ["proforma", "pf9.pdf"], "مشخصات و پیش‌فاکتور یک‌جا از بات");
  /* پاک کردن گفت‌وگو از بات: می‌پرسد، بعد فقط صفحهٔ همین طرف */
  n = calls.length;
  await cb(`cc:${th}`);
  assert.match(lastTo(n).body.text, /پاک شود؟/);
  n = calls.length;
  await cb(`cc:${th}:y`);
  assert.ok(DB.raw.prepare("SELECT s_clear FROM sp_threads WHERE id=?").get(th).s_clear > 0);
  assert.ok(since(n).some((c) => c.bot === "sp" && c.method === "deleteMessages"), "پیام‌های تلگرامِ صفحه پاک شد");
  assert.ok(sent(n, "sp", C9).some((c) => /هنوز پیامی نیست/.test(c.body.text)), "تاریخچهٔ همین طرف از این به بعد خالی");
});

test("بات تأمین‌کننده: «📝 پر کردن اطلاعات» — پرسش‌های نوبتی با «⏭»، پیامِ پرسشِ قبلی پاک می‌شود، پایان با «آمادهٔ ارسال»", { skip: SKIP }, async () => {
  const C10 = 910;
  const r = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [12], supplier_name: "شرکت دهم", phone: "09120000010", label: "فروش" } });
  const sp = async (u) => { await handleSpUpdate(env, { update_id: 21000 + calls.length, ...u }); };
  const cb = (data) => sp({ callback_query: { id: `w${calls.length}`, data, message: { message_id: 1, chat: { id: C10 } } } });
  const txt = (text) => sp({ message: { message_id: 7500 + calls.length, chat: { id: C10, type: "private" }, text } });
  const lastTo = (n) => shown(n, "sp", C10).pop();
  await txt(`/start s${keyOf(r.data.sms.text)}`);
  await txt(passOf(r.data.sms.text));
  const th = r.data.thread_id;
  const line = DB.raw.prepare("SELECT id FROM sp_lines WHERE thread_id=?").get(th).id;
  let n = calls.length;
  await cb(`si:${line}`);
  /* آبان ۱۴۰۵: «📝 فرم کامل» (مینی‌اپ با فیلدها) کنارِ «🪜 گام‌به‌گام» */
  assert.ok(btns(lastTo(n)).some((b) => b.callback_data === `wz:${line}` && /گام‌به‌گام/.test(b.text)), "کارت قلم دکمهٔ «🪜 گام‌به‌گام» دارد");
  assert.ok(btns(lastTo(n)).some((b) => b.web_app && /form=1&line=/.test(b.web_app.url) && /فرم کامل/.test(b.text)), "و «📝 فرم کامل» در مینی‌اپ");
  const n0 = calls.length;
  await cb(`wz:${line}`);
  const q1 = lastTo(n0);
  /* مقدار و واحدِ این قلم 🔒 است (فاز ۴)، پس گامِ اول قیمت واحد است */
  assert.match(q1.body.text, /پر کردن اطلاعات<\/b> — گام ۱ از ۸/, "گام اول با شمارش: قیمت، پنج شرطِ فاکتور، توضیح، پیوست");
  assert.match(q1.body.text, /ریال و بدون ارزش افزوده/, "اول قیمت واحد (مقدار و واحد قفل‌اند)");
  assert.ok(btns(q1).some((b) => b.callback_data === `si:${line}`), "و انصراف");
  n = calls.length;
  await txt("2,900");
  const q3 = lastTo(n);
  assert.match(q3.body.text, /ذخیره شد[\s\S]*گام ۲ از ۸[\s\S]*زمان تحویل<\/b> را بنویسید/, "بعد شرایطِ خالیِ فاکتور");
  assert.ok(since(n).some((c) => c.bot === "sp" && c.method === "deleteMessage"), "پیامِ پرسشِ قبلی پاک شد");
  assert.ok(btns(q3).some((b) => b.callback_data === `wz:${line}:s` && /⏭/.test(b.text)), "دکمهٔ ⏭ رد شدن");
  n = calls.length;
  await txt("۱۰");
  const payAsk = lastTo(n);
  assert.match(payAsk.body.text, /شرایط تسویه<\/b> را انتخاب کنید/);
  await cb(btns(payAsk).find((b) => b.text === "نقدی").callback_data);
  await cb(`tv:${line}:i:0`);
  n = calls.length;
  await cb(`tv:${line}:v:0`);
  assert.match(lastTo(n).body.text, /اعتبار پیش‌فاکتور<\/b> را به روز بنویسید/);
  n = calls.length;
  await txt("۷");
  const noteAsk = lastTo(n);
  assert.match(noteAsk.body.text, /توضیح را بنویسید/, "توضیح، اختیاری");
  assert.ok(btns(noteAsk).some((b) => b.callback_data === `wz:${line}:s`));
  n = calls.length;
  await cb(`wz:${line}:s`);
  assert.match(lastTo(n).body.text, /<b>پیوست<\/b>/, "پیوست، اختیاری");
  n = calls.length;
  await cb(`wz:${line}:s`);
  const done = lastTo(n);
  assert.match(done.body.text, /اطلاعاتِ این قلم کامل شد/);
  assert.ok(btns(done).some((b) => b.callback_data === `sr:${line}:1`), "کارتِ قلم با «✅ آمادهٔ ارسال»");
  assert.equal(DB.raw.prepare("SELECT flow_json FROM sp_tg WHERE chat=?").get(String(C10)).flow_json, null, "گامی نمانده");
  const L = DB.raw.prepare("SELECT * FROM sp_lines WHERE id=?").get(line);
  assert.equal(L.price, 2900);
  assert.deepEqual(JSON.parse(L.terms_json), { dtime: "10", pay: "نقدی", invoice: "رسمی", vat: "دارد", valid_days: 7 });
  assert.equal(DB.raw.prepare("SELECT terms_json FROM sp_threads WHERE id=?").get(th).terms_json, null);
});
test("پیامکِ واقعی با TextBee: استعلام و «ارسال رمز» به گوشیِ تأمین‌کننده، رمز پیش کارشناس نمی‌آید؛ «فرضی» دیگر نیست؛ سقفِ پلن ← شبیه‌سازی؛ سقفِ روزانهٔ رمز", { skip: SKIP }, async () => {
  env.TEXTBEE_API_KEY = "tbk"; env.TEXTBEE_API_BASE = "https://sms.test";
  try {
    let n = calls.length;
    const r = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [12], supplier_name: "شرکت پیامکی", phone: "0935 111 2233", label: "همراه", text: "سلام، استعلام." } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const tb = since(n).filter((c) => c.bot === "sms");
    assert.equal(tb.length, 1, "یک پیامک");
    assert.match(tb[0].url, /\/api\/v1\/gateway\/send-sms$/);
    assert.equal(tb[0].headers["x-api-key"], "tbk");
    assert.deepEqual(tb[0].body.recipients, ["+989351112233"], "شماره به قالب بین‌المللی");
    assert.match(tb[0].body.message, /^شرکت .+ درخواست خرید دارد\./);
    assert.match(tb[0].body.message, /supplier#k=[0-9a-f]{12}/);
    assert.match(tb[0].body.message, /رمز ورود: \d{6}/);
    assert.equal(r.data.sms.sent, true);
    assert.equal(r.data.sms.text, undefined, "متنِ با رمز به پنل کارشناس برنمی‌گردد");
    assert.match(r.data.sms.note, /0935•••2233/);
    const row = DB.raw.prepare("SELECT * FROM sp_sms ORDER BY id DESC LIMIT 1").get();
    assert.deepEqual([row.via, row.status, row.ref, row.error], ["textbee", "queued", "batch-1", null]);
    assert.ok(!row.body.includes(passOf(tb[0].body.message)), "رمز خام در دیتابیس نمی‌ماند");
    const k = keyOf(tb[0].body.message);

    /* «تأمین‌کنندهٔ فرضی» برداشته شد: درخواستِ قدیمیِ demo (۴۱۰) و شمارهٔ رزرو (۴۰۰) هیچ پیامکی نمی‌فرستند */
    n = calls.length;
    assert.equal((await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [11], demo: true } })).status, 410);
    assert.equal((await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [11], supplier_name: "شرکت رزرو", phone: RESERVED_PHONE, label: "دفتر" } })).status, 400);
    assert.equal(since(n).filter((c) => c.bot === "sms").length, 0);

    /* سقفِ پلن: هیچ پیامکی نرفت ← شبیه‌سازی، با دلیل */
    smsReply = { status: 429, body: { message: "Daily limit exceeded" } };
    const q = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [12], supplier_name: "شرکت سقف", phone: "09357778899", label: "دفتر" } });
    assert.equal(q.data.sms.sent, false);
    assert.match(q.data.sms.error, /سقف پیامک/);
    assert.match(q.data.sms.text, /رمز ورود: \d{6}/, "پیامک نرفت: کارشناس متن را خودش می‌رساند");
    assert.deepEqual(Object.values(DB.raw.prepare("SELECT via, status FROM sp_sms ORDER BY id DESC LIMIT 1").get()), ["sim", "failed"]);
    smsReply = { status: 200, body: { data: { success: true, smsBatchId: "batch-2" } } };

    /* «ارسال رمز»: پیامکِ واقعی به همان گوشی؛ متنِ پاسخ رمز ندارد */
    n = calls.length;
    const rs = await call("/sp/resend", { body: { k } });
    assert.equal(rs.status, 200, JSON.stringify(rs.data));
    assert.equal(rs.data.sent, true);
    const tb2 = since(n).filter((c) => c.bot === "sms");
    assert.equal(tb2.length, 1);
    assert.deepEqual(tb2[0].body.recipients, ["+989351112233"]);
    assert.match(tb2[0].body.message, /رمز ورود: \d{6}/);
    assert.ok(!JSON.stringify(rs.data).match(/\d{6}/), "پاسخِ صفحهٔ ورود رمز ندارد");
    const login = await call("/sp/login", { body: { k, password: passOf(tb2[0].body.message) } });
    assert.equal(login.status, 200, "رمزِ پیامک ورود می‌دهد");

    /* سقفِ روزانهٔ «ارسال رمز» برای هر شماره */
    const ph = DB.raw.prepare("SELECT id FROM sp_phones WHERE k=?").get(k);
    const t = Date.now();
    for (let i = 0; i < 5; i++) DB.raw.prepare("INSERT INTO sp_sms (phone_id,kind,body,at) VALUES (?,'pass','x',?)").run(ph.id, t - 1000);
    DB.raw.prepare("UPDATE sp_phones SET resend_at=NULL WHERE id=?").run(ph.id);
    const cap = await call("/sp/resend", { body: { k } });
    assert.equal(cap.status, 429);
    assert.match(cap.data.error, /امروز چند بار رمز/);
  } finally {
    delete env.TEXTBEE_API_KEY; delete env.TEXTBEE_API_BASE;
  }
});

test("بستهٔ قفل‌شده: بعد از اولین ارسال به تأمین‌کنندهٔ واقعی، عنوان و لایه‌ها قفل‌اند و هر تأمین‌کنندهٔ بعدی عینِ همان را می‌گیرد", { skip: SKIP }, async () => {
  DB.raw.prepare("INSERT INTO items (id,request_id,item_key,line_no,title,qty,unit,state,assignment_id,norm_json) VALUES (13,'R-1','c',3,'میلگرد ۱۲ آجدار',2,'تن','open',1,?)")
    .run(JSON.stringify({ v: 2, head: "میلگرد", layers: { "قطر": { v: "12", u: "میلی‌متر" }, "نوع": "آجدار" } }));
  /* ردیفِ قدیمیِ «تأمین‌کنندهٔ فرضی» (مثلِ تولید: demo=1 با شمارهٔ رزرو) با گفت‌وگو، خطِ همین قلم، پیامِ نخوانده و پیامک — قفل نمی‌کند؛
     آزمونِ بعدی پنهان بودنش را می‌سنجد */
  const t0 = Date.now(), ins = (sql, ...a) => Number(DB.raw.prepare(sql).run(...a).lastInsertRowid);
  const sid = ins("INSERT INTO sp_suppliers (name,name_n,demo,created_at) VALUES ('تأمین‌کنندهٔ فرضی آریانا (دمو)','تامین کننده فرضی آریانا (دمو)',1,?)", t0);
  const pid = ins("INSERT INTO sp_phones (supplier_id,phone,label,k,created_at) VALUES (?,?,'دمو','d3m0d3m0d3m0',?)", sid, RESERVED_PHONE, t0);
  const tid = ins("INSERT INTO sp_threads (assignment_id,request_id,supplier_id,phone_id,last_at,created_at) VALUES (1,'R-1',?,?,?,?)", sid, pid, t0, t0);
  ins("INSERT INTO sp_lines (thread_id,item_id,title,head,layers_json,req_qty,req_unit,qty,unit,state,no,created_at,updated_at) VALUES (?,13,'میلگرد ۱۲ آجدار','میلگرد','[]',2,'تن',2,'تن','new',1,?,?)", tid, t0, t0);
  const mid = ins("INSERT INTO sp_msgs (thread_id,who,kind,body,at) VALUES (?,'s','text','پیامِ تأمین‌کنندهٔ فرضی',?)", tid, t0);
  ins("INSERT INTO sp_sms (phone_id,thread_id,expert_id,kind,body,at,via,status) VALUES (?,?,1,'rfq','x',?,'sim','sim')", pid, tid, t0);
  S.legacy = { sid, pid, tid, mid, k: "d3m0d3m0d3m0" };
  assert.equal((await call("/sp/x/items?aid=1", { headers: EX })).data.items.find((i) => i.id === 13).locked, false);
  assert.equal((await call("/assignments/1", { headers: EX })).data.items.find((i) => i.id === 13).sp_lock, undefined);

  /* اولین تأمین‌کنندهٔ واقعی ← قفل */
  const a = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [13], supplier_name: "فولاد الف", phone: "09120000071", label: "فروش" } });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  const lineA = DB.raw.prepare("SELECT title, head, layers_json, req_qty, req_unit FROM sp_lines WHERE thread_id=? AND item_id=13").get(a.data.thread_id);
  assert.equal(lineA.head, "میلگرد");
  const lock = (await call("/assignments/1", { headers: EX })).data.items.find((i) => i.id === 13).sp_lock;
  assert.deepEqual([lock.title, lock.head, lock.qty, lock.unit], ["میلگرد ۱۲ آجدار", "میلگرد", 2, "تن"]);
  assert.equal((await call("/sp/x/items?aid=1", { headers: EX })).data.items.find((i) => i.id === 13).locked, true);

  /* ویرایشِ ساختار در سرور پذیرفته نیست */
  const del = await call("/items/13/norm", { method: "DELETE", headers: EX });
  assert.equal(del.status, 409);
  assert.match(del.data.error, /قفل است/);
  assert.equal((await call("/items/13/edit", { method: "DELETE", headers: EX })).status, 409);

  /* حتی اگر ساختار یا مقدار از راهِ دیگری عوض شود، تأمین‌کنندهٔ دوم عینِ بستهٔ اول را می‌گیرد */
  DB.raw.prepare("UPDATE items SET norm_json=?, qty=5, unit='کیلوگرم' WHERE id=13").run(JSON.stringify({ v: 2, head: "میلگرد", layers: { "قطر": { v: "14", u: "میلی‌متر" } } }));
  const b = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [13], supplier_name: "فولاد ب", phone: "09120000072", label: "فروش" } });
  assert.equal(b.status, 200, JSON.stringify(b.data));
  const lineB = DB.raw.prepare("SELECT title, head, layers_json, req_qty, req_unit FROM sp_lines WHERE thread_id=? AND item_id=13").get(b.data.thread_id);
  assert.deepEqual(lineB, lineA, "همان عنوان، لایه‌ها، مقدار و واحد");
  const ev = DB.raw.prepare("SELECT body FROM sp_msgs WHERE thread_id=? AND kind='event' ORDER BY id DESC LIMIT 1").get(b.data.thread_id).body;
  assert.match(ev, /میلگرد ۱۲ آجدار/);
  assert.doesNotMatch(ev, /14/, "کارتِ استعلام هم همان بسته را نشان می‌دهد");

  /* شمارهٔ تازه از کارتِ تأمین‌کنندهٔ سوابق (هر کارشناس) */
  const ph = await call("/sp/x/phones", { headers: EX, body: { supplier_name: "فولاد الف", phone: "‪+98 912 000 0073‬", label: "همراه مدیر", panel: true } });
  assert.equal(ph.status, 200, JSON.stringify(ph.data));
  assert.deepEqual([ph.data.phone.phone, ph.data.phone.panel], ["09120000073", true]);
  const list = (await call(`/sp/x/phones?name=${encodeURIComponent("فولاد الف")}`, { headers: EX })).data.phones;
  assert.deepEqual(list.map((x) => x.phone).sort(), ["09120000071", "09120000073"]);
});

test("ردیفِ قدیمیِ «تأمین‌کنندهٔ فرضی» (تولید): نه در فهرست و شمارِ مکاتبات، نه در اعلان و گزارشِ پشتیبانی؛ گفت‌وگو، ورود، «ارسال رمز» و نشستِ پنلش بسته", { skip: SKIP }, async () => {
  const L = S.legacy;
  const desk0 = (await call("/sp/x/threads", { headers: EX })).data, in0 = (await call("/sp/x/inbox", { headers: EX })).data;
  assert.ok(!desk0.requests.flatMap((g) => g.threads).some((t) => t.id === L.tid), "فهرستِ مکاتبات");
  /* پیامِ نخواندهٔ تازه در همان گفت‌وگو: نه اعلان می‌شود، نه شمرده */
  const m2 = Number(DB.raw.prepare("INSERT INTO sp_msgs (thread_id,who,kind,body,at) VALUES (?,'s','text','باز هم فرضی',?)").run(L.tid, Date.now()).lastInsertRowid);
  const in1 = (await call(`/sp/x/inbox?since=${L.mid - 1}`, { headers: EX })).data;
  assert.ok(!in1.msgs.some((m) => m.id === L.mid || m.id === m2), "اعلانِ گوشهٔ پنل");
  assert.equal(in1.unread, in0.unread, "شمارِ نخوانده‌ها");
  assert.equal((await call("/sp/x/threads", { headers: EX })).data.unread, desk0.unread);
  /* پنل پشتیبانی: گفت‌وگوها، شمارِ گفت‌وگوی کارشناس و گزارشِ رخدادها (پیام و پیامک) */
  const SUP = { "X-Support-Token": (await call("/support/setup", { body: { pass: "9753" } })).data.token };
  const sth = (await call("/support/threads", { headers: SUP })).data.threads;
  assert.ok(sth.length > 0 && !sth.some((t) => t.id === L.tid) && sth.every((t) => !("demo" in t)), "گفت‌وگوهای پشتیبانی");
  const real = DB.raw.prepare("SELECT COUNT(*) AS n FROM sp_threads t JOIN assignments a ON a.id=t.assignment_id JOIN sp_suppliers s ON s.id=t.supplier_id WHERE a.expert_id=1 AND s.demo=0").get().n;
  assert.equal((await call("/support/experts", { headers: SUP })).data.experts.find((e) => e.id === 1).threads, real, "شمارِ گفت‌وگوهای کارشناس");
  const feed = (await call("/support/activity?limit=300", { headers: SUP })).data.rows;
  assert.ok(feed.some((x) => x.src === "msg") && feed.some((x) => x.src === "sms"), "پیام و پیامکِ دیگران هست");
  assert.ok(!feed.some((x) => x.thread_id === L.tid), "گزارشِ رخدادها");
  /* گفت‌وگویش برای کارشناس هم پیدا نیست؛ ورود و «ارسال رمز»ِ پنلش ۴۱۰ بی ساختنِ رمز */
  assert.equal((await call(`/sp/thread/${L.tid}`, { headers: EX })).status, 404);
  const lg = await call("/sp/login", { body: { k: L.k, password: "123456" } });
  assert.equal(lg.status, 410);
  assert.match(lg.data.error, /برداشته شده/);
  assert.equal((await call("/sp/resend", { body: { k: L.k } })).status, 410);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM sp_passes WHERE phone_id=?").get(L.pid).n, 0, "رمزی ساخته نشد");
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM sp_sms WHERE phone_id=? AND kind='pass'").get(L.pid).n, 0, "و پیامکی ثبت نشد");
  /* نشستِ قدیمیِ پنلش هم دیگر هویت ندارد */
  DB.raw.prepare("INSERT INTO sp_sessions (h,phone_id,via,created_at,expires_at) VALUES (?,?,'web',?,?)").run(await sha256hex("legacy-demo-session"), L.pid, Date.now(), Date.now() + 86400000);
  assert.equal((await call("/sp/me", { headers: { "X-SP-Session": "legacy-demo-session" } })).status, 401);
  /* ستونِ demo و ردیفش سرِ جایش است (فقط پنهان) */
  assert.equal(DB.raw.prepare("SELECT demo FROM sp_suppliers WHERE id=?").get(L.sid).demo, 1);
});

test("حالتِ صوت در بات مکاتبات: رمز ← ویس ← متنِ کامل ← «پاک شود؟» (بله: از گفت‌وگو و ElevenLabs، نه: می‌ماند)؛ تغییرِ رمز روی هر پیام؛ ویسِ بلند با Cron؛ بی voice_notes", { skip: SKIP }, async () => {
  env.VOICE_PASS = "5308"; env.ELEVENLABS_API_KEY = "el";
  try {
    const CV = 990, CW = 991, CX = 992;
    const sp = async (u) => { await handleSpUpdate(env, { update_id: 40000 + calls.length, ...u }); };
    const txt = (chat, text, mid) => sp({ message: { message_id: mid || 9000 + calls.length, chat: { id: chat, type: "private" }, from: { id: chat }, text } });
    const voice = (chat, mid, extra) => sp({ message: { message_id: mid, chat: { id: chat, type: "private" }, from: { id: chat }, voice: { file_id: `v${mid}`, duration: 75, mime_type: "audio/ogg", file_size: 120000, ...(extra || {}) } } });
    const cb = (chat, data, mid) => sp({ callback_query: { id: `vq${calls.length}`, data, from: { id: chat }, message: { message_id: mid || 1, chat: { id: chat } } } });
    const out = (n, chat) => since(n).filter((c) => c.bot === "sp" && String(c.body.chat_id) === String(chat));
    const msgs = (n, chat) => out(n, chat).filter((c) => c.method === "sendMessage");
    const hasPw = (m) => btns(m).some((b) => b.callback_data === "vo:pw") || JSON.stringify(m.body.reply_markup || {}).includes("🔑 تغییر رمز");
    const job = (chat) => DB.raw.prepare("SELECT * FROM voice_jobs WHERE bot='sp' AND chat=? ORDER BY id DESC LIMIT 1").get(String(chat));
    const role = (chat) => (DB.raw.prepare("SELECT role FROM sp_tg WHERE chat=?").get(String(chat)) || {}).role;

    /* جدولِ متن‌های ذخیره‌شده دیگر نیست */
    assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='voice_notes'").get().n, 0);

    /* شمارهٔ تازه (لینکِ پیامکش): شکست‌های ورودِ آزمون‌های دیگر رویش نیست */
    const np = await call("/sp/x/phones", { headers: EX, body: { supplier_name: "آزمونِ صوت", phone: "09120000081", label: "همراه" } });
    assert.equal(np.status, 200, JSON.stringify(np.data));
    const ph = DB.raw.prepare("SELECT id, k, fails FROM sp_phones WHERE id=?").get(np.data.phone.id);

    /* ورود با لینکِ پیامک و رمزِ حالتِ صوت (رقمِ فارسی هم) — هویتِ تأمین‌کننده نمی‌گیرد و شکستِ ورود هم حساب نمی‌شود */
    await txt(CV, `/start s${ph.k}`);
    let n = calls.length;
    await txt(CV, "۵۳۰۸");
    const hello = msgs(n, CV).pop();
    assert.match(hello.body.text, /حالتِ صوت/);
    assert.ok(hasPw(hello), "دکمهٔ «🔑 تغییر رمز» از همان اولین پیام");
    assert.doesNotMatch(hello.body.text, /حداکثر|سقفِ امروز/, "سقفِ زمانی ندارد");
    const row = DB.raw.prepare("SELECT * FROM sp_tg WHERE chat=?").get(String(CV));
    assert.deepEqual([row.role, row.phone_id], ["v", null]);
    assert.equal(DB.raw.prepare("SELECT fails FROM sp_phones WHERE id=?").get(ph.id).fails, ph.fails);
    /* گفت‌وگوی دوم هم با همان رمز وارد می‌شود (بعد از تغییرِ رمز باید بیرون برود) */
    await txt(CW, `/start s${ph.k}`);
    await txt(CW, "5308");
    assert.equal(role(CW), "v");

    /* ویس ← انبار (موقت) ← ElevenLabs با لینکِ امضاشده ← متنِ کامل در چند پیام، همه با «🔑 تغییر رمز» ← «پاک شود؟» */
    const long = Array.from({ length: 900 }, (_, i) => `واژه${i}`).join(" ");
    elStt = { text: long, transcription_id: "tr-1", audio_duration_secs: 75 }; elStore["tr-1"] = long;
    n = calls.length;
    await voice(CV, 801);
    const el = since(n).filter((c) => c.bot === "el");
    assert.equal(el.length, 1);
    assert.deepEqual([el[0].method, el[0].form.model_id, el[0].form.language_code], ["POST", "scribe_v2", "fa"]);
    assert.match(el[0].form.source_url, /^https:\/\/sb\.test\/storage\/v1\/object\/sign\//, "لینکِ امضاشدهٔ انبار، نه نشانیِ فایلِ تلگرام (توکنِ بات)");
    assert.deepEqual(since(n).filter((c) => c.bot === "store").map((c) => c.method), ["POST", "DELETE"], "صوت فقط تا تبدیل در انبار است");
    const sentNow = msgs(n, CV);
    const parts = sentNow.filter((c) => /واژه/.test(c.body.text));
    assert.ok(parts.length >= 2, "متنِ بلند در چند پیام");
    assert.equal(parts.map((c) => c.body.text.replace(/^📝[^\n]*\n\n/, "").replace(/^<i>\([^)]*\)<\/i>\n/, "")).join(" "), long, "متنِ کامل");
    assert.equal(parts[0].body.reply_parameters.message_id, 801, "اولین تکه پاسخ به خودِ ویس است");
    assert.ok(sentNow.every(hasPw), "هر پیام «🔑 تغییر رمز» دارد");
    const ask = sentNow.pop();
    assert.match(ask.body.text, /پاک شود؟/);
    const j1 = job(CV);
    assert.deepEqual(btns(ask).map((b) => b.callback_data), [`vo:y:${j1.id}`, `vo:n:${j1.id}`, "vo:pw"]);
    assert.deepEqual([j1.state, j1.el, j1.mid], ["ask", "tr-1", 801]);
    assert.doesNotMatch(JSON.stringify(j1), /واژه/, "متن در صف هم نیست؛ فقط شناسه‌ها");
    assert.doesNotMatch(DB.raw.prepare("SELECT flow_json FROM sp_tg WHERE chat=?").get(String(CV)).flow_json || "", /واژه/);

    /* تکرارِ همان آپدیت از تلگرام: دوباره تبدیل نمی‌شود */
    n = calls.length;
    await voice(CV, 801);
    assert.equal(since(n).filter((c) => c.bot === "el").length, 0);

    /* نه ← همه‌جا می‌ماند */
    n = calls.length;
    await cb(CV, `vo:n:${j1.id}`);
    assert.equal(since(n).filter((c) => c.bot === "el").length, 0, "به ElevenLabs دست نمی‌زند");
    assert.equal(elStore["tr-1"], long);
    assert.equal(out(n, CV).filter((c) => /^deleteMessage/.test(c.method)).length, 0);
    assert.ok(out(n, CV).some((c) => c.method === "editMessageText" && /ماند/.test(c.body.text)));
    assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM voice_jobs WHERE id=?").get(j1.id).n, 0);

    /* ویسِ دوم ← بله ← از ElevenLabs پاک و سنجیده، و پیام‌های متن و خودِ ویس از گفت‌وگو */
    elStt = { text: "این یکی نباید بماند.", transcription_id: "tr-2", audio_duration_secs: 10 }; elStore["tr-2"] = "این یکی نباید بماند.";
    await voice(CV, 802, { duration: 10 });
    const j2 = job(CV);
    n = calls.length;
    await cb(CV, `vo:y:${j2.id}`);
    const elc = since(n).filter((c) => c.bot === "el").map((c) => `${c.method} ${c.url.split("/").pop()}`);
    assert.deepEqual(elc, ["DELETE tr-2", "GET tr-2"], "پاک و بعد سنجیده (۴۰۴)");
    assert.equal(elStore["tr-2"], undefined);
    const gone = out(n, CV).filter((c) => c.method === "deleteMessages").flatMap((c) => c.body.message_ids);
    for (const id of [...JSON.parse(j2.mids_json), 802]) assert.ok(gone.includes(id), `پیامِ ${id} پاک شد`);
    assert.match(msgs(n, CV).pop().body.text, /پاک شد — از این گفت‌وگو و از ElevenLabs \(و تأیید شد/);
    assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM voice_jobs WHERE id=?").get(j2.id).n, 0);
    /* دکمهٔ پیام‌های نسخهٔ قبلی کاری نمی‌کند */
    n = calls.length;
    await cb(CV, "vo:y");
    assert.equal(since(n).filter((c) => c.bot === "el").length, 0);

    /* ویسِ بلند (۱۵ دقیقه): در صف، و Cronِ ویس تبدیلش می‌کند؛ سقفِ زمانی نیست */
    const big = Array.from({ length: 3000 }, (_, i) => `بخش${i}`).join(" ");
    elStt = { text: big, transcription_id: "tr-3", audio_duration_secs: 900 }; elStore["tr-3"] = big;
    n = calls.length;
    await voice(CV, 803, { duration: 900, file_size: 4000000 });
    assert.equal(since(n).filter((c) => c.bot === "el").length, 0, "در وبهوک تبدیل نمی‌شود");
    const queued = msgs(n, CV).pop();
    assert.match(queued.body.text, /در صفِ تبدیل/);
    assert.ok(hasPw(queued));
    const q3 = job(CV);
    assert.deepEqual([q3.state, q3.mid], ["queued", 803]);
    assert.ok(q3.smid, "شمارهٔ پیامِ «در صف» برای پاک کردن بعد از تبدیل");
    n = calls.length;
    const tick = await runVoiceJobs(env, { sp: spVoiceHandler(env) });
    assert.equal(tick.voice, 1);
    assert.equal(since(n).filter((c) => c.bot === "el" && c.method === "POST").length, 1);
    const bigParts = msgs(n, CV).filter((c) => /بخش/.test(c.body.text));
    assert.ok(bigParts.length >= 6, "متنِ کامل در چند پیام");
    assert.ok(bigParts.every(hasPw));
    assert.equal(bigParts.map((c) => c.body.text.replace(/^📝[^\n]*\n\n/, "").replace(/^<i>\([^)]*\)<\/i>\n/, "")).join(" "), big);
    assert.ok(out(n, CV).some((c) => c.method === "deleteMessages" && c.body.message_ids.includes(q3.smid)), "پیامِ «در صف» پاک شد");
    assert.equal(job(CV).state, "ask");
    assert.equal((await runVoiceJobs(env, { sp: spVoiceHandler(env) })).voice, 0, "صف خالی");

    /* تغییرِ رمز از دکمهٔ روی پیام: دو بار، پیام‌های رمز پاک می‌شوند؛ رمزِ تازه جای قبلی را می‌گیرد */
    n = calls.length;
    await cb(CV, "vo:pw");
    assert.match(msgs(n, CV).pop().body.text, /رمزِ تازه را بفرستید/);
    n = calls.length;
    await txt(CV, "12", 7701);
    assert.match(msgs(n, CV).pop().body.text, /۴ تا ۳۲ نویسه/);
    await txt(CV, "۲۴۶۸۱۳", 7702);
    n = calls.length;
    await txt(CV, "246813", 7703);
    assert.match(msgs(n, CV).pop().body.text, /رمزِ حالتِ صوت عوض شد/);
    const delPw = calls.filter((c) => c.bot === "sp" && c.method === "deleteMessage" && String(c.body.chat_id) === String(CV)).map((c) => c.body.message_id);
    for (const id of [7701, 7702, 7703]) assert.ok(delPw.includes(id), `پیامِ رمزِ ${id} پاک شد`);
    const rec = JSON.parse(DB.raw.prepare("SELECT value FROM settings WHERE key='voicePass:sp'").get().value);
    assert.ok(rec.salt && rec.hash && !JSON.stringify(rec).includes("246813"), "فقط نمک و هش");
    assert.equal(role(CV), "v", "خودِ همین گفت‌وگو بیرون نمی‌رود");
    n = calls.length;
    await voice(CV, 804, { duration: 5 });
    assert.ok(since(n).some((c) => c.bot === "el"), "با رمزِ تازه ادامه می‌دهد");

    /* گفت‌وگوی دیگری که با رمزِ قبلی وارد شده بود، بیرون می‌رود */
    n = calls.length;
    await txt(CW, "سلام");
    assert.match(msgs(n, CW).pop().body.text, /رمزِ حالتِ صوت عوض شده/);
    assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM sp_tg WHERE chat=?").get(String(CW)).n, 0);

    /* رمزِ قبلی دیگر کار نمی‌کند (رمزِ اشتباهِ تأمین‌کننده حساب می‌شود)، تازه می‌کند */
    await txt(CX, `/start s${ph.k}`);
    await txt(CX, "5308");
    assert.equal(role(CX), "p");
    assert.equal(DB.raw.prepare("SELECT fails FROM sp_phones WHERE id=?").get(ph.id).fails, ph.fails + 1);
    await txt(CX, "246813");
    assert.equal(role(CX), "v");

    /* خروج */
    await txt(CV, "🚪 خروج از حالت صوت");
    assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM sp_tg WHERE chat=?").get(String(CV)).n, 0);
    /* «پاک شود؟» بعد از خروج هم جواب می‌دهد */
    const j4 = job(CV);
    n = calls.length;
    await cb(CV, `vo:y:${j4.id}`);
    assert.ok(since(n).some((c) => c.bot === "el" && c.method === "DELETE"));

    /* فراموشیِ رمز: فقط مدیر، و برگشت به رمزِ اولیه — گفت‌وگوهای واردشده با رمزِ تازه بیرون می‌روند */
    env.MANAGER_CODE = "4321";
    assert.equal((await call("/voice/reset", { body: { bot: "sp" } })).status, 401);
    const rs = await call("/voice/reset", { body: { bot: "sp" }, headers: { "X-Manager-Code": "4321" } });
    assert.equal(rs.status, 200, JSON.stringify(rs.data));
    assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM settings WHERE key='voicePass:sp'").get().n, 0);
    await txt(CX, "سلام");
    assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM sp_tg WHERE chat=?").get(String(CX)).n, 0);
  } finally {
    delete env.VOICE_PASS; delete env.ELEVENLABS_API_KEY; delete env.MANAGER_CODE;
    DB.raw.exec("DELETE FROM settings WHERE key LIKE 'voicePass:%'");
  }
});

test("اعلانِ گوشهٔ پنل کارشناس (/sp/x/inbox): فقط پیامِ تازه و نخواندهٔ تأمین‌کنندهٔ گفت‌وگوهای خودِ همان کارشناس", { skip: SKIP }, async () => {
  const start = (await call("/sp/x/inbox", { headers: EX })).data;
  assert.ok(start.last > 0, "نقطهٔ شروع: بالاترین شناسهٔ پیام");
  assert.deepEqual(start.msgs, [], "بی since فقط نقطهٔ شروع و شمارِ نخوانده");
  const at = Date.now();
  const add = (who, kind, body) => Number(DB.raw.prepare("INSERT INTO sp_msgs (thread_id, who, kind, body, at) VALUES (?,?,?,?,?)").run(S.th, who, kind, body, at).lastInsertRowid);
  const s1 = add("s", "text", "سلام، قیمت را ثبت کردم.");
  add("e", "text", "ممنون");
  add("e", "note", "یادداشت");
  const s2 = add("s", "event", "📤 مشخصات ۱ قلم برای بررسی فرستاده شد:\n▫️ کد ۱ — پیچ");
  const r = (await call(`/sp/x/inbox?since=${start.last}`, { headers: EX })).data;
  assert.deepEqual(r.msgs.map((m) => m.id), [s1, s2], "فقط پیامِ تأمین‌کننده، به ترتیب");
  assert.deepEqual([r.msgs[0].thread_id, r.msgs[0].assignment_id, r.msgs[0].request_id, r.msgs[0].supplier], [S.th, 1, "R-1", TS.supplier_name]);
  assert.equal(r.last, s2);
  assert.ok(r.unread >= 2);
  const other = (await call(`/sp/x/inbox?since=${start.last}`, { headers: { "X-Expert-Code": "9002" } })).data;
  assert.deepEqual(other.msgs, [], "کارشناسِ دیگر پیامِ گفت‌وگوی این کارشناس را نمی‌بیند");
  /* کارشناس گفت‌وگو را باز کرد: دیگر اعلان نمی‌شود */
  await call(`/sp/thread/${S.th}`, { headers: EX });
  const after = (await call(`/sp/x/inbox?since=${start.last}`, { headers: EX })).data;
  assert.deepEqual(after.msgs, [], "دیده‌شده اعلان نمی‌شود");
  assert.equal(after.unread, r.unread - 2);
  assert.equal((await call("/sp/x/inbox", { headers: { "X-SP-Session": "nope" } })).status, 401, "فقط کارشناس");
});
test("پیامِ صوتیِ تأمین‌کننده (وب و تلگرام): صدا در انبار، متنش با ElevenLabs فقط برای کارشناس و کارشناس هوشمند", { skip: SKIP }, async () => {
  env.ELEVENLABS_API_KEY = "el-key"; env.ELEVENLABS_API_BASE = "https://el.test";
  const raw = async (path, headers) => route(new Request(`https://site.test/tamin-poshtibani/api${path}`, { headers }), env, ctx);
  try {
    const r = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [12], supplier_name: "شرکت صدا", phone: "09120000019", label: "فروش", text: "سلام" } });
    const H = { "X-SP-Session": (await call("/sp/login", { body: { k: keyOf(r.data.sms.text), password: passOf(r.data.sms.text) } })).data.session };
    const th = r.data.thread_id;
    const said = "سلام، قیمت مهره رو هشت هزار ریال حساب کردم";
    sttReply = { status: 200, body: { text: said, language_code: "fas", audio_duration_secs: 4.2 } };
    let n = calls.length;
    const v = await call(`/sp/thread/${th}/voice?dur=4`, { headers: { ...H, "Content-Type": "audio/webm;codecs=opus" }, raw: "OPUSDATA" });
    assert.equal(v.status, 200, JSON.stringify(v.data));
    const m = v.data.msgs[0];
    assert.deepEqual([m.kind, m.who, m.body], ["voice", "s", ""], "تأمین‌کننده متنِ پیاده‌شده را نمی‌بیند");
    assert.equal(m.meta.voice.dur, 4);
    assert.equal(m.meta.voice.key, undefined, "کلیدِ انبار بیرون نمی‌رود");
    assert.equal(m.meta.stt, undefined);
    const stt = since(n).find((c) => c.bot === "stt");
    assert.ok(stt, "ElevenLabs صدا زده شد");
    assert.deepEqual([stt.url, stt.headers["xi-api-key"], stt.model, stt.lang, stt.size], ["https://el.test/v1/speech-to-text", "el-key", "scribe_v2", "fa", 8]);
    assert.ok(since(n).some((c) => c.bot === "store" && c.method === "POST" && /sp-voice\.webm$/.test(c.url)), "صدا در انبار");
    assert.equal((await call(`/sp/thread/${th}`, { headers: H })).data.msgs.find((x) => x.id === m.id).body, "", "در پنلِ تأمین‌کننده هم متن نیست");
    assert.equal((await call(`/sp/poll?t=${th}&since=${m.id - 1}`, { headers: H })).data.msgs[0].body, "");
    const ex = (await call(`/sp/thread/${th}`, { headers: EX })).data.msgs.find((x) => x.id === m.id);
    assert.deepEqual([ex.body, ex.meta.voice.dur, ex.meta.voice.key, ex.meta.stt.ok], [said, 4, undefined, true], "کارشناس متن را می‌بیند");
    assert.equal((await raw(`/sp/msg/${m.id}/voice`, H)).status, 200, "صدا برای خودِ تأمین‌کننده");
    assert.equal((await raw(`/sp/msg/${m.id}/voice`, EX)).status, 200, "و کارشناس");
    assert.equal((await raw(`/sp/msg/${m.id}/voice`, { "X-Expert-Code": "9002" })).status, 403, "نه کارشناسِ دیگر");
    /* کارشناس هوشمند: همین متن با برچسبِ پیامِ صوتی */
    const md = msgEntry({ ...ex, meta: { voice: { dur: 4 }, stt: { ok: true } } }, { request_id: "R-1", supplier: "شرکت صدا", lines: [] });
    assert.match(md, /تأمین‌کننده ← شرکت · پیام صوتی \(متنِ پیاده‌شده از صدا\)/);
    assert.match(md, new RegExp(`> ${said}`));
    assert.match(msgEntry({ ...ex, body: "", meta: { stt: { ok: false, error: "x" } } }, { request_id: "R-1", supplier: "s", lines: [] }), /\[پیام صوتی — متنش پیاده نشد: x\]/);

    /* تلگرام: ویسِ تأمین‌کننده ← همان راه؛ کارشناسِ همان گفت‌وگو متن و خودِ ویس را می‌گیرد، تأمین‌کننده چیزی نمی‌گیرد */
    const pid = DB.raw.prepare("SELECT id FROM sp_phones WHERE phone='09120000019'").get().id;
    DB.raw.prepare("INSERT OR REPLACE INTO sp_tg (chat, role, phone_id, focus, ids_json, updated_at) VALUES ('7701','s',?,?,'[]',?)").run(pid, th, Date.now());
    DB.raw.prepare("INSERT OR REPLACE INTO sp_tg (chat, role, expert_id, focus, ids_json, updated_at) VALUES ('7702','e',1,?,'[]',?)").run(th, Date.now());
    sttReply = { status: 200, body: { text: "پیش‌فاکتور رو فردا می‌فرستم", language_code: "fas" } };
    n = calls.length;
    await handleSpUpdate(env, { update_id: 99, message: { message_id: 501, chat: { id: 7701, type: "private" }, voice: { file_id: "VOICE1", duration: 3, mime_type: "audio/ogg", file_size: 1200 } } });
    await Promise.all(pend.splice(0));
    const tm = DB.raw.prepare("SELECT * FROM sp_msgs WHERE thread_id=? ORDER BY id DESC LIMIT 1").get(th);
    assert.deepEqual([tm.kind, tm.who, tm.body], ["voice", "s", "پیش‌فاکتور رو فردا می‌فرستم"]);
    assert.equal(JSON.parse(tm.meta_json).voice.tg, "VOICE1");
    assert.equal(since(n).filter((c) => c.bot === "sp" && String(c.body.chat_id) === "7701" && c.method !== "getFile").length, 0, "به تأمین‌کننده پاسخی (و متنی) نمی‌رود");
    const toEx = sent(n, "sp", 7702).map((c) => c.body.text).join("\n");
    assert.match(toEx, /🎤 <i>پیام صوتی ۰:۰۳<\/i>\n«پیش‌فاکتور رو فردا می‌فرستم»/);
    assert.ok(since(n).some((c) => c.bot === "sp" && c.method === "sendVoice" && c.body.voice === "VOICE1" && String(c.body.chat_id) === "7702"), "خودِ ویس هم برای کارشناس");

    /* اعلانِ گوشهٔ پنل کارشناس: «🎤» و متن */
    const inbox = (await call(`/sp/x/inbox?since=${m.id - 1}`, { headers: EX })).data;
    assert.ok(inbox.msgs.some((x) => x.body === `🎤 ${said}`) || inbox.msgs.length === 0);

    /* بی کلید: پیامِ صوتی ذخیره می‌شود، متنش خالی و دلیلش برای کارشناس */
    delete env.ELEVENLABS_API_KEY;
    const v2 = await call(`/sp/thread/${th}/voice`, { headers: { ...H, "Content-Type": "audio/mp4" }, raw: "M4A" });
    assert.equal(v2.status, 200);
    const ex2 = (await call(`/sp/thread/${th}`, { headers: EX })).data.msgs.find((x) => x.id === v2.data.msgs[0].id);
    assert.equal(ex2.body, "");
    assert.match(ex2.meta.stt.error, /ELEVENLABS_API_KEY/);
    assert.equal((await call(`/sp/thread/${th}/voice`, { headers: { ...EX, "Content-Type": "audio/webm" }, raw: "X" })).status, 404, "کارشناس پیامِ صوتی نمی‌فرستد");
  } finally { delete env.ELEVENLABS_API_KEY; delete env.ELEVENLABS_API_BASE; }
});

test("تأمین‌کننده هیچ‌جا «🤖» نمی‌بیند: پیامک، پیامِ کارشناس هوشمند در بات و پنل", { skip: SKIP }, async () => {
  const r = await call("/sp/x/send", { headers: EX, body: { assignment_id: 1, item_ids: [12], supplier_name: "شرکت بی‌ربات", phone: "09120000020", label: "فروش" } });
  assert.doesNotMatch(r.data.sms.text, /🤖/, "متنِ پیامک");
  const th = r.data.thread_id;
  const H = { "X-SP-Session": (await call("/sp/login", { body: { k: keyOf(r.data.sms.text), password: passOf(r.data.sms.text) } })).data.session };
  DB.raw.prepare("INSERT INTO sp_msgs (thread_id, who, kind, body, meta_json, at) VALUES (?,'e','text','قیمت‌تون رو دیدم، ممنون',?,?)").run(th, JSON.stringify({ ai: true }), Date.now());
  DB.raw.prepare("INSERT INTO sp_msgs (thread_id, who, kind, body, meta_json, at) VALUES (?,'e','note','🤖 یادداشتِ درونی',?,?)").run(th, JSON.stringify({ ai: true }), Date.now());
  const d = (await call(`/sp/thread/${th}`, { headers: H })).data;
  assert.ok(!d.msgs.some((m) => m.kind === "note"), "یادداشتِ درونی نه");
  assert.ok(!JSON.stringify(d.msgs.map((m) => m.body)).includes("🤖"));
  const pid = DB.raw.prepare("SELECT id FROM sp_phones WHERE phone='09120000020'").get().id;
  DB.raw.prepare("INSERT OR REPLACE INTO sp_tg (chat, role, phone_id, focus, ids_json, updated_at) VALUES ('7703','s',?,NULL,'[]',?)").run(pid, Date.now());
  const n = calls.length;
  await handleSpUpdate(env, { update_id: 100, callback_query: { id: "cq9", data: `st:${th}`, message: { message_id: 1, chat: { id: 7703, type: "private" } } } });
  const shownTxt = sent(n, "sp", 7703).map((c) => c.body.text + JSON.stringify(c.body.reply_markup || {})).join("\n");
  assert.match(shownTxt, /قیمت‌تون رو دیدم، ممنون/);
  assert.doesNotMatch(shownTxt, /🤖/, "تاریخچه و کارت‌ها در بات");
});

test("ارسال دستی، رمز ثابت جدا برای هر شرکت و ویرایش مخاطب", { skip: SKIP }, async () => {
  Object.assign(env, { SUPPLIER_PIN_SECRET: "a-dedicated-test-secret-at-least-32-characters", TEXTBEE_API_KEY: "test", TEXTBEE_API_BASE: "https://sms.test" });
  try {
    const phone = "09120000991", name = "شرکت آزمون دستی", other = "شرکت آزمون مستقل";
    async function send(supplier_name, contact = { phone }) {
      const r = await call("/sp/x/send", {headers:EX,body:{assignment_id:1,item_ids:[12],supplier_name,...contact,label:"فروش",text:"متن نهایی ویرایش‌شده",manual_sms:true}});
      assert.equal(r.status,200,JSON.stringify(r.data));
      const sms = calls.filter(c=>c.bot==="sms").at(-1).body.message;
      assert.ok(sms.startsWith("متن نهایی ویرایش‌شده\n"));
      return {k:keyOf(sms),password:/رمز ورود: (\d{4})$/.exec(sms)[1]};
    }
    const first = await send(name);
    assert.deepEqual(await send(name),first);
    const second = await send(other);
    assert.notEqual(first.k,second.k);
    assert.notEqual(first.password,second.password);
    assert.equal((await call("/sp/login",{body:{...first,password:second.password}})).status,401);
    const session=(await call("/sp/login",{body:first})).data.session;
    await call("/sp/logout",{headers:{"X-SP-Session":session},body:{}});
    assert.equal((await call("/sp/login",{body:first})).status,200);
    const otp = await call("/sp/resend",{body:{k:first.k}});
    assert.equal(otp.status,200);
    assert.ok(calls.filter(c=>c.bot==="sms").at(-1).body.message.endsWith(first.password));
    const list=()=>call("/sp/x/phones?name="+encodeURIComponent(name),{headers:EX});
    const p=(await list()).data.phones[0];
    const change=(phone)=>call("/sp/x/contact",{headers:EX,body:{supplier_name:name,id:p.id,phone,holder:"نام نمونه",label:"مدیر فروش"}});
    assert.equal((await change(phone)).status,200);
    assert.equal((await list()).data.phones[0].holder,"نام نمونه");
    assert.deepEqual(await send(name,{phone_id:p.id}),first);
    assert.equal((await change("09120000992")).status,200);
    assert.equal((await call("/sp/login",{body:first})).status,404);
    assert.equal((await call("/sp/login",{body:second})).status,200);
  } finally {delete env.SUPPLIER_PIN_SECRET; delete env.TEXTBEE_API_KEY; delete env.TEXTBEE_API_BASE;}
});

test("استعلام چندقلمی، باز شدن لینک، ورود، الزام فایل و حذف از فهرست", { skip: SKIP }, async () => {
  const prev = DB.raw.prepare("SELECT terms_json FROM items WHERE id=12").get();
  const set = DB.raw.prepare("UPDATE items SET terms_json=? WHERE id=12");
  const {cleanLimits} = await import("../../../worker/terms-locks.js");
  const terms = cleanLimits({offpf:{on:true,fileOnly:true}});
  assert.equal(terms.offpf.lock,true);
  set.run(JSON.stringify(terms));
  try {
    const q = await call("/sp/x/send",{headers:EX,body:{assignment_id:1,item_ids:[12,13],supplier_name:"شرکت چندقلمی",phone:"09120000731",label:"فروش",text:"استعلام دو قلم",manual_sms:true}});
    assert.equal(q.status,200,JSON.stringify(q.data));
    const {thread_id:id,sms} = q.data, k = keyOf(sms.text);
    assert.ok(sms.text.includes("&t="+id));
    assert.match(sms.text,/پیش‌فاکتور/);
    const row = async () => (await call("/sp/x/threads",{headers:EX})).data.requests.flatMap(g=>g.threads).find(t=>t.id===id);
    await call("/sp/open",{body:{k:"wrong",thread_id:id}});
    assert.equal((await row()).link_opened_at,null);
    await call("/sp/open",{body:{k,thread_id:id}});
    assert.ok((await row()).link_opened_at);
    assert.equal((await row()).panel_seen_at,null);
    const H = {"X-SP-Session":(await call("/sp/login",{body:{k,password:passOf(sms.text)}})).data.session};
    const path = `/sp/thread/${id}`;
    const lines = (await call(path,{headers:H})).data.lines;
    assert.deepEqual(lines.map(l=>l.item_id).sort(),[12,13]);
    assert.ok((await row()).panel_seen_at);
    const line = lines.find(l=>l.item_id===12).id;
    await call(`/sp/line/${line}`,{method:"PUT",headers:H,body:{qty:50,price:2900}});
    await call(path+"/terms",{headers:H,body:{dtime:"5",pay:"نقدی",invoice:"رسمی",vat:"دارد",valid_days:7}});
    assert.equal((await call(`/sp/line/${line}/ready`,{headers:H,body:{on:true}})).status,200);
    const no = await call(path+"/submit",{headers:H,body:{line_ids:[line]}});
    assert.equal(no.status,422);
    assert.match(no.data.error,/الزامی/);
    const pdf = await readFile(new URL("./fixtures/supplier-upload.pdf",import.meta.url));
    const sub = await call(path+`/submit-pf?ids=${line}&filename=required.pdf`,{headers:{...H,"Content-Type":"application/pdf"},raw:pdf});
    assert.equal(sub.status,200,JSON.stringify(sub.data));
    const full = (await call(path,{headers:EX})).data;
    assert.equal(full.bundles.find(b=>b.id===sub.data.bundle_id).pf.name,"required.pdf");
    const hide = `/sp/x/thread/${id}/hide`;
    assert.ok((await call(hide,{headers:H,body:{}})).status>=400);
    assert.equal((await call(hide,{headers:EX,body:{}})).status,200);
    assert.equal(await row(),undefined);
    assert.equal((await call(path,{headers:H})).data.lines.length,2);
    await call(path+"/msg",{headers:H,body:{text:"پیام تازه"}});
    assert.ok(await row());
  } finally {set.run(prev.terms_json);}
});

test("لینک تلگرام و مکاتبات وب روی همان استعلام با پیوست، پاسخ کارشناس و فرم داخل بات", {skip: SKIP}, async () => {
  const id = 889921;
  const msg = (text, extra={}) => handleSpUpdate(env, {message:{chat:{type:"private",id}, message_id:calls.length+10000,text,...extra}});
  const cb = data => handleSpUpdate(env,{callback_query:{id:"click",data,from:{id},message:{chat:{id,type:"private"},message_id:123}}});
  const focus = () => DB.raw.prepare("SELECT focus FROM sp_tg WHERE chat=?").get(String(id))?.focus;
  const contact = {supplier_name:"آزمون ارتباط بات",phone:"09120000811",label:"فروش"};
  const a = await call("/sp/x/send",{headers:EX,body:{...contact,assignment_id:1,item_ids:[11,12]}});
  const b = await call("/sp/x/send",{headers:{"X-Expert-Code":"9002"},body:{...contact,assignment_id:2,item_ids:[21]}});
  assert.equal(a.status,200); assert.equal(b.status,200);
  const tid = a.data.thread_id, k = keyOf(a.data.sms.text);
  const param = /t\.me\/AriaSupplierBot\?start=(\S+)/.exec(a.data.sms.text)[1];
  assert.equal(param,`s${k}_t${tid}`);
  await msg(`/start@AriaSupplierBot ${param}`);
  await msg("12");
  assert.equal(focus(),null);
  const n = calls.length;
  await msg(passOf(a.data.sms.text));
  assert.equal(focus(),tid);
  const card = sent(n,"sp",id).at(-1);
  assert.match(card.body.text,/R-1/);
  assert.doesNotMatch(card.body.text,/R-2/);
  assert.match(card.body.text,/مهره/);
  const buttons = btns(card);
  for (const [label,action] of [["پر کردن دستی","form"],["بارگذاری پیش‌فاکتور","upload"]]) {
    const link = buttons.find(x=>x.text.includes(label)).web_app.url;
    assert.equal(link,`https://site.test/tamin-poshtibani/supplier?tg=1&t=${tid}&${action}=1`);
  }
  await cb(buttons.find(x=>x.text.includes("پیام به کارشناس")).callback_data);
  const H = {"X-TG-Init":await initData("sptok",{id})};
  const path = `/sp/thread/${tid}`;
  const d = (await call(path,{headers:H})).data;
  const sinceId = d.msgs.at(-1).id;
  await msg("مقدار را تأیید می‌کنید؟");
  await msg("",{caption:"نمونه",document:{file_id:"abc",file_name:"test.pdf",file_size:7,mime_type:"application/pdf"}});
  const poll = await call(`/sp/poll?t=${tid}&since=${sinceId}`,{headers:EX});
  assert.equal(poll.data.msgs.length,2);
  assert.equal(poll.data.msgs[0].body,"مقدار را تأیید می‌کنید؟");
  assert.deepEqual(poll.data.msgs[1].meta,{via:"telegram",attachment:true});
  await checkAttachment(`/sp/msg/${poll.data.msgs[1].id}/attachment`,H,"test.pdf","PDFDATA");
  const m = calls.length;
  assert.equal((await call(path+"/msg",{headers:EX,body:{text:"بله، تأیید شد"}})).status,200);
  assert.match(sent(m,"sp",id).at(-1).body.text,/بله، تأیید شد/);
  const line=d.lines.find(x=>x.item_id===12).id;
  assert.equal((await call(`/sp/line/${line}`,{method:"PUT",headers:H,body:{qty:50,price:5600}})).status,200);
  assert.equal((await call(path,{headers:EX})).data.lines.find(l=>l.id===line).price,5600);
  await msg(`/start s${k}_t${S.realTh}`);
  assert.equal(focus(),null);
  await msg(`/start s${k}`);
  assert.equal(focus(),null);
  await cb(`rfq:${b.data.thread_id}`);
  assert.equal(focus(),b.data.thread_id);
  await msg(`https://site.test/tamin-poshtibani/supplier#k=${k}&t=${tid}`);
  assert.equal(focus(),tid);
  await msg("/start s000000000000");
  assert.equal(focus(),null);
});

test("فهرست خرید واقعی، جستجوی ترکیبی و مشخصات بدون اطلاعات داخلی", {skip: SKIP}, async () => {
  DB.raw.exec(`INSERT INTO purchases(head,item_code,h,supplier,supplier_n,title,order_date,qty,unit) VALUES
    ('پیچ','C-1','a','فروشگاه آزمایشی','فروشگاه آزمایشی','پیچ M8','1403/04/12',10,'عدد'),
    ('مهره','C-2','b','فروشگاه آزمایشی','فروشگاه آزمایشی','مهره','1404/01/01',30,'عدد'),
    ('مهره','C-3','c','فروشنده دیگر','فروشنده دیگر','مهره','1404/01/02',10,'عدد')`);
  assert.equal((await call("/vendors")).status,401);
  const all = await call("/vendors",{headers:EX});
  assert.equal(all.data.total,2);
  assert.equal(all.data.vendors.find(v=>v.name==="فروشگاه آزمایشی").n,2);
  const filter = "/vendors?item=پیچ&name=آزمايشي&from=۱۴۰۳&to=۱۴۰۳/۰۴/۱۲";
  const list = (await call(filter,{headers:EX})).data;
  assert.equal(list.total,1);
  const detail = await call(filter+"&sn="+encodeURIComponent(list.vendors[0].sn),{headers:EX});
  assert.equal(detail.status,200,JSON.stringify(detail.data));
  assert.equal(detail.data.rows.length,1);
  assert.equal(detail.data.rows[0].item_code,"C-1");
  assert.equal(detail.data.history,undefined);
  assert.equal((await call("/vendors?from=1405&to=1403",{headers:EX})).status,422);
});

test("تخفیف اختیاری ردیف به ریال و کنترل سقف بعد از تغییر قیمت", {skip: SKIP}, async () => {
  const r = await call("/quotes",{headers:EX,body:{assignment_id:1,item_ids:[11],supplier_name:"شرکت تخفیف",price:500,qty:4,discount:100}});
  assert.equal(r.status,200,JSON.stringify(r.data));
  const id = r.data.id;
  const put = body => call("/quotes/"+id,{headers:EX,method:"PUT",body});
  const get = () => DB.raw.prepare("SELECT discount,saved FROM quotes WHERE id=?").get(id);
  assert.equal(get().discount,100);
  DB.raw.prepare("UPDATE quotes SET saved=1 WHERE id=?").run(id);
  assert.equal((await put({discount:"۱٬۲۰۰"})).status,200);
  assert.equal(get().discount,1200);
  assert.equal(get().saved,1);
  for (const body of [{discount:"-1"},{discount:2001},{discount:3.5},{qty:2},{price:200}]) assert.equal((await put(body)).status,422);
  assert.equal((await put({discount:""})).status,200);
  assert.equal(get().discount,null);
});


test("supplier file control handles cancel, repeat, invalid files, drop and a changed thread", async () => {
  const script = await readFile(new URL("../../../frontend/tamin-poshtibani/supplier.js", import.meta.url), "utf8");
  const part = (from, to) => script.slice(script.indexOf(from), script.indexOf(to, script.indexOf(from)));
  const S = { th: 1, d: { draft_read_used: false } };
  const notices = [], chosen = [];
  const top = {};
  top.parent = top;
  const { bindFile, uploadButton } = Function("S", "say", "fa", "esc", "draftReadsPending", "rfqIcon", "window", "inTg",
    part("function fileField(", "function pickFile(") + part("function uploadButton(", "function bindPdf(") +
    "return {bindFile, uploadButton};")(S, msg => notices.push(msg), String, String, new Set(), () => "", top, false);
  assert.match(uploadButton(), /<input type="file" data-read-pdf/);
  S.d.draft_read_used = true;
  assert.match(uploadButton(), /<input type="file" data-attach-only/);
  const input = { isConnected: true, hasAttribute: k => k === "data-invoice-file", files: [] };
  bindFile(input, f => chosen.push(f), 10);
  input.onchange();
  assert.deepEqual(chosen, []);
  const pdf = { name: "test.pdf", type: "application/pdf", size: 128 };
  for (const f of [{ ...pdf, size: 0 }, { ...pdf, size: 10485761 }, { name: "other.txt", type: "text/plain", size: 12 }, pdf, pdf]) {
    input.files = [f]; input.value = f.name; input.onchange();
    assert.equal(input.value, "");
  }
  assert.equal(notices.length, 3);
  assert.deepEqual(chosen, [pdf, pdf]);
  const drop = files => input.ondrop({ preventDefault() {}, dataTransfer: { files } });
  drop([pdf, pdf]); drop([pdf]);
  input.isConnected = false; input.onchange();
  input.isConnected = true; S.th = 2; input.onchange(); drop([pdf]);
  assert.deepEqual(chosen, [pdf, pdf, pdf]);
});

test("phone picker transfers one fresh PDF to the original Telegram supplier only, without submitting", { skip: SKIP }, async () => {
  const thread = DB.raw.prepare("SELECT id,phone_id FROM sp_threads WHERE phone_id IS NOT NULL ORDER BY id LIMIT 1").get();
  const id = 8172745;
  DB.raw.prepare("INSERT INTO sp_tg(chat,role,phone_id,focus,updated_at) VALUES(?,'s',?,?,?)")
    .run(String(id),thread.phone_id,thread.id,Date.now());
  const h = {"X-TG-Init":await initData("sptok",{id})};
  const base = `/sp/thread/${thread.id}/picker`;
  const count = () => DB.raw.prepare("SELECT COUNT(*) AS n FROM sp_bundles").get().n;
  const before = count();
  const start = () => call(base,{headers:h,method:"POST"});
  const upload = (token, raw, size=raw.length) => call("/sp/picker/file",{raw,headers:{
    "X-Pick-Write":token, "X-Pick-Name":encodeURIComponent("نمونه تازه.pdf"), "Content-Length":String(size)
  }});
  const read = (token, headers=h, path=base) => route(new Request("https://site.test/tamin-poshtibani/api"+path,
    {headers:{...headers,"X-Pick-Read":token}}),env,ctx);
  const close = ticket => call(base,{method:"DELETE",headers:{...h,"X-Pick-Read":ticket.read}});
  const pdf = enc("%PDF-1.7\nfresh phone quote\n%%EOF");
  assert.equal((await call(base,{method:"POST",headers:EX})).status,403);
  const first = await start();
  assert.equal(first.status,200);
  const ticket = (await start()).data;
  assert.equal((await upload(first.data.write,pdf)).status,410);
  assert.equal((await read(ticket.read)).status,204);
  assert.equal((await upload(ticket.read,pdf)).status,410);
  assert.equal((await upload(ticket.write,enc("not pdf"))).status,422);
  assert.equal((await upload(ticket.write,pdf,pdf.length+1)).status,422);
  assert.equal((await upload(ticket.write,pdf,21*1048576)).status,413);
  assert.equal((await upload(ticket.write,pdf)).status,200);
  assert.equal((await upload(ticket.write,pdf)).status,410);
  assert.equal((await read(ticket.write)).status,410);
  assert.equal((await read(ticket.read,{})).status,401);
  assert.equal((await read(ticket.read,EX)).status,403);
  const other = DB.raw.prepare("SELECT id FROM sp_threads WHERE id<>?").get(thread.id);
  if (other) assert.ok([403,410].includes((await read(ticket.read,h,`/sp/thread/${other.id}/picker`)).status));
  const result = await read(ticket.read);
  assert.equal(result.status,200);
  assert.equal(result.headers.get("Content-Type"),"application/pdf");
  assert.equal(decodeURIComponent(result.headers.get("X-Pick-Name")),"نمونه تازه.pdf");
  assert.match(result.headers.get("Cache-Control"),/no-store/);
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()),pdf);
  assert.equal((await close(ticket)).status,200);
  assert.equal((await read(ticket.read)).status,410);
  assert.equal(count(),before);
  DB.raw.prepare("DELETE FROM sp_tg WHERE chat=?").run(String(id));
});

test("پیش‌فاکتور در قطع انبار پس از دریافت کامل، روی سرور خصوصی می‌ماند و فقط به بستهٔ معتبر می‌رسد", { skip: SKIP }, async () => {
  const { mkdtemp, readdir, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { invoiceFiles } = await import("../../../server/invoice-files.mjs");
  const dir = await mkdtemp(join(tmpdir(), "asli-invoice-"));
  const upstream = globalThis.fetch;
  const local = () => invoiceFiles(dir, env.SITE_ORIGIN, "test-only-invoice-key");
  const pdf = await readFile(new URL("./fixtures/supplier-upload.pdf", import.meta.url));
  let attempts = 0;
  try {
    env.INVOICE_FILES = local();
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith("https://sb.test/") && init.method === "POST") {
        assert.deepEqual(Buffer.from(await new Response(init.body).arrayBuffer()), pdf);
        attempts++;
        return new Response("Storage unavailable", {status:503});
      }
      return upstream(url, init);
    };
    const q = await call("/sp/x/send",{headers:EX,body:{assignment_id:1,item_ids:[12],supplier_name:"آزمایش پیوست محلی",phone:"09120000784",text:"آزمون",manual_sms:true}});
    assert.equal(q.status,200,JSON.stringify(q.data));
    const {thread_id:id,sms} = q.data;
    const H = {"X-SP-Session":(await call("/sp/login",{body:{k:keyOf(sms.text),password:passOf(sms.text)}})).data.session};
    const path = "/sp/thread/" + id;
    const line = (await call(path,{headers:H})).data.lines[0].id;
    const name = "پیش فاکتور شماره ۱۲.pdf";
    const submit = raw => call(path + "/submit-pf?ids=" + line + "&filename=" + encodeURIComponent(name),
      {headers:{...H,"Content-Type":"application/octet-stream"},raw});
    assert.equal((await submit(new Uint8Array())).status,422);
    assert.equal(attempts,0);
    await call("/sp/line/"+line,{method:"PUT",headers:H,body:{qty:50,price:2900}});
    await call(path+"/terms",{headers:H,body:{dtime:"5",pay:"نقدی",invoice:"رسمی",vat:"دارد",valid_days:7}});
    assert.equal((await call("/sp/line/"+line+"/ready",{headers:H,body:{on:true}})).status,200);
    const sub = await submit(pdf);
    assert.equal(sub.status,200,JSON.stringify(sub.data));
    assert.equal(attempts,1);
    const file = "/sp/bundle/" + sub.data.bundle_id + "/pf-url";
    assert.equal((await readdir(dir)).length,1);
    env.INVOICE_FILES = local();
    const get = (url, headers) => route(new Request(url, {headers}),env,ctx);
    const panel = env.SITE_ORIGIN + "/tamin-poshtibani/api" + file + "?content=1";
    assert.ok((await get(panel, {"X-Expert-Code":"9002"})).status >= 400);
    for (const h of [EX,H]) {
      const r = await get(panel,h);
      assert.equal(r.status,200);
      assert.equal(r.headers.get("content-type"),"application/pdf");
      assert.deepEqual(Buffer.from(await r.arrayBuffer()),pdf);
    }
    const signed = (await call(file,{headers:H})).data;
    assert.equal(signed.name,name);
    assert.deepEqual(Buffer.from(await (await get(signed.url)).arrayBuffer()),pdf);
    const bad = new URL(signed.url);
    bad.searchParams.set("sig","0".repeat(64));
    assert.equal((await get(bad)).status,404);
    const expired = await env.INVOICE_FILES.signedUrl(bad.searchParams.get("key"),-1);
    assert.equal((await get(expired)).status,404);
    assert.ok((await submit(pdf)).status >= 400);
    assert.equal((await readdir(dir)).length,1);
    assert.equal((await call(path,{headers:EX})).data.bundles.length,1);
  } finally {
    globalThis.fetch = upstream;
    delete env.INVOICE_FILES;
    await rm(dir, {recursive:true,force:true});
  }
});
