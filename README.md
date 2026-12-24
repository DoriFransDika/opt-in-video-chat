# Video Chat Opt-In (WebRTC)

Random video chat 1-on-1 yang sah: filter negara/kota/gender hanya bekerja pada
data profil yang **dipilih sendiri oleh pengguna untuk dibagikan**. Tidak ada
pelacakan IP, tidak ada tebakan gender dari wajah, tidak ada bypass platform lain.

## Fitur

- Layout kiri-kanan besar, tombol Start/Next tetap di bawah, **Spasi = Next**
- WebRTC asli (video + audio) dengan signaling server WebSocket
- Profil opt-in: nama, negara, kota/kab., gender — masing-masing bisa
  disembunyikan; yang tidak dibagikan tidak pernah dikirim ke lawan
- Filter lawan berdasarkan profil yang dibagikan (dua arah harus cocok)
- Chat teks dengan penyensoran kata kasar dasar + rate limit
- Moderasi: pernyataan 18+, aturan main, **Report + Block**, laporan tercatat
  di `reports.jsonl`, 3 laporan dari orang berbeda = pembatasan koneksi 1 jam
- Mute, kamera on/off, Stop, hindari langsung ketemu orang yang baru di-Next

## Cara menjalankan (lokal)

Butuh Node.js 18+.

```bash
npm install
npm start
```

Buka http://localhost:3000 di dua browser/tab berbeda (atau dua perangkat di
jaringan yang sama lewat IP komputermu, mis. http://192.168.1.10:3000), centang
pernyataan 18+, lalu tekan Start di keduanya.

Catatan: kamera/mikrofon hanya jalan di `localhost` atau HTTPS. Untuk dipakai
orang lain lewat internet, deploy ke server dengan HTTPS (mis. Railway, Render,
Fly.io, atau VPS + Caddy/Nginx) dan tambahkan server TURN (mis. coturn atau
layanan TURN) supaya koneksi video tembus NAT yang ketat — STUN publik saja
tidak selalu cukup.

## Tes

```bash
npm test
```

Menguji alur signaling: antrean, match sesuai filter opt-in, kota yang tidak
dibagikan tidak diteruskan, relay offer, chat, dan report yang memutus match.

## Sebelum dibuka untuk publik

Ini fondasi, bukan produk jadi. Untuk layanan publik sungguhan kamu masih perlu:
verifikasi umur yang lebih kuat, moderasi manusia/AI untuk video, kebijakan
privasi & syarat layanan, penanganan laporan yang ditinjau manusia, TURN server,
dan kepatuhan hukum di wilayah pengguna. Jangan membuka layanan video chat
anonim ke publik tanpa moderasi yang serius.
