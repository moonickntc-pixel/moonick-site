"use strict";
(() => {
const SAMPLE_MODULE_URL = "https://moonickmusic.com/groove/js/audio.js";
// Acoustic one-shot kits. Samples load per kit and stay cached.

const VOICES = [
  "kick",
  "snare",
  "snare-b",
  "snare-c",
  "snareAccent",
  "snareAccent-b",
  "snareAccent-c",
  "snareRim",
  "snareRim-b",
  "ghost",
  "ghost-b",
  "ghost-c",
  "xstick",
  "xstick-b",
  "xstick-c",
  "buzz",
  "hat",
  "hatOpen",
  "foot",
  "ride",
  "rideBell",
  "crash",
  "stack",
  "cow",
  "click",
  "tom1",
  "tom2",
  "tom3",
];

const LAYER_POOLS = {
  snare: ["snare", "snare-b", "snare-c"],
  snareAccent: ["snareAccent", "snareAccent-b", "snareAccent-c"],
  snareRim: ["snareRim", "snareRim-b"],
  ghost: ["ghost", "ghost-b", "ghost-c"],
  xstick: ["xstick", "xstick-b", "xstick-c"],
};

// 2026-12-04：每一下固定音量，力度只靠不同的錄音樣本（重音、Rim-shot、幽靈音各自是老師錄的那一下，
// 音量差已經做在檔案裡）。這裡只有「每種聲音固定的混音比例」，不隨力度變大變小。
// 小鼓家族（自然音色、沒有壓縮）維持 1；其他鼓與鈸統一降 4 dB，讓小鼓和大鼓的比例跟原本接近。
const SNARE_FAMILY = new Set([
  "snare", "snare-b", "snare-c",
  "snareAccent", "snareAccent-b", "snareAccent-c",
  "snareRim", "snareRim-b",
  "ghost", "ghost-b", "ghost-c",
  "xstick", "xstick-b", "xstick-c",
  "buzz",
]);
const OTHER_MIX = 0.63;
const MASTER_GAIN = 1.27;

const KITS = [
  { id: "xjiang", label: "小江老師錄音", recordedBuzz: true },
];

const KIT_KEY = "drumgrid-kit";
const EXTRA_VOICES = ["hatHalf", "hatAccent", "hatClose", "vox1", "vox2", "vox3", "vox4", "vox5", "vox6", "vox7", "voxe", "voxand", "voxa"];

function createKit() {
  let ctx = null;
  let master = null;
  let drumGain = null;
  let wetGain = null;
  let convolver = null;
  const sound = { enabled: false, reverb: 0.35, humanize: 0.5, drumVolume: 1 };
  let current = rememberedKit();
  const buffers = {};
  const pending = {};
  let statusFn = () => {};

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = MASTER_GAIN;
      // 不再做整體壓縮（原本 2.4:1）。只留一個防爆音的保護：平常不動作，
      // 只有很多聲音同時疊到快破音（-1 dB 以上）時才擋一下。
      const guard = ctx.createDynamicsCompressor();
      guard.threshold.value = -1;
      guard.knee.value = 0;
      guard.ratio.value = 20;
      guard.attack.value = 0.001;
      guard.release.value = 0.08;
      drumGain = ctx.createGain();
      drumGain.gain.value = sound.drumVolume;
      master.connect(drumGain);
      drumGain.connect(guard);
      // 空間感：1.7 秒左右的房間殘響（產生的脈衝響應，不用外部檔案）
      convolver = ctx.createConvolver();
      const len = Math.floor(ctx.sampleRate * 1.7);
      const ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
      }
      convolver.buffer = ir;
      wetGain = ctx.createGain();
      wetGain.gain.value = 0;
      master.connect(convolver);
      convolver.connect(wetGain);
      wetGain.connect(guard);
      guard.connect(ctx.destination);
    }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }

  function sampleUrl(kit, voice) {
    // 20261208c：老師人聲數拍（1、2、3、4、e、and、a）放在 samples/vox/。
    if (voice.startsWith("vox")) return new URL(`../samples/vox/${voice}.mp3?v=20261208c`, SAMPLE_MODULE_URL).href;
    // 20261208c：小鼓類（含交叉棒、buzz）走加亮樣本，其他鼓件仍用原錄音。
    const folder = kit === "xjiang" && SNARE_FAMILY.has(voice) ? "xjiang-bright" : kit;
    return new URL(`../samples/${folder}/${voice}.mp3?v=20261208c`, SAMPLE_MODULE_URL).href;
  }

  async function fetchBuffer(kit, voice) {
    const url = sampleUrl(kit, voice);
    const context = ensure();
    let cache = null;
    try {
      if ("caches" in window) cache = await caches.open("drumgrid-drums-v5");
    } catch {
      cache = null;
    }
    let fromCache = false;
    let response = null;
    try {
      response = cache ? await cache.match(url) : null;
      if (response) fromCache = true;
    } catch {
      response = null;
    }
    if (!response) {
      response = await fetch(url);
      if (!response.ok) throw new Error(`Missing drum sample ${kit}/${voice}`);
      if (cache) {
        try { await cache.put(url, response.clone()); } catch { /* ignore cache write error */ }
      }
    }
    try {
      const raw = await response.arrayBuffer();
      return await context.decodeAudioData(raw.slice(0));
    } catch (decodeErr) {
      if (!fromCache) throw decodeErr;
      // Stale/corrupt cache entry: re-fetch once
      const fresh = await fetch(url);
      if (!fresh.ok) throw new Error(`Missing drum sample ${kit}/${voice}`);
      if (cache) {
        try { await cache.put(url, fresh.clone()); } catch { /* ignore */ }
      }
      const raw2 = await fresh.arrayBuffer();
      return await context.decodeAudioData(raw2.slice(0));
    }
  }

  function load(id) {
    const kit = KITS.some((item) => item.id === id) ? id : "xjiang";
    if (buffers[kit]) return Promise.resolve(buffers[kit]);
    if (pending[kit]) return pending[kit];
    statusFn("loading", kit);
    const required = VOICES.map(async (voice) => [voice, await fetchBuffer(kit, voice)]);
    const optional = EXTRA_VOICES.map(async (voice) => {
      try {
        return [voice, await fetchBuffer(kit, voice)];
      } catch {
        return [voice, null];
      }
    });
    pending[kit] = Promise.all([...required, ...optional])
      .then((pairs) => {
        buffers[kit] = Object.fromEntries(pairs.filter(([, buffer]) => buffer));
        if (current === kit) statusFn("ready", kit);
        return buffers[kit];
      })
      .catch((error) => {
        delete pending[kit];
        statusFn("error", kit);
        throw error;
      });
    return pending[kit];
  }

  function select(id) {
    const kit = KITS.some((item) => item.id === id) ? id : "xjiang";
    current = kit;
    try {
      localStorage.setItem(KIT_KEY, kit);
    } catch {
      /* private mode */
    }
    return load(kit);
  }

  const roundRobin = {};

  function voiceFor(inst, vel, map = {}) {
    if (inst === "snare") {
      if (vel < 55) return "ghost";
      if (vel >= 126) return "snareRim";
      if (vel >= 108) return "snareAccent";
      return "snare";
    }
    if (inst === "clickSoft") return "click";
    if (inst.startsWith("vox")) return map[inst] ? inst : "click";
    if (inst === "hatHalf") return map.hatHalf ? "hatHalf" : "hatOpen";
    if (inst === "hatAccent") return map.hatAccent ? "hatAccent" : "hat";
    if (inst === "hatClose") return map.hatClose ? "hatClose" : "hat";
    if (inst === "buzz") return map.buzz ? "buzz" : "snare";
    if (inst === "buzzBounce") return "ghost";
    if (LAYER_POOLS[inst] || VOICES.includes(inst) || map[inst]) return inst;
    return "snare";
  }

  function pickSample(map, name) {
    const pool = (LAYER_POOLS[name] || [name]).filter((id) => map[id]);
    const choices = pool.length ? pool : [name];
    const index = roundRobin[name] || 0;
    roundRobin[name] = index + 1;
    return choices[index % choices.length];
  }

  const active = new Set();
  // Open and half-open hats ring; a later closed hat, pedal, accent,
  // close-after-open, or any other hat hit must choke them quickly.
  const OPEN_HAT_VOICES = new Set(["hatOpen", "hatHalf"]);
  const HAT_CHOKE_VOICES = new Set(["hat", "hatOpen", "hatHalf", "hatAccent", "hatClose", "foot"]);
  const HAT_CHOKE_FADE = 0.02;
  const openHats = new Set();

  function chokeOpenHats(at) {
    const until = at + HAT_CHOKE_FADE;
    for (const item of [...openHats]) {
      try {
        const g = item.gain.gain;
        g.cancelScheduledValues(at);
        g.setValueAtTime(item.peak, at);
        g.linearRampToValueAtTime(0, until);
        item.src.stop(until);
      } catch {
        /* already stopped */
      }
      openHats.delete(item);
    }
  }

  function unmute() {
    if (!ctx || !master) return;
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(MASTER_GAIN, now);
  }

  function silence() {
    if (!ctx) {
      active.clear();
      openHats.clear();
      return;
    }
    const now = ctx.currentTime;
    if (master) {
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(0, now);
    }
    for (const src of active) {
      try {
        src.stop(now);
      } catch {
        /* already ended */
      }
    }
    active.clear();
    openHats.clear();
    if (master) master.gain.setValueAtTime(MASTER_GAIN, now + 0.03);
  }

  // v10（20261208c）：人聲數拍的「提前量」（毫秒）。
  // six、seven 開頭的 s 氣音較長，母音（聽感上的拍點）比較晚，所以提早發聲，讓母音落在拍點上。
  // 數值＝從檔案開頭到母音起點的時間；之後要微調只改這張表。只影響人聲，原本的 click 不動。
  const VOX_LEAD_MS = {
    vox1: 5,
    vox2: 95,
    vox3: 50,
    vox4: 50,
    vox5: 50,
    vox6: 135,
    vox7: 195,
    voxe: 5,
    voxand: 15,
    voxa: 5,
  };

  let lastRecordedBuzzAt = null;


  // 20261223b：Vocal 模式獨立旋律拍點音色（Web Audio 合成，跟節拍器完全分離）
  // 預設鋼琴單音（piano），另有合成人聲啊（ah）、清亮鐘琴（bell）、拍手（clap）、靜音（mute）。
  // 20261223g：freqHz > 0 時鋼琴／人聲啊／鐘琴改用該頻率（簡譜旋律）；durSec 為到下一個拍點的秒數，讓旋律自然延音。
  function playVocalBeat(kind, when = 0, freqHz = 0, durSec = 0) {
    if (kind === "mute") return;
    const mode = (kind === "ah" || kind === "bell" || kind === "clap" || kind === "piano") ? kind : "piano";
    ensure();
    unmute();
    const at = Math.max(ctx.currentTime, when || 0);
    const melodic = Number(freqHz) > 0 && Number.isFinite(Number(freqHz));
    const hold = Number(durSec) > 0 && Number.isFinite(Number(durSec)) ? Math.min(1.2, Number(durSec)) : 0;
    const out = ctx.createGain();
    out.connect(master);
    const track = (node, stopAt) => {
      node.startAt = at;
      active.add(node);
      node.onended = () => active.delete(node);
      node.start(at);
      node.stop(stopAt);
    };
    if (mode === "clap") {
      const len = Math.floor(ctx.sampleRate * 0.22);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 1400;
      bp.Q.value = 0.9;
      const g = ctx.createGain();
      const bursts = [0, 0.011, 0.022];
      g.gain.setValueAtTime(0.0001, at);
      for (const b of bursts) {
        g.gain.setValueAtTime(0.0001, at + b);
        g.gain.exponentialRampToValueAtTime(0.92, at + b + 0.002);
        g.gain.exponentialRampToValueAtTime(0.08, at + b + 0.009);
      }
      g.gain.exponentialRampToValueAtTime(0.58, at + 0.034);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
      src.connect(bp);
      bp.connect(g);
      g.connect(out);
      track(src, at + 0.22);
    } else if (mode === "ah") {
      // 合成人聲（啊）：鋸齒波＋三角波經三組母音「啊」共振峰帶通濾波（F1=730 / F2=1090 / F3=2440 Hz）
      const f0 = melodic ? Number(freqHz) : 440;
      const dur = hold ? Math.max(0.3, Math.min(1.2, hold * 0.95)) : 0.38;
      const srcMix = ctx.createGain();
      srcMix.gain.setValueAtTime(0.0001, at);
      srcMix.gain.exponentialRampToValueAtTime(0.95, at + 0.018);
      srcMix.gain.setValueAtTime(0.85, at + Math.min(0.14, dur * 0.4));
      srcMix.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      const o1 = ctx.createOscillator();
      o1.type = "sawtooth";
      o1.frequency.setValueAtTime(f0, at);
      const g1 = ctx.createGain();
      g1.gain.value = 0.55;
      o1.connect(g1);
      g1.connect(srcMix);
      const o2 = ctx.createOscillator();
      o2.type = "triangle";
      o2.frequency.setValueAtTime(f0 * 2, at);
      const g2 = ctx.createGain();
      g2.gain.value = 0.18;
      o2.connect(g2);
      g2.connect(srcMix);
      [[730, 5.0, 1.0], [1090, 7.0, 0.75], [2440, 9.0, 0.3]].forEach(([freq, q, lvl]) => {
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.setValueAtTime(freq, at);
        bp.Q.setValueAtTime(q, at);
        const fg = ctx.createGain();
        fg.gain.value = lvl * 1.6;
        srcMix.connect(bp);
        bp.connect(fg);
        fg.connect(out);
      });
      track(o1, at + dur + 0.04);
      track(o2, at + dur + 0.04);
    } else if (mode === "bell") {
      // 清亮鐘琴（C6 = 1046.5 Hz）：清脆明亮、自然長尾音
      let f0 = 1046.5;
      if (melodic) { f0 = Number(freqHz); while (f0 < 523) f0 *= 2; }
      const dur = hold ? Math.max(0.45, Math.min(1.2, hold * 1.05)) : 0.58;
      [[1, 0.55, "sine", 1.0], [2, 0.28, "sine", 0.72], [3.01, 0.14, "sine", 0.45], [4.18, 0.08, "sine", 0.28]].forEach(([mult, amp, type, decayMul]) => {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(f0 * mult, at);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(amp, at + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, at + dur * decayMul);
        o.connect(g);
        g.connect(out);
        track(o, at + dur * decayMul + 0.04);
      });
    } else {
      // 鋼琴單音（預設，C5 = 523.25 Hz）：清亮有明顯音高與自然延音，與短促節拍器完全區隔
      const f0 = melodic ? Number(freqHz) : 523.25;
      const dur = hold ? Math.max(0.4, Math.min(1.2, hold * 1.05)) : 0.68;
      [
        [1, 0.62, "triangle", 1.0],
        [2, 0.34, "sine", 0.76],
        [3, 0.16, "sine", 0.55],
        [4, 0.09, "sine", 0.38],
        [5, 0.04, "sine", 0.25],
      ].forEach(([h, amp, type, decayMul]) => {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(f0 * h, at);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(amp, at + 0.004);
        g.gain.exponentialRampToValueAtTime(amp * 0.45, at + 0.09);
        g.gain.exponentialRampToValueAtTime(0.0001, at + dur * decayMul);
        o.connect(g);
        g.connect(out);
        track(o, at + dur * decayMul + 0.04);
      });
    }
  }

  // 人聲模式拍點音色：鋼琴／木魚用合成聲（不用另外載樣本），第一拍音高一點分強弱。
  function playSynth(inst, vel, when) {
    const context = ensure();
    const at = Math.max(context.currentTime, when || context.currentTime);
    const accent = inst.endsWith("Accent");
    const amount = Math.max(0.15, Math.min(1, vel / 127));
    const gain = context.createGain();
    gain.connect(master);
    const oscs = [];
    if (inst.startsWith("piano")) {
      const base = accent ? 880 : 659.25;
      const peak = 0.5 * amount;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(peak, at + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.45);
      [[1, 1, "triangle"], [2, 0.45, "sine"], [3, 0.18, "sine"], [4, 0.07, "sine"]].forEach(([mult, level, type]) => {
        const osc = context.createOscillator();
        osc.type = type;
        osc.frequency.setValueAtTime(base * mult, at);
        const og = context.createGain();
        og.gain.value = level;
        osc.connect(og);
        og.connect(gain);
        oscs.push(osc);
      });
    } else {
      // 木魚：短促的木頭敲擊，音高快速下滑。
      const base = accent ? 1244 : 932;
      const peak = 0.65 * amount;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(peak, at + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.09);
      [[1, 1], [2.76, 0.35]].forEach(([mult, level]) => {
        const osc = context.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(base * mult, at);
        osc.frequency.exponentialRampToValueAtTime(base * mult * 0.82, at + 0.07);
        const og = context.createGain();
        og.gain.value = level;
        osc.connect(og);
        og.connect(gain);
        oscs.push(osc);
      });
    }
    const dur = inst.startsWith("piano") ? 0.5 : 0.12;
    for (const osc of oscs) {
      osc.start(at);
      osc.stop(at + dur);
      osc.startAt = at;
      active.add(osc);
      osc.onended = () => active.delete(osc);
    }
  }

  function play(inst, vel = 100, when = 0, metronome = false) {
    if (typeof inst === "string" && (inst.startsWith("piano") || inst.startsWith("wood"))) {
      unmute();
      playSynth(inst, vel, when);
      return;
    }
    const map = buffers[current];
    if (!map) return;
    unmute();
    let lead = 0;
    if (metronome && typeof inst === "string" && inst.startsWith("vox")) lead = (VOX_LEAD_MS[inst] || 0) / 1000;
    // 提前發聲；若提早後早於現在，就在可行的最早時間播。
    let at = Math.max(ensure().currentTime, when - lead);
    if (sound.enabled && !metronome && sound.humanize > 0) {
      at = Math.max(ensure().currentTime, at + (Math.random() * 2 - 1) * 0.004 * sound.humanize);
    }
    const meta = KITS.find((item) => item.id === current) || {};
    if (inst === "buzzBounce" && meta.recordedBuzz && map.buzz) {
      // The model still emits the 7-bounce ghost pattern; play the recorded
      // roll once and ignore the following bounces in the same stroke.
      if (lastRecordedBuzzAt != null && Math.abs(at - lastRecordedBuzzAt) < 0.15) return;
      lastRecordedBuzzAt = at;
      inst = "buzz";
    }
    const voice = pickSample(map, voiceFor(inst, vel, map));
    const buffer = map[voice];
    if (!buffer) return;
    if (HAT_CHOKE_VOICES.has(voice) || HAT_CHOKE_VOICES.has(inst)) chokeOpenHats(at);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    // 鼓的每一下固定音量；只有節拍器的強弱拍還用不同音量。
    const amount = Math.max(0.05, Math.min(1, vel / 127));
    const peak = metronome
      ? (inst === "clickSoft" ? 0.45 * amount : 0.42 + 0.58 * amount) * OTHER_MIX
      : SNARE_FAMILY.has(voice) ? 1 : OTHER_MIX;
    const humanGain = sound.enabled && !metronome && sound.humanize > 0
      ? Math.pow(10, ((Math.random() * 2 - 1) * 1.5 * sound.humanize) / 20) : 1;
    gain.gain.setValueAtTime(peak * humanGain, at);
    src.connect(gain);
    gain.connect(master);
    src.start(at);
    src.startAt = at;
    active.add(src);
    const openItem = OPEN_HAT_VOICES.has(voice) ? { src, gain, peak, startAt: at } : null;
    if (openItem) openHats.add(openItem);
    src.onended = () => {
      active.delete(src);
      if (openItem) openHats.delete(openItem);
    };
  }

  // Drop hits scheduled at or after a time, so a tempo change can
  // re-plan the rest of the loop without cutting notes already sounding.
  function cancelFrom(time) {
    for (const src of active) {
      if (src.startAt == null || src.startAt < time) continue;
      try {
        src.stop();
      } catch {
        /* already ended */
      }
      active.delete(src);
    }
    for (const item of [...openHats]) {
      if (item.startAt == null || item.startAt < time) continue;
      openHats.delete(item);
    }
  }

  return {
    ensure,
    play,
    playVocalBeat,
    setSound(next) {
      Object.assign(sound, next || {});
      if (wetGain) wetGain.gain.value = sound.enabled ? sound.reverb * 0.5 : 0;
      if (drumGain) drumGain.gain.value = sound.drumVolume;
    },
    get sound() { return { ...sound }; },
    silence,
    cancelFrom,
    load,
    select,
    onStatus(fn) {
      statusFn = fn;
    },
    has(id) {
      return Boolean(buffers[id]);
    },
    get current() {
      return current;
    },
    get context() {
      return ctx;
    },
  };
}

