import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, KeyboardEvent, ReactNode } from "react";
import type { User } from "firebase/auth";
import {
  collection,
  doc,
  getDocs,
  getFirestore,
  query,
  serverTimestamp,
  updateDoc,
  where,
  type DocumentData,
  type Firestore,
} from "firebase/firestore";
import {
  firebaseConfigured,
  getFirebaseAuth,
  idToken,
  login,
  loginWithGoogle,
  logout,
  register,
  watchUser,
} from "./firebase";
import { isAdmin as isAdminEmail, recordAttempt, recordDomain, recordLogin } from "./analytics";
import { deviceHash, LOCK } from "./device";

/* =====================================================================
   KONSTANTA
   ===================================================================== */

const ROOT_DOMAIN = "idincoeg.my.id";
const SITE_URL = "domaingratis.idincoeg.my.id";
const CLAIM_EMAIL = "klaim@idincoeg.my.id";
const OWNER_NAME = "Idin Iskandar, S.Kom";
const GMAIL_ONLY_MESSAGE = "Pendaftaran hanya untuk email Gmail";
const LEGAL_VERSION = "Versi 1.0";

const RESERVED_NAMES: readonly string[] = [
  "www",
  "mail",
  "admin",
  "login",
  "signin",
  "verify",
  "wallet",
  "password",
  "recovery",
  "support",
  "security",
  "account",
  "auth",
  "bank",
  "api",
  "klaim",
  "gratis",
  "domaingratis",
  "muse",
  "seru",
];

const NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$/;
const GMAIL_PATTERN = /^[a-z0-9._%+-]+@gmail\.com$/i;

const LIVE_EXAMPLES: readonly string[] = [
  "seru.idincoeg.my.id",
  "muse.idincoeg.my.id",
  "domaingratis.idincoeg.my.id",
];

interface HostingOption {
  value: string;
  label: string;
  targetLabel: string;
  placeholder: string;
  required: boolean;
}

const HOSTING_OPTIONS: readonly HostingOption[] = [
  {
    value: "vercel",
    label: "Vercel",
    targetLabel: "Alamat proyek Vercel",
    placeholder: "contoh: tokoku.vercel.app",
    required: true,
  },
  {
    value: "netlify",
    label: "Netlify",
    targetLabel: "Alamat situs Netlify",
    placeholder: "contoh: tokoku.netlify.app",
    required: true,
  },
  {
    value: "github-pages",
    label: "GitHub Pages",
    targetLabel: "Alamat GitHub Pages",
    placeholder: "contoh: username.github.io/tokoku",
    required: true,
  },
  {
    value: "redirect",
    label: "Redirect (arahkan ke link lain)",
    targetLabel: "Link tujuan redirect",
    placeholder: "contoh: https://linktr.ee/tokoku",
    required: true,
  },
  {
    value: "server-ip",
    label: "Server / alamat IP",
    targetLabel: "Alamat IP server",
    placeholder: "contoh: 203.0.113.10",
    required: true,
  },
  {
    value: "belum-tahu",
    label: "Belum tahu",
    targetLabel: "Alamat target (boleh dikosongkan)",
    placeholder: "kosongkan saja kalau belum punya, nanti admin bantu arahkan",
    required: false,
  },
];

const STEPS: readonly { title: string; text: string }[] = [
  {
    title: "Cek nama",
    text: "Ketik nama yang kamu mau. Kami cek langsung lewat DNS apakah subdomain itu masih kosong.",
  },
  {
    title: "Masuk dengan Gmail & isi form",
    text: "Masuk dengan akun Gmail agar kepemilikan terverifikasi, lalu ceritakan web kamu ada di mana dan untuk apa.",
  },
  {
    title: "Generate & langsung aktif",
    text: "Tekan Generate domain, subdomain kamu langsung dibuat dan kamu menerima alamat beserta konfigurasi untuk menyambungkannya ke web kamu. Tidak perlu lapor atau kirim email ke admin.",
  },
];

const ALLOWED: readonly string[] = [
  "Web usaha, toko online, katalog UMKM, dan menu warung",
  "Portofolio, CV online, dan blog pribadi",
  "Web sekolah, komunitas, organisasi, dan kegiatan sosial",
  "Proyek belajar, demo aplikasi, dan eksperimen coding",
  "Halaman redirect ke profil atau link bio kamu yang asli",
];

const FORBIDDEN: readonly string[] = [
  "Phishing atau menyamar sebagai bank, dompet digital, atau layanan lain",
  "Judi online dalam bentuk apa pun",
  "Pinjol ilegal dan penipuan berkedok investasi",
  "Spam, malware, dan konten sampah massal",
  "Nama sensitif: bank, login, verify, admin, dan sejenisnya",
  "Menjual lagi atau menyewakan subdomain ke orang lain",
  "Konten yang melanggar hukum Indonesia",
];

const FAQS: readonly { q: string; a: string }[] = [
  {
    q: "Beneran gratis?",
    a: `Beneran. Tidak ada biaya pendaftaran, biaya perpanjangan, atau kartu kredit. Tapi perlu jelas: yang gratis adalah subdomain di bawah ${ROOT_DOMAIN}, misalnya namaanda.${ROOT_DOMAIN}. Kamu tidak memiliki domain .my.id sendiri.`,
  },
  {
    q: "Berapa lama aktif?",
    a: "Masa aktif 1 tahun sejak diaktifkan, dan bisa diperpanjang gratis selama web kamu masih dipakai dan mematuhi aturan. Subdomain bisa dicabut kapan saja kalau terbukti melanggar aturan.",
  },
  {
    q: "Domain gratis untuk Vercel bisa?",
    a: "Bisa. Web di Vercel, Netlify, dan GitHub Pages didukung. Kamu tinggal isi alamat target dari dashboard hosting kamu di form, lalu subdomain dibuat dan diarahkan otomatis. Setelah aktif, tambahkan subdomain itu di dashboard hosting kamu.",
  },
  {
    q: "Kenapa wajib login Gmail dan ada batasnya?",
    a: "Supaya tidak disalahgunakan untuk penipuan. Maksimal 2 subdomain per akun Gmail dan per perangkat, dan 1 perangkat terikat 1 akun pertama — ganti email di perangkat yang sama ditolak. Nama sensitif dan target mencurigakan juga ditolak sistem.",
  },
  {
    q: "Siapa yang menjalankan layanan ini?",
    a: `Layanan ini dijalankan oleh ${OWNER_NAME} sebagai Developer dan pemilik domain induk ${ROOT_DOMAIN}, dibantu Muse. Pertanyaan bisa dikirim ke ${CLAIM_EMAIL}.`,
  },
];

/* ---------- Teks hukum ---------- */

interface LegalSection {
  title: string;
  paragraphs?: readonly string[];
  items?: readonly string[];
}

const TERMS_SECTIONS: readonly LegalSection[] = [
  {
    title: "1. Definisi dan ruang lingkup layanan",
    paragraphs: [
      `Layanan "Domain Gratis" adalah layanan subdomain gratis di bawah domain induk ${ROOT_DOMAIN}, misalnya namaanda.${ROOT_DOMAIN}. Layanan ini hanya menyediakan subdomain, bukan pendaftaran atau kepemilikan domain .my.id atas nama pengguna.`,
      `Domain induk ${ROOT_DOMAIN} dimiliki dan dikelola oleh ${OWNER_NAME}, dibantu Muse. Pengguna hanya mendapat hak pakai atas subdomain selama masa aktif dan selama mematuhi ketentuan ini.`,
      "Layanan ini hanya mengarahkan DNS subdomain ke alamat tujuan yang diberikan pengguna. Layanan ini tidak menyediakan hosting, penyimpanan web, maupun email.",
    ],
  },
  {
    title: "2. Masa aktif dan perpanjangan",
    items: [
      "Setiap subdomain berlaku 1 (satu) tahun sejak tanggal diaktifkan oleh admin.",
      "Subdomain dapat diperpanjang gratis selama web masih digunakan dan tidak melanggar ketentuan.",
      "Permintaan perpanjangan diajukan melalui email ke " + CLAIM_EMAIL + " sebelum masa aktif berakhir.",
      "Subdomain yang tidak diperpanjang dapat dilepas dan dipakai pengguna lain.",
    ],
  },
  {
    title: "3. Kuota akun dan perangkat",
    paragraphs: [
      "Maksimal 2 (dua) subdomain per akun Gmail dan per perangkat. Satu perangkat terikat pada satu akun Gmail pertama yang menggunakannya; mendaftar atau masuk dengan email lain di perangkat yang sama untuk menambah kuota akan ditolak. Pembuatan akun ganda atau penggunaan identitas orang lain untuk melewati batas ini dapat ditolak atau dicabut.",
    ],
  },
  {
    title: "4. Akun dan kewajiban pengguna",
    items: [
      "Mendaftar dan masuk menggunakan alamat Gmail milik sendiri agar kepemilikan subdomain dapat diverifikasi.",
      "Memberikan data generate yang benar, lengkap, dan dapat dihubungi.",
      "Menjaga keamanan akun dan kata sandi, serta bertanggung jawab atas aktivitas di akunnya.",
      "Memastikan alamat tujuan (target) benar-benar milik atau dikelola oleh pengguna.",
      "Segera menghubungi admin bila alamat tujuan berubah, atau bila web tidak lagi digunakan.",
    ],
  },
  {
    title: "5. Larangan penggunaan",
    paragraphs: ["Subdomain tidak boleh dipakai untuk hal-hal berikut:"],
    items: [
      "Phishing, penyamaran, atau peniruan merek, bank, dompet digital, dan layanan lain.",
      "Judi online dalam bentuk apa pun.",
      "Pinjaman online ilegal dan penipuan berkedok investasi.",
      "Spam, penyebaran malware, dan konten sampah massal.",
      "Nama sensitif atau menyesatkan, termasuk kata seperti bank, login, verify, wallet, password, admin, dan sejenisnya.",
      "Menjual kembali, menyewakan, atau memindahtangankan subdomain kepada pihak lain.",
      "Konten atau kegiatan yang melanggar hukum yang berlaku di Indonesia.",
    ],
  },
  {
    title: "6. Hak admin untuk menolak dan mencabut",
    paragraphs: [
      "Subdomain dibuat otomatis setelah lolos pemeriksaan sistem (nama, target, kuota akun dan perangkat). Admin berhak menangguhkan atau mencabut subdomain kapan saja, dengan atau tanpa pemberitahuan terlebih dahulu, bila ditemukan atau diduga ada pelanggaran, penyalahgunaan, atau risiko keamanan bagi pengunjung.",
      "Subdomain yang dicabut tidak dapat dipulihkan dan tidak ada ganti rugi, karena layanan ini diberikan secara gratis.",
    ],
  },
  {
    title: "7. Ketersediaan layanan",
    paragraphs: [
      "Layanan diberikan apa adanya (as is). Kami berusaha menjaga DNS tetap berjalan, namun tidak menjamin ketersediaan 100%, bebas gangguan, atau bebas kesalahan. Gangguan dapat terjadi karena pemeliharaan, masalah penyedia DNS atau hosting, maupun faktor di luar kendali kami.",
      "Hasil pengecekan nama bersifat informatif dan didasarkan pada catatan DNS publik. Ketersediaan nama baru pasti setelah generate berhasil.",
    ],
  },
  {
    title: "8. Tanggung jawab atas konten",
    paragraphs: [
      "Seluruh konten, data, dan aktivitas pada web yang memakai subdomain sepenuhnya menjadi tanggung jawab pengguna. Pengelola layanan hanya menyediakan alamat dan tidak menyimpan, mengawasi, atau menjamin isi web pengguna. Pengguna membebaskan pengelola dari tuntutan pihak ketiga yang timbul akibat konten atau penggunaan subdomainnya.",
    ],
  },
  {
    title: "9. Perubahan ketentuan",
    paragraphs: [
      "Syarat dan Ketentuan ini dapat diperbarui sewaktu-waktu. Versi terbaru selalu ditampilkan di halaman ini. Dengan terus menggunakan layanan setelah perubahan, pengguna dianggap menyetujui ketentuan yang diperbarui.",
    ],
  },
  {
    title: "10. Kontak",
    paragraphs: [`Pertanyaan tentang ketentuan ini dapat dikirim ke ${CLAIM_EMAIL}.`],
  },
];

