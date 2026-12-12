# KantinKu — Platform Pre-Order Kantin & UMKM Kampus

Repository resmi Capstone Project **INF701 — Platform Pre-Order Makanan Kantin & UMKM Kampus (KantinKu)** oleh **Kelompok 4**, Program Studi Teknik Informatika FTIK, **Universitas Bakrie**.

KantinKu memudahkan mahasiswa dan sivitas kampus memesan makanan secara daring (*pre-order*) lintas warung dalam satu keranjang (*multi-stall split-order*), membayar melalui **QRIS terpusat Admin KantinKu** sebelum dapur mulai memasak (anti *no-show*), melacak antrean secara *real-time* melalui Socket.IO, dan memverifikasi pengambilan pesanan menggunakan kode 6-digit.

---

## Fitur Utama

- **Multi-Stall Split-Order:** Satu kali checkout dapat memuat menu dari beberapa warung berbeda dan otomatis dipecah menjadi sub-antrean mandiri (`ORDER_SPLITS`) dengan nomor antrean harian, snapshot harga (`ORDER_ITEMS`), serta kode pickup 6-digit kriptografis (`crypto.randomInt`).
- **Pembayaran QRIS Terpusat Admin (Anti No-Show):**
  - Pembeli melakukan scan **QRIS Admin KantinKu (GoPay Merchant)** (**PEONIEZ TREATS, PONDOK ME**, NMID `ID1025421776978`) dan mengunggah foto bukti transfer (maks. 10MB) dalam batas waktu **30 menit**.
  - Pesanan belum masuk ke antrean maupun laporan omzet penjual sebelum Admin mengonfirmasi lunas (`status = 'paid'`, wajib menyertakan `proof_url`).
  - Sweeper otomatis 60 detik membatalkan pesanan belum unggah bukti > 30 menit (`expireUnpaidOrders`) dan pesanan `ready` tak terambil > 30 menit (`expireReadyOrders`).
- **Riwayat Transaksi Permanen (Behavior Analysis & Audit Trail):** Baik pembeli maupun penjual tidak dapat menghapus riwayat pesanan (endpoint hapus riwayat dicabut / `404`), sehingga data transaksi tetap utuh untuk analisis perilaku pengguna dan audit.
- **Guest Catalog & Navigasi Langsung "Pesanan Saya":** Pengunjung dapat menjelajahi UMKM, warung, menu, dan ulasan tanpa login. Saat login sebagai pembeli, tombol **"Pesanan Saya"** beserta *badge* pesanan aktif tampil langsung di navbar atas (Desktop & Tablet) dan *bottom navigation bar* (Mobile).
- **Keamanan OWASP Top 10 / CWE & Bebas CVE:**
  - **Session Lifecycle & Revocation (CWE-613):** JWT *absolute timeout* terkonfigurasi (`JWT_EXPIRES_IN=2h`) + `jti` unik, pencabutan token sisi server di tabel `REVOKED_TOKENS` saat logout & ganti password (ditegakkan pada REST API & Socket.IO), *idle timeout* frontend 30 menit tersinkronisasi antar-tab, serta global `401` handler.
  - **Brute-Force & HTTP Security Headers (CWE-307 / OWASP A05):** `express-rate-limit` pada rute autentikasi, `helmet` (CSP, `nosniff`, `X-Frame-Options`, tanpa `X-Powered-By`), validasi startup `JWT_SECRET`, serta dependensi npm **0 CVE** (`npm audit` = 0 vulnerabilities).
- **Real-Time Socket.IO + RBAC:** Notifikasi instan lintas peran (`admin_room`, `stall_${stallId}`, `order_${splitId}`) dengan autentikasi JWT *handshake*, validasi kepemilikan `join_order_room`, dan RBAC ketat (`buyer`, `seller`, `admin`).
- **Alur Kemitraan & Upgrade Role:** Pengajuan UMKM baru memisahkan daftar minimal 5 calon penjual di kolom internal `prospective_sellers`, dan akun `buyer` yang disetujui menjadi `seller` otomatis mendapat notifikasi login ulang di `profile.html`.
- **Antarmuka Responsif & Terpoles:** Konsisten untuk Mobile (360–412px), Tablet (768px), dan Desktop menggunakan Tailwind CSS, tipografi **Plus Jakarta Sans**, dan `src/frontend/css/polish.css`.

---

## Struktur Repositori

