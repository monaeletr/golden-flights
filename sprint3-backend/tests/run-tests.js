/**
 * Automated API test suite (Sprints 1-3). Every test case has an ID, a story, an expected result and the
 * ACTUAL result, written to tests/results/test-cases.csv and test-cases.md for the report.
 *
 * It WRITES test data (users, flights, bookings), so it must run against a LOCAL or throw-away database:
 *   1. create an empty local Postgres database, e.g.  createdb golden_test
 *   2. load the schema:  psql golden_test -f ../backend-database/sql/SqlScripts.txt
 *   3. load the migration: psql golden_test -f db/migration-sprint3.sql
 *   4. run:  TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/golden_test npm test
 * It refuses to run against a remote host (such as Supabase) unless ALLOW_REMOTE_TEST_DB=true.
 */
const fs = require('fs');
const path = require('path');

const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) {
  console.error('Set TEST_DATABASE_URL to a LOCAL test database. See the comment at the top of tests/run-tests.js.');
  process.exit(1);
}
const host = (() => { try { return new URL(dbUrl).hostname; } catch { return ''; } })();
if (!['localhost', '127.0.0.1', '::1'].includes(host) && process.env.ALLOW_REMOTE_TEST_DB !== 'true') {
  console.error(`Refusing to run: "${host}" is not a local database and the tests write data. Use a local database.`);
  process.exit(1);
}

process.env.SUPABASE_DB_URL = dbUrl;
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.AUTH_RATE_LIMIT = '10000';
delete process.env.DB_SSL;

const { Pool } = require('pg');
const app = require('../src/app');
const jobs = require('../src/jobs');
const { calculateCancellation } = require('../src/services/cancellation');
const pool = new Pool({ connectionString: dbUrl });

let BASE;
const cases = [];
const counters = {};

async function api(method, p, { token, body } = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON (CSV) */ }
  return { status: res.status, headers: res.headers, body: json, text };
}

