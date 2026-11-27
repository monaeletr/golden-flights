const express = require('express');
const { pool, withTransaction } = require('../db');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { HttpError, asyncHandler, parseId, csvCell, round2 } = require('../utils');
const { FLIGHT_COLUMNS } = require('../flightSql');

// Everything here is for staff only (UI-02). Each route also names the specific permission it needs.
const router = express.Router();
router.use(authenticate);

const STATUSES = ['Scheduled', 'Cancelled'];
const HAS_TIMEZONE = /(Z|[+-]\d{2}:?\d{2})$/i;
const SEAT_ORDER = `NULLIF(regexp_replace(s.seat_number, '\\D', '', 'g'), '')::int NULLS LAST, s.seat_number`;

// ---------- validation helpers (REP-05) ----------

function readText(body, key, max, errors) {
  const v = body[key];
  if (typeof v !== 'string' || !v.trim()) {
    errors[key] = 'Required';
  } else if (v.trim().length > max) {
    errors[key] = `At most ${max} characters`;
  } else {
    return v.trim();
  }
  return undefined;
}

function readDate(body, key, errors) {
  const v = body[key];
  const date = typeof v === 'string' && HAS_TIMEZONE.test(v.trim()) ? new Date(v.trim()) : null;
  if (!date || isNaN(date)) {
    errors[key] = 'Must be an ISO date-time with a time zone, e.g. 2026-12-01T09:30:00-05:00';
    return undefined;
  }
  return date;
}

function readPrice(value, key, errors) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 99999999.99) {
    errors[key] = 'Must be a number between 0 and 99999999.99';
    return undefined;
  }
  return Math.round(value * 100) / 100;
}

// Reads the flight fields present in `body`. With partial = true, missing fields are allowed (PATCH).
function readFlightFields(body, errors, { partial }) {
  const out = {};
  const wanted = (key) => !partial || body[key] !== undefined;

  for (const [key, column, max] of [
    ['flightNumber', 'flight_number', 20],
    ['airline', 'airline', 100],
    ['departureCity', 'departure_city', 100],
    ['arrivalCity', 'arrival_city', 100],
  ]) {
    if (wanted(key)) {
      const v = readText(body, key, max, errors);
      if (v !== undefined) out[column] = v;
    }
  }
  for (const [key, column] of [
    ['departureDatetime', 'departure_datetime'],
    ['arrivalDatetime', 'arrival_datetime'],
  ]) {
    if (wanted(key)) {
      const v = readDate(body, key, errors);
      if (v !== undefined) out[column] = v;
    }
  }
  if (wanted('basePrice')) {
    const v = readPrice(body.basePrice, 'basePrice', errors);
    if (v !== undefined) out.base_price = v;
  }
  if (body.status !== undefined) {
    if (!STATUSES.includes(body.status)) errors.status = `Must be one of: ${STATUSES.join(', ')}`;
    else out.status = body.status;
  }
  return out;
}

// Rules that involve more than one field. `flight` holds the final values (existing + changes).
function checkFlightRules(flight, errors) {
  const { departure_datetime: dep, arrival_datetime: arr, departure_city: from, arrival_city: to } = flight;
  if (dep && arr && arr <= dep && !errors.arrivalDatetime) errors.arrivalDatetime = 'Must be after the departure time';
  if (from && to && from.toLowerCase() === to.toLowerCase() && !errors.arrivalCity) {
    errors.arrivalCity = 'Must be different from the departure city';
  }
}

