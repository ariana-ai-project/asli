# asli

## انتشار روی سرور آریانا

نسخهٔ اصلی روی شاخهٔ [main](https://github.com/ariana-ai-project/asli/tree/main) است. نشانی سامانه [assistant.ariana-co.com:1413](https://assistant.ariana-co.com:1413) است. انتشار Workers روی دامنهٔ قبلی مستقل از این سرور است.

روی VPS فعلی با سرویس فعال `asli`، پایتون ۳٫۹ یا جدیدتر، Node 24 و دسترسی HTTPS به GitHub، یک بار از نسخهٔ بازبینی‌شدهٔ همین مخزن اجرا کنید.

```sh
sudo bash server/enable-releases.sh
sudo systemctl status asli-release.timer
curl -fsS -D - -o /dev/null https://assistant.ariana-co.com:1413/tamin-poshtibani/api/health | grep -i x-asli-revision
```

هر پنج دقیقه وضعیت آخرین کامیت شاخه بررسی می‌شود. انتشار فقط پس از موفقیت اجرای push همان کامیت در `tests.yml` انجام می‌شود. کد اجرا در `/opt/asli-releases` قرار می‌گیرد. برنامه با کاربر قبلی اجرا می‌شود. تنظیمات، کلیدها و مسیر پایگاه داده دست‌نخورده می‌مانند. پنج پشتیبان اخیر SQLite در `/var/backups/asli-release` نگهداری می‌شوند. برای ارتقای کد از `activate-vps.sh` استفاده نکنید چون مربوط به انتقال اولیهٔ دیتابیس است.

در صورت اختلال در بارگذاری پیش‌فاکتور تأمین‌کننده روی Supabase، سرور فایل را در پوشهٔ خصوصی `supplier-invoices` کنار پایگاه داده (در نصب اصلی `/var/lib/asli/supplier-invoices`) ذخیره می‌کند. فایل‌های این پوشه با انتشار نسخهٔ تازه باقی می‌مانند. پشتیبان SQLite فقط ارجاع به این فایل‌ها را دارد. پوشه را همراه داده‌های سرویس پشتیبان‌گیری و بازیابی کنید و فضای آزاد دیسک را زیر نظر بگیرید.

اگر بررسی سلامت شکست بخورد، سرویس با کد قبلی راه می‌افتد. دیتابیس خودکار برگردانده نمی‌شود. گزارش با `sudo journalctl -u asli-release.service` در دسترس است. برای توقف انتشار خودکار `sudo systemctl disable --now asli-release.timer` را بزنید. تغییر خود ابزار انتشار به نصب دوبارهٔ آن نیاز دارد. تست این ابزار با `python3 -B -m unittest server.test_release` اجرا می‌شود.
