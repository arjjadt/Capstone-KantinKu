let currentTab = 'active';
let allOrders = [];
let selectedStars = 0;
let socket = null;
let selectedSplits = new Set();
let countdownTimer = null;
const VERIFICATION_TTL_MS = 30 * 60 * 1000;
const PAYMENT_TTL_MS = 30 * 60 * 1000;

document.addEventListener('DOMContentLoaded', async () => {
  if (!requireAuth()) return;
  setupPaymentProofPreview();
  await loadOrders();
  setupSocket();
  startCountdowns();

  // Auto-open QRIS payment modal right after checkout (?orderId=...&pay=1)
  const params = new URLSearchParams(window.location.search);
  const targetOrderId = params.get('orderId');
  if (targetOrderId && params.get('pay') === '1') {
    const order = allOrders.find(o => o.id === targetOrderId);
    if (order && order.payment && order.payment.status === 'pending') {
      openPaymentModal(targetOrderId);
    }
  }
});

// ── Tab Switching ──────────────────────────────
function switchOrderTab(tab) {
  currentTab = tab;
  document.getElementById('tab-active').className = `flex-1 py-3 text-sm font-semibold text-center border-b-2 transition ${tab === 'active' ? 'border-primary text-primary' : 'border-transparent text-on-surface-variant hover:text-on-surface'}`;
  document.getElementById('tab-history').className = `flex-1 py-3 text-sm font-semibold text-center border-b-2 transition ${tab === 'history' ? 'border-primary text-primary' : 'border-transparent text-on-surface-variant hover:text-on-surface'}`;
  renderOrders();
}

// ── Load Orders ────────────────────────────────
async function loadOrders() {
  const container = document.getElementById('orders-container');
  showLoading(container);
  selectedSplits.clear();

  try {
    const res = await fetchApi('/orders');
    const orders = res.data || [];

    // Load details for each order
    allOrders = [];
    for (const order of orders) {
      try {
        const detailRes = await fetchApi(`/orders/${order.id}`);
        allOrders.push(detailRes.data);
      } catch (e) {
        console.error('Failed to load order detail:', e);
      }
    }

    renderOrders();
    joinActiveOrderRooms();
  } catch (error) {
    container.innerHTML = `
      <div class="text-center py-16">
        <span class="material-symbols-outlined text-5xl text-error mb-3">error</span>
        <p class="text-sm text-on-surface-variant">Gagal memuat pesanan</p>
        <button onclick="loadOrders()" class="mt-3 px-4 py-2 bg-primary text-on-primary rounded-lg text-sm">Coba Lagi</button>
      </div>
    `;
  }
}

// ── Render Orders ──────────────────────────────
function renderOrders() {
  const container = document.getElementById('orders-container');
  const empty = document.getElementById('orders-empty');
  const activeStatuses = ['pending', 'preparing', 'ready'];
  const historyStatuses = ['completed', 'cancelled'];

  // Pending-payment parent orders (for centralized QRIS banner per checkout)
  const pendingPaymentOrders = allOrders.filter(order =>
    order.payment &&
    order.payment.status === 'pending' &&
    order.status !== 'cancelled' &&
    (order.splits || []).some(s => activeStatuses.includes(s.status))
  );

  // Flatten all splits from all orders and attach parent payment info
  let splits = [];
  allOrders.forEach(order => {
    if (order.splits) {
      order.splits.forEach(split => {
        splits.push({
          ...split,
          orderId: order.id,
          orderDate: order.created_at,
          orderTotal: order.total_price,
          payment: order.payment || null
        });
      });
    }
  });

  // Filter by tab
  const filtered = currentTab === 'active'
    ? splits.filter(s => activeStatuses.includes(s.status))
    : splits.filter(s => historyStatuses.includes(s.status));

  if (filtered.length === 0 && (currentTab !== 'active' || pendingPaymentOrders.length === 0)) {
    container.innerHTML = '';
    empty.classList.remove('hidden');
    updateHistoryToolbar();
    return;
  }

  empty.classList.add('hidden');
  const paymentCardsHtml = currentTab === 'active' && pendingPaymentOrders.length > 0
    ? pendingPaymentOrders.map(order => renderPendingPaymentBanner(order)).join('')
    : '';
  const splitCardsHtml = filtered.map(split => renderSplitCard(split, currentTab === 'history')).join('');

  container.innerHTML = paymentCardsHtml + splitCardsHtml;
  updateHistoryToolbar();
}

