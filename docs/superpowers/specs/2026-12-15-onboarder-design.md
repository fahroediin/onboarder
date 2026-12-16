# Dokumen Desain: Sistem Onboarding dan Pencabutan Akses (Onboarder)

**Tanggal:** 2026-12-15  
**Status:** Siap untuk Persetujuan  
**Skala Pekerjaan:** Proyek Baru (dari repositori kosong)  
**Pendekatan Terpilih:** Opsi 1, Modular Monolith TypeScript Satu Deploy  

---

## 1. Tujuan dan Latar Belakang

Sistem ini dibangun untuk menyelesaikan dua masalah operasional di perusahaan:

1. Permintaan pembuatan akun karyawan baru (email perusahaan, username OutSystems, dan VPN) dari tim HR ke tim Infra masih dikirim secara ad-hoc tanpa format baku dan tanpa antrean terpantau.
2. Saat karyawan resign, tidak ada pemantauan terpusat atas akun dan hak akses yang pernah dibuka, sehingga akses lama berisiko tetap aktif setelah karyawan meninggalkan perusahaan.

Sasaran arsitektur jangka panjangnya adalah memisahkan fungsi pengelolaan akses dari database kepegawaian. Sistem tidak bertugas merawat master data karyawan, tetapi disiapkan agar dapat beroperasi sebagai layanan terpisah (SaaS-ready) yang kelak tinggal ditempelkan ke HRIS.

---

## 2. Goals, Non-Goals, dan Anti-Goals

### Goals (Fase 1)
- Menggantikan permintaan ad-hoc HR ke Infra dengan alur onboarding dua tahap yang terstruktur.
- Menyediakan eksekusi Hybrid (otomatis via API dan tugas manual terpantau bagi tim Infra) untuk seluruh layanan Fase 1:
  - **Pembuatan dan pencabutan akun:** email `mail.example.com` (berbasis webmail Roundcube), user OutSystems, dan akun VPN Fortinet (FortiGate).
  - **Pemberian dan pencabutan akses:** GitHub Organization (invite member dan assign team), Google Drive (akses folder kerja dan folder SOP pada penyimpanan akun `@gmail.com`), serta Project Management Tool yang dapat dikonfigurasi antara Huly, Jira, atau Trello (dengan **Huly** sebagai target aktif utama di Fase 1).
  - **Distribusi SOP dan aturan perusahaan:** dipetakan per divisi dan role (file atau folder Google Drive, PPT, atau Docs) dan dikirimkan melalui email perusahaan serta pembukaan akses Google Drive.
- Mencatat setiap akun dan akses aktual yang terbuka ke dalam **Access Ledger** per episode karyawan agar offboarding (satuan maupun batch daftar nama, baik seketika maupun terjadwal sesuai tanggal berakhir) menjamin 100% akses tercatat benar-benar dicabut.
- Menyediakan endpoint API berbasis event (`onboard`, `offboard`, dan `offboard-batch`) dengan kontrak yang siap dipanggil oleh HRIS di masa depan.

### Non-Goals
- **Bukan master data karyawan:** sistem tidak menyimpan profil kepegawaian lengkap (kontrak, gaji, absensi, cuti, atau struktur organisasi lengkap). Sistem hanya menyimpan identitas minimal per episode transaksi dan daftar akses aktifnya.
- **Tanpa portal karyawan baru di Fase 1:** pengguna aplikasi hanyalah tim internal (HR, Infra, dan Admin). Karyawan baru cukup menerima email perusahaan dan akses Google Drive tanpa harus login ke aplikasi ini.
- **Microsoft ADP ditunda ke Roadmap:** integrasi akun Microsoft perusahaan tidak dikerjakan di Fase 1 karena membutuhkan akun perusahaan yang saat ini belum tersedia.
- **Perubahan akses di tengah masa kerja (`ACTIVE`) ditunda ke Roadmap:** `[Keputusan Desain: Fase 1 difokuskan pada onboarding awal dan full offboarding. Mutasi divisi atau tambah/cabut akses satuan saat karyawan masih ACTIVE dicatat di Roadmap agar rilis awal cepat menyelesaikan celah HR-Infra.]`
- **Tanpa modul HR lain:** di luar pembuatan/pencabutan akun, akses, dan distribusi SOP awal.

