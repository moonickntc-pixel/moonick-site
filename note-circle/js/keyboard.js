/* 十二音圓形音階：圓形下方的鋼琴琴鍵。
   跟圓上的調／和弦同步亮起，點琴鍵用同一套音色發聲，圓上對應的音一起亮。
   選轉位時，亮鍵與標示跟著實際音高排，級數不變。 */
(function () {
  "use strict";
  var nc = window.__noteCircle;
  var board = document.getElementById("pkBoard");
  var legend = document.getElementById("pkLegend");
  if (!nc || !board || !legend) return;

  var BLACK = { 1: 1, 3: 1, 6: 1, 8: 1, 10: 1 };
  var SPAN = 25;               // 預設從主音往上 25 個半音（兩個八度再多一點）
  var SOLFA = ["Do", "Re", "Mi", "Fa", "Sol", "La", "Si"];
  var IV_LABEL = { 0: "1", 1: "b2", 2: "2", 3: "b3", 4: "3", 5: "4", 6: "b5", 7: "5", 8: "#5", 9: "6", 10: "b7", 11: "7", 14: "9" };
  var NOTE_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
  var ROLE_TEXT = { root: "根音", third: "三音", fifth: "五音", seventh: "七音", ext: "延伸音" };
  var ROLE_ORDER = ["root", "third", "fifth", "seventh", "ext"];

  var layout = { start: -1, lo: 0, hi: 0, span: SPAN };
  var keyEls = {};             // midi -> element
  var model = {};              // midi -> {role, label, name}
  var suppressFlash = false;

  function st() { return nc.state; }
  function tonicPc() { return st().key >= 0 ? nc.KEYS[st().key].pc : -1; }
  // 畫面上的音高（不含音色的八度位移）：選調時主音最低，低於主音的音名往上排。
  function dispMidi(pc) {
    return nc.displayMidi ? nc.displayMidi(pc) : (12 * (st().octave + 1) + pc + (st().key >= 0 && pc < tonicPc() ? 12 : 0));
  }
  function isBlack(m) { return !!BLACK[((m % 12) + 12) % 12]; }
  function keyName() {
    var k = nc.KEYS[st().key];
    return st().useEnh && k.enh ? k.enh : k.name;
  }
  function roleOf(iv, chordId) {
    if (iv === 0) return "root";
    if (iv === 2 || iv === 3 || iv === 4 || iv === 5) return "third";
    if (iv === 6 || iv === 7 || iv === 8) return "fifth";
    if (iv === 9) return chordId === "dim7" ? "seventh" : "ext";
    if (iv === 10 || iv === 11) return "seventh";
    return "ext";
  }
  function ivLabel(iv, chordId) {
    if (iv === 9 && chordId === "dim7") return "bb7";
    return IV_LABEL[iv] || String(iv);
  }
  function browseInv() {
    if (document.documentElement.classList.contains("practice-on") || document.documentElement.classList.contains("freejam-on")) return 0;
    return st().inv || 0;
  }

  function build(start, span) {
    span = span || SPAN;
    var lo = start; while (isBlack(lo)) lo--;
    var hi = start + span; while (isBlack(hi)) hi++;
    layout = { start: start, lo: lo, hi: hi, span: span };
    keyEls = {};
    board.innerHTML = "";
    var whites = [];
    for (var m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m);
    var w = 100 / whites.length;
    var idx = {};
    whites.forEach(function (m, i) { idx[m] = i; });
    function mk(m, cls, left, width) {
      var d = document.createElement("div");
      d.className = "pk " + cls;
      d.style.left = left + "%";
      d.style.width = width + "%";
      d.setAttribute("data-midi", m);
      d.setAttribute("role", "button");
      d.setAttribute("aria-label", NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1));
      var dg = document.createElement("span"); dg.className = "dg";
      var nm = document.createElement("span"); nm.className = "nm";
      d.appendChild(dg); d.appendChild(nm);
      keyEls[m] = d;
      return d;
    }
    whites.forEach(function (m) { board.appendChild(mk(m, "white", idx[m] * w, w)); });
    for (var b = lo; b <= hi; b++) {
      if (!isBlack(b)) continue;
      var bw = w * 0.62;
      var left = (idx[b - 1] + 1) * w - bw / 2;
      board.appendChild(mk(b, "black", left, bw));
    }
  }

  // 預設從主音（或 C）起；若轉位後的音超出範圍，先盡量平移視窗，不夠再稍微加長。
  function fitWindow(midis, preferStart) {
    var start = preferStart, span = SPAN;
    if (midis && midis.length) {
      var loN = Math.min.apply(null, midis), hiN = Math.max.apply(null, midis);
      if (loN < start) start = loN;
      if (hiN > start + span) {
        if (hiN - loN <= SPAN) start = hiN - SPAN;
        else { start = loN; span = hiN - loN; }
        if (start > loN) start = loN;
      }
    }
    return { start: start, span: span };
  }

  // 2026-12-17 第18條：鍵盤上不再寫和弦的「第幾音」（1、3、5），改寫這個音在所選調裡的首調級數（阿拉伯數字）。
  // 例：C 調的 F 和弦，F、A、C 寫 4、6、1。
  // 非調內音：用音名的字母決定是第幾級，比該級低半音加 b、高半音加 #（和圓心和弦級數的寫法一致，例如 b7、#4）。
  // 沒選調：不知道以哪個調算級數，先只顯示音名、不寫數字（待老師決定）。
  var KD_LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
  var KD_LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function keyDegreeLabel(name, pc) {
    var kn = keyName();
    var tl = KD_LETTERS.indexOf(kn[0]);
    var li = KD_LETTERS.indexOf(String(name || "")[0]);
    if (tl < 0 || li < 0) return "";
    var deg = (li - tl + 7) % 7;
    var acc = String(name).slice(1).replace(/\u266f/g, "#").replace(/\u266d/g, "b");
    var noteAcc = 0, keyAcc = 0;
    for (var i = 0; i < acc.length; i++) noteAcc += acc[i] === "#" ? 1 : acc[i] === "b" ? -1 : 0;
    var ks = kn.slice(1);
    for (var j = 0; j < ks.length; j++) keyAcc += ks[j] === "#" ? 1 : ks[j] === "b" ? -1 : 0;
    var expect = (KD_LETTER_PC[KD_LETTERS[li]] + noteAcc + 12) % 12;
    var scalePc = (((KD_LETTER_PC[kn[0]] + keyAcc) + [0, 2, 4, 5, 7, 9, 11][deg]) % 12 + 12) % 12;
    var diff = ((pc - scalePc) % 12 + 18) % 12 - 6;
    // 以實際音高和該級調內音比較，避免音名寫法不同造成誤判
    if (expect !== pc) diff = ((pc - scalePc) % 12 + 18) % 12 - 6;
    var pre = diff === 0 ? "" : diff > 0 ? new Array(diff + 1).join("#") : new Array(-diff + 1).join("b");
    return pre + (deg + 1);
  }

  function chordItems(info) {
    var midis = nc.chordDispMidis(info.root, info.id, browseInv());
    return midis.map(function (m) {
      var pc = ((m % 12) + 12) % 12;
      for (var i = 0; i < info.iv.length; i++) {
        if ((info.root + info.iv[i]) % 12 === pc) {
          var lab = st().key >= 0 ? keyDegreeLabel(info.tones[i], pc) : "";
          return { midi: m, role: roleOf(info.iv[i], info.id), label: lab, name: info.tones[i] };
        }
      }
      return { midi: m, role: "ext", label: "", name: "" };
    });
  }

  function computeModel() {
    var out = {};
    var info = document.documentElement.classList.contains("has-chord") ? nc.currentChord() : null;
    var kind = "none";
    var midis = [];
    if (info) {
      kind = "chord";
      chordItems(info).forEach(function (it) { out[it.midi] = it; midis.push(it.midi); });
    } else if (st().key >= 0) {
      kind = "key";
      var spelled = nc.spellMajor(keyName());
      var tp = tonicPc();
      var prefer = dispMidi(tp);
      for (var m = prefer; m <= prefer + SPAN; m++) {
        var pc = ((m % 12) + 12) % 12, s = spelled[pc];
        if (!s) continue;
        out[m] = {
          role: pc === tp ? "tonic" : "scale",
          label: st().label === "solfa" ? SOLFA[s.degree] : String(s.degree + 1),
          name: s.name
        };
        midis.push(m);
      }
    }
    return { map: out, kind: kind, midis: midis };
  }

  function update() {
    var s = st();
    var prefer = dispMidi(s.key >= 0 ? tonicPc() : 0);
    var mm = computeModel();
    var win = fitWindow(mm.midis, prefer);
    if (layout.start !== win.start || layout.span !== win.span || !Object.keys(keyEls).length) build(win.start, win.span);
    // 視窗改了之後，選調的 model 要依新範圍重算
    if (mm.kind === "key") mm = computeModel();
    model = mm.map;
    Object.keys(keyEls).forEach(function (k) {
      var m = +k, el = keyEls[k], d = model[m];
      var base = "pk " + (isBlack(m) ? "black" : "white");
      if (m < layout.start || m > layout.start + layout.span) base += " off";
      if (d) base += " lit r-" + d.role;
      el.className = base;
      el.querySelector(".dg").textContent = d ? d.label : "";
      el.querySelector(".nm").textContent = d ? d.name : "";
    });
    renderLegend(mm);
  }

  function renderLegend(mm) {
    var items = [];
    if (mm.kind === "chord") {
      var seen = {};
      Object.keys(model).forEach(function (k) { seen[model[k].role] = 1; });
      ROLE_ORDER.forEach(function (r) { if (seen[r]) items.push([r, ROLE_TEXT[r]]); });
    } else if (mm.kind === "key") {
      items.push(["tonic", "主音"]); items.push(["scale", "這個調的音"]);
    }
    if (!items.length) {
      legend.innerHTML = '<span class="pk-tip">選調或選和弦，琴鍵會亮起；點琴鍵可以發聲。</span>';
      return;
    }
    var tip = "點琴鍵可發聲";
    if (mm.kind === "chord") tip = st().key >= 0 ? "琴鍵上的數字是這個音在所選調裡的級數；點琴鍵可發聲" : "還沒選調，琴鍵先只顯示音名；選調後會顯示級數";
    legend.innerHTML = items.map(function (it) {
      return '<span class="pk-chip"><i class="pk-sw r-' + it[0] + '"></i>' + it[1] + "</span>";
    }).join("") + '<span class="pk-tip">' + tip + "</span>";
  }

  function tap(el) {
    var m = +el.getAttribute("data-midi");
    nc.unlock();
    var shift = nc.INSTRUMENTS[st().inst].octShift;
    nc.playMidi(m + 12 * shift);
    pulse(el);
    suppressFlash = true;
    try { nc.flash(((m % 12) + 12) % 12); } finally { suppressFlash = false; }
  }
  function pulse(el) {
    el.classList.remove("hit");
    void el.offsetWidth;
    el.classList.add("hit");
    clearTimeout(el.__t);
    el.__t = setTimeout(function () { el.classList.remove("hit"); }, 700);
  }
  // 圓上的音被點到（或播放音階）時，同步讓琴鍵閃一下
  function flash(pc) {
    if (suppressFlash) return;
    var hit = [];
    Object.keys(model).forEach(function (k) {
      if (model[k].role !== "scale" && model[k].role !== "tonic" && (((+k) % 12) + 12) % 12 === pc) hit.push(+k);
    });
    if (!hit.length) {
      var m = dispMidi(pc);
      if (keyEls[m]) hit.push(m);
    }
    hit.forEach(function (m) { if (keyEls[m]) pulse(keyEls[m]); });
  }

  board.addEventListener("pointerdown", function (e) {
    var el = e.target.closest ? e.target.closest(".pk") : null;
    if (!el) return;
    e.preventDefault();
    tap(el);
  });

  window.__ncKbd = { update: update, flash: flash, get model() { return model; }, get layout() { return layout; } };
  update();
})();
