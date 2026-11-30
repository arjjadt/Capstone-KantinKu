const db = require('../config/database');

const generateQueueNumber = async (stallId, connection) => {
  // Use the database date for both the count and the prefix so they never disagree
  // (JS UTC date can differ from the DB session date across the midnight boundary).
  const query = connection || db;

  // Lock the stall row so concurrent checkouts for the same stall run one at a time.
  // Without this, two transactions can both read the same COUNT (the new row is not
  // visible yet) and pick the same queue number, colliding on the unique key.
  await query.query('SELECT id FROM STALLS WHERE id = ? FOR UPDATE', [stallId]);

  const [rows] = await query.query(
    `SELECT COUNT(*) as count, DATE_FORMAT(CURDATE(), '%y%m%d') as dateStr
     FROM ORDER_SPLITS 
     WHERE stall_id = ? AND DATE(created_at) = CURDATE()`,
    [stallId]
  );

  const count = rows[0].count + 1;
  return `STL-${rows[0].dateStr}-${count.toString().padStart(3, '0')}`;
};

module.exports = generateQueueNumber;
