// Puntos fuertes de una canción: desde dónde conviene que suene en un video corto (el estribillo, la entrada del ritmo,
// el arranque si ya es fuerte…), como los puntos que marcan las redes al elegir música. Instagram no publica los suyos:
// estos se calculan escuchando la canción.
//   - la ventana de 30 s con más energía (los graves pesan más): la parte más fuerte de la canción;
//   - los momentos donde la canción "sube" (lo que sigue suena bastante más fuerte que lo anterior): entradas de
//     estribillo o del ritmo;
//   - el arranque, si no es una introducción suave.
// De todos se eligen los mejores, separados entre sí, y cada uno se corre al golpe de graves más cercano para que
// empiece justo sobre el bombo. Sirve igual en el teléfono (app) y en la PC (herramientas/armar-evento.js).
//
// samples: Float32Array (un canal) · sampleRate · need: segundos de música que necesita el video · max: cuántos puntos
// Devuelve los segundos de inicio, en orden.
export function findHighlights(samples, sampleRate, { need = 40, max = 4 } = {}) {
  const HOP = 0.1;
  const hop = Math.max(1, Math.round(sampleRate * HOP));
  const frames = Math.floor(samples.length / hop);
  const dur = frames * HOP;
  if (frames < 50) return [0];
  // energía total y de graves cada 0,1 s (se lee 1 de cada `stride` muestras: alcanza y es rápido en el teléfono)
  const stride = Math.max(1, Math.floor(sampleRate / 11025));
  const E = new Float64Array(frames), LO = new Float64Array(frames);
  let lp = 0;
  for (let i = 0; i < frames; i++) {
    let s = 0, sl = 0, n = 0;
    for (let j = 0; j < hop; j += stride) { const v = samples[i * hop + j]; lp += 0.06 * (v - lp); s += v * v; sl += lp * lp; n++; }
    LO[i] = Math.sqrt(sl / n);
    E[i] = Math.sqrt(s / n) + 1.5 * LO[i];
  }
  const P = new Float64Array(frames + 1);
  for (let i = 0; i < frames; i++) P[i + 1] = P[i] + E[i];
  const mean = (a, b) => { a = Math.max(0, Math.min(frames, Math.round(a))); b = Math.max(a + 1, Math.min(frames, Math.round(b))); return (P[b] - P[a]) / (b - a); };
  const avg = mean(0, frames) || 1e-9;
  const f = (sec) => Math.round(sec / HOP);
  let first = 0; // donde empieza a sonar (sin el silencio inicial)
  while (first < frames - 1 && E[first] < 0.15 * avg) first++;
  const last = f(dur - need - 3); // tiene que quedar canción para todo el video
  if (last <= first + f(5)) return [Math.max(0, first * HOP - 0.05)];
  const body = f(Math.min(need, 30));
  // al golpe de graves más marcado cerca del punto (de 2 s antes a medio segundo después)
  const snap = (i, back = 20, fwd = 5) => {
    let bj = i, bd = -1;
    for (let k = Math.max(2, i - back); k <= Math.min(Math.min(last, frames - 2), i + fwd); k++) { const d = LO[k] + LO[k + 1] - LO[k - 1] - LO[k - 2]; if (d > bd) { bd = d; bj = k; } }
    return bj;
  };
  const cands = [];
  // 1) la parte más fuerte
  { let best = -1, bi = first; const w = f(30);
    for (let st = Math.max(first, f(5)); st <= last; st++) { const m = mean(st, st + w); if (m > best) { best = m; bi = st; } }
    cands.push({ i: snap(bi, 40, 10), score: 10 }); }
  // 2) donde la canción sube
  { const w = f(8), nov = new Float64Array(frames);
    for (let i = first + w; i <= last; i++) nov[i] = mean(i, i + w) - mean(i - w, i);
    const near = f(6);
    for (let i = first + w; i <= last; i++) {
      if (nov[i] < 0.12 * avg) continue;
      let top = true;
      for (let k = Math.max(first + w, i - near); k <= Math.min(last, i + near); k++) if (nov[k] > nov[i]) { top = false; break; }
      if (top) cands.push({ i: snap(i), score: 0.6 * nov[i] / avg + mean(i, i + body) / avg });
    } }
  // 3) el arranque, si ya suena con fuerza
  { const m = mean(first, first + body) / avg; if (m >= 0.6) cands.push({ i: first, score: 0.9 * m }); }
  // los mejores, sin que queden pegados
  const sep = f(Math.max(15, Math.min(need * 0.6, dur / 6)));
  const out = [];
  for (const c of cands.sort((a, b) => b.score - a.score)) {
    if (out.length >= max) break;
    if (out.every((o) => Math.abs(o - c.i) >= sep)) out.push(c.i);
  }
  return out.sort((a, b) => a - b).map((i) => Math.max(0, +(i * HOP - 0.05).toFixed(2)));
}
