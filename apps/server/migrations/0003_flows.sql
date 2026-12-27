-- Durable flows (ADR 003, spec 102): work that may take days and that a restart neither loses nor repeats.
--
-- DBOS runs them and keeps its own things in another database, so starting one cannot be part of our
-- transaction. Writing here that it has to start can: it is saved with the change that causes it or not
-- at all, and then the worker hands it over. What is written here is the truth. DBOS only does it, and
-- if it says something else, it is told to forget it.

CREATE TABLE flow (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  name text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$'),
  -- What it is about, usually the id of a row. It is not a key to anything: the flow looks for it under
  -- row level security, like everybody else.
  id text NOT NULL CHECK (length(id) BETWEEN 1 AND 200),
  state text NOT NULL DEFAULT 'waiting'
    CHECK (state IN ('waiting', 'running', 'finished', 'broken')),
  -- The last one to take it up. A worker may lose its turn without knowing and go on for a while: what
  -- it does then is not saved, because by now this is somebody else.
  run uuid,
  -- The last time that it was told to look again, and the last one that it has heard. There are no dates:
  -- they would say how long somebody took to answer (section 12 of the brief).
  wake uuid,
  heard uuid,
  PRIMARY KEY (org_id, name, id)
);
-- Only what is still open, which is next to nothing: the rest never comes back.
CREATE INDEX flow_open ON flow (org_id) WHERE state IN ('waiting', 'running');
SELECT app.isolate('flow', 'SELECT, INSERT, UPDATE');

-- What each step gave, or that it failed, until the flow is over. It is saved in the same transaction as
-- what the step changes: that is why one that was cut right after saving is not done again. DBOS knows
-- which ones are done, but later, and not what they gave: in its database there are no companies.
CREATE TABLE flow_step (
  org_id uuid NOT NULL DEFAULT app.current_org(),
  flow text NOT NULL,
  flow_id text NOT NULL,
  number integer NOT NULL,
  name text NOT NULL,
  failed boolean NOT NULL DEFAULT false,
  -- As it was given, to the letter: jsonb would put the keys in another order. Nothing, if it gave nothing.
  result json,
  PRIMARY KEY (org_id, flow, flow_id, number),
  FOREIGN KEY (org_id, flow, flow_id) REFERENCES flow (org_id, name, id)
);
SELECT app.isolate('flow_step', 'SELECT, INSERT, UPDATE, DELETE');

-- Wakes the worker once it is saved. The notice only says where to look: losing one means looking later.
CREATE FUNCTION app.announce_work() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_notify('work', json_build_object('orgId', NEW.org_id)::text);
  RETURN NULL;
END $$;

CREATE TRIGGER announce AFTER INSERT OR UPDATE OF wake ON flow
  FOR EACH ROW EXECUTE FUNCTION app.announce_work();

-- The worker looks at every company, one by one, and each under row level security. This role is only for
-- knowing which ones there are.
GRANT USAGE ON SCHEMA auth TO parlix_worker;
GRANT SELECT (id) ON auth.organization TO parlix_worker;
CREATE POLICY every_company ON auth.organization FOR SELECT TO parlix_worker USING (true);
