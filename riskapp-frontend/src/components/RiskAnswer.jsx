// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getRiskAnswer } from '../api';
import { HelpDot } from './HelpDot';
import { RatingChip } from './RatingChip';
import { probabilityLabel, impactLabel } from '../utils/ratingScale';
import styles from './RiskAnswer.module.css';

// THE risk answer (docs/insights-drilldown.md, owner 2026-11-13): four short
// answers about one risk — how bad, why, what is being done, who decided — from
// GET /risks/:id/answer. It unfolds under a risk in every report's list of
// risks, so a reader can go down the list without leaving it, and each answer
// links to its section of the risk page. `lead` puts first the answer the list
// is about (the CISO's agreement list leads with the decision).
//
// In a table: const [openId, toggle] = useRiskUnfold(); the name cell holds
// <RiskOpener open={openId === id} onToggle={() => toggle(id)}>…</RiskOpener>,
// and the row is followed by {openId === id && <RiskAnswerRow colSpan={n} riskId={id} lead="…" />}.
//
// CLAUDE.md, RiskAnswer: a new list of risks in a report uses this rather than
// linking straight to the risk page. Used by RiskDetailPage (at its head), the
// CISO, SIRO, department, system and team reports, and the decisions,
// exposure and changes question parts.
// API: getRiskAnswer (GET /risks/:id/answer), unless the caller passes the
// answer it has already read.
// The four parts below are named by the risk page's section addresses
// (#score, #why, #work, #decision); each card links to its section.

// Words for the dimensions and treatments; ORDER is the usual order of the four parts.
const DIM = { c: 'confidentiality', i: 'integrity', a: 'availability' };
const TREATMENT = { mitigate: 'Mitigate', accept: 'Accept', transfer: 'Transfer', avoid: 'Avoid' };
const ORDER = ['score', 'why', 'work', 'decision'];
// Small wording helpers: "3 objectives", "5 Mar 2026", an objective's name
// (its reference without CIRKS1. then its title).
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const name = (o) => (o.ref ? `${o.ref.replace(/^CIRKS1\./, '')} ${o.title}` : o.title);

// useRiskUnfold — which risk in a list is unfolded (one at a time): returns
// [openId, toggle]; toggling the open one folds it.
export function useRiskUnfold() {
  const [openId, setOpenId] = useState(null);
  return [openId, (id) => setOpenId((cur) => (cur === id ? null : id))];
}

// RiskOpener — the risk's name in a list, as a button with a caret that unfolds its answer.
export function RiskOpener({ open, onToggle, children }) {
  return (
    <button type="button" className={styles.opener} aria-expanded={open} onClick={onToggle}>
      <span className={styles.caret} aria-hidden="true">{open ? '▾' : '▸'}</span>{children}
    </button>
  );
}

// RiskAnswerRow — the table row under a risk that holds its answer across all columns.
export function RiskAnswerRow({ colSpan, riskId, lead }) {
  return (
    <tr className={styles.answerRow}>
      <td colSpan={colSpan}><RiskAnswer riskId={riskId} lead={lead} /></td>
    </tr>
  );
}

// Card — one answer: the question, a headline (coloured by tone: good, warn,
// bad), a sentence or two, and a link to that section of the risk page.
function Card({ section, lead, title, helpKey, headline, tone, children, to, more }) {
  return (
    <div className={`${styles.card} ${lead ? styles.lead : ''}`}>
      <span className={styles.question}>{title} <HelpDot k={helpKey} placement="bottom" /></span>
      <span className={`${styles.headline} ${tone ? styles[tone] : ''}`}>{headline}</span>
      <span className={styles.detail}>{children}</span>
      <Link className={styles.more} to={`${to}#${section}`}>{more} →</Link>
    </div>
  );
}

