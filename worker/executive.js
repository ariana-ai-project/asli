// Executive report registry. Only these server-defined projections are queried.
// Source names, expressions and aggregations never come from the browser or a model.
import {HttpError} from "./http.js";
const registry=new Map();
function source(key,group,title,aliases,from,fields,axis,time="",sums=[],order=""){
  const cols=fields.split("|").map(x=>x.split(":"));
  registry.set(key,{group,title,aliases,from,cols,axis,time,sums,order});
}
const supply="خرید و پروژه‌ها",vendor="تأمین‌کنندگان",board="کمیسیون و مناقصات",office="حقوقی",ops="عملکرد و نظارت",ai="فناوری و هوش مصنوعی";
source("spend",supply,"سوابق و مبالغ خرید",/سوابق خرید|مبلغ خرید|ارزش خرید|هزینه خرید|خریدهای شرکت|جمع خرید|مجموع خرید/,"purchases","order_date:تاریخ|title:کالا|item_code:کد کالا|supplier:تأمین‌کننده|expert:کارشناس|qty:مقدار|unit:واحد|amount:مبلغ ثبت‌شده (ریال)|amount_adj:مبلغ تعدیل‌شده (ریال)|head:گروه",9,"date",[[7,"جمع مبلغ ثبت‌شده (ریال)"],[8,"جمع تعدیل‌شده (ریال)"]]);
source("incoming",supply,"درخواست‌های ثبت‌شده در میز",/درخواست های ورودی|درخواست های ثبت شده در میز|فوریت درخواست/,"requests","date:تاریخ|id:درخواست|center:مرکز|party:طرف مقابل|requester:متقاضی|req_type:نوع درخواست|buy_type:نوع خرید|urgency:فوریت|buy_flow:گردش خرید",2,"date");
source("indexPrices",supply,"فهرست شاخص‌های قیمت",/شاخص قیمت|شاخص های قیمت/,"price_index","code:کد|name:شاخص|source:منبع",2);
source("exchange",supply,"نرخ‌های ارز",/نرخ دلار|نرخ ارز|قیمت دلار|نرخ های ارز/,"usd_rates","jday:تاریخ|rate:نرخ|src:منبع|at:زمان ثبت",2,"3");
source("letters",supply,"نامه‌های خرید",/نامه های خرید|نامه های کمیسیون|مکاتبات اداری/,"letters l JOIN assignments a ON a.id=l.assignment_id LEFT JOIN experts x ON x.id=l.expert_id","l.updated_at:زمان|a.request_id:درخواست|x.name:کارشناس|l.state:وضعیت|l.voice_secs:ثانیه صدا",3,"0");
source("models",supply,"مدل‌های اقلام",/مدل های اقلام|لایه ویژگی|مدل کالا/,"item_models","created_at:زمان|request_id:درخواست|head:گروه کالا|model_no:مدل|origin:منشأ|state:وضعیت",5,"0");
source("vendors",vendor,"بانک فروشندگان",/بانک (فروشند|تامین)|فهرست فروشند|وندور لیست|فروشندگان شرکت|لیست تامین کنند/,"sreg","name:نام|kind:نوع|province:استان|city:شهر|role:نقش|country:کشور|verification:تأیید|imported_at:زمان ورود",2,"7");
source("directory",vendor,"فهرست تأمین‌کنندگان داخلی",/تامین کنندگان داخلی|تامین کنندگان ثبت شده/,"suppliers","created_at:زمان|name:نام|city:شهر|code:کد|site:وب‌سایت|phone:تلفن|email:ایمیل",2,"0");
source("grades",vendor,"رتبه‌بندی فروشندگان",/رتبه بندی فروشند|رتبه تامین|گرید تامین/,"supplier_grades","name:نام|code:کد|grade:رده",2);
source("discoveries",vendor,"جست‌وجوی هوشمند فروشندگان",/جست و جوی هوشمند|جستجوی هوشمند|فروشندگان پیشنهادی/,"search_suppliers","created_at:زمان|name:نام|request_id:درخواست|type:نوع|market:بازار|website:وب‌سایت|price_text:قیمت|price_unit:واحد",3,"0");
const thread=" JOIN sp_threads t ON t.id=m.thread_id JOIN sp_suppliers s ON s.id=t.supplier_id";
source("attachments",vendor,"پیوست‌های مکاتبات",/پیوست های مکاتبات|فایل های مکاتبات/,"sp_files m"+thread,"m.at:زمان|t.request_id:درخواست|s.name:تأمین‌کننده|m.label:موضوع|m.filename:پرونده|m.mime:قالب|m.size:بایت",3,"0");
source("bundles",vendor,"بسته‌های ارسالی فروشندگان",/بسته های ارسالی|بسته های فروشندگان/,"sp_bundles m"+thread,"m.created_at:ارسال|t.request_id:درخواست|s.name:تأمین‌کننده|m.state:وضعیت|m.pf_name:پیش‌فاکتور|m.comment:توضیح",3,"0");
source("contacts",vendor,"وضعیت مشاهده دعوت‌ها",/مشاهده دعوت|بازدید تامین|ورود تامین|لینک .*دیده/,"sp_threads t JOIN sp_suppliers s ON s.id=t.supplier_id","t.created_at:دعوت|t.request_id:درخواست|s.name:تأمین‌کننده|CASE WHEN t.panel_seen_at IS NOT NULL THEN 'ورود به پنل' WHEN t.link_opened_at IS NOT NULL THEN 'مشاهده لینک' ELSE 'بدون مشاهده' END:مرحله",3,"0");
source("bids",board,"پیشنهادهای مناقصه",/پیشنهادهای مناقصه|قیمت های مناقصه/,"tender_bids b JOIN tenders t ON t.id=b.tender_id","b.at:زمان|t.code:کد|t.title:عنوان|b.alias:شناسه شرکت‌کننده|b.amount:پیشنهاد|b.state:وضعیت",2,"0");
source("participants",board,"دعوت‌شدگان مناقصه",/دعوت شدگان مناقصه|شرکت کنندگان مناقصه/,"tender_invites i JOIN tenders t ON t.id=i.tender_id","t.created_at:زمان مناقصه|t.code:کد|t.title:عنوان|i.name:نام|i.sms_state:پیامک|i.source:منبع",4,"0");
source("packages",board,"پرونده‌های کمیسیون",/پرونده های کمیسیون|بسته های کمیسیون/,"commission_packages","at:زمان|request_id:درخواست|assignment_id:ارجاع|state:وضعیت",3,"0");
source("calls",board,"فراخوان‌های نهایی",/فراخوان/,"final_calls","at:زمان|request_id:درخواست|mode:شیوه|state:وضعیت|close_why:دلیل پایان",3,"0");
source("official",board,"پیش‌فاکتورهای رسمی",/پیش ?فاکتورهای رسمی/,"offpf f JOIN assignments a ON a.id=f.assignment_id","f.at:ثبت|a.request_id:درخواست|f.supplier_name:فروشنده|f.filename:فایل|f.stage:مرحله|f.state:وضعیت|f.valid_to:اعتبار|f.channel:کانال",5,"0");
source("law",office,"پرونده‌های حقوقی",/پرونده حقوقی|امور حقوقی|بخش حقوقی|وضعیت حقوقی|پرونده های حقوقی/,"legal_chats","updated_at:آخرین فعالیت|title:عنوان|last_seq:تعداد نوبت|in_tokens:توکن ورودی|out_tokens:توکن خروجی|cost_usd:هزینه دلاری|substr(id,1,8):شناسه", "month","0",[[2,"نوبت گفتگو"],[5,"هزینه دلاری"]]);
source("legalDocs",office,"اسناد حقوقی",/اسناد حقوقی|فایل های حقوقی/,"legal_files f LEFT JOIN legal_chats c ON c.id=f.chat_id","f.created_at:تاریخ|c.title:موضوع|f.name:سند|f.mime:قالب|f.purpose:کاربرد|f.size:بایت",3,"0");
source("legalWork",office,"فعالیت حقوقی",/فعالیت حقوقی|عملکرد حقوقی|هزینه حقوقی/,"legal_calls","at:زمان|kind:خدمت|in_tokens:توکن ورودی|out_tokens:توکن خروجی|cost_usd:هزینه دلاری",1,"0",[[4,"هزینه دلاری"]]);
source("legalTurns",office,"وضعیت پاسخ‌های حقوقی",/پاسخ های حقوقی|گفتگوهای حقوقی/,"legal_turns l LEFT JOIN legal_chats c ON c.id=l.chat_id","l.q_at:زمان|c.title:موضوع|l.seq:نوبت|l.state:وضعیت|l.tok:توکن",3,"0");
source("scores",ops,"امتیازهای کارشناسان",/امتیاز.*کارشناس/,"expert_scores s JOIN experts x ON x.id=s.expert_id","x.name:کارشناس|s.kind:نوع|s.key:معیار|s.score:امتیاز",0);
source("edits",ops,"ویرایش دستی استعلام‌ها",/ویرایش.*استعلام|تغییر.*استعلام|تغییر دستی/,"quote_edits q LEFT JOIN assignments a ON a.id=q.assignment_id","q.at:زمان|a.request_id:درخواست|q.quote_id:ردیف|q.by:ثبت‌کننده|q.channel:کانال|q.reason:دلیل",4,"0");
source("removed",ops,"استعلام‌های حذف‌شده",/استعلام.*حذف/,"quotes_deleted","deleted_at:زمان|request_id:درخواست|supplier_name:فروشنده|deleted_by:حذف‌کننده|channel:کانال",4,"0");
source("changes",ops,"تغییرات اقلام",/تغییرات اقلام|ویرایش کالا/,"item_changes","at:زمان|request_id:درخواست|item_id:قلم|actor:ثبت‌کننده|kind:نوع",4,"0");
source("closures",ops,"توقف و خاتمهٔ ارجاع‌ها",/خاتمه.*ارجاع|توقف.*ارجاع/,"closures","at:زمان|request_id:درخواست|actor:ثبت‌کننده|action:اقدام|closed:اقلام بسته",3,"0");
source("imports",ops,"ورود فایل‌های درخواست",/ورود فایل های درخواست|فایل های راهکاران/,"imports","imported_at:زمان|filename:فایل|row_count:ردیف|request_count:درخواست","month","0",[[2,"ردیف ورودی"]]);
source("calendar",ops,"تقویم تعطیلات",/تعطیل/,"holidays","date_j:تاریخ|title:مناسبت","month","date");
source("deliveries",ops,"وضعیت ارسال پیام‌ها",/وضعیت ارسال پیام|صف ارسال|صف پیام/,"outbox","created_at:زمان|channel:کانال|status:وضعیت|attempts:تلاش",2,"0");
source("sms",ops,"پیامک‌های تأمین‌کنندگان",/پیامک های تامین|امار پیامک/,"sp_sms m LEFT JOIN sp_threads t ON t.id=m.thread_id LEFT JOIN sp_suppliers s ON s.id=t.supplier_id","m.at:زمان|t.request_id:درخواست|s.name:تأمین‌کننده|m.kind:نوع",3,"0");
source("relay",ops,"وضعیت تحویل پیامک",/تحویل پیامک|صف پیامک/,"sms_outbox","at:زمان|kind:نوع|status:وضعیت",2,"0");
source("agents",ai,"عملکرد کارشناس هوشمند",/کارشناس هوشمند|کارشناسان هوشمند/,"ai_runs a LEFT JOIN experts x ON x.id=a.expert_id","a.updated_at:زمان|a.request_id:درخواست|x.name:کارشناس|a.state:وضعیت",3,"0");
source("usage",ai,"مصرف هوش مصنوعی خرید",/هزینه.*هوش مصنوعی|مصرف.*هوش مصنوعی|مصرف توکن|هزینه مدل/,"ai_calls","at:زمان|model:مدل|purpose:کاربرد|in_tok:ورودی|out_tok:خروجی|cost_usd:هزینه دلاری|ms:میلی‌ثانیه|status:وضعیت",1,"0",[[5,"هزینه دلاری"],[3,"توکن ورودی"],[4,"توکن خروجی"]]);
source("feedback",ai,"ارزیابی هوش مصنوعی",/ارزیابی هوش|بازخورد هوش/,"ai_feedback","at:زمان|request_id:درخواست|expert_name:کارشناس|model:مدل|kind:موضوع|stars:امتیاز|outcome:نتیجه",4,"0");
source("strategy",ai,"اسناد استراتژی خرید",/استراتژی خرید|سند راهبرد/,"cr_docs","created_at:زمان|head:گروه|version:نسخه|state:وضعیت|source:منبع|model:مدل|cost_usd:هزینه دلاری",3,"0",[[6,"هزینه دلاری"]]);
source("voiceJobs",ai,"پردازش پیام‌های صوتی",/پیام های صوتی|پردازش صوت/,"voice_jobs","created_at:زمان|bot:بات|secs:ثانیه|state:وضعیت|tries:تلاش",3,"0",[[2,"ثانیه"]]);
export const companyViews=Object.fromEntries([...registry].map(([key,v])=>[key,v.title]));
export const companyCatalog=[...registry].map(([view,{title,group}])=>({view,title,group}));
export const companyIntent=q=>[...registry].find(([,v])=>v.aliases.test(q))?.[0];
export const companyView=key=>registry.has(key);
const fa=v=>Number(v).toLocaleString("fa-IR",{maximumFractionDigits:5});
const status={pending:"در انتظار",open:"باز",queued:"در صف",sent:"ارسال شده",done:"انجام شده",failed:"ناموفق",closed:"بسته",draft:"پیش‌نویس",ok:"موفق",error:"خطا",submitted:"ارسال شده",approved:"تأیید شده",rejected:"رد شده",returned:"برگشتی"};
const caption=v=>Object.hasOwn(status,v)?status[v]:v;
const dayMs=86400000;
function midnight(value,day){
  let lo=Date.UTC(+value.slice(0,4)+620,0,1),hi=lo+3*366*dayMs;
  while(lo<hi){const m=Math.floor((lo+hi)/2);if(day(m)<value)lo=m+1;else hi=m;}
  if(day(lo)!==value)throw new HttpError("تاریخ شمسی معتبر نیست.",422);
  return lo;
}
export async function companyReport(env,f,page,{day,stamp}){
  const cfg=registry.get(f.view);
  if(!cfg)throw new HttpError("گزارش مشخص نیست.",422);
  const {from,cols,time,title,axis,group,sums}=cfg,now=Date.now();
  const base=from.split(" ")[0];
  const exists=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").bind(base).first();
  const d1=f.days?day(now-(f.days-1)*dayMs):f.from,d2=f.yesterday?day(now-dayMs):f.to;
  const suffix=[group,f.projects?.join(" و "),f.request,f.expert,f.supplier,f.item,f.term,d1&&"از "+d1,d2&&"تا "+d2].filter(Boolean).join(" · ");
  const columns=cols.map(c=>c[1]),unit="ردیف";
  const common={at:now,view:f.view,title,columns,unit,suffix,links:[],style:f.chart||"bar",searchable:true};
  if(!exists)return {...common,rows:[],kpis:[],chart:[],chartCount:0,page:0,total:0,unavailable:true,reply:"منبع «"+title+"» هنوز در این سامانه راه‌اندازی نشده است.",details:"داده در دسترس نیست."};
  const where=[],args=[];
  if((d1||d2)&&!time)throw new HttpError("این منبع تاریخ ثبت ندارد. لطفاً گزارش را بدون بازهٔ زمانی انتخاب فرمایید.",422);
  const when=cols[Number(time)]?.[0]||cols[0][0];
  if(d1){where.push(when+">=?");args.push(time==="date"?d1:midnight(d1,day));}
  if(d2){where.push(when+(time==="date"?"<=?":"<?"));args.push(time==="date"?d2:midnight(d2,day)+dayMs);}
  const requestField=cols.find(([,label])=>label==="درخواست")?.[0];
  if(f.projects?.length){
    if(!requestField)throw new HttpError("این منبع به پروژه متصل نیست. لطفاً گزارش سراسری را انتخاب فرمایید.",422);
    const patterns=f.projects.flatMap(p=>{const group=f.projectKeys?.[p];return group?.length?group:[p];});
    where.push(requestField+" IN (SELECT id FROM requests WHERE "+patterns.map(()=>"(instr(party,?) OR instr(center,?))").join(" OR ")+")");
    for(const p of patterns)args.push(p,p);
  }
  for(const [key,re] of [["request",/^درخواست$/],["expert",/^کارشناس$/],["supplier",/فروشنده|تأمین‌کننده|^نام$/],["item",/^کالا$|^گروه کالا$|^عنوان$/],["term",/./]]){
    const value=f[key];
    if(!value)continue;
    const fields=cols.filter(c=>re.test(c[1]));
    if(!fields.length)throw new HttpError("این فیلتر در گزارش «"+title+"» در دسترس نیست.",422);
    where.push("("+fields.map(([expr])=>key==="request"?expr+"=?":"instr(lower("+expr+"),lower(?))>0").join(" OR ")+")");
    for(const field of fields)args.push(value);
  }
  const query=" FROM "+from+(where.length?" WHERE "+where.join(" AND "):"");
  const field=axis==="month"?(time==="date"?"substr("+when+",1,7)":"strftime('%Y-%m',"+when+"/1000,'unixepoch')"):cols[axis][0];
  const read=(sql)=>env.DB.prepare(sql).bind(...args);
  const stats=await read("SELECT COUNT(*) n"+sums.map(([i],j)=>",SUM("+cols[i][0]+") s"+j).join("")+query).first();
  const total=stats.n;
  page=Math.min(page,Math.max(0,Math.ceil(total/60)-1));
  const select=cols.map(([c],i)=>c+" AS c"+i).join(",");
  const [values,buckets]=await Promise.all([
    env.DB.prepare("SELECT "+select+query+" ORDER BY "+(time?when+" DESC,":"")+cols.map((_,i)=>"c"+i).join(",")+" LIMIT 60 OFFSET ?").bind(...args,page*60).all(),
    read("SELECT "+field+" AS label,COUNT(*) AS n"+query+" GROUP BY 1 ORDER BY n DESC,1 LIMIT 13").all()
  ]);
  const rows=values.results.map(row=>cols.map(([,label],i)=>String(i)===time?stamp(row["c"+i]):label==="وضعیت"?caption(row["c"+i]):row["c"+i]));
  const chart=buckets.results.slice(0,12).map(r=>[caption(r.label)||"ثبت نشده",r.n]);
  const kpis=[["تعداد ردیف‌ها",total],...sums.map(([,label],i)=>[label,stats["s"+i]??0])];
  if(!sums.length)kpis.push(...chart.slice(0,3));
  let reply="در گزارش «"+title+"» "+fa(total)+" ردیف ثبت شده است.";
  if(total&&sums.length)reply+=" "+sums.map(([,label],i)=>label.replace(" (ریال)","")+" "+fa(stats["s"+i]??0)+(f.view==="spend"?" ریال":"")).join(" و ")+" است.";
  if(total&&!sums.length&&chart.length)reply+=" بیشترین تعداد مربوط به "+chart[0][0]+" با "+fa(chart[0][1])+" مورد است.";
  const details="منبع داده · "+group+" — "+title+" · نمودار بر اساس "+(axis==="month"?(time==="date"?"ماه":"ماه میلادی"):columns[axis])+(buckets.results.length>12?" · ۱۲ گروه نخست":"");
  return {...common,total,page,reply,chart,chartCount:chart.length,rows,kpis,details};
}

// Read-only snapshot for the home page. Count distinct requests, not assignments.
export async function executivePulse(env){
  const row=await env.DB.prepare(`SELECT
    (SELECT COUNT(DISTINCT request_id) FROM items WHERE state='open') AS open,
    (SELECT COUNT(*) FROM decisions WHERE approved_at IS NULL AND rejected_at IS NULL) AS pending,
    (SELECT COUNT(*) FROM tenders WHERE state='scheduled' AND start_at<=? AND end_at>?) AS tenders,
    (SELECT COUNT(*) FROM alarms WHERE ack_m IS NULL) AS alerts`).bind(Date.now(),Date.now()).first();
  return {at:Date.now(),...row};
}
