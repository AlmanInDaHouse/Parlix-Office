-- What the screens of work could not tell (spec 205). Runs as parlix_owner.

-- Which limit stopped a step for money, as data: the words of its summary do not say whether more money for the
-- task is enough.
ALTER TABLE task_step
  ADD COLUMN budget_stop jsonb CHECK (jsonb_typeof(budget_stop) = 'object'),
  -- It goes away with the stop: of a step that has gone on, it would say what is not true any more.
  ADD CONSTRAINT task_step_says_why_while_stopped CHECK (
    budget_stop IS NULL OR coalesce(stopped = 'budget_stopped', false)
  );
GRANT UPDATE (budget_stop) ON task_step TO parlix_app;

-- The documents that the prices of an offer are in, for whoever checks it to open them. Without a key on purpose:
-- one of them can be deleted, and the offer is still what it was.
ALTER TABLE document
  ADD COLUMN source_ids uuid[] NOT NULL DEFAULT '{}',
  -- What comes out of a task is opened by whoever asked for it. What agents consult is not theirs to open.
  ADD CONSTRAINT document_of_a_task_is_an_offer CHECK (task_id IS NULL OR kind = 'offer');
