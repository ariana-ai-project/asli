// Fast paths for explicit, local panel commands. Do not infer a write from a question.
(() => {
  const clean = s => String(s || "").replace(/[يكأ۰-۹٠-٩]/g, c =>
    ({"ي":"ی","ك":"ک","أ":"ا"})[c] || String(c.charCodeAt(0)&15))
    .replace(/[\u200c\u200e\u200fِٔ]/g," ").replace(/\s+/g," ").trim().replace(/[.!،]+$/,"");
  const tabs = [
    ["quotes", /استعلام(?:ات| ها)?$/], ["history", /(?:بررسی )?سوابق$/],
    ["smart", /جست ?و?جو(?:ی)? هوشمند$/], ["comm", /(?:جدول )?کمیسیون$/],
    ["letter", /نامه(?: کمیسیون)?$/], ["tray", /کارتابل$/],
    ["correspond", /مکاتبات$/], ["vendors", /(?:وندور لیست|فهرست فروشندگان|لیست تامین کنندگان)$/]
  ];
  const layerWord = /لایه|ویژگی/;
  function layerFields(raw, names) {
    let v=clean(raw).replace(/^.*?(?:لایه(?: ی)?(?: ویژگی)?|ویژگی)\s*/,"")
      .replace(/^(?:(?:جدید|تازه|اضافه کن|اضافه کن به|اضافه کن با|افزودن|به نام|به اسم|با نام|با عنوان|نام|اسم|اسمش|نامش|بنام|به عنوان|و)\s+)+/,"")
      .replace(/^(?:به |با )?(?:نام|اسم|عنوان) /,"")
      .replace(/(?: (?:رو|را))? (?:اضافه کن|اضافه بشه|بذار|بگذار|ثبت کن|ایجاد کن|بزن|باشد|باشه)$/,"").trim();
    if(/^(?:اضافه کن|ایجاد کن|جدید|تازه|بذار|ثبت کن)$/.test(v))return null;
    v=v.replace(/^[،: ]+|[،: ]+$/g,"").replace(/[«»"]/g,"");
    const explicit=v.split(/\s*(?:[:=،]|(?: و)? (?:با )?(?:مقدار(?:ش)?|برابر با|به ارزش|به اندازه))\s*/);
    const known=[...names].filter(Boolean).sort((a,b)=>b.length-a.length)
      .find(k=>v.startsWith(clean(k)+" ")||v===clean(k));
    let key=explicit.length===2?explicit[0]:known||v.split(" ")[0];
    let value=explicit.length===2?explicit[1]:v.slice(clean(key).length).trim();
    key=key.replace(/ (?:با|و|رو|را|باشه)$/,"").trim();
    value=value.replace(/^(?:(?:رو|را|با|مقدار|بذار|برابر|به) )+|^(?:مقدار|با)$/g,"").trim();
    if(!value||!key||key.length>30||value.length>240||!/\p{L}/u.test(key)||/[<>"{}[\]\x60]/.test(key)||
      /لایه|اضافه کن|تایید ساختار|بررسی سوابق/.test(value)||/^(?:یک|یه|اضافه|کن|جدید|ویژگی|و|به|با|بهش)$/.test(key))return null;
    return {key:names.find(k=>clean(k)===key)||key,value};
  }
  function parse(raw, {names=[],pending}={}) {
    const q=clean(raw);
    if(!q)return null;
    if(/^(?:لغو(?: کن)?|انصراف|بی خیال|ولش کن|نه)$/.test(q))return {kind:"cancel"};
    if(/چگونه|چطوری?|راهنما|می شه|میشه|چرا|کجاست|باید|نکن|نزن|نرو|نمی ?خوام|لازم نیست|نیازی نیست|نشود|نشه|نشده|مطمئن|آیا|اگه |اگر |[؟?]/.test(q))return null;
    const dest=q.replace(/^(?:لطفا |حالا |بعد |بعدش )+/,"")
      .replace(/^(?:برو |برگرد |بریم |وارد |باز کن )?(?:توی? |روی? |به |داخل |قسمت )?(?:تب |بخش |صفحه |پنل )?/,"")
      .replace(/(?: (?:رو|را))? (?:باز کن|برو|شو|بیار|نشون بده|نشان بده)$/,"");
    for(const [page,re] of tabs)if(re.exec(dest)?.index===0 && (dest!==q||page==="quotes"||page==="tray"))return {kind:"open",page};
    if(/^(?:برو|برگرد|باز کن|بریم).*(?:پیام|استعلام بفرست)/.test(q))return null;
    const parts=q.split(/\s+(?:چون|به دلیل|به علت|علت(?:ش)?|دلیل(?:ش)?)[:، ]+/);
    const phrase=parts[0], reason=parts.slice(1).join(" ").slice(0,500);
    const confirm=/(?:ساختار(?: (?:قلم|کالا|ویژگی ها|این قلم))?(?: رو| را)? (?:تایید|ذخیره)|(?:تایید|ذخیره) ساختار(?: رو| را)?) (?:کن|بکن|بزن|انجام بده)(?= |،|$)/.test(phrase);
    const history=/سوابق/.test(phrase)&&/بررسی کن|بررسی (?:رو |را )?انجام|سوابق (?:رو |را )?(?:کن|بگیر|اجرا|بزن|انجام)|بررسی سوابق بکن/.test(phrase);
    if(/پیام|بفرست|ارسال|حذف|استعلام بگیر/.test(phrase))return null;
    if(layerWord.test(phrase)&&/اضافه|افزودن|بذار|بگذار|ایجاد|ثبت کن|بزن/.test(phrase)){
      const fields=layerFields(phrase,names);
      return fields?{kind:"layer",...fields}:{kind:"needLayer"};
    }
    if(confirm)return {kind:"structure",history,reason};
    if(history)return {kind:"history"};
    if(pending==="layer"&&!/^(?:برو |درخواست |سلام|نه |ادامه بده|صبر|توقف)/.test(q)){
      const fields=layerFields(q,names);
      return fields?{kind:"layer",...fields}:{kind:"needLayer"};
    }
    if(pending==="reason" && !/^(?:به |برای |کدوم |کدام |چند |چی |یه |یک ).*(?:بده|بگو|کن|بگیر|بزن|بیار|دارم)/.test(q) && !/^(?:برو|درخواست|باز کن|تایید|باشه|بله|اوکی|بیخیال|نه|توقف|بسه|صبر|مرسی|ممنون|ادامه بده|سلام)/.test(q))
      return {kind:"reason",reason:raw.trim().replace(/^(?:چون|علت|دلیل|به دلیل)[:، ]+/,"").slice(0,500)};
    return null;
  }
  window.TP.purchaseStep=parse;
})();
