(function () {
  "use strict";
  var byId = function (id) { return document.getElementById(id); };
  var openBtn = byId("fretFullBtn");
  var scroller = byId("fretScroll");
  var board = byId("fretboard");
  if (!openBtn || !scroller || !board) return;

  var overlay = document.createElement("div");
  overlay.id = "fretFull";
  overlay.hidden = true;
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "指板全螢幕");
  overlay.innerHTML =
    '<div id="fretFullBar">' +
      '<strong id="fretFullTitle"></strong>' +
      '<label id="fretFullShapeLabel" class="sr-only" for="fretFullShape">指型</label>' +
      '<select id="fretFullShape" aria-label="指型"></select>' +
      '<button type="button" id="fretFullExit" aria-label="離開全螢幕"><span aria-hidden="true">✕</span> 離開全螢幕</button>' +
    '</div>' +
    '<p id="fretFullHint" role="status">請把手機轉橫</p>';
  document.body.appendChild(overlay);
  var title = byId("fretFullTitle");
  var shape = byId("fretFullShape");
  var exitBtn = byId("fretFullExit");
  var patternButtons = [];
  var active = false;
  var saved = null;
  var session = 0;
  var nativeEntered = false;
  var locked = false;

  function patList() {
    return Array.prototype.slice.call(document.querySelectorAll("#patBtns button[data-pattern], #cagedBtns button[data-pattern]")).filter(function (b) {
      return !b.closest("[hidden]");
    });
  }
  function selectedText(id) {
    var s = byId(id);
    return s && s.selectedIndex >= 0 ? s.options[s.selectedIndex].textContent : "";
  }
  function syncInfo() {
    var f = window.__fretboard;
    var quiz = f && f.state.mode === "quiz";
    title.textContent = quiz ? "小測驗" : selectedText("keySel") + " · " + selectedText("scaleSel");
    shape.hidden = !!quiz;
    if (quiz) return;
    patternButtons = patList();
    shape.innerHTML = "";
    patternButtons.forEach(function (b, i) {
      var o = document.createElement("option");
      o.value = String(i);
      var isCaged = b.parentElement && b.parentElement.id === "cagedBtns";
      o.textContent = (isCaged ? "CAGED " : "") + b.textContent;
      shape.appendChild(o);
      if (b.classList.contains("on")) shape.value = String(i);
    });
  }
  shape.addEventListener("change", function () {
    var b = patternButtons[Number(shape.value)];
    if (b) b.click();
    syncInfo();
    layout();
  });

  function layout() {
    if (!active) return;
    var cs = window.getComputedStyle(scroller);
    var w = scroller.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    var h = scroller.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    var rows = board.querySelectorAll(".string-row").length || 6;
    var first = board.querySelector(".string-row");
    var cols = first ? first.querySelectorAll(".cell").length : 17;
    var portrait = window.innerHeight > window.innerWidth && !window.matchMedia("(min-width: 900px)").matches;
    // 直向時仍維持可閱讀的大小，並提示轉橫；轉橫後整個指板放進畫面。
    var lab = w < 500 ? 42 : w < 700 ? 50 : 58;
    var aux = h < 280 ? 16 : 22;
    var cw = (w - lab) / cols;
    var ch = (h - aux * 2) / rows;
    if (portrait) {
      cw = Math.max(cw, 30);
      ch = Math.max(20, ch);
    }
    board.style.setProperty("--lab-w", lab + "px");
    board.style.setProperty("--cell-w", Math.max(1, cw) + "px");
    board.style.setProperty("--cell-h", Math.max(1, ch) + "px");
    board.style.setProperty("--aux-h", aux + "px");
    var wasPortrait = scroller.classList.contains("fret-full-portrait");
    scroller.classList.toggle("fret-full-portrait", portrait);
    if (!portrait) scroller.scrollLeft = 0;
    else if (!wasPortrait) {
      var firstDot = board.querySelector(".dot");
      if (firstDot) {
        var cell = firstDot.parentElement;
        scroller.scrollLeft = Math.max(0, cell.offsetLeft - scroller.offsetLeft - lab - 12);
      }
    }
  }
  function schedule() {
    if (!active) return;
    layout();
    requestAnimationFrame(layout);
  }

  function fullscreenEl() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }
  function leaveNative() {
    if (locked) {
      try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (e) {}
      locked = false;
    }
    if (fullscreenEl() === overlay) {
      try {
        var ex = document.exitFullscreen || document.webkitExitFullscreen;
        var p = ex.call(document);
        if (p && p.catch) p.catch(function () {});
      } catch (e) {}
    }
  }

  function restoreStyle(el, value) {
    if (value === null) el.removeAttribute("style");
    else el.setAttribute("style", value);
  }

  function enter() {
    if (active) return;
    active = true;
    var token = ++session;
    nativeEntered = false;
    saved = {
      x: window.scrollX || window.pageXOffset || 0,
      y: window.scrollY || window.pageYOffset || 0,
      inner: scroller.scrollLeft,
      body: document.body.getAttribute("style"),
      html: document.documentElement.getAttribute("style"),
      board: board.getAttribute("style"),
      parent: scroller.parentNode,
      next: scroller.nextSibling
    };
    saved.snapshot = stateSnapshot();
    saved.placeholder = document.createElement("div");
    saved.placeholder.style.height = scroller.getBoundingClientRect().height + "px";
    saved.placeholder.setAttribute("aria-hidden", "true");
    saved.parent.insertBefore(saved.placeholder, scroller);
    overlay.appendChild(scroller);
    overlay.hidden = false;
    openBtn.setAttribute("aria-expanded", "true");
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    document.body.style.position = "fixed";
    document.body.style.top = (-saved.y) + "px";
    document.body.style.left = (-saved.x) + "px";
    document.body.style.width = "100%";
    syncInfo();
    layout();
    exitBtn.focus({ preventScroll: true });

    var req = overlay.requestFullscreen || overlay.webkitRequestFullscreen;
    if (req) {
      var onEntered = function () {
        if (!active || token !== session) {
          if (!active && fullscreenEl() === overlay) leaveNative();
          return;
        }
        nativeEntered = true;
        try {
          if (screen.orientation && typeof screen.orientation.lock === "function") {
            var lp = screen.orientation.lock("landscape");
            locked = true;
            if (lp && lp.catch) lp.catch(function () { locked = false; });
          }
        } catch (e) { locked = false; }
        schedule();
      };
      try {
        var p = req.call(overlay, { navigationUI: "hide" });
        if (p && typeof p.then === "function") {
          p.then(onEntered).catch(function () { schedule(); });
        }
      } catch (e) { /* 不支援時維持固定滿版畫面 */ }
    }
    schedule();
  }

  function stateSnapshot() {
    var f = window.__fretboard;
    if (!f) return "";
    return JSON.stringify([f.state.pattern, f.state.showAll, f.state.board, f.state.key, f.state.scale]);
  }

  function restoreScroll(s) {
    scroller.scrollLeft = s.inner;
    window.scrollTo({ left: s.x, top: s.y, behavior: "instant" });
  }

  function exit() {
    if (!active) return;
    active = false;
    session++;
    var s = saved;
    saved = null;
    leaveNative();
    nativeEntered = false;
    restoreStyle(board, s.board);
    scroller.classList.remove("fret-full-portrait");
    s.parent.insertBefore(scroller, s.placeholder);
    s.placeholder.remove();
    overlay.hidden = true;
    openBtn.setAttribute("aria-expanded", "false");
    restoreStyle(document.body, s.body);
    restoreStyle(document.documentElement, s.html);
    if (stateSnapshot() !== s.snapshot && window.__fretboard) {
      window.__fretboard.render();
      s.inner = scroller.scrollLeft;
    }
    openBtn.focus({ preventScroll: true });
    restoreScroll(s);
    var token = session;
    requestAnimationFrame(function () {
      if (!active && token === session) restoreScroll(s);
    });
    lastClosed = { s: s, token: token };
  }
  var lastClosed = null;

  function onFullChange() {
    var el = fullscreenEl();
    if (el === overlay) {
      if (!active) { leaveNative(); return; }
      if (!nativeEntered) {
        nativeEntered = true;
        try {
          if (screen.orientation && typeof screen.orientation.lock === "function") {
            var lp = screen.orientation.lock("landscape");
            locked = true;
            if (lp && lp.catch) lp.catch(function () { locked = false; });
          }
        } catch (e) { locked = false; }
      }
      schedule();
    } else if (active && nativeEntered) {
      exit();
    } else if (!active && lastClosed && lastClosed.token === session) {
      restoreScroll(lastClosed.s);
      lastClosed = null;
    }
  }

  openBtn.addEventListener("click", enter);
  exitBtn.addEventListener("click", exit);
  document.addEventListener("fullscreenchange", onFullChange);
  document.addEventListener("webkitfullscreenchange", onFullChange);
  window.addEventListener("resize", schedule);
  window.addEventListener("orientationchange", function () {
    schedule();
    setTimeout(schedule, 250);
  });
  if (window.visualViewport) window.visualViewport.addEventListener("resize", schedule);
  document.addEventListener("keydown", function (e) {
    if (!active) return;
    if (e.key === "Escape" && !byId("namePop")) exit();
    if (e.key === "Tab") {
      var items = Array.prototype.slice.call(overlay.querySelectorAll("button,select")).filter(function (el) {
        return !el.hidden && !el.disabled && el.getClientRects().length;
      });
      if (!items.length) return;
      var first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  overlay.addEventListener("touchmove", function (e) {
    if (!(scroller.classList.contains("fret-full-portrait") && scroller.contains(e.target))) e.preventDefault();
  }, { passive: false });
  if (window.ResizeObserver) {
    var ro = new ResizeObserver(function () { if (active) layout(); });
    ro.observe(scroller);
  }
})();
