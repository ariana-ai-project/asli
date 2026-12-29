/**
 * پنل تأمین‌کننده — مسیرهای HTTP زیر /tamin-poshtibani/api/sp/*
 *
 * سه راه احراز هویت، یک وضعیت:
 *   X-SP-Session  نشستِ تأمین‌کننده بعد از ورود با لینک و رمز پیامک (پنل وب)
 *   X-TG-Init     initData مینی‌اپ تلگرام — بات مکاتبات (نقشِ گفت‌وگوی وصل‌شده، sp_tg) یا بات کارشناسان (کارشناسِ همان گفت‌وگو)
 *   X-Expert-Code کد کارشناس (صفحهٔ مکاتبات در مرورگر) — همان کد پنل کارشناس
 *
 * فایل‌ها خام به انبار می‌روند. سرور برای ذخیرهٔ جایگزین پیش‌فاکتور، نسخهٔ محدود به ۲۰ مگابایت را تا پایان بارگذاری نگه می‌دارد.
 * پخش به تلگرام بعد از پاسخ (waitUntil) — کندیِ تلگرام کاربر پنل را معطل نمی‌کند.
 */
import { phonePicker, receivePhoneFile } from "./sp-picker.js";
import { HttpError } from "./http.js";
import { storage, storageKey, MAX_BYTES } from "./storage.js";
import * as C from "./sp-core.js";
import * as P from "./sp-push.js";
import { deliverSms, deliverPass, smsNote } from "./sp-sms.js";
import { aiKick, autoDecide, propDecide, propCardsNow } from "./ai-agent.js";
import { takeoverThread, handbackThread } from "./ai-takeover.js";
import { rate } from "./ai-rates.js";
import { runAiCheck } from "./sp-ai.js";
import { verifyInitData, tgIdentity } from "./tg-auth.js";
import { ingestVoice, VOICE_MAX } from "./sp-voice.js";
import { proformaData, proformaHtml, renderProformaDoc, PROFORMA_CSS } from "./pfdoc.js";
import { pfReadOn } from "./switches.js";
import { callForThread, offpfIngest, offpfDecide, submitOffpf, markSubmitted } from "./final-call.js";
import { negView, negSig, NEG_SIG_SQL } from "./neg-view.js";

const T = (v) => String(v == null ? "" : v).trim();
const int = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };

/* اعتبارِ initData در worker/tg-auth.js است (پنل کارشناس هم همان را می‌خواهد)؛ این‌جا برای آزمون‌ها دوباره صادر می‌شود */
export { verifyInitData };

async function whoAmI(request, env, deps) {
  const sess = T(request.headers.get("X-SP-Session"));
  if (sess) {
    const s = await C.sessionOf(env, sess);
    if (!s) throw new HttpError("نشست شما تمام شده است؛ دوباره وارد شوید.", 401, { relogin: true });
    return { supplier: s, side: "s", session: sess };
  }
  const init = request.headers.get("X-TG-Init");
  if (init) {
    const id = await tgIdentity(env, init);
    if (!id) throw new HttpError("اعتبار مینی‌اپ تلگرام تأیید نشد؛ صفحه را از داخل بات دوباره باز کنید.", 401);
    /* مینی‌اپِ بات کارشناسان: همان کارشناسی که گفت‌وگویش به حسابش گره خورده */
    if (id.bot === "main") {
      const ex = await env.DB.prepare("SELECT id, name, label, active FROM experts WHERE telegram_chat=? AND active=1").bind(String(id.user.id)).first();
      if (ex) return { expert: ex, side: "e" };
      throw new HttpError("این حساب تلگرام به هیچ کارشناسی وصل نیست؛ از پنل کارشناس «اتصال به تلگرام» را بزنید.", 401);
    }
    /* مینی‌اپِ بات مکاتبات: نقشِ فعلیِ همان گفت‌وگو (یک گفت‌وگو می‌تواند هر دو هویت را داشته باشد) */
    const row = await P.tgRow(env, id.user.id);
    if (row && row.role === "s" && row.phone_id) { const s = await C.phoneIdentity(env, row.phone_id); if (s) return { supplier: s, side: "s", tg: row }; }
    if (row && row.role === "e" && row.expert_id) {
      const ex = await env.DB.prepare("SELECT id, name, label, active FROM experts WHERE id=?").bind(row.expert_id).first();
      if (ex && ex.active) return { expert: ex, side: "e", tg: row };
    }
    throw new HttpError("این حساب تلگرام هنوز به سامانه وصل نیست: تأمین‌کننده لینکِ پیامک را در بات باز کند؛ کارشناس «بات مکاتبات» را از بات کارشناسان.", 401, { tg_unbound: true });
  }
  if (T(request.headers.get("X-Expert-Code"))) return { expert: await deps.requireExpert(request, env), side: "e" };
  throw new HttpError("وارد نشده‌اید.", 401);
}

/** کارِ بعد از پاسخ: در Worker با waitUntil، در تست همان‌جا */
async function later(ctx, fn) {
  const p = Promise.resolve().then(fn).catch((e) => console.error("sp later", e && e.message));
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(p); else await p;
}

