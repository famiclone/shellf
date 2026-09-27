-- Wishlist kind: items you plan to buy (no ROM / emulator features).

INSERT OR IGNORE INTO kinds (slug, name, is_system, features) VALUES
  ('wishlist', 'Wishlist', 1, '{}');

UPDATE kinds SET name = 'Wishlist', is_system = 1, features = '{}'
WHERE slug = 'wishlist';

-- Default wishlist group for new / existing installs
INSERT OR IGNORE INTO groups (name, slug, kind_id, emulator_core)
SELECT 'Wishlist', 'wishlist', id, NULL FROM kinds WHERE slug = 'wishlist';