function renderPendingPaymentBanner(order) {
  const payment = order.payment;
  const hasProof = !!payment.proof_url;
  const proofFullUrl = hasProof ? `${API_BASE_URL.replace('/api', '')}${payment.proof_url}` : '';
  const stallNames = (order.splits || []).map(s => s.stall_name).join(', ');
  const expiresAt = new Date(payment.created_at || order.created_at).getTime() + PAYMENT_TTL_MS;

  return `
    <div class="rounded-2xl border ${hasProof ? 'bg-blue-50/70 border-blue-200/90' : 'bg-amber-50/80 border-amber-200/90'} p-4 sm:p-5 shadow-sm space-y-3">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2 mb-1">
            <span class="kk-pill px-2.5 py-0.5 text-xs ring-1 ring-inset ${hasProof ? 'bg-blue-50 text-blue-800 ring-blue-600/20' : 'bg-amber-50 text-amber-800 ring-amber-600/20'}">
              <span class="material-symbols-outlined text-[14px]">${hasProof ? 'hourglass_top' : 'qr_code_2'}</span>
              ${hasProof ? 'Menunggu Konfirmasi Admin' : 'Menunggu Pembayaran'}
            </span>
            <span class="text-[11px] font-mono text-on-surface-variant">#${order.id.slice(0, 8).toUpperCase()}</span>
          </div>
          <p class="text-base font-extrabold text-on-surface tabular-nums">${formatRupiah(order.total_price)}</p>
          <p class="text-xs text-on-surface-variant mt-0.5">Warung: ${stallNames || '-'}</p>
        </div>
        ${!hasProof ? `
          <div class="text-right">
            <p class="text-[11px] text-amber-800 font-medium">Batas bayar</p>
            <p class="text-xs font-bold text-amber-900 tabular-nums" data-payment-expires="${expiresAt}">--:--</p>
          </div>
        ` : ''}
      </div>

      <p class="text-xs ${hasProof ? 'text-blue-900' : 'text-amber-900'}">
        ${hasProof
          ? 'Bukti pembayaran QRIS Anda telah diterima. Pesanan akan otomatis diteruskan ke warung segera setelah Admin mengonfirmasi.'
          : 'Lakukan pembayaran via <strong>QRIS Admin KantinKu — BCA</strong> (a.n. Naufal Labib Rahmadany) dan unggah bukti transfer dalam 30 menit agar pesanan diteruskan ke dapur penjual.'}
      </p>

      <div class="flex flex-wrap gap-2">
        <button onclick="openPaymentModal('${order.id}')"
          class="flex-1 min-w-[160px] bg-primary hover:bg-on-primary-container text-on-primary text-xs sm:text-sm font-semibold py-2.5 px-4 rounded-xl transition flex items-center justify-center gap-1.5">
          <span class="material-symbols-outlined text-[18px]">${hasProof ? 'upload' : 'qr_code_scanner'}</span>
          ${hasProof ? 'Ganti Bukti Pembayaran' : 'Bayar QRIS & Upload Bukti'}
        </button>
        ${hasProof ? `
          <button onclick="openBuyerProofViewer('${proofFullUrl}')"
            class="flex-1 min-w-[120px] bg-surface border border-blue-200 text-blue-800 text-xs sm:text-sm font-semibold py-2.5 px-4 rounded-xl hover:bg-blue-100/50 transition flex items-center justify-center gap-1.5">
            <span class="material-symbols-outlined text-[18px]">image</span>
            Lihat Bukti
          </button>
        ` : ''}
      </div>
    </div>
  `;
}

// ── Bulk Delete (History) ──────────────────────
function updateHistoryToolbar() {
  const toolbar = document.getElementById('history-toolbar');
  if (!toolbar) return;
  const show = currentTab === 'history' && document.querySelectorAll('.history-checkbox').length > 0;
  toolbar.classList.toggle('hidden', !show);
  if (!show) return;

  const btn = document.getElementById('delete-selected-btn');
  const count = selectedSplits.size;
  btn.disabled = count === 0;
  btn.innerHTML = `<span class="material-symbols-outlined text-[18px]">delete</span> Hapus terpilih${count ? ` (${count})` : ''}`;

  const all = document.getElementById('select-all-history');
  const boxes = document.querySelectorAll('.history-checkbox');
  all.checked = boxes.length > 0 && count === boxes.length;
}

