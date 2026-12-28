(() => {
  "use strict";
  const TP=window.TP, esc=TP.esc;
  const svg=d=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>';
  const mic=svg("M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 11v1a7 7 0 0 0 14 0v-1M12 19v3");
  const wave=svg("M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4");
  const speaker=svg("M3 9h4l5-4v14l-5-4H3ZM16 8q4 4 0 8m3-11q7 7 0 14");
  const cross=svg("M6 6l12 12M6 18 18 6");
  const send=svg("M12 20V4m-7 7 7-7 7 7");
  const arrow=svg("m14 6-6 6 6 6");
  const base=(window.TAMIN_POSHTIBANI_CONFIG.apiBase||"/tamin-poshtibani/api")+"/expert-assistant/";
  const pages={history:"بررسی سوابق",smart:"جستجوی هوشمند",quotes:"استعلامات",comm:"جدول کمیسیون",letter:"نامهٔ کمیسیون",tray:"کارتابل",account:"حساب من",team:"تیم کارشناسی",alerts:"اعلان‌ها",correspond:"مکاتبات",vendors:"فهرست تأمین‌کنندگان"};
  const reduce=matchMedia("(prefers-reduced-motion: reduce)");
  const delay=ms=>new Promise(r=>setTimeout(r,reduce.matches?0:ms));
  let instance;
  TP.purchaseAssistant=bridge=>{
    if(!bridge){instance?.destroy();instance=null;return;}
    if(instance?.id===bridge.id)return;
    instance?.destroy();
    instance=mount(bridge);
  };
  function animate(canvas,state) {
    const g=canvas.getContext("2d"); if(!g)return ()=>{};
    canvas.width=canvas.height=460; g.translate(230,230);
    const tau=Math.PI*2;
    const disk=(r,fill)=>{g.beginPath();g.arc(0,0,r,0,tau);g.fillStyle=fill;g.fill()};
    const glow=(x,y,r,colors)=>{
      const v=g.createRadialGradient(x,y,0,x,y,r);colors.forEach((c,i)=>v.addColorStop(i/(colors.length-1),c));return v;
    };
    let frame,last=-100;
    function draw(ms){
      frame=requestAnimationFrame(draw);
      const {mode,level}=state();
      if(ms-last<(reduce.matches?500:mode==="idle"?48:32))return;
      last=ms;
      const t=reduce.matches?0:ms*.001;
      const on=mode==="listen"||mode==="speak";
      const fast=mode==="think"||mode==="execute";
      g.clearRect(-230,-230,460,460);
      g.save();
      const p=on?.94+.038*Math.cos(t*6)+level*.12:.965+.018*Math.sin(t*2);
      g.scale(p,p);
      disk(225,glow(0,0,225,["#215cfa","#0d77f28a","#387bff00"]));
      disk(142,glow(-32,-61,207,["#3568ce","#0c327e","#070b36","#4c45c9"]));
      g.save();g.clip();g.globalCompositeOperation="screen";
      g.rotate(t*(fast?2.55:.23));
      for(let j=0;j<5;j++){
        g.rotate(1.34);
        const lum=["#27f4fa","#636aff","#ed43d5","#127fff","#51ffcb"][j];
        const ribbon=g.createLinearGradient(-143,0,143,0);
        ribbon.addColorStop(0,lum+"18");ribbon.addColorStop(.4,lum);ribbon.addColorStop(.75,lum+"bf");ribbon.addColorStop(1,lum+"25");
        for(let l=0;l<=19;l++){
          const v=l/19, a=t*(fast?2.5:on?3.4:1.15)+j*2;
          g.beginPath();
          for(let k=0;k<=68;k++){
            const x=k/34-1;
            const y=Math.sin(Math.PI*x+a*.68+v*1.6)*(40+level*38)+Math.cos(x*1.75-a+v)*24
              +Math.sin(x*5-a*.38+j)*13+(v-.5)*68+14;
            g.lineTo(x*146,y);
          }
          g.strokeStyle=ribbon;g.globalAlpha=l===19?.88:l===0?.45:.11+.17*v;
          g.lineWidth=l===19?2.8:1.6;g.stroke();
        }
      }
      g.restore();
      disk(142,glow(0,0,142,["#76ddff00","#87dfff00","#b4dfff04","#79e7ff0c","#afcaff69"]));
      g.strokeStyle="#bce9ffaa";g.lineWidth=1.6;g.stroke();
      g.rotate(t*(fast?3:.45));
      for(let i=0;i<3;i++){g.rotate(2.1);g.beginPath();g.ellipse(0,0,151,143,.4,0,.92);g.strokeStyle=["#86fff7","#8cbfff","#fdb4ff"][i];g.stroke();}
      g.restore();
    }
    draw(0);return ()=>cancelAnimationFrame(frame);
  }
  function mount(bridge){
    const root=document.createElement("div");
    root.id="ava";root.dir="rtl";
    root.innerHTML=`
    <button class="av-launch" type="button" aria-label="دستیار"><i class="av-gem"></i>دستیار</button>
    <div class="av-overlay" hidden>
      <section class="av-panel" role="dialog" aria-modal="true" aria-label="دستیار خرید آریانا">
        <header class="av-head"><strong>${wave} دستیار خرید</strong>
        <div class="av-controls">
          <select class="av-voice" aria-label="دقت شنیدن"><option value="gpt-4o-transcribe">دقیق</option><option value="gpt-4o-mini-transcribe">اقتصادی</option></select>
          <button class="av-round av-sound" aria-label="پخش خودکار پاسخ‌ها" aria-pressed="true">${speaker}</button>
          <button class="av-round av-close" aria-label="خروج از دستیار">${cross}</button>
        </div></header>
        <div class="av-hero">
          <button class="av-ball" aria-label="شروع صحبت"><canvas aria-hidden="true"></canvas></button>
          <div class="av-state" role="status"></div><div class="av-context"></div>
        </div>
        <div class="av-log" role="log" aria-live="polite"></div>
        <div class="av-bottom"><form class="av-compose">
          <textarea rows="1" maxlength="1800" aria-label="پیام به دستیار" placeholder="پیامتان را بنویسید…"></textarea>
          <button class="av-submit" aria-label="ارسال به دستیار">${send}</button>
        </form><div class="av-note"></div></div>
      </section>
    </div>
    <div class="av-play" hidden></div>
    <button class="av-round av-exit" hidden aria-label="خروج از دستیار">${cross}</button>
    <div class="av-dock" hidden><span role="status"></span></div>
    <div class="av-pointer" hidden>${svg("M3 2 21 14l-8 1 4 6-4 2-4-7-5 5Z")}</div>`;
    document.body.append(root);
    const $=s=>root.querySelector(s), launch=$(".av-launch"),overlay=$(".av-overlay"),dock=$(".av-dock"),exit=$(".av-exit");
    const log=$(".av-log"), note=$(".av-note"),ball=$(".av-ball"), box=$(".av-compose textarea"),play=$(".av-play"), pointer=$(".av-pointer");
    let mode="idle",level=0,stopDrawing,live=false,epoch=0,spoken=0,recorder,stream,ac,timer,audio,url,auto=true;
    let turns=[],current,card,final,source,committed=false,recording=false;
    const status={idle:"برای صحبت روی گوی بزنید",listen:"گوش می‌دهم… برای پایان دوباره بزنید",think:"در حال بررسی…",speak:"در حال پاسخ…",execute:"در حال اجرا…"};
    const active=n=>live&&n===epoch&&root.isConnected;
    const headers=()=>bridge.headers?.()||TP.authHeaders();
    function state(s){
      mode=s;root.dataset.mode=s;
      $(".av-state").innerHTML=(s==="idle"?mic:"")+status[s];
      ball.setAttribute("aria-label",s==="listen"?"پایان صحبت":s==="execute"?"بازگشت به دستیار":"شروع صحبت");
      box.disabled=["think","listen","execute"].includes(s);
      $(".av-submit").disabled=box.disabled;
      if(card)card.inert=box.disabled;
    }
    function context(){const c=bridge.context();$(".av-context").textContent=[c.request?"درخواست "+c.request:"",c.title||pages[c.page.split(".")[1]]||"پنل کارشناس"].filter(Boolean).join("  •  ");return c;}
    function hint(s){note.textContent=s||(final?"برای تأیید بگویید «تأیید می‌کنم» یا دکمه را بزنید.":"صدا و پاسخ با هوش مصنوعی پردازش می‌شوند.");}
    function scroll(){requestAnimationFrame(()=>{log.scrollTop=log.scrollHeight;});}
    function bubble(text,user=false,remember=true){
      const el=document.createElement("div");
      el.className="av-bubble"+(user?" av-user":"");
      el.innerHTML="<small>"+(user?"شما":'آریانا<button class="av-replay" aria-label="شنیدن پاسخ">'+speaker+'</button>')+"</small>";
      el.append(document.createTextNode(text));
      el.querySelector("button")?.addEventListener("click",()=>{if(mode==="idle"||mode==="speak")speak(text,true)});
      log.append(el);
      if(remember){turns.push({role:user?"user":"assistant",text});turns=turns.slice(-10);}
      while(log.children.length>42)log.firstElementChild.remove();
      scroll();
    }
    async function request(path,data,signal){
      const r=await fetch(base+path,{method:"POST",headers:{...headers(),"Content-Type":data instanceof Blob?data.type:"application/json"},
        body:data instanceof Blob?data:JSON.stringify(data),signal});
      if(!r.ok){const e=await r.json().catch(()=>({})); throw Error(e.error||"پاسخ سرور دریافت نشد.");}
      return path==="speak"?r.blob():r.json();
    }
    function stopVoice(){
      spoken++;if(audio){audio.pause();audio.onended=null;audio.onerror=null;audio=null;}
      if(url){URL.revokeObjectURL(url);url=null;}
      if(mode==="speak")state("idle");
    }
    async function speak(text,force=false){
      stopVoice();if(!live||(!force&&!auto))return;
      const n=spoken,model="eleven_v3";
      try{
        const blob=await request("speak",{text:text.slice(0,900),model});
        if(n!==spoken||!live||mode!=="idle")return;
        url=URL.createObjectURL(blob);audio=new Audio(url);
        audio.onended=audio.onerror=()=>{if(n===spoken)stopVoice();};
        state("speak");await audio.play();
      }catch{if(n===spoken){stopVoice();hint("صدا پخش نشد. دکمهٔ بلندگوی پاسخ را امتحان کنید.");}}
    }
    function release(){
      clearTimeout(timer);
      stream?.getTracks().forEach(x=>x.stop());stream=null;
      ac?.close().catch(()=>{});ac=null;level=0;
    }
    function stopMic(cancel){
      if(!recording)return;
      recording=false;
      if(cancel&&recorder)recorder.onstop=null;
      if(recorder?.state==="recording")recorder.stop();
      recorder=null;release();
      if(!cancel)state("think");
    }
    async function listen(){
      if(mode==="listen"){stopMic(false);return;}
      if(mode==="think"||mode==="execute")return;
      stopVoice();state("think");
      const n=epoch;
      try{
        if(!window.MediaRecorder||!navigator.mediaDevices?.getUserMedia)throw Error();
        const s=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
        if(!active(n)){s.getTracks().forEach(t=>t.stop());return;}
        stream=s;
        const mimeType=["audio/webm;codecs=opus","audio/mp4","audio/ogg;codecs=opus"].find(t=>MediaRecorder.isTypeSupported(t));
        const rec=recorder=new MediaRecorder(s,mimeType?{mimeType}:{}), chunks=[];
        rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
        rec.onstop=async()=>{
          if(!active(n))return;
          recording=false;release();state("think");
          try{
            const r=await request("listen?model="+$(".av-voice").value,new Blob(chunks,{type:rec.mimeType||chunks[0]?.type||"audio/webm"}));
            if(active(n)){state("idle");ask(r.text);}
          }catch(e){if(active(n)){state("idle");hint(e.message);}}
        };
        rec.start();recording=true;state("listen");hint("حداکثر ۶۰ ثانیه • برای توقف روی گوی بزنید.");
        timer=setTimeout(()=>stopMic(false),60000);
        try{
          ac=new AudioContext();const a=ac.createAnalyser();a.fftSize=256;ac.createMediaStreamSource(s).connect(a);
          const bins=new Uint8Array(128);
          function sample(){if(!recording||rec!==recorder)return;a.getByteFrequencyData(bins);level=Math.min(1,bins.reduce((x,y)=>x+y,0)/8500);requestAnimationFrame(sample);}
          sample();
        }catch{}
      }catch{release();if(active(n)){state("idle");hint("اجازهٔ میکروفون را بررسی کنید یا پیام را بنویسید.");}}
    }
    const button=(k,label,cls="")=>'<button type="button" class="'+cls+'" data-av="'+k+'">'+label+'</button>';
    function carry(){
      try {
        sessionStorage.setItem("av.turns",JSON.stringify({id:bridge.id,turns,auto,stt:$(".av-voice").value,until:Date.now()+90000}));
      }catch{}
    }
    function clearCard(){card?.remove();card=null;final=null;current=null;hint();}
    function cancel(){
      stopVoice();clearCard();state("idle");bubble("درخواست لغو شد. کاری انجام ندادم.");
    }
    function makeCard(a,content,buttons){
      card?.remove();card=document.createElement("section");card.className="av-check";
      card.innerHTML=content+'<div class="av-actions">'+buttons+button("cancel","لغو")+'</div>';
      log.append(card);
      card.querySelectorAll("button").forEach(btn=>btn.onclick=()=>{
        if(mode==="listen"||mode==="think")return;
        stopVoice();
        const key=btn.dataset.av;
        if(key==="cancel")return cancel();
        if(key==="approve")return approve();
        if(key==="edit")return edit(a);
        if(key==="review"){
          if(a.kind==="rfq"){
            a.ids=Array.from(card.querySelectorAll("input[type=checkbox]:checked"),el=>+el.value);
            a.phone=card.querySelector("[name=phone]").value;
            a.supplier=card.querySelector("[name=supplier]").value;
          }
          a.text=card.querySelector("textarea").value;
          prepare(a,true);
        }
      });
      scroll();
    }
    const row=i=>esc(i.title)+" · "+esc(String(i.qty??""))+" "+esc(i.unit||"");
    function edit(a){
      final=null;current=a;state("idle");hint("موارد را بررسی کنید. هنوز چیزی ارسال نشده است.");
      makeCard(a,'<b>پیش‌نویس برای درخواست '+esc(String(a.request))+'</b>'+
        (a.kind==="rfq"?a.items.map(i=>'<label><input type="checkbox" value="'+i.id+'" '+(a.ids.includes(i.id)?"checked":"")+'>'+row(i)+'</label>').join("")+
        '<label>تأمین‌کننده<input name="supplier" maxlength="120" value="'+esc(a.supplier)+'"></label><label>شمارهٔ همراه<input dir="ltr" type="tel" name="phone" maxlength="30" value="'+esc(a.phone)+'"></label>':"")+
        '<label>متن پیام<textarea maxlength="1200">'+esc(a.text)+'</textarea></label>',button("review","بررسی پیش‌نمایش","av-yes"));
    }
    function summary(a,s){
      final=s;current=a;
      const title=a.kind==="notes"?"افزودن توضیحات کمیسیون":a.kind==="smart"?"اجرای جستجوی هوشمند":a.kind==="rfq"?"ارسال استعلام قیمت":a.kind==="message"?"ارسال پیام":a.kind==="commission"?"ساخت جدول کمیسیون":a.kind==="history"?"بررسی سوابق قلم":"باز کردن "+pages[a.page];
      const who=s.supplier?'<div>'+esc(s.supplier)+(s.phone?' · <bdi dir="ltr">'+esc(s.phone)+'</bdi>':"")+'</div>':"";
      const items=(s.items||[]).map(i=>'<div>• '+row(i)+'</div>').join("");
      const message=s.text?'<p>'+esc(s.text)+'</p>':"";
      const action=a.kind==="rfq"?(s.existing?"این مخاطب قبلاً دعوت شده است. ":"")+"متن در پنل ثبت و لینک و رمز پیامک می‌شود. مشخصات اقلام قفل می‌شود.":a.kind==="commission"?s.count+" ردیف استعلام"+(s.previous?" • بازسازی جدول قبلی":""):a.kind==="smart"?a.itemTitle+" • جستجوی هزینه‌دار با بازار و شرایط فعلی":a.vendor||a.query||a.itemTitle||"";
      makeCard(a,'<b>'+esc(title)+(a.request?' · درخواست '+esc(String(a.request)):"")+'</b>'+who+items+message+
        (action?'<small>'+esc(action)+'</small>':"")+'<strong>درست متوجه شدم؟</strong>',
        button("approve",["rfq","message"].includes(a.kind)?"تأیید و ارسال":"تأیید و اجرا","av-yes")+(s.text?button("edit","ویرایش"):""));
      state("idle");hint();
      const digits=s.phone?Array.from(s.phone).join("، "):"";
      speak([title,s.supplier,digits,s.items?.map(i=>i.title).join("، "),s.text?.slice(0,240),"اگر درست است بگویید تأیید می‌کنم."].filter(Boolean).join(". "));
    }
    async function prepare(a,editing=false){
      const n=epoch;
      current=a;
      if(["open","history","smart"].includes(a.kind))return summary(a,{});
      if(!editing && a.kind==="rfq"&&(!a.phone||!a.supplier||!a.ids.length)){
        edit(a);speak("اطلاعات گیرنده و اقلام را کامل کنید.");return;
      }
      state("think");
      try{
        const {kind,aid,ids,text,supplier,phone,thread}=a;
        const s=await request("prepare",{kind,aid,ids,text,supplier,phone,thread});
        if(active(n))summary(a,s);
      }catch(e){if(active(n)){state("idle");if(a.kind==="rfq"||editing)edit(a);bubble(e.message,false,false);hint(e.message);}}
    }
    async function ask(raw){
      const text=raw.trim();
      if(!text||!live||["listen","think","execute"].includes(mode))return;
      stopVoice();
      box.value="";box.style.height="";
      $(".av-examples")?.remove();
      const n=epoch, history=turns.slice();

      bubble(text,true);
      const cmd=text.replace(/[.،!؟\u200c\s]/g,"").replace(/تایید/g,"تأیید");
      if(final&&["تأییدمیکنم","تأیید","بلهتأییدمیکنم","بلهانجامبده","تأییدوارسال"].includes(cmd))return approve(true);
      if(card&&["لغو","لغوکن","نه","انصراف"].includes(cmd))return cancel();
      clearCard();state("think");
      const c=context();source=c;
      try{
        const r=await request("ask",{...c,text,history});
        if(!active(n))return;
        state("idle");bubble(r.reply);
        if(r.action)await prepare(r.action);
        else {hint(r.degraded?"راهنمای محلی فعال است. پاسخ مدل دریافت نشد.":"");speak(r.reply);}
      }catch(e){if(active(n)){state("idle");bubble(e.message,false,false);box.value=text;}}
    }
    function compact(text){
      overlay.hidden=true;dock.hidden=false;exit.hidden=false;dock.prepend(ball);
      $(".av-dock span").textContent=text;
      if(document.getElementById("app"))document.getElementById("app").inert=false;
    }
    function expand(){
      live=true;launch.hidden=true;dock.hidden=true;exit.hidden=true;
      $(".av-hero").prepend(ball);overlay.hidden=false;
      if(document.getElementById("app"))document.getElementById("app").inert=true;
      context();state("idle");hint();
      if(!stopDrawing)stopDrawing=animate($("canvas"),()=>({mode,level}));
      if(!log.childElementCount){
        bubble("سلام، من دستیار خرید آریانا هستم. چه کاری برایتان انجام بدهم؟",false,false);
        const examples=document.createElement("div");examples.className="av-examples";
        const chips=["در این مرحله چه‌کار کنم؟","می‌خواهم استعلام قیمت بگیرم","فهرست تأمین‌کنندگان را باز کن"];
        chips.forEach((s,i)=>{
          const btn=document.createElement("button");btn.className="av-chip";
          btn.innerHTML=[svg("M9 9a3 3 0 1 1 5 2l-2 2v1m0 3v.1M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0"),svg("M3 5h18v13H9l-5 4v-4H3ZM7 9h10m-10 4h6"),svg("M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0")][i]+s+arrow;
          btn.onclick=()=>ask(s);examples.append(btn);
        });log.append(examples);
      }
      scroll();ball.focus({preventScroll:true});
    }
    function cleanStage(){pointer.hidden=true;play.hidden=true;play.replaceChildren();root.ownerDocument.querySelectorAll(".av-target").forEach(e=>e.classList.remove("av-target"));}
    function close(){
      live=false;epoch++;stopMic(true);release();stopVoice();cleanStage();clearCard();
      overlay.hidden=dock.hidden=exit.hidden=true;launch.hidden=false;stopDrawing?.();stopDrawing=null;
      if(document.getElementById("app"))document.getElementById("app").inert=false;
      log.replaceChildren();box.value="";turns=[];state("idle");launch.focus({preventScroll:true});
    }
    async function approve(voice=false){
      if(!final||!current||committed)return;
      const a=current, s=final;
      const c=bridge.context();
      if(c.aid!==source.aid||c.thread!==source.thread||c.item!==source.item||c.page!==source.page){
        clearCard();bubble("صفحه یا قلم تغییر کرده است. دوباره درخواست دهید.");return;
      }
      stopVoice();if(!voice)bubble("تأیید می‌کنم",true);
      clearCard();const n=++epoch;
      state("execute");compact("در حال اجرا…");
      const check=()=>{if(!active(n))throw Error("متوقف شد.");};
      const aim=async el=>{
        check();if(!el||!el.isConnected||el.disabled)throw Error("این گزینه اکنون در صفحه در دسترس نیست.");
        el.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
        await delay(55);check();
        if(!matchMedia("(pointer:coarse),(max-width:640px)").matches&&!reduce.matches){
          pointer.hidden=false;
          const r=el.getBoundingClientRect();pointer.style.left=(r.x+r.width*.51)+"px";pointer.style.top=(r.y+r.height*.53)+"px";
          await delay(455);check();
        }
        el.classList.add("av-target");await delay(210);el.classList.remove("av-target");check();
      };
      const type=async(el,text)=>{
        await aim(el);el.value="";
        const step=Math.max(1,Math.ceil(text.length/26));
        for(let i=0;i<text.length;i+=step){check();el.value=text.slice(0,i+step);el.scrollTop=el.scrollHeight;await delay(24);}
        el.dispatchEvent(new Event("input",{bubbles:true}));
      };
      let report;
      try{
        if(s.token){
          if(["commission","notes"].includes(a.kind))await bridge.before?.(a,aim,check,type,s);
          else{
            play.innerHTML='<form aria-label="اجرای تأییدشده"><strong>درخواست '+esc(String(s.request))+' · '+(s.phone?"ارسال استعلام":"پیام به تأمین‌کننده")+'</strong>'+
              (s.items||[]).map(i=>'<label><input type="checkbox" disabled checked> '+row(i)+'</label>').join("")+
              '<input aria-label="تأمین‌کننده" readonly>'+(s.phone?'<input type="tel" dir="ltr" aria-label="شماره" readonly>':"")+
              '<textarea rows="4" aria-label="پیام" readonly></textarea><button type="button" tabindex="-1">ارسال</button></form>';
            play.hidden=false;
            play.querySelector("form").onsubmit=e=>e.preventDefault();
            await type(play.querySelector("input[readonly]"),s.supplier);
            if(s.phone)await type(play.querySelector("input[type=tel]"),s.phone);
            await type(play.querySelector("textarea"),s.text);
            await aim(play.querySelector("button"));
          }
          check();committed=true;$(".av-dock span").textContent="در انتظار نتیجهٔ ثبت…";
          const r=await request("confirm",{token:s.token,approved:true});
          check();
          report=a.kind==="rfq"?"استعلام ثبت شد. "+(r.note||(r.sent?"پیامک ارسال شد.":"ارسال پیامک تأیید نشد.")):a.kind==="commission"?"جدول کمیسیون ساخته شد.":a.kind==="notes"?"توضیحات کمیسیون ثبت شد.":"پیام در مکاتبات ثبت شد.";
          cleanStage();await bridge.after?.(a,r);
        }else{
          report=await bridge.navigate(a,aim,type,check,carry);
        }
        check();
        report=report||"صفحه باز شد.";
        bubble(report,false);compact(report);state("idle");speak(report);
      }catch(e){
        if(!active(n))return;
        const msg=report||((committed&&e instanceof TypeError)?"پاسخ سرور نرسید. پیش از تلاش دوباره، نتیجه را در پنل بررسی کنید.":e.message);
        bubble(msg);compact(msg);state("idle");expand();
      }finally{committed=false;if(active(n))cleanStage();}
    }
    function keys(e){
      if(!live)return;
      if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close();}
      if(!overlay.hidden&&e.key==="Tab"){
        const controls=Array.from(overlay.querySelectorAll("button,select,input,textarea")).filter(x=>!x.disabled&&x.offsetWidth&&!x.closest("[inert]"));
        if(document.activeElement===(e.shiftKey?controls[0]:controls.at(-1))){e.preventDefault();(e.shiftKey?controls.at(-1):controls[0])?.focus();}
      }
    }
    document.addEventListener("keydown",keys,true);
    const hide=()=>{if(document.hidden&&recording){stopMic(true);state("idle");hint("ضبط متوقف شد. برای شروع دوباره روی گوی بزنید.");}};
    document.addEventListener("visibilitychange",hide);
    launch.onclick=expand;exit.onclick=$(".av-close").onclick=close;
    ball.onclick=()=>{
      if(!dock.hidden){if(committed)return;stopVoice();epoch++;cleanStage();expand();return;}
      listen();
    };
    $(".av-sound").onclick=e=>{
      auto=!auto;stopVoice();e.currentTarget.setAttribute("aria-pressed",String(auto));
      e.currentTarget.innerHTML=auto?speaker:svg("M3 9h4l5-4v14l-5-4H3Zm13 0 6 6m-6 0 6-6");
      hint(auto?"پخش خودکار روشن شد.":"پخش خودکار خاموش شد.");
    };
    $(".av-compose").onsubmit=e=>{e.preventDefault();ask(box.value);};
    box.oninput=()=>{box.style.height="auto";box.style.height=Math.min(98,box.scrollHeight)+"px";};
    box.onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();ask(box.value);}};
    state("idle");
        try{
      if(sessionStorage.getItem("av.dock")==="1"){
        sessionStorage.removeItem("av.dock");
        const carried=JSON.parse(sessionStorage.getItem("av.turns")||"null");
        sessionStorage.removeItem("av.turns");
        if(carried?.id===bridge.id&&carried.until>Date.now()&&Array.isArray(carried.turns)){
          for(const row of carried.turns.slice(-10))if(typeof row?.text==="string")bubble(row.text,row.role==="user");
          if(carried.auto===false)$(".av-sound").click();
          if(carried.stt==="gpt-4o-mini-transcribe")$(".av-voice").value=carried.stt;
        }
        const saved=JSON.parse(sessionStorage.getItem("av.page")||"null");
        sessionStorage.removeItem("av.page");
        queueMicrotask(async()=>{
          if(!root.isConnected)return;
          expand();compact("دستیار خرید");
          if(saved&&saved.id===bridge.id&&Object.hasOwn(pages,saved.page)&&saved.page!=="correspond"&&Number.isSafeInteger(saved.aid)&&Array.isArray(saved.ids)&&saved.ids.every(Number.isSafeInteger)){
            const n=epoch,check=()=>{if(!active(n))throw Error("لغو شد");};
            try{await bridge.navigate({page:saved.page,aid:saved.aid,ids:saved.ids},async()=>check(),async()=>check(),check);}
            catch(e){if(active(n))compact(e.message);}
          }
        });
      }
    }catch{}
    return {id:bridge.id,destroy(){close();document.removeEventListener("keydown",keys,true);document.removeEventListener("visibilitychange",hide);root.remove();}};
  }
})();
