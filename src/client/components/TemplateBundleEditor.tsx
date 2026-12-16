import type {
  DriveFolderConfig,
  PmTargetConfig,
  SopLinkConfig,
} from "../lib/types.ts";

interface TemplateBundleEditorProps {
  driveFolders: DriveFolderConfig[];
  pmTargets: PmTargetConfig[];
  sopLinks: SopLinkConfig[];
  onChangeDriveFolders: (next: DriveFolderConfig[]) => void;
  onChangePmTargets: (next: PmTargetConfig[]) => void;
  onChangeSopLinks: (next: SopLinkConfig[]) => void;
}

export function TemplateBundleEditor({
  driveFolders,
  pmTargets,
  sopLinks,
  onChangeDriveFolders,
  onChangePmTargets,
  onChangeSopLinks,
}: TemplateBundleEditorProps) {
  function updateDrive(index: number, patch: Partial<DriveFolderConfig>): void {
    onChangeDriveFolders(
      driveFolders.map((item, idx) =>
        idx === index ? { ...item, ...patch } : item,
      ),
    );
  }

  function updatePm(index: number, patch: Partial<PmTargetConfig>): void {
    onChangePmTargets(
      pmTargets.map((item, idx) =>
        idx === index ? { ...item, ...patch } : item,
      ),
    );
  }

  function updateSop(index: number, patch: Partial<SopLinkConfig>): void {
    onChangeSopLinks(
      sopLinks.map((item, idx) =>
        idx === index ? { ...item, ...patch } : item,
      ),
    );
  }

  return (
    <div className="stack">
      <div className="subcard stack">
        <div className="panel-header">
          <strong>Folder Google Drive ({driveFolders.length})</strong>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() =>
              onChangeDriveFolders([
                ...driveFolders,
                {
                  folderId: "",
                  label: "",
                  category: "SOP",
                  permissionRole: "reader",
                },
              ])
            }
          >
            Tambah Folder Drive
          </button>
        </div>
        {driveFolders.map((folder, index) => (
          <div className="grid-2" key={`drive-${index}`}>
            <input
              aria-label={`ID Folder Drive ${index + 1}`}
              placeholder="Folder ID"
              value={folder.folderId}
              onChange={(e) => updateDrive(index, { folderId: e.target.value })}
            />
            <input
              aria-label={`Label Folder Drive ${index + 1}`}
              placeholder="Label folder"
              value={folder.label}
              onChange={(e) => updateDrive(index, { label: e.target.value })}
            />
            <select
              aria-label={`Kategori Folder ${index + 1}`}
              value={folder.category}
              onChange={(e) =>
                updateDrive(index, {
                  category: e.target.value === "WORK" ? "WORK" : "SOP",
                })
              }
            >
              <option value="WORK">WORK (Folder Kerja)</option>
              <option value="SOP">SOP (Folder SOP)</option>
            </select>
            <div className="row-actions">
              <select
                aria-label={`Izin Folder ${index + 1}`}
                value={folder.permissionRole}
                onChange={(e) =>
                  updateDrive(index, {
                    permissionRole:
                      e.target.value === "writer" ? "writer" : "reader",
                  })
                }
              >
                <option value="reader">reader</option>
                <option value="writer">writer</option>
              </select>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() =>
                  onChangeDriveFolders(
                    driveFolders.filter((_, idx) => idx !== index),
                  )
                }
              >
                Hapus
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="subcard stack">
        <div className="panel-header">
          <strong>Target Project Management ({pmTargets.length})</strong>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() =>
              onChangePmTargets([...pmTargets, { workspace: "", project: "" }])
            }
          >
            Tambah Target PM
          </button>
        </div>
        {pmTargets.map((target, index) => (
          <div className="grid-2" key={`pm-${index}`}>
            <input
              aria-label={`Workspace PM ${index + 1}`}
              placeholder="Workspace (contoh: Engineering)"
              value={target.workspace}
              onChange={(e) => updatePm(index, { workspace: e.target.value })}
            />
            <div className="row-actions">
              <input
                aria-label={`Project PM ${index + 1}`}
                placeholder="Project"
                value={target.project}
                onChange={(e) => updatePm(index, { project: e.target.value })}
              />
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() =>
                  onChangePmTargets(pmTargets.filter((_, idx) => idx !== index))
                }
              >
                Hapus
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="subcard stack">
        <div className="panel-header">
          <strong>Tautan Dokumen SOP ({sopLinks.length})</strong>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() =>
              onChangeSopLinks([
                ...sopLinks,
                { title: "", url: "", kind: "DRIVE" },
              ])
            }
          >
            Tambah Tautan SOP
          </button>
        </div>
        {sopLinks.map((link, index) => (
          <div className="grid-2" key={`sop-${index}`}>
            <input
              aria-label={`Judul SOP ${index + 1}`}
              placeholder="Judul SOP"
              value={link.title}
              onChange={(e) => updateSop(index, { title: e.target.value })}
            />
            <input
              aria-label={`URL SOP ${index + 1}`}
              placeholder="https://..."
              value={link.url}
              onChange={(e) => updateSop(index, { url: e.target.value })}
            />
            <div className="row-actions">
              <select
                aria-label={`Jenis SOP ${index + 1}`}
                value={link.kind}
                onChange={(e) => {
                  const val = e.target.value;
                  if (
                    val === "DRIVE" ||
                    val === "PPT" ||
                    val === "DOCS" ||
                    val === "OTHER"
                  ) {
                    updateSop(index, { kind: val });
                  }
                }}
              >
                <option value="DRIVE">DRIVE</option>
                <option value="PPT">PPT</option>
                <option value="DOCS">DOCS</option>
                <option value="OTHER">OTHER</option>
              </select>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() =>
                  onChangeSopLinks(sopLinks.filter((_, idx) => idx !== index))
                }
              >
                Hapus
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
