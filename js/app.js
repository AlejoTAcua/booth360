import { db } from './db.js';
import { BETA, setBeta, loadSettings, saveSettings, replaceSettings, DEFAULTS, PRESETS, SPEEDS, FONTS, LOOKS, expandTimeline, finalDuration, outputSize, isOnePass } from './settings.js';
import { support, openCamera, closeCamera, cameraSettings, recordClip, startTorch, stopTorch } from './capture.js';
import { renderVideo, compressClip, normalizeClip, FrameSource, applyLook } from './render.js';
import { EFFECTS, Effect } from './effects.js';
import { drawOverlay, ensureFontLoaded, overlayParts } from './overlay.js';
import { decodeAudio, decodeMusicWindow, isSilent, waveformPeaks, audioContext } from './audio.js';
import { videoThumb } from './render.js';
import { openMusicIndex, fetchSong, savedMusicKey, saveMusicKey, normKey } from './musica.js';
import { findHighlights } from './highlights.js';
import { FRAMES, drawFrame } from './frames.js';
import { drawQr } from './qr.js';
import { driveReady, shareLink, shareName, drivePing, driveUpload } from './drive.js';

const APP_VERSION = 27; // (el mismo número que VERSION en sw.js: se ve en Preparar evento → Este teléfono → Estado del teléfono)

const $ = (id) => document.getElementById(id);
const state = {
  settings: loadSettings(),
  lastClip: null,       // última grabación { blob, fps, seconds, width, height }
  lastResult: null,     // último render { blob, duration }
  resultFrom: 'record', // 'record' | 'preview'
  overlayImage: null,   // ImageBitmap
  tracks: [],           // música (assets)
  decodedCache: new Map(),
  previewPlayer: null,
  musicSeq: +(localStorage.getItem('booth360.musicSeq') || 0),
  abort: null,
};

