import { HttpError } from "./http.js";
import { jStr } from "./time.js";
import { proformaHtml, renderProformaDoc, termRows, PROFORMA_CSS } from "./pfdoc.js";

// Keep shared conditions in the footer and show differences next to the relevant item.
function sheet(env, request, supplier, rows, date) {
  const terms = {};
  for (const k of ["valid_days", "dtime", "pay", "invoice", "vat", "ship", "deal", "place", "place_other"]) {
    if (rows.every(q => q[k] === rows[0][k])) terms[k] = rows[0][k];
  }
  if (terms.place === "سایر" && !terms.place_other) delete terms.place;
  const common = new Map(termRows(terms));
  const lines = rows.map(q => {
    const layers = [
      { k:"برند",v:q.brand }, { k:"توضیحات",v:q.offer_note }, { k:"اعتبار (ماه)",v:q.credit_months }, { k: "مدل", v: q.model_no }, { k: "مشخصات فنی", v: q.spec },
      { k: "کد تأمین‌کننده", v: q.supplier_code },
      ...termRows(q).filter(([k, v]) => common.get(k) !== v).map(([k, v]) => ({ k, v })),
    ];
    if (q.discount && !q.unavailable) layers.push({ k: "تخفیف ردیف (ریال)", v: q.discount.toLocaleString("en-US") });
    let prices;
    try { if (q.prices_json && !q.unavailable) prices = JSON.parse(q.prices_json); } catch { /* same as qPrices */ }
    const note = q.unavailable ? "تأمین نمی‌کند" : !(q.qty > 0 && q.price > 0) ? "مقدار یا قیمت ناقص است"
      : q.discount > Math.round(q.qty * q.price) ? "تخفیف بیش از مبلغ ردیف"
      : !["دارد", "ندارد"].includes(q.vat) ? "وضعیت ارزش افزوده مشخص نیست" : "";
    return { no: q.id, title: q.item_title, qty: q.qty, unit: q.unit, price: q.unavailable ? null : q.price,
      unavailable: q.unavailable, discount: q.unavailable ? 0 : q.discount, vat: q.vat, prices, note, layers };
  });
  return { fromQuotes: true, company: env.COMPANY || "تونل سد آریانا", supplier, request, date, lines, terms };
}

export async function quotePreview(env, assignment, selection) {
  if (!Array.isArray(selection) || !selection.length ||
      !selection.every(q => Number.isSafeInteger(q?.id) && q.id > 0 && Number.isSafeInteger(q.updated_at)))
    throw new HttpError("ردیف‌های استعلام را انتخاب کنید.", 400);
  const versions = new Map(selection.map(q => [q.id, q.updated_at]));
  if (versions.size !== selection.length) throw new HttpError("ردیف تکراری است.", 400);
  const { results: rows } = await env.DB.prepare(`SELECT q.*, i.title AS item_title FROM quotes q
    JOIN items i ON i.id=q.item_id AND i.assignment_id=q.assignment_id
    WHERE q.assignment_id=? AND q.id IN (SELECT value FROM json_each(?)) ORDER BY q.id`)
    .bind(assignment.id, JSON.stringify([...versions.keys()])).all();
  if (rows.length !== selection.length || rows.some(q => versions.get(q.id) !== q.updated_at))
    throw new HttpError("استعلام تغییر کرده است. جدول را به‌روز کنید و دوباره پیش‌نمایش بگیرید.", 409);
  const groups = new Map();
  for (const q of rows) {
    if (!groups.has(q.supplier_name)) groups.set(q.supplier_name, []);
    groups.get(q.supplier_name).push(q);
  }
  const request = { id: assignment.request_id }, date = jStr(Date.now());
  const sheets = [...groups].map(([supplier, lines]) => sheet(env, request, supplier, lines, date));
  // Generate both outputs from one snapshot even if someone edits the quote while the dialog is open.
  const doc = await renderProformaDoc(sheets);
  const bytes = new Uint8Array(await doc.arrayBuffer());
  let data = "";
  for (let i = 0; i < bytes.length; i += 16384) data += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return { name: `پیش‌فاکتور استعلام — ${request.id}`, html: sheets.map(s => proformaHtml(s)).join(""),
    css: PROFORMA_CSS + ".pfdoc+.pfdoc{break-before:page;page-break-before:always}", docx: btoa(data) };
}
