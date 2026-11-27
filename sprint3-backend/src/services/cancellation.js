// UI-07: cancellation policy. Policies are tiers in cancellation_policies:
//   "if you cancel at least N hours before departure, the fee is X and the refund is Y% of what you paid".
// The tier used is the one with the LARGEST min_hours_before_departure that is still <= hours until departure.
// If no tier applies (cancelling closer to departure than the smallest tier), nothing is refunded.
//
// refund = max(0, amount paid x refund_percent / 100 - fee_amount)
// Money is computed in whole cents.

const { pool } = require('../db');

const HOUR_MS = 36e5;
const toCents = (n) => Math.round(Number(n) * 100);

// Tiers sorted from the longest notice to the shortest.
async function getPolicyTiers(db = pool) {
  const { rows } = await db.query(
    `SELECT policy_id AS "policyId",
            min_hours_before_departure AS "minHoursBeforeDeparture",
            fee_amount AS "feeAmount",
            refund_percent AS "refundPercent"
       FROM cancellation_policies
      ORDER BY min_hours_before_departure DESC`
  );
  return rows;
}

function tierSummary(tier) {
  const h = tier.minHoursBeforeDeparture;
  const when = h === 0 ? 'At any time before departure' : `At least ${h} hour${h === 1 ? '' : 's'} before departure`;
  const fee = tier.feeAmount > 0 ? `$${tier.feeAmount.toFixed(2)} cancellation fee` : 'no cancellation fee';
  const refund = tier.refundPercent > 0 ? `${tier.refundPercent}% refund` : 'no refund';
  return `${when}: ${fee}, ${refund}`;
}

// What the passenger should read before booking or cancelling: every tier with its real deadline.
function describePolicy(tiers, departure) {
  const dep = new Date(departure).getTime();
  const described = tiers.map((tier, i) => ({
    ...tier,
    cancelBy: new Date(dep - tier.minHoursBeforeDeparture * HOUR_MS).toISOString(), // last moment these terms apply
    appliesFrom: i === 0 ? null : new Date(dep - tiers[i - 1].minHoursBeforeDeparture * HOUR_MS).toISOString(),
    summary: tierSummary(tier),
  }));
  const shortest = described[described.length - 1];
  return {
    tiers: described,
    // After this moment no tier applies, so a cancellation is not refunded.
    nonRefundableAfter: shortest && shortest.minHoursBeforeDeparture > 0 ? shortest.cancelBy : null,
    refundRule: 'Refund = amount paid x refund percent, minus the cancellation fee (never below $0).',
  };
}

// What would happen if the booking were cancelled at `now`.
function calculateCancellation({ tiers, departure, amountPaid, now = new Date() }) {
  const dep = new Date(departure).getTime();
  const hoursUntilDeparture = (dep - now.getTime()) / HOUR_MS;
  const tier = tiers.find((t) => t.minHoursBeforeDeparture <= hoursUntilDeparture) || null;
  const paidCents = toCents(amountPaid);

  let feeCents = 0;
  let refundPercent = 0;
  let refundCents = 0;
  if (tier) {
    feeCents = toCents(tier.feeAmount);
    refundPercent = tier.refundPercent;
    refundCents = Math.max(0, Math.round((paidCents * refundPercent) / 100) - feeCents);
  }
  return {
    hoursUntilDeparture: Math.round(hoursUntilDeparture * 10) / 10,
    policyId: tier ? tier.policyId : null,
    amountPaid: paidCents / 100,
    feeAmount: feeCents / 100,
    refundPercent,
    refundAmount: refundCents / 100,
    eligibleForRefund: refundCents > 0,
    // When these terms stop applying (a worse tier, or no refund, starts after this moment).
    termsEndAt: tier ? new Date(dep - tier.minHoursBeforeDeparture * HOUR_MS).toISOString() : null,
  };
}

module.exports = { getPolicyTiers, describePolicy, calculateCancellation };
