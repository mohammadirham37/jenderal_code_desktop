/** App shell, palette, quick open, updates, badges, explorer, editor and terminal panel. */
const strings: Record<string, string> = {
  // App shell / navigation
  "JenderalCode: projects": "JenderalCode: proyek",
  Projects: "Proyek",
  Workspace: "Ruang kerja",
  Providers: "Provider",
  Agents: "Agen",
  Sessions: "Sesi",
  Settings: "Pengaturan",
  "{label}: open a project first": "{label}: buka proyek terlebih dahulu",
  "Update to v{version}": "Perbarui ke v{version}",
  "Zoom {pct}%: click or press {key} to reset": "Zoom {pct}%: klik atau tekan {key} untuk mengatur ulang",
  "Toggle theme": "Ganti tema",

  // Cloud badge / cloud helpers
  "JenderalCode Cloud AI: not signed in. Sign in with Google to chat with {model}.":
    "JenderalCode Cloud AI: belum masuk. Masuk dengan Google untuk chat dengan {model}.",
  "Cloud · sign in": "Cloud · masuk",
  "JenderalCode Cloud AI: signed in as {email} · {n} requests left":
    "JenderalCode Cloud AI: masuk sebagai {email} · sisa {n} request",
  "This JenderalCode Cloud AI account was in use on another device at the same time, so this device was signed out. Don't use one free account on more than one device.":
    "Akun JenderalCode Cloud AI ini dipakai di perangkat lain pada saat yang sama, jadi perangkat ini dikeluarkan. Jangan pakai satu akun gratis di lebih dari satu perangkat.",
  Free: "Gratis",
  "{count} per {h} h": "{count} per {h} jam",
  "resets {time}": "reset {time}",
  "until {date}": "sampai {date}",

  // Command palette
  Go: "Buka",
  "Go to Projects": "Buka Proyek",
  "Go to Coding Workspace": "Buka Ruang Kerja Coding",
  "Go to Provider Center": "Buka Pusat Provider",
  "Go to Agent Studio": "Buka Studio Agen",
  "Go to Sessions": "Buka Sesi",
  "Go to Settings": "Buka Pengaturan",
  "Open project folder…": "Buka folder proyek…",
  "Switch to light theme": "Ganti ke tema terang",
  "Switch to dark theme": "Ganti ke tema gelap",
  Appearance: "Tampilan",
  "Save active file": "Simpan file aktif",
  Editor: "Editor",
  "Go to file…": "Buka file…",
  "New chat session": "Sesi chat baru",
  Chat: "Chat",
  "Switch to Code layout (editor + chat)": "Ganti ke tata letak Code (editor + chat)",
  "Switch to Chat layout (chat-first)": "Ganti ke tata letak Chat (utamakan chat)",
  Layout: "Tata letak",
  "Export history as JSON…": "Ekspor riwayat sebagai JSON…",
  Data: "Data",
  "Export history": "Ekspor riwayat",
  "Type a command…": "Ketik perintah…",
  "No commands found": "Perintah tidak ditemukan",

  // Quick open
  "Search files by name…": "Cari file berdasarkan nama…",
  "No matching files": "Tidak ada file yang cocok",
  "No files": "Tidak ada file",

  // Remote badge
  "Remote control is on: {online} of {total} phone(s) online": "Kendali jarak jauh aktif: {online} dari {total} ponsel online",
  "Remote control is on, but the relay cannot be reached": "Kendali jarak jauh aktif, tetapi relay tidak dapat dijangkau",
  ". Phones may use Full access, terminals and file/git writes.":
    ". Ponsel boleh memakai Akses penuh, terminal, dan penulisan file/git.",

  // UI primitives
  Close: "Tutup",

  // Updates
  "Update v{version}": "Perbarui v{version}",
  "Checking…": "Memeriksa…",
  "Up to date": "Sudah terbaru",
  "Retry check": "Periksa lagi",
  "Check updates": "Cek pembaruan",
  "Could not check for updates: {error}": "Gagal memeriksa pembaruan: {error}",
  "{app}: check for updates": "{app}: periksa pembaruan",
  "Update available": "Pembaruan tersedia",
  "you have v{version}": "versi Anda v{version}",
  "What's new": "Yang baru",
  "The app restarts to finish. Running agent turns and terminals stop; your project, chat and terminal tabs come back after the restart (agent CLIs continue their last conversation).":
    "Aplikasi akan dimulai ulang untuk menyelesaikan. Giliran agen dan terminal yang berjalan akan berhenti; proyek, chat, dan tab terminal Anda kembali setelah dimulai ulang (CLI agen melanjutkan percakapan terakhirnya).",
  "Downloading {done} of {total} ({pct}%)": "Mengunduh {done} dari {total} ({pct}%)",
  "Downloading {done}": "Mengunduh {done}",
  "Installed, restarting…": "Terpasang, memulai ulang…",
  Later: "Nanti",
  "Try again": "Coba lagi",
  "Install and restart": "Pasang dan mulai ulang",

  // Terminal panel / centre tabs / agent activity
  "New terminal": "Terminal baru",
  "Install {name}": "Pasang {name}",
  "Chat: {title}": "Chat: {title}",
  agent: "agen",

  // File explorer
  "Names cannot contain . or .. segments": "Nama tidak boleh berisi segmen . atau ..",
  "Delete the folder {path}? This cannot be undone.": "Hapus folder {path}? Tindakan ini tidak dapat dibatalkan.",
  "Delete the file {path}? This cannot be undone.": "Hapus file {path}? Tindakan ini tidak dapat dibatalkan.",
  Explorer: "Penjelajah",
  "Hide hidden files": "Sembunyikan file tersembunyi",
  "Show hidden files": "Tampilkan file tersembunyi",
  "New file": "File baru",
  "New folder": "Folder baru",
  "Rename selected (F2)": "Ganti nama yang dipilih (F2)",
  "Delete selected": "Hapus yang dipilih",
  Refresh: "Muat ulang",
  Dismiss: "Tutup",
  "Add to chat": "Tambahkan ke chat",
  "Copy path": "Salin path",
  "Copy relative path": "Salin path relatif",
  Rename: "Ganti nama",
  Delete: "Hapus",

  // Editor
  "Formatted ({by})": "Diformat ({by})",
  "Format document (Shift+Alt+F)": "Format dokumen (Shift+Alt+F)",
  "Editor language (detected from the file extension; change it if needed)":
    "Bahasa editor (dideteksi dari ekstensi file; ubah bila perlu)",
  "Plain Text": "Teks Biasa",
  "Code intelligence and formatting run this project's own tooling (build scripts, npm packages, formatter config). Trust the project only if you trust its code.":
    "Kecerdasan kode dan pemformatan menjalankan tooling milik proyek ini (skrip build, paket npm, konfigurasi formatter). Percayai proyek ini hanya jika Anda memercayai kodenya.",
  "Trust project": "Percayai proyek",
  "Not now": "Nanti saja",
  "No file open": "Tidak ada file yang terbuka",
  "Select a file in the explorer, or ask the agent to read one.": "Pilih file di penjelajah, atau minta agen membacanya.",
};
export default strings;
