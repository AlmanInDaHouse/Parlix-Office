-- Tasks, their steps and what is asked to people (spec 203). Runs as parlix_owner.

CREATE TABLE task (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  -- Word for word. False when it, or something it was written from, comes from outside the company.
  request text NOT NULL CHECK (length(request) >= 1),
  trusted boolean NOT NULL,
  -- What had been read by the agent that asks for it. Empty when a person does.
  data_used jsonb NOT NULL DEFAULT '[]',
  origin text NOT NULL CHECK (origin IN ('mail', 'chat', 'person', 'agent')),
  requested_by jsonb NOT NULL,
  -- The one it came out of, which pays for it.
  parent_task_id uuid,
  -- The plan of that one that counted with what this one left. Until then it is not over there.
  taken_in_step_id uuid,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued', 'working', 'waiting_approval', 'waiting_person', 'stuck', 'budget_stopped',
    'done', 'failed', 'cancelled'
  )),
  assignee jsonb,
  budget_usd numeric(12, 6) NOT NULL CHECK (budget_usd BETWEEN 0 AND 1000),
  -- What people have added since.
  extra_usd numeric(12, 6) NOT NULL DEFAULT 0 CHECK (extra_usd BETWEEN 0 AND 100000),
  result text,
  -- Its flow. The first one has the id of the task; if it breaks, whoever resumes it starts another.
  run_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  closed_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, parent_task_id) REFERENCES task (org_id, id),
  CONSTRAINT task_is_closed_with_a_date CHECK (
    (closed_at IS NOT NULL) = (status IN ('done', 'failed', 'cancelled'))
  )
);
CREATE INDEX task_recent ON task (org_id, updated_at DESC, id DESC);
CREATE INDEX task_open ON task (org_id, created_at) WHERE closed_at IS NULL;
CREATE INDEX task_children ON task (org_id, parent_task_id) WHERE parent_task_id IS NOT NULL;
-- What was asked, by whom and who pays never change.
SELECT app.isolate('task', 'SELECT, INSERT');
GRANT UPDATE (
  title, taken_in_step_id, status, assignee, extra_usd, result, run_id, updated_at, closed_at
) ON task TO parlix_app;

-- Where it has been. It only grows: whoever could read it can still do it. It goes away only with the
-- department itself, and by then nobody reads the work of that one.
CREATE TABLE task_department (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  task_id uuid NOT NULL,
  department_id uuid NOT NULL,
  -- It says which one came first, and not when.
  place bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (org_id, task_id, department_id),
  FOREIGN KEY (org_id, task_id) REFERENCES task (org_id, id),
  FOREIGN KEY (org_id, department_id) REFERENCES department (org_id, id) ON DELETE CASCADE
);
CREATE INDEX task_department_of ON task_department (org_id, department_id);
SELECT app.isolate('task_department', 'SELECT, INSERT');

