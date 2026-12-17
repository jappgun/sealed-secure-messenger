// Sealed client. createApp(root, ioFn) builds the 4-page flow inside `root`.
function createApp(root, ioFn, opts = {}) {
  const IDLE_MS = opts.idleMs || 60000;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b2s = buf => { let s = ''; new Uint8Array(buf).forEach(b => s += String.fromCharCode(b)); return btoa(s); };
  const s2b = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const q = s => root.querySelector(s);
  const ORDER = ['welcome', 'inbox', 'unlock', 'chat'];
  let me = '', dms = {}, unread = {}, online = [], peer = null, key = null, screen = 'welcome', idle = null, tt = null, lastT = 0;

  root.classList.add('sealed');
  root.innerHTML = `
  <section class="screen" data-s="welcome">
    <div class="seal big">S</div><h1>Sealed</h1>
    <p class="tag">Private conversations that stay locked until you open them.</p>
    <label>Your name<input class="name" maxlength="24" autocomplete="off" placeholder="Asha"></label>
    <button class="enter">Enter</button><p class="err name-err" role="alert"></p>
  </section>
  <section class="screen" data-s="inbox">
    <div class="head"><h2>Conversations</h2><span class="note me"></span></div>
    <ul class="people"></ul>
    <p class="note empty">Nobody else is here yet. Ask a friend to enter with their own name.</p>
  </section>
  <section class="screen" data-s="unlock">
    <button class="ghost back">Back</button>
    <div class="unlock-wrap"><div class="seal big lockseal">S</div><h2 class="utitle"></h2><p class="note ureason"></p>
      <form class="uform"><label>Passcode<input class="code" type="password" autocomplete="off" placeholder="The one you agreed on"></label>
      <button class="unlock">Unlock</button><p class="err code-err" role="alert"></p></form></div>
  </section>
  <section class="screen" data-s="chat">
    <header class="bar"><button class="ghost leave">Lock and leave</button><div><strong class="ctitle"></strong><p class="note typing"></p></div><button class="ghost locknow">Lock now</button></header>
    <ul class="feed" aria-live="polite"></ul>
    <form class="composer"><input class="text" maxlength="1500" placeholder="Write a message" aria-label="Message" autocomplete="off"><button>Send</button></form>
    <div class="foot"><p class="err send-err" role="alert"></p><p class="note">Locks after a minute of inactivity, or when you leave this tab.</p></div>
  </section>`;
  const feed = q('.feed');

  // ----- page flow -----
  function show(name) {
    screen = name; const c = ORDER.indexOf(name);
    root.querySelectorAll('.screen').forEach(s => {
      const i = ORDER.indexOf(s.dataset.s);
      s.classList.toggle('active', i === c); s.classList.toggle('before', i < c); s.classList.toggle('after', i > c); s.inert = i !== c;
    });
  }
  const hue = n => { let h = 0; for (const c of n) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const seal = (el, n) => { el.textContent = n[0].toUpperCase(); el.style.setProperty('--h', hue(n)); };

  // ----- cryptography (browser only) -----
  const dmId = p => [me, p].sort().join('|');
  async function deriveKey(code, p) {
    const salt = (await crypto.subtle.digest('SHA-256', enc.encode('sealed:' + dmId(p)))).slice(0, 16);
    const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  const decryptWith = (k, m) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: s2b(m.iv) }, k, s2b(m.ct));

  // ----- inbox -----
  function renderInbox() {
    const list = q('.people'); list.innerHTML = '';
    const lastTs = p => (dms[p] && dms[p].length ? dms[p][dms[p].length - 1].ts : 0);
    const peers = [...new Set([...online.filter(n => n !== me), ...Object.keys(dms)])].sort((a, b) => lastTs(b) - lastTs(a) || a.localeCompare(b));
    q('.empty').hidden = peers.length > 0;
    peers.forEach(p => {
      const li = document.createElement('li'), b = document.createElement('button'); b.className = 'person';
      const av = document.createElement('span'); av.className = 'seal'; seal(av, p);
      const info = document.createElement('span'); info.className = 'info';
      const nm = document.createElement('strong'); nm.textContent = p;
      const pv = document.createElement('span'); pv.className = 'note';
      const last = dms[p] && dms[p][dms[p].length - 1];
      pv.textContent = last ? (last.from === me ? 'You: ' : '') + 'Locked message' : 'Start a private chat';
      info.append(nm, pv);
      const st = document.createElement('span'); const on = online.includes(p);
      st.className = 'state' + (on ? ' on' : ''); st.textContent = on ? 'Online' : 'Offline';
      b.append(av, info, st);
      if (unread[p]) { const bd = document.createElement('span'); bd.className = 'badge'; bd.textContent = unread[p]; b.append(bd); }
      b.onclick = () => openPeer(p); li.append(b); list.append(li);
    });
  }
  function openPeer(p, note) {
    peer = p; const s = q('.lockseal'); seal(s, p); s.classList.remove('open');
    q('.utitle').textContent = 'Chat with ' + p;
    q('.ureason').textContent = note || 'This conversation is locked. Enter the passcode you agreed on with ' + p + '.';
    q('.code-err').textContent = ''; q('.code').value = ''; show('unlock'); setTimeout(() => q('.code').focus(), 450);
  }
  q('.back').onclick = () => { peer = null; renderInbox(); show('inbox'); };

  // ----- unlock / lock -----
  q('.uform').onsubmit = async e => {
    e.preventDefault();
    const err = q('.code-err'), btn = q('.unlock'); err.textContent = '';
    const code = q('.code').value;
    if (code.length < 6) return err.textContent = 'Passcode must be at least 6 characters.';
    btn.disabled = true;
    try {
      const k = await deriveKey(code, peer), list = dms[peer] || [];
      if (list.length) await decryptWith(k, list[list.length - 1]);   // verify the code against the latest message
      key = k; q('.code').value = ''; unread[peer] = 0;
      q('.lockseal').classList.add('open'); await new Promise(r => setTimeout(r, 380));
      q('.ctitle').textContent = peer; feed.innerHTML = ''; list.forEach(addBubble);
      show('chat'); resetIdle(); q('.text').focus();
    } catch { err.textContent = 'That passcode did not open this conversation. Check it and try again.'; }
    btn.disabled = false;
  };
  function lock(reason) { key = null; clearTimeout(idle); feed.innerHTML = ''; q('.text').value = ''; if (screen === 'chat') openPeer(peer, reason); }
  q('.locknow').onclick = () => lock('Locked. Enter the passcode to continue.');
  q('.leave').onclick = () => { key = null; clearTimeout(idle); feed.innerHTML = ''; peer = null; renderInbox(); show('inbox'); };
  document.addEventListener('visibilitychange', () => { if (document.hidden && screen === 'chat') lock('Locked because you left the tab.'); });
  function resetIdle() { clearTimeout(idle); if (screen === 'chat') idle = setTimeout(() => lock('Locked after ' + Math.round(IDLE_MS / 1000) + ' seconds of inactivity.'), IDLE_MS); }
  ['pointerdown', 'keydown', 'input'].forEach(ev => root.addEventListener(ev, resetIdle, true));

  // ----- chat -----
  async function addBubble(m) {
    const k = key, li = document.createElement('li'); li.className = 'msg' + (m.from === me ? ' mine' : '');
    const t = document.createElement('div'); t.className = 'txt';
    const w = document.createElement('div'); w.className = 'who';
    w.textContent = new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    li.append(t, w); feed.append(li);
    try { t.textContent = dec.decode(await decryptWith(k, m)); }
    catch { t.className = 'txt bad'; t.textContent = 'Cannot open: sent with a different passcode.'; }
    feed.scrollTop = feed.scrollHeight;
  }
  q('.composer').onsubmit = async e => {
    e.preventDefault(); q('.send-err').textContent = '';
    const text = q('.text').value.trim(); if (!text || !key) return;
    if (enc.encode(text).length > 4000) return q('.send-err').textContent = 'Message is too long.';
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text));
    socket.emit('send', { to: peer, iv: b2s(iv), ct: b2s(ct) }); q('.text').value = '';
  };
  q('.text').oninput = () => { if (Date.now() - lastT > 1500) { lastT = Date.now(); socket.emit('typing', { to: peer }); } };

  // ----- network -----
  const socket = ioFn();
  function login(name, ack) {
    socket.emit('login', name, res => {
      if (res.ok) { me = name; dms = res.dms; online = res.online || online; renderInbox(); }
      if (ack) ack(res);
    });
  }
  socket.on('connect', () => { if (me) login(me); });
  socket.on('users', n => { online = n; if (screen === 'inbox') renderInbox(); });
  socket.on('message', m => {
    const p = m.from === me ? m.to : m.from; (dms[p] = dms[p] || []).push(m);
    if (screen === 'chat' && key && p === peer) addBubble(m); else if (m.from !== me) unread[p] = (unread[p] || 0) + 1;
    if (screen === 'inbox') renderInbox();
  });
  socket.on('typing', n => {
    if (screen === 'chat' && n === peer) { q('.typing').textContent = 'typing\u2026'; clearTimeout(tt); tt = setTimeout(() => q('.typing').textContent = '', 2000); }
  });
  socket.on('errorMsg', t => q('.send-err').textContent = t);

  q('.enter').onclick = () => {
    const n = q('.name').value.trim(), err = q('.name-err'); err.textContent = '';
    if (!/^[\w ]{1,24}$/.test(n)) return err.textContent = 'Use 1-24 letters, numbers or spaces.';
    if (!window.crypto || !window.crypto.subtle) return err.textContent = 'Encryption needs HTTPS or localhost.';
    login(n, res => { if (!res.ok) return err.textContent = res.error; q('.me').textContent = 'Signed in as ' + n; show('inbox'); });
  };
  q('.name').onkeydown = e => { if (e.key === 'Enter') q('.enter').click(); };
  show('welcome');
  return { q };
}
const appEl = document.getElementById('app');
if (appEl && typeof io !== 'undefined') createApp(appEl, io);
