# DOKUMEN ALUR KERJA SISTEM & ARSITEKTUR TIGA LAPIS (THREE-TIER WORKFLOW)
## PLATFORM DIGITALISASI KANTIN & UMKM KAMPUS "KANTINKU"

---

Dokumen ini memuat perancangan dan penjelasan rinci mengenai arsitektur tiga lapis (*Presentation Layer*, *Application Layer*, dan *Data Layer*) serta alur kerja (*step-by-step workflow*) dari setiap fitur inti pada sistem **KantinKu**, tersinkronisasi penuh dengan implementasi aktual pada branch `main`.

---

## DAFTAR ISI FITUR
1. [Fitur 1: Autentikasi Pengguna & Sesi JWT (Register, Login & Upgrade Role)](#1-fitur-autentikasi-pengguna--sesi-jwt-register-login--upgrade-role)
2. [Fitur 2: Gerbang Otorisasi Role-Based Access Control (RBAC)](#2-fitur-gerbang-otorisasi-role-based-access-control-rbac)
3. [Fitur 3: Manajemen Katalog UMKM, Warung, dan Menu Makanan](#3-fitur-manajemen-katalog-umkm-warung-dan-menu-makanan)
4. [Fitur 4: Keranjang Terpadu & Algoritma Split-Order Multi-Warung](#4-fitur-keranjang-terpadu--algoritma-split-order-multi-warung)
5. [Fitur 5: Pembayaran QRIS Terpusat Admin, Isolasi Dapur & Auto-Expire 30 Menit](#5-fitur-pembayaran-qris-terpusat-admin-isolasi-dapur--auto-expire-30-menit)
6. [Fitur 6: Pelacakan Status Antrean Real-Time (Socket.IO), Verifikasi Pickup & Riwayat Permanen](#6-fitur-pelacakan-status-antrean-real-time-socketio-verifikasi-pickup--riwayat-permanen)
7. [Fitur 7: Eksplorasi Sentra Kuliner UMKM (Guest Catalog) & Navigasi Langsung "Pesanan Saya"](#7-fitur-eksplorasi-sentra-kuliner-umkm-guest-catalog--navigasi-langsung-pesanan-saya)

---

## 1. FITUR AUTENTIKASI PENGGUNA & SESI JWT (REGISTER, LOGIN & UPGRADE ROLE)

### A. Diagram Arsitektur Tiga Lapis
```mermaid
graph TD
    subgraph PresentationLayer["Presentation Layer (Frontend)"]
        UI["Form Login / Register (login.html / register.html)"]
        ClientLogic["Auth Script (js/auth.js & js/profile.js)"]
        ClientStorage["LocalStorage (kantinku_token & kantinku_user)"]
        UI -->|"Input Kredensial & Submit"| ClientLogic
        ClientLogic -->|"Simpan Token & Data Sesi"| ClientStorage
    end

    subgraph ApplicationLayer["Application Layer (Backend Express)"]
        Router["Auth Router (POST /api/auth/login, /register, GET /me)"]
        Validator["Input Validator (express-validator)"]
        Controller["Auth Controller (authController.js)"]
        CryptoEngine["Bcrypt (Salt 10) & JWT Signer (7d)"]

        Router -->|"Cek Format Input"| Validator
        Validator -->|"Payload Valid"| Controller
        Controller <-->|"Hash / Compare Password & Sign JWT"| CryptoEngine
    end

    subgraph DataLayer["Data Layer (MySQL / MariaDB)"]
        DB_USERS[("Tabel USERS & STALLS")]
        Controller -->|"INSERT user / SELECT by username + stallId"| DB_USERS
    end

    ClientLogic -- "HTTP POST/GET JSON" --> Router
    Controller -- "HTTP 200/201 JSON (Token + User Profile)" --> ClientLogic
```

### B. Penjelasan Langkah-demi-Langkah
1. **Input Pengguna:** Pengguna memasukkan data pada `login.html` atau `register.html`. `auth.js` memvalidasi input dasar (username tanpa spasi, email valid, password minimal 6 karakter).
2. **Pemrosesan Backend:** `authController.js` melakukan hashing kata sandi dengan `bcrypt.hash(password, 10)` saat registrasi (`role = 'buyer'`). Saat login (dilindungi `loginLimiter` CWE-307), password diverifikasi via `bcrypt.compare()` lalu diterbitkan JWT berdurasi `JWT_EXPIRES_IN` (default `2h`) lengkap dengan `jti` unik (`crypto.randomUUID()`) dan `stallId` bila role adalah `seller`. Logout dan ganti password langsung mencabut `jti` ke tabel `REVOKED_TOKENS` (CWE-613).
3. **Deteksi Upgrade Role (`buyer` → `seller`):** Saat pengguna membuka `profile.html`, `profile.js` memanggil `GET /api/auth/me` untuk membaca role terbaru di database. Jika Admin baru saja menyetujui pengajuan warungnya, sistem menampilkan banner ajakan **Login Ulang** agar JWT diperbarui dengan `role: 'seller'` dan `stallId`.

---

## 2. FITUR GERBANG OTORISASI ROLE-BASED ACCESS CONTROL (RBAC)

### A. Diagram Arsitektur Tiga Lapis
```mermaid
graph TD
    subgraph PresentationLayer["Presentation Layer (Frontend)"]
        ClientNav["Request dari Pembeli / Penjual / Admin"]
        ClientStorage["LocalStorage (Bearer Token)"]
        ClientNav -.->|"Attach Token ke Header"| ClientStorage
    end

    subgraph ApplicationLayer["Application Layer (Backend Express)"]
        Router["Protected Routes (/api/orders, /api/seller/*, /api/admin/*)"]
        AuthMW["Middleware authenticate.js (Verifikasi JWT)"]
        RBACMW["Middleware authorize.js (Cek Role vs Allowed Roles)"]
        BuyerCtrl["Order Controller (Role: buyer)"]
        SellerCtrl["Seller Controller (Role: seller)"]
        AdminCtrl["Admin Controller (Role: admin)"]
        RejectHandler["403 Forbidden Response"]

        Router --> AuthMW
        AuthMW -->|"Token Sah (req.user)"| RBACMW
        RBACMW -->|"Role = buyer"| BuyerCtrl
        RBACMW -->|"Role = seller"| SellerCtrl
        RBACMW -->|"Role = admin"| AdminCtrl
        RBACMW -->|"Role Tidak Sesuai"| RejectHandler
    end

    subgraph DataLayer["Data Layer (MySQL / MariaDB)"]
        DB_CORE[("Tabel ORDERS, STALLS, PAYMENTS")]
        BuyerCtrl --> DB_CORE
        SellerCtrl --> DB_CORE
        AdminCtrl --> DB_CORE
    end

    ClientNav -- "HTTP Request + Authorization: Bearer" --> Router
    RejectHandler -- "HTTP 403 Forbidden" --> ClientNav
```

### B. Penjelasan Langkah-demi-Langkah
1. **Injeksi Token:** `src/frontend/js/api.js` otomatis menyisipkan `Authorization: Bearer <token>` pada setiap panggilan endpoint terlindungi.
2. **Verifikasi Identitas:** `authenticate.js` memverifikasi JWT menggunakan `JWT_SECRET` dan menolak token kosong/tidak valid dengan `401 Unauthorized`.
3. **Penyaringan Peran:** `authorize('buyer')`, `authorize('seller')`, dan `authorize('admin')` mencegah lintas akses antar peran (misalnya `seller` ditolak checkout pada `POST /api/orders`, `buyer` ditolak mengakses `/api/seller/*` dan `/api/admin/*` dengan `403 Forbidden`).

---

## 3. FITUR MANAJEMEN KATALOG UMKM, WARUNG, DAN MENU MAKANAN

### A. Diagram Arsitektur Tiga Lapis
```mermaid
graph TD
    subgraph PresentationLayer["Presentation Layer (Frontend)"]
        SellerUI["Dashboard Penjual (seller/dashboard.html)"]
        MenuLogic["Script Penjual (js/seller.js)"]
        SellerUI -->|"Input Nama, Harga, Stok & Foto Menu"| MenuLogic
    end

    subgraph ApplicationLayer["Application Layer (Backend Express)"]
        Router["Seller Menu Router (/api/seller/menu)"]
        AuthRBAC["Auth & RBAC Middleware (Role: seller)"]
        UploadMW["Multer Middleware (upload.js - Image Filter & UUID)"]
        MenuCtrl["Menu Controller (menuController.js)"]

        Router --> AuthRBAC
        AuthRBAC --> UploadMW
        UploadMW --> MenuCtrl
    end

    subgraph DataLayer["Data Layer (Database & Disk Storage)"]
        FileDisk["Disk Storage (src/backend/uploads/menus/)"]
        DB_MENUS[("Tabel MENU_ITEMS")]
        DB_STALLS[("Tabel STALLS")]

        UploadMW -->|"Simpan Foto (UUID v4, maks. 20MB)"| FileDisk
        MenuCtrl -->|"Validasi owner_id Warung"| DB_STALLS
        MenuCtrl -->|"INSERT / UPDATE / DELETE"| DB_MENUS
    end

    MenuLogic -- "HTTP POST/PATCH (Multipart/Form-Data)" --> Router
    MenuCtrl -- "HTTP 200/201 JSON" --> MenuLogic
```

### B. Penjelasan Langkah-demi-Langkah
1. **Pengelolaan Menu:** Penjual mengelola katalog pada `seller/dashboard.html` melalui endpoint `/api/seller/menu` (CRUD) dan `PATCH /api/seller/menu/:id/availability` untuk toggle stok (`available` / `unavailable`).
2. **Sanitasi Berkas Multer (`src/backend/middleware/upload.js`):**
   - Hanya menerima MIME gambar (`image/*`) dengan penamaan aman berbasis `UUID v4 + ekstensi asli`.
   - Batas ukuran aktual: **10MB** untuk bukti pembayaran QRIS (`uploadPayment` → `/uploads/payments/`) dan **20MB** untuk foto profil, menu, warung, dan lokasi UMKM.
3. **Kurasi Pengajuan UMKM:** Pengajuan UMKM baru menyimpan daftar minimal 5 calon penjual pada kolom terpisah `APPLICATIONS.prospective_sellers` untuk tinjauan internal Admin tanpa mencemari deskripsi publik UMKM.

---

## 4. FITUR KERANJANG TERPADU & ALGORITMA SPLIT-ORDER MULTI-WARUNG

### A. Diagram Arsitektur Tiga Lapis
```mermaid
graph TD
    subgraph PresentationLayer["Presentation Layer (Frontend)"]
        CartUI["Keranjang Multi-Warung (menu.html / stall.html)"]
        OrderLogic["Checkout Script (js/menu.js & js/stall.js)"]
        CartStorage["LocalStorage (kantinku_cart)"]

        CartUI -->|"Checkout Item Warung A & Warung B"| OrderLogic
        CartStorage -.->|"Muat Item Keranjang"| OrderLogic
        OrderLogic -->|"Kosongkan Keranjang & Buka Modal QRIS"| CartStorage
    end

    subgraph ApplicationLayer["Application Layer (Backend Express)"]
        Router["Order Router (POST /api/orders)"]
        AuthRBAC["Auth + authorize('buyer')"]
        OrderCtrl["Order Controller (orderController.js)"]
        SplitEngine["Split-Order Engine (Grouping per stall_id)"]
        QueueGen["Queue Generator (generateQueueNumber.js)"]
        CodeCrypto["6-Digit Crypto Generator (crypto.randomInt)"]

        Router --> AuthRBAC
        AuthRBAC --> OrderCtrl
        OrderCtrl --> SplitEngine
        SplitEngine <--> QueueGen
        SplitEngine <--> CodeCrypto
    end

    subgraph DataLayer["Data Layer (MySQL / MariaDB - ACID Transaction)"]
        DB_TX["SQL Transaction (BEGIN ... COMMIT)"]
        DB_ORDERS[("Tabel ORDERS (status='pending')")]
        DB_SPLITS[("Tabel ORDER_SPLITS")]
        DB_ITEMS[("Tabel ORDER_ITEMS (price_snapshot)")]
        DB_PAY[("Tabel PAYMENTS (method='qris', status='pending')")]

        OrderCtrl --> DB_TX
        DB_TX --> DB_ORDERS
        DB_TX --> DB_SPLITS
        DB_TX --> DB_ITEMS
        DB_TX --> DB_PAY
    end

    OrderLogic -- "HTTP POST /api/orders" --> Router
    OrderCtrl -- "HTTP 201 Created (orderId, paymentId, payment_status='pending')" --> OrderLogic
```

### B. Penjelasan Langkah-demi-Langkah
1. **Validasi Ketat Checkout:** `orderController.js` memverifikasi bahwa `items` tidak kosong, `dining_option` bernilai `dine_in` atau `takeaway`, `quantity` bilangan bulat positif, seluruh warung berstatus `approved` dan `is_open = TRUE`, serta seluruh menu `available` dan cocok dengan `stall_id`-nya (`400 Bad Request` bila gagal).
2. **Transaksi ACID & Snapshot Harga:** Dalam satu transaksi SQL, sistem mencatat `ORDERS`, memecah item per warung ke `ORDER_SPLITS` (masing-masing dengan nomor antrean harian unik dan kode verifikasi 6-digit dari `crypto.randomInt(100000, 1000000)`), menyimpan `menu_name_snapshot` & `price_snapshot` di `ORDER_ITEMS`, serta membuat 1 record `PAYMENTS` (`method = 'qris'`, `status = 'pending'`).
3. **Isolasi Dapur Saat Checkout:** Berbeda dari checkout langsung, backend **tidak memancarkan** `seller:new_order` saat checkout. Pembeli diarahkan ke `orders.html?orderId=...&pay=1` untuk menyelesaikan pembayaran QRIS terlebih dahulu.

---

## 5. FITUR PEMBAYARAN QRIS TERPUSAT ADMIN, ISOLASI DAPUR & AUTO-EXPIRE 30 MENIT

### A. Diagram Alur End-to-End Pembayaran QRIS Admin
```mermaid
sequenceDiagram
    autonumber
    actor Pembeli as Pembeli (orders.html)
    participant API as Express API (:5000)
    participant DB as MySQL / MariaDB
    participant WS as Socket.IO Hub
    actor Admin as Admin (admin/dashboard.html)
    actor Penjual as Penjual (seller/dashboard.html)

    Note over Pembeli,Penjual: 1. Checkout & Isolasi Dapur (Status: pending)
    Pembeli->>API: POST /api/orders (Multi-Stall Split-Order)
    API->>DB: INSERT ORDERS + ORDER_SPLITS + PAYMENTS (qris, pending)
    API-->>Pembeli: 201 Created -> Buka Modal QRIS Admin GoPay Merchant (Batas 30 Menit)
    Note over Penjual: Pesanan BELUM tampil di /api/seller/queue (Isolasi Anti No-Show)

    Note over Pembeli,Admin: 2. Scan QRIS & Unggah Bukti Bayar
    Pembeli->>API: POST /api/orders/:id/payment-proof (Multipart, maks. 10MB)
    API->>DB: UPDATE PAYMENTS SET proof_url, proof_uploaded_at
    API->>WS: Emit 'admin:payment_proof_uploaded' ke room 'admin_room'
    WS-->>Admin: Badge & Daftar Verifikasi QRIS Bertambah Real-Time
    API-->>Pembeli: 200 OK ("Menunggu Konfirmasi Admin")

    Note over Admin,Penjual: 3. Verifikasi Pembayaran oleh Admin
    alt Admin Konfirmasi Lunas (Wajib proof_url != NULL)
        Admin->>API: PATCH /api/admin/payments/:id/verify { status: "paid" }
        API->>DB: UPDATE PAYMENTS SET status='paid', paid_at=NOW(), verified_by
        par Teruskan ke Masing-Masing Dapur Warung
            API->>WS: Emit 'seller:new_order' ke room 'stall_<stallId>'
            WS-->>Penjual: Pesanan Lunas Muncul di Antrean Aktif
        and Kabari Pembeli Real-Time
            API->>WS: Emit 'order:payment_updated' ke room 'order_<splitId>'
            WS-->>Pembeli: Modal QRIS Tertutup -> Pesanan Masuk Dapur
        end
    else Admin Tolak Pembayaran (Bukti Invalid / Nominal Salah)
        Admin->>API: PATCH /api/admin/payments/:id/verify { status: "failed", rejection_reason }
        API->>DB: UPDATE PAYMENTS='failed', ORDERS='cancelled', ORDER_SPLITS='cancelled'
        API->>WS: Emit 'order:status_updated' (paymentStatus='failed') ke Pembeli
        WS-->>Pembeli: Notifikasi Alasan Penolakan & Pembatalan
    else Pembeli Tidak Unggah Bukti > 30 Menit (expireUnpaidOrders)
        API->>DB: Auto-cancel PAYMENTS='failed', ORDERS='cancelled', ORDER_SPLITS='cancelled'
        API->>WS: Emit 'order:status_updated' ke Pembeli
    end
```

### B. Aturan Bisnis Utama
1. **Aset QRIS Resmi GoPay Merchant:** Modal pembayaran pada [`orders.html`](../src/frontend/orders.html) menampilkan kartu **QRIS Admin KantinKu (GoPay Merchant)** (**PEONIEZ TREATS, PONDOK ME**, NMID `ID1025421776978`) menggunakan aset lossless [`src/frontend/assets/qris-admin-kantinku.png`](../src/frontend/assets/qris-admin-kantinku.png) beserta panduan 3 langkah.
2. **Syarat Wajib Bukti Bayar:** Endpoint `PATCH /api/admin/payments/:id/verify` dengan `status: 'paid'` menolak (`400`) jika `proof_url` masih kosong, dan tombol **Konfirmasi Lunas** di Dashboard Admin dinonaktifkan hingga pembeli mengunggah bukti.
3. **Isolasi Dapur & Laporan Penjual:** Seluruh query antrean aktif, riwayat antrean, pembaruan status, dan laporan omzet penjual (`sellerQueueController.js`, `sellerReportController.js`) mewajibkan `PAYMENTS.status = 'paid'`.
4. **Sweeper Auto-Expire 30 Menit ([`expireReadyOrders.js`](../src/backend/utils/expireReadyOrders.js)):** Dijalankan periodik setiap 60 detik dan saat query pesanan:
   - `expireUnpaidOrders()`: Membatalkan pesanan `pending` yang belum mengunggah bukti (`proof_url IS NULL`) melewati 30 menit (`PAYMENTS.status = 'failed'`, `ORDERS`/`ORDER_SPLITS = 'cancelled'`). Pesanan yang sudah mengunggah bukti **tidak** ikut kedaluwarsa sembari menunggu verifikasi Admin.
   - `expireReadyOrders()`: Membatalkan sub-antrean `ready` jika kode pickup 6-digit tidak diverifikasi dalam 30 menit sejak `ready_at`.

---

## 6. FITUR PELACAKAN STATUS ANTREAN REAL-TIME (SOCKET.IO), VERIFIKASI PICKUP & RIWAYAT PERMANEN

### A. Diagram Arsitektur Tiga Lapis
```mermaid
graph TD
    subgraph PresentationLayer["Presentation Layer (Frontend)"]
        SellerScreen["Dashboard Penjual (seller/dashboard.html)"]
        BuyerScreen["Pesanan Saya (orders.html)"]
        SocketClientBuyer["Socket.IO Client (order.js)"]
        SocketClientSeller["Socket.IO Client (seller.js)"]

        BuyerScreen <--> SocketClientBuyer
        SellerScreen <--> SocketClientSeller
    end

    subgraph ApplicationLayer["Application Layer (Backend Express & WebSocket)"]
        QueueRouter["Queue Router (PATCH /:splitId/status, POST /:splitId/verify)"]
        QueueCtrl["Queue Controller (sellerQueueController.js)"]
        SocketServer["Socket.IO Server (:5000)"]
        RoomSecurity["Ownership Validator (socket.js)"]

        QueueRouter --> QueueCtrl
        QueueCtrl --> SocketServer
        SocketServer <--> RoomSecurity
    end

    subgraph DataLayer["Data Layer (MySQL / MariaDB)"]
        DB_SPLITS[("Tabel ORDER_SPLITS & PAYMENTS (Permanen)")]
        QueueCtrl -->|"UPDATE status (preparing / ready / completed)"| DB_SPLITS
        RoomSecurity -->|"SELECT cek kepemilikan splitId"| DB_SPLITS
    end

    BuyerScreen -- "socket.emit('join_order_room', splitId)" --> SocketServer
    SellerScreen -- "HTTP PATCH /api/seller/queue/:splitId/status" --> QueueRouter
    SellerScreen -- "HTTP POST /api/seller/queue/:splitId/verify" --> QueueRouter
    SocketServer -- "Push 'order:status_updated'" --> SocketClientBuyer
```

### B. Siklus Dapur, Verifikasi Pickup & Audit Permanen
1. **Validasi Kepemilikan Room:** Saat pembeli memanggil `join_order_room(splitId)`, `socket.js` memeriksa ke database bahwa `socket.user.id` adalah pemilik pesanan (`o.buyer_user_id`) atau pemilik warung (`os.stall_id`).
2. **Transisi Status Dapur:** Penjual memperbarui status `pending` → `preparing` → `ready` melalui `PATCH /api/seller/queue/:splitId/status` (`ready_at` mulai dicatat saat `ready`). Setiap perubahan dipancarkan instan via `order:status_updated`.
3. **Verifikasi Pickup 6-Digit:** Saat pembeli mengambil pesanan, penjual memvalidasi kode 6-digit melalui `POST /api/seller/queue/:splitId/verify` (maksimal 30 menit sejak `ready_at`). Jika cocok, status berubah menjadi `completed` dan tombol ulasan aktif di sisi pembeli.
4. **Riwayat Transaksi Permanen:** Baik pembeli maupun penjual **tidak dapat menghapus riwayat pesanan** (`DELETE /api/orders/history` dan `DELETE /api/seller/queue/history` dicabut / `404`), sehingga seluruh catatan transaksi utuh untuk analisis perilaku pengguna (*behavior analysis*) dan audit.

---

## 7. FITUR EKSPLORASI SENTRA KULINER UMKM (GUEST CATALOG) & NAVIGASI LANGSUNG "PESANAN SAYA"

### A. Diagram Arsitektur Tiga Lapis
```mermaid
graph TD
    subgraph PresentationLayer["Presentation Layer (Frontend)"]
        NavShortcut["Navbar 'Pesanan Saya' + Bottom Nav + Active Badge (api.js)"]
        SearchInput["Live Search Bar (Debounce 300ms) & Filter Kota"]
        DOMRenderer["UMKM Grid & Shimmer Skeleton (home.js)"]

        SearchInput --> DOMRenderer
    end

    subgraph ApplicationLayer["Application Layer (Backend Express)"]
        UmkmRouter["Public UMKM Router (GET /api/umkm)"]
        OrderRouter["Buyer Orders Router (GET /api/orders)"]
        UmkmCtrl["umkmController.js"]
        OrderCtrl["orderController.js"]

        UmkmRouter --> UmkmCtrl
        OrderRouter --> OrderCtrl
    end

    subgraph DataLayer["Data Layer (MySQL / MariaDB)"]
        DB_UMKM[("Tabel UMKM_LOCATIONS (approved) & STALLS")]
        DB_ORDERS[("Tabel ORDERS & PAYMENTS")]

        UmkmCtrl --> DB_UMKM
        OrderCtrl --> DB_ORDERS
    end

    DOMRenderer -- "HTTP GET /api/umkm?search=...&city=..." --> UmkmRouter
    NavShortcut -- "HTTP GET /api/orders (khusus buyer login)" --> OrderRouter
    UmkmCtrl -- "HTTP 200 OK (Katalog Publik Guest)" --> DOMRenderer
    OrderCtrl -- "Hitung Pesanan Aktif -> Update Badge" --> NavShortcut
```

### B. Penjelasan Langkah-demi-Langkah
1. **Akses Katalog Publik (*Guest*):** Pengunjung dapat langsung membuka `index.html`, `menu.html`, dan `stall.html` tanpa login untuk mencari UMKM (debounce 300ms), memfilter kota, melihat warung, menu, harga, dan ulasan.
2. **Akses Langsung "Pesanan Saya" & Badge Aktif:**
   - Pada **Desktop & Tablet**, tombol pil **"Pesanan Saya"** tampil langsung di navbar atas seluruh halaman pembeli (`index.html`, `menu.html`, `stall.html`, `orders.html`, `profile.html`, `apply-umkm.html`, `apply-stall.html`) saat pengguna login sebagai `buyer`, tanpa perlu masuk ke Profil/dropdown terlebih dahulu.
   - Pada **Mobile (360–412px)**, *bottom navigation bar* menampilkan tab **Beranda | Pesanan | Profil** secara konsisten (termasuk di `menu.html` dan `stall.html`, dengan `#cart-bar` mengambang rapi di `bottom-16` di atas bottom nav).
   - Utilitas `initBuyerOrdersNav()` di `api.js` otomatis memperbarui seluruh `[data-orders-badge]` dengan jumlah pesanan aktif / menunggu pembayaran QRIS.
