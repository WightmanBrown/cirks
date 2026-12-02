'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// Files attached to a Security Working Group meeting (papers, reports, images),
// optionally against one agenda item. Mounted by meetings/index.js:
//   uploadMiddleware + uploadAttachment  POST   /meetings/:id/attachments            meetings.read
//   listAttachments                      GET    /meetings/:id/attachments            meetings.read_pack
//   downloadAttachment                   GET    /meetings/:id/attachments/:aid/download  meetings.read_pack
//   deleteAttachment                     DELETE /meetings/:id/attachments/:aid       meetings.read
// Default roles: meetings.read — admin, ciso, meeting_secretary, risk_analyst,
// siro; meetings.read_pack adds information_asset_manager,
// information_asset_owner, security_consultant. Each handler then applies its
// own role-name checks (attendee, secretary, uploader) on top — those are
// fixed lists in this file, not RBAC capabilities.
//
// Table: meeting_attachments (insert, read, delete); reads
// working_group_meetings and meeting_attendees. Nothing here writes audit_log.
// Files live on disk under riskapp/uploads/meetings/<meeting id>/<random
// uuid><ext>; the database row holds the path, the cleaned-up label shown to
// people, the MIME type, size and SHA-256.
//
// Security model (hardening H-09 and the SWG design):
//   - the meeting id in the path is uuid-checked by the router AND re-checked
//     here before a directory is made (no path traversal);
//   - stored file names are random, never the uploader's;
//   - a fixed allow-list of open formats (no Office formats), the extension
//     must fit the declared type, and the first bytes must look like that
//     type (magic bytes) — the browser's Content-Type alone is never trusted;
//   - SHA-256 recorded for chain of custody;
//   - no virus scan: scan_status is always written as 'skipped'.
//
// In the database: z_freeze_issued_meeting (migration 0191) refuses, for the
// app's role, any insert or delete of an attachment once the meeting's minutes
// are issued. The 409 checks below normally get there first.

const path   = require('path');
const fs     = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { query } = require('../../db/pool');

// ── MIME allow-list ───────────────────────────────────────────────────────────
// PDF/A shares the same MIME type as PDF; distinction is internal XMP metadata.
// So any PDF is accepted; nothing checks that it is actually PDF/A.

