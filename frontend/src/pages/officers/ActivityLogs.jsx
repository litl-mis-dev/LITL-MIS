import { useCallback, useEffect, useRef, useState } from "react";
import DashboardHeader from "../../components/officers/DashboardHeader.jsx";
import { exportAuditLogs, listAuditLogs } from "../../services/auditLog.service.js";
import { downloadActivityLogsPdf } from "../../utils/downloadAttendancePdf.js";
import { DownloadIcon } from "../../components/icons/ActionIcons.jsx";
import TablePagination from "../../components/ui/TablePagination.jsx";
import { TABLE_PAGE_SIZE } from "../../utils/usePagination.js";
import { LIMITS } from "../../utils/fieldLimits.js";

// Shown until the server sends the full list (availableModules).
const DEFAULT_MODULES = ['Authentication', 'Registration', 'Members', 'Financial']

// Text search reads every entry in range, and the log is never trimmed (the
// hash chain needs it), so a search with no dates looks at the last 90 days.
const DEFAULT_SEARCH_DAYS = 90
function defaultSearchFrom() {
    const from = new Date();
    from.setDate(from.getDate() - DEFAULT_SEARCH_DAYS);
    return `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, "0")}-${String(from.getDate()).padStart(2, "0")}`;
}
const ROLE_BADGE_STYLE = {
    marginLeft: 8, fontSize: 11, fontWeight: 600,
    padding: "2px 8px", borderRadius: 9999,
    background: "#eef2ff", color: "#4338ca",
};

