/**
 * پنل تأمین‌کننده (دموی مهر ۱۴۰۵) — هستهٔ داده
 *
 * کارشناس برای یک یا چند قلمِ یک درخواست به یک تأمین‌کننده «ارسال» می‌زند (از بات کارشناسان، جای
 * «کپی پیام» قالب، یا از صفحهٔ مکاتبات). یک گفت‌وگو برای هر «درخواست × تأمین‌کننده» ساخته می‌شود و
 * برای هر قلم یک خطِ مشخصات با لایه‌های ویژگیِ قفل‌شده — از ساختار تأییدشدهٔ همان قلم (norm_json) یا
 * فهرست اقلام. تأمین‌کننده با لینک و رمزِ پیامک وارد پنل وب یا بات تأمین‌کنندگان می‌شود؛ هر دو یک
 * وضعیتِ سرور دارند. پیامک فعلاً خاموش است: متنش (با لینک و رمز) در گفت‌وگوی کارشناس نشان داده می‌شود.
 *
 * چرخهٔ خط:  new → draft → ready → submitted → approved → proforma → final
 *                                         ↘ returned (دوباره قابل ویرایش) · rejected
 * تصمیم‌ها روی «بسته» است: اقلامی که تأمین‌کننده با هم فرستاده (sp_bundles). هر بسته تا تأیید نهایی
 * قابل مذاکره است؛ شرط تأیید نهایی: فیلدهای ضروری پر، پیش‌فاکتور رسیده، و صراحتِ لایه‌ها و فیلدهای
 * اجباری در پیش‌فاکتور (با «بررسی هوشمند» یا تأیید خودِ کارشناس).
 *
 * این لایه به تلگرام چیزی نمی‌فرستد؛ پیام‌هایی که هر کار می‌سازد برمی‌گردند و sp-push.js پخششان می‌کند.
 *
 * فاز ۴ طرح «خرید هوشمند، کارشناس ناظر» (مهر ۱۴۰۵): هر خط قفل‌های همان قلم را دارد (locks_json — 🔒/🔓ِ عنوان، مقدار و هر
 * لایه از نرمال‌سازی): 🔒 فقط‌خواندنی، 🔓 قابل تغییر (s_json)؛ مقدارِ 🔒 یعنی کلِ مقدار و 🔓 یعنی کمتر هم می‌شود؛ واحد همان
 * واحدِ درخواست. وقتی «خوانش هوشمند پیش‌فاکتور» خاموش است (پیش‌فرض، worker/switches.js)، پیش‌فاکتور را سامانه از همین فیلدها
 * می‌سازد (worker/pfdoc.js) و بسته بعد از بررسی یکراست «تأیید نهایی» می‌شود (با مقدارهای خودِ تأمین‌کننده) یا با توضیح
 * برمی‌گردد: new → draft → ready → submitted → final؛ پیش‌فاکتورِ خودِ تأمین‌کننده فقط پیوستِ بسته است.
 */
import { HttpError } from "./http.js";
import { telegram } from "./telegram.js";
import { normOf, dbStruct } from "./normalize.js";
import { layerText } from "../frontend/tamin-poshtibani/catalog-rules.mjs";
import { canSave, validDtime, normalizeDtime, ENUMS } from "./quote-rules.js";
import { limitsOf, combineLocks, violations, violationError, LIMIT_FA, limitsTxt, withCompany, payModes, priceRows, pricesMissing, PRICE_FA, CREDIT_MONTHS } from "./terms-locks.js";
import { stamp, mergeSrc } from "./quote-src.js";
import { aiUsable, resolve, acceptable, lineKey, headKey } from "./sp-ai.js";
import { deliverSms } from "./sp-sms.js";
import { phoneChars } from "./sms.js";
import { buyIntro } from "./sms-patterns.js";
import { aiThread, askAnswered, aiRejected, AI_THREAD_MSG, AI_WATCH_MSG, AI_ASK_SQL, AI_REJECTED_SQL, AI_SUP_SQL } from "./ai-lock.js";
import { manualBundles, propsOf, getSup, supOfThread } from "./ai-supervise.js";
import { BOXES, boxesOn } from "./critique.js";
import { threadRates } from "./ai-rates.js";
import { pfReadOn } from "./switches.js";
import { proformaData, renderProformaDoc } from "./pfdoc.js";
import { storage, storageKey } from "./storage.js";
import { jStr, jValid, jNorm } from "./time.js";
import { modelKey, modelById, modelTargets, markModelsSent, markModelsSubmitted, supplierSpecKey } from "./item-models.js";

const now = () => Date.now();
const T = (v) => String(v == null ? "" : v).trim();
const int = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };
/* نمایش: ی و ک فارسی و فاصله‌های یکدست — نیم‌فاصله می‌ماند («آهن‌آلات») */
export const nrm = (x) => T(x).replace(/[ي]/g, "ی").replace(/[ك]/g, "ک").replace(/\s+/g, " ");
/* کلیدِ مقایسه: نیم‌فاصله هم فاصله، کوچک‌حرف */
export const nkey = (x) => nrm(x).replace(/‌/g, " ").replace(/\s+/g, " ").toLowerCase();
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch (_) { return d; } };
const FA = "۰۱۲۳۴۵۶۷۸۹", AR = "٠١٢٣٤٥٦٧٨٩";
export const latin = (s) => String(s == null ? "" : s).replace(/[۰-۹]/g, (d) => String(FA.indexOf(d))).replace(/[٠-٩]/g, (d) => String(AR.indexOf(d)));

/* ------------------------------------------------------------------ */
/* طرح جدول‌ها — هر دستور یک سطر (exec در D1 سطر به سطر می‌خواند)          */
/* ------------------------------------------------------------------ */
export const SP_DDL = `
CREATE TABLE IF NOT EXISTS sp_suppliers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_n TEXT NOT NULL, demo INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_spsup_name ON sp_suppliers(name_n);
CREATE TABLE IF NOT EXISTS sp_phones (id INTEGER PRIMARY KEY, supplier_id INTEGER NOT NULL, phone TEXT NOT NULL, label TEXT, k TEXT NOT NULL UNIQUE, pass_hash TEXT, pass_at INTEGER, fails INTEGER NOT NULL DEFAULT 0, lock_until INTEGER, resend_at INTEGER, created_by INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_spph_sup ON sp_phones(supplier_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_spph_supphone ON sp_phones(supplier_id, phone);
CREATE INDEX IF NOT EXISTS ix_spph_phone ON sp_phones(phone);
CREATE TABLE IF NOT EXISTS sp_threads (id INTEGER PRIMARY KEY, assignment_id INTEGER NOT NULL, request_id TEXT, supplier_id INTEGER NOT NULL, phone_id INTEGER, created_by INTEGER, e_seen INTEGER NOT NULL DEFAULT 0, s_seen INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL DEFAULT 0, last_at INTEGER NOT NULL, created_at INTEGER NOT NULL, e_clear INTEGER, s_clear INTEGER, terms_json TEXT, UNIQUE(assignment_id, supplier_id));
CREATE INDEX IF NOT EXISTS ix_spth_sup ON sp_threads(supplier_id);
CREATE TABLE IF NOT EXISTS sp_draft_reads (supplier_id INTEGER NOT NULL, request_key TEXT NOT NULL, used_at INTEGER NOT NULL, PRIMARY KEY (supplier_id, request_key)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sp_line_history (line_id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL, bundle_id INTEGER NOT NULL, row_json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_splh_thread ON sp_line_history(thread_id);
CREATE INDEX IF NOT EXISTS ix_splh_bundle ON sp_line_history(bundle_id);
CREATE TABLE IF NOT EXISTS sp_lines (id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL, item_id INTEGER NOT NULL, title TEXT NOT NULL, head TEXT, layers_json TEXT, extra_json TEXT, req_qty REAL, req_unit TEXT, qty REAL, unit TEXT, price REAL, note TEXT, state TEXT NOT NULL DEFAULT 'new', bundle_id INTEGER, quote_id INTEGER, no INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, locks_json TEXT, s_json TEXT, prices_json TEXT, model_id INTEGER NOT NULL DEFAULT 0, model_no INTEGER NOT NULL DEFAULT 0, terms_json TEXT, unavailable INTEGER NOT NULL DEFAULT 0, offer_json TEXT, UNIQUE(thread_id, item_id, model_id));
CREATE TABLE IF NOT EXISTS sp_bundles (id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL, line_ids TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', comment TEXT, pf_key TEXT, pf_name TEXT, pf_mime TEXT, pf_size INTEGER, pf_at INTEGER, ai_json TEXT, ai_at INTEGER, manual_ok INTEGER, accept_json TEXT, terms_json TEXT, created_at INTEGER NOT NULL, decided_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_spb_thread ON sp_bundles(thread_id);
CREATE TABLE IF NOT EXISTS sp_msgs (id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL, who TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'text', body TEXT NOT NULL, meta_json TEXT, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_spm_thread ON sp_msgs(thread_id, id);
CREATE TABLE IF NOT EXISTS sp_files (id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL, line_id INTEGER NOT NULL, label TEXT NOT NULL, note TEXT, filename TEXT, mime TEXT, size INTEGER, skey TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_spf_line ON sp_files(line_id);
CREATE TABLE IF NOT EXISTS sp_sessions (h TEXT PRIMARY KEY, phone_id INTEGER NOT NULL, via TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sp_tg (chat TEXT PRIMARY KEY, role TEXT NOT NULL, expert_id INTEGER, phone_id INTEGER, focus INTEGER, flow_json TEXT, ids_json TEXT, updated_at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sp_links (token TEXT PRIMARY KEY, expert_id INTEGER NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER, payload TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sp_sms (id INTEGER PRIMARY KEY, phone_id INTEGER NOT NULL, thread_id INTEGER, expert_id INTEGER, kind TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sp_fixed_pins (link TEXT PRIMARY KEY, phone TEXT NOT NULL, nonce TEXT NOT NULL, pin_tag TEXT NOT NULL, UNIQUE(phone,pin_tag));
CREATE TABLE IF NOT EXISTS sp_contact_names (phone_id INTEGER PRIMARY KEY, holder TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sp_passes (id INTEGER PRIMARY KEY, phone_id INTEGER NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_sppass_phone ON sp_passes(phone_id, created_at);
`;

/* ستون‌هایی که بعد از اولین استقرارِ دمو اضافه شدند (CREATE IF NOT EXISTS روی جدولِ موجود اثری ندارد؛ api.js
   آن‌ها را در COLUMN_MIGRATIONS می‌گذارد): کدِ افزایشیِ قلم در پنل هر تأمین‌کننده، پذیرش‌های جدول تطابق،
   پیامک‌های شبیه‌سازی‌شده‌ای که منتظرند کارشناس بات مکاتبات را وصل کند؛ و (دور دوم) «پاک کردن گفت‌وگو»ی هر طرف
   — پیام‌ها در دیتابیس می‌مانند و فقط از صفحهٔ همان طرف می‌روند — و شرایطِ فاکتورِ اعلامیِ تأمین‌کننده (و عکسش
   روی هر بسته در لحظهٔ ارسال). */
export const SP_COLUMNS = [["sp_lines","offer_json","TEXT"], ["sp_sms","thanks_bundle","INTEGER"], ["sp_lines", "no", "INTEGER"], ["sp_bundles", "accept_json", "TEXT"], ["sp_links", "payload", "TEXT"],
  ["sp_threads", "link_opened_at", "INTEGER"], ["sp_threads", "panel_seen_at", "INTEGER"],
  ["sp_threads", "hidden_by", "INTEGER"], ["sp_threads", "hidden_msg", "INTEGER"],
  ["sp_threads", "e_clear", "INTEGER"], ["sp_threads", "s_clear", "INTEGER"], ["sp_threads", "terms_json", "TEXT"], ["sp_bundles", "terms_json", "TEXT"],
  /* (دور چهارم) پیامکِ واقعی: از کدام راه رفت (نامِ درگاه — textbee | ippanel — یا sim | hold)، وضعیت، شناسهٔ درگاه و خطا (sp-sms.js) */
  ["sp_sms", "via", "TEXT"], ["sp_sms", "status", "TEXT"], ["sp_sms", "ref", "TEXT"], ["sp_sms", "error", "TEXT"],
  /* تیکِ «شمارهٔ پنل»: این شماره واقعاً مال همین تأمین‌کننده است و پنلش به آن وابسته است (چند شماره هم ممکن است).
     کارشناس هوشمند فقط به شماره‌های تیک‌خورده پیامک می‌دهد — تیک را فقط انسان می‌زند (worker/ai-agent.js) */
  ["sp_phones", "panel", "INTEGER"], ["sp_phones", "panel_by", "INTEGER"], ["sp_phones", "panel_at", "INTEGER"],
  /* فاز ۴ طرح «خرید هوشمند»: قفل‌های قلم در لحظهٔ ارسال (🔒/🔓ِ عنوان، مقدار و هر لایه) و تغییرهای تأمین‌کننده روی 🔓ها */
  ["sp_lines", "locks_json", "TEXT"], ["sp_lines", "s_json", "TEXT"],
  /* «قیمتِ نقدی و اعتباری» (مهر ۱۴۰۵): {cash, c1, c2, r1, r2} — ستونِ price همان قیمتِ اصلی (نقد، وگرنه کوتاه‌ترین اعتباری) می‌ماند */
  ["sp_lines", "prices_json", "TEXT"], ["sp_bundles", "line_terms_json", "TEXT"]];

/** قلم‌های بی‌کد (پیش از ستون «no») به ترتیب ساخت در پنل همان تأمین‌کننده شماره می‌گیرند — یک بار */
export async function spBackfill(env) {
  await env.DB.prepare(`UPDATE sp_lines SET no=(SELECT COUNT(*) FROM sp_lines l2 JOIN sp_threads t2 ON t2.id=l2.thread_id
      WHERE t2.supplier_id=(SELECT t.supplier_id FROM sp_threads t WHERE t.id=sp_lines.thread_id) AND l2.id<=sp_lines.id)
    WHERE no IS NULL`).run();
}

/* ------------------------------------------------------------------ */
/* ثابت‌ها                                                              */
/* ------------------------------------------------------------------ */
/**
 * «تأمین‌کنندهٔ فرضی (دمو)» برداشته شد (مهر ۱۴۰۵، مالک: «سامانه واقعی می‌شود؛ تأمین‌کنندهٔ فرضی از همه‌جا برود»): نه گزینه‌ای در صفحهٔ
 * مکاتبات و بات، نه ساختنِ ردیفش، و درخواستِ قدیمیِ demo با ۴۱۰ رد می‌شود. ستونِ sp_suppliers.demo و فیلترهای demo=0 می‌مانند تا ردیفِ
 * قدیمیِ تولید (و هر گفت‌وگوی احتمالی‌اش) همه‌جا بیرون بماند — فهرست‌ها، شمارِ نخوانده‌ها، گزارش‌ها، قفلِ بسته، کارشناس هوشمند — و
 * ورودِ پنلش بسته است. شمارهٔ دمو رزرو می‌ماند: هیچ تأمین‌کننده‌ای نمی‌گیردش و پیامکِ واقعی به آن نمی‌رود.
 */
export const RESERVED_PHONE = "09000000000";
export const DEMO_GONE = "«تأمین‌کنندهٔ فرضی (دمو)» برداشته شده است؛ استعلام را برای تأمین‌کنندهٔ واقعی با نام و شماره‌اش بفرستید.";
const RESERVED_MSG = "این شماره رزرو است و پیامک نمی‌گیرد؛ شمارهٔ واقعیِ تأمین‌کننده را بنویسید.";
export const COMPANY = (env) => T(env && env.COMPANY) || "تونل سد آریانا";
const PASS_TTL = 7 * 86400000;        /* رمز پیامک: هفت روز، یا تا اولین «خروج» */
const SESSION_TTL = 30 * 86400000;
const MAX_FAILS = 5, LOCK_MS = 15 * 60000, RESEND_GAP = 60000;
/* «ارسال رمز» حالا پیامکِ واقعی است (سقفِ پلن یا اعتبارِ درگاهِ پیامک): هر شماره در ۲۴ ساعت حداکثر این‌قدر */
const RESEND_DAY = 6;
export const LINE_EDITABLE = ["new", "draft", "returned", "ready"];
export const LINE_FA = {
  new: "تازه", draft: "پیش‌نویس", ready: "آمادهٔ ارسال", submitted: "در انتظار بررسی کارشناس", returned: "برگشت برای اصلاح",
  rejected: "رد شد", approved: "منتظر پیش‌فاکتور", proforma: "پیش‌فاکتور رسید", final: "تأیید نهایی",
};
export const BUNDLE_FA = {
  pending: "در انتظار بررسی کارشناس", approved: "مشخصات تأیید شد — منتظر پیش‌فاکتور", proforma: "پیش‌فاکتور رسید — منتظر تأیید نهایی",
  returned: "برگشت خورد", rejected: "رد شد", final: "تأیید نهایی",
};
export const FILE_LABELS = ["گواهی کیفیت", "گواهی آزمایشگاه", "تصویر محصول", "کاتالوگ / برگهٔ مشخصات"];
export const PANEL_PATH = "/tamin-poshtibani/supplier";
export const CORR_PATH = "/tamin-poshtibani/correspond";

/**
 * شرایطِ فاکتورِ اعلامیِ تأمین‌کننده — کادر دومِ کارت هر قلم. همان فیلدهای اجباریِ تب استعلامات که «شرطِ فاکتور»اند
 * و برای همهٔ خط‌های یک تأمین‌کننده در یک درخواست یکی‌اند (quote-rules.js:PER_SUPPLIER)، پس روی گفت‌وگو می‌مانند
 * و در هر کارت نشان داده می‌شوند. هر بسته در لحظهٔ ارسال عکسِ خودش را دارد تا جدول تطابق با همان سنجیده شود.
 */
export const TERM_FIELDS = ["dtime", "pay", "invoice", "vat", "valid_days"];
/* فاز ۴: پیش‌فاکتورِ تولیدی بی اعتبار نیست — «اعتبار پیش‌فاکتور (روز)» هم اجباری است */
export const TERM_REQUIRED = ["dtime", "pay", "invoice", "vat", "valid_days"];
export const TERM_FA = { dtime: "زمان تحویل", pay: "شرایط تسویه", invoice: "نوع فاکتور", vat: "ارزش افزوده", valid_days: "اعتبار پیش‌فاکتور (روز)" };
export const TERM_ENUMS = { pay: ENUMS.pay, invoice: ENUMS.invoice, vat: ENUMS.vat };
export const termsOf = (row) => { const t = parse(row && row.terms_json, null); return t && typeof t === "object" ? t : {}; };
export const lineTermsOf = (line, fallback = {}) => line && line.terms_json ? termsOf(line) : { ...fallback };
export const termsMissing = (t) => TERM_REQUIRED.filter((f) => !T(t && t[f])).map((f) => TERM_FA[f]);
/**
 * فاز ۴ب گام ۳: «📋 شرایط خرید»ِ قلمِ چند خط (worker/terms-locks.js) — Map(item_id → قیدها). شرایطِ قلم مثلِ ساختارش با اولین
 * ارسالِ واقعی ثابت می‌شود (api.js: /items/:id/terms)، پس خواندنِ زندهٔ items همان بستهٔ قفل‌شده است.
 */
export async function limitsOfLines(env, lines) {
  const ids = [...new Set((lines || []).map((l) => l.item_id).filter(Boolean))];
  const out = new Map();
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    for (const r of (await env.DB.prepare(`SELECT id, terms_json FROM items WHERE id IN (${part.map(() => "?").join(",")})`).bind(...part).all()).results || []) {
      const L = limitsOf(r);
      if (L) out.set(r.id, L);
    }
  }
  return out;
}
/** قیدِ 🔒ِ مشترکِ چند خط: {lock, conflict} (terms-locks.js:combineLocks) */
export const lockOfLines = (lines, lim) => combineLocks((lines || []).map((l) => lim.get(l.item_id)).filter(Boolean));

/* ------------------------------------------------------------------ */
/* ابزارها                                                              */
/* ------------------------------------------------------------------ */
/**
 * شمارهٔ ایران به شکل 09121234567 (یا ثابت با پیش‌شماره)؛ شمارهٔ خارجی با + ؛ نامعتبر → null.
 * +98، 0098، 98 و «+98 0912…» (با صفرِ اضافه) همه به 09… می‌رسند؛ جهت‌نماهای نامرئیِ شمارهٔ کپی‌شده هم می‌روند (sms.js:phoneChars).
 */
export function normPhone(raw) {
  let s = phoneChars(raw);
  const ir = /^(?:\+98|0098|98)0?([1-9]\d{9})$/.exec(s);
  if (ir) s = "0" + ir[1];
  else if (/^9\d{9}$/.test(s)) s = "0" + s;
  if (/^0\d{10}$/.test(s)) return s;
  if (/^\+\d{8,15}$/.test(s)) return s;
  return null;
}
export const maskPhone = (p) => { const s = String(p || ""); return s.length > 7 ? `${s.slice(0, 4)}•••${s.slice(-4)}` : s; };

/** عدد مقدار/قیمت با هر دستگاه رقم؛ خالی → null؛ نامعتبر یا منفی → NaN */
export function toNum(v) {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : NaN;
  const s = latin(v).replace(/[,٬،\s]/g, "").replace(/٫/g, ".").replace(/ریال|تومان/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const randHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
export function rand6() { const a = crypto.getRandomValues(new Uint32Array(1)); return String(a[0] % 1000000).padStart(6, "0"); }
export async function sha256hex(s) { return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(s)))); }
/** «نمک:هش» — رمز شش‌رقمی هرگز خام ذخیره نمی‌شود */
export async function passHash(pass, salt = randHex(8)) { return `${salt}:${await sha256hex(`${salt}:${pass}`)}`; }
async function passOk(stored, pass) { const salt = String(stored || "").split(":")[0]; return !!salt && (await passHash(pass, salt)) === stored; }

export const siteOrigin = (env, fallback) => T(env && env.SITE_ORIGIN) || fallback || "https://arianaai.website";
export const panelLink = (env, k, threadId) => `${siteOrigin(env)}${PANEL_PATH}#k=${k}${threadId ? "&t=" + threadId : ""}`;
export const corrLink = (env) => `${siteOrigin(env)}${CORR_PATH}`;
export const botLink = (user, param) => (user ? `https://t.me/${user}${param ? `?start=${param}` : ""}` : null);

/** نام کاربری بات تأمین‌کنندگان — از متغیر، یا آنچه وبهوکِ آن بات هنگام ثبت از getMe ذخیره کرده.
    اگر هنوز چیزی ذخیره نشده (اولین Cron بعد از استقرار نرسیده)، یک بار از خودِ تلگرام. */
export function supplierBotLink(user, k, threadId) {
  return botLink(user, `s${k}${threadId ? "_t" + threadId : ""}`);
}

