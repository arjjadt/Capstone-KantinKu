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

const isProduction = process.env.NODE_ENV === 'production';

const parseAllowedOrigins = (raw) => {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(',')
    .map(origin => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
};

const allowedOrigins = parseAllowedOrigins(process.env.CORS_ORIGIN);
const isWildcardCors = allowedOrigins.length === 0 || allowedOrigins.includes('*');
const explicitCorsOrigins = allowedOrigins.filter(origin => origin !== '*');

const corsOrigin = isWildcardCors
  ? '*'
  : (origin, callback) => {
      // Allow same-origin / non-browser requests without Origin header (e.g. healthchecks, CLI/E2E)
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    };

// Trust reverse proxy (nginx-proxy + Cloudflare Tunnel) so req.ip & rate-limiter see real visitor IP
const rawTrustProxy = process.env.TRUST_PROXY;
if (rawTrustProxy !== undefined && rawTrustProxy !== '') {
  const normalized = rawTrustProxy.trim().toLowerCase();
  if (normalized === 'false' || normalized === '0') {
    app.set('trust proxy', false);
  } else if (normalized === 'true') {
    app.set('trust proxy', 1);
  } else if (/^\d+$/.test(normalized)) {
    app.set('trust proxy', Number(normalized));
  } else {
    app.set('trust proxy', rawTrustProxy.trim());
  }
} else if (isProduction) {
  app.set('trust proxy', 1);
}

// Initialize Socket.IO
socketConfig.init(server, { corsOrigin });

// Security Headers (OWASP A05)
const devConnectOrigins = isProduction ? [] : ['http://localhost:5000', 'http://127.0.0.1:5000'];
const cspConnectSrc = Array.from(new Set(["'self'", 'ws:', 'wss:', ...devConnectOrigins, ...explicitCorsOrigins]));
const cspImgSrc = Array.from(new Set(["'self'", 'data:', 'blob:', 'https://images.unsplash.com', ...explicitCorsOrigins]));

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", 'https://cdn.tailwindcss.com'],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: cspImgSrc,
      connectSrc: cspConnectSrc,
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: null
    }
  },
  crossOriginResourcePolicy: { policy: 'same-site' },
  hsts: isProduction ? { maxAge: 15552000, includeSubDomains: false } : false
}));

// Middleware
app.use(cors({
  origin: corsOrigin,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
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
