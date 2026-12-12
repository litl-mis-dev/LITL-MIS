import { useCallback, useEffect, useMemo, useState } from "react";
import DashboardHeader from "../../components/officers/DashboardHeader.jsx";
import ConfirmationDialog from "../../components/officers/ConfirmationDialog.jsx";
import Spinner from "../../components/ui/Spinner.jsx";
import AuditRemarksDialog from "../../components/officers/AuditRemarksDialog.jsx";
import TablePagination from "../../components/ui/TablePagination.jsx";
import { usePagination } from "../../utils/usePagination.js";
import { getAuditDocument, listAudits, reviewAudit } from "../../services/financial.service.js";
import FileViewerModal from "../../components/ui/FileViewerModal.jsx";
import { EyeIcon } from "../../components/icons/ActionIcons.jsx";
import { mapDisbursementRow, mapReturnFundRow } from "../../utils/financialRecordRows.js";
import { viewDisbursementCertificate } from "../../utils/downloadDisbursementCertificate.js";
import { viewReturnFundCertificate } from "../../utils/downloadReturnFundCertificate.js";

// The audited disbursement's or return fund's certificate, as a PDF Blob.
async function loadAuditCertificate(auditId) {
  const { kind, record } = await getAuditDocument(auditId);
  return kind === "disbursement"
    ? viewDisbursementCertificate(mapDisbursementRow(record))
    : viewReturnFundCertificate(mapReturnFundRow(record));
}
import { useRole } from "../../utils/useRole.js";
import EditHistory from "../../components/ui/EditHistory.jsx";
import LastEdited from "../../components/ui/LastEdited.jsx";
import { LIMITS } from "../../utils/fieldLimits.js";
import * as dates from "../../utils/dates";

const STATUS_OPTIONS = ["PENDING", "REVIEW", "FOR_CLARIFICATION", "CLEARED"];
const FILTERS = ["All", ...STATUS_OPTIONS];

const STATUS_LABELS = {
  PENDING: "Pending",
  REVIEW: "Review",
  FOR_CLARIFICATION: "For Clarification",
  CLEARED: "Cleared",
};

function formatCurrency(value) {
  return `PHP ${Number(value || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDate(value) {
  if (!value) return "N/A";

  return dates.formatDate(value);
}

function statusClass(status) {
  return STATUS_LABELS[status].toLowerCase().replace(/\s+/g, "-");
}

function mapAuditRecord(audit) {
  const isDisbursement = Boolean(audit.disbursement);
  const source = isDisbursement ? audit.disbursement : audit.returnFund;
  const activity = isDisbursement
    ? source?.titleOfActivities || source?.purposeOfFund || "Disbursement record"
    : source?.disbursement?.titleOfActivities || source?.disbursement?.purposeOfFund || "Returned fund record";
  const preparedBy = isDisbursement
    ? source?.disbursedBy || "Finance"
    : source?.refundedBy || source?.receivedFrom || "Finance";

  return {
    id: audit.id,
    // The latest change (summary, who, when); records reviewed before history
    // was kept show their reviewer instead.
    lastEdit: audit.lastEdit ?? (audit.reviewedBy && audit.reviewedAt ? {
      name: [audit.reviewedBy.member?.firstName, audit.reviewedBy.member?.lastName].filter(Boolean).join(" ") || `Officer #${audit.reviewedBy.id}`,
      at: audit.reviewedAt,
    } : null),
    // Follows the record it reviews: DIS-… → AUD-DIS-…, RET-… → AUD-RET-….
    displayId: source?.reference ? `AUD-${source.reference}` : "",
    date: source?.createdAt,
    reference: source?.reference,
    item: activity,
    category: isDisbursement ? "Disbursement" : "Return Fund",
    sourceType: isDisbursement ? "DISBURSEMENT" : "RETURN_FUND",
    amount: Number(source?.amount || 0),
    preparedBy,
    status: audit.status,
    remarks: audit.remarks,
    reviewedBy: audit.reviewedBy,
    reviewedAt: audit.reviewedAt,
  };
}

