// Código QR para un texto corto (una dirección web): modo bytes, corrección M, versiones 1 a 10 (hasta 213 caracteres).
// Hecho acá para no depender de nada externo. qrMatrix(texto) → matriz de true/false; drawQr(canvas, texto) lo dibuja.
const VERS = [ // [total de palabras, palabras de corrección por bloque, [cantidad, datos por bloque]...]
  null,
  [26, 10, [1, 16]], [44, 16, [1, 28]], [70, 26, [1, 44]], [100, 18, [2, 32]], [134, 24, [2, 43]],
  [172, 16, [4, 27]], [196, 18, [4, 31]], [242, 22, [2, 38], [2, 39]], [292, 22, [3, 36], [2, 37]], [346, 26, [4, 43], [1, 44]],
];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

// aritmética del cuerpo GF(256) para Reed-Solomon
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
{ let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function rsRemainder(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) { const next = new Array(gen.length + 1).fill(0); for (let j = 0; j < gen.length; j++) { next[j] ^= gen[j]; next[j + 1] ^= mul(gen[j], EXP[i]); } gen = next; }
  const rem = new Array(n).fill(0);
  for (const d of data) { const f = d ^ rem.shift(); rem.push(0); for (let j = 0; j < n; j++) rem[j] ^= mul(gen[j + 1], f); }
  return rem;
}

function dataCapacity(v) { return VERS[v].slice(2).reduce((a, [n, d]) => a + n * d, 0); }

export function qrMatrix(text, forceMask = null) {
  const bytes = [...new TextEncoder().encode(text)];
  let v = 1;
  while (v <= 10 && bytes.length > dataCapacity(v) - (v < 10 ? 2 : 3)) v++;
  if (v > 10) throw new Error('El texto es demasiado largo para el código QR');
  // --- datos
  const bits = [];
  const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  push(4, 4); push(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  const cap = dataCapacity(v) * 8;
  push(0, Math.min(4, cap - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < cap / 8; pad ^= 0xec ^ 0x11) data.push(pad);
  // --- bloques con su corrección, intercalados
  const [, ecLen, ...groups] = VERS[v];
  const blocks = []; let pos = 0;
  for (const [n, len] of groups) for (let i = 0; i < n; i++) { const d = data.slice(pos, pos + len); pos += len; blocks.push({ d, e: rsRemainder(d, ecLen) }); }
  const stream = [];
  const maxD = Math.max(...blocks.map((b) => b.d.length));
  for (let i = 0; i < maxD; i++) for (const b of blocks) if (i < b.d.length) stream.push(b.d[i]);
  for (let i = 0; i < ecLen; i++) for (const b of blocks) stream.push(b.e[i]);
  // --- matriz con los patrones fijos
  const n = 17 + 4 * v;
  const m = Array.from({ length: n }, () => new Array(n).fill(false));
  const fixed = Array.from({ length: n }, () => new Array(n).fill(false));
  const set = (r, c, val) => { if (r >= 0 && r < n && c >= 0 && c < n) { m[r][c] = val; fixed[r][c] = true; } };
  const finder = (r0, c0) => { for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) { const on = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)); set(r0 + r, c0 + c, on); } };
  finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
  for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const al = ALIGN[v];
  for (const r of al) for (const c of al) { if ((r === 6 && c === 6) || (r === 6 && c === n - 7) || (r === n - 7 && c === 6)) continue; for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1); }
  set(n - 8, 8, true); // módulo oscuro
  // lugares reservados para el formato (y la versión desde la 7)
  for (let i = 0; i < 9; i++) { if (!fixed[8][i]) set(8, i, false); if (!fixed[i][8]) set(i, 8, false); }
  for (let i = 0; i < 8; i++) { set(8, n - 1 - i, false); set(n - 1 - i, 8, i === 7 ? true : false); }
  set(n - 8, 8, true);
  if (v >= 7) {
    let rem = v; for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
    const vbits = (v << 12) | rem;
    for (let i = 0; i < 18; i++) { const bit = ((vbits >> i) & 1) === 1; const a = Math.floor(i / 3), b = n - 11 + (i % 3); set(a, b, bit); set(b, a, bit); }
  }
  // --- datos en zigzag
  const sbits = []; for (const cw of stream) for (let i = 7; i >= 0; i--) sbits.push((cw >> i) & 1);
  let k = 0, up = true;
  for (let c = n - 1; c > 0; c -= 2) {
    if (c === 6) c--;
    for (let i = 0; i < n; i++) { const r = up ? n - 1 - i : i; for (const cc of [c, c - 1]) if (!fixed[r][cc]) { m[r][cc] = k < sbits.length ? sbits[k] === 1 : false; k++; } }
    up = !up;
  }
  // --- máscara: la de menor penalidad
  const MASKS = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0, (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0];
  const build = (mk) => {
    const q = m.map((row) => row.slice());
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (!fixed[r][c] && MASKS[mk](r, c)) q[r][c] = !q[r][c];
    let f = (0 << 3) | mk; // corrección M = 00
    let rem = f; for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    const fb = ((f << 10) | rem) ^ 0x5412;
    const bit = (i) => ((fb >> i) & 1) === 1;
    for (let i = 0; i < 15; i++) {
      if (i < 6) q[i][8] = bit(i); else if (i < 8) q[i + 1][8] = bit(i); else q[n - 15 + i][8] = bit(i);
      if (i < 8) q[8][n - 1 - i] = bit(i); else if (i < 9) q[8][7] = bit(i); else q[8][14 - i] = bit(i);
    }
    q[n - 8][8] = true;
    return q;
  };
  const penalty = (q) => {
    let p = 0;
    for (let r = 0; r < n; r++) for (const line of [q[r], q.map((row) => row[r])]) {
      let run = 1;
      for (let i = 1; i <= n; i++) { if (i < n && line[i] === line[i - 1]) run++; else { if (run >= 5) p += run - 2; run = 1; } }
      for (let i = 0; i + 10 < n; i++) { const s = line.slice(i, i + 11).map((x) => (x ? 1 : 0)).join(''); if (s === '10111010000' || s === '00001011101') p += 40; }
    }
    for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) if (q[r][c] === q[r][c + 1] && q[r][c] === q[r + 1][c] && q[r][c] === q[r + 1][c + 1]) p += 3;
    let dark = 0; for (const row of q) for (const x of row) if (x) dark++;
    p += Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
    return p;
  };
  if (forceMask !== null) return build(forceMask);
  let best = null, bp = Infinity;
  for (let mk = 0; mk < 8; mk++) { const q = build(mk), p = penalty(q); if (p < bp) { bp = p; best = q; } }
  return best;
}

export function drawQr(canvas, text, { size = 480, margin = 4 } = {}) {
  const q = qrMatrix(text), n = q.length;
  const cell = Math.max(1, Math.floor(size / (n + margin * 2)));
  canvas.width = canvas.height = cell * (n + margin * 2);
  const g = canvas.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#000000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q[r][c]) g.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
}
