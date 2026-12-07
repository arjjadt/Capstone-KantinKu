const db = require('../config/database');
const apiResponse = require('../utils/apiResponse');
const socketConfig = require('../config/socket');
const {
  expireReadyOrders,
  recomputeOrderStatus,
  emitSplitUpdate,
  VERIFICATION_TTL_MINUTES
} = require('../utils/expireReadyOrders');

// Verification code is valid for 30 minutes from the moment the order becomes ready
const VERIFICATION_TTL_MS = VERIFICATION_TTL_MINUTES * 60 * 1000;

const getActiveQueue = async (req, res, next) => {
  try {
    // Drop ready orders whose verification code already expired before listing.
    await expireReadyOrders();

    const [stalls] = await db.query('SELECT id FROM STALLS WHERE owner_id = ?', [req.user.id]);
    if (stalls.length === 0) return apiResponse.error(res, 'Stall not found', 404);

    const [splits] = await db.query(
      `SELECT os.*, u.full_name as buyer_name, p.status as payment_status, p.method as payment_method, p.paid_at as payment_paid_at
       FROM ORDER_SPLITS os 
       JOIN ORDERS o ON os.order_id = o.id 
       JOIN PAYMENTS p ON o.id = p.order_id
       JOIN USERS u ON o.buyer_user_id = u.id 
       WHERE os.stall_id = ? AND p.status = 'paid' AND os.status IN ('pending', 'preparing', 'ready') 
       ORDER BY os.created_at ASC`,
      [stalls[0].id]
    );

    for (const split of splits) {
      const [items] = await db.query('SELECT * FROM ORDER_ITEMS WHERE order_split_id = ?', [split.id]);
      split.items = items;
    }

    apiResponse.success(res, 'Active queue retrieved', splits);
  } catch (error) {
    next(error);
  }
};

const getHistoryQueue = async (req, res, next) => {
  try {
    const [stalls] = await db.query('SELECT id FROM STALLS WHERE owner_id = ?', [req.user.id]);
    if (stalls.length === 0) return apiResponse.error(res, 'Stall not found', 404);

    const [splits] = await db.query(
      `SELECT os.*, u.full_name as buyer_name, p.status as payment_status, p.method as payment_method, p.paid_at as payment_paid_at
       FROM ORDER_SPLITS os 
       JOIN ORDERS o ON os.order_id = o.id 
       JOIN PAYMENTS p ON o.id = p.order_id
       JOIN USERS u ON o.buyer_user_id = u.id 
       WHERE os.stall_id = ? AND p.status = 'paid' AND os.status IN ('completed', 'cancelled') AND os.seller_hidden = 0
       ORDER BY os.updated_at DESC`,
      [stalls[0].id]
    );

    for (const split of splits) {
      const [items] = await db.query('SELECT * FROM ORDER_ITEMS WHERE order_split_id = ?', [split.id]);
      split.items = items;
    }

    apiResponse.success(res, 'History queue retrieved', splits);
  } catch (error) {
    next(error);
  }
};

const updateStatus = async (req, res, next) => {
  try {
    const { splitId } = req.params;
    const { status } = req.body;

    if (!['preparing', 'ready', 'cancelled'].includes(status)) {
      return apiResponse.error(res, 'Invalid status', 400);
    }

    const [stalls] = await db.query('SELECT id FROM STALLS WHERE owner_id = ?', [req.user.id]);
    if (stalls.length === 0) return apiResponse.error(res, 'Stall not found', 404);

    const [splits] = await db.query(
      `SELECT os.status, os.order_id, p.status AS payment_status
       FROM ORDER_SPLITS os
       LEFT JOIN PAYMENTS p ON os.order_id = p.order_id
       WHERE os.id = ? AND os.stall_id = ?`,
      [splitId, stalls[0].id]
    );
    if (splits.length === 0) return apiResponse.error(res, 'Order split not found', 404);
    if (splits[0].payment_status !== 'paid') {
      return apiResponse.error(res, 'Order payment has not been verified yet', 400);
    }
    
    const currentStatus = splits[0].status;
    if (currentStatus === 'completed' || currentStatus === 'cancelled') {
        return apiResponse.error(res, 'Cannot update a completed or cancelled order', 400);
    }

    await db.query(
      status === 'ready'
        ? 'UPDATE ORDER_SPLITS SET status = ?, ready_at = COALESCE(ready_at, NOW()) WHERE id = ?'
        : 'UPDATE ORDER_SPLITS SET status = ? WHERE id = ?',
      [status, splitId]
    );

    if (status === 'cancelled') {
      await recomputeOrderStatus(splits[0].order_id);
    }

    // Emit socket event to buyer
    try {
      const io = socketConfig.getIo();
      io.to(`order_${splitId}`).emit('order:status_updated', {
        splitId, status, updatedAt: new Date()
      });
    } catch (err) {
      console.error('Socket error:', err);
    }

    apiResponse.success(res, 'Status updated successfully');
  } catch (error) {
    next(error);
  }
};