function toggleSplitSelection(id, checked) {
  if (checked) selectedSplits.add(id);
  else selectedSplits.delete(id);
  updateHistoryToolbar();
}

function toggleSelectAllHistory(checked) {
  document.querySelectorAll('.history-checkbox').forEach(box => {
    box.checked = checked;
    if (checked) selectedSplits.add(box.dataset.splitId);
    else selectedSplits.delete(box.dataset.splitId);
  });
  updateHistoryToolbar();
}

async function deleteSelectedHistory() {
  if (selectedSplits.size === 0) return;
  if (!confirm(`Hapus ${selectedSplits.size} pesanan dari riwayat? Tindakan ini tidak bisa dibatalkan.`)) return;

  const btn = document.getElementById('delete-selected-btn');
  btn.disabled = true;
  try {
    const res = await fetchApi('/orders/history', {
      method: 'DELETE',
      body: JSON.stringify({ splitIds: [...selectedSplits] })
    });
    showToast(`${res.data.deleted} pesanan dihapus dari riwayat`, 'success');
    await loadOrders();
  } catch (e) {
    showToast(e.message || 'Gagal menghapus riwayat', 'error');
    btn.disabled = false;
  }
}

function formatDiningOption(option) {
  const isTakeaway = option === 'takeaway';
  return {
    label: isTakeaway ? 'Bungkus' : 'Makan di Tempat',
    icon: isTakeaway ? 'takeout_dining' : 'restaurant',
    badgeClass: isTakeaway
      ? 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20'
      : 'bg-blue-50 text-blue-800 ring-1 ring-inset ring-blue-600/20'
  };
}

function getHeaderStatusBadge(split) {
  const payment = split.payment;
  if (payment && payment.status === 'pending' && split.status !== 'cancelled') {
    if (payment.proof_url) {
      return `<span class="kk-pill px-2.5 py-1 text-xs ring-1 ring-inset bg-blue-50 text-blue-800 ring-blue-600/20">
        <span class="material-symbols-outlined text-[14px]">hourglass_top</span>Menunggu Konfirmasi Admin
      </span>`;
    }
    return `<span class="kk-pill px-2.5 py-1 text-xs ring-1 ring-inset bg-amber-50 text-amber-800 ring-amber-600/20">
      <span class="material-symbols-outlined text-[14px]">qr_code_2</span>Menunggu Pembayaran
    </span>`;
  }
  if (payment && payment.status === 'failed') {
    return `<span class="kk-pill px-2.5 py-1 text-xs ring-1 ring-inset bg-red-50 text-red-800 ring-red-600/20">
      <span class="material-symbols-outlined text-[14px]">cancel</span>Pembayaran Ditolak
    </span>`;
  }
  return getStatusBadge(split.status);
}

