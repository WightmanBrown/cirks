// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/PackView.jsx — a person's own meeting pack for one SWG meeting:
// what they are presenting ("Your prep"), what their role should read first
// ("Read in advance") and the whole agenda (folded). Used by
// pages/PackPage.jsx and the Pack tab of pages/MeetingDetailPage.jsx.
//
// Props: meetingId (the only one).
// API: getMeetingPack (GET /meetings/:id/pack, which splits the agenda for the
// signed-in person), and per agenda item listAttachments, uploadAttachment,
// downloadAttachment, deleteAttachment (/meetings/:id/attachments...).
// Attachments follow the meeting allow-list in CLAUDE.md: no proprietary
// Office formats (the `accept` list below only filters the file picker; the
// server checks the file's real type).
import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getMeetingPack, listAttachments, uploadAttachment, downloadAttachment, deleteAttachment } from '../api/index';
import styles from './PackView.module.css';
import { HelpDot } from './HelpDot';
import FoldChevron from './FoldChevron';

// Heading shown for each agenda item's `category` (meeting_agenda_items).
// An unknown category is shown as its raw key. 'verification' is kept for
// items on meetings held before that section was retired (v97).
const CATEGORY_LABELS = {
  opening:          'Opening',
  previous_minutes: 'Previous Minutes & Actions Arising',
  change_briefing:  'Change Briefings',
  cycle_overview:   'Cycle Overview',
  isms_objectives:  'ISMS Objectives & Interested Parties',
  threat_identification: 'Identified Exposures Awaiting Assessment',
  new_risks:        'New Risks and Incidents Requiring Action',
  action_progress:  'Action Progress',
  sap_health:       'SAP Health',
  assurance:        'Assurance Reports',
  risk_validation:  'Risk Validation',
  action_adoption:  'Action Adoption',
  exceptions:       'Exceptions',
  verification:     'Verification of Completed Actions',
  aob:              'Any Other Business',
  close:            'Close',
};

