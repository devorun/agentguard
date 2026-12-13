-- Decision Receipts (Prompt 6, TASARIM §6.1). receipt_json = canonical JSON (derived values only, no provider payloads),
-- receipt_hash = its SHA-256 hex, published in a Solana devnet memo. Decisions stored before Prompt 6 have no receipt (NULLs).

ALTER TABLE decisions ADD COLUMN receipt_hash TEXT;
ALTER TABLE decisions ADD COLUMN receipt_json TEXT;
ALTER TABLE decisions ADD COLUMN memo_signature TEXT;                -- devnet transaction signature (base58)
ALTER TABLE decisions ADD COLUMN memo_status TEXT CHECK (memo_status IN ('pending', 'confirmed', 'failed'));
ALTER TABLE decisions ADD COLUMN memo_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE decisions ADD COLUMN memo_valid_until TEXT;              -- last valid block height of the sent transaction
ALTER TABLE decisions ADD COLUMN receipt_cycle TEXT;                 -- memo cycle id, e.g. 20261213T1200Z
CREATE INDEX IF NOT EXISTS decisions_memo_pending ON decisions (memo_status) WHERE memo_status = 'pending';

-- Opt-in receipts for POST /check and MCP agentguard_check (receipt: true). One single-hash memo each.
CREATE TABLE IF NOT EXISTS check_receipts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at       TEXT    NOT NULL,
  ip_hash          TEXT    NOT NULL,                               -- truncated SHA-256 of the caller IP; quota only, never returned
  mint             TEXT    NOT NULL,
  decision         TEXT    NOT NULL CHECK (decision IN ('ALLOW', 'MANUAL_CONFIRM', 'BLOCK')),
  receipt_hash     TEXT    NOT NULL,
  receipt_json     TEXT    NOT NULL,
  memo_signature   TEXT,
  memo_status      TEXT    NOT NULL CHECK (memo_status IN ('pending', 'confirmed', 'failed')),
  memo_attempts    INTEGER NOT NULL DEFAULT 0,
  memo_valid_until TEXT,
  receipt_cycle    TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS check_receipts_ip ON check_receipts (ip_hash, created_at);
CREATE INDEX IF NOT EXISTS check_receipts_created ON check_receipts (created_at);
