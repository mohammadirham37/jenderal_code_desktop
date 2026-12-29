/** Chat panel, composer, approval and question cards. */
const strings: Record<string, string> = {
  // Status
  "Thinking…": "Berpikir…",
  "Writing…": "Menulis…",
  "Running tools…": "Menjalankan tool…",
  "Waiting for you…": "Menunggu Anda…",
  // Permission modes
  Safe: "Aman",
  "Ask before every file write, deletion, and command.": "Tanya sebelum setiap penulisan file, penghapusan, dan perintah.",
  Balanced: "Seimbang",
  "File edits apply immediately; commands and deletions still ask.":
    "Edit file langsung diterapkan; perintah dan penghapusan tetap ditanyakan.",
  "Full access": "Akses penuh",
  "Always allow — no prompts at all. Edits, deletions, commands, git push/pull, sensitive files like .env and files outside the project run automatically. Only catastrophic commands (rm -rf /, mkfs, …), system folders and secret files outside the project stay blocked.":
    "Selalu izinkan, tanpa konfirmasi sama sekali. Edit, penghapusan, perintah, git push/pull, file sensitif seperti .env, dan file di luar proyek berjalan otomatis. Hanya perintah berbahaya (rm -rf /, mkfs, …), folder sistem, dan file rahasia di luar proyek yang tetap diblokir.",
  active: "aktif",
  // Suggestions
  "Explain the architecture of this project": "Jelaskan arsitektur proyek ini",
  "Find and fix failing tests": "Temukan dan perbaiki test yang gagal",
  "Review the uncommitted changes for bugs": "Periksa perubahan yang belum di-commit untuk mencari bug",
  "Add error handling to the most fragile module": "Tambahkan penanganan error pada modul yang paling rapuh",
  // Notices
  "Could not enhance the prompt: {error}": "Gagal menyempurnakan prompt: {error}",
  "Messages with files or images can't steer; queued for after this turn.":
    "Pesan dengan file atau gambar tidak bisa mengarahkan; diantrekan setelah giliran ini.",
  "{model} does not accept images. Pick a model with vision to send them.":
    "{model} tidak menerima gambar. Pilih model dengan kemampuan vision untuk mengirimnya.",
  "This model does not accept images. Pick a model with vision to send them.":
    "Model ini tidak menerima gambar. Pilih model dengan kemampuan vision untuk mengirimnya.",
  "At most {n} images per message.": "Maksimal {n} gambar per pesan.",
  "Could not read the image: {error}": "Gagal membaca gambar: {error}",
  "Could not attach the files: {error}": "Gagal melampirkan file: {error}",
  "Attach files": "Lampirkan file",
  "No checkpoints for this session yet.": "Belum ada checkpoint untuk sesi ini.",
  "Restore {n} file to its state before this session's agent edits? Current changes to that file will be overwritten.":
    "Kembalikan {n} file ke kondisi sebelum diedit agen di sesi ini? Perubahan saat ini pada file tersebut akan ditimpa.",
  "Restore {n} files to their state before this session's agent edits? Current changes to those files will be overwritten.":
    "Kembalikan {n} file ke kondisi sebelum diedit agen di sesi ini? Perubahan saat ini pada file tersebut akan ditimpa.",
  "Restored {n} file.": "{n} file dipulihkan.",
  "Restored {n} files.": "{n} file dipulihkan.",
  // Header
  "New conversation": "Percakapan baru",
  "Session history": "Riwayat sesi",
  "Restore files to pre-agent state (checkpoints)": "Pulihkan file ke kondisi sebelum agen (checkpoint)",
  "Sign in again": "Masuk lagi",
  "Buy a plan": "Beli paket",
  Dismiss: "Tutup",
  // Composer
  "Prompt enhanced. Review it, then send.": "Prompt disempurnakan. Periksa, lalu kirim.",
  Undo: "Urungkan",
  "Drop to attach · project files as @, images as images, other files as paths":
    "Lepas untuk melampirkan · file proyek sebagai @, gambar sebagai gambar, file lain sebagai path",
  "Pasted image {n}": "Gambar tempel {n}",
  "Remove image": "Hapus gambar",
  Remove: "Hapus",
  "Describe what you want to build, fix, or understand…": "Jelaskan apa yang ingin Anda bangun, perbaiki, atau pahami…",
  "Ask the agent…": "Tanya agen…",
  "Open a project first": "Buka proyek terlebih dahulu",
  "Attach project files": "Lampirkan file proyek",
  "Enhance prompt: rewrite the draft with this session's model ({shortcut})":
    "Sempurnakan prompt: tulis ulang draf dengan model sesi ini ({shortcut})",
  "Enhance prompt": "Sempurnakan prompt",
  "Steer the running turn ({shortcut})": "Arahkan giliran yang sedang berjalan ({shortcut})",
  "Queue for after this turn (Enter)": "Antrekan setelah giliran ini (Enter)",
  Stop: "Hentikan",
  "Send (Enter · {shortcut} for a new line)": "Kirim (Enter · {shortcut} untuk baris baru)",
  "Enter to queue · {shortcut} to steer the running turn · Shift+Enter for newline":
    "Enter untuk mengantre · {shortcut} untuk mengarahkan giliran berjalan · Shift+Enter untuk baris baru",
  "Enter to send · Shift+Enter for newline · @ to attach a file · drop files here":
    "Enter untuk kirim · Shift+Enter untuk baris baru · @ untuk melampirkan file · lepas file di sini",
  "Enter to send · Shift+Enter for newline · @ to attach a file · drop files here · paste images":
    "Enter untuk kirim · Shift+Enter untuk baris baru · @ untuk melampirkan file · lepas file di sini · tempel gambar",
  // Cloud sign-in gate
  "Sign in with Google to chat with the built-in agent. Agent CLIs such as Claude Code or Codex keep working in their own tabs (the + button above).":
    "Masuk dengan Google untuk mengobrol dengan agen bawaan. Agent CLI seperti Claude Code atau Codex tetap berjalan di tab masing-masing (tombol + di atas).",
  "Waiting for the browser…": "Menunggu browser…",
  "Sign in with Google": "Masuk dengan Google",
  Cancel: "Batal",
  // Pending messages
  "Joins the running turn after its current step": "Bergabung ke giliran berjalan setelah langkah saat ini",
  Steer: "Arahkan",
  Next: "Berikutnya",
  "{n} image": "{n} gambar",
  "{n} images": "{n} gambar",
  "Steer the running turn with this message now": "Arahkan giliran berjalan dengan pesan ini sekarang",
  "Remove from queue": "Hapus dari antrean",
  "Queue paused: the last turn was stopped or failed.": "Antrean dijeda: giliran terakhir dihentikan atau gagal.",
  "Send next": "Kirim berikutnya",
  // Composer controls
  "Select model": "Pilih model",
  "Agent profile": "Profil agen",
  "Model: {model}": "Model: {model}",
  "Use {model} without an API key": "Gunakan {model} tanpa API key",
  "Or add your own API key in Provider Center.": "Atau tambahkan API key Anda sendiri di Provider Center.",
  'No models. Click "Test & refresh" in Provider Center.': 'Tidak ada model. Klik "Test & refresh" di Provider Center.',
  // Timeline
  "Jump to latest": "Ke pesan terbaru",
  "Follow latest": "Ikuti terbaru",
  Briefing: "Briefing",
  "What's the objective?": "Apa tujuannya?",
  "The agent reads, searches and edits files in this project and runs commands. Anything risky goes through your permission policy first.":
    "Agen membaca, mencari, dan mengedit file di proyek ini serta menjalankan perintah. Apa pun yang berisiko melewati kebijakan izin Anda terlebih dahulu.",
  "Used {n} tool": "Memakai {n} tool",
  "Used {n} tools": "Memakai {n} tool",
  "{n} failed/denied": "{n} gagal/ditolak",
  "Hide {n} tool call": "Sembunyikan {n} panggilan tool",
  "Hide {n} tool calls": "Sembunyikan {n} panggilan tool",
  "Agent paused": "Agen dijeda",
  Continue: "Lanjutkan",
  Thinking: "Berpikir",
  Agent: "Agen",
  You: "Anda",
  "Attached: {file}": "Terlampir: {file}",
  "{n} tool call": "{n} panggilan tool",
  "{n} tool calls": "{n} panggilan tool",
  "(tool calls only)": "(hanya panggilan tool)",
  "Show full size": "Tampilkan ukuran penuh",
  "Image {n}": "Gambar {n}",
  Skills: "Skill",
  "Attach file": "Lampirkan file",
  "Earlier conversation summarized": "Percakapan sebelumnya diringkas",
  "the agent continues from this summary": "agen melanjutkan dari ringkasan ini",
  Copy: "Salin",
  "{url}: click to copy link": "{url}: klik untuk menyalin tautan",
  image: "gambar",
  blocked: "diblokir",
  "Open {file}": "Buka {file}",
  // Approval card
  "Approval required": "Perlu persetujuan",
  "View diff": "Lihat diff",
  Preview: "Pratinjau",
  "Allow once": "Izinkan sekali",
  "Allow MCP tools for this session": "Izinkan tool MCP untuk sesi ini",
  "Allow for this session": "Izinkan untuk sesi ini",
  "Approve this and everything else for the rest of the session — no more prompts. Catastrophic commands, system folders and secret files outside the project stay blocked.":
    "Setujui ini dan semua lainnya selama sisa sesi, tanpa konfirmasi lagi. Perintah berbahaya, folder sistem, dan file rahasia di luar proyek tetap diblokir.",
  Deny: "Tolak",
  Approved: "Disetujui",
  Denied: "Ditolak",
  // Question card
  "The agent asks": "Agen bertanya",
  Question: "Pertanyaan",
  Dismissed: "Diabaikan",
  Answered: "Dijawab",
  Cancelled: "Dibatalkan",
  "Invalid question": "Pertanyaan tidak valid",
  "Other…": "Lainnya…",
  "Your answer…": "Jawaban Anda…",
  Submit: "Kirim",
  "Square boxes allow several answers": "Kotak persegi memungkinkan beberapa jawaban",
  "Move up": "Pindah ke atas",
  "Move down": "Pindah ke bawah",
};
export default strings;