function renderSplitCard(split, selectable = false) {
  const progress = getStatusProgress(split.status);
  const steps = ['pending', 'preparing', 'ready', 'completed'];
  const stepLabels = ['Antrean', 'Dimasak', 'Siap', 'Selesai'];
  const isCancelled = split.status === 'cancelled';
  const dining = formatDiningOption(split.dining_option);
  const payment = split.payment;
  const isPendingPayment = payment && payment.status === 'pending' && !isCancelled;
  const isPaymentFailed = payment && payment.status === 'failed';
  const isPaid = !payment || payment.status === 'paid';

  const waPhone = split.stall_whatsapp ? split.stall_whatsapp.replace(/^0/, '62') : '';
  const waMsg = encodeURIComponent(`Halo Warung ${split.stall_name}, saya ingin bertanya tentang pesanan Antrean nomor ${split.queue_number}...`);
  const hasRated = split.is_rated > 0;

  return `
    <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden" id="split-${split.id}">
      <!-- Header -->
      <div class="px-4 sm:px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-3 min-w-0">
          ${selectable ? `<input type="checkbox" class="history-checkbox rounded text-primary focus:ring-primary h-4 w-4 border-surface-container-highest flex-shrink-0" data-split-id="${split.id}" ${selectedSplits.has(split.id) ? 'checked' : ''} onchange="toggleSplitSelection('${split.id}', this.checked)"/>` : ''}
          <div class="w-10 h-10 rounded-xl bg-primary-container/20 flex items-center justify-center flex-shrink-0">
            ${split.stall_photo
              ? `<img src="${API_BASE_URL.replace('/api','')}${split.stall_photo}" class="w-full h-full rounded-xl object-cover"/>`
              : '<span class="material-symbols-outlined text-primary">storefront</span>'}
          </div>
          <div class="min-w-0">
            <p class="text-sm font-bold text-on-surface truncate">${split.stall_name || 'Warung'}</p>
            <p class="text-[11px] text-on-surface-variant">${timeAgo(split.orderDate || split.created_at)}</p>
          </div>
        </div>
        ${getHeaderStatusBadge(split)}
      </div>

      <!-- Queue Number & Progress -->
      <div class="px-4 sm:px-5 py-4">
        <div class="text-center mb-4">
          <p class="text-xs text-on-surface-variant mb-1">Nomor Antrean</p>
          <p class="text-2xl sm:text-3xl font-extrabold text-primary tracking-wider break-all tabular-nums">${split.queue_number}</p>
        </div>

        <!-- Payment Gate / Progress Bar -->
        ${isPendingPayment ? `
        <div class="rounded-xl border ${payment.proof_url ? 'bg-blue-50 border-blue-200 text-blue-900' : 'bg-amber-50 border-amber-200 text-amber-900'} p-3 mb-4 text-center text-xs">
          <p class="font-semibold">${payment.proof_url ? 'Bukti pembayaran sedang diverifikasi Admin' : 'Belum masuk antrean dapur'}</p>
          <p class="mt-0.5 opacity-90">${payment.proof_url ? 'Antrean warung akan otomatis aktif segera setelah Admin mengonfirmasi lunas.' : 'Selesaikan pembayaran QRIS pada panel di atas agar pesanan diteruskan ke warung.'}</p>
        </div>
        ` : !isCancelled ? `
        <div class="flex items-center justify-between mb-4 px-1 sm:px-2">
          ${steps.map((step, i) => `
            ${i > 0 ? `<div class="progress-line ${progress >= i ? 'active' : 'inactive'}"></div>` : ''}
            <div class="flex flex-col items-center gap-1">
              <div class="progress-dot ${progress >= i ? 'active' : 'inactive'}">
                <span class="material-symbols-outlined text-[14px]">${progress >= i ? 'check' : (i + 1)}</span>
              </div>
              <span class="text-[10px] font-medium ${progress >= i ? 'text-tertiary' : 'text-on-surface-variant'}">${stepLabels[i]}</span>
            </div>
          `).join('')}
        </div>
        ` : `
        <div class="text-center mb-4 space-y-1.5">
          <span class="inline-flex items-center gap-1 text-error text-sm font-medium">
            <span class="material-symbols-outlined text-[18px]">cancel</span>
            ${isPaymentFailed ? 'Pesanan Dibatalkan (Pembayaran Ditolak / Kedaluwarsa)' : 'Pesanan Dibatalkan'}
          </span>
          ${isPaymentFailed && payment.rejection_reason ? `
            <p class="text-xs text-error bg-error-container/40 rounded-lg px-3 py-2 max-w-md mx-auto">Alasan: ${payment.rejection_reason}</p>
          ` : ''}
        </div>
        `}

        <!-- Verification Code (show only when paid & ready) -->
        ${isPaid && split.status === 'ready' ? `
        <div class="bg-tertiary/5 border border-tertiary/20 rounded-xl p-4 mb-4 text-center">
          <p class="text-xs text-on-surface-variant mb-2">Kode Verifikasi (tunjukkan ke kasir)</p>
          <div class="flex justify-center gap-1.5 mb-2" id="code-display-${split.id}">
            ${split.verification_code.split('').map(d => `<div class="code-digit">${d}</div>`).join('')}
          </div>
          <button onclick="copyCode('${split.verification_code}')" class="text-xs text-tertiary font-medium hover:underline flex items-center gap-1 mx-auto">
            <span class="material-symbols-outlined text-[14px]">content_copy</span> Salin kode
          </button>
          ${split.ready_at ? `<p class="text-xs font-medium text-on-surface-variant mt-2" data-expires="${new Date(split.ready_at).getTime() + VERIFICATION_TTL_MS}">--:--</p>` : ''}
        </div>
        ` : ''}

        <!-- Dining Option & Payment Status Pill -->
        <div class="flex flex-wrap items-center gap-2 mb-3">
          <span class="kk-pill px-2.5 py-1 text-[11px] ${dining.badgeClass}">
            <span class="material-symbols-outlined text-[12px]">${dining.icon}</span>
            ${dining.label}
          </span>
          ${payment && payment.status === 'paid' ? `
            <span class="kk-pill px-2.5 py-1 text-[11px] bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-600/20">
              <span class="material-symbols-outlined text-[12px]">verified</span>Lunas QRIS
            </span>
          ` : ''}
        </div>

        <!-- Items -->
        <div class="space-y-2 mb-4">
          ${(split.items || []).map(item => `
            <div class="flex items-start justify-between gap-2 text-sm">
              <div class="flex-1 min-w-0">
                <span class="text-on-surface">${item.menu_name_snapshot} <span class="text-on-surface-variant tabular-nums">×${item.quantity}</span></span>
                ${item.notes ? `<p class="text-[11px] text-amber-700 bg-amber-50 px-2 py-0.5 rounded mt-0.5 inline-block">📝 ${item.notes}</p>` : ''}
              </div>
              <span class="text-on-surface font-medium whitespace-nowrap tabular-nums">${formatRupiah(item.price_snapshot * item.quantity)}</span>
            </div>
          `).join('')}
        </div>

        <!-- Subtotal -->
        <div class="flex justify-between text-sm font-bold border-t border-slate-100 pt-3">
          <span>Subtotal Warung</span>
          <span class="text-primary tabular-nums">${formatRupiah(split.subtotal)}</span>
        </div>
      </div>

      <!-- Actions (Responsive Flex-Wrap) -->
      <div class="px-4 sm:px-5 py-3 bg-surface-container-low border-t border-surface-container flex flex-wrap gap-2">
        ${isPendingPayment ? `
        <button onclick="openPaymentModal('${split.orderId}')"
          class="flex-1 min-w-[140px] flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold bg-primary text-on-primary hover:bg-on-primary-container transition">
          <span class="material-symbols-outlined text-[18px]">qr_code_scanner</span> ${payment.proof_url ? 'Detail Pembayaran' : 'Bayar QRIS'}
        </button>
        ` : ''}
        ${waPhone ? `
        <a href="https://wa.me/${waPhone}?text=${waMsg}" target="_blank"
          class="flex-1 min-w-[120px] flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs sm:text-sm font-medium text-tertiary bg-tertiary/10 hover:bg-tertiary/20 transition">
          <span class="material-symbols-outlined text-[18px]">chat</span> WhatsApp
        </a>
        ` : ''}
        ${split.status === 'completed' && !hasRated ? `
        <button onclick="openRatingModal('${split.stall_id}', '${split.id}')"
          class="flex-1 min-w-[120px] bg-tertiary text-on-tertiary text-xs sm:text-sm font-semibold py-2 px-3 rounded-xl hover:bg-on-tertiary-container transition flex items-center justify-center gap-1.5">
          <span class="material-symbols-outlined text-[18px]">star</span> Beri Rating
        </button>
        ` : ''}
        ${isPaid && ['completed', 'ready'].includes(split.status) ? `
        <button onclick="printInvoice('${split.id}')"
          class="flex-1 min-w-[120px] border border-surface-variant text-on-surface-variant text-xs sm:text-sm font-semibold py-2 px-3 rounded-xl hover:bg-surface-container transition flex items-center justify-center gap-1.5">
          <span class="material-symbols-outlined text-[18px]">receipt_long</span> Cetak Struk
        </button>
        ` : ''}
      </div>
    </div>
  `;
}

