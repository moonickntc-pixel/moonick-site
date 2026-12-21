// Drumgrid groove model: time, note grids, ABC, MIDI, URL, permutations.
// No DOM. Safe to import from Node tests and the browser app.

export const MAX_MEASURES = 32;
export const DEFAULT_TEMPO = 80;
export const MIN_TEMPO = 20;
export const MAX_TEMPO = 400;

export const DIVISIONS = [
  { id: 8, num: "1", den: "8", name: "NOTES" },
  { id: 16, num: "1", den: "16", name: "NOTES" },
  { id: 32, num: "1", den: "32", name: "NOTES" },
  { id: 12, num: "1", den: "8", name: "TRIPLETS" },
  { id: 24, num: "1", den: "16", name: "TRIPLETS" },
  { id: 48, mix: 12, name: "MIX 12" },
];
/** 2026-12-04：混合 24 從左側按鈕拿掉（每拍各自設 3／6／8 連音已能取代）；舊連結 Div=96 仍可開。 */
export const LEGACY_DIVISIONS = [{ id: 96, mix: 24, name: "MIX 24" }];

export const HH_ARTICULATIONS = [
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

export const SNARE_ARTICULATIONS = [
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

export const KICK_ARTICULATIONS = [
  ["off", "Off"],
  ["normal", "Kick Normal"],
  ["splash", "Hi-hat foot"],
  ["both", "Kick & Hi-hat foot"],
];

export const TOM_ARTICULATIONS = [
  ["off", "Off"],
  ["normal", "Tom Normal"],
];

export const STICK_ARTICULATIONS = [
  ["off", "Off"],
  ["R", "Right"],
  ["L", "Left"],
  ["RL", "R/L"],
  ["C", "Count"],
];

/** Sticking fill patterns for the Stickings measure menu. Applied when the pattern tiles the measure evenly. */
export const STICK_FILL_PATTERNS = [
  ["paradiddle", "paradiddle RLRR LRLL", ["R", "L", "R", "R", "L", "R", "L", "L"]],
  ["double_paradiddle", "double paradiddle RLRLRR LRLRLL", ["R", "L", "R", "L", "R", "R", "L", "R", "L", "R", "L", "L"]],
  ["paradiddle_diddle", "paradiddle-diddle RLRRLL", ["R", "L", "R", "R", "L", "L"]],
];

export function stickPatternFits(g, pattern) {
  if (!pattern || !pattern.length) return false;
  const visible = visibleCellsInMeasure(g, 0);
  return visible > 0 && visible % pattern.length === 0;
}

/** Paradiddle (and similar) items that tile the current grid. */
export function stickingFillOptions(g) {
  return STICK_FILL_PATTERNS.filter(([, , pattern]) => stickPatternFits(g, pattern)).map(([id, label]) => [id, label]);
}

export const PERM_SECTIONS = [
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

const INSTRUMENTS = ["hh", "snare", "kick", "tom1", "tom2", "tom3", "sticking", "lyrics", "vocalBeats"]; // 20261222R15：vocalBeats＝人聲對拍模式的拍點（與鼓點分開存）

export function isTripletDivision(division) {
  return division % 12 === 0;
}

export function notesPerMeasure(division, top, bottom) {
  return (division / bottom) * top;
}

export function canUseDivision(division, top, bottom) {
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
export function groupSize(division, top, bottom) {
  if (isTripletDivision(division)) return division / bottom;
  if (bottom === 8 && top % 3 === 0) return 3 * (division / 8);
  return division / bottom;
}

/** Smallest usable width of one grid cell, in px. Denser grids need a slightly smaller floor so a measure can still fit, but not so small the dots become unusable. */
export function minCellWidthForCount(perBeat, { narrow = false } = {}) {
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

export function minCellWidth(g, { narrow = false } = {}) {
  let densest = defaultCellsPerBeat(g);
  if (hasBeatDivs(g)) {
    for (let i = 0; i < g.top * g.measures; i++) densest = Math.max(densest, cellsPerBeatAt(g, i));
  }
  return minCellWidthForCount(densest, { narrow });
}

/** Minimum width of one measure, including the row labels and beat-group gaps. */
export function measureMinWidth(g, { narrow = false, labelWidth, cellWidth } = {}) {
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
export function groupGapWidth(g, { narrow = false } = {}) {
  if (narrow) return 12;
  return 20;
}

/**
 * Cell / measure minimums for the current width. If even one measure cannot
 * fit at the usual floor, shrink toward a hard floor so the 「＋」 still has a seat.
 * On a narrow phone a dense measure may still be wider than the screen; the
 * grid then scrolls sideways instead of crushing the dots.
 */
export function wrapLayout(g, availableWidth, opts = {}) {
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
export function measuresPerRow(g, availableWidth, { narrow = false, plusWidth = 40, labelWidth, gap } = {}) {
  const minW = measureMinWidth(g, { narrow, labelWidth });
  const rowGap = gap ?? (narrow ? 8 : 6);
  const usable = Math.max(minW, (availableWidth || 0) - (plusWidth || 0));
  const n = Math.floor((usable + rowGap) / (minW + rowGap));
  return Math.max(1, Math.min(g.measures, n));
}

export function emptyGroove(partial = {}) {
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
    hh: fill(n, null),
    snare: fill(n, null),
    kick: fill(n, null),
    tom1: fill(n, null),
    tom2: fill(n, null),
    tom3: fill(n, null),
    sticking: fill(n, null),
    lyrics: fill(n, ""),
    vocalBeats: fill(n, null),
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

export function cloneGroove(g) {
  return {
    ...g,
    beatDivs: Array.isArray(g.beatDivs) ? g.beatDivs.slice() : null,
    breaks: Array.isArray(g.breaks) ? g.breaks.slice() : [],
    hh: g.hh.slice(),
    snare: g.snare.slice(),
    kick: g.kick.slice(),
    tom1: g.tom1.slice(),
    tom2: (g.tom2 || fill(stepCount(g), null)).slice(),
    tom3: (g.tom3 || g.tom4 || fill(stepCount(g), null)).slice(),
    sticking: g.sticking.slice(),
    lyrics: (g.lyrics || fill(stepCount(g), "")).slice(),
    vocalBeats: (g.vocalBeats && g.vocalBeats.length === stepCount(g) ? g.vocalBeats : fill(stepCount(g), null)).slice(),
    noteDur: g.noteDur ? JSON.parse(JSON.stringify(g.noteDur)) : null,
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

export function defaultGroove() {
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

export function stepCount(g) {
  return notesPerMeasureOf(g) * g.measures;
}

export function notesPerBeat(division, bottom) {
  return division / bottom;
}

/** Cells per written beat the user can pick. 5/7 are skipped because they do not tile a 24-tick beat. */
export const BEAT_SUBDIV_OPTIONS = [
  [2, "8分"],
  [4, "16分"],
  [3, "3連音"],
  [6, "6連音"],
  [8, "8連音"],
];

/** Internal resolution used when any beat has a custom subdivision. 24 is the LCM of 2, 3, 4, 6 and 8. */
export const TICKS_PER_BEAT = 24;

export function hasBeatDivs(g) {
  return Array.isArray(g.beatDivs) && g.beatDivs.some((v) => v != null);
}

export function defaultCellsPerBeat(g) {
  return notesPerBeat(g.division, g.bottom);
}

export function isTickGrid(g) {
  const beats = g.top * g.measures;
  if (!beats || !g.hh || !g.hh.length) return false;
  const tpb = g.hh.length / beats;
  return tpb === TICKS_PER_BEAT && defaultCellsPerBeat(g) !== TICKS_PER_BEAT;
}

export function storedTicksPerBeat(g) {
  return hasBeatDivs(g) || isTickGrid(g) ? TICKS_PER_BEAT : defaultCellsPerBeat(g);
}

export function notesPerMeasureOf(g) {
  return storedTicksPerBeat(g) * g.top;
}

export function cellsPerBeatAt(g, globalBeat) {
  const custom = g.beatDivs && g.beatDivs[globalBeat];
  return custom || defaultCellsPerBeat(g);
}

export function cellsPerBeat(g, measureIndex, beatInMeasure) {
  return cellsPerBeatAt(g, measureIndex * g.top + beatInMeasure);
}

export function isTupletCells(cells) {
  return cells === 3 || cells === 6;
}

export function visibleCellsInMeasure(g, measureIndex) {
  let n = 0;
  for (let b = 0; b < g.top; b++) n += cellsPerBeat(g, measureIndex, b);
  return n;
}

/** Stored array index of visible cell `cell` in a beat. */
export function tickIndex(g, measureIndex, beatInMeasure, cell) {
  const tpb = storedTicksPerBeat(g);
  const cells = cellsPerBeat(g, measureIndex, beatInMeasure);
  const step = tpb / cells;
  return measureIndex * tpb * g.top + beatInMeasure * tpb + cell * step;
}

/** Snap a stored index down to the visible cell that contains it. */
export function displayIndex(g, index) {
  if (!hasBeatDivs(g)) return index;
  const tpb = TICKS_PER_BEAT;
  const npm = tpb * g.top;
  const measure = Math.floor(index / npm);
  const local = index - measure * npm;
  const beat = Math.floor(local / tpb);
  const tick = local % tpb;
  const cells = cellsPerBeat(g, measure, beat);
  const step = tpb / cells;
  const cell = Math.floor(tick / step);
  return tickIndex(g, measure, beat, cell);
}

export function isVisibleIndex(g, index) {
  return displayIndex(g, index) === index;
}

/** Walk visible cells in a measure or the whole groove. */
export function forEachVisible(g, fn, measureIndex = null) {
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
export function setBeatSubdiv(g, measureIndex, beatInMeasure, cells) {
  const m = clampInt(measureIndex, 0, g.measures - 1, 0);
  const b = clampInt(beatInMeasure, 0, g.top - 1, 0);
  const def = defaultCellsPerBeat(g);
  let want = cells == null || cells === "" || cells === "default" ? null : Number(cells);
  if (want != null && !BEAT_SUBDIV_OPTIONS.some(([n]) => n === want)) return g;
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
  if (oldCells !== newCells) {
    for (const key of INSTRUMENTS) {
      const empty = key === "lyrics" ? "" : null;
      resampleBeatTicks(next[key], start, oldCells, newCells, empty);
    }
  }
  next.beatDivs[global] = want;
  return collapseGrooveIfUniform(next);
}

export function encodeBeatDivs(g) {
  if (!hasBeatDivs(g)) return "";
  const parts = [];
  g.beatDivs.forEach((v, i) => {
    if (v != null && v !== defaultCellsPerBeat(g)) parts.push(`${i}:${v}`);
  });
  return parts.join(",");
}

export function parseBeatDivs(text, beatCount) {
  const out = fill(beatCount, null);
  if (!text) return out;
  for (const part of String(text).split(",")) {
    if (!part) continue;
    const [i, v] = part.split(":").map((n) => parseInt(n, 10));
    if (Number.isInteger(i) && i >= 0 && i < beatCount && BEAT_SUBDIV_OPTIONS.some(([n]) => n === v)) out[i] = v;
  }
  return out;
}

/**
 * Absolute time of a stored slot, in quarter notes from the start of the groove.
 * Tuplet beats (3 or 6) are not swung. Binary custom beats follow the usual
 * 8th/16th/32nd swing; a groove with no overrides matches the old formula exactly.
 */
export function cellDurationQuarters(g, index) {
  const tpb = storedTicksPerBeat(g);
  const npm = tpb * g.top;
  const measure = Math.floor(index / npm);
  const beat = Math.floor((index % npm) / tpb);
  const cells = cellsPerBeat(g, measure, beat);
  return (4 / g.bottom) / cells;
}

export function slotTimeQuarters(g, index) {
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
export function scaleNotes(array, measures, fromNpm, toNpm, top, bottom, fromDiv, toDiv) {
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

export function setDivision(g, division) {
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
  next.division = division;
  next.beatDivs = null;
  if (isTripletDivision(division) === isTripletDivision(fromDiv) || hasBeatDivs(g)) {
    for (const key of INSTRUMENTS) {
      const scaled = scaleNotes(g[key], g.measures, fromNpm, toNpm, g.top, g.bottom, fromDiv, division);
      next[key] = scaled || resampleByTicks(g[key], g.measures, fromNpm, toNpm, g.top);
    }
  } else {
    for (const key of INSTRUMENTS) next[key] = fill(toNpm * g.measures, key === "lyrics" ? "" : null);
    applyDefaults(next);
  }
  if (!["1", "&", "a", "e", "rotate"].includes(next.offset)) next.offset = "1";
  return { groove: next, resetBeatDivs: hadCustom };
}

export function setTimeSignature(g, top, bottom) {
  top = clampInt(top, 2, 15, 4);
  if (![4, 8, 16].includes(bottom)) bottom = 4;
  const check = canUseDivision(g.division, top, bottom);
  if (!check.ok) return { groove: g, error: check.reason };
  // Per-beat overrides are tied to the old beat count, so they are reset.
  const source = hasBeatDivs(g) ? setDivision(g, g.division).groove : g;
  const fromBeat = source.division / source.bottom;
  const toBeat = source.division / bottom;
  const next = cloneGroove(source);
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
    vocalBeats: fill(slots, null),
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

export function addMeasure(g) {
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
  next.measures += 1;
  if (g.noteDur) {
    const mt = g.top * TICKS_PER_BEAT;
    const dup = noteDurSlice(g, (g.measures - 1) * mt, mt);
    for (const k of Object.keys(dup)) for (const t of Object.keys(dup[k])) setExplicitDur(next, k, Number(t) + g.measures * mt, dup[k][t]);
  }
  return next;
}

export function removeMeasure(g, index) {
  if (g.measures <= 1) return g;
  const next = cloneGroove(g);
  noteDurShiftMeasures(next, index, -1);
  const npm = notesPerMeasureOf(g);
  for (const key of INSTRUMENTS) next[key].splice(index * npm, npm);
  for (const key of Object.keys(next.mute)) next.mute[key].splice(index, 1);
  if (Array.isArray(next.beatDivs)) next.beatDivs.splice(index * g.top, g.top);
  next.measures -= 1;
  // 換行記號跟著小節走：刪掉的小節後面的換行拿掉，後面的往前挪一格。
  next.breaks = (g.breaks || []).filter((b) => b !== index).map((b) => (b > index ? b - 1 : b)).filter((b) => b < next.measures - 1);
  return collapseGrooveIfUniform(next);
}

export function clearNotes(g) {
  // 2026-12-16：全部清除＝回到只剩 1 個空白小節（小節數也清回 1）。
  // 拍號、格子、速度、搖擺、標題、顯示設定照舊保留（與原本只清音符時相同）。
  const next = cloneGroove(g);
  const npm = notesPerMeasureOf(g);
  next.measures = 1;
  next.noteDur = null;
  for (const key of INSTRUMENTS) next[key] = fill(npm, key === "lyrics" ? "" : null);
  for (const key of Object.keys(next.mute)) next.mute[key] = [false];
  if (Array.isArray(next.beatDivs)) {
    next.beatDivs = next.beatDivs.slice(0, g.top);
    if (!next.beatDivs.some((v) => v != null)) next.beatDivs = null;
  }
  next.breaks = [];
  return next;
}

export function measureRange(g, measureIndex) {
  const npm = notesPerMeasureOf(g);
  const start = measureIndex * npm;
  return [start, start + npm];
}

export function fillMeasure(g, instrument, measureIndex, mode) {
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
export function isBeatDownbeat(g, index) {
  const tpb = storedTicksPerBeat(g);
  const npm = tpb * g.top;
  return index % npm % tpb === 0;
}

/** True when this stored index is the exact 8th-note "&" of its beat (not a tuplet-only cell). */
export function isBeatEighthUp(g, index) {
  const tpb = storedTicksPerBeat(g);
  const npm = tpb * g.top;
  const tick = index % npm % tpb;
  const eighth = tpb / 2;
  return Number.isInteger(eighth) && eighth >= 1 && tick === eighth;
}

/** Grid slots that land on 8th notes (swung 8ths on 1/8 and 1/16 triplet grids). Custom tuplet beats only contribute a downbeat if they have no exact "&". */
export function eighthSlots(g) {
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
export function hasEighths(g, value) {
  const want = new Set(eighthSlots(g));
  if (!want.size) return false;
  for (let i = 0; i < g.hh.length; i++) {
    if (want.has(i) ? g.hh[i] !== value : g.hh[i] != null) return false;
  }
  return true;
}

/** Fill the cymbal row with 8th notes of one sound across every measure, or clear it if it already is. */
export function toggleEighths(g, value) {
  const next = cloneGroove(g);
  const clear = hasEighths(g, value);
  const want = new Set(eighthSlots(g));
  for (let i = 0; i < next.hh.length; i++) next.hh[i] = !clear && want.has(i) ? value : null;
  return { groove: next, cleared: clear };
}

/** Cymbal-row sounds offered in the label fill menu (same names as the cell menu, minus Off). */
export const CYMBAL_FILL_SOUNDS = [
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

export const CYMBAL_FILL_PATTERNS = [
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
export function patternSlots(g, pattern, scope = "all", measureIndex = 0) {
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
export function isExactSixteenth(g, index) {
  const tpb = storedTicksPerBeat(g);
  const npm = tpb * g.top;
  const tick = index % npm % tpb;
  const step = tpb / 4;
  return Number.isInteger(step) && step >= 1 && tick % step === 0;
}

/** Fill sounds: 4分／8分／16分／downbeats／upbeats only write target slots and keep the rest. 全開 fills every slot in scope. 全清 clears every slot in scope. */
export function fillCymbal(g, { sound, pattern, scope, measureIndex }) {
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

export const CYMBAL_FILL_COMBOS = [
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
export function fillCymbalCombo(g, { combo, scope, measureIndex }) {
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
export const CYMBAL_FILL_DYNAMICS = [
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

export const CYMBAL_ACCENT_KINDS = new Set([
  "accent",
  "click_accent",
  ...Object.values(CYMBAL_ACCENT_OF),
]);

/** Strong/weak articulations for a Down-up fill from the selected fill-menu sound. */
export function downUpPair(sound) {
  if (HH_DOWNUP_FAMILY.has(sound)) return { strong: "accent", weak: "normal" };
  if (sound === "click" || sound === "click_accent") return { strong: "click_accent", weak: "click" };
  if (CYMBAL_ACCENT_OF[sound]) return { strong: CYMBAL_ACCENT_OF[sound], weak: sound };
  if (CYMBAL_WEAK_OF[sound]) return { strong: sound, weak: CYMBAL_WEAK_OF[sound] };
  return null;
}

export function fillCymbalDownUp(g, { sound, pattern, scope, measureIndex }) {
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
export function fillDoubleShuffle(g, { sound = "normal", scope = "all", measureIndex = 0 } = {}) {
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
      const empty = key === "lyrics" ? "" : null;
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
export const FOOT_FILLS = [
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
export function fillFeet(g, { mode, scope = "all", measureIndex = 0 } = {}) {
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

export function toggleMute(g, instrument, measureIndex) {
  const next = cloneGroove(g);
  next.mute[instrument][measureIndex] = !next.mute[instrument][measureIndex];
  return next;
}

export function cycleSticking(current) {
  const order = [null, "R", "L", "RL", "C"];
  const i = order.indexOf(current);
  return order[(i + 1) % order.length];
}

export function reverseStickings(g) {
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

export function toQuery(g, { viewMode } = {}) {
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
  const nd = noteDurToParam(g);
  if (nd) parts.push(`Nd=${nd}`);
  const vb = vocalBeatsToParam(g);
  if (vb) parts.push(`Vb=${vb}`);
  return parts.join("&");
}

// 20261222R15：人聲對拍拍點。存成「1」與「-」組成的字串（每個格子一碼），只在有拍點時輸出。
function vocalBeatsToParam(g) {
  const arr = g.vocalBeats || [];
  if (!arr.some(Boolean)) return "";
  return arr.map((v) => (v ? "1" : "-")).join("");
}
function vocalBeatsFromParam(text, length) {
  const out = fill(length, null);
  if (!text) return out;
  const str = String(text);
  for (let i = 0; i < Math.min(length, str.length); i++) if (str[i] === "1") out[i] = "normal";
  return out;
}


export function lyricsToParam(lyrics = []) {
  const sparse = {};
  lyrics.forEach((text, index) => {
    const clean = String(text || "").trim().slice(0, 12);
    if (clean) sparse[index] = clean;
  });
  return Object.keys(sparse).length ? encodeURIComponent(JSON.stringify(sparse)) : "";
}

export function lyricsFromParam(value, length) {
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
export function tokenizeLyrics(text) {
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

/** Visible grid slots to drop lyrics onto, from startMeasure (0-based) onward. align: kick | snare | all */
export function lyricAlignSlots(g, { align = "kick", startMeasure = 0 } = {}) {
  const last = Math.max(0, (g.measures || 1) - 1);
  const start = Math.max(0, Math.min(last, Number(startMeasure) || 0));
  const slots = [];
  const mode = align === "snare" || align === "all" || align === "vocal" ? align : "kick";
  forEachVisible(g, (idx, m) => {
    if (m < start) return;
    if (mode === "all") slots.push(idx);
    else if (mode === "vocal") {
      if (g.vocalBeats && g.vocalBeats[idx]) slots.push(idx);
    } else if (mode === "snare") {
      if (g.snare && g.snare[idx]) slots.push(idx);
    } else if (g.kick && g.kick[idx]) slots.push(idx);
  });
  return slots;
}

/** Place tokens onto slots. Later unfilled slots are left as they were. */
export function applyLyricsToSlots(g, tokens, slots) {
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

export function alignPastedLyrics(g, text, { align = "kick", startMeasure = 0 } = {}) {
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

export function queryHasGroove(query) {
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
export function breakList(g) {
  const n = g.measures || 1;
  return [...new Set((g.breaks || []).filter((b) => Number.isInteger(b) && b >= 0 && b < n - 1))].sort((a, b) => a - b);
}

export function hasBreakAfter(g, m) {
  return breakList(g).includes(m);
}

export function toggleBreak(g, m) {
  const next = cloneGroove(g);
  const list = new Set(breakList(g));
  if (list.has(m)) list.delete(m);
  else if (m >= 0 && m < g.measures - 1) list.add(m);
  next.breaks = [...list].sort((a, b) => a - b);
  return next;
}

export function fromQuery(query) {
  const g = fromQueryBase(query);
  if (query) {
    g.breaks = parseBreaks(param(query, "Br", ""), g.measures);
    g.split = param(query, "Split", "") === "1";
  }
  // 20261222R15：人聲對拍拍點
  if (!Array.isArray(g.vocalBeats) || g.vocalBeats.length !== stepCount(g)) g.vocalBeats = fill(stepCount(g), null);
  if (query) {
    const vb = param(query, "Vb", null);
    if (vb) g.vocalBeats = vocalBeatsFromParam(vb, stepCount(g));
  }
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
  noteDurFromParam(g, param(query, "Nd", null));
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
      flat.vocalBeats = (g.vocalBeats || []).slice(0, short);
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

export function toCompact(g) {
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
  const brk = breakList(g);
  if (brk.length) bits.push("BR", brk.map((b) => b + 1).join("."));
  if (g.split) bits.push("SP", 1);
  {
    const vb = vocalBeatsToParam(g);
    if (vb) bits.push("VB", vb);
  }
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

export function fromCompact(compact) {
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
  if (fields.BR) query.push(`Br=${fields.BR.replace(/\./g, ",")}`);
  if (fields.SP) query.push("Split=1");
  if (fields.VB) query.push(`Vb=${fields.VB}`);
  return fromQuery(query.join("&"));
}

export function countSyllable(g, index) {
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

export function abcHeader() {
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
export function barWeight(g, m) {
  let w = 0;
  // 混合 12（每拍 12 格）譜上會出現 32 分三連音和休止符，比格子數更佔位置，多算一點。
  for (let b = 0; b < g.top; b++) {
    const cells = cellsPerBeat(g, m, b);
    w += cells >= 12 ? cells * 1.5 : Math.max(2, cells);
  }
  return w;
}

export function planSystems(g, { maxBars = 4, capacity = 64, minBars = 2 } = {}) {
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

export function toAbc(g, { systems = null } = {}) {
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
  if (g.split) return toAbcSplit(g, lines, npm, unit, group, systems);
  if (isSingleBeam32(g)) return toAbcSingleBeam32(g, lines, npm, systems);
  // 2026-12-17j 第14條：沒按「上下分行」時，手和腳合成一個聲部，符桿全部朝上；
  // 同一時間點的音共用一根符桿疊成和弦，休止符照單一聲部規則畫（空格補休止符、拍內合併）。
  const ctx = { hasHands: true, hasFeet: true };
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
  // 2026-12-16：只用一組五線譜，手（聲部 1）符桿朝上、腳（聲部 2）符桿朝下，跟 Rockschool 鼓譜一樣。
  lines.push("%%score (1 2)");
  for (const v of voices) lines.push(`V:${v.id} perc stem=${v.stem}`);
  const bars = voices.map(barsOf);
  // 20261221R13：上下分行時整個小節都空白，只在上聲部畫一個全休止符，下聲部用隱藏休止符。
  for (let m = 0; m < g.measures; m++) {
    const up = String(bars[0][m] || "").trim();
    const dn = String(bars[1][m] || "").trim();
    // 只要腳的聲部整小節都是休止符、而手的聲部至少有一個休止符，就把腳的休止符藏起來，避免上下疊出重複休止符。
    const onlyRests = (t) => t.length > 0 && /z/.test(t) && !/[a-gA-G]/.test(t);
    const allHidden = (t) => t.length > 0 && !/[a-gA-GzZ]/.test(t);
    if (onlyRests(dn)) {
      bars[1][m] = dn.replace(/z/g, "x");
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
  if (measureHasExplicit(g, m, voice)) return layoutExplicitBar(g, m, 32, voice, ctx).text;
  const tokens = [];
  for (let i = 0; i < npm; i++) tokens.push(abcToken(g, m * npm + i, voice, ctx));
  const whole = wholeBarRest(tokens, g);
  if (whole) return whole;
  const onsets = [];
  tokens.forEach((t, i) => { if (!/z$/.test(t)) onsets.push(i); });
  const segs = [];
  onsets.forEach((start, k) => {
    const next = k + 1 < onsets.length ? onsets[k + 1] : npm;
    const span = next - start;
    const beatEnd = (Math.floor(start / 8) + 1) * 8;
    const limit = start % 8 === 0 && next % 8 === 0 ? span : Math.min(span, beatEnd - start);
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

export function abcUnit(division) {
  if (division === 8 || division === 12) return 8;
  if (division === 16 || division === 24) return 16;
  if (division >= 96) return 64;
  return 32;
}

export function abcUnitFor(g) {
  if (!hasBeatDivs(g)) return abcUnit(g.division);
  let densest = defaultCellsPerBeat(g);
  for (let i = 0; i < g.top * g.measures; i++) densest = Math.max(densest, cellsPerBeatAt(g, i));
  if (densest >= 8) return 32;
  if (densest >= 4 || densest === 6) return 16;
  return 8;
}

/** 整小節所有格子都沒有音：畫一個全休止符 (Z)；這個聲部沒音但別的聲部有音就用隱形的 (X)。
 *  格子上有歌詞或手法標記時不合併，免得標記消失。 */
function wholeBarRest(tokens, g = null) {
  if (!tokens.length) return null;
  // 20261221R13：整小節空白改畫標準全休止符（小寫 z 加長度），不用會印出數字「1」的多小節休止符 Z。
  const units = g ? g.top * (4 / g.bottom) * 24 : 0;
  const unit = g ? abcUnitFor(g) : 0;
  const suffix = g ? abcLenSuffix(units, unit) : "";
  if (tokens.every((t) => t === "z")) return g ? "z" + suffix : "z";
  if (tokens.every((t) => t === "x")) return g ? "x" + suffix : "x";
  return null;
}

function layoutUniformBar(g, m, npm, group, voice, ctx) {
  if (measureHasExplicit(g, m, voice)) return layoutExplicitBar(g, m, abcUnitFor(g), voice, ctx).text;
  const tokens = [];
  for (let i = 0; i < npm; i++) tokens.push(abcToken(g, m * npm + i, voice, ctx));
  const whole = wholeBarRest(tokens, g);
  if (whole) return whole;
  // group / (division/4) is 1 in x/4 (a quarter-note beat) and 1.5 in 6/8, 9/8,
  // 12/8 (a dotted-quarter group of straight 8ths — not a triplet).
  const groupQuarters = group / (g.division / 4);
  return layoutBar(tokens, g.division, group, groupQuarters);
}

/** One bar with per-beat subdivisions: tuplet brackets for 3/6, 32nds for 8, existing beaming otherwise. */
function layoutMixedBar(g, m, unit, voice, ctx) {
  if (measureHasExplicit(g, m, voice)) return layoutExplicitBar(g, m, unit, voice, ctx).text;
  const beats = [];
  const all = [];
  for (let b = 0; b < g.top; b++) {
    const cells = cellsPerBeat(g, m, b);
    const tokens = [];
    for (let c = 0; c < cells; c++) tokens.push(abcToken(g, tickIndex(g, m, b, c), voice, ctx));
    all.push(...tokens);
    beats.push(layoutCustomBeat(tokens, cells, unit));
  }
  const whole = wholeBarRest(all, g);
  if (whole) return whole;
  return beats.join(" ");
}

function layoutCustomBeat(tokens, cells, unit) {
  return layoutSmartBeat(tokens, cells, unit);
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
    // 2026-12-21R11：休止符上的拍子計數／手法／歌詞標記要保留；後面格子若有標記就從那裡切開
    const prefix = tokenPrefix(tokens[i]);
    const last = runs[runs.length - 1];
    if (last && last.kind === kind && !prefix) last.span += 1;
    else runs.push({ token: prefix + kind, kind, start: i, span: 1 });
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

function sustainSegments(tokens) {
  const onsets = [];
  tokens.forEach((token, i) => {
    if (!isRestToken(token)) onsets.push(i);
  });
  if (!onsets.length) return restRuns(tokens, 0, tokens.length);
  const segs = [];
  if (onsets[0] > 0) segs.push(...restRuns(tokens, 0, onsets[0]));
  onsets.forEach((start, k) => {
    const end = k + 1 < onsets.length ? onsets[k + 1] : tokens.length;
    segs.push({ token: tokens[start], start, span: end - start });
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
function layoutSmartBeat(tokens, cells, unit, groupQuarters = 1) {
  if (!tokens.length) return "";
  const beatUnits = groupQuarters * (unit / 4);
  if (tokens.every(isRestToken)) {
    // 整拍都沒有音：畫一個四分休止符（附點拍就畫附點四分）。別的聲部有音的地方不畫。
    const runs = restRuns(tokens, 0, tokens.length);
    if (runs.length === 1) return beatUnits <= 1 ? runs[0].token : runs[0].token + beatUnits;
  }
  const segs = sustainSegments(tokens);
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

function layoutBar(tokens, division, group, groupQuarters) {
  const unit = abcUnit(division);
  const q = groupQuarters != null ? groupQuarters : group / (division / 4);
  const parts = [];
  for (let i = 0; i < tokens.length; i += group) {
    const slice = tokens.slice(i, i + group);
    const sliceQ = group ? q * (slice.length / group) : q;
    parts.push(layoutSmartBeat(slice, slice.length, unit, sliceQ));
  }
  return parts.join(" ");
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

export function staffMarks(g) {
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

function abcToken(g, idx, voice = "all", ctx = null) {
  const parts = voice === "hands" || voice === "feet" ? abcVoiceParts(g, idx, voice) : soundingParts(g, idx).parts;
  const snare = g.snare[idx];
  const hh = g.hh[idx];
  // 休止符只畫在「所有聲部都沒有音」的格子：這個聲部沒音、但另一個聲部有音，就用隱形休止符 (x)；
  // 同時有手和腳兩個聲部時，腳的聲部一律不畫休止符（避免上下各畫一個）。
  const otherVoiceName = voice === "hands" ? "feet" : voice === "feet" ? "hands" : null;
  const otherSounding = otherVoiceName ? abcVoiceParts(g, idx, otherVoiceName).length > 0 : false;
  const restGlyph = ctx && ctx.split ? "z" : otherSounding || (voice === "feet" && ctx && ctx.hasHands && ctx.hasFeet) ? "x" : "z";
  let token = parts.length === 0 ? restGlyph : parts.length === 1 ? parts[0] : `[${parts.join("")}]`;
  if (voice !== "feet") {
    const decos = [];
    if (snare === "accent" || CYMBAL_ACCENT_KINDS.has(hh)) decos.push("!accent!");
    token = decos.join("") + token;
    if (snare === "flam") token = "{/c}" + token;
    if (snare === "drag") token = "{/cc}" + token;
  }
  const lyric = cleanAnnotation(g.lyrics && g.lyrics[idx]);
  const stick =
    g.showStickings && g.sticking[idx]
      ? g.sticking[idx] === "C"
        ? countSyllable(g, idx)
        : g.sticking[idx] === "RL"
          ? "R/L"
          : g.sticking[idx]
      : "";
  const otherVoice = voice === "hands" ? "feet" : voice === "feet" ? "hands" : null;
  const otherParts = otherVoice ? abcVoiceParts(g, idx, otherVoice) : [];
  const useLyric = lyric && shouldAttachMark(voice, "lyric", parts, otherParts, ctx);
  const useStick = stick && shouldAttachMark(voice, "stick", parts, otherParts, ctx);
  // Stickings always sit under the staff. Putting them above when there was no
  // lyric made 16th-note R/L collide with neighbouring lyrics once the type grew.
  if (useLyric && useStick) token = `"^${lyric}""_${stick}"${token}`;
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

export function swingExtraQuarters(slot, division, swingPct) {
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

export function hitsForGroove(g, { solo = false } = {}) {
  const npm = notesPerMeasureOf(g);
  const secondsPerQuarter = 60 / g.tempo;
  const hits = [];
  for (let i = 0; i < g.hh.length; i++) {
    if (hasBeatDivs(g) && !isVisibleIndex(g, i)) continue;
    const measure = Math.floor(i / npm);
    const quarters = slotTimeQuarters(g, i);
    const time = quarters * secondsPerQuarter;
    const push = (inst, vel, dt = 0) => hits.push({ time: time + dt, midi: MIDI[inst] ?? 38, inst, vel });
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
export const VOX_SYLLABLES = ["vox1", "vox2", "vox3", "vox4", "vox5", "vox6", "vox7", "voxe", "voxand", "voxa"];
export function voxFor(fromBar, beatDur) {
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

export function metronomeHits(g, { offset = "1", rate = 4, voice = false } = {}) {
  if (!rate) return [];
  const spq = 60 / g.tempo;
  const beatDur = 4 / g.bottom;
  const barQ = g.top * beatDur;
  const totalQ = barQ * g.measures;
  const shiftQ = slotTimeQuarters(g, offsetShiftSlots(g, offset));
  const step = 4 / rate;
  const hits = [];
  for (let q = shiftQ; q < totalQ - 1e-9; q += step) {
    const local = ((q - shiftQ) % barQ + barQ) % barQ;
    const fromBar = (q % barQ + barQ) % barQ;
    // 2026-12-15 修復：強弱拍用偏移後的格子判斷，Offset e/&/a 時 4 分點擊不再整組消失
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
    const vox = voice ? voxFor(fromBar, beatDur) : null;
    if (vox) {
      hits.push({
        time: q * spq,
        midi: one ? 56 : 76,
        inst: vox,
        vel: one ? 118 : sound === "quarter" ? 104 : 92,
        metronome: true,
      });
      continue;
    }
    hits.push({
      time: q * spq,
      midi: one ? 56 : sound === "soft" ? 77 : 76,
      inst: one ? "cow" : sound === "soft" ? "clickSoft" : "click",
      vel: sound === "soft" ? 58 : one ? 118 : sound === "quarter" ? 96 : 78,
      metronome: true,
    });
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

export function offsetChoices(division) {
  if (isTripletDivision(division)) return ["1", "&", "a", "rotate"];
  if (division <= 8) return ["1", "&", "rotate"];
  return ["1", "e", "&", "a", "rotate"];
}

export function offsetShiftSlots(g, offset) {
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

export function nextRotateOffset(division, current) {
  const choices = offsetChoices(division).filter((c) => c !== "rotate");
  const idx = Math.max(0, choices.indexOf(current));
  return choices[(idx + 1) % choices.length];
}

export function encodeMidi(hits, tempo) {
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
export function buildPermutation(g, { kind = "kick", sections = [0, 1, 2, 3, 4], simplify = false, accentGrid = false, diddles = false } = {}) {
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

export const PRESETS = [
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

export function loadPreset(query) {
  return fromQuery(query.startsWith("?") ? query : `?${query}`);
}


// ---- 2026-12-21R1：任意位置插入空白小節（含第 1 小節前）與拍／小節剪下複製貼上 ----
export function insertBlankMeasure(g, atIndex) {
  if (g.measures >= MAX_MEASURES) return { error: `已達 ${MAX_MEASURES} 小節上限，無法再新增小節` };
  const idx = clampInt(atIndex, 0, g.measures, g.measures);
  const next = cloneGroove(g);
  noteDurShiftMeasures(next, idx, 1);
  const npm = notesPerMeasureOf(g);
  for (const key of INSTRUMENTS) {
    next[key].splice(idx * npm, 0, ...fill(npm, key === "lyrics" ? "" : null));
  }
  for (const key of Object.keys(next.mute)) {
    next.mute[key].splice(idx, 0, false);
  }
  if (Array.isArray(next.beatDivs)) {
    next.beatDivs.splice(idx * g.top, 0, ...fill(g.top, null));
  }
  next.measures += 1;
  // 換行記號跟著原來的小節往後移
  next.breaks = (g.breaks || [])
    .map((b) => (b >= idx ? b + 1 : b))
    .filter((b) => b < next.measures - 1);
  return { groove: collapseGrooveIfUniform(next), insertedAt: idx };
}

export function copyBeats(g, fromBeat, toBeat) {
  const totalBeats = g.measures * g.top;
  const a = clampInt(Math.min(fromBeat, toBeat), 0, totalBeats - 1, 0);
  const b = clampInt(Math.max(fromBeat, toBeat), 0, totalBeats - 1, a);
  const expanded = expandGrooveToTicks(g);
  const tpb = TICKS_PER_BEAT;
  const beats = [];
  for (let gb = a; gb <= b; gb++) {
    const cells = cellsPerBeatAt(g, gb);
    const data = {};
    const start = gb * tpb;
    for (const key of INSTRUMENTS) {
      data[key] = expanded[key].slice(start, start + tpb);
    }
    beats.push({ cells, data });
  }
  return {
    top: g.top,
    bottom: g.bottom,
    beats,
    fromBeat: a,
    toBeat: b,
    isWholeMeasures: a % g.top === 0 && (b - a + 1) % g.top === 0,
  };
}

export function clearBeats(g, fromBeat, toBeat) {
  const totalBeats = g.measures * g.top;
  const a = clampInt(Math.min(fromBeat, toBeat), 0, totalBeats - 1, 0);
  const b = clampInt(Math.max(fromBeat, toBeat), 0, totalBeats - 1, a);
  const next = cloneGroove(g);
  const tpb = storedTicksPerBeat(next);
  for (let gb = a; gb <= b; gb++) {
    const start = gb * tpb;
    for (const key of INSTRUMENTS) {
      const empty = key === "lyrics" ? "" : null;
      for (let i = 0; i < tpb; i++) next[key][start + i] = empty;
    }
  }
  return next;
}

export function pasteBeats(g, targetBeat, clip) {
  if (!clip || !Array.isArray(clip.beats) || !clip.beats.length) {
    return { error: "剪貼簿是空的，請先複製或剪下小節或拍子" };
  }
  const totalBeats = g.measures * g.top;
  const startBeat = clampInt(targetBeat, 0, totalBeats - 1, 0);
  const endBeat = startBeat + clip.beats.length;
  const needMeasures = Math.ceil(endBeat / g.top);
  if (needMeasures > MAX_MEASURES) {
    return { error: `貼上後會超過 ${MAX_MEASURES} 小節上限，請改貼到較前面的位置` };
  }
  let base = cloneGroove(g);
  while (base.measures < needMeasures) {
    const ins = insertBlankMeasure(base, base.measures);
    if (ins.error) return ins;
    base = ins.groove;
  }
  const next = expandGrooveToTicks(base);
  ensureBeatDivs(next);
  const def = defaultCellsPerBeat(next);
  const tpb = TICKS_PER_BEAT;
  let hasSticking = false;
  let maxTom = next.showToms || 0;
  for (let k = 0; k < clip.beats.length; k++) {
    const destGb = startBeat + k;
    const src = clip.beats[k];
    const offset = destGb * tpb;
    for (const key of INSTRUMENTS) {
      const vals = src.data[key] || fill(tpb, key === "lyrics" ? "" : null);
      for (let i = 0; i < tpb; i++) {
        next[key][offset + i] = vals[i];
        if (key === "sticking" && vals[i]) hasSticking = true;
        if (key === "tom1" && vals[i]) maxTom = Math.max(maxTom, 1);
        if (key === "tom2" && vals[i]) maxTom = Math.max(maxTom, 2);
        if (key === "tom3" && vals[i]) maxTom = Math.max(maxTom, 3);
      }
    }
    const wantCells = BEAT_SUBDIV_OPTIONS.some(([n]) => n === src.cells) ? src.cells : null;
    next.beatDivs[destGb] = wantCells && wantCells !== def ? wantCells : null;
  }
  if (hasSticking) next.showStickings = true;
  next.showToms = maxTom;
  return {
    groove: collapseGrooveIfUniform(next),
    fromBeat: startBeat,
    toBeat: endBeat - 1,
    addedMeasures: needMeasures - g.measures,
  };
}

// ---- 2026-12-21R3：以「格子」為單位的剪下／複製／貼上（可只選一個八分、十六分、三十二分或連音格） ----

function gcdSpan(a, b) {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

/** 把 groove 轉成每拍 24 點的 tick 座標，並回傳每個 tick 對應的原本儲存索引（對不到的為 -1）。 */
function tickView(g) {
  const tpb = TICKS_PER_BEAT;
  const beats = g.top * g.measures;
  const stored = storedTicksPerBeat(g);
  const expanded = expandGrooveToTicks(g);
  const map = new Array(beats * tpb).fill(-1);
  for (let gb = 0; gb < beats; gb++) {
    if (stored === tpb) {
      for (let t = 0; t < tpb; t++) map[gb * tpb + t] = gb * tpb + t;
    } else {
      for (let s = 0; s < stored; s++) {
        const t = (s * tpb) / stored;
        if (Number.isInteger(t)) map[gb * tpb + t] = gb * stored + s;
      }
    }
  }
  return { expanded, map, stored };
}

function tickFilled(expanded, tick) {
  for (const key of INSTRUMENTS) {
    const v = expanded[key] ? expanded[key][tick] : null;
    if (v != null && v !== "") return true;
  }
  return false;
}

/**
 * 複製從 startTick 開始、長度 lenTicks 的片段（24 點／拍座標）。
 * 內容含鼓點、重音、R/L 手法與歌詞；同時記下片段經過的每一拍原本的分格，
 * 以及開頭與拍線的偏移（從第幾點開始），貼上時用來對齊時間位置。
 */
export function copySpan(g, startTick, lenTicks) {
  const tpb = TICKS_PER_BEAT;
  const total = g.measures * g.top * tpb;
  const a = clampInt(startTick, 0, total, 0);
  const len = Math.max(1, Math.min(total - a, Math.round(lenTicks) || 1));
  const { expanded } = tickView(g);
  const data = {};
  for (const key of INSTRUMENTS) data[key] = expanded[key].slice(a, a + len);
  const beats = [];
  const firstGb = Math.floor(a / tpb);
  const lastGb = Math.floor((a + len - 1) / tpb);
  for (let gb = firstGb; gb <= lastGb; gb++) {
    beats.push({ cells: cellsPerBeatAt(g, gb), offset: gb * tpb - a });
  }
  return { kind: "span", top: g.top, len, phase: a % tpb, data, beats, startTick: a, noteDur: noteDurSlice(g, a, len) };
}

/** 舊格式（整拍）剪貼簿轉成片段格式。 */
export function spanFromBeatClip(clip) {
  if (!clip) return null;
  if (clip.kind === "span") return clip;
  if (!Array.isArray(clip.beats) || !clip.beats.length) return null;
  const tpb = TICKS_PER_BEAT;
  const data = {};
  for (const key of INSTRUMENTS) data[key] = [];
  const beats = [];
  clip.beats.forEach((bt, k) => {
    for (const key of INSTRUMENTS) {
      const vals = bt.data[key] || fill(tpb, key === "lyrics" ? "" : null);
      for (let i = 0; i < tpb; i++) data[key].push(vals[i]);
    }
    beats.push({ cells: bt.cells, offset: k * tpb });
  });
  return { kind: "span", top: clip.top, len: clip.beats.length * tpb, phase: 0, data, beats, legacyBeats: true };
}

/** 清空片段（剪下用）。 */
export function clearSpan(g, startTick, lenTicks) {
  const tpb = TICKS_PER_BEAT;
  const total = g.measures * g.top * tpb;
  const a = clampInt(startTick, 0, total - 1, 0);
  const len = Math.max(1, Math.min(total - a, Math.round(lenTicks) || 1));
  const { map, stored } = tickView(g);
  const next = cloneGroove(g);
  noteDurDropSpan(next, a, a + len);
  for (let t = a; t < a + len; t++) {
    const idx = map[t];
    if (idx < 0) continue;
    for (const key of INSTRUMENTS) next[key][idx] = key === "lyrics" ? "" : null;
  }
  return next;
}

/**
 * 從 destTick 開始覆蓋貼上片段，不推移後面的內容。
 * 貼上位置不在拍線上、或來源與目的地細分不同時，會替受影響的拍挑選能同時顯示
 * 原有內容與貼上內容的分格（例如 16 分＋3 連音可共用 6 連音？不行則 8 連音也無法，便改為提示）。
 * 若沒有任何可選分格能同時容納，回傳錯誤且不修改。
 */
export function pasteSpan(g, destTick, clipInput) {
  const clip = spanFromBeatClip(clipInput);
  if (!clip || !clip.len) return { error: "剪貼簿是空的，請先複製或剪下" };
  const tpb = TICKS_PER_BEAT;
  const d = clampInt(destTick, 0, g.measures * g.top * tpb - 1, 0);
  const endTick = d + clip.len;
  const needMeasures = Math.ceil(endTick / (tpb * g.top));
  if (needMeasures > MAX_MEASURES) {
    return { error: "貼上後會超過 " + MAX_MEASURES + " 小節上限，請改貼到較前面的位置" };
  }
  let base = cloneGroove(g);
  const origMeasures = base.measures;
  while (base.measures < needMeasures) {
    const ins = insertBlankMeasure(base, base.measures);
    if (ins.error) return ins;
    base = ins.groove;
  }
  const before = tickView(base);
  const next = expandGrooveToTicks(base);
  ensureBeatDivs(next);
  const def = defaultCellsPerBeat(next);
  const totalTicks = next.measures * next.top * tpb;
  const firstGb = Math.floor(d / tpb);
  const lastGb = Math.floor((Math.min(endTick, totalTicks) - 1) / tpb);

  // 舊格式整拍貼上：完全沿用原本的整拍覆蓋行為
  const legacyAligned = clip.legacyBeats && d % tpb === 0;
  const srcCellsFor = new Map();
  for (const bt of clip.beats) {
    const srcStart = d + bt.offset;
    const gb = Math.floor(srcStart / tpb);
    if (srcStart % tpb === 0 && gb >= 0) srcCellsFor.set(gb, bt.cells);
  }

  const plans = [];
  for (let gb = firstGb; gb <= lastGb; gb++) {
    const bs = gb * tpb;
    const destCells = cellsPerBeatAt(base, gb);
    const destStep = tpb / destCells;
    if (legacyAligned) {
      plans.push({ gb, cells: srcCellsFor.has(gb) ? srcCellsFor.get(gb) : destCells, force: true });
      continue;
    }
    // 這一拍貼上後會出現內容的位置
    const required = [];
    for (let t = 0; t < tpb; t++) {
      const abs = bs + t;
      const inSpan = abs >= d && abs < endTick;
      const filled = inSpan ? (() => {
        for (const key of INSTRUMENTS) {
          const v = clip.data[key] ? clip.data[key][abs - d] : null;
          if (v != null && v !== "") return true;
        }
        return false;
      })() : tickFilled(next, abs);
      if (filled) required.push(t);
    }
    const fits = (cells) => required.every((t) => t % (tpb / cells) === 0);
    let chosen = null;
    if (fits(destCells)) chosen = destCells;
    else {
      const src = srcCellsFor.get(gb);
      const order = [];
      if (src) order.push(src);
      const unit = required.reduce((acc, t) => gcdSpan(acc, t), tpb);
      order.push(tpb / unit);
      order.push(8, 6, 4, 3, 2);
      for (const c of order) {
        if (BEAT_SUBDIV_OPTIONS.some(([n]) => n === c) && fits(c)) { chosen = c; break; }
      }
    }
    if (chosen == null) {
      const m = Math.floor(gb / g.top) + 1;
      const b = (gb % g.top) + 1;
      return { error: "貼上位置對不齊：第 " + m + " 小節第 " + b + " 拍原本的內容和貼上的內容無法放在同一種格子裡（例如 16 分和 3 連音錯開），請改貼到拍線上或先調整這一拍的分格" };
    }
    plans.push({ gb, cells: chosen, force: false });
  }

  noteDurDropSpan(next, d, Math.min(endTick, totalTicks));
  if (clip.noteDur) {
    for (const k of Object.keys(clip.noteDur)) for (const t of Object.keys(clip.noteDur[k])) {
      const at = d + Number(t);
      if (at < totalTicks) setExplicitDur(next, k, at, clip.noteDur[k][t]);
    }
  }
  let hasSticking = false;
  let maxTom = next.showToms || 0;
  for (let t = d; t < Math.min(endTick, totalTicks); t++) {
    for (const key of INSTRUMENTS) {
      const vals = clip.data[key] || [];
      const v = vals[t - d];
      next[key][t] = v == null ? (key === "lyrics" ? "" : null) : v;
      if (key === "sticking" && next[key][t]) hasSticking = true;
      if (key === "tom1" && next[key][t]) maxTom = Math.max(maxTom, 1);
      if (key === "tom2" && next[key][t]) maxTom = Math.max(maxTom, 2);
      if (key === "tom3" && next[key][t]) maxTom = Math.max(maxTom, 3);
    }
  }
  const changedDivs = [];
  for (const p of plans) {
    const want = BEAT_SUBDIV_OPTIONS.some(([n]) => n === p.cells) ? p.cells : null;
    const prev = cellsPerBeatAt(base, p.gb);
    next.beatDivs[p.gb] = want && want !== def ? want : null;
    if (!p.force && want && want !== prev) changedDivs.push(p.gb);
  }
  if (hasSticking) next.showStickings = true;
  next.showToms = maxTom;
  return {
    groove: collapseGrooveIfUniform(next),
    startTick: d,
    endTick,
    addedMeasures: needMeasures - origMeasures,
    changedDivs,
  };
}


// ---- 2026-12-21R5：五線譜比照 Guitar Pro 編輯（點擊輸入鼓點、+/- 調時值、R 變休止符） ----

const DRUM_KEYS = ["hh", "snare", "kick", "tom1", "tom2", "tom3"];

function beatCanUseCells(g, gb, cells) {
  const step = TICKS_PER_BEAT / cells;
  const bs = gb * TICKS_PER_BEAT;
  for (let t = 0; t < TICKS_PER_BEAT; t++) {
    if (t % step === 0) continue;
    const abs = bs + t;
    for (const key of INSTRUMENTS) {
      const v = g[key] && g[key][abs];
      if (v != null && v !== "") return false;
    }
  }
  return true;
}

/** 在指定 tick 位置輸入對應鼓件（不覆蓋其他鼓件，kick 與 foot 同時有則合成 both）。 */
export function inputDrumAtTick(g, tick, target) {
  if (!g || !target || !target.inst) return { groove: g, changed: false };
  const tpb = TICKS_PER_BEAT;
  const total = g.measures * g.top * tpb;
  const t = clampInt(tick, 0, total - 1, 0);
  const { inst, value = "normal" } = target;
  if (!DRUM_KEYS.includes(inst)) return { groove: g, changed: false };

  let next = cloneGroove(g);
  let tv = tickView(next);
  let idx = tv.map[t];
  if (idx < 0) {
    next = expandGrooveToTicks(next);
    ensureBeatDivs(next);
    idx = t;
  }

  let newVal = value;
  if (inst === "kick") {
    const cur = next.kick[idx];
    if (value === "normal" && (cur === "splash" || cur === "both")) newVal = "both";
    else if (value === "splash" && (cur === "normal" || cur === "both")) newVal = "both";
  }

  const prevVal = next[inst][idx];
  const needToms = inst === "tom3" ? 3 : inst === "tom2" ? 2 : inst === "tom1" ? 1 : 0;
  const tomsChanged = needToms > (next.showToms || 0);
  if (prevVal === newVal && !tomsChanged) return { groove: g, changed: false };

  next[inst][idx] = newVal;
  if (tomsChanged) next.showToms = needToms;
  return { groove: next, changed: true };
}

/** 將選取範圍的鼓點變成休止符（保留歌詞與手法）。 */
export function restSpan(g, startTick, lenTicks) {
  const tpb = TICKS_PER_BEAT;
  const total = g.measures * g.top * tpb;
  const a = clampInt(startTick, 0, total - 1, 0);
  const len = Math.max(1, Math.min(total - a, Math.round(lenTicks) || 1));
  const { map } = tickView(g);
  const next = cloneGroove(g);
  noteDurDropSpan(next, a, a + len);
  let changed = false;
  for (let t = a; t < a + len; t++) {
    const idx = map[t];
    if (idx < 0) continue;
    for (const key of DRUM_KEYS) {
      if (next[key][idx] != null) {
        next[key][idx] = null;
        changed = true;
      }
    }
  }
  return { groove: changed ? next : g, changed };
}

/** 刪除指定鼓件（若未指定則清空範圍內所有鼓點，保留歌詞與手法）。 */
export function deleteDrumInSpan(g, startTick, lenTicks, inst = null) {
  if (!inst || !DRUM_KEYS.includes(inst)) return restSpan(g, startTick, lenTicks);
  const tpb = TICKS_PER_BEAT;
  const total = g.measures * g.top * tpb;
  const a = clampInt(startTick, 0, total - 1, 0);
  const len = Math.max(1, Math.min(total - a, Math.round(lenTicks) || 1));
  const { map } = tickView(g);
  const next = cloneGroove(g);
  noteDurDropSpan(next, a, a + len, [inst]);
  let changed = false;
  for (let t = a; t < a + len; t++) {
    const idx = map[t];
    if (idx < 0) continue;
    if (next[inst][idx] != null) {
      next[inst][idx] = null;
      changed = true;
    }
  }
  return { groove: changed ? next : g, changed };
}

/**
 * 比照 Guitar Pro 調整選取音符的時值：
 * dir > 0（按 +）：時值變細（例：4分→8分→16分→32分；三連音→六連音），將選取音符細分為兩顆較細音符。
 * dir < 0（按 -）：時值變寬（例：32分→16分→8分→4分；六連音→三連音），吸收同拍內被覆蓋的相鄰次音符。
 * 每一拍總長固定 24 tick，小節長度絕對不變、後面小節絕不錯位。
 */
export function changeSelectionDuration(g, startTick, lenTicks, dir, { inst = null } = {}) {
  if (!g || !dir) return { groove: g, changed: false };
  const tpb = TICKS_PER_BEAT;
  const total = g.measures * g.top * tpb;
  const a = clampInt(startTick, 0, total - 1, 0);
  const len = Math.max(1, Math.min(total - a, Math.round(lenTicks) || 1));
  const end = Math.min(total, a + len);

  const next = expandGrooveToTicks(g);
  ensureBeatDivs(next);
  const def = defaultCellsPerBeat(next);
  const firstGb = Math.floor(a / tpb);
  const lastGb = Math.floor((end - 1) / tpb);
  let changed = false;
  let noteChanged = false;
  let gridOnlyChanged = false;

  for (let gb = firstGb; gb <= lastGb; gb++) {
    const bs = gb * tpb;
    const be = bs + tpb;
    const selLo = Math.max(a, bs);
    const selHi = Math.min(end, be);
    const curCells = cellsPerBeatAt(next, gb);
    const isTrip = curCells === 3 || curCells === 6;
    const ladder = isTrip ? [24, 8, 4] : [24, 12, 6, 3];

    let keys = inst && DRUM_KEYS.includes(inst) ? [inst] : DRUM_KEYS;
    // 若指定鼓件在選取範圍沒有音，改對範圍內所有有音的鼓件作用
    const hasKeyHit = (ks) => {
      for (const k of ks) {
        for (let t = selLo; t < selHi; t++) {
          if (next[k][t] != null) return true;
        }
      }
      return false;
    };
    if (keys.length === 1 && !hasKeyHit(keys)) keys = DRUM_KEYS;

    if (!hasKeyHit(keys)) {
      // 選到的是休止符／空白格：調整這一拍的分格細度
      const wantCells = dir > 0
        ? (isTrip ? (curCells < 6 ? 6 : curCells) : (curCells < 4 ? 4 : curCells < 8 ? 8 : curCells))
        : (isTrip ? (curCells > 3 ? 3 : curCells) : (curCells > 4 ? 4 : curCells > 2 ? 2 : curCells));
      if (wantCells !== curCells && (dir > 0 || beatCanUseCells(next, gb, wantCells))) {
        next.beatDivs[gb] = wantCells === def ? null : wantCells;
        changed = true;
        gridOnlyChanged = true;
      }
      continue;
    }

    let needCells = curCells;

    if (dir > 0) {
      // + 變細
      for (const k of keys) {
        const allOnsets = [];
        for (let t = bs; t < be; t++) if (next[k][t] != null) allOnsets.push(t);
        const selOnsets = allOnsets.filter((t) => t >= selLo && t < selHi);
        if (!selOnsets.length) continue;

        const splits = [];
        for (const t of selOnsets) {
          const idxAll = allOnsets.indexOf(t);
          const nextOnset = idxAll + 1 < allOnsets.length ? allOnsets[idxAll + 1] : be;
          const span = nextOnset - t;
          // 找出目前最接近且 <= span 的階梯時值
          let curIdx = ladder.findIndex((d) => d <= span);
          if (curIdx < 0) curIdx = ladder.length - 1;
          if (curIdx >= ladder.length - 1) continue; // 已是最細
          const newDur = ladder[curIdx + 1];
          const mid = t + newDur;
          if (mid < be && next[k][mid] == null) {
            splits.push({ tick: mid, val: next[k][t], newDur });
          }
        }
        for (const sp of splits) {
          next[k][sp.tick] = sp.val;
          const req = Math.round(tpb / sp.newDur);
          if (req > needCells) needCells = req;
          changed = true;
          noteChanged = true;
        }
      }
      if (needCells !== curCells) {
        next.beatDivs[gb] = needCells === def ? null : needCells;
        changed = true;
      }
    } else {
      // - 變寬
      for (const k of keys) {
        const allOnsets = [];
        for (let t = bs; t < be; t++) if (next[k][t] != null) allOnsets.push(t);
        const selOnsets = allOnsets.filter((t) => t >= selLo && t < selHi);
        if (!selOnsets.length) continue;

        if (selOnsets.length === 1) {
          const t = selOnsets[0];
          const idxAll = allOnsets.indexOf(t);
          const nextOnset = idxAll + 1 < allOnsets.length ? allOnsets[idxAll + 1] : be;
          const span = nextOnset - t;
          // 找嚴格大於 span 的下一個較寬時值
          let newDur = null;
          for (let i = ladder.length - 1; i >= 0; i--) {
            if (ladder[i] > span) { newDur = ladder[i]; break; }
          }
          if (newDur == null) continue;
          const clearUntil = Math.min(be, t + newDur);
          for (let ct = t + 1; ct < clearUntil; ct++) {
            if (next[k][ct] != null) {
              next[k][ct] = null;
              changed = true;
              noteChanged = true;
            }
          }
        } else {
          // 框選多顆音符：找出選取內最細的間隔，往上一階合併
          let minSpan = tpb;
          for (const t of selOnsets) {
            const idxAll = allOnsets.indexOf(t);
            const nextOnset = idxAll + 1 < allOnsets.length ? allOnsets[idxAll + 1] : be;
            minSpan = Math.min(minSpan, nextOnset - t);
          }
          let newDur = null;
          for (let i = ladder.length - 1; i >= 0; i--) {
            if (ladder[i] > minSpan) { newDur = ladder[i]; break; }
          }
          if (newDur == null) continue;
          const base = selOnsets[0];
          for (const t of selOnsets) {
            if ((t - base) % newDur !== 0) {
              next[k][t] = null;
              changed = true;
              noteChanged = true;
            }
          }
        }
      }
      // 變寬後若不再需要過細的分格，順便收斂回較乾淨的格數（不低於預設）
      if (isTrip) {
        if (curCells === 6 && beatCanUseCells(next, gb, 3)) {
          next.beatDivs[gb] = 3 === def ? null : 3;
        }
      } else {
        let target = curCells;
        if (target === 8 && beatCanUseCells(next, gb, 4)) target = 4;
        if (target === 4 && def <= 2 && beatCanUseCells(next, gb, 2)) target = 2;
        if (target !== curCells) {
          next.beatDivs[gb] = target === def ? null : target;
        }
      }
    }
  }

  if (!changed) return { groove: g, changed: false };
  const finalGroove = hasBeatDivs(next) ? next : collapseGrooveIfUniform(next);
  return { groove: finalGroove, changed: true, noteChanged, gridOnlyChanged };
}

// ---- 2026-12-21R11：比照 Guitar Pro 的明確音符時值 ----

// 20261221R11：小節增刪、複製貼上、清空時，明確時值 noteDur 要跟著音符移動或一起清掉。
function noteDurShiftMeasures(g, atIdx, delta) {
  if (!g.noteDur || !delta) return;
  const mt = g.top * TICKS_PER_BEAT;
  const cut = atIdx * mt;
  for (const k of Object.keys(g.noteDur)) {
    const m = g.noteDur[k] || {};
    const out = {};
    for (const t of Object.keys(m).map(Number)) {
      if (delta < 0 && t >= cut && t < cut - delta * mt) continue;
      const nt = (delta > 0 ? t >= cut : t >= cut - delta * mt) ? t + delta * mt : t;
      out[nt] = m[t];
    }
    g.noteDur[k] = out;
  }
}
function noteDurDropSpan(g, a, b, keys) {
  if (!g.noteDur) return;
  for (const k of (keys || Object.keys(g.noteDur))) {
    const m = g.noteDur[k];
    if (!m) continue;
    for (const t of Object.keys(m).map(Number)) if (t >= a && t < b) delete m[t];
  }
}
function noteDurSlice(g, a, len) {
  const out = {};
  if (!g.noteDur) return out;
  for (const k of Object.keys(g.noteDur)) {
    const m = g.noteDur[k] || {};
    for (const t of Object.keys(m).map(Number)) if (t >= a && t < a + len) {
      if (!out[k]) out[k] = {};
      out[k][t - a] = m[t];
    }
  }
  return out;
}

// g.noteDur[鼓件][tick] = 這顆音的明確時值（單位：1/96 全音符；四分＝24）。沒設定時照原本規則自動延長。
// tick 一律用 24 格／拍的位置：tick = 小節 × 每小節拍數 × 24 + 拍內位置。
export const DUR_UNIT_WHOLE = 96;
const DUR_DRUMS = ["hh", "snare", "kick", "tom1", "tom2", "tom3"];
// 20261221R13：休止符的明確時值存在 noteDur.rest（上聲部／不分聲部）與 noteDur.restfeet（下聲部）
const REST_DUR_KEYS = ["rest", "restfeet"];

function durScale(g) {
  return TICKS_PER_BEAT / storedTicksPerBeat(g);
}

export function hasExplicitDurations(g) {
  if (!g || !g.noteDur) return false;
  return DUR_DRUMS.concat(REST_DUR_KEYS).some((k) => g.noteDur[k] && Object.keys(g.noteDur[k]).length > 0);
}

function explicitDurAt(g, key, tick) {
  const d = g.noteDur && g.noteDur[key] && g.noteDur[key][tick];
  return d > 0 ? d : null;
}

function noteDurToParam(g) {
  if (!hasExplicitDurations(g)) return "";
  const bits = [];
  for (const k of DUR_DRUMS.concat(REST_DUR_KEYS)) {
    const m = g.noteDur[k];
    if (!m) continue;
    for (const t of Object.keys(m).map(Number).sort((a, b) => a - b)) bits.push(k + "." + t + "." + m[t]);
  }
  return bits.join("_");
}

function noteDurFromParam(g, text) {
  if (!text) return;
  const out = {};
  for (const bit of String(text).split("_")) {
    // 20261221R14：附點時值會寫成小數（例如 4.5），不能直接用「.」切開三段
    const parts = bit.split(".");
    const k = parts[0], t = parts[1], d = parts.slice(2).join(".");
    if (!DUR_DRUMS.includes(k) && !REST_DUR_KEYS.includes(k)) continue;
    const tick = Number(t), dur = Number(d);
    if (!Number.isFinite(tick) || !(dur > 0)) continue;
    if (!out[k]) out[k] = {};
    out[k][tick] = dur;
  }
  if (Object.keys(out).length) g.noteDur = out;
}

function setExplicitDur(g, key, tick, dur) {
  if (!g.noteDur) g.noteDur = {};
  if (!g.noteDur[key]) g.noteDur[key] = {};
  if (dur > 0) g.noteDur[key][tick] = dur;
  else delete g.noteDur[key][tick];
}

function voiceKeysFor(voice) {
  if (voice === "hands") return ["hh", "snare", "tom1", "tom2", "tom3"];
  if (voice === "feet") return ["kick"];
  return DUR_DRUMS;
}

function voiceExplicitDur(g, tick, voice) {
  let best = null;
  for (const k of voiceKeysFor(voice)) {
    const d = explicitDurAt(g, k, tick);
    if (d && (!best || d > best)) best = d;
  }
  return best;
}

function measureHasExplicit(g, m, voice) {
  if (!hasExplicitDurations(g)) return false;
  const a = m * g.top * TICKS_PER_BEAT;
  const b = a + g.top * TICKS_PER_BEAT;
  const rk = voice === "feet" ? "restfeet" : "rest";
  return voiceKeysFor(voice).concat([rk]).some((k) => g.noteDur[k] && Object.keys(g.noteDur[k]).some((t) => Number(t) >= a && Number(t) < b));
}

export function durationName(units) {
  const map = { 3: "三十二分音符", 4.5: "附點三十二分音符", 6: "十六分音符", 9: "附點十六分音符", 12: "八分音符", 18: "附點八分音符", 24: "四分音符", 36: "附點四分音符", 48: "二分音符", 72: "附點二分音符", 96: "全音符", 4: "三連音十六分音符", 8: "三連音八分音符", 16: "三連音四分音符" };
  return map[units] || (units + "/24 拍");
}

function abcLenSuffix(units, unit) {
  const mult = units / (DUR_UNIT_WHOLE / unit);
  const near = (v) => Math.abs(mult - v) < 1e-9;
  if (near(1)) return "";
  if (near(0.5)) return "/2";
  if (near(0.25)) return "/4";
  if (Math.abs(mult - Math.round(mult)) < 1e-9) return String(Math.round(mult));
  for (const den of [2, 4, 8]) {
    const num = mult * den;
    if (Math.abs(num - Math.round(num)) < 1e-9) return Math.round(num) + "/" + den;
  }
  return "";
}

function tokenPrefix(token) {
  const m = /^((?:"[^"]*"|![^!]*!|\{[^}]*\})*)/.exec(String(token || ""));
  return m ? m[1] : "";
}

function restPiecesForUnits(units) {
  const table = [96, 72, 48, 36, 24, 18, 12, 9, 6, 4.5, 3, 1.5];
  const out = [];
  let left = units;
  let guard = 0;
  while (left > 1e-6 && guard++ < 64) {
    const take = table.find((v) => v <= left + 1e-6) || left;
    out.push(take);
    left -= take;
  }
  return out;
}

export function layoutExplicitBar(g, m, unit, voice, ctx) {
  const scale = durScale(g);
  const npm = notesPerMeasureOf(g);
  const mStartIdx = m * npm;
  const tickOf = (i) => Math.round((i - mStartIdx) * scale);
  const barUnits = g.top * (4 / g.bottom) * 24;
  const tokens = [];
  for (let i = 0; i < npm; i++) tokens.push(abcToken(g, mStartIdx + i, voice, ctx));
  const idxAtTick = new Map();
  for (let i = 0; i < npm; i++) idxAtTick.set(tickOf(mStartIdx + i), i);
  const onsets = [];
  for (let i = 0; i < npm; i++) if (!isRestToken(tokens[i])) onsets.push(i);
  const barTicks = g.top * TICKS_PER_BEAT;
  const events = [];
  for (let k = 0; k < onsets.length; k++) {
    const i = onsets[k];
    const t = tickOf(mStartIdx + i);
    const explicit = voiceExplicitDur(g, m * barTicks + t, voice);
    let dur;
    if (explicit) dur = explicit;
    else {
      const beatEnd = (Math.floor(t / TICKS_PER_BEAT) + 1) * TICKS_PER_BEAT;
      let next = beatEnd;
      if (k + 1 < onsets.length) {
        const nt = tickOf(mStartIdx + onsets[k + 1]);
        if (nt < beatEnd) next = nt;
      }
      dur = next - t;
    }
    events.push({ i, t, dur, token: tokens[i] });
  }
  let out = "";
  let pos = 0;
  let written = 0;
  const restKey = voice === "feet" ? "restfeet" : "rest";
  const restDurAt = (t) => explicitDurAt(g, restKey, m * barTicks + t);
  const emitRests = (fromTick, toTick, allowOverflow = false) => {
    if (toTick <= fromTick) return;
    // 明確休止符時值：從該休止符起點寫出指定長度
    let cur = fromTick;
    let guard = 0;
    while (cur < toTick && guard++ < 200) {
      const i0 = idxAtTick.get(cur);
      const src0 = i0 != null ? tokens[i0] : "z";
      const kind0 = isHiddenRestToken(src0) ? "x" : "z";
      const ex = restDurAt(cur);
      if (ex) {
        const prefix0 = tokenPrefix(src0);
        out += prefix0 + kind0 + abcLenSuffix(ex, unit);
        written += ex;
        cur += ex;
        continue;
      }
      // 下一個切點：下一個明確休止符起點、有標記的位置、或區段結尾
      let nxt = toTick;
      for (let t = cur + 1; t < toTick; t++) {
        const i = idxAtTick.get(t);
        if (restDurAt(t) || (i != null && tokenPrefix(tokens[i]))) { nxt = t; break; }
      }
      const prefix = tokenPrefix(src0);
      for (const piece of restPiecesForUnits(nxt - cur)) {
        out += prefix + kind0 + abcLenSuffix(piece, unit);
        written += piece;
      }
      cur = nxt;
    }
    // 休止符被加寬超過後面的音符／小節結尾：照樣畫出超出的部分（超拍由紅字提示）
    if (allowOverflow && cur > toTick) {
      // 已在上面寫出
    }
  };
  for (const ev of events) {
    if (ev.t > pos) {
      emitRests(pos, ev.t);
      pos = ev.t;
    }
    out += ev.token + abcLenSuffix(ev.dur, unit);
    written += ev.dur;
    pos = pos + ev.dur;
  }
  if (pos < barTicks) emitRests(pos, barTicks);
  if (!out && !events.length) {
    // 整小節空白：從第 0 格開始的休止符（可能被改過時值）
    const hidden = tokens.length && tokens.every((t) => isHiddenRestToken(t));
    emitRests(0, barTicks);
    if (hidden) out = out.replace(/z/g, "x");
  }
  if (!out) {
    out = "z" + abcLenSuffix(barUnits, unit);
    written = barUnits;
  }
  return { text: out, units: written };
}

// 20261221R14：列出某小節某聲部「畫出來的事件」及其真實起點（單位：四分＝24）。
// 前面音符／休止符被加長而超出時，ABC 累計時間會把後面的事件往右推，但模型裡的起點不變；
// 點選時要用這裡的真實起點對應，不能用 ABC 累計時間。回傳順序與 ABC 輸出順序相同。
// 沒有明確時值的小節回傳 null（此時累計時間不會偏移）。
export function measureEventTimeline(g, m, voice) {
  const evs = [];
  const scale = durScale(g);
  const npm = notesPerMeasureOf(g);
  const mStartIdx = m * npm;
  const tickOf = (i) => Math.round((i - mStartIdx) * scale);
  const barTicks = g.top * TICKS_PER_BEAT;
  const tokens = [];
  for (let i = 0; i < npm; i++) tokens.push(abcToken(g, mStartIdx + i, voice, { hasHands: true, hasFeet: true, split: !!g.split }));
  if (!measureHasExplicit(g, m, voice)) {
    if (tokens.length && tokens.every((t) => t === "z" || t === "x")) {
      evs.push({ t: 0, rest: true, hidden: tokens[0] === "x" });
      return evs;
    }
    return null;
  }
  const idxAtTick = new Map();
  for (let i = 0; i < npm; i++) idxAtTick.set(tickOf(mStartIdx + i), i);
  const onsets = [];
  for (let i = 0; i < npm; i++) if (!isRestToken(tokens[i])) onsets.push(i);
  const notes = [];
  for (let k = 0; k < onsets.length; k++) {
    const i = onsets[k];
    const t = tickOf(mStartIdx + i);
    const explicit = voiceExplicitDur(g, m * barTicks + t, voice);
    let dur;
    if (explicit) dur = explicit;
    else {
      const beatEnd = (Math.floor(t / TICKS_PER_BEAT) + 1) * TICKS_PER_BEAT;
      let next = beatEnd;
      if (k + 1 < onsets.length) {
        const nt = tickOf(mStartIdx + onsets[k + 1]);
        if (nt < beatEnd) next = nt;
      }
      dur = next - t;
    }
    notes.push({ t, dur });
  }
  const restKey = voice === "feet" ? "restfeet" : "rest";
  const restDurAt = (t) => explicitDurAt(g, restKey, m * barTicks + t);
  const emitRests = (fromTick, toTick) => {
    if (toTick <= fromTick) return;
    let cur = fromTick;
    let guard = 0;
    while (cur < toTick && guard++ < 200) {
      const i0 = idxAtTick.get(cur);
      const src0 = i0 != null ? tokens[i0] : "z";
      const hidden = isHiddenRestToken(src0);
      const ex = restDurAt(cur);
      if (ex) { evs.push({ t: cur, rest: true, hidden }); cur += ex; continue; }
      let nxt = toTick;
      for (let t = cur + 1; t < toTick; t++) {
        const i = idxAtTick.get(t);
        if (restDurAt(t) || (i != null && tokenPrefix(tokens[i]))) { nxt = t; break; }
      }
      for (const piece of restPiecesForUnits(nxt - cur)) { evs.push({ t: cur, rest: true, hidden }); cur += piece; }
    }
  };
  let pos = 0;
  for (const ev of notes) {
    if (ev.t > pos) { emitRests(pos, ev.t); pos = ev.t; }
    evs.push({ t: ev.t, rest: false, hidden: false });
    pos = pos + ev.dur;
  }
  if (pos < barTicks) emitRests(pos, barTicks);
  if (!evs.length && !notes.length) {
    const hidden = tokens.length && tokens.every((t) => isHiddenRestToken(t));
    emitRests(0, barTicks);
    if (hidden) for (const e of evs) e.hidden = true;
  }
  if (!evs.length) evs.push({ t: 0, rest: true, hidden: false });
  return evs;
}

export function measureDurationStatus(g) {
  const res = [];
  if (!g) return res;
  const barUnits = g.top * (4 / g.bottom) * 24;
  const unit = abcUnitFor(g);
  const split = !!g.split;
  for (let m = 0; m < g.measures; m++) {
    let over = false, under = false;
    if (hasExplicitDurations(g) && (measureHasExplicit(g, m, "all") || measureHasExplicit(g, m, "hands") || measureHasExplicit(g, m, "feet"))) {
      const voices = split ? ["hands", "feet"] : ["all"];
      for (const v of voices) {
        const ctx = { hasHands: true, hasFeet: true, split };
        const r = layoutExplicitBar(g, m, unit, v, ctx);
        if (r.units > barUnits + 1e-6) over = true;
        else if (r.units < barUnits - 1e-6) under = true;
      }
    }
    res.push({ m, over, under, bad: over || under });
  }
  return res;
}

function voiceOfInst(inst) {
  if (inst === "kick") return "feet";
  if (inst) return "hands";
  return null;
}

/** 選取位置上這個聲部（或全部）有音的鼓件 */
function soundingDrumsAt(g, tick, voice) {
  const { expanded } = tickView(g);
  return voiceKeysFor(voice || "all").filter((k) => expanded[k] && expanded[k][tick] != null);
}

function voiceOnsetsInMeasure(g, m, voice) {
  const { expanded } = tickView(g);
  const barTicks = g.top * TICKS_PER_BEAT;
  const out = [];
  for (let t = 0; t < barTicks; t++) {
    const tick = m * barTicks + t;
    const idx = tick; // expanded 已是 24 格
    const hit = voiceKeysFor(voice || "all").some((k) => expanded[k] && expanded[k][idx] != null);
    if (hit) out.push(t);
  }
  return out;
}

/** 目前寫出來的時值（24 格單位） */
export function currentNoteDuration(g, tick, inst = null) {
  const barTicks = g.top * TICKS_PER_BEAT;
  const m = Math.floor(tick / barTicks);
  const t = tick - m * barTicks;
  const voice = g.split ? voiceOfInst(inst) || "hands" : "all";
  const keys = inst && DRUM_KEYS.includes(inst) ? [inst] : voiceKeysFor(voice);
  for (const k of keys) {
    const d = explicitDurAt(g, k, tick);
    if (d) return d;
  }
  const onsets = voiceOnsetsInMeasure(g, m, voice);
  const beatEnd = (Math.floor(t / TICKS_PER_BEAT) + 1) * TICKS_PER_BEAT;
  let next = beatEnd;
  for (const o of onsets) if (o > t && o < next) next = o;
  return next - t;
}

function tripletBeatAt(g, tick) {
  const gb = Math.floor(tick / TICKS_PER_BEAT);
  const c = cellsPerBeatAt(g, gb);
  return c === 3 || c === 6 || c === 12;
}

function durationLadder(g, tick, cur) {
  const trip = tripletBeatAt(g, tick);
  const base = trip ? [4, 8, 16, 24, 48, 96] : [3, 6, 12, 24, 48, 96];
  const set = new Set(base);
  if (!trip) for (const b of base) if (b * 1.5 <= 144 && b !== 96) set.add(b * 1.5);
  if (cur) set.add(cur);
  return [...set].sort((a, b) => a - b);
}

/**
 * 比照 GP：只改選到那顆音（該聲部）的時值，不新增音符。
 * op: "finer"（+）、"wider"（-）、"dot"（.）
 */
export function changeNoteDurationGP(g, tick, op, inst = null) {
  const barTicks = g.top * TICKS_PER_BEAT;
  const total = g.measures * barTicks;
  if (!(tick >= 0 && tick < total)) return { groove: g, changed: false, reason: "none" };
  const voice = g.split ? voiceOfInst(inst) || null : null;
  let drums = soundingDrumsAt(g, tick, voice);
  if (!drums.length && inst) drums = soundingDrumsAt(g, tick, null);
  if (!drums.length) return { groove: g, changed: false, reason: "rest" };
  const useInst = drums.includes(inst) ? inst : drums[0];
  const cur = currentNoteDuration(g, tick, useInst);
  const trip = tripletBeatAt(g, tick);
  const plain = trip ? [4, 8, 16, 24, 48, 96] : [3, 6, 12, 24, 48, 96];
  const dotted = [4.5, 9, 18, 36, 72].some((v) => Math.abs(v - cur) < 1e-6);
  let want = null;
  if (op === "dot") {
    if (trip) return { groove: g, changed: false, reason: "triplet", cur };
    want = dotted ? cur / 1.5 : cur * 1.5;
    if (want > 144) return { groove: g, changed: false, reason: "widest", cur };
  } else if (op === "finer") {
    if (dotted) want = cur / 1.5;
    else {
      const i = plain.findIndex((v) => Math.abs(v - cur) < 1e-6);
      if (i <= 0) return { groove: g, changed: false, reason: "finest", cur };
      want = plain[i - 1];
    }
  } else {
    if (dotted) {
      const nx = plain.find((v) => v > cur + 1e-6);
      if (!nx) return { groove: g, changed: false, reason: "widest", cur };
      want = nx;
    } else {
      const i = plain.findIndex((v) => Math.abs(v - cur) < 1e-6);
      if (i < 0) {
        const nx = plain.find((v) => v > cur + 1e-6);
        if (!nx) return { groove: g, changed: false, reason: "widest", cur };
        want = nx;
      } else {
        if (i >= plain.length - 1) return { groove: g, changed: false, reason: "widest", cur };
        want = plain[i + 1];
      }
    }
  }
  const next = cloneGroove(g);
  // 目標鼓件：該聲部在這個位置的所有鼓件一起改（同一個符桿的和弦）
  for (const k of drums) setExplicitDur(next, k, tick, want);
  // 需要更細的格子才能放下這顆音的起點：確保該拍分格包含此位置（起點本來就在格子上，不必改）
  return { groove: next, changed: true, cur, want, drums };
}

/** 休止：只清掉該聲部（Split 時） */
// 20261221R12：Enter 切換關閉時，大鼓與左腳踩鈸分開處理（both 只拿掉其中一個）。
export function deleteKickPartAtTick(g, tick, value) {
  const tpb = TICKS_PER_BEAT;
  const total = g.measures * g.top * tpb;
  const t = clampInt(tick, 0, total - 1, 0);
  const { map } = tickView(g);
  const idx = map[t];
  if (idx < 0) return { groove: g, changed: false };
  const cur = g.kick[idx];
  if (cur == null) return { groove: g, changed: false };
  let nv = null;
  if (value === "splash") nv = cur === "both" ? "normal" : cur === "splash" ? null : cur;
  else nv = cur === "both" ? "splash" : cur === "normal" ? null : cur;
  if (nv === cur) return { groove: g, changed: false };
  const next = cloneGroove(g);
  next.kick[idx] = nv;
  return { groove: next, changed: true };
}

export function restNoteGP(g, startTick, lenTicks, inst = null) {
  if (!g.split || !inst) return restSpan(g, startTick, lenTicks);
  const voice = voiceOfInst(inst);
  const tpb = TICKS_PER_BEAT;
  const total = g.measures * g.top * tpb;
  const a = clampInt(startTick, 0, total - 1, 0);
  const len = Math.max(1, Math.min(total - a, Math.round(lenTicks) || 1));
  const { map } = tickView(g);
  const next = cloneGroove(g);
  let changed = false;
  for (let t = a; t < a + len; t++) {
    const idx = map[t];
    if (idx < 0) continue;
    for (const key of voiceKeysFor(voice)) {
      if (next[key][idx] != null) {
        next[key][idx] = null;
        changed = true;
      }
      if (next.noteDur && next.noteDur[key]) delete next.noteDur[key][t];
    }
  }
  return { groove: changed ? next : g, changed };
}

export function soundingAtTick(g, tick, inst = null) {
  const voice = g.split ? voiceOfInst(inst) : null;
  let drums = soundingDrumsAt(g, tick, voice);
  if (!drums.length && inst) drums = soundingDrumsAt(g, tick, null);
  return drums.length > 0;
}


// ---- 20261221R13：休止符也能選取並用 +／-／. 調整時值（比照 Guitar Pro） ----
function restKeyForVoice(voice) {
  return voice === "feet" ? "restfeet" : "rest";
}

function voiceTokenHidden(g, m, voice) {
  // 這個聲部在此小節是否整小節都是隱形休止符
  return false;
}

/** 列出某小節某聲部畫出來的事件（音符與休止符），tick 為小節內 24 格位置 */
export function voiceEventsInMeasure(g, m, voice) {
  const unit = abcUnitFor(g);
  const lay = layoutExplicitBar(g, m, unit, voice, { hasHands: true, hasFeet: true, split: !!g.split });
  return lay;
}

function restSegmentsInMeasure(g, m, voice) {
  // 依 layoutExplicitBar 同樣規則，算出休止符片段：[{ t, dur, onset }]
  const barTicks = g.top * TICKS_PER_BEAT;
  const barUnits = g.top * (4 / g.bottom) * 24;
  const scale = durScale(g);
  const npm = notesPerMeasureOf(g);
  const mStartIdx = m * npm;
  const tickOf = (i) => Math.round((i - mStartIdx) * scale);
  const tokens = [];
  for (let i = 0; i < npm; i++) tokens.push(abcToken(g, mStartIdx + i, voice, { hasHands: true, hasFeet: true, split: !!g.split }));
  const idxAtTick = new Map();
  for (let i = 0; i < npm; i++) idxAtTick.set(tickOf(mStartIdx + i), i);
  const onsets = [];
  for (let i = 0; i < npm; i++) if (!isRestToken(tokens[i])) onsets.push(i);
  const restKey = restKeyForVoice(voice);
  const restDurAt = (t) => explicitDurAt(g, restKey, m * barTicks + t);
  const events = [];
  const explicitLayout = measureHasExplicit(g, m, voice);
  for (let k = 0; k < onsets.length; k++) {
    const i = onsets[k];
    const t = tickOf(mStartIdx + i);
    let dur;
    const explicit = voiceExplicitDur(g, m * barTicks + t, voice);
    if (explicitLayout && explicit) dur = explicit;
    else {
      const beatEnd = (Math.floor(t / TICKS_PER_BEAT) + 1) * TICKS_PER_BEAT;
      let next = beatEnd;
      if (k + 1 < onsets.length) {
        const nt = tickOf(mStartIdx + onsets[k + 1]);
        if (nt < beatEnd) next = nt;
      }
      dur = next - t;
    }
    events.push({ t, dur });
  }
  const segs = [];
  const gap = (from, to) => {
    let cur = from;
    let guard = 0;
    while (cur < to && guard++ < 200) {
      const ex = restDurAt(cur);
      if (ex) { segs.push({ t: cur, dur: ex }); cur += ex; continue; }
      let nxt = to;
      for (let t = cur + 1; t < to; t++) {
        const i = idxAtTick.get(t);
        if (restDurAt(t) || (explicitLayout && i != null && tokenPrefix(tokens[i]))) { nxt = t; break; }
      }
      if (!explicitLayout) {
        // 非明確排版：整段依 restPiecesForUnits 或原本規則切；近似用 restPiecesForUnits
        for (const piece of restPiecesForUnits(nxt - cur)) { segs.push({ t: cur, dur: piece }); cur += piece; }
      } else {
        for (const piece of restPiecesForUnits(nxt - cur)) { segs.push({ t: cur, dur: piece }); cur += piece; }
      }
    }
  };
  let pos = 0;
  for (const ev of events) {
    if (ev.t > pos) gap(pos, ev.t);
    pos = Math.max(pos, ev.t + ev.dur);
  }
  if (pos < barUnits) gap(pos, barUnits);
  return segs;
}

/** 找出 tick 所在（或起點）的休止符片段；回傳 { start, dur, voice } 或 null */
export function restSegmentAt(g, tick, voice = null) {
  const barTicks = g.top * TICKS_PER_BEAT;
  const m = Math.floor(tick / barTicks);
  const t = tick - m * barTicks;
  const voices = voice ? [voice] : g.split ? ["hands", "feet"] : ["all"];
  for (const v of voices) {
    const segs = restSegmentsInMeasure(g, m, v);
    let hit = segs.find((s) => Math.abs(s.t - t) < 1e-6) || segs.find((s) => t > s.t && t < s.t + s.dur);
    if (hit) return { start: m * barTicks + hit.t, dur: hit.dur, voice: v };
  }
  return null;
}

export function changeRestDurationGP(g, tick, op, voice = null) {
  const seg = restSegmentAt(g, tick, voice);
  if (!seg) return { groove: g, changed: false, reason: "none" };
  const cur = seg.dur;
  const trip = tripletBeatAt(g, seg.start);
  const plain = trip ? [4, 8, 16, 24, 48, 96] : [3, 6, 12, 24, 48, 96];
  const dotted = [4.5, 9, 18, 36, 72].some((v) => Math.abs(v - cur) < 1e-6);
  let want = null;
  if (op === "dot") {
    if (trip) return { groove: g, changed: false, reason: "triplet", cur };
    want = dotted ? cur / 1.5 : cur * 1.5;
  } else if (op === "finer") {
    if (dotted) want = cur / 1.5;
    else {
      const i = plain.findIndex((v) => Math.abs(v - cur) < 1e-6);
      if (i < 0) { const pv = [...plain].reverse().find((v) => v < cur - 1e-6); if (!pv) return { groove: g, changed: false, reason: "finest", cur }; want = pv; }
      else { if (i <= 0) return { groove: g, changed: false, reason: "finest", cur }; want = plain[i - 1]; }
    }
  } else {
    if (dotted) {
      const nx = plain.find((v) => v > cur + 1e-6);
      if (!nx) return { groove: g, changed: false, reason: "widest", cur };
      want = nx;
    } else {
      const i = plain.findIndex((v) => Math.abs(v - cur) < 1e-6);
      if (i < 0) { const nx = plain.find((v) => v > cur + 1e-6); if (!nx) return { groove: g, changed: false, reason: "widest", cur }; want = nx; }
      else { if (i >= plain.length - 1) return { groove: g, changed: false, reason: "widest", cur }; want = plain[i + 1]; }
    }
  }
  const next = cloneGroove(g);
  const key = restKeyForVoice(seg.voice);
  // 這個休止符原本涵蓋的範圍內，其他明確休止符起點清掉，避免殘留
  const m0 = seg.start;
  if (next.noteDur && next.noteDur[key]) {
    for (const t of Object.keys(next.noteDur[key]).map(Number)) if (t > m0 && t < m0 + Math.max(cur, want)) delete next.noteDur[key][t];
  }
  setExplicitDur(next, key, seg.start, want);
  // 縮短後空出的位置若剛好落在原本範圍內，保持自動休止符；若縮短後的位置不在格子上，也允許（tick 以 24 格計）
  return { groove: next, changed: true, cur, want, start: seg.start, voice: seg.voice };
}

// ---- 20261222R15：輸入音符時沿用「最近使用的時值」 ----
/**
 * 在 tick 位置剛輸入的鼓點，套用指定時值（units：四分＝24）。
 * - 該聲部在這個位置原本已經有音（例如同一格再加另一個鼓件）時不改時值。
 * - 時值不會超過下一個同聲部音符的起點，也不會超過小節結尾；會縮短時回傳 shortened。
 * - 原本從這個位置開始的明確休止符時值會清掉，後面的空隙依原本規則補成休止符。
 */
export function applyInputDuration(g, tick, inst, units, { hadNoteBefore = false } = {}) {
  if (!g || !(units > 0)) return { groove: g, changed: false };
  const barTicks = g.top * TICKS_PER_BEAT;
  const total = g.measures * barTicks;
  const t = clampInt(tick, 0, total - 1, 0);
  if (hadNoteBefore) return { groove: g, changed: false, kept: true };
  const voice = g.split ? voiceOfInst(inst) || "hands" : "all";
  const m = Math.floor(t / barTicks);
  const mEnd = (m + 1) * barTicks;
  let limit = mEnd;
  for (const o of voiceOnsetsInMeasure(g, m, voice)) {
    const abs = m * barTicks + o;
    if (abs > t && abs < limit) limit = abs;
  }
  let want = units;
  let shortened = false;
  if (t + want > limit + 1e-6) {
    want = limit - t;
    shortened = true;
  }
  if (!(want > 0)) return { groove: g, changed: false };
  const next = cloneGroove(g);
  const drums = soundingDrumsAt(next, t, voice);
  const keys = drums.length ? drums : inst && DRUM_KEYS.includes(inst) ? [inst] : [];
  if (!keys.length) return { groove: g, changed: false };
  for (const k of keys) setExplicitDur(next, k, t, want);
  const rk = voice === "feet" ? "restfeet" : "rest";
  if (next.noteDur && next.noteDur[rk] && next.noteDur[rk][t] != null) delete next.noteDur[rk][t];
  if (!g.split && next.noteDur && next.noteDur.restfeet && next.noteDur.restfeet[t] != null) delete next.noteDur.restfeet[t];
  return { groove: next, changed: true, want, shortened, end: t + want };
}

/** 該聲部在 tick 位置是否已有音（輸入前判斷用） */
export function voiceSoundingAtTick(g, tick, inst = null) {
  const voice = g.split ? voiceOfInst(inst) || "hands" : "all";
  return soundingDrumsAt(g, tick, voice).length > 0;
}

/** 20261222R15：人聲對拍模式的拍點。inst 以 "vocal:" 開頭，播放時改用合成音色。 */
export function vocalHitsForGroove(g) {
  const npm = notesPerMeasureOf(g);
  const secondsPerQuarter = 60 / g.tempo;
  const hits = [];
  const arr = g.vocalBeats || [];
  for (let i = 0; i < g.hh.length; i++) {
    if (hasBeatDivs(g) && !isVisibleIndex(g, i)) continue;
    if (!arr[i]) continue;
    hits.push({ time: slotTimeQuarters(g, i) * secondsPerQuarter, inst: "vocal:beat", vel: 110, vocal: true });
  }
  return hits;
}
