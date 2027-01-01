-- Deleting the record of a person deletes what agents had looked up in it. Runs as parlix_owner.
--
-- What each one had in front never changes (0021), and the server still has no grant to change it. This is the
-- only exception, and it is good for nothing else: it only erases, always with the same words, in the company
-- of the transaction and for somebody who has no record there any more. What an agent asked for or left done in
-- its own words is not touched, although it had looked them up: it is part of the task, which still says it, and
-- whoever is at it would be left without knowing what to do. The title stays, and so does what the
-- piece was made from, which is what keeps it closed.
CREATE FUNCTION app.forget_person(gone uuid) RETURNS SETOF uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  company uuid := app.current_org();
BEGIN
  IF company IS NULL THEN
    RAISE EXCEPTION 'forget_person needs a company: call it inside withOrg'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (SELECT FROM public.person WHERE org_id = company AND id = gone) THEN
    RAISE EXCEPTION 'forget_person is only for somebody who has no record any more'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    WITH erased AS (
      UPDATE public.step_context_part
      SET part = jsonb_set(part, '{text}', '"Se borró con la ficha de una persona."')
      WHERE org_id = company
        AND part ->> 'kind' NOT IN ('task', 'previous')
        AND data_used @> jsonb_build_array(jsonb_build_object('kind', 'person', 'id', gone))
      RETURNING step_id
    )
    SELECT DISTINCT step_id FROM erased;
END $$;
REVOKE ALL ON FUNCTION app.forget_person FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.forget_person TO parlix_app;
