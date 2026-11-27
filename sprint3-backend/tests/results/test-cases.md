# Test cases and results

Run on 2026-11-27T00:50:44.691Z - 126 of 126 passed.

| Test ID | Story | Test case | Expected result | Actual result | Result |
|---|---|---|---|---|---|
| UI-01-01 | UI-01 | Register with valid details | 201 Created; role is Passenger; no password in the response | HTTP 201, role Passenger | Pass |
| UI-01-02 | UI-01 | Register with a 7-character password | 400 Bad Request (8+ characters required) | HTTP 400 - Validation failed | Pass |
| UI-01-03 | UI-01 | Register with the same email in a different case | 409 Conflict | HTTP 409 - An account with this email already exists | Pass |
| UI-01-04 | UI-01 | Password is stored as a bcrypt hash | password_hash starts with $2 | hash prefix $2a$ | Pass |
| UI-01-05 | UI-01 | Login with the right password (email in a different case) | 200 OK with a token and a permissions list | HTTP 200 | Pass |
| UI-01-06 | UI-01 | Login with the wrong password | 401 Unauthorized | HTTP 401 - Invalid email or password | Pass |
| UI-02-01 | UI-02 | Passenger calls GET /api/staff/flights | 403 Forbidden | HTTP 403 - You do not have permission to do that | Pass |
| UI-02-02 | UI-02 | Passenger calls POST /api/staff/flights | 403 Forbidden | HTTP 403 - You do not have permission to do that | Pass |
| UI-02-03 | UI-02 | Passenger calls PATCH /api/staff/flights/:id | 403 Forbidden | HTTP 403 - You do not have permission to do that | Pass |
| UI-02-04 | UI-02 | Passenger calls GET /api/staff/flights/:id/passengers | 403 Forbidden | HTTP 403 - You do not have permission to do that | Pass |
| UI-02-05 | UI-02 | Passenger calls GET /api/staff/flights/:id/passengers?format=csv | 403 Forbidden | HTTP 403 - You do not have permission to do that | Pass |
| UI-02-06 | UI-02 | Passenger calls GET /api/staff/flights/:id/accessibility | 403 Forbidden | HTTP 403 - You do not have permission to do that | Pass |
| UI-02-07 | UI-02 | Passenger calls PATCH /api/staff/bookings/:id/check-in | 403 Forbidden | HTTP 403 - You do not have permission to do that | Pass |
| UI-02-08 | UI-02 | Passenger calls GET /api/staff/reports/routes | 403 Forbidden | HTTP 403 - You do not have permission to do that | Pass |
| UI-02-09 | UI-02 | Staff route without a token | 401 Unauthorized | HTTP 401 - Authentication required | Pass |
| UI-02-10 | UI-02 | Staff route with a tampered token | 401 Unauthorized | HTTP 401 - Invalid or expired token | Pass |
| UI-02-11 | UI-02 | Staff member can list flights | 200 OK | HTTP 200 | Pass |
| UI-02-12 | UI-02 | A role change takes effect without logging in again | Same token: 403 before promotion, 200 after | before 403, after 200 | Pass |
| UI-02-13 | UI-02 | Passenger opens another passenger's booking | 404 Not Found (existence not revealed) | HTTP 404 - Booking not found | Pass |
| UI-02-14 | UI-02 | Passenger cancels another passenger's booking | 404 Not Found | HTTP 404 - Booking not found | Pass |
| UI-02-15 | UI-02 | Passenger changes another passenger's seat | 404 Not Found | HTTP 404 - Booking not found | Pass |
| UI-02-16 | UI-02 | Staff member opens any passenger's booking | 200 OK | HTTP 200 | Pass |
| UI-08-01 | UI-08 | Search flights by city (case-insensitive) | 200 OK; the new flight is listed | HTTP 200 | Pass |
| UI-08-02 | UI-08 | Search with an invalid date | 400 Bad Request | HTTP 400 - date must be a valid YYYY-MM-DD | Pass |
| UI-08-03 | UI-08 | Search with SQL in a filter ("' OR '1'='1") | 200 OK and no results (query is parameterised) | HTTP 200 (0 flights) | Pass |
| UI-05-01 | UI-05 | Seat map lists all seats with availability | 40 seats; 2A taken, 3A free | 40 seats | Pass |
| UI-06-01 | UI-06 | Price quote for a Business seat | Base 200.00 + Seat 75.00 + Tax 35.75 = 310.75 | total 310.75, lines Base fare,Seat fee,Tax | Pass |
| UI-09-01 | UI-09 | Book a seat and pay | 201 Created; Confirmed; payment Paid with receipt; charges saved | HTTP 201, Confirmed, payment Paid, 3 charge rows | Pass |
| UI-04-01 | UI-04 | Accessibility notes saved and trimmed | accessibilityNotes = "Wheelchair assistance" | "Wheelchair assistance" | Pass |
| UI-04-02 | UI-04 | Notes over 1000 characters | 400 Bad Request | HTTP 400 - accessibilityNotes must be at most 1000 characters | Pass |
| UI-04-03 | UI-04 | Edit, then clear, the notes | Edited text saved; empty string clears to null | after edit "Aisle seat please", after clear null | Pass |
| UI-09-02 | UI-09 | Book with the old paymentToken format | 400 Bad Request (card details required) | HTTP 400 - A cardholder name (up to 120 characters) is required | Pass |
| UI-09-03 | UI-09 | Book with a bad card brand | 400 Bad Request | HTTP 400 - A supported demo card brand is required | Pass |
| UI-09-04 | UI-09 | Book a flight that does not exist | 404 Not Found | HTTP 404 - Flight not found | Pass |
| UI-05-02 | UI-05 | Two passengers book the same seat at the same moment | Exactly one 201 and one 409; only one booking holds the seat | statuses 201,409, 1 booking(s) hold the seat | Pass |
| UI-05-03 | UI-05 | Book a seat that is already taken | 409 Conflict | HTTP 409 - That seat is already taken | Pass |
| UI-09-05 | UI-09 | Payment declined (card ending 0002) | 402; payment Failed; booking cancelled; seat released | HTTP 402 "Payment declined: Card declined (demo card ending 0002)", payment Failed, booking Cancelled, seat 6A available: true | Pass |
| UI-09-06 | UI-09 | A passenger can book again after a declined card | 201 Created | HTTP 201 | Pass |
| UI-03-01 | UI-03 | Change seat to an Economy seat | Status Changed; price recalculated; amount due is negative (overpaid) | HTTP 200, Changed, seat 4A, total 226, balance -84.75 | Pass |
| UI-03-02 | UI-03 | Change seat to one on a different flight | 400 Bad Request | HTTP 400 - That seat does not belong to this flight | Pass |
| UI-03-03 | UI-03 | List current bookings | Only the passenger's own bookings | HTTP 200 | Pass |
| UI-03-04 | UI-03 | Staff lists all bookings | Bookings from more than one passenger | HTTP 200 | Pass |
| UI-03-05 | UI-03 | Auto-delete dry run | Lists the 2 eligible bookings, deletes nothing | would delete ADCANC, ADPAST; ADPAST still exists: true | Pass |
| UI-03-06 | UI-03 | Retention can be changed (AUTO_DELETE_AFTER_MONTHS=14) | A 13-month-old booking is not eligible | 0 test bookings eligible | Pass |
| UI-03-07 | UI-03 | Auto-delete removes past and cancelled bookings older than 12 months | ADPAST and ADCANC deleted | ADPAST exists: false, ADCANC exists: false | Pass |
| UI-03-08 | UI-03 | Auto-delete skips passengers who opted out | ADKEEP still exists | ADKEEP exists: true | Pass |
| UI-03-09 | UI-03 | Deleting a booking also removes its payments and charges | No leftover rows | 0 leftover rows | Pass |
| UI-03-10 | UI-03 | Auto-delete preference rejects a non-boolean | 400 Bad Request | HTTP 400 - autoDeleteEnabled must be true or false | Pass |
| UI-07-01 | UI-07 | View the cancellation policy for a flight (public) | 200 OK; 4 tiers, longest notice first, each with a cancelBy time | HTTP 200, 4 tiers: 168h, 72h, 24h, 0h | Pass |
| UI-07-02 | UI-07 | Policy and "if cancelled now" are shown in the price quote before booking | quote includes cancellationPolicy and ifCancelledNow (full refund > 7 days out) | refund if cancelled now 226 | Pass |
| UI-07-03 | UI-07 | Policy for an unknown flight | 404 Not Found | HTTP 404 - Flight not found | Pass |
| UI-07-04 | UI-07 | Cancellation quote more than 7 days before departure | Fee 0.00, refund 100% -> refund 226.00 (paid 226.00) | fee 0, 100%, refund 226 | Pass |
| UI-07-05 | UI-07 | Cancellation quote about 4 days before departure (72h tier) | Fee 25.00, refund 100% -> refund 201.00 (paid 226.00) | fee 25, 100%, refund 201 | Pass |
| UI-07-06 | UI-07 | Cancellation quote about 1.5 days before departure (24h tier) | Fee 50.00, refund 50% -> refund 63.00 (paid 226.00) | fee 50, 50%, refund 63 | Pass |
| UI-07-07 | UI-07 | Cancellation quote 12 hours before departure (no refund) | Fee 0.00, refund 0% -> refund 0.00 (paid 226.00) | fee 0, 0%, refund 0 | Pass |
| UI-07-08 | UI-07 | Cancellation quote for another passenger's booking | 404 Not Found | HTTP 404 - Booking not found | Pass |
| UI-07-09 | UI-07 | Cancel with a stale expected refund amount | 409 Conflict with the current quote; booking NOT cancelled | HTTP 409, booking status Confirmed | Pass |
| UI-07-10 | UI-07 | Cancel applies the policy and saves it | Cancelled; refund_amount 201.00 and cancelled_at saved; seat freed | HTTP 200, Cancelled, refund_amount 201, cancelled_at set | Pass |
| UI-07-11 | UI-07 | Cancel inside the no-refund window | Cancelled with refund 0.00 | HTTP 200, refund 0 | Pass |
| UI-07-12 | UI-07 | Cancel the same booking twice | 409 Conflict | HTTP 409 - This booking is already cancelled | Pass |
| UI-07-13 | UI-07 | Quote on a cancelled booking | canCancel false with a reason | canCancel false, reason "This booking is already cancelled" | Pass |
| UI-07-14 | UI-07 | No policy rows defined (unit check) | No refund, no fee | refund 0, fee 0 | Pass |
| UI-07-15 | UI-07 | Fee larger than the refundable amount (unit check) | Refund is 0.00, never negative | refund 0 | Pass |
| REP-05-01 | REP-05 | Add a flight with every field missing | 400 listing each missing field | HTTP 400, fields: flightNumber, airline, departureCity, arrivalCity, departureDatetime, arrivalDatetime, basePrice | Pass |
| REP-05-02 | REP-05 | Add a flight with a date without a time zone | 400 with an error on departureDatetime | HTTP 400, {"departureDatetime":"Must be an ISO date-time with a time zone, e.g. 2026-12-01T09:30:00-05:00"} | Pass |
| REP-05-03 | REP-05 | Add a flight with arrival before departure | 400 with an error on arrivalDatetime | HTTP 400, {"arrivalDatetime":"Must be after the departure time"} | Pass |
| REP-05-04 | REP-05 | Add a flight with a departure in the past | 400 with an error on departureDatetime | HTTP 400, {"departureDatetime":"Must be in the future"} | Pass |
| REP-05-05 | REP-05 | Add a flight with the same departure and arrival city | 400 with an error on arrivalCity | HTTP 400, {"arrivalCity":"Must be different from the departure city"} | Pass |
| REP-05-06 | REP-05 | Add a flight with a negative price | 400 with an error on basePrice | HTTP 400, {"basePrice":"Must be a number between 0 and 99999999.99"} | Pass |
| REP-05-07 | REP-05 | Add a valid flight | 201 Created; 120 default seats; created_by is the staff member | HTTP 201, 120 seats, createdBy 3 | Pass |
| REP-05-08 | REP-05 | The new flight appears in passenger search | Found by city | 1 flight(s) found | Pass |
| REP-05-09 | REP-05 | Update the price | basePrice changes to 250 | HTTP 200, price 250 | Pass |
| REP-05-10 | REP-05 | Update with an empty body | 400 Bad Request | HTTP 400 - Send at least one field to update | Pass |
| REP-05-11 | REP-05 | Edit a flight that already departed | 409 Conflict | HTTP 409 - This flight has already departed and can no longer be edited | Pass |
| REP-05-12 | REP-05 | Cancel a flight | Status Cancelled; hidden from search; cannot be booked (409) | update 200, still in search: false, booking attempt 409 | Pass |
| REP-05-13 | REP-05 | Custom seat map (5 rows x 2 columns) | 10 seats; 1A is Business with fee 100 | 10 seats, 1A fee 100 | Pass |
| REP-04-01 | REP-04 | Passenger list is ordered by passenger ID | passengerId ascending; each row has booking reference, seat, status | 8 passengers, ids 9,10,11,12,13,14,15,16 | Pass |
| REP-04-02 | REP-04 | Passenger list does not expose emails or passwords | No email/password fields | checked response text | Pass |
| REP-04-03 | REP-04 | Download the passenger list as CSV | 200; text/csv; attachment filename passengers-TSxxxx-date.csv; header + 8 rows | HTTP 200, text/csv; charset=utf-8, attachment; filename="passengers-TS0100-2026-12-07.csv", 9 lines | Pass |
| REP-04-04 | REP-04 | CSV neutralises spreadsheet formulas in names | A last name starting with "=" is written with a leading apostrophe | 16,Eve,"'=HYPERLINK(""http://x.test"",""click"")",7SXR2V,3C,Economy,Confirmed,Not checked in,, | Pass |
| REP-04-05 | REP-04 | CSV respects the filters | checkInStatus=Checked in gives only the header (nobody checked in yet) | 1 line(s) | Pass |
| REP-04-06 | REP-04 | Invalid download format | 400 Bad Request | HTTP 400 - format must be json or csv | Pass |
| REP-04-07 | REP-04 | Passenger list for an unknown flight | 404 Not Found | HTTP 404 - Flight not found | Pass |
| REP-04-08 | REP-04 | Cancelled tickets are hidden unless requested | Cancel one booking: 7 listed by default, 8 with includeCancelled=true | 7 vs 8 | Pass |
| REP-03-01 | REP-03 | Accessibility overview identifies requests by seat number only | Seat 1A with its notes; no names, emails or user IDs | [{"seatNumber":"1A","seatClass":"Business","bookingReference":null,"accessibilityNotes":"Needs wheelchair at gate"}] | Pass |
| REP-03-02 | REP-03 | Cancelled bookings are left out of the overview | Notes of a cancelled booking do not appear | 0 request(s) | Pass |
| REP-02-01 | REP-02 | Passenger list shows check-in status and counts | All "Not checked in"; counts total 7, checkedIn 0 | {"total":7,"checkedIn":0,"notCheckedIn":7,"minors":4,"unaccompaniedMinors":2} | Pass |
| REP-02-02 | REP-02 | Staff marks a passenger as checked in | Status "Checked in" saved immediately; counts 1 of 7 | HTTP 200, DB Checked in, counts {"total":7,"checkedIn":1,"notCheckedIn":6,"minors":4,"unaccompaniedMinors":2} | Pass |
| REP-02-03 | REP-02 | Checking in twice is harmless | 200 OK; still 1 checked in | HTTP 200 | Pass |
| REP-02-04 | REP-02 | Filter the list by check-in status | "Checked in" -> 1 passenger; "Not checked in" -> 6 | 1 and 6; counts still total 7 | Pass |
| REP-02-05 | REP-02 | Invalid check-in filter | 400 Bad Request | HTTP 400 - checkInStatus must be one of: Not checked in, Checked in | Pass |
| REP-02-06 | REP-02 | Undo a check-in | Back to "Not checked in"; 0 checked in | HTTP 200 | Pass |
| REP-02-07 | REP-02 | Check-in body that is not true/false | 400 Bad Request | HTTP 400 - checkedIn must be true or false | Pass |
| REP-02-08 | REP-02 | Check in a cancelled booking | 409 Conflict | HTTP 409 - This booking has been cancelled | Pass |
| REP-02-09 | REP-02 | Check in a passenger on a flight that already departed | 409 Conflict | HTTP 409 - This flight has already departed | Pass |
| REP-02-10 | REP-02 | Check in an unknown booking | 404 Not Found | HTTP 404 - Booking not found | Pass |
| REP-06-01 | REP-06 | Register with a date of birth | Stored and returned as YYYY-MM-DD | 2016-12-07 | Pass |
| REP-06-02 | REP-06 | Register with an impossible date of birth | 400 with an error on dateOfBirth | HTTP 400, {"dateOfBirth":"dateOfBirth is not a real date"} | Pass |
| REP-06-03 | REP-06 | Register with a date of birth in the future | 400 Bad Request | HTTP 400 - Validation failed | Pass |
| REP-06-04 | REP-06 | Add a date of birth to an existing account | 200 OK; saved | HTTP 200 | Pass |
| REP-06-05 | REP-06 | A 10-year-old travelling alone is flagged | alert "Unaccompanied minor" | age 10, alert Unaccompanied minor | Pass |
| REP-06-06 | REP-06 | A passenger one day short of 18 is flagged | age 17 -> flagged | age 17, flagged true | Pass |
| REP-06-07 | REP-06 | A passenger who turns 18 on the departure day is an adult | age 18 -> not a minor | age 18, isMinor false | Pass |
| REP-06-08 | REP-06 | A minor linked to an adult booking is not flagged | Eli (linked to Adam, 18) is a minor but accompanied | isMinor true, flagged false | Pass |
| REP-06-09 | REP-06 | A passenger with no date of birth is not flagged | ageAtDeparture null, no alert | age null, alert null | Pass |
| REP-06-10 | REP-06 | Counts and filter for unaccompanied minors | counts.unaccompaniedMinors = 2; filter returns Ben and Tina | counts {"total":7,"checkedIn":0,"notCheckedIn":7,"minors":4,"unaccompaniedMinors":2}, filtered ids 11,12 | Pass |
| REP-06-11 | REP-06 | The alert appears in the CSV download | Rows for Ben and Tina end with "Unaccompanied minor" | 2 flagged rows | Pass |
| REP-06-12 | REP-06 | The accompanying adult cancels | Fay (9) becomes flagged automatically | flagged true | Pass |
| REP-06-13 | REP-06 | Link to a booking on a different flight | 400 Bad Request | HTTP 400 - No active booking with that reference exists on this flight | Pass |
| REP-06-14 | REP-06 | Link to a booking reference that does not exist | 400 Bad Request | HTTP 400 - No active booking with that reference exists on this flight | Pass |
| REP-06-15 | REP-06 | Link to a cancelled booking | 400 Bad Request | HTTP 400 - No active booking with that reference exists on this flight | Pass |
| REP-01-01 | REP-01 | Top routes ranked by passengers | Alpha-R->Beta-R (3), Delta-R->Beta-R (2), Alpha-R->Gamma-R (1) | Alpha-R->Beta-R:3, Delta-R->Beta-R:2, Alpha-R->Gamma-R:1 | Pass |
| REP-01-02 | REP-01 | Top X: limit=1 | Only the #1 route is returned | 1 row(s) | Pass |
| REP-01-03 | REP-01 | Popular departures | Alpha-R 4 passengers, Delta-R 2 | Alpha-R:4, Delta-R:2 | Pass |
| REP-01-04 | REP-01 | Popular destinations | Beta-R 5 passengers, Gamma-R 1 | Beta-R:5, Gamma-R:1 | Pass |
| REP-01-05 | REP-01 | Filter by airline | A different airline returns nothing | HTTP 200 | Pass |
| REP-01-06 | REP-01 | Filter by departure city | Only routes leaving Delta-R | 1 row(s) | Pass |
| REP-01-07 | REP-01 | Filter by date range with no matching flights | Empty result | HTTP 200 | Pass |
| REP-01-08 | REP-01 | Cancelled tickets are not counted | Cancel one Alpha-R->Beta-R ticket: 3 becomes 2 | passengers 2 | Pass |
| REP-01-09 | REP-01 | passengersPerFlight is reported | passengers / flights, e.g. 2.0 for 1 flight with 2 passengers | flights 1, per flight 2 | Pass |
| REP-01-10 | REP-01 | Invalid groupBy | 400 Bad Request | HTTP 400 - groupBy must be one of: route, departure, destination | Pass |
| REP-01-11 | REP-01 | limit=0 | 400 Bad Request | HTTP 400 - limit must be a whole number from 1 to 100 | Pass |
| REP-01-12 | REP-01 | Invalid date filter | 400 Bad Request | HTTP 400 - from must be a valid YYYY-MM-DD | Pass |
| REP-01-13 | REP-01 | Filter options for the report dropdowns | Lists airlines and cities | HTTP 200 | Pass |
| UI-09-07 | UI-09 | Confirmation-email job sends pending emails | No paid payment left with email_sent = false | 25 pending before, 0 after | Pass |
| UI-09-08 | UI-09 | Stale-payment job releases an abandoned booking | A 30-minute-old Pending booking is cancelled and its seat freed; a fresh one is left alone | old Cancelled, fresh Confirmed | Pass |
