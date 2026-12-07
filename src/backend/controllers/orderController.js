const db = require('../config/database');
const fs = require('fs');
const apiResponse = require('../utils/apiResponse');
const { v4: uuidv4 } = require('uuid');
const generateCode = require('../utils/generateCode');
const generateQueueNumber = require('../utils/generateQueueNumber');
const socketConfig = require('../config/socket');
const { expireUnpaidOrders } = require('../utils/expireReadyOrders');

const createValidationError = (message) => {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
};

const checkout = async (req, res, next) => {
  const { items, dining_option } = req.body || {}; // items: [{ stall_id, menu_item_id, quantity, notes }]

  if (!Array.isArray(items) || items.length === 0) {
    return apiResponse.error(res, 'Cart is empty', 400);
  }

  if (!['dine_in', 'takeaway'].includes(dining_option)) {
    return apiResponse.error(res, 'Invalid dining option', 400);
  }

  for (const item of items) {
    if (
      !item ||
      typeof item.stall_id !== 'string' || !item.stall_id.trim() ||
      typeof item.menu_item_id !== 'string' || !item.menu_item_id.trim()
    ) {
      return apiResponse.error(res, 'Each item must include valid stall_id and menu_item_id', 400);
    }

    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      return apiResponse.error(res, 'Quantity must be a positive integer', 400);
    }
  }

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const orderId = uuidv4();
    let grandTotal = 0;

    // Group items by stall
    const stallGroups = {};
    for (const item of items) {
      if (!stallGroups[item.stall_id]) stallGroups[item.stall_id] = [];
      stallGroups[item.stall_id].push(item);
    }

    // Prepare arrays for insertion
    const splits = [];
    const orderItems = [];

    const sortedStallEntries = Object.entries(stallGroups).sort(([a], [b]) => a.localeCompare(b));

    for (const [stallId, stallItems] of sortedStallEntries) {
      const [stalls] = await connection.query(
        'SELECT id, name, status, is_open FROM STALLS WHERE id = ? FOR UPDATE',
        [stallId]
      );
      if (stalls.length === 0) {
        throw createValidationError(`Stall ${stallId} not found`);
      }

      const stall = stalls[0];
      if (stall.status !== 'approved') {
        throw createValidationError(`Stall ${stall.name} is not approved for orders`);
      }
      if (Number(stall.is_open) !== 1) {
        throw createValidationError(`Stall ${stall.name} is currently closed`);
      }

      const splitId = uuidv4();
      const queueNumber = await generateQueueNumber(stallId, connection);
      const verificationCode = generateCode();
      let subtotal = 0;

      for (const item of stallItems) {
        const [menus] = await connection.query(
          'SELECT id, stall_id, name, price, availability FROM MENU_ITEMS WHERE id = ?',
          [item.menu_item_id]
        );
        if (menus.length === 0) {
          throw createValidationError(`Menu item ${item.menu_item_id} not found`);
        }

        const menu = menus[0];
        if (menu.stall_id !== stallId) {
          throw createValidationError(`Menu item ${menu.name} does not belong to the specified stall`);
        }
        if (menu.availability !== 'available') {
          throw createValidationError(`Menu item ${menu.name} is currently unavailable`);
        }

        const itemTotal = parseFloat(menu.price) * item.quantity;
        subtotal += itemTotal;

        orderItems.push([
          uuidv4(), splitId, item.menu_item_id, menu.name, menu.price, item.quantity, item.notes || null
        ]);
      }

      grandTotal += subtotal;

      splits.push([
        splitId, orderId, stallId, queueNumber, verificationCode, dining_option, 'pending', subtotal
      ]);
    }

    // Insert Order
    await connection.query(
      'INSERT INTO ORDERS (id, buyer_user_id, total_price, status) VALUES (?, ?, ?, ?)',
      [orderId, req.user.id, grandTotal, 'pending']
    );

    // Insert Splits
    await connection.query(
      'INSERT INTO ORDER_SPLITS (id, order_id, stall_id, queue_number, verification_code, dining_option, status, subtotal) VALUES ?',
      [splits]
    );

    // Insert Items
    await connection.query(
      'INSERT INTO ORDER_ITEMS (id, order_split_id, menu_item_id, menu_name_snapshot, price_snapshot, quantity, notes) VALUES ?',
      [orderItems]
    );

    // Insert centralized QRIS Payment (pending until buyer uploads proof and Admin verifies)
    const paymentId = uuidv4();
    await connection.query(
      `INSERT INTO PAYMENTS (id, order_id, method, status, amount)
       VALUES (?, ?, 'qris', 'pending', ?)`,
      [paymentId, orderId, grandTotal]
    );

    await connection.commit();

    // NOTE: Do NOT emit 'seller:new_order' here. Sellers only receive the order
    // after Admin confirms the QRIS payment as 'paid'.

    apiResponse.success(
      res,
      'Order placed successfully. Please complete QRIS payment.',
      { orderId, paymentId, total_price: grandTotal, payment_status: 'pending' },
      201
    );
  } catch (error) {
    await connection.rollback();
    if (error.statusCode === 400) {
      return apiResponse.error(res, error.message, 400);
    }
    next(error);
  } finally {
    connection.release();
  }
};