### Anti-Goals (Kegagalan Fungsional)
- Status offboarding karyawan ditandai selesai padahal masih ada item di Access Ledger yang belum dicabut atau belum dikonfirmasi Infra.
- Akses karyawan yang dijadwalkan keluar di tanggal mendatang tercabut terlalu dini sebelum tanggal berakhirnya (`effective_at`), atau justru terlewat setelah tanggal berakhir lewat.
- HR dipaksa memperbarui atau menyinkronkan database karyawan secara manual di aplikasi ini hanya agar proses offboarding berjalan.
- Logika bisnis alur onboarding terikat erat ke antarmuka web sehingga membutuhkan penulisan ulang besar saat nanti ditempelkan ke HRIS.
- Rahasia integrasi (token GitHub, OAuth Google Drive, PM tool, atau SMTP) tertanam keras dalam kode sumber atau tersebar tanpa enkripsi.

---

## 3. Batasan Sistem (Constraints)

1. **Email `mail.example.com` memakai Roundcube:** Roundcube merupakan antarmuka webmail, bukan mesin pembuat akun. Pembuatan dan penonaktifan akun email pada Fase 1 berjalan sebagai tugas manual terpantau untuk tim Infra di mail server di balik Roundcube, sedangkan pengiriman email SOP oleh sistem memakai SMTP `mail.example.com`.
2. **Kesiapan API layanan Infra:** Pada Fase 1, pembuatan dan pencabutan akun `mail.example.com`, OutSystems, dan VPN FortiGate dimulai dalam mode tugas manual terpantau. Arsitektur adapter tetap disiapkan agar masing-masing dapat ditingkatkan ke mode API otomatis tanpa mengubah alur HR.
3. **Google Drive berada di akun `@gmail.com` biasa:** Folder kerja dan SOP perusahaan di Fase 1 berada pada penyimpanan Google Drive non-Workspace (`@gmail.com` biasa). Karena itu:
   - Autentikasi konektor Google Drive pada Fase 1 memakai **OAuth 2.0 (admin pemilik folder mengotorisasi sekali untuk memperoleh Refresh Token terenkripsi)**, bukan Service Account Domain-Wide Delegation milik Google Workspace.
   - Akun Google Drive `@gmail.com` biasa hanya dapat membagikan akses secara andal ke alamat yang terdaftar sebagai Google Account (umumnya Gmail pribadi karyawan, atau alamat `@example.com` jika karyawan telah mendaftarkan email perusahaan tersebut sebagai akun Google tanpa Gmail).
4. **Project Management Tool configurable dengan target awal Huly:** Arsitektur mendukung konfigurasi provider (`HULY`, `JIRA`, atau `TRELLO`) beserta pemetaan workspace/project/board per template role. Karena detail API instance **Huly** perusahaan belum tersedia saat penyusunan desain ini, adapter Huly dirancang siap menerima konfigurasi API/webhook di fase berikutnya dan secara bawaan beroperasi pada mode `MANUAL_TASK` terpantau apabila endpoint API member belum dikonfigurasi.
5. **Ringan dan scalable:** Infrastruktur awal berjalan tipis dalam satu deployable aplikasi dan satu basis data PostgreSQL, memakai antrean job di atas PostgreSQL (`pg-boss`) tanpa membutuhkan server Redis terpisah.
6. **Kepatuhan terhadap standar rekayasa (`snowfluke/tech-lead-skills`):**
   - Modul mendalam (*deep modules*) dengan pemisahan integrasi eksternal memakai pola **Port dan Adapter**.
   - Pengelompokan kode per fitur dengan arah dependensi satu arah (`handler -> service -> repository`).
   - Perubahan status entitas wajib melalui fungsi transisi *state machine* yang memeriksa aktor dan kondisi penjaga (*guard*).
   - Batas ukuran file maksimal 300 baris, kompleksitas siklomatik maksimal 10, dan penyertaan endpoint operasional (`/health` serta endpoint reset status yang hanya aktif di lingkungan non-produksi).

---

## 4. Pendekatan yang Dipertimbangkan dan Pilihan Terpilih

Sebelum memilih arsitektur, dua opsi ringan yang terlalu lemah sudah disingkirkan: arsitektur *microservices* sejak hari pertama (terlalu berat secara operasional untuk proyek baru) dan sekadar pencatatan spreadsheet/checklist manual (tidak mendukung otomasi API, tidak memiliki Access Ledger transaksional, dan tidak bisa diekspos sebagai SaaS untuk HRIS).

