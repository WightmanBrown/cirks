// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/RiskDifficultyPage.jsx — /risks/difficulty, "How capable would an
// attacker have to be?" (owner, 2026-12-08). The risk register read the second
// way the scale key offers (ScaleKey.jsx, docs/attacker-capability.md §0.6):
// a likelihood value is also how easy the attack is to carry through, and so
// the least capable attacker who could succeed — likelihood 5 Minimal …
// likelihood 1 State-level.
//
// Read only. Nothing is stored or calculated beyond that relabelling: the dot
// is the likelihood of the dimension that sets the score today, the ring the
// same for the target after planned work. There is no appetite line (owner,
// 2026-12-07: appetite is per system, no fixed threshold), so nothing is drawn
// as falling short, and the levels have their own colour, never the risk
// bands' (hazard H11). Each risk unfolds its RiskAnswer at *Why this score?*,
// where the control objectives against the threat carry their ratings.
//
// Only a DELIBERATE threat has an attacker, so only those risks are drawn on
// the line and counted. Accidental and environmental threats (a failure, a
// lost laptop, a flood: threats.threat_category) are listed apart with their
// scores, never placed on an attacker scale. A risk whose threat has no
// category is treated as deliberate, so nothing silently disappears.
//
// API: GET /operations/risk-heatmap/current (getCurrentRisks), scoped by the
// API as the register is. Address: ?dept= (department name), ?work=
// ('' every risk, 'planned' work planned, 'none' no work planned).
import { Fragment, useEffect, useMemo, useState } from 'react';
import { getCurrentRisks } from '../api';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { HelpDot } from '../components/HelpDot';
import { SortableTh } from '../components/SortableTh';
import { RiskAnswerRow, RiskOpener, useRiskUnfold } from '../components/RiskAnswer';
import { Score } from '../components/ExposureQuestion';
import { useTableSort } from '../hooks/useTableSort';
import { useUrlState } from '../hooks/useUrlState';
import { useScrollRestore } from '../hooks/useScrollRestore';
import {
  RESISTANCE_WORDS, PROBABILITY_WORDS, LIKELIHOOD_DIFFICULTY_WORDS, LIKELIHOOD_DIFFICULTY_MEANINGS,
} from '../utils/ratingScale';
import base from './BoardSummaryPage.module.css';
import table from '../components/CoverageQuestion.module.css';
import own from './CoverageQuestionPage.module.css';
import styles from './RiskDifficultyPage.module.css';

const LEVELS = [1, 2, 3, 4, 5];               // attacker level, Minimal → State-level
const DIMS = ['c', 'i', 'a'];

/** Attacker level 1–5 for a likelihood 1–5 (5 Easy → 1 Minimal), or null. */
export function levelFor(likelihood) {
  if (likelihood == null) return null;
  const v = Math.round(Number(likelihood));
  return v >= 1 && v <= 5 ? 6 - v : null;
}

/**
 * The dimension that sets the score, as the register reads it: the highest
 * likelihood × impact; a tie goes to the higher likelihood (the easier attack).
 * prefix 'prob_' for today, 'tgt_p_' for the target. Returns
 * { score, likelihood } or null when no dimension is judged.
 */
export function setting(r, prefix) {
  let best = null;
  for (const d of DIMS) {
    const p = r[`${prefix}${d}`];
    if (p == null) continue;
    const s = Number(p) * Number(r[`impact_${d}`] ?? 1);
    if (!best || s > best.score || (s === best.score && p > best.likelihood)) best = { score: s, likelihood: Number(p) };
  }
  return best;
}

/** One register row → the page's row. */
export function toRow(r) {
  const now = setting(r, 'prob_');
  const tgt = setting(r, 'tgt_p_');
  return {
    id: r.risk_id,
    system: r.system_name,
    threat: r.threat_name,
    department: r.department_name,
    attack: !r.threat_category || r.threat_category === 'deliberate',
    category: r.threat_category || null,
    score: now?.score ?? null,
    level: levelFor(now?.likelihood),
    target: tgt ? levelFor(tgt.likelihood) : null,
    targetScore: tgt?.score ?? null,
  };
}

// The x position of a level's centre on the line, as a percentage.
const at = (lv) => ((lv - 0.5) / 5) * 100;

function Line({ level, target }) {
  if (level == null) return <span className={table.sub}>Likelihood not judged</span>;
  const moves = target != null && target !== level;
  const title = `Today: ${RESISTANCE_WORDS[level - 1]}` + (target == null ? '; no work planned'
    : moves ? `; after the planned work: ${RESISTANCE_WORDS[target - 1]}` : '; the planned work does not change it');
  return (
    <div className={styles.track} role="img" aria-label={title} title={title}>
      <div className={styles.cells} aria-hidden="true">{LEVELS.map((l) => <i key={l} />)}</div>
      {moves && <div className={styles.link} style={{ left: `${at(Math.min(level, target))}%`, width: `${Math.abs(at(target) - at(level))}%` }} />}
      {target != null && <div className={`${styles.dot} ${styles.after}`} style={{ left: `${at(target)}%` }} />}
      <div className={`${styles.dot} ${styles.now}`} style={{ left: `${at(level)}%` }} />
      {!moves && (
        <span className={styles.tag} style={at(level) > 60 ? { right: `calc(${100 - at(level)}% + 16px)` } : { left: `calc(${at(level)}% + 16px)` }}>
          {target == null ? 'no work planned' : 'planned work does not change it'}
        </span>
      )}
    </div>
  );
}

