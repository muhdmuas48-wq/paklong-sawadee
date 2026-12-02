# The Paklong — Perpustakaan Digital

Aplikasi perpustakaan dalam talian yang dibina dengan **HTML/CSS/JS**, **Cloudflare Workers + Static Assets**, **Cloudflare R2** (object storage), dan **Neon PostgreSQL**.

## Ciri-ciri Utama
1. **Galeri Gambar** — Paparan grid responsif + modal lightbox resolusi penuh + muat turun.
2. **Soundtrack Lagu** — Pemain audio interaktif di bahagian bawah skrin (Play/Pause, Seek bar, Lagu Sebelum/Seterusnya, sokongan HTTP Range streaming dari R2).
3. **Buku Dokumen PDF** — Pembaca PDF terbina dalam pelayar (`<iframe>`) + muat turun terus dari R2.
4. **Pengguna & Superadmin**:
   - Pendaftaran dan log masuk pengguna (kata laluan dihash menggunakan PBKDF2-SHA256, sesi disimpan dalam cookie `HttpOnly` bertandatangan HMAC).
   - **Pengguna pertama** yang mendaftar (atau emel yang sepadan dengan `SUPERADMIN_EMAIL`) automatik menjadi **Superadmin**.
   - Superadmin boleh memuat naik kandungan ke R2, memadam kandungan, mengurus komen, dan menukar peranan pengguna.
5. **Like & Komen** — Pengguna berdaftar boleh menyukai dan meninggalkan komen pada setiap gambar, lagu, atau buku PDF.

---

## Panduan Setup & Deployment

### 1. Sediakan Database Neon (PostgreSQL)
1. Cipta projek baru di [Neon](https://neon.tech).
2. Salin connection string (`DATABASE_URL`).
3. Salin `.dev.vars.example` kepada `.dev.vars` dan isikan nilai anda:
   ```env
   DATABASE_URL="postgresql://..."
   SESSION_SECRET="kunci-rahsia-rawak-anda"
   SUPERADMIN_EMAIL="emel-anda@contoh.com"
   ```
4. Jalankan skrip untuk mencipta jadual dalam Neon:
   ```bash
   npm run db:init
   ```

### 2. Sediakan Cloudflare R2 & Secrets
1. Log masuk ke Cloudflare melalui Wrangler:
   ```bash
   npx wrangler login
   ```
2. Cipta bucket R2:
   ```bash
   npx wrangler r2 bucket create the-paklong-media
   ```
3. Tetapkan secrets untuk produksi di Cloudflare:
   ```bash
   npx wrangler secret put DATABASE_URL
   npx wrangler secret put SESSION_SECRET
   npx wrangler secret put SUPERADMIN_EMAIL
   ```

### 3. Uji Secara Tempatan (Local Dev)
```bash
npm run dev
```

### 4. Deploy ke Cloudflare
```bash
npm run deploy
```

### 5. Push Kod ke GitHub
```bash
git remote add origin https://github.com/USERNAME_ANDA/the-paklong.git
git push -u origin main
```
