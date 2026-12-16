# Onboarder

Portal internal untuk mengelola pembuatan akun, pemberian akses, distribusi SOP divisi, dan pencabutan hak akses karyawan saat berhenti.

Tim HR mengajukan onboarding atau offboarding tanpa merawat database master pegawai. Sistem menyimpan **Access Ledger** untuk mencatat setiap akun dan izin aktif tiap karyawan, lalu mengunci status offboarding sampai seluruh akses tersebut dicabut.

## Cakupan Fase 1

- **Akun kerja (tugas manual terpantau tim Infra):** email perusahaan (server di balik Roundcube), akun OutSystems, dan VPN Fortinet (FortiGate).
- **Akses kolaborasi (API dan konfigurabel):** undangan serta penugasan tim di GitHub Organization (wajib `githubUsername`), pembagian folder kerja dan folder SOP di Google Drive akun `@gmail.com` melalui OAuth 2.0 Refresh Token, serta Project Management Tool yang dapat dipilih admin (`HULY` pada mode tugas manual bawaan, atau API `JIRA` / `TRELLO`).
- **Distribusi SOP:** worker mengirim email panduan serta tautan dokumen SOP/PPT/Docs sesuai divisi dan role melalui SMTP email perusahaan bersama akses folder Google Drive.
- **Alur onboarding dua tahap:** tim Infra membuat email perusahaan pada Tahap 1, lalu sistem menjalankan integrasi GitHub, Google Drive, Huly/PM tool, dan pengiriman email SOP pada Tahap 2.
- **Offboarding satuan, batch, dan terjadwal:** tim HR dapat mengajukan satu karyawan atau menempelkan daftar nama untuk dicocokkan sebelum eksekusi, memilih pencabutan seketika atau menjadwalkan tanggal berakhir (`effective_at`), membatalkan jadwal sebelum jatuh tempo, dan menerima pengingat SLA 24 jam.
- **Endpoint HRIS:** `POST /api/v1/events/onboard`, `POST /api/v1/events/offboard`, dan `POST /api/v1/events/offboard-batch` memakai autentikasi `X-API-Key` serta header `Idempotency-Key`.

## Arsitektur dan Teknologi

Aplikasi berjalan sebagai modular monolith TypeScript dalam satu proses server dan satu basis data PostgreSQL:

- **Backend:** Node.js 24 LTS, TypeScript (`strict`), Hono, Drizzle ORM, PostgreSQL 17, dan `pg-boss` untuk antrean job serta cron tanpa server Redis.
- **Frontend:** React 19, Vite, dan CSS modular dalam Bahasa Indonesia (disajikan dari `dist/client/` oleh Hono saat produksi).
- **Keamanan:** sesi cookie `httpOnly`, hash kata sandi `scrypt`, hash token dan API key SHA-256, serta enkripsi kredensial pihak ketiga AES-256-GCM.
- **Pengujian dan mutu kode:** Vitest, Playwright, `oxlint`, dan `oxfmt`.

## Menjalankan di Mesin Lokal

### Prasyarat

- Node.js `>= 24.0.0` dan npm
- Docker Desktop (atau PostgreSQL 17)

### Langkah Setup

1. Pasang dependensi:

   ```bash
   npm install
   ```

2. Salin [.env.example](.env.example) menjadi `.env` lalu sesuaikan nilainya (port default pada [docker-compose.yml](docker-compose.yml) memakai `5433` agar tidak bentrok dengan PostgreSQL lokal di port `5432`):

   ```bash
   cp .env.example .env
   ```

   Isi `ENCRYPTION_KEY` dengan 64 karakter hex acak dan `SESSION_SECRET` minimal 32 karakter sebelum dipakai di lingkungan bersama.

3. Jalankan PostgreSQL 17, terapkan migrasi, dan isi data awal:

   ```bash
   docker compose up -d postgres
   npm run db:migrate
   npm run db:seed
   ```

4. Build antarmuka web dan jalankan server:

   ```bash
   npm run build
   npm start
   ```

   Buka `http://localhost:3000`. Untuk pengembangan UI dengan hot-reload, jalankan `npm start` pada satu terminal dan `npm run dev` pada terminal kedua (Vite meneruskan request `/api` dan `/health` ke `http://localhost:3000`).

## Akun Bawaan (Dev / QA Seed)

Skrip `npm run db:seed` membuat tiga akun pada organisasi default dengan kata sandi `Onboarder123!`:

| Peran | Email | Akses Menu |
|---|---|---|
| `ADMIN` | `admin@example.com` | Seluruh menu, termasuk Role & SOP, Konektor, dan API Key HRIS |
| `HR` | `hr@example.com` | Request Onboarding, Offboarding Satuan & Batch, dan Monitoring Offboarding |
| `INFRA` | `infra@example.com` | Antrean Tugas Infra dan Monitoring Offboarding |

## Pengujian dan Pemeriksaan

- Jalankan pemeriksaan penuh (typecheck, lint, format, dan unit test):

  ```bash
  npm run check
  ```

- Jalankan build produksi dan uji browser Playwright end-to-end (server uji in-memory + fake adapter):

  ```bash
  npm run build
  npm run test:e2e
  ```

- Jalankan uji integrasi PostgreSQL 17 (membutuhkan database kosong atau database dev yang akan di-reset selama pengujian):

  ```bash
  TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5433/onboarder npx vitest run tests/integration/workflow.db.test.ts
  npm run db:seed
  ```

## Endpoint Operasional dan Dokumentasi

- `GET /health`: memeriksa konektivitas database dan kesiapan worker `pg-boss`.
- `POST /admin/reset-state`: menghapus dan mengisi ulang data seed (`dev` atau `qa`). Hono tidak mendaftarkan route ini ketika `NODE_ENV=production`.
- Rancangan sistem dan rencana implementasi tersedia di [docs/superpowers/specs/2026-12-15-onboarder-design.md](docs/superpowers/specs/2026-12-15-onboarder-design.md) dan [docs/superpowers/plans/2026-12-15-onboarder-implementation.md](docs/superpowers/plans/2026-12-15-onboarder-implementation.md).

## Roadmap Pasca Fase 1

- Konektor `MICROSOFT_ADP` beserta panduan simulasi tenant dummy pada dokumen desain.
- Aktivasi mode API penuh untuk Huly, Jira/Trello, mail server di balik webmail Roundcube, OutSystems, dan FortiGate.
- Perubahan akses untuk karyawan berstatus `ACTIVE` dan adapter parser webhook spesifik HRIS.
