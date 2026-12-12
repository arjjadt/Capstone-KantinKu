// ============================================================
// KantinKu - Core API Layer & Utilities
// ============================================================

// ── Session Lifecycle Constants & Socket Registry ─────────
const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes (OWASP / CWE-613)
const LAST_ACTIVITY_KEY = 'kantinku_last_activity';
const LOGOUT_REASON_KEY = 'kantinku_logout_reason';
const activeSockets = new Set();
let isLoggingOut = false;
let lastActivityWriteAt = 0;

function touchSessionActivity(force = false) {
  if (!getToken()) return;
  const now = Date.now();
  if (!force && now - lastActivityWriteAt < 15000) return;
  lastActivityWriteAt = now;
  localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
}

function registerActiveSocket(sock) {
  if (!sock) return;
  activeSockets.add(sock);
  sock.on('connect_error', (err) => {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('authentication error') && getToken()) {
      logout('Sesi login Anda telah berakhir atau dicabut. Silakan login kembali.', { skipServerCall: true });
    }
  });
}

function disconnectAllSockets() {
  activeSockets.forEach(sock => {
    try {
      sock.disconnect();
    } catch (_) {}
  });
  activeSockets.clear();
}

// ── Fetch Wrapper ──────────────────────────────────────────
async function fetchApi(endpoint, options = {}) {
  const token = localStorage.getItem('kantinku_token');

  const defaultHeaders = {
    'Content-Type': 'application/json'
  };

  if (token) {
    defaultHeaders['Authorization'] = `Bearer ${token}`;
  }

  const config = {
    ...options,
    headers: {
      ...defaultHeaders,
      ...options.headers
    }
  };

  // If FormData, remove Content-Type so browser sets it automatically with boundary
  if (options.body instanceof FormData) {
    delete config.headers['Content-Type'];
  }

  try {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, config);
    const data = await response.json().catch(() => ({}));

    const isPublicAuthEndpoint = endpoint === '/auth/login' || endpoint === '/auth/register';
    if (response.status === 401 && !isPublicAuthEndpoint && token) {
      logout('Sesi login Anda telah berakhir atau tidak valid. Silakan login kembali.', { skipServerCall: true });
      throw new Error(data.message || 'Sesi login telah berakhir');
    }

    if (!response.ok) {
      throw new Error(data.message || 'API Request Failed');
    }

    if (token) touchSessionActivity();
    return data;
  } catch (error) {
    console.error('API Error:', error);
    throw error;
  }
}

// ── Auth Helpers ───────────────────────────────────────────
function getUser() {
  const user = localStorage.getItem('kantinku_user');
  return user ? JSON.parse(user) : null;
}

function getToken() {
  return localStorage.getItem('kantinku_token');
}

function isLoggedIn() {
  return !!getToken() && !!getUser();
}

function saveAuth(token, user) {
  localStorage.setItem('kantinku_token', token);
  localStorage.setItem('kantinku_user', JSON.stringify(user));
  localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
  lastActivityWriteAt = Date.now();
}

function getBasePath() {
  if (window.location.protocol === 'file:') {
    const p = window.location.pathname;
    if (p.includes('/seller/') || p.includes('/admin/')) return '../';
    return './';
  }
  return '/';
}

