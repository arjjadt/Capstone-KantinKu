# Panduan Kontribusi & Alur Kerja Git — KantinKu (Kelompok 4)

Dokumen ini menjadi standar kerja kolaborasi GitHub bagi seluruh anggota Kelompok 4 agar perubahan kode berjalan rapi, aman, tidak saling menimpa (*overwrite*), dan mudah ditelusuri (*traceable*).

---

## 1. Aturan Utama Branch `main`

- **Dilarang `git push` langsung ke `main`.**
- Semua perubahan (kode, dokumentasi, pengujian, konfigurasi) wajib dikerjakan di *feature branch* baru dan digabungkan melalui **Pull Request (PR)**.
- Branch `main` harus selalu dalam kondisi bersih dan dapat dijalankan.

---

## 2. Alur Kerja Harian (Wajib Sinkron Sebelum & Sesudah Kerja)

1. **Sinkronkan `main` sebelum membuat branch baru:**
   ```bash
   git checkout main
   git pull origin main
   ```
2. **Buat branch sesuai jenis pekerjaan:**
   - Fitur baru: `feat/<nama-fitur>` (contoh: `feat/validasi-checkout`)
   - Perbaikan bug: `fix/<nama-bug>` (contoh: `fix/socket-room-ownership`)
   - Dokumentasi: `docs/<topik>` (contoh: `docs/update-wbs-3-4`)
   - Pengujian / QA: `qa/<topik>` (contoh: `qa/e2e-checkout-flow`)
   - Pemeliharaan / konfigurasi: `chore/<topik>` (contoh: `chore/cleanup-scripts`)
3. **Commit perubahan secara bertahap dengan konvensi Conventional Commits:**
   - `feat:` penambahan fitur baru
   - `fix:` perbaikan bug atau regresi
   - `docs:` perubahan dokumentasi (`README.md`, `docs/`, `CONTRIBUTORS.md`)
   - `test:` penambahan atau perbaikan skrip pengujian
   - `chore:` konfigurasi, dependensi, atau perapian repositori
4. **Sinkronkan ulang dengan `main` terbaru sebelum push & membuka PR:**
   ```bash
   git fetch origin
   git merge origin/main
   ```
   *(Langkah ini wajib dilakukan agar perubahan anggota lain di `main` tidak tertimpa saat PR dibuka, seperti insiden ter-revert-nya validasi Socket.IO pada PR sebelumnya).*

---

## 3. Standar Code Review & Merge Pull Request

Setiap PR wajib ditinjau oleh Project Manager (`@arjjadt`) atau minimal **1 anggota tim lain** sebelum di-*merge*. Saat meninjau tab **Files Changed**, reviewer dan pembuat PR wajib memastikan:

1. **Tidak ada kode rekan lain yang ter-*revert* atau tertimpa** tanpa alasan yang disepakati.
2. **Tidak ada *template literal* JavaScript yang rusak** atau ter-*escape* (seperti `` `\${variable}` ``).
3. **Tidak ada file rahasia atau hasil upload lokal** (`.env`, `.env.*`, gambar di `src/backend/uploads/` selain `.gitkeep`).
4. **Perubahan telah diuji secara lokal** dan tidak merusak alur aplikasi utama.

---

## 4. Identitas Git Lokal (Wajib untuk Traceability Capstone)

Setiap anggota kelompok **wajib** mengatur nama dan email Git lokal sesuai akun GitHub pribadinya agar setiap *commit* tercatat jelas pada penilaian Capstone:

```bash
git config user.name "Nama / Username GitHub Anda"
git config user.email "email-terdaftar-github@example.com"
```

Cek kembali dengan `git log -1` sebelum melakukan `git push` ke branch Anda.