// ---------- utilidades UI ----------
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  if (id !== 'screen-settings') stopPreview(); // (una canción que se estaba escuchando no sigue sonando en otra pantalla)
  window.scrollTo(0, 0);
}
let toastTimer = null;
function toast(msg, ms = 2600) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}
function busy(text, progress = null, cancellable = false) {
  const b = $('busy');
  if (text === false) { b.classList.add('hidden'); return; }
  b.classList.remove('hidden');
  $('busyText').textContent = text;
  $('busyFill').style.width = progress == null ? '0%' : `${Math.round(progress * 100)}%`;
  $('btnBusyCancel').classList.toggle('hidden', !cancellable);
}
function fmtSec(s) { return `${(Math.round(s * 10) / 10).toFixed(1)} s`; }
function fmtBytes(b) { return b > 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`; }
function save() { saveSettings(state.settings); syncProfile(); renderSummary(); }
function clipSeconds() { return state.lastClip ? state.lastClip.seconds : state.settings.capture.seconds; }

// ---------- inicio ----------
function passKind(p) { return p.speed > 1.01 ? 'fast' : p.speed < 0.99 ? 'slow' : 'norm'; }
// Lo que dice cada sección de "Preparar evento" en su título, y el aviso del inicio si falta la música.
function renderSummary() {
  const s = state.settings;
  const fx = EFFECTS.find(e => e.id === s.effects.type);
  const dur = finalDuration(s.timeline, s.capture.seconds);
  const look = LOOKS.find((l) => l.id === (s.look || 'none'));
  const musicOn = state.tracks.filter(t => t.enabled !== false).length;
  const parts = overlayParts(s.overlay);
  const ovList = [];
  if (parts.text && (s.overlay.text || '').trim()) ovList.push('“' + (s.overlay.text || '').split('\n')[0] + '”');
  if (parts.stickers.length) ovList.push(parts.stickers.length === 1 ? '1 adorno' : parts.stickers.length + ' adornos');
  if (parts.image && s.overlay.imageId) ovList.push('marco');
  if (s.endCard.enabled && s.endCard.imageId) ovList.push('cierre con logo');
  const preset = PRESETS.find((p) => p.id === s.timeline.preset);
  $('tEvent').textContent = s.profileName || '';
  $('tOverlay').textContent = ovList.join(' + ') || 'sin texto ni marco';
  const nPts = state.tracks.filter(t => t.enabled !== false).reduce((a, t) => a + trackPoints(t).length, 0);
  $('tMusic').textContent = musicOn ? (musicOn === 1 ? '1 canción' : musicOn + ' canciones') + (nPts > musicOn ? ' · ' + nPts + ' puntos para variar' : '') : 'sin música';
  $('tSpeed').textContent = 'graba ' + s.capture.seconds + ' s · video de ' + fmtSec(dur) + ' · ' + (preset ? preset.name : 'a mi medida');
  $('tFx').textContent = (fx ? fx.name : '-') + (look && look.id !== 'none' ? ' · ' + look.name : '');
  $('tStart').textContent = 'cuenta de ' + s.capture.countdown + ' s' + (s.capture.motionStart ? ' · arranca al girar' : '');
  $('tDevice').textContent = 'calidad ' + (s.output.res === '1080' ? 'alta' : 'normal') + ' · cámara ' + (s.capture.facing === 'user' ? 'frontal' : 'trasera') + (flashMode() ? ' · flash ' + (flashMode() === 'on' ? 'fijo' : 'titila') : '');
  const hw = $('homeWarn');
  const warns = [];
  if (!musicOn) warns.push('⚠ Este evento no tiene música cargada: los videos van a salir sin música.');
  if (state.rawCount) warns.push('⚠ ' + (state.rawCount === 1 ? 'Hay 1 video que quedó sin editar' : 'Hay ' + state.rawCount + ' videos que quedaron sin editar') + ' (se cortó la edición). No se perdió: está en Galería → Sin editar; abrilo y tocá “Editar este video”.');
  if (state.low) warns.push('⚠ Queda poco lugar en el teléfono: avisale al encargado (hay que compartir y borrar videos viejos).');
  hw.innerHTML = warns.map(escapeHtml).join('<br>');
  hw.classList.toggle('hidden', !warns.length);
  lowSpace().then((l) => { if (l !== !!state.low) { state.low = l; renderSummary(); } });
  if (!recording && !state.abort && !state.origJob) db.all('videos').then((v) => { const n = v.filter((x) => x.kind === 'raw').length; if (n !== (state.rawCount || 0)) { state.rawCount = n; renderSummary(); } }).catch(() => {});
  updateCount();
  if ($('screen-home').classList.contains('active')) drawHomePreview();
}
// Contador del evento (inicio): cuántos videos se hicieron esta noche, cuántos se compartieron y cuántos se subieron.
async function updateCount() {
  if (!BETA) return;
  let vids = [];
  try { vids = (await db.all('videos')).filter((v) => v.kind === 'edited' && v.created > Date.now() - 18 * 3600e3); } catch (e) { return; }
  const el = $('homeCount');
  el.classList.toggle('hidden', !vids.length);
  if (!vids.length) return;
  const sh = vids.filter((v) => sharedIds.has(v.id)).length;
  const parts = ['Esta noche: ' + (vids.length === 1 ? '1 video' : vids.length + ' videos'), sh + (sh === 1 ? ' compartido' : ' compartidos')];
  const cloud = vids.filter((v) => v.cloud);
  if (cloud.length) { const up = cloud.filter((v) => v.cloud.done).length; parts.push('☁ ' + up + (up === 1 ? ' subido' : ' subidos') + (up < cloud.length ? ', ' + (cloud.length - up) + ' en espera' + (state.cloudErr ? ' (' + state.cloudErr + ')' : '') : '')); }
  el.textContent = parts.join(' · ');
}

function checkSupport() {
  const w = $('supportWarn');
  const problems = [];
  if (!support.getUserMedia) problems.push('Este navegador no permite usar la cámara.');
  if (!support.webcodecs) problems.push('Falta WebCodecs: hace falta iOS 17 o superior (Safari) o Chrome/Edge actualizado.');
  if (!support.audioEncoder) problems.push('Sin codificador de audio: la música se copiará sin fundidos (solo MP3/M4A).');
  if (!window.isSecureContext) problems.push('La app debe abrirse por HTTPS para poder usar la cámara.');
  if (problems.length) { w.innerHTML = problems.map(p => `• ${p}`).join('<br>'); w.classList.remove('hidden'); } else w.classList.add('hidden');
  $('deviceInfo').innerHTML = `
    <div id="appVersion">Versión de la app: <b>${APP_VERSION}</b></div>
    <div>WebCodecs video: ${support.webcodecs ? '✅' : '❌'}</div>
    <div>Codificador de audio AAC: ${support.audioEncoder ? '✅' : '⚠️ no (se copia el audio original)'}</div>
    <div>Compartir archivos: ${support.share ? '✅' : '❌ (se descarga el archivo)'}</div>
    <div>requestVideoFrameCallback: ${support.rvfc ? '✅' : '⚠️ no (captura por temporizador)'}</div>
    <div>Contexto seguro (HTTPS): ${window.isSecureContext ? '✅' : '❌'}</div>
    <div id="storageLine"></div>
    <div id="musicReport"></div>`;
  musicReport();
  db.usage().then(u => { if (u) $('storageLine').textContent = `Almacenamiento de la app: ${fmtBytes(u.usage || 0)} usados de ${fmtBytes(u.quota || 0)} disponibles.`; });
}

// Qué pasó con la música en los últimos videos, según lo que quedó anotado en cada uno. Se ve en Preparar evento →
// Este teléfono → Estado del teléfono: sirve para saber por qué alguno salió mudo sin abrirlos de a uno.
async function musicReport() {
  const el = $('musicReport');
  if (!el) return;
  let vids = [];
  try { vids = (await db.all('videos')).filter((v) => v.kind === 'edited' && v.audio !== undefined).sort((a, b) => b.created - a.created).slice(0, 80); } catch (e) { el.textContent = ''; return; }
  if (!vids.length) { el.textContent = 'Música en los videos: todavía no hay videos editados para mirar.'; return; }
  const p2 = (n) => String(n).padStart(2, '0');
  const when = (v) => { const d = new Date(v.created); return p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); };
  const mudos = vids.filter((v) => v.audio !== true), salvados = vids.filter((v) => v.audio === true && v.audioRetry);
  const lines = ['<b>Música en los últimos ' + vids.length + ' videos:</b> ' + (vids.length - mudos.length) + ' con música · ' + mudos.length + ' sin música' + (salvados.length ? ' · ' + salvados.length + ' con música gracias a un segundo intento' : '')];
  for (const v of mudos.slice(0, 8)) lines.push('🔇 ' + when(v) + (v.music ? ' · “' + escapeHtml(v.music) + '”' : '') + ' · ' + escapeHtml(v.audio === null ? 'no había ninguna canción prendida' : v.audioError || 'la canción falló'));
  if (mudos.length > 8) lines.push('… y ' + (mudos.length - 8) + ' más sin música.');
  for (const v of salvados.slice(0, 5)) lines.push('⚠ ' + when(v) + ' · “' + escapeHtml(v.music) + '” · ' + escapeHtml(v.audioRetry));
  el.innerHTML = lines.join('<br>');
}

// ---------- grabación ----------
let recording = false; // cuenta regresiva o grabación en curso
let capturing = false; // grabando de verdad (después de la cuenta regresiva)
let stopRequested = false; // el control Bluetooth pidió cortar antes
let cancelRequested = false; // se tocó la ✕ durante la cuenta regresiva o la grabación: se descarta

// ---------- empezar al girar la plataforma (opcional: Preparar evento → Arranque) ----------
// Usa el giroscopio del iPhone: si gira más rápido que el umbral durante 0,4 s, arranca la grabación (con su cuenta
// regresiva). Se vuelve a habilitar cuando la plataforma queda quieta 2 s. Se apaga con el botón 🔄 de la pantalla de
// grabar (solo lo pausa) o en Preparar evento, por si el sensor anda mal; el botón rojo funciona siempre.
const THRESHOLDS = { baja: 45, media: 25, alta: 12 }; // grados por segundo
let motionListening = false;
let motionArmed = true;
let motionPaused = false; // (pausa desde la cámara: no se guarda)
let fastSince = 0;
let stillSince = 0;
async function askMotionPermission() {
  if (typeof DeviceMotionEvent === 'undefined') throw new Error('Este dispositivo no tiene sensor de movimiento.');
  if (typeof DeviceMotionEvent.requestPermission === 'function') {
    const r = await DeviceMotionEvent.requestPermission(); // (iOS: tiene que salir de un toque)
    if (r !== 'granted') throw new Error('Sin permiso para usar los sensores de movimiento.');
  }
  if (!motionListening) {
    window.addEventListener('devicemotion', onMotion);
    motionListening = true;
  }
}
function recordReady() {
  return $('screen-record').classList.contains('active') && camOpen && !recording && !$('btnShutter').disabled;
}
function onMotion(e) {
  if (!state.settings.capture.motionStart || motionPaused) return;
  const r = e.rotationRate;
  if (!r) return;
  const speed = Math.hypot(r.alpha || 0, r.beta || 0, r.gamma || 0);
  const limit = THRESHOLDS[state.settings.capture.motionSensitivity] || 25;
  const now = performance.now();
  if (speed > limit) {
    stillSince = 0;
    fastSince ||= now;
    if (motionArmed && recordReady() && now - fastSince > 400) {
      motionArmed = false;
      updateMotionUi();
      startCountdownAndRecord();
    }
  } else {
    fastSince = 0;
    if (speed < limit / 2) {
      stillSince ||= now;
      if (!motionArmed && !recording && now - stillSince > 2000) {
        motionArmed = true;
        updateMotionUi();
      }
    }
  }
}
function updateMotionUi() {
  const on = !!state.settings.capture.motionStart;
  const b = $('btnMotion');
  b.hidden = !on; // (solo aparece si en "Preparar evento" se prendió "empezar al girar")
  b.classList.toggle('on', on && !motionPaused);
  b.classList.toggle('waiting', on && !motionPaused && !motionArmed);
  b.textContent = motionPaused ? '▶ Giro en pausa' : motionArmed ? '🔄 Arranca al girar' : '⏸ Esperando que frene';
  if ($('capMotionSensBox')) $('capMotionSensBox').classList.toggle('hidden', !on);
}
// Prender el sensor (desde un toque: en iOS el permiso solo se puede pedir así). Si no hay permiso, queda el botón.
async function enableMotion(on) {
  const c = state.settings.capture;
  if (!on) {
    c.motionStart = false;
    save();
    updateMotionUi();
    if ($('capMotion')) $('capMotion').checked = false;
    return;
  }
  try {
    await askMotionPermission();
    c.motionStart = true;
    motionArmed = true;
  } catch (e) {
    c.motionStart = false;
    toast(`${e.message} Se graba con el botón.`, 5000);
  }
  save();
  updateMotionUi();
  if ($('capMotion')) $('capMotion').checked = c.motionStart;
}

let camOpen = false;
let camOpening = false; // (mientras se abre, otro pedido no abre una segunda cámara)
let camStream = null;
async function goRecord() {
  // El permiso del sensor tiene que pedirse antes de cualquier espera (iOS solo lo da dentro del toque).
  if (state.settings.capture.motionStart) askMotionPermission().catch((e) => { motionPaused = true; updateMotionUi(); toast(`${e.message} Se graba con el botón.`, 5000); });
  motionArmed = true;
  show('screen-record');
  updateMotionUi();
  $('renderCanvas').classList.add('hidden');
  $('cam').classList.remove('hidden');
  drawCamOverlay();
  $('recCenter').textContent = ''; $('recStatus').textContent = ''; $('recBar').classList.remove('on');
  $('btnShutter').disabled = true;
  if (camOpening) return;
  camOpening = true;
  try {
    const c = state.settings.capture;
    const { stream, settings } = await openCamera({ fps: c.fps, res: c.res, facing: c.facing });
    camStream = stream;
    const cam = $('cam');
    cam.srcObject = stream;
    await cam.play().catch(() => {});
    camOpen = true;
    const st = cameraSettings() || settings;
    $('camInfo').textContent = `Cámara: ${st.width || '?'}×${st.height || '?'} · ${st.frameRate ? Math.round(st.frameRate) : '?'} fps` + (flashMode() ? ' · 💡 flash ' + (flashMode() === 'on' ? 'fijo' : 'titila') : '');
    $('btnShutter').disabled = false;
  } catch (e) {
    console.error(e);
    toast('No se pudo abrir la cámara: ' + (e.message || e), 5000);
  } finally {
    camOpening = false;
  }
}
function stopCamera() { closeCamera(); camStream = null; camOpen = false; $('cam').srcObject = null; }

// Flash mientras graba: 'blink' (titila), 'on' (fijo) o null. Solo la cámara trasera tiene flash.
function flashMode() {
  const c = state.settings.capture;
  return c.facing !== 'user' && (c.flash === 'blink' || c.flash === 'on') ? c.flash : null;
}
// Lo que se anota en el video sobre el flash, para poder saber desde la galería qué pasó en ese teléfono.
function flashNote(run) {
  if (!run) return '';
  // (que el teléfono acepte los pedidos no asegura que la luz haya prendido: por eso se anota también qué dice la cámara)
  const cam = (run.hint ? ' · la cámara dice que tiene flash' : ' · la cámara no dice que tenga flash') + (run.changed ? ' · la cámara cambió de ' + run.before + ' a ' + run.after : '');
  if (!run.ok) return 'no anduvo: ' + (run.error || 'el teléfono no lo aceptó') + cam;
  return (run.mode === 'on' ? 'prendido fijo' : 'titiló, ' + run.ok + ' cambios') + (run.fails ? ', ' + run.fails + ' fallaron (' + run.error + ')' : '')
    + (run.skipped ? ', ' + run.skipped + ' salteados' : '') + (run.offOk === false ? ' · ⚠ no confirmó que se apagó' : '') + cam;
}
let flashWarned = false; // (si el flash no anda, se avisa una sola vez: no en cada video de la fiesta)

async function startCountdownAndRecord() {
  if (recording) return;
  setIdle(false);
  try { const ac = audioContext(); if (ac.state === 'suspended') ac.resume(); } catch (e) { /* */ }
  recording = true;
  stopRequested = false;
  cancelRequested = false;
  keepAwake(true);
  try {
    await countdownAndRecord();
  } finally {
    recording = false;
    capturing = false;
    stopRequested = false;
    cancelRequested = false;
    keepAwake(false);
  }
}
async function countdownAndRecord() {
  const s = state.settings;
  $('btnShutter').disabled = true;
  // Si todavía se está guardando el original del video anterior, se lo espera durante la cuenta regresiva (como mucho
  // 4 s más, con cuenta regresiva en 0): nunca deja al personal sin poder grabar.
  const origWait = state.origJob ? Promise.race([state.origJob, wait(8000)]) : null;
  const center = $('recCenter');
  center.classList.add('text');
  center.textContent = s.capture.readyText || '';
  const cancelled = () => { // (se tocó la ✕)
    if (!cancelRequested) return false;
    center.classList.remove('text'); center.textContent = ''; $('recBar').classList.remove('on'); $('recStatus').textContent = ''; $('btnShutter').disabled = false;
    toast('Grabación cancelada');
    return true;
  };
  await wait(s.capture.countdown > 0 ? 900 : 300);
  center.classList.remove('text');
  for (let n = s.capture.countdown; n > 0; n--) {
    if (cancelled()) return;
    center.textContent = String(n);
    beep(n === 1 ? 880 : 660, 0.12);
    await wait(1000);
  }
  center.textContent = '';
  if (cancelled()) return;
  if (origWait && state.origJob) { $('recStatus').textContent = 'Un momento…'; await Promise.race([origWait, wait(4000)]); } // (que no se pise con la grabación)
  $('recBar').classList.add('on');
  $('recStatus').textContent = 'GRABANDO';
  beep(1046, 0.25);
  let clip;
  stopRequested = false; // (lo que se apretó durante la cuenta regresiva no corta la grabación)
  capturing = true;
  // El flash va solo mientras graba de verdad (no en la cuenta regresiva ni al editar). Nada de esto se espera ni
  // puede tirar un error: si el flash falla o se cuelga, la grabación sigue igual. Se apaga al terminar de grabar y,
  // por las dudas, en cualquier salida (error, ✕, corte con el control).
  const flash = flashMode() ? startTorch(flashMode()) : null;
  state.lastFlash = flash;
  try {
    clip = await recordClip($('cam'), {
      seconds: s.capture.seconds, fps: s.capture.fps,
      shouldStop: () => stopRequested,
      onProgress: (p) => { $('recBarFill').style.width = `${p * 100}%`; },
      onStatus: (st) => { if (st === 'finalizing') { stopTorch(); $('recStatus').textContent = 'Guardando…'; } },
    });
  } catch (e) {
    console.error(e);
    toast('Error al grabar: ' + (e.message || e), 5000);
    $('recBar').classList.remove('on'); $('recStatus').textContent = ''; $('btnShutter').disabled = false;
    return;
  } finally { stopTorch(); }
  capturing = false;
  $('recBar').classList.remove('on');
  if (cancelled()) return;
  state.lastClip = clip;
  // Protección: lo grabado se guarda en el teléfono ANTES de editarlo. Si la app se cierra o se bloquea la pantalla
  // en medio de la edición, el video queda en Galería → Sin editar y se puede editar después.
  let rawId = null;
  $('recStatus').textContent = 'Guardando…';
  try { rawId = await saveRaw(clip); } catch (e) { console.warn('No se pudo guardar lo grabado antes de editar', e); }
  $('recStatus').textContent = '';
  await processClip(clip, 'record', { rawId, flash });
}
async function saveRaw(clip) {
  const id = db.uid();
  await db.put('videos', { id, created: Date.now(), kind: 'raw', name: videoName('sin_editar'), blob: clip.blob, size: clip.blob.size, duration: clip.seconds, fps: clip.fps, width: clip.width, height: clip.height, frames: clip.frames, ...eventNote() });
  return id;
}
// Mientras graba o edita, se le pide al teléfono que no apague la pantalla sola.
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on) { if (!wakeLock && navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen'); }
    else if (wakeLock) { const w = wakeLock; wakeLock = null; await w.release(); }
  } catch (e) { wakeLock = null; }
}

// from: 'record' (recién grabado), 'preview' (prueba, no se guarda) o 'edit' (un video de la galería o del teléfono).
async function processClip(clip, from, opts = {}) {
  state.resultFrom = from === 'edit' ? 'gallery' : from;
  keepAwake(true);
  const s = state.settings;
  // Mostrar el canvas de render en lugar de la cámara mientras se procesa.
  const canvas = $('renderCanvas');
  canvas.classList.remove('hidden');
  $('cam').classList.add('hidden');
  $('btnShutter').disabled = true;
  show('screen-record');
  const music = await pickMusic();
  const ctrl = new AbortController(); state.abort = ctrl;
  busy('Editando el video… 0%', 0, true);
  try {
    const res = await renderVideo({
      clip, settings: s, overlayImage: await getOverlayAssets(), endCard: await getEndCard(), music, nextMusic: musicFallback(), canvas, signal: ctrl.signal,
      onProgress: (p) => busy(`Editando el video… ${Math.round(p * 100)}%`, p, true),
    });
    state.lastResult = res;
    busy(false);
    if (music && !res.audio) console.warn('El video salió sin música:', res.audioError);
    let savedId = null;
    // El número que va a tener el video sin editar de este (el original achicado). Queda anotado en el editado, así
    // después se lo puede volver a editar sin tener que adivinar cuál era: "orig" en los recién grabados, y "from" en
    // los que se editan desde la galería (ese además marca al original como "✓ ya editado").
    const origId = from === 'record' || opts.rawId ? db.uid() : null;
    const flash = from === 'record' ? opts.flash : null;
    if (flash && flash.done) await Promise.race([flash.done, wait(3000)]);
    if (from === 'record' || from === 'edit') {
      try {
        savedId = db.uid();
        // (con el puente de Drive puesto, el video se sube solo y el resultado muestra su QR)
        var cloud = BETA && driveReady(s.output) ? { name: shareName(videoName('360')), event: s.profileName || s.eventName || 'Evento', done: false } : null;
        await db.put('videos', { id: savedId, created: Date.now(), kind: 'edited', cloud, name: videoName('360'), blob: res.blob, size: res.blob.size, duration: res.duration, ...audioNote(music, res), ...eventNote(), ...(flash ? { flash: flashNote(flash) } : {}), from: (opts.rawId && opts.srcId ? origId : opts.srcId) || null, ...(from === 'record' ? { orig: origId } : {}) });
      } catch (e) {
        console.warn(e);
        savedId = null;
        toast('No entra en la galería (poco espacio): el video igual se puede compartir. Borrá videos viejos en Galería.', 6000);
      }
    }
    if (savedId) saveThumb(savedId, res.thumb);
    showResult(res, music); touch(); // (el tiempo para cerrarlo solo se cuenta desde que aparece el resultado)
    if (savedId) { state.viewing.id = savedId; state.viewing.kind = 'edited'; if (cloud) { state.viewing.cloud = cloud; showQr(); pumpUploads(); } }
    if (from === 'edit') { state.viewing.id = savedId; state.viewing.kind = 'edited'; $('resultInfo').textContent = savedId ? '✓ Editado y guardado en la Galería' : ''; }
    // (si la canción elegida no entró en el video, se avisa: antes salía mudo sin decir nada)
    if (music && !res.audio) $('resultInfo').textContent = '⚠ Este video salió sin música' + (res.audioError ? ': ' + res.audioError : '') + '. Probá con otra canción (MP3 o M4A).';
    if (flash && !flash.ok && !flashWarned) { flashWarned = true; toast('💡 El flash no anduvo en este teléfono. El video se grabó bien igual.', 6000); }
    if (from === 'record' || opts.rawId) keepOriginal(clip, opts.rawId, origId, opts.rawRec || null, res.thumbClean);
    if (from === 'record' && s.output.autoShare) shareBlob(res.blob, videoName('360') + '.mp4', { auto: true });
  } catch (e) {
    busy(false);
    const cancel = e && e.name === 'AbortError';
    if (cancel) toast('Edición cancelada');
    else { console.error(e); toast(opts.rawId ? 'No se pudo editar. El video quedó guardado en Galería → Sin editar.' : 'Error al editar: ' + (e.message || e), 7000); }
    // (si se canceló a propósito un video recién grabado, se descarta; si falló, lo grabado queda guardado)
    if (cancel && from === 'record' && opts.rawId) db.del('videos', opts.rawId).catch(() => {});
    if (from === 'record') { canvas.classList.add('hidden'); $('cam').classList.remove('hidden'); $('btnShutter').disabled = false; }
    else if (from === 'edit') { renderGallery(); show('screen-gallery'); }
    else show('screen-settings');
  } finally { state.abort = null; if (!recording) keepAwake(false); }
}

// Lo que se anota en cada video editado sobre su música: qué canción era y si de verdad quedó en el video. Así, si un
// evento sale mudo, la galería dice cuáles y por qué (audio: true = con música, false = la canción falló, null = no
// había ninguna canción prendida).
// Si la música entró recién en un segundo intento o con otra canción, también queda anotado (audioRetry): así el
// teléfono cuenta solo qué canción falló y por qué, aunque el video haya salido bien.
function audioNote(music, res) {
  const tries = (music && res.audioTries) || [];
  const used = (res.audio && res.audioName) || (music ? music.name : '');
  const retry = res.audio && tries.length ? (used !== tries[0].name ? 'falló “' + tries[0].name + '”: ' + tries[0].why + '; se puso otra canción' : 'la primera vez falló: ' + tries[0].why + '; salió en el ' + (tries.length + 1) + 'º intento') : '';
  return { music: used, audio: music ? !!res.audio : null, audioError: music && !res.audio ? res.audioError || 'no se pudo poner la canción' : '', audioPath: (music && res.audioPath) || '', ...(retry ? { audioRetry: retry } : {}) };
}
// De qué evento es un video: el nombre del evento y el texto que tenía puesto cuando se grabó. Es lo que separa bien
// un evento de otro en la galería (la hora sola no alcanza: dos eventos pueden estar a 20 minutos, y un mismo evento
// puede tener una pausa larga).
function eventNote() {
  const s = state.settings, o = s.overlay || {};
  return { event: s.eventName || '', label: o.textOn ? String(o.text || '').trim().replace(/\s*\n\s*/g, ' ').slice(0, 60) : '' };
}
// La miniatura de cada video va aparte (en "assets", con kind 'thumb'), para no tener que volver a escribir el video
// entero cuando se le agrega. Las que quedan de videos borrados se limpian al abrir la galería.
function saveThumb(vid, blob) {
  if (!vid || !blob) return Promise.resolve();
  if (thumbUrls.has(vid)) { URL.revokeObjectURL(thumbUrls.get(vid)); thumbUrls.delete(vid); }
  galThumbs.set(vid, blob);
  return db.put('assets', { id: 'thumb:' + vid, kind: 'thumb', vid, blob, created: Date.now() }).catch(() => {});
}
function audioLabel(v) {
  if (v.kind !== 'edited' || v.audio === undefined) return '';
  if (v.audio === true) return '🎵 ' + v.music + (v.audioPath ? ' (' + v.audioPath + ')' : '') + (v.audioRetry ? ' · ⚠ ' + v.audioRetry : '');
  return '🔇 sin música: ' + (v.audio === null ? 'no había ninguna canción prendida' : v.audioError || 'la canción falló');
}
function videoName(prefix) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const ev = (state.settings.eventName || 'evento').replace(/[^\w\-áéíóúñ ]/gi, '').trim().replace(/\s+/g, '_').slice(0, 30);
  return `${prefix}_${ev}_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function lowSpace() { const u = await db.usage().catch(() => null); return !!(u && u.quota && (u.usage || 0) / u.quota > 0.8); }
// El video sin editar se guarda siempre, achicado, mientras se mira el resultado (no hace esperar a nadie).
// rawId: lo grabado tal cual, que se guardó antes de editar (pesa mucho). Cuando el original achicado queda
// guardado, ese se borra; si achicarlo falla, se conserva.
// keep: lo grabado que se está reemplazando, si viene de antes (un "sin terminar" que se edita después): el original
// conserva su fecha y su evento, así en la galería sigue con los videos de su fiesta y no salta al día de hoy.
function keepOriginal(clip, rawId = null, origId = null, keep = null, thumb = null) {
  const name = keep && keep.name ? String(keep.name).replace(/^sin_editar/, 'original') : videoName('original');
  const note = keep ? (keep.event !== undefined ? { event: keep.event, label: keep.label || '' } : {}) : eventNote();
  const job = (async () => {
    try {
      if (await lowSpace()) { if (rawId) await db.del('videos', rawId); return; } // (queda poco lugar: primero los videos editados)
      const orig = await compressClip(clip.blob, { mbps: state.settings.output.originalMbps, res: state.settings.output.res });
      const oid = origId || db.uid();
      await db.put('videos', { id: oid, created: (keep && keep.created) || Date.now(), kind: 'original', name, blob: orig, size: orig.size, duration: clip.seconds, ...note });
      await saveThumb(oid, thumb);
      if (rawId) await db.del('videos', rawId);
    } catch (e) { console.warn('No se pudo guardar el original', e); }
  })();
  state.origJob = job;
  job.finally(() => { if (state.origJob === job) state.origJob = null; if ($('screen-gallery').classList.contains('active') && !selecting) renderGallery(); });
  return job;
}

function showResult(res, music) {
  const from = state.resultFrom;
  state.viewing = { blob: res.blob, name: res.name || videoName('360'), id: null };
  $('btnResultDelete').classList.toggle('hidden', from !== 'gallery');
  $('btnAgain').classList.toggle('hidden', from !== 'record');
  $('btnEditThis').classList.add('hidden');
  $('qrBox').classList.add('hidden'); $('waPanel').classList.add('hidden');
  $('btnWa').classList.toggle('hidden', !BETA || !state.settings.output.waOn || from === 'preview');
  const v = $('resultVideo');
  if (v.src) URL.revokeObjectURL(v.src);
  v.src = URL.createObjectURL(res.blob);
  v.play().catch(() => {});
  const info = $('resultInfo');
  // (los datos técnicos quedan para las pruebas y para mirar con el dedo apretado; al personal no le sirven)
  info.dataset.tech = fmtSec(res.duration) + ' · ' + res.width + '×' + res.height + ' · ' + fmtBytes(res.blob.size) + (music && res.audio !== false ? ' · 🎵 ' + (res.audioName || music.name) + (res.audioTries && res.audioTries.length ? ' (después de ' + res.audioTries.length + (res.audioTries.length === 1 ? ' intento fallido)' : ' intentos fallidos)') : '') : ' · sin música' + (music ? ' (falló ' + music.name + ')' : '')) + (res.beats ? ' · al ritmo (' + Math.round(res.beats.bpm) + ' BPM)' : '');
  info.title = info.dataset.tech;
  info.textContent = from === 'record' ? '✓ Ya quedó guardado en la Galería' : from === 'preview' ? 'Prueba de ' + fmtSec(res.duration) + ' · este video no se guarda' : '';
  show('screen-result');
}

// auto: se llama sola (sin toque). Si el iPhone no deja compartir sin un toque, se resalta el botón en vez de descargar.
async function shareBlob(blob, name, { auto = false, button = 'btnShare' } = {}) {
  const file = new File([blob], name, { type: 'video/mp4' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { sharing = true; await navigator.share({ files: [file], title: name }); sharing = false; touch(); return true; } catch (e) {
      sharing = false; touch();
      if (e.name === 'AbortError') return false;
      if (e.name === 'NotAllowedError') {
        const b = $(button);
        if (b) { b.classList.remove('pulse'); void b.offsetWidth; b.classList.add('pulse'); }
        toast('Listo: tocá el botón para compartir o guardar el video', 4000);
        return false;
      }
      console.warn(e);
    }
  }
  if (auto) return false;
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  toast('Se descargó el archivo (en iPhone: Archivos → Descargas → compartir → Guardar video).', 5000);
  return true;
}

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
function beep(freq, dur) {
  try {
    const ac = audioContext(); if (ac.state === 'suspended') ac.resume();
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.value = freq; g.gain.value = 0.15; o.connect(g).connect(ac.destination);
    o.start(); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur); o.stop(ac.currentTime + dur);
  } catch (e) { /* sin sonido */ }
}

// ---------- música ----------
// El archivo de cada canción se guarda UNA sola vez, cuando entra, y no se vuelve a escribir. Lo que después cambia
// (si está prendida, sus puntos, su onda) va en una ficha aparte, chiquita ('meta:' + id). Antes, cada vez que se
// prendía o apagaba una canción o se le movía un punto, se guardaba de nuevo la canción entera tal como había salido
// de la memoria del teléfono. En el iPhone eso puede dejar el archivo ilegible (hay un error de Safari informado así,
// WebKit 235687, visto en iOS 13 a 15 y todavía abierto); si pasa, esa canción no entra en los videos. No está
// confirmado que sea lo que pasó en los teléfonos del dueño: se cambió porque no cuesta nada y saca el riesgo.
const TRACK_STATE = ['enabled', 'start', 'sel', 'points', 'peaks'];
function saveTrack(t) {
  const m = { id: 'meta:' + t.id, kind: 'musicmeta', track: t.id };
  for (const k of TRACK_STATE) if (t[k] !== undefined) m[k] = t[k];
  return db.put('assets', m);
}
async function delTrack(id) { await db.del('assets', id); await db.del('assets', 'meta:' + id).catch(() => {}); }
// Las canciones guardadas, cada una con lo último que dice su ficha.
async function readTracks() {
  const [songs, metas] = await Promise.all([db.byKind('music'), db.byKind('musicmeta')]);
  const by = new Map(metas.map((m) => [m.track, m]));
  for (const t of songs) { const m = by.get(t.id); if (m) for (const k of TRACK_STATE) if (m[k] !== undefined) t[k] = m[k]; }
  return songs;
}
async function loadTracks() {
  state.tracks = (await readTracks()).sort((a, b) => (a.created || 0) - (b.created || 0));
}
// Cada canción tiene varios puntos fuertes (hasta 4) desde donde puede sonar: así 5 canciones dan unas 20 opciones.
const MAX_POINTS = 4;
function fmtClock(sec) { sec = Math.max(0, Math.round(sec)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
function trackPoints(t) { return Array.isArray(t.points) && t.points.length ? t.points : [{ t: t.start || 0 }]; }
// Busca los puntos de una canción que todavía no los tiene (las cortas, ya recortadas, tienen uno solo: su inicio).
async function ensurePoints(t, decoded, force = false) {
  if (!force && Array.isArray(t.points) && t.points.length) return t.points;
  const need = windowLength();
  let pts = [t.start || 0];
  if ((t.duration || 0) >= need + 10) {
    try {
      const d = decoded || await decodeAudio(t.blob);
      pts = findHighlights(d.getChannelData(0), d.sampleRate, { need, max: MAX_POINTS });
      // (si el dueño ya había elegido a mano desde dónde suena, ese punto se conserva)
      if (!force && (t.start || 0) > 0.5 && !pts.some((x) => Math.abs(x - t.start) < 3)) pts = [t.start, ...pts].slice(0, MAX_POINTS).sort((a, b) => a - b);
    } catch (e) { console.warn('puntos de la canción', e); }
  }
  t.points = pts.map((x) => ({ t: x }));
  t.sel = Math.max(0, t.points.findIndex((x) => Math.abs(x.t - (t.start || 0)) < 0.01));
  t.start = t.points[t.sel].t;
  try { await saveTrack(t); } catch (e) { /* */ }
  return t.points;
}
// Para cada video: una canción y uno de sus puntos, al azar pero sin repetir hasta haber usado todos, y sin poner
// la misma canción dos veces seguidas si hay otra.
async function pickMusic() {
  const on = state.tracks.filter(t => t.enabled !== false);
  if (!on.length) return null;
  const opts = on.flatMap((t) => trackPoints(t).map((pt, i) => ({ key: t.id + '@' + i, song: t.group || t.id, t, start: pt.t })));
  let bag = [];
  try { bag = JSON.parse(localStorage.getItem('booth360.musicBag') || '[]'); } catch (e) { /* */ }
  bag = bag.filter((k) => opts.some((o) => o.key === k));
  if (!bag.length) { bag = opts.map((o) => o.key); for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; } }
  const last = localStorage.getItem('booth360.musicLast');
  let i = bag.findIndex((k) => opts.find((o) => o.key === k).song !== last);
  if (i < 0) i = 0;
  const key = bag.splice(i, 1)[0];
  const o = opts.find((x) => x.key === key);
  try { localStorage.setItem('booth360.musicBag', JSON.stringify(bag)); localStorage.setItem('booth360.musicLast', o.song); } catch (e) { /* */ }
  return { id: o.t.id, blob: o.t.blob, start: o.start, name: o.t.name, duration: o.t.duration || 0 };
}
// Si la canción elegida falla al armar el video. Primero se la vuelve a traer del teléfono: la que está en memoria
// quedó "en la mano" desde que se abrió la app y puede haber dejado de servir (pasa en el iPhone después de horas).
// Si tampoco sale, se prueba con otra canción prendida, también recién traída: un video con otra canción es mejor que
// uno mudo. Devuelve una función para un video: recibe la canción que falló y da la siguiente opción (o null).
function musicFallback() {
  const tried = new Set(); let again = false;
  const fresh = async (t) => { try { return (await db.get('assets', t.id)) || null; } catch (e) { console.warn('No se pudo volver a traer la canción', e); return null; } };
  return async (m) => {
    if (m.id) tried.add(m.id);
    if (!again && m.id) {
      again = true;
      const t = await fresh(m);
      if (t && t.blob) {
        const i = state.tracks.findIndex((x) => x.id === t.id);
        if (i >= 0) state.tracks[i].blob = t.blob; // (los próximos videos ya usan la recién traída)
        return { ...m, blob: t.blob };
      }
    }
    const otras = state.tracks.filter((t) => t.enabled !== false && !tried.has(t.id));
    if (!otras.length) return null;
    const o = otras[Math.floor(Math.random() * otras.length)];
    const t = (await fresh(o)) || o;
    if (t.blob && t !== o) o.blob = t.blob;
    const pts = trackPoints(o);
    return { id: o.id, blob: t.blob || o.blob, start: pts[Math.floor(Math.random() * pts.length)].t, name: o.name, duration: o.duration || 0 };
  };
}

async function addMusicFiles(files) {
  for (const f of files) if (await isMusicPack(f)) return importMusicPack(f);
  const ev = files.find((f) => /\.evento360$/i.test(f.name));
  if (ev) return importEventFile(ev); // (si eligen acá el archivo del evento, se importa igual)
  for (const f of files) {
    busy(`Analizando ${f.name}…`);
    let duration = 0;
    let d0 = null;
    try { d0 = await decodeAudio(f); duration = d0.duration; } catch (e) { busy(false); toast(`No se pudo leer ${f.name}`); continue; }
    const t = { id: db.uid(), kind: 'music', name: f.name.replace(/\.[^.]+$/, ''), blob: f, start: 0, enabled: true, duration, peaks: peaksOf(d0), created: Date.now() };
    await db.put('assets', t);
    busy(`Buscando los mejores puntos de ${f.name}…`);
    await ensurePoints(t, d0);
  }
  busy(false);
  await loadTracks();
  renderMusicList();
  save();
}

// ---------- todas las canciones de una vez (archivo .musica360 armado en la PC) ----------
// herramientas/armar-musica.js junta las canciones completas en UN archivo, con sus puntos fuertes y su forma de onda
// ya calculados. Acá se guardan en el teléfono: no toca el evento ni su configuración, no borra nada, saltea las
// canciones que ya están completas y apaga (sin borrar) los cortes viejos de esas mismas canciones.
// Formato: "B360MUS1" + largo del índice (uint32 LE) + índice JSON + las canciones una atrás de la otra. Se lee de a
// una canción (file.slice), sin cargar el archivo entero en memoria.
const PACK_MAGIC = 'B360MUS1';
// "Revisar que las canciones se lean bien": trae de nuevo cada canción prendida de la memoria del teléfono y le
// prepara el tramo que usaría un video, igual que al editar. Dice cuáles no se pueden leer y por qué; así se sabe
// antes del evento, y no cuando un video ya salió sin música.
async function checkSongs() {
  const on = state.tracks.filter((t) => t.enabled !== false);
  if (!on.length) { alert('No hay ninguna canción prendida: los videos van a salir sin música.'); return; }
  const need = windowLength() + 4, malas = [], enteras = [];
  let k = 0;
  for (const t of on) {
    busy('Revisando ' + t.name + '… (' + (++k) + ' de ' + on.length + ')', (k - 1) / on.length);
    try {
      const rec = await db.get('assets', t.id);
      if (!rec || !rec.blob) throw new Error('no está guardada en el teléfono');
      const pts = trackPoints(t), largo = (t.duration || 0) > need + 30;
      let d;
      try { d = (await decodeMusicWindow(rec.blob, pts[pts.length - 1].t, need, { whole: !largo })).decoded; }
      catch (e) { d = await decodeAudio(rec.blob); enteras.push(t.name); } // (no salió el tramo: ¿se lee entera?)
      if (isSilent(d)) throw new Error('se lee, pero está en silencio');
      t.blob = rec.blob; // (los próximos videos usan la recién traída)
    } catch (e) { malas.push('• ' + t.name + ': ' + (String((e && e.message) || '').slice(0, 80) || 'no se pudo leer')); }
  }
  busy(false);
  const nota = enteras.length ? '\n\n(' + (enteras.length === 1 ? '1 solo se pudo leer entera' : enteras.length + ' solo se pudieron leer enteras') + ', que es más pesado para el teléfono: ' + enteras.join(', ') + '.)' : '';
  if (!malas.length) alert((on.length === 1 ? 'La canción prendida se lee bien' : 'Las ' + on.length + ' canciones prendidas se leen bien') + ' en este teléfono.' + nota);
  else alert('⚠ ' + (malas.length === 1 ? 'Hay 1 canción que no se puede leer' : 'Hay ' + malas.length + ' canciones que no se pueden leer') + ' (de ' + on.length + ' prendidas):\n' + malas.join('\n') + '\n\nBorralas con 🗑 y traelas de nuevo (☁ Bajar mis canciones, o ＋ Agregar canción). Mientras tanto, si una falla al armar un video, la app pone otra.' + nota);
}
async function isMusicPack(file) {
  try {
    if (/\.musica360$/i.test(file.name)) return true;
    if (/\.(mp3|m4a|aac|wav|ogg|flac|evento360)$/i.test(file.name) || file.size < 12) return false;
    return String.fromCharCode(...new Uint8Array(await file.slice(0, 8).arrayBuffer())) === PACK_MAGIC;
  } catch (e) { return false; }
}
// El mismo tema aunque el nombre cambie un poco: sin "(Official Video)", sin "(2)" o "(35 s)" al final, sin signos.
const songKey = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[([][^)\]]*(official|oficial|video|letra|lyrics|audio)[^)\]]*[)\]]/g, '')
  .replace(/\(\s*\d+(\s*s)?\s*\)\s*$/, '').replace(/[^a-z0-9]+/g, '');
