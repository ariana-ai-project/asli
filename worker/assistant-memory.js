// A bounded task journal, separate from the model's short conversational context.
// No recordings, raw utterances, credentials, recipient numbers, messages or approval tokens.
import { HttpError } from "./http.js";

const steps={
  tray:"باز کردن کارتابل",vendors:"باز کردن فهرست فروشندگان",correspond:"باز کردن مکاتبات",
  history:"باز کردن بررسی سوابق",smart:"باز کردن جستجوی هوشمند",quotes:"باز کردن استعلامات",
  comm:"باز کردن جدول کمیسیون",letter:"باز کردن نامهٔ کمیسیون",
  needLayer:"درخواست افزودن ویژگی، در انتظار نام و مقدار",layer:"افزودن ویژگی به پیش‌نویس",
  reason:"تأیید ساختار، در انتظار علت ویرایش",structure:"تأیید ساختار",
  lookup:"بررسی سوابق",both:"تأیید ساختار و بررسی سوابق",search:"جستجوی هوشمند",
  draft:"درخواست استعلام، بدون تأیید ارسال",draftMessage:"پیش‌نویس پیام، بدون تأیید ارسال",
  rfq:"ثبت استعلام",message:"ثبت پیام در مکاتبات",commission:"ساخت جدول کمیسیون",notes:"ثبت توضیحات کمیسیون",
  list:"دریافت فهرست درخواست‌ها"
};
const allowed=new Set(["tray","vendors","correspond","history","smart","quotes","comm","letter","layer","needLayer","reason","structure","lookup","both","search","draft","draftMessage","list"]);
const cutoff=()=>Date.now()-30*86400000;
const id=x=>Number.isSafeInteger(x)&&x>0?x:0;
const norm=s=>s.replace(/[‌ٔ]/g," ").replace(/أ/g,"ا").replace(/[؟?!،.]/g,"").replace(/\s+/g," ").trim();
const field=s=>typeof s==="string"&&/^[\p{L}\p{M}‌ ]{1,30}$/u.test(s)&&!/رمز|شماره|کد/.test(s)?s:"";

export async function remember(env,ex,kind,aid,item,feature=""){
  const db=env.DB;
  if(!Object.hasOwn(steps,kind))throw new HttpError("نوع فعالیت معتبر نیست.",422);
  if(aid){
    const row=await db.prepare(`SELECT a.id FROM assignments a WHERE a.id=? AND a.expert_id=?
      AND a.dispatched_at IS NOT NULL AND a.closed_at IS NULL
      AND (?=0 OR EXISTS(SELECT 1 FROM items WHERE assignment_id=a.id AND id=?))`).bind(aid,ex.id,item,item).first();
    if(!row)throw new HttpError("این درخواست یا قلم در دسترس نیست.",403);
  }else if(item||!["list","tray","vendors","correspond"].includes(kind))throw new HttpError("درخواست مشخص نیست.",422);
  await db.batch([
    db.prepare("INSERT INTO assistant_steps(expert_id,aid,item_id,kind,feature,at) VALUES (?,?,?,?,?,?)")
      .bind(ex.id,aid,item,kind,kind==="layer"?field(feature):"",Date.now()),
    db.prepare(`DELETE FROM assistant_steps WHERE expert_id=? AND (at<? OR id NOT IN
      (SELECT id FROM assistant_steps WHERE expert_id=? ORDER BY id DESC LIMIT 50))`).bind(ex.id,cutoff(),ex.id)
  ]);
}

// The caller supplies neither the expert id nor a free-form description of a completed transaction.
export async function recordStep(env,ex,b){
  if(b.kind==="clear"){
    await env.DB.prepare("DELETE FROM assistant_steps WHERE expert_id=?").bind(ex.id).run();
    return {ok:true};
  }
  if(!allowed.has(b.kind))throw new HttpError("فعالیت مجاز نیست.",422);
  await remember(env,ex,b.kind,id(b.aid),id(b.item),b.feature);
  return {ok:true};
}

export async function recent(env,ex,aid=0,item=0){
  const rows=(await env.DB.prepare(`SELECT s.kind,s.feature,s.at,a.request_id AS request,i.title
    FROM assistant_steps s LEFT JOIN assignments a ON a.id=s.aid AND a.expert_id=s.expert_id
      AND a.dispatched_at IS NOT NULL AND a.closed_at IS NULL
    LEFT JOIN items i ON i.id=s.item_id AND i.assignment_id=a.id
    WHERE s.expert_id=? AND s.at>=? AND (s.aid=0 OR a.id IS NOT NULL)
      AND (s.item_id=0 OR i.id IS NOT NULL) AND (?=0 OR s.aid=?) AND (?=0 OR s.item_id IN (0,?))
    ORDER BY s.id DESC LIMIT 8`).bind(ex.id,cutoff(),id(aid),id(aid),id(item),id(item)).all()).results||[];
  return rows.map(r=>({kind:r.kind,request:r.request,title:r.title?.slice(0,75),at:r.at,
    task:steps[r.kind]+(r.feature?" «"+r.feature+"»":"")}));
}

