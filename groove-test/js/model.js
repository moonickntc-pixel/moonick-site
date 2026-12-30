"use strict";
window.M = (() => {
// Drumgrid groove model: time, note grids, ABC, MIDI, URL, permutations.
// No DOM. Safe to import from Node tests and the browser app.

const MAX_MEASURES = 32;
const DEFAULT_TEMPO = 80;
const MIN_TEMPO = 20;
const MAX_TEMPO = 400;

const DIVISIONS = [
  { id: 8, num: "1", den: "8", name: "NOTES" },
  { id: 16, num: "1", den: "16", name: "NOTES" },
  { id: 32, num: "1", den: "32", name: "NOTES" },
  { id: 12, num: "1", den: "8", name: "TRIPLETS" },
  { id: 24, num: "1", den: "16", name: "TRIPLETS" },
  { id: 48, mix: 12, name: "MIX 12" },
];
/** 2026-12-04：混合 24 從左側按鈕拿掉（每拍各自設 3／6／8 連音已能取代）；舊連結 Div=96 仍可開。 */
const LEGACY_DIVISIONS = [{ id: 96, mix: 24, name: "MIX 24" }];

const HH_ARTICULATIONS = [
  ["off", "Off"],
  ["normal", "Hi-hat normal"],
  ["half", "半開"],
  ["open", "開"],
  ["closed_plus", "開完後閉合"],
  ["foot_only", "只關沒打到"],
  ["accent", "Hi-hat accent"],
  ["crash", "Crash"],
  ["crash_accent", "Crash accent"],
  ["crash_tie", "Crash 延音"],
  ["crash_tie_accent", "Crash 延音 accent"],
  ["crash_roll", "Crash 滾奏"],
  ["crash_roll_accent", "Crash 滾奏 accent"],
  ["ride", "Ride"],
  ["ride_accent", "Ride accent"],
  ["ride_bell", "Ride Bell"],
  ["ride_bell_accent", "Ride Bell accent"],
  ["cow_bell", "Cow Bell"],
  ["cow_bell_accent", "Cow Bell accent"],
  ["stacker", "Stacker"],
  ["stacker_accent", "Stacker accent"],
  ["click", "Click"],
  ["click_accent", "Click - accent"],
];

const SNARE_ARTICULATIONS = [
  ["off", "Off"],
  ["normal", "Snare Normal"],
  ["accent", "Snare Accent"],
  ["ghost", "幽靈音"],
  ["rimshot", "Rim-shot"],
  ["xstick", "Cross Stick"],
  ["buzz", "Buzz"],
  ["flam", "Flam"],
  // 2026-12-04：Drag 從選單拿掉（舊連結裡的 Drag 仍照常顯示與播放）。
];

const KICK_ARTICULATIONS = [
  ["off", "Off"],
  ["normal", "Kick Normal"],
  ["splash", "Hi-hat foot"],
  ["both", "Kick & Hi-hat foot"],
];

const TOM_ARTICULATIONS = [
  ["off", "Off"],
  ["normal", "Tom Normal"],
];

const STICK_ARTICULATIONS = [
  ["off", "Off"],
  ["R", "Right"],
  ["L", "Left"],
  ["RL", "R/L"],
  ["C", "Count"],
];

/** Sticking fill patterns for the Stickings measure menu. Applied when the pattern tiles the measure evenly. */
const STICK_FILL_PATTERNS = [
  ["paradiddle", "paradiddle RLRR LRLL", ["R", "L", "R", "R", "L", "R", "L", "L"]],
  ["double_paradiddle", "double paradiddle RLRLRR LRLRLL", ["R", "L", "R", "L", "R", "R", "L", "R", "L", "R", "L", "L"]],
  ["paradiddle_diddle", "paradiddle-diddle RLRRLL", ["R", "L", "R", "R", "L", "L"]],
];

function stickPatternFits(g, pattern) {
  if (!pattern || !pattern.length) return false;
  const visible = visibleCellsInMeasure(g, 0);
  return visible > 0 && visible % pattern.length === 0;
}

/** Paradiddle (and similar) items that tile the current grid. */
function stickingFillOptions(g) {
  return STICK_FILL_PATTERNS.filter(([, , pattern]) => stickPatternFits(g, pattern)).map(([id, label]) => [id, label]);
}

const PERM_SECTIONS = [
  { id: 0, group: "Ostinato", label: "Ostinato" },
  { id: 1, group: "Singles", label: 'Single on "1"' },
  { id: 2, group: "Singles", label: 'Single on "e"' },
  { id: 3, group: "Singles", label: 'Single on "&"' },
  { id: 4, group: "Singles", label: 'Single on "a"' },
  { id: 5, group: "Doubles", label: 'Double on "1"' },
  { id: 6, group: "Doubles", label: 'Double on "e"' },
  { id: 7, group: "Doubles", label: 'Double on "&"' },
  { id: 8, group: "Doubles", label: 'Double on "a"' },
  { id: 9, group: "Down/Up", label: "Downbeats" },
  { id: 10, group: "Down/Up", label: "Upbeats" },
  { id: 11, group: "Triples", label: 'Triple on "1"' },
  { id: 12, group: "Triples", label: 'Triple on "e"' },
  { id: 13, group: "Triples", label: 'Triple on "&"' },
  { id: 14, group: "Triples", label: 'Triple on "a"' },
  { id: 15, group: "Quads", label: "Quads" },
];

const INSTRUMENTS = ["hh", "snare", "kick", "tom1", "tom2", "tom3", "sticking", "lyrics", "voiceMarks", "pitches"];
// 文字類陣列（空值用 ""）：歌詞與 Vocal 簡譜音高
const TEXT_KEYS = new Set(["lyrics", "pitches"]);

function isTripletDivision(division) {
  return division % 12 === 0;
}

function notesPerMeasure(division, top, bottom) {
  return (division / bottom) * top;
}

function canUseDivision(division, top, bottom) {
  const count = notesPerMeasure(division, top, bottom);
  if (!Number.isInteger(count) || count < 1) {
    return {
      ok: false,
      reason: `1/${division} notes don't fit in ${top}/${bottom}. That split would land between beats.`,
    };
  }
  if (isTripletDivision(division) && bottom !== 4) {
    return {
      ok: false,
      reason: `Triplets are available in x/4 time. ${top}/${bottom} is not.`,
    };
  }
  return { ok: true, count };
}

/** How many grid steps sit in one visual group (a beat, or a compound group). */
function groupSize(division, top, bottom) {
  if (isTripletDivision(division)) return division / bottom;
  if (bottom === 8 && top % 3 === 0) return 3 * (division / 8);
  return division / bottom;
}

/** Smallest usable width of one grid cell, in px. Denser grids need a slightly smaller floor so a measure can still fit, but not so small the dots become unusable. */
function minCellWidthForCount(perBeat, { narrow = false } = {}) {
  // Desktop 32nd-note (8 cells/beat) measures must stay one-per-row unless
  // every cell can keep a normal size (~32px, the single-column size at
  // 1280) AND both columns fully fit in the real container. A 22px floor
  // still allowed two cramped ~25px columns from about 1792px up.
  if (perBeat >= 24) return narrow ? 10 : 22;
  if (perBeat >= 12) return narrow ? 12 : 28;
  if (perBeat >= 8) return narrow ? 14 : 32;
  if (perBeat >= 4) return narrow ? 16 : 18;
  return narrow ? 22 : 28;
}

function minCellWidth(g, { narrow = false } = {}) {
  let densest = defaultCellsPerBeat(g);
  if (hasBeatDivs(g)) {
    for (let i = 0; i < g.top * g.measures; i++) densest = Math.max(densest, cellsPerBeatAt(g, i));
  }
  return minCellWidthForCount(densest, { narrow });
}

/** Minimum width of one measure, including the row labels and beat-group gaps. */
function measureMinWidth(g, { narrow = false, labelWidth, cellWidth } = {}) {
  const gapW = groupGapWidth(g, { narrow });
  const labels = labelWidth ?? (narrow ? 64 : 72);
  const gaps = Math.max(0, g.top - 1);
  let widest = 0;
  for (let m = 0; m < g.measures; m++) {
    let w = 0;
    for (let b = 0; b < g.top; b++) {
      const cells = cellsPerBeat(g, m, b);
      const cell = cellWidth ?? minCellWidthForCount(cells, { narrow });
      w += cells * cell;
    }
    if (w > widest) widest = w;
  }
  return labels + widest + gaps * gapW + 8;
}

/** Visual gap between beat groups, in px. Wide enough that each beat reads as a group (about 14–20px on desktop, at least 4× the 0px intra-beat cell gap). Measure-to-measure CSS gap is larger (28px). */
function groupGapWidth(g, { narrow = false } = {}) {
  if (narrow) return 12;
  return 20;
}

/**
 * Cell / measure minimums for the current width. If even one measure cannot
 * fit at the usual floor, shrink toward a hard floor so the 「＋」 still has a seat.
 * On a narrow phone a dense measure may still be wider than the screen; the
 * grid then scrolls sideways instead of crushing the dots.
 */
function wrapLayout(g, availableWidth, opts = {}) {
  const narrow = !!opts.narrow;
  const plusWidth = opts.plusWidth ?? (narrow ? 36 : 40);
  const mpr = measuresPerRow(g, availableWidth, opts);
  let cell = minCellWidth(g, opts);
  // Mixed per-beat bars should keep the default grid's comfortable cell size.
  // An 8連音 beat gets more columns (hence more width); we do not squash the
  // other beats down to "dot soup". If the bar is wider than the viewport, it scrolls.
  if (hasBeatDivs(g)) {
    cell = Math.max(cell, minCellWidthForCount(defaultCellsPerBeat(g), { narrow }));
  }
  const usable = Math.max(0, (availableWidth || 0) - (plusWidth || 0));
  const comfortable = cell;
  let hardFloor = hasBeatDivs(g) ? (narrow ? 16 : 18) : narrow ? 9 : 10;
  // Desktop 32nd-note grids (comfortable floor 32px) must not shrink below 32.
  if (!narrow && comfortable >= 32) hardFloor = comfortable;
  const natural = measureMinWidth(g, { ...opts, cellWidth: cell });
  if (mpr === 1 && usable > 0 && natural > usable) {
    const npm = Math.max(...Array.from({ length: g.measures }, (_, m) => visibleCellsInMeasure(g, m)));
    const chrome = measureMinWidth(g, { ...opts, cellWidth: 0 });
    const fit = npm > 0 ? Math.floor((usable - chrome) / npm) : cell;
    // Only shrink when a single measure can still fit at a usable cell size.
    // If even the hard floor would not fit, keep the usual minimum and let
    // the grid scroll sideways instead of crushing the click targets.
    if (fit >= hardFloor) cell = Math.min(cell, fit);
  }
  return {
    mpr,
    cell,
    measure: measureMinWidth(g, { ...opts, cellWidth: cell }),
    gap: groupGapWidth(g, opts),
  };
}

/**
 * How many measures share one grid row. Uses available width and a minimum cell size
 * so dense grids (24/32 dots per beat) wrap earlier. Always at least 1, at most g.measures.
 */
function measuresPerRow(g, availableWidth, { narrow = false, plusWidth = 40, labelWidth, gap } = {}) {
  const minW = measureMinWidth(g, { narrow, labelWidth });
  const rowGap = gap ?? (narrow ? 8 : 6);
  const usable = Math.max(minW, (availableWidth || 0) - (plusWidth || 0));
  const n = Math.floor((usable + rowGap) / (minW + rowGap));
  return Math.max(1, Math.min(g.measures, n));
}

function emptyGroove(partial = {}) {
  const top = partial.top ?? 4;
  const bottom = partial.bottom ?? 4;
  const division = partial.division ?? 16;
  const measures = partial.measures ?? 1;
  const n = notesPerMeasure(division, top, bottom) * measures;
  const groove = {
    top,
    bottom,
    division,
    measures,
    tempo: partial.tempo ?? DEFAULT_TEMPO,
    swing: partial.swing ?? 0,
    title: partial.title ?? "",
    author: partial.author ?? "",
    comments: partial.comments ?? "",
    showToms: partial.showToms ?? 0,
    showStickings: partial.showStickings ?? false,
    showLegend: partial.showLegend ?? false,
    metronome: partial.metronome ?? 0,
    metronomeSolo: partial.metronomeSolo ?? false,
    countIn: partial.countIn ?? false,
    offset: partial.offset ?? "1",
    viewMode: partial.viewMode ?? false,
    // 自訂換行：記「在第幾小節（從 0 算）後面換行」。空的＝照預設自動排。
    breaks: Array.isArray(partial.breaks) ? partial.breaks.slice() : [],
    // 上下分行：手（Hi-hat、小鼓、銅鈸、通鼓）一行、腳（大鼓、踩鈸腳踩）一行。預設關閉＝合在一行。
    split: partial.split ?? false,
    // 音符寫出長度上限（格數）：key=`hands:12`/`feet:4`。沒有＝延到同聲部下一個音或拍組尾（原本規則）；
    // 有＝寫到這麼多格就停、後面補休止符（按「－」縮短時記在這裡，分享連結 NL 參數帶著走）。
    noteLens: partial.noteLens && typeof partial.noteLens === "object" ? { ...partial.noteLens } : {},
    hh: fill(n, null),
    snare: fill(n, null),
    kick: fill(n, null),
    tom1: fill(n, null),
    tom2: fill(n, null),
    tom3: fill(n, null),
    sticking: fill(n, null),
    lyrics: fill(n, ""),
    // 人聲模式拍點標記：點圓圈標「這裡要唱」，跟大小鼓資料分開存，關閉人聲模式不動鼓譜。
    voiceMarks: fill(n, null),
    pitches: fill(n, ""),
    vocalKey: VOCAL_KEYS.includes(partial.vocalKey) ? partial.vocalKey : "C",
    gpMeasures: Array.isArray(partial.gpMeasures) ? cloneGpMeasures(partial.gpMeasures) : null,
    mute: {
      hh: fill(measures, false),
      snare: fill(measures, false),
      kick: fill(measures, false),
      tom1: fill(measures, false),
      tom2: fill(measures, false),
      tom3: fill(measures, false),
    },
  };
  return groove;
}

function fill(n, value) {
  return Array.from({ length: n }, () => value);
}

function cloneGroove(g) {
  return {
    ...g,
    beatDivs: Array.isArray(g.beatDivs) ? g.beatDivs.slice() : null,
    noteLens: g.noteLens && typeof g.noteLens === "object" ? { ...g.noteLens } : {},
    breaks: Array.isArray(g.breaks) ? g.breaks.slice() : [],
    hh: g.hh.slice(),
    snare: g.snare.slice(),
    kick: g.kick.slice(),
    tom1: g.tom1.slice(),
    tom2: (g.tom2 || fill(stepCount(g), null)).slice(),
    tom3: (g.tom3 || g.tom4 || fill(stepCount(g), null)).slice(),
    sticking: g.sticking.slice(),
    lyrics: (g.lyrics || fill(stepCount(g), "")).slice(),
    voiceMarks: (g.voiceMarks || fill(stepCount(g), null)).slice(),
    pitches: (g.pitches || fill(stepCount(g), "")).slice(),
    gpMeasures: g.gpMeasures ? cloneGpMeasures(g.gpMeasures) : null,
    mute: {
      hh: g.mute.hh.slice(),
      snare: g.mute.snare.slice(),
      kick: g.mute.kick.slice(),
      tom1: g.mute.tom1.slice(),
      tom2: (g.mute.tom2 || fill(g.measures, false)).slice(),
      tom3: (g.mute.tom3 || g.mute.tom4 || fill(g.measures, false)).slice(),
    },
  };
}

function defaultGroove() {
  const g = emptyGroove();
  applyDefaults(g);
  return g;
}

function applyDefaults(g) {
  const npm = notesPerMeasure(g.division, g.top, g.bottom);
  for (let m = 0; m < g.measures; m++) {
    for (let i = 0; i < npm; i++) {
      const idx = m * npm + i;
      const perBeat = notesPerBeat(g.division, g.bottom);
      // 32 分格子（每拍 8 格）只填 16 分位置，不把 32 格全部點滿。
      const hhStep = perBeat >= 8 && perBeat < 12 ? perBeat / 4 : 1;
      if (perBeat < 12 && i % hhStep === 0) g.hh[idx] = "normal";
      const group = i / (npm / g.top);
      if (Number.isInteger(group) && group % 2 === 1) g.snare[idx] = "accent";
      if (Number.isInteger(group) && group % 2 === 0) g.kick[idx] = "normal";
    }
  }
}

function stepCount(g) {
  return notesPerMeasureOf(g) * g.measures;
}

function notesPerBeat(division, bottom) {
  return division / bottom;
}

/** Cells per written beat the user can pick. 5/7 are skipped because they do not tile a 24-tick beat. */
const BEAT_SUBDIV_OPTIONS = [
  [2, "8分"],
  [4, "16分"],
  [3, "3連音"],
  [6, "6連音"],
  [8, "8連音"],
];

/** Internal resolution used when any beat has a custom subdivision. 24 is the LCM of 2, 3, 4, 6 and 8. */
const TICKS_PER_BEAT = 24;

function hasBeatDivs(g) {
  return Array.isArray(g.beatDivs) && g.beatDivs.some((v) => v != null);
}

function defaultCellsPerBeat(g) {
  return notesPerBeat(g.division, g.bottom);
}

function isTickGrid(g) {
  const beats = g.top * g.measures;
  if (!beats || !g.hh || !g.hh.length) return false;
  const tpb = g.hh.length / beats;
  return tpb === TICKS_PER_BEAT && defaultCellsPerBeat(g) !== TICKS_PER_BEAT;
}

function storedTicksPerBeat(g) {
  return hasBeatDivs(g) || isTickGrid(g) ? TICKS_PER_BEAT : defaultCellsPerBeat(g);
}

function notesPerMeasureOf(g) {
  return storedTicksPerBeat(g) * g.top;
}

/** 20261230 半拍三連音：beatDivs 用 1BT 編碼（B＝直格半拍沿用的格子 2／4／8，T＝1 前半、2 後半、3 兩半都是 16 分三連音）。 */
function halfTripInfo(v) {
  if (!Number.isInteger(v) || v < 100 || v > 199) return null;
  const mask = v % 10;
  const base = Math.floor((v % 100) / 10);
  if (![1, 2, 3].includes(mask) || ![2, 4, 8].includes(base)) return null;
  return { base, first: mask === 1 || mask === 3, second: mask === 2 || mask === 3 };
}

function halfTripCode(base, first, second) {
  const b = [2, 4, 8].includes(base) ? base : 4;
  const mask = (first ? 1 : 0) + (second ? 2 : 0);
  if (!mask) return null;
  return 100 + b * 10 + mask;
}

function straightBaseForBeat(g, globalBeat) {
  const custom = g.beatDivs && g.beatDivs[globalBeat];
  const info = halfTripInfo(custom);
  if (info) return info.base;
  const cells = custom || defaultCellsPerBeat(g);
  if (cells === 2 || cells === 4 || cells === 8) return cells;
  const def = defaultCellsPerBeat(g);
  return def === 2 || def === 8 ? def : 4;
}

/** 這一拍每個可見格子在拍內的位置。半拍三連音的拍格子不等距。 */
function beatTickOffsets(g, globalBeat) {
  const custom = g.beatDivs && g.beatDivs[globalBeat];
  const info = halfTripInfo(custom);
  if (info && (hasBeatDivs(g) || isTickGrid(g))) {
    const base = [];
    const step = TICKS_PER_BEAT / info.base;
    for (let c = 0; c < info.base; c++) base.push(Math.round(c * step));
    const out = [];
    if (info.first) out.push(0, 4, 8);
    else out.push(...base.filter((t) => t < 12));
    if (info.second) out.push(12, 16, 20);
    else out.push(...base.filter((t) => t >= 12));
    return out;
  }
  const tpb = storedTicksPerBeat(g);
  const cells = custom || defaultCellsPerBeat(g);
  const step = tpb / cells;
  return Array.from({ length: cells }, (_, c) => c * step);
}

function cellsPerBeatAt(g, globalBeat) {
  const custom = g.beatDivs && g.beatDivs[globalBeat];
  if (halfTripInfo(custom)) return beatTickOffsets(g, globalBeat).length;
  return custom || defaultCellsPerBeat(g);
}

function cellsPerBeat(g, measureIndex, beatInMeasure) {
  return cellsPerBeatAt(g, measureIndex * g.top + beatInMeasure);
}

function isTupletCells(cells) {
  return cells === 3 || cells === 6;
}

function visibleCellsInMeasure(g, measureIndex) {
  let n = 0;
  for (let b = 0; b < g.top; b++) n += cellsPerBeat(g, measureIndex, b);
  return n;
}

/** Stored array index of visible cell `cell` in a beat. */
function tickIndex(g, measureIndex, beatInMeasure, cell) {
  const tpb = storedTicksPerBeat(g);
  const globalBeat = measureIndex * g.top + beatInMeasure;
  if (halfTripInfo(g.beatDivs && g.beatDivs[globalBeat])) {
    const offsets = beatTickOffsets(g, globalBeat);
    const off = offsets[Math.max(0, Math.min(offsets.length - 1, cell))] || 0;
    return measureIndex * tpb * g.top + beatInMeasure * tpb + off;
  }
  const cells = cellsPerBeat(g, measureIndex, beatInMeasure);
  const step = tpb / cells;
  return measureIndex * tpb * g.top + beatInMeasure * tpb + cell * step;
}

/** Snap a stored index down to the visible cell that contains it. */
function displayIndex(g, index) {
  if (!hasBeatDivs(g)) return index;
  const tpb = TICKS_PER_BEAT;
  const npm = tpb * g.top;
  const measure = Math.floor(index / npm);
  const local = index - measure * npm;
  const beat = Math.floor(local / tpb);
  const tick = local % tpb;
  const globalBeat = measure * g.top + beat;
  if (halfTripInfo(g.beatDivs && g.beatDivs[globalBeat])) {
    const offsets = beatTickOffsets(g, globalBeat);
    let cell = 0;
    for (let c = 0; c < offsets.length; c++) if (offsets[c] <= tick) cell = c;
    return tickIndex(g, measure, beat, cell);
  }
  const cells = cellsPerBeat(g, measure, beat);
  const step = tpb / cells;
  const cell = Math.floor(tick / step);
  return tickIndex(g, measure, beat, cell);
}

function isVisibleIndex(g, index) {
  return displayIndex(g, index) === index;
}

/** Walk visible cells in a measure or the whole groove. */
function forEachVisible(g, fn, measureIndex = null) {
  const tpb = storedTicksPerBeat(g);
  const first = measureIndex == null ? 0 : measureIndex;
  const last = measureIndex == null ? g.measures : measureIndex + 1;
  for (let m = first; m < last; m++) {
    for (let b = 0; b < g.top; b++) {
      const cells = cellsPerBeat(g, m, b);
      for (let c = 0; c < cells; c++) fn(tickIndex(g, m, b, c), m, b, c, cells);
    }
  }
}

function ensureBeatDivs(g) {
  const n = g.top * g.measures;
  if (!Array.isArray(g.beatDivs) || g.beatDivs.length !== n) g.beatDivs = fill(n, null);
}

function expandGrooveToTicks(g) {
  if ((hasBeatDivs(g) || isTickGrid(g)) && storedTicksPerBeat(g) === TICKS_PER_BEAT) return cloneGroove(g);
  const fromNpm = notesPerMeasure(g.division, g.top, g.bottom);
  const toNpm = TICKS_PER_BEAT * g.top;
  const virtualDiv = TICKS_PER_BEAT * g.bottom;
  const next = cloneGroove(g);
  ensureBeatDivs(next);
  if (fromNpm === toNpm) return next;
  // Same-family scale when possible; otherwise keep coincident positions in 24-tick space.
  const fromDiv = g.division;
  const sameFamily = isTripletDivision(fromDiv) === isTripletDivision(virtualDiv);
  for (const key of INSTRUMENTS) {
    if (sameFamily) {
      const scaled = scaleNotes(g[key], g.measures, fromNpm, toNpm, g.top, g.bottom, fromDiv, virtualDiv);
      next[key] = scaled || resampleByTicks(g[key], g.measures, fromNpm, toNpm, g.top);
    } else {
      next[key] = resampleByTicks(g[key], g.measures, fromNpm, toNpm, g.top);
    }
  }
  return next;
}

function resampleByTicks(array, measures, fromNpm, toNpm, top) {
  const empty = array.length && array.every((v) => v == null || typeof v === "string") && array.some((v) => v === "") ? "" : null;
  const dest = fill(measures * toNpm, empty);
  const fromTpb = fromNpm / top;
  const toTpb = toNpm / top;
  for (let m = 0; m < measures; m++) {
    for (let b = 0; b < top; b++) {
      for (let src = 0; src < fromTpb; src++) {
        const tick = (src * toTpb) / fromTpb;
        if (Math.abs(tick - Math.round(tick)) < 1e-6) {
          dest[m * toNpm + b * toTpb + Math.round(tick)] = array[m * fromNpm + b * fromTpb + src];
        }
      }
    }
  }
  return dest;
}

function collapseGrooveIfUniform(g) {
  const def = defaultCellsPerBeat(g);
  const custom = Array.isArray(g.beatDivs) && g.beatDivs.some((v) => v != null && v !== def);
  if (custom) return g;
  const fromNpm = g.hh.length / g.measures;
  const toNpm = notesPerMeasure(g.division, g.top, g.bottom);
  const next = cloneGroove(g);
  next.beatDivs = null;
  if (!Number.isInteger(fromNpm) || fromNpm === toNpm) return next;
  next.noteLens = {}; // 陣列縮回一般格子，長度上限的索引對不上，清掉
  const virtualDiv = TICKS_PER_BEAT * g.bottom;
  const sameFamily = isTripletDivision(g.division) === isTripletDivision(virtualDiv);
  for (const key of INSTRUMENTS) {
    if (sameFamily) {
      const scaled = scaleNotes(g[key], g.measures, fromNpm, toNpm, g.top, g.bottom, virtualDiv, g.division);
      next[key] = scaled || resampleByTicks(g[key], g.measures, fromNpm, toNpm, g.top);
    } else {
      next[key] = resampleByTicks(g[key], g.measures, fromNpm, toNpm, g.top);
    }
  }
  return next;
}

/** 半拍三連音：保留新格子位置上的音；落在被拿掉位置的音移到同一半拍內最近的新格子（該格已有音就不移）。 */
function resampleBeatOffsets(arr, start, oldOffsets, newOffsets, empty) {
  const src = arr.slice(start, start + TICKS_PER_BEAT);
  const dest = fill(TICKS_PER_BEAT, empty);
  const has = (v) => !(v == null || v === "");
  for (const t of oldOffsets) {
    if (!has(src[t])) continue;
    if (newOffsets.includes(t)) { dest[t] = src[t]; continue; }
    let best = null;
    for (const n of newOffsets) {
      if ((n < 12) !== (t < 12)) continue;
      if (best == null || Math.abs(n - t) < Math.abs(best - t) || (Math.abs(n - t) === Math.abs(best - t) && n > best)) best = n;
    }
    if (best != null && !has(dest[best])) dest[best] = src[t];
  }
  for (let i = 0; i < TICKS_PER_BEAT; i++) arr[start + i] = dest[i];
}

function resampleBeatTicks(arr, start, oldCells, newCells, empty) {
  const tpb = TICKS_PER_BEAT;
  const src = arr.slice(start, start + tpb);
  const dest = fill(tpb, empty);
  const oldStep = tpb / oldCells;
  const newStep = tpb / newCells;
  for (let c = 0; c < oldCells; c++) {
    const tick = c * oldStep;
    if (tick % newStep === 0) dest[tick] = src[tick];
  }
  for (let i = 0; i < tpb; i++) arr[start + i] = dest[i];
}

/**
 * Set one written beat to a custom subdivision (2, 3, 4, 6, 8) or null to restore
 * the global grid. Notes on coincident tick positions are kept; others are dropped.
 * When every beat is back on the global grid, the arrays shrink to the normal size
 * so old-style links stay short.
 */
function setBeatSubdiv(g, measureIndex, beatInMeasure, cells) {
  const m = clampInt(measureIndex, 0, g.measures - 1, 0);
  const b = clampInt(beatInMeasure, 0, g.top - 1, 0);
  const def = defaultCellsPerBeat(g);
  let want = cells == null || cells === "" || cells === "default" ? null : Number(cells);
  if (want != null && !BEAT_SUBDIV_OPTIONS.some(([n]) => n === want) && !halfTripInfo(want)) return g;
  if (want === def) want = null;
  const global = m * g.top + b;
  const current = (g.beatDivs && g.beatDivs[global]) || null;
  if (current === want && (want != null || !hasBeatDivs(g))) return g;
  let next = want != null || hasBeatDivs(g) ? expandGrooveToTicks(g) : cloneGroove(g);
  ensureBeatDivs(next);
  const oldCells = cellsPerBeatAt(g, global);
  const newCells = want || def;
  const tpb = TICKS_PER_BEAT;
  const start = m * tpb * g.top + b * tpb;
  const oldHalf = halfTripInfo((g.beatDivs && g.beatDivs[global]) || null);
  const newHalf = halfTripInfo(want);
  if (oldHalf || newHalf) {
    const oldOffsets = beatTickOffsets(next, global);
    next.beatDivs[global] = want;
    const newOffsets = beatTickOffsets(next, global);
    for (const key of INSTRUMENTS) {
      const empty = TEXT_KEYS.has(key) ? "" : null;
      resampleBeatOffsets(next[key], start, oldOffsets, newOffsets, empty);
    }
  } else if (oldCells !== newCells) {
    for (const key of INSTRUMENTS) {
      const empty = TEXT_KEYS.has(key) ? "" : null;
      resampleBeatTicks(next[key], start, oldCells, newCells, empty);
    }
  }
  next.beatDivs[global] = want;
  next.noteLens = {}; // 格子密度變了，舊的長度上限格數不再對應，先清掉
  return collapseGrooveIfUniform(next);
}

function encodeBeatDivs(g) {
  if (!hasBeatDivs(g)) return "";
  const parts = [];
  g.beatDivs.forEach((v, i) => {
    if (v != null && v !== defaultCellsPerBeat(g)) parts.push(`${i}:${v}`);
  });
  return parts.join(",");
}

function parseBeatDivs(text, beatCount) {
  const out = fill(beatCount, null);
  if (!text) return out;
  for (const part of String(text).split(",")) {
    if (!part) continue;
    const [i, v] = part.split(":").map((n) => parseInt(n, 10));
    if (Number.isInteger(i) && i >= 0 && i < beatCount && (BEAT_SUBDIV_OPTIONS.some(([n]) => n === v) || halfTripInfo(v))) out[i] = v;
  }
  return out;
}

/**
 * Absolute time of a stored slot, in quarter notes from the start of the groove.
 * Tuplet beats (3 or 6) are not swung. Binary custom beats follow the usual
 * 8th/16th/32nd swing; a groove with no overrides matches the old formula exactly.
 */
function cellDurationQuarters(g, index) {
  const tpb = storedTicksPerBeat(g);
  const npm = tpb * g.top;
  const measure = Math.floor(index / npm);
  const beat = Math.floor((index % npm) / tpb);
  const cells = cellsPerBeat(g, measure, beat);
  return (4 / g.bottom) / cells;
}

function slotTimeQuarters(g, index) {
  const tpb = storedTicksPerBeat(g);
  const npm = tpb * g.top;
  const beatDur = 4 / g.bottom;
  const measure = Math.floor(index / npm);
  const local = index - measure * npm;
  const beat = Math.floor(local / tpb);
  const tick = ((local % tpb) + tpb) % tpb;
  const base = (measure * g.top + beat) * beatDur + (tick / tpb) * beatDur;
  return base + swingExtraAt(g, measure, beat, tick, tpb);
}

function swingExtraAt(g, measure, beat, tick, tpb) {
  const p = (g.swing || 0) / 100;
  if (p <= 0) return 0;
  if (!hasBeatDivs(g)) return swingExtraQuarters(measure * notesPerMeasure(g.division, g.top, g.bottom) + beat * tpb + tick, g.division, g.swing);
  const half = halfTripInfo(g.beatDivs && g.beatDivs[measure * g.top + beat]);
  if (half) {
    const inFirst = tick < tpb / 2;
    if (inFirst ? half.first : half.second) return 0;
    if (half.base === 2) return tick >= tpb / 2 ? 0.5 * p : 0;
    const pos = Math.floor(tick / (tpb / half.base));
    return pos % 2 === 1 ? 0.25 * p : 0;
  }
  const cells = cellsPerBeat(g, measure, beat);
  if (isTupletCells(cells)) return 0;
  if (cells === 8) {
    const pos = Math.floor(tick / (tpb / 8));
    return pos === 2 || pos === 3 || pos === 6 || pos === 7 ? 0.25 * p : 0;
  }
  if (cells === 2) return tick >= tpb / 2 ? 0.5 * p : 0;
  // 4 (16ths) or any other binary default stored on 24 ticks
  const pos = Math.floor(tick / (tpb / 4));
  return pos === 1 || pos === 3 ? 0.25 * p : 0;
}

function fullResolution(division, top, bottom) {
  // 96 covers MIX 24 (24 dots per quarter). 32 covers 32nd notes.
  const base = isTripletDivision(division) ? 96 : 32;
  return base * (top / bottom);
}

/** Keep sounding notes when the grid gets finer or coarser inside one family. */
function scaleNotes(array, measures, fromNpm, toNpm, top, bottom, fromDiv, toDiv) {
  if (isTripletDivision(fromDiv) !== isTripletDivision(toDiv)) {
    return null;
  }
  const full = fullResolution(fromDiv, top, bottom);
  const expanded = fill(measures * full, null);
  const up = full / fromNpm;
  for (let i = 0; i < array.length; i++) expanded[i * up] = array[i];
  const down = full / toNpm;
  const out = [];
  for (let i = 0; i < measures * toNpm; i++) out.push(expanded[i * down] ?? null);
  return out;
}

function setDivision(g, division) {
  const check = canUseDivision(division, g.top, g.bottom);
  if (!check.ok) return { groove: g, error: check.reason };
  const hadCustom = hasBeatDivs(g);
  if (division === g.division && !hadCustom) return { groove: g };
  // Changing the global grid resets per-beat overrides, keeping notes that
  // still land on the new grid.
  const fromNpm = notesPerMeasureOf(g);
  const fromDiv = hasBeatDivs(g) ? TICKS_PER_BEAT * g.bottom : g.division;
  const toNpm = check.count;
  const next = cloneGroove(g);
  next.noteLens = {}; // 換格子密度，長度上限格數失效
  next.gpMeasures = null;
  next.division = division;
  next.beatDivs = null;
  if (isTripletDivision(division) === isTripletDivision(fromDiv) || hasBeatDivs(g)) {
    for (const key of INSTRUMENTS) {
      const scaled = scaleNotes(g[key], g.measures, fromNpm, toNpm, g.top, g.bottom, fromDiv, division);
      next[key] = scaled || resampleByTicks(g[key], g.measures, fromNpm, toNpm, g.top);
    }
  } else {
    for (const key of INSTRUMENTS) next[key] = fill(toNpm * g.measures, TEXT_KEYS.has(key) ? "" : null);
    applyDefaults(next);
  }
  if (!["1", "&", "a", "e", "rotate"].includes(next.offset)) next.offset = "1";
  return { groove: next, resetBeatDivs: hadCustom };
}

function setTimeSignature(g, top, bottom) {
  top = clampInt(top, 2, 15, 4);
  if (![4, 8, 16].includes(bottom)) bottom = 4;
  const check = canUseDivision(g.division, top, bottom);
  if (!check.ok) return { groove: g, error: check.reason };
  // Per-beat overrides are tied to the old beat count, so they are reset.
  const source = hasBeatDivs(g) ? setDivision(g, g.division).groove : g;
  const fromBeat = source.division / source.bottom;
  const toBeat = source.division / bottom;
  const next = cloneGroove(source);
  next.noteLens = {}; // 換拍號，長度上限失效
  next.gpMeasures = null;
  next.top = top;
  next.bottom = bottom;
  next.beatDivs = null;
  const beats = [];
  const oldNpm = notesPerMeasure(source.division, source.top, source.bottom);
  g = source;
  for (let m = 0; m < g.measures; m++) {
    for (let b = 0; b < g.top; b++) {
      const slice = {};
      for (const key of INSTRUMENTS) {
        slice[key] = g[key].slice(m * oldNpm + b * fromBeat, m * oldNpm + (b + 1) * fromBeat);
      }
      beats.push(slice);
    }
  }
  while (beats.length < g.measures * top) {
    const beatIndex = beats.length % top;
    beats.push(defaultBeat(toBeat, beatIndex, g.division));
  }
  beats.length = g.measures * top;
  for (const key of INSTRUMENTS) next[key] = [];
  for (const beat of beats) {
    for (const key of INSTRUMENTS) {
      let notes = beat[key];
      if (notes.length !== toBeat) notes = resampleArray(notes, toBeat);
      next[key].push(...notes);
    }
  }
  return { groove: next };
}

function defaultBeat(slots, beatIndex, division) {
  const beat = {
    hh: fill(slots, slots >= 12 ? null : "normal"),
    snare: fill(slots, null),
    kick: fill(slots, null),
    tom1: fill(slots, null),
    tom2: fill(slots, null),
    tom3: fill(slots, null),
    sticking: fill(slots, null),
    lyrics: fill(slots, ""),
    voiceMarks: fill(slots, null),
    pitches: fill(slots, ""),
  };
  if (beatIndex % 2 === 1) beat.snare[0] = "accent";
  if (beatIndex % 2 === 0) beat.kick[0] = "normal";
  return beat;
}

function resampleArray(arr, toLen) {
  if (arr.length === toLen) return arr.slice();
  const out = fill(toLen, null);
  for (let i = 0; i < toLen; i++) {
    const src = (i * arr.length) / toLen;
    if (Math.abs(src - Math.round(src)) < 1e-6) out[i] = arr[Math.round(src)] ?? null;
  }
  return out;
}

function addMeasure(g) {
  if (g.measures >= MAX_MEASURES) return g;
  const next = cloneGroove(g);
  const npm = notesPerMeasureOf(g);
  const start = (g.measures - 1) * npm;
  for (const key of INSTRUMENTS) next[key].push(...g[key].slice(start, start + npm));
  for (const key of Object.keys(next.mute)) next.mute[key].push(g.mute[key][g.measures - 1]);
  if (Array.isArray(g.beatDivs)) {
    const bs = (g.measures - 1) * g.top;
    next.beatDivs = g.beatDivs.slice();
    next.beatDivs.push(...g.beatDivs.slice(bs, bs + g.top));
  }
  if (Array.isArray(next.gpMeasures)) {
    const lastGp = next.gpMeasures[next.gpMeasures.length - 1];
    next.gpMeasures.push(Array.isArray(lastGp) ? lastGp.map(cloneGpBeat) : measureToGpBeats(next, next.measures));
  }
  next.measures += 1;
  return next;
}

// 20261223：往前加一小節。在第 at 小節前面插入 1 個空白小節，後面的小節整批往後挪一格。
function insertMeasureBefore(g, at) {
  if (g.measures >= MAX_MEASURES) return g;
  const next = cloneGroove(g);
  const npm = notesPerMeasureOf(g);
  const idx = Math.max(0, Math.min(g.measures, Number.isInteger(at) ? at : g.measures));
  const pos = idx * npm;
  for (const key of INSTRUMENTS) {
    const blank = fill(npm, key === "lyrics" || key === "pitches" ? "" : null);
    next[key] = next[key].slice(0, pos).concat(blank, next[key].slice(pos));
  }
  for (const key of Object.keys(next.mute || {})) next.mute[key].splice(idx, 0, false);
  if (Array.isArray(next.beatDivs)) {
    const blankBeats = fill(g.top, defaultCellsPerBeat(g));
    next.beatDivs.splice(idx * g.top, 0, ...blankBeats);
  }
  if (Array.isArray(next.gpMeasures)) {
    const beatTicks = gpBeatTicks(g);
    next.gpMeasures.splice(idx, 0, Array.from({ length: g.top }, () => ({ dur: beatTicks, notes: {}, lyric: "" })));
  }
  const lens = {};
  for (const [key, cap] of Object.entries(g.noteLens || {})) {
    const [voice, atText] = key.split(":");
    const k = Number(atText);
    if (!Number.isInteger(k)) continue;
    lens[`${voice}:${k >= pos ? k + npm : k}`] = cap;
  }
  next.noteLens = lens;
  // 換行跟著原本的小節走：「第 idx 小節後換行」會變成插進來的空白小節後面換行。
  next.breaks = (g.breaks || []).map((b) => (b >= idx ? b + 1 : b)).filter((b) => b < g.measures);
  next.measures = g.measures + 1;
  return next;
}

function removeMeasure(g, index) {
  if (g.measures <= 1) return g;
  const next = cloneGroove(g);
  const npm = notesPerMeasureOf(g);
  for (const key of INSTRUMENTS) next[key].splice(index * npm, npm);
  for (const key of Object.keys(next.mute)) next.mute[key].splice(index, 1);
  if (Array.isArray(next.beatDivs)) next.beatDivs.splice(index * g.top, g.top);
  if (Array.isArray(next.gpMeasures)) next.gpMeasures.splice(index, 1);
  next.measures -= 1;
  // 換行記號跟著小節走：刪掉的小節後面的換行拿掉，後面的往前挪一格。
  // 長度上限跟著小節走：刪掉的小節裡的拿掉，後面的索引往前挪一小節。
  next.noteLens = {};
  for (const [key, cap] of Object.entries(g.noteLens || {})) {
    const [voice, atText] = key.split(":");
    const at = Number(atText);
    if (!Number.isInteger(at) || (at >= index * npm && at < (index + 1) * npm)) continue;
    next.noteLens[`${voice}:${at >= (index + 1) * npm ? at - npm : at}`] = cap;
  }
  next.breaks = (g.breaks || []).filter((b) => b !== index).map((b) => (b > index ? b - 1 : b)).filter((b) => b < next.measures - 1);
  return collapseGrooveIfUniform(next);
}

// 20261223i：老師要求「全部清除」回到 1 小節空白譜（以前只能一節一節刪）。
function clearNotes(g) {
  const next = cloneGroove(g);
  next.measures = 1;
  next.beatDivs = null;
  next.gpMeasures = null;
  next.noteLens = {};
  next.breaks = [];
  const n = notesPerMeasure(next.division, next.top, next.bottom);
  for (const key of INSTRUMENTS) next[key] = fill(n, key === "lyrics" || key === "pitches" ? "" : null);
  for (const key of Object.keys(next.mute || {})) next.mute[key] = [false];
  return next;
}

function measureRange(g, measureIndex) {
  const npm = notesPerMeasureOf(g);
  const start = measureIndex * npm;
  return [start, start + npm];
}

function fillMeasure(g, instrument, measureIndex, mode) {
  const next = cloneGroove(g);
  const [start, end] = measureRange(g, measureIndex);
  const visibles = [];
  forEachVisible(g, (i) => visibles.push(i), measureIndex);
  const perBeat = defaultCellsPerBeat(g);
  const apply = (i, local) => {
    if (mode === "all_off") next[instrument][i] = null;
    else if (instrument === "sticking") {
      if (mode === "all_right") next.sticking[i] = "R";
      else if (mode === "all_left") next.sticking[i] = "L";
      else if (mode === "alternate") next.sticking[i] = local % 2 === 0 ? "R" : "L";
      else if (mode === "all_count") next.sticking[i] = "C";
      else {
        const found = STICK_FILL_PATTERNS.find(([id]) => id === mode);
        if (found) next.sticking[i] = found[2][local % found[2].length];
      }
    } else if (instrument === "hh" && mode === "downbeats") {
      next.hh[i] = local % 2 === 0 ? "normal" : null;
    } else if (instrument === "hh" && mode === "upbeats") {
      next.hh[i] = local % 2 === 1 ? "normal" : null;
    } else if (instrument === "hh" && mode === "all_on") next.hh[i] = "normal";
    else if (instrument === "snare" && mode === "all_on") next.snare[i] = "accent";
    else if (instrument === "snare" && mode === "all_normal") next.snare[i] = "normal";
    else if (instrument === "snare" && mode === "all_ghost") next.snare[i] = "ghost";
    else if (instrument === "kick" && mode === "all_on") next.kick[i] = "normal";
    else if (instrument === "kick" && mode === "foot_nums") {
      next.kick[i] = withFoot(next.kick[i], isBeatDownbeat(g, i));
    } else if (instrument === "kick" && mode === "foot_ands") {
      next.kick[i] = withFoot(next.kick[i], isBeatEighthUp(g, i));
    } else if (instrument === "tom1" && mode === "all_on") next.tom1[i] = "normal";
    else if (instrument === "tom2" && mode === "all_on") next.tom2[i] = "normal";
    else if (instrument === "tom3" && mode === "all_on") next.tom3[i] = "normal";
  };
  if (hasBeatDivs(g)) {
    visibles.forEach((i, local) => apply(i, local));
  } else {
    for (let i = start; i < end; i++) apply(i, i - start);
  }
  if (instrument === "sticking") next.showStickings = true;
  if (instrument === "tom1") next.showToms = Math.max(next.showToms, 1);
  if (instrument === "tom2") next.showToms = Math.max(next.showToms, 2);
  if (instrument === "tom3") next.showToms = Math.max(next.showToms, 3);
  return next;
}

/** True when this stored index is the downbeat of its written beat. */
function isBeatDownbeat(g, index) {
  const tpb = storedTicksPerBeat(g);
  const npm = tpb * g.top;
  return index % npm % tpb === 0;
}

/** True when this stored index is the exact 8th-note "&" of its beat (not a tuplet-only cell). */
function isBeatEighthUp(g, index) {
  const tpb = storedTicksPerBeat(g);
  const npm = tpb * g.top;
  const tick = index % npm % tpb;
  const eighth = tpb / 2;
  return Number.isInteger(eighth) && eighth >= 1 && tick === eighth;
}

/** Grid slots that land on 8th notes (swung 8ths on 1/8 and 1/16 triplet grids). Custom tuplet beats only contribute a downbeat if they have no exact "&". */
function eighthSlots(g) {
  const slots = [];
  const swung = !hasBeatDivs(g) && (g.division === 12 || g.division === 24);
  if (swung) {
    const npm = notesPerMeasure(g.division, g.top, g.bottom);
    const perQuarter = g.division / 4;
    for (let m = 0; m < g.measures; m++) {
      for (let local = 0; local < npm; local++) {
        const inBeat = local % perQuarter;
        if (inBeat === 0 || inBeat === (perQuarter * 2) / 3) slots.push(m * npm + local);
      }
    }
    return slots;
  }
  forEachVisible(g, (i) => {
    if (isBeatDownbeat(g, i) || isBeatEighthUp(g, i)) slots.push(i);
  });
  return slots;
}

/** True when the cymbal row is exactly 8th notes of one sound (e.g. "normal" or "ride"). */
function hasEighths(g, value) {
  const want = new Set(eighthSlots(g));
  if (!want.size) return false;
  for (let i = 0; i < g.hh.length; i++) {
    if (want.has(i) ? g.hh[i] !== value : g.hh[i] != null) return false;
  }
  return true;
}

/** Fill the cymbal row with 8th notes of one sound across every measure, or clear it if it already is. */
function toggleEighths(g, value) {
  const next = cloneGroove(g);
  const clear = hasEighths(g, value);
  const want = new Set(eighthSlots(g));
  for (let i = 0; i < next.hh.length; i++) next.hh[i] = !clear && want.has(i) ? value : null;
  return { groove: next, cleared: clear };
}

/** Cymbal-row sounds offered in the label fill menu (same names as the cell menu, minus Off). */
const CYMBAL_FILL_SOUNDS = [
  ["normal", "Hi-hat normal"],
  ["half", "半開"],
  ["open", "開"],
  ["closed_plus", "開完後閉合"],
  ["foot_only", "只關沒打到"],
  ["accent", "Hi-hat accent"],
  ["crash", "Crash"],
  ["crash_tie", "Crash 延音"],
  ["crash_roll", "Crash 滾奏"],
  ["ride", "Ride"],
  ["ride_bell", "Ride Bell"],
  ["cow_bell", "Cow Bell"],
  ["stacker", "Stacker"],
  ["click", "Click"],
  ["click_accent", "Click - accent"],
];

const CYMBAL_FILL_PATTERNS = [
  ["quarters", "4分"],
  ["eighths", "8分"],
  ["sixteenths", "16分"],
  ["downbeats", "downbeats"],
  ["upbeats", "upbeats"],
  ["all_on", "全開"],
  ["all_off", "全清"],
];

function rangeForScope(g, scope, measureIndex) {
  if (scope === "measure") return measureRange(g, Number(measureIndex));
  return [0, g.hh.length];
}

/** Slots to turn on for a fill pattern, or {error} when the grid has no such positions. */
function patternSlots(g, pattern, scope = "all", measureIndex = 0) {
  const [start, end] = rangeForScope(g, scope, measureIndex);
  if (pattern === "all_off") return { slots: [] };
  if (pattern === "all_on") {
    const slots = [];
    for (let i = start; i < end; i++) slots.push(i);
    return { slots };
  }
  const npm = notesPerMeasureOf(g);
  const perQuarter = hasBeatDivs(g) ? storedTicksPerBeat(g) * (g.bottom / 4) : g.division / 4;
  const swung = !hasBeatDivs(g) && (g.division === 12 || g.division === 24);
  if (pattern === "sixteenths") {
    const has16 = hasBeatDivs(g) || (Number.isInteger(g.division / 16) && g.division / 16 >= 1);
    if (!has16) return { error: "這個格子沒有 16 分的位置" };
  }
  if (pattern === "eighths" && !swung) {
    const has8 = hasBeatDivs(g) || (Number.isInteger(g.division / 8) && g.division / 8 >= 1);
    if (!has8) return { error: "這個格子沒有 8 分的位置" };
  }
  if (pattern === "quarters") {
    if (!Number.isInteger(perQuarter) || perQuarter < 1) return { error: "這個格子沒有 4 分的位置" };
  }
  if (pattern === "eighth_upbeats") {
    if (swung) {
      if (!Number.isInteger(perQuarter) || perQuarter < 1) return { error: "這個格子沒有反拍的位置" };
    } else {
      const has8 = hasBeatDivs(g) || (Number.isInteger(g.division / 8) && g.division / 8 >= 1);
      if (!has8) return { error: "這個格子沒有反拍的位置" };
    }
  }
  const slots = [];
  const consider = (i, visibleLocal) => {
    const local = i % npm;
    let on = false;
    if (pattern === "quarters") on = isBeatDownbeat(g, i);
    else if (pattern === "eighths") {
      if (swung) {
        const inBeat = local % perQuarter;
        on = inBeat === 0 || inBeat === (perQuarter * 2) / 3;
      } else on = isBeatDownbeat(g, i) || isBeatEighthUp(g, i);
    } else if (pattern === "eighth_upbeats") {
      if (swung) on = local % perQuarter === (perQuarter * 2) / 3;
      else on = isBeatEighthUp(g, i);
    } else if (pattern === "sixteenths") on = isExactSixteenth(g, i);
    else if (pattern === "downbeats") on = visibleLocal % 2 === 0;
    else if (pattern === "upbeats") on = visibleLocal % 2 === 1;
    if (on) slots.push(i);
  };
  if (hasBeatDivs(g) || pattern === "downbeats" || pattern === "upbeats") {
    let visibleLocal = 0;
    for (let i = start; i < end; i++) {
      if (!isVisibleIndex(g, i)) continue;
      consider(i, visibleLocal);
      visibleLocal += 1;
    }
  } else {
    for (let i = start; i < end; i++) consider(i, i - start);
  }
  return { slots };
}

/** Exact 16th-note position (tick 0, 6, 12, 18 of a 24-tick beat, or the matching slot on a uniform grid). */
function isExactSixteenth(g, index) {
  const tpb = storedTicksPerBeat(g);
  const npm = tpb * g.top;
  const tick = index % npm % tpb;
  const step = tpb / 4;
  return Number.isInteger(step) && step >= 1 && tick % step === 0;
}

/** Fill sounds: 4分／8分／16分／downbeats／upbeats only write target slots and keep the rest. 全開 fills every slot in scope. 全清 clears every slot in scope. */
function fillCymbal(g, { sound, pattern, scope, measureIndex }) {
  const found = CYMBAL_FILL_SOUNDS.find(([id]) => id === sound);
  if (!found) return { error: "沒有這個音色" };
  const result = patternSlots(g, pattern, scope, measureIndex);
  if (result.error) return result;
  const next = cloneGroove(g);
  const [start, end] = rangeForScope(g, scope, measureIndex);
  if (pattern === "all_off") {
    for (let i = start; i < end; i++) next.hh[i] = null;
    return { groove: next, mode: "clear" };
  }
  if (pattern === "all_on") {
    for (let i = start; i < end; i++) next.hh[i] = sound;
    return { groove: next, mode: "overwrite" };
  }
  for (const i of result.slots) next.hh[i] = sound;
  return { groove: next, mode: "merge" };
}

const CYMBAL_FILL_COMBOS = [
  ["ride_down_bell_up", "Ride 正拍＋Bell 反拍"],
  ["bell_down_ride_up", "Bell 正拍＋Ride 反拍"],
  ["hat_down_open_up", "Hi-hat 閉合正拍＋開反拍"],
];

const CYMBAL_COMBO_SOUNDS = {
  ride_down_bell_up: { down: "ride", up: "ride_bell" },
  bell_down_ride_up: { down: "ride_bell", up: "ride" },
  hat_down_open_up: { down: "normal", up: "open" },
};

/** One-tap 正拍／反拍 combos. 正拍 is the quarter-note beat; 反拍 is the 8th-note & (swung on triplet grids). Other slots are kept. */
function fillCymbalCombo(g, { combo, scope, measureIndex }) {
  const pair = CYMBAL_COMBO_SOUNDS[combo];
  if (!pair) return { error: "沒有這個組合" };
  const down = patternSlots(g, "quarters", scope, measureIndex);
  if (down.error) return down;
  const up = patternSlots(g, "eighth_upbeats", scope, measureIndex);
  if (up.error) return up;
  const next = cloneGroove(g);
  for (const i of down.slots) next.hh[i] = pair.down;
  for (const i of up.slots) next.hh[i] = pair.up;
  return { groove: next, mode: "merge" };
}

/** Down-up 重輕重輕 presets. 8分: quarter-note beats heavy, 8th &s light (swung on 12/24). 16分: 8th positions heavy, 16th e/a light. 16分 is refused when the grid has no 16th slots (including triplet 12/24). Other slots are kept. */
const CYMBAL_FILL_DYNAMICS = [
  ["eighths", "Down-up 重輕重輕 8分"],
  ["sixteenths", "Down-up 重輕重輕 16分"],
];

const HH_DOWNUP_FAMILY = new Set(["normal", "half", "open", "closed_plus", "foot_only", "accent"]);
const CYMBAL_ACCENT_OF = {
  ride: "ride_accent",
  ride_bell: "ride_bell_accent",
  cow_bell: "cow_bell_accent",
  stacker: "stacker_accent",
  crash: "crash_accent",
  crash_tie: "crash_tie_accent",
  crash_roll: "crash_roll_accent",
};
const CYMBAL_WEAK_OF = Object.fromEntries(Object.entries(CYMBAL_ACCENT_OF).map(([weak, strong]) => [strong, weak]));

const CYMBAL_ACCENT_KINDS = new Set([
  "accent",
  "click_accent",
  ...Object.values(CYMBAL_ACCENT_OF),
]);

/** Strong/weak articulations for a Down-up fill from the selected fill-menu sound. */
function downUpPair(sound) {
  if (HH_DOWNUP_FAMILY.has(sound)) return { strong: "accent", weak: "normal" };
  if (sound === "click" || sound === "click_accent") return { strong: "click_accent", weak: "click" };
  if (CYMBAL_ACCENT_OF[sound]) return { strong: CYMBAL_ACCENT_OF[sound], weak: sound };
  if (CYMBAL_WEAK_OF[sound]) return { strong: sound, weak: CYMBAL_WEAK_OF[sound] };
  return null;
}

function fillCymbalDownUp(g, { sound, pattern, scope, measureIndex }) {
  const pair = downUpPair(sound);
  if (!pair) return { error: "沒有這個音色" };
  if (pattern !== "eighths" && pattern !== "sixteenths") return { error: "沒有這個節奏" };
  if (pattern === "eighths") {
    const strong = patternSlots(g, "quarters", scope, measureIndex);
    if (strong.error) return strong;
    const weak = patternSlots(g, "eighth_upbeats", scope, measureIndex);
    if (weak.error) return weak;
    const next = cloneGroove(g);
    for (const i of strong.slots) next.hh[i] = pair.strong;
    for (const i of weak.slots) next.hh[i] = pair.weak;
    return { groove: next, mode: "merge", pair };
  }
  const sixteenths = patternSlots(g, "sixteenths", scope, measureIndex);
  if (sixteenths.error) return sixteenths;
  const eighths = patternSlots(g, "eighths", scope, measureIndex);
  if (eighths.error) return eighths;
  const heavy = new Set(eighths.slots);
  const next = cloneGroove(g);
  for (const i of eighths.slots) next.hh[i] = pair.strong;
  for (const i of sixteenths.slots) {
    if (!heavy.has(i)) next.hh[i] = pair.weak;
  }
  return { groove: next, mode: "merge", pair };
}


/**
 * Double shuffle（1346）：一拍分 6 等分，Hi-hat 打第 1、3、4、6 點。
 * 格子要有 6 等分：16 分三連音或混合 12 直接填；8 分／16 分直格先換成混合 12（原本的音符保留），
 * 8 分三連音先換成 16 分三連音。這一排（範圍內）原本的鈸會被換掉，其他鼓不動。
 */
function fillDoubleShuffle(g, { sound = "normal", scope = "all", measureIndex = 0 } = {}) {
  if (hasBeatDivs(g)) return { error: "有拍子設了自訂連音，請先按左邊的格子按鈕還原，再用 Double shuffle。" };
  if (g.bottom !== 4) return { error: "Double shuffle 只能用在 x/4 拍。" };
  let src = g;
  let switched = null;
  const per = g.division / 4;
  if (per % 6 !== 0) {
    // 8 分格子、或 16 分格子但反拍 16 分（e、a）都空著 → 換 1/16 三連音（24），譜最乾淨；
    // 16 分格子的 e、a 有音才換混合 12（48），原本的音才放得下。
    const oddUsed = per === 4 && INSTRUMENTS.some((key) => !(key === "hh" && scope === "all") && (g[key] || []).some((v, i) => v && i % 2 === 1));
    const target = per === 3 || per === 2 || (per === 4 && !oddUsed) ? 24 : per === 4 ? 48 : null;
    if (!target) return { error: "這個格子放不下 Double shuffle，請先切到 1/16 三連音或混合 12。" };
    const toPer = target / 4;
    const beats = g.top * g.measures;
    const next = cloneGroove(g);
    next.division = target;
    next.beatDivs = null;
    for (const key of INSTRUMENTS) {
      const empty = TEXT_KEYS.has(key) ? "" : null;
      const arr = new Array(beats * toPer).fill(empty);
      for (let i = 0; i < beats * per; i++) {
        const b = Math.floor(i / per);
        const c = i % per;
        arr[b * toPer + c * (toPer / per)] = g[key][i] ?? empty;
      }
      next[key] = arr;
    }
    src = next;
    switched = target;
  }
  const tpb = src.division / 4;
  const npm = tpb * src.top;
  const [start, end] = scope === "measure" ? [Number(measureIndex) * npm, (Number(measureIndex) + 1) * npm] : [0, src.hh.length];
  const want = new Set([0, 2, 3, 5].map((k) => (tpb / 6) * k));
  const out = switched ? src : cloneGroove(src);
  for (let i = start; i < end; i++) out.hh[i] = want.has(i % tpb) ? sound : null;
  return { groove: out, switched };
}

/** 腳部一鍵。正拍＝每一拍的拍頭；反拍＝8 分的「&」（三連音格子用 shuffle 的位置）。 */
const FOOT_FILLS = [
  ["kick_beats", "大鼓正拍"],
  ["hhfoot_beats", "踩 Hi-hat 正拍"],
  ["hhfoot_upbeats", "踩 Hi-hat 反拍"],
  ["hhfoot_eighths", "踩 Hi-hat 八分音符"],
  ["hhfoot_clear", "清除踩 Hi-hat"],
];

/**
 * 大鼓正拍：大鼓這排變成每拍一下（原本的踩 Hi-hat 保留）。
 * 踩 Hi-hat：只換踩 Hi-hat，大鼓保留；兩個同時在同一格時記成「大鼓＋踩 Hi-hat」，不會互相蓋掉。
 */
function fillFeet(g, { mode, scope = "all", measureIndex = 0 } = {}) {
  if (!FOOT_FILLS.some(([id]) => id === mode)) return { error: "沒有這個腳部節奏" };
  const down = patternSlots(g, "quarters", scope, measureIndex);
  if (down.error) return down;
  const up = patternSlots(g, "eighth_upbeats", scope, measureIndex);
  if ((mode === "hhfoot_upbeats" || mode === "hhfoot_eighths") && up.error) return up;
  const downSet = new Set(down.slots);
  const upSet = new Set(up.error ? [] : up.slots);
  const [start, end] = rangeForScope(g, scope, measureIndex);
  const next = cloneGroove(g);
  const hasKick = (v) => v === "normal" || v === "both";
  const hasFoot = (v) => v === "splash" || v === "both";
  const write = (i, kick, foot) => {
    next.kick[i] = kick && foot ? "both" : kick ? "normal" : foot ? "splash" : null;
  };
  for (let i = start; i < end; i++) {
    if (hasBeatDivs(g) && !isVisibleIndex(g, i)) continue;
    const cur = next.kick[i];
    if (mode === "kick_beats") {
      if (cur === "foot_open") {
        if (downSet.has(i)) next.kick[i] = "both";
        continue;
      }
      write(i, downSet.has(i), hasFoot(cur));
    } else {
      const foot =
        mode === "hhfoot_beats" ? downSet.has(i)
        : mode === "hhfoot_upbeats" ? upSet.has(i)
        : mode === "hhfoot_eighths" ? downSet.has(i) || upSet.has(i)
        : false;
      if (cur === "foot_open" && !foot && mode !== "hhfoot_clear") continue;
      write(i, hasKick(cur), foot);
    }
  }
  return { groove: next };
}

function withFoot(current, on) {
  const hasKick = current === "normal" || current === "both";
  const hasFoot = current === "splash" || current === "both";
  const foot = on ? true : hasFoot;
  if (hasKick && foot) return "both";
  if (hasKick) return "normal";
  if (foot) return "splash";
  return null;
}

function toggleMute(g, instrument, measureIndex) {
  const next = cloneGroove(g);
  next.mute[instrument][measureIndex] = !next.mute[instrument][measureIndex];
  return next;
}

function cycleSticking(current) {
  const order = [null, "R", "L", "RL", "C"];
  const i = order.indexOf(current);
  return order[(i + 1) % order.length];
}

function reverseStickings(g) {
  const next = cloneGroove(g);
  next.sticking = g.sticking.map((s) => (s === "R" ? "L" : s === "L" ? "R" : s));
  return next;
}

const HH_TO_CHAR = {
  normal: "x",
  open: "o",
  half: "h",
  closed_plus: "p",
  foot_only: "f",
  accent: "X",
  crash: "c",
  crash_tie: "t",
  crash_roll: "w",
  ride: "r",
  ride_accent: "R",
  ride_bell: "B",
  ride_bell_accent: "E",
  cow_bell: "m",
  cow_bell_accent: "M",
  stacker: "s",
  stacker_accent: "S",
  crash_accent: "C",
  crash_tie_accent: "T",
  crash_roll_accent: "W",
  click: "n",
  click_accent: "N",
};
const CHAR_TO_HH = invert(HH_TO_CHAR);
CHAR_TO_HH["+"] = "normal";

const SNARE_TO_CHAR = {
  normal: "o",
  accent: "O",
  ghost: "g",
  rimshot: "q",
  xstick: "x",
  buzz: "b",
  flam: "f",
  drag: "d",
};
const CHAR_TO_SNARE = invert(SNARE_TO_CHAR);

const KICK_TO_CHAR = { normal: "o", splash: "x", foot_open: "p", both: "X" };
const CHAR_TO_KICK = invert(KICK_TO_CHAR);

const TOM_TO_CHAR = { normal: "o" };
const CHAR_TO_TOM = { o: "normal", x: "normal" };

const STICK_TO_CHAR = { R: "R", L: "L", RL: "B", C: "c" };
const CHAR_TO_STICK = invert(STICK_TO_CHAR);

function invert(map) {
  const out = {};
  for (const [k, v] of Object.entries(map)) out[v] = k;
  return out;
}

function encodeLine(values, toChar) {
  return values.map((v) => (v && toChar[v] ? toChar[v] : "-")).join("");
}

function decodeLine(text, toValue, expected) {
  const chars = text.replace(/\|/g, "").split("");
  const out = [];
  for (let i = 0; i < expected; i++) {
    const ch = chars[i] ?? "-";
    out.push(ch === "-" ? null : toValue[ch] ?? null);
  }
  return out;
}

function toQuery(g, { viewMode } = {}) {
  const npm = notesPerMeasureOf(g);
  const parts = [];
  if (viewMode || g.viewMode) parts.push("Mode=view");
  parts.push(`TimeSig=${g.top}/${g.bottom}`);
  parts.push(`Div=${g.division}`);
  const sub = encodeBeatDivs(g);
  if (sub) parts.push(`Sub=${encodeURIComponent(sub)}`);
  if (g.title) parts.push(`Title=${encodeURIComponent(g.title)}`);
  if (g.author) parts.push(`Author=${encodeURIComponent(g.author)}`);
  if (g.comments) parts.push(`Comments=${encodeURIComponent(g.comments)}`);
  parts.push(`Tempo=${g.tempo}`);
  if (g.swing) parts.push(`Swing=${g.swing}`);
  parts.push(`Measures=${g.measures}`);
  const brk = breakList(g);
  if (brk.length) parts.push(`Br=${brk.map((b) => b + 1).join(",")}`);
  if (g.split) parts.push("Split=1");
  if (g.metronome) parts.push(`MetronomeFreq=${g.metronome}`);
  if (g.countIn) parts.push("CountIn=1");
  if (g.offset && g.offset !== "1") parts.push(`Offset=${encodeURIComponent(g.offset)}`);
  if (g.metronomeSolo) parts.push("MetronomeSolo=1");
  parts.push(`H=${barWrap(encodeLine(g.hh, HH_TO_CHAR), npm)}`);
  parts.push(`S=${barWrap(encodeLine(g.snare, SNARE_TO_CHAR), npm)}`);
  parts.push(`K=${barWrap(encodeLine(g.kick, KICK_TO_CHAR), npm)}`);
  if (g.showToms >= 1) parts.push(`T1=${barWrap(encodeLine(g.tom1, TOM_TO_CHAR), npm)}`);
  if (g.showToms >= 2) parts.push(`T2=${barWrap(encodeLine(g.tom2, TOM_TO_CHAR), npm)}`);
  if (g.showToms >= 3) parts.push(`T3=${barWrap(encodeLine(g.tom3, TOM_TO_CHAR), npm)}`);
  if (g.showStickings || g.sticking.some(Boolean)) {
    parts.push(`Stickings=${barWrap(encodeLine(g.sticking, STICK_TO_CHAR), npm)}`);
  }
  const lyrics = lyricsToParam(g.lyrics);
  if (lyrics) parts.push(`Ly=${lyrics}`);
  if (g.voiceMarks && g.voiceMarks.some(Boolean)) {
    parts.push(`VM=${barWrap(encodeLine(g.voiceMarks, { on: "o" }), npm)}`);
  }
  if (g.vocalKey && g.vocalKey !== "C" && VOCAL_KEYS.includes(g.vocalKey)) parts.push(`VK=${encodeURIComponent(g.vocalKey)}`);
  const vp = pitchesToParam(g.pitches);
  if (vp) parts.push(`Vp=${vp}`);
  const nl = encodeNoteLens(g);
  if (nl) parts.push(`NL=${nl}`);
  const gp = gpToParam(g);
  if (gp) parts.push(`GP=${gp}`);
  return parts.join("&");
}


// ---- 20261223g：Vocal 簡譜旋律 ----
const VOCAL_KEYS = ["C", "G", "D", "A", "E", "B", "F#", "F", "Bb", "Eb", "Ab", "Db"];
// 老師定案：關係大小調寫法（大調在前、小調括號）
const VOCAL_KEY_LABELS = {
  C: "C 大調（A 小調）", G: "G 大調（E 小調）", D: "D 大調（B 小調）", A: "A 大調（F# 小調）",
  E: "E 大調（C# 小調）", B: "B 大調（G# 小調）", "F#": "F# 大調（D# 小調）", F: "F 大調（D 小調）",
  Bb: "Bb 大調（G 小調）", Eb: "Eb 大調（C 小調）", Ab: "Ab 大調（F 小調）", Db: "Db 大調（Bb 小調）",
};
// 各大調主音 1 的 MIDI：C～F 放在 C4 以上，F#～B 放在低八度，讓 5,～5' 都落在舒服的中音域。
const VOCAL_KEY_TONIC = { C: 60, Db: 61, D: 62, Eb: 63, E: 64, F: 65, "F#": 54, G: 55, Ab: 56, A: 57, Bb: 58, B: 59 };
const JIANPU_STEPS = { 1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 11 };

function normalizePitch(text) {
  let s = String(text == null ? "" : text).trim();
  if (!s) return "";
  s = s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[♯＃]/g, "#").replace(/[♭]/g, "b").replace(/[’′]/g, "'").replace(/[，、]/g, ",");
  const m = /^([#b]?)([1-7])('*|,*)$/.exec(s);
  if (!m) return "";
  const oct = m[3].slice(0, 2);
  return m[1] + m[2] + oct;
}

function pitchToMidi(vocalKey, pitchStr) {
  const p = normalizePitch(pitchStr);
  if (!p) return null;
  const m = /^([#b]?)([1-7])(.*)$/.exec(p);
  const tonic = VOCAL_KEY_TONIC[VOCAL_KEYS.includes(vocalKey) ? vocalKey : "C"];
  let midi = tonic + JIANPU_STEPS[m[2]];
  if (m[1] === "#") midi += 1;
  if (m[1] === "b") midi -= 1;
  for (const ch of m[3]) midi += ch === "'" ? 12 : -12;
  return midi;
}

function pitchToFreq(vocalKey, pitchStr) {
  const midi = pitchToMidi(vocalKey, pitchStr);
  return midi == null ? null : 440 * Math.pow(2, (midi - 69) / 12);
}

function pitchesToParam(pitches = []) {
  const sparse = {};
  (pitches || []).forEach((text, index) => {
    const clean = normalizePitch(text);
    if (clean) sparse[index] = clean;
  });
  return Object.keys(sparse).length ? encodeURIComponent(JSON.stringify(sparse)) : "";
}

function pitchesFromParam(value, length) {
  const out = fill(length, "");
  if (!value) return out;
  try {
    const sparse = JSON.parse(value);
    for (const [key, text] of Object.entries(sparse)) {
      const index = Number(key);
      if (Number.isInteger(index) && index >= 0 && index < length && typeof text === "string") out[index] = normalizePitch(text);
    }
  } catch {
    return out;
  }
  return out;
}

/** 拆貼上的簡譜：回傳 [{pitch}] 或 [{skip:true}]（0 或 - ＝該拍點留空）。容錯全形、空格、換行、逗號分隔。 */
function tokenizePitches(text) {
  const chars = Array.from(String(text || "").replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[♯＃]/g, "#").replace(/[♭]/g, "b").replace(/[’′]/g, "'").replace(/[，、]/g, ","));
  const out = [];
  let i = 0;
  const isDigit = (c) => c >= "0" && c <= "9";
  while (i < chars.length) {
    const ch = chars[i];
    if (ch === "0" || ch === "-" || ch === "－" || ch === "—" || ch === "–") { out.push({ skip: true }); i++; continue; }
    let acc = "";
    if ((ch === "#" || ch === "b") && i + 1 < chars.length && /[1-7]/.test(chars[i + 1])) { acc = ch; i++; }
    const d = chars[i];
    if (d && /[1-7]/.test(d)) {
      let tok = acc + d;
      i++;
      while (i < chars.length && (chars[i] === "'" || chars[i] === ",")) {
        // 逗號後面直接接數字（例如 1,2,3）視為分隔符號，不是低八度點
        if (chars[i] === "," && i + 1 < chars.length && (isDigit(chars[i + 1]) || chars[i + 1] === "#" || chars[i + 1] === "b")) break;
        tok += chars[i];
        i++;
      }
      out.push({ pitch: normalizePitch(tok) });
      continue;
    }
    i++;
  }
  return out;
}

function ensurePitches(g) {
  const n = g.hh.length;
  if (!Array.isArray(g.pitches) || g.pitches.length !== n) {
    const old = Array.isArray(g.pitches) ? g.pitches : [];
    g.pitches = Array.from({ length: n }, (_, i) => normalizePitch(old[i]));
  }
  return g;
}

/** 依序把簡譜套到已標記的 Vocal 拍點（照時間順序）。 */
function applyPitchesToVoiceMarks(g, tokens) {
  const next = cloneGroove(g);
  ensurePitches(next);
  const slots = [];
  for (let i = 0; i < next.hh.length; i++) {
    if (next.voiceMarks && next.voiceMarks[i] && (!hasBeatDivs(next) || isVisibleIndex(next, i))) slots.push(i);
  }
  let applied = 0;
  const list = tokens || [];
  for (let k = 0; k < Math.min(list.length, slots.length); k++) {
    next.pitches[slots[k]] = list[k].skip ? "" : (list[k].pitch || "");
    applied++;
  }
  return { groove: next, applied, slots, extra: Math.max(0, list.length - slots.length) };
}

function setPitchAt(g, index, pitch) {
  const next = cloneGroove(g);
  ensurePitches(next);
  if (Number.isInteger(index) && index >= 0 && index < next.pitches.length) next.pitches[index] = normalizePitch(pitch);
  return next;
}

function clearPitches(g) {
  const next = cloneGroove(g);
  next.pitches = fill(next.hh.length, "");
  return next;
}

function lyricsToParam(lyrics = []) {
  const sparse = {};
  lyrics.forEach((text, index) => {
    const clean = String(text || "").trim().slice(0, 12);
    if (clean) sparse[index] = clean;
  });
  return Object.keys(sparse).length ? encodeURIComponent(JSON.stringify(sparse)) : "";
}

function lyricsFromParam(value, length) {
  const out = fill(length, "");
  if (!value) return out;
  try {
    const sparse = JSON.parse(value);
    for (const [key, text] of Object.entries(sparse)) {
      const index = Number(key);
      if (Number.isInteger(index) && index >= 0 && index < length && typeof text === "string") {
        out[index] = text.trim().slice(0, 12);
      }
    }
  } catch {
    return out;
  }
  return out;
}

/** Split pasted lyrics: one CJK character per token, one English/number word per token. Spaces and punctuation are skipped. */
function tokenizeLyrics(text) {
  const tokens = [];
  const chars = [...String(text || "")];
  for (let i = 0; i < chars.length; ) {
    const ch = chars[i];
    if (isLyricSkip(ch)) {
      i += 1;
      continue;
    }
    if (isLyricWordChar(ch)) {
      let word = ch;
      i += 1;
      while (i < chars.length && isLyricWordChar(chars[i])) {
        word += chars[i];
        i += 1;
      }
      while (i < chars.length && isLyricWordJoin(chars[i]) && i + 1 < chars.length && isLyricWordChar(chars[i + 1])) {
        word += chars[i] + chars[i + 1];
        i += 2;
        while (i < chars.length && isLyricWordChar(chars[i])) {
          word += chars[i];
          i += 1;
        }
      }
      tokens.push(word.slice(0, 12));
      continue;
    }
    tokens.push(ch);
    i += 1;
  }
  return tokens;
}

function isLyricSkip(ch) {
  return /\s/u.test(ch) || /\p{P}/u.test(ch);
}

function isLyricWordChar(ch) {
  return /[A-Za-z0-9]/.test(ch);
}

function isLyricWordJoin(ch) {
  return ch === "'" || ch === "’" || ch === "-";
}

/** Visible grid slots to drop lyrics onto, from startMeasure (0-based) onward. align: kick | snare | voice | all */
function lyricAlignSlots(g, { align = "kick", startMeasure = 0 } = {}) {
  const last = Math.max(0, (g.measures || 1) - 1);
  const start = Math.max(0, Math.min(last, Number(startMeasure) || 0));
  const slots = [];
  const mode = align === "snare" || align === "all" || align === "voice" ? align : "kick";
  forEachVisible(g, (idx, m) => {
    if (m < start) return;
    if (mode === "all") slots.push(idx);
    else if (mode === "snare") {
      if (g.snare && g.snare[idx]) slots.push(idx);
    } else if (mode === "voice") {
      if (g.voiceMarks && g.voiceMarks[idx]) slots.push(idx);
    } else if (g.kick && g.kick[idx]) slots.push(idx);
  });
  return slots;
}

/** Place tokens onto slots. Later unfilled slots are left as they were. */
function applyLyricsToSlots(g, tokens, slots) {
  const next = cloneGroove(g);
  if (!Array.isArray(next.lyrics) || next.lyrics.length !== stepCount(next)) {
    next.lyrics = fill(stepCount(next), "");
  }
  const list = Array.isArray(tokens) ? tokens : [];
  const places = Array.isArray(slots) ? slots : [];
  const placed = Math.min(list.length, places.length);
  for (let i = 0; i < placed; i++) {
    const idx = places[i];
    if (!Number.isInteger(idx) || idx < 0 || idx >= next.lyrics.length) continue;
    next.lyrics[idx] = String(list[i] || "").slice(0, 12);
  }
  return {
    groove: next,
    placed,
    leftover: Math.max(0, list.length - placed),
    leftoverTokens: list.slice(placed),
  };
}

function alignPastedLyrics(g, text, { align = "kick", startMeasure = 0 } = {}) {
  const tokens = tokenizeLyrics(text);
  const slots = lyricAlignSlots(g, { align, startMeasure });
  return { ...applyLyricsToSlots(g, tokens, slots), tokens, slots };
}

function barWrap(flat, npm) {
  let out = "|";
  for (let i = 0; i < flat.length; i += npm) out += flat.slice(i, i + npm) + "|";
  return out;
}

function param(query, name, fallback = null) {
  const src = query.startsWith("?") ? query.slice(1) : query;
  for (const pair of src.split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    const key = eq === -1 ? pair : pair.slice(0, eq);
    const value = eq === -1 ? "" : pair.slice(eq + 1);
    if (key.toLowerCase() === name.toLowerCase()) return decodeURIComponent(value.replace(/\+/g, " "));
  }
  return fallback;
}

function queryHasGroove(query) {
  if (!query) return false;
  if (param(query, "c", null)) return true;
  return param(query, "H", null) !== null || param(query, "S", null) !== null || param(query, "K", null) !== null;
}

/** 換行參數 Br=2,4：在第 2、第 4 小節後面換行（從 1 算）。沒有這個參數（舊連結）就照預設排。 */
function parseBreaks(text, measures) {
  const out = new Set();
  String(text || "").split(/[,，\s]+/).forEach((part) => {
    const n = parseInt(part, 10);
    if (Number.isInteger(n) && n >= 1 && n < measures) out.add(n - 1);
  });
  return [...out].sort((a, b) => a - b);
}

/** 目前有效的換行位置（排序、去重、最後一小節後面不用換）。 */
function breakList(g) {
  const n = g.measures || 1;
  return [...new Set((g.breaks || []).filter((b) => Number.isInteger(b) && b >= 0 && b < n - 1))].sort((a, b) => a - b);
}

function hasBreakAfter(g, m) {
  return breakList(g).includes(m);
}

function toggleBreak(g, m) {
  const next = cloneGroove(g);
  const list = new Set(breakList(g));
  if (list.has(m)) list.delete(m);
  else if (m >= 0 && m < g.measures - 1) list.add(m);
  next.breaks = [...list].sort((a, b) => a - b);
  return next;
}

function fromQuery(query) {
  const g = fromQueryBase(query);
  if (query && param(query, "c", null)) {
    // 20261230R30：精簡分享連結的調性、簡譜、換行等資料已由內層讀出，
    // 只有外層另外帶的參數才覆蓋。
    if (param(query, "Br", null) !== null) g.breaks = parseBreaks(param(query, "Br", ""), g.measures);
    if (param(query, "Split", null) !== null) g.split = param(query, "Split", "") === "1";
    if (param(query, "NL", null) !== null) g.noteLens = parseNoteLens(param(query, "NL", ""), g);
    const gpParam = param(query, "GP", null);
    if (gpParam) g.gpMeasures = gpFromParam(gpParam, g.measures);
    const vk = param(query, "VK", null);
    if (vk && VOCAL_KEYS.includes(vk)) g.vocalKey = vk;
    const vp = param(query, "Vp", null);
    if (vp !== null) g.pitches = pitchesFromParam(vp, g.hh.length);
    return g;
  }
  if (query) {
    g.breaks = parseBreaks(param(query, "Br", ""), g.measures);
    g.split = param(query, "Split", "") === "1";
    g.noteLens = parseNoteLens(param(query, "NL", ""), g);
  }
  const gpParam = param(query, "GP", null);
  if (gpParam) g.gpMeasures = gpFromParam(gpParam, g.measures);
  const len = g.hh.length;
  const vk = param(query, "VK", null);
  g.vocalKey = vk && VOCAL_KEYS.includes(vk) ? vk : "C";
  g.pitches = pitchesFromParam(param(query, "Vp", null), len);
  return g;
}

function fromQueryBase(query) {
  if (!query) return defaultGroove();
  const compact = param(query, "c", null);
  if (compact) return fromCompact(compact);
  const topBottom = (param(query, "TimeSig", "4/4") || "4/4").split("/");
  let top = clampInt(topBottom[0], 2, 15, 4);
  let bottom = [4, 8, 16].includes(Number(topBottom[1])) ? Number(topBottom[1]) : 4;
  let division = clampInt(param(query, "Div", 16), 1, 96, 16);
  if (!canUseDivision(division, top, bottom).ok) {
    division = 16;
    top = 4;
    bottom = 4;
  }
  let measures = clampInt(param(query, "measures", 1), 1, MAX_MEASURES, 1);
  const subText = param(query, "Sub", "") || "";
  const parsedSub = parseBeatDivs(subText, top * measures);
  const hasSub = parsedSub.some((v) => v != null);
  const npm = hasSub ? TICKS_PER_BEAT * top : notesPerMeasure(division, top, bottom);
  const g = emptyGroove({
    top,
    bottom,
    division,
    measures,
    tempo: clampInt(param(query, "tempo", DEFAULT_TEMPO), MIN_TEMPO, MAX_TEMPO, DEFAULT_TEMPO),
    swing: clampInt(param(query, "swing", 0), 0, 60, 0),
    title: param(query, "title", "") || "",
    author: param(query, "author", "") || "",
    comments: param(query, "comments", "") || "",
    metronome: clampInt(param(query, "MetronomeFreq", 0), 0, 32, 0),
    countIn: param(query, "CountIn", "") === "1",
    offset: param(query, "Offset", "1") || "1",
    metronomeSolo: param(query, "MetronomeSolo", "") === "1",
    viewMode: (param(query, "Mode", "") || "").toLowerCase() === "view",
  });
  if (hasSub) g.beatDivs = parsedSub;
  const expected = npm * measures;
  const vmParam = param(query, "VM", null);
  if (vmParam !== null) g.voiceMarks = decodeLine(vmParam, { o: "on" }, expected);
  const hh = param(query, "H", null);
  const snare = param(query, "S", null);
  const kick = param(query, "K", null);
  const lyricParam = param(query, "Ly", null);
  if (hh === null && snare === null && kick === null) {
    applyDefaults(g);
    if (hasSub) {
      const expanded = expandGrooveToTicks(g);
      expanded.beatDivs = parsedSub;
      if (lyricParam) expanded.lyrics = lyricsFromParam(lyricParam, expected);
      return expanded;
    }
    if (lyricParam) g.lyrics = lyricsFromParam(lyricParam, expected);
    return g;
  }
  g.hh = decodeLine(hh || "", CHAR_TO_HH, expected);
  g.snare = decodeLine(snare || "", CHAR_TO_SNARE, expected);
  g.kick = decodeLine(kick || "", CHAR_TO_KICK, expected);
  const t1 = param(query, "T1", null);
  const t2 = param(query, "T2", null);
  const t3 = param(query, "T3", null);
  const t4 = param(query, "T4", null);
  let shownToms = 0;
  if (t1 !== null) {
    g.tom1 = decodeLine(t1, CHAR_TO_TOM, expected);
    shownToms = Math.max(shownToms, 1);
  }
  if (t2 !== null) {
    g.tom2 = decodeLine(t2, CHAR_TO_TOM, expected);
    shownToms = Math.max(shownToms, 2);
  }
  if (t3 !== null) {
    g.tom3 = decodeLine(t3, CHAR_TO_TOM, expected);
    shownToms = Math.max(shownToms, 3);
  }
  if (t4 !== null) {
    if (t3 === null) g.tom3 = decodeLine(t4, CHAR_TO_TOM, expected);
    shownToms = Math.max(shownToms, 3);
  }
  g.showToms = shownToms;
  const sticks = param(query, "Stickings", null);
  if (sticks !== null) {
    g.showStickings = true;
    g.sticking = decodeLine(sticks, CHAR_TO_STICK, expected);
  }
  if (lyricParam) g.lyrics = lyricsFromParam(lyricParam, expected);
  if (hasSub && g.hh.length !== expected) {
    // Old-length strings with a new Sub param: treat as the global grid and expand.
    const short = notesPerMeasure(division, top, bottom) * measures;
    if (g.hh.length === short || (hh || "").replace(/\|/g, "").length === short) {
      const flat = emptyGroove({ top, bottom, division, measures });
      flat.hh = g.hh.slice(0, short);
      flat.snare = g.snare.slice(0, short);
      flat.kick = g.kick.slice(0, short);
      flat.tom1 = g.tom1.slice(0, short);
      flat.tom2 = g.tom2.slice(0, short);
      flat.tom3 = g.tom3.slice(0, short);
      flat.sticking = g.sticking.slice(0, short);
      flat.lyrics = g.lyrics.slice(0, short);
      flat.voiceMarks = (g.voiceMarks || []).slice(0, short);
      flat.pitches = (g.pitches || []).slice(0, short);
      flat.vocalKey = g.vocalKey;
      const expanded = expandGrooveToTicks(flat);
      expanded.beatDivs = parsedSub;
      expanded.showToms = g.showToms;
      expanded.showStickings = g.showStickings;
      expanded.title = g.title;
      expanded.author = g.author;
      expanded.comments = g.comments;
      expanded.tempo = g.tempo;
      expanded.swing = g.swing;
      return expanded;
    }
  }
  return g;
}

function clampInt(value, min, max, fallback) {
  const n = parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function toCompact(g) {
  const npm = notesPerMeasureOf(g);
  const bits = [
    `${g.top}/${g.bottom}`,
    g.division,
    g.tempo,
    g.swing,
    g.measures,
    "H",
    rle(encodeLine(g.hh, HH_TO_CHAR)),
    "S",
    rle(encodeLine(g.snare, SNARE_TO_CHAR)),
    "K",
    rle(encodeLine(g.kick, KICK_TO_CHAR)),
  ];
  if (g.showToms >= 1) bits.push("T1", rle(encodeLine(g.tom1, TOM_TO_CHAR)));
  if (g.showToms >= 2) bits.push("T2", rle(encodeLine(g.tom2, TOM_TO_CHAR)));
  if (g.showToms >= 3) bits.push("T3", rle(encodeLine(g.tom3, TOM_TO_CHAR)));
  if (g.showStickings || g.sticking.some(Boolean)) {
    bits.push("ST", rle(encodeLine(g.sticking, STICK_TO_CHAR)));
  }
  if (g.title) bits.push("T", encodeURIComponent(g.title));
  if (g.author) bits.push("A", encodeURIComponent(g.author));
  if (g.comments) bits.push("N", encodeURIComponent(g.comments));
  if (g.metronome) bits.push("M", g.metronome);
  if (g.countIn) bits.push("C", 1);
  if (g.offset !== "1") bits.push("O", g.offset);
  const sub = encodeBeatDivs(g);
  if (sub) bits.push("B", encodeURIComponent(sub));
  const lyrics = lyricsToParam(g.lyrics);
  if (lyrics) bits.push("W", utf8ToB64(decodeURIComponent(lyrics)));
  if (g.voiceMarks && g.voiceMarks.some(Boolean)) bits.push("VM", rle(encodeLine(g.voiceMarks, { on: "o" })));
  if (g.vocalKey && g.vocalKey !== "C" && VOCAL_KEYS.includes(g.vocalKey)) bits.push("VK", encodeURIComponent(g.vocalKey));
  { const vp = pitchesToParam(g.pitches); if (vp) bits.push("VP", utf8ToB64(decodeURIComponent(vp))); }
  const brk = breakList(g);
  if (brk.length) bits.push("BR", brk.map((b) => b + 1).join("."));
  const nl = encodeNoteLens(g);
  if (nl) bits.push("NL", nl);
  if (g.split) bits.push("SP", 1);
  return bits.join("~");
}

function utf8ToB64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/=+$/, "");
}

function b64ToUtf8(b64) {
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function rle(text) {
  return text.replace(/(.)\1+/g, (m, ch) => ch + m.length);
}

function unrle(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    let j = i + 1;
    while (j < text.length && text[j] >= "0" && text[j] <= "9") j++;
    if (j > i + 1) out += ch.repeat(parseInt(text.slice(i + 1, j), 10));
    else out += ch;
    i = j - 1;
  }
  return out;
}

function fromCompact(compact) {
  const bits = compact.split("~");
  const [sig, div, tempo, swing, measures] = bits;
  const [top, bottom] = sig.split("/").map((n) => parseInt(n, 10));
  const fields = {};
  for (let i = 5; i < bits.length; i += 2) fields[bits[i]] = bits[i + 1];
  const query = [
    `TimeSig=${top}/${bottom}`,
    `Div=${div}`,
    `Tempo=${tempo}`,
    `Swing=${swing}`,
    `Measures=${measures}`,
    `H=|${unrle(fields.H || "")}|`,
    `S=|${unrle(fields.S || "")}|`,
    `K=|${unrle(fields.K || "")}|`,
  ];
  if (fields.T1) query.push(`T1=|${unrle(fields.T1)}|`);
  if (fields.T2) query.push(`T2=|${unrle(fields.T2)}|`);
  if (fields.T3) query.push(`T3=|${unrle(fields.T3)}|`);
  if (fields.T4) query.push(`T4=|${unrle(fields.T4)}|`);
  if (fields.ST) query.push(`Stickings=|${unrle(fields.ST)}|`);
  if (fields.T) query.push(`Title=${fields.T}`);
  if (fields.A) query.push(`Author=${fields.A}`);
  if (fields.N) query.push(`Comments=${fields.N}`);
  if (fields.M) query.push(`MetronomeFreq=${fields.M}`);
  if (fields.C) query.push("CountIn=1");
  if (fields.O) query.push(`Offset=${encodeURIComponent(fields.O)}`);
  if (fields.B) query.push(`Sub=${fields.B}`);
  if (fields.W) query.push(`Ly=${encodeURIComponent(b64ToUtf8(fields.W))}`);
  if (fields.VM) query.push(`VM=|${unrle(fields.VM)}|`);
  if (fields.VK) query.push(`VK=${fields.VK}`);
  if (fields.VP) query.push(`Vp=${encodeURIComponent(b64ToUtf8(fields.VP))}`);
  if (fields.BR) query.push(`Br=${fields.BR.replace(/\./g, ",")}`);
  if (fields.SP) query.push("Split=1");
  if (fields.NL) query.push(`NL=${fields.NL}`);
  return fromQuery(query.join("&"));
}

function countSyllable(g, index) {
  const tpb = storedTicksPerBeat(g);
  const npm = tpb * g.top;
  const local = index % npm;
  const beat = Math.floor(local / tpb);
  const cells = cellsPerBeatAt(g, Math.floor(index / npm) * g.top + beat);
  const step = tpb / cells;
  const pos = Math.round((local % tpb) / step);
  const beatNum = String((beat % g.top) + 1);
  if (cells === 3) return pos === 0 ? beatNum : ["", "&", "a"][pos] || beatNum;
  if (cells === 6) return pos === 0 ? beatNum : ["", "ti", "ta", "&", "ti", "ta"][pos] || String(pos);
  if (cells === 8) return pos === 0 ? beatNum : ["", "+", "e", "+", "&", "+", "a", "+"][pos] || beatNum;
  if (isTripletDivision(g.division) && !hasBeatDivs(g)) {
    const trip = g.division / 12;
    const names = trip === 1 ? ["", "&", "a"] : ["", "ti", "ta", "&", "ti", "ta"];
    const name = names[pos] || "";
    return name ? `${beatNum}${name}` : beatNum;
  }
  if (cells === 1) return beatNum;
  if (cells === 2) return pos === 0 ? beatNum : "&";
  if (cells === 4) return [beatNum, "e", "&", "a"][pos];
  return pos === 0 ? beatNum : String(pos);
}

const PITCH = {
  // Treble-equivalent staff: Ride on the top (5th) line, Hi-hat in the space
  // above the staff, Crash on the first ledger line above (the 6th line).
  kick: "F",
  foot: "D",
  tom3: "A",
  tom2: "d",
  snare: "c",
  xstick: "^c",
  ghost: "c",
  tom1: "e",
  hat: "g",
  hatOpen: "^g",
  ride: "f",
  rideBell: "^f",
  crash: "a",
  cow: "^b",
  stack: "c'",
  click: "d'",
  clickAccent: "^d'",
};

function abcHeader() {
  return [
    "%%percmap D pedal-hi-hat x",
    "%%percmap F acoustic-bass-drum",
    "%%percmap A low-tom",
    "%%percmap d low-mid-tom",
    "%%percmap c acoustic-snare",
    "%%percmap ^c side-stick x",
    "%%percmap e high-tom",
    "%%percmap g closed-hi-hat x",
    "%%percmap ^g open-hi-hat x",
    "%%percmap f ride-cymbal-1 x",
    "%%percmap ^f ride-bell harmonic",
    "%%percmap a crash-cymbal-1 x",
    "%%percmap ^b cowbell triangle",
    "%%percmap c' chinese-cymbal x",
    "%%percmap d' hi-wood-block triangle",
    "%%percmap ^d' low-wood-block triangle",
  ].join("\n");
}

/**
 * Bars per printed line. 2026-12-04: at most 4 bars per line; dense bars (32nds,
 * tuplets, 混合 12) take more room so fewer fit. Lines are balanced (5 bars -> 3+2,
 * 7 -> 4+3) so the last line is not a lone stretched bar.
 * weightOf(m) is the number of visible cells in bar m (minimum 2 per beat).
 */
function barWeight(g, m) {
  let w = 0;
  // 混合 12（每拍 12 格）譜上會出現 32 分三連音和休止符，比格子數更佔位置，多算一點。
  for (let b = 0; b < g.top; b++) {
    const cells = cellsPerBeat(g, m, b);
    w += cells >= 12 ? cells * 1.5 : Math.max(2, cells);
  }
  return w;
}

function planSystems(g, { maxBars = 4, capacity = 64, minBars = 2 } = {}) {
  const n = Math.max(1, g.measures);
  let widest = 0;
  for (let m = 0; m < n; m++) widest = Math.max(widest, barWeight(g, m));
  // 2026-12-11 老師定案：自動換行只排一行 4 小節或一行 2 小節（寬度夠才排 4，不夠就 2）。
  // minBars=1 只給手機「兩小節太擠」時退一步用。
  const fit = capacity >= maxBars * Math.max(1, widest) ? maxBars : Math.max(1, minBars);
  // 自訂換行（像 Guitar Pro）：在記號的小節後面一定換行；兩個換行之間太長，才再自動分行。
  const stops = breakList(g).map((b) => b + 1);
  stops.push(n);
  const out = [];
  let from = 0;
  for (const to of stops) {
    const len = to - from;
    if (len <= 0) continue;
    // 一行一律排滿 fit 小節（4 或 2）；兩個換行點之間排不滿的尾巴，只可能是 2 或 1（奇數小節的最後一行），不會出現 3。
    // 老師手動換行過：兩個換行點之間不超過一行的容量，就照她設的排成一行（手動優先）。
    if (stops.length > 1 && len <= fit) {
      out.push(len);
      from = to;
      continue;
    }
    let left = len;
    while (left > 0) {
      let take = Math.min(fit, left);
      if (take === 3) take = 2;
      out.push(take);
      left -= take;
    }
    from = to;
  }
  return out;
}

function toAbc(g, { systems = null, voiceMode = false, melodyStaff = false } = {}) {
  const npm = notesPerMeasureOf(g);
  const unit = abcUnitFor(g);
  const lines = [
    "X:1",
    g.title ? `T:${g.title}` : null,
    g.author ? `C:${g.author}` : null,
    g.comments ? `N:${g.comments}` : null,
    `M:${g.top}/${g.bottom}`,
    `L:1/${unit}`,
    "%%stretchlast 1",
    "%%staffsep 8",
    "%%sysstaffsep 8",
    `Q:1/4=${g.tempo}`,
    "K:C perc",
    abcHeader(),
  ].filter(Boolean);
  const group = groupSize(g.division, g.top, g.bottom);
  // 人聲模式：五線譜改畫標記的拍點（單一聲部），不畫鼓；鼓的資料不動，關閉人聲模式就回來。
  if (voiceMode) return toAbcVoice(g, lines, npm, unit, group, systems, melodyStaff);
  if (gpHasAny(g) && !g.split) return toAbcGp(g, systems);
  if (g.split && gpHasAny(g)) {
    const li = lines.findIndex((l) => l.startsWith("L:"));
    if (li >= 0) lines[li] = "L:1/32"; // GP8 拍點時值以 1/32 為單位
    return toAbcGpSplit(g, lines, systems);
  }
  if (g.split) return toAbcSplit(g, lines, npm, unit, group, systems);
  if (isSingleBeam32(g)) return toAbcSingleBeam32(g, lines, npm, systems);
  const handsUsed = voiceHasNotes(g, "hands");
  const feetUsed = voiceHasNotes(g, "feet");
  const ctx = { hasHands: true, hasFeet: true };
  // 20261223 老師確認：沒開上下分行時，手和腳合成單一聲部、共用符桿（全部朝上）；
  // 按「上下分行」才在同一張五線譜裡分成手朝上、腳朝下兩個聲部（toAbcSplit）。
  const voices = [{ id: "1", stem: "up", voice: "all" }];
  const barsOf = (v) => {
    const measures = [];
    for (let m = 0; m < g.measures; m++) {
      measures.push(hasBeatDivs(g)
        ? layoutMixedBar(g, m, unit, v.voice, ctx)
        : layoutUniformBar(g, m, npm, group, v.voice, ctx));
    }
    return measures;
  };
  if (!systems) {
    for (const v of voices) {
      lines.push(`V:${v.id} perc stem=${v.stem}`);
      lines.push(joinBars(barsOf(v)));
    }
    return lines.join("\n");
  }
  for (const v of voices) lines.push(`V:${v.id} perc stem=${v.stem}`);
  const bars = voices.map(barsOf);
  let at = 0;
  for (const count of systems) {
    voices.forEach((v, k) => {
      lines.push(`[V:${v.id}] ` + bars[k].slice(at, at + count).map((bar) => bar + "|").join(""));
    });
    at += count;
  }
  return lines.join("\n");
}

/**
 * 人聲模式的五線譜：下方圓圈標記的拍點，在同一小節、同一拍位畫成音符（中間線 B，
 * 不對應任何鼓），歌詞寫在音符下方對齊；沒標記的地方用休止符補齊小節時值。
 * 節奏排版沿用鼓譜同一套（音符延到同拍組下一個拍點或拍組尾），所以標第 1 拍和
 * 第 1 拍後半拍就是兩個 8 分音符，只標第 1 拍就是一個 4 分音符、其餘休止。
 * 整小節沒標記也沒歌詞才畫全休止符；取消標記，音符立刻跟著消失。
 */
function voiceBarsOf(g, npm, unit, group, voice) {
  const bars = [];
  for (let m = 0; m < g.measures; m++) {
    // 每一小節重新計算臨時升降記號。
    const ctx = { hasHands: true, hasFeet: false, melState: {} };
    if (isSingleBeam32(g)) bars.push(sustainBar32(g, m, npm, ctx, voice));
    else if (hasBeatDivs(g)) bars.push(layoutMixedBar(g, m, unit, voice, ctx));
    else bars.push(layoutUniformBar(g, m, npm, group, voice, ctx));
  }
  return bars;
}

function toAbcVoice(g, lines, npm, unit, group, systems, melodyStaff = false) {
  if (melodyStaff) {
    // 20261230R30：開啟旋律譜時只畫高音譜表，點選、播放與文字都以這一行為準。
    const key = MELODY_ABC_KEY[VOCAL_KEYS.includes(g.vocalKey) ? g.vocalKey : "C"] || "C";
    const ki = lines.findIndex((l) => l.startsWith("K:"));
    if (ki >= 0) lines[ki] = "K:" + key;
  }
  const bars = voiceBarsOf(g, npm, unit, group, melodyStaff ? "melody" : "voice");
  lines.push(melodyStaff ? "V:1 treble" : "V:1 perc stem=up");
  if (!systems) {
    lines.push(joinBars(bars));
    return lines.join("\n");
  }
  let at = 0;
  for (const count of systems) {
    lines.push(bars.slice(at, at + count).map((bar) => bar + "|").join(""));
    at += count;
  }
  return lines.join("\n");
}

// 20261223i：上下分行時也照 GP8 拍點資料輸出，手部 V:1、腳部 V:2 各自依同一個拍點串列的時值畫。
function gpBeatVoiceToken(beat, voice) {
  const n = beat.notes || {};
  const parts = [];
  if (voice === "feet") {
    const kick = n.kick;
    if (kick === "normal" || kick === "both") parts.push(PITCH.kick);
    if (kick === "splash" || kick === "both" || kick === "foot_open") parts.push(PITCH.foot);
    if (n.hh === "foot_only") parts.push(PITCH.foot);
  } else {
    if (n.tom3) parts.push(PITCH.tom3);
    if (n.snare) parts.push(snarePitch(n.snare));
    if (n.tom2) parts.push(PITCH.tom2);
    if (n.tom1) parts.push(PITCH.tom1);
    if (n.hh && n.hh !== "foot_only") parts.push(hhPitch(n.hh));
  }
  if (!parts.length) return { token: "z", isRest: true };
  let pre = "";
  if (voice !== "feet") {
    if (n.snare === "accent" || (n.hh && n.hh !== "foot_only" && (n.hh === "accent" || n.hh.endsWith("_accent")))) pre += "!>!";
    if (n.snare === "flam") pre += "{c}";
    else if (n.snare === "drag") pre += "{cc}";
  }
  if (beat.lyric && voice !== "feet") {
    const safe = String(beat.lyric).replace(/"/g, "'");
    pre = `"^${safe}"` + pre;
  }
  const core = parts.length === 1 ? parts[0] : `[${parts.join("")}]`;
  return { token: pre + core, isRest: false };
}

function gpAbcBarVoice(g, beats, voice) {
  const barUnits = (g.top * 32) / g.bottom;
  const wholeRest = () => { const n = Math.round(barUnits * 1000) / 1000; return n === 1 ? "z" : `z${n}`; };
  if (!beats || !beats.length) return wholeRest();
  if (beats.every((b) => gpBeatVoiceToken(b, voice).isRest)) return wholeRest();
  const beatTicks = gpBeatTicks(g);
  const cap = gpBarCapacity(g);
  const fmt = (len32) => (len32 === 1 ? "" : String(len32));
  // 含三連音時值：維持逐拍輸出（與合併版相同的三連音寫法）
  if (beats.some((b) => gpIsTripletDur(b.dur))) {
    const out = [];
    let accTicks = 0;
    let i = 0;
    while (i < beats.length) {
      const b = beats[i];
      if (gpIsTripletDur(b.dur)) {
        let run = 1;
        while (run < 3 && i + run < beats.length && beats[i + run].dur === b.dur) run++;
        const unitLen = (b.dur * 3) / 6;
        const prefix = run === 3 ? "(3" : `(3:2:${run}`;
        let chunk = prefix;
        for (let k = 0; k < run; k++) {
          const { token } = gpBeatVoiceToken(beats[i + k], voice);
          chunk += unitLen === 1 ? token : token + unitLen;
        }
        out.push(chunk);
        accTicks += b.dur * run;
        i += run;
        if (accTicks % beatTicks === 0) out.push(" ");
        continue;
      }
      const { token, isRest } = gpBeatVoiceToken(b, voice);
      const len32 = Math.max(1, Math.round(b.dur / 3));
      const piece = token + fmt(len32);
      const prevBeat = Math.floor(accTicks / beatTicks);
      const nextBeat = Math.floor((accTicks + b.dur) / beatTicks);
      if (isRest || b.dur >= 24) {
        if (out.length && out[out.length - 1] !== " ") out.push(" ");
        out.push(piece, " ");
      } else {
        out.push(piece);
        if (nextBeat > prevBeat && (accTicks + b.dur) % beatTicks === 0) out.push(" ");
      }
      accTicks += b.dur;
      i++;
    }
    return out.join("").trim() || wholeRest();
  }
  // 20261223i：一般時值照格子鼓譜的寫法——音符延長到同聲部下一個音或拍尾，中間的空拍合併成休止符，
  // 並在每一拍之間留空白，腳部譜表不會出現一連串 16 分休止符。
  const evs = [];
  let t = 0;
  for (const b of beats) {
    const dur = Number(b.dur) || 0;
    if (dur <= 0) continue;
    const { token, isRest } = gpBeatVoiceToken(b, voice);
    evs.push({ start: t, end: t + dur, token, isRest });
    t += dur;
  }
  const barEnd = Math.max(t, 0);
  const pieces = [];
  const pushRest = (from, to) => {
    let a = from;
    while (a < to - 1e-6) {
      const beatEnd = Math.min(to, (Math.floor(a / beatTicks) + 1) * beatTicks);
      pieces.push({ start: a, text: "z" + fmt(Math.max(1, Math.round((beatEnd - a) / 3))), rest: true });
      a = beatEnd;
    }
  };
  let cursor = 0;
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i];
    if (e.isRest) continue;
    if (e.start > cursor + 1e-6) pushRest(cursor, e.start);
    let end = e.end;
    let j = i + 1;
    while (j < evs.length && evs[j].isRest) { end = evs[j].end; j++; }
    if (j >= evs.length) end = Math.max(end, Math.min(cap, barEnd) > end ? end : end);
    const beatEnd = (Math.floor(e.start / beatTicks) + 1) * beatTicks;
    const limit = Math.min(end, beatEnd);
    const noteEnd = Math.max(e.end, limit);
    // 音符本身若跨拍（例如二分音符），照原時值寫
    const finalEnd = e.end > beatEnd ? e.end : noteEnd;
    pieces.push({ start: e.start, text: e.token + fmt(Math.max(1, Math.round((finalEnd - e.start) / 3))), rest: false });
    cursor = finalEnd;
    if (end > finalEnd + 1e-6 && j < evs.length) { pushRest(finalEnd, end); cursor = end; }
    i = j - 1;
  }
  if (barEnd > cursor + 1e-6) pushRest(cursor, barEnd);
  // 每拍之間空白
  const out = [];
  let prevBeat = null;
  for (const p of pieces) {
    const bIdx = Math.floor(p.start / beatTicks);
    if (prevBeat != null && bIdx !== prevBeat && out.length && out[out.length - 1] !== " ") out.push(" ");
    out.push(p.text);
    prevBeat = bIdx;
  }
  return out.join("").trim() || wholeRest();
}

function toAbcGpSplit(g, lines, systems) {
  lines.push("%%score (1 2)");
  lines.push("V:1 perc stem=up");
  lines.push("V:2 perc stem=down");
  const voices = ["hands", "feet"];
  const bars = voices.map((voice) => {
    const out = [];
    for (let m = 0; m < g.measures; m++) {
      const beats = Array.isArray(g.gpMeasures[m]) ? g.gpMeasures[m] : measureToGpBeats(g, m);
      let bar = gpAbcBarVoice(g, beats, voice);
      // 20261223 同一張五線譜：腳部休止符改隱形，避免和手部音符、符桿擠在一起。
      if (voice === "feet" && beats && beats.some((b) => !gpBeatVoiceToken(b, "hands").isRest)) {
        bar = bar.replace(/(^|[\s(])z/g, "$1x");
      }
      out.push(bar);
    }
    return out;
  });
  const plan = systems || [g.measures];
  let at = 0;
  for (const count of plan) {
    voices.forEach((v, k) => {
      lines.push(`[V:${k + 1}] ` + bars[k].slice(at, at + count).map((bar) => bar + "|").join(""));
    });
    at += count;
  }
  return lines.join("\n");
}

/** 上下分行：上面手、下面腳，兩個譜表用大括號連在一起；各自畫自己的休止符，換行時兩行一起換。 */
function toAbcSplit(g, lines, npm, unit, group, systems) {
  const ctx = { hasHands: true, hasFeet: true, split: true };
  const voices = [
    { id: "1", stem: "up", voice: "hands" },
    { id: "2", stem: "down", voice: "feet" },
  ];
  const single32 = isSingleBeam32(g);
  const barsOf = (v) => {
    const out = [];
    for (let m = 0; m < g.measures; m++) {
      if (single32) out.push(sustainBar32(g, m, npm, ctx, v.voice));
      else out.push(hasBeatDivs(g) ? layoutMixedBar(g, m, unit, v.voice, ctx) : layoutUniformBar(g, m, npm, group, v.voice, ctx));
    }
    return out;
  };
  lines.push("%%score (1 2)");
  for (const v of voices) lines.push(`V:${v.id} perc stem=${v.stem}`);
  const bars = voices.map(barsOf);
  // 20261223 同一張五線譜：腳部整小節沒音時改用隱形休止符，不要在手部音符旁多畫休止符。
  for (let m = 0; m < bars[1].length; m++) {
    if (/^x\d*$/.test(bars[1][m]) || /^z\d*$/.test(bars[1][m])) {
      if (!/^z\d*$/.test(bars[0][m])) bars[1][m] = bars[1][m].replace(/^z/, "x");
    }
  }
  const plan = systems || [g.measures];
  let at = 0;
  for (const count of plan) {
    voices.forEach((v, k) => {
      lines.push(`[V:${v.id}] ` + bars[k].slice(at, at + count).map((bar) => bar + "|").join(""));
    });
    at += count;
  }
  return lines.join("\n");
}

// 32 分格子：單一聲部、符干一律朝上，採「每個音寫到下一個音為止」的標準延長規則。
// 一拍 8 點：間隔 1 點＝32 分（三條橫線）、間隔 2 點＝16 分（兩條）、間隔 3 點＝附點 16 分，以此類推。
// 最後一個音延到小節尾；音符不跨拍，除非整拍起頭、並剛好延到拍尾或小節尾。
// 空點只在第一個音之前、或音符寫不滿時，用隱形休止符（x）佔位，畫面上不顯示。
function isSingleBeam32(g) {
  return g.division === 32 && !hasBeatDivs(g);
}

const DRAWABLE_32 = [32, 24, 16, 12, 8, 6, 4, 3, 2, 1];

/** n 個 32 分格的空位，寫成最少個可畫的休止符（例如 3 格＝附點 16 分休止符，7 格＝附點 8 分＋32 分）。 */
function restCells32(n) {
  let out = "";
  let left = n;
  while (left > 0) {
    const take = DRAWABLE_32.find((v) => v <= left) || 1;
    out += take > 1 ? `z${take}` : "z";
    left -= take;
  }
  return out;
}

function sustainBar32(g, m, npm, ctx, voice = "all") {
  const tokens = [];
  for (let i = 0; i < npm; i++) tokens.push(abcToken(g, m * npm + i, voice, ctx));
  const whole = wholeBarRest(tokens, g, 32);
  if (whole) return whole;
  const onsets = [];
  tokens.forEach((t, i) => { if (!/z$/.test(t)) onsets.push(i); });
  const segs = [];
  onsets.forEach((start, k) => {
    const next = k + 1 < onsets.length ? onsets[k + 1] : npm;
    const span = next - start;
    const beatEnd = (Math.floor(start / 8) + 1) * 8;
    let limit = start % 8 === 0 && next % 8 === 0 ? span : Math.min(span, beatEnd - start);
    // 32 分單聲部手腳合一：兩個聲部的上限都看，取小的。
    if (g.noteLens) {
      for (const v of voice === "all" ? ["hands", "feet"] : [voice === "melody" ? "voice" : voice]) {
        const cap32 = Number(g.noteLens[noteLenKey(v, m * npm + start)]);
        if (Number.isInteger(cap32) && cap32 >= 1) limit = Math.min(limit, cap32);
      }
    }
    const take = DRAWABLE_32.find((n) => n <= limit) || 1;
    segs.push({ start, len: take, text: tokens[start] + (take > 1 ? take : "") });
  });
  const beats = [];
  let pos = 0;
  let s = 0;
  // 2026-12-11：空的格子要畫休止符（以前用隱形的 x 佔位，所以譜上看起來音符憑空從第二格開始）。
  const hidden = (n) => (n <= 0 ? "" : restCells32(n));
  for (let b = 0; b < npm; b += 8) {
    if (b < pos) continue;
    const end = Math.min(npm, b + 8);
    let out = "";
    let at = b;
    while (s < segs.length && segs[s].start < end) {
      const seg = segs[s];
      out += hidden(seg.start - at) + seg.text;
      at = seg.start + seg.len;
      s++;
    }
    pos = Math.max(at, end);
    if (at < end) out += hidden(end - at);
    beats.push(out);
  }
  return beats.join(" ");
}

function toAbcSingleBeam32(g, lines, npm, systems = null) {
  const out = lines.slice();
  out.push("V:1 perc stem=up");
  const ctx = { hasHands: true, hasFeet: false };
  const bars = [];
  for (let m = 0; m < g.measures; m++) bars.push(sustainBar32(g, m, npm, ctx));
  if (!systems) {
    out.push(joinBars(bars));
    return out.join("\n");
  }
  let at = 0;
  for (const count of systems) {
    out.push(bars.slice(at, at + count).map((bar) => bar + "|").join(""));
    at += count;
  }
  return out.join("\n");
}

function joinBars(measures) {
  let body = "";
  measures.forEach((bar, i) => {
    body += bar + (i % 2 === 1 || i === measures.length - 1 ? "|\n" : "|");
  });
  return body.trim();
}


// ---- 音符長度加減（2026-12-22 恢復）：編輯模式點選音符後按 ＋／－，一格一格調整寫出長度 ----
// 原本規則：一個音寫到同聲部下一個音為止、或拍組尾（layoutSmartBeat 的 sustain）。
// 「－」：記一個長度上限（noteLens），譜上寫短一點、後面補休止符；格子裡的音不刪。
// 「＋」：先把上限放寬一格；已延到下一個音時，把下一個音往後推一格（推到的位置已有同聲部音就合併掉那個音），
//         這個音就多一格。已延到拍組尾（下一拍開頭）就不能再加——跨拍延長要連音線，目前不做，明說。
// 聲部跟譜面一致：hands＝Hi-hat／小鼓／通鼓，feet＝大鼓／踩鈸腳踩。選哪一列就調那個聲部的音。
function noteLenKey(voice, index) {
  return `${voice}:${index}`;
}
function voiceOnsetAt(g, index, voice) {
  return abcVoiceParts(g, index, voice).length > 0;
}
// 含 index 的那個拍組（譜上一起連桿／sustain 的範圍）的可見格子索引，由左到右。
function groupVisibleIndices(g, index) {
  const tpb = storedTicksPerBeat(g);
  const npm = tpb * g.top;
  const measure = Math.floor(index / npm);
  const local = index - measure * npm;
  if (hasBeatDivs(g)) {
    const beat = Math.floor(local / tpb);
    const cells = cellsPerBeat(g, measure, beat);
    return Array.from({ length: cells }, (_, c) => tickIndex(g, measure, beat, c));
  }
  const group = groupSize(g.division, g.top, g.bottom);
  const start = measure * npm + Math.floor(local / group) * group;
  const end = Math.min(measure * npm + npm, start + group);
  const out = [];
  for (let i = start; i < end; i++) out.push(i);
  return out;
}
// 不加上限時這個音會寫幾格（到同聲部下一個音或拍組尾）。
function implicitNoteSpan(g, index, voice) {
  const cols = groupVisibleIndices(g, index);
  const pos = cols.indexOf(displayIndex(g, index));
  if (pos < 0) return 0;
  for (let k = pos + 1; k < cols.length; k++) {
    if (voiceOnsetAt(g, cols[k], voice)) return k - pos;
  }
  return cols.length - pos;
}
// 目前實際寫出的格數（上限與自然長度取小）；該格該聲部沒音回 0。
function writtenNoteLen(g, index, voice) {
  if (!voiceOnsetAt(g, index, voice)) return 0;
  const implicit = implicitNoteSpan(g, index, voice);
  const cap = g.noteLens ? Number(g.noteLens[noteLenKey(voice, index)]) : NaN;
  if (!Number.isInteger(cap) || cap < 1) return implicit;
  return Math.max(1, Math.min(cap, implicit));
}
function setNoteLenCap(g, index, voice, cap) {
  if (!g.noteLens) g.noteLens = {};
  const key = noteLenKey(voice, index);
  if (cap == null || cap >= implicitNoteSpan(g, index, voice)) delete g.noteLens[key];
  else g.noteLens[key] = Math.max(1, cap);
}
// 該聲部在這一格的音（列名→值），推下一個音／合併時用。hh 的 foot_only 算 feet、其餘算 hands。
function voiceNotesAt(g, index, voice) {
  const out = {};
  if (voice === "feet") {
    if (g.kick[index]) out.kick = g.kick[index];
    if (g.hh[index] === "foot_only") out.hh = "foot_only";
  } else {
    if (g.hh[index] && g.hh[index] !== "foot_only") out.hh = g.hh[index];
    if (g.snare[index]) out.snare = g.snare[index];
    for (const tom of ["tom1", "tom2", "tom3"]) if (g[tom][index]) out[tom] = g[tom][index];
  }
  return out;
}
function clearVoiceNotesAt(g, index, voice) {
  for (const inst of Object.keys(voiceNotesAt(g, index, voice))) g[inst][index] = null;
}
// delta=+1 延長一格、-1 縮短一格。回 { groove, len, changed, reason, pushed, merged }；
// changed=false 時 groove 是原物件、reason 說明為什麼（min／beat-end／no-note）。
function adjustNoteLen(g, index, voice, delta) {
  const len = writtenNoteLen(g, index, voice);
  if (!len) return { groove: g, len: 0, changed: false, reason: "no-note" };
  const implicit = implicitNoteSpan(g, index, voice);
  if (delta < 0) {
    if (len <= 1) return { groove: g, len, changed: false, reason: "min" };
    const next = cloneGroove(g);
    setNoteLenCap(next, index, voice, len - 1);
    return { groove: next, len: len - 1, changed: true };
  }
  if (len < implicit) {
    const next = cloneGroove(g);
    setNoteLenCap(next, index, voice, len + 1);
    return { groove: next, len: len + 1, changed: true };
  }
  // 已延到下一個音或拍組尾：找同拍組下一個同聲部音，往後推一格讓出位置。
  const cols = groupVisibleIndices(g, index);
  const pos = cols.indexOf(displayIndex(g, index));
  let nxtPos = -1;
  for (let k = pos + 1; k < cols.length; k++) {
    if (voiceOnsetAt(g, cols[k], voice)) { nxtPos = k; break; }
  }
  if (nxtPos < 0) return { groove: g, len, changed: false, reason: "beat-end" };
  const nxt = cols[nxtPos];
  // 推到的位置：下一格可見格子（可跨拍組／小節，但不超出全曲）。
  const allCols = [];
  forEachVisible(g, (i) => allCols.push(i));
  const at = allCols.indexOf(nxt);
  const target = at >= 0 && at + 1 < allCols.length ? allCols[at + 1] : null;
  const notes = voiceNotesAt(g, nxt, voice);
  const canPush =
    target != null &&
    !voiceOnsetAt(g, target, voice) &&
    Object.keys(notes).every((inst) => !g[inst][target]);
  const next = cloneGroove(g);
  clearVoiceNotesAt(next, nxt, voice);
  let pushed = false;
  if (canPush) {
    for (const [inst, value] of Object.entries(notes)) next[inst][target] = value;
    // 歌詞／手法跟著被推的音走（目標是空的才搬，不蓋掉別人的）。
    if (next.lyrics && next.lyrics[nxt] && !next.lyrics[target]) {
      next.lyrics[target] = next.lyrics[nxt];
      next.lyrics[nxt] = "";
    }
    if (next.sticking && next.sticking[nxt] && !next.sticking[target]) {
      next.sticking[target] = next.sticking[nxt];
      next.sticking[nxt] = null;
    }
    pushed = true;
  }
  // 被推／被合併那個音的長度上限：推走就跟著走，合併掉就清掉。
  if (next.noteLens) {
    const oldKey = noteLenKey(voice, nxt);
    if (pushed && next.noteLens[oldKey] != null) next.noteLens[noteLenKey(voice, target)] = next.noteLens[oldKey];
    delete next.noteLens[oldKey];
  }
  // 讓出位置後自然長度可能多不只一格（合併掉下一個音時），上限鎖在剛好多一格，
  // 之後再按 ＋ 一格一格放寬，跟「－」對稱。
  setNoteLenCap(next, index, voice, len + 1);
  return { groove: next, len: writtenNoteLen(next, index, voice), changed: true, pushed, merged: !pushed };
}
// 分享連結 NL 參數：h12.2,f4.1（h=hands、f=feet、索引.格數）。只帶還對得上音的上限。
function encodeNoteLens(g) {
  const parts = [];
  for (const [key, cap] of Object.entries(g.noteLens || {})) {
    const [voice, atText] = key.split(":");
    const at = Number(atText);
    if ((voice !== "hands" && voice !== "feet") || !Number.isInteger(at)) continue;
    if (!Number.isInteger(cap) || cap < 1) continue;
    if (!voiceOnsetAt(g, at, voice)) continue;
    if (cap >= implicitNoteSpan(g, at, voice)) continue;
    parts.push(`${voice === "hands" ? "h" : "f"}${at}.${cap}`);
  }
  return parts.sort().join(",");
}
function parseNoteLens(text, g) {
  const out = {};
  const total = stepCount(g);
  for (const part of String(text || "").split(",")) {
    const m = /^([hf])(\d+)\.(\d+)$/.exec(part.trim());
    if (!m) continue;
    const voice = m[1] === "h" ? "hands" : "feet";
    const at = Number(m[2]);
    const cap = Number(m[3]);
    if (at < 0 || at >= total || cap < 1 || cap > 64) continue;
    if (!voiceOnsetAt(g, at, voice)) continue;
    out[noteLenKey(voice, at)] = cap;
  }
  return out;
}

function abcVoiceParts(g, idx, voice) {
  const kick = g.kick[idx];
  const hh = g.hh[idx];
  const feet = [];
  const hands = [];
  if (kick === "normal" || kick === "both") feet.push(PITCH.kick);
  if (kick === "splash" || kick === "both" || kick === "foot_open") feet.push(PITCH.foot);
  if (hh === "foot_only") feet.push(PITCH.foot);
  if (g.showToms >= 3 && g.tom3[idx]) hands.push(PITCH.tom3);
  const snare = g.snare[idx];
  if (snare) hands.push(snarePitch(snare));
  if (g.showToms >= 2 && g.tom2[idx]) hands.push(PITCH.tom2);
  if (g.showToms >= 1 && g.tom1[idx]) hands.push(PITCH.tom1);
  if (hh && hh !== "foot_only") hands.push(hhPitch(hh));
  if (voice === "feet") return feet;
  if (voice === "hands") return hands;
  return hands.concat(feet);
}

function voiceHasNotes(g, voice) {
  const total = Math.min(stepCount(g), notesPerMeasureOf(g) * g.measures);
  for (let i = 0; i < total; i++) {
    if (abcVoiceParts(g, i, voice).length) return true;
  }
  return false;
}

function abcUnit(division) {
  if (division === 8 || division === 12) return 8;
  if (division === 16 || division === 24) return 16;
  if (division >= 96) return 64;
  return 32;
}

function abcUnitFor(g) {
  if (!hasBeatDivs(g)) return abcUnit(g.division);
  let densest = defaultCellsPerBeat(g);
  for (let i = 0; i < g.top * g.measures; i++) densest = Math.max(densest, cellsPerBeatAt(g, i));
  if (densest >= 8) return 32;
  if (densest >= 4 || densest === 6) return 16;
  return 8;
}

/** 整小節所有格子都沒有音：畫一個全休止符 (Z)；這個聲部沒音但別的聲部有音就用隱形的 (X)。
 *  格子上有歌詞或手法標記時不合併，免得標記消失。 */
// 20261223i：不用多小節休止符 Z／X（abcjs 會在上方多畫一個數字「1」），改畫一般全休止符，長度＝整小節。
function wholeBarRest(tokens, g, unit) {
  if (!tokens.length) return null;
  const glyph = tokens.every((t) => t === "z") ? "z" : tokens.every((t) => t === "x") ? "x" : null;
  if (!glyph) return null;
  const units = g && unit ? (g.top * unit) / g.bottom : 0;
  if (!(units > 0)) return glyph === "z" ? "Z" : "X";
  const n = Math.round(units * 1000) / 1000;
  return n === 1 ? glyph : glyph + n;
}

function layoutUniformBar(g, m, npm, group, voice, ctx) {
  const tokens = [];
  for (let i = 0; i < npm; i++) tokens.push(abcToken(g, m * npm + i, voice, ctx));
  const whole = wholeBarRest(tokens, g, abcUnitFor(g));
  if (whole) return whole;
  // group / (division/4) is 1 in x/4 (a quarter-note beat) and 1.5 in 6/8, 9/8,
  // 12/8 (a dotted-quarter group of straight 8ths — not a triplet).
  const groupQuarters = group / (g.division / 4);
  return layoutBar(tokens, g.division, group, groupQuarters, barNoteCaps(g, m, npm, voice));
}

/** One bar with per-beat subdivisions: tuplet brackets for 3/6, 32nds for 8, existing beaming otherwise. */
function layoutMixedBar(g, m, unit, voice, ctx) {
  const beats = [];
  const all = [];
  for (let b = 0; b < g.top; b++) {
    const cells = cellsPerBeat(g, m, b);
    const tokens = [];
    const caps = [];
    for (let c = 0; c < cells; c++) {
      const idx = tickIndex(g, m, b, c);
      tokens.push(abcToken(g, idx, voice, ctx));
      const cap = g.noteLens ? Number(g.noteLens[noteLenKey(voice === "melody" ? "voice" : voice, idx)]) : NaN;
      caps.push(Number.isInteger(cap) && cap >= 1 ? cap : null);
    }
    all.push(...tokens);
    const halfInfo = halfTripInfo(g.beatDivs && g.beatDivs[m * g.top + b]);
    if (halfInfo) beats.push(layoutHalfTripBeat(tokens, beatTickOffsets(g, m * g.top + b), halfInfo, unit));
    else beats.push(layoutCustomBeat(tokens, cells, unit, caps.some((c) => c != null) ? caps : null));
  }
  const whole = wholeBarRest(all, g, unit);
  if (whole) return whole;
  return beats.join(" ");
}

/** 半拍三連音：三連音的半拍寫成 16 分音符（雙符槓）加 (3:2:3，只框那半拍；另一半拍照直格寫。 */
function layoutHalfTripBeat(tokens, offsets, info, unit) {
  if (!tokens.length) return "";
  const quarterUnits = unit / 4;
  if (tokens.every(isRestToken)) {
    const kind = restKindOf(tokens, 0, tokens.length);
    return quarterUnits === 1 ? kind : kind + quarterUnits;
  }
  const six = unit / 16;
  const firstCount = offsets.filter((t) => t < 12).length;
  const halves = [
    { trip: info.first, tokens: tokens.slice(0, firstCount) },
    { trip: info.second, tokens: tokens.slice(firstCount) },
  ];
  let out = "";
  for (const h of halves) {
    if (!h.tokens.length) continue;
    if (h.trip) {
      const body = h.tokens.slice(0, 3);
      while (body.length < 3) body.push("z");
      out += "(3:2:3" + tupletStartFix(body.map((t) => lengthenToken(t, six)).join(""));
    } else {
      out += layoutSmartBeat(h.tokens, h.tokens.length, unit, 0.5, null);
    }
  }
  return out;
}

function layoutCustomBeat(tokens, cells, unit, caps = null) {
  return layoutSmartBeat(tokens, cells, unit, 1, caps);
}

function isRestToken(token) {
  const core = String(token || "")
    .replace(/"[^"]*"/g, "")
    .replace(/![^!]*!/g, "")
    .replace(/\{[^}]*\}/g, "");
  return core === "z" || core === "x";
}

/** x＝這一格這個聲部沒音，但另一個聲部有音，所以不畫休止符（隱形）。z＝所有聲部都沒音，要畫休止符。 */
function isHiddenRestToken(token) {
  const core = String(token || "")
    .replace(/"[^"]*"/g, "")
    .replace(/![^!]*!/g, "")
    .replace(/\{[^}]*\}/g, "");
  return core === "x";
}

/** 把 from..to 的休止符格子依「畫／不畫」切成連續的段。 */
function restRuns(tokens, from, to) {
  const runs = [];
  for (let i = from; i < to; i++) {
    const kind = isHiddenRestToken(tokens[i]) ? "x" : "z";
    const last = runs[runs.length - 1];
    if (last && last.token === kind) last.span += 1;
    else runs.push({ token: kind, start: i, span: 1 });
  }
  return runs;
}

/** abcjs 遇到「連音括號第一個就是隱形休止符 (x)」會當掉，所以括號開頭的 x 改成會畫出來的 z（只在連音起頭、別的聲部剛好有音時才會發生）。 */
function tupletStartFix(text) {
  // 實測連音括號裡只要有隱形休止符，兩個聲部錯開時 abcjs 就可能當掉，所以連音括號內一律畫出休止符。
  return String(text).replace(/("[^"]*"|![^!]*!|\{[^}]*\})|x/g, (m, keep) => (keep ? keep : "z"));
}

/** from..to 之間只要有一格不用畫，就整段當隱形休止符。 */
function restKindOf(tokens, from, to) {
  for (let i = from; i < to; i++) if (isHiddenRestToken(tokens[i])) return "x";
  return "z";
}

function gcdInt(a, b) {
  a = Math.abs(Number(a) || 0);
  b = Math.abs(Number(b) || 0);
  while (b) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

function abcUnitsForSpan(cells, unit, span, groupQuarters = 1) {
  return (span / cells) * groupQuarters * (unit / 4);
}

function isPlainOrDotted(units, unit) {
  if (!Number.isFinite(units) || units <= 0) return false;
  return SIMPLE_LENGTHS.has((units / unit).toFixed(10));
}

function sustainSegments(tokens, caps = null) {
  const onsets = [];
  tokens.forEach((token, i) => {
    if (!isRestToken(token)) onsets.push(i);
  });
  if (!onsets.length) return restRuns(tokens, 0, tokens.length);
  const segs = [];
  if (onsets[0] > 0) segs.push(...restRuns(tokens, 0, onsets[0]));
  onsets.forEach((start, k) => {
    const end = k + 1 < onsets.length ? onsets[k + 1] : tokens.length;
    // 音符長度上限（按「－」縮短）：寫到上限就停，剩下的格子補休止符。
    const cap = caps && Number.isInteger(caps[start]) && caps[start] >= 1 ? caps[start] : null;
    const span = cap ? Math.min(cap, end - start) : end - start;
    segs.push({ token: tokens[start], start, span });
    if (start + span < end) segs.push(...restRuns(tokens, start + span, end));
  });
  return segs;
}

function splitDrawableRun(token, slots, writtenSlot, unit, kindAt = null) {
  const bits = [];
  let left = slots;
  let first = true;
  while (left > 0) {
    let take = left;
    while (take > 1 && !isPlainOrDotted(take * writtenSlot, unit)) take--;
    if (take < 1 || !isPlainOrDotted(take * writtenSlot, unit)) return null;
    const restToken = isRestToken(token) ? token : null;
    // 音符後面寫不滿的尾巴，用 kindAt 決定是畫休止符 (z) 還是隱形 (x)。
    const use = first && !restToken ? token : restToken || (kindAt ? kindAt(slots - left, take) : "z");
    bits.push(lengthenToken(use, take * writtenSlot));
    first = false;
    left -= take;
  }
  return bits;
}

/** One beat, one voice: use the coarsest regular values and as few rests as possible.
 *  A lone kick on the downbeat becomes a quarter (or an 8th if it does not fill the beat).
 *  6-tuplet beats are written as (6:4, not a string of 32nd-triplet fragments.
 *  A 16th beat next to a 6-tuplet stays in 16ths, never 32nds plus leftover rests. */
function layoutSmartBeat(tokens, cells, unit, groupQuarters = 1, caps = null) {
  if (!tokens.length) return "";
  const beatUnits = groupQuarters * (unit / 4);
  if (tokens.every(isRestToken)) {
    // 整拍都沒有音：畫一個四分休止符（附點拍就畫附點四分）。別的聲部有音的地方不畫。
    const runs = restRuns(tokens, 0, tokens.length);
    if (runs.length === 1) return beatUnits <= 1 ? runs[0].token : runs[0].token + beatUnits;
  }
  const segs = sustainSegments(tokens, caps);
  let step = cells;
  for (const seg of segs) step = gcdInt(step, seg.start);
  if (!step) step = 1;
  const unitsOf = (span) => abcUnitsForSpan(cells, unit, span, groupQuarters);
  const straightOk =
    Number.isInteger(cells / step) &&
    segs.every((seg) => seg.span % step === 0 && isPlainOrDotted(unitsOf(seg.span), unit));
  if (straightOk) return segs.map((seg) => lengthenToken(seg.token, unitsOf(seg.span))).join("");

  // 一般（非連音）的拍：寫不成單一音值的空格，拆成最少個可畫的休止符，不要一格一格各畫一個。
  const straightBeat = (cells & (cells - 1)) === 0 || Math.abs(groupQuarters - 1) > 1e-9;
  if (straightBeat && Number.isInteger(cells / step)) {
    const body = [];
    let ok = true;
    for (const seg of segs) {
      const n = seg.span / step;
      const bits = Number.isInteger(n) && n > 0
        ? splitDrawableRun(seg.token, n, unitsOf(step), unit, (at, len) => restKindOf(tokens, seg.start + at * step, seg.start + (at + len) * step))
        : null;
      if (!bits) { ok = false; break; }
      body.push(...bits);
    }
    if (ok && body.length) return body.join("");
  }

  // 3- and 6-slot figures are tuplets only when the group fills one quarter.
  // A 6/8 (or 9/8, 12/8) group of three 8ths is a straight dotted-quarter beat.
  const tupletBeat = Math.abs(groupQuarters - 1) < 1e-9;
  const slots = cells / step;
  if (tupletBeat && Number.isInteger(slots) && (slots === 3 || slots === 6)) {
    const p = slots;
    const q = slots === 3 ? 2 : 4;
    const writtenSlot = beatUnits / q;
    const body = [];
    let ok = true;
    for (const seg of segs) {
      const n = seg.span / step;
      if (!Number.isInteger(n) || n <= 0) { ok = false; break; }
      const bits = splitDrawableRun(seg.token, n, writtenSlot, unit, (at, len) => restKindOf(tokens, seg.start + at * step, seg.start + (at + len) * step));
      if (!bits) { ok = false; break; }
      body.push(...bits);
    }
    if (ok && body.length) { return `(${p}:${q}:${body.length}` + tupletStartFix(body.join("")); }
  }
  if (cells === 12 && tupletBeat) return layoutTwelveFallback(tokens, unit);
  return tokens.map((token) => lengthenToken(token, unitsOf(1))).join("");
}

/** When 16ths and 6-tuplets share a beat, write 16th-sized groups as 16ths, and only
 *  keep a 32nd-triplet bracket for a group that actually needs the inner cells. */
function layoutTwelveFallback(tokens, unit) {
  const parts = [];
  for (let i = 0; i < tokens.length; i += 3) {
    const group = tokens.slice(i, i + 3);
    while (group.length < 3) group.push("z");
    const abc16 = unit / 16;
    if (group.every(isRestToken)) parts.push({ kind: "rest", units: abc16, token: restKindOf(group, 0, group.length) });
    else if (isRestToken(group[1]) && isRestToken(group[2])) parts.push({ kind: "note", token: group[0], units: abc16 });
    else parts.push({ kind: "tuplet", text: "(3" + tupletStartFix(group.join("")) });
  }
  const merged = [];
  for (const part of parts) {
    const last = merged[merged.length - 1];
    if (part.kind === "rest" && last && last.kind === "rest" && last.token === part.token) last.units += part.units;
    else merged.push({ ...part });
  }
  return merged
    .map((part) => {
      if (part.kind === "tuplet") return part.text;
      const token = part.token;
      return lengthenToken(token, part.units);
    })
    .join("");
}


function lengthenToken(token, units) {
  if (Math.abs(units - 1) < 1e-9) return token;
  if (units === 2) return token + "2";
  if (units === 0.5) return token + "/2";
  if (units === 4) return token + "4";
  if (Number.isInteger(units) && units > 1) return token + String(units);
  if (units === 0.25) return token + "/4";
  return token;
}

// Fractions of a whole note that abcjs can draw. Anything else, such as 10/64, raises
// "Duration not representable".
const ABC_DRAWABLE = new Set(
  [
    0.5, 0.75, 0.875, 0.9375, 0.96875, 0.984375, 0.25, 0.375, 0.4375, 0.46875, 0.484375, 0.4921875, 0.125,
    0.1875, 0.21875, 0.234375, 0.2421875, 0.24609375, 0.0625, 0.09375, 0.109375, 0.1171875, 0.12109375,
    0.123046875, 0.03125, 0.046875, 0.0546875, 0.05859375, 0.060546875, 0.0615234375, 0.015625, 0.0234375,
    0.02734375, 0.029296875, 0.0302734375, 0.03076171875,
  ].map((value) => value.toFixed(10))
);

function layoutBar(tokens, division, group, groupQuarters, caps = null) {
  const unit = abcUnit(division);
  const q = groupQuarters != null ? groupQuarters : group / (division / 4);
  const parts = [];
  for (let i = 0; i < tokens.length; i += group) {
    const slice = tokens.slice(i, i + group);
    const sliceQ = group ? q * (slice.length / group) : q;
    parts.push(layoutSmartBeat(slice, slice.length, unit, sliceQ, caps ? caps.slice(i, i + group) : null));
  }
  return parts.join(" ");
}
// 這一小節每個格子的長度上限（沒有上限＝null），給 layout 用。
function barNoteCaps(g, m, npm, voice) {
  if (!g.noteLens || !Object.keys(g.noteLens).length) return null;
  const caps = [];
  for (let i = 0; i < npm; i++) {
    const cap = Number(g.noteLens[noteLenKey(voice === "melody" ? "voice" : voice, m * npm + i)]);
    caps.push(Number.isInteger(cap) && cap >= 1 ? cap : null);
  }
  return caps.some((c) => c != null) ? caps : null;
}

// Plain and single-dotted lengths only (no double dots), as fractions of a whole note.
const SIMPLE_LENGTHS = new Set(
  [1, 0.5, 0.25, 0.125, 0.0625, 0.03125, 0.75, 0.375, 0.1875, 0.09375, 0.046875].map((value) =>
    value.toFixed(10)
  )
);

// Within one beat, a hit lasts until the next hit (or the end of the beat), so
// "1 . . a" reads as a dotted 8th + 16th and "1 . & ." as two 8ths, with no
// filler 16th rests. Rests only appear before the first hit of the beat.
// "e" and "a" only reads as 16th rest, 8th, 16th.
function collapseStraight(tokens, division) {
  // Every straight grid (including 32nds) sustains a hit until the next hit
  // or the end of the beat, and merges leftover empty cells into as few rests
  // as possible (16th, 8th, dotted, or a quarter rest for a silent beat).
  return sustainBeat(tokens, division);
}

function sustainBeat(tokens, division) {
  const unit = 1 / abcUnit(division);
  const onsets = [];
  tokens.forEach((token, i) => {
    if (token !== "z") onsets.push(i);
  });
  if (onsets.length === 0) return restMarks(tokens.length, division);
  let out = onsets[0] > 0 ? restMarks(onsets[0], division) : "";
  onsets.forEach((start, k) => {
    const end = k + 1 < onsets.length ? onsets[k + 1] : tokens.length;
    let take = end - start;
    while (take > 1 && !SIMPLE_LENGTHS.has((take * unit).toFixed(10))) take--;
    out += take === 1 ? tokens[start] : tokens[start] + take;
    if (end - start > take) out += restMarks(end - start - take, division);
  });
  return out;
}

function renderPieceRun(pieces, division, separateTuplets) {
  let out = "";
  let rest = 0;
  const flush = () => {
    if (!rest) return;
    const mark = restMarks(rest, division);
    if (separateTuplets && out && !out.endsWith(" ")) out += " ";
    out += mark;
    rest = 0;
  };
  for (const piece of pieces) {
    if (piece.rest) rest += piece.rest;
    else {
      flush();
      if (separateTuplets && out && !out.endsWith(" ")) out += " ";
      out += piece.text;
    }
  }
  flush();
  return out;
}

function restMarks(units, division) {
  const abcL = abcUnit(division);
  const unit = 1 / abcL;
  const parts = [];
  let left = units;
  while (left > 0) {
    let take = 1;
    for (let size = left; size >= 1; size--) {
      const duration = size * unit;
      if (duration + 1e-9 >= 1 || ABC_DRAWABLE.has(duration.toFixed(10))) {
        take = size;
        break;
      }
    }
    parts.push(take === 1 ? "z" : "z" + take);
    left -= take;
  }
  return parts.join("");
}

function soundingParts(g, idx) {
  const parts = [];
  const kick = g.kick[idx];
  if (kick === "normal" || kick === "both") parts.push(PITCH.kick);
  if (kick === "splash" || kick === "both" || kick === "foot_open") parts.push(PITCH.foot);
  if (g.showToms >= 3 && g.tom3[idx]) parts.push(PITCH.tom3);
  const snare = g.snare[idx];
  if (snare) parts.push(snarePitch(snare));
  if (g.showToms >= 2 && g.tom2[idx]) parts.push(PITCH.tom2);
  if (g.showToms >= 1 && g.tom1[idx]) parts.push(PITCH.tom1);
  const hh = g.hh[idx];
  if (hh && hh !== "foot_only") parts.push(hhPitch(hh));
  const placeholder = hh === "foot_only" && parts.length === 0;
  if (placeholder) parts.push(PITCH.hat);
  return { parts, placeholder, floatPlus: hh === "foot_only" && !placeholder };
}

function staffMarks(g) {
  const total = Math.min(g.hh.length, notesPerMeasureOf(g) * g.measures);
  const marks = [];
  for (let i = 0; i < total; i++) {
    const { parts, placeholder, floatPlus } = soundingParts(g, i);
    if (parts.length === 0) continue;
    const snare = g.snare[i];
    const kick = g.kick[i];
    const hh = g.hh[i];
    const heads = {};
    if (snare === "ghost") heads.c = { ghost: true };
    if (snare === "rimshot") heads.c = { rim: true };
    if (snare === "buzz") heads.c = { buzz: true };
    if (kick === "foot_open") heads.D = { footOpen: true };
    if (hh === "half") heads.g = { half: true };
    if (hh === "open") heads.g = { open: true };
    if (hh === "closed_plus") heads.g = { plus: true };
    if (hh === "crash_tie") heads.a = { tie: true };
    if (hh === "crash_roll") heads.a = { roll: true };
    if (placeholder) heads.g = { hide: true, plus: true };
    marks.push({ heads, floatPlus });
  }
  return marks;
}

function shouldAttachMark(voice, kind, parts, otherParts, ctx) {
  const hasHands = !ctx || ctx.hasHands !== false;
  const hasFeet = !ctx || ctx.hasFeet !== false;
  if (!voice || voice === "all") return true;
  if (parts.length) {
    if (otherParts.length) return kind === "stick" ? voice === "hands" : voice === "hands";
    return true;
  }
  if (otherParts.length) return false;
  if (hasHands && hasFeet) return voice === "hands";
  return true;
}


// 20261230R29：人聲旋律五線譜。簡譜音高依調性寫成高音譜表音名，調號已有的升降不重複寫，
// 同一小節內前面改過的升降若不再適用，補上還原或新的升降記號。
const MELODY_LETTERS = "CDEFGAB";
const MELODY_LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const MELODY_TONIC_LETTER = { C: "C", G: "G", D: "D", A: "A", E: "E", B: "B", "F#": "F", F: "F", Bb: "B", Eb: "E", Ab: "A", Db: "D" };
const MELODY_KEYSIG = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, "F#": 6, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5 };
const MELODY_ABC_KEY = { C: "C", G: "G", D: "D", A: "A", E: "E", B: "B", "F#": "F#", F: "F", Bb: "Bb", Eb: "Eb", Ab: "Ab", Db: "Db" };

function melodyKeyAlter(key, letter) {
  const n = MELODY_KEYSIG[key] || 0;
  if (n > 0) return "FCGDAEB".slice(0, n).includes(letter) ? 1 : 0;
  if (n < 0) return "BEADGCF".slice(0, -n).includes(letter) ? -1 : 0;
  return 0;
}

function melodyAbcPitch(vocalKey, pitchStr, barState) {
  const p = normalizePitch(pitchStr);
  if (!p) return null;
  const m = /^([#b]?)([1-7])(.*)$/.exec(p);
  if (!m) return null;
  const key = VOCAL_KEYS.includes(vocalKey) ? vocalKey : "C";
  const midi = pitchToMidi(key, p);
  if (midi == null) return null;
  const tonicLetter = MELODY_TONIC_LETTER[key] || "C";
  const letter = MELODY_LETTERS[(MELODY_LETTERS.indexOf(tonicLetter) + Number(m[2]) - 1) % 7];
  let best = null;
  for (let octave = 1; octave <= 8; octave++) {
    const natural = (octave + 1) * 12 + MELODY_LETTER_PC[letter];
    const alt = midi - natural;
    if (Math.abs(alt) <= 2 && (!best || Math.abs(alt) < Math.abs(best.alt))) best = { octave, alt };
  }
  if (!best) return null;
  const stateKey = letter + best.octave;
  const current = barState && Object.prototype.hasOwnProperty.call(barState, stateKey)
    ? barState[stateKey]
    : melodyKeyAlter(key, letter);
  let acc = "";
  if (best.alt !== current) {
    acc = best.alt === 2 ? "^^" : best.alt === 1 ? "^" : best.alt === 0 ? "=" : best.alt === -1 ? "_" : "__";
  }
  if (barState) barState[stateKey] = best.alt;
  let name;
  if (best.octave >= 5) name = letter.toLowerCase() + "'".repeat(best.octave - 5);
  else name = letter + ",".repeat(Math.max(0, 4 - best.octave));
  return acc + name;
}

function abcToken(g, idx, voice = "all", ctx = null) {
  // 人聲聲部：標記的拍點畫成中間線的音符 B（不對應任何鼓），沒標記就是休止符。
  const isMelody = voice === "melody";
  const isVoice = voice === "voice" || isMelody;
  // 20261230R30：有標記但還沒選音高的拍點，畫成中間線的灰色叉號音符，不當成休止符。
  const parts = isMelody
    ? g.voiceMarks && g.voiceMarks[idx]
      ? [normalizePitch(g.pitches && g.pitches[idx])
          ? (melodyAbcPitch(g.vocalKey || "C", g.pitches[idx], ctx && ctx.melState) || "B")
          : "B"]
      : []
    : isVoice
    ? g.voiceMarks && g.voiceMarks[idx]
      ? ["B"]
      : []
    : voice === "hands" || voice === "feet"
      ? abcVoiceParts(g, idx, voice)
      : soundingParts(g, idx).parts;
  const snare = g.snare[idx];
  const hh = g.hh[idx];
  // 休止符只畫在「所有聲部都沒有音」的格子：這個聲部沒音、但另一個聲部有音，就用隱形休止符 (x)；
  // 同時有手和腳兩個聲部時，腳的聲部一律不畫休止符（避免上下各畫一個）。
  const otherVoiceName = voice === "hands" ? "feet" : voice === "feet" ? "hands" : null;
  const otherSounding = otherVoiceName ? abcVoiceParts(g, idx, otherVoiceName).length > 0 : false;
  // 20261224d：上下分行是上下兩個譜表，手部沒音的格子一律畫休止符（不再因腳部同格有音改成隱形 x，
  // 否則手部整拍空白會被拆成「隱形 16 分＋附點八分休止符」）。
  const splitHands = !!(ctx && ctx.split && voice === "hands");
  const restGlyph = isVoice || splitHands ? "z" : otherSounding || (voice === "feet" && ctx && ctx.hasHands && ctx.hasFeet) ? "x" : "z";
  let token = parts.length === 0 ? restGlyph : parts.length === 1 ? parts[0] : `[${parts.join("")}]`;
  if (voice !== "feet" && !isVoice) {
    const decos = [];
    if (snare === "accent" || CYMBAL_ACCENT_KINDS.has(hh)) decos.push("!accent!");
    token = decos.join("") + token;
    if (snare === "flam") token = "{/c}" + token;
    if (snare === "drag") token = "{/cc}" + token;
  }
  const lyric = cleanAnnotation(g.lyrics && g.lyrics[idx]);
  const stick =
    !isVoice && g.showStickings && g.sticking[idx]
      ? g.sticking[idx] === "C"
        ? countSyllable(g, idx)
        : g.sticking[idx] === "RL"
          ? "R/L"
          : g.sticking[idx]
      : "";
  const otherVoice = voice === "hands" ? "feet" : voice === "feet" ? "hands" : null;
  const otherParts = otherVoice ? abcVoiceParts(g, idx, otherVoice) : [];
  const useLyric = lyric && (isVoice || shouldAttachMark(voice, "lyric", parts, otherParts, ctx));
  const useStick = stick && shouldAttachMark(voice, "stick", parts, otherParts, ctx);
  // 人聲模式歌詞寫在音符正下方，一個字對它標記的那個音符；鼓譜歌詞維持在上方。
  // Stickings always sit under the staff. Putting them above when there was no
  // lyric made 16th-note R/L collide with neighbouring lyrics once the type grew.
  if (isVoice && useLyric) token = `"_${lyric}"${token}`;
  else if (useLyric && useStick) token = `"^${lyric}""_${stick}"${token}`;
  else if (useLyric) token = `"^${lyric}"${token}`;
  else if (useStick) token = `"_${stick}"${token}`;
  return token;
}

function cleanAnnotation(text) {
  return String(text || "")
    .replace(/["\\\r\n]/g, "")
    .trim()
    .slice(0, 12);
}

function snarePitch(kind) {
  if (kind === "xstick") return PITCH.xstick;
  return PITCH.snare;
}

function hhPitch(kind) {
  switch (kind) {
    case "open":
    case "half":
    case "closed_plus":
    case "accent":
      return PITCH.hat;
    case "crash":
    case "crash_accent":
    case "crash_tie":
    case "crash_tie_accent":
    case "crash_roll":
    case "crash_roll_accent":
      return PITCH.crash;
    case "ride":
    case "ride_accent":
      return PITCH.ride;
    case "ride_bell":
    case "ride_bell_accent":
      return PITCH.rideBell;
    case "cow_bell":
    case "cow_bell_accent":
      return PITCH.cow;
    case "stacker":
    case "stacker_accent":
      return PITCH.stack;
    case "click":
      return PITCH.click;
    case "click_accent":
      return PITCH.clickAccent;
    default:
      return PITCH.hat;
  }
}

function swingExtraQuarters(slot, division, swingPct) {
  const p = (swingPct || 0) / 100;
  if (p <= 0) return 0;
  if (isTripletDivision(division)) {
    return slot % 3 === 2 ? (4 / division) * p : 0;
  }
  if (division >= 32) {
    const pos = slot % 8;
    if (pos === 2 || pos === 3 || pos === 6 || pos === 7) return 0.25 * p;
    return 0;
  }
  if (division >= 16) {
    const pos = slot % 4;
    return pos === 1 || pos === 3 ? 0.25 * p : 0;
  }
  return slot % 2 === 1 ? 0.5 * p : 0;
}

const MIDI = {
  kick: 36,
  foot: 44,
  snare: 38,
  xstick: 37,
  tom1: 50,
  tom2: 47,
  tom3: 43,
  hat: 42,
  hatOpen: 46,
  hatHalf: 46,
  hatAccent: 42,
  hatClose: 42,
  crash: 49,
  ride: 51,
  rideBell: 53,
  cow: 56,
  stack: 52,
  click: 76,
  clickSoft: 77,
  wood: 76,
};

function hitsForGroove(g, { solo = false } = {}) {
  const npm = notesPerMeasureOf(g);
  const secondsPerQuarter = 60 / g.tempo;
  const hits = [];
  for (let i = 0; i < g.hh.length; i++) {
    if (hasBeatDivs(g) && !isVisibleIndex(g, i)) continue;
    const measure = Math.floor(i / npm);
    const quarters = slotTimeQuarters(g, i);
    const time = quarters * secondsPerQuarter;
    // q＝這一格在譜中的位置（四分音符為單位，含 swing 位移）；框選循環用它判斷鼓點在不在框內，
    // flam／drag 的倚音跟主音同一個 q，不會被框選切掉。
    const push = (inst, vel, dt = 0) => hits.push({ time: time + dt, q: quarters, midi: MIDI[inst] ?? 38, inst, vel });
    if (!solo) {
      if (!g.mute.kick[measure]) addKick(g.kick[i], push);
      if (!g.mute.snare[measure]) addSnare(g.snare[i], push, cellDurationQuarters(g, i) * secondsPerQuarter);
      if (g.showToms >= 1 && !g.mute.tom1[measure] && g.tom1[i]) push("tom1", 108);
      if (g.showToms >= 2 && !g.mute.tom2[measure] && g.tom2[i]) push("tom2", 102);
      if (g.showToms >= 3 && !g.mute.tom3[measure] && g.tom3[i]) push("tom3", 96);
      if (!g.mute.hh[measure]) addHat(g.hh[i], push);
    }
  }
  return hits.sort((a, b) => a.time - b.time);
}

function addKick(kind, push) {
  if (kind === "normal" || kind === "both") push("kick", 112);
  if (kind === "splash" || kind === "both") push("foot", 90);
  if (kind === "foot_open") push("hatOpen", 96);
}

function addSnare(kind, push, slotSec) {
  if (!kind) return;
  if (kind === "accent") push("snareAccent", 112);
  else if (kind === "ghost") push("ghost", 40);
  else if (kind === "rimshot") push("snareRim", 120);
  else if (kind === "xstick") push("xstick", 84);
  else if (kind === "buzz") {
    // 2026-12-04：Buzz 只播一次老師錄的那一段（22_buzz 第 2 下），不再疊 7 下假彈跳，
    // 以前彈跳超過 0.15 秒會再觸發一次錄音，聽起來像疊了兩三次、不是原本那一下。
    push("buzz", 100);
  } else if (kind === "flam") {
    // Flam：前面一下普通小鼓（倚音）提早 32 毫秒，接著重音；以前倚音用幽靈音又再調小聲，幾乎聽不到。
    push("snare", 92, -0.032);
    push("snareAccent", 112);
  } else if (kind === "drag") {
    push("ghost", 36, -0.05);
    push("ghost", 44, -0.028);
    push("snare", 96);
  } else push("snare", 92);
}

function addHat(kind, push) {
  if (!kind) return;
  switch (kind) {
    case "open":
      push("hatOpen", 100);
      break;
    case "half":
      push("hatHalf", 84);
      break;
    case "closed_plus":
      push("hatClose", 96);
      break;
    case "foot_only":
      push("foot", 90);
      break;
    case "accent":
      push("hatAccent", 122);
      break;
    case "crash":
    case "crash_tie":
      push("crash", 110);
      break;
    case "crash_accent":
    case "crash_tie_accent":
      push("crash", 124);
      break;
    case "crash_roll":
      push("crash", 104);
      push("crash", 88, 0.06);
      break;
    case "crash_roll_accent":
      push("crash", 122);
      push("crash", 100, 0.06);
      break;
    case "ride":
      push("ride", 96);
      break;
    case "ride_accent":
      push("ride", 122);
      break;
    case "ride_bell":
      push("rideBell", 108);
      break;
    case "ride_bell_accent":
      push("rideBell", 124);
      break;
    case "cow_bell":
      push("cow", 110);
      break;
    case "cow_bell_accent":
      push("cow", 124);
      break;
    case "stacker":
      push("stack", 100);
      break;
    case "stacker_accent":
      push("stack", 122);
      break;
    case "click":
      push("clickSoft", 100);
      break;
    case "click_accent":
      push("click", 118);
      break;
    default:
      push("hat", 92);
  }
}

// 人聲數拍：拍位 → 音節。整拍念 1–7（第 8 拍以後從 1 循環），16 分位置念 e、and、a。
const VOX_SYLLABLES = ["vox1", "vox2", "vox3", "vox4", "vox5", "vox6", "vox7", "voxe", "voxand", "voxa"];
function voxFor(fromBar, beatDur) {
  const pos = fromBar / beatDur;
  const beat = Math.floor(pos + 1e-6);
  const frac = pos - beat;
  const near = (x) => Math.abs(frac - x) < 1e-4 || (x === 0 && Math.abs(frac - 1) < 1e-4);
  if (near(0)) {
    // 第5版：拍頭念 1–7（6/8、7/8 會念到 six、seven）；第 8 拍以後沒有錄音，從 1 循環。
    const n = ((Math.round(pos) % 7) + 7) % 7 + 1;
    return `vox${n}`;
  }
  if (near(0.25)) return "voxe";
  if (near(0.5)) return "voxand";
  if (near(0.75)) return "voxa";
  return null;
}

// sound：人聲模式的拍點音色（"voice" 老師人聲數拍／"piano" 鋼琴／"wood" 木魚／"click" 節拍音）。
// 不給 sound 時維持原本行為（voice=true 人聲、否則第一拍牛鈴＋click），舊功能不動。
function metronomeHits(g, { offset = "1", rate = 4, voice = false, sound: timbre = null } = {}) {
  if (!rate) return [];
  const spq = 60 / g.tempo;
  const beatDur = 4 / g.bottom;
  const barQ = g.top * beatDur;
  const totalQ = barQ * g.measures;
  const shiftQ = slotTimeQuarters(g, offsetShiftSlots(g, offset));
  const step = 4 / rate;
  const hits = [];
  for (let q = shiftQ; q < totalQ - 1e-9; q += step) {
    // 強弱拍要用「偏移後」的格子判斷（local），不能用小節內的絕對位置（fromBar）：
    // Offset click 選 e／&／a（或 Rotate 輪到這些）時，點擊落在反拍上，
    // 若還用絕對位置篩選，4 分音符會整組被篩掉、完全沒聲音（2026-12-15 老師回報）。
    // 人聲數拍仍用絕對位置，才會念出實際的拍位（例如偏移到 & 就念 and）。
    const local = ((q - shiftQ) % barQ + barQ) % barQ;
    const fromBar = (q % barQ + barQ) % barQ;
    const onQuarter = Math.abs(local / beatDur - Math.round(local / beatDur)) < 1e-6;
    const onEighth = Math.abs(local / (beatDur / 2) - Math.round(local / (beatDur / 2))) < 1e-6;
    const accent = Math.abs(local) < 1e-6;
    let sound = null;
    if (rate === 4 && onQuarter) sound = accent ? "one" : "quarter";
    if (rate === 8 && onEighth) sound = accent ? "one" : onQuarter ? "quarter" : "eighth";
    if (rate === 16) {
      sound = accent ? "one" : onQuarter ? "quarter" : onEighth ? "eighth" : "soft";
    }
    if (!sound) continue;
    const one = sound === "one";
    const vox = voice || timbre === "voice" ? voxFor(fromBar, beatDur) : null;
    if (vox) {
      hits.push({
        time: q * spq,
        q,
        midi: one ? 56 : 76,
        inst: vox,
        vel: one ? 118 : sound === "quarter" ? 104 : 92,
        metronome: true,
      });
      continue;
    }
    // 人聲模式選了音色就只出該音色的拍點：鋼琴／木魚／節拍音都不帶牛鈴等鼓組聲；
    // 人聲念不到的位置（例如三連音）退回輕 click，也不放鼓。
    const inst = timbre === "piano"
      ? (one ? "pianoAccent" : "piano")
      : timbre === "wood"
        ? (one ? "woodAccent" : "wood")
        : timbre
          ? (sound === "soft" ? "clickSoft" : "click")
          : (one ? "cow" : sound === "soft" ? "clickSoft" : "click");
    hits.push({
      time: q * spq,
      q,
      midi: one && !timbre ? 56 : sound === "soft" ? 77 : 76,
      inst,
      vel: sound === "soft" ? 58 : one ? 118 : sound === "quarter" ? 96 : 78,
      metronome: true,
    });
  }
  return hits;
}

// 人聲模式標記的拍點：播放時在標記處出所選音色的重音，讓學生聽到「這裡要唱」；
 // 數拍的格子照常出聲，大小鼓一律不放。sound 同 metronomeHits 的 timbre。
function voiceMarkHits(g, { vocalSound = "piano" } = {}) {
  if (!g.voiceMarks || !g.voiceMarks.some(Boolean)) return [];
  if (vocalSound === "mute") return [];
  const spq = 60 / g.tempo;
  const hits = [];
  for (let i = 0; i < g.voiceMarks.length; i++) {
    if (!g.voiceMarks[i]) continue;
    if (hasBeatDivs(g) && !isVisibleIndex(g, i)) continue;
    const q = slotTimeQuarters(g, i);
    // 20261223g：有設簡譜音高就帶頻率；dur 先記到下一個拍點的秒數（最後一個到譜尾），上限 1.2 秒
    const pitch = g.pitches ? normalizePitch(g.pitches[i]) : "";
    const freq = pitch ? pitchToFreq(g.vocalKey || "C", pitch) : null;
    hits.push({ time: q * spq, q, vocalBeat: vocalSound, voiceMark: true, index: i, pitch, freq });
  }
  const totalQ = g.measures * g.top * (4 / g.bottom);
  for (let k = 0; k < hits.length; k++) {
    const nextQ = k + 1 < hits.length ? hits[k + 1].q : Math.max(totalQ, hits[k].q + 1);
    hits[k].dur = Math.max(0.12, Math.min(1.2, (nextQ - hits[k].q) * spq));
  }
  return hits;
}

function eighthSlot(g, index, shift) {
  const per = Math.max(1, g.division / 8);
  return (index - shift + g.division * 8) % per === 0;
}

function sixteenthSlot(g, index, shift) {
  const per = Math.max(1, g.division / 16);
  return (index - shift + g.division * 8) % per === 0;
}

function isAccentSlot(g, index, shift) {
  const npm = notesPerMeasure(g.division, g.top, g.bottom);
  const local = ((index - shift) % npm + npm) % npm;
  return local === 0;
}

function offsetChoices(division) {
  if (isTripletDivision(division)) return ["1", "&", "a", "rotate"];
  if (division <= 8) return ["1", "&", "rotate"];
  return ["1", "e", "&", "a", "rotate"];
}

function offsetShiftSlots(g, offset) {
  const name = offset === "rotate" ? "1" : offset;
  const tpb = storedTicksPerBeat(g);
  if (isTripletDivision(g.division) && !hasBeatDivs(g)) {
    const per = g.division / g.top / (g.bottom / 4);
    const map = { 1: 0, "&": Math.floor(per / 3), a: Math.floor((2 * per) / 3) };
    return map[name] || 0;
  }
  const sixteenth = Math.max(1, tpb / 4);
  const map = { 1: 0, e: sixteenth, "&": sixteenth * 2, a: sixteenth * 3 };
  return Number.isFinite(map[name]) ? map[name] : 0;
}

function nextRotateOffset(division, current) {
  const choices = offsetChoices(division).filter((c) => c !== "rotate");
  const idx = Math.max(0, choices.indexOf(current));
  return choices[(idx + 1) % choices.length];
}

function encodeMidi(hits, tempo) {
  const tpq = 480;
  const events = [];
  const uspq = Math.round(60000000 / tempo);
  events.push({ tick: 0, bytes: [0xff, 0x51, 0x03, (uspq >> 16) & 0xff, (uspq >> 8) & 0xff, uspq & 0xff] });
  events.push({ tick: 0, bytes: [0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08] });
  const secPerTick = 60 / tempo / tpq;
  for (const hit of hits) {
    const tick = Math.max(0, Math.round(hit.time / secPerTick));
    const dur = Math.max(20, Math.round((hit.inst === "hatOpen" || hit.inst === "crash" ? 0.4 : 0.12) / secPerTick));
    const note = hit.midi & 127;
    const vel = Math.max(1, Math.min(127, hit.vel | 0));
    events.push({ tick, bytes: [0x99, note, vel] });
    events.push({ tick: tick + dur, bytes: [0x89, note, 0] });
  }
  events.sort((a, b) => a.tick - b.tick || a.bytes[0] - b.bytes[0]);
  events.push({ tick: (events[events.length - 1]?.tick || 0) + tpq, bytes: [0xff, 0x2f, 0x00] });
  const track = encodeTrack(events);
  const header = bytes(4, "MThd", [0, 0, 0, 6, 0, 0, 0, 1, (tpq >> 8) & 0xff, tpq & 0xff]);
  return concat(header, track);
}

function encodeTrack(events) {
  const data = [];
  let last = 0;
  for (const event of events) {
    data.push(...vlq(event.tick - last));
    data.push(...event.bytes);
    last = event.tick;
  }
  const len = data.length;
  return bytes(4, "MTrk", [(len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff, ...data]);
}

function vlq(value) {
  if (value < 0) value = 0;
  const chunks = [value & 0x7f];
  value >>= 7;
  while (value) {
    chunks.unshift((value & 0x7f) | 0x80);
    value >>= 7;
  }
  return chunks;
}

function bytes(n, ascii, rest) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(ascii.charCodeAt(i));
  out.push(...rest);
  return out;
}

function concat(...arrays) {
  const out = [];
  for (const a of arrays) out.push(...a);
  return new Uint8Array(out);
}

function beatPositions(section, triplet) {
  if (triplet) {
    const map = {
      0: [],
      1: [0],
      2: [1],
      3: [2],
      4: [],
      5: [0, 1],
      6: [1, 2],
      7: [2, 0],
      8: [],
      9: [0],
      10: [1, 2],
      11: [0, 1, 2],
      12: [],
      13: [],
      14: [],
      15: [0, 1, 2],
    };
    return map[section] || [];
  }
  const map = {
    0: [],
    1: [0],
    2: [1],
    3: [2],
    4: [3],
    5: [0, 1],
    6: [1, 2],
    7: [2, 3],
    8: [3, 0],
    9: [0, 2],
    10: [1, 3],
    11: [0, 1, 2],
    12: [1, 2, 3],
    13: [2, 3, 0],
    14: [3, 0, 1],
    15: [0, 1, 2, 3],
  };
  return map[section] || [];
}

function simplifyPositions(beats, triplet) {
  const last = triplet ? 2 : 3;
  const drop = triplet ? [0] : [0, 1];
  for (let b = 0; b < beats.length; b++) {
    const prev = beats[(b + beats.length - 1) % beats.length];
    if (prev.includes(last)) beats[b] = beats[b].filter((p) => !drop.includes(p));
  }
  return beats;
}

/** Build a practice variation of the first measure. */
function buildPermutation(g, { kind = "kick", sections = [0, 1, 2, 3, 4], simplify = false, accentGrid = false, diddles = false } = {}) {
  const triplet = isTripletDivision(g.division);
  const division = triplet ? 12 : 16;
  const usable = sections.filter((id) => beatPositions(id, triplet).length || id === 0);
  const unique = [...new Set(usable.length ? usable : [0])].sort((a, b) => a - b);
  const base = resampleMeasure(g, division);
  const perBeat = division / g.bottom;
  const beatsInBar = g.top;
  const measures = [];
  for (const section of unique) {
    let positions = beatPositions(section, triplet);
    const beatSets = Array.from({ length: beatsInBar }, () => positions.slice());
    if (simplify && kind === "kick") simplifyPositions(beatSets, triplet);
    const hh = base.hh.slice();
    const snare = base.snare.slice();
    const kick = fill(base.hh.length, null);
    const tom1 = base.tom1.slice();
    const tom2 = base.tom2.slice();
    const tom3 = base.tom3.slice();
    for (let b = 0; b < beatsInBar; b++) {
      for (let s = 0; s < perBeat; s++) {
        const idx = b * perBeat + s;
        const userKick = base.kick[idx];
        const foot = userKick === "splash" || userKick === "both";
        const on = beatSets[b].includes(s);
        if (kind === "kick") {
          if (section === 0) {
            kick[idx] = foot ? "splash" : null;
          } else if (on && foot) kick[idx] = "both";
          else if (on) kick[idx] = "normal";
          else if (foot) kick[idx] = "splash";
        } else if (section === 0) {
          kick[idx] = userKick;
        } else {
          kick[idx] = userKick;
          if (accentGrid || diddles) snare[idx] = on ? (diddles ? "buzz" : "accent") : "ghost";
          else snare[idx] = on ? "normal" : null;
        }
      }
    }
    measures.push({ hh, snare, kick, tom1, tom2, tom3 });
  }
  const out = emptyGroove({
    top: g.top,
    bottom: g.bottom,
    division,
    measures: measures.length,
    tempo: g.tempo,
    swing: g.swing,
    title: g.title ? `${g.title} (${kind} permutation)` : `${kind === "kick" ? "Kick" : "Snare"} permutation`,
    author: g.author,
    comments: g.comments,
    showToms: g.showToms,
    showStickings: false,
  });
  out.hh = measures.flatMap((m) => m.hh);
  out.snare = measures.flatMap((m) => m.snare);
  out.kick = measures.flatMap((m) => m.kick);
  out.tom1 = measures.flatMap((m) => m.tom1);
  out.tom2 = measures.flatMap((m) => m.tom2);
  out.tom3 = measures.flatMap((m) => m.tom3);
  return out;
}

function resampleMeasure(g, toDivision) {
  // 排列練習 reads the first measure at a uniform grid. Per-beat 連音
  // are mapped onto coincident positions of that grid and otherwise dropped.
  const source = hasBeatDivs(g) ? setDivision(g, g.division).groove : g;
  const npm = notesPerMeasureOf(source);
  const fromDiv = source.division;
  const toNpm = notesPerMeasure(toDivision, source.top, source.bottom);
  const take = (arr) => {
    const out = fill(toNpm, null);
    for (let i = 0; i < toNpm; i++) {
      const src = (i * fromDiv) / toDivision;
      if (Math.abs(src - Math.round(src)) < 1e-6) out[i] = arr[Math.round(src)] ?? null;
    }
    return out;
  };
  return {
    hh: take(source.hh.slice(0, npm)),
    snare: take(source.snare.slice(0, npm)),
    kick: take(source.kick.slice(0, npm)),
    tom1: take(source.tom1.slice(0, npm)),
    tom2: take((source.tom2 || []).slice(0, npm)),
    tom3: take((source.tom3 || source.tom4 || []).slice(0, npm)),
  };
}


// ---- 20261223b：真正 GP8 拍位串列編輯模型（96 ticks = 全音符，24 ticks = 四分音符） ----
const GP_TICKS_WHOLE = 96;
const GP_DUR_LADDER = [3, 6, 9, 12, 18, 24, 36, 48, 72, 96];
// 20261224b：＋／－用的純基本時值（不含附點）
const GP_PLAIN_DURS = [3, 6, 12, 24, 48, 96];
const GP_STANDARD_DURS = [96, 72, 48, 36, 24, 18, 16, 12, 9, 8, 6, 4, 3];
const GP_DUR_LABELS = {
  3: "32分",
  4: "16分三連音",
  6: "16分",
  8: "8分三連音",
  9: "附點16分",
  12: "8分",
  16: "4分三連音",
  18: "附點8分",
  24: "4分",
  36: "附點4分",
  48: "2分",
  72: "附點2分",
  96: "全音符",
};
const GP_DRUM_KEYS = ["hh", "snare", "kick", "tom1", "tom2", "tom3"];

function cloneGpBeat(b) {
  return {
    dur: b.dur,
    notes: b.notes ? { ...b.notes } : {},
    lyric: b.lyric || "",
  };
}

function cloneGpMeasures(arr) {
  if (!Array.isArray(arr)) return null;
  return arr.map((m) => (Array.isArray(m) ? m.map(cloneGpBeat) : null));
}

function gpBarCapacity(g) {
  return Math.round((g.top || 4) * (GP_TICKS_WHOLE / (g.bottom || 4)));
}

function gpBeatTicks(g) {
  return GP_TICKS_WHOLE / (g.bottom || 4);
}

function gpHasAny(g) {
  return !!(g && Array.isArray(g.gpMeasures) && g.gpMeasures.length === g.measures && g.gpMeasures.some((m) => Array.isArray(m)));
}

function gpMeasureSum(beats) {
  if (!Array.isArray(beats)) return 0;
  let sum = 0;
  for (const b of beats) sum += Number(b.dur) || 0;
  return sum;
}

function gpFormatBeats(val) {
  const rounded = Math.round(val * 100) / 100;
  if (Math.abs(rounded - Math.round(rounded)) < 1e-6) return String(Math.round(rounded));
  return String(Number(rounded.toFixed(2)));
}

function gpMeasureStatus(g, m) {
  const cap = gpBarCapacity(g);
  const beatTicks = gpBeatTicks(g);
  const beats = g.gpMeasures && g.gpMeasures[m];
  const sum = Array.isArray(beats) ? gpMeasureSum(beats) : cap;
  const diff = sum - cap;
  const diffBeats = Math.abs(diff) / beatTicks;
  const label = diff === 0 ? "" : diff < 0 ? `差 ${gpFormatBeats(diffBeats)} 拍` : `超 ${gpFormatBeats(diffBeats)} 拍`;
  return { sum, cap, diff, beatTicks, label };
}

function gpDurLabel(dur) {
  return GP_DUR_LABELS[dur] || `${gpFormatBeats(dur / 24)} 拍`;
}

function gpStepDur(dur, delta) {
  const mapTriplet = { 4: 6, 8: 12, 16: 24 };
  const base = mapTriplet[dur] || dur;
  let idx = GP_DUR_LADDER.indexOf(base);
  if (idx === -1) {
    idx = 0;
    for (let i = 0; i < GP_DUR_LADDER.length; i++) {
      if (Math.abs(GP_DUR_LADDER[i] - base) < Math.abs(GP_DUR_LADDER[idx] - base)) idx = i;
    }
  }
  // 20261224b：＋／－只在純基本時值之間切換（32分、16分、8分、4分、2分、全音符），不經過附點；附點改用 . 鍵開關。
  const cur = GP_DUR_LADDER[idx];
  if (delta > 0) {
    for (let i = 0; i < GP_PLAIN_DURS.length; i++) if (GP_PLAIN_DURS[i] > cur) return GP_PLAIN_DURS[i];
    return GP_PLAIN_DURS[GP_PLAIN_DURS.length - 1];
  }
  for (let i = GP_PLAIN_DURS.length - 1; i >= 0; i--) if (GP_PLAIN_DURS[i] < cur) return GP_PLAIN_DURS[i];
  return GP_PLAIN_DURS[0];
}

function gpToggleDot(dur) {
  const dotMap = { 6: 9, 9: 6, 12: 18, 18: 12, 24: 36, 36: 24, 48: 72, 72: 48 };
  return dotMap[dur] || dur;
}

function gpToggleTriplet(dur) {
  const tripMap = { 6: 4, 4: 6, 12: 8, 8: 12, 24: 16, 16: 24 };
  return tripMap[dur] || dur;
}

function gpSplitRestTicks(span, startTick, beatTicks) {
  const out = [];
  let pos = startTick;
  let left = span;
  const standard = [96, 48, 24, 12, 8, 6, 4, 3];
  while (left > 0) {
    const toNextBeat = beatTicks - (pos % beatTicks);
    const limit = (pos % beatTicks !== 0 && toNextBeat < left) ? toNextBeat : left;
    let take = standard.find((d) => d <= limit) || Math.min(limit, 3);
    if (take > left) take = left;
    out.push({ dur: take, notes: {}, lyric: "" });
    pos += take;
    left -= take;
  }
  return out;
}

// 游標所在的拍若是 3／6 連音，回傳一格連音的 tick 數；否則回傳 0。
function tupletCellTicksAt(g, m, tick, beatTicks) {
  if (!hasBeatDivs(g)) return 0;
  const halfBeat = Math.max(0, Math.min(g.top - 1, Math.floor(tick / beatTicks)));
  const half = halfTripInfo(g.beatDivs && g.beatDivs[m * g.top + halfBeat]);
  if (half) {
    const inFirst = tick % beatTicks < beatTicks / 2;
    return (inFirst ? half.first : half.second) ? 4 : 0;
  }
  const beat = Math.max(0, Math.min(g.top - 1, Math.floor(tick / beatTicks)));
  const cells = cellsPerBeat(g, m, beat);
  if (!isTupletCells(cells)) return 0;
  const cell = beatTicks / cells;
  return cell >= 3 ? cell : 0;
}

function measureToGpBeats(g, m) {
  const cap = gpBarCapacity(g);
  const beatTicks = gpBeatTicks(g);
  const npm = notesPerMeasureOf(g);
  const startIdx = m * npm;
  const endIdx = startIdx + npm;
  const barQ = g.top * (4 / g.bottom);
  const barStartQ = m * barQ;
  const events = [];
  for (let i = startIdx; i < endIdx; i++) {
    if (hasBeatDivs(g) && !isVisibleIndex(g, i)) continue;
    const notes = {};
    let hasAny = false;
    for (const k of GP_DRUM_KEYS) {
      if (k === "tom1" && g.showToms < 1) continue;
      if (k === "tom2" && g.showToms < 2) continue;
      if (k === "tom3" && g.showToms < 3) continue;
      if (g[k] && g[k][i]) {
        notes[k] = g[k][i];
        hasAny = true;
      }
    }
    const lyric = (g.lyrics && g.lyrics[i]) || "";
    if (!hasAny && !lyric) continue;
    const q = slotTimeQuarters(g, i) - barStartQ;
    const tick = Math.max(0, Math.min(cap - 3, Math.round(q * 24)));
    if (events.length && events[events.length - 1].tick === tick) {
      Object.assign(events[events.length - 1].notes, notes);
      if (lyric && !events[events.length - 1].lyric) events[events.length - 1].lyric = lyric;
    } else {
      events.push({ tick, notes, lyric });
    }
  }
  if (!events.length) {
    const beats = [];
    for (let b = 0; b < g.top; b++) beats.push({ dur: beatTicks, notes: {}, lyric: "" });
    return beats;
  }
  const beats = [];
  let cursor = 0;
  for (let k = 0; k < events.length; k++) {
    const ev = events[k];
    if (ev.tick > cursor) {
      beats.push(...gpSplitRestTicks(ev.tick - cursor, cursor, beatTicks));
      cursor = ev.tick;
    }
    const nextTick = k + 1 < events.length ? events[k + 1].tick : cap;
    const maxSpan = Math.max(3, nextTick - cursor);
    // Avoid awkward cross-beat sustain if it isn't a clean standard note
    const toBeatEnd = beatTicks - (cursor % beatTicks);
    let take = GP_STANDARD_DURS.find((d) => d <= maxSpan) || 3;
    if (cursor % beatTicks !== 0 && take > toBeatEnd) {
      const withinBeat = GP_STANDARD_DURS.find((d) => d <= toBeatEnd);
      if (withinBeat) take = withinBeat;
    }
    // 20261229R22：連音拍（3／6 連音）裡，格子點出來的每一顆音只佔一格連音時值，
    // 後面的空格留給休止符，不會被拉長成跨過連音格的長度（例如六連音第 3 顆被畫成 16）。
    const tupletCell = tupletCellTicksAt(g, m, cursor, beatTicks);
    if (tupletCell && take > tupletCell) take = tupletCell;
    // 最後一顆在正拍上、而且這一拍不是連音：本來就是整拍長（例如第 4 拍的四分音符），不沿用前面較短的音。
    if (k === events.length - 1 && cursor % beatTicks === 0 && !tupletCell && cursor < cap && take > beatTicks) take = beatTicks;
    // 最後一顆音符後面若還有空拍，不要把空白併進這顆音符（格子點出來的音沒有自己的時值）。
    // 時值沿用前一顆「音符」；沒有前一顆就用一拍。這樣第 4 拍會留下可選的休止符，方向鍵右才走得進去。
    // 前面緊接的是休止符時，往前找最近一顆音符的時值，不要沿用休止符的長度。
    const halfHere = hasBeatDivs(g) ? halfTripInfo(g.beatDivs && g.beatDivs[m * g.top + Math.max(0, Math.min(g.top - 1, Math.floor(cursor / beatTicks)))]) : null;
    const straightHalfStart = !!halfHere && ((cursor % beatTicks === 0 && !halfHere.first) || (cursor % beatTicks === 12 && !halfHere.second));
    if (k === events.length - 1 && cursor < cap && !(cursor % beatTicks === 0 && !tupletCell) && !straightHalfStart) {
      let unit = beatTicks;
      for (let j = beats.length - 1; j >= 0; j--) {
        const bj = beats[j];
        if (bj && bj.notes && Object.keys(bj.notes).length) { unit = bj.dur || beatTicks; break; }
      }
      if (unit >= 3 && unit < take) take = unit;
    }
    beats.push({ dur: take, notes: ev.notes, lyric: ev.lyric || "" });
    cursor += take;
  }
  if (cursor < cap) {
    beats.push(...gpSplitRestTicks(cap - cursor, cursor, beatTicks));
  }
  return beats;
}

function ensureGpMeasures(g) {
  const next = cloneGroove(g);
  if (!Array.isArray(next.gpMeasures) || next.gpMeasures.length !== next.measures) {
    const old = Array.isArray(next.gpMeasures) ? next.gpMeasures : [];
    next.gpMeasures = Array.from({ length: next.measures }, (_, m) =>
      Array.isArray(old[m]) ? old[m].map(cloneGpBeat) : measureToGpBeats(next, m)
    );
  } else {
    next.gpMeasures = next.gpMeasures.map((arr, m) =>
      Array.isArray(arr) ? arr.map(cloneGpBeat) : measureToGpBeats(next, m)
    );
  }
  return next;
}

function syncGpMeasureToGrid(g, m) {
  if (!g.gpMeasures || !Array.isArray(g.gpMeasures[m])) return;
  const npm = notesPerMeasureOf(g);
  const startIdx = m * npm;
  const endIdx = startIdx + npm;
  for (let i = startIdx; i < endIdx; i++) {
    for (const k of GP_DRUM_KEYS) if (g[k]) g[k][i] = null;
    if (g.lyrics) g.lyrics[i] = "";
  }
  const barQ = g.top * (4 / g.bottom);
  const barStartQ = m * barQ;
  const cap = gpBarCapacity(g);
  const slots = [];
  for (let i = startIdx; i < endIdx; i++) {
    if (hasBeatDivs(g) && !isVisibleIndex(g, i)) continue;
    const tick = Math.round((slotTimeQuarters(g, i) - barStartQ) * 24);
    slots.push({ i, tick });
  }
  if (!slots.length) return;
  let curTick = 0;
  for (const beat of g.gpMeasures[m]) {
    if (curTick < cap) {
      let best = slots[0];
      let bestDist = Math.abs(slots[0].tick - curTick);
      for (const s of slots) {
        const d = Math.abs(s.tick - curTick);
        if (d < bestDist) { bestDist = d; best = s; }
      }
      if (bestDist <= 4) {
        const notes = beat.notes || {};
        for (const k of GP_DRUM_KEYS) {
          if (notes[k] && g[k]) g[k][best.i] = notes[k];
        }
        if (beat.lyric && g.lyrics) g.lyrics[best.i] = beat.lyric;
      }
    }
    curTick += beat.dur || 0;
  }
}


// ---- 20261230 半拍三連音（GP 式編輯）----
function gpEventStarts(arr) {
  const starts = [];
  let t = 0;
  for (const b of arr) { starts.push(t); t += Number(b.dur) || 0; }
  return starts;
}

/** 半拍 [hs, hs+12) 是否剛好由完整落在裡面的拍點組成。 */
function gpHalfSlice(arr, hs) {
  const starts = gpEventStarts(arr);
  const idx = [];
  for (let i = 0; i < arr.length; i++) {
    const st = starts[i];
    const en = st + (Number(arr[i].dur) || 0);
    if (en <= hs || st >= hs + 12) continue;
    if (st < hs || en > hs + 12) return null; // 有跨過半拍邊界的長音
    idx.push(i);
  }
  if (!idx.length || starts[idx[0]] !== hs) return null;
  const sum = idx.reduce((a, i) => a + (Number(arr[i].dur) || 0), 0);
  if (sum !== 12) return null;
  return idx;
}

function gpHalfIsTriplet(arr, idx) {
  return idx.length === 3 && idx.every((i) => arr[i].dur === 4);
}

function gpCloneBeatSafe(b) {
  return { dur: b.dur, notes: { ...(b.notes || {}) }, lyric: b.lyric || "" };
}

/** 把半拍改成三顆 16 分三連音（各 4）。原本的音依起點放進所在的三連音格。 */
function gpHalfToTriplet(arr, hs, idx) {
  const starts = gpEventStarts(arr);
  const out = [0, 1, 2].map(() => ({ dur: 4, notes: {}, lyric: "" }));
  for (const i of idx) {
    const slot = Math.min(2, Math.floor((starts[i] - hs) / 4));
    const src = arr[i];
    if (src.notes && Object.keys(src.notes).length) Object.assign(out[slot].notes, src.notes);
    if (src.lyric && !out[slot].lyric) out[slot].lyric = src.lyric;
  }
  arr.splice(idx[0], idx.length, ...out);
}

/** 把半拍三連音改回直格：原本半拍是一個 8 分就還原成 8 分，否則還原成兩個 16 分。 */
function gpHalfToStraight(arr, hs, idx, base) {
  const starts = gpEventStarts(arr);
  const slots = base === 2 ? [0] : base === 8 ? [0, 3, 6, 9] : [0, 6];
  const dur = 12 / slots.length;
  const out = slots.map(() => ({ dur, notes: {}, lyric: "" }));
  for (const i of idx) {
    const rel = starts[i] - hs;
    let k = 0;
    if (slots.length === 2) k = rel >= 4 ? 1 : 0;
    else for (let s = 0; s < slots.length; s++) if (slots[s] <= rel) k = s;
    // 三連音第 2 顆（+4）放回後半個直格時，若後半格已被佔，保留先放的。
    const src = arr[i];
    if (src.notes && Object.keys(src.notes).length && !Object.keys(out[k].notes).length) Object.assign(out[k].notes, src.notes);
    if (src.lyric && !out[k].lyric) out[k].lyric = src.lyric;
  }
  arr.splice(idx[0], idx.length, ...out);
}

/** 依 GP 拍點內容更新這一小節各拍的半拍三連音標記，讓下方格子與播放對到三連音位置。 */
function syncHalfTripFlagsFromGp(g, m) {
  const arr = g.gpMeasures && g.gpMeasures[m];
  if (!Array.isArray(arr)) return;
  const beatTicks = gpBeatTicks(g);
  for (let b = 0; b < g.top; b++) {
    const bs = b * beatTicks;
    const f = gpHalfSlice(arr, bs);
    const s = gpHalfSlice(arr, bs + 12);
    const ft = !!(f && gpHalfIsTriplet(arr, f));
    const st = !!(s && gpHalfIsTriplet(arr, s));
    const global = m * g.top + b;
    const cur = (g.beatDivs && g.beatDivs[global]) || null;
    const curHalf = halfTripInfo(cur);
    if (!ft && !st) {
      if (curHalf) {
        const back = curHalf.base === defaultCellsPerBeat(g) ? null : curHalf.base;
        g.beatDivs[global] = back;
      }
      continue;
    }
    // 整拍六連音（原本就是 6 連音格）維持 6 連音，不改成兩組半拍三連音。
    if (ft && st && cur === 6) continue;
    const base = straightBaseForBeat(g, global);
    const code = halfTripCode(base, ft, st);
    if (cur !== code) {
      if (!hasBeatDivs(g)) {
        const expanded = expandGrooveToTicks(g);
        for (const key of INSTRUMENTS) g[key] = expanded[key];
        g.beatDivs = expanded.beatDivs;
        ensureBeatDivs(g);
      }
      ensureBeatDivs(g);
      g.beatDivs[global] = code;
    }
  }
}

/**
 * GP 式編輯按三連音鍵：
 * - 選到的是 16 分音符（時值 6）：把所在半拍改成 16 分三連音（三顆），半拍長度不變。
 * - 選到的是半拍三連音裡的一顆（時值 4，且該半拍剛好是三顆）：把那半拍改回直格。
 * 其他情況回傳 false，沿用原本逐顆切換三連音。
 */
function gpHalfTripletSelected(g, items) {
  if (!items || !items.length) return false;
  const beatTicks = gpBeatTicks(g);
  const plans = [];
  for (const { m, b } of items) {
    const arr = g.gpMeasures && g.gpMeasures[m];
    if (!arr || !arr[b]) return false;
    const starts = gpEventStarts(arr);
    const st = starts[b];
    const dur = arr[b].dur;
    const hs = Math.floor(st / beatTicks) * beatTicks + (st % beatTicks >= 12 ? 12 : 0);
    const idx = gpHalfSlice(arr, hs);
    if (!idx || !idx.includes(b)) return false;
    const beatNo = Math.floor(st / beatTicks);
    const curDiv = (g.beatDivs && g.beatDivs[m * g.top + beatNo]) || null;
    if (curDiv === 6 || curDiv === 3) return false; // 原本的 3／6 連音拍沿用原本的三連音切換
    if (dur === 6) {
      if (gpHalfIsTriplet(arr, idx)) return false;
      plans.push({ m, hs, on: true });
    } else if (dur === 4 && gpHalfIsTriplet(arr, idx)) {
      plans.push({ m, hs, on: false });
    } else return false;
  }
  // 由後往前改，索引才不會互相影響；同一半拍只處理一次。
  const seen = new Set();
  const uniq = plans.filter((p) => { const k = p.m + ":" + p.hs; if (seen.has(k)) return false; seen.add(k); return true; });
  uniq.sort((a, b) => b.m - a.m || b.hs - a.hs);
  const touched = new Set();
  for (const p of uniq) {
    const arr = g.gpMeasures[p.m];
    const idx = gpHalfSlice(arr, p.hs);
    if (!idx) continue;
    if (p.on) gpHalfToTriplet(arr, p.hs, idx);
    else {
      const beat = Math.floor(p.hs / beatTicks);
      const global = p.m * g.top + beat;
      const info = halfTripInfo(g.beatDivs && g.beatDivs[global]);
      let base = info ? info.base : straightBaseForBeat(g, global);
      // 半拍裡原本只有一個 8 分（或 8 分休止）時，直格半拍用 8 分。
      gpHalfToStraight(arr, p.hs, idx, base);
    }
    touched.add(p.m);
  }
  for (const m of touched) {
    syncHalfTripFlagsFromGp(g, m);
    syncGpMeasureToGrid(g, m);
  }
  return touched.size > 0;
}

function gpBeatPitchToken(beat) {
  const n = beat.notes || {};
  const parts = [];
  const kick = n.kick;
  if (kick === "normal" || kick === "both") parts.push(PITCH.kick);
  if (kick === "splash" || kick === "both" || kick === "foot_open") parts.push(PITCH.foot);
  if (n.tom3) parts.push(PITCH.tom3);
  if (n.snare) parts.push(snarePitch(n.snare));
  if (n.tom2) parts.push(PITCH.tom2);
  if (n.tom1) parts.push(PITCH.tom1);
  if (n.hh && n.hh !== "foot_only") parts.push(hhPitch(n.hh));
  if (n.hh === "foot_only" && !parts.length) parts.push(PITCH.foot);
  if (!parts.length) return { token: "z", isRest: true };
  let pre = "";
  if (n.snare === "accent" || (n.hh && (n.hh === "accent" || n.hh.endsWith("_accent")))) pre += "!>!";
  if (n.snare === "flam") pre += "{c}";
  else if (n.snare === "drag") pre += "{cc}";
  if (beat.lyric) {
    const safe = String(beat.lyric).replace(/"/g, "'");
    pre = `"^${safe}"` + pre;
  }
  const core = parts.length === 1 ? parts[0] : `[${parts.join("")}]`;
  return { token: pre + core, isRest: false };
}

function gpIsTripletDur(dur) {
  return dur === 4 || dur === 8 || dur === 16;
}

function gpAbcBar(g, beats) {
  if (!beats || !beats.length) return "x32";
  const beatTicks = gpBeatTicks(g);
  const out = [];
  let accTicks = 0;
  let i = 0;
  while (i < beats.length) {
    const b = beats[i];
    if (gpIsTripletDur(b.dur)) {
      // Group up to 3 consecutive same-dur triplet beats as (3 or (3:2:k
      let run = 1;
      while (run < 3 && i + run < beats.length && beats[i + run].dur === b.dur) run++;
      const unitLen = (b.dur * 3) / 6; // dur=4 -> 2, dur=8 -> 4, dur=16 -> 8 in L:1/32
      const prefix = run === 3 ? "(3" : `(3:2:${run}`;
      let chunk = prefix;
      for (let k = 0; k < run; k++) {
        const { token } = gpBeatPitchToken(beats[i + k]);
        chunk += unitLen === 1 ? token : token + unitLen;
      }
      out.push(chunk);
      accTicks += b.dur * run;
      i += run;
      if (accTicks % beatTicks === 0) out.push(" ");
      continue;
    }
    const { token, isRest } = gpBeatPitchToken(b);
    const len32 = Math.max(1, Math.round(b.dur / 3));
    const piece = len32 === 1 ? token : token + len32;
    const prevBeat = Math.floor(accTicks / beatTicks);
    const nextBeat = Math.floor((accTicks + b.dur) / beatTicks);
    if (isRest || b.dur >= 24) {
      if (out.length && out[out.length - 1] !== " ") out.push(" ");
      out.push(piece, " ");
    } else {
      out.push(piece);
      if (nextBeat > prevBeat && (accTicks + b.dur) % beatTicks === 0) out.push(" ");
    }
    accTicks += b.dur;
    i++;
  }
  return out.join("").trim() || "x32";
}

function toAbcGp(g, systems = null) {
  const lines = [
    "X:1",
    g.title ? `T:${g.title}` : null,
    g.author ? `C:${g.author}` : null,
    g.comments ? `N:${g.comments}` : null,
    `M:${g.top}/${g.bottom}`,
    "L:1/32",
    "%%stretchlast 1",
    "%%staffsep 8",
    "%%sysstaffsep 8",
    `Q:1/4=${g.tempo}`,
    "K:C perc",
    abcHeader(),
    "V:1 perc stem=up",
  ].filter(Boolean);
  const bars = [];
  for (let m = 0; m < g.measures; m++) {
    const beats = Array.isArray(g.gpMeasures[m]) ? g.gpMeasures[m] : measureToGpBeats(g, m);
    bars.push(gpAbcBar(g, beats));
  }
  if (!systems) {
    lines.push(joinBars(bars));
    return lines.join("\n");
  }
  let at = 0;
  for (const count of systems) {
    lines.push(bars.slice(at, at + count).map((bar) => bar + "|").join(""));
    at += count;
  }
  return lines.join("\n");
}

function hitsForGpGroove(g) {
  const spq = 60 / g.tempo;
  const barQ = g.top * (4 / g.bottom);
  const hits = [];
  for (let m = 0; m < g.measures; m++) {
    const beats = Array.isArray(g.gpMeasures[m]) ? g.gpMeasures[m] : measureToGpBeats(g, m);
    const barStartQ = m * barQ;
    let tick = 0;
    for (const b of beats) {
      const q = barStartQ + tick / 24;
      const time = q * spq;
      const n = b.notes || {};
      const push = (inst, vel, dt = 0) => hits.push({ time: time + dt, q, midi: MIDI[inst] ?? 38, inst, vel });
      if (!g.mute.kick[m] && n.kick) addKick(n.kick, push);
      if (!g.mute.snare[m] && n.snare) addSnare(n.snare, push, (b.dur / 24) * spq);
      if (g.showToms >= 1 && !g.mute.tom1[m] && n.tom1) push("tom1", 108);
      if (g.showToms >= 2 && !g.mute.tom2[m] && n.tom2) push("tom2", 102);
      if (g.showToms >= 3 && !g.mute.tom3[m] && n.tom3) push("tom3", 96);
      if (!g.mute.hh[m] && n.hh) addHat(n.hh, push);
      tick += b.dur || 0;
    }
  }
  return hits.sort((a, b) => a.time - b.time);
}

function gpToParam(g) {
  if (!gpHasAny(g)) return "";
  try {
    const compact = g.gpMeasures.map((m) =>
      Array.isArray(m)
        ? m.map((b) => {
            const o = [b.dur];
            if (b.notes && Object.keys(b.notes).length) o.push(b.notes);
            else if (b.lyric) o.push({});
            if (b.lyric) o.push(b.lyric);
            return o;
          })
        : null
    );
    return encodeURIComponent(JSON.stringify(compact));
  } catch {
    return "";
  }
}

function gpFromParam(value, measures) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return null;
    const out = [];
    for (let m = 0; m < measures; m++) {
      const arr = parsed[m];
      if (!Array.isArray(arr)) { out.push(null); continue; }
      out.push(arr.map((row) => ({
        dur: Number(row[0]) || 12,
        notes: row[1] && typeof row[1] === "object" ? { ...row[1] } : {},
        lyric: typeof row[2] === "string" ? row[2] : "",
      })));
    }
    return out.some(Boolean) ? out : null;
  } catch {
    return null;
  }
}

const PRESETS = [
  {
    group: "Rock grooves",
    items: [
      ["Empty 16th note groove", "TimeSig=4/4&Div=16&Tempo=80&Measures=1&H=|----------------|&S=|----------------|&K=|----------------|"],
      ["8th note rock", "TimeSig=4/4&Div=8&Tempo=80&Measures=1&H=|xxxxxxxx|&S=|--O---O-|&K=|o---o--|"],
      ["16th note rock", "TimeSig=4/4&Div=16&Tempo=80&Measures=1&H=|xxxxxxxxxxxxxxxx|&S=|----O-------O---|&K=|o-------o-------|"],
      ["Syncopated hi-hats 1", "TimeSig=4/4&Div=16&Title=Syncopated%20hi-hats%201&Tempo=80&Measures=1&H=|x-xxx-xxx-xxx-xx|&S=|----O-------O---|&K=|o-------o-------|"],
      ["Syncopated hi-hats 2", "TimeSig=4/4&Div=16&Title=Syncopated%20hi-hats%202&Tempo=80&Measures=1&H=|xxx-xxx-xxx-xxx-|&S=|----O-------O---|&K=|o-------o-------|"],
      ["Train beat", "TimeSig=4/4&Div=16&Title=Train%20Beat&Tempo=95&Measures=1&H=|----------------|&S=|ggOgggOgggOggOOg|&K=|o-x-o-x-o-x-o-x-|"],
    ],
  },
  {
    group: "Triplet grooves",
    items: [
      ["Jazz shuffle", "TimeSig=4/4&Div=12&Title=Jazz%20Shuffle&Tempo=100&Measures=1&H=|r--r-rr--r-r|&S=|g-gO-gg-gO-g|&K=|o--X--o--X--|"],
      ["Half time shuffle", "TimeSig=4/4&Div=12&Title=Half%20Time%20Shuffle&Tempo=80&Measures=1&H=|x-xx-xx-xx-x|&S=|-g--g-Og--g-|&K=|------------|"],
      ["Half time shuffle (16th)", "TimeSig=4/4&Div=24&Tempo=85&Measures=1&H=|x-xx-xx-xx-xx-xx-xx-xx-x|&S=|-g--g-Og--g--g--g-Og--g-|&K=|------------------------|"],
      ["Purdie shuffle", "TimeSig=4/4&Div=12&Title=Purdie%20Shuffle&Tempo=120&Measures=1&H=|x-xx-xx-xx-x|&S=|-g--g-Og--g-|&K=|o----o-----o|"],
      ["Jazz ride", "TimeSig=4/4&Div=12&Tempo=80&Measures=1&H=|r--r-rr--r-r|&S=|------------|&K=|---x-----x--|"],
    ],
  },
  {
    group: "World grooves",
    items: [
      ["Bossa nova", "TimeSig=4/4&Title=Bossa%20Nova&Div=8&Tempo=140&Measures=2&H=|xxxxxxxx|xxxxxxxx|&S=|x-x--x-x|-x--x-x-|&K=|o-xoo-xo|o-xoo-xo|"],
      ["Samba", "TimeSig=4/4&Div=16&Title=Samba&Tempo=80&Measures=1&H=|r-rrr-rrr-rrr-rr|&S=|o-o--o-o-o-oo-o-|&K=|o-xoo-xoo-xoo-xo|"],
      ["Songo", "TimeSig=4/4&Div=16&Title=Songo&Tempo=80&Measures=1&H=|x---x---x---x---|&S=|--O--g-O-gg--g-g|&K=|---o--o----o--o-|"],
    ],
  },
  {
    group: "Foot ostinatos",
    items: [
      ["Samba ostinato", "TimeSig=4/4&Div=16&Title=Samba%20Ostinato&Tempo=60&Measures=1&H=|----------------|&S=|----------------|&K=|o-xoo-xoo-xoo-xo|"],
      ["Tumbao", "TimeSig=4/4&Div=16&Title=Tumbao&Tempo=60&Measures=1&H=|----------------|&S=|----------------|&K=|x--ox-o-x--ox-o-|"],
      ["Baiao", "TimeSig=4/4&Div=16&Title=Baiao&Tempo=60&Measures=1&H=|----------------|&S=|----------------|&K=|o-xo--X-o-xo--X-|"],
    ],
  },
];

function loadPreset(query) {
  return fromQuery(query.startsWith("?") ? query : `?${query}`);
}

return { MAX_MEASURES, DEFAULT_TEMPO, MIN_TEMPO, MAX_TEMPO, DIVISIONS, LEGACY_DIVISIONS, HH_ARTICULATIONS, SNARE_ARTICULATIONS, KICK_ARTICULATIONS, TOM_ARTICULATIONS, STICK_ARTICULATIONS, STICK_FILL_PATTERNS, stickPatternFits, stickingFillOptions, PERM_SECTIONS, isTripletDivision, notesPerMeasure, canUseDivision, groupSize, minCellWidthForCount, minCellWidth, measureMinWidth, groupGapWidth, wrapLayout, measuresPerRow, emptyGroove, cloneGroove, defaultGroove, stepCount, notesPerBeat, BEAT_SUBDIV_OPTIONS, TICKS_PER_BEAT, hasBeatDivs, defaultCellsPerBeat, isTickGrid, storedTicksPerBeat, notesPerMeasureOf, cellsPerBeatAt, cellsPerBeat, isTupletCells, visibleCellsInMeasure, tickIndex, displayIndex, isVisibleIndex, forEachVisible, setBeatSubdiv, encodeBeatDivs, parseBeatDivs, halfTripInfo, halfTripCode, straightBaseForBeat, beatTickOffsets, cellDurationQuarters, slotTimeQuarters, scaleNotes, setDivision, setTimeSignature, addMeasure, insertMeasureBefore, removeMeasure, clearNotes, measureRange, fillMeasure, isBeatDownbeat, isBeatEighthUp, eighthSlots, hasEighths, toggleEighths, CYMBAL_FILL_SOUNDS, CYMBAL_FILL_PATTERNS, patternSlots, isExactSixteenth, fillCymbal, CYMBAL_FILL_COMBOS, fillCymbalCombo, CYMBAL_FILL_DYNAMICS, CYMBAL_ACCENT_KINDS, downUpPair, fillCymbalDownUp, fillDoubleShuffle, FOOT_FILLS, fillFeet, toggleMute, cycleSticking, reverseStickings, toQuery, lyricsToParam, lyricsFromParam, tokenizeLyrics, lyricAlignSlots, applyLyricsToSlots, alignPastedLyrics, VOCAL_KEYS, VOCAL_KEY_LABELS, normalizePitch, pitchToMidi, pitchToFreq, tokenizePitches, applyPitchesToVoiceMarks, setPitchAt, clearPitches, ensurePitches, queryHasGroove, breakList, hasBreakAfter, toggleBreak, fromQuery, toCompact, fromCompact, countSyllable, writtenNoteLen, adjustNoteLen, abcHeader, barWeight, planSystems, toAbc, abcUnit, abcUnitFor, staffMarks, swingExtraQuarters, hitsForGroove, VOX_SYLLABLES, voxFor, metronomeHits, voiceMarkHits, offsetChoices, offsetShiftSlots, nextRotateOffset, encodeMidi, buildPermutation, GP_DUR_LADDER, GP_DUR_LABELS, GP_DRUM_KEYS, cloneGpBeat, cloneGpMeasures, gpBarCapacity, gpBeatTicks, gpHasAny, gpMeasureSum, gpMeasureStatus, gpDurLabel, gpStepDur, gpToggleDot, gpToggleTriplet, gpHalfTripletSelected, syncHalfTripFlagsFromGp, gpSplitRestTicks, measureToGpBeats, ensureGpMeasures, syncGpMeasureToGrid, PRESETS, loadPreset };
})();
