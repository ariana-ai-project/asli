# legal.app — سامانهٔ حقوقی

بخش: سامانهٔ حقوقی (محصول جدا)

> تحلیل قرارداد، پیش‌نویس و گفت‌وگوی حقوقی با ورود کاربری؛ پایهٔ جدا (LEGAL_PREFIX) و فرانت جدا (frontend-legal).

## فایل‌های این قابلیت (صاحب)
- `worker/legal-auth.js` — LEGAL_AUTH_DDL، ensureLegalAuth، legalAuthCleanup، legalAuthRequired، legalLogin، legalLogout، legalSession، listLegalUsers، saveLegalUser
- `worker/legal-prompts.js` — ANALYSIS_SYSTEM، CHAT_SYSTEM، COMPACT_SCHEMA، COMPACT_SYSTEM، DRAFT_SCHEMA، DRAFT_SYSTEM، MEMORY_SCHEMA، MEMORY_SOFT، MEMORY_SYSTEM، REPORT_SCHEMA، analysisInstruction، draftInstruction
- `worker/legal.js` — FOLD_AT، KEEP_TOK، KEEP_TURNS، LEGAL_MODEL، LEGAL_SCHEMA، LIMITS، MAX_FILE، MAX_OUT، PIN_TOK، PREFIX، analysisRequest، chatRequest، compactRequest، costOf، draftRequest، ensureLegalSchema، estFileTok، estTok، …

## مسیرهای سرور (15)
| مسیر | پاسخ‌گو | ماژول‌هایی که صدا می‌زند | در تست |
|---|---|---|---|
| `* legal:/chats/{}` | w/legal.js › legalRoute | — | — |
| `* legal:/files/{}` | w/legal.js › legalRoute | — | — |
| `GET legal:/chats` | w/legal.js › legalRoute | — | — |
| `GET legal:/chats/{}/memory` | w/legal.js › legalRoute | — | — |
| `GET legal:/health` | w/legal.js › legalRoute | w/legal-auth.js#ensureLegalAuth، w/legal-auth.js#legalAuthRequired | — |
| `GET legal:/session` | w/legal.js › legalRoute | w/legal-auth.js#legalSession | — |
| `POST legal:/analyze` | w/legal.js › legalRoute | — | — |
| `POST legal:/chats/{}/commit` | w/legal.js › legalRoute | — | — |
| `POST legal:/chats/{}/memory/refresh` | w/legal.js › legalRoute | — | — |
| `POST legal:/chats/{}/send` | w/legal.js › legalRoute | — | — |
| `POST legal:/draft` | w/legal.js › legalRoute | — | — |
| `POST legal:/files` | w/legal.js › legalRoute | — | — |
| `POST legal:/login` | w/legal.js › legalRoute | w/legal-auth.js#legalLogin | — |
| `POST legal:/logout` | w/legal.js › legalRoute | w/legal-auth.js#legalLogout، w/legal-auth.js#legalSession | — |
| `POST legal:/usage` | w/legal.js › legalRoute | — | — |

## فراخوان در پنل‌ها (0)
—

متغیرهای Worker (نام): AI_CUSTOM_PROVIDER، ANTHROPIC_API_BASE، ANTHROPIC_API_KEY، LEGAL_MODEL

## جدول‌ها
نوشتن: counters، legal_auth_guard، legal_calls، legal_chats، legal_delete_queue، legal_files، legal_sessions، legal_text_files، legal_turns، legal_users
خواندن: —
هم‌نویس‌های همین جدول‌ها: engine.structure، expert.comm، infra.access، infra.core، manager.import

## تست‌ها (3)
- director.test.mjs
- model-provider.test.mjs
- secure-admin.test.mjs

```
node --test backend/tamin-poshtibani/tests/director.test.mjs backend/tamin-poshtibani/tests/model-provider.test.mjs backend/tamin-poshtibani/tests/secure-admin.test.mjs
```
