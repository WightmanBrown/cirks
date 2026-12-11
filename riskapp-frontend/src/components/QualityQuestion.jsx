// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
import { Link } from 'react-router-dom';
import { SortableTh } from './SortableTh';
import { useTableSort } from '../hooks/useTableSort';
import styles from './CoverageQuestion.module.css';
import { ResistanceChip } from './ResistanceChip';

// Control quality, answered (docs/insights-drilldown.md step 3), from
// GET /reports/quality: the applicable control objectives by how well they are
// judged to work, lowest rated first, with the high risks leaning on each;
// or who is to rate them. `by`: 'objective' | 'owner'. `rating` narrows the list.
//
// Used by pages/QuestionPages.jsx inside a QuestionPage frame, which fetches
// the answer; this part only draws it. Props: data (the GET /reports/quality
// answer), by, rating ('' for all; see hasRating), limit (rows shown in the objectives table).

// An objective's name: its reference without the CIRKS1. prefix, then its title.
const label = (o) => `${o.framework_ref ? `${o.framework_ref.replace(/^CIRKS1\./, '')} ` : ''}${o.title}`;
// A date as "5 Mar 2026", or null.
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null);

// Sort order for the rating column, as the filters run: not rated, then
// 1 Minimal … 5 State-level, then supporting.
export const ratingRank = (o) => (o.effectiveness_supporting ? 6 : o.effectiveness ?? 0);
// Systems it is in place on, for sorting. An objective delivered once for the
// organisation or a group is not counted per system, so it sorts as blank.
const inPlaceOf = (o) => (o.delivery === 'organisation' || o.delivery === 'group' ? null : o.systems_in_place);

// Owners — the objective owners table: per owner, their objectives not rated,
// rated Minimal (1) and rated Intermediate (2), the first to rate or look at.
// The column headings are the rating chips themselves.
function Owners({ rows: given }) {
  const { sorted: rows, sortKey, sortDir, toggleSort } = useTableSort(given, { accessors: {
    owner: (o) => o.owner_name, not_rated: (o) => o.not_rated, minimal: (o) => o.minimal, intermediate: (o) => o.intermediate,
  } });
  const sort = { sortKey, sortDir, onSort: toggleSort };
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <SortableTh column="owner" {...sort} helpKey="quality.col.owner">Owner</SortableTh>
          <SortableTh column="not_rated" {...sort} className={styles.num} helpKey="quality.col.not_rated"><ResistanceChip value={null} /></SortableTh>
          <SortableTh column="minimal" {...sort} className={styles.num} helpKey="quality.col.minimal"><ResistanceChip value={1} /></SortableTh>
          <SortableTh column="intermediate" {...sort} className={styles.num} helpKey="quality.col.intermediate"><ResistanceChip value={2} /></SortableTh>
        </tr>
      </thead>
      <tbody>
        {rows.map((o) => (
          <tr key={o.owner_name || 'none'}>
            <td>{o.owner_name || <span className={styles.sub}>No owner named: the SoA names one per objective</span>}</td>
            <td className={styles.num}>{o.not_rated}</td>
            <td className={styles.num}>{o.minimal}</td>
            <td className={styles.num}>{o.intermediate}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Objectives — one row per objective, sortable, cut to `limit` rows.
function Objectives({ rows: given, limit }) {
  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(given, { accessors: {
    name: (o) => label(o), rated: ratingRank,
    systems: inPlaceOf, leaning: (o) => o.high_risks_leaning,
  } });
  const sort = { sortKey, sortDir, onSort: toggleSort };
  const rows = sorted.slice(0, limit);
  return (
    <>
      <table className={styles.table}>
        <thead>
          <tr>
            <SortableTh column="name" {...sort} helpKey="quality.col.objective">Control objective</SortableTh>
            <SortableTh column="rated" {...sort} helpKey="quality.col.rating">Resists attacks up to</SortableTh>
            <SortableTh column="systems" {...sort} className={styles.num} helpKey="quality.col.systems">In place on</SortableTh>
            <SortableTh column="leaning" {...sort} className={styles.num} helpKey="quality.col.leaning">High risks leaning on it</SortableTh>
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => (
            <tr key={o.control_id}>
              <td><Link to={`/controls/${o.control_id}`}>{label(o)}</Link>{o.owner_name && <span className={styles.sub}>Owner: {o.owner_name}</span>}</td>
              <td><ResistanceChip value={o.effectiveness} supporting={!!o.effectiveness_supporting} />{(o.rated_at || o.rated_by_name) && <span className={styles.sub}>{o.rated_at ? day(o.rated_at) : ''}{o.rated_by_name ? `${o.rated_at ? ' ' : ''}by ${o.rated_by_name}` : ''}</span>}</td>
              <td className={styles.num}>
                {o.delivery === 'organisation' || o.delivery === 'group'
                  ? <span className={styles.sub}>{o.delivery === 'group' ? 'A group of systems' : 'Organisation-wide'}</span>
                  : `${o.systems_in_place} system${o.systems_in_place === 1 ? '' : 's'}`}
              </td>
              <td className={styles.num}>{o.high_risks_leaning || <span className={styles.sub}>none</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {given.length > rows.length && <p className={styles.note}>The first {rows.length} of {given.length}.</p>}
    </>
  );
}

// QualityQuestion — chooses the table for `by`; the empty-state words differ
// because "no owners listed" means nothing is unrated, Minimal or Intermediate.
// hasRating — does objective o have rating k? k is '1'..'5' (resists attacks
// up to that level), 'not_rated' or 'supporting'.
export function hasRating(o, k) {
  if (k === 'supporting') return !!o.effectiveness_supporting;
  if (o.effectiveness_supporting) return false;
  if (k === 'not_rated') return o.effectiveness == null;
  return o.effectiveness != null && String(o.effectiveness) === k;
}

export function QualityQuestion({ data, by, rating = '', limit = 50 }) {
  if (by === 'owner') {
    if (!data.owners.length) return <p className={styles.note}>Every applicable objective is rated, and none resists only minimal or intermediate attackers.</p>;
    return <div className={styles.side}><Owners rows={data.owners} /></div>;
  }
  const all = rating ? data.objectives.filter((o) => hasRating(o, rating)) : data.objectives;
  if (!all.length) return <p className={styles.note}>None.</p>;
  return <div className={styles.side}><Objectives rows={all} limit={limit} /></div>;
}
