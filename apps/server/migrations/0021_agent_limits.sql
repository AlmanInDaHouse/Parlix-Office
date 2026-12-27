-- How far agents go, who has stopped them, what they cost and what each one had in front (spec 201).
-- Runs as parlix_owner.

-- Limits ------------------------------------------------------------------------------------------
-- They go down from the company to the agent and can only be cut. Null: whatever comes from above.

ALTER TABLE agent
  ADD COLUMN autonomy text
    CHECK (autonomy IN ('blocked', 'supervised', 'semiautonomous', 'autonomous')),
  ADD COLUMN per_task_usd numeric(12, 6) CHECK (per_task_usd BETWEEN 0 AND 1000),
  ADD COLUMN per_day_usd numeric(12, 6) CHECK (per_day_usd BETWEEN 0 AND 1000);

-- What each agent has been allowed to use. The orchestrator is not here: its tools are not chosen.
CREATE TABLE agent_grant (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  agent_id uuid NOT NULL,
  tool text NOT NULL CHECK (length(tool) BETWEEN 1 AND 80),
  PRIMARY KEY (org_id, agent_id, tool),
  FOREIGN KEY (org_id, agent_id) REFERENCES agent (org_id, id) ON DELETE CASCADE
);
SELECT app.isolate('agent_grant', 'SELECT, INSERT, DELETE');

-- A company that has not touched its limits has no row, and gets the ones of ADR 009.
CREATE TABLE policy (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  -- Null: the whole company.
  department_id uuid,
  autonomy text CHECK (autonomy IN ('blocked', 'supervised', 'semiautonomous', 'autonomous')),
  ceiling text CHECK (ceiling IN ('blocked', 'supervised', 'semiautonomous', 'autonomous')),
  per_task_usd numeric(12, 6) CHECK (per_task_usd BETWEEN 0 AND 1000),
  per_day_usd numeric(12, 6) CHECK (per_day_usd BETWEEN 0 AND 1000),
  forbidden_tools text[] NOT NULL DEFAULT '{}',
  UNIQUE NULLS NOT DISTINCT (org_id, department_id),
  FOREIGN KEY (org_id, department_id) REFERENCES department (org_id, id) ON DELETE CASCADE,
  -- Above the company there is nobody to look at.
  CONSTRAINT policy_of_the_company_is_complete CHECK (
    department_id IS NOT NULL
    OR num_nulls(autonomy, ceiling, per_task_usd, per_day_usd) = 0
  )
);
SELECT app.isolate('policy', 'SELECT, INSERT, UPDATE');

-- Stops -------------------------------------------------------------------------------------------
-- One row for each stop that is on. Lifting the one of the company leaves the rest where they are.
-- The same thing can be stopped twice: by whoever runs its department, and by whoever runs the company.

CREATE TABLE halt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  -- Without either of them, the whole company.
  department_id uuid,
  agent_id uuid,
  -- Who has a say in it: only whoever can stop everything, or whoever runs that department too.
  level text NOT NULL CHECK (level IN ('organization', 'department')),
  halted_by jsonb NOT NULL,
  reason text CHECK (length(reason) <= 280),
  halted_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT halt_has_one_scope CHECK (department_id IS NULL OR agent_id IS NULL),
  CONSTRAINT halt_of_the_company_is_of_its_level CHECK (
    level = 'organization' OR num_nonnulls(department_id, agent_id) = 1
  ),
  UNIQUE NULLS NOT DISTINCT (org_id, department_id, agent_id, level),
  FOREIGN KEY (org_id, department_id) REFERENCES department (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, agent_id) REFERENCES agent (org_id, id) ON DELETE CASCADE
);
SELECT app.isolate('halt', 'SELECT, INSERT, DELETE');

-- Spending ----------------------------------------------------------------------------------------
-- One row per call to a model. It is written before calling, with the most that it can cost, and is
-- put right when the answer says how much it was. One that never got an answer stays as it was:
-- nobody knows whether it was charged.
--
-- There is nobody in it, not even who asked for the task: what a person costs is not measured
-- (section 12). And its ids have no foreign key on purpose: deleting an agent does not give back
-- what it has spent today.
CREATE TABLE usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  agent_id uuid NOT NULL,
  department_id uuid,
  task_id uuid,
  -- The task whose budget pays: the same one, or the one it came out of.
  budget_task_id uuid,
  step_id uuid,
  model text NOT NULL,
  -- With a top, because NaN is more than any number and would make every sum be nothing at all.
  usd numeric(12, 6) NOT NULL CHECK (usd BETWEEN 0 AND 999999),
  settled boolean NOT NULL DEFAULT false,
  input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  at timestamptz NOT NULL,
  CONSTRAINT usage_of_a_task_has_a_payer CHECK ((task_id IS NULL) = (budget_task_id IS NULL))
);
CREATE INDEX usage_at ON usage (org_id, at);
CREATE INDEX usage_budget_task ON usage (org_id, budget_task_id) WHERE budget_task_id IS NOT NULL;
SELECT app.isolate('usage', 'SELECT, INSERT');
GRANT UPDATE (usd, settled, input_tokens, output_tokens) ON usage TO parlix_app;

-- What each one had in front -----------------------------------------------------------------------
-- «Qué sabía cuando lo hizo». It is written as the turn goes on and never changed: not even deleting
-- the document or the agent changes what was given. The key of `step_id` arrives with spec 203.

CREATE TABLE step_context (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  step_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  agent_name text NOT NULL,
  model text NOT NULL,
  tools text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, step_id)
);
SELECT app.isolate('step_context', 'SELECT, INSERT');

CREATE TABLE step_context_part (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  step_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  part jsonb NOT NULL,
  -- What it was made from. Whoever may not open that does not get to see the piece.
  data_used jsonb NOT NULL,
  PRIMARY KEY (org_id, step_id, position),
  FOREIGN KEY (org_id, step_id) REFERENCES step_context (org_id, step_id)
);
SELECT app.isolate('step_context_part', 'SELECT, INSERT');
