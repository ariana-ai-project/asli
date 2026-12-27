import { setTimeout as sleep } from "node:timers/promises";
import { withSecureConfig } from "../worker/secure-config.js";
import { ensureSchema } from "../worker/api.js";
import { receiveSpUpdate } from "../worker/sp-bot.js";
import { spApi } from "../worker/sp-push.js";

// On the VPS Telegram cannot POST to :1413. Only the single server process
// owns getUpdates. Workers and conventional HTTPS deployments keep webhooks.
export function startSupplierPolling(env, ctx) {
  const mode = env.TG_SP_MODE;
  if (mode === "webhook" || env.spPolling) return;
  if (mode !== "polling" && env.SITE_ORIGIN !== "https://assistant.ariana-co.com:1413") return;
  const status = env.spPolling = { state: "connecting" };
  const controller = new AbortController();
  const { signal } = controller;
  let current;
  const call = (method, body) => spApi(current).call(method, body, AbortSignal.any([signal, AbortSignal.timeout(30000)]));

  async function connect() {
    const me = await call("getMe");
    const expected = env.TG_SP_BOT_USERNAME?.trim().replace(/^@/, "");
    if (!me?.is_bot || !me.username || (expected && me.username.toLowerCase() !== expected.toLowerCase())) {
      throw Object.assign(new Error(), { code: "identity" });
    }
    const hook = await call("getWebhookInfo");
    if (hook.url) {
      // Preserve queued updates during switchover, including /start.
      await call("deleteWebhook", { drop_pending_updates: false });
    }
    status.username = me.username;
    const v = { id: me.id, username: me.username, at: Date.now(), mode: "polling" };
    await env.DB.prepare("INSERT INTO settings (key,value,updated_at) VALUES ('spBot',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at")
      .bind(JSON.stringify(v), v.at).run();
    const cursor = await env.DB.prepare("SELECT value,updated_at FROM settings WHERE key='spPollCursor'").first();
    // Telegram can pick a random update id after a week without traffic.
    const last = cursor && Date.now() - cursor.updated_at < 6 * 86400000 ? JSON.parse(cursor.value) : null;
    return { id: me.id, offset: last?.id === me.id ? last.offset : 0 };
  }

  async function loop() {
    let cursor, failures = 0;
    while (!signal.aborted) {
      try {
        await ensureSchema(env);
        const config = await withSecureConfig(env);
        const token = config.TG_SP_BOT_TOKEN;
        if (!token || [config.TG_BOT_TOKEN, config.TG_TEAM_BOT_TOKEN, config.TG_VB_BOT_TOKEN].includes(token)) {
          status.state = !token ? "unconfigured" : "shared_token";
          status.username = null;
          cursor = null;
          await sleep(15000, null, { signal }).catch(() => {});
          continue;
        }
        if (token !== current?.TG_SP_BOT_TOKEN) {
          status.username = null;
          status.lastOk = null;
          status.state = "connecting";
          cursor = null;
        }
        current = config;
        cursor ||= await connect();
        const updates = await call("getUpdates", {
          offset: cursor.offset, limit: 20, timeout: status.lastOk ? 15 : 0,
          allowed_updates: ["message", "callback_query", "my_chat_member"],
        });
        if (!Array.isArray(updates)) throw new Error();
        status.lastOk = Date.now();
        status.state = "ready";
        for (const update of updates) {
          if (signal.aborted) return;
          if (!Number.isSafeInteger(update.update_id) || update.update_id < cursor.offset) continue;
          await receiveSpUpdate(current, update, ctx);
          cursor.offset = update.update_id + 1;
          await env.DB.prepare("INSERT INTO settings (key,value,updated_at) VALUES ('spPollCursor',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at")
            .bind(JSON.stringify(cursor), Date.now()).run();
        }
        failures = 0;
      } catch (e) {
        if (signal.aborted) return;
        cursor = null;
        status.state = ({ 401: "unauthorized", 404: "not_found", 409: "conflict", 429: "limited", identity: "identity" })[e.code] || "unavailable";
        // Never log a Telegram request URL (contains the token).
        console.warn("supplier telegram", status.state);
        const delay = Math.max(e.retryAfter || 0, Math.min(60, 2 ** ++failures));
        await sleep(delay * 1000, null, { signal }).catch(() => {});
      }
    }
  }
  const done = loop();
  return { async stop() {
    controller.abort();
    await done;
    await Promise.allSettled([...(ctx?.promises || [])]);
  } };
}
