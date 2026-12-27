-- UstaWork Vega: single-tenant restaurant QR menu & table ordering schema

CREATE TABLE IF NOT EXISTS staff_users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'kitchen')),
  password_hash TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff_sessions (
  id SERIAL PRIMARY KEY,
  staff_user_id INTEGER NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_sessions_user ON staff_sessions(staff_user_id);
CREATE INDEX IF NOT EXISTS idx_staff_sessions_expires ON staff_sessions(expires_at);

CREATE TABLE IF NOT EXISTS login_audit (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  staff_user_id INTEGER REFERENCES staff_users(id) ON DELETE SET NULL,
  success BOOLEAN NOT NULL,
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_login_audit_created ON login_audit(created_at DESC);

CREATE TABLE IF NOT EXISTS restaurant_tables (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  label_en TEXT NOT NULL,
  label_tr TEXT NOT NULL,
  seats INTEGER NOT NULL CHECK (seats > 0 AND seats <= 50),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS menu_categories (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  name_tr TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_menu_categories_sort ON menu_categories(sort_order, id);

CREATE TABLE IF NOT EXISTS menu_items (
  id SERIAL PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES menu_categories(id) ON DELETE RESTRICT,
  slug TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  name_tr TEXT NOT NULL,
  description_en TEXT NOT NULL DEFAULT '',
  description_tr TEXT NOT NULL DEFAULT '',
  price_kurus INTEGER NOT NULL CHECK (price_kurus > 0),
  photo_url TEXT NOT NULL DEFAULT '',
  dietary_tags TEXT[] NOT NULL DEFAULT '{}',
  allergens TEXT[] NOT NULL DEFAULT '{}',
  available BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_menu_items_category_sort ON menu_items(category_id, sort_order, id);

CREATE TABLE IF NOT EXISTS menu_modifiers (
  id SERIAL PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  name_en TEXT NOT NULL,
  name_tr TEXT NOT NULL,
  price_kurus INTEGER NOT NULL CHECK (price_kurus >= 0),
  is_default BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_menu_modifiers_item ON menu_modifiers(item_id, id);

CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  table_id INTEGER NOT NULL REFERENCES restaurant_tables(id) ON DELETE RESTRICT,
  table_code TEXT NOT NULL,
  table_label_en TEXT NOT NULL,
  table_label_tr TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'preparing', 'ready', 'served', 'cancelled')),
  total_kurus INTEGER NOT NULL CHECK (total_kurus > 0),
  notes TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_table_created ON orders(table_id, created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE RESTRICT,
  name_en TEXT NOT NULL,
  name_tr TEXT NOT NULL,
  unit_price_kurus INTEGER NOT NULL CHECK (unit_price_kurus > 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  modifiers JSONB NOT NULL DEFAULT '[]'::jsonb,
  line_total_kurus INTEGER NOT NULL CHECK (line_total_kurus > 0)
);

CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_menu_item ON order_items(menu_item_id);

CREATE TABLE IF NOT EXISTS waiter_calls (
  id SERIAL PRIMARY KEY,
  table_id INTEGER NOT NULL REFERENCES restaurant_tables(id) ON DELETE RESTRICT,
  table_code TEXT NOT NULL,
  table_label_en TEXT NOT NULL,
  table_label_tr TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('waiter', 'bill')),
  status TEXT NOT NULL CHECK (status IN ('open', 'acknowledged', 'resolved')),
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_waiter_calls_status_created ON waiter_calls(status, created_at DESC);
