/**
 * بات مکاتبات تأمین‌کنندگان (TG_SP_BOT_TOKEN) — «بات خالص و منو» در کنار مینی‌اپ، برای مقایسه.
 * همهٔ مکاتباتِ کارشناس با تأمین‌کننده این‌جاست (تصمیم مدیر، مهر ۱۴۰۵) — بات کارشناسان از آن چیزی نشان نمی‌دهد.
 *
 * دو نقش؛ یک گفت‌وگو می‌تواند هر دو هویت را داشته باشد (برای آزمودنِ هر دو سو با یک حساب) و با «🔁» عوضشان کند:
 *   کارشناس   — با لینک یک‌بارمصرف (/start e…) از «ارسال» در بات کارشناسان یا صفحهٔ مکاتبات وصل می‌شود.
 *               منوی ثابت: «لیست درخواست‌ها» ← تأمین‌کنندگانِ آن درخواست، و «لیست تأمین‌کنندگان» ← درخواست‌ها.
 *               انتخاب یک گفت‌وگو صفحه را پاک می‌کند و تاریخچهٔ کامل همان را می‌نویسد؛ هر متنی بعد از آن
 *               برای همان تأمین‌کننده می‌رود. پیامِ تأمین‌کنندهٔ دیگر هشدار و دکمهٔ «رفتن به این گفت‌وگو» دارد.
 *               جدول تطابقِ خوانش هوشمند، پذیرش مغایرت‌ها و تأیید نهایی هم همین‌جاست.
 *   تأمین‌کننده — با لینک پیامک (/start s…) و رمزِ همان پیامک. منو: استعلام‌ها، گفت‌وگو، پنل (مینی‌اپ)، خروج.
 *               پر کردن گام‌به‌گامِ مقدار و قیمت واحد، لایهٔ تازه و پیوست؛ «آمادهٔ ارسال» ← «ویرایش» یا «ارسال».
 *
 * وضعیت یکی است: همان توابع sp-core.js که پنل وب صدا می‌زند؛ هر تغییری این‌جا در پنل هم دیده می‌شود.
 * همیشه بی‌استثنا برمی‌گردد تا تلگرام آپدیت را دوباره نفرستد.
 */
import { esc, TgError } from "./telegram.js";
import { storage, storageKey, MAX_BYTES } from "./storage.js";
import * as C from "./sp-core.js";
import * as P from "./sp-push.js";
import { deliverPass } from "./sp-sms.js";
import { aiKick, autoDecide, propCardsNow } from "./ai-agent.js";
import { OFFER_LABELS, rangeTxt, payModes, priceRows, pricesMissing, PRICE_FA } from "./terms-locks.js";
import { runAiCheck, aiUsable } from "./sp-ai.js";
import { ENUMS } from "./quote-rules.js";
import { ingestVoice, VOICE_MAX } from "./sp-voice.js";
import * as V from "./sp-voicemode.js";
import { pfReadOn } from "./switches.js";
import { renderProformaDoc } from "./pfdoc.js";
import { callForThread, offpfIngest, offpfDecide, submitOffpf, markSubmitted, offpfRequired, fcWhen } from "./final-call.js";

const now = () => Date.now();
const T = (v) => String(v == null ? "" : v).trim();
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch (_) { return d; } };
const { fa, short } = P;

/* ------------------------------------------------------------------ */
/* وبهوک                                                                 */
/* ------------------------------------------------------------------ */
async function settingJson(env, key) {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first();
  try { return r ? JSON.parse(r.value) : null; } catch (_) { return null; }
}

/**
 * وبهوکِ این بات روی دامنهٔ سایت؛ نشانی و نام کاربریِ بات (getMe) در settings.spBot می‌ماند تا هر
 * درخواست دوباره به تلگرام نرود. `force` از /tg/setup مدیر.
 */
