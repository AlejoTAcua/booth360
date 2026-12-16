// Marcos listos: se dibujan en el momento (sin Canva) como un PNG sin fondo de 1080×1920, igual que un marco subido.
// Cada uno trae también cómo conviene el texto (letra, color, lugar). El centro queda libre: ahí está la gente.
const W = 1080, H = 1920;
const GOLD = '#f2c35a', GOLDL = '#fbe8a8', GOLDD = '#b8892f';

function gold(g, x0, y0, x1, y1) { const gr = g.createLinearGradient(x0, y0, x1, y1); gr.addColorStop(0, GOLDL); gr.addColorStop(0.5, GOLD); gr.addColorStop(1, GOLDD); return gr; }
function rnd(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function spark(g, x, y, r, col) { g.fillStyle = col; g.beginPath(); for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); g.quadraticCurveTo(x, y, x + Math.cos(a + Math.PI / 2) * r, y + Math.sin(a + Math.PI / 2) * r); } g.closePath(); g.fill(); }
function star(g, x, y, r, col, rot = 0) { g.fillStyle = col; g.beginPath(); for (let i = 0; i < 10; i++) { const a = rot - Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.46 : r; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } g.closePath(); g.fill(); }
function heart(g, x, y, s, col) { g.save(); g.translate(x, y); g.fillStyle = col; g.beginPath(); g.moveTo(0, s * 0.9); g.bezierCurveTo(-s * 1.5, -s * 0.1, -s * 0.6, -s * 1.1, 0, -s * 0.35); g.bezierCurveTo(s * 0.6, -s * 1.1, s * 1.5, -s * 0.1, 0, s * 0.9); g.fill(); g.restore(); }
// sombra suave arriba y abajo para que el texto se lea sobre cualquier video
function shade(g, top, bottom, col = '0,0,0') {
  if (top) { const gr = g.createLinearGradient(0, 0, 0, top); gr.addColorStop(0, `rgba(${col},.55)`); gr.addColorStop(1, `rgba(${col},0)`); g.fillStyle = gr; g.fillRect(0, 0, W, top); }
  if (bottom) { const gr = g.createLinearGradient(0, H - bottom, 0, H); gr.addColorStop(0, `rgba(${col},0)`); gr.addColorStop(1, `rgba(${col},.7)`); g.fillStyle = gr; g.fillRect(0, H - bottom, W, bottom); }
}
// voluta de esquina (dx, dy = hacia adentro)
function corner(g, x, y, s, dx, dy, col) {
  g.save(); g.translate(x, y); g.scale(dx, dy); g.strokeStyle = col; g.lineCap = 'round'; g.lineWidth = Math.max(4, s * 0.07);
  const vol = (cx, cy, r, a0, turns, cw) => { g.beginPath(); for (let i = 0; i <= 40; i++) { const t = i / 40, a = a0 + (cw ? 1 : -1) * t * turns * Math.PI * 2, rr = r * (1 - t * 0.85); const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr; i ? g.lineTo(px, py) : g.moveTo(px, py); } g.stroke(); };
  vol(s * 0.55, s * 0.55, s * 0.5, Math.PI, 1.2, true); vol(s * 1.45, s * 0.32, s * 0.3, Math.PI, 1.1, false); vol(s * 0.32, s * 1.45, s * 0.3, -Math.PI / 2, 1.1, true);
  g.beginPath(); g.moveTo(s * 1.75, s * 0.32); g.quadraticCurveTo(s * 2.3, s * 0.05, s * 2.9, s * 0.2); g.moveTo(s * 0.32, s * 1.75); g.quadraticCurveTo(s * 0.05, s * 2.3, s * 0.2, s * 2.9); g.stroke();
  g.restore();
}
function leafBranch(g, x, y, len, ang, col) {
  g.save(); g.translate(x, y); g.rotate(ang); g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 5; g.lineCap = 'round';
  g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(len * 0.5, -len * 0.12, len, 0); g.stroke();
  for (let i = 1; i <= 7; i++) { const t = i / 7.5, px = len * t, py = -len * 0.12 * 4 * t * (1 - t) * 0.5, l = len * (0.2 - t * 0.07); for (const sd of [-1, 1]) { g.save(); g.translate(px, py); g.rotate(sd * 0.85); g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(l * 0.5, -l * 0.36, l, 0); g.quadraticCurveTo(l * 0.5, l * 0.36, 0, 0); g.fill(); g.restore(); } }
  g.restore();
}
function balloon(g, x, y, r, col) {
  g.strokeStyle = '#ffffffaa'; g.lineWidth = 3; g.beginPath(); g.moveTo(x, y + r * 1.05); g.quadraticCurveTo(x + r * 0.3, y + r * 1.8, x - r * 0.1, y + r * 2.5); g.stroke();
  const gr = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r * 1.15); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.25, col); gr.addColorStop(1, col);
  g.fillStyle = gr; g.beginPath(); g.ellipse(x, y, r * 0.9, r * 1.06, 0, 0, Math.PI * 2); g.fill();
}
function cap(g, x, y, s, ang) {
  g.save(); g.translate(x, y); g.rotate(ang); g.fillStyle = gold(g, -s, -s * 0.4, s, s * 0.4); g.strokeStyle = GOLDD; g.lineWidth = 3; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(-s * 0.55, 0); g.lineTo(-s * 0.55, s * 0.42); g.quadraticCurveTo(0, s * 0.72, s * 0.55, s * 0.42); g.lineTo(s * 0.55, 0); g.closePath(); g.fill(); g.stroke();
  g.beginPath(); g.moveTo(-s, -s * 0.05); g.lineTo(0, -s * 0.42); g.lineTo(s, -s * 0.05); g.lineTo(0, s * 0.32); g.closePath(); g.fill(); g.stroke();
  g.beginPath(); g.moveTo(0, -s * 0.05); g.lineTo(s * 0.78, s * 0.1); g.lineTo(s * 0.78, s * 0.6); g.stroke(); g.restore();
}

