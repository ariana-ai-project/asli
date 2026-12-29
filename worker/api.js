/**
 * سامانهٔ پشتیبانی خرید — API روی Cloudflare (Worker + D1)
 *
 * مسیر:  /tamin-poshtibani/api/*         بایندینگ D1:  env.DB
 * متغیر:  env.MANAGER_CODE  (کد ورود مدیر؛ بدون آن، مسیرهای مدیر ۵۰۳ می‌دهند تا
 *         پنل ارجاع هیچ‌وقت ناخواسته روی اینترنت باز نماند)
 *
 * احراز هویت (ساده، مطابق تصمیم «لیست ثابت کارشناس»):
 *   مدیر    → هدر X-Manager-Code = env.MANAGER_CODE
 *   کارشناس → هدر X-Expert-Code  = کد ورود در جدول experts
 *
 * طرح جدول‌ها در SCHEMA (پایین فایل) است و در اولین فراخوانی هر isolate با
 * CREATE TABLE IF NOT EXISTS اعمال می‌شود؛ نسخهٔ خوانا در
 * backend/tamin-poshtibani/schema.sql نگه داشته شده.
 *
 * نقطهٔ ورود: worker.js تابع route(request, env) را برای /tamin-poshtibani/api/* صدا می‌زند.
 */

import { alertSchedule, jNorm, jValid, jStr, fmtFa } from "./time.js";
import { telegram, esc } from "./telegram.js";
import { storage, storageInfo, storageKey, MAX_BYTES } from "./storage.js";
import { extractProforma, toRial, ExtractError } from "./extract.js";
import { transcribe, writeLetter } from "./letter.js";
import { renderLetter } from "./docx.js";
import { HttpError } from "./http.js";
import { quotePreview } from "./quote-preview.js";
import { DEFAULTS, getSettings, settingsFromRows, managerCode, managerCodeStmt } from "./settings.js";
import { bundleData, readiness, commissionGuard, recordCommission, missingText } from "./bundle.js";
import { FC_DDL, callGuard, callView, startCall, closeEarly, callPhone, offpfIngest, offpfDecide, packageOf } from "./final-call.js";
import { assignmentLogStmt, settingsHistoryStmts, scoresHistoryStmts, deleteQuotes, phoneChannels, setPhoneChannel, itemSearches, withPhoneKeys, backfillSearchKeys } from "./records.js";
import { expertDecision, approveDecision, rejectDecision } from "./decisions.js";
import { historyStatus, vendorList, itemHistory, supplierBuys, itemSeries, ratesWithShares } from "./history.js";
import { CATALOG_DDL, EDITS_DDL, catalogBegin, catalogChunk, catalogFinish, allHeads, guildGroups, guildsOfItems } from "./catalog.js";
import { normalizeItem, confirmNorm, clearNorm, revertEdit } from "./normalize.js";
import { MARKETS, MAX_MARKETS, smartSearch } from "./discovery.js";
import { discoveredFor, gateFor, gateMsg } from "./discovered.js";
import { usageOverview, usageExpert } from "./usage-report.js";
import { commissionHtml, commissionXlsx, XLSX_MIME } from "./sheets.js";
import { renderRequestDoc, requestHtml, REQUEST_CSS } from "./reqdoc.js";
import { SHEET_CSS } from "./xlsx.js";
import { selfTest } from "./selftest.js";
import { statusData, statusBook, seasonData, seasonExperts, reportTeam, putReportTeam, seasonBook, bookPreview, bookFile, reportMeta, BOOK_CSS,
  REQ_HIST_COLS, REQ_HIST_DDL, reqHistValues, reportProjects, projectOf } from "./reports.js";
import { proformaOf, runExtraction, applyExtraction } from "./proforma.js";
import { siteState, siteLogin, putSite, siteSms, siteSmsTest } from "./site.js";
import { handleUpdate, handleTeamUpdate, makeLink, makeTeamLink, ensureTeamWebhook, scheduled, drainOutbox } from "./bot.js";
import { holidayFn, resetHolidayCache, alertStatements, delegateAssignment, reassign, thresholdsByExpert, parseThresholds, rescheduleTeam, dispatchText, seenKb, stateText, TEAM_SIZE_SQL } from "./assign.js";
import { queueStmt } from "./queue.js";
import { missingRequired, INVOICE_DEFAULT, validateQuote, normalizeDtime, toNumber, PER_SUPPLIER, PER_LINE, LABELS as QUOTE_LABELS } from "./quote-rules.js";
import { stamp, mergeSrc, manualStamp, overrides, srcMap, srcView, SRC_FA, QUOTE_EDITS_DDL } from "./quote-src.js";
import { SP_DDL, SP_COLUMNS, spBackfill, itemLocks, sameAsLock, LOCK_MSG, migratePhonesMulti } from "./sp-core.js";
import { spRoute } from "./sp-api.js";
import { receiveSpUpdate, ensureSpWebhook } from "./sp-bot.js";
import { expertOfInit } from "./tg-auth.js";
import { NAV_DDL } from "./tg-nav.js";
import { AI_DDL, aiRoute, aiAdmin, aiHandoff, picksRoute, propsRetime, tplCtx, tplNames, aiReleaseStmts, aiResumeStmts } from "./ai-agent.js";
import { aiOwned, aiQuote, aiQuoteLive, aiQuoteNames, aiQuoteLiveNames, aiAsks, aiResearchLocked, aiRejected, aiRevStmt, AI_LOCK_MSG, AI_QUOTE_MSG, AI_LIVE_MSG, AI_ASK_SQL, AI_OWNED_SQL } from "./ai-lock.js";
import { getRules, coverOf, itemNeeds } from "./ai-rules.js";
import { supportStatus, supportSetup, supportLogin, supportReset, supportChangePass, requireSupport, pubExpert, supportExperts, supportExpert,
  supportActivity, supportThreads, supportThread, commissionList, setCommission } from "./support.js";
import { assistantRoute } from "./expert-assistant.js";
import { DIRECTOR_DDL,directorSession } from "./director-auth.js";
import { directorRoute } from "./director.js";
import { avalKey,voiceRoute } from "./expert-voice.js";
import { SECURE_DDL, withSecureConfig, secureOverview, saveSecureConfigVerified, testSecureService } from "./secure-config.js";
import { LEGAL_AUTH_DDL, listLegalUsers, saveLegalUser } from "./legal-auth.js";
import { VOICE_DDL, resetPass as resetVoicePass } from "./voice-core.js";
import { handleVbUpdate, ensureVbWebhook } from "./voice-bot.js";
import { USD_DDL, usdAdmin } from "./usd.js";
import { CR_DDL, commissionResultGet, commissionResultSave } from "./commission-result.js";
import { RATE_DDL, rateGaps } from "./ai-rates.js";
import { FB_DDL, feedbackStats, feedbackOne, feedbackExport, feedbackSummary } from "./ai-feedback.js";
import { ALARM_DDL, alarmsList, alarmAck, alertContacts, alertContactsSave, raiseAlarm } from "./alarms.js";
import { smsStatus, smsCheck, sendSms } from "./sms.js";
import { RELAY_DDL, relayOn, relayAuth, relaySync, relayStatus, relayBackupSchema, relayBackupRows, relayTestText, relayTestPattern, relayPatterns } from "./relay.js";
import { PUSH_DDL, vapidKeys, pushSubscribe, pushUnsubscribe, pushTo, drainPush, pushStmt } from "./push.js";
import { HELP_DDL, helpHistory, helpAsk, helpClear } from "./help-bot.js";
import { guardEnv } from "./d1-guard.js";
import { GUARD_DDL, ipOf, windowOf, failCountStmt, blockedError, recordFail, guardOpen, codeChangeOpen, codeChangeConflict } from "./auth-guard.js";
import { CR02_DDL } from "./cr-data.js";
import { FM_DDL, FM_COLUMNS, stdList, tplCheck } from "./first-msg.js";
import { TPL_DDL, TPL_COLUMNS, TEMPLATE_TOKENS } from "./templates.js";
import { DOC_DDL } from "./strategy-doc.js";
import { TURN_DDL } from "./turn-engine.js";
import { SUPOVER_DDL } from "./supplier-over.js";
import { crRoute, crSupportRoute } from "./cr-api.js";
import { TENDER_DDL, TENDER_COLUMNS, tenderSettingsGet, tenderSettingsSave, tenderSmsTest, tenderProxy, tenderAccept, tenderPref, tenderLots, tenderReqItems, tenderToRequest, tenderCsv, tenderList, tenderDetail, tenderCreate, tenderUpdate, tenderSchedule, tenderEnd, tenderCancel, tenderInviteAdd, tenderInviteSet, tenderInviteSend,
  tenderPhonePass, tenderBidFix, tenderItems, tenderSuppliers, tenderBook, tenderDiscoverQueue, tenderPublic, tenderSendPass, tenderLogin, tenderLogout, tenderStateOf, tenderRefer, tenderUnrefer,
  tenderBid, tenderFixRequest, tenderMarket } from "./tender.js";
import { getModes, saveModes, itemModes, aiItemFree, aiEndLocked, endLockedOf, MODE_FA } from "./ai-modes.js";
import { cleanLimits, limitsTxt } from "./terms-locks.js";
import { getSup, saveSup, holdOn, SUP_FA, SUP_MIN, SUP_MAX } from "./ai-supervise.js";
import { estimateRun, estimateItem, resetEstimate, EST_PENDING_SQL } from "./estimate.js";
import { reqSize, reqSizeAgg, sizeRulesOf, getSizeRules, saveSizeRules, SIZE_KEY } from "./size.js";
import { STRUCT_DDL, STRUCT_COLUMNS, NORM_OK_SQL, normConfirmed, NEED_NORM_MSG, FROZEN_MSG, suggOf, changeStmt, changesList, changeLog, structDiff, diffLines, withTqLocks } from "./structure.js";
import { MODEL_DDL, modelKey, modelsOfItems, modelById, modelTargets, createExpertModel, updateExpertModel, publishSupplierModel, deleteExpertModel, migrateItemModelScope, migrateSpLineModels } from "./item-models.js";

const PREFIX = "/tamin-poshtibani/api";
const DAY = 86400000;

/* ------------------------------------------------------------------ */
/* ابزارها                                                              */
/* ------------------------------------------------------------------ */
const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra } });
const err = (message, status = 400, extra = {}) => json({ error: message, ...extra }, status);
const now = () => Date.now();
const nrm = (x) => String(x == null ? "" : x).replace(/[ي]/g, "ی").replace(/[ك]/g, "ک").replace(/‌/g, " ").replace(/\s+/g, " ").trim();
const T = (v) => String(v == null ? "" : v).trim();
const num = (v) => { const s = String(v == null ? "" : v).replace(/,/g, "").trim(); if (!s) return null; const n = Number(s); return isNaN(n) ? null : n; };
const int = (v, d = null) => { const n = parseInt(v, 10); return isNaN(n) ? d : n; };

async function readJson(request) {
  try { return await request.json(); } catch (_) { throw new HttpError("بدنهٔ درخواست JSON معتبر نیست.", 400); }
}
/* تعریف در worker/http.js است تا bot.js هم بدون حلقهٔ ایمپورت از آن استفاده کند */

/* ------------------------------------------------------------------ */
/* احراز هویت                                                            */
/* ------------------------------------------------------------------ */
async function requireManager(request, env) {
  const session=request.headers.get("X-Manager-Code");
  if(session?.startsWith("dir_")){await directorSession(env,session);return;}
  /* کد مدیر در دیتابیس است (پنل پشتیبانی)، و تا وقتی نیست env.MANAGER_CODE.
     فاز ۰: از هر شبکه در ۱۵ دقیقه ۲۰ کدِ نادرستِ متفاوت؛ بعد حتی کد درست هم ۴۲۹ (worker/auth-guard.js) */
  const k = `ip:${ipOf(request)}`, win = windowOf();
  const [want, f] = await Promise.all([managerCode(env), failCountStmt(env, k, win).first().catch(() => null)]);
  if (!want) throw new HttpError("کد مدیر تعریف نشده (MANAGER_CODE یا پنل پشتیبانی)؛ پنل مدیر تا آن زمان قفل است.", 503);
  const shut = blockedError((f && f.n) || 0);
  if (shut) throw shut;
  const code = request.headers.get("X-Manager-Code") || "";
  if (code !== want) { await recordFail(env, k, code, { win, what: "کدِ مدیر" }).catch((e) => console.error("auth fail", e && e.message)); throw new HttpError("کد مدیر نادرست است.", 401); }
}
async function requireExpert(request, env) {
  const code = T(request.headers.get("X-Expert-Code"));
  let ex = null;
  if (code) {
    /* همان یک رفت‌وبرگشت: کارشناسِ این کد و شمارِ کدهای نادرستِ این شبکه (worker/auth-guard.js) */
    const k = `ip:${ipOf(request)}`, win = windowOf();
    const [er, fr] = await env.DB.batch([
      env.DB.prepare("SELECT id,name,label,code,active,senior,senior_id,notify_to,team_chat,team_via,alert_stages,alert_thresholds FROM experts WHERE code=?").bind(code),
      failCountStmt(env, k, win)]);
    const shut = blockedError(((fr.results || [])[0] || {}).n || 0);
    if (shut) throw shut;
    ex = (er.results || [])[0] || null;
    if (!ex || !ex.active) {
      await recordFail(env, k, code, { win, what: "کدِ کارشناس" }).catch((e) => console.error("auth fail", e && e.message));
      throw new HttpError("کد کارشناسی معتبر نیست.", 401);
    }
  } else if (request.headers.get("X-TG-Init")) {
    /* مینی‌اپ تلگرام (مهر ۱۴۰۵): پنل کارشناس داخل بات کارشناسان یا بات مکاتبات — initData امضاشدهٔ همان بات
       به‌جای کد ورود؛ کارشناس همانی است که گفت‌وگویش به حسابش گره خورده (worker/tg-auth.js) */
    ex = await expertOfInit(env, request.headers.get("X-TG-Init"));
    if (!ex) throw new HttpError("این حساب تلگرام به هیچ کارشناسی وصل نیست؛ از پنل کارشناس «اتصال به تلگرام» را بزنید.", 401);
  } else throw new HttpError("وارد نشده‌اید.", 401);
  if (!ex || !ex.active) throw new HttpError("کد کارشناسی معتبر نیست.", 401);
  ex.senior = ex.senior ? 1 : 0;
  ex.alert_stages = stageTicks(ex.alert_stages);
  ex.alert_thresholds = parseThresholds(ex.alert_thresholds);
  return ex;
}

/* شش تیکِ مرحله‌ها (JSON آرایهٔ بولی). پیش‌فرض همان سه مرحله‌ای که مدیر تا حالا می‌خواست:
   مشاهده، پیش‌فاکتور، جدول کمیسیون. */
const DEFAULT_STAGES = [true, false, false, false, true, true];
function stageTicks(v) {
  let a = v;
  if (typeof v === "string") { try { a = JSON.parse(v); } catch (_) { a = null; } }
  if (!Array.isArray(a) || a.length !== 6) return DEFAULT_STAGES.slice();
  return a.map(Boolean);
}
/* اعلانِ گوشی: اشتراک به همان کسی بسته می‌شود که با همان نقش وارد است (کارشناس با شناسه، مدیر و پشتیبان ۰) */
const PUSH_HOME = { expert: "expert", manager: "manager", support: "support" };
async function pushWho(request, env, role) {
  if (role === "expert") { const ex = await requireExpert(request, env); return { role, uid: ex.id, name: ex.label || ex.name, first: ex.name }; }
  if (role === "manager") { await requireManager(request, env); return { role, uid: 0 }; }
  if (role === "support") { await requireSupport(request, env); return { role, uid: 0 }; }
  throw new HttpError("نقش نامعتبر است.");
}

/* کارشناس، مدیر یا پشتیبان — دفتر تأمین‌کنندگان و استراتژی (worker/cr-api.js). کارشناس اول، چون پنل کارشناس کد مدیر را هم
   می‌تواند بفرستد و نویسندهٔ نظر باید خودِ کارشناس باشد */
async function whoAll(request, env) {
  if (request.headers.get("X-Support-Token")) { await requireSupport(request, env); return { kind: "support", id: 0, name: "پشتیبانی" }; }
  if (request.headers.get("X-Expert-Code") || request.headers.get("X-TG-Init")) { const ex = await requireExpert(request, env); return { kind: "expert", id: ex.id, name: ex.label || ex.name }; }
  if (request.headers.get("X-Manager-Code")) { await requireManager(request, env); return { kind: "manager", id: 0, name: "مدیر خرید" }; }
  throw new HttpError("وارد نشده‌اید.", 401);
}

/* مدیر یا کارشناس — برای خواندن‌های مشترک */
async function requireAny(request, env) {
  if (request.headers.get("X-Manager-Code")) { await requireManager(request, env); return { role: "manager" }; }
  const ex = await requireExpert(request, env); return { role: "expert", expert: ex };
}

