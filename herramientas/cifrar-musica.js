// Deja las canciones completas CIFRADAS en una carpeta que se puede publicar, para que cada teléfono las baje solo
// desde la app (Preparar evento → Música → "Bajar mis canciones") sin tener que pasarle archivos.
//   node herramientas\cifrar-musica.js "G:\MiFotocabina\Musica 360" "carpeta de salida" [segundos que usa el video, 40]
// Lo que queda en la carpeta de salida no le sirve a nadie sin la clave: cada canción es un archivo con un nombre al
// azar y contenido cifrado (AES-256-GCM), y la lista (nombres, puntos fuertes, forma de onda) también va cifrada en
// "indice.bin". No aparece ningún nombre de canción.
// LA CLAVE NO VA EN LA APP NI EN LO PUBLICADO: si fuera adentro de la app, que es pública, cualquiera podría abrir las
// canciones. Está en "<carpeta de canciones>\clave de musica.txt" (se crea sola la primera vez) y se escribe una
// sola vez en cada teléfono. Quien tenga la clave puede bajar las canciones: no compartirla fuera del equipo.
// Al volver a correrlo, las canciones que no cambiaron no se tocan (el teléfono tampoco las vuelve a bajar): solo se
// cifran las nuevas, se quitan las que ya no están en la carpeta y se rehace el índice. Lo que se publicó queda
// anotado en "<carpeta de canciones>\publicadas.json" (no se publica). Si se cambia la clave, se cifra todo de nuevo.
// Necesita ffmpeg en el PATH.
//
// indice.bin: "B360CIF1" (8) + sal (16) + vueltas de PBKDF2 (uint32 LE) + iv (12) + JSON cifrado.
// cada canción: iv (12) + contenido cifrado (con la etiqueta de GCM al final, como lo espera WebCrypto).
// clave = PBKDF2-SHA256(clave escrita en minúsculas y solo letras y números, sal, vueltas) → 256 bits.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { listar, analizar, clock } = require('./canciones.js');

const [dir, out, needArg] = process.argv.slice(2);
if (!dir || !out) { console.log('uso: node herramientas/cifrar-musica.js "carpeta con las canciones" "carpeta de salida" [segundos que usa el video]'); process.exit(1); }
const NEED = Math.max(15, Number(needArg) || 40);
const ITER = 600000;
const KEYFILE = path.join(dir, 'clave de musica.txt');
const MANIFEST = path.join(dir, 'publicadas.json');
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

function clave() {
  if (fs.existsSync(KEYFILE)) {
    const linea = fs.readFileSync(KEYFILE, 'utf8').split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
    if (norm(linea).length < 12) { console.log('La clave de "' + KEYFILE + '" es muy corta (mínimo 12 letras o números). Borrá el archivo para que se cree una nueva.'); process.exit(1); }
    return norm(linea);
  }
  // 20 letras y números al azar (sin los que se confunden: 0 o 1 l i), en grupos de 5
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  let k = '';
  while (k.length < 20) { const b = crypto.randomBytes(1)[0]; if (b < abc.length * 8) k += abc[b % abc.length]; }
  const linda = k.match(/.{5}/g).join('-');
  fs.writeFileSync(KEYFILE, '# Clave de las canciones de Booth 360. Se escribe una sola vez en cada teléfono\r\n# (Preparar evento → Música → Bajar mis canciones). No importan los guiones ni las mayúsculas.\r\n# No la compartas fuera del equipo y no la subas a ningún lado: quien la tenga puede bajar las canciones.\r\n' + linda + '\r\n');
  console.log('Se creó la clave en "' + KEYFILE + '"');
  return k;
}
const cifrar = (key, data) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv); return Buffer.concat([iv, c.update(data), c.final(), c.getAuthTag()]); };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

(async () => {
  const files = listar(dir);
  if (!files.length) { console.log('No hay canciones en ' + dir); process.exit(1); }
  const pass = clave();
  let man = null;
  try { man = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); } catch (e) { /* primera vez */ }
  let salt = man && man.salt ? Buffer.from(man.salt, 'base64') : crypto.randomBytes(16);
  let key = crypto.pbkdf2Sync(pass, salt, ITER, 32, 'sha256');
  const marca = (k) => sha(Buffer.concat([Buffer.from('booth360'), k])).slice(0, 16); // para notar si cambió la clave
  if (!man || man.iter !== ITER || man.check !== marca(key)) {
    if (man) console.log('Cambió la clave: se cifra todo de nuevo.');
    salt = crypto.randomBytes(16); key = crypto.pbkdf2Sync(pass, salt, ITER, 32, 'sha256');
    man = { salt: salt.toString('base64'), iter: ITER, check: marca(key), songs: {} };
  }
  fs.mkdirSync(out, { recursive: true });
  const songs = {}, tracks = [];
  let nuevas = 0;
  for (const f of files) {
    const src = path.join(dir, f);
    const body = fs.readFileSync(src);
    const h = sha(body);
    let s = man.songs[f];
    if (!s || s.sha !== h || s.need !== NEED || !fs.existsSync(path.join(out, s.file))) {
      const meta = await analizar(src, NEED);
      const file = crypto.randomBytes(12).toString('hex') + '.bin';
      fs.writeFileSync(path.join(out, file), cifrar(key, body));
      s = { sha: h, need: NEED, file, meta };
      nuevas++;
      console.log('+ ' + meta.name + '  (' + clock(meta.duration) + ', ' + (meta.size / 1048576).toFixed(1) + ' MB)  puntos: ' + meta.points.map(clock).join('  '));
    } else console.log('= ' + s.meta.name + '  (ya estaba)');
    songs[f] = s;
    tracks.push({ ...s.meta, file: s.file });
  }
  // lo que ya no está en la carpeta (o quedó de una clave anterior) se quita de lo publicado
  const vivos = new Set(tracks.map((t) => t.file));
  let quitadas = 0;
  for (const x of fs.readdirSync(out)) if (/^[0-9a-f]{24}\.bin$/.test(x) && !vivos.has(x)) { fs.rmSync(path.join(out, x)); quitadas++; }
  const head = Buffer.alloc(28);
  head.write('B360CIF1', 0, 'latin1'); salt.copy(head, 8); head.writeUInt32LE(ITER, 24);
  fs.writeFileSync(path.join(out, 'indice.bin'), Buffer.concat([head, cifrar(key, Buffer.from(JSON.stringify({ format: 'booth360-musica-cifrada', version: 1, need: NEED, tracks }), 'utf8'))]));
  if (!fs.existsSync(path.join(out, 'index.html'))) fs.writeFileSync(path.join(out, 'index.html'), '<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Booth 360</title>\n');
  if (!fs.existsSync(path.join(out, '.nojekyll'))) fs.writeFileSync(path.join(out, '.nojekyll'), '');
  man.songs = songs;
  fs.writeFileSync(MANIFEST, JSON.stringify(man));
  const total = fs.readdirSync(out).filter((x) => x.endsWith('.bin')).reduce((a, x) => a + fs.statSync(path.join(out, x)).size, 0);
  console.log(`\n${out}: ${tracks.length} canciones cifradas (${(total / 1048576).toFixed(1)} MB), ${nuevas} nuevas, ${quitadas} quitadas`);
})();
