const state = {
  user: null,
  items: [],
  activeType: 'all',
  searchQuery: '',
  authMode: 'login',
  currentDetailItem: null,
  currentTrackId: null,
};

const el = (id) => document.getElementById(id);

function showToast(msg) {
  const toast = el('toast');
  toast.textContent = msg;
  toast.hidden = false;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toast.hidden = true;
  }, 3200);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'include',
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Ralat (${res.status})`);
  }
  return data;
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderAuthUI() {
  const authActions = el('authActions');
  const adminBar = el('superadminBar');

  if (state.user) {
    const isSuper = state.user.role === 'superadmin';
    adminBar.hidden = !isSuper;
    authActions.innerHTML = `
      <div class="user-pill">
        <span>${escapeHtml(state.user.username)}</span>
        ${isSuper ? '<span class="role-badge">Superadmin</span>' : ''}
      </div>
      <button class="btn btn-ghost btn-sm" id="logoutBtn">Log Keluar</button>
    `;
    el('logoutBtn').addEventListener('click', handleLogout);
  } else {
    adminBar.hidden = true;
    authActions.innerHTML = `
      <button class="btn btn-ghost" id="openLoginBtn">Log Masuk</button>
      <button class="btn btn-primary" id="openRegisterBtn">Daftar</button>
    `;
    el('openLoginBtn').addEventListener('click', () => openAuthModal('login'));
    el('openRegisterBtn').addEventListener('click', () => openAuthModal('register'));
  }
}

async function loadCurrentUser() {
  try {
    const data = await api('/api/auth/me');
    state.user = data.user;
  } catch {
    state.user = null;
  }
  renderAuthUI();
}

async function loadMedia() {
  const params = new URLSearchParams();
  if (state.activeType !== 'all') params.set('type', state.activeType);
  if (state.searchQuery) params.set('q', state.searchQuery);

  const grid = el('mediaGrid');
  try {
    const data = await api(`/api/media?${params.toString()}`);
    state.items = data.items || [];
    renderMediaGrid();
    updateStats();
  } catch (err) {
    grid.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

function updateStats() {
  if (state.activeType !== 'all' || state.searchQuery) return;
  el('statImages').textContent = state.items.filter((i) => i.type === 'image').length;
  el('statAudio').textContent = state.items.filter((i) => i.type === 'audio').length;
  el('statPdf').textContent = state.items.filter((i) => i.type === 'pdf').length;
}

function renderMediaGrid() {
  const grid = el('mediaGrid');
  if (state.items.length === 0) {
    grid.innerHTML = `<div class="empty-state">Tiada kandungan dijumpai buat masa ini.</div>`;
    return;
  }

  const isSuper = state.user?.role === 'superadmin';
  const typeLabel = { image: 'Galeri', audio: 'Soundtrack', pdf: 'Buku PDF' };

  grid.innerHTML = state.items
    .map((item) => {
      let thumbHtml = '';
      if (item.type === 'image') {
        thumbHtml = `<img src="/api/media/${item.id}/file" alt="${escapeHtml(item.title)}" loading="lazy" />`;
      } else if (item.has_cover) {
        thumbHtml = `<img src="/api/media/${item.id}/cover" alt="${escapeHtml(item.title)}" loading="lazy" />`;
      } else {
        const icon = item.type === 'audio' ? '♪' : '📖';
        const hint = item.type === 'audio' ? 'Klik untuk main' : 'Klik untuk baca PDF';
        thumbHtml = `<div class="card-placeholder"><div class="big-icon">${icon}</div><span>${hint}</span></div>`;
      }

      const actionBtn =
        item.type === 'audio'
          ? `<button class="btn btn-primary btn-sm play-track-btn" data-id="${item.id}">▶ Main</button>`
          : `<button class="btn btn-ghost btn-sm open-detail-btn" data-id="${item.id}">${item.type === 'pdf' ? 'Baca PDF' : 'Lihat'}</button>`;

      return `
        <article class="media-card">
          <div class="card-thumb open-detail-btn" data-id="${item.id}">
            ${thumbHtml}
            <span class="card-type-pill">${typeLabel[item.type] || item.type}</span>
          </div>
          <div class="card-body">
            <h3 class="card-title open-detail-btn" data-id="${item.id}">${escapeHtml(item.title)}</h3>
            <div class="card-meta">${escapeHtml(item.author_artist || item.uploader_name)}</div>
            <div class="card-footer">
              <div class="card-reactions">
                <button class="react-btn like-toggle-btn ${item.liked_by_me ? 'liked' : ''}" data-id="${item.id}">
                  ♥ <span>${item.like_count}</span>
                </button>
                <button class="react-btn open-detail-btn" data-id="${item.id}">
                  💬 <span>${item.comment_count}</span>
                </button>
              </div>
              <div style="display:flex;gap:6px;">
                ${actionBtn}
                ${isSuper ? `<button class="btn btn-danger btn-sm delete-media-btn" data-id="${item.id}" title="Padam">🗑</button>` : ''}
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('.open-detail-btn').forEach((btn) => {
    btn.addEventListener('click', () => openDetailModal(Number(btn.dataset.id)));
  });

  grid.querySelectorAll('.play-track-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      playTrackById(Number(btn.dataset.id));
    });
  });

  grid.querySelectorAll('.like-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleLike(Number(btn.dataset.id));
    });
  });

  grid.querySelectorAll('.delete-media-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteMedia(Number(btn.dataset.id));
    });
  });
}

