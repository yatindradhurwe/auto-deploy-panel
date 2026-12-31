// Original soft background track, synthesized here (no samples, no licensed audio). Usage: node music.js <seconds> <out.wav>
const fs = require('fs')
const SR = 44100, LEN = Number(process.argv[2]), N = Math.floor(LEN * SR)
const L = new Float32Array(N), R = new Float32Array(N)
const BPM = 88, beat = 60 / BPM, bar = beat * 4
const hz = (m) => 440 * 2 ** ((m - 69) / 12)
const TAU = Math.PI * 2
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1

function note(t, dur, m, gain, pan, kind) {
  const s0 = Math.floor(t * SR), len = Math.floor((dur + (kind === 'pad' ? 1.4 : 1.2)) * SR), f = hz(m)
  for (let i = 0; i < len && s0 + i < N; i++) {
    const x = i / SR; let v, e
    if (kind === 'pad') {
      e = Math.min(1, x / 0.7) * (x > dur ? Math.max(0, 1 - (x - dur) / 1.4) : 1)
      v = Math.sin(TAU * f * 1.002 * x) + Math.sin(TAU * f * 0.998 * x) + 0.22 * Math.sin(TAU * 2 * f * x) + 0.08 * Math.sin(TAU * 3 * f * x)
    } else if (kind === 'bass') {
      e = Math.min(1, x / 0.02) * Math.exp(-x * 1.5); v = Math.sin(TAU * f * x) + 0.25 * Math.sin(TAU * 2 * f * x)
    } else {
      e = Math.min(1, x / 0.004) * Math.exp(-x * 4.2)
      v = Math.sin(TAU * f * x) + 0.35 * Math.exp(-x * 9) * Math.sin(TAU * 2 * f * x) + 0.12 * Math.exp(-x * 16) * Math.sin(TAU * 4 * f * x)
    }
    L[s0 + i] += v * e * gain * (1 - pan); R[s0 + i] += v * e * gain * (1 + pan)
  }
}
function kick(t) { const s = Math.floor(t * SR); for (let i = 0; i < 0.28 * SR && s + i < N; i++) { const x = i / SR, v = Math.sin(TAU * (46 * x + 2.6 * (1 - Math.exp(-x * 30)))) * Math.exp(-x * 13) * 0.3; L[s + i] += v; R[s + i] += v } }
function shaker(t, g) { const s = Math.floor(t * SR); let p = 0; for (let i = 0; i < 0.07 * SR && s + i < N; i++) { const w = rnd(), v = (w - p) * Math.exp(-(i / SR) * 60) * g; p = w; L[s + i] += v * 0.8; R[s + i] += v } }

// Dmaj9 – Bm7 – Gmaj9 – A6sus
const chords = [[50, 57, 61, 64, 66], [47, 57, 62, 64, 66], [43, 55, 59, 62, 66], [45, 57, 59, 62, 64]]
const arp = [[74, 78, 81, 78, 76, 81, 78, 73], [74, 78, 81, 78, 76, 74, 71, 74], [74, 79, 83, 79, 78, 74, 71, 74], [76, 81, 83, 81, 76, 74, 71, 69]]
for (let b = 0; b * bar < LEN; b++) {
  const t = b * bar, c = chords[b % 4]
  c.slice(1).forEach((m, i) => note(t, bar * 0.96, m, 0.034, (i - 1.5) * 0.25, 'pad'))
  note(t, beat * 2, c[0] - 12 < 33 ? c[0] : c[0] - 12, 0.15, 0, 'bass'); note(t + beat * 2.5, beat, c[0], 0.08, 0, 'bass')
  arp[b % 4].forEach((m, i) => note(t + i * beat / 2, 0.2, m, (i % 2 ? 0.045 : 0.065) * (b < 1 ? 0.7 : 1), i % 2 ? 0.45 : -0.45, 'pluck'))
  if (b >= 1) for (let q = 0; q < 4; q++) { if (q % 2 === 0) kick(t + q * beat); shaker(t + (q + 0.5) * beat, 0.035); shaker(t + q * beat, 0.015) }
}
// Soft ping-pong echo, then normalize with fades
const d = Math.floor(beat * 0.75 * SR)
for (let i = d; i < N; i++) { const l = L[i - d]; L[i] += R[i - d] * 0.24; R[i] += l * 0.24 }
let peak = 0; for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]))
const buf = Buffer.alloc(44 + N * 4)
buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22)
buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(N * 4, 40)
for (let i = 0; i < N; i++) {
  const x = i / SR, g = (0.8 / peak) * Math.min(1, x / 0.4) * Math.min(1, (LEN - x) / 2.2) * 32767
  buf.writeInt16LE(Math.round(L[i] * g), 44 + i * 4); buf.writeInt16LE(Math.round(R[i] * g), 46 + i * 4)
}
fs.writeFileSync(process.argv[3], buf)