// Guarda en el teléfono las canciones de una lista (la del archivo .musica360 o la que se baja cifrada). `getBlob`
// trae el contenido de una canción y solo se llama para las que faltan.
async function addSongs(tracks, getBlob, verb) {
  const old = await readTracks();
  let added = 0, had = 0, cuts = 0, k = 0;
  try {
    for (const t of tracks) {
      const key = songKey(t.name), dur = +t.duration || 0;
      const same = old.filter((o) => songKey(o.name) === key || songKey(o.group) === key);
      k++;
      if (same.some((o) => Math.abs((o.duration || 0) - dur) < 2)) { had++; continue; } // ya está completa en este teléfono
      busy(verb + ' ' + t.name + '… (' + k + ' de ' + tracks.length + ')', (k - 1) / tracks.length);
      const blob = await getBlob(t);
      const points = (Array.isArray(t.points) && t.points.length ? t.points : [0]).map((x) => ({ t: Math.max(0, +x || 0) }));
      const rec = { id: db.uid(), kind: 'music', name: t.name, group: t.name, blob, start: points[0].t, sel: 0, points, enabled: true, duration: dur, created: Date.now() + k };
      if (Array.isArray(t.peaks) && t.peaks.length) rec.peaks = t.peaks;
      await db.put('assets', rec);
      added++;
      for (const o of same) if (o.enabled !== false) { await saveTrack({ ...o, enabled: false }); cuts++; }
    }
  } finally {
    // (si se corta por la mitad, las que ya entraron quedan y se ven)
    busy(false);
    if (added || cuts) { await loadTracks(); renderMusicList(); save(); }
  }
  alert((added ? (added === 1 ? 'Se agregó 1 canción completa.' : 'Se agregaron ' + added + ' canciones completas.') : 'No había canciones nuevas.') +
    (had ? ' ' + (had === 1 ? '1 ya estaba' : had + ' ya estaban') + ' en este teléfono.' : '') +
    (cuts ? (cuts === 1 ? ' Se apagó 1 corte viejo' : ' Se apagaron ' + cuts + ' cortes viejos') + ' de esas canciones (siguen guardados: los podés borrar con 🗑).' : ''));
}
// "Bajar mis canciones": las canciones cifradas publicadas al lado de la app (js/musica.js). La clave se pide una
// sola vez en cada teléfono; si no es la correcta no se guarda y no se baja nada.
async function downloadSongs() {
  let pass = savedMusicKey();
  const asked = !pass;
  if (!pass) {
    pass = normKey(prompt('Escribí o pegá la clave de tus canciones.\nSe pide una sola vez en este teléfono.') || '');
    if (!pass) return;
  }
  try {
    busy('Buscando tus canciones…');
    const { key, tracks } = await openMusicIndex(pass);
    if (asked) saveMusicKey(pass);
    await addSongs(tracks, (t) => fetchSong(key, t), 'Bajando');
  } catch (e) {
    console.error(e);
    busy(false);
    if (e && e.code === 'clave') { saveMusicKey(''); toast(asked ? 'Esa clave no es la correcta. Revisala y probá de nuevo.' : 'La clave guardada en este teléfono ya no sirve (se cambió). Tocá de nuevo y escribí la nueva.', 8000); }
    else toast('No se pudieron bajar las canciones: ' + (e && e.name === 'QuotaExceededError' ? 'no hay espacio en el teléfono' : (e && e.message) || e), 7000);
  }
}
async function importMusicPack(file) {
  try {
    busy('Leyendo el archivo de canciones…');
    const bad = 'Ese archivo no es de canciones de Booth 360';
    if (file.size < 12) throw new Error(bad);
    const head = new DataView(await file.slice(0, 12).arrayBuffer());
    let magic = ''; for (let i = 0; i < 8; i++) magic += String.fromCharCode(head.getUint8(i));
    if (magic !== PACK_MAGIC) throw new Error(bad);
    const n = head.getUint32(8, true);
    if (12 + n > file.size) throw new Error('El archivo está incompleto: se cortó al copiarlo o al mandarlo');
    let idx = null;
    try { idx = JSON.parse(await file.slice(12, 12 + n).text()); } catch (e) { /* */ }
    if (!idx || idx.format !== 'booth360-musica' || !Array.isArray(idx.tracks) || !idx.tracks.length) throw new Error(bad);
    if (12 + n + idx.tracks.reduce((a, t) => a + (+t.size || 0), 0) > file.size) throw new Error('El archivo está incompleto: se cortó al copiarlo o al mandarlo');
    let off = 12 + n;
    const at = new Map();
    for (const t of idx.tracks) { at.set(t, off); off += +t.size || 0; }
    await addSongs(idx.tracks, async (t) => new Blob([await file.slice(at.get(t), at.get(t) + (+t.size || 0)).arrayBuffer()], { type: t.mime || 'audio/mpeg' }), 'Guardando');
  } catch (e) {
    console.error(e);
    busy(false);
    toast('No se pudieron traer las canciones: ' + (e && e.name === 'QuotaExceededError' ? 'no hay espacio en el teléfono' : (e && e.message) || e), 7000);
  }
}

function windowLength() { return Math.max(1, finalDuration(state.settings.timeline, state.settings.capture.seconds)); }

