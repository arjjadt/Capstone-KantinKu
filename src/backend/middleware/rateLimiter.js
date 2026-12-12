const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

const windowMs = Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000; // 15 minutes
const loginMaxAttempts = Number(process.env.AUTH_RATE_LIMIT_MAX) || 5;

const buildRateLimitHandler = (message) => (req, res) => {
  res.status(429).json({
    success: false,
    message
  });
};

// Broad IP-level limiter to throttle distributed credential stuffing from a single host
const authIpLimiter = rateLimit({
  windowMs,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: buildRateLimitHandler('Terlalu banyak permintaan autentikasi dari jaringan Anda. Silakan coba lagi beberapa menit lagi.')
});

// Strict per-(IP + username) brute-force limiter (CWE-307)
// Counts failed login attempts only so valid logins and other campus users on shared Wi-Fi NAT are unaffected.
const loginLimiter = rateLimit({
  windowMs,
  limit: loginMaxAttempts,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const ipKey = ipKeyGenerator(req.ip || '127.0.0.1');
    const uname = String(req.body?.username || '').trim().toLowerCase();
    return `${ipKey}:${uname}`;
  },
  handler: buildRateLimitHandler('Terlalu banyak percobaan login gagal. Silakan tunggu beberapa menit sebelum mencoba kembali.')
});

// Registration limiter to prevent automated account flooding
const registerLimiter = rateLimit({
  windowMs,
  limit: 15,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: buildRateLimitHandler('Terlalu banyak percobaan pendaftaran akun. Silakan coba lagi beberapa menit lagi.')
});

module.exports = {
  authIpLimiter,
  loginLimiter,
  registerLimiter
};
