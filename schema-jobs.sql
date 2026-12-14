-- Canadian 4-portal LMIA job network.
-- Tables are also created automatically the first time /api/jobs/ or a portal job page runs
-- (functions/_jobs.js → ensureJobs). Run this file in the D1 console only if you want them early.
-- Safe to re-run: every statement is CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS jn_employers (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  pass_hash TEXT NOT NULL,
  stripe_customer TEXT,
  ip_hash TEXT,
  created TEXT NOT NULL,
  last_login TEXT
);
CREATE TABLE IF NOT EXISTS jn_employer_sessions (
  token_hash TEXT PRIMARY KEY,
  employer_id TEXT NOT NULL,
  expires TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS jn_seekers (
  id TEXT PRIMARY KEY,
  portal_slug TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  pass_hash TEXT NOT NULL,
  ip_hash TEXT,
  created TEXT NOT NULL,
  last_login TEXT,
  UNIQUE (portal_slug, email)
);
CREATE TABLE IF NOT EXISTS jn_seeker_sessions (
  token_hash TEXT PRIMARY KEY,
  seeker_id TEXT NOT NULL,
  portal_slug TEXT NOT NULL,
  expires TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS jn_orders (
  id TEXT PRIMARY KEY,
  employer_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'cad',
  portals TEXT,
  group_id TEXT,
  sub_scope TEXT,
  stripe_session TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created TEXT NOT NULL,
  paid_at TEXT,
  list_cents INTEGER,
  discount_cents INTEGER,
  promo_id TEXT,
  promo_code TEXT
);
CREATE TABLE IF NOT EXISTS jn_subs (
  id TEXT PRIMARY KEY,
  employer_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  portal_slug TEXT,
  status TEXT NOT NULL,
  stripe_sub TEXT,
  stripe_customer TEXT,
  period_end TEXT,
  created TEXT NOT NULL,
  updated TEXT
);
CREATE TABLE IF NOT EXISTS jn_jobs (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  portal_slug TEXT NOT NULL,
  employer_id TEXT NOT NULL,
  company_name TEXT,
  business_address TEXT,
  title TEXT,
  duties TEXT,
  employment_type TEXT,
  permanence TEXT,
  hours_week REAL,
  language TEXT,
  wage_amount REAL,
  wage_unit TEXT,
  hourly_cents INTEGER,
  benefits TEXT,
  city TEXT,
  province TEXT,
  locations TEXT,
  contact_name TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  apply_method TEXT,
  education TEXT,
  experience TEXT,
  extras_json TEXT,
  promotion TEXT,
  noc TEXT,
  teer TEXT,
  stream TEXT NOT NULL,
  duration_days INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  published_at TEXT,
  expires_at TEXT,
  ended_at TEXT,
  pay_via TEXT,
  ack_warnings INTEGER DEFAULT 0,
  checker_json TEXT,
  source_text TEXT,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS jn_jobs_portal ON jn_jobs (portal_slug, status);
CREATE INDEX IF NOT EXISTS jn_jobs_group ON jn_jobs (group_id);
CREATE INDEX IF NOT EXISTS jn_jobs_employer ON jn_jobs (employer_id);
CREATE TABLE IF NOT EXISTS jn_applications (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  portal_slug TEXT NOT NULL,
  seeker_id TEXT,
  name TEXT,
  email TEXT,
  phone TEXT,
  note TEXT,
  resume_key TEXT,
  resume_name TEXT,
  resume_type TEXT,
  consent_at TEXT NOT NULL,
  consent_text TEXT NOT NULL,
  consent_v INTEGER,
  created TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received',
  admin_notes TEXT
);
CREATE INDEX IF NOT EXISTS jn_app_job ON jn_applications (job_id);
CREATE UNIQUE INDEX IF NOT EXISTS jn_app_once ON jn_applications (job_id, seeker_id);
CREATE TABLE IF NOT EXISTS portal_inquiries (
  id TEXT PRIMARY KEY, portal TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT,
  subject TEXT, message TEXT NOT NULL, page_url TEXT, status TEXT DEFAULT 'open', created TEXT NOT NULL, updated TEXT,
  reply TEXT, replied_at TEXT, reply_from TEXT, reply_status TEXT, reply_notice TEXT
);
CREATE INDEX IF NOT EXISTS portal_inquiries_created ON portal_inquiries (created);
CREATE INDEX IF NOT EXISTS portal_inquiries_portal ON portal_inquiries (portal, created);

-- Live plan prices. Seeded by the app with the original $6 / $12 / $150 / $450 amounts.
-- INSERT OR IGNORE, so an admin edit is kept.
CREATE TABLE IF NOT EXISTS jn_plans (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  scope TEXT NOT NULL,
  label TEXT NOT NULL,
  description TEXT,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'cad',
  duration_days INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  updated TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS jn_promos (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE,
  label TEXT NOT NULL,
  description TEXT,
  kind TEXT NOT NULL,
  amount INTEGER NOT NULL,
  auto INTEGER NOT NULL DEFAULT 0,
  plans TEXT,
  starts_at TEXT,
  ends_at TEXT,
  max_redemptions INTEGER,
  redemptions INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS jn_promo_redemptions (
  id TEXT PRIMARY KEY,
  promo_id TEXT NOT NULL,
  order_id TEXT,
  employer_id TEXT,
  code TEXT,
  plan_id TEXT,
  discount_cents INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL,
  created TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS jn_redeem_order ON jn_promo_redemptions (order_id);

-- Page analytics for the four job boards only. WorkerPool's own visits table is not used.
CREATE TABLE IF NOT EXISTS jn_visits (
  id TEXT PRIMARY KEY,
  vid TEXT NOT NULL,
  portal TEXT NOT NULL,
  host TEXT,
  page TEXT,
  path TEXT,
  t TEXT NOT NULL,
  tz TEXT,
  lang TEXT,
  src TEXT,
  dev TEXT,
  browser TEXT,
  country TEXT,
  region TEXT,
  city TEXT,
  sec TEXT,
  clk TEXT,
  dur INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS jn_visits_t ON jn_visits (t);
CREATE INDEX IF NOT EXISTS jn_visits_portal ON jn_visits (portal, t);

CREATE TABLE IF NOT EXISTS jn_alerts (
  seeker TEXT PRIMARY KEY, portal TEXT NOT NULL, keyword TEXT, city TEXT,
  token TEXT UNIQUE NOT NULL, cancel_hash TEXT UNIQUE, requested TEXT NOT NULL,
  confirmed TEXT, cursor TEXT, due TEXT
);
