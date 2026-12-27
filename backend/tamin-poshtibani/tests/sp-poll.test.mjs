import test from "node:test";
import assert from "node:assert/strict";
import { sqliteD1 } from "./run.mjs";
import { startSupplierPolling } from "../../../server/sp-telegram.mjs";
import { ensureSchema } from "../../../worker/api.js";
import { saveSecureConfigVerified } from "../../../worker/secure-config.js";
import { ensureSpWebhook } from "../../../worker/sp-bot.js";

test("VPS supplier polling replaces the old webhook without dropping or replaying updates", {timeout: 9000}, async t => {
  const DB = await sqliteD1();
  if (!DB) return t.skip("node:sqlite");
  const env = { DB, TG_SP_BOT_TOKEN:"test", TG_API_BASE:"https://tg.test/bot",SITE_ORIGIN:"https://assistant.ariana-co.com:1413" };
  assert.equal(startSupplierPolling({...env,SITE_ORIGIN:"https://test.example"}),undefined);
  await ensureSchema(env);
  env.CONFIG_ENCRYPTION_KEY = "11".repeat(32);
  await saveSecureConfigVerified(env,{secrets:{TG_SP_BOT_TOKEN:"test"}});
  delete env.TG_SP_BOT_TOKEN;
  const calls = [];
  let ready;
  const waiting = new Promise(resolve=>{ ready = resolve; });
  const update = {update_id:456, message:{chat:{id:123,type:"private"},message_id:1,text:"/start"}};
  t.mock.method(globalThis,"fetch",async (url,{body,signal})=>{
    const method = url.split("/").at(-1);
    const args = JSON.parse(body);
    calls.push({method,args});
    if (method === "getUpdates" && args.offset) {
      ready();
      await new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}));
    }
    const result = { getMe:{is_bot:true,username:"SupplierBot",id:9},getWebhookInfo:{url:"https://old.test/tamin-poshtibani/api/tg/sp-webhook"},
      deleteWebhook:true, getUpdates:[update,update], sendMessage:{message_id:2} }[method];
    return Response.json({ok:true,result});
  });
  const poll = startSupplierPolling(env);
  try {
    await waiting;
    assert.equal(env.spPolling.state,"ready");
    assert.equal((await ensureSpWebhook(env,"",true)).transport,"polling");
    assert.deepEqual(calls.map(x=>x.method),["getMe","getWebhookInfo","deleteWebhook","getUpdates","sendMessage","getUpdates"]);
    assert.equal(calls[2].args.drop_pending_updates,false);
    assert.equal(calls.at(-1).args.offset,457);
    assert.equal(JSON.parse(DB.raw.prepare("SELECT value FROM settings WHERE key='spPollCursor'").get().value).offset,457);
  } finally { await poll.stop(); }
});
