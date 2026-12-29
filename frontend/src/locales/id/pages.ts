/** Provider Center, Cloud card, Agent Studio, Sessions, Git panel, diff view, Welcome and browser preview. */
const strings: Record<string, string> = {
  // Provider Center
  "Name is required.": "Nama wajib diisi.",
  "Base URL is required.": "Base URL wajib diisi.",
  enabled: "aktif",
  disabled: "nonaktif",
  "key stored": "key tersimpan",
  "Mock (local)": "Mock (lokal)",
  "External CLI": "CLI eksternal",
  "Test & refresh": "Uji & muat ulang",
  Edit: "Ubah",
  "Models ({n})": "Model ({n})",
  "Delete provider {name}? Its stored key will be removed too.": "Hapus provider {name}? Key yang tersimpan juga akan dihapus.",
  "Connected in {ms}ms · {n} model(s) available": "Terhubung dalam {ms}ms · {n} model tersedia",
  "No models. Run “Test & refresh” or add one manually.": "Belum ada model. Jalankan “Uji & muat ulang” atau tambahkan secara manual.",
  "model name, e.g. gpt-4o-mini": "nama model, mis. gpt-4o-mini",
  "Input price per 1M tokens (USD, optional)": "Harga input per 1 juta token (USD, opsional)",
  "Output price per 1M tokens (USD, optional)": "Harga output per 1 juta token (USD, opsional)",
  Add: "Tambah",
  "Edit provider": "Ubah provider",
  "Add provider": "Tambah provider",
  Preset: "Preset",
  Name: "Nama",
  "Adapter type": "Jenis adapter",
  "e.g. {example} (local: {local})": "mis. {example} (lokal: {local})",
  "API key": "API key",
  "A key is already stored (see Settings → Privacy for the storage location). Type a new one to replace it; empty to remove.":
    "Key sudah tersimpan (lihat Pengaturan → Privasi untuk lokasi penyimpanannya). Ketik key baru untuk menggantinya; kosongkan untuk menghapus.",
  "Stored outside the database: in the local credentials file or the OS keychain, per Settings → Privacy. Never in logs.":
    "Disimpan di luar database: di file kredensial lokal atau keychain OS, sesuai Pengaturan → Privasi. Tidak pernah masuk log.",
  "•••••• (unchanged)": "•••••• (tidak diubah)",
  Cancel: "Batal",
  "Save provider": "Simpan provider",
  tools: "tools",
  vision: "vision",
  custom: "kustom",
  "Delete model": "Hapus model",

  // JenderalCode Cloud AI card
  "Sign out of JenderalCode Cloud AI on this computer? Paired phones are unpaired and signed out of the JenderalCode mobile app.": "Keluar dari JenderalCode Cloud AI di komputer ini? Ponsel yang dipasangkan akan dilepas dan keluar dari aplikasi JenderalCode mobile.",
  "signed in": "masuk",
  "signed out": "belum masuk",
  "Loading…": "Memuat…",
  "requests left": "sisa request",
  "Plans & usage": "Paket & pemakaian",
  "Sign out": "Keluar",
  "Chat with JenderalCode's own model without an API key: sign in with your Google account and get free requests every 5 hours.":
    "Chat dengan model milik JenderalCode tanpa API key: masuk dengan akun Google Anda dan dapatkan request gratis setiap 5 jam.",
  "Sign in with Google": "Masuk dengan Google",
  "Finish signing in in your browser…": "Selesaikan proses masuk di browser Anda…",

  // Agent Studio
  "Ask before every file write, deletion, and command (recommended).":
    "Tanya sebelum setiap penulisan file, penghapusan, dan perintah (disarankan).",
  "File edits inside the workspace apply immediately; commands and deletions still ask.":
    "Perubahan file di dalam proyek langsung diterapkan; perintah dan penghapusan tetap ditanyakan.",
  "Always allow: no prompts at all (including git push, sensitive files and files outside the project). Catastrophic commands, system folders and secret files outside the project remain blocked.":
    "Selalu izinkan: tanpa konfirmasi sama sekali (termasuk git push, file sensitif, dan file di luar proyek). Perintah berbahaya, folder sistem, dan file rahasia di luar proyek tetap diblokir.",
  Build: "Build",
  Plan: "Plan",
  Review: "Review",
  Custom: "Kustom",
  "Implements changes: every tool the profile allows.": "Menerapkan perubahan: semua tool yang diizinkan profil.",
  "Read-only: write tools and commands are blocked whatever the list says.":
    "Hanya-baca: tool penulisan dan perintah diblokir apa pun isi daftarnya.",
  "Read-only inspection: write tools and commands are blocked.": "Pemeriksaan hanya-baca: tool penulisan dan perintah diblokir.",
  "Exactly the tools you pick below.": "Persis tool yang Anda pilih di bawah.",
  "Tools from connected MCP servers (Settings → MCP).": "Tool dari server MCP yang terhubung (Pengaturan → MCP).",
  Files: "File",
  Search: "Cari",
  Shell: "Shell",
  Git: "Git",
  Web: "Web",
  "Code intelligence": "Kecerdasan kode",
  Planning: "Perencanaan",
  Agents: "Agen",
  Other: "Lainnya",
  "Pick at least one tool, or allow all of them.": "Pilih setidaknya satu tool, atau izinkan semuanya.",
  "{name} copy": "{name} salinan",
  "{n} profile": "{n} profil",
  "{n} profiles": "{n} profil",
  "{n} tool": "{n} tool",
  "{n} tools": "{n} tool",
  "Search profiles…": "Cari profil…",
  "New profile": "Profil baru",
  "No agent profiles": "Belum ada profil agen",
  "Delete profile {name}?": "Hapus profil {name}?",
  "Edit {name}": "Ubah {name}",
  "Edit profile": "Ubah profil",
  "New agent profile": "Profil agen baru",
  "built-in": "bawaan",
  "No system prompt": "Tanpa system prompt",
  "session's model": "model sesi",
  "all tools": "semua tool",
  "Use this profile in the open chat": "Gunakan profil ini di chat yang terbuka",
  "Use in chat": "Pakai di chat",
  "Duplicate as a new profile": "Duplikat sebagai profil baru",
  "Delete profile": "Hapus profil",
  Mode: "Mode",
  "Build: implement features": "Build: menerapkan fitur",
  "Plan: read-only planning": "Plan: perencanaan hanya-baca",
  "Review: read-only inspection": "Review: pemeriksaan hanya-baca",
  "Permission policy": "Kebijakan izin",
  "Safe: ask for everything": "Aman: tanya untuk semuanya",
  "Balanced: auto-apply file edits": "Seimbang: terapkan perubahan file otomatis",
  "Full access: never ask": "Akses penuh: tidak pernah tanya",
  "Default model": "Model default",
  "Picking this profile in chat switches the chat to this model.":
    "Memilih profil ini di chat akan mengganti model chat ke model ini.",
  "Keep the chat's model": "Tetap pakai model chat",
  "{model} (provider disabled)": "{model} (provider nonaktif)",
  "System prompt": "System prompt",
  "Appended with project context (file tree, git status, project instructions). {n} characters.":
    "Ditambah konteks proyek (struktur file, status git, instruksi proyek). {n} karakter.",
  Tools: "Tool",
  all: "semua",
  "Allow all": "Izinkan semua",
  "Only tools that never change anything": "Hanya tool yang tidak pernah mengubah apa pun",
  "Read-only": "Hanya-baca",
  "{mode} mode blocks write tools and commands even if they are ticked here.":
    "Mode {mode} memblokir tool penulisan dan perintah meskipun dicentang di sini.",
  "Toggle the whole group": "Aktifkan/nonaktifkan seluruh grup",
  "read-only": "hanya-baca",
  "Save profile": "Simpan profil",

  // Sessions
  "Unknown project": "Proyek tidak dikenal",
  Sessions: "Sesi",
  "Search conversations…": "Cari percakapan…",
  "No matching sessions": "Tidak ada sesi yang cocok",
  "No sessions yet": "Belum ada sesi",
  "Start a conversation in a project.": "Mulai percakapan di sebuah proyek.",
  Untitled: "Tanpa judul",
  "{n} msg": "{n} pesan",
  "full access": "akses penuh",
  Rename: "Ganti nama",
  "New title": "Judul baru",
  Delete: "Hapus",
  'Delete session "{title}" and its history?': 'Hapus sesi "{title}" beserta riwayatnya?',

  // Git panel
  "Discard changes in {path}? This cannot be undone.": "Buang perubahan di {path}? Ini tidak bisa dibatalkan.",
  "Pushed {branch}.": "{branch} berhasil di-push.",
  "Pushed the branch.": "Branch berhasil di-push.",
  "Stage changes or select files to commit.": "Stage perubahan atau pilih file untuk di-commit.",
  "Working tree vs HEAD": "Working tree vs HEAD",
  "Not a git repository": "Bukan repositori git",
  detached: "detached",
  "View full diff": "Lihat diff lengkap",
  Refresh: "Muat ulang",
  "Working tree clean": "Working tree bersih",
  "Staged changes": "Perubahan yang di-stage",
  Changes: "Perubahan",
  Untracked: "Untracked",
  "Discard changes": "Buang perubahan",
  "Commit message… ({key}Enter to commit)": "Pesan commit… ({key}Enter untuk commit)",
  "Write the commit message with JenderalCode Cloud AI (from the staged changes, or all changes when nothing is staged)":
    "Tulis pesan commit dengan JenderalCode Cloud AI (dari perubahan yang di-stage, atau semua perubahan jika belum ada yang di-stage)",
  "Push the current branch": "Push branch saat ini",
  "Checkout branch {name}?": "Checkout branch {name}?",
  current: "aktif",
  "Recent commits": "Commit terbaru",
  "No commits": "Belum ada commit",

  // Diff view
  "No changes": "Tidak ada perubahan",
  Unified: "Gabung",
  Split: "Pisah",
  "(binary)": "(biner)",

  // Welcome
  Chat: "Chat",
  Code: "Kode",
  "Conversation first. Changes, files, browser, terminal and git sit in a side panel.":
    "Percakapan di depan. Perubahan, file, browser, terminal dan git ada di panel samping.",
  "Full IDE: explorer, editor and terminal, with the agent beside your code.":
    "IDE lengkap: explorer, editor dan terminal, dengan agen di samping kode Anda.",
  "Local-first · any model · human-approved": "Lokal · model apa saja · disetujui manusia",
  "Command|welcome": "Kendalikan",
  "your codebase": "kode Anda",
  "Point an agent at a folder on this machine. It reads, edits, runs and checks, and stops to ask before anything you haven't allowed.":
    "Arahkan agen ke sebuah folder di komputer ini. Agen membaca, mengubah, menjalankan dan memeriksa, lalu berhenti untuk bertanya sebelum melakukan apa pun yang belum Anda izinkan.",
  "Open project folder": "Buka folder proyek",
  "Working layout": "Tata letak kerja",
  "Recent projects": "Proyek terbaru",
  "Nothing here yet.": "Belum ada apa-apa.",
  "Open a folder to start. Your code stays on this machine; only what you send goes to the model provider.":
    "Buka folder untuk memulai. Kode Anda tetap di komputer ini; hanya yang Anda kirim yang sampai ke provider model.",
  "Remove from list": "Hapus dari daftar",
  "command palette": "palet perintah",
  zoom: "zoom",
  "sign in with Google in Provider Center to chat with {model} without an API key.":
    "masuk dengan Google di Provider Center untuk chat dengan {model} tanpa API key.",

  // Browser preview
  Back: "Kembali",
  Forward: "Maju",
  Stop: "Hentikan",
  Reload: "Muat ulang",
  "{example} or https://…": "{example} atau https://…",
  "Copy URL": "Salin URL",
  "Preview your app": "Pratinjau aplikasi Anda",
  "Enter a URL above, for example the dev server the agent just started.":
    "Masukkan URL di atas, misalnya dev server yang baru dijalankan agen.",
  // Agent Studio: built-in personas and guide
  "Default. Writes and changes code for you: explores, edits files, runs tests and fixes what breaks.":
    "Bawaan. Menulis dan mengubah kode untuk Anda: menelusuri proyek, mengedit file, menjalankan tes, dan memperbaiki yang rusak.",
  "Thinks before coding: reads the project and writes a step-by-step plan. Never changes files.":
    "Berpikir sebelum menulis kode: membaca proyek lalu menyusun rencana langkah demi langkah. Tidak pernah mengubah file.",
  "Checks code for bugs, security issues and missing tests, and lists what to fix. Never changes files.":
    "Memeriksa kode dari bug, masalah keamanan, dan tes yang kurang, lalu mendaftar apa yang perlu diperbaiki. Tidak pernah mengubah file.",
  "Hunts down a bug: reproduces it, finds the real cause, makes a small fix and proves it works.":
    "Memburu bug: mereproduksinya, menemukan penyebab sebenarnya, membuat perbaikan kecil, dan membuktikan perbaikannya berhasil.",
  "Looks things up in the project and on the web and answers with sources. Never changes files.":
    "Mencari informasi di proyek dan di web, lalu menjawab lengkap dengan sumbernya. Tidak pernah mengubah file.",
  "A patient tutor: explains code and concepts step by step, gives hints and exercises. Never changes files.":
    "Tutor yang sabar untuk pelajar: menjelaskan kode dan konsep langkah demi langkah, memberi petunjuk dan latihan. Tidak pernah mengubah file.",
  "Writes and updates documentation: README, guides, comments and changelogs, based on the real code.":
    "Menulis dan memperbarui dokumentasi: README, panduan, komentar, dan changelog, sesuai kode yang sebenarnya.",
  "How Agent Studio works": "Cara kerja Agent Studio",
  "What a profile is": "Apa itu profil",
  "A profile is a persona for the built-in chat: its instructions, its mode, the tools it may use, its permission policy and, if you want, its own model.":
    "Profil adalah persona untuk chat bawaan: berisi instruksinya, mode, tool yang boleh dipakai, kebijakan izin, dan bila perlu modelnya sendiri.",
  "Pick one with the agent button next to the model in the chat (new chats start with Build), or click Use in chat here. You can switch at any time; the next message uses the new profile.":
    "Pilih lewat tombol agen di sebelah model pada chat (chat baru memakai Build), atau klik Use in chat di sini. Profil bisa diganti kapan saja; pesan berikutnya memakai profil yang baru.",
  "Modes": "Mode",
  "can edit files and run commands.": "boleh mengubah file dan menjalankan perintah.",
  "read-only; file changes and commands are blocked.": "hanya membaca; perubahan file dan perintah diblokir.",
  "read-only; file changes are blocked, commands such as tests may run.":
    "hanya membaca; perubahan file diblokir, perintah seperti tes boleh dijalankan.",
  "exactly the tools you pick.": "persis tool yang Anda pilih.",
  "asks before every file change, deletion and command.": "bertanya sebelum setiap perubahan file, penghapusan, dan perintah.",
  "edits inside the project apply at once; commands and deletions still ask.":
    "edit di dalam proyek langsung diterapkan; perintah dan penghapusan tetap bertanya.",
  "never asks; dangerous commands stay blocked.": "tidak pernah bertanya; perintah berbahaya tetap diblokir.",
  "Built-in profiles can be edited; Duplicate makes your own copy to adapt. Profiles apply to the built-in chat only, not to Claude Code, Codex or other agent tabs.":
    "Profil bawaan bisa diubah; tombol duplikat membuat salinan Anda sendiri untuk disesuaikan. Profil hanya berlaku untuk chat bawaan, bukan untuk Claude Code, Codex, atau tab agen lain.",
  // Provider Center: JenderalCode Cloud AI card
  "JenderalCode's own AI service, built into the app. Your Google account is all you need: requests go through JenderalCode's server, and every account gets a free allowance that refills every 5 hours.":
    "Layanan AI milik JenderalCode yang sudah terpasang di aplikasi. Cukup akun Google Anda: request diproses lewat server JenderalCode, dan setiap akun mendapat jatah gratis yang terisi kembali setiap 5 jam.",
  "Your account": "Akun Anda",
  "of {n} requests left": "dari {n} request tersisa",
  "Every {h} hours": "Setiap {h} jam",
  "refills at {time}": "terisi kembali pukul {time}",
  "no paid plan": "tanpa paket berbayar",
  "Model": "Model",
  "picked automatically when it is the only model": "dipilih otomatis bila ini satu-satunya model",
  "Fast": "Cepat",
  "A flash model: quick replies that keep up with day-to-day coding.": "Model flash: balasan cepat yang mengimbangi kerja coding sehari-hari.",
  "Made for agent work": "Dibuat untuk kerja agen",
  "Works with JenderalCode's tools: reads and edits files, searches the project and runs commands and tests.":
    "Bekerja dengan tool JenderalCode: membaca dan mengedit file, mencari di proyek, serta menjalankan perintah dan tes.",
  "Strong at code": "Andal untuk kode",
  "Writes, explains, reviews and debugs code in the common programming languages.":
    "Menulis, menjelaskan, meninjau, dan men-debug kode dalam bahasa pemrograman yang umum dipakai.",
  "Indonesian and English": "Bahasa Indonesia dan Inggris",
  "Understands and answers in Bahasa Indonesia as well as English.": "Memahami dan menjawab dalam Bahasa Indonesia maupun Inggris.",
  "No API key": "Tanpa API key",
  "Sign in with Google and start chatting: no key, card or provider setup.":
    "Masuk dengan Google lalu langsung chat: tanpa key, kartu kredit, atau pengaturan provider.",
  "Across the app": "Di seluruh aplikasi",
  "Chat with every agent persona, AI commit messages in Git, Enhance prompt, and from your phone via Remote control.":
    "Chat dengan semua persona agen, pesan commit AI di Git, Enhance prompt, dan dari ponsel lewat Remote control.",
  "Free every 5 hours": "Gratis setiap 5 jam",
  "100 requests per 5-hour window (200 for Unsoed accounts). The window starts with your first request; when it ends, the count is full again.":
    "100 request per jendela 5 jam (200 untuk akun Unsoed). Jendela dimulai saat request pertama; saat berakhir, jatah penuh kembali.",
  "Need more?": "Butuh lebih banyak?",
  "The monthly plan (Rp25.000, 30 days) adds 400 requests per 5 hours on top of the free ones. Buy it with QRIS in Plans & usage.":
    "Paket bulanan (Rp25.000, 30 hari) menambah 400 request per 5 jam di atas jatah gratis. Beli dengan QRIS di Plans & usage.",
  "Keep an eye on it": "Pantau pemakaiannya",
  "The CLOUD badge at the top shows the requests left. Failed requests are not counted. Agent tabs such as Claude Code or Codex do not use this allowance.":
    "Lencana CLOUD di bagian atas menampilkan sisa request. Request yang gagal tidak dihitung. Tab agen seperti Claude Code atau Codex tidak memakai jatah ini.",
  // Welcome: about, Cloud sign-in, other agents, language
  "An AI helper for your projects": "Asisten AI untuk proyek Anda",
  "Open a project folder and ask in everyday language: explain this code, fix this error, add this feature. The AI reads your files and does the work.":
    "Buka folder proyek lalu minta dengan bahasa sehari-hari: jelaskan kode ini, perbaiki error ini, tambahkan fitur ini. AI membaca file Anda dan mengerjakannya.",
  "You stay in control": "Anda tetap memegang kendali",
  "Before the AI changes a file or runs a command, it asks you first. Every change can be reviewed and undone.":
    "Sebelum AI mengubah file atau menjalankan perintah, AI meminta izin Anda dulu. Setiap perubahan bisa diperiksa dan dibatalkan.",
  "Your code stays on this computer": "Kode Anda tetap di komputer ini",
  "Projects are not uploaded. Only the parts the AI needs for your request are sent to the AI model.":
    "Proyek tidak diunggah. Hanya bagian yang dibutuhkan untuk permintaan Anda yang dikirim ke model AI.",
  "What is JenderalCode?": "Apa itu JenderalCode?",
  "JenderalCode Cloud AI: signed in as {email} · {n} requests left": "JenderalCode Cloud AI: masuk sebagai {email} · sisa {n} request",
  "Not signed in to JenderalCode Cloud AI": "Belum masuk ke JenderalCode Cloud AI",
  "The built-in AI chat needs JenderalCode Cloud AI. Sign in with your Google account to get free requests every 5 hours, no API key needed.":
    "Chat AI bawaan memerlukan JenderalCode Cloud AI. Masuk dengan akun Google untuk mendapat request gratis setiap 5 jam, tanpa API key.",
  "Sign in to JenderalCode Cloud AI": "Masuk ke JenderalCode Cloud AI",
  "Works with other AI agents too": "Juga bisa dipakai dengan AI agent lain",
  "Already use a command-line (CLI) AI agent? Open it in a tab next to the chat with the + button above the chat. These do not need a JenderalCode Cloud AI sign-in; they use their own accounts.":
    "Sudah memakai AI agent berbasis command line (CLI)? Buka di tab di samping chat lewat tombol + di atas chat. Agent ini tidak perlu masuk ke JenderalCode Cloud AI; mereka memakai akunnya sendiri.",
  "and more": "dan lainnya",
  "Not installed yet? The + menu shows an install button with the official installer.":
    "Belum terpasang? Menu + menampilkan tombol install dengan installer resminya.",
};
export default strings;