const PRIVACY_SECTIONS: readonly LegalSection[] = [
  {
    title: "1. Data yang kami kumpulkan",
    paragraphs: ["Kami hanya mengumpulkan data yang dibutuhkan untuk menjalankan layanan ini:"],
    items: [
      "Data akun: alamat email Gmail, metode masuk (Google atau email dan kata sandi), waktu pendaftaran, dan waktu masuk terakhir.",
      "Data generate: nama subdomain, jenis hosting, alamat target, keperluan web, nama, dan kontak yang kamu isi.",
      "Catatan percobaan: waktu, nama subdomain, target, dan hasil saat kamu menekan tombol Generate domain, serta sidik perangkat (hash) untuk menegakkan kuota per perangkat.",
      "Data teknis seperlunya, misalnya status DNS dari pengecekan nama.",
    ],
  },
  {
    title: "2. Tujuan penggunaan data",
    items: [
      "Memverifikasi kepemilikan subdomain melalui akun Gmail.",
      "Memproses generate, mengaktifkan, memperpanjang, atau mencabut subdomain.",
      "Menegakkan kuota maksimal 2 subdomain per akun Gmail dan per perangkat, termasuk ikatan satu perangkat pada satu akun pertama, serta mencegah penyalahgunaan atau penipuan.",
      "Menghitung statistik agregat, seperti jumlah akun yang mencoba layanan ini, untuk mengevaluasi layanan.",
      "Menghubungi kamu terkait subdomain kamu bila diperlukan.",
    ],
  },
  {
    title: "3. Data tidak dijual",
    paragraphs: [
      "Kami tidak menjual, menyewakan, atau memperdagangkan data pribadi kamu kepada pihak mana pun. Data hanya dibuka bila diwajibkan oleh hukum atau diperlukan untuk menangani penyalahgunaan layanan.",
    ],
  },
  {
    title: "4. Penyimpanan dan penyedia layanan",
    paragraphs: [
      "Data akun dan subdomain disimpan pada Firebase Authentication dan Cloud Firestore dari Google. Pengelolaan DNS dilakukan pada penyedia DNS dan hosting domain induk.",
      `Perlu diketahui: catatan DNS subdomain bersifat publik. Alamat ${"namaanda"}.${ROOT_DOMAIN} dan alamat targetnya dapat dilihat siapa pun yang melakukan pencarian DNS.`,
      `Saat kamu mengecek nama, nama subdomain dikirim ke layanan Google Public DNS (dns.google).`,
    ],
  },
  {
    title: "5. Cookie, penyimpanan lokal, dan analitik",
    paragraphs: [
      "Web ini memakai penyimpanan lokal peramban (local storage dan session storage) untuk menjaga status masuk dan menyimpan draf form sementara agar tidak hilang. Kami tidak memasang cookie iklan atau pelacak pihak ketiga.",
      "Bila di kemudian hari analitik ditambahkan, penggunaannya terbatas pada statistik kunjungan agregat dan kebijakan ini akan diperbarui.",
    ],
  },
  {
    title: "6. Hak kamu atas data",
    items: [
      "Meminta salinan data yang kami simpan tentang kamu.",
      "Meminta perbaikan data yang keliru.",
      `Meminta penghapusan data dan akun dengan mengirim email ke ${CLAIM_EMAIL} dari alamat Gmail yang terdaftar.`,
      "Menarik persetujuan kapan saja. Perlu diketahui, penghapusan data subdomain berarti subdomain terkait dapat dilepas.",
    ],
  },
  {
    title: "7. Retensi dan keamanan",
    paragraphs: [
      "Data disimpan selama akun atau subdomain masih aktif dan selama dibutuhkan untuk keperluan keamanan dan penegakan aturan. Kami berupaya menjaga data dengan langkah keamanan yang wajar, namun tidak ada sistem yang sepenuhnya bebas risiko.",
    ],
  },
  {
    title: "8. Perubahan kebijakan",
    paragraphs: [
      "Kebijakan Privasi ini dapat diperbarui. Versi terbaru selalu tersedia di halaman ini dan tanggal berlaku mengikuti nomor versi di atas.",
    ],
  },
  {
    title: "9. Kontak",
    paragraphs: [`Pertanyaan atau permintaan terkait data pribadi dikirim ke ${CLAIM_EMAIL}.`],
  },
];

/* =====================================================================
   TIPE
   ===================================================================== */

interface DohAnswer {
  name: string;
  type: number;
  TTL?: number;
  data: string;
}

interface DohResponse {
  Status: number;
  Answer?: DohAnswer[];
}

type CheckState =
  | { kind: "idle" }
  | { kind: "invalid"; message: string }
  | { kind: "reserved"; name: string }
  | { kind: "loading"; name: string }
  | { kind: "available"; name: string }
  | { kind: "taken"; name: string }
  | { kind: "error"; message: string };

interface ClaimForm {
  name: string;
  hosting: string;
  target: string;
  purpose: string;
  contact: string;
  fullName: string;
  agree: boolean;
}

type FormErrors = Partial<Record<keyof ClaimForm, string>>;

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

type AuthProvider = "google" | "password";
type DomainStatus = "menunggu" | "aktif" | "dicabut" | "ditolak";

interface AppUser {
  uid: string;
  email: string;
  provider: AuthProvider;
  isAdmin: boolean;
}

/** Dokumen koleksi `domains` */
interface DomainRecord {
  id: string;
  subdomain: string;
  ownerUid: string;
  ownerEmail: string;
  hosting: string;
  target: string;
  purpose: string;
  fullName: string;
  contact: string;
  createdAt: string;
  activatedAt?: string;
  status: DomainStatus;
  /** Hanya pada hasil generate baru: token pemilik dari backend, tampil sekali. */
  ownerToken?: string;
  /** Peringatan dari backend, mis. TXT Vercel belum terpasang. */
  warning?: string;
}

interface AdminUserRow {
  uid: string;
  email: string;
  createdAt: string;
  lastLoginAt: string;
  domainCount: number;
}

interface AdminOverview {
  totalUsers: number;
  totalAttempts: number;
  domainsActive: number;
  activeToday: number;
  recentUsers: AdminUserRow[];
  recentDomains: DomainRecord[];
}

type Page = "home" | "register" | "login" | "syarat" | "privasi" | "dashboard" | "admin";

interface Route {
  page: Page;
  section: string;
}

interface Draft {
  checkInput: string;
  form: ClaimForm;
}

/* =====================================================================
   FUNGSI BANTU
   ===================================================================== */

const DEFAULT_FORM: ClaimForm = {
  name: "",
  hosting: "vercel",
  target: "",
  purpose: "",
  contact: "",
  fullName: "",
  agree: false,
};

const STATUS_LABEL: Record<DomainStatus, string> = {
  menunggu: "Menunggu verifikasi",
  aktif: "Aktif",
  dicabut: "Dicabut",
  ditolak: "Ditolak",
};

const dateFmt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "-" : dateFmt.format(d);
}

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "-" : dateTimeFmt.format(d);
}

function addOneYear(iso: string): string {
  const d = new Date(iso);
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString();
}

function sanitizeName(raw: string): string {
  return raw.toLowerCase().replace(/\s+/g, "").slice(0, 30);
}

/** Mengembalikan pesan error, atau null kalau nama valid. */
function validateName(name: string): string | null {
  if (name.length === 0) return "Ketik dulu nama yang kamu inginkan.";
  if (name.length < 3) return "Terlalu pendek. Minimal 3 karakter.";
  if (name.length > 30) return "Terlalu panjang. Maksimal 30 karakter.";
  if (/[^a-z0-9-]/.test(name))
    return "Hanya boleh huruf kecil (a-z), angka (0-9), dan tanda hubung (-).";
  if (name.startsWith("-") || name.endsWith("-"))
    return "Tanda hubung (-) hanya boleh di tengah, tidak di awal atau akhir.";
  if (!NAME_PATTERN.test(name)) return "Format nama belum sesuai. Coba lagi ya.";
  return null;
}

function isReserved(name: string): boolean {
  return RESERVED_NAMES.includes(name);
}

function validateGmail(raw: string): string | null {
  const email = raw.trim();
  if (email.length === 0) return "Isi alamat email Gmail kamu.";
  if (!email.includes("@")) return "Format email belum benar. Contoh: namakamu@gmail.com";
  if (!GMAIL_PATTERN.test(email)) return GMAIL_ONLY_MESSAGE;
  return null;
}

function validatePassword(password: string): string | null {
  if (password.length === 0) return "Isi kata sandi kamu.";
  if (password.length < 8) return "Kata sandi minimal 8 karakter.";
  return null;
}

async function queryDns(
  name: string,
  type: "CNAME" | "A",
  signal: AbortSignal,
): Promise<DohResponse> {
  const url = `https://dns.google/resolve?name=${encodeURIComponent(
    `${name}.${ROOT_DOMAIN}`,
  )}&type=${type}`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`DNS ${res.status}`);
  const data = (await res.json()) as DohResponse;
  // Status 0 = NOERROR, 3 = NXDOMAIN (nama belum ada). Lainnya = tidak pasti.
  if (data.Status !== 0 && data.Status !== 3) throw new Error(`DNS status ${data.Status}`);
  return data;
}

async function isNameTaken(name: string, signal: AbortSignal): Promise<boolean> {
  const [cname, a] = await Promise.all([
    queryDns(name, "CNAME", signal),
    queryDns(name, "A", signal),
  ]);
  const hasAnswer = (r: DohResponse): boolean => Array.isArray(r.Answer) && r.Answer.length > 0;
  return hasAnswer(cname) || hasAnswer(a);
}