export async function spBotUser(env) {
  if (env.spPolling?.username) return env.spPolling.username;
  if (T(env.TG_SP_BOT_USERNAME)) return T(env.TG_SP_BOT_USERNAME).replace(/^@/, "");
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key='spBot'").first().catch(() => null);
  const v = r ? parse(r.value, null) : null;
  if (v && v.username) return v.username;
  if (!env.TG_SP_BOT_TOKEN) return null;
  try {
    const me = await telegram(env, "sp").getMe();
    await env.DB.prepare("INSERT INTO settings (key,value,updated_at) VALUES ('spBot',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
      .bind(JSON.stringify({ ...(v || {}), username: me.username, id: me.id }), now()).run();
    return me.username || null;
  } catch (_) { return null; }
}

const msgStmt = (env, thId, who, kind, body, meta, t) =>
  env.DB.prepare("INSERT INTO sp_msgs (thread_id,who,kind,body,meta_json,at) VALUES (?,?,?,?,?,?)").bind(thId, who, kind, body, meta ? JSON.stringify(meta) : null, t);
const touchStmt = (env, thId, t, rev = true) => env.DB.prepare(`UPDATE sp_threads SET last_at=?${rev ? ", rev=rev+1" : ""} WHERE id=?`).bind(t, thId);
const msgObj = (id, thId, who, kind, body, meta, t) => ({ id, thread_id: thId, who, kind, body, meta: meta || null, at: t });
export const msgOut = (m) => ({ id: m.id, who: m.who, kind: m.kind, body: m.body, meta: m.meta !== undefined ? m.meta : parse(m.meta_json, null), at: m.at });
/**
 * پیام برای صفحهٔ یک طرف. پیامِ صوتی (kind «voice»): متنِ پیاده‌شده از صدا فقط سمتِ کارشناس — تأمین‌کننده فقط صدای خودش
 * را می‌بیند (درخواست مالک، مهر ۱۴۰۵) — و کلیدِ انبار هیچ‌جا بیرون نمی‌رود (صدا از /sp/msg/:id/voice با سنجشِ دسترسی).
 */
export function msgFor(m, side) {
  if (m?.meta?.attachment) return { ...m, meta: { via: "telegram", attachment: true } };
  if (!m || m.kind !== "voice") return m;
  const v = (m.meta && m.meta.voice) || {};
  const voice = { dur: v.dur || null, mime: v.mime || null };
  return side === "e" ? { ...m, meta: { ...m.meta, voice } } : { ...m, body: "", meta: { voice } };
}
export const fmtMoney = (n) => (n == null || !Number.isFinite(Number(n)) ? "—" : Number(n).toLocaleString("en-US"));
/* متن رخدادها با رقم فارسی (عنوان قلم دست نمی‌خورد — «M8» باید M8 بماند) */
const faN = (s) => String(s).replace(/\d/g, (d) => FA[+d]).replace(/,/g, "٬").replace(/\./g, "٫");
const qtyTxt = (n) => (n == null ? "—" : faN(String(Math.round(Number(n) * 1000) / 1000)));
const moneyTxt = (n) => faN(fmtMoney(n));
/** «کد ۷ — » پیش از نام قلم: کدِ افزایشیِ پنلِ همان تأمین‌کننده */
const codeTxt = (no) => (no ? `کد ${faN(no)} — ` : "");
/** فهرست اقلامِ یک رخداد، هر قلم با کد و نامش — تا هر پیامِ گفت‌وگو بگوید دقیقاً کدام قلم */
const itemsTxt = (lines) => lines.map((l) => `• ${codeTxt(l.no)}${l.title}`).join("\n");
/** «قطر: ۱۲ میلی‌متر» — لایهٔ کمّیِ افزودهٔ تأمین‌کننده واحد هم دارد (فاز ۴) */
export const layerTxt = (x) => `${x.k}: ${x.v}${x.u ? ` ${x.u}` : ""}`;
const sOf = (l) => { const s = parse(l && l.s_json, null); return s && typeof s === "object" ? s : {}; };
/** عنوانِ پیشنهادیِ تأمین‌کننده وقتی عنوانِ قلم 🔓 است؛ وگرنه همان عنوانِ درخواست */
export const lineTitle = (l) => `${T(sOf(l).title) || l.title}${Number(l.model_no) > 0 ? ` — مدل ${faN(l.model_no)}` : ""}`;
/** لایه‌های بسته با مقدارِ تأمین‌کننده روی 🔓ها؛ req مقدارِ درخواست است وقتی عوض شده */
export function lineLayers(l) {
  if (Array.isArray(l.layers)) return l.layers;
  const ch = sOf(l).layers || {};
  return parse(l.layers_json, []).map((x) => (T(ch[x.k]) && T(ch[x.k]) !== x.v ? { k: x.k, v: T(ch[x.k]), req: x.v } : { k: x.k, v: x.v }));
}
const extraOf = (l) => (Array.isArray(l.extra) ? l.extra : parse(l.extra_json, []));
/** مشخصات اصلیِ یک قلم برای پیام‌ها: لایه‌های بسته (با تغییرِ 🔓ها) و افزوده */
const layersOf = (l) => [...lineLayers(l), ...extraOf(l)];
const specTxt = (l) => layersOf(l).map(layerTxt).join(" · ");
/**
 * عکسِ قلم‌های یک رخداد در meta پیام — صفحه‌ها کارتِ مرتبِ پیام را از همین می‌سازند (کد و عنوان، بعد قیمت و
 * مشخصات) و کلیک روی آن به بخشِ اقدام و تصمیمِ همان بسته یا قلم می‌رود. عکس است تا ویرایشِ بعدی تاریخچه را عوض نکند.
 */
const itemSnap = (l, withPrice) => ({
  no: l.no || null, model_id: l.model_id || 0, model_no: l.model_no || 0, unavailable: !!l.unavailable, title: lineTitle(l), head: l.head || null, qty: l.qty == null ? null : Number(l.qty), unit: l.unit || null,
  ...(withPrice ? { price: l.unavailable || l.price == null ? null : Number(l.price) } : {}), layers: lineLayers(l), extra: extraOf(l),
  ...(withPrice && T(l.note) ? { note: T(l.note).slice(0, 300) } : {}),
  /* «قیمتِ نقدی و اعتباری»: قیمتِ نقد و هر مدتِ اعتباری با درصدِ تعدیل */
  ...(!l.unavailable && withPrice && pricesOf(l) ? { prices: pricesOf(l) } : {}),
  /* «📋 شرایط خرید»ِ شرکت (فقط کارتِ استعلام و یادآوری) — terms-locks.js:limitsTxt */
  ...(!withPrice && T(l.lim) ? { lim: T(l.lim) } : {}),
});
/** یک قلم در متنِ پیام: سطرِ اول کد و عنوان، زیرش مقدار (و قیمت)، مشخصات اصلی و شرایطِ خریدِ شرکت */
const itemBlock = (l, withPrice) => {
  const amount = withPrice && l.unavailable ? "تأمین نمی‌کند" : withPrice ? `${qtyTxt(l.qty)} ${T(l.unit)} × ${moneyTxt(l.price)} ریال = ${moneyTxt(Number(l.qty) * Number(l.price))} ریال` : `${qtyTxt(l.qty)} ${T(l.unit)}`;
  const spec = specTxt(l);
  return `▫️ ${codeTxt(l.no)}${lineTitle(l)}\n    ${amount}${spec ? `\n    ${spec}` : ""}${withPrice && T(l.note) ? `\n    📝 ${T(l.note).slice(0, 300)}` : ""}`
    + `${!l.unavailable && withPrice && pricesOf(l) ? `\n    ${pricesTxt(pricesOf(l))}` : ""}${!withPrice && T(l.lim) ? `\n    📋 شرایط خرید: ${T(l.lim)}` : ""}`;
};
/** «💵 نقد ۵۲۰٬۰۰۰ · 💳 ۱ ماهه ۵۳۵٬۶۰۰ (+۳٪) · ۲ ماهه —» */
export const pricesTxt = (p) => [Number(p.cash) > 0 ? `💵 نقد ${moneyTxt(p.cash)}` : null, ...CREDIT_MONTHS.map((m) => (Number(p[`c${m}`]) > 0 ? `💳 ${faN(m)} ماهه ${moneyTxt(p[`c${m}`])}${p[`r${m}`] != null ? ` (${Number(p[`r${m}`]) >= 0 ? "+" : ""}${faN(p[`r${m}`])}٪)` : ""}` : null))].filter(Boolean).join(" · ");
const termsLine = (t) => TERM_FIELDS.filter((f) => T(t && t[f])).map((f) => `${TERM_FA[f].replace(" (روز)", "")}: ${faN(t[f])}${f === "valid_days" ? " روز" : ""}`).join(" · ");

/* ------------------------------------------------------------------ */
/* هویت تأمین‌کننده: لینک + رمز پیامک → نشست                              */
/* ------------------------------------------------------------------ */
/** هویتِ یک شماره؛ شمارهٔ «تأمین‌کنندهٔ فرضی»ِ قدیمی هویت ندارد — نشست و اتصالِ باتِ قبلی‌اش هم دیگر کار نمی‌کند */
export async function phoneIdentity(env, phoneId) {
  return env.DB.prepare(`SELECT p.id AS phone_id, p.supplier_id, p.phone, p.label, p.k, s.name
    FROM sp_phones p JOIN sp_suppliers s ON s.id=p.supplier_id WHERE p.id=? AND s.demo=0`).bind(phoneId).first();
}

export async function sessionOf(env, token) {
  if (!T(token)) return null;
  const s = await env.DB.prepare("SELECT phone_id FROM sp_sessions WHERE h=? AND revoked_at IS NULL AND expires_at>?").bind(await sha256hex(T(token)), now()).first();
  return s ? phoneIdentity(env, s.phone_id) : null;
}

export async function newSession(env, phoneId, via) {
  const tok = randHex(24);
  const t = now();
  await env.DB.prepare("INSERT INTO sp_sessions (h,phone_id,via,created_at,expires_at) VALUES (?,?,?,?,?)").bind(await sha256hex(tok), phoneId, via || "web", t, t + SESSION_TTL).run();
  return tok;
}

/** خروج: نشست باطل و همهٔ رمزهای پیامکِ این شماره هم باطل — ورودِ دوباره فقط با «ارسال رمز به پیامک» */
export async function logout(env, phoneId, token) {
  const stmts = [
    env.DB.prepare("UPDATE sp_phones SET pass_hash=NULL WHERE id=?").bind(phoneId),
    env.DB.prepare("DELETE FROM sp_passes WHERE phone_id=?").bind(phoneId),
  ];
  if (T(token)) stmts.push(env.DB.prepare("UPDATE sp_sessions SET revoked_at=? WHERE h=?").bind(now(), await sha256hex(T(token))));
  await env.DB.batch(stmts);
}

export async function endWebSession(env, token) {
  if (T(token)) await env.DB.prepare("UPDATE sp_sessions SET revoked_at=? WHERE h=?").bind(now(), await sha256hex(T(token))).run();
}

/** رمزهای زندهٔ یک شماره: هر پیامک رمز خودش را دارد و تا هفت روز (یا تا «خروج») معتبر است — پیامکِ
    تازه رمزِ پیامکِ قبلی را باطل نمی‌کند. pass_hash روی sp_phones شکلِ قبلی (یک رمز) است و تا انقضا پذیرفته می‌شود. */
async function liveHashes(env, p, t) {
  const rows = (await env.DB.prepare("SELECT hash FROM sp_passes WHERE phone_id=? AND created_at>? ORDER BY id DESC LIMIT 20").bind(p.id, t - PASS_TTL).all()).results || [];
  const out = rows.map((r) => r.hash);
  if (p.pass_hash && p.pass_at && t - p.pass_at < PASS_TTL) out.push(p.pass_hash);
  return out;
}

/** ورود با کلیدِ لینک و رمز. پنج اشتباهِ پشت‌سرهم → ۱۵ دقیقه قفل (رمز شش‌رقمی بی این سقف حدس‌زدنی است) */
export async function login(env, k, pass) {
  const p = await env.DB.prepare("SELECT p.*, s.demo FROM sp_phones p LEFT JOIN sp_suppliers s ON s.id=p.supplier_id WHERE p.k=?").bind(T(k)).first();
  if (!p) throw new HttpError("این لینک ورود معتبر نیست.", 404);
  if (p.demo) throw new HttpError(DEMO_GONE, 410);
  const t = now();
  if (p.lock_until && p.lock_until > t) throw new HttpError("چند بار پشت سر هم رمز اشتباه وارد شد؛ ۱۵ دقیقهٔ دیگر دوباره امتحان کنید یا «ارسال رمز به پیامک» را بزنید.", 429);
  const code = latin(T(pass));
  const hashes = await liveHashes(env, p, t);
  const live = hashes.length > 0;
  let ok = /^\d{4}$/.test(code) && !!env.SUPPLIER_PIN_SECRET && code === await fixedPin(env, p);
  if (live && /^\d{6}$/.test(code)) for (const h of hashes) if (await passOk(h, code)) { ok = true; break; }
  if (!ok) {
    const fails = (p.fails || 0) + 1, lock = fails >= MAX_FAILS;
    await env.DB.prepare("UPDATE sp_phones SET fails=?, lock_until=? WHERE id=?").bind(lock ? 0 : fails, lock ? t + LOCK_MS : null, p.id).run();
    if (lock) throw new HttpError("پنج بار رمز اشتباه وارد شد؛ ورود ۱۵ دقیقه بسته شد.", 429);
    if (!live && !env.SUPPLIER_PIN_SECRET) throw new HttpError("رمز فعالی برای این شماره نیست (یا منقضی شده است)؛ «ارسال رمز به پیامک» را بزنید.", 401);
    throw new HttpError("رمز درست نیست.", 401);
  }
  if (p.fails || p.lock_until) await env.DB.prepare("UPDATE sp_phones SET fails=0, lock_until=NULL WHERE id=?").bind(p.id).run();
  return phoneIdentity(env, p.id);
}

/** رمز تازه برای یک پیامک؛ خودِ رمز فقط برای متنِ پیامک برمی‌گردد و هیچ‌جا خام نمی‌ماند.
    رمزهای منقضیِ همین شماره همان‌جا پاک می‌شوند تا جدول بی‌دلیل بزرگ نشود. */
async function fixedPin(env, phone, issue = false) {
  const secret = env.SUPPLIER_PIN_SECRET;
  if (!secret || secret.length < 32) throw new HttpError("کلید رمز ثابت تأمین‌کننده تنظیم نشده است.", 503);
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", bytes.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  async function pin(nonce) {
    const digest = await crypto.subtle.sign("HMAC", key, bytes.encode(phone.k + ":" + nonce));
    return String(new DataView(digest).getUint32(0) % 10000).padStart(4, "0");
  }
  for (let attempt = 0; attempt < 16; attempt++) {
    const row = await env.DB.prepare("SELECT nonce FROM sp_fixed_pins WHERE link=?").bind(phone.k).first();
    if (row) return pin(row.nonce);
    if (!issue) return null;
    const nonce = randHex(16), code = await pin(nonce);
    const tag = hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes.encode(phone.phone + ":" + code))));
    const saved = await env.DB.prepare("INSERT INTO sp_fixed_pins(link,phone,nonce,pin_tag) VALUES(?,?,?,?) ON CONFLICT DO NOTHING").bind(phone.k,phone.phone,nonce,tag).run();
    if (saved.meta.changes) return code;
  }
  throw new HttpError("صدور رمز ممکن نشد. دوباره تلاش کنید.",503);
}

async function newPassword(env, phoneId) {
  if (env.SUPPLIER_PIN_SECRET) {
    const phone = await env.DB.prepare("SELECT phone,k FROM sp_phones WHERE id=?").bind(phoneId).first();
    return {pass: await fixedPin(env, phone, true), stmts: []};
  }
  const pass = rand6(), t = now();
  return { pass, stmts: [
    env.DB.prepare("INSERT INTO sp_passes (phone_id,hash,created_at) VALUES (?,?,?)").bind(phoneId, await passHash(pass), t),
    env.DB.prepare("DELETE FROM sp_passes WHERE phone_id=? AND created_at<?").bind(phoneId, t - PASS_TTL),
    /* pass_at فقط مالِ رمزِ شکلِ قبلی (sp_phones.pass_hash) است؛ دست نمی‌خورد تا عمرش دراز نشود */
    env.DB.prepare("UPDATE sp_phones SET fails=0, lock_until=NULL WHERE id=?").bind(phoneId),
  ] };
}

/** متن پیامک — همان که به‌جای پیامک (فعلاً خاموش) در گفت‌وگوی کارشناس نشان داده می‌شود */
function smsBody(env, { intro, k, bot, pass, threadId }) {
  return [T(intro), "", `🔗 پنل تأمین‌کننده: ${panelLink(env, k, threadId)}`, bot ? `📲 یا در تلگرام: ${supplierBotLink(bot, k, threadId)}` : null, `🔑 رمز ورود: ${pass}`]
    .filter((x) => x != null).join("\n");
}
const maskPass = (text, pass) => String(text).split(pass).join("••••••");
/**
 * «📨 فراخوانِ پیش‌فاکتورِ رسمی» (worker/final-call.js): متنِ پیامک با لینکِ پنل، بات و رمزِ تازهٔ ورود — همان قالبِ پیامکِ استعلام.
 * پیامک کالا و جزئیات را نمی‌گوید، فقط «شرکت … درخواست خرید دارد» (درخواست مالک، ۸ آبان ۱۴۰۵)؛ متنِ فراخوان در گفت‌وگوی پنل است.
 * stmts رمز را می‌نویسند (با همان batchِ ثبتِ پیامک)؛ masked همان متن بی رمز برای sp_sms؛ pattern الگوی invite (worker/sms-patterns.js).
 */
export async function smsWithLogin(env, phone, threadId) {
  const { pass, stmts } = await newPassword(env, phone.id);
  const bot = await spBotUser(env);
  const text = smsBody(env, { intro: buyIntro(env), k: phone.k, bot, pass, threadId });
  return { text, masked: maskPass(text, pass), stmts, panel: panelLink(env, phone.k, threadId), bot: supplierBotLink(bot, phone.k, threadId),
    pattern: { key: "invite", params: { k: phone.k, code: pass } } };
}

export async function reminderSms(env, th) {
  const phone = await env.DB.prepare("SELECT id,phone,label,k FROM sp_phones WHERE id=? AND supplier_id=?")
    .bind(th.phone_id, th.supplier_id).first();
  if (!phone) throw new HttpError("برای این استعلام شمارهٔ پیامک ثبت نشده است.", 422);
  const sms = await smsWithLogin(env, phone, th.id);
  const t = now();
  // The conditional write prevents concurrent clicks from sending duplicate messages.
  const row = await env.DB.prepare(`INSERT INTO sp_sms (phone_id,thread_id,expert_id,kind,body,at)
    SELECT ?,?,?,'rfq',?,? WHERE NOT EXISTS (SELECT 1 FROM sp_sms WHERE phone_id=? AND thread_id=? AND kind='rfq' AND at>?)`)
    .bind(phone.id, th.id, th.expert_id, sms.masked, t, phone.id, th.id, t - RESEND_GAP).run();
  if (!row.meta.changes) throw new HttpError("برای پیامک بعدی یک دقیقه صبر کنید.", 429);
  if (sms.stmts.length) await env.DB.batch(sms.stmts);
  return { smsId: row.meta.last_row_id, to: phone.phone, label: phone.label, ...sms };
}

/** «ارسال رمز به پیامک» از صفحهٔ ورود یا بات. پیامک شبیه‌سازی‌شده به کارشناسِ آخرین گفت‌وگوی همین تأمین‌کننده می‌رود */
export async function resendPassword(env, k) {
  const p = await env.DB.prepare("SELECT * FROM sp_phones WHERE k=?").bind(T(k)).first();
  if (!p) throw new HttpError("این لینک ورود معتبر نیست.", 404);
  const sup = await env.DB.prepare("SELECT name, demo FROM sp_suppliers WHERE id=?").bind(p.supplier_id).first();
  if (sup && sup.demo) throw new HttpError(DEMO_GONE, 410);
  const t = now();
  if (p.resend_at && t - p.resend_at < RESEND_GAP) throw new HttpError("یک دقیقه صبر کنید و دوباره بخواهید.", 429);
  const day = await env.DB.prepare("SELECT COUNT(*) AS n FROM sp_sms WHERE phone_id=? AND kind='pass' AND at>?").bind(p.id, t - 86400000).first();
  if (day && day.n >= RESEND_DAY) throw new HttpError("امروز چند بار رمز فرستاده شده است؛ فردا دوباره بخواهید یا با کارشناس خرید تماس بگیرید.", 429);
  const th = await env.DB.prepare(`SELECT t.id, a.expert_id, e.telegram_chat FROM sp_threads t JOIN assignments a ON a.id=t.assignment_id
    JOIN experts e ON e.id=a.expert_id WHERE t.supplier_id=? ORDER BY t.last_at DESC LIMIT 1`).bind(p.supplier_id).first();
  const { pass, stmts } = await newPassword(env, p.id);
  const bot = await spBotUser(env);
  const text = smsBody(env, { intro: `رمز ورود به پنل تأمین‌کنندگان شرکت ${COMPANY(env)}`, k: p.k, bot, pass, threadId: th?.id });
  const res = await env.DB.batch([
    ...stmts,
    env.DB.prepare("UPDATE sp_phones SET resend_at=? WHERE id=?").bind(t, p.id),
    env.DB.prepare("INSERT INTO sp_sms (phone_id,thread_id,expert_id,kind,body,at) VALUES (?,?,?,'pass',?,?)").bind(p.id, th ? th.id : null, th ? th.expert_id : null, maskPass(text, pass), t),
  ]);
  /* otp: خودِ رمز فقط برای الگوی رمزِ درگاه (sms.js) — هیچ‌جا ذخیره یا به پنل برگردانده نمی‌شود */
  return { to: p.phone, masked: maskPhone(p.phone), label: p.label, supplier: sup ? sup.name : "", text, otp: pass, expertChat: th ? th.telegram_chat : null,
    expertId: th ? th.expert_id : null, threadId: th ? th.id : null, panel: panelLink(env, p.k, th?.id), bot: supplierBotLink(bot, p.k, th?.id),
    smsId: res[res.length - 1].meta.last_row_id };
}

/* ------------------------------------------------------------------ */
/* ارسال استعلام (کارشناس)                                              */
/* ------------------------------------------------------------------ */

/** لایه‌های قفل‌شدهٔ یک قلم: ساختار تأییدشدهٔ کارشناس، وگرنه فهرست اقلام؛ بی‌ساختار → «مشخصات» همان سطر */
export async function lockedLayers(env, it) {
  const n = normOf(it);
  let head = n && n.head, layers = n && n.layers;
  if (!layers) {
    const db = await dbStruct(env, it).catch(() => null);
    if (db && db.struct) { head = head || db.struct.head; layers = db.struct.layers; }
  }
  return { head: head ? nrm(head) : null, layers: packLayers(layers, it.spec) };
}
/** لایه‌های خطِ تأمین‌کننده از ساختارِ قلم؛ قلمِ بی‌لایه با «مشخصات فنی»ِ خودش */
function packLayers(layers, spec) {
  const out = Object.entries(layers || {}).map(([k, v]) => ({ k: nrm(k), v: nrm(layerText(v)) })).filter((x) => x.k && x.v);
  if (!out.length && T(spec)) out.push({ k: "مشخصات فنی", v: nrm(spec).slice(0, 300) });
  return out;
}

/**
 * بستهٔ قفل‌شده (درخواست کاربر، مهر ۱۴۰۵): اولین ارسالِ هر قلم به یک تأمین‌کنندهٔ واقعی عنوان، نوع قلم، لایه‌های ویژگی،
 * مقدار و واحدش را قفل می‌کند. هر ارسالِ بعدی — به هر تأمین‌کننده، از پنل، بات یا کارشناس هوشمند — عینِ همان می‌رود و
 * ساختارِ قلم دیگر ویرایش نمی‌شود (api.js: /items/:id/norm و /edit). خطِ قدیمیِ «تأمین‌کنندهٔ فرضی» (demo=1) قفل نمی‌کند.
 * خروجی Map(item_id → {title, head, layers, qty, unit, at}) — عکسِ همان اولین خطِ تأمین‌کننده.
 */
export async function itemLocks(env, itemIds) {
  const ids = [...new Set((itemIds || []).map(int).filter(Boolean))];
  const out = new Map();
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    /* فقط خطِ همان درخواست: شناسهٔ قلمِ درخواستِ حذف‌شده دوباره استفاده می‌شود */
    const rows = (await env.DB.prepare(`SELECT l.item_id, l.title, l.head, l.layers_json, l.req_qty, l.req_unit, l.locks_json, l.created_at FROM sp_lines l
        JOIN sp_threads t ON t.id=l.thread_id JOIN sp_suppliers s ON s.id=t.supplier_id JOIN items i ON i.id=l.item_id AND (t.request_id IS NULL OR i.request_id=t.request_id)
        WHERE s.demo=0 AND l.item_id IN (${part.map(() => "?").join(",")}) ORDER BY l.id`).bind(...part).all()).results || [];
    for (const r of rows) {
      if (!out.has(r.item_id)) {
        out.set(r.item_id, { title: r.title, head: r.head, layers: parse(r.layers_json, []), qty: r.req_qty, unit: r.req_unit, at: r.created_at, locks: parse(r.locks_json, null) });
      }
    }
  }
  return out;
}

