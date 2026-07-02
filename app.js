/* ============================================================
   Ship It — 애플리케이션 로직
   ------------------------------------------------------------
   기능1 프로젝트/카드 보드 + "다음 한 수"
   기능2 진척 대시보드(스트릭·누적 완료·출시 수)
   기능3 마감 체크리스트 → 공개 관문
   기능4 출시함 아카이브
   저장  localStorage 자동저장 (새로고침해도 유지)
   ============================================================ */
'use strict';

const STORAGE_KEY = 'shipit.state.v1';

/* ------------------------------------------------------------
   상태 (엑셀 시트 구조와 매핑 — PRD 5.3)
   ------------------------------------------------------------ */
let state = {
  projects: [], // { id, name, dod:[{id,text,checked}], status:'active'|'shipped', created_at, shipped_at }
  tasks: [],    // { id, projectId, title, status:'todo'|'doing'|'done', order, updated_at }
  progress: [], // { date, projectId, count }
  currentProjectId: null,
};

/* ------------------------------------------------------------
   유틸
   ------------------------------------------------------------ */
const $ = (sel) => document.querySelector(sel);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const todayStr = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ------------------------------------------------------------
   저장 / 로드
   ------------------------------------------------------------ */
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (e) {
    console.error('[Ship It] 저장 실패:', e);
    toast('저장 공간이 부족합니다. 이미지 수를 줄이거나 엑셀로 백업 후 정리하세요.');
    return false;
  }
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.projects) && Array.isArray(parsed.tasks)) {
      state = {
        projects: parsed.projects,
        tasks: parsed.tasks,
        progress: Array.isArray(parsed.progress) ? parsed.progress : [],
        currentProjectId: parsed.currentProjectId ?? null,
      };
      // 이전 버전 데이터 마이그레이션 — 누락 배열 보강
      state.projects.forEach((p) => {
        if (!Array.isArray(p.dod)) p.dod = [];
        if (!Array.isArray(p.images)) p.images = [];
      });
    }
  } catch (e) {
    console.warn('[Ship It] 저장된 데이터를 읽지 못했습니다. 새로 시작합니다.', e);
  }
}

/* ------------------------------------------------------------
   파생 헬퍼
   ------------------------------------------------------------ */
const activeProjects = () => state.projects.filter((p) => p.status === 'active');
const shippedProjects = () => state.projects.filter((p) => p.status === 'shipped');
const currentProject = () => state.projects.find((p) => p.id === state.currentProjectId) || null;
const projectTasks = (pid) =>
  state.tasks.filter((t) => t.projectId === pid).sort((a, b) => a.order - b.order);

function recordActivity(pid) {
  const date = todayStr();
  const row = state.progress.find((r) => r.date === date && r.projectId === pid);
  if (row) row.count += 1;
  else state.progress.push({ date, projectId: pid, count: 1 });
}

