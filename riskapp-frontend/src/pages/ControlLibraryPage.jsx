// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/ControlLibraryPage.jsx — the Control Library: every control objective
// the organisation may adopt, with filters and a sortable table.
// URL: /controls[?status=][&framework=][&type=][&sort=key:dir]
// Who: the route is open to any signed-in user (App.jsx), but GET /controls
// needs controls.read, so a reader without it sees the API's refusal in the
// error banner. In the page, "Import CSV" shows only for the admin role and
// "+ Add control objective" only for risk_analyst, ciso and admin — checked by
// ROLE NAME, not capability. The API is the real authority: POST
// /controls/import needs controls.import and POST /controls needs controls.write.
// API: getControls (GET /controls with the filters; returns { controls,
// summary }), getStandards (GET /standards, for the Source chips),
// importControls (POST /controls/import, a CSV/TSV file upload). Adding goes
// through AddControlModal, which makes its own call.
// Built from: Shell, BackButton, AddControlModal, ControlBadges (FrameworkRef,
// TypePill, StatusPill, ApplicabilityBadge), ResistanceChip, SortableTh +
// useTableSort + useUrlSortState, Spinner, HelpDot, and ImportResultBanner,
// Stat and ControlRow below. CONTROL_ACCESSORS is exported (a test uses it).
import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getControls, importControls, getStandards } from '../api';
import { OBJECTIVE_STATUSES, OBJECTIVE_STATUS } from '../utils/objectiveStatus';
import { useAuth }            from '../context/AuthContext';
import { Shell }              from '../components/Shell';
import { AddControlModal }    from '../components/AddControlModal';
import { FrameworkRef, TypePill, StatusPill, ApplicabilityBadge } from '../components/ControlBadges';
import { ResistanceChip } from '../components/ResistanceChip';
import styles                 from './ControlLibraryPage.module.css';
import { BackButton } from '../components/BackButton';
import { Spinner } from '../components/Spinner';
import thStyles from '../components/Th.module.css';
import { SortableTh } from '../components/SortableTh';
import { useTableSort } from '../hooks/useTableSort';
import { useUrlSortState } from '../hooks/useUrlState';
import { HelpDot } from '../components/HelpDot';
import { useScrollRestore } from '../hooks/useScrollRestore';

// Controls are native; the framework filter means "mapped to this standard". The
// chips come from the standards registry — any standard with mappings — so one
// loaded later can be filtered on. The short labels are kept for the familiar three.
const TYPES      = ['preventive', 'detective', 'corrective', 'deterrent'];

// Short chip labels for the familiar sources; any other standard's chip shows its name.
const FRAMEWORK_LABELS = {
  cirks:    'CIRKS',
  iso27001: 'ISO',
  cis_v8:   'CIS',
  nist_csf: 'NIST',
  ncsc_caf: 'CAF',
  custom:   'Custom',
};

// Column key → value, for sorting the library by a header (useTableSort). Status
// sorts by its words; effectiveness by the attack it resists, supporting before
// the levels, unrated last.
export const CONTROL_ACCESSORS = {
  ref:           (c) => c.framework_ref,
  title:         (c) => c.title,
  type:          (c) => c.control_type,
  status:        (c) => OBJECTIVE_STATUS[c.status]?.label ?? c.status,
  effectiveness: (c) => (c.effectiveness_supporting ? 0 : c.effectiveness),
  // Where it applies, as the SoA has it (v185): everywhere first, then scopes,
  // not decided, ruled out.
  applicability: (c) => ({ organisation: 0, scopes: 1, not_decided: 2, not_applicable: 3 })[c.applicability] ?? null,
};