// One test case. fn returns { ok, actual }.
async function tc(story, name, expected, fn) {
  counters[story] = (counters[story] || 0) + 1;
  const id = `${story}-${String(counters[story]).padStart(2, '0')}`;
  let result;
  try { result = await fn(); } catch (err) { result = { ok: false, actual: `Test crashed: ${err.message}` }; }
  cases.push({ id, story, name, expected, actual: result.actual, result: result.ok ? 'Pass' : 'FAIL' });
  console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${id}  ${name}${result.ok ? '' : `\n        expected: ${expected}\n        actual:   ${result.actual}`}`);
}
const is = (r, status, more = true, extra = '') => ({ ok: r.status === status && !!more, actual: `HTTP ${r.status}${extra ? ' ' + extra : ''}${r.body?.error ? ` - ${r.body.error}` : ''}` });
const near = (a, b) => Math.abs(a - b) < 0.005;
const HOUR = 36e5;
const iso = (hoursFromNow) => new Date(Date.now() + hoursFromNow * HOUR).toISOString();
const card = (last4 = '4242') => ({ cardholderName: 'Test Passenger', cardBrand: 'Visa', cardLastFour: last4 });
const stamp = Date.now().toString(36);
let userSeq = 0;

async function makeUser(first, last, extra = {}) {
  userSeq++;
  const r = await api('POST', '/api/auth/register', { body: { firstName: first, lastName: last, email: `${first.toLowerCase()}${userSeq}.${stamp}@test.com`, password: 'password1', ...extra } });
  if (r.status !== 201) throw new Error(`could not create ${first}: ${JSON.stringify(r.body)}`);
  return { token: r.body.token, id: r.body.user.userId, email: r.body.user.email, user: r.body.user };
}
async function makeStaff(first) {
  const u = await makeUser(first, 'Staff');
  await pool.query("UPDATE users SET role = 'Staff' WHERE user_id = $1", [u.id]);
  return u;
}
async function createFlight(staff, over = {}) {
  const r = await api('POST', '/api/staff/flights', {
    token: staff.token,
    body: { flightNumber: 'TS' + Math.floor(Math.random() * 9000 + 1000), airline: 'TestAir', departureCity: 'Alpha', arrivalCity: 'Beta',
      departureDatetime: iso(240), arrivalDatetime: iso(243), basePrice: 200,
      seatMap: { rows: 10, columns: 'ABCD', businessRows: 1, businessSeatFee: 75 }, ...over },
  });
  if (r.status !== 201) throw new Error(`could not create flight: ${JSON.stringify(r.body)}`);
  const seats = (await api('GET', `/api/flights/${r.body.flight.flightId}/seats`)).body.seats;
  return { ...r.body.flight, seats, seat: (n) => seats.find((s) => s.seatNumber === n).seatId };
}
const book = (user, flightId, extra = {}) => api('POST', '/api/bookings', { token: user.token, body: { flightId, paymentDetails: card(), ...extra } });

(async () => {
  const server = app.listen(0);
  BASE = `http://localhost:${server.address().port}`;
  console.log(`Testing against ${BASE} using local database ${host}\n`);

  const { rows: [{ n: tierCount }] } = await pool.query('SELECT COUNT(*)::int n FROM cancellation_policies');
  if (tierCount === 0) { console.error('cancellation_policies is empty. Run db/migration-sprint3.sql first.'); process.exit(1); }

  // ===== UI-01 Register / login =====
  const alice = await makeUser('Alice', 'Ng');
  const bob = await makeUser('Bob', 'Lee');
  const staff = await makeStaff('Carol');
  await tc('UI-01', 'Register with valid details', '201 Created; role is Passenger; no password in the response', async () => {
    const r = await api('POST', '/api/auth/register', { body: { firstName: 'Reg', lastName: 'Test', email: `reg.${stamp}@test.com`, password: 'password1' } });
    return { ...is(r, 201, r.body?.user?.role === 'Passenger' && !JSON.stringify(r.body).includes('password')), actual: `HTTP ${r.status}, role ${r.body?.user?.role}` };
  });
  await tc('UI-01', 'Register with a 7-character password', '400 Bad Request (8+ characters required)', async () => is(await api('POST', '/api/auth/register', { body: { firstName: 'A', lastName: 'B', email: `short.${stamp}@test.com`, password: '1234567' } }), 400));
  await tc('UI-01', 'Register with the same email in a different case', '409 Conflict', async () => is(await api('POST', '/api/auth/register', { body: { firstName: 'A', lastName: 'B', email: alice.email.toUpperCase(), password: 'password1' } }), 409));
  await tc('UI-01', 'Password is stored as a bcrypt hash', 'password_hash starts with $2', async () => {
    const { rows: [r] } = await pool.query('SELECT password_hash FROM users WHERE user_id=$1', [alice.id]);
    return { ok: /^\$2[aby]\$/.test(r.password_hash), actual: `hash prefix ${r.password_hash.slice(0, 4)}` };
  });
  await tc('UI-01', 'Login with the right password (email in a different case)', '200 OK with a token and a permissions list', async () => {
    const r = await api('POST', '/api/auth/login', { body: { email: alice.email.toUpperCase(), password: 'password1' } });
    return is(r, 200, r.body?.token && Array.isArray(r.body.user.permissions));
  });
  await tc('UI-01', 'Login with the wrong password', '401 Unauthorized', async () => is(await api('POST', '/api/auth/login', { body: { email: alice.email, password: 'wrongpass1' } }), 401));

  // ===== UI-02 Role permissions =====
  const flight0 = await createFlight(staff, { flightNumber: 'TS0001', departureDatetime: iso(300), arrivalDatetime: iso(303) });
  const staffRoutes = [
    ['GET', '/api/staff/flights'], ['POST', '/api/staff/flights'], ['PATCH', `/api/staff/flights/${flight0.flightId}`],
    ['GET', `/api/staff/flights/${flight0.flightId}/passengers`], ['GET', `/api/staff/flights/${flight0.flightId}/passengers?format=csv`],
    ['GET', `/api/staff/flights/${flight0.flightId}/accessibility`], ['PATCH', '/api/staff/bookings/1/check-in'], ['GET', '/api/staff/reports/routes'],
  ];
  for (const [method, p] of staffRoutes) {
    await tc('UI-02', `Passenger calls ${method} ${p.replace(/\/\d+/g, '/:id')}`, '403 Forbidden', async () => is(await api(method, p, { token: alice.token, body: method === 'GET' ? undefined : {} }), 403));
  }
  await tc('UI-02', 'Staff route without a token', '401 Unauthorized', async () => is(await api('GET', '/api/staff/flights'), 401));
  await tc('UI-02', 'Staff route with a tampered token', '401 Unauthorized', async () => is(await api('GET', '/api/staff/flights', { token: alice.token + 'x' }), 401));
  await tc('UI-02', 'Staff member can list flights', '200 OK', async () => is(await api('GET', '/api/staff/flights', { token: staff.token }), 200));
  await tc('UI-02', 'A role change takes effect without logging in again', 'Same token: 403 before promotion, 200 after', async () => {
    const u = await makeUser('Promo', 'Test');
    const before = (await api('GET', '/api/staff/flights', { token: u.token })).status;
    await pool.query("UPDATE users SET role='Staff' WHERE user_id=$1", [u.id]);
    const after = (await api('GET', '/api/staff/flights', { token: u.token })).status;
    return { ok: before === 403 && after === 200, actual: `before ${before}, after ${after}` };
  });
  const bobFlight = await createFlight(staff, { flightNumber: 'TS0002' });
  const bobBooking = (await book(bob, bobFlight.flightId, { seatId: bobFlight.seat('2A') })).body?.booking;
  await tc('UI-02', "Passenger opens another passenger's booking", '404 Not Found (existence not revealed)', async () => is(await api('GET', `/api/bookings/${bobBooking.bookingId}`, { token: alice.token }), 404));
  await tc('UI-02', "Passenger cancels another passenger's booking", '404 Not Found', async () => is(await api('POST', `/api/bookings/${bobBooking.bookingId}/cancel`, { token: alice.token }), 404));
  await tc('UI-02', "Passenger changes another passenger's seat", '404 Not Found', async () => is(await api('PUT', `/api/bookings/${bobBooking.bookingId}/seat`, { token: alice.token, body: { seatId: bobFlight.seat('3A') } }), 404));
  await tc('UI-02', "Staff member opens any passenger's booking", '200 OK', async () => is(await api('GET', `/api/bookings/${bobBooking.bookingId}`, { token: staff.token }), 200));

  // ===== UI-08 / UI-05 Search and seats =====
  await tc('UI-08', 'Search flights by city (case-insensitive)', '200 OK; the new flight is listed', async () => {
    const r = await api('GET', '/api/flights?departureCity=alpha&arrivalCity=BETA');
    return is(r, 200, r.body.flights.some((f) => f.flightId === bobFlight.flightId));
  });
  await tc('UI-08', 'Search with an invalid date', '400 Bad Request', async () => is(await api('GET', '/api/flights?date=2026-02-31'), 400));
  await tc('UI-08', "Search with SQL in a filter (\"' OR '1'='1\")", '200 OK and no results (query is parameterised)', async () => {
    const r = await api('GET', `/api/flights?airline=${encodeURIComponent("x' OR '1'='1")}`);
    return is(r, 200, r.body.flights.length === 0, `(${r.body?.flights?.length} flights)`);
  });
  await tc('UI-05', 'Seat map lists all seats with availability', '40 seats; 2A taken, 3A free', async () => {
    const seats = (await api('GET', `/api/flights/${bobFlight.flightId}/seats`)).body.seats;
    return { ok: seats.length === 40 && seats.find((s) => s.seatNumber === '2A').available === false && seats.find((s) => s.seatNumber === '3A').available, actual: `${seats.length} seats` };
  });

  // ===== UI-09 / UI-06 / UI-04 Book, pay, price, notes =====
  const f1 = await createFlight(staff, { flightNumber: 'TS0003' });
  let b1;
  await tc('UI-06', 'Price quote for a Business seat', 'Base 200.00 + Seat 75.00 + Tax 35.75 = 310.75', async () => {
    const r = await api('GET', `/api/flights/${f1.flightId}/quote?seatId=${f1.seat('1A')}`);
    return { ok: r.status === 200 && near(r.body.total, 310.75) && r.body.charges.map((c) => c.chargeType).join() === 'Base fare,Seat fee,Tax', actual: `total ${r.body?.total}, lines ${r.body?.charges?.map((c) => c.chargeType)}` };
  });
  await tc('UI-09', 'Book a seat and pay', '201 Created; Confirmed; payment Paid with receipt; charges saved', async () => {
    const r = await book(alice, f1.flightId, { seatId: f1.seat('1A'), accessibilityNotes: '  Wheelchair assistance  ' });
    b1 = r.body?.booking;
    const { rows } = await pool.query('SELECT 1 FROM booking_charges WHERE booking_id=$1', [b1?.bookingId]);
    return { ok: r.status === 201 && b1.status === 'Confirmed' && b1.payment.status === 'Paid' && /^RCP-/.test(b1.payment.receiptNumber) && rows.length === 3 && b1.payment.paymentMode === 'MOCK', actual: `HTTP ${r.status}, ${b1?.status}, payment ${b1?.payment?.status}, ${rows.length} charge rows` };
  });
  await tc('UI-04', 'Accessibility notes saved and trimmed', 'accessibilityNotes = "Wheelchair assistance"', async () => ({ ok: b1.accessibilityNotes === 'Wheelchair assistance', actual: `"${b1.accessibilityNotes}"` }));
  await tc('UI-04', 'Notes over 1000 characters', '400 Bad Request', async () => is(await book(alice, f1.flightId, { accessibilityNotes: 'x'.repeat(1001) }), 400));
  await tc('UI-04', 'Edit, then clear, the notes', 'Edited text saved; empty string clears to null', async () => {
    const a = await api('PATCH', `/api/bookings/${b1.bookingId}/accessibility`, { token: alice.token, body: { accessibilityNotes: 'Aisle seat please' } });
    const b = await api('PATCH', `/api/bookings/${b1.bookingId}/accessibility`, { token: alice.token, body: { accessibilityNotes: '' } });
    await api('PATCH', `/api/bookings/${b1.bookingId}/accessibility`, { token: alice.token, body: { accessibilityNotes: 'Needs aisle seat; hearing impaired' } });
    return { ok: a.body?.booking?.accessibilityNotes === 'Aisle seat please' && b.body?.booking?.accessibilityNotes === null, actual: `after edit "${a.body?.booking?.accessibilityNotes}", after clear ${b.body?.booking?.accessibilityNotes}` };
  });
  await tc('UI-09', 'Book with the old paymentToken format', '400 Bad Request (card details required)', async () => is(await api('POST', '/api/bookings', { token: alice.token, body: { flightId: f1.flightId, paymentToken: 'tok_ok' } }), 400));
  await tc('UI-09', 'Book with a bad card brand', '400 Bad Request', async () => is(await api('POST', '/api/bookings', { token: alice.token, body: { flightId: f1.flightId, paymentDetails: { ...card(), cardBrand: 'Fake' } } }), 400));
  await tc('UI-09', 'Book a flight that does not exist', '404 Not Found', async () => is(await book(alice, 999999), 404));

  // ===== Concurrency, declined card =====
  const f2 = await createFlight(staff, { flightNumber: 'TS0004' });
  await tc('UI-05', 'Two passengers book the same seat at the same moment', 'Exactly one 201 and one 409; only one booking holds the seat', async () => {
    const res = await Promise.all([book(alice, f2.flightId, { seatId: f2.seat('5A') }), book(bob, f2.flightId, { seatId: f2.seat('5A') })]);
    const { rows: [{ n }] } = await pool.query("SELECT COUNT(*)::int n FROM bookings WHERE seat_id=$1 AND status<>'Cancelled'", [f2.seat('5A')]);
    return { ok: res.map((r) => r.status).sort().join() === '201,409' && n === 1, actual: `statuses ${res.map((r) => r.status).sort()}, ${n} booking(s) hold the seat` };
  });
  await tc('UI-05', 'Book a seat that is already taken', '409 Conflict', async () => is(await book(bob, f2.flightId, { seatId: f2.seat('5A') }), 409));
  await tc('UI-09', 'Payment declined (card ending 0002)', '402; payment Failed; booking cancelled; seat released', async () => {
    const r = await book(bob, f2.flightId, { seatId: f2.seat('6A'), paymentDetails: card('0002') });
    const { rows: [p] } = await pool.query("SELECT p.status pstatus, b.status bstatus, b.seat_id, b.cancelled_at FROM payments p JOIN bookings b USING (booking_id) WHERE p.card_last_four='0002' ORDER BY p.payment_id DESC LIMIT 1");
    const seats = (await api('GET', `/api/flights/${f2.flightId}/seats`)).body.seats;
    return { ok: r.status === 402 && p.pstatus === 'Failed' && p.bstatus === 'Cancelled' && p.seat_id === null && !!p.cancelled_at && seats.find((s) => s.seatNumber === '6A').available, actual: `HTTP ${r.status} "${r.body?.error}", payment ${p?.pstatus}, booking ${p?.bstatus}, seat 6A available: ${seats.find((s) => s.seatNumber === '6A').available}` };
  });
  await tc('UI-09', 'A passenger can book again after a declined card', '201 Created', async () => is(await book(bob, f2.flightId, { seatId: f2.seat('6A') }), 201));

  // ===== UI-03 Manage bookings: change seat, list, cancel =====
  await tc('UI-03', 'Change seat to an Economy seat', 'Status Changed; price recalculated; amount due is negative (overpaid)', async () => {
    const r = await api('PUT', `/api/bookings/${b1.bookingId}/seat`, { token: alice.token, body: { seatId: f1.seat('4A') } });
    const bk = r.body?.booking;
    return { ok: r.status === 200 && bk.status === 'Changed' && bk.seat.seatNumber === '4A' && near(bk.pricing.total, 226) && near(bk.pricing.balanceDue, -84.75), actual: `HTTP ${r.status}, ${bk?.status}, seat ${bk?.seat?.seatNumber}, total ${bk?.pricing?.total}, balance ${bk?.pricing?.balanceDue}` };
  });
  await tc('UI-03', 'Change seat to one on a different flight', '400 Bad Request', async () => is(await api('PUT', `/api/bookings/${b1.bookingId}/seat`, { token: alice.token, body: { seatId: f2.seat('7A') } }), 400));
  await tc('UI-03', 'List current bookings', "Only the passenger's own bookings", async () => {
    const r = await api('GET', '/api/bookings?view=current', { token: alice.token });
    return is(r, 200, r.body.bookings.length > 0 && r.body.bookings.every((b) => b.userId === alice.id));
  });
  await tc('UI-03', 'Staff lists all bookings', 'Bookings from more than one passenger', async () => {
    const r = await api('GET', '/api/bookings', { token: staff.token });
    return is(r, 200, new Set(r.body.bookings.map((b) => b.userId)).size >= 2);
  });

  // ===== Auto-delete (UI-03) =====
  const adUser = await makeUser('Auto', 'Delete');
  const keepUser = await makeUser('Keep', 'Me');
  await api('PATCH', '/api/auth/me/preferences', { token: keepUser.token, body: { autoDeleteEnabled: false } });
  const { rows: [oldF] } = await pool.query(`INSERT INTO flights (flight_number, airline, departure_city, arrival_city, departure_datetime, arrival_datetime, base_price) VALUES ('OLD13','Old','A','B', now() - interval '13 months', now() - interval '13 months' + interval '2 hours', 100) RETURNING flight_id`);
  const mkOld = async (uid, ref, status) => {
    const { rows: [bk] } = await pool.query('INSERT INTO bookings (booking_reference, user_id, flight_id, status) VALUES ($1,$2,$3,$4) RETURNING booking_id', [ref, uid, oldF.flight_id, status]);
    await pool.query("INSERT INTO payments (booking_id, amount, status, receipt_number) VALUES ($1, 100, 'Paid', $2)", [bk.booking_id, 'RCP-AD-' + ref]);
    await pool.query("INSERT INTO booking_charges (booking_id, charge_type, description, amount) VALUES ($1, 'Base fare', 'Base fare', 100)", [bk.booking_id]);
    return bk.booking_id;
  };
  const oldPast = await mkOld(adUser.id, 'ADPAST', 'Confirmed');
  const oldCancelled = await mkOld(adUser.id, 'ADCANC', 'Cancelled');
  const oldKept = await mkOld(keepUser.id, 'ADKEEP', 'Confirmed');
  const exists = async (id) => (await pool.query('SELECT 1 FROM bookings WHERE booking_id=$1', [id])).rowCount === 1;
  await tc('UI-03', 'Auto-delete dry run', 'Lists the 2 eligible bookings, deletes nothing', async () => {
    const rows = await jobs.deleteExpiredBookings({ dryRun: true });
    const refs = rows.map((r) => r.bookingReference).sort();
    return { ok: refs.includes('ADPAST') && refs.includes('ADCANC') && !refs.includes('ADKEEP') && (await exists(oldPast)), actual: `would delete ${refs.filter((r) => r.startsWith('AD')).join(', ')}; ADPAST still exists: ${await exists(oldPast)}` };
  });
  await tc('UI-03', 'Retention can be changed (AUTO_DELETE_AFTER_MONTHS=14)', 'A 13-month-old booking is not eligible', async () => {
    process.env.AUTO_DELETE_AFTER_MONTHS = '14';
    const rows = await jobs.deleteExpiredBookings({ dryRun: true });
    delete process.env.AUTO_DELETE_AFTER_MONTHS;
    return { ok: !rows.some((r) => r.bookingReference === 'ADPAST'), actual: `${rows.filter((r) => r.bookingReference.startsWith('AD')).length} test bookings eligible` };
  });
  await tc('UI-03', 'Auto-delete removes past and cancelled bookings older than 12 months', 'ADPAST and ADCANC deleted', async () => {
    await jobs.deleteExpiredBookings();
    return { ok: !(await exists(oldPast)) && !(await exists(oldCancelled)), actual: `ADPAST exists: ${await exists(oldPast)}, ADCANC exists: ${await exists(oldCancelled)}` };
  });
  await tc('UI-03', 'Auto-delete skips passengers who opted out', 'ADKEEP still exists', async () => ({ ok: await exists(oldKept), actual: `ADKEEP exists: ${await exists(oldKept)}` }));
  await tc('UI-03', 'Deleting a booking also removes its payments and charges', 'No leftover rows', async () => {
    const { rows } = await pool.query("SELECT 1 FROM payments WHERE receipt_number IN ('RCP-AD-ADPAST','RCP-AD-ADCANC') UNION ALL SELECT 1 FROM booking_charges WHERE booking_id = ANY($1)", [[oldPast, oldCancelled]]);
    return { ok: rows.length === 0, actual: `${rows.length} leftover rows` };
  });
  await tc('UI-03', 'Auto-delete preference rejects a non-boolean', '400 Bad Request', async () => is(await api('PATCH', '/api/auth/me/preferences', { token: alice.token, body: { autoDeleteEnabled: 'no' } }), 400));

  // ===== UI-07 Cancellation policy =====
  const fp = await createFlight(staff, { flightNumber: 'TS0005', basePrice: 200 });
  await tc('UI-07', 'View the cancellation policy for a flight (public)', '200 OK; 4 tiers, longest notice first, each with a cancelBy time', async () => {
    const r = await api('GET', `/api/flights/${fp.flightId}/cancellation-policy`);
    const t = r.body?.tiers || [];
    return { ok: r.status === 200 && t.length === 4 && t[0].minHoursBeforeDeparture === 168 && t.every((x) => x.cancelBy && x.summary), actual: `HTTP ${r.status}, ${t.length} tiers: ${t.map((x) => x.minHoursBeforeDeparture + 'h').join(', ')}` };
  });
  await tc('UI-07', 'Policy and "if cancelled now" are shown in the price quote before booking', 'quote includes cancellationPolicy and ifCancelledNow (full refund > 7 days out)', async () => {
    const r = await api('GET', `/api/flights/${fp.flightId}/quote`);
    return { ok: r.status === 200 && r.body.cancellationPolicy?.tiers?.length === 4 && near(r.body.ifCancelledNow.refundAmount, 226) && r.body.ifCancelledNow.eligibleForRefund, actual: `refund if cancelled now ${r.body?.ifCancelledNow?.refundAmount}` };
  });
  await tc('UI-07', 'Policy for an unknown flight', '404 Not Found', async () => is(await api('GET', '/api/flights/999999/cancellation-policy'), 404));
  const tierCases = [
    ['more than 7 days before departure', 240, 0, 100, 226.0],
    ['about 4 days before departure (72h tier)', 100, 25, 100, 201.0],
    ['about 1.5 days before departure (24h tier)', 36, 50, 50, 63.0],
    ['12 hours before departure (no refund)', 12, 0, 0, 0],
  ];
  const tierBookings = [];
  for (const [label, hours, fee, pct, refund] of tierCases) {
    const f = await createFlight(staff, { flightNumber: 'TS' + (6000 + hours), departureDatetime: iso(hours), arrivalDatetime: iso(hours + 3) });
    const b = (await book(alice, f.flightId)).body.booking;
    tierBookings.push({ b, refund, label });
    await tc('UI-07', `Cancellation quote ${label}`, `Fee ${fee.toFixed(2)}, refund ${pct}% -> refund ${refund.toFixed(2)} (paid 226.00)`, async () => {
      const r = await api('GET', `/api/bookings/${b.bookingId}/cancellation-quote`, { token: alice.token });
      const q = r.body?.ifCancelledNow;
      return { ok: r.status === 200 && r.body.canCancel && near(q.feeAmount, fee) && q.refundPercent === pct && near(q.refundAmount, refund), actual: `fee ${q?.feeAmount}, ${q?.refundPercent}%, refund ${q?.refundAmount}` };
    });
  }
  await tc('UI-07', 'Cancellation quote for another passenger\'s booking', '404 Not Found', async () => is(await api('GET', `/api/bookings/${tierBookings[0].b.bookingId}/cancellation-quote`, { token: bob.token }), 404));
  await tc('UI-07', 'Cancel with a stale expected refund amount', '409 Conflict with the current quote; booking NOT cancelled', async () => {
    const t = tierBookings[1];
    const r = await api('POST', `/api/bookings/${t.b.bookingId}/cancel`, { token: alice.token, body: { expectedRefundAmount: 999 } });
    const { rows: [row] } = await pool.query('SELECT status FROM bookings WHERE booking_id=$1', [t.b.bookingId]);
    return { ok: r.status === 409 && row.status !== 'Cancelled' && near(r.body.details.ifCancelledNow.refundAmount, 201), actual: `HTTP ${r.status}, booking status ${row.status}` };
  });
  await tc('UI-07', 'Cancel applies the policy and saves it', 'Cancelled; refund_amount 201.00 and cancelled_at saved; seat freed', async () => {
    const t = tierBookings[1];
    const r = await api('POST', `/api/bookings/${t.b.bookingId}/cancel`, { token: alice.token, body: { expectedRefundAmount: 201 } });
    const { rows: [row] } = await pool.query('SELECT status, refund_amount, cancelled_at, seat_id FROM bookings WHERE booking_id=$1', [t.b.bookingId]);
    return { ok: r.status === 200 && row.status === 'Cancelled' && near(row.refund_amount, 201) && !!row.cancelled_at && row.seat_id === null && near(r.body.cancellation.refundAmount, 201), actual: `HTTP ${r.status}, ${row?.status}, refund_amount ${row?.refund_amount}, cancelled_at ${row?.cancelled_at ? 'set' : 'null'}` };
  });
  await tc('UI-07', 'Cancel inside the no-refund window', 'Cancelled with refund 0.00', async () => {
    const t = tierBookings[3];
    const r = await api('POST', `/api/bookings/${t.b.bookingId}/cancel`, { token: alice.token });
    return { ok: r.status === 200 && near(r.body.booking.refundAmount, 0) && r.body.booking.status === 'Cancelled', actual: `HTTP ${r.status}, refund ${r.body?.booking?.refundAmount}` };
  });
  await tc('UI-07', 'Cancel the same booking twice', '409 Conflict', async () => is(await api('POST', `/api/bookings/${tierBookings[1].b.bookingId}/cancel`, { token: alice.token }), 409));
  await tc('UI-07', 'Quote on a cancelled booking', 'canCancel false with a reason', async () => {
    const r = await api('GET', `/api/bookings/${tierBookings[1].b.bookingId}/cancellation-quote`, { token: alice.token });
    return { ok: r.status === 200 && r.body.canCancel === false && !!r.body.reason, actual: `canCancel ${r.body?.canCancel}, reason "${r.body?.reason}"` };
  });
  await tc('UI-07', 'No policy rows defined (unit check)', 'No refund, no fee', async () => {
    const q = calculateCancellation({ tiers: [], departure: iso(500), amountPaid: 226 });
    return { ok: q.refundAmount === 0 && q.feeAmount === 0 && !q.eligibleForRefund, actual: `refund ${q.refundAmount}, fee ${q.feeAmount}` };
  });
  await tc('UI-07', 'Fee larger than the refundable amount (unit check)', 'Refund is 0.00, never negative', async () => {
    const q = calculateCancellation({ tiers: [{ policyId: 1, minHoursBeforeDeparture: 0, feeAmount: 500, refundPercent: 100 }], departure: iso(48), amountPaid: 226 });
    return { ok: q.refundAmount === 0, actual: `refund ${q.refundAmount}` };
  });

  // ===== REP-05 Add / update flights =====
  const flightBody = { flightNumber: 'GF900', airline: 'Golden Air', departureCity: 'Toronto', arrivalCity: 'Calgary', departureDatetime: iso(480), arrivalDatetime: iso(484), basePrice: 299.5 };
  await tc('REP-05', 'Add a flight with every field missing', '400 listing each missing field', async () => {
    const r = await api('POST', '/api/staff/flights', { token: staff.token, body: {} });
    return { ok: r.status === 400 && ['flightNumber', 'airline', 'departureCity', 'arrivalCity', 'departureDatetime', 'arrivalDatetime', 'basePrice'].every((k) => r.body.details?.[k]), actual: `HTTP ${r.status}, fields: ${Object.keys(r.body?.details || {}).join(', ')}` };
  });
  for (const [label, patch, field] of [
    ['a date without a time zone', { departureDatetime: '2030-01-01T10:00:00' }, 'departureDatetime'],
    ['arrival before departure', { arrivalDatetime: iso(470) }, 'arrivalDatetime'],
    ['a departure in the past', { departureDatetime: iso(-5), arrivalDatetime: iso(-2) }, 'departureDatetime'],
    ['the same departure and arrival city', { arrivalCity: 'toronto' }, 'arrivalCity'],
    ['a negative price', { basePrice: -5 }, 'basePrice'],
  ]) {
    await tc('REP-05', `Add a flight with ${label}`, `400 with an error on ${field}`, async () => {
      const r = await api('POST', '/api/staff/flights', { token: staff.token, body: { ...flightBody, ...patch } });
      return { ok: r.status === 400 && !!r.body.details?.[field], actual: `HTTP ${r.status}, ${JSON.stringify(r.body?.details)}` };
    });
  }
  let gf;
  await tc('REP-05', 'Add a valid flight', '201 Created; 120 default seats; created_by is the staff member', async () => {
    const r = await api('POST', '/api/staff/flights', { token: staff.token, body: flightBody });
    gf = r.body?.flight;
    return { ok: r.status === 201 && r.body.seatCount === 120 && gf.createdBy === staff.id, actual: `HTTP ${r.status}, ${r.body?.seatCount} seats, createdBy ${gf?.createdBy}` };
  });
  await tc('REP-05', 'The new flight appears in passenger search', 'Found by city', async () => {
    const r = await api('GET', '/api/flights?departureCity=Toronto&arrivalCity=Calgary');
    return { ok: r.body.flights.some((f) => f.flightId === gf.flightId), actual: `${r.body.flights.length} flight(s) found` };
  });
  await tc('REP-05', 'Update the price', 'basePrice changes to 250', async () => {
    const r = await api('PATCH', `/api/staff/flights/${gf.flightId}`, { token: staff.token, body: { basePrice: 250 } });
    return { ok: r.status === 200 && r.body.flight.basePrice === 250, actual: `HTTP ${r.status}, price ${r.body?.flight?.basePrice}` };
  });
  await tc('REP-05', 'Update with an empty body', '400 Bad Request', async () => is(await api('PATCH', `/api/staff/flights/${gf.flightId}`, { token: staff.token, body: {} }), 400));
  await tc('REP-05', 'Edit a flight that already departed', '409 Conflict', async () => {
    const { rows: [pf] } = await pool.query(`INSERT INTO flights (flight_number, airline, departure_city, arrival_city, departure_datetime, arrival_datetime, base_price) VALUES ('PAST1','Old','A','B', now() - interval '2 days', now() - interval '2 days' + interval '2 hours', 100) RETURNING flight_id`);
    return is(await api('PATCH', `/api/staff/flights/${pf.flight_id}`, { token: staff.token, body: { basePrice: 1 } }), 409);
  });
  await tc('REP-05', 'Cancel a flight', 'Status Cancelled; hidden from search; cannot be booked (409)', async () => {
    const r = await api('PATCH', `/api/staff/flights/${gf.flightId}`, { token: staff.token, body: { status: 'Cancelled' } });
    const s = await api('GET', '/api/flights?departureCity=Toronto&arrivalCity=Calgary');
    const b = await book(alice, gf.flightId);
    return { ok: r.status === 200 && !s.body.flights.some((f) => f.flightId === gf.flightId) && b.status === 409, actual: `update ${r.status}, still in search: ${s.body.flights.some((f) => f.flightId === gf.flightId)}, booking attempt ${b.status}` };
  });
  await tc('REP-05', 'Custom seat map (5 rows x 2 columns)', '10 seats; 1A is Business with fee 100', async () => {
    const r = await api('POST', '/api/staff/flights', { token: staff.token, body: { ...flightBody, flightNumber: 'GF901', seatMap: { rows: 5, columns: 'ab', businessRows: 1, businessSeatFee: 100, economySeatFee: 20 } } });
    const seats = (await api('GET', `/api/flights/${r.body.flight.flightId}/seats`)).body.seats;
    return { ok: r.body.seatCount === 10 && seats[0].seatNumber === '1A' && seats[0].seatFee === 100 && seats[2].seatFee === 20, actual: `${r.body?.seatCount} seats, 1A fee ${seats[0]?.seatFee}` };
  });

  // ===== REP-04 / REP-03 / REP-02 / REP-06 on one flight =====
  const depDay = new Date(); depDay.setUTCDate(depDay.getUTCDate() + 10); depDay.setUTCHours(12, 0, 0, 0);
  const dep = depDay.toISOString();
  const yearsBefore = (years, extraDays = 0) => { const d = new Date(depDay); d.setUTCFullYear(d.getUTCFullYear() - years); d.setUTCDate(d.getUTCDate() + extraDays); return d.toISOString().slice(0, 10); };
  const fm = await createFlight(staff, { flightNumber: 'TS0100', departureDatetime: dep, arrivalDatetime: new Date(depDay.getTime() + 3 * HOUR).toISOString() });
  const adultA = await makeUser('Adam', 'Adult', { dateOfBirth: yearsBefore(18) });         // exactly 18 on departure day
  const adultG = await makeUser('Grace', 'Guardian', { dateOfBirth: yearsBefore(40) });
  const childB = await makeUser('Ben', 'Child', { dateOfBirth: yearsBefore(10) });
  const teenC = await makeUser('Tina', 'Teen', { dateOfBirth: yearsBefore(18, 1) });         // one day short of 18
  const noDob = await makeUser('Nora', 'NoDob');
  const childE = await makeUser('Eli', 'Kid', { dateOfBirth: yearsBefore(8) });
  const childF = await makeUser('Fay', 'Kid', { dateOfBirth: yearsBefore(9) });
  const inject = await makeUser('Eve', '=HYPERLINK("http://x.test","click")');
  const bA = (await book(adultA, fm.flightId, { seatId: fm.seat('1A'), accessibilityNotes: 'Needs wheelchair at gate' })).body.booking;
  const bG = (await book(adultG, fm.flightId, { seatId: fm.seat('1B') })).body.booking;
  const bB = (await book(childB, fm.flightId, { seatId: fm.seat('2A') })).body.booking;
  const bC = (await book(teenC, fm.flightId, { seatId: fm.seat('2B') })).body.booking;
  const bN = (await book(noDob, fm.flightId, { seatId: fm.seat('2C') })).body.booking;
  const bE = (await book(childE, fm.flightId, { seatId: fm.seat('3A'), accompanyBookingReference: bA.bookingReference.toLowerCase() })).body.booking;
  const bF = (await book(childF, fm.flightId, { seatId: fm.seat('3B'), accompanyBookingReference: bG.bookingReference })).body.booking;
  const bI = (await book(inject, fm.flightId, { seatId: fm.seat('3C') })).body.booking;
  const list = async (qs = '') => (await api('GET', `/api/staff/flights/${fm.flightId}/passengers${qs}`, { token: staff.token }));
  const byId = (r, uid) => r.body.passengers.find((p) => p.passengerId === uid);

  await tc('REP-04', 'Passenger list is ordered by passenger ID', 'passengerId ascending; each row has booking reference, seat, status', async () => {
    const r = await list();
    const ids = r.body.passengers.map((p) => p.passengerId);
    return { ok: r.status === 200 && ids.length === 8 && ids.every((v, i) => !i || ids[i - 1] <= v) && r.body.passengers.every((p) => p.bookingReference && p.seatNumber && p.status), actual: `${ids.length} passengers, ids ${ids.join(',')}` };
  });
  await tc('REP-04', 'Passenger list does not expose emails or passwords', 'No email/password fields', async () => ({ ok: !/email|password/i.test((await list()).text), actual: 'checked response text' }));
  await tc('REP-04', 'Download the passenger list as CSV', '200; text/csv; attachment filename passengers-TSxxxx-date.csv; header + 8 rows', async () => {
    const r = await api('GET', `/api/staff/flights/${fm.flightId}/passengers?format=csv`, { token: staff.token });
    const lines = r.text.replace(/^\ufeff/, '').trim().split('\r\n');
    return { ok: r.status === 200 && /^text\/csv/.test(r.headers.get('content-type')) && /attachment; filename="passengers-TS0100-\d{4}-\d{2}-\d{2}\.csv"/.test(r.headers.get('content-disposition')) && lines.length === 9 && lines[0].startsWith('Passenger ID,First name'), actual: `HTTP ${r.status}, ${r.headers.get('content-type')}, ${r.headers.get('content-disposition')}, ${lines.length} lines` };
  });
  await tc('REP-04', 'CSV neutralises spreadsheet formulas in names', 'A last name starting with "=" is written with a leading apostrophe', async () => {
    const r = await api('GET', `/api/staff/flights/${fm.flightId}/passengers?format=csv`, { token: staff.token });
    return { ok: r.text.includes("'=HYPERLINK") && !/,=HYPERLINK/.test(r.text), actual: r.text.split('\r\n').find((l) => l.includes('HYPERLINK')) };
  });
  await tc('REP-04', 'CSV respects the filters', 'checkInStatus=Checked in gives only the header (nobody checked in yet)', async () => {
    const r = await api('GET', `/api/staff/flights/${fm.flightId}/passengers?format=csv&checkInStatus=Checked%20in`, { token: staff.token });
    return { ok: r.text.trim().split('\r\n').length === 1, actual: `${r.text.trim().split('\r\n').length} line(s)` };
  });
  await tc('REP-04', 'Invalid download format', '400 Bad Request', async () => is(await list('?format=pdf'), 400));
  await tc('REP-04', 'Passenger list for an unknown flight', '404 Not Found', async () => is(await api('GET', '/api/staff/flights/999999/passengers', { token: staff.token }), 404));
  await tc('REP-04', 'Cancelled tickets are hidden unless requested', 'Cancel one booking: 7 listed by default, 8 with includeCancelled=true', async () => {
    await api('POST', `/api/bookings/${bI.bookingId}/cancel`, { token: inject.token });
    const a = await list(); const b = await list('?includeCancelled=true');
    return { ok: a.body.passengers.length === 7 && b.body.passengers.length === 8, actual: `${a.body.passengers.length} vs ${b.body.passengers.length}` };
  });

  await tc('REP-03', 'Accessibility overview identifies requests by seat number only', 'Seat 1A with its notes; no names, emails or user IDs', async () => {
    const r = await api('GET', `/api/staff/flights/${fm.flightId}/accessibility`, { token: staff.token });
    return { ok: r.status === 200 && r.body.requests.some((q) => q.seatNumber === '1A' && q.accessibilityNotes === 'Needs wheelchair at gate') && !/firstName|lastName|email|userId|passengerId/.test(JSON.stringify(r.body.requests)), actual: JSON.stringify(r.body?.requests) };
  });
  await tc('REP-03', 'Cancelled bookings are left out of the overview', 'Notes of a cancelled booking do not appear', async () => {
    const ff = await createFlight(staff, { flightNumber: 'TS0101' });
    const bb = (await book(alice, ff.flightId, { seatId: ff.seat('1A'), accessibilityNotes: 'HIDDEN-AFTER-CANCEL' })).body.booking;
    await api('POST', `/api/bookings/${bb.bookingId}/cancel`, { token: alice.token });
    const r = await api('GET', `/api/staff/flights/${ff.flightId}/accessibility`, { token: staff.token });
    return { ok: r.status === 200 && r.body.requests.length === 0, actual: `${r.body?.requests?.length} request(s)` };
  });

  await tc('REP-02', 'Passenger list shows check-in status and counts', 'All "Not checked in"; counts total 7, checkedIn 0', async () => {
    const r = await list();
    return { ok: r.body.passengers.every((p) => p.checkInStatus === 'Not checked in') && r.body.counts.total === 7 && r.body.counts.checkedIn === 0, actual: JSON.stringify(r.body.counts) };
  });
  await tc('REP-02', 'Staff marks a passenger as checked in', 'Status "Checked in" saved immediately; counts 1 of 7', async () => {
    const r = await api('PATCH', `/api/staff/bookings/${bB.bookingId}/check-in`, { token: staff.token, body: { checkedIn: true } });
    const { rows: [row] } = await pool.query('SELECT check_in_status FROM bookings WHERE booking_id=$1', [bB.bookingId]);
    return { ok: r.status === 200 && r.body.passenger.checkInStatus === 'Checked in' && row.check_in_status === 'Checked in' && r.body.counts.checkedIn === 1 && r.body.counts.total === 7, actual: `HTTP ${r.status}, DB ${row?.check_in_status}, counts ${JSON.stringify(r.body?.counts)}` };
  });
  await tc('REP-02', 'Checking in twice is harmless', '200 OK; still 1 checked in', async () => {
    const r = await api('PATCH', `/api/staff/bookings/${bB.bookingId}/check-in`, { token: staff.token });
    return is(r, 200, r.body.counts.checkedIn === 1);
  });
  await tc('REP-02', 'Filter the list by check-in status', '"Checked in" -> 1 passenger; "Not checked in" -> 6', async () => {
    const a = await list('?checkInStatus=Checked%20in'); const b = await list('?checkInStatus=not-checked-in');
    return { ok: a.body.passengers.length === 1 && b.body.passengers.length === 6 && a.body.counts.total === 7, actual: `${a.body.passengers.length} and ${b.body.passengers.length}; counts still total ${a.body.counts.total}` };
  });
  await tc('REP-02', 'Invalid check-in filter', '400 Bad Request', async () => is(await list('?checkInStatus=maybe'), 400));
  await tc('REP-02', 'Undo a check-in', 'Back to "Not checked in"; 0 checked in', async () => {
    const r = await api('PATCH', `/api/staff/bookings/${bB.bookingId}/check-in`, { token: staff.token, body: { checkedIn: false } });
    return is(r, 200, r.body.passenger.checkInStatus === 'Not checked in' && r.body.counts.checkedIn === 0);
  });
  await tc('REP-02', 'Check-in body that is not true/false', '400 Bad Request', async () => is(await api('PATCH', `/api/staff/bookings/${bB.bookingId}/check-in`, { token: staff.token, body: { checkedIn: 'yes' } }), 400));
  await tc('REP-02', 'Check in a cancelled booking', '409 Conflict', async () => is(await api('PATCH', `/api/staff/bookings/${bI.bookingId}/check-in`, { token: staff.token }), 409));
  await tc('REP-02', 'Check in a passenger on a flight that already departed', '409 Conflict', async () => {
    const { rows: [pf] } = await pool.query(`INSERT INTO flights (flight_number, airline, departure_city, arrival_city, departure_datetime, arrival_datetime, base_price) VALUES ('PAST2','Old','A','B', now() - interval '1 day', now() - interval '1 day' + interval '2 hours', 100) RETURNING flight_id`);
    const { rows: [pb] } = await pool.query("INSERT INTO bookings (booking_reference, user_id, flight_id, status) VALUES ('PASTCK',$1,$2,'Confirmed') RETURNING booking_id", [alice.id, pf.flight_id]);
    return is(await api('PATCH', `/api/staff/bookings/${pb.booking_id}/check-in`, { token: staff.token }), 409);
  });
  await tc('REP-02', 'Check in an unknown booking', '404 Not Found', async () => is(await api('PATCH', '/api/staff/bookings/999999/check-in', { token: staff.token }), 404));

  await tc('REP-06', 'Register with a date of birth', 'Stored and returned as YYYY-MM-DD', async () => ({ ok: childB.user.dateOfBirth === yearsBefore(10), actual: childB.user.dateOfBirth }));
  await tc('REP-06', 'Register with an impossible date of birth', '400 with an error on dateOfBirth', async () => {
    const r = await api('POST', '/api/auth/register', { body: { firstName: 'X', lastName: 'Y', email: `dob.${stamp}@test.com`, password: 'password1', dateOfBirth: '2020-02-31' } });
    return { ok: r.status === 400 && !!r.body.details?.dateOfBirth, actual: `HTTP ${r.status}, ${JSON.stringify(r.body?.details)}` };
  });
  await tc('REP-06', 'Register with a date of birth in the future', '400 Bad Request', async () => is(await api('POST', '/api/auth/register', { body: { firstName: 'X', lastName: 'Y', email: `fut.${stamp}@test.com`, password: 'password1', dateOfBirth: '2999-01-01' } }), 400));
  await tc('REP-06', 'Add a date of birth to an existing account', '200 OK; saved', async () => {
    const r = await api('PATCH', '/api/auth/me', { token: noDob.token, body: { dateOfBirth: yearsBefore(30) } });
    await api('PATCH', '/api/auth/me', { token: noDob.token, body: { dateOfBirth: null } });
    return is(r, 200, r.body.user.dateOfBirth === yearsBefore(30));
  });
  await tc('REP-06', 'A 10-year-old travelling alone is flagged', 'alert "Unaccompanied minor"', async () => {
    const p = byId(await list(), childB.id);
    return { ok: p.unaccompaniedMinor && p.alert === 'Unaccompanied minor' && p.ageAtDeparture === 10, actual: `age ${p?.ageAtDeparture}, alert ${p?.alert}` };
  });
  await tc('REP-06', 'A passenger one day short of 18 is flagged', 'age 17 -> flagged', async () => {
    const p = byId(await list(), teenC.id);
    return { ok: p.ageAtDeparture === 17 && p.unaccompaniedMinor, actual: `age ${p?.ageAtDeparture}, flagged ${p?.unaccompaniedMinor}` };
  });
  await tc('REP-06', 'A passenger who turns 18 on the departure day is an adult', 'age 18 -> not a minor', async () => {
    const p = byId(await list(), adultA.id);
    return { ok: p.ageAtDeparture === 18 && !p.isMinor && !p.alert, actual: `age ${p?.ageAtDeparture}, isMinor ${p?.isMinor}` };
  });
  await tc('REP-06', 'A minor linked to an adult booking is not flagged', 'Eli (linked to Adam, 18) is a minor but accompanied', async () => {
    const p = byId(await list(), childE.id);
    return { ok: p.isMinor && !p.unaccompaniedMinor && !p.alert, actual: `isMinor ${p?.isMinor}, flagged ${p?.unaccompaniedMinor}` };
  });
  await tc('REP-06', 'A passenger with no date of birth is not flagged', 'ageAtDeparture null, no alert', async () => {
    const p = byId(await list(), noDob.id);
    return { ok: p.ageAtDeparture === null && !p.alert, actual: `age ${p?.ageAtDeparture}, alert ${p?.alert}` };
  });
  await tc('REP-06', 'Counts and filter for unaccompanied minors', 'counts.unaccompaniedMinors = 2; filter returns Ben and Tina', async () => {
    const r = await list('?unaccompaniedMinors=true');
    const ids = r.body.passengers.map((p) => p.passengerId).sort();
    return { ok: r.body.counts.unaccompaniedMinors === 2 && JSON.stringify(ids) === JSON.stringify([childB.id, teenC.id].sort()), actual: `counts ${JSON.stringify(r.body.counts)}, filtered ids ${ids}` };
  });
  await tc('REP-06', 'The alert appears in the CSV download', 'Rows for Ben and Tina end with "Unaccompanied minor"', async () => {
    const r = await api('GET', `/api/staff/flights/${fm.flightId}/passengers?format=csv`, { token: staff.token });
    return { ok: r.text.split('\r\n').filter((l) => l.endsWith('Unaccompanied minor')).length === 2, actual: `${r.text.split('\r\n').filter((l) => l.endsWith('Unaccompanied minor')).length} flagged rows` };
  });
  await tc('REP-06', 'The accompanying adult cancels', 'Fay (9) becomes flagged automatically', async () => {
    await api('POST', `/api/bookings/${bG.bookingId}/cancel`, { token: adultG.token });
    const p = byId(await list(), childF.id);
    return { ok: p.unaccompaniedMinor, actual: `flagged ${p?.unaccompaniedMinor}` };
  });
  const otherFlight = await createFlight(staff, { flightNumber: 'TS0102' });
  const otherBooking = (await book(adultA, otherFlight.flightId)).body.booking;
  await tc('REP-06', 'Link to a booking on a different flight', '400 Bad Request', async () => is(await book(childB, fm.flightId, { accompanyBookingReference: otherBooking.bookingReference }), 400));
  await tc('REP-06', 'Link to a booking reference that does not exist', '400 Bad Request', async () => is(await book(childB, fm.flightId, { accompanyBookingReference: 'ZZZZZZ' }), 400));
  await tc('REP-06', 'Link to a cancelled booking', '400 Bad Request', async () => is(await book(childB, fm.flightId, { accompanyBookingReference: bG.bookingReference }), 400));

  // ===== REP-01 Popular routes =====
  const staffR = staff;
  const routeFlights = {};
  const mkRoute = async (key, from, to, count) => {
    const f = await createFlight(staffR, { flightNumber: 'RP' + key, airline: 'ReportAir', departureCity: from, arrivalCity: to, seatMap: { rows: 5, columns: 'ABCD' } });
    routeFlights[key] = f;
    for (let i = 0; i < count; i++) await book(alice, f.flightId, { seatId: f.seats[i].seatId });
    return f;
  };
  await mkRoute('1', 'Alpha-R', 'Beta-R', 3);
  await mkRoute('2', 'Alpha-R', 'Gamma-R', 1);
  await mkRoute('3', 'Delta-R', 'Beta-R', 2);
  const rep = (qs) => api('GET', `/api/staff/reports/routes?airline=ReportAir${qs}`, { token: staffR.token });
  await tc('REP-01', 'Top routes ranked by passengers', 'Alpha-R->Beta-R (3), Delta-R->Beta-R (2), Alpha-R->Gamma-R (1)', async () => {
    const r = await rep('');
    const rows = r.body?.results || [];
    return { ok: r.status === 200 && rows.length === 3 && rows[0].departureCity === 'Alpha-R' && rows[0].passengers === 3 && rows[1].passengers === 2 && rows[2].passengers === 1 && rows[0].rank === 1, actual: rows.map((x) => `${x.departureCity}->${x.arrivalCity}:${x.passengers}`).join(', ') };
  });
  await tc('REP-01', 'Top X: limit=1', 'Only the #1 route is returned', async () => {
    const r = await rep('&limit=1');
    return { ok: r.body.results.length === 1 && r.body.results[0].passengers === 3, actual: `${r.body?.results?.length} row(s)` };
  });
  await tc('REP-01', 'Popular departures', 'Alpha-R 4 passengers, Delta-R 2', async () => {
    const r = await rep('&groupBy=departure');
    return { ok: r.body.results[0].city === 'Alpha-R' && r.body.results[0].passengers === 4 && r.body.results[1].passengers === 2, actual: r.body?.results?.map((x) => `${x.city}:${x.passengers}`).join(', ') };
  });
  await tc('REP-01', 'Popular destinations', 'Beta-R 5 passengers, Gamma-R 1', async () => {
    const r = await rep('&groupBy=destination');
    return { ok: r.body.results[0].city === 'Beta-R' && r.body.results[0].passengers === 5 && r.body.results[1].passengers === 1, actual: r.body?.results?.map((x) => `${x.city}:${x.passengers}`).join(', ') };
  });
  await tc('REP-01', 'Filter by airline', 'A different airline returns nothing', async () => {
    const r = await api('GET', '/api/staff/reports/routes?airline=NoSuchAir', { token: staffR.token });
    return is(r, 200, r.body.results.length === 0);
  });
  await tc('REP-01', 'Filter by departure city', 'Only routes leaving Delta-R', async () => {
    const r = await rep('&departureCity=delta-r');
    return { ok: r.body.results.length === 1 && r.body.results[0].arrivalCity === 'Beta-R', actual: `${r.body?.results?.length} row(s)` };
  });
  await tc('REP-01', 'Filter by date range with no matching flights', 'Empty result', async () => {
    const r = await rep('&from=2001-01-01&to=2001-12-31');
    return is(r, 200, r.body.results.length === 0);
  });
  await tc('REP-01', 'Cancelled tickets are not counted', 'Cancel one Alpha-R->Beta-R ticket: 3 becomes 2', async () => {
    const { rows: [bk] } = await pool.query("SELECT booking_id FROM bookings WHERE flight_id=$1 AND status<>'Cancelled' LIMIT 1", [routeFlights['1'].flightId]);
    await api('POST', `/api/bookings/${bk.booking_id}/cancel`, { token: alice.token });
    const r = await rep('');
    const row = r.body.results.find((x) => x.departureCity === 'Alpha-R' && x.arrivalCity === 'Beta-R');
    return { ok: row.passengers === 2, actual: `passengers ${row?.passengers}` };
  });
  await tc('REP-01', 'passengersPerFlight is reported', 'passengers / flights, e.g. 2.0 for 1 flight with 2 passengers', async () => {
    const r = await rep('');
    const row = r.body.results.find((x) => x.departureCity === 'Delta-R');
    return { ok: row.flights === 1 && row.passengersPerFlight === 2, actual: `flights ${row?.flights}, per flight ${row?.passengersPerFlight}` };
  });
  await tc('REP-01', 'Invalid groupBy', '400 Bad Request', async () => is(await rep('&groupBy=moon'), 400));
  await tc('REP-01', 'limit=0', '400 Bad Request', async () => is(await rep('&limit=0'), 400));
  await tc('REP-01', 'Invalid date filter', '400 Bad Request', async () => is(await rep('&from=yesterday'), 400));
  await tc('REP-01', 'Filter options for the report dropdowns', 'Lists airlines and cities', async () => {
    const r = await api('GET', '/api/staff/reports/routes/options', { token: staffR.token });
    return is(r, 200, r.body.airlines.includes('ReportAir') && r.body.departureCities.includes('Alpha-R'));
  });

  // ===== Scheduled jobs =====
  await tc('UI-09', 'Confirmation-email job sends pending emails', 'No paid payment left with email_sent = false', async () => {
    const before = (await pool.query("SELECT COUNT(*)::int n FROM payments WHERE status='Paid' AND email_sent=false")).rows[0].n;
    await jobs.sendPendingConfirmationEmails();
    const after = (await pool.query("SELECT COUNT(*)::int n FROM payments WHERE status='Paid' AND email_sent=false")).rows[0].n;
    return { ok: before > 0 && after === 0, actual: `${before} pending before, ${after} after` };
  });
  await tc('UI-09', 'Stale-payment job releases an abandoned booking', 'A 30-minute-old Pending booking is cancelled and its seat freed; a fresh one is left alone', async () => {
    const ff = await createFlight(staff, { flightNumber: 'TS0103' });
    const mk = async (ref, seat, minutes) => {
      const { rows: [bk] } = await pool.query("INSERT INTO bookings (booking_reference, user_id, flight_id, seat_id, status, booked_at) VALUES ($1,$2,$3,$4,'Confirmed', now() - make_interval(mins => $5)) RETURNING booking_id", [ref, alice.id, ff.flightId, ff.seat(seat), minutes]);
      await pool.query("INSERT INTO payments (booking_id, amount, status) VALUES ($1, 100, 'Pending')", [bk.booking_id]);
      return bk.booking_id;
    };
    const old = await mk('STALE1', '7A', 30); const fresh = await mk('FRESH1', '7B', 1);
    await jobs.releaseStalePendingPayments();
    const o = (await pool.query('SELECT status, seat_id, cancelled_at FROM bookings WHERE booking_id=$1', [old])).rows[0];
    const f = (await pool.query('SELECT status, seat_id FROM bookings WHERE booking_id=$1', [fresh])).rows[0];
    return { ok: o.status === 'Cancelled' && o.seat_id === null && !!o.cancelled_at && f.status === 'Confirmed' && f.seat_id !== null, actual: `old ${o.status}, fresh ${f.status}` };
  });

  // ===== Results =====
  const passed = cases.filter((c) => c.result === 'Pass').length;
  const failed = cases.length - passed;
  console.log(`\n==== ${passed} of ${cases.length} test cases passed, ${failed} failed ====`);
  const outDir = path.join(__dirname, 'results');
  fs.mkdirSync(outDir, { recursive: true });
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  fs.writeFileSync(path.join(outDir, 'test-cases.csv'), ['Test ID,Story,Test case,Expected result,Actual result,Result', ...cases.map((c) => [c.id, c.story, c.name, c.expected, c.actual, c.result].map(q).join(','))].join('\n') + '\n');
  const md = (v) => String(v).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  fs.writeFileSync(path.join(outDir, 'test-cases.md'), `# Test cases and results\n\nRun on ${new Date().toISOString()} - ${passed} of ${cases.length} passed.\n\n| Test ID | Story | Test case | Expected result | Actual result | Result |\n|---|---|---|---|---|---|\n${cases.map((c) => `| ${c.id} | ${c.story} | ${md(c.name)} | ${md(c.expected)} | ${md(c.actual)} | ${c.result} |`).join('\n')}\n`);
  console.log(`Wrote ${path.join('tests', 'results', 'test-cases.csv')} and test-cases.md`);
  server.close();
  await pool.end();
  process.exit(failed ? 1 : 0);
})().catch((err) => { console.error('TEST RUN CRASHED', err); process.exit(2); });
