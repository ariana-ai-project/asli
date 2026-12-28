// Microphone and speaker reference share one audio clock. Transfer 32 ms at
// 16 kHz per message without doing network work or speech detection here.
class ArianaMic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.offset = 0;
    this.allocate();
  }
  allocate() {
    this.samples = new Float32Array(512);
    this.reference = new Float32Array(512);
  }
  process(inputs, outputs) {
    const samples = inputs[0]?.[0], output = inputs[1]?.[0];
    // Continue emitting silence between disconnected or muted sources.
    const length = outputs[0][0].length;
    for (let i = 0; i < length; i++) {
      this.samples[this.offset] = samples?.[i] || 0;
      this.reference[this.offset++] = output?.[i] || 0;
      if (this.offset === this.samples.length) {
        const { samples, reference } = this;
        this.port.postMessage({ samples, reference }, [samples.buffer, reference.buffer]);
        this.allocate();
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("ariana-mic", ArianaMic);
