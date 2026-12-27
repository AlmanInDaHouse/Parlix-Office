-- Accounts (Better Auth and its organization plugin), who runs each department and what goes out.
--
-- The tables in `auth` have no org_id: a person signs in before belonging to any company. That is why
-- the server's role gets nothing on them, not even SELECT. test/db/accounts-isolation.test.ts checks it
-- table by table, including the ones somebody adds later.

CREATE TABLE auth."user" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  email_verified boolean NOT NULL DEFAULT false,
  image text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Better Auth wants the two columns about the device. They stay empty: where someone signs in from and
-- with what is nobody's business (section 12 of the brief).
CREATE TABLE auth.session (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES auth."user" (id) ON DELETE CASCADE,
  active_organization_id uuid,
  ip_address text CHECK (ip_address IS NULL),
  user_agent text CHECK (user_agent IS NULL),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX session_by_user ON auth.session (user_id);

CREATE TABLE auth.account (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth."user" (id) ON DELETE CASCADE,
  provider_id text NOT NULL,
  account_id text NOT NULL,
  password text,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, account_id)
);
CREATE INDEX account_by_user ON auth.account (user_id);

CREATE TABLE auth.verification (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier text NOT NULL,
  value text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verification_by_identifier ON auth.verification (identifier);

-- What whoever opens a mail chooses a password with, for a new account or for the one that address has.
-- Only a hash of it is kept: reading this table is not enough to use one. What somebody typed when they
-- asked for it is not here either, because they may not be the owner of the address.
CREATE TABLE auth.account_link (
  token_hash text PRIMARY KEY,
  email text NOT NULL CHECK (email = lower(email)),
  -- The page of ours to go on to afterwards.
  next text CHECK (next LIKE '/%'),
  expires_at timestamptz NOT NULL
);
CREATE INDEX account_link_by_email ON auth.account_link (email);

-- How many times something has been tried lately: signing in, asking for a mail, creating a company.
-- Keys are keyed hashes and rows are useful for hours at most: this is a lock on the door, not a record
-- of who comes in.
CREATE TABLE auth.attempt (
  key text PRIMARY KEY,
  count integer NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE auth.member (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES auth.organization (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth."user" (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'manager', 'employee', 'auditor')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id)
);
CREATE INDEX member_by_user ON auth.member (user_id);

-- Nobody is invited as an owner: an owner names another one among the people already inside.
CREATE TABLE auth.invitation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES auth.organization (id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(email)),
  role text NOT NULL CHECK (role IN ('admin', 'manager', 'employee', 'auditor')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'rejected', 'canceled')),
  inviter_id uuid NOT NULL REFERENCES auth."user" (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id)
);
CREATE INDEX invitation_recent ON auth.invitation (organization_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE
  ON auth."user", auth.session, auth.account, auth.verification, auth.account_link, auth.attempt,
     auth.member, auth.invitation
  TO parlix_auth;

-- What goes out -----------------------------------------------------------------------------------
-- ADR 003: written in the transaction of the action that causes it, and sent later by another step.
-- `doubtful` is a message that may or may not have left when the process died: a person decides.
-- `discarded`, one that a person decided not to send.

CREATE TABLE outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 200),
  message jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'doubtful', 'discarded')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id, idempotency_key)
);
SELECT app.isolate('outbox', 'SELECT, INSERT, UPDATE');

-- The same, for the mail of an account that has no company yet: the link to choose its password.
CREATE TABLE auth.outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 1 AND 200),
  message jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'doubtful', 'discarded')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
GRANT SELECT, INSERT, UPDATE ON auth.outbox TO parlix_auth;

-- Permissions by department -----------------------------------------------------------------------
-- The server's role reads them and cannot write them: no mistake in a business module can turn
-- somebody into a manager. The keys towards auth.member make leaving the company enough to lose them.

CREATE TABLE department_manager (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  department_id uuid NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (org_id, user_id, department_id),
  FOREIGN KEY (org_id, department_id) REFERENCES department (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES auth.member (organization_id, user_id) ON DELETE CASCADE
);
CREATE INDEX department_manager_by_department ON department_manager (org_id, department_id);
SELECT app.isolate('department_manager', 'SELECT');

-- What an invitation gives when it is accepted: a department to run or a record to link, one per row.
CREATE TABLE invitation_scope (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  invitation_id uuid NOT NULL,
  department_id uuid,
  person_id uuid,
  CONSTRAINT invitation_scope_is_one_thing CHECK (num_nonnulls(department_id, person_id) = 1),
  UNIQUE (org_id, invitation_id, department_id),
  UNIQUE (org_id, invitation_id, person_id),
  FOREIGN KEY (org_id, invitation_id)
    REFERENCES auth.invitation (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, department_id) REFERENCES department (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, person_id) REFERENCES person (org_id, id) ON DELETE CASCADE
);
SELECT app.isolate('invitation_scope', 'SELECT');

-- A record can only be linked to an account of its own company, and is free again when that leaves.
ALTER TABLE person ADD CONSTRAINT person_account
  FOREIGN KEY (org_id, user_id) REFERENCES auth.member (organization_id, user_id)
  ON DELETE SET NULL (user_id);

-- The accounts role inside a company --------------------------------------------------------------
-- Creating a company, accepting an invitation or removing someone changes accounts and business at
-- once. To keep it in one transaction, the accounts role gets just this, and always under RLS.

GRANT USAGE ON SCHEMA app, public TO parlix_auth;

-- The accounts have to be looked up across companies: that is how a session finds the ones it belongs
-- to. But once a company is fixed, a query that forgets to filter only finds that one.
ALTER TABLE auth.member ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_company ON auth.member TO parlix_auth
  USING (app.current_org() IS NULL OR organization_id = app.current_org())
  WITH CHECK (app.current_org() IS NULL OR organization_id = app.current_org());
ALTER TABLE auth.invitation ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_company ON auth.invitation TO parlix_auth
  USING (app.current_org() IS NULL OR organization_id = app.current_org())
  WITH CHECK (app.current_org() IS NULL OR organization_id = app.current_org());
ALTER POLICY accounts ON auth.organization
  USING (app.current_org() IS NULL OR id = app.current_org())
  WITH CHECK (app.current_org() IS NULL OR id = app.current_org());

GRANT SELECT ON department TO parlix_auth;
GRANT SELECT (id, org_id, name, department_id, user_id), UPDATE (user_id, updated_at)
  ON person TO parlix_auth;
GRANT SELECT, INSERT, DELETE ON department_manager TO parlix_auth;
GRANT SELECT, INSERT ON invitation_scope, outbox TO parlix_auth;
GRANT INSERT ON agent, agent_state, audit_log TO parlix_auth;
