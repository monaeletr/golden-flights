-- Golden Flights: migration for the Sprint 3 back end.
-- Safe to run more than once. Paste it into the Supabase SQL editor and run it ONCE before starting
-- the Sprint 3 API. It only adds things; it never deletes or changes existing data.

BEGIN;

-- 1. Sprint 2 payment fields (the booking code writes these; they were missing from SqlScripts.txt).
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS payment_mode    VARCHAR(20),
  ADD COLUMN IF NOT EXISTS payment_method  VARCHAR(30),
  ADD COLUMN IF NOT EXISTS cardholder_name VARCHAR(120),
  ADD COLUMN IF NOT EXISTS card_brand      VARCHAR(30),
  ADD COLUMN IF NOT EXISTS card_last_four  VARCHAR(4);

-- 2. Sprint 3 pieces from SqlScripts.txt, repeated here so this file works on its own.
CREATE TABLE IF NOT EXISTS cancellation_policies (
  policy_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  min_hours_before_departure INTEGER NOT NULL CHECK (min_hours_before_departure >= 0),
  fee_amount NUMERIC(10, 2) NOT NULL CHECK (fee_amount >= 0),
  refund_percent NUMERIC(5, 2) NOT NULL CHECK (refund_percent >= 0 AND refund_percent <= 100),
  CONSTRAINT uq_cancellation_policy_tier UNIQUE (min_hours_before_departure)
);

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS check_in_status VARCHAR(30) NOT NULL DEFAULT 'Not checked in'
    CHECK (check_in_status IN ('Not checked in', 'Checked in'));
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS refund_amount NUMERIC(10, 2)
  CHECK (refund_amount IS NULL OR refund_amount >= 0);

-- 3. New for REP-06 (unaccompanied minors).
--    A passenger's age comes from their date of birth. A booking can name the booking it is travelling
--    with, so a minor counts as accompanied when linked to an adult's booking on the same flight.
ALTER TABLE users ADD COLUMN IF NOT EXISTS date_of_birth DATE;
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS accompanied_by_booking_id INTEGER
    REFERENCES bookings (booking_id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_bookings_accompanied_by ON bookings (accompanied_by_booking_id);

-- 4. Starting cancellation policy. PLACEHOLDER VALUES: confirm them with the Product Owner.
--    Only inserted when the table is empty, so an existing policy is never overwritten.
INSERT INTO cancellation_policies (min_hours_before_departure, fee_amount, refund_percent)
SELECT v.h, v.fee, v.pct
  FROM (VALUES (168, 0.00, 100.00),   -- 7+ days before: no fee, full refund
               (72, 25.00, 100.00),   -- 3+ days before: $25 fee, full refund minus fee
               (24, 50.00, 50.00),    -- 1+ day before: $50 fee, 50% refund
               (0, 0.00, 0.00)        -- any time before departure: no refund
       ) AS v(h, fee, pct)
 WHERE NOT EXISTS (SELECT 1 FROM cancellation_policies);

COMMIT;