function rememberedKit() {
  try {
    const saved = localStorage.getItem(KIT_KEY);
    if (KITS.some((item) => item.id === saved)) return saved;
  } catch {
    /* ignore */
  }
  return "xjiang";
}

function createTransport(kit) {
  let timer = null;
  let playing = false;
  let loop = true;
  let frame = () => {};
  let loopStart = 0;
  let loopDur = 0;
  let countIn = 0;
  let slotTimes = [];
  // 下一圈會提前約 0.3 秒排進去；排進去到真正響起之間，正在響的還是上一圈。
  // 記住上一圈起點／長度／高亮時間，frame 才報得出現在真正響到哪，
  // 框選循環的 MP3 對拍和格子高亮才不會提前跳。
  let prevLoop = null;
  let retimeNow = null;

  function stop(cut = true) {
    playing = false;
    prevLoop = null;
    loopDur = 0;
    retimeNow = null;
    if (timer) clearInterval(timer);
    timer = null;
    if (cut && kit.silence) kit.silence();
    frame({ playing: false, slot: -1 });
  }

  async function start(buildLoop, { skipLoad = false } = {}) {
    if (!skipLoad) await kit.load(kit.current);
    const ctx = kit.ensure();
    if (ctx && ctx.state === "suspended") {
      try { await ctx.resume(); } catch { /* ignore */ }
    }
    if (timer) clearInterval(timer);
    playing = true;
    prevLoop = null;
    let scheduledUntil = ctx.currentTime + 0.05;
    let first = true;
    const speedStarted = ctx.currentTime;

    const pump = () => {
      if (!playing) return;
      const now = ctx.currentTime;
      if (!first && now + 0.3 < scheduledUntil) return;
      if (!first && !loop) {
        if (now >= scheduledUntil - 0.04) stop(false);
        return;
      }
      // Time from play to where this loop starts, so auto speed up steps
      // land on loop starts.
      const plan = buildLoop({
        first,
        elapsed: Math.max(now, scheduledUntil) - speedStarted,
      });
      if (!first || loopDur) {
        prevLoop = { start: loopStart, dur: loopDur, countIn, slotTimes };
      }
      first = false;
      loopStart = scheduledUntil;
      loopDur = plan.duration;
      countIn = plan.countIn || 0;
      slotTimes = plan.slotTimes || [];
      for (const hit of plan.hits) {
        if (hit.vocalBeat) kit.playVocalBeat(hit.vocalBeat, scheduledUntil + hit.time, hit.freq || 0, hit.dur || 0);
        else kit.play(hit.inst, hit.vel, scheduledUntil + hit.time, hit.metronome);
      }
      scheduledUntil += Math.max(0.05, plan.duration);
    };

    retimeNow = () => {
      if (!playing || !loopDur) return;
      const now = ctx.currentTime;
      const cut = now + 0.03;
      const pos = now - loopStart;
      // Where we are in the loop, as a share of it. Everything in a plan scales
      // with the tempo, so the same share is the same spot in the music.
      const share = pos > 0 ? Math.min(0.999999, pos / loopDur) : 0;
      const plan = buildLoop({
        first: false,
        retime: true,
        countIn: countIn > 0,
        elapsed: Math.max(0, now - speedStarted),
      });
      // If the next loop is already queued, the old loop's last few notes
      // stay as they are and the new tempo starts with the queued loop.
      const start = pos > 0 ? now - share * plan.duration : loopStart;
      kit.cancelFrom(Math.max(cut, pos > 0 ? cut : loopStart));
      prevLoop = null;
      loopStart = start;
      loopDur = plan.duration;
      countIn = plan.countIn || 0;
      slotTimes = plan.slotTimes || [];
      for (const hit of plan.hits) {
        const at = start + hit.time;
        if (at >= cut && at >= start) {
          if (hit.vocalBeat) kit.playVocalBeat(hit.vocalBeat, at, hit.freq || 0, hit.dur || 0);
          else kit.play(hit.inst, hit.vel, at, hit.metronome);
        }
      }
      scheduledUntil = start + Math.max(0.05, plan.duration);
    };

    try {
      pump();
    } catch (err) {
      stop(false);
      throw err;
    }
    timer = setInterval(() => {
      if (!playing) return;
      const now = kit.context.currentTime;
      const sounding = prevLoop && now < loopStart ? prevLoop : { start: loopStart, dur: loopDur, countIn, slotTimes };
      const local = now - sounding.start;
      let slot = -1;
      if (local >= sounding.countIn) {
        for (let i = sounding.slotTimes.length - 1; i >= 0; i--) {
          if (local >= sounding.slotTimes[i] - 0.02) {
            slot = i;
            break;
          }
        }
      }
      frame({ playing: true, slot, local, countIn: sounding.countIn, loopDur: sounding.dur });
      pump();
    }, 40);
  }

  return {
    start,
    stop,
    // Apply a new tempo (or swing) right away instead of at the next loop.
    retime() {
      if (playing && retimeNow) retimeNow();
    },
    toggle(buildLoop, opts) {
      if (playing) {
        stop();
        return Promise.resolve();
      }
      return start(buildLoop, opts);
    },
    get playing() {
      return playing;
    },
    get looping() {
      return loop;
    },
    set looping(value) {
      loop = value;
    },
    onFrame(fn) {
      frame = fn;
    },
  };
}

window.createKit = createKit;
window.createTransport = createTransport;
window.rememberedKit = rememberedKit;
window.KITS = KITS;
})();