export default function Audit() {
  const { canAuditFinancials } = useRole();
  const [audits, setAudits] = useState([]);
  const [activeFilter, setActiveFilter] = useState("All");
  const [searchTerm, setSearchTerm] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actioningId, setActioningId] = useState(null);
  // The audit record whose certificate is open for reading.
  const [viewingItem, setViewingItem] = useState(null);
  const loadViewingCertificate = useCallback(() => loadAuditCertificate(viewingItem.id), [viewingItem]);
  const [pendingClear, setPendingClear] = useState(null);
  const [pendingReview, setPendingReview] = useState(null);
  const [schoolYear, setSchoolYear] = useState(null);

  const fetchAuditItems = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const data = await listAudits();
      setAudits(data.audits || []);
      setSchoolYear(data.schoolYear || null);
    } catch {
      setError("Failed to load automated audit records. Please refresh.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    listAudits().then((data) => {
      if (cancelled) return;
      setAudits(data.audits || []);
      setSchoolYear(data.schoolYear || null);
    }).catch(() => {
      if (!cancelled) setError("Failed to load automated audit records. Please refresh.");
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  const items = useMemo(() => audits.map(mapAuditRecord), [audits]);

  const filteredItems = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();

    return items.filter((item) => {
      const matchesFilter = activeFilter === "All" || item.status === activeFilter;
      const matchesSearch =
        !term ||
        [item.displayId, item.reference, item.item, item.category, item.preparedBy]
          .join(" ")
          .toLowerCase()
          .includes(term);

      return matchesFilter && matchesSearch;
    });
  }, [activeFilter, items, searchTerm]);
  // 10 per page, numbered on across pages; a new search or filter starts at page 1.
  const pager = usePagination(filteredItems, { resetKey: `${activeFilter}|${searchTerm}` });

  const totals = useMemo(() => {
    const pending = items.filter((item) => item.status === "PENDING").length;
    const review = items.filter(
      (item) => item.status === "REVIEW" || item.status === "FOR_CLARIFICATION",
    ).length;
    const cleared = items.filter((item) => item.status === "CLEARED").length;
    const clearedItems = items.filter((item) => item.status === "CLEARED");
    const auditedDisbursedAmount = clearedItems
      .filter((item) => item.sourceType === "DISBURSEMENT")
      .reduce((sum, item) => sum + item.amount, 0);
    const auditedReturnFundAmount = clearedItems
      .filter((item) => item.sourceType === "RETURN_FUND")
      .reduce((sum, item) => sum + item.amount, 0);

    return { pending, review, cleared, auditedDisbursedAmount, auditedReturnFundAmount };
  }, [items]);

  async function handleStatusChange(id, status, remarks) {
    if (!canAuditFinancials || actioningId !== null) return;

    setActioningId(id);
    setError("");
    try {
      const result = await reviewAudit(id, status, remarks);
      setAudits((current) => current.map((audit) => audit.id === id ? result.audit : audit));
      return true;
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to update the audit record.");
      return false;
    } finally {
      setActioningId(null);
    }
  }

  function requestStatusChange(item, status) {
    if (!canAuditFinancials || actioningId !== null || pendingClear || pendingReview || item.status === "CLEARED") return;
    if (status === "CLEARED") {
      setPendingClear(item);
      return;
    }
    if (status === "FOR_CLARIFICATION") {
      setError("");
      setPendingReview(item);
      return;
    }
    handleStatusChange(item.id, status);
  }

  return (
    <>
      <DashboardHeader page="audit" />

      <section className="audit-summary" aria-label="Audit summary">
        <div className="card audit-summary__card">
          <div className="audit-summary__top">
            <span className="audit-summary__label">Pending</span>
            <span className="audit-status audit-status--pending">Queue</span>
          </div>
          <strong className="audit-summary__value">{totals.pending}</strong>
          <p>Auto-added records waiting for Auditor review.</p>
        </div>
        <div className="card audit-summary__card">
          <div className="audit-summary__top">
            <span className="audit-summary__label">Under Review</span>
            <span className="audit-status audit-status--review">Active</span>
          </div>
          <strong className="audit-summary__value">{totals.review}</strong>
          <p>Items being verified or clarified.</p>
        </div>
        <div className="card audit-summary__card">
          <div className="audit-summary__top">
            <span className="audit-summary__label">Cleared</span>
            <span className="audit-status audit-status--cleared">Certified</span>
          </div>
          <strong className="audit-summary__value">{totals.cleared}</strong>
          <p>Transactions marked legitimate and correct.</p>
        </div>
        <div className="card audit-summary__card">
          <div className="audit-summary__top">
            <span className="audit-summary__label">Audited Disbursed</span>
            <span className="audit-status audit-status--on-track">Disbursed</span>
          </div>
          <strong className="audit-summary__value">
            {formatCurrency(totals.auditedDisbursedAmount)}
          </strong>
          <p>Total cleared disbursement amount.</p>
        </div>
        <div className="card audit-summary__card">
          <div className="audit-summary__top">
            <span className="audit-summary__label">Audited Return Fund</span>
            <span className="audit-status audit-status--on-track">Returned</span>
          </div>
          <strong className="audit-summary__value">
            {formatCurrency(totals.auditedReturnFundAmount)}
          </strong>
          <p>Total cleared return fund amount.</p>
        </div>
      </section>

      <section className="audit-grid">
        <div className="card audit-review-card">
          {/* The title and its toolbar share one row; the description runs
              under both, so it no longer squeezes the filter onto a second
              line. A narrow window moves the toolbar under the title. */}
          <div className="card__header audit-review-card__header">
            <div>
              <h2 className="card__title">Automated Audit Review</h2>
              {schoolYear && <p className="card__sub">Academic Year {schoolYear}</p>}
            </div>
            <div className="audit-toolbar">
              <div className="audit-toolbar__actions">
                <button type="button" className="btn btn--outline btn--sm" disabled={loading || actioningId !== null || Boolean(pendingReview)} aria-busy={loading} onClick={fetchAuditItems}>Refresh</button>
                <label className="member-search">
                  <span className="sr-only">Search audit records</span>
                  <input
                    type="search" maxLength={LIMITS.search}
                    value={searchTerm}
                    onChange={(event) => setSearchTerm(event.target.value)}
                    placeholder="Search records"
                    aria-label="Search audit records"
                  />
                </label>
              </div>
              <div className="audit-filter" aria-label="Filter audit records by status">
                {FILTERS.map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    className={`audit-filter__button${
                      activeFilter === filter ? " audit-filter__button--active" : ""
                    }`}
                    onClick={() => setActiveFilter(filter)}
                  >
                    {filter === "All" ? "All" : STATUS_LABELS[filter]}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <p className="card__sub audit-review-card__description">
            Disbursement and return fund records are listed here automatically for Auditor
            review.
          </p>

          {error &&<p className="settings-message settings-message--error" role="alert">{error}</p>}
          <div className="table-wrapper">
            <table className="data-table audit-table">
              <thead>
                <tr>
                  <th className="data-table__number">No.</th>
                  <th>Audit ID</th>
                  <th>Date</th>
                  <th>Reference</th>
                  <th>Item</th>
                  <th>Source</th>
                  <th className="data-table__money">Amount</th>
                  <th>Prepared By</th>
                  <th>Status</th>
                  <th>Review Details</th>
                  {canAuditFinancials && <th>Action</th>}
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr>
                    <td colSpan={canAuditFinancials ? 11 : 10} className="data-table__empty">
                      Loading automated audit records…
                    </td>
                  </tr>
                )}
                {!loading &&
                  pager.pageRows.map((item, index) => (
                    <tr key={item.id}>
                      <td className="data-table__number">{pager.rowNumber(index)}</td>
                      <td className="data-table__nowrap">{item.displayId}</td>
                      <td className="data-table__nowrap">{formatDate(item.date)}</td>
                      <td className="data-table__nowrap">
                        <span className="audit-reference">
                          {item.reference}
                          <button type="button" className="audit-reference__view" onClick={() => setViewingItem(item)}
                            aria-label={`View ${item.reference} certificate`} title="View certificate">
                            <EyeIcon className="h-4 w-4" />
                          </button>
                        </span>
                      </td>
                      <td className="audit-table__item">{item.item}</td>
                      <td>{item.category}</td>
                      <td className="data-table__money">{formatCurrency(item.amount)}</td>
                      <td>{item.preparedBy}</td>
                      <td>
                        <span className={`audit-status audit-status--${statusClass(item.status)}`}>
                          {STATUS_LABELS[item.status]}
                        </span>
                      </td>
                      <td className="audit-review-details">
                        {item.remarks && <p>{item.remarks}</p>}
                        <LastEdited edit={item.lastEdit} empty="" />
                        {item.lastEdit && (
                          <EditHistory type="audit" id={item.id} variant="link"
                            refreshKey={`${item.status}|${item.remarks}|${item.reviewedAt}`} title={`Edit history · ${item.displayId}`} />
                        )}
                      </td>
                      {canAuditFinancials && (
                        <td>
                          <div className="audit-table__actions">
                            {item.status === "CLEARED" ? (
                              <span className="audit-status" title="Cleared records cannot be changed">Locked</span>
                            ) : (
                            <label className="audit-status-select" aria-busy={actioningId === item.id}>
                              <span className="sr-only">Update status for {item.displayId}</span>
                              <select
                                value={item.status}
                                disabled={actioningId !== null || pendingClear !== null || pendingReview !== null}
                                onChange={(event) => requestStatusChange(item, event.target.value)}
                              >
                                {STATUS_OPTIONS.map((status) => (
                                  <option key={status} value={status}>
                                    {STATUS_LABELS[status]}
                                  </option>
                                ))}
                              </select>
                              {actioningId === item.id && <Spinner className="ml-2 text-(--primary)" />}
                            </label>
                            )}
                            {item.status === "FOR_CLARIFICATION" && <button
                              type="button" className="btn btn--outline btn--sm"
                              disabled={actioningId !== null || pendingReview !== null || pendingClear !== null}
                              onClick={() => { setError(""); setPendingReview(item); }}
                            >Edit Remarks</button>}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                {!loading && filteredItems.length === 0 && (
                  <tr>
                    <td colSpan={canAuditFinancials ? 11 : 10} className="data-table__empty">
                      {error || "No automated audit records match your search or filter."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {!loading && <TablePagination {...pager} onPageChange={pager.setPage} label="Audit records" />}
        </div>
      </section>
      {viewingItem && (
        <FileViewerModal eyebrow="Certificate" title={viewingItem.reference} load={loadViewingCertificate} onClose={() => setViewingItem(null)} />
      )}
      {pendingReview && <AuditRemarksDialog
        item={pendingReview}
        busy={actioningId !== null}
        error={error}
        onCancel={() => setPendingReview(null)}
        onSave={async (remarks) => {
          if (await handleStatusChange(pendingReview.id, "FOR_CLARIFICATION", remarks)) setPendingReview(null);
        }}
      />}
      {/* ConfirmationDialog renders into <body> above any open modal. */}
      {pendingClear && (
        <ConfirmationDialog
          isOpen
          title="Clear audit record?"
          message={`Mark ${pendingClear.displayId} as Cleared? This will lock the record and prevent further changes.`}
          confirmLabel="Confirm Cleared"
          cancelLabel="Cancel"
          onCancel={() => setPendingClear(null)}
          onConfirm={() => {
            const id = pendingClear.id;
            setPendingClear(null);
            handleStatusChange(id, "CLEARED");
          }}
        />
      )}
    </>
  );
}
