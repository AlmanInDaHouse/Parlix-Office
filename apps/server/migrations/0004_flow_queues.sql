-- Flows that go one after another, like the turns of the same agent (specs 102 and 203). Those of a queue
-- begin in the order in which they were asked for, each one when the one before is over.

ALTER TABLE flow
  ADD COLUMN queue text CHECK (length(queue) BETWEEN 1 AND 200),
  -- It says which one came first, and not when.
  ADD COLUMN place bigint GENERATED ALWAYS AS IDENTITY;

-- Whatever the worker believes, there are never two at once.
CREATE UNIQUE INDEX flow_queue_turn ON flow (org_id, queue) WHERE state = 'running';

-- The same as before, and now in order: whose turn it is, is asked of each one that waits.
DROP INDEX flow_open;
CREATE INDEX flow_open ON flow (org_id, queue, place) WHERE state IN ('waiting', 'running');

-- When one is over, the worker looks for the next one.
CREATE TRIGGER announce_next AFTER UPDATE OF state ON flow
  FOR EACH ROW WHEN (NEW.queue IS NOT NULL AND NEW.state IN ('finished', 'broken'))
  EXECUTE FUNCTION app.announce_work();
