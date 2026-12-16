// JUALBE Cabinas — puente con Google Drive (versión 2: fotos de Mi Fotocabina y videos de Booth 360)
//
// Recibe las fotos de Mi Fotocabina y los videos de Booth 360, los guarda en tu Google Drive (carpeta
// "Mi Fotocabina" → una carpeta por evento) y muestra la página donde el invitado ve y descarga lo suyo con los
// datos del celular (escaneando el código QR).
//
// Si ya tenías instalada la versión 1 (solo fotos): abrí tu proyecto en https://script.google.com, borrá el código,
// pegá todo este, poné TU MISMA CLAVE abajo y después Implementar → Administrar implementaciones → ✏️ Editar →
// Versión: "Nueva versión" → Implementar. La dirección (/exec) no cambia: no hay que tocar nada en Mi Fotocabina.
//
// Si es la primera vez:
//   1. Entrá a https://script.google.com → "Nuevo proyecto".
//   2. Borrá lo que aparece y pegá todo este código.
//   3. Cambiá la CLAVE de abajo por una palabra secreta.
//   4. Implementar → Nueva implementación → ⚙ Tipo: "Aplicación web".
//        Ejecutar como: "Yo"
//        Quién tiene acceso: "Cualquier usuario"   ← importante: si no, los invitados no pueden ver lo suyo
//   5. Autorizá el acceso a tu Drive (Google avisa "app no verificada": Configuración avanzada → Ir a … → Permitir).
//   6. Copiá la URL de la aplicación web (termina en /exec) y pegala, junto con la clave, en:
//        Booth 360 → Preparar evento → Este teléfono (avanzado) → QR para el invitado
//        Mi Fotocabina → ⚙️ Opciones → Compartir con QR

const CLAVE = 'CAMBIAR-ESTA-CLAVE';
const CARPETA_PRINCIPAL = 'Mi Fotocabina';
const VERSION = 2;
const NOMBRE_VALIDO = /^[\w.-]{8,120}\.(jpg|mp4)$/i;

// Mi Fotocabina manda cada foto acá (campo "foto") y Booth 360 cada video (campo "video"), en base64.
function doPost(e) {
  let d;
  try {
    d = JSON.parse(e.postData.contents);
  } catch (err) {
    return respuesta({ error: 'pedido inválido' });
  }
  if (!d || d.clave !== CLAVE) return respuesta({ error: 'clave' });
  if (d.ping) return respuesta({ ok: true, version: VERSION, carpeta: d.evento ? carpetaDelEvento(d.evento).getUrl() : '' });
  const nombre = String(d.nombre || '');
  const esVideo = /\.mp4$/i.test(nombre);
  const datos = esVideo ? d.video : d.foto;
  if (!NOMBRE_VALIDO.test(nombre) || !datos) return respuesta({ error: esVideo ? 'video inválido' : 'foto inválida' });
  const evento = carpetaDelEvento(d.evento);
  // Si ya estaba (un reintento después de un corte), no se duplica.
  let archivo = primero(evento.getFilesByName(nombre));
  if (!archivo) archivo = evento.createFile(Utilities.newBlob(Utilities.base64Decode(datos), esVideo ? 'video/mp4' : 'image/jpeg', nombre));
  archivo.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return respuesta({ ok: true, id: archivo.getId(), carpeta: evento.getUrl(), version: VERSION });
}

// El invitado abre el QR: ve lo suyo y lo descarga. Si todavía no se subió, se le avisa que vuelva más tarde.
function doGet(e) {
  const nombre = String((e && e.parameter && e.parameter.f) || '');
  const archivo = NOMBRE_VALIDO.test(nombre) ? buscarArchivo(nombre) : null;
  const esVideo = /\.mp4$/i.test(nombre);
  return HtmlService.createHtmlOutput(archivo ? (esVideo ? paginaVideo(archivo) : paginaFoto(archivo)) : paginaEspera(nombre, esVideo))
    .setTitle(esVideo ? 'Tu video' : 'Tu foto')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function carpetaDelEvento(nombreEvento) {
  const nombre = String(nombreEvento || 'Evento').replace(/[\\/]/g, '-').slice(0, 100) || 'Evento';
  // Dos equipos subiendo a la vez (fotocabina, espejo, 360) no tienen que crear dos carpetas iguales.
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const raiz = primero(DriveApp.getRootFolder().getFoldersByName(CARPETA_PRINCIPAL)) || DriveApp.getRootFolder().createFolder(CARPETA_PRINCIPAL);
    let carpeta = primero(raiz.getFoldersByName(nombre));
    if (!carpeta) {
      carpeta = raiz.createFolder(nombre);
      // Con el link de la carpeta se ve todo lo del evento (para pasárselo al cliente).
      carpeta.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    }
    return carpeta;
  } finally {
    lock.releaseLock();
  }
}