export default function ActivityLogs() {
    // ── Data state ────────────────────────────────────────────────────────────
    const [logs,    setLogs]    = useState([]);
    const [loading, setLoading] = useState(true);
    const [error,   setError]   = useState('');
    // Paged by the server, 10 per page like every table (utils/usePagination.js).
    const [pagination, setPagination] = useState({ page: 1, limit: TABLE_PAGE_SIZE, total: 0, totalPages: 1 });
    const [modules, setModules] = useState(DEFAULT_MODULES);
    const [isDownloading, setIsDownloading] = useState(false);
    const [downloadError, setDownloadError] = useState('');

    // ── Filter & search state ─────────────────────────────────────────────────
    const [searchTerm,     setSearchTerm]     = useState("");
    const [isFilterOpen,   setIsFilterOpen]   = useState(false);
    const [filters,        setFilters]        = useState({
        modules: [],
        dateFrom: "",
        dateTo: ""
    });

    const activeFilterCount =
        filters.modules.length +
        (filters.dateFrom ? 1 : 0) +
        (filters.dateTo   ? 1 : 0);

    // ── Debounce search so we don't fire on every keystroke ───────────────────
    const searchTimeout = useRef(null)
    const [debouncedSearch, setDebouncedSearch] = useState("")
    useEffect(() => {
        clearTimeout(searchTimeout.current)
        searchTimeout.current = setTimeout(() => setDebouncedSearch(searchTerm), 400)
        return () => clearTimeout(searchTimeout.current)
    }, [searchTerm])

    // ── Fetch from API ────────────────────────────────────────────────────────
    // Searching without dates: the last 90 days (shown under the title).
    const usesDefaultSearchRange = Boolean(debouncedSearch.trim()) && !filters.dateFrom && !filters.dateTo;

    // The filters as the server takes them; the PDF download uses the same.
    const filterParams = useCallback(() => ({
        q:        debouncedSearch,
        module:   filters.modules.join(','),
        dateFrom: usesDefaultSearchRange ? defaultSearchFrom() : filters.dateFrom,
        dateTo:   filters.dateTo,
    }), [debouncedSearch, filters, usesDefaultSearchRange]);

    const fetchLogs = useCallback(async (overridePage = 1) => {
        setLoading(true);
        setError('');
        try {
            const data = await listAuditLogs({
                ...filterParams(),
                page:     overridePage,
                limit:    pagination.limit,
            });
            setLogs(data.logs ?? []);
            setPagination(data.pagination ?? { page: 1, limit: TABLE_PAGE_SIZE, total: 0, totalPages: 1 });
            if (data.availableModules?.length) setModules(data.availableModules);
        } catch {
            setError('Failed to load activity logs. Please refresh.');
        } finally {
            setLoading(false);
        }
    }, [filterParams, pagination.limit]);

    // Printable PDF of every entry matching the current search and filters
    // (all pages, not just this one). The server logs each download.
    async function handleDownloadPdf() {
        setIsDownloading(true);
        setDownloadError('');
        try {
            await downloadActivityLogsPdf(await exportAuditLogs(filterParams()));
        } catch (err) {
            setDownloadError(err.response?.data?.message || 'Failed to generate the PDF. Please try again.');
        } finally {
            setIsDownloading(false);
        }
    }

    // Re-fetch whenever search or filters change (reset to page 1)
    useEffect(() => { fetchLogs(1); }, [fetchLogs]);

    // The server applies every filter, including several modules at once.
    const filteredLogs = logs;

    // ── Filter handlers ───────────────────────────────────────────────────────

    function handleFilterToggle(group, value) {
        setFilters(f => {
            const current = f[group];
            const next = current.includes(value)
                ? current.filter(v => v !== value)
                : [...current, value];
            return { ...f, [group]: next };
        });
    }

    function clearFilters() {
        setFilters({ modules: [], dateFrom: "", dateTo: "" });
    }

    function handleDateFilterChange(field, value) {
        setFilters(f => ({ ...f, [field]: value }));
    }

    // ── Render ────────────────────────────────────────────────────────────────

    return (
        <>
            <DashboardHeader page="activity-logs" />

            <div className="card">
                <div className="card__header">
                    <div>
                        <h2 className="card__title">All System Activities</h2>
                        {downloadError && <p className="card__sub" role="alert" style={{ color: "#b91c1c" }}>{downloadError}</p>}
                        <p className="card__sub">
                            {loading
                                ? "Loading…"
                                : error
                                    ? error
                                    : `${pagination.total.toLocaleString()} recorded action${pagination.total !== 1 ? "s" : ""}`
                            }
                        </p>
                        {usesDefaultSearchRange && (
                            <p className="card__sub">Searching the last {DEFAULT_SEARCH_DAYS} days. To search further back, set dates in Advanced Filter.</p>
                        )}
                    </div>
                    <div className="member-list-actions activity-logs__actions">
                        <label className="member-search activity-logs__search">
                            <span className="sr-only">Search activity logs</span>
                            <input
                                type="search" maxLength={LIMITS.search}
                                value={searchTerm}
                                onChange={e => setSearchTerm(e.target.value)}
                                placeholder="Search logs"
                                aria-label="Search activity logs"
                            />
                        </label>
                        <button
                            type="button"
                            className="btn btn--outline"
                            onClick={handleDownloadPdf}
                            disabled={loading || isDownloading || pagination.total === 0}
                            aria-busy={isDownloading}
                            title="Download every entry matching the current search and filters as a printable PDF"
                        >
                            <DownloadIcon />
                            <span>{isDownloading ? "Generating PDF…" : "Download PDF"}</span>
                        </button>
                        <div className="advanced-filter-actions">
                            <button
                                type="button"
                                className="btn btn--outline btn--filter"
                                onClick={() => setIsFilterOpen(true)}
                            >
                                Advanced Filter{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
                            </button>
                            {activeFilterCount > 0 && (
                                <button
                                    type="button"
                                    className="icon-btn icon-btn--plain advanced-filter-actions__clear"
                                    onClick={clearFilters}
                                    aria-label="Clear active filters"
                                    title="Clear active filters"
                                >
                                    <CloseIcon />
                                </button>
                            )}
                        </div>
                    </div>
                </div>

                <div className="table-wrapper activity-logs-table-wrapper">
                    <table className="data-table activity-logs-table">
                        <thead>
                                <tr>
                                    <th className="data-table__number">No.</th>
                                    <th>Date</th>
                                    <th>Time</th>
                                    <th>Account</th>
                                    <th>Description</th>
                                    <th>Module</th>
                                    <th className="data-table__money">Fund Amount</th>
                                </tr>
                                </thead>
                                <tbody>
                                {!loading && filteredLogs.map((log, index) => (
                                    <tr key={log.id}>
                                    <td className="data-table__number">{(pagination.page - 1) * pagination.limit + index + 1}</td>
                                    <td className="data-table__nowrap">{log.date}</td>
                                    <td className="data-table__nowrap">{log.time}</td>
                                    <td>
                                        <div className="activity-logs-table__account">
                                        <span className="font-medium">{log.account}</span>
                                        <span style={ROLE_BADGE_STYLE}>{log.role}</span>
                                        {log.targetUser && (
                                            <span className="mt-0.5 block text-xs text-gray-500">
                                            → {log.targetUser}
                                            </span>
                                        )}
                                        </div>
                                    </td>
                                    <td className="activity-logs-table__action">{log.description ?? log.action}</td>
                                    <td>
                                        <span className="activity-logs-table__module">{log.module}</span>
                                    </td>
                                    
                                    <td className="data-table__money">
                                        {log.fundAmount ? (
                                            <span className={`activity-logs-table__amount activity-logs-table__amount--${log.fundChange}`}>
                                                <span className="activity-logs-table__amount-sign">
                                                    {getAmountSign(log.fundChange)}
                                                </span>
                                                <span className="activity-logs-table__currency-icon" aria-label="Philippine peso">₱</span>
                                                <span>{log.fundAmount}</span>
                                            </span>
                                        ) : (
                                            <span className="activity-logs-table__empty-amount">N/A</span>
                                        )}
                                    </td>
                                </tr>
                            ))}
                            {loading && (
                                <tr>
                                    <td colSpan="7" className="data-table__empty">
                                        Loading activity logs…
                                    </td>
                                </tr>
                            )}
                            {!loading && filteredLogs.length === 0 && (
                                <tr>
                                    <td colSpan="7" className="data-table__empty">
                                        {error || "No activity logs match your search or filter."}
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>

                {!loading && (
                    <TablePagination page={pagination.page} pageCount={pagination.totalPages} pageSize={pagination.limit}
                        total={pagination.total} onPageChange={fetchLogs} label="Activity logs" />
                )}
            </div>

            {/* ── Filter Modal ─────────────────────────────────────────────────── */}
            {isFilterOpen && (
                <div className="member-modal" role="presentation">
                    <div
                        className="member-modal__panel member-modal__panel--filter"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="activity-log-filter-title"
                    >
                        <div className="member-modal__header">
                            <div>
                                <p className="member-modal__eyebrow">Filters</p>
                                <h2 id="activity-log-filter-title" className="member-modal__title">
                                    Filter Activity Logs
                                </h2>
                            </div>
                            <button
                                type="button"
                                className="icon-btn icon-btn--plain"
                                onClick={() => setIsFilterOpen(false)}
                                aria-label="Close activity log filter modal"
                            >
                                <CloseIcon />
                            </button>
                        </div>

                        <div className="filter-modal__body">
                            <FilterChecklist
                                title="Module"
                                options={modules}
                                selectedValues={filters.modules}
                                onToggle={value => handleFilterToggle("modules", value)}
                            />
                            <fieldset className="filter-checklist activity-logs-calendar-filter">
                                <legend>Date Range</legend>
                                <div className="activity-logs-calendar-filter__grid">
                                    <label className="dash-form__field">
                                        From
                                        <input
                                            type="date"
                                            value={filters.dateFrom}
                                            onChange={e => handleDateFilterChange("dateFrom", e.target.value)}
                                        />
                                    </label>
                                    <label className="dash-form__field">
                                        To
                                        <input
                                            type="date"
                                            value={filters.dateTo}
                                            onChange={e => handleDateFilterChange("dateTo", e.target.value)}
                                        />
                                    </label>
                                </div>
                            </fieldset>
                        </div>

                        <div className="member-modal__footer">
                            <button type="button" className="btn btn--outline" onClick={clearFilters}>
                                Clear Filters
                            </button>
                            <button type="button" className="btn btn--primary" onClick={() => setIsFilterOpen(false)}>
                                Done
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}

// ─── Helpers (preserved from original file) ───────────────────────────────────

function FilterChecklist({ title, options, selectedValues, onToggle }) {
    return (
        <fieldset className="filter-checklist">
            <legend>{title}</legend>
            <div className="filter-checklist__grid">
                {options.map(option => (
                    <label key={option} className="feature-checklist__item">
                        <input
                            type="checkbox"
                            checked={selectedValues.includes(option)}
                            onChange={() => onToggle(option)}
                        />
                        <span>{option}</span>
                    </label>
                ))}
            </div>
        </fieldset>
    );
}

function getAmountSign(change) {
    return change === "deduct" ? "−" : "+";
}

function CloseIcon() {
    return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="m6.4 19-1.4-1.4 5.6-5.6L5 6.4 6.4 5l5.6 5.6L17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19Z" />
        </svg>
    );
}