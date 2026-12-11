// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
/**
 * pages/RiskDetailPage.jsx
 *
 * One risk: a threat against a system, at /risks/:id (:id is the risk's id).
 * The page is the full answer to "how bad is this risk, why, what is being
 * done about it and who decided" — the same answer the reports unfold under a
 * risk (components/RiskAnswer.jsx), with every record behind it.
 *
 * Address options:
 *   #score #why #components #work #decision #about
 *        — opens that question section and scrolls to it. Reports link here
 *          with one of these; navigation state `{ go: '<element id>' }`
 *          additionally scrolls to one record inside the section and lights it.
 *   ?panel=coverage
 *        — sent by the risk-creation wizard: opens "Why this score?" with the
 *          "Controls against this threat" panel unfolded and scrolled to.
 *
 * Who sees it: any signed-in user reaches the route (App.jsx gives it no
 * capability); the API's GET /risks/:id needs risks.read and, while
 * department isolation is on, refuses an IAM/IAO a risk from another
 * department unless its system is shared (403). Who may CHANGE
 * things is decided below mostly by the active ROLE, not by capability —
 * see canEdit, canValidate, canArchive, canResubmit, canDiscard in
 * RiskDetailPage, and the capability checks in GapActionSection (actions.adopt),
 * ActionCard (actions.read) and LinkedControlsSection (controls.write). The
 * API checks every write again (risks.write, risks.validate, actions.adopt,
 * exceptions.accept, controls.write, systems.write) and answers 403 if not.
 *
 * Page layout, top to bottom:
 *   header           — system + threat, validation status, view-mode toggle,
 *                      Validate / Return, Resubmit, Discard, Archive buttons
 *   ValidationPanel  — CISO only, while pending/returned: readiness checklist
 *                      and the validate/return form
 *   Return Notes     — the CISO's notes when the risk was sent back
 *   RiskAnswer       — the short answer (GET /risks/:id/answer)
 *   six RiskSections — each folds; most show a diagram while folded:
 *     score      "How bad is it?"     ResidualRiskPanel, ResidualHistoryPanel (expert)
 *     why        "Why this score?"    LinkedControlsSection (controls vs threat)
 *     components "Which components are vulnerable?"  LinkedComponentsSection
 *     work       "What is being done?"  GapActionSection (security actions)
 *     decision   "Who decided what?"  TreatmentPanel, validation, RecordedViews
 *     about      "About this risk"    rationale and context cards (editable)
 *
 * API calls (all via ../api):
 *   getRisk               GET    /risks/:id
 *   getRiskAnswer         GET    /risks/:id/answer
 *   updateRisk            PUT    /risks/:id                (rationale, review date…)
 *   archiveRisk           DELETE /risks/:id                (see the note on handleArchive)
 *   validateRisk          POST   /governance/risks/:id/validate   (risks.validate)
 *   resubmitRisk          POST   /risks/:id/resubmit
 *   discardRisk           POST   /risks/:id/discard
 *   patchRiskTreatment    PATCH  /risks/:id/treatment
 *   getRiskActions        GET    /risks/:id/actions
 *   getActionItemCandidates GET  /risks/:id/action-items/candidates
 *   createGapAction       POST   /risks/:id/actions/from-gap
 *   acceptAction          POST   /risks/:id/actions/:aid/accept  (actions.adopt)
 *   completeActionItem    POST   /risks/:id/action-items/:iid/complete
 *   getRiskGap            GET    /risks/gap?system_id&threat_id&risk_id
 *   linkRiskControl       POST   /risks/:id/controls
 *   setRiskControlProbability PUT /risks/:id/controls/:cid/probability
 *   setSystemControlStatus  PATCH /systems/:id/controls/:cid
 *   setSystemComponentStatus PATCH /systems/:id/components/:cid
 *   linkSystemComponent   POST   /systems/:id/components
 *   getSystem             GET    /systems/:id               (its components)
 *   linkRiskComponent / unlinkRiskComponent  POST/DELETE /risks/:id/components[/:cid]
 *   linkThreatControl / unlinkThreatControl  POST/DELETE /threats/:id/controls[/:cid]
 *   getControls, searchComponents, getUsers  (pickers)
 *   getResidualHistory    GET    /risks/:id/residual-history
 *   Exceptions (create/renew/revoke) go through ExceptionFormModal.
 *
 * How errors are shown: a failed first load shows the API's `error` text in
 * place of the page; a failed save shows it under the panel being edited
 * (saveErr, treatErr, err in each section); header actions (archive,
 * resubmit, discard) show it in the toast at the bottom of the screen.
 *
 * Every change reloads the risk (`load`), which also bumps answerVersion so
 * the answer and diagrams re-read.
 */
import { PatternChip } from '../components/PatternChip';
import { RecordedViews } from '../components/RecordedViews';
import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom';
import DeliveredControlChip, { isDeliveredOnce } from '../components/DeliveredControlChip';
import SharedComponentChip, { isShared } from '../components/SharedComponentChip';
import { useAuth }                           from '../context/AuthContext';
import {
  getRisk, updateRisk, archiveRisk, validateRisk,
  resubmitRisk, discardRisk,
  linkRiskComponent, unlinkRiskComponent, searchComponents,
  linkRiskControl, getControls,
  getSystem, linkSystemComponent, getRiskGap,
  setSystemControlStatus, setSystemComponentStatus,
  setRiskControlProbability, linkThreatControl, unlinkThreatControl,
  getRiskAnswer,
} from '../api';
import { RiskAnswer }                        from '../components/RiskAnswer';
import { RiskScoreDiagram }                  from '../components/RiskScoreDiagram';
import { VulnerableComponentsDiagram }       from '../components/VulnerableComponentsDiagram';
import { AboutRiskDiagram }                  from '../components/AboutRiskDiagram';
import { DecisionDiagram }                   from '../components/DecisionDiagram';
import { RiskControlsDiagram, partState }   from '../components/RiskControlsDiagram';
import { ComponentPill, TypeBadge }          from '../components/ComponentPill';
import { Shell }                             from '../components/Shell';
import { HelpDot }                           from '../components/HelpDot';
import { BackButton }                        from '../components/BackButton';
import { EntityKind }                        from '../components/EntityKind';
import { ExceptionFormModal }                from '../components/ExceptionFormModal';
import { scoreColorClass, chipClass }        from '../utils/riskColors';
import { getComponentColor }                 from '../utils/componentColors';
import {
  ChipSelector, CiaLine, ProbabilityLine, SuggestedProbRow, CiaTableHeader,
} from '../components/CiaTable';
import {
  FrameworkRef, TypePill,
} from '../components/ControlBadges';
import { RiskPIG } from '../components/ProbabilityImpactGrid';
import { ScaleKey } from '../components/ScaleKey';
import { patchRiskTreatment, getUsers,
         getResidualHistory,
         getRiskActions, getActionItemCandidates, createGapAction,
         acceptAction, completeActionItem } from '../api';
import { mayCompleteItem } from '../utils/itemCompletion';
import { coverageDrivers, driverDims, penalisedDims } from '../utils/coverageDriver';
import { coverageForecast, gapPlanning, gapCounts, absentNextSteps } from '../utils/coverageForecast';
import { collapse, expand, isMixed, tripleText } from '../utils/singleProbability';
import { groupControls, classifyControl, componentGaps,
         OPERATIONAL, IMPAIRED, MISSING, EXCLUDED } from '../utils/controlGrouping';
import { useViewMode } from '../hooks/useViewMode';
import { ViewModeToggle } from '../components/ViewModeToggle';
import { RatingChip } from '../components/RatingChip';
import { RatingScaleRow } from '../components/RatingScaleRow';
import { ResistanceChip } from '../components/ResistanceChip';
import { InfoTip } from '../components/InfoTip';
import { ComponentModal } from '../components/ComponentModal';
import styles from './RiskDetailPage.module.css';
import { personLabel } from '../utils/roles';
import { COMPONENT_TYPE_LABEL, componentStatusLabel } from '../utils/componentTypes';
import { DateField } from '../components/DateField';
import { solutionSummary, solutionStateLabel } from '../utils/securitySolutions';
import FoldChevron from '../components/FoldChevron';
import { useDegradedReason, DegradedReason } from '../components/DegradedReasonDialog';

// ── Helpers ───────────────────────────────────────────────────────────────────

const STATUS_CLASS = {
  pending:   styles.statusPending,
  returned:  styles.statusReturned,
  validated: styles.statusValidated,
};


// Score colours come from the shared riskColors palette so risk-score chips
// across the app stay consistent with the Risk Heatmap (future view).
const scoreClass = scoreColorClass;

// Guidance for whoever judges a likelihood (owner, 2026-12-07;
// docs/attacker-capability.md): a way to think about it, not a new definition.
// Shown on the likelihood pickers' mouseover; the same words are in the help.
const LIKELIHOOD_HINT = '\n\nIt can help to think of likelihood as how easy it would be to carry the attack through to success, with this control in place: what is the easiest route still open, and how capable would an attacker need to be to take it? An attack a minimal attacker could complete is likely; one that needs a state-level attacker is not. Then consider whether anyone has reason to try.';

function fmtDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

// ── Page ──────────────────────────────────────────────────────────────────────

