// Lo que comparten armar-musica.js y cifrar-musica.js: leer las canciones completas de una carpeta y dejarles
// calculados los puntos fuertes (js/highlights.js, lo mismo que usa la app) y la forma de onda. Necesita ffmpeg.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const SR = 11025;
const MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac' };
// Nombre prolijo a partir del archivo: sin "(Official Video)", "[Official Music Video]", "(Letra)"...
const clean = (f) => path.parse(f).name
  .replace(/[([][^)\]]*(official|oficial|video|letra|lyrics|audio)[^)\]]*[)\]]/gi, '')
  .replace(/\s{2,}/g, ' ').trim();
const clock = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');

// Los archivos de audio sueltos de la carpeta (no entra en las subcarpetas), en orden.
function listar(dir) {
  return fs.readdirSync(dir).filter((x) => /\.(mp3|m4a|mp4|aac|wav|ogg|flac)$/i.test(x) && fs.statSync(path.join(dir, x)).isFile()).sort((a, b) => a.localeCompare(b, 'es'));
}
let buscar = null;
// { name, mime, size, duration, points: [segundos], peaks: [0..1] } de una canción (sin su contenido).
async function analizar(file, need) {
  if (!buscar) buscar = (await import(pathToFileURL(path.join(__dirname, '..', 'js', 'highlights.js')).href)).findHighlights;
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', SR, '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const samples = new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + Math.floor(pcm.length / 4) * 4));
  const duration = samples.length / SR;
  const points = duration >= need + 10 ? buscar(samples, SR, { need, max: 4 }) : [0];
  const N = 240, step = Math.max(1, Math.floor(samples.length / N)), peaks = [];
  for (let i = 0; i < N; i++) { let m = 0; for (let j = i * step, e = Math.min(samples.length, j + step); j < e; j += 2) { const v = Math.abs(samples[j]); if (v > m) m = v; } peaks.push(+Math.min(1, m).toFixed(3)); }
  return { name: clean(path.basename(file)), mime: MIME[path.extname(file).slice(1).toLowerCase()] || 'audio/mpeg', size: fs.statSync(file).size, duration: +duration.toFixed(2), points: points.map((x) => +x.toFixed(2)), peaks };
}
module.exports = { listar, analizar, clock };
