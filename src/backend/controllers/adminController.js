const db = require('../config/database');
const apiResponse = require('../utils/apiResponse');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const socketConfig = require('../config/socket');
const { expireUnpaidOrders } = require('../utils/expireReadyOrders');

const getStats = async (req, res, next) => {
  try {
    const [userRows] = await db.query('SELECT COUNT(*) as count FROM USERS');
    const [stallRows] = await db.query("SELECT COUNT(*) as count FROM STALLS WHERE status = 'approved'");
    const [txRows] = await db.query(
      `SELECT COALESCE(SUM(os.subtotal), 0) as total
       FROM ORDER_SPLITS os
       JOIN PAYMENTS p ON os.order_id = p.order_id
       WHERE os.status = 'completed' AND p.status = 'paid'`
    );

    apiResponse.success(res, 'Admin stats retrieved', {
      total_users: userRows[0].count,
      active_stalls: stallRows[0].count,
      total_transactions: txRows[0].total || 0
    });
  } catch (error) {
    next(error);
  }
};

const getUsers = async (req, res, next) => {
  try {
    const [users] = await db.query('SELECT id, username, full_name, email, role, created_at FROM USERS');
    apiResponse.success(res, 'Users retrieved', users);
  } catch (error) {
    next(error);
  }
};

const updateUserRole = async (req, res, next) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const { id } = req.params;
    const { role } = req.body;
    
    if (!['buyer', 'seller', 'admin'].includes(role)) {
      return apiResponse.error(res, 'Invalid role', 400);
    }
    
    await connection.query('UPDATE USERS SET role = ? WHERE id = ?', [role, id]);
    
    if (role === 'seller') {
      await connection.query('INSERT IGNORE INTO SELLERS (user_id) VALUES (?)', [id]);
    } else if (role === 'admin') {
      await connection.query('INSERT IGNORE INTO ADMINS (user_id) VALUES (?)', [id]);
    }
    
    await connection.commit();
    apiResponse.success(res, 'User role updated');
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
};

const getUmkms = async (req, res, next) => {
  try {
    const [umkms] = await db.query('SELECT * FROM UMKM_LOCATIONS');
    apiResponse.success(res, 'UMKMs retrieved', umkms);
  } catch (error) {
    next(error);
  }
};

const editUmkm = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, description, city_region, full_address, status } = req.body;
    let photo_url = req.body.photo_url;

    if (req.file) {
      photo_url = `/uploads/umkm/${req.file.filename}`;
    }
    
    const updates = [];
    const values = [];

    if (name) { updates.push('name = ?'); values.push(name); }
    if (description !== undefined) { updates.push('description = ?'); values.push(description); }
    if (city_region) { updates.push('city_region = ?'); values.push(city_region); }
    if (full_address !== undefined) { updates.push('full_address = ?'); values.push(full_address); }
    if (status) { updates.push('status = ?'); values.push(status); }
    if (photo_url) { updates.push('photo_url = ?'); values.push(photo_url); }

    if (updates.length > 0) {
      values.push(id);
      await db.query(`UPDATE UMKM_LOCATIONS SET ${updates.join(', ')} WHERE id = ?`, values);
    }

    apiResponse.success(res, 'UMKM updated');
  } catch (error) {
    next(error);
  }
};

const deleteUmkm = async (req, res, next) => {
  try {
    const { id } = req.params;
    await db.query('DELETE FROM UMKM_LOCATIONS WHERE id = ?', [id]);
    apiResponse.success(res, 'UMKM deleted');
  } catch (error) {
    next(error);
  }
};

const getStalls = async (req, res, next) => {
  try {
    const [stalls] = await db.query(
      `SELECT s.*, u.full_name AS owner_name, u.username AS owner_username
       FROM STALLS s
       LEFT JOIN USERS u ON s.owner_id = u.id`
    );
    apiResponse.success(res, 'Stalls retrieved', stalls);
  } catch (error) {
    next(error);
  }
};

const deleteStall = async (req, res, next) => {
  try {
    const { id } = req.params;
    await db.query('DELETE FROM STALLS WHERE id = ?', [id]);
    apiResponse.success(res, 'Stall deleted');
  } catch (error) {
    next(error);
  }
};

