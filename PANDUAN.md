# SPS Hatoy — aplikasi Android

Aplikasi Android asli, tanpa situs web dan tanpa PWA. Semua tampilan dibundel di dalam APK (`android/app/src/main/assets/www`) lalu dibuka di WebView milik aplikasi. Login memakai akun Google di HP. Data satu sekolah disimpan di **server sekolah** (Cloudflare Worker `sps-hatoy-api` + database D1 `sps-hatoy-db`) dan dipakai bersama semua anggota sekolah (admin dan guru). Di HP hanya ada salinan sementara yang dihapus saat keluar akun.

## Isi folder

- `src/app.html`: salinan aplikasi dari artifact claude.ai (sumber utama tampilan dan fitur).
- `src/standalone.js`, `src/standalone.css`: layar masuk, pilih/buat sekolah, sinkron ke server, anggota sekolah, riwayat perubahan, keluar, hapus akun.
- `src/icons/`, `src/config.js`: ikon dan pengaturan yang ikut dibundel. `config.js` berisi alamat server (`api`).
- `server/`: server sekolah (Cloudflare Worker, `cloudflare.config.ts`, kode di `server/src/index.js`). Pasang ulang: `cd server && npx cf deploy`. Uji di komputer: `cd server && npx cf dev -- --port 8790` (di mode ini login uji `dev:email` aktif; di server asli ditolak).
- `scripts/build.py`: merakit tampilan ke `android/app/src/main/assets/www`. Jalankan setiap kali `src/` berubah, sebelum build APK.
- `android/`: proyek Android. `MainActivity.java` berisi WebView dan jembatan `Asli` (login Google, simpan file, bersihkan data).
- `rilis-apk/`: APK siap pasang.

## Tata letak

- Bilah atas ringkas: judul halaman, tombol kembali (di halaman turunan) dan ikon Pengaturan. Titik oranye di ikon berarti sinkron ke server sekolah bermasalah atau sedang offline.
- Menu bawah (HP) hanya di dua halaman utama: Beranda (absen guru) dan Lainnya. Halaman lain tampil penuh dengan tombol kembali. Di layar lebar (900 px ke atas) menu pindah ke samping kiri dan Pengaturan ikut di sana.
- Beranda = Absen guru hari ini (Hadir/Izin/Sakit/Dinas luar, jam datang dan pulang), lalu Rekap & cetak dan Daftar guru.
- Lainnya: kartu Rapor, Keuangan BOP, Surat, Kesiswaan, Perencanaan, Data anak, Kop & logo, lalu Daftar guru, Rekap absen guru dan Pengaturan.
- Pengaturan: Akun (status sinkron, Anggota sekolah, Riwayat perubahan, keluar, hapus akun dari sekolah, hapus sekolah untuk admin), Sekolah, Tampilan (ukuran tulisan, petunjuk langkah), Bantuan. Pilihan tampilan disimpan di HP (`sps-pref`).
- Di HP, halaman yang punya hasil cetak memakai pilihan "Isi data | Lihat & unduh" di atas, menggantikan tombol mengambang.

## Cara kerja

| Kejadian | Yang terjadi |
|---|---|
| Masuk dengan Google | Token Google (izin: nama dan email saja) dikirim sekali ke server, dicek harus dari project Google Cloud "sps hatoy", lalu ditukar dengan sesi server 60 hari. |
| Belum punya sekolah | Muncul pilihan: guru minta ditambahkan oleh admin, atau admin membuat sekolah baru (data yang sudah ada di HP ikut diunggah; kalau masih data contoh, mulai kosong). |
| Mengisi/mengubah apa pun | Disimpan di HP, lalu sekitar 1 detik kemudian dikirim ke server per dokumen (profil, logo, tiap anak, tiap foto, BOP, surat, absen anak, perencanaan, dan tiap absen guru per guru per hari). Dokumen yang tidak berubah tidak dikirim. |
| Perubahan dari anggota lain | Ditarik setiap 20 detik dan saat aplikasi dibuka lagi. Tidak menimpa layar saat guru sedang mengetik atau membuka kunci edit. Dua orang mengubah dokumen yang sama: yang terakhir menang. |
| Anggota sekolah | Admin menambah email Google sebagai Guru (isi semua data) atau Admin (juga atur anggota). Sekolah selalu punya minimal satu admin. |
| Riwayat perubahan | Setiap perubahan dicatat di server: siapa, dokumen apa, kapan. Terlihat di Pengaturan. |
| Offline | Tetap tersimpan di HP dan dikirim saat online. Ekspor Word/Excel/PDF butuh internet untuk memuat pustakanya. |
| Unduh Word/Excel/PDF | File disimpan ke folder `Download/SPS Hatoy` di HP, lalu langsung ditawarkan untuk dibuka. |
| Keluar | Perubahan terakhir dikirim dulu, sesi server dan izin Google dicabut, lalu semua data WebView di HP dihapus. Data sekolah tetap di server. |
| Hapus akun saya | Akun dikeluarkan dari sekolah (admin terakhir tidak bisa), lalu HP dibersihkan. |
| Hapus sekolah (admin) | Semua data, riwayat dan anggota sekolah dihapus permanen dari server. |
| Coba tanpa masuk | Data contoh, tidak disimpan ke mana pun. |

