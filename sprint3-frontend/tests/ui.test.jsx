// Front-end tests of the Sprint 2 feedback screens, run in a simulated browser (jsdom) against the REAL API:
//   1. a passenger changes their seat   2. the auto-delete switch is saved   3. staff list passengers, check one in,
//   see the unaccompanied-minor alert and download the CSV.
//
// These tests WRITE data, so use a LOCAL test database and a back end connected to it:
//   a) create a local database, then load ../backend-database/sql/SqlScripts.txt and
//      ../sprint3-backend/db/migration-sprint3.sql into it (see sprint3-backend/tests/run-tests.js)
//   b) start the back end against it:  PORT=3300 JWT_SECRET=test SUPABASE_DB_URL=<local url> DISABLE_JOBS=true npm start
//   c) install the test tools once:    npm install -D vitest jsdom @testing-library/react @testing-library/user-event @testing-library/dom
//   d) run:  TEST_DATABASE_URL=<local url> npx vitest run --config tests/vitest.config.js
// (the tests need the `psql` command to promote one test user to the Staff role)
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { execSync } from 'node:child_process'
import App from '../src/App.jsx'

const API = process.env.TEST_API_URL || 'http://localhost:3300'
const realFetch = globalThis.fetch
// The app calls relative URLs (/api/...); point them at the real back end for this test.
globalThis.fetch = (url, opts) => realFetch(typeof url === 'string' && url.startsWith('/') ? API + url : url, opts)

async function call(method, path, token, body) {
  const r = await realFetch(`${API}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, ...(await r.json().catch(() => ({}))) }
}
const stamp = Date.now().toString(36)
const iso = (h) => new Date(Date.now() + h * 36e5).toISOString()
const card = { cardholderName: 'Test Person', cardBrand: 'Visa', cardLastFour: '4242' }
const ctx = {}

beforeAll(async () => {
  const reg = async (first, last, extra = {}) => (await call('POST', '/auth/register', null, { firstName: first, lastName: last, email: `${first.toLowerCase()}.${stamp}@test.com`, password: 'password1', ...extra }))
  const staff = await reg('Sam', 'Staff'); ctx.staffToken = staff.token
  execSync(`psql "${process.env.TEST_DATABASE_URL}" -c "UPDATE users SET role='Staff' WHERE user_id=${staff.user.userId}"`)
  const pat = await reg('Pat', 'Passenger'); ctx.patToken = pat.token
  const kid = await reg('Kim', 'Minor', { dateOfBirth: '2016-03-04' }); ctx.kidToken = kid.token
  const f = await call('POST', '/staff/flights', ctx.staffToken, { flightNumber: 'UI0001', airline: 'UiAir', departureCity: 'Alpha', arrivalCity: 'Beta', departureDatetime: iso(240), arrivalDatetime: iso(243), basePrice: 200, seatMap: { rows: 6, columns: 'ABCD', businessRows: 1, businessSeatFee: 75 } })
  ctx.flightId = f.flight.flightId
  const seats = (await call('GET', `/flights/${ctx.flightId}/seats`)).seats
  ctx.seat = (n) => seats.find((s) => s.seatNumber === n).seatId
  const b = await call('POST', '/bookings', ctx.patToken, { flightId: ctx.flightId, seatId: ctx.seat('2A'), paymentDetails: card })
  ctx.patBooking = b.booking
  const k = await call('POST', '/bookings', ctx.kidToken, { flightId: ctx.flightId, seatId: ctx.seat('3A'), paymentDetails: card })
  expect(b.status ?? 201).toBeTruthy(); expect(k.booking).toBeTruthy()
})

const open = (path, token) => { localStorage.setItem('gf_token', token); return render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>) }
afterEach(() => localStorage.clear())

test('Sprint 2 feedback: a passenger can CHANGE THEIR SEAT from My Bookings', async () => {
  const user = userEvent.setup()
  open('/my-bookings', ctx.patToken)
  await user.click(await screen.findByRole('button', { name: 'Change seat' }))
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText(/Current seat: 2A/)).toBeTruthy()
  await user.click(await within(dialog).findByRole('button', { name: /^4A/ }))
  await user.click(within(dialog).getByRole('button', { name: 'Move to 4A' }))
  await screen.findByText(/Seat changed to 4A/)
  const after = await call('GET', `/bookings/${ctx.patBooking.bookingId}`, ctx.patToken)
  expect(after.booking.seat.seatNumber).toBe('4A')
  expect(after.booking.status).toBe('Changed')
})

test('Sprint 2 feedback: the passenger can turn AUTO-DELETE off and the setting is saved', async () => {
  const user = userEvent.setup()
  open('/my-bookings', ctx.patToken)
  const box = await screen.findByRole('checkbox')
  expect(box.checked).toBe(true)
  await user.click(box)
  await screen.findByText(/your old bookings will be kept/i)
  expect((await call('GET', '/auth/me', ctx.patToken)).user.autoDeleteEnabled).toBe(false)
})

test('Sprint 2 feedback: staff see the passenger list, check a passenger in, see the minor alert and DOWNLOAD the CSV', async () => {
  const user = userEvent.setup()
  const downloads = []
  URL.createObjectURL = vi.fn(() => 'blob:test'); URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { downloads.push(this.download) })

  open('/staff/passengers', ctx.staffToken)
  const select = await screen.findByLabelText('Flight')
  await screen.findByRole('option', { name: /UI0001/ })
  await user.selectOptions(select, String(ctx.flightId))

  const patRow = (await screen.findByText(/Pat Passenger/)).closest('tr')
  expect(within(patRow).getByText('Not checked in')).toBeTruthy()
  expect(screen.getByText('0 of 2')).toBeTruthy()
  expect(screen.getByText(/⚠ Unaccompanied minor/)).toBeTruthy()

  await user.click(within(patRow).getByRole('button', { name: 'Check in' }))
  await waitFor(() => expect(within(screen.getByText(/Pat Passenger/).closest('tr')).getByText('Checked in')).toBeTruthy())
  expect(screen.getByText('1 of 2')).toBeTruthy()
  expect((await call('GET', `/bookings/${ctx.patBooking.bookingId}`, ctx.patToken)).booking.checkInStatus).toBe('Checked in')

  await user.click(screen.getByLabelText(/Unaccompanied minors only/))
  await waitFor(() => expect(screen.queryByText(/Pat Passenger/)).toBeNull())
  expect(screen.getByText(/Kim Minor/)).toBeTruthy()

  await user.click(screen.getByRole('button', { name: /Download CSV/ }))
  await waitFor(() => expect(downloads.length).toBe(1))
  expect(downloads[0]).toMatch(/^passengers-UI0001-\d{4}-\d{2}-\d{2}\.csv$/)
})