const getUmkmApps = async (req, res, next) => {
  try {
    const [apps] = await db.query(
      `SELECT a.*, u.full_name AS applicant_name, u.username AS applicant_username
       FROM APPLICATIONS a
       LEFT JOIN USERS u ON a.user_id = u.id
       WHERE a.type = 'umkm'
       ORDER BY a.created_at DESC`
    );
    apiResponse.success(res, 'UMKM applications retrieved', apps);
  } catch (error) {
    next(error);
  }
};

const getUmkmAppById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const [apps] = await db.query('SELECT * FROM APPLICATIONS WHERE id = ? AND type = "umkm"', [id]);
    if (apps.length === 0) return apiResponse.error(res, 'Application not found', 404);
    apiResponse.success(res, 'Application retrieved', apps[0]);
  } catch (error) {
    next(error);
  }
};

const reviewUmkmApp = async (req, res, next) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    
    const { id } = req.params;
    const { status, admin_notes } = req.body; // 'approved', 'rejected'

    const [apps] = await connection.query('SELECT * FROM APPLICATIONS WHERE id = ? AND type = "umkm"', [id]);
    if (apps.length === 0) throw new Error('Application not found');
    
    const app = apps[0];
    const newStatus = status.toLowerCase();

    await connection.query(
      'UPDATE APPLICATIONS SET status = ?, admin_notes = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?',
      [newStatus, admin_notes, req.user.id, id]
    );

    if (newStatus === 'approved') {
      const { v4: uuidv4 } = require('uuid');
      await connection.query(
        'INSERT INTO UMKM_LOCATIONS (id, name, description, city_region, full_address, status, approved_by, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, NOW())',
        [uuidv4(), app.proposed_name, app.description, app.city_region, app.full_address, 'approved', req.user.id]
      );
    }

    await connection.commit();
    apiResponse.success(res, 'UMKM application reviewed successfully');
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
};

const getStallApps = async (req, res, next) => {
  try {
    const [apps] = await db.query(
      `SELECT a.*, u.full_name AS applicant_name, ul.name AS umkm_name
       FROM APPLICATIONS a
       LEFT JOIN USERS u ON a.user_id = u.id
       LEFT JOIN UMKM_LOCATIONS ul ON a.umkm_location_id = ul.id
       WHERE a.type = 'stall'
       ORDER BY a.created_at DESC`
    );
    apiResponse.success(res, 'Stall applications retrieved', apps);
  } catch (error) {
    next(error);
  }
};

const getStallAppById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const [apps] = await db.query('SELECT * FROM APPLICATIONS WHERE id = ? AND type = "stall"', [id]);
    if (apps.length === 0) return apiResponse.error(res, 'Application not found', 404);
    apiResponse.success(res, 'Application retrieved', apps[0]);
  } catch (error) {
    next(error);
  }
};

const reviewStallApp = async (req, res, next) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    
    const { id } = req.params;
    const { status, admin_notes } = req.body; // 'approved', 'rejected'

    const [apps] = await connection.query('SELECT * FROM APPLICATIONS WHERE id = ? AND type = "stall"', [id]);
    if (apps.length === 0) throw new Error('Application not found');
    
    const app = apps[0];
    const newStatus = status.toLowerCase();

    await connection.query(
      'UPDATE APPLICATIONS SET status = ?, admin_notes = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?',
      [newStatus, admin_notes, req.user.id, id]
    );

    if (newStatus === 'approved') {
      const { v4: uuidv4 } = require('uuid');

      // Upgrade user role to seller
      await connection.query('UPDATE USERS SET role = "seller" WHERE id = ? AND role = "buyer"', [app.user_id]);
      await connection.query('INSERT IGNORE INTO SELLERS (user_id) VALUES (?)', [app.user_id]);

      await connection.query(
        'INSERT INTO STALLS (id, owner_id, umkm_location_id, name, whatsapp_number, description, status, approved_by, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())',
        [uuidv4(), app.user_id, app.umkm_location_id, app.proposed_name, app.whatsapp_number, app.description, 'approved', req.user.id]
      );
      
    }

    await connection.commit();
    apiResponse.success(res, 'Stall application reviewed successfully');
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
};

const deleteRating = async (req, res, next) => {
  try {
    const { id } = req.params;
    await db.query('DELETE FROM RATINGS WHERE id = ?', [id]);
    apiResponse.success(res, 'Rating deleted');
  } catch (error) {
    next(error);
  }
};

