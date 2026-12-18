"use strict";
// MusicXML / MXL / MIDI 匯入（2026-12-13 新增）：
// 老師在 Guitar Pro 打好譜，匯出 MusicXML（休止符、拍號、速度都寫在譜裡）或 MIDI（備用），
// 拉進工具就還原成格子＋五線譜，不用在官網工具再 key 一次。
// 解析結果是「整首歌的小節陣列」，套用時再依老師選的小節範圍切出一段（工具上限 32 小節）。
window.DrumImport = (() => {
  const TICKS = 24; // 每拍內部解析度（和 model.js 的 TICKS_PER_BEAT 相同）

  // ---- GM 鼓件編號 → 工具的格子 ----
  // foot 是踩鈸腳踩：放進 kick 排，和大鼓同格時合併成 both。
  const GM_MAP = {
    35: ["kick", "normal"], 36: ["kick", "normal"],
    37: ["snare", "xstick"],
    38: ["snare", "normal"], 40: ["snare", "normal"], 39: ["snare", "normal"],
    42: ["hh", "normal"],
    44: ["foot", "splash"],
    46: ["hh", "open"],
    49: ["hh", "crash"], 57: ["hh", "crash"], 55: ["hh", "crash"],
    52: ["hh", "stacker"],
    51: ["hh", "ride"], 59: ["hh", "ride"],
    53: ["hh", "ride_bell"],
    56: ["hh", "cow_bell"],
    54: ["hh", "click"], 76: ["hh", "click"], 77: ["hh", "click"],
    50: ["tom1", "normal"], 48: ["tom1", "normal"],
    47: ["tom2", "normal"], 45: ["tom2", "normal"],
    43: ["tom3", "normal"], 41: ["tom3", "normal"],
  };

  // 沒有 instrument 對照時，用五線譜上的位置（display-step / octave）猜鼓件，和工具譜面位置一致。
  // B4／G4 是 Guitar Pro 的中通鼓／低通鼓位置（2026-12-13 用 Whiplash 實檔驗證補上）。
  const DISPLAY_MAP = {
    "F4": 36, "D4": 44, "A4": 43, "C5": 38, "D5": 47, "E5": 50,
    "F5": 51, "G5": 42, "A5": 49, "B5": 56, "B4": 47, "G4": 43,
  };

  function childText(el, tag) {
    if (!el) return null;
    const n = el.getElementsByTagName(tag)[0];
    return n ? (n.textContent || "").trim() : null;
  }
  function childInt(el, tag, fallback) {
    const t = childText(el, tag);
    const n = t == null ? NaN : parseInt(t, 10);
    return Number.isFinite(n) ? n : fallback;
  }

  // ---------- MusicXML ----------
  function parseMusicXMLText(text) {
    const doc = new DOMParser().parseFromString(text, "text/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("這個檔案不是有效的 MusicXML");
    const root = doc.documentElement;
    if (!root || root.tagName !== "score-partwise") throw new Error("只支援 MusicXML 譜面檔（score-partwise）");

    const title =
      childText(doc.getElementsByTagName("work")[0], "work-title") ||
      childText(doc, "movement-title") ||
      "";

    // part-list：instrument id → { gm, channel, name }
    const instById = {};
    let nameById = {};
    for (const sp of doc.getElementsByTagName("score-part")) {
      for (const si of sp.getElementsByTagName("score-instrument")) {
        if (si.id) nameById[si.id] = childText(si, "instrument-name") || "";
      }
      for (const mi of sp.getElementsByTagName("midi-instrument")) {
        if (!mi.id) continue;
        instById[mi.id] = {
          gm: childInt(mi, "midi-unpitched", null),
          channel: childInt(mi, "midi-channel", null),
          name: nameById[mi.id] || "",
        };
      }
    }

    const parts = [...doc.getElementsByTagName("part")];
    if (!parts.length) throw new Error("MusicXML 裡沒有 part");

    // 挑鼓的 part：有 unpitched 音符、或樂器走第 10 軌、或名字像鼓組的優先。
    let best = null;
    for (const part of parts) {
      let score = 0;
      const notes = part.getElementsByTagName("note");
      for (const n of notes) if (n.getElementsByTagName("unpitched").length) score += 2;
      for (const id of Object.keys(instById)) {
        const info = instById[id];
        if (info.channel === 10) score += 50;
        if (/drum|percussion|kit/i.test(info.name)) score += 20;
      }
      if (!best || score > best.score) best = { part, score };
    }

    const warnings = [];
    let top = 4, bottom = 4, tempo = null, divisions = 96;
    let sigSeen = false, tempoSeen = false;
    const measures = [];
    const sticksByMeasure = [];

    const measureEls = [...best.part.children].filter((el) => el.tagName === "measure");
    measureEls.forEach((mel, mi) => {
      let cursor = 0; // 單位：divisions
      let lastOnset = 0;
      const notes = [];
      const sticks = []; // 2026-12-18M 第20條：手法 R／L（{beat, tick, stick}）
      const dirPos = (d) => {
        // direction 的位置：目前游標，若有 <offset> 再加上（單位同 divisions）
        const off = childInt(d, "offset", 0);
        return cursor + (off || 0);
      };
      const beatDurQ = () => 4 / bottom; // 一拍 = 幾分音符（以四分音符為 1）
      const posOf = (onsetDiv) => {
        const posQ = onsetDiv / divisions;
        let beat = Math.floor(posQ / beatDurQ() + 1e-6);
        let tick = Math.round((posQ / beatDurQ() - beat) * TICKS);
        if (tick >= TICKS) { tick -= TICKS; beat += 1; }
        return { beat, tick };
      };
      const pushNote = (gm, onsetDiv) => {
        if (gm == null) return;
        const { beat, tick } = posOf(onsetDiv);
        if (beat >= top) { warnings.push(`第 ${mi + 1} 小節有音符超出小節，已略過`); return; }
        notes.push({ beat, tick, gm });
      };
      for (const el of mel.children) {
        if (el.tagName === "attributes") {
          const d = childInt(el, "divisions", null);
          if (d) divisions = d;
          const time = el.getElementsByTagName("time")[0];
          if (time) {
            const t = childInt(time, "beats", top);
            const b = childInt(time, "beat-type", bottom);
            if (!sigSeen) { top = t; bottom = b; sigSeen = true; }
            else if (t !== top || b !== bottom) warnings.push(`第 ${mi + 1} 小節拍號不同（${t}/${b}），工具整首用 ${top}/${bottom}，該小節可能對不齊`);
          }
        } else if (el.tagName === "direction") {
          const sound = el.getElementsByTagName("sound")[0];
          const tv = sound && sound.getAttribute("tempo") ? Number(sound.getAttribute("tempo")) : NaN;
          if (Number.isFinite(tv) && tv > 0 && !tempoSeen) { tempo = Math.round(tv); tempoSeen = true; }
          const metro = el.getElementsByTagName("metronome")[0];
          if (metro && !tempoSeen) {
            const per = childInt(metro, "per-minute", null);
            if (per) { tempo = Math.round(per); tempoSeen = true; }
          }
          // 2026-12-18M 第20條：Guitar Pro 把手法寫成 <direction><direction-type><words>R</words>，
          // 放在它所屬音符的位置。全形「Ｒ」「Ｌ」也當成 R／L。只認單獨的 R、L、R/L，其他文字不處理。
          for (const w of el.getElementsByTagName("words")) {
            const st = stickingWord(w.textContent);
            if (!st) continue;
            const { beat, tick } = posOf(dirPos(el));
            if (beat >= top) continue;
            sticks.push({ beat, tick, stick: st });
          }
        } else if (el.tagName === "note") {
          const isChord = !!el.getElementsByTagName("chord").length;
          const isRest = !!el.getElementsByTagName("rest").length;
          const isGrace = !!el.getElementsByTagName("grace").length;
          const dur = childInt(el, "duration", 0);
          const onset = isChord ? lastOnset : cursor;
          if (!isChord) { lastOnset = cursor; cursor += dur; }
          if (isRest || isGrace) continue; // 休止符＝空格，不用放音；倚音（flam 的前音）略過
          let gm = null;
          // instrument id 有兩種寫法：屬性 instrument="…"（範例／部分軟體）和子元素 <instrument id="…"/>（Guitar Pro）。
          let instId = el.getAttribute("instrument");
          if (!instId) {
            for (const ch of el.children) if (ch.tagName === "instrument" && ch.getAttribute("id")) { instId = ch.getAttribute("id"); break; }
          }
          // Guitar Pro 的 <midi-unpitched> 不是標準 GM 編號（實測整組位移，例如閉鈸寫 43、Crash 寫 50），
          // 不能優先用它；GP 每個音在 <technical> 的 GP 資料裡有 <fret>，那才是真正的 GM 編號，最優先。
          const tech = el.getElementsByTagName("technical")[0];
          if (tech) {
            const raw = new XMLSerializer().serializeToString(tech);
            const fm = /<fret>(\d+)<\/fret>/.exec(raw);
            if (fm) gm = parseInt(fm[1], 10);
          }
          // 次優先用樂器名稱對照（GP 和一般軟體的名稱都夠明確），再來才是 midi-unpitched。
          if (gm == null && instId && nameById[instId]) gm = gmFromName(nameById[instId]);
          if (gm == null && instId && instById[instId] && instById[instId].gm != null) gm = instById[instId].gm;
          if (gm == null) {
            const un = el.getElementsByTagName("unpitched")[0];
            if (un) {
              const step = childText(un, "display-step");
              const oct = childText(un, "display-octave");
              const key = `${step}${oct}`;
              gm = DISPLAY_MAP[key] != null ? DISPLAY_MAP[key] : null;
              if (gm === 38 && (childText(el, "notehead") || "") === "x") gm = 37; // C5 + x 符頭 = 邊擊
            }
          }
          if (gm == null) {
            const pitch = el.getElementsByTagName("pitch")[0];
            if (pitch) {
              const steps = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
              const step = childText(pitch, "step");
              const oct = childInt(pitch, "octave", 4);
              const alter = childInt(pitch, "alter", 0);
              if (step in steps) gm = (oct + 1) * 12 + steps[step] + alter;
            }
          }
          if (gm == null) warnings.push(`第 ${mi + 1} 小節有一個音對不到鼓件，已略過`);
          else pushNote(gm, onset);
        } else if (el.tagName === "backup") {
          cursor -= childInt(el, "duration", 0);
        } else if (el.tagName === "forward") {
          cursor += childInt(el, "duration", 0);
        }
      }
      measures.push(notes);
      sticksByMeasure.push(sticks);
    });

    if (!measures.length) throw new Error("MusicXML 裡沒有小節");
    return { format: "MusicXML", title, tempo, top, bottom, measures, sticks: sticksByMeasure, warnings };
  }

  // 2026-12-18M 第20條：判斷 direction 文字是不是手法
  function stickingWord(text) {
    let t = String(text || "");
    try { t = t.normalize("NFKC"); } catch (e) { /* 舊瀏覽器 */ }
    t = t.replace(/[\s.]/g, "").toUpperCase().replace(/／/g, "/");
    if (t === "R" || t === "L") return t;
    if (t === "R/L" || t === "RL") return "RL";
    return null;
  }

  function gmFromName(name) {
    const n = String(name || "").toLowerCase();
    if (/side stick|cross stick|rim click/.test(n)) return 37;
    if (/snare/.test(n)) return 38;
    if (/bass drum|kick/.test(n)) return 36;
    if (/pedal.*hi|hi.*pedal|foot.*hat/.test(n)) return 44;
    if (/open.*hi|hi.*open/.test(n) || (/half/.test(n) && /hat|hi/.test(n))) return 46;
    if (/hi.*hat|hat/.test(n)) return 42;
    if (/crash|cymbal/.test(n)) return 49;
    if (/chinese|splash cym/.test(n)) return 52;
    if (/ride.*bell|bell/.test(n)) return 53;
    if (/ride/.test(n)) return 51;
    if (/cowbell/.test(n)) return 56;
    if (/high tom|hi tom|tom 1|tom1/.test(n)) return 50;
    if (/mid tom|tom 2|tom2/.test(n)) return 47;
    if (/low tom|floor tom|tom 3|tom3/.test(n)) return 43;
    if (/tom/.test(n)) return 47;
    if (/clap/.test(n)) return 39;
    if (/tambourine|wood/.test(n)) return 54;
    return null;
  }

  // ---------- MXL（zip 壓縮的 MusicXML） ----------
  async function parseMXL(arrayBuffer) {
    const text = await unzipMusicXML(arrayBuffer);
    return parseMusicXMLText(text);
  }

  async function unzipMusicXML(buf) {
    const bytes = new Uint8Array(buf);
    const dv = new DataView(buf);
    // End of central directory
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65536); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("MXL 壓縮檔格式不正確");
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = [];
    const decoder = new TextDecoder();
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const compSize = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const localOff = dv.getUint32(p + 42, true);
      const name = decoder.decode(bytes.slice(p + 46, p + 46 + nameLen));
      entries.push({ name, method, compSize, localOff });
      p += 46 + nameLen + extraLen + commentLen;
    }
    async function readEntry(e) {
      const lhName = dv.getUint16(e.localOff + 26, true);
      const lhExtra = dv.getUint16(e.localOff + 28, true);
      const start = e.localOff + 30 + lhName + lhExtra;
      const data = bytes.slice(start, start + e.compSize);
      if (e.method === 0) return data;
      if (e.method === 8) {
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      }
      throw new Error("MXL 使用了不支援的壓縮方式");
    }
    let rootPath = null;
    const container = entries.find((e) => /container\.xml$/i.test(e.name));
    if (container) {
      const xml = decoder.decode(await readEntry(container));
      const m = /full-path="([^"]+)"/.exec(xml);
      if (m) rootPath = m[1];
    }
    const target =
      entries.find((e) => e.name === rootPath) ||
      entries.find((e) => /\.musicxml$/i.test(e.name)) ||
      entries.find((e) => /\.xml$/i.test(e.name) && !/META-INF/i.test(e.name));
    if (!target) throw new Error("MXL 裡找不到 MusicXML 主檔");
    return decoder.decode(await readEntry(target));
  }

  // ---------- MIDI（備用） ----------
  function parseMIDI(buf) {
    const bytes = new Uint8Array(buf);
    const dv = new DataView(buf);
    const u32 = (o) => dv.getUint32(o, false);
    const u16 = (o) => dv.getUint16(o, false);
    if (u32(0) !== 0x4d546864) throw new Error("這不是 MIDI 檔"); // MThd
    const ntrk = u16(10);
    const division = u16(12);
    if (division & 0x8000) throw new Error("這個 MIDI 用 SMPTE 時間格式，工具讀不了");
    const tpq = division;
    let tempo = null, top = 4, bottom = 4;
    const rawNotes = []; // {tick, gm, channel}
    let off = 14;
    for (let t = 0; t < ntrk; t++) {
      if (off + 8 > bytes.length || u32(off) !== 0x4d54726b) break; // MTrk
      const len = u32(off + 4);
      let p = off + 8;
      const end = Math.min(bytes.length, p + len);
      let tick = 0, status = 0;
      const vlq = () => {
        let v = 0;
        while (p < end) { const b = bytes[p++]; v = (v << 7) | (b & 0x7f); if (!(b & 0x80)) break; }
        return v;
      };
      while (p < end) {
        tick += vlq();
        let b = bytes[p];
        if (b & 0x80) { status = b; p++; } // running status 沿用上一個
        const type = status & 0xf0;
        if (status === 0xff) {
          const meta = bytes[p++];
          const mlen = vlq();
          if (meta === 0x51 && mlen === 3 && tempo == null) {
            const uspq = (bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2];
            tempo = Math.round(60000000 / uspq);
          } else if (meta === 0x58 && mlen >= 2) {
            top = bytes[p]; bottom = Math.pow(2, bytes[p + 1]);
          }
          p += mlen;
        } else if (status === 0xf0 || status === 0xf7) {
          p += vlq();
        } else if (type === 0x90 || type === 0x80) {
          const note = bytes[p], vel = bytes[p + 1]; p += 2;
          if (type === 0x90 && vel > 0) rawNotes.push({ tick, gm: note, channel: status & 0x0f });
        } else if (type === 0xc0 || type === 0xd0) {
          p += 1;
        } else {
          p += 2;
        }
      }
      off = end;
    }
    let notes = rawNotes.filter((n) => n.channel === 9);
    if (!notes.length) notes = rawNotes;
    if (!notes.length) throw new Error("MIDI 裡沒有鼓的音符（第 10 軌）");
    const ticksPerBeat = tpq * (4 / bottom);
    const measuresMap = new Map();
    for (const n of notes) {
      const beatFloat = n.tick / ticksPerBeat;
      const measure = Math.floor(beatFloat / top);
      let beat = Math.floor(beatFloat - measure * top);
      let tick = Math.round((beatFloat - measure * top - beat) * TICKS);
      if (tick >= TICKS) { tick -= TICKS; beat += 1; }
      if (beat >= top) continue;
      if (!measuresMap.has(measure)) measuresMap.set(measure, []);
      measuresMap.get(measure).push({ beat, tick, gm: n.gm });
    }
    const maxM = Math.max(...measuresMap.keys());
    const measures = [];
    for (let i = 0; i <= maxM; i++) measures.push(measuresMap.get(i) || []);
    return { format: "MIDI", title: "", tempo, top, bottom, measures, warnings: ["MIDI 沒有休止符資訊，空格是依音符間隔推的；休止符要準請用 MusicXML"] };
  }

  // ---------- 切段 + 轉成工具的 groove ----------
  function pickBeatCells(ticks) {
    const all = (d) => ticks.every((t) => t % d === 0);
    if (!ticks.length || all(6)) return null; // 預設 16 分格
    if (all(8)) return 3;
    if (all(4)) return 6;
    if (all(3)) return 8;
    return 8; // 對不齊就用最細的 8 連音格吸附
  }

  function buildGroove(M, song, from1, to1) {
    const warnings = [...(song.warnings || [])];
    const total = song.measures.length;
    const from = Math.max(1, Math.min(total, from1 || 1));
    const to = Math.max(from, Math.min(total, from + M.MAX_MEASURES - 1, to1 || total));
    const n = to - from + 1;
    const top = song.top, bottom = song.bottom;

    // 先把 GM 編號翻成工具的鼓件，順便統計
    const placed = [];
    let unmapped = 0;
    for (let m = 0; m < n; m++) {
      for (const note of song.measures[from - 1 + m]) {
        const target = GM_MAP[note.gm];
        if (!target) { unmapped++; continue; }
        placed.push({ m, beat: note.beat, tick: note.tick, inst: target[0], val: target[1] });
      }
    }
    if (unmapped) warnings.push(`有 ${unmapped} 個音是工具沒有的鼓件，已略過（匯入後請檢查）`);
    if (!placed.length) warnings.push("選取的段落裡沒有可匯入的鼓點");

    const allTicks = placed.map((x) => x.tick);
    const every = (d) => allTicks.every((t) => t % d === 0);
    let showToms = 0;
    const noteToms = (inst) => {
      if (inst === "tom1") showToms = Math.max(showToms, 1);
      if (inst === "tom2") showToms = Math.max(showToms, 2);
      if (inst === "tom3") showToms = Math.max(showToms, 3);
    };
    // 2026-12-18M 第20條：把手法放到和音符相同的格子；同一格（和弦）只標一次。
    const sticksIn = [];
    if (Array.isArray(song.sticks)) {
      for (let m = 0; m < n; m++) {
        for (const st of song.sticks[from - 1 + m] || []) sticksIn.push({ m, ...st });
      }
    }
    const allSticks = Array.isArray(song.sticks) ? song.sticks.reduce((a, x) => a + (x ? x.length : 0), 0) : 0;
    let stickPlaced = 0;
    const putStick = (g, idx, st) => {
      if (!g.sticking || idx < 0 || idx >= g.sticking.length) return;
      if (!g.sticking[idx]) stickPlaced++;
      g.sticking[idx] = st.stick;
    };
    const placeAt = (g, idx, nt) => {
      noteToms(nt.inst);
      if (nt.inst === "foot") {
        const cur = g.kick[idx];
        g.kick[idx] = cur === "normal" || cur === "both" ? "both" : cur === "foot_open" ? "both" : "splash";
        return;
      }
      if (nt.inst === "kick" && g.kick[idx] === "splash") { g.kick[idx] = "both"; return; }
      g[nt.inst][idx] = nt.val;
    };

    // 整首都落在同一種格子時，用工具原本的均勻格（譜面最乾淨）。
    let uniformDiv = null, uniformStep = 0;
    if (every(6)) { uniformDiv = 4 * bottom; uniformStep = 6; }
    else if (bottom === 4 && every(8)) { uniformDiv = 12; uniformStep = 8; }
    else if (bottom === 4 && every(4)) { uniformDiv = 24; uniformStep = 4; }
    else if (bottom === 4 && every(3)) { uniformDiv = 32; uniformStep = 3; }
    else if (bottom === 4 && every(2)) { uniformDiv = 48; uniformStep = 2; }

    let g;
    if (uniformDiv) {
      g = M.emptyGroove({ top, bottom, division: uniformDiv, measures: n, tempo: song.tempo || undefined, title: song.title || "" });
      const npm = M.notesPerMeasure(uniformDiv, top, bottom);
      const cpb = uniformDiv / bottom;
      for (const nt of placed) placeAt(g, nt.m * npm + nt.beat * cpb + nt.tick / uniformStep, nt);
      for (const st of sticksIn) {
        const cellF = st.tick / uniformStep;
        let cell = Math.round(cellF);
        let beat = st.beat;
        if (cell * uniformStep >= (TICKS)) { cell = 0; beat += 1; }
        if (beat >= top) continue;
        putStick(g, st.m * npm + beat * cpb + cell, st);
      }
    } else {
      // 混合節奏（例如某拍三連音、某拍 32 分）：用每拍自訂格子，對不齊的音吸附到最近格並提醒。
      g = M.emptyGroove({ top, bottom, division: 4 * bottom, measures: n, tempo: song.tempo || undefined, title: song.title || "" });
      const byBeat = new Map();
      for (const nt of placed) {
        const key = nt.m * top + nt.beat;
        if (!byBeat.has(key)) byBeat.set(key, []);
        byBeat.get(key).push(nt.tick);
      }
      const cellsOf = new Map();
      for (const [key, ticks] of byBeat) {
        const cells = pickBeatCells(ticks);
        if (cells) {
          const m = Math.floor(key / top), b = key % top;
          g = M.setBeatSubdiv(g, m, b, cells);
          cellsOf.set(key, cells);
        }
      }
      let snapped = 0;
      for (const nt of placed) {
        const cells = cellsOf.get(nt.m * top + nt.beat) || M.defaultCellsPerBeat(g);
        const cellF = nt.tick / (TICKS / cells);
        let cell = Math.round(cellF);
        if (Math.abs(cellF - cell) > 0.01) snapped++;
        if (cell >= cells) cell = cells - 1;
        placeAt(g, M.tickIndex(g, nt.m, nt.beat, cell), nt);
      }
      if (snapped) warnings.push(`有 ${snapped} 個音的位置對不上格子，已移到最近的格子，請檢查`);
      for (const st of sticksIn) {
        const cells = cellsOf.get(st.m * top + st.beat) || M.defaultCellsPerBeat(g);
        let cell = Math.round(st.tick / (TICKS / cells));
        if (cell >= cells) cell = cells - 1;
        putStick(g, M.tickIndex(g, st.m, st.beat, cell), st);
      }
    }
    if (stickPlaced) g.showStickings = true;
    g.showToms = showToms;
    return { groove: g, warnings, from, to, total, noteCount: placed.length, stickCount: stickPlaced };
  }

  // ---------- 內建範例（自測用：基本節奏、整拍休止、三連音、16 分填充＋Crash） ----------
  const SAMPLE_MUSICXML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>範例：休止符與三連音</work-title></work>
  <part-list>
    <score-part id="P1">
      <part-name>Drumset</part-name>
      <score-instrument id="P1-I36"><instrument-name>Bass Drum 1</instrument-name></score-instrument>
      <score-instrument id="P1-I38"><instrument-name>Acoustic Snare</instrument-name></score-instrument>
      <score-instrument id="P1-I42"><instrument-name>Closed Hi-Hat</instrument-name></score-instrument>
      <score-instrument id="P1-I49"><instrument-name>Crash Cymbal 1</instrument-name></score-instrument>
      <midi-instrument id="P1-I36"><midi-channel>10</midi-channel><midi-unpitched>36</midi-unpitched></midi-instrument>
      <midi-instrument id="P1-I38"><midi-channel>10</midi-channel><midi-unpitched>38</midi-unpitched></midi-instrument>
      <midi-instrument id="P1-I42"><midi-channel>10</midi-channel><midi-unpitched>42</midi-unpitched></midi-instrument>
      <midi-instrument id="P1-I49"><midi-channel>10</midi-channel><midi-unpitched>49</midi-unpitched></midi-instrument>
    </score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>96</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <direction><sound tempo="96"/></direction>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I36"><chord/><unpitched><display-step>F</display-step><display-octave>4</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I38"><chord/><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I36"><chord/><unpitched><display-step>F</display-step><display-octave>4</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I38"><chord/><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
    </measure>
    <measure number="2">
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I36"><chord/><unpitched><display-step>F</display-step><display-octave>4</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note><rest/><duration>96</duration><voice>1</voice><type>quarter</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I38"><chord/><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I36"><chord/><unpitched><display-step>F</display-step><display-octave>4</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>48</duration><voice>1</voice><type>eighth</type></note>
    </measure>
    <measure number="3">
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type><notations><tuplet type="start"/></notations></note>
      <note instrument="P1-I36"><chord/><unpitched><display-step>F</display-step><display-octave>4</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type><notations><tuplet type="stop"/></notations></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type><notations><tuplet type="start"/></notations></note>
      <note instrument="P1-I38"><chord/><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type><notations><tuplet type="stop"/></notations></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type><notations><tuplet type="start"/></notations></note>
      <note instrument="P1-I36"><chord/><unpitched><display-step>F</display-step><display-octave>4</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type><notations><tuplet type="stop"/></notations></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type><notations><tuplet type="start"/></notations></note>
      <note instrument="P1-I38"><chord/><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type></note>
      <note instrument="P1-I42"><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>32</duration><voice>1</voice><type>eighth</type><notations><tuplet type="stop"/></notations></note>
    </measure>
    <measure number="4">
      <note><rest/><duration>192</duration><voice>1</voice><type>half</type></note>
      <note instrument="P1-I49"><unpitched><display-step>A</display-step><display-octave>5</display-octave></unpitched><duration>24</duration><voice>1</voice><type>16th</type></note>
      <note instrument="P1-I38"><chord/><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>24</duration><voice>1</voice><type>16th</type></note>
      <note instrument="P1-I38"><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>24</duration><voice>1</voice><type>16th</type></note>
      <note instrument="P1-I38"><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>24</duration><voice>1</voice><type>16th</type></note>
      <note instrument="P1-I38"><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>24</duration><voice>1</voice><type>16th</type></note>
      <note instrument="P1-I38"><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>24</duration><voice>1</voice><type>16th</type></note>
      <note instrument="P1-I38"><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>24</duration><voice>1</voice><type>16th</type></note>
      <note instrument="P1-I38"><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>24</duration><voice>1</voice><type>16th</type></note>
      <note instrument="P1-I38"><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>24</duration><voice>1</voice><type>16th</type></note>
    </measure>
  </part>
</score-partwise>`;

  return { parseMusicXMLText, parseMXL, parseMIDI, buildGroove, SAMPLE_MUSICXML, GM_MAP };
})();