// ── QRIS Payment Modal & Upload ────────────────
function setupPaymentProofPreview() {
  const input = document.getElementById('payment-proof-input');
  if (!input) return;
  input.addEventListener('change', function() {
    const preview = document.getElementById('payment-proof-preview');
    const img = document.getElementById('payment-proof-img');
    if (this.files && this.files[0]) {
      const reader = new FileReader();
      reader.onload = (e) => {
        img.src = e.target.result;
        preview.classList.remove('hidden');
      };
      reader.readAsDataURL(this.files[0]);
    } else {
      preview.classList.add('hidden');
      img.src = '';
    }
  });
}

function openPaymentModal(orderId) {
  const order = allOrders.find(o => o.id === orderId);
  if (!order || !order.payment) return;

  document.getElementById('pay-modal-order-input').value = order.id;
  document.getElementById('pay-modal-order-id').textContent = `Order #${order.id.slice(0, 8).toUpperCase()}`;
  document.getElementById('pay-modal-amount').textContent = formatRupiah(order.total_price);

  const stallSummary = (order.splits || [])
    .map(s => `${s.stall_name} (${formatRupiah(s.subtotal)})`)
    .join(' · ');
  document.getElementById('pay-modal-stalls').textContent = stallSummary;

  const deadlineDate = new Date(new Date(order.payment.created_at || order.created_at).getTime() + PAYMENT_TTL_MS);
  document.getElementById('pay-modal-deadline').textContent = `(Batas: ${deadlineDate.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })})`;

  const existingBox = document.getElementById('pay-modal-existing-proof');
  const existingImg = document.getElementById('pay-modal-existing-img');
  if (order.payment.proof_url) {
    existingImg.src = `${API_BASE_URL.replace('/api', '')}${order.payment.proof_url}`;
    existingBox.classList.remove('hidden');
  } else {
    existingImg.src = '';
    existingBox.classList.add('hidden');
  }

  document.getElementById('payment-proof-input').value = '';
  document.getElementById('payment-proof-preview').classList.add('hidden');
  const modal = document.getElementById('payment-modal');
  modal.classList.remove('hidden');
  modal.querySelector('.overflow-y-auto')?.scrollTo(0, 0);
  document.body.style.overflow = 'hidden';
}