function renderMusicList() {
  const list = $('musicList');
  list.innerHTML = '';
  if (!state.tracks.length) { list.innerHTML = '<p class="warnText small">Todavía no hay canciones: tocá “Agregar canción” y elegí un MP3 o M4A guardado en Archivos.</p>'; return; }
  for (const t of state.tracks) {
    const el = document.createElement('div'); el.className = 'track';
    el.innerHTML = '<div class="hdr"><label class="switch" title="Usar esta canción"><input type="checkbox" class="en" ' + (t.enabled !== false ? 'checked' : '') + '></label><div class="name">' + escapeHtml(t.name) + '</div>' +
      '<button class="btn small play">▶</button><button class="btn small danger del">🗑</button></div>' +
      '<canvas class="wave" width="600" height="56"></canvas>' +
      '<div class="chips pts"></div>' +
      '<div class="foot"><span class="pos"></span><input type="range" class="start" min="0" max="' + Math.max(0, (t.duration || 0) - windowLength()).toFixed(1) + '" step="0.1" value="' + (t.start || 0) + '"></div>' +
      '<div class="ptbtns"><button class="btn small add">＋ Otro punto</button><button class="btn small tertiary find">✨ Buscar los mejores</button><button class="btn small danger rm">🗑 Quitar punto</button></div>';
    list.appendChild(el);
    const wave = el.querySelector('.wave'), startIn = el.querySelector('.start'), pos = el.querySelector('.pos'), chipBox = el.querySelector('.pts');
    const own = () => { if (!Array.isArray(t.points) || !t.points.length) t.points = [{ t: t.start || 0 }]; return t.points; };
    const cur = () => Math.max(0, Math.min(trackPoints(t).length - 1, t.sel || 0));
    let saveT = null;
    const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => saveTrack(t).catch(() => {}), 600); };
    const chipsDraw = () => {
      const pts = trackPoints(t);
      chipBox.innerHTML = '';
      pts.forEach((pt, i) => { const b = document.createElement('button'); b.className = 'chip' + (i === cur() ? ' on' : ''); b.textContent = 'Punto ' + (i + 1) + ' · ' + fmtClock(pt.t); b.onclick = () => { t.sel = i; t.start = pt.t; startIn.value = pt.t; draw(); persist(); previewTrack(t, el.querySelector('.play'), true); }; chipBox.appendChild(b); });
      el.querySelector('.rm').classList.toggle('hidden', pts.length < 2);
      el.querySelector('.add').classList.toggle('hidden', pts.length >= 6 || (t.duration || 0) < windowLength() + 10);
      el.querySelector('.find').classList.toggle('hidden', (t.duration || 0) < windowLength() + 10);
    };
    const draw = async () => {
      const peaks = await getPeaks(t);
      const ctx = wave.getContext('2d'); const W = wave.width, H = wave.height;
      ctx.clearRect(0, 0, W, H);
      const winLen = windowLength(); const dur = t.duration || 1;
      const pts = trackPoints(t), at = pts[cur()].t;
      const x0 = at / dur * W, x1 = Math.min(W, (at + winLen) / dur * W);
      ctx.fillStyle = '#2dd4bf33'; ctx.fillRect(x0, 0, x1 - x0, H);
      for (let i = 0; i < peaks.length; i++) {
        const x = i / peaks.length * W; const h = Math.max(1, peaks[i] * (H - 4));
        ctx.fillStyle = x >= x0 && x <= x1 ? '#2dd4bf' : '#5c5c70';
        ctx.fillRect(x, (H - h) / 2, Math.max(1, W / peaks.length - 0.5), h);
      }
      // una marca por punto (la del elegido, más gruesa)
      pts.forEach((pt, i) => { const x = pt.t / dur * W; ctx.fillStyle = '#ffffff'; ctx.fillRect(x - (i === cur() ? 2 : 1), 0, i === cur() ? 4 : 2, H); ctx.font = '700 15px system-ui, sans-serif'; ctx.fillText(String(i + 1), x + 5, 14); });
      pos.textContent = 'Punto ' + (cur() + 1) + ' de ' + pts.length + ' · suena desde ' + fmtClock(at) + ' · usa ' + fmtSec(winLen) + ' de ' + fmtClock(dur);
      chipsDraw();
    };
    draw();
    const setStart = (v) => { const pts = own(); const pt = pts[cur()]; pt.t = Math.max(0, Math.min(v, Math.max(0, (t.duration || 0) - 1))); t.start = pt.t; startIn.value = pt.t; draw(); persist(); };
    startIn.addEventListener('input', () => setStart(+startIn.value));
    // Tocar/arrastrar sobre la onda mueve el punto elegido.
    const fromPointer = (ev) => { const r = wave.getBoundingClientRect(); const x = (ev.clientX - r.left) / r.width; setStart(Math.max(0, x * (t.duration || 0) - windowLength() / 2)); };
    let dragging = false;
    wave.addEventListener('pointerdown', (ev) => { dragging = true; wave.setPointerCapture(ev.pointerId); fromPointer(ev); });
    wave.addEventListener('pointermove', (ev) => { if (dragging) fromPointer(ev); });
    wave.addEventListener('pointerup', () => { dragging = false; });
    el.querySelector('.add').onclick = () => { // (el punto nuevo cae en el hueco más grande entre los que hay)
      const pts = own(); const end = Math.max(0, (t.duration || 0) - windowLength() - 3);
      const marks = [0, ...pts.map((x) => x.t).sort((a, b) => a - b), end];
      let best = 0, at = end / 2;
      for (let i = 1; i < marks.length; i++) if (marks[i] - marks[i - 1] > best) { best = marks[i] - marks[i - 1]; at = (marks[i] + marks[i - 1]) / 2; }
      pts.push({ t: +at.toFixed(1) }); pts.sort((a, b) => a.t - b.t);
      t.sel = pts.findIndex((x) => x.t === +at.toFixed(1)); t.start = pts[t.sel].t; startIn.value = t.start;
      draw(); persist(); renderSummary();
      toast('Punto nuevo: movelo sobre la onda y escuchalo con ▶');
    };
    el.querySelector('.rm').onclick = () => { const pts = own(); if (pts.length < 2) return; pts.splice(cur(), 1); t.sel = 0; t.start = pts[0].t; startIn.value = t.start; draw(); persist(); renderSummary(); };
    el.querySelector('.find').onclick = async () => {
      busy('Buscando los mejores puntos…');
      await ensurePoints(t, null, true);
      busy(false); startIn.value = t.start; draw(); renderSummary();
      toast(t.points.length === 1 ? 'Encontré 1 punto' : 'Encontré ' + t.points.length + ' puntos');
    };
    el.querySelector('.en').addEventListener('change', async (ev) => { t.enabled = ev.target.checked; await saveTrack(t); save(); });
    el.querySelector('.del').addEventListener('click', async () => { if (!confirm('¿Borrar “' + t.name + '”?')) return; await delTrack(t.id); await loadTracks(); renderMusicList(); save(); });
    el.querySelector('.play').addEventListener('click', (ev) => previewTrack(t, ev.currentTarget));
  }
}
// Solo se guarda la forma de onda (antes quedaba cada canción entera decodificada en memoria: ~80 MB por canción,
// y el iPhone cerraba la app). Se guarda la promesa: dos dibujos a la vez no decodifican dos veces.
// La forma de onda queda guardada con la canción (y las del archivo de la PC ya la traen): se calcula una sola vez.
// Las que faltan se decodifican de a una, no todas juntas: con 8 canciones completas a la vez el iPhone se queda sin memoria.
const peaksOf = (d) => Array.from(waveformPeaks(d, 240), (v) => +v.toFixed(3));
let peaksQueue = Promise.resolve();
async function getPeaks(t) {
  if (Array.isArray(t.peaks) && t.peaks.length) return t.peaks;
  if (!state.decodedCache.has(t.id)) {
    const job = (peaksQueue = peaksQueue.catch(() => {}).then(() => decodeAudio(t.blob)).then(async (d) => {
      const had = Array.isArray(t.points) && t.points.length;
      t.peaks = peaksOf(d);
      await ensurePoints(t, d);
      if (had) { try { await saveTrack(t); } catch (e) { /* */ } } else renderSummary();
      return t.peaks;
    }));
    state.decodedCache.set(t.id, job);
    job.catch(() => state.decodedCache.delete(t.id));
  }
  return state.decodedCache.get(t.id);
}
// Escuchar una canción desde el punto elegido. Se reproduce con un <audio> y no con Web Audio: arranca al instante,
// no hay que decodificar la canción entera y suena aunque el iPhone esté con el interruptor de silencio puesto
// (Web Audio se calla con ese interruptor: por eso antes "no se escuchaban" las canciones). Si el <audio> no puede
// con el archivo, se usa la forma anterior.
function stopPreview() {
  const p = state.previewPlayer; if (!p) return;
  state.previewPlayer = null;
  clearTimeout(p.timer);
  try { if (p.audio) { p.audio.pause(); p.audio.removeAttribute('src'); p.audio.load(); } } catch (e) { /* */ }
  try { if (p.src) p.src.stop(); } catch (e) { /* */ }
  if (p.url) URL.revokeObjectURL(p.url);
  p.btn.textContent = '▶';
}
// (los archivos elegidos desde "Archivos" del iPhone a veces llegan sin tipo, y el <audio> lo necesita)
function audioBlob(blob) {
  if (/^audio\//.test(blob.type || '')) return blob;
  const ext = (/\.([a-z0-9]+)$/i.exec(blob.name || '') || [])[1] || '';
  const type = { m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac' }[ext.toLowerCase()] || 'audio/mpeg';
  return new Blob([blob], { type });
}
function previewTrack(t, btn, restart = false) {
  const same = !restart && state.previewPlayer && state.previewPlayer.id === t.id;
  stopPreview();
  if (same) return;
  const from = t.start || 0, secs = windowLength();
  const audio = new Audio();
  const p = { audio, btn, id: t.id, url: null, timer: null, src: null };
  state.previewPlayer = p;
  btn.textContent = '■';
  const mine = () => state.previewPlayer === p;
  const finish = () => { if (mine()) stopPreview(); };
  // (forma anterior, por si el <audio> no puede con el archivo)
  const fallback = async (why) => {
    if (!mine() || p.src) return;
    console.warn('Escuchar con <audio> no anduvo, se usa Web Audio:', why);
    try {
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* */ }
      const ac = audioContext(); if (ac.state === 'suspended') await ac.resume();
      const decoded = await decodeAudio(t.blob);
      if (!mine()) return;
      const src = ac.createBufferSource(); src.buffer = decoded; src.connect(ac.destination);
      src.onended = finish; p.src = src; src.start(0, from, secs);
    } catch (e) { console.warn(e); if (mine()) { stopPreview(); toast('No se pudo reproducir “' + t.name + '”'); } }
  };
  audio.preload = 'auto';
  audio.addEventListener('loadedmetadata', () => { try { if (from > 0.05) audio.currentTime = from; } catch (e) { /* */ } }, { once: true });
  audio.addEventListener('playing', () => { clearTimeout(p.timer); p.timer = setTimeout(finish, secs * 1000); }, { once: true });
  audio.addEventListener('ended', finish);
  audio.addEventListener('error', () => fallback('error del reproductor'));
  // (play() va en el mismo toque: el iPhone no deja arrancar sonido si se espera algo antes)
  p.url = URL.createObjectURL(audioBlob(t.blob)); audio.src = p.url;
  const pr = audio.play();
  if (pr && pr.catch) pr.catch((e) => { if (e && e.name === 'AbortError') return; fallback(e && e.name); });
}
window.__boothPreviewAudio = () => (state.previewPlayer && state.previewPlayer.audio) || null;

// ---------- placa final ----------
async function getEndCard() {
  const e = state.settings.endCard;
  if (!e || !e.enabled || !e.imageId) return null;
  if (!state.endCardImage || state.endCardImage.id !== e.imageId) {
    const a = await db.get('assets', e.imageId);
    if (!a) return null;
    const bmp = await createImageBitmap(a.blob);
    if (state.endCardImage) { try { state.endCardImage.bmp.close(); } catch (err) { /* */ } }
    state.endCardImage = { id: e.imageId, bmp };
  }
  return { image: state.endCardImage.bmp, seconds: +e.seconds || 2 };
}

// ---------- perfiles del evento ----------
// Toda la configuración (texto, imagen, placa final, música, velocidades, efectos, salida) guardada con un nombre,
// para preparar los eventos antes y cambiar de uno a otro con un toque. Las canciones son las mismas para todos.
const PKEY = 'booth360.profiles.v1';
function loadProfiles() { try { return JSON.parse(localStorage.getItem(PKEY) || '{}') || {}; } catch (e) { return {}; } }
function storeProfiles(p) { localStorage.setItem(PKEY, JSON.stringify(p)); }
const profileNames = () => Object.keys(loadProfiles()).sort((a, b) => a.localeCompare(b, 'es'));
// ¿Otro evento usa esta imagen? (el evento elegido no cuenta: es justo el que se está cambiando)
function assetInProfiles(id) {
  if (!id) return false;
  const cur = state.settings.profileName;
  return Object.entries(loadProfiles()).some(([n, p]) => n !== cur && ((p.overlay && (p.overlay.imageId === id || (p.overlay.stickers || []).some((st) => st.assetId === id))) || (p.endCard && p.endCard.imageId === id)));
}
// Los cambios se guardan solos en el evento elegido (antes había que acordarse de tocar "Guardar").
function syncProfile() {
  const n = state.settings.profileName;
  if (!n) return;
  const p = loadProfiles();
  const snap = structuredClone(state.settings);
  delete snap.profileName;
  p[n] = snap;
  try { storeProfiles(p); } catch (e) { console.warn(e); }
}
// Siempre hay un evento elegido: lo que estaba configurado sin guardar pasa a ser un evento con su nombre.
function ensureProfile() {
  const s = state.settings;
  const p = loadProfiles();
  if (s.profileName && p[s.profileName]) return;
  let name = (s.eventName || '').trim() || 'Mi evento 360';
  if (p[name]) { let i = 2; while (p[name + ' ' + i]) i++; name = name + ' ' + i; }
  s.profileName = name; s.eventName = name;
  saveSettings(s); syncProfile();
}
function renderProfileOptions() {
  const sel = $('profileSel');
  sel.innerHTML = profileNames().map((n) => '<option value="' + escapeHtml(n) + '">' + escapeHtml(n) + '</option>').join('');
  sel.value = state.settings.profileName || '';
  $('profileSelBox').classList.toggle('hidden', sel.options.length < 2); // (con un solo evento no hay nada que elegir)
}
function renderProfiles() { renderProfileOptions(); $('eventName').value = state.settings.profileName || ''; }
function switchToProfile(name) {
  const snap = loadProfiles()[name];
  if (!snap) return;
  replaceSettings({ ...structuredClone(snap), profileName: name });
  location.reload(); // (vuelve a armar todo con ese evento)
}
// Evento armado en la PC (archivo .evento360): trae la configuración del evento y sus canciones ya cortadas. Al
// importarlo se guardan las canciones en el teléfono, se crea el evento con ese nombre y queda elegido.
// Lo que el archivo no trae (velocidades, efectos, arranque, cierre con logo) se copia del evento que estaba elegido.
// { format: 'booth360-evento', name, settings: {...}, onlyTheseTracks, tracks: [{ name, start, duration, mime, data (base64) }] }
async function importEventFile(file) {
  if (await isMusicPack(file)) return importMusicPack(file); // (si eligen acá el archivo de canciones, se importa igual)
  let pkg;
  try { pkg = JSON.parse(await file.text()); } catch (e) { toast('Ese archivo no es un evento de Booth 360'); return; }
  if (!pkg || pkg.format !== 'booth360-evento' || !pkg.name) { toast('Ese archivo no es un evento de Booth 360'); return; }
  try {
    const tracks = Array.isArray(pkg.tracks) ? pkg.tracks : [];
    const old = await readTracks();
    const names = new Set(tracks.map((t) => t.name));
    let n = 0;
    for (const t of tracks) {
      busy('Guardando ' + t.name + '…', tracks.length ? n / tracks.length : null);
      const bin = atob(t.data);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: t.mime || 'audio/mpeg' });
      let duration = +t.duration || 0;
      if (!duration) { try { duration = (await decodeAudio(blob)).duration; } catch (e) { /* */ } }
      for (const o of old) if (o.name === t.name) await delTrack(o.id); // la misma canción no queda dos veces
      await db.put('assets', { id: db.uid(), kind: 'music', name: t.name, group: t.group || t.name, blob, start: +t.start || 0, points: [{ t: +t.start || 0 }], enabled: true, duration, created: Date.now() + n });
      n++;
    }
    // Las canciones son las mismas para todos los eventos: si el evento pide solo las suyas, las demás se apagan (no se borran).
    if (pkg.onlyTheseTracks && tracks.length) for (const o of old) if (!names.has(o.name) && o.enabled !== false) await saveTrack({ ...o, enabled: false });
    const given = pkg.settings || {};
    const p = loadProfiles();
    // Si el evento ya existe (se reimporta, por ejemplo con canciones nuevas) se conserva lo que ya tenía preparado.
    const cur = structuredClone(p[pkg.name] || state.settings);
    const ovEmpty = (o) => !o || (!(o.imageId) && !((o.stickers || []).length) && !(o.textOn && (o.text || '').trim()));
    if (p[pkg.name] && ovEmpty(given.overlay)) delete given.overlay;
    const snap = { ...cur, ...structuredClone(given) };
    for (const k of Object.keys(DEFAULTS)) if (DEFAULTS[k] && typeof DEFAULTS[k] === 'object' && !Array.isArray(DEFAULTS[k])) snap[k] = given[k] ? { ...structuredClone(DEFAULTS[k]), ...structuredClone(given[k]) } : cur[k];
    delete snap.profileName;
    snap.eventName = pkg.name;
    if (snap.overlay) snap.overlay.emoji = '';
    p[pkg.name] = snap;
    storeProfiles(p);
    replaceSettings({ ...structuredClone(snap), profileName: pkg.name });
    busy(false);
    alert('Evento “' + pkg.name + '” importado' + (tracks.length ? ' con ' + tracks.length + ' canción(es)' : '') + '.');
    location.reload();
  } catch (e) {
    console.error(e);
    busy(false);
    toast('No se pudo importar el evento: ' + (e && e.name === 'QuotaExceededError' ? 'no hay espacio en el teléfono' : (e && e.message) || e));
  }
}
function bindProfiles() {
  renderProfiles();
  $('eventFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importEventFile(f); };
  $('profileSel').onchange = () => switchToProfile($('profileSel').value);
  // El nombre del evento es el del perfil: al escribirlo se renombra (si está vacío o repetido, se resuelve al salir del campo).
  const nameIn = $('eventName');
  nameIn.oninput = () => {
    const v = nameIn.value.trim(), s = state.settings, p = loadProfiles();
    if (!v || v === s.profileName || p[v]) return;
    p[v] = p[s.profileName]; delete p[s.profileName];
    storeProfiles(p);
    s.profileName = v; s.eventName = v;
    save(); renderProfileOptions();
  };
  nameIn.onchange = () => {
    const v = nameIn.value.trim();
    if (v !== state.settings.profileName) toast(v ? 'Ya hay otro evento con ese nombre' : 'El evento necesita un nombre');
    nameIn.value = state.settings.profileName;
  };
  $('btnProfileSave').onclick = () => {
    const name = (prompt('Nombre del evento nuevo (arranca como copia de este, después lo cambiás)', '') || '').trim();
    if (!name) return;
    const p = loadProfiles();
    if (p[name]) return toast('Ya hay un evento con ese nombre');
    const snap = structuredClone(state.settings);
    delete snap.profileName; snap.eventName = name;
    p[name] = snap;
    storeProfiles(p);
    state.settings.profileName = name; state.settings.eventName = name;
    save(); renderProfiles();
    toast('Ahora estás preparando “' + name + '”');
  };
  $('btnProfileDel').onclick = () => {
    const name = state.settings.profileName;
    if (!confirm('¿Borrar el evento “' + name + '”? Los videos ya grabados no se borran.')) return;
    const p = loadProfiles();
    delete p[name];
    let next = Object.keys(p).sort((a, b) => a.localeCompare(b, 'es'))[0];
    if (!next) { next = DEFAULTS.eventName; p[next] = structuredClone(DEFAULTS); }
    storeProfiles(p);
    switchToProfile(next);
  };
}

// ---------- superposición (marco + adornos + texto) ----------
const STICKERS = ['👑', '💍', '❤️', '⭐', '✨', '🎉', '🥂', '🎂', '🎓', '🌸', '🦋', '🎈'];
const TEXT_COLORS = ['#ffffff', '#f5c542', '#d9a3ff', '#ff3d7f', '#7fe3ff', '#b7f5c5', '#000000'];
// Imágenes ya abiertas (marco y adornos), por id. Se cierran las que ya no se usan.
async function getOverlayAssets() {
  const o = state.settings.overlay;
  const parts = overlayParts(o);
  const want = new Set();
  if (parts.image && o.imageId) want.add(o.imageId);
  for (const st of parts.stickers) if (st.assetId) want.add(st.assetId);
  state.bmps ||= new Map();
  for (const [id, bmp] of state.bmps) if (!want.has(id)) { try { bmp.close(); } catch (e) { /* */ } state.bmps.delete(id); }
  for (const id of want) {
    if (state.bmps.has(id)) continue;
    try { const a = await db.get('assets', id); if (a) state.bmps.set(id, await createImageBitmap(a.blob)); } catch (e) { console.warn(e); }
  }
  return { image: (parts.image && state.bmps.get(o.imageId)) || null, stickers: state.bmps };
}
// Para que el modo viejo ("text" / "image" / "none") siga diciendo lo mismo que los interruptores nuevos.
function syncOverlayMode() {
  const o = state.settings.overlay;
  o.textOn = !!(o.text || '').trim(); // (texto vacío = sin texto; ya no hay un interruptor aparte)
  o.imageOn = !!(o.imageOn && o.imageId);
  o.mode = o.textOn ? 'text' : o.imageOn ? 'image' : (o.stickers || []).length ? 'stickers' : 'none';
}
// Un cuadro del último video (o del video de prueba) para ver el texto y los adornos sobre una imagen real.
let pvFrame = null; // { key, job }
function previewFrame() {
  const pick = async () => state.lastClip || (await db.get('assets', 'testclip').catch(() => null));
  return pick().then((clip) => {
    if (!clip || !clip.blob) return null;
    const key = `${clip.blob.size}:${clip.seconds}:${clip.fps}`;
    if (pvFrame && pvFrame.key === key) return pvFrame.job;
    const job = (async () => {
      const src = await FrameSource.open(clip.blob, clip.fps);
      const r = src.reader(1);
      try { const f = await r.get(Math.floor(src.count / 2)); return f ? await createImageBitmap(f) : null; } finally { r.close(); src.close(); }
    })().catch((e) => { console.warn('vista previa', e); return null; });
    pvFrame = { key, job };
    return job;
  });
}
// Dibuja "así va a quedar": imagen de fondo con el filtro, el efecto y todo lo superpuesto. Devuelve dónde quedó cada cosa.
async function drawScene(c) {
  const s = state.settings;
  const W = c.width, H = c.height;
  const [bmp, assets] = await Promise.all([previewFrame(), getOverlayAssets()]);
  await ensureFontLoaded(s.overlay, H);
  const ctx = c.getContext('2d');
  if (bmp) {
    const k = Math.max(W / bmp.width, H / bmp.height);
    ctx.drawImage(bmp, (W - bmp.width * k) / 2, (H - bmp.height * k) / 2, bmp.width * k, bmp.height * k);
    try { applyLook(ctx, W, H, s.look, c); } catch (e) { /* */ }
  } else {
    const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#3b1d4f'); g.addColorStop(1, '#141428');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,.1)';
    ctx.beginPath(); ctx.arc(W / 2, H * 0.36, W * 0.11, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(W / 2, H * 0.66, W * 0.2, H * 0.2, 0, 0, Math.PI * 2); ctx.fill();
  }
  try {
    const fx = new Effect(s.effects.type, { intensity: s.effects.intensity, color: s.effects.color, seed: 3 });
    for (let i = 0; i < 20; i++) fx.render(ctx, W, H, 1 / 30);
  } catch (e) { /* */ }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.shadowColor = 'transparent'; // (los efectos dejan el pincel en modo "luz")
  return drawOverlay(ctx, W, H, s.overlay, assets);
}
let ovSel = null; // lo elegido en la vista previa: 'text', el id de un adorno o null
let ovBoxes = [];
let ovDrawing = null, ovAgain = false;
// (si llegan muchos pedidos juntos, por ejemplo al arrastrar, se dibuja el último y no se pisan entre sí)
function drawOverlayPreview() {
  if (ovDrawing) { ovAgain = true; return ovDrawing; }
  ovDrawing = (async () => {
    do {
      ovAgain = false;
      const c = $('ovPreview');
      ovBoxes = await drawScene(c);
      const b = ovBoxes.find((x) => x.id === ovSel);
      if (b) {
        const ctx = c.getContext('2d');
        ctx.save(); ctx.setLineDash([8, 6]); ctx.lineWidth = 2.5; ctx.strokeStyle = '#2dd4bf';
        ctx.strokeRect(b.x - 6, b.y - 6, b.w + 12, b.h + 12); ctx.restore();
      }
      if (ovGuide) { // (línea guía del imán: está justo en el medio)
        const ctx = c.getContext('2d');
        ctx.save(); ctx.fillStyle = '#ff3d7f'; ctx.fillRect(c.width / 2 - 1.5, 0, 3, c.height); ctx.restore();
      }
    } while (ovAgain);
    ovDrawing = null;
  })();
  return ovDrawing;
}
function drawHomePreview() { drawScene($('homePreview')).catch(() => {}); }
function drawCamOverlay() {
  const c = $('camOverlay'); const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  const o = state.settings.overlay;
  Promise.all([getOverlayAssets(), ensureFontLoaded(o, c.height)]).then(([assets]) => { ctx.clearRect(0, 0, c.width, c.height); drawOverlay(ctx, c.width, c.height, o, assets); }).catch(() => {});
}
function stickerById(id) { return (state.settings.overlay.stickers || []).find((st) => st.id === id) || null; }
function selectOverlayItem(id) {
  ovSel = id;
  const st = id && id !== 'text' ? stickerById(id) : null;
  $('ovSel').classList.toggle('hidden', !st);
  if (st) {
    $('ovSelName').textContent = st.emoji ? `Adorno elegido: ${st.emoji}` : 'Adorno elegido: tu imagen';
    $('ovSelSize').value = Math.round((st.size || 0.25) * 100);
  }
}
async function removeSticker(id) {
  const o = state.settings.overlay;
  const st = stickerById(id);
  if (!st) return;
  o.stickers = o.stickers.filter((x) => x.id !== id);
  if (st.assetId && !assetInProfiles(st.assetId) && !o.stickers.some((x) => x.assetId === st.assetId)) { try { await db.del('assets', st.assetId); } catch (e) { /* */ } }
  syncOverlayMode(); selectOverlayItem(null); save(); drawOverlayPreview();
}
function addSticker(st) {
  const o = state.settings.overlay;
  o.stickers = [...(o.stickers || []), { id: db.uid(), x: 0.5, y: 0.3, size: 0.25, ...st }];
  syncOverlayMode(); save();
  selectOverlayItem(o.stickers[o.stickers.length - 1].id);
  drawOverlayPreview();
}
// Imán al centro, igual que en el armado de marcos de la fotocabina: al arrastrar algo cerca del medio (12 px de la
// pantalla) queda justo en el medio y se ve una línea guía. Para dejarlo apenas corrido, se arrastra un poco más.
let ovGuide = false;
const SNAP_PX = 12;
function bindOverlayDrag() {
  const c = $('ovPreview');
  $('ovCenter').onclick = () => { state.settings.overlay.x = 0.5; save(); drawOverlayPreview(); toast('Texto centrado'); };
  $('ovSelCenter').onclick = () => { const st = ovSel && ovSel !== 'text' ? stickerById(ovSel) : null; if (!st) return; st.x = 0.5; save(); drawOverlayPreview(); };
  const pts = new Map();
  let drag = null, pinch = null;
  const pos = (ev) => { const r = c.getBoundingClientRect(); return { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height }; };
  const dist = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, (a.y - b.y) * 16 / 9) || 0.001; };
  const item = (id) => (id === 'text' ? state.settings.overlay : stickerById(id));
  c.addEventListener('pointerdown', (ev) => {
    try { c.setPointerCapture(ev.pointerId); } catch (e) { /* */ }
    const p = pos(ev); pts.set(ev.pointerId, p);
    if (pts.size === 2 && ovSel && item(ovSel)) { drag = null; pinch = { d0: dist(), s0: ovSel === 'text' ? state.settings.overlay.size : item(ovSel).size || 0.25 }; return; }
    const W = c.width, H = c.height, pad = 14;
    const hit = [...ovBoxes].reverse().find((b) => p.x * W >= b.x - pad && p.x * W <= b.x + b.w + pad && p.y * H >= b.y - pad && p.y * H <= b.y + b.h + pad);
    selectOverlayItem(hit ? hit.id : null);
    const it = hit && item(hit.id);
    // (el texto puede estar dibujado más adentro de donde está guardado, si hizo tope en un costado: se parte de donde se ve)
    const ix = hit && hit.cx != null ? hit.cx / W : it ? it.x ?? 0.5 : 0.5;
    drag = it ? { id: hit.id, dx: ix - p.x, dy: (it.y ?? 0.5) - p.y } : null;
    drawOverlayPreview();
  });
  c.addEventListener('pointermove', (ev) => {
    if (!pts.has(ev.pointerId)) return;
    const p = pos(ev); pts.set(ev.pointerId, p);
    if (pinch && pts.size === 2) {
      const k = dist() / pinch.d0;
      if (ovSel === 'text') { state.settings.overlay.size = Math.round(Math.max(40, Math.min(260, pinch.s0 * k))); $('ovSize').value = state.settings.overlay.size; }
      else { const st = item(ovSel); if (st) { st.size = Math.max(0.05, Math.min(1, pinch.s0 * k)); $('ovSelSize').value = Math.round(st.size * 100); } }
      drawOverlayPreview();
    } else if (drag) {
      const it = item(drag.id); if (!it) return;
      let nx = Math.max(0, Math.min(1, p.x + drag.dx));
      ovGuide = Math.abs(nx - 0.5) <= SNAP_PX / Math.max(1, c.getBoundingClientRect().width);
      if (ovGuide) nx = 0.5;
      it.x = nx; it.y = Math.max(0, Math.min(1, p.y + drag.dy));
      drawOverlayPreview();
    }
  });
  const end = (ev) => { pts.delete(ev.pointerId); pinch = null; if (!pts.size) { if (drag) save(); drag = null; if (ovGuide) { ovGuide = false; drawOverlayPreview(); } } };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
}

