let lastSelLoopKey = "";
import * as M from "./model.js?v=20261222R15";
import { createKit, createTransport, rememberedKit, setVocalSoundGetter } from "./audio.js?v=20261222R15";
setVocalSoundGetter(() => vocalState.sound);

const kit = createKit();
const transport = createTransport(kit);

const DRAFT_KEY = "drumgrid-draft";

// ---- 20261222R15：人聲對拍模式（純對拍）----
const VOCAL_MODE_KEY = "groove-vocal-mode";
const VOCAL_SOUND_KEY = "groove-vocal-sound";
const VOCAL_SOUNDS = [["wood", "木魚／響板"], ["clap", "拍手"], ["piano", "鋼琴單音"], ["mute", "靜音"]];
function readVocalFlag(key, fallback) {
  try { const v = localStorage.getItem(key); return v == null ? fallback : v; } catch { return fallback; }
}
function writeVocalFlag(key, v) {
  try { localStorage.setItem(key, v); } catch {}
}
const vocalState = {
  on: readVocalFlag(VOCAL_MODE_KEY, "0") === "1",
  sound: VOCAL_SOUNDS.some(([id]) => id === readVocalFlag(VOCAL_SOUND_KEY, "wood")) ? readVocalFlag(VOCAL_SOUND_KEY, "wood") : "wood",
};
function vocalModeOn() {
  return !!vocalState.on && !document.body.classList.contains("viewing");
}

function readDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    return M.fromQuery(raw.startsWith("?") ? raw : `?${raw}`);
  } catch {
    return null;
  }
}

function loadInitialGroove() {
  const search = location.search || "";
  if (M.queryHasGroove(search)) return M.fromQuery(search);
  return readDraft() || M.fromQuery(search);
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
  speed: { on: false, bpm: 5, minutes: 2, keep: true, base: null, anchor: 0, applied: null },
  rotate: "1",
  mixedWarned: {},
  suppressClick: false,
  loopRange: null, // 2026-12-20Q1: null = 整份譜；{ from, to } (0-based) = 框選小節重複
  staffMode: "edit", // 2026-12-21R4: "edit" = 五線譜游標框選複製貼上，"loop" = 點小節重複播放
  editSel: null, // 2026-12-21R3: { a, b } 頭尾格子起點 tick（每拍 24 點）= 編輯選取（剪下／複製／貼上）
  cellSelMode: false, // R3：點格子選取模式
  cellPick: "start", // R3：點格子時設起點或終點
  clipboard: null, // 2026-12-21R1: copyBeats() 回傳的拍段剪貼簿
};

let staffRows = [];
const EDIT_TPB = 24;
const $ = (id) => document.getElementById(id);
const menu = $("menu");
const popover = $("popover");
const modal = $("modal");
let lastLyricMeasure = 0;
let lastLyricAlign = "kick";
let lastLyricAlignVocal = "vocal";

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
  clampLoopRange();
  clampEditSel();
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
  const extra = typeof shareAudioQuery === "function" ? shareAudioQuery() : "";
  history.replaceState(null, "", `${location.pathname}?${q}${extra ? (q ? "&" : "") + extra : ""}`);
  saveDraft(q);
}

let urlTimer = 0;
function scheduleUrl() {
  clearTimeout(urlTimer);
  urlTimer = setTimeout(writeUrl, 180);
}

function toQuery() {
  return M.toQuery(state.groove, { viewMode: document.body.classList.contains("viewing") });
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

function paint() {
  clampLoopRange();
  document.body.classList.toggle("viewing", state.groove.viewMode);
  document.body.classList.toggle("vocal-mode", vocalModeOn());
  paintVocalBar();
  // 只看樂譜：拿掉編輯時固定的譜面高度，整頁滿版往下排，不會出現譜面旁的捲軸。
  if (state.groove.viewMode) clearSplitStyles();
  paintChrome();
  paintGrid();
  paintLoopRangeHighlights();
  paintBanner();
  scheduleNotation();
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
  $("playMeta").textContent = formatPlayMeta(g, g.tempo);
  paintLoopRangeBar();
  document.querySelectorAll("[data-kit]").forEach((btn) => btn.classList.toggle("on", btn.dataset.kit === kit.current));
  $("loopBtn").classList.toggle("on", transport.looping);
  paintPlayButton(transport.playing);
  document.querySelectorAll("[data-eighths]").forEach((btn) => {
    btn.classList.toggle("on", M.hasEighths(g, btn.dataset.eighths));
  });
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
  // 2026-12-21R10：下方鼓點格子與各列快速填入選單恢復成原本的完整功能（含手法列）。
  // 下方仍不放選取、複製貼上、前面／後面插空白、換行按鈕，那些留在五線譜旁。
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
  $("grid").classList.remove("cell-sel-mode");
  $("grid").classList.remove("lyrics-only");
  const vocal = vocalModeOn();
  $("grid").classList.toggle("vocal-grid", vocal);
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
      <span class="lyric-paste-hint">貼上整句或整段，自動對到大鼓拍點。一個中文字對一下，空格和標點會略過；也可改對小鼓或每個格子。</span>
    </div>`;
  html += '<div class="editor-row"><div class="measures">';
  for (let m = 0; m < g.measures; m++) {
    const labels = [`<div class="lyric-spacer">歌詞<button type="button" class="lyric-paste-btn" data-action="paste-lyrics" data-m="${m}" title="從第 ${m + 1} 小節貼上整句歌詞">貼整句</button></div>`, `<div class="beat-spacer"></div>`];
    if (vocal) labels.push(`<div class="vocal-label">拍點</div>`);
    if (showStick && !vocal) labels.push(`<button type="button" class="stick-label" data-label="sticking" data-m="${m}">Stickings</button>`);
    for (const [inst, name, shown] of rows) {
      if (vocal) break;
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
        const gb = m * g.top + b;
        const beatSelected = isBeatEditSelected(gb);
        const cellStepT = 24 / beatCells;
        const cellTick = gb * 24 + c * cellStepT;
        const cellSelected = isCellEditSelected(cellTick, cellStepT);
        if (c === 0) {
          const tag = custom ? `<abbr class="sub-tag" title="這一拍是 ${beatCells === 3 ? "3連音" : beatCells === 6 ? "6連音" : beatCells === 8 ? "8連音" : beatCells === 2 ? "8分" : "16分"}">${beatCells === 3 ? "3" : beatCells === 6 ? "6" : beatCells === 8 ? "8" : beatCells === 2 ? "8分" : "16分"}</abbr>` : "";
          cells += `<button type="button" class="beat-no beat-subdiv${custom ? " custom" : ""}" data-action="beat-subdiv-menu" data-m="${m}" data-b="${b}" title="點這裡可把這一拍改成 3、6 或 8 連音" aria-label="第 ${b + 1} 拍的格子${custom ? "，目前是自訂連音" : ""}">${b + 1}${tag}</button>`;
        } else {
          cells += `<div class="beat-no"></div>`;
        }
        if (vocal) {
          const on = g.vocalBeats && g.vocalBeats[i] ? "on normal" : "off";
          cells += `<button type="button" class="cell vocal ${on}" data-inst="vocalBeats" data-i="${i}" aria-label="第 ${m + 1} 小節拍點 ${g.vocalBeats && g.vocalBeats[i] ? "有" : "無"}"><span class="head"></span><span class="mark"></span></button>`;
        }
        if (showStick && !vocal) cells += cellHtml("sticking", i, g.sticking[i], true);
        for (const [inst, , shown] of rows) {
          if (vocal) break;
          cells += cellHtml(inst, i, g[inst][i], shown);
        }
        beatCols += `<div class="col ${pip}" data-col="${i}">${cells}</div>`;
      }
      const parity = b % 2 === 0 ? "beat-a" : "beat-b";
      cols += `<div class="beat-group ${parity}" data-m="${m}" data-b="${b}" data-gb="${m * g.top + b}" style="--n:${beatCells}">${beatCols}</div>`;
      if (b !== g.top - 1) cols += '<div class="group-gap" aria-hidden="true"></div>';
    }
    const lineTop = 48 + 28 + (showStick && !vocal ? 40 : 0);
    const cellH = densest >= 24 ? 40 : densest >= 12 ? 48 : 58;
    const tracks = vocal ? "" : rows
      .map((_, index) => `<i class="track" style="top:${lineTop + index * cellH + cellH / 2}px"></i>`)
      .join("");
    html += `<section class="measure">
      <span class="measure-no">${m + 1}</span>
      ${vocal ? vocalMeasureToolsHtml(g, m) : ""}
      ${g.measures > 1 ? `<button type="button" class="close-measure" data-action="close-measure" data-m="${m}" aria-label="Remove measure ${m + 1}">×</button>` : ""}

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
  // 2026-12-21R6：下方的新增小節「＋」拿掉，新增小節改用五線譜小節旁的「後面插空白」。
  html += `</div><p class="hint">` + (vocal ? "人聲對拍模式：點「拍點」那一排的圓圈，點一下打開、再點一下關閉。上面的空格可以打歌詞，也可以按「貼整句」把整句歌詞對到拍點。播放時只會發出拍點音色與節拍器，不會出現鼓聲。原本的鼓譜都保留著，切回「鼓譜模式」就會看到。" : "點下方格子可以快速寫鼓點，也會同步到上方五線譜；五線譜上也可以直接編輯：點空白的線或間輸入鼓，點音符選取後可加減時值或按 R 變休止，左右方向鍵可左右移動選取（Shift 加左右可延伸選取）。點每一拍上方的數字，可以把「這一拍」改成 8 分、16 分、3 連音、6 連音或 8 連音，其他拍維持原來的格子。在 Hi-hat 名字上按左鍵、右鍵或長按，都會打開同一個選單：可選音色並填入 4 分／8 分／16 分（對得到的拍才會填；3／6 連音拍只填得上的位置，填不上就略過）。每一格上方的空格可以打歌詞，也可以按「貼整句歌詞」一次貼上整句、自動對到拍點。混合 12 是整首共用的密格子；左邊「Double shuffle」一鍵填 1、3、4、6 點。") + "</p>";
  $("grid").innerHTML = html;
  requestAnimationFrame(fitWritingArea);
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
  sheet.style.height = "";
  sheet.style.maxHeight = "";
  grid.style.minHeight = "";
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
  return `<button type="button" class="cell ${inst} ${on}${hidden}" data-inst="${inst}" data-i="${index}" aria-label="${inst} ${value || "off"}">${markHtml(inst, value, index)}</button>`;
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
  const text2 = state.abcDirty ? text : M.toAbc(g, { systems });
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
    .replace(/\nK:C perc/, `\n%%annotationfont * ${annotSize}\n%%barnumbers 1\nK:C perc`);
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
  if (!state.abcDirty) paintRockschoolMarks(sourceGroove());
  shrinkShortLastLine();
  spreadSystemsForLabels();
  document.querySelectorAll("#sheet svg").forEach((svg) => placeWrappedBarLabels(svg));
  alignStickingsBelow(); // 2026-12-19：手法 R／L 回到同一排並對齊音符正下方
  decorateLoopBars(); // 2026-12-20Q1：譜面小節框選重複互動層與高亮
  paintMeasureDurationWarnings();
  separateStaffChrome(); // 2026-12-21R6：小節標籤、拍子計數與小節按鈕互不重疊
  arrangeBarLabels(); // 2026-12-21R7：小節標籤固定在自己小節開頭上方、高於所有記號
  separateStaffChrome(); // 標籤定位後再檢查一次按鈕與拍子計數
  ensureTopLabelRoom(); // 20261221R13：第一行小節標籤頂端不被切掉
  settleStaffToolsAndRows(); // 2026-12-21R7b：按鈕在譜與計數下方，下一行標籤在上一行按鈕下方
  evenCountSpacing(); // 2026-12-21R7b：各行拍子計數字距一致
  pcUpdate(); // 2026-12-18M 第21條：重畫譜面後游標也要重畫
  requestAnimationFrame(fitWritingArea);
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
  bar.classList.toggle("float", narrow && wrap.getBoundingClientRect().top < 0);
  const total = state.groove.measures;
  let n;
  if (barNowSource === "grid") n = currentBarFromGrid();
  else n = currentBarFromSheet();
  n = Math.max(1, Math.min(total, n));
  $("barNowNum").textContent = String(n);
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
  // 2026-12-21R6：手機一行一個小節時，第一個 abcjs 小節號在第二行，第1小節標籤會被放到第二行、蓋住第2小節。
  // 改放進第一行譜的同一個群組，讓第1小節標籤留在第一行。
  const firstWrap = svg.querySelector("g.abcjs-staff-wrapper");
  const refWrap = ref ? ref.closest("g.abcjs-staff-wrapper") : null;
  if (firstWrap && refWrap && refWrap !== firstWrap) firstWrap.appendChild(text);
  else (ref ? ref.parentNode : svg).appendChild(text);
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
    rect.dataset.labelM = String(Number(n) - 1);
    t.dataset.labelM = String(Number(n) - 1);
    rect.setAttribute("x", String(box.x - 4));
    rect.setAttribute("y", String(box.y - 1));
    rect.setAttribute("width", String(box.width + 8));
    rect.setAttribute("height", String(box.height + 2));
    rect.setAttribute("rx", "7");
    rect.setAttribute("fill", "#ffe08a");
    t.parentNode.insertBefore(rect, t);
  });
}


// 2026-12-17L：換行後那一行開頭的「第N小節」原本被往上移 30，會蓋到上一行左邊的譜號或拍號。
// 改成放在自己這一行譜號的右邊、譜線上方；如果上一行的音符或歌詞擋到，就往右移到空的地方。
// 2026-12-17L：上下兩行之間原本空間不夠放「第N小節」標籤，換行後的標籤會被往上擠到上一行左邊，蓋住譜號或拍號。
// 先把第二行以後整行往下移，空出放標籤的高度，再把換行處的標籤放到自己這一行譜號右邊、譜線上方。
function spreadSystemsForLabels() {
  for (const svg of document.querySelectorAll("#sheet svg")) {
    const wrappers = [...svg.querySelectorAll(":scope > g.abcjs-staff-wrapper")];
    if (!wrappers.length) continue;
    const topPad = 6;
    const botPad = 24;
    const extra = 32;
    wrappers.forEach((w, i) => {
      const dy = topPad + extra * i;
      const prev = w.getAttribute("transform") || "";
      w.setAttribute("transform", ("translate(0 " + dy + ") " + prev).trim());
    });
    const add = topPad + extra * (wrappers.length - 1) + botPad;
    const vb = svg.viewBox && svg.viewBox.baseVal;
    if (vb && vb.height) {
      svg.setAttribute("viewBox", vb.x + " " + vb.y + " " + vb.width + " " + (vb.height + add));
      const wpx = parseFloat(svg.getAttribute("width")) || 0;
      const hpx = parseFloat(svg.getAttribute("height")) || 0;
      if (wpx && hpx) {
        const nh = hpx * (vb.height + add) / vb.height;
        svg.setAttribute("height", String(nh));
        svg.style.height = nh + "px";
        svg.style.aspectRatio = vb.width + " / " + (vb.height + add);
      }
    }
  }
}

// 2026-12-19 手法標記修正：abcjs 遇到下面的註記（手法 R／L）左右太近時，會把後面那個往下挪到第二排，
// 密集的三十二分音符、六連音底下就變成上下兩排、和音符錯開。abcjs 的註記又是靠左對齊放的，字越大越偏右。
// 這裡在譜面畫好後，把每一行譜下方的手法字全部放回同一排（用該行最上面那一排的高度），
// 並把每個字置中對齊在它所屬音符（或休止符）的正下方；同一排相鄰兩個字還是會碰到時，只把碰到的那幾個字縮小，
// 最小縮到原本的 55%。譜上方的歌詞不動。
function svgBoxOf(svg, el) {
  const b = el.getBBox();
  const m = svg.getScreenCTM().inverse().multiply(el.getScreenCTM());
  const q = (x, y) => { const p = svg.createSVGPoint(); p.x = x; p.y = y; return p.matrixTransform(m); };
  const pts = [q(b.x, b.y), q(b.x + b.width, b.y), q(b.x, b.y + b.height), q(b.x + b.width, b.y + b.height)];
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}
function alignStickingsBelow() {
  for (const svg of document.querySelectorAll("#sheet svg")) {
    if (!svg.getScreenCTM || !svg.getScreenCTM()) continue;
    const wrappers = [...svg.querySelectorAll("g.abcjs-staff-wrapper")];
    const groups = wrappers.length ? wrappers : [svg];
    for (const wrap of groups) {
      const staff = wrap.querySelector(".abcjs-staff");
      let staffMid = null;
      try { if (staff) { const sb = svgBoxOf(svg, staff); staffMid = sb.y + sb.h / 2; } } catch (e) { staffMid = null; }
      const items = [];
      for (const t of wrap.querySelectorAll("text.abcjs-annotation")) {
        const owner = t.parentNode;
        if (!owner) continue;
        let tb;
        try { tb = svgBoxOf(svg, t); } catch (e) { continue; }
        if (!tb.w && !tb.h) continue;
        const cy = tb.y + tb.h / 2;
        if (staffMid !== null ? cy < staffMid : false) continue; // 譜上方的歌詞不處理
        let heads = [...owner.querySelectorAll(".abcjs-notehead")];
        if (!heads.length) heads = [...owner.querySelectorAll(".abcjs-rest")]; // 2026-12-21R11：休止符上的拍子計數也要對齊
        if (!heads.length) continue;
        let l = Infinity, r = -Infinity;
        for (const h of heads) {
          try { const hb = svgBoxOf(svg, h); l = Math.min(l, hb.x); r = Math.max(r, hb.x + hb.w); } catch (e) { /* skip */ }
        }
        if (!Number.isFinite(l)) continue;
        items.push({ t, y: parseFloat(t.getAttribute("y")) || 0, cx: (l + r) / 2, size: parseFloat(t.getAttribute("font-size")) || 16 });
      }
      if (!items.length) continue;
      const baseY = Math.min(...items.map((it) => it.y));
      for (const it of items) {
        it.t.setAttribute("y", String(baseY));
        it.t.setAttribute("text-anchor", "middle");
        // 2026-12-21R6：最後一行被壓短時，手法／拍子計數字上已有 translate(dx 0)。
        // cx 是畫面上的位置，要扣掉這個位移才不會被再推一次，否則最後一行的計數會整排飛到左邊。
        const tf = /translate\(\s*(-?[\d.]+)/.exec(it.t.getAttribute("transform") || "");
        const localX = it.cx - (tf ? parseFloat(tf[1]) || 0 : 0);
        it.t.setAttribute("x", localX.toFixed(2));
        it.t.querySelectorAll("tspan").forEach((sp) => sp.setAttribute("x", localX.toFixed(2)));
        it.t.setAttribute("data-stick-aligned", "1");
      }
      // 同一排相鄰字若會碰到，縮小碰到的字
      items.sort((a, b) => a.cx - b.cx);
      const gap = 1.5;
      for (let pass = 0; pass < 4; pass++) {
        let changed = false;
        const boxes = items.map((it) => { try { return svgBoxOf(svg, it.t); } catch (e) { return null; } });
        for (let i = 1; i < items.length; i++) {
          const a = boxes[i - 1], b = boxes[i];
          if (!a || !b) continue;
          const overlap = a.x + a.w + gap - b.x;
          if (overlap <= 0.05) continue;
          for (const k of [i - 1, i]) {
            const it = items[k];
            const bk = boxes[k];
            const cur = parseFloat(it.t.getAttribute("font-size")) || it.size;
            const minSize = it.size * 0.55;
            const want = Math.max(minSize, cur * Math.max(0.5, (bk.w - overlap) / bk.w));
            if (want < cur - 0.01) {
              it.t.setAttribute("font-size", want.toFixed(2));
              changed = true;
            }
          }
          boxes[i - 1] = (() => { try { return svgBoxOf(svg, items[i - 1].t); } catch (e) { return null; } })();
          boxes[i] = (() => { try { return svgBoxOf(svg, items[i].t); } catch (e) { return null; } })();
        }
        if (!changed) break;
      }
    }
  }
}

function placeWrappedBarLabels(svg) {
  const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  svg.querySelectorAll("text.abcjs-bar-number").forEach((t) => {
    const parent = t.parentNode;
    if (!parent || !parent.classList || !parent.classList.contains("abcjs-clef")) return;
    const wrapper = parent.closest("g.abcjs-staff-wrapper");
    if (!wrapper) return;
    const all = [...svg.querySelectorAll(":scope > g.abcjs-staff-wrapper")];
    if (all.indexOf(wrapper) <= 0) return;
    const staff = wrapper.querySelector(".abcjs-staff");
    if (!staff) return;
    const sb = (() => { const b = staff.getBBox(); const m = svg.getScreenCTM().inverse().multiply(staff.getScreenCTM()); const q1 = svg.createSVGPoint(); q1.x = b.x; q1.y = b.y; const q2 = svg.createSVGPoint(); q2.x = b.x + b.width; q2.y = b.y + b.height; const a = q1.matrixTransform(m), c = q2.matrixTransform(m); return { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y), width: Math.abs(c.x - a.x), height: Math.abs(c.y - a.y) }; })();
    const clefPaths = [...parent.children].filter((c) => c.tagName.toLowerCase() === "path");
    if (!clefPaths.length) return;
    const rect = t.previousElementSibling && t.previousElementSibling.classList.contains("bar-label-bg") ? t.previousElementSibling : null;
    let tb; try { const b = t.getBBox(); const m = svg.getScreenCTM().inverse().multiply(t.getScreenCTM()); const q1 = svg.createSVGPoint(); q1.x = b.x; q1.y = b.y; const q2 = svg.createSVGPoint(); q2.x = b.x + b.width; q2.y = b.y + b.height; const a = q1.matrixTransform(m), c = q2.matrixTransform(m); tb = { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y), width: Math.abs(c.x - a.x), height: Math.abs(c.y - a.y) }; } catch (e) { return; }
    const h = tb.height;
    const obstacles = [];
    svg.querySelectorAll(".abcjs-note, .abcjs-rest, text, .abcjs-clef path, .abcjs-time-signature, .bar-label-bg").forEach((el) => {
      if (el === t || el === rect || parent.contains(el)) return;
      let b; try { b = el.getBBox(); } catch (e) { return; }
      if (b.width || b.height) { const m = svg.getScreenCTM().inverse().multiply(el.getScreenCTM());
        const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].map(([px, py]) => { const q = svg.createSVGPoint(); q.x = px; q.y = py; return q.matrixTransform(m); });
        const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
        obstacles.push({ x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }); }
    });
    const clefRight = Math.max(...clefPaths.map((c) => { try { const b = c.getBBox(); return b.x + b.width; } catch (e) { return 0; } }));
    let x = clefRight + 5;
    const y = sb.y - 3 - h;
    let best = x, bestScore = Infinity;
    for (let k = 0; k < 60; k++) {
      const box = { x: x - 4, y: y - 1, width: tb.width + 8, height: h + 2 };
      const score = obstacles.filter((o) => hit(box, o)).length;
      if (score === 0) { best = x; bestScore = 0; break; }
      if (score < bestScore) { bestScore = score; best = x; }
      x += 5;
    }
    x = best;
    const dx = x - tb.x;
    const dy = y - tb.y;
    t.setAttribute("x", String((parseFloat(t.getAttribute("x")) || 0) + dx));
    t.setAttribute("y", String((parseFloat(t.getAttribute("y")) || 0) + dy));
    if (rect) {
      rect.setAttribute("x", String(parseFloat(rect.getAttribute("x")) + dx));
      rect.setAttribute("y", String(parseFloat(rect.getAttribute("y")) + dy));
    }
  });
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
    const f = last.bars / ref.bars;
    const targetRight = ref.left + f * (ref.right - ref.left);
    const span = last.right - last.left;
    if (span <= 0) continue;
    const s = (targetRight - last.left) / span;
    if (!(s > 0 && s < 0.999)) continue;
    // 2026-12-17L：壓短時左邊的譜號（和拍號）不動，壓縮的起點改成譜號右邊再留一段空間，
    // 這樣第一個記號不會被往左拉進譜號裡。
    let prefixRight = last.left;
    last.w.querySelectorAll('.abcjs-clef, .abcjs-time-signature').forEach((el) => {
      for (const ch of [...el.children]) {
        if (ch.classList && (ch.classList.contains('bar-label-bg') || ch.classList.contains('abcjs-bar-number'))) continue;
        let b; try { b = ch.getBBox(); } catch (e) { continue; }
        if (b.width) prefixRight = Math.max(prefixRight, b.x + b.width);
      }
    });
    const x0 = Math.max(last.left, prefixRight + 6);
    if (!(last.right - x0 > 0) || !(targetRight - x0 > 0)) continue;
    const s2 = (targetRight - x0) / (last.right - x0);
    if (!(s2 > 0)) continue;
    const isGlyph = (el) => {
      const c = el.getAttribute('class') || '';
      return el.tagName === 'text' || /abcjs-notehead|abcjs-rest|abcjs-accidental|abcjs-dots|abcjs-decoration|abcjs-grace|rs-mark|abcjs-chord|abcjs-annotation|abcjs-triplet|abcjs-clef|abcjs-time-signature|abcjs-tempo|abcjs-bar-number/.test(c);
    };
    const mapX = (x) => (x <= x0 ? x : x0 + (x - x0) * s2);
    const walk = (el) => {
      for (const ch of [...el.children]) {
        const tag = ch.tagName.toLowerCase();
        if (tag === 'g' || tag === 'a') {
          // group: if it's a glyph container handle below; recurse always except glyph groups handled specially
          if (/abcjs-(note|rest)\b/.test(ch.getAttribute('class') || '') ) { handleNote(ch); continue; }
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
        scalePathX(el); return;
      }
    };
    const shortenStaff = (el) => {
      // 譜線左端不動，只把右端往左縮。
      const d = el.getAttribute('d');
      if (d) {
        const pairs = [...d.matchAll(/(-?\d*\.?\d+(?:e-?\d+)?)([ ,]+-?\d*\.?\d+(?:e-?\d+)?)/g)];
        if (pairs.length >= 2) {
          const right = Math.max(...pairs.map((pp) => parseFloat(pp[1])));
          const nd = d.replace(/(-?\d*\.?\d+(?:e-?\d+)?)([ ,]+-?\d*\.?\d+(?:e-?\d+)?)/g, (mm, x, rest) => String(Math.abs(parseFloat(x) - right) < 0.01 ? mapX(parseFloat(x)) : parseFloat(x)) + rest);
          el.setAttribute('d', nd);
        }
        return;
      }
      if (el.hasAttribute('x1')) {
        const a = parseFloat(el.getAttribute('x1')), b = parseFloat(el.getAttribute('x2'));
        if (a >= b) el.setAttribute('x2', String(mapX(b))); else el.setAttribute('x1', String(mapX(a)));
      }
    };
    const scalePathX = (el) => {
      const tag = el.tagName.toLowerCase();
      if (tag === 'path') {
        const d = el.getAttribute('d') || '';
        // scale absolute x coordinates; handle commands
        const nd = transformPath(d); el.setAttribute('d', nd); return;
      }
      if (tag === 'line') { el.setAttribute('x1', mapX(+el.getAttribute('x1'))); el.setAttribute('x2', mapX(+el.getAttribute('x2'))); return; }
      if (tag === 'rect') { const x = +el.getAttribute('x'), w = +el.getAttribute('width'); el.setAttribute('x', mapX(x)); el.setAttribute('width', w * s); return; }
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
        if (up === 'H') { args[0] = rel ? args[0] * s : mapX(args[0]); }
        else if (up === 'V' || up === 'Z') { }
        else if (up === 'A') { args[0] *= s; if (!rel) args[5] = mapX(args[5]); else args[5] *= s; }
        else {
          for (let k = 0; k < n; k += 2) { args[k] = rel ? args[k] * s : mapX(args[k]); }
        }
        out.push(...args.map(v => Math.round(v * 1000) / 1000)); i += n;
      }
      return out.join(' ');
    };
    const handleNote = (g) => {
      // move the whole note/rest group? scaling positions of children: glyphs keep size, stems/beams scaled
      let b; try { b = g.getBBox(); } catch (e) { return; }
      // anchor: use the notehead x if present else bbox left
      const head = g.querySelector('.abcjs-notehead, .abcjs-rest');
      let ax = b.x; if (head) { try { ax = head.getBBox().x; } catch (e) {} }
      const dx = mapX(ax) - ax;
      // children: glyphs shift by dx; stems/beams/others scale
      for (const ch of [...g.children]) {
        const c = ch.getAttribute('class') || '';
        const tag = ch.tagName.toLowerCase();
        // 20261221R13：符桿、符尾（旗子）、休止符圖形只跟著音符平移，不再橫向縮放，
        // 否則最後一行不滿一行時符桿被壓成細線、休止符被壓扁、符尾和符桿脫離。
        const dn = ch.getAttribute('data-name') || '';
        const inRest = g.classList && g.classList.contains('abcjs-rest');
        if (tag === 'text' || inRest || /notehead|rest|accidental|dots|decoration|annotation|stem|flag/.test(c) || /^(stem|flags\.|rests\.)/.test(dn)) { shiftEl(ch, dx); }
        else if (tag === 'g') { shiftEl(ch, dx); }
        else { scalePathX(ch); }
      }
    };
    walk(last.w);
    report.push({ bars: last.bars, refBars: ref.bars, s });
  }
  return report;
}


