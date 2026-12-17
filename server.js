// Sealed: relay server for private DMs. It only ever sees ciphertext, never plaintext or passcodes.
const express = require('express');
const http = require('http');
const crypto = require('crypto');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Server } = require('socket.io');

const app = express();
app.set('trust proxy', 1);
app.use(helmet());
app.use(rateLimit({ windowMs: 60_000, max: 120 }));
app.use(express.static('public'));
app.get('/health', (_req, res) => res.send('ok'));

const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 20_000 });

const dms = new Map();              // "a|b" (sorted) -> [{id, from, to, iv, ct, ts}]
const online = new Map();           // name -> socket
const TTL = 24 * 3600 * 1000, MAX_PER_DM = 200;
const B64 = /^[A-Za-z0-9+/=]+$/;
const validName = n => typeof n === 'string' && n === n.trim() && /^[\w ]{1,24}$/.test(n);
const validB64 = s => typeof s === 'string' && B64.test(s) && s.length <= 8000;
const dmId = (a, b) => [a, b].sort().join('|');
const names = () => [...online.keys()];

io.on('connection', socket => {
  let windowStart = Date.now(), count = 0;

  socket.on('login', (name, ack) => {
    if (typeof ack !== 'function') return;
    if (!validName(name)) return ack({ ok: false, error: 'Use 1-24 letters, numbers or spaces.' });
    const existing = online.get(name);
    if (existing && existing.id !== socket.id) return ack({ ok: false, error: 'That name is in use right now.' });
    socket.data.name = name; online.set(name, socket); socket.join('u:' + name);
    const now = Date.now(), mine = {};
    for (const [k, list] of dms) {
      const [x, y] = k.split('|');
      if (x === name || y === name) mine[x === name ? y : x] = list.filter(m => now - m.ts < TTL);
    }
    ack({ ok: true, dms: mine, online: names() });
    io.emit('users', names());
  });

  socket.on('send', p => {
    const me = socket.data.name;
    if (!me || !p || !validName(p.to) || p.to === me || !validB64(p.iv) || !validB64(p.ct)) return;
    const now = Date.now();
    if (now - windowStart > 10_000) { windowStart = now; count = 0; }
    if (++count > 20) return socket.emit('errorMsg', 'Too many messages. Wait a few seconds.');
    const msg = { id: crypto.randomUUID(), from: me, to: p.to, iv: p.iv, ct: p.ct, ts: now };
    const k = dmId(me, p.to), list = dms.get(k) || [];
    list.push(msg); if (list.length > MAX_PER_DM) list.shift(); dms.set(k, list);
    io.to('u:' + me).to('u:' + p.to).emit('message', msg);
  });

  socket.on('typing', p => {
    if (socket.data.name && p && validName(p.to)) socket.to('u:' + p.to).emit('typing', socket.data.name);
  });

  socket.on('disconnect', () => {
    const n = socket.data.name;
    if (n && online.get(n) === socket) { online.delete(n); io.emit('users', names()); }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Sealed running on http://localhost:${PORT}`));