const uploadPaymentProof = async (req, res, next) => {
  const cleanupFile = () => {
    if (req.file && req.file.path) {
      fs.unlink(req.file.path, () => {});
    }
  };

  try {
    const { id } = req.params;
    if (!req.file) {
      return apiResponse.error(res, 'Payment proof image is required', 400);
    }

    await expireUnpaidOrders();

    const [rows] = await db.query(
      `SELECT o.id, o.status AS order_status, p.id AS payment_id, p.status AS payment_status
       FROM ORDERS o
       JOIN PAYMENTS p ON o.id = p.order_id
       WHERE o.id = ? AND o.buyer_user_id = ?`,
      [id, req.user.id]
    );

    if (rows.length === 0) {
      cleanupFile();
      return apiResponse.error(res, 'Order not found', 404);
    }

    const row = rows[0];
    if (row.payment_status !== 'pending' || row.order_status === 'cancelled') {
      cleanupFile();
      return apiResponse.error(res, 'Payment cannot be updated because it is no longer pending', 400);
    }

    const proofUrl = `/uploads/payments/${req.file.filename}`;
    await db.query(
      'UPDATE PAYMENTS SET proof_url = ?, proof_uploaded_at = NOW() WHERE id = ?',
      [proofUrl, row.payment_id]
    );

    // Notify Admin dashboard in real time
    try {
      const io = socketConfig.getIo();
      io.to('admin_room').emit('admin:payment_proof_uploaded', {
        orderId: id,
        paymentId: row.payment_id,
        buyerId: req.user.id,
        proofUrl,
        uploadedAt: new Date()
      });
    } catch (socketErr) {
      console.error('Socket error during payment proof upload:', socketErr);
    }

    apiResponse.success(res, 'Payment proof uploaded successfully. Waiting for Admin confirmation.', {
      orderId: id,
      paymentId: row.payment_id,
      proof_url: proofUrl,
      status: 'pending'
    });
  } catch (error) {
    cleanupFile();
    next(error);
  }
};

const getMyOrders = async (req, res, next) => {
  try {
    await expireUnpaidOrders();
    const [orders] = await db.query(
      `SELECT o.*,
              p.id AS payment_id, p.method AS payment_method, p.status AS payment_status,
              p.amount AS payment_amount, p.proof_url, p.proof_uploaded_at,
              p.paid_at, p.rejection_reason, p.created_at AS payment_created_at
       FROM ORDERS o
       LEFT JOIN PAYMENTS p ON o.id = p.order_id
       WHERE o.buyer_user_id = ?
       ORDER BY o.created_at DESC`,
      [req.user.id]
    );
    apiResponse.success(res, 'Orders retrieved', orders);
  } catch (error) {
    next(error);
  }
};

