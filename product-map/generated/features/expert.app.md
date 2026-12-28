# expert.app — پوستهٔ پنل کارشناس

بخش: پنل کارشناس

> صفحه، ناوبری تب‌ها و رسمِ همهٔ تب‌های پنل کارشناس (یک فایل برای همهٔ تب‌ها).

## فایل‌های این قابلیت (صاحب)
- `frontend/tamin-poshtibani/expert.html`
- `frontend/tamin-poshtibani/expert.js` — okTick، settings، A، items، item، openItems، qCount، pCount، pfOf، isSenior، smOf، flagsOf، boxes، box، vLogin، dateList، trayRows، trayLeft، …
- `frontend/tamin-poshtibani/manifest-expert.webmanifest`
- `worker/expert-voice.js` — CHAT، avalKey، chatCompletion، limitAssistant، voiceRoute

## مسیرهای سرور (3)
| مسیر | پاسخ‌گو | ماژول‌هایی که صدا می‌زند | در تست |
|---|---|---|---|
| `* /expert-assistant/listen` | w/expert-voice.js › voiceRoute | — | — |
| `* /expert-assistant/models` | w/expert-voice.js › voiceRoute | — | — |
| `* /expert-assistant/speak` | w/expert-voice.js › voiceRoute | — | — |

## فراخوان در پنل‌ها (0)
—

متغیرهای Worker (نام): ANTHROPIC_API_BASE، ANTHROPIC_API_KEY، AVALAI_API_KEY

## جدول‌ها
نوشتن: —
خواندن: —

## تست‌ها (4)
- expert-assistant.test.mjs
- help-glossary.test.mjs
- login.test.mjs
- neg-view.test.mjs

```
node --test backend/tamin-poshtibani/tests/expert-assistant.test.mjs backend/tamin-poshtibani/tests/help-glossary.test.mjs backend/tamin-poshtibani/tests/login.test.mjs backend/tamin-poshtibani/tests/neg-view.test.mjs
```
