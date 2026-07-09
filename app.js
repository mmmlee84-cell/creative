/* ============================================================
   오늘의 작업 — 애플리케이션 로직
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
    console.error('[오늘의 작업] 저장 실패:', e);
    toast('저장 공간이 부족해요. 사진 수를 줄이거나 오래된 사진을 정리해 주세요.');
    return false;
  }
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      // 저장된 데이터가 없으면(첫 방문·배포 직후) 기본 사진을 등록해 둔다
      seedDefaults();
      return;
    }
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
    console.warn('[오늘의 작업] 저장된 데이터를 읽지 못했습니다. 새로 시작합니다.', e);
  }
}

/* ------------------------------------------------------------
   기본(시드) 데이터 — img/ 폴더의 사진을 기본 등록
   배포하면 localStorage는 비어 있으므로, 파일로 함께 배포되는
   이미지를 기본 기록으로 넣어 첫 화면이 비지 않게 한다.
   (dataUrl 자리에 상대 경로를 넣으면 <img src>·라이트박스에 그대로 쓰임)
   ------------------------------------------------------------ */
function seedDefaults() {
  const daysAgo = (n) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };

  // img/ 폴더에 함께 배포되는 기본 사진들 (올린 날짜를 최근 며칠로 분산)
  const seedPhotos = [
    { src: 'img/pic1.png', day: 0 },
    { src: 'img/pic2.png', day: 0 },
    { src: 'img/pic3.png', day: 1 },
    { src: 'img/pic4.png', day: 1 },
    { src: 'img/dosi.jpg', day: 2 },
    { src: 'img/egg.jpg', day: 3 },
    { src: 'img/om.jpg', day: 4 },
  ];

  const projectId = uid();
  const project = {
    id: projectId,
    name: '나의 첫 기록',
    dod: [
      { id: uid(), text: '사진 정리하기', checked: false },
      { id: uid(), text: '마무리 점검', checked: false },
    ],
    images: seedPhotos.map((p) => ({
      id: uid(),
      dataUrl: p.src,
      caption: '',
      added_at: daysAgo(p.day),
    })),
    status: 'active',
    created_at: daysAgo(4),
    shipped_at: '',
  };

  const tasks = [
    { id: uid(), projectId, title: '오늘의 사진 올리기', status: 'done', order: 0, updated_at: daysAgo(1) },
    { id: uid(), projectId, title: '기록 이어가기', status: 'doing', order: 1, updated_at: daysAgo(0) },
    { id: uid(), projectId, title: '다음 작업 정하기', status: 'todo', order: 2, updated_at: daysAgo(0) },
  ];

  state = {
    projects: [project],
    tasks,
    progress: [],
    currentProjectId: projectId,
  };
  save();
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
    title: '새 작업 시작',
    confirmText: '시작하기',
    bodyHTML: `
      <label class="field">
        <span class="field__label">작업 이름</span>
        <input id="np-name" class="input" type="text" placeholder="예: 웹툰 캐릭터 그리기" />
      </label>
      <label class="field">
        <span class="field__label">“이만하면 완성” 나만의 기준 (한 줄에 하나)</span>
        <textarea id="np-dod" class="input" rows="4" placeholder="밑그림 끝내기&#10;색칠 끝내기&#10;서명 넣기"></textarea>
        <span class="field__hint">완벽 대신 “이 정도면 됐다” 싶은 기준을 3개 안팎으로 적어보세요. 나중에 바꿀 수 있어요.</span>
      </label>
      <label class="field">
        <span class="field__label">첫 작업 사진 (선택)</span>
        <input id="np-image" class="input" type="file" accept="image/*" multiple />
        <span class="field__hint">지금 안 올려도, 만든 뒤 언제든 추가할 수 있어요.</span>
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
          console.error('[오늘의 작업] 이미지 처리 실패:', e);
        }
      }
      state.projects.push(project);
      state.currentProjectId = project.id;
      save();
      renderAll();
      focusWorkspace();
      toast(`“${name}” 작업을 시작했어요. 오늘의 첫 기록을 올려보세요.`);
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
    title: '할 일 추가',
    confirmText: '추가',
    bodyHTML: `
      <label class="field">
        <span class="field__label">오늘 할 일</span>
        <input id="nc-title" class="input" type="text" placeholder="예: 캐릭터 얼굴 밑그림 그리기" />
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
  toast(`축하해요 — “${proj.name}”을(를) 완성했어요!`);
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
    toast('먼저 작업을 선택하거나 만들어 주세요.');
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
      console.error('[오늘의 작업] 이미지 처리 실패:', e);
    }
  }
  if (added === 0) {
    toast('올릴 사진이 없어요.');
    return;
  }
  if (save()) {
    renderArtwork();
    renderShipped();
    toast(`사진 ${added}장을 올렸어요.`);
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
   라우팅 — 홈 + 코너별 화면(한 번에 하나만)
   ------------------------------------------------------------ */
const VIEWS = ['home', 'today', 'progress', 'checklist', 'shipped', 'privacy'];
const DEFAULT_VIEW = 'home';

function currentView() {
  const raw = (location.hash || '').replace(/^#\/?/, '');
  return VIEWS.includes(raw) ? raw : DEFAULT_VIEW;
}

function showView(name) {
  const view = VIEWS.includes(name) ? name : DEFAULT_VIEW;
  // 화면(섹션) 토글 — 활성 화면 하나만 표시
  VIEWS.forEach((v) => {
    const el = document.getElementById(`view-${v}`);
    if (el) el.hidden = v !== view;
  });
  // 상/하단 내비 활성 표시
  document.querySelectorAll('[data-view]').forEach((a) => {
    a.classList.toggle('is-active', a.dataset.view === view);
  });
  // 화면 전환 시 맨 위로
  window.scrollTo({ top: 0, behavior: 'auto' });
  // 홈은 진입 시점 데이터로 갱신
  if (view === 'home') renderHome();
}

function handleRoute() {
  showView(currentView());
}

/* ------------------------------------------------------------
   렌더 — 홈 대시보드
   ------------------------------------------------------------ */
function renderHome() {
  // 요약 스탯
  $('#home-stat-streak').textContent = computeStreak();
  $('#home-stat-active').textContent = activeProjects().length;
  $('#home-stat-shipped').textContent = shippedProjects().length;

  // 오늘 할 일 (today 코너와 동일 규칙)
  const proj = currentProject();
  const taskEl = $('#home-next-task');
  const btn = $('#btn-home-complete');
  if (!proj) {
    taskEl.textContent = '새 작업을 만들어 시작해요';
    btn.hidden = true;
    btn.dataset.id = '';
    return;
  }
  const next = projectTasks(proj.id).find((t) => t.status !== 'done');
  if (!next) {
    taskEl.textContent = '오늘 할 일을 다 했어요! “완성 체크리스트”에서 마무리해볼까요?';
    btn.hidden = true;
    btn.dataset.id = '';
    return;
  }
  taskEl.textContent = next.title;
  btn.hidden = false;
  btn.dataset.id = next.id;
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
    gallery.innerHTML = '<div class="col-empty">작업을 만들면 사진을 올릴 수 있어요.</div>';
    return;
  }
  addBtn.disabled = false;
  // 바둑판 그리드: 사진 썸네일 + 마지막에 "사진 추가" 타일
  const addTile = `
      <button class="thumb-add" type="button" data-add-tile aria-label="사진 추가">
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>
        사진 추가
      </button>`;
  const thumbs = proj.images
    .map(
      (im) => `
      <figure class="thumb">
        <img src="${im.dataUrl}" alt="작업 사진" loading="lazy" />
        <button class="thumb__del" type="button" data-del-img="${im.id}" aria-label="이미지 삭제">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
        </button>
      </figure>`
    )
    .join('');
  gallery.innerHTML = thumbs + addTile;
}

function renderProjectSelect() {
  const sel = $('#project-select');
  const list = activeProjects();
  if (list.length === 0) {
    sel.innerHTML = '<option value="">진행 중인 작업 없음</option>';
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
    cols.todo.innerHTML = '<div class="col-empty">작업을 만들면 할 일을 추가할 수 있어요.</div>';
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
    taskEl.textContent = '새 작업을 만들어 시작해요';
    btn.hidden = true;
    btn.dataset.id = '';
    return;
  }
  // 아직 안 끝낸(할 일/하는 중) 것 중 맨 앞 하나
  const next = projectTasks(proj.id).find((t) => t.status !== 'done');
  if (!next) {
    taskEl.textContent = '오늘 할 일을 다 했어요! 아래 “완성 체크리스트”에서 마무리해볼까요?';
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
    listEl.innerHTML = '<p class="dod-empty">진행 중인 작업이 없어요.</p>';
    legend.textContent = '완성 기준';
    note.textContent = '작업을 선택하면 완성 기준이 표시돼요.';
    shipBtn.disabled = true;
    return;
  }

  legend.textContent = `완성 기준 — ${escapeHtml(proj.name)}`;

  if (proj.dod.length === 0) {
    listEl.innerHTML = '<p class="dod-empty">정해둔 완성 기준이 없어요. 이 작업은 언제든 완성 기록에 남길 수 있어요.</p>';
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
    ? '다 됐어요! 이제 완성 기록에 남겨보세요.'
    : '항목을 모두 체크하면 아래 버튼이 켜져요.';
}

function renderShipped() {
  const listEl = $('#shipped-list');
  const list = shippedProjects().sort((a, b) => (a.shipped_at < b.shipped_at ? 1 : -1));
  if (list.length === 0) {
    listEl.innerHTML =
      '<div class="empty-state">아직 완성한 작업이 없어요. 첫 작업을 완성해볼까요?</div>';
    return;
  }
  listEl.innerHTML = list
    .map((p) => {
      const gallery =
        p.images && p.images.length
          ? `<div class="gallery gallery--shipped">${p.images
              .map(
                (im) =>
                  `<figure class="thumb"><img src="${im.dataUrl}" alt="${escapeHtml(p.name)} 작업 사진" loading="lazy" /></figure>`
              )
              .join('')}</div>`
          : '';
      return `
      <div class="shipped-entry">
        <div class="shipped-item">
          <span class="shipped-badge">
            <svg class="icon icon--sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M21.801 10A10 10 0 1 1 17 3.335"/><path d="m9 11 3 3L22 4"/></svg>
            완성
          </span>
          <span class="shipped-item__name">${escapeHtml(p.name)}</span>
          <span class="shipped-item__date">${escapeHtml(p.shipped_at)}</span>
        </div>
        ${gallery}
      </div>`;
    })
    .join('');
}

/** 날짜별 성장 기록 이벤트 모으기 (사진 · 완료한 할 일 · 완성한 작업) */
function buildTimeline() {
  const byDate = {};
  const ensure = (d) => (byDate[d] || (byDate[d] = { photos: 0, done: 0, shipped: [] }));
  state.projects.forEach((p) => {
    (p.images || []).forEach((im) => {
      if (im.added_at) ensure(im.added_at).photos += 1;
    });
    if (p.status === 'shipped' && p.shipped_at) ensure(p.shipped_at).shipped.push(p.name);
  });
  state.tasks.forEach((t) => {
    if (t.status === 'done' && t.updated_at) ensure(t.updated_at).done += 1;
  });
  return Object.keys(byDate)
    .sort((a, b) => (a < b ? 1 : -1)) // 최신 날짜 먼저
    .map((date) => ({ date, ...byDate[date] }));
}

/** 'YYYY-MM-DD' → 'YYYY.MM.DD' + 오늘/어제 태그 */
function formatTimelineDate(dateStr) {
  const today = todayStr();
  const y = new Date();
  y.setDate(y.getDate() - 1);
  const p = (n) => String(n).padStart(2, '0');
  const yesterday = `${y.getFullYear()}-${p(y.getMonth() + 1)}-${p(y.getDate())}`;
  let tag = '';
  if (dateStr === today) tag = '오늘';
  else if (dateStr === yesterday) tag = '어제';
  return { label: dateStr.replace(/-/g, '.'), tag };
}

// 타임라인 카드 아이콘 (완성 / 사진 / 할 일)
const TL_ICONS = {
  ship: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
  photo: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  done: '<path d="M20 6 9 17l-5-5"/>',
};

function renderTimeline() {
  const el = $('#growth-timeline');
  const events = buildTimeline();
  if (events.length === 0) {
    el.innerHTML =
      '<li class="empty-state">아직 기록이 없어요. 오늘의 첫 기록을 남겨보세요.</li>';
    return;
  }
  el.innerHTML = events
    .map((ev) => {
      const { label, tag } = formatTimelineDate(ev.date);
      const isShip = ev.shipped.length > 0;

      // 카드 제목 = 그날의 대표 활동, 설명 = 나머지 활동
      const parts = [];
      if (isShip) {
        const extra = ev.shipped.length > 1 ? ` 외 ${ev.shipped.length - 1}건` : '';
        parts.push(`“${escapeHtml(ev.shipped[0])}” 완성${extra}`);
      }
      if (ev.photos > 0) parts.push(`사진 ${ev.photos}장 기록`);
      if (ev.done > 0) parts.push(`할 일 ${ev.done}개 끝냄`);

      const iconKey = isShip ? 'ship' : ev.photos > 0 ? 'photo' : 'done';
      const title = parts[0];
      const desc = parts.slice(1).join(' · ');

      return `
      <li class="tl-item ${isShip ? 'tl-item--ship' : ''}">
        <span class="tl-node"></span>
        <div class="tl-card">
          <span class="tl-ico"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${TL_ICONS[iconKey]}</svg></span>
          <div>
            <div class="tl-card__title">${title}</div>
            ${desc ? `<div class="tl-card__desc">${desc}</div>` : ''}
          </div>
        </div>
        <div class="tl-label">
          <div class="tl-date">${label}</div>
          ${tag ? `<span class="tl-tag">${tag}</span>` : ''}
        </div>
      </li>`;
    })
    .join('');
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
  // "오늘 할 일" 코너로 이동
  if (currentView() !== 'today') location.hash = '#/today';
  else showView('today');
  setTimeout(() => document.getElementById('btn-add-image')?.focus(), 200);
}

function renderAll() {
  renderWorkspace();
  renderProjectSelect();
  renderBoard();
  renderNextMove();
  renderArtwork();
  renderChecklist();
  renderShipped();
  renderTimeline();
  renderHome();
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

  // 홈 화면의 "했어요!" 버튼
  $('#btn-home-complete').addEventListener('click', (e) => {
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

  // 작업물 갤러리 (추가 타일 / 삭제 / 크게 보기)
  $('#artwork-gallery').addEventListener('click', (e) => {
    if (e.target.closest('[data-add-tile]')) return $('#file-image').click();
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
  // 해시 라우팅 — 처음 진입 시 홈으로 정규화
  window.addEventListener('hashchange', handleRoute);
  if (!VIEWS.includes((location.hash || '').replace(/^#\/?/, ''))) {
    location.replace('#/home');
  }
  handleRoute();
  console.info('[오늘의 작업] 준비 완료.');
});
