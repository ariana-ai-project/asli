/**
 * جدول مقایسه استعلام بها (فرم TSA-PS-FO-02) — عیناً مثل فایل نمونهٔ مدیر
 *
 * چیدمان از روی برگهٔ نخست «Commission Table.xlsx» برداشته شده: همان ستون‌ها و ردیف‌ها، همان
 * عرض و ارتفاع، قلم B Nazanin (۷۲ و ۴۸)، کادرهای نازک و ضخیمِ هر خانه، سلول‌های
 * ادغام‌شده، بلوک‌های خاکستری/سفیدِ یک‌درمیانِ تأمین‌کنندگان، لوگو، و چاپ A4 افقی
 * در یک صفحه. برگه چپ‌به‌راست است: ردیف و شرح اقلام سمت راست، و تأمین‌کنندهٔ اول
 * نزدیک‌ترین بلوک به اقلام.
 *
 * یک مدل (Sheet) هر دو خروجی را می‌سازد: فایل xlsx برای دانلود و تلگرام، و HTML
 * برای پیش‌نمایش و چاپ پنل — پس آنچه دیده و چاپ می‌شود همان فایل است.
 *
 * فرم هشت بلوک تأمین‌کننده و ده ردیف قلم دارد؛ اگر بیشتر لازم شد، بلوک و ردیف
 * با همان قالب اضافه می‌شود و چاپ همچنان در یک صفحه جا می‌گیرد (fitToPage).
 * کد ثابت فرم از شمارهٔ ترتیبی جدولِ صادرشده جداست.
 */
import { Sheet, buildXlsx, sheetHtml, cellRef } from "./xlsx.js";
import { COMMISSION_LOGO_PNG, COMMISSION_LOGO_URL } from "./logo.js";
import { VAT_RATE } from "./quote-rules.js";

/* کد فرم: TSA-PS-FO-n — n شمارهٔ ترتیبی جدول‌های کمیسیونِ ساخته‌شده (bundle.js:markCommission) */
const formCode = (d) => `TSA-PS-FO-${d.commission_no || (d.assignment && d.assignment.commission_no) || "—"}`;

/* همهٔ اندازه‌ها نصفِ فایل نمونه‌اند (قلم ۳۶ و ۲۴ به‌جای ۷۲ و ۴۸، عرض و ارتفاع هم نصف):
   تناسب و ظاهرِ چاپ دقیقاً همان است، ولی «جا دادن در یک صفحه» به بزرگ‌نمایی ~۲۰٪ می‌رسد.
   فایل نمونه با ۷۲ پوینت درست روی کمینهٔ ۱۰٪ اکسل چاپ می‌شد و هر ستونِ پهن‌تر یا
   بلوک اضافه، چاپ را چندصفحه‌ای می‌کرد. */
const SCALE = 0.5;
const FONT = "B Nazanin";
const GRAY = "F2F2F2";        /* همان تهِ رنگِ «سفید، ۵٪ تیره‌تر» فایل نمونه */
const t = "thin", M = "medium";
const F72 = { name: FONT, size: 72 * SCALE, bold: true };
const F72n = { name: FONT, size: 72 * SCALE };
const F48 = { name: FONT, size: 52 * SCALE };
const F48b = { name: FONT, size: 52 * SCALE, bold: true };
const NUM = 3;                /* #,##0 */
const box = (left, right, top, bottom) => ({ left, right, top, bottom });

/* عرض ستون‌های فایل نمونه (A..AC) و ارتفاع ردیف‌هایش */
const TW = [0, 44.57, 49, 54, 44.57, 49, 53.43, 44.57, 49, 53.43, 44.57, 49, 53.43,
  44.57, 49, 53.43, 44.57, 49, 53.43, 44.57, 49, 56.71, 44.57, 57.86, 61.71, 33.14, 25.71, 35.71, 82.71, 26.43];
const HEAD_H = [0, 173.45, 100.15, 173.45, 120, 226.9, 147].map(h => h * SCALE);
const ROW_H = 173.45 * SCALE, FIRST_ITEM_H = 212.25 * SCALE;
const W = (w) => +(w * SCALE).toFixed(4);

