(()=>{
"use strict";
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const paths={
  grid:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  history:"M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l4 2",
  mic:"M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 11v1a7 7 0 0 0 14 0v-1M12 19v3",
  arrow:"M12 20V4m-7 7 7-7 7 7",exit:"M11 3H4v18h7M9 12h12m-5-5 5 5-5 5",
  sound:"M3 9h4l5-4v14l-5-4H3ZM16 8q4 4 0 8m3-11q7 7 0 14",
  mute:"M3 9h4l5-4v14l-5-4H3ZM16 9l6 6m-6 0 6-6",stop:"M6 6h12v12H6z",cross:"M6 6l12 12M18 6 6 18",
  chart:"M4 3v17h17M8 16v-4m5 4V5m5 11V8",list:"M9 6h11M9 12h11M9 18h11M3 6l1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2",
  people:"M15 20v-1a6 5 0 0 0-12 0v1M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4q6 4 0 7m0 4q4 1 4 5",
  warn:"M12 3 2 20h20ZM12 9v5m0 2v.1",
  trash:"M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  down:"M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",refresh:"M20 6v5h-5M4 18v-5h5M19 11a7 7 0 0 0-13-3m-1 5a7 7 0 0 0 13 3",
  home:"M3 10 12 3l9 7v11h-7v-7h-4v7H3Z"
};
const icon=k=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[k]+'"/></svg>';
const esc=s=>String(s??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const num=x=>Number(x||0).toLocaleString("fa-IR",{maximumFractionDigits:5});
const show=v=>v==null||v===""?"—":typeof v==="number"?num(v):String(v);
const time=ts=>new Date(ts).toLocaleTimeString("fa-IR",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Tehran"});
const date=ts=>new Date(ts).toLocaleDateString("fa-IR",{weekday:"long",month:"long",day:"numeric",timeZone:"Asia/Tehran"});
function clock(){const t=Date.now();$("#clock").textContent=date(t)+"  ·  "+time(t);}
clock();setInterval(clock,30000);
$$("[data-ico]").forEach(el=>{el.insertAdjacentHTML("afterbegin",icon(el.dataset.ico));el.title=el.ariaLabel||el.textContent;});
const colors=["#69ede0","#87b8ff","#c5a6ff","#72d4ff","#ffacbd","#a3e49a","#f8cf82","#aaadff"];
const examples=[["list","وضعیت درخواست‌ها"],["chart","مقایسه پروژه‌ها"],["people","عملکرد کارشناسان"],["warn","درخواست‌های عقب‌افتاده"]];
const extra=["تصمیم‌های مدیریتی","نتایج کمیسیون","فعالیت مدیر پشتیبانی","فعالیت پشتیبان","رویدادها","استعلام قیمت","پاسخ تأمین‌کنندگان","مکاتبات","هشدارها","پیش‌فاکتورها","مناقصات","روند درخواست‌ها"];
$("#prompts").innerHTML=examples.map(([k,t])=>'<button class="soft" data-ask="'+t+'">'+icon(k)+t+'</button>').join("");
let access=null,pulseTimer;
const baseReports=[...examples.map(x=>x[1]),...extra,"فعالیت کارشناسان","سوابق ارجاع","جدول‌های کمیسیون","اقلام خرید"];
function browse(){
  const q=$("#findReport").value.trim().replace(/‌/g," ");
  const groups=new Map();
  for(const entry of [...baseReports.map(title=>({title,group:"درخواست‌ها و گزارش‌های تدارکات"})),...(access?.catalog||[])]){
    if(q&&!(entry.group+" "+entry.title).replace(/‌/g," ").includes(q))continue;
    if(!groups.has(entry.group))groups.set(entry.group,[]);
    groups.get(entry.group).push('<button data-ask="'+esc(entry.title)+'" data-source="'+esc(entry.view||"")+'">'+esc(entry.title)+'</button>');
  }
  $("#domains").innerHTML=Array.from(groups,([title,buttons])=>'<details '+(q||!access?.executive?"open":"")+'><summary>'+esc(title)+'<small>'+num(buttons.length)+' گزارش</small></summary><section>'+buttons.join("")+'</section></details>').join("")||"عنوانی با این عبارت پیدا نشد.";
  $("#domains").scrollTop=0;
}
$("#catalogBtn").onclick=()=>{
  voice.stop();$("#findReport").value="";browse();$("#catalog").showModal();
};
$("#findReport").oninput=browse;
function validity(){
  $("#expires").textContent="اعتبار لینک خصوصی تا "+new Date(access.linkExpires).toLocaleDateString("fa-IR",{dateStyle:"long",timeZone:"Asia/Tehran"});
}
$("#extend").onclick=async()=>{
  if(!access?.executive||!confirm("اعتبار همین لینک خصوصی از امروز برای ۹۰ روز تمدید شود؟"))return;
  try{const r=await api("extend");access.linkExpires=r.expires;validity();$("#extend").textContent="اعتبار لینک تمدید شد";}
  catch(e){alert(e.message);}
};
async function pulse(){
  const current=access;
  if(!current?.executive||document.hidden||report||$("dialog[open]"))return;
  try{
    const snapshot=await api("pulse");
    if(access!==current)return;
    const items=[["open","باز در میز خرید","درخواست‌های باز روی میز"],["tenders","مناقصهٔ جاری","مناقصات جاری"],["pending","منتظر تصمیم","تصمیم‌های در انتظار"],["alerts","هشدار جدید","هشدارهای دیده نشده"]];
    $("#pulse").innerHTML=items.map(([id,label,text])=>'<button data-ask="'+text+'"><b>'+num(snapshot[id])+'</b>'+label+'</button>').join("");
    $("#pulse").hidden=false;$("#prompts").hidden=true;
    $("#updated").textContent="آخرین به‌روزرسانی  ·  "+time(snapshot.at);
  }catch{if(access===current)$("#updated").textContent="ارتباط با گزارش زنده برقرار نشد.";}
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden){pulse();if(report)refresh(false);}});
const key=location.hash.slice(1).replace(/^k=/,"");
if(location.hash)history.replaceState(null,"",location.pathname);
let token="",report=null,controller,refreshing,expiry,timer,toast,revision=0,style,sort=-1,sign=1,lastQuestion="";
const notify=text=>{
  const t=$("#toast");t.textContent=text;t.hidden=false;
  clearTimeout(toast);toast=setTimeout(()=>t.hidden=true,4500);
};
async function api(path,body={},signal){
  const r=await fetch("./api/"+(path.startsWith("/")?path.slice(1):"director/"+path),{method:"POST",cache:"no-store",redirect:"error",headers:{"X-Manager-Code":token,"Content-Type":body instanceof Blob?body.type:"application/json"},body:body instanceof Blob?body:JSON.stringify(body),signal});
  if(path==="speak"&&r.ok)return r.blob();
  const data=await r.json().catch(()=>({}));
  if(!r.ok){
    if(r.status===401&&token)lock();
    throw Object.assign(Error(data.error||"پاسخ سرور دریافت نشد."),{status:r.status});
  }
  return data;
}
function interrupt(){
  ++revision;controller?.abort();refreshing?.abort();controller=refreshing=null;
  $("#send").disabled=false;
}
const voice=window.directorVoice({api,ask,interrupt,notice:notify,display:(text,on,mode)=>{
  $("#orb").setAttribute("aria-pressed",on);
  $("#orb").setAttribute("aria-label",on?"قطع مکالمه":"شروع مکالمه صوتی");
  $("#hang").hidden=!on;$("#talk").classList.toggle("on",on);
  $("#mode").textContent=text;document.body.dataset.mode=mode;
}});
function lock(){
  token="";access=null;clearInterval(pulseTimer);voice.stop();
  $("#domains").replaceChildren();$("#pulse").replaceChildren();$("#pulse").hidden=true;
  $("#prompts").hidden=false;$("#updated").textContent="گزارش‌های زندهٔ شرکت";
  $("#expires").textContent="";$("#findReport").value="";$("#brandSub").textContent="سامانهٔ مدیریت شرکت";$("#office").textContent="دفتر مدیرعامل";
  document.body.className="locked";
  clearTimeout(expiry);clearInterval(timer);
  for(const d of $$("dialog[open]"))d.close();
  $("#desk iframe")?.remove();$("#report").hidden=true;$("#report").replaceChildren();
  $("#said").textContent=$("#query").value=lastQuestion="";
  $("#turns").replaceChildren();report=null;$("#orb").disabled=true;
  $("#online").innerHTML="<i></i> دسترسی خصوصی";
  $("#login").hidden=!key;
}
if(!/^[a-f0-9]{64}$/.test(key)){
  $("#login").hidden=true;
  $("#lockedNote").textContent="برای ورود، لینک خصوصی مدیریت را باز کنید.";
}
$("#login").onsubmit=async e=>{
  e.preventDefault();
  const pin=$("#pin").value.trim();$("#pin").value="";
  const b=$("#login button");b.disabled=true;$("#lockedNote").textContent="در حال بررسی…";
  try{
    const session=await api("login",{secret:key,pin});
    access=session;
    $("#office").textContent=session.executive?"دفتر مدیرعامل":"مدیریت تدارکات";
    $("#brandSub").textContent=session.executive?"دفتر مدیرعامل":"مدیریت تدارکات";
    $("#updated").textContent=session.executive?"در حال دریافت آمار شرکت…":"تدارکات و پشتیبانی";
    if(session.executive)pulseTimer=setInterval(pulse,30000);
    token=session.token;$("#lockedNote").textContent="";
    document.body.classList.remove("locked");
    $("#orb").disabled=false;$("#online").innerHTML="<i></i> متصل";
    expiry=setTimeout(()=>{lock();notify("نشست پایان یافت.");},Math.max(1,session.expires-Date.now()));
    timer=setInterval(()=>refresh(false),45000);
    stateHome();
  }catch(e){$("#lockedNote").textContent=e.message;}finally{b.disabled=false;}
};
$("#logout").onclick=()=>{api("logout").catch(()=>{});lock();};
window.addEventListener("pagehide",()=>{if(token)lock();});
function stateHome(){
  voice.stop();report=null;$("#report").hidden=true;
  $("#report").replaceChildren();document.body.classList.remove("reporting");
  $("#said").textContent="";$("#query").value="";
  window.scrollTo(0,0);pulse();
}
$("#talk").onclick=$("#orb").onclick=()=>{if(token)voice.toggle();};
$("#hang").onclick=voice.stop;
$("#sound").onclick=e=>{
  const on=voice.sound();
  e.currentTarget.setAttribute("aria-pressed",on);e.currentTarget.innerHTML=icon(on?"sound":"mute");
};
$("#composer").onsubmit=e=>{e.preventDefault();ask($("#query").value);};
async function ask(text,detail=null,view=null,term=""){
  text=text.trim();
  if(!text||!token)return;
  if(/^(برگرد|صفحه اصلی|صفحه اول|خانه|برگرد به صفحه اصلی)[.!؟ ]*$/.test(text)){stateHome();return;}
  if(/^(میز مدیریت|میز ارجاع|مدیریت را باز کن|پنل مدیریت را باز کن)[.!؟ ]*$/.test(text)){openDesk();return;}
  interrupt();voice.unlock();voice.think();
  const my=revision;
  controller=new AbortController();
  $("#said").textContent=text;$("#query").value="";$("#send").disabled=true;
  const timeout=setTimeout(()=>{if(my===revision)controller?.abort();},25000);
  try{
    const data=await api("ask",{text,detail,view,term},controller.signal);
    if(my!==revision||!token)return;
    $("#said").textContent=data.reply;$("#said").scrollTop=0;
    if(data.clarify){
      report=null;$("#report").hidden=true;$("#report").replaceChildren();document.body.classList.remove("reporting");
    }
    if(data.columns){
      lastQuestion=text;report=data;sort=-1;style=data.style;
      draw(true);$("#report").scrollTop=0;
    }
    if(data.panel){openDesk(data.panel);return;}
    voice.respond(data.reply,data.spokenCount);
  }catch(e){
    if(my===revision){voice.listen();$("#said").textContent=e.name==="AbortError"?"پاسخ طول کشید. دوباره تلاش کنید.":e.message;}
  }finally{clearTimeout(timeout);if(my===revision){controller=null;$("#send").disabled=false;}}
}
async function refresh(force,page=report?.page){
  if(!token||!report||controller||refreshing||document.hidden||(!force&&(voice.busy||$("dialog[open]")||$("#filter")?.value||($("#term")&&$("#term").value!==report.term)||document.activeElement?.tagName==="INPUT")))return;
  const ctl=refreshing=new AbortController(),old=report;
  try{
    const data=await api("ask",{refresh:true,version:old.version,page},ctl.signal);
    if(ctl.signal.aborted||report!==old)return;
    const pos=$(".scroll").scrollTop,x=$(".scroll").scrollLeft,y=$("#report").scrollTop;
    report=data;
    $("#online").innerHTML="<i></i> متصل";
    if(force||JSON.stringify([old.kpis,old.rows,old.chart,old.reply])!==JSON.stringify([data.kpis,data.rows,data.chart,data.reply])){
      $("#said").textContent=data.reply;draw(false);
      if(page===old.page){$(".scroll").scrollTop=pos;$(".scroll").scrollLeft=x;$("#report").scrollTop=y;}
    }
    $("#when").textContent=time(data.at);
  }catch(e){if(!ctl.signal.aborted&&token){$("#online").textContent="نیاز به بازخوانی";if(force)notify(e.message);}}
  finally{if(refreshing===ctl)refreshing=null;}
}
function draw(animate){
  const d=report;
  document.body.classList.add("reporting");
  const area=$("#report");area.hidden=false;
  area.classList.toggle("wideAmounts",d.kpis.some(([,v])=>num(v).length>5));
  const control=(id,k,title)=>'<button class="ic" id="'+id+'" title="'+title+'" aria-label="'+title+'">'+icon(k)+'</button>';
  area.innerHTML='<div class="bar"><div><h2>'+esc(d.title)+'</h2><p class="small">'+esc(d.suffix)+(d.suffix?" · ":"")+'آخرین به‌روزرسانی <b id="when">'+time(d.at)+'</b></p></div><div class="subactions">'+control("home","home","صفحه اول")+control("rf","refresh","به‌روزرسانی")+control("dl","down","خروجی CSV از صفحهٔ فعلی")+'</div></div>'+
    '<div class="overview"><div class="kpis">'+d.kpis.map(([k,v],i)=>'<div class="card" style="--tone:'+colors[i%8]+';animation-delay:'+i*50+'ms"><span>'+esc(k)+'</span><b data-val="'+Number(v)+'">'+num(v)+'</b></div>').join("")+'</div>'+
    '<div class="graph"><div class="bar"><h3>توزیع آماری</h3><div class="chips">'+[["bar","ستونی"],["line","خطی"],["donut","دایره‌ای"]].map(([k,t])=>'<button data-graph="'+k+'">'+t+'</button>').join("")+'</div></div><div class="plot"></div><p class="small" id="subset"></p></div></div>'+
    '<div class="sheet"><div class="bar"><h3>'+num(d.total)+' '+esc(d.unit)+'</h3><input id="filter" type="search" placeholder="جستجوی این صفحه…" aria-label="جستجو در این صفحه"></div><div class="scroll"><table><thead></thead><tbody></tbody></table></div><div class="foot bar"><span>'+esc(d.details)+'</span><div class="subactions">'+(d.page?'<button id="prev" class="soft">قبلی</button>':"")+(d.total>60?num(d.page+1)+" از "+num(Math.ceil(d.total/60)):"")+(d.total>(d.page+1)*60?'<button id="next" class="soft">بعدی</button>':"")+'</div></div></div>'+
    '<div class="choices">'+[...examples.map(x=>x[1]),...extra].map(t=>'<button class="soft" data-ask="'+t+'">'+t+'</button>').join("")+'</div>';
  if(d.searchable)area.querySelector(".graph h3").textContent="توزیع ردیف‌ها";
  if(animate&&!matchMedia("(prefers-reduced-motion: reduce)").matches){
    const nodes=$$("[data-val]"),start=performance.now();
    const update=ts=>{
      const t=Math.min(1,Math.max(0,(ts-start)/740));
      nodes.forEach(el=>el.textContent=num(Math.round(Number(el.dataset.val)*(1-(1-t)**3))));
      if(t<1&&report===d)requestAnimationFrame(update);else nodes.forEach(el=>el.textContent=num(el.dataset.val));
    };requestAnimationFrame(update);
  }
  $("#home").onclick=stateHome;
  $("#rf").onclick=()=>refresh(true);$("#dl").onclick=download;
  if(d.searchable){
    const search=document.createElement("form");
    search.className="reportSearch";
    search.innerHTML='<input id="term" type="search" maxlength="80" aria-label="جست‌وجو در همهٔ ردیف‌ها" placeholder="جست‌وجو در همهٔ ردیف‌ها…"><button class="soft">جست‌وجو</button>';
    $("#filter").replaceWith(search);$("#term").value=d.term||"";
    search.onsubmit=e=>{e.preventDefault();ask(d.title,null,d.view,$("#term").value.trim());};
  }else $("#filter").oninput=table;
  if($("#next"))$("#next").onclick=()=>refresh(true,d.page+1);
  if($("#prev"))$("#prev").onclick=()=>refresh(true,d.page-1);
  if(d.total===0){
    $(".overview").hidden=true;
    $("#dl").hidden=true;
    $(".scroll").hidden=true;
    if(!d.searchable)$("#filter").hidden=true;
    $(".sheet h3").textContent=d.unavailable?"منبع در دسترس نیست":"نتیجهٔ جستجو";
    $(".sheet .foot span").textContent=d.reply;
    return;
  }
  table();graph();
}

function visible(){
  const q=$("#filter")?.value.trim()||"";
  const data=report.rows.map((row,i)=>({row,id:report.links[i]})).filter(x=>x.row.join(" ").includes(q)||x.row.map(show).join(" ").includes(q));
  if(sort>=0)data.sort((a,b)=>sign*String(a.row[sort]??"").localeCompare(String(b.row[sort]??""),"fa",{numeric:true}));
  return data;
}
function table(){
  const d=report;
  $("thead").innerHTML="<tr>"+d.columns.map((c,i)=>'<th><button data-sort="'+i+'">'+esc(c)+(i===sort?(sign===1?" ↑":" ↓"):"")+'</button></th>').join("")+"</tr>";
  $("tbody").innerHTML=visible().map(({row,id})=>"<tr>"+row.map((v,i)=>{
    const text=esc(show(v));
    let cell=text;
    if(!i&&id){
      const action=(a,t)=>'<button data-op="'+a+'" data-id="'+esc(id)+'" class="'+a+'">'+t+'</button>';
      if(d.view==="requests"||d.view==="progress")cell='<button data-detail="'+esc(id)+'">'+text+' ↙</button>';
      if(d.view==="decisions")cell='<div class="tools">'+text+action("approve","تأیید")+action("reject","رد")+'</div>';
      if(d.view==="alerts")cell=text+action("ack","دیدم");
    }
    return '<td title="'+text+'">'+cell+'</td>';
  }).join("")+"</tr>").join("")||'<tr><td colspan="'+d.columns.length+'">ردیفی پیدا نشد</td></tr>';
}
function download(){
  const quote=v=>'"'+String(v??"").replace(/^(?=\s*[=+@-])/,"'").replaceAll('"','""')+'"';
  const csv=[report.columns,...visible().map(x=>x.row)].map(row=>row.map(quote).join(",")).join("\r\n");
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob(["\ufeff"+csv],{type:"text/csv;charset=utf-8"}));
  a.download="ariana-"+report.view+"-"+(report.page+1)+".csv";a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),3000);
}
function graph(){
  const data=report.chart,plot=$(".plot"),len=data.length;
  $$("[data-graph]").forEach(b=>b.classList.toggle("on",b.dataset.graph===style));
  $("#subset").textContent=report.chartCount>len?"نمودار شامل "+num(len)+" از "+num(report.chartCount)+" گروه است.":"";
  const sum=data.reduce((s,p)=>s+Number(p[1]),0);
  if(!sum){plot.textContent="داده‌ای برای رسم نمودار وجود ندارد.";return;}
  const legend='<div class="legends">'+data.map(([label,v],i)=>'<div class="legend"><i style="background:'+colors[i%8]+'"></i><span>'+esc(label)+'</span><b>'+num(v)+'</b></div>').join("")+"</div>";
  if(style==="donut"){
    let off=0;
    plot.innerHTML='<svg class="donut" viewBox="0 0 120 120">'+data.map(([label,v],i)=>{
      const part=v/sum*1000;
      const arc='<circle cx="60" cy="60" r="48" stroke="'+colors[i%8]+'" pathLength="1000" stroke-dasharray="'+Math.max(part-3,part*.8)+' 1000" stroke-dashoffset="'+(-off)+'" stroke-width="14" fill="none"><title>'+esc(label)+" "+num(v)+'</title></circle>';
      off+=part;return arc;
    }).join("")+'</svg>'+legend;return;
  }
  const compact=len>5||data.some(([s])=>String(s).length>11);
  const w=Math.min(700,Math.max(300,plot.clientWidth*(compact ? .62 : 1))),gap=w/len,max=Math.max(...data.map(x=>x[1]));
  const points=data.map(([,v],i)=>[gap*(i+.5),174-140*v/max]);
  const svg=[34,69,104,139,174].map(y=>'<path d="M0 '+y+'h'+w+'" stroke="#bce6ff1b"/>');
  if(style==="line")svg.push('<polyline class="linePath" stroke="#60e9ef" stroke-width="3" fill="none" pathLength="1000" stroke-dasharray="1000 1000" points="'+points.map(p=>p.join(",")).join(" ")+'"/>');
  points.forEach(([x,y],i)=>{
    const [label,v]=data[i],color=colors[i%8],bw=Math.min(52,gap*.56);
    const text=(h,t)=>'<text x="'+x+'" y="'+h+'" text-anchor="middle">'+esc(t)+'</text>';
    svg.push('<g><title>'+esc(label)+" "+num(v)+'</title>'+(style==="line"?'<circle cx="'+x+'" cy="'+y+'" r="5" fill="'+color+'"/>':'<rect class="rise" x="'+(x-bw/2)+'" y="'+y+'" width="'+bw+'" height="'+(174-y)+'" rx="'+Math.min(7,bw/3)+'" fill="'+color+'"/>')+(gap>35?text(y-12,num(v)):"")+(compact?"":text(198,label))+"</g>");
  });
  plot.innerHTML='<svg viewBox="0 0 '+w+' 209" style="width:'+(compact?"59":"100")+'%">'+svg.join("")+'</svg>'+(compact?legend:"");
}
let writing=false;
async function decide(b){
  if(writing||!report)return;
  const {op,id}=b.dataset,ack=op==="ack";
  if(!confirm("آیا «"+b.textContent+"» برای این ردیف ثبت شود؟\n"+[...b.closest("tr").cells].map(c=>c.title).join(" · ")))return;
  writing=true;b.disabled=true;
  try{
    await api("/"+(ack?"alarms":"decisions")+"/"+encodeURIComponent(id)+"/"+op,{});
    notify("ثبت شد.");await refresh(true);
  }catch(e){notify(e.message);}finally{writing=false;b.disabled=false;}
}
$("#history").onclick=async()=>{
  voice.stop();
  try{
    const before=token,session=await api("session");
    if(!token||before!==token)return;
    $("#turns").innerHTML=session.history.map(h=>'<button data-ask="'+esc(h.asked)+'" data-source="'+esc(h.view)+'" data-term="'+esc(h.term)+'"><span class="small">'+date(h.at)+" · "+time(h.at)+'</span><br>'+esc(h.asked)+'<p>'+esc(h.reply)+'</p></button>').join("")||"هنوز گفتگویی ثبت نشده است.";
    if(!$("#drawer").open)$("#drawer").showModal();
  }catch(e){notify(e.message);}
};
$("#forget").onclick=async()=>{
  if(!confirm("همهٔ گفتگوها و حافظهٔ این لینک پاک شود؟"))return;
  try{await api("forget");$("#turns").replaceChildren();$("#drawer").close();stateHome();}
  catch(e){alert(e.message);}
};
const inDesk=(source,role)=>source&&source===$("#desk iframe")?.contentWindow&&$("#desk iframe").dataset.role===role;
window.directorDeskToken=source=>inDesk(source,"manager")?token:"";
window.directorSupportSession=source=>access?.executive&&inDesk(source,"support")?{token,exp:access.expires}:null;
function openDesk(target="desk"){
  voice.stop();
  const d=$("#desk");
  if(!token||d.open)return;
  const child=document.createElement("iframe");
  const support=target==="support"&&access?.executive;
  child.dataset.role=support?"support":"manager";
  child.title=$("#desk b").textContent=support?"پشتیبانی و کمیسیون":"مدیریت تدارکات";
  child.src=child.dataset.role+"?director=1&tab="+encodeURIComponent(target);d.append(child);d.showModal();
}
$("#manage").onclick=()=>{
  if(!access?.executive){openDesk();return;}
  voice.stop();validity();$("#offices").showModal();
};
$("#desk").onclose=()=>{$("#desk iframe")?.remove();if(token){refresh(true);pulse();}};
window.addEventListener("message",e=>{
  if(e.origin===location.origin&&e.source===$("#desk iframe")?.contentWindow&&e.data==="director:logout")$("#logout").click();
});
document.addEventListener("click",e=>{
  const b=e.target.closest("button");if(!b||!token)return;
  const a=b.dataset;
  if("close" in a||a.ask)b.closest("dialog")?.close();
  if(a.open){$("#offices").close();openDesk(a.open);}
  if(a.ask)ask(a.ask,null,a.source||null,a.term||"");
  if(a.detail)ask("اقلام درخواست "+a.detail,a.detail);
  if(a.graph){style=a.graph;graph();}
  if(a.sort!=null){sign=sort===+a.sort?-sign:1;sort=+a.sort;table();}
  if(a.op)decide(b);
});
})();
