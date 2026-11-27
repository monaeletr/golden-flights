# GoldenFlights Backend API (Sprints 1-3)

## Overview

An Express API for authentication, flights, bookings, staff tools and scheduled background jobs. It connects to the PostgreSQL database hosted by Supabase.

- **Sprint 1:** register/login, flight search, seat selection, booking and (simulated) payment, manage bookings, automatic deletion of old bookings.
- **Sprint 2:** role permissions, accessibility notes, price breakdown, staff add/update flights, passenger list, accessibility overview.
- **Sprint 3:** cancellation policy and refunds, popular routes report, passenger check-in, unaccompanied-minor alerts.
- **Sprint 2 feedback fixes:** CSV download of the passenger list, a declined-card test path, and an auto-delete you can run and see on demand (`npm run job:auto-delete:dry`).

## Setup

1. **Run the migration once.** Open Supabase, go to the SQL editor, paste the contents of `db/migration-sprint3.sql` and run it. It is safe to run again, only adds things, and it:
   - adds the `payments` card-detail columns the booking code writes (they were missing from `SqlScripts.txt`),
   - makes sure the Sprint 3 tables/columns exist (`cancellation_policies`, check-in, `cancelled_at`, `refund_amount`),
   - adds `users.date_of_birth` and `bookings.accompanied_by_booking_id` (needed for the minor alerts),
   - inserts a starting cancellation policy **only if the table is empty** (placeholder values: confirm them with the Product Owner).
2. Create a `.env` file in this folder (copy `.env.example`) and fill in `JWT_SECRET` and `SUPABASE_DB_URL`. Never commit `.env`. If the password has special characters, URL-encode them.
3. Install and start:

   ```bash
   cd sprint3-backend
   npm install
   npm run dev
   ```

4. Check `http://localhost:3000/health` returns `{"status":"ok"}`.
5. Optional test flights and seats: paste `seed.sql` into the Supabase SQL editor.
6. To make a staff account, register normally, then run in the SQL editor:
   `UPDATE users SET role = 'Staff' WHERE LOWER(email) = 'you@example.com';`

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `npm start` | Start the API |
| `npm run job:auto-delete:dry` | List the bookings auto-delete **would** remove (deletes nothing) |
| `npm run job:auto-delete` | Run auto-delete once now |
| `npm test` | Run the automated test suite (needs a LOCAL test database, see `tests/run-tests.js`) |

## Endpoints

Send `Authorization: Bearer <token>` on every endpoint marked **Auth**. Errors look like `{ "error": "message", "details": {...} }` (400 validation, 401 not logged in, 402 payment declined, 403 not allowed, 404 not found, 409 conflict).

### Passengers

| Story | Method & path | Auth | Notes |
|---|---|---|---|
| UI-01 | `POST /api/auth/register` | - | `{ firstName, lastName, email, password, dateOfBirth? }`. Password 8+ chars. `dateOfBirth` is `YYYY-MM-DD`. Always creates a `Passenger`. |
| UI-01 | `POST /api/auth/login` | - | `{ email, password }` returns `{ token, user }` (user includes `permissions`) |
| UI-01 | `GET /api/auth/me` | Auth | Current user |
| REP-06 | `PATCH /api/auth/me` | Auth | `{ dateOfBirth: "YYYY-MM-DD" \| null }` |
| UI-03 | `PATCH /api/auth/me/preferences` | Auth | `{ autoDeleteEnabled: boolean }` |
| UI-08 | `GET /api/flights` | - | `departureCity`, `arrivalCity`, `date`, `airline`, `sort` (`departure`/`price`/`duration`) |
| UI-08 | `GET /api/flights/airlines`, `GET /api/flights/:id` | - | Airline filter values, one flight |
| UI-05 | `GET /api/flights/:id/seats` | - | Seat map with `available` |
| UI-06 + UI-07 | `GET /api/flights/:id/quote?seatId=` | - | Price breakdown **plus** `cancellationPolicy` and `ifCancelledNow` (shown before confirming) |
| UI-07 | `GET /api/flights/:id/cancellation-policy` | - | Policy tiers with real deadlines |
| UI-09 | `POST /api/bookings` | Auth | `{ flightId, seatId?, accessibilityNotes?, accompanyBookingReference?, paymentDetails: { cardholderName, cardBrand, cardLastFour } }` |
| UI-03 | `GET /api/bookings?view=current\|previous\|all` | Auth | Own bookings |
| UI-03 | `GET /api/bookings/:id`, `GET /api/bookings/reference/:ref` | Auth | Owner or staff |
| UI-05 | `PUT /api/bookings/:id/seat` | Auth | `{ seatId }`; price recalculated |
| UI-04 | `PATCH /api/bookings/:id/accessibility` | Auth | `{ accessibilityNotes }` |
| UI-07 | `GET /api/bookings/:id/cancellation-quote` | Auth | Fee and refund if cancelled now, plus the full policy |
| UI-07 | `POST /api/bookings/:id/cancel` | Auth | Applies the policy and saves `cancelled_at` + `refund_amount`. Optional `{ expectedRefundAmount }`: if the refund changed since the quote, returns 409 with the new quote. |

