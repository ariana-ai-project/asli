(() => {
"use strict";
const TP=window.TP;
function wav(frames,rate){
  const n=frames.reduce((t,f)=>t+f.length,0)+Math.floor(.1*rate);
  const a=new ArrayBuffer(44+n*2),v=new DataView(a);
  for(const [p,str] of [[0,"RIFF"],[8,"WAVEfmt "],[36,"data"]])
    [...str].forEach((ch,i)=>v.setUint8(p+i,ch.charCodeAt(0)));
  for(const [p,x] of [[4,36+2*n],[16,16],[24,rate],[28,rate*2],[40,n*2]])v.setUint32(p,x,true);
  for(const [p,x] of [[20,1],[22,1],[32,2],[34,16]])v.setUint16(p,x,true);
  let i=44;
  for(const f of frames)for(const x of f){v.setInt16(i,Math.round(Math.max(-1,Math.min(1,x))*32767),true);i+=2;}
  return new Blob([a],{type:"audio/wav"});
}
window.directorVoice=({api,display,ask,interrupt,notice})=>{
  let ctx,stream,mic,gate,call=false,enabled=true,player,turn,tts,life=0,mode="idle",chimeUntil=0,previousSession;
  const counts=new Map(),audioCache=new Map();
  let fallback;
  function spokenCount(index){
    if(!counts.has(index)){
      counts.set(index,fetch("./aran/count-"+index+".mp3",{cache:"force-cache"})
        .then(r=>r.ok?r.blob():null).catch(()=>null));
    }
    return counts.get(index);
  }
  const labels={idle:"برای گفتگو با دیده‌بان، گوی را لمس فرمایید",init:"در حال آماده‌سازی میکروفون…",listen:"بفرمایید، در خدمتم…",think:"در حال بررسی…",speak:"در حال ارائهٔ گزارش"};
  function state(next){
    mode=next;
    display(labels[next],call,next);
    window.directorLight(next);
  }
  function stopAudio(){
    tts?.abort();tts=null;fallback?.pause();
    if(player){try{player.stop();}catch{}player.disconnect();player=null;}
  }
  function unlock(){
    const Ctx=window.AudioContext||window.webkitAudioContext;
    if(!Ctx||navigator.audioSession||window.webkitAudioContext){
      if(!fallback){
        fallback=new Audio();
        fallback.playsInline=true;
        const url=URL.createObjectURL(wav([new Float32Array(400)],16000));
        fallback.src=url;fallback.play().catch(()=>{}).finally(()=>URL.revokeObjectURL(url));
      }
    }
    if(!Ctx)return false;
    if(!ctx||ctx.state==="closed"){
      try{ctx=new Ctx({sampleRate:16000,latencyHint:"interactive"});}catch{try{ctx=new Ctx();}catch{return false;}}
    }
    if(ctx.state!=="running")ctx.resume().catch(()=>{});
    return true;
  }
  function stop(){
    ++life;call=false;stopAudio();interrupt();
    fallback?.removeAttribute("src");fallback=null;audioCache.clear();
    turn?.controller.abort();turn=null;
    if(mic){mic.port.onmessage=null;mic.disconnect();mic=null;}
    stream?.getTracks().forEach(t=>t.stop());stream=null;
    ctx?.close().catch(()=>{});ctx=null;gate=null;
    try{if(previousSession)navigator.audioSession.type=previousSession;}catch{}
    previousSession=null;state("idle");
  }
  function chime(){
    const at=ctx.currentTime;
    chimeUntil=at+.42;
    for(const [frequency,offset] of [[730,0],[984,.115]]){
      const o=ctx.createOscillator(),g=ctx.createGain(),t=at+offset;
      o.frequency.value=frequency;
      g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.082,t+.012);
      g.gain.exponentialRampToValueAtTime(.0001,t+.32);
      o.connect(g);g.connect(ctx.destination);g.connect(mic,0,1);
      o.start(t);o.stop(t+.34);
    }
  }
  function listen(){
    turn=null;
    if(call){gate.reset();state("listen");}else state("idle");
  }
  function think(){
    stopAudio();
    turn?.controller.abort();turn=null;
    gate?.reset();state("think");
  }
  async function respond(text,count){
    if(!text||!enabled||(!ctx&&!fallback)){listen();return;}
    stopAudio();state("speak");
    const controller=tts=new AbortController(),{signal}=controller;
    const context=ctx;
    const pieces=text.match(/[^.؟!]+[.؟!]?/g)||[text];
    const parts=pieces.length>1&&pieces[0].length>17?[pieces[0],pieces.slice(1).join("")]:[text];
    async function prepare(s,recording){
      try{
        const line=s.trim().slice(0,860);
        let blob=audioCache.get(line);
        if(Number.isInteger(recording)&&recording>=0&&recording<=20){
          const local=await spokenCount(recording);
          if(signal.aborted)return null;
          if(local&&context){
            try{return await context.decodeAudioData(await local.arrayBuffer());}catch{}
          }else if(local)return local;
        }
        if(!blob){
          blob=await api("speak",{model:"eleven_v4_turbo",text:line},signal);
          if(signal.aborted)return null;
          if(audioCache.size>=12)audioCache.delete(audioCache.keys().next().value);
          audioCache.set(line,blob);
        }
        if(!blob||signal.aborted)return null;
        if(!context)return blob;
        if(context.state!=="running")await context.resume().catch(()=>{});
        if(context.state!=="running"&&fallback)return blob;
        return await context.decodeAudioData(await blob.arrayBuffer());
      }catch(e){return {error:e};}
    }
    try{
      // Start with the actual answer, not an introductory announcement.
      const loads=parts.filter(s=>s.trim()).map((s,i)=>prepare(s,i?undefined:count));
      for(const loaded of loads){
        const buffer=await loaded;
        if(signal.aborted||ctx!==context)return;
        if(!buffer)continue;
        if(buffer.error)throw buffer.error;
        if(buffer instanceof Blob){
          const url=URL.createObjectURL(buffer);
          try{
            await new Promise((ok,fail)=>{
              signal.addEventListener("abort",ok,{once:true});
              fallback.onended=ok;fallback.onerror=fail;
              fallback.src=url;fallback.play().catch(fail);
            });
          }finally{URL.revokeObjectURL(url);}
          continue;
        }
        if(context.state!=="running")await context.resume();
        if(signal.aborted)return;
        const src=player=context.createBufferSource();
        src.buffer=buffer;src.connect(context.destination);
        if(mic)src.connect(mic,0,1);
        await new Promise(resolve=>{
          signal.addEventListener("abort",resolve,{once:true});src.onended=resolve;src.start();
        });
        if(signal.aborted)return;
        src.disconnect();player=null;
      }
    }catch{if(!signal.aborted)notice("پخش پاسخ انجام نشد. متن پاسخ را بخوانید.");}
    finally{if(tts===controller){tts=null;listen();}}
  }
  function begin(frames){
    const controller=new AbortController(),rate=ctx.sampleRate;
    const t=turn={frames,controller,quiet:0,pending:false};
    t.asr=TP.createAvalTurn({rate,signal:controller.signal,
      caption:text=>{if(turn===t&&!t.pending)display(text,true,"listen");},
      send:(audio,partial,signal)=>api("listen?turn=1&model="+(partial?"groq.whisper-large-v3-turbo&partial=1":"gpt-4o-transcribe"),wav(audio,rate),signal)
    });
  }
  async function finish(t){
    t.pending=true;gate.reset();state("think");
    try{
      let answer=await t.asr.finish(t.frames);
      if(turn!==t)return;
      const doubtful=/مراوده|مناغص/.test(answer?.text||"");
      if(doubtful||(answer?.error&&!answer.error.status?.toString().startsWith("4")))
        answer=await api("listen?model=scribe_v2",wav(t.frames,ctx.sampleRate),t.controller.signal);
      if(turn!==t)return;
      if(!answer?.text)throw answer?.error||Error("لطفاً دوباره بفرمایید.");
      t.controller.abort();turn=null;
      const text=answer.text.trim();
      if(/^(توقف|ساکت|صبر کن|کافیه)[.!؟ ]*$/.test(text)){listen();return;}
      if(/^(قطع تماس|قطع مکالمه|خداحافظ)[.!؟ ]*$/.test(text)){stop();return;}
      await ask(text);
    }catch(e){if(turn===t){listen();notice(e.message);}}
  }
  let last=0;
  function feed({data}){
    if(!call||!gate)return;
    const v=gate.push(data.samples,data.reference);
    if(ctx.currentTime<chimeUntil){gate.reset();last=ctx.currentTime;return;}
    let energy=v.level;
    if(mode==="speak"){
      let sum=0;for(const x of data.reference)sum+=x*x;
      energy=Math.sqrt(sum/data.reference.length);
    }
    window.directorLight(mode,energy*10);
    if(v.started&&(!turn||turn.pending)){
      const retained=turn?.pending&&turn.frames.length*gate.dt<52?turn.frames:[];
      turn?.controller.abort();stopAudio();interrupt();state("listen");
      begin(retained.concat(gate.lead));last=ctx.currentTime;return;
    }
    if(mode!=="listen"){last=ctx.currentTime;return;}
    if(!turn){if(ctx.currentTime-last>60){stop();notice("میکروفون پس از یک دقیقه سکوت بسته شد.");}return;}
    const t=turn;
    t.frames.push(v.frame);t.quiet=v.voice?0:t.quiet+gate.dt;
    if(t.quiet>.39||t.frames.length*gate.dt>52){finish(t);return;}
    t.asr.push(t.frames,v.voice,t.quiet);
  }
  async function toggle(){
    if(call){stop();return;}
    if(!window.AudioWorkletNode||!navigator.mediaDevices?.getUserMedia){
      notice("امکان مکالمه در این مرورگر وجود ندارد. سؤال را بنویسید.");return;
    }
    stopAudio();interrupt();call=true;state("init");const current=++life;
    try{
      try{if(navigator.audioSession){previousSession=navigator.audioSession.type;navigator.audioSession.type="play-and-record";}}catch{}
      if(!unlock())throw Error();
      const context=ctx;
      await context.audioWorklet.addModule("assistant-mic.js");
      if(life!==current)return;
      const s=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1}});
      if(life!==current){s.getTracks().forEach(t=>t.stop());return;}
      stream=s;await context.resume();
      if(life!==current)return;
      gate=new TP.VoiceGate(context.sampleRate);
      mic=new AudioWorkletNode(context,"ariana-mic",{numberOfInputs:2,channelCount:1,channelCountMode:"explicit"});
      context.createMediaStreamSource(stream).connect(mic);mic.connect(context.destination);
      mic.port.onmessage=feed;
      mic.onprocessorerror=stream.getAudioTracks()[0].onended=()=>{if(current===life)stop();};
      last=ctx.currentTime;chime();listen();spokenCount(0);
    }catch{if(life===current){stop();notice("اجازهٔ میکروفون و تنظیمات صدای مرورگر را بررسی کنید.");}}
  }
  document.addEventListener("visibilitychange",()=>{if(document.hidden&&(call||player))stop();});
  window.addEventListener("pagehide",stop);
  return {toggle,stop,unlock,think,respond,listen,get active(){return call;},get busy(){return !!turn||mode==="think"||mode==="speak";},
    sound(){enabled=!enabled;if(!enabled&&mode==="speak"){stopAudio();listen();}return enabled;}
  };
};
})();
