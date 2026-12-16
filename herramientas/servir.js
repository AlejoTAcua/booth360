// Abre Booth 360 en esta computadora para probarla antes de publicarla (usa la cámara de la PC).
//   node herramientas\servir.js        → http://localhost:8360
// No toca la versión publicada ni el teléfono. Lo que se configure acá queda solo en este navegador.
const http = require('http');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.argv[2]) || 8360;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4' };
http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  // (sin "service worker": acá siempre se ve lo último que hay en la carpeta, sin copias guardadas)
  if (p === '/sw.js') { res.writeHead(404); return res.end(); }
  const file = path.resolve(path.join(ROOT, p));
  if (!file.startsWith(ROOT) || /[\\/](test|\.git)[\\/]/.test(file)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(PORT, '127.0.0.1', () => console.log('Booth 360 de prueba: http://localhost:' + PORT + '  (cerrá esta ventana para apagarla)'));
