// Arma UN archivo con todas las canciones completas de una carpeta, para cargarlas en un teléfono de una sola vez
// sin internet (Preparar evento → Música → "Traer todas mis canciones"), en lugar de agregarlas una por una.
//   node herramientas\armar-musica.js "G:\MiFotocabina\Musica 360" ["Canciones JUALBE"] [segundos que usa el video, 40]
// Lee los MP3/M4A/WAV que están sueltos en la carpeta (no entra en las subcarpetas) y deja al lado
// "<nombre>.musica360". Las canciones van enteras y tal cual están; la PC ya deja calculados sus puntos fuertes y la
// forma de onda, así el teléfono no tiene que analizarlas.
// No toca la configuración de ningún evento: solo agrega canciones. Si el teléfono ya tiene alguna, la saltea.
// Este archivo NO se publica (lleva las canciones tal cual): se pasa por WhatsApp, Drive, AirDrop o cable. Para que
// cada teléfono las baje solo, están las canciones cifradas: herramientas\cifrar-musica.js.
// Necesita ffmpeg en el PATH.
//
// Formato del archivo: "B360MUS1" (8 bytes) + largo del índice (uint32, little endian) + índice en JSON (UTF-8) +
// las canciones una atrás de la otra. Índice: { format: 'booth360-musica', version, name, tracks: [{ name, mime,
// size, duration, points: [segundos], peaks: [0..1] }] }. Va en binario y no en base64 dentro de un JSON para que el
// teléfono no tenga que cargar todo junto en memoria.
const fs = require('fs');
const path = require('path');
const { listar, analizar, clock } = require('./canciones.js');

const [dir, nameArg, needArg] = process.argv.slice(2);
if (!dir) { console.log('uso: node herramientas/armar-musica.js "carpeta con las canciones" ["nombre del archivo"] [segundos que usa el video]'); process.exit(1); }
const NAME = nameArg || 'Canciones JUALBE';
const NEED = Math.max(15, Number(needArg) || 40);

(async () => {
  const files = listar(dir);
  if (!files.length) { console.log('No hay canciones en ' + dir); process.exit(1); }
  const tracks = [], bodies = [];
  for (const f of files) {
    const t = await analizar(path.join(dir, f), NEED);
    tracks.push(t);
    bodies.push(fs.readFileSync(path.join(dir, f)));
    console.log(t.name + '  (' + clock(t.duration) + ', ' + (t.size / 1048576).toFixed(1) + ' MB)  puntos: ' + t.points.map(clock).join('  '));
  }
  const index = Buffer.from(JSON.stringify({ format: 'booth360-musica', version: 1, name: NAME, need: NEED, tracks }), 'utf8');
  const head = Buffer.alloc(12);
  head.write('B360MUS1', 0, 'latin1');
  head.writeUInt32LE(index.length, 8);
  const dest = path.join(dir, NAME.replace(/[\/:*?"<>|]/g, '') + '.musica360');
  fs.writeFileSync(dest, Buffer.concat([head, index, ...bodies]));
  console.log(`\n${dest} (${(fs.statSync(dest).size / 1048576).toFixed(1)} MB, ${tracks.length} canciones completas)`);
})();
