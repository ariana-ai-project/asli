// Runs on the UI thread, not in the real-time audio rendering callback.
// Browser echo cancellation is the first line of defence. Also compare the
// microphone with a delayed copy of our own playback (including its tail).
(() => {
  const block = 512;
  class VoiceGate {
    constructor(rate) {
      this.dt = block / rate;
      this.history = new Float32Array(Math.ceil(.38 * rate) + block);
      this.referenceTime = 0;
      this.noise = .003;
      this.reset();
    }
    reset() {
      this.lead = [];
      this.duration = 0;
    }
    echo(samples) {
      const h = this.history;
      // Coarse search over playback delays, then refine around the best lag.
      let peak = 0, index = 0;
      const score = (start, stride) => {
        let xx = 0, yy = 0, xy = 0;
        for (let i = 0; i < block; i += stride) {
          const x = samples[i], y = h[start + i];
          xx += x * x;
          xy += x * y;
          yy += y * y;
        }
        return yy > 1e-5 ? xy * xy / (xx * yy + 1e-12) : 0;
      };
      // A periodic vowel can resemble another vowel elsewhere in the buffer.
      // Prefer a previously measured delay/gain over a coincidental match.
      if (this.path) {
        const { start, gain } = this.path;
        let predicted = 0, actual = 0, residual = 0;
        for (let i = 0; i < block; i++) {
          const ref = h[start + i] * gain;
          predicted += ref * ref;
          actual += samples[i] ** 2;
          residual += (samples[i] - ref) ** 2;
        }
        if (predicted > .001 && actual > 4 * predicted && residual > .03) return false;
        if (predicted > .001 && residual < .2 * actual) return true;
      }
      for (let start = 0; start <= h.length - block; start += 2) {
        const c = score(start, 5);
        if (c > peak) { peak = c; index = start; }
      }
      let best = 0, position = index;
      for (let offset = -1; offset <= 1; offset++) {
        const start = index + offset;
        if (start < 0 || start > h.length - block) continue;
        const c = score(start, 1);
        if (c > best) { best = c; position = start; }
      }
      if (best > .85) {
        let xy = 0, yy = 0;
        for (let i = 0; i < block; i++) {
          xy += samples[i] * h[position + i];
          yy += h[position + i] ** 2;
        }
        this.path = { start: position, gain: xy / yy };
      }
      return best > .32;
    }
    push(samples, reference) {
      const h = this.history;
      h.copyWithin(0, block);
      h.set(reference, h.length - block);
      let energy = 0, output = 0, crossings = 0;
      for (let i = 0; i < block; i++) {
        energy += samples[i] ** 2;
        output += reference[i] ** 2;
        if (i && samples[i] * samples[i - 1] < 0) crossings++;
      }
      this.referenceTime = output > .001 ? .38 : Math.max(0, this.referenceTime - this.dt);
      if (!this.referenceTime) this.path = null;
      const level = Math.sqrt(energy / block);
      const threshold = Math.max(this.referenceTime ? .012 : .008, this.noise * 2.8);
      const echo = this.referenceTime > 0 && level > .004 && this.echo(samples);
      if (!this.referenceTime && level < threshold && !this.duration)
        this.noise = Math.min(.012, .94 * this.noise + .06 * level);
      const voice = !echo && level >= threshold && crossings > 1 && crossings < block * .42;
      this.duration = Math.max(0, this.duration + (voice ? this.dt : -this.dt));
      // Leave space for unvoiced consonants preceding the first vowel.
      const frame = echo ? new Float32Array(block) : samples;
      this.lead.push(frame);
      if (this.lead.length * this.dt > .36) this.lead.shift();
      return { frame, level, voice, echo, started: this.duration >= .095 };
    }
  }
  // AvalAI takes finite audio uploads. Keep the mic open, show rolling captions
  // and start the full-turn upload in the first quiet window. A caption cannot
  // become a command, and any continuation invalidates the previous candidate.
  function createAvalTurn({rate, signal, send, caption}) {
    let candidate, partial, lastPreview = 0, lastPause = -Infinity;
    let ended = false, revision = 0;
    const abort = () => {
      candidate?.controller.abort();
      partial?.abort();
    };
    signal.addEventListener("abort", abort, {once:true});
    function read(frames, preview) {
      const controller = new AbortController();
      const result = send(frames.slice(), preview, controller.signal).catch(error => ({error}));
      return {controller, result, revision};
    }
    function push(frames, voiced, silence) {
      if (ended || signal.aborted) return;
      const duration = frames.length * 512 / rate;
      if (voiced) {
        revision++;
        candidate?.controller.abort();
        candidate = null;
      }
      if (silence >= .14 && duration >= .65 && !candidate && duration - lastPause >= Math.max(1.15,duration / 2)) {
        lastPause = duration;
        candidate = read(frames, false);
        return;
      }
      // Only a short rolling window is resent for longer utterances.
      if (!voiced || partial || duration < 1.2 || (lastPreview && duration - lastPreview < 3.05)) return;
      lastPreview = duration;
      const tail = frames.slice(-Math.ceil(3.2 * rate / 512));
      const request = read(tail, true);
      partial = request.controller;
      request.result.then(({text}) => {
        partial = null;
        if (ended || signal.aborted || !text) return;
        caption(text.trim().slice(-96));
      });
    }
    async function finish(frames) {
      if (ended || signal.aborted) return null;
      ended = true;
      partial?.abort();
      if (!candidate || candidate.revision !== revision) candidate = read(frames, false);
      const result = await candidate.result;
      signal.removeEventListener("abort", abort);
      return signal.aborted ? null : result;
    }
    return {push, finish};
  }
  window.TP.createAvalTurn = createAvalTurn;
  window.TP.VoiceGate = VoiceGate;
})();
