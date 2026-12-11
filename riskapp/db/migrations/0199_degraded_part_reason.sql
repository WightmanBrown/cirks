-- 0199 — a part marked degraded on a system says why
--        (owner, 2026-12-09; found while writing the manual)
--
-- A component's state on a system (system_components.status, v89) had no
-- reason. "Degraded" is the one state that cannot be acted on without one:
-- it moves an objective to degraded and a risk with it, and the people
-- deciding what to do need to know what is wrong. The training data and its
-- walkthrough talk as if the reason were shown; the Misty Isles builder even
-- wrote one for each deliberate problem, and then dropped it, because there
-- was nowhere to put it.
--
-- status_reason: why the part is in its state, in a person's words. Required
-- by PATCH /systems/:id/components/:cid when the state is degraded, optional
-- for any other state, and cleared when a state is set without one, so a
-- reason never outlives the state it explained. Not a CHECK: rows marked
-- degraded before this change have no reason, and a constraint would refuse
-- every later write to them (a slot or a role) until someone supplied one.
-- They read "no reason recorded" instead.
-- status_set_by / status_set_at: who stated the state and when, so the reason
-- has an author.
--
-- An organisational component (exists once, v137) keeps its state on the
-- component itself, not here; this column is for a part on one system.

ALTER TABLE system_components
  ADD COLUMN status_reason text,
  ADD COLUMN status_set_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN status_set_at timestamptz,
  ADD CONSTRAINT chk_system_component_reason_length CHECK (status_reason IS NULL OR length(status_reason) BETWEEN 1 AND 1000);

COMMENT ON COLUMN system_components.status_reason IS
  'Why the part is in its state on this system (v199). Required when the state is set to degraded through the API, optional otherwise, cleared when a state is set without one.';
COMMENT ON COLUMN system_components.status_set_by IS 'Who last stated the part''s state on this system (v199).';
COMMENT ON COLUMN system_components.status_set_at IS 'When the part''s state on this system was last stated (v199).';