// Each part below takes `a` (the whole answer), `to` (the risk page) and
// `lead` (this part is the one the list is about, so it is emphasised).
//
// Score — how bad: the score, on the dimension(s) setting it, and the target.
function Score({ a, to, lead }) {
  const score = a.score;
  // The score is the worst of C, I and A; driving lists the dimension(s) giving it.
  const dim = score.driving[0];
  return (
    <Card section="score" lead={lead} title="How bad is it?" helpKey="risk_answer.score" to={to} more="Score and history"
      headline={<RatingChip value={score.now} scale="risk" />}>
      On {score.driving.map((x) => DIM[x]).join(' and ')}: likelihood {probabilityLabel(score.probability[dim])}, impact {impactLabel(score.impact[dim])}.{' '}
      {score.target == null ? 'No committed work, so no target.' : score.target < score.now ? `Committed work brings it to ${score.target}.` : 'Committed work does not lower it.'}
    </Card>
  );
}

// Why — what holds the likelihood down, or that nothing does, and the single
// fix judged to remove the most.
function Why({ a, to, lead }) {
  const why = a.why;
  const counts = why.counts;
  const inPlace = counts.operational + counts.degraded;
  const dim = DIM[why.setting.dimension];
  // Three cases: no objective counters the threat at all; one or more in place
  // set the likelihood (setting.by); or none in place lowers it.
  let headline; let tone; let body;
  if (counts.total === 0) {
    headline = 'No objective counters this threat'; tone = 'bad';
    body = <>The control library links no objective to this threat, so nothing can lower its likelihood here.</>;
  } else if (why.setting.by.length) {
    headline = `Set by ${name(why.setting.by[0])}`;
    body = <>{inPlace} of {plural(counts.total, 'objective')} against this threat are in place. {why.setting.by.length > 1 ? `${why.setting.by.length} of them hold` : 'It holds'} the {dim} likelihood at {why.setting.probability}, down from the threat&rsquo;s own {why.setting.threat_probability}.</>;
  } else {
    headline = inPlace ? 'Nothing in place lowers it' : `${counts.total - counts.not_applicable} of ${counts.total} objectives not in place`;
    tone = 'bad';
    body = <>
      {inPlace > 0 && <>{inPlace} of {plural(counts.total, 'objective')} against this threat are in place
        {why.in_place_no_effect > 0 && <>; {why.in_place_no_effect} judged not to lower {dim}</>}
        {why.in_place_unjudged > 0 && <>; {why.in_place_unjudged} not judged</>}. </>}
      The score is the threat&rsquo;s own {dim} likelihood ({why.setting.threat_probability}).
    </>;
  }
  return (
    <Card section="why" lead={lead} title="Why this score?" helpKey="risk_answer.why" to={to} more="The objectives" headline={headline} tone={tone}>
      {body}{' '}
      {why.best_fix
        ? <>Putting <b>{name(why.best_fix)}</b> in place would bring it to {why.best_fix.score_if_fixed}.</>
        : why.not_in_place.length > 0 && (inPlace > 0 || why.setting.by.length
          ? <>{plural(why.not_in_place.length, 'objective')} not in place{why.fixes_unjudged ? '; nobody has judged what they would remove' : ''}.</>
          : why.fixes_unjudged > 0 && <>Nobody has judged what putting them in place would remove.</>)}
    </Card>
  );
}

// Work — what is being done: the first open action, or why there is none.
function Work({ a, to, lead }) {
  const work = a.work;
  // Open actions: anything not finished, refused or put off.
  const live = work.actions.filter((x) => !['completed', 'verified', 'rejected', 'deferred'].includes(x.status));
  const first = live[0];
  const accepting = a.decision.treatment_decision === 'accept';
  const headline = first ? plural(work.open, 'security action') + ' open'
    : work.actions.length ? 'All its actions are finished' : accepting ? 'None needed: accepted' : 'No security action';
  const tone = first ? (work.overdue ? 'warn' : null) : (!work.actions.length && !accepting ? 'bad' : null);
  return (
    <Card section="work" lead={lead} title="What is being done?" helpKey="risk_answer.work" to={to} more="The work" headline={headline} tone={tone}>
      {first ? <>
        &ldquo;{first.title}&rdquo;: {first.items_done} of {plural(first.items, 'item')} done
        {first.accepted ? '' : ', awaiting acceptance'}
        {first.target_date && <>, due {day(first.target_date)}{first.overdue ? ' (overdue)' : ''}</>}
        {first.owner_name && <>; {first.owner_name} is accountable</>}.
      </> : work.actions.length ? <>{plural(work.actions.length, 'action')} recorded, none open.</>
        : accepting ? <>The treatment decided is to accept the risk.</>
        : a.decision.treatment_decision ? <>The treatment is {a.decision.treatment_decision}, but no action has been built.</>
        : <>No treatment has been decided yet.</>}
    </Card>
  );
}

