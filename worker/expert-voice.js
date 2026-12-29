import { HttpError } from "./http.js";
import { normalizeModelBase } from "./model-provider.js";

export const CHAT = "deepseek-v4.1-flash";
const STT = [
  "scribe_v2","gpt-4o-transcribe","gpt-4o-mini-transcribe","whisper-1",
  "groq.whisper-large-v3-turbo","groq.whisper-large-v3",
];
export const ARAN = "PEdcOLzbXYhL8IKOswXB"; // ElevenLabs Aran – Parsi
const TTS = ["eleven_v4_turbo","eleven_v3","gpt-4o-mini-tts"];
const limits = new Map();
export function limitAssistant(id, kind) {
  const now = Date.now();
  for (const [k,v] of limits) if (now >= v.until) limits.delete(k);
  const k = id + "/" + kind;
  const entry = limits.get(k) || { n:0, until:now+60000 };
  limits.set(k,entry);
  if (++entry.n > (kind === "models" ? 5 : kind === "speak" || kind === "/expert-assistant/memory" ? 45 : 20)) throw new HttpError("تعداد درخواست‌ها زیاد است. یک دقیقه دیگر تلاش کنید.",429);
}
export function avalKey(env) {
  return env.AVALAI_API_KEY || (normalizeModelBase(env.ANTHROPIC_API_BASE) === "https://api.avalai.ir" && env.ANTHROPIC_API_KEY);
}
async function aval(env, path, body) {
  const key = avalKey(env);
  if (!key) throw new HttpError("کلید اول‌اِی‌آی در تنظیمات دسترسی سامانه ثبت نشده است.",503);
  const headers = {Authorization:"Bearer "+key};
  const form = body instanceof FormData;
  if (body && !form) headers["Content-Type"]="application/json";
  let r;
  try {
    r = await fetch("https://api.avalai.ir/v1/"+path,{method:body?"POST":"GET",headers,
      body:form?body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(35000)});
  } catch { throw new HttpError("ارتباط با اول‌اِی‌آی برقرار نشد. دوباره تلاش کنید.",502); }
  if (!r.ok) {
    await r.body?.cancel?.().catch(()=>{});
    const message = [401,403].includes(r.status) ? "دسترسی مدل تأیید نشد." : [402,429].includes(r.status) ? "اعتبار یا ظرفیت مدل کافی نیست." : "مدل پاسخ نداد.";
    throw new HttpError(message,502,{providerStatus:r.status});
  }
  return r;
}
export async function chatCompletion(env, messages) {
  const r = await aval(env,"chat/completions",{model:CHAT,messages,temperature:0.15,max_tokens:1050,
    thinking:{type:"disabled"},response_format:{type:"json_object"}});
  const data = await r.json().catch(()=>null);
  const content = data?.choices?.[0]?.message?.content;
  try {
    const obj = JSON.parse(content.trim().replace(/^\x60{3}(?:json)?|\x60{3}$/gi,""));
    if (typeof obj?.reply === "string" && obj.reply.trim()) return obj;
  } catch {}
  throw new HttpError("پاسخ مدل واضح نبود. درخواست را کوتاه‌تر بگویید.",502);
}
async function audioFile(request) {
  const mime=(request.headers.get("content-type")||"").split(";")[0].toLowerCase();
  const ext = ({"audio/webm":"webm","audio/mp4":"m4a","audio/mpeg":"mp3","audio/ogg":"ogg","audio/wav":"wav"})[mime];
  if (!ext || !request.body) throw new HttpError("فرمت ضبط صدا پشتیبانی نمی‌شود.",415);
  const chunks=[];
  let n=0;
  for await (const part of request.body) {
    n+=part.length;
    if(n>6*1024*1024) throw new HttpError("پیام صوتی بیش از ۶ مگابایت است.",413);
    chunks.push(part);
  }
  if(n<100) throw new HttpError("صدایی دریافت نشد.",422);
  return new File(chunks,"voice."+ext,{type:mime});
}
// The direct credential is never returned to a browser or sent to a different
// gateway. Realtime uses a short-lived, single-use token, not the AvalAI key.
let retryScribeAt=0;
async function scribeToken(env){
  const base=(env.ELEVENLABS_API_BASE||"https://api.elevenlabs.io").replace(/\/+$/,"");
  const unavailable={available:false};
  if(Date.now()<retryScribeAt)return {...unavailable,providerStatus:403,reason:"non_json"};
  if(!env.ELEVENLABS_API_KEY||base!=="https://api.elevenlabs.io")return unavailable;
  try{
    const r=await fetch(base+"/v1/single-use-token/realtime_scribe?max_session_duration_seconds=90",{
      method:"POST",headers:{"xi-api-key":env.ELEVENLABS_API_KEY},
      signal:AbortSignal.timeout(3500),redirect:"error",cache:"no-store"
    });
    if(!r.ok){
      const error=await r.json().catch(()=>null);
      if(!error&&r.status===403)retryScribeAt=Date.now()+60000;
      const reason=error?.detail?.status||error?.detail?.code;
      const known=["missing_permissions","invalid_api_key","quota_exceeded","ip_not_allowed","country_blocked","rate_limit_exceeded","unauthorized","forbidden"];
      return {...unavailable,providerStatus:r.status,...(known.includes(reason)?{reason}:{}),...(!error?{reason:"non_json"}:{})};
    }
    const {token}=await r.json();
    if(typeof token!=="string"||!token.trim()||token===env.ELEVENLABS_API_KEY)return unavailable;
    return {available:true,token,model:"scribe_v2_realtime"};
  }catch{return unavailable;}
}
export async function voiceRoute(request,env,ex,path,url,{json,readJson}) {
  const mode=path.split("/").pop();
  limitAssistant(ex.id,mode==="listen" && url.searchParams.has("partial") ? "partial" : mode);
  if(path==="/expert-assistant/realtime-token" && request.method==="POST"){
    return Response.json(await scribeToken(env),{headers:{"Cache-Control":"private, no-store"}});
  }
  if(path==="/expert-assistant/models" && request.method==="GET") {
    const data=await (await aval(env,"models")).json();
    const ids=(data.data || []).map(x=>x.id).filter(x=>typeof x==="string");
    return json({count:ids.length, realtime:ids.filter(x=>/realtime|scribe|live[-_]|[-_]live|audio|whisper|speech[-_]to[-_]text/i.test(x)).slice(0,60), invoiceModel:ids.includes("gpt-5.4"), models:ids.filter(x=>/deepseek.*flash|transcribe|whisper|tts|eleven_|scribe_v/i.test(x)).slice(0,200)});
  }
  if(path==="/expert-assistant/listen" && request.method==="POST") {
    const model=url.searchParams.get("model") || STT[0];
    if(!STT.includes(model)) throw new HttpError("مدل رونویسی مجاز نیست.");
    const form=new FormData();
    form.set("file",await audioFile(request));
    form.set("model",model);
    form.set("language","fa");
    // Keep this vocabulary independent of the current expert, speech and intent.
    // In particular, do not prime the recognizer with approvals or recipient data.
    if(url.searchParams.get("turn")==="1"&&(model.startsWith("gpt-4o")||model.startsWith("groq.whisper"))){
      if(String(ex.id).startsWith("director-")){
        form.set("prompt","گفت‌وگوی فارسی دربارهٔ گزارش‌های مدیریتی. واژگان: مناقصه، مناقصات جاری، هشدار، تصمیم، مهلت، درخواست، پروژه، کمیسیون، استعلام، تأمین‌کننده، کارشناس، حقوقی.");
      }else form.set("prompt","گفت‌وگو به فارسی دربارهٔ پنل کارشناس خرید. واژگان: کارتابل، درخواست، قلم، تب، بررسی سوابق، لایه ویژگی، ساختار، جستجوی هوشمند، استعلامات، پیش‌فاکتور، جدول کمیسیون، نامه، مکاتبات، تأمین‌کننده، وندور لیست، حساب کاربری.");
    }
    const d=await (await aval(env,"audio/transcriptions",form)).json().catch(()=>null);
    if(!d?.text?.trim()) throw new HttpError("گفتار تشخیص داده نشد. دوباره صحبت کنید.",422);
    return json({text:d.text.trim().slice(0,1800),model});
  }
  if(path==="/expert-assistant/speak" && request.method==="POST") {
    const {text,model=TTS[0]}=await readJson(request);
    if(!TTS.includes(model)||typeof text!=="string"||!text.trim()||text.length>900) throw new HttpError("متن یا مدل صدا معتبر نیست.",422);
    const opts=model.startsWith("eleven_")?{voice:ARAN}:
      {voice:"coral",instructions:"به فارسی معیار ایران، آرام و واضح بخوان. شماره تلفن را رقم به رقم بخوان."};
    const r=await aval(env,"audio/speech",{model,...opts,input:text,response_format:"mp3"});
    if(!/^(audio\/|application\/octet-stream)/i.test(r.headers.get("content-type")||"")) throw new HttpError("صدای قابل پخش دریافت نشد.",502);
    return new Response(r.body,{headers:{"Content-Type":"audio/mpeg","X-Accel-Buffering":"no","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
  }
  throw new HttpError("مسیر پیدا نشد.",404);
}