function validateForm(form: ClaimForm): FormErrors {
  const errors: FormErrors = {};
  const nameError = validateName(form.name);
  if (nameError) errors.name = nameError;
  else if (isReserved(form.name))
    errors.name = "Nama ini dilindungi dan tidak bisa dipakai. Pilih nama lain.";

  const hosting = HOSTING_OPTIONS.find((h) => h.value === form.hosting);
  if (!hosting) errors.hosting = "Pilih salah satu dulu.";
  else if (hosting.required && form.target.trim().length < 3)
    errors.target = "Isi alamat target web kamu supaya subdomain bisa diarahkan ke sana.";

  if (form.purpose.trim().length < 10)
    errors.purpose = "Ceritakan singkat keperluan web kamu (minimal 10 karakter).";
  if (form.fullName.trim().length < 2) errors.fullName = "Isi nama kamu ya.";
  if (form.contact.trim().length < 5)
    errors.contact = "Isi email atau nomor WhatsApp yang bisa dihubungi.";
  if (!form.agree) errors.agree = "Centang dulu persetujuan ini untuk lanjut.";
  return errors;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* lanjut ke cara cadangan */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function failure(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

/* =====================================================================
   LAPISAN DATA & AUTENTIKASI (Firebase asli)
   ---------------------------------------------------------------------
   Auth: src/firebase.ts (Google OAuth + email Gmail/password).
   Data pemakaian: src/analytics.ts -> Firestore users/attempts/domains.
   Generate domain: POST /api/generate (backend Cloudflare DNS, kuota
   2/akun + 2/device, device terikat akun pertama).
   Bila env VITE_FIREBASE_* kosong: pesan jujur, TIDAK ada akun lokal.
   ===================================================================== */

const FIREBASE_OFF_MESSAGE =
  "Firebase belum disambungkan admin. Login, register, dan generate domain belum bisa dipakai sampai admin menyambungkannya.";

const KEYS = { draft: "dg_draft_v1" } as const;

/** User Firebase yang sedang masuk (diisi watchUser + aksi auth). */
let currentFbUser: User | null = null;

function toAppUser(fb: User): AppUser {
  const providerId = fb.providerData[0]?.providerId ?? "";
  return {
    uid: fb.uid,
    email: fb.email ?? "",
    provider: providerId === "google.com" ? "google" : "password",
    isAdmin: isAdminEmail(fb),
  };
}

function db(): Firestore {
  return getFirestore(getFirebaseAuth().app);
}

function authErrorMessage(err: unknown): string {
  const code =
    err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code) : "";
  switch (code) {
    case "auth/email-already-in-use":
      return "Email ini sudah terdaftar. Silakan masuk saja.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Email atau kata sandi salah. Periksa lagi, atau daftar kalau belum punya akun.";
    case "auth/weak-password":
      return "Kata sandi terlalu lemah. Pakai minimal 8 karakter.";
    case "auth/invalid-email":
      return GMAIL_ONLY_MESSAGE;
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Jendela login Google ditutup sebelum selesai. Coba lagi ya.";
    case "auth/popup-blocked":
      return "Popup login Google diblokir browser. Izinkan popup untuk situs ini, lalu coba lagi.";
    case "auth/operation-not-allowed":
      return "Metode login ini belum diaktifkan admin di Firebase.";
    case "auth/unauthorized-domain":
      return "Domain ini belum diizinkan untuk login Firebase. Hubungi admin.";
    case "auth/too-many-requests":
      return "Terlalu banyak percobaan. Tunggu sebentar, lalu coba lagi.";
    case "auth/network-request-failed":
      return "Koneksi gagal. Periksa internetmu, lalu coba lagi.";
    default:
      return err instanceof Error ? err.message : "Terjadi kesalahan. Coba lagi ya.";
  }
}

async function finishAuth(fb: User): Promise<Result<AppUser>> {
  currentFbUser = fb;
  await recordLogin(fb);
  return { ok: true, value: toAppUser(fb) };
}

const authApi = {
  /** Langganan sesi Firebase; callback dipanggil tiap status login berubah. */
  subscribeSession(cb: (user: AppUser | null) => void): () => void {
    return watchUser((fb) => {
      currentFbUser = fb;
      cb(fb ? toAppUser(fb) : null);
    });
  },

  /** Tombol "Lanjut dengan Google" (Register & Login). */
  async onGoogleLogin(): Promise<Result<AppUser>> {
    if (!firebaseConfigured) return failure(FIREBASE_OFF_MESSAGE);
    try {
      return await finishAuth(await loginWithGoogle());
    } catch (err) {
      return failure(authErrorMessage(err));
    }
  },

  /** Form Register: email Gmail + kata sandi. */
  async onRegister(email: string, password: string): Promise<Result<AppUser>> {
    const emailError = validateGmail(email);
    if (emailError) return failure(emailError);
    const passError = validatePassword(password);
    if (passError) return failure(passError);
    if (!firebaseConfigured) return failure(FIREBASE_OFF_MESSAGE);
    try {
      return await finishAuth(await register(email.trim().toLowerCase(), password));
    } catch (err) {
      return failure(authErrorMessage(err));
    }
  },

  /** Form Login: email Gmail + kata sandi. */
  async onLogin(email: string, password: string): Promise<Result<AppUser>> {
    const emailError = validateGmail(email);
    if (emailError) return failure(emailError);
    const passError = validatePassword(password);
    if (passError) return failure(passError);
    if (!firebaseConfigured) return failure(FIREBASE_OFF_MESSAGE);
    try {
      return await finishAuth(await login(email.trim().toLowerCase(), password));
    } catch (err) {
      return failure(authErrorMessage(err));
    }
  },

  async onLogout(): Promise<void> {
    currentFbUser = null;
    if (!firebaseConfigured) return;
    await logout().catch(() => {});
  },
};

/* ---------- Pemetaan dokumen Firestore -> tipe UI ---------- */

function tsToIso(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") return new Date(value).toISOString();
  const v = value as { toDate?: () => Date; seconds?: number };
  if (typeof v.toDate === "function") return v.toDate().toISOString();
  if (typeof v.seconds === "number") return new Date(v.seconds * 1000).toISOString();
  return "";
}

function mapStatus(raw: unknown): DomainStatus {
  switch (String(raw ?? "")) {
    case "aktif":
    case "active":
      return "aktif";
    case "dicabut":
    case "revoked":
      return "dicabut";
    case "ditolak":
    case "rejected":
      return "ditolak";
    default:
      return "menunggu";
  }
}

function hostingFromTarget(target: string): string {
  const t = target.toLowerCase();
  if (t.includes("vercel")) return "vercel";
  if (t.endsWith(".netlify.app")) return "netlify";
  if (t.endsWith(".github.io")) return "github-pages";
  return "";
}

function mapDomain(id: string, data: DocumentData): DomainRecord {
  const fqdn = String(data.fqdn ?? id);
  const suffix = `.${ROOT_DOMAIN}`;
  const subdomain = fqdn.endsWith(suffix) ? fqdn.slice(0, -suffix.length) : fqdn;
  const target = String(data.target ?? "");
  const createdAt = tsToIso(data.createdAt);
  const status = mapStatus(data.status);
  return {
    id,
    subdomain,
    ownerUid: String(data.uid ?? ""),
    ownerEmail: String(data.email ?? ""),
    hosting: String(data.hosting ?? "") || hostingFromTarget(target),
    target,
    purpose: String(data.purpose ?? ""),
    fullName: String(data.fullName ?? ""),
    contact: String(data.contact ?? ""),
    createdAt,
    activatedAt: tsToIso(data.activatedAt) || (status === "aktif" ? createdAt : undefined),
    status,
  };
}

function isSameDay(iso: string): boolean {
  return iso !== "" && new Date(iso).toDateString() === new Date().toDateString();
}

const dataApi = {
  /** Domain milik pengguna: Firestore `domains` where uid == user.uid. */
  async listMyDomains(user: AppUser): Promise<Result<DomainRecord[]>> {
    if (!firebaseConfigured) return failure(FIREBASE_OFF_MESSAGE);
    try {
      const snap = await getDocs(
        query(collection(db(), "domains"), where("uid", "==", user.uid)),
      );
      const list = snap.docs
        .map((d) => mapDomain(d.id, d.data()))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return { ok: true, value: list };
    } catch (err) {
      return failure(authErrorMessage(err));
    }
  },

  /** Generate domain langsung lewat backend: satu tombol, domain dibuat
   *  dan user menerima alamat + konfigurasi. Tanpa lapor/email ke admin.
   *  Kuota 2/akun + 2/device dan ikatan device ditegakkan backend. */
  async submitClaim(
    user: AppUser,
    form: ClaimForm,
  ): Promise<Result<DomainRecord>> {
    if (!firebaseConfigured) return failure(FIREBASE_OFF_MESSAGE);
    const fb = currentFbUser;
    if (!fb || fb.uid !== user.uid) {
      return failure("Sesi login tidak terbaca. Silakan masuk ulang.");
    }
    const target = form.target
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .split("/")[0]
      .split(":")[0]
      .replace(/\.$/, "");
    try {
      const token = await idToken();
      if (!token) return failure("Sesi login tidak terbaca. Silakan masuk ulang.");
      const hash = await deviceHash();
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: form.name,
          target,
          contact: form.contact.trim(),
          purpose: form.purpose.trim(),
          agree: true,
          deviceHash: hash,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        fqdn?: string;
        target?: string;
        error?: string;
        warning?: string;
        ownerToken?: string;
      };
      if (!res.ok || !data.fqdn) {
        const message = data.error || `Generate gagal (HTTP ${res.status}). Coba lagi ya.`;
        await recordAttempt(fb, form.name, target, "failed", message);
        return failure(message);
      }
      const fqdn = data.fqdn;
      const finalTarget = data.target || target;
      await recordDomain(fb, fqdn, finalTarget, hash);
      await recordAttempt(fb, form.name, finalTarget, "success", "generate");
      const now = new Date().toISOString();
      return {
        ok: true,
        value: {
          id: fqdn,
          subdomain: form.name,
          ownerUid: user.uid,
          ownerEmail: user.email,
          hosting: form.hosting,
          target: finalTarget,
          purpose: form.purpose.trim(),
          fullName: form.fullName.trim(),
          contact: form.contact.trim(),
          createdAt: now,
          activatedAt: now,
          status: "aktif",
          ownerToken: data.ownerToken,
          warning: data.warning,
        },
      };
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Generate gagal. Periksa koneksi, lalu coba lagi.";
      await recordAttempt(fb, form.name, target, "failed", message);
      return failure(message);
    }
  },
};

const adminApi = {
  /** Data dashboard admin dari Firestore users/attempts/domains.
   *  Security Rules yang menjaga: hanya admin yang bisa membaca semua. */
  async loadOverview(admin: AppUser): Promise<Result<AdminOverview>> {
    if (!admin.isAdmin) return failure("Akses ditolak. Halaman ini khusus admin.");
    if (!firebaseConfigured) return failure(FIREBASE_OFF_MESSAGE);
    try {
      const [usersSnap, attemptsSnap, domainsSnap] = await Promise.all([
        getDocs(collection(db(), "users")),
        getDocs(collection(db(), "attempts")),
        getDocs(collection(db(), "domains")),
      ]);
      const domains = domainsSnap.docs
        .map((d) => mapDomain(d.id, d.data()))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const users = usersSnap.docs.map((d) => {
        const data = d.data();
        return {
          uid: d.id,
          email: String(data.email ?? ""),
          createdAt: tsToIso(data.firstSeen),
          lastLoginAt: tsToIso(data.lastSeen),
          domainCount:
            typeof data.domainCount === "number"
              ? data.domainCount
              : domains.filter((x) => x.ownerUid === d.id).length,
        };
      });
      const recentUsers: AdminUserRow[] = [...users]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 10);

      return {
        ok: true,
        value: {
          totalUsers: users.length,
          totalAttempts: attemptsSnap.size,
          domainsActive: domains.filter((d) => d.status === "aktif").length,
          activeToday: users.filter((u) => isSameDay(u.lastLoginAt)).length,
          recentUsers,
          recentDomains: domains.slice(0, 10),
        },
      };
    } catch (err) {
      return failure(authErrorMessage(err));
    }
  },

  /** Ubah status domain; id dokumen = fqdn. */
  async setDomainStatus(
    admin: AppUser,
    id: string,
    status: DomainStatus,
  ): Promise<Result<true>> {
    if (!admin.isAdmin) return failure("Akses ditolak. Halaman ini khusus admin.");
    if (!firebaseConfigured) return failure(FIREBASE_OFF_MESSAGE);
    try {
      await updateDoc(doc(db(), "domains", id), {
        status,
        updatedAt: serverTimestamp(),
        ...(status === "aktif" ? { activatedAt: serverTimestamp() } : {}),
      });
      return { ok: true, value: true };
    } catch (err) {
      return failure(authErrorMessage(err));
    }
  },
};

/* ---------- Draft form (agar tidak hilang saat pindah ke halaman Login) ---------- */

function loadDraft(): Draft | null {
  try {
    const raw = sessionStorage.getItem(KEYS.draft);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Draft>;
    if (!parsed.form || typeof parsed.checkInput !== "string") return null;
    return { checkInput: parsed.checkInput, form: { ...DEFAULT_FORM, ...parsed.form } };
  } catch {
    return null;
  }
}

function saveDraft(draft: Draft): void {
  try {
    sessionStorage.setItem(KEYS.draft, JSON.stringify(draft));
  } catch {
    /* abaikan */
  }
}

/* =====================================================================
   ROUTING (hash)
   ===================================================================== */

const PAGE_PATHS = new Map<string, Page>([
  ["register", "register"],
  ["login", "login"],
  ["syarat", "syarat"],
  ["privasi", "privasi"],
  ["dashboard", "dashboard"],
  ["admin", "admin"],
]);

const PAGE_TITLES: Record<Page, string> = {
  home: "Domain Gratis .my.id — Subdomain Gratis untuk Web Vercel, Netlify & GitHub Pages",
  register: "Daftar dengan Gmail — Domain Gratis .my.id",
  login: "Masuk dengan Gmail — Domain Gratis .my.id",
  syarat: "Syarat & Ketentuan — Domain Gratis .my.id",
  privasi: "Kebijakan Privasi — Domain Gratis .my.id",
  dashboard: "Dashboard Saya — Domain Gratis .my.id",
  admin: "Dashboard Admin — Domain Gratis .my.id",
};

