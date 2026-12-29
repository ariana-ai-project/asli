// Interpret the business milestone independently of the current desk status.
// A completed price line, a commission sheet and a closed case are distinct facts.
export const meanings={
  overview:"نتیجه کار و نهایی‌سازی درخواست با تفکیک مراحل",
  finals:"استعلام‌های تأیید نهایی شده",
  commission:"درخواست‌های رسیده به مرحلهٔ جدول کمیسیون",
  approved:"تأیید کمیسیون برای همهٔ اقلام ارجاع",
  closed:"خاتمهٔ رسمی همهٔ اقلام ارجاع",
  pending:"در انتظار تأیید کامل کمیسیون",
  missing:"بدون استعلام نهایی"
};
const personTitle=/^(?:جناب |سرکار |اقای |اقا |خانم |مهندس |دکتر |کارشناس )+/;
const personCue=/(?:^| )(?:اقای|خانم|مهندس|دکتر|اقا) +\S/;
const progressWords=/نهایی|نهائی|به (?:نتیجه|سرانجام)|به (?:پایان|اخر) رس|تموم|تمام کرد|جمع کرد|جمع بند|تعیین تکلیف|فیصله|مختوم|خاتمه|بسته|بست[ه ن]|کمیسیون/;
export function identify(q,people,norm,hint){
  const words=" "+q.replace(/[،,.؟?!:]/g," ")+" ";
  const clean=x=>norm(x).replace(personTitle,"").trim();
  const valid=s=>s.length>1&&!/^(کارشناس|خرید|پشتیبانی|مدیر|فروش|کارشناس خرید)$/.test(s);
  // Only accept a suggested identity that can be grounded in the question.
  const key=clean(hint);
  const hits=[];
  for(const p of people){
    for(const raw of [p.name,p.label]){
      const full=clean(raw);
      if(!valid(full))continue;
      for(const s of [full,full.split(" ").at(-1)]){
        if(!valid(s)||!words.includes(" "+s+" "))continue;
        if(!personCue.test(q)&&!progressWords.test(q)&&!(/عملکرد|کارشناس|درخواست|ارجاع|چطور|چی شد|استعلام|فعالیت/.test(q)||key===s||key&&full.endsWith(' '+key)))continue;
        hits.push([p,s.length]);
      }
    }
  }
  const best=hits.reduce((m,[,len])=>Math.max(m,len),0);
  const candidates=[...new Set(hits.filter(([,len])=>len===best).map(([p])=>p))];
  if(candidates.length>1)return {ask:"چند کارشناس با این نام پیدا کردم. لطفاً نام کامل یک کارشناس را بفرمایید."};
  if(candidates.length)return {person:candidates[0]};
  if(personCue.test(q)&&/درخواست|استعلام|کارشناس|عملکرد|کمیسیون/.test(q)&&!(/فروشنده|تامین کننده|متقاضی|مدیر /.test(q)))
    return {ask:"نام کارشناس را در فهرست کارشناسان پیدا نکردم. لطفاً نام کامل ایشان را بفرمایید."};
  return {};
}
// Do not short circuit the planner on an unfamiliar qualifier just because
// a familiar noun (such as commission) occurs somewhere in the utterance.
export function simpleProgress(q,person,norm){
  const words=q.replace(/[،,.؟?!]/g," ").split(" ");
  const names=new Set([norm(person?.name),norm(person?.label)].join(" ").split(" "));
  return words.every(s=>!s||names.has(s)||/^(?:اقا|اقای|خانم|مهندس|دکتر|کارشناس|شما|امروز|دیروز|الان|تا|چند|چندتا|تعداد|تا|ردیف|مورد|درخواست|درخواستها|استعلام|استعلامها|ها|های|رو|را|برای|از|توی|به|در|مرحله|نهایی|تایید|کرده|کردن|کرد|شد|شده|کمیسیون|کامل|گرفته|گرفت|خاتمه|رسمی|رسما|بسته|بست|داده|فرستاده|رسیده|داریم|داره|دارد|چندتاش|اینا|این|اون|کدوما|کدوم|شون|همین|همون)$/.test(s));
}
export function localFocus(q,prev,person){
  if(/فراخوان|مناقص|برنده|نتایج کمیسیون|نتیجه کمیسیون|عملیات|لاگ|رویداد|هشدار|تصمیم|فاکتور|تعداد جداول|چند (?:تا )?جدول|جدول های کمیسیون|گزارش کمیسیون|نامه های کمیسیون/.test(q))return "";
  const follow=prev.view==="progress"&&/از این|از اون|اینها|اینا|این ها|اون|همین|شون|تاش|کدوما|کدوم|حالا|چطور|کدام|تایید گرفت|تایید شد/.test(q);
  if(!person&&!follow&&!/درخواست|استعلام|کارشناس|ارجاع/.test(q))return "";
  if(/درخواست.*نهایی (?:نکرد|نشد)|بدون استعلام نهایی|استعلام.*نهایی (?:نکرد|نشد|ندار)/.test(q))return "missing";
  if(/منتظر تایید کمیسیون|در انتظار تایید کمیسیون|تایید (?:کمیسیون )?نگرفت|کمیسیون.*تایید نشد/.test(q))return "pending";
  if(/تایید (?:کامل )?کمیسیون|کمیسیون.*(?:تایید|تصویب)|مصوب کمیسیون|چراغ سبز کمیسیون|کمیسیون.*چراغ سبز/.test(q)||follow&&/تایید (گرفت|شد)/.test(q))return "approved";
  if(/استعلام|ردیف قیمت/.test(q)&&/نهایی|نهائی|قطعی/.test(q))return "finals";
  if(/خاتمه|مختوم|بسته|بست(?:ن|ه| |$|[؟?])/.test(q)&&(person||follow||/خاتمه|مختوم/.test(q)))return "closed";
  if(/کمیسیون/.test(q)&&(person||follow||/فرستاد|رسوند|رساند|برده/.test(q)))return "commission";
  if(/نهایی|نهائی|به (نتیجه|سرانجام)|تموم کرد|تمام کرد|جمع کرد|فیصله|تعیین تکلیف|به (پایان|اخر) رس/.test(q))return "overview";
  return "";
}