Tiga alternatif arsitektur yang dipertimbangkan:

1. **Modular Monolith TypeScript Satu Deploy (Terpilih)**  
   Satu aplikasi berbasis TypeScript (Hono atau Fastify untuk REST API + React/Vite untuk antarmuka internal HR & Infra) dengan satu database PostgreSQL dan worker background berbasis Postgres (`pg-boss`). Antarmuka HR internal memanggil kontrak API domain yang sama dengan endpoint integrasi HRIS kelak, sedangkan seluruh layanan eksternal berdiri di belakang *Port dan Adapter*.
   - *Trade-off:* Hanya butuh 1 server aplikasi dan 1 PostgreSQL, satu bahasa di seluruh stack, mudah dikembangkan cepat, serta siap dipecah worker-nya saat skala tumbuh. Kekurangannya, bila volume background job kelak sangat masif, worker perlu dipisah ke proses tersendiri.
2. **Backend API Headless (Go) + Frontend SPA Terpisah (React/Vite)**  
   Mesin provisioning ditulis dalam Go sebagai API murni dan antarmuka HR/Infra dibangun sebagai SPA terpisah.
   - *Trade-off:* Jejak memori runtime sangat kecil dan pemisahan fisik paling tegas antara layanan dan UI, tetapi memaksa pengelolaan dua bahasa dan sinkronisasi kontrak lintas-ekosistem sejak awal sehingga memperlambat rilis Fase 1.
3. **Web App Portal + Workflow Engine Eksternal (n8n atau Temporal)**  
   Web app menangani form HR, template, dan tugas Infra, lalu orkestrasi antar-API dilempar ke engine workflow terpisah.
   - *Trade-off:* Mudah memodifikasi urutan integrasi secara visual, tetapi menambah server workflow tersendiri dan berisiko memecah sumber kebenaran status antara database web app dan log engine workflow saat dikemas sebagai SaaS.

**Alasan pilihan Opsi 1:** Paling seimbang antara kecepatan meluncurkan solusi internal perusahaan yang ringan hari ini dengan kebersihan batas modul (*Port & Adapter*, `organization_id`, dan endpoint event-driven) untuk berevolusi menjadi SaaS yang ditempel ke HRIS.

---

## 5. Rancangan Sistem dan Perilaku (Decisions & Calls)

Bagian bertanda `[Keputusan Desain]` merupakan keputusan rancangan yang saya tetapkan untuk melengkapi celah teknis dan dapat Anda tinjau atau koreksi.

### 5.1 Model Episode Subjek dan Access Ledger (Tanpa Master Karyawan)

Sistem tidak menyimpan tabel master pegawai yang menuntut sinkronisasi rutin. Sistem menyimpan **Episode Akses** (`access_subjects`) yang terbentuk per siklus onboarding-offboarding:

- **`access_subjects`**
  - `id` (UUID)
  - `organization_id` (UUID) `[Keputusan Desain: selalu disertakan sejak awal meski Fase 1 hanya memiliki satu organisasi default, agar siap multi-tenant SaaS]`
  - `external_subject_key` (string opsional, misalnya NIK atau ID karyawan dari HR/HRIS untuk idempotensi event). `[Keputusan Desain: keunikan external_subject_key per organisasi dibatasi hanya untuk episode yang belum OFFBOARDED (partial unique index WHERE status <> 'OFFBOARDED'), sehingga karyawan yang keluar lalu masuk kembali (re-hire) tetap dapat diproses ulang tanpa bentrok data.]`
  - `full_name` (string)
  - `personal_email` (string opsional, untuk kontak cadangan jika dibutuhkan)
  - `company_email` (string nullable, diisi tim Infra saat akun `mail.example.com` selesai dibuat pada Tahap 1)
  - `google_account_email` (string nullable; diisi email Google pribadi karyawan atau alamat `@example.com` jika sudah terdaftar sebagai Google Account; jika kosong dan role memerlukan Google Drive, sistem mewajibkan pengisian sebelum share Drive dijalankan atau menandai error API yang jelas untuk dilengkapi HR/Infra)
  - `github_username` (string; **wajib diisi** saat onboarding bila template role atau permintaan mencakup akses `GITHUB_ORG`)
  - `division` dan `role_code` (string, acuan template paket akses dan SOP saat onboarding berlangsung)
  - `offboard_effective_at` (timestamp nullable, diisi saat offboarding diajukan)
  - `status`: `ONBOARDING_STAGE_1`, `ONBOARDING_STAGE_2`, `ACTIVE`, `OFFBOARDING_SCHEDULED`, `OFFBOARDING_IN_PROGRESS`, `OFFBOARDED`

