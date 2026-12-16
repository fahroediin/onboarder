import nodemailer from "nodemailer";
import {
  type SmtpTransport,
  type SmtpTransportFactory,
  type SmtpTransportOptions,
} from "../connectors/adapters/sop-email.adapter.ts";
import type {
  ConnectorsService,
  DecryptedConnectorConfig,
} from "../connectors/connectors.service.ts";
import { readFiniteNumber, readNonEmptyString } from "../connectors/port.ts";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
} from "./offboarding.repo.types.ts";

export interface SlaReminderPayload {
  organizationId: string;
  subject: AccessSubjectRecord;
  pendingEntries: AccessLedgerEntryRecord[];
  recipients: string[];
  offboardEffectiveAt: Date;
  slaHours: number;
  now: Date;
}

export interface SlaNotifier {
  sendSlaReminder(payload: SlaReminderPayload): Promise<boolean>;
}

export interface SmtpSlaNotifierDeps {
  connectorsService: Pick<ConnectorsService, "getDecryptedConnectorConfig">;
  createTransport?: SmtpTransportFactory;
}

function defaultTransportFactory(options: SmtpTransportOptions): SmtpTransport {
  return nodemailer.createTransport({
    host: options.host,
    port: options.port,
    secure: options.secure,
    ...(options.auth ? { auth: options.auth } : {}),
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resolveSmtpSettings(
  connectorConfig: DecryptedConnectorConfig | null,
): {
  host: string;
  port: number;
  secure: boolean;
  from: string;
  fromEmail: string;
  auth?: { user: string; pass: string };
} {
  const publicCfg = connectorConfig?.config.publicConfig ?? {};
  const secrets = connectorConfig?.secrets ?? {};
  const host = readNonEmptyString(publicCfg, "smtpHost") ?? "mail.example.com";
  const port = readFiniteNumber(publicCfg, "smtpPort") ?? 587;
  const secure =
    typeof publicCfg["smtpSecure"] === "boolean"
      ? publicCfg["smtpSecure"]
      : port === 465;
  const fromEmail =
    readNonEmptyString(publicCfg, "fromEmail") ?? "onboarding@example.com";
  const fromName = readNonEmptyString(publicCfg, "fromName") ?? "Onboarder";
  const user = readNonEmptyString(publicCfg, "smtpUser") ?? fromEmail;
  const pass = secrets["smtpPass"] ?? secrets["apiToken"];

  return {
    host,
    port,
    secure,
    from: `${fromName} <${fromEmail}>`,
    fromEmail,
    ...(pass ? { auth: { user, pass } } : {}),
  };
}

/**
 * Builds the Indonesian SLA escalation email body for overdue offboarding revocations.
 */
export function buildIndonesianSlaReminderEmail(payload: SlaReminderPayload): {
  subject: string;
  text: string;
  html: string;
} {
  const { subject, pendingEntries, offboardEffectiveAt, slaHours } = payload;
  const effectiveLabel = offboardEffectiveAt.toISOString();
  const emailSubject = `[Peringatan SLA Offboarding] Pencabutan Akses Melewati Batas ${slaHours} Jam: ${subject.fullName}`;

  const textItems =
    pendingEntries.length > 0
      ? pendingEntries
          .map(
            (e) =>
              `- ${e.provider} (${e.executionMode}, status: ${e.status}, target: ${e.targetResource})`,
          )
          .join("\n")
      : "- Tidak ada entri tertunda tercatat.";

  const htmlItems =
    pendingEntries.length > 0
      ? `<ul>${pendingEntries
          .map(
            (e) =>
              `<li><strong>${escapeHtml(e.provider)}</strong> (${escapeHtml(e.executionMode)}, status: ${escapeHtml(e.status)}, target: ${escapeHtml(e.targetResource)})</li>`,
          )
          .join("")}</ul>`
      : "<p>Tidak ada entri tertunda tercatat.</p>";

  const text = [
    "Halo Tim Infra & Admin,",
    "",
    `Proses offboarding untuk ${subject.fullName} telah melewati batas SLA ${slaHours} jam.`,
    "",
    `Divisi: ${subject.division}`,
    `Peran: ${subject.roleCode}`,
    `Email Perusahaan: ${subject.companyEmail ?? "-"}`,
    `Waktu Efektif Offboarding: ${effectiveLabel}`,
    "",
    "Daftar akses yang belum selesai dicabut:",
    textItems,
    "",
    "Mohon segera menyelesaikan pencabutan akses melalui portal Onboarder.",
    "",
    "Sistem Onboarder",
  ].join("\n");

  const html = [
    "<p>Halo <strong>Tim Infra &amp; Admin</strong>,</p>",
    `<p>Proses offboarding untuk <strong>${escapeHtml(subject.fullName)}</strong> telah melewati batas SLA ${slaHours} jam.</p>`,
    `<p><strong>Divisi:</strong> ${escapeHtml(subject.division)}<br/><strong>Peran:</strong> ${escapeHtml(subject.roleCode)}<br/><strong>Email Perusahaan:</strong> ${escapeHtml(subject.companyEmail ?? "-")}<br/><strong>Waktu Efektif Offboarding:</strong> ${escapeHtml(effectiveLabel)}</p>`,
    "<p><strong>Daftar akses yang belum selesai dicabut:</strong></p>",
    htmlItems,
    "<p>Mohon segera menyelesaikan pencabutan akses melalui portal Onboarder.</p>",
    "<p>Sistem Onboarder</p>",
  ].join("");

  return { subject: emailSubject, text, html };
}

/**
 * Creates an SMTP-backed SLA notifier using the organization's `SOP_EMAIL` connector settings.
 */
export function createSmtpSlaNotifier(deps: SmtpSlaNotifierDeps): SlaNotifier {
  const createTransport = deps.createTransport ?? defaultTransportFactory;

  return {
    async sendSlaReminder(payload: SlaReminderPayload): Promise<boolean> {
      const config = await deps.connectorsService.getDecryptedConnectorConfig(
        payload.organizationId,
        "SOP_EMAIL",
      );
      if (config && !config.config.isEnabled) {
        return false;
      }
      if (payload.recipients.length === 0) {
        return false;
      }

      const smtp = resolveSmtpSettings(config);
      const transport = createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: smtp.auth,
      });
      const email = buildIndonesianSlaReminderEmail(payload);

      await transport.sendMail({
        from: smtp.from,
        to: payload.recipients.join(", "),
        subject: email.subject,
        text: email.text,
        html: email.html,
      });
      return true;
    },
  };
}