## Google Cloud (project "sps hatoy")

Login Android butuh **OAuth client jenis Android**:

1. Google Auth Platform → **Clients → Create client**.
2. Application type: **Android**.
3. Package name: `com.spshatoy.app`
4. SHA-1 certificate fingerprint: `9E:7D:87:9A:8E:CE:4F:2E:B3:90:2C:A1:E2:45:2B:C0:51:A0:4F:12`
5. Klik **Create**. Client ID-nya tidak perlu disalin ke mana pun; Google mengenali aplikasi dari nama paket dan sidik jari kunci.

Lainnya:
- **Data Access**: sejak versi server, aplikasi hanya meminta `openid`, `email` dan `profile`. Scope `drive.appdata` boleh dihapus dari daftar.
- **Audience**: selama status **Testing**, hanya email di **Test users** yang bisa masuk (maksimal 100). Karena scope-nya tinggal nama dan email, aplikasi bisa di-**Publish app** tanpa proses verifikasi Google (selama logo aplikasi tidak diunggah).
- Client lama jenis **Web application** ("sps hatoy") tidak dipakai lagi, karena situs workers.dev sudah dihapus. Boleh dihapus.
- Kalau nanti rilis lewat Play Store dengan "Play App Signing", tambahkan juga SHA-1 kunci dari Play Console sebagai client Android kedua.

## Build APK

JDK 21, Gradle 8.14.3 dari cache Gradle:

```bash
python3 scripts/build.py
cd android && JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64 ~/.gradle/wrapper/dists/gradle-8.14.3-bin/*/gradle-8.14.3/bin/gradle assembleRelease
cp app/build/outputs/apk/release/app-release.apk ../rilis-apk/sps-hatoy-<versi>.apk
```

- Paket `com.spshatoy.app`, versi sekarang 1.3.1 (versionCode 6). Setiap rilis baru, naikkan `versionCode` dan `versionName` di `android/app/build.gradle`.
- AAB untuk Play Store: ganti `assembleRelease` dengan `bundleRelease`.
- Kunci tanda tangan: `android/admin-paud.jks`, kata sandinya di `android/keystore.properties`. **Simpan cadangan kedua file ini di tempat aman.** Tanpa file ini aplikasi tidak bisa diperbarui, dan sidik jari SHA-1 di Google Cloud ikut berubah.

## Bantuan AI

Tombol "Tulis dengan AI" hanya ada di versi claude.ai (memakai akun Claude pengguna). Di aplikasi Android tombol itu otomatis tersembunyi. Kalau nanti mau diaktifkan, perlu server kecil yang memanggil Claude API dengan kunci API milik pemilik aplikasi.

## Video tutorial

- Video panduan (2 menit 44 detik, 14 bagian, suara Aries dari ElevenLabs, data contoh TK Pelangi Ceria) ada di Google Drive pemilik, folder `ClaudeHP/13 sps hatoy tutorial`, file "Tutorial SPS Hatoy.mp4".
- Dibagikan "siapa saja yang punya link: hanya lihat", dengan opsi unduh, cetak dan salin dimatikan untuk penonton (`copyRequiresWriterPermission`). Link: https://drive.google.com/file/d/1qZwsr_RViiId4NasNULEOw2FnzfBx8Dy/view
- Di aplikasi: Pengaturan → Bantuan → "Video tutorial" (mulai versi 1.4.1). Di APK link-nya dibuka lewat aplikasi Drive atau browser HP.
- Proyek video (bisa diedit dan dirender ulang): `~/Videos/dvhts/assets/13 sps hatoy tutorial/film` (`python3 work/build.py`, `python3 work/mix.py`, lalu `npx hyperframes render`). Kalau video diganti, unggah dengan file ID yang sama (atau ganti link di `src/app.html`) supaya link di aplikasi tetap jalan.
