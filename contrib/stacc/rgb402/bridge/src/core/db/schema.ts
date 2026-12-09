/** SQLite schema. Amounts are TEXT (decimal base units) so no value ever passes through a JS number. */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE assets (
    rgb_asset_id TEXT PRIMARY KEY,
    token TEXT,
    name TEXT NOT NULL,
    symbol TEXT NOT NULL,
    decimals INTEGER NOT NULL,
    schema TEXT NOT NULL,
    deploy_tx TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX assets_token ON assets(token) WHERE token IS NOT NULL;

  CREATE TABLE deposits (
    id TEXT PRIMARY KEY,
    flow TEXT NOT NULL,
    asset TEXT NOT NULL,
    rail TEXT NOT NULL,
    amount TEXT NOT NULL,
    recipient TEXT NOT NULL,
    state TEXT NOT NULL,
    invoice TEXT,
    recipient_id TEXT,
    payment_hash TEXT,
    btc_address TEXT,
    expires_at INTEGER NOT NULL,
    fee_status TEXT NOT NULL,
    fee_payer TEXT,
    fee_asset TEXT,
    fee_amount TEXT,
    fee_nonce TEXT,
    fee_valid_before INTEGER,
    fee_tx TEXT,
    received_amount TEXT,
    btc_txid TEXT,
    btc_vout INTEGER,
    rgb_txid TEXT,
    rgb_transfer_idx INTEGER,
    confirmations INTEGER,
    token TEXT,
    mint_tx TEXT,
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX deposits_state ON deposits(state);
  CREATE UNIQUE INDEX deposits_fee_auth ON deposits(fee_asset, fee_payer, fee_nonce) WHERE fee_nonce IS NOT NULL;
  CREATE UNIQUE INDEX deposits_recipient_id ON deposits(recipient_id) WHERE recipient_id IS NOT NULL;
  CREATE UNIQUE INDEX deposits_payment_hash ON deposits(payment_hash) WHERE payment_hash IS NOT NULL;
  CREATE UNIQUE INDEX deposits_btc_address ON deposits(btc_address) WHERE btc_address IS NOT NULL;

  CREATE TABLE withdrawals (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    asset TEXT NOT NULL,
    token TEXT,
    amount TEXT NOT NULL,
    fee TEXT NOT NULL,
    destination TEXT NOT NULL,
    route TEXT,
    state TEXT NOT NULL,
    from_address TEXT,
    funding_status TEXT NOT NULL,
    x402_nonce TEXT,
    x402_valid_before INTEGER,
    funding_tx TEXT,
    burn_tx TEXT,
    burn_block INTEGER,
    burn_log_index INTEGER,
    pay_ref TEXT,
    pay_attempts INTEGER NOT NULL DEFAULT 0,
    pay_started_at INTEGER,
    pay_snapshot TEXT,
    btc_txid TEXT,
    rgb_txid TEXT,
    payment_hash TEXT,
    payment_preimage TEXT,
    inflate_txid TEXT,
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX withdrawals_state ON withdrawals(state);
  CREATE UNIQUE INDEX withdrawals_auth ON withdrawals(token, from_address, x402_nonce) WHERE x402_nonce IS NOT NULL;

  CREATE TABLE journal (
    seq INTEGER PRIMARY KEY,
    prev_root TEXT NOT NULL,
    event_hash TEXT NOT NULL,
    root TEXT NOT NULL,
    event TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE checkpoints (
    seq INTEGER PRIMARY KEY,
    journal_seq INTEGER NOT NULL,
    root TEXT NOT NULL,
    tx_hash TEXT,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE backups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    journal_seq INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    location TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE evm_txs (
    key TEXT PRIMARY KEY,
    nonce INTEGER,
    raw TEXT,
    hash TEXT,
    status TEXT NOT NULL,
    block INTEGER,
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE x402_settlements (
    id TEXT PRIMARY KEY,
    asset TEXT NOT NULL,
    payer TEXT NOT NULL,
    nonce TEXT NOT NULL,
    amount TEXT NOT NULL,
    status TEXT NOT NULL,
    tx_hash TEXT,
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE btc_seen (txid TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
  `,
  // 2: refunds for withdrawals that failed after value was taken on Base, and re-deposits for
  // Bitcoin-side payments that arrived for a deposit already marked failed (flows/refunds.ts).
  `
  ALTER TABLE withdrawals ADD COLUMN refund_status TEXT;
  ALTER TABLE withdrawals ADD COLUMN refund_kind TEXT;
  ALTER TABLE withdrawals ADD COLUMN refund_amount TEXT;
  ALTER TABLE withdrawals ADD COLUMN refund_deposit_id TEXT;
  ALTER TABLE withdrawals ADD COLUMN refund_tx TEXT;
  CREATE INDEX withdrawals_refund ON withdrawals(refund_status);
  ALTER TABLE deposits ADD COLUMN late_of TEXT;
  ALTER TABLE deposits ADD COLUMN late_redeposit TEXT;
  `,
];

