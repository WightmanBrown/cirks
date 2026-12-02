'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/HelpContentPage.jsx — every help text in one list, for an admin to write.
//
// Authoring overview for contextual help (the ⓘ HelpDots). Lists every help key
// the server knows (registered as admins browse in edit mode, or already
// written) merged with the code-level glossary terms and the draft text shipped
// in help/defaults, shows which have text / translations, and lets an admin
// write or clear any of them in one place — the manageable counterpart to
// editing dots in situ.
//
// URL: /admin/help. App.jsx gates it on admin.manage (admin only); anyone else
// is sent to their role's home page. The API's help routes check again and are
// the real authority.
//
// API calls: getHelpCoverage (GET /help/coverage — the known keys with their
// placement and the languages written), getHelp('en') (GET /help?locale=en —
// the saved English text), saveHelp (PUT /help/:key — an empty body clears
// that language's text, bringing the shipped draft back).
//
// Address parameter: ?sort= (the column sort, useUrlSortState).
//
// Built from: FragmentRow (a key's row, plus its editor when open), RowEditor
// (title, text and popover side for one key), Stat (a count in the stats row),
// SortableTh + useTableSort.
import { useState, useEffect, useCallback, useMemo } from 'react';
import { getHelpCoverage, getHelp, saveHelp } from '../api';
import { GLOSSARY } from '../utils/glossary';
import { HELP_DEFAULTS } from '../help/defaults';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { Spinner } from '../components/Spinner';
import { HelpDot } from '../components/HelpDot';
import styles from './HelpContentPage.module.css';
import { SortableTh } from '../components/SortableTh';
import { useTableSort } from '../hooks/useTableSort';
import { useUrlSortState } from '../hooks/useUrlState';

// The language this page edits; others are only counted.
const DEFAULT_LOCALE = 'en';
// Which side of the ⓘ the popover opens on.
const PLACEMENTS = ['top', 'bottom', 'left', 'right', 'auto'];

// Glossary terms and the shipped drafts always appear (they have a code default
// even with no DB row), so this list covers every dot in the app.
const GLOSSARY_ROWS = [
  ...Object.entries(GLOSSARY).map(([term, g]) => ({
    help_key: `glossary.${term}`,
    fallback: { title: g.term, body: g.definition },
  })),
  ...Object.entries(HELP_DEFAULTS).map(([key, d]) => ({ help_key: key, fallback: d })),
];

// Where a key's English text comes from: saved by an admin, the shipped draft
// or glossary entry, or nothing at all.
const SOURCE_WORD = { custom: 'Custom', default: 'Code default', unwritten: 'Unwritten' };

// Column key → value, for sorting the keys by a header (useTableSort). English
// sorts written against not written; Source by the word its chip shows.
export const HELP_CONTENT_ACCESSORS = {
  key:     (r) => r.help_key,
  english: (r) => (r.writtenEn ? 'Written' : 'Not written'),
  other:   (r) => (r.otherLocales.length ? r.otherLocales.join(', ') : null),
  source:  (r) => SOURCE_WORD[r.source],
};

// The list's own order until a header is clicked: alphabetical by key.
const byKey = (a, b) => a.help_key.localeCompare(b.help_key);