// Solo archivos que estén dentro de "Mi Fotocabina" (no cualquier archivo del Drive con ese nombre).
function buscarArchivo(nombre) {
  const raiz = primero(DriveApp.getRootFolder().getFoldersByName(CARPETA_PRINCIPAL));
  if (!raiz) return null;
  const archivos = DriveApp.getFilesByName(nombre);
  while (archivos.hasNext()) {
    const archivo = archivos.next();
    const padres = archivo.getParents();
    while (padres.hasNext()) {
      const abuelos = padres.next().getParents();
      while (abuelos.hasNext()) if (abuelos.next().getId() === raiz.getId()) return archivo;
    }
  }
  return null;
}

function nombreDelEvento(archivo) {
  const padres = archivo.getParents();
  return padres.hasNext() ? padres.next().getName() : '';
}

function paginaFoto(archivo) {
  const id = archivo.getId();
  return pagina(
    nombreDelEvento(archivo),
    '<img src="https://drive.google.com/thumbnail?id=' + id + '&sz=w2000" alt="Tu foto">' +
      '<a class="boton" href="https://drive.google.com/uc?export=download&id=' + id + '" target="_blank">⬇️ Descargar la foto</a>' +
      '<p class="nota">Si no se descarga, mantené apretada la foto y elegí "Guardar imagen".</p>'
  );
}

function paginaVideo(archivo) {
  const id = archivo.getId();
  return pagina(
    nombreDelEvento(archivo),
    '<div class="video"><iframe src="https://drive.google.com/file/d/' + id + '/preview" allow="autoplay; fullscreen" allowfullscreen></iframe></div>' +
      '<a class="boton" href="https://drive.google.com/uc?export=download&id=' + id + '" target="_blank">⬇️ Descargar el video</a>' +
      '<p class="nota">Si recién se subió, Google puede tardar un minuto en dejar verlo acá; descargarlo ya funciona.</p>'
  );
}

function paginaEspera(nombre, esVideo) {
  const otraVez = ScriptApp.getService().getUrl() + '?f=' + encodeURIComponent(nombre);
  return pagina(
    '',
    '<p class="espera">⏳</p><h2>' + (esVideo ? 'Tu video todavía se está subiendo' : 'Tu foto todavía se está subiendo') + '</h2>' +
      '<p>Volvé a abrir este mismo link en unos minutos. Podés guardarlo o sacarle una captura al código QR.</p>' +
      '<a class="boton" href="' + otraVez + '" target="_top">Volver a intentar</a>'
  );
}

function pagina(titulo, cuerpo) {
  return (
    '<!doctype html><html lang="es"><head><meta charset="utf-8"><style>' +
    'body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#111;color:#fff;text-align:center}' +
    'main{max-width:640px;margin:0 auto;padding:18px}h1{font-size:22px;margin:6px 0 14px}h2{font-size:20px}' +
    'img{width:100%;border-radius:10px;box-shadow:0 8px 30px #000a;background:#222}' +
    '.video{position:relative;width:100%;max-width:360px;margin:0 auto;aspect-ratio:9/16;border-radius:10px;overflow:hidden;background:#222}' +
    '.video iframe{position:absolute;inset:0;width:100%;height:100%;border:0}' +
    '.boton{display:block;margin:18px 0 8px;padding:16px;border-radius:12px;background:#e91e63;color:#fff;font-size:19px;font-weight:700;text-decoration:none}' +
    '.nota{color:#bbb;font-size:14px}.espera{font-size:54px;margin:30px 0 0}' +
    '</style></head><body><main>' +
    (titulo ? '<h1>' + esc(titulo) + '</h1>' : '') +
    cuerpo +
    '</main></body></html>'
  );
}

function respuesta(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function primero(iterador) {
  return iterador.hasNext() ? iterador.next() : null;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