async function logout(reason = '', options = {}) {
  if (isLoggingOut) return;
  isLoggingOut = true;

  const reasonMsg = typeof reason === 'string' ? reason.trim() : '';
  const token = getToken();

  // Disconnect any active Socket.IO clients immediately
  disconnectAllSockets();

  // Clear local session state first so cross-tab listeners fire right away
  localStorage.removeItem('kantinku_token');
  localStorage.removeItem('kantinku_user');
  localStorage.removeItem('kantinku_cart');
  localStorage.removeItem(LAST_ACTIVITY_KEY);

  if (reasonMsg) {
    try {
      sessionStorage.setItem(LOGOUT_REASON_KEY, reasonMsg);
    } catch (_) {}
  }

  // Revoke JWT server-side (best-effort with bounded timeout before navigation)
  if (token && !options.skipServerCall) {
    try {
      await Promise.race([
        fetch(`${API_BASE_URL}/auth/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          keepalive: true
        }).catch(() => {}),
        new Promise(resolve => setTimeout(resolve, 400))
      ]);
    } catch (_) {}
  }

  const onLoginPage = (window.location.pathname || '').endsWith('login.html');
  if (onLoginPage) {
    isLoggingOut = false;
    if (reasonMsg) {
      try { sessionStorage.removeItem(LOGOUT_REASON_KEY); } catch (_) {}
      showToast(reasonMsg, 'warning', 5000);
    }
    return;
  }

  window.location.href = getBasePath() + 'login.html';
}

function initSessionIdleMonitor() {
  // Sync logout across browser tabs when another tab clears kantinku_token
  window.addEventListener('storage', (e) => {
    if (e.key === 'kantinku_token' && !e.newValue && !isLoggingOut) {
      disconnectAllSockets();
      const onLoginPage = (window.location.pathname || '').endsWith('login.html');
      if (!onLoginPage) {
        try {
          sessionStorage.setItem(LOGOUT_REASON_KEY, 'Anda telah keluar dari sesi pada tab lain.');
        } catch (_) {}
        window.location.href = getBasePath() + 'login.html';
      }
    }
  });

  if (!isLoggedIn()) return;

  const checkIdle = () => {
    if (!isLoggedIn() || isLoggingOut) return;
    const raw = localStorage.getItem(LAST_ACTIVITY_KEY);
    if (!raw) {
      touchSessionActivity(true);
      return;
    }
    const elapsed = Date.now() - Number(raw);
    if (elapsed > IDLE_TIMEOUT_MS) {
      logout('Sesi Anda berakhir otomatis karena tidak ada aktivitas selama 30 menit.');
    }
  };

  // Immediately enforce idle timeout on page load / tab reopen
  checkIdle();
  if (isLoggingOut) return;
  touchSessionActivity(true);

  const onImmediateActivity = () => touchSessionActivity(false);
  ['click', 'keydown', 'touchstart', 'scroll', 'mousemove'].forEach(evt => {
    window.addEventListener(evt, onImmediateActivity, { passive: true });
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkIdle();
  });

  setInterval(checkIdle, 30 * 1000);
}

function requireAuth(allowedRoles = []) {
  const token = getToken();
  const user = getUser();

  if (!token || !user) {
    window.location.href = getBasePath() + 'login.html';
    return false;
  }

  if (allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
    showToast('Anda tidak memiliki akses ke halaman ini.', 'error');
    window.location.href = getBasePath() + 'index.html';
    return false;
  }

  return true;
}

// ── Cart Helpers (localStorage persistence) ────────────────
function getCart() {
  const cart = localStorage.getItem('kantinku_cart');
  return cart ? JSON.parse(cart) : [];
}

function saveCart(cart) {
  localStorage.setItem('kantinku_cart', JSON.stringify(cart));
}

function clearCart() {
  localStorage.removeItem('kantinku_cart');
}

function addToCart(item) {
  // item: { menuItemId, stallId, stallName, name, price, quantity, notes, photoUrl }
  const cart = getCart();
  const existing = cart.find(c => c.menuItemId === item.menuItemId);

  if (existing) {
    existing.quantity += item.quantity || 1;
    if (item.notes) existing.notes = item.notes;
  } else {
    cart.push({
      menuItemId: item.menuItemId,
      stallId: item.stallId,
      stallName: item.stallName || '',
      name: item.name,
      price: parseFloat(item.price),
      quantity: item.quantity || 1,
      notes: item.notes || '',
      photoUrl: item.photoUrl || ''
    });
  }

  saveCart(cart);
  return cart;
}

function removeFromCart(menuItemId) {
  let cart = getCart();
  cart = cart.filter(c => c.menuItemId !== menuItemId);
  saveCart(cart);
  return cart;
}

function updateCartQuantity(menuItemId, qty) {
  const cart = getCart();
  const item = cart.find(c => c.menuItemId === menuItemId);
  if (item) {
    if (qty <= 0) {
      return removeFromCart(menuItemId);
    }
    item.quantity = qty;
    saveCart(cart);
  }
  return cart;
}

function updateCartNotes(menuItemId, notes) {
  const cart = getCart();
  const item = cart.find(c => c.menuItemId === menuItemId);
  if (item) {
    item.notes = notes;
    saveCart(cart);
  }
  return cart;
}

function getCartCount() {
  return getCart().reduce((sum, item) => sum + item.quantity, 0);
}

function getCartTotal() {
  return getCart().reduce((sum, item) => sum + (item.price * item.quantity), 0);
}

function getCartByStall() {
  const cart = getCart();
  const grouped = {};
  cart.forEach(item => {
    if (!grouped[item.stallId]) {
      grouped[item.stallId] = { stallName: item.stallName, items: [] };
    }
    grouped[item.stallId].items.push(item);
  });
  return grouped;
}

// ── Currency Formatter ─────────────────────────────────────
function formatRupiah(number) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(number);
}

// ── Toast Notification System ──────────────────────────────
function showToast(message, type = 'info', duration = 3500) {
  // Remove existing toasts
  const existing = document.querySelectorAll('.kantinku-toast');
  existing.forEach(t => t.remove());

  const toast = document.createElement('div');
  toast.className = 'kantinku-toast';

  const colors = {
    success: { bg: '#006d3e', icon: 'check_circle' },
    error: { bg: '#ba1a1a', icon: 'error' },
    info: { bg: '#24619d', icon: 'info' },
    warning: { bg: '#ab3500', icon: 'warning' }
  };

  const c = colors[type] || colors.info;
  const isError = type === 'error';

  toast.className = 'kk-toast';
  toast.setAttribute('role', isError ? 'alert' : 'status');
  toast.setAttribute('aria-live', isError ? 'assertive' : 'polite');
  toast.setAttribute('aria-atomic', 'true');

  const cartBar = document.getElementById('cart-bar');
  const hasVisibleCartBar = !!(cartBar && !cartBar.classList.contains('hidden'));
  const hasBottomNav = !!document.querySelector('nav.fixed.bottom-0');
  const mobileBottom = hasVisibleCartBar ? '144px' : (hasBottomNav ? '84px' : '24px');

  toast.style.cssText = `
    position: fixed; left: 50%; transform: translateX(-50%) translateY(100px);
    --kk-toast-bottom: 24px; --kk-toast-bottom-mobile: ${mobileBottom};
    background: ${c.bg}; color: #fff; padding: 13px 20px; border-radius: 14px;
    font-family: 'Plus Jakarta Sans', system-ui, sans-serif; font-size: 13.5px; font-weight: 600;
    display: flex; align-items: center; gap: 10px; z-index: 99999;
    box-shadow: 0 12px 32px -4px rgba(15, 23, 42, 0.28); max-width: 92vw;
    transition: transform 0.35s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.35s ease;
    opacity: 0;
  `;

  toast.innerHTML = `
    <span class="material-symbols-outlined" aria-hidden="true" style="font-size: 20px;">${c.icon}</span>
    <span>${message}</span>
  `;

  document.body.appendChild(toast);

  // Animate in
  requestAnimationFrame(() => {
    toast.style.transform = 'translateX(-50%) translateY(0)';
    toast.style.opacity = '1';
  });

  // Animate out
  setTimeout(() => {
    toast.style.transform = 'translateX(-50%) translateY(100px)';
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 400);
  }, duration);
}

// ── Shimmer Skeleton Loader ────────────────────────────────
function showLoading(container, variant = 'cards') {
  if (typeof container === 'string') container = document.querySelector(container);
  if (!container) return;

  if (variant === 'grid') {
    container.innerHTML = Array(3).fill(0).map(() => `
      <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 overflow-hidden shadow-sm">
        <div class="kk-skeleton h-44 w-full"></div>
        <div class="p-4 space-y-2.5">
          <div class="kk-skeleton h-4 w-2/3 rounded-lg"></div>
          <div class="kk-skeleton h-3.5 w-1/3 rounded-lg"></div>
          <div class="kk-skeleton h-9 w-full rounded-xl mt-2"></div>
        </div>
      </div>
    `).join('');
    return;
  }

  if (variant === 'table') {
    container.innerHTML = `
      <div class="col-span-full bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-3">
        <div class="kk-skeleton h-4 w-1/3 rounded-lg"></div>
        <div class="kk-skeleton h-10 w-full rounded-xl"></div>
        <div class="kk-skeleton h-10 w-full rounded-xl"></div>
        <div class="kk-skeleton h-10 w-full rounded-xl"></div>
      </div>
    `;
    return;
  }

  container.innerHTML = `
    <div class="col-span-full space-y-3">
      ${Array(3).fill(0).map(() => `
        <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-3">
          <div class="flex items-center justify-between gap-3">
            <div class="kk-skeleton h-4 w-1/3 rounded-lg"></div>
            <div class="kk-skeleton h-6 w-20 rounded-full"></div>
          </div>
          <div class="kk-skeleton h-3.5 w-2/3 rounded-lg"></div>
          <div class="kk-skeleton h-3.5 w-1/2 rounded-lg"></div>
        </div>
      `).join('')}
    </div>
  `;
}

// ── Clean Empty State Helper ───────────────────────────────
function renderEmptyState(icon, title, subtitle = '') {
  return `
    <div class="col-span-full bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm text-center py-12 px-6">
      <div class="w-12 h-12 mx-auto rounded-2xl bg-surface-container flex items-center justify-center mb-3">
        <span class="material-symbols-outlined text-2xl text-on-surface-variant" aria-hidden="true">${icon}</span>
      </div>
      <p class="text-sm font-bold text-on-surface">${title}</p>
      ${subtitle ? `<p class="text-xs text-on-surface-variant mt-1">${subtitle}</p>` : ''}
    </div>
  `;
}

// ── Clean Error State Helper with Recovery CTA ─────────────
function renderErrorState(message, retryCall = '') {
  return `
    <div class="col-span-full bg-surface-container-lowest rounded-2xl border border-error/25 shadow-sm text-center py-10 px-6" role="alert">
      <div class="w-12 h-12 mx-auto rounded-2xl bg-error/10 flex items-center justify-center mb-3">
        <span class="material-symbols-outlined text-2xl text-error" aria-hidden="true">error</span>
      </div>
      <p class="text-sm font-bold text-on-surface">${message}</p>
      <p class="text-xs text-on-surface-variant mt-1">Periksa koneksi Anda lalu coba muat ulang data.</p>
      ${retryCall ? `<button type="button" onclick="${retryCall}" class="mt-4 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-5 py-2.5 bg-primary hover:bg-on-primary-container text-on-primary rounded-xl text-sm font-semibold transition-colors">
        <span class="material-symbols-outlined text-[18px]" aria-hidden="true">refresh</span>Coba Lagi
      </button>` : ''}
    </div>
  `;
}

// ── Date Formatter ─────────────────────────────────────────
function formatDate(dateStr) {
  const d = new Date(dateStr);
  return d.toLocaleDateString('id-ID', {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });
}

function formatDateShort(dateStr) {
  const d = new Date(dateStr);
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
}

function timeAgo(dateStr) {
  const now = new Date();
  const d = new Date(dateStr);
  const diff = Math.floor((now - d) / 1000);
  if (diff < 60) return 'Baru saja';
  if (diff < 3600) return `${Math.floor(diff / 60)} menit lalu`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} jam lalu`;
  return formatDate(dateStr);
}

// ── Status Label & Badge Helper (Soft Pill Style) ──────────
function getStatusLabel(status) {
  const labels = {
    'pending': 'Menunggu',
    'preparing': 'Dimasak',
    'ready': 'Siap Diambil',
    'completed': 'Selesai',
    'cancelled': 'Dibatalkan',
    'approved': 'Disetujui',
    'rejected': 'Ditolak'
  };
  return labels[status] || status;
}

function getStatusBadge(status) {
  const map = {
    'pending': { label: 'Menunggu', color: 'bg-amber-50 text-amber-800 ring-amber-600/20', icon: 'schedule' },
    'preparing': { label: 'Dimasak', color: 'bg-blue-50 text-blue-800 ring-blue-600/20', icon: 'skillet' },
    'ready': { label: 'Siap Diambil', color: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20', icon: 'check_circle' },
    'completed': { label: 'Selesai', color: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20', icon: 'verified' },
    'cancelled': { label: 'Dibatalkan', color: 'bg-red-50 text-red-800 ring-red-600/20', icon: 'cancel' },
    'approved': { label: 'Disetujui', color: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20', icon: 'check_circle' },
    'rejected': { label: 'Ditolak', color: 'bg-red-50 text-red-800 ring-red-600/20', icon: 'cancel' }
  };
  const s = map[status] || { label: status, color: 'bg-slate-100 text-slate-700 ring-slate-500/20', icon: 'help' };
  return `<span class="kk-pill px-2.5 py-1 text-xs ring-1 ring-inset ${s.color}">
    <span class="material-symbols-outlined text-[14px]" aria-hidden="true">${s.icon}</span>${s.label}
  </span>`;
}

// ── Status Progress Helper ─────────────────────────────────
function getStatusProgress(status) {
  const steps = ['pending', 'preparing', 'ready', 'completed'];
  const idx = steps.indexOf(status);
  if (status === 'cancelled') return -1;
  return idx;
}

// ── Buyer Navigation & Active Orders Badge ─────────────────
function updateOrdersNavBadges(count) {
  const safeCount = Number(count) || 0;
  const label = safeCount > 9 ? '9+' : String(safeCount);
  document.querySelectorAll('[data-orders-badge]').forEach(el => {
    if (safeCount > 0) {
      el.textContent = label;
      el.classList.remove('hidden');
      el.classList.add('inline-flex');
    } else {
      el.textContent = '0';
      el.classList.add('hidden');
      el.classList.remove('inline-flex');
    }
  });
}

async function initBuyerOrdersNav() {
  const loggedIn = isLoggedIn();
  const user = getUser();
  const isBuyer = loggedIn && user && user.role === 'buyer';

  document.querySelectorAll('[data-nav-orders]').forEach(el => {
    if (isBuyer) {
      el.classList.remove('hidden');
      el.classList.add('inline-flex');
    } else {
      el.classList.add('hidden');
      el.classList.remove('inline-flex');
    }
  });

  document.querySelectorAll('[data-nav-auth]').forEach(el => {
    if (loggedIn) {
      el.classList.remove('hidden');
      el.classList.add('inline-flex');
    } else {
      el.classList.add('hidden');
      el.classList.remove('inline-flex');
    }
  });

  if (!isBuyer) return;
  if (document.querySelectorAll('[data-orders-badge]').length === 0) return;

  // orders.html already fetches /orders and calls updateOrdersNavBadges() in renderOrders()
  const path = window.location.pathname || '';
  if (path.endsWith('/orders.html') || path.endsWith('orders.html')) return;

  try {
    const token = getToken();
    if (!token) return;
    const res = await fetch(`${API_BASE_URL}/orders`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (res.status === 401) {
      logout('Sesi login Anda telah berakhir atau tidak valid. Silakan login kembali.', { skipServerCall: true });
      return;
    }
    if (!res.ok) return;
    const json = await res.json();
    const orders = json.data || [];
    const activeCount = orders.filter(o =>
      !['completed', 'cancelled'].includes(o.status) ||
      (o.payment_status === 'pending' && o.status !== 'cancelled')
    ).length;
    updateOrdersNavBadges(activeCount);
  } catch (e) {
    // Non-blocking navbar badge check
  }
}

// ── Global Escape Key Handler for Modals & Dropdowns ───────
function initGlobalEscapeHandler() {
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;

    const modalClosers = [
      ['buyer-proof-viewer-modal', 'closeBuyerProofViewer'],
      ['payment-proof-modal', 'closePaymentProofModal'],
      ['payment-reject-modal', 'closeRejectPaymentModal'],
      ['payment-modal', 'closePaymentModal'],
      ['rating-modal', 'closeRatingModal'],
      ['reviews-modal', 'closeReviewsModal'],
      ['checkout-modal', 'closeCheckoutModal'],
      ['menu-modal', 'closeMenuModal'],
      ['review-modal', 'closeReviewModal'],
      ['edit-umkm-modal', 'closeEditUmkmModal'],
      ['create-umkm-modal', 'closeCreateUmkmModal'],
      ['create-seller-modal', 'closeCreateSellerModal']
    ];

    for (const [id, fnName] of modalClosers) {
      const el = document.getElementById(id);
      if (el && !el.classList.contains('hidden')) {
        if (typeof window[fnName] === 'function') {
          window[fnName]();
        } else {
          el.classList.add('hidden');
          document.body.style.overflow = '';
        }
        return;
      }
    }

    const dropdown = document.getElementById('user-dropdown');
    if (dropdown && !dropdown.classList.contains('hidden')) {
      dropdown.classList.add('hidden');
      const btn = document.getElementById('user-menu-btn');
      if (btn) {
        btn.setAttribute('aria-expanded', 'false');
        btn.focus();
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initSessionIdleMonitor();
  initBuyerOrdersNav();
  initGlobalEscapeHandler();
});
