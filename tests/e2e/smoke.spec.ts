import { expect, test, type Page } from "@playwright/test";

const SEED_PASSWORD = "Onboarder123!";
const EMPLOYEE_NAME = "Budi Santoso";
const COMPANY_EMAIL = "budi.santoso@example.com";

async function loginAs(page: Page, email: string): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Email Kerja").fill(email);
  await page.getByLabel("Kata Sandi").fill(SEED_PASSWORD);
  await page.getByRole("button", { name: "Masuk ke Portal" }).click();
  await expect(page.getByRole("button", { name: "Keluar" })).toBeVisible();
}

async function logout(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Keluar" }).click();
  await expect(
    page.getByRole("button", { name: "Masuk ke Portal" }),
  ).toBeVisible();
}

async function completeProvisionCard(
  page: Page,
  providerLabel: string,
  companyEmail?: string,
): Promise<void> {
  const card = page.locator("article").filter({ hasText: providerLabel });
  await expect(card).toHaveCount(1);
  if (companyEmail) {
    await card
      .getByLabel("Email Perusahaan (Wajib untuk Tahap 2)")
      .fill(companyEmail);
  }
  await card
    .getByLabel("Catatan Bukti Penyelesaian (Opsional)")
    .fill(`Selesai: ${providerLabel}`);
  await card
    .getByRole("button", { name: "Tandai Selesai Provisioning" })
    .click();
  await expect(card).toHaveCount(0);
}

async function completeRevocationCard(
  page: Page,
  providerLabel: string,
): Promise<void> {
  const card = page.locator("article").filter({ hasText: providerLabel });
  await expect(card).toHaveCount(1);
  await card
    .getByLabel("Catatan Bukti Penyelesaian (Opsional)")
    .fill(`Dicabut: ${providerLabel}`);
  await card
    .getByRole("button", { name: "Konfirmasi Pencabutan Selesai" })
    .click();
  await expect(card).toHaveCount(0);
}