const getMetrics = async (req, res, next) => {
  try {
    await expireUnpaidOrders();

    const { period } = req.query; // daily, weekly, monthly
    
    let dateFilter = '';
    if (period === 'daily') dateFilter = 'AND DATE(os.created_at) = CURDATE()';
    else if (period === 'weekly') dateFilter = 'AND os.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)';
    else if (period === 'monthly') dateFilter = 'AND os.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';

    // Only count orders with verified paid QRIS payments
    const [totalOrders] = await db.query(
      `SELECT COUNT(*) as total
       FROM ORDER_SPLITS os
       JOIN PAYMENTS p ON os.order_id = p.order_id
       WHERE p.status = 'paid' ${dateFilter}`
    );
    const [completedOrders] = await db.query(
      `SELECT COUNT(*) as total
       FROM ORDER_SPLITS os
       JOIN PAYMENTS p ON os.order_id = p.order_id
       WHERE p.status = 'paid' AND os.status = 'completed' ${dateFilter}`
    );
    const [cancelledOrders] = await db.query(
      `SELECT COUNT(*) as total
       FROM ORDER_SPLITS os
       JOIN PAYMENTS p ON os.order_id = p.order_id
       WHERE p.status = 'paid' AND os.status = 'cancelled' ${dateFilter}`
    );
    const [totalRevenue] = await db.query(
      `SELECT COALESCE(SUM(os.subtotal), 0) as total
       FROM ORDER_SPLITS os
       JOIN PAYMENTS p ON os.order_id = p.order_id
       WHERE p.status = 'paid' AND os.status = 'completed' ${dateFilter}`
    );

    // Active UMKM count
    const [activeUmkm] = await db.query("SELECT COUNT(*) as total FROM UMKM_LOCATIONS WHERE status = 'approved'");
    
    // Pending applications & pending QRIS payments
    const [pendingUmkmApps] = await db.query("SELECT COUNT(*) as total FROM APPLICATIONS WHERE type = 'umkm' AND status = 'pending'");
    const [pendingStallApps] = await db.query("SELECT COUNT(*) as total FROM APPLICATIONS WHERE type = 'stall' AND status = 'pending'");
    const [pendingPayments] = await db.query("SELECT COUNT(*) as total FROM PAYMENTS WHERE status = 'pending'");

    // Calculate error rate (cancelled paid orders / total paid orders)
    const total = totalOrders[0].total || 1;
    const errorRate = ((cancelledOrders[0].total / total) * 100).toFixed(1);

    // Recent paid orders for activity
    const [recentOrders] = await db.query(
      `SELECT os.id, os.queue_number, os.status, os.created_at, s.name as stall_name
       FROM ORDER_SPLITS os
       JOIN STALLS s ON os.stall_id = s.id
       JOIN PAYMENTS p ON os.order_id = p.order_id
       WHERE p.status = 'paid'
       ORDER BY os.created_at DESC LIMIT 10`
    );

    apiResponse.success(res, 'Metrics retrieved', {
      total_orders: totalOrders[0].total,
      completed_orders: completedOrders[0].total,
      cancelled_orders: cancelledOrders[0].total,
      total_revenue: totalRevenue[0].total,
      active_umkm: activeUmkm[0].total,
      pending_umkm_applications: pendingUmkmApps[0].total,
      pending_stall_applications: pendingStallApps[0].total,
      pending_payments: pendingPayments[0].total,
      error_rate: parseFloat(errorRate),
      recent_orders: recentOrders
    });
  } catch (error) {
    next(error);
  }
};

const getPayments = async (req, res, next) => {
  try {
    await expireUnpaidOrders();

    const { status } = req.query;
    const allowedStatuses = ['pending', 'paid', 'failed', 'refunded'];
    let whereClause = '';
    const params = [];

    if (status && allowedStatuses.includes(status)) {
      whereClause = 'WHERE p.status = ?';
      params.push(status);
    }

    const [payments] = await db.query(
      `SELECT p.*, o.status AS order_status, o.total_price AS order_total, o.created_at AS order_created_at,
              buyer.full_name AS buyer_name, buyer.username AS buyer_username,
              verifier.full_name AS verified_by_name
       FROM PAYMENTS p
       JOIN ORDERS o ON p.order_id = o.id
       LEFT JOIN USERS buyer ON o.buyer_user_id = buyer.id
       LEFT JOIN USERS verifier ON p.verified_by = verifier.id
       ${whereClause}
       ORDER BY
         CASE
           WHEN p.status = 'pending' AND p.proof_url IS NOT NULL THEN 0
           WHEN p.status = 'pending' THEN 1
           ELSE 2
         END ASC,
         p.created_at DESC`,
      params
    );

    for (const payment of payments) {
      const [splits] = await db.query(
        `SELECT os.id, os.stall_id, os.queue_number, os.dining_option, os.status, os.subtotal,
                s.name AS stall_name
         FROM ORDER_SPLITS os
         JOIN STALLS s ON os.stall_id = s.id
         WHERE os.order_id = ?`,
        [payment.order_id]
      );
      payment.splits = splits;
    }

    apiResponse.success(res, 'Payments retrieved', payments);
  } catch (error) {
    next(error);
  }
};