/* ------------------------------------------------------------------ */
/* طرح پایگاه داده — خودکار در اولین فراخوانی                            */
/* ------------------------------------------------------------------ */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS assistant_steps (id INTEGER PRIMARY KEY, expert_id INTEGER NOT NULL, aid INTEGER NOT NULL, item_id INTEGER NOT NULL, kind TEXT NOT NULL, feature TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_assistant_expert ON assistant_steps(expert_id,id);
CREATE TABLE IF NOT EXISTS experts (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, label TEXT, code TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1, speed REAL NOT NULL DEFAULT 1.0, telegram_chat TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS imports (id INTEGER PRIMARY KEY, filename TEXT, imported_at INTEGER NOT NULL, row_count INTEGER, request_count INTEGER, stats_json TEXT);
CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, date TEXT NOT NULL, party TEXT NOT NULL, party_type TEXT, center TEXT, requester TEXT, req_type TEXT, buy_type TEXT, buy_flow TEXT, urgency TEXT, first_import_id INTEGER, last_import_id INTEGER, head_req_type TEXT DEFAULT 'عادی', head_deal_type TEXT DEFAULT 'خرید', head_site TEXT);
CREATE INDEX IF NOT EXISTS ix_requests_date ON requests(date);
CREATE INDEX IF NOT EXISTS ix_requests_party ON requests(party);
CREATE TABLE IF NOT EXISTS assignments (id INTEGER PRIMARY KEY, request_id TEXT NOT NULL, expert_id INTEGER NOT NULL, days INTEGER, dispatched_at INTEGER, viewed_at INTEGER, commission_at INTEGER, created_at INTEGER NOT NULL, UNIQUE(request_id, expert_id));
CREATE INDEX IF NOT EXISTS ix_assign_expert ON assignments(expert_id, dispatched_at);
CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, request_id TEXT NOT NULL, item_key TEXT NOT NULL, line_no INTEGER NOT NULL, code TEXT, title TEXT NOT NULL, spec TEXT, qty REAL, unit TEXT, need_date TEXT, consumer TEXT, note TEXT, src_status TEXT, src_expert TEXT, state TEXT NOT NULL DEFAULT 'open', state_at INTEGER, assignment_id INTEGER, hist_done_at INTEGER, smart_done_at INTEGER, commission_ok INTEGER NOT NULL DEFAULT 0, UNIQUE(request_id, item_key));
CREATE INDEX IF NOT EXISTS ix_items_request ON items(request_id);
CREATE INDEX IF NOT EXISTS ix_items_assign ON items(assignment_id);
CREATE INDEX IF NOT EXISTS ix_items_state ON items(state);
CREATE TABLE IF NOT EXISTS quotes (id INTEGER PRIMARY KEY, assignment_id INTEGER NOT NULL, item_id INTEGER NOT NULL, supplier_name TEXT NOT NULL, supplier_code TEXT, spec TEXT, unit TEXT, qty REAL, price REAL, dtime TEXT, valid_days TEXT, ship TEXT, invoice TEXT, pay TEXT, deal TEXT, place TEXT, place_other TEXT, saved INTEGER NOT NULL DEFAULT 0, final INTEGER NOT NULL DEFAULT 0, low_conf INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_quotes_assign ON quotes(assignment_id);
CREATE TABLE IF NOT EXISTS proformas (id INTEGER PRIMARY KEY, assignment_id INTEGER NOT NULL, supplier_name TEXT NOT NULL, filename TEXT, r2_key TEXT, extracted_json TEXT, uploaded_at INTEGER NOT NULL, UNIQUE(assignment_id, supplier_name));
CREATE TABLE IF NOT EXISTS suppliers (id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT NOT NULL, founded INTEGER, city TEXT, site TEXT, phone TEXT, tel2 TEXT, email TEXT, note TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS supplier_channels (supplier_code TEXT NOT NULL, item_title TEXT NOT NULL, platform TEXT NOT NULL, state TEXT NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL, PRIMARY KEY (supplier_code, item_title, platform));
CREATE TABLE IF NOT EXISTS templates (id INTEGER PRIMARY KEY, expert_id INTEGER, title TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS expert_scores (expert_id INTEGER NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, score INTEGER NOT NULL, PRIMARY KEY (expert_id, kind, key));
CREATE TABLE IF NOT EXISTS weights (kind TEXT NOT NULL, key TEXT NOT NULL, w REAL NOT NULL, PRIMARY KEY (kind, key));
CREATE TABLE IF NOT EXISTS decisions (id INTEGER PRIMARY KEY, assignment_id INTEGER NOT NULL, expert_id INTEGER NOT NULL, action TEXT NOT NULL, payload_json TEXT, requested_at INTEGER NOT NULL, approved_at INTEGER, rejected_at INTEGER);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL, request_id TEXT, item_id INTEGER, payload_json TEXT, delivered_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_events_at ON events(at);
CREATE TABLE IF NOT EXISTS holidays (date_j TEXT PRIMARY KEY, title TEXT, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS alerts (id INTEGER PRIMARY KEY, assignment_id INTEGER NOT NULL, kind TEXT NOT NULL, stage INTEGER NOT NULL DEFAULT -1, fire_at INTEGER NOT NULL, fired_at INTEGER, canceled_at INTEGER, UNIQUE(assignment_id, kind, stage));
CREATE INDEX IF NOT EXISTS ix_alerts_due ON alerts(fire_at) WHERE fired_at IS NULL AND canceled_at IS NULL;
CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY, idem TEXT NOT NULL UNIQUE, channel TEXT NOT NULL, target TEXT NOT NULL, payload_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, last_error TEXT, created_at INTEGER NOT NULL, sent_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_outbox_due ON outbox(next_at) WHERE status='pending';
CREATE TABLE IF NOT EXISTS tg_tokens (token TEXT PRIMARY KEY, expert_id INTEGER NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER);
CREATE TABLE IF NOT EXISTS tg_seen (update_id INTEGER PRIMARY KEY, seen_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tg_uploads (id INTEGER PRIMARY KEY, expert_id INTEGER NOT NULL, chat_id TEXT NOT NULL, message_id INTEGER, file_id TEXT, storage_key TEXT, filename TEXT, mime TEXT, size_bytes INTEGER, state TEXT NOT NULL DEFAULT 'need_request', assignment_id INTEGER, options_json TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, reminded_at INTEGER, done_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_uploads_open ON tg_uploads(expires_at) WHERE done_at IS NULL;
CREATE TABLE IF NOT EXISTS tg_flows (id INTEGER PRIMARY KEY, expert_id INTEGER NOT NULL, chat_id TEXT NOT NULL, kind TEXT NOT NULL, step TEXT NOT NULL, assignment_id INTEGER, message_id INTEGER, data_json TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, done_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_flows_open ON tg_flows(expert_id) WHERE done_at IS NULL;
CREATE TABLE IF NOT EXISTS letters (id INTEGER PRIMARY KEY, assignment_id INTEGER NOT NULL, expert_id INTEGER NOT NULL, voice_key TEXT, voice_secs REAL, transcript TEXT, letter_json TEXT, docx_key TEXT, state TEXT NOT NULL DEFAULT 'need_voice', meta_json TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_letters_asg ON letters(assignment_id);
${REQ_HIST_DDL};
CREATE TABLE IF NOT EXISTS hist_imports (id INTEGER PRIMARY KEY, filename TEXT, imported_at INTEGER NOT NULL, finished_at INTEGER, row_count INTEGER, state TEXT NOT NULL DEFAULT 'loading', stats_json TEXT);
${CATALOG_DDL.join(";\n")};
${EDITS_DDL};
CREATE TABLE IF NOT EXISTS norm_cache (title_n TEXT PRIMARY KEY, result TEXT NOT NULL, model TEXT, cost_usd REAL, created_at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS smart_searches (id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL, assignment_id INTEGER, expert_id INTEGER, params_json TEXT, result_json TEXT, model TEXT, prompt_version TEXT, in_tokens INTEGER, out_tokens INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_smart_item ON smart_searches(item_id);
CREATE TABLE IF NOT EXISTS smart_jobs (id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL, assignment_id INTEGER, expert_id INTEGER NOT NULL, chat_id TEXT NOT NULL, params_json TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'queued', search_id INTEGER, error TEXT, created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_smart_jobs_state ON smart_jobs(state, id);
CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_experts_code ON experts(code);
CREATE TABLE IF NOT EXISTS search_suppliers (id INTEGER PRIMARY KEY, search_id INTEGER NOT NULL, idx INTEGER NOT NULL, item_id INTEGER, assignment_id INTEGER, request_id TEXT, expert_id INTEGER, name TEXT, name_n TEXT, type TEXT, market TEXT, website TEXT, emails_json TEXT, price_text TEXT, price_unit TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_ssup_search ON search_suppliers(search_id);
CREATE INDEX IF NOT EXISTS ix_ssup_name ON search_suppliers(name_n);
CREATE TABLE IF NOT EXISTS supplier_phones (id INTEGER PRIMARY KEY, search_id INTEGER NOT NULL, idx INTEGER NOT NULL, phone TEXT NOT NULL, phone_raw TEXT, supplier_name TEXT, market TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_sphone_phone ON supplier_phones(phone);
CREATE TABLE IF NOT EXISTS phone_channels (phone TEXT PRIMARY KEY, telegram TEXT, whatsapp TEXT, bale TEXT, rubika TEXT, updated_by INTEGER, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS phone_channel_log (id INTEGER PRIMARY KEY, phone TEXT NOT NULL, platform TEXT NOT NULL, state TEXT NOT NULL, prev_state TEXT, expert_id INTEGER, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_pclog_phone ON phone_channel_log(phone, at);
CREATE TABLE IF NOT EXISTS assignment_log (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, action TEXT NOT NULL, request_id TEXT, assignment_id INTEGER, expert_id INTEGER, from_expert_id INTEGER, days INTEGER, deadline_at INTEGER, item_ids_json TEXT, source TEXT, actor TEXT);
CREATE INDEX IF NOT EXISTS ix_alog_req ON assignment_log(request_id, at);
CREATE TABLE IF NOT EXISTS settings_history (id INTEGER PRIMARY KEY, key TEXT NOT NULL, value_json TEXT, prev_json TEXT, at INTEGER NOT NULL, actor TEXT);
CREATE TABLE IF NOT EXISTS scores_history (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, expert_id INTEGER, score_kind TEXT, key TEXT, value REAL, prev REAL, at INTEGER NOT NULL, actor TEXT);
CREATE TABLE IF NOT EXISTS quotes_deleted (id INTEGER PRIMARY KEY, quote_id INTEGER NOT NULL, assignment_id INTEGER, request_id TEXT, item_id INTEGER, supplier_name TEXT, row_json TEXT NOT NULL, deleted_at INTEGER NOT NULL, deleted_by INTEGER, channel TEXT);
CREATE INDEX IF NOT EXISTS ix_qdel_asg ON quotes_deleted(assignment_id);
CREATE TABLE IF NOT EXISTS commission_tables (id INTEGER PRIMARY KEY, assignment_id INTEGER NOT NULL, request_id TEXT, commission_no INTEGER, expert_id INTEGER, at INTEGER NOT NULL, channel TEXT, quote_ids_json TEXT, lines_json TEXT, notes TEXT);
CREATE INDEX IF NOT EXISTS ix_ctab_asg ON commission_tables(assignment_id);
CREATE TABLE IF NOT EXISTS closures (id INTEGER PRIMARY KEY, assignment_id INTEGER NOT NULL, request_id TEXT, expert_id INTEGER, action TEXT NOT NULL, item_ids_json TEXT, closed INTEGER, fully_closed INTEGER, actor TEXT, decision_id INTEGER, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_closures_asg ON closures(assignment_id);
${DIRECTOR_DDL.trim()}
${SP_DDL.trim()}
${MODEL_DDL.trim()}
${NAV_DDL}
${AI_DDL.trim()}
${VOICE_DDL.trim()}
${USD_DDL.trim()}
${CR_DDL.trim()}
${RATE_DDL.trim()}
${FB_DDL.trim()}
${ALARM_DDL.trim()}
${TENDER_DDL.trim()}
${PUSH_DDL.trim()}
${HELP_DDL.trim()}
${STRUCT_DDL.trim()}
${GUARD_DDL.trim()}
${CR02_DDL.trim()}
${FM_DDL};
${TPL_DDL};
${DOC_DDL.trim()}
${TURN_DDL.trim()}
${QUOTE_EDITS_DDL};
${FC_DDL}
${SUPOVER_DDL.trim()}
${RELAY_DDL.trim()}
${SECURE_DDL.trim()}
${LEGAL_AUTH_DDL.trim()}
`;

/* ستون‌هایی که بعد از اولین استقرار اضافه شده‌اند.
   SCHEMA فقط CREATE TABLE IF NOT EXISTS دارد و روی جدول موجود اثری ندارد،
   پس افزودن ستون جدید باید صریح و یک‌بار انجام شود. */
const COLUMN_MIGRATIONS = [
  ["assignments", "deadline_at", "INTEGER"],  /* لحظهٔ پایان مهلت (SLA-02) */
  ["assignments", "budget_h", "REAL"],        /* بودجهٔ مهلت به ساعت کاری */
  ["assignments", "thr_snapshot", "TEXT"],    /* آستانه‌ها در لحظهٔ ارسال (SLA-04) */
  ["proformas", "mime", "TEXT"],
  ["proformas", "size_bytes", "INTEGER"],
  ["proformas", "source", "TEXT"],            /* panel | telegram */
  ["assignments", "notes", "TEXT"],           /* توضیحات کارشناس، پای برگهٔ کمیسیون (CM-03) */
  ["quotes", "source", "TEXT"],               /* panel | telegram | ai — قیمت از کجا آمده */
  ["proformas", "extracted_json", "TEXT"],    /* خروجی خام استخراج مدل (INV-15) */
  ["proformas", "extract_state", "TEXT"],     /* pending | ok | refused | failed */
  ["proformas", "extract_at", "INTEGER"],
  ["quotes", "vat", "TEXT"],                  /* ارزش افزوده: دارد | ندارد (اجباری، انتخابی) */
  ["assignments", "mgr_colors", "TEXT"],      /* عکسِ شش رنگِ پایش، برای تشخیص تغییر (اعلان مدیر) */
  ["assignments", "mgr_seen_at", "INTEGER"],  /* مدیر خاتمه را دید — از میز کارش می‌رود */
  ["decisions", "note", "TEXT"],              /* دلیلِ ردِ مدیر (یا مسیرِ تأیید) */
  /* «کد قلم جدید» قالب قبلی فایل سوابق. دیگر خوانده نمی‌شود: ساختار قلم حالا از فهرست اقلام
     (کد راهکاران) یا نرمال‌سازیِ تأییدشده (items.norm_json) می‌آید — worker/history.js:resolveScope */
  ["items", "hist_code", "TEXT"],
  /* جستجوی هوشمند: مصرف واقعی و هزینهٔ هر اجرا (worker/discovery.js:runCost) */
  ["smart_searches", "cache_read", "INTEGER"],
  ["smart_searches", "cache_write", "INTEGER"],
  ["smart_searches", "searches", "INTEGER"],
  ["smart_searches", "fetches", "INTEGER"],
  ["smart_searches", "cost_usd", "REAL"],
  /* «manual» یعنی نوع فاکتور را کارشناس خودش گذاشته؛ خواندن پیش‌فاکتور فقط پیش‌فرض را عوض می‌کند */
  ["quotes", "invoice_src", "TEXT"],
  ["proformas", "item_ids", "TEXT"],          /* JSON: پیش‌فاکتور فقط برای همین اقلام (بات)؛ خالی = همه */
  ["tg_flows", "asked_at", "INTEGER"],        /* آخرین باری که این گفت‌وگو از کارشناس چیزی پرسید */
  ["tg_uploads", "asked_at", "INTEGER"],
  /* شمارهٔ ترتیبی جدول کمیسیون (کد فرم TSA-PS-FO-n) — یک بار، هنگام اولین تولید (bundle.js:markCommission) */
  ["assignments", "commission_no", "INTEGER"],
  ["assignments", "closed_at", "INTEGER"],        /* همهٔ اقلام بسته شد (decisions.js) */
  /* کلید قلمِ هر جستجو، تا جستجوهای همان قلم در درخواست دیگر پیدا شوند (records.js:itemSearches) */
  ["smart_searches", "item_code", "TEXT"],
  ["smart_searches", "hist_code", "TEXT"],
  ["smart_searches", "title_n", "TEXT"],
  ["smart_searches", "request_id", "TEXT"],
  /* خط استعلام از کجا آمد (history | smart | manual | proforma) و شناسهٔ جستجو اگر از جستجو آمد */
  ["quotes", "origin", "TEXT"],
  ["quotes", "origin_ref", "INTEGER"],
  ["quotes", "final_at", "INTEGER"],              /* لحظهٔ تیک «تأیید نهایی» */
  ["quotes", "commission_at", "INTEGER"],         /* در آخرین جدول کمیسیونِ ساخته‌شده بود */
  ["quotes", "src_json", "TEXT"],                 /* منبعِ هر خانه (quote-src.js): دستی، بستهٔ پنل یا مذاکرهٔ هوشمند، خوانشِ پیش‌فاکتور، … */
  ["quotes", "prices_json", "TEXT"],
  ["quotes", "brand", "TEXT"], ["quotes", "offer_note", "TEXT"], ["quotes", "credit_months", "INTEGER"],
  ["quotes", "discount", "INTEGER"],
  ["experts", "phone", "TEXT"],                    /* «📨 فراخوانِ پیش‌فاکتورِ رسمی»: پیامکِ «شمارهٔ تأمین‌کننده نیست» به همراهِ کارشناس (پنل پشتیبانی) */              /* «قیمتِ نقدی و اعتباری»: {cash, c1, c2, r1, r2} — price همان قیمتِ اصلی */
  /* تیم کارشناسی (تصمیم مدیر، شهریور ۱۴۰۵): کارشناس ارشد، سرپرستِ هر کارشناس، مقصد اعلان‌های پایش
     (manager | senior)، گروه تلگرامِ تیمِ کارشناس ارشد، و مرحله‌هایی که او اعلانشان را می‌خواهد */
  ["experts", "senior", "INTEGER"],
  ["experts", "senior_id", "INTEGER"],
  ["experts", "notify_to", "TEXT"],
  ["experts", "team_chat", "TEXT"],
  ["experts", "alert_stages", "TEXT"],
  /* ستون‌های تازهٔ خروجی راهکاران (شهریور ۱۴۰۵) — برای برگهٔ درخواست خرید و بایگانی */
  ["requests", "supply_unit", "TEXT"],           /* واحد رمز/تامین */
  ["requests", "item_type", "TEXT"],             /* نوع قلم (کالا / خدمت) */
  ["requests", "basis_type", "TEXT"],            /* نوع مبنا */
  ["requests", "basis_no", "TEXT"],              /* شماره مبنا */
  ["requests", "contract_kind", "TEXT"],         /* نوع الگو سند قراردادی */
  ["requests", "contract_no", "TEXT"],           /* شماره قرارداد/تفاهم نامه */
  ["items", "quote_deadline", "TEXT"],           /* مهلت استعلام (ستون فایل) */
  ["items", "currency", "TEXT"],
  ["items", "fee", "REAL"],                      /* فی */
  ["items", "amount", "REAL"],                   /* مبلغ */
  /* (شهریور ۱۴۰۵) آستانه‌های پایشی که کارشناس ارشد برای کارشناسان تیمش می‌گذارد (JSON شش‌تایی)،
     و اینکه گفت‌وگوی اعلان تیمش با کدام بات است: «team» = بات Supply Senior، خالی = گروهِ بات اصلی */
  ["experts", "alert_thresholds", "TEXT"],
  ["experts", "team_via", "TEXT"],
  /* پیامِ صف با کدام بات برود: خالی = بات کارشناسان و کانال مدیر، «team» = بات تیمیِ کارشناسان ارشد */
  ["outbox", "bot", "TEXT"],
  /* آخرین باری که پایش رنگ‌ها این ارجاع را سنجید — تا همهٔ ارجاع‌های باز به نوبت سنجیده شوند (manager.js) */
  ["assignments", "watch_at", "INTEGER"],
  /* (مهر ۱۴۰۵) «نرمال‌سازی اقلام»: ساختاری که کارشناس برای قلم تأیید کرده — نوع قلم، لایه‌های ویژگی
     و نرخ‌های تبدیلی که عوض کرده (worker/normalize.js). «بررسی سوابق» بر همین جستجو می‌کند. */
  ["items", "norm_json", "TEXT"],
  ["items", "norm_at", "INTEGER"],
  /* (مهر ۱۴۰۵) پنل تأمین‌کننده: کد افزایشیِ قلم، پذیرش‌های جدول تطابق، پیامکِ منتظرِ اتصالِ بات مکاتبات (sp-core.js) */
  ...SP_COLUMNS,
  ...TENDER_COLUMNS,
  /* (فاز ۲ پنل پشتیبانی) «پرسش از کارشناس»: سؤالِ کارشناس هوشمند، زمانش و پاسخِ کارشناس (ai-lock.js) */
  ["ai_threads", "ask_json", "TEXT"],
  ["ai_runs", "handover_at", "INTEGER"],     /* فاز ۳: مهلتِ حدِ استعلام گذشت و کار به کارشناس واگذار شد (ai-rules.js) */
  ["ai_runs", "review_json", "TEXT"],        /* فاز ۳: تحویلِ کارشناس هوشمند در پنل پشتیبانی — {state: new|ok|rejected, …} */
  /* طرح «خرید هوشمند، کارشناس ناظر» فاز ۱: پیشنهادِ سامانه، انجمادِ ساختار با سپردن به کارشناس هوشمند (worker/structure.js) */
  ...STRUCT_COLUMNS,
  /* فاز ۴ب: تیکِ «🤖 هوشمند»ِ مدیر روی ارجاع (NULL: پیش از فاز ۴ب، یعنی روشن) با توضیحِ برداشتنش، و قلمِ «انجام دستی» که مدیر
     تأیید کرده (worker/ai-modes.js، decisions.js) */
  ["assignments", "ai_on", "INTEGER"],
  ["requests", "ai_req", "INTEGER"],
  ["assignments", "ai_note", "TEXT"],
  ["assignments", "ai_set_at", "INTEGER"],
  ["assignments", "ai_set_by", "TEXT"],
  ["items", "ai_off", "INTEGER"],
  ["items", "ai_off_at", "INTEGER"],
  /* فاز ۴ب گام ۲: «🎯 فهرست دعوت»ِ هر قلم (worker/ai-picks.js) و «🚀 شروع»ش */
  ["items", "pick_json", "TEXT"],
  ["items", "ai_start_at", "INTEGER"],
  ["items", "ai_start_by", "TEXT"],
  /* فاز ۴ب گام ۳: «📋 شرایط خرید»ِ هر قلم با 🔒/🔓 (worker/terms-locks.js) */
  ["items", "terms_json", "TEXT"],
  /* فاز ۴ب گام ۴: «👁 حالت تأیید» — تیکِ مدیر روی ارجاع، حالتِ هر قلم و تنظیماتِ کارشناس (worker/ai-supervise.js) */
  ["assignments", "sup_on", "INTEGER"],
  ["assignments", "sup_set_at", "INTEGER"],
  ["items", "sup_on", "INTEGER"],
  ["items", "sup_at", "INTEGER"],
  ["items", "sup_by", "TEXT"],
  ["experts", "sup_json", "TEXT"],
  /* «⏱ با مهلت» (مهر ۱۴۰۵): مهلتِ ارسالِ خودکارِ هر پیشنهاد (worker/ai-agent.js:propsDue) */
  ["ai_props", "due_at", "INTEGER"],
  /* «جعبه‌های نقد» (worker/critique.js): کدهای جعبه، آرایهٔ JSON — شمردنی در «⭐ ارزیابی ربات» */
  ["ai_rates", "boxes", "TEXT"],
  ["ai_props", "boxes", "TEXT"],
  ["ai_feedback", "boxes", "TEXT"],
  /* برچسبِ اندازهٔ درخواست (مهر ۱۴۰۵): برآوردِ قیمت واحدِ هر قلم به ریالِ امروز، منشأش و زمانش (worker/estimate.js) — est_at خالی = در صف */
  ["items", "est_unit_rial", "REAL"],
  ["items", "est_src", "TEXT"],
  ["items", "est_at", "INTEGER"],
  /* برچسبِ اندازه در لحظهٔ جدول کمیسیون (bundle.js:commissionSize) */
  ["assignments", "size_cm", "TEXT"],
  /* موجِ دومِ دعوتِ کارشناس هوشمند (ai-agent.js:aiWaves): لحظهٔ گامِ بعد؛ ۰ = بی موج */
  ["items", "wave_due", "INTEGER"],
  /* تیکِ «🤖 هوشمند / ✋ دستی»ِ پشتیبانی همان لحظه در پنل کارشناس (مهر ۱۴۰۵): نسخهٔ تکلیفِ درخواست‌های کارشناس (ai-lock.js:aiRevStmt — پنل‌ها
     از /sp/x/inbox می‌فهمند) و لحظهٔ «✋ دستی» شدن (گفت‌وگویی که کارشناس بعد از آن خودش پیش برد، با «🤖» دستِ خودش می‌ماند — ai-agent.js:aiModeSet) */
  ["ai_agents", "rev", "INTEGER NOT NULL DEFAULT 0"],
  ["ai_agents", "off_at", "INTEGER"],
  /* «📚 قالب‌های پیام» (مهر ۱۴۰۵): «فعال»ِ قالبِ کارشناس در گزینه‌های «✉️ پیام اول» (پیش‌فرض ۱) و علتِ ردیفِ متفاوت (first-msg.js) */
  ...TPL_COLUMNS,
  ...FM_COLUMNS,
  /* ایتا در بررسیِ پیام‌رسان‌های هر شماره (آبان ۱۴۰۵، records.js:PLATFORMS) */
  ["phone_channels", "eitaa", "TEXT"],
  ["quotes", "model_id", "INTEGER NOT NULL DEFAULT 0"],
  ["quotes", "model_no", "INTEGER NOT NULL DEFAULT 0"],
  ["quotes", "unavailable", "INTEGER NOT NULL DEFAULT 0"],
  ["item_models", "request_id", "TEXT"],
];

/* تغییر نام ستون. `r2_key` وقتی نوشته شد که قرار بود فایل‌ها در R2 بنشینند؛
   R2 روی این حساب فعال نیست و انبار فایل پشت یک آداپتور رفت، پس نام عمومی‌تر
   درست‌تر است. جدول هنوز خالی است، پس تغییر نام بی‌خطر است. */
const COLUMN_RENAMES = [["proformas", "r2_key", "storage_key"]];

/* جدول‌های پیاده‌سازی‌های قبلیِ سوابق که دیگر هیچ کدی نمی‌خواندشان؛ اگر بمانند فقط
   فضای D1 را می‌گیرند و آدم را سرِ خواندنِ طرح دیتابیس گمراه می‌کنند.
   `purchase_history` (قالب قبلی سوابق، با شاخص تعدیلِ درون هر ردیف؛ جایش purchases و
   فهرست اقلام است — worker/catalog.js) در ۲ مهر ۱۴۰۵ دستی حذف و مصرفش اندازه گرفته شد:
   DROP یک جدول ۷۰٬۸۲۵ ردیفی با ۴ ایندکس فقط ۵ «ردیف نوشته‌شده» از سهمیهٔ روزانه برد (نه به
   ازای هر ردیف)، و حجم دیتابیس از ۵۶٫۷ به ۲۶٫۶ مگابایت رسید. این‌جا هست تا دیتابیسِ دیگری
   (نسخهٔ محلی، بازیابی) هم پاکش کند. */
/* voice_notes: متن‌های ذخیره‌شدهٔ «حالتِ صوت» (مهر ۱۴۰۵). کاربر خواست هیچ متنی جدا ذخیره نشود — جدول حذف شد؛ پیش از
   حذف در تولید خالی بود (۰ ردیف). */
const DROPPED_TABLES = ["supply_history", "history_batches", "purchase_history", "voice_notes"];

/* کارشناسان اولیه — همان config.js؛ اینجا تکرار شده تا سرور به فایل استاتیک وابسته نباشد.
   بعد از اولین اجرا، منبعِ حقیقت جدول experts است (مدیر می‌تواند فعال/غیرفعال کند). */
const SEED_EXPERTS = [
  ["1140", "سالار کوشاری", "آقای سالار کوشاری"], ["1141", "امیرحسین کریم خان", "آقای کریمخانی"],
  ["1142", "سید حمید رسولی طاهر", "آقای رسولی"], ["1143", "حسین احسانی", "آقای احسانی"],
  ["1144", "ارسلان کوشاری", "آقای ارسلان کوشاری"], ["1145", "ابوذر بهمنی", "آقای بهمنی"],
  ["1146", "مریم محمودی اصل زاده", "خانم محمودی"], ["1147", "مهدی طراوتی", "آقای طراوتی"],
  ["1148", "زهرا خوانساری ورکانه", "خانم خوانساری"], ["1150", "مهدی شیری آغول بیک", "آقای شیری"],
  ["1151", "امید آقا موسی طهرانی", "آقای طهرانی"], ["1152", "کامران بخشی سولا", "آقای بخشی"],
  ["1153", "عادل حیدری", "آقای حیدری"], ["1154", "خشایار حقیقی حشمتی مفرد", "آقای خشایار حقیقی"],
  ["1155", "محمدهادی درجزی دولق", "آقای درجزی"], ["1156", "بهروز سهرابی", "آقای سهرابی"],
];


/* اثر انگشتِ طرح: هر تغییری در SCHEMA، ستون‌های افزوده، تغییرنام‌ها یا جدول‌های حذفی این عدد را
   عوض می‌کند. isolate تازه (که در سایت کم‌ترافیک زیاد پیش می‌آید) اول فقط همین را از counters
   می‌خواند؛ اگر همان بود طرح از قبل اعمال شده و ~۲۰ رفت‌وبرگشتِ CREATE/PRAGMA به D1 — که هر
   درخواستِ سرد تا حالا می‌پرداخت — لازم نیست. استقرارِ نسخهٔ تازه با طرحِ تازه، یک بار مسیر کامل را می‌رود. */
/*
 * نمایه‌های بودجهٔ خواندنِ D1 (مهر ۱۴۰۵): سقفِ رایگان روزی ۵ میلیون ردیف است و هر بار که پر شد علتش کوئریِ پرتکراری بود
 * که کلِ یک جدولِ بزرگ را می‌خواند. این‌ها حاصلِ backend/tamin-poshtibani/tests/d1-budget.test.mjs و گزارشِ نقشهٔ اجرای کلِ
 * تست‌هاست: نظرسنجیِ پنل‌ها (میز، کارتابل، هشدارها، مناقصهٔ زنده)، Cronِ هر دقیقه، پیام‌ها و تب «گزارش‌ها»ی پشتیبانی با
 * نمایه بخوانند. بعد از ستون‌های مهاجرت ساخته می‌شوند (mgr_seen_at، norm_at، src_request، … همان‌جا اضافه شده‌اند) و در
 * SCHEMA_FP اند، پس روی پایگاهِ موجود فقط یک بار. هر کدام جدا (ستونِ نبود ← بقیه بی‌اثر نمی‌مانند).
 */
const READ_INDEXES = [
  /* میز: «ارسال‌شده در ۳۰ روز و دیده‌نشده» — فقط همان ردیف‌ها، با request_id (پوشا) */
  "CREATE INDEX IF NOT EXISTS ix_asg_unseen ON assignments(dispatched_at, request_id) WHERE mgr_seen_at IS NULL",
  "CREATE INDEX IF NOT EXISTS ix_asg_viewed ON assignments(viewed_at)",
  "CREATE INDEX IF NOT EXISTS ix_dec_asg ON decisions(assignment_id)",
  "CREATE INDEX IF NOT EXISTS ix_dec_open ON decisions(id) WHERE approved_at IS NULL AND rejected_at IS NULL",
  "CREATE INDEX IF NOT EXISTS ix_alarms_open_m ON alarms(at) WHERE ack_m IS NULL",
  "CREATE INDEX IF NOT EXISTS ix_alarms_open_s ON alarms(at) WHERE ack_s IS NULL",
  "CREATE INDEX IF NOT EXISTS ix_tjobs_tender ON tender_jobs(tender_id, id)",
  "CREATE INDEX IF NOT EXISTS ix_tjobs_state ON tender_jobs(state, id)",
  "CREATE INDEX IF NOT EXISTS ix_tenders_grp ON tenders(grp)",
  "CREATE INDEX IF NOT EXISTS ix_tenders_upd ON tenders(updated_at)",
  "CREATE INDEX IF NOT EXISTS ix_tenders_src ON tenders(src_request)",
  "CREATE INDEX IF NOT EXISTS ix_im_request_item ON item_models(request_id, item_id, model_no)",
  "CREATE INDEX IF NOT EXISTS ix_spl_thread ON sp_lines(thread_id)",
  "CREATE INDEX IF NOT EXISTS ix_spl_item ON sp_lines(item_id)",
  "CREATE INDEX IF NOT EXISTS ix_spl_bundle ON sp_lines(bundle_id)",
  "CREATE INDEX IF NOT EXISTS ix_spth_asg ON sp_threads(assignment_id)",
  "CREATE INDEX IF NOT EXISTS ix_spth_last ON sp_threads(last_at)",
  "CREATE INDEX IF NOT EXISTS ix_spsms_phone ON sp_sms(phone_id, kind, at)",
  "CREATE INDEX IF NOT EXISTS ix_spsms_thread ON sp_sms(thread_id)",
  "CREATE INDEX IF NOT EXISTS ix_spsms_at ON sp_sms(at)",
  "CREATE INDEX IF NOT EXISTS ix_spf_thread ON sp_files(thread_id)",
  "CREATE INDEX IF NOT EXISTS ix_sptg_expert ON sp_tg(expert_id)",
  "CREATE INDEX IF NOT EXISTS ix_sptg_phone ON sp_tg(phone_id)",
  "CREATE INDEX IF NOT EXISTS ix_splink_expert ON sp_links(expert_id)",
  "CREATE INDEX IF NOT EXISTS ix_aiprops_run ON ai_props(run_id, state)",
  /* «⏱ با مهلت»: Cronِ هر دقیقه فقط پیشنهادهای معطلِ سررسیده را می‌خواند */
  "CREATE INDEX IF NOT EXISTS ix_aiprops_due ON ai_props(due_at) WHERE state='pending'",
  "CREATE INDEX IF NOT EXISTS ix_aicalls_run ON ai_calls(run_id)",
  "CREATE INDEX IF NOT EXISTS ix_letters_expert ON letters(expert_id, id)",
  "CREATE INDEX IF NOT EXISTS ix_suppliers_name ON suppliers(name)",
  "CREATE INDEX IF NOT EXISTS ix_alog_at ON assignment_log(at)",
  "CREATE INDEX IF NOT EXISTS ix_items_hist ON items(hist_done_at)",
  "CREATE INDEX IF NOT EXISTS ix_items_norm ON items(norm_at)",
  /* صفِ برآوردِ قیمت (worker/estimate.js): فقط اقلامِ بازِ برآوردنشده */
  `CREATE INDEX IF NOT EXISTS ix_items_estq ON items(id) WHERE ${EST_PENDING_SQL}`,
  /* برآوردِ Cron سوابقِ فعال را می‌خواهد (catalog.js:activeImport) */
  "CREATE INDEX IF NOT EXISTS ix_himp_state ON hist_imports(state, id)",
  "CREATE INDEX IF NOT EXISTS ix_items_wave ON items(wave_due) WHERE wave_due>0",
  "CREATE INDEX IF NOT EXISTS ix_smart_at ON smart_searches(created_at)",
  "CREATE INDEX IF NOT EXISTS ix_quotes_at ON quotes(created_at)",
  "CREATE INDEX IF NOT EXISTS ix_quotes_final ON quotes(final_at)",
  "CREATE INDEX IF NOT EXISTS ix_pf_at ON proformas(uploaded_at)",
  "CREATE INDEX IF NOT EXISTS ix_spm_at ON sp_msgs(at)",
];
const SCHEMA_FP = (() => {
  const s = SCHEMA + JSON.stringify([COLUMN_MIGRATIONS, COLUMN_RENAMES, DROPPED_TABLES, READ_INDEXES]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0) * 1000 + (s.length % 1000);
})();
let schemaReady = false;
async function ensureSchema(env) {
  if (schemaReady) return;
  if (!env.DB) throw new HttpError("بایندینگ D1 با نام DB روی این پروژه ست نشده است.", 503);
  let existing = false;
  try {
    const fp = await env.DB.prepare("SELECT value FROM counters WHERE key='schema_fp'").first();
    existing = !!fp;
    if (fp && Number(fp.value) === SCHEMA_FP) { schemaReady = true; return; }
  } catch (e) {
    /* دیتابیس تازه — جدول counters هنوز ساخته نشده؛ مسیر کامل. هر خطای دیگر (مثل سقف روزانهٔ D1) همان‌جا برمی‌گردد:
       مهر ۱۴۰۵ در ساعت‌های قفلِ سقف خواندن، هر درخواست ~۱۰۰ دستور CREATE می‌فرستاد (۵۳۷ هزار کوئری در یک روز) */
    if (!/no such table/i.test(String((e && e.message) || e))) throw e;
  }
  await env.DB.exec(SCHEMA.trim().split("\n").filter(Boolean).join("\n"));
  for (const t of DROPPED_TABLES) await env.DB.exec(`DROP TABLE IF EXISTS ${t};`);
  await migrateColumns(env);
  await migrateItemModelScope(env);
  await migrateSpLineModels(env);
  /* یک شماره برای چند تأمین‌کننده (آبان ۱۴۰۵) — یک بار */
  await migratePhonesMulti(env).catch((e) => console.error("migratePhonesMulti", e && e.message));
  for (const sql of READ_INDEXES) await env.DB.exec(sql).catch((e) => console.error("read index", sql.slice(27, 60), e && e.message));
  /* قلم‌های پنل تأمین‌کننده که پیش از ستونِ «no» ساخته شدند، به ترتیب کد می‌گیرند */
  await spBackfill(env).catch((e) => console.error("spBackfill", e && e.message));
  /* جستجوهای پیش از ستون‌های کلید قلم؛ اگر نشد، فقط جستجوهای قبلی دیرتر پیدا می‌شوند */
  await backfillSearchKeys(env).catch((e) => console.error("backfillSearchKeys", e && e.message));
  const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM experts").first();
  if (!c || !c.n) {
    const t = now();
    await env.DB.batch(SEED_EXPERTS.map(([code, name, label]) =>
      env.DB.prepare("INSERT OR IGNORE INTO experts (code,name,label,active,speed,created_at) VALUES (?,?,?,1,1.0,?)").bind(code, nrm(name), label, t)));
  }
  /* کدهای ورود چهاررقمی و کد مدیر در دیتابیس — یک بار روی هر دیتابیس */
  await migrateCodes4(env, existing).catch((e) => console.error("migrateCodes4", e && e.message));
  /* آبان ۱۴۰۵: پیش‌فرضِ دستی برای همهٔ درخواست‌ها (فقط دیتابیسِ موجود؛ یک بار) */
  await migrateAiOptIn(env, existing).catch((e) => console.error("migrateAiOptIn", e && e.message));
  /* گفت‌وگوها و اجراهای یتیمِ درخواست‌های حذف‌شده — یک بار */
  await cleanOrphans(env).catch((e) => console.error("cleanOrphans", e && e.message));
  await env.DB.prepare("INSERT INTO counters (key,value) VALUES ('schema_fp',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(SCHEMA_FP).run();
  schemaReady = true;
}

/* ------------------------------------------------------------------ */
/* تنظیمات                                                              */
/* ------------------------------------------------------------------ */
/* ستون‌های افزوده‌شده را روی جدول‌های موجود اعمال می‌کند. یک PRAGMA برای هر جدول
   و فقط در صورت نبودِ ستون یک ALTER — پس روی دیتابیس به‌روز عملاً یک کوئری است. */
async function migrateColumns(env) {
  const byTable = new Map();
  for (const [t, c, ty] of COLUMN_MIGRATIONS) { if (!byTable.has(t)) byTable.set(t, []); byTable.get(t).push([c, ty]); }
  for (const [t] of COLUMN_RENAMES) if (!byTable.has(t)) byTable.set(t, []);
  for (const [table, cols] of byTable) {
    const have = new Set(((await env.DB.prepare(`PRAGMA table_info(${table})`).all()).results || []).map((r) => r.name));
    const work = cols.filter(([c]) => !have.has(c)).map(([c, ty]) => env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${c} ${ty}`));
    for (const [t, from, to] of COLUMN_RENAMES) {
      if (t === table && have.has(from) && !have.has(to)) work.push(env.DB.prepare(`ALTER TABLE ${table} RENAME COLUMN ${from} TO ${to}`));
    }
    if (work.length) await env.DB.batch(work);
  }
}

/* تعطیلات، زمان‌بندی هشدارها، تغییر کارشناس و آستانه‌های مؤثر در worker/assign.js اند —
   بات تلگرام («ارجاع به تیم» از تلگرامِ کارشناس ارشد) هم همان‌ها را صدا می‌زند. */

/**
 * حذف درخواست‌ها و هر چیزی که به آن‌ها آویزان است.
 *
 * `ids = null` یعنی همه — میز از نو.
 *
 * ترتیب مهم است: اول کلیدهای فایل جمع می‌شوند (پیش‌فاکتورها و نامه‌ها)، بعد
 * ردیف‌های دیتابیس می‌روند، و در آخر فایل‌ها از انبار پاک می‌شوند. اگر حذفِ
 * فایل شکست بخورد، دیتابیس تمیز است و فقط چند فایل یتیم می‌ماند — که از
 * حالتِ عکسش (ردیفی که به فایلِ نبوده اشاره می‌کند) خیلی بهتر است.
 */
/* پیشوندِ کلیدهای صف که بعدش شناسهٔ ارجاع می‌آید: dispatch/stage/over (bot.js)، over-mgr/over-team (هشدار پایان مهلت)،
   mgr/team (پایش رنگ‌ها، manager.js)، closed/closed-team (خاتمه)، partial (خاتمهٔ جزئی)، state (تعلیق/توقف/…) */
const OUTBOX_PREFIXES = ["dispatch", "stage", "over", "over-mgr", "over-team", "mgr", "team", "closed", "closed-team", "partial", "state"];
async function deleteRequests(env, ids) {
  const where = ids ? `IN (${ids.map(() => "?").join(",")})` : "IS NOT NULL";
  const args = ids || [];
  const inAsg = `SELECT id FROM assignments WHERE request_id ${where}`;

  const before = await env.DB.prepare(`SELECT COUNT(*) AS n FROM requests WHERE id ${where}`).bind(...args).first();
  if (!before || !before.n) return { ok: true, requests: 0, files: 0 };

  /* گفت‌وگوهای تأمین‌کننده و اجرای کارشناس هوشمندِ همین ارجاع‌ها (مهر ۱۴۰۵): پیش‌تر می‌ماندند و چون شناسهٔ ارجاع و قلم دوباره
     استفاده می‌شود، درخواستِ تازه‌ای که همان شناسه را می‌گرفت گفت‌وگوهای قدیمی و «قفلِ فرستاده‌شده»ی اقلامِ قدیمی را به ارث می‌برد */
  const thr = ((await env.DB.prepare(`SELECT id FROM sp_threads WHERE assignment_id IN (${inAsg})`).bind(...args).all()).results || []).map((r) => r.id);
  const runs = ((await env.DB.prepare(`SELECT id FROM ai_runs WHERE assignment_id IN (${inAsg})`).bind(...args).all()).results || []).map((r) => r.id);
  const keys = [
    ...await spRunKeys(env, thr, runs),
    ...((await env.DB.prepare(`SELECT storage_key AS k FROM proformas WHERE assignment_id IN (${inAsg}) AND storage_key IS NOT NULL`).bind(...args).all()).results || []),
    ...((await env.DB.prepare(`SELECT docx_key AS k FROM letters WHERE assignment_id IN (${inAsg}) AND docx_key IS NOT NULL`).bind(...args).all()).results || []),
    ...((await env.DB.prepare(`SELECT voice_key AS k FROM letters WHERE assignment_id IN (${inAsg}) AND voice_key IS NOT NULL`).bind(...args).all()).results || []),
  ].map((r) => r.k).filter(Boolean);

  const t = now();
  await purgeThreads(env, thr, runs);
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM quotes WHERE assignment_id IN (${inAsg})`).bind(...args),
    env.DB.prepare(`DELETE FROM proformas WHERE assignment_id IN (${inAsg})`).bind(...args),
    env.DB.prepare(`DELETE FROM letters WHERE assignment_id IN (${inAsg})`).bind(...args),
    /* پیامِ در صفِ تصمیم‌ها (dec:<تصمیم>:…) پیش از خودِ تصمیم‌ها، چون کلیدش شناسهٔ تصمیم است نه ارجاع */
    env.DB.prepare(`DELETE FROM outbox WHERE status='pending' AND EXISTS (SELECT 1 FROM decisions d WHERE d.assignment_id IN (${inAsg})
      AND outbox.idem LIKE 'dec:' || d.id || ':%')`).bind(...args),
    env.DB.prepare(`DELETE FROM decisions WHERE assignment_id IN (${inAsg})`).bind(...args),
    env.DB.prepare(`DELETE FROM alerts WHERE assignment_id IN (${inAsg})`).bind(...args),
    env.DB.prepare(`DELETE FROM tg_uploads WHERE assignment_id IN (${inAsg})`).bind(...args),
    env.DB.prepare(`DELETE FROM tg_flows WHERE assignment_id IN (${inAsg})`).bind(...args),
    /* اعلان‌های در صف برای ارجاع‌های حذف‌شده نباید بعداً فرستاده شوند؛ فرستاده‌شده‌ها تاریخچه‌اند و می‌مانند.
       همهٔ کلیدهایی که با شناسهٔ ارجاع شروع می‌شوند: <پیشوند>:<ارجاع>:… (و شکلِ قدیمیِ بی‌دنباله‌شان).
       با OR، نه جدولی از UNION ALL: D1 «SELECTِ مرکب» با این‌همه جزء را نمی‌پذیرد. */
    env.DB.prepare(`DELETE FROM outbox WHERE status='pending' AND EXISTS (SELECT 1 FROM assignments a WHERE a.request_id ${where}
      AND (${OUTBOX_PREFIXES.map((p) => `outbox.idem LIKE '${p}:' || a.id || ':%'`).join(" OR ")}
        OR outbox.idem IN ('dispatch:' || a.id, 'over:' || a.id, 'over-mgr:' || a.id)))`).bind(...args),
    /* جستجوهای هوشمندِ اقلامِ حذف‌شده می‌مانند (با کد و عنوان قلم دوباره پیدا می‌شوند) ولی از شناسهٔ قلم جدا
       می‌شوند: شناسهٔ قلم دوباره استفاده می‌شود و جستجوی قدیمی روی قلمِ تازهٔ بی‌ربط «همین قلم» دیده می‌شد */
    env.DB.prepare(`UPDATE smart_searches SET item_id=0 WHERE item_id IN (SELECT id FROM items WHERE request_id ${where})`).bind(...args),
    env.DB.prepare(`DELETE FROM smart_jobs WHERE state='queued' AND item_id IN (SELECT id FROM items WHERE request_id ${where})`).bind(...args),
    /* نتیجهٔ کمیسیون و پیام‌های تشکرِ همان اقلام (commission-result.js) — شناسهٔ قلمِ حذف‌شده دوباره داده می‌شود */
    env.DB.prepare(`DELETE FROM commission_notes WHERE item_id IN (SELECT id FROM items WHERE request_id ${where})`).bind(...args),
    env.DB.prepare(`DELETE FROM commission_results WHERE item_id IN (SELECT id FROM items WHERE request_id ${where})`).bind(...args),
    /* انتخاب‌ها و علت‌های «✉️ پیام اول» — شناسهٔ ارجاع دوباره داده می‌شود و ارجاعِ تازه نباید قالب و علتِ قدیمی را به ارث ببرد */
    env.DB.prepare(`DELETE FROM fm_choice WHERE assignment_id IN (${inAsg})`).bind(...args),
    env.DB.prepare(`DELETE FROM item_models WHERE request_id ${where}`).bind(...args),
    env.DB.prepare(`DELETE FROM items WHERE request_id ${where}`).bind(...args),
    env.DB.prepare(`DELETE FROM assignments WHERE request_id ${where}`).bind(...args),
    env.DB.prepare(`DELETE FROM events WHERE request_id ${where}`).bind(...args),
    /* ثبت‌های هر درخواست هم با خودش می‌روند — شناسهٔ ارجاع بعد از پاک‌کردن میز دوباره استفاده می‌شود */
    ...["assignment_log", "quotes_deleted", "commission_tables", "closures", "item_changes", "search_suppliers"].map((tb) => env.DB.prepare(`DELETE FROM ${tb} WHERE request_id ${where}`).bind(...args)),
    env.DB.prepare(`UPDATE tg_nav SET aid=NULL WHERE aid IN (${inAsg})`).bind(...args),
    /* بایگانیِ گزارش‌ها هم — درخواستِ آزمایشیِ پاک‌شده نباید در گزارش سه‌ماهه بماند. فقط همان‌هایی که روی میز بودند:
       درخواستِ بستهٔ سال‌های پیش که هیچ‌وقت روی میز نیامده با «پاک کردن همه» نمی‌رود، و درخواستِ واقعی با ورود بعدی برمی‌گردد */
    env.DB.prepare(`DELETE FROM req_hist WHERE id IN (SELECT id FROM requests WHERE id ${where})`).bind(...args),
    env.DB.prepare(`DELETE FROM requests WHERE id ${where}`).bind(...args),
    /* پاک‌کردن میز خودش یک رویداد است و باید در تاریخچه بماند */
    env.DB.prepare("INSERT INTO events (at,actor,kind,request_id,payload_json) VALUES (?,?,?,?,?)")
      .bind(t, "manager", "delete", null, JSON.stringify({ requests: before.n, all: !ids, ids: ids ? ids.slice(0, 20) : null })),
  ]);

  const store = storage(env);
  let files = 0;
  if (store) for (const k of keys) { try { await store.remove(k); files++; } catch (_) { /* یتیم می‌ماند، ولی دیتابیس تمیز است */ } }
  return { ok: true, requests: before.n, files };
}

/** کلیدهای انبارِ فایل‌های گفت‌وگو (پیوست‌ها، پیش‌فاکتورِ بسته‌ها، پروندهٔ مذاکره) — پیش از پاک کردنِ ردیف‌ها */
async function spRunKeys(env, thr, runs) {
  const out = [];
  for (let i = 0; i < thr.length; i += 80) {
    const p = thr.slice(i, i + 80), q = p.map(() => "?").join(",");
    out.push(...((await env.DB.prepare(`SELECT skey AS k FROM sp_files WHERE thread_id IN (${q}) AND skey IS NOT NULL`).bind(...p).all()).results || []));
    out.push(...((await env.DB.prepare(`SELECT pf_key AS k FROM sp_bundles WHERE thread_id IN (${q}) AND pf_key IS NOT NULL`).bind(...p).all()).results || []));
  }
  for (let i = 0; i < runs.length; i += 80) {
    const p = runs.slice(i, i + 80);
    out.push(...((await env.DB.prepare(`SELECT md_key AS k FROM ai_runs WHERE id IN (${p.map(() => "?").join(",")}) AND md_key IS NOT NULL`).bind(...p).all()).results || []));
  }
  return out;
}
/** گفت‌وگوهای تأمین‌کننده (و هرچه به آن‌ها بسته است) و اجراهای کارشناس هوشمند را پاک می‌کند. هزینهٔ مدل (ai_calls) برای گزارشِ
    هزینه می‌ماند ولی از اجرا و گفت‌وگو جدا می‌شود؛ پیامک‌های فرستاده‌شده هم می‌مانند (بی گفت‌وگو) */
async function purgeThreads(env, thr, runs) {
  const stmts = [];
  for (let i = 0; i < thr.length; i += 80) {
    const p = thr.slice(i, i + 80), q = p.map(() => "?").join(",");
    for (const sql of [`DELETE FROM ai_props WHERE thread_id IN (${q})`, `DELETE FROM ai_threads WHERE thread_id IN (${q})`, `UPDATE ai_calls SET thread_id=NULL WHERE thread_id IN (${q})`,
      `DELETE FROM ai_log WHERE thread_id IN (${q})`, `DELETE FROM sp_files WHERE thread_id IN (${q})`, `DELETE FROM sp_msgs WHERE thread_id IN (${q})`,
      `DELETE FROM sp_line_history WHERE thread_id IN (${q})`, `DELETE FROM sp_bundles WHERE thread_id IN (${q})`, `DELETE FROM sp_lines WHERE thread_id IN (${q})`, `UPDATE sp_sms SET thread_id=NULL WHERE thread_id IN (${q})`,
      `UPDATE sp_tg SET focus=NULL, flow_json=NULL WHERE focus IN (${q})`, `DELETE FROM cr_turns WHERE thread_id IN (${q})`, `DELETE FROM cr_facts WHERE thread_id IN (${q})`,
      `DELETE FROM sp_threads WHERE id IN (${q})`]) stmts.push(env.DB.prepare(sql).bind(...p));
  }
  for (let i = 0; i < runs.length; i += 80) {
    const p = runs.slice(i, i + 80), q = p.map(() => "?").join(",");
    for (const sql of [`DELETE FROM ai_props WHERE run_id IN (${q})`, `DELETE FROM ai_threads WHERE run_id IN (${q})`, `DELETE FROM ai_log WHERE run_id IN (${q})`,
      `UPDATE ai_calls SET run_id=NULL WHERE run_id IN (${q})`, `DELETE FROM ai_runs WHERE id IN (${q})`]) stmts.push(env.DB.prepare(sql).bind(...p));
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
}
/**
 * پاک‌سازیِ یک‌باره (مهر ۱۴۰۵): گفت‌وگو و اجرای کارشناس هوشمندی که درخواستش پیش‌تر حذف شده و ردیف‌هایش مانده بودند — یتیم:
 * ارجاعش نیست، یا شناسه‌اش حالا مالِ درخواستِ دیگری است (request_id فرق دارد). سابقهٔ تغییرِ ساختار و تأمین‌کنندگانِ جستجو که
 * قلمشان دیگر همان قلم نیست هم. با کلیدِ settings.orphans1 فقط یک بار.
 */
export async function cleanOrphans(env) {
  if (await env.DB.prepare("SELECT 1 FROM settings WHERE key='orphans1'").first()) return null;
  const thr = ((await env.DB.prepare(`SELECT t.id FROM sp_threads t LEFT JOIN assignments a ON a.id=t.assignment_id
    WHERE a.id IS NULL OR (t.request_id IS NOT NULL AND a.request_id <> t.request_id)`).all()).results || []).map((r) => r.id);
  const runs = ((await env.DB.prepare(`SELECT r.id FROM ai_runs r LEFT JOIN assignments a ON a.id=r.assignment_id
    WHERE a.id IS NULL OR (r.request_id IS NOT NULL AND a.request_id <> r.request_id)`).all()).results || []).map((r) => r.id);
  const keys = (await spRunKeys(env, thr, runs)).map((r) => r.k).filter(Boolean);
  await purgeThreads(env, thr, runs);
  const t = now();
  const res = await env.DB.batch([
    env.DB.prepare(`DELETE FROM item_changes WHERE request_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM items i WHERE i.id=item_changes.item_id AND i.request_id=item_changes.request_id)`),
    env.DB.prepare(`DELETE FROM search_suppliers WHERE request_id IS NOT NULL AND item_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM items i WHERE i.id=search_suppliers.item_id AND i.request_id=search_suppliers.request_id)`),
    env.DB.prepare("INSERT INTO settings (key,value,updated_at) VALUES ('orphans1',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
      .bind(JSON.stringify({ at: t, threads: thr.length, runs: runs.length }), t),
  ]);
  const store = storage(env);
  if (store) for (const k of keys.slice(0, 40)) { try { await store.remove(k); } catch (_) { /* یتیمِ انبار؛ بی‌ضرر */ } }
  return { threads: thr.length, runs: runs.length, changes: (res[0].meta && res[0].meta.changes) || 0 };
}

/* ------------------------------------------------------------------ */
/* استخراج پیش‌فاکتور                                                    */
/* ------------------------------------------------------------------ */

async function putSettings(env, patch) {
  const t = now(); const stmts = [];
  /* sizeRules فقط از پنل پشتیبانی (PUT /support/size-rules) */
  const known = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => k in DEFAULTS && k !== SIZE_KEY));
  /* هر تغییرِ آستانه‌ها و ضرایب ارجاع/مهلت هوشمند با مقدار قبلی در تاریخچه می‌ماند */
  stmts.push(...await settingsHistoryStmts(env, known, "manager"));
  for (const [k, v] of Object.entries(known)) {
    stmts.push(env.DB.prepare("INSERT INTO settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at").bind(k, JSON.stringify(v), t));
  }
  if (stmts.length) await env.DB.batch(stmts);
  return getSettings(env);
}

/* ------------------------------------------------------------------ */
/* رویداد / صف اعلان                                                     */
/* ------------------------------------------------------------------ */
function ev(env, actor, kind, request_id, item_id, payload) {
  return env.DB.prepare("INSERT INTO events (at,actor,kind,request_id,item_id,payload_json) VALUES (?,?,?,?,?,?)")
    .bind(now(), actor, kind, request_id || null, item_id || null, payload ? JSON.stringify(payload) : null);
}

/**
 * قفلِ «کارشناس هوشمند» (فاز ۲ پنل پشتیبانی، ai-lock.js): ارجاعی که دستِ اوست، برای کارشناس — نه مدیر و نه پشتیبانی — قفل
 * است؛ بررسی سوابق، جستجوی هوشمند، ساختار قلم، جدول کمیسیون و نامه را خودش انجام می‌دهد. who: {expert} یا {role: "expert"}.
 * kind «research» (سوابق، جستجو، ساختار): بعد از «واگذاری» (فاز ۳ — مهلتِ حدِ استعلام گذشت) برای کارشناس باز است؛ جدول و
 * نامه (بی kind) تا پایانِ کارِ کارشناس هوشمند قفل می‌مانند — فقط اگر کاری هست یا قلمی هنوز به او می‌رسد (ai-modes.js:aiEndLocked).
 */
async function aiGuard(env, who, assignmentId, kind, item) {
  if (!who || !(who.expert || who.role === "expert") || !assignmentId) return;
  const o = await aiOwned(env, assignmentId);
  /* فاز ۴ب: قلمِ دستیِ کارشناس — «انجام دستی»ِ تأییدشده، بیرون از کارِ کارشناس هوشمند، یا از نوعِ «مستقیم» (ai-modes.js) */
  if (o && item && (kind === "research" || kind === "norm") && await aiItemFree(env, o, item)) return;
  /* «norm» (طرح «خرید هوشمند» فاز ۱): ساختارِ قلم کارِ خودِ کارشناس است، پیش از سپردن (کارِ «pending») هم — فقط کارِ زندهٔ
     کارشناس هوشمند (پیش از واگذاری) قفلش می‌کند؛ قلمِ سپرده‌شده را انجماد (frozenGuard) هم نگه می‌دارد */
  /* فاز ۴ب گام ۲: در روالِ تازه (flow 2) ساختار و سوابق و جستجو کارِ خودِ کارشناس است — قلمِ سپرده‌شده را frozenGuard نگه می‌دارد */
  const locked = kind === "norm" ? !!o && !!o.run_id && o.flow !== 2 && !o.handover : kind === "research" ? aiResearchLocked(o) : await aiEndLocked(env, o, assignmentId);
  if (locked) throw new HttpError(AI_LOCK_MSG, 423, { ai_locked: true });
}
/** ساختارِ قلمِ سپرده‌شده به کارشناس هوشمند تا کار دستِ اوست منجمد است (worker/structure.js) */
async function frozenGuard(env, it) {
  if (it && it.frozen_at && await aiOwned(env, it.aid)) throw new HttpError(FROZEN_MSG(it.frozen_at), 409, { frozen: true });
}
const actorOf = (who) => (who && who.expert ? `expert:${who.expert.id}` : "manager");
/** خطِ استعلامی که کارشناس هوشمند ساخته (یا از گفت‌وگوی او آمده) — برای کارشناس دست‌نخوردنی */
async function aiQuoteGuard(env, q) {
  if (await aiQuote(env, q)) throw new HttpError(AI_QUOTE_MSG, 423, { ai_locked: true });
}
/** خطی که کارشناس هوشمند همین حالا رویش مذاکره می‌کند — مقدارهایش تا پایانِ مذاکره یا «🚨 باز کردن» دستی عوض نمی‌شود */
async function aiLiveGuard(env, q) {
  if (await aiQuoteLive(env, q)) throw new HttpError(AI_LIVE_MSG, 423, { ai_locked: true, live: true });
}

/* ------------------------------------------------------------------ */
/* بارگذاری اکسل                                                         */
/* ------------------------------------------------------------------ */
async function importBegin(env, body) {
  const r = await env.DB.prepare("INSERT INTO imports (filename,imported_at,row_count,request_count,stats_json) VALUES (?,?,?,?,?)")
    .bind(T(body.filename) || null, now(), int(body.stats && body.stats.rows), int(body.stats && body.stats.requests), body.stats ? JSON.stringify(body.stats) : null).run();
  return { import_id: r.meta.last_row_id };
}

/* بایگانیِ درخواست‌ها برای گزارش‌ها (import.js:TP.requestSummaries): یک ردیفِ خلاصه برای هر درخواستِ فایل،
   باز و بسته. فقط ردیفی نوشته می‌شود که تازه است یا اثرانگشتش عوض شده — بار اول ۲۰ هزار نوشتن، بعد روزانه
   چند ده؛ خواندنِ اثرانگشت‌ها ارزان است (سقف نوشتن ۱۰۰ هزار در روز، خواندن ۵ میلیون). پنل اول همهٔ
   اثرانگشت‌ها را می‌گیرد (historyFingerprints) و فقط ردیف‌های عوض‌شده را می‌فرستد؛ سرور باز هم می‌سنجد. */
async function historyFingerprints(env) {
  const rows = (await env.DB.prepare("SELECT id, fp FROM req_hist").all()).results || [];
  return { fp: Object.fromEntries(rows.map((r) => [r.id, r.fp])) };
}
async function importHistory(env, body) {
  const rows = (Array.isArray(body.rows) ? body.rows : []).filter((r) => r && T(r.id) && T(r.date) && T(r.fp));
  if (rows.length > 1000) throw new HttpError("هر دسته حداکثر ۱۰۰۰ درخواست.");
  const have = new Map();
  for (let i = 0; i < rows.length; i += 90) {
    const part = rows.slice(i, i + 90).map((r) => T(r.id));
    ((await env.DB.prepare(`SELECT id, fp FROM req_hist WHERE id IN (${part.map(() => "?").join(",")})`).bind(...part).all()).results || []).forEach((x) => have.set(x.id, x.fp));
  }
  const todo = rows.filter((r) => have.get(T(r.id)) !== T(r.fp));
  const t = now(), cols = [...REQ_HIST_COLS, "updated_at"];
  const up = cols.filter((c) => c !== "id").map((c) => `${c}=excluded.${c}`).join(",");
  /* ۱۹ ستون: ۵ ردیف در هر دستور زیرِ سقفِ ۱۰۰ پارامترِ D1 */
  const stmts = [];
  for (let i = 0; i < todo.length; i += 5) {
    const part = todo.slice(i, i + 5), args = [];
    for (const r of part) args.push(...reqHistValues({ ...r, id: T(r.id), fp: T(r.fp) }), t);
    stmts.push(env.DB.prepare(`INSERT INTO req_hist (${cols.join(",")}) VALUES ${part.map(() => `(${cols.map(() => "?").join(",")})`).join(",")} ON CONFLICT(id) DO UPDATE SET ${up}`).bind(...args));
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  return { received: rows.length, written: todo.length, same: rows.length - todo.length };
}

/* یک دستهٔ درخواست‌های باز: درج/به‌روزرسانی درخواست و اقلام.
   کلید قلم: (request_id, code, line_no) — راهکاران ممکن است یک کد را چند بار در یک درخواست
   بیاورد، پس code تنها کافی نیست؛ line_no ترتیب همان فایل است. */
async function importChunk(env, body) {
  const importId = int(body.import_id); if (!importId) throw new HttpError("import_id لازم است.");
  const reqs = Array.isArray(body.requests) ? body.requests : [];
  const t = now();
  const stmts = [];
  let newRequests = 0, newItems = 0, closedSkipped = 0;
  const ids = reqs.map((r) => T(r.id)).filter(Boolean);
  const existing = new Set();
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    const rs = (await env.DB.prepare(`SELECT id FROM requests WHERE id IN (${part.map(() => "?").join(",")})`).bind(...part).all()).results || [];
    rs.forEach((x) => existing.add(x.id));
  }
  for (const r of reqs) {
    const id = T(r.id); if (!id) continue;
    if (!existing.has(id)) newRequests++;
    stmts.push(env.DB.prepare(`INSERT INTO requests (id,date,party,party_type,center,requester,req_type,buy_type,buy_flow,urgency,first_import_id,last_import_id,
        supply_unit,item_type,basis_type,basis_no,contract_kind,contract_no)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET date=excluded.date, party=excluded.party, party_type=excluded.party_type, center=excluded.center,
        requester=excluded.requester, req_type=excluded.req_type, buy_type=excluded.buy_type, buy_flow=excluded.buy_flow, urgency=excluded.urgency, last_import_id=excluded.last_import_id,
        supply_unit=COALESCE(excluded.supply_unit, requests.supply_unit), item_type=COALESCE(excluded.item_type, requests.item_type),
        basis_type=COALESCE(excluded.basis_type, requests.basis_type), basis_no=COALESCE(excluded.basis_no, requests.basis_no),
        contract_kind=COALESCE(excluded.contract_kind, requests.contract_kind), contract_no=COALESCE(excluded.contract_no, requests.contract_no)`)
      .bind(id, T(r.date), T(r.party), T(r.partyType) || null, T(r.center) || null, T(r.requester) || null, T(r.reqType) || null, T(r.buyType) || null, T(r.buyFlow) || null, T(r.urgency) || null, importId, importId,
        T(r.supplyUnit) || null, T(r.itemType) || null, T(r.basisType) || null, T(r.basisNo) || null, T(r.contractKind) || null, T(r.contractNo) || null));
    /* کلید قلم = عنوانِ نرمال‌شده (+ شمارنده برای عنوان تکراری در همان درخواست).
       خروجی روزانهٔ راهکاران کد قلم ندارد و خروجی کامل دارد؛ کلیدِ عنوانی در هر دو یکی است
       و بارگذاری دوباره (یا هر دو فرمت پشت‌سرهم) قلم را تکرار نمی‌کند. */
    const seen = new Map();
    for (const it of r.items || []) {
      const base = nrm(it.title) || ("line" + int(it.lineNo, 1));
      const n = seen.get(base) || 0; seen.set(base, n + 1);
      const key = n ? `${base}#${n}` : base;

      /* قلمی که در راهکاران «بسته شده» است وارد پنل نمی‌شود.
         اگر سامانه از قبل داردش، فقط وضعیتِ فایل روی همان ردیف می‌نشیند تا در
         گام finish به مدیر پیشنهادِ بستن برود؛ اگر ندارد، اصلاً ساخته نمی‌شود.
         (کلید همچنان برای همهٔ سطرها ساخته می‌شود — ترتیبِ فایل باید حفظ شود،
         وگرنه با افتادنِ یک سطر، کلیدِ قلم‌های هم‌نامِ بعدی جابه‌جا می‌شود.) */
      if (it.state === "closed") {
        stmts.push(env.DB.prepare("UPDATE items SET src_status=? WHERE request_id=? AND item_key=?")
          .bind(T(it.srcStatus) || null, id, key));
        closedSkipped++;
        continue;
      }

      /* وضعیت راهکاران فقط برای قلمِ تازه اعمال می‌شود؛ برای قلم موجود، state سامانه دست‌نخورده می‌ماند
         و اختلاف در مرحلهٔ finish به‌عنوان پیشنهاد به مدیر برمی‌گردد (ملاک فایل جدید است، اعمال با تأیید).
         ستون‌هایی که فایل روزانه ندارد (کد، مشخصه، تاریخ نیاز، …) با COALESCE از فایل کامل قبلی حفظ می‌شوند. */
      stmts.push(env.DB.prepare(`INSERT INTO items (request_id,item_key,line_no,code,title,spec,qty,unit,need_date,consumer,note,src_status,src_expert,state,state_at,quote_deadline,currency,fee,amount)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(request_id,item_key) DO UPDATE SET line_no=excluded.line_no, title=excluded.title,
          code=COALESCE(excluded.code, items.code), spec=COALESCE(excluded.spec, items.spec), qty=excluded.qty, unit=excluded.unit,
          need_date=COALESCE(excluded.need_date, items.need_date), consumer=COALESCE(excluded.consumer, items.consumer), note=COALESCE(excluded.note, items.note),
          src_status=excluded.src_status, src_expert=COALESCE(excluded.src_expert, items.src_expert),
          quote_deadline=COALESCE(excluded.quote_deadline, items.quote_deadline), currency=COALESCE(excluded.currency, items.currency),
          fee=COALESCE(excluded.fee, items.fee), amount=COALESCE(excluded.amount, items.amount)`)
        .bind(id, key, int(it.lineNo, 1), T(it.code) || null, T(it.title), T(it.spec) || null, num(it.qty), T(it.unit) || null, T(it.needDate) || null,
          T(it.consumer) || null, T(it.note) || null, T(it.srcStatus) || null, T(it.srcExpert) || null, ["open", "hold", "stop", "closed"].includes(it.state) ? it.state : "open", t,
          T(it.quoteDeadline) || null, T(it.currency) || null, num(it.fee), num(it.amount)));
      newItems++;
    }
  }
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  return { ok: true, requests: reqs.length, newRequests, itemsUpserted: newItems, closedSkipped };
}

/* پایان بارگذاری: پیشنهادها برای تأیید مدیر */
async function importFinish(env, body) {
  const importId = int(body.import_id); if (!importId) throw new HttpError("import_id لازم است.");
  const closedIds = Array.isArray(body.closedIds) ? body.closedIds.map(T).filter(Boolean) : [];
  const out = { closeCandidates: [], reopenCandidates: [], stateDrift: [], expertDrift: [] };

  /* ۱) در سامانه باز ولی در راهکاران کاملاً بسته/متوقف */
  for (let i = 0; i < closedIds.length; i += 90) {
    const part = closedIds.slice(i, i + 90);
    const rs = (await env.DB.prepare(`SELECT i.request_id, COUNT(*) AS n, MAX(e.name) AS expert
      FROM items i LEFT JOIN assignments a ON a.id=i.assignment_id LEFT JOIN experts e ON e.id=a.expert_id
      WHERE i.state IN ('open','hold') AND i.request_id IN (${part.map(() => "?").join(",")}) GROUP BY i.request_id`).bind(...part).all()).results || [];
    out.closeCandidates.push(...rs);
  }
  /* ۲) قلم‌هایی که وضعیت راهکاران‌شان با state سامانه نمی‌خواند (در همین بارگذاری به‌روز شده‌اند) */
  const drift = (await env.DB.prepare(`SELECT i.id, i.request_id, i.title, i.src_status, i.state, e.name AS expert
      FROM items i JOIN requests r ON r.id=i.request_id LEFT JOIN assignments a ON a.id=i.assignment_id LEFT JOIN experts e ON e.id=a.expert_id
      WHERE r.last_import_id=? AND (
        (i.src_status IN ('بسته شده') AND i.state<>'closed') OR (i.src_status='متوقف شده' AND i.state<>'stop') OR
        (i.src_status='معلق' AND i.state<>'hold') OR (i.src_status IN ('ثبت شده','تایید شده','در جریان','بررسی مجدد') AND i.state IN ('closed','stop')))
      LIMIT 500`).bind(importId).all()).results || [];
  out.stateDrift = drift;
  /* ۳) کارشناسِ فایل با کارشناسِ ارجاع‌شده در سامانه فرق دارد */
  const ed = (await env.DB.prepare(`SELECT i.id, i.request_id, i.title, i.src_expert, e.name AS expert
      FROM items i JOIN requests r ON r.id=i.request_id JOIN assignments a ON a.id=i.assignment_id JOIN experts e ON e.id=a.expert_id
      WHERE r.last_import_id=? AND i.src_expert IS NOT NULL AND i.src_expert<>'' LIMIT 500`).bind(importId).all()).results || [];
  out.expertDrift = ed.filter((x) => nrm(x.src_expert) !== nrm(x.expert));
  await env.DB.batch([ev(env, "manager", "import", null, null, { import_id: importId, closeCandidates: out.closeCandidates.length, stateDrift: out.stateDrift.length, expertDrift: out.expertDrift.length })]);
  return out;
}

/* اعمال تأییدشده‌ها */
async function importApply(env, body) {
  const t = now(); const stmts = [];
  for (const rid of (body.closeRequests || []).map(T).filter(Boolean)) {
    stmts.push(env.DB.prepare("UPDATE items SET state='closed', state_at=? WHERE request_id=? AND state IN ('open','hold')").bind(t, rid));
    stmts.push(ev(env, "manager", "close", rid, null, { source: "import" }));
  }
  for (const it of body.items || []) {
    const id = int(it.id), st = it.state; if (!id || !["open", "hold", "stop", "closed"].includes(st)) continue;
    stmts.push(env.DB.prepare("UPDATE items SET state=?, state_at=? WHERE id=?").bind(st, t, id));
    stmts.push(ev(env, "manager", st, null, id, { source: "import" }));
  }
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* میز ارجاع مدیر                                                        */
/* ------------------------------------------------------------------ */
/* پارامترها:
   from   = تاریخ شمسی yyyy/mm/dd — فقط درخواست‌های از این تاریخ (بازهٔ میز؛ مقایسهٔ متنی روی تاریخ صفرپَد)
   id     = جستجوی مستقیم یک شماره درخواست، خارج از بازه و فارغ از باز/بسته
   limit/offset = صفحه‌بندی برای بازه‌های بزرگ؛ total برای نمایش «n از m» برمی‌گردد
   scope  = open (پیش‌فرض: قلم باز دارد یا در ۳۰ روز اخیر ارسال شده) | all */
async function desk(env, url) {
  const from = T(url.searchParams.get("from")), id = T(url.searchParams.get("id"));
  const scope = url.searchParams.get("scope") || "open";
  const limit = Math.min(1000, Math.max(20, int(url.searchParams.get("limit"), 300)));
  const offset = Math.max(0, int(url.searchParams.get("offset"), 0));
  const conds = [], args = [];
  /* درخواستِ زنده همیشه هست؛ درخواستِ بسته تا وقتی مدیر «مشاهده کردم» را
     نزده (یا سی روز نگذشته) از میز کار بیرون نمی‌رود. */
  const scopeSql = "r.id IN (SELECT request_id FROM items WHERE state IN ('open','hold')"
    + " UNION ALL SELECT request_id FROM assignments WHERE dispatched_at > ? AND mgr_seen_at IS NULL)";   /* ALL: بی ادغامِ مرتب، هر طرف با نمایهٔ خودش (IN تکراری را خودش کنار می‌گذارد) */
  if (id) { conds.push("r.id=?"); args.push(id); }
  else {
    if (scope !== "all") { conds.push(scopeSql); args.push(now() - 30 * DAY); }
    if (from) { conds.push("r.date >= ?"); args.push(from); }
  }
  const where = conds.length ? conds.join(" AND ") : "1=1";
  /* سرعت: همهٔ خواندن‌های مستقلِ میز در یک batch — یک رفت‌وبرگشت به D1 به‌جای ۶ تا ۱۲ رفت‌وبرگشتِ
     پشت‌سرهم. هر رفت‌وبرگشت وقتی Worker و دیتابیس در یک منطقه نباشند ده‌ها تا صدها میلی‌ثانیه است.
     with=all: امتیازها و تصمیم‌های در انتظار هم در همین پاسخ (پنل مدیر قبلاً سه درخواست می‌فرستاد). */
  const withAll = url.searchParams.get("with") === "all";
  const allArgs = scope !== "all" ? [now() - 30 * DAY] : [];
  const first = [
    env.DB.prepare(`SELECT COUNT(*) AS n FROM requests r WHERE ${where}`).bind(...args),
    // all_total: همان شمارش بدون فیلتر تاریخ — تا وقتی بازهٔ انتخابی خالی است، پنل به‌جای
    // «فایلی بارگذاری نشده» بگوید درخواست‌ها در تاریخ‌های قدیمی‌تر هستند
    env.DB.prepare(`SELECT COUNT(*) AS n FROM requests r WHERE ${from && !id ? (scope !== "all" ? scopeSql : "1=1") : where}`).bind(...(from && !id ? allArgs : args)),
    env.DB.prepare(`SELECT r.*, im.imported_at AS imported_at FROM requests r LEFT JOIN imports im ON im.id=r.first_import_id WHERE ${where} ORDER BY r.date DESC, r.id DESC LIMIT ? OFFSET ?`).bind(...args, limit, offset),
    listExpertsStmt(env),
    env.DB.prepare("SELECT key,value FROM settings"),
    /* فاز ۴ب: کارشناس‌هایی که کارشناس هوشمندشان روشن است — فقط برای آن‌ها تیکِ «🤖 هوشمند» در ارجاع هست (تصمیم ۱۵) */
    env.DB.prepare("SELECT expert_id FROM ai_agents WHERE mode='on'"),
    ...(withAll ? [
      env.DB.prepare("SELECT * FROM expert_scores"), env.DB.prepare("SELECT * FROM weights"),
      /* هشدارهای دیده‌نشدهٔ مدیر (worker/alarms.js) — نوارِ بالای میز */
      env.DB.prepare("SELECT a.id, a.at, a.kind, a.title, a.body, a.request_id, a.thread_id, e.label AS expert FROM alarms a LEFT JOIN experts e ON e.id=a.expert_id WHERE a.ack_m IS NULL ORDER BY a.at DESC LIMIT 20"),
      env.DB.prepare("SELECT d.*, e.name AS expert_name, a.request_id FROM decisions d JOIN experts e ON e.id=d.expert_id JOIN assignments a ON a.id=d.assignment_id WHERE d.approved_at IS NULL AND d.rejected_at IS NULL ORDER BY d.requested_at"),
    ] : []),
  ];
  const [cnt, allCnt, reqRes, expRes, setRes, aiRes, scRes, wRes, almRes, decRes] = await env.DB.batch(first);
  const total = (cnt.results[0] || {}).n || 0, all_total = (allCnt.results[0] || {}).n || total;
  const reqs = reqRes.results || [];
  const extra = {
    limit, offset, total, all_total,
    experts: expertRows(expRes.results || []),
    settings: settingsFromRows(setRes.results || []),
    ai_experts: (aiRes.results || []).map((r) => r.expert_id),
    /* آبان ۱۴۰۵: پیش‌فرضِ دستی — «🤖» روی هر درخواست انتخابِ مدیر است (aiOptIn) */
    ai_opt_in: (setRes.results || []).some((r) => r.key === AI_OPTIN_KEY && optInOn(r.value)),
    ...(withAll ? { scores: { scores: scRes.results || [], weights: wRes.results || [] }, decisions: decRes.results || [], alarms: almRes.results || [] } : {}),
  };
  if (!reqs.length) return { requests: [], ...extra };
  const ids = reqs.map((r) => r.id);
  const second = [];
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90), q = part.map(() => "?").join(",");
    second.push(env.DB.prepare(`SELECT * FROM items WHERE request_id IN (${q}) ORDER BY request_id, line_no`).bind(...part));
    second.push(env.DB.prepare(`SELECT a.*, e.name AS expert_name, e.label AS expert_label,
        (SELECT COUNT(*) FROM quotes q WHERE q.assignment_id=a.id AND q.saved=1) AS quote_count,
        (SELECT COUNT(*) FROM proformas p WHERE p.assignment_id=a.id) AS proforma_count
      FROM assignments a JOIN experts e ON e.id=a.expert_id WHERE a.request_id IN (${q})`).bind(...part));
  }
  const res2 = await env.DB.batch(second);
  const byReq = new Map(reqs.map((r) => [r.id, { ...r, items: [], assignments: [] }]));
  /* فهرستِ دعوتِ هر قلم (فاز ۴ب گام ۲) کارِ میز مدیر نیست — پاسخ سبک بماند */
  res2.forEach((r, k) => (r.results || []).forEach((x) => { const g = byReq.get(x.request_id); if (!g) return; if (!(k % 2)) delete x.pick_json; (k % 2 ? g.assignments : g.items).push(x); }));
  const out = [...byReq.values()];
  /* پروژهٔ هر درخواست و گروه اصناف هر قلم از همین‌جا می‌روند: ارجاع و مهلت هوشمند نباید
     پروژه را از روی نام طرف مقابل و گروه را از روی عنوان حدس بزنند (تصمیم مدیر، مهر ۱۴۰۵) */
  await withProjectsAndGuilds(env, out, extra.settings);
  /* برچسبِ اندازه از برآوردِ ذخیره‌شدهٔ اقلام (worker/size.js) — بی کوئریِ تازه */
  const sr = sizeRulesOf(extra.settings);
  for (const r of out) r.size = reqSize(r.items, sr);
  return { requests: out, ...extra };
}

/** پروژهٔ هر درخواست (projectOf) و گروه اصناف هر قلم (فهرست اقلام) — روی همان شیءها */
async function withProjectsAndGuilds(env, requests, settings) {
  const projects = reportProjects(settings), memo = new Map();
  for (const r of requests) {
    const k = `${r.party}\u0001${r.center}`;
    let p = memo.get(k);
    if (p === undefined) { const x = projectOf(projects, r.party, r.center); memo.set(k, p = x ? x.name : null); }
    r.project = p;
  }
  const items = requests.flatMap((r) => r.items || []);
  if (!items.length) return;
  const gs = await guildsOfItems(env, items.map((i) => ({ code: i.code, title: i.title })));
  items.forEach((i, k) => { i.g = gs[k]; });
}

/* بار باز کارشناسان برای ارجاع و مهلت هوشمند: همهٔ ارجاع‌هایی که قلم باز یا معلق دارند —
   ارسال‌شده و ارسال‌نشده، چون فرض پیشنهادها «تأیید همه» است — با پروژه و گروه اصناف اقلام
   (هر دو این‌جا شناسایی می‌شوند، نه با حدسِ پنل از روی نام و عنوان). */
async function workload(env, settings) {
  const rows = (await env.DB.prepare(`SELECT a.id AS aid, a.expert_id, a.request_id, a.dispatched_at, r.party, r.center, i.code, i.title
    FROM assignments a JOIN requests r ON r.id=a.request_id JOIN items i ON i.assignment_id=a.id
    WHERE i.state IN ('open','hold') ORDER BY a.id LIMIT 20000`).all()).results || [];
  const by = new Map();
  for (const x of rows) {
    let g = by.get(x.aid);
    if (!g) { g = { aid: x.aid, expert_id: x.expert_id, request_id: x.request_id, dispatched: !!x.dispatched_at, party: x.party, center: x.center, items: [], titles: [] }; by.set(x.aid, g); }
    g.items.push({ code: x.code, title: x.title }); g.titles.push(x.title);
  }
  const list = [...by.values()];
  await withProjectsAndGuilds(env, list, settings || await getSettings(env));
  for (const g of list) { g.guilds = g.items.map((i) => i.g); delete g.items; delete g.center; }
  return { assignments: list };
}

/** گروه‌های اصناف و پروژه‌های گزارش — محورهای ماتریس‌های ارجاع و مهلت هوشمند (یک بار پر می‌شوند) */
async function axes(env, settings) {
  const s = settings || await getSettings(env);
  return { groups: await guildGroups(env), projects: reportProjects(s).map((p) => ({ name: p.name, city: p.city || "", manager: p.manager || "" })) };
}

/* کارشناس‌های ارشد اول، بعد بقیه — همان ترتیبی که فهرست انتخاب کارشناس در میز باید داشته باشد */
async function listExperts(env) {
  return expertRows((await listExpertsStmt(env).all()).results || []);
}
/* کوئری و شکلِ خروجیِ فهرست کارشناسان جدا شده‌اند تا میز ارجاع آن را در همان batch بقیهٔ
   خواندن‌هایش بفرستد (یک رفت‌وبرگشت به D1 به‌جای چند تا). */
const listExpertsStmt = (env) => env.DB.prepare(`SELECT e.id,e.name,e.label,e.code,e.active,e.speed,e.telegram_chat,e.senior,e.senior_id,e.notify_to,e.team_chat,e.team_via,e.alert_stages,e.alert_thresholds,
      (SELECT COUNT(DISTINCT a.id) FROM assignments a JOIN items i ON i.assignment_id=a.id WHERE a.expert_id=e.id AND a.dispatched_at IS NOT NULL AND i.state IN ('open','hold')) AS open_load
    FROM experts e ORDER BY e.active DESC, e.senior DESC, e.name`);
const expertRows = (rows) => rows.map((e) => ({ ...e, code: undefined, senior: e.senior ? 1 : 0, notify_to: e.notify_to === "senior" ? "senior" : "manager", alert_stages: stageTicks(e.alert_stages),
  alert_thresholds: parseThresholds(e.alert_thresholds), team_connected: !!e.team_chat, team_bot: e.team_via === "team", team_chat: undefined, team_via: undefined }));

/* ------------------------------------------------------------------ */
/* کد ورود کارشناس                                                       */
/* ------------------------------------------------------------------ */
const CODE_RE = /^\d{4}$/;
/* ارقام فارسی و عربی ← لاتین. کد در جدول با رقم لاتین ذخیره می‌شود (setExpertCode، addExpert)؛
   ورود هم باید همین را بسنجد، وگرنه کسی که کدش را با صفحه‌کلید فارسی می‌زند «کد معتبر نیست» می‌گیرد. */
const asciiDigits = (v) => T(v).replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)).replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
/* کدِ کارشناسِ حذف‌شده (غیرفعال) کنار می‌رود تا همان کد دوباره قابل استفاده باشد؛ غیرفعال که وارد
   نمی‌شود و رقم ندارد، پس با هیچ کد ورودی برابر نمی‌شود. نام و کد در جدول UNIQUE اند. */
const retiredCode = (id) => `x${id}-${now()}`;

/**
 * مدیر یا خودِ کارشناس کد ورود را عوض می‌کند. کدِ کارشناسِ فعالِ دیگر قابل گرفتن نیست؛
 * کدِ یک کارشناسِ حذف‌شده آزاد می‌شود. `reveal` (فقط مدیر) نام صاحبِ کد را در خطا می‌گوید.
 */
async function setExpertCode(env, id, raw, { reveal } = {}) {
  const code = asciiDigits(raw);
  if (!CODE_RE.test(code)) throw new HttpError("کد ورود باید ۴ رقم باشد و فقط عدد.");
  /* فاز ۰: کدِ مدیر و کدِ کارشناسِ دیگر برای خودِ کارشناس یک پیام دارند (پیش‌تر دو پیام بود و کدِ مدیر را لو می‌داد) */
  const TAKEN = "این کد قابل استفاده نیست؛ کد دیگری انتخاب کنید.";
  if (code === await managerCode(env)) throw new HttpError(TAKEN, 409);
  const holder = await env.DB.prepare("SELECT id,name,active FROM experts WHERE code=?").bind(code).first();
  if (holder && holder.id === id) return { ok: true, code, unchanged: true };
  if (holder && holder.active) throw new HttpError(reveal ? `این کد ورودِ «${holder.name}» است؛ کد دیگری بدهید.` : TAKEN, 409);
  const stmts = [];
  if (holder) stmts.push(env.DB.prepare("UPDATE experts SET code=? WHERE id=?").bind(retiredCode(holder.id), holder.id));
  stmts.push(env.DB.prepare("UPDATE experts SET code=? WHERE id=?").bind(code, id));
  await env.DB.batch(stmts);
  return { ok: true, code };
}

/** یک کد چهاررقمیِ آزاد (نه مالِ کارشناسی، نه کد مدیر) — کارشناسِ تازه با این کد ساخته می‌شود و فقط پشتیبانی می‌بیندش */
async function freeCode(env, extra) {
  const used = new Set(((await env.DB.prepare("SELECT code FROM experts").all()).results || []).map((r) => String(r.code)));
  used.add(await managerCode(env)); for (const x of extra || []) used.add(String(x));
  for (let i = 0; i < 500; i++) { const c = String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000)); if (!used.has(c)) return c; }
  throw new HttpError("کد ورود آزاد پیدا نشد.", 500);
}
/** کد چهاررقمیِ تصادفی و یکتای تازه برای این کارشناسانِ فعال (مدیر، آبان ۱۴۰۵) — با رخداد و پیامِ تلگرام؛ ← [{id, code}] */
async function randomCodes(env, ids) {
  const rows = ids.length ? (await env.DB.prepare(`SELECT id, name, telegram_chat FROM experts WHERE active=1 AND id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all()).results || [] : [];
  const out = [], stmts = [], t = now(), taken = [];
  for (const r of rows) {
    const c = await freeCode(env, taken);
    taken.push(c); out.push({ id: r.id, code: c });
    stmts.push(env.DB.prepare("UPDATE experts SET code=? WHERE id=?").bind(c, r.id));
    stmts.push(env.DB.prepare("INSERT INTO events (at,actor,kind,request_id,item_id,payload_json) VALUES (?,?,?,?,?,?)").bind(t, "manager", "code_reset", null, null, JSON.stringify({ expert_id: r.id, name: r.name, reason: "random" })));
    if (r.telegram_chat && env.TG_BOT_TOKEN) stmts.push(queueStmt(env, `code:${r.id}:${t}`, r.telegram_chat, `🔑 کد ورودِ تازهٔ پنل کارشناس شما: <b>${c}</b>\nکد قبلی دیگر کار نمی‌کند.`, null, null));
  }
  if (stmts.length) await env.DB.batch(stmts);
  return out;
}
/* پنل پشتیبانی تنها جایی است که کدهای ورود دیده و عوض می‌شوند (تصمیم مالک، مهر ۱۴۰۵) */
async function supportCodes(env) {
  const rows = (await env.DB.prepare("SELECT id,name,label,code,senior,(telegram_chat IS NOT NULL) AS tg FROM experts WHERE active=1 ORDER BY senior DESC, name").all()).results || [];
  return { manager: await managerCode(env), experts: rows.map((r) => ({ id: r.id, name: r.name, label: r.label, code: String(r.code), senior: r.senior ? 1 : 0, tg: !!r.tg, ok: CODE_RE.test(String(r.code)) })) };
}
async function setManagerCode(env, raw) {
  const code = asciiDigits(raw);
  if (!CODE_RE.test(code)) throw new HttpError("کد مدیر باید ۴ رقم باشد و فقط عدد.");
  const holder = await env.DB.prepare("SELECT name FROM experts WHERE code=? AND active=1").bind(code).first();
  if (holder) throw new HttpError(`این کد ورودِ «${holder.name}» است؛ کد دیگری بدهید.`, 409);
  await managerCodeStmt(env, code).run();
  return { ok: true };
}
/* مهر ۱۴۰۵ (تصمیم مالک): همهٔ کدهای ورود چهاررقمی. دیتابیسِ موجود یک بار ارتقا می‌گیرد: کد مدیر «۱۴۰۲» در دیتابیس
   (از پنل پشتیبانی عوض می‌شود) و هر کارشناسِ فعالی که کدش چهار رقم نیست کد تازه می‌گیرد؛ رخدادش ثبت می‌شود و اگر
   تلگرامش وصل است کد تازه برایش می‌رود. دیتابیس تازه (آزمون‌ها، استقرار نو) کد مدیر را از env می‌گیرد. */
export async function migrateCodes4(env, existing) {
  if (await env.DB.prepare("SELECT 1 FROM settings WHERE key='codes4'").first()) return;
  const stmts = [], t = now();
  if (existing && !(await env.DB.prepare("SELECT 1 FROM settings WHERE key='managerCode'").first())) stmts.push(managerCodeStmt(env, "1402"));
  const rows = (await env.DB.prepare("SELECT id,name,code,telegram_chat FROM experts WHERE active=1").all()).results || [];
  const used = new Set(rows.map((r) => String(r.code))); used.add("1402"); if (env.MANAGER_CODE) used.add(String(env.MANAGER_CODE));
  let changed = 0;
  for (const r of rows) {
    if (CODE_RE.test(String(r.code))) continue;
    let c = null;
    for (let i = 0; i < 500 && !c; i++) { const x = String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000)); if (!used.has(x)) c = x; }
    if (!c) continue;
    used.add(c); changed++;
    stmts.push(env.DB.prepare("UPDATE experts SET code=? WHERE id=?").bind(c, r.id));
    stmts.push(env.DB.prepare("INSERT INTO events (at,actor,kind,request_id,item_id,payload_json) VALUES (?,?,?,?,?,?)").bind(t, "system", "code_reset", null, null, JSON.stringify({ expert_id: r.id, name: r.name, reason: "codes4" })));
    if (r.telegram_chat && env.TG_BOT_TOKEN) stmts.push(queueStmt(env, `codes4:${r.id}`, r.telegram_chat, `🔑 کد ورود پنل شما چهاررقمی شد: <b>${c}</b>\nبا همین کد وارد پنل کارشناس می‌شوید؛ از منوی پروفایل ← «حساب من» می‌توانید عوضش کنید.`, null, null));
  }
  stmts.push(env.DB.prepare("INSERT INTO settings (key,value,updated_at) VALUES ('codes4',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at").bind(JSON.stringify({ at: t, changed, existing: !!existing }), t));
  await env.DB.batch(stmts);
}

/**
 * افزودن کارشناس از تب «کارشناسان». باگ قبلی: «حذف» فقط غیرفعال می‌کند و ردیف با همان نام و
 * کد می‌ماند، پس افزودنِ دوبارهٔ همان نفر با همان کد خطای «از قبل هست» می‌داد. حالا:
 *   • نام یا کد مالِ کارشناسِ فعال باشد ← خطای روشن
 *   • همان نام، حذف‌شده ← همان ردیف برمی‌گردد (سوابق ارجاع‌هایش هم با او) با کد و نام کوتاه تازه
 *   • کد مالِ کارشناسِ حذف‌شدهٔ دیگری ← کد از او آزاد می‌شود و به این نفر می‌رسد
 */
async function addExpert(env, b) {
  const name = nrm(b.name), label = T(b.label) || T(b.name);
  const code = asciiDigits(b.code);
  if (!name || !code) throw new HttpError("نام و کد ورود لازم است.");
  if (!CODE_RE.test(code)) throw new HttpError("کد ورود باید ۴ رقم باشد و فقط عدد.");
  if (code === await managerCode(env)) throw new HttpError("این کد قابل استفاده نیست؛ کد دیگری بدهید.", 409);
  const rows = (await env.DB.prepare("SELECT id,name,code,active FROM experts WHERE name=? OR code=?").bind(name, code).all()).results || [];
  const byCode = rows.find((r) => r.active && r.code === code);
  if (byCode) throw new HttpError(`کد ورود ${code} مالِ «${byCode.name}» است؛ کد دیگری بدهید.`, 409);
  if (rows.some((r) => r.active && r.name === name)) throw new HttpError(`«${name}» از قبل در فهرست کارشناسان هست.`, 409);
  const back = rows.find((r) => r.name === name) || null;
  const stmts = rows.filter((r) => r.code === code && (!back || r.id !== back.id))
    .map((r) => env.DB.prepare("UPDATE experts SET code=? WHERE id=?").bind(retiredCode(r.id), r.id));
  if (back) {
    stmts.push(env.DB.prepare("UPDATE experts SET active=1, code=?, label=?, senior=0, senior_id=NULL, notify_to=NULL WHERE id=?").bind(code, label || name, back.id));
    await env.DB.batch(stmts);
    return { ok: true, id: back.id, name, code, restored: true };
  }
  stmts.push(env.DB.prepare("INSERT INTO experts (name,label,code,active,speed,created_at) VALUES (?,?,?,1,1.0,?)").bind(name, label || name, code, now()));
  const res = await env.DB.batch(stmts);
  return { ok: true, id: res[res.length - 1].meta.last_row_id, name, code };
}

/**
 * جدول کارشناسان مدیر (تب «کارشناسان»): نام، ستاره (ارشد)، سرپرست، مقصد اعلان.
 * ستاره برداشته شود → زیرمجموعه‌هایش بی‌سرپرست می‌شوند، نه اینکه به کس دیگری بروند.
 */
async function updateExpert(env, id, b) {
  const cur = await env.DB.prepare("SELECT * FROM experts WHERE id=?").bind(id).first();
  if (!cur) throw new HttpError("کارشناس پیدا نشد.", 404);
  const sets = [], args = [], extra = [];
  /* کد ورود: مدیر هر وقت بخواهد عوضش می‌کند (کارشناس هم از صفحهٔ «حساب من») */
  if ("code" in b) await setExpertCode(env, id, b.code, { reveal: true });
  if ("speed" in b) { sets.push("speed=?"); args.push(Number(b.speed) || 1); }
  if ("active" in b) {
    sets.push("active=?"); args.push(b.active ? 1 : 0);
    if (!b.active) { sets.push("senior=0"); extra.push(env.DB.prepare("UPDATE experts SET senior_id=NULL WHERE senior_id=?").bind(id)); }
  }
  if ("telegram_chat" in b) { sets.push("telegram_chat=?"); args.push(T(b.telegram_chat) || null); }
  if ("name" in b) {
    const name = nrm(b.name);
    if (!name) throw new HttpError("نام کارشناس خالی است.");
    const dup = await env.DB.prepare("SELECT id FROM experts WHERE name=? AND id<>?").bind(name, id).first();
    if (dup) throw new HttpError("کارشناسی با همین نام از قبل هست.", 409);
    sets.push("name=?, label=?"); args.push(name, T(b.label) || name);
  } else if ("label" in b) { sets.push("label=?"); args.push(T(b.label) || cur.name); }
  if ("senior" in b) {
    sets.push("senior=?"); args.push(b.senior ? 1 : 0);
    if (!b.senior) extra.push(env.DB.prepare("UPDATE experts SET senior_id=NULL WHERE senior_id=?").bind(id));
    if (b.senior) { sets.push("senior_id=NULL"); }              /* ارشد زیرِ کسی نیست */
  }
  if ("senior_id" in b) {
    const sid = int(b.senior_id);
    if (sid) {
      if (sid === id) throw new HttpError("کارشناس نمی‌تواند سرپرست خودش باشد.");
      const s = await env.DB.prepare("SELECT id FROM experts WHERE id=? AND active=1 AND senior=1").bind(sid).first();
      if (!s) throw new HttpError("کارشناس ارشد معتبر نیست.");
    }
    sets.push("senior_id=?"); args.push(sid || null);
  }
  if ("notify_to" in b) { sets.push("notify_to=?"); args.push(b.notify_to === "senior" ? "senior" : "manager"); }
  if ("alert_stages" in b) { sets.push("alert_stages=?"); args.push(JSON.stringify(stageTicks(b.alert_stages))); }
  if (sets.length) { args.push(id); await env.DB.batch([env.DB.prepare(`UPDATE experts SET ${sets.join(",")} WHERE id=?`).bind(...args), ...extra]); }
  return { ok: true };
}

/* آیا `who` (مدیر یا کارشناس) این ارجاع را می‌بیند؟ کارشناس: مال خودش یا مال زیرمجموعه‌اش */
async function canSee(env, who, expertId) {
  if (who.role === "manager") return true;
  if (who.expert.id === expertId) return true;
  if (!who.expert.senior) return false;
  const e = await env.DB.prepare("SELECT id FROM experts WHERE id=? AND senior_id=?").bind(expertId, who.expert.id).first();
  return !!e;
}

/**
 * تب «تیم کارشناسی» کارشناس ارشد: زیرمجموعه‌ها و همهٔ ارجاع‌هایشان که قلم باز/معلق دارند
 * (یا در سی روز اخیر ارسال شده‌اند) — همان ردیف‌های میز مدیر، فقط برای تیم او.
 */
async function teamDesk(env, ex) {
  const team = (await env.DB.prepare("SELECT id,name,label,active FROM experts WHERE senior_id=? AND active=1 ORDER BY name").bind(ex.id).all()).results || [];
  if (!team.length) return { team: [], requests: [], settings: await getSettings(env) };
  const ids = team.map((e) => e.id), q = ids.map(() => "?").join(",");
  const assigns = (await env.DB.prepare(`SELECT a.*, e.name AS expert_name, e.label AS expert_label, r.date, r.party, r.center,
      (SELECT COUNT(*) FROM quotes x WHERE x.assignment_id=a.id AND x.saved=1) AS quote_count,
      (SELECT COUNT(*) FROM proformas p WHERE p.assignment_id=a.id) AS proforma_count
    FROM assignments a JOIN experts e ON e.id=a.expert_id JOIN requests r ON r.id=a.request_id
    WHERE a.expert_id IN (${q}) AND (EXISTS (SELECT 1 FROM items i WHERE i.assignment_id=a.id AND i.state IN ('open','hold')) OR a.dispatched_at > ?)
    ORDER BY a.dispatched_at DESC, a.id DESC LIMIT 400`).bind(...ids, now() - 30 * DAY).all()).results || [];
  const aids = assigns.map((a) => a.id);
  const items = aids.length ? (await env.DB.prepare(`SELECT * FROM items WHERE assignment_id IN (${aids.map(() => "?").join(",")}) ORDER BY request_id, line_no`).bind(...aids).all()).results || [] : [];
  const byReq = new Map();
  for (const a of assigns) {
    if (!byReq.has(a.request_id)) byReq.set(a.request_id, { id: a.request_id, date: a.date, party: a.party, center: a.center, items: [], assignments: [] });
    byReq.get(a.request_id).assignments.push(a);
  }
  for (const i of items) { delete i.pick_json; const r = byReq.get(i.request_id); if (r) r.items.push(i); }
  /* باکس‌های تیم با آستانه‌های خودِ ارشد (اگر گذاشته) */
  const s = await getSettings(env);
  /* نام پروژهٔ هر درخواست برای کارت‌های تب تیم — همان projectOf کارتابل */
  const projects = reportProjects(s);
  for (const r of byReq.values()) { const p = projectOf(projects, r.party, r.center); r.project = p ? p.name : null; }
  return { team, requests: [...byReq.values()], settings: ex.alert_thresholds ? { ...s, thresholds: ex.alert_thresholds } : s };
}

/**
 * «ارجاع به تیم»: کارشناس ارشد یکی از ارجاع‌های خودش (یا زیرمجموعه‌اش) را به یکی از
 * زیرمجموعه‌هایش (یا به خودش) می‌دهد. همان تغییر کارشناسِ مدیر است؛ ساعت‌شمار از نو،
 * و اگر ارسال شده بود، به کارشناس تازه اعلان «ارجاع جدید» می‌رود.
 */
async function delegate(env, ex, body, ctx) {
  const r = await delegateAssignment(env, ex, body);   /* همان مسیری که دکمهٔ «ارجاع به تیم» در بات می‌رود */
  flush(env, ctx, 1);
  return r;
}

/* ارجاع: (درخواست، کارشناس) → اقلام */
async function assign(env, body) {
  const rid = T(body.request_id), eid = int(body.expert_id);
  if (!rid) throw new HttpError("request_id لازم است.");
  const t = now();
  const source = body.source === "smart" ? "smart" : "manual";
  if (!eid) {
    /* حذف کارشناس از اقلام ارسال‌نشده */
    await env.DB.prepare(`UPDATE items SET assignment_id=NULL WHERE request_id=? AND assignment_id IN (SELECT id FROM assignments WHERE request_id=? AND dispatched_at IS NULL)`).bind(rid, rid).run();
    await env.DB.prepare("DELETE FROM assignments WHERE request_id=? AND dispatched_at IS NULL AND id NOT IN (SELECT DISTINCT assignment_id FROM items WHERE assignment_id IS NOT NULL)").bind(rid).run();
    await assignmentLogStmt(env, { at: t, action: "unassign", request_id: rid, source }).run();
    return { ok: true };
  }
  const ex = await env.DB.prepare("SELECT id FROM experts WHERE id=? AND active=1").bind(eid).first();
  if (!ex) throw new HttpError("کارشناس معتبر نیست.");
  let a = await env.DB.prepare("SELECT * FROM assignments WHERE request_id=? AND expert_id=?").bind(rid, eid).first();
  if (!a) {
    const r = await env.DB.prepare("INSERT INTO assignments (request_id,expert_id,days,created_at) VALUES (?,?,?,?)").bind(rid, eid, int(body.days), t).run();
    a = { id: r.meta.last_row_id };
  } else if (body.days !== undefined && !a.dispatched_at) {
    await env.DB.prepare("UPDATE assignments SET days=? WHERE id=?").bind(int(body.days), a.id).run();
  }
  const itemIds = Array.isArray(body.item_ids) ? body.item_ids.map((x) => int(x)).filter(Boolean) : null;
  if (itemIds && itemIds.length) {
    await env.DB.prepare(`UPDATE items SET assignment_id=? WHERE request_id=? AND state IN ('open','hold') AND id IN (${itemIds.map(() => "?").join(",")})
      AND (assignment_id IS NULL OR assignment_id IN (SELECT id FROM assignments WHERE dispatched_at IS NULL))`).bind(a.id, rid, ...itemIds).run();
  } else {
    /* پیش‌فرض: همهٔ اقلام باز که هنوز ارسال نشده‌اند */
    await env.DB.prepare(`UPDATE items SET assignment_id=? WHERE request_id=? AND state IN ('open','hold')
      AND (assignment_id IS NULL OR assignment_id IN (SELECT id FROM assignments WHERE dispatched_at IS NULL))`).bind(a.id, rid).run();
  }
  /* ارجاع‌های ارسال‌نشدهٔ بی‌قلم پاک می‌شوند */
  await env.DB.prepare("DELETE FROM assignments WHERE request_id=? AND dispatched_at IS NULL AND id NOT IN (SELECT DISTINCT assignment_id FROM items WHERE assignment_id IS NOT NULL)").bind(rid).run();
  const mine = ((await env.DB.prepare("SELECT id FROM items WHERE assignment_id=?").bind(a.id).all()).results || []).map((i) => i.id);
  await assignmentLogStmt(env, { at: t, action: "assign", request_id: rid, assignment_id: a.id, expert_id: eid, days: body.days === undefined ? null : int(body.days), item_ids: mine, source }).run();
  return { ok: true, assignment_id: a.id };
}

async function setDays(env, body) {
  const aid = int(body.assignment_id); if (!aid) throw new HttpError("assignment_id لازم است.");
  const a = await env.DB.prepare("SELECT dispatched_at, request_id, expert_id, days FROM assignments WHERE id=?").bind(aid).first();
  if (!a) throw new HttpError("ارجاع پیدا نشد.", 404);
  if (a.dispatched_at) throw new HttpError("مهلتِ ارجاعِ ارسال‌شده از اینجا تغییر نمی‌کند؛ از «تغییر کارشناس» استفاده کنید.");
  const days = int(body.days);
  const stmts = [env.DB.prepare("UPDATE assignments SET days=? WHERE id=?").bind(days, aid)];
  if (days !== a.days) stmts.push(assignmentLogStmt(env, { action: "days", request_id: a.request_id, assignment_id: aid, expert_id: a.expert_id, days, source: body.source === "smart" ? "smart" : "manual" }));
  await env.DB.batch(stmts);
  return { ok: true };
}

/**
 * تیکِ «🤖 هوشمند»ِ مدیر روی یک ارجاع (طرح «خرید هوشمند، کارشناس ناظر»، فاز ۴ب): پیش‌فرض روشن. فقط برای کارشناسی که کارشناس
 * هوشمندش در پنل پشتیبانی روشن است (تصمیم ۱۵) و تا وقتی کار هنوز سپرده نشده — بعد از آن «✋ دستی»ِ پنل پشتیبانی. برداشتنِ تیک
 * توضیح می‌خواهد، مگر همهٔ اقلامِ بازِ ارجاع از نوعِ «مستقیم» باشند؛ زدنش هرگز. ارجاعِ ارسال‌شده: خبر به کارشناس در تلگرام.
 */
async function setAiTick(env, body) {
  const aid = int(body.assignment_id); if (!aid) throw new HttpError("assignment_id لازم است.");
  const on = body.on !== false;
  const a = await env.DB.prepare(`SELECT a.id, a.request_id, a.expert_id, a.dispatched_at, a.ai_on, e.telegram_chat, g.mode
      FROM assignments a JOIN experts e ON e.id=a.expert_id LEFT JOIN ai_agents g ON g.expert_id=a.expert_id WHERE a.id=?`).bind(aid).first();
  if (!a) throw new HttpError("ارجاع پیدا نشد.", 404);
  const optIn = await aiOptIn(env);
  if (a.mode !== "on" && !optIn) throw new HttpError("کارشناس هوشمند برای این کارشناس خاموش است (پنل پشتیبانی)؛ درخواست دستی است.", 409);
  /* کارِ کارشناس هوشمند روی این ارجاع (آبان ۱۴۰۵): «✋ دستی» هر لحظه — کار می‌ایستد و همه‌چیز دستِ کارشناس می‌آید (aiReleaseStmts)؛
     «🤖» دوباره فقط کاری را برمی‌گرداند که با همین دکمه دستی شده بود (aiResumeStmts) */
  const run = await env.DB.prepare("SELECT id, review_json FROM ai_runs WHERE assignment_id=?").bind(aid).first();
  const rv = run ? (() => { try { return JSON.parse(run.review_json || "{}") || {}; } catch (_) { return {}; } })() : {};
  if (run && on && rv.state === "rejected" && !rv.manual) throw new HttpError("تحویلِ کارشناس هوشمند در این درخواست رد شده است؛ ادامه با خودِ کارشناس است.", 409);
  const note = T(body.reason).slice(0, 1000);
  /* پیش‌فرضِ دستی (aiOptIn): «🤖» انتخابِ مدیر است — برداشتنش علت نمی‌خواهد و زدنش کارشناس هوشمندِ همان کارشناس را روشن می‌کند */
  if (optIn) {
    const cur = a.ai_on === 1;
    if (cur === on) {
      /* ارجاعِ هوشمندی که با «تغییر کارشناس» به کارشناسی رسیده که کارشناس هوشمندش خاموش است */
      if (on && a.mode !== "on") await agentOnStmt(env, a.expert_id, now()).run();
      return { ok: true, on, changed: false };
    }
  } else if (!on) {
    const its = (await env.DB.prepare("SELECT id, code, title, norm_json FROM items WHERE assignment_id=? AND state='open'").bind(aid).all()).results || [];
    const modes = await itemModes(env, its);
    const allDirect = its.length > 0 && its.every((i) => (modes.get(i.id) || {}).mode === "direct");
    if (!allDirect && !note) throw new HttpError("برای برداشتنِ تیکِ «🤖 هوشمند» علت را بنویسید.", 422, { need_reason: true });
  }
  if (!optIn && (a.ai_on !== 0) === on) return { ok: true, on, changed: false };
  const t = now();
  const stmts = [
    env.DB.prepare("UPDATE assignments SET ai_on=?, ai_note=?, ai_set_at=?, ai_set_by='manager' WHERE id=?").bind(on ? 1 : 0, on ? null : note || null, t, aid),
    ...(optIn && on ? [agentOnStmt(env, a.expert_id, t)] : []),
    ...(run ? (on ? aiResumeStmts(env, aid, t) : aiReleaseStmts(env, aid, t)) : []),
    ev(env, "manager", "ai_tick", a.request_id, null, { assignment_id: aid, expert_id: a.expert_id, on, reason: on ? null : note || null }),
    /* پنلِ بازِ کارشناس همان لحظه تازه می‌شود (/sp/x/inbox) — ارجاعِ ارسال‌نشده در پنلش نیست */
    ...(a.dispatched_at ? [aiRevStmt(env, a.expert_id)] : []),
  ];
  if (a.dispatched_at && a.telegram_chat) {
    stmts.push(queueStmt(env, `aitick:${aid}:${t}`, a.telegram_chat, on
      ? `🤖 <b>درخواست ${esc(a.request_id)} در حالت هوشمند است</b>\n\nمدیر تیکِ «هوشمند» را زد: بعد از نرمال‌سازی، اقلام را به کارشناس هوشمند بسپارید.`
      : `✋ <b>درخواست ${esc(a.request_id)} دستی شد</b>\n\nمدیر تیکِ «هوشمند» را برداشت؛ همهٔ کارهایش با خودِ شماست.${note ? `\n\n<b>توضیحِ مدیر:</b>\n${esc(note)}` : ""}`));
  }
  if (a.dispatched_at) stmts.push(pushStmt(env, `aitick:${aid}:${t}`, { role: "expert", uid: a.expert_id }, on
    ? { title: `🤖 درخواست ${a.request_id} هوشمند شد`, body: "مدیر تیکِ «هوشمند» را زد: بعد از نرمال‌سازی، اقلام را به کارشناس هوشمند بسپارید.", url: "expert" }
    : { title: `✋ درخواست ${a.request_id} دستی شد`, body: `مدیر تیکِ «هوشمند» را برداشت؛ کارها با خودِ شماست.${note ? ` توضیح: ${note}` : ""}`, url: "expert" }));
  await env.DB.batch(stmts);
  return { ok: true, on, changed: true };
}

/* ------------------------------------------------------------------ */
/* پیش‌فرضِ دستی و «🤖» روی هر درخواست (آبان ۱۴۰۵، ورود به فاز اجرایی)     */
/* ------------------------------------------------------------------ */
/* settings.aiOptIn {on}: روشن یعنی هر درخواست دستی است مگر مدیر «🤖»ِ کارتِ درخواست (requests.ai_req) یا ارجاع (assignments.ai_on=1)
   را بزند؛ ارجاع در لحظهٔ ارسال تکلیفش روشن می‌شود (ai_on = ai_req یا ۰) و زدنِ «🤖» کارشناس هوشمندِ همان کارشناس را روشن می‌کند —
   ارجاع‌های دیگرش با ai_on=0 دستی می‌مانند (ai-lock.js:aiOwned). دیتابیسِ موجود یک بار به این قاعده می‌آید (migrateAiOptIn). */
const AI_OPTIN_KEY = "aiOptIn";
const optInOn = (v) => { try { const x = typeof v === "string" ? JSON.parse(v) : v; return !!(x && x.on); } catch (_) { return false; } };
let optInCache = null;
async function aiOptIn(env) {
  if (optInCache && now() - optInCache.at < 60000) return optInCache.v;
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(AI_OPTIN_KEY).first().catch(() => null);
  optInCache = { at: now(), v: optInOn(r && r.value) };
  return optInCache.v;
}
/** روشن کردنِ بی‌صدای کارشناس هوشمندِ یک کارشناس (بی بازسنجی: ارجاع‌های دیگرش ai_on صریح دارند) */
const agentOnStmt = (env, exId, t) => env.DB.prepare(`INSERT INTO ai_agents (expert_id,mode,on_at,off_at,rev,config_json,updated_at,updated_by) VALUES (?,'on',?,NULL,1,NULL,?,'manager')
  ON CONFLICT(expert_id) DO UPDATE SET mode='on', on_at=CASE WHEN ai_agents.mode='on' THEN ai_agents.on_at ELSE excluded.on_at END, rev=ai_agents.rev+1, updated_at=excluded.updated_at, updated_by='manager'`).bind(exId, t, t);
export async function migrateAiOptIn(env, existing) {
  if (!existing || await env.DB.prepare("SELECT 1 AS x FROM settings WHERE key=?").bind(AI_OPTIN_KEY).first()) return;
  const t = now();
  await env.DB.batch([
    /* کارِ سپرده‌شده ادامه می‌دهد؛ بقیهٔ ارجاع‌های بازِ بی‌تکلیف دستی می‌شوند */
    env.DB.prepare("UPDATE assignments SET ai_on=1, ai_set_at=?, ai_set_by='default' WHERE ai_on IS NULL AND id IN (SELECT assignment_id FROM ai_runs WHERE finished_at IS NULL)").bind(t),
    env.DB.prepare("UPDATE assignments SET ai_on=0, ai_set_at=?, ai_set_by='default' WHERE ai_on IS NULL AND closed_at IS NULL").bind(t),
    env.DB.prepare("INSERT INTO settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at").bind(AI_OPTIN_KEY, JSON.stringify({ on: true, at: t }), t),
    env.DB.prepare("INSERT INTO events (at,actor,kind,payload_json) VALUES (?,?,?,?)").bind(t, "system", "ai_optin", JSON.stringify({ on: true })),
  ]);
  optInCache = null;
}
/** «🤖» روی کارتِ درخواست: request.ai_req و تکلیفِ ارجاع‌هایی که هنوز سپرده نشده‌اند (ارسال‌شده‌ها با همان setAiTick و خبرش) */
async function setAiReq(env, body) {
  const rid = T(body.request_id); if (!rid) throw new HttpError("request_id لازم است.");
  if (!(await aiOptIn(env))) throw new HttpError("«🤖» روی درخواست فقط وقتی پیش‌فرض دستی است.", 409);
  const on = body.on === true || body.on === 1;
  const r = await env.DB.prepare("SELECT id FROM requests WHERE id=?").bind(rid).first();
  if (!r) throw new HttpError("درخواست پیدا نشد.", 404);
  const t = now();
  await env.DB.batch([
    env.DB.prepare("UPDATE requests SET ai_req=? WHERE id=?").bind(on ? 1 : 0, rid),
    env.DB.prepare("UPDATE assignments SET ai_on=?, ai_set_at=?, ai_set_by='manager', ai_note=NULL WHERE request_id=? AND dispatched_at IS NULL").bind(on ? 1 : 0, t, rid),
    ev(env, "manager", "ai_tick", rid, null, { request: true, on }),
  ]);
  const sent = ((await env.DB.prepare("SELECT a.id FROM assignments a WHERE a.request_id=? AND a.dispatched_at IS NOT NULL AND a.closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM ai_runs x WHERE x.assignment_id=a.id)").bind(rid).all()).results || []);
  for (const a of sent) await setAiTick(env, { assignment_id: a.id, on });
  return { ok: true, on };
}

/* ارسال: ساعت‌شمار شروع می‌شود + رویداد اعلان برای هر کارشناس */
async function dispatch(env, body) {
  const ids = (body.assignment_ids || []).map((x) => int(x)).filter(Boolean);
  if (!ids.length) throw new HttpError("هیچ ارجاعی انتخاب نشده.");
  const rows = (await env.DB.prepare(`SELECT a.*, e.name, e.label, e.telegram_chat, e.senior, ${TEAM_SIZE_SQL} AS team_n, r.party, r.ai_req,
      (SELECT COUNT(*) FROM items i WHERE i.assignment_id=a.id) AS item_count
    FROM assignments a JOIN experts e ON e.id=a.expert_id JOIN requests r ON r.id=a.request_id
    WHERE a.id IN (${ids.map(() => "?").join(",")}) AND a.dispatched_at IS NULL AND a.days>0`).bind(...ids).all()).results || [];
  const t = now(); const stmts = []; let notified = 0;
  /* آستانه‌ها و تعطیلات یک بار خوانده می‌شوند و برای همهٔ ارجاع‌های این دسته به کار می‌روند.
     آستانهٔ هر ارجاع، آستانهٔ مؤثرِ کارشناسش است: ارشدش اگر برای تیم گذاشته، وگرنه مدیر. */
  const [settings, isHoliday] = rows.length ? await Promise.all([getSettings(env), holidayFn(env)]) : [null, null];
  const thrBy = rows.length ? await thresholdsByExpert(env, rows.map((a) => a.expert_id), settings) : new Map();
  /* اقلامِ همهٔ ارجاع‌های این دسته با یک کوئری — پیام ارجاع باید خودِ اقلام را
     بگوید تا کارشناس بتواند سبک‌سنگین کند، و سقف ۵۰ زیردرخواست هم اجازهٔ یک
     کوئری برای هر ارجاع نمی‌داد. */
  const itemsBy = new Map();
  if (rows.length) {
    const aids = rows.map((a) => a.id);
    const its = (await env.DB.prepare(`SELECT id, assignment_id, title, qty, unit FROM items
      WHERE assignment_id IN (${aids.map(() => "?").join(",")}) AND state='open' ORDER BY assignment_id, line_no`).bind(...aids).all()).results || [];
    for (const i of its) { if (!itemsBy.has(i.assignment_id)) itemsBy.set(i.assignment_id, []); itemsBy.get(i.assignment_id).push(i); }
  }
  const optIn = rows.length ? await aiOptIn(env) : false;
  for (const a of rows) {
    stmts.push(env.DB.prepare("UPDATE assignments SET dispatched_at=? WHERE id=?").bind(t, a.id));
    /* پیش‌فرضِ دستی: ارجاعِ بی‌تکلیف با «🤖»ِ درخواست هوشمند، وگرنه دستی */
    if (optIn && a.ai_on == null) {
      const aiOn = a.ai_req === 1 ? 1 : 0;
      stmts.push(env.DB.prepare("UPDATE assignments SET ai_on=?, ai_set_at=?, ai_set_by='manager' WHERE id=?").bind(aiOn, t, a.id));
      if (aiOn) stmts.push(agentOnStmt(env, a.expert_id, t));
    } else if (optIn && a.ai_on === 1) stmts.push(agentOnStmt(env, a.expert_id, t));
    const thr = thrBy.get(a.expert_id) || settings.thresholds;
    const sched = alertStatements(env, a, thr, isHoliday, t);
    stmts.push(...sched);
    /* تاریخچهٔ ارجاع: لحظهٔ ارسال، کارشناس، مهلت (روز و لحظهٔ پایان) و اقلام */
    stmts.push(assignmentLogStmt(env, { at: t, action: "dispatch", request_id: a.request_id, assignment_id: a.id, expert_id: a.expert_id, days: a.days,
      deadline_at: alertSchedule(t, a.days, thr, isHoliday).deadlineAt, item_ids: (itemsBy.get(a.id) || []).map((i) => i.id) }));
    /* اعلان «ارجاع جدید» (TG-06). مهلت را از همان زمان‌بندیِ تازه‌ساخته برمی‌داریم
       چون ستون deadline_at هنوز در همین batch نوشته نشده است. */
    if (a.telegram_chat) {
      /* کلیدِ یکتایی باید زمان را هم داشته باشد: شناسهٔ ارجاع بعد از پاک‌کردن میز
         دوباره از ۱ شروع می‌شود و ردیفِ قدیمیِ «dispatch:3» اعلانِ ارجاعِ تازه را
         بی‌صدا می‌خورد (ON CONFLICT DO NOTHING) — همین در تست محلی اتفاق افتاد. */
      stmts.push(queueStmt(env, `dispatch:${a.id}:${t}`, a.telegram_chat,
        dispatchText({ ...a, items: itemsBy.get(a.id) || [], dispatched_at: t, deadline_at: alertSchedule(t, a.days, thr, isHoliday).deadlineAt }),
        seenKb(a.id, a.senior && a.team_n > 0)));
      notified++;
    }
    stmts.push(pushStmt(env, `dispatch:${a.id}:${t}`, { role: "expert", uid: a.expert_id }, {
      title: `🔔 ارجاع جدید — درخواست ${a.request_id}`,
      body: `${a.party ? `${a.party} · ` : ""}${(itemsBy.get(a.id) || []).length || a.item_count} قلم · مهلت ${a.days} روز`, url: "expert", tag: `a${a.id}` }));
    stmts.push(ev(env, "manager", "dispatch", a.request_id, null, { assignment_id: a.id, expert_id: a.expert_id, expert: a.name, days: a.days, notify: a.telegram_chat ? "telegram" : "none" }));
  }
  if (stmts.length) await env.DB.batch(stmts);
  return { ok: true, dispatched: rows.length, notified };
}

/* تغییر کارشناس (reassign) در worker/assign.js است — مدیر از این‌جا، کارشناس ارشد از پنل و بات */

/* مدیر کارشناسِ یک ارجاعِ ارسال‌نشده را برمی‌دارد: اقلامش دوباره «بدون کارشناس»
   می‌شوند و با «ارسال» جایی نمی‌روند. فقط همان ارجاع، نه بقیهٔ کارشناس‌های همین درخواست. */
async function unassign(env, body) {
  const aid = int(body.assignment_id);
  const a = await env.DB.prepare("SELECT * FROM assignments WHERE id=?").bind(aid).first();
  if (!a) throw new HttpError("ارجاع پیدا نشد.", 404);
  if (a.dispatched_at) throw new HttpError("این ارجاع ارسال شده است؛ برای عوض کردن کارشناس از «تغییر» استفاده کنید.", 409);
  await env.DB.batch([
    env.DB.prepare("UPDATE items SET assignment_id=NULL WHERE assignment_id=?").bind(aid),
    env.DB.prepare("DELETE FROM alerts WHERE assignment_id=?").bind(aid),
    env.DB.prepare("DELETE FROM assignments WHERE id=? AND dispatched_at IS NULL").bind(aid),
    ev(env, "manager", "unassign", a.request_id, null, { assignment_id: aid, expert_id: a.expert_id }),
    assignmentLogStmt(env, { action: "unassign", request_id: a.request_id, assignment_id: aid, expert_id: a.expert_id }),
  ]);
  return { ok: true };
}

/* تعلیق / توقف / خاتمه / بازگشت — مدیر.
   کارشناسِ هر ارجاعِ ارسال‌شده‌ای که قلمی از آن واقعاً وضعیت عوض می‌کند، اگر تلگرامش وصل
   است خبر می‌گیرد (صف پیام؛ روتر بعد از پاسخ flush می‌کند). ارجاعِ ارسال‌نشده پیامی ندارد،
   چون کارشناس هنوز از آن خبر ندارد. notify رویداد همان است که واقعاً به صف رفت و notified
   شمار کارشناسانِ خبرشده — رویدادهای پیش از مهر ۱۴۰۵ بی‌آنکه پیامی برود telegram می‌نوشتند. */
const STATE_PUSH = { hold: "⏸ تعلیق", stop: "⛔ توقف", closed: "🔒 خاتمه", open: "▶️ بازگشت به جریان" };
async function setState(env, body, actor) {
  const st = body.state; if (!["open", "hold", "stop", "closed"].includes(st)) throw new HttpError("state نامعتبر است.");
  const t = now(); let cond, args;
  if (Array.isArray(body.item_ids) && body.item_ids.length) {
    const ids = body.item_ids.map((x) => int(x)).filter(Boolean);
    cond = (p) => `${p}id IN (${ids.map(() => "?").join(",")})`; args = ids;
  } else if (body.assignment_id) {
    cond = (p) => `${p}assignment_id=? AND ${p}state<>'closed'`; args = [int(body.assignment_id)];
  } else if (body.request_id) {
    cond = (p) => `${p}request_id=? AND ${p}state<>'closed'`; args = [T(body.request_id)];
  } else throw new HttpError("request_id یا assignment_id یا item_ids لازم است.");
  /* پیش از UPDATE: ارجاع‌های ارسال‌شده‌ای که قلمشان واقعاً وضعیت عوض می‌کند (بعدش همه یکی‌اند) */
  const hit = (await env.DB.prepare(`SELECT a.id AS aid, a.request_id, a.expert_id, r.party, e.telegram_chat, COUNT(*) AS n
      FROM items i JOIN assignments a ON a.id=i.assignment_id JOIN experts e ON e.id=a.expert_id JOIN requests r ON r.id=a.request_id
     WHERE ${cond("i.")} AND i.state<>? AND a.dispatched_at IS NOT NULL GROUP BY a.id`).bind(...args, st).all()).results || [];
  const tell = hit.filter((a) => a.telegram_chat);
  const out = await env.DB.batch([
    env.DB.prepare(`UPDATE items SET state=?, state_at=? WHERE ${cond("")}`).bind(st, t, ...args),
    ...tell.map((a) => queueStmt(env, `state:${a.aid}:${st}:${t}`, a.telegram_chat, stateText(st, a, a.n))),
    ...hit.map((a) => pushStmt(env, `state:${a.aid}:${st}:${t}`, { role: "expert", uid: a.expert_id }, {
      title: `${STATE_PUSH[st]} — درخواست ${a.request_id}`, body: `${a.party ? `${a.party} · ` : ""}${a.n} قلم`, url: "expert", tag: `a${a.aid}` })),
    ev(env, actor, st, T(body.request_id) || null, null, { assignment_id: body.assignment_id || null, item_ids: body.item_ids || null, notify: tell.length ? "telegram" : "none", notified: tell.length }),
  ]);
  return { ok: true, changed: out[0].meta.changes, notified: tell.length };
}

/* ------------------------------------------------------------------ */
/* پنل کارشناس                                                          */
/* ------------------------------------------------------------------ */
/* خودِ کارشناس برای پنلش — کد ورود و شناسهٔ گفت‌وگوها بیرون نمی‌رود */
const meOut = (ex) => ({ ...ex, code: undefined, team_connected: !!ex.team_chat, team_bot: ex.team_via === "team", team_chat: undefined, team_via: undefined });

/**
 * آستانه‌های مؤثر برای باکس‌های پایشِ یک کارشناس: اگر ارشدش برای تیم آستانه گذاشته، همان؛
 * وگرنه آستانه‌های مدیر. پنل‌ها رنگ باکس را با settings.thresholds می‌سازند، پس همان را عوض می‌کنیم.
 */
async function settingsFor(env, expertId, settings) {
  const s = settings || await getSettings(env);
  const thr = (await thresholdsByExpert(env, [expertId], s)).get(expertId);
  return thr ? { ...s, thresholds: thr } : s;
}

/* ارجاعِ دستِ کارشناس هوشمند در یک ستون: ai-lock.js:AI_OWNED_SQL (همان قاعدهٔ aiOwned، بی قیدِ زمانِ روشن شدن) — کارتابل نشانِ 🤖 می‌زند */
async function tray(env, ex, url) {
  /* full=1: کارتابل، وضعیت تلگرام و «من» در یک درخواست — پنل کارشناس قبلاً سه‌چهار درخواست
     موازی می‌فرستاد و هر کدام رفت‌وبرگشت شبکه و احراز هویتِ خودش را داشت */
  const full = url && url.searchParams.get("full") === "1";
  const [res, settings] = await Promise.all([env.DB.prepare(`SELECT a.*, r.date, r.party, r.party_type, r.center,
      (SELECT COUNT(*) FROM items i WHERE i.assignment_id=a.id) AS item_count,
      (SELECT COUNT(*) FROM items i WHERE i.assignment_id=a.id AND i.state='open') AS open_count,
      (SELECT COUNT(*) FROM items i WHERE i.assignment_id=a.id AND i.hist_done_at IS NOT NULL) AS hist_count,
      (SELECT COUNT(*) FROM items i WHERE i.assignment_id=a.id AND i.smart_done_at IS NOT NULL) AS smart_count,
      (SELECT COUNT(*) FROM items i WHERE i.assignment_id=a.id AND i.state='open' AND ${NORM_OK_SQL("i")}) AS norm_count,
      (SELECT COUNT(*) FROM items i WHERE i.assignment_id=a.id AND i.state='open' AND i.frozen_at IS NOT NULL) AS frozen_count,
      (SELECT COUNT(*) FROM ai_runs x WHERE x.assignment_id=a.id) AS ai_run,
      (SELECT COUNT(*) FROM items i WHERE i.assignment_id=a.id AND i.commission_ok=1) AS ok_count,
      (SELECT COUNT(*) FROM quotes q WHERE q.assignment_id=a.id AND q.saved=1) AS quote_count,
      (SELECT COUNT(*) FROM proformas p WHERE p.assignment_id=a.id) AS proforma_count,
      (SELECT SUM(CASE WHEN i.est_unit_rial>0 AND i.qty>0 THEN i.est_unit_rial*i.qty END) FROM items i WHERE i.request_id=a.request_id AND i.state<>'stop') AS est_sum,
      (SELECT COUNT(*) FROM items i WHERE i.request_id=a.request_id AND i.state<>'stop') AS est_n,
      (SELECT COUNT(*) FROM items i WHERE i.request_id=a.request_id AND i.state<>'stop' AND i.est_unit_rial>0 AND i.qty>0) AS est_ok,
      (SELECT COUNT(*) FROM items i WHERE i.request_id=a.request_id AND i.state<>'stop' AND i.est_at IS NULL) AS est_pend,
      ${AI_OWNED_SQL} AS ai
    FROM assignments a JOIN requests r ON r.id=a.request_id
    WHERE a.expert_id=? AND a.dispatched_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM items i WHERE i.assignment_id=a.id AND i.state='open')
    ORDER BY a.dispatched_at DESC`).bind(ex.id).all(), getSettings(env)]);
  /* نامِ پروژهٔ هر درخواست (همان projectOf میز مدیر) — روی کارتِ کارتابل به‌جای «طرف مقابل» (مهر ۱۴۰۵) */
  const projects = reportProjects(settings);
  const sr = sizeRulesOf(settings);
  for (const a of res.results || []) { const p = projectOf(projects, a.party, a.center); a.project = p ? p.name : null; a.size = reqSizeAgg(a, sr); }
  const out = { assignments: res.results || [], settings: await settingsFor(env, ex.id, settings) };
  if (!full) return out;
  const tg = await env.DB.prepare("SELECT telegram_chat FROM experts WHERE id=?").bind(ex.id).first();
  const team = ex.senior ? (await env.DB.prepare("SELECT id,name,label FROM experts WHERE senior_id=? AND active=1 ORDER BY name").bind(ex.id).all()).results || [] : [];
  /* تیکِ «هوشمند / دستی» این کارشناس (پنل پشتیبانی) و «پرسش از کارشناس»های بی‌پاسخش — نشانِ 🚨 کنارِ «مکاتبات» */
  const ai = await env.DB.prepare("SELECT mode FROM ai_agents WHERE expert_id=?").bind(ex.id).first().catch(() => null);
  return { ...out, asks: await aiAsks(env, ex.id), me: { role: "expert", expert: { ...meOut(ex), ai: ai ? ai.mode : null }, team },
    tg: { connected: !!(tg && tg.telegram_chat), botConfigured: !!env.TG_BOT_TOKEN, bot: env.TG_BOT_USERNAME || null,
      teamBotConfigured: !!env.TG_TEAM_BOT_TOKEN, teamBot: env.TG_TEAM_BOT_USERNAME || null } };
}

async function assignmentDetail(env, aid, who) {
  const a = await env.DB.prepare("SELECT a.*, e.name AS expert_name, e.label AS expert_label FROM assignments a JOIN experts e ON e.id=a.expert_id WHERE a.id=?").bind(aid).first();
  if (!a) throw new HttpError("ارجاع پیدا نشد.", 404);
  /* کارشناس ارشد ارجاع‌های تیمش را هم می‌بیند (فقط‌خواندنی؛ نوشتن‌ها همچنان با ownAssignment) */
  if (!(await canSee(env, who, a.expert_id))) throw new HttpError("این ارجاع متعلق به شما نیست.", 403);
  const request = await env.DB.prepare("SELECT * FROM requests WHERE id=?").bind(a.request_id).first();
  const items = (await env.DB.prepare("SELECT * FROM items WHERE assignment_id=? ORDER BY line_no").bind(aid).all()).results || [];
  /* بستهٔ قفل‌شده (sp-core.js:itemLocks): قلمی که برای تأمین‌کننده رفته — پنل ساختارش را فقط‌خواندنی نشان می‌دهد */
  const locks = await itemLocks(env, items.map((i) => i.id));
  for (const i of items) if (locks.has(i.id)) i.sp_lock = locks.get(i.id);
  const modelMap = await modelsOfItems(env, items.map((i) => i.id), { requestId: a.request_id });
  const models = [...modelMap.values()].flat();
  const quotes = (await env.DB.prepare("SELECT * FROM quotes WHERE assignment_id=? ORDER BY id").bind(aid).all()).results || [];
  const proformas = (await env.DB.prepare("SELECT * FROM proformas WHERE assignment_id=?").bind(aid).all()).results || [];
  const decisions = (await env.DB.prepare("SELECT * FROM decisions WHERE assignment_id=? AND approved_at IS NULL AND rejected_at IS NULL").bind(aid).all()).results || [];
  /* فاز ۲ پنل پشتیبانی (ai-lock.js): درخواستِ دستِ کارشناس هوشمند (قفلِ سوابق، جستجو، ساختار، کمیسیون و نامه)، خط‌های استعلامِ
     او (q.ai — دست‌نخوردنی) و «پرسش از کارشناس»های بی‌پاسخِ همین درخواست */
  const owned = await aiOwned(env, aid);
  const ai = { owned: owned ? { run_id: owned.run_id, state: owned.state, handover: owned.handover || null, flow: owned.flow || 1 } : null, asks: 0 };
  const names = await aiQuoteNames(env, aid);
  const agentOn = !!(await env.DB.prepare("SELECT 1 AS x FROM ai_agents WHERE expert_id=? AND mode='on'").bind(a.expert_id).first());
  const aiMode = !!owned || names.size > 0 || agentOn;
  /* فاز ۳: تحویلِ ردشده در پنل پشتیبانی درخواست را کامل به کارشناس برمی‌گرداند — خط‌های کارشناس هوشمند هم آزاد */
  const rv = aiMode ? await env.DB.prepare("SELECT review_json FROM ai_runs WHERE assignment_id=?").bind(aid).first() : null;
  const released = !!rv && aiRejected(rv.review_json);
  /* خطِ کارشناس هوشمند را نامِ تأمین‌کنندهٔ گفت‌وگوهای او می‌شناسد (دعوتش خط و گفت‌وگو را با هم می‌سازد)؛ source نه — «استخراج»ِ
     پیش‌فاکتورِ خودِ کارشناس پیش‌تر source='ai' می‌گرفت و خطِ دستی‌اش قفل می‌شد. ai_live: مذاکره‌اش همین حالا جاری است و خط تا پایانش
     دستی عوض نمی‌شود؛ src: منبعِ هر خانه (quote-src.js) */
  const live = aiMode && !released ? await aiQuoteLiveNames(env, aid) : new Set();
  for (const q of quotes) {
    q.ai = aiMode && !released && names.has(q.supplier_name) ? 1 : 0;
    q.ai_live = q.ai && live.has(q.supplier_name) ? 1 : 0;
    q.src = srcView(q);
  }
  if (aiMode) {
    const k = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ai_threads x JOIN sp_threads t ON t.id=x.thread_id JOIN assignments a ON a.id=t.assignment_id WHERE t.assignment_id=? AND ${AI_ASK_SQL}`).bind(aid).first();
    ai.asks = k ? k.n : 0;
    if (rv && rv.review_json) { try { ai.review = JSON.parse(rv.review_json); } catch (_) { /* بی بررسی */ } }
    /* حداقلِ استعلامِ هر قلم (قواعدِ پنل پشتیبانی) و آنچه رسیده — نوارِ کارشناس هوشمند و «واگذاری» */
    if (owned) ai.cover = await coverOf(env, aid, await getRules(env), (await getSettings(env)).minSuppliers);
  }
  ai.mode = aiMode;
  /* طرح «خرید هوشمند» فاز ۱: «بررسی سوابق و سپردن به کارشناس هوشمند» — کارِ «pending» (هنوز سپرده نشده) و شمارِ اقلامِ نرمال‌شده */
  const open = items.filter((i) => i.state === "open");
  ai.handoff = { total: open.length, ok: open.filter((i) => normConfirmed(i)).length, frozen: open.filter((i) => i.frozen_at).length, pending: !!(owned && !owned.run_id) };
  /* فاز ۴ب: تیکِ «🤖 هوشمند»ِ مدیر و حالتِ هر قلم (worker/ai-modes.js) — «انجام دستی»ِ تأییدشده یا در انتظارِ مدیر. set_by: «manager» یا
     «support» (درخواستی که جدول کمیسیون یا نامه‌اش پیش از «🤖 هوشمند» شدنِ کارشناس ساخته شده بود — ai-agent.js:aiModeSet) */
  ai.on = a.ai_on !== 0; ai.note = a.ai_note || null; ai.set_by = a.ai_on === 0 ? a.ai_set_by || "manager" : null;
  /* آبان ۱۴۰۵: درخواستِ هوشمند (ai-lock.js:aiReqOn) — دستی فراخوان ندارد و جدولش با حداقلِ «ثبت موقت» باز می‌شود */
  ai.req = agentOn && a.ai_on !== 0;
  /* «⏱ با مهلت / 🤖 خودکار»ِ مکاتباتِ کارشناس هوشمند (worker/ai-supervise.js) */
  if (aiMode) ai.sup = { cfg: await getSup(env, a.expert_id) };
  /* ⭐ امتیازهای مانده به کارِ کارشناس هوشمند — «خاتمه» تا صفرشدنش معلق است (worker/ai-rates.js) */
  if (aiMode) ai.rates = await rateGaps(env, aid);
  if (aiMode && open.length) {
    const modes = await itemModes(env, open);
    const idsOf = (act) => new Set(decisions.filter((d) => d.action === act).flatMap((d) => { try { return JSON.parse(d.payload_json || "{}").item_ids || []; } catch (_) { return []; } }));
    const waiting = idsOf("manual");
    const inRun = new Set();
    if (owned && owned.run_id) {
      const r = await env.DB.prepare("SELECT data_json FROM ai_runs WHERE id=?").bind(owned.run_id).first();
      try { for (const x of JSON.parse((r && r.data_json) || "{}").items || []) inRun.add(x.id); } catch (_) { /* بی کار */ }
    }
    ai.items = open.map((i) => {
      const m = modes.get(i.id) || {};
      /* فاز ۴ب گام ۲: «🎯 فهرست دعوت» (ساخته شده؟ چند تیک، چند انتخابِ تازه) و «🚀 شروع»ِ همین قلم */
      let pk = null;
      try { const p = i.pick_json ? JSON.parse(i.pick_json) : null; if (p) { const L = p.list || []; pk = { n: L.length, on: L.filter((e) => e.on).length, go: L.filter((e) => e.on && e.go).length }; } } catch (_) { /* بی فهرست */ }
      return { id: i.id, head: m.head || null, mode: m.mode, mode_fa: MODE_FA[m.mode], supervise: !!m.supervise, manual: Number(i.ai_off) === 1, waiting: waiting.has(i.id), in_run: inRun.has(i.id),
        started_at: i.ai_start_at || null, pick: pk };
    });
    /* جدول کمیسیون و نامه: قفل فقط اگر کاری هست یا قلمی هنوز به کارشناس هوشمند می‌رسد (همان نگهبانِ سرور، ai-modes.js:aiEndLocked) */
    if (ai.owned) ai.owned.end = endLockedOf(owned, open, modes);
  }
  if (ai.owned && ai.owned.end === undefined) ai.owned.end = !!owned.run_id;
  /* فهرستِ دعوت با مسیرِ خودش می‌آید (/items/:id/picks) — جزئیاتِ ارجاع سبک می‌ماند */
  for (const i of items) delete i.pick_json;
  const settings = await settingsFor(env, a.expert_id);
  /* حداقلِ استعلامِ هر قلمِ باز برای «تولید جدول کمیسیون» — ردهٔ اندازهٔ همان قلم (همان نگهبانِ سرور، ai-rules.js) */
  const sr = sizeRulesOf(settings), base = sr.minQ.s;
  const nd = await itemNeeds(env, [aid], open, base, null, sr);
  const need = { base, items: Object.fromEntries([...nd].map(([id, x]) => [id, x])) };
  /* «📨 فراخوانِ پیش‌فاکتورِ رسمی» و «📦 بستهٔ کمیسیون» (worker/final-call.js) — کارتِ پیش از جدول کمیسیون */
  const final_call = await callView(env, aid).catch((e) => { console.error("final call view", e && e.message); return null; });
  return { assignment: a, request, items, models, quotes, proformas, pendingDecisions: decisions, settings, ai, need, final_call };
}

/* قلمِ موردِ سؤالِ تب سوابق، با همان نگهبان مالکیتی که بقیهٔ مسیرهای کارشناس دارند.
   مدیر هر قلمی را می‌بیند (پنل فقط‌خواندنی‌اش همین را لازم دارد). */
async function ownItem(env, who, itemId) {
  if (!itemId) throw new HttpError("item_id لازم است.");
  const it = await env.DB.prepare(`SELECT i.id, i.title, i.code, i.hist_code, i.norm_json, i.sugg_json, i.frozen_at, i.ai_off, i.qty, i.unit, i.spec, a.expert_id, a.id AS aid, a.request_id
    FROM items i LEFT JOIN assignments a ON a.id=i.assignment_id WHERE i.id=?`).bind(itemId).first();
  if (!it) throw new HttpError("قلم پیدا نشد.", 404);
  if (who.role === "expert" && it.expert_id !== who.expert.id) throw new HttpError("این قلم متعلق به شما نیست.", 403);
  return it;
}

async function markProgress(env, ex, itemId, stage) {
  const it = await env.DB.prepare("SELECT i.id, i.assignment_id, i.ai_off, i.norm_json, i.code, i.title FROM items i JOIN assignments a ON a.id=i.assignment_id WHERE i.id=? AND a.expert_id=?").bind(itemId, ex.id).first();
  if (!it) throw new HttpError("قلم متعلق به شما نیست.", 403);
  await aiGuard(env, { expert: ex }, it.assignment_id, "research", it);
  const col = stage === "hist" ? "hist_done_at" : stage === "smart" ? "smart_done_at" : null;
  if (!col) throw new HttpError("stage باید hist یا smart باشد.");
  await env.DB.prepare(`UPDATE items SET ${col}=COALESCE(${col},?) WHERE id=?`).bind(now(), itemId).run();
  return { ok: true };
}

/* استعلام‌ها */
const QUOTE_FIELDS = ["brand","offer_note","credit_months","discount", "supplier_name", "supplier_code", "spec", "unit", "qty", "price", "dtime", "valid_days", "ship", "invoice", "pay", "vat", "deal", "place", "place_other", "final", "low_conf", "item_id"];
async function ownAssignment(env, ex, aid) {
  const a = await env.DB.prepare("SELECT id FROM assignments WHERE id=? AND expert_id=?").bind(aid, ex.id).first();
  if (!a) throw new HttpError("ارجاع متعلق به شما نیست.", 403);
}
/**
 * ساختن خط استعلام. یک تأمین‌کننده معمولاً چند قلم را با هم قیمت می‌دهد، پس
 * `item_ids` چند قلم را در یک درخواست می‌گیرد؛ `item_id` تکی هم برای سازگاری می‌ماند.
 * قلمی که برای همین تأمین‌کننده از قبل خط دارد رد می‌شود، نه اینکه کل درخواست شکست بخورد.
 */
async function quoteCreate(env, ex, body,ctx) {
  const aid = int(body.assignment_id); await ownAssignment(env, ex, aid);
  const supplier = T(body.supplier_name);
  if (!supplier) throw new HttpError("نام تأمین‌کننده لازم است.");
  const wanted = [...new Set((Array.isArray(body.item_ids) ? body.item_ids : [body.item_id]).map((x) => int(x)).filter(Boolean))];
  if (!wanted.length) throw new HttpError("دست‌کم یک قلم را انتخاب کنید.");
  const model = body.model_id ? await modelById(env, body.model_id) : null;
  if (body.model_id && (!model || !wanted.includes(model.item_id) || wanted.length !== 1)) throw new HttpError("مدل انتخاب‌شده با قلم هم‌خوان نیست.", 409);
  const modelId = model ? model.id : 0, modelNo = model ? model.model_no : 0;
  const its = new Map(((await env.DB.prepare(`SELECT id, unit, qty FROM items WHERE assignment_id=? AND id IN (${wanted.map(() => "?").join(",")})`)
    .bind(aid, ...wanted).all()).results || []).map((i) => [i.id, i]));
  const have = new Set(((await env.DB.prepare("SELECT item_id,model_id FROM quotes WHERE assignment_id=? AND supplier_name=?").bind(aid, supplier).all()).results || []).map((q) => modelKey(q.item_id, q.model_id)));
  const fresh = wanted.filter((id) => its.has(id) && !have.has(modelKey(id, modelId)));
  if (!fresh.length) throw new HttpError("این تأمین‌کننده برای همین مدل از قلم قبلاً اضافه شده است.", 409);
  const t = now();
  /* از کجا آمده: تب سوابق، جستجوی هوشمند (با شناسهٔ همان جستجو)، تأمین‌کنندگانِ کشف‌شدهٔ تحقیق یا دستی */
  const origin = ["history", "smart", "disc", "manual"].includes(body.origin) ? body.origin : "manual";
  const originRef = origin === "smart" ? int(body.search_id) : null;
  /* خطِ دستی (origin=manual) خانه‌هایش را هم همین‌جا می‌گیرد — مشخصات، واحد، مقدار، قیمت و شرایطِ فاکتور — با همان قالبِ ویرایش
     (validateQuote) و همان پخشِ شرایط روی خط‌های دستیِ دیگرِ این تأمین‌کننده (termsSync). هرچه نیامده پیش‌فرض است: واحد و مقدار
     همان خواستهٔ قلم (منبع «خواستهٔ درخواست»)، نوع فاکتور «غیر رسمی» (منبع «پیش‌فرض»)؛ منبعِ هر خانه در src_json (quote-src.js) */
  const hand = origin === "manual" ? Object.fromEntries(HAND_NEW.filter((f) => f in body && T(body[f]) !== "").map((f) => [f, body[f]])) : {};
  if (Object.keys(hand).length) {
    const bad = validateQuote(hand);
    if (bad.length) throw new HttpError(bad.map((x) => x.message).join(" "), 422, { invalid: bad.map((x) => x.field) });
    /* مقدارِ دستی روی تأمین‌کننده‌ای که کارشناس هوشمند همین حالا با او مذاکره می‌کند نمی‌نشیند */
    await aiLiveGuard(env, { assignment_id: aid, supplier_name: supplier });
  }
  const hv = (f) => (f in hand ? quoteVal(f, hand[f]) : null);
  const terms = Object.fromEntries(PER_SUPPLIER.filter((f) => f in hand).map((f) => [f, hv(f)]));
  const sync = Object.keys(terms).length > 0;
  const by = `expert:${ex.id}`;
  const stmts = fresh.map((item) => {
    const it = its.get(item);
    const error = validateQuote({ qty: it.qty, ...hand }).find(x => x.field === "discount");
    if (error) throw new HttpError(error.message, 422, { invalid: ["discount"] });
    const src = { ...stamp(Object.keys(hand), "manual", { at: t, by }), ...("unit" in hand ? {} : stamp(["unit", "qty"].filter((f) => !(f in hand)), "req", { at: t })),
      ...("invoice" in hand ? {} : stamp(["invoice"], "def", { at: t })) };
    if (T(body.supplier_code)) Object.assign(src, stamp(["supplier_code"], "manual", { at: t, by }));
    return env.DB.prepare(`INSERT INTO quotes (assignment_id,item_id,supplier_name,supplier_code,spec,unit,qty,price,dtime,valid_days,ship,invoice,invoice_src,pay,vat,deal,place,place_other,
        discount,brand,offer_note,credit_months,source,origin,origin_ref,src_json,model_id,model_no,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'panel',?,?,?,?,?,?,?)`)
      .bind(aid, item, supplier, T(body.supplier_code) || null, hv("spec"), "unit" in hand ? hv("unit") : it.unit || null, "qty" in hand ? hv("qty") : it.qty ?? null,
        hv("price"), hv("dtime"), hv("valid_days"), hv("ship"), "invoice" in hand ? hv("invoice") : INVOICE_DEFAULT, "invoice" in hand ? "manual" : null,
        hv("pay"), hv("vat"), hv("deal"), hv("place"), hv("place_other"), hv("discount"), hv("brand"),hv("offer_note"),hv("credit_months"),origin, originRef, JSON.stringify(src), modelId, modelNo, t, t);
  });
  /* شرایطِ تازه روی خط‌های دستیِ پیشینِ همین تأمین‌کننده — پیش از ساختنِ خط‌های تازه */
  if (sync) stmts.unshift(termsSync(env, aid, supplier, terms, 0, by, modelId));
  const res = await env.DB.batch(stmts);
  const ids = res.slice(sync ? 1 : 0).map((r) => r.meta.last_row_id);
  if(origin==="manual"&&ids.length)await quoteNotice(env,ctx,ex,aid,supplier,["ردیف جدید",...Object.keys(hand)]);
  return { ok: true, id: ids[0], ids, skipped: wanted.length - fresh.length, synced: sync ? res[0].meta.changes || 0 : 0 };
}
/** مقدارِ ذخیره‌شدنیِ یک خانهٔ خط استعلام: قیمت و مقدار عدد، تیک‌ها صفر و یک، زمان تحویل یکدست، اعتبار عددِ روز، بقیه متن (خالی = NULL) */
const quoteVal = (f, v) => (["qty", "price", "discount"].includes(f) ? toNumber(v) : ["final", "low_conf", "item_id"].includes(f) ? int(v, 0)
  : f === "dtime" ? normalizeDtime(v) : f === "valid_days" ? String(toNumber(v) ?? "") || null : T(v) || null);
/* نامِ تأمین‌کننده (کلیدِ پیوندِ خط با پیش‌فاکتور، گفت‌وگو و خط‌های دیگرش)، قلمِ خط و نشانِ «کم‌اطمینان»ِ خواندن هیچ‌جا دستی عوض
   نمی‌شوند — تأمین‌کننده یا قلمِ دیگر، خطِ تازه است */
const ALWAYS_LOCKED = ["supplier_name", "item_id", "low_conf"];
/** خانه‌هایی که خطِ دستیِ تازه از بدنهٔ «افزودن» هم می‌گیرد؛ کدِ تأمین‌کننده مثل پیش برای هر خطِ تازه جدا */
const HAND_NEW = ["brand","offer_note","credit_months","discount", ...PER_LINE, ...PER_SUPPLIER.filter((f) => f !== "supplier_code")];
/* شرطِ SQLِ «این خانهٔ این خط مقدارِ یک منبعِ بیرونی دارد» — پخشِ شرایط روی آن نمی‌نشیند (quote-src.js:EXTERNAL و legacyOf) */
const EXT_SQL = (f) => `(COALESCE(json_extract(src_json,'$.${f}.s'), CASE WHEN origin IN ('supplier','tender') OR source IN ('supplier','tender','extract','ai') OR origin='proforma' THEN 'ext' ELSE 'manual' END)
  IN ('bundle','bundle_ai','pf','pf_off','tender','ext') AND COALESCE(${f},'')<>'')`;
/**
 * شرایطِ مشترک فاکتور (زمان تحویل، تسویه، نوع فاکتور، …) مالِ همهٔ خط‌های یک تأمین‌کننده است — همان قاعدهٔ بات
 * (bot.js:setField) و همان که جدول کمیسیون از اولین خطِ هر تأمین‌کننده می‌خواند (sheets.js:commissionData). مقدارِ تازه روی خط‌های
 * دیگرِ همان تأمین‌کننده هم می‌نشیند، جز خانه‌ای که مقدارش از منبعی بیرونی آمده (پنل تأمین‌کننده، پیش‌فاکتور، مناقصه) — آن را فقط
 * جایگزینیِ صریح با علت عوض می‌کند. «ثبت موقت»ِ خطی که واقعاً عوض شد برداشته می‌شود؛ منبعِ خانه «دستی» می‌شود.
 * vals: {فیلد: مقدارِ ذخیره‌شدنی}؛ notId: خطی که خودش جدا نوشته می‌شود (۰ = هیچ).
 */
function termsSync(env, aid, supplier, vals, notId, by, modelId = 0) {
  const cols = Object.keys(vals), v = cols.map((f) => vals[f]), inv = "invoice" in vals, at = now();
  const diff = `(${cols.map((f) => `COALESCE(${f},'')<>COALESCE(?,'')`).join(" OR ")})`;
  const src = cols.reduce((s, f) => `json_set(${s},'$.${f}',json(?))`, "COALESCE(src_json,'{}')");
  const srcArgs = cols.map(() => JSON.stringify({ s: "manual", at, ...(by ? { by } : {}) }));
  return env.DB.prepare(`UPDATE quotes SET ${cols.map((f) => `${f}=?`).join(", ")}${inv ? ", invoice_src='manual'" : ""}, src_json=${src}, saved=CASE WHEN ${diff} THEN 0 ELSE saved END, updated_at=?
      WHERE assignment_id=? AND supplier_name=? AND model_id=? AND id<>? AND NOT (${cols.map(EXT_SQL).join(" OR ")}) AND (${diff}${inv ? " OR COALESCE(invoice_src,'')<>'manual'" : ""})`)
    .bind(...v, ...srcArgs, ...v, at, aid, supplier, modelId, notId || 0, ...v);
}
/**
 * ویرایشِ خط استعلام از پنل (درخواست مالک، مهر ۱۴۰۵ — جای قفلِ کاملِ پیشین): هر خانه دستی پر و ویرایش می‌شود و منبعش ثبت می‌شود.
 * جایگزینیِ مقداری که از تأمین‌کننده، خوانشِ پیش‌فاکتور یا مناقصه آمده علت می‌خواهد (body.reason؛ وگرنه ۴۲۲ با need_reason) و مقدارِ
 * قبلی در src_json.prev و quote_edits می‌ماند. خطی که کارشناس هوشمند همین حالا رویش مذاکره می‌کند تا «🚨 باز کردن» دست‌نخوردنی است؛
 * تیکِ «تأیید نهایی»ِ خطِ کارشناس هوشمند هم با خودِ اوست.
 */
async function quoteNotice(env,ctx,ex,aid,supplier,fields,reason){
  try{
    const assignment=await env.DB.prepare("SELECT request_id FROM assignments WHERE id=?").bind(aid).first();
    const names=fields.map(k=>QUOTE_LABELS[k]||k).join("، ");
    const body=[ex.name||"کارشناس "+ex.id,"درخواست "+(assignment?.request_id||aid),supplier,names,reason].filter(Boolean).join(" · ");
    const {queued}=await raiseAlarm(env,{kind:"quote_manual",title:"تغییر دستی استعلام",body,
      request_id:assignment?.request_id,assignment_id:aid,expert_id:ex.id,payload:{supplier,fields}},ctx);
    if(queued)flush(env,ctx,1);
  }catch(e){console.error("quote alert failed",e.name);}
}
async function quoteUpdate(env, ex, id, body,ctx) {
  const b = body && typeof body === "object" ? body : {};
  const q = await env.DB.prepare("SELECT q.* FROM quotes q JOIN assignments a ON a.id=q.assignment_id WHERE q.id=? AND a.expert_id=?").bind(id, ex.id).first();
  if (!q) throw new HttpError("استعلام پیدا نشد.", 404);
  const content = QUOTE_FIELDS.filter((f) => f in b && f !== "final");
  if ("final" in b) await aiQuoteGuard(env, q);
  if (content.length) await aiLiveGuard(env, q);
  const locked = content.filter((f) => ALWAYS_LOCKED.includes(f));
  if (locked.length) {
    throw new HttpError("نامِ تأمین‌کننده، قلمِ خط و نشانِ «کم‌اطمینان» دستی عوض نمی‌شوند؛ برای تأمین‌کننده یا قلمِ دیگر خطِ تازه بیفزایید (کم‌اطمینان با ویرایشِ قیمت برداشته می‌شود).", 403, { locked });
  }
  /* قالبِ فیلدها (تصمیم مدیر): قیمت و مقدار عدد، زمان تحویل تاریخ یا عدد، اعتبار عدد، فهرستی‌ها از گزینه‌ها — وگرنه خطا */
  const bad = validateQuote(b);
  if (bad.length) throw new HttpError(bad.map((x) => x.message).join(" "), 422, { invalid: bad.map((x) => x.field) });
  if (content.some(f => ["price", "qty", "discount"].includes(f))) {
    const error = validateQuote({ ...q, ...b }).find(x => x.field === "discount");
    if (error) throw new HttpError(error.message, 422, { invalid: ["discount"] });
  }
  const vals = Object.fromEntries(content.map((f) => [f, quoteVal(f, b[f])]));
  /* جایگزینیِ مقدارِ یک منبعِ بیرونی علت می‌خواهد */
  const over = overrides(q, vals);
  const reason = T(b.reason).slice(0, 300);
  if (over.length && reason.length < 3) {
    throw new HttpError(`مقدارِ «${over.map((f) => QUOTE_LABELS[f] || f).join("، ")}» از ${SRC_FA[(srcMap(q)[over[0]] || {}).s] || "منبعی بیرونی"} آمده؛ برای جایگزینیِ دستی علت بنویسید.`, 422, { need_reason: over });
  }
  const t = now(), by = `expert:${ex.id}`;
  const sets = [], args = [];
  for (const f of content) { sets.push(`${f}=?`); args.push(vals[f]); }
  /* قیمتی که کارشناس خودش نوشت دیگر «کم‌اطمینان»ِ خواندنِ پیش‌فاکتور نیست */
  if ("price" in b) sets.push("low_conf=0");
  /* منبعِ خانه‌های تغییرکرده: «دستی»، با مقدار و منبعِ پیشین */
  const changed = Object.fromEntries(content.filter((f) => T(q[f]) !== T(vals[f])).map((f) => [f, vals[f]]));
  if (Object.keys(changed).length) { sets.push("src_json=?"); args.push(mergeSrc(q.src_json, manualStamp(q, changed, { by, at: t }))); }
  /* هر ویرایشِ فیلدِ محتوایی، «ثبت موقت» را برمی‌دارد؛ save صریح آن را می‌گذارد.
     «تأیید نهایی» ویرایش محتوا نیست — تیکش نباید ثبت موقت را باطل کند، وگرنه
     همان تیکی که باید دکمهٔ کمیسیون را روشن کند (saved=1 AND final=1)
     خاموشش می‌کند. مسیر تلگرام از اول همین‌طور بود. */
  /* نوع فاکتوری که کارشناس خودش انتخاب کرده، با خواندن پیش‌فاکتور بعدی عوض نمی‌شود */
  if ("invoice" in b) sets.push("invoice_src='manual'");
  /* لحظهٔ تیک «تأیید نهایی» ثبت می‌شود؛ برداشتنِ تیک پاکش می‌کند */
  if ("final" in b) { sets.push("final=?", "final_at=?"); args.push(int(b.final, 0), int(b.final, 0) ? (q.final ? q.final_at || t : t) : null); }
  if (b.save === true) {
    const merged = { ...q, ...vals };
    const miss = missingRequired(merged);
    if (miss.length) throw new HttpError("این فیلدها خالی‌اند و ثبت موقت انجام نشد.", 422, { missing: miss });
    /* خطی که از خواندن پیش‌فاکتور پر شده هم باید قالب درست داشته باشد تا به جدول برسد */
    const badSaved = validateQuote(merged);
    if (badSaved.length) throw new HttpError(badSaved.map((x) => x.message).join(" "), 422, { invalid: badSaved.map((x) => x.field) });
    sets.push("saved=1");
  } else if (content.some(f => f !== "discount")) sets.push("saved=0");
  if (!sets.length) return { ok: true };
  sets.push("updated_at=?"); args.push(t, id);
  const stmts = [env.DB.prepare(`UPDATE quotes SET ${sets.join(",")} WHERE id=?`).bind(...args)];
  /* رخدادِ ویرایش: مقدارِ پیشین و تازه و منبعِ پیشینِ هر خانه، با علت */
  if (Object.keys(changed).length) {
    const sm = srcMap(q);
    const fields = Object.fromEntries(Object.keys(changed).map((f) => [f, { old: q[f] ?? null, new: changed[f], src: (sm[f] && sm[f].s) || null }]));
    stmts.push(env.DB.prepare("INSERT INTO quote_edits (quote_id,assignment_id,at,by,channel,fields_json,reason) VALUES (?,?,?,?,'panel',?,?)")
      .bind(id, q.assignment_id, t, by, JSON.stringify(fields), reason || null));
  }
  /* شرایطِ فاکتور روی خط‌های دیگرِ همین تأمین‌کننده هم می‌نشیند (termsSync) */
  const terms = Object.fromEntries(PER_SUPPLIER.filter((f) => f in changed).map((f) => [f, changed[f]]));
  const sync = Object.keys(terms).length > 0;
  if (sync) stmts.push(termsSync(env, q.assignment_id, q.supplier_name, terms, id, by, q.model_id || 0));
  /* گزارش رخدادهای پنل پشتیبانی: «ثبت موقت» از پنل هم مثل بات (bot.js، quote_saved) با زمانش می‌ماند */
  if (b.save === true) stmts.push(ev(env, by, "quote_saved", null, q.item_id, { assignment_id: q.assignment_id, supplier: q.supplier_name, channel: "panel" }));
  const res = stmts.length > 1 ? await env.DB.batch(stmts) : [await stmts[0].run()];
  if(Object.keys(changed).length)await quoteNotice(env,ctx,ex,q.assignment_id,q.supplier_name,Object.keys(changed),reason);
  const si = sync ? stmts.length - (b.save === true ? 2 : 1) : -1;
  /* همهٔ خط‌های همین تأمین‌کننده — پنل همان‌ها را بی بازخوانیِ کلِ درخواست در جدول جایگزین می‌کند */
  const rows = (await env.DB.prepare("SELECT * FROM quotes WHERE assignment_id=? AND supplier_name=? ORDER BY id").bind(q.assignment_id, q.supplier_name).all()).results || [];
  return { ok: true, synced: si >= 0 ? (res[si] && res[si].meta && res[si].meta.changes) || 0 : 0, quotes: rows.map((x) => ({ ...x, src: srcView(x) })) };
}
/* حذف: از تب و بات کامل بیرون می‌رود، نسخه‌اش در quotes_deleted می‌ماند (records.js) */
async function quoteDelete(env, ex, id,ctx) {
  const q = await env.DB.prepare("SELECT q.* FROM quotes q JOIN assignments a ON a.id=q.assignment_id WHERE q.id=? AND a.expert_id=?").bind(id, ex.id).first();
  if (q) await aiQuoteGuard(env, q);
  const deleted=await deleteQuotes(env, { ids: [id], expertId: ex.id, channel: "panel" });
  if(q && deleted)await quoteNotice(env,ctx,ex,q.assignment_id,q.supplier_name,["حذف ردیف"]);
  return {ok:true,deleted};
}

/* جدول کمیسیون: نگهبان حداقل استعلام برای هر قلم + حداقل یک تأیید نهایی */
async function commission(env, ex, aid) {
  await ownAssignment(env, ex, aid);
  /* درخواستِ دستِ کارشناس هوشمند: جدول کمیسیون را خودش در پایانِ کار می‌سازد */
  await aiGuard(env, { expert: ex }, aid);
  /* همان نگهبانی که بات هم دارد (bundle.js) */
  const g = await commissionGuard(env, aid, await getSettings(env));
  if (!g.finals && !g.manual) throw new HttpError("حداقل یک استعلام باید تیک «تأیید نهایی» بخورد.", 422, { missing: g.missing, need: g.need });
  if (g.missing.length) throw new HttpError(`هر قلم باید به حداقلِ استعلامِ ردهٔ خودش از تأمین‌کنندگانِ مختلف برسد؛ استعلامِ بیشتر بگیرید — کم دارند: ${missingText(g.missing)}.`, 422, { missing: g.missing, need: g.need });
  /* «📨 فراخوانِ پیش‌فاکتورِ رسمی» (worker/final-call.js): جدول فقط بعد از بسته شدنِ «📦 بستهٔ کمیسیون» — درخواستِ پیش از این روال همان‌طور که بود */
  await callGuard(env, aid);
  /* شمارهٔ ترتیبی فرم (TSA-PS-FO-n) همین‌جا و فقط یک بار داده می‌شود؛ عکسِ جدول هم ثبت می‌شود */
  const no = await recordCommission(env, aid, { expertId: ex.id, channel: "panel" });
  await env.DB.batch([ev(env, `expert:${ex.id}`, "commission", null, null, { assignment_id: aid, commission_no: no })]);
  return { ok: true, commission_no: no };
}

/* تصمیم کارشناس و تأیید/ردِ مدیر: worker/decisions.js */

/* ------------------------------------------------------------------ */
/* مشترک: کانال‌ها، قالب‌ها، امتیازها                                     */
/* ------------------------------------------------------------------ */
/**
 * «📚 قالب‌های پیام»: قالب‌های کارشناس (خودش و مشترک)، «قالب‌های آماده»ی «✉️ پیام اول» (فقط‌خواندنی، برای «کپی برای ویرایش»)، همهٔ
 * جای‌خالی‌ها، و با item_id زمینهٔ پرکردنِ همان قلم برای پیش‌نمایش و «پیام»ِ جستجوی هوشمند (ai-agent.js:tplCtx)
 */
async function templatesList(env, who, itemId) {
  const rows = (await env.DB.prepare("SELECT * FROM templates WHERE expert_id IS NULL OR expert_id=? ORDER BY id").bind(who.expert ? who.expert.id : -1).all()).results || [];
  const ctx = who.expert && itemId ? await tplCtx(env, who.expert, itemId).catch(() => null) : null;
  return { templates: rows, std: stdList(), tokens: TEMPLATE_TOKENS, ctx };
}
/**
 * سنجشِ افشای متنِ قالب پیش از ذخیره (first-msg.js:tplCheck): قالب برای همه می‌رود — نامِ تأمین‌کنندگانِ فهرست‌های دعوتِ همین ارجاع
 * (با item_id)، شمارِ پیشنهادها، واژه‌های درونی و تعهد ← ۴۲۲. هشدارها (فوریت) برمی‌گردند.
 */
async function templateCheck(env, who, b) {
  const names = who.expert && int(b && b.item_id) ? await tplNames(env, who.expert, int(b.item_id)) : [];
  const c = tplCheck(T(b && b.body), names);
  if (c.block.length) throw new HttpError(`این قالب ذخیره نشد: ${c.block.join("، ")}. قالب برای همهٔ گیرندگان می‌رود — نامِ گیرنده را با {تامین‌کننده} بگذارید و متنِ مخصوصِ یک نفر را با «✏️ ویرایشِ متن»ِ همان ردیف بنویسید.`, 422, { block: c.block });
  return c;
}
async function scoresGet(env) {
  const scores = (await env.DB.prepare("SELECT * FROM expert_scores").all()).results || [];
  const weights = (await env.DB.prepare("SELECT * FROM weights").all()).results || [];
  return { scores, weights };
}
async function scoresPut(env, body) {
  /* هر تغییرِ امتیاز کارشناس یا ضریب گروه/پروژه با مقدار قبلی در تاریخچه می‌ماند */
  const stmts = await scoresHistoryStmts(env, body || {}, "manager");
  for (const s of body.scores || []) stmts.push(env.DB.prepare("INSERT INTO expert_scores (expert_id,kind,key,score) VALUES (?,?,?,?) ON CONFLICT(expert_id,kind,key) DO UPDATE SET score=excluded.score").bind(int(s.expert_id), T(s.kind), T(s.key), Math.max(0, Math.min(5, int(s.score, 0)))));
  for (const w of body.weights || []) stmts.push(env.DB.prepare("INSERT INTO weights (kind,key,w) VALUES (?,?,?) ON CONFLICT(kind,key) DO UPDATE SET w=excluded.w").bind(T(w.kind), T(w.key), Number(w.w) || 1));
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  return scoresGet(env);
}

/* زیرساخت اتصال‌های خارجی — هنوز وصل نشده؛ پاسخ ساخت‌یافته تا UI برچسب «در انتظار اتصال» بزند */
const NOT_CONNECTED = (what) => json({ available: false, message: `${what} هنوز به سامانه وصل نشده است؛ زیرساختش آماده است و در مرحلهٔ بعد فعال می‌شود.` }, 200);

/* ------------------------------------------------------------------ */
/* نامهٔ پیوست کمیسیون — همان مسیر بات، این بار از پنل                    */
/*                                                                      */
/* ضبط یا بارگذاری صوت ← ElevenLabs ← متنِ قابل ویرایش برای تأیید ←      */
/* انتخاب اقلامِ موضوع ← نگارش و فایل Word روی سربرگ.                    */
/*                                                                      */
/* منطقش همان منطق بات است (ADR-0008: هر دو ورودی یک اعتبارسنجی و یک     */
/* قاعده دارند): نگارش و رونویسی در worker/letter.js و ساخت فایل در      */
/* worker/docx.js است و این‌جا فقط همان ارکستراسیونی است که              */
/* bot.js:startLetter…makeLetter برای تلگرام دارد. وضعیت‌ها و جدول       */
/* `letters` هم یکی است، پس نامه‌ای که در پنل شروع شود در تلگرام هم       */
/* همان است و برعکس.                                                    */
/* ------------------------------------------------------------------ */
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
/* همان دو مرزی که بات می‌گذارد: کمتر از این نامه نمی‌شود، بیشتر از این برای مدل زیادی است */
const LETTER_MIN = 15, LETTER_MAX = 4000;
/* نامه‌ای که هنوز متنش را می‌شود عوض کرد. `failed` هم هست چون وقتی نگارش شکست
   می‌خورد (کلید مدل، سقف نرخ) متنِ کارشناس سالم است و نباید دوباره بگویدش. */
const LETTER_OPEN = ["need_voice", "transcribed", "failed"];
/* پسوند کلیدِ انبار از نوع صوت — مرورگر webm/mp4 می‌دهد، تلگرام ogg */
const AUDIO_EXT = { "audio/webm": ".webm", "audio/ogg": ".ogg", "audio/mp4": ".m4a", "audio/mpeg": ".mp3", "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/aac": ".aac", "audio/flac": ".flac" };
const audioExt = (type) => AUDIO_EXT[String(type || "").split(";")[0].trim().toLowerCase()] || ".webm";

const letterView = (L) => ({
  id: L.id, state: L.state, transcript: L.transcript,
  body: L.letter_json ? JSON.parse(L.letter_json) : null,
  meta: L.meta_json ? JSON.parse(L.meta_json) : null,
  hasFile: !!L.docx_key, hasVoice: !!L.voice_key, updated_at: L.updated_at,
});

/** نامهٔ خواسته‌شده (یا آخرین نامهٔ همین ارجاع) — شناسه همیشه با ارجاع سنجیده می‌شود (INV-11) */
async function letterOf(env, aid, id) {
  const L = id
    ? await env.DB.prepare("SELECT * FROM letters WHERE id=? AND assignment_id=?").bind(id, aid).first()
    : await env.DB.prepare("SELECT * FROM letters WHERE assignment_id=? ORDER BY id DESC LIMIT 1").bind(aid).first();
  if (!L) throw new HttpError("نامه‌ای برای این ارجاع باز نشده است.", 404);
  return L;
}
/* خطای letter.js/extract.js پیام فارسیِ آمادهٔ نمایش دارد؛ بدون این، پنل «خطای داخلی» می‌بیند */
const asHttp = (e) => (e instanceof ExtractError ? new HttpError(e.message, e.status || 502) : e);

/** فایل Wordِ آخرین نامهٔ یک ارجاع — پنل کارشناس، مدیر و پشتیبانی (دسترسی را مسیر پیش از این سنجیده) */
async function letterFileOut(env, aid) {
  const L = await env.DB.prepare("SELECT * FROM letters WHERE assignment_id=? AND docx_key IS NOT NULL ORDER BY id DESC LIMIT 1").bind(aid).first();
  const store = storage(env);
  if (!L || !store) throw new HttpError("نامه‌ای برای این ارجاع ساخته نشده است.", 404);
  const f = await store.get(L.docx_key);
  if (!f) throw new HttpError("فایل نامه در انبار نیست.", 404);
  return new Response(f.body, { headers: {
    "content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent("نامه.docx")}`,
    "cache-control": "private, no-store",
  } });
}

/** برگهٔ درخواست خرید یا جدول کمیسیونِ یک ارجاع — پنل کارشناس، مدیر و پشتیبانی (دسترسی را مسیر پیش از این سنجیده) */
async function sheetOut(env, aid, kind, url) {
  const d = await bundleData(env, aid, await getSettings(env), env.COMPANY || "تونل سد آریانا");
  const cd = { ...d, notes: d.assignment.notes };
  /* format=html: همان برگه برای پیش‌نمایش و چاپ پنل، از همان مدلی که فایل را می‌سازد */
  if (url.searchParams.get("format") === "html") {
    return json(kind === "request" ? { html: requestHtml(d), css: REQUEST_CSS } : { html: commissionHtml(cd), css: SHEET_CSS });
  }
  /* برگهٔ درخواست خرید فایل Word است (قالب چاپ راهکاران)، جدول کمیسیون xlsx واقعی (فرم TSA-PS-FO-02) */
  const isReq = kind === "request";
  const body = isReq ? await renderRequestDoc(d) : await commissionXlsx(cd);
  const name = `${isReq ? "درخواست-خرید" : "کمیسیون"}-${d.request.id}.${isReq ? "docx" : "xlsx"}`;
  return new Response(body, { headers: {
    "content-type": isReq ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : XLSX_MIME,
    "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    "cache-control": "private, no-store",
  } });
}

/* ------------------------------------------------------------------ */
/* روتر                                                                 */
/* ------------------------------------------------------------------ */
async function route(request, env, ctx) {
  env = guardEnv(env);   /* نگهبانِ بودجهٔ خواندنِ D1 (d1-guard.js) — فقط می‌شمارد، رفتار عوض نمی‌شود */
  const url = new URL(request.url);
  let path = url.pathname.startsWith(PREFIX) ? url.pathname.slice(PREFIX.length) : url.pathname;
  if (!path.startsWith("/")) path = "/" + path;
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  const m = request.method.toUpperCase();

  if (m === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": url.origin, "access-control-allow-headers": "content-type,x-manager-code,x-expert-code,x-role,x-sp-session,x-tg-init,x-support-token", "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS" } });

  try {
    await ensureSchema(env);
    env = await withSecureConfig(env);

    if (path === "/health") return json({ ok: true, schema: true, time: now(), managerConfigured: !!(await managerCode(env)), botConfigured: !!env.TG_BOT_TOKEN, storage: storageInfo(env) });

    /* پلِ سرورِ شرکت (worker/relay.js): برنامهٔ پل با هدرِ x-relay-key (راز RELAY_KEY) پیامک‌های صف را می‌گیرد و نتیجه را
       می‌دهد، پیامکِ آزمایشی را از همان راهِ سامانه می‌فرستد و هر شب نسخهٔ پشتیبانِ پایگاه داده را صفحه‌به‌صفحه می‌خواند */
    if (path === "/relay/sync" && m === "POST") return json(await relaySync(env, request, { raise: (a) => raiseAlarm(env, a, ctx) }));
    if (path === "/relay/patterns" && m === "GET") return json(relayPatterns(env, request));
    /* {to, text?, pattern?: {key, params}} — بی متن، همان «پیامک آزمایشی» (با الگوی test) */
    if (path === "/relay/test" && m === "POST") {
      relayAuth(env, request);
      const b = await readJson(request);
      const text = T(b.text).slice(0, 300);
      const pattern = b.pattern && typeof b.pattern === "object" && T(b.pattern.key) ? { key: T(b.pattern.key), params: b.pattern.params || {} } : text ? null : relayTestPattern();
      try { return json(await sendSms(env, b.to, text || relayTestText(), pattern ? { pattern } : {})); }
      catch (e) { throw new HttpError(String((e && e.message) || e).slice(0, 300)); }
    }
    if (path === "/relay/backup/schema" && m === "GET") return json(await relayBackupSchema(env, request));
    if (path === "/relay/backup/rows" && m === "GET") return json(await relayBackupRows(env, request, url));

    /* ---------- بات تلگرام ---------- */

    /* وبهوک: تلگرام صدا می‌زند، نه کاربر. احراز هویت با هدر رازِ setWebhook انجام
       می‌شود و بس. همیشه ۲۰۰ برمی‌گردد — هر چیز دیگری باعث می‌شود تلگرام همان
       آپدیت را بارها دوباره بفرستد. */
    if (path === "/tg/webhook" && m === "POST") {
      if (!env.TG_WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TG_WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      const u = await request.json().catch(() => null);
      if (!u || !u.update_id) return json({ ok: true });
      /* آپدیت تکراری (تلگرام در صورت نگرفتن ۲۰۰ دوباره می‌فرستد) دوبار اجرا نشود */
      const fresh = await env.DB.prepare("INSERT INTO tg_seen (update_id,seen_at) VALUES (?,?) ON CONFLICT(update_id) DO NOTHING").bind(u.update_id, now()).run();
      if (!fresh.meta.changes) return json({ ok: true, duplicate: true });
      await handleUpdate(env, u, ctx);
      return json({ ok: true });
    }

    /* وبهوکِ بات تیمی (Supply Senior): فقط ثبتِ گفت‌وگوی تیم کارشناس ارشد و /stop. همان راز. شناسهٔ
       آپدیتِ دو بات از هم مستقل است، پس در tg_seen با علامت منفی جدا نگه داشته می‌شود. */
    if (path === "/tg/team-webhook" && m === "POST") {
      if (!env.TG_WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TG_WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      const u = await request.json().catch(() => null);
      if (!u || !u.update_id) return json({ ok: true });
      const fresh = await env.DB.prepare("INSERT INTO tg_seen (update_id,seen_at) VALUES (?,?) ON CONFLICT(update_id) DO NOTHING").bind(-Math.abs(u.update_id), now()).run();
      if (!fresh.meta.changes) return json({ ok: true, duplicate: true });
      await handleTeamUpdate(env, u);
      return json({ ok: true });
    }

    /* وبهوکِ بات مکاتبات تأمین‌کنندگان (پنل تأمین‌کننده، worker/sp-bot.js). همان راز؛ شناسهٔ آپدیت در
       بازهٔ جدای خودش در tg_seen (منفی و دور از بازهٔ بات تیمی). */
    if (path === "/tg/sp-webhook" && m === "POST") {
      if (!env.TG_WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TG_WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      const u = await request.json().catch(() => null);
      return json(await receiveSpUpdate(env, u, ctx));
    }

    /* وبهوکِ بات ویس (ویس ← متن، worker/voice-bot.js). همان راز؛ شناسهٔ آپدیت در بازهٔ جدای خودش در tg_seen. */
    if (path === "/tg/vb-webhook" && m === "POST") {
      if (!env.TG_WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TG_WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      const u = await request.json().catch(() => null);
      if (!u || !u.update_id) return json({ ok: true });
      const fresh = await env.DB.prepare("INSERT INTO tg_seen (update_id,seen_at) VALUES (?,?) ON CONFLICT(update_id) DO NOTHING").bind(-(Math.abs(u.update_id) + 2e12), now()).run();
      if (!fresh.meta.changes) return json({ ok: true, duplicate: true });
      await handleVbUpdate(env, u);
      return json({ ok: true });
    }
    /* فراموشیِ رمزِ ویس (حالتِ صوتِ بات مکاتبات «sp» یا بات ویس «vb»): فقط مدیر؛ رمز برمی‌گردد به VOICE_PASS */
    if (path === "/voice/reset" && m === "POST") {
      await requireManager(request, env);
      const b = await readJson(request);
      if (!["sp", "vb"].includes(b.bot)) throw new HttpError("bot باید sp یا vb باشد.");
      await resetVoicePass(env, b.bot);
      return json({ ok: true, bot: b.bot });
    }

    /* صفحهٔ مناقصهٔ تأمین‌کننده (worker/tender.js) — مزایدهٔ معکوسِ زنده، ورود هر بار با رمزِ پیامکی */
    if (path === "/tender/market" && m === "GET") return json(await tenderMarket(env));
    {
      const tm = /^\/tender\/([0-9a-f]{6,20})\/(info|pass|login|logout|state|bid|fixreq|proxy|accept|pref|lots)$/.exec(path);
      if (tm) {
        const [, code, act] = tm;
        if (act === "info" && m === "GET") return json(await tenderPublic(env, code, ctx));
        if (act === "pass" && m === "POST") return json(await tenderSendPass(env, code, await readJson(request)));
        if (act === "login" && m === "POST") return json(await tenderLogin(env, code, await readJson(request)));
        if (act === "logout" && m === "POST") return json(await tenderLogout(env, request));
        if (act === "state" && m === "GET") return json(await tenderStateOf(env, request, code, url, ctx));
        if (act === "bid" && m === "POST") return json(await tenderBid(env, request, code, await readJson(request), ctx));
        if (act === "fixreq" && m === "POST") return json(await tenderFixRequest(env, request, code, await readJson(request), ctx));
        if (act === "proxy" && m === "POST") return json(await tenderProxy(env, request, code, await readJson(request), ctx));
        if (act === "accept" && m === "POST") return json(await tenderAccept(env, request, code));
        if (act === "pref" && m === "POST") return json(await tenderPref(env, request, code, await readJson(request)));
        if (act === "lots" && m === "GET") return json(await tenderLots(env, request, code));
      }
    }

    /* پنل تأمین‌کننده و صفحهٔ مکاتبات کارشناس (worker/sp-api.js) */
    if (path.startsWith("/sp/")) {
      const r = await spRoute(request, env, ctx, path, m, url, { requireExpert, readJson, json, flush: (k) => flush(env, ctx, k) });
      if (r) return r;
    }
    /* تب «کارشناس هوشمند» پنل کارشناس (worker/ai-agent.js) */
    if (path.startsWith("/ai/")) {
      const r = await aiRoute(request, env, ctx, path, m, url, { requireExpert, readJson, json });
      if (r) return r;
    }

    /* کارشناس لینک اتصال می‌گیرد (TG-03) */
    if (path === "/tg/link" && m === "POST") {
      const ex = await requireExpert(request, env);
      if (!env.TG_BOT_TOKEN) return NOT_CONNECTED("بات تلگرام");
      return json(await makeLink(env, ex.id));
    }
    if (path === "/tg/status" && m === "GET") {
      const who = await requireAny(request, env);
      if (who.expert) {
        const e = await env.DB.prepare("SELECT telegram_chat FROM experts WHERE id=?").bind(who.expert.id).first();
        return json({ connected: !!(e && e.telegram_chat), botConfigured: !!env.TG_BOT_TOKEN, bot: env.TG_BOT_USERNAME || null });
      }
      const rows = (await env.DB.prepare("SELECT id,name,label,telegram_chat FROM experts WHERE active=1 ORDER BY name").all()).results || [];
      const mgr = await env.DB.prepare("SELECT value FROM settings WHERE key='managerChat'").first();
      return json({
        botConfigured: !!env.TG_BOT_TOKEN, bot: env.TG_BOT_USERNAME || null,
        managerChannel: mgr ? JSON.parse(mgr.value) : null,
        experts: rows.map((r) => ({ id: r.id, name: r.name, label: r.label, connected: !!r.telegram_chat })),
        outbox: (await env.DB.prepare("SELECT status, COUNT(*) AS n FROM outbox GROUP BY status").all()).results || [],
      });
    }
    /* مدیر: ثبت/بررسی وبهوک روی تلگرام */
    if (path === "/tg/setup" && m === "POST") {
      await requireManager(request, env);
      if (!env.TG_BOT_TOKEN || !env.TG_WEBHOOK_SECRET) return NOT_CONNECTED("بات تلگرام");
      const api = telegram(env);
      await api.setWebhook(`${url.origin}${PREFIX}/tg/webhook`, env.TG_WEBHOOK_SECRET);
      /* بات تیمی کارشناسان ارشد هم اگر توکنش ست شده */
      const team = env.TG_TEAM_BOT_TOKEN ? await ensureTeamWebhook(env, url.origin, true).catch((e) => ({ error: e.message })) : null;
      /* بات مکاتبات تأمین‌کنندگان هم اگر توکنش ست شده */
      const sp = env.TG_SP_BOT_TOKEN ? await ensureSpWebhook(env, url.origin, true).catch((e) => ({ error: e.message })) : null;
      /* و بات ویس */
      const vb = env.TG_VB_BOT_TOKEN ? await ensureVbWebhook(env, url.origin, true).catch((e) => ({ error: e.message })) : null;
      return json({ ok: true, me: await api.getMe(), webhook: await api.getWebhookInfo(), team, sp, vb });
    }
    if (path === "/tg/setup" && m === "GET") {
      await requireManager(request, env);
      if (!env.TG_BOT_TOKEN) return NOT_CONNECTED("بات تلگرام");
      const api = telegram(env);
      return json({ me: await api.getMe(), webhook: await api.getWebhookInfo() });
    }
    /* گفت‌وگوهای نیمه‌کارهٔ بات — برای پشتیبانی: وقتی کارشناس می‌گوید «بات گیر کرده»،
       مدیر می‌تواند ببیند کجای کار مانده است. */
    if (path === "/tg/flows" && m === "GET") {
      await requireManager(request, env);
      return json({
        flows: (await env.DB.prepare(
          `SELECT f.id, f.kind, f.step, f.assignment_id, f.created_at, f.expires_at, e.name AS expert
           FROM tg_flows f JOIN experts e ON e.id=f.expert_id
           WHERE f.done_at IS NULL AND f.expires_at>? ORDER BY f.id DESC LIMIT 50`,
        ).bind(now()).all()).results || [],
        uploads: (await env.DB.prepare(
          `SELECT u.id, u.state, u.filename, u.assignment_id, u.options_json, u.created_at, e.name AS expert
           FROM tg_uploads u JOIN experts e ON e.id=u.expert_id
           WHERE u.done_at IS NULL AND u.expires_at>? ORDER BY u.id DESC LIMIT 50`,
        ).bind(now()).all()).results || [],
      });
    }
    /* اجرای دستی چرخهٔ هشدار — برای تست؛ همان کاری که Cron می‌کند */
    if (path === "/tg/tick" && m === "POST") { await requireManager(request, env); return json(await scheduled(env)); }

    /* --- اعلانِ گوشی و مرورگر (worker/push.js): کلید عمومی برای همه؛ ثبت و آزمایش با ورودِ همان نقش --- */
    if (path === "/push/key" && m === "GET") return json({ key: (await vapidKeys(env)).pub });
    if (path === "/push/unsubscribe" && m === "POST") { const b = await readJson(request); return json(await pushUnsubscribe(env, b.endpoint)); }
    if ((path === "/push/subscribe" || path === "/push/test") && m === "POST") {
      const b = await readJson(request);
      const who = await pushWho(request, env, b.role);
      if (path === "/push/subscribe") return json(await pushSubscribe(env, who.role, who.uid, b.sub, request.headers.get("User-Agent")));
      return json(await pushTo(env, who, { title: "اعلان‌های تدارکات روشن است ✓", body: `${who.name ? `${who.name}، ` : ""}از این به بعد خبرهای مربوط به شما روی همین دستگاه می‌آید.`, url: PUSH_HOME[who.role], tag: "push-test" }));
    }

    /* --- «دستیار سامانه» در کشوی راهنما (worker/help-bot.js): فقط کارکنان، هر کس با ورودِ نقشِ خودش --- */
    if (path.startsWith("/director/")) return await directorRoute(request,env,path,url,{requireManager,readJson,json});
    if (path.startsWith("/expert-assistant/")) {
      const ex = await requireExpert(request,env);
      if (m === "POST" && ["/expert-assistant/ask","/expert-assistant/prepare","/expert-assistant/confirm","/expert-assistant/memory"].includes(path)) {
        return await assistantRoute(request,env,ex,path,{json,readJson,commission,spRoute,ctx,requireExpert,flush:(k)=>flush(env,ctx,k)});
      }
      return await voiceRoute(request,env,ex,path,url,{json,readJson});
    }
    if (path === "/help/chat" || path === "/help/chat/clear") {
      const b = m === "POST" ? await readJson(request) : {};
      const w = await pushWho(request, env, m === "GET" ? url.searchParams.get("role") : b.role);
      const who = { role: w.role, uid: w.uid, name: w.first || null };
      if (path === "/help/chat" && m === "GET") return json(await helpHistory(env, who));
      if (path === "/help/chat" && m === "POST") return json(await helpAsk(env, who, b));
      if (path === "/help/chat/clear" && m === "POST") return json(await helpClear(env, who));
    }

    /* --- ورود --- */
    /* تب «پشتیبانی» صفحهٔ اول: وضعیت کارت‌ها برای همه خواندنی است، نوشتن با رمز تب */
    if (path === "/site" && m === "GET") return json(await siteState(env));
    /* رمز تب هم چهاررقمی است (یا کد مدیر): همان نگهبانِ کدهای نادرست (worker/auth-guard.js) */
    const siteGuarded = async (code, fn) => {
      const g = await guardOpen(env, request);
      try { return await fn(); } catch (e) {
        if (e instanceof HttpError && e.status === 401) await recordFail(env, g.k, code, { win: g.win, what: "رمزِ تب پشتیبانی" }).catch(() => {});
        throw e;
      }
    };
    /* «🔐 دسترسی و API» در چرخ‌دندهٔ صفحهٔ اصلی؛ همان رمز تب و نگهبان تلاش‌های ناموفق */
    if (path === "/site/access" && m === "GET") {
      const code = request.headers.get("X-Site-Code");
      return json(await siteGuarded(code, async () => { await siteLogin(env, code); return { ...await secureOverview(env), legal_users: await listLegalUsers(env) }; }));
    }
    if (path === "/site/access/save" && m === "POST") {
      const body = await readJson(request), code = request.headers.get("X-Site-Code") || body.code;
      return json(await siteGuarded(code, async () => { await siteLogin(env, code); return { ...await saveSecureConfigVerified(env, body), legal_users: await listLegalUsers(env) }; }));
    }
    if (path === "/site/access/legal-user" && m === "POST") {
      const body = await readJson(request), code = request.headers.get("X-Site-Code") || body.code;
      return json(await siteGuarded(code, async () => { await siteLogin(env, code); return { ok: true, legal_users: await saveLegalUser(env, body) }; }));
    }
    if (path === "/site/access/test" && m === "POST") {
      const body = await readJson(request), code = request.headers.get("X-Site-Code") || body.code;
      return json(await siteGuarded(code, async () => { await siteLogin(env, code); return testSecureService(env, body.kind); }));
    }
    if (path === "/site/login" && m === "POST") { const b = await readJson(request); return json(await siteGuarded(b.code, () => siteLogin(env, b.code))); }
    if (path === "/site" && m === "PUT") {
      const b = await readJson(request);
      const code = request.headers.get("X-Site-Code") || b.code;
      return json(await siteGuarded(code, () => putSite(env, b, code)));
    }
    /* «📶 پیامک و پشتیبان‌گیری» در همان تب (worker/site.js ← worker/relay.js) */
    if (path === "/site/sms" && m === "GET") { const code = request.headers.get("X-Site-Code"); return json(await siteGuarded(code, () => siteSms(env, code))); }
    if (path === "/site/sms/test" && m === "POST") {
      const b = await readJson(request);
      const code = request.headers.get("X-Site-Code") || b.code;
      return json(await siteGuarded(code, () => siteSmsTest(env, code, b.to)));
    }

    if (path === "/login" && m === "POST") {
      const b = await readJson(request);
      /* رقم فارسی در Headers خطای داخلی می‌داد (هدر فقط نویسهٔ لاتین می‌پذیرد) و در جدول هم پیدا نمی‌شد */
      const code = asciiDigits(b.code);
      if (b.role === "manager") { await requireManager({ headers: { get: () => code } }, env); return json({ role: "manager" }); }
      const ex = await env.DB.prepare("SELECT id,name,label,code,senior FROM experts WHERE code=? AND active=1").bind(code).first();
      if (!ex) throw new HttpError("کد کارشناسی معتبر نیست.", 401);
      return json({ role: "expert", expert: { ...ex, senior: ex.senior ? 1 : 0 } });
    }
    if (path === "/me") {
      const who = await requireAny(request, env);
      if (who.expert) {
        /* زیرمجموعه‌های کارشناس ارشد — برای «ارجاع به تیم» و تب تیم */
        const team = who.expert.senior ? (await env.DB.prepare("SELECT id,name,label FROM experts WHERE senior_id=? AND active=1 ORDER BY name").bind(who.expert.id).all()).results || [] : [];
        const ai = await env.DB.prepare("SELECT mode FROM ai_agents WHERE expert_id=?").bind(who.expert.id).first().catch(() => null);
        return json({ ...who, expert: { ...meOut(who.expert), ai: ai ? ai.mode : null }, team });
      }
      return json(who);
    }

    /* --- تنظیمات و کارشناسان --- */
    if (path === "/settings" && m === "GET") { await requireAny(request, env); return json(await getSettings(env)); }
    if (path === "/settings" && m === "PUT") { await requireManager(request, env); return json(await putSettings(env, await readJson(request))); }
    /* فقط مدیر: کد ورودِ همهٔ کارشناسان در این فهرست است و کد همان رمز است (پنل کارشناس این مسیر را نمی‌خواند) */
    if (path === "/experts" && m === "GET") { await requireManager(request, env); return json({ experts: await listExperts(env) }); }
    /* افزودن کارشناس — کارکنان عوض می‌شوند و نباید برای هر نفر تازه استقرار لازم باشد */
    if (path === "/experts" && m === "POST") {
      await requireManager(request, env);
      /* کد ورودِ کارشناسِ تازه را سامانه می‌سازد و فقط پنل پشتیبانی نشانش می‌دهد (مدیر کد نمی‌بیند) */
      const r = await addExpert(env, { ...(await readJson(request)), code: await freeCode(env) });
      delete r.code;
      return json(r);
    }
    /* «⏱ با مهلت / 🤖 خودکار»ِ مکاتباتِ کارشناس هوشمند — فقط خودِ کارشناس (worker/ai-supervise.js). مهلتِ پیشنهادهای معطل با تنظیمِ
       تازه از نو حساب می‌شود و «خودکار» همه را همین حالا می‌فرستد (ai-agent.js:propsRetime). */
    if (path === "/me/supervise" && (m === "GET" || m === "PUT")) {
      const ex = await requireExpert(request, env);
      if (m === "GET") return json({ cfg: await getSup(env, ex.id), fa: SUP_FA, min: SUP_MIN, max: SUP_MAX, hold_ok: await holdOn(env) });
      const cfg = await saveSup(env, ex.id, await readJson(request));
      const sent = await propsRetime(env, ex.id, cfg);
      return json({ ok: true, cfg, sent });
    }
    /* کارهای سمتِ مرورگرِ کارشناس که سرور نمی‌بیند (کپیِ پیام) — برای «📊 کارکرد کارشناسان»ِ پنل پشتیبانی */
    if (path === "/me/activity" && m === "POST") {
      const ex = await requireExpert(request, env);
      const b = await readJson(request);
      if (b.kind !== "msg_copy") throw new HttpError("نوعِ کار ناشناخته است.", 422);
      const it = int(b.item_id) ? await env.DB.prepare("SELECT i.id, i.request_id FROM items i JOIN assignments a ON a.id=i.assignment_id WHERE i.id=? AND a.expert_id=?").bind(int(b.item_id), ex.id).first() : null;
      await ev(env, `expert:${ex.id}`, "msg_copy", it ? it.request_id : null, it ? it.id : null,
        { supplier: T(b.supplier).slice(0, 120) || null, template: T(b.template).slice(0, 120) || null, chars: int(b.chars) || 0 }).run();
      return json({ ok: true });
    }
    /* کارشناس کد ورود خودش را عوض می‌کند (صفحهٔ «حساب من»): کد فعلی لازم است */
    if (path === "/me/code" && m === "PUT") {
      const ex = await requireExpert(request, env);
      const b = await readJson(request);
      if (T(b.current) !== String(ex.code)) throw new HttpError("کد فعلی درست نیست.", 403);
      /* فاز ۰: کدِ گرفته‌شده (مالِ مدیر یا کارشناس دیگر) یک پیام دارد و روزی ۵ بار — وگرنه این مسیر کدها را لو می‌داد */
      const g = await codeChangeOpen(env, ex.id);
      try { return json(await setExpertCode(env, ex.id, b.code)); } catch (e) {
        if (e instanceof HttpError && e.status === 409) await codeChangeConflict(env, g, asciiDigits(b.code)).catch(() => {});
        throw e;
      }
    }

    /* خودآزمون سرویس‌های بیرونی — تلگرام، انبار فایل، تبدیل صوت، مدل، دیتابیس */
    if (path === "/selftest" && m === "GET") { await requireManager(request, env); return json(await selfTest(env)); }

    /* حذف درخواست — با همهٔ چیزهایی که به آن آویزان‌اند.
       فایل‌های ذخیره‌شده هم پاک می‌شوند، وگرنه در انبار یتیم می‌مانند و
       فضای رایگان را بی‌دلیل پر می‌کنند. */
    if (path === "/requests/delete" && m === "POST") {
      await requireManager(request, env);
      const b = await readJson(request);
      const all = b.all === true;
      const ids = Array.isArray(b.ids) ? b.ids.map((x) => T(x)).filter(Boolean) : [];
      if (all && T(b.confirm) !== "پاک کن") throw new HttpError("برای پاک کردن همهٔ درخواست‌ها باید عبارت «پاک کن» را تأیید کنید.", 422);
      if (!all && !ids.length) throw new HttpError("هیچ درخواستی انتخاب نشده است.");
      return json(await deleteRequests(env, all ? null : ids));
    }

    /* تعطیلات رسمی (SLA-01) — بدون این، مهلت‌ها وسط نوروز هم می‌شمارند */
    if (path === "/holidays" && m === "GET") { await requireAny(request, env); return json({ holidays: (await env.DB.prepare("SELECT * FROM holidays ORDER BY date_j").all()).results || [] }); }
    if (path === "/holidays" && m === "PUT") {
      await requireManager(request, env);
      const b = await readJson(request); const list = Array.isArray(b.holidays) ? b.holidays : [];
      const t = now(); const bad = [];
      const rows = list.map((h) => {
        const raw = typeof h === "string" ? h : h && h.date_j;
        const d = jNorm(raw);
        if (!jValid(d)) { bad.push(raw); return null; }
        return [d, T(typeof h === "string" ? "" : h.title) || null];
      }).filter(Boolean);
      if (bad.length) throw new HttpError(`تاریخ نامعتبر: ${bad.slice(0, 5).join("، ")}`);
      const stmts = [env.DB.prepare("DELETE FROM holidays")];
      for (const [d, title] of rows) stmts.push(env.DB.prepare("INSERT OR REPLACE INTO holidays (date_j,title,updated_at) VALUES (?,?,?)").bind(d, title, t));
      await env.DB.batch(stmts);
      resetHolidayCache(); /* کش این isolate باطل می‌شود؛ بقیه حداکثر ۵ دقیقه بعد تازه می‌شوند */
      return json({ ok: true, count: rows.length });
    }
    let mm;
    /* هشدارهای مدیر (worker/alarms.js) — همان هشدارهای پنل پشتیبانی، «دیدم» جداگانه */
    if (path === "/alarms" && m === "GET") { await requireManager(request, env); return json(await alarmsList(env, "m", url)); }
    if ((mm = /^\/alarms\/(\d+)\/ack$/.exec(path)) && m === "POST") { await requireManager(request, env); return json(await alarmAck(env, "m", mm[1])); }

    /* --- «درخواست تغییر ۰۲»: دفتر تأمین‌کنندگان، پروفایل، نظرها، گراف و استراتژی استعلام (worker/cr-api.js) --- */
    if (path.startsWith("/sreg/") || path.startsWith("/cr/")) return await crRoute(request, env, path, m, url, { json, readJson, who: () => whoAll(request, env) });

    /* --- پنل «پشتیبانی» (worker/support.js): نظارتِ فقط‌خواندنی + تیک تأیید کمیسیون --- */
    if (path.startsWith("/support/")) {
      if (path === "/support/status" && m === "GET") return json(await supportStatus(env));
      if (path === "/support/setup" && m === "POST") return json(await supportSetup(env, await readJson(request)));
      if (path === "/support/login" && m === "POST") return json(await supportLogin(env, await readJson(request)));
      /* فراموشیِ رمز: فقط مدیر، با کد مدیر */
      if (path === "/support/reset" && m === "POST") { await requireManager(request, env); return json(await supportReset(env, await readJson(request))); }
      await requireSupport(request, env);
      /* «🧭 استراتژی و دفتر» و «🏷 تأمین‌کنندگان» (ردهٔ سوابق و مشخصات — فقط همین‌جا، نه زیرِ /sreg/* که کارشناس هم می‌رسد) */
      if (path.startsWith("/support/cr/") || path.startsWith("/support/sreg/") || path === "/support/graph" || path.startsWith("/support/strategy/")
        || path === "/support/suppliers" || path === "/support/supplier") {
        return await crSupportRoute(request, env, path, m, url, { json, readJson });
      }
      if (path === "/support/pass" && m === "POST") return json(await supportChangePass(env, await readJson(request)));
      /* مناقصه (worker/tender.js) */
      if (path === "/support/tenders" && m === "GET") return json(await tenderList(env, ctx, url.searchParams.get("fp")));
      if (path === "/support/tenders" && m === "POST") return json(await tenderCreate(env, await readJson(request)));
      /* ارجاع درخواست به مناقصه از تب «درخواست‌ها» ی پشتیبانی (همان کارِ گزینهٔ میز مدیر) */
      if (path === "/support/tender-refer" && m === "POST") return json(await tenderRefer(env, await readJson(request), "support", ctx));
      if (path === "/support/tender-unrefer" && m === "POST") return json(await tenderUnrefer(env, await readJson(request), "support"));
      if (path === "/support/tender-items" && m === "GET") return json(await tenderItems(env, url.searchParams.get("q")));
      if (path === "/support/tender-suppliers" && m === "GET") return json(await tenderSuppliers(env, url.searchParams.get("code")));
      if (path === "/support/tender-book" && m === "GET") return json(await tenderBook(env, url.searchParams.get("q")));
      if (path === "/support/tender-req-items" && m === "GET") return json(await tenderReqItems(env, url.searchParams.get("rid")));
      if (path === "/support/tender-settings" && m === "GET") return json(await tenderSettingsGet(env));
      if (path === "/support/tender-settings" && m === "PUT") return json(await tenderSettingsSave(env, await readJson(request)));
      if (path === "/support/tender-settings/test" && m === "POST") return json(await tenderSmsTest(env, await readJson(request)));
      if ((mm = /^\/support\/tenders\/(\d+)(?:\/(schedule|end|cancel|invite|invites|discover|link|csv|unrefer))?$/.exec(path))) {
        const tid = mm[1], act = mm[2] || "";
        if (!act && m === "GET") return json(await tenderDetail(env, tid, ctx, url.searchParams.get("fp")));
        if (!act && m === "PUT") return json(await tenderUpdate(env, tid, await readJson(request)));
        if (act === "schedule" && m === "POST") return json(await tenderSchedule(env, tid, await readJson(request)));
        if (act === "unrefer" && m === "POST") return json(await tenderUnrefer(env, { tender_id: tid }, "support"));
        if (act === "end" && m === "POST") return json(await tenderEnd(env, tid, await readJson(request), ctx));
        if (act === "link" && m === "POST") return json(await tenderToRequest(env, tid, await readJson(request)));
        if (act === "csv" && m === "GET") return await tenderCsv(env, tid);
        if (act === "cancel" && m === "POST") return json(await tenderCancel(env, tid, await readJson(request)));
        if (act === "invite" && m === "POST") return json(await tenderInviteSend(env, tid, await readJson(request)));
        if (act === "invites" && m === "POST") return json(await tenderInviteAdd(env, tid, await readJson(request)));
        if (act === "discover" && m === "POST") return json(await tenderDiscoverQueue(env, tid, await readJson(request)));
      }
      if ((mm = /^\/support\/tenders\/(\d+)\/invites\/(\d+)(?:\/(pass))?$/.exec(path))) {
        if (!mm[3] && m === "PUT") return json(await tenderInviteSet(env, mm[1], mm[2], await readJson(request)));
        if (mm[3] === "pass" && m === "POST") return json(await tenderPhonePass(env, mm[1], mm[2]));
      }
      if ((mm = /^\/support\/tenders\/(\d+)\/bids\/(\d+)$/.exec(path)) && m === "POST") return json(await tenderBidFix(env, mm[1], mm[2], await readJson(request)));
      /* برچسبِ اندازه و حداقلِ استعلامِ هر رده (worker/size.js) */
      if (path === "/support/size-rules" && m === "GET") return json({ rules: await getSizeRules(env) });
      if (path === "/support/size-rules" && m === "PUT") return json({ rules: await saveSizeRules(env, await readJson(request), "support") });
      if (path === "/support/desk" && m === "GET") {
        /* همان میز مدیر، بی امتیازها و تصمیم‌ها (with) و بی کد ورود و تلگرامِ کارشناسان */
        const du = new URL(url.origin);
        for (const k of ["from", "id", "scope", "limit", "offset"]) { const v = url.searchParams.get(k); if (v != null) du.searchParams.set(k, v); }
        const d = await desk(env, du);
        return json({ ...d, experts: d.experts.map(pubExpert) });
      }
      if (path === "/support/experts" && m === "GET") return json(await supportExperts(env));
      /* کدهای ورود (کارشناسان و مدیر) — فقط این‌جا دیده و عوض می‌شوند */
      if (path === "/support/codes" && m === "GET") return json(await supportCodes(env));
      if (path === "/support/codes" && m === "PUT") {
        const cb = await readJson(request);
        if (cb.manager !== undefined) await setManagerCode(env, cb.manager);
        if (cb.expert_id) await setExpertCode(env, int(cb.expert_id), cb.code, { reveal: true });
        return json(await supportCodes(env));
      }
      if ((mm = /^\/support\/experts\/(\d+)$/.exec(path)) && m === "GET") return json(await supportExpert(env, int(mm[1])));
      if (path === "/support/activity" && m === "GET") return json(await supportActivity(env, url));
      /* «📊 کارکرد کارشناسان» (worker/usage-report.js) */
      if (path === "/support/usage" && m === "GET") return json(await usageOverview(env, url));
      if ((mm = /^\/support\/usage\/(\d+)$/.exec(path)) && m === "GET") { const u = await usageExpert(env, int(mm[1]), url); if (!u) throw new HttpError("کارشناس پیدا نشد.", 404); return json(u); }
      if (path === "/support/threads" && m === "GET") return json(await supportThreads(env, url));
      if ((mm = /^\/support\/threads\/(\d+)$/.exec(path)) && m === "GET") return json(await supportThread(env, int(mm[1])));
      /* صدای پیامِ صوتی برای گفت‌وگوی قابِ گوشیِ پنل پشتیبانی (فقط‌خواندنی؛ مهر ۱۴۰۵) */
      if ((mm = /^\/support\/msg\/(\d+)\/voice$/.exec(path)) && m === "GET") {
        const row = await env.DB.prepare("SELECT meta_json, kind FROM sp_msgs WHERE id=?").bind(int(mm[1])).first();
        let v = {}; try { v = (JSON.parse((row && row.meta_json) || "{}").voice) || {}; } catch (_) { v = {}; }
        if (!row || row.kind !== "voice" || !v.key) throw new HttpError("این پیام صوتی پیدا نشد.", 404);
        const store = storage(env), fl = store ? await store.get(v.key) : null;
        if (!fl) throw new HttpError("صدای این پیام در انبار پیدا نشد.", 404);
        return new Response(fl.body, { headers: { "content-type": v.mime || fl.contentType || "audio/webm", "cache-control": "private, max-age=86400" } });
      }
      if ((mm = /^\/support\/assignments\/(\d+)$/.exec(path)) && m === "GET") return json(await assignmentDetail(env, int(mm[1]), { role: "manager" }));
      if ((mm = /^\/support\/assignments\/(\d+)\/sheet\/(request|commission)$/.exec(path)) && m === "GET") return sheetOut(env, int(mm[1]), mm[2], url);
      if ((mm = /^\/support\/assignments\/(\d+)\/letter\/file$/.exec(path)) && m === "GET") return letterFileOut(env, int(mm[1]));
      /* کارشناس هوشمند (فاز ۲): تیکِ «🤖 هوشمند / ✋ دستی» هر کارشناس و داشبوردِ کارهایش (worker/ai-agent.js:aiAdmin) */
      /* ⭐ ارزیابیِ کارشناس هوشمند: امتیازها و نظرهای کارشناسان، خروجیِ آموزش و برایند (worker/ai-feedback.js) */
      if (path === "/support/ai/feedback" && m === "GET") return json(await feedbackStats(env, url));
      if (path === "/support/ai/feedback/export" && m === "GET") return await feedbackExport(env, url);
      if (path === "/support/ai/feedback/summary" && m === "POST") return json(await feedbackSummary(env, await readJson(request)));
      if ((mm = /^\/support\/ai\/feedback\/(\d+)$/.exec(path)) && m === "GET") return json(await feedbackOne(env, int(mm[1])));
      if (path.startsWith("/support/ai/")) return await aiAdmin(request, env, ctx, path.slice("/support/ai".length), m, url, { json, readJson, flush: (k) => flush(env, ctx, k) });
      /* «🧩 تغییرات اقلام» (طرح «خرید هوشمند» فاز ۱): برای هر قلم یک پیام — فرقِ ساختارِ تأییدشده با پیشنهادِ سامانه — و تاریخچه‌اش */
      if (path === "/support/changes" && m === "GET") return json(await changesList(env, url));
      if ((mm = /^\/support\/changes\/(\d+)$/.exec(path)) && m === "GET") return json(await changeLog(env, int(mm[1])));
      /* نرخ دلار (worker/usd.js): پایهٔ «قیمت روز»ِ سوابق — وضعیت ربات روزانه، خواندن دستی از کانال و بارگذاری فایل */
      if (path === "/support/usd" || path.startsWith("/support/usd/")) return await usdAdmin(request, env, path.slice("/support/usd".length), m, url, { json, readJson });
      if (path === "/support/commission" && m === "GET") return json(await commissionList(env, url, await getSettings(env)));
      if (path === "/support/commission" && m === "POST") { const r = await setCommission(env, await readJson(request)); flush(env, ctx, r.notified); return json(r); }
      /* نتیجهٔ کمیسیون: برنده و علت برای هر قلم، و پیامِ تشکر به بقیهٔ تأمین‌کنندگان (worker/commission-result.js) */
      if (path === "/support/commission/result" && m === "GET") return json(await commissionResultGet(env, url));
      /* هشدارها (worker/alarms.js): باز کردنِ اضطراریِ گفت‌وگوی کارشناس هوشمند و …؛ شماره‌های پیامکِ هشدارِ مدیر و پشتیبان */
      if (path === "/support/alarms" && m === "GET") return json(await alarmsList(env, "s", url));
      if ((mm = /^\/support\/alarms\/(\d+)\/ack$/.exec(path)) && m === "POST") return json(await alarmAck(env, "s", mm[1]));
      if (path === "/support/alert-contacts" && m === "GET") return json(await alertContacts(env));
      if (path === "/support/alert-contacts" && m === "PUT") return json(await alertContactsSave(env, await readJson(request)));
      /* درگاه پیامک (worker/sms.js): وضعیتِ فقط‌خواندنی — کدام درگاه، وصل یا نه، چه چیزی ست نشده (بی هیچ کلید) — و «تستِ درگاه» بی
         فرستادنِ پیامک (اعتبارِ IPPanel یا گوشی‌های TextBee)؛ {provider} درگاهِ غیرفعالی را پیش از عوض کردنِ SMS_PROVIDER می‌سنجد */
      if (path === "/support/sms" && m === "GET") return json({ ...smsStatus(env), relay: relayOn(env) ? await relayStatus(env) : null });
      if (path === "/support/sms/check" && m === "POST") { const b = await readJson(request).catch(() => ({})); return json(await smsCheck(env, b && b.provider)); }
      /* «📨 پیامک آزمایشی»: یک پیامکِ واقعی از درگاهِ فعال (و با پل، از سرورِ شرکت) به شماره‌ای که پشتیبان می‌دهد */
      if (path === "/support/sms/test" && m === "POST") {
        const b = await readJson(request);
        try { return json(await sendSms(env, b.to, relayTestText(), { pattern: relayTestPattern() })); }
        catch (e) { throw new HttpError(String((e && e.message) || e).slice(0, 300)); }
      }
      if (path === "/support/commission/result" && m === "POST") { const r = await commissionResultSave(env, await readJson(request), env.COMPANY || "تونل سد آریانا"); flush(env, ctx, r.notified); return json(r); }
      throw new HttpError("مسیر پشتیبانی پیدا نشد.", 404);
    }

    if ((mm = /^\/experts\/(\d+)$/.exec(path)) && m === "PUT") {
      await requireManager(request, env);
      const eb = await readJson(request);
      if ("code" in eb) throw new HttpError("کد ورود کارشناس فقط از پنل پشتیبانی تغییر می‌کند.", 403);
      return json(await updateExpert(env, int(mm[1]), eb));
    }
    /* آبان ۱۴۰۵ (خواستهٔ مالک، ورود به فاز اجرایی): مدیر کد ورودِ هر کارشناس را از منوی «⋯» می‌بیند و کد تصادفیِ تازه می‌دهد؛
       «🎲 کد تصادفی برای همه» همهٔ کارشناسانِ فعال را یک‌جا کد تازه می‌دهد. کد تازه به تلگرامِ وصلِ کارشناس هم می‌رود. */
    if ((mm = /^\/experts\/(\d+)\/code$/.exec(path)) && m === "GET") {
      await requireManager(request, env);
      const e = await env.DB.prepare("SELECT id, name, code FROM experts WHERE id=? AND active=1").bind(int(mm[1])).first();
      if (!e) throw new HttpError("کارشناس پیدا نشد.", 404);
      return json({ id: e.id, code: String(e.code) });
    }
    if ((mm = /^\/experts\/(\d+)\/code$/.exec(path)) && m === "POST") {
      await requireManager(request, env);
      const r = await randomCodes(env, [int(mm[1])]);
      if (!r.length) throw new HttpError("کارشناس پیدا نشد.", 404);
      return json({ id: r[0].id, code: r[0].code });
    }
    if (path === "/experts/codes/random" && m === "POST") {
      await requireManager(request, env);
      const ids = ((await env.DB.prepare("SELECT id FROM experts WHERE active=1").all()).results || []).map((x) => x.id);
      return json({ ok: true, n: (await randomCodes(env, ids)).length });
    }
    /* تنظیم اعلانات خودِ کارشناس ارشد (تیک مرحله‌ها) و لینک اتصال گروه تیمش */
    /* تنظیم اعلانات کارشناس ارشد — همان تب مدیر برای تیم خودش: تیک مرحله‌هایی که در تلگرام تیمی
       اعلام شود، و آستانه‌های پایش (درصد مهلت) که برای کارشناسان زیر نظرش جای آستانه‌های مدیر را
       می‌گیرد. alert_thresholds: null یعنی «همان آستانه‌های مدیر». */
    if (path === "/me/alerts" && m === "PUT") {
      const ex = await requireExpert(request, env);
      if (!ex.senior) throw new HttpError("فقط کارشناس ارشد تنظیم اعلانات دارد.", 403);
      const b = await readJson(request);
      const sets = [], args = [];
      if ("alert_stages" in b) { sets.push("alert_stages=?"); args.push(JSON.stringify(stageTicks(b.alert_stages))); }
      let thr = ex.alert_thresholds, thrChanged = false;
      if ("alert_thresholds" in b) {
        thr = b.alert_thresholds == null ? null : parseThresholds(b.alert_thresholds);
        if (b.alert_thresholds != null && !thr) throw new HttpError("درصدها باید صعودی و بین ۱ تا ۱۰۰ باشند.");
        thrChanged = JSON.stringify(thr) !== JSON.stringify(ex.alert_thresholds);
        sets.push("alert_thresholds=?"); args.push(thr ? JSON.stringify(thr) : null);
      }
      if (sets.length) await env.DB.prepare(`UPDATE experts SET ${sets.join(",")} WHERE id=?`).bind(...args, ex.id).run();
      /* هشدارهای ارجاع‌های زندهٔ تیم با آستانه‌های تازه از نو چیده می‌شوند */
      const r = thrChanged ? await rescheduleTeam(env, ex.id, thr) : { rescheduled: 0 };
      return json({ ok: true, alert_stages: "alert_stages" in b ? stageTicks(b.alert_stages) : ex.alert_stages, alert_thresholds: thr, ...r });
    }
    /* «تلگرام تیمی» کارشناس ارشد: لینک یک‌بارمصرفِ بات تیمی (Supply Senior). وبهوکِ آن بات، اگر
       هنوز روی همین دامنه ثبت نشده، همین‌جا ثبت می‌شود تا بعد از استقرار کار دستی لازم نباشد. */
    if (path === "/tg/team-link" && m === "POST") {
      const ex = await requireExpert(request, env);
      if (!ex.senior) throw new HttpError("فقط کارشناس ارشد تلگرام تیمی دارد.", 403);
      if (!env.TG_TEAM_BOT_TOKEN && !env.TG_BOT_TOKEN) return NOT_CONNECTED("بات تلگرام");
      if (env.TG_TEAM_BOT_TOKEN && env.TG_WEBHOOK_SECRET) await ensureTeamWebhook(env, url.origin).catch((e) => console.error("team webhook", e && e.message));
      return json(await makeTeamLink(env, ex.id));
    }
    if (path === "/team" && m === "GET") {
      const ex = await requireExpert(request, env);
      if (!ex.senior) throw new HttpError("فقط کارشناس ارشد تیم دارد.", 403);
      return json(await teamDesk(env, ex));
    }
    if (path === "/team/delegate" && m === "POST") {
      const ex = await requireExpert(request, env);
      return json(await delegate(env, ex, await readJson(request), ctx));
    }
    if (path === "/scores" && m === "GET") { await requireAny(request, env); return json(await scoresGet(env)); }
    if (path === "/scores" && m === "PUT") { await requireManager(request, env); return json(await scoresPut(env, await readJson(request))); }
    /* محورهای ماتریس‌های ارجاع و مهلت هوشمند: گروه‌های اصناف دیتابیس و پروژه‌های گزارش */
    if (path === "/axes" && m === "GET") { await requireManager(request, env); return json(await axes(env)); }

    /* --- بارگذاری اکسل (مدیر) --- */
    if (path === "/import/begin" && m === "POST") { await requireManager(request, env); return json(await importBegin(env, await readJson(request))); }
    if (path === "/import/chunk" && m === "POST") { await requireManager(request, env); return json(await importChunk(env, await readJson(request))); }
    if (path === "/import/finish" && m === "POST") { await requireManager(request, env); return json(await importFinish(env, await readJson(request))); }
    if (path === "/import/apply" && m === "POST") { await requireManager(request, env); return json(await importApply(env, await readJson(request))); }
    /* برآوردِ قیمتِ اقلامِ تازه (worker/estimate.js): پنل مدیر بعد از بارگذاری پشتِ سرِ هم می‌زند تا left=false — هر بار یکی‌دو قلم */
    if (path === "/estimate/run" && m === "POST") {
      await requireManager(request, env);
      const b = await readJson(request);
      return json(await estimateRun(env, { importId: int(b && b.import_id) || null }));
    }
    if (path === "/import/history" && m === "GET") { await requireManager(request, env); return json(await historyFingerprints(env)); }
    if (path === "/import/history" && m === "POST") { await requireManager(request, env); return json(await importHistory(env, await readJson(request))); }
    if (path === "/imports" && m === "GET") { await requireManager(request, env); return json({ imports: (await env.DB.prepare("SELECT * FROM imports ORDER BY id DESC LIMIT 30").all()).results || [] }); }

    /* --- میز ارجاع (مدیر) --- */
    if (path === "/desk" && m === "GET") { await requireManager(request, env); return json(await desk(env, url)); }
    if (path === "/workload" && m === "GET") { await requireManager(request, env); return json(await workload(env)); }
    if (path === "/assign" && m === "POST") { await requireManager(request, env); return json(await assign(env, await readJson(request))); }
    if (path === "/assign/days" && m === "POST") { await requireManager(request, env); return json(await setDays(env, await readJson(request))); }
    if (path === "/assign/ai" && m === "POST") { await requireManager(request, env); const r = await setAiTick(env, await readJson(request)); flush(env, ctx, 1); return json(r); }
    if (path === "/assign/ai-req" && m === "POST") { await requireManager(request, env); const r = await setAiReq(env, await readJson(request)); flush(env, ctx, 1); return json(r); }
    if (path === "/dispatch" && m === "POST") { await requireManager(request, env); const r = await dispatch(env, await readJson(request)); flush(env, ctx, r.notified); return json(r); }
    if (path === "/reassign" && m === "POST") { await requireManager(request, env); const r = await reassign(env, await readJson(request)); flush(env, ctx, r.notified ? 1 : 0); return json(r); }
    if (path === "/unassign" && m === "POST") { await requireManager(request, env); return json(await unassign(env, await readJson(request))); }
    /* میز ارجاع: «🔨 ارجاع به مناقصه» به‌جای کارشناس، و برگرداندنش */
    if (path === "/tender-refer" && m === "POST") { await requireManager(request, env); return json(await tenderRefer(env, await readJson(request), "manager", ctx)); }
    if (path === "/tender-unrefer" && m === "POST") { await requireManager(request, env); return json(await tenderUnrefer(env, await readJson(request), "manager")); }
    if (path === "/items/state" && m === "POST") { await requireManager(request, env); const r = await setState(env, await readJson(request), "manager"); flush(env, ctx, r.notified); return json(r); }
    if (path === "/decisions" && m === "GET") { await requireManager(request, env); return json({ decisions: (await env.DB.prepare("SELECT d.*, e.name AS expert_name, a.request_id FROM decisions d JOIN experts e ON e.id=d.expert_id JOIN assignments a ON a.id=d.assignment_id WHERE d.approved_at IS NULL AND d.rejected_at IS NULL ORDER BY d.requested_at").all()).results || [] }); }
    if ((mm = /^\/decisions\/(\d+)\/(approve|reject)$/.exec(path)) && m === "POST") {
      await requireManager(request, env); const b = await readJson(request).catch(() => ({}));
      const r = mm[2] === "approve" ? await approveDecision(env, int(mm[1]), "panel") : await rejectDecision(env, int(mm[1]), b && b.note);
      flush(env, ctx, 1);
      return json(r);
    }
    if (path === "/events" && m === "GET") { await requireManager(request, env); const since = int(url.searchParams.get("since"), 0); return json({ events: (await env.DB.prepare("SELECT * FROM events WHERE at>? ORDER BY at DESC LIMIT 300").bind(since).all()).results || [] }); }

    /* --- پنل کارشناس --- */
    if (path === "/tray" && m === "GET") { const ex = await requireExpert(request, env); return json(await tray(env, ex, url)); }
    if ((mm = /^\/assignments\/(\d+)$/.exec(path)) && m === "GET") { const who = await requireAny(request, env); return json(await assignmentDetail(env, int(mm[1]), who)); }
    if ((mm = /^\/assignments\/(\d+)\/viewed$/.exec(path)) && m === "POST") { const ex = await requireExpert(request, env); await ownAssignment(env, ex, int(mm[1])); await env.DB.prepare("UPDATE assignments SET viewed_at=COALESCE(viewed_at,?) WHERE id=?").bind(now(), int(mm[1])).run(); return json({ ok: true }); }
    if ((mm = /^\/assignments\/(\d+)\/commission$/.exec(path)) && m === "POST") { const ex = await requireExpert(request, env); return json(await commission(env, ex, int(mm[1]))); }
    /* «📨 فراخوانِ پیش‌فاکتورِ رسمی» (worker/final-call.js): کارت، شروعِ دستی (پیش از جدول کمیسیون)، پایانِ زودهنگام، شمارهٔ تأمین‌کنندهٔ
       بی‌شماره، پیش‌فاکتورِ رسمی از دستِ کارشناس و «📦 بستهٔ کمیسیون» */
    if ((mm = /^\/assignments\/(\d+)\/final-call(\/.*)?$/.exec(path))) {
      const ex = await requireExpert(request, env);
      const aid = int(mm[1]), sub = mm[2] || "";
      await ownAssignment(env, ex, aid);
      if (sub === "" && m === "GET") return json(await callView(env, aid));
      if (sub === "" && m === "POST") {
        /* درخواستِ دستِ کارشناس هوشمند: فراخوان را خودش می‌زند */
        await aiGuard(env, { expert: ex }, aid);
        const g = await commissionGuard(env, aid, await getSettings(env));
        /* آبان ۱۴۰۵ (خواستهٔ مالک): درخواستِ دستی فراخوانِ پیش‌فاکتورِ رسمی ندارد */
        if (g.manual) throw new HttpError("درخواستِ دستی فراخوانِ پیش‌فاکتورِ رسمی ندارد؛ جدول کمیسیون را مستقیم بسازید.", 409);
        if (!g.finals) throw new HttpError("حداقل یک استعلام باید تیک «تأیید نهایی» بخورد.", 422, { missing: g.missing, need: g.need });
        if (g.missing.length) throw new HttpError(`فراخوان وقتی است که هر قلم به حداقلِ استعلامِ ردهٔ خودش رسیده باشد — کم دارند: ${missingText(g.missing)}.`, 422, { missing: g.missing, need: g.need });
        const r = await startCall(env, aid, { by: `expert:${ex.id}`, mode: "manual" });
        return json({ ok: true, existed: !!r.existed, sent: r.sent || 0, no_phone: r.no_phone || 0, view: await callView(env, aid) });
      }
      if (sub === "/close" && m === "POST") return json({ ok: true, view: await closeEarly(env, ex, aid) });
      if (sub === "/phone" && m === "POST") return json(await callPhone(env, ex, aid, await readJson(request)));
      if (sub === "/package" && m === "GET") return json({ package: await packageOf(env, aid) });
      /* پیش‌فاکتورِ رسمیِ یک تأمین‌کننده از دستِ کارشناس (تأمین‌کنندهٔ بی‌شماره یا تلفنی) — بدنه خودِ فایل است */
      if (sub === "/offpf" && m === "POST") {
        const name = T(url.searchParams.get("supplier"));
        if (!name) throw new HttpError("نامِ تأمین‌کننده لازم است.");
        const store = storage(env);
        if (!store) return NOT_CONNECTED("انبار فایل");
        const size = int(request.headers.get("content-length"), 0);
        if (size > MAX_BYTES) throw new HttpError(`حجم فایل بیشتر از ${Math.round(MAX_BYTES / 1048576)} مگابایت است.`, 413);
        const filename = T(url.searchParams.get("filename")).slice(0, 120) || "proforma";
        const mime = request.headers.get("content-type") || "application/octet-stream";
        const skey = storageKey(aid, `offpf-${filename}`);
        await store.put(skey, request.body, { contentType: mime, size: size || undefined });
        const r = await offpfIngest(env, { aid, name, file: { skey, filename, mime, size: size || null }, channel: "expert", by: `expert:${ex.id}`, stage: "call" })
          .catch(async (e) => { await store.remove(skey).catch(() => {}); throw e; });
        return json({ ok: true, ...r });
      }
      let om;
      /* فایلِ پیش‌فاکتورِ رسمیِ یک تأمین‌کننده — برای کارشناس و کمیسیون */
      if ((om = /^\/offpf\/(\d+)\/file$/.exec(sub)) && m === "GET") {
        const o = await env.DB.prepare("SELECT skey, filename, mime FROM offpf WHERE id=? AND assignment_id=?").bind(int(om[1]), aid).first();
        const store = storage(env);
        if (!o || !o.skey || !store) throw new HttpError("فایلِ این پیش‌فاکتور پیدا نشد.", 404);
        const f = await store.get(o.skey);
        if (!f) throw new HttpError("فایل در انبار پیدا نشد.", 404);
        return new Response(f.body, { headers: { "content-type": o.mime || f.contentType || "application/octet-stream",
          "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(o.filename || "proforma")}`, "cache-control": "private, no-store" } });
      }
      if ((om = /^\/offpf\/(\d+)\/decide$/.exec(sub)) && m === "POST") {
        const b = await readJson(request);
        const r = await offpfDecide(env, int(om[1]), { replace: !!b.replace, by: `expert:${ex.id}` }, { expert: ex });
        return json({ ...r, view: await callView(env, aid) });
      }
      throw new HttpError("مسیر پیدا نشد.", 404);
    }
    /* طرح «خرید هوشمند» فاز ۱: ساختارِ همهٔ اقلام منجمد و کار به کارشناس هوشمند سپرده می‌شود (worker/ai-agent.js:aiHandoff) */
    if ((mm = /^\/assignments\/(\d+)\/handoff$/.exec(path)) && m === "POST") {
      const ex = await requireExpert(request, env);
      const a = await env.DB.prepare("SELECT id, request_id, expert_id, dispatched_at, closed_at, ai_on, sup_on FROM assignments WHERE id=? AND expert_id=?").bind(int(mm[1]), ex.id).first();
      if (!a) throw new HttpError("ارجاع متعلق به شما نیست.", 403);
      const b = await readJson(request).catch(() => ({}));
      return json(await aiHandoff(env, a, `expert:${ex.id}`, { include: Array.isArray(b && b.include) ? b.include.map((x) => int(x)).filter(Boolean) : [] }));
    }
    /* فاز ۴ب گام ۲: «🎯 فهرست دعوت»ِ هر قلم (GET، PUT) و «🚀 شروع»ش (worker/ai-agent.js:picksRoute، ai-picks.js) */
    if (/^\/items\/\d+\/(picks|ai-start|first-msg|invite-preview)$/.test(path)) {
      const r = await picksRoute(request, env, path, m, { requireExpert, json, readJson });
      if (r) return r;
    }
    if ((mm = /^\/assignments\/(\d+)\/decision$/.exec(path)) && m === "POST") {
      const ex = await requireExpert(request, env); const r = await expertDecision(env, ex, int(mm[1]), await readJson(request));
      flush(env, ctx, 1); return json(r);
    }
    if ((mm = /^\/items\/(\d+)\/progress$/.exec(path)) && m === "POST") { const ex = await requireExpert(request, env); const b = await readJson(request); return json(await markProgress(env, ex, int(mm[1]), b.stage)); }
    /* تیک «تأیید کمیسیون» از پنل و بات کارشناس برداشته شد (درخواست مالک، مهر ۱۴۰۵): فقط پنل پشتیبانی
       (/support/commission) آن را می‌زند و کارشناس «خاتمه»ی اقلامِ تأییدشده را */
    if ((mm = /^\/items\/(\d+)\/commission$/.exec(path)) && m === "POST") {
      await requireExpert(request, env);
      throw new HttpError("تأیید کمیسیون فقط در پنل پشتیبانی است؛ بعد از تأییدِ پشتیبانی، «خاتمه» را بزنید.", 403);
    }
    if ((mm = /^\/requests\/([^/]+)\/head$/.exec(path)) && m === "PUT") {
      const ex = await requireExpert(request, env); const b = await readJson(request);
      const own = await env.DB.prepare("SELECT 1 FROM assignments WHERE request_id=? AND expert_id=?").bind(decodeURIComponent(mm[1]), ex.id).first();
      if (!own) throw new HttpError("این درخواست به شما ارجاع نشده.", 403);
      await env.DB.prepare("UPDATE requests SET head_req_type=COALESCE(?,head_req_type), head_deal_type=COALESCE(?,head_deal_type), head_site=COALESCE(?,head_site) WHERE id=?")
        .bind(T(b.req_type) || null, T(b.deal_type) || null, b.site !== undefined ? T(b.site) : null, decodeURIComponent(mm[1])).run();
      return json({ ok: true });
    }
    if (path === "/quotes/preview" && m === "POST") {
      const ex = await requireExpert(request, env), b = await readJson(request);
      const a = await env.DB.prepare("SELECT id, request_id, expert_id FROM assignments WHERE id=?").bind(int(b.assignment_id)).first();
      if (!a || !(await canSee(env, { role: "expert", expert: ex }, a.expert_id))) throw new HttpError("این ارجاع متعلق به شما نیست.", 403);
      return json(await quotePreview(env, a, b.selection));
    }
    if (path === "/quotes" && m === "POST") { const ex = await requireExpert(request, env); return json(await quoteCreate(env, ex, await readJson(request),ctx)); }
    if ((mm = /^\/quotes\/(\d+)$/.exec(path)) && m === "PUT") { const ex = await requireExpert(request, env); return json(await quoteUpdate(env, ex, int(mm[1]), await readJson(request),ctx)); }
    if ((mm = /^\/quotes\/(\d+)$/.exec(path)) && m === "DELETE") { const ex = await requireExpert(request, env); return json(await quoteDelete(env, ex, int(mm[1]),ctx)); }
    if (path === "/proformas" && m === "POST") {
      const ex = await requireExpert(request, env); const b = await readJson(request); await ownAssignment(env, ex, int(b.assignment_id));
      await env.DB.prepare("INSERT INTO proformas (assignment_id,supplier_name,filename,uploaded_at) VALUES (?,?,?,?) ON CONFLICT(assignment_id,supplier_name) DO UPDATE SET filename=excluded.filename, uploaded_at=excluded.uploaded_at, item_ids=NULL")
        .bind(int(b.assignment_id), T(b.supplier_name), T(b.filename) || null, now()).run();
      return json({ ok: true, stored: false, message: "نام فایل ثبت شد؛ ذخیرهٔ خود فایل (R2) در مرحلهٔ بعد فعال می‌شود." });
    }

    /* استخراج خودکار اطلاعات پیش‌فاکتور (AI-06).
       فایل از داخل Worker رد نمی‌شود: یک لینک امضاشدهٔ کوتاه‌عمر ساخته می‌شود و
       خود مدل سند را می‌گیرد. هیچ چیزی در جدول استعلام‌ها نوشته نمی‌شود —
       نتیجه فقط ذخیره می‌شود تا کارشناس ببیند و تأیید کند (INV-07). */
    if ((mm = /^\/proformas\/(\d+)\/extract$/.exec(path)) && m === "POST") {
      const ex = await requireExpert(request, env);
      const p = await proformaOf(env, int(mm[1]), ex);
      /* پیش‌فاکتورِ تأمین‌کننده‌ای که کارشناس هوشمند با او مذاکره می‌کند را خودش می‌خواند (ai-lock.js) */
      await aiQuoteGuard(env, p);
      const store = storage(env);
      if (!store || !p.storage_key) return NOT_CONNECTED("انبار فایل");
      if (!store.signedUrl) throw new HttpError("انبار فعلی لینک امضاشده نمی‌سازد؛ استخراج فقط با Supabase کار می‌کند.", 503);
      if (!avalKey(env) && !env.ANTHROPIC_API_KEY) return NOT_CONNECTED("استخراج هوشمند");
      return json(await runExtraction(env, store, p));
    }
    /* ثبت نتیجهٔ استخراج در جدول استعلام‌ها — با تأیید صریح کارشناس */
    if ((mm = /^\/proformas\/(\d+)\/apply$/.exec(path)) && m === "POST") {
      const ex = await requireExpert(request, env);
      const p = await proformaOf(env, int(mm[1]), ex);
      await aiQuoteGuard(env, p);
      return json(await applyExtraction(env, p, await readJson(request)));
    }

    /* نامهٔ پیوست کمیسیون — متن و فایل Word */
    if ((mm = /^\/assignments\/(\d+)\/letter$/.exec(path)) && m === "GET") {
      const ex = await requireExpert(request, env);
      const aid = int(mm[1]); await ownAssignment(env, ex, aid);
      const L = await env.DB.prepare("SELECT * FROM letters WHERE assignment_id=? ORDER BY id DESC LIMIT 1").bind(aid).first();
      if (!L) return json({ letter: null, stt: !!env.ELEVENLABS_API_KEY });
      /* ⭐ نامهٔ کارشناس هوشمند: امتیاز و نظرِ کارشناس (اجباری پیش از «خاتمه» — worker/ai-rates.js) */
      const rt = await env.DB.prepare("SELECT stars, note FROM ai_rates WHERE kind='letter' AND ref=?").bind(L.id).first().catch(() => null);
      return json({ letter: { ...letterView(L), rate: rt ? { stars: rt.stars, note: rt.note || null } : null }, stt: !!env.ELEVENLABS_API_KEY });
    }
    /* شروع (یا از نو شروع کردنِ) نامه — همان کاری که /nameh در بات می‌کند:
       نامهٔ نیمه‌کارهٔ قبلی لغو می‌شود تا صوتِ بعدی سراغ دو نامه نرود. */
    if ((mm = /^\/assignments\/(\d+)\/letter$/.exec(path)) && m === "POST") {
      const ex = await requireExpert(request, env);
      const aid = int(mm[1]); await ownAssignment(env, ex, aid);
      /* نامهٔ درخواستِ دستِ کارشناس هوشمند را خودش در پایانِ کار می‌نویسد (ai-lock.js) */
      await aiGuard(env, { expert: ex }, aid);
      const t = now();
      await env.DB.prepare("UPDATE letters SET state='canceled', updated_at=? WHERE assignment_id=? AND state IN ('need_voice','transcribed','failed')").bind(t, aid).run();
      const L = await env.DB.prepare(
        "INSERT INTO letters (assignment_id,expert_id,state,created_at,updated_at) VALUES (?,?,'need_voice',?,?) RETURNING *",
      ).bind(aid, ex.id, t, t).first();
      return json({ letter: letterView(L) });
    }
    /* بی‌خیالِ نامه */
    if ((mm = /^\/assignments\/(\d+)\/letter\/cancel$/.exec(path)) && m === "POST") {
      const ex = await requireExpert(request, env);
      const aid = int(mm[1]); await ownAssignment(env, ex, aid);
      await env.DB.prepare("UPDATE letters SET state='canceled', updated_at=? WHERE assignment_id=? AND state IN ('need_voice','transcribed','failed')").bind(now(), aid).run();
      return json({ ok: true });
    }
    /* صوتِ ضبط‌شده یا بارگذاری‌شده در پنل. بدنه خام و جریانی است (همان قاعدهٔ
       /proformas/upload) و بایت‌ها از حافظهٔ Worker رد نمی‌شوند؛ ElevenLabs خودش
       فایل را از لینک امضاشده برمی‌دارد، پس انبار باید Supabase باشد. */
    if ((mm = /^\/assignments\/(\d+)\/letter\/voice$/.exec(path)) && m === "POST") {
      const ex = await requireExpert(request, env);
      const aid = int(mm[1]); await ownAssignment(env, ex, aid);
      /* نامهٔ درخواستِ دستِ کارشناس هوشمند را خودش در پایانِ کار می‌نویسد (ai-lock.js) */
      await aiGuard(env, { expert: ex }, aid);
      const L = await letterOf(env, aid, int(url.searchParams.get("letter_id")));
      if (!LETTER_OPEN.includes(L.state)) throw new HttpError("این نامه دیگر منتظر متن نیست.", 409);
      const store = storage(env);
      if (!store) return NOT_CONNECTED("انبار فایل");
      if (!store.signedUrl) throw new HttpError("انبار فعلی لینک امضاشده نمی‌سازد؛ تبدیل صوت به متن فقط با Supabase کار می‌کند.", 503);
      if (!env.ELEVENLABS_API_KEY) return NOT_CONNECTED("تبدیل صوت به متن");
      const size = int(request.headers.get("content-length"), 0);
      if (size > MAX_BYTES) throw new HttpError(`حجم صوت بیشتر از ${Math.round(MAX_BYTES / 1048576)} مگابایت است؛ کوتاه‌ترش کنید.`, 413);
      const type = request.headers.get("content-type") || "audio/webm";
      const key = storageKey(aid, `voice-${L.id}${audioExt(type)}`);
      await store.put(key, request.body, { contentType: type, size: size || undefined });
      const secs = num(url.searchParams.get("secs"));
      let text;
      try { text = (await transcribe(env, await store.signedUrl(key, 900))).text; }
      catch (e) {
        /* صوت سر جایش می‌ماند و نامه منتظر: کارشناس یا دوباره ضبط می‌کند یا تایپ */
        await env.DB.prepare("UPDATE letters SET voice_key=?, voice_secs=?, state='need_voice', updated_at=? WHERE id=?").bind(key, secs, now(), L.id).run();
        throw asHttp(e);
      }
      if (!text || text.length < LETTER_MIN) {
        await env.DB.prepare("UPDATE letters SET voice_key=?, voice_secs=?, state='need_voice', updated_at=? WHERE id=?").bind(key, secs, now(), L.id).run();
        throw new HttpError("چیزی نشنیدم یا خیلی کوتاه بود. یک بار دیگر و کمی واضح‌تر بگویید.", 422);
      }
      await env.DB.prepare("UPDATE letters SET voice_key=?, voice_secs=?, transcript=?, state='transcribed', updated_at=? WHERE id=?")
        .bind(key, secs, text, now(), L.id).run();
      return json({ letter: letterView(await letterOf(env, aid, L.id)) });
    }
    /* متنِ تأییدشده — چه تایپِ مستقیم باشد چه اصلاحِ رونویسی. رونویسی گاهی یک
       کلمه را اشتباه می‌شنود و از نو گفتنِ کل حرف برای یک کلمه منطقی نیست. */
    if ((mm = /^\/assignments\/(\d+)\/letter\/transcript$/.exec(path)) && m === "PUT") {
      const ex = await requireExpert(request, env);
      const aid = int(mm[1]); await ownAssignment(env, ex, aid);
      /* نامهٔ درخواستِ دستِ کارشناس هوشمند را خودش در پایانِ کار می‌نویسد (ai-lock.js) */
      await aiGuard(env, { expert: ex }, aid);
      const b = await readJson(request);
      const L = await letterOf(env, aid, int(b.letter_id));
      if (!LETTER_OPEN.includes(L.state)) throw new HttpError("این نامه دیگر منتظر متن نیست.", 409);
      const text = T(b.transcript);
      if (text.length < LETTER_MIN) throw new HttpError("کمی بیشتر توضیح بدهید تا بشود از آن نامه ساخت.");
      if (text.length > LETTER_MAX) throw new HttpError("متن خیلی بلند است؛ خلاصه‌ترش کنید.");
      await env.DB.prepare("UPDATE letters SET transcript=?, state='transcribed', updated_at=? WHERE id=?").bind(text, now(), L.id).run();
      return json({ letter: letterView(await letterOf(env, aid, L.id)) });
    }
    /* نگارش نامه و ساخت فایل Word — دوقلوی HTTPیِ makeLetter در بات */
    if ((mm = /^\/assignments\/(\d+)\/letter\/write$/.exec(path)) && m === "POST") {
      const ex = await requireExpert(request, env);
      const aid = int(mm[1]); await ownAssignment(env, ex, aid);
      /* نامهٔ درخواستِ دستِ کارشناس هوشمند را خودش در پایانِ کار می‌نویسد (ai-lock.js) */
      await aiGuard(env, { expert: ex }, aid);
      const b = await readJson(request);
      const L = await letterOf(env, aid, int(b.letter_id));
      /* failed: نگارشِ قبلی شکست خورده (کلید مدل، سقف نرخ) ولی متن سالم است — تلاش دوباره همین است */
      if (!L.transcript || !["transcribed", "failed"].includes(L.state)) throw new HttpError("این نامه قبلاً نوشته یا لغو شده است.", 409);
      if (!env.ANTHROPIC_API_KEY) return NOT_CONNECTED("نگارش نامه");
      const subjectTitles = (Array.isArray(b.subject_titles) ? b.subject_titles : []).map(T).filter(Boolean);
      const d = await bundleData(env, aid, await getSettings(env), env.COMPANY || "تونل سد آریانا");
      let out;
      try {
        /* همان قاعدهٔ جدول کمیسیون: فقط استعلام‌های تیک‌خورده و اقلامی که قیمت دارند */
        out = await writeLetter(env, {
          transcript: L.transcript, request: d.request, items: d.items, quotes: d.quotes, allItems: d.items,
          notes: d.assignment.notes, expert: d.expert, expertName: d.expertName, company: d.company, subjectTitles,
        });
      } catch (e) {
        await env.DB.prepare("UPDATE letters SET state='failed', updated_at=? WHERE id=?").bind(now(), L.id).run();
        throw asHttp(e);
      }
      const letter = { ...out.letter, date: d.date, number: null };
      const store = storage(env);
      let docxKey = null, fileError = null;
      try {
        if (!store) throw new Error("انبار فایل وصل نیست.");
        const tpl = await store.get("_templates/letterhead.docx");
        if (!tpl) throw new Error("سربرگ در انبار پیدا نشد.");
        const blob = await renderLetter(await new Response(tpl.body).arrayBuffer(), letter);
        docxKey = storageKey(aid, `letter-${L.id}.docx`);
        await store.put(docxKey, blob, { contentType: DOCX_MIME });
      } catch (e) {
        /* نامه نوشته شده ولی فایلش ساخته نشد — متن را از دست ندهیم */
        fileError = e.message;
      }
      await env.DB.batch([
        env.DB.prepare("UPDATE letters SET letter_json=?, docx_key=?, meta_json=?, state='written', updated_at=? WHERE id=?")
          .bind(JSON.stringify(letter), docxKey, JSON.stringify(out.meta), now(), L.id),
        env.DB.prepare("INSERT INTO events (at,actor,kind,request_id,payload_json) VALUES (?,?,?,?,?)")
          .bind(now(), `expert:${ex.id}`, "letter", d.request.id, JSON.stringify({ assignment_id: aid, letter_id: L.id, channel: "panel" })),
      ]);
      return json({ letter: letterView(await letterOf(env, aid, L.id)), fileError });
    }
    if ((mm = /^\/assignments\/(\d+)\/letter\/file$/.exec(path)) && m === "GET") {
      const who = await requireAny(request, env);
      const aid = int(mm[1]);
      if (who.expert) await ownAssignment(env, who.expert, aid);
      return letterFileOut(env, aid);
    }

    /* بستهٔ برگه‌ها — همان فایل‌هایی که بات می‌فرستد، برای دانلود از پنل.
       kind: request | commission */
    if ((mm = /^\/assignments\/(\d+)\/sheet\/(request|commission)$/.exec(path)) && m === "GET") {
      const who = await requireAny(request, env);
      const aid = int(mm[1]);
      if (who.expert) await ownAssignment(env, who.expert, aid);
      return sheetOut(env, aid, mm[2], url);
    }
    /* وضعیت آمادگی بسته — پنل با آن می‌گوید چه چیزی هنوز مانده */
    if ((mm = /^\/assignments\/(\d+)\/bundle$/.exec(path)) && m === "GET") {
      const ex = await requireExpert(request, env);
      const aid = int(mm[1]); await ownAssignment(env, ex, aid);
      const d = await bundleData(env, aid, await getSettings(env), env.COMPANY || "تونل سد آریانا");
      return json(readiness(d));
    }

    /* توضیحات کارشناس — پای برگهٔ کمیسیون، خانهٔ «توضیحات تدارکات و پشتیبانی» (CM-03).
       از پنل و از بات هر دو نوشته می‌شود و یک جا ذخیره است. */
    if ((mm = /^\/assignments\/(\d+)\/notes$/.exec(path)) && m === "PUT") {
      const ex = await requireExpert(request, env);
      const aid = int(mm[1]);
      await ownAssignment(env, ex, aid);
      const b = await readJson(request);
      const notes = T(b.notes);
      if (notes.length > 1500) throw new HttpError("توضیحات نباید از ۱۵۰۰ نویسه بیشتر باشد.");
      await env.DB.prepare("UPDATE assignments SET notes=? WHERE id=?").bind(notes || null, aid).run();
      return json({ ok: true, notes });
    }

    /* بارگذاری فایل پیش‌فاکتور از پنل — همان مسیری که بات هم می‌رود (ADR-0008:
       هر دو ورودی باید یک اعتبارسنجی و یک قاعدهٔ «یک پیش‌فاکتور به ازای هر
       استعلام» را رعایت کنند). بدنه خام و جریانی است تا CPU صرف کدگذاری نشود. */
    if (path === "/proformas/upload" && m === "POST") {
      const ex = await requireExpert(request, env);
      const aid = int(url.searchParams.get("assignment_id"));
      const supplier = T(url.searchParams.get("supplier_name"));
      const filename = T(url.searchParams.get("filename")) || "proforma";
      if (!aid || !supplier) throw new HttpError("assignment_id و supplier_name لازم است.");
      await ownAssignment(env, ex, aid);
      /* خطِ دستیِ خودِ کارشناس آزاد است؛ تأمین‌کنندهٔ کارشناس هوشمند نه (ai-lock.js) */
      await aiQuoteGuard(env, { assignment_id: aid, supplier_name: supplier });
      const store = storage(env);
      if (!store) return NOT_CONNECTED("انبار فایل");
      const size = int(request.headers.get("content-length"), 0);
      if (size > MAX_BYTES) throw new HttpError(`حجم فایل بیشتر از ${Math.round(MAX_BYTES / 1048576)} مگابایت است.`, 413);
      const key = storageKey(aid, filename);
      await store.put(key, request.body, { contentType: request.headers.get("content-type") || "application/octet-stream", size: size || undefined });
      const t = now();
      await env.DB.prepare(
        `INSERT INTO proformas (assignment_id,supplier_name,filename,storage_key,mime,size_bytes,source,uploaded_at)
         VALUES (?,?,?,?,?,?,'panel',?)
         ON CONFLICT(assignment_id,supplier_name) DO UPDATE SET filename=excluded.filename, storage_key=excluded.storage_key,
           mime=excluded.mime, size_bytes=excluded.size_bytes, source='panel', uploaded_at=excluded.uploaded_at, item_ids=NULL,
           extracted_json=NULL, extract_state=NULL, extract_at=NULL`,
      ).bind(aid, supplier, filename, key, request.headers.get("content-type") || null, size || null, t).run();
      return json({ ok: true, stored: true, backend: store.backend });
    }
    /* دانلود فایل — فقط کارشناسِ همان ارجاع یا مدیر (INV-11) */
    if ((mm = /^\/proformas\/(\d+)\/file$/.exec(path)) && m === "GET") {
      const who = await requireAny(request, env);
      const p = await env.DB.prepare("SELECT p.*, a.expert_id FROM proformas p JOIN assignments a ON a.id=p.assignment_id WHERE p.id=?").bind(int(mm[1])).first();
      if (!p) throw new HttpError("پیش‌فاکتور پیدا نشد.", 404);
      if (who.expert && p.expert_id !== who.expert.id) throw new HttpError("این پیش‌فاکتور متعلق به شما نیست.", 403);
      const store = storage(env);
      if (!store || !p.storage_key) return NOT_CONNECTED("انبار فایل");
      const f = await store.get(p.storage_key);
      if (!f) throw new HttpError("فایل در انبار پیدا نشد.", 404);
      return new Response(f.body, { headers: {
        "content-type": p.mime || f.contentType || "application/octet-stream",
        "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(p.filename || "proforma")}`,
        "cache-control": "private, no-store",
      } });
    }

    /* --- مشترک --- */
    /* پیام‌رسان‌های هر شماره — مشترک بین همهٔ کارشناسان؛ هر کلیک با تاریخچه (records.js) */
    if (path === "/phones/channels" && m === "GET") {
      await requireAny(request, env);
      return json({ channels: await phoneChannels(env, T(url.searchParams.get("phones")).split(",").map(T).filter(Boolean)) });
    }
    if (path === "/phones/channels" && m === "PUT") {
      const who = await requireAny(request, env); const b = await readJson(request);
      try { return json({ ok: true, phone: T(b.phone), channels: await setPhoneChannel(env, who.expert ? who.expert.id : null, T(b.phone), T(b.platform), T(b.state)) }); }
      catch (e) { throw new HttpError(e.message, e.status || 400); }
    }
    if (path === "/templates" && m === "GET") { const who = await requireAny(request, env); return json(await templatesList(env, who, int(url.searchParams.get("item_id")))); }
    if (path === "/templates" && m === "POST") { const who = await requireAny(request, env); const b = await readJson(request); const c = await templateCheck(env, who, b); const r = await env.DB.prepare("INSERT INTO templates (expert_id,title,body,created_at) VALUES (?,?,?,?)").bind(b.shared && who.role === "manager" ? null : (who.expert ? who.expert.id : null), T(b.title) || "بدون عنوان", T(b.body), now()).run(); return json({ ok: true, id: r.meta.last_row_id, warn: c.warn }); }
    if ((mm = /^\/templates\/(\d+)$/.exec(path)) && m === "PUT") { const who = await requireAny(request, env); const b = await readJson(request); const c = await templateCheck(env, who, b); await env.DB.prepare("UPDATE templates SET title=?, body=? WHERE id=? AND (expert_id IS NULL OR expert_id=?)").bind(T(b.title) || "بدون عنوان", T(b.body), int(mm[1]), who.expert ? who.expert.id : -1).run(); return json({ ok: true, warn: c.warn }); }
    if ((mm = /^\/templates\/(\d+)$/.exec(path)) && m === "DELETE") { const who = await requireAny(request, env); await env.DB.prepare("DELETE FROM templates WHERE id=? AND (expert_id=? OR (expert_id IS NULL AND ?=1))").bind(int(mm[1]), who.expert ? who.expert.id : -1, who.role === "manager" ? 1 : 0).run(); return json({ ok: true }); }

    /* --- زیرساخت اتصال‌های خارجی (مرحلهٔ بعد) --- */
    if (path === "/notify/telegram") { await requireAny(request, env); return NOT_CONNECTED("اعلان تلگرام"); }
    if (path === "/notify/email") { await requireAny(request, env); return NOT_CONNECTED("ارسال ایمیل"); }
    /* جستجوی هوشمند تأمین‌کننده — کشف با Claude + جستجوی وب، ثبت‌شده در D1.
       GET نتیجهٔ ذخیره‌شدهٔ قبلی را می‌دهد تا رفرش چیزی را نپراند. */
    if (path === "/search/smart" && m === "GET") {
      const who = await requireAny(request, env);
      const it = await ownItem(env, who, int(url.searchParams.get("item_id")));
      /* همهٔ جستجوهای همین قلم (در هر درخواست و دست هر کارشناس)، تازه‌ترین اول، با وضعیتِ
         پیام‌رسان‌های شماره‌هایشان — پیش از آنکه جستجوی تازه‌ای خرج شود */
      const searches = await itemSearches(env, it);
      const keys = searches.flatMap((s) => ((s.result && s.result.suppliers) || []).flatMap((x) => x.phone_keys || []));
      /* «🗂 تأمین‌کنندگان کشف‌شده»ِ دادهٔ تحقیق، پیش‌فرض بالای تب، و دروازهٔ «اجرای جستجوی هوشمند» (worker/discovered.js) */
      const discovered = await discoveredFor(env, it).catch(() => null);
      const gate = await gateFor(env, who, it, discovered || { count: 0 });
      /* جستجوی وب بسته است چون تحقیق تأمین‌کنندهٔ کافی دارد: دیدنِ «🗂 تأمین‌کنندگان کشف‌شده» همان مرحلهٔ «جستجو» است — وگرنه یادآوریِ
         مرحله سرِ آستانه برای کاری می‌رفت که کارشناس نمی‌تواند بکند (بازبینیِ ماتریس هشدار، آبان ۱۴۰۵) */
      if (who.expert && !gate.open && gate.by === "count" && it.aid) {
        const t = now();
        const r = await env.DB.prepare("UPDATE items SET smart_done_at=? WHERE id=? AND smart_done_at IS NULL").bind(t, it.id).run();
        if (r.meta && r.meta.changes) await env.DB.batch([
          env.DB.prepare("UPDATE alerts SET canceled_at=? WHERE assignment_id=? AND kind='stage' AND stage=2 AND fired_at IS NULL").bind(t, it.aid),
          ev(env, actorOf(who), "smart", it.request_id, it.id, { assignment_id: it.aid, via: "discovered", count: gate.count }),
        ]);
      }
      /* پیام‌رسان‌های شماره‌های کشف‌شده هم (همان تیکِ — ✓ ✗ برای هر شماره) */
      const dKeys = ((discovered && discovered.list) || []).flatMap((x) => (x.tel || []).map((p) => p.key));
      return json({ markets: MARKETS.map(({ key, fa }) => ({ key, fa })), maxMarkets: MAX_MARKETS, searches, channels: await phoneChannels(env, [...keys, ...dKeys]), discovered, gate });
    }
    if (path === "/search/smart" && m === "POST") {
      const who = await requireAny(request, env);
      const b = await readJson(request);
      const it = await ownItem(env, who, int(b.item_id));
      /* درخواستِ دستِ کارشناس هوشمند: جستجوی هوشمند را خودش می‌کند (ai-lock.js) */
      await aiGuard(env, who, it.aid, "research", it);
      /* قلمی که تأمین‌کنندهٔ کشف‌شدهٔ کافی دارد جستجوی وب نمی‌خواهد، مگر پشتیبانی برای همین کارشناس باز کرده باشد */
      const gate = await gateFor(env, who, it);
      if (!gate.open) throw new HttpError(gateMsg(gate), 409, { gate });
      if (!env.ANTHROPIC_API_KEY) return NOT_CONNECTED("جستجوی هوشمند تأمین‌کننده");
      /* اجرا چند دقیقه طول می‌کشد: پاسخ جریانی است و تا آماده شدن نتیجه هر ۱۵ ثانیه
         یک فاصله می‌رود تا اتصال بیکار نماند. خطا بعد از شروع جریان وضعیت HTTP را
         عوض نمی‌کند، پس در خود JSON می‌آید و پنل همان error را نشان می‌دهد. */
      return streamJson(async () => {
        const out = await smartSearch(env, it, who.expert || null, b, "panel");
        const result = withPhoneKeys(out.result);
        const keys = (result.suppliers || []).flatMap((x) => x.phone_keys || []);
        const ex = who.expert;
        return { ...out, result, request_id: it.request_id, expert: ex ? ex.label || ex.name : "", same_item: true, channels: await phoneChannels(env, keys) };
      });
    }
    /* سوابق خرید (IMP-13): بارگذاری سه‌مرحله‌ای از تب مدیر، خواندن از تب کارشناس.
       begin جدول را از نو می‌سازد، chunkها ردیف‌ها را می‌ریزند و finish نمایه‌ها
       و آمار مرجع (از جمله فاصلهٔ قدیمی‌ترین خرید) را می‌سازد. */
    /* گزارش‌های مدیر (reports.js): «وضعیت درخواست ها» و «گزارش سه ماهه» — JSON برای نمایش در پنل،
       .xlsx با همان ساختار فایل‌های نمونهٔ واحد. سه‌ماهه POST است چون انتخاب سال/فصل/ماه/برگه‌ها در بدنه است. */
    if (path.startsWith("/reports/")) {
      await requireManager(request, env);
      /* گروه‌بندیِ گزارش سه‌ماهه: روابط سرگروه/عضو جدا از تب کارشناسان (reports.js:TEAM_KEY) — جدول پیش از
         ساخت از این پر می‌شود و با تأیید مدیر نگاشتِ تازه این‌جا ذخیره می‌شود */
      if (path === "/reports/team" && m === "GET") return json(await reportTeam(env));
      if (path === "/reports/team" && m === "PUT") return json(await putReportTeam(env, await readJson(request)));
      const settings = await getSettings(env);
      const xlsx = (bytes, name) => new Response(bytes, { headers: { "content-type": XLSX_MIME, "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, "cache-control": "private, no-store" } });
      if (path === "/reports/meta" && m === "GET") return json(await reportMeta(env, settings));
      /* بازهٔ گزارش وضعیت: from تاریخ شروع، to تاریخ پایان (خالی = تاکنون) */
      const range = { from: url.searchParams.get("from"), to: url.searchParams.get("to") };
      if (path === "/reports/status" && m === "GET") return json(await statusData(env, settings, range));
      if (path === "/reports/status.xlsx" && m === "GET") return xlsx(await bookFile(statusBook(await statusData(env, settings, range))), `وضعیت درخواست ها ${jStr(now()).replace(/\//g, "-")}.xlsx`);
      /* کارشناسانِ بازهٔ انتخابی، برای تیکِ کارشناسانی که در گزارش بیایند */
      if (path === "/reports/season/experts" && m === "POST") return json(await seasonExperts(env, await readJson(request)));
      if ((path === "/reports/season" || path === "/reports/season.xlsx") && m === "POST") {
        const b = await readJson(request);
        const D = await seasonData(env, settings, b);
        const book = seasonBook(D, Array.isArray(b.sheets) ? b.sheets : null);
        if (path.endsWith(".xlsx")) return xlsx(await bookFile(book), `گزارش ${D.period.label}.xlsx`);
        return json({ label: D.period.label, priorLabel: D.period.priorLabel, workDays: D.workDays, hasExpertAmounts: D.hasExpertAmounts, unmatched: D.unmatched, picked: D.picked,
          source: D.source || null, sheets: bookPreview(book), css: BOOK_CSS });
      }
      throw new HttpError("گزارش ناشناخته.", 404);
    }
    if (path === "/history/status" && m === "GET") { await requireAny(request, env); return json(await historyStatus(env)); }
    /* بارگذاری چهار فایل مرجع (اقلام، شاخص تعدیل، نرخ تبدیل، سوابق) — worker/catalog.js */
    if (path === "/catalog/begin" && m === "POST") { await requireManager(request, env); return json(await catalogBegin(env, await readJson(request))); }
    if (path === "/catalog/chunk" && m === "POST") { await requireManager(request, env); return json(await catalogChunk(env, await readJson(request))); }
    if (path === "/catalog/finish" && m === "POST") { await requireManager(request, env); return json(await catalogFinish(env, await readJson(request))); }
    if ((mm = /^\/items\/(\d+)\/models$/.exec(path)) && m === "POST") { const ex = await requireExpert(request, env); return json(await createExpertModel(env, ex, int(mm[1]), await readJson(request))); }
    if ((mm = /^\/items\/(\d+)\/models\/(\d+)$/.exec(path)) && m === "PUT") { const ex = await requireExpert(request, env); return json(await updateExpertModel(env, ex, int(mm[1]), int(mm[2]), await readJson(request))); }
    if ((mm = /^\/items\/(\d+)\/models\/(\d+)$/.exec(path)) && m === "DELETE") { const ex = await requireExpert(request, env); return json(await deleteExpertModel(env, ex, int(mm[1]), int(mm[2]))); }
    if ((mm = /^\/items\/(\d+)\/models\/(\d+)\/publish$/.exec(path)) && m === "POST") { const ex = await requireExpert(request, env); return json(await publishSupplierModel(env, ex, int(mm[1]), int(mm[2]))); }
    /* نرمال‌سازی اقلام: ساختار از دیتابیس (کد، بعد عنوان) یا فقط برای قلمِ تازه از مدل؛ ذخیرهٔ کارشناس
       (روی قلم و در دیتابیس اصلی) و برداشتنش — worker/normalize.js */
    if ((mm = /^\/items\/(\d+)\/normalize$/.exec(path)) && m === "POST") {
      const who = await requireAny(request, env);
      const it = await ownItem(env, who, int(mm[1]));
      /* نرمال‌سازی کارِ خودِ کارشناس است، پیش از سپردن به کارشناس هوشمند هم (طرح «خرید هوشمند» فاز ۱) */
      await aiGuard(env, who, it.aid, "norm", it);
      const b = await readJson(request);
      /* model: کارشناس هزینهٔ تقریبی را دیده و تأیید کرده — بی آن مدل صدا زده نمی‌شود */
      const p = await normalizeItem(env, it, { force: !!b.force, model: b.model === true });
      /* گزارشِ کارکرد (پنل پشتیبانی): نرمال‌سازی با مدل به پای همین کارشناس */
      if (b.model === true && who.expert) await ev(env, actorOf(who), "norm_ai", it.request_id, it.id, { assignment_id: it.aid }).run().catch(() => {});
      /* «پیشنهادِ سامانه»: اولین پیشنهادی که کارشناس برای همین قلم دید — مبنای پیامِ «تغییرات اقلام» (یک بار برای هر قلم) */
      const sg = !it.sugg_json && who.role === "expert" ? suggOf(p) : null;
      if (sg) await env.DB.prepare("UPDATE items SET sugg_json=? WHERE id=? AND sugg_json IS NULL").bind(JSON.stringify(sg), it.id).run();
      /* کنار هر نرخ، سهمِ همان واحد از کلِ خریدِ این نوع قلم */
      if (p.head && p.rates) p.rates = await ratesWithShares(env, p.rates, p.head, p.code || null, p.layers || null);
      return json(p);
    }
    if ((mm = /^\/items\/(\d+)\/norm$/.exec(path)) && (m === "PUT" || m === "DELETE")) {
      const who = await requireAny(request, env);
      const it = await ownItem(env, who, int(mm[1]));
      /* منجمد (سپرده‌شده) پیامِ روشن‌تری از قفلِ کارشناس هوشمند دارد */
      await frozenGuard(env, it);
      await aiGuard(env, who, it.aid, "norm", it);
      /* قلمی که برای تأمین‌کننده رفته قفل است: برداشتنِ ذخیره نه، و ذخیره فقط با همان نوع قلم و لایه‌ها (نرخ‌ها آزاد) */
      const lock = (await itemLocks(env, [it.id])).get(it.id);
      const before = normConfirmed(it) ? JSON.parse(it.norm_json) : it.sugg_json ? JSON.parse(it.sugg_json) : null;
      if (m === "DELETE") {
        if (lock) throw new HttpError(LOCK_MSG, 409);
        const r = await clearNorm(env, it);
        /* تأییدِ نرمال‌سازی با items.norm_at در گزارش رخدادها هست؛ برداشتنش زمان را پاک می‌کند، پس رخداد جدا */
        await env.DB.batch([ev(env, actorOf(who), "norm_clear", it.request_id, it.id, { assignment_id: it.aid }), changeStmt(env, it, actorOf(who), "clear", before, null)]);
        return json(r);
      }
      const nb = await readJson(request), reason = T(nb && nb.reason).slice(0, 500);
      /* علتِ تغییر (درخواست مالک، مهر ۱۴۰۵): کارشناسی که نوع قلم یا لایه‌ها را نسبت به پیشنهادِ سامانه عوض می‌کند، باید بنویسد چرا —
         فقط وقتی همین ذخیره چیزی را نسبت به ذخیرهٔ قبلی هم عوض کرده (ذخیرهٔ دوبارهٔ همان ساختار دوباره علت نمی‌خواهد) */
      const sugg = it.sugg_json ? JSON.parse(it.sugg_json) : null;
      const structural = (d) => ["head", "layer", "layer+", "layer-"].includes(d.k);
      const check = (s) => {
        if (lock && !sameAsLock(lock, s.head, s.layers, it.spec)) throw new HttpError(LOCK_MSG, 409);
        /* مبنا: پیشنهادِ سامانه؛ قلمی که پیش از ثبتِ پیشنهاد نرمال شده بود، ساختارِ تأییدشدهٔ قبلی */
        const base = sugg || (normConfirmed(it) ? before : null);
        if (who.role !== "expert" || reason || !base) return;
        const vsBase = structDiff(base, { head: s.head, layers: s.layers }).filter(structural);
        const vsBefore = structDiff(before || base, { head: s.head, layers: s.layers }).filter(structural);
        if (vsBase.length && vsBefore.length) throw new HttpError("ساختارِ این قلم عوض شده؛ بنویسید چرا این تغییر لازم است.", 422, { need_reason: true, lines: diffLines(vsBase) });
      };
      const r = await confirmNorm(env, it, nb, who, { check });
      /* سابقهٔ تغییرات (طرح «خرید هوشمند»): هر ذخیره — کنشگر، زمان، قبل ← بعد، و علتِ کارشناس؛ برآوردِ قیمت بر ساختارِ تازه از نو */
      await env.DB.batch([changeStmt(env, it, actorOf(who), "norm", before, r.norm, undefined, reason || null), resetEstimate(env, it.id)]);
      if (r.norm && r.rates) r.rates = await ratesWithShares(env, r.rates, r.norm.head, r.norm.code || null, r.norm.layers || null);
      return json(r);
    }
    /* فاز ۴ب گام ۳: «📋 شرایط خرید»ِ قلم — گزینه‌های تسویه، نوع فاکتور و ارزش افزوده و بازهٔ تحویل، هر کدام 🔒/🔓 (worker/terms-locks.js).
       مثلِ ساختار: قلمِ منجمد یا فرستاده‌شده به تأمین‌کنندهٔ واقعی ثابت است تا همهٔ تأمین‌کنندگان عینِ همان بسته را بگیرند */
    if ((mm = /^\/items\/(\d+)\/terms$/.exec(path)) && m === "PUT") {
      const ex = await requireExpert(request, env);
      const who = { role: "expert", expert: ex };
      const it = await ownItem(env, who, int(mm[1]));
      await frozenGuard(env, it);
      await aiGuard(env, who, it.aid, "norm", it);
      if ((await itemLocks(env, [it.id])).has(it.id)) {
        throw new HttpError("این قلم برای تأمین‌کننده فرستاده شده و شرایطش هم مثلِ ساختارش ثابت است تا همهٔ تأمین‌کنندگان عینِ همان بسته را بگیرند.", 409, { locked: true });
      }
      const terms = cleanLimits(await readJson(request));
      await env.DB.batch([
        env.DB.prepare("UPDATE items SET terms_json=? WHERE id=?").bind(terms ? JSON.stringify(terms) : null, it.id),
        ev(env, `expert:${ex.id}`, "item_terms", it.request_id, it.id, { assignment_id: it.aid, terms }),
      ]);
      return json({ ok: true, terms, text: limitsTxt(terms) });
    }
    /* برآوردِ دوبارهٔ قیمتِ یک قلم — پنل کارشناس بعد از تأییدِ ساختار (در اجرای جدا، به خاطرِ سقفِ کوئری) */
    if ((mm = /^\/items\/(\d+)\/estimate$/.exec(path)) && m === "POST") {
      const who = await requireAny(request, env);
      const it0 = await ownItem(env, who, int(mm[1]));
      const it = await env.DB.prepare("SELECT * FROM items WHERE id=?").bind(it0.id).first();
      const est = await estimateItem(env, it);
      return json({ ok: true, est_unit_rial: est ? est.unit_rial : null });
    }
    /* 🔒/🔓ِ عنوان و مقدار برای تأمین‌کننده — از «📋 شرایط خرید» (مهر ۱۴۰۵؛ پیش‌تر در ویرایشگرِ ساختار). همان norm_json.locks،
       پس sp-core.js:lineLocks و itemLocks همان را می‌خوانند؛ قلمِ تأییدنشده: پنل در پیش‌نویسِ ساختار نگه می‌دارد و با «تأیید» می‌رود */
    if ((mm = /^\/items\/(\d+)\/locks$/.exec(path)) && m === "PUT") {
      const who = await requireAny(request, env);
      const it = await ownItem(env, who, int(mm[1]));
      await frozenGuard(env, it);
      await aiGuard(env, who, it.aid, "norm", it);
      if ((await itemLocks(env, [it.id])).has(it.id)) throw new HttpError(LOCK_MSG, 409, { locked: true });
      if (!normConfirmed(it)) throw new HttpError(NEED_NORM_MSG, 409, { need_norm: true });
      const b = await readJson(request);
      const before = JSON.parse(it.norm_json);
      const after = withTqLocks(before, { title: typeof b.title === "boolean" ? b.title : undefined, qty: typeof b.qty === "boolean" ? b.qty : undefined });
      await env.DB.batch([
        env.DB.prepare("UPDATE items SET norm_json=? WHERE id=?").bind(JSON.stringify(after), it.id),
        changeStmt(env, it, actorOf(who), "norm", before, after),
      ]);
      return json({ ok: true, locks: after.locks, norm: after });
    }
    /* برگرداندنِ قلم به فهرست اقلام: ویرایشِ کارشناس در دیتابیس اصلی برای این قلم پاک می‌شود */
    if ((mm = /^\/items\/(\d+)\/edit$/.exec(path)) && m === "DELETE") {
      const who = await requireAny(request, env);
      const it = await ownItem(env, who, int(mm[1]));
      /* منجمد (سپرده‌شده) پیامِ روشن‌تری از قفلِ کارشناس هوشمند دارد */
      await frozenGuard(env, it);
      await aiGuard(env, who, it.aid, "norm", it);
      if ((await itemLocks(env, [it.id])).has(it.id)) throw new HttpError(LOCK_MSG, 409);
      const r = await revertEdit(env, it);
      if (r.removed !== false) await env.DB.batch([ev(env, actorOf(who), "norm_revert", it.request_id, it.id, { assignment_id: it.aid }),
        changeStmt(env, it, actorOf(who), "revert", normConfirmed(it) ? JSON.parse(it.norm_json) : null, null)]);
      return json(r);
    }
    /* نام همهٔ نوع‌های قلم — انتخابِ نوع قلم در پنل نرمال‌سازی */
    if (path === "/catalog/heads" && m === "GET") { await requireAny(request, env); return json({ heads: await allHeads(env) }); }
    /* «عین قلم» (mode=exact)، «نوع قلم» (mode=head) یا «قلم انتخابی» (mode=pick، با pl=لایه‌های تیک‌خورده و
       pu=واحدهای تیک‌خورده، هرکدام تکرارشونده)؛ norm=1 یعنی بر ساختار تأییدشدهٔ نرمال‌سازی، norm=0 یعنی فقط
       با کد راهکاران در فهرست اقلام؛ struct=پیشنهادِ ذخیره‌نشدهٔ نرمال‌سازی ({head، layers}، JSON) */
    const histOpts = () => {
      const md = url.searchParams.get("mode");
      let struct = null;
      try { const s = url.searchParams.get("struct"); struct = s ? JSON.parse(s) : null; } catch (_) { throw new HttpError("ساختارِ پیشنهادی خوانا نیست."); }
      return {
        k: url.searchParams.get("k"), mode: md === "head" || md === "pick" ? md : "exact",
        norm: url.searchParams.get("norm") === "1" ? true : url.searchParams.get("norm") === "0" ? false : undefined,
        struct: struct && typeof struct === "object" && typeof struct.head === "string" ? struct : null,
        pick: md === "pick" ? { layers: url.searchParams.getAll("pl"), units: url.searchParams.getAll("pu") } : null,
      };
    };
    if (path === "/vendors" && m === "GET") {
      await requireExpert(request, env);
      return json(await vendorList(env, url.searchParams));
    }
    if (path === "/suppliers/history" && m === "GET") {
      const who = await requireAny(request, env);
      const it = await ownItem(env, who, int(url.searchParams.get("item_id")));
      /* درخواستِ دستِ کارشناس هوشمند: بررسی سوابق را خودش می‌کند (ai-lock.js) */
      await aiGuard(env, who, it.aid, "research", it);
      /* نرمال‌سازی اجباری و اول از همه (طرح «خرید هوشمند» فاز ۱): سوابقِ قلمِ تأییدنشده خوانده نمی‌شود */
      if (who.role === "expert" && !normConfirmed(it)) return json({ available: false, need_norm: true, message: NEED_NORM_MSG });
      return json(await itemHistory(env, it, histOpts()));
    }
    if (path === "/suppliers/history/buys" && m === "GET") {
      const who = await requireAny(request, env);
      const it = await ownItem(env, who, int(url.searchParams.get("item_id")));
      await aiGuard(env, who, it.aid, "research", it);
      if (who.role === "expert" && !normConfirmed(it)) throw new HttpError(NEED_NORM_MSG, 409, { need_norm: true });
      return json(await supplierBuys(env, it, url.searchParams.get("supplier"), histOpts()));
    }
    /* نقاط نمودار روند خرید قلم (تاریخ × مقدار به واحد مرجع، به تفکیک تأمین‌کننده) */
    if (path === "/suppliers/history/series" && m === "GET") {
      const who = await requireAny(request, env);
      const it = await ownItem(env, who, int(url.searchParams.get("item_id")));
      await aiGuard(env, who, it.aid, "research", it);
      if (who.role === "expert" && !normConfirmed(it)) throw new HttpError(NEED_NORM_MSG, 409, { need_norm: true });
      return json(await itemSeries(env, it, histOpts()));
    }
    if (path === "/reviews") { await requireAny(request, env); return NOT_CONNECTED("خلاصهٔ نظرات خریداران"); }
    if (/^\/proformas\/\d+\/extract$/.test(path)) { await requireAny(request, env); return NOT_CONNECTED("استخراج از پیش‌فاکتور"); }

    return err("مسیر پیدا نشد.", 404);
  } catch (e) {
    if (e instanceof HttpError) return err(e.message, e.status, e.extra);
    return err("خطای داخلی: " + (e && e.message ? e.message : String(e)), 500);
  }
}

/* پیام‌های تازه‌به‌صف‌رفته را همان لحظه می‌فرستد تا کارشناس منتظر تیکِ بعدی Cron نماند.
   بیرون از پاسخ اجرا می‌شود، پس اگر تلگرام کند بود مدیر معطل نمی‌ماند؛ اگر هم
   شکست بخورد، Cron دوباره سراغش می‌رود (صف پابرجاست). */
function flush(env, ctx, when) {
  if (!ctx) return;
  /* اعلانِ گوشی (worker/push.js) مستقل از تلگرام: کارشناسِ بی‌تلگرام هم همان لحظه خبر می‌گیرد */
  ctx.waitUntil(drainPush(env, 6));
  if (!when || !env.TG_BOT_TOKEN) return;
  ctx.waitUntil(drainOutbox(env, 20).catch((e) => console.error("outbox flush", e && e.message)));
}

/* پاسخ JSON جریانی برای کار طولانی. JSON.parse فاصله‌های ابتدایی را نادیده می‌گیرد،
   پس فاصله‌های نگهداریِ اتصال به خواندنِ پاسخ آسیبی نمی‌زنند. */
function streamJson(work) {
  const { readable, writable } = new TransformStream();
  const w = writable.getWriter(), enc = new TextEncoder();
  const beat = setInterval(() => { w.write(enc.encode(" ")).catch(() => {}); }, 15000);
  (async () => {
    let out;
    try { out = JSON.stringify(await work()); }
    catch (e) { out = JSON.stringify({ error: e && e.message ? e.message : String(e), status: (e && e.status) || 500 }); }
    clearInterval(beat);
    try { await w.write(enc.encode(out)); await w.close(); } catch (_) { /* کاربر پنجره را بسته است */ }
  })();
  return new Response(readable, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

export { route, ensureSchema };
