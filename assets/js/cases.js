/* Sentra Technologies - case study dashboards: count-up numbers, bars, rings.
   Without JavaScript, or with reduced motion switched on, every figure simply shows its final value. */
(function () {
  "use strict";
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var panels = document.querySelectorAll(".cs-anim");
  if (!panels.length || reduce || !("IntersectionObserver" in window)) return;

  function fmt(n, dec) {
    return n.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }
  function run(el) {
    var to = parseFloat(el.getAttribute("data-to"));
    var dec = parseInt(el.getAttribute("data-dec") || "0", 10);
    var pre = el.getAttribute("data-pre") || "";
    var suf = el.getAttribute("data-suf") || "";
    var t0 = null, dur = 1400;
    function step(t) {
      if (t0 === null) t0 = t;
      var p = Math.min((t - t0) / dur, 1);
      var e = 1 - Math.pow(1 - p, 3);
      el.textContent = pre + fmt(to * e, dec) + suf;
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  panels.forEach(function (p) {
    p.classList.add("anim-ready");
    p.querySelectorAll(".num").forEach(function (n) {
      n.textContent = (n.getAttribute("data-pre") || "") + "0" + (n.getAttribute("data-suf") || "");
    });
  });

  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (en) {
      if (!en.isIntersecting) return;
      var p = en.target;
      io.unobserve(p);
      p.classList.add("in-view");
      p.querySelectorAll(".num").forEach(run);
    });
  }, { threshold: 0.25 });
  panels.forEach(function (p) { io.observe(p); });
})();
