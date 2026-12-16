import type {
  DriveFolderConfig,
  PmTargetConfig,
  ProviderCode,
  SopLinkConfig,
} from "../shared/types.ts";

export interface SeedTemplateInput {
  division: string;
  roleCode: string;
  displayName: string;
  requiredAccounts: ProviderCode[];
  githubTeams: string[];
  driveFolders: DriveFolderConfig[];
  pmTargets: PmTargetConfig[];
  sopLinks: SopLinkConfig[];
  emailTemplateBody: string;
}

export const SAMPLE_TEMPLATES: SeedTemplateInput[] = [
  {
    division: "TECH",
    roleCode: "DEV-BE",
    displayName: "Backend Developer",
    requiredAccounts: [
      "MAIL_ROUNDCUBE",
      "OUTSYSTEMS",
      "FORTIGATE_VPN",
      "GITHUB_ORG",
      "GOOGLE_DRIVE",
      "PM_TOOL",
      "SOP_EMAIL",
    ],
    githubTeams: ["engineering", "backend-core"],
    driveFolders: [
      {
        folderId: "tech-work-folder",
        label: "Folder Kerja Engineering",
        category: "WORK",
        permissionRole: "writer",
      },
      {
        folderId: "tech-sop-folder",
        label: "SOP Divisi Tech",
        category: "SOP",
        permissionRole: "reader",
      },
    ],
    pmTargets: [{ workspace: "Engineering", project: "Core Platform" }],
    sopLinks: [
      {
        title: "SOP Engineering & Standar Git",
        url: "https://drive.google.com/drive/folders/tech-sop-folder",
        kind: "DRIVE",
      },
    ],
    emailTemplateBody:
      "Selamat bergabung. Berikut tautan SOP dan akses awal untuk peran Backend Developer.",
  },
  {
    division: "TECH",
    roleCode: "QA-ENG",
    displayName: "QA Engineer",
    requiredAccounts: [
      "MAIL_ROUNDCUBE",
      "FORTIGATE_VPN",
      "GITHUB_ORG",
      "GOOGLE_DRIVE",
      "PM_TOOL",
      "SOP_EMAIL",
    ],
    githubTeams: ["engineering", "qa-team"],
    driveFolders: [
      {
        folderId: "qa-sop-folder",
        label: "SOP QA & Pengujian",
        category: "SOP",
        permissionRole: "reader",
      },
    ],
    pmTargets: [{ workspace: "Engineering", project: "QA Releases" }],
    sopLinks: [
      {
        title: "Panduan QA & Release Checklist",
        url: "https://drive.google.com/drive/folders/qa-sop-folder",
        kind: "DOCS",
      },
    ],
    emailTemplateBody:
      "Selamat bergabung. Berikut panduan SOP QA dan akses ruang kerja Anda.",
  },
  {
    division: "OPS",
    roleCode: "HR-GENERALIST",
    displayName: "HR Generalist",
    requiredAccounts: [
      "MAIL_ROUNDCUBE",
      "GOOGLE_DRIVE",
      "PM_TOOL",
      "SOP_EMAIL",
    ],
    githubTeams: [],
    driveFolders: [
      {
        folderId: "hr-sop-folder",
        label: "SOP Operasional HR",
        category: "SOP",
        permissionRole: "reader",
      },
    ],
    pmTargets: [{ workspace: "Operations", project: "People Ops" }],
    sopLinks: [
      {
        title: "Buku Panduan Karyawan & Kebijakan HR",
        url: "https://drive.google.com/drive/folders/hr-sop-folder",
        kind: "PPT",
      },
    ],
    emailTemplateBody:
      "Selamat bergabung di tim HR. Berikut dokumen SOP dan kebijakan internal.",
  },
];