// ---------- línea de tiempo ----------
let tlEditorOpen = false;
function renderPresets() {
  const tl = state.settings.timeline;
  const box = $('presetChips'); box.innerHTML = '';
  for (const p of PRESETS) {
    const b = document.createElement('button'); b.className = 'chip' + (tl.preset === p.id ? ' on' : ''); b.textContent = p.name;
    b.onclick = () => { tl.preset = p.id; tl.segments = p.segments.map(s => ({ ...s })); tl.reverse = p.reverse; tl.free = false; save(); renderPresets(); renderSegments(); };
    box.appendChild(b);
  }
  // "A mi medida": abre el armado por partes (cuánto va rápido, cuánto lento, qué parte de la grabación usa cada una).
  const custom = document.createElement('button'); custom.id = 'btnTlCustom'; custom.className = 'chip' + (tl.preset === 'custom' ? ' on' : '');
  custom.textContent = tl.preset === 'custom' ? '✏️ A mi medida' : tl.custom ? '✏️ Mi armado a medida' : tlEditorOpen ? '✏️ Cerrar el armado' : '✏️ Armarlo a mi medida';
  custom.onclick = () => {
    if (tl.preset !== 'custom' && tl.custom) { tl.segments = tl.custom.segments.map((x) => ({ ...x })); tl.reverse = !!tl.custom.reverse; tl.preset = 'custom'; save(); renderPresets(); renderSegments(); return; }
    tlEditorOpen = !tlEditorOpen; renderPresets();
  };
  box.appendChild(custom);
  if (tl.preset !== 'custom' && tl.custom) { // (con un armado guardado, también se puede partir del estilo elegido)
    const edit = document.createElement('button'); edit.className = 'chip'; edit.textContent = tlEditorOpen ? '✏️ Cerrar' : '✏️ Cambiar este estilo';
    edit.onclick = () => { tlEditorOpen = !tlEditorOpen; renderPresets(); };
    box.appendChild(edit);
  }
  $('tlEditor').classList.toggle('hidden', !(tlEditorOpen || tl.preset === 'custom'));
  $('tlReverse').checked = !!tl.reverse;
}
function markCustom() { const tl = state.settings.timeline; tl.preset = 'custom'; tl.custom = { segments: tl.segments.map((x) => ({ ...x })), reverse: !!tl.reverse }; renderPresets(); }
// Armado "de una sola pasada": se ve la grabación entera. Cada parte sigue donde terminó la anterior; se elige su
// velocidad y dónde termina, y nunca queda un pedazo sin usar ni repetido. Con "Ida y vuelta" es un boomerang con
// cámara lenta y rápida: todo hacia adelante y después lo mismo hacia atrás.
const round5 = (v) => Math.round(v / 5) * 5;
function renderOnePass(box, segs) {
  const cs = state.settings.capture.seconds;
  const upds = [];
  segs.forEach((seg, i) => {
    const last = i === segs.length - 1;
    const el = document.createElement('div'); el.className = 'segment';
    el.innerHTML = '<div class="hdr"><b>Parte ' + (i + 1) + '</b><div><button class="btn small danger del" title="Quitar">🗑</button></div></div>' +
      '<div class="lblrow">Velocidad (1x = normal)</div><div class="chips speeds"></div>' +
      '<div class="holdrow"><span class="small muted">Pausa al terminar esta parte:</span><div class="chips holds"></div></div>' +
      '<div class="lblrow">Usa <b class="lbl"></b></div>' +
      (last ? '' : '<div class="range"><span>Termina en</span><input type="range" class="to" min="5" max="95" step="5" value="' + seg.to + '"></div>');
    box.appendChild(el);
    const sp = el.querySelector('.speeds');
    for (const v of SPEEDS) { const b = document.createElement('button'); b.className = 'chip' + (+seg.speed === v ? ' on' : ''); b.textContent = v + 'x'; b.onclick = () => { seg.speed = v; markCustom(); save(); renderSegments(); }; sp.appendChild(b); }
    const hb = el.querySelector('.holds');
    for (const [v, name] of [[0, 'No'], [0.5, '½ s'], [1, '1 s'], [2, '2 s']]) { const b = document.createElement('button'); b.className = 'chip' + ((+seg.hold || 0) === v ? ' on' : ''); b.textContent = name; b.onclick = () => { seg.hold = v; markCustom(); save(); renderSegments(); }; hb.appendChild(b); }
    const lbl = el.querySelector('.lbl');
    upds.push(() => { lbl.textContent = 'del segundo ' + (cs * seg.from / 100).toFixed(1).replace('.', ',') + ' al ' + (cs * seg.to / 100).toFixed(1).replace('.', ',') + ' de lo grabado → ' + fmtSec(cs * (seg.to - seg.from) / 100 / (+seg.speed || 1)) + ' de video'; });
    if (!last) el.querySelector('.to').oninput = (e) => {
      const next = segs[i + 1];
      const v = Math.max(seg.from + 5, Math.min(next.to - 5, +e.target.value));
      seg.to = v; next.from = v; e.target.value = v;
      upds.forEach((u) => u()); markCustom(); save(); updateTlInfo();
    };
    el.querySelector('.del').onclick = () => {
      if (segs.length <= 1) return toast('Tiene que quedar al menos una parte');
      if (i > 0) segs[i - 1].to = seg.to; else segs[1].from = 0; // (la de al lado ocupa su lugar: no queda nada sin usar)
      segs.splice(i, 1); markCustom(); save(); renderSegments();
    };
  });
  upds.forEach((u) => u());
}
// Cuánto de la grabación aparece en el video (0 a 100), para avisar en el modo libre si queda algo afuera.
function coverage(segs) {
  const seen = new Array(100).fill(false);
  for (const s of segs) for (let k = Math.max(0, Math.min(+s.from, +s.to)); k < Math.min(100, Math.max(+s.from, +s.to)); k++) seen[k] = true;
  return seen.filter(Boolean).length;
}
function renderSegments() {
  const box = $('segments'); box.innerHTML = '';
  const tl = state.settings.timeline;
  const segs = tl.segments;
  const one = isOnePass(segs) && !tl.free;
  $('btnAddSegment').textContent = one ? '＋ Partir en una parte más' : '＋ Agregar otra parte';
  $('btnTlFree').textContent = one ? 'Modo libre: elegir a mano qué pedazo de la grabación usa cada parte' : '↩ Volver a una sola pasada (se ve toda la grabación)';
  if (one) { renderOnePass(box, segs); updateTlInfo(); return; }
  segs.forEach((seg, i) => {
    const el = document.createElement('div'); el.className = 'segment';
    el.innerHTML = '<div class="hdr"><b>Parte ' + (i + 1) + '</b><div><button class="btn small up" title="Subir">↑</button><button class="btn small danger del" title="Quitar">🗑</button></div></div>' +
      '<div class="lblrow">Velocidad (1x = normal)</div><div class="chips speeds"></div>' +
      '<div class="chips dirs"><button class="chip fwd">Hacia adelante ▶</button><button class="chip rev">◀ Hacia atrás</button></div>' +
      '<div class="holdrow"><span class="small muted">Pausa al terminar esta parte:</span><div class="chips holds"></div></div>' +
      '<div class="lblrow">Qué parte de la grabación usa: <b class="lbl"></b></div>' +
      '<div class="range"><span>Desde</span><input type="range" class="from" min="0" max="100" step="5" value="' + seg.from + '"><span>hasta</span><input type="range" class="to" min="0" max="100" step="5" value="' + seg.to + '"></div>';
    box.appendChild(el);
    const sp = el.querySelector('.speeds');
    for (const v of SPEEDS) { const b = document.createElement('button'); b.className = 'chip' + (+seg.speed === v ? ' on' : ''); b.textContent = v + 'x'; b.onclick = () => { seg.speed = v; markCustom(); save(); renderSegments(); }; sp.appendChild(b); }
    const hb = el.querySelector('.holds');
    for (const [v, name] of [[0, 'No'], [0.5, '½ s'], [1, '1 s'], [2, '2 s']]) { const b = document.createElement('button'); b.className = 'chip' + ((+seg.hold || 0) === v ? ' on' : ''); b.textContent = name; b.onclick = () => { seg.hold = v; markCustom(); save(); renderSegments(); }; hb.appendChild(b); }
    el.querySelector('.fwd').classList.toggle('on', seg.dir !== 'rev'); el.querySelector('.rev').classList.toggle('on', seg.dir === 'rev');
    el.querySelector('.fwd').onclick = () => { seg.dir = 'fwd'; markCustom(); save(); renderSegments(); };
    el.querySelector('.rev').onclick = () => { seg.dir = 'rev'; markCustom(); save(); renderSegments(); };
    const lbl = el.querySelector('.lbl');
    const upd = () => { const cs = state.settings.capture.seconds; lbl.textContent = 'del ' + seg.from + '% al ' + seg.to + '% (' + fmtSec(cs * (seg.to - seg.from) / 100) + ' grabados → ' + fmtSec(cs * (seg.to - seg.from) / 100 / (+seg.speed || 1)) + ' de video)'; };
    upd();
    el.querySelector('.from').oninput = (e) => { seg.from = +e.target.value; if (seg.from >= seg.to) seg.from = Math.max(0, seg.to - 5); e.target.value = seg.from; upd(); markCustom(); save(); updateTlInfo(); };
    el.querySelector('.to').oninput = (e) => { seg.to = +e.target.value; if (seg.to <= seg.from) seg.to = Math.min(100, seg.from + 5); e.target.value = seg.to; upd(); markCustom(); save(); updateTlInfo(); };
    el.querySelector('.del').onclick = () => { if (segs.length <= 1) return toast('Tiene que quedar al menos una parte'); segs.splice(i, 1); markCustom(); save(); renderSegments(); };
    el.querySelector('.up').onclick = () => { if (i === 0) return; [segs[i - 1], segs[i]] = [segs[i], segs[i - 1]]; markCustom(); save(); renderSegments(); };
  });
  updateTlInfo();
}
// La barra de colores: cómo queda el video final, parte por parte (el ancho es lo que dura cada una).
function updateTlInfo() {
  const s = state.settings; const d = finalDuration(s.timeline, s.capture.seconds);
  // (qué se ve de la grabación: entera en una sola pasada; en el modo libre se avisa si queda algo afuera)
  const one = isOnePass(s.timeline.segments) && !s.timeline.free, cov = coverage(s.timeline.segments);
  $('tlNote').textContent = one ? 'Se ve la grabación entera, de principio a fin: cada parte sigue donde terminó la anterior. Elegí la velocidad de cada una y dónde termina.'
    : cov < 100 ? '⚠ Así como está, un ' + (100 - cov) + ' % de la grabación no aparece en el video (puede justo ser la parte donde la persona mira a la cámara).' : 'Modo libre: cada parte usa el pedazo de la grabación que elijas.';
  $('tlNote').classList.toggle('warnText', !one && cov < 100);
  $('tlInfo').textContent = 'Graba ' + s.capture.seconds + ' s → el video final dura ' + fmtSec(d) + (d > 30 ? ' (largo: tarda más en editarse; lo ideal es 15 a 25 s)' : '');
  const bar = $('tlBar'); bar.innerHTML = '';
  for (const p of expandTimeline(s.timeline)) {
    const secs = s.capture.seconds * (p.to - p.from) / p.speed;
    const el = document.createElement('div'); el.className = passKind(p); el.style.flex = secs.toFixed(2) + ' 0 0';
    el.innerHTML = '<span>' + (p.dir === 'rev' ? '◀ ' : '') + p.speed + 'x</span><span>' + fmtSec(secs) + '</span>';
    bar.appendChild(el);
    if (p.hold) { const h = document.createElement('div'); h.className = 'hold'; h.style.flex = p.hold + ' 0 0'; h.textContent = '⏸'; bar.appendChild(h); }
  }
  renderMusicList();
}

// ---------- configuración (resto) ----------
// Fila de opciones para elegir una (la elegida queda en turquesa).
function chips(box, items, get, set) {
  const draw = () => { box.innerHTML = ''; for (const [v, name] of items) { const b = document.createElement('button'); b.className = 'chip' + (get() === v ? ' on' : ''); b.textContent = name; b.onclick = () => { set(v); draw(); }; box.appendChild(b); } };
  draw();
  return draw;
}
let updateTestInfo = () => {};
function bindSettings() {
  const s = state.settings;
  $('tlReverse').onchange = (e) => { s.timeline.reverse = e.target.checked; markCustom(); save(); updateTlInfo(); };
  // (la parte nueva sigue desde donde terminó la anterior: así se arma "rápido, lento, rápido" de una pasada)
  $('btnAddSegment').onclick = () => {
    const segs = s.timeline.segments;
    if (isOnePass(segs) && !s.timeline.free) { // (una sola pasada: la parte más larga se parte en dos)
      let k = 0; segs.forEach((x, i) => { if (x.to - x.from > segs[k].to - segs[k].from) k = i; });
      const a = segs[k], mid = round5((a.from + a.to) / 2);
      if (mid <= a.from || mid >= a.to) return toast('No entran más partes');
      segs.splice(k + 1, 0, { speed: 1, dir: 'fwd', from: mid, to: a.to }); a.to = mid;
    } else { const last = segs[segs.length - 1]; const from = last && +last.to < 100 ? +last.to : 0; segs.push({ speed: 1, dir: 'fwd', from, to: 100 }); }
    markCustom(); save(); renderSegments();
  };
  $('btnTlFree').onclick = () => {
    const tl = s.timeline;
    if (isOnePass(tl.segments) && !tl.free) tl.free = true;
    else { // vuelve a una sola pasada: mismas partes y velocidades, repartidas en toda la grabación
      const n = Math.min(tl.segments.length, 10);
      tl.segments = tl.segments.slice(0, n).map((x, i) => ({ speed: x.speed, dir: 'fwd', from: round5(i * 100 / n), to: i === n - 1 ? 100 : round5((i + 1) * 100 / n), ...(x.hold ? { hold: x.hold } : {}) }));
      tl.free = false;
    }
    markCustom(); save(); renderSegments();
  };

  $('tlRamp').checked = s.timeline.ramp !== false; $('tlRamp').onchange = (e) => { s.timeline.ramp = e.target.checked; save(); };
  $('fxPunch').checked = !!s.effects.punch; $('fxPunch').onchange = (e) => { s.effects.punch = e.target.checked; save(); };
  // efectos y color
  const fxBoxes = () => { const t = s.effects.type; $('fxIntensityBox').classList.toggle('hidden', t === 'none'); $('fxColorBox').classList.toggle('hidden', t !== 'hearts' && t !== 'mix'); };
  chips($('effectChips'), EFFECTS.map((e) => [e.id, e.name]), () => s.effects.type, (v) => { s.effects.type = v; save(); fxBoxes(); drawOverlayPreview(); });
  chips($('fxIntensityChips'), [[1, 'Poco'], [2, 'Normal'], [3, 'Mucho']], () => +s.effects.intensity || 2, (v) => { s.effects.intensity = v; save(); drawOverlayPreview(); });
  chips($('lookChips'), LOOKS.map((l) => [l.id, l.name]), () => s.look || 'none', (v) => { s.look = v; save(); drawOverlayPreview(); });
  $('fxColor').value = s.effects.color; $('fxColor').oninput = (e) => { s.effects.color = e.target.value; save(); drawOverlayPreview(); };
  fxBoxes();

  // texto, adornos y marco (todo junto). Texto vacío = sin texto; marco elegido = marco puesto.
  const o = s.overlay;
  const changed = () => { syncOverlayMode(); save(); $('overlayText').classList.toggle('hidden', !o.textOn); drawOverlayPreview(); };
  $('overlayText').classList.toggle('hidden', !o.textOn);
  $('ovText').value = o.text; $('ovText').oninput = (e) => { o.text = e.target.value; changed(); };
  const fontBox = $('ovFontChips');
  const renderFonts = () => { fontBox.innerHTML = ''; for (const f of FONTS) { const b = document.createElement('button'); b.className = 'chip' + (o.font === f.id ? ' on' : ''); b.textContent = f.id === 'system-ui' ? 'Simple' : f.id; b.style.fontFamily = '"' + f.id + '", system-ui'; b.onclick = () => { o.font = f.id; renderFonts(); changed(); }; fontBox.appendChild(b); } };
  renderFonts();
  $('ovSize').value = o.size; $('ovSize').oninput = (e) => { o.size = +e.target.value; changed(); };
  // colores: los de siempre + "Otro" (abre el selector del teléfono)
  const colorBox = $('ovColorChips'), picker = $('ovColor');
  const markColors = () => { const cur = (o.color || '').toLowerCase(); colorBox.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.col ? c.dataset.col === cur : !TEXT_COLORS.includes(cur))); };
  for (const col of TEXT_COLORS) { const b = document.createElement('button'); b.className = 'chip'; b.dataset.col = col; b.style.background = col; b.title = col; b.onclick = () => { o.color = col; picker.value = col; markColors(); changed(); }; colorBox.appendChild(b); }
  const other = document.createElement('label'); other.className = 'chip other'; other.textContent = '🎨 Otro';
  picker.classList.remove('hidden'); other.appendChild(picker); colorBox.appendChild(other);
  picker.value = o.color; picker.oninput = (e) => { o.color = e.target.value; markColors(); changed(); };
  markColors();
  const hlDraw = chips($('ovHlChips'), [['none', 'Nada'], ['shadow', 'Sombra'], ['stroke', 'Borde'], ['both', 'Los dos']],
    () => (o.shadow && o.stroke ? 'both' : o.shadow ? 'shadow' : o.stroke ? 'stroke' : 'none'),
    (v) => { o.shadow = v === 'shadow' || v === 'both'; o.stroke = v === 'stroke' || v === 'both'; changed(); });
  // adornos
  const stBox = $('stickerChips');
  for (const em of STICKERS) { const b = document.createElement('button'); b.className = 'chip'; b.textContent = em; b.onclick = () => addSticker({ emoji: em }); stBox.appendChild(b); }
  $('stickerFile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const id = db.uid(); await db.put('assets', { id, kind: 'image', name: f.name, blob: f, created: Date.now() });
      addSticker({ assetId: id, size: 0.4 });
    } catch (err) { console.error(err); toast('No se pudo agregar esa imagen'); }
  };
  $('ovSelSize').oninput = (e) => { const st = stickerById(ovSel); if (st) { st.size = +e.target.value / 100; save(); drawOverlayPreview(); } };
  $('ovSelDel').onclick = () => removeSticker(ovSel);
  // marcos listos (dibujados por la app): quedan como un marco subido y acomodan la letra, el color y el lugar del texto
  const frBox = $('frameChips');
  for (const f of FRAMES) {
    const b = document.createElement('button'); b.className = 'chip'; b.textContent = f.name;
    b.onclick = async () => {
      try {
        const prev = o.imageOn && o.imageId ? await db.get('assets', o.imageId) : null;
        if (prev && !/^Marco listo /.test(prev.name || '') && !confirm('Este evento ya tiene un marco puesto (' + prev.name + ').\n\n¿Cambiarlo por el marco listo “' + f.name + '”? También cambia la letra, el color y el lugar del texto.')) return;
        const blob = await drawFrame(f.id);
        if (o.imageId && !assetInProfiles(o.imageId)) { try { await db.del('assets', o.imageId); } catch (err) { /* */ } }
        const id = db.uid(); await db.put('assets', { id, kind: 'image', name: 'Marco listo ' + f.name, blob, created: Date.now() });
        o.imageId = id; o.imageOn = true;
        Object.assign(o, { font: f.text.font, color: f.text.color, x: 0.5, y: f.text.y, size: f.text.size, shadow: f.text.shadow, stroke: f.text.stroke });
        $('ovSize').value = o.size; picker.value = o.color; renderFonts(); markColors(); hlDraw();
        updateImageInfo(); changed();
        toast(o.textOn ? 'Marco puesto' : 'Marco puesto: escribí el nombre y la fecha en “Texto”', 4000);
      } catch (err) { console.error(err); toast('No se pudo armar ese marco'); }
    };
    frBox.appendChild(b);
  }
  // marco de pantalla completa
  const updateImageInfo = async () => { const a = o.imageOn && o.imageId ? await db.get('assets', o.imageId) : null; $('ovImageInfo').textContent = a ? 'Marco puesto: ' + a.name : 'Sin marco'; $('btnImageDel').classList.toggle('hidden', !a); };
  $('ovImageFile').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (o.imageId && !assetInProfiles(o.imageId)) { try { await db.del('assets', o.imageId); } catch (err) { /* */ } }
    const id = db.uid(); await db.put('assets', { id, kind: 'image', name: f.name, blob: f, created: Date.now() });
    o.imageId = id; o.imageOn = true; e.target.value = ''; updateImageInfo(); changed();
  };
  $('btnImageDel').onclick = async () => {
    const id = o.imageId; o.imageOn = false; o.imageId = null;
    if (id && !assetInProfiles(id)) { try { await db.del('assets', id); } catch (err) { /* */ } }
    updateImageInfo(); changed();
  };
  updateImageInfo();
  bindOverlayDrag();

  // música
  $('musicFile').onchange = (e) => { addMusicFiles([...e.target.files]); e.target.value = ''; };
  $('musicPack').onchange = (e) => { addMusicFiles([...e.target.files]); e.target.value = ''; };
  $('btnMusicCloud').onclick = () => downloadSongs();
  $('btnMusicCheck').onclick = () => checkSongs();
  $('musicBeat').checked = s.music.beatSync !== false; $('musicBeat').onchange = (e) => { s.music.beatSync = e.target.checked; save(); };

  // duración y arranque
  const bindRange = (id, obj, key, after) => { const el = $(id); el.value = obj[key]; const lbl = document.createElement('b'); lbl.textContent = ' ' + obj[key]; el.parentElement.querySelector('span').appendChild(lbl); el.oninput = (e) => { obj[key] = +e.target.value; lbl.textContent = ' ' + obj[key]; save(); after && after(); }; };
  bindRange('capSeconds', s.capture, 'seconds', renderSegments);
  bindRange('capCountdown', s.capture, 'countdown');
  $('capReady').value = s.capture.readyText; $('capReady').oninput = (e) => { s.capture.readyText = e.target.value; save(); };
  $('capMotion').checked = !!s.capture.motionStart; $('capMotion').onchange = (e) => enableMotion(e.target.checked);
  $('capMotionSens').value = s.capture.motionSensitivity || 'media'; $('capMotionSens').onchange = (e) => { s.capture.motionSensitivity = e.target.value; save(); };
  $('capMotionSensBox').classList.toggle('hidden', !s.capture.motionStart);
  // cierre con logo
  const updateEc = async () => { const a = s.endCard.enabled && s.endCard.imageId ? await db.get('assets', s.endCard.imageId) : null; $('ecInfo').textContent = a ? 'Cierre puesto: ' + a.name : 'Sin cierre'; $('btnEcDel').classList.toggle('hidden', !a); };
  $('ecFile').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (s.endCard.imageId && !assetInProfiles(s.endCard.imageId)) { try { await db.del('assets', s.endCard.imageId); } catch (err) { /* */ } }
    const id = db.uid(); await db.put('assets', { id, kind: 'image', name: f.name, blob: f, created: Date.now() });
    s.endCard.imageId = id; s.endCard.enabled = true; state.endCardImage = null; save(); updateEc(); e.target.value = '';
  };
  $('btnEcDel').onclick = async () => {
    const id = s.endCard.imageId; s.endCard.enabled = false; s.endCard.imageId = null; state.endCardImage = null;
    if (id && !assetInProfiles(id)) { try { await db.del('assets', id); } catch (err) { /* */ } }
    save(); updateEc();
  };
  updateEc();

  // este teléfono (avanzado): calidad = cámara + video final + peso, todo junto
  chips($('qualityChips'), [['720', 'Normal'], ['1080', 'Alta (pesa más y tarda más)']], () => (s.output.res === '1080' ? '1080' : '720'), (v) => { s.output.res = v; s.capture.res = v; s.output.mbps = v === '1080' ? 10 : 5; save(); });
  chips($('facingChips'), [['environment', 'Trasera'], ['user', 'Frontal (selfie)']], () => (s.capture.facing === 'user' ? 'user' : 'environment'), (v) => { s.capture.facing = v; save(); flashHelp(); });
  const flashHelp = () => {
    $('flashNote').textContent = s.capture.facing === 'user' ? 'La cámara frontal no tiene flash: esto solo anda con la trasera.'
      : flashMode() === 'blink' ? 'Mientras graba, el flash titila despacio (un destello cada segundo y pico). La luz se ve en el video: hacé un video de prueba antes del evento.'
      : flashMode() === 'on' ? 'Mientras graba, el flash queda prendido. Hacé un video de prueba antes del evento.' : '';
  };
  chips($('flashChips'), [['off', 'Apagado'], ['blink', 'Titila'], ['on', 'Fijo']], () => (s.capture.flash === 'blink' || s.capture.flash === 'on' ? s.capture.flash : 'off'), (v) => { s.capture.flash = v; save(); flashHelp(); });
  flashHelp();
  $('capFps60').checked = +s.capture.fps >= 60; $('capFps60').onchange = (e) => { s.capture.fps = e.target.checked ? 60 : 30; save(); };
  chips($('resultSecChips'), [[30, '30 s'], [60, '1 minuto'], [120, '2 minutos'], [0, 'Nunca']], () => +s.output.resultSeconds || 0, (v) => { s.output.resultSeconds = v; save(); });
  chips($('idleSecChips'), [[60, '1 minuto'], [120, '2 minutos'], [300, '5 minutos'], [0, 'Nunca']], () => +s.output.idleSeconds || 0, (v) => { s.output.idleSeconds = v; save(); touch(); });
  // funciones nuevas en prueba: se prenden o apagan todas juntas, y la app se vuelve a abrir
  $('betaOn').checked = BETA; $('betaOn').onchange = (e) => { setBeta(e.target.checked); try { sessionStorage.setItem('booth360.betaMsg', e.target.checked ? 'on' : 'off'); } catch (err) { /* */ } location.reload(); };
  // WhatsApp y QR (Drive)
  $('waOn').checked = !!s.output.waOn; $('waOn').onchange = (e) => { s.output.waOn = e.target.checked; save(); };
  $('waPrefix').value = s.output.waPrefix || ''; $('waPrefix').oninput = (e) => { s.output.waPrefix = e.target.value.replace(/\D/g, ''); save(); };
  $('waMessage').value = s.output.waMessage || ''; $('waMessage').oninput = (e) => { s.output.waMessage = e.target.value; save(); };
  const driveInfo = (t, bad) => { $('driveState').textContent = t; $('driveState').classList.toggle('warnText', !!bad); };
  $('driveUrl').value = s.output.driveUrl || ''; $('driveUrl').oninput = (e) => { s.output.driveUrl = e.target.value.trim(); save(); };
  $('driveKey').value = s.output.driveKey || ''; $('driveKey').oninput = (e) => { s.output.driveKey = e.target.value.trim(); save(); };
  driveInfo(driveReady(s.output) ? 'Puente puesto: los videos nuevos se suben y muestran su QR.' : 'Sin puente: no se sube nada ni se muestra el QR.');
  $('btnDriveTest').onclick = async () => {
    if (!driveReady(s.output)) return driveInfo('Falta la dirección (https://…/exec) o la clave.', true);
    driveInfo('Probando…');
    try { const r = await drivePing(s.output, s.profileName || s.eventName); driveInfo(r.version >= 2 ? '✓ Conectado. Los videos se van a subir a tu Drive.' : '✓ Conectado, pero el puente es la versión ' + (r.version || 1) + ' (solo fotos): actualizalo a la versión 2 para los videos.', !(r.version >= 2)); pumpUploads(); }
    catch (e) { driveInfo('✗ ' + e.message, true); }
  };
  $('outAutoShare').checked = s.output.autoShare; $('outAutoShare').onchange = (e) => { s.output.autoShare = e.target.checked; save(); };

  // liberar espacio: solo lo que ya se compartió o lo que quedó sin editar (nunca los editados sin compartir)
  const cleanup = async (pick, what) => {
    const vids = (await db.all('videos')).filter(pick);
    if (!vids.length) return toast('No hay ' + what + ' para borrar');
    if (!confirm('¿Borrar ' + vids.length + ' ' + what + ' de este teléfono? Fijate antes que ya estén en Drive o donde los mandaste. No se puede deshacer.')) return;
    for (const v of vids) await db.del('videos', v.id);
    toast('Listo: se borraron ' + vids.length); checkSupport(); renderSummary();
  };
  $('btnCleanShared').onclick = () => cleanup((v) => sharedIds.has(v.id), 'videos ya compartidos');
  $('btnCleanOriginals').onclick = () => cleanup((v) => v.kind === 'original', 'videos sin editar');

  // probar cómo queda
  $('testVideoFile').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    busy('Preparando el video de prueba…', 0);
    try {
      const info = await normalizeClip(f, { fps: s.capture.fps, res: s.capture.res, maxSeconds: 30, onProgress: (p) => busy('Preparando el video de prueba…', p) });
      await db.put('assets', { id: 'testclip', kind: 'testclip', name: f.name, created: Date.now(), ...info });
      state.lastClip = null; // (se eligió un video a propósito: la prueba usa ese)
      updateTestInfo();
      toast('Video de prueba listo');
    } catch (err) { console.error(err); toast('No se pudo usar ese video: ' + (err.message || err), 5000); }
    busy(false); e.target.value = '';
  };
  updateTestInfo = async () => { const a = await db.get('assets', 'testclip'); $('testVideoInfo').textContent = state.lastClip ? 'Se prueba con la última grabación.' : a ? 'Video de prueba: ' + a.name + ' (' + fmtSec(a.seconds) + ')' : 'Se prueba con un video de ejemplo. Para usar uno tuyo de una 360 real, tocá “usar otro video”.'; };
  updateTestInfo();
  $('btnPreview').onclick = preview;
}

