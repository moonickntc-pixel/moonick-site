(function () {
  if (window.__lbLoaded) return;
  window.__lbLoaded = true;

  var API = window.LB_API || "https://www.musicdance.com.tw/wp-json/grokbot-lb/v1/board";
  try {
    var qapi = new URLSearchParams(location.search).get("lbapi");
    if (!qapi) {
      try {
        if (window.parent && window.parent !== window) qapi = new URLSearchParams(window.parent.location.search).get("lbapi");
      } catch (e) {}
    }
    if (qapi) API = qapi;
  } catch (e) {}
  var ROUND = 10;
  var BAD = ["幹","淦","靠北","靠邀","傻逼","傻b","白痴","白癡","智障","去死","雞掰","雞八","機掰","肏","屌","操你","fuck","shit","bitch","asshole","dick","pussy"];
  var EAR_NAME = {
    "音程練習": "interval",
    "和絃辨認": "chord",
    "節奏練習": "rhythm",
    "單旋律曲調": "melody",
    "兩聲部曲調": "twopart",
    "四部和聲進行": "harmony",
    "找錯音": "finderror",
    "音堆": "cluster"
  };
  var DIFF = {"入門":"intro","基礎":"basic","進階":"advanced"};

  function school() {
    var h = location.hostname.toLowerCase();
    if (h.indexOf("musicdance.com.tw") >= 0) return "rhythm";
    if (h.indexOf("moonickmusic.com") >= 0) return "moonick";
    var q = new URLSearchParams(location.search).get("school");
    return q === "rhythm" ? "rhythm" : "moonick";
  }

  function parentPath() {
    try {
      if (window.parent && window.parent !== window) return window.parent.location.pathname || "";
    } catch (e) {}
    return "";
  }

  function toolId() {
    var p = location.pathname;
    var pp = parentPath();
    if (/\/rhythm(-test)?\/?$/.test(pp) || /\/rhythm(-test)?\//.test(pp)) return "rhythm";
    if (p.indexOf("/ear") === 0) return "ear";
    return "rhythm-practice";
  }

  var SCHOOL = school();
  var TOOL = toolId();
  var SCOPE = "test";

  var state = {
    period: "week",
    mode: "",
    modeLabel: "",
    pending: null,
    open: false,
    rp: {quiz:false, counted:0, correct:0, start:0, seen:null, done:false},
    ear: {start:0, active:false, lastStatus:"", offered:""}
  };

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      if (k === "class") n.className = attrs[k];
      else if (k === "text") n.textContent = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }

  function cleanNick(raw) {
    var s = String(raw || "").replace(/\s+/g, "");
    if (!s) return {ok:false, msg:"請輸入暱稱"};
    if ([...s].length > 12) return {ok:false, msg:"暱稱最多 12 個字"};
    if (/[<>&"'\\/]/.test(s)) return {ok:false, msg:"暱稱含有不能使用的符號"};
    if (/@/.test(s) || /\d{8,}/.test(s) || /https?:/i.test(s)) return {ok:false, msg:"請不要填電話、信箱或網址"};
    var low = s.toLowerCase();
    for (var i = 0; i < BAD.length; i++) if (low.indexOf(BAD[i].toLowerCase()) >= 0) return {ok:false, msg:"這個暱稱不能使用"};
    return {ok:true, nick:s};
  }

  function fmtTime(ms) {
    ms = Math.max(0, Math.round(Number(ms) || 0));
    var s = Math.round(ms / 1000);
    var m = Math.floor(s / 60);
    s = s % 60;
    return m + ":" + String(s).padStart(2, "0");
  }

  function ruleText() {
    if (TOOL === "ear") return "排名只比同一項目、同一程度。分數是測驗裡一次就答對的題數，同分時用時較短的排前面。";
    return "排名只比測驗模式、同一組設定。一輪固定 10 題，分數是答對題數，同分時用時較短的排前面。";
  }

  function api(params) {
    if (!API) return Promise.resolve({ok:false, error:"no_backend", message:"排行榜後端尚未接上"});
    var u = API + (API.indexOf("?") >= 0 ? "&" : "?") + new URLSearchParams(params).toString();
    return fetch(u, {method:"GET", credentials:"omit"}).then(function (r) { return r.json(); });
  }

  var root, body, listEl, statusEl, formEl, nickEl, pendingEl, ruleEl, modeEl, toggleBtn;

  function mount() {
    if (document.getElementById("lb-root")) return;
    root = el("section", {id:"lb-root", class:"lb-root lb-" + SCHOOL, "data-open":"0"});
    toggleBtn = el("button", {type:"button", class:"lb-toggle", "aria-expanded":"false"});
    toggleBtn.textContent = "線上排行榜 ▾";
    toggleBtn.addEventListener("click", function () {
      state.open = !state.open;
      root.setAttribute("data-open", state.open ? "1" : "0");
      toggleBtn.setAttribute("aria-expanded", state.open ? "true" : "false");
      toggleBtn.textContent = state.open ? "線上排行榜 ▴" : "線上排行榜 ▾";
      if (state.open) refresh();
    });
    body = el("div", {class:"lb-body"});
    var tabs = el("div", {class:"lb-tabs"});
    [["week","本週"],["all","歷來"]].forEach(function (pair) {
      var b = el("button", {type:"button", class:"lb-tab", "data-period":pair[0]});
      b.textContent = pair[1];
      if (pair[0] === "week") b.classList.add("is-on");
      b.addEventListener("click", function () {
        state.period = pair[0];
        tabs.querySelectorAll(".lb-tab").forEach(function (x) { x.classList.toggle("is-on", x.getAttribute("data-period") === state.period); });
        refresh();
      });
      tabs.appendChild(b);
    });
    modeEl = el("p", {class:"lb-mode"});
    ruleEl = el("p", {class:"lb-rule", text: ruleText()});
    pendingEl = el("div", {class:"lb-pending", hidden:"hidden"});
    formEl = el("form", {class:"lb-form"});
    nickEl = el("input", {class:"lb-nick", maxlength:"24", autocomplete:"nickname", placeholder:"暱稱，最多 12 字", "aria-label":"暱稱"});
    var send = el("button", {type:"submit", class:"lb-send"});
    send.textContent = "送出上榜";
    formEl.appendChild(nickEl);
    formEl.appendChild(send);
    formEl.addEventListener("submit", onSubmit);
    pendingEl.appendChild(formEl);
    statusEl = el("p", {class:"lb-status", role:"status"});
    listEl = el("ol", {class:"lb-list"});
    var note = el("p", {class:"lb-note", text:"本週從台北時間週一 00:00 重新計算。不需登入，也不收姓名或電話。"});
    body.appendChild(tabs);
    body.appendChild(modeEl);
    body.appendChild(ruleEl);
    body.appendChild(pendingEl);
    body.appendChild(statusEl);
    body.appendChild(listEl);
    body.appendChild(note);
    root.appendChild(toggleBtn);
    root.appendChild(body);
    document.body.appendChild(root);
  }

  function rememberMode(mode, label) {
    state.mode = mode;
    state.modeLabel = label;
    try { localStorage.setItem("lb-last-mode:" + SCHOOL + ":" + TOOL, JSON.stringify({mode:mode, label:label})); } catch (e) {}
  }

  function restoreMode() {
    try {
      var raw = localStorage.getItem("lb-last-mode:" + SCHOOL + ":" + TOOL);
      if (!raw) return;
      var o = JSON.parse(raw);
      if (o && o.mode) { state.mode = o.mode; state.modeLabel = o.label || o.mode; }
    } catch (e) {}
  }

  function showPending(p) {
    state.pending = p;
    rememberMode(p.mode, p.label);
    pendingEl.hidden = false;
    pendingEl.querySelector(".lb-score") && pendingEl.querySelector(".lb-score").remove();
    var line = el("p", {class:"lb-score"});
    line.textContent = "這一輪：" + p.correct + "／" + p.total + "，用時 " + fmtTime(p.timeMs) + "。輸入暱稱就可以上榜。";
    pendingEl.insertBefore(line, formEl);
    state.open = true;
    root.setAttribute("data-open", "1");
    toggleBtn.setAttribute("aria-expanded", "true");
    toggleBtn.textContent = "線上排行榜 ▴";
    refresh();
  }

  function onSubmit(ev) {
    ev.preventDefault();
    if (!state.pending) { statusEl.textContent = "請先完成一輪測驗。"; return; }
    var c = cleanNick(nickEl.value);
    if (!c.ok) { statusEl.textContent = c.msg; return; }
    var p = state.pending;
    statusEl.textContent = "送出中…";
    api({
      action:"submit",
      school:SCHOOL,
      scope:SCOPE,
      tool:TOOL,
      mode:p.mode,
      nickname:c.nick,
      correct:String(p.correct),
      total:String(p.total),
      timeMs:String(Math.round(p.timeMs))
    }).then(function (res) {
      if (!res || !res.ok) {
        statusEl.textContent = explain(res && res.error);
        return;
      }
      statusEl.textContent = res.kept === "previous" ? "這個暱稱在這個模式已有較高分，榜上保留原本的成績。" : "已送出。";
      state.pending = null;
      pendingEl.hidden = true;
      refresh();
    }).catch(function () {
      statusEl.textContent = "送出失敗，請稍後再試。";
    });
  }

  function explain(err) {
    var map = {
      no_backend:"排行榜後端尚未接上，分數還沒有存到線上。",
      empty:"請輸入暱稱",
      too_long:"暱稱最多 12 個字",
      profanity:"這個暱稱不能使用",
      personal:"請不要填電話、信箱或網址",
      bad_char:"暱稱含有不能使用的符號",
      total:"題數不合理，這筆沒有上榜。",
      correct:"答對題數不合理，這筆沒有上榜。",
      time:"用時不合理，這筆沒有上榜。",
      rate:"送出太頻繁，請稍後再試。",
      mode:"模式資料不完整。",
      number:"分數格式不對。"
    };
    return map[err] || "這筆分數沒有被接受。";
  }

  function refresh() {
    modeEl.textContent = state.modeLabel ? ("目前榜單：" + state.modeLabel) : "完成一輪測驗後，這裡會顯示同一模式的排名。";
    if (!state.mode) {
      listEl.innerHTML = "";
      return;
    }
    api({action:"list", school:SCHOOL, scope:SCOPE, tool:TOOL, mode:state.mode, period:state.period}).then(function (res) {
      listEl.innerHTML = "";
      if (!res || !res.ok) {
        statusEl.textContent = explain(res && res.error);
        return;
      }
      if (!res.rows || !res.rows.length) {
        var li = el("li", {class:"lb-empty", text:"這個模式還沒有人上榜。"});
        listEl.appendChild(li);
        return;
      }
      res.rows.forEach(function (row, i) {
        var li = el("li");
        li.textContent = (i + 1) + ". " + row.nickname + "　" + row.correct + "／" + row.total + "　" + fmtTime(row.timeMs);
        listEl.appendChild(li);
      });
    }).catch(function () {
      statusEl.textContent = "榜單讀取失敗。";
    });
  }

  function hash(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16);
  }

  function rpSettings() {
    try {
      var raw = localStorage.getItem("rhythm-practice.settings.v1");
      var o = raw ? JSON.parse(raw) : {};
      var meter = o.timeSignature || "4/4";
      var measures = o.measures || 2;
      var bpm = o.bpm || 80;
      var tie = o.tieEnabled ? 1 : 0;
      var pitch = o.pitchMode === "dual" ? "dual" : "single";
      var simple = (o.enabledSimple && o.enabledSimple.length) ? o.enabledSimple.slice().sort().join(",") : "default";
      var compound = (o.enabledCompound && o.enabledCompound.length) ? o.enabledCompound.slice().sort().join(",") : "default";
      var sig = hash(simple + "|" + compound);
      var mode = ["quiz", meter, "m" + measures, "bpm" + bpm, "tie" + tie, pitch, "p" + sig].join(":");
      var label = "測驗模式・" + meter + "・" + measures + " 小節・速度 " + bpm + (tie ? "・有連結線" : "");
      return {mode:mode, label:label};
    } catch (e) {
      return {mode:"quiz:4/4:m2:bpm80:tie0:single:p0", label:"測驗模式・4/4・2 小節"};
    }
  }

  function quizPressed() {
    var btns = document.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      if ((btns[i].textContent || "").trim() === "測驗模式" && btns[i].getAttribute("aria-pressed") === "true") return true;
    }
    return false;
  }

  function watchRhythm() {
    var quiz = quizPressed();
    var rp = state.rp;
    if (quiz && !rp.quiz) {
      rp.quiz = true;
      rp.counted = 0;
      rp.correct = 0;
      rp.start = Date.now();
      rp.seen = null;
      rp.done = false;
    }
    if (!quiz && rp.quiz) {
      rp.quiz = false;
      rp.counted = 0;
      rp.correct = 0;
      rp.seen = null;
      rp.done = false;
    }
    if (!quiz) return;
    var banner = document.querySelector('[data-testid="result-status"]');
    if (!banner) { rp.seen = null; return; }
    if (rp.seen === banner || rp.done) return;
    rp.seen = banner;
    var ok = banner.getAttribute("data-correct") === "true";
    rp.counted += 1;
    if (ok) rp.correct += 1;
    if (rp.counted >= ROUND) {
      rp.done = true;
      var cfg = rpSettings();
      showPending({
        mode: cfg.mode,
        label: cfg.label,
        correct: rp.correct,
        total: ROUND,
        timeMs: Date.now() - rp.start
      });
    }
  }

  function textOf(sel) {
    var n = document.querySelector(sel);
    return n ? (n.textContent || "").trim() : "";
  }

  function watchEar() {
    var status = "";
    var lines = document.querySelectorAll(".status-line");
    for (var i = 0; i < lines.length; i++) {
      var t = (lines[i].textContent || "").trim();
      if (t.indexOf("測驗 ") === 0) status = t;
    }
    if (status) {
      if (!state.ear.active) {
        state.ear.active = true;
        state.ear.start = Date.now();
        state.ear.offered = "";
      }
      state.ear.lastStatus = status;
    }
    var heads = document.querySelectorAll("h1, h2, .screen h1");
    var result = false;
    for (var j = 0; j < heads.length; j++) {
      if ((heads[j].textContent || "").trim() === "測驗結果") result = true;
    }
    if (!result) {
      if (!status) state.ear.active = false;
      return;
    }
    var score = textOf(".score-num");
    var m = score.match(/(\d+)\s*／\s*(\d+)/);
    if (!m) return;
    var trainerName = textOf(".score-hero .kicker") || textOf(".kicker");
    var trainer = EAR_NAME[trainerName] || "interval";
    var diffName = "基礎";
    var st = state.ear.lastStatus || "";
    Object.keys(DIFF).forEach(function (k) { if (st.indexOf(k) >= 0) diffName = k; });
    var diff = DIFF[diffName] || "basic";
    var extra = "";
    if (trainer === "interval") {
      try {
        var rec = JSON.parse(localStorage.getItem("listening-lab-settings-v1") || "{}");
        var ids = rec && rec.setup && rec.setup.interval && rec.setup.interval.intervalIds;
        if (ids && ids.length) extra = ":iv" + hash(ids.slice().sort().join(","));
      } catch (e) {}
    }
    var mode = trainer + ":" + diff + extra;
    var key = mode + "|" + score + "|" + state.ear.start;
    if (state.ear.offered === key) return;
    state.ear.offered = key;
    var elapsed = state.ear.start ? Date.now() - state.ear.start : 0;
    showPending({
      mode: mode,
      label: trainerName + "・測驗・" + diffName,
      correct: Number(m[1]),
      total: Number(m[2]),
      timeMs: elapsed
    });
    state.ear.active = false;
  }

  function tick() {
    if (TOOL === "ear") watchEar();
    else watchRhythm();
  }

  function start() {
    restoreMode();
    mount();
    var obs = new MutationObserver(function () {
      if (!document.getElementById("lb-root")) mount();
      tick();
    });
    obs.observe(document.documentElement, {childList:true, subtree:true, attributes:true, attributeFilter:["aria-pressed","data-correct"]});
    setInterval(function () {
      if (!document.getElementById("lb-root")) mount();
      tick();
    }, 800);
    tick();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