```text
Capstone-KantinKu/
├── .github/                  # Template Pull Request & CODEOWNERS
├── docs/                     # Concept Note, perancangan arsitektur, database, UI/UX & laporan WBS
├── src/
│   ├── backend/              # Express.js REST API, Socket.IO, migrasi/seeder MySQL & uji E2E
│   │   ├── config/           # Koneksi MySQL/MariaDB & Socket.IO room guard
│   │   ├── controllers/      # Logika bisnis (Auth, UMKM, Stall, Menu, Order, Queue, Admin)
│   │   ├── database/         # schema.sql, migrate.js (idempoten), seed.js
│   │   ├── middleware/       # authenticate, authorize (RBAC), validate, upload (Multer)
│   │   ├── routes/           # Definisi rute REST API
│   │   ├── tests/            # verify_progress2.js (E2E resmi) & cleanup-qa.js
│   │   ├── uploads/          # Penyimpanan gambar runtime (avatars, menus, stalls, umkm, payments)
│   │   └── utils/            # apiResponse, expireReadyOrders, generateCode, generateQueueNumber
│   └── frontend/             # Multi-page web app (Pembeli, Penjual, Admin)
│       ├── admin/            # Dashboard Admin & Verifikasi QRIS
│       ├── seller/           # Dashboard Penjual (Katalog, Antrean, Laporan, Pengaturan)
│       ├── assets/           # Aset QRIS resmi Admin (qris-admin-kantinku.png)
│       ├── css/              # polish.css (stylesheet bersama)
│       └── js/               # Skrip klien modular (config, api, auth, home, menu, stall, order, dll.)
├── CONTRIBUTING.md           # Aturan Git workflow, konvensi commit & checklist PR
├── CONTRIBUTORS.md           # Daftar anggota Kelompok 4
└── README.md
```

---

## Panduan Instalasi & Menjalankan Lokal (Linux & Windows)

### 1. Prasyarat
- **Node.js** LTS v20+ & **npm**
- **MariaDB** atau **MySQL 8.0+** yang sedang berjalan

### 2. Clone & Konfigurasi Environment (`.env`)
```bash
git clone https://github.com/arjjadt/Capstone-KantinKu.git
cd Capstone-KantinKu/src/backend
```

Salin berkas contoh environment:
- **Linux / macOS (Bash):**
  ```bash
  cp .env.example .env
  ```
- **Windows (PowerShell / CMD):**
  ```powershell
  copy .env.example .env
  ```

Sesuaikan kredensial database pada `src/backend/.env`:
```env
PORT=5000
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=password_mysql_anda
DB_NAME=kantinku
DB_PORT=3306

JWT_SECRET=super_secret_kantinku_jwt_key
JWT_EXPIRES_IN=2h
AUTH_RATE_LIMIT_WINDOW_MS=900000
AUTH_RATE_LIMIT_MAX=5
```

### 3. Instalasi Dependensi, Migrasi & Seeding
Jalankan perintah berikut dari direktori `src/backend/`:
```bash
# 1. Instal dependensi backend
npm install

# 2. Buat database, jalankan skema 13 tabel & upgrade kolom secara idempoten
node database/migrate.js

# 3. Isi data demo (akun demo, Bakrie Kantin, Warung Babeh, 5 menu & contoh order)
node database/seed.js

# 4. Jalankan server Express + Socket.IO (sekaligus menyajikan frontend)
npm start
```

> **Alternatif npm script:** Anda juga dapat menggunakan `npm run migrate`, `npm run seed`, dan `npm run dev` (auto-reload via `nodemon`).

Setelah server aktif, buka aplikasi di peramban:
- **Beranda / Katalog Pembeli:** `http://localhost:5000`
- **Halaman Login:** `http://localhost:5000/login.html`
- **Cek Kesehatan API:** `http://localhost:5000/api/health`

---

## Akun Demo Bawaan (`seed.js`)

Seluruh akun demo menggunakan password yang sama: **`password123`**

| Peran | Username | Email | Keterangan |
| :--- | :--- | :--- | :--- |
| **Pembeli (`buyer`)** | `pembeli` | `pembeli@kantinku.com` | Checkout multi-warung, bayar QRIS, pantau antrean & beri rating |
| **Penjual (`seller`)** | `babeh` | `babeh@kantinku.com` | Pemilik **Warung Babeh** di **Bakrie Kantin** (5 menu aktif) |
| **Admin (`admin`)** | `admin` | `admin@kantinku.com` | Verifikasi pembayaran QRIS, kurasi UMKM/warung & manajemen user |

---

## Cara Mengganti Gambar QRIS Statis Admin