const ALLOWED_MIMES = new Set([
  'application/pdf',          // PDF / PDF-A
  'text/rtf',                 // Rich Text Format
  'application/rtf',          // RTF (alternate MIME some browsers send)
  'text/csv',                 // CSV
  'text/tab-separated-values',// TSV
  'application/json',         // JSON
  'text/json',                // JSON (alternate)
  'application/xml',          // XML
  'text/xml',                 // XML (alternate)
  'text/markdown',            // Markdown
  'text/x-markdown',          // Markdown (alternate)
  'text/plain',               // plain .md / .csv / .tsv when browser sends generic type
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);

// The file extensions allowed for each declared MIME type. text/plain is what
// many browsers send for .md / .csv / .tsv, so it allows those (and .txt).
const MIME_TO_EXTS = {
  'application/pdf':           ['.pdf'],
  'text/rtf':                  ['.rtf'],
  'application/rtf':           ['.rtf'],
  'text/csv':                  ['.csv'],
  'text/tab-separated-values': ['.tsv'],
  'application/json':          ['.json'],
  'text/json':                 ['.json'],
  'application/xml':           ['.xml'],
  'text/xml':                  ['.xml'],
  'text/markdown':             ['.md', '.markdown'],
  'text/x-markdown':           ['.md', '.markdown'],
  'text/plain':                ['.md', '.markdown', '.csv', '.tsv', '.txt'],
  'image/jpeg':                ['.jpg', '.jpeg'],
  'image/png':                 ['.png'],
  'image/gif':                 ['.gif'],
  'image/webp':                ['.webp'],
};

// ── Content verification ──────────────────────────────────────────────────────
// Binary formats: check magic bytes.
// Text formats: confirm no null bytes in the first 512 bytes (binary smuggling guard).
// JSON/XML/RTF: additionally verify the expected ASCII header.
//
// buf: the first 512 bytes of the file (zero-padded when the file is shorter —
// see uploadAttachment); mime: the declared type. Returns true when the bytes
// fit the type, false otherwise (and for any type not listed).
function verifyContent(buf, mime) {
  switch (mime) {
    case 'application/pdf':
      // %PDF
      return buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46;

    case 'image/jpeg':
      // FF D8 FF — JPEG start-of-image marker
      return buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;

    case 'image/png':
      // 89 'P' 'N' 'G'
      return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47;

    case 'image/gif':
      // 'GIF8' (GIF87a / GIF89a)
      return buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38;

    case 'image/webp':
      // 'RIFF' at bytes 0-3 and 'WEBP' at bytes 8-11 (4-7 are the file size)
      return (
        buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
        buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
      );

    case 'text/rtf':
    case 'application/rtf':
      // {\rtf
      return buf[0] === 0x7B && buf[1] === 0x5C && buf[2] === 0x72 && buf[3] === 0x74 && buf[4] === 0x66;

    case 'application/json':
    case 'text/json': {
      // First non-whitespace byte should be { or [
      const trimmed = buf.slice(0, 512).toString('utf8').trimStart();
      return trimmed[0] === '{' || trimmed[0] === '[';
    }

    case 'application/xml':
    case 'text/xml': {
      // Should start with < (possibly after BOM/whitespace).
      // trimStart() removes the UTF-8 byte-order mark too (it counts as
      // whitespace in JavaScript).
      const head = buf.slice(0, 64).toString('utf8').trimStart();
      return head[0] === '<';
    }

    case 'text/csv':
    case 'text/tab-separated-values':
    case 'text/markdown':
    case 'text/x-markdown':
    case 'text/plain':
      // No null bytes in first 512 bytes
      return !buf.slice(0, 512).includes(0x00);

    default:
      return false;
  }
}

// ── Multer disk storage ───────────────────────────────────────────────────────
// multer saves the upload to disk BEFORE uploadAttachment runs, so every
// refusal in uploadAttachment must delete the saved file (its cleanup()).

// riskapp/uploads/meetings — resolved from this file's location, so it does not
// depend on the directory the server was started from.
const UPLOADS_BASE = path.resolve(__dirname, '../../../uploads/meetings');

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    // req.params.id is already UUID-validated by the router (hardening H-09).
    // Re-check containment here anyway: this callback creates a directory and
    // opens a file before any handler code runs, so it must not depend on a
    // guard someone could later reorder or drop when wiring a new route.
    // Two tests: resolving must not have changed the path (no '..' or absolute
    // part in the id), and the result must sit directly inside UPLOADS_BASE.
    const dir = path.resolve(UPLOADS_BASE, req.params.id);
    if (dir !== path.join(UPLOADS_BASE, req.params.id) ||
        path.dirname(dir) !== UPLOADS_BASE) {
      return cb(Object.assign(new Error('Invalid meeting id.'), { status: 400 }));
    }
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  // Stored as <random uuid><ext>: the uploader's file name never reaches the
  // disk. The extension is kept (lower-cased, at most 10 characters) only so
  // the file is recognisable on the server; it is checked later.
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().slice(0, 10);
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

// 25 MB per file; multer stops the upload with LIMIT_FILE_SIZE beyond that
// (turned into a 400 by the route in index.js).
const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
});