// Optional seat map generated with a new flight so passengers can pick seats (UI-05).
// Defaults: 20 rows, columns A-F, first 3 rows Business, all seat fees 0. rows: 0 means no seats.
function readSeatMap(input, errors) {
  const map = input === undefined ? {} : input;
  if (typeof map !== 'object' || map === null || Array.isArray(map)) {
    errors.seatMap = 'Must be an object';
    return null;
  }
  const rows = map.rows === undefined ? 20 : map.rows;
  if (!Number.isInteger(rows) || rows < 0 || rows > 60) errors['seatMap.rows'] = 'Must be a whole number from 0 to 60';

  const columns = (map.columns === undefined ? 'ABCDEF' : String(map.columns)).toUpperCase();
  if (!/^[A-Z]{1,10}$/.test(columns) || new Set(columns).size !== columns.length) {
    errors['seatMap.columns'] = 'Must be 1-10 different letters, e.g. "ABCDEF"';
  }

  const businessRows = map.businessRows === undefined ? Math.min(3, Number.isInteger(rows) ? rows : 0) : map.businessRows;
  if (!Number.isInteger(businessRows) || businessRows < 0 || businessRows > (Number.isInteger(rows) ? rows : 0)) {
    errors['seatMap.businessRows'] = 'Must be a whole number from 0 up to the number of rows';
  }

  const fees = {};
  for (const key of ['businessSeatFee', 'economySeatFee']) {
    const v = map[key] === undefined ? 0 : map[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 99999999.99) {
      errors[`seatMap.${key}`] = 'Must be a number 0 or more';
    }
    fees[key] = Math.round(Number(v) * 100) / 100;
  }
  return { rows, columns, businessRows, ...fees };
}

async function fetchFlight(db, flightId) {
  const { rows: [flight] } = await db.query(
    `SELECT ${FLIGHT_COLUMNS}, f.created_by AS "createdBy" FROM flights f WHERE f.flight_id = $1`,
    [flightId]
  );
  return flight || null;
}

// ---------- REP-05: add and update flights ----------

// All flights including cancelled and past ones, with seat and booking counts, for the staff screen.
router.get(
  '/flights',
  requirePermission('flights:manage'),
  asyncHandler(async (req, res) => {
    const params = [];
    let where = 'TRUE';
    if (req.query.status !== undefined) {
      if (!STATUSES.includes(req.query.status)) throw new HttpError(400, `status must be one of: ${STATUSES.join(', ')}`);
      params.push(req.query.status);
      where = 'f.status = $1';
    }
    const { rows } = await pool.query(
      `SELECT ${FLIGHT_COLUMNS},
              f.created_by AS "createdBy",
              (SELECT COUNT(*) FROM seats s WHERE s.flight_id = f.flight_id)::int AS "totalSeats",
              (SELECT COUNT(*) FROM bookings b
                WHERE b.flight_id = f.flight_id AND b.status <> 'Cancelled')::int AS "activeBookings"
         FROM flights f
        WHERE ${where}
        ORDER BY f.departure_datetime DESC
        LIMIT 200`,
      params
    );
    res.json({ flights: rows });
  })
);

// Body: { flightNumber, airline, departureCity, arrivalCity, departureDatetime, arrivalDatetime,
//         basePrice, status?, seatMap?: { rows, columns, businessRows, businessSeatFee, economySeatFee } }
router.post(
  '/flights',
  requirePermission('flights:manage'),
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const errors = {};
    const fields = readFlightFields(body, errors, { partial: false });
    const seatMap = readSeatMap(body.seatMap, errors);
    checkFlightRules(fields, errors);
    if (fields.departure_datetime && fields.departure_datetime <= new Date()) {
      errors.departureDatetime = 'Must be in the future';
    }
    if (Object.keys(errors).length) throw new HttpError(400, 'Validation failed', errors);

    const flightId = await withTransaction(async (client) => {
      const { rows: [created] } = await client.query(
        `INSERT INTO flights (flight_number, airline, departure_city, arrival_city,
                              departure_datetime, arrival_datetime, base_price, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING flight_id`,
        [
          fields.flight_number,
          fields.airline,
          fields.departure_city,
          fields.arrival_city,
          fields.departure_datetime,
          fields.arrival_datetime,
          fields.base_price,
          fields.status || 'Scheduled',
          req.user.userId,
        ]
      );

      if (seatMap.rows > 0) {
        await client.query(
          `INSERT INTO seats (flight_id, seat_number, seat_class, seat_fee)
           SELECT $1::int,
                  r::text || l,
                  CASE WHEN r <= $3::int THEN 'Business' ELSE 'Economy' END,
                  CASE WHEN r <= $3::int THEN $4::numeric ELSE $5::numeric END
             FROM generate_series(1, $2::int) AS r
            CROSS JOIN unnest($6::text[]) AS l`,
          [
            created.flight_id,
            seatMap.rows,
            seatMap.businessRows,
            seatMap.businessSeatFee,
            seatMap.economySeatFee,
            seatMap.columns.split(''),
          ]
        );
      }
      return created.flight_id;
    });

    const flight = await fetchFlight(pool, flightId);
    const { rows: [{ count }] } = await pool.query('SELECT COUNT(*)::int AS count FROM seats WHERE flight_id = $1', [flightId]);
    res.status(201).json({ flight, seatCount: count });
  })
);

