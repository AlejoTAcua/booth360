// Subida a Google Drive por el "puente" (una aplicación web de Apps Script que el dueño instala una sola vez en su
// cuenta: herramientas/puente-google-drive.gs). El invitado escanea el QR del resultado y baja su video con los datos
// del celular. La dirección y la clave del puente se guardan solo en el teléfono (nunca en la app publicada).
export function driveReady(out) { return !!(out && /^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:\/])\S+/.test(String(out.driveUrl || '').trim()) && String(out.driveKey || '').trim()); }
export function shareLink(out, name) { return String(out.driveUrl).trim() + '?f=' + encodeURIComponent(name); }
// Nombre único y difícil de adivinar para el archivo del invitado.
export function shareName(base) {
  const r = crypto.getRandomValues(new Uint8Array(5));
  return String(base).replace(/[^\w.-]/g, '_').slice(0, 90) + '-' + [...r].map((b) => b.toString(16).padStart(2, '0')).join('') + '.mp4';
}
async function call(out, body, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    // (texto plano: así el navegador no hace una consulta previa que Apps Script no contesta)
    res = await fetch(String(out.driveUrl).trim(), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ clave: String(out.driveKey).trim(), ...body }), redirect: 'follow', signal: ctrl.signal });
  } catch (e) {
    throw Object.assign(new Error('Sin internet (o Google no responde)'), { offline: true });
  } finally { clearTimeout(timer); }
  let j = null;
  try { j = JSON.parse(await res.text()); } catch (e) { /* */ }
  if (j && j.ok) return j;
  if (j && j.error === 'clave') throw new Error('La clave no coincide con la del puente');
  if (j && j.error) throw new Error('El puente respondió: ' + j.error);
  throw new Error('Esa dirección no respondió como el puente (tiene que ser la que termina en /exec, con acceso "Cualquier usuario")');
}
export function drivePing(out, event) { return call(out, { ping: true, evento: event }, 30000); }
function toBase64(blob) {
  return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
}
export async function driveUpload(out, { event, name, blob }) {
  return call(out, { evento: event, nombre: name, video: await toBase64(blob) }, 240000);
}
