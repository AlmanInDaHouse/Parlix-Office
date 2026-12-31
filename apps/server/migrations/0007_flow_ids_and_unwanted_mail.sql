-- What a flow is about is always a row of ours, so its id is a uuid (spec 102). Until now any text would do,
-- and that text ends up in the console and in the database of DBOS, where there are no companies: an address
-- or a name used as an id would be in both.

ALTER TABLE flow_step DROP CONSTRAINT flow_step_org_id_flow_flow_id_fkey;
ALTER TABLE flow DROP CONSTRAINT flow_id_check;
ALTER TABLE flow ALTER COLUMN id TYPE uuid USING id::uuid;
ALTER TABLE flow_step
  ALTER COLUMN flow_id TYPE uuid USING flow_id::uuid,
  ADD FOREIGN KEY (org_id, flow, flow_id) REFERENCES flow (org_id, name, id);

-- Whoever cancels a task no longer wants what it had to send. One that is being sent at that very moment
-- cannot be written down as discarded, because it may still leave: it is marked, and it is for whoever is
-- sending it to stop in time or to say that it did leave.
ALTER TABLE outbox ADD COLUMN unwanted boolean NOT NULL DEFAULT false;
GRANT UPDATE (unwanted) ON outbox TO parlix_app;
CREATE INDEX outbox_of_action ON outbox (org_id, action_id) WHERE status IN ('pending', 'sending');