export function recallIntent(text){
  const q=norm(text);
  if(/^(?:لطفا |حالا )?(?:حافظه ات|حافظت|حافظه دستیار|حافظه گفتگو|حافظه)(?: رو| را)? (?:پاک|حذف) کن$/.test(q))return "clear";
  if(/(?:قدم|مرحله|گام|کار) بعد|بعد چی|بعدش چیکار|بعدش چی|بعد چیکار|حالا (?:باید )?چ(?:ی کار|یکار|ه کار|ه کنم)|چه پیشنهادی|^ادامه بده$/.test(q))return "next";
  if(/(?:صحبت|مکالمه|گفت و گو) قبلی|ازت خواستم|چی بهت گفتم|چی ازت خواستم|از تو چی|آخرین بار|چه کاری ازت خواستم|یادت(?:ه| هست| میاد)|یادته|چی (?:از[ت ]|گفتم|خواست|انجام داد|کار کرد|کار کردی)|چه (?:کار|کاری|کارهایی|کار هایی).*(?:کرد|انجام داد|خواست|شده)|کجا (?:بودیم|رسیدیم)|چیکار کرد|قبلا .*گفت|آخرین (?:کار|درخواست من از تو)|دفعه قبل|گفتگوی قبلی|بار قبل|تاریخچه (?:کار|دستیار)/.test(q))return "recall";
  return "";
}

export async function recall(env,ex,b,intent){
  const aid=id(b.aid),item=id(b.item);
  if(intent==="recall"){
    const rows=await recent(env,ex,aid,item);
    if(!rows.length)return {reply:"در این محدوده هنوز کاری در حافظه ندارم."};
    const lines=rows.map(r=>(r.request?"درخواست "+r.request+" — ":"")+(r.title?r.title+" — ":"")+r.task);
    const last=rows.findIndex(r=>!["tray","history","quotes","smart","correspond","comm","letter","vendors"].includes(r.kind));
    const spoken=last>0?[lines[0],lines[last]]:[lines[0]];
    return {reply:"آخرین فعالیت‌ها، از تازه به قدیم\n"+lines.join("\n"),speech:["آخرین فعالیت شما در سامانه",spoken.join(". پیش از آن، ")+"."]};
  }
  if(!aid){
    const previous=(await recent(env,ex)).find(r=>r.request);
    return {reply:previous?"برای ادامه، درخواست "+previous.request+" را باز کنید. آخرین فعالیت آن، "+previous.task+".":"ابتدا یک درخواست را از کارتابل باز کنید."};
  }
  const rows=(await env.DB.prepare(`SELECT i.id,i.state,i.norm_json,i.hist_done_at,a.commission_at,
    EXISTS(SELECT 1 FROM quotes q WHERE q.assignment_id=a.id AND q.item_id=i.id) AS quoted,
    EXISTS(SELECT 1 FROM sp_threads t JOIN sp_lines l ON l.thread_id=t.id WHERE t.assignment_id=a.id AND l.item_id=i.id) AS contacted
    FROM assignments a JOIN items i ON i.assignment_id=a.id WHERE a.id=? AND a.expert_id=?
    AND a.dispatched_at IS NOT NULL AND a.closed_at IS NULL AND (?=0 OR i.id=?) LIMIT 2`).bind(aid,ex.id,item,item).all()).results||[];
  if(!rows.length)return {reply:"درخواست یا قلم در دسترس نیست. کارتابل را دوباره بررسی کنید."};
  if(rows.length!==1)return {reply:"برای پیشنهاد دقیق‌تر یک قلم از درخواست را باز کنید."};
  const row=rows[0];
  let structure;
  try{structure=JSON.parse(row.norm_json);}catch{}
  if(row.state==="open"){
    if(b.pendingStep==="reason"&&b.dirty===true)return {reply:"برای ذخیرهٔ این تغییر، علت لازم است. علت را بگویید تا ادامه بدهم."};
    if(b.pendingStep==="layer")return {reply:"نام و مقدار ویژگی را بگویید، مثلاً «ضخامت ۲ میلی‌متر»."};
    if(b.pendingStep==="message")return {reply:"متن پیام را بگویید و سپس مشخصات گیرنده را در پیش‌نمایش بررسی کنید."};
  }
  const reply=row.commission_at?"جدول کمیسیون ساخته شده است. وضعیت آن و نامهٔ کمیسیون را بررسی کنید.":
    row.state!=="open"?"این قلم باز نیست. وضعیت آن را در کارتابل بررسی کنید.":
    b.dirty===true?"ساختار را بررسی کنید و در صورت درست بودن، تأییدش کنید.":row.quoted?"قیمت‌ها و شرایط را در تب استعلامات مقایسه کنید.":row.contacted?"پاسخ تأمین‌کننده را در مکاتبات بررسی کنید.":
    !structure?.head||structure.source==="ai"?"ساختار را بررسی کنید و در صورت درست بودن، تأییدش کنید.":
    !row.hist_done_at?"قدم بعدی بررسی سوابق این قلم است.":"تأمین‌کننده و اقلام را انتخاب کنید و شرایط استعلام را بررسی کنید.";
  return {reply};
}