async function toggleLike(mediaId) {
  if (!state.user) {
    openAuthModal('login');
    showToast('Sila log masuk untuk menyukai kandungan.');
    return;
  }
  try {
    const res = await api(`/api/media/${mediaId}/like`, { method: 'POST' });
    const item = state.items.find((i) => i.id === mediaId);
    if (item) {
      item.liked_by_me = res.liked;
      item.like_count = res.like_count;
    }
    renderMediaGrid();
    if (state.currentDetailItem?.id === mediaId) {
      el('detailLikeCount').textContent = res.like_count;
      el('detailLikeBtn').classList.toggle('liked', res.liked);
    }
  } catch (err) {
    showToast(err.message);
  }
}

async function deleteMedia(mediaId) {
  if (!confirm('Adakah anda pasti mahu memadam kandungan ini? Fail dalam R2 juga akan dipadam.')) return;
  try {
    await api(`/api/media/${mediaId}`, { method: 'DELETE' });
    showToast('Kandungan berjaya dipadam.');
    await loadMedia();
  } catch (err) {
    showToast(err.message);
  }
}

// --- Detail Modal & Comments ---
async function openDetailModal(mediaId) {
  const item = state.items.find((i) => i.id === mediaId);
  if (!item) return;
  state.currentDetailItem = item;

  const typeLabel = { image: 'Galeri Gambar', audio: 'Soundtrack Lagu', pdf: 'Buku Dokumen PDF' };
  el('detailTypeBadge').textContent = typeLabel[item.type] || item.type;
  el('detailTitle').textContent = item.title;
  el('detailArtist').textContent = item.author_artist ? `Karya: ${item.author_artist}` : `Dimuat naik oleh ${item.uploader_name}`;
  el('detailDesc').textContent = item.description || 'Tiada penerangan.';
  el('detailLikeCount').textContent = item.like_count;
  el('detailLikeBtn').classList.toggle('liked', Boolean(item.liked_by_me));
  el('detailDownloadBtn').href = `/api/media/${item.id}/file?download=1`;

  const viewer = el('detailViewer');
  if (item.type === 'image') {
    viewer.innerHTML = `<img src="/api/media/${item.id}/file" alt="${escapeHtml(item.title)}" />`;
  } else if (item.type === 'pdf') {
    viewer.innerHTML = `<iframe src="/api/media/${item.id}/file" title="${escapeHtml(item.title)}"></iframe>`;
  } else {
    viewer.innerHTML = `
      <div style="text-align:center;padding:30px;">
        ${item.has_cover ? `<img src="/api/media/${item.id}/cover" style="max-height:240px;border-radius:12px;margin-bottom:16px;" />` : '<div style="font-size:64px;color:var(--accent);">♪</div>'}
        <div><button class="btn btn-primary" id="detailPlayAudioBtn">▶ Mainkan di Pemain Audio</button></div>
      </div>
    `;
    el('detailPlayAudioBtn').addEventListener('click', () => playTrackById(item.id));
  }

  el('commentForm').hidden = !state.user;
  el('commentLoginHint').hidden = Boolean(state.user);
  el('detailModal').hidden = false;

  await loadComments(item.id);
}