export async function milestones(env,f,projects,page,{all,day,now,firstDay,lastDay,projectOf,norm,n,object,experts}){
  const timed=!!(firstDay||lastDay);
  const within=ms=>!timed||!!ms&&(!firstDay||day(ms)>=firstDay)&&(!lastDay||day(ms)<=lastDay);
  const values=f.expertId?[f.expertId]:[];
  const byExpert=f.expertId?" WHERE a.expert_id=?":"";
  const [lines,offers,approvals]=await Promise.all([
    all(env.DB,`SELECT a.id aid,a.expert_id,a.commission_at,a.dispatched_at,a.closed_at,r.id,r.party,r.center,
      i.id iid,i.title,i.commission_ok,i.state,i.state_at FROM assignments a
      JOIN requests r ON r.id=a.request_id JOIN items i ON i.assignment_id=a.id AND i.request_id=r.id
      ${byExpert} ORDER BY r.date DESC,r.id DESC`,...values),
    all(env.DB,`SELECT q.assignment_id aid,q.item_id,q.final_at FROM quotes q JOIN assignments a ON a.id=q.assignment_id
      WHERE q.final=1 AND COALESCE(q.unavailable,0)=0${values.length?" AND a.expert_id=?":""}`,...values),
    timed?all(env.DB,"SELECT at,item_id,payload_json FROM events WHERE kind='commission_ok'"):[]
  ]);
  const approvedAt=new Map(),prices=new Map(),cases=new Map();
  for(const e of approvals){
    const ids=object(e.payload_json).item_ids;
    for(const id of Array.isArray(ids)?ids:[e.item_id])approvedAt.set(+id,Math.max(e.at,approvedAt.get(+id)||0));
  }
  for(const o of offers){
    const key=o.aid+"/"+o.item_id;
    if(within(o.final_at))prices.set(key,(prices.get(key)||0)+1);
  }
  for(const i of lines){
    if(f.request&&i.id!==f.request||f.item&&!norm(i.title).includes(norm(f.item)))continue;
    const name=projectOf(projects,i.party,i.center)?.name||i.center||i.party||"بدون پروژه";
    if(f.projects?.length&&!f.projects.some(p=>projects.some(x=>x.name===p)?p===name:norm(name).includes(norm(p))))continue;
    const key=f.byExpert?i.aid:i.id;
    if(!cases.has(key))cases.set(key,{id:i.id,name,goods:[],quotes:0,expert:i.expert_id});
    const row=cases.get(key);
    row.goods.push(i);
    row.quotes+=prices.get(i.aid+"/"+i.iid)||0;
  }
  const focus=f.focus||"overview";
  const suffix=[f.expert||"همهٔ کارشناسان",f.projects?.join(" و "),f.request,f.item,firstDay&&"از "+firstDay,lastDay&&"تا "+lastDay].filter(Boolean).join(" · ");
  const records=[];
  for(const r of cases.values()){
    const gs=r.goods,ok=gs.filter(i=>i.commission_ok).length;
    const done=gs.every(i=>i.state==="closed"),approved=ok===gs.length;
    const submitted=gs.some(i=>i.commission_at);
    r.finals=r.quotes>0;
    r.commission=gs.some(i=>i.commission_at&&within(i.commission_at));
    r.approved=approved&&(!timed||gs.every(i=>approvedAt.has(i.iid))&&within(Math.max(...gs.map(i=>approvedAt.get(i.iid)))));
    r.closed=done&&within(Math.max(...gs.map(i=>i.state_at||i.closed_at||0)));
    r.pending=submitted&&!approved&&gs.some(i=>i.state==="open"&&!i.commission_ok)&&r.commission;
    r.missing=!r.finals&&gs.some(i=>!!i.dispatched_at);
    r.overview=!timed||r.finals||r.commission||r.approved||r.closed;
    r.ok=ok;
    r.status=done?"خاتمهٔ رسمی":gs.every(i=>i.state==="stop")?"متوقف":gs.every(i=>i.state==="hold")?"معلق":
      approved?"تأیید کامل کمیسیون":ok?"تأیید بخشی از اقلام":submitted?"مرحلهٔ کمیسیون":r.finals?"استعلام نهایی":"در حال پیگیری";
    if((f.subset||[]).every(k=>r[k]))records.push(r);
  }
  const selected=records.filter(r=>r[focus]);
  const sum=k=>selected.filter(r=>r[k]).length;
  const total=selected.length,quotes=selected.reduce((s,r)=>s+r.quotes,0);
  const qtext=n(quotes)+" ردیف استعلام نهایی در "+n(sum("finals"))+" درخواست";
  const summary=qtext+" ثبت شده است. "+n(sum("commission"))+" درخواست به مرحلهٔ کمیسیون رسیده، "+n(sum("approved"))+" مورد تأیید کامل کمیسیون دارد و "+n(sum("closed"))+" مورد خاتمهٔ رسمی یافته است.";
  const lead={finals:qtext+" ثبت شده است.",commission:n(total)+" درخواست به مرحلهٔ کمیسیون رسیده است.",
    approved:n(total)+" درخواست تأیید کامل کمیسیون دارد.",closed:n(total)+" درخواست خاتمهٔ رسمی یافته است.",
    pending:n(total)+" درخواست منتظر تأیید کامل کمیسیون است.",missing:n(total)+" درخواست استعلام نهایی ندارد."};
  let reply="در کارتابل "+suffix.replaceAll(" · ","، ")+"، "+(lead[focus]||"از "+n(total)+" درخواست، "+summary);
  if(!total){
    reply="در کارتابل "+suffix+"، برای «"+meanings[focus]+"» موردی ثبت نشده است.";
    if(records.length&&!timed)reply+=" از "+n(records.length)+" درخواست، "+n(records.filter(r=>r.finals).length)+" مورد استعلام نهایی و "+n(records.filter(r=>r.approved).length)+" مورد تأیید کامل کمیسیون دارد.";
  }
  if(f.byExpert&&records.length){
    const metric=f.byLines?"ردیف نهایی":"درخواست";
    const board=new Map();
    for(const r of records){
      if(!board.has(r.expert))board.set(r.expert,[experts.get(r.expert),0,0,0,0,0,0,0]);
      const row=board.get(r.expert);
      row[2]++;
      if(!r[focus])continue;
      row[1]+=f.byLines?r.quotes:1;
      row[3]+=Number(r.finals);row[4]+=r.quotes;
      row[5]+=Number(r.commission);row[6]+=Number(r.approved);row[7]+=Number(r.closed);
    }
    const ranking=[...board.values()].sort((a,b)=>f.ascending?a[1]-b[1]:b[1]-a[1]);
    const best=ranking[0][1],leaders=ranking.filter(r=>r[1]===best);
    const names=leaders.slice(0,3).map(r=>r[0]).join(" و ")+(leaders.length>3?" و "+n(leaders.length-3)+" نفر دیگر":"");
    page=Math.min(page,Math.ceil(ranking.length/60)-1);
    const rows=ranking.slice(page*60,page*60+60);
    return {view:"progress",title:meanings[focus]+" به تفکیک کارشناس",suffix,at:now,page,total:ranking.length,unit:"کارشناس",
      reply:meanings[focus]+"، "+(f.ascending?"کمترین":"بیشترین")+" تعداد مربوط به "+names+" با "+n(best)+" "+metric+" است.",
      kpis:[["کارشناسان",ranking.length],["ارجاع‌های مطابق",total],["درخواست مجزا",new Set(selected.map(r=>r.id)).size],["ردیف نهایی",quotes]],
      columns:["کارشناس",metric+" مطابق","کل ارجاع‌ها","دارای استعلام نهایی","ردیف نهایی","کمیسیون","تأیید کامل","خاتمهٔ رسمی"],
      rows,links:[],chart:rows.slice(0,12).map(r=>r.slice(0,2)),chartCount:ranking.length,style:f.chart,
      details:"مقایسه بین کارشناسان دارای ارجاع در محدودهٔ انتخابی است. درخواست مشترک برای هر کارشناس با اقلام خودش محاسبه می‌شود."};
  }
  const groups=new Map();
  for(const r of selected)groups.set(r.status,(groups.get(r.status)||0)+1);
  page=Math.min(page,Math.max(0,Math.ceil(total/60)-1));
  const chunk=selected.slice(page*60,page*60+60);
  return {view:"progress",title:meanings[focus],suffix,at:now,reply,page,total,unit:"درخواست",
    kpis:[["درخواست",total],["دارای استعلام نهایی",sum("finals")],["ردیف نهایی",quotes],["رسیده به کمیسیون",sum("commission")],["تأیید کامل",sum("approved")],["خاتمهٔ رسمی",sum("closed")]],
    columns:["درخواست","پروژه","وضعیت فعلی","ردیف نهایی","مرحلهٔ کمیسیون","اقلام تأییدشده از کل","خاتمهٔ رسمی"],
    rows:chunk.map(r=>[r.id,r.name,r.status,r.quotes,r.commission?"بله":"خیر",n(r.ok)+" از "+n(r.goods.length),r.closed?"بله":"خیر"]),
    links:chunk.map(r=>r.id),chart:[...groups],chartCount:groups.size,style:f.chart,
    details:"هر شماره یک بار، فقط بر اساس اقلام ارجاع‌شده در محدودهٔ انتخابی. مراحل هم‌پوشانی دارند. نمودار وضعیت فعلی را نشان می‌دهد."+(timed?" آمار مراحل بر اساس زمان ثبت هر مرحله در بازه است. سوابق بدون زمان در شمارش دوره نیستند.":"")};
}
