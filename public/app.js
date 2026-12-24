const $ = (id) => document.getElementById(id);
let ws = null, pc = null, localStream = null, matched = false, searching = false;

const status = (t) => { $('status').textContent = t; };
const profile = () => ({
  name: $('name').value, country: $('country').value, city: $('city').value, gender: $('gender').value,
  shareCountry: $('shareCountry').checked, shareCity: $('shareCity').checked, shareGender: $('shareGender').checked,
});
const prefs = () => ({ country: $('fCountry').value.trim(), city: $('fCity').value.trim(), gender: $('fGender').value });

function addMessage(text, mine = false) {
  const div = document.createElement('div');
  if (mine) div.className = 'me';
  div.textContent = (mine ? 'Kamu: ' : 'Lawan: ') + text;
  $('messages').appendChild(div);
  $('messages').scrollTop = $('messages').scrollHeight;
}

function closePeer() {
  if (pc) { pc.close(); pc = null; }
  $('remote').srcObject = null;
  matched = false;
  $('chatInput').disabled = true;
  $('send').disabled = true;
}

async function ensureMedia() {
  if (localStream) return true;
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
  } catch {
    try { localStream = await navigator.mediaDevices.getUserMedia({ video: false, audio: true }); }
    catch { status('Kamera/mikrofon tidak bisa dibuka. Izinkan aksesnya di browser lalu coba lagi.'); return false; }
  }
  $('local').srcObject = localStream;
  return true;
}

function createPeer(initiator) {
  closePeer();
  pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  for (const track of localStream.getTracks()) pc.addTrack(track, localStream);
  pc.ontrack = (e) => { $('remote').srcObject = e.streams[0]; };
  pc.onicecandidate = (e) => {
    if (e.candidate && ws) ws.send(JSON.stringify({ type: 'signal', data: { ice: e.candidate } }));
  };
  pc.onconnectionstatechange = () => {
    if (pc && ['failed', 'disconnected'].includes(pc.connectionState)) status('Koneksi video terputus. Tekan Next untuk cari lawan baru.');
  };
  if (initiator) {
    pc.createOffer()
      .then((offer) => pc.setLocalDescription(offer))
      .then(() => ws.send(JSON.stringify({ type: 'signal', data: { sdp: pc.localDescription } })))
      .catch(() => status('Gagal membuat koneksi video.'));
  }
}

async function onSignal(data) {
  if (!pc || !data) return;
  try {
    if (data.sdp) {
      await pc.setRemoteDescription(data.sdp);
      if (data.sdp.type === 'offer') {
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        ws.send(JSON.stringify({ type: 'signal', data: { sdp: pc.localDescription } }));
      }
    } else if (data.ice) {
      await pc.addIceCandidate(data.ice);
    }
  } catch { /* kandidat ICE yang terlambat bisa diabaikan */ }
}

function connect() {
  return new Promise((resolve, reject) => {
    if (ws && ws.readyState === 1) return resolve();
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}`);
    ws.onopen = resolve;
    ws.onerror = reject;
    ws.onclose = () => { searching = false; closePeer(); status('Koneksi ke server terputus.'); };
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === 'hello') $('online').textContent = `${msg.online} online`;
      if (msg.type === 'waiting') status('Mencari lawan yang cocok dengan filter profil opt-in…');
      if (msg.type === 'matched') {
        searching = false; matched = true;
        const p = msg.partner || {};
        $('pname').textContent = p.name || 'Anonim';
        $('pmeta').textContent = [p.gender, p.city, p.country].filter(Boolean).join(' • ') || 'Profil tidak dibagikan';
        $('chatInput').disabled = false; $('send').disabled = false;
        status('Match ditemukan. Menghubungkan video…');
        createPeer(msg.initiator);
      }
      if (msg.type === 'signal') onSignal(msg.data);
      if (msg.type === 'chat') addMessage(msg.text);
      if (msg.type === 'partner-left') { closePeer(); $('pname').textContent = 'Lawan pergi'; status('Lawan meninggalkan chat. Tekan Next.'); }
      if (msg.type === 'moderation-done') status(msg.action === 'report' ? 'Laporan terkirim, lawan diblokir. Mencari lawan baru…' : 'Lawan diblokir.');
      if (msg.type === 'error') status(msg.message);
    };
  });
}

async function startOrNext() {
  if (!$('adult').checked) return status('Centang dulu pernyataan 18+ dan aturan mainnya.');
  if (!(await ensureMedia())) return;
  $('mename').textContent = $('name').value || 'bossque';
  try { await connect(); } catch { return status('Tidak bisa terhubung ke server signaling.'); }
  closePeer();
  searching = true;
  $('pname').textContent = 'Mencari…'; $('pmeta').textContent = 'Filter hanya dari profil yang dibagikan';
  ws.send(JSON.stringify({ type: 'join', adult: true, profile: profile(), prefs: prefs() }));
}

$('start').onclick = startOrNext;
$('stop').onclick = () => {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'stop' }));
  closePeer(); searching = false;
  $('pname').textContent = 'Berhenti'; status('Berhenti. Tombol tetap di posisi yang sama.');
};
$('report').onclick = () => {
  if (!matched || !ws) return status('Belum ada lawan untuk dilaporkan.');
  ws.send(JSON.stringify({ type: 'report', reason: $('reason').value }));
  closePeer();
};
$('mute').onclick = () => {
  if (!localStream) return;
  const t = localStream.getAudioTracks()[0];
  if (t) { t.enabled = !t.enabled; $('mute').textContent = t.enabled ? 'Mute' : 'Unmute'; }
};
$('camToggle').onclick = () => {
  if (!localStream) return;
  const t = localStream.getVideoTracks()[0];
  if (t) { t.enabled = !t.enabled; $('camToggle').textContent = t.enabled ? 'Kamera off' : 'Kamera on'; }
};
function sendChat() {
  const text = $('chatInput').value.trim();
  if (!text || !matched || !ws) return;
  ws.send(JSON.stringify({ type: 'chat', text }));
  addMessage(text, true);
  $('chatInput').value = '';
}
$('send').onclick = sendChat;
$('chatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChat(); });
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) {
    e.preventDefault(); startOrNext();
  }
});
