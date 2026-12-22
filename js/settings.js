// Configuración persistente (localStorage).
const KEY = 'booth360.settings.v1';

// Funciones nuevas en prueba (beta): se prenden por teléfono, en Preparar evento → Este teléfono. Apagada, la app se
// comporta como la versión anterior: lo nuevo no se ve ni se aplica, aunque el evento lo tenga configurado.
// Va en su propia clave (no en la configuración) para que cambiar de evento o importar uno no la toque.
const BKEY = 'booth360.beta';
export const BETA = (() => { try { return localStorage.getItem(BKEY) === '1'; } catch (e) { return false; } })();
export function setBeta(on) { try { on ? localStorage.setItem(BKEY, '1') : localStorage.removeItem(BKEY); } catch (e) { /* */ } }

export const SPEEDS = [0.25, 0.4, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export const PRESETS = [
  { id: 'normal',   name: 'Normal',                 segments: [{ speed: 1, dir: 'fwd', from: 0, to: 100 }], reverse: false },
  { id: 'rapidolento', name: 'Todo rápido, después todo lento',      segments: [{ speed: 1.75, dir: 'fwd', from: 0, to: 100 }, { speed: 0.5, dir: 'fwd', from: 0, to: 100 }], reverse: false },
  { id: 'boomerang', name: 'Boomerang',             segments: [{ speed: 1, dir: 'fwd', from: 0, to: 100 }], reverse: true },
  // Boomerang con velocidades: la grabación ENTERA hacia adelante (normal, lento, rápido) y después lo mismo hacia atrás.
  { id: 'boomvel',  name: 'Boomerang con lento y rápido', segments: [{ speed: 1, dir: 'fwd', from: 0, to: 35 }, { speed: 0.5, dir: 'fwd', from: 35, to: 65 }, { speed: 2, dir: 'fwd', from: 65, to: 100 }], reverse: true },
  { id: 'lento',    name: 'Cámara lenta',           segments: [{ speed: 0.5, dir: 'fwd', from: 0, to: 100 }], reverse: false },
  { id: 'epico',    name: 'Épico (rápido, lento, reverso)', segments: [{ speed: 2, dir: 'fwd', from: 0, to: 100 }, { speed: 0.5, dir: 'fwd', from: 0, to: 100 }, { speed: 2, dir: 'rev', from: 0, to: 100 }], reverse: false },
  { id: 'pausa', name: 'Rápido, pausa y lento', segments: [{ speed: 2, dir: 'fwd', from: 0, to: 60, hold: 1 }, { speed: 0.5, dir: 'fwd', from: 60, to: 100 }], reverse: false },
  { id: 'rlr', name: 'Rápido, lento y rápido (una pasada)', segments: [{ speed: 2, dir: 'fwd', from: 0, to: 30 }, { speed: 0.5, dir: 'fwd', from: 30, to: 70 }, { speed: 2, dir: 'fwd', from: 70, to: 100 }], reverse: false },
];

// Filtros de color (solo sobre la imagen de la cámara; el texto y los efectos quedan con sus colores).
export const LOOKS = [
  { id: 'none', name: 'Natural' },
  { id: 'bn', name: 'Blanco y negro' },
  { id: 'glam', name: 'Glam (B y N con contraste)' },
  { id: 'calido', name: 'Cálido' },
  { id: 'frio', name: 'Frío' },
  { id: 'vintage', name: 'Vintage' },
  { id: 'vivo', name: 'Vivo' },
];

export const FONTS = [
  { id: 'Great Vibes', label: 'Great Vibes (cursiva elegante)' },
  { id: 'Dancing Script', label: 'Dancing Script (cursiva)' },
  { id: 'Pacifico', label: 'Pacifico' },
  { id: 'Playfair Display', label: 'Playfair Display (serif)' },
  { id: 'Bebas Neue', label: 'Bebas Neue (bloque)' },
  { id: 'Montserrat', label: 'Montserrat' },
  { id: 'system-ui', label: 'Sistema' },
];

export const DEFAULTS = {
  eventName: 'Mi evento 360',
  capture: { seconds: 15, fps: 30, res: '720', countdown: 5, readyText: '¡Preparate!', facing: 'environment', motionStart: false, motionSensitivity: 'media',
    flash: 'off' }, // flash de la cámara trasera mientras graba: 'off', 'blink' (titila) u 'on' (fijo)
  timeline: { preset: 'rapidolento', segments: PRESETS[1].segments.map(s => ({ ...s })), reverse: false, smooth: true, ramp: true }, // ramp: los cambios de velocidad aceleran y frenan de a poco
  effects: { type: 'sparkles', intensity: 2, color: '#ff6fb5', punch: true }, // punch: zoom y destello en cada cambio de velocidad
  look: 'none', // filtro de color de la imagen
  overlay: {
    mode: 'text', text: 'Mi evento', emoji: '', font: 'Great Vibes', size: 110, color: '#d9a3ff',
    x: 0.5, y: 0.8, shadow: true, stroke: false, imageId: null,
  },
  music: { mode: 'sequence', fadeOut: true, fadeIn: true, beatSync: true }, // beatSync: cambios de velocidad sobre los golpes de la canción
  output: { res: '720', mbps: 5, fps: 30, saveToGallery: true, saveOriginal: true, originalMbps: 3, autoShare: false,
    resultSeconds: 60, // el video del resultado se cierra solo después de este tiempo (0 = nunca)
    idleSeconds: 120,
    waOn: true, waPrefix: '549', waMessage: '', // ayuda para mandar por WhatsApp a un número sin agendar
    driveUrl: '', driveKey: '' }, // puente con Google Drive: sube cada video y muestra un QR para el invitado // sin tocar la app este tiempo, la pantalla se oscurece y se traba (0 = nunca)
  endCard: { enabled: false, imageId: null, seconds: 2 }, // placa final con el logo o la marca (imagen)
};

function merge(base, extra) {
  if (Array.isArray(base)) return Array.isArray(extra) ? extra : base;
  if (typeof base === 'object' && base) {
    const out = { ...base };
    if (extra && typeof extra === 'object') {
      for (const k of Object.keys(extra)) {
        out[k] = k in base ? merge(base[k], extra[k]) : extra[k];
      }
    }
    return out;
  }
  return extra === undefined ? base : extra;
}

// Lo propio del teléfono (calidad, cámara, giro, compartir sola) se guarda aparte: elegir otro evento o importar uno
// reemplaza toda la configuración, y esto no tiene que cambiar con el evento.
const DKEY = 'booth360.device.v1';
const DEVICE = [['capture', 'fps'], ['capture', 'res'], ['capture', 'facing'], ['capture', 'flash'], ['capture', 'motionStart'], ['capture', 'motionSensitivity'], ['output', 'res'], ['output', 'mbps'], ['output', 'autoShare'], ['output', 'resultSeconds'], ['output', 'idleSeconds'], ['output', 'waOn'], ['output', 'waPrefix'], ['output', 'waMessage'], ['output', 'driveUrl'], ['output', 'driveKey']];
function applyDevice(s) {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(DKEY) || 'null'); } catch (e) { /* */ }
  if (!d) { storeDevice(s); return; } // (primera vez: se copia de la configuración que ya tenía)
  for (const [a, b] of DEVICE) if (d[a] && d[a][b] !== undefined) s[a][b] = d[a][b];
}
function storeDevice(s) {
  const d = {};
  for (const [a, b] of DEVICE) (d[a] ||= {})[b] = s[a][b];
  try { localStorage.setItem(DKEY, JSON.stringify(d)); } catch (e) { /* */ }
}