- **`access_ledger_entries`** (catatan tunggal seluruh akun dan hak akses yang dibuka maupun harus dicabut)
  - `id` (UUID), `subject_id`, `organization_id`
  - `provider`: `MAIL_ROUNDCUBE`, `OUTSYSTEMS`, `FORTIGATE_VPN`, `GITHUB_ORG`, `GOOGLE_DRIVE`, `PM_TOOL`, `SOP_EMAIL`
  - `execution_mode`: `AUTO_API` atau `MANUAL_TASK`
  - `target_resource` (string, misalnya nama tim GitHub, ID folder Google Drive, project/workspace Huly, atau paket email SOP)
  - `external_identifier` (string, misalnya alamat email yang dibuat, username OutSystems, `github_username` + `invitation_id`, atau `permission_id` Google Drive agar pencabutan tepat sasaran)
  - `status`: `PENDING_PREREQUISITE`, `PENDING_EXECUTION`, `PROVISIONED`, `FAILED`, `REVOCATION_SCHEDULED`, `REVOCATION_PENDING`, `REVOKED`, `REVOCATION_FAILED`
  - `evidence_note` (catatan atau bukti penyelesaian/pencabutan dari tim Infra atau respons API)
  - `provisioned_at`, `revoked_at`, `updated_by`

### 5.2 Alur Onboarding Dua Tahap

Karena pengiriman email SOP memakai alamat email perusahaan (`mail.example.com`) dan sebagian akses memakai identitas perusahaan, alur onboarding dibagi menjadi dua tahap:

1. **Pemicu Onboarding (HR atau Webhook HRIS):**
   - HR mengisi formulir ringkas (nama lengkap, kunci subjek opsional, divisi, role, `google_account_email` jika role mencakup Drive, serta `github_username` wajib jika role mencakup GitHub Org) atau HRIS memanggil `POST /api/v1/events/onboard` dengan header `Idempotency-Key`.
   - Sistem membaca template role sesuai `(division, role_code)` dan menuliskan seluruh entri rencana akses ke `access_ledger_entries`.
2. **Tahap 1 (Prasyarat Email dan Tugas Infra Paralel):**
   - Tugas `MAIL_ROUNDCUBE`, `OUTSYSTEMS`, dan `FORTIGATE_VPN` (serta `PM_TOOL` jika Huly dalam mode manual tanpa ketergantungan email, atau ditahan ke Tahap 2 bila undangan butuh `company_email`) langsung masuk antrean Infra. `[Keputusan Desain: tugas Huly dan seluruh akses berbasis email diletakkan di Tahap 2 setelah company_email tersedia agar undangan dan identifikasi akun selalu memakai email perusahaan.]`
   - Tugas Tahap 2 (`GITHUB_ORG`, `GOOGLE_DRIVE`, `PM_TOOL`, `SOP_EMAIL`) berada di status `PENDING_PREREQUISITE`.
   - `[Keputusan Desain: jika karyawan merupakan pengecualian yang sudah memiliki company_email aktif sebelum onboarding dicatat, HR dapat mengisinya saat submit agar Tahap 2 langsung dieksekusi tanpa menunggu tugas MAIL_ROUNDCUBE.]`
