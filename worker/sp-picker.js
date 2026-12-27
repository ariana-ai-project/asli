// The VPS runs one Node process. Keep phone handoffs short-lived and out of
// the database, backups, logs and permanent attachment storage.
import { HttpError } from "./http.js";
import { MAX_BYTES } from "./storage.js";

const ttl = 5 * 60_000;
const transfers = new Map();
const ticket = () => crypto.randomUUID().replaceAll("-", "");
const expired = () => new HttpError("مهلت انتخاب فایل تمام شده است. از فرم تلگرام دوباره شروع کنید.", 410);
const busy = () => new HttpError("انتقال فایل در حال حاضر شلوغ است. کمی بعد دوباره تلاش کنید.", 429);
const noStore = { "Cache-Control": "private, no-store" };

function discard(t) {
  clearTimeout(t.timer);
  transfers.delete(t.read);
}

function active(t) {
  return t && t.expires > Date.now() && transfers.get(t.read) === t;
}

function result() {
  return Response.json({ ok: true }, { headers: noStore });
}

export function phonePicker(request, th, who) {
  const owns = t => t.thread === th.id && t.phone === who.supplier.phone_id &&
    t.supplier === who.supplier.supplier_id && t.chat === who.tg?.chat && t.created === th.created_at;
  if (request.method === "POST") {
    for (const t of transfers.values()) {
      if (!active(t) || owns(t)) discard(t);
    }
    if (transfers.size >= 256) throw busy();
    const t = { phone: who.supplier.phone_id, supplier: who.supplier.supplier_id, thread: th.id,
      created: th.created_at, chat: who.tg?.chat, write: ticket(), read: ticket(), expires: Date.now() + ttl };
    transfers.set(t.read, t);
    t.timer = setTimeout(() => discard(t), ttl);
    t.timer.unref?.();
    return Response.json({ read: t.read, write: t.write, ttl }, { headers: noStore });
  }

  const t = transfers.get(request.headers.get("X-Pick-Read"));
  if (!active(t) || !owns(t)) throw expired();
  if (request.method === "DELETE") {
    discard(t);
    return result();
  }
  if (!t.file) return new Response(null, { status: 204, headers: noStore });
  return new Response(t.file, { headers: { ...noStore, "Content-Type": t.mime, "X-Pick-Name": encodeURIComponent(t.name),
    "Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff" } });
}

function mediaType(bytes) {
  const sig = String.fromCharCode(...bytes.slice(0, 12));
  if (sig.startsWith("%PDF-")) return "application/pdf";
  if (sig.startsWith("\xFF\xD8\xFF")) return "image/jpeg";
  if (sig.startsWith("\x89PNG\r\n\x1A\n")) return "image/png";
  if (sig.startsWith("RIFF") && sig.endsWith("WEBP")) return "image/webp";
  if (/^....ftyp(heic|heix|mif1|hevc)/s.test(sig)) return "image/heic";
  throw new HttpError("فایل باید PDF یا تصویر معتبر باشد.", 422);
}

// A one-use write ticket cannot retrieve any file, log in or submit an offer.
let reserved = 0;
export async function receivePhoneFile(request) {
  const write = request.headers.get("X-Pick-Write");
  const t = write && [...transfers.values()].find(x => x.write === write);
  if (!active(t)) throw expired();
  if (t.receiving) throw new HttpError("فایل قبلی در حال انتقال است.", 409);
  const size = Number(request.headers.get("Content-Length"));
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_BYTES || !request.body)
    throw new HttpError("فایل غیرخالی تا ۲۰ مگابایت انتخاب کنید.", 413);
  let name;
  try { name = decodeURIComponent(request.headers.get("X-Pick-Name") || ""); } catch { /* invalid name */ }
  if (!name || name.length > 200 || /[\\/\x00-\x1f]/.test(name)) throw new HttpError("نام فایل معتبر نیست.", 422);
  const used = [...transfers.values()].reduce((sum, item) => sum + (item.file?.length || 0), reserved);
  if (used + size > 80 * 1048576) throw busy();
  reserved += size;
  t.receiving = true;
  try {
    const bytes = new Uint8Array(size);
    let at = 0;
    for await (const chunk of request.body) {
      if (!active(t)) throw expired();
      if (at + chunk.length > size) throw new HttpError("اندازه فایل معتبر نیست.", 413);
      bytes.set(chunk, at);
      at += chunk.length;
    }
    if (at !== size) throw new HttpError("انتقال ناقص بود. فایل را دوباره انتخاب کنید.", 422);
    if (!active(t)) throw expired();
    t.mime = mediaType(bytes);
    t.name = name;
    t.file = bytes;
    t.write = null;
    return result();
  } finally {
    t.receiving = false;
    reserved -= size;
  }
}
