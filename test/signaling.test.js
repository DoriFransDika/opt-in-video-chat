const { spawn } = require('child_process');
const WebSocket = require('ws');

const PORT = 3107;
const server = spawn(process.execPath, ['server.js'], {
  cwd: require('path').join(__dirname, '..'),
  env: { ...process.env, PORT: String(PORT) },
  stdio: 'ignore',
});

function client(name) {
  const ws = new WebSocket(`ws://localhost:${PORT}`);
  const waiters = [];
  const inbox = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    inbox.push(msg);
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].type === msg.type) { waiters[i].resolve(msg); waiters.splice(i, 1); }
    }
  });
  return {
    ws, name,
    open: () => new Promise((r) => ws.on('open', r)),
    send: (obj) => ws.send(JSON.stringify(obj)),
    waitFor: (type) => inbox.find((m) => m.type === type)
      ? Promise.resolve(inbox.find((m) => m.type === type))
      : new Promise((resolve, reject) => {
          waiters.push({ type, resolve });
          setTimeout(() => reject(new Error(`${name} timeout menunggu ${type}`)), 5000);
        }),
  };
}
const assert = (cond, label) => { if (!cond) throw new Error('GAGAL: ' + label); console.log('OK:', label); };

(async () => {
  await new Promise((r) => setTimeout(r, 700));
  try {
    const a = client('A'), b = client('B');
    await Promise.all([a.open(), b.open()]);
    a.send({ type: 'join', adult: true,
      profile: { name: 'Bossque', country: 'Indonesia', city: 'Padang', gender: 'Laki-laki', shareCountry: true, shareCity: true, shareGender: true },
      prefs: { country: 'Malaysia', city: '', gender: 'Perempuan' } });
    await a.waitFor('waiting');
    assert(true, 'A menunggu karena belum ada lawan cocok');
    b.send({ type: 'join', adult: true,
      profile: { name: 'Aina', country: 'Malaysia', city: 'Kuala Lumpur', gender: 'Perempuan', shareCountry: true, shareCity: false, shareGender: true },
      prefs: { country: '', city: '', gender: '' } });
    const [ma, mb] = await Promise.all([a.waitFor('matched'), b.waitFor('matched')]);
    assert(ma.partner.name === 'Aina' && mb.partner.name === 'Bossque', 'match sesuai filter profil opt-in');
    assert(ma.partner.city === null, 'kota yang tidak dibagikan tidak diteruskan (opt-in dihormati)');
    a.send({ type: 'signal', data: { sdp: { type: 'offer', sdp: 'dummy' } } });
    const sig = await b.waitFor('signal');
    assert(sig.data.sdp.type === 'offer', 'signaling offer diteruskan ke pasangan');
    a.send({ type: 'chat', text: 'halo' });
    const chat = await b.waitFor('chat');
    assert(chat.text === 'halo', 'chat diteruskan');
    b.send({ type: 'report', reason: 'spam' });
    await b.waitFor('moderation-done');
    await a.waitFor('partner-left');
    assert(true, 'report memutus match dan memblokir pasangan');
    console.log('\nSemua tes signaling lulus.');
  } finally {
    server.kill();
  }
})().catch((e) => { console.error(e.message); server.kill(); process.exit(1); });
