// Runs the UI-03 auto-delete once, on demand (it normally runs daily at 02:00).
//   npm run job:auto-delete:dry   -> lists what WOULD be deleted, deletes nothing
//   npm run job:auto-delete       -> really deletes
require('dotenv').config(); // before ./db reads the connection string

const { deleteExpiredBookings } = require('../jobs');
const { pool } = require('../db');

(async () => {
  const dryRun = process.argv.includes('--dry-run');
  const rows = await deleteExpiredBookings({ dryRun });
  if (rows.length) console.table(rows);
  console.log(dryRun ? 'Dry run: nothing was deleted.' : `Deleted ${rows.length} booking(s).`);
  await pool.end();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
