-- The first migration: the database starts empty.
--
-- How to add the next one: create db/migrations/0002_<what>.sql (the next
-- number, four digits, then a short name). scripts/migrate.mjs applies every
-- file in name order, each in its own transaction, once: a file that was
-- applied is never run again, so never edit one; add a new file instead.
SELECT 1;
