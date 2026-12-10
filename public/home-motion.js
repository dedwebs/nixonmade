// NixonMade home page motion, all optional (the page works without it).
// 1. Scroll reveals: blocks rise in as they come into view. The page only
//    hides them after this script has started watching, so a failure here
//    leaves everything visible.
// 2. Footer wordmark: letters near the pointer get heavier, like type being
//    set by hand, using the variable font's weight axis.
// 3. Recent work: screenshots tilt slightly toward the pointer.
// All of it is skipped for prefers-reduced-motion; 2 and 3 need a mouse.
(function () {
  "use strict";
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  if ("IntersectionObserver" in window) {
    var root = document.documentElement;
    var blocks = document.querySelectorAll(
      ".offer, .case-text, .shot, .pipeline li, .shelf li, .closing > *"
    );
    var rail = document.querySelector(".pipeline");
    var seen = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add(entry.target === rail ? "in-rail" : "in");
        seen.unobserve(entry.target);
      });
    }, { rootMargin: "0px 0px -8% 0px" });
    // Anything already on screen (or above it) shows at once, so nothing
    // flickers on load or after a jump to an anchor.
    var fold = window.innerHeight;
    Array.prototype.forEach.call(blocks, function (el) {
      if (el.getBoundingClientRect().top < fold) el.classList.add("in");
      else seen.observe(el);
    });
    if (rail) {
      if (rail.getBoundingClientRect().top < fold * 0.85) rail.classList.add("in-rail");
      else seen.observe(rail);
    }
    // Safety net that needs no observer: on scroll or resize, show any block
    // that has reached the screen. If the observer never fires, nothing can
    // stay hidden once you scroll to it.
    var pending = 0;
    function sweep() {
      pending = 0;
      var h = window.innerHeight;
      Array.prototype.forEach.call(blocks, function (el) {
        if (!el.classList.contains("in") && el.getBoundingClientRect().top < h) el.classList.add("in");
      });
      if (rail && !rail.classList.contains("in-rail") && rail.getBoundingClientRect().top < h) {
        rail.classList.add("in-rail");
      }
    }
    function onScroll() {
      if (!pending) pending = requestAnimationFrame(sweep);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    window.addEventListener("hashchange", onScroll);

    root.classList.add("reveal");
  }

  if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;

  var mark = document.querySelector(".mark .word");
  var letters = mark ? Array.prototype.slice.call(mark.querySelectorAll(".ch")) : [];
  var REST = 700;
  var weights = letters.map(function () { return REST; });
  var frame = 0;
  var px = 0;
  var py = -1e6;

  function paintMark() {
    if (!mark) return;
    var rect = mark.getBoundingClientRect();
    var reach = rect.width * 0.14;
    var near = py > rect.top - reach && py < rect.bottom + reach;
    if (!near && weights.every(function (w) { return w === REST; })) return;
    // Read every position first, then write, so layout runs once per frame.
    var centers = letters.map(function (el) {
      var r = el.getBoundingClientRect();
      return r.left + r.width / 2;
    });
    letters.forEach(function (el, i) {
      var d = Math.abs(px - centers[i]);
      var pull = near ? Math.exp(-(d * d) / (2 * reach * reach)) : 0;
      // Lighter far away, heaviest under the pointer, so the width stays
      // close to the resting 700 and the mark never overflows.
      var w = near ? Math.round(520 + 380 * pull) : REST;
      if (weights[i] !== w) {
        weights[i] = w;
        el.style.fontWeight = String(w);
      }
    });
  }

  function paint() {
    frame = 0;
    paintMark();
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(paint);
  }

  document.addEventListener("pointermove", function (e) {
    px = e.clientX;
    py = e.clientY;
    schedule();
  }, { passive: true });

  document.addEventListener("pointerleave", function () {
    py = -1e6;
    schedule();
  });

  Array.prototype.forEach.call(document.querySelectorAll(".case-wide .shot"), function (shot) {
    var target = shot.firstElementChild;
    if (!target) return;
    shot.addEventListener("pointermove", function (e) {
      var r = shot.getBoundingClientRect();
      var x = (e.clientX - r.left) / r.width - 0.5;
      var y = (e.clientY - r.top) / r.height - 0.5;
      target.style.setProperty("--ry", (x * 6).toFixed(2) + "deg");
      target.style.setProperty("--rx", (y * -5).toFixed(2) + "deg");
    }, { passive: true });
    shot.addEventListener("pointerleave", function () {
      target.style.setProperty("--ry", "0deg");
      target.style.setProperty("--rx", "0deg");
    });
  });
})();
