import { identify, localFocus, meanings, milestones, simpleProgress } from "./director-progress.js";
import { avalKey, limitAssistant, voiceRoute } from "./expert-voice.js";
import {companyViews,companyCatalog,companyView,companyIntent,companyReport,executivePulse} from "./executive.js";
import { HttpError } from "./http.js";
import { directorLink,directorLogin,directorSession } from "./director-auth.js";
import { reportProjects,projectOf,loadRangeRows,requestStatus } from "./reports.js";
import { getSettings } from "./settings.js";

const trim=(v,n=120)=>String(v??"").replace(/\s+/g," ").trim().slice(0,n);
const norm=v=>trim(v,1500).replace(/[۰-۹]/g,d=>"۰۱۲۳۴۵۶۷۸۹".indexOf(d)).replace(/[٠-٩]/g,d=>"٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/ي/g,"ی").replace(/ك/g,"ک").replace(/[إأآ]/g,"ا").replace(/[َُِّٔ‌]/g," ").replace(/\s+/g," ").trim().toLowerCase();
const n=x=>Number(x||0).toLocaleString("fa-IR");
const DAY=86400000;
const jalali=new Intl.DateTimeFormat("en-US-u-ca-persian",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Asia/Tehran"});
function day(ms) {
  const d=Object.fromEntries(jalali.formatToParts(new Date(ms)).map(p=>[p.type,p.value]));
  return [d.year,d.month,d.day].join("/");
}
const stamp=ms=>ms?day(ms)+" "+new Date(ms+12600000).toISOString().slice(11,16):"—";
const views={progress:"پیشرفت و نتیجهٔ کار کارشناسان",requests:"وضعیت درخواست‌ها",projects:"مقایسه پروژه‌ها",experts:"عملکرد کارشناسان",items:"اقلام خرید",activity:"رویدادها",quotes:"استعلام قیمت",suppliers:"پاسخ تأمین‌کنندگان",decisions:"تصمیم‌های مدیریتی",alerts:"هشدارها",results:"نتایج کمیسیون",tenders:"مناقصات",files:"پیش‌فاکتورها",messages:"مکاتبات",trend:"روند درخواست‌ها",assignments:"سوابق ارجاع",commission:"جدول‌های کمیسیون"};
const stages={waiting:"در انتظار ارجاع",working:"در حال انجام",commission:"در کمیسیون",hold:"معلق",closed:"بسته شده",stop:"متوقف شده",open:"باز",late:"عقب‌افتاده"};
const actions={end:"خاتمه",stop:"توقف",hold:"تعلیق",manual:"انجام دستی",supervise:"نظارت",open:"بازگشایی"};
const events={...actions,ai_rate:"ارزیابی دستیار",ai_sup_cfg:"تنظیم نظارت هوشمند",ai_answer:"پاسخ دستیار",ai_optin:"فعال‌سازی دستیار",dispatch:"ارجاع و ارسال",reassign:"تغییر کارشناس",unassign:"لغو ارجاع",delete:"حذف",import:"ورود اکسل",close:"خاتمه",closed:"بستن",decision_requested:"درخواست تصمیم",decision_rejected:"رد تصمیم",viewed:"مشاهده درخواست",hist:"بررسی سوابق",smart:"جستجوی هوشمند",manual_quote:"ثبت دستی قیمت",quote_saved:"ذخیره استعلام",quote_deleted:"حذف استعلام",proforma:"پیش‌فاکتور",extract_applied:"انتقال از پیش‌فاکتور",commission:"کمیسیون",commission_ok:"تأیید کمیسیون",commission_result:"نتیجه کمیسیون",commission_table:"ساخت جدول کمیسیون",letter:"نامه",deliver:"تحویل",item_terms:"تنظیم شرایط",support_login:"ورود پشتیبانی",tender_new:"مناقصه جدید",tender_start:"آغاز مناقصه",tender_end:"پایان مناقصه",tender_invite:"دعوت به مناقصه",code_reset:"بازنشانی دسترسی",norm_ai:"ساختار هوشمند",ai_tick:"بررسی خودکار"};
const roles={expert:"کارشناس",manager:"مدیر تدارکات",support:"پشتیبانی",supplier:"تأمین‌کننده",system:"سامانه",ai:"دستیار"};
const states={scheduled:"زمان‌بندی شده",submitted:"ارسال شده",new:"جدید",draft:"پیش‌نویس",ready:"آماده ارسال",pending:"در انتظار بررسی",final:"نهایی",returned:"برگشتی",rejected:"رد شده",approved:"تأیید شده",active:"فعال",ended:"پایان یافته",sent:"ارسال شده",proforma:"پیش‌فاکتور",cancelled:"لغو شده",open:"باز",closed:"بسته",stop:"متوقف",hold:"معلق"};
const roleName=(actor,experts)=>{
  const [r,id]=String(actor||"system").split(":");
  return (r==="expert"&&experts.get(+id))||roles[r]||"سایر";
};
const object=s=>{try{return JSON.parse(s)||{};}catch{return {};}};
const groupBy=(rows,key)=>{const map=new Map();for(const r of rows){const k=key(r);if(!map.has(k))map.set(k,[]);map.get(k).push(r);}return map;};
const count=(rows,p)=>rows.reduce((t,r)=>t+Number(!!p(r)),0);
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results||[];
const allowed=(obj,key,fallback="")=>Object.hasOwn(obj,key)?key:fallback;
const model="gpt-4.1-mini";
// The model chooses a read-only report. It sees neither the database nor any
// executable tools, credentials, raw event payloads, supplier chats or prices.
async function interpret(env,q,previous,executive) {
  const key=avalKey(env);
  if(!key)return null;
  const instructions="سؤال فارسی مدیر خرید را به فیلتر گزارش تبدیل کن. داده یا آمار نساز. فقط JSON بده. view یکی از "+
    JSON.stringify(executive?{...views,...companyViews}:views)+"، stage یکی از "+JSON.stringify(stages)+" یا خالی. project نام پروژه بدون واژه پروژه، expert نام کارشناس، supplier نام فروشنده، item نام کالا، request شماره درخواست به رشته، role یکی از manager support expert supplier، days تعداد روزهای اخیر، from و to تاریخ شمسی yyyy/mm/dd، follow برای ادامه گزارش قبل، chart یکی از bar یا line یا donut. اگر سؤال ربطی به گزارش ندارد یا عملیاتی می‌خواهد unsupported=true. فیلدهای نامعلوم خالی باشند. هرگز شناسه، نام یا فیلتر جدید نساز. برای سوال پیرو فقط تغییرات را بده."+
    " مقصود مدیریتی را تشخیص بده ولو اصطلاح سامانه در پرسش نیست. ابتدا موضوع شمارش، سپس اقدام، مرحله، شخص و محدوده را مشخص کن. "+
    "کارتابل و کارهای روی دست = requests باز، عقب‌ماندگی از موعد = late، کار چه کسی چقدر است = experts، چه کرد = activity، دعوت بی‌جواب = suppliers با unanswered=true، تصمیم منتظر امضا یا هشدار خوانده‌نشده pending=true. "+
    "برای خروجی کار، کارهای به ثمر رسیده، نهایی‌سازی یا عبور درخواست از یک مرحله، view=progress و focus یکی از "+JSON.stringify(meanings)+
    ". نهایی کردن درخواست به تنهایی overview است. بسته شدن رسمی فقط با تصریح به خاتمه. رسیدن به کمیسیون با تصویب یا چراغ سبز کمیسیون فرق دارد. برای خروجی کار یک نفر از progress با overview استفاده کن. تایید نهایی قیمت یا استعلام با تایید همه اقلام در کمیسیون فرق دارد. "+
    "نام شخص یا کالایی که صریح گفته نشده نساز. ضمیر و عبارت کوتاه را به موضوع و فیلترهای گزارش قبل وصل کن، برای زیرمجموعهٔ قبلی subset=true. برای مقایسه یا رتبه‌بندی پیشرفت کارشناسان byExpert=true و در صورت شمارش ردیف استعلام byLines=true؛ برای کمترین ascending=true. برای موضوع تازه follow=false. اگر چند معنی ناسازگار وجود دارد و مقایسه مراحل جواب نمی‌دهد clarify=true. معنای عبارت از تطابق واژه مهم‌تر است.";
  try{
    const r=await fetch("https://api.avalai.ir/v1/chat/completions",{method:"POST",redirect:"error",signal:AbortSignal.timeout(6000),
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+key},
      body:JSON.stringify({model,temperature:0,max_tokens:240,store:false,response_format:{type:"json_object"},
        messages:[{role:"system",content:instructions},{role:"user",content:JSON.stringify({previous:previous?.view?{view:previous.view,focus:previous.focus,stage:previous.stage,hasExpert:!!previous.expert,hasProject:!!previous.projects,hasPeriod:!!(previous.days||previous.from||previous.to),pending:previous.pending,unanswered:previous.unanswered}:null,question:q})}]})});
    if(!r.ok){await r.body?.cancel();return null;}
    const v=JSON.parse((await r.json()).choices[0].message.content);
    return v&&typeof v==="object"&&!Array.isArray(v)?v:null;
  }catch{return null;}
}
const mentions=(q,name)=>norm(name).length>1&&(" "+q.replace(/[،,.؟?]/g," ")+" ").includes(" "+norm(name)+" ");
// Only complete, recognizable questions bypass interpretation. An unfamiliar
// noun must never turn into a plausible count of all requests.
const deadlineLanguage=/(?:از )?(?:موعد|سررسید|مهلت)(?:شون|شان| شون| شان)? (?:رد شد|گذشت|عبور کرد)|دیرکرد/;
const numberQuery=q=>/(?:^| )(?:چند(?: ?تا| ?مورد| ?عدد| ?تاشون)?|تعداد|شمار)(?: |$)/.test(q);
function fastCount(q,projects) {
  if(!numberQuery(q))return false;
  let s=q.replace(/[،,.؟?!]/g," ").replace(/(?:^| )(?:لطفا|بفرمایید|الان|فعلا|در حال حاضر|تا الان|توی سامانه|در سامانه|کل شرکت|داریم|وجود دارد|مونده|هستند|هستن|هست|است|از|تعداد|شمار|چند|چندتا|تا|مورد|عدد|رو بگو|را بگویید)(?= |$)/g," ").replace(/\s+/g," ").trim();
  if(/^(?:هشدار|اعلان)(?:ها| ها| های|های)?(?: (?:دیده ?نشده|خوانده ?نشده|نخوانده|جدید))?$/.test(s))return true;
  if(/^تصمیم(?:ات| ها| های|های|ها)?(?: مدیریتی)?(?: (?:منتظر|در انتظار)(?: تایید| بررسی)?(?: مدیر)?)?$/.test(s))return true;
  if(/^مناقص(?:ات|ه|ه ها|ه های)(?: (?:فعال|جاری|در جریان|در حال برگزاری))?$/.test(s))return true;
  if(deadlineLanguage.test(s)){
    s=s.replace(/^(?:کار|پرونده)(?:ها| های| ها)?(?= |$)/,"درخواست")
      .replace(/(?:از )?(?:موعد|مهلت|سررسید)(?:شون|شان| شون| شان)? (?:رد شده|گذشته|عبور کرده)(?: اند| ان|ن)?$/,"معوق");
  }
  if(!/درخواست/.test(s))return false;
  for(const p of projects)for(const k of [p.name,...p.keys]){
    if(mentions(s,k))s=(" "+s+" ").replace(" "+norm(k)+" "," ").trim();
  }
  s=s.replace(/درخواست(?: های|های| ها|ها)?/g," ").replace(/(?:^| )پروژه(?= |$)/g," ")
    .replace(/\s+/g," ").trim();
  return /^(باز|بسته|در انتظار ارجاع|در حال انجام|در جریان|تاخیر|معوق|عقب افتاده|مهلت(?:شون|شان| شون| شان)? گذشته|(?:تو|توی|در|در مرحله|رفته به) کمیسیون|کمیسیونی|)$/.test(s);
}
function countAnswer(f,r) {
  if(!["requests","decisions","alerts","tenders"].includes(f.view)||f.request)return;
  const count=r.total;
  const label={requests:"درخواست",decisions:"تصمیم",alerts:"هشدار",tenders:"مناقصه"}[f.view];
  const type=f.view==="requests"?stages[f.stage]:f.view==="alerts"&&f.pending?"دیده‌نشده":
    f.view==="decisions"&&f.pending?"در انتظار تأیید":f.ongoing?"جاری":"";
  const subject=label+(type?" "+type:"");
  const prefix=[f.projects?.join(" و "),f.expert,f.item].filter(Boolean).join("، ");
  r.reply=(prefix?prefix+"، ":"")+(count?n(count)+" "+subject+" داریم.":"هیچ "+subject+" نداریم.");
  // Select speech only by the verified result, never by the wording or model.
  if(count<=20)r.spokenCount=count;
}

function parse(q,prev,projects,people,ai={}) {
  const specific=projects.filter(p=>[p.name,...p.keys].some(k=>mentions(q,k))).map(p=>p.name);
  const expert=identify(q,people,norm,ai.expert).person;
  const req=q.match(/(?:درخواست|شماره|کد)\s*(?:شماره\s*)?([0-9]{5,14})(?![\/0-9])/)?.[1]||q.match(/^\d{5,14}$/)?.[0];
  const reset=/کل شرکت|همه پروژه|کل پروژه|کل سامانه|از اول|بدون فیلتر|نمای کلی|گزارش کلی/.test(q);
  const follow=!reset&&!!prev&&(ai.follow===true||/^(?:کدام ها|کدوما|کدوم ها|از این|اینها|تکلیفش|برای ایشان|ایشون|چطور|از اون)|همین|قبلی|اون|همون|اینا|از بین|همینها|^فقط|^حالا|^بعدش|هاش|شون|هایش|^نمودار|^جدول(?! های کمیسیون)|^مقایسه کن|^و |چندتاش|^بازها|^کدوما|^تفکیک|^پس /.test(q));
  const f=follow?{...prev}:{};
  const match=rules=>rules.find(([re])=>re.test(q))?.[1];
  const role=match([[/مدیر (پشتیبانی|تدارکات)|مدیریت تدارکات/,"manager"],[/پشتیبان|مدیر پروژه|مدیر کمیسیون/,"support"],[/کارشناس/,"expert"],[/تامین ?کنند|فروشند/,"supplier"]]);
  const view=match([[/نتایج کمیسیون|نتیجه کمیسیون|برنده/,"results"],[/جدول های کمیسیون|جداول کمیسیون|گزارش کمیسیون/,"commission"],[/سوابق ارجاع|تاریخچه ارجاع/,"assignments"],[/رویداد|فعالیت|چه کار|چیکار|اقدام|چه کرد|اتفاق|لاگ|کارهای مدیر/,"activity"],[/تصمیم|منتظر تایید|تایید مدیر/,"decisions"],[/هشدار|اعلان|اخطار/,"alerts"],[/مناقصه|مناقصات/,"tenders"],[/پیام|مکاتبات|گفتگو/,"messages"],[/پیش ?فاکتور/,"files"],[/پاسخ تامین ?کنند|بی پاسخ|بدون پاسخ/,"suppliers"],[/قیمت|استعلام|تخفیف/,"quotes"],[/تامین ?کنند|فروشند|بدون پاسخ/,"suppliers"],[/روند|روزانه|ماهانه/,"trend"],[/اقلام|کالاها/,"items"],[/عملکرد کارشناس|تفکیک کارشناس|کارشناسان|بار کاری|کارشناس ها/,"experts"],[/مقایسه پروژه|پروژه ها|تفکیک پروژه/,"projects"],[/درخواست|پروژه|نمای کلی/,"requests"]]);
  const inferred=allowed(views,ai.view);
  // A concrete semantic report may be more specific than the nouns in the
  // question (e.g. "درخواست‌هایی که فروشنده جواب نداده"). Keep strong local
  // matches if the model only proposes a generic request list.
  f.view=(inferred&&inferred!=="requests"?inferred:view||inferred)||f.view||"requests";
  if(!companyView(f.view))delete f.term;
  if(specific.length>1&&(!view||view==="requests"))f.view="projects";
  if(role&&f.view==="activity")f.role=role;
  else if(f.view==="activity"&&allowed(roles,ai.role))f.role=ai.role;
  else if(f.view!=="activity"||/همه نقش/.test(q))delete f.role;
  const stage=deadlineLanguage.test(q)?"late":match([[/معوق|تاخیر|عقب|مهلت(?:شون|شان| شون| شان)? گذشته|دیرکرد/,"late"],[/ارجاع نشده|بدون کارشناس|منتظر ارجاع|در انتظار ارجاع/,"waiting"],[/در کمیسیون|در مرحله کمیسیون|توی? کمیسیون|کمیسیونن|رفته به کمیسیون|رفته کمیسیون|کمیسیونی/,"commission"],[/در حال انجام|در جریان/,"working"],[/بسته|خاتمه/,"closed"],[/معلق|تعلیق/,"hold"],[/متوقف/,"stop"],[/\bopen\b|باز(ها| |$|[؟?])/,"open"]]);
  if(stage||allowed(stages,ai.stage))f.stage=stage||ai.stage;
  if(/همه وضعیت|تمام وضعیت|کل وضعیت/.test(q))delete f.stage;
  if(specific.length)f.projects=[...new Set(specific)];
  else if(ai.project&&typeof ai.project==="string"&&!reset){
    const found=projects.filter(p=>[p.name,...p.keys].some(k=>norm(k)===norm(ai.project)));
    f.projects=found.length?found.map(p=>p.name):[trim(ai.project)];
  }else if(!reset&&!role&&/پروژه\s+[^ ]+/.test(q)&&!(/پروژه (ها|به|را|رو|داریم|های|هاش|کدام|چند)/.test(q))){
    const unknown=q.match(/پروژه\s+(\S+)/)?.[1];
    if(unknown)f.projects=[unknown];
  }
  if(reset||/همه پروژه|تمام پروژه/.test(q))delete f.projects;
  if(f.view==="alerts"||f.view==="decisions")delete f.stage;
  if(f.view==="activity"&&/همه نقش/.test(q))delete f.role;
  if(expert){f.expert=expert.name;f.expertId=expert.id;}
  else if(typeof ai.expert==="string"&&mentions(q,ai.expert)&&!f.expert)f.expert=trim(ai.expert);
  if(/همه کارشناس|کل کارشناس|تمام کارشناس|کل شرکت/.test(q)){delete f.expert;delete f.expertId;}
  if(req||/^\d{5,14}$/.test(ai.request))f.request=req||String(ai.request);
  for(const k of ["supplier","item"])if(typeof ai[k]==="string"&&trim(ai[k]))f[k]=trim(ai[k]);
  if(f.view==="requests"&&f.supplier)f.view="suppliers";
  const span=q.match(/(\d{1,3})\s*روز/);
  const days=/امروز/.test(q)?1:/دیروز/.test(q)?2:span?+span[1]:/هفته اخیر|هفته گذشته/.test(q)?7:/ماه اخیر|ماه گذشته/.test(q)?30:Number(ai.days);
  if(Number.isInteger(days)&&days>0&&days<=3650){f.days=days;f.yesterday=/دیروز/.test(q);delete f.from;delete f.to;}
  const dates=q.match(/1[34]\d\d\/\d\d\/\d\d/g)||[];
  for(const [i,k] of ["from","to"].entries()){
    const v=dates[i]||ai[k];
    if(/^1[34]\d\d\/\d\d\/\d\d$/.test(v)){f[k]=v;delete f.days;delete f.yesterday;}
  }
  if(/کل دوره|همه زمان/.test(q)){delete f.days;delete f.from;delete f.to;}
  f.chart=match([[/دایره|دونات/,"donut"],[/خطی|روند/,"line"],[/میله|ستونی/,"bar"]])||allowed({bar:1,line:1,donut:1},ai.chart)||f.chart||"bar";
  f.pending=ai.pending===true||/منتظر|باز|در انتظار|بررسی نشده|نخوانده|دیده ?نشده|خوانده ?نشده|هشدار جدید/.test(q);
  f.unanswered=ai.unanswered===true||/بی پاسخ|بدون پاسخ|پاسخ نداد/.test(q);
  f.monthly=/ماهانه/.test(q);
  f.deskOnly=/روی میز/.test(q);
  f.ongoing=f.view==="tenders"&&/جاری|فعال|در جریان|در حال برگزاری/.test(q);
  if(f.view==="tenders")delete f.stage;
  return f;
}

// Preserve request IDs as strings. Each request contributes exactly once even
// when several experts, items, offers or alternative brands belong to it.
export async function makeReport(env,f,projects,people,page=0) {
  const db=env.DB,now=Date.now(),experts=new Map(people.map(e=>[e.id,e.name]));
  const firstDay=f.days?day(now-(f.days-1)*DAY):f.from,lastDay=f.yesterday?day(now-DAY):f.to;
  if(f.view==="progress")return milestones(env,f,projects,page,{all,day,now,firstDay,lastDay,projectOf,norm,n,object,experts});
  const inRange=d=>!(firstDay&&(!d||d<firstDay)||lastDay&&(!d||d>lastDay));
  const operational=["activity","decisions","alerts","assignments","tenders","messages","quotes","results","commission","files","suppliers"].includes(f.view);
  const from=operational?null:firstDay,to=operational?null:lastDay;
  const needsRequests=!operational||!!(f.projects?.length||f.request||f.stage||f.item||f.view==="activity");
  const [base,work,items]=!needsRequests?[[],[],[]]:await Promise.all([
    loadRangeRows(env,{from,to}),
    all(db,"SELECT id,request_id,expert_id,dispatched_at,deadline_at,viewed_at,closed_at,commission_at FROM assignments"),
    all(db,"SELECT id,request_id,assignment_id,title,qty,unit,state,commission_ok FROM items")
  ]);
  const expertIds=new Set(people.filter(e=>f.expertId?e.id===f.expertId:[e.name,e.label].some(x=>norm(x).includes(norm(f.expert)))).map(e=>e.id));
  const assignments=groupBy(work,r=>r.request_id),goods=groupBy(items,r=>r.request_id);
  const byWork=new Map(work.map(a=>[a.id,a]));
  const matches=(a,b)=>!b||norm(a).includes(norm(b));
  const project=r=>projectOf(projects,r.party,r.center)?.name||r.center||r.party||"بدون پروژه";
  const core=[],projectNames=new Set(projects.map(p=>p.name));
  for(const r of base){
    if(f.request&&r.id!==f.request)continue;
    const name=project(r);
    if(f.projects?.length&&!f.projects.some(p=>projectNames.has(p)?p===name:matches(name,p)))continue;
    const as=assignments.get(r.id)||[],gs=goods.get(r.id)||[];
    if(f.expert&&!as.some(a=>expertIds.has(a.expert_id))&&!matches(r.sx,f.expert))continue;
    if(f.item&&!gs.some(g=>matches(g.title,f.item)))continue;
    if(f.deskOnly&&!gs.some(g=>g.state==="open"))continue;
    const alive=gs.filter(g=>g.state==="open");
    const open=!!(r.n-r.nc-r.ns-r.nh>0);
    const current=as.filter(a=>a.dispatched_at&&!a.closed_at&&alive.some(i=>i.assignment_id===a.id));
    const commission=current.some(a=>a.commission_at);
    const stage=open?(commission?"commission":current.length?"working":"waiting"):r.nh?"hold":r.nc?"closed":r.ns?"stop":"waiting";
    const late=open&&current.some(a=>a.deadline_at&&a.deadline_at<now);
    if(f.stage&&!(f.stage==="late"?late:f.stage==="open"?open:stage===f.stage))continue;
    core.push({id:r.id,date:r.date,name,stage,late,open,as,gs,qty:r.n,
      people:[...new Set(as.map(a=>experts.get(a.expert_id)).filter(Boolean))].join("، ")||r.sx||"—",status:requestStatus(r)});
  }
  const dict=new Map(core.map(r=>[r.id,r]));
  const grouped=(values,get)=>[...groupBy(values,get)].map(([k,v])=>[k,v.length]).sort((a,b)=>b[1]-a[1]);
  const summary=rs=>[rs.length,count(rs,r=>r.open),count(rs,r=>r.stage==="working"),count(rs,r=>r.stage==="commission"),count(rs,r=>r.late),count(rs,r=>r.stage==="closed")];
  const [total,open,working,comm,late,closed]=summary(core);
  const suffix=[f.deskOnly&&"میز خرید",f.ongoing&&"جاری",f.pending&&(f.view==="alerts"||f.view==="decisions")&&"در انتظار بررسی",f.projects?.join(" و "),f.request&&"درخواست "+f.request,f.expert,f.item,f.supplier,roles[f.role],stages[f.stage],firstDay&&"از "+firstDay,lastDay&&"تا "+lastDay].filter(Boolean).join(" · ");
  let title=views[f.view],columns=[],rows=[],chart=[],kpis=[],reply="",unit="ردیف",details="",links=[];
  const baseCols=["کل","باز","در حال انجام","کمیسیون","معوق","بسته"];
  const overview=()=>{
    kpis=[["کل درخواست‌ها",total],["باز",open],["در حال انجام",working],["در کمیسیون",comm],["عقب‌افتاده",late],["بسته",closed]];
    reply=(suffix?suffix+"، ":"")+"از "+n(total)+" درخواست، "+n(open)+" درخواست باز است. از این تعداد "+n(working)+" در حال انجام، "+n(comm)+" در کمیسیون و "+n(open-working-comm)+" در انتظار ارجاع است.";
    if(late)reply+=" "+n(late)+" درخواست از مهلت گذشته است.";
    details="هر درخواست یک بار شمرده می‌شود. از میان اقلام باز، مرحلهٔ کمیسیون بر ارجاع عادی اولویت دارد. معوق زیرمجموعهٔ باز است. تعلیق و توقف جدا هستند.";
  };
  if(f.view==="requests"){
    overview();
    columns=["درخواست","پروژه","کارشناس","تاریخ","اقلام","مرحله","مهلت","وضعیت ثبت‌شده"];
    rows=core.map(r=>[r.id,r.name,r.people,r.date,r.qty,stages[r.stage],r.late?"معوق":"—",r.status]);
    links=core.map(r=>r.gs.length?r.id:false);
    chart=grouped(core,r=>stages[r.stage]);unit="درخواست";
  }else if(f.view==="projects"||f.view==="trend"){
    overview();
    const trend=f.view==="trend",key=trend?r=>r.date.slice(0,f.monthly?7:10):r=>r.name;
    columns=[trend?"تاریخ":"پروژه",...baseCols];
    rows=[...groupBy(core,key)].map(([k,g])=>[k,...summary(g)]).sort((a,b)=>trend?a[0].localeCompare(b[0]):b[1]-a[1]);
    chart=rows.map(r=>r.slice(0,2));unit=trend?"بازه":"پروژه";
    if(!trend&&rows.length)reply+=" بیشترین تعداد مربوط به "+rows[0][0]+" با "+n(rows[0][1])+" درخواست است.";
  }else if(f.view==="experts"){
    columns=["کارشناس",...baseCols,"ارسال‌نشده","دیده‌نشده","اقلام فعال"];
    const list=work.filter(a=>dict.has(a.request_id)&&expertIds.has(a.expert_id));
    const byId=groupBy(list,a=>a.expert_id);
    for(const [id,as] of byId){
      const records=as.map(a=>{
        const active=dict.get(a.request_id).gs.filter(i=>i.assignment_id===a.id&&i.state==="open").length;
        return {active,open:!!active,stage:active?(a.commission_at?"commission":a.dispatched_at?"working":"waiting"):a.closed_at?"closed":"other",late:active&&a.dispatched_at&&a.deadline_at&&a.deadline_at<now};
      });
      rows.push([experts.get(id),...summary(records),count(as,a=>!a.dispatched_at),count(as,a=>a.dispatched_at&&!a.viewed_at&&!a.closed_at),records.reduce((s,r)=>s+r.active,0)]);
    }
    rows.sort((a,b)=>b[2]-a[2]);chart=rows.map(r=>[r[0],r[2]]);
    unit="کارشناس";kpis=[["کارشناسان",rows.length],["ارجاع",list.length],["باز",rows.reduce((s,r)=>s+r[2],0)],["معوق",rows.reduce((s,r)=>s+r[5],0)]];
    if(rows.length)reply=n(rows.length)+" کارشناس "+n(list.length)+" ارجاع دارند. "+rows[0][0]+" با "+n(rows[0][2])+" ارجاع باز در صدر جدول است.";
    details="هر ردیف بر اساس ارجاع‌های همان کارشناس است. نمودار تعداد ارجاع باز را نشان می‌دهد.";
  }else if(f.view==="items"){
    columns=["درخواست","عنوان کالا","پروژه","کارشناس","مقدار","واحد","وضعیت","تأیید کمیسیون"];
    for(const r of core)for(const i of r.gs){
      const eid=byWork.get(i.assignment_id)?.expert_id;
      if((f.expert&&!expertIds.has(eid))||!matches(i.title,f.item))continue;
      rows.push([r.id,i.title,r.name,experts.get(eid),i.qty,i.unit,states[i.state]||i.state,i.commission_ok?"بله":"خیر"]);
    }
    unit="قلم";chart=grouped(rows,r=>r[6]);details="فقط اقلام دارای ردیف در میز کار. بایگانی خلاصهٔ راهکاران جزئیات اقلام را ندارد.";
  }else{
    // Fixed projections only. No raw event payloads, login codes or file URLs.
    const sources={
      activity:["SELECT at,actor,kind,request_id FROM events","رویداد"],
      assignments:["SELECT at,actor,action,request_id,expert_id,days,deadline_at FROM assignment_log","ارجاع"],
      decisions:["SELECT d.id,d.requested_at at,a.request_id,d.expert_id,d.action,d.approved_at,d.rejected_at FROM decisions d JOIN assignments a ON a.id=d.assignment_id","تصمیم"],
      alerts:["SELECT id,at,request_id,expert_id,title,ack_m,ack_s FROM alarms","هشدار"],
      quotes:["SELECT q.updated_at at,a.request_id,a.expert_id,q.supplier_name supplier,i.title,q.brand,q.price,q.unit,q.qty,q.discount,q.saved,q.final,q.unavailable,q.pay,q.credit_months FROM quotes q JOIN assignments a ON a.id=q.assignment_id JOIN items i ON i.id=q.item_id","استعلام"],
      suppliers:["SELECT l.updated_at at,t.request_id,a.expert_id,s.name supplier,l.title,l.state,l.unavailable FROM sp_lines l JOIN sp_threads t ON t.id=l.thread_id JOIN assignments a ON a.id=t.assignment_id JOIN sp_suppliers s ON s.id=t.supplier_id","ردیف دعوت"],
      messages:["SELECT m.at,t.request_id,a.expert_id,s.name supplier,m.who,m.kind FROM sp_msgs m JOIN sp_threads t ON m.thread_id=t.id JOIN assignments a ON a.id=t.assignment_id JOIN sp_suppliers s ON s.id=t.supplier_id","پیام"],
      results:["SELECT c.at,c.request_id,a.expert_id,c.winner supplier,c.price,c.reason,i.title,c.by actor FROM commission_results c JOIN items i ON i.id=c.item_id LEFT JOIN assignments a ON a.id=i.assignment_id","نتیجه"],
      files:["SELECT p.uploaded_at at,a.request_id,a.expert_id,p.supplier_name supplier,p.source,p.extract_state FROM proformas p JOIN assignments a ON a.id=p.assignment_id","پیش‌فاکتور"],
      tenders:["SELECT updated_at at,code,title,qty,unit,state,best_amount,start_at,end_at FROM tenders","مناقصه"],
      commission:["SELECT at,commission_no,expert_id,request_id,channel FROM commission_tables","جدول"]
    };
    const [sql,label]=sources[f.view];unit=label;
    const scope=f.projects?.length||f.request||f.stage||f.item;
    const input=await all(db,sql+" ORDER BY at DESC");
    const data=input.filter(r=>(!f.ongoing||(r.state==="scheduled"&&r.start_at<=now&&r.end_at>now))&&(!scope||dict.has(r.request_id))&&(!firstDay&&!lastDay||inRange(day(r.at)))&&
      (!f.role||r.actor?.split(":")[0]===f.role)&&(!f.expert||expertIds.has(r.expert_id||(r.actor?.startsWith("expert:")&&Number(r.actor.split(":")[1]))))&&
      matches(r.supplier,f.supplier)&&(!f.item||!r.title||matches(r.title,f.item))&&
      !(f.pending&&((f.view==="decisions"&&(r.approved_at||r.rejected_at))||(f.view==="alerts"&&r.ack_m)))&&
      !(f.unanswered&&f.view==="suppliers"&&(r.unavailable||!["new","draft","ready","returned"].includes(r.state))));
    const rid=r=>r.request_id||"—",ex=r=>experts.get(r.expert_id)||"—",by=r=>roleName(r.actor,experts),date=r=>stamp(r.at);
    const schemas={
      activity:[["زمان","انجام‌دهنده","رویداد","درخواست","پروژه"],r=>[date(r),by(r),events[r.kind]||r.kind,rid(r),dict.get(r.request_id)?.name],2],
      assignments:[["زمان","ارجاع‌دهنده","عملیات","کارشناس","درخواست","روز","مهلت"],r=>[date(r),by(r),events[r.action]||r.action,ex(r),rid(r),r.days,stamp(r.deadline_at)],3],
      decisions:[["شناسه","درخواست","کارشناس","تصمیم","وضعیت","ثبت"],r=>[r.id,rid(r),ex(r),actions[r.action]||r.action,r.approved_at?"تأیید":r.rejected_at?"رد":"منتظر",date(r)],4],
      alerts:[["شناسه","هشدار","درخواست","زمان","مدیر","پشتیبانی"],r=>[r.id,r.title,rid(r),date(r),r.ack_m?"دیده":"ندیده",r.ack_s?"دیده":"ندیده"],1],
      quotes:[["درخواست","کالا","فروشنده","برند","فی (ریال)","واحد","تعداد","تخفیف","پرداخت","وضعیت","کارشناس","زمان"],r=>[rid(r),r.title,r.supplier,r.brand,r.price,r.unit,r.qty,r.discount,(r.pay||"")+(r.credit_months?" "+r.credit_months+" ماهه":""),r.unavailable?"عدم تأمین":r.final?"نهایی":r.saved?"موقت":"پیش‌نویس",ex(r),date(r)],9],
      suppliers:[["فروشنده","درخواست","کالا","وضعیت","کارشناس","آخرین تغییر"],r=>[r.supplier,rid(r),r.title,r.unavailable?"عدم تأمین":states[r.state]||r.state,ex(r),date(r)],3],
      messages:[["زمان","درخواست","فروشنده","فرستنده","نوع","کارشناس"],r=>[date(r),rid(r),r.supplier,r.who==="s"?"فروشنده":r.who==="e"?"کارشناس":"سامانه",r.kind,ex(r)],3],
      results:[["درخواست","قلم","برنده","قیمت (ریال)","دلیل","ثبت‌کننده","زمان"],r=>[rid(r),r.title,r.supplier,r.price,r.reason,by(r),date(r)],2],
      files:[["درخواست","فروشنده","کارشناس","منبع","خوانش","زمان"],r=>[rid(r),r.supplier,ex(r),r.source||"بارگذاری",r.extract_state,date(r)],2],
      tenders:[["کد","عنوان","وضعیت","مقدار","واحد","بهترین پیشنهاد","شروع","پایان"],r=>[r.code,r.title,states[r.state]||r.state,r.qty,r.unit,r.best_amount,stamp(r.start_at),stamp(r.end_at)],2],
      commission:[["شماره","درخواست","کارشناس","زمان","کانال"],r=>[r.commission_no,rid(r),ex(r),date(r),r.channel],2]
    };
    const [cols,render,axis]=schemas[f.view];columns=cols;rows=data.map(render);
    chart=grouped(rows,r=>r[axis]||"نامشخص");
    if(f.view==="decisions"||f.view==="alerts")links=data.map(r=>f.view==="alerts"?!r.ack_m&&r.id:!(r.approved_at||r.rejected_at)&&r.id);
    if(f.view==="activity")details="گزارش رویدادهای ثبت‌شدهٔ سامانه. سابقهٔ تنظیمات محرمانه و محتوای پیام‌ها نمایش داده نمی‌شود.";
    if(f.view==="suppliers"||f.view==="quotes")kpis=[["فروشنده",new Set(data.map(r=>r.supplier)).size],[unit,rows.length],["نهایی",count(data,r=>!r.unavailable&&(r.final||r.state==="final"))],["عدم تأمین",count(data,r=>r.unavailable)]];
  }
  if(f.view==="suppliers"&&rows.length){
    const waiting=rows.filter(r=>["جدید","پیش‌نویس","آماده ارسال","برگشتی"].includes(r[3])).length;
    reply=(suffix?suffix+"، ":"")+n(kpis[0][1])+" تأمین‌کننده برای "+n(rows.length)+" ردیف دعوت شده‌اند. "+n(kpis[2][1])+" ردیف نهایی و "+n(waiting)+" ردیف در انتظار پاسخ است.";
    details="هر ردیف یک قلم از دعوت یک فروشنده است. پیش‌نویس، آمادهٔ ارسال، برگشتی و جدید در انتظار پاسخ هستند.";
  }
  if(!kpis.length)kpis=[[unit,rows.length],...chart.slice(0,3)];
  if(!reply)reply=title+(suffix?"، "+suffix:"")+"، "+n(rows.length)+" "+unit+" ثبت شده است."+(chart.length?" بیشترین تعداد مربوط به "+chart[0][0]+" با "+n(chart[0][1])+" مورد است.":"");
  if(f.view==="items"&&!rows.length&&f.request&&core.length&&!core[0].gs.length)reply="فقط خلاصهٔ این درخواست در بایگانی موجود است.";
  else if(!rows.length)reply="برای "+title+(suffix?"، "+suffix:"")+" موردی با این فیلترها پیدا نکردم.";
  if(f.view==="requests"&&f.request&&rows.length)reply="درخواست "+rows[0][0]+" در "+rows[0][1]+"، "+rows[0][5]+" است. کارشناس "+rows[0][2]+"، "+n(rows[0][4])+" قلم.";
  page=Math.min(page,Math.max(0,Math.ceil(rows.length/60)-1));
  const offset=page*60;
  return {at:now,view:f.view,title,suffix,details,kpis,chart:f.view==="trend"?chart.slice(-18):chart.slice(0,12),style:f.chart,
    columns,rows:rows.slice(offset,offset+60),links:links.slice(offset,offset+60),page,total:rows.length,unit,reply,chartCount:chart.length};
}
async function remember(db,owner,asked,reply,filters){
  const version=Date.now();
  await db.batch([
    db.prepare("INSERT INTO director_turns(owner,asked,reply,filters,at) VALUES (?,?,?,?,?)").bind(owner,asked,reply,JSON.stringify(filters),version),
    db.prepare("DELETE FROM director_turns WHERE owner=? AND id NOT IN (SELECT id FROM director_turns WHERE owner=? ORDER BY id DESC LIMIT 40)").bind(owner,owner)
  ]);
  return version;
}
export async function directorRoute(request,env,path,url,{requireManager,readJson,json}){
  const token=request.headers.get("X-Manager-Code")||"";
  const db=env.DB;
  if(request.method!=="POST")throw new HttpError("روش نامعتبر",405);
  if(path==="/director/link"){
    if(token.startsWith("dir_"))throw new HttpError("صدور لینک فقط با ورود اصلی مدیر امکان‌پذیر است.",403);
    await requireManager(request,env);
    return json(await directorLink(env,await readJson(request)));
  }
  if(path==="/director/login"){
    const session=await directorLogin(env,await readJson(request));
    return json({...session,catalog:session.executive?companyCatalog:[]});
  }
  const grant=await directorSession(env,token),owner=grant.id;
  if(path==="/director/pulse"||path==="/director/extend"){
    if(!grant.executive)throw new HttpError("این بخش ویژهٔ مدیرعامل است.",403);
    if(path==="/director/pulse")return json(await executivePulse(env));
    const expires=Date.now()+90*86400000;
    await db.prepare("UPDATE director_links SET expires=? WHERE id=?").bind(expires,owner).run();
    return json({expires});
  }
  const ex={id:"director-"+owner};
  if(["/director/listen","/director/speak"].includes(path))return voiceRoute(request,env,ex,path.replace("/director","/expert-assistant"),url,{json,readJson});
  if(path==="/director/logout"){
    await db.prepare("DELETE FROM director_sessions WHERE h=?").bind(grant.h).run();return json({ok:true});
  }
  if(path==="/director/forget"){
    await db.prepare("DELETE FROM director_turns WHERE owner=?").bind(owner).run();return json({ok:true});
  }
  const history=await all(db,"SELECT asked,reply,filters,at FROM director_turns WHERE owner=? ORDER BY id DESC LIMIT 12",owner);
  if(path==="/director/session")return json({history:history.map(({asked,reply,at,filters})=>{
    const f=object(filters);
    return {asked,reply,at,...(grant.executive&&companyView(f.view)&&f.term?{view:f.view,term:f.term}:{})};
  }),expires:grant.expires});
  if(path!=="/director/ask")throw new HttpError("مسیر نامعتبر",404);
  const b=await readJson(request);
  limitAssistant(ex.id,b.refresh?"refresh":"director");
  const asked=trim(b.text,700),prev=object(history[0]?.filters);
  // Older conversation filters stored the display name only. Recover the
  // unique identity for follow-ups without guessing from a partial match.
  const q=norm(asked).replace(/(پروژه|مناقصه) ی /g,"$1 ").replace(/حشدار/g,"هشدار").replace(/تعیید/g,"تایید");
  if(b.view&&!companyView(b.view))throw new HttpError("عنوان گزارش معتبر نیست.",422);
  const selected=companyView(b.view)?b.view:null;
  const named=Object.keys(companyViews).find(k=>norm(companyViews[k])===q);
  const domain=selected||named||companyIntent(q);
  if(domain&&!grant.executive)throw new HttpError("این گزارش در دسترسی مدیرعامل قرار دارد.",403);
  if(!q&&!b.refresh&&!selected)throw new HttpError("سؤال را بگویید یا بنویسید.",422);
  if(/یادت|گفتگوی قبل|گفت و گوی قبل|صحبت قبل|دفعه قبل|سوال قبلی|چه پرسیدم|چی پرسیدم|حافظه/.test(q))return json({reply:history.length?"آخرین درخواست شما «"+history[0].asked+"» بود. "+history[0].reply:"هنوز گزارشی در حافظه ندارم.",history:true});
  if(/^(سلام|سلام دیده بان|سلام دیده بان اریانا|سلام اریانا|راهنما|چه کارهایی می کنی|چه کار می کنی|کمک)([؟!، .]*)$/.test(q))return json({reply:"سلام و عرض ادب. به دیده‌بان آریانا خوش آمدید. لطفاً بفرمایید گزارش کدام بخش یا پروژه را خدمتتان ارائه کنم؟"});
  if(grant.executive&&/پنل پشتیبانی|میز پشتیبانی|مرکز پشتیبانی/.test(q)&&/باز کن|وارد شو|برو/.test(q))return json({panel:"support",reply:"مرکز پشتیبانی در اختیار شماست."});
  if(!b.refresh&&!domain&&/حذف کن|بفرست|ارسال کن|تایید کن|رد کن|ارجاع بده|تغییر بده|ثبت کن|لغو کن|ببند|باز کن/.test(q)){
    const panel=/تایید کن|رد کن|تصمیم|رویداد/.test(q)?"log":/مهلت هوشمند/.test(q)?"dl":/ارجاع هوشمند/.test(q)?"asg":/تنظیم اعلان/.test(q)?"alerts":/گزارش/.test(q)?"reports":/کارشناس جدید|مدیریت کارشناسان/.test(q)?"experts":"desk";
    return json({reply:"میز مدیریت باز شد. جزئیات عملیات را بررسی و تأیید کنید.",panel});
  }
  const [settings,people]=await Promise.all([getSettings(env),all(db,"SELECT id,name,label FROM experts")]);
  if(prev.expert&&!prev.expertId){
    const same=people.filter(p=>[p.name,p.label].some(x=>norm(x)===norm(prev.expert)));
    if(same.length===1)prev.expertId=same[0].id;
  }
  const projects=reportProjects(settings);
  const direct=/^(اقلام خرید|فعالیت کارشناسان|مناقصات جاری|درخواست های باز روی میز|تصمیم های در انتظار|هشدارهای دیده نشده|وضعیت درخواست ها|نمای کلی|درخواست های باز|درخواست های عقب افتاده|عملکرد کارشناسان|مقایسه پروژه ها|رویدادها|هشدارها|نتایج کمیسیون|تصمیم های مدیریتی|وضعیت درخواست های پروژه هروی|روند درخواست ها|مکاتبات|مناقصات|پیش فاکتورها|سوابق ارجاع|استعلام قیمت|پاسخ تامین کنندگان|جدول های کمیسیون|فعالیت مدیر پشتیبانی|فعالیت پشتیبان|فعالیت کارشناسان)$/.test(q);
  const quick=/^(?:سلام[، ]+)?(?:وضعیت |وضعیت همه )?درخواست ?های? (?:پروژه )?هروی(?: چطور(?:ه| است)| چجوریه| چیه| رو بگو| را بگو| چه طوره)?[؟?.! ]*$/.test(q);
  const interactive=!b.refresh&&!b.detail&&!domain;
  const person=interactive?identify(q,people,norm):{};
  if(person.ask)return json({reply:person.ask,clarify:true});
  const focus=interactive?localFocus(q,prev,person.person):"";
  const followProgress=interactive&&prev.view==="progress"&&!deadlineLanguage.test(q)&&
    /^(?:کدوما|کدام ها|کدوم ها|شماره هاش|از (?:این|اون)|همون|همین|فقط |نمودار|برای ایشان)|چندتاش|چطور[؟? ]*$/.test(q);
  const easy=focus&&simpleProgress(q,person.person,norm);
  const counted=fastCount(q,projects)&&!followProgress;
  if(!b.refresh&&numberQuery(q)&&/مراوده|مناقص[^ها ]|مناغص/.test(q))
    return json({reply:"آیا منظور شما تعداد مناقصه‌های جاری است؟ لطفاً نام گزارش را دوباره بفرمایید.",clarify:true});
  const ai=!easy&&!b.refresh&&!direct&&!quick&&!counted&&!b.detail&&!selected&&!named?await interpret(env,asked,prev,grant.executive):null;
  if(interactive&&ai?.clarify===true&&!focus&&!followProgress)
    return json({clarify:true,reply:"برای اینکه عدد اشتباه ندهم، لطفاً بفرمایید کدام گزارش یا مرحله و چه محدوده‌ای مدنظر شماست؟"});
  const semantic=interactive&&ai?.view==="progress"&&allowed(meanings,ai.focus);
  const intent=focus==="commission"&&semantic&&semantic!=="overview"?semantic:focus||semantic;
  if(!intent&&!followProgress&&!b.refresh&&!domain&&numberQuery(q)&&!counted&&(!ai||ai.view==="requests"&&!allowed(stages,ai.stage)&&!ai.follow&&!ai.expert&&!ai.project||ai.unsupported)&&
    !/پروژه|درخواست|پیگیری|همین|قبلی|اون|شون|تاش|هشدار|اعلان|تصمیم|مناقص|کمیسیون|تامین|استعلام|کارشناس|مکاتبات/.test(q))
    return json({reply:"موضوع شمارش مشخص نیست. لطفاً نام بخش یا گزارش را دوباره بفرمایید.",clarify:true});
  if(!intent&&!followProgress&&!domain&&ai?.unsupported&&!/پروژه|درخواست|گزارش|کارشناس|کمیسیون|جدول|نمودار|استعلام|وضعیت|هشدار|تامین کننده/.test(q))return json({reply:"برای این پرسش گزارش قابل اتکایی ندارم. می‌توانید وضعیت پروژه، ارجاع‌ها، قیمت‌ها یا تصمیم‌ها را بپرسید."});
  const f=b.refresh?prev:b.detail&&/^\d{1,20}$/.test(b.detail)?{view:"items",request:b.detail,chart:"bar",
    ...(prev.view==="progress"?{expert:prev.expert,expertId:prev.expertId,item:prev.item}:{})}:parse(q,prev,projects,people,{...ai,follow:followProgress||ai?.follow===true});
  if(interactive){
    if(deadlineLanguage.test(q)&&!focus&&(!ai?.view||ai.view==="requests")){
      f.view="requests";f.stage="late";
    }
    if(f.expert&&!f.expertId){
      const match=identify(q,people,norm,ai?.expert);
      if(match.person){f.expertId=match.person.id;f.expert=match.person.name;}
      else if(!companyView(ai?.view))return json({clarify:true,reply:match.ask||"لطفاً نام کارشناس را دقیق‌تر بفرمایید تا آمار شخص دیگری نمایش داده نشود."});
    }
    const breakdown=/به تفکیک کارشناس|کدام کارشناس|کدوم کارشناس|کدوم یک از کارشناس|هر کارشناس|بین کارشناس|مقایسه کارشناس/.test(q)||ai?.byExpert===true;
    const same=followProgress&&!/فعالیت|اطلاعات|جزئیات|فاکتور|پیام|مکاتبات|بازها|اقلام|عقب افتاده|قیمت|عملکرد/.test(q);
    if(intent||same||f.view==="progress"||prev.view==="progress"&&breakdown&&/به تفکیک|همین|از بین/.test(q)){
      if(f.supplier)
        return json({clarify:true,reply:"این گزارش برای یک کارشناس یا مجموع ارجاع‌هاست. لطفاً نام کارشناس یا پروژه را مشخص بفرمایید."});
      f.view="progress";
      f.focus=intent||((same||breakdown)&&prev.focus||"overview");
      if(breakdown){delete f.expert;delete f.expertId;f.byExpert=true;}
      if(f.expertId)delete f.byExpert;
      if(f.byExpert){
        f.ascending=ai?.ascending===true||/کمترین/.test(q);
        f.byLines=ai?.byLines===true||/استعلام/.test(q)&&!/درخواست/.test(q);
      }
      if(prev.view==="progress"&&prev.focus!=="overview"&&prev.focus!==f.focus&&
        (ai?.subset===true||/از این|از اون|از بین|همین|همون|چندتاش/.test(q)))
        f.subset=[...new Set([...(prev.subset||[]),prev.focus])];
      if(f.expertId!==prev.expertId)delete f.subset;
      delete f.stage;delete f.role;delete f.term;
    }else{delete f.focus;delete f.subset;delete f.byExpert;delete f.byLines;delete f.ascending;}
  }
  if(!b.refresh){
    if(counted)f.counted=true;else delete f.counted;
    if(selected||named){
      for(const key of Object.keys(f))delete f[key];
      f.chart="bar";
    }
    const executiveView=domain||(f.view!=="progress"&&companyView(ai?.view)?ai.view:null);
    if(executiveView){
      if(f.view!==executiveView)delete f.term;
      f.view=executiveView;
    }
    if(companyView(f.view)){
      if(!grant.executive)throw new HttpError("این گزارش ویژهٔ مدیرعامل است.",403);
      if(selected)f.term=trim(b.term,80);
      delete f.role;
      if(f.stage&&!selected&&!named)throw new HttpError("لطفاً برای بررسی مرحلهٔ درخواست، گزارش وضعیت درخواست‌ها را انتخاب فرمایید.",422);
    }
  }
  if(!domain&&!b.refresh&&!b.detail&&!direct&&!quick&&!ai&&f.view==="requests"&&!f.request&&!f.stage&&!f.projects?.length&&!/پروژه|درخواست|نمای کلی|مرور کلی|اوضاع شرکت|امار شرکت|وضعیت شرکت|خلاصه|نمودار|قبلی/.test(q))return json({reply:"لطفاً عنوان گزارش یا حوزهٔ مورد نظر را مشخص فرمایید. فهرست گزارش‌های موجود در مرکز گزارش‌ها در دسترس شماست."});
  if(!Object.hasOwn(views,f.view)&&!(grant.executive&&companyView(f.view)))throw new HttpError("گزارشی برای به‌روزرسانی انتخاب نشده است.",422);
  if(b.refresh&&b.version&&b.version!==history[0]?.at)throw new HttpError("گزارش در نشست دیگری تغییر کرده است. دوباره سؤال کنید.",409);
  const page=Math.min(100000,Math.max(0,parseInt(b.page,10)||0));
  const result=companyView(f.view)
    ?await companyReport(env,{...f,projectKeys:Object.fromEntries(projects.map(p=>[p.name,p.keys]))},page,{day,stamp})
    :await makeReport(env,f,projects,people,page);
  if(f.counted)countAnswer(f,result);
  result.version=b.preview?null:b.refresh?history[0]?.at:await remember(db,owner,asked||companyViews[f.view],result.reply,f);
  return json({...result,term:f.term||"",engine:ai?model:"database"});
}