// The page. Reads the risk id from the address, loads the risk and its answer,
// and owns the one edit form shared by the Rationale and Context cards (they
// save through the same PUT, so only one may be in edit mode at a time). Also
// owns the CISO's validate/return form and the toast.
export function RiskDetailPage() {
  const { id }        = useParams();
  // The risk-creation wizard hands over here (?panel=coverage) instead of asking
  // the analyst to survey controls before the risk exists. Arriving on a folded
  // panel would hide the very thing they were sent to do.
  const [searchParams] = useSearchParams();
  const focusCoverage  = searchParams.get('panel') === 'coverage';
  const location       = useLocation();
  const navigate      = useNavigate();
  const { user } = useAuth();

  const [risk,       setRisk]       = useState(null);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState(null);
  // Which risk-row panel is currently being edited (only one at a time, since
  // all three share one form + one save endpoint): null | 'rationale' | 'context' | 'currentRisk'
  const [editingPanel, setEditingPanel] = useState(null);
  const [saving,     setSaving]     = useState(false);
  const [saveErr,    setSaveErr]    = useState('');
  const [showValidate,  setShowValidate]  = useState(false);
  const [validateAction, setValidateAction] = useState('validate');
  const [validateNotes,  setValidateNotes]  = useState('');
  const [validateError,  setValidateError]  = useState('');
  const [validateBusy,   setValidateBusy]   = useState(false);
  // { message, variant: 'success' | 'error' } shown for 4 seconds; see showToast.
  const [toast,      setToast]      = useState(null);
  // Business (simple) or expert view — the person's saved choice. Expert view
  // shows the numbers and the per-dimension (C/I/A) breakdowns.
  const { mode: viewMode, canUseExpert, setMode: setViewMode,
          saveDefault, isDirty: viewModeDirty } = useViewMode();
  const simpleMode = viewMode !== 'expert';

  // Which question sections are open. Only the one asked about opens: the
  // address names it (#why from a report's risk answer), the risk-creation
  // wizard sends the analyst to the objectives (?panel=coverage), and otherwise
  // the answer at the top is enough until the reader opens one.
  const [openSections, setOpenSections] = useState(() => new Set(
    [sectionFromHash(location.hash) || (focusCoverage ? 'why' : null)].filter(Boolean)));
  // Open or fold one question section (the chevron in its header).
  const toggleSection = (sectionKey) => setOpenSections((cur) => {
    const next = new Set(cur);
    if (next.has(sectionKey)) next.delete(sectionKey); else next.add(sectionKey);
    return next;
  });
  // Open a section and scroll to it, or to one record inside it (elementId).
  // Passed to the diagrams and the readiness checklist as `onGo`.
  const goToSection = useCallback((sectionKey, elementId = sectionKey) => {
    setOpenSections((cur) => new Set(cur).add(sectionKey));
    // After the section has rendered open.
    // A box in a diagram lands on its record; the record is lit briefly so the
    // eye finds it (relation diagrams, owner 2026-11-19).
    // setTimeout 0 waits for React to draw the newly opened section, so the
    // element exists before we look for it.
    setTimeout(() => {
      const el = document.getElementById(elementId);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: elementId === sectionKey ? 'start' : 'center' });
      if (elementId !== sectionKey) {
        el.classList.add(styles.landed);
        setTimeout(() => el.classList.remove(styles.landed), 2200);
      }
    }, 0);
  }, []);
  // Arriving from a picture elsewhere (the system's risks): the address names the
  // section, the navigation state the record to land on.
  useEffect(() => {
    const sectionKey = sectionFromHash(location.hash);
    if (sectionKey) goToSection(sectionKey, location.state?.go || sectionKey);
  }, [location.hash, location.state, goToSection]);
  // The answer is re-read whenever the risk is (an edit may change any of it).
  const [answerVersion, setAnswerVersion] = useState(0);
  const [answer, setAnswer] = useState(null);
  // `live` stops a slow answer for a previous risk (or an earlier version)
  // overwriting a newer one. A failed fetch just hides the answer box; the
  // rest of the page still works from GET /risks/:id.
  useEffect(() => {
    if (!id) return undefined;
    let live = true;
    getRiskAnswer(id).then((data) => { if (live) setAnswer(data); }).catch(() => { if (live) setAnswer(null); });
    return () => { live = false; };
  }, [id, answerVersion]);



  // Edit form state: a copy of the editable fields of `risk` (see formFromRisk).
  // Several read-only panels read probabilities from here too.
  const [form, setForm] = useState({});

  // Extracts editable form fields from a risk API response. Used both when
  // loading fresh data and when cancelling an edit (to discard unsaved changes).
  function formFromRisk(data) {
    // The ?? chains fall back to older fields for risks recorded before the
    // inherent/residual split: the threat's own likelihood, then the current one.
    return {
      probability_c: data.probability_c,
      probability_i: data.probability_i,
      probability_a: data.probability_a,
      inherent_probability_c: data.inherent_probability_c ?? data.threat_prob_c ?? data.probability_c,
      inherent_probability_i: data.inherent_probability_i ?? data.threat_prob_i ?? data.probability_i,
      inherent_probability_a: data.inherent_probability_a ?? data.threat_prob_a ?? data.probability_a,
      residual_impact_c: data.residual_impact_c ?? data.impact_c,
      residual_impact_i: data.residual_impact_i ?? data.impact_i,
      residual_impact_a: data.residual_impact_a ?? data.impact_a,
      inherent_impact_rationale:       data.inherent_impact_rationale       || '',
      inherent_probability_rationale:  data.inherent_probability_rationale  || '',
      residual_impact_rationale:       data.residual_impact_rationale       || '',
      residual_probability_rationale:  data.residual_probability_rationale  || '',
      treatment_decision:  data.treatment_decision || '',
      no_action_required:  data.no_action_required || false,
      rationale:    data.rationale || '',
      review_date:  data.review_date ? data.review_date.slice(0, 10) : '',
    };
  }

  // Fetch the risk. Called on arrival and after every change anywhere on the
  // page (child sections receive it as `onChange`). The page stays drawn while
  // it reloads (only the thin loading bar shows), so the scroll position holds.
  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const data = await getRisk(id);
      setRisk(data);
      setAnswerVersion((v) => v + 1);
      setForm(formFromRisk(data));
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load risk.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  // Runs on arrival and whenever the id in the address changes (load depends on id).
  useEffect(() => { load(); }, [load]);

  // Update one field of the edit form.
  function handleFormChange(key, val) {
    setForm(f => ({ ...f, [key]: val }));
  }

  // Save the Rationale or Context card. A rationale is required by this page
  // (not only by the API), so an empty one is refused before sending.
  async function handleSave() {
    setSaveErr('');
    if (!form.rationale.trim()) { setSaveErr('Rationale is required.'); return; }
    setSaving(true);
    try {
      await updateRisk(id, {
        // Probability is derived from the per-control judgements on the Threat
        // Coverage panel — no longer a manual lever here (backend ignores it too).
        inherent_probability_c: form.inherent_probability_c,
        inherent_probability_i: form.inherent_probability_i,
        inherent_probability_a: form.inherent_probability_a,
        // Impact is derived from the system's assets (Option A) — never sent from here.
        inherent_probability_rationale:  form.inherent_probability_rationale  || null,
        residual_probability_rationale:  form.residual_probability_rationale  || null,
        treatment_decision:  form.treatment_decision || null,
        no_action_required:  Boolean(form.no_action_required),
        rationale:    form.rationale,
        review_date:  form.review_date || null,
      });
      await load();
      setEditingPanel(null);
      showToast('Risk updated.');
    } catch (err) {
      setSaveErr(err.response?.data?.error || 'Save failed.');
    } finally {
      setSaving(false);
    }
  }

  // Archive (CISO/admin). Note: archiveRisk sends DELETE /risks/:id, and the
  // API no longer has that route — it was replaced by POST /risks/:id/retire,
  // which needs a reason. See the issue list in the commenting PR.
  async function handleArchive() {
    if (!window.confirm('Archive this risk? It will no longer appear in reports.')) return;
    try {
      await archiveRisk(id);
      navigate(-1);
    } catch (err) {
      showToast(err.response?.data?.error || 'Archive failed.', 'error');
    }
  }

  // A returned risk goes back to the CISO's queue (returned → pending).
  async function handleResubmit() {
    if (!window.confirm('Resubmit this risk for validation? It will return to the CISO’s queue.')) return;
    try {
      await resubmitRisk(id);
      load();
      showToast('Risk resubmitted for validation.');
    } catch (err) {
      showToast(err.response?.data?.error || 'Resubmit failed.', 'error');
    }
  }

  // Archive a returned risk instead of reworking it. The API records it as
  // "raised in error", so it drops out of the management figures.
  async function handleDiscard() {
    const reason = window.prompt('Discard this returned risk? It will be archived. Optionally note a reason:');
    if (reason === null) return; // cancelled
    try {
      await discardRisk(id, { notes: reason });
      navigate(-1);
    } catch (err) {
      showToast(err.response?.data?.error || 'Discard failed.', 'error');
    }
  }

  // Submit the CISO's validate or return. Returning needs notes of at least 10
  // characters (the analyst must be told what to fix); the API refuses
  // shorter notes too (governance/validateController.js).
  async function handleValidateSubmit() {
    if (validateAction === 'return' && validateNotes.trim().length < 10) {
      setValidateError('Return notes are required (min 10 characters).');
      return;
    }
    setValidateError('');
    setValidateBusy(true);
    try {
      await validateRisk(risk.id, {
        action: validateAction,
        notes: validateAction === 'return' ? validateNotes.trim() : undefined,
      });
      setShowValidate(false);
      setValidateNotes('');
      load();
      showToast(`Risk ${validateAction === 'validate' ? 'validated' : 'returned'}.`);
    } catch (err) {
      setValidateError(err.response?.data?.error || 'Action failed. Please try again.');
    } finally {
      setValidateBusy(false);
    }
  }

  // Show a short message at the foot of the screen for 4 seconds.
  function showToast(message, variant = 'success') {
    setToast({ message, variant });
    setTimeout(() => setToast(null), 4000);
  }




  // Who may edit the risk's own record (rationale, context, treatment,
  // exceptions, security actions): CISO and admin always; a risk analyst only
  // while the risk is pending or returned (once validated it is the CISO's).
  // This is by ROLE, while the API checks capabilities (risks.write, and
  // exceptions.accept for exceptions), so the two can disagree — see the
  // issue list in the commenting PR.
  const canEdit = risk && (
    user?.role === 'ciso' || user?.role === 'admin' ||
    (user?.role === 'risk_analyst' && ['pending', 'returned'].includes(risk.validation_status))
  );

  // Only the CISO validates, and only a risk awaiting it.
  const canValidate = risk && user?.role === 'ciso' &&
    ['pending', 'returned'].includes(risk.validation_status);

  const canArchive = risk && (user?.role === 'ciso' || user?.role === 'admin');

  // Rework affordances on a returned risk. Originator = composer (identified_by)
  // or the derived owner of its department, mirroring the backend guard.
  const isOriginator = risk &&
    (risk.identified_by_id === user?.id || (risk.owner_user_ids || []).includes(user?.id));
  const isReturned = risk && risk.validation_status === 'returned';
  // Resubmit (returned → pending): the originating analyst, or a ciso/admin acting
  // on their behalf (resubmit_risk's role gate was dropped in v74).
  const canResubmit = isReturned &&
    ((user?.role === 'risk_analyst' && isOriginator) ||
     user?.role === 'ciso' || user?.role === 'admin');
  // Discard (archive a returned risk): analyst-only — ciso/admin use Archive, which
  // works in any state.
  const canDiscard = isReturned && user?.role === 'risk_analyst' && isOriginator;

  // Per-panel edit flags (one risk-row panel editable at a time).
  const anyEditing       = editingPanel !== null;
  const editingRationale = editingPanel === 'rationale';
  const editingContext   = editingPanel === 'context';

  // Cancel any in-progress risk-row edit and discard unsaved changes.
  function handleCancel() {
    setEditingPanel(null);
    setSaveErr('');
    if (risk) setForm(formFromRisk(risk));
  }

  return (
    <Shell>
      <div className={styles.page}>

        {/* ── header ── */}
        <div className={styles.pageHeader}>
          <BackButton fallback="/dashboard" />
          <div className={styles.headingGroup}>
            <h1 className={styles.heading}>
              {risk
                ? <>{risk.system_name} <span className={styles.headingThreat}>{risk.threat_name}</span><EntityKind kind="risk" /> <HelpDot k="risk.detail.title" placement="bottom" /></>
                : 'Risk Detail'
              }
            </h1>
            {risk && (
              <span className={`${styles.statusBadge} ${STATUS_CLASS[risk.validation_status] || ''}`}>
                {risk.validation_status}
              </span>
            )}
          </div>
          <div className={styles.headerActions}>
            {risk && (
              <ViewModeToggle
                mode={viewMode}
                setMode={setViewMode}
                canUseExpert={canUseExpert}
                isDirty={viewModeDirty}
                saveDefault={saveDefault}
              />
            )}
            {/* Header actions are hidden while a card is in edit mode, so
                nobody validates or archives over unsaved changes. */}
            {canValidate && !anyEditing && (
              <button
                className={styles.btnValidate}
                onClick={() => { setShowValidate(v => !v); setValidateError(''); }}
              >
                {showValidate ? 'Cancel' : 'Validate / Return'}
              </button>
            )}
            {canResubmit && !anyEditing && (
              <button className={styles.btnValidate} onClick={handleResubmit}>Resubmit for validation</button>
            )}
            {canDiscard && !anyEditing && (
              <button className={styles.btnArchive} onClick={handleDiscard}>Discard</button>
            )}
            {canArchive && !anyEditing && (
              <button className={styles.btnArchive} onClick={handleArchive}>Archive</button>
            )}
          </div>
        </div>

        {loading && <div className={styles.loadingBar} />}
        {/* A load error replaces the page only when there is nothing to show;
            a failed RE-load keeps the risk already on screen. */}
        {!loading && error && !risk && <p className={styles.errorMsg}>{error}</p>}

        {/* ── Inline validation panel ── */}
        {risk && canValidate && (
          <ValidationPanel
            risk={risk}
            open={showValidate}
            action={validateAction}
            notes={validateNotes}
            error={validateError}
            busy={validateBusy}
            onActionChange={a => { setValidateAction(a); setValidateError(''); }}
            onNotesChange={setValidateNotes}
            onSubmit={handleValidateSubmit}
            onGo={goToSection}
          />
        )}

        {risk && (
          <div className={styles.body}>

            {/* ── return notes (shown when risk has been returned by CISO) ── */}
            {risk.validation_notes && (
              <section className={`${styles.card} ${styles.cardReturned}`}>
                <h2 className={styles.cardTitle}>Return Notes <HelpDot k="risk.detail.return_notes" placement="bottom" /></h2>
                <p className={styles.rationaleText}>{risk.validation_notes}</p>
              </section>
            )}


            {/* ── The answer (docs/insights-drilldown.md): how bad, why, what is
                   being done, who decided — the questions people bring to a risk.
                   Each section below answers one of them and opens on its own
                   address (#score, #why, #work, #decision, #about), so a report
                   or question page lands on the answer it was asked for. ── */}
            {/* The sections below fold to pictures (relation diagrams, owner
                2026-11-19): each box opens its section at that record. */}
            {/* key={answerVersion} remounts the answer after each reload so it
                drops any state it kept from the previous version. */}
            {answer && <RiskAnswer key={answerVersion} riskId={risk.id} answer={answer} lead={sectionFromHash(location.hash) || 'score'} />}

            <RiskSection id="score" question="How bad is it?" helpKey="risk_answer.score" summary="The score on each dimension, and how it has changed"
              open={openSections.has('score')} onToggle={() => toggleSection('score')}
              picture={answer && <RiskScoreDiagram answer={answer} onGo={goToSection} />}>
              <ResidualRiskPanel risk={risk} form={form} simpleMode={simpleMode} />
              {!simpleMode && <ResidualHistoryPanel riskId={risk.id} />}
            </RiskSection>

            <RiskSection id="why" question="Why this score?" helpKey="risk_answer.why" summary="The control objectives against this threat on this system"
              open={openSections.has('why')} onToggle={() => toggleSection('why')}>
              <LinkedControlsSection
                risk={risk}
                canEdit={user?.role === 'ciso' || user?.role === 'risk_analyst' || user?.role === 'admin'}
                onChange={load}
                navigate={navigate}
                isExpert={!simpleMode}
                startOpen={focusCoverage}
              />
            </RiskSection>

            <RiskSection id="components" question="Which components are vulnerable?" helpKey="risk.section.components"
              summary="The system's components, and those marked vulnerable to this threat"
              open={openSections.has('components')} onToggle={() => toggleSection('components')}
              picture={<VulnerableComponentsDiagram risk={risk} onGo={goToSection} />}>
              <LinkedComponentsSection
                risk={risk}
                canEdit={user?.role === 'ciso' || user?.role === 'risk_analyst' || user?.role === 'admin'}
                onChange={load}
              />
            </RiskSection>

            <RiskSection id="work" question="What is being done?" helpKey="risk_answer.work" summary="The security actions for this risk and their items"
              open={openSections.has('work')} onToggle={() => toggleSection('work')}>
              {form.no_action_required
                ? <p className={styles.cardHint}>Marked &ldquo;no action required&rdquo;: current controls are judged sufficient. See <em>Who decided what?</em></p>
                : <div id="risk-section-actions"><GapActionSection risk={risk} canEdit={canEdit} user={user} onChange={load} /></div>}
            </RiskSection>

            <RiskSection id="decision" question="Who decided what?" helpKey="risk_answer.decision" summary="Treatment, exceptions, validation and the views recorded on decisions"
              open={openSections.has('decision')} onToggle={() => toggleSection('decision')}
              picture={answer && <DecisionDiagram answer={answer} risk={risk} onGo={goToSection} />}>
              <TreatmentPanel
                risk={risk} form={form} canEdit={canEdit}
                onChange={handleFormChange}
                onActionChange={load}
              />
              <div className={styles.metaGrid}>
                <MetaRow label="Validation" id="risk-validation" value={risk.validation_status} />
                {risk.validated_at && <MetaRow label="Validated" value={`${fmtDate(risk.validated_at)}${risk.validated_by_name ? `, by ${risk.validated_by_name}` : ''}`} />}
              </div>
              <RecordedViews riskId={risk.id} />
            </RiskSection>

            {/* "About" is forced open while a card is being edited, so its
                Save button cannot be folded away. */}
            <RiskSection id="about" question="About this risk" helpKey="risk.section.about" summary="What the risk is, the system, threat, assets exposed, owner and dates"
              open={openSections.has('about') || anyEditing} onToggle={() => toggleSection('about')}
              picture={<AboutRiskDiagram risk={risk} onGo={goToSection} />}>
            {/* ── rationale ── */}
            <section id="risk-rationale" className={`${styles.card} ${editingRationale ? styles.cardEditing : ''}`}>
              <div className={styles.cardHeaderRow}>
                <h2 className={styles.cardTitle}>Rationale <HelpDot k="risk.detail.rationale" placement="bottom" /></h2>
                <div className={styles.cardHeaderActions}>
                  <PanelEditButtons
                    canEdit={canEdit}
                    editing={editingRationale}
                    onEdit={() => setEditingPanel('rationale')}
                    onCancel={handleCancel}
                    onSave={handleSave}
                    saving={saving}
                  />
                </div>
              </div>
              <p className={styles.cardHint}>What is the risk we are rating?</p>
              {editingRationale
                ? <textarea
                    className={styles.textarea}
                    value={form.rationale}
                    onChange={e => handleFormChange('rationale', e.target.value)}
                    rows={4}
                  />
                : <p className={styles.rationaleText}>{risk.rationale || '—'}</p>
              }
              {editingRationale && saveErr && <p className={styles.saveErr}>{saveErr}</p>}
            </section>

            {/* ── context card ── */}
            <section className={`${styles.card} ${editingContext ? styles.cardEditing : ''}`}>
              <div className={styles.cardHeaderRow}>
                <h2 className={styles.cardTitle}>Context <HelpDot k="risk.detail.context" placement="bottom" /></h2>
                <div className={styles.cardHeaderActions}>
                  <PanelEditButtons
                    canEdit={canEdit}
                    editing={editingContext}
                    onEdit={() => setEditingPanel('context')}
                    onCancel={handleCancel}
                    onSave={handleSave}
                    saving={saving}
                  />
                </div>
              </div>
              <p className={styles.cardHint}>What are the things associated with this risk?</p>
              <div className={styles.metaGrid}>
                <MetaRow
                  label="System" id="risk-system"
                  value={risk.system_name
                    ? `${risk.system_name} (C${risk.impact_c ?? '–'} I${risk.impact_i ?? '–'} A${risk.impact_a ?? '–'})`
                    : '—'
                  }
                />
                <MetaRow label="Threat" id="risk-threat" value={risk.threat_name} />
                <MetaRow label="Category"   value={risk.threat_category} />
                <MetaRow label="Department" value={risk.department_name} />
                <MetaRow
                  label="Exposed information assets"
                  value={
                    (risk.system_assets || []).length > 0
                      ? (
                        <span className={styles.assetList} id="risk-assets">
                          {risk.system_assets.map(a => (
                            <span key={a.id} id={`risk-asset-${a.id}`} className={styles.assetListItem}>
                              {a.name} (C{a.c ?? '–'} I{a.i ?? '–'} A{a.a ?? '–'})
                            </span>
                          ))}
                        </span>
                      )
                      : '— (none linked to system)'
                  }
                />
                <MetaRow label="Identified by" value={risk.identified_by_name} />
                {/* Derived (v108): a risk belongs to the department that owns its
                    system, so the owner is that department's IAO — or the SIRO
                    where it has none. Not editable, and there is nothing to
                    reassign: a risk moves owner when its SYSTEM moves. */}
                <MetaRow
                  label="Risk Owner" id="risk-owner"
                  value={
                    <span className={styles.ownerRow}>
                      {risk.owner_name || '\u2014'}
                      {risk.owner_is_siro_fallback && (
                        <span
                          className={styles.ownerFallback}
                          title={`${risk.department_name || 'This department'} has no Information Asset Owner, so its risks are owned by the SIRO.`}
                        >via SIRO</span>
                      )}
                    </span>
                  }
                />
                <MetaRow label="Review date" id="risk-review"
                  value={editingContext
                    ? (
                      <DateField
                        className={styles.inputDate}
                        value={form.review_date}
                        onChange={e => handleFormChange('review_date', e.target.value)}
                      />
                    )
                    : fmtDate(risk.review_date)
                  }
                />
                {!editingContext && <MetaRow label="Created" value={fmtDate(risk.created_at)} />}
              </div>
              {editingContext && saveErr && <p className={styles.saveErr}>{saveErr}</p>}
            </section>

            </RiskSection>

          </div>
        )}
      </div>

      {toast && (
        <div className={`${styles.toast} ${styles[`toast_${toast.variant}`]}`} role="status">
          {toast.message}
        </div>
      )}
    </Shell>
  );
}

// One label / value line in a card. `id` lets a diagram box scroll to it.
function MetaRow({ label, value, id }) {
  return (
    <div className={styles.metaRow} id={id}>
      <span className={styles.metaLabel}>{label}</span>
      <span className={styles.metaValue}>{value ?? '—'}</span>
    </div>
  );
}

