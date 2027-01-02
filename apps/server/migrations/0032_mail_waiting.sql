-- Which mails on their way out wait for a person, as it was last told with `mail.changed` (spec 302). Whether one waits
-- comes out of several tables, which several people can be changing at once: comparing it with this is how it is told
-- once when it begins and once when it ends. Runs as parlix_owner.

-- Without when: with the event of the end, it would say how long a person took (section 12 of the brief).
CREATE TABLE mail_waiting (
  org_id uuid NOT NULL DEFAULT app.current_org() REFERENCES auth.organization (id),
  outbox_id uuid NOT NULL,
  -- What for. If it is for something else, it is told again.
  why text NOT NULL,
  PRIMARY KEY (org_id, outbox_id),
  FOREIGN KEY (org_id, outbox_id) REFERENCES outbox (org_id, id) ON DELETE CASCADE
);
SELECT app.isolate('mail_waiting', 'SELECT, INSERT, UPDATE, DELETE');

-- For whoever has to look at how everything is before saying it. From here to the end of its transaction nobody else
-- writes an event of this company, and what the one before had changed can be seen.
CREATE FUNCTION app.hold_events() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  company uuid := app.current_org();
BEGIN
  IF company IS NULL THEN
    RAISE EXCEPTION 'hold_events needs a company: call it inside withOrg'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.event_counter AS counter (org_id, last_seq) VALUES (company, 0)
    ON CONFLICT (org_id) DO UPDATE SET last_seq = counter.last_seq;
END $$;
REVOKE ALL ON FUNCTION app.hold_events FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.hold_events TO parlix_app;
