const db = require('../config/database');

const DEFAULT_FALLBACK_TTL_SECONDS = 2 * 60 * 60; // 2 hours

/**
 * Record a JWT ID (jti) in REVOKED_TOKENS until its natural expiry so the token
 * cannot be reused after logout or password change (CWE-613).
 */
const revokeToken = async (jti, userId, expUnixSeconds) => {
  if (!jti) return false;
  const expiresAt = expUnixSeconds
    ? new Date(expUnixSeconds * 1000)
    : new Date(Date.now() + DEFAULT_FALLBACK_TTL_SECONDS * 1000);

  await db.query(
    'INSERT IGNORE INTO REVOKED_TOKENS (jti, user_id, expires_at) VALUES (?, ?, ?)',
    [jti, userId || null, expiresAt]
  );
  return true;
};

/**
 * Check whether a JWT ID (jti) has been revoked and is still within its expiry window.
 */
const isTokenRevoked = async (jti) => {
  if (!jti) return false;
  const [rows] = await db.query(
    'SELECT jti FROM REVOKED_TOKENS WHERE jti = ? AND expires_at > NOW() LIMIT 1',
    [jti]
  );
  return rows.length > 0;
};

/**
 * Remove expired token entries so REVOKED_TOKENS stays compact.
 */
const purgeExpiredRevokedTokens = async () => {
  const [result] = await db.query('DELETE FROM REVOKED_TOKENS WHERE expires_at <= NOW()');
  return result.affectedRows || 0;
};

module.exports = {
  revokeToken,
  isTokenRevoked,
  purgeExpiredRevokedTokens
};
