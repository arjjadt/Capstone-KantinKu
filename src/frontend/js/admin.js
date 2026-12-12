let currentAdminTab = 'overview';
let currentPaymentFilter = 'pending';
let adminSocket = null;

document.addEventListener('DOMContentLoaded', async () => {
  if (!requireAuth(['admin'])) return;
  switchAdminTab('overview');
  setupAdminSocket();
});

function switchAdminTab(tab) {
  currentAdminTab = tab;
  document.querySelectorAll('.admin-content').forEach(el => el.classList.add('hidden'));
  document.getElementById(`tab-${tab}`)?.classList.remove('hidden');
  document.querySelectorAll('.admin-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });

  if (tab === 'overview') loadOverview();
  else if (tab === 'payments') loadPayments(currentPaymentFilter);
  else if (tab === 'umkm-apps') loadUmkmApps();
  else if (tab === 'stall-apps') loadStallApps();
  else if (tab === 'users') loadUsers();
  else if (tab === 'umkm-mgmt') loadUmkmMgmt();
  else if (tab === 'stall-mgmt') loadStallMgmt();
}

function updatePaymentsBadge(count) {
  const num = Number(count) || 0;
  ['nav-payments-badge', 'mobile-payments-badge'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (num > 0) {
      el.textContent = num;
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  });
}

async function refreshPendingPaymentBadge() {
  try {
    const res = await fetchApi('/admin/payments?status=pending');
    updatePaymentsBadge((res.data || []).length);
  } catch (e) {
    // Silent fail on background badge refresh
  }
}

function setupAdminSocket() {
  try {
    if (typeof io !== 'function') return;
    adminSocket = io(API_BASE_URL.replace('/api', ''), { auth: { token: getToken() } });
    if (typeof registerActiveSocket === 'function') registerActiveSocket(adminSocket);
    adminSocket.on('connect', () => console.log('Admin socket connected'));
    adminSocket.on('admin:payment_proof_uploaded', () => {
      showToast('Bukti pembayaran QRIS baru diunggah pembeli!', 'info');
      refreshPendingPaymentBadge();
      if (currentAdminTab === 'payments') loadPayments(currentPaymentFilter);
      else if (currentAdminTab === 'overview') loadOverview();
    });
  } catch (e) {
    console.error('Admin socket setup failed:', e);
  }
}

// ── Overview (FR-13 Metrics) ───────────────────
async function loadOverview() {
  const container = document.getElementById('overview-content');
  try {
    const [statsRes, metricsRes] = await Promise.all([
      fetchApi('/admin/stats'),
      fetchApi('/admin/metrics')
    ]);
    const stats = statsRes.data || {};
    const metrics = metricsRes.data || {};
    updatePaymentsBadge(metrics.pending_payments || 0);

    container.innerHTML = `
      <h2 class="text-xl font-bold text-on-surface mb-1">Dashboard Admin</h2>
      <p class="text-sm text-on-surface-variant mb-6">Ringkasan operasional platform (transaksi terverifikasi lunas)</p>

      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6">
        <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5">
          <div class="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center mb-2"><span class="material-symbols-outlined text-primary" aria-hidden="true">group</span></div>
          <p class="text-xl sm:text-2xl font-extrabold text-on-surface tabular-nums">${stats.total_users || 0}</p>
          <p class="text-xs text-on-surface-variant">Total Pengguna</p>
        </div>
        <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5">
          <div class="w-10 h-10 rounded-xl bg-secondary/10 flex items-center justify-center mb-2"><span class="material-symbols-outlined text-secondary" aria-hidden="true">location_city</span></div>
          <p class="text-xl sm:text-2xl font-extrabold text-on-surface tabular-nums">${metrics.active_umkm || 0}</p>
          <p class="text-xs text-on-surface-variant">UMKM Aktif</p>
        </div>
        <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5">
          <div class="w-10 h-10 rounded-xl bg-tertiary/10 flex items-center justify-center mb-2"><span class="material-symbols-outlined text-tertiary" aria-hidden="true">receipt_long</span></div>
          <p class="text-xl sm:text-2xl font-extrabold text-on-surface tabular-nums">${metrics.total_orders || 0}</p>
          <p class="text-xs text-on-surface-variant">Total Pesanan Lunas</p>
        </div>
        <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5">
          <div class="w-10 h-10 rounded-xl bg-amber-500/10 flex items-center justify-center mb-2"><span class="material-symbols-outlined text-amber-700" aria-hidden="true">payments</span></div>
          <p class="text-lg sm:text-2xl font-extrabold text-on-surface break-words tabular-nums">${formatRupiah(metrics.total_revenue || 0)}</p>
          <p class="text-xs text-on-surface-variant">Total Pendapatan</p>
        </div>
      </div>

      <!-- Pending Alerts -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
        ${metrics.pending_payments > 0 ? `
        <button type="button" class="w-full text-left bg-primary/5 border border-primary/25 rounded-2xl shadow-sm p-4 sm:p-5 flex items-center gap-4 hover:border-primary hover:shadow-md transition-colors transition-shadow" onclick="switchAdminTab('payments')">
          <div class="w-12 h-12 rounded-xl bg-primary/15 flex items-center justify-center flex-shrink-0"><span class="material-symbols-outlined text-primary" aria-hidden="true">qr_code_scanner</span></div>
          <div><p class="text-lg font-extrabold text-primary tabular-nums">${metrics.pending_payments}</p><p class="text-xs text-on-surface-variant">Pembayaran QRIS menunggu verifikasi</p></div>
        </button>` : ''}
        ${metrics.pending_umkm_applications > 0 ? `
        <button type="button" class="w-full text-left bg-amber-50 border border-amber-200/90 rounded-2xl shadow-sm p-4 sm:p-5 flex items-center gap-4 hover:border-amber-400 hover:shadow-md transition-colors transition-shadow" onclick="switchAdminTab('umkm-apps')">
          <div class="w-12 h-12 rounded-xl bg-amber-100 flex items-center justify-center flex-shrink-0"><span class="material-symbols-outlined text-amber-700" aria-hidden="true">pending_actions</span></div>
          <div><p class="text-lg font-extrabold text-amber-800 tabular-nums">${metrics.pending_umkm_applications}</p><p class="text-xs text-amber-700">Pengajuan UMKM menunggu tinjauan</p></div>
        </button>` : ''}
        ${metrics.pending_stall_applications > 0 ? `
        <button type="button" class="w-full text-left bg-blue-50 border border-blue-200/90 rounded-2xl shadow-sm p-4 sm:p-5 flex items-center gap-4 hover:border-blue-400 hover:shadow-md transition-colors transition-shadow" onclick="switchAdminTab('stall-apps')">
          <div class="w-12 h-12 rounded-xl bg-blue-100 flex items-center justify-center flex-shrink-0"><span class="material-symbols-outlined text-blue-700" aria-hidden="true">pending_actions</span></div>
          <div><p class="text-lg font-extrabold text-blue-800 tabular-nums">${metrics.pending_stall_applications}</p><p class="text-xs text-blue-700">Pengajuan Warung menunggu tinjauan</p></div>
        </button>` : ''}
      </div>

      <!-- Performance -->
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
        <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm p-5">
          <p class="text-xs text-on-surface-variant mb-1">Pesanan Selesai</p>
          <p class="text-2xl font-extrabold text-tertiary tabular-nums">${metrics.completed_orders || 0}</p>
        </div>
        <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm p-5">
          <p class="text-xs text-on-surface-variant mb-1">Pesanan Dibatalkan (Lunas)</p>
          <p class="text-2xl font-extrabold text-error tabular-nums">${metrics.cancelled_orders || 0}</p>
        </div>
        <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm p-5">
          <p class="text-xs text-on-surface-variant mb-1">Error Rate</p>
          <p class="text-2xl font-extrabold text-on-surface tabular-nums">${metrics.error_rate || 0}%</p>
        </div>
      </div>

      <!-- Recent Activity (Responsive Table) -->
      <h3 class="text-sm font-bold text-on-surface mb-3">Aktivitas Terbaru</h3>
      <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead><tr class="border-b border-surface-container bg-surface-container-low">
              <th class="px-4 py-3 text-left font-semibold text-on-surface-variant whitespace-nowrap">Warung</th>
              <th class="px-4 py-3 text-left font-semibold text-on-surface-variant whitespace-nowrap">Antrean</th>
              <th class="px-4 py-3 text-left font-semibold text-on-surface-variant whitespace-nowrap">Status</th>
              <th class="px-4 py-3 text-left font-semibold text-on-surface-variant whitespace-nowrap">Waktu</th>
            </tr></thead>
            <tbody>
              ${(metrics.recent_orders || []).map(o => `
                <tr class="border-b border-surface-container last:border-0">
                  <td class="px-4 py-3 text-on-surface whitespace-nowrap">${o.stall_name}</td>
                  <td class="px-4 py-3 font-mono text-on-surface whitespace-nowrap">${o.queue_number}</td>
                  <td class="px-4 py-3 whitespace-nowrap">${getStatusBadge(o.status)}</td>
                  <td class="px-4 py-3 text-on-surface-variant whitespace-nowrap">${timeAgo(o.created_at)}</td>
                </tr>
              `).join('') || '<tr><td colspan="4" class="px-4 py-8 text-center text-on-surface-variant">Belum ada aktivitas</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (e) {
    container.innerHTML = renderErrorState('Gagal memuat ringkasan admin.', 'loadOverview()');
  }
}

// ── QRIS Payment Verification ──────────────────
async function loadPayments(filter = 'pending') {
  currentPaymentFilter = filter;
  ['pending', 'paid', 'failed', 'all'].forEach(f => {
    const btn = document.getElementById(`pay-filter-${f}`);
    if (btn) {
      btn.className = `min-h-[40px] px-3.5 py-2 rounded-full text-xs font-semibold transition-colors ${f === filter ? 'bg-primary text-on-primary' : 'bg-surface-container text-on-surface-variant'}`;
    }
  });

  const list = document.getElementById('payments-list');
  showLoading(list);

  try {
    const query = filter && filter !== 'all' ? `?status=${filter}` : '';
    const res = await fetchApi(`/admin/payments${query}`);
    const payments = res.data || [];

    if (filter === 'pending') {
      updatePaymentsBadge(payments.length);
    } else {
      refreshPendingPaymentBadge();
    }

    if (payments.length === 0) {
      list.innerHTML = renderEmptyState('qr_code_scanner', 'Tidak ada transaksi pembayaran', 'Belum ada pembayaran QRIS yang sesuai filter status ini.');
      return;
    }

    list.innerHTML = payments.map(p => renderPaymentCard(p)).join('');
  } catch (e) {
    list.innerHTML = renderErrorState('Gagal memuat data pembayaran QRIS.', `loadPayments('${filter}')`);
  }
}

function getPaymentStatusBadge(p) {
  if (p.status === 'paid') {
    return `<span class="kk-pill px-2.5 py-1 text-xs ring-1 ring-inset bg-emerald-50 text-emerald-800 ring-emerald-600/20"><span class="material-symbols-outlined text-[14px]" aria-hidden="true">verified</span>Lunas</span>`;
  }
  if (p.status === 'failed') {
    return `<span class="kk-pill px-2.5 py-1 text-xs ring-1 ring-inset bg-red-50 text-red-800 ring-red-600/20"><span class="material-symbols-outlined text-[14px]" aria-hidden="true">cancel</span>Ditolak / Kedaluwarsa</span>`;
  }
  if (p.proof_url) {
    return `<span class="kk-pill px-2.5 py-1 text-xs ring-1 ring-inset bg-blue-50 text-blue-800 ring-blue-600/20"><span class="material-symbols-outlined text-[14px]" aria-hidden="true">hourglass_top</span>Bukti Terunggah</span>`;
  }
  return `<span class="kk-pill px-2.5 py-1 text-xs ring-1 ring-inset bg-amber-50 text-amber-800 ring-amber-600/20"><span class="material-symbols-outlined text-[14px]" aria-hidden="true">schedule</span>Belum Upload Bukti</span>`;
}

function renderPaymentCard(p) {
  const shortOrder = `#${p.order_id.slice(0, 8).toUpperCase()}`;
  const hasProof = !!p.proof_url;
  const proofFullUrl = hasProof ? `${API_BASE_URL.replace('/api', '')}${p.proof_url}` : '';
  const buyerLabel = p.buyer_name || p.buyer_username || 'Pembeli';
  const splits = p.splits || [];

  return `
    <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-sm space-y-3">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-mono text-sm font-bold text-on-surface">${shortOrder}</span>
            <span class="text-xs text-on-surface-variant">· ${buyerLabel}</span>
          </div>
          <p class="text-xs text-on-surface-variant mt-0.5">Checkout: ${formatDate(p.created_at)}${p.proof_uploaded_at ? ` · Bukti diunggah: ${formatDate(p.proof_uploaded_at)}` : ''}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          ${getPaymentStatusBadge(p)}
          <span class="text-base font-extrabold text-primary tabular-nums">${formatRupiah(p.amount)}</span>
        </div>
      </div>

      <!-- Associated Stalls -->
      <div class="bg-surface-container-low rounded-xl p-3 space-y-1.5">
        <p class="text-[11px] font-semibold text-on-surface-variant uppercase tracking-wide">Rincian Warung (${splits.length})</p>
        ${splits.map(s => `
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span class="text-on-surface font-medium">${s.stall_name} <span class="font-mono text-on-surface-variant">(${s.queue_number})</span></span>
            <span class="font-semibold text-on-surface tabular-nums">${formatRupiah(s.subtotal)}</span>
          </div>
        `).join('') || '<p class="text-xs text-on-surface-variant">-</p>'}
      </div>

      ${p.status === 'paid' && p.paid_at ? `
        <p class="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
          Dikonfirmasi lunas pada ${formatDate(p.paid_at)}${p.verified_by_name ? ` oleh ${p.verified_by_name}` : ''}.
        </p>
      ` : ''}

      ${p.status === 'failed' && p.rejection_reason ? `
        <p class="text-xs text-error bg-error-container/40 rounded-lg px-3 py-2">
          Alasan: ${p.rejection_reason}
        </p>
      ` : ''}

      <!-- Actions -->
      <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-surface-container">
        ${hasProof ? `
          <button type="button" onclick="openPaymentProofModal('${proofFullUrl}', '${shortOrder} (${buyerLabel.replace(/'/g, "\\'")})', '${formatRupiah(p.amount)}')"
            class="flex-1 min-w-[150px] min-h-[44px] px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-secondary/10 text-secondary hover:bg-secondary/20 transition-colors flex items-center justify-center gap-1.5">
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">receipt</span>Lihat Bukti Transfer
          </button>
        ` : `
          <span class="text-xs text-amber-800 bg-amber-50 px-3 py-2 rounded-xl flex items-center gap-1.5">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">info</span>Pembeli belum mengunggah bukti bayar
          </span>
        `}

        ${p.status === 'pending' ? `
          <button type="button" onclick="approvePayment('${p.id}')" ${!hasProof ? 'disabled title="Menunggu pembeli mengunggah bukti bayar"' : ''}
            class="flex-1 min-w-[140px] min-h-[44px] px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-tertiary text-on-tertiary hover:bg-on-tertiary-container transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed">
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">check_circle</span>Konfirmasi Lunas
          </button>
          <button type="button" onclick="openRejectPaymentModal('${p.id}')"
            class="flex-1 min-w-[120px] min-h-[44px] px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-error/10 text-error hover:bg-error/20 transition-colors flex items-center justify-center gap-1.5">
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">cancel</span>Tolak
          </button>
        ` : ''}
      </div>
    </div>
  `;
}

function openPaymentProofModal(imgUrl, title, subtitle) {
  document.getElementById('proof-modal-title').textContent = `Bukti Transfer: ${title}`;
  document.getElementById('proof-modal-subtitle').textContent = subtitle || '';
  document.getElementById('proof-modal-img').src = imgUrl;
  document.getElementById('proof-modal-open-link').href = imgUrl;
  document.getElementById('payment-proof-modal').classList.remove('hidden');
}

function closePaymentProofModal() {
  document.getElementById('payment-proof-modal').classList.add('hidden');
}

async function approvePayment(paymentId) {
  if (!confirm('Konfirmasi pembayaran ini sebagai LUNAS? Pesanan akan langsung diteruskan ke antrean dapur penjual.')) return;
  try {
    await fetchApi(`/admin/payments/${paymentId}/verify`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'paid' })
    });
    showToast('Pembayaran dikonfirmasi lunas & pesanan diteruskan ke penjual!', 'success');
    loadPayments(currentPaymentFilter);
  } catch (e) {
    showToast(e.message || 'Gagal mengonfirmasi pembayaran', 'error');
  }
}

