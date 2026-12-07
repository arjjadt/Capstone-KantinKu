const db = require('../config/database');
const apiResponse = require('../utils/apiResponse');
const { v4: uuidv4 } = require('uuid');
const generateCode = require('../utils/generateCode');
const generateQueueNumber = require('../utils/generateQueueNumber');
const socketConfig = require('../config/socket');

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

    await connection.commit();

    // Emit socket events for sellers
    try {
      const io = socketConfig.getIo();
      for (const split of splits) {
        const stallId = split[2];
        const splitId = split[0];
        const queueNumber = split[3];
        const diningOption = split[5];
        
        const splitItems = orderItems.filter(i => i[1] === splitId).map(i => ({
           name: i[3], qty: i[5], notes: i[6]
        }));

        io.to(`stall_${stallId}`).emit('seller:new_order', {
          splitId, queueNumber, diningOption, items: splitItems
        });
      }
    } catch (socketErr) {
      console.error('Socket error during checkout:', socketErr);
    }

    apiResponse.success(res, 'Order placed successfully', { orderId }, 201);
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

const getMyOrders = async (req, res, next) => {
  try {
    const [orders] = await db.query(
      'SELECT * FROM ORDERS WHERE buyer_user_id = ? ORDER BY created_at DESC',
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
    const [orders] = await db.query('SELECT * FROM ORDERS WHERE id = ? AND buyer_user_id = ?', [id, req.user.id]);
    
    if (orders.length === 0) return apiResponse.error(res, 'Order not found', 404);
    const order = orders[0];

    const [splits] = await db.query(
      `SELECT os.*, s.name as stall_name, s.photo_url as stall_photo,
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
       (SELECT COUNT(id) FROM RATINGS r WHERE r.order_split_id = os.id) as is_rated
       FROM ORDER_SPLITS os 
       JOIN STALLS s ON os.stall_id = s.id 
       JOIN ORDERS o ON os.order_id = o.id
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
  getMyOrders,
  getOrderById,
  getOrderSplitById,
  deleteHistory
};
