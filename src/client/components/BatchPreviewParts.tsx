import type {
  BatchMatchItem,
  BatchMatchPreview,
  BatchMatchStatus,
} from "../lib/types.ts";
import { formatDateTimeId } from "../lib/ui-helpers.ts";

const MATCH_STATUS_BADGES: Record<
  BatchMatchStatus,
  { label: string; className: string }
> = {
  MATCHED: { label: "Cocok", className: "badge badge-success" },
  AMBIGUOUS: { label: "Ambigu (Pilih Manual)", className: "badge badge-warn" },
  NOT_FOUND: { label: "Tidak Ditemukan", className: "badge badge-danger" },
  ALREADY_OFFBOARDING: { label: "Sudah Offboarding", className: "badge" },
};

export function BatchSummaryBadges({
  summary,
}: {
  summary: BatchMatchPreview["summary"];
}) {
  return (
    <div className="row-actions">
      <span className="badge badge-info">Total: {summary.total}</span>
      <span className="badge badge-success">Cocok: {summary.matched}</span>
      {summary.ambiguous > 0 && (
        <span className="badge badge-warn">Ambigu: {summary.ambiguous}</span>
      )}
      {summary.notFound > 0 && (
        <span className="badge badge-danger">
          Tidak Ditemukan: {summary.notFound}
        </span>
      )}
      {summary.duplicates > 0 && (
        <span className="badge badge-danger">
          Duplikat: {summary.duplicates}
        </span>
      )}
    </div>
  );
}

function MatchedCandidateCell({
  item,
  selectedCandidateId,
  onSelectCandidate,
}: {
  item: BatchMatchItem;
  selectedCandidateId: string;
  onSelectCandidate: (index: number, subjectId: string) => void;
}) {
  if (item.matchStatus === "MATCHED" && item.matchedSubject) {
    return (
      <span>
        {item.matchedSubject.fullName} ({item.matchedSubject.division} /{" "}
        {item.matchedSubject.roleCode})
      </span>
    );
  }
  if (item.matchStatus === "AMBIGUOUS") {
    return (
      <select
        aria-label={`Pilih kandidat untuk ${item.query}`}
        value={selectedCandidateId}
        onChange={(e) => onSelectCandidate(item.index, e.target.value)}
      >
        <option value="">Pilih karyawan yang tepat...</option>
        {item.candidates.map((cand) => (
          <option key={cand.id} value={cand.id}>
            {cand.fullName} ({cand.division}/{cand.roleCode}
            {cand.companyEmail ? `, ${cand.companyEmail}` : ""})
          </option>
        ))}
      </select>
    );
  }
  return (
    <span className="field-hint">
      Perbaiki atau hapus baris ini dari daftar input.
    </span>
  );
}

export function BatchMatchRow({
  item,
  selectedCandidateId,
  onSelectCandidate,
}: {
  item: BatchMatchItem;
  selectedCandidateId: string;
  onSelectCandidate: (index: number, subjectId: string) => void;
}) {
  const badge = MATCH_STATUS_BADGES[item.matchStatus];
  return (
    <tr>
      <td>{item.query}</td>
      <td>
        {item.effectiveAt ? formatDateTimeId(item.effectiveAt) : "Seketika"}
      </td>
      <td>
        <span className={badge.className}>{badge.label}</span>
      </td>
      <td>
        <MatchedCandidateCell
          item={item}
          selectedCandidateId={selectedCandidateId}
          onSelectCandidate={onSelectCandidate}
        />
      </td>
    </tr>
  );
}