function openRejectPaymentModal(paymentId) {
  document.getElementById('reject-payment-id').value = paymentId;
  document.getElementById('reject-payment-reason').value = '';
  document.getElementById('payment-reject-modal').classList.remove('hidden');
}

function closeRejectPaymentModal() {
  document.getElementById('payment-reject-modal').classList.add('hidden');
}

async function submitRejectPayment(e) {
  e.preventDefault();
  const paymentId = document.getElementById('reject-payment-id').value;
  const reason = document.getElementById('reject-payment-reason').value.trim();
  const btn = document.getElementById('reject-payment-submit-btn');

  btn.disabled = true;
  btn.textContent = 'Memproses...';
  try {
    await fetchApi(`/admin/payments/${paymentId}/verify`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'failed', rejection_reason: reason })
    });
    showToast('Pembayaran ditolak & pesanan dibatalkan', 'info');
    closeRejectPaymentModal();
    loadPayments(currentPaymentFilter);
  } catch (err) {
    showToast(err.message || 'Gagal menolak pembayaran', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Tolak & Batalkan';
  }
}

// ── UMKM Applications ──────────────────────────
async function loadUmkmApps() {
  const list = document.getElementById('umkm-apps-list');
  showLoading(list);
  try {
    const res = await fetchApi('/admin/applications/umkm');
    const apps = res.data || [];
    if (apps.length === 0) { list.innerHTML = renderEmptyState('domain_add', 'Tidak ada pengajuan UMKM', 'Pengajuan lokasi UMKM baru dari pengguna akan tampil di sini.'); return; }
    list.innerHTML = apps.map(app => `
      <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm p-5">
        <div class="flex flex-wrap items-start justify-between gap-2 mb-3">
          <div>
            <h3 class="font-bold text-on-surface">${app.proposed_name}</h3>
            <p class="text-xs text-on-surface-variant">${app.city_region} · ${app.full_address || ''}</p>
            <p class="text-xs text-on-surface-variant mt-1">Oleh: ${app.applicant_name || app.user_id} · ${formatDate(app.created_at)}</p>
          </div>
          ${getStatusBadge(app.status)}
        </div>
        ${app.description ? `<p class="text-sm text-on-surface-variant bg-surface-container-low rounded-lg p-3 mb-3 whitespace-pre-line">${app.description}</p>` : ''}
        ${app.prospective_sellers ? `
          <div class="bg-secondary/5 border border-secondary/20 rounded-lg p-3 mb-3">
            <p class="text-xs font-semibold text-secondary mb-1">Daftar Calon Penjual (Internal Review Admin):</p>
            <p class="text-xs text-on-surface whitespace-pre-line">${app.prospective_sellers}</p>
          </div>
        ` : ''}
        ${app.status === 'pending' ? `
        <div class="flex gap-2">
          <button type="button" onclick="openReviewModal('${app.id}', 'umkm', '${app.proposed_name.replace(/'/g,"\\'")}')" class="flex-1 min-h-[44px] bg-tertiary text-on-tertiary text-sm font-semibold py-2.5 rounded-xl hover:bg-on-tertiary-container transition-colors">Tinjau</button>
        </div>
        ` : app.admin_notes ? `<p class="text-xs text-on-surface-variant italic">Admin: ${app.admin_notes}</p>` : ''}
      </div>
    `).join('');
  } catch (e) {
    list.innerHTML = renderErrorState('Gagal memuat daftar pengajuan UMKM.', 'loadUmkmApps()');
  }
}

