// Arma un evento para importar en Booth 360 (Inicio → "Importar un evento armado"): un archivo .evento360 con la
// configuración del evento y sus canciones ya cortadas desde la parte más fuerte.
//   node herramientas\armar-evento.js "Matiné" "G:\MiFotocabina\Musica 360" [segundos de cada canción, 35]
// Lee los MP3/M4A/WAV de la carpeta, busca el tramo con más energía de cada uno (lejos del final, para que la canción
// no se termine en medio del video), lo corta, empareja el volumen (-14 LUFS) y deja "<carpeta>\<nombre>.evento360".
// Las canciones NO van en la app publicada: el archivo se pasa al teléfono (WhatsApp, Drive, cable) y se importa ahí.
// Los mismos cortes quedan sueltos en "<carpeta>Cortos" (MP3), para usarlos en otro programa.
// Si el video sale más largo que la canción, la app la repite; si sale más corto, la corta donde termina el video.
// Necesita ffmpeg en el PATH.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const [name, dir, secsArg] = process.argv.slice(2);
if (!name || !dir) { console.log('uso: node herramientas/armar-evento.js "Nombre del evento" "carpeta con las canciones" [segundos]'); process.exit(1); }
const SECS = Math.max(15, Number(secsArg) || 35);
const SR = 11025, HOP = 0.1;

// Nombre prolijo a partir del archivo: sin "(Official Video)", "[Official Music Video]", "(Letra)"...
const clean = (f) => path.parse(f).name
  .replace(/[([][^)\]]*(official|oficial|video|letra|lyrics|audio)[^)\]]*[)\]]/gi, '')
  .replace(/\s{2,}/g, ' ').trim();

// Dónde empieza la parte más fuerte: la ventana de 30 s con más energía (los graves pesan más), y dentro de los 4 s
// anteriores, el golpe de graves más marcado, para arrancar justo sobre el bombo.
function hookStart(file) {
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', SR, '-f', 's16le', '-'], { maxBuffer: 1 << 30 });
  const hop = Math.round(SR * HOP), frames = Math.floor(pcm.length / 2 / hop);
  const e = new Float64Array(frames), lo = new Float64Array(frames);
  let lp = 0;
  for (let i = 0; i < frames; i++) {
    let s = 0, sl = 0;
    for (let j = 0; j < hop; j++) { const v = pcm.readInt16LE((i * hop + j) * 2) / 32768; lp += 0.06 * (v - lp); s += v * v; sl += lp * lp; }
    e[i] = Math.sqrt(s / hop); lo[i] = Math.sqrt(sl / hop);
  }
  const dur = frames * HOP;
  const w = Math.round(30 / HOP);
  const last = Math.max(0, Math.round((dur - SECS - 5) / HOP)); // que queden SECS segundos de canción por delante
  let best = -1, bi = 0, sum = 0;
  for (let i = 0; i < frames; i++) {
    sum += e[i] + 1.5 * lo[i];
    if (i >= w) sum -= e[i - w] + 1.5 * lo[i - w];
    const st = i - w + 1;
    if (st >= 50 && st <= last && sum > best) { best = sum; bi = st; }
  }
  let bj = bi, bd = -1;
  for (let i = Math.max(2, bi - 40); i <= Math.min(last, bi + 10); i++) {
    const d = lo[i] + lo[i + 1] - lo[i - 1] - lo[i - 2];
    if (d > bd) { bd = d; bj = i; }
  }
  return { start: Math.max(0, bj * HOP - 0.05), dur };
}

const tmp = path.join(dir, 'Cortos');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });
const tracks = [];
for (const f of fs.readdirSync(dir).filter((x) => /\.(mp3|m4a|aac|wav|ogg|flac)$/i.test(x))) {
  const src = path.join(dir, f);
  const { start, dur } = hookStart(src);
  const len = Math.min(SECS, dur - start);
  const out = path.join(tmp, `${clean(f).replace(/[\/:*?"<>|]/g, '')} (${Math.round(len)} s).mp3`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', start.toFixed(2), '-t', len.toFixed(2), '-i', src,
    '-af', `loudnorm=I=-14:TP=-2:LRA=11,afade=t=in:d=0.15,afade=t=out:st=${(len - 2).toFixed(2)}:d=2`,
    '-ar', '48000', '-b:a', '160k', '-map_metadata', '-1', out]);
  tracks.push({ name: clean(f), start: 0, duration: +len.toFixed(2), mime: 'audio/mpeg', data: fs.readFileSync(out).toString('base64') });
  console.log(`${clean(f)}: desde ${Math.floor(start / 60)}:${String(Math.floor(start % 60)).padStart(2, '0')}, ${len.toFixed(0)} s`);
}
if (!tracks.length) { console.log('No hay canciones en ' + dir); process.exit(1); }

const pkg = {
  format: 'booth360-evento', version: 1, name,
  // Sin marco ni texto: solo el video con sus velocidades, efectos y la música del evento.
  settings: { eventName: name, overlay: { mode: 'none', textOn: false, imageOn: false, imageId: null, stickers: [] }, music: { mode: 'random', fadeIn: true, fadeOut: true, beatSync: true } },
  onlyTheseTracks: true,
  tracks,
};
const dest = path.join(dir, `${name}.evento360`);
fs.writeFileSync(dest, JSON.stringify(pkg));
console.log(`\n${dest} (${(fs.statSync(dest).size / 1048576).toFixed(1)} MB, ${tracks.length} canciones)`);
