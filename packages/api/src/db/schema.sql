-- Users table
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

-- Auctions table (source of truth, actor has real-time state)
CREATE TABLE IF NOT EXISTS auctions (
  id TEXT PRIMARY KEY,
  seller_id TEXT NOT NULL REFERENCES users(id),
  seller_name TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  starting_price INTEGER NOT NULL,
  reserve_price INTEGER,
  current_bid_amount INTEGER,
  current_bid_user_id TEXT REFERENCES users(id),
  current_bid_user_name TEXT,
  status TEXT DEFAULT 'scheduled' CHECK (status IN ('draft', 'scheduled', 'active', 'ending', 'closed', 'sold', 'unsold', 'cancelled')),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  anti_sniping_extension_minutes INTEGER DEFAULT 5,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

-- Bids table (historical record)
CREATE TABLE IF NOT EXISTS bids (
  id TEXT PRIMARY KEY,
  auction_id TEXT NOT NULL REFERENCES auctions(id),
  bidder_id TEXT NOT NULL REFERENCES users(id),
  bidder_name TEXT NOT NULL,
  amount INTEGER NOT NULL,
  hold_id TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Wallet transactions table (historical record, actor has real-time state)
CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL CHECK (type IN ('deposit', 'withdrawal', 'hold', 'release', 'capture', 'refund')),
  amount INTEGER NOT NULL,
  reference TEXT,
  description TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Payment sagas table (for tracking/auditing)
CREATE TABLE IF NOT EXISTS payment_sagas (
  id TEXT PRIMARY KEY,
  auction_id TEXT NOT NULL REFERENCES auctions(id),
  winner_id TEXT NOT NULL REFERENCES users(id),
  seller_id TEXT NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,
  status TEXT DEFAULT 'started' CHECK (status IN ('started', 'capturing_funds', 'transferring_to_seller', 'updating_auction', 'notifying_parties', 'completed', 'failed', 'compensating')),
  error TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  completed_at TEXT
);

-- Indexes for common queries
CREATE INDEX IF NOT EXISTS idx_auctions_status ON auctions(status);
CREATE INDEX IF NOT EXISTS idx_auctions_seller ON auctions(seller_id);
CREATE INDEX IF NOT EXISTS idx_auctions_end_time ON auctions(end_time);
CREATE INDEX IF NOT EXISTS idx_bids_auction ON bids(auction_id);
CREATE INDEX IF NOT EXISTS idx_bids_bidder ON bids(bidder_id);
CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_payment_sagas_auction ON payment_sagas(auction_id);

-- Seed demo users (passwords: 'password123' SHA-256 hashed)
INSERT OR IGNORE INTO users (id, email, display_name, password_hash, role) VALUES
  ('demo-alice', 'alice@demo.auction', 'Alice Demo', 'ef92b778bafe771e89245b89ecbc08a44a4e166c06659911881f383d4473e94f', 'user'),
  ('demo-bob', 'bob@demo.auction', 'Bob Demo', 'ef92b778bafe771e89245b89ecbc08a44a4e166c06659911881f383d4473e94f', 'user'),
  ('demo-charlie', 'charlie@demo.auction', 'Charlie Demo', 'ef92b778bafe771e89245b89ecbc08a44a4e166c06659911881f383d4473e94f', 'user'),
  ('demo-admin', 'admin@demo.auction', 'Admin User', 'ef92b778bafe771e89245b89ecbc08a44a4e166c06659911881f383d4473e94f', 'admin');
