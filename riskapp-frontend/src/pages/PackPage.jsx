// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
/**
 * pages/PackPage.jsx
 *
 * Standalone meeting pack page for roles that are invited attendees but don't
 * have access to the full MeetingDetailPage (information_asset_owner, IAM,
 * security_consultant).
 *
 * Also usable by full-access roles as a clean read-only pack view without the
 * management chrome of MeetingDetailPage.
 *
 * Route: /meetings/:id/pack   (:id is the meeting's id)
 * Access: App.jsx guards the route with meetings.read_pack; the API's
 *   GET /meetings/:id/pack checks the same capability and sorts the agenda
 *   for the caller: items they present, items to read for their role, and
 *   the rest of the agenda. Opening it records that they viewed the pack.
 * Read-only apart from attachments, which PackView handles.
 * Built from: Shell (page frame), BackButton (falls back to /meetings when
 *   there is no history), PackView (components/PackView.jsx), which does the
 *   fetching (getMeetingPack, attachment calls) and all the drawing.
 */
import { useParams }      from 'react-router-dom';
import { Shell }          from '../components/Shell';
import { BackButton }     from '../components/BackButton';
import { PackView }       from '../components/PackView';
import { useAuth }        from '../context/AuthContext';
import styles             from './PackPage.module.css';
import { HelpDot } from '../components/HelpDot';

// The page itself: reads the meeting id from the address and passes it, with
// the active role, to PackView. It keeps no state of its own.
export function PackPage() {
  const { id }        = useParams();
  const { user }      = useAuth();

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton fallback="/meetings" />
        <div className={styles.header}>
          <h1 className={styles.title}>Meeting Pack <HelpDot k="pack.title" placement="bottom" /></h1>
          <p className={styles.subtitle}>
            Your personalised view for this Security Working Group meeting.
          </p>
        </div>
        <PackView meetingId={id} userRole={user?.role} />
      </div>
    </Shell>
  );
}