// ── POST /meetings/:id/attachments ────────────────────────────────────────────
// Check and record a file multer has already saved.
// Request: multipart form with `file`, and optional fields `label` (the name
// shown; defaults to the original file name) and `agenda_item_id`.
// Who may upload:
//   before close — meeting_secretary, ciso, siro, admin, or anyone on the
//                  attendee list (as a system user);
//   after close  — the meeting secretary only;
//   after minutes are issued — nobody.
// Returns 201 { attachment: {id, label, mime_type, size_bytes, sha256,
// scan_status, uploaded_at, attached_to_agenda_item_id} }.
// Errors (the saved file is deleted on every one): 400 no file, type not
// allowed, extension does not fit the type, content does not fit the type;
// 403 not an attendee; 404 no such meeting; 409 minutes issued, or closed and
// not the secretary. Not audited.
async function uploadAttachment(req, res, next) {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file provided.' });

    const { id: meetingId }    = req.params;
    const { id: userId, role } = req.user;
    const file                 = req.file;

    // Delete the file multer saved; used on every refusal. Errors ignored: the
    // file may already be gone.
    function cleanup() { try { fs.unlinkSync(file.path); } catch (_) {} }

    const meetingRes = await query(
      `SELECT id, closed_at, minutes_issued_at FROM working_group_meetings WHERE id = $1`, [meetingId]
    );
    if (!meetingRes.rows.length) { cleanup(); return res.status(404).json({ error: 'Meeting not found.' }); }

    const { closed_at, minutes_issued_at } = meetingRes.rows[0];
    if (minutes_issued_at) {
      cleanup();
      return res.status(409).json({ error: 'Cannot add attachments after minutes have been issued.' });
    }

    const isSecretary = role === 'meeting_secretary';

    // After close only secretary may attach
    if (closed_at && !isSecretary) {
      cleanup();
      return res.status(409).json({ error: 'Only the meeting secretary may attach files once the meeting is closed.' });
    }

    // Before close: attendee or privileged role
    if (!closed_at) {
      const isPrivileged = ['meeting_secretary', 'ciso', 'siro', 'admin'].includes(role);
      if (!isPrivileged) {
        const attendeeRes = await query(
          `SELECT id FROM meeting_attendees WHERE meeting_id = $1 AND user_id = $2`,
          [meetingId, userId]
        );
        if (!attendeeRes.rows.length) {
          cleanup();
          return res.status(403).json({ error: 'Only meeting attendees may upload attachments.' });
        }
      }
    }

    // MIME allow-list. file.mimetype is what the browser declared; the content
    // check further down is what makes it trustworthy.
    if (!ALLOWED_MIMES.has(file.mimetype)) {
      cleanup();
      return res.status(400).json({ error: 'File type not permitted. Allowed: PDF/A, RTF, CSV, TSV, JSON, XML, Markdown, images.' });
    }

    // Extension must match MIME
    const ext = path.extname(file.originalname).toLowerCase();
    if (!(MIME_TO_EXTS[file.mimetype] ?? []).includes(ext)) {
      cleanup();
      return res.status(400).json({ error: `Extension '${ext}' does not match declared type.` });
    }

    // Content verification: read the first 512 bytes into a zero-filled buffer.
    // A file shorter than 512 bytes leaves the rest of the buffer as zero bytes
    // (the byte count read is not kept), so the "no null bytes" test for text
    // types fails for any text file under 512 bytes.
    const headBuf = Buffer.alloc(512);
    const fd = fs.openSync(file.path, 'r');
    fs.readSync(fd, headBuf, 0, 512, 0);
    fs.closeSync(fd);
    if (!verifyContent(headBuf, file.mimetype)) {
      cleanup();
      return res.status(400).json({ error: 'File content does not match declared type.' });
    }

    // SHA-256 for chain-of-custody (reads the whole file; at most 25 MB).
    const sha256    = crypto.createHash('sha256').update(fs.readFileSync(file.path)).digest('hex');
    const rawLabel  = req.body.label || file.originalname;
    // The label is offered back as the download file name, so strip any
    // directory part and replace characters that are unsafe in file names or
    // are control characters; cap at 200 characters.
    const safeLabel = path.basename(rawLabel).replace(/[<>:"\\|?*\x00-\x1F]/g, '_').slice(0, 200);
    // Not checked to be an item of THIS meeting.
    const itemId    = req.body.agenda_item_id || null;

    const result = await query(
      `INSERT INTO meeting_attachments
         (meeting_id, attached_to_agenda_item_id, file_path, label, mime_type,
          size_bytes, sha256, scan_status, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'skipped', $8)
       RETURNING id, label, mime_type, size_bytes, sha256, scan_status, uploaded_at,
                 attached_to_agenda_item_id`,
      [meetingId, itemId, file.path, safeLabel, file.mimetype, file.size, sha256, userId]
    );

    res.status(201).json({ attachment: result.rows[0] });
  } catch (err) {
    // Unexpected failure (e.g. the INSERT): do not leave an orphan file behind.
    if (req.file) { try { fs.unlinkSync(req.file.path); } catch (_) {} }
    next(err);
  }
}

// ── GET /meetings/:id/attachments ─────────────────────────────────────────────
// List a meeting's attachments (metadata only), oldest first.
// Query: item_id (optional) — only those attached to that agenda item.
// Returns 200 { attachments: [...] } — an unknown meeting gives an empty list,
// not 404. No attendee check here, unlike download.
async function listAttachments(req, res, next) {
  try {
    const { id: meetingId } = req.params;
    const { item_id }       = req.query;

    // Optional extra condition; its value goes in as a parameter, never in the SQL.
    const params = [meetingId];
    let clause   = '';
    if (item_id) {
      params.push(item_id);
      clause = `AND ma.attached_to_agenda_item_id = $${params.length}`;
    }

    const result = await query(`
      SELECT ma.id, ma.label, ma.mime_type, ma.size_bytes, ma.sha256,
             ma.scan_status, ma.uploaded_at, ma.attached_to_agenda_item_id,
             ma.uploaded_by,
             u.full_name AS uploaded_by_name
      FROM meeting_attachments ma
      LEFT JOIN users u ON u.id = ma.uploaded_by
      WHERE ma.meeting_id = $1 ${clause}
      ORDER BY ma.uploaded_at ASC
    `, params);

    res.json({ attachments: result.rows });
  } catch (err) { next(err); }
}

// ── GET /meetings/:id/attachments/:aid/download ───────────────────────────────
// Send the file as a download, named by its label.
// meeting_secretary, ciso, siro, admin and risk_analyst may download any; other
// roles (the read_pack audience) only for a meeting they are an attendee of.
// Errors: 404 attachment not found for this meeting, or the file is missing
// from disk; 403 not an attendee.
async function downloadAttachment(req, res, next) {
  try {
    const { id: meetingId, aid } = req.params;
    const { id: userId, role }   = req.user;

    const attRes = await query(
      `SELECT file_path, label, mime_type FROM meeting_attachments WHERE id = $1 AND meeting_id = $2`,
      [aid, meetingId]
    );
    if (!attRes.rows.length) return res.status(404).json({ error: 'Attachment not found.' });

    const isPrivileged = ['meeting_secretary', 'ciso', 'siro', 'admin', 'risk_analyst'].includes(role);
    if (!isPrivileged) {
      const attendeeRes = await query(
        `SELECT id FROM meeting_attendees WHERE meeting_id = $1 AND user_id = $2`,
        [meetingId, userId]
      );
      if (!attendeeRes.rows.length) return res.status(403).json({ error: 'Access denied.' });
    }

    const { file_path, label, mime_type } = attRes.rows[0];
    if (!fs.existsSync(file_path)) return res.status(404).json({ error: 'File not found on disk.' });

    // The MIME type stored at upload (already verified). res.download adds
    // Content-Disposition: attachment, so the browser saves rather than shows it.
    res.set('Content-Type', mime_type);
    res.download(file_path, label);
  } catch (err) { next(err); }
}

// ── DELETE /meetings/:id/attachments/:aid ─────────────────────────────────────
// Remove an attachment: the database row, then the file on disk.
// Allowed for the meeting secretary, or the person who uploaded it, until the
// minutes are issued (also after close, unlike upload). Returns 204.
// Errors: 404 attachment not found for this meeting; 409 minutes issued;
// 403 neither secretary nor uploader. Not audited.
async function deleteAttachment(req, res, next) {
  try {
    const { id: meetingId, aid } = req.params;
    const { id: userId, role }   = req.user;

    const attRes = await query(
      `SELECT id, file_path, uploaded_by FROM meeting_attachments WHERE id = $1 AND meeting_id = $2`,
      [aid, meetingId]
    );
    if (!attRes.rows.length) return res.status(404).json({ error: 'Attachment not found.' });

    const attachment = attRes.rows[0];

    const meetingRes = await query(
      `SELECT minutes_issued_at FROM working_group_meetings WHERE id = $1`, [meetingId]
    );
    if (meetingRes.rows[0]?.minutes_issued_at) {
      return res.status(409).json({ error: 'Cannot delete attachments after minutes have been issued.' });
    }

    const isSecretary = role === 'meeting_secretary';
    if (!isSecretary && attachment.uploaded_by !== userId) {
      return res.status(403).json({ error: 'Only the uploader or meeting secretary can delete attachments.' });
    }

    // Row first, then file: if the unlink fails the file is orphaned on disk,
    // but the record never points at a missing file.
    await query(`DELETE FROM meeting_attachments WHERE id = $1`, [aid]);
    try { fs.unlinkSync(attachment.file_path); } catch (_) {}

    res.status(204).end();
  } catch (err) { next(err); }
}

module.exports = {
  // multer middleware: accepts one file in the form field named `file`.
  uploadMiddleware: upload.single('file'),
  uploadAttachment,
  listAttachments,
  downloadAttachment,
  deleteAttachment,
};
