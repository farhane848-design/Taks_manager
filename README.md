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
