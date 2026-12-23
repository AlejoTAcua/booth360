// Motor de edición: lee el clip grabado (all-intra), aplica línea de tiempo (velocidades / reverso),
// efectos, superposición y música, y produce el MP4 final con WebCodecs.
import {
  Input, BlobSource, ALL_FORMATS, VideoSampleSink, Output, Mp4OutputFormat, BufferTarget,
  CanvasSource, Conversion, EncodedAudioPacketSource, EncodedPacketSink,
} from '../vendor/mediabunny.min.mjs';
import { expandTimeline, outputSize, BETA } from './settings.js';
import { Effect } from './effects.js';
import { drawOverlay, ensureFontLoaded, hasOverlay } from './overlay.js';
import { pickVideoCodec } from './capture.js';
import { buildMusicBuffer, fitStart, decodeAudio, decodeMusicWindow, encodeAac, preparePassthrough, aacSupported, isSilent } from './audio.js';
import { detectBeats } from './beats.js';

export class FrameSource {
  constructor(input, track, sink, fps, duration) {
    this.input = input; this.track = track; this.sink = sink; this.fps = fps; this.duration = duration;
    this.count = Math.max(1, Math.round(duration * fps));
    this.cache = new Map();
  }
  static async open(blob, fpsHint) {
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('El clip no tiene video.');
    const duration = await track.computeDuration();
    let fps = fpsHint;
    if (!fps) {
      const stats = await track.computePacketStats(200);
      fps = Math.round(stats.averagePacketRate) || 30;
    }
    const sink = new VideoSampleSink(track);
    return new FrameSource(input, track, sink, fps, duration);
  }
  async frame(i) {
    i = Math.max(0, Math.min(this.count - 1, i));
    if (this.cache.has(i)) return this.cache.get(i);
    const ts = (i + 0.5) / this.fps;
    const sample = await this.sink.getSample(Math.min(ts, Math.max(0, this.duration - 0.0005)));
    if (!sample) return null;
    const vf = sample.toVideoFrame();
    sample.close();
    this.cache.set(i, vf);
    // Cache muy chico: alcanza para el suavizado (cuadro i e i+1).
    if (this.cache.size > 3) {
      const first = this.cache.keys().next().value;
      const old = this.cache.get(first); this.cache.delete(first); old && old.close();
    }
    return vf;
  }
  close() { for (const f of this.cache.values()) f.close(); this.cache.clear(); }

  // Lector para un render. Usa un solo VideoDecoder para todo el video (antes se creaba uno por cuadro: muy lento
  // en el iPhone). Como cada cuadro del clip grabado es keyframe, cualquiera se decodifica sin leer los anteriores.
  // Decodifica de a un cuadro y guarda solo los últimos `keep`: si se retienen muchos cuadros decodificados (o se
  // lee de más), el codificador del video final se traba. Si algo falla, usa el método de antes para ese cuadro.
  reader(keep) {
    const self = this;
    let dec = null, packets = null, failed = null, want = null, ready = null;
    const win = new Map();
    const start = () => (ready ??= (async () => {
      try {
        if (typeof VideoDecoder === 'undefined') throw new Error('sin VideoDecoder');
        const cfg = await self.track.getDecoderConfig();
        const sup = cfg && await VideoDecoder.isConfigSupported(cfg);
        if (!sup || !sup.supported) throw new Error('configuración no soportada');
        packets = new EncodedPacketSink(self.track);
        dec = new VideoDecoder({
          output: (f) => { if (want) { const w = want; want = null; w(f); } else f.close(); },
          error: (e) => { failed = e; if (want) { const w = want; want = null; w(null); } },
        });
        dec.configure({ ...cfg, optimizeForLatency: true });
      } catch (e) { failed = e; console.warn('Lector de cuadros: se usa el método lento', e); }
    })());
    const decodeOne = async (i) => {
      await start();
      const t = Math.min((i + 0.5) / self.fps, Math.max(0, self.duration - 0.0005));
      if (!failed && dec && dec.state === 'configured') {
        const pk = await packets.getPacket(t);
        if (pk && pk.type === 'key') {
          const got = new Promise((r) => { want = r; });
          dec.decode(pk.toEncodedVideoChunk());
          dec.flush().catch((e) => { failed = e; if (want) { const w = want; want = null; w(null); } });
          const f = await Promise.race([got, new Promise((r) => setTimeout(() => r(null), 4000))]);
          if (f) return f;
          want = null; // (si llega tarde, se cierra)
        }
      }
      const sample = await self.sink.getSample(t);
      if (!sample) return null;
      try { return sample.toVideoFrame(); } finally { sample.close(); }
    };
    return {
      async get(i) {
        i = Math.max(0, Math.min(self.count - 1, i));
        if (win.has(i)) return win.get(i);
        const vf = await decodeOne(i);
        win.set(i, vf);
        while (win.size > keep) { const first = win.keys().next().value; const old = win.get(first); win.delete(first); old && old.close(); }
        return vf;
      },
      close() {
        for (const f of win.values()) f && f.close();
        win.clear();
        try { if (dec && dec.state !== 'closed') dec.close(); } catch (e) { /* */ }
      },
    };
  }
}

