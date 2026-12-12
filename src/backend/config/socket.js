const socketIo = require('socket.io');
const jwt = require('jsonwebtoken');
const db = require('./database');
const { isTokenRevoked } = require('../utils/tokenRevocation');

let io;

const parseAllowedOrigins = (raw) => {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(',')
    .map(origin => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
};

const buildDefaultCorsOrigin = () => {
  const allowedOrigins = parseAllowedOrigins(process.env.CORS_ORIGIN);
  if (allowedOrigins.length === 0 || allowedOrigins.includes('*')) {
    return '*';
  }
  return (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  };
};

module.exports = {
  init: (httpServer, options = {}) => {
    const corsOrigin = options.corsOrigin !== undefined
      ? options.corsOrigin
      : buildDefaultCorsOrigin();

    io = socketIo(httpServer, {
      cors: {
        origin: corsOrigin,
        methods: ['GET', 'POST']
      }
    });

    // Middleware to authenticate socket connection & reject revoked/expired JWTs (CWE-613)
    io.use(async (socket, next) => {
      const token = socket.handshake.auth.token;
      if (!token) {
        return next(new Error('Authentication error: No token provided'));
      }
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (decoded.jti && await isTokenRevoked(decoded.jti)) {
          return next(new Error('Authentication error: Token revoked'));
        }
        socket.user = decoded;
        next();
      } catch (err) {
        next(new Error('Authentication error: Invalid token'));
      }
    });

    io.on('connection', (socket) => {
      console.log(`User connected: ${socket.user.id}, Role: ${socket.user.role}`);

      // If user is seller, join stall room
      if (socket.user.role === 'seller' && socket.user.stallId) {
        socket.join(`stall_${socket.user.stallId}`);
        console.log(`Seller joined room: stall_${socket.user.stallId}`);
      }

      // If user is admin, join admin notification room for payment verifications
      if (socket.user.role === 'admin') {
        socket.join('admin_room');
        console.log(`Admin ${socket.user.id} joined room: admin_room`);
      }

      // Join room for specific order tracking (buyer tracking their order)
      // Validasi kepemilikan: buyer pemilik order atau seller pemilik stall terkait
      socket.on('join_order_room', async (splitId) => {
        try {
          if (typeof splitId !== 'string' || !/^[0-9a-fA-F-]{36}$/.test(splitId)) {
            return socket.emit('order_error', { message: 'Invalid split id' });
          }
          const sellerStallId = socket.user.role === 'seller' && socket.user.stallId
            ? socket.user.stallId
            : '00000000-0000-0000-0000-000000000000';
          const [rows] = await db.query(
            `SELECT os.id FROM ORDER_SPLITS os
             JOIN ORDERS o ON os.order_id = o.id
             WHERE os.id = ? AND (o.buyer_user_id = ? OR os.stall_id = ?)
             LIMIT 1`,
            [splitId, socket.user.id, sellerStallId]
          );
          if (rows.length === 0) {
            return socket.emit('order_error', { message: 'You do not own this order' });
          }
          socket.join(`order_${splitId}`);
          console.log(`User ${socket.user.id} joined order room: order_${splitId}`);
        } catch (err) {
          console.error('join_order_room error:', err.message);
        }
      });

      socket.on('disconnect', () => {
        console.log(`User disconnected: ${socket.user.id}`);
      });
    });

    return io;
  },
  getIo: () => {
    if (!io) {
      throw new Error('Socket.io not initialized!');
    }
    return io;
  }
};
