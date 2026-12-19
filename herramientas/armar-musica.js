// Arma UN archivo con todas las canciones completas de una carpeta, para cargarlas en cada teléfono de una sola vez
// (Preparar evento → Música → "Traer mis canciones"), en lugar de bajarlas y agregarlas una por una.
//   node herramientas\armar-musica.js "G:\MiFotocabina\Musica 360" ["Canciones JUALBE"] [segundos que usa el video, 40]
// Lee los MP3/M4A/WAV que están sueltos en la carpeta (no entra en las subcarpetas) y deja al lado
// "<nombre>.musica360". Las canciones van enteras y tal cual están; la PC ya deja calculados sus puntos fuertes
// (js/highlights.js, lo mismo que usa la app) y la forma de onda, así el teléfono no tiene que analizarlas.
// No toca la configuración de ningún evento: solo agrega canciones. Si el teléfono ya tiene alguna, la saltea, así
// que cuando haya canciones nuevas se vuelve a armar el archivo y se importa de nuevo.
// Las canciones NO van en la app publicada (es pública y la música tiene dueño): el archivo se pasa a cada teléfono
// por WhatsApp, Drive, AirDrop o cable.
// Necesita ffmpeg en el PATH.
//
// Formato del archivo: "B360MUS1" (8 bytes) + largo del índice (uint32, little endian) + índice en JSON (UTF-8) +
// las canciones una atrás de la otra. Índice: { format: 'booth360-musica', version, name, tracks: [{ name, mime,
// size, duration, points: [segundos], peaks: [0..1] }] }. Va en binario y no en base64 dentro de un JSON para que el
// teléfono no tenga que cargar todo junto en memoria.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const [dir, nameArg, needArg] = process.argv.slice(2);
if (!dir) { console.log('uso: node herramientas/armar-musica.js "carpeta con las canciones" ["nombre del archivo"] [segundos que usa el video]'); process.exit(1); }
const NAME = nameArg || 'Canciones JUALBE';
const NEED = Math.max(15, Number(needArg) || 40);
const SR = 11025;
const MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac' };

// Nombre prolijo a partir del archivo: sin "(Official Video)", "[Official Music Video]", "(Letra)"...
const clean = (f) => path.parse(f).name
  .replace(/[([][^)\]]*(official|oficial|video|letra|lyrics|audio)[^)\]]*[)\]]/gi, '')
  .replace(/\s{2,}/g, ' ').trim();
const clock = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');

(async () => {
  const { findHighlights } = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'highlights.js')).href);
  const files = fs.readdirSync(dir).filter((x) => /\.(mp3|m4a|mp4|aac|wav|ogg|flac)$/i.test(x) && fs.statSync(path.join(dir, x)).isFile()).sort((a, b) => a.localeCompare(b, 'es'));
  if (!files.length) { console.log('No hay canciones en ' + dir); process.exit(1); }
  const tracks = [], bodies = [];
  for (const f of files) {
    const src = path.join(dir, f);
    const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', src, '-ac', '1', '-ar', SR, '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
    const samples = new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + Math.floor(pcm.length / 4) * 4));
    const duration = samples.length / SR;
    const points = duration >= NEED + 10 ? findHighlights(samples, SR, { need: NEED, max: 4 }) : [0];
    const N = 240, step = Math.max(1, Math.floor(samples.length / N)), peaks = [];
    for (let i = 0; i < N; i++) { let m = 0; for (let j = i * step, e = Math.min(samples.length, j + step); j < e; j += 2) { const v = Math.abs(samples[j]); if (v > m) m = v; } peaks.push(+Math.min(1, m).toFixed(3)); }
    const body = fs.readFileSync(src);
    const name = clean(f);
    tracks.push({ name, mime: MIME[path.extname(f).slice(1).toLowerCase()] || 'audio/mpeg', size: body.length, duration: +duration.toFixed(2), points: points.map((x) => +x.toFixed(2)), peaks });
    bodies.push(body);
    console.log(name + '  (' + clock(duration) + ', ' + (body.length / 1048576).toFixed(1) + ' MB)  puntos: ' + points.map(clock).join('  '));
  }
  const index = Buffer.from(JSON.stringify({ format: 'booth360-musica', version: 1, name: NAME, need: NEED, tracks }), 'utf8');
  const head = Buffer.alloc(12);
  head.write('B360MUS1', 0, 'latin1');
  head.writeUInt32LE(index.length, 8);
  const dest = path.join(dir, NAME.replace(/[\/:*?"<>|]/g, '') + '.musica360');
  fs.writeFileSync(dest, Buffer.concat([head, index, ...bodies]));
  console.log(`\n${dest} (${(fs.statSync(dest).size / 1048576).toFixed(1)} MB, ${tracks.length} canciones completas)`);
})();
