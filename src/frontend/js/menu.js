document.addEventListener('DOMContentLoaded', async () => {
  let umkmId = null;
  const search = window.location.search;
  if (search) {
    const params = new URLSearchParams(search);
    umkmId = params.get('umkmId');
  }
  
  if (!umkmId) {
    const match = window.location.href.match(/[?&]umkmId=([^&#]+)/);
    if (match) umkmId = match[1];
  }

  if (!umkmId) {
    umkmId = localStorage.getItem('selectedUmkmId');
  }

  if (!umkmId) {
    console.error('UMKM ID is missing from URL:', window.location.href);
    showToast('Kantin tidak ditemukan di URL', 'error');
    setTimeout(() => { window.location.href = 'index.html'; }, 2000);
    return;
  }

  updateCartUI();
  await loadUmkmDetail(umkmId);

  const stallSearch = document.getElementById('stall-search');
  if (stallSearch) {
    stallSearch.addEventListener('input', (e) => {
      const query = e.target.value.toLowerCase();
      const cards = document.querySelectorAll('.stall-card');
      cards.forEach(card => {
        const name = card.getAttribute('data-stall-name');
        if (name && name.includes(query)) {
          card.style.display = '';
        } else {
          card.style.display = 'none';
        }
      });
    });
  }
});

// ── Load UMKM Detail & Stalls ──────────────────
async function loadUmkmDetail(umkmId) {
  const headerEl = document.getElementById('umkm-header');
  const stallsEl = document.getElementById('stalls-container');

  try {
    showLoading(stallsEl);
    const res = await fetchApi(`/umkm/${umkmId}`);
    const umkm = res.data;

    document.getElementById('page-title').textContent = umkm.name;

    // Render UMKM header
    headerEl.innerHTML = `
      <div class="relative rounded-2xl overflow-hidden bg-surface shadow-sm border border-surface-container-high">
        <div class="h-56 sm:h-72 bg-surface-container overflow-hidden">
          <img src="${umkm.photo_url ? (umkm.photo_url.startsWith('http') ? umkm.photo_url : API_BASE_URL.replace('/api','') + umkm.photo_url) : 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=800'}"
               alt="${umkm.name}" width="800" height="288" class="w-full h-full object-cover"
               onerror="this.src='https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=800'"/>
          <div class="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent"></div>
        </div>
        <div class="absolute bottom-0 left-0 right-0 p-4 text-white">
          <h2 class="text-xl font-bold mb-0.5">${umkm.name}</h2>
          <p class="text-xs opacity-95 flex items-center gap-1">
            <span class="material-symbols-outlined text-[14px]" aria-hidden="true">location_on</span>
            ${umkm.city_region || ''} · ${umkm.full_address || ''}
          </p>
        </div>
      </div>
    `;

    // Load stalls
    if (umkm.stalls && umkm.stalls.length > 0) {
      await loadStallMenus(umkm.stalls);
    } else {
      // Fetch stalls from dedicated endpoint
      const stallRes = await fetchApi(`/stalls/umkm/${umkmId}`);
      if (stallRes.data && stallRes.data.length > 0) {
        await loadStallMenus(stallRes.data);
      } else {
        stallsEl.innerHTML = renderEmptyState('storefront', 'Belum ada warung di lokasi ini', 'Warung yang disetujui di kantin ini akan tampil di sini.');
      }
    }
  } catch (error) {
    console.error('Failed to load UMKM:', error);
    headerEl.innerHTML = '';
    stallsEl.innerHTML = renderErrorState('Gagal memuat data kantin.', 'location.reload()');
  }
}

async function loadStallMenus(stalls) {
  const stallsEl = document.getElementById('stalls-container');
  stallsEl.innerHTML = '';

  for (const stall of stalls) {
    try {
      const res = await fetchApi(`/stalls/${stall.id}`);
      const stallData = res.data;
      let menus = stallData.menu || [];
      const isOpen = stallData.is_open === 1 || stallData.is_open === true || stallData.is_open === 'true';
      
      const totalMenus = menus.length;
      if (menus.length > 6) {
        // Sort by rating_count descending to simulate best sellers
        menus.sort((a, b) => (b.rating_count || 0) - (a.rating_count || 0));
        menus = menus.slice(0, 6);
      }

      const section = document.createElement('div');
      section.className = 'bg-surface-container-lowest rounded-2xl border border-slate-200/80 overflow-hidden shadow-sm stall-card';
      section.setAttribute('data-stall-name', stallData.name.toLowerCase());
      section.innerHTML = `
        <!-- Stall Header -->
        <div class="px-5 py-4 border-b border-surface-container flex items-center gap-3">
          <a href="stall.html?id=${stall.id}" onclick="localStorage.setItem('selectedStallId', '${stall.id}')" class="flex-1 min-w-0 flex items-center gap-3 group">
            <div class="w-10 h-10 rounded-xl bg-primary-container/20 flex items-center justify-center overflow-hidden flex-shrink-0 group-hover:opacity-80 transition-opacity">
              ${stallData.photo_url
                ? `<img src="${API_BASE_URL.replace('/api','')}${stallData.photo_url}" alt="Foto ${stallData.name}" width="40" height="40" loading="lazy" class="w-full h-full object-cover" onerror="this.parentElement.innerHTML='<span class=\\'material-symbols-outlined text-primary\\' aria-hidden=\\'true\\'>storefront</span>'" />`
                : '<span class="material-symbols-outlined text-primary" aria-hidden="true">storefront</span>'}
            </div>
            <div class="flex-1 min-w-0 flex items-center justify-between">
              <div>
                <h3 class="font-bold text-on-surface text-sm truncate group-hover:text-primary transition-colors">${stallData.name} ${!isOpen ? '<span class="text-[11px] bg-error text-on-error px-1.5 py-0.5 rounded ml-1">TUTUP</span>' : ''}</h3>
                <div class="flex items-center gap-1.5 mt-0.5 mb-0.5" onclick="event.preventDefault(); event.stopPropagation();">
                  ${stall.average_rating ? `
                    <button type="button" onclick="openReviewsModal('${stall.id}')" class="flex items-center gap-1 min-h-[36px] hover:bg-surface-container px-1.5 py-1 rounded transition-colors -ml-1.5">
                      <span class="material-symbols-outlined text-[14px] text-amber-700" aria-hidden="true" style="font-variation-settings: 'FILL' 1">star</span>
                      <span class="text-xs font-bold text-on-surface">${Number(stall.average_rating).toFixed(1)}</span>
                      <span class="text-[11px] text-on-surface-variant">(${stall.rating_count} ulasan)</span>
                      <span class="material-symbols-outlined text-[14px] text-on-surface-variant" aria-hidden="true">chevron_right</span>
                    </button>
                  ` : '<span class="text-[11px] text-on-surface-variant bg-surface-container-high px-1.5 py-0.5 rounded">Belum ada ulasan</span>'}
                </div>
                <p class="text-xs text-on-surface-variant truncate mt-0.5">${stallData.description || 'Warung makanan'}</p>
              </div>
            </div>
          </a>
          ${stallData.whatsapp_number ? `
            <a href="https://wa.me/${stallData.whatsapp_number.replace(/^0/,'62')}?text=${encodeURIComponent(`Halo ${stallData.name}, saya ingin bertanya...`)}"
               target="_blank" rel="noopener noreferrer" aria-label="Hubungi ${stallData.name} via WhatsApp" class="min-w-[44px] min-h-[44px] inline-flex items-center justify-center p-2 hover:bg-tertiary/10 rounded-full transition-colors ml-1 flex-shrink-0" title="Hubungi via WhatsApp">
              <span class="material-symbols-outlined text-tertiary text-[20px]" aria-hidden="true">chat</span>
            </a>
          ` : ''}
        </div>
        <!-- Menu Grid -->
        <div class="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          ${menus.length === 0
            ? '<p class="col-span-full text-center text-sm text-on-surface-variant py-6">Belum ada menu tersedia</p>'
            : menus.map(menu => renderMenuCard(menu, stallData)).join('')}
        </div>
      `;
      stallsEl.appendChild(section);
    } catch (err) {
      console.error(`Failed to load stall ${stall.id}:`, err);
    }
  }
}

// ── Render Menu Card ───────────────────────────
function renderMenuCard(menu, stall) {
  const cart = getCart();
  const inCart = cart.find(c => c.menuItemId === menu.id);
  const isAvailable = menu.availability === 'available';
  const isOpen = String(stall.is_open) === '1' || String(stall.is_open) === 'true';
  const canBuy = isAvailable && isOpen;
  
  const imgUrl = menu.photo_url
    ? (menu.photo_url.startsWith('http') ? menu.photo_url : `${API_BASE_URL.replace('/api','')}${menu.photo_url}`)
    : 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&q=80&w=300';

  return `
    <div class="menu-card bg-surface-container-lowest rounded-2xl border border-slate-200/80 overflow-hidden shadow-sm transition-shadow duration-200 ${!canBuy ? 'opacity-60' : ''}" data-menu-id="${menu.id}">
      <div class="relative h-48 bg-surface-container overflow-hidden">
        <img src="${imgUrl}" alt="${menu.name}" width="300" height="192" loading="lazy" class="w-full h-full object-cover"
             onerror="this.src='https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&q=80&w=300'"/>
        ${!canBuy ? `<div class="absolute inset-0 bg-surface/60 flex items-center justify-center"><span class="bg-error text-on-error text-[11px] font-bold px-2.5 py-1 rounded-full">${!isOpen ? 'TOKO TUTUP' : 'HABIS'}</span></div>` : ''}
      </div>
      <div class="p-3.5">
        <h4 class="font-semibold text-on-surface text-sm mb-0.5 line-clamp-1">${menu.name}</h4>
        <div class="flex items-center justify-between mb-2.5">
          <p class="text-primary font-bold text-sm tabular-nums">${formatRupiah(menu.price)}</p>
          ${menu.average_rating ? `
            <div class="flex items-center gap-0.5 bg-amber-50 px-1.5 py-0.5 rounded text-amber-700">
              <span class="material-symbols-outlined text-[12px]" aria-hidden="true" style="font-variation-settings: 'FILL' 1">star</span>
              <span class="text-[11px] font-bold">${Number(menu.average_rating).toFixed(1)}</span>
            </div>
          ` : ''}
        </div>
        <!-- Add / Qty Controls -->
          <div class="cart-controls-container" 
               data-menu-id="${menu.id}" 
               data-stall-id="${stall.id}" 
               data-stall-name="${stall.name.replace(/'/g,"\\'").replace(/"/g,"&quot;")}" 
               data-menu-name="${menu.name.replace(/'/g,"\\'").replace(/"/g,"&quot;")}" 
               data-price="${menu.price}" 
               data-img-url="${imgUrl.replace(/'/g,"\\'").replace(/"/g,"&quot;")}" 
               data-can-buy="${canBuy}"
               data-is-open="${isOpen}">
          ${canBuy ? (inCart ? `
            <button type="button" onclick="openCheckoutModal()" class="w-full min-h-[44px] bg-tertiary hover:bg-on-tertiary-container text-on-tertiary text-xs font-semibold py-2.5 rounded-lg transition-colors flex items-center justify-center gap-1">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">check_circle</span> Di Keranjang (${inCart.quantity})
            </button>
          ` : `
            <button type="button" onclick="handleAddToCart('${menu.id}', '${stall.id}', '${stall.name.replace(/'/g,"\\'")}', '${menu.name.replace(/'/g,"\\'")}', ${menu.price}, '${imgUrl.replace(/'/g,"\\'")}')"
              class="w-full min-h-[44px] bg-primary hover:bg-on-primary-container text-on-primary text-xs font-semibold py-2.5 rounded-lg transition-colors flex items-center justify-center gap-1">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">add_shopping_cart</span> Tambah
            </button>
          `) : `<button type="button" disabled class="w-full min-h-[44px] bg-surface-container text-on-surface-variant text-xs font-medium py-2.5 rounded-lg cursor-not-allowed">${!isOpen ? 'Toko Tutup' : 'Tidak Tersedia'}</button>`}
          </div>
      </div>
    </div>
  `;
}

// ── Cart Handlers ──────────────────────────────
function ensureLoggedInForCart() {
  if (!isLoggedIn()) {
    showToast('Silakan login terlebih dahulu untuk memesan makanan.', 'info');
    setTimeout(() => { window.location.href = 'login.html'; }, 800);
    return false;
  }
  return true;
}

function handleAddToCart(menuItemId, stallId, stallName, name, price, photoUrl) {
  if (!ensureLoggedInForCart()) return;
  addToCart({
    menuItemId, stallId, stallName, name, price: parseFloat(price), quantity: 1, notes: '', photoUrl
  });

  showToast(`${name} ditambahkan ke keranjang`, 'success');
  refreshMenuCards();
  updateCartUI();
}

function handleUpdateQty(menuItemId, delta, stallId, stallName, name, price, photoUrl) {
  const cart = getCart();
  const item = cart.find(c => c.menuItemId === menuItemId);
  if (!item) {
    if (delta > 0) handleAddToCart(menuItemId, stallId, stallName, name, price, photoUrl);
    return;
  }

  const newQty = item.quantity + delta;
  if (newQty <= 0) {
    removeFromCart(menuItemId);
    showToast(`${name} dihapus dari keranjang`, 'info');
  } else {
    updateCartQuantity(menuItemId, newQty);
  }
  refreshMenuCards();
  updateCartUI();
  const modal = document.getElementById('checkout-modal');
  if (modal && !modal.classList.contains('hidden')) openCheckoutModal();
}

function handleUpdateNotes(menuItemId, notes) {
  updateCartNotes(menuItemId, notes);
}

function refreshMenuCards() {
  const cart = getCart();
  document.querySelectorAll('.cart-controls-container').forEach(container => {
    const menuId = container.getAttribute('data-menu-id');
    const stallId = container.getAttribute('data-stall-id');
    const stallName = container.getAttribute('data-stall-name');
    const menuName = container.getAttribute('data-menu-name');
    const price = container.getAttribute('data-price');
    const imgUrl = container.getAttribute('data-img-url');
    const canBuy = container.getAttribute('data-can-buy') === 'true';
    const isOpen = container.getAttribute('data-is-open') === 'true';
    
    const inCart = cart.find(c => c.menuItemId === menuId);
    
    if (canBuy) {
      if (inCart) {
        container.innerHTML = `<button type="button" onclick="openCheckoutModal()" class="w-full min-h-[44px] bg-tertiary hover:bg-on-tertiary-container text-on-tertiary text-xs font-semibold py-2.5 rounded-lg transition-colors flex items-center justify-center gap-1"><span class="material-symbols-outlined text-[16px]" aria-hidden="true">check_circle</span> Di Keranjang (${inCart.quantity})</button>`;
      } else {
        container.innerHTML = `<button type="button" onclick="handleAddToCart('${menuId}', '${stallId}', '${stallName}', '${menuName}', ${price}, '${imgUrl}')" class="w-full min-h-[44px] bg-primary hover:bg-on-primary-container text-on-primary text-xs font-semibold py-2.5 rounded-lg transition-colors flex items-center justify-center gap-1"><span class="material-symbols-outlined text-[16px]" aria-hidden="true">add_shopping_cart</span> Tambah</button>`;
      }
    }
  });
}

// ── Cart UI ────────────────────────────────────
function updateCartUI() {
  const count = getCartCount();
  const total = getCartTotal();
  const badge = document.getElementById('cart-badge');
  const bar = document.getElementById('cart-bar');
  const barCount = document.getElementById('cart-bar-count');
  const barTotal = document.getElementById('cart-bar-total');

  if (badge) {
    if (count > 0) { badge.textContent = count; badge.classList.remove('hidden'); badge.classList.add('flex'); }
    else { badge.classList.add('hidden'); }
  }

  if (bar) {
    if (count > 0) {
      bar.classList.remove('hidden');
      barCount.textContent = `${count} item`;
      barTotal.textContent = formatRupiah(total);
    } else {
      bar.classList.add('hidden');
    }
  }
}

// ── Checkout Modal ─────────────────────────────
function openCheckoutModal() {
  if (!ensureLoggedInForCart()) return;
  const cart = getCart();
  if (cart.length === 0) {
    showToast('Keranjang masih kosong', 'info');
    return;
  }

  const modal = document.getElementById('checkout-modal');
  const body = document.getElementById('checkout-body');
  const totalEl = document.getElementById('checkout-total');

  const grouped = getCartByStall();
  let total = 0;

  body.innerHTML = Object.entries(grouped).map(([stallId, group]) => {
    const subtotal = group.items.reduce((s, i) => s + i.price * i.quantity, 0);
    total += subtotal;
    return `
      <div class="space-y-3">
        <h3 class="font-bold text-on-surface text-sm flex items-center gap-2">
          <span class="material-symbols-outlined text-primary text-[18px]" aria-hidden="true">storefront</span>
          ${group.stallName}
        </h3>
        ${group.items.map(item => `
          <div class="bg-surface-container-low rounded-xl p-3 space-y-2.5">
            <div class="flex gap-3 items-start">
              <img src="${item.photoUrl || ''}" alt="${item.name}" width="56" height="56" class="w-14 h-14 rounded-lg object-cover flex-shrink-0"
                   onerror="this.src='https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&q=80&w=100'"/>
              <div class="flex-1 min-w-0">
                <p class="text-sm font-medium text-on-surface line-clamp-1">${item.name}</p>
                <p class="text-xs text-primary font-semibold tabular-nums">${formatRupiah(item.price)}</p>
              </div>
              <p class="text-sm font-bold text-on-surface whitespace-nowrap tabular-nums">${formatRupiah(item.price * item.quantity)}</p>
            </div>
            <div class="flex items-center justify-between gap-2">
              <div class="inline-flex items-center gap-1 bg-surface rounded-xl p-0.5 border border-surface-container-high">
                <button type="button" aria-label="Kurangi jumlah ${item.name}" onclick="handleUpdateQty('${item.menuItemId}', -1, '${item.stallId}', '${item.stallName.replace(/'/g,"\\'")}', '${item.name.replace(/'/g,"\\'")}', ${item.price}, '${item.photoUrl}')" class="min-w-[44px] min-h-[44px] rounded-lg bg-surface-container flex items-center justify-center hover:bg-error-container transition-colors"><span class="material-symbols-outlined text-[18px]" aria-hidden="true">remove</span></button>
                <span class="text-sm font-bold min-w-[28px] text-center tabular-nums">${item.quantity}</span>
                <button type="button" aria-label="Tambah jumlah ${item.name}" onclick="handleUpdateQty('${item.menuItemId}', 1, '${item.stallId}', '${item.stallName.replace(/'/g,"\\'")}', '${item.name.replace(/'/g,"\\'")}', ${item.price}, '${item.photoUrl}')" class="min-w-[44px] min-h-[44px] rounded-lg bg-surface-container flex items-center justify-center hover:bg-tertiary-container transition-colors"><span class="material-symbols-outlined text-[18px]" aria-hidden="true">add</span></button>
              </div>
              <button type="button" aria-label="Hapus ${item.name} dari keranjang" onclick="removeFromCart('${item.menuItemId}');openCheckoutModal();updateCartUI();"
                class="min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-error hover:bg-error-container/30 rounded-lg transition-colors">
                <span class="material-symbols-outlined text-[20px]" aria-hidden="true">delete</span>
              </button>
            </div>
            <input type="text" placeholder="Catatan (opsional)..." aria-label="Catatan untuk ${item.name}" maxlength="100"
              class="w-full px-3 py-2 text-xs border border-surface-container-highest rounded-lg bg-surface focus:ring-1 focus:ring-primary"
              value="${item.notes || ''}"
              onchange="handleUpdateNotes('${item.menuItemId}', this.value)"/>
          </div>
        `).join('')}
        <div class="flex justify-between text-sm px-1">
          <span class="text-on-surface-variant">Subtotal</span>
          <span class="font-semibold text-on-surface tabular-nums">${formatRupiah(subtotal)}</span>
        </div>
      </div>
    `;
  }).join('<hr class="border-surface-container-high"/>');

  totalEl.textContent = formatRupiah(total);
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeCheckoutModal() {
  document.getElementById('checkout-modal').classList.add('hidden');
  document.body.style.overflow = '';
}

