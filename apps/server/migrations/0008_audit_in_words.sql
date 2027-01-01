-- The log is read by people, so each entry keeps its words: what was done and with what. They are written
-- when it happens, with the names that everything had then, and stay as they were. `data` goes on having
-- the same for machines, and never leaves the server.

ALTER TABLE audit_log
  ADD COLUMN topic text NOT NULL DEFAULT '',
  ADD COLUMN text text NOT NULL DEFAULT '',
  ADD COLUMN details jsonb NOT NULL DEFAULT '[]',
  -- No foreign key on purpose, as with the department: the log outlives the task.
  ADD COLUMN task_id uuid;

-- What was already there. Nobody can update a row of this table, not even its owner, and this is not an
-- update: it changes what the columns are, and says what each one is worth from then on.
ALTER TABLE audit_log
  ALTER COLUMN topic DROP DEFAULT,
  ALTER COLUMN text DROP DEFAULT,
  ALTER COLUMN details DROP DEFAULT;
ALTER TABLE audit_log
  ALTER COLUMN topic TYPE text USING CASE split_part(action, '.', 1)
    WHEN 'organization' THEN 'access'
    WHEN 'invitation' THEN 'access'
    WHEN 'member' THEN 'access'
    WHEN 'plan' THEN 'office'
    WHEN 'document' THEN 'documents'
    WHEN 'offer' THEN 'documents'
    ELSE 'agents'
  END,
  ALTER COLUMN text TYPE text USING CASE action
    WHEN 'organization.created' THEN 'ha creado la empresa'
    WHEN 'invitation.created' THEN 'ha enviado una invitación a'
    WHEN 'invitation.cancelled' THEN 'ha anulado la invitación a'
    WHEN 'invitation.accepted' THEN 'ha aceptado la invitación a'
    WHEN 'member.updated' THEN 'ha cambiado el acceso de'
    WHEN 'member.removed' THEN 'ha quitado el acceso a'
    WHEN 'plan.saved' THEN 'ha guardado la planta'
    WHEN 'document.uploaded' THEN 'ha subido el documento'
    WHEN 'document.updated' THEN 'ha cambiado los datos del documento'
    WHEN 'document.deleted' THEN 'ha borrado el documento'
    WHEN 'offer.prepared' THEN 'ha preparado la oferta'
    WHEN 'agent.created' THEN 'ha creado el agente'
    WHEN 'agent.updated' THEN 'ha cambiado el agente'
    WHEN 'agent.deleted' THEN 'ha borrado el agente'
    WHEN 'agents.halted' THEN 'ha parado'
    WHEN 'agents.resumed' THEN 'ha vuelto a poner en marcha'
    WHEN 'policy.updated' THEN 'ha cambiado los límites de'
    ELSE 'ha hecho un cambio en'
  END || ' «' || coalesce(subject ->> 'label', '') || '»';
ALTER TABLE audit_log
  ADD CHECK (topic IN ('access', 'people', 'office', 'agents', 'documents', 'work', 'mail', 'devices')),
  ADD CHECK (text <> ''),
  ADD CHECK (jsonb_typeof(details) = 'array');

-- A manager reads the entries of their departments, and a task is read on its own.
CREATE INDEX audit_log_department ON audit_log (org_id, department_id, at DESC, id DESC)
  WHERE department_id IS NOT NULL;
CREATE INDEX audit_log_task ON audit_log (org_id, task_id, at DESC, id DESC) WHERE task_id IS NOT NULL;
