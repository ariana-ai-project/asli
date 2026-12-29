import { HttpError } from "./http.js";
import { managerCode } from "./settings.js";

export const DIRECTOR_DDL=`
CREATE TABLE IF NOT EXISTS director_links (id INTEGER PRIMARY KEY AUTOINCREMENT, fingerprint TEXT NOT NULL UNIQUE, verifier TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, failures INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0, last_login INTEGER);
CREATE TABLE IF NOT EXISTS executive_owners (owner INTEGER PRIMARY KEY, created INTEGER NOT NULL);
INSERT OR IGNORE INTO executive_owners(owner,created) SELECT id,created FROM director_links WHERE id=2 AND created=1798539625486 AND expires=1806315625486;
CREATE TABLE IF NOT EXISTS director_sessions (h TEXT PRIMARY KEY, owner INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS director_turns (id INTEGER PRIMARY KEY, owner INTEGER NOT NULL, asked TEXT NOT NULL, reply TEXT NOT NULL, filters TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_director_turns ON director_turns(owner,id);
`;

const hex=data=>Array.from(new Uint8Array(data),b=>b.toString(16).padStart(2,"0")).join("");
const hash=async s=>hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)));
const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const pinOf=x=>String(x||"").replace(/[۰-۹]/g,d=>"۰۱۲۳۴۵۶۷۸۹".indexOf(d)).trim();
const denied=()=>new HttpError("لینک خصوصی یا رمز ورود معتبر نیست.",401);
// The installation migration above assigns a role to one existing account, never
// to sessions issued before the migration. Both original factors remain required.
const sessionKey=async (env,token)=>hash("session:"+token+":"+(token.startsWith("dir_e_")?"executive":await managerCode(env)));
export async function directorSession(env,token){
  if(!/^dir_(?:e_)?[a-f0-9]{64}$/.test(token||""))throw denied();
  const h=await sessionKey(env,token);
  const grant=await env.DB.prepare("SELECT l.id,s.expires,e.owner AS principal FROM director_sessions s JOIN director_links l ON l.id=s.owner LEFT JOIN executive_owners e ON e.owner=l.id AND e.created=l.created WHERE s.h=? AND s.expires>? AND l.expires>?").bind(h,Date.now(),Date.now()).first();
  if(!grant)throw new HttpError("نشست پایان یافته است. از لینک خصوصی دوباره وارد شوید.",401);
  if(!!grant.principal!==token.startsWith("dir_e_"))throw denied();
  return {...grant,h,executive:!!grant.principal};
}
export async function directorLink(env,body){
  const db=env.DB;
  if(body.action==="list")return {links:(await db.prepare("SELECT id,created,expires,last_login FROM director_links WHERE id NOT IN (SELECT owner FROM executive_owners) ORDER BY id DESC").all()).results};
  if(body.action==="revoke"){
    const id=Number(body.id);
    if(!Number.isSafeInteger(id)||id<1)throw denied();
    if(await db.prepare("SELECT owner FROM executive_owners WHERE owner=?").bind(id).first())throw new HttpError("این دسترسی در اختیار مدیرعامل است.",403);
    await db.batch(["director_links","director_sessions","director_turns"].map((name,i)=>db.prepare("DELETE FROM "+name+" WHERE "+(i?"owner":"id")+"=?").bind(id)));
    return {ok:true};
  }
  const pin=pinOf(body.pin);
  if(body.action!=="issue"||!/^\d{4,12}$/.test(pin))throw new HttpError("رمز را با ۴ تا ۱۲ رقم بنویسید.",422);
  const secret=random(),now=Date.now(),expires=now+90*86400000;
  const fingerprint=await hash("link:"+secret+":"+await managerCode(env));
  const result=await db.prepare("INSERT INTO director_links(fingerprint,verifier,created,expires) VALUES (?,?,?,?)")
    .bind(fingerprint,await hash("pin:"+secret+":"+pin),now,expires).run();
  return {id:result.meta.last_row_id,secret,expires};
}
export async function directorLogin(env,body){
  const secret=String(body.secret||""),pin=pinOf(body.pin),db=env.DB;
  if(!/^[a-f0-9]{64}$/.test(secret)||!/^\d{4,12}$/.test(pin))throw denied();
  const now=Date.now(),fingerprint=await hash("link:"+secret+":"+await managerCode(env));
  const independent=await hash("executive:"+secret);
  const g=await db.prepare("SELECT l.id,l.verifier,l.locked,l.expires,e.owner AS principal FROM director_links l LEFT JOIN executive_owners e ON e.owner=l.id AND e.created=l.created WHERE (l.fingerprint=? OR (e.owner IS NOT NULL AND l.fingerprint=?)) AND l.expires>?").bind(fingerprint,independent,now).first();
  if(!g)throw denied();
  if(g.locked>now)throw new HttpError("ورود با این لینک موقتاً بسته است. ۱۵ دقیقه بعد تلاش کنید.",429);
  if(await hash("pin:"+secret+":"+pin)!==g.verifier){
    await db.prepare("UPDATE director_links SET locked=CASE WHEN failures>=4 THEN ? ELSE 0 END, failures=(failures+1)%5 WHERE id=? AND locked<=?").bind(now+900000,g.id,now).run();
    throw denied();
  }
  const executive=!!g.principal;
  const token=(executive?"dir_e_":"dir_")+random(),expires=Math.min(g.expires,now+4*3600000);
  await db.batch([
    db.prepare("UPDATE director_links SET last_login=?,failures=0,locked=0,fingerprint=? WHERE id=?").bind(now,executive?independent:fingerprint,g.id),
    db.prepare("DELETE FROM director_sessions WHERE expires<=?").bind(now),
    db.prepare("INSERT INTO director_sessions(h,owner,expires) VALUES (?,?,?)").bind(await sessionKey(env,token),g.id,expires)
  ]);
  return {token,expires,executive,linkExpires:g.expires};
}
