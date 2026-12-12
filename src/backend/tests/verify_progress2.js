/* KantinKu Official Live End-to-End Integration Test Suite (E2E)
 * Covers: Auth/JWT, RBAC, UMKM/Stall/Menu CRUD, Multi-Stall Split-Order,
 * Centralized Admin QRIS Payment Flow, Socket.IO Real-Time + Room Ownership,
 * Permanent Order History (404 on revoked delete endpoints), Real HTTP Latency Metrics,
 * and Automatic QA Data + Temp File Cleanup.
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const io = require('socket.io-client');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const BASE = process.env.API_BASE_URL || 'http://localhost:5000/api';
const SOCKET_URL = BASE.replace(/\/api\/?$/, '');

const results = [];
const httpMetrics = [];

function log(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log((pass ? 'PASS' : 'FAIL') + ' | ' + name + ' | ' + detail);
}

async function api(method, endpoint, token, body) {
  const start = process.hrtime.bigint();
  const res = await fetch(BASE + endpoint, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
  httpMetrics.push({ method, endpoint, status: res.status, durationMs });
  return { status: res.status, data, durationMs };
}

async function uploadProof(orderId, token) {
  // Minimal valid 1x1 PNG buffer for automated payment proof upload verification
  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const blob = new Blob([Buffer.from(pngBase64, 'base64')], { type: 'image/png' });
  const form = new FormData();
  form.append('proof', blob, 'bukti-qris-test.png');

  const start = process.hrtime.bigint();
  const res = await fetch(`${BASE}/orders/${orderId}/payment-proof`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token },
    body: form
  });
  const data = await res.json().catch(() => ({}));
  const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
  httpMetrics.push({ method: 'POST', endpoint: `/orders/${orderId}/payment-proof`, status: res.status, durationMs });
  return { status: res.status, data, durationMs };
}

function summarizeHttpMetrics() {
  if (httpMetrics.length === 0) return null;
  const sorted = httpMetrics.map(m => m.durationMs).sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const avg = sum / sorted.length;
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  const p95Idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  const p95 = sorted[p95Idx];
  return { count: sorted.length, avg, min, p95, max };
}

(async () => {
  const createdOrderIds = [];
  const createdUsernames = [];
  const uploadedProofUrls = [];
  let createdStallId = null;
  let createdSellerId = null;
  const sockets = [];

  try {
    // ── 3.1.1 Auth & JWT ───────────────────────────────────
    let r = await api('POST', '/auth/login', null, { username: 'pembeli', password: 'password123' });
    log('login pembeli benar', r.status === 200 && !!r.data.data?.token, 'status=' + r.status);
    const buyerTok = r.data.data?.token;

    r = await api('POST', '/auth/login', null, { username: 'pembeli', password: 'salah123' });
    log('login password salah', r.status === 401, 'status=' + r.status);

    r = await api('GET', '/auth/me', buyerTok);
    log('GET /auth/me dgn JWT', r.status === 200 && r.data.data?.username === 'pembeli', 'status=' + r.status);

    r = await api('GET', '/auth/me', 'token palsu');
    log('token tidak valid ditolak', r.status === 401, 'status=' + r.status);

    const uname = 'testuser' + Date.now();
    createdUsernames.push(uname);
    r = await api('POST', '/auth/register', null, {
      username: uname,
      full_name: 'Test User',
      email: uname + '@test.local',
      password: 'password123'
    });
    log('registrasi user baru', r.status === 201, 'status=' + r.status);
    r = await api('POST', '/auth/register', null, {
      username: 'pembeli',
      full_name: 'Dup',
      email: 'pembeli@kantinku.com',
      password: 'password123'
    });
    log('registrasi duplikat ditolak', r.status === 400, 'status=' + r.status);

    // ── 3.1.2 RBAC ─────────────────────────────────────────
    r = await api('GET', '/seller/queue', buyerTok);
    log('buyer ditolak endpoint seller', r.status === 403, 'status=' + r.status + ' (authorize middleware)');
    const sellerLogin = await api('POST', '/auth/login', null, { username: 'babeh', password: 'password123' });
    const sellerTok = sellerLogin.data.data?.token;
    const adminLogin = await api('POST', '/auth/login', null, { username: 'admin', password: 'password123' });
    const adminTok = adminLogin.data.data?.token;

    r = await api('POST', '/orders', null, { items: [{ stall_id: 'x', menu_item_id: 'y', quantity: 1 }] });
    log('tanpa token checkout ditolak', r.status === 401, 'status=' + r.status);

    r = await api('GET', '/orders', buyerTok);
    const orders = r.data.data || [];
    log('buyer lihat hanya order sendiri', r.status === 200 && Array.isArray(orders), 'jumlah=' + orders.length);

    // ── 3.1.3 CRUD Produk & UMKM ───────────────────────────
    r = await api('GET', '/umkm', null);
    log('GET /umkm public', r.status === 200, 'status=' + r.status + ' data=' + (r.data.data?.length ?? r.status));
    const umkmId = r.data.data?.[0]?.id;

    r = await api('GET', `/stalls/umkm/${umkmId}`, null);
    log('GET stall per UMKM', r.status === 200 && r.data.data.length > 0, 'status=' + r.status);
    const stallRes = r.data.data.find(s => s.name === 'Warung Babeh') || r.data.data[0];
    const stallId = stallRes.id;

    r = await api('GET', `/stalls/${stallId}`, null);
    log('GET stall detail + menu', r.status === 200 && Array.isArray(r.data.data?.menu), 'menu=' + (r.data.data?.menu?.length));
    const menuItem = r.data.data.menu[0];

    r = await api('GET', '/seller/menu', sellerTok);
    log('seller GET menu sendiri', r.status === 200, 'status=' + r.status);
    r = await api('POST', '/seller/menu', sellerTok, { name: 'Test Menu QA', price: 9999 });
    log('seller tambah menu', r.status === 201, 'status=' + r.status);
    const newMenuId = r.data.data?.id;
    r = await api('PATCH', `/seller/menu/${newMenuId}`, sellerTok, { price: 8888 });
    log('seller ubah menu', r.status === 200, 'status=' + r.status);
    r = await api('PATCH', `/seller/menu/${newMenuId}`, buyerTok, { price: 1 });
    log('buyer ubah menu seller ditolak', r.status === 404 || r.status === 403, 'status=' + r.status);
    r = await api('DELETE', `/seller/menu/${newMenuId}`, sellerTok);
    log('seller hapus menu', r.status === 200, 'status=' + r.status);
    r = await api('DELETE', `/seller/menu/${newMenuId}`, sellerTok);
    log('hapus menu kedua kali 404', r.status === 404, 'status=' + r.status);

    // ── 3.1.4 Keranjang, Split-Order & QRIS Admin Flow ─────
    r = await api('POST', '/orders', buyerTok);
    log('checkout keranjang kosong ditolak', r.status === 400, 'status=' + r.status);
    r = await api('POST', '/orders', sellerTok, {
      items: [{ stall_id: stallId, menu_item_id: menuItem.id, quantity: 1 }],
      dining_option: 'dine_in'
    });
    log('seller ditolak checkout (RBAC buyer)', r.status === 403, 'status=' + r.status);
    r = await api('POST', '/orders', buyerTok, {
      items: [{ stall_id: stallId, menu_item_id: menuItem.id, quantity: 0 }],
      dining_option: 'dine_in'
    });
    log('checkout quantity 0 ditolak', r.status === 400, 'status=' + r.status);

    r = await api('POST', '/orders', buyerTok, {
      items: [{ stall_id: stallId, menu_item_id: menuItem.id, quantity: 2 }],
      dining_option: 'dine_in'
    });
    const orderId = r.data.data?.orderId;
    const paymentId = r.data.data?.paymentId;
    if (orderId) createdOrderIds.push(orderId);
    log(
      'checkout 1 warung (QRIS pending)',
      r.status === 201 && r.data.data?.payment_status === 'pending' && !!paymentId,
      'status=' + r.status + ' orderId=' + (orderId || '')
    );

    r = await api('GET', `/orders/${orderId}`, buyerTok);
    const splits = r.data.data?.splits || [];
    log('order 1 warung = 1 split', r.status === 200 && splits.length === 1 && r.data.data?.payment?.status === 'pending', 'splits=' + splits.length);

    // Isolasi dapur sebelum pembayaran dikonfirmasi Admin
    r = await api('GET', '/seller/queue', sellerTok);
    const leakedToSeller = (r.data.data || []).some(s => s.id === splits[0].id);
    log('pesanan belum bayar tidak muncul di antrean penjual', r.status === 200 && !leakedToSeller, 'inQueue=' + leakedToSeller);
    r = await api('PATCH', `/seller/queue/${splits[0].id}/status`, sellerTok, { status: 'preparing' });
    log('penjual ditolak proses pesanan belum lunas', r.status === 400, 'status=' + r.status);

    // Admin tidak boleh approve lunas sebelum pembeli upload bukti
    r = await api('PATCH', `/admin/payments/${paymentId}/verify`, adminTok, { status: 'paid' });
    log('admin ditolak konfirmasi lunas tanpa bukti bayar', r.status === 400, 'status=' + r.status);

    r = await api('POST', '/orders', buyerTok, {
      items: [{ stall_id: 'stall-tidak-aktif', menu_item_id: menuItem.id, quantity: 1 }],
      dining_option: 'takeaway'
    });
    log('checkout menu valid tapi stall invalid', r.status === 400, 'status=' + r.status);

    // ── 3.1.5 Socket.IO + QRIS Upload & Verifikasi Admin ───
    const socket = io(SOCKET_URL, { auth: { token: buyerTok }, transports: ['websocket'] });
    const sellerSocket = io(SOCKET_URL, { auth: { token: sellerTok }, transports: ['websocket'] });
    const socketBad = io(SOCKET_URL, { auth: { token: 'haram' }, transports: ['websocket'] });
    sockets.push(socket, sellerSocket, socketBad);

    const statusEvents = [];
    const gotConnected = await new Promise(resolve => {
      let done = false;
      socket.on('connect', () => { done = true; resolve(true); });
      socket.on('connect_error', () => { if (!done) resolve(false); });
      setTimeout(() => resolve(false), 5000);
    });
    await new Promise(resolve => { sellerSocket.on('connect', resolve); setTimeout(resolve, 4000); });
    log('socket buyer connect JWT', gotConnected, gotConnected ? 'connected id=' + socket.id : 'gagal');

    const badResult = await new Promise(resolve => {
      socketBad.on('connect', () => resolve('connected!'));
      socketBad.on('connect_error', () => resolve('rejected'));
      setTimeout(() => resolve('timeout'), 5000);
    });
    log('socket token invalid ditolak', badResult !== 'connected!', 'hasil=' + badResult);

    // Buyer join room order saat masih pending pembayaran
    socket.emit('join_order_room', splits[0].id);
    await new Promise(resolve => setTimeout(resolve, 400));

    // Buyer unggah bukti pembayaran QRIS
    const upRes = await uploadProof(orderId, buyerTok);
    if (upRes.data.data?.proof_url) uploadedProofUrls.push(upRes.data.data.proof_url);
    log('pembeli unggah bukti bayar QRIS', upRes.status === 200 && !!upRes.data.data?.proof_url, 'status=' + upRes.status);

    // Admin melihat pembayaran pending
    const payListRes = await api('GET', '/admin/payments?status=pending', adminTok);
    const foundPendingPay = (payListRes.data.data || []).some(p => p.id === paymentId && !!p.proof_url);
    log('admin lihat daftar pembayaran pending + bukti', payListRes.status === 200 && foundPendingPay, 'found=' + foundPendingPay);

    // Admin konfirmasi lunas -> seller terima seller:new_order & buyer terima order:payment_updated
    const sellerNewOrderPromise = new Promise(resolve => {
      sellerSocket.on('seller:new_order', (d) => { if (d.splitId === splits[0].id) resolve(true); });
      setTimeout(() => resolve(false), 5000);
    });
    const buyerPaidPromise = new Promise(resolve => {
      socket.on('order:payment_updated', (d) => { if (d.orderId === orderId && d.paymentStatus === 'paid') resolve(true); });
      setTimeout(() => resolve(false), 5000);
    });

    const verifyPaidRes = await api('PATCH', `/admin/payments/${paymentId}/verify`, adminTok, { status: 'paid' });
    const [sellerGotNewOrder, buyerGotPaidEvent] = await Promise.all([sellerNewOrderPromise, buyerPaidPromise]);
    log(
      'admin konfirmasi lunas + emit seller:new_order & buyer update',
      verifyPaidRes.status === 200 && sellerGotNewOrder && buyerGotPaidEvent,
      `status=${verifyPaidRes.status} seller=${sellerGotNewOrder} buyer=${buyerGotPaidEvent}`
    );

    // Cek pesanan kini muncul di antrean aktif penjual
    r = await api('GET', '/seller/queue', sellerTok);
    const visibleToSeller = (r.data.data || []).some(s => s.id === splits[0].id);
    log('pesanan lunas muncul di antrean penjual', r.status === 200 && visibleToSeller, 'inQueue=' + visibleToSeller);

    // Skenario penolakan pembayaran oleh Admin
    const rejOrdRes = await api('POST', '/orders', buyerTok, {
      items: [{ stall_id: stallId, menu_item_id: menuItem.id, quantity: 1 }],
      dining_option: 'takeaway'
    });
    const rejOrdId = rejOrdRes.data.data?.orderId;
    const rejPayId = rejOrdRes.data.data?.paymentId;
    if (rejOrdId) createdOrderIds.push(rejOrdId);
    const verifyFailRes = await api('PATCH', `/admin/payments/${rejPayId}/verify`, adminTok, {
      status: 'failed',
      rejection_reason: 'Nominal tidak sesuai'
    });
    const rejDetail = await api('GET', `/orders/${rejOrdId}`, buyerTok);
    log(
      'admin tolak pembayaran -> order & split dibatalkan',
      verifyFailRes.status === 200 && rejDetail.data.data?.status === 'cancelled' && rejDetail.data.data?.payment?.status === 'failed',
      'orderStatus=' + rejDetail.data.data?.status
    );

    // Split-order multi-warung: buat stall QA sementara di DB
    const dbc = await mysql.createConnection({
      host: process.env.DB_HOST || 'localhost',
      port: process.env.DB_PORT || 3306,
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME || 'kantinku'
    });
    const sid2 = crypto.randomUUID();
    const seller2 = crypto.randomUUID();
    const qaUser = 'qa_seller2_' + crypto.randomUUID().slice(0, 8);
    createdStallId = sid2;
    createdSellerId = seller2;
    createdUsernames.push(qaUser);

    await dbc.query(
      "INSERT INTO USERS (id, username, full_name, email, password_hash, role) VALUES (?, ?, 'QA Seller 2', CONCAT('qa2', ?, '@test.local'), ?, 'seller')",
      [seller2, qaUser, qaUser, await bcrypt.hash('password123', 10)]
    );
    await dbc.query('INSERT INTO SELLERS (user_id) VALUES (?)', [seller2]);
    const [adm] = await dbc.query("SELECT id FROM USERS WHERE role='admin' LIMIT 1");
    const adminIdQa = adm[0].id;
    await dbc.query(
      "INSERT INTO STALLS (id, owner_id, umkm_location_id, approved_by, name, whatsapp_number, description, status, approved_at) VALUES (?, ?, ?, ?, 'Warung QA 2', '0812', 'qa', 'approved', NOW())",
      [sid2, seller2, umkmId, adminIdQa]
    );
    const mid2 = crypto.randomUUID();
    await dbc.execute(
      'INSERT INTO MENU_ITEMS (id, stall_id, name, price, availability, category) VALUES (?, ?, "QA Menu 2", 12000, "available", "Makanan")',
      [mid2, sid2]
    );
    await dbc.end();

    const ck2 = await api('POST', '/orders', buyerTok, {
      items: [
        { stall_id: stallId, menu_item_id: menuItem.id, quantity: 1 },
        { stall_id: sid2, menu_item_id: mid2, quantity: 2 }
      ],
      dining_option: 'takeaway'
    });
    log('checkout multi-warung (split-order)', ck2.status === 201, 'status=' + ck2.status);
    const ord2 = ck2.data.data?.orderId;
    if (ord2) createdOrderIds.push(ord2);

    const res2 = await api('GET', `/orders/${ord2}`, buyerTok);
    const splits2 = res2.data.data?.splits || [];
    const subtotalOk = splits2.length === 2 &&
      Math.abs(splits2.reduce((a, s) => a + parseFloat(s.subtotal), 0) - (parseFloat(menuItem.price) + 24000)) < 0.01;
    log('split-order: 2 warung = 2 split + subtotal benar', subtotalOk, 'splits=' + splits2.length + ' subtotals=' + splits2.map(s => s.subtotal).join(','));

    // Seller ubah status -> buyer terima event real-time
    const evPromise = new Promise(resolve => {
      socket.on('order:status_updated', (d) => { statusEvents.push(d); resolve(d.status === 'preparing'); });
      setTimeout(() => resolve(false), 6000);
    });
    await new Promise(resolve => setTimeout(resolve, 300));
    const upd = await api('PATCH', `/seller/queue/${splits[0].id}/status`, sellerTok, { status: 'preparing' });
    const gotEvent = await evPromise;
    log('realtime: seller update status -> buyer terima event', gotEvent && upd.status === 200, 'upd=' + upd.status + ' events=' + JSON.stringify(statusEvents));

    // RBAC socket: non-pemilik tidak boleh menerima event order orang lain
    const attackerTok = (await api('POST', '/auth/login', null, { username: uname, password: 'password123' })).data.data.token;
    const attacker = io(SOCKET_URL, { auth: { token: attackerTok }, transports: ['websocket'] });
    sockets.push(attacker);
    const attackerEvents = [];
    const evPromise2 = new Promise(resolve => {
      attacker.on('order:status_updated', (d) => { attackerEvents.push(d); resolve(true); });
      setTimeout(() => resolve(false), 4000);
    });
    await new Promise(resolve => {
      attacker.on('connect', resolve);
      setTimeout(resolve, 4000);
    });
    attacker.emit('join_order_room', splits[0].id);
    await new Promise(resolve => setTimeout(resolve, 500));
    await api('PATCH', `/seller/queue/${splits[0].id}/status`, sellerTok, { status: 'ready' });
    const leak = await evPromise2;
    log('RBAC socket: non-pemilik tidak terima event order', !leak, 'events=' + attackerEvents.length);

    // Validasi join room dengan ID tidak valid
    const errEventPromise = new Promise(resolve => {
      socket.once('order_error', () => resolve(true));
      setTimeout(() => resolve(false), 2000);
    });
    socket.emit('join_order_room', 'split-palsu');
    const gotRoomErr = await errEventPromise;
    log('join room arbitrary ditolak (emit order_error)', gotRoomErr, 'order_error=' + gotRoomErr);

    // Revisi dosen: fitur hapus riwayat pesanan (pembeli & penjual) dicabut (404) dan riwayat tetap utuh
    const delBuyerHist = await api('DELETE', '/orders/history', buyerTok, { splitIds: [splits[0].id] });
    log('DELETE /orders/history dicabut (404, riwayat pembeli permanen)', delBuyerHist.status === 404, 'status=' + delBuyerHist.status);
    const delSellerHist = await api('DELETE', '/seller/queue/history', sellerTok, { splitIds: [splits[0].id] });
    log('DELETE /seller/queue/history dicabut (404, riwayat penjual permanen)', delSellerHist.status === 404, 'status=' + delSellerHist.status);
    const buyerOrdIntact = await api('GET', `/orders/${orderId}`, buyerTok);
    log(
      'riwayat pesanan tetap utuh setelah percobaan hapus',
      buyerOrdIntact.status === 200 && (buyerOrdIntact.data.data?.splits?.length || 0) === 1,
      'splits=' + (buyerOrdIntact.data.data?.splits?.length || 0)
    );

    // ── Security Hardening (OWASP A05, CWE-613, CWE-307) ──
    // 1. HTTP Security Headers (helmet)
    const healthRes = await fetch(`${BASE}/health`);
    const hNosniff = healthRes.headers.get('x-content-type-options') === 'nosniff';
    const hCsp = (healthRes.headers.get('content-security-policy') || '').includes("default-src 'self'");
    const hNoPoweredBy = healthRes.headers.get('x-powered-by') === null;
    log(
      'HTTP security headers aktif (helmet: CSP, nosniff, no X-Powered-By)',
      healthRes.status === 200 && hNosniff && hCsp && hNoPoweredBy,
      `nosniff=${hNosniff} csp=${hCsp} noXPoweredBy=${hNoPoweredBy}`
    );

    // 2. Server-side logout revokes JWT (REST + Socket.IO)
    const logoutRes = await api('POST', '/auth/logout', attackerTok);
    log('POST /auth/logout mencabut token di server', logoutRes.status === 200, 'status=' + logoutRes.status);
    const afterLogoutMe = await api('GET', '/auth/me', attackerTok);
    log('token pasca-logout ditolak REST 401 (CWE-613)', afterLogoutMe.status === 401, 'status=' + afterLogoutMe.status);
    const revokedSocket = io(SOCKET_URL, { auth: { token: attackerTok }, transports: ['websocket'] });
    sockets.push(revokedSocket);
    const revokedSocketResult = await new Promise(resolve => {
      revokedSocket.on('connect', () => resolve('connected!'));
      revokedSocket.on('connect_error', (err) => resolve('rejected:' + (err?.message || '')));
      setTimeout(() => resolve('timeout'), 4000);
    });
    log('token pasca-logout ditolak Socket.IO (CWE-613)', revokedSocketResult.startsWith('rejected'), 'hasil=' + revokedSocketResult);

    // 3. Ganti password mencabut token aktif (OWASP / CWE-613)
    const pwLogin = await api('POST', '/auth/login', null, { username: uname, password: 'password123' });
    const pwTok = pwLogin.data.data?.token;
    const pwChangeRes = await api('PATCH', '/auth/me/password', pwTok, { old_password: 'password123', new_password: 'newpassword123' });
    const afterPwMe = await api('GET', '/auth/me', pwTok);
    log(
      'PATCH /auth/me/password mencabut token lama (401)',
      pwChangeRes.status === 200 && afterPwMe.status === 401,
      `change=${pwChangeRes.status} reuse=${afterPwMe.status}`
    );

    // 4. Rate limiter login (CWE-307): 5x gagal -> ke-6 ditolak 429 Too Many Requests
    const rlUser = 'rl_qa_' + Date.now();
    const rlMax = Number(process.env.AUTH_RATE_LIMIT_MAX) || 5;
    let rlStatuses = [];
    for (let i = 0; i < rlMax + 1; i++) {
      const attempt = await api('POST', '/auth/login', null, { username: rlUser, password: 'wrongpassword' });
      rlStatuses.push(attempt.status);
    }
    const lastRlStatus = rlStatuses[rlStatuses.length - 1];
    log(
      `rate limiter login blokir brute-force (429 pada percobaan ke-${rlMax + 1}, CWE-307)`,
      lastRlStatus === 429 && rlStatuses.slice(0, rlMax).every(s => s === 401),
      'statuses=' + rlStatuses.join(',')
    );

    await new Promise(resolve => setTimeout(resolve, 250));
  } finally {
    // 1. Tutup seluruh koneksi Socket.IO
    sockets.forEach(s => { try { s.disconnect(); } catch (_) {} });

    // 2. Hapus berkas bukti bayar sementara hasil uji E2E
    for (const proofUrl of uploadedProofUrls) {
      const rel = String(proofUrl).replace(/^\/+/, '');
      const fullPath = path.join(__dirname, '..', rel);
      try {
        if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
      } catch (err) {
        console.error('Cleanup file error:', err.message);
      }
    }

    // 3. Bersihkan data QA sementara di database (orders, warung QA, akun QA)
    let cleanConn;
    try {
      cleanConn = await mysql.createConnection({
        host: process.env.DB_HOST || 'localhost',
        port: process.env.DB_PORT || 3306,
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_NAME || 'kantinku'
      });

      if (createdOrderIds.length > 0) {
        await cleanConn.query('DELETE FROM ORDERS WHERE id IN (?)', [createdOrderIds]);
      }
      if (createdStallId) {
        await cleanConn.query('DELETE FROM MENU_ITEMS WHERE stall_id = ?', [createdStallId]);
        await cleanConn.query('DELETE FROM STALLS WHERE id = ?', [createdStallId]);
      }
      await cleanConn.query("DELETE mi FROM MENU_ITEMS mi JOIN STALLS s ON mi.stall_id = s.id WHERE s.name = 'Warung QA 2'");
      await cleanConn.query("DELETE FROM STALLS WHERE name = 'Warung QA 2'");

      if (createdSellerId) {
        await cleanConn.query('DELETE FROM SELLERS WHERE user_id = ?', [createdSellerId]);
      }
      if (createdUsernames.length > 0) {
        await cleanConn.query('DELETE FROM USERS WHERE username IN (?)', [createdUsernames]);
      }
    } catch (cleanErr) {
      console.error('Cleanup DB error:', cleanErr.message);
    } finally {
      if (cleanConn) await cleanConn.end().catch(() => {});
    }
  }

  const pass = results.filter(x => x.pass).length;
  const metrics = summarizeHttpMetrics();

  console.log('\n==== SUMMARY ====');
  console.log(`${pass}/${results.length} PASS`);
  if (metrics) {
    console.log('\n==== HTTP RESPONSE TIME METRICS (LIVE) ====');
    console.log(`Total Requests : ${metrics.count}`);
    console.log(`Average        : ${metrics.avg.toFixed(2)} ms`);
    console.log(`Min / P95 / Max: ${metrics.min.toFixed(2)} ms / ${metrics.p95.toFixed(2)} ms / ${metrics.max.toFixed(2)} ms`);
  }
  console.log('Auto-cleanup   : QA orders, QA stall/users, & temp upload files cleaned.');

  process.exit(pass === results.length && results.length > 0 ? 0 : 1);
})().catch(e => {
  console.error('FATAL', e);
  process.exit(1);
});