// Miniaturas para la galería: una foto chica (JPEG) de cada video. La galería muestra esa foto en vez de cargar el
// video entero solo para ver su primer cuadro (en el iPhone eso tardaba y los cuadritos quedaban negros un buen rato).
const THUMB_W = 270, THUMB_H = 480;
const toJpeg = (c) => new Promise((r) => { try { c.toBlob((b) => r(b || null), 'image/jpeg', 0.72); } catch (e) { r(null); } });
function shrink(src, sw, sh) {
  const c = document.createElement('canvas'); c.width = THUMB_W; c.height = THUMB_H;
  drawCover(c.getContext('2d'), src, sw, sh, THUMB_W, THUMB_H);
  return c;
}
// La miniatura de un video ya guardado (los de antes de esta versión, o uno traído del teléfono): se lee un solo cuadro,
// de cuando ya pasó un tercio del video. Devuelve un JPEG o null si no se pudo.
export async function videoThumb(blob) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (!track) return null;
  const dur = await track.computeDuration();
  // Se toma el cuadro clave más cercano (antes de ese momento): así se decodifica un solo cuadro y no todos los que hay
  // desde el cuadro clave anterior (en un original achicado pueden ser más de cien: en el teléfono se notaba).
  let t = Math.max(0, Math.min(dur * 0.3, dur - 0.3));
  try { const kp = await new EncodedPacketSink(track).getKeyPacket(t); if (kp && kp.timestamp >= 0) t = kp.timestamp; } catch (e) { /* */ }
  const sample = await new VideoSampleSink(track).getSample(t);
  if (!sample) return null;
  let vf = null;
  try {
    vf = sample.toVideoFrame();
    return await toJpeg(shrink(vf, vf.displayWidth || vf.codedWidth, vf.displayHeight || vf.codedHeight));
  } finally { try { vf && vf.close(); } catch (e) { /* */ } try { sample.close(); } catch (e) { /* */ } try { input.dispose && input.dispose(); } catch (e) { /* */ } }
}