const verifyCode = async (req, res, next) => {
  try {
    const { splitId } = req.params;
    const { code } = req.body;

    const [stalls] = await db.query('SELECT id FROM STALLS WHERE owner_id = ?', [req.user.id]);
    if (stalls.length === 0) return apiResponse.error(res, 'Stall not found', 404);

    const [splits] = await db.query(
      `SELECT os.verification_code, os.status, os.ready_at, os.order_id, p.status AS payment_status
       FROM ORDER_SPLITS os
       LEFT JOIN PAYMENTS p ON os.order_id = p.order_id
       WHERE os.id = ? AND os.stall_id = ?`,
      [splitId, stalls[0].id]
    );
    if (splits.length === 0) return apiResponse.error(res, 'Order split not found', 404);
    if (splits[0].payment_status !== 'paid') {
      return apiResponse.error(res, 'Order payment has not been verified yet', 400);
    }

    if (splits[0].status !== 'ready') {
      return apiResponse.error(res, 'Order is not ready for pickup', 400);
    }

    if (!splits[0].ready_at) {
      return apiResponse.error(res, 'Order is not ready for pickup', 400);
    }

    if (Date.now() - new Date(splits[0].ready_at).getTime() > VERIFICATION_TTL_MS) {
      // Expired: cancel and drop from the active queue, keep both sides in sync.
      await db.query(
        'UPDATE ORDER_SPLITS SET status = "cancelled" WHERE id = ? AND status = "ready"',
        [splitId]
      );
      await recomputeOrderStatus(splits[0].order_id);
      emitSplitUpdate(splitId, stalls[0].id, 'cancelled', 'verification_expired');
      return apiResponse.error(res, 'Verification code has expired', 410);
    }

    if (splits[0].verification_code !== code) {
      return apiResponse.error(res, 'Invalid verification code', 400);
    }

    await db.query(
      'UPDATE ORDER_SPLITS SET status = "completed" WHERE id = ?',
      [splitId]
    );
    await recomputeOrderStatus(splits[0].order_id);

    // Emit socket
    try {
      const io = socketConfig.getIo();
      io.to(`order_${splitId}`).emit('order:status_updated', {
        splitId, status: 'completed', updatedAt: new Date()
      });
    } catch (err) {
      console.error('Socket error:', err);
    }

    apiResponse.success(res, 'Code verified, order completed');
  } catch (error) {
    next(error);
  }
};

const getQueueDetail = async (req, res, next) => {
  try {
    const { splitId } = req.params;
    const [stalls] = await db.query('SELECT id, name FROM STALLS WHERE owner_id = ?', [req.user.id]);
    if (stalls.length === 0) return apiResponse.error(res, 'Stall not found', 404);

    const [splits] = await db.query(
      `SELECT os.*, o.created_at as order_created_at, p.status as payment_status, p.method as payment_method, p.paid_at as payment_paid_at
       FROM ORDER_SPLITS os 
       JOIN ORDERS o ON os.order_id = o.id 
       JOIN PAYMENTS p ON o.id = p.order_id
       WHERE os.id = ? AND os.stall_id = ? AND p.status = 'paid'`,
      [splitId, stalls[0].id]
    );

    if (splits.length === 0) return apiResponse.error(res, 'Queue not found', 404);

    const split = splits[0];
    split.stall_name = stalls[0].name;

    const [items] = await db.query('SELECT * FROM ORDER_ITEMS WHERE order_split_id = ?', [split.id]);
    split.items = items;

    apiResponse.success(res, 'Queue detail retrieved', split);
  } catch (error) {
    next(error);
  }
};

const deleteHistory = async (req, res, next) => {
  try {
    const { splitIds } = req.body;
    if (!Array.isArray(splitIds) || splitIds.length === 0) {
      return apiResponse.error(res, 'No orders selected', 400);
    }

    const [stalls] = await db.query('SELECT id FROM STALLS WHERE owner_id = ?', [req.user.id]);
    if (stalls.length === 0) return apiResponse.error(res, 'Stall not found', 404);

    // Only completed/cancelled splits of this stall can be hidden
    const [result] = await db.query(
      `UPDATE ORDER_SPLITS
       SET seller_hidden = 1
       WHERE id IN (?) AND stall_id = ?
         AND status IN ('completed', 'cancelled') AND seller_hidden = 0`,
      [splitIds, stalls[0].id]
    );

    apiResponse.success(res, 'Queue history removed', { deleted: result.affectedRows });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getActiveQueue,
  getHistoryQueue,
  updateStatus,
  verifyCode,
  getQueueDetail,
  deleteHistory
};
