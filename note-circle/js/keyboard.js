/* 十二音圓形音階：圓形下方的鋼琴琴鍵。
   跟圓上的調／和弦同步亮起，點琴鍵用同一套音色發聲，圓上對應的音一起亮。 */
(function () {
  "use strict";
  var nc = window.__noteCircle;
  var board = document.getElementById("pkBoard");
  var legend = document.getElementById("pkLegend");
  if (!nc || !board || !legend) return;

  var BLACK = { 1: 1, 3: 1, 6: 1, 8: 1, 10: 1 };
  var SPAN = 25;               // 主音往上 25 個半音（兩個八度再多一點，放得下 9 度音）
  var SOLFA = ["Do", "Re", "Mi", "Fa", "Sol", "La", "Si"];
  var IV_LABEL = { 0: "1", 1: "b2", 2: "2", 3: "b3", 4: "3", 5: "4", 6: "b5", 7: "5", 8: "#5", 9: "6", 10: "b7", 11: "7", 14: "9" };
  var NOTE_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
  var ROLE_TEXT = { root: "根音", third: "三音", fifth: "五音", seventh: "七音", ext: "延伸音" };
  var ROLE_ORDER = ["root", "third", "fifth", "seventh", "ext"];

  var layout = { start: -1, lo: 0, hi: 0 };
  var keyEls = {};             // midi -> element
  var model = {};              // midi -> {role, label, name}
  var suppressFlash = false;

  function st() { return nc.state; }
  function tonicPc() { return st().key >= 0 ? nc.KEYS[st().key].pc : -1; }
  // 畫面上的音高（不含音色的八度位移）：選調時主音最低，低於主音的音名往上排。
  function dispMidi(pc) {
    var m = 12 * (st().octave + 1) + pc;
    if (st().key >= 0 && pc < tonicPc()) m += 12;
    return m;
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

  function build(start) {
    var lo = start; while (isBlack(lo)) lo--;
    var hi = start + SPAN; while (isBlack(hi)) hi++;
    layout = { start: start, lo: lo, hi: hi };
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
      d.setAttribute("aria-label", NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1));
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

  function computeModel() {
    var out = {};
    var info = document.documentElement.classList.contains("has-chord") ? nc.currentChord() : null;
    var kind = "none";
    if (info) {
      kind = "chord";
      var rootD = dispMidi(info.root);
      info.iv.forEach(function (iv, i) {
        out[rootD + iv] = { role: roleOf(iv, info.id), label: ivLabel(iv, info.id), name: info.tones[i] };
      });
    } else if (st().key >= 0) {
      kind = "key";
      var spelled = nc.spellMajor(keyName());
      var tp = tonicPc();
      for (var m = layout.start; m <= layout.start + SPAN; m++) {
        var pc = m % 12, s = spelled[pc];
        if (!s) continue;
        out[m] = {
          role: pc === tp ? "tonic" : "scale",
          label: st().label === "solfa" ? SOLFA[s.degree] : String(s.degree + 1),
          name: s.name
        };
      }
    }
    return { map: out, kind: kind };
  }

  function update() {
    var s = st();
    var start = dispMidi(s.key >= 0 ? tonicPc() : 0);
    if (layout.start !== start || !Object.keys(keyEls).length) build(start);
    var mm = computeModel();
    model = mm.map;
    Object.keys(keyEls).forEach(function (k) {
      var m = +k, el = keyEls[k], d = model[m];
      var base = "pk " + (isBlack(m) ? "black" : "white");
      if (m < layout.start || m > layout.start + SPAN) base += " off";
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
    legend.innerHTML = items.map(function (it) {
      return '<span class="pk-chip"><i class="pk-sw r-' + it[0] + '"></i>' + it[1] + "</span>";
    }).join("") + '<span class="pk-tip">點琴鍵可發聲</span>';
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
      if (model[k].role !== "scale" && model[k].role !== "tonic" && (+k) % 12 === pc) hit.push(+k);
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