// "Probar cómo queda": edita un video con lo que está elegido (velocidades, música, texto, efectos) sin guardarlo.
// Usa la última grabación; si no hay, el video que se eligió; y si tampoco, un video de ejemplo que arma la app.
async function preview() {
  let clip = state.lastClip;
  if (!clip) { const a = await db.get('assets', 'testclip'); if (a) clip = a; }
  if (!clip) clip = await demoClip();
  if (!clip) return;
  await processClip(clip, 'preview');
}
// Video de ejemplo: una figura girando sobre la plataforma con un reloj en pantalla, del mismo largo que la grabación,
// para ver cuánto va rápido y cuánto lento. Se arma una vez (tarda lo que dura) y queda guardado.
function drawDemo(ctx, t, total) {
  const W = 720, H = 1280, a = t * Math.PI * 2 / 5; // una vuelta cada 5 s
  const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#24103f'); g.addColorStop(1, '#0c0c1c');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 14; i++) { // luces del fondo que pasan al girar
    const x = (((i * 173 + a * 230) % (W + 200)) + W + 200) % (W + 200) - 100, y = 180 + (i * 97) % 520, r = 26 + (i * 13) % 40;
    ctx.fillStyle = ['#ff3d7f55', '#7fd8ff55', '#ffd23f55', '#b79cff55'][i % 4]; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = '#2a2a44'; ctx.beginPath(); ctx.ellipse(W / 2, 1010, 250, 60, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 6; ctx.beginPath(); ctx.ellipse(W / 2, 1010, 250, 60, 0, 0, Math.PI * 2); ctx.stroke();
  const k = Math.cos(a), front = Math.sin(a) > 0;
  const prop = () => { ctx.fillStyle = '#ffd23f'; ctx.beginPath(); ctx.arc(W / 2 + Math.sin(a + 1.2) * 210, 560 + Math.cos(a + 1.2) * 26, 34, 0, Math.PI * 2); ctx.fill(); };
  if (!front) prop();
  ctx.save(); ctx.translate(W / 2, 0); ctx.scale(0.55 + 0.45 * Math.abs(k), 1);
  ctx.fillStyle = '#ff3d7f'; ctx.beginPath(); ctx.moveTo(-70, 560); ctx.lineTo(70, 560); ctx.lineTo(150, 990); ctx.lineTo(-150, 990); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f2c9a0'; ctx.beginPath(); ctx.arc(0, 480, 74, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#3b2314'; ctx.beginPath(); ctx.arc(0, 462, 78, Math.PI, 0); ctx.fill();
  ctx.strokeStyle = '#f2c9a0'; ctx.lineWidth = 30; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-70, 600); ctx.lineTo(-170 * k, 520 - 70 * Math.sin(a * 2)); ctx.moveTo(70, 600); ctx.lineTo(170 * k, 520 + 70 * Math.sin(a * 2)); ctx.stroke();
  ctx.restore();
  if (front) prop();
  ctx.fillStyle = '#000a'; ctx.beginPath(); ctx.roundRect(W / 2 - 170, 70, 340, 150, 30); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '900 96px system-ui, sans-serif';
  ctx.fillText(t.toFixed(1).replace('.', ',') + ' s', W / 2, 150);
  ctx.font = '700 34px system-ui, sans-serif'; ctx.fillStyle = '#c9c9d6'; ctx.fillText('VIDEO DE EJEMPLO', W / 2, 1130);
  ctx.fillStyle = '#ffffff33'; ctx.fillRect(60, 1180, W - 120, 14); ctx.fillStyle = '#fff'; ctx.fillRect(60, 1180, (W - 120) * Math.min(1, t / total), 14);
}
async function demoClip() {
  const secs = state.settings.capture.seconds;
  const saved = await db.get('assets', 'democlip').catch(() => null);
  if (saved && saved.blob && Math.abs(saved.seconds - secs) < 0.6) return saved;
  const msg = 'Armando el video de ejemplo (' + secs + ' s, una sola vez)…';
  busy(msg, 0);
  const c = document.createElement('canvas'); c.width = 720; c.height = 1280;
  const ctx = c.getContext('2d');
  const v = document.createElement('video'); v.muted = true; v.playsInline = true;
  v.style.cssText = 'position:fixed;left:0;top:0;width:4px;height:4px;opacity:.01;pointer-events:none';
  document.body.appendChild(v);
  let raf = 0, base = performance.now();
  const loop = () => { drawDemo(ctx, (performance.now() - base) / 1000, secs); raf = requestAnimationFrame(loop); };
  try {
    loop();
    v.srcObject = c.captureStream(30);
    await v.play();
    for (let i = 0; i < 40 && !v.videoWidth; i++) await wait(50);
    base = performance.now();
    const clip = await recordClip(v, { seconds: secs, fps: 30, onProgress: (p) => busy(msg, p) });
    const rec = { id: 'democlip', kind: 'democlip', name: 'Video de ejemplo', created: Date.now(), ...clip };
    await db.put('assets', rec).catch(() => {});
    return rec;
  } catch (e) {
    console.error(e);
    toast('No se pudo armar el video de ejemplo: grabá uno o tocá “usar otro video”.', 5000);
    return null;
  } finally {
    cancelAnimationFrame(raf);
    try { v.srcObject.getTracks().forEach((t) => t.stop()); } catch (e) { /* */ }
    v.remove();
    busy(false);
  }
}

