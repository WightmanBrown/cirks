// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/InformationAssetDetailPage.jsx — one information asset: create it, or
// view and edit it, apply impact tables and rate it.
//
// URLs: /assets/new — the create form. ?system=<id> or ?service=<id> says
// where the user came from: after creating, a system id also links the asset
// to that system; either way the user is taken back there.
// /assets/:id — the asset, in four tabs: Risks (opens first), Details,
// Linked Services, Impact & Rating.
//
// Who can see it: App.jsx only requires a signed-in user; the API (GET
// /assets/:id, assets.read) decides who may read an asset, and a refusal shows
// as the error message. Who can edit is decided from the active ROLE
// (CAN_EDIT below, the default holders of assets.write) and, for a
// department-scoped role with department isolation on, the asset's
// department (seatCanWrite). Rating, and the impact tables rated against,
// also open to a holder of assets.rate in the asset's department (canRate;
// v198, the Information Asset Owner). Deactivate is offered to CISO and admin only
// (assets.delete). The API is the real authority.
//
// API calls: getAsset (GET /assets/:id), createAsset (POST /assets),
// updateAsset (PUT /assets/:id), deactivateAsset (DELETE /assets/:id),
// rateAsset (PUT /assets/:id/rate), linkSystemInformationAsset (POST
// /systems/:id/information-assets), getSuggestedImpactTables (GET
// /assets/:id/suggested-impact-tables), linkAssetImpactTables /
// unlinkAssetImpactTable (POST / DELETE /assets/:id/impact-tables),
// getImpactTables (GET /bil/impact-tables), getDepartments, getUsers.
//
// Built from: AssetSummaryCard (the header), RatingFindingBanner (the asset is
// not rated against every mandatory table), AssetRisksDiagram and
// AssetServicesDiagram (the pictures on the Risks and Linked Services tabs),
// FilterChip, RatingChip, ViewModeToggle + useViewMode (business view shows
// words and one 1dBIL picker per table; expert view numbers and the C/I/A
// pickers), and two local parts: ImpactTablesSection and RatingPanel.
import { HelpDot } from '../components/HelpDot';
import { useState, useEffect } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import {
  getAsset, createAsset, updateAsset, deactivateAsset,
  rateAsset,
  linkSystemInformationAsset,
  getSuggestedImpactTables, linkAssetImpactTables, unlinkAssetImpactTable,
  getDepartments, getUsers, getImpactTables,
} from '../api';
import { CROSS_DEPT_ROLES } from '../utils/departmentScope';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { personLabel } from '../utils/roles';
import { BackButton } from '../components/BackButton';
import { ReadOnlyBadge } from '../components/ReadOnlyBadge';
import { AssetSummaryCard } from '../components/AssetSummaryCard';
import { AssetRisksDiagram, assetSystemsOf } from '../components/AssetRisksDiagram';
import { AssetServicesDiagram, ownerOf } from '../components/AssetServicesDiagram';
import { bandStripe } from '../components/SystemRisksDiagram';
import { FilterChip } from '../components/FilterChip';
import { RatingChip } from '../components/RatingChip';
import { departmentColour } from '../utils/departmentColour';
import { RatingFindingBanner } from '../components/RatingFindingBanner';
import { ViewModeToggle } from '../components/ViewModeToggle';
import { useViewMode } from '../hooks/useViewMode';
import { seatCanWrite } from '../utils/seatScope';
import styles from './InformationAssetDetailPage.module.css';

// The roles that may create and edit assets (the default assets.write
// holders). A fixed list, so an RBAC change on the admin page does not reach it.
const CAN_EDIT   = new Set(['ciso', 'admin', 'security_consultant', 'information_asset_manager']);
const DIM_LABELS = { c: 'Confidentiality', i: 'Integrity', a: 'Availability' };

// The editable rating state, keyed by impact table id, from the asset's saved
// ratings (asset.impact_ratings: each applied table with its rating, if any).
// level is the 1dBIL level; c/i/a_level an explicit level for one dimension
// (null = follow the 1dBIL level). The *_dropped flags are from the retired
// "not applicable" toggle; they are read for old rows but always saved false.
function initRatings(asset) {
  const init = {};
  (asset.impact_ratings || []).forEach(t => {
    init[t.id] = {
      level:     t.rating?.level     ?? null,
      c_level:   t.rating?.c_level   ?? null,
      i_level:   t.rating?.i_level   ?? null,
      a_level:   t.rating?.a_level   ?? null,
      c_dropped: t.rating?.c_dropped ?? false,
      i_dropped: t.rating?.i_dropped ?? false,
      a_dropped: t.rating?.a_dropped ?? false,
    };
  });
  return init;
}

// The level one dimension contributes from one table's rating, or null if
// none — the same rule as the API's recomputeAssetCia: an explicit level wins;
// otherwise the 1dBIL level counts only when the table has wording for this
// dimension at that level. (The API then floors a dimension with nothing to 1;
// this preview shows it as Unrated.)
function effectiveDim(r, dim, table) {
  if (r[`${dim}_dropped`]) return null;
  if (r[`${dim}_level`])   return r[`${dim}_level`];
  const ciaEntry = (table.cia_levels || []).find(cl => cl.level === r.level && cl.dimension === dim);
  return ciaEntry?.statement?.trim() ? r.level : null;
}