function closePaymentModal() {
  document.getElementById('payment-modal').classList.add('hidden');
  document.body.style.overflow = '';
}

async function handleUploadPaymentProof(e) {
  e.preventDefault();
  const orderId = document.getElementById('pay-modal-order-input').value;
  const fileInput = document.getElementById('payment-proof-input');
  const btn = document.getElementById('payment-proof-submit-btn');

  if (!fileInput.files || !fileInput.files[0]) {
    showToast('Pilih foto bukti pembayaran terlebih dahulu', 'error');
    return;
  }

  const origHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<div class="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div> Mengunggah...';

  try {
    const formData = new FormData();
    formData.append('proof', fileInput.files[0]);

    await fetchApi(`/orders/${orderId}/payment-proof`, {
      method: 'POST',
      body: formData
    });

    showToast('Bukti pembayaran terkirim! Menunggu konfirmasi Admin.', 'success');
    closePaymentModal();
    await loadOrders();
  } catch (error) {
    showToast(error.message || 'Gagal mengunggah bukti pembayaran', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = origHtml;
  }
}

function openBuyerProofViewer(imgUrl) {
  document.getElementById('buyer-proof-viewer-img').src = imgUrl;
  document.getElementById('buyer-proof-viewer-modal').classList.remove('hidden');
}

function closeBuyerProofViewer() {
  document.getElementById('buyer-proof-viewer-modal').classList.add('hidden');
}

// ── Socket.IO ──────────────────────────────────
function joinActiveOrderRooms() {
  if (!socket || !socket.connected) return;
  allOrders.forEach(order => {
    const isPendingPay = order.payment && order.payment.status === 'pending';
    if (order.splits) {
      order.splits.forEach(split => {
        if (['pending', 'preparing', 'ready'].includes(split.status) || isPendingPay) {
          socket.emit('join_order_room', split.id);
        }
      });
    }
  });
}

function setupSocket() {
  try {
    socket = io(API_BASE_URL.replace('/api', ''), {
      auth: { token: getToken() }
    });

    socket.on('connect', () => {
      console.log('Socket connected');
      // Join rooms for all active splits including orders still waiting for QRIS payment confirmation
      joinActiveOrderRooms();
    });

    socket.on('order:payment_updated', async (data) => {
      console.log('Payment updated:', data);
      const openOrderId = document.getElementById('pay-modal-order-input')?.value;
      if (openOrderId && openOrderId === data.orderId) {
        closePaymentModal();
      }
      showToast('Pembayaran dikonfirmasi Admin! Pesanan diteruskan ke warung.', 'success');
      await loadOrders();
    });

    socket.on('order:status_updated', async (data) => {
      console.log('Status updated:', data);
      if (data.paymentStatus === 'failed') {
        const openOrderId = document.getElementById('pay-modal-order-input')?.value;
        if (openOrderId && openOrderId === data.orderId) {
          closePaymentModal();
        }
        showToast(data.rejectionReason ? `Pembayaran ditolak: ${data.rejectionReason}` : 'Pembayaran ditolak / kedaluwarsa, pesanan dibatalkan.', 'error');
        await loadOrders();
        return;
      }

      // Update local data
      allOrders.forEach(order => {
        if (order.splits) {
          const split = order.splits.find(s => s.id === data.splitId);
          if (split) {
            split.status = data.status;
            split.updated_at = data.updatedAt;
            // Start the countdown the moment the order becomes ready
            if (data.status === 'ready' && !split.ready_at) {
              split.ready_at = data.updatedAt;
            }
          }
        }
      });
      renderOrders();
      showToast(`Pesanan diperbarui: ${data.status}`, 'info');
    });
  } catch (e) {
    console.error('Socket setup failed:', e);
  }
}

// ── Countdowns (Verification Code & Payment TTL) ──
function startCountdowns() {
  if (countdownTimer) return;
  const tick = () => {
    document.querySelectorAll('[data-expires]').forEach(el => {
      const remaining = Number(el.dataset.expires) - Date.now();
      if (remaining <= 0) {
        el.textContent = 'Kode kedaluwarsa';
        el.classList.remove('text-on-surface-variant');
        el.classList.add('text-error');
      } else {
        const m = Math.floor(remaining / 60000);
        const s = Math.floor((remaining % 60000) / 1000);
        el.textContent = `Berlaku ${m}:${String(s).padStart(2, '0')}`;
      }
    });

    document.querySelectorAll('[data-payment-expires]').forEach(el => {
      const remaining = Number(el.dataset.paymentExpires) - Date.now();
      if (remaining <= 0) {
        el.textContent = 'Waktu habis';
        el.classList.remove('text-amber-900');
        el.classList.add('text-error');
      } else {
        const m = Math.floor(remaining / 60000);
        const s = Math.floor((remaining % 60000) / 1000);
        el.textContent = `${m}:${String(s).padStart(2, '0')}`;
      }
    });
  };
  tick();
  countdownTimer = setInterval(tick, 1000);
}

// ── Copy Code ──────────────────────────────────
function copyCode(code) {
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(code).then(() => {
      showToast('Kode berhasil disalin!', 'success');
    }).catch(() => fallbackCopyCode(code));
  } else {
    fallbackCopyCode(code);
  }
}

