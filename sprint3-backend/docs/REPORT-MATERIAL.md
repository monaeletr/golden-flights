# Material for the Sprint 3 report (answers the Sprint 2 feedback)

Use what is true for your team. Delete anything your team did not actually do or experience, and add names and dates.

## 1. Test results (feedback: "story-level summary only" and "tests claimed without results")

The full list is in **`tests/results/test-cases.csv`**: 126 test cases, each with an ID, story, steps, **expected result** and **actual result**. Paste the rows you want into the report. These are the three the teacher named:

| Test ID | Test case | Expected | Actual |
|---|---|---|---|
| UI-05-02 | Two passengers book the same seat at the same moment | Exactly one booking succeeds (201), the other is refused (409), and only one booking holds the seat | Statuses 201 and 409; 1 booking holds the seat |
| UI-09-05 | Payment declined (card ending 0002) | 402; payment marked Failed; booking cancelled; seat released | HTTP 402 "Payment declined"; payment Failed; booking Cancelled; seat available again |
| UI-02-01 to UI-02-08 | A passenger calls each staff-only endpoint | 403 Forbidden each time | 403 on all 8 |

Summary by story (final run, 126 of 126 passed):

| Story | Cases | Passed |
|---|---|---|
| UI-01 Register / login | 6 | 6 |
| UI-02 Role permissions | 16 | 16 |
| UI-03 Manage bookings and auto-delete | 10 | 10 |
| UI-04 Accessibility notes | 3 | 3 |
| UI-05 Seat selection | 3 | 3 |
| UI-06 Price breakdown | 1 | 1 |
| UI-07 Cancellation policy | 15 | 15 |
| UI-08 Flight search | 3 | 3 |
| UI-09 Book and pay | 8 | 8 |
| REP-01 Popular routes | 13 | 13 |
| REP-02 Check-in | 10 | 10 |
| REP-03 Accessibility overview | 2 | 2 |
| REP-04 Passenger list and CSV download | 8 | 8 |
| REP-05 Add/update flights | 13 | 13 |
| REP-06 Unaccompanied minors | 15 | 15 |

**Testing methods to describe (accurate to what was done):**
- Automated API tests (`npm test`) send real HTTP requests to the running API and check responses and database contents. They ran on a local PostgreSQL database built from our `SqlScripts.txt` plus `db/migration-sprint3.sql`, not on the live Supabase database.
- Concurrency test: two requests for the same seat sent at the same time.
- Security tests: unauthorised access to every staff route, a tampered token, another passenger's booking, and a SQL-injection string in a search filter.
- Scheduled-job tests: confirmation emails, stale unpaid bookings, and auto-delete (dry run, real run, opt-out, retention period).
- Front-end tests in a simulated browser: change seat, the auto-delete switch, and the staff passenger list (check-in, minor alert, CSV download) against the real API.
- Say who wrote and ran the tests (the test code was written with AI assistance) and add any manual testing you did yourselves, with dates.

## 2. Challenges and how we fixed them (feedback: "challenges are generic")

Pick the ones your team really met. Each has the problem, the fix and the evidence.

1. **Front end and back end disagreed on the payment request.** The Sprint 2 front end sent card details (`paymentDetails`) but the back end expected a `paymentToken`, so booking failed with a 400. We changed the booking endpoint to accept `paymentDetails` and kept only the cardholder name, brand and last four digits. Evidence: UI-09 tests.
2. **The database script was missing columns the code needed.** The booking code writes five payment columns that `SqlScripts.txt` did not create. On a fresh database, creating a booking and listing bookings both failed with a 500 error. We wrote `db/migration-sprint3.sql`, which can be run more than once safely.
3. **Role names did not match the database.** The database only accepts `Passenger` and `Staff` (capitalised); code that used lowercase would have been rejected by the CHECK constraint. Caught by comparing the code with the real schema before running it.
4. **Two people booking the same seat.** Checking availability first is not enough when two requests arrive together. The `UNIQUE (flight_id, seat_id)` constraint decides the winner and the loser gets a clear 409. Evidence: UI-05-02.
5. **Unpaid bookings holding seats.** A booking is created before the payment finishes, so a crash could block a seat forever. A job now cancels bookings whose payment has been pending for 15+ minutes. Evidence: stale-payment test.
6. **A payment error was treated as a success in the demo.** If the simulated gateway threw an error, the booking was still marked paid. Now an error counts as a failed payment, and card numbers ending in 0002 are declined so the failure path can be tested.
7. **Back end features the user could not see (teacher feedback).** Seat change and auto-delete existed in the API but had no screen, so they looked missing. We added "Change seat" and the auto-delete switch to My Bookings, and `npm run job:auto-delete:dry` lists exactly what the daily job would delete.
8. **Two back end folders in the repo.** `backend-api` and `sprint2-backend` held different versions and the READMEs pointed to the wrong one. Sprint 3 uses one folder per sprint with a single README.
9. **Minors need an age, which the schema did not have.** There was no date of birth anywhere, so "unaccompanied minor" could not be calculated. We added an optional date of birth and a way to link a booking to the adult it travels with. Limit: we cannot verify that the adult is a guardian.

## 3. Team reflection (feedback: "no team reflection")

Write this in your own words, from your real experience. Questions to answer in a few sentences each:
- What went well this sprint (for example splitting back end, front end and database work)?
- What was harder than we expected, and why?
- What did we learn from the Sprint 2 feedback, and how did we change how we work?
- How well did the team communicate (shared files, folder names, who owns what)? What would we change?
- What would we do differently in the next project, and what are we most proud of?
- Include one or two points raised in the Product Owner and team review sessions, with the date and what we did about them.
