# GAWEDEUI — Neo-brutalist edition

GAWEDEUI task management interface in a warm, colorful Neo-brutalist style, adapted from the visual principles of the references provided by the user. Existing navigation and application pages are retained, with responsive layouts for mobile.

## Files

- `index.html` — application markup and page structure
- `styles.css` — application styles and responsive Neo-brutalist theme
- `app.js` — application interactions and realtime clock
- `tailwind.config.js` — Tailwind theme configuration

## Run

Open `index.html` in a modern browser. The project keeps the existing CDN-based setup; internet access may be needed for its external libraries and fonts.

## Revisi 21 Desember 2026
- Detail subtask terpisah, dengan deadline masing-masing dan progress. Subtask disimpan di kolom JSON subtasks berupa title, done, deadline. Deadline awal mengikuti task induk, tetapi dapat diubah per subtask. Jika belum ada deadline induk ketika membuat subtask, deadline diisi saat task disimpan. Tanggal subtask yang sudah dipilih tidak otomatis berubah.
- Status Done meminta konfirmasi, lalu menyimpan status Done serta archived dan archived_at sekaligus.
- Resume dashboard, progress project dan laporan memasukkan task Done yang diarsipkan; task yang diarsipkan tanpa Done tidak dihitung selesai.
- Tombol hapus task menyediakan opsi arsip dan hapus permanen.
- Update/insert task diverifikasi melalui respons database.
- Deploy dengan mengganti index.html, app.js, styles.css dan tailwind.config.js pada project Vercel yang sama. Tidak perlu migrasi jika kolom subtasks menerima objek JSON bebas.

## Revisi Catatan
- Daftar Catatan dan ringkasan project menampilkan preview maksimal tiga baris, tanpa mengubah isi tersimpan.
- Baca lengkap membuka modal baca yang dapat digulir. Edit dan hapus tetap tersedia.
- Ekspor catatan lengkap per item ke PDF dan Word (.docx), termasuk judul, project, paragraf, daftar, tabel, dan tautan terkait. Format pemformatan inline kompleks (warna, ukuran dan variasi font) disederhanakan saat ekspor.
- Word menggunakan JSZip dari CDN; PDF menggunakan jsPDF dan AutoTable yang sudah digunakan laporan. Tidak perlu perubahan database.

## Revisi Kanban
- Task Done yang sudah diarsipkan tetap terlihat pada kolom Done dan ikut dihitung pada jumlah kolom, sesuai filter project.
- Task arsip selain Done tidak tampil di Kanban. Kartu arsip bertanda Diarsipkan; detail subtask dapat dibaca, tetapi tidak dapat digeser atau diedit. Pemulihan dan penghapusan permanen tetap melalui Arsip Task.
- Tidak diperlukan perubahan database.

## Revisi Tahun Kerja (22 Desember 2026)
- Pemilih tahun kerja global default tahun berjalan (WIB) pada awal sesi; mengatur Dashboard, Semua Task, Kanban, statistik dan detail Project, Arsip, Catatan, Dokumen, Notifikasi, dan laporan. Project tetap master bersama.
- Form task/dokumen/catatan memiliki kolom tahun kerja (editable) independen dari deadline. Subtask mewarisi tahun task induk. Done arsip tetap terlihat di Kanban dan resume tahunnya.
- Teruskan task Todo/Progress ke tahun berikutnya melalui Edit Task; mengubah tahun task yang sama, bukan menggandakan. Deadline, subtask, lampiran, status tetap. Task selesai/arsip tidak dipindahkan otomatis.
- Migrasi: backup database, jalankan `migrations/20261222_work_year.sql` pada Supabase SQL Editor, periksa hasil rekap tahun, baru deploy frontend. Tahun lama task dari deadline, fallback created_at WIB; catatan/dokumen dari created_at WIB; tanpa tanggal masuk 2026. Tidak menghapus/mengarsipkan data. Migrasi dapat dijalankan ulang dan tidak menimpa tahun yang sudah diisi.
- Jika migrasi belum dijalankan, data lama masih terbaca dengan aturan inferensi tetapi simpan tahun baru tidak dapat berhasil; aplikasi menampilkan error, bukan status sukses palsu. Data lokal catatan/dokumen yang sudah ada sebelumnya tetap terlihat dan bisa diedit lokal, tidak otomatis tersinkronisasi.
- Penghapusan project ditolak bila cache memuat task, dokumen, atau catatan terkait pada tahun lain; project tetap master lintas tahun.
