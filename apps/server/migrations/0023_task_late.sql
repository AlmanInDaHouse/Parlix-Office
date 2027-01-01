-- Past the time that its turn should take, with somebody at it (spec 203). Whoever looks after them writes it,
-- because it is about the clock: nobody else could tell when it began to be so.

ALTER TABLE task_step ADD COLUMN late boolean NOT NULL DEFAULT false;
GRANT UPDATE (late) ON task_step TO parlix_app;
