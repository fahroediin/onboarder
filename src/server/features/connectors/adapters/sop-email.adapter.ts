import nodemailer from "nodemailer";
import {
  readFiniteNumber,
  readNonEmptyString,
  type ProvisioningAdapter,
  type ProvisionRequest,
  type ProvisionResult,
  type RevokeRequest,
  type RevokeResult,
} from "../port.ts";

export interface SmtpTransportOptions {
  host: string;
  port: number;
  secure: boolean;
  auth?: { user: string; pass: string };
}

export interface SmtpMailMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface SmtpTransport {
  sendMail(message: SmtpMailMessage): Promise<{ messageId?: string }>;
}

export type SmtpTransportFactory = (
  options: SmtpTransportOptions,
) => SmtpTransport;

export interface SopEmailAdapterDeps {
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

function buildIndonesianWelcomeEmail(ctx: ProvisionRequest): {
  subject: string;
  text: string;
  html: string;
} {
  const roleLabel = ctx.template?.displayName ?? ctx.subject.roleCode;
  const intro =
    ctx.template?.emailTemplateBody.trim() ||
    `Selamat bergabung pada divisi ${ctx.subject.division} sebagai ${roleLabel}.`;
  const links = ctx.template?.sopLinks ?? [];

  const textLinks =
    links.length > 0
      ? links.map((l) => `- [${l.kind}] ${l.title}: ${l.url}`).join("\n")
      : "- Belum ada tautan SOP tambahan.";
  const htmlLinks =
    links.length > 0
      ? `<ul>${links.map((l) => `<li><strong>[${escapeHtml(l.kind)}] ${escapeHtml(l.title)}</strong>: <a href="${escapeHtml(l.url)}">${escapeHtml(l.url)}</a></li>`).join("")}</ul>`
      : "<p>Belum ada tautan SOP tambahan.</p>";

  const subject = `Selamat Bergabung - Panduan & SOP ${roleLabel}`;
  const text = [
    `Halo ${ctx.subject.fullName},`,
    "",
    intro,
    "",
    `Divisi: ${ctx.subject.division}`,
    `Peran: ${roleLabel}`,
    "",
    "Daftar SOP & Panduan Kerja:",
    textLinks,
    "",
    "Salam hangat,",
    "Tim Onboarding",
  ].join("\n");

  const html = [
    `<p>Halo <strong>${escapeHtml(ctx.subject.fullName)}</strong>,</p>`,
    `<p>${escapeHtml(intro)}</p>`,
    `<p><strong>Divisi:</strong> ${escapeHtml(ctx.subject.division)}<br/><strong>Peran:</strong> ${escapeHtml(roleLabel)}</p>`,
    "<p><strong>Daftar SOP &amp; Panduan Kerja:</strong></p>",
    htmlLinks,
    "<p>Salam hangat,<br/>Tim Onboarding</p>",
  ].join("");

  return { subject, text, html };
}

function resolveSmtpSettings(ctx: ProvisionRequest): {
  host: string;
  port: number;
  secure: boolean;
  from: string;
  auth?: { user: string; pass: string };
} {
  const publicCfg = ctx.connectorConfig?.config.publicConfig ?? {};
  const secrets = ctx.connectorConfig?.secrets ?? {};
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
    ...(pass ? { auth: { user, pass } } : {}),
  };
}

/**
 * Creates the Indonesian SOP & welcome email adapter backed by Nodemailer SMTP (`mail.example.com`).
 */
export function createSopEmailAdapter(
  deps: SopEmailAdapterDeps = {},
): ProvisioningAdapter {
  const createTransport = deps.createTransport ?? defaultTransportFactory;

  return {
    async provision(ctx: ProvisionRequest): Promise<ProvisionResult> {
      if (ctx.connectorConfig && !ctx.connectorConfig.config.isEnabled) {
        return {
          mode: "AUTO_API",
          status: "FAILED",
          errorMessage: "SOP Email connector is disabled.",
        };
      }
      const recipient =
        ctx.subject.companyEmail?.trim() || ctx.subject.personalEmail?.trim();
      if (!recipient) {
        return {
          mode: "AUTO_API",
          status: "FAILED",
          errorMessage:
            "Missing recipient email address for SOP welcome email.",
        };
      }

      const smtp = resolveSmtpSettings(ctx);
      const transport = createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: smtp.auth,
      });
      const email = buildIndonesianWelcomeEmail(ctx);
      const info = await transport.sendMail({
        from: smtp.from,
        to: recipient,
        subject: email.subject,
        text: email.text,
        html: email.html,
      });

      return {
        mode: "AUTO_API",
        status: "PROVISIONED",
        externalIdentifier: info.messageId ?? recipient,
      };
    },

    async revoke(_ctx: RevokeRequest): Promise<RevokeResult> {
      return {
        mode: "AUTO_API",
        status: "REVOKED",
        evidenceNote:
          "SOP welcome email requires no revocation; Google Drive SOP permissions are revoked separately.",
      };
    },
  };
}
