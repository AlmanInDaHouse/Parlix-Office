-- Each time that an agent is given somebody's record, for that person to see it in theirs (R19, spec 103).
-- It is about what agents do and not about what the person does. What was asked is not here, nor who was
-- asking the agent: a conversation belongs to whoever has it. Runs as parlix_owner.

CREATE TABLE person_lookup (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  person_id uuid NOT NULL,
  -- Without a key on purpose, and with the name it had then: deleting an agent does not change what it saw.
  agent_id uuid NOT NULL,
  agent_name text NOT NULL CHECK (length(agent_name) BETWEEN 1 AND 120),
  task_id uuid,
  -- What of the record had to do with what it was looking for.
  found_by text NOT NULL CHECK (found_by IN ('responsibility', 'job_title', 'name', 'department')),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- It is part of the record, and goes away with it.
  FOREIGN KEY (org_id, person_id) REFERENCES person (org_id, id) ON DELETE CASCADE
);
CREATE INDEX person_lookup_recent ON person_lookup (org_id, person_id, at DESC, id DESC);
SELECT app.isolate('person_lookup', 'SELECT, INSERT');