// Decision — who decided: the treatment, whether the business agreed it (by
// the CISO report's rule: a minuted SWG decision or the owner's own act), the
// owner, any acceptance, and whether the score is beyond the owner's authority.
function Decision({ a, to, lead }) {
  const decision = a.decision;
  const treatment = TREATMENT[decision.treatment_decision];
  const headline = decision.agreement === 'agreed' ? `${treatment || 'Agreed'}: agreed by the business`
    : decision.agreement === 'decided_not_agreed' ? `${treatment}, not agreed`
    : decision.validation_status !== 'validated' ? 'Not yet validated' : 'No treatment decided';
  const tone = decision.agreement === 'agreed' ? 'good' : 'warn';
  return (
    <Card section="decision" lead={lead} title="Who decided what?" helpKey="risk_answer.decision" to={to} more="The decision record" headline={headline} tone={tone}>
      Risk owner: {decision.owner_names || 'nobody'}{decision.owner_is_siro_fallback ? ' (the SIRO, as the department has no Information Asset Owner)' : ''}.{' '}
      {decision.minuted && <>Minuted {day(decision.minuted.meeting_date)}{decision.minuted.about === 'security_action' ? ' on its action' : ''}: &ldquo;{decision.minuted.decision_text}&rdquo;. </>}
      {!decision.minuted && decision.owner_act && <>{decision.owner_act.kind === 'acceptance' ? 'Accepted' : 'Its action accepted'} by {decision.owner_act.by}, {day(decision.owner_act.at)}. </>}
      {decision.agreement === 'decided_not_agreed' && <>Agreement needs a minuted Security Working Group decision, or the owner accepting it or its action. </>}
      {decision.acceptance && <>Accepted by {decision.acceptance.by} until {day(decision.acceptance.expires_at)}. </>}
      {a.score.now > decision.owner_max && <>Above {decision.owner_max}: beyond the risk owner&rsquo;s authority to accept.</>}
    </Card>
  );
}

// Which component draws each part.
const PARTS = { score: Score, why: Why, work: Work, decision: Decision };

// `answer` passes one already read (the risk page reads it once for its diagram
// too); `omit` leaves out answers the page shows another way (the risk page
// draws How bad is it? as a diagram).
export function RiskAnswer({ riskId, lead = 'score', answer = null, omit = [] }) {
  const [a, setA] = useState(answer);  // the answer, as given or as fetched
  const [error, setError] = useState('');
  // Use the given answer, or fetch it. `live` stops a late reply for a risk the
  // list has since moved off being shown. A 403 means the risk is out of the
  // reader's department scope, which is worth saying in words.
  useEffect(() => {
    if (answer) { setA(answer); return undefined; }
    let live = true;
    setA(null); setError('');
    getRiskAnswer(riskId).then((x) => { if (live) setA(x); })
      .catch((e) => { if (live) setError(e?.response?.status === 403 ? 'This risk is outside your department.' : 'Could not load the answer.'); });
    return () => { live = false; };
  }, [riskId, answer]);
  if (error) return <p className={styles.note} role="alert">{error}</p>;
  if (!a) return <p className={styles.note}>Working it out…</p>;
  const to = `/risks/${riskId}`;
  // A section with no answer of its own (#about, from the risk page's address)
  // leads with none: the four answers stay in their usual order.
  const order = (PARTS[lead] ? [lead, ...ORDER.filter((k) => k !== lead)] : ORDER).filter((k) => !omit.includes(k));
  return (
    <div className={styles.answer} aria-label={`${a.system_name}, ${a.threat_name}: the answer`}>
      {order.map((k) => {
        const Part = PARTS[k];
        return <Fragment key={k}><Part a={a} to={to} lead={k === lead} /></Fragment>;
      })}
    </div>
  );
}