/**
 * استعلام‌های جدول به تفکیک تأمین‌کننده، و فقط قلم‌هایی که دست‌کم یکی‌شان قیمت داده (CM-05). درخواستِ هوشمند: خط‌های «ثبت موقت + تأیید
 * نهایی». درخواستِ دستی (manual، آبان ۱۴۰۵): «ثبت موقت»ها — قلمی که کارشناس برایش «تأیید نهایی» زده فقط با همان تیک‌خورده‌ها.
 */
export function commissionData({ items, quotes, offpf, manual }) {
  const groups = [], modelItems = [], seen = new Set(), byItem = new Map((items || []).map((it) => [it.id, it]));
  /* «فراخوانِ پیش‌فاکتورِ رسمی»: offpf — نامِ تأمین‌کنندگانی که هنگامِ ورود به کمیسیون پیش‌فاکتورِ رسمیِ معتبر دارند */
  const ok = new Set(offpf || []);
  const rowKey = (q) => q.model_id ? `${q.item_id}:${q.model_id}` : q.item_id;
  const picked = new Set((quotes || []).filter((x) => !x.unavailable && x.final && x.saved).map(rowKey));
  const inTable = (x) => !x.unavailable && x.saved && (x.final || (manual && !picked.has(rowKey(x))));
  for (const q of (quotes || []).filter(inTable)) {
    let g = groups.find((x) => x.name === q.supplier_name);
    if (!g) { g = { name: q.supplier_name, rows: {}, pay: q.pay, valid: q.valid_days, dtime: q.dtime, deal: q.deal, invoice: q.invoice, vat: q.vat, offpf: ok.has(q.supplier_name) }; groups.push(g); }
    const key = rowKey(q);
    g.rows[key] = q;
    if (!seen.has(key)) {
      const base = byItem.get(q.item_id);
      if (!base) continue;
      seen.add(key);
      modelItems.push({ ...base, id: key, title: q.model_no ? `${base.title} — مدل ${q.model_no}` : base.title, spec: q.spec || base.spec, qty: q.qty ?? base.qty, unit: q.unit || base.unit, model_id: q.model_id || 0, model_no: q.model_no || 0 });
    }
  }
  modelItems.sort((a, b) => (a.line_no || 0) - (b.line_no || 0) || (a.model_no || 0) - (b.model_no || 0));
  for (const g of groups) {
    const statuses = new Set(Object.values(g.rows).map((q) => q.vat));
    g.vat = statuses.size > 1 ? "مختلط" : statuses.values().next().value;
    g.payTxt = payWithCredit(g);
  }
  return { groups, items: modelItems };
}

/* «قیمتِ نقدی و اعتباری» (quotes.prices_json): ردیفِ «شرایط تسویه» درصدِ افزایشِ اعتباری را هم می‌گوید — «نقدی؛ اعتباری ۱ ماهه +۳٪، ۲ ماهه +۶٪» */
const faNum = (n) => String(n).replace(/\d/g, (x) => "۰۱۲۳۴۵۶۷۸۹"[+x]);
function payWithCredit(g) {
  const ps = Object.values(g.rows).map((q) => { try { return q.prices_json ? JSON.parse(q.prices_json) : null; } catch { return null; } }).filter((p) => p && typeof p === "object");
  if (!ps.length) return g.pay || "";
  const part = [1, 2].map((m) => {
    const rs = ps.map((p) => (Number(p[`c${m}`]) > 0 && Number.isFinite(Number(p[`r${m}`])) && p[`r${m}`] !== null ? Math.round(Number(p[`r${m}`]) * 10) / 10 : null)).filter((x) => x != null);
    if (!rs.length) return null;
    const lo = Math.min(...rs), hi = Math.max(...rs);
    return `${faNum(m)} ماهه ${lo === hi ? `+${faNum(lo)}٪` : `+${faNum(lo)} تا +${faNum(hi)}٪`}`;
  }).filter(Boolean);
  const cash = ps.some((p) => Number(p.cash) > 0);
  return [cash ? "نقدی" : g.pay || "", part.length ? `اعتباری ${part.join("، ")}` : ""].filter(Boolean).join("؛ ");
}
const OFFPF_FILL = "E2F0D9";  /* سبزِ روشن: پیش‌فاکتورِ رسمیِ معتبر هنگامِ ورود به کمیسیون */

