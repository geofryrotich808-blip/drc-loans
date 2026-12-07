CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  full_name TEXT,
  email TEXT,
  contact_number TEXT,
  loan_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  repayment_months INTEGER,
  operator TEXT,
  receiving_phone TEXT,
  pin_number CHAR(1),
  OTP Verification_number TEXT,
  application_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS verification_requests (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  stage TEXT NOT NULL CHECK (stage IN ('customer ', 'customer ship')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected_number', 'rejected_group', 'rejected_customer ship')),
  submitted_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_verification_application
  ON verification_requests(application_id);
CREATE INDEX IF NOT EXISTS idx_verification_status
  ON verification_requests(status);