// 20261221R13：標籤在 viewBox 決定之後才定位，若超出 viewBox 頂端會被切掉；最後再把 viewBox 往上擴。
function ensureTopLabelRoom() {
  document.querySelectorAll("#sheet svg").forEach((svg) => {
    const vb = svg.viewBox && svg.viewBox.baseVal;
    if (!vb || !vb.width) return;
    const sr = svg.getBoundingClientRect();
    const ctm = svg.getScreenCTM();
    if (!ctm || !sr.height) return;
    let minTop = Infinity;
    svg.querySelectorAll(".bar-label-bg, text").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) return;
      minTop = Math.min(minTop, r.top);
    });
    if (!Number.isFinite(minTop)) return;
    const scale = sr.height / vb.height;
    const topUnits = vb.y + (minTop - sr.top) / scale;
    const want = topUnits - 6;
    if (want < vb.y - 0.01) {
      const grow = vb.y - want;
      const nh = vb.height + grow;
      svg.setAttribute("viewBox", vb.x + " " + want + " " + vb.width + " " + nh);
      const w = sr.width;
      if (w > 0) svg.style.height = (w * nh / vb.width).toFixed(2) + "px";
      svg.style.aspectRatio = vb.width + " / " + nh;
    }
  });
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
  sheet.style.minHeight = "";
  // abcjs sets an inline height and overflow:hidden from the engraving before the
  // fit above rescales the svg. That fixed height was shorter than the svg and cut
  // off the lower half of the chart. Size the box from the real svg and scroll only
  // when the sheet pane itself is shorter.
  sheet.style.height = "auto";
  // 2026-12-11：譜面不再有自己的上下捲軸，高度跟著行數長高，由整頁捲軸負責。
  sheet.style.maxHeight = "";
  sheet.style.overflowY = "visible";
}

