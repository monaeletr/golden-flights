# Sprint 3 screens still to build (API cheat sheet)

The Sprint 3 **back end is finished and tested**. These screens are not in `sprint3-frontend` yet. The front end already has the Sprint 2 feedback fixes (change seat, auto-delete switch, staff passenger list with check-in and CSV download).

## UI-07 Cancellation policy (passenger)

**Before booking (Review page).** The quote the page already loads, `GET /api/flights/:id/quote?seatId=`, now also returns:
- `cancellationPolicy.tiers[]`: each has `summary` (ready-to-show text), `feeAmount`, `refundPercent`, `cancelBy` (deadline).
- `cancellationPolicy.nonRefundableAfter`: after this time there is no refund.
- `ifCancelledNow`: `{ feeAmount, refundPercent, refundAmount, eligibleForRefund }`.

Show them under the price breakdown, before the "Confirm booking" button.

**Before cancelling (My Bookings).** Call `GET /api/bookings/:bookingId/cancellation-quote` when the passenger clicks "Cancel booking". Show `ifCancelledNow` and the tiers in the confirmation dialog. Then call `POST /api/bookings/:bookingId/cancel` with `{ "expectedRefundAmount": <the refundAmount you showed> }`. If the refund changed meanwhile the API answers 409 with the new quote in `details.ifCancelledNow`, so show it again.

A cancelled booking returns `refundAmount` and `cancelledAt` (the booking card already shows the refund).

## REP-01 Popular routes (staff)

New page, for example `/staff/routes`:
- Dropdown values: `GET /api/staff/reports/routes/options` -> `{ airlines, departureCities, arrivalCities }`.
- Data: `GET /api/staff/reports/routes?groupBy=route&limit=10&airline=...&departureCity=...&arrivalCity=...&from=2026-01-01&to=2026-12-31`.
- `groupBy` is `route` (rows have `departureCity`, `arrivalCity`), `departure` or `destination` (rows have `city`). Every row has `rank`, `passengers`, `flights`, `passengersPerFlight`.

## REP-06 Minors (passenger side)

- Registration: add an optional **date of birth** field and send `dateOfBirth: "YYYY-MM-DD"` to `POST /api/auth/register`. Existing users can add it with `PATCH /api/auth/me`.
- Booking: add an optional "Travelling with (booking reference)" field and send it as `accompanyBookingReference` in `POST /api/bookings`. A minor linked to an adult's booking on the same flight is not flagged.
- Staff already see the "Unaccompanied minor" alert on the passenger list.

## REP-02 Check-in

Already built in the staff passenger list (button per passenger, checked-in count, status filter).
