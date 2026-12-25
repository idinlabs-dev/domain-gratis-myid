# Domain Gratis .my.id

Web layanan subdomain gratis di bawah `idincoeg.my.id` untuk orang yang membutuhkan
alamat web gratis (Vercel, Netlify, GitHub Pages, redirect).

- Live: https://domaingratis.idincoeg.my.id
- Stack: React + TypeScript + Vite
- Generate: `POST /api/generate` membuat CNAME `<nama>.idincoeg.my.id` langsung di
  Cloudflare (+ TXT `_vercel` bila user menyalin nilai verifikasi dari dashboard Vercel-nya,
  + TXT `_owner` berisi hash token pemilik yang ditampilkan sekali).
  Target dibatasi allowlist (Vercel/Netlify/GitHub Pages/Cloudflare Pages/Firebase),
  nama sensitif dilarang, rate-limit per IP, Turnstile opsional.
  Klaim manual tetap bisa ke `klaim@idincoeg.my.id`.

## Env backend (Vercel, jangan di chat/repo)

- `CF_API_TOKEN` — token Cloudflare scoped hanya Zone > DNS > Edit untuk zona idincoeg.my.id
- `CF_ZONE_ID` — zone id idincoeg.my.id
- `TURNSTILE_SECRET_KEY` — opsional, mengaktifkan verifikasi anti-bot

## Jalanin lokal

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

Dibangun oleh Muse untuk Idin Iskandar, S.Kom.

## Firebase (Register & Login)

- Frontend: `src/firebase.ts`, config dari env `VITE_FIREBASE_API_KEY`,
  `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
  `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`,
  `VITE_FIREBASE_APP_ID`.
- Backend: bila `FIREBASE_API_KEY` dipasang di Vercel, `POST /api/generate`
  wajib membawa Firebase ID token (register/login dulu).
- Setup: buat project Firebase, aktifkan Authentication Email/Password,
  daftarkan web app, tambahkan authorized domain `domaingratis.idincoeg.my.id`.
