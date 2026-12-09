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

  function paint() {
    frame = 0;
    var rect = mark.getBoundingClientRect();
    var reach = rect.width * 0.16;
    var near = py > rect.top - reach && py < rect.bottom + reach;
    letters.forEach(function (el) {
      var r = el.getBoundingClientRect();
      var d = Math.abs(px - (r.left + r.width / 2));
      var pull = near ? Math.exp(-(d * d) / (2 * reach * reach)) : 0;
      // Lighter far away, heaviest under the pointer: the overall width
      // stays close to the resting 700 so the mark never overflows.
      var w = near ? Math.round(560 + 340 * pull) : REST;
      el.style.fontWeight = String(w);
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
