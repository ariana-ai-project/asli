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
  const callModel="gpt-4o-transcribe", captionModel="groq.whisper-large-v3-turbo", backupModel="scribe_v2";
  const base=(window.TAMIN_POSHTIBANI_CONFIG.apiBase||"/tamin-poshtibani/api")+"/expert-assistant/";
  const pages={history:"بررسی سوابق",smart:"جستجوی هوشمند",quotes:"استعلامات",comm:"جدول کمیسیون",letter:"نامهٔ کمیسیون",tray:"کارتابل",account:"حساب من",team:"تیم کارشناسی",alerts:"اعلان‌ها",correspond:"مکاتبات",vendors:"فهرست تأمین‌کنندگان"};
  // Public, fixed phrases voiced once with the same Aran voice as dynamic replies.
  const prompts={
    "vendors": "بالای کارتابل، کنار مکاتبات، روی وِندور لیست بزنید.",
    "hello": "سلام، در خدمتم.",
    "history": "بررسی سوابق باز شد.",
    "quotes": "استعلامات باز شد.",
    "tray": "کارتابل باز شد.",
    "correspond": "مکاتبات باز شد.",
    "layer": "نام و مقدار ویژگی را بگویید، مثلاً «ضخامت ۲ میلی‌متر».",
    "reason": "برای ذخیرهٔ این تغییر، علت لازم است. علت را بگویید تا ادامه بدهم.",
    "phone": "شمارهٔ همراه تأمین‌کننده را با صفر، رقم به رقم بگویید.",
    "message": "پیام در مکاتبات ثبت شد.",
    "pick": "کدام قلم؟ شمارهٔ ردیف را بگویید.",
    "confirm": "ساختار را بررسی کنید و در صورت درست بودن، تأییدش کنید.",
    "check": "قدم بعدی بررسی سوابق این قلم است.",
    "supplier": "تأمین‌کننده و اقلام را انتخاب کنید و شرایط استعلام را بررسی کنید.",
    "wait": "پاسخ تأمین‌کننده را در مکاتبات بررسی کنید.",
    "compare": "قیمت‌ها و شرایط را در تب استعلامات مقایسه کنید.",
    "choose": "ابتدا یک درخواست را از کارتابل باز کنید.",
    "quoteIntro": "ارسال استعلام قیمت",
    "messageIntro": "ارسال پیام",
    "commissionIntro": "ساخت جدول کمیسیون",
    "notesIntro": "افزودن توضیحات کمیسیون",
    "smartIntro": "اجرای جستجوی هوشمند",
    "featureHelp": "در بررسی سوابق، ویرایش ساختار را باز کنید و افزودن لایه را بزنید.",
    "rfqHelp": "در بررسی سوابق، تأمین‌کننده و اقلام را انتخاب کنید. شرایط و متن را بررسی کنید و ارسال پیام را بزنید.",
    "quotesHelp": "درخواست را باز کنید و به تب استعلامات بروید.",
    "corrHelp": "بالای کارتابل، دکمهٔ مکاتبات را بزنید.",
    "memoryEmpty": "در این محدوده هنوز کاری در حافظه ندارم.",
    "memoryIntro": "آخرین فعالیت شما در سامانه",
    "trayEmpty": "در کارتابل شما درخواستی با قلم باز نیست."
  };
  const clips=new Map(Object.entries(prompts).map(([key,text])=>[text,new URL("aran/"+key+".mp3?v=4-turbo",document.currentScript.src).href]));
  function instantAnswer(text){
    const q=text.replace(/[‌ٔ]/g," ").replace(/أ/g,"ا").replace(/[.!؟،?]/g," ").replace(/\s+/g," ").trim();
    if(/^(?:سلام|سلام آر[َ]?ن|سلام آریانا|سلام خوبی|سلام وقت بخیر)$/.test(q))return {reply:prompts.hello};
    if(/(?:فروشنده|تامین کننده|وندور|وندر|vendor list)/i.test(q)&&/(?:کجا|از کدوم قسمت|کدوم بخش)/.test(q)&&
       /دیدن|ببین|لیست|فهرست|پیدا|وندور|وندر|vendor list/i.test(q)&&
       !/درخواست|پیام|استعلام|قیمت|فاکتور|تلفن|شماره|ثبت|افزودن|اضافه|جدید|حذف|سوابق|همین|این فروشنده/.test(q))
      return {reply:prompts.vendors};
    if(/^(?:لطفا |بگو )?(?:چطور|چطوری|چگونه|از کجا) (?:یه |یک )?(?:لایه|ویژگی|لایه ویژگی)(?: جدید)? (?:اضافه کنم|بسازم|ثبت کنم)$/.test(q))return {reply:prompts.featureHelp};
    if(/^(?:چطور|چطوری|چگونه|از کجا) (?:یه |یک )?استعلام(?: قیمت)? (?:بفرستم|بگیرم|ارسال کنم)$/.test(q))return {reply:prompts.rfqHelp};
    if(/^(?:صفحه |تب )?استعلام(?:ات| ها)? (?:کجاست|کجاس|رو از کجا ببینم)$/.test(q))return {reply:prompts.quotesHelp};
    if(/^(?:دکمه |صفحه |تب )?مکاتبات (?:کجاست|کجاس|رو از کجا ببینم)$/.test(q))return {reply:prompts.corrHelp};
  }
  const micModule=document.currentScript.src.replace("expert-assistant.js","assistant-mic.js");
  // Each partial is a self-contained recording. Do not send fragments of WebM without headers.
  function wav(frames,rate) {
    const n=frames.reduce((s,f)=>s+f.length,0);
    const buf=new ArrayBuffer(44+n*2), dv=new DataView(buf);
    const put=(offset,s)=>[...s].forEach((ch,i)=>dv.setUint8(offset+i,ch.charCodeAt(0)));
    const u32=(i,x)=>dv.setUint32(i,x,true), u16=(i,x)=>dv.setUint16(i,x,true);
    put(0,"RIFF");u32(4,36+n*2);put(8,"WAVEfmt ");u32(16,16);u16(20,1);u16(22,1);
    u32(24,rate);u32(28,rate*2);u16(32,2);u16(34,16);put(36,"data");u32(40,n*2);
    let at=44;
    for(const frame of frames)for(const v of frame){dv.setInt16(at,Math.round(Math.max(-1,Math.min(1,v))*32767),true);at+=2;}
    return new Blob([buf],{type:"audio/wav"});
  }
  function sentences(text){
    const out=[];
    const lines=(Array.isArray(text)?text:[text]).flatMap(s=>s.split(/(?<=[.!؟؛])\s+|\n+/).filter(Boolean));
    for(let line of lines){
      line=line.replace(/(درخواست\s+)([0-9۰-۹]{5,})/g,(_,label,id)=>label+[...id].join("، "));
      while(line.length>820){const k=Math.max(500,line.lastIndexOf(" ",820));out.push(line.slice(0,k));line=line.slice(k);}
      if(out.length && !(Array.isArray(text)&&out.length===1) && out.at(-1).length+line.length<(out.length===1?80:240))out[out.length-1]+=" "+line;
      else out.push(line);
    }
    return out;
  }
  // Start playback on the first playable MP3 frames, falling back to Blob on Safari.
  async function audioSource(player,response,signal){
    if(!window.MediaSource?.isTypeSupported?.("audio/mpeg") || !response.body){
      const blob=await response.blob();signal.throwIfAborted();player.src=URL.createObjectURL(blob);return;
    }
    const media=new MediaSource();
    const reader=response.body.getReader();
    const pump=async()=>{
      try{
        const track=media.addSourceBuffer("audio/mpeg");
        for(;;){
          const {value,done}=await reader.read();
          if(signal.aborted)return;
          if(done){media.endOfStream();return;}
          if(!value.length)continue;
          await new Promise((ok,fail)=>{
            track.onupdateend=ok;track.onerror=fail;
            track.appendBuffer(value);
          });
        }
      }catch{if(!signal.aborted)player.onerror?.();}
    };
    media.addEventListener("sourceopen",pump,{once:true});
    player.src=URL.createObjectURL(media);
  }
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
        <header class="av-head">
        <div class="av-controls">
          <button type="button" class="av-call" aria-pressed="false" title="مکالمهٔ پیوسته با آرَن">مکالمه</button>
          <select class="av-voice" aria-label="روش رونویسی"><option value="live" selected>خودکار</option><option value="direct">Scribe</option><option value="scribe_v2">فایل</option></select>
          <button class="av-round av-sound" aria-label="پخش خودکار پاسخ‌ها" aria-pressed="true">${speaker}</button>
        </div>
          <button class="av-round av-close" aria-label="خروج از دستیار">${cross}</button>
        </header>
        <div class="av-log" role="log" aria-live="polite"></div>
        <div class="av-hero">
          <button class="av-ball" aria-label="شروع صحبت"><canvas aria-hidden="true"></canvas></button>
          <div class="av-state" role="status"></div><div class="av-context"></div>
        </div>
        <div class="av-bottom"><form class="av-compose">
          <textarea rows="1" maxlength="1800" aria-label="پیام به دستیار" placeholder="دستور یا سؤال خود را بنویسید…"></textarea>
          <button class="av-submit" aria-label="ارسال به دستیار">${send}</button>
        </form><div class="av-note"></div></div>
      </section>
    </div>
    <button class="av-retry" type="button" hidden>پخش دوبارهٔ پاسخ</button>
    <div class="av-play" hidden></div>
    <button class="av-round av-exit" hidden aria-label="خروج از دستیار">${cross}</button>
    <div class="av-dock" hidden><div class="av-dock-line"><span role="status"></span><button type="button" class="av-next">قدم بعد؟</button><button type="button" class="av-stop" aria-label="قطع مکالمه" hidden>${mic}</button></div></div>
    <div class="av-pointer" hidden>${svg("M3 2 21 14l-8 1 4 6-4 2-4-7-5 5Z")}</div>`;
    document.body.append(root);
    const $=s=>root.querySelector(s), launch=$(".av-launch"),overlay=$(".av-overlay"),dock=$(".av-dock"),exit=$(".av-exit");
    const log=$(".av-log"), note=$(".av-note"),ball=$(".av-ball"), box=$(".av-compose textarea"),play=$(".av-play"), pointer=$(".av-pointer");
    let mode="idle",level=0,stopDrawing,live=false,epoch=0,spoken=0,recorder,stream,ac,timer,audio,auto=true;
    let turns=[],current,card,final,source,committed=false,recording=false;
    const status={idle:"برای صحبت روی گوی بزنید",listen:"گوش می‌دهم… برای پایان دوباره بزنید",think:"در حال بررسی…",speak:"در حال پاسخ…",execute:"در حال اجرا…"};
    const active=n=>live&&n===epoch&&root.isConnected;
    const headers=()=>bridge.headers?.()||TP.authHeaders();
    function state(s){
      mode=s;root.dataset.mode=s;
      $(".av-state").innerHTML=(s==="idle"?mic:"")+status[s];
      ball.setAttribute("aria-label",s==="listen"?"پایان صحبت و دریافت پاسخ":s==="execute"?"در حال اجرا":s==="speak"?"قطع پاسخ و شروع صحبت":"شروع صحبت");
      ball.setAttribute("aria-pressed",String(s==="listen"));
      box.disabled=["think","execute"].includes(s)||(s==="listen"&&!call);
      $(".av-submit").disabled=box.disabled;
      if(card)card.inert=box.disabled&&!(call&&s==="listen");
      if(call&&s==="listen")$(".av-state").textContent="گوش می‌دهم · پایان خودکار با مکث";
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
      if(remember){turns.push({role:user?"user":"assistant",text,scope:bridge.context().aid||0});turns=turns.slice(-10);}
      while(log.children.length>42)log.firstElementChild.remove();
      scroll();
    }
    let writing=Promise.resolve(),journalFailed=false;
    function remember(kind,aid=0,item=0,feature){
      if(!kind)return;
      const data={kind,aid,item,feature};
      writing=writing.then(()=>request("memory",data)).then(()=>{journalFailed=false;},()=>{journalFailed=true;});
    }
    function memoryControls(){
      const btn=document.createElement("button");
      btn.className="av-forget";btn.type="button";btn.textContent="پاک کردن حافظهٔ دستیار";
      btn.onclick=async()=>{
        if(!confirm("سابقهٔ دستیار برای همهٔ درخواست‌های شما پاک شود؟ اطلاعات خرید و مکاتبات باقی می‌ماند."))return;
        btn.disabled=true;
        const n=epoch;
        try{
          await writing;
          if(!active(n))return;
          await request("memory",{kind:"clear"});
          if(!active(n))return;
          journalFailed=false;turns=[];log.replaceChildren();clearCard();bridge.clearStep?.();
          sessionStorage.removeItem("av.turns");
          stopVoice();bubble("حافظهٔ دستیار پاک شد.",false,false);resumeCall();
        }catch(e){if(active(n)){btn.disabled=false;hint(e.message);}}
      };
      log.append(btn);scroll();
    }
    async function request(path,data,signal){
      const r=await fetch(base+path,{method:"POST",headers:{...headers(),"Content-Type":data instanceof Blob?data.type:"application/json"},
        body:data instanceof Blob?data:JSON.stringify(data),keepalive:path==="memory",signal});
      if(!r.ok){
        const e=await r.json().catch(()=>({}));
        const error=Error(e.error||"پاسخ سرور دریافت نشد.");
        error.noRetry=[401,403,413,429].includes(r.status)||[401,402,403,429].includes(e.providerStatus);
        throw error;
      }
      return path==="speak"?r:r.json();
    }
    let speechController,call=false,micNode,callStream,callContext,callGeneration=0,transcription,finishTurn;
    let gate,receiveFrame,pendingTranscript,pendingPlan,playbackNode;
    const callButton=$(".av-call"),bottom=$(".av-bottom"),stopCall=$(".av-stop");
    const viewport=window.visualViewport;
    function fit(){
      const h=viewport?.height||window.innerHeight;
      root.style.setProperty("--av-height",h+"px");
      root.style.setProperty("--av-top",(viewport?.offsetTop||0)+"px");
      root.classList.toggle("av-short",h<560);
    }
    viewport?.addEventListener("resize",fit);
    viewport?.addEventListener("scroll",fit);
    const callLabel=()=>{
      callButton.innerHTML=wave+(call?"قطع تماس":"مکالمه صوتی");
      callButton.title=call?"خاموش کردن میکروفون و پایان مکالمه":"یک بار بزنید و مثل تماس تلفنی صحبت کنید";
      $(".av-voice").disabled=call;
      stopCall.hidden=!call;
    };
    callLabel();
    // Prefetch only the non-identifying count, never request numbers, titles or contacts.
    // The real answer must still match the server's fresh count exactly.
    const speechCache=new Map(), fixedAudio=new Map();
    let warming;
    function rememberSpeech(text,blob){
      if(!blob?.size||blob.size>1000000||!live)return;
      if(speechCache.size>=12)speechCache.delete(speechCache.keys().next().value);
      speechCache.set(text,blob);
    }
    function warmCount(){
      const count=bridge.openCount?.();
      if(!count||!call||!auto)return;
      const text="در کارتابل شما "+count+" درخواست با قلم باز وجود دارد.";
      if(speechCache.has(text)||warming?.text===text)return;
      warming?.controller.abort();
      const controller=new AbortController();
      const ready=request("speak",{text,model:"eleven_v4_turbo"},controller.signal).then(r=>r.blob())
        .then(blob=>rememberSpeech(text,blob)).catch(()=>{}).finally(()=>{
          if(warming?.controller===controller)warming=null;
        });
      warming={text,ready,controller};
    }
    async function speechPart(text,signal){
      if(warming?.text===text)await warming.ready;
      signal.throwIfAborted();
      const cached=fixedAudio.get(text)||speechCache.get(text);
      if(cached)return new Response(cached);
      const url=clips.get(text);
      if(url){
        const local=await fetch(url,{signal,cache:"force-cache"}).catch(()=>null);
        signal.throwIfAborted();
        if(local?.ok&&local.headers.get("content-type")?.startsWith("audio/mpeg"))return local;
      }
      const response=await request("speak",{text,model:"eleven_v4_turbo"},signal);
      response.clone().blob().then(blob=>{
        if(!signal.aborted)rememberSpeech(text,blob);
      }).catch(()=>{});
      return response;
    }
    // Mobile browsers can reject a fresh audio element after the network round trip.
    // Open the output path on the gesture itself and reuse it across microphone stops.
    let output,outputNode,unlockedPlayer,retrySpeech,meterInput;
    const retry=$(".av-retry");
    let savedSession;
    function routeAudio(type){
      try{
        const session=navigator.audioSession;
        if(!session)return;
        if(type&&!savedSession)savedSession=session.type;
        if(type||savedSession)session.type=type||savedSession;
        if(!type)savedSession=null;
      }catch{} // Older WebKit builds manage the route themselves.
    }
    function primeElement(){
      if(unlockedPlayer)return;
      const player=unlockedPlayer=new Audio();
      player.playsInline=true;player.preload="auto";player.hidden=true;
      root.append(player);
      const url=URL.createObjectURL(wav([new Float32Array(400)],16000));
      player.src=url;
      Promise.resolve(player.play()).catch(()=>{}).finally(()=>URL.revokeObjectURL(url));
    }
    function unlock(){
      if(call)return;
      // Safari may interrupt Web Audio when capture ends. Prime a reusable HTML
      // element in the same gesture, before any async permission or network work.
      if(navigator.audioSession||window.webkitAudioContext)primeElement();
      try{
        const AudioCtx=window.AudioContext||window.webkitAudioContext;
        if(!output||output.state==="closed")output=new AudioCtx();
        if(output.state!=="running")output.resume().catch(()=>{});
        const prime=output.createBufferSource();
        prime.buffer=output.createBuffer(1,1,output.sampleRate);
        prime.connect(output.destination);prime.onended=()=>prime.disconnect();prime.start();
      }catch{primeElement();}
    }
    function closeOutput(){
      output?.close().catch(()=>{});output=null;
      unlockedPlayer?.pause();unlockedPlayer?.remove();unlockedPlayer=null;
      routeAudio(null);
    }
    async function playDecoded(response,signal){
      const ctx=call?callContext:output;
      if(!ctx||ctx.state==="closed")return false;
      let buffer;
      try{
        const data=await response.arrayBuffer();signal.throwIfAborted();
        if(ctx.state!=="running"){
          await Promise.race([ctx.resume(),new Promise(resolve=>setTimeout(resolve,450))]);
          if(ctx.state!=="running")return false;
        }
        buffer=await ctx.decodeAudioData(data);
      }catch{return false;}
      signal.throwIfAborted();
      if(ctx!==(call?callContext:output)||ctx.state!=="running"||!buffer?.duration)return false;
      const src=outputNode=ctx.createBufferSource();
      src.buffer=buffer;src.connect(ctx.destination);
      if(call&&micNode)src.connect(micNode,0,1);
      await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(Error("پخش متوقف شد.")),buffer.duration*1000+3000);
        const done=()=>{clearTimeout(timeout);signal.removeEventListener("abort",done);resolve();};
        src.onended=done;signal.addEventListener("abort",done,{once:true});src.start();
      });
      return true;
    }
    retry.onclick=()=>{
      if(!retrySpeech||mode!=="idle")return;
      unlock();speak(retrySpeech,true);
    };
    function discardAudio(){
      if(outputNode){
        try{outputNode.stop();}catch{}
        outputNode.disconnect();outputNode=null;
      }
      playbackNode?.disconnect();playbackNode=null;
      if(audio){
        audio.onended=audio.onerror=null;audio.pause();
        if(audio.src.startsWith("blob:"))URL.revokeObjectURL(audio.src);
        audio.removeAttribute("src");audio.load();audio=null;
      }
    }
    function stopVoice(){
      retry.hidden=true;retrySpeech=null;
      spoken++;speechController?.abort();speechController=null;discardAudio();
      if(mode==="speak"){if(!call)routeAudio(null);state("idle");}
    }
    async function speak(text,force=false){
      stopVoice();if(!live||(!force&&!auto)){resumeCall();return;}
      if(!call)routeAudio("playback");
      const n=spoken,parts=sentences(text);
      const controller=speechController=new AbortController(), signal=controller.signal;
      const load=i=>speechPart(parts[i],signal).catch(e=>({error:e}));
      state("speak");
      if(call){
        $(".av-state").textContent="دارم پاسخ می‌دهم · می‌توانید صحبت کنید";
        hint("برای قطع پاسخ، شروع به صحبت کنید.");
      }
      const pending=[];
      if(parts.length)pending.push(load(0));
      if(parts.length>1)pending.push(load(1));
      try{
        for(let i=0;i<parts.length;i++){
          const r=await pending[i];
          if(n!==spoken||!live)return;
          if(r.error)throw r.error;
          if(i>0&&i+1<parts.length)pending.push(load(i+1));
          // A call reuses its gesture-unlocked context for local clips and
          // Safari playback. Feed that same output into echo cancellation.
          if((!call&&output)||(call&&(clips.has(parts[i])||!window.MediaSource?.isTypeSupported?.("audio/mpeg")))){
            if(await playDecoded(r.clone(),signal)){discardAudio();continue;}
            if(n!==spoken||!live)return;
          }
          const player=audio=(!call&&unlockedPlayer)||new Audio();
          player.playsInline=true;
          if(call&&micNode){
            // Tap only the assistant's own local MP3, never system audio.
            playbackNode=callContext.createMediaElementSource(player);
            playbackNode.connect(callContext.destination);
            playbackNode.connect(micNode,0,1);
          }
          const done=new Promise((ok,fail)=>{
            player.onended=ok;player.onerror=()=>fail(Error("صدا پخش نشد."));
            signal.addEventListener("abort",ok,{once:true});
          });
          if(call)await audioSource(player,r,signal);
          else {
            const blob=await r.blob();signal.throwIfAborted();
            player.src=URL.createObjectURL(blob);
          }
          if(n!==spoken||!live)return;
          let watchdog;
          try{
            const started=new Promise((resolve,reject)=>{
              watchdog=setTimeout(()=>reject(Error("پخش پاسخ شروع نشد.")),6500);
              player.play().then(resolve,reject);
            });
            await Promise.all([started,done]);
          }finally{clearTimeout(watchdog);}
          if(n!==spoken)return;
          discardAudio();
        }
        if(n===spoken){stopVoice();resumeCall();}
      }catch(e){
        if(n!==spoken||!live)return;
        stopVoice();endCall();state("idle");
        retrySpeech=text;retry.hidden=false;
        hint("پخش خودکار انجام نشد. «پخش دوبارهٔ پاسخ» را بزنید.");
      }
    }
    function endCall(){
      call=false;callGeneration++;finishTurn=null;
      abortPlan();receiveFrame=null;pendingTranscript=null;gate=null;
      if(micNode)micNode.port.onmessage=null;
      warming?.controller.abort();warming=null;
      callButton.setAttribute("aria-pressed","false");
      callLabel();
      const capturing=!!transcription&&!transcription.signal.aborted;
      transcription?.abort();transcription=null;
      micNode?.disconnect();micNode=null;
      callStream?.getTracks().forEach(t=>t.stop());callStream=null;
      if(callContext){callContext.close().catch(()=>{});callContext=null;routeAudio(null);}
      if((mode==="listen"&&!recording)||(mode==="think"&&capturing))state("idle");
      level=0;
    }
    // The mic stays connected throughout a call. Only this dispatcher may
    // interrupt a reply. Never interrupt a confirmed mutation in flight.
    function onFrame({data}){
      if(!live||!call||!gate)return;
      // A cached single-input worklet can outlive an update of the page.
      if(data instanceof Float32Array){
        for(let i=0;i+512<=data.length;i+=512)handleFrame(data.subarray(i,i+512),silentBlock);
      }else handleFrame(data.samples,data.reference);
    }
    const silentBlock=new Float32Array(512);
    function handleFrame(samples,reference){
      if(!gate)return;
      const frame=gate.push(samples,reference);
      if(mode==="execute"||committed){gate.reset();return;}
      if(mode==="listen"&&receiveFrame){receiveFrame(frame);return;}
      if(!frame.started)return;
      if(mode==="speak"||pendingPlan||pendingTranscript){
        const previous=pendingTranscript;
        if(previous && previous.frames.length*gate.dt>=53)return;
        const interrupted=mode==="speak"||previous?.interrupted||gate.referenceTime>0;
        stopVoice();
        abortPlan();
        if(previous){
          transcription?.abort();pendingTranscript=null;
        }
        captureTurn(callGeneration,interrupted,previous?.frames);
      }
    }
    function abortPlan(){
      if(!pendingPlan)return;
      pendingPlan.abort();pendingPlan=null;epoch++;
      if(mode==="think")state("idle");
    }
    function resumeCall(){
      if(call&&live&&micNode&&mode==="idle")captureTurn(callGeneration);
    }
    function scribe(rate,controller,currentTurn){
      const status=connected=>{
        if(!currentTurn())return;
        if(!connected){
          $(".av-voice").value="live";
          hint("اتصال مستقیم Scribe در دسترس نیست. حالت خودکار فعال شد.");
        }
      };
      const turn=TP.createScribeTurn?.({rate,signal:controller.signal,onStatus:status,
        token:signal=>request("realtime-token",{},signal),
        onPartial:text=>{
          if(!currentTurn()||mode!=="listen")return;
          hint("در حال شنیدن… "+text);
          if(!dock.hidden)$(".av-dock span").textContent=text;
        }});
      if(!turn)status(false);
      return turn;
    }
    // Do not wait on a third-party token on the AvalAI path. The optional
    // direct Scribe socket remains a separate, explicitly selected transport.
    async function recognize(data, preview, signal, model=preview?captionModel:callModel) {
      const controller=new AbortController();
      const cancel=()=>controller.abort();
      if(signal.aborted)return {error:Error("مکالمه متوقف شد.")};
      signal.addEventListener("abort",cancel,{once:true});
      const deadline=setTimeout(cancel,preview?3300:Math.min(19000,5000+data.size/150));
      try{
        return await request("listen?model="+model+(preview?"&partial=1&turn=1":"&turn=1"),data,controller.signal);
      }catch(error){
        return {error:controller.signal.aborted?Error("پاسخ رونویسی طول کشید. دوباره بگویید."):error};
      }finally{
        clearTimeout(deadline);
        signal.removeEventListener("abort",cancel);
      }
    }
    function captureTurn(generation,interrupted=false,previous=null){
      const rate=callContext.sampleRate, dt=gate.dt;
      const lead=gate.lead.slice();
      const frames=previous?previous.concat(lead):lead;
      let started=gate.duration>=.095;
      let time=frames.length*dt,last=time;
      const controller=transcription=new AbortController();
      const currentTurn=()=>call&&live&&generation===callGeneration&&finishTurn===finish&&!controller.signal.aborted;
      const method=$(".av-voice").value;
      const avalTurn=TP.createAvalTurn({
        rate,signal:controller.signal,
        send:(samples,partial,signal)=>{
          // Include a quiet tail so ASR does not drop the last consonant.
          if(!partial)samples.push(new Float32Array(Math.ceil(.11*rate)));
          return recognize(wav(samples,rate),partial,signal);
        },
        caption:text=>{
          if(!currentTurn()||mode!=="listen")return;
          hint("در حال شنیدن… "+text);
          if(!dock.hidden)$(".av-dock span").textContent=text;
        }
      });
      let turn,streamed=0;
      function forward(){
        if(method!=="direct")return;
        if(!streamed)turn=scribe(rate,controller,currentTurn);
        if(turn)while(streamed<frames.length)turn.push(frames[streamed++]);
        streamed=frames.length;
      }
      async function finish(){
        if(!currentTurn()||pendingTranscript)return;
        if(!started){hint("اول صحبت کنید. با مکث شما پاسخ می‌دهم.");return;}
        receiveFrame=null;gate.reset();level=0;state("think");
        // New speech before a response extends this turn. Never act on a caption.
        pendingTranscript={frames,interrupted};
        const text=await turn?.finish();
        if(!currentTurn())return;
        let result=text?{text}:await avalTurn.finish(frames);
        if(!currentTurn())return;
        if(result?.error&&!result.error.noRetry){
          hint("در حال تلاش دوباره برای تشخیص گفتار…");
          result=await recognize(wav(frames,rate),false,controller.signal,backupModel);
        }
        if(!currentTurn())return;
        pendingTranscript=null;finishTurn=null;controller.abort();state("idle");
        if(!result?.text){
          if(call)resumeCall();
          hint(result?.error?.message||"دوباره بگویید.");
          return;
        }
        if(!overlay.hidden)hint();else expand();
        await ask(result.text,interrupted);
      }
      finishTurn=finish;
      if(started)forward();
      state("listen");
      hint(interrupted?"صدای شما را می‌شنوم. ادامه بدهید.":"وسط پاسخ هم می‌توانید صحبت کنید.");
      if(!dock.hidden)$(".av-dock span").textContent="گوش می‌دهم…";
      receiveFrame=({frame,level:rms,voice:voiced,started:detected})=>{
        if(!currentTurn())return;
        time+=dt;
        level=Math.min(1,rms*11);
        frames.push(frame);
        if(voiced)last=time;
        if(!started){
          if(!detected){
            if(frames.length*dt>.36)frames.shift();
            if(time>35){endCall();hint("به دلیل سکوت طولانی، میکروفون خاموش شد.");}
            return;
          }
          started=true;
          interrupted=interrupted||gate.referenceTime>0;
        }
        forward();
        const silence=time-last;
        if(silence>.44||frames.length*dt>53){finish();return;}
        if(method==="live"||(method==="direct"&&(!turn||turn.failed)))avalTurn.push(frames,voiced,silence);
      };
    }
    async function startCall(){
      if(call){
        endCall();stopVoice();hint("مکالمه پایان یافت.");return;
      }
      if(["think","execute","listen"].includes(mode))return;
      stopVoice();
      if(!navigator.mediaDevices?.getUserMedia||!(window.AudioContext||window.webkitAudioContext)){
        hint("این مرورگر به میکروفون یا پخش صدا دسترسی ندارد. مرورگر اصلی دستگاه را باز کنید.");return;
      }
      if(!window.AudioWorkletNode||!TP.createAvalTurn){hint("برای ضبط دستی روی گوی بزنید.");return;}
      const n=++callGeneration;
      if(!auto)$(".av-sound").click();
      hint("در حال اتصال میکروفون…");
      call=true;callButton.setAttribute("aria-pressed","true");callLabel();
      try{
        routeAudio("play-and-record");
        const AudioCtx=window.AudioContext||window.webkitAudioContext;
        let context;
        try{context=new AudioCtx({sampleRate:16000,latencyHint:"interactive"});}
        catch{context=new AudioCtx();}
        callContext=context;
        await context.resume();
        await context.audioWorklet.addModule(micModule);
        if(n!==callGeneration)return;
        const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1}});
        if(n!==callGeneration){stream.getTracks().forEach(t=>t.stop());return;}
        callStream=stream;warmCount();
        // Preload only short, non-personal audio. No provider request on a cache hit.
        for(const key of ["hello","vendors","history","quotes","tray","layer","confirm","check"]){
          const text=prompts[key];
          if(fixedAudio.has(text))continue;
          fetch(clips.get(text),{cache:"force-cache",priority:"low"}).then(async r=>{
            if(!r.ok||!r.headers.get("content-type")?.startsWith("audio/mpeg"))return;
            const blob=await r.blob();
            if(blob.size&&blob.size<1000000)fixedAudio.set(text,blob);
          }).catch(()=>{});
        }
        gate=new TP.VoiceGate(context.sampleRate);
        const node=micNode=new AudioWorkletNode(context,"ariana-mic",{numberOfInputs:2,channelCount:1,channelCountMode:"explicit"});
        node.port.onmessage=onFrame;
        node.onprocessorerror=()=>{if(n===callGeneration){endCall();stopVoice();hint("پردازش میکروفون متوقف شد. مکالمه را دوباره شروع کنید.");}};
        context.createMediaStreamSource(stream).connect(node);node.connect(context.destination);
        stream.getAudioTracks()[0].onended=()=>{if(n===callGeneration){endCall();stopVoice();}};
        if(mode==="idle")captureTurn(n);
      }catch{if(n===callGeneration){endCall();hint("مکالمه باز نشد. اجازهٔ میکروفون را بررسی کنید یا با گوی ضبط کنید.");}}
    }
    const loadedMics=new WeakMap();
    function loadMic(context){
      if(!context?.audioWorklet||!window.AudioWorkletNode)return false;
      if(!loadedMics.has(context)){
        const ready=context.audioWorklet.addModule(micModule).then(()=>true).catch(()=>{
          loadedMics.delete(context);return false;
        });
        loadedMics.set(context,ready);
      }
      return loadedMics.get(context);
    }
    let tapNode,tapController;
    function tapStream(ctx,input,rec,controller){
      const current=()=>recording&&recorder===rec&&!controller.signal.aborted;
      const rate=ctx.sampleRate;
      const node=tapNode=new AudioWorkletNode(ctx,"ariana-mic",{numberOfInputs:2,channelCount:1,channelCountMode:"explicit"});
      input.connect(node);node.connect(ctx.destination);
      const streaming=new AbortController();
      controller.signal.addEventListener("abort",()=>streaming.abort(),{once:true});
      const turn=$(".av-voice").value==="direct"?scribe(rate,streaming,current):null;
      let frames=[],length=0,busy=false,preview="";
      let quiet=0,early,attempt=0,voiced=false;
      node.onprocessorerror=()=>streaming.abort();
      node.port.onmessage=({data})=>{
        if(!current())return;
        const frame=data.samples||data;
        turn?.push(frame);
        frames.push(frame);length+=frame.length;
        // For short turns start a full transcription during a pause. Invalidate
        // it on ANY further sound. Only a read-only navigation may use it.
        if(!turn||turn.failed){
          if(frame.some(v=>Math.abs(v)>.003)){
            quiet=0;voiced=true;early=null;
          }else quiet+=frame.length;
          if(voiced&&!early&&!busy&&!preview&&length>=rate*.65&&quiet>rate*.16&&
             length<rate*2.6&&length-attempt>=rate*.65){
            attempt=length;
            const candidate=recognize(wav(frames,rate),false,controller.signal)
              .then(r=>{
                if(current()&&r.text&&early===candidate)hint("پیش‌نمایش گفتار… "+r.text.slice(-96));
                return r.text;
              }).catch(()=>null);
            early=candidate;
          }
        }
        // Only show provisional snippets during a manual recording.
        // Never feed these fragments into ask(), even after stopping.
        if(length>=rate*2.6&&!busy){
          if(!early&&(!turn||turn.failed)){
            busy=true;
            recognize(wav(frames,rate),true,controller.signal)
              .then(r=>{
                if(!current()||!r.text)return;
                preview=(preview+" "+r.text).trim().slice(-96);
                hint("پیش‌نمایش گفتار… "+preview);
              }).catch(()=>{}).finally(()=>{busy=false;});
          }
          frames=[];length=0;attempt=Infinity;
        }
      };
      return {async finish(){
        const text=await turn?.finish();
        if(text||!early||streaming.signal.aborted||card)return text;
        const candidate=await Promise.race([early,new Promise(resolve=>setTimeout(()=>resolve(null),1300))]);
        if(candidate&&TP.purchaseStep?.(candidate)?.kind==="open")return candidate;
        return null;
      }};
    }
    function release(){
      if(tapNode){tapNode.port.onmessage=null;tapNode.disconnect();tapNode=null;}
      clearTimeout(timer);
      stream?.getTracks().forEach(x=>x.stop());stream=null;
      meterInput?.disconnect();meterInput=null;
      if(ac&&ac!==output)ac.close().catch(()=>{});ac=null;level=0;
    }
    function stopMic(cancel){
      if(cancel)tapController?.abort();
      if(!recording)return;
      recording=false;
      if(cancel&&recorder)recorder.onstop=null;
      if(recorder?.state==="recording")recorder.stop();
      recorder=null;release();
      if(cancel)routeAudio(null);
      else {if(auto){routeAudio("playback");unlock();}else routeAudio(null);state("think");}
    }
    // The final recording can be WebM on Chrome or M4A on Safari. Supply the
    // transcription service with uniform mono PCM when the browser can decode it.
    async function turnAudio(blob){
      if(!output||!blob.size)return blob;
      let decoded;
      try{decoded=await output.decodeAudioData(await blob.arrayBuffer());}
      catch{return blob;}
      const input=decoded.getChannelData(0),scale=decoded.sampleRate/16000;
      const samples=new Float32Array(Math.floor(input.length/scale));
      let peak=0,voiced=0;
      for(let i=0,k=0;i<samples.length;i++){
        const end=Math.min(input.length,Math.round((i+1)*scale));
        let v=0,start=k;
        while(k<end)v+=input[k++];
        samples[i]=v/Math.max(1,k-start);
        peak=Math.max(peak,Math.abs(samples[i]));
        if(Math.abs(samples[i])>.003)voiced++;
      }
      if(peak<.006||voiced<120)throw Error("صدایی دریافت نشد. اجازهٔ میکروفون و ورودی صدا را بررسی کنید.");
      if(peak<.35){
        const gain=Math.min(5,.6/peak);
        for(let i=0;i<samples.length;i++)samples[i]*=gain;
      }
      return wav([samples],16000);
    }
    async function listen(){
      if(mode==="listen"){stopMic(false);return;}
      if(mode==="think"||mode==="execute")return;
      endCall();stopVoice();state("think");
      const n=epoch;
      try{
        if(!window.MediaRecorder||!navigator.mediaDevices?.getUserMedia){
          state("idle");hint("ضبط صدا در این مرورگر در دسترس نیست. از مرورگر اصلی گوشی یا نوار تایپ استفاده کنید.");return;
        }
        routeAudio("play-and-record");
        const ready=$(".av-voice").value!=="scribe_v2"&&loadMic(output);
        const s=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1}});
        const useWorklet=ready&&await Promise.race([ready,new Promise(resolve=>setTimeout(()=>resolve(false),500))]);
        if(!active(n)||document.hidden){s.getTracks().forEach(t=>t.stop());if(active(n)){routeAudio(null);state("idle");}return;}
        stream=s;
        const controller=tapController=new AbortController();
        let turn;
        const mimeType=["audio/webm;codecs=opus","audio/mp4","audio/ogg;codecs=opus"].find(t=>MediaRecorder.isTypeSupported?.(t));
        const rec=recorder=new MediaRecorder(s,mimeType?{mimeType}:{}), chunks=[];
        rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
        rec.onerror=()=>{
          if(!active(n)||recorder!==rec)return;
          stopMic(true);state("idle");hint("ضبط صدا متوقف شد. دوباره روی گوی بزنید.");
        };
        rec.onstop=async()=>{
          if(!active(n)){controller.abort();return;}
          recording=false;release();state("think");
          try{
            let text=await turn?.finish();
            if(!active(n))return;
            if(!text){
              const data=await turnAudio(new Blob(chunks,{type:rec.mimeType||chunks[0]?.type||"audio/webm"}));
              if(!active(n))return;
              const model=$(".av-voice").value==="scribe_v2"?"scribe_v2":callModel;
              let result=await recognize(data,false,controller.signal,model);
              if(result.error&&!result.error.noRetry&&active(n)&&model!==backupModel)result=await recognize(data,false,controller.signal,backupModel);
              if(result.error)throw result.error;
              text=result.text;
            }
            if(active(n)){state("idle");ask(text);}
          }catch(e){if(active(n)){routeAudio(null);state("idle");hint(e.message);}}
          finally{controller.abort();if(tapController===controller)tapController=null;}
        };
        rec.start();recording=true;state("listen");hint("برای پایان صحبت و دریافت پاسخ، دوباره گوی را بزنید.");
        if(!auto)hint("پخش صدا خاموش است. برای شنیدن پاسخ، بلندگو را روشن کنید.");
        timer=setTimeout(()=>stopMic(false),60000);
        try{
          ac=output||new AudioContext();const a=ac.createAnalyser();a.fftSize=256;meterInput=ac.createMediaStreamSource(s);meterInput.connect(a);
          const bins=new Uint8Array(128);
          function sample(){if(!recording||rec!==recorder)return;a.getByteFrequencyData(bins);level=Math.min(1,bins.reduce((x,y)=>x+y,0)/8500);requestAnimationFrame(sample);}
          sample();
          if(useWorklet)turn=tapStream(ac,meterInput,rec,controller);
          else if($(".av-voice").value==="live")hint("رونویسی پس از توقف ضبط انجام می‌شود.");
        }catch{}
      }catch{release();if(active(n)){routeAudio(null);state("idle");hint("اجازهٔ میکروفون را بررسی کنید یا پیام را بنویسید.");}}
    }
    const button=(k,label,cls="")=>'<button type="button" class="'+cls+'" data-av="'+k+'">'+label+'</button>';
    function carry(){
      try {
        sessionStorage.setItem("av.turns",JSON.stringify({id:bridge.id,turns,auto,stt:$(".av-voice").value,until:Date.now()+90000}));
      }catch{}
    }
    function clearCard(){card?.remove();card=null;final=null;current=null;hint();}
    function cancel(){
      stopVoice();clearCard();state("idle");bubble("درخواست لغو شد. کاری انجام ندادم.");speak("لغو شد.");
    }
    function makeCard(a,content,buttons){
      card?.remove();card=document.createElement("section");card.className="av-check";
      card.innerHTML=content+'<div class="av-actions">'+buttons+button("cancel","لغو")+'</div>';
      log.append(card);
      card.onfocusin=e=>{if(call&&e.target.matches("input,textarea")){endCall();stopVoice();hint("مکالمه برای ویرایش دستی متوقف شد.");}};
      card.querySelectorAll("button").forEach(btn=>btn.onclick=()=>{
        if(call&&mode==="listen"){endCall();}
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
      const details=[a.request?"درخواست "+a.request:"",s.supplier,digits,s.items?.map(i=>i.title).join("، "),s.text?.slice(0,240),"آیا این کار را انجام بدهم؟"].filter(Boolean).join(". ");
      speak(clips.has(title)?[title,details]:title+". "+details);
    }
    async function prepare(a,editing=false){
      const n=epoch;
      current=a;
      if(["open","history","smart"].includes(a.kind))return summary(a,{});
      if(!editing && a.kind==="rfq"&&(!a.phone||!a.supplier||!a.ids.length)){
        const missing=!a.ids.length?"کدام قلم را بفرستم؟ نام کالا یا «همه اقلام» را بگویید.":!a.supplier?"نام تأمین‌کننده چیست؟":"شمارهٔ همراه تأمین‌کننده را با صفر، رقم به رقم بگویید.";
        bubble(missing);edit(a);speak(missing);return;
      }
      state("think");
      try{
        const {kind,aid,ids,text,supplier,phone,thread}=a;
        const s=await request("prepare",{kind,aid,ids,text,supplier,phone,thread},pendingPlan?.signal);
        if(active(n))summary(a,s);
      }catch(e){if(active(n)){state("idle");if(a.kind==="rfq"||editing)edit(a);bubble(e.message,false,false);hint(e.message);speak(e.message);}}
    }
    async function ask(raw,interrupted=false){
      const text=raw.trim();
      if(!text||!live||["listen","think","execute"].includes(mode))return;
      stopVoice();
      box.value="";box.style.height="";
      if(!dock.hidden)expand();
      const scope=bridge.context().aid||0;
      const n=epoch, history=turns.filter(row=>row.scope===scope);

      bubble(text,true);
      const cmd=text.replace(/[.،!؟\u200c\s]/g,"").replace(/تایید/g,"تأیید");
      if(final&&["تأییدمیکنم","تأیید","بلهتأییدمیکنم","بلهانجامبده","تأییدوارسال"].includes(cmd)){
        // A fragment of the speaker's own output must never approve an action.
        if(interrupted){
          bubble("هنوز اجرا نکردم. پس از پایان صدا دوباره تأیید کنید یا دکمهٔ تأیید را بزنید.",false,false);
          resumeCall();return;
        }
        return approve(true);
      }
      if(interrupted&&["صبرکن","صبرکنید","ساکت","بسکن","بسه","قطعکن","یهلحظه","توقف","وایسا"].includes(cmd)){
        resumeCall();return;
      }
      if(card&&["لغو","لغوکن","نه","انصراف"].includes(cmd))return cancel();
      const draft=current?.kind==="rfq"&&!final ? {kind:"rfq",aid:current.aid,supplier:current.supplier,phone:current.phone,ids:current.ids,text:current.text}:null;
      clearCard();state("think");
      const c=context();source=c;
      const plan=call ? new AbortController() : null;
      pendingPlan=plan;
      try{
        const memoryQuestion=/حافظه|دفعه قبل|بار قبل|آخرین (?:کار|بار)|صحبت قبلی|مکالمه قبلی|یادت|قدم بعد|گام بعد|مرحله بعد|بعدش? چی|حالا چ|چی (?:خواست|ازت|گفت|کار کرد)|چیکار کرد|چه کار.*(?:کرد|خواست|انجام)|^ادامه بده/.test(text.replace(/‌/g," "));
        const local=!draft&&!memoryQuestion&&(instantAnswer(text)||await bridge.quick?.(text));
        if(memoryQuestion)await writing;
        if(!active(n)||plan?.signal.aborted)return;
        const r=local||await request("ask",{...c,text,history,draft},plan?.signal);
        if(!active(n))return;
        state("idle");
        const navigate=["open","history"].includes(r.action?.kind)&&!/چگونه|چطوری?|چرا|کجاست|راهنما|نکن|نرو|نزن|[؟?]/.test(text);
        if(r.action&&(navigate||local?.direct)){
          pendingPlan=null;
          return execute(r.action);
        }
        if(r.activity==="list")remember("list");
        if(r.reply)bubble(r.reply);
        if(r.memory){
          if(journalFailed)bubble("ثبت آخرین فعالیت در حافظه ممکن نشد.",false,false);
          memoryControls();
        }
        if(r.action){
          const a=r.action;
          if(!draft&&["rfq","message"].includes(a.kind)&&a.aid)remember(a.kind==="rfq"?"draft":"draftMessage",a.aid,a.ids?.length===1?a.ids[0]:0);
          await prepare(a);
        }
        else {hint(r.degraded?"راهنمای محلی فعال است. پاسخ مدل دریافت نشد.":"");speak(r.speech||r.reply);}
      }catch(e){if(active(n)){state("idle");bubble(e.message,false,false);box.value=text;endCall();speak(e.message);}}
      finally{if(pendingPlan===plan)pendingPlan=null;}
    }
    function compact(text){
      box.blur();
      overlay.hidden=true;dock.hidden=false;exit.hidden=false;
      $(".av-dock-line").prepend(ball);dock.append(bottom);
      $(".av-dock span").textContent=text;
      if(document.getElementById("app"))document.getElementById("app").inert=false;
    }
    function expand(typing=false){
      live=true;launch.hidden=true;dock.hidden=true;exit.hidden=true;
      $(".av-hero").prepend(ball);$(".av-panel").append(bottom);overlay.hidden=false;fit();
      if(document.getElementById("app"))document.getElementById("app").inert=true;
      context();state("idle");hint();
      if(!stopDrawing)stopDrawing=animate($("canvas"),()=>({mode,level}));
      scroll();
      (typing?box:ball).focus({preventScroll:true});
    }
    function cleanStage(){if(play.parentNode!==root)root.append(play);play.classList.remove("av-inline");pointer.hidden=true;play.hidden=true;play.replaceChildren();root.ownerDocument.querySelectorAll(".av-target").forEach(e=>e.classList.remove("av-target"));}
    function close(){
      bridge.clearStep?.();live=false;epoch++;endCall();stopMic(true);release();stopVoice();closeOutput();cleanStage();clearCard();
      overlay.hidden=dock.hidden=exit.hidden=true;launch.hidden=false;stopDrawing?.();stopDrawing=null;
      if(document.getElementById("app"))document.getElementById("app").inert=false;
      log.replaceChildren();speechCache.clear();box.value="";turns=[];state("idle");launch.focus({preventScroll:true});
    }
    async function approve(voice=false){
      if(!final||!current||committed)return;
      const a=current, s=final;
      const c=bridge.context();
      if(c.aid!==source.aid||c.thread!==source.thread||c.item!==source.item||c.page!==source.page){
        clearCard();bubble("صفحه یا قلم تغییر کرده است. دوباره درخواست دهید.");return;
      }
      return execute(a,s,!voice);
    }
    async function execute(a,s={},clicked=false){
      stopVoice();if(clicked)bubble("تأیید می‌کنم",true);
      clearCard();const n=++epoch;
      state("execute");compact(pages[a.page]||"در حال اجرا…");
      const check=()=>{if(!active(n))throw Error("متوقف شد.");};
      const aim=async el=>{
        check();if(!el||!el.isConnected||el.disabled)throw Error("این گزینه اکنون در صفحه در دسترس نیست.");
        el.scrollIntoView({block:"center",inline:"nearest",behavior:reduce.matches?"instant":"smooth"});
        await delay(call?65:210);check();
        if(!matchMedia("(pointer:coarse),(max-width:640px)").matches&&!reduce.matches){
          pointer.hidden=false;
          const r=el.getBoundingClientRect();pointer.style.left=(r.x+r.width*.51)+"px";pointer.style.top=(r.y+r.height*.53)+"px";
          await delay(call?135:320);check();
        }
        el.classList.add("av-target");await delay(call?65:140);el.classList.remove("av-target");check();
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
          if(a.kind==="rfq"&&bridge.inquiry)await bridge.inquiry(a,aim,check,type,s,play);
          else if(a.kind==="message"&&bridge.message)await bridge.message(a,aim,check,type,s);
          else if(["commission","notes"].includes(a.kind))await bridge.before?.(a,aim,check,type,s);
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
          if(report?.leaving)return;
        }
        check();
        report=report||(pages[a.page]?pages[a.page]+" باز شد.":"صفحه باز شد.");
        if(!s.token){
          const kind=a.kind==="open"&&Object.hasOwn(pages,a.page)&&!["alerts","team","account"].includes(a.page)?a.page:a.activity;
          const scope=bridge.context();
          if(kind)remember(kind,scope.aid,scope.item,a.key);
        }
        bubble(report,false);compact(report);state("idle");speak(report);
      }catch(e){
        if(!active(n))return;
        if(a.activity)remember(a.activity,a.aid,a.ids?.[0]);
        const msg=report||((committed&&e instanceof TypeError)?"پاسخ سرور نرسید. پیش از تلاش دوباره، نتیجه را در پنل بررسی کنید.":e.message);
        bubble(msg);compact(msg);state("idle");if(!document.querySelector(".tp-modal-bg"))expand();speak(msg);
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
    const hide=()=>{if(document.hidden&&call){const capturing=!!finishTurn;endCall();stopVoice();if(capturing)state("idle");}if(document.hidden&&recording){stopMic(true);state("idle");hint("ضبط متوقف شد. برای شروع دوباره روی گوی بزنید.");}};
    document.addEventListener("visibilitychange",hide);
    root.addEventListener("click",e=>{
      if(e.target.closest(".av-launch,.av-ball,.av-submit,.av-replay,.av-next,.av-sound,[data-av]"))unlock();
    },true);
    launch.onclick=()=>expand();exit.onclick=$(".av-close").onclick=close;
    $(".av-next").onclick=()=>{
      if(mode==="execute"||mode==="think"||committed)return;
      if(mode==="listen"){
        // A tap replaces just the current utterance, not the continuous call.
        if(!call)return;
        transcription?.abort();finishTurn=null;receiveFrame=null;gate?.reset();state("idle");
      }
      ask("قدم بعدی چیه؟");
    };
    stopCall.onclick=()=>{if(call)startCall();};
    box.onfocus=()=>{
      if(call||mode==="speak"){endCall();stopVoice();}
      if(!dock.hidden&&mode==="idle")expand(true);
    };
    overlay.onclick=e=>{
      if(e.target===overlay&&mode==="idle"&&!card)compact("دستیار خرید");
    };
    callButton.onclick=startCall;
    ball.onclick=()=>{
      if(call&&mode==="listen"){finishTurn?.();return;}
      if(call&&mode==="speak"){stopVoice();gate?.reset();resumeCall();return;}
      if(call)return;
      if(committed||mode==="execute"||mode==="think")return;
      if(!dock.hidden){stopVoice();expand();}
      listen();
    };
    $(".av-sound").onclick=e=>{
      auto=!auto;stopVoice();e.currentTarget.setAttribute("aria-pressed",String(auto));
      e.currentTarget.innerHTML=auto?speaker:svg("M3 9h4l5-4v14l-5-4H3Zm13 0 6 6m-6 0 6-6");
      hint(auto?"پخش خودکار روشن شد.":"پخش خودکار خاموش شد.");resumeCall();
    };
    $(".av-compose").onsubmit=e=>{e.preventDefault();ask(box.value);};
    box.oninput=()=>{box.style.height="auto";box.style.height=Math.min(98,box.scrollHeight)+"px";};
    box.onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();unlock();ask(box.value);}};
    state("idle");
    try{
      if(sessionStorage.getItem("av.dock")==="1"){
        sessionStorage.removeItem("av.dock");
        const carried=JSON.parse(sessionStorage.getItem("av.turns")||"null");
        sessionStorage.removeItem("av.turns");
        if(carried?.id===bridge.id&&carried.until>Date.now()&&Array.isArray(carried.turns)){
          for(const row of carried.turns.slice(-10))if(typeof row?.text==="string"&&row.scope===(bridge.context().aid||0))bubble(row.text,row.role==="user");
          if(carried.auto===false)$(".av-sound").click();
          if(["live","direct","scribe_v2"].includes(carried.stt))$(".av-voice").value=carried.stt;
        }
        const saved=JSON.parse(sessionStorage.getItem("av.page")||"null");
        sessionStorage.removeItem("av.page");
        queueMicrotask(async()=>{
          if(!root.isConnected)return;
          expand();compact("دستیار خرید");
          if(!saved&&carried?.id===bridge.id&&carried.until>Date.now()&&bridge.context().page==="corr.main"){
            const c=bridge.context();
            remember("correspond",c.aid);
            bubble(prompts.correspond);compact(prompts.correspond);speak(prompts.correspond);
          }
          if(saved&&saved.id===bridge.id&&Object.hasOwn(pages,saved.page)&&saved.page!=="correspond"&&Number.isSafeInteger(saved.aid)&&Array.isArray(saved.ids)&&saved.ids.every(Number.isSafeInteger)){
            await execute({kind:"open",page:saved.page,aid:saved.aid,ids:saved.ids,query:typeof saved.query==="string"?saved.query:""});
          }
        });
      }
    }catch{}
    return {id:bridge.id,destroy(){close();viewport?.removeEventListener("resize",fit);viewport?.removeEventListener("scroll",fit);document.removeEventListener("keydown",keys,true);document.removeEventListener("visibilitychange",hide);root.remove();}};
  }
})();