// The page's question sections (docs/insights-drilldown.md). A section is the
// only thing that folds: the panels inside it are laid out flat (InSection), so
// the reader opens one question and sees its whole answer without a second fold.
const QUESTION_SECTIONS = ['score', 'why', 'components', 'work', 'decision', 'about'];
// '#why' → 'why'; anything that is not one of the sections → null.
function sectionFromHash(hash) {
  const sectionKey = (hash || '').replace(/^#/, '');
  return QUESTION_SECTIONS.includes(sectionKey) ? sectionKey : null;
}
// True inside a RiskSection. CollapsibleCard reads it and draws itself flat
// (no fold of its own) when it is inside one.
const InSection = createContext(false);

// One question section. Props: id (also the address hash), question (the
// heading), helpKey (help text for the ⓘ), summary (one line shown when
// folded and there is no picture), open + onToggle (owned by the page, so the
// address and the diagrams can open it), picture, children (the panels).
// `picture` (a diagram) is the section's folded view, and stays at its head when
// open: each box in it opens the section at its record.
function RiskSection({ id, question, helpKey, summary, open, onToggle, picture, children }) {
  return (
    <section id={id} className={`${styles.questionSection} ${open ? styles.questionOpen : ''}`}>
      <div className={styles.questionHeaderRow}>
        <button type="button" className={styles.questionHeader} aria-expanded={open} onClick={onToggle}>
          <FoldChevron open={open} />
          <h2 className={styles.questionTitle}>{question}</h2>
          {!open && !picture && <span className={styles.questionSummary}>{summary}</span>}
        </button>
        <HelpDot k={helpKey} placement="bottom" />
      </div>
      {picture && <div className={styles.questionPicture}>{picture}</div>}
      {open && <div className={styles.questionBody}><InSection.Provider value={true}>{children}</InSection.Provider></div>}
    </section>
  );
}

// ── Collapsible card wrapper ─────────────────────────────────────────────────
// A panel with a title, an optional one-line description and its body. On its
// own it can fold down to title + description (+ collapsedSummary, the line
// it would have said); inside a RiskSection it is drawn flat instead, because
// only sections fold. Props: title, description (+ descriptionTip, an ⓘ after
// it), helpKey, defaultCollapsed, collapsedSummary, id, editing (highlights
// the card and opens it), headerActions (buttons on the right of the title).
function CollapsibleCard({ title, description, descriptionTip, helpKey, helpPlacement = 'bottom', defaultCollapsed = false, collapsedSummary = null, className = '', id, editing = false, headerActions, children }) {
  const flat = useContext(InSection);
  const [collapsed, setCollapsed] = useState(defaultCollapsed && !flat);
  const toggle = () => setCollapsed(c => !c);
  // `headerActions` shows on a folded card, so a panel that both folds and edits
  // can offer an Edit button that appears to do nothing. Entering edit mode
  // opens the panel; leaving it does not re-fold, since the reader is now
  // looking at what they came for.
  useEffect(() => { if (editing) setCollapsed(false); }, [editing]);
  if (flat) {
    return (
      <div id={id} className={`${styles.subPanel} ${className} ${editing ? styles.cardEditing : ''}`}>
        <div className={styles.cardHeaderRow}>
          <h3 className={styles.subPanelTitle}>{title}</h3>
          {helpKey && <HelpDot k={helpKey} placement={helpPlacement} label={typeof title === 'string' ? `About ${title}` : undefined} />}
          {headerActions && <div className={styles.cardHeaderRight}><div className={styles.cardHeaderActions}>{headerActions}</div></div>}
        </div>
        {description && <p className={styles.cardHint}>{description}{descriptionTip}</p>}
        {children}
      </div>
    );
  }
  return (
    <section
      id={id}
      className={`${styles.card} ${className} ${editing ? styles.cardEditing : ''} ${collapsed ? styles.cardCollapsed : ''}`}
    >
      <div className={styles.cardHeaderRow}>
        <button
          type="button"
          className={styles.cardHeaderToggle}
          onClick={toggle}
          aria-expanded={!collapsed}
        >
          <h2 className={styles.cardTitle}>{title}</h2>
        </button>
        {helpKey && <HelpDot k={helpKey} placement={helpPlacement} label={typeof title === 'string' ? `About ${title}` : undefined} />}
        <div className={styles.cardHeaderRight}>
          {headerActions && <div className={styles.cardHeaderActions}>{headerActions}</div>}
          <button
            type="button"
            className={styles.chevronBtn}
            onClick={toggle}
            aria-label={collapsed ? 'Expand' : 'Collapse'}
          >
            <span className={styles.collapseChevron} aria-hidden="true">
              <FoldChevron open={!collapsed} />
            </span>
          </button>
        </div>
      </div>
      {description && <p className={styles.cardHint}>{description}{descriptionTip}</p>}
      {/* A folded panel that shows nothing but its title makes the reader open
          it to find out whether it needed opening. The summary is what the
          panel would have said. */}
      {collapsed && collapsedSummary}
      {!collapsed && children}
    </section>
  );
}

// Per-panel edit controls. Read mode → [Edit]; transactional edit → [Cancel][Save];
// live-edit panel (changes save instantly) → [Done]. Renders nothing without canEdit.
function PanelEditButtons({ canEdit, editing, live, onEdit, onCancel, onSave, onDone, saving }) {
  if (!canEdit) return null;
  if (!editing) {
    return <button type="button" className={styles.btnEdit} onClick={onEdit}>Edit</button>;
  }
  if (live) {
    return <button type="button" className={styles.btnEdit} onClick={onDone}>Done</button>;
  }
  return (
    <>
      <button type="button" className={styles.btnCancel} onClick={onCancel} disabled={saving}>Cancel</button>
      <button type="button" className={styles.btnSave} onClick={onSave} disabled={saving}>
        {saving ? 'Saving…' : 'Save'}
      </button>
    </>
  );
}

// ── Treatment ────────────────────────────────────────────────────────────────

// The four ISO 27005 treatment choices, with the hint shown beside each.
// `value` is what is stored in risks.treatment_decision.
const TREATMENT_OPTIONS = [
  { value: 'avoid',    label: 'Avoid',    hint: 'Eliminate the activity that creates the risk' },
  { value: 'mitigate', label: 'Mitigate', hint: 'Apply controls to reduce likelihood and/or impact' },
  { value: 'transfer', label: 'Transfer', hint: 'Insurance, contract, or third-party assumption' },
  { value: 'accept',   label: 'Accept',   hint: 'Record an exception with a review date' },
];

// Props: risk, form (the page's edit form, for the current values), canEdit,
// onChange (updates the page's form), onActionChange (reloads the risk).
// Unlike the Rationale/Context cards there is no Save button: each tick or
// radio choice is saved at once with PATCH /risks/:id/treatment.
// The treatment decision and any acceptance: half of "Who decided what?".
// The risk's security actions are "What is being done?" (GapActionSection).
function TreatmentPanel({ risk, form, canEdit, onChange, onActionChange }) {
  const noAction = Boolean(form.no_action_required);
  const decision = form.treatment_decision || '';
  // The organisation's action threshold (the risk appetite, org_config). At or
  // above it "no action required" may not be ticked; a database trigger
  // refuses it too. 12 is the shipped default, used if the API sends none.
  const threshold = risk.mandatory_action_score ?? 12;
  const atOrAboveThreshold = (risk.risk_score ?? 0) >= threshold;
  const exceptions = risk.exceptions || [];
  const activeException = exceptions.find(e => e.status === 'active') || null;

  const [treatBusy, setTreatBusy] = useState(false);
  const [treatErr,  setTreatErr]  = useState('');
  const [excModal,  setExcModal]  = useState(null); // { mode, exception? }

  // Optimistic: the page's form shows the new choice straight away, then the
  // change is saved. The PATCH always sends BOTH fields, so the one not being
  // changed is taken from the current form. Either way the risk is reloaded,
  // so after a refusal the screen shows what was really stored.
  async function handleTreatmentChange(field, value) {
    setTreatErr('');
    onChange(field, value);
    setTreatBusy(true);
    try {
      await patchRiskTreatment(risk.id, {
        treatment_decision: field === 'treatment_decision' ? value : (form.treatment_decision || null),
        no_action_required: field === 'no_action_required' ? value : noAction,
      });
      onActionChange();
    } catch (err) {
      setTreatErr(err.response?.data?.error || 'Could not save treatment change.');
      onActionChange();
    } finally {
      setTreatBusy(false);
    }
  }

  return (
    <CollapsibleCard
      id="risk-section-treatment-decision"
      title="Treatment"
      helpKey="risk.detail.security_action"
      description="What has been decided about this risk?"
    >
      <label className={styles.checkboxRow}>
        {/* Disabled at or above the threshold, but only while unticked: a
            risk already marked can still be unticked after its score rose. */}
        <input
          type="checkbox"
          checked={noAction}
          disabled={!canEdit || treatBusy || (atOrAboveThreshold && !noAction)}
          onChange={e => handleTreatmentChange('no_action_required', e.target.checked)}
        />
        <span>
          <strong>No action required</strong> — current controls are sufficient
          {atOrAboveThreshold && (
            <span className={styles.thresholdNote}>
              {' '}— forbidden: this risk scores <em>{risk.risk_score}</em> (mandatory at ≥ <em>{threshold}</em>)
            </span>
          )}
        </span>
      </label>

      {!noAction && (
        <div id="risk-section-treatment" className={styles.treatmentRadios}>
          {TREATMENT_OPTIONS.map(t => (
            <label key={t.value} className={`${styles.treatmentRadio} ${decision === t.value ? styles.treatmentRadioActive : ''}`}>
              <input
                type="radio"
                name="treatment_decision"
                value={t.value}
                checked={decision === t.value}
                disabled={!canEdit || treatBusy}
                onChange={() => handleTreatmentChange('treatment_decision', t.value)}
              />
              <span className={styles.treatmentLabel}>{t.label}</span>
              <span className={styles.treatmentHint}>{t.hint}</span>
            </label>
          ))}
        </div>
      )}

      {treatErr && <p className={styles.saveErr}>{treatErr}</p>}

      {/* Acceptance exception — visible whenever there's an active exception
          OR the user has picked 'accept' but not yet recorded one. */}
      {!noAction && (decision === 'accept' || activeException) && (
        <ExceptionSection
          risk={risk}
          canEdit={canEdit}
          activeException={activeException}
          onOpenModal={setExcModal}
        />
      )}

      {excModal && (
        <ExceptionFormModal
          mode={excModal.mode}
          riskId={risk.id}
          exception={excModal.exception}
          onClose={() => setExcModal(null)}
          onSuccess={() => { setExcModal(null); onActionChange(); }}
        />
      )}
    </CollapsibleCard>
  );
}

// ── Gap-driven security actions (docs/security-actions.md) ───────────────────
// Label for an action item's `change_kind` (from the API). The control kinds
// are history only since v154: new items are always components.
const CHANGE_KIND_LABEL = {
  control_add: 'Add control', control_improve: 'Improve control',
  component_add: 'Add component', component_improve: 'Improve component',
};

// The whole gap-driven action area: a "build from gap" wizard + the risk's
// actions, each with its items and per-item completion.
// Props: risk, canEdit (may build an action), user, onChange (reload the risk).
// State: actions (null while loading), building (the builder is open), err.
function GapActionSection({ risk, canEdit, user, onChange }) {
  const { hasCapability } = useAuth();
  const canAccept = hasCapability('actions.adopt');   // CISO / admin
  const [actions, setActions] = useState(null);
  const [building, setBuilding] = useState(false);
  const [err, setErr] = useState('');

  // On failure the list shows empty with the API's error above it.
  async function load() {
    try { setActions(await getRiskActions(risk.id)); setErr(''); }
    catch (e) { setActions([]); setErr(e.response?.data?.error || 'Failed to load actions.'); }
  }
  // Re-read the actions for a new risk, and whenever the page reloads the risk
  // (risk.controls is a new array after every reload). `load` is left out of
  // the dependencies because it is a new function on every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [risk.id, risk.controls]);
  // After a change here: re-read the actions, then reload the whole risk.
  async function refresh() { await load(); onChange?.(); }

  return (
    <div className={styles.gapActions}>
      <div className={styles.actionListHeader}>
        <h3 className={styles.subhead}>Security actions <HelpDot k="risk.detail.actions" placement="bottom" /></h3>
        {canEdit && !building && (
          <button className={styles.btnAddAction} onClick={() => setBuilding(true)}>+ Build from gap</button>
        )}
      </div>
      {err && <p className={styles.saveErr}>{err}</p>}
      {building && (
        <GapActionBuilder risk={risk}
          onCancel={() => setBuilding(false)}
          onCreated={() => { setBuilding(false); refresh(); }} />
      )}
      {actions === null ? <p className={styles.cardHint}>Loading…</p>
        : actions.length === 0 && !building
          ? <p className={styles.emptyMsg}>No security actions yet — build one from the coverage gap.</p>
          : actions.map(a => (
              <ActionCard key={a.id} risk={risk} action={a}
                canAccept={canAccept} user={user} onChange={refresh} />
            ))}
    </div>
  );
}

// The owner / comment (/ target) fields under one ticked candidate.
// Props: sel (this item's chosen values), users (for the owner list),
// onField(field, value), isControl. Since v154 every candidate is a component,
// so the builder always passes isControl={false} and the target picker below
// is never drawn; the notes that follow explain why it existed.
//
// `target` is what makes an action mean anything: the probability once THIS
// control is working. Nothing seeds it any more — it used to fall back to the
// threat inherent, which is "no control at all", so every action silently
// promised no improvement and Target Risk matched Current Risk register-wide.
//
// It is OPTIONAL, deliberately. Refusing to create the action without one would
// stop an analyst recording work they have decided to do but not yet estimated;
// the missing estimate is surfaced instead, matching the treatment of every
// other incompleteness in CIRKS.
function GapItemFields({ sel, users, onField, isControl }) {
  return (
    <div className={styles.gapItemFields}>
      <select className={styles.statusSelect} value={sel.owner_user_id || ''}
        onChange={e => onField('owner_user_id', e.target.value)} aria-label="Responsible owner">
        <option value="">(system owner)</option>
        {users.map(u => <option key={u.id} value={u.id}>{personLabel(u)}</option>)}
      </select>
      <input className={styles.gapCommentInput} placeholder="Comment / context…"
        value={sel.comment || ''} onChange={e => onField('comment', e.target.value)} />
      {isControl && (
        <span className={styles.gapTargetFields}>
          <span className={styles.gapTargetLabel}
            title="What the attack likelihood will be once this control is operational. One figure — applied across C/I/A, each capped by the threat's own ceiling. Leave blank if not yet estimated.">
            once working, likelihood
          </span>
          <ChipSelector
            value={sel.target}
            wordScale="probability"
            onChange={v => onField('target', v)}
          />
          {sel.target == null && <span className={styles.gapTargetHint}>not yet estimated</span>}
        </span>
      )}
    </div>
  );
}

// Select gap candidates → assign owners + comments → create one action.
// Props: risk, onCancel, onCreated. State: candidates (from GET
// /risks/:id/action-items/candidates: components to fix, objectives that
// cannot be fixed from here as `blocked`, and the default owner), users, sel
// (the ticked candidates keyed 'cmp:<component id>', each with its owner and
// comment), title, busy, err.
function GapActionBuilder({ risk, onCancel, onCreated }) {
  const [candidates, setCandidates]   = useState(null);
  const [users, setUsers] = useState([]);
  const [sel, setSel]     = useState({});          // key -> { owner_user_id, comment }
  const [title, setTitle] = useState('');
  const [busy, setBusy]   = useState(false);
  const [err, setErr]     = useState('');

  useEffect(() => {
    getActionItemCandidates(risk.id).then(c => {
      setCandidates(c);
      // Components not yet planned are mandatory — pre-select them. One already
      // planned in a live action on this risk is covered there; pre-selecting it
      // re-planned every component each time a second action was built.
      const init = {};
      (c.components || []).filter(cc => !cc.open_action)
        .forEach(cc => { init['cmp:' + cc.component_id] = { owner_user_id: '', comment: '' }; });
      setSel(init);
    // If candidates cannot be loaded the builder shows "no component needs
    // fixing" rather than an error.
    }).catch(() => setCandidates({ controls: [], components: [], default_owner: null }));
    getUsers().then(u => setUsers(u || [])).catch(() => {});
  }, [risk.id]);

  // Tick or untick a candidate. Only candidates already planned elsewhere can
  // be unticked; the rest are drawn as fixed, ticked boxes.
  function toggle(key) {
    setSel(s => { const n = { ...s }; if (n[key]) delete n[key]; else n[key] = { owner_user_id: '', comment: '' }; return n; });
  }
  // Set the owner or comment of one ticked candidate.
  function setField(key, field, val) { setSel(s => ({ ...s, [key]: { ...s[key], [field]: val } })); }

  // Build the item list from the ticked candidates and create the action. An
  // empty owner means "the system owner" (the API's default), so it is left
  // out rather than sent as ''.
  async function create() {
    setBusy(true); setErr('');
    const items = [];
    (candidates.components || []).forEach(cc => {
      const k = 'cmp:' + cc.component_id;
      if (sel[k]) items.push({ element_type: 'component', component_id: cc.component_id,
        owner_user_id: sel[k].owner_user_id || undefined, comment: sel[k].comment || undefined });
    });
    if (!items.length) { setErr('Select at least one component.'); setBusy(false); return; }
    try { await createGapAction(risk.id, { title: title.trim() || undefined, items }); onCreated(); }
    catch (e) { setErr(e.response?.data?.error || 'Failed to create action.'); setBusy(false); }
  }

  if (!candidates) return <p className={styles.cardHint}>Loading gap…</p>;

  // Anything ticked that a live action on this risk already plans — the same
  // work planned twice. Warned about, not refused: the user may know better
  // (the other action may be about to be cancelled).
  const duplicates = [
    ...(candidates.components || []).filter(cc => cc.open_action && sel['cmp:' + cc.component_id])
      .map(cc => ({ name: cc.name, action: cc.open_action })),
  ];
  // The "already planned in …" tag beside a candidate another action covers.
  const plannedTag = (a) => (
    <span className={styles.plannedTag} title={`Already planned in the ${a.status.replace(/_/g, ' ')} action “${a.title}”`}>
      already planned in “{a.title}”
    </span>
  );

  return (
    <div className={styles.actionForm}>
      <input className={styles.copyFromInput} placeholder="Action title (optional)…"
        value={title} onChange={e => setTitle(e.target.value)} />
      {candidates.default_owner && <p className={styles.cardHint}>Default owner: {candidates.default_owner.name} (system owner)</p>}
      {err && <p className={styles.saveErr}>{err}</p>}

      {/* v154: a security action fixes components. A control objective cannot be
          fixed directly — its state on the system follows its security solution. */}
      <p className={styles.cardHint}>
        A security action puts right the components that deliver this risk&rsquo;s control objectives. When they are
        working, the objectives they deliver come into place and the risk falls to what those objectives are judged
        to achieve.
      </p>
      <p className={styles.suggestLabel}>Components <span className={styles.suggestHint}>— every component that is missing or not working on this system is included</span> <HelpDot k="risk.detail.builder_components" placement="bottom" /></p>
      {(candidates.components || []).length === 0 && <p className={styles.cardHint}>No component on this system needs fixing for this risk.</p>}
      {(candidates.components || []).map(cc => {
        const k = 'cmp:' + cc.component_id;
        return (
          <div key={k} className={styles.gapCandRow}>
            <label className={styles.gapCandHead}>
              {cc.open_action
                ? <input type="checkbox" checked={!!sel[k]} onChange={() => toggle(k)} />
                : <input type="checkbox" checked disabled title="Mandatory — must be actioned" />}
              <span className={styles.gapKind}>{CHANGE_KIND_LABEL[cc.change_kind]}</span>
              <span className={styles.compType}><TypeBadge type={cc.component_type} variant="text" /></span>
              <span>{cc.name}</span>
              {cc.open_action && plannedTag(cc.open_action)}
            </label>
            {sel[k] && <GapItemFields sel={sel[k]} users={users} isControl={false}
              onField={(f, v) => setField(k, f, v)} />}
          </div>
        );
      })}

      {(candidates.blocked || []).length > 0 && (<>
        <p className={styles.suggestLabel}>Not in place, and not fixable from this risk <HelpDot k="risk.detail.builder_blocked" placement="bottom" /></p>
        {candidates.blocked.map(b => (
          <div key={b.control_id} className={styles.gapCandRow}>
            <span className={styles.gapCandHead}>
              <Link to={`/controls/${b.control_id}`}>{b.title}</Link>
            </span>
            <p className={styles.cardHint}>
              {b.reason === 'no_solution' && 'No security solution delivers this control objective yet. One has to be built for it before anything can be planned.'}
              {b.reason === 'choose_solution' && 'None of the security solutions that deliver it is in place on this system. Choose one on the system\u2019s Control objectives tab; its parts can then be planned here.'}
              {b.reason === 'part_elsewhere' && `Its security solution${b.solution ? `, ${b.solution},` : ''} is held back by a part that does not live on this system${b.parts ? ` (${b.parts})` : ''}. That part is fixed once, where it lives, not per risk.`}
            </p>
          </div>
        ))}
      </>)}

      {duplicates.length > 0 && (
        <div className={styles.dupWarning} role="alert">
          <strong>This would plan the same work twice.</strong>{' '}
          {duplicates.length === 1 ? 'This item is' : `These ${duplicates.length} items are`} already
          planned in a live action on this risk:
          <ul>
            {duplicates.map(d => <li key={d.name}>{d.name} — in &ldquo;{d.action.title}&rdquo;</li>)}
          </ul>
          Untick {duplicates.length === 1 ? 'it' : 'them'} unless that action is about to be cancelled.
        </div>
      )}

      <div className={styles.actionFormButtons}>
        <button className={styles.btnCancel} onClick={onCancel} disabled={busy}>Cancel</button>
        <button className={styles.btnSave} onClick={create} disabled={busy}>
          {busy ? 'Creating…' : duplicates.length ? 'Create anyway' : 'Create action'}
        </button>
      </div>
    </div>
  );
}

// One security action: status, title (a link to /actions/:id for readers
// with actions.read), owner, the CISO's Accept button while proposed, the
// baseline snapshotted at acceptance, and its items.
// Props: risk, action (from GET /risks/:id/actions), canAccept, user, onChange.
function ActionCard({ risk, action, canAccept, user, onChange }) {
  const navigate = useNavigate();
  const { hasCapability } = useAuth();
  const canOpen = hasCapability('actions.read');   // /actions/:id is capability-gated
  const [err, setErr] = useState('');
  async function accept() {
    setErr('');
    try { await acceptAction(risk.id, action.id); onChange(); }
    catch (e) { setErr(e.response?.data?.error || 'Failed to accept.'); }
  }
  return (
    <div className={styles.gapActionCard}>
      <div className={styles.gapActionHead}>
        <span className={`${styles.actionStatus} ${styles[`action_${action.status}`] || ''}`}>
          {action.status?.replace(/_/g, ' ')}
        </span>
        {canOpen ? (
          <button type="button" className={styles.gapActionTitleLink}
            title="Open this security action"
            onClick={() => navigate(`/actions/${action.id}`)}>
            {action.title}
          </button>
        ) : (
          <span className={styles.gapActionTitle}>{action.title}</span>
        )}
        {action.owner && <span className={styles.gapActionOwner}>owner: {action.owner.name}</span>}
        {canAccept && action.status === 'proposed' && (
          <button className={styles.btnSave} onClick={accept}>Accept (CISO)</button>
        )}
      </div>
      {action.baseline && (
        <p className={styles.cardHint}>Baseline at accept — score {action.baseline.score} ({action.baseline.c}/{action.baseline.i}/{action.baseline.a})</p>
      )}
      {err && <p className={styles.saveErr}>{err}</p>}
      <ul className={styles.gapItemList}>
        {action.items.map(it => (
          <ActionItemRow key={it.id} risk={risk} action={action} item={it}
            user={user} onChange={onChange} />
        ))}
      </ul>
    </div>
  );
}

// One item of an action, with the button that completes it when the viewer
// may (mayCompleteItem). A component item is completed with one click ("Mark
// operational"). A control item asks for the likelihood now it works first —
// but the API refuses to complete control items since v154 (409
// control_items_retired), so that path is history; see the issue list.
// State: confirming (the likelihood prompt is open), residual (the figure
// chosen in it), err.
function ActionItemRow({ risk, action, item, user, onChange }) {
  // The ceiling on every dimension: a control can only reduce the chance.
  const threatInherent = { c: risk.threat_prob_c, i: risk.threat_prob_i, a: risk.threat_prob_a };
  const [confirming, setConfirming] = useState(false);
  // One figure, not three (owner, 2026-09-18). It is expanded across C/I/A on
  // submit, each dimension capped by the threat's own inherent ceiling.
  // Start from the item's target. `item.target` is { c, i, a } (hence the
  // empty prefix); the second try covers probability_c/i/a field names.
  const [residual, setResidual] = useState(
    collapse(item.target, '') ?? collapse(item.target, 'probability_') ?? null);
  const [err, setErr] = useState('');
  const done = item.status === 'completed';
  // Planned, then judged unnecessary (0119 exclusion, 0121 threat-unlink). The
  // item stays on the record so the decision is visible — which only works if
  // the reason is visible with it, so the note the trigger filed is shown here
  // rather than left for the action's narrative page.
  const withdrawn = item.status === 'withdrawn';
  // The shared rule, mirroring the server's custom gate: ciso / risk_analyst /
  // admin, or the owner of this item's system. `canEdit` is deliberately NOT
  // consulted — it excludes the system owner, which is how the carve-out came
  // to be unreachable for the person named Responsible on every item.
  const canComplete = mayCompleteItem({
    actionStatus: action.status,
    itemStatus: item.status,
    role: user?.role,
    userId: user?.id,
    systemOwnerUserId: risk.system_owner_user_id,
  });

  async function doComplete(body) {
    setErr('');
    try { await completeActionItem(risk.id, item.id, body); onChange(); }
    catch (e) { setErr(e.response?.data?.error || 'Failed to complete.'); }
  }

  return (
    <li className={`${styles.gapItemRow} ${withdrawn ? styles.gapItemWithdrawn : ''}`}>
      <span className={styles.gapKind}>{CHANGE_KIND_LABEL[item.change_kind]}</span>
      {item.framework_ref && <span className={styles.tcRef}>{item.framework_ref}</span>}
      {item.component_type && <span className={styles.compType}><TypeBadge type={item.component_type} variant="text" /></span>}
      <span className={done ? styles.tcMuted : styles.gapItemLabel}>{item.label}</span>
      {item.owner && <span className={styles.gapItemOwner}>{item.owner.name}</span>}
      {item.target && <span className={styles.gapItemTarget} title="Target residual once operational">→ {item.target.c}/{item.target.i}/{item.target.a}</span>}
      {item.comment && (
        <span className={styles.gapItemComment} title={item.comment}>note</span>
      )}
      <span className={styles.gapItemStatus}>{done ? '✓ done' : item.status}</span>
      {withdrawn && (
        <span className={styles.gapItemWithdrawnNote}>
          {item.latest_note || 'Withdrawn — planned, then judged unnecessary.'}
          {item.withdrawn_by && <> — <strong>{item.withdrawn_by}</strong></>}
          {item.withdrawn_at && <> · {new Date(item.withdrawn_at).toLocaleDateString()}</>}
        </span>
      )}
      {canComplete && item.element_type === 'component' && (
        <button className={styles.componentAdd} onClick={() => doComplete({})}>Mark operational</button>
      )}
      {canComplete && item.element_type === 'control' && !confirming && (
        <button className={styles.componentAdd} onClick={() => setConfirming(true)}>Complete…</button>
      )}
      {confirming && (
        <span className={styles.gapResidConfirm}>
          <span title="The attack likelihood now this control is working. One figure — it is applied across confidentiality, integrity and availability, each capped by the threat's own ceiling.">
            likelihood now it is working
          </span>
          <ChipSelector
            value={residual}
            wordScale="probability"
            onChange={setResidual}
          />
          <button
            className={styles.btnSave}
            disabled={!(residual >= 1 && residual <= 5)}
            onClick={() => doComplete(expand(residual, threatInherent))}
          >Confirm</button>
          <button className={styles.btnCancel} onClick={() => setConfirming(false)}>Cancel</button>
        </span>
      )}
      {err && <span className={styles.saveErr}>{err}</span>}
    </li>
  );
}

// The acceptance (risk exception) box inside Treatment. With no active
// exception: a prompt and "+ Create exception". With one: its expiry (red when
// overdue, amber within 30 days), justification, who accepted it, and Renew /
// Revoke. The buttons only open ExceptionFormModal (via onOpenModal); the
// modal does the saving. Shown to `canEdit` viewers, but the API needs
// exceptions.accept (CISO, SIRO, admin) — see the issue list.
// (TreatmentPanel also passes `risk`, which is not used.)
function ExceptionSection({ canEdit, activeException, onOpenModal }) {
  if (!activeException) {
    return (
      <div id="risk-section-exceptions" className={styles.exceptionPrompt}>
        <span className={styles.exceptionPromptText}>
          Acceptance requires a time-bounded exception with a review cadence.
        </span>
        {canEdit && (
          <button
            type="button"
            className={styles.btnAddAction}
            onClick={() => onOpenModal({ mode: 'create' })}
          >
            + Create exception
          </button>
        )}
      </div>
    );
  }

  const exc = activeException;
  const days = exc.days_until_expiry;
  const expiryClass =
    days < 0  ? styles.exceptionOverdue
  : days <= 30 ? styles.exceptionDueSoon
  :              styles.exceptionOk;

  return (
    <div id="risk-section-exceptions" className={`${styles.exceptionCard} ${expiryClass}`}>
      <div className={styles.exceptionHeader}>
        <span className={styles.exceptionTitle}>Active exception <HelpDot k="risk.detail.active_exception" placement="bottom" /></span>
        <span className={styles.exceptionExpiry}>
          {days < 0
            ? `Overdue by ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'}`
            : `Expires in ${days} day${days === 1 ? '' : 's'} (${fmtDate(exc.expires_at)})`}
        </span>
      </div>
      <p className={styles.exceptionJust}>{exc.justification}</p>
      <div className={styles.exceptionMeta}>
        <span>Accepted by <strong>{exc.accepted_by_name || '—'}</strong> ({exc.accepted_role})</span>
        <span>Review: {exc.review_cadence}</span>
        <span>Accepted {fmtDate(exc.accepted_at)}</span>
      </div>
      {exc.notes && <p className={styles.exceptionNotes}>{exc.notes}</p>}
      {canEdit && (
        <div className={styles.exceptionActions}>
          <button
            type="button"
            className={styles.btnSecondary}
            onClick={() => onOpenModal({ mode: 'renew', exception: exc })}
          >Renew</button>
          <button
            type="button"
            className={styles.btnDanger}
            onClick={() => onOpenModal({ mode: 'revoke', exception: exc })}
          >Revoke</button>
        </div>
      )}
    </div>
  );
}

// ── Current risk ────────────────────────────────────────────────────────────

// ── Controls countering this threat (decision support) ────────────────────────
// Read-only strip inside the Current-risk panel: the derived controls
// (system_controls ∩ control_threats) with their per-system maturity, surfaced
// between the threat baseline and the residual-probability selector so the
// likelihood decision reads top-to-bottom as baseline → controls → residual.
// Deliberately advisory — maturity informs the analyst's probability, it never
// computes it (see docs/control-maturity-model.md §4).
function ControlsCounteringRow({ controls }) {
  const all = controls || [];
  // Only a control that is actually IN PLACE counters anything. The list used to
  // show every control on the system regardless of status, so a `missing` one
  // read as a defence — 210 of 982 rows across the register were controls that
  // are not there. It also contradicted the arithmetic, which has always counted
  // operational|degraded alone.
  const working  = all.filter(c => c.system_status === 'operational');
  const degraded = all.filter(c => c.system_status === 'degraded');
  const absent   = all.length - working.length - degraded.length;

  // One control line: reference, title and the attack it resists (or "not assessed").
  const item = (c) => (
            <li key={c.id} className={styles.controlsContextItem}>
              <span className={styles.controlsContextName}>
                <FrameworkRef framework={c.framework} frameworkRef={c.framework_ref} />
                <span className={styles.controlsContextTitle}>{c.title}</span>
              </span>
              {c.maturity != null || c.maturity_supporting
                ? <span className={styles.maturityReadCell}>
                    <ResistanceChip value={c.maturity} supporting={c.maturity_supporting} />
                  </span>
                : <span className={styles.cardHint}>not assessed</span>}
            </li>
  );

  return (
    <div className={styles.controlsContext}>
      <span className={styles.controlsContextLabel}>
        <span>Controls countering this threat <HelpDot k="risk.detail.controls_countering" placement="bottom" /></span>
        <span className={styles.ciaLineSub}>
          in place on this system — how capable an attacker must be to get past
          each one informs the likelihood, it never computes it
        </span>
      </span>

      {working.length === 0 && degraded.length === 0 ? (
        <p className={styles.controlsContextEmpty}>
          {absent > 0
            ? `No control is in place here. ${absent} linked to this threat `
              + `${absent === 1 ? 'is' : 'are'} missing, unknown or not applicable — `
              + 'see “Controls against this threat” below.'
            : 'No controls recorded on this system for this threat.'}
        </p>
      ) : (
        <>
          {working.length > 0 && <ul className={styles.controlsContextList}>{working.map(item)}</ul>}

          {degraded.length > 0 && (
            <>
              <span className={styles.controlsDegradedLabel}>
                Degraded — counting a rung worse than assessed
              </span>
              <ul className={`${styles.controlsContextList} ${styles.controlsDegradedList}`}>
                {degraded.map(item)}
              </ul>
            </>
          )}

          {absent > 0 && (
            <p className={styles.controlsContextEmpty}>
              {absent} further control{absent === 1 ? '' : 's'} linked to this threat
              {absent === 1 ? ' is' : ' are'} not in place, so {absent === 1 ? 'it counts' : 'they count'} for
              nothing here.
            </p>
          )}
        </>
      )}
    </div>
  );
}

// "Current risk" under "How bad is it?": impact, the threat's own likelihood,
// the controls countering it, the current likelihood, the score and where the
// risk sits on the grid. Business view shows one grid for the worst dimension;
// expert view one grid per C/I/A plus the worst. Read only.
// Props: risk, form (the current likelihoods are read from it), simpleMode.
function ResidualRiskPanel({ risk, form, simpleMode = true }) {
  // Read-only summary. Impact is DERIVED from the system's information assets
  // (MAX over them); probability is DERIVED from the per-control judgements on the
  // Threat Coverage panel (migration 0092). Neither is edited here.
  const impactVals = { c: risk.impact_c, i: risk.impact_i, a: risk.impact_a };
  const probVals   = { c: form.probability_c, i: form.probability_i, a: form.probability_a };
  const derivedNote = 'Likelihood is derived from the per-control judgements in Controls against this threat, below.';

  return (
    <CollapsibleCard
      title="Current risk"
      helpKey="risk.detail.current_risk"
      description="What is the current level of risk?"
      descriptionTip={<InfoTip term="currentRisk" />}
    >
      {/* A risk scoring 4 because nothing much was at stake and one scoring 4
          because it was driven down from 20 are different facts, and only the
          second is worth reporting. Derived from the score snapshotted when the
          CISO accepted the action, so it is attributable rather than inferred —
          a never-treated trivial risk has no baseline and cannot show this. */}
      {risk.treated_down && (
        <p className={styles.treatedDown}>
          <strong>Treated down</strong> — reduced from{' '}
          <RatingChip value={risk.treated_down.from} scale="risk" variant={simpleMode ? 'word' : 'number'} />
          {' to '}
          <RatingChip value={risk.treated_down.to} scale="risk" variant={simpleMode ? 'word' : 'number'} />
          {' '}through “{risk.treated_down.action_title}”.
        </p>
      )}
      {simpleMode ? (
        <div className={styles.residualSplitRow}>
          <div className={styles.residualSplitLeft}>
            <CiaLine
              label="Highest information asset impact"
              values={impactVals}
              editing={false}
              simpleMode={simpleMode}
            />
            <p className={styles.fieldNote}>Derived from the system&apos;s information assets — to change it, edit the asset ratings.</p>
            <SuggestedProbRow
              threatName={risk.threat_name}
              values={{ c: risk.threat_prob_c, i: risk.threat_prob_i, a: risk.threat_prob_a }}
              simpleMode={simpleMode}
            />
            <ControlsCounteringRow controls={risk.controls} />
            <ProbabilityLine
              label="Current likelihood"
              values={probVals}
              editing={false}
              simpleMode={simpleMode}
            />
            <p className={styles.fieldNote}>{derivedNote}</p>
            <div className={styles.residualScoreInline}>
              <span className={styles.inhScorePanelTitle}>Risk score <HelpDot k="risk.detail.risk_score" placement="bottom" /></span>
              <RatingScaleRow value={risk.risk_score} scale="risk" />
            </div>
          </div>
          <div className={styles.residualSplitRight}>
            {/* The grid shows the worst likelihood against the worst impact
                (0 → null, so an unrated risk shows no mark). */}
            <RiskPIG
              size="large"
              prob={Math.max(probVals.c ?? 0, probVals.i ?? 0, probVals.a ?? 0) || null}
              impact={Math.max(impactVals.c ?? 0, impactVals.i ?? 0, impactVals.a ?? 0) || null}
            />
            {/* What the values mean, beside the grid (owner, 2026-12-07). */}
            <ScaleKey />
          </div>
        </div>
      ) : (
        <>
          <CiaTableHeader label="" />
          <CiaLine
            label="Highest information asset impact"
            values={impactVals}
            editing={false}
            simpleMode={simpleMode}
          />
          <p className={styles.fieldNote}>Derived from the system&apos;s information assets — to change it, edit the asset ratings.</p>
          <SuggestedProbRow
            threatName={risk.threat_name}
            values={{ c: risk.threat_prob_c, i: risk.threat_prob_i, a: risk.threat_prob_a }}
            simpleMode={simpleMode}
          />
          <ControlsCounteringRow controls={risk.controls} />
          <ProbabilityLine
            label="Current likelihood"
            values={probVals}
            editing={false}
            simpleMode={simpleMode}
          />
          <p className={styles.fieldNote}>{derivedNote}</p>
          <div className={styles.inhScorePanel}>
            <span className={styles.inhScorePanelTitle}>Risk score <HelpDot k="risk.detail.risk_score" placement="bottom" /></span>
            <div className={styles.inhScoreColumnsExpert}>
              {[
                { key: 'c', label: 'Confidentiality', prob: probVals.c, impact: impactVals.c },
                { key: 'i', label: 'Integrity',        prob: probVals.i, impact: impactVals.i },
                { key: 'a', label: 'Availability',     prob: probVals.a, impact: impactVals.a },
              ].map(d => (
                <div key={d.key} className={styles.inhScoreColumn}>
                  <RiskPIG label={d.label} prob={d.prob} impact={d.impact} />
                  <div className={styles.inhScoreColScore}>
                    <span className={styles.scoreSummaryDim}>{d.key.toUpperCase()}</span>
                    <RatingChip value={risk[`risk_${d.key}`]} scale="risk" variant="word" />
                  </div>
                </div>
              ))}
              <div className={`${styles.inhScoreColumn} ${styles.inhScoreColumnMax}`}>
                <RiskPIG
                  label="Max"
                  prob={Math.max(probVals.c ?? 0, probVals.i ?? 0, probVals.a ?? 0) || null}
                  impact={Math.max(impactVals.c ?? 0, impactVals.i ?? 0, impactVals.a ?? 0) || null}
                />
                <div className={styles.inhScoreColScore}>
                  <span className={styles.scoreSummaryDim}>MAX</span>
                  <RatingChip value={risk.risk_score} scale="risk" variant="word" />
                </div>
              </div>
            </div>
            <div className={styles.scaleKeyBelow}><ScaleKey /></div>
          </div>
        </>
      )}
    </CollapsibleCard>
  );
}

// ── Linked controls section ───────────────────────────────────────────────────

// Per-system status pickers (per-system status model). CONTROL_STATUSES is used
// only to check a stored status is one the hand-set picker can show (the
// picker's options are written out in renderControlRow); COMPONENT_STATUSES
// are the component picker's options. A control's top option is
// "unknown / missing" — choosing operational/degraded deploys it (see
// handleControlState); components carry the extra explicit "missing" state.
const CONTROL_STATUSES   = ['operational', 'degraded', 'unknown', 'not_applicable'];
const COMPONENT_STATUSES = ['operational', 'degraded', 'missing', 'unknown'];

// "Controls against this threat" — the coverage panel
// (docs/threat-coverage-panel.md; renamed from "Threat Control Coverage"). For this risk's
// threat, every control in control_threats is listed with a per-system STATE
// picker (choosing operational/degraded deploys a gap control), its delivering
// components each with their own state picker, and a full-width per-control
// residual-probability row (C/I/A) whose MAX drives the risk's current
// probability. "Planned" is a derived chip (open action), never a picker option.
// SECTIONS: one entry per group from utils/controlGrouping (key), with its
// heading, help key, explanation (blurb) and what to say when it is empty.
// The three questions the coverage panel answers, in the order a reader wants
// them: what is holding the risk down now, what is here but not working, and
// what is absent. Excluded controls trail the set — a decision, not a gap.
const SECTIONS = [
  { key: OPERATIONAL,
    title: 'Current operational controls on this system',
    helpKey: 'risk.detail.coverage_operational',
    blurb: 'Working here, with every delivering component in place. These are what hold the risk down today.',
    empty: 'Nothing on this system is fully operational against this threat, so the likelihood stays at the threat\u2019s untreated level.' },
  { key: IMPAIRED,
    title: 'Degraded controls which need improvement on this system',
    helpKey: 'risk.detail.coverage_degraded',
    blurb: 'Present but not fully effective \u2014 either marked degraded, or missing one of the components that delivers them. A degraded control still counts, one rung worse than its score.' },
  { key: MISSING,
    title: 'Controls which are missing from this system and could reduce the risk',
    helpKey: 'risk.detail.coverage_missing',
    blurb: 'Not in place here, so they are not lowering anything; their scores show what each would achieve. One with a security solution is put in place by recording that solution\u2019s parts on this system, which a security action can plan. One with no security solution cannot be put in place until it is given one.' },
  { key: EXCLUDED,
    title: 'Controls excluded from this system',
    helpKey: 'risk.detail.coverage_excluded',
    blurb: 'Judged not appropriate here, with a recorded reason. Neither a gap nor a contributor to the score.' },
];

// "Controls against this threat" — the main working panel of "Why this score?".
// Props: risk, canEdit (may change states and likelihoods: CISO, analyst,
// admin), onChange (reload the risk), navigate, isExpert (numbers instead of
// words), startOpen (sent here by the creation wizard).
// State: gap (GET /risks/gap — every control objective linked to the threat,
// its state on this system, its components and security solutions, and the
// per-control likelihood), err, the add-a-control search (search, results,
// busy), excluding (the not-applicable reason prompt), and the picture's
// unfolded / chosen / listAll.
function LinkedControlsSection({ risk, canEdit, onChange, navigate, isExpert, startOpen = false }) {
  const { hasCapability } = useAuth();
  const canCurate = hasCapability('controls.write'); // add/remove a control ↔ threat
  const [gap, setGap]   = useState(null);   // GET /risks/gap (incl. per-control likelihood)
  const [err, setErr]   = useState('');
  const [search,  setSearch]  = useState('');
  // Degraded needs a reason (v199): asked before a component's state is saved.
  const { askWhyDegraded, reasonDialog } = useDegradedReason();
  const [results, setResults] = useState([]);
  const [busy,    setBusy]    = useState(false);

  // Load the coverage for this system + threat, again whenever the risk is
  // reloaded (risk.controls changes). `cancelled` drops a reply that arrives
  // after the risk has changed. A failure leaves "Loading coverage…" showing.
  useEffect(() => {
    if (!risk.system_id || !risk.threat_id) { setGap(null); return; }
    let cancelled = false;
    getRiskGap(risk.system_id, risk.threat_id, risk.id)
      .then(data => { if (!cancelled) setGap(data); })
      .catch(() => { if (!cancelled) setGap(null); });
    return () => { cancelled = true; };
  }, [risk.system_id, risk.threat_id, risk.id, risk.controls]);

  // Re-read the coverage after a change made from this panel.
  async function refetchGap() {
    if (!risk.system_id || !risk.threat_id) return;
    try { setGap(await getRiskGap(risk.system_id, risk.threat_id, risk.id)); } catch { /* ignore */ }
  }

  // Sent here to work on coverage: put the panel in front of them once it has
  // something to show. Once only — a scroll that repeats on every background
  // refresh would fight the reader (the same trap as the content-gate pattern).
  const scrolledRef = useRef(false);
  useEffect(() => {
    if (!startOpen || !gap || scrolledRef.current) return;
    scrolledRef.current = true;
    document.getElementById('threat-coverage')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [startOpen, gap]);

  // Control state picker. Called with the control row `c`, the status chosen,
  // and for not_applicable the reason. Choosing a real state on a not-yet-deployed control
  // deploys it (linkRiskControl → system_controls + auto-provisioned components),
  // then stamps the chosen status; "unknown / missing" just marks a deployed
  // control's health unknown (a gap control is already effectively missing).
  async function handleControlState(c, status, exclusionReason) {
    setErr('');
    try {
      // v152/v159: an objective delivered per system has a status that follows
      // its security solution (missing if it has none), so there is no state to send. Recording it on the system,
      // or lifting an exclusion, is all a person does; the API derives the rest.
      if (followsSolution(c) && status !== 'not_applicable') {
        if (!c.on_system) await linkRiskControl(risk.id, c.id);
        else if (c.system_status === 'not_applicable') await setSystemControlStatus(risk.system_id, c.id, 'unknown');
        await refetchGap();
        onChange();
        return;
      }
      // Excluding is a DECISION, not a health report: the control must be on the
      // system to carry the decision and its reason, and the API refuses the
      // status without one.
      if (status === 'not_applicable') {
        if (!c.on_system) await linkRiskControl(risk.id, c.id);
        await setSystemControlStatus(risk.system_id, c.id, status, exclusionReason);
      } else if (status === 'operational' || status === 'degraded') {
        if (!c.on_system) await linkRiskControl(risk.id, c.id);
        await setSystemControlStatus(risk.system_id, c.id, status);
      } else if (c.on_system) {
        await setSystemControlStatus(risk.system_id, c.id, 'unknown');
      }
      await refetchGap();
      onChange();
    } catch (e) { setErr(e.response?.data?.error || 'Failed to set control state.'); }
  }

  // Choosing "not applicable" opens a reason prompt rather than saving; the
  // control is only excluded once a reason exists, so the record can never hold
  // an unexplained exclusion.
  const [excluding, setExcluding] = useState(null);   // { control, reason }

  // The picture: which solutions (and "other ways") are unfolded, which
  // objective is chosen (its row shown beneath), and whether the full list is.
  const [unfolded, setUnfolded] = useState(() => new Set());
  const [chosen, setChosen] = useState(null);
  const [listAll, setListAll] = useState(false);
  const toggleUnfolded = (k) => setUnfolded(cur => {
    const next = new Set(cur);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });
  const chosenControl = chosen ? (gap?.controls || []).find(c => c.id === chosen) || null : null;

  // Component state picker — the same shape as handleControlState above.
  // Choosing a state on a component that is NOT yet on the system links it
  // first, because PATCH /systems/:id/components/:cid only updates an existing
  // row (404 "Component is not on this system" otherwise). Without this the
  // panel showed a dead "missing" chip: the only route was the System page,
  // which can link but cannot set a status, so marking a component operational
  // took two pages — and the link landed it at the column default `unknown`,
  // making it a mandatory remediation candidate on every risk for the system.
  // `cc` is the component row, `status` the state chosen.
  async function handleComponentState(cc, status) {
    setErr('');
    // Degraded needs a reason (v199), asked before anything is saved.
    let reason;
    if (status === 'degraded') {
      reason = await askWhyDegraded(cc.name, cc.status_reason || '');
      if (reason == null) return;
    }
    try {
      if (!cc.on_system) await linkSystemComponent(risk.system_id, cc.id);
      await setSystemComponentStatus(risk.system_id, cc.id, status, reason);
      await refetchGap();
      onChange();
    } catch (e) { setErr(e.response?.data?.error || 'Failed to set component state.'); }
  }

  // Per-control residual probability. Sends all three dimensions (the endpoint
  // requires them); the DB derives risks.probability_* = MAX over the threat's
  // controls, so we reload the risk to refresh the Current Risk score.
  // ONE picker, not three. The model keeps C/I/A apart and the arithmetic
  // depends on that, but asking an analyst for three numbers per control across
  // a panel of eight was twenty-four pickers producing one judgement nobody was
  // really making three times. `expand` puts the single figure back across the
  // dimensions, respecting each one's inherent ceiling.
  async function handleProb(c, value) {
    setErr('');
    const body = expand(value, inherent);
    try { await setRiskControlProbability(risk.id, c.id, body); await refetchGap(); onChange(); }
    catch (e) { setErr(e.response?.data?.error || 'Failed to set likelihood.'); }
  }

  // Add a control to the threat's coverage (catalogue-only → appears as a GAP;
  // the state picker is then how it gets deployed). Requires controls.write.
  const linkedIds = new Set((gap?.controls || []).map(c => c.id));
  // Search the control library 300 ms after typing stops (the timer is
  // cleared on each keystroke), leaving out controls already listed. Re-runs
  // when the coverage changes so a just-added control drops out of results.
  useEffect(() => {
    if (search.length < 2) { setResults([]); return; }
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const { controls } = await getControls({ q: search });
        setResults((controls || []).filter(c => !linkedIds.has(c.id)));
      } catch { /* silent */ } finally { setBusy(false); }
    }, 300);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, gap]);

  // Link a control to the threat in the catalogue (not to the system): it then
  // appears in the panel as a GAP until it is recorded on the system.
  async function handleAddToThreat(controlId) {
    setErr('');
    try {
      await linkThreatControl(risk.threat_id, controlId);
      setSearch(''); setResults([]);
      await refetchGap();
    } catch (e) { setErr(e.response?.data?.error || 'Failed to add control.'); }
  }

  // The threat's own (untreated) likelihood per dimension: the ceiling no
  // control can raise. 5/5/5 until the coverage has loaded.
  const inherent = gap?.threat_inherent || { c: 5, i: 5, a: 5 };
  // Which control is actually setting the current number. The aggregate is a MIN
  // over the deployed controls, so one of them owns the score and the rest look
  // inert — true, by design, and previously invisible. Name it out loud.
  const drivers = coverageDrivers(gap?.controls ?? [], inherent);
  // Greyed text for a control or component that is not working here.
  const ctlMuted  = c  => !c.on_system  || c.system_status === 'unknown';
  const compMuted = cc => !cc.on_system || cc.system_status === 'missing' || cc.system_status === 'unknown';

  // What the gap would buy if it were closed, and whether anyone has committed
  // to closing it. Both derived from the payload already on screen.
  const counts   = gapCounts(gap);
  const forecast = coverageForecast(gap?.controls ?? [],
    { c: risk.impact_c, i: risk.impact_i, a: risk.impact_a });
  const planning = gapPlanning(gap?.controls ?? []);

  // The panel was one list answering three questions at once: what protects this
  // system, what is present but not working, and what is absent. Those ask
  // different things of the reader — nothing, repair, and build — so they are now
  // three sections. `controlGrouping` owns the rule.
  const sections = groupControls(gap?.controls ?? []);

  // One row renderer, three sections. The row itself is unchanged — what moved
  // is which list it lands in.
  // An objective delivered per system: its state on the system is derived from
  // its security solution's parts (v152) — and is missing when no security
  // solution delivers it (v159) — so the picker offers no states.
  const hasSolution = (c) => Array.isArray(c.solutions) && c.solutions.length > 0;
  // delivery 'system' = delivered system by system (not organisation-wide).
  const followsSolution = (c) => c.delivery === 'system';

  // The chosen objective's components are each boxed as their box is drawn on
  // the picture: the state's colour round it (green operational, amber
  // degraded, red dashed missing) and the type's colour down its left side.
  const linked = (c) => !listAll && c.id === chosen;
  const compClass = (c, cc) => (linked(c)
    ? `${styles.tcComp} ${styles.tcCompBox} ${styles[`tcCompTone_${partState(cc).tone}`]}` : styles.tcComp);
  const compStyle = (c, cc) => (linked(c) ? { borderLeftColor: getComponentColor(cc.component_type).bg } : undefined);

  // One control objective's full row: its state picker and chips on the left,
  // its security solution and components (each with a state picker) on the
  // right, the not-applicable reason form, and its likelihood picker below.
  // Used for the chosen objective and for every row of "List all".
  function renderControlRow(c) {
            const ctlValue = c.on_system && CONTROL_STATUSES.includes(c.system_status)
              ? c.system_status : 'unknown';
            // A control drives the CURRENT risk only when deployed and working
            // (operational | degraded). Otherwise its score is a dormant TARGET
            // (used to plan security actions) and doesn't move the current risk.
            const countsNow = ['operational', 'degraded'].includes(c.system_status);
            const isDriver = drivers.driverIds.has(c.id);
            const dims = isDriver ? driverDims(c.id, drivers.byDim) : [];
            // A degraded control counts a rung worse than the score shown
            // against it (0115). Without flagging that, the row reads 2 while
            // the risk is computed from 3 — which looks like an arithmetic bug.
            const penalised = penalisedDims(c, inherent);
            // One picker means one penalty marker: the worst of them, matching
            // what the collapsed figure shows.
            // `counts` is the figure the risk uses, `scored` the one judged.
            const worstPenalty = penalised.length
              ? penalised.reduce((a, b) => (b.counts > a.counts ? b : a)) : null;
            const isExcluded = c.system_status === 'not_applicable';
            // Delivered organisation-wide or for a group (v127/v128): there is no
            // per-system record to edit — its status is the control's own,
            // changed on the objective page.
            const deliveredOff = isDeliveredOnce(c);
            // placement.reason === 'components': marked operational but a
            // delivering component is missing, so it sits under "degraded".
            const placement = classifyControl(c);
            const gaps = componentGaps(c);
            // With security solutions (v145/v147), `components` holds only the
            // parts of the solution in use; the others are alternatives.
            const solutions = solutionSummary(c.solutions);
            return (
              <li key={c.id} id={`risk-objective-${c.id}`} className={`${styles.tcRow} ${isDriver ? styles.tcRowDriver : ''}`}>
                <div className={styles.tcMain}>
                  {/* Control (left) */}
                  <div className={styles.tcControl}>
                    {deliveredOff ? (
                      <DeliveredControlChip control={c} />
                    ) : followsSolution(c) ? (
                    // v152: the state follows the security solution. What is left
                    // to a person is recording it here and excluding it here.
                    <select
                      className={isExcluded ? styles.statusSelectExcluded : styles.statusSelect}
                      value={isExcluded ? 'not_applicable' : 'follows'}
                      disabled={!canEdit}
                      onChange={e => {
                        if (e.target.value === 'not_applicable') setExcluding({ c, reason: '' });
                        else if (e.target.value === 'record') handleControlState(c, 'operational');
                      }}
                      title={hasSolution(c)
                        ? "This control objective has a security solution, so its state on this system follows that solution's parts and is not set by hand."
                        : 'No security solution delivers this control objective, so it is missing here. Give it a security solution on the Security solutions page, or mark it not applicable here with a reason.'}
                      aria-label={`State of ${c.title} on this system`}
                    >
                      {!isExcluded && (
                        <option value="follows">
                          {!c.on_system ? 'not recorded here'
                            : hasSolution(c) ? `${ctlValue === 'unknown' ? 'missing' : ctlValue} (follows its solution)`
                            : 'missing (no security solution)'}
                        </option>
                      )}
                      {(isExcluded || !c.on_system) && (
                        <option value="record">{isExcluded ? 'applies here (follows its solution)' : 'record on this system'}</option>
                      )}
                      <option value="not_applicable">not applicable here</option>
                    </select>
                    ) : (
                    <select
                      className={isExcluded ? styles.statusSelectExcluded : styles.statusSelect}
                      value={ctlValue}
                      disabled={!canEdit}
                      onChange={e => {
                        if (e.target.value === 'not_applicable') setExcluding({ c, reason: '' });
                        else handleControlState(c, e.target.value);
                      }}
                      aria-label={`State of ${c.title} on this system`}
                    >
                      <option value="unknown">unknown / missing</option>
                      <option value="operational">operational</option>
                      <option value="degraded">degraded</option>
                      <option value="not_applicable">not applicable here</option>
                    </select>
                    )}
                    {!c.on_system && !deliveredOff && <span className={styles.chipGap}>GAP</span>}
                    {/* A control marked operational sitting under "needs
                        improvement" looks misfiled unless the panel says why. */}
                    {placement.reason === 'components' && (
                      <span
                        className={styles.tcIncompleteChip}
                        title={`This control is marked operational, but ${gaps.length} of its delivering component${gaps.length === 1 ? ' is' : 's are'} missing or not working on this system, so it is not fully effective here.`}
                      >
                        {gaps.length} component{gaps.length === 1 ? '' : 's'} incomplete
                      </span>
                    )}
                    {isExcluded && (
                      <span className={styles.tcExcludedChip} title="This control is not applicable on this system, so it is neither a gap nor a contributor to the score.">
                        not applicable
                      </span>
                    )}
                    {isDriver && !isExcluded && (
                      <span
                        className={styles.tcDriverChip}
                        title={`This control sets the current likelihood on ${dims.map(d => d.toUpperCase()).join(', ')}. It is the lowest-scoring deployed control on ${dims.length === 1 ? 'that dimension' : 'those dimensions'}, and the risk cannot fall further until it improves.`}
                      >Greatest Likelihood Effect</span>
                    )}
                    <span className={ctlMuted(c) ? styles.tcMuted : undefined}>
                      {c.framework_ref && <span className={styles.tcRef}>{c.framework_ref} </span>}
                      <button
                        type="button"
                        className={styles.tcCtlTitleBtn}
                        onClick={() => navigate(`/controls/${c.id}?from=risk`)}
                        title="Open control"
                      >{c.title}</button>
                    </span>
                    <TypePill type={c.control_type} />
                    {c.has_open_action && <span className={styles.plannedTag} title="A security action is in flight to improve this">planned</span>}
                    {canEdit && canCurate && (
                      <button
                        type="button"
                        className={styles.tcRemove}
                        onClick={() => unlinkFromThreat(c.id)}
                        title="Remove this control from the threat coverage"
                        aria-label={`Remove ${c.title} from threat coverage`}
                      >×</button>
                    )}
                  </div>

                  {/* Components (right) */}
                  {/* The chosen objective's components are framed in the colour its
                      paths are lit in on the picture above, each with its type's
                      trim as its box there has, so the two read as one. */}
                  <div className={`${styles.tcComponents} ${!listAll && c.id === chosen ? styles.tcComponentsLinked : ''}`}>
                    {solutions && (
                      <div className={styles.tcSolutions}>
                        {solutions.inUse
                          ? <span><PatternChip kind="solution" iconOnly /> Delivered by <b>{solutions.inUse.name}</b> — {solutionStateLabel(solutions.inUse.state)}</span>
                          : <span>No security solution is in place here.</span>}
                        {solutions.alsoComplete.length > 0 && (
                          <span className={styles.tcSolutionsSub}>
                            Also complete here: {solutions.alsoComplete.map(x => x.name).join(', ')}
                          </span>
                        )}
                        {solutions.alternatives.length > 0 && (
                          <span className={styles.tcSolutionsSub}
                            title="Any one complete security solution delivers this objective. These are other ways of delivering it; they are not used here, so their parts are not gaps.">
                            {solutions.inUse ? 'Other ways to deliver it (not used here)' : 'Ways to deliver it'}:{' '}
                            {solutions.alternatives.map(x => x.name).join(', ')}
                          </span>
                        )}
                      </div>
                    )}
                    {c.components.length === 0
                      ? (solutions ? null : <span className={styles.cardHint}>no components</span>)
                      : deliveredOff
                      // Delivered once, not system by system: its components
                      // have no per-system state to record here.
                      ? c.components.map(cc => (
                          <div key={cc.id} className={compClass(c, cc)} style={compStyle(c, cc)}>
                            <span className={styles.compType}><TypeBadge type={cc.component_type} variant="text" /></span>
                            <span className={styles.tcCompName}>{cc.name}</span>
                          </div>
                        ))
                      : c.components.map(cc => (
                          <div key={cc.id} className={compClass(c, cc)} style={compStyle(c, cc)}>
                            <span className={styles.compType}><TypeBadge type={cc.component_type} variant="text" /></span>
                            <span className={compMuted(cc) ? styles.tcMuted : styles.tcCompName}>{cc.name}</span>
                            {cc.has_open_action && <span className={styles.plannedTag} title="A security action is in flight to improve this">planned</span>}
                            {isShared(cc) ? <SharedComponentChip component={cc} /> : <>
                            {/* A component that is not on the system is shown as
                                `missing` and is still selectable — choosing a
                                state links it and stamps that state in one go,
                                mirroring the control picker on the left. */}
                            <select
                              className={cc.on_system ? styles.statusSelect : styles.statusSelectGap}
                              value={cc.on_system && COMPONENT_STATUSES.includes(cc.system_status)
                                ? cc.system_status : 'missing'}
                              disabled={!canEdit}
                              onChange={e => handleComponentState(cc, e.target.value)}
                              aria-label={`State of ${cc.name} on this system`}
                              title={cc.on_system
                                ? undefined
                                : `${cc.name} is not recorded on this system — choosing a state adds it`}
                            >
                              {COMPONENT_STATUSES.map(s => <option key={s} value={s}>{componentStatusLabel(cc.component_type, s).toLowerCase()}</option>)}
                            </select>
                            </>}
                            {!isShared(cc) && cc.on_system && cc.system_status === 'degraded' && (
                              <span className={styles.tcCompReason}><DegradedReason part={cc} /></span>
                            )}
                          </div>
                        ))}
                  </div>
                </div>

                {isExcluded && c.exclusion_reason && (
                  <p className={styles.tcExcludedReason}>
                    Excluded from this system — “{c.exclusion_reason}”
                    {c.excluded_by_name && <> · recorded by {c.excluded_by_name}</>}
                  </p>
                )}

                {excluding?.c?.id === c.id && (
                  <div className={styles.tcExcludeForm}>
                    <label className={styles.tcExcludeLabel} htmlFor={`excl-${c.id}`}>
                      Why is this control not appropriate on this system?
                    </label>
                    <input
                      id={`excl-${c.id}`}
                      className={styles.tcExcludeInput}
                      autoFocus
                      placeholder="e.g. Air-gapped; no external update path exists here."
                      value={excluding.reason}
                      onChange={e => setExcluding(x => ({ ...x, reason: e.target.value }))}
                      onKeyDown={e => {
                        if (e.key === 'Escape') setExcluding(null);
                        if (e.key === 'Enter' && excluding.reason.trim()) {
                          handleControlState(c, 'not_applicable', excluding.reason.trim());
                          setExcluding(null);
                        }
                      }}
                    />
                    <button
                      className={styles.btnSave}
                      disabled={!excluding.reason.trim()}
                      onClick={() => {
                        handleControlState(c, 'not_applicable', excluding.reason.trim());
                        setExcluding(null);
                      }}
                    >Exclude</button>
                    <button className={styles.btnCancel} onClick={() => setExcluding(null)}>
                      Cancel
                    </button>
                    <span className={styles.cardHint}>
                      The reason is recorded against the control and written to the audit log.
                      An excluded control is neither a gap nor a contributor to the score.
                    </span>
                  </div>
                )}

                {/* Per-control residual likelihood. A DEPLOYED control
                    (operational | degraded) drives the current risk; a
                    not-deployed one records a dormant TARGET that doesn't move
                    the current risk (used to plan security actions). */}
                <div className={styles.tcProb}>
                  <span
                    className={styles.tcProbLabel}
                    title={(countsNow
                      ? "Attack likelihood once this deployed control is considered (scored as-is). The best (lowest) deployed control sets the current risk; not-deployed controls don't affect it."
                      : "This control isn't deployed, so this score is a target for when it is — it does not change the current risk. The current risk is driven only by operational/degraded controls.")
                      + LIKELIHOOD_HINT}
                  >
                    {countsNow ? 'Residual likelihood after this control' : 'Target likelihood (when in place)'}
                  </span>
                  {/* The control's own rating, as a cue for the judgement (v196):
                      how capable an attacker must be to get past it. */}
                  {(c.effectiveness != null || c.effectiveness_supporting) && (
                    <ResistanceChip value={c.effectiveness} supporting={c.effectiveness_supporting} />
                  )}
                  <div className={styles.tcProbDims}>
                    <ChipSelector
                      value={collapse(c)}
                      wordScale="probability"
                      max={Math.max(inherent.c, inherent.i, inherent.a)}
                      disabled={!canEdit}
                      onChange={v => handleProb(c, v)}
                    />
                    {/* 467 of 728 stored judgements differ across C/I/A, so a
                        flattened one says so rather than hiding it. */}
                    {isMixed(c) && (
                      <span
                        className={styles.tcMixedChip}
                        title={`Recorded as ${tripleText(c)} across confidentiality / integrity / availability. This shows the worst of the three; changing it applies one figure to all three, each capped by the threat's own ceiling.`}
                      >
                        {tripleText(c)}
                      </span>
                    )}
                    {worstPenalty && (
                      <span
                        className={styles.tcDegradedEff}
                        title={`This control is DEGRADED, so it counts as ${worstPenalty.counts} — one rung worse than the ${worstPenalty.scored} scored against it, which assumes it is working. The risk is computed from the worse figure. Repair the control to recover it.`}
                      >
                        <span aria-hidden="true">→</span>
                        <span className={styles.tcDegradedEffVal}>{worstPenalty.counts}</span>
                        <span className={styles.srOnly}>
                          {` degraded — counts as ${worstPenalty.counts}, not ${worstPenalty.scored}`}
                        </span>
                      </span>
                    )}
                  </div>
                  {!countsNow
                    ? <span className={styles.cardHint}>{
                        !followsSolution(c) ? 'target — deploy this control (operational) to affect the current risk'
                        : hasSolution(c) ? 'target — counts once its security solution is in place on this system'
                        : 'target — counts only once a security solution delivers it and is in place on this system'}</span>
                    : !c.probability_judged && <span className={styles.cardHint}>(inherent — not yet scored)</span>}
                  {worstPenalty && (
                    <span className={styles.tcDegradedNote}>
                      Degraded — counts as <strong>{worstPenalty.counts}</strong>, one rung worse
                      than scored. The risk uses the worse figure.
                    </span>
                  )}
                </div>
              </li>
            );
  }


  return (
    <>
    {reasonDialog}
    <CollapsibleCard
      title="Controls against this threat"
      helpKey="risk.detail.mitigating_controls"
      // Forward-looking on purpose. The panel is where the gap is closed, so the
      // question it answers is what we WILL do, not a report on the past.
      description={risk.threat_name
        ? `How will we protect this system against “${risk.threat_name}”?`
        : 'How will we protect this system?'}
      // Folded by default: on a well-covered risk this panel is a long list
      // confirming there is nothing to do. The summary says whether it is worth
      // opening, which is the only question a reader has before opening it.
      // Open when the creation wizard sent the analyst straight here to do it.
      id="threat-coverage"
      defaultCollapsed={!startOpen}
      collapsedSummary={
        !gap ? null : (
          <div className={styles.tcFolded}>
            <span className={counts.total === 0 ? styles.tcFoldedOk : styles.tcFoldedGap}>
              {counts.total === 0
                ? 'No gaps — every linked control is operational here'
                : `${counts.controls} control${counts.controls === 1 ? '' : 's'}`
                  + ` and ${counts.components} component${counts.components === 1 ? '' : 's'} missing`}
            </span>
            {counts.total > 0 && forecast.score == null && (
              <span className={styles.tcFoldedUnknown}>
                What closing it would buy is not yet estimated — no control here
                carries a judged residual.
              </span>
            )}
            {/* This line used to read "Closing this gap would reduce the risk
                to X", which claims two things it cannot support. X is the best
                the LINKED controls could achieve if each performed as judged —
                not a target anybody has committed to — and on 174 of 179 risks
                it equals the score today, so the sentence promised a reduction
                that was not on offer. It now says which of the three situations
                the reader is actually in. */}
            {counts.total > 0 && forecast.score != null && forecast.score >= risk.risk_score && (
              <span className={styles.tcFoldedNeutral}>
                Closing the remaining gaps would not lower the score on its own —
                these controls are already delivering everything they have been
                judged capable of. It would fall only if someone judges what the
                missing controls would buy.
              </span>
            )}
            {counts.total > 0 && forecast.score != null && forecast.score < risk.risk_score && (
              <span className={styles.tcFoldedForecast}>
                The best these controls could achieve is{' '}
                <RatingChip value={forecast.score} scale="risk" variant={isExpert ? 'number' : 'word'} />
                {planning.state === 'planned'      && <span className={styles.tcPlannedYes}>planned</span>}
                {planning.state === 'not_planned'  && <span className={styles.tcPlannedNo}>not planned</span>}
                {planning.state === 'part_planned' && (
                  <span className={styles.tcPlannedPart}>
                    {planning.planned} of {planning.total} planned
                  </span>
                )}
                {/* The figure rests on something that is not here. Say so, and
                    name it — with one or two it is actionable; with more it is a
                    count. */}
                {forecast.absent.length > 0 && (
                  <span className={styles.tcFoldedRests}>
                    …but that rests on{' '}
                    {forecast.absent.length <= 2
                      ? forecast.absent.map(c => c.title).join(' and ')
                      : `${forecast.absent.length} controls`}
                    , which {forecast.absent.length === 1 ? 'is' : 'are'} not in place on this
                    system. {absentNextSteps(forecast.absent)}
                  </span>
                )}
              </span>
            )}
          </div>
        )
      }
    >
      {err && <p className={styles.saveErr}>{err}</p>}

      {!gap ? (
        <p className={styles.cardHint}>Loading coverage…</p>
      ) : gap.controls.length === 0 ? (
        <p className={styles.emptyMsg}>No controls are linked to this threat yet.</p>
      ) : (
        <div className={styles.tcPanel}>
          <div className={styles.tcHead}>
            <span className={styles.tcHeadTitle}>
              Controls
              {risk.threat_name && <span className={styles.tcVs}> vs “{risk.threat_name}”</span>}
              {' '}<HelpDot k="risk.detail.coverage_controls" placement="bottom" />
            </span>
            {/* Derived from the same classifier as the sections below, so the
                header can never disagree with what the reader then counts. The
                backend's summary counts only controls absent from the system,
                which is a narrower question than the one the sections ask. */}
            <span className={styles.tcSummary}>
              {sections[OPERATIONAL].length} operational
              {' · '}{sections[IMPAIRED].length} needing improvement
              {' · '}{sections[MISSING].length} missing
              {sections[EXCLUDED].length > 0 && ` · ${sections[EXCLUDED].length} excluded`}
            </span>
          </div>

          <p className={styles.tcExplain}>
            {drivers.deployedCount === 0 ? (
              <>
                <strong>No control is lowering this risk.</strong> Nothing here is
                operational or degraded on this system, so the likelihood stays at the
                threat&rsquo;s untreated level ({inherent.c}/{inherent.i}/{inherent.a}).
                Scores on the rows below are <em>targets</em> for when a control is deployed.
              </>
            ) : (
              <>
                <strong>The best deployed control sets the score</strong> — on each of C, I
                and A the current likelihood is the <em>lowest</em> figure among the{' '}
                {drivers.deployedCount} deployed control{drivers.deployedCount === 1 ? '' : 's'},
                now {drivers.floor.c}/{drivers.floor.i}/{drivers.floor.a}. The row
                {drivers.driverIds.size === 1 ? '' : 's'} marked{' '}
                <span className={styles.tcDriverChip}>greatest likelihood effect</span>{' '}
                {drivers.driverIds.size === 1 ? 'is' : 'are'} setting it today; the others are
                not lowering it further, and a control that is not deployed does not count at
                all. A <em>degraded</em> control counts one rung worse than its score.
              </>
            )}
          </p>

          {/* The diagram gets each group's key, title, empty text and rows
              (not the help key or blurb, which only the list uses). */}
          {/* The picture is the panel (owner, 2026-11-23): every objective, its
              security solutions and, on request, their parts. Choosing an
              objective shows its detailed row beneath; the full list is one
              click away. No objective is ever left off the picture. */}
          <RiskControlsDiagram
            groups={SECTIONS.map(({ key, title, empty }) => ({ key, title, empty, rows: sections[key] }))}
            open={unfolded}
            selected={chosen}
            inherent={inherent}
            threat={risk.threat_name ? { name: risk.threat_name, onClick: risk.threat_id ? () => navigate(`/threats/${risk.threat_id}`) : undefined } : null}
            onSelect={setChosen}
            onToggle={toggleUnfolded}
          />
          <div className={styles.tcPictureBar}>
            <span className={styles.cardHint}>
              Choose a control objective to see and change it; choose a security solution to see its parts.
            </span>
            <button type="button" className={styles.linkBtn} onClick={() => { setListAll(v => !v); setChosen(null); }}>
              {listAll ? 'Hide the list' : 'List all'}
            </button>
          </div>

          {!listAll && chosenControl && (
            <section className={styles.tcSection} id={`control-${chosenControl.id}`}>
              <h4 className={styles.tcSectionTitle}>
                {SECTIONS.find(x => x.key === classifyControl(chosenControl).group)?.title}
                <button type="button" className={styles.tcRemove} onClick={() => setChosen(null)}
                  aria-label="Hide this control objective" title="Hide">×</button>
              </h4>
              <ul className={styles.tcList}>{renderControlRow(chosenControl)}</ul>
            </section>
          )}

          {listAll && SECTIONS.map(({ key, title, helpKey, blurb, empty }) => {
            const rows = sections[key];
            // An empty section is dropped rather than shown as a reassuring
            // heading over nothing — except the operational one, whose emptiness
            // IS the finding: nothing on this system is protecting it.
            if (!rows.length && key !== OPERATIONAL) return null;
            return (
              <section key={key} className={styles.tcSection}>
                <h4 className={styles.tcSectionTitle}>
                  {title}
                  <span className={styles.tcSectionCount}>{rows.length}</span>
                  <HelpDot k={helpKey} placement="bottom" />
                </h4>
                <p className={styles.tcSectionBlurb}>{rows.length ? blurb : empty}</p>
                {rows.length > 0 && (
                  <ul className={styles.tcList}>{rows.map(renderControlRow)}</ul>
                )}
              </section>
            );
          })}

          {/* Add a control to address this threat (catalogue-only → appears as GAP) */}
          {canEdit && canCurate && (
            <div className={styles.tcAddBlock}>
              <input
                className={styles.componentSearchInput}
                placeholder="Add a control to address this threat (min 2 chars)…"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              {busy && <p className={styles.cardHint}>Searching…</p>}
              {!busy && results.length > 0 && (
                <div className={styles.componentResults}>
                  {results.slice(0, 10).map(c => (
                    <div key={c.id} className={styles.componentResultRow}>
                      <FrameworkRef framework={c.framework} frameworkRef={c.framework_ref} />
                      <span className={styles.componentName}>{c.title}</span>
                      <TypePill type={c.control_type} />
                      <button className={styles.componentAdd} onClick={() => handleAddToThreat(c.id)}>Add</button>
                    </div>
                  ))}
                </div>
              )}
              {!busy && search.length >= 2 && results.length === 0 && (
                <p className={styles.cardHint}>No matching controls found.</p>
              )}
            </div>
          )}
        </div>
      )}
    </CollapsibleCard>
    </>
  );

  // Remove a control from the threat in the catalogue (controls.write). This
  // also removes it from every risk for this threat, since a risk's controls
  // are those on the system AND linked to the threat. Declared after the
  // return; JavaScript hoists function declarations, so the row's × can call it.
  async function unlinkFromThreat(controlId) {
    setErr('');
    try { await unlinkThreatControl(risk.threat_id, controlId); await refetchGap(); onChange(); }
    catch (e) { setErr(e.response?.data?.error || 'Failed to remove control.'); }
  }
}

