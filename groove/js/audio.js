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
const DRUM_VOL_KEY = "drumgrid-drum-vol";
const EXTRA_VOICES = ["hatHalf", "hatAccent", "hatClose", "vox1", "vox2", "vox3", "vox4", "vox5", "vox6", "vox7", "voxe", "voxand", "voxa"];

function createKit() {
  let ctx = null;
  let master = null;
  let wetGain = null;
  let current = rememberedKit();
  const buffers = {};
  const pending = {};
  let statusFn = () => {};

  // ---- 空間感＋真人化（2026-12-13 測試版）----
  // fx.enabled=false 就是原版（乾聲、零微差），true 是空間＋真人化。
  // reverb/humanize 都是 0..1：reverb 控制殘響濕聲比例；humanize 控制微差幅度
  // （1 = 音量 ±1.5 dB、時間 ±4 ms，滑桿往左等比例縮小）。
  const fx = { enabled: true, reverb: 0.3, humanize: 1 };
  let mp3SyncActive = false;
  // 鼓聲音量（0..1，與 MP3 音樂音量分開調，存在本機，下次打開沿用）。
  let drumVolume = rememberedDrumVolume();
  const effectiveMaster = () => MASTER_GAIN * drumVolume;

  // 教室空間殘響：合成 impulse（雙聲道噪聲指數衰減，約 1.7 秒），不用外部檔案。
  function makeRoomImpulse(context) {
    const rate = context.sampleRate;
    const len = Math.floor(rate * 1.7);
    const buf = context.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let smooth = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, 2.6);
        // 一階平滑讓高頻先消退，聽起來像房間而不是金屬罐。
        smooth = smooth * 0.62 + (Math.random() * 2 - 1) * 0.38;
        data[i] = smooth * env;
      }
    }
    return buf;
  }

  function applyFx() {
    if (!ctx || !wetGain) return;
    const target = fx.enabled ? fx.reverb * 0.9 : 0;
    wetGain.gain.setTargetAtTime(target, ctx.currentTime, 0.05);
  }

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = effectiveMaster();
      // 不再做整體壓縮（原本 2.4:1）。只留一個防爆音的保護：平常不動作，
      // 只有很多聲音同時疊到快破音（-1 dB 以上）時才擋一下。
      const guard = ctx.createDynamicsCompressor();
      guard.threshold.value = -1;
      guard.knee.value = 0;
      guard.ratio.value = 20;
      guard.attack.value = 0.001;
      guard.release.value = 0.08;
      // 乾聲直達；濕聲走 convolver（教室殘響）再匯回 guard 前。
      const dry = ctx.createGain();
      dry.gain.value = 1;
      master.connect(dry);
      dry.connect(guard);
      const convolver = ctx.createConvolver();
      convolver.buffer = makeRoomImpulse(ctx);
      const wetDarken = ctx.createBiquadFilter();
      wetDarken.type = "lowpass";
      wetDarken.frequency.value = 6200;
      wetGain = ctx.createGain();
      wetGain.gain.value = 0;
      master.connect(convolver);
      convolver.connect(wetDarken);
      wetDarken.connect(wetGain);
      wetGain.connect(guard);
      guard.connect(ctx.destination);
      applyFx();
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
    let response = cache ? await cache.match(url) : null;
    if (!response) {
      response = await fetch(url);
      if (!response.ok) throw new Error(`Missing drum sample ${kit}/${voice}`);
      if (cache) await cache.put(url, response.clone());
    }
    const raw = await response.arrayBuffer();
    return context.decodeAudioData(raw.slice(0));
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
    master.gain.setValueAtTime(effectiveMaster(), now);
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
    if (master) master.gain.setValueAtTime(effectiveMaster(), now + 0.03);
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

  function play(inst, vel = 100, when = 0, metronome = false) {
    const map = buffers[current];
    if (!map) return;
    unmute();
    let lead = 0;
    if (metronome && typeof inst === "string" && inst.startsWith("vox")) lead = (VOX_LEAD_MS[inst] || 0) / 1000;
    // 真人化微差：只套在鼓聲上，節拍器／人聲數拍維持精準。
    // 音量 ±1.5 dB、時間 ±4 ms（× fx.humanize 比例）；跟原曲 MP3 同步播放時
    // 時間微差縮到 1/5，避免鼓跟原曲對不齊。譜面高亮走 transport 的 slotTimes，
    // 不受這裡的微差影響。
    let humanGain = 1;
    let humanShift = 0;
    if (fx.enabled && fx.humanize > 0 && !metronome) {
      const db = (Math.random() * 2 - 1) * 1.5 * fx.humanize;
      humanGain = Math.pow(10, db / 20);
      const timeScale = mp3SyncActive ? 0.2 : 1;
      humanShift = (Math.random() * 2 - 1) * 0.004 * fx.humanize * timeScale;
    }
    // 提前發聲；若提早後早於現在，就在可行的最早時間播。
    const at = Math.max(ensure().currentTime, when - lead + humanShift);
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
    const peak = (metronome
      ? (inst === "clickSoft" ? 0.45 * amount : 0.42 + 0.58 * amount) * OTHER_MIX
      : SNARE_FAMILY.has(voice) ? 1 : OTHER_MIX) * humanGain;
    gain.gain.setValueAtTime(peak, at);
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
    silence,
    cancelFrom,
    load,
    select,
    setFx(partial) {
      if (!partial) return;
      if (typeof partial.enabled === "boolean") fx.enabled = partial.enabled;
      if (Number.isFinite(partial.reverb)) fx.reverb = Math.max(0, Math.min(1, partial.reverb));
      if (Number.isFinite(partial.humanize)) fx.humanize = Math.max(0, Math.min(1, partial.humanize));
      applyFx();
    },
    getFx() {
      return { ...fx };
    },
    setMp3Sync(value) {
      mp3SyncActive = Boolean(value);
    },
    setDrumVolume(value) {
      if (!Number.isFinite(value)) return;
      drumVolume = Math.max(0, Math.min(1, value));
      try {
        localStorage.setItem(DRUM_VOL_KEY, String(drumVolume));
      } catch {
        /* private mode */
      }
      if (ctx && master) master.gain.setTargetAtTime(effectiveMaster(), ctx.currentTime, 0.03);
    },
    getDrumVolume() {
      return drumVolume;
    },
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

function rememberedDrumVolume() {
  try {
    const raw = localStorage.getItem(DRUM_VOL_KEY);
    const saved = raw == null ? NaN : Number(raw);
    if (Number.isFinite(saved) && saved >= 0 && saved <= 1) return saved;
  } catch {
    /* ignore */
  }
  return 1;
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
  let retimeNow = null;
  // 下一圈會提前約 0.3 秒排進去；排進去到真正響起之間，正在響的還是上一圈。
  // 記住上一圈的起點／長度／高亮時間，frame 才能報出「現在真正響到哪」，
  // 框選循環的 MP3 對拍和格子高亮才不會提前跳。
  let prevLoop = null;

  function stop(cut = true) {
    playing = false;
    retimeNow = null;
    prevLoop = null;
    if (timer) clearInterval(timer);
    timer = null;
    if (cut && kit.silence) kit.silence();
    frame({ playing: false, slot: -1 });
  }

  async function start(buildLoop) {
    await kit.load(kit.current);
    const ctx = kit.ensure();
    if (timer) clearInterval(timer);
    playing = true;
    prevLoop = null;
    loopDur = 0;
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
      for (const hit of plan.hits) kit.play(hit.inst, hit.vel, scheduledUntil + hit.time, hit.metronome);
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
        if (at >= cut && at >= start) kit.play(hit.inst, hit.vel, at, hit.metronome);
      }
      scheduledUntil = start + Math.max(0.05, plan.duration);
    };

    pump();
    timer = setInterval(() => {
      if (!playing) return;
      const now = kit.context.currentTime;
      // 下一圈已排好但還沒響到時，正在響的是上一圈，位置和高亮都看上一圈。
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
    toggle(buildLoop) {
      if (playing) {
        stop();
        return Promise.resolve();
      }
      return start(buildLoop);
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
