// Efeitos sonoros do video (sem voz e sem musica), sintetizados aqui e
// juntados ao MP4 pelo ffmpeg. Os tempos seguem o roteiro de stage.js.
//
//   node video/sfx.mjs --in ../lol-web/public/app-demo.mp4 --out ../lol-web/public/app-demo.mp4
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), [])
);

const RATE = 48_000;
const DURATION = 46;
const L = new Float32Array(RATE * DURATION);
const R = new Float32Array(RATE * DURATION);
const verbSend = new Float32Array(RATE * DURATION);

// Ruido sempre igual entre gravacoes.
let seed = 7;
const noise = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 31 - 1;
};

function add(t0, len, fn, { gain = 1, pan = 0, verb = 0 } = {}) {
  const start = Math.round(t0 * RATE);
  const n = Math.round(len * RATE);
  const gl = gain * Math.min(1, 1 - pan);
  const gr = gain * Math.min(1, 1 + pan);
  for (let i = 0; i < n && start + i < L.length; i++) {
    const v = fn(i / RATE);
    L[start + i] += v * gl;
    R[start + i] += v * gr;
    verbSend[start + i] += v * gain * verb;
  }
}

const env = (x, attack, decay) => (x < attack ? x / attack : Math.exp(-(x - attack) * decay));
const TAU = Math.PI * 2;

// Toque na tela: um "tic" curto e macio.
function tap(t, gain = 0.95) {
  add(t, 0.06, (x) => Math.sin(TAU * 2100 * x) * Math.exp(-x * 260) * 0.6 + noise() * Math.exp(-x * 900) * 0.35 + Math.sin(TAU * 520 * x) * Math.exp(-x * 140) * 0.5, {
    gain,
    pan: 0.3,
    verb: 0.1,
  });
}

// Tecla do teclado do celular.
function key(t) {
  add(t, 0.04, (x) => noise() * Math.exp(-x * 700) * 0.5 + Math.sin(TAU * 1500 * x) * Math.exp(-x * 400) * 0.4, { gain: 0.5, pan: 0.3 });
}

// Nota com um harmonico, ataque curto e cauda.
function tone(t, f, { len = 0.5, gain = 0.3, attack = 0.008, decay = 9, pan = 0.2, verb = 0.35 } = {}) {
  add(t, len, (x) => (Math.sin(TAU * f * x) + 0.22 * Math.sin(TAU * 2 * f * x) + 0.06 * Math.sin(TAU * 3 * f * x)) * env(x, attack, decay), {
    gain,
    pan,
    verb,
  });
}

// Passagem suave (ruido filtrado que sobe e desce) para telas que entram.
function whoosh(t, len = 0.7, gain = 0.12, pan = 0) {
  let lp = 0;
  add(
    t,
    len,
    (x) => {
      const k = x / len;
      const cutoff = 0.02 + 0.18 * Math.sin(Math.PI * k);
      lp += (noise() - lp) * cutoff;
      return lp * Math.pow(Math.sin(Math.PI * k), 2) * 3;
    },
    { gain, pan, verb: 0.2 }
  );
}

// --------------------------------------------------------------- Roteiro

// Abertura: duas notas leves com o logo.
tone(0.35, 659.25, { gain: 0.16, decay: 4, len: 1.4, pan: 0 });
tone(0.55, 987.77, { gain: 0.13, decay: 4, len: 1.4, pan: 0 });

whoosh(4.05, 0.8, 0.1, 0.15); // janela do PC entra
whoosh(10.95, 0.8, 0.1, 0.35); // celular entra

// QR lido: blip de "achei".
tone(13.0, 1318.5, { gain: 0.14, decay: 14, len: 0.35, pan: 0.35 });
tone(13.08, 1760, { gain: 0.11, decay: 14, len: 0.35, pan: 0.35 });
tap(13.8);

// Partida encontrada: o mesmo bipe do app (880, 1175, 1568 Hz).
[880, 1175, 1568].forEach((f, i) => tone(18.0 + i * 0.18, f, { gain: 0.26, attack: 0.02, decay: 22, len: 0.3, pan: 0.3 }));