export const FRAMES = [
  { id: 'dorado', name: '✨ Dorado (XV)', text: { font: 'Great Vibes', color: '#f5c542', y: 0.84, size: 120, shadow: true, stroke: false },
    draw(g) {
      shade(g, 260, 560);
      g.strokeStyle = gold(g, 0, 0, W, H); g.lineWidth = 9; g.strokeRect(42, 42, W - 84, H - 84); g.lineWidth = 3; g.strokeRect(64, 64, W - 128, H - 128);
      for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) corner(g, dx > 0 ? 84 : W - 84, dy > 0 ? 84 : H - 84, 78, dx, dy, GOLD);
      const r = rnd(7); for (let i = 0; i < 46; i++) { const top = i % 2 === 0; spark(g, 110 + r() * (W - 220), top ? 110 + r() * 240 : H - 420 + r() * 300, 6 + r() * 16, i % 3 ? GOLDL : '#ffffff'); }
    } },
  { id: 'boda', name: '🤍 Boda', text: { font: 'Great Vibes', color: '#ffffff', y: 0.85, size: 120, shadow: true, stroke: false },
    draw(g) {
      shade(g, 220, 560);
      g.strokeStyle = '#ffffffee'; g.lineWidth = 5; g.strokeRect(48, 48, W - 96, H - 96);
      const green = '#dfeadb';
      leafBranch(g, 70, 250, 330, -0.75, green); leafBranch(g, 250, 70, 330, 0.35 + Math.PI / 2 - 1.1, green);
      leafBranch(g, W - 70, H - 250, 330, Math.PI - 0.75, green); leafBranch(g, W - 250, H - 70, 330, Math.PI + 0.8, green);
      const r = rnd(11); for (let i = 0; i < 14; i++) heart(g, 120 + r() * (W - 240), i % 2 ? 110 + r() * 160 : H - 300 + r() * 180, 10 + r() * 14, i % 3 ? '#ffffffcc' : '#ffc2d6');
    } },
  { id: 'egresados', name: '🎓 Egresados', text: { font: 'Bebas Neue', color: '#f5c542', y: 0.86, size: 130, shadow: true, stroke: false },
    draw(g) {
      shade(g, 300, 600, '8,26,54');
      g.strokeStyle = gold(g, 0, 0, W, H); g.lineWidth = 8; g.strokeRect(40, 40, W - 80, H - 80);
      // banderines arriba
      g.strokeStyle = GOLD; g.lineWidth = 4; g.beginPath(); g.moveTo(40, 130); g.quadraticCurveTo(W / 2, 300, W - 40, 130); g.stroke();
      for (let i = 0; i < 9; i++) { const t = (i + 0.5) / 9, x = 40 + (W - 80) * t, y = 130 + 170 * 2 * t * (1 - t) * 2 * 0.5; g.fillStyle = i % 3 === 1 ? '#2fa35a' : gold(g, x - 40, y, x + 40, y + 90); g.beginPath(); g.moveTo(x - 42, y); g.lineTo(x + 42, y); g.lineTo(x, y + 92); g.closePath(); g.fill(); }
      cap(g, 170, H - 520, 70, -0.3); cap(g, W - 170, H - 520, 70, 0.3);
      const r = rnd(5); for (let i = 0; i < 26; i++) star(g, 90 + r() * (W - 180), i % 2 ? 330 + r() * 120 : H - 420 + r() * 330, 8 + r() * 16, GOLDL, r());
    } },
  { id: 'cumple', name: '🎈 Cumple', text: { font: 'Pacifico', color: '#ffffff', y: 0.85, size: 110, shadow: true, stroke: true },
    draw(g) {
      shade(g, 200, 560);
      const cols = ['#ff3d7f', '#ffd23f', '#2dd4bf', '#7fd8ff', '#b79cff', '#ff8a3d'];
      const r = rnd(3);
      for (let i = 0; i < 90; i++) { const top = i % 2 === 0; g.save(); g.translate(40 + r() * (W - 80), top ? 30 + r() * 300 : H - 330 + r() * 300); g.rotate(r() * 6); g.fillStyle = cols[i % cols.length]; g.fillRect(-14, -6, 28, 12); g.restore(); }
      [[130, 240, 92, 0], [270, 150, 78, 1], [60, 420, 70, 2], [W - 130, 240, 92, 3], [W - 270, 150, 78, 4], [W - 60, 420, 70, 5]].forEach(([x, y, rad, c]) => balloon(g, x, y, rad, cols[c]));
    } },
  { id: 'neon', name: '💡 Neón', text: { font: 'Bebas Neue', color: '#ffffff', y: 0.87, size: 130, shadow: true, stroke: false },
    draw(g) {
      shade(g, 0, 520);
      for (const [inset, col] of [[46, '#ff3d7f'], [78, '#38e8ff']]) { g.save(); g.shadowColor = col; g.shadowBlur = 38; g.strokeStyle = col; g.lineWidth = 9; g.beginPath(); g.roundRect(inset, inset, W - inset * 2, H - inset * 2, 60); g.stroke(); g.shadowBlur = 0; g.strokeStyle = '#ffffff'; g.lineWidth = 3; g.stroke(); g.restore(); }
    } },
];

// Dibuja el marco y devuelve el PNG (Blob).
export function drawFrame(id) {
  const f = FRAMES.find((x) => x.id === id);
  if (!f) return Promise.reject(new Error('marco'));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  f.draw(c.getContext('2d'));
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('No se pudo dibujar el marco'))), 'image/png'));
}
