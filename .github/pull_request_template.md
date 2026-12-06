## Ringkasan Perubahan
<!-- Jelaskan secara singkat apa yang diubah dan mengapa perubahan ini diperlukan -->

## Kode WBS / Issue Terkait
<!-- Contoh: WBS 3.1.5, Prioritas 1, atau nomor Issue GitHub (#...) -->

## Jenis Perubahan
- [ ] Fitur baru (`feat`)
- [ ] Perbaikan bug / regresi (`fix`)
- [ ] Dokumentasi (`docs`)
- [ ] Pengujian / QA (`test`)
- [ ] Pemeliharaan / konfigurasi (`chore`)

## Cara Pengujian Lokal
<!-- Tuliskan langkah pengujian yang sudah dijalankan sebelum membuka PR -->
1. 
2. 

## Checklist Wajib Sebelum Merge
- [ ] Branch ini sudah disinkronkan dengan `origin/main` terbaru (`git fetch origin && git merge origin/main`)
- [ ] Saya sudah memeriksa tab **Files Changed** dan memastikan tidak ada kode rekan lain yang tidak sengaja ter-*revert*
- [ ] Tidak ada *template literal* rusak (seperti `\${...}`) atau error sintaks
- [ ] Tidak ada file sensitif (`.env`) maupun file gambar hasil upload lokal (`src/backend/uploads/`) yang ikut ter-commit
- [ ] Perubahan sudah diuji secara lokal dan berjalan sesuai harapan
