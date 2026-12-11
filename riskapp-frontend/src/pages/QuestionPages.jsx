// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/QuestionPages.jsx
//
// Four Insights "question" pages, one exported component each:
//   QualityQuestionPage   /reporting/quality   GET /reports/quality
//   StandardQuestionPage  /reporting/standard  GET /reports/standards, then
//                                              GET /reports/standards/:code
//   WorkQuestionPage      /reporting/work      GET /reports/work
//   ChangesQuestionPage   /reporting/changes   GET /reports/changes
// Each wraps components/QuestionPage.jsx, which draws the title, the intro,
// the department picker, loading and errors, and checks access: reports.read,
// or reports.department for the two that can be viewed per department
// (Work and Changes; Quality and Standard pass byDepartment={false} and are
// organisation-wide only). The API checks again. The body of each page is
// its own component (QualityQuestion, StandardQuestion, WorkQuestion,
// ChangesQuestion), with a summary picture on two of them (a rating spread on quality, a CompletenessRing on the standard).
// The chosen tab, filter, standard and period live in the address (query
// string, via useUrlState), so a view can be bookmarked or linked to and
// Back returns to it.

import { useState, useEffect } from 'react';
import { getQualityQuestion, getReportStandards, getStandardQuestion, getWorkQuestion, getChangesQuestion } from '../api';
import { useUrlState } from '../hooks/useUrlState';
import { QuestionPage, QuestionTabs } from '../components/QuestionPage';
import { CompletenessRing } from '../components/CompletenessRing';
import { QualityQuestion, hasRating } from '../components/QualityQuestion';
import { ResistanceChip } from '../components/ResistanceChip';
import { HelpDot } from '../components/HelpDot';
import { StandardQuestion } from '../components/StandardQuestion';
import { WorkQuestion } from '../components/WorkQuestion';
import { ChangesQuestion } from '../components/ChangesQuestion';
import styles from './BoardSummaryPage.module.css';
import own from './CoverageQuestionPage.module.css';
import { chipClass, chipWordClass, maturityColorClass } from '../utils/riskColors';

// The remaining question pages (docs/insights-drilldown.md step 3): control
// quality, meeting a standard, work in progress, what changed. Each is the
// QuestionPage frame around its part; the view lives in the address.

// pick(value, tabs, fallback): `value` if it is one of the tab keys, else
// `fallback`, so a mistyped or out-of-date address value still shows a tab.
const pick = (value, tabs, fallback) => (tabs.some(([k]) => k === value) ? value : fallback);
// plural(2, 'item') → "2 items".
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// RatingSpread — how many objectives sit at each rating, as columns in rating
// order (not rated, 1 … 5, supporting), each bar in its rating chip's colour
// with the chip beneath. Replaced a strong/adequate/weak ring: the scale has no
// threshold, so nothing here is coloured as good or bad (owner, 2026-12-09).
function RatingSpread({ objectives }) {
  const cols = [['not_rated', { value: null }, own.spreadNone], ...[1, 2, 3, 4, 5].map((v) => [String(v), { value: v }, own[`spread${v}`]]),
    ['supporting', { supporting: true }, null]];
  const counts = cols.map(([k]) => objectives.filter((o) => hasRating(o, k)).length);
  // Supporting objectives resist no attack, so they are counted apart, without
  // a bar; the bars are scaled over the others, or 91 supporting would flatten them.
  const most = Math.max(1, ...counts.slice(0, -1));
  return (
    <figure className={own.spread} aria-label={`Objectives by rating: ${cols.map(([k], i) => `${k === 'not_rated' ? 'not rated' : k} ${counts[i]}`).join(', ')}`}>
      <figcaption className={own.spreadTitle}>Objectives by rating <HelpDot k="quality.spread" /></figcaption>
      <div className={own.spreadCols} aria-hidden="true">
        {cols.map(([k, chip, cls], i) => (
          <div key={k} className={`${own.spreadCol} ${k === 'supporting' ? own.spreadApart : ''}`}>
            <span className={own.spreadCount}>{counts[i]}</span>
            {k === 'supporting' ? <span className={own.spreadNoTrack} /> : <span className={own.spreadTrack}><span className={cls} style={{ height: `${(counts[i] / most) * 100}%` }} /></span>}
            <ResistanceChip {...chip} variant="number" />
          </div>
        ))}
      </div>
    </figure>
  );
}