function fallbackCopyCode(code) {
  try {
    const textArea = document.createElement("textarea");
    textArea.value = code;
    textArea.style.position = "fixed";
    textArea.style.left = "-999999px";
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    const successful = document.execCommand('copy');
    document.body.removeChild(textArea);
    if (successful) {
      showToast('Kode berhasil disalin!', 'success');
    } else {
      showToast('Gagal menyalin kode manual', 'error');
    }
  } catch (err) {
    showToast('Browser tidak mendukung', 'error');
  }
}

// ── Rating ─────────────────────────────────────
let ratingItemsState = {};

function openRatingModal(stallId, splitId) {
  document.getElementById('rating-stall-id').value = stallId;
  document.getElementById('rating-split-id').value = splitId;
  document.getElementById('rating-anonymous').checked = false;
  
  ratingItemsState = {};
  
  const split = allOrders.flatMap(o => o.splits || []).find(s => s.id === splitId);
  if (!split || !split.items) return;

  const container = document.getElementById('rating-items-container');
  container.innerHTML = split.items.map(item => {
    if (!item.menu_item_id) return '';
    ratingItemsState[item.menu_item_id] = { stars: 0, comment: '' };
    return `
      <div class="border border-surface-container-highest rounded-xl p-3 bg-surface-container-lowest">
        <p class="font-medium text-sm text-on-surface mb-2">${item.menu_name_snapshot}</p>
        <div class="flex gap-2 mb-3">
          ${[1, 2, 3, 4, 5].map(n => `
            <button onclick="selectItemStar('${item.menu_item_id}', ${n})" id="star-${item.menu_item_id}-${n}" class="text-3xl text-surface-container-highest hover:text-amber-400 transition">★</button>
          `).join('')}
        </div>
        <textarea onchange="updateItemComment('${item.menu_item_id}', this.value)" rows="2" placeholder="Tulis ulasan (opsional)..."
          class="w-full px-3 py-2 border border-surface-container-highest rounded-lg text-xs bg-surface focus:ring-2 focus:ring-primary resize-none"></textarea>
      </div>
    `;
  }).join('');

  document.getElementById('rating-modal').classList.remove('hidden');
}