// ── Stall Applications ─────────────────────────
async function loadStallApps() {
  const list = document.getElementById('stall-apps-list');
  showLoading(list);
  try {
    const res = await fetchApi('/admin/applications/stall');
    const apps = res.data || [];
    if (apps.length === 0) { list.innerHTML = renderEmptyState('add_business', 'Tidak ada pengajuan warung', 'Pengajuan warung baru dari calon penjual akan tampil di sini.'); return; }
    list.innerHTML = apps.map(app => `
      <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm p-5">
        <div class="flex flex-wrap items-start justify-between gap-2 mb-3">
          <div>
            <h3 class="font-bold text-on-surface">${app.proposed_name}</h3>
            <p class="text-xs text-on-surface-variant">UMKM: ${app.umkm_name || app.umkm_location_id}</p>
            <p class="text-xs text-on-surface-variant">Pemohon: ${app.applicant_name || app.user_id} · WA: ${app.whatsapp_number || '-'} · ${formatDate(app.created_at)}</p>
          </div>
          ${getStatusBadge(app.status)}
        </div>
        ${app.status === 'pending' ? `
        <button type="button" onclick="openReviewModal('${app.id}', 'stall', '${app.proposed_name.replace(/'/g,"\\'")}')" class="w-full min-h-[44px] bg-tertiary text-on-tertiary text-sm font-semibold py-2.5 rounded-xl hover:bg-on-tertiary-container transition-colors">Tinjau</button>
        ` : app.admin_notes ? `<p class="text-xs text-on-surface-variant italic">Admin: ${app.admin_notes}</p>` : ''}
      </div>
    `).join('');
  } catch (e) {
    list.innerHTML = renderErrorState('Gagal memuat daftar pengajuan warung.', 'loadStallApps()');
  }
}