// ── Checkout ───────────────────────────────────
async function handleCheckout() {
  if (!ensureLoggedInForCart()) return;
  const cart = getCart();
  if (cart.length === 0) return;

  const diningOption = document.querySelector('input[name="dining_option"]:checked')?.value || 'dine_in';
  const btn = document.getElementById('checkout-btn');
  const originalHtml = btn.innerHTML;

  btn.disabled = true;
  btn.innerHTML = '<div class="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div> Memproses...';

  try {
    const items = cart.map(c => ({
      stall_id: c.stallId,
      menu_item_id: c.menuItemId,
      quantity: c.quantity,
      notes: c.notes || ''
    }));

    const res = await fetchApi('/orders', {
      method: 'POST',
      body: JSON.stringify({ items, dining_option: diningOption })
    });

    clearCart();
    showToast('Pesanan dibuat! Lanjutkan pembayaran QRIS.', 'success');
    closeCheckoutModal();

    setTimeout(() => {
      window.location.href = `orders.html?orderId=${res.data.orderId}&pay=1`;
    }, 800);
  } catch (error) {
    showToast('Checkout gagal: ' + error.message, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalHtml;
  }
}

// ── Reviews Modal ──────────────────────────────
async function openReviewsModal(stallId) {
  const modal = document.getElementById('reviews-modal');
  const content = document.getElementById('reviews-modal-content');
  const list = document.getElementById('reviews-list');
  
  modal.classList.remove('hidden');
  setTimeout(() => {
    content.classList.remove('translate-y-full');
  }, 10);
  
  list.innerHTML = `
    <div class="flex justify-center py-8">
      <div class="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin"></div>
    </div>
  `;
  
  try {
    const res = await fetchApi(`/stalls/${stallId}/ratings`);
    const ratings = res.data.ratings || [];
    
    if (ratings.length === 0) {
      list.innerHTML = renderEmptyState('rate_review', 'Belum ada ulasan', 'Jadilah yang pertama memberikan ulasan untuk warung ini.');
      return;
    }
    
    list.innerHTML = ratings.map(r => `
      <div class="bg-surface-container-lowest border border-surface-container-highest rounded-xl p-4">
        <div class="flex items-center justify-between mb-2">
          <div class="flex items-center gap-2">
            <div class="w-8 h-8 rounded-full bg-primary-container/20 flex items-center justify-center overflow-hidden">
              ${r.user_avatar ? `<img src="${API_BASE_URL.replace('/api','')}${r.user_avatar}" alt="Avatar ${r.user_name || 'Pembeli'}" width="32" height="32" loading="lazy" class="w-full h-full object-cover"/>` : '<span class="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">person</span>'}
            </div>
            <div>
              <p class="text-sm font-semibold text-on-surface">${r.user_name}</p>
              <p class="text-[11px] text-on-surface-variant">${timeAgo(r.created_at)}</p>
            </div>
          </div>
          <div class="flex items-center gap-0.5 text-amber-700">
            <span class="material-symbols-outlined text-[14px]" aria-hidden="true" style="font-variation-settings: 'FILL' 1">star</span>
            <span class="text-xs font-bold text-on-surface">${r.stars}</span>
          </div>
        </div>
        <p class="text-[11px] font-medium text-primary mb-1">Memesan: ${r.menu_name}</p>
        ${r.comment ? `<p class="text-xs text-on-surface mt-1 whitespace-pre-wrap">${r.comment}</p>` : ''}
      </div>
    `).join('');
  } catch (e) {
    list.innerHTML = renderErrorState('Gagal memuat ulasan warung.', `openReviewsModal('${stallId}')`);
  }
}

function closeReviewsModal() {
  const modal = document.getElementById('reviews-modal');
  const content = document.getElementById('reviews-modal-content');
  content.classList.add('translate-y-full');
  setTimeout(() => {
    modal.classList.add('hidden');
  }, 300);
}
