import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const window={TP:{}};
runInNewContext(readFileSync(new URL("../../../frontend/tamin-poshtibani/assistant-workflow.js",import.meta.url),"utf8"),{window});
const step=(s,options)=>JSON.parse(JSON.stringify(window.TP.purchaseStep(s,options)));

test("explicit panel navigation takes precedence over a follow-up",()=>{
  for(const [text,page] of [
    ["برو تو تب استعلامات","quotes"],["برو به تب استعلام‌ها","quotes"],
    ["بررسی سوابق رو باز کن","history"],["برو تو مکاتبات","correspond"],
    ["برو به جستجوی هوشمند","smart"],["برگرد به کارتابل","tray"],
  ])assert.deepEqual(step(text,{pending:"reason"}),{kind:"open",page},text);
});

test("layer prompts, units, multiword names and Persian spelling",()=>{
  assert.deepEqual(step("برو تو بررسی سوابق و یه لایه ویژگی اضافه کن"),{kind:"needLayer"});
  assert.deepEqual(step("ضخامت ۲ میلی‌متر",{pending:"layer"}),{kind:"layer",key:"ضخامت",value:"2 میلی متر"});
  assert.deepEqual(step("لایه کشور سازنده ایران را اضافه کن",{names:["کشور سازنده"]}),{kind:"layer",key:"کشور سازنده",value:"ایران"});
  assert.deepEqual(step("یه لایه ویژگی اضافه کن به اسم رنگ و مقدار آبی"),{kind:"layer",key:"رنگ",value:"آبی"});
  assert.deepEqual(step("لایهٔ ویژگی با نام طول و مقدار ۵ متر اضافه کن"),{kind:"layer",key:"طول",value:"5 متر"});
  assert.deepEqual(step("یه لایه رنگ رو اضافه کن"),{kind:"needLayer"});
  assert.equal(step("رنگ آبی"),null);
});

test("save, history, and reason follow-up are distinct steps",()=>{
  assert.deepEqual(step("تایید ساختار کن و بررسی سوابق کن"),{kind:"structure",history:true,reason:""});
  assert.deepEqual(step("ساختار را تأیید کن و سوابق را بررسی کن چون مشخصات عوض شده"),{kind:"structure",history:true,reason:"مشخصات عوض شده"});
  assert.deepEqual(step("ساختار رو ذخیره کن"),{kind:"structure",history:false,reason:""});
  assert.deepEqual(step("سوابق را بررسی کن"),{kind:"history"});
  assert.deepEqual(step("طبق نقشهٔ خرید",{pending:"reason"}),{kind:"reason",reason:"طبق نقشهٔ خرید"});
  assert.deepEqual(step("لغو کن",{pending:"reason"}),{kind:"cancel"});
});

test("do not infer a local write from chat, negation, questions or external sends",()=>{
  for(const text of ["ساختار را تایید نکن","چطور ساختار را تأیید کنم","آیا ساختار را تایید کنم؟","نیازی نیست ساختار را تایید کنی","بهش پیام بده","اگر ساختار را تایید کن گفت چی","ساختار را تایید کن و پیام بفرست","چطور لایه رنگ اضافه کنم","تایید ساختار را توضیح بده","سوابق را بررسی نکن"])
    assert.equal(step(text),null,text);
  for(const text of ["بله","باشه","اوکی","تایید میکنم","صبر کن","درخواست ۵۸۰۰۱۰۰ رو باز کن"])
    assert.equal(step(text,{pending:"reason"}),null,text);
});
