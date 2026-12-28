# expert.app — پوستهٔ پنل کارشناس

بخش: پنل کارشناس

> صفحه، ناوبری تب‌ها و رسمِ همهٔ تب‌های پنل کارشناس (یک فایل برای همهٔ تب‌ها).

## فایل‌های این قابلیت (صاحب)
- `frontend/tamin-poshtibani/assistant-duplex.js` — VoiceGate، score
- `frontend/tamin-poshtibani/assistant-mic.js` — ArianaMic
- `frontend/tamin-poshtibani/assistant-workflow.js` — clean، layerFields، parse
- `frontend/tamin-poshtibani/expert-assistant.css`
- `frontend/tamin-poshtibani/expert-assistant.js` — svg، wav، put، u32، sentences، audioSource، delay، animate، disk، glow، draw، mount، $، active، headers، state، context، hint، …
- `frontend/tamin-poshtibani/expert.html`
- `frontend/tamin-poshtibani/expert.js` — okTick، settings، A، items، item، openItems، qCount، pCount، pfOf، isSenior، smOf، flagsOf، boxes، box، vLogin، dateList، trayRows، trayLeft، …
- `frontend/tamin-poshtibani/manifest-expert.webmanifest`
- `worker/expert-assistant.js` — assistantRoute، plan
- `worker/expert-voice.js` — ARAN، CHAT، avalKey، chatCompletion، limitAssistant، voiceRoute

## مسیرهای سرور (6)
| مسیر | پاسخ‌گو | ماژول‌هایی که صدا می‌زند | در تست |
|---|---|---|---|
| `* /expert-assistant/ask` | w/expert-assistant.js › assistantRoute | — | — |
| `* /expert-assistant/confirm` | w/expert-assistant.js › assistantRoute | — | — |
| `* /expert-assistant/listen` | w/expert-voice.js › voiceRoute | — | — |
| `* /expert-assistant/models` | w/expert-voice.js › voiceRoute | — | — |
| `* /expert-assistant/prepare` | w/expert-assistant.js › assistantRoute | — | — |
| `* /expert-assistant/speak` | w/expert-voice.js › voiceRoute | — | — |

## فراخوان در پنل‌ها (0)
—

## در بات‌ها

| دکمه | پاسخ‌گو | سازنده‌ها |
|---|---|---|
| `rfq:` | w/expert-assistant.js › plan، w/sp-bot.js › onCallback | w/sp-bot.js › listSupplierThreads، w/sp-bot.js › supplierMessage، w/sp-bot.js › onCallback، w/sp-push.js › actionKb |

متغیرهای Worker (نام): ANTHROPIC_API_BASE، ANTHROPIC_API_KEY، AVALAI_API_KEY

## جدول‌ها
نوشتن: assignments
خواندن: final_calls، items، quotes، sp_phones، sp_suppliers، sp_threads

## تست‌ها (6)
- assistant-duplex.test.mjs
- assistant-workflow.test.mjs
- expert-assistant.test.mjs
- help-glossary.test.mjs
- login.test.mjs
- neg-view.test.mjs

```
node --test backend/tamin-poshtibani/tests/assistant-duplex.test.mjs backend/tamin-poshtibani/tests/assistant-workflow.test.mjs backend/tamin-poshtibani/tests/expert-assistant.test.mjs backend/tamin-poshtibani/tests/help-glossary.test.mjs backend/tamin-poshtibani/tests/login.test.mjs backend/tamin-poshtibani/tests/neg-view.test.mjs
```