function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, "");
  if (h.startsWith("/")) {
    const page = PAGE_PATHS.get(h.slice(1).split("?")[0]);
    return { page: page ?? "home", section: "" };
  }
  return { page: "home", section: h };
}

function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

/* =====================================================================
   KOMPONEN KECIL
   ===================================================================== */

function Leaf({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path d="M8 40C8 20 20 8 40 8c0 20-12 32-32 32Z" fill="currentColor" />
      <path d="M8 40 30 18" stroke="#fbf4e4" strokeWidth="2.5" strokeLinecap="round" fill="none" />
    </svg>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" width="22" height="22" aria-hidden="true" focusable="false">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className={`field${error ? " has-error" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && !error && <p className="hint">{hint}</p>}
      {error && (
        <p className="error-text" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: DomainStatus }) {
  return <span className={`status status-${status}`}>{STATUS_LABEL[status]}</span>;
}

/* =====================================================================
   HEADER & FOOTER
   ===================================================================== */

function Header({ user, onLogout }: { user: AppUser | null; onLogout: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <header className="topbar">
      <div className="wrap topbar-inner">
        <a className="brand" href="#atas" aria-label="Domain Gratis idincoeg.my.id, ke beranda">
          <span className="brand-mark">
            <Leaf className="brand-leaf" />
          </span>
          <span className="brand-text">
            domain<b>gratis</b>
          </span>
        </a>

        <nav className="nav" aria-label="Navigasi utama">
          <a href="#cara">Cara kerja</a>
          <a href="#aturan">Aturan</a>
          <a href="#tentang">Tentang</a>
          <a href="#faq">FAQ</a>
        </nav>

        <div className="auth-actions">
          {user ? (
            <>
              <a className="btn btn-ghost btn-small" href="#/dashboard">
                Dashboard
              </a>
              {user.isAdmin && (
                <a className="btn btn-ghost btn-small" href="#/admin">
                  Admin
                </a>
              )}
              <button type="button" className="btn btn-amber btn-small" onClick={onLogout}>
                Keluar
              </button>
            </>
          ) : (
            <>
              <a className="btn btn-ghost btn-small" href="#/login">
                Login
              </a>
              <a className="btn btn-amber btn-small" href="#/register">
                Register
              </a>
            </>
          )}
        </div>

        <div className="mobile-actions">
          {!user && (
            <a className="btn btn-amber btn-small" href="#/login">
              Login
            </a>
          )}
          <button
            type="button"
            className={`menu-btn${menuOpen ? " open" : ""}`}
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            aria-label={menuOpen ? "Tutup menu" : "Buka menu"}
            onClick={() => setMenuOpen((o) => !o)}
          >
            <span />
            <span />
            <span />
          </button>
        </div>
      </div>

      <div
        id="mobile-menu"
        className="mobile-menu"
        hidden={!menuOpen}
        onClick={() => setMenuOpen(false)}
      >
        <div className="wrap mobile-menu-inner">
          <a href="#cek">Cek nama</a>
          <a href="#cara">Cara kerja</a>
          <a href="#aturan">Aturan</a>
          <a href="#tentang">Tentang</a>
          <a href="#faq">FAQ</a>
          <a href="#/syarat">Syarat &amp; Ketentuan</a>
          <a href="#/privasi">Kebijakan Privasi</a>
          <div className="mobile-menu-auth">
            {user ? (
              <>
                <a className="btn btn-ghost btn-small" href="#/dashboard">
                  Dashboard
                </a>
                {user.isAdmin && (
                  <a className="btn btn-ghost btn-small" href="#/admin">
                    Admin
                  </a>
                )}
                <button type="button" className="btn btn-amber btn-small" onClick={onLogout}>
                  Keluar
                </button>
              </>
            ) : (
              <>
                <a className="btn btn-ghost btn-small" href="#/login">
                  Login
                </a>
                <a className="btn btn-amber btn-small" href="#/register">
                  Register
                </a>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="footer">
      <div className="wrap footer-inner">
        <div className="footer-about">
          <p className="footer-brand">
            domain<b>gratis</b>
            <span>.{ROOT_DOMAIN}</span>
          </p>
          <p>
            Layanan subdomain gratis dari {OWNER_NAME}, Developer dan pemilik domain induk{" "}
            {ROOT_DOMAIN}, dibantu Muse.
          </p>
          <p className="tiny">
            Alamat web ini: <a href={`https://${SITE_URL}`}>{SITE_URL}</a>
          </p>
        </div>
        <nav className="footer-col" aria-label="Tautan footer">
          <h2 className="footer-title">Jelajahi</h2>
          <a href="#cek">Cek nama</a>
          <a href="#cara">Cara kerja</a>
          <a href="#tentang">Tentang</a>
          <a href="#faq">FAQ</a>
        </nav>
        <nav className="footer-col" aria-label="Informasi hukum">
          <h2 className="footer-title">Legal</h2>
          <a href="#/syarat">Syarat &amp; Ketentuan</a>
          <a href="#/privasi">Kebijakan Privasi</a>
        </nav>
        <div className="footer-col">
          <h2 className="footer-title">Kontak</h2>
          <a className="mono-link" href={`mailto:${CLAIM_EMAIL}`}>
            {CLAIM_EMAIL}
          </a>
          <p className="tiny">
            Subdomain gratis di bawah {ROOT_DOMAIN}. Bukan domain .my.id milik sendiri.
          </p>
        </div>
      </div>
      <div className="wrap footer-bottom">
        <p className="tiny">
          © {new Date().getFullYear()} Domain Gratis {ROOT_DOMAIN}. Semua hak dilindungi.
        </p>
      </div>
    </footer>
  );
}

/* =====================================================================
   HALAMAN BERANDA
   ===================================================================== */

function HomePage({
  user,
  onRequireLogin,
}: {
  user: AppUser | null;
  onRequireLogin: (afterHash: string) => void;
}) {
  /* Cek nama */
  const initialDraft = useRef<Draft | null>(loadDraft());
  const [checkInput, setCheckInput] = useState(initialDraft.current?.checkInput ?? "");
  const [check, setCheck] = useState<CheckState>({ kind: "idle" });
  const abortRef = useRef<AbortController | null>(null);
  const checkRunRef = useRef(0);

  /* Form generate */
  const [form, setForm] = useState<ClaimForm>(initialDraft.current?.form ?? DEFAULT_FORM);
  const [errors, setErrors] = useState<FormErrors>({});
  const [generated, setGenerated] = useState<DomainRecord | null>(null);
  const [copiedWhat, setCopiedWhat] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: "ok" | "bad" } | null>(null);
  const [autoFilled, setAutoFilled] = useState(false);
  const [myDomainCount, setMyDomainCount] = useState<number | null>(null);
  const noticeTimer = useRef<number | undefined>(undefined);
  const nameFieldRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      window.clearTimeout(noticeTimer.current);
    };
  }, []);

  useEffect(() => {
    saveDraft({ checkInput, form });
  }, [checkInput, form]);

  useEffect(() => {
    if (user) {
      setForm((f) => (f.contact ? f : { ...f, contact: user.email }));
      let cancelled = false;
      void dataApi.listMyDomains(user).then((res) => {
        if (!cancelled) setMyDomainCount(res.ok ? res.value.length : null);
      });
      return () => {
        cancelled = true;
      };
    }
    setMyDomainCount(null);
  }, [user]);

  const quotaFull = myDomainCount !== null && myDomainCount >= LOCK.maxPerAccount;

  const runCheck = useCallback(async (raw: string) => {
    const name = sanitizeName(raw);
    abortRef.current?.abort();

    const invalid = validateName(name);
    if (invalid) {
      setCheck({ kind: "invalid", message: invalid });
      return;
    }
    if (isReserved(name)) {
      setCheck({ kind: "reserved", name });
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    const runId = ++checkRunRef.current;
    setCheck({ kind: "loading", name });

    try {
      const taken = await isNameTaken(name, controller.signal);
      if (runId !== checkRunRef.current) return;
      if (taken) {
        setCheck({ kind: "taken", name });
      } else {
        setCheck({ kind: "available", name });
        setForm((f) => ({ ...f, name }));
        setErrors((e) => ({ ...e, name: undefined }));
        setAutoFilled(true);
      }
    } catch (err) {
      if (runId !== checkRunRef.current) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      setCheck({
        kind: "error",
        message: "Pengecekan gagal. Pastikan internetmu aktif, lalu coba lagi sebentar lagi.",
      });
    }
  }, []);

  const onCheckSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void runCheck(checkInput);
  };

  const onCheckChange = (e: ChangeEvent<HTMLInputElement>) => {
    setCheckInput(sanitizeName(e.target.value));
    if (check.kind !== "loading") setCheck({ kind: "idle" });
  };

  const onCheckKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setCheckInput("");
      setCheck({ kind: "idle" });
    }
  };

  const updateForm = <K extends keyof ClaimForm>(key: K, value: ClaimForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((er) => ({ ...er, [key]: undefined }));
    if (key === "name") setAutoFilled(false);
  };

  const hosting = HOSTING_OPTIONS.find((h) => h.value === form.hosting) ?? HOSTING_OPTIONS[0];
  const previewName = form.name || "namaanda";
  const nameLooksValid = form.name.length > 0 && validateName(form.name) === null;

  const showNotice = (text: string, tone: "ok" | "bad") => {
    setNotice({ text, tone });
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => {
      setNotice(null);
    }, 5000);
  };

  const validateOrFocus = (): boolean => {
    const found = validateForm(form);
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first) {
      document.getElementById(`f-${first}`)?.focus();
      showNotice("Ada isian yang belum lengkap. Cek tanda merah di form ya.", "bad");
      return false;
    }
    return true;
  };

  const copyValue = async (what: string, value: string) => {
    const ok = await copyToClipboard(value);
    setCopiedWhat(ok ? what : null);
    if (!ok) showNotice("Gagal menyalin otomatis. Salin manual ya.", "bad");
  };

  /** Satu tombol: generate langsung, tanpa lapor/email ke admin.
   *  Hasilnya panel menetap berisi alamat + konfigurasi sambungan. */
  const handleGenerate = async () => {
    if (busy) return;
    if (!user) {
      saveDraft({ checkInput, form });
      onRequireLogin("#klaim");
      return;
    }
    if (!validateOrFocus()) return;

    setBusy(true);
    const result = await dataApi.submitClaim(user, form);
    setBusy(false);
    if (!result.ok) {
      showNotice(result.error, "bad");
      return;
    }
    setMyDomainCount((c) => (c === null ? c : c + 1));
    setGenerated(result.value);
    setCopiedWhat(null);
    showNotice(`Domain ${result.value.subdomain}.${ROOT_DOMAIN} jadi! Konfigurasinya di bawah.`, "ok");
    window.setTimeout(() => {
      document
        .getElementById("hasil-generate")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  };

  const onSend = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void handleGenerate();
  };

  const goToForm = () => {
    document.getElementById("klaim")?.scrollIntoView({ behavior: "smooth", block: "start" });
    window.setTimeout(() => nameFieldRef.current?.focus({ preventScroll: true }), 500);
  };

  return (
    <main id="atas">
      {/* ---------- Hero ---------- */}
      <section className="hero" aria-labelledby="hero-title">
        <div className="wrap hero-grid">
          <div className="hero-copy">
            <span className="badge">
              <span className="badge-dot" aria-hidden="true" />
              GRATIS · TANPA KARTU KREDIT
            </span>
            <h1 id="hero-title">
              Domain gratis <span className="hl">.my.id</span> buat web kamu
            </h1>
            <p className="lead">
              Dapatkan <strong>subdomain gratis</strong> yang rapi untuk usaha, portofolio, atau
              komunitasmu, seperti <strong>namaanda.{ROOT_DOMAIN}</strong>. Cocok untuk web di Vercel,
              Netlify, dan GitHub Pages. Tanpa biaya, tanpa ribet.
            </p>

            <div className="honest" role="note">
              <span className="honest-icon" aria-hidden="true">
                !
              </span>
              <p>
                <strong>Biar jelas dari awal:</strong> yang gratis adalah <em>subdomain</em> di bawah{" "}
                <b>{ROOT_DOMAIN}</b>, contohnya <b>namaanda.{ROOT_DOMAIN}</b>. Ini <u>bukan</u> domain
                .my.id milik kamu sendiri.
              </p>
            </div>

            <div className="hero-actions">
              <a href="#cek" className="btn btn-green">
                Cek nama sekarang
              </a>
              <a href="#cara" className="btn btn-ghost">
                Lihat cara kerjanya
              </a>
            </div>
          </div>

          <div className="hero-art" aria-hidden="true">
            <div className="browser">
              <div className="browser-bar">
                <i />
                <i />
                <i />
                <div className="browser-url">
                  <span className="lock">●</span>
                  <span className="typing">namaanda</span>
                  <span className="url-rest">.{ROOT_DOMAIN}</span>
                </div>
              </div>
              <div className="browser-body">
                <div className="mock-title" />
                <div className="mock-line w80" />
                <div className="mock-line w60" />
                <div className="mock-tiles">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            </div>
            <div className="sticker sticker-1">1 tahun aktif</div>
            <div className="sticker sticker-2">Perpanjang gratis</div>
            <Leaf className="deco deco-1" />
            <Leaf className="deco deco-2" />
          </div>
        </div>

        <div className="wrap">
          <ul className="facts">
            <li>
              <b>Rp0</b>
              <span>tanpa biaya apa pun</span>
            </li>
            <li>
              <b>1 tahun</b>
              <span>masa aktif</span>
            </li>
            <li>
              <b>Langsung</b>
              <span>generate &amp; aktif</span>
            </li>
            <li>
              <b>Aman</b>
              <span>anti-penipuan</span>
            </li>
          </ul>
        </div>
      </section>

      {/* ---------- Cek nama ---------- */}
      <section className="section" id="cek" aria-labelledby="cek-title">
        <div className="wrap narrow">
          <div className="section-head">
            <span className="eyebrow">Langkah pertama</span>
            <h2 id="cek-title">Cek nama subdomain gratis yang kamu mau</h2>
            <p>
              Nama dicek langsung ke DNS, jadi hasilnya nyata. Pakai 3–30 karakter: huruf kecil,
              angka, dan tanda hubung di tengah.
            </p>
          </div>

          <form className="card checker" onSubmit={onCheckSubmit} noValidate>
            <label htmlFor="check-name" className="sr-only">
              Nama subdomain
            </label>
            <div
              className={`domain-input${
                check.kind === "invalid" ||
                check.kind === "reserved" ||
                check.kind === "taken" ||
                check.kind === "error"
                  ? " is-bad"
                  : check.kind === "available"
                    ? " is-good"
                    : ""
              }`}
            >
              <input
                id="check-name"
                type="text"
                inputMode="url"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={30}
                placeholder="namaanda"
                value={checkInput}
                onChange={onCheckChange}
                onKeyDown={onCheckKey}
                aria-describedby="check-result"
                aria-invalid={check.kind === "invalid" || check.kind === "reserved"}
              />
              <span className="suffix">.{ROOT_DOMAIN}</span>
            </div>
            <button type="submit" className="btn btn-green btn-block" disabled={check.kind === "loading"}>
              {check.kind === "loading" ? (
                <>
                  <span className="spinner" aria-hidden="true" /> Mengecek…
                </>
              ) : (
                "Cek nama"
              )}
            </button>

            <div id="check-result" className="result-slot" aria-live="polite">
              {check.kind === "invalid" && (
                <div className="result result-bad" key={`i-${check.message}`}>
                  <span className="result-icon" aria-hidden="true">
                    ✕
                  </span>
                  <div>
                    <strong>Nama belum valid</strong>
                    <p>{check.message}</p>
                  </div>
                </div>
              )}
              {check.kind === "reserved" && (
                <div className="result result-bad" key={`r-${check.name}`}>
                  <span className="result-icon" aria-hidden="true">
                    ✕
                  </span>
                  <div>
                    <strong>“{check.name}” tidak bisa dipakai</strong>
                    <p>
                      Nama ini dilindungi demi keamanan (rawan dipakai untuk menyamar). Coba nama lain,
                      misalnya nama usaha atau nama kamu.
                    </p>
                  </div>
                </div>
              )}
              {check.kind === "loading" && (
                <div className="result result-wait" key="loading">
                  <span className="spinner spinner-dark" aria-hidden="true" />
                  <div>
                    <strong>Memeriksa {check.name}…</strong>
                    <p>
                      Bertanya ke DNS untuk {check.name}.{ROOT_DOMAIN}
                    </p>
                  </div>
                </div>
              )}
              {check.kind === "available" && (
                <div className="result result-good" key={`a-${check.name}`}>
                  <span className="result-icon" aria-hidden="true">
                    ✓
                  </span>
                  <div>
                    <strong>Kabar baik, nama ini tersedia!</strong>
                    <p className="big-domain">
                      {check.name}.{ROOT_DOMAIN}
                    </p>
                    <p>Nama sudah kami isikan ke form generate di bawah.</p>
                    <button type="button" className="btn btn-amber btn-small" onClick={goToForm}>
                      {user ? "Lanjut generate nama ini →" : "Lanjut ke form generate →"}
                    </button>
                  </div>
                </div>
              )}
              {check.kind === "taken" && (
                <div className="result result-bad" key={`t-${check.name}`}>
                  <span className="result-icon" aria-hidden="true">
                    ✕
                  </span>
                  <div>
                    <strong>Maaf, nama ini sudah dipakai</strong>
                    <p>
                      <b>
                        {check.name}.{ROOT_DOMAIN}
                      </b>{" "}
                      sudah punya catatan DNS. Coba variasi lain, misalnya tambahkan nama kota atau jenis
                      usahamu.
                    </p>
                  </div>
                </div>
              )}
              {check.kind === "error" && (
                <div className="result result-warn" key="err">
                  <span className="result-icon" aria-hidden="true">
                    !
                  </span>
                  <div>
                    <strong>Belum bisa memastikan</strong>
                    <p>{check.message}</p>
                  </div>
                </div>
              )}
            </div>
          </form>

          <p className="tiny center">
            Hasil “tersedia” berarti belum ada catatan DNS. Nama baru pasti milikmu setelah generate berhasil.
          </p>
        </div>
      </section>

      {/* ---------- Cara kerja ---------- */}
      <section className="section section-tint" id="cara" aria-labelledby="cara-title">
        <div className="wrap">
          <div className="section-head center">
            <span className="eyebrow">Cara kerja</span>
            <h2 id="cara-title">Cara dapat domain gratis dalam tiga langkah</h2>
          </div>
          <ol className="steps">
            {STEPS.map((s, i) => (
              <li className="card step" key={s.title}>
                <span className="step-num">{i + 1}</span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>

          <div className="terms">
            <div>
              <b>Masa aktif 1 tahun</b>
              <span>dan bisa diperpanjang gratis</span>
            </div>
            <div>
              <b>Maksimal 2 subdomain</b>
              <span>per akun Gmail dan per perangkat</span>
            </div>
            <div>
              <b>Bisa dicabut</b>
              <span>kalau terbukti melanggar aturan</span>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- Untuk siapa (teks kaya kata kunci) ---------- */}
      <section className="section" aria-labelledby="untuk-title">
        <div className="wrap">
          <div className="section-head center">
            <span className="eyebrow">Kenapa layanan ini</span>
            <h2 id="untuk-title">Domain my.id gratis untuk web Vercel, Netlify, dan GitHub Pages</h2>
            <p>
              Banyak UMKM, pelajar, dan komunitas butuh alamat web yang mudah diingat tanpa biaya
              tahunan. Layanan ini memberi subdomain gratis dengan nama pilihanmu, lalu mengarahkannya
              ke web yang sudah kamu punya.
            </p>
          </div>
          <div className="why">
            <article className="card why-card">
              <h3>UMKM dan toko online</h3>
              <p>
                Ganti alamat panjang seperti <code>tokoku.vercel.app</code> dengan{" "}
                <code>tokoku.{ROOT_DOMAIN}</code> agar pelanggan lebih percaya dan mudah mengingatnya.
              </p>
            </article>
            <article className="card why-card">
              <h3>Portofolio dan pelajar</h3>
              <p>
                Pakai domain gratis untuk Vercel atau GitHub Pages sebagai portofolio, CV online, dan
                proyek belajar tanpa harus membeli domain.
              </p>
            </article>
            <article className="card why-card">
              <h3>Komunitas dan organisasi</h3>
              <p>
                Satu alamat web resmi untuk komunitas, sekolah, atau kegiatan sosial, dengan
                perpanjangan gratis selama masih aktif dipakai.
              </p>
            </article>
          </div>
        </div>
      </section>

      {/* ---------- Form generate ---------- */}
      <section className="section section-tint" id="klaim" aria-labelledby="klaim-title">
        <div className="wrap narrow">
          <div className="section-head">
            <span className="eyebrow">Langkah kedua</span>
            <h2 id="klaim-title">Generate subdomain gratis</h2>
            <p>
              Isi data di bawah, lalu tekan Generate domain: subdomain kamu langsung dibuat dan
              kamu menerima alamat beserta konfigurasi untuk menyambungkannya ke web kamu. Tidak
              perlu lapor atau kirim email ke admin. Maksimal 2 subdomain per akun Gmail dan per
              perangkat; 1 perangkat terikat 1 akun pertama, ganti email di perangkat yang sama
              ditolak.
            </p>
          </div>

          <form className="card claim" onSubmit={onSend} noValidate>
            {!user && (
              <div className="lock-banner" role="note">
                <span className="lock-icon" aria-hidden="true">
                  🔒
                </span>
                <div>
                  <strong>Masuk dengan Gmail dulu untuk generate domain.</strong>
                  <p>
                    Isian kamu tetap tersimpan sementara. Login memastikan kepemilikan subdomain
                    terverifikasi dan membantu kami membaca berapa akun yang mencoba layanan ini.
                  </p>
                  <div className="lock-actions">
                    <a className="btn btn-green btn-small" href="#/login" onClick={() => saveDraft({ checkInput, form })}>
                      Login
                    </a>
                    <a className="btn btn-ghost btn-small" href="#/register" onClick={() => saveDraft({ checkInput, form })}>
                      Register
                    </a>
                  </div>
                </div>
              </div>
            )}

            <Field
              id="f-name"
              label="Nama subdomain"
              error={errors.name}
              hint="3–30 karakter: huruf kecil, angka, tanda hubung di tengah."
            >
              <div className={`domain-input${errors.name ? " is-bad" : ""}${autoFilled ? " is-good" : ""}`}>
                <input
                  id="f-name"
                  ref={nameFieldRef}
                  type="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={30}
                  placeholder="namaanda"
                  value={form.name}
                  onChange={(e) => updateForm("name", sanitizeName(e.target.value))}
                  aria-invalid={Boolean(errors.name)}
                  aria-describedby={errors.name ? "f-name-error" : undefined}
                />
                <span className="suffix">.{ROOT_DOMAIN}</span>
              </div>
            </Field>

            <div className="preview" aria-live="polite">
              <span className="preview-label">Alamat webmu nanti</span>
              <span className={`preview-url${nameLooksValid ? " ok" : ""}`}>
                https://<b>{previewName}</b>.{ROOT_DOMAIN}
              </span>
              {autoFilled && <span className="preview-tag">Nama tersedia ✓</span>}
            </div>

            <Field id="f-hosting" label="Web kamu ada di mana?" error={errors.hosting}>
              <select
                id="f-hosting"
                value={form.hosting}
                onChange={(e) => updateForm("hosting", e.target.value)}
              >
                {HOSTING_OPTIONS.map((h) => (
                  <option key={h.value} value={h.value}>
                    {h.label}
                  </option>
                ))}
              </select>
            </Field>

            <Field id="f-target" label={hosting.targetLabel} error={errors.target}>
              <input
                id="f-target"
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={hosting.placeholder}
                value={form.target}
                onChange={(e) => updateForm("target", e.target.value)}
                aria-invalid={Boolean(errors.target)}
              />
            </Field>

            <Field
              id="f-purpose"
              label="Untuk keperluan apa?"
              error={errors.purpose}
              hint="Contoh: katalog online untuk toko kue rumahan di Bandung."
            >
              <textarea
                id="f-purpose"
                rows={3}
                placeholder="Ceritakan singkat web kamu…"
                value={form.purpose}
                onChange={(e) => updateForm("purpose", e.target.value)}
                aria-invalid={Boolean(errors.purpose)}
              />
            </Field>

            <div className="two-col">
              <Field id="f-fullName" label="Nama kamu" error={errors.fullName}>
                <input
                  id="f-fullName"
                  type="text"
                  autoComplete="name"
                  placeholder="Nama lengkap"
                  value={form.fullName}
                  onChange={(e) => updateForm("fullName", e.target.value)}
                  aria-invalid={Boolean(errors.fullName)}
                />
              </Field>
              <Field id="f-contact" label="Kontak (email / WhatsApp)" error={errors.contact}>
                <input
                  id="f-contact"
                  type="text"
                  autoComplete="email"
                  placeholder="email atau 08xxxxxxxxxx"
                  value={form.contact}
                  onChange={(e) => updateForm("contact", e.target.value)}
                  aria-invalid={Boolean(errors.contact)}
                />
              </Field>
            </div>

            <div className={`check-row${errors.agree ? " has-error" : ""}`}>
              <label className="check">
                <input
                  id="f-agree"
                  type="checkbox"
                  checked={form.agree}
                  onChange={(e) => updateForm("agree", e.target.checked)}
                />
                <span className="box" aria-hidden="true" />
                <span>
                  Saya paham ini <b>subdomain</b> (bukan domain .my.id milik sendiri), aktif 1 tahun,
                  maksimal 2 subdomain per akun Gmail dan per perangkat (1 perangkat terikat 1 akun
                  pertama), dan <b>bisa dicabut</b> bila
                  melanggar <a href="#aturan">aturan</a>. Saya setuju dengan{" "}
                  <a href="#/syarat">Syarat &amp; Ketentuan</a> dan <a href="#/privasi">Kebijakan Privasi</a>.
                </span>
              </label>
              {errors.agree && (
                <p className="error-text" role="alert">
                  {errors.agree}
                </p>
              )}
            </div>

            <div className="claim-actions">
              <button type="submit" className="btn btn-green" disabled={busy || quotaFull}>
                {busy ? (
                  <>
                    <span className="spinner" aria-hidden="true" /> Memproses…
                  </>
                ) : quotaFull ? (
                  "Kuota 2 domain habis"
                ) : user ? (
                  "Generate domain"
                ) : (
                  "Masuk untuk generate"
                )}
              </button>
            </div>

            {user && myDomainCount !== null && (
              <p className="tiny" role="note">
                Domain kamu: {myDomainCount} dari {LOCK.maxPerAccount}
                {quotaFull
                  ? " — kuota habis, tombol generate nonaktif. Maksimal 2 subdomain per akun Gmail dan per perangkat."
                  : "."}
              </p>
            )}
            <p className="tiny">
              Butuh bantuan? <b>{CLAIM_EMAIL}</b> hanya untuk bantuan dan pemasangan TXT
              verifikasi Vercel. Data yang kamu isi diproses sesuai{" "}
              <a href="#/privasi">Kebijakan Privasi</a>.
            </p>

            <div
              className={`toast${notice ? " show" : ""}${notice?.tone === "bad" ? " bad" : ""}`}
              role="status"
              aria-live="polite"
            >
              {notice?.text}
            </div>
          </form>

          {generated && (
            <article className="card result-panel" id="hasil-generate" aria-live="polite">
              <span className="badge">
                <span className="badge-dot" aria-hidden="true" />
                BERHASIL
              </span>
              <h3>Domain kamu jadi! 🎉</h3>
              <p className="result-url">
                https://{generated.subdomain}.{ROOT_DOMAIN}
              </p>
              <div className="result-actions">
                <button
                  type="button"
                  className={`btn btn-ghost btn-small${copiedWhat === "alamat" ? " is-done" : ""}`}
                  onClick={() =>
                    void copyValue("alamat", `https://${generated.subdomain}.${ROOT_DOMAIN}`)
                  }
                >
                  {copiedWhat === "alamat" ? "Alamat tersalin ✓" : "Salin alamat"}
                </button>
                <a
                  className="btn btn-green btn-small"
                  href={`https://${generated.subdomain}.${ROOT_DOMAIN}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Buka alamat
                </a>
              </div>

              <h4>Konfigurasi yang sudah terpasang</h4>
              <div className="result-config">
                <code>
                  CNAME {generated.subdomain} -&gt; {generated.target}
                </code>
                <button
                  type="button"
                  className={`btn btn-ghost btn-small${copiedWhat === "cname" ? " is-done" : ""}`}
                  onClick={() =>
                    void copyValue("cname", `CNAME ${generated.subdomain} -> ${generated.target}`)
                  }
                >
                  {copiedWhat === "cname" ? "Tersalin ✓" : "Salin"}
                </button>
              </div>
              <p className="tiny">
                DNS sudah dibuat untukmu, kamu tidak perlu memasang record apa pun. Penyebaran DNS
                bisa butuh beberapa menit sebelum alamatnya bisa dibuka di semua jaringan.
              </p>

              <h4>Langkah menyambungkan ke web kamu</h4>
              {generated.hosting === "vercel" ? (
                <ol className="result-steps">
                  <li>Buka project kamu di Vercel, masuk ke Settings &gt; Domains.</li>
                  <li>
                    Klik Add, isi <b>{generated.subdomain}.{ROOT_DOMAIN}</b>, lalu simpan.
                  </li>
                  <li>
                    Bila Vercel meminta TXT verifikasi <b>_vercel</b>, kirim nilai TXT-nya ke{" "}
                    <b>{CLAIM_EMAIL}</b> untuk dipasang admin — ini satu-satunya hal yang masih
                    butuh admin.
                  </li>
                  <li>Tunggu statusnya Valid, lalu alamat di atas bisa dibuka.</li>
                </ol>
              ) : generated.hosting === "netlify" ? (
                <ol className="result-steps">
                  <li>Buka situs kamu di Netlify, masuk ke Site settings &gt; Domain management.</li>
                  <li>
                    Klik Add custom domain, isi <b>{generated.subdomain}.{ROOT_DOMAIN}</b>.
                  </li>
                  <li>Tunggu HTTPS aktif, lalu alamat di atas bisa dibuka.</li>
                </ol>
              ) : generated.hosting === "github-pages" ? (
                <ol className="result-steps">
                  <li>Buka repo kamu di GitHub, masuk ke Settings &gt; Pages.</li>
                  <li>
                    Di Custom domain isi <b>{generated.subdomain}.{ROOT_DOMAIN}</b>, lalu simpan.
                  </li>
                  <li>Centang Enforce HTTPS setelah tersedia, lalu alamat di atas bisa dibuka.</li>
                </ol>
              ) : (
                <ol className="result-steps">
                  <li>
                    Alamat kamu sudah diarahkan ke <b>{generated.target}</b>.
                  </li>
                  <li>
                    Tambahkan <b>{generated.subdomain}.{ROOT_DOMAIN}</b> sebagai custom domain di
                    dashboard hosting kamu.
                  </li>
                  <li>Tunggu statusnya aktif, lalu alamat di atas bisa dibuka.</li>
                </ol>
              )}

              {generated.warning && (
                <p className="result-warning" role="note">
                  {generated.warning}
                </p>
              )}

              {generated.ownerToken && (
                <>
                  <h4>Token pemilik</h4>
                  <p className="tiny">
                    Simpan token ini baik-baik, hanya ditampilkan sekali dan dipakai untuk
                    membuktikan kepemilikan domain kamu.
                  </p>
                  <div className="result-config">
                    <code>{generated.ownerToken}</code>
                    <button
                      type="button"
                      className={`btn btn-ghost btn-small${copiedWhat === "token" ? " is-done" : ""}`}
                      onClick={() => void copyValue("token", generated.ownerToken ?? "")}
                    >
                      {copiedWhat === "token" ? "Tersalin ✓" : "Salin token"}
                    </button>
                  </div>
                </>
              )}
            </article>
          )}
        </div>
      </section>

      {/* ---------- Aturan ---------- */}
      <section className="section" id="aturan" aria-labelledby="aturan-title">
        <div className="wrap">
          <div className="section-head center">
            <span className="eyebrow">Aturan main</span>
            <h2 id="aturan-title">Aturan: apa yang boleh dan dilarang</h2>
            <p>Singkat saja, supaya semua pengunjung dan pemilik web tetap aman.</p>
          </div>
          <div className="rules">
            <div className="card rule rule-yes">
              <h3>
                <span className="rule-badge" aria-hidden="true">
                  ✓
                </span>
                Boleh
              </h3>
              <ul>
                {ALLOWED.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
            <div className="card rule rule-no">
              <h3>
                <span className="rule-badge" aria-hidden="true">
                  ✕
                </span>
                Dilarang
              </h3>
              <ul>
                {FORBIDDEN.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- Contoh hidup ---------- */}
      <section className="section section-tint" aria-labelledby="contoh-title">
        <div className="wrap narrow">
          <div className="section-head center">
            <span className="eyebrow">Sudah hidup</span>
            <h2 id="contoh-title">Contoh subdomain yang sudah jalan</h2>
          </div>
          <ul className="live-list">
            {LIVE_EXAMPLES.map((host) => (
              <li key={host}>
                <a
                  className="card live"
                  href={`https://${host}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Buka ${host} di tab baru`}
                >
                  <span className="live-dot" aria-hidden="true" />
                  <span className="live-host">{host}</span>
                  <span className="live-go" aria-hidden="true">
                    ↗
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ---------- Tentang ---------- */}
      <section className="section" id="tentang" aria-labelledby="tentang-title">
        <div className="wrap narrow">
          <div className="section-head">
            <span className="eyebrow">Tentang</span>
            <h2 id="tentang-title">Tentang layanan dan pengelolanya</h2>
            <p>
              Domain Gratis adalah layanan subdomain gratis yang dikelola langsung oleh pemilik domain
              induk, dengan generate otomatis yang dijaga kuota akun dan perangkat.
            </p>
          </div>
          <article className="card about">
            <img
              className="about-avatar about-photo"
              src="/idin-iskandar.jpg"
              alt="Idin Iskandar, S.Kom — Developer Domain Gratis .my.id"
              width={168}
              height={168}
              loading="lazy"
            />
            <div className="about-body">
              <h3>{OWNER_NAME}</h3>
              <p className="about-role">
                <span className="role-pill">Developer</span>
                <span>Pemilik dan pengelola domain induk {ROOT_DOMAIN}</span>
              </p>
              <p>
                {OWNER_NAME} bertanggung jawab atas pengelolaan domain induk {ROOT_DOMAIN}, kebijakan
                layanan, dan keputusan akhir atas setiap subdomain. Operasional harian dibantu oleh Muse.
              </p>
              <ul className="about-points">
                <li>Generate otomatis dengan kuota maksimal 2 subdomain per akun Gmail dan per perangkat.</li>
                <li>Aturan penggunaan dan ketentuan layanan dipublikasikan secara terbuka.</li>
                <li>Data pengguna tidak dijual dan hanya dipakai untuk menjalankan layanan.</li>
              </ul>
              <p className="tiny">
                Hubungi: <a href={`mailto:${CLAIM_EMAIL}`}>{CLAIM_EMAIL}</a>
              </p>
            </div>
          </article>
        </div>
      </section>

      {/* ---------- Legal teaser ---------- */}
      <section className="section section-tint" aria-labelledby="legal-title">
        <div className="wrap narrow">
          <div className="section-head center">
            <span className="eyebrow">Transparansi</span>
            <h2 id="legal-title">Syarat, ketentuan, dan privasi</h2>
            <p>Baca ketentuan lengkapnya sebelum generate subdomain.</p>
          </div>
          <div className="legal-links">
            <a className="card legal-card" href="#/syarat">
              <h3>Syarat &amp; Ketentuan</h3>
              <p>Masa aktif, kuota 2 subdomain per akun dan perangkat, larangan, dan hak admin mencabut.</p>
              <span className="legal-go">Baca selengkapnya →</span>
            </a>
            <a className="card legal-card" href="#/privasi">
              <h3>Kebijakan Privasi</h3>
              <p>Data apa yang kami kumpulkan, untuk apa, dan cara meminta penghapusan data.</p>
              <span className="legal-go">Baca selengkapnya →</span>
            </a>
          </div>
        </div>
      </section>

      {/* ---------- FAQ ---------- */}
      <section className="section" id="faq" aria-labelledby="faq-title">
        <div className="wrap narrow">
          <div className="section-head center">
            <span className="eyebrow">Pertanyaan umum</span>
            <h2 id="faq-title">Pertanyaan seputar domain gratis .my.id</h2>
          </div>
          <div className="faq">
            {FAQS.map((f, i) => (
              <details className="card faq-item" key={f.q} open={i === 0}>
                <summary>
                  <span>{f.q}</span>
                  <span className="plus" aria-hidden="true" />
                </summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}

/* =====================================================================
   HALAMAN REGISTER & LOGIN
   ===================================================================== */

type AuthStatus =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "error"; message: string }
  | { kind: "success"; message: string };

function AuthPage({
  mode,
  user,
  afterLoginHint,
  onAuthed,
  onDone,
}: {
  mode: "register" | "login";
  user: AppUser | null;
  afterLoginHint: boolean;
  onAuthed: (u: AppUser) => void;
  onDone: () => void;
}) {
  const isRegister = mode === "register";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [agree, setAgree] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [errors, setErrors] = useState<{
    email?: string;
    password?: string;
    confirm?: string;
    agree?: string;
  }>({});
  const [status, setStatus] = useState<AuthStatus>({ kind: "idle" });
  const [googleBusy, setGoogleBusy] = useState(false);
  const doneTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(doneTimer.current), []);

  const finish = (u: AppUser, message: string) => {
    onAuthed(u);
    setStatus({ kind: "success", message });
    doneTimer.current = window.setTimeout(onDone, 900);
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (status.kind === "busy" || status.kind === "success") return;

    const next: typeof errors = {};
    const emailErr = validateGmail(email);
    if (emailErr) next.email = emailErr;
    const passErr = validatePassword(password);
    if (passErr) next.password = passErr;
    if (isRegister) {
      if (confirm !== password) next.confirm = "Konfirmasi kata sandi belum sama.";
      if (!agree) next.agree = "Centang dulu persetujuan ini untuk mendaftar.";
    }
    setErrors(next);
    if (Object.keys(next).length > 0) {
      setStatus({ kind: "error", message: "Periksa lagi isian yang bertanda merah." });
      return;
    }

    setStatus({ kind: "busy" });
    const result = isRegister
      ? await authApi.onRegister(email, password)
      : await authApi.onLogin(email, password);
    if (!result.ok) {
      setStatus({ kind: "error", message: result.error });
      return;
    }
    finish(
      result.value,
      isRegister ? "Pendaftaran berhasil! Mengalihkan kamu…" : "Berhasil masuk! Mengalihkan kamu…",
    );
  };

  const onGoogle = async () => {
    if (googleBusy || status.kind === "success") return;
    setGoogleBusy(true);
    setStatus({ kind: "idle" });
    const result = await authApi.onGoogleLogin();
    setGoogleBusy(false);
    if (!result.ok) {
      setStatus({ kind: "error", message: result.error });
      return;
    }
    finish(result.value, "Berhasil masuk dengan Google! Mengalihkan kamu…");
  };

  if (user && status.kind !== "success") {
    return (
      <main className="auth-page">
        <div className="wrap narrow">
          <div className="card auth-card center-card">
            <h1>Kamu sudah masuk</h1>
            <p className="auth-sub">
              Masuk sebagai <b>{user.email}</b>.
            </p>
            <div className="claim-actions">
              <a className="btn btn-green" href="#/dashboard">
                Buka dashboard
              </a>
              <a className="btn btn-ghost" href="#atas">
                Kembali ke beranda
              </a>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const busy = status.kind === "busy" || googleBusy || status.kind === "success";

  return (
    <main className="auth-page">
      <div className="wrap">
        <a className="back-link" href="#atas">
          <span aria-hidden="true">←</span> Kembali ke beranda
        </a>

        <div className="auth-grid">
          <aside className="auth-aside" aria-labelledby="aside-title">
            <span className="eyebrow eyebrow-light">Kenapa wajib Gmail?</span>
            <h2 id="aside-title">Akun Gmail terverifikasi, maksimal 2 subdomain</h2>
            <ul>
              <li>
                <b>Kepemilikan terverifikasi.</b> Subdomain terhubung ke akun Gmail asli milikmu.
              </li>
              <li>
                <b>Anti-penipuan.</b> Admin bisa menolak akun ganda dan penyalahgunaan nama.
              </li>
              <li>
                <b>Evaluasi layanan.</b> Kami membaca berapa akun yang mencoba layanan domain gratis
                ini.
              </li>
              <li>
                <b>Tetap gratis.</b> Tanpa kartu kredit dan tanpa biaya tersembunyi.
              </li>
            </ul>
            {!firebaseConfigured && (
              <p className="preview-note">
                Firebase belum disambungkan admin. Login dan register belum bisa dipakai sampai
                admin menyambungkannya.
              </p>
            )}
          </aside>

          <section className="card auth-card" aria-labelledby="auth-title">
            <h1 id="auth-title">{isRegister ? "Buat akun baru" : "Masuk ke akunmu"}</h1>
            <p className="auth-sub">
              {isRegister
                ? "Daftar untuk generate subdomain gratis dan memantau statusnya."
                : "Masuk untuk generate domain dan melihat domain milikmu."}
            </p>
            {afterLoginHint && (
              <p className="auth-hint" role="note">
                Kamu perlu masuk dulu sebelum generate domain. Isian form tadi tetap tersimpan.
              </p>
            )}

            <button
              type="button"
              className="btn btn-google btn-block"
              onClick={() => void onGoogle()}
              disabled={busy}
            >
              {googleBusy ? <span className="spinner spinner-dark" aria-hidden="true" /> : <GoogleIcon />}
              <span>Lanjut dengan Google</span>
            </button>

            <div className="divider">
              <span>atau pakai email Gmail</span>
            </div>

            <form className="auth-form" onSubmit={(e) => void onSubmit(e)} noValidate>
              <Field id="a-email" label="Email Gmail" error={errors.email}>
                <input
                  id="a-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="namakamu@gmail.com"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setErrors((er) => ({ ...er, email: undefined }));
                  }}
                  aria-invalid={Boolean(errors.email)}
                  aria-describedby={errors.email ? "a-email-error" : "a-email-hint"}
                />
              </Field>
              <p className="gmail-note" id="a-email-hint">
                Wajib email Gmail (@gmail.com) agar kepemilikan domain terverifikasi.
              </p>

              <Field id="a-password" label="Kata sandi" error={errors.password}>
                <div className="pw-wrap">
                  <input
                    id="a-password"
                    type={showPw ? "text" : "password"}
                    autoComplete={isRegister ? "new-password" : "current-password"}
                    placeholder="Minimal 8 karakter"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setErrors((er) => ({ ...er, password: undefined }));
                    }}
                    aria-invalid={Boolean(errors.password)}
                  />
                  <button
                    type="button"
                    className="pw-toggle"
                    onClick={() => setShowPw((s) => !s)}
                    aria-pressed={showPw}
                  >
                    {showPw ? "Sembunyikan" : "Lihat"}
                  </button>
                </div>
              </Field>

              {isRegister && (
                <>
                  <Field id="a-confirm" label="Ulangi kata sandi" error={errors.confirm}>
                    <input
                      id="a-confirm"
                      type={showPw ? "text" : "password"}
                      autoComplete="new-password"
                      placeholder="Ketik ulang kata sandi"
                      value={confirm}
                      onChange={(e) => {
                        setConfirm(e.target.value);
                        setErrors((er) => ({ ...er, confirm: undefined }));
                      }}
                      aria-invalid={Boolean(errors.confirm)}
                    />
                  </Field>

                  <div className={`check-row${errors.agree ? " has-error" : ""}`}>
                    <label className="check">
                      <input
                        id="a-agree"
                        type="checkbox"
                        checked={agree}
                        onChange={(e) => {
                          setAgree(e.target.checked);
                          setErrors((er) => ({ ...er, agree: undefined }));
                        }}
                      />
                      <span className="box" aria-hidden="true" />
                      <span>
                        Saya setuju dengan <a href="#/syarat">Syarat &amp; Ketentuan</a> dan{" "}
                        <a href="#/privasi">Kebijakan Privasi</a>.
                      </span>
                    </label>
                    {errors.agree && (
                      <p className="error-text" role="alert">
                        {errors.agree}
                      </p>
                    )}
                  </div>
                </>
              )}

              <div aria-live="polite">
                {status.kind === "error" && (
                  <div className="alert alert-bad" role="alert" key={status.message}>
                    {status.message}
                  </div>
                )}
                {status.kind === "success" && (
                  <div className="alert alert-good" role="status">
                    ✓ {status.message}
                  </div>
                )}
              </div>

              <button type="submit" className="btn btn-green btn-block" disabled={busy}>
                {status.kind === "busy" ? (
                  <>
                    <span className="spinner" aria-hidden="true" />
                    {isRegister ? "Mendaftarkan…" : "Memeriksa…"}
                  </>
                ) : isRegister ? (
                  "Daftar dengan email Gmail"
                ) : (
                  "Masuk dengan email Gmail"
                )}
              </button>
            </form>

            <p className="switch-auth">
              {isRegister ? (
                <>
                  Sudah punya akun? <a href="#/login">Masuk di sini</a>
                </>
              ) : (
                <>
                  Belum punya akun? <a href="#/register">Daftar gratis</a>
                </>
              )}
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}

/* =====================================================================
   DASHBOARD PENGGUNA
   ===================================================================== */

function Gate({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <main className="auth-page">
      <div className="wrap narrow">
        <div className="card auth-card center-card">
          <h1>{title}</h1>
          <p className="auth-sub">{text}</p>
          {action}
        </div>
      </div>
    </main>
  );
}

function DashboardPage({ user, onLogout }: { user: AppUser | null; onLogout: () => void }) {
  const [domains, setDomains] = useState<DomainRecord[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!user) return;
    void dataApi.listMyDomains(user).then((res) => {
      if (!cancelled) setDomains(res.ok ? res.value : []);
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  if (!user) {
    return (
      <Gate
        title="Masuk dulu untuk melihat dashboard"
        text="Dashboard menampilkan subdomain milikmu dan statusnya."
        action={
          <div className="claim-actions">
            <a className="btn btn-green" href="#/login">
              Login
            </a>
            <a className="btn btn-ghost" href="#/register">
              Register
            </a>
          </div>
        }
      />
    );
  }

  const deleteMailto = `mailto:${CLAIM_EMAIL}?subject=${encodeURIComponent(
    "Permintaan hapus data",
  )}&body=${encodeURIComponent(`Halo Admin, mohon hapus data akun saya: ${user.email}`)}`;

  return (
    <main className="dash-page">
      <div className="wrap">
        <div className="dash-head">
          <div>
            <span className="eyebrow">Dashboard</span>
            <h1>Halo, domain milikmu ada di sini</h1>
            <p className="auth-sub">
              Masuk sebagai <b>{user.email}</b>
            </p>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onLogout}>
            Keluar
          </button>
        </div>

        <section aria-labelledby="dash-domains">
          <h2 id="dash-domains" className="dash-h2">
            Subdomain saya
          </h2>
          {domains !== null && (
            <p className="tiny" role="note">
              Domain kamu: {domains.length} dari {LOCK.maxPerAccount}. Maksimal 2 subdomain per
              akun Gmail dan per perangkat; 1 perangkat terikat 1 akun pertama, ganti email di
              perangkat yang sama ditolak.
            </p>
          )}
          {domains === null && <p className="tiny">Memuat data…</p>}
          {domains !== null && domains.length === 0 && (
            <div className="card empty">
              <h3>Belum ada subdomain</h3>
              <p>
                Cek nama yang kamu mau, lalu generate. Maksimal 2 subdomain per akun Gmail dan per
                perangkat.
              </p>
              <a className="btn btn-green" href="#cek">
                Cek &amp; generate subdomain
              </a>
            </div>
          )}
          {domains !== null && domains.length > 0 && (
            <div className="domain-cards">
              {domains.map((d) => (
                <article className="card domain-card" key={d.id}>
                  <div className="domain-card-top">
                    <p className="big-domain">
                      {d.subdomain}.{ROOT_DOMAIN}
                    </p>
                    <StatusBadge status={d.status} />
                  </div>
                  <dl className="meta">
                    <div>
                      <dt>Hosting</dt>
                      <dd>{HOSTING_OPTIONS.find((h) => h.value === d.hosting)?.label ?? d.hosting}</dd>
                    </div>
                    <div>
                      <dt>Alamat target</dt>
                      <dd>{d.target || "-"}</dd>
                    </div>
                    <div>
                      <dt>Diajukan</dt>
                      <dd>{fmtDate(d.createdAt)}</dd>
                    </div>
                    <div>
                      <dt>Masa aktif</dt>
                      <dd>
                        {d.status === "aktif" && d.activatedAt
                          ? `Sampai ${fmtDate(addOneYear(d.activatedAt))}`
                          : d.status === "menunggu"
                            ? "Mulai setelah aktif"
                            : "-"}
                      </dd>
                    </div>
                  </dl>
                  {d.status === "menunggu" && (
                    <p className="tiny">
                      Domain ini belum aktif. Hubungi {CLAIM_EMAIL} untuk bantuan bila perlu.
                    </p>
                  )}
                  {d.status === "aktif" && (
                    <a
                      className="btn btn-ghost btn-small"
                      href={`https://${d.subdomain}.${ROOT_DOMAIN}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Buka web ↗
                    </a>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="card account-card" aria-labelledby="dash-account">
          <h2 id="dash-account" className="dash-h2">
            Akun
          </h2>
          <dl className="meta">
            <div>
              <dt>Email</dt>
              <dd>{user.email}</dd>
            </div>
            <div>
              <dt>Masuk lewat</dt>
              <dd>{user.provider === "google" ? "Google" : "Email Gmail & kata sandi"}</dd>
            </div>
          </dl>
          <p className="tiny">
            Ingin menghapus datamu? <a href={deleteMailto}>Kirim permintaan hapus data</a> ke {CLAIM_EMAIL}.
          </p>
        </section>
      </div>
    </main>
  );
}

/* =====================================================================
   DASHBOARD ADMIN
   ===================================================================== */

function AdminPage({ user }: { user: AppUser | null }) {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [actionId, setActionId] = useState("");

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const res = await adminApi.loadOverview(user);
    setLoading(false);
    if (res.ok) {
      setData(res.value);
      setError("");
    } else {
      setError(res.error);
    }
  }, [user]);

  useEffect(() => {
    if (user?.isAdmin) void load();
  }, [user, load]);

  const changeStatus = async (id: string, status: DomainStatus) => {
    if (!user) return;
    setActionId(id);
    const res = await adminApi.setDomainStatus(user, id, status);
    setActionId("");
    if (!res.ok) {
      setError(res.error);
      return;
    }
    await load();
  };

  if (!user) {
    return (
      <Gate
        title="Masuk dulu"
        text="Halaman ini khusus admin. Silakan masuk dengan akun admin."
        action={
          <a className="btn btn-green" href="#/login">
            Login
          </a>
        }
      />
    );
  }
  if (!user.isAdmin) {
    return (
      <Gate
        title="Akses ditolak"
        text="Halaman ini hanya untuk admin. Akunmu tidak memiliki izin untuk melihatnya."
        action={
          <a className="btn btn-ghost" href="#/dashboard">
            Ke dashboard saya
          </a>
        }
      />
    );
  }

  const stats: { label: string; value: number | string; tone: string }[] = [
    { label: "Total Akun Terdaftar", value: data?.totalUsers ?? "–", tone: "leaf" },
    { label: "Total Percobaan Generate", value: data?.totalAttempts ?? "–", tone: "amber" },
    { label: "Domain Berhasil Dibuat", value: data?.domainsActive ?? "–", tone: "leaf" },
    { label: "Akun Aktif Hari Ini", value: data?.activeToday ?? "–", tone: "amber" },
  ];

  return (
    <main className="dash-page">
      <div className="wrap">
        <div className="dash-head">
          <div>
            <span className="eyebrow">Admin</span>
            <h1>Dashboard Admin</h1>
            <p className="auth-sub">Ringkasan akun, percobaan, dan domain.</p>
          </div>
          <button type="button" className="btn btn-ghost" onClick={() => void load()} disabled={loading}>
            {loading ? "Memuat…" : "Muat ulang"}
          </button>
        </div>

        {error && (
          <div className="alert alert-bad" role="alert">
            {error}
          </div>
        )}

        <section aria-label="Statistik">
          <ul className="stats">
            {stats.map((s) => (
              <li className={`card stat stat-${s.tone}`} key={s.label}>
                <span className="stat-value">{s.value}</span>
                <span className="stat-label">{s.label}</span>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="adm-users">
          <h2 id="adm-users" className="dash-h2">
            Akun terbaru
          </h2>
          <div className="card table-card">
            <div className="table-wrap">
              <table>
                <caption className="sr-only">Daftar akun terbaru</caption>
                <thead>
                  <tr>
                    <th scope="col">Email</th>
                    <th scope="col">Tanggal daftar</th>
                    <th scope="col">Terakhir login</th>
                    <th scope="col" className="num">
                      Jumlah domain
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data && data.recentUsers.length > 0 ? (
                    data.recentUsers.map((u) => (
                      <tr key={u.uid}>
                        <td className="mono">{u.email}</td>
                        <td>{fmtDate(u.createdAt)}</td>
                        <td>{fmtDateTime(u.lastLoginAt)}</td>
                        <td className="num">{u.domainCount}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={4} className="empty-cell">
                        Belum ada akun terdaftar.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section aria-labelledby="adm-domains">
          <h2 id="adm-domains" className="dash-h2">
            Domain terbaru
          </h2>
          <div className="card table-card">
            <div className="table-wrap">
              <table>
                <caption className="sr-only">Daftar domain terbaru</caption>
                <thead>
                  <tr>
                    <th scope="col">Subdomain</th>
                    <th scope="col">Pemilik</th>
                    <th scope="col">Target</th>
                    <th scope="col">Tanggal dibuat</th>
                    <th scope="col">Status</th>
                    <th scope="col">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {data && data.recentDomains.length > 0 ? (
                    data.recentDomains.map((d) => (
                      <tr key={d.id}>
                        <td className="mono">
                          {d.subdomain}.{ROOT_DOMAIN}
                        </td>
                        <td className="mono">{d.ownerEmail}</td>
                        <td className="mono">{d.target || "-"}</td>
                        <td>{fmtDate(d.createdAt)}</td>
                        <td>
                          <StatusBadge status={d.status} />
                        </td>
                        <td>
                          <div className="row-actions">
                            {d.status !== "aktif" && (
                              <button
                                type="button"
                                className="mini mini-good"
                                disabled={actionId === d.id}
                                onClick={() => void changeStatus(d.id, "aktif")}
                              >
                                Aktifkan
                              </button>
                            )}
                            {d.status === "menunggu" && (
                              <button
                                type="button"
                                className="mini"
                                disabled={actionId === d.id}
                                onClick={() => void changeStatus(d.id, "ditolak")}
                              >
                                Tolak
                              </button>
                            )}
                            {d.status === "aktif" && (
                              <button
                                type="button"
                                className="mini mini-bad"
                                disabled={actionId === d.id}
                                onClick={() => void changeStatus(d.id, "dicabut")}
                              >
                                Cabut
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={6} className="empty-cell">
                        Belum ada domain yang diajukan.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {!firebaseConfigured && (
          <p className="tiny preview-foot">
            Firebase belum disambungkan admin, jadi data dashboard belum bisa dibaca.
          </p>
        )}
      </div>
    </main>
  );
}

/* =====================================================================
   HALAMAN SYARAT & PRIVASI
   ===================================================================== */

function LegalPage({
  title,
  intro,
  sections,
  other,
}: {
  title: string;
  intro: string;
  sections: readonly LegalSection[];
  other: { href: string; label: string };
}) {
  return (
    <main className="legal-page">
      <div className="wrap narrow">
        <a className="back-link" href="#atas">
          <span aria-hidden="true">←</span> Kembali ke beranda
        </a>
        <article className="card legal">
          <span className="eyebrow">{LEGAL_VERSION}</span>
          <h1>{title}</h1>
          <p className="legal-intro">{intro}</p>
          {sections.map((s) => (
            <section key={s.title} className="legal-section">
              <h2>{s.title}</h2>
              {s.paragraphs?.map((p) => <p key={p}>{p}</p>)}
              {s.items && (
                <ul>
                  {s.items.map((it) => (
                    <li key={it}>{it}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
          <p className="legal-foot">
            Lihat juga: <a href={other.href}>{other.label}</a> ·{" "}
            <a href="#faq">Pertanyaan umum (FAQ)</a> · <a href="#tentang">Tentang pengelola</a>
          </p>
        </article>
      </div>
    </main>
  );
}

/* =====================================================================
   APP
   ===================================================================== */

export default function App() {
  const route = useRoute();
  const [user, setUser] = useState<AppUser | null>(null);

  useEffect(() => authApi.subscribeSession(setUser), []);
  const afterLoginRef = useRef<string>("#/dashboard");
  const [afterLoginHint, setAfterLoginHint] = useState(false);

  useEffect(() => {
    document.title = PAGE_TITLES[route.page];
    if (route.page === "home" && route.section) {
      const el = document.getElementById(route.section);
      if (el) {
        window.requestAnimationFrame(() => el.scrollIntoView({ behavior: "smooth", block: "start" }));
        return;
      }
    }
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [route]);

  const requireLogin = useCallback((afterHash: string) => {
    afterLoginRef.current = afterHash;
    setAfterLoginHint(true);
    window.location.hash = "#/login";
  }, []);

  const onDone = useCallback(() => {
    const target = afterLoginRef.current;
    afterLoginRef.current = "#/dashboard";
    setAfterLoginHint(false);
    window.location.hash = target;
  }, []);

  const onLogout = useCallback(() => {
    void authApi.onLogout().then(() => {
      setUser(null);
      window.location.hash = "#atas";
    });
  }, []);

  let content: ReactNode;
  switch (route.page) {
    case "register":
    case "login":
      content = (
        <AuthPage
          key={route.page}
          mode={route.page}
          user={user}
          afterLoginHint={afterLoginHint}
          onAuthed={setUser}
          onDone={onDone}
        />
      );
      break;
    case "syarat":
      content = (
        <LegalPage
          title="Syarat & Ketentuan"
          intro={`Dengan mendaftar atau generate subdomain di ${ROOT_DOMAIN}, kamu menyetujui ketentuan berikut. Harap dibaca dengan saksama.`}
          sections={TERMS_SECTIONS}
          other={{ href: "#/privasi", label: "Kebijakan Privasi" }}
        />
      );
      break;
    case "privasi":
      content = (
        <LegalPage
          title="Kebijakan Privasi"
          intro="Kami menghargai privasi kamu. Halaman ini menjelaskan data apa yang kami kumpulkan, bagaimana data dipakai, dan hak yang kamu miliki."
          sections={PRIVACY_SECTIONS}
          other={{ href: "#/syarat", label: "Syarat & Ketentuan" }}
        />
      );
      break;
    case "dashboard":
      content = <DashboardPage user={user} onLogout={onLogout} />;
      break;
    case "admin":
      content = <AdminPage user={user} />;
      break;
    default:
      content = <HomePage user={user} onRequireLogin={requireLogin} />;
  }

  return (
    <div className="page">
      <a className="skip" href="#cek">
        Langsung ke cek nama
      </a>
      <Header user={user} onLogout={onLogout} />
      {content}
      <Footer />
    </div>
  );
}
