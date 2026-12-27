/* ============================================================
   سامانهٔ پشتیبانی خرید — کتابخانهٔ مشترک پنل مدیر و پنل کارشناس
   تقویم شمسی، ساعات کاری، وضعیت‌ها، رنگ مراحل، مودال، تقویم کوچک، API

   منطق تقویم و ساعات کاری عیناً از نسخهٔ مرجع (Render) پورت شده و
   با اعداد آن یکی است؛ اینجا منطق تازه‌ای ساخته نشده.
   ============================================================ */
(function () {
  "use strict";

  const CFG = window.TAMIN_POSHTIBANI_CONFIG || {};
  const TP = (window.TP = window.TP || {});

  /* ---------- ثابت‌ها ---------- */
  TP.HOUR = 3600000;
  TP.DAY = 86400000;

  /* شش مرحلهٔ پایش کارشناس — ترتیب همان ترتیب ستون‌های میز ارجاع */
  TP.STAGES = ["مشاهده", "بررسی سوابق", "جستجوی هوشمند", "استعلامات", "پیش فاکتور", "جدول کمیسیون"];

  /* چرخهٔ عمر قلم در سامانه */
  TP.STATES = {
    open:   { label: "باز",        cls: "st-run" },
    hold:   { label: "معلق",       cls: "st-hold" },
    stop:   { label: "متوقف شده",  cls: "st-stop" },
    closed: { label: "بسته شده",   cls: "st-cls" },
    /* ارجاع‌شده به بخش مناقصه (مهر ۱۴۰۵): از میز ارجاع و کارتابل کارشناس بیرون است */
    tender: { label: "در مناقصه",  cls: "st-tender" },
  };

  /* وضعیت خام راهکاران → چرخهٔ عمر سامانه.
     هر چیز ناشناخته «باز» فرض می‌شود و در آمار بارگذاری گزارش می‌شود
     تا بی‌صدا از دست نرود. */
  TP.SRC2STATE = {
    "ثبت شده": "open", "تایید شده": "open", "در جریان": "open", "بررسی مجدد": "open",
    "معلق": "hold", "متوقف شده": "stop", "بسته شده": "closed",
  };
  /* رنگ چیپ وضعیت خام برای نمایش در جدول */
  TP.SRC_CLS = {
    "ثبت شده": "st-reg", "تایید شده": "st-apr", "در جریان": "st-run", "بررسی مجدد": "st-hold",
    "معلق": "st-hold", "متوقف شده": "st-stop", "بسته شده": "st-cls", "در مناقصه": "st-tender",
  };

  /* کتابخانهٔ خواندنِ اکسل (۹۰۰ کیلوبایت) فقط وقتی فایلی واقعاً خوانده می‌شود، نه با هر باز شدنِ پنل مدیر روی گوشی */
  let xlsxP = null;
  TP.needXlsx = () => {
    if (window.XLSX) return Promise.resolve();
    if (!xlsxP) xlsxP = new Promise((ok, no) => {
      const sc = document.createElement("script"); sc.src = "vendor/xlsx.full.min.js"; sc.async = true;
      sc.onload = () => (window.XLSX ? ok() : no(new Error("کتابخانهٔ خواندن اکسل بار نشد؛ صفحه را تازه کنید.")));
      sc.onerror = () => { xlsxP = null; sc.remove(); no(new Error("کتابخانهٔ خواندن اکسل بار نشد؛ اینترنت را بررسی و دوباره امتحان کنید.")); };
      document.head.appendChild(sc);
    });
    return xlsxP;
  };

  /* ---------- متن ---------- */
  TP.esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  TP.M = (n) => Number(n || 0).toLocaleString("en-US");
  /** سطرِ «قبل ← بعد» در متنِ راست‌به‌چپ: بی نشانهٔ RLM دو مقدارِ لاتین («M500» ← «M600») یک تکهٔ چپ‌به‌راست می‌شوند و وارونه خوانده می‌شوند */
  TP.rtlArrow = (html) => String(html).replace(/ \u2190 /g, " \u200f\u2190\u200f ");
  /* نرمال‌سازی برای مقایسه: ي/ك عربی → فارسی، نیم‌فاصله → فاصله، فاصله‌های تکراری → یکی */
  TP.nrm = (x) => String(x == null ? "" : x).replace(/[ي]/g, "ی").replace(/[ك]/g, "ک").replace(/‌/g, " ").replace(/\s+/g, " ").toLowerCase().trim();
  /* برای جستجوی فیلترها: ارقام فارسی و عربی هم لاتین می‌شوند. «۲۱» باید «21» را پیدا کند —
     وگرنه با کیبورد فارسی هر فیلترِ عددی کل جدول را خالی می‌کرد. TP.nrm دست نمی‌خورد چون
     کلید یکتای ردیف‌های سوابق خرید از آن ساخته شده است. */
  TP.fold = (x) => TP.nrm(x).replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)).replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
  TP.hit = (v, q) => !TP.fold(q) || TP.fold(v).includes(TP.fold(q));

  /* مقدار راهکاران: «2,000» یا «12.5» → عدد */
  TP.num = (v) => { const s = TP.fold(v).replace(/[,٬]/g, "").replace(/٫/g, "."); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };

  /* ---------- تقویم شمسی ↔ میلادی ----------
     تقسیم با کوتاه‌سازی به سمت صفر (نه Math.floor) — با floor نتیجه برای ماه‌های ۹ تا ۱۲ اشتباه می‌شود. */
  const dv = (a, b) => Math.trunc(a / b), md = (a, b) => a - dv(a, b) * b;
  function jalCal(jy) {
    const br = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2137];
    let gy = jy + 621, leapJ = -14, jp = br[0], jm = 0, jump = 0;
    for (let i = 1; i < br.length; i++) { jm = br[i]; jump = jm - jp; if (jy < jm) break; leapJ += dv(jump, 33) * 8 + dv(md(jump, 33), 4); jp = jm; }
    let n = jy - jp;
    leapJ += dv(n, 33) * 8 + dv(md(n, 33) + 3, 4);
    if (md(jump, 33) === 4 && jump - n === 4) leapJ++;
    const leapG = dv(gy, 4) - dv((dv(gy, 100) + 1) * 3, 4) - 150;
    const march = 20 + leapJ - leapG;
    if (jump - n < 6) n = n - jump + dv(jump + 4, 33) * 33;
    let leap = md(md(n + 1, 33) - 1, 4); if (leap === -1) leap = 4;
    return { leap, gy, march };
  }
  function g2d(gy, gm, gd) {
    const d = dv((gy + dv(gm - 8, 6) + 100100) * 1461, 4) + dv(153 * md(gm + 9, 12) + 2, 5) + gd - 34840408;
    return d - dv(dv(gy + 100100 + dv(gm - 8, 6), 100) * 3, 4) + 752;
  }
  function d2g(jdn) {
    let j = 4 * jdn + 139361631;
    j = j + dv(dv(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
    const i = dv(md(j, 1461), 4) * 5 + 308;
    const gd = dv(md(i, 153), 5) + 1, gm = md(dv(i, 153), 12) + 1, gy = dv(j, 1461) - 100100 + dv(8 - gm, 6);
    return [gy, gm, gd];
  }
  function j2d(jy, jm, jd) { const r = jalCal(jy); return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - dv(jm, 7) * (jm - 7) + jd - 1; }
  function j2g(jy, jm, jd) { return d2g(j2d(jy, jm, jd)); }
  function g2j(gy_, gm_, gd_) {
    const jdn = g2d(gy_, gm_, gd_), gy = d2g(jdn)[0]; let jy = gy - 621;
    const r = jalCal(jy), jdn1f = g2d(gy, 3, r.march); let k = jdn - jdn1f;
    if (k >= 0) { if (k <= 185) return [jy, 1 + dv(k, 31), md(k, 31) + 1]; k -= 186; }
    else { jy -= 1; k += 179; if (r.leap === 1) k += 1; }
    return [jy, 7 + dv(k, 30), md(k, 30) + 1];
  }
  function jLen(jy, jm) { if (jm <= 6) return 31; if (jm <= 11) return 30; return jalCal(jy).leap === 0 ? 30 : 29; }

  TP.JM = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
  TP.WD = ["یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه", "شنبه"];
  TP.WS = ["ش", "ی", "د", "س", "چ", "پ", "ج"];
  const p2 = (n) => String(n).padStart(2, "0");
  TP.p2 = p2; TP.j2g = j2g; TP.g2j = g2j; TP.jLen = jLen;

  /* «یکشنبه 1405/06/17 — 09:30» */
  TP.fmt = (ms) => { const d = new Date(ms), [y, m, dd] = g2j(d.getFullYear(), d.getMonth() + 1, d.getDate()); return `${TP.WD[d.getDay()]} ${y}/${p2(m)}/${p2(dd)} — ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  /* «1405/06/17» */
  TP.fmtD = (ms) => { const d = new Date(ms), [y, m, dd] = g2j(d.getFullYear(), d.getMonth() + 1, d.getDate()); return `${y}/${p2(m)}/${p2(dd)}`; };
  /* «1405/6/17» یا «1405/06/17» → میلی‌ثانیهٔ نیمه‌شب محلی؛ نامعتبر → null */
  TP.jStr2ms = (s) => { const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(String(s || "").trim()); if (!m) return null; const [gy, gm, gd] = j2g(+m[1], +m[2], +m[3]); return new Date(gy, gm - 1, gd).getTime(); };
  /* یکسان‌سازی «1405/6/7» → «1405/06/07» تا مقایسهٔ متنی تاریخ‌ها درست باشد */
  TP.jNorm = (s) => { const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(String(s || "").trim()); return m ? `${m[1]}/${p2(+m[2])}/${p2(+m[3])}` : String(s || "").trim(); };
  TP.todayJ = (ms) => { const d = new Date(ms == null ? Date.now() : ms); return g2j(d.getFullYear(), d.getMonth() + 1, d.getDate()); };

  /* ---------- ساعات کاری: شنبه–چهارشنبه ۷:۳۰–۱۷ · پنجشنبه ۷:۳۰–۱۲:۳۰ · جمعه تعطیل ---------- */
  function win(d) { const g = d.getDay(); if (g === 5) return null; if (g === 4) return [7.5, 12.5]; return [7.5, 17]; }
  /* setHours ساعتِ صحیح می‌خواهد، ولی پنجره نیم‌ساعت هم دارد */
  function at(d, h) { const x = new Date(d); x.setHours(Math.floor(h), Math.round((h % 1) * 60), 0, 0); return x; }
  /* ساعات کاری بین دو لحظه */
  TP.wh = function (a, b) {
    if (b <= a) return 0; let t = 0; const c = new Date(a); c.setHours(0, 0, 0, 0);
    while (c.getTime() < b) {
      const w = win(c);
      if (w) { const s = at(c, w[0]), e = at(c, w[1]);
        const f = Math.max(s.getTime(), a), o = Math.min(e.getTime(), b); if (o > f) t += (o - f) / TP.HOUR; }
      c.setDate(c.getDate() + 1);
    }
    return t;
  };
  /* پایان n‌امین روز کاری پس از st */
  TP.endN = function (st, n) {
    const c = new Date(st); let k = 0;
    for (;;) {
      const w = win(c);
      if (w) { const e = at(c, w[1]); if (e.getTime() > st) { k++; if (k >= n) return e.getTime(); } }
      c.setDate(c.getDate() + 1); c.setHours(0, 0, 0, 0);
    }
  };
  /* بودجهٔ مهلت به ساعت کاری */
  TP.budget = (dispatchedAt, days) => TP.wh(dispatchedAt, TP.endN(dispatchedAt, Number(days) || 1));

  /* ---------- رنگ باکس‌های پایش ----------
     a = { dispatchedAt, days, done:[۶ بولی], active:bool }   thr = آستانه‌های درصدی (خالی = هشدار خاموش)
     idle: ارسال‌نشده · done: انجام‌شده · muted: هشدار خاموش یا خارج از کارتابل
     empty: در مهلت · warn: از آستانه گذشت · late: از آستانهٔ بعدی هم گذشت · over: مهلت تمام شد */
  TP.stageColor = function (a, i, thr, nowMs) {
    if (!a.dispatchedAt) return "idle";
    if (!a.active) return a.done[i] ? "done" : "muted";
    if (a.done[i]) return "done";
    const act = thr.map((p, k) => ({ i: k, p })).filter((t) => t.p !== "" && t.p != null && !isNaN(t.p));
    const mine = act.find((t) => t.i === i); if (!mine) return "muted";
    const b = TP.budget(a.dispatchedAt, a.days); if (b <= 0) return "empty";
    const el = TP.wh(a.dispatchedAt, nowMs); if (el >= b) return "over";
    const t = Math.max(mine.p / 100 * b, 1), nx = act.find((t2) => t2.i > i);
    if (nx && el >= Math.max(nx.p / 100 * b, 1)) return "late";
    return el >= t ? "warn" : "empty";
  };
  /* رنگ باکس «ارسال» مدیر: مهلت ارسال از لحظهٔ بارگذاری */
  TP.dispatchColor = function (importedAt, dispatchDays, dispatchedAt, nowMs) {
    if (dispatchedAt) return "done";
    if (!dispatchDays) return "muted";
    return nowMs >= TP.endN(importedAt, dispatchDays) ? "warn" : "empty";
  };

  /* ---------- CSS مشترک (یک‌بار تزریق می‌شود) ---------- */
  const SHARED_CSS = `
  .tp-modal-bg{position:fixed;inset:0;background:rgba(3,8,20,.62);display:flex;align-items:center;justify-content:center;z-index:900;padding:20px;backdrop-filter:blur(4px)}
  .tp-modal{background:#0b1730;color:#eef4ff;border:1px solid rgba(158,197,255,.22);border-radius:16px;max-width:600px;width:100%;padding:22px 24px;max-height:86vh;overflow:auto;box-shadow:0 24px 70px rgba(0,0,0,.55)}
  .tp-modal h3{margin:0 0 10px;font-size:1.1rem}.tp-modal .tp-body{color:#b7c6e6;line-height:1.9}
  .tp-modal .tp-acts{display:flex;gap:8px;margin-top:18px;flex-wrap:wrap;position:sticky;bottom:-22px;margin-bottom:-22px;padding:12px 0 22px;background:linear-gradient(transparent,#0b1730 14px);z-index:1}
  :where(.tp-btn){border:1px solid rgba(158,197,255,.3);background:rgba(120,165,255,.08);color:#eef4ff;border-radius:10px;padding:8px 16px;cursor:pointer;font:inherit}
  :where(.tp-btn:hover){background:rgba(120,165,255,.16)}
  :where(.tp-btn.primary){background:linear-gradient(135deg,#2f6fe4,#4f8cff);border-color:#4f8cff;font-weight:700}
  :where(.tp-btn.primary:hover){filter:brightness(1.1)}
  :where(.tp-btn[disabled]){opacity:.45;cursor:not-allowed}
  .jdp{position:fixed;z-index:950;background:#0b1730;color:#eef4ff;border:1px solid rgba(158,197,255,.3);border-radius:12px;box-shadow:0 12px 34px rgba(0,0,0,.5);padding:10px;width:240px;font-size:.9rem}
  .jdp-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}
  .jdp-head button{border:1px solid rgba(158,197,255,.3);background:none;color:inherit;border-radius:6px;padding:2px 9px;cursor:pointer}
  .jdp-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:2px;text-align:center}
  .jdp-grid .wd{color:#9fb2d8;font-size:.72rem;padding:2px 0}
  .jdp-grid button{border:1px solid transparent;background:none;color:inherit;border-radius:6px;padding:5px 0;cursor:pointer;font-variant-numeric:tabular-nums;font:inherit}
  .jdp-grid button:hover{background:rgba(120,165,255,.16)}
  .jdp-grid button.today{border-color:#4f8cff}
  .jdp-grid button.sel{background:#4f8cff;color:#fff;font-weight:700}
  .jdp-sel{margin-top:8px;font-size:.78rem;color:#9fb2d8;text-align:center}
  .jdp-foot{display:flex;justify-content:space-between;margin-top:8px;gap:6px}
  .jdp-foot button{flex:1;border:1px solid rgba(158,197,255,.3);background:none;color:inherit;border-radius:6px;padding:4px;font-size:.78rem;cursor:pointer}
  :root[data-theme="light"] .tp-modal-bg{background:rgba(15,27,51,.35)}
  :root[data-theme="light"] .tp-modal{background:#fff;color:#0f1b33;border-color:rgba(30,60,120,.18);box-shadow:0 24px 60px rgba(20,40,80,.2)}
  :root[data-theme="light"] .tp-modal .tp-body{color:#3b4a66}
  :root[data-theme="light"] .tp-modal .tp-acts{background:linear-gradient(rgba(255,255,255,0),#fff 14px)}
  :root[data-theme="light"] .jdp{background:#fff;color:#0f1b33;border-color:rgba(30,60,120,.22);box-shadow:0 12px 30px rgba(20,40,80,.18)}
  :root[data-theme="light"] .jdp-head button,:root[data-theme="light"] .jdp-foot button{border-color:rgba(30,60,120,.25)}
  :root[data-theme="light"] .jdp-grid .wd,:root[data-theme="light"] .jdp-sel{color:#4a5a78}
  :root[data-theme="light"] .jdp-grid button:hover{background:rgba(47,111,228,.1)}`;
  /* باگ «کمرنگ شدن کادرها در حالت روز تا رفرش»: این CSS قبلاً با اولین مودال/تقویم/پنجرهٔ «در حال کار»
     به تهِ <head> اضافه می‌شد، یعنی بعد از panel.css. قاعده‌های عمومی .tp-btn اینجا (متن سفید، کادر
     آبی کم‌رنگ) با همان وزن ولی دیرتر می‌آمدند و رنگ حالت روزِ panel.css را می‌پوشاندند؛ فقط رفرش
     آن <style> را برمی‌داشت. حالا همان اول بارگذاری و «پیش از» همهٔ برگه‌های سبک پنل می‌نشیند و
     قاعده‌های عمومی‌اش با :where() وزن صفر دارند، پس هر سبک پنل همیشه برنده است. */
  let cssDone = false;
  function ensureCss() {
    if (cssDone || typeof document === "undefined" || !document.head) return; cssDone = true;
    const s = document.createElement("style"); s.id = "tp-shared-css"; s.textContent = SHARED_CSS;
    document.head.insertBefore(s, document.head.firstChild);
  }

  /* ---------- حالت شب و روز ----------
     انتخاب در مرورگر همان کاربر می‌ماند (localStorage) و پیش از رندر پنل روی <html> می‌نشیند
     تا صفحه با رنگ اشتباه چشمک نزند. پیش‌فرض همان پوستهٔ تیرهٔ سایت است. رنگ‌ها در panel.css. */
  const THEME_KEY = "tp.theme";
  TP.theme = {
    get() { try { return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark"; } catch (_) { return "dark"; } },
    apply(t) {
      document.documentElement.dataset.theme = t;
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", t === "light" ? "#eef2f8" : "#030814");
    },
    set(t) { try { localStorage.setItem(THEME_KEY, t); } catch (_) { /* حالت خصوصی — فقط همین صفحه */ } TP.theme.apply(t); },
    toggle() { TP.theme.set(TP.theme.get() === "light" ? "dark" : "light"); },
  };
  const themeLabel = () => (TP.theme.get() === "light" ? ["🌙", "حالت شب"] : ["☀️", "حالت روز"]);
  /** دکمهٔ نوار بالا — فقط آیکونِ خورشید/ماه (ui.js، مهر ۱۴۰۵)؛ بی ui.js همان دکمهٔ متنی. کلیکش را شنوندهٔ سراسری زیر می‌گیرد */
  TP.themeBtn = () => { if (TP.ui && TP.ui.themeBtn) return TP.ui.themeBtn(); const [ic, lab] = themeLabel(); return `<button class="tp-btn sm tp-theme" data-theme-toggle title="${lab}" aria-label="${lab}">${ic} ${lab}</button>`; };
  /* تست‌ها همین فایل را بیرون از مرورگر اجرا می‌کنند — بی document یا با document ساختگی */
  const inBrowser = typeof document !== "undefined" && !!document.documentElement && typeof document.addEventListener === "function";
  if (inBrowser) { TP.theme.apply(TP.theme.get()); ensureCss(); }
  if (inBrowser) document.addEventListener("click", (e) => {
    const b = e.target && e.target.closest && e.target.closest("[data-theme-toggle]");
    if (!b) return;
    TP.theme.toggle();
    const [ic, lab] = themeLabel();
    document.querySelectorAll("[data-theme-toggle]").forEach((x) => { if (!x.classList.contains("tp-icon-btn")) x.textContent = `${ic} ${lab}`; x.title = lab; x.setAttribute("aria-label", lab); });
    /* پنل‌ها با این رویداد از نو رندر می‌کنند تا هیچ عنصری با رنگ‌های حالت قبلی نماند */
    window.dispatchEvent(new Event("tp-theme"));
  });

  /* ---------- مودال تأیید ---------- */
  /* modal(title, bodyHtml, onYes, yesLabel="تایید", noLabel="انصراف"); noLabel="" → فقط یک دکمه */
  TP.modal = function (title, body, onYes, yes = "تایید", no = "انصراف") {
    ensureCss();
    const d = document.createElement("div"); d.className = "tp-modal-bg";
    d.innerHTML = `<div class="tp-modal" role="dialog" aria-modal="true"><h3>${title}</h3><div class="tp-body">${body}</div>
      <div class="tp-acts"><button class="tp-btn primary" data-y="1">${yes}</button>${no ? `<button class="tp-btn" data-n="1">${no}</button>` : ""}</div></div>`;
    document.body.appendChild(d);
    d.querySelector("[data-y]").onclick = () => { d.remove(); onYes && onYes(); };
    const n = d.querySelector("[data-n]"); if (n) n.onclick = () => d.remove();
    d.onclick = (e) => { if (e.target === d) d.remove(); };
    return d;
  };
  /* مودال «در حال کار…» بدون دکمه — برگشتی: تابع بستن */
  TP.busy = function (title, body) {
    ensureCss();
    const d = document.createElement("div"); d.className = "tp-modal-bg";
    d.innerHTML = `<div class="tp-modal"><h3>${title}</h3><div class="tp-body" data-body>${body || ""}</div></div>`;
    document.body.appendChild(d);
    return { set: (html) => { d.querySelector("[data-body]").innerHTML = html; }, close: () => d.remove() };
  };

  /* ---------- تقویم شمسی کوچک چندانتخابی ----------
     مقدار ورودی می‌تواند چند تاریخ جداشده با «،» باشد؛ کلیک دوباره = برداشتن انتخاب */
  TP.openDatePicker = function (inputEl, onPick, opts) {
    ensureCss();
    const multi = !(opts && opts.single);
    document.querySelectorAll(".jdp").forEach((x) => x.remove());
    let picked = String(inputEl.value || "").split("،").map((s) => s.trim()).filter(Boolean);
    const first = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(picked[0] || "");
    const todayJ = TP.todayJ();
    let jy = first ? +first[1] : todayJ[0], jm = first ? +first[2] : todayJ[1];
    const box = document.createElement("div"); box.className = "jdp";
    const commit = () => onPick(picked.join("، "));
    function close() { box.remove(); document.removeEventListener("mousedown", onDoc); }
    function onDoc(e) { if (!box.contains(e.target) && e.target !== inputEl) { commit(); close(); } }
    function paint() {
      const len = jLen(jy, jm);
      const [gy, gm, gd] = j2g(jy, jm, 1);
      const startDow = (new Date(gy, gm - 1, gd).getDay() + 1) % 7;   // هفته از شنبه
      let cells = "";
      for (let i = 0; i < startDow; i++) cells += "<span></span>";
      for (let d = 1; d <= len; d++) {
        const iso = `${jy}/${p2(jm)}/${p2(d)}`;
        const cur = jy === todayJ[0] && jm === todayJ[1] && d === todayJ[2];
        cells += `<button type="button" data-d="${d}" class="${cur ? "today" : ""}${picked.includes(iso) ? " sel" : ""}">${d}</button>`;
      }
      box.innerHTML = `<div class="jdp-head"><button type="button" data-nav="-1">‹</button><b>${TP.JM[jm - 1]} ${jy}</b><button type="button" data-nav="1">›</button></div>
        <div class="jdp-grid">${TP.WS.map((w) => `<span class="wd">${w}</span>`).join("")}${cells}</div>
        <div class="jdp-sel">${picked.length ? `${picked.length} تاریخ انتخاب شد` : multi ? "چند روز را می‌توانید انتخاب کنید" : "یک روز را انتخاب کنید"}</div>
        <div class="jdp-foot"><button type="button" data-clear="1">پاک کردن</button><button type="button" data-today="1">امروز</button><button type="button" data-done="1">تایید</button></div>`;
      box.querySelector('[data-nav="-1"]').onclick = () => { jm--; if (jm < 1) { jm = 12; jy--; } paint(); };
      box.querySelector('[data-nav="1"]').onclick = () => { jm++; if (jm > 12) { jm = 1; jy++; } paint(); };
      box.querySelectorAll("[data-d]").forEach((b) => b.onclick = () => {
        const iso = `${jy}/${p2(jm)}/${p2(+b.dataset.d)}`;
        if (!multi) { picked = [iso]; commit(); close(); return; }
        const i = picked.indexOf(iso); if (i >= 0) picked.splice(i, 1); else picked.push(iso); paint();
      });
      box.querySelector("[data-clear]").onclick = () => { picked = []; commit(); close(); };
      box.querySelector("[data-today]").onclick = () => { const iso = `${todayJ[0]}/${p2(todayJ[1])}/${p2(todayJ[2])}`; if (!multi) { picked = [iso]; commit(); close(); return; } if (!picked.includes(iso)) picked.push(iso); jy = todayJ[0]; jm = todayJ[1]; paint(); };
      box.querySelector("[data-done]").onclick = () => { commit(); close(); };
    }
    paint();
    document.body.appendChild(box);
    /* موقعیت‌دهی: زیر فیلد، اگر جا نبود بالای آن */
    const r = inputEl.getBoundingClientRect(), bw = box.offsetWidth || 240, bh = box.offsetHeight || 330;
    const vw = window.innerWidth || 1024, vh = window.innerHeight || 768;
    let top = r.bottom + 4; if (top + bh > vh) top = Math.max(4, r.top - bh - 4);
    let left = r.left; if (left + bw > vw) left = vw - bw - 4; if (left < 4) left = 4;
    box.style.top = top + "px"; box.style.left = left + "px";
    setTimeout(() => document.addEventListener("mousedown", onDoc), 0);
  };

  /* ---------- نشست کارشناس (کد ورود در sessionStorage همین تب) ---------- */
  TP.session = {
    get() { try { return JSON.parse(sessionStorage.getItem("tp.expert") || "null"); } catch (_) { return null; } },
    set(x) { try { sessionStorage.setItem("tp.expert", JSON.stringify(x)); } catch (_) { /* حالت خصوصی */ } },
    clear() { try { sessionStorage.removeItem("tp.expert"); } catch (_) { /* بی‌اهمیت */ } },
  };
  /* کد مدیر — فقط در همین تب */
  TP.manager = {
    get() { try { return sessionStorage.getItem("tp.manager") || ""; } catch (_) { return ""; } },
    set(c) { try { sessionStorage.setItem("tp.manager", c); } catch (_) { /* حالت خصوصی */ } },
    clear() { try { sessionStorage.removeItem("tp.manager"); } catch (_) { /* بی‌اهمیت */ } },
  };

  /* ---------- مینی‌اپ تلگرام (مهر ۱۴۰۵) ----------
     پنل کارشناس داخل بات کارشناسان (یا بات مکاتبات): تلگرام initData امضاشده را در hash نشانی می‌گذارد
     (#tgWebAppData=…). همان در sessionStorage همین تب می‌ماند — با رفتن به صفحهٔ دیگر hash می‌رود — و هر
     فراخوانی در هدر X-TG-Init می‌فرستدش؛ سرور با توکن همان بات می‌سنجد و کارشناسِ همان حساب تلگرام را
     می‌شناسد (worker/tg-auth.js). کد ورود لازم نیست؛ اگر کسی با کد وارد شود، کد مقدم است. */
  TP.tg = (() => {
    let d = "";
    try { d = new URLSearchParams(location.hash.slice(1)).get("tgWebAppData") || ""; } catch (_) { /* بی‌اهمیت */ }
    try { if (d) sessionStorage.setItem("tp.tg", d); else d = sessionStorage.getItem("tp.tg") || ""; } catch (_) { /* حالت خصوصی */ }
    return d;
  })();
  if (TP.tg) {
    const s = document.createElement("script"); s.src = "https://telegram.org/js/telegram-web-app.js"; s.async = true;
    s.onload = () => { try { window.Telegram.WebApp.ready(); window.Telegram.WebApp.expand(); } catch (_) { /* بی‌اهمیت */ } };
    document.head.appendChild(s);
  }
  /** هدرهای ورود — برای fetchهای خام (بارگذاری و دانلود فایل) هم */
  TP.authHeaders = function () {
    const h = {};
    const ex = TP.session.get();
    if (ex && ex.code) h["X-Expert-Code"] = ex.code; else if (TP.tg) h["X-TG-Init"] = TP.tg;
    /* پنلِ کارشناس و مکاتبات هرگز کدِ مدیر نمی‌فرستند: در تبی که پیش‌تر پنل مدیر باز بوده، سرور کارشناس را «مدیر» می‌شناخت
       و قاعده‌های کارشناس (مثلِ علتِ اجباریِ تغییرِ ساختار) و نامِ کنشگر به هم می‌خورد (مهر ۱۴۰۵) */
    const mg = TP.asExpert ? "" : TP.manager.get(); if (mg) h["X-Manager-Code"] = mg;
    return h;
  };

  /* ---------- فراخوانی API ----------
     api("/requests?window=3d") · api("/dispatch", {method:"POST", body:{...}})
     کد کارشناس (اگر وارد شده) و نقش مدیر با هدر می‌رود. خطای سرور → Error با پیام سرور. */
  TP.api = async function (path, opt = {}) {
    const base = CFG.apiBase || "/tamin-poshtibani/api";
    const headers = { "Accept": "application/json", ...TP.authHeaders(), ...(opt.headers || {}) };
    if (opt.body !== undefined) headers["Content-Type"] = "application/json";
    const method = opt.method || (opt.body !== undefined ? "POST" : "GET");
    /* «Failed to fetch» (آبان ۱۴۰۵): پاسخی نرسید — اینترنت یا مسیرِ تا Cloudflare لحظه‌ای قطع شد. خواندن (GET) یک بار دوباره امتحان
       می‌شود؛ نوشتن نه (شاید به سرور رسیده باشد). پیامِ فارسی به‌جای متنِ خامِ مرورگر؛ e.network برای صفحه‌ها */
    const go = () => fetch(base + path, { method, headers, body: opt.body !== undefined ? JSON.stringify(opt.body) : undefined });
    let res;
    try { res = await go(); }
    catch (e0) {
      if (method === "GET") { await new Promise((r) => setTimeout(r, 900)); try { res = await go(); } catch (_) { res = null; } }
      if (!res) {
        const e = new Error(method === "GET" ? "ارتباط با سامانه برقرار نشد (اینترنت قطع یا ناپایدار است)؛ چند لحظهٔ دیگر دوباره امتحان کنید."
          : "پاسخِ سامانه نرسید (اینترنت قطع یا ناپایدار بود). صفحه را تازه کنید و ببینید کار ثبت شده یا نه، بعد اگر لازم بود دوباره بزنید.");
        e.status = 0; e.network = true;
        throw e;
      }
    }
    let data = null; const txt = await res.text();
    try { data = txt ? JSON.parse(txt) : null; } catch (_) { data = { error: txt.slice(0, 300) }; }
    if (!res.ok) {
      const e = new Error((data && (data.error || data.detail)) || `خطای سرور ${res.status}`); e.status = res.status; e.data = data;
      /* قلابِ صفحه (پنل کارشناس): ۴۲۳ با ai_locked یا ۴۰۹ با ai_mode یعنی تیکِ «🤖 هوشمند / ✋ دستی» عوض شده و صفحه کهنه است */
      if (TP.onApiError) { try { TP.onApiError(e); } catch (_) { /* قلابِ فرعی */ } }
      throw e;
    }
    return data;
  };

  /* ---------- اعلانِ پیامِ تأمین‌کننده در گوشهٔ پنل کارشناس (مهر ۱۴۰۵) ----------
     هر صفحهٔ پنل کارشناس (پنل و مکاتبات) هر ۱۰ ثانیه (پنجرهٔ پس‌زمینه ۳۰ ثانیه) از /sp/x/inbox می‌پرسد پیامِ تازه‌ای
     از تأمین‌کنندگان رسیده یا نه؛ هر گفت‌وگو یک اعلانِ شیشه‌ای به سبک iOS در گوشهٔ بالا-چپ می‌شود (پیام‌های بعدیِ همان
     گفت‌وگو همان اعلان را تازه می‌کنند) و کلیکش همان گفت‌وگو را باز می‌کند. فقط پیام‌هایی که بعد از باز شدنِ صفحه
     می‌رسند؛ نخوانده‌های قبلی یک اعلانِ خلاصه، یک بار در هر تب. پیامِ گفت‌وگویی که همین حالا باز است اعلان نمی‌شود.
     «🚨 پرسش از کارشناس» (فاز ۲ پنل پشتیبانی) هم از همین نظرسنجی می‌آید: هر سؤالِ تازهٔ کارشناس هوشمند یک اعلان، و شمارش به
     onAsks(n, list) برای نشانِ کنارِ «مکاتبات».
     «🤖 هوشمند / ✋ دستی»ِ پنل پشتیبانی و هر تغییرِ تکلیفِ درخواست‌های کارشناس (ai: {mode, rev}، worker/ai-lock.js:aiRevStmt) هم از همین
     نظرسنجی: onAi(ai) فقط با تغییر، نه بارِ اول — صفحه همان لحظه تازه می‌شود (مهر ۱۴۰۵، درخواست مالک).
     TP.inbox.start({ api, active, current, open, onNew, onAsks, onAi, summary }) */
  TP.inbox = (() => {
    const FAD = "۰۱۲۳۴۵۶۷۸۹", faD = (s) => String(s).replace(/\d/g, (d) => FAD[+d]);
    const LIFE = 9000, MAX = 4;
    let on = false, opt = {}, since = 0, timer = null, busy = false, box = null, ticker = null, baseTitle = "", aiSig = "";
    const seen = new Set(), askSeen = new Set();
    let askInit = false;
    const ss = { get(k) { try { return sessionStorage.getItem(k) || ""; } catch (_) { return ""; } }, set(k, v) { try { sessionStorage.setItem(k, v); } catch (_) { /* حالت خصوصی */ } } };
    /** پیش‌فرض (پنل کارشناس): صفحهٔ مکاتبات روی همان گفت‌وگو — correspond.js گفت‌وگوی بازِ تب را از sessionStorage برمی‌دارد */
    const openDefault = (m) => { if (m && m.thread_id) { ss.set("sp.th.e", String(m.thread_id)); ss.set("sp.aid", String(m.assignment_id || "")); } location.href = "correspond"; };
    const host = () => {
      if (!box || !box.isConnected) { box = document.createElement("div"); box.className = "tp-toasts"; box.setAttribute("role", "status"); box.setAttribute("aria-live", "polite"); document.body.appendChild(box); }
      return box;
    };
    const firstLine = (s) => String(s || "").split("\n").map((x) => x.trim()).filter(Boolean)[0] || "";
    function drop(el) { if (!el.isConnected || el.classList.contains("out")) return; el.classList.add("out"); setTimeout(() => el.remove(), 320); }
    /* یک ساعت برای همه: عمرِ هر اعلان فقط وقتی کم می‌شود که صفحه دیده می‌شود و موشواره رویش نیست */
    function tick() {
      const all = box ? [...box.children].filter((x) => !x.classList.contains("out")) : [];
      if (!all.length) { clearInterval(ticker); ticker = null; return; }
      if (document.hidden) return;
      for (const el of all) if (!el.matches(":hover") && !el.contains(document.activeElement)) { el._left -= 250; if (el._left <= 0) drop(el); }
    }
    function toast(key, { title, sub, body, onClick }) {
      const b = host();
      let el = key ? b.querySelector(`[data-toast="${key}"]`) : null;
      if (el && el.classList.contains("out")) el = null;
      if (!el) {
        el = document.createElement("div"); el.className = "tp-toast"; if (key) el.dataset.toast = key;
        el.innerHTML = `<button class="tp-toast-main" type="button"><img src="../assets/logo-new.jpg" alt=""><span class="tp-toast-txt"><span class="tp-toast-h"><b></b><time>اکنون</time></span>
          <span class="tp-toast-s"></span><span class="tp-toast-b"></span></span></button><button class="tp-toast-x" type="button" aria-label="بستن اعلان" title="بستن">×</button>`;
        el.querySelector(".tp-toast-x").onclick = () => drop(el);
        b.prepend(el);
        [...b.children].filter((x) => !x.classList.contains("out")).slice(MAX).forEach(drop);
      } else { b.prepend(el); el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump"); }
      el.querySelector(".tp-toast-h b").textContent = title;
      const s = el.querySelector(".tp-toast-s"); s.textContent = sub || ""; s.hidden = !sub;
      el.querySelector(".tp-toast-b").textContent = body;
      el.querySelector(".tp-toast-main").onclick = () => { drop(el); onClick(); };
      el._left = LIFE;
      if (!ticker) ticker = setInterval(tick, 250);
    }
    function setTitle(unread) {
      if (!baseTitle) baseTitle = document.title.replace(/^\(\S+\)\s/, "");
      document.title = unread && document.hidden ? `(${faD(unread)}) ${baseTitle}` : baseTitle;
    }
    function handle(r) {
      const open = opt.open || openDefault;
      if (!since) {
        since = r.last || 0;
        const key = `${since}:${r.unread}`;
        if (opt.summary !== false && r.unread > 0 && ss.get("tp.inbox.sum") !== key) {
          ss.set("tp.inbox.sum", key);
          toast("sum", { title: "مکاتبات", sub: "", body: `${faD(r.unread)} پیامِ خوانده‌نشده از تأمین‌کنندگان`, onClick: () => open(null) });
        }
      } else {
        since = Math.max(since, r.last || 0);
        const cur = opt.current ? opt.current() : null;
        const fresh = (r.msgs || []).filter((m) => !seen.has(m.id) && m.thread_id !== cur);
        fresh.forEach((m) => seen.add(m.id));
        const by = new Map();
        for (const m of fresh) { if (!by.has(m.thread_id)) by.set(m.thread_id, []); by.get(m.thread_id).push(m); }
        for (const [th, list] of by) {
          const m = list[list.length - 1];
          const key = `t${th}`, prev = box && box.querySelector(`[data-toast="${key}"]:not(.out)`);
          const n = list.length + (prev ? +prev.dataset.n || 1 : 0);
          toast(key, { title: m.supplier, sub: `درخواست ${m.request_id || ""}${n > 1 ? ` · ${faD(n)} پیامِ تازه` : ""}`, body: firstLine(m.body), onClick: () => open(m) });
          box.querySelector(`[data-toast="${key}"]`).dataset.n = n;
        }
        if (fresh.length && opt.onNew) opt.onNew(fresh);
      }
      asksIn(r, open);
      setTitle(r.unread);
      if (r.ai) {
        const sig = `${r.ai.mode}:${r.ai.rev}`;
        if (aiSig && sig !== aiSig && opt.onAi) { try { opt.onAi(r.ai); } catch (_) { /* تازه‌سازیِ فرعی */ } }
        aiSig = sig;
      }
    }
    /* سؤالِ کارشناس هوشمند که جوابش در پروندهٔ درخواست نیست: گفت‌وگو تا پاسخِ کارشناس برایش باز است. اولِ کار یک اعلانِ خلاصه
       (یک بار در هر تب)، بعد هر سؤالِ تازه یک اعلان؛ کلیک همان گفت‌وگو را باز می‌کند. */
    function asksIn(r, open) {
      const list = r.ask_list || [], keyOf = (k) => `${k.thread_id}:${k.at}`;
      const fresh = list.filter((k) => !askSeen.has(keyOf(k)));
      list.forEach((k) => askSeen.add(keyOf(k)));
      const head = "🚨 پرسش از کارشناس", sub = (k) => `درخواست ${k.request_id || ""} · ${k.supplier || ""}`;
      if (!askInit) {
        askInit = true;
        const key = list.map(keyOf).join(",");
        if (opt.summary !== false && list.length && ss.get("tp.inbox.ask") !== key) {
          ss.set("tp.inbox.ask", key);
          toast("ask", list.length === 1 ? { title: head, sub: sub(list[0]), body: list[0].q || "", onClick: () => open(list[0]) }
            : { title: head, sub: "", body: `کارشناس هوشمند ${faD(list.length)} سؤال از شما دارد — پاسخ را در همان گفت‌وگو بنویسید`, onClick: () => open(null) });
        }
      } else {
        const cur = opt.current ? opt.current() : null;
        for (const k of fresh) if (k.thread_id !== cur) toast(`a${k.thread_id}`, { title: head, sub: sub(k), body: k.q || "", onClick: () => open(k) });
      }
      if (opt.onAsks) opt.onAsks(r.asks || list.length, list);
    }
    function schedule(ms) { clearTimeout(timer); timer = setTimeout(poll, ms); }
    async function poll() {
      if (!on) return;
      if (!busy && (!opt.active || opt.active())) {
        busy = true;
        try { handle(await (opt.api || TP.api)(`/sp/x/inbox${since ? `?since=${since}` : ""}`)); } catch (_) { /* بی‌صدا: اعلان فرعی است */ }
        busy = false;
      }
      schedule(document.hidden ? 30000 : 10000);
    }
    /* تست‌ها shared.js را بی مرورگر (vm) بار می‌کنند */
    if (inBrowser) document.addEventListener("visibilitychange", () => { if (!on) return; if (!document.hidden) { setTitle(0); schedule(300); } });
    return {
      start(o) { opt = o || {}; if (on) return; on = true; schedule(1200); },
      stop() { on = false; clearTimeout(timer); },
    };
  })();

  /* ---------- قالب فیلدهای خط استعلام (همان قاعدهٔ worker/quote-rules.js) ----------
     قیمت و مقدار عدد (اعشار مجاز)، اعتبار عدد روز، زمان تحویل تاریخ شمسی یا عدد روز.
     خطا برمی‌گرداند یا null. */
  const dig = (s) => String(s == null ? "" : s).replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)).replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
  /* کد ورود با صفحه‌کلید فارسی ارقام فارسی دارد؛ هدر HTTP فقط نویسهٔ لاتین می‌پذیرد و کدها در جدول لاتین‌اند */
  TP.digits = dig;
  const numTxt = (s) => dig(s).replace(/[,٬]/g, "").replace(/٫/g, ".").trim();
  TP.quoteFieldError = function (f, v) {
    const x = String(v == null ? "" : v).trim(); if (!x) return null;
    if (f === "discount" && !/^\d+$/.test(numTxt(x))) return "تخفیف باید عدد صحیح نامنفی به ریال باشد.";
    if (f === "price" && !/^\d+(\.\d+)?$/.test(numTxt(x))) return "قیمت واحد باید عدد باشد (اعشار مجاز است).";
    if (f === "qty" && !/^\d+(\.\d+)?$/.test(numTxt(x))) return "مقدار باید عدد باشد.";
    if (f === "valid_days" && !/^\d+$/.test(numTxt(x))) return "اعتبار پیش‌فاکتور باید عدد (روز) باشد.";
    if (f === "dtime") {
      const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(dig(x));
      const date = m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31;
      const dur = /^(\d+)\s*(روز کاری|روز|هفته|ماه)?$/.test(numTxt(x).replace(/\s+/g, " "));
      if (!date && !dur) return "زمان تحویل باید تاریخ شمسی (۱۴۰۵/۰۷/۱۰) یا عدد روز (مثلاً ۱۰ یا ۱۰ روز کاری) باشد.";
    }
    return null;
  };

  /* ---------- کوچک‌های UI ---------- */
  /* جای اسکرولِ جدول‌ها را پیش از بازرندر نگه می‌دارد و تابعِ برگرداندنش را می‌دهد.
     بدون این، هر ذخیرهٔ یک فیلد در تب استعلامات (که کل صفحه را از نو می‌سازد)
     نوار افقی جدول را به اول می‌پراند — همان چیزی که کاربر می‌دید. */
  TP.snapScroll = function () {
    const wraps = [...document.querySelectorAll("[data-keep-scroll]")].map((w) => [w.scrollTop, w.scrollLeft]);
    return () => document.querySelectorAll("[data-keep-scroll]").forEach((w, i) => { if (wraps[i]) { w.scrollTop = wraps[i][0]; w.scrollLeft = wraps[i][1]; } });
  };
  /* بازرندر با حفظ فوکوس و مکان‌نما روی همان فیلد */
  TP.keepFocus = function (el, attr, render) {
    const key = el.dataset[attr], pos = el.selectionStart;
    const restore = TP.snapScroll();
    render();
    const n = document.querySelector(`[data-${attr}="${CSS.escape(key)}"]`);
    restore();
    if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) { /* غیرمتنی */ } }
  };
  /* سرآیند چسبان چندطبقه: top هر ردیف = مجموع ارتفاع ردیف‌های بالاتر */
  TP.stickHeader = function (table) {
    if (!table || !table.tHead) return; let top = 0;
    [...table.tHead.rows].forEach((tr) => { [...tr.cells].forEach((c) => c.style.top = top + "px"); top += tr.getBoundingClientRect().height; });
  };
})();