// Aceitar: toque e um acorde subindo quando o check aparece.
tap(21.5, 1.1);
[523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(21.72 + i * 0.055, f, { gain: 0.17, decay: 3.5, len: 1.6, pan: 0.3 }));

whoosh(24.25, 0.7, 0.09, 0.3); // abre a selecao

// Banir o Zed.
tap(25.0, 0.75);
[25.35, 25.52, 25.69].forEach(key);
tap(26.6);
tap(27.6, 1.1);
add(27.8, 0.5, (x) => Math.sin(TAU * (180 - 90 * x) * x) * env(x, 0.004, 9) * 0.9 + noise() * Math.exp(-x * 60) * 0.12, {
  gain: 0.32,
  pan: 0.3,
  verb: 0.25,
});
tone(27.8, 392, { gain: 0.1, decay: 8, len: 0.5, pan: 0.3 });

// Sua vez de escolher.
tone(29.0, 987.77, { gain: 0.1, decay: 12, len: 0.4, pan: 0.3 });

// Escolher e confirmar a Ahri.
tap(30.3);
tap(31.3, 1.1);
[587.33, 880, 1174.66].forEach((f, i) => tone(31.5 + i * 0.07, f, { gain: 0.16, decay: 4, len: 1.4, pan: 0.3 }));

// Runas e feiticos.
tap(34.8);
tap(35.8, 1);
tone(36.0, 1046.5, { gain: 0.13, decay: 10, len: 0.5, pan: 0.3 });
tone(36.07, 1568, { gain: 0.1, decay: 10, len: 0.5, pan: 0.3 });
tap(38.7, 1);
tone(38.9, 1174.66, { gain: 0.12, decay: 11, len: 0.45, pan: 0.3 });

// Final: as duas notas da abertura, mais baixas.
tone(40.6, 659.25, { gain: 0.12, decay: 3, len: 1.8, pan: 0 });
tone(40.8, 987.77, { gain: 0.1, decay: 3, len: 1.8, pan: 0 });

// ---------------------------------------------- Eco curto e exportacao

const taps = [
  [0.031, 0.32],
  [0.047, 0.28],
  [0.061, 0.24],
  [0.083, 0.2],
];
taps.forEach(([d, g], k) => {
  const off = Math.round(d * RATE);
  const buf = new Float32Array(verbSend.length);
  for (let i = off; i < verbSend.length; i++) buf[i] = verbSend[i - off] * g + buf[i - off] * 0.55;
  for (let i = 0; i < buf.length; i++) {
    L[i] += buf[i] * (k % 2 ? 1 : 0.7);
    R[i] += buf[i] * (k % 2 ? 0.7 : 1);
  }
});

let peak = 0;
for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
const norm = peak > 0 ? 0.7 / peak : 1; // pico em -3 dB

const pcm = Buffer.alloc(L.length * 4);
for (let i = 0; i < L.length; i++) {
  pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i] * norm)) * 32767), i * 4);
  pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i] * norm)) * 32767), i * 4 + 2);
}
const header = Buffer.alloc(44);
header.write("RIFF", 0);
header.writeUInt32LE(36 + pcm.length, 4);
header.write("WAVEfmt ", 8);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20);
header.writeUInt16LE(2, 22);
header.writeUInt32LE(RATE, 24);
header.writeUInt32LE(RATE * 4, 28);
header.writeUInt16LE(4, 32);
header.writeUInt16LE(16, 34);
header.write("data", 36);
header.writeUInt32LE(pcm.length, 40);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "noobgg-sfx-"));
const wav = path.join(tmp, "sfx.wav");
fs.writeFileSync(wav, Buffer.concat([header, pcm]));
if (args.wav) fs.copyFileSync(wav, path.resolve(args.wav));

if (args.in) {
  const out = path.resolve(args.out ?? args.in);
  const mixed = path.join(tmp, "out.mp4");
  const r = spawnSync(
    "ffmpeg",
    ["-y", "-loglevel", "error", "-i", path.resolve(args.in), "-i", wav, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", mixed],
    { stdio: "inherit" }
  );
  if (r.status !== 0) process.exit(r.status ?? 1);
  fs.copyFileSync(mixed, out);
  console.log(out);
}
fs.rmSync(tmp, { recursive: true, force: true });