### Staff only (role `Staff`)

| Story | Method & path | Notes |
|---|---|---|
| REP-05 | `GET /api/staff/flights` | All flights with `totalSeats`, `activeBookings`; `?status=` |
| REP-05 | `POST /api/staff/flights` | Add a flight (seats generated; optional `seatMap`). Dates need a time zone. |
| REP-05 | `PATCH /api/staff/flights/:id` | Update a flight that has not departed |
| REP-04 | `GET /api/staff/flights/:id/passengers` | Passenger list by passenger ID. Filters: `checkInStatus`, `unaccompaniedMinors=true`, `includeCancelled=true`. **`&format=csv` downloads it as a CSV file.** Response has `counts` (total, checkedIn, notCheckedIn, minors, unaccompaniedMinors). |
| REP-02 | `PATCH /api/staff/bookings/:id/check-in` | `{ checkedIn: true \| false }`; returns the passenger and updated counts |
| REP-03 | `GET /api/staff/flights/:id/accessibility` | Notes by seat number only |
| REP-01 | `GET /api/staff/reports/routes` | `groupBy=route\|departure\|destination`, `limit` (top X), `airline`, `departureCity`, `arrivalCity`, `from`, `to` |
| REP-01 | `GET /api/staff/reports/routes/options` | Values for the filter dropdowns |

Staff can also list and open any booking (`GET /api/bookings`, optional `?userId=`) and cancel any booking.

## How the Sprint 3 rules work

**Cancellation policy (UI-07).** Policies are rows in `cancellation_policies`: "cancel at least N hours before departure, pay a fee of X, get Y% back". The row with the largest N that still fits is used. `refund = max(0, amount paid x Y% - fee)`. If the passenger cancels closer to departure than the smallest N, nothing is refunded. The refund is only recorded (`refund_amount`); no money moves in this demo. Starting values: 7+ days: no fee, 100%; 3+ days: $25 fee, 100%; 1+ day: $50 fee, 50%; anytime: no refund.

**Unaccompanied minors (REP-06).** The schema had no date of birth, so it is added (optional). A passenger is a *minor* if under `MINOR_AGE_LIMIT` (18) on the departure day. A booking can say who it travels with by giving the booking reference of an adult on the same flight (`accompanyBookingReference`). A minor with no active adult linked to them (in either direction) is flagged "Unaccompanied minor" in the passenger list and CSV. Passengers with no date of birth are not flagged because their age is unknown. The flag is calculated on the fly, so it updates when an adult cancels.

**Check-in (REP-02).** Staff can check a passenger in or undo it until the flight departs. Cancelled bookings and cancelled or departed flights are refused.

**Popular routes (REP-01).** Counts active (not cancelled) tickets on non-cancelled flights. `passengersPerFlight` helps spot routes that need more flights.

## Roles and permissions (UI-02)

Defined in `src/middleware/permissions.js`. The user object includes a `permissions` list so the front end can show or hide features. The role is read from the database on every request, so a role change takes effect immediately.

## Scheduled jobs

- **Daily 02:00:** delete bookings whose flight departed more than `AUTO_DELETE_AFTER_MONTHS` ago, for users who have not opted out. Payments and charges are removed with them.
- **Every minute:** send pending confirmation emails (the mailer is a stub that logs to the console).
- **Every 5 minutes:** fail payments stuck in Pending for 15+ minutes and release the held seat.

## Payments are a demo

`services/paymentGateway.js` is a simulation: no bank is contacted. Every card succeeds except one whose number ends in **0002**, which is declined, so the failure path can be demonstrated (the booking is cancelled and the seat released). Full card numbers, expiry dates and CVVs are never sent or stored.

## Testing

`tests/results/test-cases.csv` (and `.md`) list every automated test case with its expected and actual result. To re-run it, use a **local** Postgres database (the tests write data, and refuse to run against a remote host):

```bash
createdb golden_test
psql golden_test -f ../backend-database/sql/SqlScripts.txt
psql golden_test -f db/migration-sprint3.sql
TEST_DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/golden_test npm test
```

## Known limits

- Seat change to a seat with a different fee recalculates the price and shows `pricing.balanceDue`, but does not charge or refund the difference.
- Nothing checks that a linked adult is really the minor's guardian.
- Check-in has no time window (it is allowed any time before departure).
- Auto-delete also removes payment and receipt rows. Check this against any record-keeping requirement.
