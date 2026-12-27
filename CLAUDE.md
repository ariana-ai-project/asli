# asli — سامانهٔ تأمین و پشتیبانی آریانا

- **سرور:** هستهٔ مشترک `worker.js` است؛ مسیرهای `/tamin-poshtibani/api` را به `worker/api.js#route` می‌دهد. در Cloudflare پایگاه داده D1 است و در VPS با `server/index.mjs` همان Worker روی Node و SQLite اجرا می‌شود.
- **پنل‌ها:** `frontend/tamin-poshtibani/` با جاوااسکریپتِ ساده (IIFE روی `window.TP`). پنل‌ها: کارشناس، مدیر، پشتیبانی، تأمین‌کننده، مناقصه، مکاتبات.
- **دیگر:** چند بات تلگرام. سامانهٔ حقوقی محصولِ جداست (`worker/legal.js`، `frontend-legal/`).

## اول نقشه، بعد کد

برای هر ویرایش اسکیلِ **product-map** را دنبال کن (`.claude/skills/product-map/SKILL.md`):

1. `product-map/generated/INDEX.md`، `PANELS.md` (پنل ← تب)، `BOTS.md` یا `FILES.md` → کارتِ قابلیت در `product-map/generated/features/<شناسه>.md` (جریانِ کامل: `workflows/<wf.*>.md`)
2. `node scripts/map/impact.mjs <فایل|فایل#تابع|فایل:از-تا|"GET /path"|جدول|قابلیت>`. فقط تابع‌ها و خط‌هایی را بخوان که می‌گوید.
3. بعد از ویرایش: `node scripts/map/impact.mjs --changed` و اجرای همان تست‌ها.
4. اگر مسیر، فایل یا جدولِ تازه ساختی: صاحبش را در `product-map/taxonomy.mjs` بنویس، بعد `node scripts/map/build.mjs`.

## دستورها

- تست‌ها (Node ≥ 22.5، با node:sqlite): `node --test "backend/tamin-poshtibani/tests/*.test.mjs"`. تستِ `product-map.test.mjs` هم سالم بودنِ نقشه را می‌سنجد.
- نقشه: `node scripts/map/build.mjs` (بازسازی)، `node scripts/map/check.mjs` (بررسی)، `node scripts/map/impact.mjs …` (اثر).
- اجرای VPS: `node server/index.mjs`؛ فایل و مسیر دیتابیس با `DATABASE_PATH` و `ASSETS_DIRECTORY` و تنظیمات سرویس با `server/asli.service` و `/home/user/ariana-secrets.env`.
- بازیابی خروجی D1 در فایل تازه: `node server/import-d1.mjs <dump.sql> <new.sqlite>`؛ ابزار فایل موجود را بازنویسی نمی‌کند و `integrity_check` می‌گیرد.

## قاعده‌ها

- مقصد اصلی شاخهٔ `main` مخزن `ariana-ai-project/asli` و آدرس `https://assistant.ariana-co.com:1413` است. پیش از push آخرین تغییرات را دریافت و تست کن. بعد از push نتیجهٔ CI و هدر `X-Asli-Revision` مسیر `/tamin-poshtibani/api/health` روی همین دامنه را با هش کامل کامیت تطبیق بده. راه‌اندازی تایمر انتشار روی VPS در README آمده است. موفقیت Workers Builds انتشار روی VPS را تأیید نمی‌کند.
- D1ِ واقعی: اول فقط خواندن. نوشتن فقط وقتی لازم باشد، و تعدادش را گزارش کن. ستونِ تازه از راهِ `COLUMN_MIGRATIONS`ِ `worker/api.js`.
- متنِ رابط فارسی است. اگر رفتار یا متنِ یک بخش عوض شد، موضوعِ همان کلید در `frontend/tamin-poshtibani/help-content.js` را هم اصلاح کن و `node backend/tamin-poshtibani/tools/build-help-knowledge.mjs` را بزن.
- پنل پشتیبانی همهٔ مسیرها را با پیشوندِ `/support` می‌فرستد (`api("/x")` یعنی `/support/x`). پس در `support-panel.js` و تب‌هایش `api("/support/...")` ننویس.
- رمزها و کدها فقط در متغیرهای Worker یا فایل‌های محافظت‌شدهٔ `/home/user/ariana-secrets.env` و `/home/user/ariana-encryption.env` روی VPS هستند. هرگز در کد یا گزارش نیایند.