export function RiskDifficultyPage() {
  const [risks, setRisks] = useState(null);
  const [error, setError] = useState(null);
  const [dept, setDept] = useUrlState('dept', '');
  const [work, setWork] = useUrlState('work', '');
  const [openId, toggle] = useRiskUnfold();

  useEffect(() => {
    getCurrentRisks().then((d) => setRisks((d.risks || []).map(toRow)))
      .catch((err) => setError(err.response?.data?.error || 'The risks could not be loaded.'));
  }, []);
  useScrollRestore(risks != null);

  const departments = useMemo(() => [...new Set((risks || []).map((r) => r.department).filter(Boolean))].sort(), [risks]);
  const inDept = useMemo(() => (risks || []).filter((r) => !dept || r.department === dept), [risks, dept]);
  const shown = useMemo(() => inDept.filter((r) => r.attack
    && (work === 'planned' ? r.target != null : work === 'none' ? r.target == null : true)), [inDept, work]);
  const notAttacks = useMemo(() => inDept.filter((r) => !r.attack)
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1)), [inDept]);
  const [openOther, toggleOther] = useRiskUnfold();

  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(shown, {
    accessors: { risk: (r) => `${r.system} ${r.threat}`, score: (r) => r.score ?? -1, level: (r) => r.level ?? 99 },
    defaultCompare: (a, b) => (a.level ?? 99) - (b.level ?? 99) || (b.score ?? -1) - (a.score ?? -1),
  });
  const sort = { sortKey, sortDir, onSort: toggleSort };
  const counts = LEVELS.map((l) => shown.filter((r) => r.level === l).length);
  const moved = shown.filter((r) => r.target != null && r.level != null && r.target > r.level).length;
  const WORK = [['', 'Every risk'], ['planned', 'Work planned'], ['none', 'No work planned']];

  return (
    <Shell>
      <div className={base.page}>
        <BackButton />
        <div className={base.header}>
          <div>
            <h1 className={base.title}>How capable would an attacker have to be? <HelpDot k="difficulty.title" placement="bottom" /></h1>
            <p className={base.desc}>
              The current risks, read the second way the likelihood scale allows: not how often the attack would succeed, but how
              easy it is to carry through, and so the least capable attacker who could succeed. It is the same value as the
              likelihood, read differently; nothing here is a new judgement, and no score changes.
            </p>
          </div>
          {departments.length > 1 && (
            <label className={own.picker}>
              <span>Department</span>
              <select value={dept} onChange={(e) => setDept(e.target.value)}>
                <option value="">Every department</option>
                {departments.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>
          )}
        </div>

        {error && <div className={base.error} role="alert">{error}</div>}
        {!risks && !error && <p className={base.note}>Loading the risks…</p>}

        {risks && (
          <>
            <section className={base.panel} aria-labelledby="dist">
              <h2 id="dist" className={base.panelTitle}>Least capable attacker who could succeed today <HelpDot k="difficulty.distribution" /></h2>
              <div className={styles.dist}>
                {LEVELS.map((l, i) => (
                  <div key={l} className={styles.distCell}>
                    <span className={styles.distCount}>{counts[i]}</span>
                    <span className={styles.distBar}><span style={{ height: `${shown.length ? (counts[i] / Math.max(...counts, 1)) * 100 : 0}%` }} /></span>
                    <span className={styles.distLabel}>{RESISTANCE_WORDS[i]} ({l})</span>
                  </div>
                ))}
              </div>
              <p className={base.note}>
                {shown.length} risk{shown.length === 1 ? '' : 's'} from deliberate threats shown. The planned work makes {moved} of them harder to carry through.
                {notAttacks.length > 0 && <> {notAttacks.length} from accidental or environmental threats are listed below, not on this scale.</>}
              </p>
            </section>

            <section className={base.panel} aria-labelledby="reg">
              <div className={own.top}>
                <h2 id="reg" className={base.panelTitle}>The risks <HelpDot k="difficulty.register" /></h2>
                <div className={own.tabs} role="group" aria-label="Planned work">
                  {WORK.map(([k, label]) => (
                    <button key={k || 'all'} type="button" aria-pressed={work === k} className={work === k ? own.on : own.off} onClick={() => setWork(k)}>{label}</button>
                  ))}
                </div>
              </div>
              <div className={styles.scroll}>
                <table className={`${table.table} ${styles.reg}`}>
                  <thead>
                    <tr>
                      <SortableTh column="risk" {...sort} helpKey="difficulty.col.risk">Risk</SortableTh>
                      <SortableTh column="score" {...sort} className={table.num} helpKey="difficulty.col.score">Score</SortableTh>
                      <SortableTh column="level" {...sort} className={styles.lineHead} helpKey="difficulty.col.attacker">Least capable attacker who could succeed</SortableTh>
                    </tr>
                    <tr className={styles.scaleRow}>
                      <th aria-hidden="true" />
                      <th aria-hidden="true" />
                      <th><span className={styles.scaleHead}>{RESISTANCE_WORDS.map((w) => <span key={w}>{w}</span>)}</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map((r) => (
                      <Fragment key={r.id}>
                        <tr>
                          <td>
                            <RiskOpener open={openId === r.id} onToggle={() => toggle(r.id)}>{r.system} — {r.threat}</RiskOpener>
                            {r.department && <span className={table.sub}>{r.department}</span>}
                          </td>
                          <td className={table.num}><Score value={r.score} /></td>
                          <td className={styles.lineCell}><Line level={r.level} target={r.target} /></td>
                        </tr>
                        {openId === r.id && <RiskAnswerRow colSpan={3} riskId={r.id} lead="why" />}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
                {sorted.length === 0 && <p className={base.note}>No risks match.</p>}
              </div>
              <div className={styles.key}>
                <span><i className={`${styles.keyDot} ${styles.now}`} />Today</span>
                <span><i className={`${styles.keyDot} ${styles.after}`} />After the planned work</span>
                <span>Score: likelihood × impact, as on the register</span>
              </div>
            </section>

            {notAttacks.length > 0 && (
              <section className={base.panel} aria-labelledby="other">
                <h2 id="other" className={base.panelTitle}>Not an attack <HelpDot k="difficulty.not_attack" /></h2>
                <p className={base.note}>
                  Accidental and environmental threats have no attacker, so the question does not apply. Their likelihood is read as frequency only.
                </p>
                <details>
                  <summary>{notAttacks.length} risk{notAttacks.length === 1 ? '' : 's'} from accidental or environmental threats</summary>
                  <table className={table.table}>
                    <thead><tr><th>Risk</th><th>Kind of threat</th><th className={table.num}>Score</th></tr></thead>
                    <tbody>
                      {notAttacks.map((r) => (
                        <Fragment key={r.id}>
                          <tr>
                            <td>
                              <RiskOpener open={openOther === r.id} onToggle={() => toggleOther(r.id)}>{r.system} — {r.threat}</RiskOpener>
                              {r.department && <span className={table.sub}>{r.department}</span>}
                            </td>
                            <td>{r.category === 'environmental' ? 'Environmental' : 'Accidental'}</td>
                            <td className={table.num}><Score value={r.score} /></td>
                          </tr>
                          {openOther === r.id && <RiskAnswerRow colSpan={3} riskId={r.id} lead="why" />}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </details>
              </section>
            )}

            <section className={base.panel} aria-labelledby="scale">
              <h2 id="scale" className={base.panelTitle}>The five levels <HelpDot k="difficulty.scale" /></h2>
              <table className={table.table}>
                <thead><tr><th>Attacker</th><th>Who could succeed</th><th>Likelihood</th><th>Read as frequency</th><th>Read as difficulty</th></tr></thead>
                <tbody>
                  {LEVELS.map((l) => {
                    const v = 6 - l;   // the likelihood value
                    return (
                      <tr key={l}>
                        <td>{RESISTANCE_WORDS[l - 1]} ({l})</td>
                        <td>{LIKELIHOOD_DIFFICULTY_MEANINGS[v - 1]}</td>
                        <td className={table.num}>{v}</td>
                        <td>{PROBABILITY_WORDS[v - 1]}</td>
                        <td>{LIKELIHOOD_DIFFICULTY_WORDS[v - 1]}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>

            <section className={base.panel} aria-labelledby="mis">
              <h2 id="mis" className={base.panelTitle}>How it can be misread</h2>
              <div className={styles.mis}>
                <div><strong>&ldquo;It needs an advanced attacker, so it is unlikely.&rdquo;</strong>
                  <p>The level is how high the bar is, not how often someone clears it. Plenty of advanced attackers are active; whether anyone has reason to try is part of the likelihood judgement.</p></div>
                <div><strong>&ldquo;We have strong endpoint protection, so we are expert-grade.&rdquo;</strong>
                  <p>The easiest route still open sets the bar, not the strongest control. Unfold a risk to see the objectives against its threat and their ratings.</p></div>
                <div><strong>&ldquo;This one falls short.&rdquo;</strong>
                  <p>Nothing on this page falls short: CIRKS holds no level the organisation intends to resist. What is acceptable depends on the system and how bad the consequence is, as the score already says.</p></div>
              </div>
            </section>
          </>
        )}
      </div>
    </Shell>
  );
}
