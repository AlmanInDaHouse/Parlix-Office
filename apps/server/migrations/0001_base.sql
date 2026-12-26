-- Runs as parlix_owner. The server connects as parlix_app, which owns nothing (section 6 of the brief).
--
-- Three rules hold in every business table, and test/db/isolation.test.ts checks them all against the
-- catalogue: it has org_id, row level security is enabled and forced, and foreign keys between
-- business tables include org_id. The last one matters because foreign key checks skip RLS: without
-- it, a company could point at another company's rows just by knowing their id.

CREATE SCHEMA app;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA app, auth, public TO parlix_app;
GRANT USAGE ON SCHEMA auth TO parlix_auth;

-- The company of the current transaction. Null outside withOrg, and null matches no row.
CREATE FUNCTION app.current_org() RETURNS uuid
LANGUAGE sql STABLE PARALLEL SAFE
AS $$ SELECT nullif(current_setting('app.org_id', true), '')::uuid $$;

CREATE FUNCTION app.refuse_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% only grows: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;

-- Turns a table into a business table: RLS enabled and forced, one policy and only the given grants.
CREATE FUNCTION app.isolate(target regclass, privileges text DEFAULT 'SELECT, INSERT, UPDATE, DELETE')
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target);
  EXECUTE format(
    'CREATE POLICY org_isolation ON %s USING (org_id = app.current_org()) WITH CHECK (org_id = app.current_org())',
    target
  );
  EXECUTE format('GRANT %s ON %s TO parlix_app', privileges, target);
END $$;

-- For tables that only grow. Not even the owner can change a row.
CREATE FUNCTION app.make_append_only(target regclass) RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  EXECUTE format(
    'CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION app.refuse_change()',
    target
  );
  EXECUTE format(
    'CREATE TRIGGER append_only_truncate BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION app.refuse_change()',
    target
  );
END $$;

-- Companies ---------------------------------------------------------------------------------------
-- It belongs to the accounts (Better Auth). The app role only sees the company it is working for.

CREATE TABLE auth.organization (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  logo text,
  metadata text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE auth.organization ENABLE ROW LEVEL SECURITY;
CREATE POLICY accounts ON auth.organization TO parlix_auth USING (true) WITH CHECK (true);
CREATE POLICY own_company ON auth.organization FOR SELECT TO parlix_app USING (id = app.current_org());
GRANT SELECT, INSERT, UPDATE, DELETE ON auth.organization TO parlix_auth;
GRANT SELECT ON auth.organization TO parlix_app;

-- Departments and people --------------------------------------------------------------------------

CREATE TABLE department (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  color text NOT NULL CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  description text CHECK (length(description) <= 280),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id)
);
CREATE UNIQUE INDEX department_name ON department (org_id, lower(name));
SELECT app.isolate('department');

-- There is no column for performance, activity or mood, and there never will be (section 12).
CREATE TABLE person (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  job_title text CHECK (length(job_title) <= 280),
  department_id uuid,
  schedule jsonb,
  channel jsonb,
  avatar jsonb NOT NULL,
  user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, user_id),
  FOREIGN KEY (org_id, department_id) REFERENCES department (org_id, id)
);
CREATE INDEX person_department ON person (org_id, department_id);
SELECT app.isolate('person');

CREATE TABLE responsibility (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description text CHECK (length(description) <= 280),
  department_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, department_id) REFERENCES department (org_id, id)
);
CREATE UNIQUE INDEX responsibility_name ON responsibility (org_id, lower(name));
SELECT app.isolate('responsibility');

CREATE TABLE person_responsibility (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  person_id uuid NOT NULL,
  responsibility_id uuid NOT NULL,
  PRIMARY KEY (org_id, person_id, responsibility_id),
  FOREIGN KEY (org_id, person_id) REFERENCES person (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, responsibility_id) REFERENCES responsibility (org_id, id) ON DELETE CASCADE
);
CREATE INDEX person_responsibility_by_responsibility
  ON person_responsibility (org_id, responsibility_id);
SELECT app.isolate('person_responsibility');

-- Agents ------------------------------------------------------------------------------------------

CREATE TABLE agent (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  department_id uuid,
  orchestrator boolean NOT NULL DEFAULT false,
  color text NOT NULL CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  instructions text NOT NULL DEFAULT '' CHECK (length(instructions) <= 20000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, department_id) REFERENCES department (org_id, id),
  -- The orchestrator works for the whole company; every other agent, for one department.
  CONSTRAINT agent_orchestrator_has_no_department CHECK (orchestrator = (department_id IS NULL))
);
CREATE UNIQUE INDEX agent_one_orchestrator ON agent (org_id) WHERE orchestrator;
CREATE INDEX agent_department ON agent (org_id, department_id);
SELECT app.isolate('agent');

