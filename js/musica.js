// Canciones cifradas: se bajan de una carpeta publicada al lado de la app y se abren con una clave que se escribe una
// sola vez en cada teléfono. La clave NO está en la app (la app es pública: si estuviera acá, cualquiera podría abrir
// las canciones); queda guardada solo en este teléfono, fuera de la configuración de los eventos.
// Las arma herramientas/cifrar-musica.js (ahí está el formato).
const KEY = 'booth360.musicKey';
export const MUSIC_URL = new URL('../booth360-musica/', new URL('.', document.baseURI)).href;

export const normKey = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
export function savedMusicKey() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
export function saveMusicKey(k) { try { k ? localStorage.setItem(KEY, k) : localStorage.removeItem(KEY); } catch (e) { /* */ } }

const fail = (code, msg) => Object.assign(new Error(msg), { code });
async function get(name) {
  let res;
  try { res = await fetch(MUSIC_URL + name + '?v=' + Date.now(), { cache: 'no-store' }); } catch (e) { throw fail('red', 'no hay conexión a internet'); }
  if (res.status === 404) throw fail('vacio', 'todavía no hay canciones publicadas');
  if (!res.ok) throw fail('red', 'el servidor contestó ' + res.status);
  return new Uint8Array(await res.arrayBuffer());
}
const open = (key, bytes) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));

// Baja y abre la lista. Devuelve { key, tracks }. Con una clave equivocada falla con code 'clave' y no baja nada más.
export async function openMusicIndex(pass) {
  const b = await get('indice.bin');
  if (b.length < 60 || String.fromCharCode(...b.subarray(0, 8)) !== 'B360CIF1') throw fail('vacio', 'la lista de canciones publicada no se puede leer');
  const iter = new DataView(b.buffer, b.byteOffset + 24, 4).getUint32(0, true);
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(normKey(pass)), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: b.subarray(8, 24), iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  let idx;
  try { idx = JSON.parse(new TextDecoder().decode(await open(key, b.subarray(28)))); } catch (e) { throw fail('clave', 'la clave no es la correcta'); }
  if (!idx || !Array.isArray(idx.tracks)) throw fail('vacio', 'la lista de canciones publicada no se puede leer');
  return { key, tracks: idx.tracks };
}
// Baja y abre una canción de la lista.
export async function fetchSong(key, t) {
  if (!/^[0-9a-f]{24}\.bin$/.test(t.file || '')) throw fail('vacio', 'la lista de canciones publicada no se puede leer');
  const b = await get(t.file);
  try { return new Blob([await open(key, b)], { type: t.mime || 'audio/mpeg' }); } catch (e) { throw fail('red', 'una canción llegó dañada: probá de nuevo'); }
}
