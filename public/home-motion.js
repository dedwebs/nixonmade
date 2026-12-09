// NixonMade wordmark: letters near the pointer get heavier, like type being
// set by hand. Uses the variable font's weight axis (400 to 900).
// Skipped for touch-only devices and prefers-reduced-motion.
(function () {
  "use strict";
  var mark = document.querySelector(".mark span[aria-hidden]");
  if (!mark) return;
  if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  var letters = Array.prototype.slice.call(mark.querySelectorAll(".ch"));
  var REST = 700;
  var frame = 0;
  var px = 0;
  var py = 0;
  var weights = letters.map(function () { return REST; });

  function paint() {
    frame = 0;
    var rect = mark.getBoundingClientRect();
    var reach = rect.width * 0.16;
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
      // Lighter far away, heaviest under the pointer: the overall width
      // stays close to the resting 700 so the mark never overflows.
      var w = near ? Math.round(560 + 340 * pull) : REST;
      if (weights[i] !== w) {
        weights[i] = w;
        el.style.fontWeight = String(w);
      }
    });
  }

  function onMove(e) {
    px = e.clientX;
    py = e.clientY;
    if (!frame) frame = requestAnimationFrame(paint);
  }

  document.addEventListener("pointermove", onMove, { passive: true });
  document.addEventListener("pointerleave", function () {
    py = -1e6;
    if (!frame) frame = requestAnimationFrame(paint);
  });
})();