-- What each agent is doing right now. Every change leaves an agent.state event in the same
-- transaction; a heartbeat does not, because nothing has changed.
CREATE TABLE agent_state (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  agent_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'idle' CHECK (state IN (
    'idle', 'working', 'waiting_approval', 'waiting_person', 'stuck', 'budget_stopped', 'done'
  )),
  place jsonb NOT NULL DEFAULT '{"kind": "desk"}',
  slow boolean NOT NULL DEFAULT false,
  halted boolean NOT NULL DEFAULT false,
  detail text CHECK (length(detail) <= 300),
  task_id uuid,
  deadline_at timestamptz,
  heartbeat_at timestamptz,
  since timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id, agent_id),
  FOREIGN KEY (org_id, agent_id) REFERENCES agent (org_id, id) ON DELETE CASCADE
);
SELECT app.isolate('agent_state');

-- Floor plan --------------------------------------------------------------------------------------

CREATE TABLE floor_plan (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  version integer NOT NULL CHECK (version >= 1),
  plan jsonb NOT NULL,
  note text CHECK (length(note) <= 200),
  saved_by jsonb NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id, version)
);
SELECT app.isolate('floor_plan', 'SELECT, INSERT');
SELECT app.make_append_only('floor_plan');

-- Who sits where in the current version, so that other modules do not have to read the plan.
CREATE TABLE placement (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  subject_type text NOT NULL CHECK (subject_type IN ('agent', 'person', 'device')),
  subject_id uuid NOT NULL,
  plan_version integer NOT NULL,
  floor_id text NOT NULL,
  room_id text,
  object_id text NOT NULL,
  PRIMARY KEY (org_id, subject_type, subject_id),
  FOREIGN KEY (org_id, plan_version) REFERENCES floor_plan (org_id, version)
);
SELECT app.isolate('placement');

-- Events ------------------------------------------------------------------------------------------

CREATE TABLE event_counter (
  org_id uuid PRIMARY KEY DEFAULT app.current_org() REFERENCES auth.organization (id),
  last_seq bigint NOT NULL
);
SELECT app.isolate('event_counter', 'SELECT');

CREATE TABLE event (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  seq bigint NOT NULL,
  at timestamptz NOT NULL,
  type text NOT NULL,
  actor jsonb NOT NULL,
  target jsonb,
  task_id uuid,
  data jsonb NOT NULL,
  PRIMARY KEY (org_id, seq)
);
CREATE INDEX event_at ON event (org_id, at);
CREATE INDEX event_task ON event (org_id, task_id, seq) WHERE task_id IS NOT NULL;
SELECT app.isolate('event', 'SELECT');
SELECT app.make_append_only('event');

-- The only way to write an event. Updating the counter locks its row until the transaction ends, so
-- sequence order is commit order and whoever resumes from a sequence never misses a late commit.
CREATE FUNCTION app.append_event(
  event_type text,
  event_actor jsonb,
  event_target jsonb,
  event_task_id uuid,
  event_data jsonb
) RETURNS TABLE (seq bigint, at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  company uuid := app.current_org();
  next_seq bigint;
  happened_at timestamptz;
BEGIN
  IF company IS NULL THEN
    RAISE EXCEPTION 'append_event needs a company: call it inside withOrg'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.event_counter AS counter (org_id, last_seq) VALUES (company, 1)
    ON CONFLICT (org_id) DO UPDATE SET last_seq = counter.last_seq + 1
    RETURNING counter.last_seq INTO next_seq;
  happened_at := clock_timestamp();
  INSERT INTO public.event (org_id, seq, at, type, actor, target, task_id, data)
    VALUES (company, next_seq, happened_at, event_type, event_actor, event_target, event_task_id, event_data);
  PERFORM pg_notify('office_event', json_build_object('orgId', company, 'seq', next_seq)::text);
  RETURN QUERY SELECT next_seq, happened_at;
END $$;
REVOKE ALL ON FUNCTION app.append_event FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.append_event TO parlix_app;

-- Audit -------------------------------------------------------------------------------------------

CREATE TABLE audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor jsonb NOT NULL,
  action text NOT NULL CHECK (action ~ '^[a-z_]+(\.[a-z_]+)+$'),
  subject jsonb NOT NULL,
  -- No foreign key on purpose: the log outlives the department it talks about.
  department_id uuid,
  data jsonb NOT NULL DEFAULT '{}',
  cost_usd numeric(12, 6) CHECK (cost_usd >= 0),
  approved_by jsonb
);
CREATE INDEX audit_log_recent ON audit_log (org_id, at DESC, id DESC);
SELECT app.isolate('audit_log', 'SELECT, INSERT');
SELECT app.make_append_only('audit_log');