export async function ensureSpWebhook(env, origin, force) {
  if (env.spPolling) return { cached: true, ok: env.spPolling.state === "ready", transport: "polling", username: env.spPolling.username };
  if (!env.TG_SP_BOT_TOKEN || !env.TG_WEBHOOK_SECRET) return { ok: false, reason: "TG_SP_BOT_TOKEN یا TG_WEBHOOK_SECRET ست نشده است." };
  const want = `${C.siteOrigin(env, origin)}/tamin-poshtibani/api/tg/sp-webhook`;
  const cur = await settingJson(env, "spBot");
  if (!force && cur && cur.url === want && cur.username) return { ok: true, cached: true, ...cur };
  const api = P.spApi(env);
  await api.setWebhook(want, env.TG_WEBHOOK_SECRET);
  const me = await api.getMe();
  await api.call("setMyCommands", { commands: [{ command: "start", description: "منو" }, { command: "cancel", description: "انصراف از کار نیمه‌تمام" }] }).catch(() => {});
  const v = { url: want, username: me.username, id: me.id, at: now() };
  await env.DB.prepare("INSERT INTO settings (key,value,updated_at) VALUES ('spBot',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
    .bind(JSON.stringify(v), now()).run();
  return { ok: true, ...v };
}

/* ------------------------------------------------------------------ */
/* ورودی                                                                 */
/* ------------------------------------------------------------------ */
/* ctx (اختیاری): کارِ تأمین‌کننده در گفت‌وگوی کارشناس هوشمند، گامِ مذاکره را بعد از پاسخ می‌زند (aiKick، waitUntil) */
export async function receiveSpUpdate(env, u, ctx) {
  if (!Number.isSafeInteger(u?.update_id)) return { ok: true };
  const key = -(Math.abs(u.update_id) + 1e12);
  const fresh = await env.DB.prepare("INSERT INTO tg_seen (update_id,seen_at) VALUES (?,?) ON CONFLICT(update_id) DO NOTHING").bind(key, now()).run();
  if (!fresh.meta.changes) return { ok: true, duplicate: true };
  await handleSpUpdate(env, u, ctx);
  return { ok: true };
}

export async function handleSpUpdate(env, u, ctx) {
  try {
    if (u.message) return await onMessage(env, u.message, ctx);
    if (u.callback_query) return await onCallback(env, u.callback_query, ctx);
    const m = u.my_chat_member;
    if (m && m.chat && ["left", "kicked"].includes(m.new_chat_member && m.new_chat_member.status)) {
      await env.DB.prepare("DELETE FROM sp_tg WHERE chat=?").bind(String(m.chat.id)).run();
    }
  } catch (e) {
    console.error("sp bot update failed", e && e.message);
  }
  return { ok: true };
}

const WELCOME = "این بات برای مکاتبهٔ کارشناسان خرید شرکت و تأمین‌کنندگان است.\n\n"
  + "• <b>تأمین‌کننده:</b> لینک تلگرام پیامک را باز کنید و Start را بزنید. اگر چیزی باز نشد، فقط لینک پنل تأمین‌کننده را اینجا بفرستید. رمز را پس از درخواست بات وارد کنید.\n"
  + "• <b>کارشناس:</b> از «ارسال» در بات کارشناسان یا صفحهٔ مکاتبات، دکمهٔ «بات مکاتبات» را بزنید.";

async function plain(env, chat, text, kb) {
  return P.spApi(env).sendMessage(chat, text, kb).catch(() => null);
}
/** «⏱ با مهلت»: کارتِ «🏁 تأیید نهایی»ِ پیشنهادشده با ارسالِ بسته همین حالا در بات کارشناسان (ai-agent.js:propCardsNow) — بیرون از پاسخ اگر ctx هست */
function propCards(env, row, auto) {
  if (!auto || !auto.props || !auto.props.length) return null;
  const p = propCardsNow(env, auto.props);
  if (row._ctx && typeof row._ctx.waitUntil === "function") { row._ctx.waitUntil(p); return null; }
  return p;
}

async function onMessage(env, msg, ctx) {
  const chat = msg.chat && msg.chat.id;
  if (!chat || msg.chat.type !== "private") return { ok: true };
  const text = T(msg.text);
  const st = /^\/start(?:@\w+)?(?:\s+(\S+))?$/i.exec(text);
  const param = st ? st[1] || "" : "";
  const direct = /^s([0-9a-f]{12})(?:_t([1-9]\d{0,14}))?$/i.exec(param);
  const panel = /^https:\/\/[^\s/]+\/tamin-poshtibani\/supplier#k=([0-9a-f]{12})(?:&t=([1-9]\d{0,14}))?$/i.exec(text);
  const link = direct || panel;
  if (link) return startSupplier(env, chat, await P.tgRow(env, chat), link[1].toLowerCase(), msg.message_id, Number(link[2]) || null);
  if ((param && !/^e[0-9a-f]{24}$/.test(param)) || /\/supplier#k=|t\.me\/\w+\?start=s|🔑 رمز ورود/.test(text)) {
    return recoverLink(env, chat);
  }
  if (/^e[0-9a-f]{24}$/.test(param)) return startExpert(env, chat, await P.tgRow(env, chat), param, msg.message_id);
  const row = await P.tgRow(env, chat);
  if (!row) { await plain(env, chat, WELCOME); return { ok: true }; }
  P.track(row, msg.message_id);
  row._ctx = ctx;
  try {
    /* منتظرِ رمزِ تأمین‌کننده ولی هویتِ کارشناسی هم دارد: /start، انصراف یا دکمهٔ منوی کارشناس یعنی برگشت به
       نقش کارشناس — وگرنه هر متنی رمزِ اشتباه حساب می‌شد و گفت‌وگو در «منتظر رمز» گیر می‌کرد */
    const eMenu = Object.values(P.MENU.e).includes(text);
    if (row.role === "p" && row.expert_id && (st || eMenu || /^\/cancel$|^انصراف$/.test(text))) {
      row.role = "e"; P.setFlow(row, null);
      if (!eMenu) return await home(env, row, "باشد، ورودِ تأمین‌کننده کنار گذاشته شد.");
    }
    /* حالتِ صوت — رمزِ حالتِ صوت در صفحهٔ ورود (worker/sp-voicemode.js) */
    if (row.role === "v") return await V.voiceUpdate(env, row, msg, text, !!st, (why) => exitVoice(env, row, why));
    if (st) {
      if (row.role === "e" || row.role === "s") return await home(env, row, "سلام 👋");
      await P.send(env, row, WELCOME);
      return { ok: true };
    }
    if (/^\/cancel$|^انصراف$/.test(text)) { P.setFlow(row, null); await P.send(env, row, "باشد، کنار گذاشته شد."); return { ok: true }; }
    /* «🔁» — گفت‌وگویی که هر دو هویت را دارد، نقشش را عوض می‌کند */
    if ((text === P.MENU.e.swap || text === P.MENU.s.swap) && P.hasBoth(row)) return await switchRole(env, row, text === P.MENU.e.swap ? "s" : "e");
    if (row.role === "p") return await pendingPass(env, row, text);
    if (row.role === "e") return await expertMessage(env, row, msg, text);
    if (row.role === "s") return await supplierMessage(env, row, msg, text);
    return { ok: true };
  } finally {
    await P.save(env, row).catch((e) => console.error("sp save", e && e.message));
  }
}

/* ------------------------------------------------------------------ */
/* اتصال و نقش                                                           */
/* ------------------------------------------------------------------ */
/** نقش را می‌گذارد و هویتِ دیگرِ همین گفت‌وگو (اگر هست) را نگه می‌دارد */
async function upsertRow(env, chat, role, fields) {
  await env.DB.prepare(`INSERT INTO sp_tg (chat,role,expert_id,phone_id,focus,flow_json,ids_json,updated_at) VALUES (?,?,?,?,NULL,?,COALESCE((SELECT ids_json FROM sp_tg WHERE chat=?),'[]'),?)
    ON CONFLICT(chat) DO UPDATE SET role=excluded.role, expert_id=COALESCE(excluded.expert_id, sp_tg.expert_id), phone_id=COALESCE(excluded.phone_id, sp_tg.phone_id),
      focus=NULL, flow_json=excluded.flow_json, updated_at=excluded.updated_at`)
    .bind(String(chat), role, fields.expert_id || null, fields.phone_id || null, fields.flow ? JSON.stringify(fields.flow) : null, String(chat), now()).run();
  return P.tgRow(env, chat);
}

async function switchRole(env, row, role) {
  row.role = role; P.setFocus(row, null); P.setFlow(row, null);
  await P.setMenuButton(env, row.chat, role);
  return home(env, row, role === "e" ? "🔁 حالا در نقشِ <b>کارشناس</b> هستید." : "🔁 حالا در نقشِ <b>تأمین‌کننده</b> هستید.");
}

async function recoverLink(env, chat) {
  // A PIN following a stale invitation must never reach an earlier chat.
  await env.DB.prepare("UPDATE sp_tg SET focus=NULL, flow_json=NULL, updated_at=? WHERE chat=?").bind(now(), String(chat)).run();
  await plain(env, chat, "استعلام پیدا نشد. فقط لینک پنل تأمین‌کننده را از آخرین پیامک اینجا بفرستید یا از کارشناس لینک تازه بخواهید. رمز را فعلاً نفرستید.");
  return { ok: true };
}

async function startSupplier(env, chat, row, k, startMid, threadId) {
  const ph = await env.DB.prepare("SELECT p.id, s.name FROM sp_phones p JOIN sp_suppliers s ON s.id=p.supplier_id WHERE p.k=? AND s.demo=0").bind(k).first();
  if (!ph) return recoverLink(env, chat);
  if (row && row.phone_id === ph.id && row.role !== "p") {
    P.track(row, startMid);
    try {
      if (row.role !== "s") {
        row.role = "s";
        await P.setMenuButton(env, chat, "s");
      }
      return await invitation(env, row, await C.phoneIdentity(env, ph.id), threadId);
    } finally { await P.save(env, row); }
  }
  const was = row && row.expert_id ? "\n<i>(این گفت‌وگو نقش کارشناس هم دارد؛ بعد از ورود با «🔁» بین دو نقش جابه‌جا شوید.)</i>" : "";
  const r = await upsertRow(env, chat, "p", { flow: { step: "pass", k, threadId } });
  P.track(r, startMid);
  await P.send(env, r, `🔐 ورود <b>${esc(ph.name)}</b>\n\nرمز ورود پیامک را بفرستید.${was}`,
    [[{ text: "📱 رمز ندارم — ارسال رمز به پیامک", callback_data: `rs:${k}` }]]);
  await P.save(env, r);
  return { ok: true };
}

async function pendingPass(env, row, text) {
  const f = P.flowOf(row) || {};
  if (!f.k) { await P.send(env, row, WELCOME); return { ok: true }; }
  /* رمزِ حالتِ صوت به‌جای رمزِ پیامک: هویتِ تأمین‌کننده نمی‌دهد؛ هر رمزِ دیگری همان C.login است با قفلِ پنج‌باره */
  const voiceVer = await V.voicePassVer(env, text);
  if (voiceVer !== null) return V.enterVoice(env, row, voiceVer);
  try {
    const sup = await C.login(env, f.k, text);
    await env.DB.prepare("UPDATE sp_tg SET role='s', phone_id=?, flow_json=NULL, focus=NULL, updated_at=? WHERE chat=?").bind(sup.phone_id, now(), row.chat).run();
    Object.assign(row, { role: "s", phone_id: sup.phone_id, flow_json: null, focus: null });
    await P.setMenuButton(env, row.chat, "s");
    await P.send(env, row, `✅ خوش آمدید، <b>${esc(sup.name)}</b>.`, P.menuKb(env, "s", P.hasBoth(row)));
    return invitation(env, row, sup, f.threadId);
  } catch (e) {
    await P.send(env, row, `⚠️ ${esc(e.message)}`, [[{ text: "📱 ارسال رمز به پیامک", callback_data: `rs:${f.k}` }]]);
    return { ok: true };
  }
}

/** بیرون از حالتِ صوت: نقشِ کارشناس یا تأمین‌کنندهٔ همین گفت‌وگو اگر هست، وگرنه ردیف پاک می‌شود. why: دلیل (مثلاً رمز عوض شده) */
async function exitVoice(env, row, why) {
  const say = why || "از حالتِ صوت بیرون آمدید.";
  P.setFlow(row, null);
  if (row.expert_id || row.phone_id) {
    row.role = row.expert_id ? "e" : "s";
    await P.setMenuButton(env, row.chat, row.role);
    return home(env, row, say);
  }
  await env.DB.prepare("DELETE FROM sp_tg WHERE chat=?").bind(row.chat).run();
  row._dirty = false;
  await P.spApi(env).call("sendMessage", { chat_id: row.chat, text: say, parse_mode: "HTML", reply_markup: { remove_keyboard: true } }).catch(() => {});
  return { ok: true };
}

async function startExpert(env, chat, row, token, startMid) {
  const t = now();
  const lk = await env.DB.prepare("SELECT * FROM sp_links WHERE token=?").bind(token).first();
  if (!lk || lk.used_at || lk.expires_at < t) { await plain(env, chat, "این لینک معتبر نیست یا منقضی شده است؛ از بات کارشناسان یا صفحهٔ مکاتبات لینک تازه بگیرید."); return { ok: true }; }
  const ex = await env.DB.prepare("SELECT id, name, label, active FROM experts WHERE id=?").bind(lk.expert_id).first();
  if (!ex || !ex.active) { await plain(env, chat, "این کارشناس فعال نیست."); return { ok: true }; }
  await env.DB.prepare("UPDATE sp_links SET used_at=?, payload=NULL WHERE token=?").bind(t, token).run();
  const r = await upsertRow(env, chat, "e", { expert_id: ex.id });
  P.track(r, startMid);
  await P.setMenuButton(env, chat, "e");
  await P.send(env, r, `✅ ${esc(ex.label || ex.name)}، این گفت‌وگو «بات مکاتبات» شما شد.\n\n`
    + "از منوی پایین «📋 لیست درخواست‌ها» یا «🏷 لیست تأمین‌کنندگان» را بزنید و یک گفت‌وگو را باز کنید؛ "
    + "از آن پس هر چه بنویسید برای همان تأمین‌کننده می‌رود. همه‌چیز در «🧩 مکاتبات (مینی‌اپ)» هم هست."
    + (P.hasBoth(r) ? "\n<i>(این گفت‌وگو نقش تأمین‌کننده هم دارد؛ با «🔁» بین دو نقش جابه‌جا شوید.)</i>" : ""), P.menuKb(env, "e", P.hasBoth(r)));
  /* پیامک‌های شبیه‌سازی‌شده‌ای که تا حالا جایی برای نشان دادن نداشتند */
  for (const sms of parse(lk.payload, [])) await P.deliverSms(env, ex.id, sms, [r]);
  await P.save(env, r);
  return { ok: true };
}

async function home(env, row, head) {
  if (row.role === "e") {
    const ex = await expertOf(env, row);
    if (!ex) return { ok: true };
    await P.send(env, row, `${head}\nاز منوی پایین یکی از فهرست‌ها را بزنید.`, P.menuKb(env, "e", P.hasBoth(row)));
    return listRequests(env, row, ex);
  }
  const sup = await supplierOf(env, row);
  if (!sup) return { ok: true };
  await P.send(env, row, `${head}\n${esc(sup.name)}`, P.menuKb(env, "s", P.hasBoth(row)));
  return listSupplierThreads(env, row, sup);
}

/** هویتی که دیگر معتبر نیست برداشته می‌شود؛ اگر هویتِ دیگری مانده، گفت‌وگو با همان می‌ماند */
async function dropIdentity(env, row, which, msg) {
  const other = which === "e" ? row.phone_id : row.expert_id;
  if (other) {
    await env.DB.prepare(`UPDATE sp_tg SET ${which === "e" ? "expert_id" : "phone_id"}=NULL, role=?, focus=NULL, flow_json=NULL WHERE chat=?`).bind(which === "e" ? "s" : "e", row.chat).run();
  } else await env.DB.prepare("DELETE FROM sp_tg WHERE chat=?").bind(row.chat).run();
  row._dirty = false;
  await plain(env, row.chat, msg);
}
async function expertOf(env, row) {
  const ex = row.expert_id ? await env.DB.prepare("SELECT id, name, label, active FROM experts WHERE id=?").bind(row.expert_id).first() : null;
  if (ex && ex.active) return ex;
  await dropIdentity(env, row, "e", "این حساب کارشناسی دیگر فعال نیست؛ اتصالش برداشته شد.");
  return null;
}
async function supplierOf(env, row) {
  const sup = row.phone_id ? await C.phoneIdentity(env, row.phone_id) : null;
  if (sup) return sup;
  await dropIdentity(env, row, "s", "این شماره دیگر در سامانه نیست؛ اتصالش برداشته شد.");
  return null;
}

/* ------------------------------------------------------------------ */
/* کارشناس                                                               */
/* ------------------------------------------------------------------ */
async function listRequests(env, row, ex, mid) {
  const d = await C.expertThreads(env, ex);
  const withT = d.requests.filter((g) => g.threads.length);
  if (!withT.length) { await P.show(env, row, mid, "هنوز با هیچ تأمین‌کننده‌ای گفت‌وگو ندارید.\nدر بات کارشناسان: «📚 بررسی سوابق» ← کارتِ قلم ← «📨 ارسال به تأمین‌کننده».", []); return { ok: true }; }
  const kb = withT.slice(0, 30).map((g) => [{ text: `${g.unread ? `🔴${fa(g.unread)} ` : ""}${g.waiting ? "⏳ " : ""}${g.request_id} — ${short(g.party, 18)} (${fa(g.threads.length)})`, callback_data: `xr:${g.assignment_id}` }]);
  await P.show(env, row, mid, `📋 <b>درخواست‌هایی که گفت‌وگو دارند</b>${d.unread ? ` — ${fa(d.unread)} پیام نخوانده` : ""}\n<i>🔴 نخوانده · ⏳ بستهٔ منتظر تصمیم</i>`, kb);
  return { ok: true };
}

async function listSuppliersOfRequest(env, row, ex, aid, mid) {
  const d = await C.expertThreads(env, ex);
  const g = d.requests.find((x) => x.assignment_id === aid);
  if (!g || !g.threads.length) { await P.show(env, row, mid, "برای این درخواست گفت‌وگویی نیست.", [[{ text: "↩️ درخواست‌ها", callback_data: "xl:r" }]]); return { ok: true }; }
  const kb = g.threads.map((t) => [{ text: `${t.unread ? `🔴${fa(t.unread)} ` : ""}${t.waiting ? "⏳ " : ""}${short(t.supplier, 26)}${t.phone_label ? ` (${short(t.phone_label, 10)})` : ""}`, callback_data: `xt:${t.id}` }]);
  kb.push([{ text: "↩️ درخواست‌ها", callback_data: "xl:r" }]);
  await P.show(env, row, mid, `📄 درخواست <b>${esc(g.request_id)}</b> — ${esc(g.party || "")}\nتأمین‌کنندگان:`, kb);
  return { ok: true };
}

async function listSuppliers(env, row, ex, mid) {
  const d = await C.expertThreads(env, ex);
  const by = new Map();
  for (const g of d.requests) for (const t of g.threads) {
    const s = by.get(t.supplier_id) || { id: t.supplier_id, name: t.supplier, unread: 0, waiting: 0, n: 0, last: 0 };
    s.unread += t.unread; s.waiting += t.waiting; s.n++; s.last = Math.max(s.last, t.last_at);
    by.set(t.supplier_id, s);
  }
  const list = [...by.values()].sort((a, b) => b.last - a.last);
  if (!list.length) { await P.show(env, row, mid, "هنوز با هیچ تأمین‌کننده‌ای گفت‌وگو ندارید.", []); return { ok: true }; }
  const kb = list.slice(0, 30).map((s) => [{ text: `${s.unread ? `🔴${fa(s.unread)} ` : ""}${s.waiting ? "⏳ " : ""}${short(s.name, 28)} (${fa(s.n)})`, callback_data: `xs:${s.id}` }]);
  await P.show(env, row, mid, "🏷 <b>تأمین‌کنندگانی که با آن‌ها گفت‌وگو دارید</b>", kb);
  return { ok: true };
}

async function listRequestsOfSupplier(env, row, ex, sid, mid) {
  const d = await C.expertThreads(env, ex);
  const items = [];
  for (const g of d.requests) for (const t of g.threads) if (t.supplier_id === sid) items.push({ g, t });
  if (!items.length) { await P.show(env, row, mid, "گفت‌وگویی پیدا نشد.", [[{ text: "↩️ تأمین‌کنندگان", callback_data: "xl:s" }]]); return { ok: true }; }
  const kb = items.map(({ g, t }) => [{ text: `${t.unread ? `🔴${fa(t.unread)} ` : ""}${t.waiting ? "⏳ " : ""}${g.request_id} — ${short(g.party, 22)}`, callback_data: `xt:${t.id}` }]);
  kb.push([{ text: "↩️ تأمین‌کنندگان", callback_data: "xl:s" }]);
  await P.show(env, row, mid, `🏷 <b>${esc(items[0].t.supplier)}</b> — درخواست‌ها:`, kb);
  return { ok: true };
}

async function expertMessage(env, row, msg, text) {
  const ex = await expertOf(env, row);
  if (!ex) return { ok: true };
  if (text === P.MENU.e.reqs) return listRequests(env, row, ex);
  if (text === P.MENU.e.sups) return listSuppliers(env, row, ex);
  const f = P.flowOf(row);
  if (f && f.step === "comment" && text) {
    P.setFlow(row, null);
    return decideAndShow(env, row, ex, f.bundle, f.action, { comment: text === "-" ? "" : text });
  }
  if (msg.document || msg.photo || msg.voice || msg.video) {
    await P.send(env, row, "<i>در این دمو فرستادن فایل از سمت کارشناس نیست؛ متن بنویسید.</i>");
    return { ok: true };
  }
  if (!text) return { ok: true };
  if (!row.focus) { await P.send(env, row, "اول یک گفت‌وگو را از «📋 لیست درخواست‌ها» یا «🏷 لیست تأمین‌کنندگان» باز کنید."); return { ok: true }; }
  const th = await C.threadFor(env, row.focus, { expert: ex }).catch(() => null);
  if (!th) { P.setFocus(row, null); await P.send(env, row, "این گفت‌وگو دیگر در دسترس شما نیست."); return { ok: true }; }
  /* «👁 با تأیید» (فاز ۴ب گام ۴): پیامِ خودِ کارشناس فقط با «❌ رد»ِ پیشنهاد — کارتِ پیشنهاد در بات کارشناسان است */
  const r = await C.postMsg(env, th, "e", text).catch(async (e) => {
    if (e && e.status === 423) { await P.send(env, row, `<i>${esc(e.message)}</i>`); return null; }
    throw e;
  });
  if (!r) return { ok: true };
  await P.pushMsgs(env, th, r.msgs);
  return { ok: true };
}

async function bundleCardSend(env, row, ex, bid, mid, head) {
  const b = await env.DB.prepare("SELECT * FROM sp_bundles WHERE id=?").bind(bid).first();
  if (!b) return { ok: true };
  const th = await C.threadFor(env, b.thread_id, { expert: ex });
  const L = await C.bundleLines(env, bid);
  const c = P.bundleCard(th, b, L, { pfRead: await pfReadOn(env) });
  await P.show(env, row, mid, `${head ? `${head}\n\n` : ""}${c.text}`, c.kb);
  return { ok: true };
}

async function decideAndShow(env, row, ex, bid, action, opts, mid) {
  const pfRead = await pfReadOn(env);
  try {
    const r = await C.decide(env, ex, bid, action, opts);
    await P.pushMsgs(env, r.thread, r.msgs);
    const extra = r.state === "final" ? (pfRead ? `\n\n✅ ${fa(r.quote_ids.length)} قلم با مقدارهای پیش‌فاکتور به تب استعلامات رفت (ثبت موقت و تیک «تأیید نهایی»).`
      : `\n\n✅ ${fa(r.quote_ids.length)} قلم با مقدارهای خودِ تأمین‌کننده به تب استعلامات رفت (ثبت موقت و تیک «تأیید نهایی») و پیش‌فاکتورِ Word سامانه هم برای همین تأمین‌کننده ثبت شد.`) : "";
    return bundleCardSend(env, row, ex, bid, mid, `<i>${esc(r.msgs[0] ? r.msgs[0].body : "")}</i>${extra}`);
  } catch (e) {
    const fin = action === "final" || (action === "approve" && !pfRead);
    const kb = fin
      ? [[{ text: "↩️ برگرداندن با توضیح", callback_data: `xd:${bid}:rt` }], [{ text: pfRead ? "📦 کارت بسته و جدول تطابق" : "📦 کارت بسته", callback_data: `xd:${bid}:card` }]]
      : null;
    const hint = !fin ? "" : pfRead ? "\n\n<i>اگر چیزی در پیش‌فاکتور نیامده، بسته را با توضیح برگردانید تا تأمین‌کننده پیش‌فاکتور کامل بفرستد. مغایرت‌ها را می‌شود پذیرفت (پیش‌فاکتور ملاک).</i>"
      : "\n\n<i>اگر چیزی ناقص است، بسته را با توضیح برگردانید تا تأمین‌کننده کاملش کند.</i>";
    await P.send(env, row, `⚠️ ${esc(e.message)}${hint}`, kb);
    return { ok: true };
  }
}

/** Word پیش‌فاکتورِ تولیدیِ یک بسته در همین گفت‌وگوی تلگرام (کارشناس یا تأمین‌کننده) */
async function sendProformaDoc(env, row, who, bid) {
  const { b, th, lines, terms } = await C.bundleProforma(env, who, bid);
  const blob = await renderProformaDoc(C.proformaInput(env, th, lines, terms, { no: b.id, at: b.created_at }));
  const r = await P.spApi(env).sendDocument(row.chat, `پیش‌فاکتور ${th.supplier_name} — درخواست ${th.request_id}.docx`, blob,
    `📄 <b>پیش‌فاکتورِ بستهٔ ${fa(b.id)}</b> — ساختهٔ سامانه از همان فیلدهایی که تأمین‌کننده ثبت کرده.`);
  P.track(row, r && r.message_id);
}

async function bundleAction(env, row, ex, bid, act, mid, ack) {
  if (act === "ok") { await ack(); return decideAndShow(env, row, ex, bid, "approve", {}, mid); }
  if (act === "pg") {
    await ack("در حال ساختن پیش‌فاکتور…");
    try { await sendProformaDoc(env, row, { expert: ex }, bid); } catch (e) { await P.send(env, row, `⚠️ پیش‌فاکتور ساخته نشد: ${esc(e.message)}`); }
    return { ok: true };
  }
  if (act === "rt" || act === "rj") {
    await ack();
    P.setFlow(row, { step: "comment", bundle: bid, action: act === "rt" ? "return" : "reject" });
    await P.send(env, row, act === "rt" ? "↩️ چه چیزی باید اصلاح شود؟ توضیح را بنویسید (برای تأمین‌کننده فرستاده می‌شود):"
      : "❌ دلیل رد را بنویسید، یا «-» برای بدون دلیل:", [[{ text: "✖️ انصراف", callback_data: "xc:0" }]]);
    return { ok: true };
  }
  if (act === "fn") { await ack(); return decideAndShow(env, row, ex, bid, "final", {}, null); }
  if (act === "aa") {
    try { await C.acceptRows(env, ex, bid, { all: true }); await ack("همهٔ غیرسبزها تیک خورد — پیش‌فاکتور ملاک"); }
    catch (e) { await ack(String(e.message).slice(0, 180), true); return { ok: true }; }
    return bundleCardSend(env, row, ex, bid, mid);
  }
  if (act === "pf") {
    const b = await C.proformaOfBundle(env, { expert: ex }, bid);
    const store = storage(env);
    if (!store || !store.signedUrl) { await ack("انبار فایل وصل نیست.", true); return { ok: true }; }
    await ack();
    await P.send(env, row, `📄 پیش‌فاکتور «${esc(b.pf_name || "")}» — لینک ۱۵ دقیقه معتبر است.`, [[{ text: "📄 باز کردن پیش‌فاکتور", url: await store.signedUrl(b.pf_key, 900) }]]);
    return { ok: true };
  }
  if ((act === "ai" || act === "ai2") && !(await pfReadOn(env))) {
    await ack("خوانش هوشمند پیش‌فاکتور در پنل پشتیبانی خاموش است؛ تأیید نهایی با مقدارهای خودِ تأمین‌کننده است.", true);
    return { ok: true };
  }
  if (act === "ai") {
    await ack();
    await P.send(env, row, "🤖 <b>خوانش هوشمند پیش‌فاکتور</b>\nمدل پیش‌فاکتور را می‌خواند: هر سطرِ سند را از دریچهٔ نوع قلم و لایه‌های ویژگی می‌سنجد، مقدار، واحد و قیمت واحدِ هر قلم و شرایط فاکتور (زمان تحویل، تسویه، نوع فاکتور، ارزش افزوده، اعتبار) را برمی‌دارد و هر کدام را با بستهٔ تأمین‌کننده مقایسه می‌کند (✅ ⚠️ ⚪ ❌).\n\nانجام شود؟", P.aiConfirmKb(bid));
    return { ok: true };
  }
  if (act === "ai2") {
    await ack("در حال خواندن پیش‌فاکتور…");
    try {
      const tg = await C.aiTarget(env, ex, bid);
      const store = storage(env);
      if (!store || !store.signedUrl) throw new Error("انبار فایل وصل نیست.");
      const ai = await runAiCheck(env, { fileUrl: await store.signedUrl(tg.b.pf_key, 900), mime: tg.b.pf_mime, lines: tg.lines, terms: tg.terms });
      await C.saveAi(env, tg, ai);
      return bundleCardSend(env, row, ex, bid, mid, "<i>خوانش هوشمند انجام شد. هر ردیفِ غیرسبز را می‌توانید تیک بزنید (پیش‌فاکتور ملاک).</i>");
    } catch (e) { await P.send(env, row, `⚠️ خوانش هوشمند نشد: ${esc(e.message)}`); }
    return { ok: true };
  }
  if (act === "card") { await ack(); return bundleCardSend(env, row, ex, bid, mid); }
  await ack();
  return { ok: true };
}

/** xa:<bundle>:<i> — تیک (یا برداشتنِ تیکِ) یک ردیفِ غیرسبزِ جدول تطابق: پیش‌فاکتور به‌جای درخواست ملاک */
async function toggleAccept(env, row, ex, bid, i, mid, ack) {
  const b = await env.DB.prepare("SELECT * FROM sp_bundles WHERE id=?").bind(bid).first();
  const ai = b ? parse(b.ai_json, null) : null;
  const x = aiUsable(ai) ? P.acceptList(ai)[i] : null;
  if (!x) { await ack("این ردیف دیگر در جدول نیست.", true); return { ok: true }; }
  const on = !parse(b.accept_json, {})[x.key];
  try { await C.acceptRows(env, ex, bid, { keys: [x.key], on }); await ack(on ? "تیک خورد — پیش‌فاکتور ملاک" : "تیک برداشته شد"); }
  catch (e) { await ack(String(e.message).slice(0, 180), true); return { ok: true }; }
  return bundleCardSend(env, row, ex, bid, mid);
}

/* ------------------------------------------------------------------ */
/* تأمین‌کننده                                                            */
/* ------------------------------------------------------------------ */
async function invitation(env, row, sup, threadId) {
  P.setFocus(row, null);
  P.setFlow(row, null);
  if (!threadId) return listSupplierThreads(env, row, sup);
  const th = await C.threadFor(env, threadId, { supplier: sup }).catch(() => null);
  if (!th) {
    await P.send(env, row, "این استعلام در دسترس نیست. از فهرست، استعلام خود را انتخاب کنید.", [[{ text: "استعلام‌ها", callback_data: "rfqs" }]]);
    return { ok: true };
  }
  return supplierCard(env, row, th);
}

async function supplierCard(env, row, th) {
  const d = await C.threadFull(env, th, "s", { markRead: false });
  const url = `${P.appUrl(env, "s")}&t=${th.id}`;
  const kb = [];
  if (d.lines.some(l => C.LINE_EDITABLE.includes(l.state))) {
    kb.push([{ text: "📝 پر کردن دستی", web_app: { url: url + "&form=1" } }],
      [{ text: "📄 بارگذاری پیش‌فاکتور", web_app: { url: url + "&upload=1" } }]);
  } else kb.push([{ text: "مشاهده پاسخ و پیش‌فاکتور", web_app: { url } }]);
  kb.push([{ text: "💬 پیام به کارشناس", callback_data: `chat:${th.id}` }],
    [{ text: "اقلام و مراحل در بات", callback_data: `ic:${th.id}` }, { text: "استعلام‌ها", callback_data: "rfqs" }]);
  const fc = await callForThread(env, th, "s");
  if (fc?.can_upload) kb.unshift([{ text: "🧾 بارگذاری پیش‌فاکتور رسمی", callback_data: `op:${th.id}:c` }]);
  for (const b of d.bundles.filter(b => b.state === "approved").slice(-5)) {
    kb.unshift([{ text: `📄 ارسال پیش‌فاکتور بسته ${fa(b.id)}`, callback_data: `sp:${b.id}` }]);
  }
  const header = `📦 <b>اقلام استعلام ${esc(th.request_id)}</b> · ${fa(d.lines.length)} قلم`;
  let text = header;
  for (const l of d.lines) {
    const detail = [l.layers.map(x => `${x.k}  ${x.v}`).join("، "), l.spec, l.request_note, l.limits_txt,
      l.limits?.offpf?.lock ? "ارسال پیش‌فاکتور الزامی است" : ""].filter(Boolean).join("\n");
    const line = `\n\n• <b>${esc(P.lineTag(l))}</b> — ${esc(fa(l.req_qty ?? "—"))} ${esc(l.req_unit || "")}\n${esc(short(detail, 420))}`;
    if (text.length + line.length > 3450) { text += "\n\nفهرست کامل را در پنل ببینید."; break; }
    text += line;
  }
  text += "\n\nبرای ثبت پاسخ، روش ورود اطلاعات را انتخاب کنید. پیام‌های این گفت‌وگو در پنل کارشناس ثبت می‌شوند.";
  P.setFlow(row, null);
  P.setFocus(row, th.id);
  await P.send(env, row, text, kb);
  await env.DB.prepare("UPDATE sp_threads SET panel_seen_at=COALESCE(panel_seen_at,?), link_opened_at=COALESCE(link_opened_at,?) WHERE id=?")
    .bind(now(), now(), th.id).run();
  return { ok: true };
}

async function listSupplierThreads(env, row, sup, mid) {
  P.setFocus(row, null);
  P.setFlow(row, null);
  const list = await C.supplierThreads(env, sup);
  if (!list.length) { await P.show(env, row, mid, "فعلاً استعلامی برای شما نیست. وقتی کارشناس استعلامی بفرستد، همین‌جا خبرتان می‌کنیم.", []); return { ok: true }; }
  if (list.length === 1 && !mid) {
    const th = await C.threadFor(env, list[0].id, { supplier: sup });
    return supplierCard(env, row, th);
  }
  const kb = list.map((t) => [{ text: `${t.unread ? `🔴${fa(t.unread)} ` : ""}${t.need_pf ? "📄 " : ""}استعلام ${t.request_id} — ${fa(t.lines)} قلم${t.todo ? ` (${fa(t.todo)} مانده)` : ""}`, callback_data: `rfq:${t.id}` }]);
  await P.show(env, row, mid, "📋 <b>استعلام‌های شما</b>\n<i>🔴 پیام نخوانده · 📄 منتظر پیش‌فاکتور</i>", kb);
  return { ok: true };
}

/** فایلِ پیام: سند یا عکس (بزرگ‌ترین اندازه) */
function fileOf(msg) {
  const day = new Date().toISOString().slice(0, 10);
  if (msg.document) return { id: msg.document.file_id, size: msg.document.file_size || 0, name: msg.document.file_name || `file-${day}`, mime: msg.document.mime_type || "application/octet-stream" };
  if (Array.isArray(msg.photo) && msg.photo.length) { const p = msg.photo[msg.photo.length - 1]; return { id: p.file_id, size: p.file_size || 0, name: `photo-${day}.jpg`, mime: "image/jpeg" }; }
  return null;
}
/** دانلود فوری و جریانی از تلگرام به انبار — لینک فایل تلگرام فقط حدود یک ساعت معتبر است */
async function storeTgFile(env, aid, file) {
  const store = storage(env);
  if (!store) throw new Error("انبار فایل هنوز وصل نیست.");
  if (file.size > MAX_BYTES) throw new Error(`حجم فایل بیشتر از ${fa(Math.round(MAX_BYTES / 1048576))} مگابایت است.`);
  const api = P.spApi(env);
  const f = await api.getFile(file.id);
  const src = await fetch(api.fileUrl(f.file_path));
  if (!src.ok || !src.body) throw new Error("دریافت فایل از تلگرام نشد.");
  const key = storageKey(aid, `sp-${file.name}`);
  await store.put(key, src.body, { contentType: file.mime, size: file.size || undefined });
  return key;
}

const VAL_PROMPT = {
  q: "🔢 مقدار را بنویسید (فقط عدد):", u: "📏 واحد را بنویسید (مثلاً عدد، کیلوگرم، متر):", p: "💰 قیمت واحد را به <b>ریال و بدون ارزش افزوده</b> بنویسید:",
  n: "📝 توضیح را بنویسید (یا «-» برای پاک کردن):",
  l: "➕ لایهٔ تازه را این‌طور بنویسید: «نام لایه: مقدار» — مثلاً «برند: فولاد مبارکه». لایهٔ کمّی را با عدد و واحد بنویسید، مثلاً «وزن: ۵ کیلوگرم».",
  t: "🔓 عنوانِ پیشنهادیِ خودتان را بنویسید (یا «-» برای همان عنوانِ درخواست):",
  pc: "💵 <b>قیمت نقدیِ</b> واحد را به ریال و بدون ارزش افزوده بنویسید:",
  p1: "💳 <b>قیمت اعتباری ۱ ماهه</b> — عدد (ریال) یا درصد نسبت به نقد، مثل <code>۳٪</code>:",
  p2: "💳 <b>قیمت اعتباری ۲ ماهه</b> — عدد (ریال) یا درصد نسبت به نقد، مثل <code>۶٪</code>:",
};
/* «قیمتِ نقدی و اعتباری» (مهر ۱۴۰۵؛ terms-locks.js:payModes): گامِ هر ردیفِ قیمت، و پاسخِ «۳٪» درصد است */
const PR_STEP = { cash: "pc", c1: "p1", c2: "p2" }, STEP_PR = { pc: "cash", p1: "c1", p2: "c2" };
const lineTerms = (l) => C.lineTermsOf(l, C.termsOf({ terms_json: l && l.thread_terms_json }));
const saveTerm = (env, sup, l, terms) => C.lineSave(env, sup, l.id, { terms });
const pctOf = (s) => { const x = C.latin(String(s || "")).replace(/[٬,\s]/g, ""); const m = /^(-?\d+(?:[.٫]\d+)?)(?:%|٪|درصد)$/.exec(x); return m ? Number(m[1].replace("٫", ".")) : null; };
/** حالتِ قیمتِ یک خط (null یعنی همان یک قیمت) */
const payModesOfLine = async (env, l) => payModes((await C.limitsOfLines(env, [l])).get(l.item_id));
/** مانده‌های «آمادهٔ ارسال»: در قلمِ چندقیمتی «قیمت واحد» و «شرایط تسویه» جایشان را به ردیف‌های قیمت می‌دهند */
function missOfLine(l, pm) {
  const tm = lineTerms(l);
  return [...C.lineMissing(l).filter((x) => !(pm && x === "قیمت واحد")), ...pricesMissing(pm, C.pricesEff(l, pm)).map((k) => PRICE_FA[k]),
    ...C.termsMissing(tm).filter((x) => !(pm && x === C.TERM_FA.pay))];
}
/** «وزن: ۵ کیلوگرم» ← لایهٔ کمّی با واحد؛ «برند: 3M» و «اندازه: M8» کیفی می‌مانند (عدد باید با فاصله از واحد جدا باشد) */
export function extraOf(name, value) {
  const k = T(name), v = T(value);
  const m = /^([0-9۰-۹٠-٩][0-9۰-۹٠-٩.,٫٬]*)(?:\s+(\S.{0,19}))?$/.exec(v);
  if (m && Number.isFinite(C.toNum(m[1]))) return { k, v: String(C.toNum(m[1])), t: "num", ...(m[2] ? { u: T(m[2]) } : {}) };
  return { k, v };
}
/** پرسیدنِ یک مقدار؛ برای «مقدار» دکمهٔ «همان مقدارِ درخواست» هم هست. f «y»: لایهٔ 🔓ِ شمارهٔ yi */
async function askValue(env, row, l, f, head, yi, opt) {
  /* opt.wz: پرسش‌های نوبتیِ «📝 پر کردن اطلاعات» — گام در جریان می‌ماند و دکمهٔ «⏭» دارد */
  const wz = opt && opt.wz;
  P.setFlow(row, { step: "val", line: l.id, f, ...(f === "y" ? { i: yi } : {}), ...(wz ? { wz } : {}) });
  const kb = [];
  if (f === "q" && l.req_qty != null) kb.push([{ text: `✔️ همان مقدار درخواست (${P.qty(l.req_qty)} ${l.req_unit || ""})`, callback_data: `sv:${l.id}:qd` }]);
  if (wz && opt.keep) kb.push([{ text: `⏭ همین که هست (${opt.keep})`, callback_data: `wz:${l.id}:s` }]);
  else if (wz && opt.skip) kb.push([{ text: opt.skipTxt || "⏭ رد شدن", callback_data: `wz:${l.id}:s` }]);
  kb.push([{ text: "✖️ انصراف", callback_data: `si:${l.id}` }]);
  let prompt = VAL_PROMPT[f];
  if(["p","pc","p1","p2"].includes(f)&&l.req_unit)prompt+="\nقیمت برای هر <b>"+esc(l.req_unit)+"</b> است.";
  if (f === "q") {
    const lk = C.locksOfLine(l);
    if (!lk.legacy && !lk.qty && l.req_qty != null) prompt = `🔢 مقدار را بنویسید (فقط عدد) — 🔓 کمتر هم می‌شود، حداکثر ${P.qty(l.req_qty)} ${esc(l.req_unit || "")}:`;
  }
  if (f === "y") {
    const x = JSON.parse(l.layers_json || "[]")[yi];
    if (!x) return lineCardSend(env, row, { supplier_id: l.supplier_id }, l.id, null, "این لایه دیگر نیست.");
    prompt = `🔓 <b>${esc(x.k)}</b> — مقدارِ پیشنهادیِ خودتان را بنویسید (یا «-» برای همان مقدارِ درخواست: ${esc(x.v)}):`;
  }
  const r = await P.send(env, row, `${head ? `${head}\n\n` : ""}<b>${esc(P.lineTag(l))}</b>\n${prompt}`, kb);
  if (wz) { wz.mid = r && r.message_id; P.setFlow(row, { ...P.flowOf(row), wz }); }
  return { ok: true };
}
/* شرایطِ هر قلم یا مدل مستقل است؛ فهرستی‌ها با دکمه، زمان تحویل و اعتبار با نوشتن */
const TERM_PROMPT = {
  d: "🚚 <b>زمان تحویل</b> را بنویسید — تاریخ شمسی (مثل ۱۴۰۵/۰۸/۰۱) یا شمار روز (مثل ۱۰ یا ۱۰ روز کاری):",
  x: "📅 <b>اعتبار پیش‌فاکتور</b> را به روز بنویسید (مثلاً ۷):",
};
const TERM_OPTS = { p: ENUMS.pay, i: ENUMS.invoice, v: ENUMS.vat };
async function askTerm(env, row, l, k, head, opt) {
  const f = P.TERM_KEY[k];
  const wz = opt && opt.wz;
  const top = `${head ? `${head}\n\n` : ""}<b>${esc(P.lineTag(l))}</b>\n`;
  const scope = "فقط برای همین قلم";
  const skipRow = wz ? [[{ text: "⏭ رد شدن", callback_data: `wz:${l.id}:s` }]] : [];
  /* فاز ۴ب گام ۳: شرطِ 🔒ِ شرکت برای همین قلم — فقط گزینه‌های مجاز، و بازهٔ تحویل در پرسش (سرور هم همین را می‌سنجد) */
  const lk = C.lockOfLines([l], await C.limitsOfLines(env, [l])).lock;
  if (TERM_OPTS[k]) {
    /* در پرسش‌های نوبتی، گام روی خودِ گفت‌وگو می‌ماند تا «tv» بداند بعدش کجا برود */
    P.setFlow(row, wz ? { step: "wz", line: l.id, wz } : null);
    const allow = lk[f] && lk[f].length ? lk[f] : null;
    const kb = TERM_OPTS[k].map((v, i) => ({ v, i })).filter((x) => !allow || allow.includes(x.v)).map(({ v, i }) => [{ text: v, callback_data: `tv:${l.id}:${k}:${i}` }]);
    kb.push(...skipRow, [{ text: "✖️ انصراف", callback_data: `si:${l.id}` }]);
    const r = await P.send(env, row, `${top}🧾 <b>${esc(C.TERM_FA[f])}</b> را انتخاب کنید <i>(${scope})</i>:${allow ? `\n<i>🔒 شرطِ شرکت: فقط ${esc(allow.join(" یا "))}</i>` : ""}`, kb);
    if (wz) { wz.mid = r && r.message_id; P.setFlow(row, { step: "wz", line: l.id, wz }); }
    return { ok: true };
  }
  P.setFlow(row, { step: "term", line: l.id, k, ...(wz ? { wz } : {}) });
  const dl = f === "dtime" && lk.dtime && (lk.dtime.from || lk.dtime.to) ? `\n<i>🔒 شرطِ شرکت: زمان تحویل ${esc(rangeTxt(lk.dtime))}</i>`
    : f === "valid_days" && lk.valid ? `\n<i>🔒 شرطِ شرکت: دست‌کم ${fa(lk.valid)} روز</i>` : "";
  const r = await P.send(env, row, `${top}${TERM_PROMPT[k]}${dl}\n<i>(${scope})</i>`, [...skipRow, [{ text: "✖️ انصراف", callback_data: `si:${l.id}` }]]);
  if (wz) { wz.mid = r && r.message_id; P.setFlow(row, { ...P.flowOf(row), wz }); }
  return { ok: true };
}
/* ------------------------------------------------------------------ */
/* «📝 پر کردن اطلاعات» — پرسش‌های نوبتی، همان ترتیبِ کارت‌های نوبتیِ پنل وب (supplier.js:wzSteps؛ مهر ۱۴۰۵):
   عنوانِ 🔓، مقدار (اگر باز)، واحد (اگر خالی)، قیمت واحد، لایه‌های 🔓، شرایطِ خالیِ فاکتور، توضیح و پیوست (اختیاری).
   هر پرسش که جواب گرفت، پیامش پاک می‌شود و پرسشِ بعدی می‌آید؛ «⏭» رد می‌شود، «✖️ انصراف» بیرون می‌رود.             */
/* ------------------------------------------------------------------ */
function wizardSteps(l, pm) {
  const lk = C.locksOfLine(l), tm = lineTerms(l), layers = C.lineLayers(l), st = [];
  if (!lk.legacy && !lk.title) st.push({ k: "t" });
  if (lk.legacy || !lk.qty) st.push({ k: "q" });
  if ((lk.legacy || !lk.unit) && !T(l.unit)) st.push({ k: "u" });
  /* «قیمتِ نقدی و اعتباری»: یک گام برای هر ردیفِ قیمت؛ «شرایط تسویه» نه — از خودِ قیمت‌هاست */
  if (pm) priceRows(pm).forEach((k) => st.push({ k: PR_STEP[k], opt: !pm.lock })); else st.push({ k: "p" });
  layers.forEach((x, i) => { if (lk.layers[x.k] === false) st.push({ k: "y", i }); });
  for (const k of ["d", "p", "i", "v", "x"]) if (!(pm && k === "p") && !T(tm[P.TERM_KEY[k]])) st.push({ k: "term", t: k });
  st.push({ k: "n" }, { k: "a" });
  return st;
}
async function wizardNext(env, row, sup, lineId, wz, head) {
  const l = await env.DB.prepare("SELECT l.*, t.supplier_id, t.terms_json AS thread_terms_json FROM sp_lines l JOIN sp_threads t ON t.id=l.thread_id WHERE l.id=?").bind(lineId).first();
  if (!l || l.supplier_id !== sup.supplier_id) { P.setFlow(row, null); await P.send(env, row, "این قلم پیدا نشد."); return { ok: true }; }
  /* پیامِ پرسشِ قبلی برداشته می‌شود تا فقط پرسشِ تازه بماند — مثل کارت‌های نوبتیِ پنل وب */
  if (wz.mid) { await P.spApi(env).call("deleteMessage", { chat_id: row.chat, message_id: wz.mid }).catch(() => {}); wz.mid = null; }
  if (!C.LINE_EDITABLE.includes(l.state) || l.state === "ready") { P.setFlow(row, null); return lineCardSend(env, row, sup, l.id, null, head); }
  wz.i = (wz.i == null ? -1 : wz.i) + 1;
  if (wz.i >= wz.steps.length) {
    P.setFlow(row, null);
    const miss = missOfLine(l, await payModesOfLine(env, l));
    return lineCardSend(env, row, sup, l.id, null, `${head ? `${head} ` : ""}🎉 <b>اطلاعاتِ این قلم کامل شد.</b>${miss.length ? ` <i>مانده: ${esc(miss.join("، "))}</i>` : " حالا «✅ آمادهٔ ارسال» را بزنید."}`);
  }
  const s = wz.steps[wz.i];
  /* واحدی که در همین مسیر پر شد (مثلاً با «همان مقدار درخواست») دیگر پرسیده نمی‌شود */
  if (s.k === "u" && T(l.unit)) return wizardNext(env, row, sup, lineId, wz, head);
  const h = `${head ? `${head}\n\n` : ""}📝 <b>پر کردن اطلاعات</b> — گام ${P.fa(wz.i + 1)} از ${P.fa(wz.steps.length)}`;
  if (s.k === "term") return askTerm(env, row, l, s.t, h, { wz });
  if (s.k === "a") {
    const r = await P.send(env, row, `${h}\n📎 <b>پیوست</b> — اگر مدرک یا عکسی دارید (گواهی کیفیت، تصویر محصول، …) بیفزایید؛ وگرنه رد شوید.`,
      [[{ text: "📎 افزودن پیوست", callback_data: `sa:${l.id}` }], [{ text: "⏭ رد شدن", callback_data: `wz:${l.id}:s` }], [{ text: "✖️ انصراف", callback_data: `si:${l.id}` }]]);
    wz.mid = r && r.message_id;
    P.setFlow(row, { step: "wz", line: l.id, wz });
    return { ok: true };
  }
  const layers = C.lineLayers(l), ly = s.k === "y" ? layers[s.i] : null, title = C.lineTitle(l);
  const pr = STEP_PR[s.k] ? (C.pricesOf(l) || {})[STEP_PR[s.k]] : null;
  const keep = s.k === "q" && l.qty != null ? `${P.qty(l.qty)} ${l.unit || ""}` : s.k === "p" && l.price != null ? `${P.money(l.price)} ریال` : s.k === "u" && T(l.unit) ? l.unit
    : s.k === "n" && T(l.note) ? P.short(l.note, 20) : s.k === "t" && title !== l.title ? P.short(title, 20) : s.k === "y" && ly && ly.req != null ? P.short(ly.v, 20)
      : Number(pr) > 0 ? `${P.money(pr)} ریال` : null;
  return askValue(env, row, l, s.k, h, s.i, { wz, keep, skip: ["n", "t", "y"].includes(s.k) || (STEP_PR[s.k] && s.opt), skipTxt: STEP_PR[s.k] ? "⏭ ندارم" : null });
}
/** بعد از ذخیرهٔ هر مقدار: اگر چیزِ ضروری‌ای مانده — مقدار، قیمت یا شرطِ فاکتور — همان را می‌پرسد (گام‌به‌گام)؛ وگرنه کارت قلم */
async function afterSave(env, row, sup, lineId, head) {
  const l = await env.DB.prepare("SELECT l.*, t.terms_json AS thread_terms_json FROM sp_lines l JOIN sp_threads t ON t.id=l.thread_id WHERE l.id=?").bind(lineId).first();
  const miss = C.lineMissing(l || {});
  const tm = lineTerms(l);
  const pm = l ? await payModesOfLine(env, l) : null;
  if (l && C.LINE_EDITABLE.includes(l.state) && l.state !== "ready") {
    if (miss.includes("مقدار")) return askValue(env, row, l, "q", head);
    /* «قیمتِ نقدی و اعتباری»: ردیفِ قیمتِ لازمی که هنوز خالی است */
    const pmiss = pricesMissing(pm, C.pricesEff(l, pm));
    if (pm && pmiss.length) return askValue(env, row, l, PR_STEP[pmiss[0]], head);
    if (!pm && miss.includes("قیمت واحد")) return askValue(env, row, l, "p", head);
    for (const k of ["d", "p", "i", "v", "x"]) if (!(pm && k === "p") && !String(tm[P.TERM_KEY[k]] ?? "").trim()) return askTerm(env, row, l, k, head);
  }
  const all = l ? missOfLine(l, pm) : [...miss, ...C.termsMissing(tm)];
  return lineCardSend(env, row, sup, lineId, null, `${head}${all.length ? "" : " همه‌چیز پر است؛ «✅ آمادهٔ ارسال» را بزنید."}`);
}

async function supplierMessage(env, row, msg, text) {
  const sup = await supplierOf(env, row);
  if (!sup) return { ok: true };
  if (text === P.MENU.s.list) return listSupplierThreads(env, row, sup);
  if (text === P.MENU.s.chat) {
    if (!row.focus) return listSupplierThreads(env, row, sup);
    const th = await C.threadFor(env, row.focus, { supplier: sup }).catch(() => null);
    if (th) { await P.showThread(env, row, th); return { ok: true }; }
    return listSupplierThreads(env, row, sup);
  }
  if (text === P.MENU.s.out) {
    await C.logout(env, sup.phone_id, null);
    const keepExpert = !!row.expert_id;
    if (keepExpert) await env.DB.prepare("UPDATE sp_tg SET phone_id=NULL, role='e', focus=NULL, flow_json=NULL WHERE chat=?").bind(row.chat).run();
    else await env.DB.prepare("DELETE FROM sp_tg WHERE chat=?").bind(row.chat).run();
    row._dirty = false;
    await P.spApi(env).call("sendMessage", { chat_id: row.chat, text: "🚪 از نقش تأمین‌کننده خارج شدید. برای ورود دوباره، «ارسال رمز به پیامک» را بزنید و لینک پیامک را باز کنید.",
      reply_markup: keepExpert ? P.menuKb(env, "e", false) : { remove_keyboard: true } }).catch(() => {});
    await plain(env, row.chat, "ورود دوباره:", [[{ text: "📱 ارسال رمز به پیامک", callback_data: `rs:${sup.k}` }]]);
    if (!keepExpert) await P.spApi(env).call("setChatMenuButton", { chat_id: row.chat, menu_button: { type: "default" } }).catch(() => {});
    else await P.setMenuButton(env, row.chat, "e");
    return { ok: true };
  }
  const f = P.flowOf(row);
  const file = fileOf(msg);
  /* پیامِ صوتی (ویس یا فایلِ صوتی) برای کارشناس — متنش پیاده می‌شود ولی این‌جا نشان داده نمی‌شود (sp-voice.js) */
  const voice = msg.voice || msg.audio || null;
  if (voice && !(f && ["subpf", "pf", "file"].includes(f.step))) {
    if (f && ["val", "term", "label"].includes(f.step)) { await P.send(env, row, "این‌جا لطفاً بنویسید؛ پیام صوتی برای گفت‌وگو با کارشناس است."); return { ok: true }; }
    return voiceToExpert(env, row, sup, voice);
  }
  /* «🧾 پیش‌فاکتورِ رسمی»: فایل در پنجرهٔ فراخوان (یا بی دکمه، وقتی فراخوانِ همین گفت‌وگو منتظرِ اوست) یا پیش از «📤 ارسال» با 🔒 */
  let of = f && f.step === "offpf" ? f : null;
  if (!of && !f && file && row.focus) {
    const th0 = await C.threadFor(env, row.focus, { supplier: sup }).catch(() => null);
    const fc = th0 ? await callForThread(env, th0, "s").catch(() => null) : null;
    if (fc && fc.can_upload) of = { step: "offpf", th: th0.id, stage: "call" };
  }
  if (of) {
    if (!file) { await P.send(env, row, "فایل پیش‌فاکتورِ رسمی را بفرستید (PDF یا عکس)، یا «انصراف»."); return { ok: true }; }
    try {
      const th = await C.threadFor(env, of.th, { supplier: sup });
      await P.send(env, row, "⏳ مدل پیش‌فاکتورِ رسمی را با پیشنهادِ شما می‌سنجد — چند لحظه…");
      const key = await storeTgFile(env, th.assignment_id, file);
      let r;
      try {
        r = await offpfIngest(env, { aid: th.assignment_id, name: th.supplier_name, threadId: th.id, file: { skey: key, filename: file.name, mime: file.mime, size: file.size },
          channel: "telegram", by: `supplier:${sup.supplier_id}`, stage: of.stage, lineIds: of.ids || null });
      } catch (e) { await storage(env).remove(key).catch(() => {}); throw e; }
      P.setFlow(row, null);
      return await offpfReply(env, row, r, of.stage, th.id);
    } catch (e) { await P.send(env, row, `⚠️ ${esc(e.message)}`); return { ok: true }; }
  }
  /* «📤 ارسال» همراه با پیش‌فاکتور: فایل که رسید، مشخصاتِ اقلامِ آماده و پیش‌فاکتور یک‌جا می‌روند */
  if (f && f.step === "subpf") {
    if (!file) { await P.send(env, row, "فایل پیش‌فاکتور را بفرستید (PDF یا عکس)، یا «انصراف»."); return { ok: true }; }
    try {
      const th = await C.threadFor(env, f.th, { supplier: sup });
      const key = await storeTgFile(env, th.assignment_id, file);
      let r;
      try { r = await C.submitLines(env, sup, th.id, null, { skey: key, filename: file.name, mime: file.mime, size: file.size }); }
      catch (e) { await storage(env).remove(key).catch(() => {}); throw e; }
      P.setFlow(row, null);
      /* فاز ۴ب گام ۳: در کارِ کارشناس هوشمند بستهٔ ارسالی همان لحظه تأیید نهایی می‌شود — بی مدل */
      const auto = await autoDecide(env, r.thread.id).catch(() => null);
      await P.pushMsgs(env, r.thread, [...r.msgs, ...(auto ? auto.msgs : [])]);
      await propCards(env, row, auto);
      aiKick(env, row._ctx, r.thread.id);
      if (auto && auto.ids.includes(r.bundle_id)) return itemsCardSend(env, row, sup, th.id, null, `🏁 پیشنهادتان در چارچوبِ شرایطِ شرکت بود و همان لحظه تأیید نهایی شد (بستهٔ ${fa(r.bundle_id)})؛ پیش‌فاکتورِ خودتان هم پیوستش شد. ممنون از همکاری‌تان 🙏`);
      const head = r.state === "proforma" ? `✅ مشخصات و پیش‌فاکتور با هم برای کارشناس فرستاده شد (بستهٔ ${fa(r.bundle_id)}).`
        : `✅ پیشنهاد با پیش‌فاکتورِ سامانه برای کارشناس فرستاده شد و پیش‌فاکتورِ خودتان هم پیوستش شد (بستهٔ ${fa(r.bundle_id)}).`;
      return itemsCardSend(env, row, sup, th.id, null, `${head} نتیجهٔ بررسی را همین‌جا خبر می‌دهیم.`);
    } catch (e) { await P.send(env, row, `⚠️ ${esc(e.message)}`); return { ok: true }; }
  }
  if(f?.step==="offer"&&text){
    try{
      await C.lineSave(env,sup,f.line,{[f.key]:text});
      P.setFlow(row,null);
      if(f.wz)return wizardNext(env,row,sup,f.line,f.wz,"✅ ثبت شد.");
      return lineCardSend(env,row,sup,f.line,null,"✅ ثبت شد.");
    }catch(e){await P.send(env,row,"⚠️ "+esc(e.message));return {ok:true};}
  }
  if (f && f.step === "term" && text) {
    try {
      const l = await env.DB.prepare("SELECT id, thread_id, model_id FROM sp_lines WHERE id=?").bind(f.line).first();
      await saveTerm(env, sup, l, { [P.TERM_KEY[f.k]]: text });
      P.setFlow(row, null);
      if (f.wz) return wizardNext(env, row, sup, f.line, f.wz, "✅ ذخیره شد.");
      return afterSave(env, row, sup, f.line, "✅ ذخیره شد.");
    } catch (e) { await P.send(env, row, `⚠️ ${esc(e.message)}`); return { ok: true }; }
  }
  if (f && f.step === "pf") {
    if (!file) { await P.send(env, row, "فایل پیش‌فاکتور را بفرستید (PDF یا عکس)، یا «انصراف»."); return { ok: true }; }
    try {
      const tg = await C.proformaTarget(env, sup, f.bundle);
      const key = await storeTgFile(env, tg.th.assignment_id, file);
      const r = await C.setProforma(env, tg, { skey: key, filename: file.name, mime: file.mime, size: file.size });
      if (r.old) await storage(env).remove(r.old).catch(() => {});
      P.setFlow(row, null);
      await P.pushMsgs(env, r.thread, r.msgs);
      aiKick(env, row._ctx, r.thread.id);
      await P.send(env, row, "✅ پیش‌فاکتور رسید و برای کارشناس فرستاده شد. نتیجهٔ بررسی را همین‌جا خبر می‌دهیم.");
    } catch (e) { await P.send(env, row, `⚠️ ${esc(e.message)}`); }
    return { ok: true };
  }
  if (f && f.step === "file") {
    if (!file) { await P.send(env, row, `فایلِ «${esc(f.label)}» را بفرستید (توضیح اختیاری را در کپشن بنویسید)، یا «انصراف».`); return { ok: true }; }
    try {
      const tg = await C.fileTarget(env, sup, f.line, f.label);
      const th = await C.threadFor(env, tg.line.thread_id, { supplier: sup });
      const key = await storeTgFile(env, th.assignment_id, file);
      const r = await C.addFile(env, sup, tg, { skey: key, filename: file.name, mime: file.mime, size: file.size, note: msg.caption });
      P.setFlow(row, null);
      await P.pushMsgs(env, th, r.msgs);
      aiKick(env, row._ctx, th.id);
      if (f.wz) return wizardNext(env, row, sup, f.line, f.wz, "✅ پیوست ثبت شد.");
      return lineCardSend(env, row, sup, f.line, null, "✅ پیوست ثبت شد.");
    } catch (e) { await P.send(env, row, `⚠️ ${esc(e.message)}`); return { ok: true }; }
  }
  if (f && f.step === "label" && text) {
    P.setFlow(row, { step: "file", line: f.line, label: text.slice(0, 40), ...(f.wz ? { wz: f.wz } : {}) });
    await P.send(env, row, `حالا فایلِ «${esc(text.slice(0, 40))}» را بفرستید (توضیح اختیاری در کپشن).`, [[{ text: "✖️ انصراف", callback_data: "xc:0" }]]);
    return { ok: true };
  }
  if (f && f.step === "val" && text) {
    try {
      /* «قیمتِ اعتباری»: «۳٪» درصد است و قیمت را سرور از نقد می‌سازد (sp-core.js:lineSave)؛ بقیه خودِ قیمت */
      const pk = STEP_PR[f.f], pct = pk && pk !== "cash" ? pctOf(text) : null;
      const body = pk ? { prices: pct != null ? { [`r${pk.slice(1)}`]: pct } : { [pk]: text } } : f.f === "q" ? { qty: text } : f.f === "p" ? { price: text } : f.f === "u" ? { unit: text } : f.f === "n" ? { note: text === "-" ? "" : text }
        : f.f === "t" ? { title: text === "-" ? "" : text } : null;
      if (f.f === "l") {
        const m = /^(.{1,40}?)\s*[:：=]\s*(.+)$/.exec(text);
        if (!m) { await P.send(env, row, "به این شکل بنویسید: «نام لایه: مقدار» — مثلاً «برند: فولاد مبارکه» یا «وزن: ۵ کیلوگرم»"); return { ok: true }; }
        const l = await env.DB.prepare("SELECT extra_json FROM sp_lines WHERE id=?").bind(f.line).first();
        const extra = JSON.parse((l && l.extra_json) || "[]").filter((x) => x.k !== m[1].trim());
        await C.lineSave(env, sup, f.line, { extra: [...extra, extraOf(m[1], m[2])] });
      } else if (f.f === "y") {
        const l = await env.DB.prepare("SELECT layers_json FROM sp_lines WHERE id=?").bind(f.line).first();
        const x = JSON.parse((l && l.layers_json) || "[]")[f.i];
        if (!x) throw new Error("این لایه دیگر نیست.");
        await C.lineSave(env, sup, f.line, { layers: { [x.k]: text === "-" ? "" : text } });
      } else if (body) await C.lineSave(env, sup, f.line, body);
      P.setFlow(row, null);
      if (f.wz) return wizardNext(env, row, sup, f.line, f.wz, "✅ ذخیره شد.");
      return afterSave(env, row, sup, f.line, "✅ ذخیره شد.");
    } catch (e) { await P.send(env, row, `⚠️ ${esc(e.message)}`); return { ok: true }; }
  }
  if (file && f?.step === "chat" && f.th === row.focus) {
    const th = await C.threadFor(env, f.th, { supplier: sup });
    let key, result;
    try {
      if (!/^(application\/pdf|image\/(png|jpeg|webp))$/i.test(file.mime)) throw new Error("لطفاً فایل PDF یا عکس بفرستید.");
      key = await storeTgFile(env, th.assignment_id, file);
      result = await C.postMsg(env, th, "s", [T(msg.caption), `📎 ${short(file.name, 160)}`].filter(Boolean).join("\n"),
        { via: "telegram", attachment: { key, name: file.name, mime: file.mime } });
    } catch (e) {
      if (key) await storage(env).remove(key).catch(() => {});
      await P.send(env, row, e.message?.startsWith("لطفاً") ? e.message : "فایل ثبت نشد. حجم و نوع فایل را بررسی و دوباره تلاش کنید.");
      return { ok: true };
    }
    await P.pushMsgs(env, th, result.msgs);
    await P.send(env, row, "پیوست پیام در مکاتبات ثبت شد. برای ثبت پیش‌فاکتور از گزینهٔ بارگذاری پیش‌فاکتور استفاده کنید.",
      [[{ text: "بازگشت به استعلام", callback_data: `rfq:${th.id}` }]]);
    return { ok: true };
  }
  if (file) { await P.send(env, row, "برای فرستادن فایل، از کارت قلم «📎 پیوست» را بزنید؛ برای پیش‌فاکتور دکمهٔ «📄 ارسال پیش‌فاکتور» را."); return { ok: true }; }
  if (!text) return { ok: true };
  if (!row.focus) return listSupplierThreads(env, row, sup);
  const th = await C.threadFor(env, row.focus, { supplier: sup }).catch(() => null);
  if (!th) { P.setFocus(row, null); return listSupplierThreads(env, row, sup); }
  if (text.length > 3000) {
    await P.send(env, row, "پیام طولانی است. آن را در چند بخش کوتاه‌تر از ۳۰۰۰ نویسه بفرستید.");
    return { ok: true };
  }
  const r = await C.postMsg(env, th, "s", text, { via: "telegram" });
  await P.pushMsgs(env, th, r.msgs);
  aiKick(env, row._ctx, th.id);
  return { ok: true };
}

/** ویسِ تأمین‌کننده در بات: از تلگرام گرفته و مثل پنل وب ثبت می‌شود؛ خودِ ویس در گفت‌وگوی او هست، پاسخی لازم نیست */
async function voiceToExpert(env, row, sup, v) {
  if (!row.focus) return listSupplierThreads(env, row, sup);
  const th = await C.threadFor(env, row.focus, { supplier: sup }).catch(() => null);
  if (!th) { P.setFocus(row, null); return listSupplierThreads(env, row, sup); }
  try {
    if ((v.file_size || 0) > VOICE_MAX) throw new Error("پیام صوتی بیش از حد بلند است.");
    const api = P.spApi(env);
    const f = await api.getFile(v.file_id);
    const src = await fetch(api.fileUrl(f.file_path));
    if (!src.ok) throw new Error("دریافت صدا از تلگرام نشد.");
    await ingestVoice(env, row._ctx, th, { bytes: await src.arrayBuffer(), mime: v.mime_type || "audio/ogg", dur: v.duration || null, tg: msgVoiceId(v) }, (fn) => fn());
  } catch (e) { await P.send(env, row, `⚠️ پیام صوتی نرسید: ${esc(e.message)}`); }
  return { ok: true };
}
/* فقط ویسِ واقعی دوباره با sendVoice برای کارشناس می‌رود؛ فایلِ صوتیِ معمولی نه */
const msgVoiceId = (v) => (v && v.file_id && /ogg|opus/i.test(v.mime_type || "audio/ogg") ? v.file_id : null);

function offerPrompts(l,lim){
  const labels={brand:OFFER_LABELS.brand,model_name:OFFER_LABELS.model_name,grade:OFFER_LABELS.grade};
  for(const k of ["place","deal","ship"])if(lim?.required?.includes(k))labels[k]=OFFER_LABELS[k];
  if(lim?.question)labels.answer=lim.question;
  if(lineTerms(l).pay==="اعتباری"&&!payModes(lim))labels.credit_months="مدت اعتبار به ماه";
  return labels;
}
async function lineCardSend(env, row, sup, lineId, mid, head) {
  const l = await env.DB.prepare("SELECT l.*, t.supplier_id, t.terms_json AS thread_terms_json FROM sp_lines l JOIN sp_threads t ON t.id=l.thread_id WHERE l.id=?").bind(lineId).first();
  if (!l || l.supplier_id !== sup.supplier_id) { await P.send(env, row, "این قلم پیدا نشد."); return { ok: true }; }
  const [files, rest] = await Promise.all([
    env.DB.prepare("SELECT label FROM sp_files WHERE line_id=? ORDER BY id").bind(l.id).all(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM sp_lines WHERE thread_id=? AND id!=? AND state IN ('new','draft','returned')").bind(l.thread_id, l.id).first(),
  ]);
  /* فاز ۴ب گام ۳: شرطِ شرکت برای همین قلم، و «✏️ اصلاحِ پیشنهاد» برای تأییدنهاییِ کارِ کارشناس هوشمند */
  const lim = (await C.limitsOfLines(env, [l])).get(l.item_id) || null;
  const revise = l.state === "final" ? await C.revisable(env, l.thread_id) : false;
  const c = P.lineCard(l, files.results || [], rest ? rest.n : 0, lineTerms(l), { limits: lim, revise, env });
  if(!l.unavailable){
    const offer=C.lineOut(l).offer, buttons=[];
    for(const [k,name] of Object.entries(offerPrompts(l,lim))){
      const star=lim?.required?.includes(k)||["answer","credit_months"].includes(k);
      if(offer[k])c.text+="\n"+esc(name)+" · "+esc(String(offer[k]).slice(0,80));
      if(C.LINE_EDITABLE.includes(l.state))buttons.push({text:(offer[k]?"✓ ":star?"★ ":"")+name.slice(0,35),callback_data:"offer:"+l.id+":"+k});
    }
    for(let i=0;i<buttons.length;i+=2)c.kb.splice(1+i/2,0,buttons.slice(i,i+2));
  }
  await P.show(env, row, mid, `${head ? `${head}\n\n` : ""}${c.text}`, c.kb);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* «🧾 پیش‌فاکتورِ رسمی» (worker/final-call.js)                         */
/* ------------------------------------------------------------------ */
/** حکمِ سند در بات: مانع‌ها، «جایگزین شود؟» یا «✅ ثبت» — oc:<id>:1|0 */
async function offpfReply(env, row, r, stage, thId) {
  const li = (xs) => (xs || []).map((x) => `• ${esc(x.msg)}`).join("\n");
  if (r.state === "blocked") {
    return P.send(env, row, `🧾 <b>این پیش‌فاکتور پذیرفته نیست</b>\n${li(r.block)}\n\nپیش‌فاکتورِ دیگری بفرستید.`, [[{ text: "🧾 فرستادنِ سندِ دیگر", callback_data: `op:${thId}:${stage === "submit" ? "s" : "c"}` }]]);
  }
  if (r.state === "ask") {
    return P.send(env, row, `🧾 <b>سند با پیشنهادِ قبلی‌تان فرق دارد — جایگزین شود؟</b>\n${li(r.ask)}${stage === "call" ? "\n\nقیمتِ نهایی‌تان همین می‌شود و برای کمیسیون قفل است." : ""}`,
      [[{ text: "✅ جایگزین شود و ثبت", callback_data: `oc:${r.id}:1` }], [{ text: "✖ نه، سندِ دیگری می‌فرستم", callback_data: `oc:${r.id}:0` }]]);
  }
  return P.send(env, row, `🧾 ✅ <b>سند با پیشنهادتان می‌خواند</b>${r.valid_to ? ` — معتبر تا ${esc(fcWhen(r.valid_to))}` : ""}.${stage === "call" ? "\nبا «✅ ثبت»، قیمتِ شما برای کمیسیون قفل می‌شود." : ""}`,
    [[{ text: stage === "call" ? "✅ ثبت" : "📤 ارسال با همین پیش‌فاکتور", callback_data: `oc:${r.id}:1` }]]);
}
/** ارسالِ اقلامِ آماده با پیش‌فاکتورِ رسمیِ سنجیده (همان مسیرِ «sq»؛ تصمیمِ خودکارِ کارِ کارشناس هوشمند هم) */
async function submitWithOffpf(env, row, sup, thId, offpfId, mid) {
  const th = await C.threadFor(env, thId, { supplier: sup });
  const rl = (await env.DB.prepare("SELECT id, item_id FROM sp_lines WHERE thread_id=? AND state='ready'").bind(th.id).all()).results || [];
  const op = await submitOffpf(env, th, rl, offpfId);
  const r = await C.submitLines(env, sup, th.id, null, op ? { skey: op.skey, filename: op.filename, mime: op.mime, size: op.size } : undefined);
  if (op) await markSubmitted(env, op, r.bundle_id);
  const auto = await autoDecide(env, r.thread.id).catch(() => null);
  await P.pushMsgs(env, r.thread, [...r.msgs, ...(auto ? auto.msgs : [])]);
  await propCards(env, row, auto);
  aiKick(env, row._ctx, r.thread.id);
  if (auto && auto.ids.includes(r.bundle_id)) return itemsCardSend(env, row, sup, th.id, mid, `🏁 پیشنهادتان در چارچوبِ شرایطِ شرکت بود و همان لحظه تأیید نهایی شد (بستهٔ ${fa(r.bundle_id)}). ممنون از همکاری‌تان 🙏`);
  return itemsCardSend(env, row, sup, th.id, mid, `✅ پیشنهادتان با پیش‌فاکتورِ رسمیِ خودتان برای کارشناس فرستاده شد (بستهٔ ${fa(r.bundle_id)}). نتیجهٔ بررسی را همین‌جا خبر می‌دهیم.`);
}

async function itemsCardSend(env, row, sup, thId, mid, head) {
  const th = await C.threadFor(env, thId, { supplier: sup });
  if (row.focus !== th.id) { await P.showThread(env, row, th); return { ok: true }; }
  const [L, B] = await Promise.all([
    env.DB.prepare("SELECT * FROM sp_lines WHERE thread_id=? ORDER BY id").bind(th.id).all(),
    env.DB.prepare("SELECT * FROM sp_bundles WHERE thread_id=? ORDER BY id").bind(th.id).all(),
  ]);
  const c = P.itemsCard(env, th, L.results || [], B.results || []);
  /* «📨 فراخوانِ پیش‌فاکتورِ رسمی»: شمارهٔ پیشنهاد، مهلت و دکمهٔ بارگذاری */
  const fc = await callForThread(env, th, "s").catch(() => null);
  const fcTxt = !fc ? "" : fc.can_upload ? `📨 <b>پیشنهادِ شما با شمارهٔ ${esc(fa(fc.offer_no))} وارد کمیسیون معاملات می‌شود</b> — تا ${esc(fcWhen(fc.deadline_at))} پیش‌فاکتورِ رسمیِ مهر و امضادار با دست‌کم ${fa(fc.min_valid_h)} ساعت اعتبار بفرستید.${fc.lowest && fc.lowest.length ? `\nکمترین قیمتِ رسیده: ${fc.lowest.map((x) => `«${esc(x.title)}» ${esc(fa(Math.round(x.price).toLocaleString("en-US")).replace(/,/g, "٬"))} ریال${x.own ? " (پیشنهادِ خودتان)" : ""}`).join("، ")}` : ""}\n\n`
    : fc.status === "valid" ? `🧾 پیش‌فاکتورِ رسمیِ شما (پیشنهادِ ${esc(fa(fc.offer_no))}) ثبت شد؛ قیمت برای کمیسیون قفل است.\n\n` : "";
  const kb = fc && fc.can_upload ? [[{ text: "🧾 بارگذاریِ پیش‌فاکتورِ رسمی", callback_data: `op:${th.id}:c` }], ...(c.kb || [])] : c.kb;
  await P.show(env, row, mid, `${head ? `${head}\n\n` : ""}${fcTxt}${c.text}`, kb);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* دکمه‌ها                                                               */
/* ------------------------------------------------------------------ */
async function onCallback(env, cq, ctx) {
  const api = P.spApi(env);
  const ack = (text, alert) => api.answerCallback(cq.id, text, alert).catch(() => {});
  const chat = cq.message && cq.message.chat && cq.message.chat.id;
  const mid = cq.message && cq.message.message_id;
  const parts = T(cq.data).split(":");
  const [a] = parts;
  const n = (i) => parseInt(parts[i], 10) || 0;
  if (!chat || (cq.from && cq.from.id !== chat) || (cq.message.chat.type && cq.message.chat.type !== "private")) { await ack(); return { ok: true }; }

  /* «ارسال رمز به پیامک» — پیش از ورود هم کار می‌کند */
  if (a === "rs") {
    try {
      const r = await C.resendPassword(env, parts[1]);
      const d = await deliverPass(env, r).catch((e) => ({ sent: false, error: e.message, where: "" }));
      await ack(d.sent ? "فرستاده شد" : "پیامک نرفت");
      await plain(env, chat, d.sent ? `📱 رمز تازه به ${esc(r.masked)} پیامک شد.\nرمز را همین‌جا بفرستید.`
        : `📱 رمز تازه ساخته شد ولی پیامکِ واقعی ${d.error ? "نرفت" : "فعلاً خاموش است"}.${d.where ? `\n<i>متنش در ${d.where} آمد؛ کارشناس خرید آن را به شما می‌رساند.</i>` : "\n<i>با کارشناس خرید تماس بگیرید.</i>"}\nرمز را همین‌جا بفرستید.`);
      /* بعد از «خروج» ردیفی نمانده (یا فقط هویتِ کارشناس مانده): همین گفت‌وگو منتظر رمز می‌شود */
      const row0 = await P.tgRow(env, chat);
      if (!row0 || (row0.role === "e" && !row0.phone_id)) await upsertRow(env, chat, "p", { flow: { step: "pass", k: parts[1] } });
    } catch (e) { await ack(String(e.message).slice(0, 180), true); }
    return { ok: true };
  }

  const row = await P.tgRow(env, chat);
  /* حالتِ صوت: «پاک شود؟» و «🔑 تغییر رمز» (worker/sp-voicemode.js) */
  if (a === "vo") {
    try { return await V.voiceCallback(env, row, chat, parts, ack, (why) => exitVoice(env, row, why)); }
    finally { if (row) await P.save(env, row).catch((e) => console.error("sp save", e && e.message)); }
  }
  if (!row || (row.role !== "e" && row.role !== "s")) { await ack("اول وارد شوید.", true); return { ok: true }; }
  row._ctx = ctx;
  try {
    if (a === "xc") { P.setFlow(row, null); await ack("انصراف"); return { ok: true }; }
    /* go:<thread>[:e|s] — اگر نقشِ خواسته‌شده نقشِ فعلی نیست و این گفت‌وگو آن هویت را دارد، اول عوض می‌شود */
    if (a === "go" && (parts[2] === "e" || parts[2] === "s") && parts[2] !== row.role) {
      if ((parts[2] === "e" && !row.expert_id) || (parts[2] === "s" && !row.phone_id)) { await ack("این گفت‌وگو آن نقش را ندارد.", true); return { ok: true }; }
      row.role = parts[2]; P.setFlow(row, null); row._dirty = true;
      await P.setMenuButton(env, row.chat, row.role);
    }
    /* «🧹 پاک کردن گفت‌وگو» — هر دو نقش؛ فقط از صفحهٔ همین طرف (پیام‌ها در دیتابیس می‌مانند) */
    if (a === "cc") {
      const who = row.role === "e" ? { expert: await expertOf(env, row) } : { supplier: await supplierOf(env, row) };
      if (!who.expert && !who.supplier) { await ack(); return { ok: true }; }
      const th = await C.threadFor(env, n(1), who).catch(() => null);
      if (!th) { await ack("این گفت‌وگو در دسترس نیست.", true); return { ok: true }; }
      if (parts[2] !== "y") {
        await ack();
        await P.send(env, row, "🧹 <b>پاک کردن گفت‌وگو</b>\nپیام‌های تا این لحظه از صفحهٔ شما پاک می‌شوند؛ در سامانه می‌مانند و طرف دیگر هنوز آن‌ها را می‌بیند. پاک شود؟",
          [[{ text: "🧹 بله، پاک شود", callback_data: `cc:${th.id}:y` }], [{ text: "✖️ نه", callback_data: "xc:0" }]]);
        return { ok: true };
      }
      await C.clearMsgs(env, th, row.role);
      await ack("پاک شد");
      await P.showThread(env, row, await C.threadFor(env, th.id, who));
      return { ok: true };
    }
    if (row.role === "e") {
      const ex = await expertOf(env, row);
      if (!ex) { await ack(); return { ok: true }; }
      if (a === "xl") { await ack(); return await (parts[1] === "s" ? listSuppliers(env, row, ex, mid) : listRequests(env, row, ex, mid)); }
      if (a === "xr") { await ack(); return await listSuppliersOfRequest(env, row, ex, n(1), mid); }
      if (a === "xs") { await ack(); return await listRequestsOfSupplier(env, row, ex, n(1), mid); }
      if (a === "xt" || a === "go") {
        const th = await C.threadFor(env, n(1), { expert: ex }).catch(() => null);
        if (!th) { await ack("این گفت‌وگو در دسترس شما نیست.", true); return { ok: true }; }
        await ack();
        await P.showThread(env, row, th);
        return { ok: true };
      }
      if (a === "xd") return await bundleAction(env, row, ex, n(1), parts[2], mid, ack);
      if (a === "xa") return await toggleAccept(env, row, ex, n(1), n(2), mid, ack);
      await ack();
      return { ok: true };
    }
    /* تأمین‌کننده */
    const sup = await supplierOf(env, row);
    if (!sup) { await ack(); return { ok: true }; }
    if (a === "rfqs") { await ack(); return await listSupplierThreads(env, row, sup); }
    if (a === "rfq" || a === "chat") {
      const th = await C.threadFor(env, n(1), { supplier: sup }).catch(() => null);
      if (!th) { await ack("این استعلام پیدا نشد.", true); return { ok: true }; }
      await ack();
      if (a === "rfq") return await supplierCard(env, row, th);
      P.setFocus(row, th.id);
      P.setFlow(row, { step: "chat", th: th.id });
      await P.send(env, row, `💬 درخواست <b>${esc(th.request_id)}</b>\nپیام متنی، صوتی، عکس یا فایل را همین‌جا برای کارشناس بفرستید. برای ثبت قیمت از دکمهٔ استعلام استفاده کنید.`,
        [[{ text: "بازگشت به استعلام", callback_data: `rfq:${th.id}` }, { text: "تاریخچه", callback_data: `st:${th.id}` }]]);
      return { ok: true };
    }
    if (a === "st" || a === "go") {
      const th = await C.threadFor(env, n(1), { supplier: sup }).catch(() => null);
      if (!th) { await ack("این استعلام پیدا نشد.", true); return { ok: true }; }
      await ack();
      await P.showThread(env, row, th);
      return { ok: true };
    }
    if (a === "ic") { await ack(); return await itemsCardSend(env, row, sup, n(1), mid); }
    if (a === "si") { P.setFlow(row, null); await ack(); return await lineCardSend(env, row, sup, n(1), mid); }
    if (a === "av") {
      const available = parts[2] === "1";
      try { await C.lineAvailability(env, sup, n(1), available); }
      catch (e) { await ack(String(e.message).slice(0, 180), true); return { ok: true }; }
      P.setFlow(row, null); await ack(available ? "مدل باز شد" : "«ندارم» ثبت شد");
      return await lineCardSend(env, row, sup, n(1), mid, available ? "✅ حالا قیمت و شرایطِ همین مدل را بنویسید." : "⛔ این مدل «تأمین نمی‌کنم» شد و بدون قیمت با بسته ارسال می‌شود.");
    }
    if (a === "sm") {
      const l = await env.DB.prepare("SELECT l.*, t.supplier_id FROM sp_lines l JOIN sp_threads t ON t.id=l.thread_id WHERE l.id=?").bind(n(1)).first();
      if (!l || l.supplier_id !== sup.supplier_id) { await ack("این قلم پیدا نشد.", true); return { ok: true }; }
      try {
        const locks = C.locksOfLine(l), layers = Object.fromEntries(C.lineLayers(l).filter((x) => locks.layers[x.k] === false).map((x) => [x.k, x.v]));
        const r = await C.createSupplierModel(env, sup, l.id, { layers });
        await ack("مدل تازه ساخته شد");
        return await lineCardSend(env, row, sup, r.line.id, mid, `✅ مدل ${fa(r.line.model_no)} از لایه‌های باز ساخته شد؛ قیمت و شرایطش جداست.`);
      } catch (e) { await ack(String(e.message).slice(0, 180), true); return { ok: true }; }
    }
    /* «📝 پر کردن اطلاعات»: wz:<قلم> شروع · wz:<قلم>:s رد شدن از گامِ جاری */
    if (a === "wz") {
      const l = await env.DB.prepare("SELECT l.*, t.supplier_id, t.terms_json AS thread_terms_json FROM sp_lines l JOIN sp_threads t ON t.id=l.thread_id WHERE l.id=?").bind(n(1)).first();
      if (!l || l.supplier_id !== sup.supplier_id) { await ack("این قلم پیدا نشد.", true); return { ok: true }; }
      await ack();
      if (parts[2] === "s") {
        const f0 = P.flowOf(row), wz = f0 && f0.line === l.id ? f0.wz : null;
        if (!wz) { P.setFlow(row, null); return await lineCardSend(env, row, sup, l.id, mid); }
        return await wizardNext(env, row, sup, l.id, wz);
      }
      return await wizardNext(env, row, sup, l.id, { steps: wizardSteps(l, await payModesOfLine(env, l)), i: -1, mid: null });
    }
    if (a === "offer") {
      const l=await env.DB.prepare("SELECT l.*, t.terms_json AS thread_terms_json FROM sp_lines l JOIN sp_threads t ON t.id=l.thread_id WHERE l.id=? AND t.supplier_id=?").bind(n(1),sup.supplier_id).first();
      if(!l||l.unavailable||!C.LINE_EDITABLE.includes(l.state)){await ack("این ردیف قابل ویرایش نیست.",true);return {ok:true};}
      const fields=offerPrompts(l,(await C.limitsOfLines(env,[l])).get(l.item_id)),key=parts[2];
      if(!Object.hasOwn(fields,key)){await ack("فرم را دوباره باز کنید.",true);return {ok:true};}
      await ack();
      P.setFlow(row,{step:"offer",line:l.id,key});
      await P.send(env,row,"<b>"+esc(fields[key])+"</b> را بنویسید.",[[{text:"انصراف",callback_data:"si:"+l.id}]]);
      return {ok:true};
    }
    if (a === "sv") {
      const f = parts[2];
      const l = await env.DB.prepare("SELECT l.*, t.supplier_id FROM sp_lines l JOIN sp_threads t ON t.id=l.thread_id WHERE l.id=?").bind(n(1)).first();
      if (!l || l.supplier_id !== sup.supplier_id) { await ack("این قلم پیدا نشد.", true); return { ok: true }; }
      if (f === "qd") {
        try { await C.lineSave(env, sup, l.id, { qty: l.req_qty, unit: l.req_unit }); await ack("همان مقدار درخواست"); }
        catch (e) { await ack(String(e.message).slice(0, 180), true); return { ok: true }; }
        const f0 = P.flowOf(row);
        P.setFlow(row, null);
        if (f0 && f0.wz && f0.line === l.id) return await wizardNext(env, row, sup, l.id, f0.wz, "✅ مقدار ثبت شد.");
        return await afterSave(env, row, sup, l.id, "✅ مقدار ثبت شد.");
      }
      if (!VAL_PROMPT[f]) { await ack(); return { ok: true }; }
      await ack();
      return await askValue(env, row, l, f);
    }
    /* sy:<خط>:<شمارهٔ لایه> — مقدارِ پیشنهادیِ تأمین‌کننده برای لایهٔ 🔓 (فاز ۴) */
    if (a === "sy") {
      const l = await env.DB.prepare("SELECT l.*, t.supplier_id FROM sp_lines l JOIN sp_threads t ON t.id=l.thread_id WHERE l.id=?").bind(n(1)).first();
      if (!l || l.supplier_id !== sup.supplier_id) { await ack("این قلم پیدا نشد.", true); return { ok: true }; }
      await ack();
      return await askValue(env, row, l, "y", null, n(2));
    }
    /* sg:<استعلام> — Word پیش‌نمایشِ پیش‌فاکتوری که سامانه از اقلامِ آمادهٔ ارسال می‌سازد */
    if (a === "sg") {
      await ack("در حال ساختن پیش‌فاکتور…");
      try {
        const { th, lines, terms } = await C.previewTarget(env, sup, n(1), null);
        const blob = await renderProformaDoc(C.proformaInput(env, th, lines, terms));
        const r = await P.spApi(env).sendDocument(row.chat, `پیش‌نمایش پیش‌فاکتور — استعلام ${th.request_id}.docx`, blob, "📄 <b>پیش‌نمایش پیش‌فاکتور</b> — همین را سامانه با «📤 ارسال» برای کارشناس می‌فرستد.");
        P.track(row, r && r.message_id);
      } catch (e) { await P.send(env, row, `⚠️ ${esc(e.message)}`); }
      return { ok: true };
    }
    if (a === "tk") {
      const l = await env.DB.prepare("SELECT l.*, t.supplier_id FROM sp_lines l JOIN sp_threads t ON t.id=l.thread_id WHERE l.id=?").bind(n(1)).first();
      if (!l || l.supplier_id !== sup.supplier_id || !P.TERM_KEY[parts[2]]) { await ack("این قلم پیدا نشد.", true); return { ok: true }; }
      await ack();
      return await askTerm(env, row, l, parts[2]);
    }
    /* فاز ۴ب گام ۳: «✏️ اصلاحِ پیشنهاد» — تأییدنهاییِ کارِ کارشناس هوشمند دوباره قابل ویرایش؛ بستهٔ تازه جای قبلی را می‌گیرد */
    if (a === "rv") {
      try {
        const r = await C.lineRevise(env, sup, n(1));
        await ack("باز شد");
        const th = await C.threadRow(env, r.thread_id);
        if (th) await P.pushMsgs(env, th, r.msgs).catch(() => {});
      } catch (e) { await ack(String(e.message).slice(0, 180), true); return { ok: true }; }
      return await lineCardSend(env, row, sup, n(1), mid, "✏️ پیشنهاد دوباره باز شد: عوضش کنید و دوباره «✅ آمادهٔ ارسال» و «📤 ارسال» را بزنید؛ پیشنهادِ قبلی تا ارسالِ تازه سرِ جایش است.");
    }
    if (a === "tv") {
      const k = parts[2], v = TERM_OPTS[k] && TERM_OPTS[k][n(3)];
      const l = await env.DB.prepare("SELECT l.id, l.thread_id, l.model_id, t.supplier_id FROM sp_lines l JOIN sp_threads t ON t.id=l.thread_id WHERE l.id=?").bind(n(1)).first();
      if (!l || l.supplier_id !== sup.supplier_id || !v) { await ack("این گزینه پیدا نشد.", true); return { ok: true }; }
      try { await saveTerm(env, sup, l, { [P.TERM_KEY[k]]: v }); await ack(v); }
      catch (e) { await ack(String(e.message).slice(0, 180), true); return { ok: true }; }
      const f0 = P.flowOf(row);
      if(v==="اعتباری"){
        P.setFlow(row,{step:"offer",line:l.id,key:"credit_months",wz:f0?.line===l.id?f0.wz:null});
        await P.send(env,row,"مدت اعتبار را به ماه بنویسید. برای دو ماه عدد ۲ را بفرستید.");
        return {ok:true};
      }
      if (f0 && f0.wz && f0.line === n(1)) { P.setFlow(row, null); return await wizardNext(env, row, sup, n(1), f0.wz, `✅ ${C.TERM_FA[P.TERM_KEY[k]]}: ${v}`); }
      return await afterSave(env, row, sup, n(1), `✅ ${C.TERM_FA[P.TERM_KEY[k]]}: ${v}`);
    }
    if (a === "sl") {
      const l = await env.DB.prepare("SELECT extra_json FROM sp_lines WHERE id=?").bind(n(1)).first();
      const extra = JSON.parse((l && l.extra_json) || "[]");
      extra.splice(n(2), 1);
      await C.lineSave(env, sup, n(1), { extra });
      await ack("حذف شد");
      return await lineCardSend(env, row, sup, n(1), mid);
    }
    if (a === "sa") {
      /* در پرسش‌های نوبتی، گام (wz) از پیوست عبور می‌کند تا بعد از ثبتِ فایل ادامه بیابد */
      const f0 = P.flowOf(row), wz = f0 && f0.wz && f0.line === n(1) ? f0.wz : null;
      if (parts[2] === undefined) {
        await ack();
        const kb = C.FILE_LABELS.map((x, i) => [{ text: x, callback_data: `sa:${n(1)}:${i}` }]);
        kb.push([{ text: "✏️ برچسب دیگر…", callback_data: `sa:${n(1)}:o` }], [wz ? { text: "⏭ رد شدن", callback_data: `wz:${n(1)}:s` } : { text: "↩️ کارت قلم", callback_data: `si:${n(1)}` }]);
        await P.show(env, row, mid, "📎 برچسب این پیوست چیست؟", kb);
        return { ok: true };
      }
      await ack();
      if (parts[2] === "o") { P.setFlow(row, { step: "label", line: n(1), ...(wz ? { wz } : {}) }); await P.send(env, row, "برچسب پیوست را بنویسید (مثلاً «گواهی استاندارد»):", [[{ text: "✖️ انصراف", callback_data: "xc:0" }]]); return { ok: true }; }
      const label = C.FILE_LABELS[n(2)];
      if (!label) return { ok: true };
      P.setFlow(row, { step: "file", line: n(1), label, ...(wz ? { wz } : {}) });
      await P.send(env, row, `فایلِ «${esc(label)}» را بفرستید — PDF یا عکس. توضیح اختیاری را در کپشن بنویسید.`, [[{ text: "✖️ انصراف", callback_data: "xc:0" }]]);
      return { ok: true };
    }
    if (a === "sr") {
      const on = parts[2] === "1";
      try { await C.lineReady(env, sup, n(1), on); await ack(on ? "آمادهٔ ارسال شد" : "برای ویرایش باز شد"); }
      catch (e) {
        await ack(String(e.message).slice(0, 180), true);
        /* چیزی مانده: همان را می‌پرسیم تا تأمین‌کننده سرگردان نماند */
        if (on) return await afterSave(env, row, sup, n(1), "⚠️ هنوز کامل نیست.");
        return { ok: true };
      }
      return await lineCardSend(env, row, sup, n(1), mid, on ? null : "✏️ حالا می‌توانید ویرایش کنید؛ بعد دوباره «✅ آمادهٔ ارسال».");
    }
    /* «📤 ارسال»: اول می‌پرسد پیش‌فاکتور هم همراهش هست یا نه (sq:<th>:pf | sq:<th>:go) */
    if (a === "ss") {
      const th = await C.threadFor(env, n(1), { supplier: sup }).catch(() => null);
      if (!th) { await ack("این استعلام پیدا نشد.", true); return { ok: true }; }
      const cnt = (await env.DB.prepare("SELECT COUNT(*) AS c FROM sp_lines WHERE thread_id=? AND state='ready'").bind(th.id).first() || {}).c || 0;
      if (!cnt) { await ack("هیچ قلمِ «آمادهٔ ارسال»ی نیست.", true); return { ok: true }; }
      await ack();
      /* فاز ۴: «👁 پیش‌نمایش پیش‌فاکتور» و بعد «ارسال» — پیش‌فاکتورِ خودِ تأمین‌کننده اختیاری و فقط پیوست */
      if (!(await pfReadOn(env))) {
        const { lines, terms, missing } = await C.previewTarget(env, sup, th.id, null);
        await P.send(env, row, P.previewText(env, th, lines, terms, missing), [
          ...(missing.length ? [] : [[{ text: `📤 ارسال برای کارشناس (${fa(lines.length)} قلم)`, callback_data: `sq:${th.id}:go` }]]),
          [{ text: "📄 پیش‌نمایش Word", callback_data: `sg:${th.id}` }],
          [{ text: "📎 ارسال همراه با پیش‌فاکتورِ خودم (اختیاری)", callback_data: `sq:${th.id}:pf` }],
          [{ text: "✖️ انصراف", callback_data: "xc:0" }]]);
        return { ok: true };
      }
      await P.send(env, row, `📤 <b>ارسالِ ${fa(cnt)} قلمِ آماده برای کارشناس</b>\nپیش‌فاکتورِ همین اقلام را هم دارید؟ اگر همراهش بفرستید، مرحلهٔ «تأیید مشخصات و درخواست پیش‌فاکتور» لازم نیست.`,
        [[{ text: "📄 بله، همراه با پیش‌فاکتور", callback_data: `sq:${th.id}:pf` }], [{ text: "📤 نه، فقط مشخصات", callback_data: `sq:${th.id}:go` }], [{ text: "✖️ انصراف", callback_data: "xc:0" }]]);
      return { ok: true };
    }
    if (a === "sq") {
      const gen = !(await pfReadOn(env));
      /* «پیش‌فاکتورِ رسمی 🔒»: پیوستِ بی‌سنجش نه — اول همان سند، سنجش و بعد ارسال (op/oc) */
      const rl0 = (await env.DB.prepare("SELECT l.id, l.item_id FROM sp_lines l JOIN sp_threads t ON t.id=l.thread_id WHERE l.thread_id=? AND l.state='ready' AND t.supplier_id=?").bind(n(1), sup.supplier_id).all()).results || [];
      if (rl0.length && (await offpfRequired(env, rl0))) {
        await ack();
        P.setFlow(row, { step: "offpf", th: n(1), stage: "submit", ids: rl0.map((l) => l.id) });
        await P.send(env, row, "🧾 این استعلام «پیش‌فاکتورِ رسمی 🔒» می‌خواهد: فایل پیش‌فاکتورِ مهر و امضادارِ خودتان را بفرستید (PDF یا عکس) تا با پیشنهادتان سنجیده و همراهش فرستاده شود.",
          [[{ text: "✖️ انصراف", callback_data: "xc:0" }]]);
        return { ok: true };
      }
      if (parts[2] === "pf") {
        const th = await C.threadFor(env, n(1), { supplier: sup }).catch(() => null);
        if (!th) { await ack("این استعلام پیدا نشد.", true); return { ok: true }; }
        await ack();
        P.setFlow(row, { step: "subpf", th: th.id });
        await P.send(env, row, gen ? "📎 فایل پیش‌فاکتورِ خودتان را بفرستید (PDF یا عکس) — فقط پیوستِ همین ارسال می‌شود؛ پیش‌فاکتورِ اصلی را سامانه از فیلدهای شما می‌سازد."
          : "📄 فایل پیش‌فاکتور را بفرستید (PDF یا عکس). لایه‌ها، مقدار، واحد، قیمت واحد و شرایط فاکتور (زمان تحویل، تسویه، نوع فاکتور، ارزش افزوده) باید صریح در آن آمده باشد.",
          [[{ text: "✖️ انصراف", callback_data: "xc:0" }]]);
        return { ok: true };
      }
      try {
        const r = await C.submitLines(env, sup, n(1));
        await ack("فرستاده شد");
        const auto = await autoDecide(env, r.thread.id).catch(() => null);
        await P.pushMsgs(env, r.thread, [...r.msgs, ...(auto ? auto.msgs : [])]);
        await propCards(env, row, auto);
        aiKick(env, row._ctx, r.thread.id);
        if (auto && auto.ids.includes(r.bundle_id)) return await itemsCardSend(env, row, sup, n(1), mid, `🏁 پیشنهادتان در چارچوبِ شرایطِ شرکت بود و همان لحظه تأیید نهایی شد (بستهٔ ${fa(r.bundle_id)}). ممنون از همکاری‌تان 🙏`);
        return await itemsCardSend(env, row, sup, n(1), mid, `✅ ${gen ? "پیشنهاد با پیش‌فاکتورِ سامانه" : ""}${gen ? " " : ""}برای کارشناس فرستاده شد (بستهٔ ${fa(r.bundle_id)}). نتیجهٔ بررسی را همین‌جا خبر می‌دهیم.`);
      } catch (e) { await ack(String(e.message).slice(0, 180), true); return { ok: true }; }
    }
    /* «🧾 پیش‌فاکتورِ رسمی»: op:<گفت‌وگو>:c (پنجرهٔ فراخوان) | s (پیش از ارسال) — فایل را می‌خواهد؛ oc:<پیش‌فاکتور>:1|0 — تصمیمِ حکم */
    if (a === "op") {
      const th = await C.threadFor(env, n(1), { supplier: sup }).catch(() => null);
      if (!th) { await ack("این استعلام پیدا نشد.", true); return { ok: true }; }
      await ack();
      const stage = parts[2] === "s" ? "submit" : "call";
      const ids = stage === "submit" ? ((await env.DB.prepare("SELECT id FROM sp_lines WHERE thread_id=? AND state='ready'").bind(th.id).all()).results || []).map((l) => l.id) : null;
      P.setFlow(row, { step: "offpf", th: th.id, stage, ...(ids ? { ids } : {}) });
      await P.send(env, row, "🧾 فایل پیش‌فاکتورِ رسمیِ مهر و امضادار را بفرستید (PDF یا عکس) — اعتبارش (مثلاً «۳ روز» یا «معتبر تا …») باید روی سند نوشته باشد.", [[{ text: "✖️ انصراف", callback_data: "xc:0" }]]);
      return { ok: true };
    }
    if (a === "oc") {
      const o = await env.DB.prepare("SELECT id, stage, thread_id, state FROM offpf WHERE id=?").bind(n(1)).first();
      if (!o) { await ack("این پیش‌فاکتور پیدا نشد.", true); return { ok: true }; }
      const yes = parts[2] === "1";
      try {
        await offpfDecide(env, o.id, { replace: yes, by: `supplier:${sup.supplier_id}` }, { supplier: sup });
      } catch (e) { await ack(String(e.message).slice(0, 180), true); return { ok: true }; }
      await ack(yes ? "ثبت شد" : "کنار گذاشته شد");
      if (!yes) { await P.send(env, row, "باشد؛ پیش‌فاکتورِ دیگری بفرستید.", [[{ text: "🧾 فرستادنِ سندِ دیگر", callback_data: `op:${o.thread_id}:${o.stage === "submit" ? "s" : "c"}` }]]); return { ok: true }; }
      if (o.stage === "submit") {
        try { return await submitWithOffpf(env, row, sup, o.thread_id, o.id, null); } catch (e) { await P.send(env, row, `⚠️ ${esc(e.message)}`); return { ok: true }; }
      }
      return await itemsCardSend(env, row, sup, o.thread_id, null, "🧾 پیش‌فاکتورِ رسمیِ شما ثبت شد؛ قیمتِ شما برای کمیسیون قفل است. ممنون 🙏");
    }
    if (a === "sp") {
      try { await C.proformaTarget(env, sup, n(1)); } catch (e) { await ack(String(e.message).slice(0, 180), true); return { ok: true }; }
      await ack();
      P.setFlow(row, { step: "pf", bundle: n(1) });
      await P.send(env, row, `📄 فایل پیش‌فاکتورِ بستهٔ ${fa(n(1))} را بفرستید (PDF یا عکس). لایه‌ها، مقدار، قیمت واحد و شرایط فاکتور (تحویل، تسویه، ارزش افزوده) باید صریح در آن آمده باشد.`, [[{ text: "✖️ انصراف", callback_data: "xc:0" }]]);
      return { ok: true };
    }
    await ack();
    return { ok: true };
  } catch (e) {
    if (!(e instanceof TgError)) console.error("sp callback", e && e.message);
    await ack(String((e && e.message) || "نشد").slice(0, 180), true);
    return { ok: true };
  } finally {
    await P.save(env, row).catch(() => {});
  }
}

/* «ارسال رمز» — پیامکِ واقعی (درگاه پیامک؛ با الگوی رمز اگر درگاه دارد) یا شبیه‌سازی در بات مکاتباتِ کارشناس: worker/sp-sms.js:deliverPass */
