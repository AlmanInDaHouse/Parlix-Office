-- A person can say that something leaves although whoever asked for it is not in the company any more, or that it is
-- sent again although nobody knows whether it got there (spec 302). It stays written: the first is what lets it leave,
-- and with the second, whoever sends it asks first whether it is there.
ALTER TABLE outbox ADD COLUMN insisted boolean NOT NULL DEFAULT false;
GRANT UPDATE (insisted) ON outbox TO parlix_app;
