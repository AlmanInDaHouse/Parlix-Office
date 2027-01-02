-- The thread in which an action answers somebody from outside (spec 302). One client can have written in two, and they
-- are two answers: whoever asks for a second one only takes the place of the first in the same thread. What the model
-- wrote is in `args`, which may be the same thread in other letters; this is what code found with it.
-- Runs as parlix_owner.

-- Null when it answers nobody, and in the ones from before, of which it is not known. Nobody can change it afterwards:
-- the application may only update the columns that 0025 says.
ALTER TABLE action ADD COLUMN answering text;