function buildLoop({ first, elapsed, retime = false, countIn: keepCountIn = false }) {
  let tempo = state.groove.tempo;
  if (state.speed.on) {
    const speed = state.speed;
    // A tempo set by hand while playing (slider, number box,
    // undo) or new speed settings start a fresh interval from that tempo,
    // instead of jumping at once or being snapped back.
    if (speed.base == null || speed.applied !== state.groove.tempo) {
      speed.base = state.groove.tempo;
      speed.anchor = elapsed;
    }
    const windowSec = Math.max(1, speed.minutes) * 60;
    const since = Math.max(0, elapsed - speed.anchor) + 1e-6;
    const steps = speed.keep ? Math.floor(since / windowSec) : since >= windowSec ? 1 : 0;
    tempo = Math.min(M.MAX_TEMPO, speed.base + steps * speed.bpm);
    speed.applied = tempo;
    if (tempo !== state.groove.tempo) {
      state.groove.tempo = tempo;
      $("tempo").value = tempo;
      $("tempoNum").value = tempo;
      $("playMeta").textContent = formatPlayMeta(state.groove, tempo);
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
  const solo = g.metronomeSolo;
  let hits = vocalModeOn() ? M.vocalHitsForGroove(g) : M.hitsForGroove(g, { solo });
  const rate = g.metronome || (solo ? 4 : 0);
  if (rate) hits = hits.concat(M.metronomeHits(g, { offset, rate, voice: metroVoiceOn() }));
  hits.sort((a, b) => a.time - b.time);
  const spq = 60 / tempo;
  const barDur = g.top * (4 / g.bottom) * spq;
  const range = activeLoopRange(g);
  let slotTimes = [];
  let duration = g.measures * barDur;
  if (range) {
    const startSec = range.from * barDur;
    const endSec = (range.to + 1) * barDur;
    hits = hits
      .filter((hit) => hit.time >= startSec - 1e-6 && hit.time < endSec - 1e-6)
      .map((hit) => ({ ...hit, time: Math.max(0, hit.time - startSec) }));
    const slotsPerBar = M.storedTicksPerBeat(g) * g.top;
    const startSlot = range.from * slotsPerBar;
    const endSlot = (range.to + 1) * slotsPerBar;
    slotTimes = new Array(g.hh.length).fill(Infinity);
    for (let i = startSlot; i < endSlot && i < g.hh.length; i++) {
      slotTimes[i] = Math.max(0, M.slotTimeQuarters(g, i) * spq - startSec);
    }
    duration = endSec - startSec;
  } else {
    for (let i = 0; i < g.hh.length; i++) {
      slotTimes.push(M.slotTimeQuarters(g, i) * spq);
    }
  }
  let countIn = 0;
  if (retime ? keepCountIn : first && g.countIn) {
    const intro = M.emptyGroove({ top: g.top, bottom: g.bottom, division: g.division, measures: 1, tempo, swing: 0 });
    const introHits = M.metronomeHits(intro, { offset, rate: rate || 4, voice: metroVoiceOn() });
    const introDur = g.top * (4 / g.bottom) * spq;
    hits = [...introHits, ...hits.map((hit) => ({ ...hit, time: hit.time + introDur }))];
    slotTimes.forEach((_, i) => {
      slotTimes[i] += introDur;
    });
    countIn = introDur;
    duration += introDur;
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
    return;
  }
  // A second press while samples load must not start a second transport.
  if (playStarting) return;
  playStarting = true;
  kit.ensure();
  if (!kit.has(kit.current)) setSampleStatus("載入音色中");
  try {
    await kit.load(kit.current);
    state.speed.base = null;
    state.speed.applied = null;
    state.rotate = "1";
    await transport.toggle(buildLoop);
    startMp3Sync();
    setSampleStatus("");
  } catch {
    setSampleStatus("音色載入失敗");
  } finally {
    playStarting = false;
  }
  paintChrome();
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

// ---- 2026-12-18M 第21條：播放時五線譜上的游標線 ----
// 播放中在五線譜上畫一條直線，對準目前拍點的音符（或休止符），跟著拍點一格一格移動。
// 位置從畫好的譜面讀：abcjs 每個音符／休止符都有小節編號（abcjs-mm）和長度（abcjs-d），
// 依長度累加算出每個音在小節裡的時間，再和播放的格子時間對上。停止時游標消失；下方格子原本的淺綠標記保留。
let playCursor = { playing: false, slot: -1 };
function pcClear() {
  document.querySelectorAll("#sheet .play-cursor").forEach((el) => el.remove());
}
function pcDur(el) {
  const m = /(?:^|\s)abcjs-d(\d+(?:-\d+)?)(?:\s|$)/.exec(el.getAttribute("class") || "");
  if (!m) return null;
  const v = Number(m[1].replace("-", "."));
  // 2026-12-21R11：abcjs 的時值標記只寫到小數三位（十六分＝0.063），直接累加會讓後面的格子對錯位置
  const std = [1, 0.75, 0.5, 0.375, 0.25, 0.1875, 0.125, 0.09375, 0.0625, 0.046875, 0.03125, 0.333333, 0.166667, 0.083333, 0.041667];
  let best = v;
  let bd = 0.0015;
  for (const s of std) {
    const d = Math.abs(s - v);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}
function pcBox(svg, el) {
  // 元素在 svg 座標裡的範圍（含自己與上層的位移、縮放）
  try {
    const b = el.getBBox();
    const m = svg.getScreenCTM().inverse().multiply(el.getScreenCTM());
    const pt = (x, y) => { const q = svg.createSVGPoint(); q.x = x; q.y = y; return q.matrixTransform(m); };
    const a = pt(b.x, b.y), c = pt(b.x + b.width, b.y + b.height);
    return { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y), w: Math.abs(c.x - a.x), h: Math.abs(c.y - a.y) };
  } catch (e) { return null; }
}
function pcSlotWhole(g, slot) {
  // 這一格從第幾小節開頭算起的時間（以全音符為 1），不含搖擺，和譜面寫法一致
  const tpb = M.storedTicksPerBeat(g);
  const npm = tpb * g.top;
  const measure = Math.floor(slot / npm);
  const local = slot - measure * npm;
  const beatDur = 4 / g.bottom;
  const q = (local / tpb) * beatDur;
  return { measure, whole: q / 4 };
}
function pcUpdate() {
  pcClear();
  if (!playCursor.playing || playCursor.slot < 0 || state.abcDirty) return;
  const heard = sourceGroove();
  const sameGrid = heard.division === state.groove.division && heard.hh.length === state.groove.hh.length;
  if (!sameGrid) return;
  const { measure, whole } = pcSlotWhole(heard, playCursor.slot);
  const barWhole = heard.top / heard.bottom;
  for (const svg of document.querySelectorAll("#sheet svg")) {
    const els = [...svg.querySelectorAll("g.abcjs-note, g.abcjs-rest")].filter((e) => {
      const m = /abcjs-mm(\d+)/.exec(e.getAttribute("class") || "");
      return m && Number(m[1]) === measure && !e.classList.contains("abcjs-grace");
    });
    if (!els.length) continue;
    const voices = new Map();
    for (const e of els) {
      const v = ((e.getAttribute("class") || "").match(/abcjs-v(\d+)/) || [0, "0"])[1];
      if (!voices.has(v)) voices.set(v, []);
      voices.get(v).push(e);
    }
    // 上下分行時，沒有音的那個聲部會畫一個整小節休止符；另一聲部有內容就不算它。
    let lists = [...voices.values()];
    if (lists.length > 1) {
      const real = lists.filter((l) => !(l.length === 1 && (pcDur(l[0]) || 0) >= barWhole - 1e-6 && l[0].classList.contains("abcjs-rest")));
      if (real.length) lists = real;
    }
    const events = [];
    for (const l of lists) {
      let t = 0;
      for (const e of l) {
        const d = pcDur(e);
        if (d == null) continue;
        const head = e.querySelector(".abcjs-notehead, .abcjs-rest") || e;
        const bx = pcBox(svg, head);
        if (bx) events.push({ t, x: bx.x + bx.w / 2, rest: e.classList.contains("abcjs-rest"), el: e });
        t += d;
      }
    }
    if (!events.length) continue;
    // 目前時間點：取開始時間不晚於它的最後一個音；同一時間有手和腳時，優先對準音符而不是休止符。
    let bestT = -1;
    for (const ev of events) if (ev.t <= whole + 1e-4 && ev.t > bestT) bestT = ev.t;
    if (bestT < 0) bestT = Math.min(...events.map((ev) => ev.t));
    const same = events.filter((ev) => Math.abs(ev.t - bestT) < 1e-4);
    const pick = same.find((ev) => !ev.rest) || same[0];
    const wrap = pick.el.closest("g.abcjs-staff-wrapper");
    const staves = wrap ? [...wrap.querySelectorAll(".abcjs-staff")] : [];
    let top = Infinity, bot = -Infinity;
    for (const s of staves) { const b = pcBox(svg, s); if (b) { top = Math.min(top, b.y); bot = Math.max(bot, b.y + b.h); } }
    if (!Number.isFinite(top)) { const b = pcBox(svg, pick.el); if (!b) continue; top = b.y; bot = b.y + b.h; }
    const h = bot - top;
    // 2026-12-18N 第22條：游標改成和下方格子目前欄一樣的淺綠色長方形直條（#bdebdd），半透明、放在音符下面。
    const line = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    line.setAttribute("class", "play-cursor");
    const nowCol = document.querySelector(".col.now");
    const colPx = nowCol ? nowCol.getBoundingClientRect().width : 0;
    const svgScale = Math.abs(svg.getScreenCTM() ? svg.getScreenCTM().a : 1) || 1;
    let barW = colPx > 0 ? colPx / svgScale : h * 0.55;
    barW = Math.max(h * 0.35, Math.min(barW, h * 0.9));
    // 2026-12-18O 第23條：音符很密、第 22 條的直條會明顯蓋到旁邊音符時，把直條變窄，只框住目前這個音。
    // 看同一譜行左右最近的相鄰音符（含休止符、相鄰小節；上下分行時腳聲部的整小節休止符不算）；直條若蓋到相鄰符頭，
    // 而且相鄰音距離不到目前符頭寬度的 1.5 倍，就縮到剛好不碰相鄰符頭。
    // 其餘情況（音符疏、或只擦到旁邊符頭邊緣）寬度和第 22 條完全一樣。直條最窄不小於目前符頭寬度，不會縮成細線。
    {
      const lineRoot = pick.el.closest("g.abcjs-staff-wrapper") || svg;
      const spots = [];
      for (const e of lineRoot.querySelectorAll("g.abcjs-note, g.abcjs-rest")) {
        if (e.classList.contains("abcjs-grace")) continue;
        // 上下分行時，腳的聲部沒有音會畫一個整小節休止符，放在小節中間偏上，不算左右相鄰的音。
        if (e.classList.contains("abcjs-rest") && /(?:^|\s)abcjs-d1(?:\s|$)/.test(e.getAttribute("class") || "")) continue;
        const hd = e.querySelector(".abcjs-notehead, .abcjs-rest") || e;
        const bx = pcBox(svg, hd);
        if (!bx || !(bx.w > 0)) continue;
        spots.push({ x: bx.x + bx.w / 2, l: bx.x, r: bx.x + bx.w });
      }
      let leftN = null, rightN = null;
      for (const sp of spots) {
        if (Math.abs(sp.x - pick.x) <= 0.8) continue;
        if (sp.x < pick.x) { if (!leftN || sp.x > leftN.x) leftN = sp; }
        else if (!rightN || sp.x < rightN.x) rightN = sp;
      }
      const curHd = pick.el.querySelector(".abcjs-notehead, .abcjs-rest") || pick.el;
      const cb = pcBox(svg, curHd);
      const headW = cb && cb.w > 0 ? cb.w : h * 0.25;
      let cover = 0, near = Infinity, clear = Infinity, gap = Infinity;
      if (leftN) {
        cover = Math.max(cover, pick.x - barW / 2 < leftN.r ? leftN.r - (pick.x - barW / 2) : 0);
        clear = Math.min(clear, 2 * (pick.x - leftN.r));
        gap = Math.min(gap, pick.x - leftN.x);
      }
      if (rightN) {
        cover = Math.max(cover, pick.x + barW / 2 > rightN.l ? (pick.x + barW / 2) - rightN.l : 0);
        clear = Math.min(clear, 2 * (rightN.l - pick.x));
        gap = Math.min(gap, rightN.x - pick.x);
      }
      if (Number.isFinite(clear) && cover > Math.max(0.15, headW * 0.02) && gap < headW * 1.5) {
        barW = Math.min(barW, Math.max(clear - 0.6, headW * 1.05));
      }
    }
    line.setAttribute("x", (pick.x - barW / 2).toFixed(2));
    line.setAttribute("width", barW.toFixed(2));
    line.setAttribute("y", (top - h * 0.45).toFixed(2));
    line.setAttribute("height", (h * 1.9).toFixed(2));
    line.setAttribute("rx", (barW * 0.15).toFixed(2));
    line.setAttribute("pointer-events", "none");
    line.setAttribute("fill", "#bdebdd");
    line.setAttribute("fill-opacity", "0.75");
    // 放在譜線之後、音符之前，音符和手法字會畫在直條上面。
    const anchor = svg.querySelector("g.abcjs-note, g.abcjs-rest");
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(line, anchor);
    else svg.appendChild(line);
    line.dataset.measure = String(measure + 1);
  }
}
transport.onFrame(({ playing, slot, local, countIn }) => {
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
  playCursor = { playing, slot };
  pcUpdate();
  if (playing && slot >= 0 && typeof mp3Ready === "function" && mp3Ready()) {
    if (mp3.lastSlot >= 0 && slot < mp3.lastSlot) {
      const extraSec = Math.max(0, (local || 0) - (countIn || 0));
      mp3LoopT0 = performance.now() - extraSec * 1000;
      mp3LoopCountIn = 0;
      mp3ScheduleFrom(mp3LoopT0, extraSec);
    }
    mp3.lastSlot = slot;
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
  if (inst === "vocalBeats") {
    const g = state.groove;
    const next = M.cloneGroove(g);
    const cur = next.vocalBeats[index];
    next.vocalBeats[index] = mode === "off" ? null : mode === "on" ? "normal" : cur ? null : "normal";
    commit(next);
    if (next.vocalBeats[index]) playVocalPreview();
    return;
  }
  const g = state.groove;
  let value = g[inst][index];
  if (mode === "off") value = null;
  else if (mode === "on") value = defaultOn(inst);
  else if (inst === "sticking") value = M.cycleSticking(value);
  else value = value ? null : defaultOn(inst);
  const next = M.cloneGroove(g);
  next[inst][index] = value;
  if (value && inst === "sticking") next.showStickings = true;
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


// 2026-12-21R6：手法／拍子計數選單。原本只能在下方格子的 Stickings 名稱逐小節設定；
// 下方格子改成只留歌詞與分格後，改由下方「手法」按鈕開啟，並可一次套用到全部小節。
function stickingTargetMeasure() {
  const g = state.groove;
  const sel = activeEditSel(g);
  if (sel) return Math.floor(sel.start / (g.top * EDIT_TPB));
  return 0;
}

function openStickingsMenu(event) {
  const g = state.groove;
  const m = stickingTargetMeasure();
  const opts = [
    ["all_count", "拍子計數（1 & 2 & …）"],
    ["alternate", "左右交替 R/L"],
    ["all_right", "全部右手 R"],
    ["all_left", "全部左手 L"],
    ...M.stickingFillOptions(g),
    ["all_off", "清除手法"],
  ];
  const btn = (scope, id, label) => `<button type="button" data-action="stick-apply" data-scope="${scope}" data-value="${id}"${scope === "measure" ? ` data-m="${m}"` : ""}>${label}</button>`;
  const html =
    `<div class="group-label">套用到全部小節（共 ${g.measures} 小節）</div>` +
    opts.map(([id, label]) => btn("all", id, label)).join("") +
    `<div class="group-label">只套用到第 ${m + 1} 小節${activeEditSel(g) ? "（目前選取的小節）" : ""}</div>` +
    opts.map(([id, label]) => btn("measure", id, label)).join("") +
    `<div class="group-label">顯示</div>` +
    `<button type="button" data-action="stick-toggle">${g.showStickings ? "隱藏" : "顯示"}手法與拍子計數</button>` +
    `<button type="button" data-action="stick-reverse">左右手互換 R/L</button>` +
    `<button type="button" data-action="close-float">取消</button>`;
  openMenu(html, event.clientX - 40, event.clientY - 20);
}

function applyStickingOption(scope, m, mode) {
  const g = state.groove;
  let next = M.cloneGroove(g);
  const list = scope === "all" ? [...Array(g.measures).keys()] : [Math.max(0, Math.min(g.measures - 1, m))];
  for (const mi of list) next = M.fillMeasure(next, "sticking", mi, mode);
  if (mode !== "all_off") next.showStickings = true;
  commit(next);
  const name = { all_count: "拍子計數", alternate: "左右交替 R/L", all_right: "全部右手 R", all_left: "全部左手 L", all_off: "清除手法" }[mode] || "手法";
  toast(scope === "all" ? `已把「${name}」套用到全部 ${g.measures} 小節（可按復原還原）` : `已把「${name}」套用到第 ${list[0] + 1} 小節（可按復原還原）`);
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
  // 2026-12-17j：點 Kick 名字的腳部選單分成「這個小節」和「全部小節」兩組，全部小節的做法和原本腳部鈕的「腳部一鍵（全部小節）」相同。
  const feet = inst === "kick"
    ? `<div class="group-label">腳部（這個小節）</div>` +
      M.FOOT_FILLS.map(([id, label]) => `<button type="button" data-action="feet-fill" data-mode="${id}" data-scope="measure" data-m="${measure}">${label}</button>`).join("") +
      `<div class="group-label">腳部（全部小節）</div>` +
      M.FOOT_FILLS.map(([id, label]) => `<button type="button" data-action="feet-fill" data-mode="${id}" data-scope="all">${label}</button>`).join("")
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
  const html = `<p class="beat-menu-title">第 ${b + 1} 拍的格子</p>${items}<button type="button" data-action="beat-subdiv" data-m="${m}" data-b="${b}" data-cells="default"${isCustom ? "" : " class=\"on\""}>還原</button><button type="button" data-action="close-float">cancel</button>`;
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
function metroVoiceOn() {
  try {
    return localStorage.getItem(METRO_VOICE_KEY) === "1";
  } catch {
    return false;
  }
}
function setMetroVoice(on) {
  try {
    localStorage.setItem(METRO_VOICE_KEY, on ? "1" : "0");
  } catch {
    /* private mode */
  }
}

function openMetroOptions(event) {
  const g = state.groove;
  const offsets = M.offsetChoices(g.division);
  popover.innerHTML = `
    <button type="button" class="menu-item" data-action="solo">${g.metronomeSolo ? "✓ " : ""}Solo metronome</button>
    <button type="button" class="menu-item" data-action="speed-open">${state.speed.on ? "✓ " : ""}Auto speed up</button>
    <button type="button" class="menu-item" data-action="count-toggle">${g.countIn ? "✓ " : ""}Count it in</button>
    <div class="group-label">節拍器音色</div>
    <button type="button" class="menu-item" data-action="metro-voice" data-voice="0">${metroVoiceOn() ? "" : "✓ "}原本的節拍音</button>
    <button type="button" class="menu-item" data-action="metro-voice" data-voice="1">${metroVoiceOn() ? "✓ " : ""}老師人聲（1 e and a）</button>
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
    <p>Increase <b id="bpmOut">${s.bpm}</b> bpm every <b id="minOut">${s.minutes}</b> min, starting from the tempo you press play at.</p>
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
      <li><b>Left / right arrows</b> move the selection to the previous / next cell on the staff (across measures); <b>Shift + left / right</b> extends the selection. They no longer change the tempo.</li>
      <li><b>Click</b> a grid note to turn the usual voice on or off. Snare clicks land as accents, the way a backbeat is written.</li>
      <li><b>Right-click</b> a note (phone: long-press) for open hats, ghosts, cross-stick, buzz, flam, ride, crash, cowbell, and hi-hat foot.</li>
      <li><b>Ctrl and move</b> paints notes on. <b>Alt and move</b> turns them off.</li>
      <li>The <b>Hi-hat</b>, <b>Snare</b>, <b>Kick</b>, and <b>Stickings</b> names open a menu for that whole measure: all on, all off, ghosts, mute, hi-hat foot on the numbers or the &amp;s. Left-click still does this.</li>
      <li><b>Right-click</b> the <b>Hi-hat</b> name (long-press on a phone) for a fill menu: pick a cymbal-row sound (Hi-hat, Ride, Ride Bell, Crash, Cow Bell, Stacker, and the other voices in the cell menu) and a pattern (4ths, 8ths, 16ths, downbeats, upbeats, all on, clear), or a one-tap combo such as Ride on the beat and Bell on the &amp;s, for this bar or every bar. Pattern fills keep notes that are not in the pattern; only Clear wipes the row.</li>
      <li><b>Beat numbers</b> above the grid (1, 2, 3, 4) open a small menu to set just that beat to 8ths, 16ths, 8th triplets (3連音), sextuplets (6連音), or 32nds (8連音). Other beats keep the global grid. 還原 puts that beat back. Changing the left-hand global grid (1/8, 1/16, triplets, MIX) clears all per-beat settings. Undo restores them.</li>
      <li><b>混合 12</b> is 12 dots per beat, so 16ths and 8th triplets can share a bar. <b>Double shuffle</b>（左邊按鈕，或 Hi-hat 選單）一鍵把 Hi-hat 填成每拍 6 等分的 1、3、4、6 點。需要 6 連音、8 連音時，點每一拍上方的數字設定那一拍即可。</li>
      <li><b>腳部</b>（點 Kick 名字，可選套用到這個小節或全部小節）一鍵：大鼓正拍、踩 Hi-hat 正拍、反拍、八分音符；大鼓和踩 Hi-hat 在同一格會一起保留。</li>
      <li><b>歌詞</b>可以打在每一格上方，也會出現在五線譜上，並跟著分享連結走。按「貼整句歌詞」可一次貼上整句或整段：預設一個中文字對一下大鼓，空格和標點會略過，英文單字算一個，跨小節自動往下填。也可改對小鼓或每個格子。對齊後若要改回來，按「復原」。</li>
      <li><b>Stickings</b> can be Off, Right, Left, R/L, or Count. Count prints the syllable (1 e &amp; a). The measure menu also offers paradiddle, double paradiddle, and paradiddle-diddle when those patterns fit the grid.</li>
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
  if (align === "vocal") return "拍點";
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
  const align = vocalModeOn() ? (lastLyricAlignVocal || "vocal") : lastLyricAlign === "snare" || lastLyricAlign === "all" ? lastLyricAlign : "kick";
  openModal(`
    <h2>貼整句歌詞</h2>
    <p>把整句或整段貼進來，會依序對到拍點。空格和標點會自動略過；一個中文字對一下，英文單字算一個，跨小節會自動往下填。</p>
    <textarea id="lyricPasteText" class="lyric-paste-text" rows="6" placeholder="在這裡貼上歌詞…"></textarea>
    <div class="lyric-paste-opts">
      <label>對齊到
        <select id="lyricPasteAlign">
          <option value="kick"${align === "kick" ? " selected" : ""}>大鼓（Kick 有打的格子）</option>
          <option value="snare"${align === "snare" ? " selected" : ""}>小鼓（Snare 有打的格子）</option>
          <option value="all"${align === "all" ? " selected" : ""}>每個格子</option>
          ${vocalModeOn() ? `<option value="vocal"${align === "vocal" ? " selected" : ""}>拍點（拍點圓圈有點亮的格子）</option>` : ""}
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
  if (vocalModeOn()) lastLyricAlignVocal = ["snare", "all", "vocal", "kick"].includes(align) ? align : "vocal";
  else lastLyricAlign = align === "snare" || align === "all" ? align : "kick";
  lastLyricMeasure = startMeasure;
  if (!M.tokenizeLyrics(text).length) {
    toast("請先貼上歌詞");
    return;
  }
  const result = M.alignPastedLyrics(state.groove, text, { align, startMeasure });
  if (!result.slots.length) {
    toast(`從第 ${startMeasure + 1} 小節起沒有可對齊的${lyricAlignLabel(align)}拍點，請改對齊方式或先打上拍點。`, 4000);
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
  } else if (action === "view") {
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
    transport.looping = true;
    paintChrome();
  } else if (action === "loop-range-clear") {
    loopFollowsSel = false;
    loopPickAnchor = null;
    setLoopRange(null, { silent: true });
  } else if (action === "loop-apply-sel") {
    const r = loopRangeFromEditSel();
    if (r) { loopFollowsSel = true; transport.looping = true; setLoopRange(r, { silent: true }); }
  } else if (action === "loop-pick-measure") {
    const m = Number(el.dataset.m);
    const cur = activeLoopRange();
    loopFollowsSel = false;
    transport.looping = true;
    if (loopPickAnchor != null && cur && (event.shiftKey || loopPickAnchor !== m)) {
      setLoopRange({ from: loopPickAnchor, to: m }, { silent: true });
      loopPickAnchor = null;
    } else if (cur && cur.from === m && cur.to === m) {
      setLoopRange(null, { silent: true });
      loopPickAnchor = null;
    } else {
      setLoopRange({ from: m, to: m }, { silent: true });
      loopPickAnchor = m;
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
    state.loopRange = null;
    state.editSel = null;
    closeFloaters();
    commit(next);
  } else if (action === "help") openHelp("help");
  else if (action === "about") openHelp("about");
  else if (action === "clear") {
    state.loopRange = null;
    state.editSel = null;
    clearDraft();
    commit(M.clearNotes(state.groove));
  }
  else if (action === "toms") {
    const next = M.cloneGroove(state.groove);
    next.showToms = (next.showToms + 1) % 4;
    commit(next);
  } else if (action === "stickings-menu") {
    openStickingsMenu(event);
  } else if (action === "stick-apply") {
    closeFloaters();
    applyStickingOption(el.dataset.scope === "all" ? "all" : "measure", Number(el.dataset.m) || 0, el.dataset.value);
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
  } else if (action === "add-measure") {
    if (state.groove.measures >= M.MAX_MEASURES) toast(`已達 ${M.MAX_MEASURES} 小節上限，無法再新增小節`);
    else commit(M.addMeasure(state.groove));
  } else if (action === "insert-measure") {
    insertBlankMeasureAt(Number(el.dataset.at));
  } else if (action === "sel-measure") {
    toggleEditSelectMeasure(Number(el.dataset.m));
  } else if (action === "sel-beat") {
    toggleEditSelectBeat(Number(el.dataset.gb));
  } else if (action === "clip-copy") {
    copyEditSelection();
  } else if (action === "clip-cut") {
    cutEditSelection();
  } else if (action === "clip-paste") {
    pasteAtEditSelection();
  } else if (action === "sel-finer") {
    applyDurationChange(+1);
  } else if (action === "sel-wider") {
    applyDurationChange(-1);
  } else if (action === "sel-dot") {
    applyDotToggle();
  } else if (action === "sel-rest") {
    applyRestSelection();
  } else if (action === "cell-mode") {
    state.cellSelMode = !state.cellSelMode;
    state.cellPick = "start";
    paintGrid();
  } else if (action === "cell-pick") {
    state.cellPick = el.dataset.pick === "end" ? "end" : "start";
    paintGrid();
  } else if (action === "clip-clear") {
    state.editSel = null;
    paintGrid();
    paintLoopRangeHighlights();
  } else if (action === "staff-mode") {
    state.staffMode = el.dataset.mode === "loop" ? "loop" : "edit";
    document.querySelectorAll("#sheet svg").forEach((svg) => svg.classList.toggle("staff-edit-mode", state.staffMode === "edit"));
    paintLoopRangeUI();
  } else if (action === "close-measure") commit(M.removeMeasure(state.groove, Number(el.dataset.m)));
  else if (action === "toggle-split") {
    const next = M.cloneGroove(state.groove);
    next.split = !next.split;
    commit(next);
    toast(next.split ? "上下分行：手朝上、腳朝下" : "沒按上下分行：符桿全部朝上", 1800);
  } else if (action === "vocal-clear-measure") {
    const m = Number(el.dataset.m);
    const next = M.cloneGroove(state.groove);
    const npm = M.notesPerMeasureOf(next);
    let any = false;
    for (let i = m * npm; i < (m + 1) * npm && i < next.vocalBeats.length; i++) {
      if (next.vocalBeats[i]) { next.vocalBeats[i] = null; any = true; }
    }
    if (any) { commit(next); toast("已清除第 " + (m + 1) + " 小節的拍點（可按復原還原）", 1800); }
    else toast("第 " + (m + 1) + " 小節沒有拍點", 1500);
  } else if (action === "toggle-break") {
    const at = Number(el.dataset.m);
    const turnedOn = !M.hasBreakAfter(state.groove, at);
    commit(M.toggleBreak(state.groove, at));
    toast(turnedOn ? `第 ${at + 1} 小節後面會換行` : `第 ${at + 1} 小節後面不強制換行了`, 1800);
  }
  else if (action === "paste-lyrics") openLyricPaste(el);
  else if (action === "lyric-paste-apply") applyLyricPaste();
  else if (action === "close-modal") closeModal();
  else if (action === "metro-voice") {
    setMetroVoice(el.dataset.voice === "1");
    closeFloaters();
    toast(el.dataset.voice === "1" ? "節拍器：老師人聲" : "節拍器：原本的節拍音");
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
    toast(`Speed will climb ${state.speed.bpm} bpm every ${state.speed.minutes} min.`);
  } else if (action === "speed-off") {
    state.speed.on = false;
    state.speed.base = null;
    closeModal();
  } else if (action === "articulate") {
    const inst = el.dataset.inst;
    const index = Number(el.dataset.i);
    const value = el.dataset.value === "off" ? null : el.dataset.value;
    const next = M.cloneGroove(state.groove);
    next[inst][index] = value;
    if (value && inst === "sticking") next.showStickings = true;
    if (state.perm.kind !== "none") state.perm.kind = "none";
    closeFloaters();
    commit(next);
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
  const query = compact ? `c=${encodeURIComponent(M.toCompact(state.groove))}` : toQuery();
  const url = withShareAudio(`${location.origin}${location.pathname}?${query}`);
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
  const full = withShareAudio(`${location.origin}${location.pathname}?${toQuery()}`);
  const short = withShareAudio(`${location.origin}${location.pathname}?c=${encodeURIComponent(M.toCompact(state.groove))}`);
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

function shortenUrl(longUrl) {
  return new Promise((resolve, reject) => {
    const cb = `__isgd${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const script = document.createElement("script");
    const done = () => {
      clearTimeout(timer);
      delete window[cb];
      script.remove();
    };
    const timer = setTimeout(() => {
      done();
      reject(new Error("timeout"));
    }, 8000);
    window[cb] = (data) => {
      done();
      if (data && data.shorturl) resolve(data.shorturl);
      else reject(new Error((data && data.errormessage) || "failed"));
    };
    script.onerror = () => {
      done();
      reject(new Error("network"));
    };
    script.src = `https://is.gd/create.php?format=json&callback=${cb}&url=${encodeURIComponent(longUrl)}`;
    document.head.appendChild(script);
  });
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
    const short = await shortenUrl(withShareAudio(compact));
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
    name: "慕尼克",
    logo: "images/moonick-logo.png",
    home: "https://moonickmusic.com/",
    homeLabel: "← 回慕尼克官網",
    og: "og-moonick.png",
    color: "#2c4a3c",
    alt: "慕尼克鼓譜編寫工具：格子鼓譜與歌詞",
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
  if (host === "musicdance.com.tw" || host.endsWith(".musicdance.com.tw")) return "moonick";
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
  applySchool(initialSchool());
  renderDivisions();
  paint();
  renderPerm();
  setSampleStatus("載入音色中");
  kit.load(rememberedKit()).then(() => setSampleStatus("")).catch(() => setSampleStatus("音色載入失敗"));
  bindSheetGridSplit();
  bindBarNow();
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
    const cell = event.target.closest(".cell");
    if (cell) {
      if (state.suppressClick) {
        state.suppressClick = false;
        touchCellPress = false;
        return;
      }
      // Touch/pen: short press always toggles the default voice on or off.
      // Mouse keeps the existing desktop behavior, including Advanced edit.
      if (touchCellPress) {
        touchCellPress = false;
        setCell(cell.dataset.inst, Number(cell.dataset.i), "toggle");
        return;
      }
      setCell(cell.dataset.inst, Number(cell.dataset.i), "toggle");
      return;
    }
    if (!event.target.closest("#menu") && !event.target.closest("#popover") && !event.target.closest("#modal")) closeFloaters();
  });

  $("grid").addEventListener("contextmenu", (event) => {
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
    } else if (event.key === "Escape") {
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

  bindSheetLoopSelect();
  (() => {
    const sheet = $("sheet");
    if (!sheet) return;
    sheet.addEventListener("pointermove", (e) => updateStaffHoverHint(e));
    sheet.addEventListener("pointerleave", () => hideStaffHoverHint());
    sheet.addEventListener("pointerdown", () => hideStaffHoverHint());
  })();
  bindEditClipboardKeys();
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
  a.webkitPreservesPitch = true;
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
const mp3 = { offset: 0, markedTempo: 0, lastSlot: -1, timer: null, songStart: null, autoMarked: false, userMarked: false, localFile: null, detectSeq: 0, autoBase: null, baseKind: "", nudged: false };
// 2026-12-16g：匯入／上傳 MP3 或套用範圍後，若還沒按過「標記第一拍」，自動對齊、當下速度當標記速度。
// 2026-12-16i：自動對齊不再一律用 0 秒，改成解碼音檔，找開頭第一個明顯有聲的位置（跳過開頭靜音）當第一拍；解碼失敗才退回 0 秒。
// 老師按「標記第一拍」、分享網址帶的第一拍、或老師按過早晚按鈕之後，都不會被自動偵測覆蓋。
function mp3AutoMark() {
  const a = mp3El();
  if (!a || !a.src || mp3.userMarked) return;
  mp3.offset = 0;
  mp3.markedTempo = state.groove.tempo;
  mp3.autoMarked = true;
  mp3.songStart = null;
  mp3.autoBase = 0;
  mp3.baseKind = "開頭";
  mp3.nudged = false;
  mp3.autoStartOffset = 0;
  const sync = $("mp3Sync");
  if (sync) sync.checked = true;
  $("mp3Info").textContent = "已自動對齊開頭，要更準可按標記第一拍";
  syncMp3Rate();
  paintMp3();
  mp3DetectStart(a.src);
}
// 回傳第一個明顯有聲的秒數；找不到就回 0。
function mp3FindSoundStart(buf) {
  const sr = buf.sampleRate;
  const n = buf.length;
  const chs = [];
  for (let c = 0; c < buf.numberOfChannels; c++) chs.push(buf.getChannelData(c));
  const win = Math.max(1, Math.round(sr * 0.005)); // 每 5 毫秒算一次音量
  const count = Math.ceil(n / win);
  const rms = new Float32Array(count);
  let peak = 0;
  for (let w = 0; w < count; w++) {
    const s0 = w * win, s1 = Math.min(n, s0 + win);
    let sum = 0;
    for (let i = s0; i < s1; i++) {
      let v = 0;
      for (let c = 0; c < chs.length; c++) v += Math.abs(chs[c][i]);
      v /= chs.length;
      sum += v * v;
    }
    rms[w] = Math.sqrt(sum / Math.max(1, s1 - s0));
    if (rms[w] > peak) peak = rms[w];
  }
  if (!(peak > 0)) return 0;
  // 門檻：整首最大音量的 5%；要連續 3 段（約 15 毫秒）都超過，避免把雜訊當開頭。
  const thr = Math.max(peak * 0.05, 1e-4);
  for (let w = 0; w < count; w++) {
    if (rms[w] < thr) continue;
    let ok = true;
    for (let k = 1; k < 3; k++) if (w + k < count && rms[w + k] < thr * 0.6) { ok = false; break; }
    if (!ok) continue;
    // 往回找到這一段聲音真正開始的地方（音量降到門檻兩成以下）
    let b = w;
    while (b > 0 && rms[b - 1] >= thr * 0.2) b--;
    return Math.max(0, (b * win) / sr);
  }
  return 0;
}
async function mp3DetectStart(src) {
  const seq = ++mp3.detectSeq;
  let start = 0;
  let ok = false;
  let ctx = null;
  try {
    let ab = null;
    if (mp3.localFile && /^blob:/.test(src)) ab = await mp3.localFile.arrayBuffer();
    else {
      const res = await fetch(src);
      if (res.ok) ab = await res.arrayBuffer();
    }
    if (ab) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      const buf = await new Promise((resolve, reject) => {
        const pr = ctx.decodeAudioData(ab, resolve, reject);
        if (pr && pr.then) pr.then(resolve, reject);
      });
      start = mp3FindSoundStart(buf);
      ok = true;
    }
  } catch (e) {
    ok = false;
  } finally {
    try { if (ctx && ctx.close) ctx.close(); } catch (e) { /* ignore */ }
  }
  if (seq !== mp3.detectSeq) return; // 已經換了另一首
  if (!mp3.autoMarked || mp3.userMarked || mp3.nudged) return; // 老師已自己標記或微調
  if (!ok) start = 0;
  // 偵測期間老師若已經用範圍跳轉等改了第一拍位置，就不覆蓋
  if (Math.abs(mp3.offset - (mp3.autoStartOffset || 0)) > 1e-6) return;
  mp3.offset = Math.max(0, start);
  mp3.autoBase = mp3.offset;
  mp3.baseKind = ok && start > 0.005 ? "自動找到的開頭" : "開頭";
  if (ok && start > 0.005) $("mp3Info").textContent = `已自動跳過開頭靜音，第一拍對在 ${mp3.offset.toFixed(2)} 秒；要更準可按標記第一拍`;
  paintMp3();
}
function mp3El() { return $("mp3Audio"); }
function mp3Ready() { const a = mp3El(); return a && a.src && $("mp3Sync") && $("mp3Sync").checked; }
function mp3Fmt(s) { const m = Math.floor(s / 60); const sec = (s % 60).toFixed(2).padStart(5, "0"); return `${m}:${sec}`; }
const MP3_NUDGE = 0.05; // 早晚按鈕每按一次移動 0.05 秒
function paintMp3Shift() {
  const out = $("mp3ShiftInfo");
  if (!out) return;
  if (!mp3El() || !mp3El().src || mp3.autoBase == null) { out.textContent = ""; return; }
  const d = mp3.offset - mp3.autoBase; // 正＝音樂比較早
  const ref = mp3.baseKind || "開頭";
  if (mp3.offset < -0.005) {
    // 2026-12-17k 第16條：負值＝鼓先開始，直接寫音樂比鼓晚幾秒
    out.textContent = `目前：音樂比鼓晚 ${(-mp3.offset).toFixed(2)} 秒（鼓先開始，音樂晚 ${(-mp3.offset).toFixed(2)} 秒才進來）`;
  } else if (Math.abs(d) < 0.005) out.textContent = mp3.offset < 0.005 ? `目前：音樂和鼓同時開始（第一拍在 0.00 秒）` : `目前：音樂和${ref}對齊（第一拍在 ${mp3.offset.toFixed(2)} 秒）`;
  else out.textContent = `目前：音樂比${ref}${d > 0 ? "早" : "晚"} ${Math.abs(d).toFixed(2)} 秒（第一拍在 ${mp3.offset.toFixed(2)} 秒）`;
}
function paintMp3() {
  const a = mp3El(); if (!a) return;
  $("mp3OffsetOut").textContent = `${mp3.offset.toFixed(2)} 秒`;
  paintMp3Shift();
  $("mp3TempoInfo").textContent = mp3.autoMarked ? `已自動對齊開頭，要更準可按標記第一拍（基準速度 ${mp3.markedTempo} BPM，調速會同步變速）` : (mp3.markedTempo ? `標記時速度 ${mp3.markedTempo} BPM，調速會同步變速` : "");
  if (a.duration) $("mp3Seek").value = String(Math.round((a.currentTime / a.duration) * 1000));
}
// ---- 2026-12-17k 第16條：「音樂晚一點」可以調到負值 ----
// offset 為負：鼓先開始，音樂等 |offset| 秒（以標記時的速度計）才從 0 秒開始播。
// 等待秒數依播放速度換算：音樂放快幾倍，等待就縮短成 |offset| 除以倍率，音樂進來的位置仍對在同一拍。
const MP3_NEG_LIMIT = -30; // 最多讓音樂比鼓晚 30 秒
let mp3DelayTimer = null;
let mp3LoopT0 = 0; // 這一次按下播放的時間
let mp3LoopCountIn = 0;
function mp3Rate() {
  const base = mp3.markedTempo || state.groove.tempo;
  return base ? state.groove.tempo / base : 1;
}
function mp3EffectiveOffset(g = state.groove) {
  const range = activeLoopRange(g);
  if (!range || range.from === 0) return mp3.offset;
  const base = mp3.markedTempo || g.tempo;
  const quarters = range.from * g.top * (4 / g.bottom);
  return mp3.offset + (quarters * 60) / base;
}
function mp3DelayMs() {
  const eff = mp3EffectiveOffset();
  if (!(eff < 0)) return 0;
  return (-eff / (mp3Rate() || 1)) * 1000;
}
function mp3CancelDelay() {
  if (mp3DelayTimer) clearTimeout(mp3DelayTimer);
  mp3DelayTimer = null;
}
// 從鼓的第一拍時間 loopStartMs 算起安排音樂：負值先停住，等時間到再從 0 秒播。
function mp3ScheduleFrom(loopStartMs, extraElapsedSec = 0) {
  const a = mp3El();
  if (!a || !mp3Ready()) return;
  mp3CancelDelay();
  const base = mp3.markedTempo || state.groove.tempo;
  const rate = state.groove.tempo / base;
  a.playbackRate = rate;
  a.preservesPitch = true;
  a.webkitPreservesPitch = true;
  const eff = mp3EffectiveOffset();
  if (eff < 0) {
    a.pause();
    const targetMs = loopStartMs + mp3DelayMs();
    const wait = targetMs - performance.now();
    if (wait <= 10) {
      const startAt = Math.max(0, (-wait / 1000) * rate);
      try { a.currentTime = startAt; } catch (e) { /* ignore */ }
      a.play().catch(() => {});
    } else {
      try { a.currentTime = 0; } catch (e) { /* ignore */ }
      mp3DelayTimer = setTimeout(() => {
        mp3DelayTimer = null;
        if (!transport.playing || !mp3Ready() || !(mp3EffectiveOffset() < 0)) return;
        try { a.currentTime = 0; } catch (e) { /* ignore */ }
        a.play().catch(() => {});
      }, wait);
    }
  } else {
    const targetSec = Math.max(0, eff + extraElapsedSec * rate);
    try { a.currentTime = targetSec; } catch (e) { /* ignore */ }
    a.play().catch(() => {});
  }
}
// 播放中按早晚按鈕：若還在預備拍或還在等音樂進來，照新的設定重排。
function mp3RescheduleIfWaiting() {
  if (!transport.playing || !mp3Ready()) return;
  const loopStart = mp3LoopT0 + mp3LoopCountIn * 1000;
  const beforeDrums = performance.now() < loopStart;
  if (mp3DelayTimer || beforeDrums) mp3ScheduleFrom(loopStart);
}
function stopMp3Sync() {
  mp3CancelDelay();
  const a = mp3El(); if (a) a.pause();
  if (mp3.timer) clearTimeout(mp3.timer); mp3.timer = null; mp3.lastSlot = -1;
}
function startMp3Sync() {
  if (!mp3Ready()) return;
  const countInSec = state.groove.countIn ? state.groove.top * (4 / state.groove.bottom) * 60 / state.groove.tempo : 0;
  mp3LoopT0 = performance.now();
  mp3LoopCountIn = countInSec;
  mp3CancelDelay();
  if (countInSec > 0) {
    const a0 = mp3El();
    if (mp3EffectiveOffset() < 0 && a0) { a0.pause(); try { a0.currentTime = 0; } catch (e) { /* ignore */ } }
    mp3.timer = setTimeout(() => mp3ScheduleFrom(mp3LoopT0 + countInSec * 1000), countInSec * 1000);
  } else mp3ScheduleFrom(mp3LoopT0);
  mp3.lastSlot = -1;
}
(function initMp3() {
  const file = $("mp3File"), a = mp3El();
  if (!file || !a) return;
  file.addEventListener("change", () => {
    const f = file.files && file.files[0]; if (!f) return;
    a.src = URL.createObjectURL(f);
    mp3.localFile = f;
    mp3.userMarked = false;
    mp3AutoMark();
    shareAudio.link = ""; shareAudio.src = "";
    a.addEventListener("loadedmetadata", () => {
      if (!mp3.autoMarked) $("mp3Info").textContent = `${f.name}（${mp3Fmt(a.duration)}）試聽找到第一小節第一拍，按標記`;
      paintMp3();
    }, { once: true });
  });
  a.addEventListener("timeupdate", paintMp3);
  $("mp3Preview").addEventListener("click", () => { if (a.paused) a.play().catch(() => {}); else a.pause(); });
  $("mp3Seek").addEventListener("input", (e) => { if (a.duration) a.currentTime = (Number(e.target.value) / 1000) * a.duration; });
  $("mp3Mark").addEventListener("click", () => {
    mp3.offset = a.currentTime || 0;
    mp3.markedTempo = state.groove.tempo;
    mp3.userMarked = true;
    mp3.autoMarked = false;
    // 沒有匯入範圍、或套用的是從第 1 小節開始的範圍時，這個標記就是整首第 1 小節第一拍
    mp3.songStart = !imp.song || Number(($("impFrom") || {}).value || 1) <= 1 ? mp3.offset : mp3.songStart;
    mp3.autoBase = mp3.offset;
    mp3.baseKind = "標記的第一拍";
    $("mp3Info").textContent = `第一拍已標記在 ${mp3Fmt(mp3.offset)}，按播放會從這裡同步`;
    paintMp3();
  });
  // 2026-12-16i：offset 是「鼓的第一拍響起時，音樂播到第幾秒」。offset 變大＝音樂從比較後面開始播＝音樂聽起來比較早。
  $("mp3Minus").addEventListener("click", () => { mp3.offset = Math.round((mp3.offset + MP3_NUDGE) * 100) / 100; mp3.nudged = true; paintMp3(); mp3RescheduleIfWaiting(); });
  $("mp3Plus").addEventListener("click", () => { mp3.offset = Math.max(MP3_NEG_LIMIT, Math.round((mp3.offset - MP3_NUDGE) * 100) / 100); mp3.nudged = true; paintMp3(); mp3RescheduleIfWaiting(); });
  // 2026-12-20Q1：循環回到開頭（整份譜或框選小節）改由 transport.onFrame 精準偵測並呼叫 mp3ScheduleFrom。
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
    if (clock) clock.textContent = mp3.offset > 0 ? `（${mp3Fmt(mp3.offset)}）` : mp3.offset < 0 ? `（音樂晚 ${(-mp3.offset).toFixed(2)} 秒）` : "";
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
  state.loopRange = null;
  state.editSel = null;
  commit(result.groove);
  impShowWarnings(result.warnings);
  const rangeText = result.from === result.to ? `第 ${result.from} 小節` : `第 ${result.from}–${result.to} 小節`;
  let jump = mp3JumpToRange(result.from, result.groove);
  if (mp3El() && mp3El().src && !mp3.userMarked && mp3.songStart == null) { mp3AutoMark(); jump = "已自動對齊開頭，要更準可按標記第一拍。"; }
  $("impInfo").textContent = `${imp.name}：已套用${rangeText}（共 ${result.total} 小節，${result.noteCount} 個鼓點）。${jump || "接著到 MP3 面板把原曲跳到這段的第一拍按標記，播放和循環就會直接從那個秒數開始。"}`;
  toast(`已匯入${rangeText}，共 ${result.noteCount} 個鼓點`);
}
// 2026-12-16：記住「整首第 1 小節第一拍」在 MP3 的位置，套用範圍時音樂跳到該段開頭。
function mp3JumpToRange(from, g) {
  const a = mp3El();
  if (!a || !a.src) return "";
  if (from <= 1) {
    if (mp3.songStart == null && mp3.markedTempo && !mp3.autoMarked) mp3.songStart = mp3.offset;
    return "";
  }
  if (mp3.songStart == null) return `這段從第 ${from} 小節開始：請把 MP3 跳到這段的第一拍按「在目前位置標記第一拍」。若先在整首第 1 小節第一拍按過標記，之後改範圍時音樂會自動跳過去。`;
  const tempo = (imp.song && imp.song.tempo) || mp3.markedTempo || g.tempo;
  const quarters = (from - 1) * g.top * (4 / g.bottom);
  mp3.offset = Math.max(0, mp3.songStart + (quarters * 60) / tempo);
  mp3.markedTempo = mp3.markedTempo || tempo;
  try { a.currentTime = mp3.offset; } catch { /* ignore */ }
  paintMp3();
  return `MP3 已跳到第 ${from} 小節開頭（${mp3Fmt(mp3.offset)}），依整首第 1 小節第一拍 ${mp3Fmt(mp3.songStart)} 和 ${tempo} BPM 推算，不準可用「音樂早一點／音樂晚一點」微調。`;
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
  $("impInfo").textContent = `${name}（${song.format}）已讀入。${total > M.MAX_MEASURES ? `整首共 ${total} 小節，超過工具上限 ${M.MAX_MEASURES} 小節，還沒套用。請在下面「只練這段」選起訖小節（最多 ${M.MAX_MEASURES} 小節，例如第 17 到 ${Math.min(total, 16 + M.MAX_MEASURES)} 小節），再按「套用選取段落」。` : ""}`;
  if (row) row.classList.toggle("need", total > M.MAX_MEASURES);
  if (total > M.MAX_MEASURES) {
    toast(`整首 ${total} 小節，超過上限 ${M.MAX_MEASURES} 小節，請選要練的範圍再套用`, 4000);
    if (row) row.scrollIntoView({ block: "center", behavior: "smooth" });
  }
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

// ---- 2026-12-16：一起匯入 MP3＋譜面（拖放或選檔自動匯入；「一起送出」當備用）----
(function initTogether() {
  const zone = $("togetherDrop");
  if (!zone) return;
  const pending = { mp3: null, xml: null };
  const isAudio = (f) => /^audio\//.test(f.type) || /\.(mp3|m4a|wav|aac|ogg|flac)$/i.test(f.name);
  const isScore = (f) => /\.(musicxml|xml|mxl|mid|midi)$/i.test(f.name);
  function paintPending() {
    const mn = $("tgMp3Name"), xn = $("tgXmlName"), btn = $("tgSend");
    mn.textContent = pending.mp3 ? `MP3：${pending.mp3.name}` : "MP3：尚未選";
    xn.textContent = pending.xml ? `譜面：${pending.xml.name}` : "譜面：尚未選";
    mn.classList.toggle("has", !!pending.mp3);
    xn.classList.toggle("has", !!pending.xml);
    const any = !!(pending.mp3 || pending.xml);
    btn.disabled = !any;
    btn.classList.toggle("ready", any);
  }
  function loadMp3(f) {
    const a = mp3El();
    if (!a) return false;
    a.src = URL.createObjectURL(f);
    mp3.localFile = f;
    mp3.offset = 0; mp3.markedTempo = 0; mp3.songStart = null;
    mp3.userMarked = false;
    mp3AutoMark();
    shareAudio.link = ""; shareAudio.src = "";
    a.addEventListener("loadedmetadata", () => {
      if (!mp3.autoMarked) $("mp3Info").textContent = `${f.name}（${mp3Fmt(a.duration)}）試聽找到第一小節第一拍，按標記`;
      paintMp3();
    }, { once: true });
    return true;
  }
  async function loadScore(f) {
    if (!window.DrumImport) throw new Error("匯入程式沒有載入");
    const lower = f.name.toLowerCase();
    let song;
    if (lower.endsWith(".mxl")) song = await window.DrumImport.parseMXL(await f.arrayBuffer());
    else if (lower.endsWith(".mid") || lower.endsWith(".midi")) song = window.DrumImport.parseMIDI(await f.arrayBuffer());
    else song = window.DrumImport.parseMusicXMLText(await f.text());
    impLoaded(song, f.name);
    return song;
  }
  async function send(auto) {
    const done = [];
    const failed = [];
    if (pending.mp3) {
      if (loadMp3(pending.mp3)) done.push(`MP3「${pending.mp3.name}」`); else failed.push("MP3");
    }
    if (pending.xml) {
      try { await loadScore(pending.xml); done.push(`譜面「${pending.xml.name}」`); }
      catch (err) { failed.push(`譜面讀不到：${err && err.message ? err.message : err}`); }
    }
    let msg = done.length ? `${auto ? "已自動匯入" : "已送出"}：${done.join("、")}。` : "";
    if (failed.length) msg += ` ${failed.join("；")}。請重新選檔後按「一起送出」。`;
    if (pending.xml && imp.song && imp.song.measures.length > M.MAX_MEASURES) msg += ``;
    else if (done.length && pending.xml && pending.mp3) msg += " 接著到 MP3 同步找到第一拍按標記。";
    $("tgStatus").textContent = msg || "請先拖入或選 MP3、MusicXML。";
    paintPending();
  }
  function take(files, auto = true) {
    const unknown = [];
    for (const f of files) {
      if (isScore(f)) pending.xml = f;
      else if (isAudio(f)) pending.mp3 = f;
      else unknown.push(f.name);
    }
    paintPending();
    if (unknown.length) $("tgStatus").textContent = `不認得的檔案：${unknown.join("、")}。請用 MP3 和 MusicXML／MXL／MIDI。`;
    if (auto && (pending.mp3 || pending.xml)) send(true);
  }
  ["dragenter", "dragover"].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.remove("over"); }));
  zone.addEventListener("drop", (e) => {
    const files = [...((e.dataTransfer && e.dataTransfer.files) || [])];
    if (files.length) take(files);
  });
  // 拖到頁面其他地方時，瀏覽器不要直接開啟檔案
  ["dragover", "drop"].forEach((t) => document.addEventListener(t, (e) => {
    if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) e.preventDefault();
  }));
  document.addEventListener("drop", (e) => {
    const files = [...((e.dataTransfer && e.dataTransfer.files) || [])];
    if (!files.length || zone.contains(e.target)) return;
    if (!files.some((f) => isScore(f) || isAudio(f))) return;
    const body = $("settingsBody");
    if (body && body.hidden) $("settingsToggle").click();
    take(files);
  });
  $("tgMp3").addEventListener("change", (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (f) take([f]); });
  $("tgXml").addEventListener("change", (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (f) take([f]); });
  $("tgSend").addEventListener("click", () => send(false));
  // 舊的兩個選檔鈕照舊自動匯入，順便把檔名顯示在一起匯入區
  const oldMp3 = $("mp3File"), oldXml = $("impFile");
  if (oldMp3) oldMp3.addEventListener("change", () => { const f = oldMp3.files && oldMp3.files[0]; if (f) { pending.mp3 = f; paintPending(); } });
  if (oldXml) oldXml.addEventListener("change", () => { const f = oldXml.files && oldXml.files[0]; if (f) { pending.xml = f; paintPending(); } });
  // 全部清除後，一起匯入區回到可以重新拖檔的狀態
  document.addEventListener("click", (e) => {
    const btn = e.target.closest && e.target.closest('[data-action="clear"]');
    if (!btn) return;
    pending.mp3 = null; pending.xml = null;
    paintPending();
    $("tgStatus").textContent = "已清除，回到 1 個空白小節。把 MP3 和 MusicXML 拖到上面的框，或按選檔，會自動匯入。";
    const body = $("settingsBody");
    if (body && body.hidden) $("settingsToggle").click();
  });
  paintPending();
})();

// ---- 2026-12-16b：分享網址帶音樂（公開 mp3 連結＋第一拍位置＋小節範圍）----
const shareAudio = { link: "", src: "" };
function hexEncode(text) {
  return [...new TextEncoder().encode(text)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function hexDecode(text) {
  try {
    if (text.length % 2) return "";
    const bytes = new Uint8Array(text.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16);
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}
function b64urlEncode(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(text) {
  try {
    const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return "";
  }
}
function driveFileId(text) {
  const s = String(text || "").trim();
  if (!/drive\.google\.com|docs\.google\.com|drive\.usercontent\.google\.com/.test(s)) return "";
  const m = s.match(/\/d\/([\w-]{10,})/) || s.match(/[?&]id=([\w-]{10,})/);
  return m ? m[1] : "";
}
function directAudioUrl(text) {
  const id = driveFileId(text);
  if (id) return `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
  return String(text || "").trim();
}
function shareAudioQuery() {
  if (!shareAudio.link) return "";
  // 節奏感主機的防護會擋掉網址參數裡的「https://」（回 406），所以連結改用十六進位寫入
  const bits = [`Mp3=${hexEncode(shareAudio.link)}`, `Mp3At=${(mp3.offset || 0).toFixed(2)}`];
  bits.push(`Mp3T=${mp3.markedTempo || state.groove.tempo}`);
  const from = Number(($("impFrom") || {}).value || 1);
  const to = Number(($("impTo") || {}).value || 0);
  if (imp.song && from >= 1 && to >= from) bits.push(`Mp3R=${from}-${to}`);
  return bits.join("&");
}
function withShareAudio(url) {
  const q = shareAudioQuery();
  if (!q) return url;
  return url + (url.includes("?") ? "&" : "?") + q;
}
function shareAudioStatus(text) {
  const el = $("mp3LinkInfo");
  if (el) el.textContent = text;
}
function loadLinkedMp3(link, { offset = 0, tempo = 0, auto = false } = {}) {
  const a = mp3El();
  if (!a || !link) return;
  const src = directAudioUrl(link);
  shareAudio.link = String(link).trim();
  shareAudio.src = src;
  mp3.localFile = null;
  mp3.detectSeq++;
  mp3.offset = Math.max(MP3_NEG_LIMIT, Number(offset) || 0); // 2026-12-17k：分享網址也保留負值
  mp3.autoBase = mp3.offset;
  mp3.baseKind = "分享網址的第一拍";
  mp3.nudged = false;
  mp3.markedTempo = Number(tempo) || 0;
  mp3.songStart = null;
  mp3.autoMarked = false;
  mp3.userMarked = true; // 2026-12-16i：分享網址帶的第一拍優先，之後套用範圍也不會被自動對齊蓋掉
  a.addEventListener("loadedmetadata", () => {
    $("mp3Info").textContent = `已載入分享的音樂（${mp3Fmt(a.duration)}），第一拍在 ${mp3Fmt(mp3.offset)}，按播放就會同步`;
    shareAudioStatus(`音樂連結：${shareAudio.link}`);
    syncMp3Rate();
    paintMp3();
    if (auto) {
      try { a.currentTime = mp3.offset; } catch { /* ignore */ }
      a.play().then(() => shareAudioStatus(`音樂連結：${shareAudio.link}（播放中）`)).catch(() => {
        shareAudioStatus(`音樂連結：${shareAudio.link}　瀏覽器擋住自動播放，按上面的播放鍵就會一起播音樂。`);
      });
    }
  }, { once: true });
  a.addEventListener("error", () => {
    const isDrive = !!driveFileId(link);
    shareAudioStatus(isDrive
      ? "這個 Google 雲端硬碟連結讀不到：雲端硬碟會擋掉別的網站直接播放。請改用放在本站的 mp3 網址，或直接拉入 MP3 檔（只在這台電腦聽）。"
      : "這個音樂連結讀不到，請確認連結可以直接打開 mp3，而且是公開的。");
  }, { once: true });
  a.src = src;
  a.load();
}
(function initShareAudio() {
  const panel = $("mp3Panel");
  if (!panel || !mp3El()) return;
  const row = document.createElement("div");
  row.id = "mp3LinkRow";
  row.className = "noprint";
  row.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:6px";
  row.innerHTML = `<b>音樂公開連結</b><input id="mp3Link" type="url" inputmode="url" placeholder="貼上公開的 mp3 網址" style="flex:1;min-width:200px" />
    <button type="button" id="mp3LinkLoad">載入連結</button>
    <span id="mp3LinkInfo">貼上公開 mp3 網址後按「載入連結」，按「分享」時音樂和第一拍會一起寫進分享網址。</span>`;
  panel.appendChild(row);
  $("mp3LinkLoad").addEventListener("click", () => {
    const v = $("mp3Link").value.trim();
    if (!v) { shareAudioStatus("請先貼上音樂連結。"); return; }
    if (!/^https?:\/\//i.test(v)) { shareAudioStatus("連結要以 https:// 開頭。"); return; }
    shareAudioStatus("讀取中…");
    loadLinkedMp3(v, { offset: mp3.offset, tempo: mp3.markedTempo });
  });
  // 本機拉入的 MP3 沒有公開連結，不能放進分享網址
  const file = $("mp3File");
  if (file) file.addEventListener("change", () => { shareAudio.link = ""; shareAudio.src = ""; });
  const params = new URLSearchParams(location.search);
  let link = params.get("Mp3");
  if (link && /^[0-9a-f]+$/i.test(link)) link = hexDecode(link) || link;
  else if (link && !/^https?:/i.test(link)) link = b64urlDecode(link) || link;
  if (link) {
    $("mp3Link").value = link;
    const body = $("settingsBody");
    loadLinkedMp3(link, { offset: params.get("Mp3At"), tempo: params.get("Mp3T"), auto: false });
    const range = params.get("Mp3R");
    if (range) shareAudioStatus(`音樂連結：${link}（老師選的範圍：第 ${range.replace("-", "–")} 小節）`);
    void body;
  }
})();

// ---- 2026-12-16e：老師自己上傳音樂給家長（傳到節奏感網站的「鼓譜工具音樂上傳」，分享網址自動帶這首音樂）----
(function initTeacherUpload() {
  const panel = $("togetherPanel");
  if (!panel || !mp3El()) return;
  const ENDPOINT = "https://musicdance.com.tw/wp-json/groove-audio/v1/upload";
  const CODE_KEY = "grooveUploadCode";
  const MAX_BYTES = 10 * 1024 * 1024;
  const box = document.createElement("div");
  box.id = "upBox";
  box.className = "noprint";
  box.innerHTML = `
    <div class="up-row">
      <button type="button" id="upBtn">上傳音樂給家長</button>
      <input id="upFile" type="file" accept=".mp3,audio/mpeg,audio/mp3" hidden />
      <span id="upName" class="tg-name">要上傳的 MP3：尚未選</span>
      <button type="button" id="upForget" hidden>忘記這台的上傳碼</button>
    </div>
    <div id="upAsk" class="up-ask" hidden>
      <span id="upAskText"></span>
      <button type="button" id="upAskYes">上傳</button>
      <button type="button" id="upAskNo">先不用</button>
    </div>
    <div id="upCodeRow" class="up-ask" hidden>
      <label>老師上傳碼 <input id="upCode" type="password" autocomplete="off" /></label>
      <button type="button" id="upCodeOk">確定並上傳</button>
      <button type="button" id="upCodeCancel">取消</button>
    </div>
    <progress id="upProgress" max="100" value="0" hidden></progress>
    <p id="upStatus" class="tg-status">把 MP3 拖進上面的框或按「選 MP3」，匯入後可以按「上傳音樂給家長」；上傳成功後，按「分享」複製的網址就會帶著這首音樂，家長打開就能聽。</p>`;
  panel.appendChild(box);
  const up = { file: null, busy: false, askAfter: false };
  const status = (t) => { $("upStatus").textContent = t; };
  const isMp3 = (f) => /\.mp3$/i.test(f.name) || /^audio\/(mpeg|mp3)$/i.test(f.type || "");
  function paintName() {
    const n = $("upName");
    n.textContent = up.file ? `要上傳的 MP3：${up.file.name}（${(up.file.size / 1024 / 1024).toFixed(1)} MB）` : "要上傳的 MP3：尚未選";
    n.classList.toggle("has", !!up.file);
  }
  function getCode() { try { return localStorage.getItem(CODE_KEY) || ""; } catch { return ""; } }
  function setCode(c) { try { if (c) localStorage.setItem(CODE_KEY, c); else localStorage.removeItem(CODE_KEY); } catch { /* private mode */ } $("upForget").hidden = !c; }
  $("upForget").hidden = !getCode();

  function remember(f, ask) {
    if (!f) return;
    up.file = f;
    paintName();
    if (!isMp3(f)) {
      $("upAsk").hidden = true;
      status("這個音檔不是 mp3，只能在這台電腦聽，不能上傳給家長。請改用 mp3。");
      return;
    }
    // 2026-12-16i：不再跳出另一個「上傳」詢問列，畫面上只留一個「上傳音樂給家長」按鈕。
    $("upAsk").hidden = true;
    if (ask) status(`已匯入「${f.name}」。要讓家長打開分享網址就聽到音樂，按「上傳音樂給家長」。`);
  }
  // 記住老師最後匯入的音檔（一起匯入區、舊的「整首 MP3 拉入」、拖放）
  const audioLike = (f) => /^audio\//.test(f.type) || /\.(mp3|m4a|wav|aac|ogg|flac)$/i.test(f.name);
  ["tgMp3", "mp3File"].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener("change", () => { const f = el.files && el.files[0]; if (f) remember(f, true); }, true);
  });
  document.addEventListener("drop", (e) => {
    const files = [...((e.dataTransfer && e.dataTransfer.files) || [])];
    const f = files.find(audioLike);
    if (f) remember(f, true);
  }, true);
  $("upFile").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!f) return;
    remember(f, false);
    if (isMp3(f)) startUpload();
  });

  $("upBtn").addEventListener("click", () => {
    if (up.busy) return;
    $("upAsk").hidden = true;
    if (!up.file) { status("還沒有 MP3。請先按上面的「選 MP3」或把 MP3 拖進框裡，再按「上傳音樂給家長」。"); return; }
    startUpload();
  });
  $("upAskYes").addEventListener("click", () => { $("upAsk").hidden = true; startUpload(); });
  $("upAskNo").addEventListener("click", () => { $("upAsk").hidden = true; status("沒有上傳。這首 MP3 只在這台電腦聽得到；之後要給家長聽，按「上傳音樂給家長」。"); });
  $("upCodeOk").addEventListener("click", () => {
    const c = $("upCode").value.trim();
    if (!c) { status("請輸入老師上傳碼。"); return; }
    setCode(c);
    $("upCode").value = "";
    $("upCodeRow").hidden = true;
    startUpload();
  });
  $("upCode").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("upCodeOk").click(); } });
  $("upCodeCancel").addEventListener("click", () => { $("upCodeRow").hidden = true; status("已取消上傳。"); });
  $("upForget").addEventListener("click", () => { setCode(""); status("已忘記這台的上傳碼，下次上傳會再請你輸入。"); });

  function startUpload() {
    if (up.busy) return;
    const f = up.file;
    if (!f) { status("還沒有 MP3。請先按上面的「選 MP3」或把 MP3 拖進框裡，再按「上傳音樂給家長」。"); return; }
    if (!isMp3(f)) { status("只能上傳 mp3 音樂檔。"); return; }
    if (f.size > MAX_BYTES) { status("這個 mp3 超過 10 MB，不能上傳。請先把 mp3 壓小一點。"); return; }
    const code = getCode();
    if (!code) {
      $("upCodeRow").hidden = false;
      status("第一次上傳請輸入老師上傳碼，這台之後會記住。");
      $("upCode").focus();
      return;
    }
    send(f, code);
  }

  function send(f, code) {
    up.busy = true;
    $("upBtn").disabled = true;
    const prog = $("upProgress");
    prog.hidden = false; prog.value = 0;
    status("上傳中… 0%");
    const fd = new FormData();
    fd.append("code", code);
    fd.append("file", f, /\.mp3$/i.test(f.name) ? f.name : `${f.name}.mp3`);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", ENDPOINT);
    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable) { const p = Math.round((e.loaded / e.total) * 100); prog.value = p; status(`上傳中… ${p}%`); }
    });
    const finish = () => { up.busy = false; $("upBtn").disabled = false; prog.hidden = true; };
    xhr.addEventListener("load", () => {
      finish();
      let j = null;
      try { j = JSON.parse(xhr.responseText); } catch { j = null; }
      if (xhr.status === 200 && j && j.ok && j.url) { onUploaded(f, j.url); return; }
      if (xhr.status === 403) {
        setCode("");
        $("upCodeRow").hidden = false;
        status("上傳碼不對，請重新輸入老師上傳碼。");
        $("upCode").focus();
        return;
      }
      status((j && j.message) || `上傳失敗（${xhr.status}），請稍後再試。`);
    });
    xhr.addEventListener("error", () => { finish(); status("上傳失敗：連不上上傳服務，請檢查網路後再試。"); });
    xhr.addEventListener("abort", () => { finish(); status("上傳已取消。"); });
    xhr.send(fd);
  }

  function onUploaded(f, url) {
    const a = mp3El();
    shareAudio.link = url;
    shareAudio.src = url;
    if ($("mp3Link")) $("mp3Link").value = url;
    // 若這首還沒在頁面上播放（例如另外選檔上傳），載入它；已載入的就保留老師標好的第一拍
    const loadedName = ($("mp3Info").textContent || "");
    if (!a.src || (loadedName.indexOf(f.name) < 0 && !/^blob:/.test(a.src))) {
      a.src = URL.createObjectURL(f);
      mp3.userMarked = false;
      mp3AutoMark();
    }
    shareAudioStatus(`音樂連結：${url}（已上傳）`);
    status(`上傳成功：「${f.name}」已成為這份譜的音樂。按「分享」複製網址給家長，家長打開就能聽到這首音樂。`);
    $("upName").classList.add("has");
  }
})();

// ---- 2026-12-16f：超過 32 小節時，在一起匯入拖放區裡直接問「要練第幾到第幾小節？」，預設 1–32 先套用，改數字自動套用 ----
(function initRangeAsk() {
  const drop = $("togetherDrop");
  if (!drop || !$("impFrom") || !$("impTo")) return;
  const MAXM = M.MAX_MEASURES;
  const box = document.createElement("div");
  box.id = "rangeAsk";
  box.className = "noprint";
  box.hidden = true;
  box.innerHTML = '<p id="rangeAskQ"></p>'
    + '<div class="range-ask-row"><label>第 <input id="tgFrom" type="number" inputmode="numeric" min="1" value="1" aria-label="起始小節" /> 小節</label>'
    + '<span class="range-ask-to">到</span>'
    + '<label>第 <input id="tgTo" type="number" inputmode="numeric" min="1" value="32" aria-label="結束小節" /> 小節</label></div>'
    + '<p id="rangeAskInfo" aria-live="polite"></p>';
  drop.appendChild(box);
  ["click", "keydown", "mousedown", "touchstart"].forEach((t) => box.addEventListener(t, (e) => e.stopPropagation()));
  let timer = null;
  let applied = { from: 1, to: MAXM };
  const total = () => (imp.song ? imp.song.measures.length : 0);
  const over = () => total() > MAXM;
  const info = (t) => { $("rangeAskInfo").textContent = t; };

  function show() {
    const n = total();
    $("rangeAskQ").textContent = "這首有 " + n + " 小節，要練第幾到第幾小節？";
    $("tgFrom").max = n; $("tgTo").max = n;
    $("tgFrom").value = 1; $("tgTo").value = Math.min(n, MAXM);
    box.hidden = false;
    box.classList.remove("flash"); void box.offsetWidth; box.classList.add("flash");
    applyNow(true);
    setTimeout(() => {
      box.scrollIntoView({ block: "center", behavior: "smooth" });
      try { $("tgFrom").focus({ preventScroll: true }); $("tgFrom").select(); } catch { /* ignore */ }
    }, 80);
  }
  function hide() {
    clearTimeout(timer); timer = null;
    box.hidden = true;
    box.classList.remove("flash");
  }
  function cleanStatus() {
    const ii = $("impInfo");
    if (ii && over() && /請在下面/.test(ii.textContent)) {
      ii.textContent = imp.name + "（" + (imp.song.format || "") + "）已讀入。這首有 " + total() + " 小節，請在「一起匯入」框裡選要練的小節。";
    }
  }

  function applyNow(first) {
    if (!over()) return;
    const n = total();
    let from = Math.round(Number($("tgFrom").value) || 1);
    let to = Math.round(Number($("tgTo").value) || from);
    let note = "";
    from = Math.max(1, Math.min(n, from));
    if (to < from) { to = from; }
    to = Math.min(n, to);
    if (to - from + 1 > MAXM) {
      // 哪一欄剛改，就以那一欄為準夾住另一欄
      if (changed === "from") to = from + MAXM - 1;
      else from = Math.max(1, to - MAXM + 1);
      to = Math.min(n, to);
      note = "一次最多 " + MAXM + " 小節，已自動調整成第 " + from + "–" + to + " 小節。";
    }
    $("tgFrom").value = from; $("tgTo").value = to;
    $("impFrom").value = from; $("impTo").value = to;
    $("impRangeRow").hidden = false;
    impApplyRange();
    applied = { from, to };
    $("impFrom").value = from; $("impTo").value = to;
    const jump = mp3.songStart != null && from > 1 ? "，MP3 已跳到第 " + from + " 小節開頭" : "";
    info((first ? "已先套用" : "已套用") + "第 " + from + "–" + to + " 小節" + jump + "。改上面的數字就會自動換段落。" + (note ? " " + note : ""));
    cleanStatus();
  }
  let changed = "to";
  function schedule(which) {
    changed = which;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; applyNow(false); }, 600);
  }
  $("tgFrom").addEventListener("input", () => schedule("from"));
  $("tgTo").addEventListener("input", () => schedule("to"));
  ["tgFrom", "tgTo"].forEach((id) => $(id).addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); clearTimeout(timer); timer = null; applyNow(false); }
  }));
  ["tgFrom", "tgTo"].forEach((id) => $(id).addEventListener("change", () => { clearTimeout(timer); timer = null; changed = id === "tgFrom" ? "from" : "to"; applyNow(false); }));

  // 設定區原本那一行保留並同步：在那邊改了或按了套用，一起匯入框裡的數字跟著更新
  const syncFromSettings = () => {
    if (box.hidden) return;
    setTimeout(() => {
      $("tgFrom").value = $("impFrom").value;
      $("tgTo").value = $("impTo").value;
      applied = { from: Number($("impFrom").value), to: Number($("impTo").value) };
      info("已套用第 " + applied.from + "–" + applied.to + " 小節。改上面的數字就會自動換段落。");
    }, 0);
  };
  if ($("impApply")) $("impApply").addEventListener("click", syncFromSettings);

  const loaded0 = impLoaded;
  impLoaded = function () {
    const r = loaded0.apply(this, arguments);
    if (over()) { show(); cleanStatus(); } else hide();
    return r;
  };
  document.addEventListener("click", (e) => {
    const btn = e.target.closest && e.target.closest('[data-action="clear"]');
    if (btn) hide();
  });
})();


// ---- 2026-12-20Q1：框選小節重複播放（點或拖選譜面小節，連動音樂、速度與 Auto Speed Up）----
// 20261222R16：播放一律循環。有框選一段（拖曳框選多格，或點「第N小節」標籤整小節選取）就循環該段涵蓋的小節；
// 沒框選、取消框選、或只單點一顆音符／休止符（游標）就循環整首。
function selectionLoopRange(g = state.groove) {
  if (!state.editSel || !g || !g.measures) return null;
  const sel = activeEditSel(g);
  if (!sel) return null;
  if (sel.a === sel.b) return null;
  const barTicks = g.top * EDIT_TPB;
  const from = Math.max(0, Math.floor(sel.start / barTicks));
  const to = Math.min(g.measures - 1, Math.floor(Math.max(sel.start, sel.end - 1) / barTicks));
  return { from, to: Math.max(from, to) };
}

function activeLoopRange(g = state.groove) {
  return selectionLoopRange(g);
}

function clampLoopRange() {
  if (!state.loopRange) return;
  const maxM = Math.max(0, (state.groove && state.groove.measures ? state.groove.measures : 1) - 1);
  if (state.loopRange.from > maxM || state.loopRange.to > maxM) {
    state.loopRange = null;
  }
}

function formatPlayMeta(g, tempo = g.tempo) {
  const range = activeLoopRange(g);
  const count = range ? range.to - range.from + 1 : g.measures;
  const quarters = count * g.top * (4 / g.bottom);
  const seconds = (quarters * 60) / tempo;
  if (range) {
    const label = range.from === range.to ? `第 ${range.from + 1} 小節` : `第 ${range.from + 1}–${range.to + 1} 小節`;
    return `重複 ${label}（${count} 小節）· ${seconds.toFixed(1)}s`;
  }
  return `${g.measures} bar${g.measures > 1 ? "s" : ""} · ${seconds.toFixed(1)}s`;
}

// 20261222R16：目前框選（editSel）涵蓋的小節範圍
function loopRangeFromEditSel() {
  const g = state.groove;
  const sel = activeEditSel(g);
  if (!sel || !g) return null;
  const barTicks = g.top * EDIT_TPB;
  const from = Math.floor(sel.start / barTicks);
  const to = Math.floor(Math.max(sel.start, sel.end - 1) / barTicks);
  return { from: Math.max(0, from), to: Math.min(g.measures - 1, Math.max(from, to)) };
}

// 20261222R16：若循環區間原本就是跟著框選走，框選改變時循環區間也跟著改
let loopFollowsSel = false;
let loopPickAnchor = null;
function syncLoopWithEditSel() {
  if (!loopFollowsSel || !transport.looping) return;
  const selRange = loopRangeFromEditSel();
  if (!selRange) return;
  const cur = activeLoopRange();
  if (cur && cur.from === selRange.from && cur.to === selRange.to) return;
  setLoopRange(selRange, { silent: true });
}

function paintLoopRangeBar() {
  const bar = $("loopRangeBar");
  if (!bar) return;
  const g = state.groove;
  const range = activeLoopRange(g);
  const sel = activeEditSel(g);
  const clip = state.clipboard;
  const isEdit = true;
  let parts = [];
  if (sel) {
    const instTag = state.editSel && state.editSel.inst ? "・" + (state.editSel.drumLabel || drumInstLabel(state.editSel.inst)) : "";
    const cur = sel.a === sel.b && state.editSel ? state.editSel.cursor : null;
    if (sel.a === sel.b && state.editSel && state.editSel.rest) {
      parts.push('<span class="staff-sel-pill">已選：' + formatEditSelLabel(g, sel) + "・休止符" + (cur ? "（按 Enter 輸入" + cur.label + "）" : "") + "</span>");
    } else if (cur) parts.push('<span class="staff-sel-pill">游標：' + formatEditSelLabel(g, sel) + "・" + cur.label + "（按 Enter 輸入）</span>");
    else parts.push('<span class="staff-sel-pill">已選：' + formatEditSelLabel(g, sel) + instTag + "</span>");
    parts.push(
      '<span class="staff-gp-tools" role="group" aria-label="五線譜音符編輯">'
      + '<button type="button" class="staff-act-btn gp-btn" data-action="sel-finer" title="音符時值變細（鍵盤 +）" aria-label="時值變細（加號）">＋</button>'
      + '<button type="button" class="staff-act-btn gp-btn" data-action="sel-wider" title="音符時值變寬（鍵盤 -）" aria-label="時值變寬（減號）">－</button>'
      + '<button type="button" class="staff-act-btn gp-btn" data-action="sel-dot" title="加上或取消附點（鍵盤 .）" aria-label="附點">附點</button>'
      + '<button type="button" class="staff-act-btn gp-btn" data-action="sel-rest" title="變成休止符（鍵盤 R）" aria-label="休止符">休止</button>'
      + '<button type="button" class="staff-act-btn" data-action="clip-copy" title="複製（Ctrl+C）">複製</button>'
      + '<button type="button" class="staff-act-btn" data-action="clip-cut" title="剪下（Ctrl+X）">剪下</button>'
      + '<button type="button" class="staff-act-btn' + (clip ? " primary" : "") + '" data-action="clip-paste"' + (clip ? "" : " disabled") + ' title="從所選起點覆蓋貼上（Ctrl+V）">貼上</button>'
      + '<button type="button" class="staff-act-btn ghost" data-action="clip-clear" title="取消選取（Esc）">取消</button>'
      + "</span>"
    );
  } else if (clip) {
    parts.push('<span class="loop-range-hint">已複製 ' + clipLenLabel(clip) + "，點音符或拖曳選位置即可貼上</span>");
  }
  bar.innerHTML = parts.join("");
}

function paintLoopRangeHighlights(previewRange = null) {
  const active = activeLoopRange();
  const key = active ? active.from + "-" + active.to : "";
  if (key !== lastSelLoopKey) {
    lastSelLoopKey = key;
    if (transport.playing) {
      setTimeout(() => {
        if (!transport.playing) return;
        transport.retime({ restart: true });
        if (typeof mp3Ready === "function" && mp3Ready()) {
          mp3.lastSlot = -1;
          mp3LoopT0 = performance.now() + 30;
          mp3LoopCountIn = 0;
          mp3ScheduleFrom(mp3LoopT0);
        }
        const pm = $("playMeta");
        if (pm) pm.textContent = formatPlayMeta(state.groove);
      }, 0);
    }
  }
  const prev = previewRange
    ? { from: Math.min(previewRange.from, previewRange.to), to: Math.max(previewRange.from, previewRange.to) }
    : null;
  document.querySelectorAll("#sheet svg .loop-bar-highlight").forEach((rect) => {
    const m = Number(rect.dataset.loopM);
    const isPrev = !!(prev && m >= prev.from && m <= prev.to);
    const isSel = !prev && !!(active && m >= active.from && m <= active.to);
    rect.classList.toggle("preview", isPrev);
    rect.classList.toggle("selected", isSel);
  });
  document.querySelectorAll("#grid .measure").forEach((el, idx) => {
    const on = !!(active && idx >= active.from && idx <= active.to);
    el.classList.toggle("in-loop-range", on);
  });
  paintStaffEditSelection();
  paintLoopRangeBar();
}

function paintLoopRangeUI() {
  paintLoopRangeBar();
  paintLoopRangeHighlights();
}

function setLoopRange(range, { silent = false } = {}) {
  const g = state.groove;
  if (!range || !g || !g.measures) {
    state.loopRange = null;
  } else {
    const a = Math.max(0, Math.min(g.measures - 1, Number(range.from)));
    const b = Math.max(0, Math.min(g.measures - 1, Number(range.to)));
    state.loopRange = { from: Math.min(a, b), to: Math.max(a, b) };
    if (!transport.looping) transport.looping = true;
  }
  paintChrome();
  paintLoopRangeUI();
  if (transport.playing) {
    transport.retime({ restart: true });
    if (typeof mp3Ready === "function" && mp3Ready()) {
      mp3.lastSlot = -1;
      mp3LoopT0 = performance.now() + 30;
      mp3LoopCountIn = 0;
      mp3ScheduleFrom(mp3LoopT0);
    }
  }
  // 20261222R16：依使用者要求不再跳出文字提醒，循環區間靠譜面上的框選標示
  void silent;
}



document.addEventListener("change", (e) => {
  const t = e.target;
  if (!t || !t.dataset || !t.dataset.loopSel) return;
  const bar = $("loopRangeBar");
  const f = bar && bar.querySelector('select[data-loop-sel="from"]');
  const to = bar && bar.querySelector('select[data-loop-sel="to"]');
  if (!f || !to) return;
  loopFollowsSel = false;
  loopPickAnchor = null;
  transport.looping = true;
  setLoopRange({ from: Number(f.value), to: Number(to.value) }, { silent: true });
});

function buildMeasureCellsOnStaff(svg, wrap, g, m, x1, x2) {
  const barTicks = g.top * EDIT_TPB;
  const mStart = m * barTicks;
  const mEnd = mStart + barTicks;
  const barWhole = g.top / g.bottom;
  const cells = [];
  for (let b = 0; b < g.top; b++) {
    const gb = m * g.top + b;
    const n = M.cellsPerBeatAt(g, gb);
    const step = EDIT_TPB / n;
    for (let c = 0; c < n; c++) {
      const tick = gb * EDIT_TPB + c * step;
      cells.push({ tick, endTick: tick + step, step, gb, c, m });
    }
  }
  if (!cells.length) return [];

  const els = [...wrap.querySelectorAll("g.abcjs-note, g.abcjs-rest")].filter((e) => {
    if (e.classList.contains("abcjs-grace")) return false;
    const mm = /abcjs-mm(\d+)/.exec(e.getAttribute("class") || "");
    return mm && Number(mm[1]) === m;
  });

  const voices = new Map();
  for (const e of els) {
    const v = ((e.getAttribute("class") || "").match(/abcjs-v(\d+)/) || [0, "0"])[1];
    if (!voices.has(v)) voices.set(v, []);
    voices.get(v).push(e);
  }
  let lists = [...voices.values()];
  if (lists.length > 1) {
    const real = lists.filter(
      (l) => !(l.length === 1 && (pcDur(l[0]) || 0) >= barWhole - 1e-6 && l[0].classList.contains("abcjs-rest"))
    );
    if (real.length) lists = real;
  }

  // 空小節只有一個置中的全休止符時，直接平均切分整個小節寬度
  const onlyWholeRest =
    lists.length === 1 &&
    lists[0].length === 1 &&
    lists[0][0].classList.contains("abcjs-rest") &&
    (pcDur(lists[0][0]) || 0) >= barWhole - 1e-6;

  const anchorMap = new Map();
  if (!onlyWholeRest) {
    for (const l of lists) {
      let sumD = 0;
      for (const e of l) {
        const d = pcDur(e);
        if (d != null) sumD += d;
      }
      const denom = sumD > 0 && Math.abs(sumD - barWhole) > 0.01 ? sumD : barWhole;
      let t = 0;
      for (const e of l) {
        const d = pcDur(e);
        if (d == null) continue;
        const head = e.querySelector(".abcjs-notehead, .abcjs-rest") || e;
        const bx = svgBoxOf(svg, head);
        if (bx && bx.w > 0) {
          const tick = Math.max(mStart, Math.min(mEnd - 1, mStart + Math.round((t / denom) * barTicks)));
          const prev = anchorMap.get(tick);
          if (!prev) {
            anchorMap.set(tick, { tick, xL: bx.x, xR: bx.x + bx.w });
          } else {
            prev.xL = Math.min(prev.xL, bx.x);
            prev.xR = Math.max(prev.xR, bx.x + bx.w);
          }
        }
        t += d;
      }
    }
  }

  const anchors = [...anchorMap.values()].sort((a, b) => a.tick - b.tick);
  const cLeft = anchors.length && anchors[0].tick === mStart
    ? Math.max(x1 + 1, anchors[0].xL - 3)
    : x1 + 4;
  const cRight = Math.max(cLeft + 8, x2 - 2);

  const pts = [{ tick: mStart, x: cLeft }];
  let lastX = cLeft;
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    if (a.tick <= mStart) continue;
    const prevA = i > 0 ? anchors[i - 1] : null;
    let bx = prevA && a.xL - prevA.xR < 6 ? (prevA.xR + a.xL) / 2 : a.xL - 3;
    bx = Math.min(bx, a.xL - 1);
    bx = Math.max(lastX + 1, Math.min(cRight - 1, bx));
    pts.push({ tick: a.tick, x: bx });
    lastX = bx;
  }
  pts.push({ tick: mEnd, x: Math.max(lastX + 1, cRight) });

  const tickToX = (tick) => {
    if (tick <= pts[0].tick) return pts[0].x;
    const last = pts[pts.length - 1];
    if (tick >= last.tick) return last.x;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      if (tick >= p0.tick && tick <= p1.tick) {
        const span = p1.tick - p0.tick || 1;
        return p0.x + ((tick - p0.tick) / span) * (p1.x - p0.x);
      }
    }
    return last.x;
  };

  return cells.map((cell) => ({
    ...cell,
    x1: tickToX(cell.tick),
    x2: tickToX(cell.endTick),
  }));
}


// 2026-12-21R11：讀出每個小節 abcjs 實際畫的音符／休止符與其 tick、位置與聲部
// 20261222R15：把某小節某聲部畫出來的元素，依順序對應回模型裡的真實起點 tick。
// 前面的音符／休止符加長超出時，ABC 累計時間會往右推，不能用它算 tick。
function modelTicksForVoice(wrap, g, m, v, list) {
  const voice = g.split ? (v === "1" ? "feet" : "hands") : "all";
  let tl = null;
  try { tl = M.measureEventTimeline(g, m, voice); } catch (err) { tl = null; }
  if (!tl || tl.length !== list.length) return null;
  const mStart = m * g.top * EDIT_TPB;
  return tl.map((e) => mStart + Math.round(e.t));
}

function collectMeasureEvents(svg, wrap, g, m) {
  const barTicks = g.top * EDIT_TPB;
  const mStart = m * barTicks;
  const barWhole = g.top / g.bottom;
  const els = [...wrap.querySelectorAll("g.abcjs-note, g.abcjs-rest")].filter((e) => {
    if (e.classList.contains("abcjs-grace")) return false;
    const mm = /abcjs-mm(\d+)/.exec(e.getAttribute("class") || "");
    return mm && Number(mm[1]) === m;
  });
  const voices = new Map();
  for (const e of els) {
    const v = ((e.getAttribute("class") || "").match(/abcjs-v(\d+)/) || [0, "0"])[1];
    if (!voices.has(v)) voices.set(v, []);
    voices.get(v).push(e);
  }
  const out = [];
  for (const [v, list] of voices) {
    let sumD = 0;
    for (const e of list) { const d = pcDur(e); if (d != null) sumD += d; }
    let t = 0;
    const modelTicks = modelTicksForVoice(wrap, g, m, v, list.filter((e) => pcDur(e) != null));
    let mi = 0;
    for (const e of list) {
      const d = pcDur(e);
      if (d == null) continue;
      const mt = modelTicks ? modelTicks[mi] : null; mi++;
      const isRest = e.classList.contains("abcjs-rest");
      const wholeRest = isRest && d >= barWhole - 1e-6;
      const heads = isRest ? [e.querySelector(".abcjs-rest") || e] : [...e.querySelectorAll(".abcjs-notehead")];
      let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity;
      for (const h of heads) {
        let b;
        try { b = svgBoxOf(svg, h); } catch (err) { b = null; }
        if (!b || b.w <= 0) continue;
        x1 = Math.min(x1, b.x); x2 = Math.max(x2, b.x + b.w);
        y1 = Math.min(y1, b.y); y2 = Math.max(y2, b.y + b.h);
      }
      if (Number.isFinite(x1)) {
        const tick = mt != null ? mt : mStart + Math.round((t / barWhole) * barTicks);
        const dn0 = isRest ? "" : ((e.querySelector(".abcjs-notehead") || e).getAttribute("data-name") || "");
        out.push({ tick, voice: g.split ? (v === "1" ? "feet" : "hands") : "all", rest: isRest, wholeRest, dataName: dn0, inst: dn0 ? instFromAbcPitch(dn0) : null, x1, x2, y1, y2, cx: (x1 + x2) / 2 });
      }
      t += d;
    }
  }
  return out;
}

function rowMeasureEvents(row, g, m) {
  if (!row.eventsCache) row.eventsCache = new Map();
  if (!row.eventsCache.has(m)) {
    const wrap = row.wrap;
    row.eventsCache.set(m, wrap ? collectMeasureEvents(row.svg, wrap, g, m) : []);
  }
  return row.eventsCache.get(m);
}

function clientXOfSvg(svg, x) {
  const ctm = svg.getScreenCTM();
  const p = svg.createSVGPoint();
  p.x = x; p.y = 0;
  return p.matrixTransform(ctm).x;
}

function paintStaffEditSelection(previewSel = null) {
  document.querySelectorAll("#sheet svg .staff-sel-hl-layer").forEach((el) => el.remove());
  const g = state.groove;
  if (!g || !staffRows.length) return;
  let sel = null;
  if (previewSel) {
    const total = editTotalTicks(g);
    const lo = Math.max(0, Math.min(total - 1, Math.min(previewSel.a, previewSel.b)));
    const hi = Math.max(0, Math.min(total - 1, Math.max(previewSel.a, previewSel.b)));
    const cLo = editCellAt(lo, g);
    const cHi = editCellAt(hi, g);
    sel = { a: cLo.tick, b: cHi.tick, start: cLo.tick, end: Math.min(total, cHi.tick + cHi.step) };
  } else {
    sel = activeEditSel(g);
  }
  if (!sel) return;

  for (const row of staffRows) {
    if (!row.svg || !row.svg.isConnected) continue;
    const picked = row.cells.filter((c) => c.endTick > sel.start && c.tick < sel.end);
    if (!picked.length) continue;
    let x1 = picked[0].x1;
    let x2 = Math.max(x1 + 4, picked[picked.length - 1].x2);
    let yTop = row.y;
    let yBot = row.y + row.h;
    const single = sel.a === sel.b && !previewSel;
    const voice = single && g.split && state.editSel ? state.editSel.voice || null : null;
    if (single) {
      const m = picked[0].m;
      const evs = rowMeasureEvents(row, g, m).filter((e) => !e.wholeRest);
      // 20261222R15：休止符起點可能不在格子上，直接用選取的實際 tick
      const tick = state.editSel && state.editSel.rest ? sel.start : picked[0].tick;
      let here = evs.filter((e) => e.tick === tick && (!voice || e.voice === voice || e.voice === "all"));
      const notesHere = here.filter((e) => !e.rest);
      if (state.editSel && state.editSel.rest) {
        const restsHere = here.filter((e) => e.rest);
        if (restsHere.length) here = restsHere;
        else {
          // 20261222R15：空白小節置中的全休止符也要讓藍框對準休止符本身，不能落在小節左邊的第一格
          const wholeHere = rowMeasureEvents(row, g, m).filter((e) => e.wholeRest && (!voice || e.voice === voice || e.voice === "all"));
          if (wholeHere.length) here = wholeHere;
        }
      } else if (notesHere.length) here = notesHere;
      if (here.length) {
        x1 = Math.min(...here.map((e) => e.x1)) - 3;
        x2 = Math.max(...here.map((e) => e.x2)) + 3;
        if (voice) {
          yTop = Math.min(...here.map((e) => e.y1)) - 5;
          yBot = Math.max(...here.map((e) => e.y2)) + 5;
        }
      } else {
        // 沒有音符／休止符的空格：在前後兩個實際事件的中心之間內插
        const pool = evs.filter((e) => !voice || e.voice === voice || e.voice === "all");
        const before = pool.filter((e) => e.tick < tick).sort((a, b) => b.tick - a.tick)[0];
        const after = pool.filter((e) => e.tick > tick).sort((a, b) => a.tick - b.tick)[0];
        const mRect = (row.measures || []).find((r) => r.m === m);
        let cx;
        if (before && after) cx = before.cx + ((tick - before.tick) / (after.tick - before.tick)) * (after.cx - before.cx);
        else if (before && mRect) cx = before.cx + ((tick - before.tick) / Math.max(1, (m + 1) * g.top * EDIT_TPB - before.tick)) * (mRect.x2 - before.cx);
        else if (after && mRect) cx = mRect.x1 + ((tick - m * g.top * EDIT_TPB) / Math.max(1, after.tick - m * g.top * EDIT_TPB)) * (after.cx - mRect.x1);
        if (cx != null) {
          const w = Math.max(6, picked[0].x2 - picked[0].x1);
          x1 = cx - w / 2;
          x2 = cx + w / 2;
        }
      }
    } else {
      // 範圍選取：兩端若有音符／休止符，改用實際位置
      const mA = picked[0].m, mB = picked[picked.length - 1].m;
      const evA = rowMeasureEvents(row, g, mA).filter((e) => !e.wholeRest && e.tick === picked[0].tick && !e.rest);
      const evB = rowMeasureEvents(row, g, mB).filter((e) => !e.wholeRest && e.tick === picked[picked.length - 1].tick && !e.rest);
      if (evA.length) x1 = Math.min(...evA.map((e) => e.x1)) - 3;
      if (evB.length) x2 = Math.max(x1 + 4, Math.max(...evB.map((e) => e.x2)) + 3);
    }

    const layer = document.createElementNS("http://www.w3.org/2000/svg", "g");
    layer.setAttribute("class", "staff-sel-hl-layer");

    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("class", "staff-sel-highlight");
    rect.setAttribute("x", x1.toFixed(2));
    rect.setAttribute("y", yTop.toFixed(2));
    rect.setAttribute("width", (x2 - x1).toFixed(2));
    rect.setAttribute("height", (yBot - yTop).toFixed(2));
    if (voice) rect.classList.add(voice === "feet" ? "voice-lower" : "voice-upper");
    rect.setAttribute("rx", "2");
    layer.appendChild(rect);

    if (picked[0].tick === sel.start) {
      const lStart = document.createElementNS("http://www.w3.org/2000/svg", "line");
      lStart.setAttribute("class", "staff-sel-edge start");
      lStart.setAttribute("x1", x1.toFixed(2));
      lStart.setAttribute("y1", row.y.toFixed(2));
      lStart.setAttribute("x2", x1.toFixed(2));
      lStart.setAttribute("y2", (row.y + row.h).toFixed(2));
      layer.appendChild(lStart);
    }
    if (picked[picked.length - 1].endTick === sel.end) {
      const lEnd = document.createElementNS("http://www.w3.org/2000/svg", "line");
      lEnd.setAttribute("class", "staff-sel-edge end");
      lEnd.setAttribute("x1", x2.toFixed(2));
      lEnd.setAttribute("y1", row.y.toFixed(2));
      lEnd.setAttribute("x2", x2.toFixed(2));
      lEnd.setAttribute("y2", (row.y + row.h).toFixed(2));
      layer.appendChild(lEnd);
    }

    const curMark = single && state.editSel && state.editSel.cursor && row.lines ? state.editSel.cursor : null;
    if (curMark) {
      const cy = staffPitchY(row.lines, curMark.step);
      const onLine = ((curMark.step % 2) + 2) % 2 === 0;
      const h = onLine ? row.lines.halfStep * 0.9 : row.lines.stepY * 0.86;
      const mk = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      mk.setAttribute("class", "staff-cursor-mark");
      mk.setAttribute("x", x1.toFixed(2));
      mk.setAttribute("y", (cy - h / 2).toFixed(2));
      mk.setAttribute("width", Math.max(8, x2 - x1).toFixed(2));
      mk.setAttribute("height", h.toFixed(2));
      mk.setAttribute("rx", "2");
      layer.appendChild(mk);
      if (onLine) {
        const ln = document.createElementNS("http://www.w3.org/2000/svg", "line");
        ln.setAttribute("class", "staff-cursor-line");
        ln.setAttribute("x1", x1.toFixed(2));
        ln.setAttribute("x2", x2.toFixed(2));
        ln.setAttribute("y1", cy.toFixed(2));
        ln.setAttribute("y2", cy.toFixed(2));
        layer.appendChild(ln);
      }
    }
    row.svg.insertBefore(layer, row.svg.firstChild);
  }
}

const STAFF_DRUM_STEPS = [
  { step: -1, inst: "kick", value: "splash", label: "踩 Hi-hat" },
  { step: 1, inst: "kick", value: "normal", label: "大鼓" },
  { step: 3, inst: "tom3", value: "normal", label: "低音 Tom" },
  { step: 5, inst: "snare", value: "normal", label: "小鼓" },
  { step: 6, inst: "tom2", value: "normal", label: "中音 Tom" },
  { step: 7, inst: "tom1", value: "normal", label: "高音 Tom" },
  { step: 8, inst: "hh", value: "ride", label: "Ride" },
  { step: 9, inst: "hh", value: "normal", label: "Hi-hat" },
  { step: 10, inst: "hh", value: "crash", label: "Crash" },
];

// 2026-12-21R8：鈸類在選取標示上分開寫 Ride／Crash／Hi-hat，不再一律寫「鈸／Hi-hat」
function cymbalLabelFromPitch(dataName) {
  const n = String(dataName || "").trim();
  if (n === "f" || n === "^f") return "Ride";
  if (n === "a" || n === "c'") return "Crash";
  return null;
}

function drumInstLabel(inst) {
  return { hh: "鈸／Hi-hat", snare: "小鼓", kick: "大鼓／腳", tom1: "高音 Tom", tom2: "中音 Tom", tom3: "低音 Tom" }[inst] || "音符";
}

function instFromAbcPitch(dataName) {
  const n = String(dataName || "").trim();
  if (n === "F" || n === "D") return "kick";
  if (n === "c" || n === "^c") return "snare";
  if (n === "A") return "tom3";
  if (n === "d") return "tom2";
  if (n === "e") return "tom1";
  if (n) return "hh";
  return null;
}

function readStaffLinesY(svg, wrap) {
  const staff = wrap.querySelector(".abcjs-staff");
  if (!staff) return null;
  const ys = [];
  for (const p of staff.querySelectorAll("path")) {
    const b = svgBoxOf(svg, p);
    if (b && b.w > 20 && b.h < 3) ys.push(b.y + b.h / 2);
  }
  ys.sort((a, b) => a - b);
  if (ys.length < 5) return null;
  const line5Y = ys[0];
  const line1Y = ys[ys.length - 1];
  const stepY = (line1Y - line5Y) / 4;
  if (!(stepY > 2)) return null;
  return { line5Y, line1Y, stepY, halfStep: stepY / 2 };
}

function drumTargetAtStaffY(lines, sy) {
  if (!lines) return null;
  const fStep = (lines.line1Y - sy) / lines.halfStep;
  if (fStep < -2.6 || fStep > 12.2) return null;
  let best = STAFF_DRUM_STEPS[0];
  let bestDist = Infinity;
  for (const item of STAFF_DRUM_STEPS) {
    const d = Math.abs(fStep - item.step);
    if (d < bestDist) {
      bestDist = d;
      best = item;
    }
  }
  return best;
}

function collectMeasureNoteheads(svg, wrap, g, m) {
  const barTicks = g.top * EDIT_TPB;
  const mStart = m * barTicks;
  const mEnd = mStart + barTicks;
  const barWhole = g.top / g.bottom;
  const els = [...wrap.querySelectorAll("g.abcjs-note, g.abcjs-rest")].filter((e) => {
    if (e.classList.contains("abcjs-grace")) return false;
    const mm = /abcjs-mm(\d+)/.exec(e.getAttribute("class") || "");
    return mm && Number(mm[1]) === m;
  });
  const voices = new Map();
  for (const e of els) {
    const v = ((e.getAttribute("class") || "").match(/abcjs-v(\d+)/) || [0, "0"])[1];
    if (!voices.has(v)) voices.set(v, []);
    voices.get(v).push(e);
  }
  const heads = [];
  for (const [v, l] of voices.entries()) {
    let sumD = 0;
    for (const e of l) {
      const d = pcDur(e);
      if (d != null) sumD += d;
    }
    const denom = barWhole;
    let t = 0;
    const modelTicks = modelTicksForVoice(wrap, g, m, v, l.filter((e) => pcDur(e) != null));
    let mi = 0;
    for (const e of l) {
      const d = pcDur(e);
      if (d == null) continue;
      const mt = modelTicks ? modelTicks[mi] : null; mi++;
      if (e.classList.contains("abcjs-rest")) {
        // 20261221R13：休止符也可以點選
        const tick = Math.max(mStart, Math.min(mEnd - 1, (mt != null ? mt : mStart + Math.round((t / denom) * barTicks))));
        // 20261222R15：休止符保留實際起點 tick（可能落在細分格之間），不吸附到格子
        const cell = { ...editCellAt(tick, g), tick };
        const h = e.querySelector("path") || e;
        const b = svgBoxOf(svg, h);
        if (b && b.w > 0) {
          heads.push({ m, tick: cell.tick, step: cell.step, x1: b.x, y1: b.y, x2: b.x + b.w, y2: b.y + b.h, cx: b.x + b.w / 2, cy: b.y + b.h / 2, dataName: "rest", inst: null, rest: true, voice: g.split ? (v === "1" ? "feet" : "hands") : null });
        }
      }
      if (e.classList.contains("abcjs-note")) {
        const tick = Math.max(mStart, Math.min(mEnd - 1, (mt != null ? mt : mStart + Math.round((t / denom) * barTicks))));
        const cell = editCellAt(tick, g);
        for (const h of e.querySelectorAll(".abcjs-notehead")) {
          const b = svgBoxOf(svg, h);
          if (!b || b.w <= 0) continue;
          const dataName = h.getAttribute("data-name") || "";
          heads.push({
            m,
            tick: cell.tick,
            step: cell.step,
            x1: b.x,
            y1: b.y,
            x2: b.x + b.w,
            y2: b.y + b.h,
            cx: b.x + b.w / 2,
            cy: b.y + b.h / 2,
            dataName,
            inst: instFromAbcPitch(dataName),
            voice: g.split ? (v === "1" ? "feet" : "hands") : null,
          });
        }
      }
      t += d;
    }
  }
  return heads;
}

// 20261222R15：用畫面上即時的休止符圖形位置判斷點擊（含上下左右 ±10px 容差）
function liveRestHitAtPoint(clientX, clientY, pointerType) {
  const g = state.groove;
  if (!g) return null;
  const padS = pointerType === "touch" ? 14 : 10;
  let best = null, bestD = Infinity, bestRow = null, bestM = null;
  for (const row of staffRows) {
    if (!row.svg || !row.svg.isConnected || !row.wrap) continue;
    for (const r of row.measures || []) {
      // 20261222R15：音符符頭也用畫面上即時位置判斷（最後一行排版後快取位置會偏移）
      for (const e of row.wrap.querySelectorAll("g.abcjs-note")) {
        const mm = /abcjs-mm(\d+)/.exec(e.getAttribute("class") || "");
        if (!mm || Number(mm[1]) !== r.m || e.classList.contains("abcjs-grace")) continue;
        const v = ((e.getAttribute("class") || "").match(/abcjs-v(\d+)/) || [0, "0"])[1];
        const grp = [...row.wrap.querySelectorAll("g.abcjs-note, g.abcjs-rest")].filter((x) => {
          const m2 = /abcjs-mm(\d+)/.exec(x.getAttribute("class") || "");
          return m2 && Number(m2[1]) === r.m && !x.classList.contains("abcjs-grace") && (((x.getAttribute("class") || "").match(/abcjs-v(\d+)/) || [0, "0"])[1] === v);
        });
        const evAll = collectMeasureEvents(row.svg, row.wrap, g, r.m).filter((x) => (x.voice === "all") || (x.voice === (v === "1" ? "feet" : "hands")));
        const idx = grp.indexOf(e);
        const ev = grp.length === evAll.length ? evAll[idx] : null;
        if (!ev || ev.rest) continue;
        for (const h of e.querySelectorAll(".abcjs-notehead")) {
          const rc = h.getBoundingClientRect();
          const pd = pointerType === "touch" ? 6 : 4;
          if (!rc.width) continue;
          if (clientX < rc.left - pd || clientX > rc.right + pd || clientY < rc.top - pd || clientY > rc.bottom + pd) continue;
          const d = Math.hypot(clientX - (rc.left + rc.right) / 2, clientY - (rc.top + rc.bottom) / 2) - 1000;
          if (d < bestD) { bestD = d; best = { ...ev, liveNote: true, dataName: h.getAttribute("data-name") || "" }; bestRow = row; bestM = r.m; }
        }
      }
      const els = [...row.wrap.querySelectorAll("g.abcjs-rest")].filter((e) => {
        const mm = /abcjs-mm(\d+)/.exec(e.getAttribute("class") || "");
        return mm && Number(mm[1]) === r.m;
      });
      if (!els.length) continue;
      const evs = collectMeasureEvents(row.svg, row.wrap, g, r.m).filter((e) => e.rest);
      els.forEach((e, i) => {
        const pth = e.querySelector("path") || e;
        const rc = pth.getBoundingClientRect();
        if (!rc.width && !rc.height) return;
        if (getComputedStyle(e).visibility === "hidden" || getComputedStyle(pth).fill === "none") return;
        if (clientX < rc.left - padS || clientX > rc.right + padS || clientY < rc.top - padS || clientY > rc.bottom + padS) return;
        const d = Math.hypot(clientX - (rc.left + rc.right) / 2, clientY - (rc.top + rc.bottom) / 2);
        if (d < bestD) { bestD = d; best = els.length === evs.length ? evs[i] : null; bestRow = row; bestM = r.m; }
      });
    }
  }
  if (!best || !bestRow) return null;
  const cell = (bestRow.cells || []).find((c) => c.tick === best.tick) || (bestRow.cells || []).filter((c) => c.tick <= best.tick).pop() || null;
  if (!cell) return null;
  if (best.liveNote) {
    return { row: bestRow, cell: { ...cell, tick: best.tick }, note: { tick: best.tick, rest: false, voice: best.voice === "all" ? null : best.voice, inst: best.inst || null, dataName: best.dataName || "", x1: best.x1, x2: best.x2, y1: best.y1, y2: best.y2, cx: best.cx, cy: (best.y1 + best.y2) / 2 }, drumTarget: null, sp: null };
  }
  const voice = best.voice === "all" ? null : best.voice;
  let dt = null;
  if (bestRow.lines && bestRow.svg.getScreenCTM()) {
    const ctm = bestRow.svg.getScreenCTM();
    const pt = bestRow.svg.createSVGPoint(); pt.x = clientX; pt.y = clientY;
    dt = drumTargetAtStaffY(bestRow.lines, pt.matrixTransform(ctm.inverse()).y);
  }
  const snare = STAFF_DRUM_STEPS.find((x) => x.inst === "snare") || null;
  return { row: bestRow, cell, note: { ...best, rest: true, voice, inst: null, dataName: "rest" }, drumTarget: dt || (snare ? { step: snare.step, inst: snare.inst, value: snare.value, label: snare.label } : null), sp: null };
}

function staffHitAtPoint(clientX, clientY, { strict = true, pointerType = "mouse" } = {}) {
  if (!staffRows.length) return null;
  let bestRow = null;
  let bestRowDist = Infinity;
  let bestPt = null;

  for (const row of staffRows) {
    if (!row.svg || !row.svg.isConnected || !row.cells.length) continue;
    const ctm = row.svg.getScreenCTM();
    if (!ctm) continue;
    const pt = row.svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const sp = pt.matrixTransform(ctm.inverse());
    const topBound = row.lines ? row.lines.line5Y - row.lines.halfStep * 3.2 : row.y;
    const botBound = row.lines ? row.lines.line1Y + row.lines.halfStep * 2.6 : row.y + row.h;
    const dy = sp.y < topBound ? topBound - sp.y : sp.y > botBound ? sp.y - botBound : 0;
    if (strict) {
      if (dy > 8) continue;
      const inBar = row.measures.some((r) => sp.x >= r.x1 - 2 && sp.x <= r.x2 + 2);
      if (!inBar) continue;
      if (dy < bestRowDist) {
        bestRowDist = dy;
        bestRow = row;
        bestPt = sp;
      }
    } else if (dy < bestRowDist) {
      bestRowDist = dy;
      bestRow = row;
      bestPt = sp;
    }
  }
  if (!bestRow || !bestPt) {
    // 20261222R15：點擊落在小節點擊區外，但仍在某個看得到的休止符圖形上（含 ±10px），仍選中該休止符。
    const live = liveRestHitAtPoint(clientX, clientY, pointerType);
    if (live) return live;
    return null;
  }
  const sx = bestPt.x;
  const sy = bestPt.y;
  let cell = null;
  for (const c of bestRow.cells) {
    if (sx >= c.x1 && sx <= c.x2) { cell = c; break; }
  }
  if (!cell) {
    cell = bestRow.cells[0];
    let minDx = Infinity;
    for (const c of bestRow.cells) {
      const dx = Math.abs(sx - (c.x1 + c.x2) / 2);
      if (dx < minDx) { minDx = dx; cell = c; }
    }
  }

  const pad = pointerType === "touch" ? 5.5 : 3.5;
  // 20261222R15：扁平的全休止符／二分休止符（含自動補出來的）給 ±10px 的點擊容差
  const restPadPx = pointerType === "touch" ? 14 : 10;
  const rowScale = bestRow.svg && bestRow.svg.getScreenCTM() ? (bestRow.svg.getScreenCTM().a || 1) : 1;
  const restPad = restPadPx / rowScale;
  let hitNote = null;
  let bestNoteDist = Infinity;
  for (const h of bestRow.noteheads || []) {
    const pd = h.rest ? Math.max(pad, restPad) : pad;
    if (sx >= h.x1 - pd && sx <= h.x2 + pd && sy >= h.y1 - pd && sy <= h.y2 + pd) {
      const d = Math.hypot(sx - h.cx, sy - h.cy);
      if (d < bestNoteDist) {
        bestNoteDist = d;
        hitNote = h;
      }
    }
  }

  const drumTarget = drumTargetAtStaffY(bestRow.lines, sy);
  // 20261222R15：沒點到任何音符時，再用畫面上即時的休止符位置（含 ±10px）找一次，避免後續排版移動造成快取位置偏差。
  {
    const live = liveRestHitAtPoint(clientX, clientY, pointerType);
    if (live && live.note && (!hitNote || !live.note.rest)) return live;
  }
  return { row: bestRow, cell, note: hitNote, drumTarget, sp: bestPt };
}
function clientYOfSvg(svg, y) {
  const ctm = svg.getScreenCTM();
  const p = svg.createSVGPoint();
  p.x = 0; p.y = y;
  return p.matrixTransform(ctm).y;
}

function staffCellAtPoint(clientX, clientY, { strict = true } = {}) {
  const hit = staffHitAtPoint(clientX, clientY, { strict });
  return hit ? hit.cell : null;
}

function renderStaffMeasureTools() {
  const sheet = $("sheet");
  if (!sheet) return;
  sheet.querySelectorAll(".staff-bar-tools-layer").forEach((el) => el.remove());
  const g = state.groove;
  if (!g || !staffRows.length) return;
  const sheetRect = sheet.getBoundingClientRect();
  if (!sheetRect.width) return;
  // 20261222R16：瀏覽器縮放不是 100% 時，螢幕像素與版面像素不同；換算成版面像素再定位按鈕
  const toolZoom = sheet.offsetWidth ? sheetRect.width / sheet.offsetWidth || 1 : 1;

  const layer = document.createElement("div");
  layer.className = "staff-bar-tools-layer noprint";
  const atLimit = g.measures >= M.MAX_MEASURES;

  for (const row of staffRows) {
    if (!row.svg || !row.svg.isConnected) continue;
    const ctm = row.svg.getScreenCTM();
    if (!ctm) continue;
    const toClient = (x, y) => {
      const p = row.svg.createSVGPoint();
      p.x = x;
      p.y = y;
      return p.matrixTransform(ctm);
    };
    const anchorY = row.lines ? row.lines.line1Y + row.lines.halfStep * 2.2 : row.bot + 8;
    for (const r of row.measures) {
      const pL = toClient(r.x1, anchorY);
      const pR = toClient(r.x2, anchorY);
      const left = Math.max(0, (pL.x - sheetRect.left) / toolZoom);
      const width = Math.max(80, (pR.x - pL.x) / toolZoom);
      const top = Math.max(0, (pL.y - sheetRect.top) / toolZoom + 2);
      const compact = width < 195;

      const box = document.createElement("div");
      box.className = "staff-m-tools" + (compact ? " compact" : "");
      box.style.left = left.toFixed(1) + "px";
      box.style.top = top.toFixed(1) + "px";
      box.style.maxWidth = width.toFixed(1) + "px";
      box.dataset.m = String(r.m);

      const brOn = M.hasBreakAfter(g, r.m);
      let inner = '<span class="staff-m-num">M' + (r.m + 1) + "</span>";
      inner += '<button type="button" class="staff-m-btn' + (atLimit ? " at-limit" : "") + '" data-action="insert-measure" data-at="' + r.m + '" title="在第 ' + (r.m + 1) + ' 小節前面插入空白小節">' + (compact ? "＋前" : "前面插空白") + "</button>";
      inner += '<button type="button" class="staff-m-btn' + (atLimit ? " at-limit" : "") + '" data-action="insert-measure" data-at="' + (r.m + 1) + '" title="在第 ' + (r.m + 1) + ' 小節後面插入空白小節">' + (compact ? "＋後" : "後面插空白") + "</button>";
      if (r.m < g.measures - 1) {
        inner += '<button type="button" class="staff-m-btn br' + (brOn ? " on" : "") + '" data-action="toggle-break" data-m="' + r.m + '" aria-pressed="' + (brOn ? "true" : "false") + '" title="在第 ' + (r.m + 1) + ' 小節後換行">' + (compact ? "↵換行" : "↵在這小節後換行") + "</button>";
      }
      box.innerHTML = inner;
      layer.appendChild(box);
    }
  }
  sheet.appendChild(layer);
}

// 20261222R17：瀏覽器放大／縮小時，譜面寬度會變、整張譜等比縮放，但不會重畫；
// 不會依新寬度重排，小節下方的按鈕也停在舊位置而錯位。譜面寬度一變就照新寬度重畫一次。
if (typeof ResizeObserver !== "undefined" && $("sheet")) {
  let lastToolsW = 0;
  let toolsResizeFrame = 0;
  new ResizeObserver((entries) => {
    const w = entries[0] && entries[0].contentRect ? entries[0].contentRect.width : 0;
    if (!w || Math.abs(w - lastToolsW) < 0.5) return;
    const first = !lastToolsW;
    lastToolsW = w;
    if (first) return;
    cancelAnimationFrame(toolsResizeFrame);
    toolsResizeFrame = requestAnimationFrame(() => scheduleNotation());
  }).observe($("sheet"));
}



// 2026-12-21R6：畫面不能有重疊。
// 1) 「第N小節」標籤若壓到符槓、符桿、重音、連音數字或上方歌詞，整行標籤一起往上移到這些東西上方，並在上方補空間。
// 2) 小節旁的「前面插空白／後面插空白／換行」按鈕若壓到譜下方的拍子計數或手法字，整行按鈕一起移到這些字下方。
function separateStaffChrome() {
  const sheet = $("sheet");
  if (!sheet) return;
  const cr = (el) => { try { const r = el.getBoundingClientRect(); return r.width || r.height ? r : null; } catch (e) { return null; } };
  const xOverlap = (a, b, pad = 1) => a.left < b.right + pad && b.left < a.right + pad;
  for (const svg of sheet.querySelectorAll("svg")) {
    const ctm = svg.getScreenCTM();
    if (!ctm || !ctm.d) continue;
    const scale = ctm.d;
    const labels = [...svg.querySelectorAll(".bar-label-bg")].map((bg) => ({ bg, text: bg.nextElementSibling && bg.nextElementSibling.matches("text.abcjs-bar-number") ? bg.nextElementSibling : null, r: cr(bg) })).filter((l) => l.r);
    if (!labels.length) continue;
    const obstacles = [...svg.querySelectorAll(".abcjs-note, .abcjs-rest, .abcjs-beam-elem, .abcjs-stem, .abcjs-articulation, .abcjs-annotation, .abcjs-triplet, .abcjs-tuplet, .rs-mark, .abcjs-tempo, .abcjs-chord")]
      .filter((el) => !el.classList.contains("bar-label-bg") && !el.closest(".abcjs-grace"))
      .map(cr).filter(Boolean);
    const groups = [];
    for (const l of labels) {
      const g = groups.find((g) => Math.abs(g[0].r.top - l.r.top) < 6);
      if (g) g.push(l); else groups.push([l]);
    }
    let totalShiftPx = 0;
    for (const g of groups) {
      let shift = 0;
      for (const l of g) {
        for (const o of obstacles) {
          if (!xOverlap(l.r, o)) continue;
          if (o.bottom <= l.r.top + 0.5 || o.top >= l.r.bottom - 0.5) continue;
          shift = Math.max(shift, l.r.bottom - o.top + 4);
        }
      }
      if (shift <= 0.5) continue;
      const dy = shift / scale;
      for (const l of g) {
        for (const el of [l.bg, l.text]) {
          if (!el) continue;
          el.setAttribute("transform", ("translate(0 " + (-dy).toFixed(2) + ") " + (el.getAttribute("transform") || "")).trim());
        }
      }
      const topMost = Math.min(...g.map((l) => l.r.top)) - shift;
      const svgTop = svg.getBoundingClientRect().top;
      if (topMost < svgTop + 2) totalShiftPx = Math.max(totalShiftPx, svgTop + 2 - topMost);
    }
    if (totalShiftPx > 0) {
      const vb = svg.viewBox && svg.viewBox.baseVal;
      if (vb && vb.height) {
        const add = totalShiftPx / scale;
        svg.setAttribute("viewBox", vb.x + " " + (vb.y - add) + " " + vb.width + " " + (vb.height + add));
        const wpx = parseFloat(svg.getAttribute("width")) || 0;
        const hpx = parseFloat(svg.getAttribute("height")) || 0;
        if (wpx && hpx) {
          const nh = hpx * (vb.height + add) / vb.height;
          svg.setAttribute("height", String(nh));
          svg.style.height = nh + "px";
          svg.style.aspectRatio = vb.width + " / " + (vb.height + add);
        }
        // 標籤跟著 viewBox 上移後仍在畫面內；小節按鈕是 HTML，重新定位。
      }
    }
  }
  renderStaffMeasureTools();
  const below = [...sheet.querySelectorAll("svg text.abcjs-annotation, svg .abcjs-staff")];
  const tools = [...sheet.querySelectorAll(".staff-m-tools")];
  const rowsOf = [];
  for (const t of tools) {
    const r = t.getBoundingClientRect();
    const row = rowsOf.find((x) => Math.abs(x.top - r.top) < 6);
    if (row) row.items.push(t); else rowsOf.push({ top: r.top, items: [t] });
  }
  const sheetRect = sheet.getBoundingClientRect();
  for (const row of rowsOf) {
    let shift = 0;
    for (const t of row.items) {
      const tr = t.getBoundingClientRect();
      const svg = [...sheet.querySelectorAll("svg")].find((s) => { const r = s.getBoundingClientRect(); return tr.top >= r.top - 2 && tr.top <= r.bottom + 80; });
      for (const el of below) {
        if (svg && !svg.contains(el)) continue;
        const o = cr(el);
        if (!o || !xOverlap(tr, o, 2)) continue;
        if (el.classList.contains("abcjs-staff")) continue;
        // 只看譜下方的字：在按鈕同一高度附近或更下面
        if (o.bottom <= tr.top + 0.5) continue;
        if (o.top > tr.bottom + 30) continue;
        shift = Math.max(shift, o.bottom - tr.top + 4);
      }
    }
    if (shift <= 0.5) continue;
    const zA = sheet.getBoundingClientRect().width / (sheet.offsetWidth || sheet.getBoundingClientRect().width) || 1;
    for (const t of row.items) t.style.top = (parseFloat(t.style.top) + shift / zA).toFixed(1) + "px";
  }
  // 20261221R13：窄螢幕時上一行的小節按鈕會壓到下一行的「第N小節」標籤，或按鈕彼此相疊；把下一行整段往下移、把重疊的按鈕往右推。
  for (let pass = 0; pass < 3; pass++) {
    const tl = [...sheet.querySelectorAll(".staff-m-tools")];
    let moved = false;
    for (const svg of sheet.querySelectorAll("svg")) {
      const ctm = svg.getScreenCTM();
      if (!ctm || !ctm.d) continue;
      const wrappers = [...svg.querySelectorAll(":scope > g.abcjs-staff-wrapper")];
      for (let wi = 1; wi < wrappers.length; wi++) {
        const w = wrappers[wi];
        const labs = [...w.querySelectorAll(".bar-label-bg")].map((e) => ({ e, r: e.getBoundingClientRect() }));
        if (!labs.length) continue;
        const rowTop = Math.min(...labs.map((l) => l.r.top));
        let need = 0;
        for (const l of labs) for (const t of tl) {
          const tr = t.getBoundingClientRect();
          if (!xOverlap(l.r, tr, 2)) continue;
          if (tr.bottom <= l.r.top + 0.5 || tr.top >= l.r.bottom - 0.5) continue;
          need = Math.max(need, tr.bottom + 4 - l.r.top);
        }
        for (const t of tl) {
          const tr = t.getBoundingClientRect();
          if (tr.top < rowTop - 60 || tr.bottom > rowTop + 4) continue;
          if (tr.bottom + 4 > rowTop && tr.top < rowTop) need = Math.max(need, tr.bottom + 4 - rowTop);
        }
        if (need <= 0.5) continue;
        const dy = need / ctm.d;
        for (let k = wi; k < wrappers.length; k++) {
          const prev = wrappers[k].getAttribute("transform") || "";
          wrappers[k].setAttribute("transform", ("translate(0 " + dy.toFixed(2) + ") " + prev).trim());
        }
        const vb = svg.viewBox && svg.viewBox.baseVal;
        if (vb && vb.height) {
          const add = dy;
          svg.setAttribute("viewBox", vb.x + " " + vb.y + " " + vb.width + " " + (vb.height + add));
          const hpx = parseFloat(svg.getAttribute("height")) || svg.getBoundingClientRect().height;
          const nh = hpx * (vb.height + add) / vb.height;
          svg.setAttribute("height", String(nh));
          svg.style.height = nh + "px";
          svg.style.aspectRatio = vb.width + " / " + (vb.height + add);
        }
        moved = true;
      }
    }
    if (moved) renderStaffMeasureTools();
    // 同一行的按鈕左右相疊：右邊那個往右推
    const tl2 = [...sheet.querySelectorAll(".staff-m-tools")];
    for (let i = 0; i < tl2.length; i++) for (let j = 0; j < tl2.length; j++) {
      if (i === j) continue;
      const a = tl2[i].getBoundingClientRect(), b = tl2[j].getBoundingClientRect();
      if (Math.abs(a.top - b.top) > 6) continue;
      if (b.left <= a.left) continue;
      if (a.right + 3 > b.left && a.left < b.right && a.top < b.bottom && b.top < a.bottom) {
        const zB = sheet.getBoundingClientRect().width / (sheet.offsetWidth || sheet.getBoundingClientRect().width) || 1;
        tl2[j].style.left = (parseFloat(tl2[j].style.left) + (a.right + 3 - b.left) / zB).toFixed(1) + "px";
      }
    }
    if (!moved) break;
  }
  // 按鈕若超出 #sheet 底部，撐高 #sheet，避免被下面的內容蓋住。
  let maxBottom = 0;
  // 20261222R16：瀏覽器縮放不是 100% 時 getBoundingClientRect 會被縮放倍率放大，換算回版面像素再比較
  const zoomFix1 = sheet.offsetHeight ? sheetRect.height / sheet.offsetHeight || 1 : 1;
  for (const t of tools) maxBottom = Math.max(maxBottom, (t.getBoundingClientRect().bottom - sheetRect.top) / zoomFix1);
  if (maxBottom > sheet.clientHeight) sheet.style.minHeight = Math.ceil(maxBottom + 6) + "px";
  else sheet.style.minHeight = "";
}

// 2026-12-21R7：小節標籤固定放法。
// 每個「第N小節」都放在自己小節開頭的上方、該行所有符槓／符桿／重音／上方記號之上，同一行的標籤同一高度。
// 換行後那一行開頭的標籤不再往右找空位（之前會跑到譜的右邊外面）。標籤上方不夠空間時，把該行以下整段往下移。
function arrangeBarLabels() {
  const NS = "http://www.w3.org/2000/svg";
  for (const svg of document.querySelectorAll("#sheet svg")) {
    if (!svg.getScreenCTM || !svg.getScreenCTM()) continue;
    const wrappers = [...svg.querySelectorAll(":scope > g.abcjs-staff-wrapper")];
    if (!wrappers.length) continue;
    const labels = [...svg.querySelectorAll(".bar-label-bg")].map((bg) => ({
      bg,
      text: bg.nextElementSibling && bg.nextElementSibling.matches("text.abcjs-bar-number") ? bg.nextElementSibling : null,
      m: Number(bg.dataset.labelM),
    })).filter((l) => Number.isFinite(l.m));
    if (!labels.length) continue;
    // 先拿掉先前加上的位移，從頭算
    for (const l of labels) for (const el of [l.bg, l.text]) if (el) el.removeAttribute("transform");
    const hits = new Map();
    for (const h of svg.querySelectorAll(".loop-bar-hit")) {
      const m = Number(h.dataset.loopM);
      if (!hits.has(m)) hits.set(m, h);
    }
    const rows = wrappers.map((w) => {
      const staff = w.querySelector(".abcjs-staff");
      const sb = staff ? staff.getBoundingClientRect() : null;
      const ms = new Set();
      w.querySelectorAll(".loop-bar-hit").forEach((h) => ms.add(Number(h.dataset.loopM)));
      return { w, sb, ms };
    }).filter((r) => r.sb);
    const contentSel = ".abcjs-note path, .abcjs-rest path, .abcjs-note text, .abcjs-beam-elem, .abcjs-stem, .abcjs-tempo, .abcjs-tuplet, .abcjs-triplet, text.abcjs-annotation, .abcjs-slur, .abcjs-tie, .rs-mark:not(.bar-label-bg), .abcjs-clef path, .abcjs-time-signature path";
    const rowOf = (l) => {
      const h = hits.get(l.m);
      if (h) {
        const w = h.closest("g.abcjs-staff-wrapper");
        const r = rows.find((r) => r.w === w);
        if (r) return r;
      }
      const w = l.bg.closest("g.abcjs-staff-wrapper");
      return rows.find((r) => r.w === w) || rows[0];
    };
    const shiftEl = (el, dxPx, dyPx) => {
      const ctm = el.getScreenCTM();
      if (!ctm) return;
      const sx = Math.hypot(ctm.a, ctm.b) || 1;
      const sy = Math.hypot(ctm.c, ctm.d) || 1;
      const prev = el.getAttribute("transform");
      el.setAttribute("transform", `translate(${(dxPx / sx).toFixed(2)} ${(dyPx / sy).toFixed(2)})${prev ? " " + prev : ""}`);
    };
    const place = () => {
      const byRow = new Map();
      for (const l of labels) {
        const r = rowOf(l);
        if (!byRow.has(r)) byRow.set(r, []);
        byRow.get(r).push(l);
      }
      for (const [r, ls] of byRow) {
        let top = r.sb.top;
        for (const el of r.w.querySelectorAll(contentSel)) {
          if (el.classList.contains("bar-label-bg") || el.closest(".abcjs-grace")) continue;
          if (el.matches("text.abcjs-annotation")) {
            const b = el.getBoundingClientRect();
            if (b.top > (r.sb.top + r.sb.bottom) / 2) continue; // 譜下方的手法／拍子計數不算
          }
          const b = el.getBoundingClientRect();
          if (b.width || b.height) top = Math.min(top, b.top);
        }
        const gap = 5;
        for (const l of ls) {
          const lr = l.bg.getBoundingClientRect();
          const h = hits.get(l.m);
          let left = h ? h.getBoundingClientRect().left + 2 : lr.left;
          if (l.m === 0 && !h) left = lr.left;
          const svgR = svg.getBoundingClientRect();
          if (h) {
            const hr = h.getBoundingClientRect();
            if (left + lr.width > hr.right - 2 && hr.width > lr.width) left = Math.max(hr.left, hr.right - 2 - lr.width);
          }
          left = Math.max(svgR.left + 1, left);
          const dy = (top - gap) - lr.bottom;
          const dx = left - lr.left;
          for (const el of [l.bg, l.text]) if (el) shiftEl(el, dx, dy);
        }
      }
    };
    place();
    // 往下推開：標籤若壓到上一行的拍子計數／手法／小節按鈕，或超出 SVG 頂端，就把該行以下往下移
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      const svgR = svg.getBoundingClientRect();
      const scale = svg.getScreenCTM().d || 1;
      const belowEls = [...svg.querySelectorAll("text.abcjs-annotation, .abcjs-note path, .abcjs-beam-elem")];
      const tools = [...document.querySelectorAll("#sheet .staff-m-tools")];
      for (let ri = 0; ri < rows.length; ri++) {
        const r = rows[ri];
        const ls = labels.filter((l) => rowOf(l) === r);
        if (!ls.length) continue;
        let need = 0;
        for (const l of ls) {
          const lr = l.bg.getBoundingClientRect();
          if (ri === 0) {
            if (lr.top < svgR.top + 2) need = Math.max(need, svgR.top + 2 - lr.top);
            continue;
          }
          const prev = rows[ri - 1];
          const prevBottomLimit = prev.sb.bottom;
          const cands = [];
          for (const el of belowEls) if (prev.w.contains(el)) cands.push(el.getBoundingClientRect());
          for (const el of tools) {
            const b = el.getBoundingClientRect();
            if (b.top >= prevBottomLimit - 4 && b.top < r.sb.top) cands.push(b);
          }
          for (const b of cands) {
            if (!(b.width || b.height)) continue;
            if (b.bottom <= prevBottomLimit - 1) continue;
            const xo = lr.left < b.right + 3 && b.left < lr.right + 3;
            if (!xo) continue;
            if (b.bottom + 5 > lr.top) need = Math.max(need, b.bottom + 5 - lr.top);
          }
          // 上一行任何內容（不限左右重疊）也不該低於標籤頂端太多時仍保持間距
        }
        if (need <= 0.5) continue;
        moved = true;
        if (ri === 0) {
          const vb = svg.viewBox.baseVal;
          const add = need / scale;
          svg.setAttribute("viewBox", `${vb.x} ${vb.y - add} ${vb.width} ${vb.height + add}`);
          const wpx = parseFloat(svg.getAttribute("width")) || 0;
          const hpx = parseFloat(svg.getAttribute("height")) || 0;
          if (wpx && hpx) {
            const nh = hpx * (vb.height + add) / vb.height;
            svg.setAttribute("height", String(nh));
            svg.style.height = nh + "px";
            svg.style.aspectRatio = vb.width + " / " + (vb.height + add);
          }
        } else {
          const dyU = need / scale;
          for (let k = ri; k < rows.length; k++) {
            const w = rows[k].w;
            w.setAttribute("transform", `translate(0 ${dyU.toFixed(2)}) ${w.getAttribute("transform") || ""}`.trim());
          }
          const vb = svg.viewBox.baseVal;
          svg.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.width} ${vb.height + dyU}`);
          const wpx = parseFloat(svg.getAttribute("width")) || 0;
          const hpx = parseFloat(svg.getAttribute("height")) || 0;
          if (wpx && hpx) {
            const nh = hpx * (vb.height + dyU) / vb.height;
            svg.setAttribute("height", String(nh));
            svg.style.height = nh + "px";
            svg.style.aspectRatio = vb.width + " / " + (vb.height + dyU);
          }
        }
        // 行移動後，標籤跟著行移動，重新定位一次；按鈕重新定位
        for (const l of labels) for (const el of [l.bg, l.text]) if (el) el.removeAttribute("transform");
        place();
        renderStaffMeasureTools();
      }
      if (!moved) break;
    }
  }
}

// 2026-12-21R7b：小節按鈕一定放在該行譜線與拍子計數／手法字的下方；
// 下一行的「第N小節」標籤一定放在上一行按鈕下方，不夠空間就把下一行以下整段往下移。
function settleStaffToolsAndRows() {
  const sheet = $("sheet");
  if (!sheet) return;
  for (let iter = 0; iter < 6; iter++) {
    let moved = false;
    for (const svg of sheet.querySelectorAll("svg")) {
      if (!svg.getScreenCTM || !svg.getScreenCTM()) continue;
      const scale = svg.getScreenCTM().d || 1;
      const wrappers = [...svg.querySelectorAll(":scope > g.abcjs-staff-wrapper")];
      const sheetRect = sheet.getBoundingClientRect();
      const rows = wrappers.map((w) => {
        const staff = w.querySelector(".abcjs-staff");
        if (!staff) return null;
        const sb = staff.getBoundingClientRect();
        const mid = (sb.top + sb.bottom) / 2;
        // 小節框選層是放在 svg 底下、不在 wrapper 裡，所以用垂直位置判斷屬於哪一行
        const ms = new Set([...svg.querySelectorAll(".loop-bar-hit")].filter((h) => {
          const hb = h.getBoundingClientRect();
          const cy = (hb.top + hb.bottom) / 2;
          return cy >= sb.top - 40 && cy <= sb.bottom + 40;
        }).map((h) => Number(h.dataset.loopM)));
        let below = sb.bottom;
        for (const t of w.querySelectorAll("text.abcjs-annotation")) {
          const b = t.getBoundingClientRect();
          if (b.top >= mid && (b.width || b.height)) below = Math.max(below, b.bottom);
        }
        for (const el of w.querySelectorAll(".abcjs-note path, .abcjs-rest path")) {
          const b = el.getBoundingClientRect();
          if (b.top >= mid && b.bottom < sb.bottom + 80 && (b.width || b.height)) below = Math.max(below, b.bottom);
        }
        return { w, sb, ms, below };
      }).filter(Boolean);
      if (!rows.length) continue;
      const tools = [...sheet.querySelectorAll(".staff-m-tools")];
      const rowTools = rows.map(() => []);
      for (const t of tools) {
        const m = Number(t.dataset.m);
        const ri = rows.findIndex((r) => r.ms.has(m));
        if (ri >= 0) rowTools[ri].push(t);
      }
      // 1) 按鈕移到譜線／計數下方
      rows.forEach((r, ri) => {
        const want = r.below + 5;
        for (const t of rowTools[ri]) {
          const b = t.getBoundingClientRect();
          const zC = sheet.getBoundingClientRect().width / (sheet.offsetWidth || sheet.getBoundingClientRect().width) || 1;
          if (b.top < want - 0.5) t.style.top = (parseFloat(t.style.top) + (want - b.top) / zC).toFixed(1) + "px";
        }
      });
      // 2) 下一行標籤要在上一行按鈕下方
      const labels = [...svg.querySelectorAll(".bar-label-bg")].map((bg) => ({ bg, m: Number(bg.dataset.labelM) }));
      for (let ri = 1; ri < rows.length; ri++) {
        const prev = rows[ri - 1];
        let prevBottom = prev.below;
        for (const t of rowTools[ri - 1]) prevBottom = Math.max(prevBottom, t.getBoundingClientRect().bottom);
        const ls = labels.filter((l) => rows[ri].ms.has(l.m));
        if (!ls.length) continue;
        const labelTop = Math.min(...ls.map((l) => l.bg.getBoundingClientRect().top));
        const need = prevBottom + 10 - labelTop;
        if (need <= 0.5) continue;
        moved = true;
        const dyU = need / scale;
        for (let k = ri; k < rows.length; k++) {
          const w = rows[k].w;
          w.setAttribute("transform", `translate(0 ${dyU.toFixed(2)}) ${w.getAttribute("transform") || ""}`.trim());
        }
        const vb = svg.viewBox.baseVal;
        svg.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.width} ${vb.height + dyU}`);
        const wpx = parseFloat(svg.getAttribute("width")) || 0;
        const hpx = parseFloat(svg.getAttribute("height")) || 0;
        if (wpx && hpx) {
          const nh = hpx * (vb.height + dyU) / vb.height;
          svg.setAttribute("height", String(nh));
          svg.style.height = nh + "px";
          svg.style.aspectRatio = vb.width + " / " + (vb.height + dyU);
        }
        break; // 重新量一次
      }
      if (moved) {
        decorateLoopBars();
        arrangeBarLabels();
      }
    }
    if (!moved) break;
  }
  // 按鈕若超出 #sheet 底部，撐高 #sheet
  const sheetRect = sheet.getBoundingClientRect();
  let maxBottom = 0;
  // 20261222R16：縮放不是 100% 時，把螢幕像素換算回版面像素，避免 #sheet 被撐出大片空白
  const zoomFix2 = sheet.offsetHeight ? sheetRect.height / sheet.offsetHeight || 1 : 1;
  for (const t of sheet.querySelectorAll(".staff-m-tools")) maxBottom = Math.max(maxBottom, (t.getBoundingClientRect().bottom - sheetRect.top) / zoomFix2);
  for (const svg of sheet.querySelectorAll("svg")) maxBottom = Math.max(maxBottom, (svg.getBoundingClientRect().bottom - sheetRect.top) / zoomFix2);
  if (maxBottom > sheet.clientHeight) sheet.style.minHeight = Math.ceil(maxBottom + 8) + "px";
}

// 2026-12-21R7b：拍子計數／手法字在比較窄的行（一行小節較多、或最後一行被壓短）會擠成「1&2&3&4&」。
// 以最寬鬆那一行的字距為準，把太擠的那一行字縮小，讓各行字與字之間的空隙看起來一致。
function evenCountSpacing() {
  // 讓各行拍子計數／手法字之間的空隙（像素）跟第一行一樣大。
  // 比較擠的行把字縮小，字縮小後空隙變大；字級不小於原本的 60%，也不小於 11。
  for (const svg of document.querySelectorAll("#sheet svg")) {
    const rows = [...svg.querySelectorAll("g.abcjs-staff-wrapper")];
    const info = [];
    for (const w of rows) {
      const staff = w.querySelector(".abcjs-staff");
      if (!staff) continue;
      const sb = staff.getBoundingClientRect();
      const mid = (sb.top + sb.bottom) / 2;
      const ts = [...w.querySelectorAll("text.abcjs-annotation")].filter((t) => t.getBoundingClientRect().top >= mid);
      if (ts.length < 2) continue;
      const items = ts.map((t) => ({ t, b: t.getBoundingClientRect(), fs0: parseFloat(t.getAttribute("font-size")) || 16 })).sort((a, b) => a.b.left - b.b.left);
      info.push({ items });
    }
    if (info.length < 2) continue;
    const medGap = (row) => {
      const gs = [];
      for (let i = 1; i < row.items.length; i++) gs.push(row.items[i].b.left - row.items[i - 1].b.right);
      gs.sort((x, y) => x - y);
      return gs[Math.floor(gs.length / 2)];
    };
    const target = medGap(info[0]);
    if (!(target > 2)) continue;
    info.forEach((row, i) => {
      if (i === 0) return;
      for (let pass = 0; pass < 16; pass++) {
        const cur = medGap(row);
        if (cur >= target - 0.6) break;
        let stop = false;
        row.items.forEach((it) => {
          const fs = parseFloat(it.t.getAttribute("font-size")) || it.fs0;
          const next = Math.max(it.fs0 * 0.6, 11, fs * 0.95);
          if (next >= fs - 0.01) stop = true;
          it.t.setAttribute("font-size", next.toFixed(2));
        });
        row.items.forEach((it) => { it.b = it.t.getBoundingClientRect(); });
        if (stop) break;
      }
    });
  }
}

// 2026-12-21R11：小節拍數超過或不足拍號時，比照 Guitar Pro 用紅色標示（不擋輸入）
function paintMeasureDurationWarnings() {
  const g = state.groove;
  if (!g) return;
  const st = M.measureDurationStatus(g);
  for (const svg of document.querySelectorAll("#sheet svg")) {
    svg.querySelectorAll(".bar-label-bg").forEach((bg) => {
      const m = Number(bg.dataset.labelM);
      const s = st[m];
      const bad = !!(s && s.bad);
      bg.classList.toggle("dur-bad", bad);
      const text = bg.nextElementSibling && bg.nextElementSibling.matches("text.abcjs-bar-number") ? bg.nextElementSibling : null;
      if (text) {
        text.classList.toggle("dur-bad", bad);
        const base = text.dataset.baseLabel || text.textContent.replace(/（.*）$/, "");
        text.dataset.baseLabel = base;
        const want = bad ? base + (s.over ? "（超拍）" : "（不足拍）") : base;
        if (text.textContent !== want) text.textContent = want;
      }
    });
    svg.querySelectorAll(".loop-bar-highlight").forEach((rect) => {
      const m = Number(rect.dataset.loopM);
      rect.classList.toggle("dur-bad", !!(st[m] && st[m].bad));
    });
  }
}

function decorateLoopBars() {
  staffRows = [];
  const g = state.groove;
  if (!g || !g.measures) return;
  for (const svg of document.querySelectorAll("#sheet svg")) {
    svg.classList.toggle("staff-edit-mode", state.staffMode !== "loop");
    svg.querySelectorAll(".loop-bar-hl-layer, .loop-bar-hit-layer, .staff-sel-hl-layer").forEach((el) => el.remove());
    for (const wrap of svg.querySelectorAll("g.abcjs-staff-wrapper")) {
      const staves = [...wrap.querySelectorAll(".abcjs-staff")];
      let top = Infinity, bot = -Infinity;
      for (const s of staves) {
        const b = svgBoxOf(svg, s);
        if (b) { top = Math.min(top, b.y); bot = Math.max(bot, b.y + b.h); }
      }
      if (!Number.isFinite(top)) continue;
      const lines = readStaffLinesY(svg, wrap);
      const mBoxes = new Map();
      for (const el of wrap.querySelectorAll("g.abcjs-note, g.abcjs-rest")) {
        if (el.classList.contains("abcjs-grace")) continue;
        const mm = /abcjs-mm(\d+)/.exec(el.getAttribute("class") || "");
        if (!mm) continue;
        const m = Number(mm[1]);
        if (m < 0 || m >= g.measures) continue;
        const b = svgBoxOf(svg, el);
        if (!b) continue;
        const cur = mBoxes.get(m);
        if (!cur) mBoxes.set(m, { x1: b.x, x2: b.x + b.w });
        else { cur.x1 = Math.min(cur.x1, b.x); cur.x2 = Math.max(cur.x2, b.x + b.w); }
      }
      const rowMeasures = [...mBoxes.keys()].sort((a, b) => a - b);
      if (!rowMeasures.length) continue;

      const barXs = [];
      for (const bar of wrap.querySelectorAll(".abcjs-bar")) {
        // 20261222R15：小節線群組裡可能裝著「第N小節」標籤，群組外框會被標籤撐大；只量小節線本身的線條。
        const lineEl = [...bar.children].find((c) => /^(path|rect|line)$/.test(c.tagName.toLowerCase()) && !c.classList.contains("bar-label-bg")) || bar;
        const b = svgBoxOf(svg, lineEl);
        if (b && b.h > 8) barXs.push(b.x + b.w / 2);
      }
      barXs.sort((a, b) => a - b);

      const hlLayer = document.createElementNS("http://www.w3.org/2000/svg", "g");
      hlLayer.setAttribute("class", "loop-bar-hl-layer");
      const hitLayer = document.createElementNS("http://www.w3.org/2000/svg", "g");
      hitLayer.setAttribute("class", "loop-bar-hit-layer");

      const y = lines ? lines.line5Y - lines.halfStep * 3 : top - 8;
      const h = lines ? (lines.line1Y + lines.halfStep * 2.5) - y : bot - top + 16;

      const rects = [];
      for (let i = 0; i < rowMeasures.length; i++) {
        const m = rowMeasures[i];
        const mb = mBoxes.get(m);
        let x1;
        if (i === 0) {
          const leftBars = barXs.filter((bx) => bx <= mb.x1 + 2);
          x1 = leftBars.length ? leftBars[leftBars.length - 1] : Math.max(0, mb.x1 - 10);
        } else {
          x1 = rects[i - 1].x2;
        }
        let x2;
        if (i < rowMeasures.length - 1) {
          const nextMb = mBoxes.get(rowMeasures[i + 1]);
          const midBars = barXs.filter((bx) => bx >= mb.x2 - 4 && bx <= nextMb.x1 + 4);
          x2 = midBars.length ? midBars[0] : (mb.x2 + nextMb.x1) / 2;
        } else {
          const rightBars = barXs.filter((bx) => bx >= mb.x2 - 4);
          x2 = rightBars.length ? rightBars[rightBars.length - 1] : mb.x2 + 14;
        }
        if (x2 < x1 + 12) x2 = x1 + 12;
        rects.push({ m, x1, x2 });
      }

      const rowCells = [];
      const rowNoteheads = [];
      for (const r of rects) {
        rowCells.push(...buildMeasureCellsOnStaff(svg, wrap, g, r.m, r.x1, r.x2));
        rowNoteheads.push(...collectMeasureNoteheads(svg, wrap, g, r.m));

        const hl = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        hl.setAttribute("class", "loop-bar-highlight");
        hl.dataset.loopM = String(r.m);
        hl.setAttribute("x", String(r.x1));
        hl.setAttribute("y", String(y));
        hl.setAttribute("width", String(r.x2 - r.x1));
        hl.setAttribute("height", String(h));
        hl.setAttribute("rx", "4");
        hlLayer.appendChild(hl);

        const hit = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        hit.setAttribute("class", "loop-bar-hit");
        hit.dataset.loopM = String(r.m);
        hit.setAttribute("x", String(r.x1));
        hit.setAttribute("y", String(y));
        hit.setAttribute("width", String(r.x2 - r.x1));
        hit.setAttribute("height", String(h));
        hit.setAttribute("rx", "4");
        const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
        title.textContent =
          state.staffMode === "loop"
            ? `第 ${r.m + 1} 小節：點選或拖曳可框選重複播放`
            : `第 ${r.m + 1} 小節：點既有音符選取、點空位輸入對應鼓點、拖曳框選範圍`;
        hit.appendChild(title);
        hitLayer.appendChild(hit);
      }

      rowCells.sort((a, b) => a.tick - b.tick);
      staffRows.push({
        svg,
        wrap,
        y: top - 6,
        h: bot - top + 12,
        top,
        bot,
        lines,
        measures: rects,
        cells: rowCells,
        noteheads: rowNoteheads,
      });

      svg.insertBefore(hlLayer, svg.firstChild);
      svg.appendChild(hitLayer);
    }
  }
  renderStaffMeasureTools();
  paintLoopRangeHighlights();
}

function handleSingleMeasureTap(m) {
  const cur = activeLoopRange();
  if (!cur) {
    setLoopRange({ from: m, to: m });
  } else if (m >= cur.from && m <= cur.to) {
    // 2026-12-21R2：點目前選取範圍內的任一小節，就取消重複播放選取
    setLoopRange(null, { silent: true });
  } else if (cur.from === cur.to) {
    setLoopRange({ from: cur.from, to: m });
  } else {
    setLoopRange({ from: m, to: m });
  }
}


// 2026-12-21R6：點「第N小節」標籤選取整個小節
function staffLabelMeasureFromEvent(e) {
  const t = e.target;
  if (!t || !t.closest) return null;
  const lab = t.closest("[data-label-m]");
  if (!lab) return null;
  const m = Number(lab.dataset.labelM);
  return Number.isFinite(m) && m >= 0 && m < state.groove.measures ? m : null;
}

function selectWholeMeasureFromLabel(m) {
  const g = state.groove;
  const start = m * g.top * EDIT_TPB;
  const end = start + g.top * EDIT_TPB;
  const lastCell = editCellAt(end - 1, g).tick;
  state.editSel = { a: start, b: lastCell, inst: null };
  paintGrid();
  paintLoopRangeHighlights();
}

// 2026-12-21R6：滑鼠移到五線譜上時，在即將點擊的線或間、時間位置顯示藍色標示
function hideStaffHoverHint() {
  document.querySelectorAll("#sheet svg .staff-hover-layer").forEach((el) => el.remove());
}

function staffPitchY(lines, step) {
  return lines.line1Y - step * lines.halfStep;
}

function updateStaffHoverHint(e) {
  if ((e.pointerType && e.pointerType !== "mouse") || state.staffMode === "loop") { hideStaffHoverHint(); return; }
  if (e.buttons) { hideStaffHoverHint(); return; }
  if (e.target && e.target.closest && e.target.closest(".staff-bar-tools-layer, button, [data-label-m]")) { hideStaffHoverHint(); return; }
  const hit = staffHitAtPoint(e.clientX, e.clientY, { strict: true, pointerType: "mouse" });
  if (!hit || !hit.cell || !hit.row.lines) { hideStaffHoverHint(); return; }
  hideStaffHoverHint();
  const row = hit.row;
  const lines = row.lines;
  const svg = row.svg;
  let cy;
  let onLine;
  let x1;
  let x2;
  // 2026-12-21R8：藍色標示只看滑鼠所在的線或間；Hi-hat 叉號（含符桿）的範圍往下蓋到第五線，
  // 不能因為滑鼠在第五線上、剛好在叉號下方就跳到叉號上。只有音符本身就在滑鼠那一線／間時才框住音符。
  const targetCy = hit.drumTarget ? staffPitchY(lines, hit.drumTarget.step) : null;
  const noteOnTarget = !!(hit.note && targetCy != null && Math.abs(hit.note.cy - targetCy) < lines.halfStep * 0.5);
  if (hit.note && (noteOnTarget || targetCy == null)) {
    cy = hit.note.cy;
    x1 = hit.note.x1 - 3;
    x2 = hit.note.x2 + 3;
    const fStep = (lines.line1Y - cy) / lines.halfStep;
    onLine = Math.abs(fStep - Math.round(fStep)) < 0.25 && Math.round(fStep) % 2 === 0;
  } else {
    if (!hit.drumTarget) return;
    cy = staffPitchY(lines, hit.drumTarget.step);
    onLine = hit.drumTarget.step % 2 === 0;
    x1 = hit.cell.x1 + 1;
    x2 = hit.cell.x2 - 1;
    if (x2 - x1 < 10) { const mid = (x1 + x2) / 2; x1 = mid - 6; x2 = mid + 6; }
  }
  const layer = document.createElementNS("http://www.w3.org/2000/svg", "g");
  layer.setAttribute("class", "staff-hover-layer");
  const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  const h = onLine ? lines.halfStep * 0.9 : lines.stepY * 0.86;
  rect.setAttribute("class", "staff-hover-hint" + (hit.note && (noteOnTarget || targetCy == null) ? " on-note" : ""));
  rect.setAttribute("x", x1.toFixed(2));
  rect.setAttribute("y", (cy - h / 2).toFixed(2));
  rect.setAttribute("width", Math.max(8, x2 - x1).toFixed(2));
  rect.setAttribute("height", h.toFixed(2));
  rect.setAttribute("rx", "2");
  layer.appendChild(rect);
  if (onLine) {
    const ln = document.createElementNS("http://www.w3.org/2000/svg", "line");
    ln.setAttribute("class", "staff-hover-line");
    ln.setAttribute("x1", x1.toFixed(2));
    ln.setAttribute("x2", (x1 + Math.max(8, x2 - x1)).toFixed(2));
    ln.setAttribute("y1", cy.toFixed(2));
    ln.setAttribute("y2", cy.toFixed(2));
    layer.appendChild(ln);
  }
  svg.appendChild(layer);
}

function bindSheetLoopSelect() {
  const sheet = $("sheet");
  const sheetWrap = $("sheetWrap");
  if (!sheet) return;
  let drag = null;

  const hitMeasureAt = (x, y) => {
    const el = document.elementFromPoint(x, y);
    const hit = el && el.closest && el.closest(".loop-bar-hit");
    return hit ? Number(hit.dataset.loopM) : null;
  };

  sheet.addEventListener("pointerdown", (e) => {
    if (e.button && e.button !== 0) return;

    if (e.target && e.target.closest && e.target.closest(".staff-bar-tools-layer, button")) return;

    const labelM = staffLabelMeasureFromEvent(e);
    if (labelM != null) {
      e.preventDefault();
      hideStaffHoverHint();
      if (false) handleSingleMeasureTap(labelM);
      else {
        selectWholeMeasureFromLabel(labelM);
        // 20261222R16：循環開啟時，點「第N小節」標籤直接把該小節設為循環區間
        if (transport.looping) {
          const cur = activeLoopRange();
          loopFollowsSel = true;
          if (e.shiftKey && cur) setLoopRange({ from: cur.from, to: labelM }, { silent: true });
          else setLoopRange({ from: labelM, to: labelM }, { silent: true });
        }
      }
      return;
    }

    if (true) {
      const hit = staffHitAtPoint(e.clientX, e.clientY, { strict: true, pointerType: e.pointerType || "mouse" });
      if (!hit || !hit.cell) {
        if (state.editSel) {
          state.editSel = null;
          paintGrid();
          paintLoopRangeHighlights();
        }
        return;
      }
      e.preventDefault();
      // 2026-12-21R8：與藍色停留標示一致——只有音符本身在滑鼠所指的線／間上才算點到音符；
      // 在第五線上（即使上方是 Hi-hat 叉號的符桿）點擊，視為在第五線輸入 Ride。
      let clickNote = hit.note;
      if (clickNote && !clickNote.rest && hit.drumTarget && hit.row.lines) {
        const tCy = staffPitchY(hit.row.lines, hit.drumTarget.step);
        if (Math.abs(clickNote.cy - tCy) >= hit.row.lines.halfStep * 0.5) clickNote = null;
      }
      const startTick = clickNote ? clickNote.tick : hit.cell.tick;
      drag = {
        mode: "edit",
        pointerId: e.pointerId,
        pointerType: e.pointerType || "mouse",
        startTick,
        curTick: startTick,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
        hitNote: clickNote,
        drumTarget: hit.drumTarget,
      };
      try {
        sheet.setPointerCapture(e.pointerId);
      } catch {}
      paintStaffEditSelection({ a: startTick, b: startTick });
      return;
    }

    const hit = e.target && e.target.closest && e.target.closest(".loop-bar-hit");
    if (!hit) {
      if (state.loopRange) setLoopRange(null);
      return;
    }
    const m = Number(hit.dataset.loopM);
    if (!Number.isFinite(m)) return;
    drag = {
      mode: "loop",
      pointerId: e.pointerId,
      pointerType: e.pointerType || "mouse",
      startM: m,
      curM: m,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      scrolled: false,
    };
    if (drag.pointerType === "mouse") {
      paintLoopRangeHighlights({ from: m, to: m });
    }
  });

  if (sheetWrap) {
    sheetWrap.addEventListener("pointerdown", (e) => {
      if (e.button && e.button !== 0) return;
      if (e.target.closest("#sheet")) return;
      if (e.target.closest("button, a, input, select, textarea, label")) return;
      if (state.editSel) {
        state.editSel = null;
        paintGrid();
        paintLoopRangeHighlights();
      }
    });
  }

  window.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
    if (drag.mode === "edit") {
      if (dist > 3) drag.moved = true;
      const cell = staffCellAtPoint(e.clientX, e.clientY, { strict: false });
      if (cell && cell.tick !== drag.curTick) {
        drag.curTick = cell.tick;
        paintStaffEditSelection({ a: drag.startTick, b: drag.curTick });
      }
      return;
    }
    if (drag.pointerType !== "mouse") {
      if (dist > 12) drag.scrolled = true;
      return;
    }
    if (dist > 5) drag.moved = true;
    const m = hitMeasureAt(e.clientX, e.clientY);
    if (m != null && m !== drag.curM) {
      drag.curM = m;
      paintLoopRangeHighlights({ from: drag.startM, to: drag.curM });
    }
  });

  const finish = (e, cancelled = false) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    if (d.mode === "edit") {
      try {
        if (sheet.hasPointerCapture && sheet.hasPointerCapture(d.pointerId)) {
          sheet.releasePointerCapture(d.pointerId);
        }
      } catch {}
      if (cancelled) {
        paintStaffEditSelection();
        return;
      }
      if (d.moved && d.curTick !== d.startTick) {
        state.editSel = { a: Math.min(d.startTick, d.curTick), b: Math.max(d.startTick, d.curTick), inst: null };
        paintGrid();
        paintLoopRangeHighlights();
        syncLoopWithEditSel();
        return;
      }
      if (d.hitNote && d.hitNote.rest) {
        const rv = d.hitNote.voice || null;
        state.editSel = { a: d.hitNote.tick, b: d.hitNote.tick, inst: null, voice: rv, rest: true, restVoice: rv || (state.groove.split ? "hands" : "all"), cursor: d.drumTarget ? { step: d.drumTarget.step, inst: d.drumTarget.inst, value: d.drumTarget.value, label: d.drumTarget.label } : null };
        paintGrid();
        paintLoopRangeHighlights();
        return;
      }
      if (d.hitNote) {
        state.editSel = { a: d.hitNote.tick, b: d.hitNote.tick, inst: d.hitNote.inst || null, drumLabel: cymbalLabelFromPitch(d.hitNote.dataName), voice: d.hitNote.voice || null };
        paintGrid();
        paintLoopRangeHighlights();
        return;
      }
      // 20261221R13：比照 Guitar Pro，點五線譜空白處只移動游標、記住線／間，按 Enter 才輸入
      if (d.drumTarget && !d.moved) {
        const dt = d.drumTarget;
        state.editSel = { a: d.startTick, b: d.startTick, inst: dt.inst, drumLabel: dt.inst === "hh" ? dt.label : null, voice: state.groove.split ? (dt.inst === "kick" ? "feet" : "hands") : null, cursor: { step: dt.step, inst: dt.inst, value: dt.value, label: dt.label } };
        paintGrid();
        paintLoopRangeHighlights();
        return;
      }
      state.editSel = null;
      paintGrid();
      paintLoopRangeHighlights();
      return;
    }
    if (cancelled || d.scrolled) {
      paintLoopRangeHighlights();
      return;
    }
    loopFollowsSel = false;
    if (d.pointerType === "mouse" && d.curM !== d.startM) {
      setLoopRange({ from: d.startM, to: d.curM }, { silent: true });
    } else {
      handleSingleMeasureTap(d.startM);
    }
  };

  window.addEventListener("pointerup", (e) => finish(e, false));
  window.addEventListener("pointercancel", (e) => finish(e, true));
}



// ---- 2026-12-21R1：編輯選取（剪下／複製／貼上）與任意位置插入空白小節 ----
// ---- 2026-12-21R3：選取單位改為 tick（每拍 24 點），可只選一個格子（八分、十六分、三十二分、連音格） ----

function editTotalTicks(g = state.groove) {
  return g.measures * g.top * EDIT_TPB;
}

/** 所有看得到的格子：{ tick, gb, c, cells, step } */
function editCells(g = state.groove) {
  const out = [];
  for (let gb = 0; gb < g.measures * g.top; gb++) {
    const cells = M.cellsPerBeatAt(g, gb);
    const step = EDIT_TPB / cells;
    for (let c = 0; c < cells; c++) out.push({ tick: gb * EDIT_TPB + c * step, gb, c, cells, step });
  }
  return out;
}

/** 包含 tick t 的格子（取起點不晚於 t 的最後一格） */
function editCellAt(t, g = state.groove) {
  const list = editCells(g);
  let found = list[0];
  for (const cell of list) {
    if (cell.tick <= t) found = cell;
    else break;
  }
  return found;
}

function editCellFromStoredIndex(i, g = state.groove) {
  const stored = M.storedTicksPerBeat(g);
  const gb = Math.floor(i / stored);
  const within = i - gb * stored;
  const tick = gb * EDIT_TPB + Math.round((within * EDIT_TPB) / stored);
  return editCellAt(tick, g);
}

function clampEditSel() {
  if (!state.editSel) return;
  const total = editTotalTicks();
  if (state.editSel.a >= total || state.editSel.b >= total) {
    state.editSel = null;
  }
}

/** 回傳 { a, b, start, end }：a、b 為頭尾格子的起點 tick，start..end 為實際範圍 [start, end) */
function activeEditSel(g = state.groove) {
  if (!state.editSel || !g) return null;
  const total = editTotalTicks(g);
  let a = Math.min(state.editSel.a, state.editSel.b);
  let b = Math.max(state.editSel.a, state.editSel.b);
  if (a >= total) return null;
  b = Math.min(b, total - 1);
  const last = editCellAt(b, g);
  // 20261222R15：選中的休止符用實際起點，不吸附到格子
  const keepRest = state.editSel && state.editSel.rest && state.editSel.a === state.editSel.b;
  a = keepRest ? a : editCellAt(a, g).tick;
  b = keepRest ? b : last.tick;
  return { a, b, start: a, end: keepRest ? b + 1 : Math.min(total, b + last.step) };
}

function isBeatEditSelected(gb) {
  const s = activeEditSel();
  if (!s) return false;
  const bs = gb * EDIT_TPB;
  return s.start <= bs && s.end >= bs + EDIT_TPB;
}

function isCellEditSelected(tick, step) {
  const s = activeEditSel();
  return !!(s && tick >= s.start && tick + step <= s.end);
}

function isMeasureWholeEditSelected(g, m) {
  const s = activeEditSel(g);
  if (!s) return false;
  const start = m * g.top * EDIT_TPB;
  const end = start + g.top * EDIT_TPB;
  return s.start <= start && s.end >= end;
}

function editCellName(cells) {
  return { 2: "八分音符", 4: "十六分音符", 8: "三十二分音符", 3: "三連音的一格", 6: "六連音的一格" }[cells] || "一格";
}

function editPosLabel(g, tick, { withCell = true } = {}) {
  const cell = editCellAt(tick, g);
  const m = Math.floor(cell.gb / g.top) + 1;
  const b = (cell.gb % g.top) + 1;
  let s = "第 " + m + " 小節第 " + b + " 拍";
  if (withCell) s += "第 " + (cell.c + 1) + " 格";
  return s;
}

function editLenLabel(len) {
  const beats = len / EDIT_TPB;
  if (Number.isInteger(beats)) return beats + " 拍";
  const names = [];
  // 以常見長度描述
  const table = [[12, "八分音符"], [6, "十六分音符"], [3, "三十二分音符"], [8, "三連音一格"], [4, "六連音一格"], [16, "附點八分音符"]];
  for (const [t, n] of table) if (t === len) return "1 個" + n + "長";
  const q = Math.floor(beats * 100) / 100;
  return q + " 拍長";
}

// 20261222R15：休止符位置標籤，起點不在格子上時顯示到十六分／三十二分
function restPosLabel(g, tick) {
  const barTicks = g.top * EDIT_TPB;
  const m = Math.floor(tick / barTicks);
  const t = tick - m * barTicks;
  const beat = Math.floor(t / EDIT_TPB);
  const within = t - beat * EDIT_TPB;
  let unit = 12, name = "八分音符";
  if (within % 12 !== 0) { if (within % 6 === 0) { unit = 6; name = "十六分音符"; } else { unit = 3; name = "三十二分音符"; } }
  const idx = Math.floor(within / unit) + 1;
  return "第 " + (m + 1) + " 小節第 " + (beat + 1) + " 拍第 " + idx + " 格（1 格＝" + name + "）";
}

function formatEditSelLabel(g, s) {
  if (state.editSel && state.editSel.rest && state.editSel.a === state.editSel.b) return restPosLabel(g, state.editSel.a);
  const top = g.top || 4;
  const len = s.end - s.start;
  const first = editCellAt(s.start, g);
  const last = editCellAt(s.b, g);
  if (s.start % EDIT_TPB === 0 && len % EDIT_TPB === 0) {
    const from = s.start / EDIT_TPB;
    const to = s.end / EDIT_TPB - 1;
    const count = to - from + 1;
    const m1 = Math.floor(from / top) + 1;
    const b1 = (from % top) + 1;
    const m2 = Math.floor(to / top) + 1;
    const b2 = (to % top) + 1;
    if (from % top === 0 && count % top === 0) {
      const bars = count / top;
      return bars === 1 ? "第 " + m1 + " 小節（" + count + " 拍）" : "第 " + m1 + "–" + m2 + " 小節（共 " + bars + " 小節）";
    }
    if (m1 === m2) {
      return b1 === b2 ? "第 " + m1 + " 小節 第 " + b1 + " 拍" : "第 " + m1 + " 小節 第 " + b1 + "–" + b2 + " 拍（" + count + " 拍）";
    }
    return "第 " + m1 + " 小節第 " + b1 + " 拍 ～ 第 " + m2 + " 小節第 " + b2 + " 拍（共 " + count + " 拍）";
  }
  if (s.a === s.b) {
    return editPosLabel(g, s.a) + "（1 格＝" + editCellName(first.cells) + "）";
  }
  return editPosLabel(g, s.a) + " ～ " + editPosLabel(g, s.b) + "（共 " + editLenLabel(len) + "）";
}

function clipLenLabel(clip) {
  const span = M.spanFromBeatClip(clip);
  return span ? editLenLabel(span.len) : "";
}

// 2026-12-21R6：下方複製貼上與點格子選取工具列已移除，改在五線譜上操作。

function toggleEditSelectMeasure(m) {
  const g = state.groove;
  const start = m * g.top * EDIT_TPB;
  const end = start + g.top * EDIT_TPB;
  const lastCell = editCellAt(end - 1, g).tick;
  const cur = activeEditSel(g);
  if (!cur) {
    state.editSel = { a: start, b: lastCell };
  } else if (cur.start === start && cur.end === end) {
    state.editSel = null;
  } else if (cur.start % (g.top * EDIT_TPB) === 0 && (cur.end - cur.start) % (g.top * EDIT_TPB) === 0) {
    // 原本選整個小節 -> 再點另一小節擴展成連續多小節
    const lastOf = (tickEnd) => editCellAt(tickEnd - 1, g).tick;
    state.editSel = { a: Math.min(cur.start, start), b: lastOf(Math.max(cur.end, end)) };
  } else {
    state.editSel = { a: start, b: lastCell };
  }
  paintGrid();
  paintLoopRangeHighlights();
}

function toggleEditSelectBeat(gb) {
  const g = state.groove;
  const start = gb * EDIT_TPB;
  const lastCell = editCellAt(start + EDIT_TPB - 1, g).tick;
  const cur = activeEditSel(g);
  if (!cur) {
    state.editSel = { a: start, b: lastCell };
  } else if (cur.start === start && cur.end === start + EDIT_TPB) {
    state.editSel = null;
  } else if (cur.start % EDIT_TPB === 0 && (cur.end - cur.start) % EDIT_TPB === 0 && cur.end - cur.start === EDIT_TPB) {
    // 原本選單一拍 -> 再點另一拍擴展成連續拍段（可跨小節）
    const lo = Math.min(cur.start, start);
    const hiEnd = Math.max(cur.end, start + EDIT_TPB);
    state.editSel = { a: lo, b: editCellAt(hiEnd - 1, g).tick };
  } else {
    state.editSel = { a: start, b: lastCell };
  }
  paintGrid();
  paintLoopRangeHighlights();
}

/** R3：點格子選取 */
function pickEditCell(cell) {
  const g = state.groove;
  const cur = activeEditSel(g);
  if (state.cellPick === "end" && cur) {
    if (cell.tick >= cur.a) state.editSel = { a: cur.a, b: cell.tick };
    else state.editSel = { a: cell.tick, b: cur.b };
  } else {
    state.editSel = { a: cell.tick, b: cell.tick };
    state.cellPick = "end";
  }
  paintGrid();
  paintLoopRangeHighlights();
}

function copyEditSelection() {
  const g = state.groove;
  const sel = activeEditSel(g);
  if (!sel) {
    toast("請先選取要複製的範圍");
    return;
  }
  state.clipboard = M.copySpan(g, sel.start, sel.end - sel.start);
  paintGrid();
  paintLoopRangeHighlights();
  toast("已複製：" + formatEditSelLabel(g, sel) + "（含鼓點、重音、手法與歌詞）");
}

function cutEditSelection() {
  const g = state.groove;
  const sel = activeEditSel(g);
  if (!sel) {
    toast("請先選取要剪下的範圍");
    return;
  }
  state.clipboard = M.copySpan(g, sel.start, sel.end - sel.start);
  const label = formatEditSelLabel(g, sel);
  const next = M.clearSpan(g, sel.start, sel.end - sel.start);
  commit(next);
  toast("已剪下：" + label + "（原位置已清空，可按復原還原）");
}

function pasteAtEditSelection() {
  const g = state.groove;
  const sel = activeEditSel(g);
  if (!state.clipboard) {
    toast("剪貼簿是空的，請先複製或剪下");
    return;
  }
  if (!sel) {
    toast("請先選要貼上的起始位置");
    return;
  }
  const res = M.pasteSpan(g, sel.start, state.clipboard);
  if (res.error) {
    toast(res.error, 4200);
    return;
  }
  const span = M.spanFromBeatClip(state.clipboard);
  const endCell = editCellAt(Math.max(res.startTick, res.endTick - 1), res.groove);
  state.editSel = { a: res.startTick, b: endCell.tick };
  commit(res.groove);
  const extra = res.addedMeasures > 0 ? "（自動補了 " + res.addedMeasures + " 個小節）" : "";
  const divs = res.changedDivs && res.changedDivs.length
    ? "；" + res.changedDivs.map((gb) => "第 " + (Math.floor(gb / g.top) + 1) + " 小節第 " + ((gb % g.top) + 1) + " 拍").join("、") + "的格子已改細，讓貼上的音符位置正確"
    : "";
  toast("已覆蓋貼上到 " + editPosLabel(res.groove, res.startTick) + " 開始的 " + editLenLabel(span.len) + extra + divs, divs ? 4200 : 2400);
}

function insertBlankMeasureAt(atIndex) {
  const g = state.groove;
  if (g.measures >= M.MAX_MEASURES) {
    toast("已達 " + M.MAX_MEASURES + " 小節上限，無法再新增小節", 3200);
    return;
  }
  const res = M.insertBlankMeasure(g, atIndex);
  if (res.error) {
    toast(res.error, 3200);
    return;
  }
  // 同步調整已框選的重複播放範圍與編輯選取範圍，避免錯位
  if (state.loopRange) {
    const idx = res.insertedAt;
    if (idx <= state.loopRange.from) {
      state.loopRange = { from: state.loopRange.from + 1, to: state.loopRange.to + 1 };
    } else if (idx <= state.loopRange.to) {
      state.loopRange = { from: state.loopRange.from, to: state.loopRange.to + 1 };
    }
  }
  if (state.editSel) {
    const cutTick = res.insertedAt * g.top * EDIT_TPB;
    const shift = g.top * EDIT_TPB;
    const a = state.editSel.a;
    const b = state.editSel.b;
    if (cutTick <= a) {
      state.editSel = { a: a + shift, b: b + shift };
    } else if (cutTick <= b) {
      state.editSel = { a, b: b + shift };
    }
  }
  commit(res.groove);
  const where = res.insertedAt === 0 ? "第 1 小節前面" : "第 " + res.insertedAt + " 小節後面";
  toast("已在" + where + "插入 1 個空白小節（目前共 " + res.groove.measures + " 小節）");
}

// 20261222R15：記住「最近使用的輸入時值」（四分＝24）。剛打開頁面時是四分音符；
// 使用者用 ＋／－／附點改過時值、或輸入過音符之後，下一次按 Enter 輸入就沿用這個時值。
const inputDurMemory = { units: 24, touched: false };
function rememberInputDur(units) {
  if (units > 0) { inputDurMemory.units = units; inputDurMemory.touched = true; }
}

function selVoiceInst() {
  return state.editSel && state.editSel.a === state.editSel.b ? state.editSel.inst || null : null;
}

function durationToastSuffix(g, tick) {
  const m = Math.floor(tick / (g.top * EDIT_TPB));
  const st = M.measureDurationStatus(g)[m];
  if (st && st.over) return "；第 " + (m + 1) + " 小節拍數超過拍號，已用紅色標示";
  if (st && st.under) return "；第 " + (m + 1) + " 小節拍數不足拍號，已用紅色標示";
  return "";
}

// 2026-12-21R11：比照 Guitar Pro，只改選到那顆音的時值，不會多出一顆音。
function applyDurationChange(dir) {
  const g = state.groove;
  if (g) promoteRestSelection(g);
  const sel = activeEditSel(g);
  if (!sel) {
    toast("請先在五線譜點選音符或框選範圍");
    return;
  }
  const inst = selVoiceInst();
  if (sel.a !== sel.b) {
    // 範圍選取：對範圍內每一顆音各自改變時值（不會新增音符）
    let next = g;
    let any = false;
    for (const c of editCells(g)) {
      if (c.tick < sel.start || c.tick >= sel.end) continue;
      const r = M.changeNoteDurationGP(next, c.tick, dir > 0 ? "finer" : "wider", null);
      if (r.changed) { next = r.groove; any = true; }
    }
    if (!any) {
      const r0 = M.changeSelectionDuration(g, sel.start, sel.end - sel.start, dir, { inst: null });
      if (r0.changed && r0.gridOnlyChanged) { commit(r0.groove); return; }
      toast(dir > 0 ? "選取範圍內沒有可以再變細的音符" : "選取範圍內沒有可以再變寬的音符", 1800);
      return;
    }
    commit(next);
    toast(dir > 0 ? "選取範圍內的音符時值已變細（可按復原還原）" : "選取範圍內的音符時值已變寬（可按復原還原）", 1600);
    return;
  }
  if (state.editSel && state.editSel.rest) {
    const rr = M.changeRestDurationGP(g, sel.start, dir > 0 ? "finer" : "wider", state.editSel.restVoice || null);
    if (!rr.changed) {
      toast("這個休止符目前是" + M.durationName(rr.cur) + (dir > 0 ? "，已經是最細的時值" : "，已經是最寬的時值"), 2000);
      return;
    }
    state.editSel = { ...state.editSel, a: rr.start, b: rr.start };
    rememberInputDur(rr.want);
    commit(rr.groove);
    toast("已把休止符從" + M.durationName(rr.cur) + (dir > 0 ? "變細成" : "變寬成") + M.durationName(rr.want) + durationToastSuffix(rr.groove, rr.start) + "（可按復原還原）", 2200);
    return;
  }
  const res = M.changeNoteDurationGP(g, sel.start, dir > 0 ? "finer" : "wider", inst);
  if (!res.changed) {
    if (res.reason === "rest") {
      // 選到休止符／空白格：沿用原本調整這一拍分格細度的做法
      const r0 = M.changeSelectionDuration(g, sel.start, sel.end - sel.start, dir, { inst });
      if (r0.changed) { commit(r0.groove); return; }
      toast(dir > 0 ? "這一格是休止符，這一拍的格子已經最細" : "這一格是休止符，這一拍的格子已經最寬", 1800);
      return;
    }
    const curName = M.durationName(res.cur);
    toast(dir > 0 ? "這個音符目前是" + curName + "，已經是最細的時值" : "這個音符目前是" + curName + "，已經是最寬的時值", 2000);
    return;
  }
  // 20261222R15：改時值後保留游標記住的鼓件，移到下一格按 Enter 才能繼續輸入同一個鼓
  state.editSel = { a: sel.start, b: sel.start, inst, drumLabel: state.editSel ? state.editSel.drumLabel : null, voice: state.editSel ? state.editSel.voice : null, ...(state.editSel && state.editSel.cursor ? { cursor: state.editSel.cursor } : {}) };
  rememberInputDur(res.want);
  commit(res.groove);
  toast("已把" + M.durationName(res.cur) + (dir > 0 ? "變細成" : "變寬成") + M.durationName(res.want) + durationToastSuffix(res.groove, sel.start) + "（可按復原還原）", 2200);
}

function applyDotToggle() {
  const g = state.groove;
  if (g) promoteRestSelection(g);
  const sel = activeEditSel(g);
  if (!sel) {
    toast("請先在五線譜點選音符");
    return;
  }
  if (sel.a === sel.b && state.editSel && state.editSel.rest) {
    const rr = M.changeRestDurationGP(g, sel.start, "dot", state.editSel.restVoice || null);
    if (!rr.changed) { toast("這個休止符目前是" + M.durationName(rr.cur) + "，不能切換附點", 2000); return; }
    state.editSel = { ...state.editSel, a: rr.start, b: rr.start };
    rememberInputDur(rr.want);
    commit(rr.groove);
    toast((rr.want > rr.cur ? "已加上附點：休止符 " : "已取消附點：休止符 ") + M.durationName(rr.cur) + " → " + M.durationName(rr.want) + durationToastSuffix(rr.groove, rr.start) + "（可按復原還原）", 2200);
    return;
  }
  const inst = selVoiceInst();
  let next = g;
  let any = false;
  let last = null;
  for (const c of editCells(g)) {
    if (c.tick < sel.start || c.tick >= sel.end) continue;
    const r = M.changeNoteDurationGP(next, c.tick, "dot", sel.a === sel.b ? inst : null);
    if (r.changed) { next = r.groove; any = true; last = r; }
  }
  if (!any) {
    toast("選取位置沒有可以加附點的音符", 1600);
    return;
  }
  rememberInputDur(last.want);
  commit(next);
  const added = last.want > last.cur;
  toast((added ? "已加上附點：" : "已取消附點：") + M.durationName(last.cur) + " → " + M.durationName(last.want) + durationToastSuffix(next, sel.start) + "（可按復原還原）", 2200);
}

function applyRestSelection() {
  const g = state.groove;
  const sel = activeEditSel(g);
  if (!sel) {
    toast("請先在五線譜點選音符或框選範圍");
    return;
  }
  const rinst = selVoiceInst();
  const res = g.split && rinst ? M.restNoteGP(g, sel.start, sel.end - sel.start, rinst) : M.restSpan(g, sel.start, sel.end - sel.start);
  if (!res.changed) {
    toast("選取位置已經是休止符", 1400);
    return;
  }
  commit(res.groove);
  toast("已變成休止符：" + formatEditSelLabel(res.groove, sel), 1600);
}

function applyDeleteSelection() {
  const g = state.groove;
  const sel = activeEditSel(g);
  if (!sel) return;
  const inst = state.editSel && state.editSel.a === state.editSel.b ? state.editSel.inst || null : null;
  const res = M.deleteDrumInSpan(g, sel.start, sel.end - sel.start, inst);
  if (!res.changed) return;
  commit(res.groove);
  toast(inst ? "已刪除 " + drumInstLabel(inst) : "已清空選取範圍鼓點", 1500);
}

// 2026-12-21R10：左右方向鍵移動選取游標
// - 尚未選取：選第 1 小節第 1 格
// - 單格：往左／右移一格，跨小節接續；到頭尾則停住
// - 範圍選取：左鍵收斂到範圍最左格，右鍵收斂到範圍最右格
// - Shift＋左右：固定錨點，往左／右延伸或縮回範圍
// 20261222R15：目前譜面上看得到的音符與休止符（依時間、聲部排序）
function visibleStaffEvents(g) {
  const out = [];
  staffRows.forEach((row, ri) => {
    if (!row.svg || !row.svg.isConnected) return;
    for (const r of row.measures || []) {
      for (const e of rowMeasureEvents(row, g, r.m)) out.push({ ...e, m: r.m, rowIdx: ri });
    }
  });
  // 20261222R15：依譜面上實際左右位置排序（前面的音加長把後面的音往右推、甚至推過下一條小節線時，
  // 模型起點的順序會和畫面上看到的左右順序不同），左右鍵才能照畫面由左到右移動
  out.sort((a, b) => a.rowIdx - b.rowIdx || a.cx - b.cx || a.tick - b.tick || (a.voice === "feet" ? 1 : 0) - (b.voice === "feet" ? 1 : 0));
  return out;
}
function eventMatchesVoice(e, voice) {
  if (!voice || voice === "all") return true;
  return e.voice === voice || e.voice === "all";
}
// 選取位置若正好是看得到的休止符起點，就當成選中該休止符
function promoteRestSelection(g) {
  const es = state.editSel;
  if (!es || es.rest || es.a !== es.b) return;
  const evs = visibleStaffEvents(g).filter((e) => e.tick === es.a);
  if (!evs.length || evs.some((e) => !e.rest)) return;
  const voice = es.voice && es.voice !== "all" ? es.voice : null;
  const rv = evs.find((e) => eventMatchesVoice(e, voice)) || evs[0];
  es.rest = true;
  es.restVoice = rv.voice === "all" ? null : rv.voice;
  es.inst = null;
}
function selectVisibleEvent(ev, extra = {}) {
  const isRest = !!ev.rest;
  const voice = ev.voice === "all" ? null : ev.voice;
  state.editSel = {
    a: ev.tick, b: ev.tick, inst: isRest ? null : (ev.inst || null),
    drumLabel: !isRest && ev.dataName ? cymbalLabelFromPitch(ev.dataName) : null,
    voice, navAnchor: ev.tick, navFocus: ev.tick,
    ...(isRest ? { rest: true, restVoice: voice || (state.groove.split ? "hands" : "all") } : {}),
    ...extra,
  };
}

function moveEditCursor(dir, extend) {
  const g = state.groove;
  if (!g) return;
  // 20261222R15：左右鍵只在譜上看得到的音符與休止符之間移動，不踩進看不見的細分空格
  const selVoice = state.editSel && g.split ? state.editSel.voice || null : null;
  let evs = visibleStaffEvents(g);
  // 20261222R15：左右鍵走所有聲部看得到的事件（同一時間點的上下聲部算一步），不因目前選的聲部跳過只在另一聲部出現的事件
  // 同一時間點多個聲部只算一步
  const steps = [];
  // 同一行、畫面上左右位置幾乎相同（同一個時間點的上下聲部）只算一步
  for (const e of evs) {
    const last = steps.length ? steps[steps.length - 1] : null;
    if (last && last.rowIdx === e.rowIdx && Math.abs(e.cx - last.cx) <= 6) { last.members.push(e); continue; }
    steps.push({ ...e, members: [e] });
  }
  if (steps.length) {
    const sel0 = state.editSel;
    const curTick = sel0 ? Math.min(sel0.a, sel0.b) : null;
    const endTick = sel0 ? Math.max(sel0.a, sel0.b) : null;
    // 20261222R15：找出目前選取在畫面上是第幾步。同一模型起點可能同時出現在兩個畫面位置
    // （例如被推到右邊的上聲部音符，與原位置的下聲部休止符），所以優先用聲部、休止符種類與游標所在小節分辨。
    const selVoiceNow = sel0 ? (sel0.voice || (sel0.rest ? sel0.restVoice : null) || null) : null;
    const cursorM = sel0 && sel0.cursor && Number.isFinite(sel0.cursor.m) ? sel0.cursor.m : null;
    const locate = (tick, hint) => {
      let cands = [];
      steps.forEach((st, i) => { if (st.members.some((e) => Math.abs(e.tick - tick) < 1e-6)) cands.push(i); });
      if (!cands.length) {
        let best = 0;
        steps.forEach((st, i) => { if (Math.abs(st.tick - tick) < Math.abs(steps[best].tick - tick)) best = i; });
        return best;
      }
      const narrow = (fn) => { const f = cands.filter(fn); if (f.length) cands = f; };
      if (hint && hint.rowIdx != null) narrow((i) => steps[i].rowIdx === hint.rowIdx && Math.abs(steps[i].cx - hint.cx) <= 6);
      if (cands.length > 1 && cursorM != null) narrow((i) => steps[i].members.some((e) => Math.abs(e.tick - tick) < 1e-6 && e.m === cursorM));
      if (cands.length > 1 && selVoiceNow && selVoiceNow !== "all") narrow((i) => steps[i].members.some((e) => Math.abs(e.tick - tick) < 1e-6 && eventMatchesVoice(e, selVoiceNow)));
      if (cands.length > 1 && sel0 && sel0.a === sel0.b) narrow((i) => steps[i].members.some((e) => Math.abs(e.tick - tick) < 1e-6 && !!e.rest === !!sel0.rest));
      return cands[0];
    };
    let idx;
    if (!sel0) idx = dir > 0 ? 0 : steps.length - 1;
    else if (extend) {
      const focusTick = sel0.navFocus != null ? sel0.navFocus : sel0.b;
      const hint = sel0.navFocusPos || null;
      const fi = locate(focusTick, hint);
      idx = Math.max(0, Math.min(steps.length - 1, fi + dir));
      const anchorTick = sel0.navAnchor != null ? sel0.navAnchor : sel0.a;
      state.editSel = { a: anchorTick, b: steps[idx].tick, inst: null, navAnchor: anchorTick, navFocus: steps[idx].tick, navFocusPos: { rowIdx: steps[idx].rowIdx, cx: steps[idx].cx } };
    } else {
      if (sel0.a !== sel0.b) {
        const lo = locate(curTick, null);
        const hi = locate(endTick, null);
        idx = dir > 0 ? Math.max(lo, hi) + 1 : Math.min(lo, hi) - 1;
        idx = Math.max(0, Math.min(steps.length - 1, idx));
      } else {
        const ci = locate(curTick, null);
        idx = Math.max(0, Math.min(steps.length - 1, ci + dir));
      }
      const keep = sel0.cursor || null;
      const st = steps[idx];
      // 同一步有多個聲部時，沿用原本選的聲部
      let pick = st;
      if (selVoiceNow && selVoiceNow !== "all") {
        const same = st.members.find((e) => eventMatchesVoice(e, selVoiceNow) && !!e.rest === !!st.rest) || st.members.find((e) => eventMatchesVoice(e, selVoiceNow));
        if (same) pick = same;
      }
      selectVisibleEvent(pick, keep ? { cursor: keep } : {});
    }
    paintGrid();
    paintLoopRangeHighlights();
    const hl0 = document.querySelector("#sheet svg .staff-sel-highlight");
    if (hl0 && hl0.scrollIntoView) { try { hl0.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch {} }
    return;
  }
  const cells = editCells(g);
  if (!cells.length) return;
  const idxOf = (t) => {
    const c = editCellAt(t, g);
    const i = cells.findIndex((x) => x.tick === c.tick);
    return i < 0 ? 0 : i;
  };
  const sel = state.editSel;
  let anchor;
  let focus;
  if (!sel) {
    anchor = focus = 0;
  } else {
    const ia = idxOf(sel.a);
    const ib = idxOf(sel.b);
    const lo = Math.min(ia, ib);
    const hi = Math.max(ia, ib);
    if (extend) {
      anchor = sel.navAnchor != null ? idxOf(sel.navAnchor) : ia;
      focus = sel.navFocus != null ? idxOf(sel.navFocus) : ib;
      focus = Math.max(0, Math.min(cells.length - 1, focus + dir));
    } else if (lo !== hi) {
      anchor = focus = dir > 0 ? hi : lo;
    } else {
      anchor = focus = Math.max(0, Math.min(cells.length - 1, lo + dir));
    }
  }
  const fa = cells[anchor].tick;
  const ff = cells[focus].tick;
  const keepCur = sel && sel.cursor && fa === ff ? sel.cursor : null;
  state.editSel = { a: fa, b: ff, inst: keepCur ? keepCur.inst : null, drumLabel: keepCur && keepCur.inst === "hh" ? keepCur.label : null, navAnchor: fa, navFocus: ff, cursor: keepCur };
  paintGrid();
  paintLoopRangeHighlights();
  const hl = document.querySelector("#sheet svg .staff-sel-highlight");
  if (hl && hl.scrollIntoView) {
    try { hl.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch {}
  }
}

// 20261221R13：Enter 在游標位置輸入／切換鼓點；上下方向鍵在線／間之間移動游標
function cursorStepForSelection() {
  const es = state.editSel;
  if (!es) return null;
  if (es.cursor) return es.cursor.step;
  const inst = es.inst;
  if (!inst) return null;
  if (inst === "hh") {
    const lab = es.drumLabel || "";
    if (/Ride/.test(lab)) return 8;
    if (/Crash/.test(lab)) return 10;
    return 9;
  }
  const f = STAFF_DRUM_STEPS.find((x) => x.inst === inst && !(inst === "kick" && x.value === "splash"));
  return f ? f.step : null;
}

function setCursorStep(step) {
  const es = state.editSel;
  if (!es) return;
  const item = STAFF_DRUM_STEPS.find((x) => x.step === step);
  if (!item) return;
  const tick = Math.min(es.a, es.b);
  state.editSel = { a: tick, b: tick, inst: item.inst, drumLabel: item.inst === "hh" ? item.label : null, voice: state.groove.split ? (item.inst === "kick" ? "feet" : "hands") : null, cursor: { step: item.step, inst: item.inst, value: item.value, label: item.label } };
  paintGrid();
  paintLoopRangeHighlights();
}

function moveCursorVertical(dir) {
  if (!state.editSel) {
    state.editSel = { a: 0, b: 0, inst: null };
  }
  const steps = STAFF_DRUM_STEPS.map((x) => x.step).sort((a, b) => a - b);
  let cur = cursorStepForSelection();
  if (cur == null) cur = dir > 0 ? steps[0] - 1 : steps[steps.length - 1] + 1;
  // dir > 0：往上（step 變大）
  let next = null;
  if (dir > 0) next = steps.find((x) => x > cur);
  else next = [...steps].reverse().find((x) => x < cur);
  if (next == null) next = cur;
  if (!steps.includes(cur) && next === cur) next = dir > 0 ? steps[0] : steps[steps.length - 1];
  setCursorStep(next);
}

function enterInputAtCursor() {
  const g = state.groove;
  const es = state.editSel;
  if (!es) return;
  const tick = Math.min(es.a, es.b);
  let cur = es.cursor;
  if (!cur) {
    const st = cursorStepForSelection();
    const item = st == null ? null : STAFF_DRUM_STEPS.find((x) => x.step === st);
    if (!item) return;
    cur = { step: item.step, inst: item.inst, value: item.value, label: item.label };
  }
  const hadNoteBefore = M.voiceSoundingAtTick(g, tick, cur.inst);
  const res = M.inputDrumAtTick(g, tick, { inst: cur.inst, value: cur.value, label: cur.label });
  const keep = { a: tick, b: tick, inst: cur.inst, drumLabel: cur.inst === "hh" ? cur.label : null, voice: g.split ? (cur.inst === "kick" ? "feet" : "hands") : null, cursor: cur };
  if (res.changed) {
    // 20261222R15：新輸入的音符沿用最近使用的時值，並把游標移到這顆音結束的位置，
    // 老師可以一直按 Enter（或方向鍵＋Enter）連續輸入同樣時值的音符。
    let groove = res.groove;
    let durText = "";
    if (!hadNoteBefore) {
      const ap = M.applyInputDuration(groove, tick, cur.inst, inputDurMemory.units, { hadNoteBefore });
      if (ap.changed) {
        groove = ap.groove;
        durText = "・" + M.durationName(ap.want);
        rememberInputDur(inputDurMemory.units);
      }
    }
    // 游標留在剛輸入的音符上，方便接著用 ＋／－／附點調整時值（調整後會記成最近使用時值）
    state.editSel = keep;
    commit(groove);
    preview(cur.inst, cur.value);
    toast("已輸入：" + cur.label + durText + "（" + editPosLabel(groove, tick) + "）", 1600);
    return;
  }
  // 已經有這個鼓點：切換關閉
  const del = cur.inst === "kick" ? M.deleteKickPartAtTick(g, tick, cur.value) : M.deleteDrumInSpan(g, tick, 1, cur.inst);
  state.editSel = keep;
  if (del.changed) {
    commit(del.groove);
    toast("已關閉：" + cur.label + "（" + editPosLabel(del.groove, tick) + "）", 1600);
  } else {
    paintGrid();
    paintLoopRangeHighlights();
  }
}

function bindEditClipboardKeys() {
  document.addEventListener("keydown", (e) => {
    if (e.isComposing || spaceTypes(e.target)) return;
    if (e.key === "Escape" && state.editSel) {
      state.editSel = null;
      paintGrid();
      paintLoopRangeHighlights();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "c" && state.editSel) {
        e.preventDefault();
        copyEditSelection();
      } else if (k === "x" && state.editSel) {
        e.preventDefault();
        cutEditSelection();
      } else if (k === "v" && state.editSel && state.clipboard) {
        e.preventDefault();
        pasteAtEditSelection();
      }
      return;
    }
    // 2026-12-21R10：五線譜編輯模式用左右方向鍵移動選取游標（比照 Guitar Pro），不再調整速度
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.altKey && !e.ctrlKey && !e.metaKey && state.staffMode !== "loop") {
      const ae = document.activeElement;
      if (ae && (/INPUT|TEXTAREA|SELECT/.test(ae.tagName) || ae.isContentEditable)) return;
      e.preventDefault();
      moveEditCursor(e.key === "ArrowRight" ? 1 : -1, e.shiftKey);
      return;
    }
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.altKey && !e.ctrlKey && !e.metaKey && state.staffMode !== "loop") {
      const ae = document.activeElement;
      if (ae && (/INPUT|TEXTAREA|SELECT/.test(ae.tagName) || ae.isContentEditable)) return;
      e.preventDefault();
      moveCursorVertical(e.key === "ArrowUp" ? 1 : -1);
      return;
    }
    if (e.key === "Enter" && !e.altKey && !e.ctrlKey && !e.metaKey && state.staffMode !== "loop" && state.editSel) {
      const ae = document.activeElement;
      if (ae && (/INPUT|TEXTAREA|SELECT|BUTTON|A/.test(ae.tagName) || ae.isContentEditable)) return;
      e.preventDefault();
      enterInputAtCursor();
      return;
    }
    if (e.altKey || !state.editSel) return;
    if (e.key === "+" || e.key === "=" || e.code === "NumpadAdd") {
      e.preventDefault();
      applyDurationChange(+1);
    } else if (e.key === "-" || e.key === "_" || e.code === "NumpadSubtract") {
      e.preventDefault();
      applyDurationChange(-1);
    } else if (e.key === "." || e.code === "NumpadDecimal" || e.key === "Decimal") {
      e.preventDefault();
      applyDotToggle();
    } else if (e.key === "r" || e.key === "R") {
      e.preventDefault();
      applyRestSelection();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      applyDeleteSelection();
    }
  });
  // R3：點格子選取模式開啟時，點格子裡的位置只做選取，不會改鼓點或歌詞
  const grid = $("grid");
  if (grid) {
    let down = null;
    const colOf = (e) => (e.target && e.target.closest && e.target.closest("#grid .col[data-col]")) || null;
    const swallow = (e) => {
      if (!state.cellSelMode) return;
      const col = colOf(e);
      if (!col) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type === "pointerdown") {
        down = { id: e.pointerId, x: e.clientX, y: e.clientY, col };
        return;
      }
      if (e.type === "pointercancel") {
        down = null;
        return;
      }
      if (e.type === "pointerup") {
        const d = down;
        down = null;
        if (!d || d.id !== e.pointerId) return;
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) return; // 滑動不算點選
        const i = Number(col.dataset.col);
        if (Number.isFinite(i)) pickEditCell(editCellFromStoredIndex(i));
      }
    };
    for (const type of ["pointerdown", "pointerup", "pointercancel", "mousedown", "touchstart", "click"]) {
      grid.addEventListener(type, swallow, { capture: true, passive: false });
    }
  }
}


// ---- 20261222R15：人聲對拍模式的切換列 ----
function playVocalPreview() {
  try {
    kit.ensure();
    kit.playVocalBeat(vocalState.sound, kit.ensure().currentTime + 0.01);
  } catch {}
}

function paintVocalBar() {
  let bar = document.getElementById("vocalBar");
  if (!bar) {
    const grid = $("grid");
    if (!grid || !grid.parentNode) return;
    bar = document.createElement("div");
    bar.id = "vocalBar";
    bar.className = "paper noprint edit-only vocal-bar";
    grid.parentNode.insertBefore(bar, grid);
    bar.addEventListener("click", (e) => {
      const b = e.target.closest("[data-vocal-mode]");
      if (!b) return;
      const want = b.dataset.vocalMode === "vocal";
      if (want === vocalState.on) return;
      vocalState.on = want;
      writeVocalFlag(VOCAL_MODE_KEY, want ? "1" : "0");
      state.editSel = null;
      if (transport.playing) transport.retime();
      paint();
    });
    bar.addEventListener("change", (e) => {
      if (e.target && e.target.id === "vocalSound") {
        vocalState.sound = e.target.value;
        writeVocalFlag(VOCAL_SOUND_KEY, vocalState.sound);
        playVocalPreview();
        if (transport.playing) transport.retime();
      }
    });
  }
  const on = vocalModeOn();
  const html = `<div class="vocal-bar-inner" role="group" aria-label="鼓譜模式與人聲對拍模式切換">
      <span class="vocal-bar-title">模式</span>
      <span class="vocal-switch">
        <button type="button" data-vocal-mode="drum" class="${on ? "" : "on"}" aria-pressed="${on ? "false" : "true"}">🥁 鼓譜模式</button>
        <button type="button" data-vocal-mode="vocal" class="${on ? "on" : ""}" aria-pressed="${on ? "true" : "false"}">🎤 人聲對拍模式</button>
      </span>
      ${on ? `<label class="vocal-sound-label">拍點音色
        <select id="vocalSound">${VOCAL_SOUNDS.map(([id, label]) => `<option value="${id}"${id === vocalState.sound ? " selected" : ""}>${label}</option>`).join("")}</select>
      </label>
      <span class="vocal-bar-hint">只顯示歌詞、拍號與拍點圓圈；播放時只播拍點音色與節拍器。</span>` : ""}
    </div>`;
  if (bar.dataset.html !== html) {
    bar.innerHTML = html;
    bar.dataset.html = html;
  }
  bar.hidden = document.body.classList.contains("viewing");
}

function vocalMeasureToolsHtml(g, m) {
  let h = '<span class="vocal-m-tools noprint">';
  h += '<button type="button" class="staff-m-btn" data-action="insert-measure" data-at="' + (m + 1) + '" title="在第 ' + (m + 1) + ' 小節後面插入空白小節">後面插空白</button>';
  if (m < g.measures - 1) {
    const on = M.hasBreakAfter(g, m);
    h += '<button type="button" class="staff-m-btn br' + (on ? " on" : "") + '" data-action="toggle-break" data-m="' + m + '" aria-pressed="' + (on ? "true" : "false") + '" title="在第 ' + (m + 1) + ' 小節後換行">↵在這小節後換行</button>';
  }
  h += '<button type="button" class="staff-m-btn" data-action="vocal-clear-measure" data-m="' + m + '" title="清除第 ' + (m + 1) + ' 小節的拍點">清除這小節拍點</button>';
  return h + "</span>";
}