// Update any of the same fields (all optional). Setting status to "Cancelled" removes the flight from
// passenger search; existing bookings are kept (refunds belong to the cancellation work in Sprint 3).
router.patch(
  '/flights/:flightId',
  requirePermission('flights:manage'),
  asyncHandler(async (req, res) => {
    const flightId = parseId(req.params.flightId, 'flightId');
    const body = req.body || {};
    const errors = {};
    const changes = readFlightFields(body, errors, { partial: true });
    if (Object.keys(errors).length) throw new HttpError(400, 'Validation failed', errors);
    if (Object.keys(changes).length === 0) throw new HttpError(400, 'Send at least one field to update');

    await withTransaction(async (client) => {
      const { rows: [current] } = await client.query('SELECT * FROM flights WHERE flight_id = $1 FOR UPDATE', [flightId]);
      if (!current) throw new HttpError(404, 'Flight not found');
      if (new Date(current.departure_datetime) <= new Date()) {
        throw new HttpError(409, 'This flight has already departed and can no longer be edited');
      }

      const merged = { ...current, ...changes };
      checkFlightRules(merged, errors);
      if (changes.departure_datetime && changes.departure_datetime <= new Date()) {
        errors.departureDatetime = 'Must be in the future';
      }
      if (Object.keys(errors).length) throw new HttpError(400, 'Validation failed', errors);

      // Column names come from the fixed whitelist in readFlightFields, never from user input.
      const columns = Object.keys(changes);
      const setSql = columns.map((c, i) => `${c} = $${i + 2}`).join(', ');
      await client.query(`UPDATE flights SET ${setSql} WHERE flight_id = $1`, [flightId, ...columns.map((c) => changes[c])]);
    });

    res.json({ flight: await fetchFlight(pool, flightId) });
  })
);

// ---------- REP-04 / REP-02 / REP-06: passenger list, check-in, minors ----------

const CHECK_IN_STATUSES = ['Not checked in', 'Checked in'];

// Accepts "Checked in", "checked-in", "not checked in", ... and returns the exact stored value.
function normalizeCheckInStatus(value) {
  const key = String(value).toLowerCase().replace(/[\s_-]+/g, '');
  if (key === 'checkedin') return 'Checked in';
  if (key === 'notcheckedin') return 'Not checked in';
  throw new HttpError(400, `checkInStatus must be one of: ${CHECK_IN_STATUSES.join(', ')}`);
}