const getOrderById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const [orders] = await db.query(
      `SELECT o.*,
              p.id AS payment_id, p.method AS payment_method, p.status AS payment_status,
              p.amount AS payment_amount, p.proof_url, p.proof_uploaded_at,
              p.paid_at, p.rejection_reason, p.created_at AS payment_created_at
       FROM ORDERS o
       LEFT JOIN PAYMENTS p ON o.id = p.order_id
       WHERE o.id = ? AND o.buyer_user_id = ?`,
      [id, req.user.id]
    );

    if (orders.length === 0) return apiResponse.error(res, 'Order not found', 404);
    const row = orders[0];
    const order = {
      id: row.id,
      buyer_user_id: row.buyer_user_id,
      status: row.status,
      total_price: row.total_price,
      created_at: row.created_at,
      updated_at: row.updated_at,
      payment: row.payment_id
        ? {
            id: row.payment_id,
            method: row.payment_method,
            status: row.payment_status,
            amount: row.payment_amount,
            proof_url: row.proof_url,
            proof_uploaded_at: row.proof_uploaded_at,
            paid_at: row.paid_at,
            rejection_reason: row.rejection_reason,
            created_at: row.payment_created_at
          }
        : null
    };

    const [splits] = await db.query(
      `SELECT os.*, s.name as stall_name, s.photo_url as stall_photo, s.whatsapp_number as stall_whatsapp,
       (SELECT COUNT(id) FROM RATINGS r WHERE r.order_split_id = os.id) as is_rated
       FROM ORDER_SPLITS os 
       JOIN STALLS s ON os.stall_id = s.id 
       WHERE os.order_id = ? AND os.buyer_hidden = 0`, 
      [id]
    );

    for (const split of splits) {
      const [items] = await db.query('SELECT * FROM ORDER_ITEMS WHERE order_split_id = ?', [split.id]);
      split.items = items;
    }

    order.splits = splits;
    apiResponse.success(res, 'Order details retrieved', order);
  } catch (error) {
    next(error);
  }
};

const getOrderSplitById = async (req, res, next) => {
  try {
    const { splitId } = req.params;

    const [splits] = await db.query(
      `SELECT os.*, s.name as stall_name, s.photo_url as stall_photo, s.whatsapp_number as stall_whatsapp,
       p.status as payment_status, p.method as payment_method, p.paid_at as payment_paid_at, p.rejection_reason as payment_rejection_reason,
       (SELECT COUNT(id) FROM RATINGS r WHERE r.order_split_id = os.id) as is_rated
       FROM ORDER_SPLITS os 
       JOIN STALLS s ON os.stall_id = s.id 
       JOIN ORDERS o ON os.order_id = o.id
       LEFT JOIN PAYMENTS p ON o.id = p.order_id
       WHERE os.id = ? AND o.buyer_user_id = ? AND os.buyer_hidden = 0`, 
      [splitId, req.user.id]
    );

    if (splits.length === 0) return apiResponse.error(res, 'Order split not found', 404);
    const split = splits[0];

    const [items] = await db.query('SELECT * FROM ORDER_ITEMS WHERE order_split_id = ?', [split.id]);
    split.items = items;

    apiResponse.success(res, 'Order split details retrieved', split);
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

    // Only completed/cancelled splits belonging to this buyer can be hidden
    const [result] = await db.query(
      `UPDATE ORDER_SPLITS os
       JOIN ORDERS o ON os.order_id = o.id
       SET os.buyer_hidden = 1
       WHERE os.id IN (?) AND o.buyer_user_id = ?
         AND os.status IN ('completed', 'cancelled') AND os.buyer_hidden = 0`,
      [splitIds, req.user.id]
    );

    apiResponse.success(res, 'Order history removed', { deleted: result.affectedRows });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  checkout,
  uploadPaymentProof,
  getMyOrders,
  getOrderById,
  getOrderSplitById,
  deleteHistory
};
