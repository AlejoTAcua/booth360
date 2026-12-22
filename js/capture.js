// Cámara y grabación. Produce un MP4 "all-intra" (cada cuadro es keyframe)
// para poder leer cualquier cuadro al instante durante la edición (cámara lenta / reverso).
import { Output, Mp4OutputFormat, BufferTarget, VideoSampleSource, VideoSample, getFirstEncodableVideoCodec } from '../vendor/mediabunny.min.mjs';

export const support = {
  webcodecs: typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined',
  audioEncoder: typeof AudioEncoder !== 'undefined',
  share: !!(navigator.share && navigator.canShare),
  rvfc: typeof HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype,
  getUserMedia: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
};

let currentStream = null;

// Elige el códec de video que el dispositivo puede codificar (H.264 en iPhone; VP9/AV1 como respaldo).
export async function pickVideoCodec({ width, height, bitrate, latencyMode = 'quality' }) {
  const codec = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width, height, bitrate, latencyMode });
  if (!codec) throw new Error(`Este dispositivo no puede codificar video de ${width}×${height}.`);
  return codec;
}

let currentKey = '';
// Si la cámara ya está abierta con lo mismo, se usa esa: pedirla de nuevo hace que el iPhone vuelva a preguntar
// por el permiso en cada video.
export async function openCamera({ fps = 30, res = '720', facing = 'environment' } = {}) {
  const key = `${fps}|${res}|${facing}`;
  const live = currentStream && currentStream.getVideoTracks()[0];
  if (live && live.readyState === 'live' && !live.muted && key === currentKey) return { stream: currentStream, track: live, settings: live.getSettings(), reused: true };
  closeCamera();
  const long = res === '1080' ? 1920 : 1280;
  const short = res === '1080' ? 1080 : 720;
  const attempts = [
    { facingMode: { ideal: facing }, width: { ideal: long }, height: { ideal: short }, frameRate: { ideal: fps } },
    { facingMode: { ideal: facing }, width: { ideal: short }, height: { ideal: long }, frameRate: { ideal: fps } },
    { facingMode: { ideal: facing }, frameRate: { ideal: fps } },
    { facingMode: { ideal: facing } },
    true,
  ];
  let lastErr = null;
  for (const video of attempts) {
    try {
      currentStream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      break;
    } catch (e) { lastErr = e; }
  }
  if (!currentStream) throw lastErr || new Error('No se pudo abrir la cámara');
  currentKey = key;
  const track = currentStream.getVideoTracks()[0];
  // Intento de afinar el frame rate si el primer intento no lo aplicó.
  try {
    const st = track.getSettings();
    if (st.frameRate && Math.round(st.frameRate) < fps) {
      await track.applyConstraints({ frameRate: { ideal: fps } });
    }
  } catch (e) { /* no importa */ }
  return { stream: currentStream, track, settings: track.getSettings() };
}

export function closeCamera() {
  stopTorch(); // (cerrar la cámara apaga el flash; esto solo corta el parpadeo)
  if (currentStream) {
    currentStream.getTracks().forEach(t => t.stop());
    currentStream = null;
  }
}