// REP-06: a passenger is a "minor" below this age on the day of departure (default 18).
function minorAgeLimit() {
  const n = Number(process.env.MINOR_AGE_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : 18;
}

// Every ticket (booking) on a flight, with check-in status and the REP-06 minor alert.
// An "unaccompanied minor" is a passenger under the age limit with a known date of birth who is NOT
// linked (in either direction, via accompanied_by_booking_id) to an active adult booking on the same flight.
// Passengers with no date of birth are not flagged: their age is unknown (ageAtDeparture is null).
async function loadPassengers(db, flightId, includeCancelled) {
  const limit = minorAgeLimit();
  const { rows } = await db.query(
    `SELECT b.booking_id AS "bookingId",
            u.user_id AS "passengerId",
            u.first_name AS "firstName",
            u.last_name AS "lastName",
            b.booking_reference AS "bookingReference",
            s.seat_number AS "seatNumber",
            s.seat_class AS "seatClass",
            b.status,
            b.check_in_status AS "checkInStatus",
            CASE WHEN u.date_of_birth IS NULL THEN NULL
                 ELSE EXTRACT(YEAR FROM age(f.departure_datetime::date, u.date_of_birth))::int END AS age,
            EXISTS (
              SELECT 1
                FROM bookings x
                JOIN users xu ON xu.user_id = x.user_id
               WHERE x.flight_id = b.flight_id
                 AND x.status <> 'Cancelled'
                 AND xu.date_of_birth IS NOT NULL
                 AND EXTRACT(YEAR FROM age(f.departure_datetime::date, xu.date_of_birth)) >= $3::int
                 AND (x.booking_id = b.accompanied_by_booking_id OR x.accompanied_by_booking_id = b.booking_id)
            ) AS "hasAdultCompanion"
       FROM bookings b
       JOIN flights f ON f.flight_id = b.flight_id
       JOIN users u ON u.user_id = b.user_id
       LEFT JOIN seats s ON s.seat_id = b.seat_id
      WHERE b.flight_id = $1
        AND ($2::boolean OR b.status <> 'Cancelled')
      ORDER BY u.user_id, b.booking_id`,
    [flightId, includeCancelled, limit]
  );

  return rows.map(({ age, hasAdultCompanion, ...row }) => {
    const isMinor = age !== null && age < limit;
    const unaccompaniedMinor = isMinor && !hasAdultCompanion && row.status !== 'Cancelled';
    return {
      ...row,
      ageAtDeparture: age,
      isMinor,
      unaccompaniedMinor,
      alert: unaccompaniedMinor ? 'Unaccompanied minor' : null,
    };
  });
}

function passengerCounts(passengers) {
  const active = passengers.filter((p) => p.status !== 'Cancelled');
  const checkedIn = active.filter((p) => p.checkInStatus === 'Checked in').length;
  return {
    total: active.length,
    checkedIn,
    notCheckedIn: active.length - checkedIn,
    minors: active.filter((p) => p.isMinor).length,
    unaccompaniedMinors: active.filter((p) => p.unaccompaniedMinor).length,
  };
}

function passengersToCsv(passengers) {
  const header = [
    'Passenger ID', 'First name', 'Last name', 'Booking reference', 'Seat', 'Class',
    'Booking status', 'Check-in status', 'Age at departure', 'Alert',
  ];
  const lines = passengers.map((p) =>
    [
      p.passengerId, p.firstName, p.lastName, p.bookingReference, p.seatNumber, p.seatClass,
      p.status, p.checkInStatus, p.ageAtDeparture, p.alert,
    ].map(csvCell).join(',')
  );
  // The BOM makes Excel read accented names correctly; CRLF is the CSV standard line ending.
  return '\ufeff' + [header.map(csvCell).join(','), ...lines].join('\r\n') + '\r\n';
}

// Passenger list by passenger ID (users.user_id), one row per ticket (booking).
//   ?includeCancelled=true       also list cancelled tickets
//   ?checkInStatus=Checked in    or "Not checked in"   (REP-02 filter)
//   ?unaccompaniedMinors=true    only passengers flagged by REP-06
//   ?format=csv                  download the (filtered) list as a CSV file (REP-04)
// "counts" always describes ALL active passengers on the flight, whatever filter is used.
router.get(
  '/flights/:flightId/passengers',
  requirePermission('passengers:read'),
  asyncHandler(async (req, res) => {
    const flightId = parseId(req.params.flightId, 'flightId');
    const flight = await fetchFlight(pool, flightId);
    if (!flight) throw new HttpError(404, 'Flight not found');

    const format = req.query.format === undefined ? 'json' : String(req.query.format).toLowerCase();
    if (!['json', 'csv'].includes(format)) throw new HttpError(400, 'format must be json or csv');

    const includeCancelled = req.query.includeCancelled === 'true';
    const all = await loadPassengers(pool, flightId, includeCancelled);
    const counts = passengerCounts(all);

    let passengers = all;
    if (req.query.checkInStatus !== undefined) {
      const wanted = normalizeCheckInStatus(req.query.checkInStatus);
      passengers = passengers.filter((p) => p.checkInStatus === wanted);
    }
    if (req.query.unaccompaniedMinors === 'true') passengers = passengers.filter((p) => p.unaccompaniedMinor);

    if (format === 'csv') {
      const safeNumber = String(flight.flightNumber).replace(/[^A-Za-z0-9_-]/g, '');
      const day = new Date(flight.departureDatetime).toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="passengers-${safeNumber}-${day}.csv"`);
      return res.send(passengersToCsv(passengers));
    }
    res.json({ flight, counts, passengers });
  })
);

// REP-02: mark a passenger as checked in (or undo it). Body: { checkedIn: true | false } (default true)
// The change is saved immediately; the response carries the updated checked-in count for the flight.
router.patch(
  '/bookings/:bookingId/check-in',
  requirePermission('passengers:checkin'),
  asyncHandler(async (req, res) => {
    const bookingId = parseId(req.params.bookingId, 'bookingId');
    const checkedIn = req.body?.checkedIn === undefined ? true : req.body.checkedIn;
    if (typeof checkedIn !== 'boolean') throw new HttpError(400, 'checkedIn must be true or false');
    const newStatus = checkedIn ? 'Checked in' : 'Not checked in';

    const flightId = await withTransaction(async (client) => {
      const { rows: [b] } = await client.query(
        `SELECT b.booking_id, b.flight_id, b.status, b.check_in_status,
                f.departure_datetime, f.status AS flight_status
           FROM bookings b
           JOIN flights f ON f.flight_id = b.flight_id
          WHERE b.booking_id = $1
            FOR UPDATE OF b`,
        [bookingId]
      );
      if (!b) throw new HttpError(404, 'Booking not found');
      if (b.status === 'Cancelled') throw new HttpError(409, 'This booking has been cancelled');
      if (b.flight_status === 'Cancelled') throw new HttpError(409, 'This flight has been cancelled');
      if (new Date(b.departure_datetime) <= new Date()) throw new HttpError(409, 'This flight has already departed');

      if (b.check_in_status !== newStatus) {
        await client.query(
          'UPDATE bookings SET check_in_status = $2, updated_at = now() WHERE booking_id = $1',
          [bookingId, newStatus]
        );
      }
      return b.flight_id;
    });

    const passengers = await loadPassengers(pool, flightId, false);
    const passenger = passengers.find((p) => p.bookingId === bookingId);
    res.json({ passenger, counts: passengerCounts(passengers) });
  })
);

// ---------- REP-01: popular routes ----------

const REPORT_GROUPS = ['route', 'departure', 'destination'];

// GET /api/staff/reports/routes
//   ?groupBy=route (default) | departure | destination     popular routes, departure cities or destinations
//   ?limit=10                                              top X (1-100)
//   ?airline=WestJet  &departureCity=Toronto  &arrivalCity=Vancouver   filters
//   ?from=2026-01-01  &to=2026-12-31                       flights departing in this date range (UTC days)
// "passengers" = active (not cancelled) tickets; cancelled flights are left out.
// "passengersPerFlight" helps spot routes that need more flights.
router.get(
  '/reports/routes',
  requirePermission('reports:routes'),
  asyncHandler(async (req, res) => {
    const groupBy = req.query.groupBy === undefined ? 'route' : String(req.query.groupBy);
    if (!REPORT_GROUPS.includes(groupBy)) throw new HttpError(400, `groupBy must be one of: ${REPORT_GROUPS.join(', ')}`);

    const limit = req.query.limit === undefined ? 10 : Number(req.query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new HttpError(400, 'limit must be a whole number from 1 to 100');

    const where = [`f.status <> 'Cancelled'`];
    const params = [];
    const add = (sql, value) => {
      params.push(value);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (req.query.airline) add('LOWER(f.airline) = LOWER(?)', String(req.query.airline).trim());
    if (req.query.departureCity) add('LOWER(f.departure_city) = LOWER(?)', String(req.query.departureCity).trim());
    if (req.query.arrivalCity) add('LOWER(f.arrival_city) = LOWER(?)', String(req.query.arrivalCity).trim());
    for (const [key, op, extraMs] of [['from', '>=', 0], ['to', '<', 24 * 60 * 60 * 1000]]) {
      if (req.query[key] === undefined) continue;
      const day = String(req.query[key]);
      const start = new Date(`${day}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(start) || start.toISOString().slice(0, 10) !== day) {
        throw new HttpError(400, `${key} must be a valid YYYY-MM-DD`);
      }
      add(`f.departure_datetime ${op} ?`, new Date(start.getTime() + extraMs));
    }

    const groups = {
      route: { select: 'MIN(f.departure_city) AS "departureCity", MIN(f.arrival_city) AS "arrivalCity"', by: 'LOWER(f.departure_city), LOWER(f.arrival_city)', tie: '"departureCity", "arrivalCity"' },
      departure: { select: 'MIN(f.departure_city) AS "city"', by: 'LOWER(f.departure_city)', tie: '"city"' },
      destination: { select: 'MIN(f.arrival_city) AS "city"', by: 'LOWER(f.arrival_city)', tie: '"city"' },
    }[groupBy];

    params.push(limit);
    const { rows } = await pool.query(
      `SELECT ${groups.select},
              COUNT(b.booking_id)::int AS passengers,
              COUNT(DISTINCT f.flight_id)::int AS flights
         FROM flights f
         LEFT JOIN bookings b ON b.flight_id = f.flight_id AND b.status <> 'Cancelled'
        WHERE ${where.join(' AND ')}
        GROUP BY ${groups.by}
        ORDER BY passengers DESC, ${groups.tie}
        LIMIT $${params.length}`,
      params
    );

    res.json({
      groupBy,
      limit,
      results: rows.map((r, i) => ({
        rank: i + 1,
        ...r,
        passengersPerFlight: r.flights ? round2(r.passengers / r.flights) : 0,
      })),
    });
  })
);