const verifyPayment = async (req, res, next) => {
  const { id } = req.params;
  const { status, rejection_reason } = req.body || {};
  const normalizedStatus = typeof status === 'string' ? status.toLowerCase() : '';

  if (!['paid', 'failed'].includes(normalizedStatus)) {
    return apiResponse.error(res, "Invalid verification status. Use 'paid' or 'failed'.", 400);
  }

  await expireUnpaidOrders();

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const [payments] = await connection.query(
      'SELECT * FROM PAYMENTS WHERE id = ? FOR UPDATE',
      [id]
    );

    if (payments.length === 0) {
      await connection.rollback();
      return apiResponse.error(res, 'Payment not found', 404);
    }

    const payment = payments[0];
    if (payment.status !== 'pending') {
      await connection.rollback();
      return apiResponse.error(res, `Payment has already been processed (status: ${payment.status})`, 400);
    }

    if (normalizedStatus === 'paid' && !payment.proof_url) {
      await connection.rollback();
      return apiResponse.error(res, 'Payment proof has not been uploaded by the buyer yet', 400);
    }

    const [splits] = await connection.query(
      'SELECT id, stall_id, queue_number, dining_option, status FROM ORDER_SPLITS WHERE order_id = ?',
      [payment.order_id]
    );

    if (normalizedStatus === 'paid') {
      let allItems = [];
      if (splits.length > 0) {
        const splitIds = splits.map(s => s.id);
        const [items] = await connection.query(
          'SELECT order_split_id, menu_name_snapshot, quantity, notes FROM ORDER_ITEMS WHERE order_split_id IN (?)',
          [splitIds]
        );
        allItems = items;
      }

      await connection.query(
        `UPDATE PAYMENTS
         SET status = 'paid', paid_at = NOW(), verified_by = ?, rejection_reason = NULL
         WHERE id = ?`,
        [req.user.id, id]
      );

      await connection.commit();

      // Emit real-time events to each seller stall and buyer order room
      try {
        const io = socketConfig.getIo();
        const now = new Date();
        for (const split of splits) {
          const splitItems = allItems
            .filter(i => i.order_split_id === split.id)
            .map(i => ({ name: i.menu_name_snapshot, qty: i.quantity, notes: i.notes }));

          io.to(`stall_${split.stall_id}`).emit('seller:new_order', {
            splitId: split.id,
            queueNumber: split.queue_number,
            diningOption: split.dining_option,
            items: splitItems
          });

          io.to(`order_${split.id}`).emit('order:payment_updated', {
            orderId: payment.order_id,
            splitId: split.id,
            paymentStatus: 'paid',
            status: split.status,
            updatedAt: now
          });
        }
      } catch (socketErr) {
        console.error('Socket error during payment approval:', socketErr);
      }

      return apiResponse.success(res, 'Payment verified and forwarded to stalls', {
        paymentId: id,
        orderId: payment.order_id,
        status: 'paid'
      });
    } else {
      const reason = (rejection_reason && String(rejection_reason).trim()) || 'Pembayaran ditolak oleh Admin';

      await connection.query(
        `UPDATE PAYMENTS
         SET status = 'failed', verified_by = ?, rejection_reason = ?
         WHERE id = ?`,
        [req.user.id, reason, id]
      );

      await connection.query(
        `UPDATE ORDERS SET status = 'cancelled' WHERE id = ?`,
        [payment.order_id]
      );

      await connection.query(
        `UPDATE ORDER_SPLITS SET status = 'cancelled' WHERE order_id = ? AND status = 'pending'`,
        [payment.order_id]
      );

      await connection.commit();

      // Notify buyer rooms only (sellers never saw this unpaid order)
      try {
        const io = socketConfig.getIo();
        const now = new Date();
        for (const split of splits) {
          io.to(`order_${split.id}`).emit('order:status_updated', {
            splitId: split.id,
            orderId: payment.order_id,
            status: 'cancelled',
            paymentStatus: 'failed',
            rejectionReason: reason,
            updatedAt: now
          });
        }
      } catch (socketErr) {
        console.error('Socket error during payment rejection:', socketErr);
      }

      return apiResponse.success(res, 'Payment rejected and order cancelled', {
        paymentId: id,
        orderId: payment.order_id,
        status: 'failed',
        rejection_reason: reason
      });
    }
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
};