/** 오늘(또는 어제)부터 거꾸로 연속으로 활동이 있는 날 수 */
function computeStreak() {
  const days = new Set(state.progress.filter((r) => r.count > 0).map((r) => r.date));
  if (days.size === 0) return 0;
  const d = new Date();
  const key = (dt) => {
    const p = (n) => String(n).padStart(2, '0');
    return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
  };
  // 오늘 활동이 없으면 어제부터 이어지는 스트릭을 인정
  if (!days.has(key(d))) d.setDate(d.getDate() - 1);
  let streak = 0;
  while (days.has(key(d))) {
    streak += 1;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

/* ------------------------------------------------------------
   모달
   ------------------------------------------------------------ */
const overlay = () => $('#modal-overlay');
let onConfirm = null;
let lastFocused = null;

function openModal({ title, bodyHTML, confirmText = '확인', showConfirm = true, onOk = null }) {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = bodyHTML;
  $('#modal-confirm').textContent = confirmText;
  $('#modal-confirm').hidden = !showConfirm;
  $('#modal-cancel').textContent = showConfirm ? '취소' : '닫기';
  onConfirm = onOk;
  lastFocused = document.activeElement;
  overlay().hidden = false;
  const first = $('#modal-body').querySelector('input, textarea, select, button');
  if (first) first.focus();
}

function closeModal() {
  overlay().hidden = true;
  $('#modal-body').innerHTML = '';
  onConfirm = null;
  if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (el.hidden = true), 2600);
}

/* ------------------------------------------------------------
   액션 — 프로젝트
   ------------------------------------------------------------ */
function openNewProjectModal() {
  openModal({
    title: '새 프로젝트',
    confirmText: '만들기',
    bodyHTML: `
      <label class="field">
        <span class="field__label">프로젝트 이름</span>
        <input id="np-name" class="input" type="text" placeholder="예: 게임 앱 출시" />
      </label>
      <label class="field">
        <span class="field__label">“충분히 좋다” 최소 기준 (한 줄에 하나)</span>
        <textarea id="np-dod" class="input" rows="4" placeholder="선 작업 완료&#10;채색 완료&#10;서명 추가"></textarea>
        <span class="field__hint">완벽 대신 “이 정도면 낸다” 기준을 3개 안팎으로 적어보세요. 나중에 수정할 수 있습니다.</span>
      </label>
      <label class="field">
        <span class="field__label">첫 작업물 이미지 (선택)</span>
        <input id="np-image" class="input" type="file" accept="image/*" multiple />
        <span class="field__hint">지금 올리지 않아도, 만든 뒤 작업실에서 언제든 추가할 수 있어요.</span>
      </label>`,
    onOk: async () => {
      const name = $('#np-name').value.trim();
      if (!name) {
        $('#np-name').focus();
        return false; // 모달 유지
      }
      const dod = $('#np-dod').value
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((text) => ({ id: uid(), text, checked: false }));
      const project = {
        id: uid(),
        name,
        dod,
        images: [],
        status: 'active',
        created_at: todayStr(),
        shipped_at: '',
      };
      // 모달에서 고른 첫 이미지들 처리(선택)
      const files = Array.from($('#np-image').files || []);
      for (const file of files) {
        if (!file.type.startsWith('image/')) continue;
        try {
          project.images.push({ id: uid(), dataUrl: await processImage(file), caption: '', added_at: todayStr() });
        } catch (e) {
          console.error('[Ship It] 이미지 처리 실패:', e);
        }
      }
      state.projects.push(project);
      state.currentProjectId = project.id;
      save();
      renderAll();
      focusWorkspace();
      toast(`프로젝트 “${name}”을(를) 만들었습니다. 작업물을 올려 빌드업을 시작하세요.`);
      return true;
    },
  });
}

function openNewCardModal() {
  const proj = currentProject();
  if (!proj) {
    openNewProjectModal();
    return;
  }
  openModal({
    title: '새 카드',
    confirmText: '추가',
    bodyHTML: `
      <label class="field">
        <span class="field__label">할 일 제목</span>
        <input id="nc-title" class="input" type="text" placeholder="예: 메인 화면 UI 그리기" />
      </label>`,
    onOk: () => {
      const title = $('#nc-title').value.trim();
      if (!title) {
        $('#nc-title').focus();
        return false;
      }
      const order = state.tasks.filter((t) => t.projectId === proj.id).length;
      state.tasks.push({
        id: uid(),
        projectId: proj.id,
        title,
        status: 'todo',
        order,
        updated_at: todayStr(),
      });
      save();
      renderAll();
      return true;
    },
  });
}

/* ------------------------------------------------------------
   액션 — 태스크
   ------------------------------------------------------------ */
const FORWARD = { todo: 'doing', doing: 'done' };
const BACKWARD = { done: 'doing', doing: 'todo' };

function moveTask(id, dir) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return;
  const next = dir === 'forward' ? FORWARD[t.status] : BACKWARD[t.status];
  if (!next) return;
  const becameDone = next === 'done' && t.status !== 'done';
  t.status = next;
  t.updated_at = todayStr();
  if (becameDone) recordActivity(t.projectId);
  save();
  renderAll();
}

function completeTask(id) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t || t.status === 'done') return;
  t.status = 'done';
  t.updated_at = todayStr();
  recordActivity(t.projectId);
  save();
  renderAll();
}

function deleteTask(id) {
  state.tasks = state.tasks.filter((x) => x.id !== id);
  save();
  renderAll();
}

/* ------------------------------------------------------------
   액션 — 체크리스트 / 공개(출시)
   ------------------------------------------------------------ */
function toggleDod(itemId, checked) {
  const proj = currentProject();
  if (!proj) return;
  const item = proj.dod.find((d) => d.id === itemId);
  if (!item) return;
  item.checked = checked;
  save();
  renderChecklist();
}

function shipProject() {
  const proj = currentProject();
  if (!proj) return;
  const allChecked = proj.dod.length > 0 && proj.dod.every((d) => d.checked);
  if (!allChecked) return;
  proj.status = 'shipped';
  proj.shipped_at = todayStr();
  recordActivity(proj.id);
  // 다음 활성 프로젝트로 이동
  const remaining = activeProjects();
  state.currentProjectId = remaining.length ? remaining[0].id : null;
  save();
  renderAll();
  toast(`축하합니다 — “${proj.name}”을(를) 세상에 내보냈습니다.`);
}

