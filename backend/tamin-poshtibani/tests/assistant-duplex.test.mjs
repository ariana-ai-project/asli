import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const script = name => readFileSync(new URL("../../../frontend/tamin-poshtibani/" + name, import.meta.url), "utf8");
const window = { TP: {} };
runInNewContext(script("assistant-duplex.js"), { window });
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
