-- What an agent wants to do outside the company, and who has let it (spec 301). Runs as parlix_owner.
--
-- An approval is an action that asks for a person, so both are the same row. That is also what lets the
-- database say by itself that nothing is carried out that nobody has let through, and that no agent decides.

CREATE TABLE action (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  task_id uuid NOT NULL,
  -- The step whose agent asks for it.
  step_id uuid NOT NULL,
  -- Without a key on purpose: deleting an agent does not change what it did.
  agent_id uuid NOT NULL,
  agent_name text NOT NULL,
  -- Where it was when it asked for it: whoever runs that one decides. Null is for who decides for everybody.
  department_id uuid,

  -- What will be done, and why. None of it ever changes: with a comma of difference, it is another action.
  tool text NOT NULL CHECK (length(tool) BETWEEN 1 AND 80),
  effect text NOT NULL CHECK (effect IN ('external', 'delete', 'spend')),
  args jsonb NOT NULL CHECK (jsonb_typeof(args) = 'object'),
  -- What code adds to it, which is approved as well.
  resolved jsonb NOT NULL CHECK (jsonb_typeof(resolved) = 'object'),
  content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 1000),
  data_used jsonb NOT NULL CHECK (jsonb_typeof(data_used) = 'array'),
  recipient text CHECK (length(recipient) BETWEEN 1 AND 500),

  -- The rule of the gate that asks for a person. Null when it did not ask for anybody.
  rule text CHECK (rule IN ('autonomy', 'new_recipient', 'rule_of_two')),
  -- `allowed`: the gate let it through without asking.
  status text NOT NULL CHECK (status IN (
    'allowed', 'pending', 'approved', 'rejected', 'expired', 'superseded', 'withdrawn'
  )),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '7 days',
  decided_by jsonb,
  decided_at timestamptz,
  note text CHECK (length(note) BETWEEN 1 AND 1000),
  -- The one that took its place, when what there was to do changed.
  superseded_by uuid,

  -- How it went. Null while nobody has done it.
  outcome text CHECK (outcome IN ('done', 'failed')),
  -- For people: why it could not be.
  detail text CHECK (length(detail) BETWEEN 1 AND 500),
  carried_out_at timestamptz,

  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, task_id) REFERENCES task (org_id, id),
  FOREIGN KEY (org_id, step_id) REFERENCES task_step (org_id, id),
  FOREIGN KEY (org_id, department_id) REFERENCES department (org_id, id)
    ON DELETE SET NULL (department_id),
  FOREIGN KEY (org_id, superseded_by) REFERENCES action (org_id, id),

  CONSTRAINT action_asks_when_a_rule_says_so CHECK (
    CASE
      WHEN status = 'allowed' THEN rule IS NULL
      WHEN status IN ('superseded', 'withdrawn') THEN true
      ELSE rule IS NOT NULL
    END
  ),
  -- An absent type compares as null, and a check takes null for a yes: hence the coalesce.
  CONSTRAINT action_is_decided_by_a_person CHECK (
    CASE
      WHEN status IN ('allowed', 'pending') THEN decided_by IS NULL
      WHEN status IN ('approved', 'rejected') THEN coalesce(decided_by ->> 'type' = 'user', false)
      -- Nobody decides that it expires, and cancelling the task is not deciding about it.
      ELSE coalesce(decided_by ->> 'type' IN ('user', 'system'), false)
    END
  ),
  CONSTRAINT action_is_decided_with_a_date CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CONSTRAINT action_is_approved_in_time CHECK (status <> 'approved' OR decided_at < expires_at),
  CONSTRAINT action_is_rejected_with_a_reason CHECK (status <> 'rejected' OR note IS NOT NULL),
  CONSTRAINT action_note_is_of_who_decides CHECK (note IS NULL OR status IN ('approved', 'rejected')),
  CONSTRAINT action_says_what_took_its_place CHECK (
    (status = 'superseded') = (superseded_by IS NOT NULL) AND superseded_by IS DISTINCT FROM id
  ),
  CONSTRAINT action_is_carried_out_if_let CHECK (outcome IS NULL OR status IN ('allowed', 'approved')),
  CONSTRAINT action_is_carried_out_with_a_date CHECK ((outcome IS NULL) = (carried_out_at IS NULL)),
  CONSTRAINT action_says_why_it_failed CHECK (
    (outcome IS NOT DISTINCT FROM 'failed') = (detail IS NOT NULL)
  )
);

-- Whoever has decided has decided. Without this, a mistake in our code could turn a no into a yes, and it would be
-- carried out. What was let can still be taken back, or changed for another one that somebody has to let as well.
CREATE FUNCTION app.keep_decision() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF OLD.status IN ('allowed', 'approved') AND NEW.status IN ('superseded', 'withdrawn') THEN
    RETURN NEW;
  END IF;
  IF (NEW.status, NEW.decided_by, NEW.decided_at, NEW.note, NEW.superseded_by)
    IS DISTINCT FROM (OLD.status, OLD.decided_by, OLD.decided_at, OLD.note, OLD.superseded_by)
  THEN
    RAISE EXCEPTION 'action % is already %', OLD.id, OLD.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'action_stays_decided';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER keep_decision
  BEFORE UPDATE OF status, decided_by, decided_at, note, superseded_by ON action
  FOR EACH ROW WHEN (OLD.status <> 'pending') EXECUTE FUNCTION app.keep_decision();

CREATE INDEX action_of_task ON action (org_id, task_id, requested_at);
CREATE INDEX action_pending ON action (org_id, agent_id) WHERE status = 'pending';
SELECT app.isolate('action', 'SELECT, INSERT');
GRANT UPDATE (
  status, decided_by, decided_at, note, superseded_by, outcome, detail, carried_out_at
) ON action TO parlix_app;
