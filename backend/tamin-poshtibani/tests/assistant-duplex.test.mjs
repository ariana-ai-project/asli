import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const script = name => readFileSync(new URL("../../../frontend/tamin-poshtibani/" + name, import.meta.url), "utf8");
const window = { TP: {} };
runInNewContext(script("assistant-duplex.js"), { window, AbortController });
const gate = () => new window.TP.VoiceGate(16000);
const silence = new Float32Array(512);
const tone = Float32Array.from(silence, (_, i) => .08 * Math.sin(i * .15));

test("speaker echo at different delays never triggers speech; simultaneous user speech does", () => {
  for (const delay of [0, 7, 797, 2160, 5101]) {
    const g = gate();
    const samples = Float32Array.from({ length: 512 * 32 }, (_, i) =>
      .11 * Math.sin(i * .055 + .000003 * i * i) + .05 * Math.sin(i * .144));
    for (let k = 0; k < 32; k++) {
      const n = k * 512;
      const reference = samples.subarray(n, n + 512);
      const mic = Float32Array.from(silence, (_, i) =>
        .22 * (samples[n + i - delay] || 0) + (k < 26 ? 0 : tone[i]));
      const f = g.push(mic, reference);
      if (k < 26) assert.equal(f.started, false, "echo delay " + delay);
      if (k === 31) assert.equal(f.started, true, "double talk delay " + delay);
    }
  }
});

test("brief clicks do not interrupt; first syllable is retained and history remains bounded", () => {
  const g = gate();
  assert.equal(g.push(tone, silence).started, false);
  for (let i = 0; i < 80; i++) assert.equal(g.push(silence, silence).started, false);
  for (let i = 0; i < 3; i++) assert.equal(g.push(tone, silence).started, i === 2);
  assert.ok(g.lead.length <= 12);
  assert.equal(g.lead.at(-3), tone);
  g.reset();
  assert.equal(g.lead.length, 0);
  assert.equal(g.push(silence, silence).started, false);
});

test("audio worklet delivers synchronized microphone and playback and clocks silence", () => {
  let Processor;
  runInNewContext(script("assistant-mic.js"), {
    AudioWorkletProcessor: class {}, registerProcessor: (name, p) => { Processor = p; }
  });
  const mic = new Processor(), packets = [];
  mic.port = { postMessage: p => packets.push(p) };
  const block = new Float32Array(128);
  for (let i = 0; i < 8; i++) {
    mic.process(i < 4 ? [[block.map(() => .5)], [block.map(() => -.25)]] : [[], []], [[block]]);
  }
  assert.equal(packets.length, 2);
  assert.equal(packets[0].samples[511], .5);
  assert.equal(packets[0].reference[511], -.25);
  assert.equal(packets[1].samples[0], 0);
  assert.equal(packets[1].reference[0], 0);
});

function avalTurn(send,caption=()=>{}) {
  const controller = new AbortController();
  const turn = window.TP.createAvalTurn({rate:16000,signal:controller.signal,send,caption});
  return {controller,turn};
}

test("continuous captions cannot execute a partial approval or replace a full turn",async()=>{
  const captions=[],requests=[];
  const {turn}=avalTurn(async (frames,preview)=>{
    requests.push([frames.length,preview]);
    return {text:preview?"تأیید می‌کنم":"تأیید نمی‌کنم"};
  },s=>captions.push(s));
  const frames=Array(45).fill(tone);
  turn.push(frames,true,0);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(captions,["تأیید می‌کنم"]);
  frames.push(...Array(6).fill(silence));
  turn.push(frames,false,.18);
  const result=await turn.finish(frames);
  assert.equal(result.text,"تأیید نمی‌کنم");
  assert.deepEqual(requests,[[45,true],[51,false]]);
  assert.equal(await turn.finish(frames),null);
});

test("resuming within a pause invalidates early speech and captures the entire correction",async()=>{
  const uploads=[];
  const {turn}=avalTurn(async (frames,preview,signal)=>{
    if(!preview)uploads.push({length:frames.length,signal});
    return {text:String(frames.length)};
  });
  const frames=Array(23).fill(tone);
  turn.push(frames,false,.16);
  frames.push(...Array(10).fill(tone));
  turn.push(frames,true,0);
  assert.equal(uploads[0].signal.aborted,true);
  assert.equal((await turn.finish(frames)).text,"33");
  assert.equal(uploads.length,2);
});

test("hanging up aborts both previews and pending full transcription",async()=>{
  const signals=[],captions=[];
  const {turn,controller}=avalTurn(async (frames,preview,signal)=>{
    signals.push(signal);
    return {text:"پاسخ دیرهنگام"};
  },s=>captions.push(s));
  const frames=Array(50).fill(tone);
  turn.push(frames,true,0);
  const pending=turn.finish(frames);
  controller.abort();
  assert.equal(await pending,null);
  assert.equal(signals.length,2);
  assert.ok(signals.every(s=>s.aborted));
  assert.deepEqual(captions,[]);
});

test("long speech uses bounded previews and avoids resending the full recording on every pause",async()=>{
  let captions=0, full=0, max=0;
  const {turn}=avalTurn(async (frames,preview)=>{
    if(preview){captions++;max=Math.max(max,frames.length);}
    else full++;
    return {text:"پاسخ"};
  });
  const frames=[];
  for(let i=0;i<1500;i++){
    const gap=i%35>=30;
    frames.push(gap?silence:tone);
    turn.push(frames,!gap,gap ? .16 : 0);
    if(i%20===0)await new Promise(r=>setImmediate(r));
  }
  await turn.finish(frames);
  assert.ok(captions>5 && captions<=16);
  assert.ok(max<=100 && full<=7);
});
