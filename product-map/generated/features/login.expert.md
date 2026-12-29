# login.expert — ورود کارشناس

بخش: ورود | راهنما: help-content.js «login.expert»

> کد ورود، رمز پنل شماست: چهار رقم. هر رقم را در یک خانه بنویسید. کد اولیه را پشتیبانی می‌دهد و از «حساب من» می‌توانید عوضش کنید.

محل در رابط:
- پنل کارشناس خرید › ورود کارشناس
- مکاتبات با تأمین‌کنندگان › ورود (همان ورود کارشناس)

## فایل‌های این قابلیت (صاحب)
— (کدِ جدا ندارد؛ از راه مسیرها و فایل‌های مشترک)

## مسیرهای سرور (1)
| مسیر | پاسخ‌گو | ماژول‌هایی که صدا می‌زند | در تست |
|---|---|---|---|
| `POST /login` | w/api.js › route | — | ✓ |

## فراخوان در پنل‌ها (4)
- correspond.js › renderLogin → `POST /login` (صفحه: correspond.html)
- director.js › decide → `POST /login` (صفحه: director.html)
- expert.js › wire → `POST /login` (صفحه: expert.html)
- manager.js › wire → `POST /login` (صفحه: manager.html)

جای راهنما در کد: correspond.js › renderLogin

## جدول‌ها
نوشتن: —
خواندن: experts

## تست‌ها (3)
- codes.test.mjs
- login.test.mjs
- secure-admin.test.mjs

```
node --test backend/tamin-poshtibani/tests/codes.test.mjs backend/tamin-poshtibani/tests/login.test.mjs backend/tamin-poshtibani/tests/secure-admin.test.mjs
```

## مرتبط
- expert.account — حساب من
- expert.tray — کارتابل من
