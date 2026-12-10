-- PINs managed from the admin page (ADR-021).
-- Only a keyed hash of each PIN is stored. Revoking sets revoked_at; rows are
-- never deleted, so the list doubles as an audit trail.

CREATE TABLE access_pins (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  role       TEXT    NOT NULL CHECK (role IN ('cashier', 'admin')),
  label      TEXT    NOT NULL,
  -- base64url HMAC-SHA256 of the PIN, keyed with SESSION_SECRET.
  pin_hash   TEXT    NOT NULL,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by TEXT    NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT
);

-- An active PIN must be unique across both roles, so a PIN identifies one role.
CREATE UNIQUE INDEX idx_access_pins_active_hash ON access_pins (pin_hash) WHERE revoked_at IS NULL;