3. **Transisi ke Tahap 2 (Eksekusi Otomatis + Tugas Huly + Distribusi SOP):**
   - Begitu tim Infra menandai tugas `MAIL_ROUNDCUBE` selesai dan mengisikan `company_email` (tervalidasi format dan domain `@example.com` atau domain terkonfigurasi), `onboarder` memindahkan item Tahap 2 ke `PENDING_EXECUTION` dan menjadwalkan job di `pg-boss`.
   - Worker dan antrean Infra memproses layanan Tahap 2:
     - **GitHub Org Adapter (`AUTO_API`):** mengundang dan memetakan user ke tim sesuai template role menggunakan `github_username` yang wajib diisi. `[Keputusan Desain: item GITHUB_ORG ditandai PROVISIONED segera setelah undangan API berhasil dikirim dengan menyimpan github_username dan invitation_id di ledger, sehingga status ACTIVE tidak tersandera menunggu developer menekan tombol Accept; saat offboarding, pemanggilan API hapus membership GitHub untuk github_username tersebut otomatis membatalkan pending invite maupun mengeluarkan member aktif.]`
     - **Google Drive Adapter (`AUTO_API` via OAuth2 Refresh Token):** membuka izin akses pada folder kerja divisi dan folder SOP divisi/role ke `google_account_email` (atau mencoba `company_email` jika dikonfigurasi), lalu menyimpan `permission_id` untuk tiap folder ke ledger. Jika Google Drive API menolak alamat karena bukan akun Google yang terdaftar, job menandai item gagal dengan pesan eksplisit agar HR/Infra melengkapi alamat Gmail/Google Account karyawan lalu menekan retry.
     - **PM Tool Adapter (Target Utama: Huly; Configurable ke Jira/Trello):** membaca provider aktif dan pemetaan workspace/project dari template role. Untuk **Huly**, pada Fase 1 beroperasi pada mode `MANUAL_TASK` terpantau dengan data lengkap (`company_email`, nama, workspace/project target) hingga spesifikasi API Huly dikirimkan untuk diaktifkan ke mode `AUTO_API`.
     - **SOP Email Sender (`AUTO_API` via SMTP `mail.example.com`):** mengirim email ke `company_email` berisi panduan ringkas karyawan baru serta daftar tautan/dokumen SOP divisi (Google Drive, PPT, atau Docs) sesuai role.
   - Jika salah satu job API mengalami gangguan jaringan/rate limit, `pg-boss` mengulang otomatis dengan backoff; jika gagal permanen, status berubah menjadi `FAILED` agar Admin/Infra dapat me-retry atau menandai penyelesaian manual.
   - Status `access_subjects` berpindah menjadi `ACTIVE` ketika seluruh item wajib onboarding berstatus `PROVISIONED`.

### 5.3 Alur Offboarding: Satuan, Batch Daftar Nama, Terjadwal, dan Monitoring

Sistem mendukung pengajuan offboarding **satuan** maupun **batch (daftar nama sekaligus)** dengan **tanggal berakhir (`effective_at`)**:

1. **Pemicu Offboarding Satuan atau Batch Daftar Nama:**
   - **Lewat Portal HR:** HR dapat memilih satu subjek aktif, atau menempelkan/memilih **daftar nama karyawan (beserta tanggal berakhir per baris atau satu tanggal berakhir bersama)** dalam satu halaman Batch Offboard. Sebelum eksekusi disimpan, sistem menampilkan tabel pratinjau pencocokan nama terhadap episode subjek aktif untuk memastikan tidak ada nama yang tidak ditemukan atau ambigu (dua orang bernama mirip) sebelum HR mengonfirmasi.
   - **Lewat Webhook HRIS:** mendukung `POST /api/v1/events/offboard` (satuan) dan `POST /api/v1/events/offboard-batch` (array subjek dengan `effective_at`).
2. **Eksekusi Seketika vs Terjadwal (`effective_at`):**
   - **Jika `effective_at <= waktu sekarang` (Seketika):** subjek langsung masuk status `OFFBOARDING_IN_PROGRESS`. Seluruh entri `access_ledger_entries` yang masih aktif (`PROVISIONED` atau masih menunggu/terundang) langsung diproses: item `AUTO_API` (GitHub Org member/invite removal, Google Drive `permission_id` removal pada folder kerja dan folder SOP) dijadwalkan seketika di `pg-boss`, sedangkan item `MANUAL_TASK` (`MAIL_ROUNDCUBE`, `OUTSYSTEMS`, `FORTIGATE_VPN`, dan `HULY` jika mode manual) berubah menjadi `REVOCATION_PENDING` di antrean Infra.
   - **Jika `effective_at > waktu sekarang` (Terjadwal):** subjek masuk status `OFFBOARDING_SCHEDULED` dan entri ledger ditandai `REVOCATION_SCHEDULED` (hak akses tetap aktif hingga tanggal berakhir). Sistem menjadwalkan job `pg-boss` dengan `startAfter = effective_at` (atau tepat di pukul 00:00 / jam kerja hari berakhir sesuai zona waktu terkonfigurasi `[Keputusan Desain: default pukul 17:00 WIB atau timestamp exact effective_at yang dikirim, dapat diatur di pengaturan organisasi]`). Sebelum waktu tersebut tiba, HR tetap dapat membatalkan jadwal offboarding jika karyawan batal resign. Tepat saat waktu efektif tercapai, scheduler memindahkan subjek ke `OFFBOARDING_IN_PROGRESS`, menjalankan pencabutan API, dan memunculkan tugas Infra di antrean aktif.
