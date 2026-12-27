-- Documents of each department and what is searched in them (spec 202). Runs as parlix_owner.

-- The original is a file, and here is only its name. There is never a row without its file: the file
-- is kept first, and deleted last.
CREATE TABLE document (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  -- Null: the agents of every department read it. That is why a department with documents cannot be
  -- deleted, and why its documents are never left without one: it would show them to everybody.
  department_id uuid,
  -- 'offer': an agent prepared it for a client. 'reference': what agents look things up in.
  kind text NOT NULL CHECK (kind IN ('reference', 'offer')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  format text NOT NULL
    CHECK (format IN ('text/markdown', 'text/plain', 'text/csv', 'application/pdf')),
  sensitivity text NOT NULL CHECK (sensitivity IN ('public', 'internal', 'sensitive')),
  -- False when somebody outside the company wrote it, or something it was written from.
  trusted boolean NOT NULL,
  file_id uuid NOT NULL,
  characters integer NOT NULL CHECK (characters > 0),
  title_search tsvector NOT NULL,
  created_by jsonb NOT NULL,
  -- The task it came out of. Its key arrives with the tasks (spec 203).
  task_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, file_id),
  FOREIGN KEY (org_id, department_id) REFERENCES department (org_id, id)
);
CREATE INDEX document_department ON document (org_id, department_id);
SELECT app.isolate('document');

-- The text, cut into passages. One after another, in order, they are the whole document.
--
-- There is no GIN index on `search` on purpose: row level security goes before `@@`, which is not
-- leakproof, and Postgres never uses it (checked with EXPLAIN as parlix_app). Going through all the
-- passages of a company with 13 000 of them takes between 0.1 and 0.3 seconds.
CREATE TABLE document_passage (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  document_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  part integer NOT NULL CHECK (part >= 1),
  -- What goes before the text when it is read alone: its titles and the header of its table.
  context text NOT NULL,
  text text NOT NULL,
  search tsvector NOT NULL,
  PRIMARY KEY (org_id, document_id, position),
  FOREIGN KEY (org_id, document_id) REFERENCES document (org_id, id) ON DELETE CASCADE
);
-- They are written once, with their document, and go with it.
SELECT app.isolate('document_passage', 'SELECT, INSERT, DELETE');
