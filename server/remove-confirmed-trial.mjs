// One-time removal of an explicitly confirmed test exchange on the deployed VPS.
// No HTTP handler, credentials, phone numbers, or personal documents in this migration.
import { createHash } from 'node:crypto';

export let stage = 'preflight';
const digest = value => createHash('sha256').update(value).digest('hex');
const expected = 'dd6e2f5b45610902c840cd697b66ea2b91b61a0c0814a31454be95ccd256d810';
const fileDigest = 'f6ed49db6a643baac27cba1ceb5c15d7ba3a98bf67bf5fd4d7c4dc6455c9eba1';

function inspect(db) {
  const thread = 58;
  const rows = (table, fields) => db.prepare('SELECT ' + fields + ' FROM ' + table + ' WHERE thread_id=? ORDER BY id').all(thread).map(r=>Object.values(r));
  stage = 'owner';
  const owner = db.prepare('SELECT t.id,t.assignment_id,t.request_id,s.name,p.phone FROM sp_threads t JOIN sp_suppliers s ON s.id=t.supplier_id JOIN sp_phones p ON p.id=t.phone_id WHERE t.id=?').get(thread);
  if (!owner || owner.assignment_id !== 17) return null;
  const messages = rows('sp_msgs','id,who,kind,at,body');
  const bundles = rows('sp_bundles','id,state,pf_name,pf_size,created_at');
  const lines = rows('sp_lines','id,item_id,state,bundle_id,quote_id,qty,price');
  stage = 'fingerprint';
  if (digest(JSON.stringify([Object.values(owner),messages,bundles,lines])) !== expected) return null;
  const exists = (sql, ...args) => !!db.prepare(sql).get(...args);
  for (const table of ['sp_files','sp_line_history','ai_threads','ai_props','offpf','final_call_sups','commission_notes','item_models','ai_log','ai_calls','ai_feedback','ai_rates','cr_turns','cr_facts','alarms']) {
    stage = "ref-" + table;
    if (exists("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",table) &&
        exists('SELECT 1 FROM '+table+' WHERE thread_id=?',thread)) return null;
  }
  stage = 'storage-key';
  const keys = rows('sp_bundles','id,pf_key').map(row=>row[1]);
  if (keys.length!==2 || new Set(keys).size!==2) return null;
  for (const key of keys) {
    if (!/^\d{4}-\d\d-\d\d\/17\/\d+-[a-z0-9]+-sp-(?:pf-)?TEST-\d+\.pdf$/.test(key) ||
        exists('SELECT 1 FROM sp_bundles WHERE thread_id<>? AND pf_key=?',thread,key) ||
        exists('SELECT 1 FROM proformas WHERE storage_key=?',key) ||
        exists('SELECT 1 FROM sp_files WHERE skey=?',key) ||
        exists('SELECT 1 FROM tg_uploads WHERE storage_key=?',key) ||
        (exists("SELECT 1 FROM sqlite_master WHERE type='table' AND name='offpf'") && exists('SELECT 1 FROM offpf WHERE skey=?',key))) return null;
  }
  return keys;
}

export async function removeTestExchange(db, store) {
  const keys = inspect(db);
  if (!keys || !store) return false;
  stage = 'read-documents';
  const files = await Promise.all(keys.map(async key => {
    const f = await store.get(key);
    if (!f) return null;
    const bytes = Buffer.from(await new Response(f.body).arrayBuffer());
    if (digest(bytes)!==fileDigest) throw new Error('Unexpected attachment');
    return bytes;
  }));
  if (JSON.stringify(inspect(db))!==JSON.stringify(keys)) return false;
  try {
    for (let i=0;i<keys.length;i++) {
      stage = 'remove-' + i;
      if (files[i]) await store.remove(keys[i]);
      if (await store.get(keys[i])) throw new Error('Attachment not removed');
    }
    db.exec('BEGIN IMMEDIATE');
    if (JSON.stringify(inspect(db))!==JSON.stringify(keys)) throw new Error('Test exchange changed');
    stage = 'transaction';
    const otherBefore = db.prepare("SELECT id,rev FROM sp_threads WHERE assignment_id=17 AND id<>58 ORDER BY id").all();
    db.prepare("UPDATE sp_tg SET focus=NULL,flow_json=NULL WHERE focus=?").run(58);
    for (const table of ['sp_sms','sp_msgs','sp_lines','sp_bundles']) db.prepare('DELETE FROM '+table+' WHERE thread_id=?').run(58);
    db.prepare("DELETE FROM sp_threads WHERE id=?").run(58);
    const otherAfter = db.prepare("SELECT id,rev FROM sp_threads WHERE assignment_id=17 AND id<>58 ORDER BY id").all();
    if (JSON.stringify(otherBefore)!==JSON.stringify(otherAfter)) throw new Error('Unrelated change');
    db.exec('COMMIT');
    return true;
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK");
    await Promise.allSettled(files.map(async (bytes, i) => {
      if (bytes && !(await store.get(keys[i]))) await store.put(keys[i], bytes, {contentType:"application/pdf", size:bytes.length});
    }));
    throw e;
  }
}

// Some deployments use Supabase, which can return a 400 with NoSuchKey after removal.
export async function cleanupOnce(env) {
  const { storage } = await import('../worker/storage.js');
  stage = 'configuration';
  const { withSecureConfig } = await import('../worker/secure-config.js');
  env = await withSecureConfig(env);
  const store = storage(env);
  if (!store) return;
  if (store.backend === 'supabase') {
    store.get = async key => {
      const url = env.SUPABASE_URL.replace(/\/+$/, "") + "/storage/v1/object/" + (env.SUPABASE_BUCKET || "proformas") + "/" + key;
      const r = await fetch(url, {headers:{Authorization:"Bearer " + env.SUPABASE_SERVICE_KEY, apikey:env.SUPABASE_SERVICE_KEY}, signal:AbortSignal.timeout(15000)});
      if (r.ok) return {body:r.body};
      if (r.status===404) return null;
      if (r.status===400) {
        const data = await r.json();
        if (String(data.statusCode)==="404" || data.code==="NoSuchKey" || data.error==="not_found") return null;
      }
      stage = "document-status-" + r.status;
      throw new Error("Cannot verify test attachment");
    };
  }
  return removeTestExchange(env.DB.raw, store);
}
