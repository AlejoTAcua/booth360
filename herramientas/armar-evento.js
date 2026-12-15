// Arma un evento para importar en Booth 360 (Preparar evento → Evento → "Traer un evento armado"): un archivo .evento360 con la
// configuración del evento y sus canciones ya cortadas desde sus puntos fuertes.
//   node herramientas\armar-evento.js "Matiné" "G:\MiFotocabina\Musica 360" [segundos de cada corte, 50] [puntos por canción, 4]
// Lee los MP3/M4A/WAV de la carpeta (canciones completas) y a cada una le busca hasta 4 puntos fuertes (la parte con
// más energía, donde entra el estribillo o el ritmo, el arranque si ya es fuerte: js/highlights.js, lo mismo que usa
// la app). De cada punto corta un tramo, empareja el volumen (-14 LUFS) y deja "<carpeta>\<nombre>.evento360".
// En el teléfono cada corte es una opción: la app elige una distinta para cada video, sin repetir la misma canción
// dos veces seguidas. Con 5 canciones y 4 puntos son 20 opciones.
// Las canciones NO van en la app publicada: el archivo se pasa al teléfono (WhatsApp, Drive, cable) y se importa ahí.
// Los mismos cortes quedan sueltos en "<carpeta>\Cortos" (MP3), para usarlos en otro programa.
// Si el video sale más largo que el corte, la app lo repite; si sale más corto, lo corta donde termina el video.
// Necesita ffmpeg en el PATH.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { pathToFileURL } = require('url');
const [name, dir, secsArg, ptsArg] = process.argv.slice(2);
if (!name || !dir) { console.log('uso: node herramientas/armar-evento.js "Nombre del evento" "carpeta con las canciones" [segundos] [puntos por canción]'); process.exit(1); }
const SECS = Math.max(15, Number(secsArg) || 50);
const POINTS = Math.max(1, Math.min(6, Number(ptsArg) || 4));
const SR = 11025;

// Nombre prolijo a partir del archivo: sin "(Official Video)", "[Official Music Video]", "(Letra)"...
const clean = (f) => path.parse(f).name
  .replace(/[([][^)\]]*(official|oficial|video|letra|lyrics|audio)[^)\]]*[)\]]/gi, '')
  .replace(/\s{2,}/g, ' ').trim();

const clock = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');

(async () => {
const { findHighlights } = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'highlights.js')).href);
// Los puntos fuertes de la canción (segundos) y cuánto dura.
function highlights(file) {
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', SR, '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const samples = new Float32Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 4));
  return { points: findHighlights(samples, SR, { need: SECS, max: POINTS }), dur: samples.length / SR };
}

const tmp = path.join(dir, 'Cortos');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });
const tracks = [];
for (const f of fs.readdirSync(dir).filter((x) => /\.(mp3|m4a|aac|wav|ogg|flac)$/i.test(x))) {
  const src = path.join(dir, f);
  const { points, dur } = highlights(src);
  const song = clean(f);
  points.forEach((start, k) => {
    const len = Math.min(SECS, dur - start);
    const title = points.length > 1 ? song + ' (' + (k + 1) + ')' : song;
    const out = path.join(tmp, title.replace(/[\/:*?"<>|]/g, '') + '.mp3');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', start.toFixed(2), '-t', len.toFixed(2), '-i', src,
      '-af', 'loudnorm=I=-14:TP=-2:LRA=11,afade=t=in:d=0.15,afade=t=out:st=' + (len - 2).toFixed(2) + ':d=2',
      '-ar', '48000', '-b:a', '128k', '-map_metadata', '-1', out]);
    tracks.push({ name: title, group: song, start: 0, duration: +len.toFixed(2), mime: 'audio/mpeg', data: fs.readFileSync(out).toString('base64') });
  });
  console.log(song + ': ' + points.map(clock).join('  ') + '  (' + points.length + (points.length === 1 ? ' punto' : ' puntos') + ', ' + SECS + ' s cada uno)');
}
if (!tracks.length) { console.log('No hay canciones en ' + dir); process.exit(1); }

const pkg = {
  format: 'booth360-evento', version: 1, name,
  // Sin marco ni texto: solo el video con sus velocidades, efectos y la música del evento.
  settings: { eventName: name, overlay: { mode: 'none', textOn: false, imageOn: false, imageId: null, stickers: [] }, music: { mode: 'sequence', fadeIn: true, fadeOut: true, beatSync: true } },
  onlyTheseTracks: true,
  tracks,
};
const dest = path.join(dir, `${name}.evento360`);
fs.writeFileSync(dest, JSON.stringify(pkg));
console.log(`\n${dest} (${(fs.statSync(dest).size / 1048576).toFixed(1)} MB, ${new Set(tracks.map((t) => t.group)).size} canciones, ${tracks.length} opciones)`);
})();