// ── Linked components section ─────────────────────────────────────────────────

// PPITF = People, Process, Information, Technology, Facility. Information
// (policies and documents) is left out here: a document is not a part of the
// system that an attacker exploits, so it is never offered as vulnerable.
const PPITF_LABEL = COMPONENT_TYPE_LABEL;
const PPITF_TYPES = ['people', 'process', 'technology', 'facility'];


// "Vulnerable System Components": the system's components, grouped by type,
// each marked vulnerable to this threat or not. In edit mode (a "live" edit:
// each click saves at once, so the button is Done, not Save) a click toggles
// the mark, and a component not yet on the system can be found or created,
// which adds it to the system AND marks it.
// Props: risk (risk.components = the ones marked), canEdit, onChange.
// State: editMode, systemComponents (from GET /systems/:id), loadingSys,
// showNew (the ComponentModal is open), newTypeHint (its starting type),
// search / results / busy (library search), linkErr.
function LinkedComponentsSection({ risk, canEdit, onChange }) {
  const [editMode,   setEditMode]   = useState(false);
  const [systemComponents, setSystemComponents] = useState([]);
  const [loadingSys, setLoadingSys] = useState(false);
  const [showNew,    setShowNew]    = useState(false);
  const [newTypeHint, setNewTypeHint] = useState('people');
  const [search,     setSearch]     = useState('');
  const [results,    setResults]    = useState([]);
  const [busy,       setBusy]       = useState(false);
  const [linkErr,    setLinkErr]    = useState('');

  function exitEdit() {
    setEditMode(false);
    setSearch('');
    setResults([]);
    setLinkErr('');
  }

  const vulnerableIds = new Set((risk.components || []).map(c => c.id));

  // Load all components on the parent system; again after each reload of the
  // risk (risk.components changes), so a newly added one appears. A failure
  // is silent and shows "No components on this system yet".
  useEffect(() => {
    if (!risk.system_id) return;
    setLoadingSys(true);
    getSystem(risk.system_id)
      .then(s => setSystemComponents(s.components || []))
      .catch(() => {})
      .finally(() => setLoadingSys(false));
  }, [risk.system_id, risk.components]);

  // Search for components not yet on the system, 300 ms after typing stops.
  useEffect(() => {
    if (search.length < 2) { setResults([]); return; }
    const systemIds = new Set(systemComponents.map(c => c.id));
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const { components } = await searchComponents(search);
        setResults((components || []).filter(c => c.component_type !== 'information' && !systemIds.has(c.id)));
      } catch { /* silent */ } finally { setBusy(false); }
    }, 300);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, systemComponents]);

  async function handleMarkVulnerable(componentId) {
    setLinkErr('');
    try {
      await linkRiskComponent(risk.id, componentId);
      onChange();
    } catch (err) {
      setLinkErr(err.response?.data?.error || 'Failed to mark as vulnerable.');
    }
  }

  async function handleUnmark(componentId) {
    setLinkErr('');
    try {
      await unlinkRiskComponent(risk.id, componentId);
      onChange();
    } catch (err) {
      setLinkErr(err.response?.data?.error || 'Failed to remove vulnerability flag.');
    }
  }

  // Link a component to the system (from search results) then mark vulnerable
  async function handleLinkFromSearch(componentId) {
    setLinkErr('');
    try {
      await linkSystemComponent(risk.system_id, componentId);
      await linkRiskComponent(risk.id, componentId);
      setSearch(''); setResults([]);
      onChange();
    } catch (err) {
      setLinkErr(err.response?.data?.error || 'Failed to link component.');
    }
  }

  // Create new component, link to system, mark as vulnerable
  async function handleCreated(created) {
    setShowNew(false);
    setLinkErr('');
    try {
      if (risk.system_id) await linkSystemComponent(risk.system_id, created.id);
      await linkRiskComponent(risk.id, created.id);
      onChange();
    } catch (err) {
      setLinkErr(err.response?.data?.error || 'Component created but failed to link.');
    }
  }

  // Components that are on the system because they deliver a security control are
  // surfaced (with their health) in "Controls against this threat". Listing them
  // here too would be confusing, so exclude them from the vulnerable-components
  // display. Keep the full list for the search-dedup above so they still can't be
  // re-added as if absent.
  const displayComponents = systemComponents.filter(c => !c.via_control);
  const hiddenControlComps = systemComponents.length - displayComponents.length;
  const vulnerableCount = displayComponents.filter(c => vulnerableIds.has(c.id)).length;
  const byType = {};
  PPITF_TYPES.forEach(t => { byType[t] = []; });
  displayComponents.forEach(c => { if (byType[c.component_type]) byType[c.component_type].push(c); });


  return (
    <CollapsibleCard
      title="Vulnerable System Components"
      description="Which parts of this system introduce or amplify this risk?"
      helpKey="risk.detail.vulnerable_components"
      // Folded like the coverage panel, and for the same reason: on most systems
      // this is a long inventory whose answer is a count. The summary gives that
      // count, so opening it is a choice rather than a scroll.
      defaultCollapsed
      collapsedSummary={loadingSys ? null : (
        <div className={styles.tcFolded}>
          <span className={vulnerableCount === 0 ? styles.tcFoldedOk : styles.tcFoldedGap}>
            {displayComponents.length} component{displayComponents.length === 1 ? '' : 's'} on this system
            {vulnerableCount === 0
              ? ' — none marked vulnerable to this threat'
              : `, ${vulnerableCount} marked vulnerable to this threat`}
          </span>
          {hiddenControlComps > 0 && (
            <span className={styles.tcFoldedUnknown}>
              A further {hiddenControlComps} deliver{hiddenControlComps === 1 ? 's' : ''} a security
              control and {hiddenControlComps === 1 ? 'is' : 'are'} managed under
              {' '}“Controls against this threat”.
            </span>
          )}
        </div>
      )}
      editing={editMode}
      headerActions={
        <PanelEditButtons
          canEdit={canEdit}
          editing={editMode}
          live
          onEdit={() => setEditMode(true)}
          onDone={exitEdit}
        />
      }
    >
      <div className={styles.compPanelHeader}>
        {editMode && (
          <button className={styles.btnAddAction} onClick={() => setShowNew(true)}>+ New component</button>
        )}
      </div>

      {linkErr && <p className={styles.saveErr}>{linkErr}</p>}

          {loadingSys && <p className={styles.cardHint}>Loading system components…</p>}

          {!loadingSys && displayComponents.length === 0 && (
            <p className={styles.emptyMsg}>
              {systemComponents.length === 0
                ? `No components on this system yet.${editMode ? ' Use "New component" to add one.' : ''}`
                : 'Every component on this system delivers a security control — see “Controls against this threat”.'}
            </p>
          )}

          {!loadingSys && hiddenControlComps > 0 && displayComponents.length > 0 && (
            <p className={styles.cardHint}>
              {hiddenControlComps} control-delivered component{hiddenControlComps === 1 ? '' : 's'} hidden — managed under “Controls against this threat”.
            </p>
          )}

          {!loadingSys && PPITF_TYPES.map(type => {
            const comps = byType[type];
            if (comps.length === 0) return null;
            return (
              <div key={type} className={styles.compTypeCluster}>
                <TypeBadge type={type} small />
                <div className={styles.compPillsRow}>
                  {comps.map(c => {
                    const isVulnerable = vulnerableIds.has(c.id);
                    const chipCls  = isVulnerable ? styles.vulnChip : styles.notSelectedChip;
                    const chipText = isVulnerable ? 'vulnerable' : 'not selected';
                    return (
                      <span key={c.id} id={`risk-component-${c.id}`} className={styles.compVulnRow}>
                        <ComponentPill component={c} variant="subtle" showStatus />
                        {editMode ? (
                          <button
                            type="button"
                            className={chipCls}
                            onClick={() => (isVulnerable ? handleUnmark(c.id) : handleMarkVulnerable(c.id))}
                            title={isVulnerable ? 'Click to mark as not selected' : 'Click to mark as vulnerable'}
                          >{chipText}</button>
                        ) : (
                          <span className={chipCls}>{chipText}</span>
                        )}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Search for components not on the system yet */}
          {editMode && (
            <div className={styles.componentPicker}>
              <p className={styles.compPickerLabel}>Add a component not yet on this system:</p>
              <div className={styles.compSearchRow}>
                <input
                  className={styles.componentSearchInput}
                  placeholder="Search component library (min 2 chars)…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>
              {busy && <p className={styles.cardHint}>Searching…</p>}
              {!busy && results.length > 0 && (
                <div className={styles.componentResults}>
                  {results.slice(0, 8).map(c => (
                    <div key={c.id} className={styles.componentResultRow}>
                      <span className={styles.componentName}>{c.name}</span>
                      <span
                        className={styles.componentTypeChip}
                        style={{
                          background: `color-mix(in srgb, ${getComponentColor(c.component_type).bg} 15%, transparent)`,
                          color: getComponentColor(c.component_type).border,
                          border: `1px solid ${getComponentColor(c.component_type).border}`,
                        }}
                      >
                        {PPITF_LABEL[c.component_type] || c.component_type}
                      </span>
                      <button className={styles.componentAdd} onClick={() => handleLinkFromSearch(c.id)}>
                        Add to system
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {!busy && search.length >= 2 && results.length === 0 && (
                <p className={styles.cardHint}>
                  Not in library.{' '}
                  <button type="button" className={styles.btnLink} onClick={() => { setNewTypeHint('people'); setShowNew(true); }}>
                    Create new component
                  </button>
                </p>
              )}
            </div>
          )}

      {showNew && (
        <ComponentModal
          componentType={newTypeHint || 'technology'}
          onClose={() => setShowNew(false)}
          onSaved={handleCreated}
        />
      )}
    </CollapsibleCard>
  );
}

// ── Risk history ──────────────────────────────────────────────────────────
// Lazy-loaded: data fetched on first expand, not on page load.

// What caused a change, from risk_residual_history.source. A source with no
// label here (e.g. corrective_action) is shown as its raw value.
const SOURCE_LABEL = {
  direct_edit:     'Direct edit',
  action_verified: 'Action verified',
};

// One "label old → new" chip pair; nothing when the value did not change.
function HistoryDelta({ label, prev, next }) {
  if (prev === next) return null;
  return (
    <span className={styles.historyDelta}>
      <span className={styles.historyDeltaLabel}>{label}</span>
      <span className={`${chipClass()} ${scoreClass(prev)}`}>{prev ?? '—'}</span>
      <span className={styles.historyArrow}>→</span>
      <span className={`${chipClass()} ${scoreClass(next)}`}>{next ?? '—'}</span>
    </span>
  );
}

// Risk history (expert view only): every recorded change to the likelihood
// and impact, newest as the API orders them. Folds on its own even inside a
// section, so the history is fetched only when someone asks for it.
// State: history (null = not fetched yet), loading, error, collapsed.
function ResidualHistoryPanel({ riskId }) {
  const [history,   setHistory]   = useState(null); // null = not yet fetched
  const [loading,   setLoading]   = useState(false);
  const [error,     setError]     = useState(null);
  const [collapsed, setCollapsed] = useState(true);

  // Fetch once; later opens reuse what was fetched.
  async function fetchHistory() {
    if (history !== null || loading) return;
    setLoading(true);
    try {
      const data = await getResidualHistory(riskId);
      setHistory(data);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load risk history.');
    } finally {
      setLoading(false);
    }
  }

  // Read `collapsed` before toggling: if it was folded, this click opens it.
  function toggle() {
    const nowOpen = collapsed;
    setCollapsed(c => !c);
    if (nowOpen) fetchHistory();
  }

  return (
    <section className={`${styles.card} ${collapsed ? styles.cardCollapsed : ''}`}>
      <div className={styles.cardHeaderRow}>
        <button
          type="button"
          className={styles.cardHeaderToggle}
          onClick={toggle}
          aria-expanded={!collapsed}
        >
          <h2 className={styles.cardTitle}>Risk history</h2>
        </button>
        <HelpDot k="risk.detail.history" placement="bottom" />
        <div className={styles.cardHeaderRight}>
          <button
            type="button"
            className={styles.chevronBtn}
            onClick={toggle}
            aria-label={collapsed ? 'Expand' : 'Collapse'}
          >
            <span className={styles.collapseChevron} aria-hidden="true">
              <FoldChevron open={!collapsed} />
            </span>
          </button>
        </div>
      </div>
      <p className={styles.cardHint}>Audit trail of every change to this risk&apos;s likelihood and impact.</p>

      {!collapsed && (
        <>
          {loading && <div className={styles.loadingBar} />}
          {error   && <p className={styles.saveErr}>{error}</p>}

          {history !== null && history.length === 0 && (
            <p className={styles.emptyMsg}>No risk changes recorded yet.</p>
          )}

          {history !== null && history.length > 0 && (
            <div className={styles.historyList}>
              {history.map(h => {
                // The score before and after: the worst of likelihood × impact
                // over C, I and A, as the risk's own score is computed.
                const prevMaxScore = Math.max(
                  (h.prev_probability_c ?? 0) * (h.prev_residual_imp_c ?? 0),
                  (h.prev_probability_i ?? 0) * (h.prev_residual_imp_i ?? 0),
                  (h.prev_probability_a ?? 0) * (h.prev_residual_imp_a ?? 0),
                );
                const newMaxScore = Math.max(
                  (h.new_probability_c ?? 0) * (h.new_residual_imp_c ?? 0),
                  (h.new_probability_i ?? 0) * (h.new_residual_imp_i ?? 0),
                  (h.new_probability_a ?? 0) * (h.new_residual_imp_a ?? 0),
                );
                const scoreChanged = prevMaxScore !== newMaxScore;
                return (
                  <div key={h.id} className={styles.historyEntry}>
                    <div className={styles.historyEntryHeader}>
                      <span className={styles.historyWhen}>{fmtDate(h.changed_at)}</span>
                      <span className={styles.historyBy}>{h.changed_by_name || 'System'}</span>
                      <span className={styles.historySource}>
                        {SOURCE_LABEL[h.source] || h.source}
                        {h.source_action_title && (
                          <span className={styles.historyActionRef}> — {h.source_action_title}</span>
                        )}
                      </span>
                      {scoreChanged && (
                        <span className={styles.historyScoreChange}>
                          <span className={`${chipClass()} ${scoreClass(prevMaxScore)}`}>{prevMaxScore || '—'}</span>
                          <span className={styles.historyArrow}>→</span>
                          <span className={`${chipClass()} ${scoreClass(newMaxScore)}`}>{newMaxScore || '—'}</span>
                        </span>
                      )}
                    </div>

                    <div className={styles.historyDeltas}>
                      <HistoryDelta label="P·C" prev={h.prev_probability_c}   next={h.new_probability_c} />
                      <HistoryDelta label="P·I" prev={h.prev_probability_i}   next={h.new_probability_i} />
                      <HistoryDelta label="P·A" prev={h.prev_probability_a}   next={h.new_probability_a} />
                      <HistoryDelta label="I·C" prev={h.prev_residual_imp_c}  next={h.new_residual_imp_c} />
                      <HistoryDelta label="I·I" prev={h.prev_residual_imp_i}  next={h.new_residual_imp_i} />
                      <HistoryDelta label="I·A" prev={h.prev_residual_imp_a}  next={h.new_residual_imp_a} />
                    </div>

                    {h.notes && <p className={styles.historyNotes}>{h.notes}</p>}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ── ValidationPanel ───────────────────────────────────────────────────────────
// Shown on RiskDetailPage for CISO when risk is pending or returned.
// Always displays a readiness checklist; expands into validate/return form
// when the "Validate / Return" button in the header is toggled.

// What must be in place before the CISO may validate. Returns a list of
// { ok, label, section? }; `section` names where a failed check is fixed,
// so the checklist can link to it. "Validate" is disabled until every check
// is ok (the API's own rules apply on submit as well). Reads the summary
// `actions` and `exceptions` that GET /risks/:id includes.
function readinessChecks(risk) {
  const checks = [];
  const activeActions = (risk.actions || []).filter(
    a => a.status !== 'cancelled'
  );
  const activeException = (risk.exceptions || []).find(e => e.status === 'active');
  const threshold = risk.mandatory_action_score ?? 12;
  const levelAboveThreshold = (risk.risk_score ?? 0) >= threshold;

  // 1. Treatment decision
  if (!risk.treatment_decision) {
    checks.push({ ok: false, label: 'Set a treatment decision', section: 'treatment' });
  } else {
    checks.push({ ok: true, label: `Treatment: ${risk.treatment_decision}` });
  }

  // 2. Action requirement for mitigate / transfer
  if (['mitigate', 'transfer'].includes(risk.treatment_decision)) {
    if (activeActions.length === 0) {
      checks.push({ ok: false, label: 'Propose at least one security action', section: 'actions' });
    } else {
      checks.push({ ok: true, label: `${activeActions.length} security action${activeActions.length > 1 ? 's' : ''} in plan` });
    }
  }

  // 3. Accept: need exception or no_action_required if above threshold
  if (risk.treatment_decision === 'accept') {
    if (levelAboveThreshold && !risk.no_action_required && !activeException) {
      checks.push({
        ok: false,
        label: `Risk scores ${risk.risk_score} — formal exception or "no action required" needed`,
        section: 'exceptions',
      });
    } else {
      checks.push({ ok: true, label: activeException ? 'Active exception recorded' : 'Accept conditions met' });
    }
  }

  return checks;
}

// The question section each readiness check's fix lives in. The element to
// scroll to is risk-section-<check section> (ids set on the panels above).
const CHECK_SECTION = { treatment: 'decision', exceptions: 'decision', actions: 'work' };

// Props: risk; open (the form is showing); action ('validate' | 'return'),
// notes, error, busy and their setters — all owned by the page; onSubmit;
// onGo (the page's goToSection).
function ValidationPanel({ risk, open, action, notes, error, busy, onActionChange, onNotesChange, onSubmit, onGo }) {
  const checks = readinessChecks(risk);
  const allOk  = checks.every(c => c.ok);

  const scrollTo = (section) => onGo(CHECK_SECTION[section], `risk-section-${section}`);

  return (
    <div className={styles.validationPanel}>
      {/* Readiness checklist — always visible */}
      <div className={styles.validationReadiness}>
        <span className={styles.validationReadinessLabel}>
          {allOk ? '✓ Ready to validate' : 'Complete before validating'}
          {' '}<HelpDot k="risk.detail.validation_readiness" placement="bottom" />
        </span>
        <div className={styles.validationChecks}>
          {checks.map((c, i) => (
            <span key={i} className={`${styles.validationCheck} ${c.ok ? styles.checkOk : styles.checkFail}`}>
              {c.ok ? '✓' : '✗'}{' '}
              {!c.ok && c.section ? (
                <button className={styles.checkLink} onClick={() => scrollTo(c.section)}>
                  {c.label}
                </button>
              ) : c.label}
            </span>
          ))}
        </div>
      </div>

      {/* Inline validate/return form — shown when header button is toggled */}
      {open && (
        <div className={styles.validationForm}>
          <div className={styles.validationToggle}>
            <button
              className={`${styles.validationToggleBtn} ${action === 'validate' ? styles.toggleValidate : ''}`}
              onClick={() => onActionChange('validate')}
              disabled={busy}
            >
              ✓ Validate
            </button>
            <button
              className={`${styles.validationToggleBtn} ${action === 'return' ? styles.toggleReturn : ''}`}
              onClick={() => onActionChange('return')}
              disabled={busy}
            >
              ↩ Return to analyst
            </button>
          </div>
          {action === 'return' && (
            <textarea
              className={styles.validationNotes}
              value={notes}
              onChange={e => onNotesChange(e.target.value)}
              placeholder="Explain what needs to be addressed before re-submission… (min 10 characters)"
              rows={3}
              disabled={busy}
              autoFocus
            />
          )}
          {error && <p className={styles.validationError}>{error}</p>}
          <div className={styles.validationActions}>
            <button
              className={action === 'validate' ? styles.btnConfirmValidate : styles.btnConfirmReturn}
              onClick={onSubmit}
              disabled={busy || (action === 'validate' && !allOk)}
              title={action === 'validate' && !allOk ? 'Resolve the issues above before validating' : undefined}
            >
              {busy ? 'Submitting…' : action === 'validate' ? 'Confirm validation' : 'Return risk'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
