-- Mail with clients: the address they write to, their threads and what each one says (spec 302). Runs as
-- parlix_owner.

-- Where clients write to and who reads it. One for each company.
CREATE TABLE mailbox (
  org_id uuid PRIMARY KEY DEFAULT app.current_org() REFERENCES auth.organization (id),
  -- As it is compared. It is ours, so it has no letters but those of any keyboard.
  address text NOT NULL CHECK (address = lower(address) AND length(address) BETWEEN 3 AND 320),
  -- Without a key on purpose: if it is deleted, mail still comes in, and somebody gets to know that nobody reads it.
  agent_id uuid NOT NULL,
  -- Where that agent was when somebody chose it, for when it is not there any more.
  department_id uuid,
  -- Nothing from before comes in. Otherwise, making the database again would bring all the old mail back.
  since timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org_id, department_id) REFERENCES department (org_id, id)
    ON DELETE SET NULL (department_id)
);
-- Of a single company, whichever it is: two of them would read what is for one.
CREATE UNIQUE INDEX mailbox_address ON mailbox (address);
SELECT app.isolate('mailbox', 'SELECT, INSERT');
GRANT UPDATE (address, agent_id, department_id, since) ON mailbox TO parlix_app;

-- What a client and the company write to each other about something. It is with one address and no other, and that is
-- what makes an answer go to whoever wrote.
CREATE TABLE mail_thread (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  -- In lower case, as it is compared. Whole, unless it is too long to be one.
  client_email text NOT NULL CHECK (length(client_email) BETWEEN 1 AND 320),
  -- As they wrote it, and however long it is.
  client_name text,
  subject text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- From when its answers are counted, if a person has said that it goes on after there were too many.
  counted_from timestamptz,
  UNIQUE (org_id, id)
);
CREATE INDEX mail_thread_of_client ON mail_thread (org_id, client_email);
SELECT app.isolate('mail_thread', 'SELECT, INSERT');
GRANT UPDATE (counted_from) ON mail_thread TO parlix_app;

-- Who can read it: whoever reads the work of any of these. First that of the agent that gets it, and then those that
-- its tasks go through. It only grows, like `task_department`.
CREATE TABLE mail_thread_department (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  thread_id uuid NOT NULL,
  department_id uuid NOT NULL,
  -- It says which one came first, and not when.
  place bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (org_id, thread_id, department_id),
  FOREIGN KEY (org_id, thread_id) REFERENCES mail_thread (org_id, id),
  FOREIGN KEY (org_id, department_id) REFERENCES department (org_id, id) ON DELETE CASCADE
);
CREATE INDEX mail_thread_department_of ON mail_thread_department (org_id, department_id);
SELECT app.isolate('mail_thread_department', 'SELECT, INSERT');

ALTER TABLE outbox ADD UNIQUE (org_id, id);

CREATE TABLE mail_message (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  thread_id uuid NOT NULL,
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  -- Its `Message-ID`, without the `<>`: what the next one says that it answers. With a top so that it fits in an
  -- index, because whoever writes puts there whatever they like.
  message_id text NOT NULL CHECK (length(message_id) BETWEEN 1 AND 250),
  -- When it got here, or when it was left for the outbox to send it.
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- To the letter, also what a name or a subject of a thousand letters says.
  subject text NOT NULL,
  text text NOT NULL,

  -- What comes in ---------------------------------------------------------------------------------
  from_email text,
  from_name text,
  -- Their names. Nobody has opened them, and they are not here.
  attachments jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(attachments) = 'array'),
  -- What a person should know before reading it.
  warnings jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(warnings) = 'array'),
  -- For people: why nobody is going to answer it. It gives rise to no task.
  unanswered text CHECK (length(unanswered) BETWEEN 1 AND 500),
  -- For people: why it could not be opened, and so nobody can read it.
  problem text CHECK (length(problem) BETWEEN 1 AND 500),
  -- What everybody gets instead of what it says. Null while nobody has read it.
  reading jsonb,

  -- What leaves -----------------------------------------------------------------------------------
  -- Who wrote it, as it was called. Without a key on purpose, like everything that says what an agent did.
  agent_id uuid,
  agent_name text,
  action_id uuid,
  -- Nobody had to let it: what that agent may do by itself was enough.
  by_itself boolean,
  outbox_id uuid,

  -- The work that it gives rise to or, when it leaves, that it comes out of.
  task_id uuid,

  UNIQUE (org_id, id),
  -- The same one twice is one message. With who wrote it in the key: an id that somebody else has made up does not
  -- keep out the one that was going to come.
  UNIQUE (org_id, message_id, from_email),
  UNIQUE (org_id, outbox_id),
  FOREIGN KEY (org_id, thread_id) REFERENCES mail_thread (org_id, id),
  FOREIGN KEY (org_id, task_id) REFERENCES task (org_id, id),
  FOREIGN KEY (org_id, action_id) REFERENCES action (org_id, id),
  FOREIGN KEY (org_id, outbox_id) REFERENCES outbox (org_id, id),
  CONSTRAINT mail_message_comes_in_or_leaves CHECK (
    CASE direction
      WHEN 'in' THEN from_email IS NOT NULL
        AND num_nonnulls(agent_id, agent_name, action_id, by_itself, outbox_id) = 0
        -- Either somebody answers it, and that is work, or it says why not.
        AND (task_id IS NULL) = (unanswered IS NOT NULL)
      ELSE num_nulls(agent_id, agent_name, action_id, by_itself, outbox_id, task_id) = 0
        AND num_nonnulls(from_email, from_name, unanswered, problem, reading) = 0
    END
  )
);
CREATE INDEX mail_message_of_thread ON mail_message (org_id, thread_id, at);
CREATE INDEX mail_message_of_task ON mail_message (org_id, task_id, at) WHERE task_id IS NOT NULL;
-- What somebody wrote never changes. All that can be added is what came out of reading it.
SELECT app.isolate('mail_message', 'SELECT, INSERT');
GRANT UPDATE (reading) ON mail_message TO parlix_app;

-- The work that a mail gives rise to -----------------------------------------------------------------

-- The thread it came out of. None, when it was not a mail.
ALTER TABLE task
  ADD COLUMN thread_id uuid,
  ADD FOREIGN KEY (org_id, thread_id) REFERENCES mail_thread (org_id, id),
  ADD CONSTRAINT task_of_a_thread_came_by_mail CHECK (thread_id IS NULL OR origin = 'mail');
-- What a client says next goes to the task that is open, so there is never more than one.
CREATE UNIQUE INDEX task_open_of_thread ON task (org_id, thread_id)
  WHERE thread_id IS NOT NULL AND closed_at IS NULL;

-- Before handing anything out, whoever reads the address reads the mail and answers it. Neither is in any plan.
ALTER TABLE task_step
  ADD COLUMN mail_id uuid,
  ADD COLUMN mail_part text CHECK (mail_part IN ('read', 'reply')),
  ADD FOREIGN KEY (org_id, mail_id) REFERENCES mail_message (org_id, id),
  ADD CONSTRAINT task_step_says_what_it_does_with_a_mail CHECK (
    (mail_id IS NULL) = (mail_part IS NULL)
    AND (mail_part IS NULL OR (kind = 'work' AND plan_step_id IS NULL))
  );