// A file size for people: 512 B, 3.4 KB, 1.2 MB.
function formatBytes(n) {
  if (n < 1024)        return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// Where an agenda item's title links to. Only risk items have a page to go
// to today; everything else is plain text.
function entityLink(item) {
  if (!item.entity_type || !item.entity_id) return null;
  if (item.entity_type === 'risk') return `/risks/${item.entity_id}`;
  return null;
}

// The one-line context under an item's title, from whichever detail block
// the pack attached to it (a risk, an action or an exception), or null.
function entitySummary(item) {
  if (item.risk_data) {
    const d = item.risk_data;
    return `${d.threat_name} on ${d.system_name}${d.department ? ` (${d.department})` : ''}`;
  }
  if (item.action_data)    return `Action · ${item.action_data.status}`;
  if (item.exception_data) {
    const d = item.exception_data;
    const exp = d.expires_at
      ? ` · expires ${new Date(d.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
      : '';
    return `${d.threat_name} on ${d.system_name}${exp}`;
  }
  return null;
}

// ── AttachmentsPanel ──────────────────────────────────────────────────────────

/**
 * The folding list of files attached to one agenda item.
 * Props: meetingId; item (the agenda item); canUpload (this person presents
 * the item and minutes are not issued); isMeetingClosed (no new files after
 * the meeting is closed).
 * State: the item's attachments (fetched when the panel mounts, even folded,
 * so the count shows on the toggle), whether it is unfolded, and the upload's
 * progress and error message.
 */
function AttachmentsPanel({ meetingId, item, canUpload, isMeetingClosed }) {
  const [attachments, setAttachments] = useState([]);
  const [expanded,    setExpanded]    = useState(false);
  const [uploading,   setUploading]   = useState(false);
  const [uploadError, setUploadError] = useState(null);

  // Kept stable with useCallback so the effect below runs once per item.
  // A failed load is ignored: the panel simply shows no files.
  const loadAttachments = useCallback(async () => {
    try {
      const d = await listAttachments(meetingId, item.id);
      setAttachments(d.attachments);
    } catch (_) {}
  }, [meetingId, item.id]);

  useEffect(() => { loadAttachments(); }, [loadAttachments]);

  async function handleUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('agenda_item_id', item.id);
      fd.append('label', file.name);
      await uploadAttachment(meetingId, fd);
      await loadAttachments();
    } catch (err) {
      setUploadError(err.response?.data?.error ?? err.message);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  // Files are fetched through the authenticated API client (the token is in
  // localStorage, so a plain link would not carry it), then saved by clicking
  // a temporary link to the downloaded blob.
  async function handleDownload(att) {
    try {
      const blob = await downloadAttachment(meetingId, att.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = att.label;
      a.click();
      URL.revokeObjectURL(url);
    } catch (_) {}
  }

  async function handleDelete(attId) {
    if (!window.confirm('Remove this attachment?')) return;
    try {
      await deleteAttachment(meetingId, attId);
      setAttachments(prev => prev.filter(a => a.id !== attId));
    } catch (err) {
      alert(err.response?.data?.error ?? err.message);
    }
  }

  // Nothing to show and nothing this person may add: no panel at all.
  if (attachments.length === 0 && !canUpload) return null;

  return (
    <div className={styles.attachPanel}>
      <button
        className={styles.attachToggle}
        onClick={() => setExpanded(e => !e)}
      >
        <FoldChevron open={expanded} /> Attachments
        {attachments.length > 0 && <span className={styles.attachCount}>{attachments.length}</span>}
      </button>

      {expanded && (
        <div className={styles.attachList}>
          {attachments.length === 0 && (
            <p className={styles.attachEmpty}>No files attached yet.</p>
          )}
          {attachments.map(att => (
            <div key={att.id} className={styles.attachRow}>
              <span className={styles.attachLabel}>{att.label}</span>
              <span className={styles.attachMeta}>{formatBytes(att.size_bytes)}</span>
              <button className={styles.btnDownload} onClick={() => handleDownload(att)}>Download</button>
              {canUpload && (
                <button className={styles.btnDeleteAtt} onClick={() => handleDelete(att.id)}>✕</button>
              )}
            </div>
          ))}
          {canUpload && !isMeetingClosed && (
            <label className={styles.uploadLabel}>
              <input
                type="file"
                className={styles.fileInput}
                onChange={handleUpload}
                disabled={uploading}
                accept=".pdf,.jpg,.jpeg,.png,.gif,.webp,.rtf,.csv,.tsv,.json,.xml,.md,.markdown"
              />
              {uploading ? 'Uploading…' : '+ Attach file'}
            </label>
          )}
          {uploadError && <p className={styles.uploadError}>{uploadError}</p>}
        </div>
      )}
    </div>
  );
}

// ── PackItem ──────────────────────────────────────────────────────────────────

// One agenda item in the pack: category, "Presenting" when it is this
// person's, suggested minutes, title (a link where entityLink has one),
// summary, notes and its attachments.
function PackItem({ item, meetingId, canUpload, isMeetingClosed }) {
  const navigate = useNavigate();
  const link     = entityLink(item);
  const summary  = entitySummary(item);

  return (
    <div className={`${styles.packItem} ${item.is_presenter ? styles.packItemPresenter : ''}`}>
      <div className={styles.packItemHeader}>
        <span className={styles.packItemCat}>{CATEGORY_LABELS[item.category] ?? item.category}</span>
        {item.is_presenter && <span className={styles.presenterBadge}>Presenting</span>}
        {item.suggested_timebox_min && (
          <span className={styles.timeboxChip}>{item.suggested_timebox_min}m</span>
        )}
      </div>

      <div className={styles.packItemTitle}>
        {link ? (
          <button className={styles.btnLink} onClick={() => navigate(link)}>{item.title}</button>
        ) : (
          <span>{item.title}</span>
        )}
      </div>

      {summary && <div className={styles.packItemSummary}>{summary}</div>}
      {item.notes && <div className={styles.packItemNotes}>{item.notes}</div>}

      <AttachmentsPanel
        meetingId={meetingId}
        item={item}
        canUpload={canUpload}
        isMeetingClosed={isMeetingClosed}
      />
    </div>
  );
}

// ── PackSection ───────────────────────────────────────────────────────────────

/**
 * One section of the pack, hidden when it has no items.
 * Props: title, description, items, meetingId, canUploadFor(item) -> bool,
 * isMeetingClosed, collapsible (starts folded and the header toggles it),
 * helpKey/helpPlacement for the header's help dot.
 */
function PackSection({ title, description, items, meetingId, canUploadFor, isMeetingClosed, collapsible, helpKey, helpPlacement = 'bottom' }) {
  const [open, setOpen] = useState(!collapsible);
  if (items.length === 0) return null;

  return (
    <section className={styles.packSection}>
      <div className={styles.sectionHeader} onClick={collapsible ? () => setOpen(o => !o) : undefined}
        style={collapsible ? { cursor: 'pointer' } : {}}>
        <div className={styles.sectionTitleRow}>
          {collapsible && <FoldChevron open={open} />}
          <h2 className={styles.sectionTitle}>{title}{helpKey && <> <HelpDot k={helpKey} placement={helpPlacement} /></>}</h2>
          <span className={styles.sectionCount}>{items.length} item{items.length !== 1 ? 's' : ''}</span>
        </div>
        {description && <p className={styles.sectionDesc}>{description}</p>}
      </div>

      {open && (
        <div className={styles.sectionItems}>
          {items.map(item => (
            <PackItem
              key={item.id}
              item={item}
              meetingId={meetingId}
              canUpload={canUploadFor(item)}
              isMeetingClosed={isMeetingClosed}
            />
          ))}
        </div>
      )}
    </section>
  );
}

// ── PackView (main export) ────────────────────────────────────────────────────

// The pack page itself. Loads the pack once per meeting; loading and error
// replace the whole view.
export function PackView({ meetingId }) {
  const [pack,    setPack]    = useState(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState(null);

  useEffect(() => {
    getMeetingPack(meetingId)
      .then(d  => { setPack(d); setLoading(false); })
      .catch(e => { setError(e.message); setLoading(false); });
  }, [meetingId]);

  if (loading) return <div className={styles.loading}>Loading your pack…</div>;
  if (error)   return <div className={styles.error}>{error}</div>;
  if (!pack)   return null;

  const { your_prep, read_in_advance, full_agenda } = pack;
  // closed_at is set when the secretary closes the meeting.
  const isMeetingClosed = !!pack.meeting.closed_at;

  // A user can upload attachments to items they're presenting
  function canUploadFor(item) {
    return item.is_presenter && !pack.meeting.minutes_issued_at;
  }

  const allEmpty = your_prep.length === 0 && read_in_advance.length === 0 && full_agenda.length === 0;

  return (
    <div className={styles.packView}>
      {allEmpty && (
        <p className={styles.emptyMsg}>
          No agenda items have been generated for this meeting yet.
        </p>
      )}

      <PackSection
        title="Your prep"
        helpKey="pack.your_prep"
        description="Items you are presenting — please prepare materials in advance."
        items={your_prep}
        meetingId={meetingId}
        canUploadFor={canUploadFor}
        isMeetingClosed={isMeetingClosed}
        collapsible={false}
      />

      <PackSection
        title="Read in advance"
        helpKey="pack.read_in_advance"
        description="Items relevant to your role — review before the meeting."
        items={read_in_advance}
        meetingId={meetingId}
        canUploadFor={canUploadFor}
        isMeetingClosed={isMeetingClosed}
        collapsible={false}
      />

      <PackSection
        title="Full agenda"
        helpKey="pack.full_agenda"
        description={null}
        items={full_agenda}
        meetingId={meetingId}
        canUploadFor={canUploadFor}
        isMeetingClosed={isMeetingClosed}
        collapsible={true}
      />
    </div>
  );
}
