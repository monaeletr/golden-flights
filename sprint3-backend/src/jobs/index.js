const cron = require('node-cron');
const { pool } = require('../db');
const mailer = require('../services/mailer');

// UI-03: delete bookings whose flight departed more than 12 months ago (past or cancelled),
// skipping users who opted out (auto_delete_enabled = FALSE). Payments and charges are removed by
// ON DELETE CASCADE. The retention period is AUTO_DELETE_AFTER_MONTHS (default 12).
//
// Runs daily at 02:00 (see startJobs). To run it yourself: `npm run job:auto-delete`
// or `npm run job:auto-delete:dry` to only list what WOULD be deleted.
function retentionMonths() {
  const n = Number(process.env.AUTO_DELETE_AFTER_MONTHS);
  return Number.isInteger(n) && n > 0 ? n : 12;
}

async function deleteExpiredBookings({ dryRun = false } = {}) {
  const months = retentionMonths();
  const eligible = `
    FROM bookings b
    JOIN users u ON u.user_id = b.user_id
    JOIN flights f ON f.flight_id = b.flight_id
   WHERE u.auto_delete_enabled = TRUE
     AND f.departure_datetime < now() - make_interval(months => $1)`;
  const columns = `b.booking_id AS "bookingId", b.booking_reference AS "bookingReference", b.user_id AS "userId",
                   b.status, f.flight_number AS "flightNumber", f.departure_datetime AS "departureDatetime"`;

  let rows;
  if (dryRun) {
    ({ rows } = await pool.query(`SELECT ${columns} ${eligible} ORDER BY f.departure_datetime`, [months]));
  } else {
    // Delete by id so the DELETE and the report of what was deleted always agree.
    ({ rows } = await pool.query(
      `WITH doomed AS (SELECT ${columns} ${eligible}),
            gone AS (DELETE FROM bookings WHERE booking_id IN (SELECT "bookingId" FROM doomed) RETURNING booking_id)
       SELECT d.* FROM doomed d JOIN gone g ON g.booking_id = d."bookingId" ORDER BY d."departureDatetime"`,
      [months]
    ));
  }
  console.log(`[job] auto-delete${dryRun ? ' (dry run)' : ''}: ${rows.length} booking(s) older than ${months} months`);
  return rows;
}

// UI-09: send confirmation emails for paid payments that haven't been emailed yet.
let emailRunning = false;
async function sendPendingConfirmationEmails() {
  if (emailRunning) return;
  emailRunning = true;
  try {
    const { rows } = await pool.query(
      `SELECT p.payment_id, p.receipt_number, p.amount,
              u.email, u.first_name, b.booking_reference
         FROM payments p
         JOIN bookings b ON b.booking_id = p.booking_id
         JOIN users u ON u.user_id = b.user_id
        WHERE p.status = 'Paid' AND p.email_sent = FALSE
        ORDER BY p.payment_id
        LIMIT 50`
    );
    for (const row of rows) {
      try {
        await mailer.sendBookingConfirmation({
          to: row.email,
          firstName: row.first_name,
          bookingReference: row.booking_reference,
          receiptNumber: row.receipt_number,
          amount: row.amount,
        });
        await pool.query('UPDATE payments SET email_sent = TRUE WHERE payment_id = $1', [row.payment_id]);
      } catch (err) {
        console.error(`[job] email failed for payment ${row.payment_id}; will retry`, err.message);
      }
    }
  } finally {
    emailRunning = false;
  }
}

// Safety net: if the server died between reserving a booking and finishing payment, the seat
// would stay held forever. Fail payments still Pending after 15 minutes and release the booking.
async function releaseStalePendingPayments() {
  const { rowCount } = await pool.query(
    `WITH stale AS (
       UPDATE payments p
          SET status = 'Failed'
         FROM bookings b
        WHERE p.booking_id = b.booking_id
          AND p.status = 'Pending'
          AND b.booked_at < now() - INTERVAL '15 minutes'
       RETURNING p.booking_id
     )
     UPDATE bookings
        SET status = 'Cancelled', seat_id = NULL, cancelled_at = now(), updated_at = now()
      WHERE booking_id IN (SELECT booking_id FROM stale)`
  );
  if (rowCount) console.log(`[job] released ${rowCount} stale unpaid booking(s)`);
  return rowCount;
}

const safe = (name, fn) => async () => {
  try {
    await fn();
  } catch (err) {
    console.error(`[job] ${name} failed`, err);
  }
};

function startJobs() {
  if (process.env.DISABLE_JOBS === 'true') {
    console.log('[job] scheduled jobs disabled');
    return;
  }
  cron.schedule('0 2 * * *', safe('auto-delete', deleteExpiredBookings)); // daily at 02:00
  cron.schedule('* * * * *', safe('confirmation emails', sendPendingConfirmationEmails)); // every minute
  cron.schedule('*/5 * * * *', safe('stale payments', releaseStalePendingPayments)); // every 5 minutes
  console.log('[job] scheduled jobs started');
}

module.exports = {
  startJobs,
  deleteExpiredBookings,
  sendPendingConfirmationEmails,
  releaseStalePendingPayments,
};
