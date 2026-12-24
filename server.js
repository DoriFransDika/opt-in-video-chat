const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const REPORT_LOG = path.join(__dirname, 'reports.jsonl');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, online: clients.size, queued: queue.length }));
  }
  const urlPath = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  const file = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
const clients = new Map(); // id -> client
let queue = []; // ids waiting for a match
const tempBans = new Map(); // hashed address -> expiry timestamp

const clean = (v, max = 40) => String(v ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);
const hashAddr = (addr) => crypto.createHash('sha256').update(String(addr || 'unknown')).digest('hex');

function sanitizeProfile(p = {}) {
  // Data hanya diteruskan bila pengguna sendiri memilih membagikannya (opt-in).
  return {
    name: clean(p.name, 24) || 'Anonim',
    country: p.shareCountry ? clean(p.country, 40) || null : null,
    city: p.shareCity ? clean(p.city, 40) || null : null,
    gender: p.shareGender ? clean(p.gender, 24) || null : null,
  };
}
function sanitizePrefs(p = {}) {
  return { country: clean(p.country, 40), city: clean(p.city, 40), gender: clean(p.gender, 24) };
}
// Filter hanya cocok dengan data profil yang dibagikan lawan secara sukarela.
function prefOk(prefs, profile) {
  if (prefs.country && profile.country !== prefs.country) return false;
  if (prefs.city && profile.city !== prefs.city) return false;
  if (prefs.gender && profile.gender !== prefs.gender) return false;
  return true;
}
function compatible(a, b) {
  if (a.blocked.has(b.id) || b.blocked.has(a.id)) return false;
  return prefOk(a.prefs, b.profile) && prefOk(b.prefs, a.profile);
}
function send(client, obj) {
  if (client.ws.readyState === 1) client.ws.send(JSON.stringify(obj));
}
function removeFromQueue(id) { queue = queue.filter((q) => q !== id); }

function leaveMatch(client, notifyPartner = true) {
  const partner = client.partnerId ? clients.get(client.partnerId) : null;
  client.partnerId = null;
  if (partner && partner.partnerId === client.id) {
    partner.partnerId = null;
    if (notifyPartner) send(partner, { type: 'partner-left' });
  }
  return partner;
}

function tryMatch(client) {
  removeFromQueue(client.id);
  // Hindari langsung ketemu orang yang baru saja di-Next bila ada pilihan lain.
  const candidates = queue
    .map((id) => clients.get(id))
    .filter((c) => c && c.id !== client.id && !c.partnerId && compatible(client, c));
  const partner = candidates.find((c) => c.id !== client.lastPartnerId) || candidates[0];
  if (!partner) {
    queue.push(client.id);
    send(client, { type: 'waiting', queued: queue.length });
    return;
  }
  removeFromQueue(partner.id);
  client.partnerId = partner.id;
  partner.partnerId = client.id;
  client.lastPartnerId = partner.id;
  partner.lastPartnerId = client.id;
  send(client, { type: 'matched', initiator: true, partner: partner.profile });
  send(partner, { type: 'matched', initiator: false, partner: client.profile });
}

const BAD_WORDS = ['anjing', 'bangsat', 'kontol', 'memek', 'fuck', 'bitch'];
function maskChat(text) {
  let out = text;
  for (const w of BAD_WORDS) out = out.replace(new RegExp(w, 'gi'), '*'.repeat(w.length));
  return out;
}

wss.on('connection', (ws, req) => {
  const addrHash = hashAddr(req.socket.remoteAddress);
  if ((tempBans.get(addrHash) || 0) > Date.now()) {
    ws.send(JSON.stringify({ type: 'error', message: 'Koneksi ini sedang dibatasi sementara oleh moderasi.' }));
    return ws.close();
  }
  const client = {
    id: crypto.randomUUID(), ws, addrHash,
    profile: null, prefs: sanitizePrefs(), partnerId: null, lastPartnerId: null,
    blocked: new Set(), reporters: new Set(), chatTimes: [], joined: false,
  };
  clients.set(client.id, client);
  send(client, { type: 'hello', online: clients.size });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'join') {
      if (msg.adult !== true) return send(client, { type: 'error', message: 'Layanan ini hanya untuk pengguna 18+.' });
      client.profile = sanitizeProfile(msg.profile);
      client.prefs = sanitizePrefs(msg.prefs);
      client.joined = true;
      leaveMatch(client);
      return tryMatch(client);
    }
    if (!client.joined) return send(client, { type: 'error', message: 'Join dulu sebelum memakai fitur ini.' });

    const partner = client.partnerId ? clients.get(client.partnerId) : null;

    if (msg.type === 'signal' && partner) {
      // Relay offer/answer/ICE apa adanya ke pasangan match saja.
      return send(partner, { type: 'signal', data: msg.data });
    }
    if (msg.type === 'chat' && partner) {
      const now = Date.now();
      client.chatTimes = client.chatTimes.filter((t) => now - t < 60000);
      if (client.chatTimes.length >= 30) return send(client, { type: 'error', message: 'Terlalu cepat mengirim pesan. Tunggu sebentar.' });
      client.chatTimes.push(now);
      const text = maskChat(clean(msg.text, 500));
      if (text) send(partner, { type: 'chat', text });
      return;
    }
    if (msg.type === 'next') {
      leaveMatch(client);
      return tryMatch(client);
    }
    if (msg.type === 'stop') {
      leaveMatch(client);
      removeFromQueue(client.id);
      return send(client, { type: 'stopped' });
    }
    if ((msg.type === 'report' || msg.type === 'block') && partner) {
      client.blocked.add(partner.id);
      if (msg.type === 'report') {
        partner.reporters.add(client.id);
        const entry = {
          at: new Date().toISOString(), reason: clean(msg.reason, 80) || 'tidak disebutkan',
          reporter: client.profile.name, reported: partner.profile.name,
          reportedSharedProfile: partner.profile, distinctReporters: partner.reporters.size,
        };
        fs.appendFile(REPORT_LOG, JSON.stringify(entry) + '\n', () => {});
        if (partner.reporters.size >= 3) {
          tempBans.set(partner.addrHash, Date.now() + 60 * 60 * 1000);
          send(partner, { type: 'error', message: 'Akun/koneksi ini dibatasi 1 jam karena beberapa laporan.' });
          partner.ws.close();
        }
      }
      leaveMatch(client);
      send(client, { type: 'moderation-done', action: msg.type });
      return tryMatch(client);
    }
  });

  ws.on('close', () => {
    leaveMatch(client);
    removeFromQueue(client.id);
    clients.delete(client.id);
  });
});

// Heartbeat: putuskan koneksi mati.
setInterval(() => {
  for (const c of clients.values()) {
    if (c.ws.readyState === 1) c.ws.ping();
  }
}, 30000);

server.listen(PORT, () => console.log(`Opt-in video chat jalan di http://localhost:${PORT}`));