/**
 * قفل‌های قلم برای خطِ تأمین‌کننده (فاز ۴) — 🔒/🔓ِ نرمال‌سازی (items.norm_json.locks، فاز ۱) روی لایه‌های همین بسته؛ پیش‌فرض
 * همه 🔒 (تصمیم ۲). title: عنوان · qty: 🔒 یعنی کلِ مقدار، 🔓 یعنی کمتر هم می‌شود · layers: {نام لایه: 🔒؟}.
 */
export function lineLocks(it, layers) {
  const raw = (normOf(it) || {}).locks || {};
  const rl = raw.layers && typeof raw.layers === "object" ? raw.layers : {};
  const byKey = new Map(Object.entries(rl).map(([k, v]) => [nkey(k), v]));
  const out = { title: raw.title !== false, qty: raw.qty !== false, layers: {} };
  for (const x of layers || []) out.layers[x.k] = byKey.get(nkey(x.k)) !== false;
  return out;
}
/**
 * قفل‌های یک خطِ ذخیره‌شده. unit: واحد همان واحدِ درخواست است. خطِ پیش از فاز ۴ (بی locks_json): عنوان و لایه‌ها 🔒، مقدار
 * و واحد آزاد — همان رفتارِ پیشین (legacy).
 */
export function locksOfLine(l) {
  const lk = parse(l && l.locks_json, null);
  const layers = parse(l && l.layers_json, []);
  if (!lk || typeof lk !== "object") return { legacy: true, title: true, qty: false, unit: false, layers: Object.fromEntries(layers.map((x) => [x.k, true])) };
  const ly = {};
  for (const x of layers) ly[x.k] = !(lk.layers && lk.layers[x.k] === false);
  return { legacy: false, title: lk.title !== false, qty: lk.qty !== false, unit: !!T(l.req_unit), layers: ly };
}
/* راهنمای بالای فرم (طرح فاز ۴): «لایه‌های 🔒 ثابت‌اند؛ اگر توضیحی دارید زیر همان قلم بنویسید و ارسال کنید.» */
const LOCKED_LAYER = (k) => `«${k}» لایهٔ قفل‌شدهٔ کارشناس (🔒) است و تغییر نمی‌کند؛ اگر توضیحی دارید زیر همان قلم بنویسید.`;
export const LOCK_MSG = "این قلم برای تأمین‌کننده فرستاده شده و قفل است: عنوان، نوع قلم و لایه‌های ویژگی‌اش عوض نمی‌شود تا همهٔ تأمین‌کنندگان عینِ همان بسته را بگیرند. نرخ‌های تبدیل را هنوز می‌شود ذخیره کرد.";
/** ساختارِ تازه همان بستهٔ قفل‌شده است؟ — ذخیرهٔ قلمِ قفل فقط وقتی پذیرفته است که فقط نرخ‌ها عوض شده باشند */
export function sameAsLock(lock, head, layers, spec) {
  const key = (xs) => JSON.stringify((xs || []).map((x) => [x.k, x.v]).sort());
  return nrm(head || "") === nrm(lock.head || "") && key(packLayers(layers, spec)) === key(lock.layers);
}

async function findOrCreateSupplier(env, name, by) {
  const n = nrm(name).slice(0, 120);
  const have = await env.DB.prepare("SELECT * FROM sp_suppliers WHERE name_n=? AND demo=0 ORDER BY id LIMIT 1").bind(nkey(n)).first();
  if (have) return have;
  const r = await env.DB.prepare("INSERT INTO sp_suppliers (name,name_n,demo,created_by,created_at) VALUES (?,?,0,?,?)").bind(n, nkey(n), by || null, now()).run();
  return { id: r.meta.last_row_id, name: n, name_n: nkey(n), demo: 0 };
}

async function insertPhone(env, supplierId, phone, label, by) {
  const k = randHex(6);
  const r = await env.DB.prepare("INSERT INTO sp_phones (supplier_id,phone,label,k,created_by,created_at) VALUES (?,?,?,?,?,?)").bind(supplierId, phone, label || null, k, by || null, now()).run();
  return { id: r.meta.last_row_id, supplier_id: supplierId, phone, label: label || null, k };
}

/**
 * دفترچهٔ شماره‌ها (تب «کارشناس هوشمند»): شمارهٔ تازه برای یک تأمین‌کننده یا ویرایشِ برچسب و تیکِ «پنل» روی شمارهٔ
 * موجود. یک تأمین‌کننده چند شماره دارد و از آبان ۱۴۰۵ (خواستهٔ مالک) یک شماره هم می‌تواند برای چند تأمین‌کننده ثبت شود —
 * یکتایی فقط (تأمین‌کننده، شماره) است؛ ورودِ پنل با کلیدِ k همان ردیف است، پس دو ردیفِ یک شماره با هم قاطی نمی‌شوند.
 * panel: true/false — فقط انسان می‌زندش؛ کارشناس هوشمند فقط به شماره‌های تیک‌خورده پیامک می‌دهد.
 */
/**
 * یک بار روی دیتابیسِ موجود (آبان ۱۴۰۵): یکتاییِ ستونیِ phone در sp_phones برداشته می‌شود — جدول با همان ستون‌ها و شناسه‌ها از نو
 * ساخته می‌شود (SQLite یکتاییِ ستونی را با ALTER برنمی‌دارد) و نمایه‌هایش برمی‌گردند؛ یکتایی فقط (تأمین‌کننده، شماره).
 */
