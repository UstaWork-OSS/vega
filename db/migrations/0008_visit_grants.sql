-- Earlier seeds created these two accounts with publicly known passwords.
-- Disable them and end their sessions; the rows stay for the audit history.
UPDATE staff_users
SET active = FALSE, updated_at = NOW()
WHERE LOWER(email) IN ('admin@vega.local', 'kitchen@vega.local') AND active;

DELETE FROM staff_sessions s
USING staff_users u
WHERE s.staff_user_id = u.id
  AND LOWER(u.email) IN ('admin@vega.local', 'kitchen@vega.local');

-- A party's stay at a table, from staff opening it until it is released.
-- Visits go with their table, so a table without orders can still be deleted.
CREATE TABLE table_visits (
  id SERIAL PRIMARY KEY,
  table_id INTEGER NOT NULL REFERENCES restaurant_tables(id) ON DELETE CASCADE,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  -- Lets an order prove that its visit belongs to its own table.
  UNIQUE (id, table_id)
);

CREATE INDEX idx_table_visits_table ON table_visits(table_id);
CREATE UNIQUE INDEX idx_table_visits_one_open
  ON table_visits(table_id) WHERE ended_at IS NULL;

-- The short code staff hand out. Only its keyed hash is stored, and a visit
-- has at most one code that is not revoked.
CREATE TABLE visit_codes (
  id SERIAL PRIMARY KEY,
  visit_id INTEGER NOT NULL REFERENCES table_visits(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_visit_codes_visit ON visit_codes(visit_id);
CREATE UNIQUE INDEX idx_visit_codes_one_current
  ON visit_codes(visit_id) WHERE revoked_at IS NULL;

-- One browser's right to order and call during a visit. Only the hash of its
-- token is stored.
CREATE TABLE visit_grants (
  id SERIAL PRIMARY KEY,
  visit_id INTEGER NOT NULL REFERENCES table_visits(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_visit_grants_visit ON visit_grants(visit_id);

-- Orders placed before visits existed, and seeded ones, have no visit.
ALTER TABLE orders ADD COLUMN visit_id INTEGER;
ALTER TABLE orders
  ADD CONSTRAINT orders_visit_of_table_fkey
  FOREIGN KEY (visit_id, table_id) REFERENCES table_visits(id, table_id);

CREATE INDEX idx_orders_visit ON orders(visit_id) WHERE visit_id IS NOT NULL;