async function loadComments(mediaId) {
  const listEl = el('commentsList');
  listEl.innerHTML = '<div class="form-hint">Memuatkan komen...</div>';
  try {
    const data = await api(`/api/media/${mediaId}/comments`);
    const comments = data.comments || [];
    el('detailCommentCount').textContent = comments.length;

    if (comments.length === 0) {
      listEl.innerHTML = '<div class="form-hint">Belum ada komen. Jadilah yang pertama!</div>';
      return;
    }

    const isSuper = state.user?.role === 'superadmin';
    listEl.innerHTML = comments
      .map((c) => {
        const canDelete = isSuper || state.user?.id === c.user_id;
        return `
          <div class="comment-item">
            <div class="comment-head">
              <strong>${escapeHtml(c.username)} ${c.role === 'superadmin' ? '<span class="role-badge">Admin</span>' : ''}</strong>
              ${canDelete ? `<button class="link-btn delete-comment-btn" data-id="${c.id}">Padam</button>` : ''}
            </div>
            <p class="comment-text">${escapeHtml(c.content)}</p>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('.delete-comment-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/comments/${btn.dataset.id}`, { method: 'DELETE' });
          await loadComments(mediaId);
          await loadMedia();
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  } catch (err) {
    listEl.innerHTML = `<div class="form-error">${escapeHtml(err.message)}</div>`;
  }
}

// --- Sticky Audio Player ---
function playTrackById(mediaId) {
  const track = state.items.find((i) => i.id === mediaId && i.type === 'audio');
  if (!track) return;

  state.currentTrackId = track.id;
  const audio = el('audioElement');
  audio.src = `/api/media/${track.id}/file`;
  audio.play().catch(() => {});

  el('playerTitle').textContent = track.title;
  el('playerArtist').textContent = track.author_artist || track.uploader_name;
  if (track.has_cover) {
    el('playerCover').src = `/api/media/${track.id}/cover`;
    el('playerCover').hidden = false;
    el('playerCoverFallback').hidden = true;
  } else {
    el('playerCover').hidden = true;
    el('playerCoverFallback').hidden = false;
  }
  el('audioBar').hidden = false;
}

function stepTrack(delta) {
  const audioTracks = state.items.filter((i) => i.type === 'audio');
  if (audioTracks.length === 0) return;
  const idx = audioTracks.findIndex((i) => i.id === state.currentTrackId);
  const nextIdx = idx === -1 ? 0 : (idx + delta + audioTracks.length) % audioTracks.length;
  playTrackById(audioTracks[nextIdx].id);
}

// --- Auth Modal ---
function openAuthModal(mode) {
  state.authMode = mode;
  const isReg = mode === 'register';
  el('authModalTitle').textContent = isReg ? 'Daftar Akaun Baru' : 'Log Masuk';
  el('authSubmitBtn').textContent = isReg ? 'Daftar Sekarang' : 'Log Masuk';
  el('usernameField').hidden = !isReg;
  el('authUsername').required = isReg;
  el('authEmailLabel').textContent = isReg ? 'Emel' : 'Emel atau Nama Pengguna';
  el('authEmail').type = isReg ? 'email' : 'text';
  el('registerHint').hidden = !isReg;
  el('authSwitchText').textContent = isReg ? 'Sudah ada akaun?' : 'Belum ada akaun?';
  el('authSwitchBtn').textContent = isReg ? 'Log masuk' : 'Daftar sekarang';
  el('authError').hidden = true;
  el('authModal').hidden = false;
}

async function handleLogout() {
  await api('/api/auth/logout', { method: 'POST' });
  state.user = null;
  renderAuthUI();
  await loadMedia();
  showToast('Anda telah log keluar.');
}

// --- Superadmin Panel ---
async function loadAdminUsers() {
  const listEl = el('usersList');
  listEl.innerHTML = '<div class="form-hint">Memuatkan pengguna...</div>';
  try {
    const data = await api('/api/admin/users');
    listEl.innerHTML = data.users
      .map((u) => {
        const isSelf = u.id === state.user?.id;
        const nextRole = u.role === 'superadmin' ? 'user' : 'superadmin';
        return `
          <div class="user-row">
            <div>
              <strong>${escapeHtml(u.username)}</strong>
              <div class="card-meta">${escapeHtml(u.email)}</div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="role-badge">${u.role}</span>
              ${
                !isSelf
                  ? `<button class="btn btn-ghost btn-sm toggle-role-btn" data-id="${u.id}" data-role="${nextRole}">
                      Tukar ke ${nextRole}
                    </button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('.toggle-role-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/admin/users/${btn.dataset.id}/role`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ role: btn.dataset.role }),
          });
          await loadAdminUsers();
          showToast('Peranan pengguna dikemas kini.');
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  } catch (err) {
    listEl.innerHTML = `<div class="form-error">${escapeHtml(err.message)}</div>`;
  }
}

// --- Event Wiring ---
function initEvents() {
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      el(btn.dataset.closeModal).hidden = true;
    });
  });

  el('categoryTabs').querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      el('categoryTabs').querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      state.activeType = tab.dataset.type;
      loadMedia();
    });
  });

  let searchTimer;
  el('searchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.searchQuery = e.target.value.trim();
      loadMedia();
    }, 250);
  });

  el('authSwitchBtn').addEventListener('click', () => {
    openAuthModal(state.authMode === 'login' ? 'register' : 'login');
  });

  el('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = el('authError');
    errEl.hidden = true;
    try {
      if (state.authMode === 'register') {
        const data = await api('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: el('authUsername').value.trim(),
            email: el('authEmail').value.trim(),
            password: el('authPassword').value,
          }),
        });
        state.user = data.user;
        showToast(`Selamat datang, ${data.user.username}!`);
      } else {
        const data = await api('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identifier: el('authEmail').value.trim(),
            password: el('authPassword').value,
          }),
        });
        state.user = data.user;
        showToast(`Log masuk berjaya (${data.user.username}).`);
      }
      el('authModal').hidden = true;
      el('authForm').reset();
      renderAuthUI();
      await loadMedia();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  el('detailLikeBtn').addEventListener('click', () => {
    if (state.currentDetailItem) toggleLike(state.currentDetailItem.id);
  });

  el('commentForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.currentDetailItem) return;
    const content = el('commentInput').value.trim();
    if (!content) return;
    try {
      await api(`/api/media/${state.currentDetailItem.id}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });
      el('commentInput').value = '';
      await loadComments(state.currentDetailItem.id);
      await loadMedia();
    } catch (err) {
      showToast(err.message);
    }
  });

  // Superadmin Modal
  el('openAdminModalBtn').addEventListener('click', () => {
    el('adminModal').hidden = false;
  });

  document.querySelectorAll('[data-admin-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('[data-admin-tab]').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      const isUpload = tab.dataset.adminTab === 'upload';
      el('adminUploadPane').hidden = !isUpload;
      el('adminUsersPane').hidden = isUpload;
      if (!isUpload) loadAdminUsers();
    });
  });

  el('uploadType').addEventListener('change', (e) => {
    el('coverField').hidden = e.target.value === 'image';
  });

  el('uploadForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = el('uploadError');
    const btn = el('uploadSubmitBtn');
    errEl.hidden = true;
    btn.disabled = true;
    btn.textContent = 'Sedang memuat naik...';

    try {
      const fd = new FormData();
      fd.append('type', el('uploadType').value);
      fd.append('title', el('uploadTitle').value.trim());
      fd.append('author_artist', el('uploadAuthor').value.trim());
      fd.append('description', el('uploadDesc').value.trim());
      fd.append('file', el('uploadFile').files[0]);
      if (el('uploadCover').files[0]) {
        fd.append('cover', el('uploadCover').files[0]);
      }

      await api('/api/media', { method: 'POST', body: fd });
      el('uploadForm').reset();
      el('coverField').hidden = true;
      el('adminModal').hidden = true;
      showToast('Kandungan berjaya dimuat naik ke Cloudflare R2!');
      await loadMedia();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Muat Naik ke R2 & Simpan';
    }
  });

  // Audio Element Controls
  const audio = el('audioElement');
  el('playPauseBtn').addEventListener('click', () => {
    if (audio.paused) audio.play();
    else audio.pause();
  });
  audio.addEventListener('play', () => { el('playPauseBtn').textContent = '⏸'; });
  audio.addEventListener('pause', () => { el('playPauseBtn').textContent = '▶'; });
  audio.addEventListener('ended', () => stepTrack(1));
  audio.addEventListener('timeupdate', () => {
    el('currentTimeLabel').textContent = formatTime(audio.currentTime);
    el('durationLabel').textContent = formatTime(audio.duration);
    if (audio.duration) {
      el('seekBar').value = String((audio.currentTime / audio.duration) * 100);
    }
  });
  el('seekBar').addEventListener('input', (e) => {
    if (audio.duration) {
      audio.currentTime = (Number(e.target.value) / 100) * audio.duration;
    }
  });
  el('prevTrackBtn').addEventListener('click', () => stepTrack(-1));
  el('nextTrackBtn').addEventListener('click', () => stepTrack(1));
  el('closeAudioBarBtn').addEventListener('click', () => {
    audio.pause();
    el('audioBar').hidden = true;
  });
}

(async function bootstrap() {
  initEvents();
  await loadCurrentUser();
  await loadMedia();
})();