// Opciones que ya no se muestran quedan en su valor bueno (un evento viejo podía traerlas apagadas sin forma de
// prenderlas), y los interruptores que se juntaron ("mostrar texto", "mostrar marco", "placa final") se deducen
// de lo que hay cargado. No se pierde nada: un texto que estaba escrito pero apagado queda en overlay.textoGuardado.
export function normalize(s) {
  s.timeline.smooth = true;
  s.music.fadeIn = true; s.music.fadeOut = true; s.music.mode = 'sequence';
  s.output.saveToGallery = true; s.output.saveOriginal = true; s.output.originalMbps = 3;
  s.endCard.seconds = 2;
  s.endCard.enabled = !!(s.endCard.enabled && s.endCard.imageId);
  const o = s.overlay;
  // Un texto que quedó casi en el medio (puesto a ojo, antes de que hubiera imán) queda justo en el medio.
  if (typeof o.x === 'number' && Math.abs(o.x - 0.5) < 0.03) o.x = 0.5;
  const none = o.mode === 'none';
  const textOn = !none && (o.textOn ?? o.mode === 'text');
  const imageOn = !none && (o.imageOn ?? o.mode === 'image');
  if (!textOn && (o.text || '').trim()) { o.textoGuardado = o.text; o.text = ''; }
  o.text = o.text || '';
  o.textOn = !!o.text.trim();
  o.imageOn = !!(imageOn && o.imageId);
  o.stickers = none || !Array.isArray(o.stickers) ? [] : o.stickers;
  o.mode = o.textOn ? 'text' : o.imageOn ? 'image' : o.stickers.length ? 'stickers' : 'none';
  if (s.profileName) s.eventName = s.profileName;
  return s;
}