function closeRatingModal() {
  document.getElementById('rating-modal').classList.add('hidden');
}

function selectItemStar(menuItemId, n) {
  ratingItemsState[menuItemId].stars = n;
  for (let i = 1; i <= 5; i++) {
    const btn = document.getElementById(`star-${menuItemId}-${i}`);
    if (btn) btn.style.color = i <= n ? '#f59e0b' : '#e0e3e6';
  }
}

function updateItemComment(menuItemId, comment) {
  ratingItemsState[menuItemId].comment = comment;
}

async function submitRating() {
  const stallId = document.getElementById('rating-stall-id').value;
  const splitId = document.getElementById('rating-split-id').value;
  const isAnonymous = document.getElementById('rating-anonymous').checked;
  const btn = document.getElementById('rating-submit-btn');

  const itemsToRate = Object.entries(ratingItemsState)
    .filter(([_, state]) => state.stars > 0)
    .map(([menu_item_id, state]) => ({
      menu_item_id,
      stars: state.stars,
      comment: state.comment
    }));

  if (itemsToRate.length === 0) {
    showToast('Pilih rating bintang minimal untuk satu menu', 'error');
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Mengirim...';

  try {
    await fetchApi('/ratings', {
      method: 'POST',
      body: JSON.stringify({
        stall_id: stallId,
        order_split_id: splitId,
        is_anonymous: isAnonymous,
        items: itemsToRate
      })
    });
    showToast('Rating berhasil dikirim! ⭐', 'success');
    closeRatingModal();
    loadOrders();
  } catch (e) {
    showToast('Gagal mengirim ulasan', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Kirim Rating';
  }
}

// ── Print Invoice ───────────────────────────────
async function printInvoice(splitId) {
  try {
    const res = await fetchApi(`/orders/splits/${splitId}`);
    const data = res.data;
    if (!data) return;
    
    const printWindow = window.open('', '_blank');
    const itemsHtml = data.items.map(i => `
      <div style="display:flex; justify-content:space-between; margin-bottom: 5px;">
        <div>${i.quantity}x ${i.menu_name_snapshot}</div>
        <div>${(parseFloat(i.price_snapshot) * i.quantity).toLocaleString('id-ID')}</div>
      </div>
    `).join('');
    
    const total = data.items.reduce((sum, i) => sum + (parseFloat(i.price_snapshot) * i.quantity), 0);
    const paymentLabel = data.payment_status === 'paid' ? 'LUNAS (QRIS Admin)' : (data.payment_status || '-');

    printWindow.document.write(`
      <html>
        <head>
          <title>Struk Pesanan - ${data.queue_number}</title>
          <style>
            body { font-family: monospace; padding: 20px; max-width: 300px; margin: 0 auto; color: #000; }
            .text-center { text-align: center; }
            .bold { font-weight: bold; }
            .divider { border-top: 1px dashed #000; margin: 10px 0; }
          </style>
        </head>
        <body>
          <div class="text-center bold" style="font-size:18px;">${data.stall_name}</div>
          <div class="text-center">Antrean: <span class="bold" style="font-size:24px;">${data.queue_number}</span></div>
          <div class="divider"></div>
          <div>Tanggal: ${new Date(data.created_at).toLocaleString('id-ID')}</div>
          <div>Tipe: ${formatDiningOption(data.dining_option).label}</div>
          <div>Pembayaran: ${paymentLabel}</div>
          <div class="divider"></div>
          ${itemsHtml}
          <div class="divider"></div>
          <div style="display:flex; justify-content:space-between;" class="bold">
            <div>TOTAL</div>
            <div>Rp ${total.toLocaleString('id-ID')}</div>
          </div>
          <div class="divider"></div>
          <div class="text-center">Terima kasih atas pesanan Anda!</div>
          <script>
            window.onload = function() { window.print(); window.close(); }
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();
  } catch (e) {
    showToast('Gagal memuat data struk', 'error');
  }
}