CREATE TABLE task_step (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  task_id uuid NOT NULL,
  index integer NOT NULL CHECK (index >= 0),
  kind text NOT NULL
    CHECK (kind IN ('plan', 'assign', 'work', 'review', 'approval', 'handoff', 'close')),
  status text NOT NULL CHECK (status IN ('started', 'waiting', 'done', 'failed', 'skipped')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  -- What the plan says that has to be done.
  instruction text,
  -- How it went or, while nobody goes on with it, why.
  summary text CHECK (length(summary) <= 1000),
  -- Who does it, as it was called. Null when it is code.
  party jsonb,
  -- Without a key on purpose, like what each one had in front: deleting an agent does not change what it did.
  agent_id uuid,
  -- The step of the plan it comes from.
  plan_step_id uuid,
  plan_position integer CHECK (plan_position >= 0),
  -- Whose work it looks at, and which one.
  reviews_step_id uuid,
  reviews_agent_id uuid,
  -- Its flow. Null while there is none: nobody has asked for it yet, or it has been left for a person.
  turn_id uuid,
  -- Left for somebody to look at it. `stuck`: it cannot go on, or gives no signs of life.
  stopped text CHECK (stopped IN ('stuck', 'budget_stopped')),
  -- How many calls in a row have gone wrong.
  tries integer NOT NULL DEFAULT 0 CHECK (tries >= 0),
  -- The plan, the result, the review, or whose desk it is at.
  outcome jsonb,
  deadline_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  started_at timestamptz,
  finished_at timestamptz,
  UNIQUE (org_id, id),
  UNIQUE (org_id, task_id, index),
  UNIQUE (org_id, id, agent_id),
  FOREIGN KEY (org_id, task_id) REFERENCES task (org_id, id),
  FOREIGN KEY (org_id, plan_step_id) REFERENCES task_step (org_id, id),
  -- With who did it in the key, so that what comes next is about that one and nobody else.
  FOREIGN KEY (org_id, reviews_step_id, reviews_agent_id) REFERENCES task_step (org_id, id, agent_id),
  CONSTRAINT task_step_nobody_reviews_their_own CHECK (agent_id <> reviews_agent_id),
  CONSTRAINT task_step_review_says_of_what CHECK (
    CASE WHEN kind = 'review'
      THEN num_nulls(agent_id, reviews_step_id, reviews_agent_id) = 0
      ELSE num_nonnulls(reviews_step_id, reviews_agent_id) = 0
    END
  ),
  CONSTRAINT task_step_is_over_with_a_date CHECK (
    (finished_at IS NOT NULL) = (status IN ('done', 'failed', 'skipped'))
  ),
  CONSTRAINT task_step_stops_while_open CHECK (stopped IS NULL OR finished_at IS NULL)
);
CREATE INDEX task_step_of_agent ON task_step (org_id, agent_id) WHERE finished_at IS NULL;
CREATE UNIQUE INDEX task_step_turn ON task_step (org_id, turn_id) WHERE turn_id IS NOT NULL;
-- Who does what, and who looks at it, are not changed afterwards.
SELECT app.isolate('task_step', 'SELECT, INSERT');
GRANT UPDATE (
  status, summary, turn_id, stopped, tries, outcome, deadline_at, started_at, finished_at
) ON task_step TO parlix_app;

ALTER TABLE task ADD FOREIGN KEY (org_id, taken_in_step_id) REFERENCES task_step (org_id, id);

-- What a turn has done so far: what the model said, what it asked for and what came back. It is what lets
-- another flow go on without paying for it again, and it goes away when the step is over.
CREATE TABLE task_round (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  step_id uuid NOT NULL,
  number integer NOT NULL CHECK (number >= 1),
  -- To the letter: some models need their own marks back.
  said json NOT NULL,
  calls json NOT NULL,
  results json NOT NULL,
  PRIMARY KEY (org_id, step_id, number),
  FOREIGN KEY (org_id, step_id) REFERENCES task_step (org_id, id)
);
SELECT app.isolate('task_round', 'SELECT, INSERT, UPDATE, DELETE');

CREATE TABLE question (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  task_id uuid NOT NULL,
  -- The plan that could not go on without it.
  step_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  about text NOT NULL CHECK (about IN ('responsibility', 'person', 'information')),
  text text NOT NULL CHECK (length(text) BETWEEN 1 AND 600),
  suggestions jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'answered', 'withdrawn')),
  asked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  answer_option_id text,
  answer_label text,
  answer_text text CHECK (length(answer_text) <= 1000),
  answered_by jsonb,
  answered_at timestamptz,
  UNIQUE (org_id, id),
  UNIQUE (org_id, step_id),
  FOREIGN KEY (org_id, task_id) REFERENCES task (org_id, id),
  FOREIGN KEY (org_id, step_id) REFERENCES task_step (org_id, id),
  CONSTRAINT question_is_answered_by_somebody CHECK (
    CASE WHEN status = 'answered'
      THEN num_nulls(answered_by, answered_at) = 0 AND num_nonnulls(answer_label, answer_text) > 0
      ELSE num_nonnulls(answer_option_id, answer_label, answer_text, answered_by, answered_at) = 0
    END
  )
);
CREATE INDEX question_of_task ON question (org_id, task_id);
CREATE UNIQUE INDEX question_one_at_a_time ON question (org_id, task_id) WHERE status = 'pending';
SELECT app.isolate('question', 'SELECT, INSERT');
GRANT UPDATE (status, answer_option_id, answer_label, answer_text, answered_by, answered_at)
  ON question TO parlix_app;

-- The keys that were waiting for these tables.
ALTER TABLE document ADD FOREIGN KEY (org_id, task_id) REFERENCES task (org_id, id);
CREATE INDEX document_task ON document (org_id, task_id) WHERE task_id IS NOT NULL;
ALTER TABLE step_context ADD FOREIGN KEY (org_id, step_id) REFERENCES task_step (org_id, id);
-- What each step has cost.
CREATE INDEX usage_step ON usage (org_id, step_id) WHERE step_id IS NOT NULL;