// Admin creates a UMKM record directly (already approved, no application flow).
const createUmkm = async (req, res, next) => {
  try {
    const { name, description, city_region, full_address } = req.body;

    if (!name || !city_region || !full_address) {
      return apiResponse.error(res, 'name, city_region, and full_address are required', 400);
    }

    const photo_url = req.file ? `/uploads/umkm/${req.file.filename}` : (req.body.photo_url || null);
    const id = uuidv4();

    await db.query(
      `INSERT INTO UMKM_LOCATIONS
       (id, name, description, city_region, full_address, photo_url, status, approved_by, approved_at)
       VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, NOW())`,
      [id, name, description || null, city_region, full_address, photo_url, req.user.id]
    );

    apiResponse.success(res, 'UMKM created', { id }, 201);
  } catch (error) {
    next(error);
  }
};

// Admin creates a seller account plus its stall in one transaction. The stall is
// linked to an existing UMKM or to a new UMKM created inline.
const createSeller = async (req, res, next) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const {
      username, full_name, email, password, phone_number,
      stall_name, whatsapp_number, description,
      umkm_location_id,
      umkm_name, umkm_city_region, umkm_full_address, umkm_description
    } = req.body;

    if (!username || !full_name || !email || !password || !stall_name || !whatsapp_number) {
      return apiResponse.error(res, 'username, full_name, email, password, stall_name, and whatsapp_number are required', 400);
    }

    if (!umkm_location_id && (!umkm_name || !umkm_city_region || !umkm_full_address)) {
      return apiResponse.error(res, 'Provide umkm_location_id or umkm_name, umkm_city_region, and umkm_full_address', 400);
    }

    const [existing] = await connection.query(
      'SELECT id FROM USERS WHERE username = ? OR email = ?',
      [username, email]
    );
    if (existing.length > 0) {
      await connection.rollback();
      return apiResponse.error(res, 'Username or Email already exists', 400);
    }

    let umkmId = umkm_location_id;
    if (umkmId) {
      const [umkmRows] = await connection.query('SELECT id FROM UMKM_LOCATIONS WHERE id = ?', [umkmId]);
      if (umkmRows.length === 0) {
        await connection.rollback();
        return apiResponse.error(res, 'UMKM location not found', 404);
      }
    } else {
      umkmId = uuidv4();
      await connection.query(
        `INSERT INTO UMKM_LOCATIONS
         (id, name, description, city_region, full_address, status, approved_by, approved_at)
         VALUES (?, ?, ?, ?, ?, 'approved', ?, NOW())`,
        [umkmId, umkm_name, umkm_description || null, umkm_city_region, umkm_full_address, req.user.id]
      );
    }

    const userId = uuidv4();
    const password_hash = await bcrypt.hash(password, 10);

    await connection.query(
      'INSERT INTO USERS (id, username, full_name, email, password_hash, phone_number, role) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [userId, username, full_name, email, password_hash, phone_number || null, 'seller']
    );
    await connection.query('INSERT INTO SELLERS (user_id) VALUES (?)', [userId]);

    const stallId = uuidv4();
    await connection.query(
      `INSERT INTO STALLS
       (id, owner_id, umkm_location_id, name, whatsapp_number, description, status, approved_by, approved_at)
       VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, NOW())`,
      [stallId, userId, umkmId, stall_name, whatsapp_number, description || null, req.user.id]
    );

    await connection.commit();
    apiResponse.success(res, 'Seller created', { user_id: userId, stall_id: stallId, umkm_location_id: umkmId }, 201);
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
};

module.exports = {
  getStats, getUsers, updateUserRole,
  getUmkms, editUmkm, deleteUmkm, createUmkm,
  getStalls, deleteStall, createSeller,
  getUmkmApps, getUmkmAppById, reviewUmkmApp,
  getStallApps, getStallAppById, reviewStallApp,
  deleteRating, getMetrics,
  getPayments, verifyPayment
};

