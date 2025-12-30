-- Add category column to auctions
ALTER TABLE auctions ADD COLUMN category TEXT DEFAULT 'other' CHECK (category IN (
  'electronics',
  'fashion',
  'collectibles',
  'vehicles',
  'home',
  'sports',
  'toys',
  'art',
  'jewelry',
  'other'
));

-- Create index for category filtering
CREATE INDEX IF NOT EXISTS idx_auctions_category ON auctions(category);
CREATE INDEX IF NOT EXISTS idx_auctions_status_category ON auctions(status, category);