3. **Monitoring hingga 100% Tuntas:**
   - Dashboard utama menyorot dua daftar terpisah: **Offboarding Berjalan (Perlu Tindakan / Belum Tuntas)** dan **Offboarding Terjadwal Mendatang**.
   - `[Keputusan Desain: worker terjadwal memeriksa item offboarding yang masih terbuka melewati batas SLA terkonfigurasi, misalnya 24 jam setelah effective_at, dan mengirim email pengingat ke alamat tim Infra dan HR.]`
   - Status subjek hanya dapat berpindah ke terminal `OFFBOARDED` setelah **100%** baris `access_ledger_entries` miliknya berstatus `REVOKED`.

### 5.4 Konfigurasi Role, SOP, dan Konektor (Admin)

- **Template Divisi dan Role:** memetakan `(division, role_code)` ke:
  - Daftar layanan akun wajib (`MAIL_ROUNDCUBE`, `OUTSYSTEMS`, `FORTIGATE_VPN`).
  - Daftar tim GitHub Org.
  - Daftar folder Google Drive (ID folder, kategori kerja/SOP, dan role izin `reader`/`writer`).
  - Daftar workspace/project/board pada PM tool aktif (Huly / Jira / Trello).
  - Paket SOP: daftar tautan/file SOP (Google Drive/PPT/Docs) serta template pesan email sambutan dan aturan divisi.
- **Manajemen Konektor:**
  - Mengatur provider PM tool aktif (`HULY`, `JIRA`, atau `TRELLO`) beserta mode eksekusi (`AUTO_API` atau `MANUAL_TASK`) dan kredensial jika memakai mode API.
  - Mengatur token GitHub Org, OAuth 2.0 Client + alur otorisasi satu kali untuk Refresh Token Google Drive akun `@gmail.com` pemilik folder, serta konfigurasi SMTP `mail.example.com`.
  - `[Keputusan Desain: kredensial pihak ketiga yang disimpan lewat UI Admin dienkripsi simetris (AES-256-GCM) menggunakan encryption key dari environment variable server, sehingga tidak tersimpan dalam teks polos di PostgreSQL.]`
- **Akses dan Keamanan Aplikasi:**
  - `[Keputusan Desain: di Fase 1, portal web internal memakai autentikasi email + password ter-hash dengan 3 peran (HR, INFRA, ADMIN). Endpoint webhook/API untuk HRIS masa depan memakai autentikasi API Key per organisasi yang dikelola oleh ADMIN dan mencatat audit log pemanggilan.]`

### 5.5 Sketsa Tampilan Layar Utama Portal Internal

```text
+-------------------------------------------------------------------+
| ONBOARDER      [Offboard Aktif: 2 | Terjadwal: 1]  User: HR   |
+-------------------------------------------------------------------+
| Menu:                                                             |
| - Request Onboarding                                              |
| - Offboarding (Satuan & Batch Daftar Nama)                        |
| - Antrean Tugas Infra (4 Terbuka)                                 |
| - Monitoring Offboarding                                          |
| - Konfigurasi Role & SOP Divisi                                   |
| - Pengaturan Konektor & API Key HRIS                              |
+-------------------------------------------------------------------+
| MONITORING OFFBOARDING BERJALAN                                   |
| ----------------------------------------------------------------- |
| Nama / ID        | Efektif    | Auto API    | Tugas Infra | Aksi  |
| Andi (DEV-BE)    | 2026-12-15 | 2/2 Revoked | 1/4 Selesai | Detail|
|   -> Menunggu Infra: Nonaktifkan Mail, OutSystems, VPN, Huly      |
+-------------------------------------------------------------------+
| OFFBOARDING TERJADWAL                                             |
| ----------------------------------------------------------------- |
| Budi (QA-ENG)    | 2026-12-31 | Menunggu tanggal berakhir | Batal |
+-------------------------------------------------------------------+
```

