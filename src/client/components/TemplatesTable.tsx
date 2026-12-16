import type { RoleTemplateRecord } from "../lib/types.ts";

interface TemplatesTableProps {
  templates: RoleTemplateRecord[];
  loading: boolean;
  onEdit: (tpl: RoleTemplateRecord) => void;
  onDelete: (tpl: RoleTemplateRecord) => void;
}

export function TemplatesTable({
  templates,
  loading,
  onEdit,
  onDelete,
}: TemplatesTableProps) {
  return (
    <section className="panel stack">
      <h3>Daftar Template Tersimpan ({templates.length})</h3>
      {loading ? (
        <p className="field-hint">Memuat template...</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Divisi / Role</th>
                <th>Nama Tampilan</th>
                <th>Layanan</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {templates.map((tpl) => (
                <tr key={tpl.id}>
                  <td>
                    <strong>
                      {tpl.division} / {tpl.roleCode}
                    </strong>
                  </td>
                  <td>{tpl.displayName}</td>
                  <td>{tpl.requiredAccounts.length} layanan</td>
                  <td>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => onEdit(tpl)}
                      >
                        Ubah
                      </button>
                      <button
                        type="button"
                        className="btn-danger btn-sm"
                        onClick={() => onDelete(tpl)}
                      >
                        Hapus
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