// The rating form: the asset's resulting C/I/A, then for each applied table a
// 1dBIL picker and (expert view) a picker per dimension, and Save Ratings.
// Props: asset, canEdit (buttons disabled and no Save when false), onSaved
// (reload the asset), isExpert (from the page's view toggle).
// State: tableRatings (the edits, from initRatings), saving, saved (shows
// "✓ Saved" for 2.5 s), error (the API's message on a failed save).
function RatingPanel({ asset, canEdit, onSaved, isExpert = false }) {
  // View mode is driven by the page-level toggle (passed in as isExpert).
  const hasRatings = (asset.impact_ratings || []).length > 0;
  const [tableRatings, setTableRatings] = useState(() => initRatings(asset));
  const [saving,       setSaving]       = useState(false);
  const [saved,        setSaved]        = useState(false);
  const [error,        setError]        = useState('');

  // A reloaded asset (after any save on the page) replaces the edits with what
  // was saved, so unsaved picks are lost when something else reloads it.
  useEffect(() => { setTableRatings(initRatings(asset)); }, [asset]);

  // Clicking the selected level again clears it (both pickers).
  function setLevel(tableId, lvl) {
    setTableRatings(prev => ({
      ...prev,
      [tableId]: { ...prev[tableId], level: prev[tableId].level === lvl ? null : lvl },
    }));
  }

  function setDimLevel(tableId, dim, lvl) {
    setTableRatings(prev => ({
      ...prev,
      [tableId]: {
        ...prev[tableId],
        [`${dim}_level`]: prev[tableId][`${dim}_level`] === lvl ? null : lvl,
      },
    }));
  }

  // Expert view only: a warning when a table's dimensions add up to less than
  // its own 1dBIL level (or to nothing), since the asset's C/I/A would then
  // record less impact than the level chosen.
  function tableWarning(table) {
    const r = tableRatings[table.id];
    if (!r?.level) return null;
    let ciaMax = null;
    for (const dim of ['c', 'i', 'a']) {
      const eff = effectiveDim(r, dim, table);
      if (eff) ciaMax = Math.max(ciaMax || 0, eff);
    }
    if (ciaMax === null) return 'All CIA dimensions are inactive — no security impact will be recorded.';
    if (ciaMax < r.level) return `Max active CIA level (BIL ${ciaMax}) is below the 1dBIL (BIL ${r.level}). Raise a CIA dimension or lower the 1dBIL.`;
    return null;
  }

  // The asset's C/I/A as the edits stand: per dimension, the highest level any
  // table contributes (effectiveDim). Shown in the three cards at the top.
  function computeMax() {
    let c = null, i = null, a = null;
    (asset.impact_ratings || []).forEach(t => {
      const r = tableRatings[t.id];
      if (!r?.level) return;
      const cv = effectiveDim(r, 'c', t); if (cv) c = Math.max(c || 0, cv);
      const iv = effectiveDim(r, 'i', t); if (iv) i = Math.max(i || 0, iv);
      const av = effectiveDim(r, 'a', t); if (av) a = Math.max(a || 0, av);
    });
    return { c, i, a };
  }

  // Send every table with a 1dBIL level (a table with none is left unrated).
  // impact_table_id is an integer in the API; the state's keys are strings.
  async function handleSave() {
    setSaving(true); setError('');
    try {
      const ratings = Object.entries(tableRatings)
        .filter(([, r]) => r.level)
        .map(([id, r]) => ({
          impact_table_id: parseInt(id, 10),
          level:     r.level,
          c_level:   r.c_level   ?? null,
          i_level:   r.i_level   ?? null,
          a_level:   r.a_level   ?? null,
          // Dimensions are never "not applicable" — every dim floors to ≥1.
          c_dropped: false,
          i_dropped: false,
          a_dropped: false,
        }));
      await rateAsset(asset.id, ratings);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  if (!hasRatings) {
    return (
      <div className={styles.noRatings}>
        <p>No impact ratings yet.</p>
        <p className={styles.noRatingsHint}>
          Rate this asset against its linked impact tables to set its CIA impact.
          A business service&apos;s impact is derived as the maximum across the
          assets linked to it.
        </p>
      </div>
    );
  }

  const showExpert = isExpert;
  const cia = computeMax();

  return (
    <div className={styles.ratingPanel}>
      <div className={styles.ciaMaxRow}>
        {[['C','c','Confidentiality'],['I','i','Integrity'],['A','a','Availability']].map(([dim, key, label]) => (
          <div key={dim} className={styles.ciaMaxCard}>
            <div className={styles.ciaMaxLabel}>{label}</div>
            <div>
              {cia[key]
                ? <span className={`${styles.bilPill} ${styles[`bil${cia[key]}`]}`}>BIL {cia[key]}</span>
                : <span className={styles.unset}>Unrated</span>
              }
            </div>
          </div>
        ))}
      </div>

      {(asset.impact_ratings || []).map(table => {
        const bilMap = {};
        (table.bil_levels || []).forEach(l => { bilMap[l.level] = l.statement || ''; });
        const ciaMap = {};
        (table.cia_levels || []).forEach(l => {
          if (!ciaMap[l.dimension]) ciaMap[l.dimension] = {};
          ciaMap[l.dimension][l.level] = l.statement || '';
        });
        const r       = tableRatings[table.id] || {};
        const warning = showExpert ? tableWarning(table) : null;

        return (
          <div key={table.id} className={styles.ratingTableSection}>
            <div className={styles.ratingTableHeader}>
              {table.name}
              {table.scope === 'organisation'
                ? <span className={styles.scopeChipOrg}>Cross organisation</span>
                : <span className={styles.scopeChipDept}>{table.department_name}</span>
              }
            </div>
            {table.description && <p className={styles.ratingTableDesc}>{table.description}</p>}

            <div className={styles.bilSectionLabel}>
              {showExpert ? '1dBIL — Overall business impact' : '1dBIL — Select impact level'}{' '}
              <HelpDot k="asset_detail.bil_1d" placement="bottom" />
            </div>
            <div className={styles.bilPickerH}>
              {[1,2,3,4,5].map(lvl => (
                <button
                  key={lvl}
                  type="button"
                  disabled={!canEdit}
                  className={r.level === lvl ? `${styles.bilBtnH} ${styles.bilBtnHActive}` : styles.bilBtnH}
                  onClick={() => setLevel(table.id, lvl)}
                >
                  <span className={styles.bilBtnHLevel}>BIL {lvl}</span>
                  {bilMap[lvl]
                    ? <span className={styles.bilBtnHStmt}>{bilMap[lvl]}</span>
                    : <span className={styles.bilBtnHEmpty}>—</span>
                  }
                </button>
              ))}
            </div>

            {showExpert && (
              <div className={styles.ciaRatingSection}>
                {['c','i','a'].map(dim => {
                  const explicit = r[`${dim}_level`] ?? null;
                  const dimStmts = ciaMap[dim] || {};
                  // Every dimension is always rated (min BIL 1). There is no
                  // "not applicable" — an unset dimension shows the 1dBIL level
                  // as selected, but it counts at that level only where the
                  // table has wording for the dimension (effectiveDim); a
                  // dimension nothing counts for floors to 1 in the API.
                  return (
                    <div key={dim} className={styles.ciaRatingRow}>
                      <div className={styles.ciaRatingRowHead}>
                        <span className={styles.ciaDropLabel}>
                          <span className={styles.ciaDropDim}>{dim.toUpperCase()}</span>
                          <span className={styles.ciaDropFull}>{DIM_LABELS[dim]}</span>
                        </span>
                      </div>
                      <div className={styles.bilPickerH}>
                        {[1,2,3,4,5].map(lvl => {
                          const isActive = explicit !== null ? explicit === lvl : r.level === lvl;
                          return (
                            <button
                              key={lvl}
                              type="button"
                              disabled={!canEdit}
                              className={isActive ? `${styles.bilBtnH} ${styles.bilBtnHActive}` : styles.bilBtnH}
                              onClick={() => setDimLevel(table.id, dim, lvl)}
                            >
                              <span className={styles.bilBtnHLevel}>BIL {lvl}</span>
                              {dimStmts[lvl]
                                ? <span className={styles.bilBtnHStmt}>{dimStmts[lvl]}</span>
                                : <span className={styles.bilBtnHEmpty}>—</span>
                              }
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                {warning && <div className={styles.ciaConsistencyWarn}>⚠ {warning}</div>}
              </div>
            )}
          </div>
        );
      })}

      {canEdit && (
        <div className={styles.ratingFooter}>
          <div className={styles.saveRow}>
            {error && <span className={styles.errorMsg}>{error}</span>}
            {saved && <span className={styles.savedMsg}>✓ Saved</span>}
            <button className={styles.btnPrimary} onClick={handleSave} disabled={saving}>
              {saving ? 'Saving…' : 'Save Ratings'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}


// Lets the user choose which impact tables apply to the asset. Suggested tables
// come from the Service → assets → impact tables relationship; further tables can
// be added from the department / organisation set. Selecting a table links it
// (unrated); it then appears in the rating panel below ready to be rated.
//
// Props: asset, canEdit, onChanged (reload the asset after a link or unlink).
// State: suggested and available (the two table lists from the API), busy
// (an add or remove is in flight; disables every button), err (its failure).
function ImpactTablesSection({ asset, canEdit, onChanged }) {
  const [suggested, setSuggested] = useState([]);
  const [available, setAvailable] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr]   = useState('');

  const linked    = asset.impact_ratings || [];

  // Re-runs whenever the asset object is replaced (every reload), so the lists
  // follow what is now applied. Available = the organisation-wide tables plus
  // the asset's department's. A failure is ignored and leaves the lists as
  // they were (empty on first load), so the Required group would not appear.
  useEffect(() => {
    Promise.all([
      getSuggestedImpactTables(asset.id),
      getImpactTables(asset.department_id ? { dept_id: asset.department_id } : {}),
    ])
      .then(([sug, avail]) => { setSuggested(sug); setAvailable(avail); })
      .catch(() => {});
  }, [asset]);

  // Run one link/unlink and reload the asset; the API's message on failure.
  async function run(fn) {
    setBusy(true); setErr('');
    try { await fn(); await onChanged(); }
    catch (e) { setErr(e.response?.data?.error || 'Action failed'); }
    finally { setBusy(false); }
  }

  const linkedIds = new Set(linked.map(t => t.id));
  // A mandatory table applies to EVERY asset (docs/reporting-requirements.md).
  // It was previously indistinguishable from any other table in these lists, so
  // skipping one was invisible rather than a choice — and a missing mandatory
  // table can only understate the asset's CIA, which flows into system impact
  // and every risk score on it. Required tables are therefore pulled out and
  // shown first; the rest keep their existing grouping.
  const requiredMissing = available.filter(t => t.mandatory && !linkedIds.has(t.id));
  const requiredIds     = new Set(requiredMissing.map(t => t.id));
  const sugUnlinked   = suggested.filter(t => !linkedIds.has(t.id) && !requiredIds.has(t.id));
  const sugIds        = new Set(sugUnlinked.map(t => t.id));
  const availUnlinked = available.filter(
    t => !linkedIds.has(t.id) && !sugIds.has(t.id) && !requiredIds.has(t.id));
  // Mandatory tables that are applied but have no 1dBIL level yet.
  const unratedRequired = linked.filter(t => t.mandatory && !t.rating?.level).length;
  const scope = t => (t.scope === 'organisation' ? 'Organisation' : (t.department_name || 'Department'));

  return (
    <div className={styles.impactTablesSection}>
      <h3 className={styles.itTitle}>Impact tables <HelpDot k="asset_detail.impact_tables" placement="bottom" /></h3>
      <p className={styles.muted}>
        Information assets are rated against impact tables. Choose the tables that apply,
        then rate the asset against each one below.
      </p>

      {canEdit && requiredMissing.length > 0 && (
        <div className={`${styles.itGroup} ${styles.itGroupRequired}`}>
          <div className={styles.itGroupTitle}>
            Required — not yet applied to this asset <HelpDot k="asset_detail.required_tables" placement="bottom" />
            <button className={styles.btnLink} disabled={busy}
              onClick={() => run(() => linkAssetImpactTables(asset.id, requiredMissing.map(t => t.id)))}>
              Add all
            </button>
          </div>
          <p className={styles.itRequiredNote}>
            These impact tables are mandatory across the organisation and apply to every
            information asset. Leaving one out can only understate this asset&rsquo;s impact,
            which carries through to the systems that hold it.
          </p>
          {requiredMissing.map(t => (
            <div key={t.id} className={styles.itRow}>
              <span className={styles.itName}>{t.name}</span>
              <span className={styles.itRequiredChip}>required</span>
              <span className={styles.itMeta}>{scope(t)}</span>
              <button className={styles.btnSecondary} disabled={busy}
                onClick={() => run(() => linkAssetImpactTables(asset.id, [t.id]))}>
                Add
              </button>
            </div>
          ))}
        </div>
      )}

      {!canEdit && requiredMissing.length > 0 && (
        <p className={styles.itRequiredNote}>
          {requiredMissing.length} mandatory impact table
          {requiredMissing.length === 1 ? ' has' : 's have'} not been applied to this asset.
        </p>
      )}

      {linked.length > 0 ? (
        <div className={styles.itGroup}>
          <div className={styles.itGroupTitle}>Applied to this asset <HelpDot k="asset_detail.applied_tables" placement="bottom" /></div>
          {unratedRequired > 0 && (
            <p className={styles.itRequiredNote}>
              {unratedRequired} required table{unratedRequired === 1 ? ' is' : 's are'} applied
              but not yet rated — the asset is not fully rated until {unratedRequired === 1 ? 'it is' : 'they are'}.
            </p>
          )}
          {linked.map(t => (
            <div key={t.id} className={styles.itRow}>
              <span className={styles.itName}>{t.name}</span>
              {t.mandatory && <span className={styles.itRequiredChip}>required</span>}
              <span className={styles.itMeta}>{scope(t)}</span>
              <span className={t.rating?.level ? styles.itRated : styles.itUnrated}>
                {t.rating?.level ? 'Rated' : 'Not yet rated'}
              </span>
              {canEdit && !t.rating?.level && !t.mandatory && (
                <button className={styles.btnUnlink} disabled={busy} onClick={() => run(() => unlinkAssetImpactTable(asset.id, t.id))}>
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className={styles.muted}>No impact tables applied yet.</p>
      )}

      {canEdit && sugUnlinked.length > 0 && (
        <div className={styles.itGroup}>
          <div className={styles.itGroupTitle}>
            Suggested from assets on the same systems <HelpDot k="asset_detail.suggested_tables" placement="bottom" />
            <button className={styles.btnLink} disabled={busy} onClick={() => run(() => linkAssetImpactTables(asset.id, sugUnlinked.map(t => t.id)))}>
              Add all
            </button>
          </div>
          {sugUnlinked.map(t => (
            <div key={t.id} className={styles.itRow}>
              <span className={styles.itName}>{t.name}</span>
              <span className={styles.itMeta}>{scope(t)}</span>
              <button className={styles.btnSecondary} disabled={busy} onClick={() => run(() => linkAssetImpactTables(asset.id, [t.id]))}>
                Add
              </button>
            </div>
          ))}
        </div>
      )}

      {canEdit && availUnlinked.length > 0 && (
        <div className={styles.itGroup}>
          <div className={styles.itGroupTitle}>Add from your department / organisation <HelpDot k="asset_detail.add_tables" placement="bottom" /></div>
          <select
            className={styles.select}
            value=""
            disabled={busy}
            onChange={e => { if (e.target.value) run(() => linkAssetImpactTables(asset.id, [Number(e.target.value)])); }}
          >
            <option value="">— select an impact table —</option>
            {availUnlinked.map(t => (
              <option key={t.id} value={t.id}>{t.name} ({scope(t)})</option>
            ))}
          </select>
        </div>
      )}

      {err && <p className={styles.errorMsg}>{err}</p>}
    </div>
  );
}

// The page. With no :id it is the create form; with one, the asset's tabs. It
// keeps the Details form's fields in their own state (resetForm fills them
// from the loaded asset) and reloads the asset after any change on any tab.
export function InformationAssetDetailPage() {
  const { id }    = useParams();
  const isNew     = !id;
  const navigate  = useNavigate();
  const [searchParams] = useSearchParams();
  // Where /assets/new was opened from (see the header); ignored on an existing asset.
  const fromSystemId   = isNew ? (searchParams.get('system')  || null) : null;
  const fromServiceId  = isNew ? (searchParams.get('service') || null) : null;
  const { user, departmentIsolation, hasCapability } = useAuth();
  // One view mode for the whole page, passed down to the card and RatingPanel.
  const viewMode = useViewMode();
  const isExpert = viewMode.isExpert;

  const [asset, setAsset]         = useState(null);
  const [departments, setDepts]   = useState([]);
  const [allUsers, setAllUsers]   = useState([]);

  const [name, setName]         = useState('');
  const [desc, setDesc]         = useState('');
  const [deptId, setDeptId]     = useState('');
  const [ownerId, setOwner]     = useState('');
  const [managerId, setManager] = useState('');
  const [notes, setNotes]       = useState('');
  const [isActive, setIsActive] = useState(true);
  const [isShared, setIsShared] = useState(false);

  const [loading, setLoading]   = useState(true);
  const [saving, setSaving]     = useState(false);
  const [error, setError]       = useState('');
  const [saved, setSaved]       = useState(false);

  // The Risks tab is first and the one the page opens on (owner, 2026-11-19).
  const [activeTab, setActiveTab] = useState('risks');
  // Its picture draws one system as a layer; the list beneath shows every risk
  // until a system narrows it, and All risks (or the chip's ×) widens it again.
  const [riskLayer, setRiskLayer] = useState(null);
  const [riskList,  setRiskList]  = useState('all');
  // Linked services: a service in the picture lights its systems and narrows
  // the table to it; the chip's ×, the asset or choosing it again lists all.
  const [svcPick,   setSvcPick]   = useState(null);

  // Seat eligibility: dept-scoped roles edit only their own dept's assets.
  // Creating a new asset is allowed (no existing row to scope against).
  const canEdit    = CAN_EDIT.has(user?.role) && (isNew || seatCanWrite(user, departmentIsolation, asset?.department_id));
  // Rating, and choosing the impact tables to rate against: an editor, or a
  // holder of assets.rate (v198: the Information Asset Owner, own department).
  const canRate    = canEdit || (!isNew && hasCapability('assets.rate') && seatCanWrite(user, departmentIsolation, asset?.department_id));
  // Only a role that works across departments may move the asset to another
  // department; anyone else sees the department as fixed text.
  const isCrossDept = CROSS_DEPT_ROLES.has(user?.role);

  // Load once per :id: the departments and (for editors) the people for the
  // owner and manager pickers, plus the asset itself unless creating. Only id
  // is listed: canEdit is read as it is on that first render (see the
  // eslint-disable below). A failure shows the API's message, and with no
  // asset loaded the page shows only that message.
  useEffect(() => {
    if (isNew) {
      Promise.all([
        getDepartments(),
        canEdit ? getUsers() : Promise.resolve([]),
      ]).then(([deptList, userList]) => {
        setDepts(deptList);
        setAllUsers(userList);
      }).catch(err => {
        setError(err.response?.data?.error || 'Failed to load form');
      }).finally(() => setLoading(false));
      return;
    }
    Promise.all([
      getAsset(id),
      getDepartments(),
      canEdit ? getUsers() : Promise.resolve([]),
        // The full service list fed the retired link picker only; a service
        // composes systems in v104, so an asset's services are derived.
    ]).then(([loadedAsset, deptList, userList]) => {
      setAsset(loadedAsset);
      setDepts(deptList);
      setAllUsers(userList);
      resetForm(loadedAsset);
    }).catch(err => {
      setError(err.response?.data?.error || 'Failed to load asset');
    }).finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Fill the Details form from an asset as loaded, discarding unsaved edits.
  function resetForm(a) {
    setName(a.name);
    setDesc(a.description || '');
    setDeptId(a.department_id || '');
    setOwner(a.owner_id || '');
    setManager(a.manager_id || '');
    setNotes(a.rating_notes || '');
    setIsActive(a.is_active);
    setIsShared(Boolean(a.is_shared));
  }

  // Fetch the asset again after a change; every tab and the card redraw from
  // it. Not caught here: callers that await it report its failure as theirs.
  async function reload() {
    const updated = await getAsset(id);
    setAsset(updated);
    resetForm(updated);
  }

  // Create, then go back where the user came from (linking the asset to the
  // system first when there is one), or to the new asset's page.
  async function handleCreate(e) {
    e.preventDefault();
    if (!name.trim()) { setError('Name is required'); return; }
    if (!deptId)      { setError('Department is required'); return; }
    setSaving(true);
    setError('');
    try {
      const created = await createAsset({
        name: name.trim(),
        description: desc.trim() || null,
        department_id: deptId,
        owner_user_id: ownerId || null,
        managed_by_user_id: managerId || null,
        rating_notes: notes.trim() || null,
        is_shared: isShared,
      });
      if (fromSystemId) {
        await linkSystemInformationAsset(fromSystemId, created.id);
        navigate(`/systems/${fromSystemId}`);
      } else if (fromServiceId) {
        // v104: nothing to link — a service composes SYSTEMS, so an asset joins
        // one by being placed in a system that service uses.
        navigate(`/services/${fromServiceId}`);
      } else {
        navigate(`/assets/${created.id}`);
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create asset');
      setSaving(false);
    }
  }

  // Save the Details tab, then reload so the card and the other tabs agree.
  async function handleSave(e) {
    e.preventDefault();
    if (!name.trim()) { setError('Name is required'); return; }
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      await updateAsset(id, {
        name: name.trim(),
        description: desc.trim() || null,
        department_id: deptId,
        owner_user_id: ownerId || null,
        managed_by_user_id: managerId || null,
        rating_notes: notes.trim() || null,
        is_active: isActive,
        is_shared: isShared,
      });
      await reload();
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save');
    } finally {
      setSaving(false);
    }
  }

  // Deactivate (soft delete, DELETE /assets/:id) after a browser confirm, then
  // go to the list.
  async function handleDeactivate() {
    if (!window.confirm(`Deactivate "${asset.name}"? It will be hidden from lists.`)) return;
    try {
      await deactivateAsset(id);
      navigate('/assets');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to deactivate');
    }
  }



  if (loading) return <Shell><p className={styles.muted}>Loading…</p></Shell>;

  // ── Create mode (/assets/new) ──────────────────────────────────────────────
  // Capture the basics, create the asset, then continue on the detail page to
  // link services and rate against impact tables.
  if (isNew) {
    return (
      <Shell>
        <div className={styles.page}>
          <div className={styles.breadcrumb}>
            <BackButton fallback="/assets" />
          </div>
          <h1 className={styles.createTitle}>New Information Asset <HelpDot k="asset_new.title" placement="bottom" /></h1>
          {(fromSystemId || fromServiceId)
            ? <p className={styles.muted}>
                This asset will be linked to the {fromSystemId ? 'system' : 'service'} automatically
                on creation. You can rate it against impact tables from the asset&apos;s detail page.
              </p>
            : <p className={styles.muted}>
                Create the asset below. You&apos;ll then link services and rate it against its
                impact tables on the next screen.
              </p>
          }
          <form className={styles.form} onSubmit={handleCreate}>
            <div className={styles.formGrid}>
              <label className={styles.fieldLabel}>
                Name
                <input className={styles.input} value={name} onChange={e => setName(e.target.value)} autoFocus />
              </label>
              <label className={styles.fieldLabel}>
                Department
                <select className={styles.select} value={deptId} onChange={e => setDeptId(e.target.value)}>
                  <option value="">— select department —</option>
                  {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </label>
              <label className={styles.fieldLabel}>
                Owner (IAO)
                <select className={styles.select} value={ownerId} onChange={e => setOwner(e.target.value)}>
                  <option value="">— default to department head —</option>
                  {allUsers.map(u => <option key={u.id} value={u.id}>{personLabel(u)}</option>)}
                </select>
              </label>
              <label className={styles.fieldLabel}>
                Managed by (IAM)
                <select className={styles.select} value={managerId} onChange={e => setManager(e.target.value)}>
                  <option value="">— unassigned —</option>
                  {allUsers.map(u => <option key={u.id} value={u.id}>{personLabel(u)}</option>)}
                </select>
              </label>
              <label className={`${styles.fieldLabel} ${styles.spanFull}`}>
                Description
                <textarea className={styles.textarea} rows={3} value={desc} onChange={e => setDesc(e.target.value)} />
              </label>
            </div>
            <div className={styles.checkboxField}>
              <label className={styles.checkboxLabel}>
                <input
                  className={styles.checkbox}
                  type="checkbox"
                  checked={isShared}
                  onChange={e => setIsShared(e.target.checked)}
                />
                <span>Shared information asset</span>
                {isShared && <span className={styles.sharedTag}>shared</span>}
              </label>
              <p className={styles.fieldHint}>
                Counts towards every department&apos;s impact, not just{' '}
                {departments.find(d => d.id === deptId)?.name || 'the owning department'}&apos;s.
              </p>
            </div>
            {error && <p className={styles.errorMsg}>{error}</p>}
            <div className={styles.formActions}>
              <button type="submit" disabled={saving} className={styles.btnPrimary}>
                {saving ? 'Creating…' : 'Create asset'}
              </button>
              <button type="button" className={styles.btnSecondary} onClick={() => navigate(fromSystemId ? `/systems/${fromSystemId}` : fromServiceId ? `/services/${fromServiceId}` : '/assets')}>
                Cancel
              </button>
            </div>
          </form>
        </div>
      </Shell>
    );
  }

  if (!asset && error) return <Shell><p className={styles.errorMsg}>{error}</p></Shell>;
  if (!asset) return null;

  // The Risks tab's data: the systems holding the asset, each with its risks.
  // layer = the system drawn in the picture (the first until one is chosen);
  // allRisks = every risk, highest score first; listSystem = the system the
  // list is narrowed to, if any.
  const assetSystems = assetSystemsOf(asset);
  const layer = assetSystems.find(s => s.id === riskLayer) || assetSystems[0] || null;
  const allRisks = assetSystems.flatMap(s => s.risks)
    .sort((x, y) => (y.risk_score ?? 0) - (x.risk_score ?? 0) || x.threat_name.localeCompare(y.threat_name));
  const listSystem = riskList !== 'all' ? assetSystems.find(s => s.id === riskList) : null;
  const listedRisks = listSystem ? listSystem.risks : allRisks;
  // A system draws its layer and lists its risks; choosing it again lists all.
  function pickRiskLayer(sid, keepOpen = false) {
    setRiskLayer(sid);
    setRiskList(cur => (cur === sid && !keepOpen ? 'all' : sid));
  }

  // The Linked Services tab: svcPick holds the picture's node id ("svc:<id>"),
  // so the matching service is found by building the same string.
  const linkedServices = asset.linked_services || [];
  const pickedService = svcPick ? linkedServices.find(s => `svc:${s.id}` === svcPick) : null;
  const listedServices = pickedService ? [pickedService] : linkedServices;

  return (
    <Shell>
      <div className={styles.page}>
        <div className={styles.breadcrumb}>
          <BackButton fallback="/assets" />
          {!canEdit && <ReadOnlyBadge reason={canRate ? "You can rate this asset on the Impact & Rating tab; changing its details needs the assets.write capability." : "Your role has view-only access to information assets."} />}
          <span className={styles.viewModeSlot}><ViewModeToggle {...viewMode} /></span>
        </div>

        <AssetSummaryCard asset={asset} isExpert={isExpert} compact />

        <RatingFindingBanner asset={asset} onChanged={reload} />

        <div className={styles.tabs}>
          <button
            className={activeTab === 'risks' ? styles.tabActive : styles.tab}
            onClick={() => setActiveTab('risks')}
          >
            Risks
            <span className={styles.tabCount}>{allRisks.length}</span>
          </button>
          <button
            className={activeTab === 'details' ? styles.tabActive : styles.tab}
            onClick={() => setActiveTab('details')}
          >Details</button>
          <button
            className={activeTab === 'services' ? styles.tabActive : styles.tab}
            onClick={() => setActiveTab('services')}
          >
            Linked Services
            <span className={styles.tabCount}>{(asset.linked_services || []).length}</span>
          </button>
          <button
            className={activeTab === 'rating' ? styles.tabActive : styles.tab}
            onClick={() => setActiveTab('rating')}
          >
            Impact &amp; Rating
            <span className={styles.tabCount}>{(asset.impact_ratings || []).length}</span>
          </button>
        </div>

        {activeTab === 'risks' && (
          <div className={styles.risksTab}>
            <AssetRisksDiagram asset={asset} selected={layer?.id}
              onSelect={pickRiskLayer} onAsset={() => setRiskList('all')}
              onRisk={(rid) => navigate(`/risks/${rid}#score`)} />
            <p className={styles.muted}>
              Select a system to draw its risks and list only those; select a risk to open it.{' '}
              <HelpDot k="asset_detail.risks" placement="bottom" />
            </p>
            <div className={styles.riskListBar} role="group" aria-label="Which risks to list">
              <button type="button" aria-pressed={!listSystem}
                className={!listSystem ? styles.riskListAllOn : styles.riskListAll}
                onClick={() => setRiskList('all')}>
                All risks <span className={styles.tabCount}>{allRisks.length}</span>
              </button>
              {listSystem && (
                <FilterChip words={listSystem.name} stripe={departmentColour(listSystem.department_id)}
                  onClose={() => setRiskList('all')} />
              )}
            </div>
            <div className={styles.riskRows}>
              {listedRisks.map(r => (
                <button key={r.risk_id} type="button" className={styles.riskRow}
                  style={{ borderLeftColor: listSystem ? departmentColour(listSystem.department_id) : bandStripe(r.risk_score) }}
                  onClick={() => navigate(`/risks/${r.risk_id}#score`)}>
                  <RatingChip value={r.risk_score} scale="risk" variant={isExpert ? 'number' : 'word'} />
                  <span className={styles.riskRowName}>{r.threat_name}</span>
                  <span className={styles.riskRowSystem}>{r.system_name}</span>
                </button>
              ))}
              {listedRisks.length === 0 && (
                <p className={styles.muted}>{listSystem ? 'No active risks on this system.' : 'No active risks reach this asset.'}</p>
              )}
            </div>
          </div>
        )}

        {activeTab === 'details' && (
          <form className={styles.form} onSubmit={handleSave}>
            <div className={styles.formGrid}>
              <label className={styles.fieldLabel}>
                Name
                <input
                  className={styles.input}
                  value={name}
                  onChange={e => setName(e.target.value)}
                  disabled={!canEdit}
                />
              </label>

              {isCrossDept ? (
                <label className={styles.fieldLabel}>
                  Department
                  <select
                    className={styles.select}
                    value={deptId}
                    onChange={e => setDeptId(e.target.value)}
                    disabled={!canEdit}
                  >
                    <option value="">— none —</option>
                    {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </label>
              ) : (
                <label className={styles.fieldLabel}>
                  Department
                  <input className={styles.input} value={asset.department_name || '—'} disabled />
                </label>
              )}

              <label className={`${styles.fieldLabel} ${styles.spanFull}`}>
                Description
                <textarea
                  className={styles.textarea}
                  rows={3}
                  value={desc}
                  onChange={e => setDesc(e.target.value)}
                  disabled={!canEdit}
                />
              </label>

              {canEdit && (
                <label className={styles.fieldLabel}>
                  Owner (IAO)
                  <select className={styles.select} value={ownerId} onChange={e => setOwner(e.target.value)}>
                    <option value="">— unassigned —</option>
                    {allUsers.map(u => (
                      <option key={u.id} value={u.id}>{personLabel(u)}</option>
                    ))}
                  </select>
                </label>
              )}

              {canEdit && (
                <label className={styles.fieldLabel}>
                  Managed by (IAM)
                  <select className={styles.select} value={managerId} onChange={e => setManager(e.target.value)}>
                    <option value="">— unassigned —</option>
                    {allUsers.map(u => (
                      <option key={u.id} value={u.id}>{personLabel(u)}</option>
                    ))}
                  </select>
                </label>
              )}

              <label className={`${styles.fieldLabel} ${styles.spanFull}`}>
                Rating Notes
                <textarea
                  className={styles.textarea}
                  rows={2}
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  disabled={!canEdit}
                />
              </label>
            </div>

            <div className={styles.checkboxField}>
              <label className={styles.checkboxLabel}>
                <input
                  className={styles.checkbox}
                  type="checkbox"
                  checked={isShared}
                  onChange={e => setIsShared(e.target.checked)}
                  disabled={!canEdit}
                  title={!canEdit ? 'View only' : undefined}
                />
                <span>Shared information asset</span>
                {isShared && <span className={styles.sharedTag}>shared</span>}
              </label>
              <p className={styles.fieldHint}>
                Counts towards every department&apos;s impact, not just{' '}
                {asset.department_name || 'the owning department'}&apos;s.
              </p>
            </div>

            {asset.rated_by_name && (
              <p className={styles.ratedBy}>
                Last rated by {asset.rated_by_name}
                {asset.rated_at && ` on ${new Date(asset.rated_at).toLocaleDateString()}`}
              </p>
            )}

            {error && <p className={styles.errorMsg}>{error}</p>}
            {saved && <p className={styles.savedMsg}>Saved.</p>}

            {canEdit && (
              <div className={styles.formActions}>
                <button type="submit" disabled={saving} className={styles.btnPrimary}>
                  {saving ? 'Saving…' : 'Save Changes'}
                </button>
                {['ciso', 'admin'].includes(user?.role) && asset.is_active && (
                  <button
                    type="button"
                    className={styles.btnDanger}
                    onClick={handleDeactivate}
                  >
                    Deactivate
                  </button>
                )}
              </div>
            )}
          </form>
        )}

        {activeTab === 'rating' && (
          <>
            <ImpactTablesSection asset={asset} canEdit={canRate} onChanged={reload} />
            <RatingPanel
              asset={asset}
              canEdit={canRate}
              onSaved={reload}
              isExpert={isExpert}
            />
          </>
        )}

        {activeTab === 'services' && (
          <div className={styles.servicesPanel}>
            <div className={styles.risksTab}>
              <AssetServicesDiagram asset={asset} active={svcPick}
                onService={(sid) => setSvcPick(cur => (cur === `svc:${sid}` ? null : `svc:${sid}`))}
                onSystem={(yid) => navigate(`/systems/${yid}`)} onAsset={() => setSvcPick(null)} />
              <p className={styles.muted}>
                The systems holding this asset and the business services they deliver that count it.
                Select a service to light its way and list only it; a system opens it.{' '}
                <HelpDot k="asset_detail.services_picture" placement="bottom" />
              </p>
              {pickedService && (
                <FilterChip words={pickedService.name} stripe={departmentColour(ownerOf(pickedService))} onClose={() => setSvcPick(null)} />
              )}
            </div>
            {linkedServices.length === 0 ? (
              <p className={styles.muted}>No services linked to this asset.</p>
            ) : (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Service <HelpDot k="asset_detail.col.service" placement="bottom" /></th>
                    <th>Department <HelpDot k="col.department" placement="bottom" /></th>
                    {canEdit && <th></th>}
                  </tr>
                </thead>
                <tbody>
                  {listedServices.map(s => (
                    <tr key={s.id}>
                      <td>
                        <Link to={`/services/${s.id}`} className={styles.serviceLink}>{s.name}</Link>
                      </td>
                      <td className={styles.deptCell}>{s.department_name || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {/* v104: services are DERIVED here — a service composes systems, so
                this asset appears under a service once it sits in one of that
                service's systems. Nothing to link from this side. */}
          </div>
        )}
      </div>
    </Shell>
  );
}