export function cameraSettings() {
  const t = currentStream && currentStream.getVideoTracks()[0];
  return t ? t.getSettings() : null;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ---- Flash: la linterna de la cámara trasera, mientras graba ----
// Se maneja pidiéndole a la cámara { advanced: [{ torch }] }. En el iPhone no hay forma confiable de saber antes si
// anda (lo que la cámara dice de sí misma viene mal informado), así que se prueba y se anota lo que pasó. Ojo: que la
// cámara acepte el pedido no asegura que la luz prenda (la norma deja aceptar sin hacer nada); por eso el informe
// también guarda si la cámara dice tener flash (hint).
// Reglas, para que el flash nunca le cueste un video a nadie:
//  - la grabación nunca espera al flash: los pedidos salen y siguen solos;
//  - van de a uno: si el anterior todavía no contestó, ese parpadeo se saltea;
//  - cada pedido tiene un tiempo límite (uno colgado no traba a los que siguen);
//  - si el teléfono rechaza los primeros pedidos, no se insiste;
//  - "apagar" va siempre al final, después de lo que esté en curso, y se reintenta si falla.
// Titila despacio a propósito: prende 0,6 s y apaga 0,6 s (un destello cada 1,2 s). En las partes rápidas del video
// eso se acelera: a 3×, la velocidad más alta que deja elegir la app, quedan 2,5 destellos por segundo. Más de 3 por
// segundo puede hacerle mal a una persona con epilepsia fotosensible: si se agregan velocidades, revisar esto.
export const TORCH_BLINK_MS = 600;
const TORCH_TIMEOUT_MS = 1500;
let torchChain = Promise.resolve();
let torchPending = 0;
let torchTimer = null;
let torchRun = null; // el informe de la grabación en curso

function torchTrack() {
  const t = currentStream && currentStream.getVideoTracks()[0];
  return t && t.readyState === 'live' ? t : null;
}
function camShape(t) {
  try { const s = t.getSettings(); return `${s.width || '?'}×${s.height || '?'} a ${s.frameRate ? Math.round(s.frameRate) : '?'} fps`; } catch (e) { return ''; }
}
function torchError(e) {
  if (!e) return 'el teléfono no contestó';
  return String((e.name && e.name !== 'Error' ? e.name + ': ' : '') + (e.message || e.constraint || e)).slice(0, 90);
}
// Un pedido, con tiempo límite. err queda en null si se venció el tiempo. Va solo en la forma { advanced: [...] }: la
// forma simple ({ torch }) es un "si se puede", y una cámara sin flash la acepta sin hacer nada (parecería que anduvo).
function torchAsk(track, on) {
  return new Promise((resolve) => {
    let done = false;
    const end = (ok, err) => { if (done) return; done = true; clearTimeout(timer); resolve({ ok, err }); };
    const timer = setTimeout(() => end(false, null), TORCH_TIMEOUT_MS);
    try {
      Promise.resolve(track.applyConstraints({ advanced: [{ torch: on }] })).then(() => end(true), (e) => end(false, e || new Error('rechazado')));
    } catch (e) { end(false, e); }
  });
}
function torchSend(on, run) {
  torchPending++;
  const p = torchChain.then(async () => {
    const track = torchTrack();
    if (!track || typeof track.applyConstraints !== 'function') return { ok: false, err: new Error('la cámara no está abierta') };
    return torchAsk(track, on);
  }).then((r) => {
    torchPending--;
    if (run) {
      run.sent++;
      if (r.ok) run.ok++; else { run.fails++; run.error = torchError(r.err); }
    }
    return r.ok;
  }, () => { torchPending--; return false; });
  torchChain = p;
  return p;
}
// Empieza a titilar ('blink') o prende fijo ('on'). No espera nada y nunca tira un error. Devuelve el informe, que
// se va completando solo: { mode, sent, ok, fails, skipped, error, gaveUp, hint, before, after, changed, offOk }.
export function startTorch(mode) {
  try {
    stopTorch();
    const track = torchTrack();
    const run = { mode, sent: 0, ok: 0, fails: 0, skipped: 0, error: '', gaveUp: false, ended: false, hint: false, before: track ? camShape(track) : '', after: '', changed: false };
    try { const c = track && track.getCapabilities ? track.getCapabilities() : null; run.hint = !!(c && c.torch); } catch (e) { /* */ }
    if (!track) { run.error = 'la cámara no está abierta'; run.ended = true; return run; }
    torchRun = run;
    let want = true;
    const beat = () => {
      if (run.ended) return;
      // (el teléfono rechazó los primeros pedidos y nunca aceptó ninguno: no se insiste)
      if (!run.ok && run.fails >= 2) { run.gaveUp = true; if (torchTimer) { clearInterval(torchTimer); torchTimer = null; } return; }
      if (torchPending > 0) { run.skipped++; return; }
      torchSend(want, run);
      want = !want;
    };
    beat();
    if (mode === 'blink') torchTimer = setInterval(beat, TORCH_BLINK_MS);
    return run;
  } catch (e) { return null; }
}
// Termina: deja de titilar y apaga. Tampoco espera ni tira errores; run.done avisa cuando el flash ya quedó apagado.
export function stopTorch() {
  if (torchTimer) { clearInterval(torchTimer); torchTimer = null; }
  const run = torchRun;
  torchRun = null;
  if (!run || run.ended) return run;
  run.ended = true;
  const track = torchTrack();
  run.done = (async () => {
    // Apagar: una vez siempre (un pedido que pareció fallar pudo haber prendido igual) y, si el flash llegó a
    // prenderse alguna vez, hasta 3 intentos.
    for (let i = 0; i < 3; i++) {
      run.offOk = await torchSend(false, null);
      if (run.offOk || !run.ok || !torchTrack()) break;
      await sleep(300);
    }
    if (track) run.after = camShape(track);
    run.changed = !!(run.before && run.after && run.before !== run.after);
    return run;
  })().catch(() => run);
  return run;
}

/**
 * Graba `seconds` segundos del <video> en vivo y devuelve { blob, fps, seconds, width, height, frames }.
 * onProgress(0..1), onFrame(count)
 */
// shouldStop(): si devuelve true, la grabación termina antes (control Bluetooth); se guarda lo grabado (mínimo 1 s).
export async function recordClip(video, { seconds = 15, fps = 30, onProgress, onStatus, shouldStop } = {}) {
  if (!support.webcodecs) throw new Error('Este navegador no soporta WebCodecs (necesario para grabar). Usá Safari 17+ / iOS 17+.');
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) throw new Error('La cámara todavía no entregó imagen.');
  // Dimensiones pares (requisito H.264)
  const width = vw & ~1, height = vh & ~1;
  const bitrate = Math.min(90e6, Math.round(fps * width * height * 0.6));

  const codec = await pickVideoCodec({ width, height, bitrate, latencyMode: 'realtime' });
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  let encodeError = null;
  const source = new VideoSampleSource({
    codec, bitrate, latencyMode: 'realtime', keyFrameInterval: 0,
    hardwareAcceleration: 'no-preference',
  });
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();

  // Canvas de respaldo si el navegador no permite VideoFrame directo desde <video>.
  // En el iPhone el cuadro de la cámara viene "acostado" (como lo lee el sensor) con una marca de giro que el
  // codificador no aplica: grabado así, al editar el video salía girado. Si el cuadro viene girado, o la cámara
  // cambia de tamaño en medio de la grabación (el teléfono pasó a horizontal), se dibuja en el canvas tal como se ve.
  let useCanvas = false;
  let cv = null, cctx = null;
  const makeSample = (ts) => {
    if (!useCanvas) {
      let vf = null;
      try {
        vf = new VideoFrame(video, { timestamp: Math.round(ts * 1e6), duration: Math.round(1e6 / fps) });
      } catch (e) {
        useCanvas = true;
      }
      if (vf) {
        const straight = !(vf.rotation || 0) && !vf.flip && Math.abs(vf.codedWidth - width) <= 2 && Math.abs(vf.codedHeight - height) <= 2;
        if (straight) return new VideoSample(vf, { timestamp: ts, duration: 1 / fps });
        vf.close();
        useCanvas = true;
      }
    }
    if (!cv) {
      cv = document.createElement('canvas'); cv.width = width; cv.height = height;
      cctx = cv.getContext('2d', { alpha: false });
    }
    // Cubre el cuadro sin estirar (si la cámara pasó a horizontal, se recorta el centro).
    const iw = video.videoWidth || width, ih = video.videoHeight || height;
    const s = Math.max(width / iw, height / ih);
    const sw = width / s, sh = height / s;
    cctx.drawImage(video, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, width, height);
    return new VideoSample(cv, { timestamp: ts, duration: 1 / fps });
  };

  let frames = 0;
  let stopped = false;
  let pending = Promise.resolve();
  let lastIdx = -1;
  const t0 = performance.now();
  const frameDur = 1 / fps;
  onStatus && onStatus('rec');

  let mt0 = null; // reloj de la cámara (más parejo que el del procesador: menos cuadros dobles)
  let inflight = 0;
  const pushFrame = (meta) => {
    let elapsed = (performance.now() - t0) / 1000;
    if (meta && typeof meta.mediaTime === 'number') { if (mt0 === null) mt0 = meta.mediaTime - elapsed; elapsed = Math.max(elapsed - 0.05, Math.min(elapsed + 0.05, meta.mediaTime - mt0)); }
    if (elapsed >= seconds || (elapsed >= 1 && shouldStop && shouldStop())) { stopped = true; return; }
    // Índice de cuadro por tiempo real: evita derivas y duplica si la cámara se atrasa.
    const idx = Math.floor(elapsed * fps + 0.25);
    if (idx <= lastIdx) return;
    // Si el codificador se atrasa (por ejemplo 1080p a 60 fps), no se acumulan cuadros sin fin: se saltea uno
    // (el siguiente rellena el hueco repitiendo) en vez de llenar la memoria.
    if (inflight > 8) return;
    // Si la cámara entrega menos cuadros que `fps`, se rellenan los huecos repitiendo el cuadro actual
    // (como máximo 4 por vez) para que el clip mantenga el tiempo real.
    const first = Math.max(lastIdx + 1, idx - 3);
    for (let i = first; i <= idx; i++) {
      let sample;
      try { sample = makeSample(i * frameDur); } catch (e) { return; }
      frames++;
      inflight++;
      pending = pending.then(() => source.add(sample, { keyFrame: true })).finally(() => { inflight--; }).catch(e => { if (!encodeError) { encodeError = e; console.error('encode', e); stopped = true; } }).finally(() => sample.close());
    }
    lastIdx = idx;
    onProgress && onProgress(Math.min(1, elapsed / seconds));
  };

  await new Promise((resolve) => {
    if (support.rvfc) {
      const loop = (_now, meta) => {
        if (stopped) return resolve();
        pushFrame(meta);
        if (stopped) return resolve();
        video.requestVideoFrameCallback(loop);
      };
      video.requestVideoFrameCallback(loop);
      // Seguro por si el callback deja de dispararse (pantalla apagada, etc.)
      const guard = setInterval(() => { const el = (performance.now() - t0) / 1000; if (el >= seconds || (el >= 1 && shouldStop && shouldStop())) { stopped = true; clearInterval(guard); resolve(); } }, 200);
    } else {
      const iv = setInterval(() => {
        pushFrame();
        if (stopped) { clearInterval(iv); resolve(); }
      }, 1000 / fps / 2);
    }
  });

  onStatus && onStatus('finalizing');
  await pending;
  if (encodeError) { try { await output.cancel(); } catch (e) { /* */ } throw new Error('Error al codificar la grabación: ' + (encodeError.message || encodeError)); }
  await output.finalize();
  const buf = output.target.buffer;
  if (!buf) throw new Error('No se generó el archivo de la grabación.');
  const blob = new Blob([buf], { type: 'video/mp4' });
  await sleep(0);
  return { blob, fps, seconds: (lastIdx + 1) / fps, width, height, frames, codec };
}