import { avalKey } from "./expert-voice.js";
async function readDraftFile(request, env, thread) {
  if (!avalKey(env) && !env.ANTHROPIC_API_KEY) throw new HttpError("خوانش پیش‌فاکتور در دسترس نیست. فرم را دستی تکمیل کنید.", 503);
  const used = () => new HttpError("از امکان خوانش این استعلام قبلاً استفاده کرده‌اید. فرم را دستی تکمیل کنید.", 409, { draft_read_used: true });
  if (await C.draftReadUsed(env, thread)) throw used();
  if (!request.body) throw new HttpError("فایلی دریافت نشد.", 422);
  const lines = ((await env.DB.prepare("SELECT * FROM sp_lines WHERE thread_id=? AND unavailable=0 ORDER BY id")
    .bind(thread.id).all()).results || []).filter((l) => C.LINE_EDITABLE.includes(l.state));
  if (!lines.length) throw new HttpError("قلم قابل ویرایشی برای خوانش وجود ندارد.", 422);
  const chunks = [];
  let size = 0;
  for await (const bytes of request.body) {
    size += bytes.length;
    if (size > 10 * 1048576) throw new HttpError("حداکثر حجم فایل ده مگابایت است.", 413);
    for (let i = 0; i < bytes.length; i += 16384) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  }
  if (!size) throw new HttpError("فایل خالی است.", 422);
  const binary = chunks.join("");
  let mime = (request.headers.get("Content-Type") || "application/octet-stream").split(";")[0].trim().toLowerCase();
  if (mime === "application/octet-stream" && binary.startsWith("%PDF-")) mime = "application/pdf";
  const claim = await env.DB.prepare("INSERT INTO sp_draft_reads (supplier_id,request_key,used_at) VALUES (?,?,?) ON CONFLICT(supplier_id,request_key) DO NOTHING")
    .bind(thread.supplier_id, C.draftReadKey(thread), Date.now()).run();
  if (!claim.meta.changes) throw used();
  try {
    return await runAiCheck(env, { lines, terms: {}, mime, draftFile: btoa(binary) });
  } catch (e) {
    if (e instanceof HttpError && [429,502,503,504].includes(e.status)) {
      await env.DB.prepare("DELETE FROM sp_draft_reads WHERE supplier_id=? AND request_key=?").bind(thread.supplier_id,C.draftReadKey(thread)).run();
      throw e;
    }
    throw new HttpError(e instanceof HttpError ? e.message : "خوانش فایل کامل نشد. فرم را دستی تکمیل کنید.",
      e instanceof HttpError ? e.status : 502, { draft_read_used: true });
  }
}

const meOut = (s) => ({ name: s.name, phone: C.maskPhone(s.phone), label: s.label, k: s.k });

/** بدنهٔ خام درخواست به انبار؛ خروجی: {skey, filename, mime, size} */
async function storeBody(env, request, url, aid, prefix) {
  const store = storage(env);
  if (!store) throw new HttpError("انبار فایل هنوز به سامانه وصل نیست.", 503);
  let size = int(request.headers.get("content-length")) || 0;
  if (size > MAX_BYTES) throw new HttpError(`حجم فایل بیشتر از ${Math.round(MAX_BYTES / 1048576)} مگابایت است.`, 413);
  if (!request.body) throw new HttpError("فایلی نرسید.");
  const filename = T(url.searchParams.get("filename")).slice(0, 120) || "file";
  let mime = (request.headers.get("content-type") || "application/octet-stream").split(";")[0].trim().toLowerCase();
  const fallback = (prefix === "sp-pf" || prefix === "offpf") && env.INVOICE_FILES;
  let body = request.body;
  if (fallback) {
    // A failed remote PUT consumes its stream. Keep a bounded, replayable copy,
    // counting actual bytes even for chunked requests from a reverse proxy.
    const chunks = [];
    let actual = 0;
    for await (const chunk of body) {
      actual += chunk.length;
      if (actual > MAX_BYTES) throw new HttpError("حداکثر حجم فایل ۲۰ مگابایت است.", 413);
      chunks.push(chunk);
    }
    if (!actual || (size && size !== actual)) throw new HttpError("فایل خالی یا ناقص است. دوباره انتخاب کنید.", 422);
    size = actual;
    body = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) { body.set(chunk, at); at += chunk.length; }
    if (String.fromCharCode(...body.subarray(0,5)) === "%PDF-") mime = "application/pdf";
  }
  if (prefix === "sp-pf" && (request.headers.get("content-length")==="0" ||
      !(/^(application\/pdf|image\/[^;]+)/i.test(mime) || (mime==="application/octet-stream" && /\.(pdf|jpg|jpeg|png|webp)$/i.test(filename)))))
    throw new HttpError("پیش‌فاکتور را به‌صورت PDF یا تصویر بفرستید.",422);
  let skey = storageKey(aid, `${prefix}-${filename}`);
  try {
    try {
      await store.put(skey, body, { contentType: mime, size: size || undefined,
        signal: fallback ? AbortSignal.timeout(15000) : undefined });
    } catch (e) {
      if (!fallback) throw e;
      console.warn("Using private invoice fallback", {assignment:aid, error:e.name});
      skey = await fallback.put(body, mime);
    }
  } catch (error) {
    console.error("Supplier attachment upload failed", { path: url.pathname, assignment: aid, error: error.name });
    throw new HttpError("پیوست ذخیره نشد. لطفاً دوباره تلاش کنید.", 502);
  }
  return { skey, filename, mime, size: size || null };
}

async function signed(env, key, seconds = 300) {
  const store = storage(env);
  if (!store || !store.signedUrl) throw new HttpError("انبار فایل هنوز به سامانه وصل نیست.", 503);
  return store.signedUrl(key, seconds);
}

