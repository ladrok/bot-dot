// The microphone for a voice conversation (public/voice.js, ADR 328): runs in the browser's audio thread, takes the
// microphone's samples at whatever rate the device has, and hands the page 16 kHz mono 16-bit PCM in pieces of 100 ms,
// the form ElevenLabs' realtime speech to text takes (audio_format=pcm_16000). Each output sample is the mean of the
// input samples it covers, which is also the low-pass a downsample needs.
const RATE = 16000;
const PIECE = 1600; // samples: 100 ms

class VoicePcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / RATE; // input samples per output sample
    this.sum = 0;
    this.count = 0;
    this.at = 0; // the input position (in samples) of the end of the output sample being made
    this.pos = 0;
    this.out = new Int16Array(PIECE);
    this.n = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) {
      this.sum += channel[i];
      this.count++;
      this.pos++;
      if (this.pos >= this.at + this.step) {
        this.at += this.step;
        const v = Math.max(-1, Math.min(1, this.sum / this.count));
        this.out[this.n++] = v < 0 ? v * 32768 : v * 32767;
        this.sum = 0;
        this.count = 0;
        if (this.n === PIECE) {
          this.port.postMessage(this.out.buffer, [this.out.buffer]);
          this.out = new Int16Array(PIECE);
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('voice-pcm', VoicePcm);