function drawCover(ctx, img, iw, ih, W, H) {
  const s = Math.max(W / iw, H / ih);
  const sw = W / s, sh = H / s;
  const sx = (iw - sw) / 2, sy = (ih - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
}

/**
 * Plan de cuadros: para cada cuadro de salida, índice de cuadro fuente (fraccionario).
 */
// Cuadros de movimiento de cada pasada (sin la pausa), según su velocidad.
function passFrames(passes, clipSec, outFps) {
  return passes.map((p) => Math.max(1, Math.round(clipSec * (p.to - p.from) / p.speed * outFps)));
}

// counts: cuadros de movimiento de cada pasada (si se ajustaron al ritmo); si no, salen de la velocidad.
// Devuelve el plan y dónde termina cada pasada (en cuadros de salida).
export function buildPlan(timeline, clipFps, clipFrames, outFps, counts = null) {
  const passes = expandTimeline(timeline);
  const clipSec = clipFrames / clipFps;
  const moves = counts || passFrames(passes, clipSec, outFps);
  const plan = [];
  const ends = [];
  passes.forEach((p, i) => {
    const outN = moves[i];
    let last = 0;
    for (let k = 0; k < outN; k++) {
      const u = k / outN; // 0..1 dentro de la pasada (la siguiente arranca en su propio comienzo: sin cuadros repetidos)
      const frac = p.dir === 'fwd' ? p.from + u * (p.to - p.from) : p.to - u * (p.to - p.from);
      last = frac * (clipFrames - 1);
      plan.push(last);
    }
    // Pausa: la imagen queda congelada en el último cuadro del tramo.
    for (let k = 0, n = Math.round((p.hold || 0) * outFps); k < n; k++) plan.push(Math.round(last));
    ends.push(plan.length);
  });
  if (!plan.length) plan.push(0);
  if (BETA && timeline.ramp !== false) smoothPlan(plan, passes, ends, clipFrames, outFps);
  return { plan, ends };
}
// Cambios de velocidad suaves: donde una pasada sigue justo donde terminó la anterior (rápido → lento sobre la misma
// toma), la velocidad no salta: acelera o frena durante ~0,7 s. Se promedia la velocidad alrededor del cambio (dos
// veces, para que la curva no tenga esquinas) y se conserva dónde empieza y termina cada cadena de pasadas.
function smoothPlan(plan, passes, ends, clipFrames, outFps) {
  const R = Math.round(0.35 * outFps);
  let a = 0;
  for (let i = 0; i < passes.length; i++) {
    const next = passes[i + 1];
    const joined = next && !(passes[i].hold > 0) && next.dir === passes[i].dir && Math.abs((passes[i].dir === 'fwd' ? passes[i].to - next.from : passes[i].from - next.to)) < 1.5 / Math.max(1, clipFrames) && passes[i].speed !== next.speed;
    if (joined) continue; // (la cadena sigue)
    const b = ends[i]; // la cadena ocupa plan[a .. b)
    const n = b - a - Math.round((passes[i].hold || 0) * outFps); // (sin los cuadros congelados del final)
    if (n > 2 * R + 4 && a < ends[i] && (i > 0 ? ends[i - 1] > a : false)) {
      let st = new Float64Array(n - 1);
      for (let k = 0; k < n - 1; k++) st[k] = plan[a + k + 1] - plan[a + k];
      for (let pass = 0; pass < 2; pass++) {
        const out = new Float64Array(n - 1);
        for (let k = 0; k < n - 1; k++) { let sum = 0; for (let j = k - R; j <= k + R; j++) sum += st[Math.max(0, Math.min(n - 2, j))]; out[k] = sum / (2 * R + 1); }
        st = out;
      }
      let total = 0; for (const v of st) total += v;
      const want = plan[a + n - 1] - plan[a];
      const kf = total ? want / total : 1;
      let pos = plan[a];
      for (let k = 0; k < n - 1; k++) { pos += st[k] * kf; plan[a + k + 1] = Math.max(0, Math.min(clipFrames - 1, pos)); }
    }
    a = b;
  }
}

// Ajusta el largo de cada pasada para que los cambios de velocidad (y el final) caigan sobre un golpe de la canción.
// Solo corre cada borde hasta un 30 % del largo de su pasada (máx. 0,45 s): la edición se sigue viendo igual.
function snapToBeats(timeline, clipFps, clipFrames, outFps, beats) {
  const passes = expandTimeline(timeline);
  const moves = passFrames(passes, clipFrames / clipFps, outFps);
  const holds = passes.map((p) => Math.round((p.hold || 0) * outFps));
  const beatFrames = beats.map((b) => Math.round(b * outFps));
  let t = 0;
  let snapped = 0;
  const out = moves.slice();
  for (let i = 0; i < passes.length; i++) {
    const end = t + moves[i] + holds[i];
    const tol = Math.min(Math.round(0.45 * outFps), Math.round(0.3 * moves[i]));
    let bestB = null;
    for (const b of beatFrames) if (Math.abs(b - end) <= tol && (bestB === null || Math.abs(b - end) < Math.abs(bestB - end))) bestB = b;
    if (bestB !== null && bestB - t - holds[i] >= 2) { out[i] = bestB - t - holds[i]; snapped++; }
    t += out[i] + holds[i];
  }
  return { counts: out, snapped };
}

// Filtros de color sobre la imagen de la cámara, con mezclas del canvas (rápidas en el iPhone).
export function applyLook(ctx, W, H, look, canvas) {
  if (!look || look === 'none') return;
  ctx.save();
  const fill = (op, color, alpha = 1) => { ctx.globalCompositeOperation = op; ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.fillRect(0, 0, W, H); };
  const self = (op, alpha) => { ctx.globalCompositeOperation = op; ctx.globalAlpha = alpha; ctx.drawImage(canvas, 0, 0); };
  switch (look) {
    case 'bn': fill('saturation', '#808080'); break;
    case 'glam': fill('saturation', '#808080'); self('soft-light', 0.9); break;
    case 'calido': fill('multiply', '#fff0d6', 1); fill('soft-light', '#ff9b3d', 0.35); break;
    case 'frio': fill('multiply', '#dae8ff', 1); fill('soft-light', '#3f8cff', 0.3); break;
    case 'vintage': fill('saturation', '#808080', 0.35); fill('multiply', '#f2d6aa', 0.55); fill('screen', '#3a2614', 0.35); break;
    case 'vivo': self('soft-light', 0.55); break;
  }
  ctx.restore();
}

/**
 * Renderiza. opts: { clip:{blob,fps}, settings, overlayImage, music:{blob,start,name,duration}|null, nextMusic, canvas, onProgress, signal }
 * Devuelve { blob, duration, width, height, audio, audioError, audioPath, audioName, audioTries, ... }
 * La música se prepara ENTERA antes de armar el video (leerla, mezclarla y pasarla a AAC). Si algo de eso falla, se
 * pide otra opción con nextMusic(cancionQueFalló) —la misma canción vuelta a traer del teléfono, u otra— y se prueba de
 * nuevo, hasta 3 veces en total. Lo que falló queda en audioTries, para dejarlo anotado en el video.
 */
export async function renderVideo(opts) {
  const { clip, settings, overlayImage, music, canvas, onProgress, signal, endCard } = opts;
  const { width: W, height: H } = outputSize(settings.output.res);
  const outFps = +settings.output.fps || 30;
  const src = await FrameSource.open(clip.blob, clip.fps);
  // Al ritmo de la música: se decodifica la canción antes, se buscan los golpes y se ajustan los cambios de velocidad.
  let decodedMusic = null;
  let cur = music && music.blob ? music : null; // la canción que se está intentando poner (puede cambiar si falla)
  let musicStart = cur ? +cur.start || 0 : 0; // el punto elegido, medido dentro de lo decodificado
  let musicWindowed = false;
  const tries = []; // [{ name, why }] lo que falló en cada intento
  const failed = async (e, what) => {
    console.warn('Música, intento ' + (tries.length + 1) + ' (' + what + '):', e);
    const msg = e && e.message ? String(e.message).slice(0, 90) : '';
    tries.push({ name: cur.name || '', what, why: what + (msg ? ' (' + msg + ')' : '') });
    decodedMusic = null; musicWindowed = false;
    let nx = null;
    if (opts.nextMusic && tries.length < 3) { try { nx = await opts.nextMusic(cur); } catch (err) { console.warn(err); } }
    cur = nx && nx.blob ? nx : null;
    musicStart = cur ? +cur.start || 0 : 0;
  };
  let beatInfo = null, beatFor = '';
  let counts = null;
  const nominal = buildPlan(settings.timeline, src.fps, src.count, outFps).plan.length / outFps;
  const endSecs = endCard && endCard.image ? Math.max(0.5, +endCard.seconds || 2) : 0;
  // De una canción completa se decodifica solo el tramo que usa el video (una sola vez: sirve para el ritmo y para el audio).
  const need = nominal + endSecs + 4;
  const loadMusic = async () => {
    while (cur && !decodedMusic) {
      try {
        // (en un reintento con una canción larga no se vuelve a decodificar la canción entera: o sale el tramo, o falla)
        const w = await decodeMusicWindow(cur.blob, cur.start || 0, need, { whole: !tries.length || !(cur.duration > need + 30) });
        decodedMusic = w.decoded; musicStart = w.start; musicWindowed = w.windowed;
      } catch (e) { await failed(e, 'no se pudo leer la canción'); }
    }
    return decodedMusic;
  };
  // AAC a 48 kHz; si el iPhone no lo permite, a 44,1 kHz; y si no codifica AAC, se copia el audio de la canción tal cual.
  const rate = cur ? ((await aacSupported(48000, 2)) ? 48000 : (await aacSupported(44100, 2)) ? 44100 : 0) : 0;
  if (cur && settings.music && settings.music.beatSync !== false) {
    try {
      if (rate) { if (!(await loadMusic())) throw new Error('sin canción'); }
      else { const w = await decodeMusicWindow(cur.blob, cur.start || 0, need); decodedMusic = w.decoded; musicStart = w.start; musicWindowed = w.windowed; } // (sin AAC la música se copia tal cual: si no se puede decodificar para el ritmo, no se descarta)
      // (el mismo punto de inicio que va a usar el audio si la canción no alcanza desde el elegido)
      const found = detectBeats(decodedMusic, fitStart(musicStart, decodedMusic.duration, nominal + endSecs), nominal + 3);
      if (found && found.beats.length >= 2) {
        const r = snapToBeats(settings.timeline, src.fps, src.count, outFps, found.beats);
        if (r.snapped) { counts = r.counts; beatInfo = { bpm: found.bpm, snapped: r.snapped, beats: found.beats }; beatFor = (cur.name || '') + '@' + (+cur.start || 0); }
      }
    } catch (e) { console.warn('Ritmo de la canción:', e); }
  }
  const { plan, ends } = buildPlan(settings.timeline, src.fps, src.count, outFps, counts);
  // Placa final (logo o marca): aparece con un fundido sobre el último cuadro.
  const endImg = endCard && endCard.image;
  const endFrames = endImg ? Math.round(Math.max(0.5, +endCard.seconds || 2) * outFps) : 0;
  const duration = (plan.length + endFrames) / outFps;

  canvas.width = W; canvas.height = H;
  // (sin "desynchronized": con ese modo el codificador a veces tomaba el cuadro anterior y el video tenía saltitos)
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  await ensureFontLoaded(settings.overlay, H);

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const bitrate = Math.round((+settings.output.mbps || 6) * 1e6);
  const codec = await pickVideoCodec({ width: W, height: H, bitrate, latencyMode: 'quality' });
  const vsrc = new CanvasSource(canvas, {
    codec, bitrate, keyFrameInterval: 2,
    latencyMode: 'quality', hardwareAcceleration: 'no-preference',
  });
  output.addVideoTrack(vsrc, { frameRate: outFps });

  // Audio: se deja listo antes de empezar el video. Cada vuelta es un intento completo con la canción `cur`.
  let audioJob = null, audioOk = false, audioError = '';
  let audioPath = ''; // por qué camino entró la música (queda anotado en el video, para saber qué pasó si sale mudo)
  let audioName = '';
  while (cur && !audioJob) {
    let what = 'no se pudo leer la canción';
    try {
      if (rate) {
        const decoded = await loadMusic();
        if (!decoded) break; // (se acabaron las opciones mientras se leía)
        const mix = (d, st) => buildMusicBuffer(d, { start: st, duration, fadeIn: settings.music.fadeIn, fadeOut: settings.music.fadeOut, sampleRate: rate });
        let buf = await mix(decoded, musicStart);
        // Un video "con música" que en realidad lleva silencio es peor que uno que avisa: si lo armado quedó mudo, se
        // prueba con la canción entera (por si falló el tramo) y, si sigue mudo, se dice.
        if (isSilent(buf) && musicWindowed && !tries.length) { decodedMusic = await decodeAudio(cur.blob); musicStart = +cur.start || 0; musicWindowed = false; buf = await mix(decodedMusic, musicStart); }
        if (isSilent(buf)) throw new Error('la música quedó en silencio al prepararla');
        what = 'falló al pasar la canción al video';
        const enc = await encodeAac(buf);
        audioPath = 'AAC ' + (rate === 48000 ? '48' : '44,1') + ' kHz, ' + (musicWindowed ? 'tramo' : 'canción entera');
        audioJob = { codec: 'aac', run: async (asrc) => { for (const p of enc.packets) await asrc.add(p, enc.meta); } };
      } else {
        what = 'este teléfono no puede pasar esa canción al video';
        const pt = await preparePassthrough(cur.blob, { start: cur.start || 0, duration });
        if (!pt) throw new Error('');
        audioPath = 'copia directa ' + String(pt.codec).toUpperCase() + ' (este teléfono no codifica AAC)';
        audioJob = { codec: pt.codec, run: pt.run };
      }
      audioName = cur.name || '';
    } catch (e) { audioJob = null; await failed(e, what); }
  }
  // (si al final quedó otra canción, los cortes ya no están sobre SUS golpes: no se dice "al ritmo")
  if (beatInfo && (!cur || beatFor !== (cur.name || '') + '@' + (+cur.start || 0))) beatInfo = null;
  if (music && music.blob && !audioJob) {
    // (lo que falló, para que el video lo diga: la primera falla, y si se probó de nuevo, cómo le fue)
    audioError = tries.length ? tries[0].why + tries.slice(1).map((t, i) => '; ' + (t.name && t.name !== tries[0].name ? 'con “' + t.name + '”' : (i + 2) + 'º intento') + ': ' + (t.why === tries[0].why ? 'lo mismo' : t.what === tries[0].what ? 'tampoco' + t.why.slice(t.what.length) : t.why)).join('') : 'no se pudo poner la canción';
  }
  let asrc = null;
  if (audioJob) { asrc = new EncodedAudioPacketSource(audioJob.codec); output.addAudioTrack(asrc); }

  await output.start();
  if (audioJob) {
    try { await audioJob.run(asrc); audioOk = true; } catch (e) { console.warn('Falló el audio:', e); audioError = 'falló al pasar la canción al video' + (e && e.message ? ' (' + e.message + ')' : ''); }
  }

  const effect = new Effect(settings.effects.type, { intensity: settings.effects.intensity, color: settings.effects.color, seed: 1234 });
  effect.warmup(W, H, 6, 1 / outFps); // las partículas ya están en pantalla desde el primer cuadro
  const smooth = !!settings.timeline.smooth;
  const dt = 1 / outFps;
  // La superposición (texto o PNG) no cambia en todo el video: se dibuja una vez y se pega en cada cuadro.
  let ovCanvas = null;
  if (hasOverlay(settings.overlay)) {
    ovCanvas = document.createElement('canvas');
    ovCanvas.width = W; ovCanvas.height = H;
    drawOverlay(ovCanvas.getContext('2d'), W, H, settings.overlay, overlayImage);
  }
  // Qué cuadros fuente usa cada cuadro de salida (con el suavizado, dos) y en qué orden se leen.
  const KEEP = 3; // cuadros decodificados que se guardan (con más, el codificador se puede trabar)
  // En los tramos lentos el punto de lectura se corre medio paso: a 0,5x cada cuadro sale 75/25 (antes alternaba uno
  // nítido y uno con doble imagen al 50 %, y la cámara lenta "latía"). A 0,25x: 12/88, 38/62… siempre parejo.
  const needs = plan.map((f0, k) => {
    const step = k + 1 < plan.length ? Math.abs(plan[k + 1] - f0) : k > 0 ? Math.abs(f0 - plan[k - 1]) : 1;
    const slow = smooth && step < 0.95;
    const f = slow ? Math.min(src.count - 1, f0 + step / 2) : f0;
    const i0 = Math.max(0, Math.min(src.count - 1, Math.floor(f)));
    const frac = f - Math.floor(f);
    return slow && frac > 0.02 && i0 + 1 < src.count ? [i0, i0 + 1, frac] : [i0, null, 0];
  });
  // Golpe: en cada cambio de velocidad la imagen entra con un poco de zoom y un destello corto (queda marcado con la música).
  const punch = BETA && settings.effects && settings.effects.punch ? ends.slice(0, -1) : [];
  const punchN = Math.round(0.4 * outFps), flashN = Math.round(0.16 * outFps);
  const punchAt = (k) => { let d = Infinity; for (const c of punch) if (k >= c && k - c < d) d = k - c; return d; };
  const reader = src.reader(KEEP);
  // Las miniaturas salen del mismo armado, sin leer nada de más: una con todo (para el video editado) y otra limpia,
  // sin texto ni efectos (para el original), del mismo momento: cuando va un tercio del video.
  const thumbAt = Math.floor(plan.length * 0.3);
  let thumbC = null, cleanC = null, thumbNow = false;
  const missing = []; // cuadros fuente que no se pudieron leer
  let lastOk = false;
  let finished = false;
  try {
    for (let k = 0; k < plan.length; k++) {
      if (signal && signal.aborted) throw new DOMException('Cancelado', 'AbortError');
      const [j0, j1, frac] = needs[k];
      const a = await reader.get(j0);
      const pd = punch.length ? punchAt(k) : Infinity;
      if (a) {
        const zoom = pd < punchN ? 1 + 0.09 * (1 - pd / punchN) ** 2 : 1;
        if (zoom !== 1) { ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(zoom, zoom); ctx.translate(-W / 2, -H / 2); }
        drawCover(ctx, a, a.displayWidth || a.codedWidth, a.displayHeight || a.codedHeight, W, H);
        if (j1 != null) {
          const b = await reader.get(j1);
          if (b) {
            ctx.save(); ctx.globalAlpha = frac;
            drawCover(ctx, b, b.displayWidth || b.codedWidth, b.displayHeight || b.codedHeight, W, H);
            ctx.restore();
          }
        }
        if (zoom !== 1) ctx.restore();
        applyLook(ctx, W, H, settings.look, canvas);
        if (!cleanC && k >= thumbAt) { cleanC = shrink(canvas, W, H); thumbNow = true; }
        if (pd < flashN) { ctx.save(); ctx.globalAlpha = 0.32 * (1 - pd / flashN) ** 2; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H); ctx.restore(); }
        lastOk = true;
      } else {
        missing.push(j0);
        if (!lastOk) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); }
      }
      effect.render(ctx, W, H, dt);
      if (ovCanvas) ctx.drawImage(ovCanvas, 0, 0);
      if (thumbNow) { thumbNow = false; thumbC = shrink(canvas, W, H); }
      await vsrc.add(k / outFps, dt);
      if (onProgress && (k % 3 === 0)) onProgress(k / (plan.length + endFrames), k / outFps);
      if (k % 10 === 0) await new Promise(r => setTimeout(r, 0)); // deja respirar a la interfaz
    }
    if (endFrames) {
      // Placa final: el último cuadro queda de fondo y la imagen aparece con un fundido de 0,4 s.
      const snap = document.createElement('canvas');
      snap.width = W; snap.height = H;
      snap.getContext('2d').drawImage(canvas, 0, 0);
      const fadeN = Math.max(1, Math.round(0.4 * outFps));
      const iw = endImg.width, ih = endImg.height;
      for (let e = 0; e < endFrames; e++) {
        if (signal && signal.aborted) throw new DOMException('Cancelado', 'AbortError');
        ctx.globalAlpha = 1;
        ctx.drawImage(snap, 0, 0);
        ctx.globalAlpha = Math.min(1, (e + 1) / fadeN);
        drawCover(ctx, endImg, iw, ih, W, H);
        ctx.globalAlpha = 1;
        effect.render(ctx, W, H, dt);
        await vsrc.add((plan.length + e) / outFps, dt);
        if (onProgress && (e % 3 === 0)) onProgress((plan.length + e) / (plan.length + endFrames), (plan.length + e) / outFps);
      }
    }
    onProgress && onProgress(1, duration);
    await output.finalize();
    finished = true;
  } finally {
    // Siempre se libera todo (cuadros, decodificador y codificador), también si falla o se cancela.
    reader.close();
    src.close();
    if (!finished) { try { await output.cancel(); } catch (e) { /* */ } }
  }
  const buf = output.target.buffer;
  const blob = new Blob([buf], { type: 'video/mp4' });
  // Control final: el archivo terminado tiene que traer de verdad su pista de música. Si algo falló sin avisar, el
  // video queda anotado como "sin música" (y no como bueno), que es lo que después se ve en la galería.
  if (audioOk) {
    try {
      const chk = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
      const at = await chk.getPrimaryAudioTrack();
      const secs = at ? await at.computeDuration() : 0;
      try { chk.dispose && chk.dispose(); } catch (e) { /* */ }
      if (!at || secs < Math.min(1, duration / 2) || (audioJob.codec === 'aac' && secs < duration * 0.5)) { audioOk = false; audioError = 'el video se armó sin la música completa (' + (at ? secs.toFixed(1) + ' de ' + duration.toFixed(1) + ' s' : 'sin pista de audio') + ')'; }
    } catch (e) { console.warn('Control de la música del video:', e); }
  }
  const thumb = thumbC ? await toJpeg(thumbC) : null, thumbClean = cleanC ? await toJpeg(cleanC) : null;
  return { blob, thumb, thumbClean, duration, width: W, height: H, missing: missing.length, audio: audioOk, audioError, audioPath, audioName, audioTries: tries, audioWindowed: musicWindowed, beats: beatInfo, cuts: ends.slice(0, -1).map((f) => f / outFps), end: plan.length / outFps };
}