// Control quality: each applicable control objective's effectiveness rating,
// by objective or by who rates them. Address keys: ?by= (tab), ?rating= (rating
// filter on the objective tab: 1-5, not_rated or supporting; '' shows every rating).
export function QualityQuestionPage() {
  const TABS = [['objective', 'By control objective'], ['owner', 'Who rates them']];
  // One button per rating, in rating order, lowest first (owner, 2026-12-09):
  // not rated, the five levels an objective resists attacks up to, supporting.
  // Each button IS the rating chip (ResistanceChip), with its count beside it.
  // No grouping into weak or strong: the scale has no threshold
  // (docs/attacker-capability.md).
  const RATINGS = [['', null], ['not_rated', { value: null }],
    ...[1, 2, 3, 4, 5].map((v) => [String(v), { value: v }]), ['supporting', { supporting: true }]];
  const [by, setBy] = useUrlState('by', 'objective');
  const [rated, setRated] = useUrlState('rating', '');
  const tab = pick(by, TABS, 'objective');
  const rating = pick(rated, RATINGS, '');
  return (
    <QuestionPage title="Control quality" helpKey="quality.title" byDepartment={false} feature="see control quality"
      intro="How capable an attacker each applicable control objective is judged to resist, not rated and lowest rated first, with the high risks leaning on it. Supporting objectives, which resist no attack themselves, are counted apart."
      load={() => getQualityQuestion()}>
      {(r) => <>
        <div className={own.top}>
          <RatingSpread objectives={r.objectives} />
          <div className={own.controls}>
            <QuestionTabs tabs={TABS} value={tab} onChange={setBy} />
            {tab === 'objective' && (
              <div className={own.chipButtons} role="group" aria-label="Resists attacks up to">
                {RATINGS.map(([k, chip]) => (
                  <button key={k || 'all'} type="button" aria-pressed={rating === k} className={`${own.chipBtn} ${rating === k ? own.chipOn : ''}`} onClick={() => setRated(k)}>
                    {chip ? <ResistanceChip {...chip} /> : <span className={`${chipClass()} ${chipWordClass()} ${maturityColorClass(null)}`}>Every rating</span>}
                    <span className={own.chipCount}>{k ? r.objectives.filter((o) => hasRating(o, k)).length : r.objectives.length}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <QualityQuestion data={r} by={tab} rating={rating} />
      </>}
    </QuestionPage>
  );
}

// Meeting a standard: which requirements of one standard are not met, by
// requirement or by objective. Address keys: ?by= (tab), ?standard= (the
// standard's code; empty means the first switched-on standard). `standards`
// is the list for the picker, fetched once; the picker shows only when there
// is more than one.
export function StandardQuestionPage() {
  const TABS = [['requirement', 'Requirements not met'], ['objective', 'Objectives falling short']];
  const [by, setBy] = useUrlState('by', 'requirement');
  const [code, setCode] = useUrlState('standard', '');
  const [standards, setStandards] = useState(null);
  const tab = pick(by, TABS, 'requirement');
  useEffect(() => { getReportStandards().then((d) => setStandards(d.standards)).catch(() => setStandards([])); }, []);
  // Until the standards list arrives (and if it fails or is empty) `chosen` is
  // '', so the load below answers "no standard" without calling the API.
  // `reload={[chosen]}` makes QuestionPage load again once a code is known.
  const chosen = code || standards?.[0]?.code || '';
  return (
    <QuestionPage title={(r) => (r?.name && !r.none ? `Meeting the ${r.name} standard` : 'Meeting a standard')} helpKey="standard.title" byDepartment={false} feature="see how a standard is met"
      intro="Which requirements of a standard are not met, and the control objectives holding each back. A requirement is met only when every objective mapped to it is in place."
      load={() => (chosen ? getStandardQuestion(chosen) : Promise.resolve({ loaded: false, name: 'No standard', none: true }))}
      reload={[chosen]}>
      {(r) => r.none ? <p className={styles.note}>No standard is switched on with its requirements loaded.</p> : <>
        <div className={own.top}>
          <CompletenessRing size={88} complete={r.totals.covered} partial={r.totals.partial} missing={r.totals.gap}
            labels={{ complete: 'met', partial: 'partly met', missing: 'not met' }} of={`${r.name} requirements`} />
          <div className={own.controls}>
            {standards?.length > 1 && (
              <label className={own.picker}>
                <span>Standard</span>
                <select value={chosen} onChange={(e) => setCode(e.target.value)}>
                  {standards.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
                </select>
              </label>
            )}
            <QuestionTabs tabs={TABS} value={tab} onChange={setBy} />
            {r.totals.excluded > 0 && <p className={styles.note}>{plural(r.totals.excluded, 'requirement')} excluded, with a reason recorded in the Statement of Applicability.</p>}
          </div>
        </div>
        <StandardQuestion data={r} by={tab} />
      </>}
    </QuestionPage>
  );
}

// Work in progress: the security actions in hand, by action or by person.
// Can be narrowed to one department (QuestionPage's picker passes `dept`).
// Address key: ?by= (tab).
export function WorkQuestionPage() {
  const TABS = [['action', 'The actions'], ['person', 'Who holds the work']];
  const [by, setBy] = useUrlState('by', 'action');
  const tab = pick(by, TABS, 'action');
  return (
    <QuestionPage title="Work in progress" helpKey="work.title" feature="see the security work in progress"
      intro="The security actions in hand: what is overdue, who holds the items, and the risk points each will remove."
      load={(dept) => getWorkQuestion(dept)}>
      {(r) => <>
        <div className={own.top}>
          <p className={styles.note}>
            {plural(r.totals.actions, 'action')} in hand ({r.totals.awaiting_acceptance} awaiting acceptance), {r.totals.overdue} overdue;
            {' '}{plural(r.totals.open_items, 'item')} open; {r.totals.points} risk points to remove.
          </p>
          <div className={own.controls}><QuestionTabs tabs={TABS} value={tab} onChange={setBy} /></div>
        </div>
        <WorkQuestion data={r} by={tab} />
      </>}
    </QuestionPage>
  );
}

// What changed: every risk-score change in a period, each change or by
// cause. Address keys: ?by= (tab), ?days= (30, 90 or 365; anything else
// falls back to 90), ?direction= ('', 'down' or 'up'; only on the "each
// change" tab, and applied by ChangesQuestion, not by the API).
export function ChangesQuestionPage() {
  const TABS = [['change', 'Each change'], ['cause', 'By cause']];
  const PERIODS = [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last year']];
  const [by, setBy] = useUrlState('by', 'change');
  const [days, setDays] = useUrlState('days', '90');
  const [direction, setDirection] = useUrlState('direction', '');
  const tab = pick(by, TABS, 'change');
  const period = pick(days, PERIODS, '90');
  return (
    <QuestionPage title="What changed" helpKey="changes.title" feature="see what changed"
      intro="Every change to a risk score in the period, and the event that moved it."
      load={(dept) => getChangesQuestion(dept, period)} reload={[period]}>
      {(r) => <>
        <div className={own.top}>
          <p className={styles.note}>
            {plural(r.totals.changes, 'change')} in the last {r.days} days: {r.totals.down} down, {r.totals.up} up; {r.totals.points} risk points removed overall.
          </p>
          <div className={own.controls}>
            <QuestionTabs tabs={TABS} value={tab} onChange={setBy} />
            <div className={own.tabs} role="group" aria-label="Period">
              {PERIODS.map(([k, label]) => (
                <button key={k} type="button" aria-pressed={period === k} className={period === k ? own.on : own.off} onClick={() => setDays(k)}>{label}</button>
              ))}
            </div>
            {tab === 'change' && (
              <div className={own.tabs} role="group" aria-label="Direction">
                {[['', 'Both'], ['down', 'Down'], ['up', 'Up']].map(([k, label]) => (
                  <button key={k || 'both'} type="button" aria-pressed={direction === k} className={direction === k ? own.on : own.off} onClick={() => setDirection(k)}>{label}</button>
                ))}
              </div>
            )}
          </div>
        </div>
        <ChangesQuestion data={r} by={tab} direction={direction} />
      </>}
    </QuestionPage>
  );
}