// ── Review Modal ───────────────────────────────
function openReviewModal(id, type, name) {
  document.getElementById('review-id').value = id;
  document.getElementById('review-type').value = type;
  document.getElementById('review-modal-title').textContent = `Tinjau: ${name}`;
  document.getElementById('review-notes').value = '';
  document.getElementById('review-detail').innerHTML = `<p class="font-medium">Nama: ${name}</p>`;
  document.getElementById('review-modal').classList.remove('hidden');
}

function closeReviewModal() {
  document.getElementById('review-modal').classList.add('hidden');
}

async function handleReview(status) {
  const id = document.getElementById('review-id').value;
  const type = document.getElementById('review-type').value;
  const notes = document.getElementById('review-notes').value;

  try {
    const endpoint = type === 'umkm'
      ? `/admin/applications/umkm/${id}/review`
      : `/admin/applications/stall/${id}/review`;

    await fetchApi(endpoint, {
      method: 'PATCH',
      body: JSON.stringify({ status, admin_notes: notes })
    });

    showToast(`Pengajuan ${status === 'approved' ? 'disetujui' : 'ditolak'}!`, status === 'approved' ? 'success' : 'info');
    closeReviewModal();
    if (type === 'umkm') loadUmkmApps(); else loadStallApps();
  } catch (e) {
    showToast(e.message || 'Gagal memproses review', 'error');
  }
}