// Keep signed links for existing clients. The panel streams only after checking thread access.
async function attachment(env, key, name, mime) {
  const store = storage(env);
  if (!store) throw new HttpError("انبار فایل در دسترس نیست.", 503);
  const file = await store.get(key);
  if (!file) throw new HttpError("پیوست در انبار پیدا نشد.", 404);
  const type = T(mime || file.contentType).split(";")[0].trim().toLowerCase();
  const safe = /^(application\/pdf|image\/(png|jpeg|webp|gif))$/.test(type);
  return new Response(file.body, { headers: {
    "content-type": safe ? type : "application/octet-stream",
    "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(name || "file"),
    "x-content-type-options": "nosniff", "cache-control": "private, no-store",
  } });
}

/**
 * مسیرهای /sp/*؛ اگر مسیر مال این‌جا نیست null.
 * deps: {requireExpert, readJson, json} از api.js — همان احراز کارشناس و همان شکلِ پاسخ.
 */
export async function spRoute(request, env, ctx, path, m, url, deps) {
  if (!path.startsWith("/sp/")) return null;
  const { json, readJson } = deps;
  let mm;

  /* --- عمومی --- */
  if (path === "/sp/invoice-link" && m === "GET" && env.INVOICE_FILES) return env.INVOICE_FILES.download(url);
  if (path === "/sp/picker/file" && m === "POST") return receivePhoneFile(request);
  if (path === "/sp/info" && m === "GET") {
    const bot = await C.spBotUser(env);
    const poll = env.spPolling;
    const connection = poll ? { mode: "polling", state: poll.state, lastOk: poll.lastOk || null } : undefined;
    return json({ bot, connection, botUrl: C.botLink(bot), company: C.COMPANY(env), labels: C.FILE_LABELS, telegram: !!env.TG_SP_BOT_TOKEN });
  }
  // ثبت باز شدن صفحه با کلید همان شماره. ورود موفق جدا ثبت می‌شود.
  if (path === "/sp/open" && m === "POST") {
    const b = await readJson(request);
    const tid = int(b.thread_id);
    // بعضی الگوهای پیامک فقط کلید شماره را دارند. لینک مشترک را به چند درخواست نسبت نده.
    if (T(b.k) && (tid || !b.thread_id)) await env.DB.prepare(`UPDATE sp_threads SET link_opened_at=?
      WHERE link_opened_at IS NULL AND phone_id=(SELECT id FROM sp_phones WHERE k=?)
        AND id=COALESCE(?,(SELECT MIN(id) FROM sp_threads WHERE phone_id=(SELECT id FROM sp_phones WHERE k=?) HAVING COUNT(*)=1))`)
      .bind(Date.now(),T(b.k),tid || null,T(b.k)).run();
    return json({ok:true});
  }
  if (path === "/sp/login" && m === "POST") {
    const b = await readJson(request);
    const s = await C.login(env, b.k, b.password);
    return json({ ok: true, session: await C.newSession(env, s.phone_id, "web"), me: meOut(s) });
  }
  if (path === "/sp/resend" && m === "POST") {
    const b = await readJson(request);
    const r = await C.resendPassword(env, b.k);
    const d = await deliverPass(env, r).catch((e) => ({ sent: false, error: e.message, where: "" }));
    /* رمز فقط به گوشیِ خودِ تأمین‌کننده می‌رود؛ اگر پیامکِ واقعی نرفت، همان شبیه‌سازی (متن در گفت‌وگوی کارشناس).
       simulated: پیامک واقعاً نرفت. demo نامِ قدیمیِ همین است (ربطی به «تأمین‌کنندهٔ فرضی» نداشت) و برای صفحه‌های ذخیره‌شده در
       مرورگر هنوز فرستاده می‌شود */
    return json({ ok: true, to: r.masked, sent: !!d.sent, simulated: !d.sent, demo: !d.sent, note: d.sent ? ""
      : d.where ? `پیامکِ واقعی ${d.error ? "نرفت" : "فعلاً خاموش است"}؛ متنِ پیامک (با رمز تازه) در ${d.where} آمد و کارشناس خرید آن را به شما می‌رساند.`
        : "پیامک فرستاده نشد و هنوز کارشناسی برای این شماره استعلامی نفرستاده؛ با کارشناس خرید تماس بگیرید." });
  }

  const who = await whoAmI(request, env, deps);

  if ((mm = /^\/sp\/thread\/(\d+)\/picker$/.exec(path)) && ["GET", "POST", "DELETE"].includes(m)) {
    if (who.side !== "s") throw new HttpError("فقط تأمین‌کننده می‌تواند فایل انتخاب کند.", 403);
    const th = await C.threadFor(env, mm[1], who);
    return phonePicker(request, th, who);
  }

  /* --- هر دو طرف --- */
  if ((mm = /^\/sp\/thread\/(\d+)$/.exec(path)) && m === "GET") {
    const th = await C.threadFor(env, mm[1], who, { read: true });
    /* «📨 فراخوانِ پیش‌فاکتورِ رسمی» (worker/final-call.js): شمارهٔ پیشنهاد، مهلت، وضعیت و آخرین پیش‌فاکتورِ رسمی */
    const full = await C.threadFull(env, th, who.side);
    if (who.side === "s" && !th.panel_seen_at) await env.DB.prepare("UPDATE sp_threads SET panel_seen_at=? WHERE id=? AND panel_seen_at IS NULL")
      .bind(Date.now(),th.id).run();
    if (who.side === "e") Object.assign(full.thread,{panel_seen_at:th.panel_seen_at,link_opened_at:th.link_opened_at});
    full.final_call = await callForThread(env, th, who.side).catch((e) => { console.error("final call thread", e && e.message); return null; });
    /* «🧭 مذاکرهٔ کارشناس هوشمند» (worker/neg-view.js): دور، حرکت، پیشنهادها، هدف و حد و سندِ راهبرد — فقط سمتِ کارشناس و فقط
       گفت‌وگوی کارشناس هوشمند؛ تأمین‌کننده (پنل و بات) هرگز این کلید را نمی‌گیرد */
    if (who.side === "e" && th.ai && th.ai.ai) full.neg = await negView(env, th).catch((e) => { console.error("neg view", e && e.message); return null; });
    return json(full);
  }
  if (path === "/sp/poll" && m === "GET") {
    const th = await C.threadFor(env, url.searchParams.get("t"), who, { read: true });
    const r = await C.poll(env, th, who.side, url.searchParams.get("since"));
    /* امضای کارتِ «🧭 مذاکره»: اگر عوض شد، صفحه فقط همان کارت را از /sp/x/thread/:id/neg تازه می‌کند — دو جست‌وجو با کلیدِ اصلی */
    if (who.side === "e" && th.ai && th.ai.ai) r.neg = negSig(await env.DB.prepare(NEG_SIG_SQL).bind(th.id).first().catch(() => null));
    return json(r);
  }
  if ((mm = /^\/sp\/thread\/(\d+)\/msg$/.exec(path)) && m === "POST") {
    const th = await C.threadFor(env, mm[1], who);
    const r = await C.postMsg(env, th, who.side, (await readJson(request)).text);
    await later(ctx, () => P.pushMsgs(env, th, r.msgs));
    /* گفت‌وگوی کارشناس هوشمند: پیامِ تأمین‌کننده گامِ مذاکره را همان لحظه می‌زند (worker/ai-agent.js)؛ پاسخِ کارشناس به «🚨 پرسش از کارشناس»
       اجرا را همان لحظه سررسید می‌کند (askAnswered) و Cronِ دقیقهٔ بعد ادامه می‌دهد */
    if (who.side === "s") aiKick(env, ctx, th.id);
    return json({ ok: true, msgs: r.msgs });
  }
  /* «پاک کردن گفت‌وگو» — فقط از صفحهٔ همین طرف؛ پیام‌ها در دیتابیس می‌مانند */
  if ((mm = /^\/sp\/thread\/(\d+)\/clear$/.exec(path)) && m === "POST") {
    const th = await C.threadFor(env, mm[1], who);
    return json(await C.clearMsgs(env, th, who.side));
  }
  /* صدای یک پیامِ صوتی — هر دو طرفِ همان گفت‌وگو؛ از خودِ Worker (انبار KV لینک امضاشده ندارد) */
  if ((mm = /^\/sp\/msg\/(\d+)\/attachment$/.exec(path)) && m === "GET") {
    const msg = await env.DB.prepare("SELECT thread_id,meta_json FROM sp_msgs WHERE id=? AND who='s' AND kind='text'").bind(int(mm[1])).first();
    const file = msg && C.msgOut(msg).meta?.attachment;
    if (!file?.key) throw new HttpError("پیوست پیدا نشد.", 404);
    await C.threadFor(env, msg.thread_id, who, { read: true });
    if (url.searchParams.get("content") === "1") return attachment(env, file.key, file.name, file.mime);
    return json({ url: await signed(env, file.key), name: file.name });
  }
  if ((mm = /^\/sp\/msg\/(\d+)\/voice$/.exec(path)) && m === "GET") {
    const v = await C.voiceOf(env, who, mm[1]);
    const store = storage(env);
    const f = store ? await store.get(v.key) : null;
    if (!f) throw new HttpError("صدای این پیام در انبار پیدا نشد.", 404);
    return new Response(f.body, { headers: { "content-type": v.mime || f.contentType || "audio/webm", "cache-control": "private, max-age=86400" } });
  }
  if ((mm = /^\/sp\/file\/(\d+)\/url$/.exec(path)) && m === "GET") {
    const f = await C.fileFor(env, who, mm[1]);
    if (url.searchParams.get("content") === "1") return attachment(env, f.skey, f.filename, f.mime);
    return json({ url: await signed(env, f.skey), name: f.filename });
  }
  if ((mm = /^\/sp\/bundle\/(\d+)\/pf-url$/.exec(path)) && m === "GET") {
    const b = await C.proformaOfBundle(env, who, mm[1]);
    if (url.searchParams.get("content") === "1") return attachment(env, b.pf_key, b.pf_name, b.pf_mime);
    return json({ url: await signed(env, b.pf_key), name: b.pf_name });
  }
  /* پیش‌فاکتورِ تولیدیِ یک بسته (فاز ۴؛ worker/pfdoc.js): format=docx فایل Word، وگرنه HTMLِ همان برای دیدن و چاپ به PDF */
  if ((mm = /^\/sp\/bundle\/(\d+)\/proforma$/.exec(path)) && m === "GET") {
    const { b, th, lines, terms } = await C.bundleProforma(env, who, mm[1]);
    const d = C.proformaInput(env, th, lines, terms, { no: b.id, at: b.created_at });
    const name = `پیش‌فاکتور ${th.supplier_name} — درخواست ${th.request_id}`;
    if (url.searchParams.get("format") === "docx") {
      return new Response(await renderProformaDoc(d), { headers: {
        "content-type": C.DOCX_MIME, "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${name}.docx`)}`, "cache-control": "private, no-store",
      } });
    }
    return json({ html: proformaHtml(d), css: PROFORMA_CSS, name });
  }

  /* --- تأمین‌کننده --- */
  if (who.side === "s") {
    const sup = who.supplier;
    if (path === "/sp/me" && m === "GET") {
      const bot = await C.spBotUser(env);
      return json({ me: meOut(sup), threads: await C.supplierThreads(env, sup), labels: C.FILE_LABELS, company: C.COMPANY(env),
        bot, botLogin: C.botLink(bot, "s" + sup.k), via: who.tg ? "telegram" : "web", term_enums: C.TERM_ENUMS, term_fa: C.TERM_FA,
        term_required: C.TERM_REQUIRED, pf_read: await pfReadOn(env) });
    }
    if ((mm = /^\/sp\/thread\/(\d+)\/read-pdf$/.exec(path)) && m === "POST") {
      const th = await C.threadFor(env, mm[1], who);
      return json(await readDraftFile(request, env, th));
    }
    /* «👁 پیش‌نمایش پیش‌فاکتور» (فاز ۴): همان پیش‌فاکتوری که سامانه از فیلدهای ذخیره‌شده می‌سازد؛ خانه‌های لازمِ خالی قرمز */
    if ((mm = /^\/sp\/thread\/(\d+)\/preview$/.exec(path)) && m === "POST") {
      const b = await readJson(request);
      const { th, lines, terms, missing } = await C.previewTarget(env, sup, mm[1], b.line_ids);
      /* format=docx: همان پیش‌نمایش به‌شکل Word (پیش از ارسال؛ بات: sg:) */
      if (url.searchParams.get("format") === "docx") {
        return new Response(await renderProformaDoc(C.proformaInput(env, th, lines, terms)), { headers: {
          "content-type": C.DOCX_MIME, "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`پیش‌نمایش پیش‌فاکتور — درخواست ${th.request_id}.docx`)}`,
          "cache-control": "private, no-store" } });
      }
      const input = C.proformaInput(env, th, lines, terms);
      const html = proformaHtml(input, { missing });
      const { sum, vat, grand, credit } = proformaData(input);
      return json({ ok: true, html, totals: { sum, vat, grand, credit }, css: PROFORMA_CSS, missing, ready: !missing.length, line_ids: lines.map((l) => l.id) });
    }
    if (path === "/sp/logout" && m === "POST") {
      if (!who.tg && (await readJson(request)).session_only === true) {
        await C.endWebSession(env, who.session);
        return json({ ok: true });
      }
      await C.logout(env, sup.phone_id, who.session);
      /* خروج از مینی‌اپ: فقط هویتِ تأمین‌کننده برداشته می‌شود؛ اگر همین گفت‌وگو کارشناس هم هست، با همان می‌ماند */
      if (who.tg) {
        if (who.tg.expert_id) await env.DB.prepare("UPDATE sp_tg SET phone_id=NULL, role='e', focus=NULL, flow_json=NULL WHERE chat=?").bind(who.tg.chat).run();
        else await env.DB.prepare("DELETE FROM sp_tg WHERE chat=?").bind(who.tg.chat).run();
      }
      return json({ ok: true });
    }
    /* پیامِ صوتی از پنل وب: بدنه خودِ صدا (MediaRecorder)، dur ثانیه؛ پاسخ بی متنِ پیاده‌شده (msgFor) */
    if ((mm = /^\/sp\/thread\/(\d+)\/voice$/.exec(path)) && m === "POST") {
      const th = await C.threadFor(env, mm[1], who);
      const size = int(request.headers.get("content-length")) || 0;
      if (size > VOICE_MAX) throw new HttpError("پیام صوتی بیش از حد بلند است (حداکثر ۱۰ مگابایت).", 413);
      const bytes = await request.arrayBuffer();
      const r = await ingestVoice(env, ctx, th, { bytes, mime: request.headers.get("content-type"), dur: Math.min(int(url.searchParams.get("dur")) || 0, 3600) || null },
        (fn) => later(ctx, fn));
      return json({ ok: true, msgs: r.msgs.map((x) => C.msgFor(x, "s")) });
    }
    if ((mm = /^\/sp\/line\/(\d+)$/.exec(path)) && m === "PUT") return json(await C.lineSave(env, sup, mm[1], await readJson(request)));
    if ((mm = /^\/sp\/line\/(\d+)\/ready$/.exec(path)) && m === "POST") return json(await C.lineReady(env, sup, mm[1], !!(await readJson(request)).on));
    if ((mm = /^\/sp\/line\/(\d+)\/availability$/.exec(path)) && m === "POST") return json(await C.lineAvailability(env, sup, mm[1], (await readJson(request)).available));
    if ((mm = /^\/sp\/line\/(\d+)\/model$/.exec(path)) && m === "POST") return json(await C.createSupplierModel(env, sup, mm[1], await readJson(request)));
    if ((mm = /^\/sp\/thread\/(\d+)\/terms$/.exec(path)) && (m === "POST" || m === "PUT")) return json(await C.termsSave(env, sup, mm[1], await readJson(request)));
    /* «🧾 پیش‌فاکتورِ رسمی» (worker/final-call.js): بدنه خودِ فایل است. stage=call در پنجرهٔ فراخوان؛ stage=submit پیش از «📤 ارسال» وقتی
       کارشناس «پیش‌فاکتورِ رسمی 🔒» گذاشته (ids: اقلامِ آمادهٔ ارسال). مدل سند را با پیشنهاد می‌سنجد و حکم برمی‌گردد */
    if ((mm = /^\/sp\/thread\/(\d+)\/offpf$/.exec(path)) && m === "POST") {
      const th = await C.threadFor(env, mm[1], who);
      const stage = url.searchParams.get("stage") === "submit" ? "submit" : "call";
      const ids = T(url.searchParams.get("ids")).split(",").map(int).filter(Boolean);
      const f = await storeBody(env, request, url, th.assignment_id, "offpf");
      try {
        const r = await offpfIngest(env, { aid: th.assignment_id, name: th.supplier_name, threadId: th.id, file: f, channel: who.tg ? "telegram" : "panel",
          by: `supplier:${sup.supplier_id}`, stage, lineIds: ids });
        return json({ ok: true, ...r });
      } catch (e) { const store = storage(env); if (store) await later(ctx, () => store.remove(f.skey)); throw e; }
    }
    if ((mm = /^\/sp\/offpf\/(\d+)\/decide$/.exec(path)) && m === "POST") {
      const b = await readJson(request);
      return json(await offpfDecide(env, mm[1], { replace: !!b.replace, by: `supplier:${sup.supplier_id}` }, who));
    }
    if ((mm = /^\/sp\/thread\/(\d+)\/submit$/.exec(path)) && m === "POST") {
      const sb = await readJson(request);
      /* «پیش‌فاکتورِ رسمی 🔒»: همان پیش‌فاکتورِ سنجیده‌شده پیوستِ بسته می‌شود */
      const th0 = await C.threadFor(env, mm[1], who);
      const want = Array.isArray(sb.line_ids) && sb.line_ids.length ? new Set(sb.line_ids.map(int)) : null;
      const rl = ((await env.DB.prepare("SELECT id, item_id FROM sp_lines WHERE thread_id=? AND state='ready' AND unavailable=0").bind(th0.id).all()).results || []).filter((l) => !want || want.has(l.id));
      const op = rl.length ? await submitOffpf(env, th0, rl, sb.offpf_id) : null;
      const r = await C.submitLines(env, sup, mm[1], sb.line_ids, op ? { skey: op.skey, filename: op.filename, mime: op.mime, size: op.size } : undefined);
      if (op) await markSubmitted(env, op, r.bundle_id);
      /* فاز ۴ب گام ۳: در کارِ کارشناس هوشمند بستهٔ ارسالی (در چارچوبِ قفل‌ها) همان لحظه تأیید نهایی می‌شود — بی مدل */
      const auto = await autoDecide(env, r.thread.id).catch((e) => { console.error("ai auto", e && e.message); return null; });
      await later(ctx, () => P.pushMsgs(env, r.thread, [...r.msgs, ...(auto ? auto.msgs : [])]));
      /* «⏱ با مهلت»: کارتِ «🏁 تأیید نهایی»ِ پیشنهادشده بیرون از پاسخ، همین حالا در بات کارشناسان */
      if (auto && auto.props && auto.props.length) await later(ctx, () => propCardsNow(env, auto.props));
      aiKick(env, ctx, r.thread.id);
      return json({ ok: true, bundle_id: r.bundle_id, state: auto && auto.ids.includes(r.bundle_id) ? "final" : r.state });
    }
    /* فاز ۴ب گام ۳ (تصمیم ۲۵): «✏️ اصلاحِ پیشنهاد» — پیشنهادِ تأییدنهایی‌شده در کارِ زندهٔ کارشناس هوشمند دوباره قابل ویرایش می‌شود */
    if ((mm = /^\/sp\/line\/(\d+)\/revise$/.exec(path)) && m === "POST") {
      const r = await C.lineRevise(env, sup, mm[1]);
      const th = await C.threadRow(env, r.thread_id);
      if (th) await later(ctx, () => P.pushMsgs(env, th, r.msgs));
      return json({ ok: true, state: r.state });
    }
    /* ارسالِ مشخصات همراه با پیش‌فاکتور، یک‌جا: بدنه خودِ فایل است، اقلام در ids (۱,۲,…) */
    if ((mm = /^\/sp\/thread\/(\d+)\/submit-pf$/.exec(path)) && m === "POST") {
      const th = await C.threadFor(env, mm[1], who);
      const ids = url.searchParams.has("ids") ? T(url.searchParams.get("ids")).split(",").map(Number) : [];
      /* «پیش‌فاکتورِ رسمی 🔒»: پیوستِ بی‌سنجش پذیرفته نیست — اول «🧾 پیش‌فاکتورِ رسمی» (sp/thread/:id/offpf) */
      const rl = ((await env.DB.prepare("SELECT id, item_id FROM sp_lines WHERE thread_id=? AND state='ready' AND unavailable=0").bind(th.id).all()).results || []).filter((l) => !ids.length || ids.includes(l.id));
      if (rl.length) await submitOffpf(env, th, rl, null);
      const f = await storeBody(env, request, url, th.assignment_id, "sp-pf");
      let r;
      try { r = await C.submitLines(env, sup, th.id, ids.length ? ids : null, f); }
      catch (e) { const store = storage(env); if (store) await later(ctx, () => store.remove(f.skey)); throw e; }
      const auto = await autoDecide(env, r.thread.id).catch((e) => { console.error("ai auto", e && e.message); return null; });
      await later(ctx, () => P.pushMsgs(env, r.thread, [...r.msgs, ...(auto ? auto.msgs : [])]));
      if (auto && auto.props && auto.props.length) await later(ctx, () => propCardsNow(env, auto.props));
      aiKick(env, ctx, r.thread.id);
      return json({ ok: true, bundle_id: r.bundle_id, state: auto && auto.ids.includes(r.bundle_id) ? "final" : r.state });
    }
    if ((mm = /^\/sp\/line\/(\d+)\/file$/.exec(path)) && m === "POST") {
      const target = await C.fileTarget(env, sup, mm[1], url.searchParams.get("label"));
      const th = await C.threadFor(env, target.line.thread_id, who);
      const f = await storeBody(env, request, url, th.assignment_id, "sp");
      const r = await C.addFile(env, sup, target, { ...f, note: url.searchParams.get("note") });
      await later(ctx, () => P.pushMsgs(env, th, r.msgs));
      aiKick(env, ctx, th.id);
      return json({ ok: true, id: r.id });
    }
    if ((mm = /^\/sp\/file\/(\d+)$/.exec(path)) && m === "DELETE") {
      const r = await C.delFile(env, sup, mm[1]);
      const store = storage(env);
      if (store && r.skey) await later(ctx, () => store.remove(r.skey));
      return json({ ok: true });
    }
    if ((mm = /^\/sp\/bundle\/(\d+)\/proforma$/.exec(path)) && m === "POST") {
      const tg = await C.proformaTarget(env, sup, mm[1]);
      const f = await storeBody(env, request, url, tg.th.assignment_id, "sp-pf");
      const store = storage(env);
      let r;
      try { r = await C.setProforma(env, tg, f); }
      catch (e) { if (store) await later(ctx, () => store.remove(f.skey)); throw e; }
      if (r.old && store) await later(ctx, () => store.remove(r.old));
      await later(ctx, () => P.pushMsgs(env, r.thread, r.msgs));
      aiKick(env, ctx, r.thread.id);
      return json({ ok: true });
    }
    throw new HttpError("مسیر پیدا نشد.", 404);
  }

  /* --- کارشناس --- */
  const ex = who.expert;
  if ((mm = /^\/sp\/x\/thread\/(\d+)\/hide$/.exec(path)) && m === "POST") {
    const th = await C.threadFor(env,mm[1],who,{read:true});
    return json(await C.hideThread(env, th, ex.id));
  }
  if ((mm = /^\/sp\/x\/thread\/(\d+)\/remind$/.exec(path)) && m === "POST") {
    const th = await C.threadFor(env, mm[1], who);
    const sms = await C.reminderSms(env, th);
    const d = await deliverSms(env, { ...sms, expertId: ex.id, threadId: th.id, supplier: th.supplier_name, kind: "rfq" }, { sim: "none" });
    if (!d.sent) throw new HttpError("ارسال پیامک یادآوری انجام نشد. وضعیت درگاه پیامک را بررسی کنید.", 502);
    return json({ ok: true, note: smsNote(d, C.maskPhone(sms.to)) });
  }
  if ((mm = /^\/sp\/x\/quote\/(\d+)$/.exec(path)) && m === "GET") {
    const row = await env.DB.prepare(`SELECT l.thread_id, l.id, l.item_id, l.title, l.model_no
      FROM quotes q JOIN sp_lines l ON l.quote_id=q.id AND l.item_id=q.item_id AND l.bundle_id=q.origin_ref
      JOIN sp_threads t ON t.id=l.thread_id AND t.assignment_id=q.assignment_id
      JOIN assignments a ON a.id=t.assignment_id AND a.expert_id=? AND a.closed_at IS NULL
      JOIN items i ON i.id=l.item_id AND i.assignment_id=a.id AND i.state='open'
      WHERE q.id=? AND q.origin='supplier' AND l.state='final'`).bind(ex.id, Number(mm[1])).first();
    if (!row) throw new HttpError("پاسخ نهایی قابل استعلام مجدد نیست یا برای آن استعلام تازه‌ای باز شده است.",409);
    const th = await C.threadFor(env, row.thread_id, who);
    return json({ ...row, assignment_id:th.assignment_id, supplier:th.supplier_name, phone:th.phone, rev:th.rev });
  }
  if (path === "/sp/x/threads" && m === "GET") {
    return json({ ...(await C.expertThreads(env, ex)), me: { name: ex.name, label: ex.label }, bot: await C.spBotUser(env), via: who.tg ? "telegram" : "web",
      labels: C.FILE_LABELS, term_fa: C.TERM_FA, pf_read: await pfReadOn(env) });
  }
  /* اعلانِ گوشهٔ پنل کارشناس: پیام‌های تازهٔ تأمین‌کنندگان (هر چند ثانیه، از همهٔ صفحه‌های پنل) */
  if (path === "/sp/x/inbox" && m === "GET") return json(await C.expertInbox(env, ex, url.searchParams.get("since")));
  if (path === "/sp/x/items" && m === "GET") return json({ items: await C.sendableItems(env, ex, url.searchParams.get("aid")) });
  if (path === "/sp/x/phones" && m === "GET") return json({ phones: await C.phonesOfName(env, url.searchParams.get("name")) });
  /* شمارهٔ تازه برای تأمین‌کننده — از کارتِ تأمین‌کنندهٔ «بررسی سوابق» در پنل کارشناس (مهر ۱۴۰۵)؛ تیکِ «پنل» اختیاری */
  if (path === "/sp/x/phones" && m === "POST") return json({ ok: true, ...(await C.savePhone(env, ex.id, await readJson(request))) });
  if (path === "/sp/x/contact" && m === "POST") {
    const b = await readJson(request);
    await C.editContact(env, ex.id, b);
    return json({ phones: await C.phonesOfName(env,b.supplier_name) });
  }
  if (path === "/sp/x/send" && m === "POST") {
    const r = await C.spSend(env, ex, await readJson(request));
    await later(ctx, () => P.pushMsgs(env, { id: r.thread_id }, r.msgs));
    /* پیامکِ واقعی اگر درگاه وصل است (sp-sms.js)؛ متنِ با رمز فقط وقتی به پنل برمی‌گردد که پیامک نرفت */
    const d = await deliverSms(env, { smsId: r.sms.id, expertId: ex.id, threadId: r.thread_id, supplier: r.supplier.name, to: r.sms.to, label: r.sms.label,
      text: r.sms.text, pattern: r.sms.pattern, panel: r.links.panel, bot: r.links.bot, kind: "rfq" }, { sim: "none" });
    return json({ ...r, sms: { to: r.sms.to, label: r.sms.label, sent: d.sent, via: d.via, error: d.error, note: smsNote(d, C.maskPhone(r.sms.to)),
      ...(d.sent || env.SUPPLIER_PIN_SECRET ? {} : { text: r.sms.text }) } });
  }
  if ((mm = /^\/sp\/x\/bundle\/(\d+)\/decide$/.exec(path)) && m === "POST") {
    const b = await readJson(request);
    const r = await C.decide(env, ex, mm[1], T(b.action), { comment: b.comment });
    await later(ctx, () => P.pushMsgs(env, r.thread, r.msgs));
    return json({ ok: true, state: r.state, quote_ids: r.quote_ids, gaps: r.gaps, gen: r.gen });
  }
  /* جدول تطابق: پذیرفتنِ مغایرت (پیش‌فاکتور ملاک) — keys یا all */
  if ((mm = /^\/sp\/x\/bundle\/(\d+)\/accept$/.exec(path)) && m === "POST") {
    const b = await readJson(request);
    const r = await C.acceptRows(env, ex, mm[1], { keys: b.keys || b.key, on: b.on !== false, all: b.all === true });
    return json({ ok: true, accept: r.accept, ready: r.ready, problems: r.problems, gaps: r.gaps });
  }
  if ((mm = /^\/sp\/x\/bundle\/(\d+)\/ai$/.exec(path)) && m === "POST") {
    const b = await readJson(request);
    if (b.confirm !== true) throw new HttpError("خوانش هوشمند فقط با تأیید شما اجرا می‌شود.", 428);
    const tg = await C.aiTarget(env, ex, mm[1]);
    const ai = await runAiCheck(env, { fileUrl: await signed(env, tg.b.pf_key, 900), mime: tg.b.pf_mime, lines: tg.lines, terms: tg.terms });
    await C.saveAi(env, tg, ai);
    return json({ ok: true, ai });
  }
  if (path === "/sp/x/tglink" && m === "POST") return json(await C.expertLink(env, ex.id));
  /* «🚨 باز کردنِ اضطراری» و «🤖 برگرداندن به کارشناس هوشمند» (worker/ai-takeover.js) */
  if ((mm = /^\/sp\/x\/thread\/(\d+)\/takeover$/.exec(path)) && m === "POST") {
    const th = await C.threadFor(env, mm[1], who, { read: true });
    const r = await takeoverThread(env, ctx, ex, th, (await readJson(request)).reason);
    if (r.queued && deps.flush) deps.flush(r.queued);
    return json(r);
  }
  if ((mm = /^\/sp\/x\/thread\/(\d+)\/handback$/.exec(path)) && m === "POST") {
    const th = await C.threadFor(env, mm[1], who, { read: true });
    return json(await handbackThread(env, ex, th));
  }
  /* «🧭 مذاکرهٔ کارشناس هوشمند» (worker/neg-view.js): همان کلیدِ neg گفت‌وگو، برای تازه کردنِ کارت وقتی امضای نظرسنجی عوض شد */
  if ((mm = /^\/sp\/x\/thread\/(\d+)\/neg$/.exec(path)) && m === "GET") {
    const th = await C.threadFor(env, mm[1], who, { read: true });
    return json({ neg: th.ai && th.ai.ai ? await negView(env, th) : null });
  }
  /* «⏱ با مهلت»: ارسال، رد یا سرِ مهلتِ پیشنهادِ کارشناس هوشمند — {action: ok|no|due, reason, text, bundle} */
  if ((mm = /^\/sp\/x\/prop\/(\d+)$/.exec(path)) && m === "POST") {
    const r = await propDecide(env, ex, mm[1], await readJson(request));
    return json({ ok: true, state: r.state, thread_id: r.thread_id, ...(r.due_at ? { due_at: r.due_at } : {}) });
  }
  /* ⭐ امتیازِ کارشناس به کارِ کارشناس هوشمند — {kind: msg|thread|letter, msg_id|thread_id|letter_id, stars, note} (worker/ai-rates.js) */
  if (path === "/sp/x/rate" && m === "POST") return json(await rate(env, ex, await readJson(request)));
  throw new HttpError("مسیر پیدا نشد.", 404);
}
