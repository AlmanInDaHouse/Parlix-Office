-- What is waiting to be sent says which action it comes from, and whoever holds it back or takes it away looks for
-- it there (spec 301). So that action has to exist, and be of the same company: one that nobody could find would
-- leave as if nobody had stopped it. `outbox_of_action` is already its index.
ALTER TABLE outbox
  ADD CONSTRAINT outbox_comes_from_an_action
  FOREIGN KEY (org_id, action_id) REFERENCES action (org_id, id);