// ── Users (Responsive Table) ───────────────────
async function loadUsers() {
  const container = document.getElementById('users-list');
  showLoading(container, 'table');
  try {
    const res = await fetchApi('/admin/users');
    const users = res.data || [];
    container.innerHTML = `
      <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead><tr class="border-b border-surface-container bg-surface-container-low">
              <th class="px-4 py-3 text-left font-semibold text-on-surface-variant whitespace-nowrap">Username</th>
              <th class="px-4 py-3 text-left font-semibold text-on-surface-variant whitespace-nowrap">Nama</th>
              <th class="px-4 py-3 text-left font-semibold text-on-surface-variant whitespace-nowrap">Email</th>
              <th class="px-4 py-3 text-left font-semibold text-on-surface-variant whitespace-nowrap">Role</th>
            </tr></thead>
            <tbody>
              ${users.map(u => `
                <tr class="border-b border-slate-100 last:border-0 hover:bg-surface-container-low transition">
                  <td class="px-4 py-3 font-medium text-on-surface whitespace-nowrap">${u.username}</td>
                  <td class="px-4 py-3 text-on-surface whitespace-nowrap">${u.full_name}</td>
                  <td class="px-4 py-3 text-on-surface-variant whitespace-nowrap">${u.email}</td>
                  <td class="px-4 py-3 whitespace-nowrap">
                    <span class="kk-pill px-2.5 py-1 text-[11px] ring-1 ring-inset ${u.role === 'admin' ? 'bg-primary/10 text-primary ring-primary/20' : u.role === 'seller' ? 'bg-emerald-50 text-emerald-800 ring-emerald-600/20' : 'bg-blue-50 text-blue-800 ring-blue-600/20'}">${u.role}</span>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (e) {
    container.innerHTML = renderErrorState('Gagal memuat daftar pengguna.', 'loadUsers()');
  }
}

// ── UMKM Management ────────────────────────────
async function loadUmkmMgmt() {
  const list = document.getElementById('umkm-mgmt-list');
  showLoading(list);
  try {
    const res = await fetchApi('/admin/umkm');
    const umkms = res.data || [];
    if (umkms.length === 0) { list.innerHTML = renderEmptyState('location_city', 'Belum ada UMKM', 'Klik "Tambah UMKM" untuk menambahkan lokasi kantin baru.'); return; }
    list.innerHTML = umkms.map(u => `
      <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm p-4 flex items-center justify-between gap-3">
        <div class="min-w-0">
          <p class="font-bold text-on-surface text-sm truncate">${u.name}</p>
          <p class="text-xs text-on-surface-variant">${u.city_region} · ${u.status}</p>
        </div>
        <div class="flex gap-1 flex-shrink-0">
          <button type="button" aria-label="Edit UMKM ${u.name}" onclick="openEditUmkmModal('${u.id}', '${u.name.replace(/'/g,"\\'")}', '${(u.description || '').replace(/'/g,"\\'")}', '${(u.city_region || '').replace(/'/g,"\\'")}', '${(u.full_address || '').replace(/'/g,"\\'")}')" class="min-w-[44px] min-h-[44px] inline-flex items-center justify-center p-2 text-primary hover:bg-primary/10 rounded-lg transition-colors">
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">edit</span>
          </button>
          <button type="button" aria-label="Hapus UMKM ${u.name}" onclick="if(confirm('Hapus UMKM ${u.name.replace(/'/g,"\\'")}?')){deleteUmkm('${u.id}')}" class="min-w-[44px] min-h-[44px] inline-flex items-center justify-center p-2 text-error hover:bg-error-container/30 rounded-lg transition-colors">
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">delete</span>
          </button>
        </div>
      </div>
    `).join('');
  } catch (e) {
    list.innerHTML = renderErrorState('Gagal memuat daftar UMKM.', 'loadUmkmMgmt()');
  }
}

async function deleteUmkm(id) {
  try { await fetchApi(`/admin/umkm/${id}`, { method: 'DELETE' }); showToast('UMKM dihapus', 'success'); loadUmkmMgmt(); } catch (e) { showToast('Gagal menghapus', 'error'); }
}

function openEditUmkmModal(id, name, desc, city, addr) {
  document.getElementById('edit-umkm-id').value = id;
  document.getElementById('edit-umkm-name').value = name;
  document.getElementById('edit-umkm-desc').value = desc;
  document.getElementById('edit-umkm-city').value = city;
  document.getElementById('edit-umkm-addr').value = addr;
  document.getElementById('edit-umkm-modal').classList.remove('hidden');
}

function closeEditUmkmModal() {
  document.getElementById('edit-umkm-modal').classList.add('hidden');
}

async function submitEditUmkm(e) {
  e.preventDefault();
  const id = document.getElementById('edit-umkm-id').value;
  const formData = new FormData();
  formData.append('name', document.getElementById('edit-umkm-name').value);
  formData.append('description', document.getElementById('edit-umkm-desc').value);
  formData.append('city_region', document.getElementById('edit-umkm-city').value);
  formData.append('full_address', document.getElementById('edit-umkm-addr').value);
  
  const photo = document.getElementById('edit-umkm-photo').files[0];
  if (photo) formData.append('photo', photo);

  const btn = document.getElementById('edit-umkm-save-btn');
  const oldText = btn.innerHTML;
  btn.innerHTML = 'Menyimpan...';
  btn.disabled = true;

  try {
    await fetchApi(`/admin/umkm/${id}`, {
      method: 'PATCH',
      body: formData
    });
    showToast('UMKM berhasil diperbarui', 'success');
    closeEditUmkmModal();
    loadUmkmMgmt();
  } catch (error) {
    showToast(error.message || 'Gagal menyimpan', 'error');
  } finally {
    btn.innerHTML = oldText;
    btn.disabled = false;
  }
}

// ── Stall Management ───────────────────────────
async function loadStallMgmt() {
  const list = document.getElementById('stall-mgmt-list');
  showLoading(list);
  try {
    const res = await fetchApi('/admin/stalls');
    const stalls = res.data || [];
    if (stalls.length === 0) { list.innerHTML = renderEmptyState('storefront', 'Belum ada warung', 'Klik "Tambah Penjual" atau setujui pengajuan warung.'); return; }
    list.innerHTML = stalls.map(s => `
      <div class="bg-surface-container-lowest rounded-2xl border border-slate-200/80 shadow-sm p-4 flex items-center justify-between gap-3">
        <div class="min-w-0">
          <p class="font-bold text-on-surface text-sm truncate">${s.name}</p>
          <p class="text-xs text-on-surface-variant">Pemilik: ${s.owner_name || s.owner_id || '-'}</p>
        </div>
        <button type="button" aria-label="Hapus warung ${s.name}" onclick="if(confirm('Hapus warung ${s.name.replace(/'/g,"\\'")}?')){deleteStall('${s.id}')}" class="min-w-[44px] min-h-[44px] inline-flex items-center justify-center p-2 text-error hover:bg-error-container/30 rounded-lg transition-colors flex-shrink-0">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">delete</span>
        </button>
      </div>
    `).join('');
  } catch (e) {
    list.innerHTML = renderErrorState('Gagal memuat daftar warung.', 'loadStallMgmt()');
  }
}

async function deleteStall(id) {
  try { await fetchApi(`/admin/stalls/${id}`, { method: 'DELETE' }); showToast('Warung dihapus', 'success'); loadStallMgmt(); } catch (e) { showToast('Gagal menghapus', 'error'); }
}

// ── Create UMKM ────────────────────────────────
function openCreateUmkmModal() {
  document.getElementById('create-umkm-form').reset();
  document.getElementById('create-umkm-modal').classList.remove('hidden');
}

function closeCreateUmkmModal() {
  document.getElementById('create-umkm-modal').classList.add('hidden');
}

async function submitCreateUmkm(e) {
  e.preventDefault();
  const btn = document.getElementById('create-umkm-save-btn');
  btn.disabled = true; btn.textContent = 'Menyimpan...';

  try {
    const formData = new FormData();
    formData.append('name', document.getElementById('create-umkm-name').value);
    formData.append('description', document.getElementById('create-umkm-desc').value);
    formData.append('city_region', document.getElementById('create-umkm-city').value);
    formData.append('full_address', document.getElementById('create-umkm-addr').value);
    const photo = document.getElementById('create-umkm-photo').files[0];
    if (photo) formData.append('photo', photo);

    await fetchApi('/admin/umkm', { method: 'POST', body: formData });
    showToast('UMKM berhasil dibuat', 'success');
    closeCreateUmkmModal();
    loadUmkmMgmt();
  } catch (error) {
    showToast(error.message || 'Gagal membuat UMKM', 'error');
  } finally {
    btn.disabled = false; btn.textContent = 'Simpan UMKM';
  }
}

// ── Create Seller ──────────────────────────────
async function openCreateSellerModal() {
  document.getElementById('create-seller-form').reset();
  const select = document.getElementById('cs-umkm-id');
  select.innerHTML = '<option value="">-- Buat UMKM baru --</option>';

  try {
    const res = await fetchApi('/admin/umkm');
    (res.data || []).forEach(u => {
      const opt = document.createElement('option');
      opt.value = u.id;
      opt.textContent = `${u.name} · ${u.city_region}`;
      select.appendChild(opt);
    });
  } catch (e) {
    // Keep the "new UMKM" option if the list fails.
  }

  toggleNewUmkmFields();
  document.getElementById('create-seller-modal').classList.remove('hidden');
}

function closeCreateSellerModal() {
  document.getElementById('create-seller-modal').classList.add('hidden');
}

function toggleNewUmkmFields() {
  const useExisting = !!document.getElementById('cs-umkm-id').value;
  const fields = document.getElementById('cs-new-umkm-fields');
  fields.classList.toggle('hidden', useExisting);
  ['cs-umkm-name', 'cs-umkm-city', 'cs-umkm-addr'].forEach(id => {
    document.getElementById(id).required = !useExisting;
  });
}

async function submitCreateSeller(e) {
  e.preventDefault();
  const btn = document.getElementById('create-seller-save-btn');
  btn.disabled = true; btn.textContent = 'Membuat...';

  try {
    const payload = {
      username: document.getElementById('cs-username').value,
      full_name: document.getElementById('cs-fullname').value,
      email: document.getElementById('cs-email').value,
      password: document.getElementById('cs-password').value,
      phone_number: document.getElementById('cs-phone').value || null,
      stall_name: document.getElementById('cs-stall-name').value,
      whatsapp_number: document.getElementById('cs-wa').value,
      description: document.getElementById('cs-desc').value || null,
      umkm_location_id: document.getElementById('cs-umkm-id').value || null
    };

    if (!payload.umkm_location_id) {
      payload.umkm_name = document.getElementById('cs-umkm-name').value;
      payload.umkm_city_region = document.getElementById('cs-umkm-city').value;
      payload.umkm_full_address = document.getElementById('cs-umkm-addr').value;
    }

    const res = await fetchApi('/admin/sellers', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    showToast('Penjual & warung berhasil dibuat', 'success');
    closeCreateSellerModal();
    loadStallMgmt();
    if (payload.umkm_location_id === null) loadUmkmMgmt();
    console.log('Created seller:', res.data);
  } catch (error) {
    showToast(error.message || 'Gagal membuat penjual', 'error');
  } finally {
    btn.disabled = false; btn.textContent = 'Buat Penjual';
  }
}
