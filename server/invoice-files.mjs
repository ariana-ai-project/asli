// Private VPS fallback for supplier invoices. This directory lives beside the
// database, outside both the web root and the versioned release directories.
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, open, readFile, statfs, unlink } from "node:fs/promises";
import { join } from "node:path";
import { MAX_BYTES } from "../worker/storage.js";

const types = { pdf:"application/pdf", jpg:"image/jpeg", png:"image/png", webp:"image/webp",
  heic:"image/heic", gif:"image/gif", avif:"image/avif", heif:"image/heif", bin:"application/octet-stream" };
const valid = /^vps-invoice\/([a-f0-9-]{36}\.([a-z]+))$/;
const missing = () => new Response(null, {status:404, headers:{"Cache-Control":"no-store"}});

export function invoiceFiles(root, origin, secret = randomBytes(32)) {
  function locate(key) {
    const m = valid.exec(key);
    if (!m || !Object.hasOwn(types, m[2])) throw new Error("Invalid invoice key");
    return { path:join(root, m[1]), type:types[m[2]], ext:m[2] };
  }
  const signature = (key, expires) => createHmac("sha256", secret)
    .update("asli/invoice/v1:" + key + ":" + expires).digest("hex");
  async function get(key) {
    const {path,type} = locate(key);
    try {
      const body = await readFile(path);
      return { body, contentType:type, size:body.length };
    } catch (e) { if (e.code === "ENOENT") return null; throw e; }
  }
  return {
    async put(bytes, mime) {
      if (!bytes.length || bytes.length > MAX_BYTES) throw new Error("Invalid invoice size");
      const ext = Object.keys(types).find(k => types[k] === mime) || "bin";
      const key = "vps-invoice/" + randomUUID() + "." + ext;
      const {path} = locate(key);
      await mkdir(root, {recursive:true, mode:0o700});
      const {bavail,bsize} = await statfs(root);
      if (bavail * bsize < bytes.length + 256 * 1048576) throw new Error("Insufficient invoice storage");
      const file = await open(path, "wx", 0o600);
      try {
        try { await file.writeFile(bytes); await file.sync(); }
        finally { await file.close(); }
      } catch (e) { await unlink(path).catch(() => {}); throw e; }
      return key;
    },
    get,
    async remove(key) {
      try { await unlink(locate(key).path); } catch (e) { if (e.code !== "ENOENT") throw e; }
    },
    // The bot and invoice reader require short-lived URLs. Panel downloads
    // continue to use authenticated thread membership checks.
    async signedUrl(key, seconds = 300) {
      locate(key);
      const expires = Date.now() + Math.min(900, seconds) * 1000;
      const url = new URL("/tamin-poshtibani/api/sp/invoice-link", origin);
      url.search = new URLSearchParams({key, expires, sig:signature(key, expires)});
      return url.href;
    },
    async download(url) {
      const q = url.searchParams, key = q.get("key"), expires = Number(q.get("expires")), sig = q.get("sig");
      if (!valid.test(key) || !Number.isSafeInteger(expires) || expires <= Date.now() ||
        !/^[0-9a-f]{64}$/.test(sig) || !timingSafeEqual(Buffer.from(sig), Buffer.from(signature(key, expires)))) return missing();
      const f = await get(key);
      if (!f) return missing();
      return new Response(f.body, {headers:{
        "Content-Type": f.contentType, "Content-Disposition":"attachment; filename=invoice." + locate(key).ext,
        "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff", "Content-Security-Policy":"sandbox",
        "Referrer-Policy":"no-referrer"
      }});
    },
  };
}