// Values for the report's filter dropdowns.
router.get(
  '/reports/routes/options',
  requirePermission('reports:routes'),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT ARRAY(SELECT DISTINCT airline FROM flights WHERE status <> 'Cancelled' ORDER BY 1) AS airlines,
              ARRAY(SELECT DISTINCT departure_city FROM flights WHERE status <> 'Cancelled' ORDER BY 1) AS "departureCities",
              ARRAY(SELECT DISTINCT arrival_city FROM flights WHERE status <> 'Cancelled' ORDER BY 1) AS "arrivalCities"`
    );
    res.json(rows[0]);
  })
);

// ---------- REP-03: accessibility overview ----------

// Accessibility notes for a flight, identified by seat number only (no names or contact details).
// A booking with notes but no seat yet shows seatNumber null and its booking reference, so staff can
// still follow it up; those entries are listed last.
router.get(
  '/flights/:flightId/accessibility',
  requirePermission('accessibility:read'),
  asyncHandler(async (req, res) => {
    const flightId = parseId(req.params.flightId, 'flightId');
    const flight = await fetchFlight(pool, flightId);
    if (!flight) throw new HttpError(404, 'Flight not found');

    const { rows } = await pool.query(
      `SELECT s.seat_number AS "seatNumber",
              s.seat_class AS "seatClass",
              CASE WHEN s.seat_id IS NULL THEN b.booking_reference END AS "bookingReference",
              b.accessibility_notes AS "accessibilityNotes"
         FROM bookings b
         LEFT JOIN seats s ON s.seat_id = b.seat_id
        WHERE b.flight_id = $1
          AND b.status <> 'Cancelled'
          AND NULLIF(btrim(b.accessibility_notes), '') IS NOT NULL
        ORDER BY ${SEAT_ORDER}, b.booking_id`,
      [flightId]
    );
    res.json({ flight, requests: rows });
  })
);

module.exports = router;
