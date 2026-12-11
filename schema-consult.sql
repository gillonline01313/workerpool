-- CRM + chat + calling tenancy, and the optional Canadian number bridge (Option B).
-- The live site adds these itself (ALTER TABLE … ADD COLUMN, ignoring "already exists")
-- the first time admin CRM, Chats, the partner portal, or a telephony webhook runs.
-- Existing crm_contacts / crm_events with no partner_id stay on WorkerPool admin ('' or NULL).
-- Run this only if you prefer to add the tables by hand in the D1 console.

ALTER TABLE crm_contacts ADD COLUMN partner_id TEXT DEFAULT '';
ALTER TABLE crm_events ADD COLUMN partner_id TEXT DEFAULT '';
ALTER TABLE crm_tasks ADD COLUMN partner_id TEXT DEFAULT '';
ALTER TABLE cc_links ADD COLUMN crm_id TEXT;
ALTER TABLE cc_links ADD COLUMN partner_id TEXT DEFAULT '';
ALTER TABLE cc_links ADD COLUMN origin TEXT;
ALTER TABLE cc_calls ADD COLUMN partner_id TEXT DEFAULT '';
ALTER TABLE chat_threads ADD COLUMN crm_id TEXT;
ALTER TABLE chat_threads ADD COLUMN phone TEXT;
ALTER TABLE chat_threads ADD COLUMN phone_key TEXT;
ALTER TABLE chat_threads ADD COLUMN partner_id TEXT DEFAULT '';
ALTER TABLE partners ADD COLUMN consult_code TEXT;

CREATE INDEX IF NOT EXISTS crm_contacts_partner_phone ON crm_contacts (partner_id, phone_key);
CREATE INDEX IF NOT EXISTS crm_contacts_partner_email ON crm_contacts (partner_id, email);
CREATE UNIQUE INDEX IF NOT EXISTS partners_consult ON partners (consult_code);

CREATE TABLE IF NOT EXISTS partner_phone_numbers (
  id TEXT PRIMARY KEY,
  partner_id TEXT DEFAULT '',          -- '' is the WorkerPool admin line
  provider TEXT NOT NULL,              -- telnyx | twilio
  phone_number TEXT NOT NULL,          -- E.164
  phone_key TEXT NOT NULL,             -- last 10 digits
  forward_to TEXT,
  greeting_text TEXT,
  record_calls INTEGER DEFAULT 0,
  webhook_secret TEXT,
  status TEXT DEFAULT 'pending',       -- pending | active | disabled
  created_at TEXT,
  updated_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ppn_number ON partner_phone_numbers (phone_number);
CREATE INDEX IF NOT EXISTS ppn_key ON partner_phone_numbers (phone_key, status);

CREATE TABLE IF NOT EXISTS partner_number_requests (
  id TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL,
  area_code TEXT,
  forward_to TEXT,
  note TEXT,
  status TEXT DEFAULT 'open',          -- open | assigned | closed
  number_id TEXT,
  created_at TEXT,
  updated_at TEXT
);