// The page. No props. Keeps the loaded objectives and the summary counts,
// loading/error state, the Add pop-up flag, and the import's busy flag and
// result (shown in ImportResultBanner). Filters and sort live in the address.
export function ControlLibraryPage() {
  const { user } = useAuth();
  // The hidden file input that the "Import CSV" button clicks.
  const fileInputRef = useRef(null);

  const [controls,         setControls]         = useState([]);
  const [summary,          setSummary]          = useState(null);
  const [loading,          setLoading]          = useState(true);
  useScrollRestore(!loading);   // Back from an item lands where you left the list
  const [error,            setError]            = useState('');
  // Filters live in the URL so the filtered list has a real address — drilling into
  // a control and coming back (or sharing the link) restores the same filtered view.
  const [searchParams, setSearchParams] = useSearchParams();
  // ?status= an objective status (OBJECTIVE_STATUSES values), ?framework= a
  // standard's code (or cirks / custom), ?type= one of TYPES. '' = no filter.
  const statusFilter    = searchParams.get('status')    || '';
  const frameworkFilter = searchParams.get('framework') || '';
  const typeFilter      = searchParams.get('type')      || '';
  // Set or clear one filter in the address, replacing the history entry so
  // each click does not add a Back step.
  const setFilterParam = useCallback((key, value) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value); else next.delete(key);
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  // Sorted by a header, the sort kept in the address beside the filters.
  const sortState = useUrlSortState();
  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(controls, { accessors: CONTROL_ACCESSORS, state: sortState });
  const sortProps = { sortKey, sortDir, onSort: toggleSort, className: thStyles.th };

  const [showAddModal,     setShowAddModal]     = useState(false);
  const [importing,        setImporting]        = useState(false);
  const [importResult,     setImportResult]     = useState(null);

  // Load the objectives for the current filters (filtering is done by the API;
  // sorting is done here). Re-created when a filter changes, which re-runs the
  // effect below and so re-fetches. The API's error text is shown in the banner.
  const fetchControls = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const filters = {};
      if (statusFilter)    filters.status    = statusFilter;
      if (frameworkFilter) filters.framework = frameworkFilter;
      if (typeFilter)      filters.type      = typeFilter;
      const data = await getControls(filters);
      setControls(data.controls);
      setSummary(data.summary);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load controls.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, frameworkFilter, typeFilter]);

  useEffect(() => { fetchControls(); }, [fetchControls]);

  // The standards that have at least one objective mapped to them, loaded once,
  // for the Source chips. A failure just leaves only CIRKS and Custom.
  const [frameworks, setFrameworks] = useState([]);
  useEffect(() => {
    getStandards()
      .then(body => setFrameworks((body.standards || []).filter(s => (s.mapped_count ?? 0) > 0)))
      .catch(() => setFrameworks([]));
  }, []);

  // Upload the chosen file. Clearing the input lets the same file be chosen
  // again after a fix. On success reload the list; on failure show the API's
  // message (row-level errors come back in errors, shown only on success).
  async function handleFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setImportResult(null);
    setImporting(true);
    try {
      const result = await importControls(file);
      setImportResult({ ok: true, ...result });
      fetchControls();
    } catch (err) {
      setImportResult({
        ok: false,
        message: err.response?.data?.error || 'Import failed.',
        errors: err.response?.data?.errors || [],
      });
    } finally {
      setImporting(false);
    }
  }

  // Close the Add pop-up and reload so the new objective appears.
  function handleAddSuccess() {
    setShowAddModal(false);
    fetchControls();
  }

  // Clicking the active chip again clears that filter.
  function toggleFramework(f) {
    setFilterParam('framework', frameworkFilter === f ? '' : f);
  }

  function toggleType(t) {
    setFilterParam('type', typeFilter === t ? '' : t);
  }

  // Derived statuses (v124) — the same words as every badge.
  const STATUS_TABS = [
    { value: '', label: 'All' },
    ...OBJECTIVE_STATUSES.map(s => ({ value: s.value, label: s.label })),
  ];

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton />
        {/* Header */}
        <div className={styles.pageHeader}>
          <div>
            <h1 className={styles.pageTitle}>Control Library<HelpDot k="controls.library" placement="bottom" label="About the control library" /></h1>
            <p className={styles.pageDesc}>
              The control objectives your organisation may adopt — the ideal set. Tick one applicable in the Statement of Applicability to adopt it, then build and rate the control that meets it.
            </p>
          </div>
          <div className={styles.headerActions}>
            {user?.role === 'admin' && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.tsv,.txt"
                  style={{ display: 'none' }}
                  onChange={handleFileChange}
                />
                <button
                  className={styles.importBtn}
                  onClick={() => fileInputRef.current?.click()}
                  disabled={importing}
                >
                  {importing ? '⟳ Importing…' : '↑ Import CSV'}
                </button>
              </>
            )}
            {['risk_analyst', 'ciso', 'admin'].includes(user?.role) && (
              <button className={styles.addBtn} onClick={() => setShowAddModal(true)}>
                + Add control objective
              </button>
            )}
            <button className={styles.refreshBtn} onClick={fetchControls} disabled={loading}>
              {loading ? '…' : '↻ Refresh'}
            </button>
          </div>
        </div>

        {/* Import result banner */}
        {importResult && (
          <ImportResultBanner result={importResult} onDismiss={() => setImportResult(null)} />
        )}

        {/* Stats */}
        {summary && (
          <div className={styles.statsRow}>
            <Stat label="Total"        value={summary.total}        color="var(--text-secondary)" />
            <Stat label="Adopted"        value={summary.adopted}        color="var(--green)" />
            <Stat label="Not assessed"   value={summary.not_assessed}   color="var(--amber)" />
            <Stat label="Not decided"    value={summary.not_decided}    color="var(--text-muted)" />
            <Stat label="Not applicable" value={summary.not_applicable} color="var(--text-muted)" />
          </div>
        )}

        {/* Status filter tabs */}
        <div className={styles.filterRow}>
          {STATUS_TABS.map(({ value, label }) => (
            <button
              key={value || 'all'}
              className={`${styles.filterTab} ${statusFilter === value ? styles.filterActive : ''}`}
              onClick={() => setFilterParam('status', value)}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Secondary filters */}
        <div className={styles.chipRow}>
          <span className={styles.chipGroupLabel}>Source</span>
          {[{ code: 'cirks', name: 'CIRKS — the control objectives CIRKS ships' }, ...frameworks,
            { code: 'custom', name: 'Custom — your organisation\'s own objectives' }].map(({ code, name }) => (
            <button
              key={code}
              className={`${styles.chip} ${frameworkFilter === code ? styles.chipActive : ''}`}
              onClick={() => toggleFramework(code)}
              title={name}
            >
              {FRAMEWORK_LABELS[code] ?? name}
            </button>
          ))}
          <span className={styles.chipDivider} />
          <span className={styles.chipGroupLabel}>Type</span>
          {TYPES.map((t) => (
            <button
              key={t}
              className={`${styles.chip} ${typeFilter === t ? styles.chipActive : ''}`}
              onClick={() => toggleType(t)}
            >
              {t}
            </button>
          ))}
        </div>

        {/* Error */}
        {error && (
          <div className={styles.errorBanner} role="alert">
            ⚠ {error}
            <button onClick={fetchControls} className={styles.retryBtn}>Retry</button>
          </div>
        )}

        {/* Table */}
        {!error && (
          <div className={styles.tableWrap}>
            {loading ? (
              <div className={styles.emptyState}>
                <Spinner />
                <span>Loading control objectives…</span>
              </div>
            ) : controls.length === 0 ? (
              <div className={styles.emptyState}>
                <span className={styles.emptyIcon}>✓</span>
                <span>No control objectives match this filter.</span>
              </div>
            ) : (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <SortableTh column="ref" {...sortProps} helpKey="col.reference">Ref</SortableTh>
                    <SortableTh column="title" {...sortProps} helpKey="controls.col.title">Title</SortableTh>
                    <SortableTh column="type" {...sortProps} helpKey="controls.col.type">Type</SortableTh>
                    <SortableTh column="status" {...sortProps} helpKey="controls.col.status">Status</SortableTh>
                    <SortableTh column="effectiveness" {...sortProps} helpKey="controls.effectiveness">Resists attacks up to</SortableTh>
                    <SortableTh column="applicability" {...sortProps} helpKey="controls.col.applicability">Applicability</SortableTh>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((control) => (
                    <ControlRow key={control.id} control={control} />
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {showAddModal && (
        <AddControlModal
          onClose={() => setShowAddModal(false)}
          onSuccess={handleAddSuccess}
        />
      )}
    </Shell>
  );
}

// ── Sub-components ─────────────────────────────────────────────────────────────

// The outcome of a CSV import. Props: result ({ ok: true, imported, skipped,
// errors } or { ok: false, message, errors }), onDismiss. Keeps whether the
// per-row errors are expanded. Assumes a successful result always has an
// errors array.
function ImportResultBanner({ result, onDismiss }) {
  const [expanded, setExpanded] = useState(false);

  if (result.ok) {
    return (
      <div className={styles.importSuccess}>
        <span>
          Imported <strong>{result.imported}</strong> control objective{result.imported !== 1 ? 's' : ''}.
          {result.skipped > 0 && ` ${result.skipped} already existed and were skipped.`}
          {result.errors.length > 0 && ` ${result.errors.length} row${result.errors.length !== 1 ? 's' : ''} had errors.`}
        </span>
        {result.errors.length > 0 && (
          <button className={styles.expandBtn} onClick={() => setExpanded((v) => !v)}>
            {expanded ? 'Hide errors' : 'Show errors'}
          </button>
        )}
        <button className={styles.dismissBtn} onClick={onDismiss}>✕</button>
        {expanded && (
          <div className={styles.importErrors}>
            {result.errors.map((e, i) => (
              <div key={i} className={styles.importErrorRow}>
                <span className={styles.importErrorRow}>Row {e.row}:</span> {e.message}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={styles.importFailure}>
      <span>{result.message}</span>
      <button className={styles.dismissBtn} onClick={onDismiss}>✕</button>
    </div>
  );
}

// One summary figure with its label, in the given colour. No state.
function Stat({ label, value, color }) {
  return (
    <div className={styles.stat}>
      <span className={styles.statValue} style={{ color }}>{value}</span>
      <span className={styles.statLabel}>{label}</span>
    </div>
  );
}

// One table row; clicking it (or Enter when focused) opens the objective's page.
function ControlRow({ control }) {
  const navigate = useNavigate();
  function handleClick() { navigate(`/controls/${control.id}`); }

  return (
    <tr
      className={styles.row}
      onClick={handleClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && handleClick()}
    >
      <td className={styles.td}>
        <FrameworkRef framework={control.framework} frameworkRef={control.framework_ref} label={control.framework_label} />
      </td>
      <td className={`${styles.td} ${styles.tdTitle}`}>
        {control.title}
      </td>
      <td className={styles.td}>
        <TypePill type={control.control_type} />
      </td>
      <td className={styles.td}>
        <StatusPill status={control.status} />
      </td>
      <td className={styles.td}>
        <ResistanceChip value={control.effectiveness} supporting={control.effectiveness_supporting} />
      </td>
      <td className={styles.td}>
        <ApplicabilityBadge applicability={control.applicability} appliesIn={control.applies_in} />
      </td>
    </tr>
  );
}

