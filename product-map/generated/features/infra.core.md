# infra.core — مسیریاب و هستهٔ سرور

بخش: زیرساخت

> worker.js، مسیریاب api.js (ensureSchema و مهاجرت‌ها)، خطا، زمان کاری، تنظیمات، ذخیره‌سازی، نگهبان D1 و اجرای Node/SQLite روی VPS.

## فایل‌های این قابلیت (صاحب)
- `server/assets.mjs`
- `server/import-d1.mjs`
- `server/index.mjs`
- `server/invoice-files.mjs`
- `server/sp-telegram.mjs`
- `server/sqlite-d1.mjs`
- `server/verify-db.mjs`
- `worker.js` — voiceBots، fetch، scheduled
- `worker/api.js` — cleanOrphans، ensureSchema، migrateAiOptIn، migrateCodes4، route
- `worker/d1-guard.js` — HEAVY، guardEnv
- `worker/http.js` — HttpError
- `worker/selftest.js` — selfTest
- `worker/settings.js` — DEFAULTS، getSettings، managerCode، managerCodeStmt، settingsFromRows
- `worker/storage.js` — MAX_BYTES، storage، storageInfo، storageKey
- `worker/time.js` — DAY، HOUR، TEHRAN_OFFSET، WEEKDAYS، addWorkingHours، alertSchedule، budgetHours، endOfNthWorkingDay، fmtFa، inWorkHours، jLen، jNorm، jStr، jStr2ms، jValid، nextWorkMoment، stageColor، stageColors، …

## مسیرهای سرور (4)
| مسیر | پاسخ‌گو | ماژول‌هایی که صدا می‌زند | در تست |
|---|---|---|---|
| `* /health` | w/api.js › route | w/settings.js#managerCode، w/storage.js#storage، w/storage.js#storageInfo | ✓ |
| `* /notify/email` | w/api.js › route | — | — |
| `* /reviews` | w/api.js › route | — | — |
| `GET /selftest` | w/api.js › route | w/selftest.js#selfTest | — |

## فراخوان در پنل‌ها (1)
- director.js › decide → `* /health`، `* /reviews`، `GET /selftest` (صفحه: director.html)

متغیرهای Worker (نام): AI_MODEL، ANTHROPIC_API_KEY، ASSETS، COMPANY، D1_GUARD، ELEVENLABS_API_KEY، FILES، INVOICE_FILES، MANAGER_CODE، STT_MODEL، SUPABASE_BUCKET، SUPABASE_SERVICE_KEY، SUPABASE_URL، TG_BOT_TOKEN، TG_BOT_USERNAME، TG_SP_BOT_TOKEN، TG_TEAM_BOT_TOKEN، TG_TEAM_BOT_USERNAME، TG_VB_BOT_TOKEN، TG_WEBHOOK_SECRET

## جدول‌ها
نوشتن: ai_agents، ai_calls، ai_log، ai_props، ai_runs، ai_threads، alarms، alerts، assignments، commission_notes، commission_results، counters، cr_facts، cr_turns، decisions، events، expert_scores، experts، fm_choice، holidays، imports، item_changes، item_models، items، letters، outbox، proformas، quote_edits، quotes، req_hist، requests، search_suppliers، settings، smart_jobs، smart_searches، sp_bundles، sp_files، sp_line_history، sp_lines، sp_msgs، sp_sms، sp_tg، sp_threads، templates، tg_flows، tg_nav، tg_seen، tg_uploads، weights
خواندن: ai_rates، offpf
هم‌نویس‌های همین جدول‌ها: bot.sp، bot.team، bot.voice، corr.main، engine.ai، engine.records، engine.strategy، engine.structure، expert.ai، expert.comm، expert.detail، expert.finalcall، expert.history، expert.letter، expert.msgtpl، expert.quotes، expert.smart، legal.app، login.supplier، manager.alerts، manager.asg، manager.desk، manager.experts، manager.import، manager.log، notify.alarms، notify.sms، notify.telegram، sup.panel، support.ai، support.cm، support.fb، support.log

## تست‌ها (13)
- assign-plan.test.mjs
- d1-budget.test.mjs
- final-call.test.mjs
- node-server.test.mjs
- phase4b3.test.mjs
- product-map.test.mjs
- reports.test.mjs
- review-fixes.test.mjs
- secure-admin.test.mjs
- sp-poll.test.mjs
- storage.test.mjs
- supplier.test.mjs
- time.test.mjs

```
node --test backend/tamin-poshtibani/tests/assign-plan.test.mjs backend/tamin-poshtibani/tests/d1-budget.test.mjs backend/tamin-poshtibani/tests/final-call.test.mjs backend/tamin-poshtibani/tests/node-server.test.mjs backend/tamin-poshtibani/tests/phase4b3.test.mjs backend/tamin-poshtibani/tests/product-map.test.mjs backend/tamin-poshtibani/tests/reports.test.mjs backend/tamin-poshtibani/tests/review-fixes.test.mjs backend/tamin-poshtibani/tests/secure-admin.test.mjs backend/tamin-poshtibani/tests/sp-poll.test.mjs backend/tamin-poshtibani/tests/storage.test.mjs backend/tamin-poshtibani/tests/supplier.test.mjs backend/tamin-poshtibani/tests/time.test.mjs
```