/* ------------------------------------------------------------
   액션 — 작업물 이미지 (브라우저 내 처리, 리사이즈·압축)
   ------------------------------------------------------------ */
const IMG_MAX = 1280; // 긴 변 최대 픽셀

function processImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > IMG_MAX || height > IMG_MAX) {
          const r = Math.min(IMG_MAX / width, IMG_MAX / height);
          width = Math.round(width * r);
          height = Math.round(height * r);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        // PNG는 투명도 보존, 그 외는 JPEG로 압축
        const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        resolve(canvas.toDataURL(type, 0.85));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function addImages(files) {
  const proj = currentProject();
  if (!proj) {
    toast('먼저 프로젝트를 선택하거나 만들어 주세요.');
    return;
  }
  let added = 0;
  for (const file of files) {
    if (!file.type.startsWith('image/')) continue;
    try {
      const dataUrl = await processImage(file);
      proj.images.push({ id: uid(), dataUrl, caption: '', added_at: todayStr() });
      added += 1;
    } catch (e) {
      console.error('[Ship It] 이미지 처리 실패:', e);
    }
  }
  if (added === 0) {
    toast('추가할 이미지가 없습니다.');
    return;
  }
  if (save()) {
    renderArtwork();
    renderShipped();
    toast(`작업물 ${added}장을 추가했습니다.`);
  } else {
    // 저장 실패(용량 초과) 시 방금 추가분 롤백
    proj.images.splice(proj.images.length - added, added);
    renderArtwork();
  }
}

function deleteImage(imageId) {
  const proj = currentProject();
  if (!proj) return;
  proj.images = proj.images.filter((im) => im.id !== imageId);
  save();
  renderArtwork();
  renderShipped();
}

/* ------------------------------------------------------------
   라이트박스
   ------------------------------------------------------------ */
function openLightbox(src) {
  $('#lightbox-img').src = src;
  $('#lightbox').hidden = false;
}
function closeLightbox() {
  $('#lightbox').hidden = true;
  $('#lightbox-img').src = '';
}

/* ------------------------------------------------------------
   렌더
   ------------------------------------------------------------ */
function renderArtwork() {
  const proj = currentProject();
  const gallery = $('#artwork-gallery');
  const addBtn = $('#btn-add-image');
  if (!proj) {
    addBtn.disabled = true;
    gallery.innerHTML = '<div class="col-empty">프로젝트를 만들면 작업물을 올릴 수 있습니다.</div>';
    return;
  }
  addBtn.disabled = false;
  if (proj.images.length === 0) {
    gallery.innerHTML = '<div class="col-empty">아직 올린 작업물이 없습니다. “이미지 추가”로 진행 이미지를 올려보세요.</div>';
    return;
  }
  gallery.innerHTML = proj.images
    .map(
      (im) => `
      <figure class="thumb">
        <img src="${im.dataUrl}" alt="작업물" loading="lazy" />
        <button class="thumb__del" type="button" data-del-img="${im.id}" aria-label="이미지 삭제">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
        </button>
      </figure>`
    )
    .join('');
}

function renderProjectSelect() {
  const sel = $('#project-select');
  const list = activeProjects();
  if (list.length === 0) {
    sel.innerHTML = '<option value="">진행 중 프로젝트 없음</option>';
    sel.disabled = true;
    return;
  }
  sel.disabled = false;
  sel.innerHTML = list
    .map(
      (p) =>
        `<option value="${p.id}" ${p.id === state.currentProjectId ? 'selected' : ''}>${escapeHtml(p.name)}</option>`
    )
    .join('');
}

function taskCardHTML(t) {
  const canBack = !!BACKWARD[t.status];
  const canFwd = !!FORWARD[t.status];
  return `
    <div class="task-card ${t.status === 'done' ? 'task-card--done' : ''}">
      <div class="task-card__title">${escapeHtml(t.title)}</div>
      <div class="task-card__actions">
        <button class="icon-btn" type="button" data-move="back" data-id="${t.id}" ${canBack ? '' : 'disabled'} aria-label="이전 단계로">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
        </button>
        <button class="icon-btn" type="button" data-move="forward" data-id="${t.id}" ${canFwd ? '' : 'disabled'} aria-label="다음 단계로">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
        </button>
        <button class="icon-btn icon-btn--danger" type="button" data-del="${t.id}" aria-label="카드 삭제">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
        </button>
      </div>
    </div>`;
}

function renderBoard() {
  const proj = currentProject();
  const cols = { todo: $('#col-todo'), doing: $('#col-doing'), done: $('#col-done') };
  const counts = { todo: 0, doing: 0, done: 0 };
  Object.values(cols).forEach((c) => (c.innerHTML = ''));

  if (!proj) {
    cols.todo.innerHTML = '<div class="col-empty">프로젝트를 만들면 카드를 추가할 수 있습니다.</div>';
    $('#count-todo').textContent = '0';
    $('#count-doing').textContent = '0';
    $('#count-done').textContent = '0';
    return;
  }

  const tasks = projectTasks(proj.id);
  tasks.forEach((t) => {
    cols[t.status].insertAdjacentHTML('beforeend', taskCardHTML(t));
    counts[t.status] += 1;
  });
  Object.entries(cols).forEach(([k, c]) => {
    if (counts[k] === 0) c.innerHTML = '<div class="col-empty">비어 있음</div>';
  });
  $('#count-todo').textContent = counts.todo;
  $('#count-doing').textContent = counts.doing;
  $('#count-done').textContent = counts.done;
}

function renderNextMove() {
  const proj = currentProject();
  const taskEl = $('#next-move-task');
  const btn = $('#btn-complete-next');
  if (!proj) {
    taskEl.textContent = '프로젝트를 만들어 시작하세요';
    btn.hidden = true;
    btn.dataset.id = '';
    return;
  }
  // 미완료(todo/doing) 중 order가 가장 앞선 하나
  const next = projectTasks(proj.id).find((t) => t.status !== 'done');
  if (!next) {
    taskEl.textContent = '모든 카드를 완료했습니다 — 이제 공개할 차례!';
    btn.hidden = true;
    btn.dataset.id = '';
    return;
  }
  taskEl.textContent = next.title;
  btn.hidden = false;
  btn.dataset.id = next.id;
}

function renderChecklist() {
  const proj = currentProject();
  const listEl = $('#dod-list');
  const legend = $('#dod-legend');
  const note = $('#gate-note');
  const shipBtn = $('#btn-ship');

  if (!proj) {
    listEl.innerHTML = '<p class="dod-empty">진행 중인 프로젝트가 없습니다.</p>';
    legend.textContent = '최소 기준 항목';
    note.textContent = '프로젝트를 선택하면 최소 기준이 표시됩니다.';
    shipBtn.disabled = true;
    return;
  }

  legend.textContent = `최소 기준 항목 — ${escapeHtml(proj.name)}`;

  if (proj.dod.length === 0) {
    listEl.innerHTML = '<p class="dod-empty">설정된 최소 기준이 없습니다. 이 프로젝트는 언제든 공개할 수 있습니다.</p>';
  } else {
    listEl.innerHTML = proj.dod
      .map(
        (d) => `
        <div class="dod-item">
          <input type="checkbox" id="dod-${d.id}" data-dod="${d.id}" ${d.checked ? 'checked' : ''} />
          <label for="dod-${d.id}">${escapeHtml(d.text)}</label>
        </div>`
      )
      .join('');
  }

  const allChecked = proj.dod.length === 0 || proj.dod.every((d) => d.checked);
  shipBtn.disabled = !allChecked;
  note.textContent = allChecked
    ? '충분히 좋습니다. 이제 공개하세요.'
    : '모든 항목을 충족하면 아래 버튼이 활성화됩니다.';
}

function renderShipped() {
  const listEl = $('#shipped-list');
  const list = shippedProjects().sort((a, b) => (a.shipped_at < b.shipped_at ? 1 : -1));
  if (list.length === 0) {
    listEl.innerHTML =
      '<div class="empty-state">아직 출시한 작업이 없습니다. 첫 작업을 세상에 내보내 보세요.</div>';
    return;
  }
  listEl.innerHTML = list
    .map((p) => {
      const gallery =
        p.images && p.images.length
          ? `<div class="gallery gallery--shipped">${p.images
              .map(
                (im) =>
                  `<figure class="thumb"><img src="${im.dataUrl}" alt="${escapeHtml(p.name)} 작업물" loading="lazy" /></figure>`
              )
              .join('')}</div>`
          : '';
      return `
      <div class="shipped-entry">
        <div class="shipped-item">
          <span class="shipped-badge">
            <svg class="icon icon--sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M21.801 10A10 10 0 1 1 17 3.335"/><path d="m9 11 3 3L22 4"/></svg>
            출시됨
          </span>
          <span class="shipped-item__name">${escapeHtml(p.name)}</span>
          <span class="shipped-item__date">${escapeHtml(p.shipped_at)}</span>
        </div>
        ${gallery}
      </div>`;
    })
    .join('');
}

function renderStats() {
  $('#val-streak').textContent = computeStreak();
  $('#val-done').textContent = state.tasks.filter((t) => t.status === 'done').length;
  $('#val-shipped').textContent = shippedProjects().length;
}

function renderWorkspace() {
  const proj = currentProject();
  const empty = $('#workspace-empty');
  const body = $('#workspace-body');
  if (!proj) {
    empty.hidden = false;
    body.hidden = true;
    return;
  }
  empty.hidden = true;
  body.hidden = false;
  $('#current-project-name').textContent = proj.name;
}

function focusWorkspace() {
  const el = document.getElementById('sec-next-move');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  setTimeout(() => document.getElementById('btn-add-image')?.focus(), 400);
}

function renderAll() {
  renderWorkspace();
  renderProjectSelect();
  renderBoard();
  renderNextMove();
  renderArtwork();
  renderChecklist();
  renderShipped();
  renderStats();
}

/* ------------------------------------------------------------
   이벤트 바인딩
   ------------------------------------------------------------ */
function bindEvents() {
  $('#btn-new-project').addEventListener('click', openNewProjectModal);
  $('#btn-new-project-inline').addEventListener('click', openNewProjectModal);
  $('#btn-new-card').addEventListener('click', openNewCardModal);

  $('#project-select').addEventListener('change', (e) => {
    state.currentProjectId = e.target.value || null;
    save();
    renderAll();
  });

  $('#btn-complete-next').addEventListener('click', (e) => {
    const id = e.currentTarget.dataset.id;
    if (id) completeTask(id);
  });

  // 보드 카드 액션 (이벤트 위임)
  $('#sec-board').addEventListener('click', (e) => {
    const moveBtn = e.target.closest('[data-move]');
    if (moveBtn) return moveTask(moveBtn.dataset.id, moveBtn.dataset.move === 'forward' ? 'forward' : 'back');
    const delBtn = e.target.closest('[data-del]');
    if (delBtn) return deleteTask(delBtn.dataset.del);
  });

  // 체크리스트 (이벤트 위임)
  $('#dod-list').addEventListener('change', (e) => {
    const cb = e.target.closest('[data-dod]');
    if (cb) toggleDod(cb.dataset.dod, cb.checked);
  });

  $('#btn-ship').addEventListener('click', shipProject);

  // 작업물 이미지 업로드
  $('#btn-add-image').addEventListener('click', () => $('#file-image').click());
  $('#file-image').addEventListener('change', (e) => {
    if (e.target.files.length) addImages(Array.from(e.target.files));
    e.target.value = '';
  });

  // 작업물 갤러리 (삭제 / 크게 보기)
  $('#artwork-gallery').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del-img]');
    if (del) return deleteImage(del.dataset.delImg);
    const img = e.target.closest('.thumb')?.querySelector('img');
    if (img) openLightbox(img.src);
  });

  // 출시함 갤러리 (크게 보기)
  $('#shipped-list').addEventListener('click', (e) => {
    const img = e.target.closest('.thumb')?.querySelector('img');
    if (img) openLightbox(img.src);
  });

  // 라이트박스 닫기
  $('#lightbox-close').addEventListener('click', closeLightbox);
  $('#lightbox').addEventListener('click', (e) => {
    if (e.target === $('#lightbox')) closeLightbox();
  });

  // 모달 컨트롤
  $('#modal-confirm').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (typeof onConfirm === 'function') {
      btn.disabled = true;
      let result;
      try {
        result = await onConfirm();
      } finally {
        btn.disabled = false;
      }
      if (result === false) return; // 유효성 실패 → 모달 유지
    }
    closeModal();
  });
  $('#modal-cancel').addEventListener('click', closeModal);
  overlay().addEventListener('click', (e) => {
    if (e.target === overlay()) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#lightbox').hidden) return closeLightbox();
    if (overlay().hidden) return;
    if (e.key === 'Escape') closeModal();
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
      e.preventDefault();
      $('#modal-confirm').click();
    }
  });
}

/* ------------------------------------------------------------
   부트스트랩
   ------------------------------------------------------------ */
document.addEventListener('DOMContentLoaded', () => {
  load();
  bindEvents();
  renderAll();
  console.info('[Ship It] 준비 완료.');
});
