const db = require('../config/database');
const socketConfig = require('../config/socket');

// Verification code is valid for 30 minutes from the moment the order becomes ready
const VERIFICATION_TTL_MINUTES = 30;

// Keep ORDERS.status in sync with its splits so buyer/seller never disagree.
const recomputeOrderStatus = async (orderId, connection = db) => {
  const [rows] = await connection.query(
    'SELECT status, COUNT(*) as count FROM ORDER_SPLITS WHERE order_id = ? GROUP BY status',
    [orderId]
  );

  const counts = { pending: 0, preparing: 0, ready: 0, completed: 0, cancelled: 0 };
  rows.forEach(r => { counts[r.status] = r.count; });
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  let status = 'pending';
  if (total > 0 && counts.completed === total) status = 'completed';
  else if (total > 0 && counts.cancelled === total) status = 'cancelled';
  else if (counts.completed + counts.cancelled > 0) status = 'partial';

  await connection.query('UPDATE ORDERS SET status = ? WHERE id = ?', [status, orderId]);
  return status;
};

const emitSplitUpdate = (splitId, stallId, status, reason) => {
  try {
    const io = socketConfig.getIo();
    io.to(`stall_${stallId}`).emit('seller:order_updated', {
      splitId, status, reason, updatedAt: new Date()
    });
    io.to(`order_${splitId}`).emit('order:status_updated', {
      splitId, status, updatedAt: new Date()
    });
  } catch (err) {
    console.error('Socket error during order update:', err);
  }
};

// Cancel ready orders whose verification code has expired, remove them from the
// active seller queue, and notify both rooms.
const expireReadyOrders = async () => {
  const [expired] = await db.query(
    `SELECT id, stall_id, order_id FROM ORDER_SPLITS
     WHERE status = 'ready' AND ready_at IS NOT NULL
       AND ready_at < DATE_SUB(NOW(), INTERVAL 30 MINUTE)`
  );

  if (expired.length === 0) return { expired: 0 };

  const ids = expired.map(r => r.id);
  await db.query(
    `UPDATE ORDER_SPLITS SET status = 'cancelled'
     WHERE id IN (?) AND status = 'ready'`,
    [ids]
  );

  const orderIds = [...new Set(expired.map(r => r.order_id))];
  for (const orderId of orderIds) {
    await recomputeOrderStatus(orderId);
  }

  for (const row of expired) {
    emitSplitUpdate(row.id, row.stall_id, 'cancelled', 'verification_expired');
  }

  return { expired: expired.length };
};

module.exports = {
  expireReadyOrders,
  recomputeOrderStatus,
  emitSplitUpdate,
  VERIFICATION_TTL_MINUTES
};