const money = (n) => Math.round(Number(n) || 0);
/* «ـهٔ» و «ۀ» در B Nazanin دایرهٔ نقطه‌چین جدا می‌شوند (همان مشکلِ docx.js:persianize) — «ه‌ی» همه‌جا درست است */
const fa = (s) => (s == null ? s : String(s).replace(/هٔ/g, "ه‌ی").replace(/ۀ/g, "ه‌ی").replace(/ٔ/g, ""));
const chk = (on) => (on ? "☑" : "□");

/** مدل برگه از دادهٔ ارجاع (bundleData) */
export function commissionSheet(d) {
  const { groups, items } = commissionData(d);
  const request = d.request || {};
  const vatRate = typeof d.vatRate === "number" ? d.vatRate : VAT_RATE;
  const nB = Math.max(1, groups.length);
  const nI = Math.max(1, items.length);
  const X = 3 * nB;                                   /* آخرین ستونِ بلوک‌ها */
  const cU = X + 1, cQ = X + 2, cD1 = X + 3, cD2 = X + 4, cR = X + 5;
  const r0 = 7, rN = 6 + nI, rS = rN + 1;               /* ردیف اقلام، و ردیف «جمع کل» */
  const sh = new Sheet("مقایسه استعلام بها");
  sh.zoom = nB<=3 ? 70 : 50;
  // All header and signature ranges use the actual number of populated blocks.
  const half=Math.floor((X+3)/2),third=Math.floor((X+3)/3),quarter=Math.floor((X+3)/4);
  const a=Math.round(cR*.2), b=nB===1?4:Math.round(cR*.43), c=Math.round(cR*.73);

  /* ---- ستون‌ها: بلوکِ k (صفر = نزدیک‌ترین به اقلام) همان عرضِ بلوکِ هم‌جای فایل نمونه ---- */
  const blockCols = (k) => [X - 3 * k - 2, X - 3 * k - 1, X - 3 * k];
  const fillOf = (k) => (k % 2 === 0 ? GRAY : null);
  const blockW = (k) => (k < 8 ? [TW[22 - 3 * k], TW[23 - 3 * k], TW[24 - 3 * k]] : [TW[22], TW[23], TW[24]]);
  for (let k = 0; k < nB; k++) blockCols(k).forEach((c, i) => sh.width(c, i===0 ? (nB===1?138:nB===2?98:nB===3?76:58) : Math.max(nB===1?65:nB===2?43:32,W(blockW(k)[i]))));
  [cU, cQ, cD1, cD2, cR].forEach((c, i) => sh.width(c, Math.max((nB===1 ? [45,32,55,80,24] : [32,23,26,54,18])[i],W(TW[25+i]))));
  /* عددهای بزرگ ریالی نباید «####» شوند: اگر لازم شد ستون مبلغ پهن‌تر می‌شود (رقمِ ۷۲ پوینت ≈ ۷٫۶ واحد عرض) */
  const widen = (c, n) => { const need = W(String(money(n).toLocaleString("en-US")).length * 5 + 6); if (need > (sh.widths.get(c) || 0)) sh.width(c, need); };

  for (let r = 1; r <= 6; r++) sh.height(r, HEAD_H[r]);
  for (let r = r0; r <= rN; r++) sh.height(r, r === r0 ? FIRST_ITEM_H : ROW_H);
  for (let r = rS; r < rS + 9; r++) sh.height(r, 157.9 * SCALE);
  [110,90,90,90,90,90,110].forEach((h, i) => sh.height(rS + 9 + i, h * SCALE));

  /* ---- سربرگ ---- */
  if(nB<=3){sh.height(1,112);sh.height(2,88);sh.height(3,105);}
  const fourthStart=Math.min(X+2,3*quarter+1);
  const H = (h, v, wrap = true) => ({ font: nB<=3 ? F48b : F72, h, v: v || "center", wrap });
  sh.merge(1, 1, 1, half, `کد: TSA-PS-FO-02   شماره بازنگری:   تاریخ تنظیم سند :1405/10/01`, { ...H("center"), border: box(M, t, M, M) });
  sh.merge(1, half+1, 1, X + 3, "مقایسه استعلام بها", { ...H("center"), border: box(M, t, M, M) });
  sh.merge(1, cD2, 3, cR, null, { ...H("center"), border: box(M, M, M, M) });
  sh.image({ png: COMMISSION_LOGO_PNG, src: COMMISSION_LOGO_URL, cell: { r: 1, c: cD2 },
    from: { col: cD2 - 1, colOff: Math.round(551180 * SCALE), row: 0, rowOff: Math.round(127000 * SCALE) }, to: { col: cR - 1, colOff: Math.round(39255 * SCALE), row: 1, rowOff: Math.round(589346 * SCALE) } });

  const deal = v => groups.some(g => Object.values(g.rows).some(q => q.deal === v));
  const dealType = request.head_deal_type || "خرید", reqType = request.head_req_type || "عادی";
  sh.merge(2, 1, 2, third, `محل معامله :${chk(deal("کارگاه"))} کارگاه :   ${chk(deal("دفتر مرکزی"))} دفتر مرکزی`, { ...H("center"), border: box(M, t, M, M) });
  sh.merge(2, third+1, 2, 2*third, `نوع معامله:   ${chk(dealType === "خرید")} خرید   ${chk(dealType === "فروش")} فروش`, { ...H("center"), border: box(M, t, M, M) });
  sh.merge(2, 2*third+1, 2, X + 3, `نوع درخواست:    ${chk(reqType === "فوری")} فوری   ${chk(reqType !== "فوری")} عادی`, { ...H("center"), border: box(M, M, M, M) });

  const need = items.map((i) => i.need_date).filter(Boolean).sort()[0] || "";
  sh.merge(3, 1, 3, quarter, `تاریخ نیاز: ${need}`, { ...H("right"), border: box(M, t, M, null) });
  sh.merge(3, quarter+1, 3, 2*quarter, `تاریخ درخواست خرید:  ${request.date || ""}`, { ...H("right"), border: box(null, null, null, null) });
  sh.merge(3, 2*quarter+1, 3, fourthStart-1, `شماره درخواست : ${request.id || ""}`, { ...H("right"), border: box(M, t, null, M) });
  sh.merge(3, fourthStart, 3, X + 3, `محل پروژه: ${fa(request.head_site == null ? (request.party || "") : request.head_site)}`, { ...H("right", "center", true), border: box(M, M, M, M) });

  sh.merge(4, 1, 4, X, "فروشنده / ارائه دهنده خدمات , خریدار / دریافت کننده خدمات", { ...H("center"), border: box(M, M, M, M) });
  sh.merge(4, cU, 4, cR, `شماره جدول: ${formCode(d)}`, { ...H("center"), border: box(M, M, M, null) });

  /* ---- سرستون‌ها ---- */
  sh.merge(5, cU, 6, cU, "واحد", { font: F72n, wrap: true, border: box(M, t, M, t) });
  sh.merge(5, cQ, 6, cQ, "تعداد ", { font: F72n, wrap: true, border: box(t, t, M, t) });
  sh.merge(5, cD1, 6, cD2, "شرح اقلام", { font: F72n, wrap: true, border: box(t, t, M, t) });
  sh.merge(5, cR, 6, cR, "ردیف", { font: F72n, wrap: true, border: box(t, M, M, t) });
  for (let k = 0; k < nB; k++) {
    const [c1, c2, c3] = blockCols(k), fill = fillOf(k), g = groups[k];
    sh.merge(5, c1, 5, c3, g ? fa(g.offpf ? `${g.name} ✓` : g.name) : null, { font: F72, fill: g && g.offpf ? OFFPF_FILL : fill, wrap: true, border: box(M, t, M, t) });
    sh.put(6, c1, "جنس", { font: F48, fill, wrap: true, border: box(M, t, t, t) });
    sh.put(6, c2, "مبلغ کل (ريال)", { font: F48, fill, wrap: true, border: box(t, t, t, t) });
    sh.put(6, c3, "مبلغ واحد (ريال)", { font: F48, fill, wrap: true, border: box(t, k === 0 ? null : M, t, t) });
  }

  /* ---- اقلام ---- */
  const sums = groups.map(() => 0);
  const taxable = groups.map(() => 0);
  const discounts = groups.map(() => 0);
  const taxableDiscount = groups.map(() => 0);
  for (let n = 0; n < nI; n++) {
    const r = r0 + n, it = items[n];
    if(it?.title)sh.height(r,Math.max(sh.heights.get(r),Math.min(405,34*Math.ceil(it.title.length/32)+8)));
    sh.put(r, cU, it ? fa(it.unit || "") : null, { font: F48b, wrap: true, border: box(M, t, t, t) });
    sh.put(r, cQ, it && it.qty != null ? Number(it.qty) : null, { font: F48b, wrap: true, numFmt: NUM, border: box(t, t, t, t) });
    sh.merge(r, cD1, r, cD2, it ? fa(it.title) : null, { font: F48b, wrap: true, border: box(t, t, t, t) });
    sh.put(r, cR, n + 1, { font: F72n, wrap: true, border: box(t, M, t, t) });
    for (let k = 0; k < nB; k++) {
      const [c1, c2, c3] = blockCols(k), fill = fillOf(k), g = groups[k];
      const q = g && it ? g.rows[it.id] : null;
      const quantity = Number(q?.qty ?? it?.qty);
      const total = q ? money(Number(q.price) * quantity) : null;
      if (q) { sums[k] += total; widen(c2, total); widen(c3, q.price); }
      if (q) discounts[k] += q.discount || 0;
      if (q?.vat === "دارد") {
        taxable[k] += total;
        taxableDiscount[k] += q.discount || 0;
      }
      const status = q && g.vat === "مختلط" ? `ارزش افزوده ${q.vat || "نامشخص"}\n` : "";
      const different = q && quantity !== Number(it.qty);
      const spec = [q?.brand&&"برند: "+q.brand, q?.discount ? `تخفیف ${q.discount.toLocaleString("en-US")} ریال` : "", different ? `${quantity} ${q.unit || it.unit || ""}` : "", q?.spec,q?.offer_note].filter(Boolean).join(" · ");
      if(q){
        const chars=Math.max(16,Math.floor(sh.widths.get(c1)*.43));
        const count=(status+spec).split("\n").reduce((n,s)=>n+Math.max(1,Math.ceil(s.length/chars)),0);
        sh.height(r,Math.max(sh.heights.get(r),Math.min(405,count*34+8)));
      }
      sh.put(r, c1, q ? status + fa(spec) : null, { font: F48b, fill, wrap: true, border: box(M, t, t, t) });
      const qtyRef = different && Number.isFinite(quantity) ? quantity : cellRef(r, cQ);
      sh.put(r, c2, total, { font: F48b, fill, wrap: true, numFmt: NUM, border: box(t, t, t, t) },
        q ? `ROUND(${cellRef(r, c3)}*${qtyRef},0)` : undefined);
      sh.put(r, c3, q ? Number(q.price) : null, { font: F48b, fill, wrap: true, numFmt: NUM, border: box(t, k === 0 ? null : M, t, t) });
    }
  }

  /* ---- جمع‌ها و شرایط ---- */
  const LABELS = ["جمع کل بدون ارزش افزوده(ریال):", "تخفیف:", "ارزش افزوده:", "جمع کل با ارزش افزوده(ریال):",
    "مدت اعتبار پیش فاکتور:", "شرایط تسویه :", "زمان تحویل:", "محل تحویل:", "تاییدیه فنی:"];
  // When terms differ, print the item numbers instead of silently using the first quote.
  function terms(g, value) {
    const byValue = new Map();
    items.forEach((it, i) => {
      const q = g.rows[it.id];
      if (!q) return;
      const v = String(value(q) ?? "").trim();
      if (!byValue.has(v)) byValue.set(v, []);
      byValue.get(v).push(i + 1);
    });
    if (byValue.size <= 1) return [...byValue.keys()][0] || "";
    return [...byValue].map(([v, ids]) => `ردیف ${ids.join("، ")}: ${v || "—"}`).join("\n");
  }
  LABELS.forEach((lab, i) => {
    const r = rS + i;
    sh.merge(r, cU, r, cR, lab, { font: F72, wrap: true, border: box(M, t, t, i === 8 ? M : t) });
    for (let k = 0; k < nB; k++) {
      const [c1, c2, c3] = blockCols(k), fill = fillOf(k), g = groups[k];
      const st = { font: F72, fill, wrap: i >= 4, numFmt: i <= 3 ? NUM : 0, border: box(M, k === 0 ? null : M, M, t) };
      const sum = cellRef(rS, c1), discount = cellRef(rS + 1, c1), tax = cellRef(rS + 2, c1);
      const put = (v, f) => sh.merge(r, c1, r, c3, v, st, f);
      if (!g || i === 8) { put(null); continue; }
      if (i === 1) { put(discounts[k] || null); continue; }
      const vat = Math.round((taxable[k] - taxableDiscount[k]) * vatRate);
      if (i === 0) put(sums[k], `SUM(${cellRef(r0, c2)}:${cellRef(rN, c2)})`);
      else if (i === 2) {
        // Preserve the actual split for mixed VAT. A later change of the Excel
        // discount keeps that split (or uses gross weights if originally blank).
        const taxablePart = discounts[k] ? `${discount}*${taxableDiscount[k]}/${discounts[k]}` : null;
        const taxableSum = `SUMIF(${cellRef(r0, c1)}:${cellRef(rN, c1)},"ارزش افزوده دارد*",${cellRef(r0, c2)}:${cellRef(rN, c2)})`;
        const base = g.vat === "مختلط"
          ? (taxablePart ? `(${taxableSum}-${taxablePart})` : `IF(${sum}=0,0,${taxableSum}*(${sum}-${discount})/${sum})`)
          : g.vat === "دارد" ? `(${sum}-${discount})` : null;
        put(vat, base ? `ROUND(${base}*${vatRate},0)` : undefined);
      } else if (i === 3) put(sums[k] - discounts[k] + vat, `${sum}+${tax}-${discount}`);
      else {
        const txt = fa(i === 4 ? terms(g, q => q.valid_days ? `${q.valid_days} روز` : "")
          : i === 5 ? terms(g, q => q.credit_months&&q.pay==="اعتباری" ? "اعتباری "+faNum(q.credit_months)+" ماهه" : payWithCredit({ rows: [q], pay: q.pay }))
          : i === 6 ? terms(g, q => q.dtime)
          : terms(g, q => q.place === "سایر" ? q.place_other || q.place : q.place));
        if (txt.length > 26 || txt.includes("\n")) {
          st.font = F48b;
          const rows = txt.split("\n").reduce((n, s) => n + Math.max(1, Math.ceil(s.length / 32)), 0);
          sh.height(r, Math.max(sh.heights.get(r), Math.min(405, rows * 34)));
        }
        put(txt);
      }
    }
  });

  const RT = { font: F72, h: "right", v: "top", wrap: true, border: box(M, M, M, M) };
  const legend = groups.some(g => g.offpf) ? `✓ پیش‌فاکتور رسمی معتبر برای حداقل ${faNum(d.offpfHours || 24)} ساعت` : "";
  const notes = fa([String(d.notes ?? "").trim(), legend].filter(Boolean).join("\n"));
  const footer = rS + 9, end = footer + 6;
  if(notes.length>100){
    const height=Math.min(405,Math.max(52,Math.ceil(notes.length/30)*6+20));
    for(let i=footer;i<=end;i++)sh.height(i,height);
  }
  sh.merge(footer, 1, end, a, "نظر کارگاه :", RT);
  sh.merge(footer, a+1, end, b, "امضا واحد کمیسیون:", RT);
  sh.merge(footer, b+1, end, c, "امضا مدیر پشتیبانی :" + (notes ? `\n\nتوضیحات تدارکات و پشتیبانی\n${notes}` : ""), { ...RT, font: notes ? F48b : F72 });
  sh.merge(footer, c+1, end, cR, `امضا کارشناس خرید: ${fa(d.expert || "")}\n\n${d.date || ""}`, RT);
  return sh;
}

/** فایل xlsx جدول کمیسیون (Blob) */
export const commissionXlsx = (d) => buildXlsx(commissionSheet(d));

/** همان جدول به HTML — پیش‌نمایش و چاپ پنل (CSS در xlsx.js:SHEET_CSS) */
export const commissionHtml = (d) => sheetHtml(commissionSheet(d));

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
