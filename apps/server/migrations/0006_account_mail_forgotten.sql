-- The mail of an account says who asked for a link and when. It is kept for as long as the link is good, and
-- until now nobody could delete it (section 12 of the brief).

GRANT DELETE ON auth.outbox TO parlix_auth;
