import test from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { sqliteD1 } from "./run.mjs";
import { ensureSchema, route } from "../../../worker/api.js";
import { unzip } from "../../../worker/docx.js";

const db = await sqliteD1(), env = { DB: db };
await ensureSchema(env);
db.raw.exec(`
  DELETE FROM experts;
  INSERT INTO experts (id,name,code,active,created_at) VALUES (1,'خرید','9012',1,1),(2,'دوم','9013',1,1);
  INSERT INTO requests(id,date,party) VALUES ('5800100','1405/01/01','آزمایش');
  INSERT INTO assignments(id,request_id,expert_id,days,dispatched_at,created_at) VALUES (1,'5800100',1,10,1,1),(2,'5800100',2,10,1,1);
  INSERT INTO items(id,request_id,assignment_id,item_key,line_no,title,qty,unit,state)
    VALUES(1,'5800100',1,'i1',1,'میلگرد',2,'کیلو','open'),(2,'5800100',1,'i2',2,'ورق',1,'تن','open'),
    (3,'5800100',2,'i3',3,'قلم محرمانه',1,'تن','open');
  INSERT INTO quotes (id,assignment_id,item_id,supplier_name,spec,unit,qty,price,discount,dtime,pay,invoice,vat,created_at,updated_at)
    VALUES (1,1,1,'فروشگاه اول','فولاد <قطر>','کیلو',2,510,15,'5','نقدی','رسمی','دارد',1,10),
      (2,1,2,'فروشگاه اول','ضخیم','تن',1,1005,NULL,'8','نقدی','رسمی','دارد',1,10),
      (3,1,1,'فروشگاه دوم','جدید','کیلو',1,2100,NULL,'9','چک','رسمی','ندارد',1,10),
      (4,1,1,'فروشگاه اول','حذف شده از انتخاب','کیلو',1,111,NULL,'1','چک','رسمی','ندارد',1,10),
      (5,2,3,'دیگر','خصوصی','تن',1,888,NULL,'1','چک','رسمی','ندارد',1,10),
      (6,1,2,'ناقص','ناقص','تن',1,NULL,NULL,'1','چک','رسمی',NULL,1,10);
`);
const preview = (ids, code = "9012", version = 10) => route(new Request("https://local.test/tamin-poshtibani/api/quotes/preview", {
  method: "POST", headers: { "X-Expert-Code": code, "Content-Type": "application/json" },
  body: JSON.stringify({ assignment_id: 1, selection: ids.map(id => ({ id, updated_at: version })) }),
}), env, { waitUntil: p => p.catch(() => {}) });

test("quote preview respects the assignment, selected version and distinct row IDs", async () => {
  assert.equal((await preview([1], "9013")).status, 403);
  assert.equal((await preview([1, 5])).status, 409);
  assert.equal((await preview([1], "9012", 9)).status, 409);
  assert.equal((await preview([1, 1])).status, 400);
  assert.equal((await preview([])).status, 400);
});
test("HTML and Word only show chosen quotes, with separate suppliers and row VAT rounding", async () => {
  const res = await preview([3, 2, 1]);
  assert.equal(res.status, 200);
  const { html, docx } = await res.json();
  assert.equal(html.match(/class="pfdoc"/g).length, 2);
  assert.match(html, /فولاد &lt;قطر&gt;/);
  assert.match(html, /۵ روز پس از سفارش/);
  assert.match(html, /۸ روز پس از سفارش/);
  assert.match(html, /تخفیف ردیف/);
  assert.match(html, /۲,۲۱۲/); // 1005 + 101, twice
  assert.match(html, /۲,۱۰۰/);
  const entry = (await unzip(Buffer.from(docx, "base64"))).find(e => e.name === "word/document.xml");
  const xml = inflateRawSync(entry.raw).toString();
  assert.equal(xml.match(/w:type="page"/g).length, 1);
  for (const content of [html, xml]) {
    assert.match(content, /میلگرد/);
    assert.match(content, /ورق/);
    assert.doesNotMatch(content, /حذف شده از انتخاب|محرمانه|فروشنده خودش/);
  }
  assert.equal(db.raw.prepare("SELECT SUM(final) AS n FROM quotes").get().n, 0);
});
test("single and incomplete quotes never include unselected items or a misleading grand total", async () => {
  const { html } = await (await preview([1])).json();
  assert.doesNotMatch(html, /ورق|فروشگاه دوم/);
  assert.match(html, /۱,۱۰۶/);
  const draft = await (await preview([6])).json();
  assert.match(draft.html, /جمع کل محاسبه نشد/);
});
