-- Sending what waits in the two outboxes (ADR 003, spec 102).
--
-- A message is tried until it leaves or until there is no point in going on. Its row says at every moment
-- how it is, and that it is being sent is written before sending it: whoever finds one like that, without
-- being the one who sends it, knows that it was cut half way.

ALTER TABLE outbox
  -- The approved action that it carries out. None, when it does not come from any, like an invitation.
  ADD COLUMN action_id uuid,
  -- They also number each try, so that one that ends late does not write over the next one.
  ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  -- For people: why it failed, why nobody can tell or what it is waiting for.
  ADD COLUMN detail text CHECK (length(detail) BETWEEN 1 AND 500),
  ADD COLUMN not_before timestamptz,
  ADD COLUMN attempted_at timestamptz,
  ADD COLUMN sent_at timestamptz,
  ADD CONSTRAINT outbox_sent_says_when CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  ADD CONSTRAINT outbox_trouble_says_why
    CHECK (status NOT IN ('failed', 'doubtful') OR detail IS NOT NULL);

ALTER TABLE auth.outbox
  ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  ADD COLUMN detail text CHECK (length(detail) BETWEEN 1 AND 500),
  ADD COLUMN not_before timestamptz,
  ADD COLUMN attempted_at timestamptz,
  ADD COLUMN sent_at timestamptz,
  ADD CONSTRAINT outbox_sent_says_when CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  ADD CONSTRAINT outbox_trouble_says_why
    CHECK (status NOT IN ('failed', 'doubtful') OR detail IS NOT NULL);

-- What leaves is what was written, and a person may have approved exactly that. So from then on nobody changes
-- what it says, whom it is for or which action it comes from: only how it is going.
REVOKE UPDATE ON outbox FROM parlix_app;
GRANT UPDATE (status, attempts, detail, not_before, attempted_at, sent_at) ON outbox TO parlix_app;

-- Only what is still to do, which is next to nothing: the rest never comes back.
CREATE INDEX outbox_to_do ON outbox (org_id, created_at) WHERE status IN ('pending', 'sending');
CREATE INDEX outbox_to_do ON auth.outbox (created_at) WHERE status IN ('pending', 'sending');

-- The link of an account gives it to whoever reads it. Once there is nothing else to do with its mail, all
-- that is left is whom it was for and what it was about.
CREATE FUNCTION app.forget_text() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.message := NEW.message || '{"text": "", "html": ""}';
  RETURN NEW;
END $$;
CREATE TRIGGER forget_text BEFORE UPDATE OF status ON auth.outbox
  FOR EACH ROW WHEN (NEW.status NOT IN ('pending', 'sending')) EXECUTE FUNCTION app.forget_text();

-- Says also what there is to look at: the flows of a company or what it sends. Without a company, it is
-- the mail of the accounts.
CREATE OR REPLACE FUNCTION app.announce_work() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_notify('work', json_build_object(
    'table', TG_TABLE_NAME, 'orgId', to_jsonb(NEW) -> 'org_id')::text);
  RETURN NULL;
END $$;
CREATE TRIGGER announce AFTER INSERT OR UPDATE OF status ON outbox
  FOR EACH ROW WHEN (NEW.status = 'pending') EXECUTE FUNCTION app.announce_work();
CREATE TRIGGER announce AFTER INSERT OR UPDATE OF status ON auth.outbox
  FOR EACH ROW WHEN (NEW.status = 'pending') EXECUTE FUNCTION app.announce_work();

-- The mail of the accounts is sent with the role of the worker. That of the server cannot even read it: a
-- mistake in the API must not give anybody a link to come in with.
GRANT SELECT (id, message, status, attempts, not_before, attempted_at, created_at),
  UPDATE (status, attempts, detail, not_before, attempted_at, sent_at)
  ON auth.outbox TO parlix_worker;