// ---------- galería ----------
let galleryUrls = [];
let galleryVids = [];
let selecting = false;
let galKind = 'edited'; // qué se ve: los editados o los que quedaron sin editar
let editedFrom = new Set(); // los "sin editar" que ya tienen su video editado (hecho desde acá, y no mudo)
const galThumbs = new Map(); // la miniatura (foto chica) de cada video, por su id
const thumbUrls = new Map(); // la dirección de cada miniatura que ya se mostró: se arma una vez y se vuelve a usar
// Lo último que se leyó del teléfono para la galería (los videos y cuánto lugar queda). Leer es lo lento: se hace al
// entrar y cuando cambió algún video (db.rev), no cada vez que se cambia de pestaña o se abre un evento.
// Si la app estuvo en segundo plano (galStale), a la vuelta se lee todo de nuevo, como antes: el iPhone puede haber
// soltado lo que la app tenía abierto, y no conviene seguir usando videos y fotos pedidos hace rato.
let galData = null, galLoad = null, galRun = 0, galStale = false;
function thumbUrl(id) {
  let u = thumbUrls.get(id);
  if (!u) { u = URL.createObjectURL(galThumbs.get(id)); thumbUrls.set(id, u); }
  return u;
}
// A los videos que todavía no tienen miniatura (los de antes de la versión 22) se les hace de a uno, empezando por los
// que se están viendo, y queda guardada: la próxima vez aparece al instante. Mientras tanto el cuadrito muestra la hora.
// La cola sigue aunque se cambie de pestaña o se abra otro evento (antes arrancaba de nuevo cada vez, y yendo y
// viniendo no terminaba nunca): lo que se está mirando pasa adelante y lo demás se termina por atrás.
let thumbQueue = [];         // los videos que esperan su foto
let thumbNow = null;         // el que se está haciendo
let thumbBusy = false;
const thumbFail = new Map(); // a los que no se les pudo sacar (hasta que se cierre la app), con el motivo
function wantThumbs(vids) {
  const ids = new Set(vids.map((v) => v.id));
  thumbQueue = [...vids.filter((v) => !thumbNow || v.id !== thumbNow.id), ...thumbQueue.filter((v) => !ids.has(v.id))];
  galInfo();
  thumbWorker();
}
async function thumbWorker() {
  if (thumbBusy) return;
  thumbBusy = true;
  try {
    while (thumbQueue.length) {
      if (working() || state.origJob) { await wait(500); continue; } // (nunca mientras se graba, se edita o se guarda un original)
      const v = thumbNow = thumbQueue.shift();
      if (!galThumbs.has(v.id)) {
        let blob = null, why = '';
        try { blob = await videoThumb(v.blob); if (!blob) why = 'el video no tiene imagen'; } catch (e) { console.warn('miniatura', e); why = String((e && e.message) || e).slice(0, 70); }
        if (blob) await saveThumb(v.id, blob); else thumbFail.set(v.id, why || 'no se pudo');
      }
      thumbNow = null;
      const el = [...document.querySelectorAll('#galleryList .gitem')].find((x) => x.dataset.id === v.id);
      if (el) tilePicture(el, v); // (si su cuadrito está en pantalla, ya se le pone)
      galInfo();
    }
  } finally { thumbBusy = false; thumbNow = null; galInfo(); }
}
// Le pone la foto al cuadrito de un video. Devuelve false si todavía no tiene (va a la cola).
function tilePicture(el, v) {
  const img = el.querySelector('img.th');
  if (!img) return true;
  if (galThumbs.has(v.id)) { img.src = thumbUrl(v.id); el.classList.remove('wait'); return true; }
  if (thumbFail.has(v.id)) { // (no se le pudo sacar la foto: se muestra el video, como antes)
    const u = URL.createObjectURL(v.blob); galleryUrls.push(u);
    const vid = document.createElement('video'); vid.muted = true; vid.playsInline = true; vid.preload = 'metadata'; vid.src = u + '#t=0.1';
    img.replaceWith(vid); el.classList.remove('wait');
    return true;
  }
  el.classList.add('wait');
  return false;
}
// La línea de arriba de la galería: cuántos videos hay, si queda poco lugar y cómo van las fotos de vista previa (así
// en el teléfono se ve si se están armando o si a alguno no se le pudo, y por qué).
function galInfo() {
  if (!galData) return;
  const info = $('storageInfo');
  const nEd = galData.all.filter((v) => v.kind === 'edited').length;
  const left = thumbQueue.length + (thumbNow ? 1 : 0);
  const fails = [...thumbFail].filter(([id]) => galData.ids.has(id));
  info.textContent = (nEd === 1 ? '1 video' : nEd + ' videos') + (galData.low ? ' · ⚠ queda poco lugar: compartí y borrá videos viejos' : '')
    + (left ? ' · armando las fotos de vista previa: ' + (left === 1 ? 'falta 1' : 'faltan ' + left) : '')
    + (fails.length ? ' · ⚠ a ' + (fails.length === 1 ? '1 video no se le' : fails.length + ' videos no se les') + ' pudo armar la foto (' + fails[0][1] + ')' : '');
  info.classList.toggle('warnText', !!galData.low);
}
// La galería va separada por evento, del más nuevo al más viejo. Empieza un grupo nuevo cuando cambia el evento (su
// nombre o el texto que llevaban los videos) o cuando pasaron más de 2 horas sin grabar. No se corta por el día: una
// fiesta que pasa la medianoche es un solo grupo. Adentro, los videos van separados por hora.
// Los videos de antes de esta versión no tienen anotado el evento: se saca del nombre del archivo.
const GAP_MS = 2 * 3600e3;
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const p2 = (n) => String(n).padStart(2, '0');
const hhmm = (t) => { const d = new Date(t); return p2(d.getHours()) + ':' + p2(d.getMinutes()); };
const dayText = (t) => { const d = new Date(t), h = new Date(); return (d.toDateString() === h.toDateString() ? 'hoy ' : DIAS[d.getDay()] + ' ') + p2(d.getDate()) + '/' + p2(d.getMonth() + 1); };
const evSlug = (name) => String(name || '').replace(/[^\w\-áéíóúñ ]/gi, '').trim().replace(/\s+/g, '_').slice(0, 30); // (igual que en el nombre del archivo)
function videoEvent(v) {
  let ev = v.event;
  if (ev === undefined) { const m = /^(?:360|original|sin_editar)_(.*)_\d{8}_\d{6}$/.exec(v.name || ''); ev = m ? m[1].replace(/_/g, ' ') : ''; }
  const label = v.label || '';
  const low = (x) => x.toLowerCase().replace(/[^a-z0-9áéíóúñ]/gi, '');
  const own = ev && evSlug(ev) !== evSlug(DEFAULTS.eventName) && !low(label).includes(low(ev)) && !low(ev).includes(low(label) || '¬');
  return { key: evSlug(ev).toLowerCase() + '|' + label.toLowerCase(), title: label ? (own ? label + ' · ' + ev : label) : ev || 'Sin nombre' };
}
function groupVideos(vids) { // (vienen del más nuevo al más viejo)
  const groups = [];
  let g = null;
  for (const v of vids) {
    const e = videoEvent(v);
    if (!g || g.key !== e.key || g.from - v.created > GAP_MS) { g = { key: e.key, title: e.title, vids: [], to: v.created, from: v.created }; groups.push(g); }
    g.vids.push(v); g.from = v.created;
  }
  for (const x of groups) x.id = x.vids[x.vids.length - 1].id; // (el más viejo del grupo: no cambia cuando se suman videos)
  return groups;
}
// De qué video sin editar salió cada editado: hace falta para volver a editarlo (se edita siempre desde el original,
// nunca encima del que ya está editado). Los que se editaron desde la galería lo tienen anotado ("from") y los
// grabados desde la versión 25 también ("orig"). Los grabados antes no, y se busca por el nombre, que lleva la hora:
// al original se le pone el nombre apenas se guarda su editado, así que los dos quedan con la misma hora o a pocos
// segundos. Si no hay uno seguro no se adivina: ese editado queda sin original (también pasa cuando el teléfono tenía
// poco lugar y el original no se guardó, o si se borró).
// Devuelve además cuáles editados ya tienen otro más nuevo (y que no salió mudo) hecho del mismo original.
const PAIR_MS = 15000; // (lo que puede tardar el teléfono en guardar el editado; entre un video y el siguiente pasa bastante más)
function nameStamp(v) {
  const m = /^(?:360|original)_(.*)_(\d{4})(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)$/.exec(v.name || '');
  return m ? { ev: m[1], t: new Date(+m[2], m[3] - 1, +m[4], +m[5], +m[6], +m[7]).getTime() } : null;
}
function linkOriginals(all) { // (vienen del más nuevo al más viejo)
  const src = new Map(all.filter((v) => v.kind !== 'edited').map((v) => [v.id, v]));
  const orig = new Map(), sueltos = [];
  for (const e of all) {
    if (e.kind !== 'edited') continue;
    const o = src.get(e.from) || src.get(e.orig);
    if (o) orig.set(e.id, o); else if (!e.orig) sueltos.push(e);
  }
  if (sueltos.length) {
    const cand = [];
    for (const o of src.values()) { if (o.kind !== 'original') continue; const s = nameStamp(o); if (s) cand.push({ o, s }); }
    const mejor = new Map(); // de cada original, el editado que le quedó más cerca (uno solo)
    for (const e of sueltos) {
      const s = nameStamp(e);
      if (!s) continue;
      let pick = null, d = PAIR_MS + 1;
      for (const c of cand) { const dt = c.s.t - s.t; if (c.s.ev === s.ev && dt >= 0 && dt < d) { pick = c.o; d = dt; } }
      if (!pick) continue;
      const b = mejor.get(pick.id);
      if (!b || d < b.d) mejor.set(pick.id, { e, o: pick, d });
    }
    for (const b of mejor.values()) orig.set(b.e.id, b.o);
  }
  const old = new Set(), hecho = new Set();
  for (const e of all) {
    if (e.kind !== 'edited' || !orig.has(e.id)) continue;
    const k = orig.get(e.id).id;
    if (hecho.has(k)) old.add(e.id); else if (e.audio !== false) hecho.add(k);
  }
  return { orig, old };
}
const galOpen = new Map();   // grupos abiertos o cerrados a mano (si no, solo el más nuevo está abierto)
let galSets = new Map();     // qué videos tiene cada grupo y cada hora (para "Elegir estos")
let visibleIds = new Set();  // los videos que se ven (los de los grupos abiertos)
// (en "Editados" los que ya tienen uno más nuevo no cuentan como pendientes: ni de compartir ni de volver a editar)
const isPending = (v) => (galKind === 'original' ? !editedFrom.has(v.id) : !sharedIds.has(v.id) && !(galData && galData.old.has(v.id)));
// "Elegir estos": marca los de un grupo o de una hora (los que faltan editar o compartir; si no falta ninguno, todos).
// Con los que faltan ya marcados, otro toque suma el resto (por ejemplo los ya compartidos, para volver a editarlos).
// Si ya estaban todos marcados, los saca.
function pickSet(key) {
  const ids = galSets.get(key) || [];
  if (!ids.length || batches.length) return;
  if (ids.every((id) => selected.has(id))) ids.forEach((id) => selected.delete(id));
  else {
    const vids = galleryVids.filter((v) => ids.includes(v.id)), pend = vids.filter(isPending);
    (pend.length && !pend.every((v) => selected.has(v.id)) ? pend : vids).forEach((v) => selected.add(v.id));
  }
  if (ids.some((id) => !visibleIds.has(id))) { galOpen.set(key.split('#')[0], true); renderGallery(); } // (si estaba cerrado, se abre para ver qué se eligió)
  else updateSelBar();
}
const selected = new Set();
// Videos ya compartidos (se recuerda aunque la app se cierre): así se sabe cuáles faltan subir.
const SHARED_KEY = 'booth360.shared.v1';
const sharedIds = new Set((() => { try { return JSON.parse(localStorage.getItem(SHARED_KEY) || '[]'); } catch (e) { return []; } })());
const saveShared = () => { try { localStorage.setItem(SHARED_KEY, JSON.stringify([...sharedIds])); } catch (e) { /* */ } };
// El iPhone cierra la app si se le pasan muchos videos de una: se comparten en tandas chicas, un toque por tanda.
// Van de a 6. El tope de peso queda solo para los videos pesados (calidad Alta o muy largos): seis videos de calidad
// Normal de hasta unos 45 s (28 MB cada uno) entran siempre. Con el tope de antes (60 MB), un video normal de 24 MB
// ya cortaba la tanda en 2. Nadie midió cuánto aguanta el iPhone: si con 6 se cierra, bajar estos dos números.
const BATCH_MAX = 6, BATCH_BYTES = 200 * 1048576;
let batches = [], batchAt = 0;
function makeBatches(vids) {
  const out = []; let cur = [], bytes = 0;
  for (const v of vids) {
    if (cur.length && (cur.length >= BATCH_MAX || bytes + (v.size || 0) > BATCH_BYTES)) { out.push(cur); cur = []; bytes = 0; }
    cur.push(v); bytes += v.size || 0;
  }
  if (cur.length) out.push(cur);
  return out;
}
function updateSelBar() {
  const shown = galleryVids.filter((v) => visibleIds.has(v.id));
  const pending = shown.filter(isPending);
  $('galleryList').classList.toggle('selecting', selecting);
  document.querySelectorAll('#galleryList .gpick').forEach((b) => {
    const ids = galSets.get(b.dataset.set) || [];
    const all = ids.length > 0 && ids.every((id) => selected.has(id));
    b.textContent = all ? '✓ Elegidos' : 'Elegir estos'; b.classList.toggle('on', all);
  });
  $('galSelBar').classList.toggle('hidden', !selecting);
  $('btnGalSelect').classList.toggle('hidden', selecting || !galleryVids.length);
  const inBatches = batches.length > 0;
  $('btnGalShare').textContent = inBatches ? `Compartir tanda ${batchAt + 1} de ${batches.length} (${batches[batchAt].length === 1 ? '1 video' : batches[batchAt].length + ' videos'})`
    : selected.size ? (selected.size === 1 ? 'Compartir 1 video' : `Compartir ${selected.size} videos`) : 'Tocá los videos que quieras';
  $('btnGalShare').disabled = !inBatches && !selected.size;
  // En "Sin editar" lo principal es editar; en "Editados" es compartir, y además se pueden volver a editar.
  const sinEditar = galKind === 'original', cuantos = selected.size === 1 ? '1 video' : selected.size + ' videos';
  $('btnGalSelect').textContent = sinEditar ? 'Elegir varios (para editarlos o compartirlos)' : 'Elegir varios (para compartirlos o volver a editarlos)';
  $('btnGalEdit').classList.toggle('hidden', inBatches);
  $('btnGalEdit').disabled = !selected.size;
  $('btnGalEdit').textContent = sinEditar ? (selected.size ? '✨ Editar ' + cuantos + ' con lo del evento' : '✨ Editar los elegidos')
    : selected.size ? '✨ Volver a editar ' + cuantos : '✨ Volver a editar los elegidos';
  for (const [id, main] of [['btnGalEdit', sinEditar && !inBatches], ['btnGalShare', !sinEditar || inBatches]]) {
    const b = $(id); b.classList.toggle('primary', main); b.classList.toggle('tall', main); b.classList.toggle('small', !main);
  }
  $('btnGalAll').classList.toggle('hidden', inBatches);
  $('btnGalAll').textContent = selected.size ? 'Ninguno' : pending.length && pending.length < shown.length ? 'Los que faltan' : shown.length < galleryVids.length ? 'Todos los que se ven' : 'Todos';
  document.querySelectorAll('#galleryList .gitem').forEach((el) => {
    el.classList.toggle('sel', selecting && selected.has(el.dataset.id));
    el.classList.toggle('shared', sharedIds.has(el.dataset.id));
  });
}
function setSelecting(on) { selecting = on; selected.clear(); batches = []; batchAt = 0; updateSelBar(); }
function selectAllOrNone() {
  if (selected.size) { selected.clear(); updateSelBar(); return; }
  // (en "Sin editar": los que todavía no se editaron desde acá; en "Editados": los que faltan compartir)
  // Solo de los grupos abiertos: no se elige nada que no se esté viendo.
  const shown = galleryVids.filter((v) => visibleIds.has(v.id)), pending = shown.filter(isPending);
  (pending.length ? pending : shown).forEach((v) => selected.add(v.id));
  updateSelBar();
}
// Editar varios de una sola vez, uno atrás del otro, con todo lo que tenga puesto el evento (texto, marco, velocidades
// y música). No borra ni reemplaza nada: cada uno queda como un video editado nuevo y lo que había sigue donde está.
// Si uno sale sin su música, se frena ahí y dice por qué, para no terminar con otra tanda muda. Los que ya se
// hicieron se saltean: si se corta por la mitad, se vuelven a elegir, se toca de nuevo y sigue con los que faltan.
// En "Sin editar" se eligen los originales. En "Editados" se eligen los ya editados y se vuelve a editar el original
// de cada uno (una sola vez por original, aunque se hayan elegido el viejo y el nuevo).
async function editSelected() {
  const chosen = galleryVids.filter((v) => selected.has(v.id));
  if (!chosen.length) return;
  if (galKind === 'original') {
    const fresh = chosen.filter((v) => !editedFrom.has(v.id));
    if (!fresh.length && !confirm((chosen.length === 1 ? 'Ese video ya está editado' : 'Esos ' + chosen.length + ' videos ya están editados') + '. ¿Hacerlos de nuevo?')) return;
    return editBatch(fresh.length ? fresh : chosen, { skipped: fresh.length ? chosen.length - fresh.length : 0 });
  }
  const link = galData.orig;
  const con = chosen.filter((v) => link.has(v.id)), sin = chosen.length - con.length;
  const porque = ' guardado su video sin editar (pasa si el teléfono tenía poco lugar cuando se grabó, o si se borró).';
  if (!con.length) { alert((sin === 1 ? 'Ese video no se puede volver a editar: no tiene' : 'Esos ' + sin + ' videos no se pueden volver a editar: no tienen') + porque); return; }
  const fresh = con.filter((v) => !galData.old.has(v.id));
  if (!fresh.length && !confirm((con.length === 1 ? 'Ese video ya se volvió a editar' : 'Esos ' + con.length + ' videos ya se volvieron a editar') + '. ¿Hacerlos de nuevo?')) return;
  const origs = new Map((fresh.length ? fresh : con).map((v) => [link.get(v.id).id, link.get(v.id)]));
  const todos = new Set(con.map((v) => link.get(v.id).id));
  return editBatch([...origs.values()], { skipped: todos.size - origs.size, redo: true,
    extra: sin ? (sin === 1 ? 'A 1 de los elegidos no se lo pudo volver a editar: no tiene' : 'A ' + sin + ' de los elegidos no se los pudo volver a editar: no tienen') + porque : '' });
}
// vids: los videos sin editar que se van a editar. redo: se llegó desde "Editados" (se están volviendo a editar).
async function editBatch(vids, { skipped = 0, redo = false, extra = '' } = {}) {
  vids = [...vids].sort((a, b) => a.created - b.created);
  const s = state.settings;
  if (!state.tracks.some((t) => t.enabled !== false) && !confirm('No hay ninguna canción prendida en Preparar evento → Música: los videos van a salir SIN música.\n\n¿Editarlos igual?')) return;
  const canvas = $('renderCanvas');
  canvas.classList.remove('hidden'); $('cam').classList.add('hidden'); $('btnShutter').disabled = true;
  show('screen-record');
  keepAwake(true);
  const ctrl = new AbortController(); state.abort = ctrl;
  const n = vids.length;
  let done = 0, stop = '';
  try {
    const assets = await getOverlayAssets(), endCard = await getEndCard();
    for (let i = 0; i < n && !stop; i++) {
      const v = vids[i], tag = (i + 1) + ' de ' + n;
      if (await lowSpace()) { stop = 'queda poco lugar en el teléfono. Compartí y borrá videos viejos (por ejemplo los que salieron sin música) y tocá de nuevo: sigue con los que faltan'; break; }
      busy('Preparando el video ' + tag + '…', i / n, true);
      const raw = v.kind === 'raw' && v.fps ? v : null;
      const clip = raw ? { blob: raw.blob, fps: raw.fps, seconds: raw.duration, width: raw.width, height: raw.height, frames: raw.frames }
        : await normalizeClip(v.blob, { fps: s.capture.fps, res: s.capture.res, maxSeconds: 60 });
      if (ctrl.signal.aborted) throw Object.assign(new Error('cancelado'), { name: 'AbortError' });
      const music = await pickMusic();
      const res = await renderVideo({ clip, settings: s, overlayImage: assets, endCard, music, nextMusic: musicFallback(), canvas, signal: ctrl.signal, onProgress: (p) => busy('Editando el video ' + tag + '… ' + Math.round(p * 100) + '%', (i + p) / n, true) });
      if (music && !res.audio) { stop = 'el video ' + tag + ' salió sin música (' + (res.audioError || 'la canción falló') + ') con “' + music.name + '”. Ese no se guardó'; break; }
      // (lo grabado sin achicar pasa a ser un original achicado, con otro número: el editado apunta a ese)
      const srcId = raw ? db.uid() : v.id;
      const newId = db.uid();
      await db.put('videos', { id: newId, created: Date.now(), kind: 'edited', cloud: null, name: videoName('360'), blob: res.blob, size: res.blob.size, duration: res.duration, ...audioNote(music, res), ...eventNote(), from: srcId });
      await saveThumb(newId, res.thumb);
      if (raw) await keepOriginal(clip, raw.id, srcId, raw, res.thumbClean);
      else if (!galThumbs.has(v.id)) await saveThumb(v.id, res.thumbClean); // (de paso, el original se queda con su miniatura)
      done++;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') stop = 'la cancelaste';
    else { console.error(e); stop = e && e.name === 'QuotaExceededError' ? 'no hay más lugar en el teléfono' : 'hubo un error (' + ((e && e.message) || e) + ')'; }
  } finally {
    state.abort = null; busy(false); keepAwake(false);
    canvas.classList.add('hidden'); $('cam').classList.remove('hidden'); $('btnShutter').disabled = false;
  }
  setSelecting(false);
  if (done) galKind = 'edited';
  await renderGallery();
  show('screen-gallery');
  const guardados = (done === 1 ? '1 video quedó guardado' : done + ' videos quedaron guardados') + ' en Galería → Editados';
  const antes = redo ? (done === 1 ? ' Es un video nuevo: el de antes sigue ahí, marcado “rehecho”.' : ' Son videos nuevos: los de antes siguen ahí, marcados “rehecho”.') : ' Los originales siguen en Sin editar.';
  alert((stop ? 'La edición se frenó: ' + stop + '.\n\n' + (done ? 'Hasta ahí, ' + guardados + ' (de ' + n + ').' + (redo ? antes : '') : 'No se editó ninguno.')
    : 'Listo: ' + guardados + '.' + antes + (skipped ? ' (' + skipped + (redo ? (skipped === 1 ? ' ya estaba vuelto a editar y se salteó.)' : ' ya estaban vueltos a editar y se saltearon.)') : ' ya estaban editados y se saltearon.)') : ''))
    + (extra ? '\n\n' + extra : ''));
}
// Comparte los elegidos: en el iPhone se elige Drive o "Guardar en Archivos". Si son muchos, van en tandas.
async function shareSelected() {
  if (!batches.length) {
    const vids = galleryVids.filter((v) => selected.has(v.id));
    if (!vids.length) return;
    batches = makeBatches(vids); batchAt = 0;
  }
  const vids = batches[batchAt];
  const files = vids.map((v) => new File([v.blob], v.name + '.mp4', { type: 'video/mp4' }));
  if (navigator.share) {
    if (navigator.canShare && !navigator.canShare({ files })) { toast('Este teléfono no deja compartir estos videos juntos: abrilos de a uno y usá Compartir.', 6000); updateSelBar(); return; }
    try { sharing = true; await navigator.share({ files }); sharing = false; touch(); } catch (e) {
      sharing = false; touch();
      updateSelBar();
      if (e.name !== 'AbortError') { console.warn(e); toast('No se pudo compartir esta tanda. Tocá de nuevo para reintentar.', 6000); }
      return;
    }
  } else {
    for (const f of files) { // (en la computadora: se descargan uno por uno)
      const u = URL.createObjectURL(f); const l = document.createElement('a'); l.href = u; l.download = f.name; document.body.appendChild(l); l.click(); l.remove();
      setTimeout(() => URL.revokeObjectURL(u), 60000);
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  vids.forEach((v) => { sharedIds.add(v.id); selected.delete(v.id); }); saveShared();
  batchAt++;
  if (batchAt >= batches.length) { toast('Listo: se compartieron todos. Siguen guardados en la galería.', 5000); setSelecting(false); } else { toast(`Tanda ${batchAt} lista. Tocá el botón para la siguiente.`, 4000); updateSelBar(); }
}
// Editar un video que no está editado: uno de la galería ("Sin editar") o uno del teléfono. Le aplica todo lo del
// evento elegido (velocidades, efectos, texto, marco, música) y lo guarda en la galería como editado.
async function editVideo(src) {
  const s = state.settings;
  let clip;
  const raw = src.rec && src.rec.kind === 'raw' && src.rec.fps ? src.rec : null;
  if (raw) clip = { blob: raw.blob, fps: raw.fps, seconds: raw.duration, width: raw.width, height: raw.height, frames: raw.frames };
  else {
    busy('Preparando el video…', 0);
    try { clip = await normalizeClip(src.blob, { fps: s.capture.fps, res: s.capture.res, maxSeconds: 60, onProgress: (p) => busy('Preparando el video…', p) }); }
    catch (e) { console.error(e); busy(false); toast('No se pudo usar ese video: ' + (e.message || e), 6000); return; }
    busy(false);
  }
  $('resultVideo').pause();
  await processClip(clip, 'edit', { rawId: raw ? raw.id : null, rawRec: raw, srcId: src.rec ? src.rec.id : null });
}
function releaseGallery() { for (const u of galleryUrls) URL.revokeObjectURL(u); galleryUrls = []; }
// Al salir de la galería se suelta lo que tenía en memoria, y la cola de fotos deja de trabajar.
function closeGallery() {
  galRun++; releaseGallery(); thumbQueue = [];
  for (const u of thumbUrls.values()) URL.revokeObjectURL(u);
  thumbUrls.clear();
  galData = null; $('galleryList').innerHTML = '';
}
async function loadGallery() {
  const stamp = db.rev.videos, had = new Set(galThumbs.keys());
  const all = (await db.all('videos')).sort((a, b) => b.created - a.created);
  // las miniaturas guardadas (y se borran las de videos que ya no están)
  const have = new Set(all.map((v) => v.id)), saved = new Set();
  for (const t of await db.byKind('thumb')) {
    if (!have.has(t.vid)) { db.del('assets', t.id).catch(() => {}); continue; }
    saved.add(t.vid);
    if (!galThumbs.has(t.vid)) galThumbs.set(t.vid, t.blob);
  }
  // (de las que había en memoria se sacan las que ya no están guardadas; las que se sumaron mientras se leía, quedan)
  for (const id of [...galThumbs.keys()]) if (!have.has(id) || (had.has(id) && !saved.has(id))) galThumbs.delete(id);
  for (const [id, u] of [...thumbUrls]) if (!galThumbs.has(id)) { URL.revokeObjectURL(u); thumbUrls.delete(id); }
  const byId = new Map(all.map((v) => [v.id, v]));
  thumbQueue = thumbQueue.map((v) => byId.get(v.id)).filter(Boolean); // (los que siguen estando, recién leídos)
  const u = await db.usage();
  galData = { stamp, all, ids: have, usage: u, low: !!(u && u.quota && (u.usage || 0) / u.quota > 0.8), ...linkOriginals(all) };
}
// Muestra la galería. Si no cambió ningún video desde la última lectura, solo vuelve a dibujar (al instante).
async function renderGallery() {
  const run = ++galRun;
  if (galStale) { // (volvió de segundo plano: nada de lo que había en memoria se da por bueno)
    galStale = false; galData = null; galThumbs.clear(); thumbFail.clear();
    for (const u of thumbUrls.values()) URL.revokeObjectURL(u);
    thumbUrls.clear();
  }
  for (let i = 0; i < 2 && (!galData || galData.stamp !== db.rev.videos); i++) { // (dos intentos, por si se guardó algo justo mientras leía)
    if (!galLoad) { const p = loadGallery().finally(() => { if (galLoad === p) galLoad = null; }); galLoad = p; }
    await galLoad;
    if (run !== galRun) return; // (mientras leía se pidió otra cosa: dibuja el pedido más nuevo)
  }
  drawGallery();
}
function drawGallery() {
  releaseGallery();
  const list = $('galleryList'); list.innerHTML = '';
  const all = galData.all, u = galData.usage;
  const nOrig = all.filter((v) => v.kind !== 'edited').length, nEd = all.length - nOrig;
  editedFrom = new Set(all.filter((v) => v.kind === 'edited' && v.from && v.audio !== false).map((v) => v.from));
  const sinFoto = [];
  if (galKind === 'original' && !nOrig) galKind = 'edited';
  const vids = all.filter((v) => (v.kind !== 'edited') === (galKind === 'original'));
  galleryVids = vids;
  for (const id of [...selected]) if (!vids.some((v) => v.id === id)) selected.delete(id);
  galInfo();
  $('storageInfo').title = `${fmtBytes(all.reduce((a, v) => a + (v.size || 0), 0))}${u ? ` · espacio usado por la app ${fmtBytes(u.usage || 0)}` : ''}`;
  const kb = $('galKindChips');
  kb.classList.toggle('hidden', !nOrig);
  kb.innerHTML = '';
  for (const [k, name] of [['edited', 'Editados (' + nEd + ')'], ['original', 'Sin editar (' + nOrig + ')']]) { const b = document.createElement('button'); b.className = 'chip' + (galKind === k ? ' on' : ''); b.textContent = name; b.onclick = () => { if (galKind === k) return; galKind = k; setSelecting(false); renderGallery(); }; kb.appendChild(b); }
  $('galHelp').classList.toggle('hidden', !vids.length);
  if (!vids.length) { list.innerHTML = '<p class="muted">Todavía no hay videos guardados. Los que grabes aparecen acá.</p>'; setSelecting(false); return; }
  const groups = groupVideos(vids);
  galSets = new Map(); visibleIds = new Set();
  const cuantos = (n) => (n === 1 ? '1 video' : n + ' videos');
  groups.forEach((g, gi) => {
    const open = galOpen.has(g.id) ? galOpen.get(g.id) : gi === 0;
    const ids = g.vids.map((v) => v.id);
    galSets.set(g.id, ids);
    const head = document.createElement('div'); head.className = 'ghead' + (open ? '' : ' closed'); head.dataset.g = g.id;
    head.innerHTML = '<button class="gtoggle"><b></b><small></small></button><button class="btn small gpick"></button>';
    head.querySelector('b').textContent = (open ? '▾ ' : '▸ ') + g.title;
    head.querySelector('small').textContent = dayText(g.from) + ' · ' + (hhmm(g.from) === hhmm(g.to) ? hhmm(g.from) : hhmm(g.from) + ' a ' + hhmm(g.to)) + ' · ' + cuantos(ids.length);
    head.querySelector('.gtoggle').onclick = () => {
      if (open && selecting && !batches.length) ids.forEach((id) => selected.delete(id)); // (lo que se cierra deja de estar elegido)
      galOpen.set(g.id, !open); renderGallery();
    };
    head.querySelector('.gpick').dataset.set = g.id;
    head.querySelector('.gpick').onclick = () => pickSet(g.id);
    list.appendChild(head);
    if (!open) return;
    const hourOf = (v) => { const d = new Date(v.created); return d.toDateString() + ' ' + d.getHours(); };
    const hours = new Set(g.vids.map(hourOf)).size;
    let hour = null;
    for (const v of g.vids) {
      visibleIds.add(v.id);
      if (hours > 1 && hourOf(v) !== hour) { // separador de hora (solo si el grupo tiene más de una)
        hour = hourOf(v);
        const hid = g.id + '#' + hour, hv = g.vids.filter((x) => hourOf(x) === hour);
        galSets.set(hid, hv.map((x) => x.id));
        const sub = document.createElement('div'); sub.className = 'ghour';
        sub.innerHTML = '<span></span><button class="btn small gpick"></button>';
        sub.querySelector('span').textContent = new Date(v.created).getHours() + ' hs · ' + cuantos(hv.length);
        sub.querySelector('.gpick').dataset.set = hid;
        sub.querySelector('.gpick').onclick = () => pickSet(hid);
        list.appendChild(sub);
      }
      addTile(v);
    }
  });
  function addTile(v) {
    const el = document.createElement('button'); el.className = 'gitem';
    const d = new Date(v.created);
    const mudo = v.kind === 'edited' && (v.audio === false || v.audio === null), viejo = v.kind === 'edited' && galData.old.has(v.id);
    const tag = v.kind === 'raw' ? '<span class="tag">sin terminar</span>'
      : viejo ? '<span class="tag ' + (mudo ? 'mute' : 'old') + '">' + (mudo ? '🔇' : '↻') + ' rehecho</span>'
      : mudo ? '<span class="tag mute">🔇 sin música</span>'
      : v.kind !== 'edited' && editedFrom.has(v.id) ? '<span class="tag done">✓ ya editado</span>' : '';
    el.innerHTML = `<img class="th" alt="" decoding="async">${tag}<span class="meta">${p2(d.getHours())}:${p2(d.getMinutes())} · ${Math.round(v.duration || 0)} s</span>`;
    el.title = v.name;
    el.dataset.id = v.id;
    list.appendChild(el);
    if (!tilePicture(el, v)) sinFoto.push(v);
    el.onclick = () => {
      if (selecting) { if (batches.length) return; selected.has(v.id) ? selected.delete(v.id) : selected.add(v.id); updateSelBar(); return; }
      state.resultFrom = 'gallery';
      showResult({ blob: v.blob, duration: v.duration || 0, width: '', height: '', name: v.name }, null);
      state.viewing.id = v.id; state.viewing.kind = v.kind; state.viewing.rec = v; state.viewing.cloud = v.cloud || null; showQr();
      // (un editado se vuelve a editar desde su original; si no lo tiene guardado, no hay con qué)
      const src = v.kind === 'edited' ? (galData && galData.orig.get(v.id)) || null : v;
      state.viewing.src = src;
      $('btnEditThis').classList.toggle('hidden', !src);
      $('btnEditThis').textContent = v.kind === 'edited' ? '✨ Volver a editar este video' : '✨ Editar este video';
      $('resultInfo').textContent = `${v.kind !== 'edited' ? 'Sin editar · ' : ''}${p2(d.getDate())}/${p2(d.getMonth() + 1)} a las ${p2(d.getHours())}:${p2(d.getMinutes())} · ${fmtBytes(v.size || 0)}${audioLabel(v) ? ' · ' + audioLabel(v) : ''}${v.flash ? ' · 💡 flash: ' + v.flash : ''}`;
    };
  }
  updateSelBar();
  if (sinFoto.length) wantThumbs(sinFoto);
}

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// ---------- QR del video (Google Drive) ----------
// El QR lleva a la página del puente, que muestra el video cuando terminó de subirse (y avisa si todavía falta).
function showQr() {
  const v = state.viewing, out = state.settings.output, box = $('qrBox');
  if (!BETA || !v || !v.cloud || !driveReady(out)) { box.classList.add('hidden'); return; }
  const link = shareLink(out, v.cloud.name);
  try { drawQr($('qrCanvas'), link, { size: 480 }); box.dataset.link = link; box.classList.remove('hidden'); } catch (e) { console.warn(e); box.classList.add('hidden'); }
}
// Sube de a uno los videos que faltan (los editados), sin molestar mientras se graba o se edita. Sin internet espera y reintenta.
let pumping = false, pumpTimer = null;
async function pumpUploads() {
  const out = state.settings.output;
  if (!BETA || pumping || !driveReady(out)) return;
  pumping = true; clearTimeout(pumpTimer);
  let again = 0;
  try {
    for (;;) {
      const v = (await db.all('videos')).filter((x) => x.kind === 'edited' && x.cloud && !x.cloud.done).sort((a, b) => a.created - b.created)[0];
      if (!v) break;
      if (recording || state.abort) { again = 5000; break; }
      try {
        await driveUpload(out, { event: v.cloud.event, name: v.cloud.name, blob: v.blob });
        v.cloud.done = true; await db.put('videos', v); state.cloudErr = '';
        updateCount();
      } catch (e) { state.cloudErr = e.offline ? 'sin internet' : e.message; again = e.offline ? 20000 : 60000; break; }
    }
  } catch (e) { console.warn(e); again = 60000; }
  pumping = false;
  if (again) pumpTimer = setTimeout(pumpUploads, again);
  updateCount();
}

// ---------- mandar por WhatsApp a un número sin agendarlo ----------
// Arma el link wa.me con el número y el mensaje preparado. El video no se puede adjuntar desde un link: primero se
// copia (hoja de compartir → Copiar) y después se abre el chat para pegarlo.
function waLink(raw) {
  const out = state.settings.output;
  let d = String(raw || '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length < 8) return '';
  const pre = String(out.waPrefix || '').replace(/\D/g, '');
  if (pre && !(d.startsWith(pre) && d.length > 11)) d = pre + d;
  return 'https://wa.me/' + d + (out.waMessage ? '?text=' + encodeURIComponent(out.waMessage) : '');
}
function bindWhatsApp() {
  const num = $('waNumber'), open = $('waOpen');
  const upd = () => { const l = waLink(num.value); open.classList.toggle('off', !l); if (l) open.href = l; else open.removeAttribute('href'); open.textContent = l ? '2 · Abrir el chat de ' + num.value.trim() : '2 · Abrir el chat'; };
  num.oninput = upd;
  $('btnWa').onclick = () => { num.value = ''; upd(); $('waPanel').classList.remove('hidden'); setTimeout(() => num.focus(), 50); };
  $('btnWaClose').onclick = () => $('waPanel').classList.add('hidden');
  $('btnWaCopy').onclick = () => { const v = state.viewing; if (v) shareBlob(v.blob, v.name + '.mp4', { button: 'btnWaCopy' }).then((ok) => markShared(ok)); };
  open.addEventListener('click', () => markShared(true));
}
function markShared(ok) { const v = state.viewing; if (BETA && ok && v && v.id && v.kind === 'edited') { sharedIds.add(v.id); saveShared(); } }

// ---------- cuidar la batería: cerrar el resultado solo y pantalla en descanso ----------
// Sin tocar nada: (1) el video del resultado deja de reproducirse y se vuelve al inicio (o a la cámara si se graba
// con el giro); (2) pasado más tiempo, la pantalla queda negra y trabada hasta deslizar: se apaga la cámara y no hay
// nada moviéndose. No bloquea el teléfono. En pantallas OLED (la mayoría de los iPhone desde el X) lo negro casi no gasta.
let lastTouch = Date.now();
let sharing = false;
let idleOn = false;
const working = () => recording || !!state.abort || !$('busy').classList.contains('hidden') || sharing;
function touch() { lastTouch = Date.now(); }
function giroActivo() { return !!state.settings.capture.motionStart && !motionPaused; }
function closeResultIfIdle() {
  const secs = +state.settings.output.resultSeconds || 0;
  if (!secs || !$('screen-result').classList.contains('active') || state.resultFrom === 'preview' || working()) return;
  if (Date.now() - lastTouch < secs * 1000) return;
  $('resultVideo').pause();
  if (state.resultFrom === 'gallery') { renderGallery(); show('screen-gallery'); }
  else if (giroActivo()) goRecord(); // (con el giro, queda lista para el próximo)
  else { show('screen-home'); renderSummary(); }
}
function setIdle(on) {
  if (on === idleOn) return;
  idleOn = on;
  $('idle').classList.toggle('hidden', !on);
  if (on) {
    $('idleName').textContent = 'Booth 360 · ' + (state.settings.profileName || '');
    $('idleKnob').style.transform = '';
    try { $('resultVideo').pause(); } catch (e) { /* */ }
    stopPreview();
    // la cámara es lo que más gasta: se apaga, salvo que se esté esperando el giro de la plataforma
    const enCamara = $('screen-record').classList.contains('active');
    if (!(enCamara && giroActivo())) { stopCamera(); if (enCamara) { show('screen-home'); renderSummary(); } }
  } else {
    touch();
    if ($('screen-result').classList.contains('active')) $('resultVideo').play().catch(() => {});
  }
}
function bindIdle() {
  for (const ev of ['pointerdown', 'keydown', 'touchstart', 'input', 'click', 'change']) document.addEventListener(ev, () => { if (!idleOn) touch(); }, { capture: true, passive: true });
  // el control Bluetooth también la despierta
  document.addEventListener('keydown', () => { if (idleOn) setIdle(false); }, true);
  setInterval(() => {
    if (idleOn || working()) { if (working()) touch(); return; }
    closeResultIfIdle();
    const secs = +state.settings.output.idleSeconds || 0;
    if (secs && Date.now() - lastTouch >= secs * 1000) setIdle(true);
  }, 1000);
  // deslizar para seguir
  const slide = $('idleSlide'), knob = $('idleKnob');
  let x0 = null, max = 0;
  const move = (dx) => { knob.style.transform = 'translateX(' + Math.max(0, Math.min(max, dx)) + 'px)'; };
  // (el movimiento y el final se escuchan en toda la pantalla: el dedo suele salirse de la barra al deslizar)
  slide.addEventListener('pointerdown', (e) => { x0 = e.clientX; max = slide.clientWidth - knob.offsetWidth - 8; });
  window.addEventListener('pointermove', (e) => { if (x0 !== null) move(e.clientX - x0); });
  const end = (e) => { if (x0 === null) return; const dx = e.clientX - x0; x0 = null; if (dx >= max * 0.7) setIdle(false); else move(0); };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', () => { if (x0 !== null) { x0 = null; move(0); } });
}

// ---------- arranque ----------
async function init() {
  document.body.classList.toggle('beta', BETA);
  try { const m = sessionStorage.getItem('booth360.betaMsg'); if (m) { sessionStorage.removeItem('booth360.betaMsg'); setTimeout(() => toast(m === 'on' ? 'Beta prendida: ya están las funciones nuevas' : 'Beta apagada: la app quedó como antes', 4000), 600); } } catch (e) { /* */ }
  if ('serviceWorker' in navigator && window.isSecureContext) { navigator.serviceWorker.register('./sw.js').catch(() => {}); }
  db.persist();
  await loadTracks();
  const s = state.settings;
  if (s.overlay.emoji && s.overlay.emoji.trim() && overlayParts(s.overlay).text) {
    const o = s.overlay;
    const lines = Math.max(1, (o.text || '').trim().split('\n').length);
    const up = ((o.size || 100) * (lines * 1.1 + 0.9)) / 2 / 1280;
    o.stickers = [...(o.stickers || []), { id: db.uid(), emoji: o.emoji.trim(), x: o.x ?? 0.5, y: Math.max(0.06, (o.y ?? 0.8) - up - 0.01), size: Math.max(0.1, ((o.size || 100) * 0.8) / 720) }];
    o.emoji = '';
    saveSettings(s);
  }
  ensureProfile();
  try { saveSettings(s); syncProfile(); } catch (e) { console.warn(e); }
  $('btnGoRecord').onclick = goRecord;
  const openSettings = (sec) => {
    show('screen-settings');
    if (sec) {
      document.querySelectorAll('#screen-settings details.card').forEach((d) => { d.open = d.id === sec; });
      const el = $(sec); if (el) setTimeout(() => el.scrollIntoView({ block: 'start' }), 30);
    }
    updateTestInfo();
    drawOverlayPreview();
    musicReport();
  };
  // "Preparar evento" se abre manteniéndolo apretado: es contra toques sin querer del personal, no una clave.
  // (un click que no viene de un dedo —las pruebas automáticas— abre directo)
  const lock = $('btnSettings');
  let holdT = null, opened = false;
  const holdEnd = () => { clearTimeout(holdT); holdT = null; lock.classList.remove('holding'); };
  lock.addEventListener('pointerdown', () => { opened = false; lock.classList.add('holding'); holdT = setTimeout(() => { opened = true; holdEnd(); openSettings(null); }, 1500); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) lock.addEventListener(ev, holdEnd);
  lock.addEventListener('contextmenu', (e) => e.preventDefault());
  lock.addEventListener('click', (e) => { if (!e.isTrusted) return openSettings(null); if (!opened) toast('Para preparar el evento, dejá el dedo apretado sobre ese botón'); opened = false; });
  window.__boothPrepare = openSettings;
  window.__boothPick = pickMusic; window.__boothLink = linkOriginals; // (para las pruebas)
  $('btnSettingsBack').onclick = () => { selectOverlayItem(null); $('eventName').blur(); show('screen-home'); renderSummary(); };
  $('btnGallery').onclick = () => { galKind = 'edited'; renderGallery(); show('screen-gallery'); };
  $('btnGalSelect').onclick = () => setSelecting(true);
  $('btnGalDone').onclick = () => setSelecting(false);
  $('btnGalAll').onclick = selectAllOrNone;
  $('btnGalShare').onclick = shareSelected;
  $('btnGalEdit').onclick = editSelected;
  $('btnGalleryBack').onclick = () => { selecting = false; selected.clear(); batches = []; closeGallery(); show('screen-home'); renderSummary(); };
  const workBusy = () => recording || !!state.abort;
  // La ✕ de la cámara: si está en la cuenta regresiva o grabando, cancela esa grabación (no se guarda nada).
  $('btnRecBack').onclick = () => {
    if (recording && !state.abort) { cancelRequested = true; stopRequested = true; $('recStatus').textContent = 'Cancelando…'; return; }
    if (workBusy()) return toast('Esperá a que termine');
    show('screen-home'); renderSummary();
  };
  $('btnShutter').onclick = startCountdownAndRecord;
  // En la cámara el botón del giro solo lo pone en pausa por un rato (no cambia lo que preparó el dueño).
  $('btnMotion').onclick = async () => {
    if (motionPaused) { // (al reanudar se vuelve a pedir el permiso del sensor: si el teléfono lo niega, sigue en pausa)
      try { await askMotionPermission(); } catch (e) { toast(e.message + ' Se graba con el botón.', 5000); return; }
    }
    motionPaused = !motionPaused; motionArmed = true; updateMotionUi();
    toast(motionPaused ? 'Giro en pausa: se graba con el botón' : 'Vuelve a arrancar sola al girar');
  };
  // Control remoto Bluetooth (tipo teclado o de presentaciones): empieza a grabar, y mientras graba corta antes.
  // En la pantalla del resultado vuelve a la cámara ("Grabar otro").
  const REMOTE_KEYS = new Set(['Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'PageUp', 'PageDown', 'MediaPlayPause']);
  document.addEventListener('keydown', (e) => {
    if (!REMOTE_KEYS.has(e.key) || e.repeat) return;
    const tag = (e.target && e.target.tagName) || '';
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) && e.target.id !== 'btnShutter') return; // (escribiendo en un campo)
    if ($('screen-record').classList.contains('active')) {
      e.preventDefault();
      if (recording) { if (capturing) stopRequested = true; }
      else if (recordReady()) startCountdownAndRecord();
    } else if ($('screen-result').classList.contains('active') && state.resultFrom === 'record' && $('busy').classList.contains('hidden')) {
      e.preventDefault();
      $('btnAgain').click();
    } else if ($('screen-home').classList.contains('active')) { // (después de que el resultado se cerró solo)
      e.preventDefault();
      goRecord();
    }
  });
  $('btnShare').onclick = () => state.viewing && shareBlob(state.viewing.blob, state.viewing.name + '.mp4').then((ok) => markShared(ok));
  bindWhatsApp();
  window.addEventListener('online', pumpUploads);
  pumpUploads();
  $('btnResultDelete').onclick = async () => {
    const v = state.viewing;
    if (!v || !v.id || !confirm('¿Borrar este video? No se puede deshacer.')) return;
    $('resultVideo').pause();
    await db.del('videos', v.id);
    renderGallery(); show('screen-gallery');
  };
  $('btnAgain').onclick = () => { $('resultVideo').pause(); goRecord(); };
  $('btnEditThis').onclick = () => { const v = state.viewing, src = v && (v.src || v.rec); if (src && src.blob) editVideo({ blob: src.blob, rec: src }); };
  $('editFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) editVideo({ blob: f }); };
  // ✕ del resultado: vuelve a donde se estaba (inicio después de grabar, galería, o la preparación si era una prueba).
  $('btnResultBack').onclick = () => {
    $('resultVideo').pause();
    const from = state.resultFrom;
    if (from === 'gallery') { renderGallery(); show('screen-gallery'); }
    else if (from === 'preview') { show('screen-settings'); updateTestInfo(); }
    else { show('screen-home'); renderSummary(); }
  };
  $('btnBusyCancel').onclick = () => { if (state.abort) state.abort.abort(); };
  const installed = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  $('homeHint').classList.toggle('hidden', installed);
  bindIdle();
  renderPresets(); renderSegments(); bindSettings(); bindProfiles(); renderMusicList(); renderSummary(); checkSupport(); updateMotionUi();
  document.addEventListener('visibilitychange', () => { if (document.hidden) { stopTorch(); galStale = true; } });
  window.__booth = state; // para depuración
}

init();
