-- SPDX-License-Identifier: Apache-2.0
-- Copyright (C) 2026 Wightman Brown Limited
--
-- v200: the NCSC Cyber Assessment Framework 4.0 becomes a standard CIRKS ships
-- (owner, 2026-11-27).
--
-- Why: UK public bodies are assessed against the CAF, not ISO 27001. GovAssure
-- uses it for central government and the NHS Data Security and Protection
-- Toolkit is CAF-aligned, so a SIRO or a board is asked "how do we stand
-- against the CAF?" more often than against any other standard. CIRKS could
-- answer it for NIST, ISO and CIS but not for the CAF.
--
-- Model: nothing new. The CAF is a reporting set like NIST CSF (v162): its 41
-- contributing outcomes are the standard's requirements (standard_controls,
-- loaded on every boot from db/seed/ncsc_caf_reference.sql, grouped by
-- principle A1–D2), mapped onto the CIRKS objectives
-- (db/seed/cirks_caf_mapping_v1.csv, loaded once by db/seed/cafMappings.js), and
-- each outcome is DERIVED from the SoA like every other requirement (v122,
-- v161): achieved only when every mapped objective is implemented. The board
-- summary and the "meeting a standard" question page read it because it is
-- enabled; nothing in them names the CAF.
--
-- Licence: unlike ISO and CIS (v101), the CAF ships WITH its wording. The text
-- is Crown copyright, licensed for re-use under the Open Government Licence
-- v3.0, which permits redistribution with attribution (given in the reference
-- file and in NOTICE).
--
-- Enabled on arrival, as NIST is: an organisation that does not report against
-- the CAF switches it off on Objectives and standards. Standards.sql carries the
-- same row for a new install; ON CONFLICT keeps the two from clashing.
SET search_path = public;

INSERT INTO standards (id, code, name, version, publisher, description, is_active, is_enabled, license, sort_index, bundled)
VALUES ('6d0c3f52-8a41-4f7e-9b2c-5e1a7c4d9f30', 'ncsc_caf', 'NCSC Cyber Assessment Framework', '4.0',
        'National Cyber Security Centre (NCSC)',
        'Outcome-based framework for assessing the cyber resilience of essential functions; the basis of GovAssure and the NHS Data Security and Protection Toolkit',
        TRUE, TRUE,
        'Crown copyright — Open Government Licence v3.0 (text shipped, with attribution)', 5, TRUE)
ON CONFLICT (code) DO NOTHING;
