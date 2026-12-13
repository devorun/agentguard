-- AgentGuard evidence log (D1 "agentguard-evidence").
-- No raw provider responses: decision, rule results (id + result + derived value) and follow-up measurements only.

CREATE TABLE IF NOT EXISTS decisions (
  id                       INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at               TEXT    NOT NULL,                  -- ISO-8601 UTC
  mint                     TEXT    NOT NULL,
  pool_address             TEXT    NOT NULL,                  -- pool Mallory picked (new_pools / trending_pools)
  source                   TEXT    NOT NULL CHECK (source IN ('new', 'trending')),
  amount_usd               REAL    NOT NULL,
  decision                 TEXT    NOT NULL CHECK (decision IN ('ALLOW', 'MANUAL_CONFIRM', 'BLOCK')),
  rules_json               TEXT    NOT NULL,                  -- [{ id, result, value }]
  action                   TEXT    NOT NULL CHECK (action IN ('proceed', 'aborted', 'awaiting_human')),
  policy_version           TEXT    NOT NULL,
  engine_version           TEXT    NOT NULL,
  reserve_usd_at_decision  REAL,                              -- null = unknown, never 0
  rt_loss_pct_at_decision  REAL,                              -- null = round trip unavailable
  token_amount_at_decision TEXT                               -- buy quote outAmount (base units); used only if a follow-up buy has no route
);
CREATE UNIQUE INDEX IF NOT EXISTS decisions_mint ON decisions (mint);
CREATE INDEX IF NOT EXISTS decisions_created ON decisions (created_at);

CREATE TABLE IF NOT EXISTS followups (
  decision_id  INTEGER NOT NULL REFERENCES decisions (id),
  horizon_h    INTEGER NOT NULL CHECK (horizon_h IN (6, 24, 48)),
  measured_at  TEXT    NOT NULL,
  reserve_usd  REAL,
  sell_route   INTEGER CHECK (sell_route IN (0, 1)),          -- null = not determinable (timeout / 429 / 5xx)
  rt_loss_pct  REAL,
  collapsed    INTEGER CHECK (collapsed IN (0, 1)),           -- null = not measurable (never counted as collapsed)
  status       TEXT    NOT NULL CHECK (status IN ('ok', 'unavailable')),
  PRIMARY KEY (decision_id, horizon_h)
);