export async function migratePhonesMulti(env) {
  const t = await env.DB.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='sp_phones'").first();
  if (!t || !/phone\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i.test(t.sql)) return false;
  const idx = ((await env.DB.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name='sp_phones' AND sql IS NOT NULL").all()).results || []).map((r) => r.sql);
  const create = t.sql.replace(/phone\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i, "phone TEXT NOT NULL").replace(/CREATE TABLE\s+(IF NOT EXISTS\s+)?"?sp_phones"?/i, "CREATE TABLE sp_phones_x");
  await env.DB.batch([
    env.DB.prepare("DROP TABLE IF EXISTS sp_phones_x"),
    env.DB.prepare(create),
    env.DB.prepare("INSERT INTO sp_phones_x SELECT * FROM sp_phones"),
    env.DB.prepare("DROP TABLE sp_phones"),
    env.DB.prepare("ALTER TABLE sp_phones_x RENAME TO sp_phones"),
    ...idx.map((sql) => env.DB.prepare(sql.replace(/CREATE (UNIQUE )?INDEX\s+(?!IF NOT EXISTS)/i, (m0, u) => `CREATE ${u || ""}INDEX IF NOT EXISTS `))),
  ]);
  return true;
}

export async function savePhone(env, by, b) {
  let sup = int(b.supplier_id) ? await env.DB.prepare("SELECT * FROM sp_suppliers WHERE id=? AND demo=0").bind(int(b.supplier_id)).first() : null;
  if (!sup) {
    if (!nrm(b.supplier_name)) throw new HttpError("نام تأمین‌کننده لازم است.");
    sup = await findOrCreateSupplier(env, b.supplier_name, by);
  }
  const num = normPhone(b.phone);
  if (!num) throw new HttpError("شمارهٔ تلفن معتبر نیست (مثل 09121234567).");
  if (num === RESERVED_PHONE) throw new HttpError(RESERVED_MSG);
  const label = nrm(b.label).slice(0, 30);
  let ph = await env.DB.prepare("SELECT * FROM sp_phones WHERE phone=? AND supplier_id=?").bind(num, sup.id).first();
  if (!ph) {
    ph = await insertPhone(env, sup.id, num, label, by);
  } else if (label && label !== ph.label) {
    await env.DB.prepare("UPDATE sp_phones SET label=? WHERE id=?").bind(label, ph.id).run();
    ph.label = label;
  }
  if (b.panel !== undefined) await setPanel(env, ph.id, !!b.panel, by);
  if (b.holder !== undefined) await env.DB.prepare("INSERT INTO sp_contact_names(phone_id,holder) VALUES(?,?) ON CONFLICT(phone_id) DO UPDATE SET holder=excluded.holder").bind(ph.id,nrm(b.holder).slice(0,100)).run();
  const row = await env.DB.prepare("SELECT id, phone, label, panel, panel_at FROM sp_phones WHERE id=?").bind(ph.id).first();
  return { supplier: { id: sup.id, name: sup.name }, phone: { ...row, panel: !!row.panel } };
}
/** تیکِ «پنل» یک شماره — با این‌که چه کسی و کی */
export async function setPanel(env, phoneId, on, by) {
  await env.DB.prepare("UPDATE sp_phones SET panel=?, panel_by=?, panel_at=? WHERE id=?").bind(on ? 1 : 0, by || null, now(), int(phoneId)).run();
}

/** شماره‌های ثبت‌شدهٔ یک تأمین‌کننده (با نام) — برای انتخاب شماره هنگام ارسال */
export async function phonesOfName(env, name) {
  return (await env.DB.prepare(`SELECT p.id, p.phone, p.label, (SELECT holder FROM sp_contact_names WHERE phone_id=p.id) AS holder, p.panel, s.id AS supplier_id, s.name FROM sp_phones p JOIN sp_suppliers s ON s.id=p.supplier_id
    WHERE s.name_n=? AND s.demo=0 ORDER BY p.id`).bind(nkey(name)).all()).results || [];
}

export async function editContact(env, by, b) {
  const phone = normPhone(b.phone), holder = nrm(b.holder).slice(0,100), label = nrm(b.label).slice(0,30);
  if (!phone || phone === RESERVED_PHONE) throw new HttpError("شماره تلفن معتبر وارد کنید.",422);
  if (!int(b.id)) return savePhone(env,by,{ supplier_name:b.supplier_name,phone,holder,label });
  const contacts = await phonesOfName(env,b.supplier_name);
  const old = contacts.find(p=>p.id===int(b.id));
  if (!old) throw new HttpError("مخاطب پیدا نشد.",404);
  if (contacts.some(p=>p.id!==old.id && p.phone===phone)) throw new HttpError("این شماره در همین شرکت ثبت شده است.",409);
  const db=env.DB, id=old.id, statements=[];
  if (phone!==old.phone) {
    statements.push(db.prepare("UPDATE sp_phones SET phone=?,k=?,pass_hash=NULL,pass_at=NULL,fails=0,lock_until=NULL,resend_at=NULL WHERE id=?").bind(phone,randHex(6),id),
      db.prepare("DELETE FROM sp_passes WHERE phone_id=?").bind(id),
      db.prepare("UPDATE sp_sessions SET revoked_at=? WHERE phone_id=?").bind(now(),id),
      db.prepare("DELETE FROM sp_tg WHERE phone_id=? AND expert_id IS NULL").bind(id),
      db.prepare("UPDATE sp_tg SET phone_id=NULL,role='e',focus=NULL,flow_json=NULL,ids_json=NULL WHERE phone_id=?").bind(id));
  }
  statements.push(db.prepare("UPDATE sp_phones SET label=? WHERE id=?").bind(label,id),
    db.prepare("INSERT INTO sp_contact_names(phone_id,holder) VALUES(?,?) ON CONFLICT(phone_id) DO UPDATE SET holder=excluded.holder").bind(id,holder));
  await db.batch(statements);
}

/**
 * ارسال استعلام: گفت‌وگو (درخواست × تأمین‌کننده)، خطِ مشخصات برای هر قلمِ تازه، پیام کارشناس، رمز تازه
 * و متن پیامک. قلمی که قبلاً برای همین تأمین‌کننده رفته دوباره ساخته نمی‌شود؛ ولی پیامک (با رمز تازه)
 * باز هم می‌رود. فقط renew_ids پاسخ‌های نهایی انتخابی را با حفظ نسخهٔ قبلی از نو باز می‌کند.
 *
 * b: {assignment_id, item_ids, text} + {supplier_id|supplier_name, phone_id | phone+label}
 *    demo (درخواستِ صفحه یا باتِ قدیمی): «تأمین‌کنندهٔ فرضی» برداشته شده — ۴۱۰، هیچ چیز ساخته نمی‌شود.
 *    sms (اختیاری): اولِ پیامک وقتی باید کوتاه‌تر از text (اولین پیامِ گفت‌وگو) باشد.
 *    silent: گفت‌وگو از قبل هست و این فقط پیامکِ شمارهٔ دیگری از همان تأمین‌کننده است — پیامِ تازه‌ای در گفت‌وگو نمی‌نشیند.
 */
export async function spSend(env, ex, b) {
  if (b.demo) throw new HttpError(DEMO_GONE, 410);
  if (b.manual_sms && T(b.text).length > 3000) throw new HttpError("متن پیام حداکثر ۳۰۰۰ نویسه باشد.",422);
  const aid = int(b.assignment_id);
  const asg = aid ? await env.DB.prepare("SELECT a.id, a.request_id, a.expert_id, a.dispatched_at, a.closed_at, r.party FROM assignments a JOIN requests r ON r.id=a.request_id WHERE a.id=?").bind(aid).first() : null;
  if (!asg || asg.expert_id !== ex.id) throw new HttpError("این درخواست متعلق به شما نیست.", 403);
  const follow = b.follow_thread != null;
  const renewal = b.renew_ids != null;
  if (renewal && (!follow || !Array.isArray(b.renew_ids) || !b.renew_ids.length || b.renew_ids.length > 40))
    throw new HttpError("خطوط استعلام مجدد معتبر نیستند.", 422);
  if (follow) {
    const current = await threadFor(env, b.follow_thread, { expert: ex });
    if (current.assignment_id !== aid || current.request_id !== asg.request_id || asg.closed_at || !current.phone_id ||
        current.ai?.watch || current.ai?.ask || current.rev !== b.thread_rev)
      throw new HttpError("این گفت‌وگو تغییر کرده یا قابل ویرایش نیست. صفحه را تازه کنید.", 409);
    const call = await env.DB.prepare("SELECT state FROM final_calls WHERE assignment_id=? ORDER BY id DESC LIMIT 1").bind(aid).first();
    if (call && call.state !== "cancelled") throw new HttpError("این درخواست به فراخوان نهایی رسیده است.", 409);
    b = { ...b, supplier_id: current.supplier_id, phone_id: current.phone_id, label: "", silent: false, manual_sms: false, ai: false };
  }
  const want = [...new Set((Array.isArray(b.item_ids) ? b.item_ids : []).map(int).filter(Boolean))];
  if (want.length > 40) throw new HttpError("در هر ارسال حداکثر ۴۰ قلم انتخاب کنید.",422);
  if (!want.length) throw new HttpError("دست‌کم یک قلم را انتخاب کنید.");
  const its = ((await env.DB.prepare(`SELECT id, title, qty, unit, spec, code, norm_json, terms_json, state FROM items WHERE assignment_id=? AND id IN (${want.map(() => "?").join(",")}) ORDER BY line_no`)
    .bind(aid, ...want).all()).results || []).filter((i) => i.state === "open");
  if (its.length !== want.length) throw new HttpError("همهٔ اقلام انتخابی باید باز و متعلق به این ارجاع باشند.", 409);

  let sup = int(b.supplier_id) ? await env.DB.prepare("SELECT * FROM sp_suppliers WHERE id=?").bind(int(b.supplier_id)).first() : null;
  /* شناسهٔ ردیفِ قدیمیِ «تأمین‌کنندهٔ فرضی» (از صفحه‌ای که هنوز تازه نشده) هم همان ۴۱۰ است */
  if (sup && sup.demo) throw new HttpError(DEMO_GONE, 410);
  if (!sup) {
    if (!nrm(b.supplier_name)) throw new HttpError("نام تأمین‌کننده لازم است.");
    sup = await findOrCreateSupplier(env, b.supplier_name, ex.id);
  }
  const label = nrm(b.label).slice(0, 30);
  let ph;
  if (int(b.phone_id)) {
    ph = await env.DB.prepare("SELECT * FROM sp_phones WHERE id=? AND supplier_id=?").bind(int(b.phone_id), sup.id).first();
    if (!ph) throw new HttpError("این شماره مال این تأمین‌کننده نیست.", 409);
  } else {
    const num = normPhone(b.phone);
    if (!num) throw new HttpError("شمارهٔ تلفن معتبر نیست (مثل 09121234567).");
    if (num === RESERVED_PHONE) throw new HttpError(RESERVED_MSG);
    ph = await env.DB.prepare("SELECT * FROM sp_phones WHERE phone=? AND supplier_id=?").bind(num, sup.id).first();
    if (!ph) {
      ph = await insertPhone(env, sup.id, num, label, ex.id);
    }
  }
  if (label && label !== ph.label) { await env.DB.prepare("UPDATE sp_phones SET label=? WHERE id=?").bind(label, ph.id).run(); ph.label = label; }

  const t = now();
  let th = await env.DB.prepare("SELECT * FROM sp_threads WHERE assignment_id=? AND supplier_id=?").bind(aid, sup.id).first();
  if (!th) {
    const r = await env.DB.prepare("INSERT INTO sp_threads (assignment_id,request_id,supplier_id,phone_id,created_by,last_at,created_at) VALUES (?,?,?,?,?,?,?)")
      .bind(aid, asg.request_id, sup.id, ph.id, ex.id, t, t).run();
    th = { id: r.meta.last_row_id };
  }
  if (follow && th.id !== int(b.follow_thread)) throw new HttpError("گفت‌وگو تغییر کرده است.", 409);
  const oldRows = (await env.DB.prepare("SELECT * FROM sp_lines WHERE thread_id=?").bind(th.id).all()).results || [];
  const oldById = new Map(oldRows.map((x) => [modelKey(x.item_id, x.model_id), x]));
  const old = new Map([...oldById].map(([key, x]) => [key, x.no]));
  const renew = renewal ? oldRows.filter(l => b.renew_ids.includes(l.id) && l.state === "final" && l.bundle_id && want.includes(l.item_id)) : [];
  if (renewal && (renew.length !== b.renew_ids.length || want.some(id => !renew.some(l => l.item_id === id))))
    throw new HttpError("فقط پاسخ‌های نهایی همین گفت‌وگو را می‌توانید دوباره استعلام کنید.", 409);
  if (follow && !renewal && oldRows.some(l => want.includes(l.item_id)))
    throw new HttpError("این قلم قبلاً ارسال شده است.", 409);
  const targets = renewal ? renew.map(l => ({ item: its.find(i => i.id === l.item_id), model_id: l.model_id, model_no: l.model_no }))
    : await modelTargets(env, its);
  const fresh = targets.filter((x) => !old.has(modelKey(x.item.id, x.model_id)));
  const baseFresh = fresh.filter((x) => !x.model_id);
  const locks = await itemLocks(env, baseFresh.map((x) => x.item.id));
  const pack = await Promise.all(fresh.map(async (x) => {
    if (x.model_id) return { title: x.title, qty: x.qty, unit: x.unit, head: x.head, layers: x.layers, locks: x.locks };
    const i = x.item;
    const lock = locks.get(i.id);
    if (lock) return { ...lock, locks: lock.locks || lineLocks(i, lock.layers) };
    const p = { title: nrm(i.title), qty: i.qty, unit: T(i.unit) || null, ...(await lockedLayers(env, i)) };
    return { ...p, locks: lineLocks(i, p.layers) };
  }));
  const top = await env.DB.prepare("SELECT COALESCE(MAX(l.no),0) AS n FROM sp_lines l JOIN sp_threads t ON t.id=l.thread_id WHERE t.supplier_id=?").bind(sup.id).first();
  const nos = new Map([...old].map(([id, no]) => [id, no]));
  fresh.forEach((x, n) => nos.set(modelKey(x.item.id, x.model_id), (top ? top.n : 0) + n + 1));

  const stmts = fresh.map((x, n) => env.DB.prepare(
    "INSERT INTO sp_lines (thread_id,item_id,title,head,layers_json,locks_json,req_qty,req_unit,qty,unit,state,no,created_at,updated_at,model_id,model_no) VALUES (?,?,?,?,?,?,?,?,?,?,'new',?,?,?,?,?)",
  ).bind(th.id, x.item.id, pack[n].title, pack[n].head, JSON.stringify(pack[n].layers), JSON.stringify(pack[n].locks), pack[n].qty, pack[n].unit, pack[n].qty, pack[n].unit, nos.get(modelKey(x.item.id, x.model_id)), t, t, x.model_id, x.model_no));
  // آرشیو و جایگزینی در همان تراکنش دعوت. شناسهٔ جدید جلوی ویرایش از تب قدیمی
  // و انتقال پیوست قبلی را می‌گیرد. کد قلم و قفل‌های درخواست ثابت می‌مانند.
  for (const l of renew) {
    stmts.push(env.DB.prepare(`INSERT INTO sp_line_history(line_id,thread_id,bundle_id,row_json)
      VALUES (?,?,(SELECT bundle_id FROM sp_lines WHERE id=? AND thread_id=? AND state='final' AND updated_at=?),?)`)
      .bind(l.id, th.id, l.id, th.id, l.updated_at, JSON.stringify(l)));
    stmts.push(env.DB.prepare(`UPDATE sp_lines SET id=(SELECT MAX(id)+1 FROM sp_lines), state='new', qty=req_qty, unit=req_unit,
      extra_json=NULL, price=NULL, note=NULL, bundle_id=NULL, quote_id=NULL, s_json=NULL, prices_json=NULL,
      terms_json=NULL, unavailable=0, updated_at=? WHERE id=? AND thread_id=?`).bind(t, l.id, th.id));
  }
  if (follow) stmts.push(env.DB.prepare("DELETE FROM sp_draft_reads WHERE supplier_id=? AND request_key=?")
    .bind(sup.id, draftReadKey(th)));
  const { pass, stmts: passStmts } = await newPassword(env, ph.id);
  const silent = !!b.silent && oldRows.length > 0 && !fresh.length;
  stmts.push(...passStmts, silent ? env.DB.prepare("UPDATE sp_threads SET last_at=? WHERE id=?").bind(t, th.id)
    : env.DB.prepare("UPDATE sp_threads SET phone_id=?, last_at=?, link_opened_at=NULL, panel_seen_at=NULL, hidden_by=NULL, rev=rev+1 WHERE id=?").bind(ph.id, t, th.id));

  const text = T(b.text).slice(0, 3000);
  const evLines = (b.manual_sms ? targets : fresh.length ? fresh : targets).map((x) => {
    const key = modelKey(x.item.id, x.model_id), o = oldById.get(key), p = pack[fresh.indexOf(x)];
    const lim = limitsTxt(limitsOf(x.item)) || null;
    if (p) return { no: nos.get(key), model_id: x.model_id, model_no: x.model_no, title: p.title, head: p.head, qty: p.qty, unit: p.unit, layers: p.layers, extra: [], lim };
    return { no: nos.get(key), model_id: x.model_id, model_no: x.model_no, title: (o && o.title) || nrm(x.item.title), head: o && o.head, qty: o ? o.req_qty : x.item.qty, unit: o ? o.req_unit : T(x.item.unit) || null,
      layers: parse(o && o.layers_json, []), extra: [], lim };
  });
  const modelFresh = fresh.filter((x) => x.model_id);
  const freshHead = modelFresh.length
    ? `📦 این بسته ${faN(fresh.length)} خط و ${faN(modelFresh.length)} مدل از ${faN(new Set(modelFresh.map((x) => x.item.id)).size)} قلم دارد؛ برای هر مدل جداگانه «دارم/ندارم»، قیمت و شرایط بفرستید:`
    : `📦 استعلام ${faN(fresh.length)} قلم:`;
  const invitationHead = renewal ? "استعلام مجدد قیمت و پیش‌فاکتور:" : b.manual_sms ? `📦 استعلام ${faN(its.length)} قلم:` : fresh.length ? freshHead : "🔁 یادآوری استعلام:";
  const evBody = `${invitationHead}\n${evLines.map((l) => itemBlock(l, false)).join("\n")}`;
  const msgs = [];
  const mark = b.ai ? { ai: true } : null;
  if (!silent) {
    /* متنِ دعوتِ کارشناس هوشمند قالبِ ثابت است — امتیاز نمی‌خواهد (ai-rates.js: meta.tpl) */
    if (text) msgs.push(["e", "text", text, mark ? { ...mark, tpl: "invite" } : null]);
    msgs.push(["e", "event", evBody, { ev: renewal || fresh.length ? "rfq" : "remind", items: evLines.map((l) => itemSnap(l, false)), ...(mark || {}) }]);
  }
  const msgAt = stmts.length;
  for (const [who, kind, body, meta] of msgs) stmts.push(msgStmt(env, th.id, who, kind, body, meta, t));
  const bot = await spBotUser(env);
  /* پیامک کالا را نمی‌گوید، فقط «شرکت … درخواست خرید دارد» و لینک و رمز (درخواست مالک، ۸ آبان ۱۴۰۵)؛ متنِ کارشناس اولین پیامِ گفت‌وگوست */
  const smsTxt = smsBody(env, { intro: b.manual_sms ? text + (its.some(i=>limitsOf(i)?.offpf?.lock) ? "\nارسال پیش‌فاکتور برای اقلام مشخص‌شده الزامی است." : "") : buyIntro(env), k: ph.k, bot, pass, threadId: th.id });
  const smsAt = stmts.length;
  stmts.push(env.DB.prepare("INSERT INTO sp_sms (phone_id,thread_id,expert_id,kind,body,at) VALUES (?,?,?,'rfq',?,?)").bind(ph.id, th.id, ex.id, maskPass(smsTxt, pass), t));
  const res = await env.DB.batch(stmts);
  const out = msgs.map(([who, kind, body, meta], n) => msgObj(res[msgAt + n].meta.last_row_id, th.id, who, kind, body, meta, t));
  await markModelsSent(env, fresh.map((x) => x.model_id).filter(Boolean), t);
  return {
    ok: true, thread_id: th.id, request_id: asg.request_id, added: fresh.length, renewed: renew.length, skipped: targets.length - fresh.length - renew.length,
    lines: targets.map((x) => ({ item_id: x.item.id, model_id: x.model_id, model_no: x.model_no })),
    supplier: { id: sup.id, name: sup.name }, phone: { id: ph.id, phone: ph.phone, label: ph.label, k: ph.k },
    /* pattern رمز را دارد: فقط برای فرستادن (sp-sms.js)، هرگز در پاسخِ پنل */
    sms: { id: res[smsAt].meta.last_row_id, to: ph.phone, label: ph.label, text: smsTxt, pattern: b.manual_sms ? null : { key: "invite", params: { k: ph.k, code: pass } } },
    links: { panel: panelLink(env, ph.k, th.id), bot: supplierBotLink(bot, ph.k, th.id) }, msgs: out,
  };
}

/* ------------------------------------------------------------------ */
/* خواندن                                                                */
/* ------------------------------------------------------------------ */
const THREAD_SQL = `SELECT t.*, s.name AS supplier_name, p.phone, p.label AS phone_label, p.k AS phone_k,
    a.expert_id, r.party, e.name AS expert_name, e.label AS expert_label, e.telegram_chat AS expert_chat
  FROM sp_threads t JOIN sp_suppliers s ON s.id=t.supplier_id LEFT JOIN sp_phones p ON p.id=t.phone_id
  JOIN assignments a ON a.id=t.assignment_id JOIN requests r ON r.id=a.request_id JOIN experts e ON e.id=a.expert_id`;

/** یک گفت‌وگو بی سنجش دسترسی — فقط برای پخش پیام به هر دو طرف (sp-push.js) */
export const threadRow = (env, id) => env.DB.prepare(`${THREAD_SQL} WHERE t.id=?`).bind(id).first();

/**
 * یک گفت‌وگو با سنجش دسترسی. کارشناسِ «فعلیِ» ارجاع صاحب آن است — اگر درخواست به کارشناس دیگری
 * برود، گفت‌وگو هم با آن می‌رود (درس F-05). تأمین‌کننده فقط گفت‌وگوهای خودش را می‌بیند. گفت‌وگوی قدیمیِ «تأمین‌کنندهٔ فرضی»
 * (demo=1) برای هیچ‌کس نیست — مثلِ فهرست‌ها.
 */
export async function threadFor(env, id, who, opts = {}) {
  const th = int(id) ? await env.DB.prepare(`${THREAD_SQL} WHERE t.id=? AND s.demo=0`).bind(int(id)).first() : null;
  if (!th) throw new HttpError("این گفت‌وگو پیدا نشد.", 404);
  if (who.expert && th.expert_id !== who.expert.id) throw new HttpError("این گفت‌وگو متعلق به شما نیست.", 403);
  if (who.supplier && th.supplier_id !== who.supplier.supplier_id) throw new HttpError("این استعلام متعلق به شما نیست.", 403);
  /* گفت‌وگوی کارشناس هوشمند برای کارشناسِ «هوشمند» بسته است، مگر «پرسش از کارشناس» (ai-lock.js). خودِ کارشناس هوشمند
     (who.ai) از این‌جا رد می‌شود — تصمیم‌هایش با همین توابع است */
  if (who.expert && !who.ai) {
    const L = await aiThread(env, th.id, th.expert_id);
    /* «فقط دیدن» (مهر ۱۴۰۵): خواندنِ گفت‌وگو، تازه‌ها و صدا آزاد است؛ نوشتن و تصمیم همچنان بسته */
    if (L.locked && !opts.read) throw new HttpError(AI_THREAD_MSG, 423, { ai_locked: true });
    th.ai = L;
  }
  return th;
}

/** خوانده‌شده تا آخرین پیام — فقط اگر چیز تازه‌ای هست (هر بار خواندن نباید یک نوشتن در D1 باشد) */
export async function markSeen(env, thId, side) {
  const col = side === "e" ? "e_seen" : "s_seen";
  await env.DB.prepare(`UPDATE sp_threads SET ${col}=(SELECT COALESCE(MAX(id),0) FROM sp_msgs WHERE thread_id=?1)
    WHERE id=?1 AND ${col}<(SELECT COALESCE(MAX(id),0) FROM sp_msgs WHERE thread_id=?1)`).bind(thId).run();
}

export function threadOut(th, side) {
  return {
    id: th.id, request_id: th.request_id, supplier: th.supplier_name, expert: th.expert_label || th.expert_name,
    phone: side === "e" ? th.phone : maskPhone(th.phone), phone_label: th.phone_label, rev: th.rev, last_at: th.last_at, terms: termsOf(th),
    /* turns و cap (ai-lock.js:aiThread): «دورِ n از ۵» و نوارِ «✋ سقفِ ۵ دور پر شد»ِ صفحهٔ مکاتبات — پیش از این به صفحه نمی‌رسیدند */
    ...(side === "e" ? { assignment_id: th.assignment_id, party: th.party,
      ai: th.ai && th.ai.ai ? { locked: !!th.ai.locked, human: !!th.ai.human, ask: th.ai.ask ? { q: T(th.ai.ask.q), at: th.ai.ask.at || 0 } : null, watch: !!th.ai.watch,
        turns: th.ai.turns ? { used: th.ai.turns.used, max: th.ai.turns.max } : null, cap: th.ai.cap ? { max: th.ai.cap.max, at: th.ai.cap.at || null } : null } : null } : {}),
  };
}
/** پیام‌هایی که این طرف از صفحه‌اش پاک کرده: تا همین شناسه (در دیتابیس می‌مانند و طرف دیگر هنوز می‌بیند) */
export const clearedUpTo = (th, side) => Number((side === "e" ? th.e_clear : th.s_clear) || 0);
/**
 * خط برای صفحه‌ها. layers: لایه‌های بسته، هر کدام با lock (🔒؟) و s (مقدارِ تأمین‌کننده روی 🔓، اگر عوضش کرده)؛ s_title:
 * عنوانِ پیشنهادیِ او وقتی عنوان 🔓 است؛ locks: {title, qty, unit, legacy} — qty 🔒 یعنی کلِ مقدار، unit یعنی واحدِ درخواست ثابت است.
 */
import { OFFER_LABELS } from "./terms-locks.js";
const offerOf = l => parse(l.offer_json, {}) || {};
function saveOffer(l,b){
  const o={...offerOf(l)};
  for(const k of ["brand","grade","model_name","answer","credit_months","ship","place","deal"]){
    if(!(k in b))continue;
    const value=nrm(b[k]).slice(0,k==="answer"?300:100);
    if(!value){delete o[k];continue;}
    if(k==="credit_months"){
      const months=Number(latin(value));
      if(!Number.isInteger(months)||months<1||months>120)throw new HttpError("مدت اعتبار را از ۱ تا ۱۲۰ ماه وارد کنید.",422,{field:k});
      o[k]=months;
    }else o[k]=value;
  }
  return o;
}
function offerMissing(l,tm,L){
  const o=offerOf(l), missing=[];
  for(const k of L?.required||[]){
    if(!T(k==="note"?l.note:tm[k]||o[k]))missing.push(OFFER_LABELS[k]);
  }
  if(L?.question&&!T(o.answer))missing.push(L.question);
  if(tm.pay==="اعتباری"&&!payModes(L)&&!(o.credit_months>0))missing.push("مدت اعتبار (ماه)");
  if(T(l.req_unit)&&nkey(l.unit)!==nkey(l.req_unit))missing.push("قیمت به ازای هر "+l.req_unit);
  return missing;
}
export function lineOut(l) {
  const qty = l.qty == null ? null : Number(l.qty), price = l.unavailable || l.price == null ? null : Number(l.price);
  const lk = locksOfLine(l), s = sOf(l), ch = s.layers || {};
  return {
    id: l.id, no: l.no || null, item_id: l.item_id, model_id: l.model_id || 0, model_no: l.model_no || 0, title: l.title, s_title: T(s.title) || null, head: l.head,
    layers: parse(l.layers_json, []).map((x) => ({ ...x, lock: lk.layers[x.k] !== false, ...(T(ch[x.k]) && T(ch[x.k]) !== x.v ? { s: T(ch[x.k]) } : {}) })),
    extra: parse(l.extra_json, []), locks: { title: lk.title, qty: lk.qty, unit: lk.unit, legacy: lk.legacy },
    req_qty: l.req_qty, req_unit: l.req_unit, qty, unit: l.unit, price, total: qty != null && price != null ? qty * price : null,
    offer: offerOf(l), note: l.note, state: l.state, state_fa: LINE_FA[l.state] || l.state, bundle_id: l.bundle_id, quote_id: l.quote_id, missing: lineMissing(l), prices: l.unavailable ? null : pricesOf(l),
    terms: parse(l.terms_json, null), unavailable: !!l.unavailable,
  };
}
/** بسته برای نمایش؛ کارشناس جدول تطابق، پذیرش‌هایش و این‌که تأیید نهایی ممکن است یا چه مانعی مانده را هم می‌بیند */
/**
 * opt.pfRead === false (فاز ۴): «آماده برای تأیید نهایی» از خودِ خط‌ها و شرایطِ بسته (supplierRes)، نه از جدول تطابق —
 * opt.lines خط‌های همان گفت‌وگو. own: پیش‌فاکتورِ خودِ تأمین‌کننده (پیوست)؛ gen: پیش‌فاکتورِ سامانه دیدنی است.
 */
export function bundleOut(b, side, opt = {}) {
  const ai0 = side === "e" ? parse(b.ai_json, null) : null;
  const ai = aiUsable(ai0) ? ai0 : null;
  const accept = side === "e" ? parse(b.accept_json, {}) : null;
  const ids = parse(b.line_ids, []);
  const terms = termsOf(b), snapshots = parse(b.line_terms_json, {});
  const lines = ids.map((id) => opt.lines?.find((l) => l.id === id)).filter(Boolean);
  const totals = proformaData({ lines: lines.map((l) => ({
    qty: l.qty, price: l.price, unavailable: l.unavailable, vat: (snapshots[l.id] || lineTermsOf(l, terms)).vat,
  })) });
  const declined = lines.length > 0 && lines.every((l) => l.unavailable);
  const match = (declined || opt.pfRead === false) && side === "e" && opt.lines
    ? supplierRes(lines, terms, snapshots)
    : ai ? resolve(ai, accept) : null;
  return {
    id: b.id, line_ids: ids, state: b.state, state_fa: BUNDLE_FA[b.state] || b.state, comment: b.comment, terms, line_terms: snapshots,
    totals: { sum: totals.sum, vat: totals.vat, grand: totals.grand },
    pf: b.pf_key ? { name: b.pf_name, mime: b.pf_mime, size: b.pf_size, at: b.pf_at } : null, gen: !declined, declined,
    ...(side === "e" ? { ai, accept, ready: !!(match && match.ready), problems: match ? match.problems : [], gaps: match ? match.gaps : [] } : {}),
    created_at: b.created_at, decided_at: b.decided_at,
  };
}
export const lineMissing = (l) => l.unavailable ? [] : [Number(l.qty) > 0 ? null : "مقدار", T(l.unit) ? null : "واحد", Number(l.price) > 0 ? null : "قیمت واحد"].filter(Boolean);
/** قیمت‌های نقدی و اعتباریِ یک خط ({cash, c1, c2, r1, r2}) یا null */
export const pricesOf = (l) => { const p = parse(l && l.prices_json, null); return p && typeof p === "object" && Object.keys(p).length ? p : null; };
/** قیمت‌های مؤثر: prices_json، وگرنه (خطِ پیش از «قیمتِ نقدی و اعتباری» یا کلاینتِ قدیمی که فقط price می‌فرستد) همان یک قیمت در ردیفِ اولِ حالت */
export const pricesEff = (l, pm) => pricesOf(l) || (pm && Number(l && l.price) > 0 ? { [priceRows(pm)[0]]: Number(l.price) } : null);
/** شرایط تسویهٔ قلمِ چندقیمتی از خودِ قیمت‌هاست: «نقدی» اگر نقد خواسته شده و قیمتش آمده، وگرنه «اعتباری» — تأمین‌کننده واردش نمی‌کند
    (آبان ۱۴۰۵: پیش‌تر قیمتِ نقدِ قلمی که فقط «اعتباری» بود، تسویه را «نقدی» می‌کرد و ارسال با قفل گیر می‌کرد) */
const withPay = (t, pm, l) => (pm ? { ...t, pay: pm.cash && Number((pricesEff(l, pm) || {}).cash) > 0 ? "نقدی" : "اعتباری" } : t);
/** قفلِ اقلام برای شرایطِ گفت‌وگو: تسویهٔ اقلامِ چندقیمتی از قیمت‌های خودشان است، پس قفلِ «تسویه» فقط از اقلامِ تک‌قیمتی می‌آید */
function lockForTerms(lines, lim) {
  const r = lockOfLines(lines, lim);
  if (!lines.some((l) => payModes(lim.get(l.item_id)))) return r;
  const single = lines.filter((l) => !payModes(lim.get(l.item_id)));
  const sp = single.length ? lockOfLines(single, lim) : { lock: {}, conflict: [] };
  const lock = { ...r.lock };
  if (sp.lock.pay) lock.pay = sp.lock.pay; else delete lock.pay;
  return { lock, conflict: r.conflict.filter((f) => f !== "pay" || sp.conflict.includes("pay")) };
}

/** حالتِ مکاتباتِ گفت‌وگوی کارشناس هوشمند برای صفحه: مهلتِ کارشناس، و «⏸ بی‌مهلت» با علتش (تنظیمِ خودش یا «حالت کار»ِ نوع قلم) */
async function watchMode(env, th) {
  const s = await supOfThread(env, th.id).catch(() => null);
  if (!s || !s.on) return { minutes: (await getSup(env, th.expert_id)).minutes, mode: "timer", hold: false };
  return { minutes: s.minutes, mode: s.mode, hold: s.hold, floor: s.floor ? { head: s.floor.head, workflow: s.floor.workflow, mode: s.floor.mode } : null };
}

export const draftReadKey = (th) => th.request_id ? "request:" + th.request_id : "assignment:" + th.assignment_id;

export async function draftReadUsed(env, th) {
  return !!(await env.DB.prepare("SELECT used_at FROM sp_draft_reads WHERE supplier_id=? AND request_key=?")
    .bind(th.supplier_id, draftReadKey(th)).first());
}

/** همهٔ یک گفت‌وگو: خط‌ها، بسته‌ها، پیوست‌ها و ۲۰۰ پیام آخر (بعد از «پاک کردن» همین طرف) — و خوانده‌شدن */
export async function threadFull(env, th, side, { markRead = true } = {}) {
  const [lines, bundles, msgs, files, history, specs] = await Promise.all([
    env.DB.prepare("SELECT * FROM sp_lines WHERE thread_id=? ORDER BY id").bind(th.id).all(),
    env.DB.prepare("SELECT * FROM sp_bundles WHERE thread_id=? ORDER BY id").bind(th.id).all(),
    env.DB.prepare(`SELECT * FROM (SELECT * FROM sp_msgs WHERE thread_id=? AND id>?${side === "s" ? " AND kind!='note'" : ""} ORDER BY id DESC LIMIT 200) ORDER BY id`).bind(th.id, clearedUpTo(th, side)).all(),
    env.DB.prepare("SELECT id, line_id, label, note, filename, mime, size, at FROM sp_files WHERE thread_id=? ORDER BY id").bind(th.id).all(),
    env.DB.prepare("SELECT row_json FROM sp_line_history WHERE thread_id=?").bind(th.id).all(),
    env.DB.prepare("SELECT id, spec, note FROM items WHERE assignment_id=? AND request_id=?").bind(th.assignment_id, th.request_id).all(),
  ]);
  if (markRead) await markSeen(env, th.id, side);
  const pfRead = await pfReadOn(env);
  /* فاز ۴ب گام ۳: شرایطِ 🔒/🔓ِ هر قلم و قیدِ مشترکِ اقلامِ قابلِ ویرایش (فرمِ شرایط فقط همین‌ها را می‌پذیرد)؛ revise: پیشنهادِ
     تأییدنهایی‌شده در کارِ زندهٔ کارشناس هوشمند اصلاح‌پذیر است */
  const ls = lines.results || [];
  const archived = (history.results || []).map(r => JSON.parse(r.row_json));
  const allLines = [...ls, ...archived];
  const requested = new Map((specs.results || []).map(i => [i.id, i]));
  const lim = await limitsOfLines(env, ls);
  return {
    thread: threadOut(th, side),
    ...(side === "s" ? { draft_read_used: await draftReadUsed(env, th) } : {}),
    archived: archived.map(lineOut),
    lines: ls.map((l) => ({ ...lineOut(l), spec: requested.get(l.item_id)?.spec || null, request_note: requested.get(l.item_id)?.note || null, terms_lock: lockOfLines([l], lim), limits: lim.get(l.item_id) || null, limits_txt: limitsTxt(lim.get(l.item_id)) || null })),
    terms_lock: lockOfLines(ls.filter((l) => LINE_EDITABLE.includes(l.state)), lim),
    revise: side === "s" && ls.some((l) => l.state === "final") ? await revisable(env, th.id) : false,
    bundles: (bundles.results || []).map((b) => bundleOut(b, side, { pfRead, lines: allLines })),
    msgs: (msgs.results || []).map((m) => msgFor(msgOut(m), side)),
    files: files.results || [],
    labels: FILE_LABELS,
    /* pf_read: «خوانش هوشمند پیش‌فاکتور» روشن است (مسیرِ پیشین) یا خاموش — پیش‌فاکتورِ تولیدی و تأیید نهاییِ مستقیم (فاز ۴) */
    pf_read: pfRead,
    /* «⏱ با مهلت» — پیشنهادهای کارشناس هوشمند (معطل با due_at و تصمیم‌های آخر)، بسته‌هایی که تصمیمشان با خودِ کارشناس است، مهلتِ
       کارشناس و ساعتِ سرور (شمارشِ معکوسِ صفحه با همین، نه ساعتِ دستگاه) */
    ...(side === "e" && th.ai && th.ai.watch ? { watch: { ...(await propsOf(env, th.id)), manual: [...(await manualBundles(env, th.id))],
      ...(await watchMode(env, th)), now: Date.now() } } : {}),
    /* ⭐ امتیازِ کارشناس به پیام‌ها و کلِ مکاتبهٔ کارشناس هوشمند (worker/ai-rates.js) */
    ...(side === "e" && th.ai && th.ai.ai ? { rates: await threadRates(env, th.id) } : {}),
    /* «جعبه‌های نقد» (worker/critique.js، کلیدِ boxes): برای ستارهٔ کم و ردِ پیشنهاد */
    ...(side === "e" && th.ai && th.ai.ai && (await boxesOn(env)) ? { critique: BOXES.map(({ code, fa, stage, desc }) => ({ code, fa, stage, desc })) } : {}),
  };
}

/** نظرسنجیِ سبک صفحه‌ها: پیام‌های بعد از `since` و شمارهٔ نسخهٔ گفت‌وگو (اگر عوض شده، صفحه کل را دوباره می‌خواند) */
export async function poll(env, th, side, since) {
  const from = Math.max(0, int(since) || 0, clearedUpTo(th, side));
  const rows = (await env.DB.prepare(`SELECT * FROM sp_msgs WHERE thread_id=? AND id>?${side === "s" ? " AND kind!='note'" : ""} ORDER BY id LIMIT 100`).bind(th.id, from).all()).results || [];
  if (rows.some((m) => m.who !== side)) await markSeen(env, th.id, side);
  /* «👁 با تأیید» (گام ۴): نشانِ پیشنهادهای معطل — اگر عوض شد، صفحه گفت‌وگو را دوباره می‌خواند */
  const pr = side === "e" && th.ai && th.ai.watch
    ? await env.DB.prepare("SELECT COALESCE(MAX(id),0) AS m, COUNT(*) AS n FROM ai_props WHERE thread_id=? AND state='pending'").bind(th.id).first().catch(() => null) : null;
  return { msgs: rows.map((m) => msgFor(msgOut(m), side)), rev: th.rev, ...(pr ? { prop: `${pr.m}:${pr.n}` } : {}) };
}

/**
 * «پاک کردن گفت‌وگو»: پیام‌های تا این لحظه از صفحهٔ همین طرف می‌روند، در دیتابیس می‌مانند و طرف دیگر هنوز
 * می‌بیندشان. پیامِ تازه بعد از این دوباره دیده می‌شود. یک نوشتن، بی پیامِ تازه.
 */
export async function clearMsgs(env, th, side) {
  const col = side === "e" ? "e_clear" : "s_clear";
  await env.DB.prepare(`UPDATE sp_threads SET ${col}=(SELECT COALESCE(MAX(id),0) FROM sp_msgs WHERE thread_id=?1), rev=rev+1 WHERE id=?1`).bind(th.id).run();
  const r = await env.DB.prepare(`SELECT ${col} AS c FROM sp_threads WHERE id=?`).bind(th.id).first();
  return { ok: true, cleared: r ? r.c || 0 : 0 };
}

/** گفت‌وگوهای یک تأمین‌کننده (همهٔ شماره‌هایش یک شرکت‌اند و همه را می‌بینند) */
export async function supplierThreads(env, sup) {
  return ((await env.DB.prepare(`SELECT t.id, t.request_id, t.last_at, t.rev, e.label AS expert_label, e.name AS expert_name,
      (SELECT COUNT(*) FROM sp_msgs m WHERE m.thread_id=t.id AND m.who='e' AND m.kind!='note' AND m.id>t.s_seen) AS unread,
      (SELECT COUNT(*) FROM sp_lines l WHERE l.thread_id=t.id) AS lines,
      (SELECT COUNT(*) FROM sp_lines l WHERE l.thread_id=t.id AND l.state IN ('new','draft','returned','ready')) AS todo,
      (SELECT COUNT(*) FROM sp_bundles b WHERE b.thread_id=t.id AND b.state='approved') AS need_pf
    FROM sp_threads t JOIN assignments a ON a.id=t.assignment_id JOIN experts e ON e.id=a.expert_id
    WHERE t.supplier_id=? ORDER BY t.last_at DESC LIMIT 50`).bind(sup.supplier_id).all()).results || [])
    .map((r) => ({ id: r.id, request_id: r.request_id, expert: r.expert_label || r.expert_name, unread: r.unread, lines: r.lines, todo: r.todo, need_pf: r.need_pf, last_at: r.last_at }));
}

/**
 * میزِ مکاتبات کارشناس: درخواست‌های باز (و هر درخواستی که گفت‌وگو دارد)، و زیر هر کدام تأمین‌کنندگانش
 * با شمار پیام‌های نخوانده و بسته‌های منتظر تصمیم. گفت‌وگوی قدیمیِ «تأمین‌کنندهٔ فرضی» (demo=1) نه در فهرست است، نه در شمارها.
 */
// حذف از فهرست شخصی تا پیام بعدی. سوابق، اقلام و دید سایر نقش‌ها حفظ می‌شوند.
const VISIBLE_THREAD = "(t.hidden_by IS NULL OR t.hidden_by<>a.expert_id OR EXISTS (SELECT 1 FROM sp_msgs newmsg WHERE newmsg.thread_id=t.id AND newmsg.id>t.hidden_msg))";

export async function hideThread(env, th, expertId) {
  await env.DB.prepare(`UPDATE sp_threads SET hidden_by=?,hidden_msg=(SELECT COALESCE(MAX(id),0) FROM sp_msgs WHERE thread_id=?)
    WHERE id=? AND EXISTS (SELECT 1 FROM assignments WHERE id=sp_threads.assignment_id AND expert_id=?)`)
    .bind(expertId,th.id,th.id,expertId).run();
  return {ok:true};
}
export async function expertThreads(env, ex) {
  /* گفت‌وگوهای کارشناس هوشمند: «locked» (بسته)، «ask» (پرسش از کارشناس — باز تا پاسخ) یا «open» (کارشناس «دستی» است) */
  const [th, asg, air, mode] = await Promise.all([
    env.DB.prepare(`SELECT t.id, t.assignment_id, t.request_id, t.supplier_id, s.name AS supplier, p.phone, p.label AS phone_label, t.last_at, r.party, t.link_opened_at, t.panel_seen_at,
        (SELECT COUNT(*) FROM sp_msgs m WHERE m.thread_id=t.id AND m.who='s' AND m.id>t.e_seen) AS unread,
        (SELECT COUNT(*) FROM sp_bundles b WHERE b.thread_id=t.id AND b.state IN ('pending','proforma')) AS waiting,
        (SELECT COUNT(*) FROM sp_lines l WHERE l.thread_id=t.id) AS lines,
        (SELECT m.who||'|'||m.kind||'|'||substr(replace(replace(m.body,char(10),' '),char(13),' '),1,120) FROM sp_msgs m WHERE m.thread_id=t.id ORDER BY m.id DESC LIMIT 1) AS last_msg
      FROM sp_threads t JOIN assignments a ON a.id=t.assignment_id AND (t.request_id IS NULL OR a.request_id=t.request_id) JOIN requests r ON r.id=a.request_id
      JOIN sp_suppliers s ON s.id=t.supplier_id AND s.demo=0 LEFT JOIN sp_phones p ON p.id=t.phone_id
      WHERE a.expert_id=? AND ${VISIBLE_THREAD} ORDER BY t.last_at DESC LIMIT 300`).bind(ex.id).all(),
    env.DB.prepare(`SELECT a.id, a.request_id, r.party, a.dispatched_at,
        (SELECT COUNT(*) FROM items i WHERE i.assignment_id=a.id AND i.state='open') AS open_items
      FROM assignments a JOIN requests r ON r.id=a.request_id
      WHERE a.expert_id=? AND a.dispatched_at IS NOT NULL AND a.closed_at IS NULL ORDER BY a.dispatched_at DESC LIMIT 80`).bind(ex.id).all(),
    env.DB.prepare(`SELECT x.thread_id, x.state, x.ask_json, r.expert_id AS run_expert, r.review_json, ${AI_SUP_SQL("x.thread_id")} AS sup,
        (SELECT COUNT(*) FROM ai_props q WHERE q.thread_id=x.thread_id AND q.state='pending') AS props
      FROM ai_threads x JOIN ai_runs r ON r.id=x.run_id JOIN sp_threads t ON t.id=x.thread_id
      JOIN assignments a ON a.id=t.assignment_id WHERE a.expert_id=?`).bind(ex.id).all().catch(() => ({ results: [] })),
    env.DB.prepare("SELECT mode FROM ai_agents WHERE expert_id=?").bind(ex.id).first().catch(() => null),
  ]);
  const aiOn = !!(mode && mode.mode === "on");
  const aiBy = new Map((air.results || []).map((x) => [x.thread_id, x]));
  const aiOf = (id) => {
    const x = aiBy.get(id);
    if (!x) return { ai: null, ask: null };
    if (!aiOn || x.run_expert !== ex.id || aiRejected(x.review_json)) return { ai: "open", ask: null };
    if (x.state === "ask") return { ai: "ask", ask: (parse(x.ask_json, {}) || {}).q || "", props: x.sup ? x.props || 0 : 0 };
    if (x.state === "human") return { ai: "human", ask: null };
    /* «⏱ با مهلت» — باز و فقط‌خواندنی، با شمارِ پیشنهادهای منتظرِ کارشناس */
    return x.sup ? { ai: "watch", ask: null, props: x.props || 0 } : { ai: "locked", ask: null };
  };
  const byA = new Map();
  for (const a of asg.results || []) byA.set(a.id, { assignment_id: a.id, request_id: a.request_id, party: a.party, open_items: a.open_items, threads: [], unread: 0, waiting: 0, last_at: 0 });
  for (const t of th.results || []) {
    if (!byA.has(t.assignment_id)) byA.set(t.assignment_id, { assignment_id: t.assignment_id, request_id: t.request_id, party: t.party, open_items: 0, threads: [], unread: 0, waiting: 0, last_at: 0 });
    const g = byA.get(t.assignment_id);
    const A = aiOf(t.id);
    /* گفت‌وگوی بسته: نخوانده و منتظرِ تصمیمش به حسابِ کارشناس نمی‌آید */
    const shut = A.ai === "locked";
    g.threads.push({ id: t.id, link_opened_at: t.link_opened_at, panel_seen_at: t.panel_seen_at, supplier_id: t.supplier_id, supplier: t.supplier, phone: t.phone, phone_label: t.phone_label, unread: shut ? 0 : t.unread,
      waiting: shut ? 0 : t.waiting, lines: t.lines, last_at: t.last_at, ai: A.ai, ask: A.ask, props: A.props || 0,
      /* پیش‌نمایشِ آخرین پیام برای فهرستِ تلگرام‌مانندِ مکاتبات («که|نوع|متن»)؛ گفت‌وگوی بسته پیش‌نمایش ندارد */
      last_msg: t.last_msg || null });
    if (!shut) { g.unread += t.unread; g.waiting += t.waiting; }
    if (A.ai === "ask") g.asks = (g.asks || 0) + 1;
    if (A.props) g.props = (g.props || 0) + A.props;
    g.last_at = Math.max(g.last_at, t.last_at);
  }
  const requests = [...byA.values()].sort((a, b) => (b.asks || 0) - (a.asks || 0) || (b.props || 0) - (a.props || 0) || (b.threads.length ? 1 : 0) - (a.threads.length ? 1 : 0) || b.last_at - a.last_at);
  return { requests, unread: requests.reduce((s, g) => s + g.unread, 0), waiting: requests.reduce((s, g) => s + g.waiting, 0), asks: requests.reduce((s, g) => s + (g.asks || 0), 0),
    props: requests.reduce((s, g) => s + (g.props || 0), 0), ai: aiOn };
}

/**
 * اعلانِ گوشهٔ پنل کارشناس (مهر ۱۴۰۵): پیام‌های تازهٔ تأمین‌کنندگان بعد از `since` که کارشناس هنوز ندیده (و از
 * صفحه‌اش پاک نکرده)، حداکثر شش تای آخر. `last` بالاترین شناسهٔ پیام در کل سامانه است — صفحه با آن شروع می‌کند تا
 * فقط پیام‌هایی که بعد از باز شدنش می‌رسند اعلان شوند. بی `since` فقط `last` و شمارِ نخوانده‌ها (برای یک اعلانِ خلاصه).
 * ai: {mode, rev} — «🤖 هوشمند / ✋ دستی»ِ کارشناس و نسخهٔ تکلیفِ درخواست‌هایش (ai-lock.js:aiRevStmt)؛ پنل با تغییرش همان لحظه تازه می‌شود
 * (shared.js: TP.inbox، onAi). یک خواندن با کلیدِ اصلی.
 * پیامِ گفت‌وگوی قدیمیِ «تأمین‌کنندهٔ فرضی» (demo=1) نه اعلان می‌شود و نه شمرده.
 */
export async function expertInbox(env, ex, since) {
  const s = Math.max(0, int(since) || 0);
  const [top, unread, rows, asks, ag] = await Promise.all([
    env.DB.prepare("SELECT COALESCE(MAX(id),0) AS id FROM sp_msgs").first(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM sp_msgs m JOIN sp_threads t ON t.id=m.thread_id JOIN assignments a ON a.id=t.assignment_id
        JOIN sp_suppliers sup ON sup.id=t.supplier_id AND sup.demo=0
      WHERE a.expert_id=? AND ${VISIBLE_THREAD} AND m.who='s' AND m.id>t.e_seen AND m.id>COALESCE(t.e_clear,0) AND ${AI_SHUT_SQL}`).bind(ex.id).first(),
    s ? env.DB.prepare(`SELECT m.id, m.thread_id, m.kind, m.body, m.at, t.assignment_id, t.request_id, sup.name AS supplier
        FROM sp_msgs m JOIN sp_threads t ON t.id=m.thread_id JOIN assignments a ON a.id=t.assignment_id JOIN sp_suppliers sup ON sup.id=t.supplier_id AND sup.demo=0
        WHERE a.expert_id=? AND ${VISIBLE_THREAD} AND m.who='s' AND m.id>? AND m.id>t.e_seen AND m.id>COALESCE(t.e_clear,0) AND ${AI_SHUT_SQL} ORDER BY m.id DESC LIMIT 6`).bind(ex.id, s).all() : null,
    /* «پرسش از کارشناس»های بی‌پاسخ — نشانِ 🚨 کنارِ «مکاتبات» و اعلانِ گوشهٔ پنل */
    env.DB.prepare(`SELECT x.thread_id, x.ask_json, t.assignment_id, t.request_id, sup.name AS supplier FROM ai_threads x JOIN sp_threads t ON t.id=x.thread_id
        JOIN assignments a ON a.id=t.assignment_id JOIN sp_suppliers sup ON sup.id=t.supplier_id AND sup.demo=0 WHERE a.expert_id=? AND ${VISIBLE_THREAD} AND ${AI_ASK_SQL} ORDER BY x.updated_at DESC LIMIT 20`)
      .bind(ex.id).all().catch(() => ({ results: [] })),
    env.DB.prepare("SELECT mode, rev FROM ai_agents WHERE expert_id=?").bind(ex.id).first().catch(() => null),
  ]);
  const msgs = ((rows && rows.results) || []).reverse().map((m) => ({
    id: m.id, thread_id: m.thread_id, assignment_id: m.assignment_id, request_id: m.request_id, supplier: m.supplier,
    kind: m.kind, body: m.kind === "voice" ? `🎤 ${T(m.body) || "پیام صوتی"}`.slice(0, 300) : T(m.body).slice(0, 300), at: m.at,
  }));
  const askList = (asks.results || []).map((x) => { const k = parse(x.ask_json, {}) || {}; return { thread_id: x.thread_id, assignment_id: x.assignment_id, request_id: x.request_id, supplier: x.supplier, q: k.q || "", at: k.at || 0 }; });
  return { last: Math.max(top ? top.id : 0, ...msgs.map((m) => m.id)), unread: unread ? unread.n : 0, msgs, asks: askList.length, ask_list: askList,
    ai: { mode: ag && ag.mode === "on" ? "on" : "off", rev: (ag && Number(ag.rev)) || 0 } };
}
/* گفت‌وگوی بستهٔ کارشناس هوشمند (ai-lock.js) برای کارشناس اعلان و شمرده نمی‌شود — t: sp_threads، a: assignments */
/* «⏱ با مهلت»: گفت‌وگوی کارشناس هوشمند باز است و اعلان و شمرده می‌شود */
const AI_SHUT_SQL = `NOT EXISTS (SELECT 1 FROM ai_threads x JOIN ai_runs r ON r.id=x.run_id JOIN ai_agents g ON g.expert_id=r.expert_id AND g.mode='on'
  WHERE x.thread_id=t.id AND r.expert_id=a.expert_id AND x.state<>'ask' AND NOT ${AI_REJECTED_SQL("r")} AND NOT ${AI_SUP_SQL("x.thread_id")})`;

/** اقلام باز یک ارجاعِ همین کارشناس — برای پنجرهٔ «ارسال استعلام» صفحهٔ مکاتبات */
export async function sendableItems(env, ex, aid) {
  const a = await env.DB.prepare("SELECT id, expert_id FROM assignments WHERE id=?").bind(int(aid)).first();
  if (!a || a.expert_id !== ex.id) throw new HttpError("این درخواست متعلق به شما نیست.", 403);
  const its = (await env.DB.prepare("SELECT id, line_no, title, qty, unit FROM items WHERE assignment_id=? AND state='open' ORDER BY line_no").bind(a.id).all()).results || [];
  /* locked: قبلاً برای تأمین‌کنندهٔ دیگری رفته و عینِ همان بسته می‌رود */
  const locks = await itemLocks(env, its.map((i) => i.id));
  return its.map((i) => ({ ...i, locked: locks.has(i.id) }));
}

/* ------------------------------------------------------------------ */
/* گفت‌وگو                                                               */
/* ------------------------------------------------------------------ */
/** meta: علامتِ پیام (مثلاً {ai: true} برای کارشناس هوشمند)؛ kind "note": یادداشتِ درونیِ سمت کارشناس — تأمین‌کننده نمی‌بیند */
export async function postMsg(env, th, side, text, meta = null, kind = "text") {
  const body = T(text);
  if (!body) throw new HttpError("پیام خالی است.");
  if (body.length > 3000) throw new HttpError("پیام خیلی بلند است (حداکثر ۳۰۰۰ نویسه).");
  const k = kind === "note" && side === "e" ? "note" : "text";
  watchMsg(th, side, meta);
  const t = now();
  const [r] = await env.DB.batch([msgStmt(env, th.id, side, k, body, meta, t), touchStmt(env, th.id, t, false)]);
  /* پاسخِ کارشناسِ انسانی به «پرسش از کارشناس»: گفت‌وگو دوباره دستِ کارشناس هوشمند می‌رود (ai-lock.js) */
  if (side === "e" && k === "text" && !(meta && meta.ai)) await askAnswered(env, th.id, r.meta.last_row_id).catch((e) => console.error("ask answered", e && e.message));
  return { ok: true, msgs: [msgObj(r.meta.last_row_id, th.id, side, k, body, meta, t)] };
}

/**
 * پیامِ صوتیِ تأمین‌کننده (پنل وب یا بات): صدا در انبار و متنِ پیاده‌شده‌اش (ElevenLabs، worker/stt.js) در body —
 * کارشناس و کارشناس هوشمند همین متن را می‌خوانند؛ اگر پیاده نشد body خالی و stt.error. tg: file_id تلگرامِ بات مکاتبات
 * (برای فرستادنِ همان صدا به کارشناس در تلگرام).
 */
export async function postVoice(env, th, side, v) {
  watchMsg(th, side, null);
  const t = now();
  const body = T(v.text).slice(0, 4000);
  const meta = {
    ...(v.tg ? { via: "telegram" } : {}),
    voice: { key: v.key, mime: v.mime || null, size: v.size || null, dur: v.dur || null, ...(v.tg ? { tg: v.tg } : {}) },
    stt: v.error ? { ok: false, error: T(v.error).slice(0, 200) } : { ok: true, lang: v.lang || null },
  };
  const [r] = await env.DB.batch([msgStmt(env, th.id, side, "voice", body, meta, t), touchStmt(env, th.id, t, false)]);
  if (side === "e") await askAnswered(env, th.id, r.meta.last_row_id).catch((e) => console.error("ask answered", e && e.message));
  return { ok: true, msgs: [msgObj(r.meta.last_row_id, th.id, side, "voice", body, meta, t)] };
}
/** صدای یک پیامِ صوتی با سنجشِ دسترسی به گفت‌وگو */
export async function voiceOf(env, who, msgId) {
  const m = int(msgId) ? await env.DB.prepare("SELECT * FROM sp_msgs WHERE id=?").bind(int(msgId)).first() : null;
  if (!m || m.kind !== "voice") throw new HttpError("این پیام صوتی پیدا نشد.", 404);
  await threadFor(env, m.thread_id, who, { read: true });
  const v = (parse(m.meta_json, {}) || {}).voice || {};
  if (!v.key) throw new HttpError("صدای این پیام در انبار نیست.", 404);
  return v;
}

/* ------------------------------------------------------------------ */
/* مشخصات (تأمین‌کننده)                                                  */
/* ------------------------------------------------------------------ */
async function ownLine(env, sup, lineId) {
  const l = int(lineId) ? await env.DB.prepare("SELECT l.*, t.supplier_id FROM sp_lines l JOIN sp_threads t ON t.id=l.thread_id WHERE l.id=?").bind(int(lineId)).first() : null;
  if (!l || l.supplier_id !== sup.supplier_id) throw new HttpError("این قلم پیدا نشد.", 404);
  return l;
}
const notEditable = (l) => new HttpError(`این قلم «${LINE_FA[l.state] || l.state}» است و فعلاً قابل ویرایش نیست.`, 409);

export async function lineAvailability(env, sup, lineId, available) {
  const l = await ownLine(env, sup, lineId);
  if (!LINE_EDITABLE.includes(l.state)) throw notEditable(l);
  const t = Math.max(now(), l.updated_at + 1);
  if (![true, false, null].includes(available)) throw new HttpError("وضعیت تأمین نامعتبر است.", 422);
  const state = available === null ? "new" : available ? "draft" : "ready";
  const [result] = await env.DB.batch([
    env.DB.prepare("UPDATE sp_lines SET state=?,unavailable=?,updated_at=? WHERE id=? AND state=? AND updated_at=?").bind(state, available === false ? 1 : 0, t, l.id, l.state, l.updated_at),
    touchStmt(env, l.thread_id, t),
  ]);
  if (!result.meta.changes) throw new HttpError("وضعیت قلم تغییر کرده است. دوباره بررسی کنید.", 409);
  return { ok: true, state, unavailable: available === false };
}

export async function createSupplierModel(env, sup, lineId, body) {
  const source = await ownLine(env, sup, lineId);
  if (!LINE_EDITABLE.includes(source.state)) throw notEditable(source);
  const parent = source.model_id ? await modelById(env, source.model_id) : null;
  const layers = (parent ? parent.layers : parse(source.layers_json, [])).map((x) => ({ ...x }));
  const locks = parent ? parent.locks : locksOfLine(source);
  const changes = body && body.layers && typeof body.layers === "object" ? body.layers : {};
  for (const l of layers) {
    if (!(l.k in changes)) continue;
    const value = nrm(changes[l.k]).slice(0, 300);
    const locked = parent ? locks.layers[l.k] !== false : locks.layers[l.k] !== false;
    if (locked && value && value !== l.v) throw new HttpError(LOCKED_LAYER(l.k), 422);
    if (!locked) l.v = value || l.v;
  }
  if (layers.some((l) => !T(l.v))) throw new HttpError("مقدار لایه‌های مدل نمی‌تواند خالی باشد.", 422);
  const head = nrm(parent ? parent.head : source.head) || "مشخصات فنی";
  const offer=saveOffer({}, {brand:body?.brand,model_name:body?.model_name,grade:body?.grade});
  const variant=[offer.brand,offer.model_name,offer.grade].map(nkey);
  const key = supplierSpecKey(head, layers, source.thread_id)+(variant.some(Boolean)?"|"+JSON.stringify(variant):"");
  const item = await env.DB.prepare("SELECT request_id FROM items WHERE id=?").bind(source.item_id).first();
  if (!item) throw new HttpError("قلمِ مبنای مدل دیگر وجود ندارد.", 409);
  const t = now();
  const top = await env.DB.prepare("SELECT COALESCE(MAX(model_no),0) AS n FROM item_models WHERE item_id=?").bind(source.item_id).first();
  let modelId;
  try {
    const r = await env.DB.prepare("INSERT INTO item_models (item_id,request_id,model_no,head,layers_json,locks_json,spec_key,origin,supplier_id,thread_id,state,created_by,created_at,sent_at) VALUES (?,?,?,?,?,?,?,'supplier',?,?,'draft',?,?,?)")
      .bind(source.item_id, item.request_id, (top?.n || 0) + 1, head, JSON.stringify(layers), JSON.stringify(parent ? parent.locks : locks), key, sup.supplier_id, source.thread_id, `supplier:${sup.supplier_id}`, t, t).run();
    modelId = r.meta.last_row_id;
  } catch (e) {
    if (/unique/i.test(String(e && e.message))) throw new HttpError("مدلی با دقیقاً همین نوع و لایه‌ها در این گفت‌وگو وجود دارد.", 409);
    throw e;
  }
  const modelNo = (top?.n || 0) + 1;
  const no = await env.DB.prepare("SELECT COALESCE(MAX(no),0) AS n FROM sp_lines WHERE thread_id=?").bind(source.thread_id).first();
  const lineColumns = ["thread_id", "item_id", "title", "head", "layers_json", "extra_json", "req_qty", "req_unit", "qty", "unit", "price", "note", "state", "no", "created_at", "updated_at", "locks_json", "s_json", "prices_json", "model_id", "model_no", "terms_json", "unavailable"];
  const lineValues = [source.thread_id, source.item_id, source.title, head, JSON.stringify(layers), source.extra_json, source.req_qty, source.req_unit, source.qty, source.req_unit, null, null, "draft", (no?.n || 0) + 1, t, t, JSON.stringify(parent ? parent.locks : locks), null, null, modelId, modelNo, null, 0];
  lineColumns.push("offer_json");lineValues.push(JSON.stringify(offer));
  const line = await env.DB.prepare(`INSERT INTO sp_lines (${lineColumns.join(",")}) VALUES (${lineValues.map(() => "?").join(",")})`).bind(...lineValues).run();
  return { ok: true, line: lineOut(await env.DB.prepare("SELECT * FROM sp_lines WHERE id=?").bind(line.meta.last_row_id).first()), model: await modelById(env, modelId) };
}

/**
 * لایه‌های افزودهٔ تأمین‌کننده: {k نام، v مقدار، t نوع، u واحد} — فاز ۴: نوعِ «کمّی» (t: "num") عدد است و واحد دارد، «کیفی» متن.
 * نامِ لایه‌های همین بسته پذیرفته نیست: 🔒ها عوض نمی‌شوند و 🔓ها سرِ جای خودشان (lineSave، layers) عوض می‌شوند.
 */
function cleanExtra(list, layers, lk) {
  const pk = new Map((layers || []).map((x) => [nkey(x.k), x.k]));
  const out = [], seen = new Set();
  for (const x of Array.isArray(list) ? list : []) {
    const k = nrm(x && x.k).slice(0, 40);
    let v = nrm(x && x.v).slice(0, 160);
    if (!k || !v) continue;
    if (pk.has(nkey(k))) {
      const name = pk.get(nkey(k));
      if (!lk || lk.layers[name] !== false) throw new HttpError(LOCKED_LAYER(k), 422);
      throw new HttpError(`«${k}» از لایه‌های همین قلم است و 🔓 است؛ مقدارش را سرِ جای خودش عوض کنید، نه به‌شکل لایهٔ تازه.`, 422);
    }
    const num = x.t === "num";
    if (num) {
      const n = toNum(v);
      if (n == null || Number.isNaN(n)) throw new HttpError(`لایهٔ «${k}» کمّی است و مقدارش باید عدد باشد.`, 422);
      v = String(n);
    }
    if (seen.has(nkey(k))) continue;
    seen.add(nkey(k));
    const u = num ? nrm(x.u).slice(0, 20) : "";
    out.push({ k, v, ...(num ? { t: "num" } : {}), ...(u ? { u } : {}) });
  }
  if (out.length > 20) throw new HttpError("حداکثر ۲۰ لایهٔ افزوده.");
  return out;
}

/* مقدار با سه رقمِ اعشار مقایسه می‌شود (۱۰۰ و ۱۰۰٫۰۰۰۱ یکی‌اند) */
const sameQty = (a, b) => Math.abs(Number(a) - Number(b)) <= 0.0005 * Math.max(1, Math.abs(Number(b)));

/**
 * ذخیرهٔ مقدار، واحد، قیمت واحد، توضیح، لایه‌های افزوده و (فاز ۴) عنوان و لایه‌های 🔓 — قیمت کل همیشه حاصل‌ضرب است و ذخیره
 * نمی‌شود. قفل‌ها (locksOfLine): مقدارِ 🔒 همان مقدارِ درخواست است و مقدارِ 🔓 بیشتر از صفر و حداکثر همان؛ واحد همان واحدِ
 * درخواست؛ عنوان و لایهٔ 🔒 عوض نمی‌شوند. b.layers: {نام لایه: مقدار} — خالی یا همان مقدارِ درخواست یعنی برگشت به درخواست.
 */
export async function lineSave(env, sup, lineId, b) {
  const l = await ownLine(env, sup, lineId);
  if (!LINE_EDITABLE.includes(l.state)) throw notEditable(l);
  const lk = locksOfLine(l);
  const req = Number(l.req_qty) > 0 ? Number(l.req_qty) : null;
  const reqTxt = () => `${qtyTxt(req)}${T(l.req_unit) ? ` ${T(l.req_unit)}` : ""}`;
  const sets = [], args = [];
  for (const f of ["qty", "price"]) {
    if (!(f in b)) continue;
    const n = toNum(b[f]);
    if (Number.isNaN(n)) throw new HttpError(f === "qty" ? "مقدار باید عدد باشد." : "قیمت واحد باید عدد باشد (ریال).");
    if (f === "qty" && n != null && !lk.legacy && req != null) {
      if (lk.qty && !sameQty(n, req)) throw new HttpError(`مقدارِ این قلم 🔒 است: همان ${reqTxt()}ِ درخواست. اگر کمتر دارید، زیر همین قلم بنویسید.`, 422, { field: "qty" });
      if (!lk.qty && (n <= 0 || (n > req && !sameQty(n, req)))) throw new HttpError(`مقدار باید بیشتر از صفر و حداکثر ${reqTxt()} (مقدارِ درخواست) باشد.`, 422, { field: "qty" });
    }
    sets.push(`${f}=?`); args.push(n);
  }
  if ("unit" in b) {
    const u = nrm(b.unit).slice(0, 30) || null;
    if (lk.unit && u && nkey(u) !== nkey(l.req_unit)) throw new HttpError(`واحدِ این قلم «${T(l.req_unit)}» است و عوض نمی‌شود؛ قیمت واحد را به همین واحد بنویسید.`, 422, { field: "unit" });
    sets.push("unit=?"); args.push(lk.unit ? T(l.req_unit) : u);
  }
  if ("note" in b) {
    const s = T(b.note);
    if (s.length > 1000) throw new HttpError("توضیح خیلی بلند است (حداکثر ۱۰۰۰ نویسه).");
    sets.push("note=?"); args.push(s || null);
  }
  let s = null;
  if ("title" in b) {
    const tt = nrm(b.title).slice(0, 200);
    if (lk.title) {
      if (tt && tt !== l.title) throw new HttpError("عنوانِ این قلم 🔒 است و عوض نمی‌شود؛ اگر نامِ دیگری دارد، زیر همین قلم بنویسید.", 422, { field: "title" });
    } else {
      s = { ...sOf(l) };
      if (tt && tt !== l.title) s.title = tt; else delete s.title;
    }
  }
  if (b.layers && typeof b.layers === "object") {
    const pack = parse(l.layers_json, []);
    s = s || { ...sOf(l) };
    const ch = { ...(s.layers || {}) };
    for (const [k0, v0] of Object.entries(b.layers)) {
      const x = pack.find((y) => nkey(y.k) === nkey(k0));
      if (!x) throw new HttpError(`«${nrm(k0)}» از لایه‌های این قلم نیست؛ لایهٔ تازه را با «➕ لایهٔ تازه» بیفزایید.`, 422);
      const v = nrm(v0).slice(0, 160);
      if (lk.layers[x.k] !== false) { if (v && v !== x.v) throw new HttpError(LOCKED_LAYER(x.k), 422); continue; }
      if (v && v !== x.v) ch[x.k] = v; else delete ch[x.k];
    }
    if (Object.keys(ch).length) s.layers = ch; else delete s.layers;
  }
  if (s) { sets.push("s_json=?"); args.push(Object.keys(s).length ? JSON.stringify(s) : null); }
  if ("extra" in b) { sets.push("extra_json=?"); args.push(JSON.stringify(cleanExtra(b.extra, parse(l.layers_json, []), lk))); }
  /* «قیمتِ نقدی و اعتباری» (مهر ۱۴۰۵): هر ردیف قیمت یا درصدِ تعدیل نسبت به نقد — اگر فقط درصد آمد (بات: «۳٪»)، قیمت از نقد ساخته
     می‌شود؛ درصدها همیشه از قیمت‌ها حساب و نگه داشته می‌شوند. price همان قیمتِ اصلی است (نقد، وگرنه کوتاه‌ترین اعتباری) */
  if (b.prices && typeof b.prices === "object") {
    const P = { ...(pricesOf(l) || {}) };
    for (const k of ["cash", "c1", "c2"]) {
      if (!(k in b.prices)) continue;
      const n = toNum(b.prices[k]);
      if (Number.isNaN(n) || (n != null && n <= 0)) throw new HttpError(`${PRICE_FA[k]} باید عددِ مثبت باشد (ریال، بدون ارزش افزوده).`, 422, { field: k });
      P[k] = n;
    }
    for (const m of CREDIT_MONTHS) {
      const rk = `r${m}`, ck = `c${m}`;
      if (!(rk in b.prices) || ck in b.prices) continue;
      const r = toNum(b.prices[rk]);
      if (r == null) { P[ck] = null; continue; }
      if (Number.isNaN(r) || r < -50 || r > 300) throw new HttpError("درصدِ تعدیل باید عددی بین ۵۰- و ۳۰۰ باشد.", 422, { field: rk });
      if (!(Number(P.cash) > 0)) throw new HttpError("برای حسابِ قیمت از درصدِ تعدیل، اول قیمتِ نقدی را بنویسید؛ یا خودِ قیمتِ اعتباری را بنویسید.", 422, { field: rk });
      P[ck] = Math.round(Number(P.cash) * (1 + r / 100));
    }
    for (const m of CREDIT_MONTHS) P[`r${m}`] = Number(P.cash) > 0 && Number(P[`c${m}`]) > 0 ? Math.round((Number(P[`c${m}`]) / Number(P.cash) - 1) * 1000) / 10 : null;
    /* ردیفی که این قلم نخواسته (مثلاً قیمتِ نقد برای قلمِ «فقط اعتباری») نگه داشته نمی‌شود — همان که ارسال را گیر می‌انداخت */
    const pmL = payModes((await limitsOfLines(env, [l])).get(l.item_id));
    if (pmL) for (const k of ["cash", "c1", "c2"]) if (!priceRows(pmL).includes(k)) delete P[k];
    for (const m of CREDIT_MONTHS) if (pmL && !priceRows(pmL).includes(`c${m}`)) delete P[`r${m}`];
    const clean = Object.fromEntries(Object.entries(P).filter(([, v]) => v != null && !Number.isNaN(Number(v))));
    sets.push("prices_json=?"); args.push(["cash", "c1", "c2"].some((k) => clean[k]) ? JSON.stringify(clean) : null);
    if (!("price" in b)) { sets.push("price=?"); args.push(clean.cash ?? clean.c1 ?? clean.c2 ?? null); }
  }
  const offer=saveOffer(l,b);
  if(JSON.stringify(offer)!==JSON.stringify(offerOf(l))){sets.push("offer_json=?");args.push(JSON.stringify(offer));}
  if (b.terms && typeof b.terms === "object") {
    const th = l.terms_json ? null : await env.DB.prepare("SELECT terms_json FROM sp_threads WHERE id=?").bind(l.thread_id).first();
    const terms = cleanTerms(lineTermsOf(l, termsOf(th)), b.terms);
    sets.push("terms_json=?"); args.push(JSON.stringify(terms));
  }
  if (!sets.length) return { ok: true };
  if (b.reviewed_at != null && (l.unavailable || l.updated_at !== b.reviewed_at)) throw new HttpError("قلم تغییر کرده است. پیش‌فاکتور را دوباره بخوانید.", 409);
  if (!l.unavailable && ["new", "ready"].includes(l.state)) sets.push("state='draft'");
  const t = Math.max(now(), l.updated_at + 1);
  sets.push("updated_at=?"); args.push(t);
  const [result] = await env.DB.batch([env.DB.prepare(`UPDATE sp_lines SET ${sets.join(",")} WHERE id=? AND updated_at=? AND state=?`).bind(...args, l.id, l.updated_at, l.state), touchStmt(env, l.thread_id, t)]);
  if (!result.meta.changes) throw new HttpError("قلم تغییر کرده است. دوباره بررسی کنید.", 409);
  return { ok: true, line: lineOut(await env.DB.prepare("SELECT * FROM sp_lines WHERE id=?").bind(l.id).first()) };
}

/**
 * شرایطِ فاکتورِ اعلامی (کادر دومِ کارت‌ها) برای همهٔ اقلامِ این گفت‌وگو. فقط فیلدهایی که آمده‌اند؛ خالی یعنی پاک.
 * زمان تحویل همان قاعدهٔ تب استعلامات را دارد: تاریخ شمسی یا شمار روز.
 */
function cleanTerms(current, b) {
  const t = { ...(current || {}) };
  for (const f of TERM_FIELDS) {
    if (!(f in (b || {}))) continue;
    const v = TERM_ENUMS[f] ? nrm(b[f]) : nrm(latin(b[f]));
    if (!v) { delete t[f]; continue; }
    if (f === "dtime") {
      if (!validDtime(v)) throw new HttpError("زمان تحویل باید تاریخ شمسی (مثل ۱۴۰۵/۰۸/۰۱) یا شمار روز (مثل ۱۰ یا ۱۰ روز کاری) باشد.", 422, { field: f });
      const d = normalizeDtime(v);
      if (/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(d)) {
        if (!jValid(d)) throw new HttpError("این تاریخ در تقویم نیست.", 422, { field: f });
        t[f] = jNorm(d);
      } else t[f] = d;
    } else if (f === "valid_days") {
      const n = toNum(v);
      if (n == null || Number.isNaN(n) || Math.round(n) < 1) throw new HttpError("اعتبار پیش‌فاکتور باید شمار روز باشد (دست‌کم ۱).", 422, { field: f });
      t[f] = Math.round(n);
    } else {
      if (!TERM_ENUMS[f].includes(v)) throw new HttpError(`«${TERM_FA[f]}» یکی از این‌ها باشد: ${TERM_ENUMS[f].join("، ")}`, 422, { field: f });
      t[f] = v;
    }
  }
  return t;
}

export async function termsSave(env, sup, thId, b) {
  const th = await threadFor(env, thId, { supplier: sup });
  const t = cleanTerms(termsOf(th), b);
  /* فاز ۴ب گام ۳: قفلِ شرایطِ شرکت — فیلدهایی که همین حالا آمده‌اند، با قیدِ مشترکِ اقلامِ قابلِ ویرایشِ همین گفت‌وگو. فیلدی که
     اقلامش با هم نمی‌خوانند این‌جا آزاد است و هنگامِ «ارسال» برای همان اقلامِ ارسالی سنجیده می‌شود */
  const ls = ((await env.DB.prepare("SELECT item_id, state FROM sp_lines WHERE thread_id=?").bind(th.id).all()).results || []).filter((l) => LINE_EDITABLE.includes(l.state));
  if (ls.length) {
    /* گفت‌وگوی دارای قلمِ چندقیمتی: «تسویه» این‌جا آزاد است و هنگامِ «ارسال» با اقلامِ تک‌قیمتیِ همان بسته سنجیده می‌شود */
    const lim1 = await limitsOfLines(env, ls);
    let { lock, conflict } = lockOfLines(ls, lim1);
    if (!conflict.includes("pay")) lock = lockForTerms(ls, lim1).lock;
    const sent = Object.fromEntries(TERM_FIELDS.filter((f) => f in (b || {}) && t[f] != null).map((f) => [f, t[f]]));
    const v = violations(sent, Object.fromEntries(Object.entries(lock).filter(([f]) => !conflict.includes(f))));
    if (v.length) throw violationError(v);
  }
  await env.DB.batch([env.DB.prepare("UPDATE sp_threads SET terms_json=? WHERE id=?").bind(JSON.stringify(t), th.id), touchStmt(env, th.id, now())]);
  return { ok: true, terms: t, missing: termsMissing(t) };
}

/** «آمادهٔ ارسال» (یا برگشت به پیش‌نویس) — آماده فقط با مقدار، واحد، قیمت واحد و شرایطِ اجباریِ فاکتور */
export async function lineReady(env, sup, lineId, on) {
  const l = await ownLine(env, sup, lineId);
  if (!LINE_EDITABLE.includes(l.state)) throw notEditable(l);
  if (on && !l.unavailable) {
    const th = await env.DB.prepare("SELECT terms_json FROM sp_threads WHERE id=?").bind(l.thread_id).first();
    const lim = await limitsOfLines(env, [l]);
    /* «قیمتِ نقدی و اعتباری»: قیمت‌های لازمِ همین قلم؛ شرایط تسویهٔ این قلم از خودِ قیمت‌ها پیداست */
    const pm = payModes(lim.get(l.item_id));
    const tm = withPay(lineTermsOf(l, termsOf(th)), pm, l);
    const miss = [...lineMissing(l), ...pricesMissing(pm, pricesEff(l, pm)).map((k) => PRICE_FA[k]), ...termsMissing(tm), ...offerMissing(l,tm,lim.get(l.item_id))];
    if (miss.length) throw new HttpError(`برای «آمادهٔ ارسال» این‌ها را پر کنید: ${miss.join("، ")}`, 422, { missing: miss });
    /* فاز ۴ب گام ۳: شرایطِ اعلامی با قفلِ شرایطِ همین قلم */
    const v = violations(tm, lockOfLines([l], lim).lock);
    if (v.length) throw violationError(v, `شرایطِ «${l.title}»`);
  }
  const state = on ? "ready" : (l.state === "ready" ? "draft" : l.state);
  const t = Math.max(now(), l.updated_at + 1);
  const [result] = await env.DB.batch([env.DB.prepare("UPDATE sp_lines SET state=?, updated_at=? WHERE id=? AND updated_at=? AND state=?").bind(state, t, l.id, l.updated_at, l.state), touchStmt(env, l.thread_id, t)]);
  if (!result.meta.changes) throw new HttpError("قلم تغییر کرده است. دوباره بررسی کنید.", 409);
  return { ok: true, state };
}

/**
 * چند قلمِ «آمادهٔ ارسال» با هم: یک بسته برای تصمیم کارشناس، با عکسِ شرایطِ اعلامیِ همین لحظه.
 * pf (اختیاری): پیش‌فاکتوری که تأمین‌کننده همان اول کنار مشخصات می‌فرستد ({skey, filename, mime, size}، فایل را لایهٔ
 * API در انبار گذاشته). خوانش هوشمند روشن: بسته یک‌راست «پیش‌فاکتور رسید» می‌شود و مرحلهٔ «تأیید و درخواست پیش‌فاکتور» لازم
 * نیست. خاموش (پیش‌فرض، فاز ۴): پیش‌فاکتور را سامانه از همین فیلدها می‌سازد و فایلِ خودِ تأمین‌کننده فقط پیوستِ بسته است.
 */
export async function submitLines(env, sup, thId, lineIds, pf) {
  const pfRead = await pfReadOn(env);
  const th = await threadFor(env, thId, { supplier: sup });
  const want = Array.isArray(lineIds) && lineIds.length ? new Set(lineIds.map(Number)) : null;
  const lines = ((await env.DB.prepare("SELECT * FROM sp_lines WHERE thread_id=? AND state='ready' ORDER BY id").bind(th.id).all()).results || [])
    .filter((l) => !want || want.has(l.id));
  if (lineIds != null && (!Array.isArray(lineIds) || !lineIds.length || lines.length !== lineIds.length)) {
    throw new HttpError("همهٔ اقلام انتخاب‌شده باید آمادهٔ ارسال باشند. انتخاب‌ها را دوباره بررسی کنید.", 422);
  }
  if (!lines.length) throw new HttpError("هیچ قلمِ «آمادهٔ ارسال»ی انتخاب نشده است.", 422);
  if (await env.DB.prepare("SELECT id FROM sp_lines WHERE thread_id=? AND state IN ('draft','returned') LIMIT 1").bind(th.id).first()) {
    throw new HttpError("اقلام فعال را آمادهٔ ارسال کنید یا تیک قیمت را بردارید.", 422);
  }
  const bad = lines.filter((l) => lineMissing(l).length);
  if (bad.length) throw new HttpError(`این اقلام کامل نیستند: ${bad.map((l) => `${codeTxt(l.no)}«${l.title}»`).join("، ")}`, 422);
  const lim0 = await limitsOfLines(env, lines);
  const active = lines.filter((l) => !l.unavailable);
  // فایل اولیه الزامی است، حتی وقتی ساخت خودکار پیش‌فاکتور روشن است.
  if (active.some(l=>lim0.get(l.item_id)?.offpf?.lock) && !pf?.skey)
    throw new HttpError("ارسال فایل پیش‌فاکتور برای اقلام انتخابی الزامی است.",422,{offpf:"need"});
  if (!active.length && pf) throw new HttpError("عدم تأمین را بدون پیش‌فاکتور اعلام کنید.", 422);
  const pBad = active.map((l) => [l, pricesMissing(payModes(lim0.get(l.item_id)), pricesEff(l, payModes(lim0.get(l.item_id))))]).filter(([, m]) => m.length);
  if (pBad.length) throw new HttpError(`قیمت‌های لازم کامل نیست: ${pBad.map(([l, m]) => `${codeTxt(l.no)}«${l.title}»: ${m.map((k) => PRICE_FA[k]).join("، ")}`).join("؛ ")}`, 422);
  const { conflict } = lockOfLines(active, lim0);
  if (conflict.length) {
    throw new HttpError(`این اقلام شرایطِ قفلِ ناسازگار دارند (${conflict.map((f) => LIMIT_FA[f]).join("، ")})؛ هر بار فقط اقلامی را بفرستید که شرایطشان با هم می‌خواند.`, 422, { conflict });
  }
  const multi = active.filter((l) => payModes(lim0.get(l.item_id)));
  const terms0 = termsOf(th);
  const terms = multi.length && (multi.length === active.length || !T(terms0.pay)) ? withPay(terms0, payModes(lim0.get(multi[0].item_id)), multi[0]) : terms0;
  for (const l of active) {
    const tm = withPay(lineTermsOf(l, terms0), payModes(lim0.get(l.item_id)), l);
    const tmiss = [...termsMissing(tm), ...offerMissing(l,tm,lim0.get(l.item_id))];
    if (tmiss.length) throw new HttpError(`شرایط فاکتور کامل نیست: ${tmiss.join("، ")} — ${lineTitle(l)}`, 422, { missing: tmiss, line_id: l.id });
  }
  for (const l of active) {
    const tv = violations(withPay(lineTermsOf(l, terms), payModes(lim0.get(l.item_id)), l), lockOfLines([l], lim0).lock);
    if (tv.length) throw violationError(tv, `شرایطِ «${lineTitle(l)}»`);
  }
  const lineTerms = Object.fromEntries(lines.map(l => [l.id, withPay(lineTermsOf(l, terms), payModes(lim0.get(l.item_id)), l)]));
  const t = now();
  const state = pf && pfRead ? "proforma" : "pending";
  // دو تب ممکن است هم‌زمان همان ردیف‌های آماده را بخوانند. شرط زیر داخل تراکنش
  // نسخهٔ ردیف‌ها را می‌سنجد. line_ids هرگز NULL نیست، پس تعارض کل دسته را برمی‌گرداند.
  const versions = JSON.stringify(lines.map(l => [l.id, l.updated_at]));
  const create = env.DB.prepare(`INSERT INTO sp_bundles
    (thread_id,line_ids,state,terms_json,line_terms_json,pf_key,pf_name,pf_mime,pf_size,pf_at,created_at)
    VALUES (?, (SELECT ? WHERE (SELECT COUNT(*) FROM json_each(?) v JOIN sp_lines l
      ON l.id=json_extract(v.value,'$[0]') AND l.updated_at=json_extract(v.value,'$[1]')
      WHERE l.thread_id=? AND l.state='ready')=?), ?,?,?,?,?,?,?,?,?)`)
    .bind(th.id, JSON.stringify(lines.map(l => l.id)), versions, th.id, lines.length, state, JSON.stringify(terms), JSON.stringify(lineTerms),
      pf ? pf.skey : null, pf ? T(pf.filename).slice(0, 120) || "proforma" : null, pf ? pf.mime || null : null, pf ? pf.size || null : null, pf ? t : null, t);
  const sum = active.reduce((s, l) => s + Number(l.qty) * Number(l.price), 0);
  const pfName = pf ? T(pf.filename) || "پیش‌فاکتور" : null;
  const body = (!active.length ? "اعلام عدم تأمین:\n" : pfRead
    ? `📤 مشخصات ${faN(lines.length)} قلم برای بررسی فرستاده شد${pf ? ` همراه با پیش‌فاکتور «${pfName}»` : ""}:\n`
    : `📤 پیشنهادِ ${faN(lines.length)} قلم با پیش‌فاکتورِ سامانه برای بررسی فرستاده شد${pf ? ` (پیوست: پیش‌فاکتورِ خودِ تأمین‌کننده «${pfName}»)` : ""}:\n`)
    + lines.map((l) => itemBlock(l, true)).join("\n")
    + (active.length ? `\nجمع: ${moneyTxt(sum)} ریال\nشرایط: ${termsLine(terms)}` : "");
  /* gen: پیش‌فاکتورِ این بسته را سامانه می‌سازد (/sp/bundle/:id/proforma) — صفحه‌ها دکمهٔ «👁 پیش‌فاکتور» را از همین می‌گذارند */
  const meta = { ev: "submit", pf: pfName, items: lines.map((l) => itemSnap(l, true)), terms, line_terms: lineTerms, sum, ...(!active.length ? { declined: true } : pfRead ? {} : { gen: true }) };
  let res;
  try {
    // هیچ نویسندهٔ دیگری بین INSERT و دو ارجاع به آخرین بسته وارد تراکنش نمی‌شود.
    res = await env.DB.batch([
      create,
      env.DB.prepare(`UPDATE sp_lines SET state=?, bundle_id=(SELECT MAX(id) FROM sp_bundles), updated_at=?
        WHERE id IN (SELECT json_extract(value,'$[0]') FROM json_each(?))`).bind(pf && pfRead ? "proforma" : "submitted", t, versions),
      env.DB.prepare(`INSERT INTO sp_msgs (thread_id,who,kind,body,meta_json,at)
        VALUES (?,'s','event',?,json_set(?,'$.bundle',(SELECT MAX(id) FROM sp_bundles)),?)`)
        .bind(th.id, body, JSON.stringify(meta), t),
      touchStmt(env, th.id, t),
    ]);
  } catch (e) {
    if (/NOT NULL constraint failed: sp_bundles\.line_ids/i.test(e.message))
      throw new HttpError("این پاسخ قبلاً ارسال شده یا تغییر کرده است. صفحه را تازه کنید.", 409);
    throw e;
  }
  const bid = res[0].meta.last_row_id;
  meta.bundle = bid;
  await markModelsSubmitted(env, lines.map((l) => l.model_id).filter(Boolean), t);
  return { ok: true, bundle_id: bid, state, msgs: [msgObj(res[2].meta.last_row_id, th.id, "s", "event", body, meta, t)], thread: th };
}

/**
 * فاز ۴ب گام ۳ (تصمیم ۲۵): در کارِ زندهٔ کارشناس هوشمند (روالِ تازه، خوانش هوشمند خاموش) پیشنهادِ تأییدنهایی‌شده اصلاح‌پذیر است —
 * مثلاً بعد از چانه‌زنیِ قیمت: خط به پیش‌نویس برمی‌گردد، تأمین‌کننده دوباره «ارسال» می‌زند و بستهٔ تازه همان لحظه تأیید نهایی می‌شود
 * و جای خطِ استعلامِ قبلی را می‌گیرد (quoteStmts). خطِ استعلامِ قبلی تا آن موقع سرِ جایش است.
 */
export async function revisable(env, thId) {
  if (await pfReadOn(env)) return false;
  const r = await env.DB.prepare(`SELECT r.state, r.finished_at, json_extract(r.data_json,'$.flow') AS flow, g.mode FROM ai_threads x JOIN ai_runs r ON r.id=x.run_id
      JOIN ai_agents g ON g.expert_id=r.expert_id WHERE x.thread_id=?`).bind(int(thId)).first().catch(() => null);
  return !!(r && r.mode === "on" && !r.finished_at && Number(r.flow) === 2 && ["prep", "search", "work"].includes(r.state));
}
export async function lineRevise(env, sup, lineId) {
  const l = await ownLine(env, sup, lineId);
  if (l.state !== "final") throw new HttpError("فقط پیشنهادِ تأییدنهایی‌شده «✏️ اصلاح» می‌شود؛ این قلم خودش قابل ویرایش است یا بسته شده.", 409);
  if (!(await revisable(env, l.thread_id))) throw new HttpError("این پیشنهاد دیگر اصلاح نمی‌شود؛ کارِ این استعلام به کمیسیون رسیده است.", 409);
  const t = now();
  const body = `✏️ اصلاحِ پیشنهاد: ${codeTxt(l.no)}«${l.title}» دوباره باز شد؛ پیشنهادِ قبلی تا «ارسال»ِ تازه سرِ جایش است.`;
  const meta = { ev: "revise", line: l.id };
  const res = await env.DB.batch([env.DB.prepare("UPDATE sp_lines SET state='draft', updated_at=? WHERE id=? AND state='final'").bind(t, l.id),
    msgStmt(env, l.thread_id, "s", "event", body, meta, t), touchStmt(env, l.thread_id, t)]);
  return { ok: true, state: "draft", thread_id: l.thread_id, msgs: [msgObj(res[1].meta.last_row_id, l.thread_id, "s", "event", body, meta, t)] };
}

/* ------------------------------------------------------------------ */
/* پیوست‌ها و پیش‌فاکتور (تأمین‌کننده) — فایل را لایهٔ API در انبار می‌گذارد  */
/* ------------------------------------------------------------------ */
export async function fileTarget(env, sup, lineId, label) {
  const l = await ownLine(env, sup, lineId);
  if (["final", "rejected"].includes(l.state)) throw notEditable(l);
  const lab = nrm(label).slice(0, 40);
  if (!lab) throw new HttpError("هر پیوست یک برچسب لازم دارد (مثلاً «گواهی کیفیت»).");
  return { line: l, label: lab };
}
export async function addFile(env, sup, target, f) {
  const { line: l, label } = target;
  const t = now();
  const note = T(f.note).slice(0, 300) || null;
  const body = `📎 پیوست «${label}» برای ${codeTxt(l.no)}${l.title}${note ? ` — ${note}` : ""}`;
  const meta = { ev: "file", line: l.id };
  const res = await env.DB.batch([
    env.DB.prepare("INSERT INTO sp_files (thread_id,line_id,label,note,filename,mime,size,skey,at) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(l.thread_id, l.id, label, note, T(f.filename).slice(0, 120) || "file", f.mime || null, f.size || null, f.skey, t),
    msgStmt(env, l.thread_id, "s", "event", body, meta, t),
    touchStmt(env, l.thread_id, t),
  ]);
  return { ok: true, id: res[0].meta.last_row_id, msgs: [msgObj(res[1].meta.last_row_id, l.thread_id, "s", "event", body, meta, t)] };
}
export async function delFile(env, sup, fileId) {
  const f = await env.DB.prepare("SELECT f.*, t.supplier_id, l.state FROM sp_files f JOIN sp_threads t ON t.id=f.thread_id JOIN sp_lines l ON l.id=f.line_id WHERE f.id=?").bind(int(fileId)).first();
  if (!f || f.supplier_id !== sup.supplier_id) throw new HttpError("این پیوست پیدا نشد.", 404);
  if (!LINE_EDITABLE.includes(f.state)) throw new HttpError("پیوستِ قلمی که فرستاده شده، فقط با برگشتِ کارشناس عوض می‌شود.", 409);
  const t = now();
  await env.DB.batch([env.DB.prepare("DELETE FROM sp_files WHERE id=?").bind(f.id), touchStmt(env, f.thread_id, t)]);
  return { ok: true, skey: f.skey };
}
/** یک پیوست برای دانلود — تأمین‌کنندهٔ صاحبش یا کارشناسِ همان گفت‌وگو */
export async function fileFor(env, who, fileId) {
  const f = await env.DB.prepare("SELECT * FROM sp_files WHERE id=?").bind(int(fileId)).first();
  if (!f) throw new HttpError("این پیوست پیدا نشد.", 404);
  await threadFor(env, f.thread_id, who);
  return f;
}

/**
 * «⏱ با مهلت» (ai-supervise.js): گفت‌وگو برای کارشناس فقط‌خواندنی است — پیامِ خودش با «✏️ رد»ِ پیشنهاد می‌رود (meta.own)
 * یا پاسخِ «🚨 پرسش از کارشناس» است؛ تصمیمِ بسته فقط برای بسته‌ای که پیشنهادِ کارشناس هوشمند را برایش رد کرده.
 */
function watchMsg(th, side, meta) {
  if (side === "e" && th && th.ai && th.ai.watch && !th.ai.ask && !(meta && (meta.ai || meta.own))) throw new HttpError(AI_WATCH_MSG, 423, { ai_watch: true });
}
async function watchOnly(env, th, b, byAi) {
  if (byAi || !th.ai || !th.ai.watch) return;
  if ((await manualBundles(env, th.id)).has(b.id)) return;
  throw new HttpError(AI_WATCH_MSG, 423, { ai_watch: true });
}
/* «🚨 پرسش از کارشناس» (ai-lock.js): گفت‌وگو فقط برای پاسخِ کارشناس باز است — تصمیم دربارهٔ بسته‌ها و پیش‌فاکتورها با کارشناس هوشمند */
function askOnly(th, byAi) {
  if (!byAi && th.ai && th.ai.ask) throw new HttpError("🚨 این گفت‌وگو فقط برای پاسخ به «پرسش از کارشناس» باز است؛ تصمیم دربارهٔ بسته‌ها و پیش‌فاکتورها با کارشناس هوشمند است.", 423, { ai_locked: true });
}
async function bundleFor(env, who, bundleId) {
  const b = int(bundleId) ? await env.DB.prepare("SELECT * FROM sp_bundles WHERE id=?").bind(int(bundleId)).first() : null;
  if (!b) throw new HttpError("این بسته پیدا نشد.", 404);
  const th = await threadFor(env, b.thread_id, who);
  return { b, th };
}
export async function bundleLines(env, bid) {
  const [active, history] = await Promise.all([
    env.DB.prepare("SELECT * FROM sp_lines WHERE bundle_id=?").bind(bid).all(),
    env.DB.prepare("SELECT row_json FROM sp_line_history WHERE bundle_id=?").bind(bid).all(),
  ]);
  return [...(active.results || []), ...(history.results || []).map(r => JSON.parse(r.row_json))].sort((a,b) => a.id - b.id);
}

/**
 * بارگذاریِ پیش‌فاکتورِ خودِ تأمین‌کننده روی یک بسته. خوانش هوشمند روشن: فقط وقتی خواسته شده (approved) یا عوض کردنش.
 * خاموش (فاز ۴): پیوستِ اختیاری روی هر بستهٔ باز — بسته را جلو نمی‌برد.
 */
export async function proformaTarget(env, sup, bundleId) {
  const { b, th } = await bundleFor(env, { supplier: sup }, bundleId);
  const pfRead = await pfReadOn(env);
  if (!(pfRead ? ["approved", "proforma"] : ["pending", "approved", "proforma"]).includes(b.state)) {
    throw new HttpError(pfRead ? "برای این بسته پیش‌فاکتور خواسته نشده است." : `این بسته «${BUNDLE_FA[b.state] || b.state}» است و پیوستش عوض نمی‌شود.`, 409);
  }
  if (!(await bundleLines(env, b.id)).some((l) => !l.unavailable)) throw new HttpError("این پاسخ پیش‌فاکتور ندارد.", 422);
  return { b, th, pfRead };
}
/**
 * پیش‌فاکتور رسید (یا عوض شد): بررسی و پذیرش‌های قبلی باطل می‌شوند — سند تازه، بررسی تازه.
 * خوانش هوشمند خاموش: فقط پیوستِ بسته عوض می‌شود؛ وضعیت و تصمیم همان است.
 */
export async function setProforma(env, target, f) {
  const { b, th } = target;
  const t = now();
  const lines = await bundleLines(env, b.id);
  if (target.pfRead === false) {
    const body = `📎 پیش‌فاکتورِ خودِ تأمین‌کننده «${T(f.filename) || "پیش‌فاکتور"}» ${b.pf_key ? "عوض شد" : "پیوست شد"} برای:\n${itemsTxt(lines)}`;
    const meta = { ev: "pfatt", bundle: b.id };
    const res = await env.DB.batch([
      env.DB.prepare("UPDATE sp_bundles SET pf_key=?, pf_name=?, pf_mime=?, pf_size=?, pf_at=? WHERE id=?")
        .bind(f.skey, T(f.filename).slice(0, 120) || "proforma", f.mime || null, f.size || null, t, b.id),
      msgStmt(env, th.id, "s", "event", body, meta, t),
      touchStmt(env, th.id, t),
    ]);
    return { ok: true, old: b.pf_key && b.pf_key !== f.skey ? b.pf_key : null, msgs: [msgObj(res[1].meta.last_row_id, th.id, "s", "event", body, meta, t)], thread: th };
  }
  const body = `📄 پیش‌فاکتور «${T(f.filename) || "پیش‌فاکتور"}» ${b.state === "proforma" ? "عوض شد" : "رسید"} برای:\n${itemsTxt(lines)}`;
  const meta = { ev: "pf", bundle: b.id, items: lines.map((l) => ({ no: l.no || null, title: l.title })) };
  const res = await env.DB.batch([
    env.DB.prepare("UPDATE sp_bundles SET state='proforma', pf_key=?, pf_name=?, pf_mime=?, pf_size=?, pf_at=?, ai_json=NULL, ai_at=NULL, manual_ok=NULL, accept_json=NULL WHERE id=?")
      .bind(f.skey, T(f.filename).slice(0, 120) || "proforma", f.mime || null, f.size || null, t, b.id),
    env.DB.prepare("UPDATE sp_lines SET state='proforma', updated_at=? WHERE bundle_id=? AND state IN ('approved','proforma')").bind(t, b.id),
    msgStmt(env, th.id, "s", "event", body, meta, t),
    touchStmt(env, th.id, t),
  ]);
  return { ok: true, old: b.pf_key && b.pf_key !== f.skey ? b.pf_key : null, msgs: [msgObj(res[2].meta.last_row_id, th.id, "s", "event", body, meta, t)], thread: th };
}
/** کلید پیش‌فاکتورِ یک بسته برای دیدن — کارشناسِ گفت‌وگو یا خودِ تأمین‌کننده */
export async function proformaOfBundle(env, who, bundleId) {
  const { b } = await bundleFor(env, who, bundleId);
  if (!b.pf_key) throw new HttpError("برای این بسته هنوز پیش‌فاکتوری نرسیده است.", 404);
  return b;
}

/* ------------------------------------------------------------------ */
/* پیش‌فاکتورِ تولیدی (فاز ۴؛ worker/pfdoc.js)                            */
/* ------------------------------------------------------------------ */
export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
/** ورودیِ pfdoc.js از خط‌ها و شرایط: عنوان و لایه‌ها همان که تأمین‌کننده پیشنهاد داده (🔓ها با مقدارِ او) */
export function proformaInput(env, th, lines, terms, { no = null, at = now() } = {}) {
  return {
    company: COMPANY(env), supplier: th.supplier_name, request: { id: th.request_id, party: th.party || "" }, date: jStr(at), no,
    lines: lines.filter((l) => !l.unavailable).map((l) => {
      const lineTerms = lineTermsOf(l, terms);
      const ownTerms = l.terms_json ? termsLine(lineTerms) : lineTerms.vat ? `ارزش افزوده: ${lineTerms.vat}` : "";
      return { no: l.no, title: lineTitle(l), layers: [...lineLayers(l).map(({ k, v }) => ({ k, v })), ...Object.entries(offerOf(l)).filter(([k])=>k!=="credit_months"||lineTerms.pay==="اعتباری").map(([k,v])=>({k:OFFER_LABELS[k]||(k==="credit_months"?"مدت اعتبار (ماه)":"پاسخ شرط ویژه"),v:String(v)})), ...(ownTerms ? [{ k: "شرایط این قلم/مدل", v: ownTerms }] : [])], extras: extraOf(l),
        qty: l.qty, unit: l.unit, price: l.price, vat: lineTerms.vat || "", prices: pricesOf(l), note: l.note };
    }),
    terms: terms || {},
  };
}
/** خانه‌های لازمِ خالی برای پیش‌نمایش: qty:<کد>، price:<کد> و کلیدِ شرایط */
export function proformaMissing(lines, terms) {
  const out = [], shared = lines.every((l) => !l.terms_json);
  for (const l of lines) {
    if (l.unavailable) continue;
    if (!(Number(l.qty) > 0)) out.push(`qty:${l.no}`);
    if (!(Number(l.price) > 0)) out.push(`price:${l.no}`);
    for (const f of TERM_REQUIRED) if (!T(lineTermsOf(l, terms)[f])) {
      const key = shared ? f : `${f}:${l.no}`;
      if (!out.includes(key)) out.push(key);
    }
  }
  return out;
}
/**
 * «👁 پیش‌نمایش پیش‌فاکتور» پیش از ارسال: اقلامِ انتخاب‌شده، وگرنه «آمادهٔ ارسال»ها، وگرنه همهٔ قابل‌ویرایش‌ها — با شرایطِ جاری.
 * missing: آنچه هنوز خالی است (پیش‌نمایش با خانهٔ قرمز نشانش می‌دهد).
 */
export async function previewTarget(env, sup, thId, lineIds) {
  const th = await threadFor(env, thId, { supplier: sup });
  const all = (await env.DB.prepare("SELECT * FROM sp_lines WHERE thread_id=? ORDER BY id").bind(th.id).all()).results || [];
  const want = Array.isArray(lineIds) && lineIds.length ? new Set(lineIds.map(int)) : null;
  let lines = want ? all.filter((l) => want.has(l.id)) : all.filter((l) => l.state === "ready");
  if (lineIds != null && (!want || lines.length !== lineIds.length)) throw new HttpError("اقلام انتخاب‌شده معتبر نیستند.", 422);
  if (!lines.length) lines = all.filter((l) => LINE_EDITABLE.includes(l.state) && l.state !== "new");
  if (!lines.length || lines.some((l) => l.state === "new")) throw new HttpError("قلم بی‌پاسخ پیش‌فاکتور ندارد. ابتدا تیک قیمت را بزنید.", 422);
  if (!lines.some((l) => !l.unavailable)) throw new HttpError("اعلام عدم تأمین پیش‌فاکتور ندارد.", 422);
  const terms = await companyTerms(env, lines, termsOf(th));
  const limits = await limitsOfLines(env, lines);
  for (const l of lines) {
    const mode = payModes(limits.get(l.item_id));
    if (mode && !l.unavailable) l.terms_json = JSON.stringify(withPay(lineTermsOf(l, terms), mode, l));
  }
  return { th, lines, terms, missing: proformaMissing(lines, terms) };
}
/** «📋 شرایط خرید»: محل تحویل، محل معامله و روش حمل از شرطِ شرکتِ نخستین قلمی که دارد، جایی که تأمین‌کننده خالی گذاشته */
async function companyTerms(env, lines, terms) {
  const lim = await limitsOfLines(env, lines);
  let t = { ...(terms || {}) };
  for (const l of lines) t = withCompany(t, lim.get(l.item_id));
  return t;
}
/** پیش‌فاکتورِ یک بستهٔ فرستاده‌شده — همان خط‌ها و عکسِ شرایطِ همان بسته؛ کارشناسِ گفت‌وگو یا خودِ تأمین‌کننده */
export async function bundleProforma(env, who, bundleId) {
  const { b, th } = await bundleFor(env, who, bundleId);
  const lines = await bundleLines(env, b.id), snapshots = parse(b.line_terms_json, {});
  if (!lines.some((l) => !l.unavailable)) throw new HttpError("این پاسخ پیش‌فاکتور ندارد.", 422);
  for (const l of lines) if (snapshots[l.id]) l.terms_json = JSON.stringify(snapshots[l.id]);
  return { b, th, lines, terms: await companyTerms(env, lines, termsOf(b)) };
}
/**
 * Word پیش‌فاکتورِ تولیدیِ یک تأمین‌کننده در این درخواست، برای تب استعلامات و کمیسیون: همهٔ اقلامِ تأییدنهایی‌شدهٔ همین گفت‌وگو
 * به‌اضافهٔ همین بسته، با شرایطِ همین بسته. بی انبار ← null (خط استعلام بی پیش‌فاکتور می‌ماند و کار نمی‌خوابد).
 */
async function genProforma(env, th, b, lines) {
  const store = storage(env);
  if (!store) return null;
  const done = ((await env.DB.prepare(`SELECT l.*, b.terms_json AS previous_terms,
      json_extract(b.line_terms_json, '$."' || l.id || '"') AS previous_line_terms
    FROM sp_lines l LEFT JOIN sp_bundles b ON b.id=l.bundle_id
    WHERE l.thread_id=? AND l.state='final' ORDER BY l.id`).bind(th.id).all()).results || [])
    .filter((l) => !lines.some((x) => x.id === l.id));
  // مبلغ معتبر دور قبل سایر اقلام تا تأیید جایگزین در پیش‌فاکتور تجمیعی باقی می‌ماند.
  const prior = await env.DB.prepare(`SELECT h.row_json, b.terms_json, b.line_terms_json
    FROM sp_line_history h JOIN sp_bundles b ON b.id=h.bundle_id
    JOIN quotes q ON q.id=json_extract(h.row_json,'$.quote_id') AND q.origin_ref=b.id
    WHERE h.thread_id=? AND q.assignment_id=? AND q.origin='supplier' AND q.final=1 AND q.unavailable=0`)
    .bind(th.id, th.assignment_id).all();
  const current = new Set([...done, ...lines].map(l => modelKey(l.item_id,l.model_id)));
  for (const row of prior.results || []) {
    const l = JSON.parse(row.row_json);
    if (current.has(modelKey(l.item_id,l.model_id))) continue;
    const terms = parse(row.line_terms_json, {})[l.id];
    done.push({ ...l, previous_line_terms: terms && JSON.stringify(terms), previous_terms: row.terms_json });
  }
  for (const l of done) l.terms_json = l.previous_line_terms || l.terms_json || l.previous_terms || "{}";
  const all = [...done, ...lines].sort((x, y) => (x.no || 0) - (y.no || 0) || x.id - y.id);
  const snapshots = parse(b.line_terms_json, {});
  for (const l of all) if (snapshots[l.id]) l.terms_json = JSON.stringify(snapshots[l.id]);
  const blob = await renderProformaDoc(proformaInput(env, th, all, await companyTerms(env, all, termsOf(b)), { no: b.id, at: b.created_at || now() }));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const key = storageKey(th.assignment_id, `sp-gen-${b.id}.docx`);
  await store.put(key, bytes, { contentType: DOCX_MIME, size: bytes.length });
  return { name: `پیش‌فاکتور ${nrm(th.supplier_name).slice(0, 60)} — درخواست ${th.request_id}.docx`, key, mime: DOCX_MIME, size: bytes.length, source: "generated",
    item_ids: all.map((l) => l.item_id) };
}

/**
 * تأیید نهایی بی خوانش هوشمند (فاز ۴): مقدارها همان که تأمین‌کننده ثبت کرده — عنوان و لایه‌ها (🔓ها با مقدارِ او)، لایه‌های
 * افزوده، مقدار، واحد، قیمت واحد و عکسِ شرایطِ بسته. همان شکلِ خروجیِ sp-ai.js:resolve تا quoteStmts یکی بماند.
 */
function supplierRes(lines, terms, lineTerms = {}) {
  const problems = [];
  const out = lines.map((l) => {
    const miss = lineMissing(l);
    if (miss.length) problems.push(`${codeTxt(l.no)}«${l.title}»: ${miss.join("، ")}`);
    if (!l.unavailable) {
      const missingTerms = termsMissing(lineTerms[l.id] || terms);
      if (missingTerms.length) problems.push(`${codeTxt(l.no)}«${l.title}»: ${missingTerms.join("، ")}`);
    }
    const spec = [
      ...(T(sOf(l).title) ? [{ k: "عنوان پیشنهادی", v: T(sOf(l).title) }] : []),
      ...layersOf(l).map((x) => ({ k: x.k, v: `${x.v}${x.u ? ` ${x.u}` : ""}` })),
      ...(T(l.note) ? [{ k: "توضیح تأمین‌کننده", v: T(l.note).slice(0, 200) }] : []),
    ];
    return { line_id: l.id, item_id: l.item_id, model_id: l.model_id || 0, model_no: l.model_no || 0, unavailable: !!l.unavailable,
      values: { spec, qty: l.qty == null ? null : Number(l.qty), unit: T(l.unit) || null, price: l.unavailable ? null : l.price == null ? null : Number(l.price), prices: l.unavailable ? null : pricesOf(l) } };
  });
  return { ready: !problems.length, problems, gaps: [], lines: out, terms: { ...(terms || {}) } };
}

/* ------------------------------------------------------------------ */
/* تصمیم کارشناس                                                         */
/* ------------------------------------------------------------------ */
const aiOf = (b) => { const ai = parse(b.ai_json, null); return aiUsable(ai) ? ai : null; };

/**
 * تصمیم روی یک بسته: approve (تأیید مشخصات و درخواست پیش‌فاکتور) · return (برگشت با توضیح؛ قابل ویرایش
 * می‌شود) · reject (رد) · final (تأیید نهایی ← اقلام با مقدارهای پیش‌فاکتور به تب استعلامات).
 * تأیید نهایی فقط وقتی که هر ردیفِ دروازه‌ایِ جدول تطابق ✅ است یا کارشناس تیکش زده (پیش‌فاکتور ملاک؛ sp-ai.js:resolve).
 * فیلدِ اجباری‌ای که با پذیرشِ «نیامده» خالی می‌ماند (gaps)، خط استعلام را از «ثبت موقت» و تیک «تأیید نهایی» بازمی‌دارد.
 * خوانش هوشمند خاموش (فاز ۴): approve همان final است و final از هر بستهٔ باز، با مقدارهای خودِ تأمین‌کننده (supplierRes) و
 * پیش‌فاکتورِ Word تولیدی در جدول پیش‌فاکتورها.
 */
async function thankSupplier(env,th,b){
  const ph=await env.DB.prepare("SELECT phone FROM sp_phones WHERE id=? AND supplier_id=?").bind(th.phone_id,th.supplier_id).first();
  if(!ph?.phone||ph.phone===RESERVED_PHONE)return;
  const text=`تأمین‌کننده گرامی، از مشارکت شما در استعلام ${th.request_id||th.assignment_id} سپاسگزاریم. پیشنهاد شما ثبت و برای بررسی به کمیسیون خرید ارجاع شد. این پیام به‌معنای سفارش خرید نیست.
${COMPANY(env)}`;
  const r=await env.DB.prepare(`INSERT INTO sp_sms(phone_id,thread_id,expert_id,kind,body,at,thanks_bundle)
    SELECT ?,?,?,'thanks',?,?,? WHERE NOT EXISTS(SELECT 1 FROM sp_sms WHERE thanks_bundle=?)`)
    .bind(th.phone_id,th.id,th.expert_id,text,now(),b.id,b.id).run();
  if(r.meta.changes)await deliverSms(env,{smsId:r.meta.last_row_id,to:ph.phone,text},{sim:"log"});
}
export async function decide(env, ex, bundleId, action0, { comment, ai, sup } = {}) {
  const { b, th } = await bundleFor(env, { expert: ex, ai: !!ai }, bundleId);
  /* sup: تصمیمِ خودِ کارشناس همراهِ «❌ رد»ِ پیشنهادِ «👁 حالت تأیید» (ai-agent.js:propDecide) */
  askOnly(th, ai || sup);
  await watchOnly(env, th, b, ai || sup);
  /* خوانش هوشمند خاموش (فاز ۴، تصمیم ۱۳): مرحلهٔ «تأیید و درخواست پیش‌فاکتور» نیست — «تأیید» همان تأیید نهایی است */
  const lines = await bundleLines(env, b.id);
  const declined = lines.length > 0 && lines.every((l) => l.unavailable);
  const pfRead = !declined && await pfReadOn(env);
  const action = !pfRead && action0 === "approve" ? "final" : action0;
  const note = T(comment).slice(0, 1000);
  const t = now();
  const stmts = [];
  let body, quoteIds = [], gaps = [], pfFile = null, cur = null;
  const open = ["pending", "approved", "proforma"];
  const list = itemsTxt(lines);
  if (action === "approve") {
    if (b.state !== "pending") throw new HttpError(`این بسته «${BUNDLE_FA[b.state]}» است.`, 409);
    stmts.push(env.DB.prepare("UPDATE sp_bundles SET state='approved', comment=?, decided_at=? WHERE id=?").bind(note || null, t, b.id),
      env.DB.prepare("UPDATE sp_lines SET state='approved', updated_at=? WHERE bundle_id=? AND state='submitted'").bind(t, b.id));
    body = `✅ مشخصات تأیید شد؛ لطفاً پیش‌فاکتورِ این اقلام را بارگذاری کنید:\n${list}${note ? `\n💬 ${note}` : ""}`;
  } else if (action === "return") {
    if (!open.includes(b.state)) throw new HttpError(`این بسته «${BUNDLE_FA[b.state]}» است.`, 409);
    if (!note) throw new HttpError("برای برگشت، توضیح بنویسید تا تأمین‌کننده بداند چه چیزی را اصلاح کند.");
    stmts.push(env.DB.prepare("UPDATE sp_bundles SET state='returned', comment=?, decided_at=? WHERE id=?").bind(note, t, b.id),
      env.DB.prepare("UPDATE sp_lines SET state='returned', updated_at=? WHERE bundle_id=?").bind(t, b.id));
    body = `↩️ برای اصلاح برگشت خورد:\n${list}\n💬 ${note}`;
  } else if (action === "reject") {
    if (!open.includes(b.state)) throw new HttpError(`این بسته «${BUNDLE_FA[b.state]}» است.`, 409);
    stmts.push(env.DB.prepare("UPDATE sp_bundles SET state='rejected', comment=?, decided_at=? WHERE id=?").bind(note || null, t, b.id),
      env.DB.prepare("UPDATE sp_lines SET state='rejected', updated_at=? WHERE bundle_id=?").bind(t, b.id));
    body = `❌ رد شد:\n${list}${note ? `\n💬 ${note}` : ""}`;
  } else if (action === "final") {
    let res;
    if (pfRead) {
      if (b.state !== "proforma") throw new HttpError(b.state === "approved" ? "پیش‌فاکتور هنوز نرسیده است." : `این بسته «${BUNDLE_FA[b.state]}» است.`, 409);
      res = resolve(aiOf(b), parse(b.accept_json, {}));
    } else {
      /* مقدارهای خودِ تأمین‌کننده؛ پیش‌فاکتورِ Word را سامانه می‌سازد (بسته‌های در راهِ مسیرِ پیشین — approved/proforma — هم همین‌طور) */
      if (!open.includes(b.state)) throw new HttpError(`این بسته «${BUNDLE_FA[b.state]}» است.`, 409);
      res = supplierRes(lines, termsOf(b), parse(b.line_terms_json, {}));
    }
    if (!res.ready) throw new HttpError(`تأیید نهایی هنوز ممکن نیست:\n• ${res.problems.join("\n• ")}`, 422, { problems: res.problems });
    gaps = res.gaps;
    if (!pfRead && !declined) {
      /* پیش‌فاکتوری که کارشناس خودش برای همین تأمین‌کننده بارگذاری کرده دست نمی‌خورد؛ وگرنه Word تولیدی جایش می‌نشیند */
      cur = await env.DB.prepare("SELECT source, storage_key FROM proformas WHERE assignment_id=? AND supplier_name=?").bind(th.assignment_id, th.supplier_name).first().catch(() => null);
      if (!cur || cur.source == null || ["generated", "supplier"].includes(cur.source)) {
        pfFile = await genProforma(env, th, b, lines).catch((e) => { console.error("sp proforma gen", e && e.message); return null; });
      }
    }
    stmts.push(...await quoteStmts(env, th, b, lines, res, t, pfFile, pfRead),
      env.DB.prepare("UPDATE sp_bundles SET state='final', decided_at=? WHERE id=?").bind(t, b.id),
      env.DB.prepare("UPDATE sp_lines SET state='final', updated_at=? WHERE bundle_id=?").bind(t, b.id));
    body = declined ? `عدم تأمین ثبت شد.\n${list}` : pfRead ? `🏁 تأیید نهایی شد:\n${list}${note ? `\n💬 ${note}` : ""}`
      : `🏁 تأیید نهایی شد — ممنون از همکاری‌تان؛ پیشنهادتان ثبت شد و برای مقایسه به کمیسیون خرید می‌رود:\n${list}${note ? `\n💬 ${note}` : ""}`;
  } else throw new HttpError("تصمیم نامعتبر.");
  const meta = { ev: action, bundle: b.id, items: lines.map((l) => ({ no: l.no || null, title: l.title })), ...(ai ? { ai: true } : {}) };
  stmts.push(msgStmt(env, th.id, "e", "event", body, meta, t), touchStmt(env, th.id, t));
  let out;
  try { out = await env.DB.batch(stmts); }
  catch (e) { if (pfFile) await storage(env).remove(pfFile.key).catch(() => {}); throw e; }
  /* پیش‌فاکتورِ تولیدیِ قبلیِ همین تأمین‌کننده جایش را به تازه داد — فایلِ کهنه از انبار پاک می‌شود */
  if (pfFile && cur && cur.source === "generated" && cur.storage_key && cur.storage_key !== pfFile.key) await storage(env).remove(cur.storage_key).catch(() => {});
  const mid = out[out.length - 2].meta.last_row_id;
  /* خط‌های استعلام — شناسه‌شان بعد از اجرای دسته معلوم است */
  if (action === "final") {
    const ids = ((await env.DB.prepare(`SELECT id, item_id, model_id FROM quotes WHERE assignment_id=? AND supplier_name=? AND item_id IN (${lines.map(() => "?").join(",")})`)
      .bind(th.assignment_id, th.supplier_name, ...lines.map((l) => l.item_id)).all()).results || []);
    const byItem = new Map(ids.map((r) => [modelKey(r.item_id, r.model_id), r.id]));
    const link = lines.filter((l) => byItem.has(modelKey(l.item_id, l.model_id))).map((l) => env.DB.prepare("UPDATE sp_lines SET quote_id=? WHERE id=?").bind(byItem.get(modelKey(l.item_id, l.model_id)), l.id));
    if (link.length) await env.DB.batch(link);
    quoteIds = lines.map((l) => byItem.get(modelKey(l.item_id, l.model_id))).filter(Boolean);
    if(!declined&&!ai&&quoteIds.length)await thankSupplier(env,th,b).catch(e=>console.error("supplier thanks",e.name));
  }
  /* gen: Word تولیدی در پیش‌فاکتورها نشست (فاز ۴) — بی انبار یا با پیش‌فاکتورِ خودِ کارشناس نه */
  return { ok: true, state: { approve: "approved", return: "returned", reject: "rejected", final: "final" }[action], quote_ids: quoteIds, gaps, gen: !!pfFile,
    msgs: [msgObj(mid, th.id, "e", "event", body, meta, t)], thread: th };
}

/**
 * اقلامِ تأییدنهایی‌شده در تب استعلامات — همهٔ مقدارها از پیش‌فاکتور: ردیف‌های ✅ و مغایرت‌هایی که کارشناس
 * پذیرفته (resolve). خطی که برای همین تأمین‌کننده و قلم از قبل هست (مثلاً از «انتخاب جهت استعلام») همان
 * به‌روز می‌شود. اگر همهٔ اجباری‌ها پر باشد، خط «ثبت موقت» است و تیک «تأیید نهایی» می‌خورد تا به جدول کمیسیون
 * برسد؛ وگرنه (کارشناس «نیامده» را پذیرفته) همان خط با جاهای خالی می‌ماند و به کمیسیون نمی‌رود. پیش‌فاکتور هم برای
 * همین تأمین‌کننده ثبت می‌شود تا تب استعلامات و کمیسیون همان سند را ببینند.
 * gen: Word تولیدی (فاز ۴). ownPf: پیش‌فاکتورِ خودِ تأمین‌کننده سندِ کار است (خوانش هوشمند روشن)؛ خاموش، فقط پیوستِ بسته است و
 * جای هیچ پیش‌فاکتوری نمی‌نشیند — نه پیش‌فاکتوری که کارشناس خودش گذاشته، نه وقتی Word تولیدی ساخته نشد.
 */
async function quoteStmts(env, th, b, lines, res, t, gen = null, ownPf = true) {
  const have = new Map(((await env.DB.prepare("SELECT id, item_id, model_id, src_json FROM quotes WHERE assignment_id=? AND supplier_name=?").bind(th.assignment_id, th.supplier_name).all()).results || [])
    .map((r) => [modelKey(r.item_id, r.model_id), r]));
  const byLine = new Map(res.lines.map((x) => [x.line_id, x.values])), bundleTerms = parse(b.line_terms_json, {});
  /* «📋 شرایط خرید»: محل تحویل، محل معامله و روش حمل را تأمین‌کننده وارد نمی‌کند — از شرطِ شرکتِ همان قلم (terms-locks.js:withCompany) */
  const lim = await limitsOfLines(env, lines);
  /* منبعِ هر خانه (quote-src.js): بستهٔ گفت‌وگوی کارشناس هوشمند «بستهٔ مذاکرهٔ هوشمند» است، بقیه «بستهٔ پنلِ تأمین‌کننده»؛ خانه‌ای که از شرطِ شرکت پر شد «شرطِ شرکت» */
  const aiTh = !!(await env.DB.prepare("SELECT 1 AS x FROM ai_threads WHERE thread_id=?").bind(th.id).first().catch(() => null));
  const kind = aiTh ? "bundle_ai" : "bundle";
  const COLS = ["spec", "unit", "qty", "price", "dtime", "valid_days", "ship", "invoice", "pay", "vat", "deal", "place", "place_other"];
  const stmts = [];
  for (const l of lines) {
    const declared = aiUsable(parse(b.ai_json, null)) ? res.terms : bundleTerms[l.id] || res.terms, tm = withCompany(declared, lim.get(l.item_id));
    const v = byLine.get(l.id) || {};
    const pr = l.unavailable ? null : v.prices || pricesEff(l, payModes(lim.get(l.item_id)));
    const pj = pr ? JSON.stringify(pr) : null;
    const offer=offerOf(l), L=lim.get(l.item_id);
    const brand=offer.brand||null, note=l.note||null;
    const duration=!payModes(L)&&tm.pay==="اعتباری"?offer.credit_months||null:null;
    const details=[offer.model_name&&"مدل: "+offer.model_name,offer.grade&&"گرید: "+offer.grade,L?.question&&offer.answer&&L.question+": "+offer.answer,
      ...(L?.required||[]).filter(k=>["ship","place","deal"].includes(k)&&offer[k]).map(k=>OFFER_LABELS[k]+": "+offer[k])];
    const spec = [...details,l.head ? `نوع قلم: ${l.head}` : null, ...(v.spec || []).map((x) => `${x.k}: ${x.v}`)].filter(Boolean).join("، ").slice(0, 500) || null;
    const q = { unit: v.unit || null, qty: v.qty ?? null, price: l.unavailable ? null : v.price ?? null, dtime: tm.dtime || null, pay: tm.pay || null, invoice: tm.invoice || null, vat: tm.vat || null };
    const ok = l.unavailable ? 0 : canSave(q) ? 1 : 0;
    const unavailable = l.unavailable ? 1 : 0;
    const vals = [spec, q.unit, q.qty, q.price, q.dtime, tm.valid_days != null ? String(tm.valid_days) : null, tm.ship || null, q.invoice, q.pay, q.vat,
      tm.deal || null, tm.place || null, tm.place_other || null, ok, ok, ok ? t : null, unavailable];
    const fromCo = ["deal", "place", "place_other", "ship"].filter((f) => tm[f] != null && T(tm[f]) && !T((declared || {})[f]));
    const filled = [...(brand?["brand"]:[]),...(note?["offer_note"]:[]),...(duration?["credit_months"]:[]),...COLS.filter((f, i) => vals[i] != null && String(vals[i]) !== ""), ...(pj ? ["prices_json"] : [])];
    const src = mergeSrc(have.has(modelKey(l.item_id, l.model_id)) ? have.get(modelKey(l.item_id, l.model_id)).src_json : null,
      { ...stamp(filled.filter((f) => !fromCo.includes(f)), kind, { at: t, ref: `b:${b.id}` }), ...stamp(fromCo.filter((f) => filled.includes(f)), "company", { at: t }) });
    if (have.has(modelKey(l.item_id, l.model_id))) {
      stmts.push(env.DB.prepare(`UPDATE quotes SET discount=NULL, brand=?, offer_note=?, credit_months=?, spec=?, unit=?, qty=?, price=?, dtime=?, valid_days=?, ship=?, invoice=?, pay=?, vat=?, deal=?, place=?, place_other=?, saved=?,
          final=?, final_at=?, low_conf=0, unavailable=?, invoice_src=NULL, source='supplier', origin='supplier', origin_ref=?, src_json=?, prices_json=?, updated_at=? WHERE id=?`)
        .bind(brand,note,duration,...vals, b.id, src, pj, t, have.get(modelKey(l.item_id, l.model_id)).id));
    } else {
      const insertColumns = ["assignment_id", "item_id", "supplier_name", "spec", "unit", "qty", "price", "dtime", "valid_days", "ship", "invoice", "pay", "vat", "deal", "place", "place_other", "saved", "final", "final_at", "low_conf", "unavailable", "source", "origin", "origin_ref", "src_json", "prices_json", "model_id", "model_no", "created_at", "updated_at"];
      const insertValues = [th.assignment_id, l.item_id, th.supplier_name, ...vals.slice(0, 16), 0, unavailable, "supplier", "supplier", b.id, src, pj, l.model_id || 0, l.model_no || 0, t, t];
      insertColumns.push("brand","offer_note","credit_months");insertValues.push(brand,note,duration);
      stmts.push(env.DB.prepare(`INSERT INTO quotes (${insertColumns.join(",")}) VALUES (${insertValues.map(() => "?").join(",")})`).bind(...insertValues));
    }
  }
  if (gen) {
    /* پیش‌فاکتورِ تولیدی (فاز ۴) جای پیش‌فاکتورِ سامانه‌ایِ قبلی را می‌گیرد، نه پیش‌فاکتوری که کارشناس خودش بارگذاری کرده */
    stmts.push(env.DB.prepare(`INSERT INTO proformas (assignment_id,supplier_name,filename,storage_key,mime,size_bytes,source,uploaded_at,item_ids)
      VALUES (?,?,?,?,?,?,'generated',?,?)
      ON CONFLICT(assignment_id,supplier_name) DO UPDATE SET filename=excluded.filename, storage_key=excluded.storage_key, mime=excluded.mime,
        size_bytes=excluded.size_bytes, source='generated', uploaded_at=excluded.uploaded_at, item_ids=excluded.item_ids,
        extracted_json=NULL, extract_state=NULL, extract_at=NULL
      WHERE proformas.source IS NULL OR proformas.source IN ('generated','supplier')`)
      .bind(th.assignment_id, th.supplier_name, gen.name, gen.key, gen.mime, gen.size, t, JSON.stringify(gen.item_ids || lines.map((l) => l.item_id))));
  } else if (ownPf && b.pf_key) {
    stmts.push(env.DB.prepare(`INSERT INTO proformas (assignment_id,supplier_name,filename,storage_key,mime,size_bytes,source,uploaded_at,item_ids)
      VALUES (?,?,?,?,?,?,'supplier',?,?)
      ON CONFLICT(assignment_id,supplier_name) DO UPDATE SET filename=excluded.filename, storage_key=excluded.storage_key, mime=excluded.mime,
        size_bytes=excluded.size_bytes, source='supplier', uploaded_at=excluded.uploaded_at, item_ids=excluded.item_ids,
        extracted_json=NULL, extract_state=NULL, extract_at=NULL`)
      .bind(th.assignment_id, th.supplier_name, b.pf_name, b.pf_key, b.pf_mime, b.pf_size, t, JSON.stringify(lines.map((l) => l.item_id))));
  }
  return stmts;
}

/** همهٔ ردیف‌های جدول تطابق با کلیدِ پذیرششان */
function matchRows(ai) {
  const out = [];
  for (const ln of (ai && ai.lines) || []) for (const row of ln.rows || []) out.push({ key: lineKey(ln.line_id, row), row, line: ln });
  for (const row of (ai && ai.header) || []) out.push({ key: headKey(row), row, line: null });
  return out;
}

/**
 * تیکِ ردیف‌های جدول تطابق: کارشناس قبول می‌کند که پیش‌فاکتور به‌جای درخواست ملاک باشد — هر ردیفِ غیرسبز (⚠️ ⚪ ❌).
 * مقدار همیشه از سند است؛ اگر سند چیزی نگفته، خالی می‌ماند و چیزی از بستهٔ تأمین‌کننده جایش نمی‌نشیند. `all`: همه.
 */
export async function acceptRows(env, ex, bundleId, { keys, on = true, all = false, byAi = false } = {}) {
  const { b, th } = await bundleFor(env, { expert: ex, ai: !!byAi }, bundleId);
  askOnly(th, byAi);
  await watchOnly(env, th, b, byAi);
  if (b.state !== "proforma") throw new HttpError(`این بسته «${BUNDLE_FA[b.state]}» است.`, 409);
  const ai = aiOf(b);
  if (!ai) throw new HttpError("اول «خوانش هوشمند» را بزنید تا جدول تطابق ساخته شود.", 409);
  const acc = parse(b.accept_json, {});
  const rows = matchRows(ai);
  if (all) { for (const x of rows) if (acceptable(x.row)) acc[x.key] = true; }
  else {
    for (const k of Array.isArray(keys) ? keys : [keys]) {
      const x = rows.find((y) => y.key === k);
      if (!x) throw new HttpError("این ردیف در جدول تطابق نیست.", 404);
      if (!acceptable(x.row)) throw new HttpError("این ردیف همین حالا هم با پیش‌فاکتور یکی است.", 422);
      if (on) acc[k] = true; else delete acc[k];
    }
  }
  await env.DB.batch([env.DB.prepare("UPDATE sp_bundles SET accept_json=? WHERE id=?").bind(JSON.stringify(acc), b.id), touchStmt(env, th.id, now())]);
  const r = resolve(ai, acc);
  return { ok: true, accept: acc, ready: r.ready, problems: r.problems, gaps: r.gaps, thread: th };
}

/** نتیجهٔ «بررسی هوشمند» روی بسته ذخیره می‌شود (sp-ai.js مدل را صدا می‌زند) */
export async function aiTarget(env, ex, bundleId) {
  if (!(await pfReadOn(env))) throw new HttpError("«خوانش هوشمند پیش‌فاکتور» در پنل پشتیبانی خاموش است: پیش‌فاکتور را سامانه از فیلدهای تأمین‌کننده می‌سازد و تأیید نهایی با همان مقدارهاست.", 409);
  const { b, th } = await bundleFor(env, { expert: ex }, bundleId);
  askOnly(th, false);
  await watchOnly(env, th, b, false);
  if (b.state !== "proforma" || !b.pf_key) throw new HttpError("خوانش هوشمند فقط بعد از رسیدن پیش‌فاکتور.", 409);
  return { b, th, lines: await bundleLines(env, b.id), terms: termsOf(b) };
}
export async function saveAi(env, target, ai) {
  const { b, th } = target;
  const t = now();
  const rows = matchRows(ai).filter((x) => x.row.gate);
  const n = (s) => rows.filter((x) => x.row.status === s).length;
  const body = ai.readable === false ? `🤖 خوانش هوشمند: پیش‌فاکتور خوانا نبود${ai.reason ? ` (${ai.reason})` : ""}.`
    : ai.ok ? "🤖 خوانش هوشمند: همهٔ لایه‌ها و فیلدهای اجباری با پیش‌فاکتور می‌خوانند ✅"
      : `🤖 خوانش هوشمند: ${[["bad", "فرق دارد ❌"], ["none", "نیامده ⚪"], ["warn", "نامطمئن ⚠️"]].filter(([s]) => n(s)).map(([s, f]) => `${faN(n(s))} ${f}`).join("، ")} — جدول تطابق را ببینید.`;
  const meta = { ev: "ai", bundle: b.id, ok: !!ai.ok };
  /* «note»: یادداشتِ درونیِ کارشناس — تأمین‌کننده نمی‌بیند. خواندنِ تازه، پذیرش‌های قبلی را پاک می‌کند */
  const res = await env.DB.batch([
    env.DB.prepare("UPDATE sp_bundles SET ai_json=?, ai_at=?, accept_json=NULL WHERE id=?").bind(JSON.stringify(ai), t, b.id),
    msgStmt(env, th.id, "e", "note", body, meta, t),
    touchStmt(env, th.id, t),
  ]);
  return { ok: true, ai, msgs: [msgObj(res[1].meta.last_row_id, th.id, "e", "note", body, meta, t)], thread: th };
}

/* ------------------------------------------------------------------ */
/* لینک اتصال کارشناس به بات مکاتبات                                    */
/* ------------------------------------------------------------------ */
/**
 * لینک یک‌بارمصرفِ اتصال به بات مکاتبات. `pending`: پیامک‌های شبیه‌سازی‌شده‌ای که هنوز جایی برای نشان دادن
 * نداشتند (کارشناس بات مکاتبات را وصل نکرده) — با همین لینک نگه داشته و بعد از اتصال نشان داده و پاک می‌شوند.
 */
export async function expertLink(env, exId, pending) {
  const t = now();
  const prev = await env.DB.prepare("SELECT payload FROM sp_links WHERE expert_id=? AND used_at IS NULL AND expires_at>? ORDER BY created_at DESC LIMIT 1").bind(exId, t).first();
  const queue = [...parse(prev && prev.payload, []), ...(pending ? [pending] : [])].slice(-5);
  const token = "e" + randHex(12);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sp_links WHERE expert_id=? OR expires_at<?").bind(exId, t),
    env.DB.prepare("INSERT INTO sp_links (token,expert_id,created_at,expires_at,payload) VALUES (?,?,?,?,?)").bind(token, exId, t, t + 24 * 3600000, queue.length ? JSON.stringify(queue) : null),
  ]);
  const bot = await spBotUser(env);
  return { token, url: botLink(bot, token), bot };
}