// The page. Loads the server's keys and the saved English text together, merges
// in the shipped drafts, and lists them with counts. One key's editor is open
// at a time (editingKey).
export function HelpContentPage() {
  const [coverage, setCoverage] = useState([]);   // [{help_key, placement, page_hint, locales[]}]
  const [dbEn, setDbEn]         = useState({});    // key -> { title, body } (written DB 'en' text)
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState('');
  const [editingKey, setEditingKey] = useState(null);

  // Fetch both lists at once; called on mount and after every save. A failure
  // shows a fixed message (the API's own message is not shown).
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cov, cat] = await Promise.all([getHelpCoverage(), getHelp(DEFAULT_LOCALE)]);
      setCoverage(cov.keys || []);
      setDbEn(cat.entries || {});
      setError('');
    } catch {
      setError('Could not load help content.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Merge server-known keys with the always-present glossary terms and drafts,
  // then work out each row's English status and source.
  // NOTE: the Map below is also called byKey and hides the comparator of that
  // name above, so the .sort(byKey) at the end receives the Map, not a function.
  const rows = useMemo(() => {
    const byKey = new Map();
    for (const k of coverage) {
      byKey.set(k.help_key, {
        help_key: k.help_key,
        placement: k.placement || 'top',
        locales: k.locales || [],
        fallback: null,
      });
    }
    for (const g of GLOSSARY_ROWS) {
      const existing = byKey.get(g.help_key);
      if (existing) existing.fallback = g.fallback;
      else byKey.set(g.help_key, { help_key: g.help_key, placement: 'top', locales: [], fallback: g.fallback });
    }
    return [...byKey.values()]
      .map(r => {
        const writtenEn = r.locales.includes(DEFAULT_LOCALE);
        const otherLocales = r.locales.filter(l => l !== DEFAULT_LOCALE);
        const source = writtenEn ? 'custom' : (r.fallback ? 'default' : 'unwritten');
        return { ...r, writtenEn, otherLocales, source };
      })
      .sort(byKey);
  }, [coverage]);

  const sortState = useUrlSortState();
  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(rows, { accessors: HELP_CONTENT_ACCESSORS, state: sortState, defaultCompare: byKey });
  const sortProps = { sortKey, sortDir, onSort: toggleSort, className: styles.th };

  // The counts in the stats row; "Using default" and "Unwritten" have no saved
  // English text, the first with a shipped draft and the second without.
  const stats = useMemo(() => ({
    total: rows.length,
    written: rows.filter(r => r.writtenEn).length,
    usingDefault: rows.filter(r => r.source === 'default').length,
    unwritten: rows.filter(r => r.source === 'unwritten').length,
    translated: rows.filter(r => r.otherLocales.length).length,
  }), [rows]);

  // Save, reload, close the editor. A failure is not caught here: it reaches
  // RowEditor, which keeps the editor open and shows "Save failed.".
  async function handleSave(key, payload) {
    await saveHelp(key, payload);
    await load();
    setEditingKey(null);
  }

  // Each source's chip: its word and its CSS class.
  const SOURCE_LABEL = {
    custom:    { text: SOURCE_WORD.custom,    cls: styles.srcCustom },
    default:   { text: SOURCE_WORD.default,   cls: styles.srcDefault },
    unwritten: { text: SOURCE_WORD.unwritten, cls: styles.srcUnwritten },
  };

  return (
    <Shell>
      <div className={styles.page}>
        <div className={styles.pageHeader}>
          <BackButton />
          <h1 className={styles.heading}>Help Content <HelpDot k="help_content.title" placement="bottom" /></h1>
        </div>
        <p className={styles.intro}>
          Every contextual-help anchor the system knows about. Keys appear here once they
          have been written, or once you visit their page with <strong>Edit help</strong> on
          (which registers them). Glossary terms always appear — they have a built-in default
          until you customise them.
        </p>

        {error && <p className={styles.errorMsg}>{error}</p>}

        {loading ? (
          <div className={styles.loading}><Spinner /><span>Loading…</span></div>
        ) : (
          <>
            <div className={styles.statsRow}>
              <Stat label="Keys" value={stats.total} />
              <Stat label="Written" value={stats.written} color="var(--green)" />
              <Stat label="Using default" value={stats.usingDefault} color="var(--text-secondary)" />
              <Stat label="Unwritten" value={stats.unwritten} color={stats.unwritten ? 'var(--amber)' : 'var(--text-muted)'} />
              <Stat label="Translated" value={stats.translated} color="var(--text-muted)" />
            </div>

            <table className={styles.table}>
              <thead>
                <tr>
                  <SortableTh column="key" {...sortProps} helpKey="help_content.col.key">Key</SortableTh>
                  <SortableTh column="english" {...sortProps} helpKey="help_content.col.english">English</SortableTh>
                  <SortableTh column="other" {...sortProps} helpKey="help_content.col.other_languages">Other languages</SortableTh>
                  <SortableTh column="source" {...sortProps} helpKey="help_content.col.source">Source</SortableTh>
                  <th className={styles.th}></th>
                </tr>
              </thead>
              <tbody>
                {sorted.map(r => {
                  const src = SOURCE_LABEL[r.source];
                  const isEditing = editingKey === r.help_key;
                  return (
                    <FragmentRow
                      key={r.help_key}
                      row={r}
                      src={src}
                      isEditing={isEditing}
                      dbEn={dbEn[r.help_key]}
                      onEdit={() => setEditingKey(isEditing ? null : r.help_key)}
                      onSave={handleSave}
                      onCancel={() => setEditingKey(null)}
                    />
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </div>
    </Shell>
  );
}

// One key's table row and, when it is the one being edited, a second row
// holding its editor.
// Props: row (the merged row), src (its source chip), isEditing, dbEn (the
// key's saved English text, if any), onEdit (open/close), onSave, onCancel.
function FragmentRow({ row, src, isEditing, dbEn, onEdit, onSave, onCancel }) {
  return (
    <>
      <tr className={isEditing ? styles.rowActive : undefined}>
        <td className={styles.tdKey}>{row.help_key}</td>
        <td className={styles.td}>{row.writtenEn ? <span className={styles.yes}>✓</span> : <span className={styles.no}>—</span>}</td>
        <td className={styles.td}>{row.otherLocales.length ? row.otherLocales.join(', ') : <span className={styles.no}>—</span>}</td>
        <td className={styles.td}><span className={`${styles.srcChip} ${src.cls}`}>{src.text}</span></td>
        <td className={styles.tdAction}>
          <button type="button" className={styles.editBtn} onClick={onEdit}>{isEditing ? 'Close' : 'Edit'}</button>
        </td>
      </tr>
      {isEditing && (
        <tr>
          <td colSpan={5} className={styles.editorCell}>
            <RowEditor
              keyName={row.help_key}
              placement={row.placement}
              dbEn={dbEn}
              fallback={row.fallback}
              hasDb={row.writtenEn}
              onSave={onSave}
              onCancel={onCancel}
            />
          </td>
        </tr>
      )}
    </>
  );
}

// The editor for one key. Starts from the saved English text, else the shipped
// draft, else empty.
// Props: keyName, placement (the saved popover side), dbEn (saved text),
// fallback (the shipped draft), hasDb (English text is saved — only then is
// Clear offered), onSave(key, payload), onCancel.
// State: the three fields being typed (title, body, side), saving, err.
function RowEditor({ keyName, placement, dbEn, fallback, hasDb, onSave, onCancel }) {
  const [title, setTitle] = useState(dbEn?.title ?? fallback?.title ?? '');
  const [body, setBody]   = useState(dbEn?.body ?? fallback?.body ?? '');
  const [side, setSide]   = useState(placement || 'top');
  const [saving, setSaving] = useState(false);
  const [err, setErr]     = useState('');

  // Save, or with clear = true send an empty body, which deletes the saved
  // English text so the shipped draft shows again. An empty title is sent as
  // null. On success the parent closes this editor, so saving is only reset
  // on failure.
  const submit = async (clear = false) => {
    setSaving(true); setErr('');
    try {
      await onSave(keyName, { title: title || null, body: clear ? '' : body, placement: side });
    } catch {
      setErr('Save failed.');
      setSaving(false);
    }
  };

  return (
    <div className={styles.editor}>
      {!hasDb && fallback && (
        <p className={styles.defaultNote}>Pre-filled from the built-in default. Save to customise; it then overrides the default until cleared.</p>
      )}
      <input
        className={styles.input}
        placeholder="Title (optional)"
        value={title}
        onChange={e => setTitle(e.target.value)}
      />
      <textarea
        className={styles.textarea}
        placeholder="Help text shown to users…"
        rows={3}
        value={body}
        onChange={e => setBody(e.target.value)}
      />
      <div className={styles.editorRow}>
        <label className={styles.sideLabel}>
          Side
          <select className={styles.select} value={side} onChange={e => setSide(e.target.value)}>
            {PLACEMENTS.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <div className={styles.editorBtns}>
          {hasDb && <button type="button" className={styles.clearBtn} disabled={saving} onClick={() => submit(true)}>Clear</button>}
          <button type="button" className={styles.cancelBtn} disabled={saving} onClick={onCancel}>Cancel</button>
          <button type="button" className={styles.saveBtn} disabled={saving || !body.trim()} onClick={() => submit(false)}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
      {err && <p className={styles.errorMsg}>{err}</p>}
    </div>
  );
}

// One count in the stats row. color is a CSS colour (a var(--…) token).
function Stat({ label, value, color }) {
  return (
    <div className={styles.stat}>
      <span className={styles.statValue} style={color ? { color } : undefined}>{value}</span>
      <span className={styles.statLabel}>{label}</span>
    </div>
  );
}