export function loadSettings() {
  let s;
  try {
    const raw = localStorage.getItem(KEY);
    s = raw ? merge(structuredClone(DEFAULTS), JSON.parse(raw)) : structuredClone(DEFAULTS);
  } catch (e) {
    s = structuredClone(DEFAULTS);
  }
  applyDevice(s);
  return normalize(s);
}

export function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { console.warn('No se pudo guardar la configuración', e); }
  storeDevice(s);
}
// Reemplaza la configuración por la de otro evento (sin tocar lo propio del teléfono).
export function replaceSettings(s) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

// Expande la línea de tiempo a una lista de pasadas sobre el clip.
// Cada pasada: { speed, dir, from, to } con from/to como fracción 0..1 del clip.
// "Una sola pasada": las partes van una atrás de la otra, hacia adelante, y entre todas usan la grabación entera, sin
// saltear ni repetir nada. Así se ve todo lo grabado (y con ida y vuelta, todo otra vez hacia atrás).
export function isOnePass(segments) {
  if (!Array.isArray(segments) || !segments.length) return false;
  let at = 0;
  for (const s of segments) { if (s.dir === 'rev' || +s.from !== at || !(+s.to > at)) return false; at = +s.to; }
  return at === 100;
}
export function expandTimeline(timeline) {
  const base = timeline.segments.map(s => ({
    speed: +s.speed || 1, dir: s.dir === 'rev' ? 'rev' : 'fwd',
    from: Math.min(+s.from || 0, +s.to || 100) / 100, to: Math.max(+s.from || 0, +s.to || 100) / 100,
    hold: Math.max(0, Math.min(3, +s.hold || 0)), // segundos con la imagen congelada al final del tramo
  })).filter(s => s.to > s.from);
  if (!base.length) base.push({ speed: 1, dir: 'fwd', from: 0, to: 1 });
  if (!timeline.reverse) return base;
  const mirrored = base.slice().reverse().map(s => ({ ...s, dir: s.dir === 'fwd' ? 'rev' : 'fwd', hold: 0 }));
  return base.concat(mirrored);
}

export function finalDuration(timeline, clipSeconds) {
  return expandTimeline(timeline).reduce((acc, p) => acc + clipSeconds * (p.to - p.from) / p.speed + (p.hold || 0), 0);
}

export function outputSize(res) {
  return res === '1080' ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
}
