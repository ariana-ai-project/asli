// Fast paths for explicit, local panel commands. Do not infer a write from a question.
(() => {
  const clean = s => String(s || "").replace(/[يكأ۰-۹٠-٩]/g, c =>
    ({"ي":"ی","ك":"ک","أ":"ا"})[c] || String(c.charCodeAt(0)&15))
    .replace(/[ًٌَُِّْٔ]/g,"").replace(/[\u200c\u200e\u200f]/g," ").replace(/\s+/g," ").trim().replace(/[.!،]+$/,"");
  // Match a complete navigation utterance, never a page name inside a message.
  const tabs = [
    ["quotes", /^(?:صفحه )?استعلام(?:ات| ها| های من|هام)?$/],
    ["history", /^(?:بررسی )?(?:سوابق|سابقه|سوابغ)(?: خرید)?$/],
    ["smart", /^جست ?(?:و ?)?جو(?:ی| ی)? هوشمند$/],
    ["letter", /^نامه(?: ی)?(?: کمیسیون)?$/], ["comm", /^(?:جدول )?کمیسیون$/],
    ["tray", /^(?:کارتابل(?: من|م)?|خانه|خونه|اصلی|اول|داشبورد|لیست درخواست ها|فهرست درخواست ها|پنل کارشناس)$/],
    ["correspond", /^(?:مکاتبات(?: با تامین کنندگان)?|چت|گفت و گوها|پیام ها)$/],
    ["vendors", /^(?:وندور ?لیست|وندر ?لیست|vendor list|فهرست فروشندگان|لیست (?:فروشنده ها|فروشندگان|تامین کنندگان|تامین کننده ها))$/i],
    ["account", /^(?:حساب(?: کاربری)?(?: من|م)?|پروفایل(?: من|م)?)$/],
    ["team",/^تیم(?: من| کارشناسی)?$/],["alerts",/^(?:اعلان ها|هشدارها)$/]
  ];
  const ordinals=["اول","دوم","سوم","چهارم","پنجم","ششم","هفتم","هشتم","نهم","دهم"];
  function navigation(q,pending){
    if(/نکن|نزن|نرو|نمی ?خوام|نمی ?خواهم|نشه|نیا|نباید|لازم نیست|چطور|چگونه|چرا|کجاست|باید|اگر |اگه |ارسال|بفرست|بگیر|پیام بده|حذف|ویرایش/.test(q))return null;
    const s=q.replace(/[؟?،,.!]+/g," ").replace(/\s+/g," ").trim()
      .replace(/^(?:(?:آرَن|آرن|آریانا|لطفا|حالا|بعدش|بعد|میشه|می شه|می تونی|میتونی|می خوام|میخوام|برای من|برام|منو) )+/,"");
    const verb=/^(?:برو|برگرد|بریم|بیا|ببر|ببرم|وارد|باز کن|برویم) | (?:باز ?(?:کن|کنی|بکن)|بازش کن|برو|بیار|شو|ببر|نشون(?:م)? بده|نشان(?:م)? بده|نمایش بده)$/.test(s);
    let dest=s.replace(/^(?:(?:برو|بیا|برگرد|بریم|ببر|ببرم|وارد|باز کن|توی?|روی?|به|داخل|قسمت|بخش|صفحه ی|صفحه|تب|طب|منوی|منو) )+/,"")
      .replace(/^(?:ی )/,"")
      .replace(/(?: (?:رو|را|و|برام|برای من|بهم|به من|لطفا))* (?:باز ?(?:کن|کنی|بکن)|بازش کن|برو|بیار|شو|ببر|نشون(?:م)? بده|نشان(?:م)? بده|نمایش بده)$/,"");
    // Scribe sometimes drops the last phoneme of «کارتابل» or hears
    // «تب استعلامات» as «تب اطلاعات». Only match a whole navigation command.
    if(/^(?:برو|برگرد) (?:به |توی? )?(?:تب|طب) اطلاعات$/.test(s))return {kind:"open",page:"quotes"};
    if(/^(?:برو|برگرد) (?:به |توی? )?کارتاب?$/.test(s))return {kind:"open",page:"tray"};
    const out={kind:"open"};
    const item=dest.match(/^(?:(بررسی سوابق|جست ?و?جو(?:ی)? هوشمند) )?قلم (اول|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|نهم|دهم|\d{1,2})$/);
    if(item&&verb)return {...out,page:item[1]?.startsWith("جست")?"smart":"history",line:Number(item[2])||ordinals.indexOf(item[2])+1};
    if(verb&&/^(?:لیست |فهرست )?درخواست(?: ها| های من| هام|هام|های من)$/.test(dest))return {...out,page:"tray"};
    const numbered=dest.match(/(?:^| )درخواست(?: خرید)?(?: شماره(?: ی)?)? ((?:\d[ ]*){5,9})(?=$| )/);
    const ordinal=dest.match(/(?:^| )درخواست (اول|دوم|سوم|چهارم|پنجم|ششم|هفتم|نهم|هشتم|دهم|\d{1,2})(?:م|ی)?(?= |$)/)
      ||dest.match(/^(اول|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|نهم|دهم)ین درخواست(?:م)?$/);
    if(numbered||ordinal){
      if(!verb&&!pending&&dest!==(numbered||ordinal)[0])return null;
      if(numbered)out.number=numbered[1].replace(/ /g,"");
      else out.ordinal=Number(ordinal[1])||ordinals.indexOf(ordinal[1])+1;
      dest=dest.replace((numbered||ordinal)[0]," ").trim().replace(/^(?:و |تو |برو |به |تب |صفحه |بخش )+/,"");
      if(!dest)return {...out,page:pending||"history"};
    }else if(pending&&/^(?:اول|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|نهم|دهم)ی?$/.test(dest)){
      return {...out,page:pending,ordinal:ordinals.indexOf(dest.replace(/ی$/,""))+1};
    }else if(pending&&/^\d{5,9}$/.test(dest))return {...out,page:pending,number:dest};
    for(const [page,re] of tabs){
      if(re.test(dest)&&(verb||dest!==s||["tray","quotes","correspond","vendors","smart","history"].includes(page)))return {...out,page};
    }
    return null;
  }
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
  function parse(raw, {names=[],pending,requestPage}={}) {
    const q=clean(raw);
    if(!q)return null;
    const move=navigation(q,requestPage);
    if(move)return move;
    if(/^(?:لغو(?: کن)?|انصراف|بی خیال|ولش کن|نه)$/.test(q))return {kind:"cancel"};
    if(/چگونه|چطوری?|راهنما|می شه|میشه|چرا|کجاست|باید|نکن|نزن|نرو|نمی ?خوام|لازم نیست|نیازی نیست|نشود|نشه|نشده|مطمئن|آیا|اگه |اگر |[؟?]/.test(q))return null;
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
