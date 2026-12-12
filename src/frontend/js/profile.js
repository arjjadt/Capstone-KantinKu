document.addEventListener('DOMContentLoaded', async () => {
  if (!requireAuth()) return;
  await loadProfile();
  await loadMyApplications();

  // Hide "Daftar Warung" for sellers (already have a stall)
  const user = getUser();
  if (user && user.role === 'seller') {
    const link = document.getElementById('apply-stall-link');
    if (link) link.style.display = 'none';
  }
});

async function loadProfile() {
  try {
    const res = await fetchApi('/auth/me');
    const user = res.data;
    const cachedUser = getUser();

    document.getElementById('p-username').value = user.username || '';
    document.getElementById('p-email').value = user.email || '';
    document.getElementById('p-fullname').value = user.full_name || '';
    document.getElementById('p-phone').value = user.phone_number || '';

    const nameDisplay = document.getElementById('profile-name-display');
    const roleDisplay = document.getElementById('profile-role-display');
    const avatar = document.getElementById('profile-avatar');
    const initial = document.getElementById('profile-initial');

    nameDisplay.textContent = user.full_name || user.username;
    roleDisplay.textContent = user.role === 'seller' ? 'Penjual' : user.role === 'admin' ? 'Admin' : 'Pembeli';

    // Hide "Daftar Warung" when live DB role is already seller
    if (user.role === 'seller') {
      const link = document.getElementById('apply-stall-link');
      if (link) link.style.display = 'none';
    }

    // Detect stale buyer session after Admin upgraded account to seller
    if (user.role === 'seller' && cachedUser && cachedUser.role !== 'seller') {
      const banner = document.getElementById('role-upgrade-banner');
      if (banner) banner.classList.remove('hidden');
    }

    if (user.avatar_url) {
      avatar.src = user.avatar_url.startsWith('http') ? user.avatar_url : `${API_BASE_URL.replace('/api','')}${user.avatar_url}`;
      avatar.classList.remove('hidden');
      initial.classList.add('hidden');
    } else {
      initial.textContent = (user.full_name || user.username || '?')[0].toUpperCase();
    }
  } catch (error) {
    showToast('Gagal memuat profil', 'error');
  }
}

async function handleUpdateProfile() {
  const btn = document.getElementById('save-profile-btn');
  const origHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<div class="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div> Menyimpan...';

  try {
    const formData = new FormData();
    formData.append('full_name', document.getElementById('p-fullname').value);
    formData.append('phone_number', document.getElementById('p-phone').value);

    const avatarInput = document.getElementById('avatar-input');
    if (avatarInput.files[0]) {
      formData.append('avatar', avatarInput.files[0]);
    }

    await fetchApi('/auth/me', { method: 'PATCH', body: formData });

    // Update localStorage user
    const user = getUser();
    user.full_name = document.getElementById('p-fullname').value;
    user.phone_number = document.getElementById('p-phone').value;
    localStorage.setItem('kantinku_user', JSON.stringify(user));

    showToast('Profil berhasil diperbarui!', 'success');
    loadProfile();
  } catch (error) {
    showToast(error.message || 'Gagal memperbarui profil', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = origHtml;
  }
}

function previewAvatar(input) {
  if (input.files && input.files[0]) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const avatar = document.getElementById('profile-avatar');
      const initial = document.getElementById('profile-initial');
      avatar.src = e.target.result;
      avatar.classList.remove('hidden');
      initial.classList.add('hidden');
    };
    reader.readAsDataURL(input.files[0]);
  }
}

function togglePasswordSection() {
  const section = document.getElementById('password-section');
  const icon = document.getElementById('pw-toggle-icon');
  const btn = document.getElementById('pw-toggle-btn');
  section.classList.toggle('hidden');
  const isOpen = !section.classList.contains('hidden');
  icon.textContent = isOpen ? 'expand_less' : 'expand_more';
  if (btn) btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
}

async function handleChangePassword() {
  const current = document.getElementById('pw-current').value;
  const newPw = document.getElementById('pw-new').value;
  const confirm = document.getElementById('pw-confirm').value;

  if (!current || !newPw || !confirm) {
    showToast('Semua field password harus diisi', 'error');
    return;
  }
  if (newPw.length < 6) {
    showToast('Password baru minimal 6 karakter', 'error');
    return;
  }
  if (newPw !== confirm) {
    showToast('Konfirmasi password tidak cocok', 'error');
    return;
  }

  const btn = document.getElementById('change-pw-btn');
  btn.disabled = true;
  btn.textContent = 'Mengubah...';

  try {
    await fetchApi('/auth/me/password', {
      method: 'PATCH',
      body: JSON.stringify({ old_password: current, new_password: newPw })
    });
    document.getElementById('pw-current').value = '';
    document.getElementById('pw-new').value = '';
    document.getElementById('pw-confirm').value = '';
    logout('Password berhasil diubah. Silakan login kembali dengan password baru.', { skipServerCall: true });
  } catch (error) {
    showToast(error.message || 'Gagal mengubah password', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Ubah Password';
  }
}

async function loadMyApplications() {
  const container = document.getElementById('my-applications');
  try {
    const [umkmRes, stallRes] = await Promise.all([
      fetchApi('/applications/umkm/my'),
      fetchApi('/applications/stall/my')
    ]);

    const umkmApps = umkmRes.data || [];
    const stallApps = stallRes.data || [];

    if (umkmApps.length === 0 && stallApps.length === 0) {
      container.innerHTML = `
        <div class="text-center py-6 px-4 rounded-xl bg-surface-container-low border border-dashed border-slate-200">
          <span class="material-symbols-outlined text-2xl text-on-surface-variant mb-1" aria-hidden="true">inbox</span>
          <p class="text-xs font-medium text-on-surface-variant">Belum ada pengajuan UMKM atau Warung</p>
        </div>
      `;
      return;
    }

    container.innerHTML = [
      ...umkmApps.map(app => `
        <div class="flex items-center justify-between p-3 bg-surface-container-low rounded-xl">
          <div>
            <p class="text-sm font-medium text-on-surface">${app.proposed_name}</p>
            <p class="text-[11px] text-on-surface-variant">UMKM · ${formatDate(app.created_at)}</p>
          </div>
          ${getStatusBadge(app.status)}
        </div>
      `),
      ...stallApps.map(app => {
        const cachedUser = getUser();
        const needsRelogin = app.status === 'approved' && cachedUser && cachedUser.role !== 'seller';
        if (needsRelogin) {
          const banner = document.getElementById('role-upgrade-banner');
          if (banner) banner.classList.remove('hidden');
        }
        return `
        <div class="p-3 bg-surface-container-low rounded-xl space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p class="text-sm font-medium text-on-surface">${app.proposed_name}</p>
              <p class="text-[11px] text-on-surface-variant">Warung · ${formatDate(app.created_at)}</p>
            </div>
            ${getStatusBadge(app.status)}
          </div>
          ${needsRelogin ? `
          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-surface-container text-xs text-tertiary">
            <span>Warung disetujui! Login ulang untuk membuka Dashboard Penjual.</span>
            <button type="button" onclick="logout()" class="min-h-[40px] px-3.5 py-2 rounded-lg bg-tertiary text-on-tertiary font-semibold hover:bg-on-tertiary-container transition-colors">Login Ulang</button>
          </div>
          ` : ''}
        </div>
      `;
      })
    ].join('');
  } catch (error) {
    container.innerHTML = renderErrorState('Gagal memuat data pengajuan.', 'loadMyApplications()');
  }
}
