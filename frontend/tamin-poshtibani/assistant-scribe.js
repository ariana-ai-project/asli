// One manual commit per utterance. A partial can update the caption only.
// The recorder retains the full utterance if the socket cannot finish.
(() => {
  "use strict";
  window.TP ||= {};
  const rates = [8000,16000,22050,24000,44100,48000];
  let retryAfter = 0;
  window.TP.createScribeTurn = function({rate, token, signal, onPartial, onStatus}) {
    if (!rates.includes(rate) || typeof WebSocket === "undefined" ||
        signal.aborted || Date.now() < retryAfter) return null;
    const controller = new AbortController();
    let socket, timer, resolve, ready = false, done = false, finishing = false;
    let frames = [], length = 0, total = 0;
    const result = new Promise(r => { resolve = r; });
    const cancel = () => complete(null);
    function complete(text) {
      if (done) return;
      done = true;
      signal.removeEventListener("abort", cancel);
      clearTimeout(timer);
      controller.abort();
      frames = [];
      if (socket) {
        socket.onmessage = socket.onerror = socket.onclose = null;
        try { socket.close(); } catch {}
      }
      resolve(text);
      if(!text&&!signal.aborted)onStatus?.(false);
    }
    function deadline(ms) {
      clearTimeout(timer);
      timer = setTimeout(cancel, ms);
    }
    function send(commit) {
      if (done || !ready || (!commit && length < rate * .14)) return;
      try {
        if (socket.bufferedAmount > 1048576) return cancel();
        const pcm = new DataView(new ArrayBuffer(2 * (length || Math.ceil(rate * .08))));
        let i = 0;
        for (const frame of frames) {
          for (const v of frame) {
            pcm.setInt16(i, Math.max(-32768, Math.min(32767, Math.round(v * 32768))), true);
            i += 2;
          }
        }
        let bytes = "";
        const data = new Uint8Array(pcm.buffer);
        for (let j = 0; j < data.length; j += 8192)
          bytes += String.fromCharCode(...data.subarray(j, j + 8192));
        socket.send(JSON.stringify({message_type:"input_audio_chunk",
          audio_base_64:btoa(bytes), sample_rate:rate, commit}));
        length = 0;
        frames = [];
        if (commit) deadline(2000);
      } catch { cancel(); }
    }
    function message(event) {
      if (done) return;
      try {
        const {message_type:type, text} = JSON.parse(event.data);
        if (type === "session_started") {
          if (ready) return cancel();
          ready = true;
          clearTimeout(timer);
          onStatus?.(true);
          send(finishing);
        } else if (type === "partial_transcript") {
          if (!finishing && typeof text === "string" && text.trim()) onPartial(text.trim().slice(-96));
        } else if (type === "committed_transcript") {
          // Unexpected segment cuts must never dispatch half a command.
          if (!ready || !finishing || typeof text !== "string" || !text.trim() || text.length > 1800) return cancel();
          complete(text.trim());
        } else if (/error|limit|exceeded|blocked|unaccepted|timeout|throttled|insufficient|invalid/i.test(type)) cancel();
      } catch { cancel(); }
    }
    signal.addEventListener("abort", cancel, {once:true});
    deadline(3500);
    (async () => {
      const session = await token(controller.signal);
      if (done) return;
      if (!session?.available || !session.token || session.model !== "scribe_v2_realtime") {
        retryAfter = Date.now() + (session?.providerStatus===403?300000:60000);
        return cancel();
      }
      const params = new URLSearchParams({model_id:session.model, token:session.token,
        language_code:"fa", audio_format:"pcm_" + rate, commit_strategy:"manual"});
      socket = new WebSocket("wss://api.elevenlabs.io/v1/speech-to-text/realtime?" + params);
      socket.onmessage = message;
      socket.onerror = socket.onclose = cancel;
    })().catch(cancel);
    return {
      get failed() { return done && !finishing; },
      push(frame) {
        if (finishing || done) return;
        length += frame.length;
        total += frame.length;
        if (length > rate * 4 || total > rate * 65) return cancel();
        frames.push(frame);
        send(false);
      },
      finish() {
        if (!finishing && !done) {
          finishing = true;
          if (!total) cancel();
          else if (ready) send(true);
          else deadline(950);
        }
        return result;
      }
    };
  };
})();
