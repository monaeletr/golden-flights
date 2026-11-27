const crypto = require('crypto');

/**
 * DEMO ONLY: this is not a payment processor. No bank, card network or payment API is contacted
 * and no money moves. Never use this implementation to accept real payments.
 *
 * Test rule so the declined-payment flow can be demonstrated and tested:
 *   a card whose last four digits are 0002 is declined (e.g. 4000 0000 0000 0002).
 *   every other well-formed card succeeds.
 */
const DECLINED_LAST_FOUR = '0002';

async function charge({ reference, cardLastFour }) {
  if (cardLastFour === DECLINED_LAST_FOUR) {
    return { success: false, failureReason: 'Card declined (demo card ending 0002)', mode: 'MOCK' };
  }
  return {
    success: true,
    transactionId: `mock_${reference}_${crypto.randomUUID()}`,
    mode: 'MOCK',
  };
}

module.exports = { charge, DECLINED_LAST_FOUR };
