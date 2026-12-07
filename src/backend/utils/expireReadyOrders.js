const db = require('../config/database');
const socketConfig = require('../config/socket');

// Verification code is valid for 30 minutes from the moment the order becomes ready
const VERIFICATION_TTL_MINUTES = 30;

// Unpaid QRIS orders without uploaded proof expire after 30 minutes from checkout
const PAYMENT_TTL_MINUTES = 30;
const PAYMENT_EXPIRED_REASON = 'Batas waktu pembayaran 30 menit terlewati';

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
// Only affects paid orders (PAYMENTS.status remains 'paid' so sellers are protected from no-show).
const expireReadyOrders = async () => {
  const [expired] = await db.query(
    `SELECT os.id, os.stall_id, os.order_id
     FROM ORDER_SPLITS os
     JOIN PAYMENTS p ON os.order_id = p.order_id
     WHERE os.status = 'ready'
       AND p.status = 'paid'
       AND os.ready_at IS NOT NULL
       AND os.ready_at < DATE_SUB(NOW(), INTERVAL ? MINUTE)`,
    [VERIFICATION_TTL_MINUTES]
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

// Cancel unpaid QRIS orders whose payment proof has NOT been uploaded within 30 minutes.
// Orders that already have proof_url uploaded never auto-expire while waiting for Admin review.
const expireUnpaidOrders = async () => {
  const [candidates] = await db.query(
    `SELECT id, order_id
     FROM PAYMENTS
     WHERE status = 'pending'
       AND proof_url IS NULL
       AND created_at < DATE_SUB(NOW(), INTERVAL ? MINUTE)`,
    [PAYMENT_TTL_MINUTES]
  );

  if (candidates.length === 0) return { expired: 0 };

  const connection = await db.getConnection();
  let expiredPayments = [];
  let affectedSplits = [];

  try {
    await connection.beginTransaction();

    // Re-lock eligible rows inside transaction to avoid race conditions with concurrent proof uploads
    const candidateIds = candidates.map(c => c.id);
    const [locked] = await connection.query(
      `SELECT id, order_id
       FROM PAYMENTS
       WHERE id IN (?)
         AND status = 'pending'
         AND proof_url IS NULL
         AND created_at < DATE_SUB(NOW(), INTERVAL ? MINUTE)
       FOR UPDATE`,
      [candidateIds, PAYMENT_TTL_MINUTES]
    );

    if (locked.length === 0) {
      await connection.commit();
      return { expired: 0 };
    }

    expiredPayments = locked;
    const paymentIds = locked.map(r => r.id);
    const orderIds = locked.map(r => r.order_id);

    const [splits] = await connection.query(
      'SELECT id, order_id FROM ORDER_SPLITS WHERE order_id IN (?)',
      [orderIds]
    );
    affectedSplits = splits;

    await connection.query(
      `UPDATE PAYMENTS
       SET status = 'failed', rejection_reason = ?
       WHERE id IN (?)`,
      [PAYMENT_EXPIRED_REASON, paymentIds]
    );

    await connection.query(
      `UPDATE ORDERS
       SET status = 'cancelled'
       WHERE id IN (?) AND status = 'pending'`,
      [orderIds]
    );

    await connection.query(
      `UPDATE ORDER_SPLITS
       SET status = 'cancelled'
       WHERE order_id IN (?) AND status = 'pending'`,
      [orderIds]
    );

    await connection.commit();
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }

  // Notify buyer rooms only (unpaid orders never entered seller kitchens)
  try {
    const io = socketConfig.getIo();
    for (const split of affectedSplits) {
      io.to(`order_${split.id}`).emit('order:status_updated', {
        splitId: split.id,
        orderId: split.order_id,
        status: 'cancelled',
        paymentStatus: 'failed',
        rejectionReason: PAYMENT_EXPIRED_REASON,
        reason: 'payment_expired',
        updatedAt: new Date()
      });
    }
  } catch (err) {
    console.error('Socket error during unpaid order expiry:', err);
  }

  return { expired: expiredPayments.length };
};

module.exports = {
  expireReadyOrders,
  expireUnpaidOrders,
  recomputeOrderStatus,
  emitSplitUpdate,
  VERIFICATION_TTL_MINUTES,
  PAYMENT_TTL_MINUTES,
  PAYMENT_EXPIRED_REASON
};