function checkConversion(conv) {
  if (conv.isValid) return;
  const reasons = (conv.discardedTracks || []).map(d => `${d.track && d.track.type}: ${d.reason}`).join('; ');
  throw new Error('Este video no se puede leer en este dispositivo (' + (reasons || 'códec no soportado') + ').');
}

/**
 * Recomprime un clip (por ejemplo el original all-intra) a un MP4 liviano.
 */
export async function compressClip(blob, { mbps = 3, res = '720', onProgress } = {}) {
  const { width, height } = outputSize(res);
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const bitrate = Math.round(mbps * 1e6);
  const codec = await pickVideoCodec({ width, height, bitrate });
  const conv = await Conversion.init({
    input, output,
    video: { codec, bitrate, keyFrameInterval: 2, width, height, fit: 'cover', forceTranscode: true },
    audio: { discard: true },
  });
  checkConversion(conv);
  if (onProgress) conv.onProgress = (p) => onProgress(p);
  await conv.execute();
  return new Blob([output.target.buffer], { type: 'video/mp4' });
}

/**
 * Convierte un video cualquiera (de Archivos) en un clip all-intra utilizable como video de prueba.
 */
export async function normalizeClip(blob, { fps = 30, res = '720', maxSeconds = 20, onProgress } = {}) {
  const { width, height } = outputSize(res);
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const bitrate = Math.min(90e6, Math.round(fps * width * height * 0.6));
  const codec = await pickVideoCodec({ width, height, bitrate });
  const conv = await Conversion.init({
    input, output,
    trim: { start: 0, end: maxSeconds },
    video: { codec, bitrate, keyFrameInterval: 0, width, height, fit: 'cover', frameRate: fps, forceTranscode: true },
    audio: { discard: true },
  });
  checkConversion(conv);
  if (onProgress) conv.onProgress = (p) => onProgress(p);
  await conv.execute();
  const out = new Blob([output.target.buffer], { type: 'video/mp4' });
  const fs = await FrameSource.open(out, fps);
  const info = { blob: out, fps, seconds: fs.duration, width, height, frames: fs.count };
  fs.close();
  return info;
}
