"use strict";
const M = window.M;

const kit = createKit();
const transport = createTransport(kit);

const DRAFT_KEY = "drumgrid-draft";

function readDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    return M.fromQuery(raw.startsWith("?") ? raw : `?${raw}`);
  } catch {
    return null;
  }
}

let startInVoiceMode = false;
let startVoiceSound = "";
// 20261229R26：Vocal 模式預設同時播放原本的鼓組；VocalDrums=0 表示關閉。
let vocalDrums = true;
let melodyStaffOn = true; // 20261230R29：人聲模式「顯示旋律譜」，預設開
function loadInitialGroove() {
  const search = location.search || "";
  const voiceOf = (text) => /(?:^|[?&])Voice=1(?:&|$)/.test(text || "");
  const drumsOf = (text) => !/(?:^|[?&])VocalDrums=0(?:&|$)/.test(text || "");
  const soundOf = (text) => {
    const m = /(?:^|[?&])(?:VocalSound|VoiceSound)=(piano|ah|bell|clap|mute)(?:&|$)/.exec(text || "");
    return m ? m[1] : "";
  };
  if (M.queryHasGroove(search)) {
    vocalDrums = drumsOf(search);
    startInVoiceMode = voiceOf(search);
    startVoiceSound = soundOf(search);
    return M.fromQuery(search);
  }
  let draftRaw = "";
  try { draftRaw = localStorage.getItem(DRAFT_KEY) || ""; } catch { /* private mode */ }
  const draft = readDraft();
  if (draft) {
    vocalDrums = drumsOf(draftRaw);
    startInVoiceMode = voiceOf(draftRaw);
    startVoiceSound = soundOf(draftRaw);
    return draft;
  }
  startInVoiceMode = voiceOf(search);
  startVoiceSound = soundOf(search);
  vocalDrums = drumsOf(search);
  return M.fromQuery(search);
}

function saveDraft(query) {
  try {
    localStorage.setItem(DRAFT_KEY, query);
  } catch {
    /* private mode or a full disk; the page still works */
  }
}

function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

const state = {
  groove: loadInitialGroove(),
  past: [],
  future: [],
  abcDirty: false,
  abcOpen: false,
  permOpen: false,
  perm: {
    kind: "none",
    sections: new Set([0, 1, 2, 3, 4]),
    simplify: false,
    accent: false,
    diddles: false,
  },
  advanced: false,
  // 框選循環：{ startQ, endQ } 四分音符為單位、endQ 不含；null＝未框選整段循環。
  loopSel: null,
  // 照線上版：預設直接點音符／格子就框選（點起點→點終點，不用先按按鈕）；
  // 播放列按鈕切到「✏️ 編輯格子」（Vocal 模式「✏️ 標記拍點」）才點格子寫音符／標記拍點。
  loopSelecting: true,
  // 點選的音符 { inst, index }（相容舊格子點選）與 GP8 五線譜拍位選取
  noteSel: null,
  gpSel: null,
  gpDrum: "snare",
  gpClip: null,
  speed: { on: false, bpm: 5, minutes: 2, keep: true, base: null, anchor: 0, applied: null },
  rotate: "1",
  mixedWarned: {},
  suppressClick: false,
};

const $ = (id) => document.getElementById(id);
const menu = $("menu");
const popover = $("popover");
const modal = $("modal");
let lastLyricMeasure = 0;
let lastLyricAlign = "kick";

function toast(text, ms = 2400) {
  const el = $("toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => {
    el.hidden = true;
  }, ms);
}

function commit(next, { history = true } = {}) {
  if (history) {
    state.past.push(M.cloneGroove(state.groove));
    if (state.past.length > 80) state.past.shift();
    state.future = [];
  }
  state.groove = next;
  state.abcDirty = false;
  paint();
  writeUrl();
}

function undo() {
  if (!state.past.length) return;
  state.future.push(M.cloneGroove(state.groove));
  state.groove = state.past.pop();
  state.perm.kind = "none";
  state.abcDirty = false;
  paint();
  writeUrl();
  retimeSoon();
}

function redo() {
  if (!state.future.length) return;
  state.past.push(M.cloneGroove(state.groove));
  state.groove = state.future.pop();
  state.abcDirty = false;
  paint();
  writeUrl();
  retimeSoon();
}

function writeUrl() {
  const q = toQuery();
  history.replaceState(null, "", `${location.pathname}?${q}`);
  saveDraft(q);
}

let urlTimer = 0;
function scheduleUrl() {
  clearTimeout(urlTimer);
  urlTimer = setTimeout(writeUrl, 180);
}

function toQuery() {
  let q = M.toQuery(state.groove, { viewMode: document.body.classList.contains("viewing") });
  if (voiceMode) {
    q += "&Voice=1";
    if (!vocalDrums) q += "&VocalDrums=0";
    const sound = metroSound();
    if (sound !== "voice") q += `&VoiceSound=${sound}`;
  }
  return q;
}

function sourceGroove() {
  if (state.perm.kind === "none") return state.groove;
  return M.buildPermutation(state.groove, {
    kind: state.perm.kind,
    sections: [...state.perm.sections],
    simplify: state.perm.simplify,
    accentGrid: state.perm.accent,
    diddles: state.perm.diddles,
  });
}

function clearSplitStyles() {
  const sheet = $("sheetWrap");
  if (!sheet) return;
  if ($("stage")) $("stage").style.height = "";
  sheet.style.flex = "";
  sheet.style.height = "";
  sheet.style.maxHeight = "";
}


// ---- 20261223e：只看樂譜／顯示格子切換＋手機／平板按需展開小節格子 ----
// gridFold：null＝全部顯示；"none"＝全部收起；陣列＝只顯示這些小節（0 起算）。
let gridFold = null;
let gridFoldTouched = false;
function isTouchCompact() {
  try {
    return window.innerWidth <= 1024 || window.matchMedia("(pointer: coarse)").matches;
  } catch {
    return window.innerWidth <= 1024;
  }
}
function gridFolded() {
  return !voiceMode && (gridFold === "none" || state.groove.viewMode);
}
function gridMeasuresOfLoop(sel) {
  const g = state.groove;
  if (!sel) return [];
  const barQ = g.top * (4 / g.bottom);
  const a = Math.max(0, Math.floor((sel.startQ + 1e-6) / barQ));
  const b = Math.min(g.measures - 1, Math.floor((sel.endQ - 1e-6) / barQ));
  const out = [];
  for (let m = a; m <= b; m++) out.push(m);
  return out;
}
function sheetMeasureAtPoint(point) {
  const sheet = $("sheet");
  if (!sheet) return null;
  const boxes = new Map();
  sheet.querySelectorAll('g.abcjs-note[class*="abcjs-mm"], g.abcjs-rest[class*="abcjs-mm"]').forEach((el) => {
    const mm = /abcjs-mm(\d+)/.exec(el.getAttribute("class") || "");
    if (!mm) return;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return;
    const m = Number(mm[1]);
    const bx = boxes.get(m) || { m, left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    bx.left = Math.min(bx.left, r.left); bx.right = Math.max(bx.right, r.right);
    bx.top = Math.min(bx.top, r.top); bx.bottom = Math.max(bx.bottom, r.bottom);
    boxes.set(m, bx);
  });
  // 以「點擊位置離哪一行五線最近」為主、左右距離為輔，避免手機每行一小節時上下行的範圍互相重疊而誤判成上一小節
  const staffs = [...sheet.querySelectorAll(".abcjs-staff")].map((s) => s.getBoundingClientRect()).filter((r) => r.width > 0);
  let best = null, bestScore = Infinity;
  for (const bx of boxes.values()) {
    const cy = (bx.top + bx.bottom) / 2;
    let top = bx.top - 20, bottom = bx.bottom + 20, mid = cy;
    let bestStaff = null, bestStaffD = Infinity;
    for (const sr of staffs) {
      const d = Math.abs(cy - (sr.top + sr.bottom) / 2);
      if (d < bestStaffD) { bestStaffD = d; bestStaff = sr; }
    }
    if (bestStaff) { top = Math.min(top, bestStaff.top - 26); bottom = Math.max(bottom, bestStaff.bottom + 26); mid = (bestStaff.top + bestStaff.bottom) / 2; }
    if (point.y < top || point.y > bottom) continue;
    const dx = point.x >= bx.left - 10 && point.x <= bx.right + 10 ? 0 : Math.min(Math.abs(point.x - bx.left), Math.abs(point.x - bx.right));
    const score = dx + Math.abs(point.y - mid) * 3;
    if (score < bestScore) { bestScore = score; best = bx.m; }
  }
  if (best == null) return null;
  return Math.min(best, state.groove.measures - 1);
}
function foldLabel(list) {
  if (list.length === 1) return `編輯第 ${list[0] + 1} 小節`;
  const contig = list.every((m, i) => i === 0 || m === list[i - 1] + 1);
  return contig ? `編輯第 ${list[0] + 1}～${list[list.length - 1] + 1} 小節` : `編輯第 ${list.map((m) => m + 1).join("、")} 小節`;
}

// ---- 20261223f：上方「↩ 復原」鈕＋「🎯 目前小節」開關（手機／平板／桌機通用） ----
// singleOn：開啟時下方圓圈圈只顯示 singleM 這一小節，並跟著游標／點擊／播放切換。
let singleOn = false;
let singleM = 0;
let lastSheetTapM = null;
let lastPlayM = null;
let playFollowAt = 0;
function clampMeasure(m) {
  const n = state.groove.measures || 1;
  m = Number(m);
  if (!Number.isFinite(m)) return 0;
  return Math.max(0, Math.min(n - 1, Math.floor(m)));
}
function syncTopUndo() {
  const b = $("topUndoBtn");
  if (b) b.disabled = state.past.length === 0;
}
// 開啟當下的「目前小節」：GP8 游標 → 已展開／選取的小節 → 最近點的小節 → 播放游標 → 第 1 小節
function pickCurrentMeasure() {
  if (state.gpSel && state.gpSel.focus && state.gpSel.focus.m != null && !voiceMode) return clampMeasure(state.gpSel.focus.m);
  if (Array.isArray(gridFold) && gridFold.length) return clampMeasure(gridFold[0]);
  if (state.noteSel && state.noteSel.index != null) {
    const g = state.groove;
    return clampMeasure(Math.floor(state.noteSel.index / (24 * g.top)));
  }
  if (lastSheetTapM != null) return clampMeasure(lastSheetTapM);
  if (lastPlayM != null) return clampMeasure(lastPlayM);
  return 0;
}
function paintSingleBtn() {
  const b = $("singleMeasureBtn");
  if (!b) return;
  b.classList.toggle("on", singleOn);
  b.setAttribute("aria-pressed", singleOn ? "true" : "false");
  b.textContent = singleOn ? "🎯 目前小節：開" : "🎯 目前小節";
  b.title = singleOn
    ? "目前只顯示一小節的圓圈圈；再按一次展開全部小節"
    : "下方圓圈圈只顯示目前這一小節；點五線譜其他小節、方向鍵移動或播放時會自動跟著切換";
}
function toggleSingleMeasure() {
  if (voiceMode) return;
  if (singleOn) {
    singleOn = false;
    setGridFold(null);
    return;
  }
  singleM = pickCurrentMeasure();
  singleOn = true;
  setGridFold([singleM], { scroll: true });
}
// 輕量切換：只改 .gf-hidden 與標題文字，不重畫整個格子（播放時不卡頓）
function singleFollow(m, { throttle = false } = {}) {
  if (!singleOn || voiceMode) return;
  if (!Array.isArray(gridFold)) return; // 使用者按了「只看樂譜」收起時不自動展開
  m = clampMeasure(m);
  if (m === singleM && gridFold.length === 1 && gridFold[0] === m) return;
  if (throttle) {
    const now = Date.now();
    if (now - playFollowAt < 120) return;
    playFollowAt = now;
  }
  singleM = m;
  gridFold = [m];
  const grid = $("grid");
  if (!grid) return;
  grid.classList.add("gf-partial");
  [...grid.querySelectorAll(".measure")].forEach((sec, i) => sec.classList.toggle("gf-hidden", i !== m));
  const t = grid.querySelector("#gridFocusBar .gf-title");
  if (t) t.textContent = foldLabel([m]);
}
function singleFollowGpCursor() {
  if (!singleOn) return;
  if (state.gpSel && state.gpSel.focus && state.gpSel.focus.m != null) singleFollow(state.gpSel.focus.m);
}
function singleFollowPlaySlot(slot) {
  if (!singleOn || slot == null || slot < 0) return;
  // slot 是播放格序號，直接找格子所屬小節最準（不受細分／連音影響）
  const di = M.displayIndex(state.groove, slot);
  const col = document.querySelector('#grid .col[data-col="' + di + '"]') || document.querySelector('#grid .col[data-col="' + slot + '"]');
  const sec = col && col.closest('.measure');
  const m = sec ? clampMeasure([...document.querySelectorAll('#grid .measure')].indexOf(sec)) : clampMeasure(Math.floor(slot / (state.groove.top * state.groove.division / state.groove.bottom)));
  lastPlayM = m;
  singleFollow(m, { throttle: true });
}
function installSingleMeasureTap() {
  const wrap = $("sheetWrap") || $("sheet");
  if (!wrap) return;
  const onTap = (e) => {
    if (e.target && e.target.closest && e.target.closest("button, a, input, select")) return;
    const x = e.clientX, y = e.clientY;
    if (x == null) return;
    setTimeout(() => {
      try {
        const m = sheetMeasureAtPoint({ x, y });
        if (m == null) return;
        lastSheetTapM = m;
        if (singleOn) singleFollow(m);
      } catch { /* 譜面還沒畫好 */ }
    }, 0);
  };
  wrap.addEventListener("pointerup", onTap, true);
  wrap.addEventListener("touchend", (e) => {
    const t = e.changedTouches && e.changedTouches[0];
    if (t) onTap({ target: e.target, clientX: t.clientX, clientY: t.clientY });
  }, true);
}

function paintGridFold() {
  const compact = isTouchCompact();
  document.body.classList.toggle("touch-compact", compact);
  const collapsed = gridFolded();
  document.body.classList.toggle("grid-collapsed", collapsed && !state.groove.viewMode);
  const partial = !voiceMode && !collapsed && Array.isArray(gridFold);
  const list = partial ? gridFold.filter((m) => m < state.groove.measures) : [];
  const grid = $("grid");
  if (grid) {
    grid.classList.toggle("gf-partial", partial && list.length > 0);
    const measures = [...grid.querySelectorAll(".measure")];
    measures.forEach((sec, i) => sec.classList.toggle("gf-hidden", partial && list.length > 0 && !list.includes(i)));
    let bar = $("gridFocusBar");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "gridFocusBar";
      bar.className = "noprint";
      grid.insertBefore(bar, grid.firstChild);
    }
    const show = partial && list.length > 0; // 20261223f：桌機也顯示「編輯第 N 小節｜展開全部｜收起」
    bar.hidden = !show;
    if (show) {
      bar.innerHTML = `<span class="gf-title">${foldLabel(list)}</span>`
        + `<button type="button" data-action="grid-show-all">展開全部</button>`
        + `<button type="button" class="gf-collapse" data-action="grid-collapse">收起</button>`;
    }
  }
  const vb = $("gridViewBtn");
  if (vb) {
    const off = collapsed;
    vb.textContent = off ? "🎛 顯示格子" : "📄 只看樂譜";
    vb.classList.toggle("collapsed", off);
    vb.setAttribute("aria-pressed", off ? "true" : "false");
    vb.title = off ? "展開下方格子" : "收起下方圓圈圈格子，只看五線譜";
  }
  try { paintSingleBtn(); syncTopUndo(); } catch { /* ignore */ }
  const rail = $("viewBtn");
  if (rail && !state.groove.viewMode) rail.innerHTML = collapsed ? "回到<br>編輯" : "只看<br>樂譜";
  const lb = $("loopEditGridBtn");
  if (lb) {
    const sel = normalizedLoopSel(state.groove);
    lb.hidden = !(!voiceMode && sel && !loopPending); // 20261223f：框選列精簡成「已框 X 拍＋編輯格子＋清除」，桌機也顯示
  }
  if (compact) {
    const nlb = $("noteLenBar");
    if (nlb && !nlb.hidden) nlb.hidden = true;
    document.body.classList.remove("note-len-open");
  }
}
function setGridFold(next, { scroll = false } = {}) {
  gridFoldTouched = true;
  if (next === null || next === "none") singleOn = false;
  else if (singleOn && Array.isArray(next) && next.length) singleM = next[0];
  gridFold = next;
  if (state.groove.viewMode) {
    state.groove = M.cloneGroove(state.groove);
    state.groove.viewMode = false;
  }
  paint();
  writeUrl();
  if (scroll && Array.isArray(next)) {
    requestAnimationFrame(() => { const bar = $("gridFocusBar"); if (bar && !bar.hidden) bar.scrollIntoView({ block: "nearest", behavior: "smooth" }); });
  }
}
function toggleGridFold() {
  if (voiceMode) return;
  if (gridFolded()) setGridFold(null);
  else setGridFold("none");
}
function touchFocusMeasure(point) {
  if (!isTouchCompact() || voiceMode || state.groove.split || state.perm.kind !== "none") return;
  if (state.loopSelecting || loopPending) return;
  const m = sheetMeasureAtPoint(point);
  if (m == null) return;
  if (gridFold === null && !state.groove.viewMode) return; // 已展開全部時維持全部
  setGridFold([m], { scroll: true });
}
function touchFocusLoop() {
  if (!isTouchCompact() || voiceMode) return;
  const sel = normalizedLoopSel(state.groove);
  if (!sel) return;
  const list = gridMeasuresOfLoop(sel);
  if (!list.length) return;
  if (gridFold === null && !state.groove.viewMode) return;
  setGridFold(list);
}
function initGridFold() {
  if (isTouchCompact() && !voiceMode && !state.groove.viewMode && !gridFoldTouched) {
    gridFold = "none";
  }
  let wasCompact = isTouchCompact();
  window.addEventListener("resize", () => {
    const now = isTouchCompact();
    if (now !== wasCompact) {
      wasCompact = now;
      if (!now && gridFold !== null && !singleOn) { gridFold = null; }
      else if (now && !gridFoldTouched && gridFold === null) { gridFold = "none"; }
      paint();
    } else {
      paintGridFold();
    }
  });
}

// 20261223j：點下方格子後會重畫格子與五線譜；五線譜重畫瞬間 #sheet 會先被清空、高度塌成 0，
// 頁面在最底端（或 Safari 這類不做捲動錨定的瀏覽器）就會把捲動位置往上夾，畫面往上跑。
// 框選列出現／消失也會讓整頁高度加減 44px。
// 做法：重畫前記下捲動位置與參考點，重畫期間把 #sheet、#grid 的最小高度鎖住，
// 等五線譜與 fitWritingArea 都畫完，再把參考點放回原本在視窗上的位置。
let pageScrollHold = null;
let pageScrollHoldSeq = 0;
function pageScrollTopNow() {
  return Math.max(document.body.scrollTop || 0, document.documentElement.scrollTop || 0, window.scrollY || 0);
}
function setPageScrollTop(y) {
  y = Math.max(0, y);
  if (document.body.scrollTop !== y) document.body.scrollTop = y;
  if (document.documentElement.scrollTop !== y) document.documentElement.scrollTop = y;
}
function scrollAnchorRef() {
  // 以格子區裡目前看得到的第一個小節當參考點；看不到格子就用格子區本身。
  const grid = $("grid");
  if (grid) {
    const list = grid.querySelectorAll(".measure");
    for (let i = 0; i < list.length; i++) {
      const r = list[i].getBoundingClientRect();
      if (r.height > 0 && r.bottom > 0 && r.top < window.innerHeight) return { kind: "measure", index: i, top: r.top };
    }
    const gr = grid.getBoundingClientRect();
    if (gr.height > 0) return { kind: "grid", top: gr.top };
  }
  return null;
}
function holdPageScroll() {
  if (typeof printing !== "undefined" && printing) return;
  if (!pageScrollHold) {
    const watch = () => {
      if (!pageScrollHold) return;
      anchorPageScrollNow();
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  }
  if (!pageScrollHold) {
    const ref = scrollAnchorRef();
    pageScrollHold = {
      body: document.body.scrollTop || 0,
      doc: document.documentElement.scrollTop || 0,
      ref,
      locked: [],
    };
  }
  if (!pageScrollHold.sized) pageScrollHold.sized = [];
  for (const id of ["sheet", "sheetWrap", "grid"]) {
    const el = $(id);
    if (!el || pageScrollHold.locked.includes(el)) continue;
    const h = el.offsetHeight;
    if (h > 0) {
      el.style.minHeight = `${h}px`;
      pageScrollHold.locked.push(el);
      pageScrollHold.sized.push({ el, height: el.style.height, maxHeight: el.style.maxHeight, overflow: el.style.overflow });
      el.style.height = `${h}px`;
      el.style.maxHeight = `${h}px`;
      el.style.overflow = "hidden";
    }
  }
  const seq = ++pageScrollHoldSeq;
  // 五線譜是延遲 30ms 才重畫，畫完還會在下一個影格跑 fitWritingArea，所以等兩個影格再放回。
  setTimeout(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (seq === pageScrollHoldSeq) releasePageScroll();
    }));
  }, 80);
}
function ensureScrollSpacer(extra) {
  let sp = document.getElementById("grooveScrollSpacer");
  if (extra <= 0.5) {
    if (sp) sp.style.height = "0px";
    return;
  }
  if (!sp) {
    sp = document.createElement("div");
    sp.id = "grooveScrollSpacer";
    sp.setAttribute("aria-hidden", "true");
    sp.style.cssText = "display:block;width:1px;pointer-events:none;flex:none;";
    document.body.appendChild(sp);
  }
  const cur = sp.offsetHeight || 0;
  sp.style.height = (Math.ceil(cur + extra)) + "px";
}
function anchorPageScrollNow() {
  const hold = pageScrollHold;
  if (!hold || !hold.ref) return;
  const refEl = hold.ref.kind === "measure"
    ? document.querySelectorAll("#grid .measure")[hold.ref.index]
    : $("grid");
  if (!refEl || !refEl.isConnected || refEl.getBoundingClientRect().height <= 0) return;
  const delta = refEl.getBoundingClientRect().top - hold.ref.top;
  if (Math.abs(delta) <= 0.5) return;
  const page = document.body;
  const max = Math.max(0, page.scrollHeight - page.clientHeight);
  const want = pageScrollTopNow() + delta;
  if (want > max + 0.5) ensureScrollSpacer(want - max);
  setPageScrollTop(want);
}
function releasePageScroll() {
  const hold = pageScrollHold;
  if (!hold) return;
  pageScrollHold = null;
  // 先在最小高度還鎖住時把參考點放回，再解除鎖定並立刻再放一次，避免中間那一格被畫出來。
  const refEl0 = !hold.ref ? null : hold.ref.kind === "measure"
    ? document.querySelectorAll("#grid .measure")[hold.ref.index]
    : $("grid");
  if (refEl0 && refEl0.isConnected && refEl0.getBoundingClientRect().height > 0) {
    const d0 = refEl0.getBoundingClientRect().top - hold.ref.top;
    if (Math.abs(d0) > 0.5) setPageScrollTop(pageScrollTopNow() + d0);
  }
  for (const el of hold.locked) el.style.minHeight = "";
  for (const s of hold.sized || []) {
    s.el.style.height = s.height;
    s.el.style.maxHeight = s.maxHeight;
    s.el.style.overflow = s.overflow;
  }
  const gridAfter = $("grid");
  if (gridAfter) {
    if (document.body.classList.contains("voice-mode") && voiceGridMin > 0) gridAfter.style.minHeight = voiceGridMin + "px";
    else if (!document.body.classList.contains("voice-mode")) {
      voiceGridMin = 0;
      gridAfter.style.minHeight = "";
    }
  }
  const refEl = !hold.ref ? null : hold.ref.kind === "measure"
    ? document.querySelectorAll("#grid .measure")[hold.ref.index]
    : $("grid");
  const applyDelta = (delta) => {
    if (Math.abs(delta) <= 0.5) return;
    const page = document.body;
    const max = Math.max(0, page.scrollHeight - page.clientHeight);
    const want = pageScrollTopNow() + delta;
    if (want > max + 0.5) ensureScrollSpacer(want - max);
    setPageScrollTop(want);
  };
  if (refEl && refEl.isConnected && refEl.getBoundingClientRect().height > 0) {
    const now = refEl.getBoundingClientRect().top;
    applyDelta(now - hold.ref.top);
  } else {
    const want = hold.body || hold.doc;
    applyDelta(want - pageScrollTopNow());
  }
}

function paint() {
  holdPageScroll(); // 20261223j：重畫期間鎖住捲動位置，點格子畫面不再往上跑
  document.body.classList.toggle("viewing", state.groove.viewMode);
  // 只看樂譜：拿掉編輯時固定的譜面高度，整頁滿版往下排，不會出現譜面旁的捲軸。
  if (state.groove.viewMode) clearSplitStyles();
  paintChrome();
  paintGrid();
  paintNoteLenBar();
  paintBanner();
  scheduleNotation();
  try { paintGridFold(); } catch (e) { console.warn(e); }
  anchorPageScrollNow();
}

function paintChrome() {
  const g = state.groove;
  $("timeFrac").innerHTML = `<sup>${g.top}</sup>/<sub>${g.bottom}</sub>`;
  document.querySelectorAll("#divisionBtns .rail-btn").forEach((btn) => {
    btn.classList.toggle("on", Number(btn.dataset.div) === g.division);
  });
  document.querySelectorAll(".metro button[data-metro]").forEach((btn) => {
    btn.classList.toggle("on", Number(btn.dataset.metro) === g.metronome);
  });
  $("viewBtn").innerHTML = g.viewMode ? "回到<br>編輯" : "只看<br>樂譜";
  $("undoBtn").disabled = state.past.length === 0;
  syncTopUndo();
  $("redoBtn").disabled = state.future.length === 0;
  if (document.activeElement !== $("tempo") && document.activeElement !== $("tempoNum")) {
    $("tempo").value = g.tempo;
    $("tempoNum").value = g.tempo;
  }
  if (document.activeElement !== $("swing")) $("swing").value = g.swing;
  $("swingOut").textContent = `${g.swing}%`;
  if (document.activeElement !== $("title")) $("title").value = g.title;
  if (document.activeElement !== $("author")) $("author").value = g.author;
  if (document.activeElement !== $("comments")) $("comments").value = g.comments;
  $("legendBtn").classList.toggle("on", g.showLegend);
  $("splitBtn").classList.toggle("on", !!g.split);
  $("splitBtn").setAttribute("aria-pressed", g.split ? "true" : "false");
  $("legend").hidden = !g.showLegend;
  if (g.showLegend) $("legend").innerHTML = legendHtml();
  const dots = "●".repeat(g.showToms) + "○".repeat(3 - g.showToms);
  $("tomDots").textContent = dots;
  const quarters = g.measures * g.top * (4 / g.bottom);
  const seconds = (quarters * 60) / g.tempo;
  $("playMeta").textContent = `${g.measures} bar${g.measures > 1 ? "s" : ""} · ${seconds.toFixed(1)}s`;
  document.querySelectorAll("[data-kit]").forEach((btn) => btn.classList.toggle("on", btn.dataset.kit === kit.current));
  $("loopBtn").classList.toggle("on", transport.looping);
  paintPlayButton(transport.playing);
  document.querySelectorAll("[data-eighths]").forEach((btn) => {
    btn.classList.toggle("on", M.hasEighths(g, btn.dataset.eighths));
  });
  paintVoiceBtn();
  paintSpeedBadge();
}

// 20261223：Auto speed up 開啟後在速度列旁一直顯示提示，不然最短要等 1 分鐘才看得到加速，容易以為沒反應。
function paintSpeedBadge() {
  const row = document.querySelector(".slider.tempo-row");
  if (!row) return;
  let badge = document.getElementById("speedBadge");
  if (!badge) {
    badge = document.createElement("span");
    badge.id = "speedBadge";
    badge.style.cssText = "display:inline-block;margin-left:6px;padding:1px 8px;border-radius:10px;background:#ffe08a;color:#1b3a2c;font-size:12px;font-weight:800;white-space:nowrap;";
    row.appendChild(badge);
  }
  const sp = state.speed;
  badge.hidden = !sp.on;
  badge.textContent = sp.on ? `自動加速：每 ${sp.minutes} 分鐘平均 +${sp.bpm}` : "";
}

// Only swap the play/stop icon when it really changes. Rewriting it on every
// frame (or on the blur that a click causes) replaced the element under the
// pointer between press and release, so the browser dropped the click.
let shownPlaying = null;
function paintPlayButton(playing) {
  if (shownPlaying === playing) return;
  shownPlaying = playing;
  $("playBtn").classList.toggle("playing", playing);
  $("playIcon").innerHTML = playing
    ? '<rect x="6" y="5" width="4" height="14" fill="currentColor"/><rect x="14" y="5" width="4" height="14" fill="currentColor"/>'
    : '<path d="M8 5v14l11-7z" fill="currentColor"/>';
}

function legendHtml() {
  const items = [
    ["×", "Closed hi-hat"],
    ["×o", "開"],
    [">×", "Accent"],
    ["◉", "Ride"],
    ["◆", "Ride bell"],
    ["✱", "Crash"],
    ["⌂", "Cowbell"],
    ["●", "Snare / kick / tom"],
    [">", "Snare accent"],
    ["( )", "幽靈音"],
    ["○", "Rim-shot"],
    ["×", "Cross-stick"],
    ["z", "Buzz"],
    ["ø", "半開"],
    ["o", "開"],
    ["+", "開完後閉合 / 只關沒打到"],
    ["♫", "Flam"],
    ["x", "Hi-hat foot"],
  ];
  return items.map(([mark, name]) => `<div><b>${mark}</b> ${name}</div>`).join("");
}

function paintBanner() {
  const banner = $("banner");
  if (state.perm.kind === "none") {
    banner.hidden = true;
    return;
  }
  const exercise = sourceGroove();
  banner.hidden = false;
  banner.textContent =
    exercise.measures > M.MAX_MEASURES
      ? `This ${state.perm.kind} permutation is ${exercise.measures} measures, so the chart and playback use the full exercise while the grid keeps your groove. Turn sections off or choose Edit this exercise after it fits in ${M.MAX_MEASURES} bars.`
      : `Playback and the chart are the ${state.perm.kind} permutation (${exercise.measures} bars from your first measure). The grid is still your groove until you choose Edit this exercise.`;
}

function paintGrid() {
  const g = state.groove;
  const npm = M.notesPerMeasureOf(g);
  const perBeat = M.storedTicksPerBeat(g);
  const defaultCells = M.defaultCellsPerBeat(g);
  const group = M.hasBeatDivs(g) ? perBeat : M.groupSize(g.division, g.top, g.bottom);
  const showStick = g.showStickings;
  const rows = [
    ["hh", "Hi-hat", true],
    ["tom1", "通鼓 1", g.showToms >= 1],
    ["tom2", "通鼓 2", g.showToms >= 2],
    ["snare", "Snare", true],
    ["tom3", "落地通鼓", g.showToms >= 3],
    ["kick", "Kick", true],
  ].filter((row) => row[2]);
  let densest = defaultCells;
  if (M.hasBeatDivs(g)) {
    for (let i = 0; i < g.top * g.measures; i++) densest = Math.max(densest, M.cellsPerBeatAt(g, i));
  }
  $("grid").dataset.density = String(densest);
  $("grid").classList.toggle("has-beat-divs", M.hasBeatDivs(g));
  const mixNote =
    M.hasBeatDivs(g) ? ""
    : defaultCells === 12
      ? "混合 12：每拍 12 點。藍線是 16 分音符（每 3 點），金線是 8 分三連音（每 4 點）。"
      : defaultCells === 24
        ? "混合 24（舊連結）：每拍 24 點。現在建議用 8 分或 16 分格子，再點每一拍上方的數字設 3／6／8 連音。"
        : "";
  let html = mixNote ? `<p class="mix-key">${mixNote}</p>` : "";
  html += `<div class="lyric-paste-bar">
      <button type="button" class="lyric-paste-main" data-action="paste-lyrics" aria-label="貼整句歌詞，自動對到拍點">貼整句歌詞</button>
      <span class="lyric-paste-hint">${voiceMode
        ? "先標記拍點再貼歌詞，會自動對到標記的拍點（一字一拍）。"
        : "貼上整句或整段，自動對到大鼓拍點。一個中文字對一下，空格和標點會略過；也可改對小鼓或每個格子。"}</span>
    </div>`;
  html += '<div class="editor-row"><div class="measures">';
  for (let m = 0; m < g.measures; m++) {
    const labels = [`<div class="lyric-spacer">歌詞<button type="button" class="lyric-paste-btn" data-action="paste-lyrics" data-m="${m}" title="從第 ${m + 1} 小節貼上整句歌詞">貼整句</button></div>`, `<div class="beat-spacer"></div>`, `<div class="voice-spacer">拍點</div>`];
    if (showStick) labels.push(`<button type="button" class="stick-label" data-label="sticking" data-m="${m}">Stickings</button>`);
    for (const [inst, name, shown] of rows) {
      const muted = g.mute[inst][m] ? " muted" : "";
      const hidden = shown ? "" : " slot-hidden";
      if (inst === "hh") {
        const title = "左鍵、右鍵或長按：打開同一個選單，可選音色並填入常見節奏（含 Down-up 重輕重輕）。";
        labels.push(`<button type="button" class="cymbal-label${hidden}${muted}" data-label="hh" data-m="${m}" data-cymbal-menu="1" title="${title}">Hi-hat<span class="cymbal-hint" aria-hidden="true">⋯</span></button>`);
      } else {
        labels.push(`<button type="button" class="${hidden}${muted}" data-label="${inst}" data-m="${m}">${name}</button>`);
      }
    }
    let cols = "";
    for (let b = 0; b < g.top; b++) {
      const beatCells = M.cellsPerBeat(g, m, b);
      const custom = M.hasBeatDivs(g) && g.beatDivs[m * g.top + b] != null;
      let beatCols = "";
      for (let c = 0; c < beatCells; c++) {
        const i = M.tickIndex(g, m, b, c);
        const pip = custom ? (c === 0 ? "pip-beat" : "") : pipClass(defaultCells, c);
        const lyric = escapeAttr((g.lyrics && g.lyrics[i]) || "");
        let cells = `<input class="lyric" data-i="${i}" value="${lyric}" maxlength="12" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Lyric ${i + 1}" />`;
        if (c === 0) {
          const halfTag = M.halfTripInfo(g.beatDivs && g.beatDivs[m * g.top + b]);
          const tag = halfTag ? `<abbr class="sub-tag" title="這一拍有半拍 16 分三連音">半3</abbr>` : custom ? `<abbr class="sub-tag" title="這一拍是 ${beatCells === 3 ? "3連音" : beatCells === 6 ? "6連音" : beatCells === 8 ? "8連音" : beatCells === 2 ? "8分" : "16分"}">${beatCells === 3 ? "3" : beatCells === 6 ? "6" : beatCells === 8 ? "8" : beatCells === 2 ? "8分" : "16分"}</abbr>` : "";
          cells += `<button type="button" class="beat-no beat-subdiv${custom ? " custom" : ""}" data-action="beat-subdiv-menu" data-m="${m}" data-b="${b}" title="點這裡可把這一拍改成 3、6 或 8 連音" aria-label="第 ${b + 1} 拍的格子${custom ? "，目前是自訂連音" : ""}">${b + 1}${tag}</button>`;
        } else {
          cells += `<div class="beat-no"></div>`;
        }
        const marked = !!(g.voiceMarks && g.voiceMarks[i]);
        cells += `<button type="button" class="voice-dot${marked ? " on" : ""}" data-action="voice-mark" data-i="${i}" aria-pressed="${marked ? "true" : "false"}" aria-label="第 ${m + 1} 小節第 ${b + 1} 拍${c ? `第 ${c + 1} 格` : ""}拍點${marked ? "，已標記，再點一次取消" : "，點一下標記"}">${voiceMode && marked ? (() => { const vp = M.normalizePitch(g.pitches && g.pitches[i]); return `<i class="voice-pitch${vp ? "" : " empty"}" aria-hidden="true" title="點這裡選簡譜音高">${vp || "♪"}</i>` })() : ""}<span aria-hidden="true"></span></button>`;
        if (voiceMode) {
          const count = M.countSyllable(g, i);
          let dense = false;
          for (let k = 0; k < g.top; k++) if (M.cellsPerBeat(g, m, k) >= 6) dense = true;
          cells += '<div class="voice-count' + (c === 0 ? ' downbeat' : '') + (dense ? ' dense' : '') + (dense && c % 2 ? ' alternate' : '') + '" data-i="' + i + '" aria-hidden="true">' + escapeAttr(String(count == null ? "" : count)) + '</div>';
        }
        if (showStick) cells += cellHtml("sticking", i, g.sticking[i], true);
        for (const [inst, , shown] of rows) {
          cells += cellHtml(inst, i, g[inst][i], shown);
        }
        beatCols += `<div class="col ${pip}${marked ? " voice-marked" : ""}" data-col="${i}">${cells}</div>`;
      }
      const parity = b % 2 === 0 ? "beat-a" : "beat-b";
      cols += `<div class="beat-group ${parity}" data-b="${b}" style="--n:${beatCells}">${beatCols}</div>`;
      if (b !== g.top - 1) cols += '<div class="group-gap" aria-hidden="true"></div>';
    }
    const lineTop = 48 + 28 + (showStick ? 40 : 0);
    const cellH = densest >= 24 ? 40 : densest >= 12 ? 48 : 58;
    const tracks = rows
      .map((_, index) => `<i class="track" style="top:${lineTop + index * cellH + cellH / 2}px"></i>`)
      .join("");
    html += `<section class="measure">
      <span class="measure-no">${m + 1}</span>
      ${g.measures < M.MAX_MEASURES ? `<button type="button" class="insert-before" data-action="insert-measure-before" data-m="${m}" title="在第 ${m + 1} 小節前面插入一個空白小節" aria-label="在第 ${m + 1} 小節前插入一小節"><span aria-hidden="true">＋</span><span class="ib-long">前插小節</span><span class="ib-short">前插</span></button>` : ""}
      ${g.measures > 1 ? `<button type="button" class="close-measure" data-action="close-measure" data-m="${m}" aria-label="Remove measure ${m + 1}">×</button>` : ""}
      ${m < g.measures - 1 ? `<button type="button" class="break-measure${M.hasBreakAfter(g, m) ? " on" : ""}" data-action="toggle-break" data-m="${m}" aria-pressed="${M.hasBreakAfter(g, m) ? "true" : "false"}" title="在第 ${m + 1} 小節後面換行（上方的五線譜從下一小節換到新的一行）" aria-label="在第 ${m + 1} 小節後換行"><span class="br-icon" aria-hidden="true">↵</span><span class="br-long">在這小節後換行</span><span class="br-short">換行</span></button>` : ""}
      <div class="staff-row">
        <div class="labels">${labels.join("")}</div>
        <div class="columns">
          ${tracks}
          ${cols}
        </div>
      </div>
    </section>`;
  }
  html += `</div>`;
  if (g.measures < M.MAX_MEASURES) {
    html += '<button type="button" class="add-measure" data-action="add-measure" aria-label="Add measure">+</button>';
  }
  html += `</div><p class="hint">播放列按鈕標示目前模式：「目前：框選循環」時直接點五線譜音符或格子就框選（點起點→點終點）；按它切到「目前：✏️ 編輯音符」後，點五線譜音符或格子選取／增刪、底部 ＋／－ 調長度。點每一拍上方的數字，可以把「這一拍」改成 8 分、16 分、3 連音、6 連音或 8 連音，其他拍維持原來的格子。在 Hi-hat 名字上按左鍵、右鍵或長按，都會打開同一個選單：可選音色並填入 4 分／8 分／16 分（對得到的拍才會填；3／6 連音拍只填得上的位置，填不上就略過）。每一格上方的空格可以打歌詞，也可以按「貼整句歌詞」一次貼上整句、自動對到拍點。混合 12 是整首共用的密格子；左邊「Double shuffle」一鍵填 1、3、4、6 點。編輯模式點已有音符（五線譜或格子都可以），底部會出現 ＋／－ 調整音符長度（再點同一顆刪除）；點五線譜空位置會加上那一排的音。只練一段：框選模式直接點音符或格子（點起點→點終點，藍框顯示範圍），只循環播框內。上方「🎤 人聲」開啟後五線譜照常顯示，只隱藏 Hi-hat、小鼓、大鼓三排格子，留一排拍點圓圈加歌詞：點圓圈標記要唱的位置，五線譜同一拍位會同步出現音符、歌詞在音符下方，圓圈上方打歌詞，播放只出拍點聲、不放鼓，音色可選人聲數拍／鋼琴／木魚／節拍音；關閉恢復三排格子與鼓聲。</p><p class="voice-hint">切到「目前：✏️ 標記拍點」後，點圓圈或五線譜位置標記要唱的拍點，再點一次取消；標記會同步出現在上方五線譜的音符位置，歌詞在音符下方。歌詞打在圓圈上方的空格，或按「貼整句歌詞」自動對到標記的拍點。按播放只出拍點聲、不放鼓，標記的地方會比較大聲。要只循環一段：直接點拍點圓圈或上方五線譜音符就框選（第1步點起點、第2步點終點，藍框顯示範圍），完成會顯示已框幾拍；要標記拍點先按播放列模式按鈕切到「目前：✏️ 標記拍點」。</p>`;
  $("grid").innerHTML = html;
  paintLoopSel();
  requestAnimationFrame(fitWritingArea);
}

// ---- 框選循環（2026-12-22 新增）：框哪一段就只循環哪一段，可以只框兩拍、跨小節任意起訖 ----
// 框選範圍以拍位（四分音符為單位）記錄，起訖精確到格；未框選時維持原本整段循環。
// 照線上版預設直接點選起訖（不用先按按鈕）：點第一個音符／格子記起點，
// 再點最後一個就完成，第二點在第一點之前自動交換。拖曳框選保留為次要方式，
// 但移動距離小於門檻的短點一律判定為點選起／訖，永遠不會只選一個音符就結束。
const LOOP_TAP_MAX_PX = 18;
let loopDrag = null;
// 已點的第一點（一個格子／音符的範圍 { startQ, endQ }）；譜面與格子共用，
// 所以起點點譜面、終點點格子（或反過來）也能完成。
let loopPending = null;
let loopSuppressClickUntil = 0;
// 只擋剛框選那一下尾隨的 click（起訖格），其他格子馬上點照常標記／寫音符，不被 600ms 窗口吃掉。
let loopSuppressCols = null;
let sheetDrag = null;

function slotBaseQuarters(g, index) {
  const tpb = M.storedTicksPerBeat(g);
  const npm = tpb * g.top;
  const beatDur = 4 / g.bottom;
  const measure = Math.floor(index / npm);
  const local = index - measure * npm;
  const beat = Math.floor(local / tpb);
  const tick = ((local % tpb) + tpb) % tpb;
  return (measure * g.top + beat) * beatDur + (tick / tpb) * beatDur;
}

function normalizedLoopSel(g = state.groove) {
  if (!state.loopSel) return null;
  const total = g.measures * g.top * (4 / g.bottom);
  const startQ = Math.max(0, Math.min(total, state.loopSel.startQ));
  const endQ = Math.max(0, Math.min(total, state.loopSel.endQ));
  if (!(endQ > startQ + 1e-9)) return null;
  return { startQ, endQ };
}

function loopSelFromCols(a, b) {
  const g = state.groove;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return {
    startQ: slotBaseQuarters(g, lo),
    endQ: slotBaseQuarters(g, hi) + M.cellDurationQuarters(g, hi),
  };
}

function loopPosLabel(g, q) {
  const total = g.measures * g.top * (4 / g.bottom);
  if (q >= total - 1e-9) return `第 ${g.measures} 小節結束`;
  const beatDur = 4 / g.bottom;
  const barQ = g.top * beatDur;
  const m = Math.floor(q / barQ + 1e-9);
  const inBar = q - m * barQ;
  const b = Math.min(g.top - 1, Math.floor(inBar / beatDur + 1e-9));
  const frac = (inBar - b * beatDur) / beatDur;
  if (frac < 1e-6 || frac > 1 - 1e-6) return `第 ${m + 1} 小節第 ${b + 1} 拍`;
  const cells = M.cellsPerBeat(g, m, b);
  const cell = Math.round(frac * cells) + 1;
  if (cell > cells) return `第 ${m + 1} 小節第 ${b + 2} 拍`;
  return `第 ${m + 1} 小節第 ${b + 1} 拍第 ${cell} 格`;
}

function loopSelUnion(a, b) {
  if (!a) return b;
  if (!b) return a;
  return { startQ: Math.min(a.startQ, b.startQ), endQ: Math.max(a.endQ, b.endQ) };
}

function loopBeatsText(sel) {
  const g = state.groove;
  const beats = (sel.endQ - sel.startQ) / (4 / g.bottom);
  return String(Math.round(beats * 100) / 100);
}

// 終點顯示「最後包含的那一格」，不是範圍結束後的那一拍，免得框兩拍看起來像框到第三拍。
function loopEndLabel(sel) {
  const g = state.groove;
  const bounds = loopBoundaries().filter((q) => q < sel.endQ - 1e-9);
  const last = bounds.length ? bounds[bounds.length - 1] : sel.startQ;
  return loopPosLabel(g, Math.max(sel.startQ, last));
}

function loopSelLabel(sel) {
  const g = state.groove;
  return `已框選 ${loopBeatsText(sel)} 拍（${loopPosLabel(g, sel.startQ)} → ${loopEndLabel(sel)}）`;
}

function paintLoopSel(previewSel) {
  holdPageScroll(); // 20261223j：框選列出現／消失時不讓下方格子上下跳
  const g = state.groove;
  // 已點起點、還沒點終點時，預設就畫起點那一格（旗標），重畫譜面／格子也不會消失。
  const sel = previewSel !== undefined ? previewSel : loopPending || normalizedLoopSel(g);
  const grid = $("grid");
  if (grid) {
    grid.classList.toggle("loop-selecting", !!loopPending);
    grid.classList.toggle("loop-armed", state.loopSelecting || !!loopPending);
    const cols = [...grid.querySelectorAll(".col")];
    let first = null;
    let last = null;
    let pendingCol = null;
    for (const col of cols) {
      const q = slotBaseQuarters(g, Number(col.dataset.col));
      const inside = !!sel && q >= sel.startQ - 1e-9 && q < sel.endQ - 1e-9;
      col.classList.toggle("loop-sel", inside);
      col.classList.toggle("loop-out", !!sel && !inside);
      col.classList.remove("loop-sel-start", "loop-sel-end", "loop-pending");
      if (inside) {
        if (!first) first = col;
        last = col;
      }
      if (loopPending && !pendingCol && q >= loopPending.startQ - 1e-9 && q < loopPending.endQ - 1e-9) {
        pendingCol = col;
      }
    }
    if (first) first.classList.add("loop-sel-start");
    if (last) last.classList.add("loop-sel-end");
    if (pendingCol) pendingCol.classList.add("loop-pending");
  }
  const btn = $("loopSelBtn");
  if (btn) {
    btn.classList.toggle("on", !state.loopSelecting);
    btn.classList.toggle("selecting", state.loopSelecting);
    btn.setAttribute("aria-pressed", state.loopSelecting ? "false" : "true");
    // 按鈕直接標示「目前模式」，不是要切去的模式，免得搞混現在點下去是選取還是編輯。
    btn.textContent = state.loopSelecting
      ? "目前：框選循環"
      : voiceMode ? "目前：✏️ 標記拍點" : "目前：✏️ 編輯音符";
    btn.title = state.loopSelecting
      ? voiceMode
        ? "目前是框選循環：直接點拍點圓圈或五線譜音符，點起點→點終點。按這裡切到標記拍點"
        : "目前是框選循環：直接點五線譜音符或格子，點起點→點終點。按這裡切到編輯音符"
      : voiceMode
        ? "目前是標記拍點：點圓圈或五線譜位置標記／取消拍點。按這裡切回框選循環"
        : "目前是編輯音符：點五線譜音符或格子選取／增刪，底部 ＋／－ 調長度。按這裡切回框選循環";
  }
  const sheetWrap = $("sheetWrap");
  if (sheetWrap) sheetWrap.classList.toggle("loop-selecting", !!loopPending);
  document.documentElement.classList.toggle("loop-armed", state.loopSelecting || !!loopPending);
  document.documentElement.classList.toggle("voice-marking", !!voiceMode && !state.loopSelecting);
  const sheetHint = $("sheetLoopHint");
  if (sheetHint) {
    // 20261223d：GP8 編輯模式（非框選循環、非 Vocal 標記）不顯示橘色提示條，避免壓住五線譜
    sheetHint.hidden = true; // 20261223f：未框選前的說明整條不顯示，避免把五線譜往下擠
    sheetHint.classList.toggle("edit-hint", !state.loopSelecting && !loopPending);
    sheetHint.textContent = loopPending
      ? voiceMode ? "第2步：點終點" : "第2步：點最後一個音符"
      : state.loopSelecting
        ? "框選中：第1步點起點"
        : voiceMode
          ? "✏️ 標記中：點五線譜或圓圈標記／取消"
          : "✏️ GP8 編輯：單點選取、上下左右鍵移動、Enter 輸入、Del 刪拍位";
  }
  const bar = $("loopSelBar");
  if (bar) {
    // 20261223f：框選列只在「已完成框選」或 Vocal 模式（要選拍點音色）時出現，框選前／第2步不佔空間
    bar.hidden = !((sel && !loopPending && !previewSel) || voiceMode);
    bar.classList.toggle("selecting", !!loopPending);
    const text = $("loopSelText");
    if (text) {
      // 20261223f：只留極簡「已框 X 拍」
      text.textContent = sel && !loopPending ? "已框 " + loopBeatsText(sel) + " 拍" : "";
    }
    const vocalWrap = $("vocalSoundWrap");
    if (vocalWrap) {
      vocalWrap.hidden = !voiceMode;
      paintVocalMelody();
      const selEl = $("vocalSound");
      if (selEl && selEl.value !== vocalBeatSound()) selEl.value = vocalBeatSound();
    }
    const clearBtn = $("loopSelClear");
    if (clearBtn) clearBtn.hidden = !(sel && !loopPending);
    const cancelBtn = $("loopSelCancel");
    if (cancelBtn) cancelBtn.hidden = !loopPending;
    // 提示列出現時先藏「第 N 小節」浮標，兩者都黏在播放列下方會互相蓋住文字。
    document.documentElement.classList.toggle("loop-bar-open", !bar.hidden);
  }
  // 譜面上同步畫藍色範圍；拖曳中用拖曳開始時量好的座標，避免邊拖邊重量測。
  try {
    const dragging = sheetDrag && sheetDrag.active;
    const same = dragging && sheetDrag.origin && sheetDrag.origin.svg === $("sheet").querySelector("svg");
    const stale = same && sheetDrag.origin && Math.abs(sheetDragOrigin().x - sheetDrag.origin.x) + Math.abs(sheetDragOrigin().y - sheetDrag.origin.y) > 0.5;
    paintSheetLoopSel(sel, dragging && (!sheetDrag.origin || (same && !stale)) ? sheetDrag.anchors : null);
  } catch { /* 譜面還沒畫好時先跳過，畫好會再補 */ }
}

// 20261229R26：鼓譜與 Vocal 分別記住使用者選的編輯／框選模式，不放進分享網址。
const EDIT_MODES_KEY = "drumgrid-edit-modes";
const editModes = { drum: null, vocal: null };
try {
  const saved = JSON.parse(localStorage.getItem(EDIT_MODES_KEY) || "null");
  if (saved && typeof saved === "object") {
    if (typeof saved.drum === "boolean") editModes.drum = saved.drum;
    if (typeof saved.vocal === "boolean") editModes.vocal = saved.vocal;
  }
} catch { /* private mode */ }

function saveEditModes() {
  try { localStorage.setItem(EDIT_MODES_KEY, JSON.stringify(editModes)); } catch { /* private mode */ }
}

function prepareRestoredEditing() {
  if (state.loopSelecting) return;
  if (voiceMode) {
    if (state.loopSel) state.loopSel = null;
  } else if (!state.groove.viewMode) {
    if (!M.gpHasAny(state.groove)) commit(M.ensureGpMeasures(state.groove), { history: false });
    if (!state.gpSel && state.groove.gpMeasures && state.groove.gpMeasures[0] && state.groove.gpMeasures[0].length) {
      state.gpSel = { anchor: { m: 0, b: 0 }, focus: { m: 0, b: 0 } };
    }
  }
}

function setLoopSelecting(on) {
  if (sheetDrag) cancelSheetDrag(false);
  state.loopSelecting = on;
  editModes[voiceMode ? "vocal" : "drum"] = !!on;
  saveEditModes();
  loopPending = null;
  loopDrag = null;
  if (!on && voiceMode) {
    // 20261223c：切到「標記拍點」時自動取消既有循環框選，避免藍框殘留干擾
    if (state.loopSel) {
      state.loopSel = null;
      if (transport.playing) {
        transport.retime();
        lastFrame = null;
      }
    }
  }
  if (!on && !voiceMode && !state.groove.viewMode) {
    if (!M.gpHasAny(state.groove)) {
      const next = M.ensureGpMeasures(state.groove);
      commit(next, { history: false });
    }
    if (!state.gpSel && state.groove.gpMeasures && state.groove.gpMeasures[0] && state.groove.gpMeasures[0].length) {
      state.gpSel = { anchor: { m: 0, b: 0 }, focus: { m: 0, b: 0 } };
    }
  } else if (on) {
    state.gpSel = null;
    state.noteSel = null;
  }
  paintLoopSel();
  paintNoteLenBar();
  toast(
    on
      ? voiceMode
        ? "框選循環：直接點拍點圓圈或五線譜音符，點起點→點終點"
        : "框選循環：直接點五線譜音符或格子，點起點→點終點"
      : voiceMode
        ? "已切到標記拍點"
        : "✏️ GP8 編輯模式：單點選取拍位與鼓位、上下左右鍵移動、Enter 輸入／切換音符、Delete 刪除",
    3400
  );
}

function cancelLoopPending() {
  loopPending = null;
  loopDrag = null;
  paintLoopSel();
}

function applyLoopSel(sel, silent) {
  state.loopSel = sel;
  if (!applyingLabelLoop) labelLoopAnchor = null;
  loopPending = null;
  loopDrag = null;
  paintLoopSel();
  // 播放中改框選：馬上用新範圍重排這一圈（相對位置不變），MP3 跟著跳到對應位置。
  if (transport.playing) {
    transport.retime();
    lastFrame = null;
    mp3ForceSeek = true;
  }
  // 20261223f：框選完成時上方框選列已顯示狀態，不再彈黑框 toast 蓋住五線譜；清除時只給短提示
  if (!sel) { if (!silent) toast("已清除框選", 1400); }
  else { const t = $("toast"); if (t) { clearTimeout(toast._t); t.hidden = true; } } // 20261223f：框選完成就收掉「起點已標記」提示
  if (sel) touchFocusLoop();
  try { paintGridFold(); } catch { /* ignore */ } // 20261223f：更新框選列「編輯格子」鈕
}

// 點選起訖：第一點只記起點（旗標＋提示變第2步），第二點才完成。
// range 是一個格子／音符的範圍；第二點在第一點之前時 union 自動交換起訖。
function loopTapRange(range) {
  if (!range) return;
  loopSuppressClickUntil = Date.now() + 600;
  loopSuppressCols = null;
  if (loopPending) {
    applyLoopSel(loopSelUnion(loopPending, range));
    return;
  }
  loopPending = range;
  paintLoopSel(range);
  toast(voiceMode ? "起點已標記，再點終點" : "起點已標記，再點終點", 1600); // 20261223f：縮短提示
}

function bindLoopSelect() {
  const grid = $("grid");
  if (!grid) return;
  const colOf = (target) => {
    const col = target && target.closest ? target.closest(".col") : null;
    return col && grid.contains(col) ? col : null;
  };
  const colAt = (x, y) => colOf(document.elementFromPoint(x, y));
  // 歌詞欄、拍號數字、樂器名字等舊功能照常可用，不當框選起點；格子圓圈與欄位空白才框選。
  // Vocal 模式的拍點圓圈（.voice-dot）跟鼓格子一樣可點起訖、可拖框，不能被 button 排除掉，
  // 否則Vocal 模式只能靠 click、拖框完全沒反應，手機上等於不能框。
  const excluded = (target) =>
    target && target.closest && target.closest("input, select, textarea, a, [data-label], button:not(.cell):not(.voice-dot)");
  const armed = () => state.loopSelecting || !!loopPending;

  // pointer 與 touch 是同一次手指拖曳的兩條事件流，必須共用同一個 loopDrag 互相接力：
  // 手機上 pointermove 常被瀏覽器捲動手勢吃掉（pointercancel），這時 touchmove 要能繼續
  // 更新終點；反過來 touch 被取消時 pointermove 也要能接手。舊版「先到者接管、另一條全丟」
  // 正是手機拖框永遠停在第一格的原因。
  const idKey = (source) => (source === "pointer" ? "pointerId" : "touchId");
  const adoptId = (source, id) => {
    // 第二條事件流登記進同一次拖曳（或它的 start 漏接時由 move 補登記）。
    if (!loopDrag) return false;
    const key = idKey(source);
    if (loopDrag[key] === id) return true;
    if (loopDrag[key] != null) return false; // 已有別的手指，不劫持
    if (Date.now() - loopDrag.startedAt > 2000) return false;
    loopDrag[key] = id;
    if (source === "pointer") {
      try { grid.setPointerCapture(id); } catch { /* 不支援就靠 window 監聽 */ }
    }
    return true;
  };
  const startAt = (source, id, col, event, point) => {
    // Vocal 模式拍點圓圈走跟格子同一條點選路徑（線上版已驗證），不另開事件流。
    if (!armed() || !col) return;
    if (event && event.target && excluded(event.target)) return;
    if (event && event.pointerType === "mouse" && event.button !== 0) return;
    // 不在按下時擋捲動：短點是框選起／訖，上下滑是正常捲頁，橫向拖才是拖曳框選。
    if (event && event.pointerType === "mouse") event.preventDefault();
    if (loopDrag) {
      if (adoptId(source, id)) return; // 同一次拖曳的第二條事件流，只登記不重開
      // 上一次按壓已被瀏覽器取消、只剩收尾計時器：先把那一下結算（短點記起點），
      // 不要讓它把這一下新點選吃掉。結算後若已完成框選，這一下就不算。
      if (loopDrag.cancelTimer) {
        const hadPending = !!loopPending;
        finalizeAt(true);
        if (hadPending && !loopPending) return;
      } else if (source === "pointer") {
        // 主 pointer 重新按下代表上一次已死（沒收到結束事件），清掉重開，不要卡死。
        loopDrag = null;
      } else {
        return; // 第二根手指，不干擾進行中的點選／拖曳
      }
    }
    const index = Number(col.dataset.col);
    loopDrag = {
      anchor: index, current: index, movedPx: 0,
      startX: point ? point.clientX : 0,
      startY: point ? point.clientY : 0,
      pointerId: source === "pointer" ? id : null,
      touchId: source === "touch" ? id : null,
      pointerType: event && event.pointerType ? event.pointerType : source === "touch" ? "touch" : "",
      lastX: point ? point.clientX : 0,
      lastY: point ? point.clientY : 0,
      dragActive: false,
      startedAt: Date.now(), cancelTimer: null,
    };
    if (source === "pointer") {
      try { grid.setPointerCapture(id); } catch { /* 不支援就靠 window 監聽 */ }
    }
    // 按下先預覽：還沒點起點就亮這一格；已點起點就亮起點到這一格的整段。
    paintLoopSel(loopSelUnion(loopPending, loopSelFromCols(index, index)));
  };
  const moveAt = (source, id, x, y, event) => {
    if (!loopDrag) return;
    if (!adoptId(source, id)) return;
    clearTimeout(loopDrag.cancelTimer); // 另一條事件流還活著，取消剛才的收尾排程
    loopDrag.cancelTimer = null;
    loopDrag.lastX = x;
    loopDrag.lastY = y;
    loopDrag.movedPx = Math.max(loopDrag.movedPx, Math.hypot(x - loopDrag.startX, y - loopDrag.startY));
    if (!loopDrag.dragActive && loopDrag.movedPx >= LOOP_TAP_MAX_PX) {
      const dx = Math.abs(x - loopDrag.startX);
      const dy = Math.abs(y - loopDrag.startY);
      if (loopDrag.pointerType !== "mouse" && dy > dx) {
        // 上下滑是捲頁，不是框選：放掉這一下，畫面恢復原框選。
        loopDrag = null;
        paintLoopSel();
        return;
      }
      loopDrag.dragActive = true;
    }
    if (loopDrag.dragActive && event) event.preventDefault();
    const col = colAt(x, y);
    if (!col) return;
    const index = Number(col.dataset.col);
    if (index !== loopDrag.current) {
      loopDrag.current = index;
      paintLoopSel(loopSelUnion(loopPending, loopSelFromCols(loopDrag.anchor, index)));
    }
  };
  const finalizeAt = (cancelled) => {
    if (!loopDrag) return;
    clearTimeout(loopDrag.cancelTimer);
    const { anchor, current, movedPx, dragActive } = loopDrag;
    const verticalScroll =
      loopDrag.pointerType !== "mouse" &&
      movedPx >= LOOP_TAP_MAX_PX &&
      Math.abs(loopDrag.lastY - loopDrag.startY) > Math.abs(loopDrag.lastX - loopDrag.startX);
    loopDrag = null;
    if (verticalScroll || state.suppressClick) {
      // 捲頁或長按選單已開啟：這一下不算框選，恢復原畫面。
      paintLoopSel();
      return;
    }
    loopSuppressClickUntil = Date.now() + 600;
    if (dragActive && movedPx >= LOOP_TAP_MAX_PX && current !== anchor) {
      // 真的拖曳（移動夠遠又跨格）才用拖曳範圍完成；被取消時也照樣套用。
      applyLoopSel(loopSelUnion(loopPending, loopSelFromCols(anchor, current)));
    } else {
      // 短點一律是點選起／訖：第一下記起點、第二下完成，永遠不只選一格就結束。
      // 就算這一一下被瀏覽器取消（cancelled），在框選模式裡也照點選結算，不讓點選被吃掉。
      loopTapRange(loopSelFromCols(anchor, anchor));
    }
    loopSuppressCols = new Set([anchor, current]);
  };
  const finishAt = (source, id, x, y, event, cancelled) => {
    if (!loopDrag || !adoptId(source, id)) return;
    if (event && loopDrag.dragActive) event.preventDefault();
    // 放開位置就是最終終點：就算中途 move 全被吃掉，也用放開座標把範圍補齊。
    if (x != null && y != null && !(cancelled && x === 0 && y === 0)) {
      loopDrag.lastX = x;
      loopDrag.lastY = y;
      loopDrag.movedPx = Math.max(
        loopDrag.movedPx,
        Math.hypot(x - loopDrag.startX, y - loopDrag.startY)
      );
      if (loopDrag.movedPx >= LOOP_TAP_MAX_PX && Math.abs(x - loopDrag.startX) >= Math.abs(y - loopDrag.startY)) {
        loopDrag.dragActive = true;
      }
      const col = colAt(x, y);
      if (col) loopDrag.current = Number(col.dataset.col);
    }
    if (cancelled && loopDrag.pointerType !== "mouse") {
      // 一條事件流被瀏覽器取消不代表手指放開了：先等另一條流接手，
      // 800ms 內都沒動靜才用目前範圍收尾，不把拖曳整段丟掉。
      clearTimeout(loopDrag.cancelTimer);
      const drag = loopDrag;
      drag.cancelTimer = setTimeout(() => { if (loopDrag === drag) finalizeAt(true); }, 800);
      return;
    }
    finalizeAt(cancelled);
  };

  grid.addEventListener("pointerdown", (event) => {
    if (!armed()) return;
    if (!event.isPrimary) return;
    startAt("pointer", event.pointerId, colOf(event.target), event, event);
  }, true);
  const onPointerMove = (event) => moveAt("pointer", event.pointerId, event.clientX, event.clientY, event);
  const onPointerUp = (event) => finishAt("pointer", event.pointerId, event.clientX, event.clientY, event, false);
  const onPointerCancel = (event) => finishAt("pointer", event.pointerId, event.clientX, event.clientY, event, true);
  grid.addEventListener("pointermove", onPointerMove, true);
  grid.addEventListener("pointerup", onPointerUp, true);
  grid.addEventListener("pointercancel", onPointerCancel, true);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerCancel);

  // 手機 touch：框選模式下 touchstart 就 preventDefault，格子區不會被捲動吃掉。
  const touchOf = (event, id) => {
    const list = event.changedTouches || [];
    for (let i = 0; i < list.length; i++) if (list[i].identifier === id) return list[i];
    return null;
  };
  grid.addEventListener("touchstart", (event) => {
    if (!armed()) return;
    const touch = event.changedTouches && event.changedTouches[0];
    if (!touch) return;
    startAt("touch", touch.identifier, colOf(event.target), event, touch);
  }, { passive: false, capture: true });
  const dragTouch = (event) => {
    if (!loopDrag) return null;
    // 已登記就找那根手指；還沒登記（touchstart 漏接）就用這次事件的第一根手指補登記。
    return (loopDrag.touchId != null && touchOf(event, loopDrag.touchId))
      || (event.changedTouches && event.changedTouches[0])
      || null;
  };
  const onTouchMove = (event) => {
    if (!loopDrag) return;
    if (loopDrag.dragActive) event.preventDefault();
    const touch = dragTouch(event);
    if (touch) moveAt("touch", touch.identifier, touch.clientX, touch.clientY, event);
  };
  grid.addEventListener("touchmove", onTouchMove, { passive: false, capture: true });
  // 保險：手指滑出格子區，window 也要收得到 touchmove／touchend 繼續更新終點。
  window.addEventListener("touchmove", onTouchMove, { passive: false });
  const onTouchEnd = (cancelled) => (event) => {
    if (!loopDrag) return;
    const touch = dragTouch(event);
    if (touch) finishAt("touch", touch.identifier, touch.clientX, touch.clientY, event, cancelled);
  };
  grid.addEventListener("touchend", onTouchEnd(false), { passive: false, capture: true });
  grid.addEventListener("touchcancel", onTouchEnd(true), { passive: false, capture: true });
  window.addEventListener("touchend", onTouchEnd(false), { passive: false });
  window.addEventListener("touchcancel", onTouchEnd(true), { passive: false });

  // 框選的點按不能順便開關音符或打開拍號選單；完成框選後緊跟著的那一下 click 也要擋掉。
  grid.addEventListener("click", (event) => {
    const col = colOf(event.target);
    if (!col) return;
    // 人聲框選的點按已由 pointer／touch 結算；尾隨 click 只擋下，不可再算一下
    // （否則會變成標記拍點或把起點當終點完成）。鍵盤 Enter 的 click（detail 0）才算點選。
    if (voiceMode && armed()) {
      event.preventDefault();
      event.stopPropagation();
      if (event.detail === 0) loopTapRange(loopSelFromCols(Number(col.dataset.col), Number(col.dataset.col)));
      return;
    }
    if (excluded(event.target)) return;
    if (Date.now() < loopSuppressClickUntil && loopSuppressCols && loopSuppressCols.has(Number(col.dataset.col))) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
}


// ---- 五線譜框選（2026-12-22 新增）：點選起訖為主、拖藍框為次 ----
// 對位方式：解析畫譜用的 ABC 文字，得到每個音符／休止符的起點拍位與長度，再依聲部＋小節
// 與譜面上 abcjs 畫出的音符元素逐一對應，量出每個音符的實際 x 座標當錨點。
// 點選／拖框的起訖點用錨點內插換算成拍位、吸附到格子邊界，所以起訖精確到格，可只框兩拍、跨小節、跨行。
// 選好的範圍走既有 applyLoopSel：鼓點、節拍器、MP3 同步都只播框內（buildLoop／mp3 已處理）。
// 操作：按播放列大按鈕進框選模式後，點第一個音符記起點、再點最後一個完成（主要方式）；
// 按住拖曳藍框也可以（次要），短點永遠判定為點選，不會只選一個音符就結束。
// 手機用 touch 事件 preventDefault ＋ touch-action:none 雙重擋捲動（iOS 只靠後者擋不住），
// pointer 與 touch 兩條事件流共用同一次按壓互相接力（見 bindSheetLoopSelect）。
// 沒進模式時滑鼠可直接拖、手指滑動維持正常捲頁。

function parseAbcTokens() {
  const g = state.groove;
  const text = $("abc") ? $("abc").value : "";
  if (!text) return null;
  const unitMatch = /^L:\s*1\/(\d+)/m.exec(text);
  const unit = unitMatch ? Number(unitMatch[1]) : 16;
  const quartersPerUnit = 4 / unit;
  const barQ = g.top * (4 / g.bottom);
  const voiceIndex = new Map();
  const bodies = new Map();
  let currentVoice = null;
  const ensureVoice = (id) => {
    if (!voiceIndex.has(id)) {
      voiceIndex.set(id, voiceIndex.size);
      bodies.set(id, []);
    }
    return id;
  };
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("%%")) continue;
    const voiceDef = /^V:([^\s]+)/.exec(line);
    if (voiceDef) {
      currentVoice = ensureVoice(voiceDef[1]);
      continue;
    }
    const inline = /^\[V:([^\]]+)\]\s*(.*)$/.exec(line);
    if (inline) {
      ensureVoice(inline[1]);
      bodies.get(inline[1]).push(inline[2]);
      continue;
    }
    if (/^[A-Za-z]:/.test(line)) continue;
    if (currentVoice != null) bodies.get(currentVoice).push(line);
  }
  const tokens = [];
  for (const [id, parts] of bodies) {
    const voice = voiceIndex.get(id);
    const body = parts.join("\n");
    let measure = 0;
    let qInMeasure = 0;
    let tuplet = null;
    let i = 0;
    while (i < body.length) {
      const ch = body[i];
      if (ch === "|") {
        measure += 1;
        qInMeasure = 0;
        tuplet = null;
        i += 1;
        continue;
      }
      if (ch === '"') {
        const end = body.indexOf('"', i + 1);
        i = end < 0 ? body.length : end + 1;
        continue;
      }
      if (ch === "!") {
        const end = body.indexOf("!", i + 1);
        i = end < 0 ? body.length : end + 1;
        continue;
      }
      if (ch === "{") {
        const end = body.indexOf("}", i + 1);
        i = end < 0 ? body.length : end + 1;
        continue;
      }
      if (ch === "(") {
        const m = /^\((\d+)(?::(\d+))?(?::(\d+))?/.exec(body.slice(i));
        if (m) {
          const p = Number(m[1]);
          const q = m[2] ? Number(m[2]) : p === 3 ? 2 : p === 6 ? 4 : p - 1;
          const n = m[3] ? Number(m[3]) : p;
          tuplet = { factor: q / p, remaining: n };
          i += m[0].length;
        } else i += 1;
        continue;
      }
      let rest = null;
      let hidden = false;
      let wholeBar = false;
      if (ch === "[") {
        const end = body.indexOf("]", i + 1);
        if (end < 0) break;
        i = end + 1;
      } else if (ch === "z" || ch === "x" || ch === "Z" || ch === "X") {
        rest = true;
        hidden = ch === "x" || ch === "X";
        wholeBar = ch === "Z" || ch === "X";
        i += 1;
      } else if (/[A-Ga-g]/.test(ch) || ch === "^" || ch === "_" || ch === "=") {
        rest = false;
        while (i < body.length && (body[i] === "^" || body[i] === "_" || body[i] === "=")) i += 1;
        if (i < body.length && /[A-Ga-g]/.test(body[i])) i += 1;
        while (i < body.length && (body[i] === "'" || body[i] === ",")) i += 1;
      } else {
        i += 1;
        continue;
      }
      const lenMatch = /^(\d+)?(?:\/(\d*)?)?/.exec(body.slice(i));
      let mult = 1;
      if (lenMatch && lenMatch[0]) {
        const num = lenMatch[1] ? Number(lenMatch[1]) : 1;
        const den = lenMatch[0].includes("/") ? (lenMatch[2] ? Number(lenMatch[2]) : 2) : 1;
        mult = num / den;
        i += lenMatch[0].length;
      }
      let dots = 0;
      while (body[i] === ".") { dots += 1; i += 1; }
      if (dots) mult *= 2 - Math.pow(0.5, dots);
      let dur = wholeBar ? barQ * mult : quartersPerUnit * mult;
      if (tuplet && tuplet.remaining > 0) {
        dur *= tuplet.factor;
        tuplet.remaining -= 1;
        if (tuplet.remaining <= 0) tuplet = null;
      }
      if (measure < g.measures) {
        tokens.push({
          voice,
          measure,
          q: measure * barQ + qInMeasure,
          dur,
          rest: !!rest,
          hidden,
        });
      }
      qInMeasure += dur;
    }
  }
  return tokens.length ? { tokens, barQ } : null;
}

function sheetAnchorX(el) {
  const heads = [...el.querySelectorAll(".abcjs-notehead")];
  if (heads.length) {
    let left = Infinity;
    let right = -Infinity;
    for (const head of heads) {
      const r = head.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      left = Math.min(left, r.left);
      right = Math.max(right, r.right);
    }
    if (Number.isFinite(left)) return (left + right) / 2;
  }
  const glyph = [...el.querySelectorAll("path, ellipse")].find(
    (node) => !node.closest(".abcjs-annotation, .abcjs-decoration")
  );
  const rect = (glyph || el).getBoundingClientRect();
  if (!rect.width && !rect.height) {
    const own = el.getBoundingClientRect();
    return own.left || null;
  }
  return rect.left + rect.width / 2;
}

function loopBoundaries() {
  const g = state.groove;
  const bounds = [];
  M.forEachVisible(g, (index) => bounds.push(slotBaseQuarters(g, index)));
  bounds.push(g.measures * g.top * (4 / g.bottom));
  return bounds.sort((a, b) => a - b);
}

function buildSheetAnchors() {
  const sheet = $("sheet");
  if (!sheet || state.perm.kind !== "none" || state.abcDirty || printing) return null;
  const parsed = parseAbcTokens();
  if (!parsed) return null;
  const wrappers = [...sheet.querySelectorAll(".abcjs-staff-wrapper")];
  if (!wrappers.length) return null;
  const tokenGroups = new Map();
  for (const token of parsed.tokens) {
    const key = `${token.measure}|${token.voice}`;
    if (!tokenGroups.has(key)) tokenGroups.set(key, []);
    tokenGroups.get(key).push(token);
  }
  const elementGroups = new Map();
  wrappers.forEach((wrap, systemIndex) => {
    const els = [...wrap.querySelectorAll("g.abcjs-note, g.abcjs-rest")].filter(
      (el) => !el.classList.contains("abcjs-grace") && !el.closest(".abcjs-grace")
    );
    for (const el of els) {
      const cls = el.getAttribute("class") || "";
      const mm = /(?:^|\s)abcjs-mm(\d+)(?:\s|$)/.exec(cls);
      if (!mm) continue;
      const vv = /(?:^|\s)abcjs-v(\d+)(?:\s|$)/.exec(cls);
      const key = `${Number(mm[1])}|${vv ? Number(vv[1]) : 0}`;
      if (!elementGroups.has(key)) elementGroups.set(key, []);
      elementGroups.get(key).push({ el, systemIndex, measure: Number(mm[1]) });
    }
  });
  const rawBySystem = wrappers.map(() => []);
  const measuresBySystem = wrappers.map(() => new Set());
  let matched = 0;
  let total = 0;
  for (const [key, items] of elementGroups) {
    total += items.length;
    const all = tokenGroups.get(key) || [];
    const visible = all.filter((token) => !token.hidden);
    const tokens = items.length === all.length ? all : items.length === visible.length ? visible : null;
    if (!tokens) continue;
    items.forEach((item, index) => {
      const token = tokens[index];
      const x = sheetAnchorX(item.el);
      if (x == null || !Number.isFinite(x)) return;
      rawBySystem[item.systemIndex].push({ x, q: token.q, spanEnd: token.q + token.dur });
      measuresBySystem[item.systemIndex].add(item.measure);
      matched += 1;
    });
  }
  if (!matched || matched < total * 0.6) return null;
  const systems = [];
  wrappers.forEach((wrap, systemIndex) => {
    const raw = rawBySystem[systemIndex];
    const measures = [...measuresBySystem[systemIndex]];
    if (!raw.length || !measures.length) return;
    const wrapRect = wrap.getBoundingClientRect();
    let staffLeft = wrapRect.left;
    let staffRight = wrapRect.right;
    let staffTop = wrapRect.top;
    let staffBottom = wrapRect.bottom;
    const staffRects = [...wrap.querySelectorAll(".abcjs-staff")]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0);
    if (staffRects.length) {
      staffLeft = Math.min(...staffRects.map((r) => r.left));
      staffRight = Math.max(...staffRects.map((r) => r.right));
      staffTop = Math.min(...staffRects.map((r) => r.top));
      staffBottom = Math.max(...staffRects.map((r) => r.bottom));
    }
    // 同一起點多個聲部合併成一個錨點；spanEnd 取最短的聲部（例如大鼓＋Hi-hat 同拍，以格子為準）。
    const byQ = new Map();
    for (const anchor of raw) {
      const key = Math.round(anchor.q * 1000000);
      const prev = byQ.get(key);
      if (!prev) byQ.set(key, { q: anchor.q, xs: [anchor.x], spanEnd: anchor.spanEnd });
      else {
        prev.xs.push(anchor.x);
        prev.spanEnd = Math.min(prev.spanEnd, anchor.spanEnd);
      }
    }
    const anchors = [...byQ.values()]
      .map((anchor) => {
        const xs = anchor.xs.sort((a, b) => a - b);
        return { q: anchor.q, x: xs[Math.floor(xs.length / 2)], spanEnd: anchor.spanEnd };
      })
      .sort((a, b) => a.q - b.q);
    const minMeasure = Math.min(...measures);
    const maxMeasure = Math.max(...measures);
    const startQ = minMeasure * parsed.barQ;
    const endQ = (maxMeasure + 1) * parsed.barQ;
    // 小節線當額外對位點：空小節、整小節休止符也對得到位置。
    const barXs = [...wrap.querySelectorAll(".abcjs-bar")]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.height > 8)
      .map((r) => r.left + r.width / 2)
      .sort((a, b) => a - b);
    const points = anchors.map((anchor) => ({ q: anchor.q, x: anchor.x }));
    const barCount = maxMeasure - minMeasure + 1;
    if (barXs.length >= barCount) {
      const used = barXs.slice(barXs.length - barCount);
      used.forEach((x, index) => points.push({ q: startQ + (index + 1) * parsed.barQ, x, barline: true }));
    }
    points.sort((a, b) => a.q - b.q || a.x - b.x);
    for (let index = 1; index < points.length; index++) {
      if (points[index].x < points[index - 1].x) points[index].x = points[index - 1].x;
    }
    systems.push({
      index: systemIndex,
      top: wrapRect.top,
      bottom: wrapRect.bottom,
      staffTop,
      staffBottom,
      staffs: staffRects.map((r) => ({ top: r.top, bottom: r.bottom })).sort((a, b) => a.top - b.top),
      left: staffLeft,
      right: staffRight,
      startQ,
      endQ,
      anchors,
      points,
    });
  });
  if (!systems.length) return null;
  return { systems, boundaries: loopBoundaries(), barQ: parsed.barQ };
}

function sheetSystemAt(anchors, y) {
  let best = anchors.systems[0];
  let bestDist = Infinity;
  for (const system of anchors.systems) {
    const center = (system.top + system.bottom) / 2;
    const dist = y < system.top ? system.top - y : y > system.bottom ? y - system.bottom : Math.abs(y - center) * 0.01;
    if (dist < bestDist) {
      bestDist = dist;
      best = system;
    }
  }
  return best;
}

function sheetQAtX(system, x) {
  const points = system.points;
  if (!points.length) return system.startQ;
  const slopeOf = (a, b) => (b.x - a.x > 0.5 ? (b.q - a.q) / (b.x - a.x) : null);
  if (x <= points[0].x) {
    const slope = points.length > 1 ? slopeOf(points[0], points[1]) : null;
    const fallback = (system.endQ - system.startQ) / Math.max(1, system.right - system.left);
    return points[0].q - (points[0].x - x) * (slope != null && slope > 0 ? slope : fallback);
  }
  for (let index = 1; index < points.length; index++) {
    if (x <= points[index].x) {
      const a = points[index - 1];
      const b = points[index];
      if (b.x - a.x < 0.5) return b.q;
      return a.q + ((x - a.x) / (b.x - a.x)) * (b.q - a.q);
    }
  }
  const last = points[points.length - 1];
  const slope = points.length > 1 ? slopeOf(points[points.length - 2], last) : null;
  const fallback = (system.endQ - system.startQ) / Math.max(1, system.right - system.left);
  return last.q + (x - last.x) * (slope != null && slope > 0 ? slope : fallback);
}

function sheetXAtQ(system, q, side) {
  const points = system.points;
  if (!points.length) return system.left;
  if (q <= points[0].q) {
    if (q < points[0].q && points.length > 1 && points[1].q > points[0].q) {
      const slope = (points[1].x - points[0].x) / (points[1].q - points[0].q);
      return Math.max(system.left, points[0].x - (points[0].q - q) * slope);
    }
    return points[0].x;
  }
  for (let index = 1; index < points.length; index++) {
    if (q <= points[index].q) {
      const a = points[index - 1];
      const b = points[index];
      if (b.q - a.q < 1e-9) return side === "end" ? a.x : b.x;
      return a.x + ((q - a.q) / (b.q - a.q)) * (b.x - a.x);
    }
  }
  const last = points[points.length - 1];
  if (q >= system.endQ - 1e-9) return Math.min(system.right, Math.max(last.x, system.right - 2));
  return last.x;
}

function snapLoopBoundary(anchors, q, minQ, maxQ) {
  const clamped = Math.max(minQ, Math.min(maxQ, q));
  let best = clamped;
  let bestDist = Infinity;
  for (const boundary of anchors.boundaries) {
    if (boundary < minQ - 1e-9 || boundary > maxQ + 1e-9) continue;
    const dist = Math.abs(boundary - clamped);
    if (dist < bestDist) {
      bestDist = dist;
      best = boundary;
    }
  }
  return best;
}

// 把譜面上的一個點換算成框選邊界。mode=start 是範圍起點、mode=end 是範圍訖點（不含）。
// 訖點若框到了某個音符／休止符，至少包含到那個音的結尾（例如框住一拍的休止符就選一拍；
// 密集的 16 分音符則一格一格算）。起點吸附到最近的格子邊界，框在音符左邊的空隙就從那個音開始。
function sheetPointBoundary(anchors, point, mode) {
  const system = sheetSystemAt(anchors, point.y);
  const mapped = sheetQAtX(system, point.x);
  let boundary = snapLoopBoundary(anchors, mapped, system.startQ, system.endQ);
  if (mode === "end") {
    const included = system.anchors.filter((anchor) => anchor.x <= point.x + 2);
    const last = included[included.length - 1];
    if (last && boundary <= last.spanEnd + 1e-9) {
      boundary = Math.max(boundary, snapLoopBoundary(anchors, last.spanEnd, system.startQ, system.endQ));
    }
    if (boundary <= system.startQ + 1e-9) {
      const next = anchors.boundaries.find((value) => value > boundary + 1e-9);
      if (next != null) boundary = Math.min(system.endQ, next);
    }
  } else if (boundary >= system.endQ - 1e-9) {
    const prev = [...anchors.boundaries].reverse().find((value) => value < boundary - 1e-9);
    if (prev != null) boundary = Math.max(system.startQ, prev);
  }
  return { q: boundary, system };
}

function sheetSelectionFromPoints(anchors, a, b) {
  const systemA = sheetSystemAt(anchors, a.y);
  const systemB = sheetSystemAt(anchors, b.y);
  const aFirst = systemA.index < systemB.index || (systemA.index === systemB.index && a.x <= b.x);
  const first = aFirst ? a : b;
  const second = aFirst ? b : a;
  const startQ = sheetPointBoundary(anchors, first, "start").q;
  let endQ = sheetPointBoundary(anchors, second, "end").q;
  if (!(endQ > startQ + 1e-9)) {
    const next = anchors.boundaries.find((value) => value > startQ + 1e-9);
    endQ = next != null ? next : startQ;
  }
  if (!(endQ > startQ + 1e-9)) return null;
  return { startQ, endQ };
}

function sheetLoopOverlay() {
  const sheet = $("sheet");
  if (!sheet) return null;
  let overlay = $("sheetLoopOverlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "sheetLoopOverlay";
    overlay.className = "noprint";
    overlay.setAttribute("aria-hidden", "true");
    sheet.appendChild(overlay);
  }
  return overlay;
}

let lastSheetSelKey = "";
function paintSheetLoopSel(sel, anchorsOverride, force = false) {
  const overlay = sheetLoopOverlay();
  if (!overlay) return;
  const pendingKey = loopPending ? `|p${loopPending.startQ}` : "";
  const key = sel && state.perm.kind === "none" && !printing ? `${sel.startQ}|${sel.endQ}${pendingKey}` : "";
  // 範圍沒變就不重量測譜面（格子編輯時 paintLoopSel 會常被呼叫）；譜面重畫時由 renderNotation 強制補畫。
  if (!force && key === lastSheetSelKey && (key === "" || overlay.querySelector(".sheet-loop-seg"))) return;
  lastSheetSelKey = key;
  const rectEl = overlay.querySelector(".sheet-loop-rect");
  overlay.querySelectorAll(".sheet-loop-seg").forEach((el) => el.remove());
  if (!sel || printing || state.perm.kind !== "none") return;
  const anchors = anchorsOverride || buildSheetAnchors() || fallbackSheetAnchors();
  if (!anchors) return;
  const sheet = $("sheet");
  const sheetRect = sheet.getBoundingClientRect();
  for (const system of anchors.systems) {
    if (sel.endQ <= system.startQ + 1e-9 || sel.startQ >= system.endQ - 1e-9) continue;
    const segStartQ = Math.max(sel.startQ, system.startQ);
    const segEndQ = Math.min(sel.endQ, system.endQ);
    let left = sheetXAtQ(system, segStartQ, "start") - 12;
    let right = sheetXAtQ(system, segEndQ, "end");
    right += segEndQ >= system.endQ - 1e-9 ? 2 : -7;
    left = Math.max(system.left - 2, left);
    right = Math.min(system.right + 2, Math.max(left + 14, right));
    const seg = document.createElement("div");
    seg.className = "sheet-loop-seg";
    seg.style.left = `${left - sheetRect.left + sheet.scrollLeft}px`;
    seg.style.width = `${right - left}px`;
    seg.style.top = `${system.staffTop - 16 - sheetRect.top + sheet.scrollTop}px`;
    seg.style.height = `${system.staffBottom - system.staffTop + 32}px`;
    // 已點起點、還沒點終點：起點那一段加「起點」旗標，一眼看得出第一點記在哪。
    if (
      loopPending
      && loopPending.startQ >= segStartQ - 1e-9 && loopPending.startQ < segEndQ - 1e-9
    ) {
      seg.classList.add("pending");
      const flag = document.createElement("span");
      flag.className = "sheet-loop-flag";
      flag.textContent = "起點";
      seg.appendChild(flag);
    }
    overlay.appendChild(seg);
  }
  if (rectEl) overlay.appendChild(rectEl);
}

// ---- 五線譜播放游標：播放時跟著拍位在譜面上移動的指示線（一般／Vocal 模式共用）----
// 位置用框選同一套音符錨點對位（buildSheetAnchors／sheetXAtQ），不另算一套；
// 錨點換算成相對 #sheet 的座標後快取，譜面重畫（svg 換掉）或寬度變了才重量測，
// 每幀只移動游標本身。停止／預備拍（slot < 0）就藏起來。
let sheetCursorCache = null;
function sheetCursorSystems() {
  const sheet = $("sheet");
  if (!sheet) return null;
  const svg = sheet.querySelector("svg");
  if (!svg) return null;
  const width = sheet.clientWidth;
  if (
    sheetCursorCache
    && sheetCursorCache.svg === svg
    && sheetCursorCache.width === width
  ) return sheetCursorCache.systems;
  const anchors = buildSheetAnchors() || fallbackSheetAnchors();
  if (!anchors || !anchors.systems.length) return null;
  const sheetRect = sheet.getBoundingClientRect();
  const dx = -sheetRect.left + sheet.scrollLeft;
  const dy = -sheetRect.top + sheet.scrollTop;
  const systems = anchors.systems.map((system) => ({
    startQ: system.startQ,
    endQ: system.endQ,
    left: system.left + dx,
    right: system.right + dx,
    staffTop: system.staffTop + dy,
    staffBottom: system.staffBottom + dy,
    points: system.points.map((point) => ({ q: point.q, x: point.x + dx })),
  }));
  sheetCursorCache = { svg, width, systems };
  return systems;
}

function paintSheetCursor(slot) {
  const overlay = sheetLoopOverlay();
  if (!overlay) return;
  let cursor = overlay.querySelector("#sheetPlayCursor");
  const hide = () => { if (cursor) cursor.hidden = true; };
  if (slot == null || slot < 0 || state.perm.kind !== "none" || printing) { hide(); return; }
  const systems = sheetCursorSystems();
  if (!systems) { hide(); return; }
  const q = slotBaseQuarters(state.groove, slot);
  const system = systems.find((s) => q >= s.startQ - 1e-9 && q < s.endQ - 1e-9)
    || systems[systems.length - 1];
  if (!system) { hide(); return; }
  if (!cursor) {
    cursor = document.createElement("div");
    cursor.id = "sheetPlayCursor";
    cursor.className = "noprint";
    cursor.setAttribute("aria-hidden", "true");
    overlay.appendChild(cursor);
  }
  const x = Math.max(system.left, Math.min(system.right, sheetXAtQ(system, q, "start")));
  cursor.style.left = `${x - 2}px`;
  cursor.style.top = `${system.staffTop - 14}px`;
  cursor.style.height = `${system.staffBottom - system.staffTop + 28}px`;
  cursor.hidden = false;
}

// 編輯模式選到的音符在五線譜上加橘框，跟下方格子橘框、底部 ＋／－ 列同一顆音。
let lastSheetNoteKey = "";
let lastSheetNoteSvg = null;
// 20261228R20：下方格子與五線譜 GP 游標共用同一個選取位置
function gpBeatAtSlot(g, index) {
  const npm = M.notesPerMeasureOf(g);
  const m = Math.max(0, Math.min(g.measures - 1, Math.floor(index / npm)));
  const beats = (g.gpMeasures && g.gpMeasures[m]) || [];
  if (!beats.length) return { m, b: 0 };
  const barStartQ = m * g.top * (4 / g.bottom);
  const tick = Math.round((M.slotTimeQuarters(g, index) - barStartQ) * 24);
  let cursor = 0;
  let best = 0;
  for (let b = 0; b < beats.length; b++) {
    const dur = beats[b].dur || 0;
    if (tick >= cursor && tick < cursor + dur) return { m, b };
    if (tick >= cursor) best = b;
    cursor += dur;
  }
  return { m, b: best };
}
function slotFromGpBeat(g, m, b) {
  const npm = M.notesPerMeasureOf(g);
  let tick = 0;
  const beats = (g.gpMeasures && g.gpMeasures[m]) || [];
  for (let i = 0; i < b && i < beats.length; i++) tick += beats[i].dur || 0;
  const targetQ = m * g.top * (4 / g.bottom) + tick / 24;
  let best = m * npm;
  let bestD = Infinity;
  for (let i = m * npm; i < (m + 1) * npm; i++) {
    const d = Math.abs(M.slotTimeQuarters(g, i) - targetQ);
    if (d < bestD - 1e-9) { bestD = d; best = i; }
  }
  return best;
}
function syncGpSelFromGrid(inst, index) {
  if (!gpEditActive() || inst === "sticking" || !Number.isFinite(index)) return;
  const g = state.groove;
  if (!M.gpHasAny(g)) return;
  const pos = gpBeatAtSlot(g, index);
  state.gpSel = { anchor: { m: pos.m, b: pos.b }, focus: { m: pos.m, b: pos.b } };
  if (gpDrumLanes(g).some((l) => l.id === inst)) state.gpDrum = inst;
  try { paintNoteLenBar(); } catch { /* ignore */ }
}
function paintGpGridSel() {
  document.querySelectorAll("#grid .cell.gp-grid-sel").forEach((el) => el.classList.remove("gp-grid-sel"));
  if (!gpEditActive() || !state.gpSel || !state.gpSel.focus || !M.gpHasAny(state.groove)) return;
  const g = state.groove;
  const f = state.gpSel.focus;
  if (!g.gpMeasures[f.m] || !g.gpMeasures[f.m][f.b]) return;
  const index = slotFromGpBeat(g, f.m, f.b);
  const inst = gpCurrentLane(g).inst;
  const cell = document.querySelector('#grid .cell[data-inst="' + inst + '"][data-i="' + index + '"]');
  document.querySelectorAll("#grid .cell.note-sel").forEach((el) => { if (el !== cell) el.classList.remove("note-sel"); });
  if (cell) cell.classList.add("gp-grid-sel");
}

function paintSheetNoteSel() {
  const overlay = sheetLoopOverlay();
  if (!overlay) return;
  const sel = state.noteSel;
  const g = state.groove;
  // 20261228R20：編輯音符模式只留 GP 游標那一個淡藍框，不再另外畫格子選取的橘色框與「已選」標籤
  const valid = sel && !gpEditActive() && !state.loopSelecting && !voiceMode && !g.viewMode
    && state.perm.kind === "none" && !printing && g[sel.inst] && g[sel.inst][sel.index];
  const svg = $("sheet") ? $("sheet").querySelector("svg") : null;
  const len = valid ? M.writtenNoteLen(g, sel.index, noteVoiceOf(sel.inst, sel.index)) : 0;
  const key = valid && len > 0 ? `${sel.inst}|${sel.index}|${len}|${$("sheet").clientWidth}` : "";
  if (key === lastSheetNoteKey && svg === lastSheetNoteSvg
    && (key === "" || overlay.querySelector(".sheet-note-seg"))) return;
  lastSheetNoteKey = key;
  lastSheetNoteSvg = svg;
  overlay.querySelectorAll(".sheet-note-seg").forEach((el) => el.remove());
  if (!key) return;
  const anchors = buildSheetAnchors() || fallbackSheetAnchors();
  if (!anchors) return;
  const sheet = $("sheet");
  const sheetRect = sheet.getBoundingClientRect();
  const q = slotBaseQuarters(g, sel.index);
  const endQ = q + len * M.cellDurationQuarters(g, sel.index);
  const system = anchors.systems.find((sys) => q >= sys.startQ - 1e-9 && q < sys.endQ - 1e-9)
    || anchors.systems[anchors.systems.length - 1];
  if (!system) return;
  let left = sheetXAtQ(system, q, "start") - 12;
  let right = sheetXAtQ(system, Math.min(endQ, system.endQ), "end") - 7;
  left = Math.max(system.left - 2, left);
  right = Math.min(system.right + 2, Math.max(left + 18, right));
  const seg = document.createElement("div");
  seg.className = "sheet-note-seg";
  seg.style.left = `${left - sheetRect.left + sheet.scrollLeft}px`;
  seg.style.width = `${right - left}px`;
  seg.style.top = `${system.staffTop - 16 - sheetRect.top + sheet.scrollTop}px`;
  seg.style.height = `${system.staffBottom - system.staffTop + 32}px`;
  const flag = document.createElement("span");
  flag.className = "sheet-note-flag";
  flag.textContent = "已選";
  seg.appendChild(flag);
  overlay.appendChild(seg);
}

function cancelSheetDrag(restore = true) {
  if (!sheetDrag) return;
  clearTimeout(sheetDrag.longTimer);
  clearTimeout(sheetDrag.cancelTimer);
  const overlay = $("sheetLoopOverlay");
  if (overlay) overlay.querySelectorAll(".sheet-loop-rect").forEach((el) => el.remove());
  sheetDrag = null;
  document.documentElement.classList.remove("loop-dragging");
  if (restore) paintLoopSel();
}

// 譜面對位失敗時的備援：用譜面寬度線性換算拍位，吸附格子邊界。
// 精度不如音符錨點，但保證手機上拖框永遠有反應，不會按了沒下文。
function fallbackSheetAnchors() {
  const sheet = $("sheet");
  if (!sheet) return null;
  const g = state.groove;
  const svg = sheet.querySelector("svg");
  const rect = (svg || sheet).getBoundingClientRect();
  if (!rect || rect.width < 10 || rect.height < 10) return null;
  const total = g.measures * g.top * (4 / g.bottom);
  const boundaries = loopBoundaries();
  const points = boundaries.map((q) => ({ q, x: rect.left + (q / total) * rect.width }));
  return {
    systems: [{
      index: 0,
      top: rect.top,
      bottom: rect.bottom,
      staffTop: rect.top,
      staffBottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      startQ: 0,
      endQ: total,
      anchors: [],
      points,
    }],
    boundaries,
    barQ: g.top * (4 / g.bottom),
  };
}

// ---- 五線譜直接編輯（修回）：編輯模式點五線譜音符選取它（橘框＋底部 ＋／－ 調長度），
// 再點同一顆刪除；點空位置加上那一排的音（依點的高度分 Hi-hat／通鼓／小鼓／大鼓／踩鈸）。
// 人聲標記模式點五線譜位置＝標記／取消拍點，跟點圓圈同一件事。
// 框選模式不走這裡：點起點→點終點藍框，兩種模式靠播放列「目前：…」按鈕分清楚。
function sheetSlotIndexAtQ(q) {
  let best = null;
  let bestDist = Infinity;
  M.forEachVisible(state.groove, (index) => {
    const dist = Math.abs(slotBaseQuarters(state.groove, index) - q);
    if (dist < bestDist) { bestDist = dist; best = index; }
  });
  return best;
}
// 點的高度換算成譜面階梯：底線 E=0，每上一線／一間 +1（F 大鼓=1、A 落地通鼓=3、
// c 小鼓=5、d 通鼓2=6、e 通鼓1=7、f Ride=8、g Hi-hat=9、a Crash=10、D 踩鈸=-1）。
function sheetRowInst(step, feetOnly) {
  const g = state.groove;
  if (step <= -1) return "hh-foot";
  if (feetOnly) return "kick";
  if (step >= 10) return "crash"; // 20261224d：上加一線以上＝Crash
  if (step >= 8) return "hh";
  if (step === 7) return g.showToms >= 1 ? "tom1" : "hh";
  if (step === 6) return g.showToms >= 2 ? "tom2" : "snare";
  if (step >= 4) return "snare";
  if (step === 3) return g.showToms >= 3 ? "tom3" : "kick";
  return "kick";
}
function editSheetNoteAt(point) {
  const g = state.groove;
  if (state.perm.kind !== "none") {
    toast("排列練習播放的是練習譜，先回到編輯再改音符", 3000);
    return;
  }
  if (g.viewMode) {
    toast("只看樂譜中：按左邊「只看樂譜」切回編輯，才能點五線譜改音符", 3200);
    return;
  }
  const anchors = buildSheetAnchors() || fallbackSheetAnchors();
  if (!anchors) {
    toast("譜面還沒畫好，請稍等一下再點，或用下方格子編輯", 3200);
    return;
  }
  const range = sheetSelectionFromPoints(anchors, point, point);
  if (!range) return;
  const index = sheetSlotIndexAtQ(range.startQ);
  if (index == null) return;
  const where = loopPosLabel(g, slotBaseQuarters(g, index));
  if (voiceMode) {
    const wasOn = !!(g.voiceMarks && g.voiceMarks[index]);
    toggleVoiceMark(index);
    toast(wasOn ? `已取消拍點（${where}）` : `已標記拍點（${where}），歌詞打在下方圓圈上方`, 2600);
    return;
  }
  const system = sheetSystemAt(anchors, point.y);
  const staffs = system.staffs && system.staffs.length
    ? system.staffs
    : [{ top: system.staffTop, bottom: system.staffBottom }];
  let staffIndex = 0;
  let staffDist = Infinity;
  staffs.forEach((staff, i) => {
    const dist = Math.abs(point.y - (staff.top + staff.bottom) / 2);
    if (dist < staffDist) { staffDist = dist; staffIndex = i; }
  });
  const staff = staffs[staffIndex];
  const stepPx = Math.max(1, (staff.bottom - staff.top) / 8);
  const step = Math.max(-2, Math.min(13, Math.round((staff.bottom - point.y) / stepPx)));
  let target = sheetRowInst(step, !!g.split && staffIndex > 0);
  // 點在既有音符頭附近時，以最近的音符頭為準（同拍多顆音上下排，點哪顆選哪顆），
  // 不靠高度換算猜排；點空位置才用高度決定要加哪一排。
  const presentStep = (name) => name === "hh" ? (g.hh[index] === "foot_only" ? -1 : 9)
    : { tom1: 7, tom2: 6, snare: 5, tom3: 3, kick: 1 }[name];
  const present = ["hh", "tom1", "tom2", "snare", "tom3", "kick"]
    .filter((name) => g[name][index])
    .sort((a, b) => presentStep(b) - presentStep(a));
  if (present.length) {
    const measure = Math.floor(index / M.notesPerMeasureOf(g));
    const anchorX = sheetXAtQ(system, slotBaseQuarters(g, index), "start");
    const heads = [];
    document.querySelectorAll(`#sheet g.abcjs-note.abcjs-mm${measure} .abcjs-notehead`).forEach((head) => {
      const r = head.getBoundingClientRect();
      if (!r.width && !r.height) return;
      const cx = r.left + r.width / 2;
      if (Math.abs(cx - anchorX) <= 14) heads.push(r.top + r.height / 2);
    });
    heads.sort((a, b) => a - b);
    const deduped = heads.filter((y, i) => i === 0 || Math.abs(y - heads[i - 1]) > 3);
    if (deduped.length === present.length) {
      let nearest = 0;
      deduped.forEach((y, i) => {
        if (Math.abs(y - point.y) < Math.abs(deduped[nearest] - point.y)) nearest = i;
      });
      if (Math.abs(deduped[nearest] - point.y) <= 18) {
        target = present[nearest] === "hh" && g.hh[index] === "foot_only" ? "hh-foot" : present[nearest];
      }
    }
  }
  const inst = target === "hh-foot" ? "hh" : target;
  const label = target === "hh-foot" ? "踩鈸" : NOTE_INST_LABEL[inst] || inst;
  const existing = g[inst][index];
  if (existing) {
    const isSel = state.noteSel && state.noteSel.inst === inst && state.noteSel.index === index;
    if (isSel) {
      state.noteSel = null;
      setCell(inst, index, "toggle");
      toast(`已刪除 ${label}（${where}），不對按「復原」`, 2600);
    } else {
      selectNote(inst, index);
      preview(inst, existing);
      toast(`已選 ${label}（${where}）：底部 ＋／－ 調長度，再點同一顆刪除`, 3000);
    }
    return;
  }
  state.noteSel = { inst, index };
  if (target === "hh-foot") {
    const next = M.cloneGroove(g);
    next.hh[index] = "foot_only";
    if (state.perm.kind !== "none") state.perm.kind = "none";
    commit(next);
    preview(inst, "foot_only");
  } else {
    setCell(inst, index, "on");
  }
  toast(`已加上 ${label}（${where}）：底部 ＋／－ 調長度，再點同一顆刪除`, 3000);
}

// 20261229R22：點小節標籤 → 整個小節成為循環區間；再點另一個標籤或 Shift＋點標籤 → 延伸成多個整小節。
let labelLoopAnchor = null;
let applyingLabelLoop = false;
function selectMeasuresFromLabel(m, shiftKey) {
  const g = state.groove;
  if (state.perm.kind !== "none") {
    toast("排列練習播放的是練習譜，先回到編輯再框選循環", 3000);
    return;
  }
  const barQ = g.top * (4 / g.bottom);
  let from = m;
  let to = m;
  const cur = normalizedLoopSel(g);
  if (labelLoopAnchor != null && (shiftKey || labelLoopAnchor !== m)) {
    from = Math.min(labelLoopAnchor, m);
    to = Math.max(labelLoopAnchor, m);
  } else if (shiftKey && cur) {
    const a = Math.max(0, Math.min(g.measures - 1, Math.floor(cur.startQ / barQ + 1e-9)));
    const z = Math.max(0, Math.min(g.measures - 1, Math.ceil(cur.endQ / barQ - 1e-9) - 1));
    from = Math.min(a, m);
    to = Math.max(z, m);
  }
  labelLoopAnchor = from === to ? m : null;
  if (gpEditActive()) {
    gpEnsureCurrentGroove();
    const gm = state.groove.gpMeasures || [];
    const lastLen = gm[to] && gm[to].length ? gm[to].length : 1;
    state.gpSel = { anchor: { m: from, b: 0 }, focus: { m: to, b: lastLen - 1 } };
    state.noteSel = null;
  }
  loopPending = null;
  applyingLabelLoop = true;
  applyLoopSel({ startQ: from * barQ, endQ: (to + 1) * barQ });
  applyingLabelLoop = false;
  if (gpEditActive()) {
    paintNoteLenBar();
    paintGpOverlays();
  }
}

function bindSheetLoopSelect() {
  const wrap = $("sheetWrap");
  const sheet = $("sheet");
  if (!wrap || !sheet) return;
  sheetLoopOverlay();

  const activate = (point) => {
    if (!sheetDrag || sheetDrag.active) return false;
    if (state.perm.kind !== "none") {
      toast("排列練習播放的是練習譜，先回到編輯再框選循環", 3000);
      cancelSheetDrag(false);
      return false;
    }
    const anchors = buildSheetAnchors() || fallbackSheetAnchors();
    if (!anchors) {
      toast("譜面還沒畫好，請稍等一下再框選，或用下方格子點選", 3200);
      cancelSheetDrag(false);
      return false;
    }
    sheetDrag.active = true;
    try { pausePlayFollow(); } catch (e) { /* 播放跟隨尚未初始化 */ }
    sheetDrag.anchors = anchors;
    document.documentElement.classList.add("loop-dragging");
    if (sheetDrag.pointerId != null) {
      try { wrap.setPointerCapture(sheetDrag.pointerId); } catch { /* 不支援就靠 window 監聽 */ }
    }
    sheetDrag.origin = sheetDragOrigin();
    // 從按下到開始拖曳之間若譜面已移動，將起點換算到目前座標。
    if (sheetDrag.pressOrigin) {
      sheetDrag.startX += sheetDrag.origin.x - sheetDrag.pressOrigin.x;
      sheetDrag.startY += sheetDrag.origin.y - sheetDrag.pressOrigin.y;
    }
    const overlay = sheetLoopOverlay();
    const rectEl = document.createElement("div");
    rectEl.className = "sheet-loop-rect";
    overlay.appendChild(rectEl);
    sheetDrag.rectEl = rectEl;
    updateSheetDrag(point);
    return true;
  };

  const updateSheetDrag = (point) => {
    if (!sheetDrag || !sheetDrag.active) return;
    sheetDrag.curX = point.clientX;
    sheetDrag.curY = point.clientY;
    sheetDrag.moved = Math.max(
      sheetDrag.moved || 0,
      Math.hypot(point.clientX - sheetDrag.startX, point.clientY - sheetDrag.startY)
    );
    const sel = stableSheetDragSelection(sheetDrag, point);
    const sheetRect = sheet.getBoundingClientRect();
    const nowOrigin = sheetDragOrigin();
    const origin = sheetDrag.origin || nowOrigin;
    const visualStartX = sheetDrag.startX + nowOrigin.x - origin.x;
    const visualStartY = sheetDrag.startY + nowOrigin.y - origin.y;
    const left = Math.min(visualStartX, sheetDrag.curX);
    const top = Math.min(visualStartY, sheetDrag.curY);
    const width = Math.abs(sheetDrag.curX - visualStartX);
    const height = Math.abs(sheetDrag.curY - visualStartY);
    if (sheetDrag.rectEl) {
      // 短點不畫拖框矩形（那是點選起／訖，靠藍色範圍＋起點旗標表示）；拖夠遠才出現藍框。
      sheetDrag.rectEl.style.visibility = sheetDrag.moved >= LOOP_TAP_MAX_PX ? "visible" : "hidden";
      sheetDrag.rectEl.style.left = `${left - sheetRect.left + sheet.scrollLeft}px`;
      sheetDrag.rectEl.style.top = `${top - sheetRect.top + sheet.scrollTop}px`;
      sheetDrag.rectEl.style.width = `${Math.max(2, width)}px`;
      sheetDrag.rectEl.style.height = `${Math.max(2, height)}px`;
    }
    const previous = sheetDrag.sel;
    const unchanged = !!(previous && sel && previous.startQ === sel.startQ && previous.endQ === sel.endQ
      && sheetDrag.paintedSvg === sheet.querySelector("svg"));
    sheetDrag.sel = sel;
    if (sel && unchanged) {
      if (sheetDrag.moved >= LOOP_TAP_MAX_PX) {
        const preview = loopSelUnion(loopPending, sel);
        const text = $("loopSelText");
        if (text) text.textContent = "已框 " + loopBeatsText(preview) + " 拍";
      }
    } else if (sel) {
      sheetDrag.paintedSvg = sheet.querySelector("svg");
      // 已點起點時預覽整段（起點到目前位置），放開前就看得出會框到哪。
      const preview = loopSelUnion(loopPending, sel);
      paintLoopSel(preview);
      if (sheetDrag.moved >= LOOP_TAP_MAX_PX) {
        const text = $("loopSelText");
        if (text) text.textContent = "已框 " + loopBeatsText(preview) + " 拍";
      }
    }
  };

  // 統一的開始／移動／結束：pointer 與 touch 是同一次手指拖曳的兩條事件流，
  // 共用同一個 sheetDrag 互相接力更新終點。手機上 pointermove 常被瀏覽器捲動手勢
  // 吃掉（只剩 pointercancel），這時 touchmove 必須能繼續擴大範圍；舊版「先到者接管、
  // 另一條 move 全丟」正是手機拖框永遠只選一個音符的原因。
  const idKey = (source) => (source === "pointer" ? "pointerId" : "touchId");
  const adoptId = (source, id, point) => {
    if (!sheetDrag) return false;
    const key = idKey(source);
    if (sheetDrag[key] === id) return true;
    if (sheetDrag[key] != null) return false; // 已有別的手指，不劫持
    if (Date.now() - sheetDrag.startedAt > 2000) return false;
    // start 階段的第二條流應落在同一起點附近；move 補登記則不限制位置（可能已拖遠）。
    if (point && point.isStart
      && Math.hypot(point.clientX - sheetDrag.startX, point.clientY - sheetDrag.startY) > 48) return false;
    sheetDrag[key] = id;
    if (source === "pointer") {
      try { wrap.setPointerCapture(id); } catch { /* 不支援就靠 window 監聽 */ }
    }
    return true;
  };
  const startDrag = (source, id, point, pointerType) => {
    // Vocal 模式五線譜音符走跟一般模式同一條點選路徑（線上版已驗證）。
    // 編輯模式也進來：短點放開才編輯音符（finalizeDrag 分流），上下滑照常捲頁、不誤觸。
    const editing = !state.loopSelecting && !loopPending;
    if (sheetDrag) {
      // 同一次拖曳的第二條事件流：只登記 id，不重開、不清掉已拖出的範圍。
      if (adoptId(source, id, { clientX: point.clientX, clientY: point.clientY, isStart: true })) return;
      if (sheetDrag.cancelTimer) {
        // 上一下已被瀏覽器取消、只剩收尾計時器：先結算那一下（短點記起點），
        // 不要讓它把這一下新點選吃掉；結算後若已完成框選，這一下就不算。
        const hadPending = !!loopPending;
        finalizeDrag(null, null, true);
        if (hadPending && !loopPending) return;
      } else if (source === "touch") {
        return; // 第二根手指，不干擾進行中的點選／拖框
      } else {
        // 主 pointer 重新按下代表上一次拖曳已死（沒收到結束事件），清掉重開，不要卡死。
        cancelSheetDrag(false);
      }
    }
    sheetDrag = {
      pointerId: source === "pointer" ? id : null,
      touchId: source === "touch" ? id : null,
      pointerType,
      startX: point.clientX,
      startY: point.clientY,
      curX: point.clientX,
      curY: point.clientY,
      moved: 0,
      active: false,
      anchors: null,
      sel: null,
      rectEl: null,
      mode: true,
      edit: editing,
      scrolled: false,
      startedAt: Date.now(),
      cancelTimer: null,
      pressOrigin: sheetDragOrigin(),
      outside: state.perm.kind === "none" && !sheetSelectionStart({ x: point.clientX, y: point.clientY }, pointerType !== "mouse"),
    };
    if (source === "pointer" && pointerType === "mouse") {
      try { wrap.setPointerCapture(id); } catch { /* 不支援就靠 window 監聽 */ }
    }
    // 框選模式中點音符記起／訖；按下不擋捲動，短點放開才記起／訖，
    // 橫向拖夠遠才啟動拖曳框選，上下滑維持正常捲頁。
  };

  const moveDrag = (source, id, point, event) => {
    if (!sheetDrag || !adoptId(source, id)) return;
    clearTimeout(sheetDrag.cancelTimer); // 另一條事件流還活著，取消剛才的收尾排程
    sheetDrag.cancelTimer = null;
    sheetDrag.curX = point.clientX;
    sheetDrag.curY = point.clientY;
    if (sheetDrag.active) {
      if (event) event.preventDefault();
      updateSheetDrag(point);
      return;
    }
    const dx = point.clientX - sheetDrag.startX;
    const dy = point.clientY - sheetDrag.startY;
    const moved = Math.hypot(dx, dy);
    if (sheetDrag.outside) {
      sheetDrag.moved = Math.max(sheetDrag.moved || 0, moved);
      return;
    }
    if (sheetDrag.edit) {
      sheetDrag.moved = Math.max(sheetDrag.moved || 0, moved);
      if (gpEditActive()) {
        if (sheetDrag.gpDragging) {
          if (event) event.preventDefault();
          const sheetRect = sheet.getBoundingClientRect();
          const left = Math.min(sheetDrag.startX, point.clientX);
          const top = Math.min(sheetDrag.startY, point.clientY);
          const width = Math.abs(point.clientX - sheetDrag.startX);
          const height = Math.abs(point.clientY - sheetDrag.startY);
          if (sheetDrag.gpRectEl) {
            sheetDrag.gpRectEl.style.left = `${left - sheetRect.left + sheet.scrollLeft}px`;
            sheetDrag.gpRectEl.style.top = `${top - sheetRect.top + sheet.scrollTop}px`;
            sheetDrag.gpRectEl.style.width = `${Math.max(4, width)}px`;
            sheetDrag.gpRectEl.style.height = `${Math.max(4, height)}px`;
          }
          stableGpDrag(sheetDrag, { x: point.clientX, y: point.clientY });
          return;
        }
        const canDrag = sheetDrag.pointerType === "mouse"
          ? moved >= 6
          : (moved >= LOOP_TAP_MAX_PX && Math.abs(dx) >= Math.abs(dy) && !sheetDrag.scrolled);
        if (sheetDrag.pointerType !== "mouse" && moved >= LOOP_TAP_MAX_PX && Math.abs(dy) > Math.abs(dx)) {
          sheetDrag.scrolled = true;
          return;
        }
        if (canDrag) {
          if (event) event.preventDefault();
          gpEnsureCurrentGroove();
          sheetDrag.gpDragging = true;
          const overlay = sheetLoopOverlay();
          const rectEl = document.createElement("div");
          rectEl.className = "gp-drag-rect";
          overlay.appendChild(rectEl);
          sheetDrag.gpRectEl = rectEl;
          sheetDrag.origin = sheetDragOrigin();
          stableGpDrag(sheetDrag, { x: point.clientX, y: point.clientY });
        }
        return;
      }
      if (moved >= LOOP_TAP_MAX_PX && Math.abs(dy) > Math.abs(dx)) sheetDrag.scrolled = true;
      return;
    }
    if (sheetDrag.pointerType === "mouse") {
      if (moved >= 6) {
        if (event) event.preventDefault();
        activate(point);
      }
    } else if (moved >= LOOP_TAP_MAX_PX) {
      if (Math.abs(dy) > Math.abs(dx)) {
        sheetDrag.scrolled = true; // 上下滑是捲頁，這一下不算框選
      } else if (!sheetDrag.scrolled) {
        if (event) event.preventDefault();
        activate(point);
      }
    }
  };

  const finalizeDrag = (point, event, cancelled) => {
    if (!sheetDrag) return;
    const drag = sheetDrag;
    clearTimeout(drag.cancelTimer);
    if (drag.outside) {
      sheetDrag = null;
      const moved = Math.max(drag.moved || 0,
        point && point.clientX != null ? Math.hypot(point.clientX - drag.startX, point.clientY - drag.startY) : 0);
      if (!cancelled && moved < LOOP_TAP_MAX_PX) {
        gpClearSelectionFromBlank();
        loopSuppressClickUntil = Date.now() + 600;
      }
      return;
    }
    if (drag.edit) {
      if (drag.gpRectEl) drag.gpRectEl.remove();
      sheetDrag = null;
      if (drag.gpDragging) {
        if (event) event.preventDefault();
        if (point && point.clientX != null) {
          stableGpDrag(drag, { x: point.clientX, y: point.clientY });
        }
        return;
      }
      const tapMoved = Math.max(drag.moved || 0,
        point && point.clientX != null ? Math.hypot(point.clientX - drag.startX, point.clientY - drag.startY) : 0);
      if (!cancelled && !drag.scrolled && tapMoved < LOOP_TAP_MAX_PX) {
        if (gpEditActive()) {
          const clickPoint = { x: drag.startX, y: drag.startY, shiftKey: !!(event && event.shiftKey), touch: drag.pointerType !== "mouse" };
          gpClickAt(clickPoint);
          if (!gpIsStaffEditPoint(clickPoint, clickPoint.touch)) return;
        }
        else editSheetNoteAt({ x: drag.startX, y: drag.startY });
        touchFocusMeasure({ x: drag.startX, y: drag.startY });
      }
      return;
    }
    if (drag.scrolled) {
      cancelSheetDrag(true);
      return;
    }
    if (drag.active) {
      if (event) event.preventDefault();
      // 放開位置就是最終終點：就算中途 move 全被吃掉，也用放開座標把範圍補齊。
      if (point && point.clientX != null && !(cancelled && point.clientX === 0 && point.clientY === 0)) {
        updateSheetDrag(point);
      }
      const sel = drag.sel;
      const moved = drag.moved || 0;
      const tapRange = sheetSelectionFromPoints(
        drag.anchors,
        { x: drag.startX, y: drag.startY },
        { x: drag.startX, y: drag.startY }
      );
      cancelSheetDrag(false);
      if (moved < LOOP_TAP_MAX_PX) {
        // 短點一律是點選起／訖（第一下記起點、第二下完成），永遠不只選一個音符就結束；
        // 就算這一一下被瀏覽器取消，在框選模式裡也照點選結算，不讓點選被吃掉。
        if (tapRange) loopTapRange(tapRange);
        else paintLoopSel();
      } else if (sel && moved >= LOOP_TAP_MAX_PX) {
        // 真的拖曳才用拖曳範圍完成（被取消也照樣套用）；已點起點時跟起點合併。
        applyLoopSel(loopSelUnion(loopPending, sel));
      } else {
        paintLoopSel();
      }
      return;
    }
    sheetDrag = null;
    // 輕點一個音符直接記起／訖；橫向拖遠但移動事件被吃掉時，用起訖座標補齊範圍。
    if (point && point.clientX != null) {
      if (state.perm.kind !== "none") {
        toast("排列練習播放的是練習譜，先回到編輯再框選循環", 3000);
        return;
      }
      const anchors = buildSheetAnchors() || fallbackSheetAnchors();
      if (!anchors) {
        toast("譜面還沒畫好，請稍等一下再框選，或用下方格子點選", 3200);
        return;
      }
      const movedFar = Math.hypot(point.clientX - drag.startX, point.clientY - drag.startY) >= LOOP_TAP_MAX_PX;
      if (movedFar && Math.abs(point.clientY - drag.startY) > Math.abs(point.clientX - drag.startX)) {
        paintLoopSel();
        return;
      }
      const nowOrigin = sheetDragOrigin();
      const pressOrigin = drag.pressOrigin || nowOrigin;
      const sel = movedFar
        ? sheetSelectionFromPoints(anchors, { x: drag.startX + nowOrigin.x - pressOrigin.x, y: drag.startY + nowOrigin.y - pressOrigin.y }, { x: point.clientX, y: point.clientY })
        : sheetSelectionFromPoints(anchors, { x: point.clientX, y: point.clientY }, { x: point.clientX, y: point.clientY });
      if (sel && movedFar) applyLoopSel(loopSelUnion(loopPending, sel));
      else if (sel) loopTapRange(sel);
    }
  };

  const endDrag = (source, id, point, event, cancelled) => {
    if (!sheetDrag || !adoptId(source, id)) return;
    if (cancelled && sheetDrag.pointerType !== "mouse" && sheetDrag.active) {
      // 一條事件流被瀏覽器取消（常見：pointercancel）不代表手指放開了：
      // 先用取消座標更新終點，再等另一條流（touchmove／touchend）接手；
      // 800ms 內都沒動靜才用目前範圍收尾，不把拖曳整段丟掉、也不卡住捲動。
      if (event) event.preventDefault();
      if (point && point.clientX != null && !(point.clientX === 0 && point.clientY === 0)) {
        updateSheetDrag(point);
      }
      clearTimeout(sheetDrag.cancelTimer);
      const drag = sheetDrag;
      drag.cancelTimer = setTimeout(() => {
        if (sheetDrag === drag) finalizeDrag(null, null, true);
      }, 800);
      return;
    }
    finalizeDrag(point, event, cancelled);
  };

  const excluded = (target) =>
    target && target.closest && target.closest("#barNowWrap, #legend, button, a, input, select, textarea");

  // 20261229R22：點「第N小節」標籤選整個小節並設成循環區間（R17 以前的既有功能，20261223b 改版時漏掉）。
  // 接著點另一個標籤或 Shift＋點標籤，延伸成從原本那一小節到這一小節的整小節範圍。
  // 框選完成後「已框 N 拍」列（sticky）會蓋在第二行的小節標籤上，這時改用座標找出底下的標籤；
  // 點到該列的按鈕或選單時照常操作，不當成點標籤。
  const labelUnderPoint = (x, y) => {
    if (x == null || y == null) return null;
    const labs = document.querySelectorAll("#sheet [data-label-m]");
    for (let i = 0; i < labs.length; i++) {
      const r = labs[i].getBoundingClientRect();
      if (r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return labs[i];
    }
    return null;
  };
  const labelMeasureOf = (target, x, y) => {
    let lab = target && target.closest ? target.closest("[data-label-m]") : null;
    if (!lab && target && target.closest && target.closest("#loopSelBar") && !target.closest("button, select, input, label, a")) {
      lab = labelUnderPoint(x, y);
    }
    if (!lab) return null;
    const m = Number(lab.getAttribute("data-label-m"));
    return Number.isFinite(m) && m >= 0 && m < state.groove.measures ? m : null;
  };
  const onLabelDown = (event, target, shiftKey) => {
    const m = labelMeasureOf(target, event && event.clientX, event && event.clientY);
    if (m == null) return false;
    if (event) { event.preventDefault(); event.stopPropagation(); }
    if (sheetDrag) cancelSheetDrag(false);
    selectMeasuresFromLabel(m, shiftKey);
    return true;
  };
  document.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (!event.isPrimary) return;
    onLabelDown(event, event.target, !!event.shiftKey);
  }, true);
  document.addEventListener("touchstart", (event) => {
    const t = event.changedTouches && event.changedTouches[0];
    const target = t && document.elementFromPoint ? (document.elementFromPoint(t.clientX, t.clientY) || event.target) : event.target;
    const m = labelMeasureOf(target, t ? t.clientX : null, t ? t.clientY : null);
    if (m == null) return;
    event.preventDefault();
    event.stopPropagation();
    if (sheetDrag) cancelSheetDrag(false);
    selectMeasuresFromLabel(m, false);
  }, { capture: true, passive: false });
  document.addEventListener("mousedown", (event) => {
    if (labelMeasureOf(event.target, event.clientX, event.clientY) != null) event.preventDefault();
  }, true);

  // ---- Pointer events（桌機滑鼠＋支援的手機瀏覽器）----
  wrap.addEventListener("pointerdown", (event) => {
    // 20270102：播放中在五線譜上按下／拖曳框選時，先停掉自動跟隨捲動，避免畫面上下跳。
    // 拍點圓圈是 button，也要先停，不能被下面的 excluded 提早返回。
    try { pausePlayFollow(); } catch (e) { /* 播放跟隨尚未初始化 */ }
    if (excluded(event.target)) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (!event.isPrimary) return;
    if (event.pointerType === "mouse") {
      event.preventDefault();
      try { wrap.setPointerCapture(event.pointerId); } catch { /* 不支援就靠 window 監聽 */ }
    }
    startDrag("pointer", event.pointerId, event, event.pointerType);
  });
  const onPointerMove = (event) => moveDrag("pointer", event.pointerId, event, event);
  const onPointerUp = (event) => endDrag("pointer", event.pointerId, event, event, false);
  const onPointerCancel = (event) => endDrag("pointer", event.pointerId, event, event, true);
  wrap.addEventListener("pointermove", onPointerMove);
  wrap.addEventListener("pointerup", onPointerUp);
  wrap.addEventListener("pointercancel", onPointerCancel);
  // 保險：setPointerCapture 在部分手機瀏覽器會失敗，手指滑出譜面也要收得到移動與放開。
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerCancel);

  // ---- Touch events（手機主力；iOS 對 touch-action 支援不完整，必須靠 preventDefault 擋捲動）----
  // 全部 passive:false，框選模式下 touchstart 就先擋下，頁面與譜面橫向捲動都不會把拖框吃掉。
  const touchOf = (event, id) => {
    const list = event.changedTouches || [];
    for (let i = 0; i < list.length; i++) if (list[i].identifier === id) return list[i];
    return null;
  };
  const dragTouch = (event) => {
    if (!sheetDrag) return null;
    // 已登記就找那根手指；還沒登記（touchstart 漏接）就用這次事件的第一根手指補登記。
    return (sheetDrag.touchId != null && touchOf(event, sheetDrag.touchId))
      || (event.changedTouches && event.changedTouches[0])
      || null;
  };
  wrap.addEventListener("touchstart", (event) => {
    if (excluded(event.target)) return;
    if (voiceMode && event.target.closest && event.target.closest(".vp-staff")) return;
    if (sheetDrag && sheetDrag.active) event.preventDefault();
    const touch = event.changedTouches && event.changedTouches[0];
    if (!touch) return;
    // pointerdown 已先開始時，startDrag 只把 touch id 登記進同一次拖曳；
    // 沒有 pointer 事件的瀏覽器則由 touch 直接開始。兩條流之後都能更新終點。
    startDrag("touch", touch.identifier, touch, "touch");
  }, { passive: false });
  const onTouchMove = (event) => {
    if (!sheetDrag) return;
    if (!sheetDrag.active) {
      const touch = dragTouch(event);
      if (touch) moveDrag("touch", touch.identifier, touch, event);
      return;
    }
    event.preventDefault();
    const touch = dragTouch(event);
    if (touch) moveDrag("touch", touch.identifier, touch, event);
  };
  wrap.addEventListener("touchmove", onTouchMove, { passive: false });
  // 保險：手指滑出譜面，window 也要收得到 touchmove／touchend 繼續更新終點。
  window.addEventListener("touchmove", onTouchMove, { passive: false });
  const onTouchEnd = (cancelled) => (event) => {
    if (!sheetDrag) return;
    if (sheetDrag.active) event.preventDefault();
    const touch = dragTouch(event);
    if (touch) endDrag("touch", touch.identifier, touch, event, cancelled);
  };
  wrap.addEventListener("touchend", onTouchEnd(false), { passive: false });
  wrap.addEventListener("touchcancel", onTouchEnd(true), { passive: false });
  window.addEventListener("touchend", onTouchEnd(false), { passive: false });
  window.addEventListener("touchcancel", onTouchEnd(true), { passive: false });

  // 20261229R24：編輯模式點譜面以外的頁面空白處，取消選取；捲動、拖曳與操作控制項不算。
  let outsideBlankPress = null;
  const outsideBlankTarget = (target) => !!(target && target.closest
    && !wrap.contains(target)
    && !target.closest(".col, #brandbar, #rail, #player, #top, #noteLenBar, #loopSelBar, #splitter, #menu, #popover, #modal, #vocalPitchPop, #vocalPitchPaste, #permPanel, [data-label-m], [data-label], [data-action], [data-metro], button, a, input, select, textarea, label, summary, [contenteditable], [role='button'], [role='dialog'], [role='menu'], .voice-dot"));
  document.addEventListener("pointerdown", (event) => {
    outsideBlankPress = null;
    if (state.perm.kind !== "none" || !event.isPrimary) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (!outsideBlankTarget(event.target)) return;
    if (event.target === document.documentElement) {
      const root = document.documentElement;
      if (event.clientX >= root.clientWidth || event.clientY >= root.clientHeight) return;
    }
    outsideBlankPress = { id: event.pointerId, x: event.clientX, y: event.clientY, touch: event.pointerType !== "mouse" };
  }, true);
  document.addEventListener("pointermove", (event) => {
    if (outsideBlankPress && event.pointerId === outsideBlankPress.id
        && Math.hypot(event.clientX - outsideBlankPress.x, event.clientY - outsideBlankPress.y) >= LOOP_TAP_MAX_PX) {
      outsideBlankPress = null;
    }
  }, true);
  document.addEventListener("pointercancel", () => { outsideBlankPress = null; }, true);
  document.addEventListener("pointerup", (event) => {
    const press = outsideBlankPress;
    outsideBlankPress = null;
    if (!press || press.id !== event.pointerId || state.perm.kind !== "none") return;
    const limit = LOOP_TAP_MAX_PX;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) >= limit) return;
    // 從空白處按下，滑鼠只移動一點點：即使放開時落在旁邊的欄位上，也當成單點取消。
    gpClearSelectionFromBlank();
  }, true);

  wrap.addEventListener("contextmenu", (event) => {
    if (sheetDrag && sheetDrag.active) event.preventDefault();
  });
  wrap.addEventListener("dragstart", (event) => {
    if (sheetDrag && sheetDrag.active) event.preventDefault();
  });
  wrap.addEventListener("selectstart", (event) => {
    if (sheetDrag && sheetDrag.active) event.preventDefault();
  });

}


// 手機／平板播放列 sticky 凍結置頂：量測實際高度寫入 --playerH，
// 框選提示列與新增小節「＋」跟著避開，不被播放列蓋住。
function bindStickyPlayer() {
  const player = $("player");
  if (!player) return;
  const update = () => {
    const height = Math.round(player.getBoundingClientRect().height);
    if (height > 0) document.documentElement.style.setProperty("--playerH", `${height}px`);
    const bar = $("loopSelBar");
    if (bar) {
      const barHeight = Math.round(bar.getBoundingClientRect().height);
      if (barHeight > 0) document.documentElement.style.setProperty("--loopBarH", `${barHeight}px`);
    }
  };
  update();
  if (window.ResizeObserver) {
    const observer = new ResizeObserver(update);
    observer.observe(player);
    const bar = $("loopSelBar");
    if (bar) observer.observe(bar);
  }
  window.addEventListener("resize", update);
}

function wrapOptions() {
  const narrow = window.innerWidth <= 520;
  return {
    narrow,
    plusWidth: narrow ? 36 : 40,
    labelWidth: narrow ? 64 : 72,
    // Gap between measures (larger than the 20px beat gap).
    gap: 28,
  };
}

function gridAvailableWidth(grid, opts) {
  // Always prefer the grid's real content box. The old fallback used
  // innerWidth - 74, but the themed rail is 84px and the card has margins
  // and padding, so the script could think two columns fit when they do not.
  if (grid.clientWidth > 0) return grid.clientWidth;
  const root = getComputedStyle(document.documentElement);
  const rail = opts.narrow ? 0 : (parseFloat(root.getPropertyValue("--rail")) || 84);
  return Math.max(0, window.innerWidth - rail - 32);
}

function applyWrapVars(grid, layout, plusW) {
  state.mpr = layout.mpr;
  grid.dataset.mpr = String(layout.mpr);
  grid.style.setProperty("--mpr", String(layout.mpr));
  grid.style.setProperty("--grid-plus", `${plusW}px`);
  grid.style.setProperty("--measure-min", `${layout.measure}px`);
  grid.style.setProperty("--cell-min", `${layout.cell}px`);
  grid.style.setProperty("--group-gap", `${layout.gap}px`);
}

/** Decide how many measures share a row, and set CSS so they wrap instead of shrinking to unusable dots. */
function applyGridWrap() {
  const grid = $("grid");
  const g = state.groove;
  if (!grid || !g) return 1;
  const opts = wrapOptions();
  const plus = grid.querySelector(".add-measure");
  const plusW = plus ? Math.ceil(plus.getBoundingClientRect().width) + 8 : opts.plusWidth;
  const available = gridAvailableWidth(grid, opts);
  let layout = M.wrapLayout(g, available, { ...opts, plusWidth: plusW });
  applyWrapVars(grid, layout, plusW);
  // Safety: if the chosen row is still wider than the container, drop to one column.
  if (layout.mpr > 1) {
    const row = grid.querySelector(".measures");
    const box = (row && row.clientWidth > 0 ? row.clientWidth : available - plusW);
    const need = layout.mpr * layout.measure + (layout.mpr - 1) * (opts.gap || 28);
    if ((row && row.scrollWidth > row.clientWidth + 1) || need > box + 1) {
      layout = M.wrapLayout(g, Math.min(available, layout.measure + plusW), { ...opts, plusWidth: plusW });
      applyWrapVars(grid, layout, plusW);
    }
  }
  return layout.mpr;
}

const SPLIT_KEY = "groove-split-ratio";
const MIN_SHEET_PANE = 110;
// Enough for the bar label, tempo, a tuplet number, beams, and one percussion
// staff with heads. A leftover 0.1 split ratio used to leave only 110px and
// clip everything but the "3" and a sliver of beam.
const ONE_STAFF_CAP = 360;
const MIN_CELL_H = 32;
const DESKTOP_CELL_H = 38;

function isNarrowWindow() {
  return window.innerWidth <= 520;
}

function readSplitRatio() {
  try {
    const n = Number(localStorage.getItem(SPLIT_KEY));
    if (Number.isFinite(n) && n > 0.08 && n < 0.92) return n;
  } catch {}
  return null;
}

function saveSplitRatio(ratio) {
  try { localStorage.setItem(SPLIT_KEY, String(ratio)); } catch {}
}

function clearSplitRatio() {
  try { localStorage.removeItem(SPLIT_KEY); } catch {}
}

/** Height needed to show one measure's visible rows at a clickable size, plus the paste bar. */
function measureGridMinHeight(grid) {
  const col = grid.querySelector(".col");
  if (!col) return 240;
  const paste = grid.querySelector(".lyric-paste-bar");
  const pasteH = paste ? Math.ceil(paste.getBoundingClientRect().height) : 40;
  let rowsH = 0;
  [...col.children].forEach((el) => {
    if (el.classList.contains("slot-hidden")) return;
    const isDrum = el.classList.contains("cell") && !el.classList.contains("sticking") && !el.classList.contains("stick");
    const isLyric = el.classList.contains("lyric") || el.classList.contains("lyric-spacer");
    const isStick = el.classList.contains("sticking") || el.classList.contains("stick") || el.classList.contains("stick-label");
    const h = el.getBoundingClientRect().height;
    if (isDrum) rowsH += Math.max(MIN_CELL_H, h || MIN_CELL_H);
    else if (isLyric || isStick) rowsH += Math.max(28, h || 32);
    else rowsH += Math.max(16, h || 18);
  });
  return Math.ceil(pasteH + rowsH + 16);
}

function sheetAvailableHeight() {
  const stage = $("stage");
  const sheet = $("sheetWrap");
  const handle = $("splitter");
  const toolbar = $("toolbar");
  const meta = $("meta");
  if (!stage || !sheet || !toolbar) return 0;
  const stageH = Math.max(0, window.innerHeight - Math.round(stage.getBoundingClientRect().top));
  const metaH = meta && !meta.hidden ? meta.offsetHeight : 0;
  const toolH = toolbar.offsetHeight || 48;
  const splitH = handle && !handle.hidden ? (handle.offsetHeight || 12) : 0;
  const warn = $("warnings");
  const warnH = warn && !warn.hidden ? warn.offsetHeight : 0;
  return { stageH, available: Math.max(0, stageH - metaH - toolH - splitH - warnH) };
}

function sheetSvgNeed() {
  const wrap = $("sheetWrap");
  const svgEl0 = wrap && wrap.querySelector("#sheet svg");
  const barNeed = $("barNowWrap") ? $("barNowWrap").offsetHeight : 0;
  return svgEl0 ? Math.ceil(svgEl0.getBoundingClientRect().height) + 16 + barNeed : 0;
}

/** Minimum pane height that still shows one full staff (not just the tuplet "3"). */
function sheetViewFloor(available) {
  const svgNeed = sheetSvgNeed();
  const hardMax = Math.max(MIN_SHEET_PANE, available - 160);
  return Math.min(hardMax, svgNeed ? Math.min(svgNeed, ONE_STAFF_CAP) : 280);
}

function applySheetGridSplit() {
  // 2026-12-11：拿掉中間可上下拖的分隔橫桿。譜面依小節數自己長高，整頁只用一個捲軸，
  // 所以這裡只要把以前拖出來的高度全部清掉。
  const stage = $("stage");
  const sheet = $("sheetWrap");
  const grid = $("grid");
  const handle = $("splitter");
  if (!stage || !sheet || !grid) return;
  stage.style.height = "";
  sheet.style.flex = "";
  if (!(pageScrollHold && pageScrollHold.locked.includes(sheet))) {
    sheet.style.height = "";
    sheet.style.maxHeight = "";
  }
  if (!(pageScrollHold && pageScrollHold.locked.includes(grid))) grid.style.minHeight = "";
  if (handle) handle.hidden = true;
}

function bindSheetGridSplit() {
  const handle = $("splitter");
  if (!handle || handle.dataset.bound) return;
  handle.dataset.bound = "1";
  let dragging = false;
  let startY = 0;
  let startH = 0;
  let lastTap = 0;
  const pointerY = (event) => (event.touches && event.touches[0] ? event.touches[0].clientY : event.clientY);
  const onMove = (event) => {
    if (!dragging) return;
    event.preventDefault();
    const stage = $("stage");
    const sheet = $("sheetWrap");
    const meta = $("meta");
    const toolbar = $("toolbar");
    const warn = $("warnings");
    if (!stage || !sheet || !handle) return;
    const other = (meta ? meta.offsetHeight : 0) + (toolbar ? toolbar.offsetHeight : 0) + handle.offsetHeight + (warn && !warn.hidden ? warn.offsetHeight : 0);
    const available = Math.max(1, stage.clientHeight - other);
    const floor = Math.max(MIN_SHEET_PANE, sheetViewFloor(available));
    const next = Math.max(floor, Math.min(startH + (pointerY(event) - startY), available - 160));
    saveSplitRatio(next / available);
    applySheetGridSplit();
  };
  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove("dragging");
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("touchmove", onMove);
    window.removeEventListener("touchend", onUp);
    requestAnimationFrame(fitWritingArea);
  };
  handle.addEventListener("pointerdown", (event) => {
    if (isNarrowWindow()) return;
    dragging = true;
    startY = pointerY(event);
    startH = $("sheetWrap").getBoundingClientRect().height;
    handle.classList.add("dragging");
    if (event.pointerId != null && handle.setPointerCapture) handle.setPointerCapture(event.pointerId);
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onUp);
    event.preventDefault();
  });
  const resetSplit = () => {
    clearSplitRatio();
    applySheetGridSplit();
    requestAnimationFrame(fitWritingArea);
  };
  handle.addEventListener("dblclick", resetSplit);
  handle.addEventListener("touchend", (event) => {
    if (dragging) return;
    const now = Date.now();
    if (now - lastTap < 400) {
      resetSplit();
      lastTap = 0;
      event.preventDefault();
    } else lastTap = now;
  });
}

function fitWritingArea() {
  const grid = $("grid");
  const toolbar = $("toolbar");
  const col = grid && grid.querySelector(".col");
  if (!grid || !toolbar || !col || document.body.classList.contains("viewing")) return;
  const density = Number(grid.dataset.density || 4);
  const narrow = window.innerWidth <= 520;
  const base = narrow ? (density >= 24 ? 36 : density >= 12 ? 42 : 46) : MIN_CELL_H;
  grid.style.setProperty("--cell-h", `${base}px`);
  const mpr = applyGridWrap();
  if (!narrow) {
    // 電腦版整頁只有一個捲軸：格子不再裝進固定高度的框，圓點維持固定大小，往下捲就看得到全部小節。
    applySheetGridSplit();
    grid.style.setProperty("--cell-h", `${DESKTOP_CELL_H}px`);
    grid.style.maxHeight = "";
    grid.style.overflowY = "";
  } else {
    // 2026-12-12：手機版格子區也不再有自己的上下捲軸，整頁只有一個捲軸（和節奏感一致）。
    grid.style.maxHeight = "";
    grid.style.overflowY = "";
  }
  const rowCells = [...col.children].filter((el) => el.classList.contains("cell") && !el.classList.contains("slot-hidden"));
  if (!rowCells.length) return;
  grid.querySelectorAll(".columns").forEach((columns) => {
    const sample = columns.querySelector(".cell:not(.slot-hidden):not(.sticking)");
    if (!sample) return;
    const h = sample.getBoundingClientRect().height;
    const box = columns.getBoundingClientRect();
    const sampleTop = sample.getBoundingClientRect().top - box.top;
    columns.querySelectorAll(".track").forEach((track, index) => {
      track.style.top = `${sampleTop + index * h + h / 2}px`;
    });
  });
}

function escapeAttr(value) {
  return String(value).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
}

function pipClass(perBeat, pos) {
  if (perBeat === 12) {
    const sixteenth = pos % 3 === 0;
    const triplet = pos % 4 === 0;
    if (sixteenth && triplet) return "pip-both";
    if (sixteenth) return "pip-16";
    if (triplet) return "pip-3";
  }
  if (perBeat === 24) {
    const sextuplet = pos % 4 === 0;
    const octuplet = pos % 3 === 0;
    if (sextuplet && octuplet) return "pip-both";
    if (sextuplet) return "pip-6";
    if (octuplet) return "pip-8";
  }
  return "";
}

function cellHtml(inst, index, value, shown) {
  const on = value ? `on ${value}` : "off";
  const hidden = shown ? "" : " slot-hidden";
  const sel = state.noteSel && state.noteSel.inst === inst && state.noteSel.index === index ? " note-sel" : "";
  return `<button type="button" class="cell ${inst} ${on}${hidden}${sel}" data-inst="${inst}" data-i="${index}" aria-label="${inst} ${value || "off"}">${markHtml(inst, value, index)}</button>`;
}

// ---- 音符長度加減（補回）：預設編輯模式點音符，底部 ＋／－ 一格一格調長度，不用先按任何模式鍵 ----
// 點已有音符＝選取（不刪除）；再點同一格＝刪除；點空格＝照舊寫上音並選取它。
// 長度規則在 model.adjustNoteLen：－ 縮短補休止符；＋ 放寬、到頂把下一個音推後一格。
const NOTE_INST_LABEL = { hh: "Hi-hat", snare: "Snare", kick: "Kick", tom1: "通鼓 1", tom2: "通鼓 2", tom3: "落地通鼓" };
function noteVoiceOf(inst, index) {
  if (inst === "kick") return "feet";
  if (inst === "hh" && state.groove.hh[index] === "foot_only") return "feet";
  if (inst === "sticking") return null;
  return "hands";
}

// ---- 20261223b：真正 GP8 五線譜編輯模式（拍位串列、拖曳框選、刪休止符、未滿拍紅框、鍵盤續寫） ----
function gpEditActive() {
  // 20261223i：上下分行時也保留 GP8 編輯（選取、Delete／Backspace 刪除）。
  return !state.loopSelecting && !voiceMode && !state.groove.viewMode && state.perm.kind === "none";
}

function gpDrumLanes(g = state.groove) {
  // 20261224d：最上方加入第六線（上加一線）Crash 強音鈸，上下鍵才能走到 Hi-hat 之上。
  const lanes = [{ id: "crash", inst: "hh", crash: true, label: "Crash", step: 10 }, { id: "hh", inst: "hh", label: "Hi-hat", step: 9 }];
  if (g.showToms >= 1) lanes.push({ id: "tom1", inst: "tom1", label: "Tom 1", step: 7 });
  if (g.showToms >= 2) lanes.push({ id: "tom2", inst: "tom2", label: "Tom 2", step: 6 });
  lanes.push({ id: "snare", inst: "snare", label: "小鼓", step: 5 });
  if (g.showToms >= 3) lanes.push({ id: "tom3", inst: "tom3", label: "落地通鼓", step: 3 });
  lanes.push({ id: "kick", inst: "kick", label: "大鼓", step: 1 });
  lanes.push({ id: "hh-foot", inst: "hh", footOnly: true, label: "踩鈸", step: -1 });
  return lanes;
}

function gpCurrentLane(g = state.groove) {
  const lanes = gpDrumLanes(g);
  return lanes.find((l) => l.id === state.gpDrum) || lanes.find((l) => l.id === "snare") || lanes[0];
}

function gpSetDrum(id) {
  const lanes = gpDrumLanes(state.groove);
  const found = lanes.find((l) => l.id === id);
  if (!found) return;
  state.gpDrum = found.id;
  paintNoteLenBar();
  paintGpOverlays();
}

function gpMoveDrum(delta) {
  if (!gpEditActive()) return false;
  gpEnsureCurrentGroove();
  if (!state.gpSel && state.groove.gpMeasures && state.groove.gpMeasures[0] && state.groove.gpMeasures[0].length) {
    state.gpSel = { anchor: { m: 0, b: 0 }, focus: { m: 0, b: 0 } };
  }
  const lanes = gpDrumLanes(state.groove);
  const cur = gpCurrentLane(state.groove);
  const idx = lanes.findIndex((l) => l.id === cur.id);
  const nextIdx = Math.max(0, Math.min(lanes.length - 1, idx + delta));
  state.gpDrum = lanes[nextIdx].id;
  paintNoteLenBar();
  paintGpOverlays();
  return true;
}

function gpBeatHasLane(beat, lane) {
  if (!beat || !beat.notes) return false;
  if (lane.footOnly) return beat.notes.hh === "foot_only";
  // 20261224d：Crash 與 Hi-hat 共用 hh 欄位，Crash 類（crash／crash_tie／crash_roll…）算 Crash 鼓位。
  if (lane.crash) return typeof beat.notes.hh === "string" && beat.notes.hh.startsWith("crash");
  if (lane.inst === "hh") return Boolean(beat.notes.hh && beat.notes.hh !== "foot_only" && !String(beat.notes.hh).startsWith("crash"));
  return Boolean(beat.notes[lane.inst]);
}

function gpToggleCursorDrum() {
  if (!gpEditActive()) return false;
  const g = gpEnsureCurrentGroove();
  const range = gpSelRange(g);
  if (!range) return false;
  const lane = gpCurrentLane(g);
  const next = M.ensureGpMeasures(g);
  const allHave = range.items.every((it) => gpBeatHasLane(next.gpMeasures[it.m] && next.gpMeasures[it.m][it.b], lane));
  const touched = new Set();
  const val = lane.footOnly ? "foot_only" : lane.crash ? "crash" : defaultOn(lane.inst);
  for (const it of range.items) {
    const beat = next.gpMeasures[it.m] && next.gpMeasures[it.m][it.b];
    if (!beat) continue;
    if (allHave) {
      delete beat.notes[lane.inst];
    } else {
      beat.notes[lane.inst] = val;
    }
    touched.add(it.m);
  }
  for (const m of touched) M.syncGpMeasureToGrid(next, m);
  if (!allHave) preview(lane.inst, val);
  commit(next);
  const posText = range.items.length === 1
    ? `第 ${range.focus.m + 1} 小節第 ${range.focus.b + 1} 拍`
    : `${range.items.length} 個拍位`;
  toast(`${allHave ? "已移除" : "已輸入"} ${lane.label}（${posText}）`, 2000);
  return true;
}

function gpCmpPos(a, b) {
  return a.m !== b.m ? a.m - b.m : a.b - b.b;
}

function gpEnsureCurrentGroove() {
  if (!M.gpHasAny(state.groove)) {
    const next = M.ensureGpMeasures(state.groove);
    commit(next, { history: false });
  }
  return state.groove;
}

function gpSelRange(g = state.groove) {
  const sel = state.gpSel;
  if (!sel || !M.gpHasAny(g)) return null;
  const a = sel.anchor;
  const f = sel.focus;
  if (!a || !f) return null;
  const start = gpCmpPos(a, f) <= 0 ? a : f;
  const end = gpCmpPos(a, f) <= 0 ? f : a;
  const items = [];
  for (let m = Math.max(0, start.m); m <= Math.min(g.measures - 1, end.m); m++) {
    const beats = g.gpMeasures[m] || [];
    const b0 = m === start.m ? Math.max(0, start.b) : 0;
    const b1 = m === end.m ? Math.min(beats.length - 1, end.b) : beats.length - 1;
    for (let b = b0; b <= b1; b++) {
      if (beats[b]) items.push({ m, b, beat: beats[b] });
    }
  }
  if (!items.length) return null;
  return { start: { m: items[0].m, b: items[0].b }, end: { m: items[items.length - 1].m, b: items[items.length - 1].b }, focus: f, items };
}

function gpCollectDomBeats() {
  const sheet = $("sheet");
  if (!sheet || !M.gpHasAny(state.groove)) return { beats: [], measureRects: [] };
  const g = state.groove;
  const beats = [];
  const measureRects = [];
  const staffRects = [...sheet.querySelectorAll(".abcjs-staff")]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0);
  const nearestStaff = (cy) => {
    let best = staffRects[0] || null;
    let bestDist = Infinity;
    for (const sr of staffRects) {
      const mid = (sr.top + sr.bottom) / 2;
      const d = Math.abs(cy - mid);
      if (d < bestDist) { bestDist = d; best = sr; }
    }
    return best;
  };
  for (let m = 0; m < g.measures; m++) {
    const gpBeats = g.gpMeasures[m] || [];
    let els = [...sheet.querySelectorAll(`g.abcjs-note.abcjs-mm${m}, g.abcjs-rest.abcjs-mm${m}`)];
    // 20261223i：上下分行時同一拍點在手、腳兩個譜表各畫一次；只取手部聲部（v0），拍點序號才對得上。
    if (g.split) {
      const v0 = els.filter((el) => /(^|\s)abcjs-v0(\s|$)/.test(el.getAttribute("class") || ""));
      if (v0.length) els = v0;
    }
    let minL = Infinity, maxR = -Infinity, staffRef = null;
    for (let b = 0; b < gpBeats.length; b++) {
      const el = els[b];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const sr = nearestStaff(cy);
      if (!staffRef && sr) staffRef = sr;
      const top = sr ? Math.min(r.top, sr.top - 10) : r.top;
      const bottom = sr ? Math.max(r.bottom, sr.bottom + 10) : r.bottom;
      minL = Math.min(minL, r.left);
      maxR = Math.max(maxR, r.right);
      beats.push({
        m, b, el,
        left: r.left, right: r.right, top, bottom, cx, cy,
        staffTop: sr ? sr.top : r.top,
        staffBottom: sr ? sr.bottom : r.bottom,
        isRest: !Object.keys(gpBeats[b].notes || {}).length,
      });
    }
    if (!Number.isFinite(minL)) {
      // Empty measure (x32 placeholder) — fall back to barline or rest/mm element bounds
      const anyEl = sheet.querySelector(`.abcjs-mm${m}`);
      if (anyEl) {
        const r = anyEl.getBoundingClientRect();
        const sr = nearestStaff(r.top + r.height / 2);
        minL = r.left;
        maxR = Math.max(r.right, r.left + 48);
        staffRef = sr;
      }
    }
    if (Number.isFinite(minL) && staffRef) {
      measureRects.push({
        m,
        left: minL - 8,
        right: Math.max(maxR + 8, minL + 44),
        top: staffRef.top - 14,
        bottom: staffRef.bottom + 14,
      });
    }
  }
  return { beats, measureRects };
}

function paintGpOverlays() {
  try { paintGpGridSel(); } catch { /* ignore */ }
  const overlay = sheetLoopOverlay();
  if (!overlay) return;
  overlay.querySelectorAll(".gp-sel-box, .gp-bar-warn").forEach((el) => el.remove());
  const g = state.groove;
  if (!M.gpHasAny(g) || voiceMode || printing || state.perm.kind !== "none") return;
  const sheet = $("sheet");
  if (!sheet) return;
  const sheetRect = sheet.getBoundingClientRect();
  const { beats, measureRects } = gpCollectDomBeats();

  // 1. Draw red warning box + badge on any unfinished or overfull measure
  for (const mr of measureRects) {
    const st = M.gpMeasureStatus(g, mr.m);
    if (st.diff === 0) continue;
    const box = document.createElement("div");
    box.className = "gp-bar-warn";
    box.dataset.m = String(mr.m);
    box.style.left = `${mr.left - sheetRect.left + sheet.scrollLeft}px`;
    box.style.width = `${Math.max(40, mr.right - mr.left)}px`;
    box.style.top = `${mr.top - sheetRect.top + sheet.scrollTop}px`;
    box.style.height = `${Math.max(28, mr.bottom - mr.top)}px`;
    // 20261223d：只留細紅框，不再壓紅色差拍文字標籤
    box.title = `第 ${mr.m + 1} 小節：${st.label}`;
    overlay.appendChild(box);
  }

  // 2. Draw orange GP8 selection boxes on selected beats in edit mode
  if (!gpEditActive()) return;
  const range = gpSelRange(g);
  if (!range) return;
  const selSet = new Set(range.items.map((it) => `${it.m}:${it.b}`));
  const focusKey = `${range.focus.m}:${range.focus.b}`;
  for (const db of beats) {
    const key = `${db.m}:${db.b}`;
    if (!selSet.has(key)) continue;
    const box = document.createElement("div");
    box.className = "gp-sel-box" + (key === focusKey ? " cursor" : "");
    box.dataset.m = String(db.m);
    box.dataset.b = String(db.b);
    const padX = 5;
    box.style.left = `${db.left - padX - sheetRect.left + sheet.scrollLeft}px`;
    box.style.width = `${Math.max(18, db.right - db.left + padX * 2)}px`;
    box.style.top = `${db.top - sheetRect.top + sheet.scrollTop}px`;
    box.style.height = `${Math.max(24, db.bottom - db.top)}px`;
    if (key === focusKey) {
      const lane = gpCurrentLane(g);
      const stepPx = Math.max(1, (db.staffBottom - db.staffTop) / 8);
      const laneY = db.staffBottom - lane.step * stepPx;
      // 20261224d：不再把紅框夾在選取框內（原本上緣夾在 4px，Hi-hat／Crash 會被壓回第 5 線附近），照鼓位真實高度畫。
      const relY = laneY - db.top;
      const marker = document.createElement("div");
      marker.className = "gp-drum-cursor";
      marker.dataset.drum = lane.id;
      marker.title = `目前游標鼓位：${lane.label}（Enter 輸入／切換，上下鍵換鼓）`;
      marker.style.top = `${relY}px`;
      box.appendChild(marker);
    }
    overlay.appendChild(box);
  }
}

function gpBeatSummary(beat) {
  const n = beat.notes || {};
  const names = [];
  if (n.hh) names.push(n.hh === "foot_only" ? "踩鈸" : "Hi-hat");
  if (n.tom1) names.push("Tom 1");
  if (n.tom2) names.push("Tom 2");
  if (n.snare) names.push("小鼓");
  if (n.tom3) names.push("落地通鼓");
  if (n.kick) names.push("大鼓");
  return names.length ? names.join("＋") : "休止符";
}

function gpNearestBeatAtPoint(point) {
  const { beats, measureRects } = gpCollectDomBeats();
  if (!beats.length && !measureRects.length) return null;
  // Prefer beats on the same vertical staff band first
  let best = null;
  let bestScore = Infinity;
  for (const db of beats) {
    const inY = point.y >= db.top - 16 && point.y <= db.bottom + 16;
    const dy = inY ? Math.abs(point.y - (db.top + db.bottom) / 2) * 0.15 : Math.abs(point.y - db.cy) * 4;
    const dx = point.x >= db.left - 4 && point.x <= db.right + 4 ? 0 : Math.min(Math.abs(point.x - db.left), Math.abs(point.x - db.right));
    const score = dx + dy;
    if (score < bestScore) { bestScore = score; best = db; }
  }
  if (best && bestScore < 140) return best;
  // Check empty measure rects
  for (const mr of measureRects) {
    if (point.x >= mr.left - 12 && point.x <= mr.right + 12 && point.y >= mr.top - 16 && point.y <= mr.bottom + 16) {
      return { m: mr.m, b: -1, staffTop: mr.top + 14, staffBottom: mr.bottom - 14, emptyMeasure: true };
    }
  }
  return best;
}

// 20261229R24：編輯模式只有點在五線譜（含上下一點的鼓位）或實際音符、休止符上才移動游標。
function gpIsStaffEditPoint(point, touch) {
  const sheet = $("sheet");
  if (!sheet) return true;
  const staffs = Array.from(sheet.querySelectorAll(".abcjs-staff"))
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  if (!staffs.length) return true;
  for (const r of staffs) {
    const stepPx = Math.max(1, r.height / 8);
    if (point.x >= r.left && point.x <= r.right
        && point.y >= r.top - stepPx * (touch ? 3.6 : 3.2)
        && point.y <= r.bottom + stepPx * (touch ? 1.5 : 1)) return true;
  }
  const pad = touch ? 6 : 3;
  const marks = sheet.querySelectorAll(
    "g.abcjs-note .abcjs-notehead, g.abcjs-note .abcjs-stem, g.abcjs-rest, .abcjs-beam-elem"
  );
  for (const el of marks) {
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    if (point.x >= r.left - pad && point.x <= r.right + pad
        && point.y >= r.top - pad && point.y <= r.bottom + pad) return true;
  }
  return false;
}

// 20261230R27：只有從五線譜（含實際音符、休止符、符桿）開始，才能選取。
function sheetSelectionStart(point, touch) {
  if (gpEditActive()) return gpIsStaffEditPoint(point, touch);
  const sheet = $("sheet");
  if (!sheet) return true;
  const staffs = Array.from(sheet.querySelectorAll(".abcjs-staff"))
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  if (!staffs.length) return true;
  for (const r of staffs) {
    const pad = Math.max(4, r.height / 8) * (touch ? 1.5 : 1);
    if (point.x >= r.left && point.x <= r.right
        && point.y >= r.top - pad && point.y <= r.bottom + pad) return true;
  }
  const pad = touch ? 6 : 3;
  const marks = sheet.querySelectorAll(
    "g.abcjs-note .abcjs-notehead, g.abcjs-note .abcjs-stem, g.abcjs-rest, .abcjs-beam-elem, g.abcjs-note [data-name^='flags.']"
  );
  for (const el of marks) {
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    if (point.x >= r.left - pad && point.x <= r.right + pad
        && point.y >= r.top - pad && point.y <= r.bottom + pad) return true;
  }
  return false;
}

function sheetDragOrigin() {
  const sheet = $("sheet");
  const r = sheet.getBoundingClientRect();
  return { x: r.left - sheet.scrollLeft, y: r.top - sheet.scrollTop, width: r.width, svg: sheet.querySelector("svg") };
}

// 拖曳期間譜面捲動、移位或重畫時，換算成同一組座標；邊界附近加少量遲滯，避免來回跳動。
function stableSheetDragSelection(drag, point) {
  const now = sheetDragOrigin();
  if (!drag.origin) drag.origin = now;
  if (drag.origin.svg !== now.svg || Math.abs(drag.origin.width - now.width) > 1) {
    const fresh = buildSheetAnchors();
    if (fresh) {
      const oldStartX = drag.startX - drag.origin.x;
      const oldStartY = drag.startY - drag.origin.y;
      const scale = drag.origin.width > 0 ? now.width / drag.origin.width : 1;
      drag.startX = now.x + oldStartX * scale;
      drag.startY = now.y + oldStartY * scale;
      drag.anchors = fresh;
      drag.origin = now;
      // 其他程式仍用 startX/startY，更新後需把後續計算基準設成目前畫面。
    }
  }
  const dx = now.x - drag.origin.x;
  const dy = now.y - drag.origin.y;
  const a = { x: drag.startX, y: drag.startY };
  const b = { x: point.clientX - dx, y: point.clientY - dy };
  const next = sheetSelectionFromPoints(drag.anchors, a, b);
  const prev = drag.sel;
  if (!prev || !next || (prev.startQ === next.startQ && prev.endQ === next.endQ)) return next;
  const sys = sheetSystemAt(drag.anchors, b.y);
  const marks = sys.points.map((p) => p.x).filter((x) => Number.isFinite(x));
  let spacing = Infinity;
  for (let i = 1; i < marks.length; i++) {
    const d = marks[i] - marks[i - 1];
    if (d > 1 && marks[i - 1] <= b.x + 40 && marks[i] >= b.x - 40) spacing = Math.min(spacing, d);
  }
  const h = Math.min(8, (Number.isFinite(spacing) ? spacing : 30) * 0.22);
  if (h <= 0) return next;
  for (const offset of [-h, h]) {
    const nearby = sheetSelectionFromPoints(drag.anchors, a, { x: b.x + offset, y: b.y });
    if (nearby && nearby.startQ === prev.startQ && nearby.endQ === prev.endQ) return prev;
  }
  return next;
}

function gpClearSelectionFromBlank() {
  const hadSelection = !!(state.gpSel || state.noteSel);
  state.gpSel = null;
  state.noteSel = null;
  if (state.loopSel || loopPending) {
    applyLoopSel(null, true);
    labelLoopAnchor = null;
    loopPending = null;
  }
  if (hadSelection) {
    document.querySelectorAll("#grid .cell.note-sel").forEach((el) => el.classList.remove("note-sel"));
  }
  paintNoteLenBar();
  paintGpOverlays();
  paintSheetNoteSel();
}

function gpClickAt(point) {
  if (!gpEditActive()) return;
  if (!gpIsStaffEditPoint(point, !!point.touch)) {
    gpClearSelectionFromBlank();
    return;
  }
  gpEnsureCurrentGroove();
  const hit = gpNearestBeatAtPoint(point);
  if (!hit) return;
  const g = state.groove;
  const stepPx = Math.max(1, (hit.staffBottom - hit.staffTop) / 8);
  const step = Math.max(-2, Math.min(13, Math.round((hit.staffBottom - point.y) / stepPx)));
  const clickedLane = sheetRowInst(step, false);
  state.gpDrum = clickedLane;

  if (hit.emptyMeasure) {
    const next = M.ensureGpMeasures(g);
    next.gpMeasures[hit.m].push({ dur: 24, notes: {}, lyric: "" });
    M.syncGpMeasureToGrid(next, hit.m);
    state.gpSel = { anchor: { m: hit.m, b: 0 }, focus: { m: hit.m, b: 0 } };
    commit(next);
    toast(`已選取第 ${hit.m + 1} 小節（鼓位：${gpCurrentLane(next).label}，按 Enter 輸入音符）`, 2200);
    return;
  }
  const pos = { m: hit.m, b: hit.b };
  if (point.shiftKey && state.gpSel && state.gpSel.anchor) {
    state.gpSel = { anchor: state.gpSel.anchor, focus: pos };
    paintNoteLenBar();
    paintGpOverlays();
    return;
  }
  // 20261223c GP8 手感：單點永遠只做「選取拍位＋鼓位」，絕不直接加音或刪音；按 Enter 才輸入／切換，Delete 才刪除。
  state.gpSel = { anchor: pos, focus: pos };
  state.noteSel = null;
  paintNoteLenBar();
  paintGpOverlays();
  singleFollowGpCursor();
}

function stableGpDrag(drag, curPt) {
  const now = sheetDragOrigin();
  const origin = drag.origin || now;
  const start = { x: drag.startX + now.x - origin.x, y: drag.startY + now.y - origin.y };
  const cur = state.gpSel;
  if (cur && cur.focus && drag.gpLast) {
    const { beats } = gpCollectDomBeats();
    const hit = gpNearestBeatAtPoint(curPt);
    if (hit && (hit.m !== cur.focus.m || hit.b !== cur.focus.b)) {
      const previous = beats.find((b) => b.m === drag.gpLast.focus.m && b.b === drag.gpLast.focus.b);
      const h = previous ? Math.min(8, Math.max(2, Math.abs(previous.cx - hit.cx) * 0.22)) : 4;
      for (const dx of [-h, h]) {
        const near = gpNearestBeatAtPoint({ x: curPt.x + dx, y: curPt.y });
        if (near && near.m === drag.gpLast.focus.m && near.b === drag.gpLast.focus.b
            && cur.focus.m === drag.gpLast.focus.m && cur.focus.b === drag.gpLast.focus.b) return;
      }
      // 已不在原先選取附近，使用新位置。
    }
    if (hit && hit.m === cur.focus.m && hit.b === cur.focus.b) return;
  }
  gpDragSelectRange(start, curPt);
  if (state.gpSel) drag.gpLast = { anchor: state.gpSel.anchor, focus: state.gpSel.focus };
}

function gpDragSelectRange(startPt, curPt) {
  const { beats } = gpCollectDomBeats();
  if (!beats.length) return;
  const startHit = gpNearestBeatAtPoint(startPt);
  const endHit = gpNearestBeatAtPoint(curPt);
  if (!startHit || !endHit || startHit.b < 0 || endHit.b < 0) return;
  state.gpSel = {
    anchor: { m: startHit.m, b: startHit.b },
    focus: { m: endHit.m, b: endHit.b },
  };
  state.noteSel = null;
  paintNoteLenBar();
  paintGpOverlays();
}

function gpDeleteSelected() {
  // 20261224b：照 Guitar Pro 8 兩段刪除。
  // 第 1 段：選取範圍內目前聲部還有音符 → 原地清成休止符（保留位置與時值），後面音符與游標都不移動。
  // 第 2 段：選取範圍內目前聲部已經全部是休止符 → 把「整拍（手部＋腳部）都空」的拍點移除，後面拍點往前遞補。
  // 上下分行：目前聲部已空、另一聲部還有音符時不移除該拍點，避免誤刪另一聲部。
  // 小節只剩 1 個拍點時不再移除，保留 1 個休止符，游標夾在有效索引內。
  if (!gpEditActive()) return false;
  const g = gpEnsureCurrentGroove();
  const range = gpSelRange(g);
  if (!range) return false;
  const next = M.ensureGpMeasures(g);
  const touched = new Set();
  // 上下分行時，游標停在腳部鼓位（大鼓／踩鈸）就看腳部，停在手部鼓位就看手部；一般模式看整拍。
  const lane = gpCurrentLane(g);
  const laneFeet = !!(lane && (lane.footOnly || lane.inst === 'kick'));
  const voice = g.split ? (laneFeet ? 'feet' : 'hands') : 'all';
  const voiceHas = (beat) => {
    const n = (beat && beat.notes) || {};
    if (voice === 'feet') return !!(n.kick || n.hh === 'foot_only');
    if (voice === 'hands') {
      if (['snare', 'tom1', 'tom2', 'tom3'].some((k) => n[k])) return true;
      return !!(n.hh && n.hh !== 'foot_only');
    }
    return Object.keys(n).some((k) => n[k]);
  };
  const beatHasAny = (beat) => {
    const n = (beat && beat.notes) || {};
    return Object.keys(n).some((k) => n[k]);
  };
  const items = range.items.filter(({ m, b }) => next.gpMeasures[m] && next.gpMeasures[m][b]);
  if (!items.length) return false;
  // 20261229R21：框選一段（兩個以上拍位）時，刪除只把框到的拍位原地清成休止符，
  // 保留時值、小節拍數不變、後面不往前擠；單選一顆維持原本兩段刪除。
  if (items.length > 1) {
    let changed = false;
    for (const { m, b } of items) {
      const beat = next.gpMeasures[m][b];
      if (beat.notes && Object.keys(beat.notes).length) { beat.notes = {}; changed = true; }
      touched.add(m);
    }
    if (changed) {
      for (const m of touched) M.syncGpMeasureToGrid(next, m);
      commit(next);
    }
    return true;
  }
  const what = voice === 'feet' ? '腳部' : voice === 'hands' ? '手部' : '';
  const anyVoiceNotes = items.some(({ m, b }) => voiceHas(next.gpMeasures[m][b]));
  if (anyVoiceNotes) {
    // ---- 第 1 段：原地清成休止符 ----
    let changed = false;
    for (const { m, b } of items) {
      const beat = next.gpMeasures[m][b];
      const n = beat.notes || {};
      if (voice === 'all') {
        if (Object.keys(n).length) { beat.notes = {}; changed = true; }
      } else if (voice === 'feet') {
        if (n.kick) { delete n.kick; changed = true; }
        if (n.hh === 'foot_only') { delete n.hh; changed = true; }
        beat.notes = n;
      } else {
        for (const k of ['snare', 'tom1', 'tom2', 'tom3']) {
          if (n[k]) { delete n[k]; changed = true; }
        }
        if (n.hh && n.hh !== 'foot_only') { delete n.hh; changed = true; }
        beat.notes = n;
      }
      touched.add(m);
    }
    if (changed) {
      for (const m of touched) M.syncGpMeasureToGrid(next, m);
      commit(next);
    }
    toast(`已將 ${items.length} 拍${what}原地改為休止符（後面音符不移動；再按一次刪除可移除休止符）`, 2600);
    return true;
  }
  // ---- 第 2 段：移除休止符拍點 ----
  const removable = items.filter(({ m, b }) => !beatHasAny(next.gpMeasures[m][b]));
  const otherVoiceKept = items.length - removable.length;
  // 由後往前移除，索引才不會跑掉；每個小節至少保留 1 個拍點
  let removed = 0;
  let keptLast = 0;
  for (let i = removable.length - 1; i >= 0; i--) {
    const { m, b } = removable[i];
    const arr = next.gpMeasures[m];
    if (!arr || !arr[b]) continue;
    if (arr.length <= 1) { keptLast += 1; continue; }
    arr.splice(b, 1);
    removed += 1;
    touched.add(m);
  }
  const sm = range.start.m;
  const rem = next.gpMeasures[sm] || [];
  if (rem.length) {
    const nb = Math.max(0, Math.min(range.start.b, rem.length - 1));
    state.gpSel = { anchor: { m: sm, b: nb }, focus: { m: sm, b: nb } };
  } else {
    state.gpSel = null;
  }
  if (removed) {
    for (const m of touched) M.syncGpMeasureToGrid(next, m);
    commit(next);
    const st = M.gpMeasureStatus(next, sm);
    toast(`已刪除 ${removed} 個休止符，後面拍點往前遞補${st.label ? `（第 ${sm + 1} 小節 ${st.label}）` : ""}`, 2400);
  } else if (keptLast) {
    toast("小節至少要保留 1 個拍點，已保留這個休止符", 2200);
  } else if (otherVoiceKept) {
    toast("這一拍另一個聲部還有音符，不移除拍點（避免誤刪另一聲部）", 2400);
  }
  return true;
}

function gpMakeRestSelected() {
  if (!gpEditActive()) return false;
  const g = gpEnsureCurrentGroove();
  const range = gpSelRange(g);
  if (!range) return false;
  const next = M.ensureGpMeasures(g);
  const touched = new Set();
  for (const { m, b } of range.items) {
    if (next.gpMeasures[m] && next.gpMeasures[m][b]) {
      next.gpMeasures[m][b].notes = {};
      touched.add(m);
    }
  }
  for (const m of touched) M.syncGpMeasureToGrid(next, m);
  commit(next);
  toast(`已將 ${range.items.length} 拍改為休止符（保留拍位長度）`, 2200);
  return true;
}

function gpAdjustDurSelected(delta) {
  if (!gpEditActive()) return false;
  const g = gpEnsureCurrentGroove();
  const range = gpSelRange(g);
  if (!range) return false;
  const next = M.ensureGpMeasures(g);
  const touched = new Set();
  let changed = false;
  for (const { m, b } of range.items) {
    const beat = next.gpMeasures[m] && next.gpMeasures[m][b];
    if (!beat) continue;
    const oldDur = beat.dur;
    const nd = M.gpStepDur(beat.dur, delta);
    if (nd !== beat.dur) {
      beat.dur = nd;
      const arr = next.gpMeasures[m];
      if (nd < oldDur) {
        // 縮短時值：空出來的時間補成休止符，小節拍數不變，後面才有位置可以繼續輸入。
        let startTick = 0;
        for (let i = 0; i < b; i++) startTick += arr[i].dur || 0;
        const rests = M.gpSplitRestTicks(oldDur - nd, startTick + nd, M.gpBeatTicks(next));
        arr.splice(b + 1, 0, ...rests);
      } else if (nd > oldDur) {
        // 延長時值：只吃掉後面的休止符，不吃掉後面的音符。
        let need = nd - oldDur;
        let j = b + 1;
        while (need > 0 && j < arr.length) {
          const nb = arr[j];
          const empty = !nb.notes || !Object.keys(nb.notes).length;
          if (!empty) break;
          if (nb.dur <= need) {
            need -= nb.dur;
            arr.splice(j, 1);
          } else {
            nb.dur -= need;
            need = 0;
          }
        }
      }
      touched.add(m);
      changed = true;
    }
  }
  if (!changed) {
    toast(delta > 0 ? "已經是最長時值（全音符）" : "已經是最短時值（32分音符）", 2000);
    return true;
  }
  for (const m of touched) M.syncGpMeasureToGrid(next, m);
  commit(next);
  const firstBeat = next.gpMeasures[range.start.m][range.start.b];
  const st = M.gpMeasureStatus(next, range.start.m);
  toast(`時值已改為 ${M.gpDurLabel(firstBeat.dur)}${st.label ? `（第 ${range.start.m + 1} 小節 ${st.label}）` : ""}`, 2400);
  return true;
}

function gpToggleDotSelected() {
  if (!gpEditActive()) return false;
  const g = gpEnsureCurrentGroove();
  const range = gpSelRange(g);
  if (!range) return false;
  const next = M.ensureGpMeasures(g);
  const touched = new Set();
  for (const { m, b } of range.items) {
    const beat = next.gpMeasures[m] && next.gpMeasures[m][b];
    if (!beat) continue;
    const nd = M.gpToggleDot(beat.dur);
    if (nd !== beat.dur) { beat.dur = nd; touched.add(m); }
  }
  if (!touched.size) { toast("此拍位時值不支援附點切換", 2000); return true; }
  for (const m of touched) M.syncGpMeasureToGrid(next, m);
  commit(next);
  return true;
}

function gpToggleTripletSelected() {
  if (!gpEditActive()) return false;
  const g = gpEnsureCurrentGroove();
  const range = gpSelRange(g);
  if (!range) return false;
  const next = M.ensureGpMeasures(g);
  // 20261230 半拍三連音：16 分音符時值按三連音鍵，只把所在半拍改成 16 分三連音；再按一次改回。
  if (M.gpHalfTripletSelected(next, range.items)) {
    commit(next);
    toast("已切換所在半拍的 16 分三連音", 2000);
    return true;
  }
  const touched = new Set();
  for (const { m, b } of range.items) {
    const beat = next.gpMeasures[m] && next.gpMeasures[m][b];
    if (!beat) continue;
    const nd = M.gpToggleTriplet(beat.dur);
    if (nd !== beat.dur) { beat.dur = nd; touched.add(m); }
  }
  if (!touched.size) { toast("此拍位時值請先切到 4分／8分／16分再切換三連音", 2200); return true; }
  for (const m of touched) M.syncGpMeasureToGrid(next, m);
  commit(next);
  return true;
}

function gpCopySelected() {
  if (!gpEditActive()) return false;
  const g = gpEnsureCurrentGroove();
  const range = gpSelRange(g);
  if (!range) return false;
  state.gpClip = range.items.map((it) => M.cloneGpBeat(it.beat));
  paintNoteLenBar();
  toast(`已複製 ${state.gpClip.length} 拍`, 2000);
  return true;
}

function gpPasteAtCursor() {
  if (!gpEditActive()) return false;
  if (!state.gpClip || !state.gpClip.length) { toast("剪貼簿是空的，請先框選拍位按「複製」", 2200); return true; }
  const g = gpEnsureCurrentGroove();
  const range = gpSelRange(g);
  const next = M.ensureGpMeasures(g);
  const targetM = range ? range.start.m : 0;
  const insertAt = range ? range.start.b + 1 : (next.gpMeasures[targetM] || []).length;
  const clones = state.gpClip.map(M.cloneGpBeat);
  if (range && range.items.length > 1) {
    // Replace selection in start measure
    for (let i = range.items.length - 1; i >= 0; i--) {
      const { m, b } = range.items[i];
      if (next.gpMeasures[m]) next.gpMeasures[m].splice(b, 1);
    }
    next.gpMeasures[targetM].splice(range.start.b, 0, ...clones);
    state.gpSel = { anchor: { m: targetM, b: range.start.b }, focus: { m: targetM, b: range.start.b + clones.length - 1 } };
  } else {
    next.gpMeasures[targetM].splice(insertAt, 0, ...clones);
    state.gpSel = { anchor: { m: targetM, b: insertAt }, focus: { m: targetM, b: insertAt + clones.length - 1 } };
  }
  M.syncGpMeasureToGrid(next, targetM);
  commit(next);
  toast(`已貼上 ${clones.length} 拍到第 ${targetM + 1} 小節`, 2200);
  return true;
}

function gpMoveCursor(dir) {
  if (!gpEditActive()) return false;
  setTimeout(singleFollowGpCursor, 0);
  const g = gpEnsureCurrentGroove();
  if (!state.gpSel || !state.gpSel.focus) {
    if (g.gpMeasures[0] && g.gpMeasures[0].length) {
      state.gpSel = { anchor: { m: 0, b: 0 }, focus: { m: 0, b: 0 } };
      paintNoteLenBar();
      paintGpOverlays();
    }
    return true;
  }
  let { m, b } = state.gpSel.focus;
  if (dir < 0) {
    if (b > 0) b--;
    else if (m > 0) {
      m--;
      b = Math.max(0, (g.gpMeasures[m] || []).length - 1);
    }
    state.gpSel = { anchor: { m, b }, focus: { m, b } };
    paintNoteLenBar();
    paintGpOverlays();
    return true;
  }
  // dir > 0: move right, or append new beat / next measure just like GP8!
  const beats = g.gpMeasures[m] || [];
  if (b + 1 < beats.length) {
    const cur = beats[b];
    const nxt = beats[b + 1];
    const nextEmpty = nxt && (!nxt.notes || !Object.keys(nxt.notes).length);
    // 下一格是比較長的休止符時，依目前這顆的時值切開，八分音符才能一格一格往後寫。
    if (cur && nextEmpty && nxt.dur > cur.dur && cur.dur >= 3) {
      const next = M.ensureGpMeasures(g);
      const arr = next.gpMeasures[m];
      let startTick = 0;
      for (let i = 0; i <= b; i++) startTick += arr[i].dur || 0;
      const pieces = [];
      let left = arr[b + 1].dur;
      let pos = startTick;
      while (left > 0) {
        const take = Math.min(cur.dur, left);
        pieces.push({ dur: take, notes: {}, lyric: "" });
        left -= take;
        pos += take;
      }
      arr.splice(b + 1, 1, ...pieces);
      M.syncGpMeasureToGrid(next, m);
      state.gpSel = { anchor: { m, b: b + 1 }, focus: { m, b: b + 1 } };
      commit(next);
      return true;
    }
    b++;
    state.gpSel = { anchor: { m, b }, focus: { m, b } };
    paintNoteLenBar();
    paintGpOverlays();
    return true;
  }
  const st = M.gpMeasureStatus(g, m);
  if (st.diff < 0) {
    // Measure not full yet: append a new beat using current beat's duration
    const curDur = (beats[b] && beats[b].dur) || 12;
    const next = M.ensureGpMeasures(g);
    next.gpMeasures[m].push({ dur: curDur, notes: {}, lyric: "" });
    M.syncGpMeasureToGrid(next, m);
    const nb = next.gpMeasures[m].length - 1;
    state.gpSel = { anchor: { m, b: nb }, focus: { m, b: nb } };
    commit(next);
    return true;
  }
  // Measure is full: advance to next measure (or auto-append a new measure if at the end!)
  if (m + 1 < g.measures) {
    const nextM = m + 1;
    state.gpSel = { anchor: { m: nextM, b: 0 }, focus: { m: nextM, b: 0 } };
    paintNoteLenBar();
    paintGpOverlays();
    return true;
  }
  if (g.measures < M.MAX_MEASURES) {
    const next = M.addMeasure(g);
    const nm = next.measures - 1;
    const beatTicks = M.gpBeatTicks(next);
    next.gpMeasures[nm] = Array.from({ length: next.top }, () => ({ dur: beatTicks, notes: {}, lyric: "" }));
    M.syncGpMeasureToGrid(next, nm);
    state.gpSel = { anchor: { m: nm, b: 0 }, focus: { m: nm, b: 0 } };
    commit(next);
    toast(`已接續開啟第 ${nm + 1} 小節`, 2000);
  }
  return true;
}

function gpShortDurLabel(dur) {
  const base = { 4: 6, 9: 6, 8: 12, 18: 12, 16: 24, 36: 24, 72: 48 }[dur] || dur;
  const lab = M.gpDurLabel(base);
  return lab === "全音符" ? "全" : lab;
}

function paintNoteLenBar() {
  const bar = $("noteLenBar");
  if (!bar) return;
  // 20261223e：手機／平板不顯示底部 GP8 輸入工具列（直接點下方圓圈圈編輯）
  if (isTouchCompact()) {
    bar.hidden = true;
    document.body.classList.remove("note-len-open");
    try { paintGpOverlays(); } catch { /* ignore */ }
    return;
  }
  const g = state.groove;
  if (gpEditActive() && M.gpHasAny(g)) {
    const range = gpSelRange(g);
    if (!range) {
      bar.hidden = true;
      document.body.classList.remove("note-len-open");
      try { paintGpOverlays(); } catch { /* ignore */ }
      return;
    }
    const first = range.items[0];
    const last = range.items[range.items.length - 1];
    const st = M.gpMeasureStatus(g, first.m);
    // 20261223d：極簡單行編輯列，不顯示標題、教學文字、鼓名列與差拍紅字
    bar.classList.add("gp-slim");
    const multi = range.items.length > 1;
    bar.classList.toggle("gp-multi", multi);
    bar.setAttribute("aria-label", multi
      ? `已框選 ${range.items.length} 拍`
      : `第 ${first.m + 1} 小節第 ${first.b + 1} 拍｜${gpBeatSummary(first.beat)}`);
    $("noteLenCells").textContent = gpShortDurLabel(first.beat.dur);
    $("noteLenVal").title = `目前時值：${M.gpDurLabel(first.beat.dur)}`;
    const dotBtn = $("gpDotBtn");
    if (dotBtn) dotBtn.classList.toggle("on", [9, 18, 36, 72].includes(first.beat.dur));
    const tripBtn = $("gpTripBtn");
    if (tripBtn) tripBtn.classList.toggle("on", [4, 8, 16].includes(first.beat.dur));
    const curLane = gpCurrentLane(g);
    const focusBeat = (g.gpMeasures[range.focus.m] && g.gpMeasures[range.focus.m][range.focus.b]) || first.beat;
    const hasCurDrum = gpBeatHasLane(focusBeat, curLane);
    const enterBtn = $("gpEnterBtn");
    if (enterBtn) {
      enterBtn.textContent = "輸入";
      enterBtn.hidden = multi;
      enterBtn.title = (hasCurDrum ? `移除 ${curLane.label}` : `輸入 ${curLane.label}`) + "（鍵盤 Enter）";
    }

    bar.hidden = false;
    document.body.classList.add("note-len-open");
    try { paintGpOverlays(); } catch { /* ignore */ }
    return;
  }
  bar.hidden = true;
  document.body.classList.remove("note-len-open");
  try { paintGpOverlays(); } catch { /* ignore */ }
}
function selectNote(inst, index) {
  state.noteSel = { inst, index };
  paintNoteLenBar();
}
function adjustSelectedNoteLen(delta) {
  const sel = state.noteSel;
  if (!sel) return;
  const voice = noteVoiceOf(sel.inst, sel.index);
  const result = M.adjustNoteLen(state.groove, sel.index, voice, delta);
  if (!result.changed) {
    toast(
      result.reason === "min"
        ? "已經是最短一格，不能再縮短"
        : result.reason === "beat-end"
          ? "這個音已延到這一拍結束，不能再延長（跨拍延長目前不支援）"
          : "這一格沒有音符，先點格子寫上音",
      3200
    );
    return;
  }
  if (state.perm.kind !== "none") state.perm.kind = "none";
  commit(result.groove);
  toast(
    delta > 0
      ? result.merged
        ? `已延長到 ${result.len} 格（下一個音合併進來了，不對按「復原」）`
        : result.pushed
          ? `已延長到 ${result.len} 格（下一個音往後推一格）`
          : `已延長到 ${result.len} 格`
      : `已縮短到 ${result.len} 格（後面補休止符）`,
    2600
  );
}

function markHtml(inst, value, index) {
  if (inst === "sticking") {
    if (!value) return "·";
    if (value === "C") return M.countSyllable(state.groove, index);
    if (value === "RL") return "R/L";
    return value;
  }
  if (inst === "hh") {
    const glyph = {
      null: "×",
      normal: "×",
      half: "×",
      open: "×",
      closed_plus: "×",
      foot_only: "+",
      accent: "›",
      crash: "✱",
      crash_tie: "✱",
      crash_roll: "✱",
      ride: "◉",
      ride_accent: "◉",
      ride_bell: "◆",
      ride_bell_accent: "◆",
      cow_bell: "⌂",
      cow_bell_accent: "⌂",
      stacker: "≡",
      stacker_accent: "≡",
      crash_accent: "✱",
      crash_tie_accent: "✱",
      crash_roll_accent: "✱",
      click: "○",
      click_accent: "●",
    }[value || null];
    const mod = { half: "ø", open: "o", closed_plus: "+", crash_tie: "—", crash_tie_accent: "—", crash_roll: "∿", crash_roll_accent: "∿", ride_accent: "›", ride_bell_accent: "›", cow_bell_accent: "›", stacker_accent: "›", crash_accent: "›" }[value] || "";
    return `<span class="mark">${glyph || "×"}</span>${mod ? `<i class="hat-mod">${mod}</i>` : ""}`;
  }
  if (inst === "snare") {
    const glyph = { xstick: "×", buzz: "z", flam: "♫", drag: "××", accent: "›" }[value] || "";
    const paren = value === "ghost" ? `<i class="ghost-paren left">(</i><i class="ghost-paren right">)</i>` : "";
    return `<span class="head"></span><span class="mark">${glyph}</span>${paren}`;
  }
  if (inst === "kick") {
    const splash = value === "splash" || value === "both" || value === "foot_open";
    const mod = value === "foot_open" ? `<i class="hat-mod">o</i>` : "";
    return `<span class="head"></span><span class="mark">${splash ? "×" : ""}</span>${mod}`;
  }
  return `<span class="head"></span><span class="mark"></span>`;
}

let noteTimer = 0;
function scheduleNotation() {
  clearTimeout(noteTimer);
  noteTimer = setTimeout(renderNotation, 30);
}

let phoneBarsPerLine = 1;

function renderNotation() {
  anchorPageScrollNow();
  if ($("grid") && state.groove) applyGridWrap();
  const g = sourceGroove();
  const text = state.abcDirty ? $("abc").value : "";
  const host = $("sheet");
  host.classList.add("wide");
  const hostWidth = Math.max(280, $("sheetWrap").clientWidth - 16);
  const roomy = g.division <= 16;
  const narrow = window.innerWidth <= 520;
  const compactType = window.innerWidth <= 600;
  const hasAnnot =
    (g.lyrics && g.lyrics.some((word) => String(word || "").trim())) ||
    (g.showStickings && g.sticking && g.sticking.some(Boolean));
  // abcjs default is 12pt, drawn as 16 units (then ~29px after the desktop fit).
  // 18pt is 1.5×. 20pt already lifted a four-letter word into a second lane at 1280.
  // Phones keep the default so the tighter systems do not get more crowded.
  const annotSize = compactType ? 12 : 18;
  const staffSep = !compactType && hasAnnot ? 16 : 8;
  const scale = narrow && !printing
    ? roomy ? 1.18 : g.division >= 48 ? 0.92 : 1.02
    : 1;
  // abcjs draws the 5 lines at a fixed size inside `staffwidth`, then we fit
  // that line to the card. A full-width engraving stays about 40px tall.
  // Engraving narrower, then fitting, brings the lines and noteheads up to
  // about 75px — the size a teacher can read from a laptop.
  // 2026-12-04：譜面自己決定每一行放幾小節（最多 4 小節），依螢幕寬度與每小節的格子密度；
  // 密的小節（32 分、連音、混合 12）放少一點，行數平均分配，最後一行不會只剩一小節被拉很長。
  const layoutWidth = printing ? printing.width : hostWidth;
  // 2026-12-11：電腦版預設一行四小節（16 分音符的小節剛好放四個）；手機寬度不夠就自動排少一點（一到兩小節）。
  const capacity = printing ? printing.capacity : Math.max(8, Math.floor(layoutWidth / (narrow ? 20 : 12)));
  // 老師 2026-12-11 定案：自動換行只排 4 小節或 2 小節。電腦寬度夠排 4，不夠排 2；手機先試一行 2 小節。
  const systems = narrow && !printing
    ? M.planSystems(g, { maxBars: 2, capacity: 16, minBars: 1 })
    : M.planSystems(g, { maxBars: 4, capacity, minBars: 2 });
  phoneBarsPerLine = Math.max(...systems);
  const lineWeight = (() => {
    let at = 0;
    let best = 0;
    for (const count of systems) {
      let w = 0;
      for (let m = at; m < at + count; m++) w += M.barWeight(g, m);
      best = Math.max(best, w);
      at += count;
    }
    return best;
  })();
  // Vocal 模式（非排列練習時）：五線譜畫標記的拍點音符＋音符下方歌詞，不畫鼓。
  const voiceStaff = voiceMode && state.perm.kind === "none";
  const text2 = state.abcDirty ? text : M.toAbc(g, { systems, voiceMode: voiceStaff, melodyStaff: voiceStaff && melodyStaffOn });
  if (!state.abcDirty) $("abc").value = text2;
  // 畫的寬度：至少是版面的 56%（字和符頭夠大），格子越密就畫越寬，避免音符擠在一起重疊。
  const width = printing
    ? Math.round(Math.max(700, lineWeight * 11 + 60))
    : narrow
      ? Math.round(Math.max(hostWidth, lineWeight * 9 + 40))
      : Math.round(Math.min(layoutWidth * 1.15, Math.max(layoutWidth * 0.56, lineWeight * 11 + 60)));
  const sheetText = text2
    .replace(/%%staffsep \d+/, `%%staffsep ${staffSep}`)
    .replace(/%%sysstaffsep \d+/, `%%sysstaffsep ${staffSep}`)
    .replace(/\nK:[^\n]+/, (m) => `\n%%annotationfont * ${annotSize}\n%%barnumbers 1${m}`);
  try {
    const tunes = window.ABCJS.renderAbc("sheet", sheetText, {
      add_classes: true,
      accentAbove: true,
      oneSvgPerLine: !!printing,
      staffwidth: width,
      paddingleft: 0,
      paddingright: 0,
      scale,
      format: {
        annotationfont: `* ${annotSize}`,
      },
      selectionColor: "#bdebdd",
    });
    const warnings = (tunes || [])
      .flatMap((t) => t.warnings || [])
      .map((w) => String(w).replace(/<[^>]+>/g, ""));
    $("warnings").hidden = warnings.length === 0;
    $("warnings").textContent = warnings.join("\n");
  } catch (error) {
    $("warnings").hidden = false;
    $("warnings").textContent = `The chart could not be drawn. ${error.message || error}`;
  }
  enlargeNoteheads();
  if (voiceStaff && melodyStaffOn && !state.abcDirty) paintUnpitchedMelodyNotes();
  // 人聲音符不是鼓，不畫幽靈音／開鈸等鼓記號上去。
  if (!state.abcDirty && !voiceStaff) paintRockschoolMarks(sourceGroove());
  shrinkShortLastLine();
  layoutAllStaffText();
  try { paintSheetLoopSel(state.perm.kind === "none" ? loopPending || normalizedLoopSel() : null, null, true); } catch { /* 對位失敗就不畫藍底，格子上的框選仍在 */ }
  try { paintSheetNoteSel(); paintGpOverlays(); } catch { /* 對位失敗就不畫橘框，格子上的選取仍在 */ }
  requestAnimationFrame(() => {
    fitWritingArea();
    anchorPageScrollNow();
    // 20270102：五線譜畫完、格子尺寸也調完後，在同一個影格內把參考點放回原位，
    // 不要等到 80ms 後才修正，否則中間那幾格畫面會先上下跳再彈回。
    if (pageScrollHold) releasePageScroll();
  });
  scheduleBarNow();
}

// 目前小節提示：譜面上方固定一條，捲動譜面或格子區時更新「第 N 小節」。
let barNowSource = "sheet";
let barNowRaf = 0;

function barFloatHeight() {
  const bar = $("barNow");
  return bar && bar.classList.contains("float") ? bar.offsetHeight : 0;
}

function currentBarFromSheet() {
  const sheet = $("sheet");
  const svg = sheet && sheet.querySelector("svg");
  if (!svg) return 1;
  const box = sheet.getBoundingClientRect();
  const limitTop = Math.max(box.top, barFloatHeight());
  const els = svg.querySelectorAll("g.abcjs-note, g.abcjs-rest");
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    if (r.bottom <= limitTop + (box.bottom - limitTop) * 0.35 || r.top >= box.bottom || r.right <= box.left + 2 || r.left >= box.right) continue;
    const m = /abcjs-mm(\d+)/.exec(el.getAttribute("class") || "");
    if (m) return Number(m[1]) + 1;
  }
  return 1;
}

function currentBarFromGrid() {
  const grid = $("grid");
  const list = grid ? grid.querySelectorAll(".measure") : [];
  if (!list.length) return 1;
  const gb = grid.getBoundingClientRect();
  const limitTop = Math.max(gb.top, barFloatHeight());
  for (let i = 0; i < list.length; i++) {
    if (list[i].getBoundingClientRect().bottom > limitTop + 40) return i + 1;
  }
  return list.length;
}

function updateBarNow() {
  barNowRaf = 0;
  const bar = $("barNow");
  const wrap = $("barNowWrap");
  if (!bar || !wrap || !state.groove) return;
  const narrow = window.innerWidth <= 520;
  // 20261223h：只在五線譜區還看得到時才浮動；捲到下方格子區就不浮，避免蓋住「貼整句歌詞」或格子
  const sheetBox = ($("sheetWrap") || wrap).getBoundingClientRect();
  const rootCs = getComputedStyle(document.documentElement);
  const floatTop = (parseFloat(rootCs.getPropertyValue("--playerH")) || 92) + (parseFloat(rootCs.getPropertyValue("--loopBarH")) || 0) + 6;
  const sheetStillVisible = sheetBox.bottom > Math.max(floatTop, 0) + bar.offsetHeight + 8;
  bar.classList.toggle("float", narrow && wrap.getBoundingClientRect().top < 0 && sheetStillVisible);
  const total = state.groove.measures;
  let n;
  if (barNowSource === "grid") n = currentBarFromGrid();
  else n = currentBarFromSheet();
  n = Math.max(1, Math.min(total, n));
  $("barNowNum").textContent = String(n);
  {
    // 20261223：手機預設收合格子，五線譜上方「第 N 小節」旁也放「＋前插小節」，插在目前小節前面。
    const wrap = $("barNowWrap");
    let top = document.getElementById("insertBeforeNow");
    if (wrap && !top) {
      wrap.style.display = "flex";
      wrap.style.alignItems = "center";
      wrap.style.gap = "8px";
      top = document.createElement("button");
      top.type = "button";
      top.id = "insertBeforeNow";
      top.className = "insert-before-now noprint";
      top.dataset.action = "insert-measure-before";
      top.style.cssText = "height:28px;padding:0 10px;border:1.5px solid #8a6d1f;border-radius:14px;background:#fff;color:#5a4710;font:inherit;font-size:13px;font-weight:800;line-height:1;white-space:nowrap;cursor:pointer;touch-action:manipulation;";
      wrap.appendChild(top);
    }
    if (top) {
      top.dataset.m = String(Math.max(0, n - 1));
      top.textContent = "＋前插小節";
      top.title = `在目前的第 ${n} 小節前面插入一個空白小節`;
      top.setAttribute("aria-label", top.title);
      top.hidden = state.groove.measures >= M.MAX_MEASURES;
    }
  }
  $("barNowTotal").textContent = ` / 共 ${total} 小節`;
  bar.dataset.bar = String(n);
}

function scheduleBarNow(source) {
  if (source) barNowSource = source;
  if (!barNowRaf) barNowRaf = requestAnimationFrame(updateBarNow);
}

function bindBarNow() {
  document.addEventListener("scroll", (event) => {
    const t = event.target;
    const el = t && t.nodeType === 1 ? t : null;
    if (el && el.closest("#grid")) scheduleBarNow("grid");
    else if (el && el.closest("#sheetWrap")) scheduleBarNow("sheet");
    else {
      // 整頁捲動（手機）：譜面還看得到就跟譜面，否則跟格子區。
      const sb = $("sheet").getBoundingClientRect();
      scheduleBarNow(sb.bottom > barFloatHeight() + 40 ? "sheet" : "grid");
    }
  }, true);
  window.addEventListener("resize", () => scheduleBarNow());
}

// abcjs 的小節號從第 2 小節才開始標；這裡補上第 1 小節，樣式和位置對齊其他小節號。
function addFirstBarNumber(svg) {
  if (svg.querySelector(".abcjs-bar-number.first-bar-no")) return;
  const staff = svg.querySelector(".abcjs-staff");
  if (!staff) return;
  const box = staff.getBBox();
  const ref = svg.querySelector(".abcjs-bar-number");
  const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
  text.setAttribute("class", "abcjs-bar-number first-bar-no abcjs-l0 abcjs-m0 abcjs-v0");
  text.setAttribute("data-name", "bar-number");
  text.setAttribute("stroke", "none");
  text.setAttribute("font-size", ref ? ref.getAttribute("font-size") : "19");
  text.setAttribute("font-style", "italic");
  text.setAttribute("font-family", "Times New Roman");
  text.setAttribute("text-anchor", "middle");
  text.setAttribute("x", "5.25");
  text.setAttribute("y", String(box.y - 5.53));
  text.textContent = "1";
  // 20261223i：手機一行一小節時，第 2 小節的小節號在第二行；第 1 小節的標籤要放進第一行，
  // 否則防重疊位移第二行時會把「第1小節」一起帶走，並在第一、二行之間撐出大空白。
  const firstWrap = svg.querySelector(":scope > g.abcjs-staff-wrapper");
  (firstWrap || (ref ? ref.parentNode : svg)).appendChild(text);
}

// 譜面小節號改成「第N小節」加底色標籤，和拍號（4/4）明顯不同；只加在譜面外，不影響音符。
function labelBarNumbers(svg) {
  svg.querySelectorAll(".bar-label-bg").forEach((el) => el.remove());
  svg.querySelectorAll("text.abcjs-bar-number").forEach((t) => {
    const n = (t.textContent || "").replace(/\D/g, "") || t.getAttribute("data-n");
    if (!n) return;
    t.setAttribute("data-n", n);
    while (t.firstChild) t.removeChild(t.firstChild);
    t.textContent = `第${n}小節`;
    const x0 = Number(t.getAttribute("x")) || 0;
    t.removeAttribute("font-style");
    t.setAttribute("font-family", "'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif");
    t.setAttribute("font-weight", "800");
    t.setAttribute("font-size", "10");
    t.setAttribute("y", String((Number(t.getAttribute("y")) || 0) - 30));
    t.setAttribute("fill", "#1b3a2c");
    t.setAttribute("text-anchor", "start");
    t.setAttribute("x", String(x0 < 40 ? 4 : x0 - 6));
    let box;
    try { box = t.getBBox(); } catch { return; }
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("class", "bar-label-bg rs-mark");
    rect.setAttribute("data-label-m", String(Number(n) - 1));
    t.setAttribute("data-label-m", String(Number(n) - 1));
    rect.setAttribute("x", String(box.x - 4));
    rect.setAttribute("y", String(box.y - 1));
    rect.setAttribute("width", String(box.width + 8));
    rect.setAttribute("height", String(box.height + 2));
    rect.setAttribute("rx", "7");
    rect.setAttribute("fill", "#ffe08a");
    t.parentNode.insertBefore(rect, t);
  });
}

// 20261230R30：旋律譜上有標記、但還沒選音高的拍點，畫成灰色叉號音符。
function paintUnpitchedMelodyNotes() {
  const parsed = parseAbcTokens();
  if (!parsed) return;
  const g = sourceGroove();
  const unpitched = new Map();
  const pitched = new Set();
  for (let i = 0; i < (g.voiceMarks || []).length; i++) {
    if (!g.voiceMarks[i]) continue;
    if (M.hasBeatDivs(g) && !M.isVisibleIndex(g, i)) continue;
    const key = Math.round(M.slotTimeQuarters(g, i) * 1000000);
    if (M.normalizePitch(g.pitches && g.pitches[i])) pitched.add(key);
    else unpitched.set(key, i);
  }
  if (!unpitched.size) return;
  const groups = new Map();
  document.querySelectorAll("#sheet g.abcjs-note, #sheet g.abcjs-rest").forEach((el) => {
    if (el.classList.contains("abcjs-grace") || el.closest(".abcjs-grace")) return;
    const cls = el.getAttribute("class") || "";
    const mm = /(?:^|\s)abcjs-mm(\d+)(?:\s|$)/.exec(cls);
    if (!mm) return;
    const m = Number(mm[1]);
    if (!groups.has(m)) groups.set(m, []);
    groups.get(m).push(el);
  });
  const tokenGroups = new Map();
  for (const t of parsed.tokens) {
    if (!tokenGroups.has(t.measure)) tokenGroups.set(t.measure, []);
    tokenGroups.get(t.measure).push(t);
  }
  const NS = "http://www.w3.org/2000/svg";
  for (const [m, els] of groups) {
    const all = tokenGroups.get(m) || [];
    const visible = all.filter((t) => !t.hidden);
    const tokens = els.length === all.length ? all : els.length === visible.length ? visible : null;
    if (!tokens) continue;
    els.forEach((el, k) => {
      const t = tokens[k];
      const key = Math.round(t.q * 1000000);
      if (t.rest || !unpitched.has(key) || pitched.has(key)) return;
      el.classList.add("melody-unpitched");
      el.setAttribute("data-unpitched-i", String(unpitched.get(key)));
      const title = document.createElementNS(NS, "title");
      title.textContent = "尚未選音高的拍點";
      el.appendChild(title);
      for (const child of el.children) {
        if (child.classList.contains("abcjs-annotation")) continue;
        child.style.fill = "#777777";
        if (child.getAttribute("stroke") && child.getAttribute("stroke") !== "none") child.style.stroke = "#777777";
      }
      const head = el.querySelector(".abcjs-notehead");
      if (head) {
        const box = head.getBBox();
        const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
        const r = 4.6;
        head.setAttribute("d", "M " + (cx-r) + " " + (cy-r) + " L " + (cx+r) + " " + (cy+r) + " M " + (cx-r) + " " + (cy+r) + " L " + (cx+r) + " " + (cy-r));
        head.style.fill = "none";
        head.style.stroke = "#666666";
        head.style.strokeWidth = "2.4";
        head.style.strokeLinecap = "round";
      }
      el.querySelectorAll(".abcjs-accidental").forEach((acc) => { acc.style.display = "none"; });
    });
  }
}

function enlargeNoteheads() {
  // 列印時 abcjs 每一行畫成一張 svg（oneSvgPerLine），所以每張都要處理。
  const all = [...document.querySelectorAll("#sheet svg")];
  if (!all.length) return;
  addFirstBarNumber(all.find((svg) => svg.querySelector(".abcjs-staff")) || all[0]);
  all.forEach(enlargeNoteheadsIn);
}

function enlargeNoteheadsIn(svg) {
  labelBarNumbers(svg);
  svg.querySelectorAll(".abcjs-notehead").forEach((path) => {
    const box = path.getBBox();
    if (!box.width || !box.height) return;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const drawn = path.getAttribute("d") || "";
    const cross = drawn.includes("l ");
    const scale = cross ? 1.28 : 1.08;
    if (cross) path.classList.add("is-cross");
    path.setAttribute("transform", `translate(${cx} ${cy}) scale(${scale}) translate(${-cx} ${-cy})`);
  });
  revealStaffTop(svg);
}

function paintRockschoolMarks(groove) {
  const all = [...document.querySelectorAll("#sheet svg")];
  if (!all.length) return;
  const marks = M.staffMarks(groove);
  const notes = all.flatMap((svg) => [...svg.querySelectorAll("g.abcjs-note")]).filter(
    (note) => !note.classList.contains("abcjs-grace") && !note.closest(".abcjs-grace")
  );
  if (marks.length !== notes.length) return;
  notes.forEach((note, index) => paintNoteMarks(note, marks[index]));
  all.forEach((svg) => revealStaffTop(svg));
}

function paintNoteMarks(note, mark) {
  const heads = [...note.querySelectorAll(".abcjs-notehead")];
  heads.forEach((head) => {
    const name = head.getAttribute("data-name");
    const spec = name && mark.heads[name];
    if (!spec) return;
    const box = headBox(head);
    if (spec.hide) {
      head.style.display = "none";
      if (heads.length === 1) {
        [...note.children].forEach((el) => {
          if (!el.classList.contains("rs-mark")) el.style.display = "none";
        });
      }
    }
    if (spec.ghost) parenthesis(note, box);
    if (spec.rim) ring(note, box.x, box.y, box.rx * 1.15, box.ry * 1.2);
    if (spec.buzz) buzzMark(note, box);
    if (spec.footOpen || spec.open) circleAbove(note, box, false);
    if (spec.half) circleAbove(note, box, true);
    if (spec.plus) plusMark(note, box.x - (spec.hide ? 0 : 0.3), spec.hide ? box.y : box.top - 3.6, spec.hide ? 2.7 : 2.35);
    if (spec.tie) tieMark(note, box);
    if (spec.roll) rollMark(note, box);
  });
  if (mark.floatPlus) {
    const anchor = heads[0] ? headBox(heads[0]) : null;
    const y = staffHatY(note);
    if (anchor && y != null) plusMark(note, anchor.x, y, 2.4);
  }
}

function headBox(head) {
  const box = head.getBBox();
  const scale = head.classList.contains("is-cross") ? 1.28 : 1.08;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  return {
    x,
    y,
    rx: (box.width / 2) * scale,
    ry: (box.height / 2) * scale,
    top: y - (box.height / 2) * scale,
  };
}

function staffHatY(note) {
  const wrap = note.closest(".abcjs-staff-wrapper");
  const staff = wrap && wrap.querySelector(".abcjs-staff");
  if (!staff) return null;
  const ys = [...staff.querySelectorAll("path")].map((path) => path.getBBox().y).sort((a, b) => a - b);
  if (ys.length < 2) return null;
  const space = (ys[ys.length - 1] - ys[0]) / (ys.length - 1);
  return ys[0] - space * 0.46;
}

function svgEl(parent, name, attrs) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", name);
  el.setAttribute("class", "rs-mark");
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  parent.appendChild(el);
  return el;
}

function parenthesis(parent, box) {
  const gap = box.rx + 2.5;
  const ry = Math.max(box.ry + 2.1, 5.2);
  const bow = 3.5;
  svgEl(parent, "path", {
    d: `M ${box.x - gap} ${box.y - ry} C ${box.x - gap - bow} ${box.y - ry * 0.2} ${box.x - gap - bow} ${box.y + ry * 0.2} ${box.x - gap} ${box.y + ry}`,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.05",
    "stroke-linecap": "round",
  });
  svgEl(parent, "path", {
    d: `M ${box.x + gap} ${box.y - ry} C ${box.x + gap + bow} ${box.y - ry * 0.2} ${box.x + gap + bow} ${box.y + ry * 0.2} ${box.x + gap} ${box.y + ry}`,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.05",
    "stroke-linecap": "round",
  });
}

function ring(parent, cx, cy, rx, ry) {
  svgEl(parent, "ellipse", {
    cx,
    cy,
    rx,
    ry,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "0.9",
  });
}

function circleAbove(parent, box, slash) {
  const r = 3.05;
  const cx = box.x - 0.35;
  const cy = box.top - r - 0.45;
  ring(parent, cx, cy, r, r);
  if (!slash) return;
  svgEl(parent, "line", {
    x1: cx - r * 0.92,
    y1: cy + r * 0.92,
    x2: cx + r * 0.92,
    y2: cy - r * 0.92,
    stroke: "currentColor",
    "stroke-width": "1.15",
    "stroke-linecap": "round",
  });
}

function plusMark(parent, x, y, arm) {
  svgEl(parent, "line", {
    x1: x - arm,
    y1: y,
    x2: x + arm,
    y2: y,
    stroke: "currentColor",
    "stroke-width": "0.95",
    "stroke-linecap": "round",
  });
  svgEl(parent, "line", {
    x1: x,
    y1: y - arm,
    x2: x,
    y2: y + arm,
    stroke: "currentColor",
    "stroke-width": "0.95",
    "stroke-linecap": "round",
  });
}

function buzzMark(parent, box) {
  const stem = parent.querySelector(".abcjs-stem");
  let x = box.x + box.rx + 1;
  let y = box.y;
  if (stem) {
    const b = stem.getBBox();
    x = b.x + b.width + 0.4;
    y = b.y + b.height * 0.62;
  }
  const text = svgEl(parent, "text", {
    x,
    y,
    fill: "currentColor",
    "font-size": "8.5",
    "font-family": "Times New Roman, serif",
    "font-style": "italic",
  });
  text.textContent = "z";
}

function tieMark(parent, box) {
  const x = box.x + box.rx + 0.4;
  const y = box.y;
  svgEl(parent, "path", {
    d: `M ${x} ${y} C ${x + 5} ${y - 3.4} ${x + 12} ${y - 3.4} ${x + 16} ${y - 0.4}`,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "0.85",
    "stroke-linecap": "round",
  });
}

function rollMark(parent, box) {
  const x = box.x + box.rx + 1.2;
  const y = box.y - 0.4;
  let d = `M ${x} ${y}`;
  for (let i = 0; i < 3; i++) d += ` q 1.7 -2.3 3.4 0 q 1.7 2.3 3.4 0`;
  svgEl(parent, "path", {
    d,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "0.9",
    "stroke-linecap": "round",
  });
}


// 2026-12-11：最後一行小節數比上面少時，不要被拉滿整寬；把最後一行水平縮到每個小節和上面幾行差不多寬。
// 音符、休止符、譜號等記號只移動不變形；符桿、符槓、譜線才跟著縮。
function shrinkShortLastLine() {
  const svgs = [...document.querySelectorAll('#sheet svg')];
  const report = [];
  const units = [];
  for (const svg of svgs) {
    const wrappers = [...svg.querySelectorAll(':scope > g.abcjs-staff-wrapper')];
    const groups = wrappers.length ? wrappers : [svg];
    for (const w of groups) {
    const staves = [...w.querySelectorAll('.abcjs-staff')].map(s => s.getBBox());
    if (!staves.length) continue;
    const right = Math.max(...staves.map(b => b.x + b.width));
    const left = Math.min(...staves.map(b => b.x));
    const ms = new Set();
    w.querySelectorAll('[class*="abcjs-mm"]').forEach(e => { const m = /abcjs-mm(\d+)/.exec(e.getAttribute('class')); if (m) ms.add(+m[1]); });
    units.push({ w, left, right, bars: ms.size });
    }
  }
  if (units.length < 2) return report;
  const ref = units.reduce((a, b) => (b.bars > a.bars ? b : a), units[0]);
  for (const last of units.slice(-1)) {
    if (!(last.bars < ref.bars) || last.bars === 0) continue;
    // 20261230R28：前一行為手動換行時，最後一行保留原本的整行寬度。
    const indices = [];
    last.w.querySelectorAll('[class*="abcjs-mm"]').forEach(e => {
      const m = /abcjs-mm(\d+)/.exec(e.getAttribute('class'));
      if (m) indices.push(+m[1]);
    });
    const first = indices.length ? Math.min(...indices) : 0;
    const groove = sourceGroove();
    if (first > 0 && M.hasBreakAfter(groove, first - 1)) continue;
    const f = last.bars / ref.bars;
    const targetRight = ref.left + f * (ref.right - ref.left);
    const span = last.right - last.left;
    if (span <= 0) continue;
    const s = (targetRight - last.left) / span;
    if (!(s > 0 && s < 0.999)) continue;
    // 20261230R27：譜號與拍號區保持原寬，只壓縮後面的拍位間距。
    let prefixRight = last.left;
    last.w.querySelectorAll(".abcjs-clef, .abcjs-time-signature, .abcjs-key-signature").forEach((group) => {
      group.querySelectorAll("path").forEach((el) => {
        const b = el.getBBox();
        if (b.width > 0) prefixRight = Math.max(prefixRight, b.x + b.width);
      });
    });
    const firstMusic = [...last.w.querySelectorAll("g.abcjs-note, g.abcjs-rest")][0];
    if (firstMusic && prefixRight > last.left) {
      const fb = firstMusic.getBBox();
      prefixRight = Math.max(last.left, Math.min(fb.x, prefixRight + 4));
    }
    const x0 = prefixRight;
    const lineScale = (targetRight - x0) / Math.max(1, last.right - x0);
    let ratio = lineScale > 0 && lineScale < 1 ? lineScale : s;
    const noteAxis = (g) => {
      const head = g.querySelector('.abcjs-notehead, .abcjs-rest, [data-name^="rests."]');
      const b = g.getBBox();
      let ax = b.x + b.width / 2;
      if (head) {
        try {
          const hb = head.getBBox();
          ax = hb.x + hb.width / 2;
          if (head.getAttribute('transform')) {
            const m = g.getCTM(), hm = head.getCTM();
            if (m && hm) {
              const pt = g.ownerSVGElement.createSVGPoint();
              pt.x = ax; pt.y = hb.y + hb.height / 2;
              ax = pt.matrixTransform(m.inverse().multiply(hm)).x;
            }
          }
        } catch (e) {}
      }
      return ax;
    };
    // 密集音符與重音需要空間時，讓最後一行寬一點，避免記號互相重疊。
    {
      const wm = last.w.getScreenCTM();
      if (wm) {
        const inv = wm.inverse();
        const localRect = (el) => {
          const r = el.getBoundingClientRect();
          const p1 = el.ownerSVGElement.createSVGPoint(), p2 = el.ownerSVGElement.createSVGPoint();
          p1.x = r.left; p1.y = r.top; p2.x = r.right; p2.y = r.bottom;
          const a = p1.matrixTransform(inv), c = p2.matrixTransform(inv);
          return { l: a.x, r: c.x, t: a.y, b: c.y };
        };
        const voices = new Map();
        last.w.querySelectorAll('g.abcjs-note, g.abcjs-rest').forEach((g) => {
          if (g.closest('.abcjs-grace')) return;
          const v = (g.getAttribute('class') || '').match(/abcjs-v(\d+)/);
          const key = v ? v[1] : '0';
          if (!voices.has(key)) voices.set(key, []);
          const glyphs = [...g.querySelectorAll('path, text')]
            .filter((el) => !el.classList.contains('abcjs-stem'))
            .map(localRect).filter((r) => r.r > r.l && r.b > r.t);
          voices.get(key).push({ ax: noteAxis(g), glyphs });
        });
        voices.forEach((list) => {
          list.sort((a, c) => a.ax - c.ax);
          for (let i = 0; i + 1 < list.length; i++) {
            const a = list[i], c = list[i + 1], dx = c.ax - a.ax;
            if (dx <= 0.5) continue;
            a.glyphs.forEach((ga) => c.glyphs.forEach((gc) => {
              if (Math.min(ga.b, gc.b) - Math.max(ga.t, gc.t) <= 0 || ga.r > gc.l + 0.5) return;
              const gap = Math.min(1.5 / Math.max(0.1, wm.a), gc.l - ga.r);
              const need = ((ga.r - a.ax) - (gc.l - c.ax) + gap) / dx;
              if (need > ratio) ratio = Math.min(1, need);
            }));
          }
          const end = list[list.length - 1];
          if (end && last.right - end.ax > 0.5) {
            end.glyphs.forEach((ga) => {
              const need = (ga.r - end.ax + 2) / (last.right - end.ax);
              if (ga.r <= last.right && need > ratio) ratio = Math.min(1, need);
            });
          }
        });
      }
    }
    const isGlyph = (el) => {
      const c = el.getAttribute('class') || '';
      return el.tagName === 'text' || /abcjs-notehead|abcjs-rest|abcjs-accidental|abcjs-dots|abcjs-decoration|abcjs-grace|rs-mark|abcjs-chord|abcjs-annotation|abcjs-triplet|abcjs-clef|abcjs-time-signature|abcjs-tempo|abcjs-bar-number/.test(c);
    };
    const mapX = (x) => x <= x0 ? x : x0 + (x - x0) * ratio;
    const walk = (el) => {
      for (const ch of [...el.children]) {
        const tag = ch.tagName.toLowerCase();
        if (tag === 'g' || tag === 'a') {
          // group: if it's a glyph container handle below; recurse always except glyph groups handled specially
          if (/abcjs-(note|rest)\b/.test(ch.getAttribute('class') || '') ) { handleNote(ch); continue; }
          if (/abcjs-bar\b/.test(ch.getAttribute('class') || '')) {
            const b = ch.getBBox();
            shiftEl(ch, mapX(b.x + b.width / 2) - (b.x + b.width / 2));
            continue;
          }
          walk(ch); continue;
        }
        handleLeaf(ch);
      }
    };
    const shiftEl = (el, dx) => { if (Math.abs(dx) > 1e-6) el.setAttribute('transform', (`translate(${dx} 0) ` + (el.getAttribute('transform') || '')).trim()); };
    const handleLeaf = (el) => {
      const tag = el.tagName.toLowerCase();
      const c = el.getAttribute('class') || '';
      if (tag === 'text') { const x = parseFloat(el.getAttribute('x')); if (Number.isFinite(x)) el.setAttribute('x', mapX(x)); 
        el.querySelectorAll('tspan').forEach(ts => { const tx = parseFloat(ts.getAttribute('x')); if (Number.isFinite(tx)) ts.setAttribute('x', mapX(tx)); }); return; }
      if (/abcjs-staff\b/.test(c) || /abcjs-staff /.test(c + ' ')) {
        // staff lines: shorten
      }
      if (tag === 'path' || tag === 'line' || tag === 'rect' || tag === 'polygon' || tag === 'polyline') {
        if (el.parentNode && el.parentNode.classList && el.parentNode.classList.contains('abcjs-staff')) { shortenStaff(el); return; }
        if (el.closest('.abcjs-clef, .abcjs-time-signature, .abcjs-tempo, .abcjs-staff-extra')) { return; }
        if (isGlyph(el)) { let b; try { b = el.getBBox(); } catch (e) { return; } shiftEl(el, mapX(b.x) - b.x); return; }
        if (bWidthRigid(el)) { const b = el.getBBox(); shiftEl(el, mapX(b.x + b.width / 2) - (b.x + b.width / 2)); return; }
        scalePathX(el); return;
      }
    };
    const bWidthRigid = (el) => /^(rests\.|flags\.|articulations\.|ornaments\.)/.test(el.getAttribute('data-name') || '');
    const shortenStaff = (el) => {
      const d = el.getAttribute('d');
      if (d) {
        // path like M x y L x2 y ...; scale all x coords
        const nd = d.replace(/(-?\d*\.?\d+(?:e-?\d+)?)([ ,]+-?\d*\.?\d+(?:e-?\d+)?)/g, (mm, x, rest) => `${mapX(parseFloat(x))}${rest}`);
        el.setAttribute('d', nd); return;
      }
      if (el.hasAttribute('x1')) { el.setAttribute('x1', mapX(parseFloat(el.getAttribute('x1')))); el.setAttribute('x2', mapX(parseFloat(el.getAttribute('x2')))); }
    };
    const scalePathX = (el) => {
      const tag = el.tagName.toLowerCase();
      if (tag === 'path') {
        const d = el.getAttribute('d') || '';
        // scale absolute x coordinates; handle commands
        const nd = transformPath(d); el.setAttribute('d', nd); return;
      }
      if (tag === 'line') { el.setAttribute('x1', mapX(+el.getAttribute('x1'))); el.setAttribute('x2', mapX(+el.getAttribute('x2'))); return; }
      if (tag === 'rect') { const x = +el.getAttribute('x'), w = +el.getAttribute('width'); el.setAttribute('x', mapX(x)); el.setAttribute('width', w * ratio); return; }
    };
    const transformPath = (d) => {
      const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) || [];
      let out = []; let cmd = ''; let i = 0;
      const numsFor = { M:2,L:2,T:2,H:1,V:1,C:6,S:4,Q:4,A:7,Z:0 };
      while (i < tokens.length) {
        const t = tokens[i];
        if (/[a-zA-Z]/.test(t)) { cmd = t; out.push(t); i++; continue; }
        const up = cmd.toUpperCase(); const rel = cmd !== up; const n = numsFor[up] ?? 2;
        const args = tokens.slice(i, i + n).map(Number);
        if (up === 'H') { args[0] = rel ? args[0] * ratio : mapX(args[0]); }
        else if (up === 'V' || up === 'Z') { }
        else if (up === 'A') { args[0] *= s; if (!rel) args[5] = mapX(args[5]); else args[5] *= s; }
        else {
          for (let k = 0; k < n; k += 2) { args[k] = rel ? args[k] * ratio : mapX(args[k]); }
        }
        out.push(...args.map(v => Math.round(v * 1000) / 1000)); i += n;
      }
      return out.join(' ');
    };
    const movedStems = [];
    const originalBeams = [...last.w.querySelectorAll('.abcjs-beam-elem')]
      .filter((el) => !el.closest('g.abcjs-note, g.abcjs-rest'))
      .map((el) => ({ el, d: el.getAttribute('d'), b: el.getBBox(), transform: el.getAttribute('transform') || '' }));
    const handleNote = (g) => {
      // 整個音符／休止符（含符桿、符尾、重音）一起平移，保留原本形狀。
      let b; try { b = g.getBBox(); } catch (e) { return; }
      const ax = noteAxis(g);
      const dx = mapX(ax) - ax;
      g.querySelectorAll('.abcjs-stem').forEach((stem) => {
        if (stem.closest('g.abcjs-note') !== g) return;
        const sb = stem.getBBox();
        movedStems.push({ x: sb.x + sb.width / 2, top: sb.y, bottom: sb.y + sb.height, dx });
      });
      shiftEl(g, dx);
    };
    walk(last.w);
    // 符槓兩端跟著平移後的符桿，避免符槓脫離音符。
    originalBeams.forEach(({ el, d, b, transform }) => {
      const stems = movedStems.filter((st) => st.x >= b.x - 1.5 && st.x <= b.x + b.width + 1.5
        && st.bottom >= b.y - 2 && st.top <= b.y + b.height + 2).sort((a, c) => a.x - c.x);
      if (!stems.length) return;
      const first = stems[0], end = stems[stems.length - 1];
      const k = end.x - first.x > 0.5 ? (end.x + end.dx - first.x - first.dx) / (end.x - first.x) : 1;
      const offset = first.x + first.dx - k * first.x;
      if (d != null) el.setAttribute('d', d);
      el.setAttribute('transform', ('translate(' + offset + ' 0) scale(' + k + ' 1) ' + transform).trim());
    });
    report.push({ bars: last.bars, refBars: ref.bars, s });
  }
  return report;
}

function revealStaffTop(svg) {
  const sheet = svg.closest("#sheet");
  if (!sheet) return;
  // abcjs `scale` is a CSS transform, so the ink draws outside the layout
  // box and the card below stays empty. Drop the transform and size the
  // svg from the ink instead.
  // paintRockschoolMarks calls this again after the transform is gone, so
  // remember the engraving zoom (phone uses 1.18) on the svg.
  let zoom = parseFloat(svg.dataset.staffZoom || "");
  if (!zoom) {
    zoom = parseFloat((String(svg.style.transform || "").match(/scale\(\s*([\d.]+)/) || [])[1] || "1") || 1;
    svg.dataset.staffZoom = String(zoom);
  }
  svg.style.transform = "none";
  const layoutW = parseFloat(svg.getAttribute("width")) || sheet.clientWidth || 1;
  const layoutH = parseFloat(svg.getAttribute("height")) || layoutW;
  if (!svg.getAttribute("viewBox")) svg.setAttribute("viewBox", `0 0 ${layoutW} ${layoutH}`);
  const view = svg.viewBox.baseVal;
  let minY = Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  svg.querySelectorAll(".abcjs-staff, .abcjs-note, .abcjs-clef, .abcjs-time-signature, .abcjs-tempo, .abcjs-beam, .abcjs-ledger, .abcjs-decoration, .rs-mark, text").forEach((el) => {
    let box;
    try { box = el.getBBox(); } catch { return; }
    if (!box || (!box.width && !box.height)) return;
    minY = Math.min(minY, box.y);
    maxY = Math.max(maxY, box.y + box.height);
    minX = Math.min(minX, box.x);
    maxX = Math.max(maxX, box.x + box.width);
  });
  if (!(minY < maxY) || !view.width) return;
  const padTop = window.innerWidth <= 600 ? 3 : 4;
  const padBottom = window.innerWidth <= 600 ? 5 : 6;
  const padX = 2;
  const nextY = minY - padTop;
  const nextH = maxY - minY + padTop + padBottom;
  const inkLeft = Number.isFinite(minX) ? Math.min(view.x, minX - padX) : view.x;
  const inkRight = Number.isFinite(maxX) ? Math.max(view.x + view.width, maxX + padX) : view.x + view.width;
  const nextW = Math.max(view.width, inkRight - inkLeft);
  const nextX = inkLeft;
  svg.setAttribute("viewBox", `${nextX} ${nextY} ${nextW} ${nextH}`);
  svg.setAttribute("preserveAspectRatio", "xMinYMin meet");
  const narrow = window.innerWidth <= 520;
  // Phone keeps the engraving zoom and scrolls sideways. Desktop fits the
  // line to the card so a shorter engraving becomes a readable staff.
  // 只看樂譜（手機）不要左右捲：太寬的行縮到剛好整寬。
  const fitPhone = narrow && (document.body.classList.contains("viewing") || phoneBarsPerLine > 1) && sheet.clientWidth > 0;
  const displayWidth = narrow
    ? (fitPhone ? Math.min(nextW * zoom, sheet.clientWidth) : nextW * zoom)
    : Math.max(1, sheet.clientWidth || nextW);
  const displayHeight = displayWidth * (nextH / nextW);
  svg.setAttribute("width", String(displayWidth));
  svg.setAttribute("height", String(displayHeight));
  svg.style.width = narrow ? `${displayWidth}px` : "100%";
  svg.style.height = `${displayHeight}px`;
  svg.style.aspectRatio = `${nextW} / ${nextH}`;
  // Let the sheet pane scroll if the engraving is taller than the reserved height,
  // so a three-system 32nd-note staff cannot squeeze the grid away.
  if (!(pageScrollHold && pageScrollHold.locked.includes(sheet))) sheet.style.minHeight = "";
  // abcjs sets an inline height and overflow:hidden from the engraving before the
  // fit above rescales the svg. That fixed height was shorter than the svg and cut
  // off the lower half of the chart. Size the box from the real svg and scroll only
  // when the sheet pane itself is shorter.
  if (!(pageScrollHold && pageScrollHold.locked.includes(sheet))) sheet.style.height = "auto";
  // 2026-12-11：譜面不再有自己的上下捲軸，高度跟著行數長高，由整頁捲軸負責。
  if (!(pageScrollHold && pageScrollHold.locked.includes(sheet))) sheet.style.maxHeight = "";
  sheet.style.overflowY = "visible";
}

// 20261225R18：自動加速的目標速度＝起始速度＋依經過時間平均累積的 BPM（無條件捨去到整數，滿 1 BPM 才加）。
// 「Keep increasing」沒勾時，最多只加一次設定的 BPM。
function speedTargetTempo(speed, elapsed) {
  const windowSec = Math.max(1, speed.minutes) * 60;
  const since = Math.max(0, elapsed - speed.anchor);
  let gained = Math.floor((since * speed.bpm) / windowSec + 1e-6);
  if (!speed.keep) gained = Math.min(gained, speed.bpm);
  return Math.min(M.MAX_TEMPO, speed.base + gained);
}
let speedClockStart = null;

// 20261229R21：編輯音符模式下沒有框選循環時，按播放從五線譜游標那一拍開始，
// 播到最後一圈結束後照原本整首循環回第 1 小節。有框選循環時仍只循環框選段。
let playFromQ = 0;
let playFromPending = false;
let playFromLoop = null; // 從游標開始的那一圈：{ start, end } 音訊時間
function gpCursorStartQ(g) {
  if (!gpEditActive() || !state.gpSel || !state.gpSel.focus) return 0;
  if (!M.gpHasAny(g)) return 0;
  const f = state.gpSel.focus;
  const beats = g.gpMeasures[f.m];
  if (!Array.isArray(beats)) return 0;
  let tick = 0;
  for (let i = 0; i < f.b && i < beats.length; i++) tick += beats[i].dur || 0;
  const q = f.m * g.top * (4 / g.bottom) + tick / 24;
  const total = g.measures * g.top * (4 / g.bottom);
  return q > 1e-6 && q < total - 1e-6 ? q : 0;
}
function playFromActiveNow() {
  if (!playFromLoop || !kit.context) return false;
  const now = kit.context.currentTime;
  return now >= playFromLoop.start - 0.05 && now < playFromLoop.end - 0.005;
}
function playbackStartQ() {
  const sel = state.perm.kind === "none" ? normalizedLoopSel() : null;
  if (sel) return sel.startQ;
  return playFromActiveNow() ? playFromQ : 0;
}

function buildLoop({ first, elapsed, retime = false, countIn: keepCountIn = false }) {
  let tempo = state.groove.tempo;
  if (state.speed.on) {
    const speed = state.speed;
    // A tempo set by hand while playing (slider, number box, arrow keys,
    // undo) or new speed settings start a fresh interval from that tempo,
    // instead of jumping at once or being snapped back.
    if (speed.base == null || speed.applied !== state.groove.tempo) {
      speed.base = state.groove.tempo;
      speed.anchor = elapsed;
    }
    // 20261225R18：改成平均慢慢加速。原本要等滿整個區間才一次加上全部 BPM（例如 1 分鐘後瞬間 +40），
    // 現在依經過時間按比例累積，每累積滿 1 BPM 就加 1（例如每 1 分鐘 +40 約每 1.5 秒 +1）。
    tempo = speedTargetTempo(speed, elapsed);
    speed.applied = tempo;
    if (tempo !== state.groove.tempo) {
      state.groove.tempo = tempo;
      $("tempo").value = tempo;
      $("tempoNum").value = tempo;
      $("playMeta").textContent = `${state.groove.measures} bar${state.groove.measures > 1 ? "s" : ""} · ${((state.groove.measures * state.groove.top * (4 / state.groove.bottom) * 60) / tempo).toFixed(1)}s`;
      syncMp3Rate();
    }
  }
  const g = M.cloneGroove(sourceGroove());
  g.tempo = tempo;
  let offset = g.offset;
  if (g.offset === "rotate") {
    if (!first && !retime) state.rotate = M.nextRotateOffset(g.division, state.rotate);
    offset = state.rotate;
  } else state.rotate = "1";
  // Vocal 模式：只放所選音色的拍點（人聲數拍／鋼琴／木魚／節拍音），大小鼓等鼓組一律不出聲；
  // 節拍器被關掉也照樣給拍點（預設 16 分），關閉Vocal 模式就恢復原本鼓聲。
  // 20261229R26：Vocal 模式可同時播放原本鼓組；節拍器關閉時不播節拍器。
  const solo = g.metronomeSolo || (voiceMode && !vocalDrums);
  let hits = M.hitsForGroove(g, { solo });
  const rate = voiceMode
    ? g.metronome || (g.metronomeSolo ? 4 : 0)
    : g.metronome || (solo ? 4 : 0);
  if (rate) hits = hits.concat(M.metronomeHits(g, { offset, rate, sound: metroTimbre() }));
  // 20261229R26：Vocal 模式開 Solo metronome 時只播節拍器。
  if (voiceMode && !g.metronomeSolo) hits = hits.concat(M.voiceMarkHits(g, { vocalSound: vocalBeatSound() }));
  hits.sort((a, b) => a.time - b.time);
  const spq = 60 / tempo;
  // 框選循環：只留框內的鼓點和節拍器，時間平移到框選起點為 0，這一圈長度就是框的長度。
  // 排列練習播放的是練習譜，框選不套用。
  let sel = state.perm.kind === "none" ? normalizedLoopSel(g) : null;
  if (!sel && playFromPending && playFromQ > 0 && (first || (retime && playFromActiveNow()))) {
    sel = { startQ: playFromQ, endQ: g.measures * g.top * (4 / g.bottom), fromCursor: true };
  }
  if (first) {
    playFromPending = !!(sel && sel.fromCursor);
    playFromLoop = null;
  }
  if (sel) {
    hits = hits
      .filter((hit) => hit.q != null && hit.q >= sel.startQ - 1e-9 && hit.q < sel.endQ - 1e-9)
      .map((hit) => ({ ...hit, time: hit.time - sel.startQ * spq }));
  }
  const slotTimes = [];
  for (let i = 0; i < g.hh.length; i++) {
    if (sel) {
      const q = slotBaseQuarters(g, i);
      const inside = q >= sel.startQ - 1e-9 && q < sel.endQ - 1e-9;
      slotTimes.push(inside ? (M.slotTimeQuarters(g, i) - sel.startQ) * spq : Infinity);
    } else {
      slotTimes.push(M.slotTimeQuarters(g, i) * spq);
    }
  }
  let duration = sel ? (sel.endQ - sel.startQ) * spq : g.measures * g.top * (4 / g.bottom) * spq;
  let countIn = 0;
  if (retime ? keepCountIn : first && g.countIn) {
    const intro = M.emptyGroove({ top: g.top, bottom: g.bottom, division: g.division, measures: 1, tempo, swing: 0 });
    const introHits = M.metronomeHits(intro, { offset, rate: rate || 4, sound: metroTimbre() });
    const introDur = g.top * (4 / g.bottom) * spq;
    hits = [...introHits, ...hits.map((hit) => ({ ...hit, time: hit.time + introDur }))];
    slotTimes.forEach((_, i) => {
      slotTimes[i] += introDur;
    });
    countIn = introDur;
    duration += introDur;
  }
  if (kit.context) {
    const nowT = kit.context.currentTime;
    if (first && sel && sel.fromCursor) {
      playFromLoop = { start: nowT - 0.1, end: nowT + duration + 0.15 };
    } else if (retime && sel && sel.fromCursor && playFromLoop) {
      // 播放中改速度：這一圈長度跟著變，結束時間重估
      playFromLoop.end = Math.max(nowT, playFromLoop.start) + duration + 0.15;
    }
  }
  return { hits, duration, countIn, slotTimes };
}

function setSampleStatus(text) {
  const el = $("sampleStatus");
  if (!el) return;
  el.hidden = !text;
  el.textContent = text || "";
}

let playStarting = false;
async function togglePlay() {
  applyTempoBox();
  if (transport.playing) {
    transport.stop();
    stopMp3Sync();
    paintChrome();
    paintLoopSel();
    return;
  }
  // A second press while samples load must not start a second transport.
  if (playStarting) return;
  playStarting = true;
  kit.ensure();
  const synthOnly = voiceMode && !vocalDrums && (metroSound() === "piano" || metroSound() === "wood");
  if (!synthOnly && !kit.has(kit.current)) setSampleStatus("載入音色中");
  try {
    if (!synthOnly) await kit.load(kit.current);
    state.speed.base = null;
    state.speed.applied = null;
    state.rotate = "1";
    playFromQ = 0;
    playFromPending = false;
    playFromLoop = null;
    if (!(state.perm.kind === "none" && normalizedLoopSel())) {
      const cq = gpCursorStartQ(state.groove);
      if (cq > 0) { playFromQ = cq; playFromPending = true; }
    }
    await transport.toggle(buildLoop, { skipLoad: synthOnly });
    // 排在開始播放之後讀，這個時間才不會早於播放器內部的起算時間（否則會一直重複重排）。
    speedClockStart = kit.context ? kit.context.currentTime : null;
    startMp3Sync();
    setSampleStatus("");
  } catch (err) {
    console.error("togglePlay failed:", err);
    setSampleStatus("音色載入失敗");
  } finally {
    playStarting = false;
  }
  paintChrome();
  paintLoopSel();
}

async function chooseKit(id) {
  if (kit.current === id && kit.has(id)) return;
  if (!kit.has(id)) setSampleStatus("載入音色中");
  paintChrome();
  try {
    await kit.select(id);
    setSampleStatus("");
  } catch {
    setSampleStatus("音色載入失敗");
  }
  paintChrome();
}

// 播放時譜面游標離開可見範圍，才平滑捲動到該行；桌機捲 body，手機捲整個頁面。
const playFollow = { active: false, slot: -1, line: null, svg: null, pauseUntil: 0, touching: false, resumeTimer: 0, raf: 0, anims: [], checkAt: 0 };

function playFollowPage() {
  const b = document.body, d = document.documentElement;
  if (b.scrollTop > 0) return b;
  if (d.scrollTop > 0 || window.scrollY > 0) return d;
  const oy = getComputedStyle(b).overflowY;
  if ((oy === "auto" || oy === "scroll") && b.scrollHeight > b.clientHeight + 1) return b;
  return d;
}

function cancelPlayFollowScroll() {
  if (playFollow.raf) cancelAnimationFrame(playFollow.raf);
  playFollow.raf = 0;
  playFollow.anims = [];
}

function resetPlayFollow() {
  cancelPlayFollowScroll();
  clearTimeout(playFollow.resumeTimer);
  playFollow.resumeTimer = 0;
  playFollow.active = false;
  playFollow.slot = -1;
  playFollow.line = null;
  playFollow.svg = null;
  playFollow.pauseUntil = 0;
  playFollow.touching = false;
  playFollow.checkAt = 0;
}

function playFollowBounds(cursorRect) {
  const vh = window.innerHeight;
  let top = 0, bottom = vh;
  const bars = [];
  for (const id of ["brandbar", "top", "player", "loopSelBar", "noteLenBar", "toolbar", "barNow"]) {
    const el = $(id);
    if (!el || el.hidden) continue;
    const cs = getComputedStyle(el);
    if (cs.position !== "fixed" && cs.position !== "sticky") continue;
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.bottom <= 0 || r.top >= vh) continue;
    bars.push({ id, r });
  }
  // 固定列可能一層接一層排在上方，依序扣掉。
  for (let pass = 0; pass < bars.length; pass++) {
    for (const { id, r } of bars) {
      if (id === "toolbar") continue;
      if (r.top <= top + 12 && r.bottom > top && r.bottom < vh * 0.6) top = r.bottom;
    }
  }
  const player = bars.find((b) => b.id === "player");
  if (player && player.r.bottom <= top + 1) {
    const playerH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--playerH")) || 0;
    if (playerH > 0 && player.r.top + playerH < vh * 0.6) top = Math.max(top, player.r.top + playerH);
  }
  for (const { id, r } of bars) {
    if (r.top > vh * 0.5 && r.bottom >= bottom - 12 && (id === "toolbar" || id === "noteLenBar" || id === "player")) {
      bottom = Math.min(bottom, r.top);
    }
  }
  return { top, bottom };
}

function playFollowLine(cursor) {
  const sheet = $("sheet");
  const cr = cursor.getBoundingClientRect();
  let top = cr.top, bottom = cr.bottom, left = cr.left, right = cr.right;
  const wrappers = [...sheet.querySelectorAll(".abcjs-staff-wrapper")].filter((w) => !w.parentElement.closest(".abcjs-staff-wrapper"));
  let chosen = null, best = Infinity;
  const cy = (cr.top + cr.bottom) / 2;
  wrappers.forEach((w, i) => {
    const st = w.querySelector(".abcjs-staff") || w;
    const r = st.getBoundingClientRect();
    const distance = Math.abs((r.top + r.bottom) / 2 - cy);
    if (distance < best) { best = distance; chosen = i; }
  });
  if (chosen != null) {
    const r = wrappers[chosen].getBoundingClientRect();
    if (r.height > 0 && r.height < window.innerHeight) {
      top = Math.min(top, r.top);
      bottom = Math.max(bottom, r.bottom);
    }
  }
  return { top, bottom, left, right, index: chosen, svg: sheet.querySelector("svg") };
}

function followPlaybackCursor(force = false) {
  if (!playFollow.active || !transport.playing) return;
  const now = performance.now();
  // 手指離開時若原元素已重畫，可能收不到 touchend；超過暫停時間就解除。
  if (playFollow.touching && now >= playFollow.pauseUntil) playFollow.touching = false;
  if (playFollow.touching || now < playFollow.pauseUntil) return;
  if (typeof sheetDrag !== "undefined" && sheetDrag && sheetDrag.active) return;
  if (pageScrollHold) return;
  const cursor = $("sheetPlayCursor");
  if (!cursor || cursor.hidden || !cursor.getClientRects().length) return;

  const cr = cursor.getBoundingClientRect();
  if (!cr.height) return;
  const line = playFollowLine(cursor);
  const changed = force || line.index !== playFollow.line || line.svg !== playFollow.svg;
  playFollow.line = line.index;
  playFollow.svg = line.svg;
  if (!changed && now - playFollow.checkAt < 250) return;
  playFollow.checkAt = now;

  // 動畫進行中，用動畫結束後的位置判斷新的一行是否還看得到。
  let pendingY = 0;
  for (const a of playFollow.anims) {
    if (a.axis === "y") pendingY += a.to - a.get();
  }
  const bounds = playFollowBounds(cr);
  let top = bounds.top, bottom = bounds.bottom;
  const page = playFollowPage();
  const chain = [];
  for (let e = cursor.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
    const cs = getComputedStyle(e);
    if (/(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 1) chain.push(e);
    if (/(auto|scroll)/.test(cs.overflowX) && e.scrollWidth > e.clientWidth + 1) chain.push(e);
  }

  let lineTop = line.top, lineBottom = line.bottom;
  if (lineBottom - lineTop > bottom - top - 12) {
    lineTop = cr.top;
    lineBottom = cr.bottom;
  }

  const targets = [];
  const innerY = chain.find((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1);
  const existing = (el, axis) => playFollow.anims.find((a) => a.el === el && a.axis === axis);
  const projectedY = (el) => { const a = existing(el, "y"); return a ? a.to : el.scrollTop; };

  let visibleTop = top, visibleBottom = bottom;
  if (innerY) {
    const ir = innerY.getBoundingClientRect();
    visibleTop = Math.max(visibleTop, ir.top);
    visibleBottom = Math.min(visibleBottom, ir.bottom);
  }

  // 只看播放游標線本身是否離開可見範圍；整行譜的外框常比游標線高出一截，不能拿來判斷。
  const out = cr.top - pendingY < visibleTop - 1 || cr.bottom - pendingY > visibleBottom + 1;
  if (out) {
    // 手機剛開始往下捲時，預先算入捲動後才固定在上方的播放列與框選列。
    let settledTop = Math.max(0, visibleTop);
    const rootStyle = getComputedStyle(document.documentElement);
    for (const id of ["player", "loopSelBar"]) {
      const el = $(id);
      if (!el || el.hidden) continue;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (cs.position !== "sticky" || cs.display === "none" || cs.visibility === "hidden" || !r.height) continue;
      let stickyTop = parseFloat(cs.top);
      if (!Number.isFinite(stickyTop)) continue;
      const height = id === "player" ? Math.max(r.height, parseFloat(rootStyle.getPropertyValue("--playerH")) || 0) : r.height;
      if (stickyTop + height < window.innerHeight * 0.6) settledTop = Math.max(settledTop, stickyTop + height);
    }
    const barNow = $("barNow");
    if (barNow && window.innerWidth <= 520) {
      const r = barNow.getBoundingClientRect();
      const extra = settledTop + 6 + r.height;
      if (r.height && extra < window.innerHeight * 0.6) settledTop = Math.max(settledTop, extra);
    }
    const availableTop = settledTop + 6;
    let desired = Math.max(window.innerHeight * 0.25, availableTop);
    if (desired + (lineBottom - lineTop) > visibleBottom - 6) {
      desired = Math.max(availableTop, visibleBottom - 6 - (lineBottom - lineTop));
    }
    let delta = (lineTop - pendingY) - desired;
    const containers = innerY ? [innerY, page] : [page];
    for (const el of containers) {
      const start = existing(el, "y");
      if (Math.abs(delta) < 1 && !start) continue;
      const base = projectedY(el);
      const target = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, base + delta));
      delta -= target - base;
      targets.push({ el, axis: "y", to: target });
    }
  }

  // 手機上譜面比螢幕寬時，游標橫向出框也跟著移動譜面。
  const innerX = chain.find((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1);
  if (innerX) {
    const ir = innerX.getBoundingClientRect();
    const a = existing(innerX, "x");
    const pendingX = a ? a.to - innerX.scrollLeft : 0;
    const left = Math.max(0, ir.left), right = Math.min(window.innerWidth, ir.right);
    const x = (cr.left + cr.right) / 2 - pendingX;
    if (x < left + 8 || x > right - 8) {
      const base = a ? a.to : innerX.scrollLeft;
      const target = Math.max(0, Math.min(innerX.scrollWidth - innerX.clientWidth, base + x - (left + (right - left) * 0.15)));
      targets.push({ el: innerX, axis: "x", to: target });
    }
  }

  const needed = targets.filter((t) => {
    const a = existing(t.el, t.axis);
    const current = a ? a.to : (t.axis === "x" ? t.el.scrollLeft : t.el.scrollTop);
    return Math.abs(t.to - current) >= 2;
  });
  if (!needed.length) return;

  const preserved = playFollow.anims.filter((a) => !needed.some((t) => t.el === a.el && t.axis === a.axis))
    .map((a) => ({ el: a.el, axis: a.axis, to: a.to }));
  cancelPlayFollowScroll();
  const started = performance.now();
  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const duration = reduced ? 0 : 320;
  playFollow.anims = [...preserved, ...needed].map((t) => {
    const get = () => t.axis === "x" ? t.el.scrollLeft : t.el.scrollTop;
    return { ...t, from: get(), get };
  });
  const step = (time) => {
    playFollow.raf = 0;
    if (!playFollow.active || !transport.playing) { playFollow.anims = []; return; }
    if (performance.now() < playFollow.pauseUntil || (typeof sheetDrag !== "undefined" && sheetDrag && sheetDrag.active)) { playFollow.anims = []; return; }
    const p = duration ? Math.min(1, Math.max(0, (time - started) / duration)) : 1;
    const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    for (const a of playFollow.anims) {
      const value = a.from + (a.to - a.from) * ease;
      if (a.axis === "x") a.el.scrollLeft = value;
      else a.el.scrollTop = value;
    }
    if (p < 1) playFollow.raf = requestAnimationFrame(step);
    else playFollow.anims = [];
  };
  playFollow.raf = requestAnimationFrame(step);
}

function pausePlayFollow() {
  if (!playFollow.active || !transport.playing) return;
  cancelPlayFollowScroll();
  playFollow.pauseUntil = performance.now() + 3000;
  clearTimeout(playFollow.resumeTimer);
  playFollow.resumeTimer = setTimeout(() => {
    playFollow.resumeTimer = 0;
    if (!playFollow.active || !transport.playing) return;
    if (performance.now() < playFollow.pauseUntil) return;
    playFollow.touching = false;
    if (pageScrollHold || (typeof sheetDrag !== "undefined" && sheetDrag && sheetDrag.active)) {
      playFollow.resumeTimer = setTimeout(() => {
        playFollow.resumeTimer = 0;
        try { followPlaybackCursor(true); } catch { /* 下一拍再處理 */ }
      }, 400);
      return;
    }
    try { followPlaybackCursor(true); } catch { /* 譜面重畫中，下一拍再處理 */ }
  }, 3000);
}

function updatePlayFollow(playing, slot) {
  if (!playing) {
    if (playFollow.active || playFollow.raf || playFollow.resumeTimer) resetPlayFollow();
    return;
  }
  playFollow.active = true;
  if (slot == null || slot < 0) return;
  const wrapped = playFollow.slot >= 0 && slot < playFollow.slot;
  const moved = slot !== playFollow.slot;
  playFollow.slot = slot;
  if (moved || wrapped) followPlaybackCursor(wrapped);
}

{
  const opts = { capture: true, passive: true };
  window.addEventListener("wheel", (e) => { if (Math.abs(e.deltaX) || Math.abs(e.deltaY)) pausePlayFollow(); }, opts);
  let touchStart = null;
  window.addEventListener("touchstart", (e) => {
    const t = e.touches && e.touches[0];
    touchStart = t ? { x: t.clientX, y: t.clientY } : null;
  }, opts);
  window.addEventListener("touchmove", (e) => {
    const t = e.touches && e.touches[0];
    if (!touchStart || !t) return;
    if (Math.abs(t.clientX - touchStart.x) > 6 || Math.abs(t.clientY - touchStart.y) > 6) {
      if (playFollow.active && transport.playing) {
        playFollow.touching = true;
        pausePlayFollow();
      }
    }
  }, opts);
  const endTouch = (e) => {
    if (e.touches && e.touches.length) return;
    touchStart = null;
    if (playFollow.touching) {
      playFollow.touching = false;
      pausePlayFollow();
    }
  };
  window.addEventListener("touchend", endTouch, opts);
  window.addEventListener("touchcancel", endTouch, opts);
  window.addEventListener("keydown", (e) => {
    if (!["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    const t = e.target;
    if (t && t.closest && t.closest("input,textarea,select,[contenteditable='true']")) return;
    pausePlayFollow();
  }, opts);
  // 拖曳頁面捲軸：只在實際按到捲軸區域時暫停跟隨。
  let scrollbarPointer = false;
  window.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse") return;
    const target = e.target;
    const onPageBar = (target === document.documentElement || target === document.body)
      && e.clientX >= Math.min(document.documentElement.clientWidth, document.body.clientWidth);
    const onInnerBar = target && ["sheet", "sheetWrap"].includes(target.id) && (() => {
      const r = target.getBoundingClientRect();
      return e.clientX >= r.left + target.clientLeft + target.clientWidth || e.clientY >= r.top + target.clientTop + target.clientHeight;
    })();
    if (onPageBar || onInnerBar) {
      scrollbarPointer = true;
      pausePlayFollow();
    }
  }, opts);
  const onScrollbarScroll = () => { if (scrollbarPointer) pausePlayFollow(); };
  document.addEventListener("scroll", onScrollbarScroll, opts);
  window.addEventListener("pointerup", () => { if (scrollbarPointer) { scrollbarPointer = false; pausePlayFollow(); } }, opts);
  window.addEventListener("pointercancel", () => { scrollbarPointer = false; }, opts);
}

let lastFrame = null;
transport.onFrame(({ playing, slot, local, countIn, loopDur }) => {
  lastFrame = playing
    ? { local: local || 0, countIn: countIn || 0, loopDur: loopDur || 0, at: kit.context ? kit.context.currentTime : 0 }
    : null;
  if (!playing) { try { stopMp3Sync(); } catch { /* MP3 區塊還沒初始化 */ } }
  paintPlayButton(playing);
  document.querySelectorAll(".col.now").forEach((el) => el.classList.remove("now"));
  const heard = sourceGroove();
  const sameGrid = heard.division === state.groove.division && heard.hh.length === state.groove.hh.length;
  if (slot >= 0 && sameGrid) {
    const col = document.querySelector(`.col[data-col="${M.displayIndex(heard, slot)}"]`);
    if (col) {
      col.classList.add("now");
      const grid = $("grid");
      if (grid && grid.scrollHeight > grid.clientHeight + 4) {
        const target = col.closest(".measure") || col;
        const tr = target.getBoundingClientRect();
        const gr = grid.getBoundingClientRect();
        if (tr.bottom > gr.bottom - 4 || tr.top < gr.top + 4) {
          target.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      }
    }
  }
  // 五線譜游標跟格子高亮同一拍位（一般／Vocal 模式都畫；停止或預備拍 slot<0 自動隱藏）。
  try { paintSheetCursor(playing && sameGrid ? slot : -1); } catch { /* 譜面還沒畫好就先不畫游標 */ }
  try { updatePlayFollow(playing, sameGrid ? slot : -1); } catch { /* 譜面還沒畫好就先不捲動 */ }
  if (playing && sameGrid) { try { singleFollowPlaySlot(slot); } catch { /* ignore */ } }
  // 20261225R18：自動加速不必等到下一圈開頭才變快；每累積滿 1 BPM 就立刻套用新速度並更新畫面。
  if (playing && state.speed.on && speedClockStart != null && kit.context) {
    const speed = state.speed;
    if (speed.base != null && speed.applied === state.groove.tempo) {
      const target = speedTargetTempo(speed, kit.context.currentTime - speedClockStart);
      if (target > state.groove.tempo) transport.retime();
    }
  }
});

async function preview(inst, value) {
  if (!value || inst === "sticking") return;
  kit.ensure();
  if (!kit.has(kit.current)) setSampleStatus("載入音色中");
  try {
    await kit.load(kit.current);
    setSampleStatus("");
  } catch {
    setSampleStatus("音色載入失敗");
    return;
  }
  const g = M.emptyGroove({ division: 16, measures: 1 });
  g.showToms = 3;
  g[inst][0] = value;
  const when = kit.ensure().currentTime + 0.04;
  for (const hit of M.hitsForGroove(g)) kit.play(hit.inst, hit.vel, when + hit.time);
}

function setCell(inst, index, mode) {
  const g = state.groove;
  let value = g[inst][index];
  if (mode === "off") value = null;
  else if (mode === "on") value = defaultOn(inst);
  else if (inst === "sticking") value = M.cycleSticking(value);
  else value = value ? null : defaultOn(inst);
  const next = M.cloneGroove(g);
  next[inst][index] = value;
  if (value && inst === "sticking") next.showStickings = true;
  if (M.gpHasAny(next) && inst !== "sticking") {
    const m = Math.floor(index / M.notesPerMeasureOf(next));
    if (m >= 0 && m < next.measures) next.gpMeasures[m] = M.measureToGpBeats(next, m);
  }
  if (state.perm.kind !== "none") state.perm.kind = "none";
  commit(next);
  preview(inst, value);
}

function defaultOn(inst) {
  if (inst === "snare") return "accent";
  if (inst === "sticking") return "R";
  if (inst === "hh" || inst === "kick" || inst === "tom1" || inst === "tom2" || inst === "tom3") return "normal";
  return "normal";
}

function cymbalMenuHtml(measure) {
  if (!state.cymbalSound) state.cymbalSound = "normal";
  const sound = state.cymbalSound;
  const chips = (items, extra) =>
    items
      .map(([id, label]) => {
        const on = extra === "sound" && id === sound ? " on" : "";
        if (extra === "sound") {
          return `<button type="button" class="${on}" data-action="cymbal-sound" data-sound="${id}" data-m="${measure}">${label}</button>`;
        }
        return `<button type="button" data-action="cymbal-fill" data-pattern="${id}" data-scope="${extra}" data-m="${measure}">${label}</button>`;
      })
      .join("");
  const comboChips = (scope) =>
    M.CYMBAL_FILL_COMBOS.map(
      ([id, label]) => `<button type="button" data-action="cymbal-combo" data-combo="${id}" data-scope="${scope}" data-m="${measure}">${label}</button>`,
    ).join("");
  const downupChips = (scope) =>
    M.CYMBAL_FILL_DYNAMICS.map(
      ([id, label]) => `<button type="button" data-action="cymbal-downup" data-pattern="${id}" data-scope="${scope}" data-m="${measure}">${label}</button>`,
    ).join("");
  const muteBtn = (scope) =>
    `<button type="button" data-action="cymbal-mute" data-scope="${scope}" data-m="${measure}">靜音</button>`;
  return `
    <div class="group-label">音色</div>
    <div class="chip-row">${chips(M.CYMBAL_FILL_SOUNDS, "sound")}</div>
    <div class="group-label">這個小節</div>
    <div class="chip-row">${chips(M.CYMBAL_FILL_PATTERNS, "measure")}${muteBtn("measure")}<button type="button" data-action="double-shuffle" data-scope="measure" data-m="${measure}">Double shuffle 1346</button></div>
    <div class="chip-row">${downupChips("measure")}</div>
    <div class="chip-row">${comboChips("measure")}</div>
    <div class="group-label">全部小節</div>
    <div class="chip-row">${chips(M.CYMBAL_FILL_PATTERNS, "all")}${muteBtn("all")}<button type="button" data-action="double-shuffle" data-scope="all" data-m="${measure}">Double shuffle 1346</button></div>
    <div class="chip-row">${downupChips("all")}</div>
    <div class="chip-row">${comboChips("all")}</div>
    <button type="button" data-action="close-float">cancel</button>`;
}

function openCymbalMenu(button, event) {
  const x = event.clientX || (button.getBoundingClientRect().right);
  const y = event.clientY || (button.getBoundingClientRect().bottom);
  menu.classList.add("cymbal-menu");
  openMenu(cymbalMenuHtml(button.dataset.m), x, y);
}

function cymbalSoundName(id) {
  return (M.CYMBAL_FILL_SOUNDS.find(([value]) => value === id) || [id, id])[1];
}

function cymbalPatternName(id) {
  return (M.CYMBAL_FILL_PATTERNS.find(([value]) => value === id) || [id, id])[1];
}

function applyCymbalFill(el) {
  const sound = state.cymbalSound || "normal";
  const pattern = el.dataset.pattern;
  const scope = el.dataset.scope;
  const result = M.fillCymbal(state.groove, { sound, pattern, scope, measureIndex: Number(el.dataset.m) });
  if (result.error) {
    toast(result.error);
    return;
  }
  commit(result.groove);
  closeFloaters();
  const where = scope === "measure" ? "這個小節" : "全部小節";
  if (pattern === "all_off") toast(`已清除鈸排（${where}）`);
  else if (pattern === "all_on") toast(`已全開 ${cymbalSoundName(sound)}（${where}）`);
  else toast(`已填入 ${cymbalPatternName(pattern)} ${cymbalSoundName(sound)}（${where}，其他位置保留）`);
}

function applyCymbalCombo(el) {
  const result = M.fillCymbalCombo(state.groove, {
    combo: el.dataset.combo,
    scope: el.dataset.scope,
    measureIndex: Number(el.dataset.m),
  });
  if (result.error) {
    toast(result.error);
    return;
  }
  commit(result.groove);
  closeFloaters();
  const where = el.dataset.scope === "measure" ? "這個小節" : "全部小節";
  const name = (M.CYMBAL_FILL_COMBOS.find(([id]) => id === el.dataset.combo) || [0, "組合"])[1];
  toast(`已填入 ${name}（${where}，其他位置保留）`);
}

function applyCymbalDownUp(el) {
  const sound = state.cymbalSound || "normal";
  const pattern = el.dataset.pattern;
  const scope = el.dataset.scope;
  const result = M.fillCymbalDownUp(state.groove, { sound, pattern, scope, measureIndex: Number(el.dataset.m) });
  if (result.error) {
    toast(result.error);
    return;
  }
  commit(result.groove);
  closeFloaters();
  const where = scope === "measure" ? "這個小節" : "全部小節";
  const name = (M.CYMBAL_FILL_DYNAMICS.find(([id]) => id === pattern) || [0, "Down-up 重輕重輕"])[1];
  toast(`已填入 ${name}（${where}，其他位置保留）`);
}

function applyDoubleShuffle(el) {
  const scope = el.dataset.scope || "all";
  const fromMenu = el.closest && el.closest("#menu");
  const sound = fromMenu ? state.cymbalSound || "normal" : "normal";
  const result = M.fillDoubleShuffle(state.groove, { sound, scope, measureIndex: Number(el.dataset.m || 0) });
  if (result.error) {
    toast(result.error, 3600);
    return;
  }
  commit(result.groove);
  closeFloaters();
  const where = scope === "measure" ? "這個小節" : "全部小節";
  const moved = result.switched === 48 ? "格子已換成混合 12（原本的音符都保留），" : result.switched === 24 ? "格子已換成 1/16 三連音（原本的音符都保留），" : "";
  toast(`${moved}Hi-hat 已填成 Double shuffle：每拍 1、3、4、6 點（${where}）。`, 3600);
}

function openFeetMenu(button, event) {
  const box = button.getBoundingClientRect();
  const html =
    `<div class="group-label">腳部一鍵（全部小節）</div>` +
    M.FOOT_FILLS.map(([id, label]) => `<button type="button" data-action="feet-fill" data-mode="${id}" data-scope="all">${label}</button>`).join("") +
    `<button type="button" data-action="close-float">cancel</button>`;
  menu.classList.remove("cymbal-menu", "beat-menu");
  openMenu(html, event.clientX || box.left, (event.clientY || box.top) - 10);
  const top = Math.max(8, box.top - menu.offsetHeight - 6);
  menu.style.top = `${top}px`;
}

function applyFeet(el) {
  const scope = el.dataset.scope || "all";
  const result = M.fillFeet(state.groove, { mode: el.dataset.mode, scope, measureIndex: Number(el.dataset.m || 0) });
  if (result.error) {
    toast(result.error);
    return;
  }
  commit(result.groove);
  closeFloaters();
  const label = (M.FOOT_FILLS.find(([id]) => id === el.dataset.mode) || [0, "腳部"])[1];
  toast(`已套用：${label}（${scope === "measure" ? "這個小節" : "全部小節"}）`);
}

function openPrintMenu(button, event) {
  const box = button.getBoundingClientRect();
  const html =
    `<div class="group-label">列印方向</div>` +
    `<button type="button" data-action="print-go" data-orient="portrait">直向（A4 直式）</button>` +
    `<button type="button" data-action="print-go" data-orient="landscape">橫向（A4 橫式）</button>` +
    `<button type="button" data-action="close-float">cancel</button>`;
  menu.classList.remove("cymbal-menu", "beat-menu");
  openMenu(html, event.clientX || box.left, event.clientY || box.top);
  menu.style.top = `${Math.max(8, box.top - menu.offsetHeight - 6)}px`;
}

// 列印：用紙張寬度重畫譜面（一行最多 4 小節），每一行切成獨立一塊，換頁時不會從中間切開，
// 也不會多印空白頁。方向用 @page 指定，瀏覽器列印視窗裡的方向會跟著。
const PRINT_WIDTH = { portrait: 720, landscape: 1050 };
// 紙上一行可放的格子數：直向一行 4 小節 16 分音符（64 格），橫向更寬。
const PRINT_CAPACITY = { portrait: 68, landscape: 100 };
let printing = null;
function printChart(orient = "portrait") {
  state.printOrient = orient === "landscape" ? "landscape" : "portrait";
  let style = document.getElementById("printPageStyle");
  if (!style) {
    style = document.createElement("style");
    style.id = "printPageStyle";
    document.head.appendChild(style);
  }
  style.textContent = `@page { size: A4 ${state.printOrient}; margin: 12mm 12mm 14mm; }`;
  printing = { width: PRINT_WIDTH[state.printOrient], capacity: PRINT_CAPACITY[state.printOrient] };
  renderNotation();
  document.body.classList.add("printing");
  const done = () => {
    window.removeEventListener("afterprint", done);
    document.body.classList.remove("printing");
    printing = null;
    renderNotation();
  };
  window.addEventListener("afterprint", done);
  setTimeout(() => window.print(), 60);
}

function openMenu(html, x, y) {
  popover.hidden = true;
  menu.innerHTML = html;
  menu.hidden = false;
  const pad = 8;
  menu.style.left = `${Math.min(x, window.innerWidth - menu.offsetWidth - pad)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - menu.offsetHeight - pad)}px`;
}

function openCellMenu(cell, event) {
  const inst = cell.dataset.inst;
  const index = Number(cell.dataset.i);
  const lists = {
    hh: M.HH_ARTICULATIONS,
    snare: M.SNARE_ARTICULATIONS,
    kick: M.KICK_ARTICULATIONS,
    tom1: M.TOM_ARTICULATIONS,
    tom2: M.TOM_ARTICULATIONS,
    tom3: M.TOM_ARTICULATIONS,
    sticking: M.STICK_ARTICULATIONS,
  };
  const html = (lists[inst] || [])
    .map(([id, label]) => `<button type="button" data-action="articulate" data-inst="${inst}" data-i="${index}" data-value="${id}">${label}</button>`)
    .join("");
  openMenu(html, event.clientX, event.clientY);
}

function openLabelMenu(button, event) {
  const inst = button.dataset.label;
  const measure = button.dataset.m;
  const menus = {
    sticking: [
      ["all_off", "all Off"],
      ["alternate", "alternate R/L"],
      ["all_right", "all Rs"],
      ["all_left", "all Ls"],
      ["all_count", "Counts"],
      ...M.stickingFillOptions(state.groove),
    ],
    snare: [
      ["all_off", "all Snares Off"],
      ["all_on", "all Accented"],
      ["all_normal", "all Normal"],
      ["all_ghost", "all Ghosts"],
      ["mute", "mute snare sound"],
    ],
    kick: [
      ["all_off", "all Kicks Off"],
      ["all_on", "all Kicks On"],
      ["mute", "mute kick sound"],
    ],
    tom1: [
      ["all_off", "通鼓 1 全關"],
      ["all_on", "通鼓 1 全開"],
      ["mute", "靜音"],
    ],
    tom2: [
      ["all_off", "通鼓 2 全關"],
      ["all_on", "通鼓 2 全開"],
      ["mute", "靜音"],
    ],
    tom3: [
      ["all_off", "通鼓全關"],
      ["all_on", "通鼓全開"],
      ["mute", "靜音"],
    ],
  };
  const items = menus[inst] || [];
  const feet = inst === "kick"
    ? `<div class="group-label">腳部（這個小節）</div>` +
      M.FOOT_FILLS.map(([id, label]) => `<button type="button" data-action="feet-fill" data-mode="${id}" data-scope="measure" data-m="${measure}">${label}</button>`).join("")
    : "";
  const html =
    items.map(([id, label]) => `<button type="button" data-action="batch" data-inst="${inst}" data-m="${measure}" data-value="${id}">${label}</button>`).join("") +
    feet +
    `<button type="button" data-action="close-float">cancel</button>`;
  openMenu(html, event.clientX, event.clientY);
}

function closeFloaters() {
  menu.hidden = true;
  menu.classList.remove("cymbal-menu", "beat-menu");
  popover.hidden = true;
}

function openBeatSubdivMenu(button, event) {
  const m = Number(button.dataset.m);
  const b = Number(button.dataset.b);
  const current = M.cellsPerBeat(state.groove, m, b);
  const isCustom = M.hasBeatDivs(state.groove) && state.groove.beatDivs[m * state.groove.top + b] != null;
  const items = M.BEAT_SUBDIV_OPTIONS.map(([cells, label]) => {
    const on = current === cells ? " on" : "";
    return `<button type="button" class="${on}" data-action="beat-subdiv" data-m="${m}" data-b="${b}" data-cells="${cells}">${label}</button>`;
  }).join("");
  const halfNow = M.halfTripInfo(state.groove.beatDivs && state.groove.beatDivs[m * state.groove.top + b]);
  const halfBase = M.straightBaseForBeat(state.groove, m * state.groove.top + b);
  const halfItems = [[true, false, "前半16分三連音"], [false, true, "後半16分三連音"], [true, true, "兩半16分三連音"]].map(([f, s2, label]) => {
    const code = M.halfTripCode(halfBase, f, s2);
    const on = halfNow && halfNow.first === f && halfNow.second === s2 ? " on" : "";
    return `<button type="button" class="${on.trim()}" data-action="beat-subdiv" data-m="${m}" data-b="${b}" data-cells="${code}">${label}</button>`;
  }).join("");
  const html = `<p class="beat-menu-title">第 ${b + 1} 拍的格子</p>${items}${halfItems}<button type="button" data-action="beat-subdiv" data-m="${m}" data-b="${b}" data-cells="default"${isCustom ? "" : " class=\"on\""}>還原</button><button type="button" data-action="close-float">cancel</button>`;
  menu.classList.remove("cymbal-menu");
  menu.classList.add("beat-menu");
  openMenu(html, event.clientX, event.clientY);
}

function openModal(html) {
  $("modalBody").innerHTML = html;
  modal.hidden = false;
}

function closeModal() {
  modal.hidden = true;
}

function changeDivision(division) {
  const familyChanged = M.isTripletDivision(division) !== M.isTripletDivision(state.groove.division);
  const result = M.setDivision(state.groove, division);
  if (result.error) {
    toast(result.error);
    return;
  }
  commit(result.groove);
  if (result.resetBeatDivs) toast("已還原各拍的連音設定，改回整首共用的格子。");
  if ((division === 48 || division === 96) && !state.mixedWarned[division]) {
    state.mixedWarned[division] = true;
    const help =
      division === 48
        ? "混合 12：每拍 12 點。16 分音符在每 3 點，8 分三連音在每 4 點。"
        : "混合 24：每拍 24 點。六連音在每 4 點，八連音在每 3 點，16 分音符每 6 點，8 分三連音每 8 點。";
    toast(help + (familyChanged ? " 直向和混合格子對不齊，這一小節已重設。" : ""));
  } else if (familyChanged) {
    toast("換成另一種節奏家族時，格子對不齊，這一小節已重設。");
  }
}

function renderDivisions() {
  $("divisionBtns").innerHTML = M.DIVISIONS.map((div) => {
    const label = div.mix
      ? `混合<br>${div.mix}`
      : `<span class="frac"><sup>${div.num}</sup>/<sub>${div.den}</sub></span>${div.name === "NOTES" ? "音符" : "三連音"}`;
    const title = div.mix ? `每拍 ${div.mix} 點` : "";
    return `<button type="button" class="rail-btn edit-only" data-action="division" data-div="${div.id}" title="${title}">${label}</button>`;
  }).join("");
}

function renderPerm() {
  const panel = $("permPanel");
  if (!state.permOpen) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  const groups = [];
  for (const section of M.PERM_SECTIONS) {
    if (!groups.length || groups[groups.length - 1].name !== section.group) groups.push({ name: section.group, ids: [] });
    groups[groups.length - 1].ids.push(section.id);
  }
  panel.innerHTML = `
    <h2>Permutations</h2>
    <div class="perm-kind">
      ${["none", "kick", "snare"].map((kind) => `<button type="button" data-action="perm-kind" data-kind="${kind}" class="${state.perm.kind === kind ? "on" : ""}">${kind === "none" ? "None" : kind === "kick" ? "Kick permutation" : "Snare permutation"}</button>`).join("")}
    </div>
    <div class="perm-row">
      ${groups
        .map((group) => {
          const on = group.ids.every((id) => state.perm.sections.has(id));
          return `<label><input type="checkbox" data-action="perm-group" data-ids="${group.ids.join(",")}" ${on ? "checked" : ""}/> ${group.name}</label>`;
        })
        .join("")}
    </div>
    <div class="perm-row">
      <label><input type="checkbox" data-action="perm-flag" data-flag="simplify" ${state.perm.simplify ? "checked" : ""}/> Simplify repeated kicks</label>
      <label><input type="checkbox" data-action="perm-flag" data-flag="accent" ${state.perm.accent ? "checked" : ""}/> Use accent grid</label>
      <label><input type="checkbox" data-action="perm-flag" data-flag="diddles" ${state.perm.diddles ? "checked" : ""}/> Buzz those accents</label>
      <label><input type="checkbox" data-action="perm-count" ${state.groove.countIn ? "checked" : ""}/> Count in 1 measure</label>
      <button type="button" data-action="perm-apply">Edit this exercise</button>
    </div>
    <p class="hint">Built from the first measure. Kick permutations move the bass drum under your hi-hat and snare. Snare permutations move the snare under your hi-hat and kick. Accent grid ghosts every 16th and accents the pattern.</p>`;
}

function applyExercise() {
  const exercise = sourceGroove();
  if (state.perm.kind === "none") return;
  if (exercise.measures > M.MAX_MEASURES) {
    toast(`That exercise is ${exercise.measures} bars. The grid holds ${M.MAX_MEASURES}. Turn a section off first.`);
    return;
  }
  exercise.showLegend = state.groove.showLegend;
  exercise.metronome = state.groove.metronome;
  exercise.countIn = state.groove.countIn;
  exercise.offset = state.groove.offset;
  exercise.metronomeSolo = state.groove.metronomeSolo;
  exercise.viewMode = state.groove.viewMode;
  state.perm.kind = "none";
  commit(exercise);
  renderPerm();
  toast("The exercise is on the grid now.");
}

const METRO_VOICE_KEY = "drumgrid-metro-voice";
const METRO_SOUND_KEY = "drumgrid-metro-sound";
const VOCAL_SOUND_KEY = "groove-vocal-sound";
const VOCAL_SOUNDS = [
  ["piano", "鋼琴單音（預設）"],
  ["ah", "合成人聲（啊）"],
  ["bell", "清亮鐘琴"],
  ["clap", "拍手"],
  ["mute", "靜音"],
];
const VOCAL_SOUND_IDS = VOCAL_SOUNDS.map(([id]) => id);
const VOCAL_SOUND_LABELS = Object.fromEntries(VOCAL_SOUNDS);
// 節拍器本體音色選單維持原本設定，與 Vocal 模式拍點音色完全分開。
const METRO_SOUNDS = ["voice", "piano", "wood", "click"];
const METRO_SOUND_LABELS = { voice: "老師人聲（1 e and a）", piano: "鋼琴", wood: "木魚", click: "原本的節拍音" };
function metroSound() {
  try {
    const saved = localStorage.getItem(METRO_SOUND_KEY);
    if (METRO_SOUNDS.includes(saved)) return saved;
    return localStorage.getItem(METRO_VOICE_KEY) === "1" ? "voice" : "click";
  } catch {
    return "click";
  }
}
function setMetroSound(sound) {
  if (!METRO_SOUNDS.includes(sound)) return;
  try {
    localStorage.setItem(METRO_SOUND_KEY, sound);
    localStorage.setItem(METRO_VOICE_KEY, sound === "voice" ? "1" : "0");
  } catch {
    /* private mode */
  }
}
function metroVoiceOn() {
  return metroSound() === "voice";
}
function setMetroVoice(on) {
  setMetroSound(on ? "voice" : "click");
}
// Vocal 模式獨立拍點音色（預設鋼琴單音 piano，存於 localStorage groove-vocal-sound）。
function vocalBeatSound() {
  try {
    const saved = localStorage.getItem(VOCAL_SOUND_KEY);
    if (VOCAL_SOUND_IDS.includes(saved)) return saved;
  } catch {
    /* private mode */
  }
  return "piano";
}
function setVocalBeatSound(sound) {
  if (!VOCAL_SOUND_IDS.includes(sound)) return;
  try {
    localStorage.setItem(VOCAL_SOUND_KEY, sound);
  } catch {
    /* private mode */
  }
  const sel = $("vocalSound");
  if (sel && sel.value !== sound) sel.value = sound;
}
function previewVocalBeat(sound = vocalBeatSound()) {
  if (transport.playing || sound === "mute") return;
  try {
    kit.ensure();
    kit.playVocalBeat(sound, kit.ensure().currentTime + 0.01);
  } catch { /* ignore */ }
}
// 節拍器與 Vocal 模式拍點音色獨立，不再被 Vocal 模式覆寫。
function metroTimbre() {
  const sound = metroSound();
  return sound === "click" ? null : sound;
}

// ---- Vocal 模式：上方「🎤 Vocal 模式」鍵，開啟後格子只剩一行拍點圓圈＋獨立旋律拍點音色 ----
let voiceMode = false;
let voiceLastIndex = null; // 20261224a：Vocal 模式最近點到的拍點
let voicePrev = null;
function paintVoiceBtn() {
  const btn = $("voiceBtn");
  if (!btn) return;
  btn.classList.toggle("on", voiceMode);
  btn.setAttribute("aria-pressed", voiceMode ? "true" : "false");
  btn.textContent = voiceMode ? "🎤 Vocal 模式：開" : "🎤 Vocal 模式：關";
}
let voiceGridMin = 0;
function setVoiceMode(on, { keepVoice = false, quiet = false, preserveMetronome = false } = {}) {
  if (on === voiceMode) { paintVoiceBtn(); return; }
  holdPageScroll(); // 切換 Vocal 前先記住位置，class 一改格子高度就變
  const gridBeforeVoice = $("grid");
  if (on && gridBeforeVoice && !document.body.classList.contains("voice-mode")) {
    voiceGridMin = Math.max(voiceGridMin, gridBeforeVoice.offsetHeight || 0);
  }
  if (sheetDrag) cancelSheetDrag(false);
  const fromKey = voiceMode ? "vocal" : "drum";
  const toKey = on ? "vocal" : "drum";
  if (preserveMetronome) {
    // 開啟 Vocal 分享連結或草稿時，讀取 Vocal 自己記住的模式。
    state.loopSelecting = typeof editModes.vocal === "boolean" ? editModes.vocal : true;
  } else {
    editModes[fromKey] = state.loopSelecting;
    // 尚未選過的另一邊沿用目前模式，切換時不會突然跳回框選循環。
    if (typeof editModes[toKey] === "boolean") state.loopSelecting = editModes[toKey];
    else editModes[toKey] = state.loopSelecting;
    try {
      if (localStorage.getItem(EDIT_MODES_KEY) !== null) saveEditModes();
    } catch { /* private mode */ }
  }
  loopPending = null;
  loopDrag = null;
  state.noteSel = null;
  state.gpSel = null;
  if (on) {
    voicePrev = { metronome: state.groove.metronome };
    voiceMode = true;
    document.body.classList.add("voice-mode");
    anchorPageScrollNow();
    if (!state.groove.metronome || state.groove.viewMode) {
      const next = M.cloneGroove(state.groove);
      if (!next.metronome && !preserveMetronome) next.metronome = 16;
      if (preserveMetronome && !next.metronome && next.metronomeSolo) next.metronome = 4;
      next.viewMode = false;
      commit(next, { history: false });
    } else {
      paint();
    }
    if (!quiet) toast(`🎤 Vocal 模式：拍點音色「${VOCAL_SOUND_LABELS[vocalBeatSound()]}」與節拍器分開發聲`, 4200);
  } else {
    const prev = voicePrev || { metronome: state.groove.metronome };
    voiceMode = false;
    voicePrev = null;
    document.body.classList.remove("voice-mode");
    anchorPageScrollNow();
    // 20261223e：手機／平板關閉 Vocal 模式後回到預設「收起圓圈圈」，不突然展開全部格子
    if (isTouchCompact()) {
      gridFold = "none";
      gridFoldTouched = true;
    }
    if (state.groove.metronome !== prev.metronome) {
      const next = M.cloneGroove(state.groove);
      next.metronome = prev.metronome;
      commit(next, { history: false });
    } else {
      paint();
    }
    if (!quiet) toast("Vocal 模式關閉：鼓組格子與鼓聲都回來了。按播放列模式鈕可切到「目前：✏️ 編輯音符」", 3200);
  }
  prepareRestoredEditing();
  paintVoiceBtn();
  paintLoopSel();
  paintNoteLenBar();
  retimeSoon();
}

function voiceDeleteAtCursor() {
  if (!voiceMode || voiceLastIndex == null) return false;
  const index = voiceLastIndex;
  const g = state.groove;
  if (!g.voiceMarks || !g.voiceMarks[index]) { toast("這個拍點已經是休止", 1600); return false; }
  const next = M.cloneGroove(g);
  next.voiceMarks[index] = null;
  if (Array.isArray(next.pitches) && index < next.pitches.length) next.pitches[index] = "";
  commit(next);
  retimeSoon();
  toast("已取消拍點（原地變休止，其他拍點不移動）", 2000);
  return true;
}

function toggleVoiceMark(index) {
  if (!voiceMode || !Number.isInteger(index)) return;
  if (state.loopSelecting || loopPending) {
    loopTapRange(loopSelFromCols(index, index));
    return;
  }
  const next = M.cloneGroove(state.groove);
  if (!Array.isArray(next.voiceMarks) || next.voiceMarks.length !== next.hh.length) {
    const old = Array.isArray(next.voiceMarks) ? next.voiceMarks : [];
    next.voiceMarks = Array.from({ length: next.hh.length }, (_, i) => old[i] || null);
  }
  voiceLastIndex = index;
  const on = !next.voiceMarks[index];
  next.voiceMarks[index] = on ? "on" : null;
  if (state.perm.kind !== "none") state.perm.kind = "none";
  commit(next);
  retimeSoon();
  if (on) previewVocalBeat(vocalBeatSound());
}

 // 選音色時試聽一下（播放中就不插播，下一圈 retime 會換成新音色）。
async function previewMetroSound(sound) {
  if (transport.playing) return;
  const inst = { voice: "vox1", piano: "pianoAccent", wood: "woodAccent", click: "click" }[sound];
  if (!inst) return;
  kit.ensure();
  // 鋼琴／木魚是合成聲，不用等鼓組樣本載入。
  if (sound === "voice" || sound === "click") {
    try {
      await kit.load(kit.current);
    } catch {
      return;
    }
  }
  if (transport.playing) return;
  kit.play(inst, 110, kit.ensure().currentTime + 0.03, true);
}

function openMetroOptions(event) {
  const g = state.groove;
  const offsets = M.offsetChoices(g.division);
  popover.innerHTML = `
    <button type="button" class="menu-item" data-action="solo">${g.metronomeSolo ? "✓ " : ""}Solo metronome</button>
    <button type="button" class="menu-item" data-action="speed-open">${state.speed.on ? "✓ " : ""}Auto speed up</button>
    <button type="button" class="menu-item" data-action="count-toggle">${g.countIn ? "✓ " : ""}Count it in</button>
    <div class="group-label">節拍器音色</div>
    ${METRO_SOUNDS.map((sound) => `<button type="button" class="menu-item" data-action="metro-voice" data-sound="${sound}">${metroSound() === sound ? "✓ " : ""}${METRO_SOUND_LABELS[sound]}</button>`).join("")}
    <div class="group-label">Offset click</div>
    ${offsets
      .map((offset) => {
        const label = { 1: 'Start on "1"', e: 'Start on "E"', "&": 'Start on "&"', a: 'Start on "A"', rotate: "Rotate through" }[offset];
        return `<button type="button" class="menu-item" data-action="offset" data-offset="${offset}">${g.offset === offset ? "✓ " : ""}${label}</button>`;
      })
      .join("")}`;
  menu.hidden = true;
  popover.hidden = false;
  popover.style.left = `${Math.min(event.clientX, window.innerWidth - 240)}px`;
  popover.style.top = `${event.clientY + 8}px`;
}

function openSpeed() {
  const s = state.speed;
  openModal(`
    <h2>Auto speed up</h2>
    <p>Gradually increase <b id="bpmOut">${s.bpm}</b> bpm every <b id="minOut">${s.minutes}</b> min, starting from the tempo you press play at.</p>
    <label>Amount in BPM <input id="bpmRange" type="range" min="1" max="40" value="${s.bpm}"/></label>
    <label>Interval in minutes <input id="minRange" type="range" min="1" max="20" value="${s.minutes}"/></label>
    <label class="checkline"><input id="keepGoing" type="checkbox" ${s.keep ? "checked" : ""}/> Keep increasing after the first interval</label>
    <div class="modal-actions">
      <button type="button" class="ghost" data-action="speed-off">Turn off</button>
      <button type="button" class="primary" data-action="speed-done">Done</button>
    </div>`);
  $("bpmRange").addEventListener("input", () => {
    $("bpmOut").textContent = $("bpmRange").value;
  });
  $("minRange").addEventListener("input", () => {
    $("minOut").textContent = $("minRange").value;
  });
}

function openGrooves(event) {
  const html = M.PRESETS.map(
    (group) =>
      `<div class="group-label">${group.group}</div>` +
      group.items.map(([name], index) => `<button type="button" class="groove-item" data-action="preset" data-group="${group.group}" data-index="${index}">${name}</button>`).join("")
  ).join("");
  openMenu(html, Math.min(event.clientX, window.innerWidth - 280), event.clientY + 8);
}

function openHelp(which) {
  if (which === "about") {
    openModal(`
      <h2>About Drumgrid</h2>
      <p>Drumgrid is an independent drum-groove editor. Create a pattern on the grid, read it as standard drum notation, hear it, print it, and share a link.</p>
      <p>It is not affiliated with Mike Johnston or Mike's Lessons, and it does not use their name, logo, or recordings.</p>
      <p>鼓聲來自 DRSKit（CC BY 4.0）：DrumGizmo 團隊與 Jes Eiler（DRSDrums）錄音。Rock、Funk、Jazz 是同一套鼓的不同力道與麥克風平衡，保留鼓腔、小鼓鋼絲和鈸的餘音。</p>
      <p>Notation is drawn with <a href="https://abcjs.net/" target="_blank" rel="noreferrer">abcjs</a> (MIT). The ABC panel is the same text the chart is rendered from.</p>
      <div class="modal-actions"><button type="button" class="primary" data-action="close-modal">Done</button></div>`);
    return;
  }
  openModal(`
    <h2>Help</h2>
    <ul class="help-list">
      <li><b>Space</b> starts and stops playback.</li>
      <li><b>Ctrl-Z</b> undo, <b>Ctrl-Y</b> or <b>Ctrl-Shift-Z</b> redo.</li>
      <li><b>Left / right arrows</b> change the tempo when you are not typing.</li>
      <li><b>Click</b> a grid note to turn the usual voice on or off. Snare clicks land as accents, the way a backbeat is written.</li>
      <li><b>Right-click</b> a note (phone: long-press) for open hats, ghosts, cross-stick, buzz, flam, ride, crash, cowbell, and hi-hat foot.</li>
      <li><b>Ctrl and move</b> paints notes on. <b>Alt and move</b> turns them off.</li>
      <li>The <b>Hi-hat</b>, <b>Snare</b>, <b>Kick</b>, and <b>Stickings</b> names open a menu for that whole measure: all on, all off, ghosts, mute, hi-hat foot on the numbers or the &amp;s. Left-click still does this.</li>
      <li><b>Right-click</b> the <b>Hi-hat</b> name (long-press on a phone) for a fill menu: pick a cymbal-row sound (Hi-hat, Ride, Ride Bell, Crash, Cow Bell, Stacker, and the other voices in the cell menu) and a pattern (4ths, 8ths, 16ths, downbeats, upbeats, all on, clear), or a one-tap combo such as Ride on the beat and Bell on the &amp;s, for this bar or every bar. Pattern fills keep notes that are not in the pattern; only Clear wipes the row.</li>
      <li><b>Beat numbers</b> above the grid (1, 2, 3, 4) open a small menu to set just that beat to 8ths, 16ths, 8th triplets (3連音), sextuplets (6連音), or 32nds (8連音). Other beats keep the global grid. 還原 puts that beat back. Changing the left-hand global grid (1/8, 1/16, triplets, MIX) clears all per-beat settings. Undo restores them.</li>
      <li><b>混合 12</b> is 12 dots per beat, so 16ths and 8th triplets can share a bar. <b>Double shuffle</b>（左邊按鈕，或 Hi-hat 選單）一鍵把 Hi-hat 填成每拍 6 等分的 1、3、4、6 點。需要 6 連音、8 連音時，點每一拍上方的數字設定那一拍即可。</li>
      <li><b>腳部</b>（下方按鈕或 Kick 名字）一鍵：大鼓正拍、踩 Hi-hat 正拍、反拍、八分音符；大鼓和踩 Hi-hat 在同一格會一起保留。</li>
      <li><b>歌詞</b>可以打在每一格上方，也會出現在五線譜上，並跟著分享連結走。按「貼整句歌詞」可一次貼上整句或整段：預設一個中文字對一下大鼓，空格和標點會略過，英文單字算一個，跨小節自動往下填。也可改對小鼓或每個格子。對齊後若要改回來，按「復原」。</li>
      <li><b>Stickings</b> can be Off, Right, Left, R/L, or Count. Count prints the syllable (1 e &amp; a). The measure menu also offers paradiddle, double paradiddle, and paradiddle-diddle when those patterns fit the grid.</li>
      <li><b>音符長度</b>：直接點已有音符（不用先按模式鍵），底部出現大顆 ＋／－，一格一格延長／縮短這個音的寫出長度；再點同一格刪除音符。</li>
      <li><b>框選循環</b>：不用先按按鈕，直接點五線譜音符或下方格子（Vocal 模式點拍點圓圈或五線譜音符），點第一個記起點、再點最後一個就完成，藍框顯示範圍，只循環播放框起來的範圍，可以只框兩拍、跨小節，節拍器和 MP3 同步也只播框內。按「清除框選」回到整段循環。要點格子寫音符，先按播放列「✏️ 編輯格子」；Vocal 模式要標記拍點，先按「✏️ 標記拍點」。</li>
      <li><b>🎤 人聲</b>：上方人聲鍵開啟後，五線譜照常顯示，只隱藏 Hi-hat、小鼓、大鼓三排格子，留一排拍點圓圈加歌詞。點圓圈標記要唱的拍點（再點一次取消），歌詞打在圓圈上方，或按「貼整句歌詞」對到標記的拍點。播放只出拍點聲、不放大小鼓，標記處比較大聲，音色可選老師人聲數拍／鋼琴／木魚／節拍音。關閉就回到三排格子與鼓聲，標記和歌詞都還在。</li>
      <li><b>Metronome</b> options: solo, count-in, auto speed up, and an offset click that moves the strong beat to the e, &amp;, or a, or rotates each loop.</li>
      <li><b>Swing</b> delays the upbeats in playback only. 33% is a triplet shuffle. 50% is a dotted-eighth and sixteenth. The printed chart stays straight. Tuplet beats (3連音 / 6連音) are not swung.</li>
      <li><b>Share</b> copies a link. Bookmark it, or paste the query string from another groove tool that uses TimeSig, Div, H, S, and K.</li>
      <li>譜會自動留在這台電腦／手機的瀏覽器裡。</li>
      <li><b>列印</b>可選直向或橫向，一行最多 4 小節。Download saves SVG, PNG, or a MIDI file.</li>
    </ul>
    <div class="modal-actions">
      <button type="button" class="ghost" data-action="about">About</button>
      <button type="button" class="primary" data-action="close-modal">Done</button>
    </div>`);
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fileStem() {
  return (state.groove.title || "drumgrid").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "drumgrid";
}

async function downloadPng() {
  const svg = $("sheet").querySelector("svg");
  if (!svg) return;
  const clone = svg.cloneNode(true);
  const box = svg.getBoundingClientRect();
  clone.setAttribute("width", String(Math.ceil(box.width)));
  clone.setAttribute("height", String(Math.ceil(box.height)));
  const xml = new XMLSerializer().serializeToString(clone);
  const img = new Image();
  const loaded = new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
  });
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  await loaded;
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = img.width * scale;
  canvas.height = img.height * scale;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  downloadBlob(`${fileStem()}.png`, blob);
}


function lyricAlignLabel(align) {
  if (align === "snare") return "小鼓";
  if (align === "all") return "格子";
  if (align === "voice") return "標記的";
  return "大鼓";
}

function defaultPasteMeasure(el) {
  if (el && el.dataset && el.dataset.m != null && el.dataset.m !== "") {
    const m = Number(el.dataset.m);
    if (Number.isInteger(m) && m >= 0 && m < state.groove.measures) return m;
  }
  return Math.max(0, Math.min(state.groove.measures - 1, lastLyricMeasure || 0));
}

function openLyricPaste(el) {
  const g = state.groove;
  const start = defaultPasteMeasure(el);
  const options = Array.from({ length: g.measures }, (_, i) => {
    const selected = i === start ? " selected" : "";
    return `<option value="${i}"${selected}>第 ${i + 1} 小節</option>`;
  }).join("");
  const align = voiceMode
    ? "voice"
    : lastLyricAlign === "snare" || lastLyricAlign === "all" ? lastLyricAlign : "kick";
  openModal(`
    <h2>貼整句歌詞</h2>
    <p>把整句或整段貼進來，會依序對到拍點。空格和標點會自動略過；一個中文字對一下，英文單字算一個，跨小節會自動往下填。</p>
    <textarea id="lyricPasteText" class="lyric-paste-text" rows="6" placeholder="在這裡貼上歌詞…"></textarea>
    <div class="lyric-paste-opts">
      <label>對齊到
        <select id="lyricPasteAlign">
          <option value="voice"${align === "voice" ? " selected" : ""}>標記的拍點（Vocal 模式點的圓圈）</option>
          <option value="kick"${align === "kick" ? " selected" : ""}>大鼓（Kick 有打的格子）</option>
          <option value="snare"${align === "snare" ? " selected" : ""}>小鼓（Snare 有打的格子）</option>
          <option value="all"${align === "all" ? " selected" : ""}>每個格子</option>
        </select>
      </label>
      <label>從哪一小節開始
        <select id="lyricPasteStart">${options}</select>
      </label>
    </div>
    <p id="lyricPastePreview" class="lyric-paste-preview"></p>
    <div class="modal-actions">
      <button type="button" class="ghost" data-action="close-modal">取消</button>
      <button type="button" class="primary" data-action="lyric-paste-apply">對齊到拍點</button>
    </div>`);
  const text = $("lyricPasteText");
  const preview = () => updateLyricPastePreview();
  text.addEventListener("input", preview);
  $("lyricPasteAlign").addEventListener("change", preview);
  $("lyricPasteStart").addEventListener("change", preview);
  preview();
  setTimeout(() => text.focus(), 0);
}

function lyricPasteSettings() {
  const alignEl = $("lyricPasteAlign");
  const startEl = $("lyricPasteStart");
  const textEl = $("lyricPasteText");
  const align = alignEl ? alignEl.value : "kick";
  const startMeasure = startEl ? Number(startEl.value) : 0;
  const text = textEl ? textEl.value : "";
  return { align, startMeasure, text };
}

function updateLyricPastePreview() {
  const box = $("lyricPastePreview");
  if (!box) return;
  const { align, startMeasure, text } = lyricPasteSettings();
  const tokens = M.tokenizeLyrics(text);
  const slots = M.lyricAlignSlots(state.groove, { align, startMeasure });
  const where = `從第 ${startMeasure + 1} 小節起`;
  const target = lyricAlignLabel(align);
  if (!tokens.length) {
    box.textContent = `${where}有 ${slots.length} 個${target}拍點。貼上歌詞後就可以對齊。`;
    return;
  }
  if (!slots.length) {
    box.textContent = `${where}沒有可對齊的${target}拍點。請改對齊方式、換起始小節，或先打上${target}。`;
    return;
  }
  if (tokens.length <= slots.length) {
    box.textContent = `這段有 ${tokens.length} 個字，${where}有 ${slots.length} 個${target}拍點，可以全部放完。`;
    return;
  }
  box.textContent = `這段有 ${tokens.length} 個字，${where}只有 ${slots.length} 個${target}拍點，會剩 ${tokens.length - slots.length} 個字沒放。`;
}

function applyLyricPaste() {
  const { align, startMeasure, text } = lyricPasteSettings();
  lastLyricAlign = align === "snare" || align === "all" || align === "voice" ? align : "kick";
  lastLyricMeasure = startMeasure;
  if (!M.tokenizeLyrics(text).length) {
    toast("請先貼上歌詞");
    return;
  }
  const result = M.alignPastedLyrics(state.groove, text, { align, startMeasure });
  if (!result.slots.length) {
    toast(align === "voice"
      ? `從第 ${startMeasure + 1} 小節起還沒有標記的拍點，請先點圓圈標記要唱的位置。`
      : `從第 ${startMeasure + 1} 小節起沒有可對齊的${lyricAlignLabel(align)}拍點，請改對齊方式或先打上拍點。`, 4000);
    return;
  }
  closeModal();
  commit(result.groove);
  if (result.leftover) {
    const left = result.leftoverTokens.join("");
    toast(`已對齊 ${result.placed} 個字，還剩 ${result.leftover} 個字沒放：${left}。不對的話按「復原」。`, 6000);
  } else {
    toast(`已對齊 ${result.placed} 個字。不對的話按「復原」。`, 4000);
  }
}

function handleAction(el, event) {
  const action = el.dataset.action;
  if (action === "close-float") {
    closeFloaters();
    return;
  }
  if (action === "kit") chooseKit(el.dataset.kit);
  else if (action === "division") changeDivision(Number(el.dataset.div));
  else if (action === "time") {
    const g = state.groove;
    const tops = Array.from({ length: 14 }, (_, i) => i + 2)
      .map((n) => `<option ${n === g.top ? "selected" : ""}>${n}</option>`)
      .join("");
    openModal(`<h2>選擇拍號</h2>
      <div class="sig-row"><select id="sigTop">${tops}</select><b>/</b>
      <select id="sigBottom">${[4, 8, 16].map((n) => `<option ${n === g.bottom ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      <div class="modal-actions"><button type="button" class="ghost" data-action="close-modal">Cancel</button><button type="button" class="primary" data-action="time-done">Done</button></div>`);
  } else if (action === "time-done") {
    const result = M.setTimeSignature(state.groove, Number($("sigTop").value), Number($("sigBottom").value));
    closeModal();
    if (result.error) toast(result.error);
    else commit(result.groove);
  } else if (action === "beat-subdiv-menu") {
    openBeatSubdivMenu(el, event);
  } else if (action === "beat-subdiv") {
    const next = M.setBeatSubdiv(state.groove, Number(el.dataset.m), Number(el.dataset.b), el.dataset.cells === "default" ? null : Number(el.dataset.cells));
    if (M.gpHasAny(next)) {
      const mm = Number(el.dataset.m);
      next.gpMeasures[mm] = M.measureToGpBeats(next, mm);
    }
    closeFloaters();
    commit(next);
  } else if (action === "double-shuffle") {
    applyDoubleShuffle(el);
  } else if (action === "feet-menu") {
    openFeetMenu(el, event);
  } else if (action === "feet-fill") {
    applyFeet(el);
  } else if (action === "print-menu") {
    openPrintMenu(el, event);
  } else if (action === "print-go") {
    closeFloaters();
    printChart(el.dataset.orient);
  } else if (action === "view" || action === "grid-view-toggle") {
    if (voiceMode) setVoiceMode(false, { quiet: true });
    toggleGridFold();
  } else if (action === "single-measure-toggle") {
    toggleSingleMeasure();
  } else if (action === "grid-show-all") {
    setGridFold(null);
  } else if (action === "grid-collapse") {
    setGridFold("none");
  } else if (action === "grid-edit-loop") {
    const list = gridMeasuresOfLoop(normalizedLoopSel(state.groove));
    if (list.length) setGridFold(list, { scroll: true });
  } else if (action === "__view_old") {
    if (voiceMode) setVoiceMode(false, { quiet: true });
    state.groove = M.cloneGroove(state.groove);
    state.groove.viewMode = !state.groove.viewMode;
    paint();
    writeUrl();
  } else if (action === "undo") undo();
  else if (action === "redo") redo();
  else if (action === "play") togglePlay();
  else if (action === "cymbal-sound") {
    state.cymbalSound = el.dataset.sound;
    menu.innerHTML = cymbalMenuHtml(el.dataset.m);
  } else if (action === "cymbal-fill") applyCymbalFill(el);
  else if (action === "cymbal-combo") applyCymbalCombo(el);
  else if (action === "cymbal-downup") applyCymbalDownUp(el);
  else if (action === "cymbal-mute") {
    const scope = el.dataset.scope;
    const measure = Number(el.dataset.m);
    let next = M.cloneGroove(state.groove);
    if (scope === "all") {
      for (let m = 0; m < next.measures; m++) next = M.toggleMute(next, "hh", m);
    } else next = M.toggleMute(state.groove, "hh", measure);
    commit(next);
    closeFloaters();
    toast("已切換 Hi-hat 靜音");
  }
  else if (action === "loop") {
    transport.looping = !transport.looping;
    paintChrome();
  } else if (action === "loop-select") {
    setLoopSelecting(!state.loopSelecting);
  } else if (action === "loop-select-clear") {
    applyLoopSel(null);
  } else if (action === "loop-select-cancel") {
    cancelLoopPending();
  } else if (action === "note-len") adjustSelectedNoteLen(Number(el.dataset.delta));
  else if (action === "gp-enter") gpToggleCursorDrum();
  else if (action === "gp-drum") gpSetDrum(el.dataset.drum);
  else if (action === "gp-dur") gpAdjustDurSelected(Number(el.dataset.delta));
  else if (action === "gp-dot") gpToggleDotSelected();
  else if (action === "gp-triplet") gpToggleTripletSelected();
  else if (action === "gp-rest") gpMakeRestSelected();
  else if (action === "gp-delete") gpDeleteSelected();
  else if (action === "gp-copy") gpCopySelected();
  else if (action === "gp-paste") gpPasteAtCursor();
  else if (action === "note-len-close") {
    state.noteSel = null;
    state.gpSel = null;
    paintNoteLenBar();
  } else if (action === "voice-toggle") {
    setVoiceMode(!voiceMode);
  } else if (action === "vocal-paste-pitch") {
    togglePitchPaste();
  } else if (action === "vocal-pitch-apply") {
    applyPitchPaste();
  } else if (action === "vocal-pitch-clear") {
    clearPitchAll();
  } else if (action === "vocal-pitch-close") {
    togglePitchPaste(false);
  } else if (action === "voice-mark") {
    toggleVoiceMark(Number(el.dataset.i));
  } else if (action === "melody-staff") {
    if (!voiceMode) return;
    melodyStaffOn = !melodyStaffOn;
    closePitchPop();
    paintVocalMelody();
    renderNotation();
  } else if (action === "vocal-drums") {
    if (!voiceMode) return;
    vocalDrums = !vocalDrums;
    paintVocalMelody();
    writeUrl();
    retimeSoon();
    if (vocalDrums && transport.playing) {
      kit.load(kit.current).then(() => {
        if (voiceMode && vocalDrums) retimeSoon();
      }).catch(() => setSampleStatus("載入音色失敗"));
    }
  } else if (action === "metro-options") openMetroOptions(event);
  else if (action === "permutations") {
    state.permOpen = !state.permOpen;
    renderPerm();
  } else if (action === "perm-kind") {
    state.perm.kind = el.dataset.kind;
    state.permOpen = true;
    renderPerm();
    paintBanner();
    scheduleNotation();
  } else if (action === "perm-group") {
    const ids = el.dataset.ids.split(",").map(Number);
    if (el.checked) ids.forEach((id) => state.perm.sections.add(id));
    else ids.forEach((id) => state.perm.sections.delete(id));
    if (state.perm.sections.size === 0) state.perm.sections.add(0);
    paintBanner();
    scheduleNotation();
  } else if (action === "perm-flag") {
    state.perm[el.dataset.flag] = el.checked;
    paintBanner();
    scheduleNotation();
  } else if (action === "perm-count") {
    const next = M.cloneGroove(state.groove);
    next.countIn = el.checked;
    commit(next, { history: false });
  } else if (action === "perm-apply") applyExercise();
  else if (action === "grooves") openGrooves(event);
  else if (action === "preset") {
    const group = M.PRESETS.find((item) => item.group === el.dataset.group);
    const query = group.items[Number(el.dataset.index)][1];
    const next = M.loadPreset(query);
    next.metronome = state.groove.metronome;
    state.perm.kind = "none";
    closeFloaters();
    commit(next);
  } else if (action === "help") openHelp("help");
  else if (action === "about") openHelp("about");
  else if (action === "clear") {
    clearDraft();
    // 20261223i：全部清除＝回到 1 小節空白譜；commit 會先把完整狀態存進 Undo，按一次復原即可還原。
    commit(M.clearNotes(state.groove));
    state.loopSel = null;
    loopPending = null;
    state.gpSel = null;
    state.noteSel = null;
    lastSheetTapM = 0;
    lastPlayM = null;
    if (Array.isArray(gridFold)) gridFold = [0];
    paint();
  }
  else if (action === "toms") {
    const next = M.cloneGroove(state.groove);
    next.showToms = (next.showToms + 1) % 4;
    commit(next);
  } else if (action === "stickings-menu") {
    openMenu(
      `<button type="button" data-action="stick-toggle"><b>Show or hide stickings</b></button>
       <button type="button" data-action="stick-reverse"><b>Reverse stickings R/L</b></button>`,
      event.clientX - 40,
      event.clientY - 20
    );
  } else if (action === "stick-toggle") {
    const next = M.cloneGroove(state.groove);
    next.showStickings = !next.showStickings;
    closeFloaters();
    commit(next);
  } else if (action === "stick-reverse") {
    closeFloaters();
    commit(M.reverseStickings(state.groove));
  } else if (action === "download-menu") {
    openMenu(
      `<button type="button" data-action="dl-svg">Download SVG image</button>
       <button type="button" data-action="dl-png">Download PNG image</button>
       <button type="button" data-action="dl-mid">Download MIDI file</button>`,
      event.clientX - 40,
      event.clientY - 20
    );
  } else if (action === "dl-svg") {
    closeFloaters();
    const svg = $("sheet").querySelector("svg");
    if (!svg) return;
    downloadBlob(`${fileStem()}.svg`, new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
  } else if (action === "dl-png") {
    closeFloaters();
    downloadPng().catch(() => toast("Could not build a PNG from this chart."));
  } else if (action === "dl-mid") {
    closeFloaters();
    const g = sourceGroove();
    const hits = M.hitsForGroove(g).concat(g.metronome ? M.metronomeHits(g, { rate: g.metronome, offset: g.offset === "rotate" ? "1" : g.offset }) : []);
    downloadBlob(`${fileStem()}.mid`, new Blob([M.encodeMidi(hits, g.tempo)], { type: "audio/midi" }));
  } else if (action === "print") printChart(state.printOrient || "portrait");
  else if (action === "share") openShare(false);
  else if (action === "share-compact") openShare(true);
  else if (action === "short-share") makeShortLink();
  else if (action === "copy-share") {
    const field = $("shareUrl");
    field.select();
    navigator.clipboard?.writeText(field.value).then(
      () => toast("Link copied"),
      () => document.execCommand("copy")
    );
  } else if (action === "legend") {
    const next = M.cloneGroove(state.groove);
    next.showLegend = !next.showLegend;
    commit(next, { history: false });
  } else if (action === "abc-toggle") {
    state.abcOpen = !state.abcOpen;
    $("abcBody").hidden = !state.abcOpen;
    $("abcToggle").textContent = state.abcOpen ? "隱藏 ABC 記譜" : "顯示 ABC 記譜";
  } else if (action === "rerender") {
    state.abcDirty = true;
    renderNotation();
  } else if (action === "save-abc") {
    downloadBlob(`${fileStem()}.abc`, new Blob([$("abc").value], { type: "text/plain" }));
  } else if (action === "add-measure") commit(M.addMeasure(state.groove));
  else if (action === "insert-measure-before") {
    const at = Number(el.dataset.m);
    if (state.groove.measures >= M.MAX_MEASURES) { toast(`最多 ${M.MAX_MEASURES} 小節`); return; }
    commit(M.insertMeasureBefore(state.groove, at));
    state.loopSel = null;
    loopPending = null;
    state.gpSel = null;
    state.noteSel = null;
    toast(`已在第 ${at + 1} 小節前插入一個空白小節，按「復原」可還原`);
  }
  else if (action === "close-measure") commit(M.removeMeasure(state.groove, Number(el.dataset.m)));
  else if (action === "toggle-split") {
    const next = M.cloneGroove(state.groove);
    next.split = !next.split;
    commit(next);
    toast(next.split ? "譜面分成上下兩行：上面手、下面腳" : "譜面合回一行", 1800);
  } else if (action === "toggle-break") {
    const at = Number(el.dataset.m);
    const turnedOn = !M.hasBreakAfter(state.groove, at);
    commit(M.toggleBreak(state.groove, at));
    toast(turnedOn ? `第 ${at + 1} 小節後面會換行` : `第 ${at + 1} 小節後面不強制換行了`, 1800);
  }
  else if (action === "paste-lyrics") openLyricPaste(el);
  else if (action === "lyric-paste-apply") applyLyricPaste();
  else if (action === "close-modal") closeModal();
  else if (action === "metro-voice" || action === "voice-sound") {
    const sound = el.dataset.sound || (el.dataset.voice === "1" ? "voice" : "click");
    // Vocal 模式裡選音色就留在Vocal 模式（只換拍點音色，鼓還是不出聲）並記住選擇。
    if (voiceMode) setVoiceModeSound(sound);
    else setMetroSound(sound);
    closeFloaters();
    paintLoopSel();
    toast(`拍點${METRO_SOUND_LABELS[sound]}${voiceMode ? "（Vocal 模式只出拍點、不放鼓）" : ""}`);
    previewMetroSound(sound);
    retimeSoon();
  } else if (action === "solo") {
    const next = M.cloneGroove(state.groove);
    next.metronomeSolo = !next.metronomeSolo;
    if (next.metronomeSolo && !next.metronome) next.metronome = 4;
    closeFloaters();
    commit(next, { history: false });
    retimeSoon();
  } else if (action === "count-toggle") {
    const next = M.cloneGroove(state.groove);
    next.countIn = !next.countIn;
    closeFloaters();
    commit(next, { history: false });
  } else if (action === "offset") {
    const next = M.cloneGroove(state.groove);
    next.offset = el.dataset.offset;
    closeFloaters();
    commit(next, { history: false });
    retimeSoon();
  } else if (action === "speed-open") {
    closeFloaters();
    openSpeed();
  } else if (action === "speed-done") {
    state.speed.on = true;
    state.speed.bpm = Number($("bpmRange").value);
    state.speed.minutes = Number($("minRange").value);
    state.speed.keep = $("keepGoing").checked;
    state.speed.base = null;
    closeModal();
    paintChrome();
    toast(`已開啟自動加速：播放時每 ${state.speed.minutes} 分鐘平均加快 ${state.speed.bpm}，會慢慢一格一格往上加，速度列旁會顯示提示`);
  } else if (action === "speed-off") {
    state.speed.on = false;
    state.speed.base = null;
    closeModal();
    paintChrome();
    toast("已關閉自動加速");
  } else if (action === "articulate") {
    const inst = el.dataset.inst;
    const index = Number(el.dataset.i);
    const value = el.dataset.value === "off" ? null : el.dataset.value;
    const next = M.cloneGroove(state.groove);
    next[inst][index] = value;
    if (value && inst === "sticking") next.showStickings = true;
    if (value && inst !== "sticking" && !state.loopSelecting && !voiceMode) state.noteSel = { inst, index };
    if (state.perm.kind !== "none") state.perm.kind = "none";
    closeFloaters();
    commit(next);
    if (value && inst !== "sticking") syncGpSelFromGrid(inst, index);
    preview(inst, value);
  } else if (action === "batch") {
    const inst = el.dataset.inst;
    const measure = Number(el.dataset.m);
    const value = el.dataset.value;
    closeFloaters();
    if (value === "mute") commit(M.toggleMute(state.groove, inst === "sticking" ? "snare" : inst, measure));
    else commit(M.fillMeasure(state.groove, inst, measure, value));
  }
}

function openShare(compact) {
  const voiceQ = voiceMode ? "&Voice=1&VocalSound=" + vocalBeatSound() + (vocalDrums ? "" : "&VocalDrums=0") : "";
  const query = compact ? `c=${encodeURIComponent(M.toCompact(state.groove))}${voiceQ}` : toQuery();
  const url = `${location.origin}${location.pathname}?${query}`;
  const embed = `<iframe src="${url}${url.includes("Mode=view") ? "" : "&Mode=view"}" width="100%" height="460" style="border:0" title="Drumgrid groove"></iframe>`;
  openModal(`
    <h2>Share this groove</h2>
    <p>Use this URL to share or save the groove. You can also bookmark this page.</p>
    <div class="checkline">
      <label><input type="checkbox" id="compactBox" ${compact ? "checked" : ""}/> Compact link</label>
      <label><input type="checkbox" id="embedBox"/> Embed code</label>
    </div>
    <input id="shareUrl" type="text" readonly value="${compact ? url : url}"/>
    <div class="modal-actions">
      <button type="button" data-action="short-share">產生短網址</button>
      <button type="button" class="primary" data-action="copy-share">Copy</button>
    </div>`);
  const field = $("shareUrl");
  const full = `${location.origin}${location.pathname}?${toQuery()}`;
  const short = `${location.origin}${location.pathname}?c=${encodeURIComponent(M.toCompact(state.groove))}${voiceQ}`;
  const sync = () => {
    const useShort = $("compactBox").checked;
    const base = useShort ? short : full;
    field.value = $("embedBox").checked ? embed.replace(url, base.includes("Mode=view") ? base : `${base}&Mode=view`) : base;
  };
  $("compactBox").addEventListener("change", sync);
  $("embedBox").addEventListener("change", sync);
  field.focus();
  field.select();
}

// 20261223i：真正縮網址。主方案 is.gd（JSONP，不受跨網域限制），失敗或逾時改用 tinyurl；兩家都失敗就丟錯，不假裝已縮短。
function shortenViaIsGd(longUrl, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const cb = `__isgdCb_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const script = document.createElement("script");
    let done = false;
    const cleanup = () => {
      clearTimeout(timer);
      try { delete window[cb]; } catch { window[cb] = undefined; }
      script.remove();
    };
    const timer = setTimeout(() => { if (!done) { done = true; cleanup(); reject(new Error("is.gd timeout")); } }, timeoutMs);
    window[cb] = (data) => {
      if (done) return;
      done = true;
      cleanup();
      const u = data && typeof data.shorturl === "string" ? data.shorturl.trim() : "";
      if (/^https?:\/\/is\.gd\/\S+$/.test(u)) resolve(u.replace(/^http:/, "https:"));
      else reject(new Error("is.gd failed"));
    };
    script.onerror = () => { if (!done) { done = true; cleanup(); reject(new Error("is.gd error")); } };
    script.src = `https://is.gd/create.php?format=json&callback=${encodeURIComponent(cb)}&url=${encodeURIComponent(longUrl)}`;
    document.head.appendChild(script);
  });
}

async function shortenViaTinyurl(longUrl, timeoutMs = 8000) {
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = setTimeout(() => ctrl && ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(longUrl)}`, ctrl ? { signal: ctrl.signal } : {});
    if (!res.ok) throw new Error("tinyurl http");
    const text = (await res.text()).trim();
    if (!/^https?:\/\/tinyurl\.com\/\S+$/.test(text)) throw new Error("tinyurl failed");
    return text.replace(/^http:/, "https:");
  } finally {
    clearTimeout(timer);
  }
}

async function shortenUrl(longUrl) {
  try {
    return await shortenViaIsGd(longUrl);
  } catch {
    return await shortenViaTinyurl(longUrl);
  }
}

async function makeShortLink() {
  const field = $("shareUrl");
  if (!field) return;
  const compact = `${location.origin}${location.pathname}?c=${encodeURIComponent(M.toCompact(state.groove))}`;
  const btn = document.querySelector('[data-action="short-share"]');
  if (btn) {
    btn.disabled = true;
    btn.textContent = "產生中…";
  }
  try {
    let short;
    try {
      short = await shortenUrl(compact);
    } catch {
      field.value = compact;
      if ($("compactBox")) $("compactBox").checked = true;
      field.focus();
      field.select();
      toast("短網址服務暫時忙碌，已先提供完整分享連結", 4200);
      return;
    }
    field.value = short;
    if ($("compactBox")) $("compactBox").checked = true;
    if ($("embedBox")) $("embedBox").checked = false;
    field.focus();
    field.select();
    navigator.clipboard?.writeText(short).then(
      () => toast("短網址已複製"),
      () => toast("短網址已產生，請按 Copy")
    );
  } catch {
    toast("短網址產生失敗，請改用上面的網址");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "產生短網址";
    }
  }
}

function onMetro(rate) {
  const next = M.cloneGroove(state.groove);
  next.metronome = rate;
  commit(next, { history: false });
  retimeSoon();
}

let pressTimer = 0;
let eighthsHeld = false;
let pressStartX = 0;
let pressStartY = 0;
let pressPointerId = null;
let pressMoved = false;
let touchCellPress = false;
const LONG_PRESS_MS = 480;
const MOVE_CANCEL_PX = 10;

function clearPressTimer() {
  clearTimeout(pressTimer);
  pressTimer = 0;
}

function pressDistance(event) {
  return Math.hypot(event.clientX - pressStartX, event.clientY - pressStartY);
}

function endPressWatch(event) {
  if (pressPointerId != null && event && event.pointerId !== pressPointerId) return;
  document.removeEventListener("pointermove", onPressMove);
  document.removeEventListener("pointerup", onPressEnd);
  document.removeEventListener("pointercancel", onPressEnd);
  clearPressTimer();
  pressPointerId = null;
  if (eighthsHeld) {
    setTimeout(() => { eighthsHeld = false; }, 400);
  }
}

function onPressMove(event) {
  if (pressPointerId != null && event.pointerId !== pressPointerId) return;
  if (event.pointerType === "mouse") return;
  if (pressDistance(event) > MOVE_CANCEL_PX) {
    pressMoved = true;
    clearPressTimer();
  }
}

function onPressEnd(event) {
  endPressWatch(event);
}

function startPressWatch(event) {
  pressStartX = event.clientX;
  pressStartY = event.clientY;
  pressPointerId = event.pointerId;
  pressMoved = false;
  document.addEventListener("pointermove", onPressMove);
  document.addEventListener("pointerup", onPressEnd);
  document.addEventListener("pointercancel", onPressEnd);
}
const SCHOOLS = {
  rhythm: {
    name: "節奏感",
    logo: "images/musicdance-logo.png",
    home: "https://www.musicdance.com.tw/",
    homeLabel: "← 回節奏感官網",
    og: "og-rhythm.png",
    color: "#2c4a3c",
    alt: "節奏感鼓譜編寫工具：格子鼓譜與歌詞",
  },
  moonick: {
    name: "慕尼克",
    logo: "images/moonick-logo.png",
    home: "https://moonickmusic.com/",
    homeLabel: "← 回慕尼克官網",
    og: "og-moonick.png",
    color: "#111111",
    alt: "慕尼克鼓譜編寫工具：格子鼓譜與歌詞",
  },
};

function hostSchool() {
  const host = location.hostname.toLowerCase().replace(/\.$/, "");
  if (host === "musicdance.com.tw" || host.endsWith(".musicdance.com.tw")) return "rhythm";
  if (host === "moonickmusic.com" || host.endsWith(".moonickmusic.com")) return "moonick";
  return "";
}

function initialSchool() {
  const locked = hostSchool();
  if (locked) return locked;
  const query = new URLSearchParams(location.search).get("school");
  if (query === "rhythm" || query === "moonick") return query;
  return "moonick";
}

function setMeta(id, value) {
  const el = document.getElementById(id);
  if (el) el.setAttribute("content", value);
}

function applySchool(school) {
  const info = SCHOOLS[school] || SCHOOLS.rhythm;
  document.documentElement.dataset.school = school in SCHOOLS ? school : "rhythm";
  $("brandLogo").src = info.logo;
  $("brandLogo").alt = info.name;
  $("brandName").textContent = info.name;
  $("brandHome").href = info.home;
  $("homeBack").href = info.home;
  $("homeBack").textContent = info.homeLabel;
  const title = `鼓譜編寫工具｜${info.name}`;
  document.title = title;
  const image = new URL(info.og, location.href).href;
  setMeta("og-image", image);
  setMeta("twitter-image", image);
  setMeta("og-title", title);
  setMeta("twitter-title", title);
  setMeta("og-url", location.href);
  setMeta("og-image-alt", info.alt);
  $("favicon").href = info.logo;
  $("appleIcon").href = info.logo;
  document.querySelector('meta[name="theme-color"]').setAttribute("content", info.color);
}

function boot() {
  if (!startInVoiceMode && typeof editModes.drum === "boolean") state.loopSelecting = editModes.drum;
  applySchool(initialSchool());
  renderDivisions();
  paint();
  renderPerm();
  setSampleStatus("載入音色中");
  kit.load(rememberedKit()).then(() => setSampleStatus("")).catch(() => setSampleStatus("音色載入失敗"));
  bindSheetGridSplit();
  bindBarNow();
  bindVocalMelody();
  bindLoopSelect();
  bindSheetLoopSelect();
  bindStickyPlayer();
  if (startInVoiceMode) {
    if (startVoiceSound) setVocalBeatSound(startVoiceSound);
    setVoiceMode(true, { quiet: true, preserveMetronome: true });
  }
  if (!startInVoiceMode) prepareRestoredEditing();
  initGridFold();
  installSingleMeasureTap();
  syncTopUndo();
  paint();
  // 用瀏覽器選單（Ctrl+P／⌘P）列印時，也用紙張版面重畫（方向由列印視窗決定）。
  window.addEventListener("beforeprint", () => {
    if (printing) return;
    printing = { width: PRINT_WIDTH[state.printOrient || "portrait"], capacity: PRINT_CAPACITY[state.printOrient || "portrait"], auto: true };
    renderNotation();
    document.body.classList.add("printing");
  });
  window.addEventListener("afterprint", () => {
    if (!printing || !printing.auto) return;
    printing = null;
    document.body.classList.remove("printing");
    renderNotation();
  });
  window.addEventListener("resize", fitWritingArea);

  let lyricBase = null;
  $("grid").addEventListener("focusin", (event) => {
    if (!event.target.classList || !event.target.classList.contains("lyric")) return;
    if (!lyricBase) lyricBase = M.cloneGroove(state.groove);
    const index = Number(event.target.dataset.i);
    if (Number.isInteger(index) && index >= 0) {
      const npm = M.notesPerMeasureOf(state.groove);
      if (npm > 0) lastLyricMeasure = Math.max(0, Math.min(state.groove.measures - 1, Math.floor(index / npm)));
    }
  });
  $("grid").addEventListener("input", (event) => {
    const input = event.target;
    if (!input.classList || !input.classList.contains("lyric")) return;
    const index = Number(input.dataset.i);
    state.groove.lyrics[index] = input.value.slice(0, 12);
    state.abcDirty = false;
    scheduleNotation();
    scheduleUrl();
  });
  $("grid").addEventListener("focusout", () => {
    setTimeout(() => {
      if (document.activeElement && document.activeElement.classList.contains("lyric")) return;
      if (!lyricBase) return;
      const changed = lyricBase.lyrics.some((text, index) => (text || "") !== (state.groove.lyrics[index] || ""));
      if (changed) {
        state.past.push(lyricBase);
        if (state.past.length > 80) state.past.shift();
        state.future = [];
        paintChrome();
      }
      lyricBase = null;
      writeUrl();
    }, 0);
  });

  document.body.addEventListener("click", (event) => {
    if (event.target.closest && event.target.closest(".lyric")) return;
    const actionEl = event.target.closest("[data-action], [data-metro]");
    if (actionEl?.dataset.metro != null && actionEl.closest(".metro")) {
      onMetro(Number(actionEl.dataset.metro));
      return;
    }
    if (actionEl?.dataset.action) {
      handleAction(actionEl, event);
      return;
    }
    const label = event.target.closest("[data-label]");
    if (label) {
      if (state.suppressClick) {
        state.suppressClick = false;
        return;
      }
      if (label.hasAttribute("data-cymbal-menu")) openCymbalMenu(label, event);
      else openLabelMenu(label, event);
      return;
    }
    if (voiceMode && event.target.closest("#grid")) return;
    const cell = event.target.closest(".cell");
    if (cell) {
      if (state.loopSelecting) return;
      if (state.suppressClick) {
        state.suppressClick = false;
        touchCellPress = false;
        return;
      }
      touchCellPress = false;
      const inst = cell.dataset.inst;
      const index = Number(cell.dataset.i);
      // 20261224d：老師要求圓圈點一下就輸入／刪除。點空格＝寫上音並選取它（方便底部 ＋／－ 調長度）；
      // 點已有音符＝第一下就直接刪除（不再先選取、再點第二下才刪）。
      // 手法（sticking）維持原本點選循環，不進長度列。
      if (inst !== "sticking") {
        const isOn = !!state.groove[inst][index];
        if (isOn) {
          if (state.noteSel && state.noteSel.inst === inst && state.noteSel.index === index) state.noteSel = null;
          setCell(inst, index, "toggle");
          syncGpSelFromGrid(inst, index);
          return;
        }
        state.noteSel = { inst, index };
        setCell(inst, index, "toggle");
        syncGpSelFromGrid(inst, index);
        return;
      }
      setCell(inst, index, "toggle");
      return;
    }
    if (!event.target.closest("#menu") && !event.target.closest("#popover") && !event.target.closest("#modal")) closeFloaters();
  });

  $("grid").addEventListener("contextmenu", (event) => {
    if (voiceMode || state.loopSelecting) { event.preventDefault(); return; }
    const cymbalLabel = event.target.closest("[data-cymbal-menu]");
    if (cymbalLabel) {
      event.preventDefault();
      clearTimeout(pressTimer);
      if (eighthsHeld) {
        eighthsHeld = false;
        return;
      }
      state.suppressClick = true;
      openCymbalMenu(cymbalLabel, event);
      return;
    }
    const cell = event.target.closest(".cell");
    if (!cell) return;
    event.preventDefault();
    clearPressTimer();
    state.suppressClick = true;
    openCellMenu(cell, event);
  });

  $("grid").addEventListener("pointerdown", (event) => {
    if (voiceMode || state.loopSelecting) return;
    const cymbalLabel = event.target.closest("[data-cymbal-menu]");
    if (cymbalLabel && event.pointerType !== "mouse") {
      state.suppressClick = false;
      eighthsHeld = false;
      clearPressTimer();
      startPressWatch(event);
      pressTimer = setTimeout(() => {
        if (pressMoved) return;
        state.suppressClick = true;
        eighthsHeld = true;
        openCymbalMenu(cymbalLabel, event);
      }, 500);
      return;
    }
    const cell = event.target.closest(".cell");
    if (!cell || event.pointerType === "mouse") {
      if (event.pointerType === "mouse") touchCellPress = false;
      return;
    }
    state.suppressClick = false;
    touchCellPress = true;
    clearPressTimer();
    startPressWatch(event);
    pressTimer = setTimeout(() => {
      if (pressMoved) return;
      state.suppressClick = true;
      openCellMenu(cell, { clientX: pressStartX, clientY: pressStartY });
    }, LONG_PRESS_MS);
  });
  $("grid").addEventListener("contextmenu", (event) => {
    if (event.target.closest(".cell") || event.target.closest("[data-cymbal-menu]")) {
      event.preventDefault();
    }
  });
  $("grid").addEventListener("selectstart", (event) => {
    if (event.target.closest(".cell")) event.preventDefault();
  });
  $("grid").addEventListener("pointerover", (event) => {
    if (voiceMode || state.loopSelecting) return;
    const cell = event.target.closest(".cell");
    if (!cell) return;
    if (event.altKey) setCell(cell.dataset.inst, Number(cell.dataset.i), "off");
    else if (event.ctrlKey || event.metaKey) setCell(cell.dataset.inst, Number(cell.dataset.i), "on");
  });

  const tapBtn = $("tapBtn");
  if (tapBtn) {
    tapBtn.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      tapTempo();
    });
    // 鍵盤（Enter）操作時 click 的 detail 是 0；滑鼠／觸控已由 pointerdown 處理。
    tapBtn.addEventListener("click", (event) => {
      if (event.detail === 0) tapTempo();
    });
  }
  $("tempo").addEventListener("input", () => {
    setTempo(Number($("tempo").value));
    $("tempoNum").value = state.groove.tempo;
  });
  // The BPM box used to change the tempo only on Enter or leaving the box, so
  // a number typed and then played with Space (or left in the box) never
  // reached the music. Now it applies shortly after typing stops, at once on
  // Enter / leaving the box, and right before play.
  $("tempoNum").addEventListener("input", () => {
    clearTimeout(tempoBoxTimer);
    tempoBoxTimer = setTimeout(() => applyTempoBox({ partial: true }), 350);
  });
  $("tempoNum").addEventListener("change", () => applyTempoBox());
  $("tempoNum").addEventListener("blur", () => applyTempoBox());
  $("tempoNum").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      applyTempoBox();
      $("tempoNum").blur();
    }
  });
  $("swing").addEventListener("input", () => {
    state.groove.swing = Number($("swing").value);
    state.abcDirty = false;
    paintChrome();
    writeUrl();
    retimeSoon();
  });
  for (const id of ["title", "author", "comments"]) {
    $(id).addEventListener("change", () => {
      const next = M.cloneGroove(state.groove);
      next[id] = $(id).value;
      // Only the sheet shows these. Redrawing the grid here replaced the box
      // you were tapping next (a lyric, a note), so that tap was lost.
      state.groove = next;
      state.abcDirty = false;
      scheduleNotation();
      writeUrl();
    });
  }

  const vocalSel = $("vocalSound");
  if (vocalSel) {
    vocalSel.value = vocalBeatSound();
    vocalSel.addEventListener("change", () => {
      setVocalBeatSound(vocalSel.value);
      previewVocalBeat(vocalSel.value);
      retimeSoon();
      toast(`Vocal 模式拍點音色：${VOCAL_SOUND_LABELS[vocalSel.value] || vocalSel.value}`, 2200);
    });
  }

  $("abc").addEventListener("input", () => {
    state.abcDirty = true;
  });

  window.addEventListener("keydown", (event) => {
    const typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (event.key === "Enter" && event.target.classList && event.target.classList.contains("lyric") && !event.isComposing) {
      event.preventDefault();
      const inputs = [...document.querySelectorAll(".lyric")];
      const next = inputs[inputs.indexOf(event.target) + 1];
      if (next) next.focus();
      else event.target.blur();
      return;
    }
    if (isSpace(event)) {
      // Handled in the capture listener below.
    } else if (!typing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (!typing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
      event.preventDefault();
      redo();
    } else if (!typing && gpEditActive() && event.key === "Enter") {
      if (state.gpSel) { event.preventDefault(); gpToggleCursorDrum(); }
    } else if (!typing && gpEditActive() && event.key === "ArrowUp") {
      event.preventDefault();
      gpMoveDrum(-1);
    } else if (!typing && gpEditActive() && event.key === "ArrowDown") {
      event.preventDefault();
      gpMoveDrum(1);
    } else if (!typing && gpEditActive() && (event.key === "Delete" || event.key === "Backspace")) {
      if (state.gpSel) { event.preventDefault(); gpDeleteSelected(); }
    } else if (!typing && voiceMode && !state.loopSelecting && (event.key === "Delete" || event.key === "Backspace")) {
      // 20261224a：Vocal 標記拍點模式，Delete／Backspace 取消最近點到的拍點（原地變休止，不移動）
      if (voiceLastIndex != null) { event.preventDefault(); voiceDeleteAtCursor(); }
    } else if (!typing && gpEditActive() && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "r") {
      if (state.gpSel) { event.preventDefault(); gpMakeRestSelected(); }
    } else if (!typing && gpEditActive() && !event.ctrlKey && !event.metaKey && (event.key === "+" || event.key === "=" || event.key === "]" || event.code === "NumpadAdd")) {
      // 20261224c：對齊 GP8，＋ 縮短時值（8分 → 16分），－ 延長時值（16分 → 8分）
      if (state.gpSel) { event.preventDefault(); gpAdjustDurSelected(-1); }
    } else if (!typing && gpEditActive() && !event.ctrlKey && !event.metaKey && (event.key === "-" || event.key === "_" || event.code === "NumpadSubtract")) {
      if (state.gpSel) { event.preventDefault(); gpAdjustDurSelected(1); }
    } else if (!typing && gpEditActive() && !event.ctrlKey && !event.metaKey && event.key === ".") {
      if (state.gpSel) { event.preventDefault(); gpToggleDotSelected(); }
    } else if (!typing && gpEditActive() && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") {
      if (state.gpSel) { event.preventDefault(); gpCopySelected(); }
    } else if (!typing && gpEditActive() && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v") {
      if (state.gpClip && state.gpClip.length) { event.preventDefault(); gpPasteAtCursor(); }
    } else if (!typing && event.key === "ArrowLeft") {
      if (gpEditActive()) { event.preventDefault(); gpMoveCursor(-1); return; }
      const next = M.cloneGroove(state.groove);
      next.tempo = Math.max(M.MIN_TEMPO, next.tempo - 1);
      state.speed.base = null;
      commit(next, { history: false });
      retimeSoon();
    } else if (!typing && event.key === "ArrowRight") {
      if (gpEditActive()) { event.preventDefault(); gpMoveCursor(1); return; }
      const next = M.cloneGroove(state.groove);
      next.tempo = Math.min(M.MAX_TEMPO, next.tempo + 1);
      state.speed.base = null;
      commit(next, { history: false });
      retimeSoon();
    } else if (event.key === "Escape") {
      if (sheetDrag && sheetDrag.active) cancelSheetDrag();
      else if (loopPending) cancelLoopPending();
      else if (state.gpSel) { state.gpSel = null; paintNoteLenBar(); }
      else if (state.loopSelecting) setLoopSelecting(false);
      closeFloaters();
      closeModal();
    }
  });

  // Space plays and stops from anywhere except a field you type words in.
  // Sliders, buttons, checkboxes, selects and the BPM box keep focus after a
  // click, which used to swallow Space until the page was clicked.
  window.addEventListener(
    "keydown",
    (event) => {
      if (!isSpace(event) || event.isComposing || spaceTypes(event.target)) return;
      event.preventDefault();
      if (!event.repeat) togglePlay();
    },
    true,
  );
  window.addEventListener(
    "keyup",
    (event) => {
      // Stop a focused button from also firing a click when Space comes up.
      if (isSpace(event) && !spaceTypes(event.target)) event.preventDefault();
    },
    true,
  );
  // Sliders and buttons let go of focus after a mouse or touch, so keys go
  // back to the page.
  document.addEventListener("pointerup", (event) => {
    const el = event.target && event.target.closest && event.target.closest('button, input[type="range"], input[type="checkbox"]');
    if (!el) return;
    setTimeout(() => {
      if (document.activeElement === el) el.blur();
    }, 0);
  });
  document.addEventListener("change", (event) => {
    const el = event.target;
    if (el && el.matches && el.matches('input[type="range"]') && document.activeElement === el) el.blur();
  });

  window.addEventListener("resize", scheduleNotation);
}

let tempoBoxTimer = null;
let retimeFrame = 0;

// Play the new tempo from the current spot instead of waiting for the loop to
// come round again (a long groove could take half a minute).
function retimeSoon() {
  if (!transport.playing || retimeFrame) return;
  retimeFrame = requestAnimationFrame(() => {
    retimeFrame = 0;
    transport.retime();
  });
}

// Tap 測速度：連點，用最近幾個間隔取中位數；超過 2 秒沒點就重來。
const TAP_RESET_MS = 2000;
const TAP_MAX_INTERVALS = 4;
let tapTimes = [];
function tapTempo(now = performance.now()) {
  if (tapTimes.length && now - tapTimes[tapTimes.length - 1] > TAP_RESET_MS) tapTimes = [];
  tapTimes.push(now);
  if (tapTimes.length > TAP_MAX_INTERVALS + 1) tapTimes.shift();
  if (tapTimes.length < 2) return null;
  const intervals = [];
  for (let i = 1; i < tapTimes.length; i++) intervals.push(tapTimes[i] - tapTimes[i - 1]);
  intervals.sort((a, b) => a - b);
  const mid = Math.floor(intervals.length / 2);
  const median = intervals.length % 2 ? intervals[mid] : (intervals[mid - 1] + intervals[mid]) / 2;
  const bpm = Math.round(Math.min(M.MAX_TEMPO, Math.max(M.MIN_TEMPO, 60000 / median)));
  setTempo(bpm);
  $("tempo").value = state.groove.tempo;
  $("tempoNum").value = state.groove.tempo;
  return bpm;
}

function syncMp3Rate() {
  const a = typeof mp3El === "function" ? mp3El() : null;
  if (!a || !a.src) return;
  let base = state.groove.tempo;
  try { base = mp3.markedTempo || base; } catch { /* mp3 尚未初始化 */ }
  a.playbackRate = state.groove.tempo / base;
  a.preservesPitch = true;
}
function setTempo(value) {
  const tempo = Math.round(Math.min(M.MAX_TEMPO, Math.max(M.MIN_TEMPO, value)));
  if (tempo === state.groove.tempo) return;
  state.groove.tempo = tempo;
  state.speed.base = null;
  state.abcDirty = false;
  paintChrome();
  scheduleNotation();
  writeUrl();
  retimeSoon();
  syncMp3Rate();
}

// Read the BPM box. While typing (partial) only a finished, in-range number is
// used, so "1" on the way to "120" is ignored; otherwise it is clamped.
function applyTempoBox({ partial = false } = {}) {
  clearTimeout(tempoBoxTimer);
  const box = $("tempoNum");
  if (!box) return;
  const raw = String(box.value).trim();
  const value = Number(raw);
  if (partial) {
    if (!raw || !Number.isFinite(value) || value < M.MIN_TEMPO || value > M.MAX_TEMPO) return;
    setTempo(value);
    $("tempo").value = state.groove.tempo;
    return;
  }
  setTempo(raw && Number.isFinite(value) ? value : state.groove.tempo);
  box.value = state.groove.tempo;
  $("tempo").value = state.groove.tempo;
}

function isSpace(event) {
  return event.code === "Space" || event.key === " ";
}

function spaceTypes(el) {
  if (!el || el === document.body || el === document.documentElement) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName !== "INPUT") return false;
  const type = (el.getAttribute("type") || "text").toLowerCase();
  return ["text", "search", "email", "url", "tel", "password"].includes(type);
}

boot();

// ---- MP3 同步（2026-12-12 新增）：整首拉入不用剪，老師只標第一小節第一拍 ----
const mp3 = { offset: 0, markedTempo: 0, lastSlot: -1, timer: null };
let mp3ForceSeek = false;
function mp3El() { return $("mp3Audio"); }
function mp3Ready() { const a = mp3El(); return a && a.src && $("mp3Sync") && $("mp3Sync").checked; }
function mp3Fmt(s) { const m = Math.floor(s / 60); const sec = (s % 60).toFixed(2).padStart(5, "0"); return `${m}:${sec}`; }
function paintMp3() {
  const a = mp3El(); if (!a) return;
  $("mp3OffsetOut").textContent = `${mp3.offset.toFixed(2)} 秒`;
  $("mp3TempoInfo").textContent = mp3.markedTempo ? `標記時速度 ${mp3.markedTempo} BPM，調速會同步變速` : "";
  if (a.duration) $("mp3Seek").value = String(Math.round((a.currentTime / a.duration) * 1000));
}
function stopMp3Sync() {
  const a = mp3El(); if (a) a.pause();
  if (mp3.timer) clearTimeout(mp3.timer); mp3.timer = null; mp3.lastSlot = -1;
  mp3ForceSeek = false;
}
// 譜中某個拍位在原曲裡的秒數：標記的第一拍＋依標記速度換算的偏移。
// 框選起點不在第一拍時，MP3 從這裡開始、循環也跳回這裡。
function mp3SecAtQuarters(q) {
  const base = mp3.markedTempo || state.groove.tempo;
  return mp3.offset + (q * 60) / base;
}
function mp3LoopStartSec() {
  return mp3SecAtQuarters(playFromPending && playFromQ > 0 && !(state.perm.kind === "none" && normalizedLoopSel()) ? playFromQ : playbackStartQ());
}
function startMp3Sync() {
  if (!mp3Ready()) return;
  const a = mp3El();
  const base = mp3.markedTempo || state.groove.tempo;
  a.playbackRate = state.groove.tempo / base;
  a.preservesPitch = true;
  const countInSec = state.groove.countIn ? state.groove.top * (4 / state.groove.bottom) * 60 / state.groove.tempo : 0;
  const begin = () => { a.currentTime = mp3LoopStartSec(); a.play().catch(() => {}); };
  if (countInSec > 0) mp3.timer = setTimeout(begin, countInSec * 1000); else begin();
  mp3.lastSlot = -1;
}
(function initMp3() {
  const file = $("mp3File"), a = mp3El();
  if (!file || !a) return;
  file.addEventListener("change", () => {
    const f = file.files && file.files[0]; if (!f) return;
    a.src = URL.createObjectURL(f);
    a.addEventListener("loadedmetadata", () => {
      $("mp3Info").textContent = `${f.name}（${mp3Fmt(a.duration)}）試聽找到第一小節第一拍，按標記`;
      paintMp3();
    }, { once: true });
  });
  a.addEventListener("timeupdate", paintMp3);
  $("mp3Preview").addEventListener("click", () => { if (a.paused) a.play().catch(() => {}); else a.pause(); });
  $("mp3Seek").addEventListener("input", (e) => { if (a.duration) a.currentTime = (Number(e.target.value) / 1000) * a.duration; });
  $("mp3Mark").addEventListener("click", () => {
    mp3.offset = a.currentTime || 0;
    mp3.markedTempo = state.groove.tempo;
    $("mp3Info").textContent = `第一拍已標記在 ${mp3Fmt(mp3.offset)}，按播放會從這裡同步`;
    paintMp3();
  });
  $("mp3Minus").addEventListener("click", () => { mp3.offset = Math.max(0, mp3.offset - 0.05); paintMp3(); });
  $("mp3Plus").addEventListener("click", () => { mp3.offset += 0.05; paintMp3(); });
  // MP3 對拍校正：用播放位置推算原曲應該在第幾秒，差太多就跳過去。
  // 循環回到框選起點（或整段開頭）時推算位置跳回標記第一拍＋框選起點偏移，MP3 跟著跳；
  // 播放中改框選也會強制跳一次。
  setInterval(() => {
    if (!transport.playing || !mp3Ready() || !lastFrame || !kit.context) return;
    const a2 = mp3El();
    let pos = lastFrame.local + (kit.context.currentTime - lastFrame.at);
    if (lastFrame.loopDur > 0 && pos >= lastFrame.loopDur) pos %= lastFrame.loopDur;
    if (pos < lastFrame.countIn) return;
    const startQ = playbackStartQ();
    const heardQ = startQ + (pos - lastFrame.countIn) / (60 / state.groove.tempo);
    const expected = mp3SecAtQuarters(heardQ);
    if (a2.duration && expected > a2.duration) return;
    if (mp3ForceSeek || Math.abs((a2.currentTime || 0) - expected) > 0.3) {
      mp3ForceSeek = false;
      a2.currentTime = Math.max(0, expected);
      if (a2.paused) a2.play().catch(() => {});
    }
  }, 60);
  paintMp3();
})();

// ---- MP3 對拍加強（2026-12-13）：第一拍可能在 1 分鐘甚至 4 分多之後 ----
// 顯示目前秒數、可輸入 m:ss 直接跳轉、前後 10 秒；標記維持原本的 mp3.offset（絕對秒數）。
(function initMp3Extra() {
  const a = mp3El();
  if (!a) return;
  const now = $("mp3Now"), clock = $("mp3OffsetClock");
  const paintClock = () => {
    if (now) now.textContent = `${mp3Fmt(a.currentTime || 0)} / ${a.duration ? mp3Fmt(a.duration) : "0:00"}`;
    if (clock) clock.textContent = mp3.offset > 0 ? `（${mp3Fmt(mp3.offset)}）` : "";
  };
  a.addEventListener("timeupdate", paintClock);
  a.addEventListener("loadedmetadata", paintClock);
  setInterval(paintClock, 500);
  const seekBy = (delta) => { if (a.duration) a.currentTime = Math.max(0, Math.min(a.duration, (a.currentTime || 0) + delta)); };
  const back = $("mp3Back10"), fwd = $("mp3Fwd10");
  if (back) back.addEventListener("click", () => seekBy(-10));
  if (fwd) fwd.addEventListener("click", () => seekBy(10));
  const jumpTo = () => {
    const raw = ($("mp3Jump").value || "").trim();
    if (!raw) return;
    let sec = NaN;
    if (/^\d+(?:\.\d+)?$/.test(raw)) sec = Number(raw);
    else {
      const m = /^(\d+):([0-5]?\d(?:\.\d+)?)$/.exec(raw);
      if (m) sec = Number(m[1]) * 60 + Number(m[2]);
    }
    if (!Number.isFinite(sec)) { toast("時間格式看不懂，請輸入像 4:32 或 272 這樣的秒數"); return; }
    if (!a.duration) { toast("先拉入 MP3 才能跳轉"); return; }
    a.currentTime = Math.max(0, Math.min(a.duration, sec));
    paintClock();
  };
  const go = $("mp3Go");
  if (go) go.addEventListener("click", jumpTo);
  const jump = $("mp3Jump");
  if (jump) jump.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); jumpTo(); } });
  paintClock();
})();

// ---- 匯入譜面（2026-12-13 新增）：GP 匯出 MusicXML／MXL／MIDI → 選小節 → 套用 ----
const imp = { song: null, name: "" };
function impShowWarnings(warnings) {
  const box = $("impWarn");
  if (!box) return;
  if (warnings && warnings.length) {
    box.hidden = false;
    box.textContent = "提醒：" + warnings.join("；");
  } else box.hidden = true;
}
function impApplyRange() {
  if (!imp.song || !window.DrumImport) return;
  const fromEl = $("impFrom"), toEl = $("impTo");
  let from = Math.round(Number(fromEl.value) || 1);
  let to = Math.round(Number(toEl.value) || from);
  const total = imp.song.measures.length;
  from = Math.max(1, Math.min(total, from));
  to = Math.max(from, Math.min(total, from + M.MAX_MEASURES - 1, to));
  fromEl.value = from; toEl.value = to;
  const result = window.DrumImport.buildGroove(M, imp.song, from, to);
  state.perm.kind = "none";
  commit(result.groove);
  impShowWarnings(result.warnings);
  const rangeText = result.from === result.to ? `第 ${result.from} 小節` : `第 ${result.from}–${result.to} 小節`;
  $("impInfo").textContent = `${imp.name}：已套用${rangeText}（共 ${result.total} 小節，${result.noteCount} 個鼓點）。接著到 MP3 面板把原曲跳到這段的第一拍按標記，播放和循環就會直接從那個秒數開始。`;
  toast(`已匯入${rangeText}，共 ${result.noteCount} 個鼓點`);
}
function impLoaded(song, name) {
  imp.song = song;
  imp.name = name;
  const total = song.measures.length;
  const row = $("impRangeRow");
  if (row) row.hidden = false;
  $("impFrom").value = 1;
  $("impTo").value = Math.min(total, M.MAX_MEASURES);
  $("impFrom").max = total;
  $("impTo").max = total;
  const noteTotal = song.measures.reduce((s, ms) => s + ms.length, 0);
  $("impRangeInfo").textContent = `整首共 ${total} 小節、${noteTotal} 個鼓點，${song.top}/${song.bottom}${song.tempo ? `，${song.tempo} BPM` : ""}（一次最多套用 ${M.MAX_MEASURES} 小節）`;
  $("impInfo").textContent = `${name}（${song.format}）已讀入。${total > M.MAX_MEASURES ? "整首超過工具上限，請先選要練的小節再套用。" : ""}`;
  impShowWarnings(song.warnings);
  if (total <= M.MAX_MEASURES) impApplyRange();
}
(function initImport() {
  const file = $("impFile");
  if (!file || !window.DrumImport) return;
  file.addEventListener("change", async () => {
    const f = file.files && file.files[0];
    if (!f) return;
    try {
      const lower = f.name.toLowerCase();
      let song;
      if (lower.endsWith(".mxl")) song = await window.DrumImport.parseMXL(await f.arrayBuffer());
      else if (lower.endsWith(".mid") || lower.endsWith(".midi")) song = window.DrumImport.parseMIDI(await f.arrayBuffer());
      else song = window.DrumImport.parseMusicXMLText(await f.text());
      impLoaded(song, f.name);
    } catch (err) {
      $("impInfo").textContent = `讀不到這個檔案：${err && err.message ? err.message : err}`;
      impShowWarnings([]);
      toast("匯入失敗，請確認是 GP 匯出的 MusicXML／MXL／MIDI");
    } finally {
      file.value = "";
    }
  });
  const apply = $("impApply");
  if (apply) apply.addEventListener("click", impApplyRange);
  const sample = $("impSample");
  if (sample) sample.addEventListener("click", () => {
    try {
      impLoaded(window.DrumImport.parseMusicXMLText(window.DrumImport.SAMPLE_MUSICXML), "內建範例（4 小節）");
    } catch (err) {
      toast(`範例載入失敗：${err && err.message ? err.message : err}`);
    }
  });
})();


// ---- 2026-12-15 五項修正＋鼓聲測試：MP3 速度快捷、雙音量、空間感/真人化 A/B ----
(function initSoundAndMp3Extras() {
  const a = mp3El();
  document.querySelectorAll("[data-mp3-rate]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pct = Number(btn.dataset.mp3Rate) / 100;
      const base = mp3.markedTempo || state.groove.tempo;
      if (!mp3.markedTempo) mp3.markedTempo = state.groove.tempo;
      setTempo(Math.round(base * pct));
      $("tempo").value = state.groove.tempo;
      $("tempoNum").value = state.groove.tempo;
      syncMp3Rate();
      paintMp3();
    });
  });
  const musicVol = $("musicVolume");
  if (musicVol && a) musicVol.addEventListener("input", () => { a.volume = Number(musicVol.value) / 100; });
  const drumVol = $("drumVolume");
  if (drumVol) drumVol.addEventListener("input", () => kit.setSound({ drumVolume: Number(drumVol.value) / 100 }));
  const applySound = () => {
    const on = $("soundAB") && $("soundAB").dataset.on === "1";
    kit.ensure();
    kit.setSound({
      enabled: on,
      reverb: Number(($("reverbAmt") || {}).value || 35) / 100,
      humanize: Number(($("humanizeAmt") || {}).value || 50) / 100,
    });
    const btn = $("soundAB");
    if (btn) btn.textContent = on ? "鼓聲：B（空間感＋真人化）" : "鼓聲：A（原本）";
  };
  const ab = $("soundAB");
  if (ab) ab.addEventListener("click", () => { ab.dataset.on = ab.dataset.on === "1" ? "0" : "1"; applySound(); });
  for (const id of ["reverbAmt", "humanizeAmt"]) {
    const el = $(id);
    if (el) el.addEventListener("input", applySound);
  }
})();


// ---- 20261223g：Vocal 簡譜旋律 ----
var pitchPopIndex = null;
var pitchPopAcc = "";
function vocalPitchAt(i) {
  const g = state.groove;
  return M.normalizePitch(g.pitches && g.pitches[i]);
}
function paintVocalMelody() {
  const wrap = $("vocalMelodyWrap");
  if (wrap) wrap.hidden = !voiceMode;
  const drumsBtn = $("vocalDrumsBtn");
  if (drumsBtn) {
    drumsBtn.hidden = !voiceMode;
    drumsBtn.textContent = vocalDrums ? "鼓聲：開" : "鼓聲：關";
  }
  const melodyBtn = $("melodyStaffBtn");
  if (melodyBtn) {
    melodyBtn.hidden = !voiceMode;
    melodyBtn.textContent = melodyStaffOn ? "顯示旋律譜：開" : "顯示旋律譜：關";
    melodyBtn.setAttribute("aria-pressed", melodyStaffOn ? "true" : "false");
  }
  if (drumsBtn) {
    drumsBtn.setAttribute("aria-pressed", vocalDrums ? "true" : "false");
  }
  const sel = $("vocalKeySel");
  const key = state.groove.vocalKey || "C";
  if (sel && sel.value !== key) sel.value = key;
  const panel = $("vocalPitchPaste");
  if (panel && !voiceMode) panel.hidden = true;
  if (!voiceMode) closePitchPop();
}
function setVocalKey(key) {
  if (!M.VOCAL_KEYS.includes(key)) return;
  if ((state.groove.vocalKey || "C") === key) return;
  const next = M.cloneGroove(state.groove);
  next.vocalKey = key;
  commit(next);
  retimeSoon();
  const f = M.pitchToFreq(key, "1");
  previewPitchFreq(f);
  toast("簡譜調性：" + (M.VOCAL_KEY_LABELS[key] || key), 2000);
}
function previewPitchFreq(freq) {
  const sound = vocalBeatSound();
  if (transport.playing || sound === "mute" || sound === "clap") return;
  try {
    const ctx = kit.ensure();
    kit.playVocalBeat(sound, ctx.currentTime + 0.01, freq || 0, 0);
  } catch { /* ignore */ }
}
function togglePitchPaste(force) {
  const panel = $("vocalPitchPaste");
  if (!panel) return;
  const open = force != null ? force : panel.hidden;
  panel.hidden = !open;
  const btn = $("vocalPastePitchBtn");
  if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) { const inp = $("vocalPitchInput"); if (inp) inp.focus(); }
}
function applyPitchPaste() {
  const inp = $("vocalPitchInput");
  const tokens = M.tokenizePitches(inp ? inp.value : "");
  if (!tokens.length) { toast("請先貼上一串簡譜，例如 1 2 3 5 6 5", 2400); return; }
  const res = M.applyPitchesToVoiceMarks(state.groove, tokens);
  if (!res.slots.length) { toast("還沒有標記的拍點：請先點圓圈標記要唱的拍點", 3000); return; }
  commit(res.groove);
  retimeSoon();
  toast("已把 " + res.applied + " 個簡譜音對到拍點" + (res.extra ? "（多出 " + res.extra + " 個沒有拍點可放）" : res.applied < res.slots.length ? "（後面 " + (res.slots.length - res.applied) + " 個拍點沒有填）" : ""), 2600);
}
function clearPitchAll() {
  if (!(state.groove.pitches || []).some((p) => M.normalizePitch(p))) { toast("目前沒有簡譜旋律", 1800); return; }
  commit(M.clearPitches(state.groove));
  retimeSoon();
  toast("已清除簡譜旋律（可按上方「↩ 復原」救回）", 2400);
}
function closePitchPop() {
  const pop = $("vocalPitchPop");
  if (pop) pop.hidden = true;
  pitchPopIndex = null;
}
function openPitchPop(index, anchor) {
  const pop = $("vocalPitchPop");
  if (!pop) return;
  pitchPopIndex = index;
  const cur = vocalPitchAt(index);
  pitchPopAcc = cur.startsWith("#") ? "#" : cur.startsWith("b") ? "b" : "";
  renderPitchPop();
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let left = r.left + r.width / 2 - pw / 2;
  left = Math.max(6, Math.min(window.innerWidth - pw - 6, left));
  let top = r.bottom + 6;
  if (top + ph > window.innerHeight - 6) top = Math.max(6, r.top - ph - 6);
  // 20261229R25：選音視窗避開拍點列，開著時也能直接點下一拍。
  const dots = Array.from(document.querySelectorAll("#grid .voice-dot")).map((d) => ({
    rect: d.getBoundingClientRect(), marked: d.classList.contains("on")
  })).filter(({ rect }) => rect.width > 0 && rect.height > 0 &&
    rect.bottom > 0 && rect.top < window.innerHeight &&
    rect.right > 0 && rect.left < window.innerWidth);
  if (dots.length) {
    const rows = [];
    dots.forEach(({ rect }) => {
      const row = rows.find((q) => Math.abs(q.top - rect.top) < 8);
      if (row) row.bottom = Math.max(row.bottom, rect.bottom);
      else rows.push({ top: rect.top, bottom: rect.bottom });
    });
    const maxTop = Math.max(6, window.innerHeight - ph - 6);
    const maxLeft = Math.max(6, window.innerWidth - pw - 6);
    const tops = [top, 6, maxTop];
    rows.forEach((q) => tops.push(q.bottom + 6, q.top - ph - 6));
    let safeTop = 6;
    ["brandbar", "top", "player", "loopSelBar"].forEach((id) => {
      const el = $(id);
      if (!el || el.hidden) return;
      const q = el.getBoundingClientRect();
      if (q.height > 0 && q.bottom > 0 && q.top < r.top) safeTop = Math.max(safeTop, q.bottom + 6);
    });
    tops.push(safeTop);
    const lefts = [left, 6, maxLeft];
    let best = null;
    tops.forEach((t) => {
      if (t < 6 || t > maxTop) return;
      lefts.forEach((l) => {
        let score = Math.abs(t - top) + Math.abs(l - left) * 0.5;
        if (t < safeTop) score += 2000 + (safeTop - t);
        dots.forEach(({ rect, marked }) => {
          if (l < rect.right && l + pw > rect.left && t < rect.bottom && t + ph > rect.top) {
            score += marked ? 10000 : 100;
          }
        });
        if (!best || score < best.score) best = { top: t, left: l, score };
      });
    });
    if (best) { top = best.top; left = best.left; }
  }
  pop.style.left = left + "px";
  pop.style.top = top + "px";
}
function renderPitchPop() {
  const pop = $("vocalPitchPop");
  const cur = pitchPopIndex == null ? "" : vocalPitchAt(pitchPopIndex);
  const curAcc = cur.startsWith("#") ? "#" : cur.startsWith("b") ? "b" : "";
  const curBase = cur.replace(/^[#b]/, "");
  const btn = (p, cls = "") => '<button type="button" class="' + cls + (curBase === p && curAcc === pitchPopAcc ? " on" : "") + '" data-pitch="' + pitchPopAcc + p + '">' + pitchPopAcc + p + "</button>";
  pop.innerHTML = '<div class="vp-title">簡譜音高（' + (M.VOCAL_KEY_LABELS[state.groove.vocalKey || "C"] || "") + "）</div>"
    + '<div class="vp-row vp-low">' + ["5,", "6,", "7,"].map((p) => btn(p)).join("") + "</div>"
    + '<div class="vp-row">' + ["1", "2", "3", "4", "5", "6", "7"].map((p) => btn(p)).join("") + "</div>"
    + '<div class="vp-row vp-high">' + ["1'", "2'", "3'", "4'", "5'"].map((p) => btn(p)).join("") + "</div>"
    + '<div class="vp-row"><button type="button" class="vp-acc' + (pitchPopAcc === "#" ? " on" : "") + '" data-acc="#">♯ 升</button>'
    + '<button type="button" class="vp-acc' + (pitchPopAcc === "b" ? " on" : "") + '" data-acc="b">♭ 降</button>'
    + '<button type="button" data-pitch="">清除</button></div>';
}
function choosePitch(pitch) {
  if (pitchPopIndex == null) return;
  const i = pitchPopIndex;
  const clean = M.normalizePitch(pitch);
  if (vocalPitchAt(i) !== clean) {
    commit(M.setPitchAt(state.groove, i, clean));
    retimeSoon();
  }
  if (clean) previewPitchFreq(M.pitchToFreq(state.groove.vocalKey || "C", clean));
  renderPitchPop();
}
function bindVocalMelody() {
  const sel = $("vocalKeySel");
  if (sel) sel.addEventListener("change", () => setVocalKey(sel.value));
  // 20261223g 修正：#vocalPitchPop 在 index.html 裡放在 app.js 之後，boot 當下還不存在，
  // 直接綁在它身上的 click 從未生效（選盤任何音高都點不動）。改用 document 事件委派。
  document.addEventListener("click", (event) => {
    if (!(event.target.closest && event.target.closest("#vocalPitchPop"))) return;
    const b = event.target.closest("button");
    if (!b) return;
    event.stopPropagation();
    if (b.dataset.acc != null) {
      pitchPopAcc = pitchPopAcc === b.dataset.acc ? "" : b.dataset.acc;
      renderPitchPop();
      return;
    }
    if (b.dataset.pitch != null) choosePitch(b.dataset.pitch);
  });
  // 音高標籤：搶在框選拖曳與圓圈切換之前處理
  // 20261229R25：選音視窗開著時，點其他已標記圓圈直接換拍，不改動標記。
  let dotPress = null;
  document.addEventListener("pointerdown", (event) => {
    if (event.isPrimary === false) return;
    dotPress = null;
    const target = event.target;
    const current = $("vocalPitchPop"); // popup 在 app.js 之後，綁定時還不存在
    const tag = target.closest && target.closest(".voice-pitch, #sheet .vp-staff");
    if (tag) { event.stopPropagation(); return; }
    if (!current || current.hidden) return;
    const dot = voiceMode && target.closest && target.closest(".voice-dot");
    if (dot && event.button === 0) {
      dotPress = { index: Number(dot.dataset.i), marked: dot.classList.contains("on") };
      event.stopPropagation();
      // 未標記的圓圈只收起視窗，不順手新增標記。
      if (!dotPress.marked) closePitchPop();
      return;
    }
    if (!(target.closest && target.closest("#vocalPitchPop"))) closePitchPop();
  }, true);
  document.addEventListener("touchstart", (event) => {
    if (!voiceMode || !dotPress) return;
    const dot = event.target.closest && event.target.closest(".voice-dot");
    if (dot && Number(dot.dataset.i) === dotPress.index) event.stopPropagation();
  }, true);
  document.addEventListener("click", (event) => {
    if (!voiceMode || !event.target.closest) return;
    const current = $("vocalPitchPop");
    const tag = event.target.closest(".voice-pitch");
    const press = event.detail === 0 ? null : dotPress;
    dotPress = null;
    const staffPitch = event.target.closest("#sheet .vp-staff");
    if (staffPitch) {
      event.preventDefault();
      event.stopPropagation();
      const i = Number(staffPitch.getAttribute("data-i"));
      if (!state.groove.voiceMarks || !state.groove.voiceMarks[i]) return;
      if (pitchPopIndex === i && current && !current.hidden) { closePitchPop(); return; }
      openPitchPop(i, staffPitch);
      return;
    }
    if (!tag) {
      const dot = event.target.closest(".voice-dot");
      const open = current && !current.hidden;
      if (!press && !(open && dot && event.detail === 0)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!dot || !dot.classList.contains("on")) {
        closePitchPop();
        return;
      }
      const i = Number(dot.dataset.i);
      if (press && (press.index !== i || !press.marked)) {
        closePitchPop();
        return;
      }
      openPitchPop(i, dot.querySelector(".voice-pitch") || dot);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const dot = tag.closest(".voice-dot");
    if (!dot || !dot.classList.contains("on")) return;
    const i = Number(dot.dataset.i);
    if (pitchPopIndex === i && current && !current.hidden) { closePitchPop(); return; }
    openPitchPop(i, tag);
  }, true);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closePitchPop(); });
  window.addEventListener("resize", closePitchPop);
  const inp = $("vocalPitchInput");
  if (inp) inp.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); applyPitchPaste(); } });
}

// 五線譜上同步標簡譜：在每個有音高的 Vocal 拍點音符正上方畫簡譜數字（避開歌詞與小節標籤由 layoutStaffText 統一排）。
function paintStaffPitches() {
  const svgs = [...document.querySelectorAll("#sheet svg")];
  svgs.forEach((svg) => svg.querySelectorAll(".vp-staff").forEach((el) => el.remove()));
  if (!voiceMode || state.perm.kind !== "none") return;
  const g = state.groove;
  if (!g.pitches || !g.pitches.some((p) => M.normalizePitch(p))) return;
  let anchors = null;
  try { anchors = buildSheetAnchors(); } catch { anchors = null; }
  if (!anchors || !anchors.systems) return;
  const narrow = window.innerWidth <= 520;
  const size = narrow ? 11 : 15;
  for (let i = 0; i < g.hh.length; i++) {
    if (!g.voiceMarks || !g.voiceMarks[i]) continue;
    const pitch = vocalPitchAt(i);
    if (!pitch) continue;
    const q = M.slotTimeQuarters(g, i);
    let best = null;
    for (const sys of anchors.systems) {
      for (const a of sys.anchors) {
        const d = Math.abs(a.q - q);
        if (d < 1e-4 && (!best || d < best.d)) best = { d, a, sys };
      }
    }
    if (!best) continue;
    const svg = anchors.svg || svgs[0];
    // 手機一行只有一小節，各行左右範圍相同，不能用 x 找行；改用錨點所屬的行。
    const sysWrap = svg.querySelectorAll(":scope > g.abcjs-staff-wrapper")[best.sys.index];
    const staffEl = (sysWrap && sysWrap.querySelector(".abcjs-staff")) || [...svg.querySelectorAll(".abcjs-staff")].find((st) => {
      const rr = st.getBoundingClientRect();
      const mid = (rr.top + rr.bottom) / 2;
      return best.a.x >= rr.left - 2 && best.a.x <= rr.right + 2 && mid >= best.sys.top - 2 && mid <= best.sys.bottom + 2;
    }) || svg.querySelector(".abcjs-staff");
    if (!staffEl) continue;
    const sr = staffEl.getBoundingClientRect();
    const box = svg.getBoundingClientRect();
    const vb = svg.viewBox.baseVal;
    const kx = vb.width / box.width, ky = vb.height / box.height;
    const x = vb.x + (best.a.x - box.left) * kx;
    const staffTop = vb.y + (sr.top - box.top) * ky;
    const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
    t.setAttribute("class", "vp-staff");
    t.setAttribute("data-i", String(i));
    t.setAttribute("x", String(x));
    t.setAttribute("y", String(staffTop - 4));
    t.setAttribute("text-anchor", "middle");
    t.setAttribute("font-size", String(size));
    t.setAttribute("font-weight", "800");
    t.setAttribute("font-family", "'Noto Sans TC','PingFang TC',Arial,sans-serif");
    t.setAttribute("fill", "#b3470f");
    t.textContent = pitch;
    (staffEl.closest(".abcjs-staff-wrapper") || svg).appendChild(t);
  }
}

// 20261229R25：鼓譜手法列選了 Counts 時，Vocal 模式也在五線譜下方顯示既有的拍子唸法。
function paintStaffCounts() {
  const svgs = [...document.querySelectorAll("#sheet svg")];
  svgs.forEach((svg) => svg.querySelectorAll(".voice-staff-count").forEach((el) => el.remove()));
  if (!voiceMode || state.perm.kind !== "none") return;
  const g = state.groove;
  if (!g.showStickings || !Array.isArray(g.sticking) || !g.sticking.includes("C")) return;
  const anchors = buildSheetAnchors();
  if (!anchors || !anchors.systems) return;
  const size = 12;
  for (let m = 0; m < g.measures; m++) {
    for (let b = 0; b < g.top; b++) {
      const cells = M.cellsPerBeat(g, m, b);
      for (let c = 0; c < cells; c++) {
        const i = M.tickIndex(g, m, b, c);
        if (g.sticking[i] !== "C") continue;
        const q = M.slotTimeQuarters(g, i);
        const si = anchors.systems.findIndex((sys) => q >= sys.startQ - 1e-6 && q < sys.endQ - 1e-6);
        if (si < 0) continue;
        const sys = anchors.systems[si];
        let sx = null;
        const exact = sys.anchors.find((a) => Math.abs(a.q - q) < 1e-4);
        if (exact) sx = exact.x;
        else {
          const pts = sys.points;
          for (let k = 0; k < pts.length - 1; k++) {
            const a = pts[k], z = pts[k + 1];
            if (q >= a.q && q <= z.q && z.q > a.q) {
              sx = a.x + (z.x - a.x) * (q - a.q) / (z.q - a.q);
              break;
            }
          }
          if (sx == null && pts.length) {
            if (q < pts[0].q) sx = Math.max(sys.left, pts[0].x - (pts[0].q - q) * 12);
            else sx = pts[pts.length - 1].x;
          }
        }
        if (sx == null) continue;
        const svg = anchors.svg || svgs[0];
        const wrap = svg.querySelectorAll(":scope > g.abcjs-staff-wrapper")[sys.index];
        const staff = wrap && wrap.querySelector(".abcjs-staff");
        if (!staff) continue;
        const box = svg.getBoundingClientRect(), sr = staff.getBoundingClientRect(), vb = svg.viewBox.baseVal;
        if (!box.width || !box.height) continue;
        const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
        t.setAttribute("class", "voice-staff-count");
        t.setAttribute("data-i", String(i));
        t.setAttribute("x", String(vb.x + (sx - box.left) * vb.width / box.width));
        t.setAttribute("y", String(vb.y + (sr.bottom - box.top) * vb.height / box.height + size + 4));
        t.setAttribute("text-anchor", "middle");
        t.setAttribute("font-size", String(size));
        t.setAttribute("font-weight", c === 0 ? "800" : "600");
        t.setAttribute("font-family", "'Noto Sans TC','PingFang TC',Arial,sans-serif");
        t.setAttribute("fill", "#333333");
        t.style.pointerEvents = "none";
        t.textContent = M.countSyllable(g, i);
        wrap.appendChild(t);
      }
    }
  }
  // 手機窄譜上的密集唸法分成上下兩行，保留原本字級。
  document.querySelectorAll("#sheet .abcjs-staff-wrapper").forEach((wrap) => {
    const counts = [...wrap.querySelectorAll(".voice-staff-count")];
    let crowded = false;
    if (window.innerWidth <= 600 && counts.length) {
      for (let k = 0; k < g.top * g.measures; k++) {
        if (M.cellsPerBeat(g, Math.floor(k / g.top), k % g.top) >= 6) crowded = true;
      }
    }
    for (let k = 1; k < counts.length; k++) {
      const a = counts[k - 1].getBoundingClientRect(), b = counts[k].getBoundingClientRect();
      if (a.right > b.left - 2) { crowded = true; break; }
    }
    if (crowded) counts.forEach((el, k) => {
      if (k % 2) el.setAttribute("y", String(parseFloat(el.getAttribute("y")) + size + 2));
    });
  });
}

// ---- 20261223g：五線譜文字分層防重疊 ----
// 每一行由上到下固定分成：速度記號（♩ = 80）→ 黃色「第N小節」標籤 → 譜上方歌詞（鼓譜）／Vocal 簡譜
// → 五線譜本體（含符桿、符尾、鼓記號）→ 譜下方歌詞（Vocal）與棒法。各層垂直高度帶互不交集，
// 行與行之間依上一行下緣與下一行最上層動態拉開，整行用 translate(0, dy) 位移，並同步加高 viewBox。
function layoutShiftY(el, dy) {
  if (!el || Math.abs(dy) < 0.01) return;
  const prev = parseFloat(el.dataset.layDy || "0") || 0;
  const next = prev + dy;
  el.dataset.layDy = String(next);
  const base = el.dataset.layBase != null ? el.dataset.layBase : (el.getAttribute("transform") || "");
  if (el.dataset.layBase == null) el.dataset.layBase = base;
  el.setAttribute("transform", (`translate(0 ${Math.round(next * 100) / 100}) ` + base).trim());
  // 20261229R25：速度記號的符頭以內嵌 CSS 縮放，CSS 會蓋過 SVG 的 transform 屬性。
  // 把同樣的位移加進 CSS，讓符頭跟符桿一起移動。
  if (el.style && el.style.transform && el.closest && el.closest(".abcjs-tempo")) {
    if (el.dataset.layCssBase == null) el.dataset.layCssBase = el.style.transform;
    el.style.transform = "translateY(" + (Math.round(next * 100) / 100) + "px) " + el.dataset.layCssBase;
  }
}
function layoutBoxOf(els) {
  let box = null;
  for (const el of els) {
    if (el.closest && el.closest("defs, clipPath, mask")) continue;
    let b;
    try { b = el.getBBox(); } catch { continue; }
    if (!b || (!b.width && !b.height)) continue;
    const dy = parseFloat(el.dataset.layDy || "0") || 0;
    const top = b.y + dy, bottom = b.y + b.height + dy;
    if (!box) box = { top, bottom, left: b.x, right: b.x + b.width };
    else { box.top = Math.min(box.top, top); box.bottom = Math.max(box.bottom, bottom); box.left = Math.min(box.left, b.x); box.right = Math.max(box.right, b.x + b.width); }
  }
  return box;
}
function layoutStaffText(svg) {
  if (!svg) return;
  const wrappers = [...svg.querySelectorAll(":scope > g.abcjs-staff-wrapper")];
  if (!wrappers.length) return;
  // 20261223i：同一個 system（abcjs-lN）若拆成多個 staff-wrapper（例如上下分行的手、腳譜表），
  // 視為同一組一起計算、一起位移，不把手部與腳部譜表拆散。
  const groups = [];
  for (const w of wrappers) {
    const lm = /(?:^|\s)abcjs-l(\d+)(?:\s|$)/.exec(w.getAttribute("class") || "");
    const key = lm ? lm[1] : null;
    const last = groups[groups.length - 1];
    if (last && key != null && last.key === key) last.list.push(w);
    else groups.push({ key, list: [w] });
  }
  const gap = 4;
  let prevBottom = null;
  for (const grpItem of groups) {
    const grp = grpItem.list;
    const w = grp[0];
    const staff = grp.map((x) => x.querySelector(".abcjs-staff")).find(Boolean);
    if (!staff) continue;
    let sb;
    try { sb = staff.getBBox(); } catch { continue; }
    const staffMid = sb.y + sb.height / 2;
    const tempo = grp.flatMap((x) => [...x.querySelectorAll(".abcjs-tempo"), ...x.querySelectorAll(".abcjs-tempo *")]);
    const labels = grp.flatMap((x) => [...x.querySelectorAll("text.abcjs-bar-number, .bar-label-bg")]);
    const pitches = grp.flatMap((x) => [...x.querySelectorAll(".vp-staff")]);
    const annos = grp.flatMap((x) => [...x.querySelectorAll("text.abcjs-annotation")]);
    const counts = grp.flatMap((x) => [...x.querySelectorAll(".voice-staff-count")]);
    const lyricAbove = [], lyricBelow = [];
    for (const a of annos) {
      let b; try { b = a.getBBox(); } catch { continue; }
      (b.y + b.height / 2 < staffMid ? lyricAbove : lyricBelow).push(a);
    }
    const special = new Set([...tempo, ...labels, ...pitches, ...annos, ...counts]);
    const body = grp.flatMap((x) => [...x.querySelectorAll("path, line, rect, text, ellipse, polygon, polyline, circle")]).filter((el) => {
      if (special.has(el)) return false;
      if (el.closest(".abcjs-tempo") || el.closest("text.abcjs-annotation")) return false;
      return true;
    });
    layoutSeparateRows(svg, pitches, -1);
    layoutSeparateRows(svg, lyricAbove, -1);
    // 20261225R19：鼓譜譜下方的手法（R／L 等）不再上下交錯分行，一律同一條水平線，太密時只縮小字。
    // Vocal 模式譜下方是歌詞，維持原本排法。
    const stickBelow = lyricBelow.length > 0 && !(voiceMode && state.perm.kind === "none");
    layoutSeparateRows(svg, lyricBelow, 1, stickBelow);
    const bodyBox = layoutBoxOf(body) || { top: sb.y, bottom: sb.y + sb.height };
    // 由下而上排譜上方各層
    let cursor = bodyBox.top - gap;
    const placeAbove = (els) => {
      const box = layoutBoxOf(els);
      if (!box) return;
      const dy = cursor - box.bottom;
      els.forEach((el) => layoutShiftY(el, dy));
      cursor = box.top + dy - gap;
    };
    placeAbove(pitches);
    placeAbove(lyricAbove);
    placeAbove(labels);
    placeAbove(tempo);
    const topLocal = cursor + gap;
    // 譜下方
    let bottomLocal = bodyBox.bottom;
    const countBox = layoutBoxOf(counts);
    if (countBox) {
      const dy = bodyBox.bottom + gap + 1 - countBox.top;
      counts.forEach((el) => layoutShiftY(el, dy));
      bottomLocal = countBox.bottom + dy;
    }
    const belowBox = layoutBoxOf(lyricBelow);
    if (belowBox) {
      const dy = bottomLocal + gap + 1 - belowBox.top;
      lyricBelow.forEach((el) => layoutShiftY(el, dy));
      bottomLocal = Math.max(bottomLocal, belowBox.bottom + dy);
    }
    let dyW = 0;
    if (prevBottom != null) dyW = prevBottom + gap * 2 - topLocal;
    for (const gw of grp) {
      if (Math.abs(dyW) > 0.01) gw.setAttribute("transform", `translate(0 ${Math.round(dyW * 100) / 100})`);
      else gw.removeAttribute("transform");
      gw.dataset.layDy = String(dyW);
    }
    prevBottom = bottomLocal + dyW;
  }
  refitStaffViewBox(svg);
}
// 同一層相鄰的歌詞或簡譜若水平快撞在一起：先縮小字級（最多縮到 72%），仍不夠就把同一層拆成上下交錯的兩排以上。
// 回傳這一層因為交錯多出來的高度（SVG 單位），呼叫端據此把整層往外推。
function layoutSeparateRows(svg, list, direction, singleLine = false) {
  const items = list.map((el) => {
    let b; try { b = el.getBBox(); } catch { b = null; }
    return b && b.width ? { el, x: b.x, w: b.width, h: b.height, lane: 0 } : null;
  }).filter(Boolean);
  if (items.length < 2) return 0;
  // 0) abcjs 遇到相鄰太密的歌詞會自己把部分字往外推成另一層；先把同一行歌詞全部拉回最靠近五線譜的基準線，
  //    再由下面的縮字級／交錯邏輯統一決定排法，避免兩套分層疊在一起造成錯位重疊。
  if (list.length && list.every((el) => el.classList && el.classList.contains("abcjs-annotation"))) {
    const ys = list.map((el) => parseFloat(el.getAttribute("y"))).filter((y) => Number.isFinite(y));
    if (ys.length) {
      const baseY = direction < 0 ? Math.max(...ys) : Math.min(...ys);
      for (const el of list) {
        const y = parseFloat(el.getAttribute("y"));
        if (Number.isFinite(y) && Math.abs(y - baseY) > 0.01) el.setAttribute("y", String(baseY));
      }
      for (const it of items) { let b; try { b = it.el.getBBox(); it.x = b.x; it.w = b.width; it.h = b.height; } catch { /* ignore */ } }
    }
  }
  items.sort((a, b) => a.x - b.x);
  // 1) 縮字級
  // 20261225R19：手法單行時整行用同一個縮小比例（取最擠的一對所需的比例），字才會一樣大、好讀。
  let lineScale = 1;
  for (let i = 1; i < items.length; i++) {
    const a = items[i - 1], b = items[i];
    const gapX = b.x - a.x;
    const need = (a.w + b.w) / 2 + 1.2;
    if (singleLine) {
      // 手法是靠左對齊（text-anchor: start），縮小時左緣不動、只往右縮；
      // 所以用左緣距離和左邊那個字的寬度算比例，寬窄不一（例如數拍子的 ti、ta、&）也不會重疊或縮過頭。
      if (gapX <= 0) continue;
      if (gapX >= a.w + 1.2) continue;
      const fc = Math.max(0.22, (gapX - 1.2) / a.w);
      if (fc < lineScale) lineScale = fc;
      continue;
    }
    if (gapX >= need || gapX <= 0) continue;
    // 手法單行：可以縮得比 72% 更小（最小 22%，例如每個 16 分都標 R/L 時），換取全部留在同一行。
    const f = singleLine ? Math.max(0.22, gapX / need) : Math.max(0.72, gapX / need);
    for (const it of [a, b]) {
      const size = parseFloat(it.el.getAttribute("font-size") || getComputedStyle(it.el).fontSize) || 12;
      const cur = parseFloat(it.el.dataset.layFs || "1") || 1;
      if (f < cur) {
        const base = parseFloat(it.el.dataset.layFsBase || "") || size / cur;
        it.el.dataset.layFsBase = String(base);
        it.el.dataset.layFs = String(f);
        it.el.setAttribute("font-size", String(Math.round(base * f * 10) / 10));
      }
    }
  }
  if (singleLine && lineScale < 1) {
    for (const it of items) {
      const size = parseFloat(it.el.getAttribute("font-size") || getComputedStyle(it.el).fontSize) || 12;
      const cur = parseFloat(it.el.dataset.layFs || "1") || 1;
      if (lineScale < cur) {
        const base = parseFloat(it.el.dataset.layFsBase || "") || size / cur;
        it.el.dataset.layFsBase = String(base);
        it.el.dataset.layFs = String(lineScale);
        it.el.setAttribute("font-size", String(Math.round(base * lineScale * 10) / 10));
      }
    }
  }
  for (const it of items) { let b; try { b = it.el.getBBox(); it.x = b.x; it.w = b.width; it.h = b.height; } catch { /* ignore */ } }
  // 2) 交錯排：貪心放進第一個不會撞到的排
  const laneRight = [];
  for (const it of items) {
    let lane = 0;
    while (lane < laneRight.length && laneRight[lane] + 1.2 > it.x) lane++;
    it.lane = lane;
    laneRight[lane] = it.x + it.w;
  }
  const lanes = laneRight.length;
  if (lanes < 2 || singleLine) return 0;
  const h = Math.max(...items.map((it) => it.h));
  const step = h * 0.95 + 1.5;
  for (const it of items) {
    if (!it.lane) continue;
    layoutShiftY(it.el, direction * it.lane * step);
  }
  return (lanes - 1) * step;
}
function refitStaffViewBox(svg) {
  const sheet = svg.closest("#sheet");
  if (!sheet) return;
  const sr = svg.getBoundingClientRect();
  const vb = svg.viewBox.baseVal;
  if (!sr.width || !sr.height || !vb.width) return;
  const kx = vb.width / sr.width, ky = vb.height / sr.height;
  let top = Infinity, bottom = -Infinity;
  svg.querySelectorAll("path, line, rect, text, ellipse, polygon, polyline, circle").forEach((el) => {
    if (el.closest("defs, clipPath, mask")) return;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return;
    top = Math.min(top, vb.y + (r.top - sr.top) * ky);
    bottom = Math.max(bottom, vb.y + (r.bottom - sr.top) * ky);
  });
  if (!(top < bottom)) return;
  const padTop = window.innerWidth <= 600 ? 3 : 4;
  const padBottom = window.innerWidth <= 600 ? 5 : 6;
  const nextY = top - padTop;
  const nextH = bottom - top + padTop + padBottom;
  svg.setAttribute("viewBox", `${vb.x} ${nextY} ${vb.width} ${nextH}`);
  const zoom = parseFloat(svg.dataset.staffZoom || "1") || 1;
  const narrow = window.innerWidth <= 520;
  const fitPhone = narrow && (document.body.classList.contains("viewing") || phoneBarsPerLine > 1) && sheet.clientWidth > 0;
  const displayWidth = narrow
    ? (fitPhone ? Math.min(vb.width * zoom, sheet.clientWidth) : vb.width * zoom)
    : Math.max(1, sheet.clientWidth || vb.width);
  const displayHeight = displayWidth * (nextH / vb.width);
  svg.setAttribute("width", String(displayWidth));
  svg.setAttribute("height", String(displayHeight));
  svg.style.width = narrow ? `${displayWidth}px` : "100%";
  svg.style.height = `${displayHeight}px`;
  svg.style.aspectRatio = `${vb.width} / ${nextH}`;
}
function layoutAllStaffText() {
  try { paintStaffPitches(); } catch (e) { /* 簡譜畫不出來不影響譜面 */ }
  try { paintStaffCounts(); } catch (e) { /* 數拍標示畫不出來不影響譜面 */ }
  document.querySelectorAll("#sheet svg").forEach((svg) => { try { layoutStaffText(svg); } catch (e) { /* ignore */ } });
}
