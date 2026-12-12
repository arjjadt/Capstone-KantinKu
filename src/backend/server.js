const express = require('express');
const http = require('http');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '.env') });

// Validate JWT_SECRET configuration on startup
if (!process.env.JWT_SECRET || !process.env.JWT_SECRET.trim()) {
  console.error('FATAL: JWT_SECRET is not configured in environment (.env). Refusing to start.');
  process.exit(1);
}
if (
  process.env.JWT_SECRET.length < 32 ||
  process.env.JWT_SECRET === 'super_secret_kantinku_jwt_key'
) {
  console.warn('[SECURITY WARNING] JWT_SECRET menggunakan nilai default atau panjang < 32 karakter. Gunakan secret acak kuat untuk produksi.');
}

const socketConfig = require('./config/socket');
const errorHandler = require('./middleware/errorHandler');
const { expireReadyOrders, expireUnpaidOrders } = require('./utils/expireReadyOrders');
const { purgeExpiredRevokedTokens } = require('./utils/tokenRevocation');

// Route Imports
const authRoutes = require('./routes/authRoutes');
const umkmRoutes = require('./routes/umkmRoutes');
const stallRoutes = require('./routes/stallRoutes');
const menuRoutes = require('./routes/menuRoutes');
const orderRoutes = require('./routes/orderRoutes');
const sellerQueueRoutes = require('./routes/sellerQueueRoutes');
const applicationRoutes = require('./routes/applicationRoutes');
const ratingRoutes = require('./routes/ratingRoutes');
const sellerReportRoutes = require('./routes/sellerReportRoutes');
const adminRoutes = require('./routes/adminRoutes');

const app = express();
const server = http.createServer(app);

// Initialize Socket.IO
socketConfig.init(server);

// Security Headers (OWASP A05)
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", 'https://cdn.tailwindcss.com'],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https://images.unsplash.com'],
      connectSrc: ["'self'", 'http://localhost:5000', 'http://127.0.0.1:5000', 'ws:', 'wss:'],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: null
    }
  },
  crossOriginResourcePolicy: { policy: 'same-site' }
}));

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Create upload directories if they don't exist
const uploadDirs = ['avatars', 'menus', 'umkm', 'stalls', 'payments'].map(dir => path.join(__dirname, 'uploads', dir));
uploadDirs.forEach(dir => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
});

// Static folder for uploaded files
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/umkm', umkmRoutes);
app.use('/api/stalls', stallRoutes); // Public stall routes
app.use('/api/seller/stall', stallRoutes); // Seller stall routes inside stallRoutes
app.use('/api/seller/menu', menuRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/seller/queue', sellerQueueRoutes);
app.use('/api/applications', applicationRoutes);
app.use('/api/ratings', ratingRoutes);
app.use('/api/seller/report', sellerReportRoutes);
app.use('/api/admin', adminRoutes);

// Serve frontend static files
app.use(express.static(path.join(__dirname, '..', 'frontend')));

app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'OK', message: 'KantinKu API is running' });
});

// Global Error Handler
app.use(errorHandler);

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});

// Sweep expired verification codes, unpaid QRIS orders, and expired revoked tokens every minute
const runExpirySweep = () => {
  expireReadyOrders().catch(err => console.error('Ready order expiry sweep failed:', err));
  expireUnpaidOrders().catch(err => console.error('Unpaid order expiry sweep failed:', err));
  purgeExpiredRevokedTokens().catch(err => console.error('Revoked token purge failed:', err));
};
runExpirySweep();
setInterval(runExpirySweep, 60 * 1000);