1. Ganti berkas gambar QRIS resmi di **`src/frontend/assets/qris-admin-kantinku.png`** (disarankan format PNG persegi dengan *quiet zone* putih minimal 4 modul QR agar mudah dipindai tanpa distorsi).
2. Jika nama penerima atau bank berubah, perbarui label penerima pada kartu QRIS di [`src/frontend/orders.html`](src/frontend/orders.html) dan teks banner menunggu pembayaran di [`src/frontend/js/order.js`](src/frontend/js/order.js).
3. Muat ulang halaman `http://localhost:5000/orders.html` (hard refresh `Ctrl+Shift+R`) untuk memastikan gambar baru tampil dengan `HTTP 200`.

---

## Pengujian Integrasi End-to-End Nyata (`npm run test:e2e`)

Skrip uji integrasi resmi ([`src/backend/tests/verify_progress2.js`](src/backend/tests/verify_progress2.js)) menguji langsung server Express, MariaDB, dan Socket.IO hidup (mencakup 48 skenario: Auth/JWT, RBAC, CRUD katalog, Multi-Stall Split-Order, QRIS Admin & isolasi dapur, Socket.IO real-time & room ownership, penolakan `404` pada endpoint hapus riwayat yang dicabut, HTTP security headers `helmet`, pencabutan token saat logout/ganti password, rate limiter `429`, serta pengukuran **HTTP Response Time Metrics** nyata).

Pastikan server (`npm start`) dan MariaDB aktif, lalu jalankan di terminal terpisah:
```bash
cd src/backend
npm run test:e2e
```
Skrip secara otomatis membersihkan seluruh data QA sementara (akun, warung QA, pesanan uji) dan berkas unggahan sementara di akhir eksekusi.

---

## Dokumentasi Proyek (`docs/`)

| Dokumen | Deskripsi |
| :--- | :--- |
| [2.1.1 Arsitektur Backend & Frontend](docs/2.1.1_Arsitektur_Backend_Frontend.md) | Arsitektur 3 lapis, struktur modul `src/frontend/` & `src/backend/` |
| [2.1.2 Integrasi Sistem & Spesifikasi API](docs/2.1.2_Perancangan_Integrasi_Sistem.md) | Kontrak lengkap endpoint REST API & event Socket.IO aktual |
| [2.1.3 Autentikasi & RBAC](docs/2.1.3_Autentikasi_dan_Role_Access.md) | Alur JWT, matriks RBAC, upgrade role `buyer` → `seller` & room guard |
| [2.2 Perancangan Database](docs/2.2_Perancangan_Database.md) | ERD & kamus data aktual 13 tabel (`schema.sql`, `migrate.js`, `seed.js`) |
| [2.3 Perancangan UI/UX](docs/2.3_Perancangan_UI_UX.md) | Design tokens, tipografi Plus Jakarta Sans, `polish.css` & daftar halaman |
| [Alur Kerja & Arsitektur Fitur](docs/ALUR_KERJA_DAN_ARSITEKTUR_FITUR.md) | Diagram Mermaid 3 lapis termasuk alur QRIS Admin & auto-expire 30 menit |
| [3.1.1 API Autentikasi & JWT](docs/3.1.1_API_Autentikasi_dan_JWT.md) | Laporan implementasi & hasil uji E2E autentikasi |
| [3.1.2 Role-Based Access Control](docs/3.1.2_Role_Based_Access_Control.md) | Laporan implementasi RBAC & riwayat permanen |
| [3.1.3 Manajemen Produk & UMKM](docs/3.1.3_Manajemen_Data_Produk_dan_UMKM.md) | Katalog hierarkis `UMKM_LOCATIONS` → `STALLS` → `MENU_ITEMS` & Multer |
| [3.1.4 Keranjang, Split-Order & QRIS](docs/3.1.4_Logika_Keranjang_dan_Split_Order.md) | Algoritma split-order, QRIS Admin & isolasi dapur |
| [3.1.5 Real-Time Socket.IO](docs/3.1.5_Real_Time_Status_Pesanan_SocketIO.md) | Isolasi room WebSocket, validasi kepemilikan & siklus status |
| [3.2.1 Eksplorasi UMKM & Navigasi](docs/3.2.1_Halaman_Eksplorasi_UMKM.md) | Guest Catalog, pencarian debounce 300ms & tombol langsung "Pesanan Saya" |

---

## Kolaborasi & Tim

- **Daftar Anggota Kelompok 4:** lihat [CONTRIBUTORS.md](CONTRIBUTORS.md)
- **Aturan Alur Kerja Git & Pull Request:** lihat [CONTRIBUTING.md](CONTRIBUTING.md)