---

## 6. Roadmap Pasca Fase 1 (Termasuk Panduan Dummy Microsoft ADP)

Item berikut sengaja dikeluarkan dari Fase 1 agar rilis awal cepat menyelesaikan masalah ad-hoc HR-Infra, namun kontrak datanya sudah disiapkan:

1. **Aktivasi API Huly dan Adapter Jira/Trello Penuh:**
   - Mengaktifkan mode `AUTO_API` pada adapter **Huly** begitu detail API/endpoint instance perusahaan tersedia, serta melengkapi mode API Jira (Atlassian Org Admin / Project) dan Trello sesuai kebutuhan konfigurasi.
2. **Konektor Microsoft ADP (`MICROSOFT_ADP`):**
   - Menambahkan adapter baru pada Port provisioning ketika akun perusahaan Microsoft sudah siap.
   - **Panduan Langkah demi Langkah Simulasi Dummy (untuk disiapkan nanti saat pengujian):**
     1. *Klarifikasi target identitas:* pastikan apakah akun yang dituju adalah direktori identitas Microsoft Entra ID / Microsoft 365 (untuk akun kerja dan potensi SSO ke FortiGate/OutSystems) atau integrasi ke platform HRIS ADP.
     2. *Membuat lingkungan dummy terisolasi:* siapkan tenant sandbox gratis (misalnya melalui Microsoft 365 Developer Program atau tenant Microsoft Entra ID Free tier dengan domain `.onmicrosoft.com`), bukan memakai akun produksi pribadi.
     3. *Mendaftarkan App Registration (untuk Entra ID):* di Microsoft Entra Admin Center, buat App Registration baru, catat `Tenant ID` dan `Client ID`, lalu buat `Client Secret`.
     4. *Memberikan izin Graph API minimum:* tambahkan Application Permissions `User.ReadWrite.All` (atau `User-LifeCycleInfo.ReadWrite.All` sesuai kebutuhan disable/delete user) dan lakukan *Admin Consent*.
     5. *Memetakan operasi adapter:* uji dua operasi inti pada tenant dummy sebelum dihubungkan ke aplikasi, yaitu `POST /v1.0/users` (create user + force password change) saat onboarding dan `PATCH /v1.0/users/{id}` (`accountEnabled: false`) + `revokeSignInSessions` saat offboarding.
     6. *Menyambungkan ke Onboarder:* pasang adapter `MICROSOFT_ADP` pada registry connector tanpa mengubah alur HR, template role, ataupun struktur Access Ledger.
3. **Peningkatan Mode API untuk Layanan Infra:** mengganti mode `MANUAL_TASK` menjadi `AUTO_API` pada panel mail di balik Roundcube (sesuai server yang dipakai, mis. cPanel/Zimbra/Mailcow), OutSystems LifeTime API, dan FortiGate REST API setelah akses API internal siap.
4. **Upgrade Google Drive ke Google Workspace (Opsional):** jika folder perusahaan kelak dipindahkan ke Google Workspace berbayar, menambahkan adapter autentikasi Service Account + Shared Drives tanpa mengubah logika Access Ledger.
5. **Perubahan Akses Saat Aktif (`ACTIVE`) & HRIS Webhook Adapters:** dukungan mutasi divisi/role atau tambah/cabut akses per item saat karyawan masih aktif, serta adapter parser HRIS spesifik dan isolasi multi-tenant penuh.

---

## 7. Apa yang Diserahkan ke Implementer / Tahap Perencanaan Teknis

Hal-hal berikut sengaja tidak dikunci di dokumen desain ini dan menjadi tanggung jawab builder pada tahap `technical-spec`, `api-spec`, dan `writing-plans`:
- Pemilihan detail library dalam ekosistem TypeScript (misalnya ORM Drizzle atau Prisma, library validasi Zod, library UI/komponen React, serta driver SMTP).
- Skema tabel SQL detail, indeks query (termasuk partial unique index untuk `external_subject_key` non-`OFFBOARDED`), dan mekanisme migrasi/seed database.
- Struktur folder modul detail, definisi *interface* Port/Adapter per layanan, serta daftar test unit, test kontrak fake-adapter, dan e2e smoke flow.
- Rancangan visual UI detail selama tetap memenuhi alur di Bagian 5.