test("full onboarding -> Stage 2 -> batch offboarding -> 100% revocation flow", async ({
  page,
  request,
}) => {
  const resetRes = await request.post("/admin/reset-state", {
    data: { seed: "qa" },
  });
  expect(resetRes.status()).toBe(200);

  // 1. HR submits onboarding for TECH / DEV-BE
  await loginAs(page, "hr@example.com");
  await page.getByRole("button", { name: "Request Onboarding" }).click();
  await page.locator("#onb-template").selectOption("TECH::DEV-BE");
  await page.locator("#onb-fullname").fill(EMPLOYEE_NAME);
  await page.locator("#onb-nik").fill("EMP-2026-099");
  await page.locator("#onb-personal-email").fill("budi.santoso@contoh.com");
  await page.locator("#onb-google-email").fill("budi.santoso@gmail.com");
  await page.locator("#onb-github").fill("budisantoso");
  await page.getByRole("button", { name: "Ajukan Onboarding" }).click();

  await expect(
    page.getByText(
      /Permintaan onboarding untuk Budi Santoso berhasil dicatat \(7 item akses\)/,
    ),
  ).toBeVisible();
  const detailPanel = page.getByRole("region", {
    name: "Detail Episode Subjek",
  });
  await expect(detailPanel).toContainText("Onboarding Tahap 1");

  // 2. Infra completes MAIL_ROUNDCUBE -> Stage 2 AUTO_API runs -> completes remaining manual tasks -> ACTIVE
  await logout(page);
  await loginAs(page, "infra@example.com");
  await expect(
    page.getByRole("heading", { name: "Antrean Tugas Infra (3 Terbuka)" }),
  ).toBeVisible();

  await completeProvisionCard(
    page,
    "Email Perusahaan (Roundcube)",
    COMPANY_EMAIL,
  );
  await expect(
    page.locator("article").filter({ hasText: "Project Management Tool" }),
  ).toHaveCount(1);

  await completeProvisionCard(page, "Akun OutSystems");
  await completeProvisionCard(page, "VPN FortiGate");
  await completeProvisionCard(page, "Project Management Tool");

  await expect(
    page.getByRole("heading", { name: "Antrean Tugas Infra (0 Terbuka)" }),
  ).toBeVisible();
  await expect(
    page.getByText("Tidak ada tugas Infra yang terbuka pada filter ini."),
  ).toBeVisible();

  // 3. HR verifies ACTIVE status, previews & confirms immediate batch offboard
  await logout(page);
  await loginAs(page, "hr@example.com");
  await page.getByRole("button", { name: "Request Onboarding" }).click();
  const subjectRow = page
    .locator("tbody tr")
    .filter({ hasText: EMPLOYEE_NAME });
  await expect(subjectRow).toContainText(COMPANY_EMAIL);
  await expect(subjectRow).toContainText("Aktif");

  await subjectRow.getByRole("button", { name: "Lihat Detail" }).click();
  await expect(detailPanel).toContainText("Aktif");
  for (const provider of [
    "GitHub Organization",
    "Google Drive",
    "Email SOP & Panduan",
  ]) {
    const row = detailPanel.locator("tbody tr").filter({ hasText: provider });
    await expect(row).toContainText("Aktif / Terbuka");
  }

  await page
    .getByRole("button", { name: "Offboarding Satuan & Batch" })
    .click();
  await page.locator("#off-batch-lines").fill(EMPLOYEE_NAME);
  await page.getByRole("button", { name: "Pratinjau Pencocokan" }).click();

  await expect(
    page.getByRole("heading", { name: "Hasil Pratinjau Pencocokan Batch" }),
  ).toBeVisible();
  await expect(
    page.locator("tbody tr").filter({ hasText: EMPLOYEE_NAME }),
  ).toContainText("Cocok");

  await page
    .getByRole("button", { name: "Lanjutkan ke Konfirmasi (1 Karyawan)" })
    .click();
  await expect(
    page.getByRole("region", { name: "Konfirmasi Batch" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Konfirmasi dan Eksekusi Offboarding Batch" })
    .click();
  await expect(
    page.getByText("Offboarding batch untuk 1 karyawan berhasil diajukan."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Monitoring Offboarding" }).click();
  const inProgressRow = page
    .locator("tbody tr")
    .filter({ hasText: EMPLOYEE_NAME });
  await expect(inProgressRow).toContainText("3/3 Dicabut");
  await expect(inProgressRow).toContainText("0/4 Selesai");

  // 4. Infra confirms manual revocations -> OFFBOARDED with 100% REVOKED entries
  await logout(page);
  await loginAs(page, "infra@example.com");
  await expect(
    page.getByRole("heading", { name: "Antrean Tugas Infra (4 Terbuka)" }),
  ).toBeVisible();

  await completeRevocationCard(page, "Email Perusahaan (Roundcube)");
  await completeRevocationCard(page, "Akun OutSystems");
  await completeRevocationCard(page, "VPN FortiGate");
  await completeRevocationCard(page, "Project Management Tool");

  await expect(
    page.getByRole("heading", { name: "Antrean Tugas Infra (0 Terbuka)" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Monitoring Offboarding" }).click();
  await expect(
    page.getByRole("heading", { name: "Riwayat Selesai Offboarding (1)" }),
  ).toBeVisible();
  const completedRow = page
    .locator("tbody tr")
    .filter({ hasText: EMPLOYEE_NAME });
  await expect(completedRow).toContainText("Selesai Offboarding");

  await completedRow.getByRole("button", { name: "Detail" }).click();
  await expect(detailPanel).toContainText("Selesai Offboarding");
  await expect(detailPanel).toContainText("Access Ledger (7 Item)");

  const ledgerTable = detailPanel.locator("table").first();
  const ledgerRows = ledgerTable.locator("tbody tr");
  await expect(ledgerRows).toHaveCount(7);
  for (let i = 0; i < 7; i += 1) {
    await expect(ledgerRows.nth(i)).toContainText("Sudah Dicabut");
  }
});
