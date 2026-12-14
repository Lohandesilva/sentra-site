/* Sentra Technologies - live demo page.
   Talks to a small Cloudflare Worker (see demo-setup/SETUP.md) which checks the access code and the on/off
   switch, then hands back a one-off signed URL for the ElevenLabs agent. No API keys live on this page. */
(function () {
  "use strict";

  /* ---- CONFIG: paste your Worker address here (no trailing slash) ---- */
  var WORKER_URL = "https://sentra-demo-gate.contact-sentra-technologies.workers.dev";
  var TOOL_NAME = "log_variation";   /* must match the client tool name in the ElevenLabs agent */
  var MAX_CALL_SECONDS = 240;        /* page-side safety cap; also set a max duration on the agent */

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    form: $("start-form"), code: $("code"), callBtn: $("call-btn"), err: $("err"),
    closed: $("state-closed"), unconf: $("state-unconfigured"),
    live: $("live"), liveLabel: $("live-label"), timer: $("timer"), wave: $("wave"), liveLog: $("live-log"), endBtn: $("end-btn"),
    placeholder: $("placeholder"), working: $("working"), nolog: $("nolog"), result: $("result"),
    doc: $("doc"), notifBody: $("notif-body"), todo: $("todo"), transcript: $("transcript"),
    printBtn: $("print-btn"), againBtn: $("again-btn"), retryBtn: $("retry-btn"), sampleBtn: $("sample-btn"), callbox: $("callbox"), brief: $("brief")
  };

  var conversation = null, logged = null, transcript = [], timerId = null, capId = null, autoEndId = null, finished = false, startedAt = 0, isSample = false;
  var notifData = null, currentTab = "email";

  /* ---------- helpers ---------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function isBlank(x) {
    if (x == null) return true;
    var t = String(x).trim().toLowerCase();
    return !t || /^(not stated|n\/a|na|none stated|unknown|unsure|not provided|not sure|-)$/.test(t);
  }
  function val(x, missing, label) {
    if (isBlank(x)) { if (label) missing.push(label); return '<span class="ns">Not stated</span>'; }
    return esc(String(x).trim());
  }
  function two(n) { return (n < 10 ? "0" : "") + n; }
  function fmtTime(s) { return Math.floor(s / 60) + ":" + two(s % 60); }
  function show(el, on) { el.hidden = !on; }

  function setPanels(which) {
    show(els.placeholder, which === "placeholder");
    show(els.working, which === "working");
    show(els.nolog, which === "nolog");
    show(els.result, which === "result");
  }

  /* ---------- status check ---------- */
  var configured = WORKER_URL.indexOf("YOUR-WORKER") === -1;
  if (!configured) {
    show(els.unconf, true);
    els.callBtn.disabled = true; els.code.disabled = true;
  } else {
    fetch(WORKER_URL + "/status").then(function (r) { return r.json(); }).then(function (j) {
      if (!j.enabled) { show(els.closed, true); els.callBtn.disabled = true; els.code.disabled = true; }
    }).catch(function () { /* leave the form usable; errors show on submit */ });
  }

  /* ---------- starting a call ---------- */
  function showErr(msg) { els.err.textContent = msg; show(els.err, !!msg); }

  els.form.addEventListener("submit", function (e) {
    e.preventDefault();
    showErr("");
    var code = els.code.value.trim();
    if (!code) { showErr("Please enter your demo access code."); return; }
    els.callBtn.disabled = true;
    els.callBtn.textContent = "Checking code...";

    var micPromise = (navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
      ? navigator.mediaDevices.getUserMedia({ audio: true }) : Promise.reject(new Error("nomic"));

    micPromise.then(function (stream) {
      stream.getTracks().forEach(function (t) { t.stop(); });
      return fetch(WORKER_URL + "/session", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: code })
      });
    }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, j: j }; });
    }).then(function (res) {
      if (!res.ok) throw new Error(res.j && res.j.error ? res.j.error : "failed");
      return begin(res.j.signedUrl);
    }).catch(function (err) {
      var m = String(err && err.message || err);
      var map = {
        code_invalid: "That code isn't valid. Check it and try again.",
        code_used: "That code has already been used. Ask Lohan for a new one.",
        code_expired: "That code has expired. Ask Lohan for a new one.",
        demo_off: "The demo is currently closed.",
        limit: "The demo has reached its limit for today. Please try again tomorrow.",
        nomic: "No microphone was found. Please check your device.",
        upstream: "The voice service didn't respond. Please try again in a moment."
      };
      if (/NotAllowed|Permission|denied/i.test(m)) showErr("Microphone access was blocked. Allow it in your browser and try again.");
      else showErr(map[m] || "Couldn't start the call. Please try again.");
      resetForm();
    });
  });

  function resetForm() {
    els.callBtn.disabled = false;
    els.callBtn.textContent = "Call the site-office agent";
  }

  function begin(signedUrl) {
    logged = null; transcript = []; finished = false; isSample = false;
    els.liveLog.innerHTML = "";
    show(els.form, false); show(els.live, true); show(els.brief, true);
    els.liveLabel.textContent = "Connecting...";
    els.wave.classList.remove("speaking");
    setPanels("placeholder");

    var clientTools = {};
    clientTools[TOOL_NAME] = function (params) {
      logged = params || {};
      /* If the agent doesn't hang up by itself, end the call shortly after logging. */
      autoEndId = setTimeout(function () { endCall(); }, 20000);
      return "Variation logged on the demo notice. Tell the caller it is logged, thank them, and end the call.";
    };

    return window.ElevenLabsClient.Conversation.startSession({
      signedUrl: signedUrl,
      connectionType: "websocket",
      clientTools: clientTools,
      onConnect: function () {
        startedAt = Date.now();
        els.liveLabel.textContent = "On the call";
        timerId = setInterval(function () { els.timer.textContent = fmtTime(Math.floor((Date.now() - startedAt) / 1000)); }, 500);
        capId = setTimeout(function () { endCall(); }, MAX_CALL_SECONDS * 1000);
      },
      onDisconnect: function () { finish(); },
      onError: function () { showErr("The call dropped. Please try again."); finish(); },
      onModeChange: function (m) {
        var speaking = m && m.mode === "speaking";
        els.wave.classList.toggle("speaking", speaking);
        els.liveLabel.textContent = speaking ? "Agent speaking" : "Your turn";
      },
      onMessage: function (m) {
        if (!m || !m.message) return;
        var role = (m.role === "user" || m.source === "user") ? "you" : "agent";
        transcript.push({ role: role, text: m.message });
        var li = document.createElement("li");
        li.className = role;
        li.innerHTML = "<b>" + (role === "you" ? "You" : "Site office") + "</b>" + esc(m.message);
        els.liveLog.appendChild(li);
        els.liveLog.scrollTop = els.liveLog.scrollHeight;
      }
    }).then(function (c) { conversation = c; });
  }

  function endCall() {
    if (conversation) { try { conversation.endSession(); } catch (e) { finish(); } }
    else finish();
  }
  els.endBtn.addEventListener("click", endCall);

  function finish() {
    if (finished) return;
    finished = true;
    clearInterval(timerId); clearTimeout(capId); clearTimeout(autoEndId);
    conversation = null;
    show(els.live, false);
    els.wave.classList.remove("speaking");
    if (logged) {
      setPanels("working");
      setTimeout(function () { render(logged, transcript, false); }, 1600);
    } else {
      setPanels("nolog");
    }
    resetForm();
  }

  /* ---------- rendering the notice ---------- */
  function parseWorkers(s) {
    var rows = [];
    if (isBlank(s)) return rows;
    String(s).split(/;|\n/).forEach(function (part) {
      part = part.trim(); if (!part) return;
      var bits = part.split("|").map(function (b) { return b.trim(); });
      if (bits.length < 2) bits = part.split(/\s+-\s+|,\s*/).map(function (b) { return b.trim(); });
      var hoursText = bits.length >= 3 ? bits[2] : (bits[1] || "");
      var hours = parseFloat(String(hoursText).replace(/[^0-9.]/g, ""));
      rows.push({ name: bits[0] || "", trade: bits.length >= 3 ? bits[1] : "", hours: isNaN(hours) ? null : hours, raw: hoursText });
    });
    return rows;
  }

  function render(d, tr, sample) {
    isSample = !!sample;
    var missing = [];
    var now = new Date();
    var ref = "VN-DEMO-" + now.getFullYear() + two(now.getMonth() + 1) + two(now.getDate()) + "-" + two(now.getHours()) + two(now.getMinutes());
    var stamp = now.toLocaleString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
    var workers = parseWorkers(d.workers);
    var total = 0, allNum = workers.length > 0;
    workers.forEach(function (w) { if (w.hours == null) allNum = false; else total += w.hours; });
    var totalTxt = allNum ? (Math.round(total * 100) / 100) + " hrs" : "";

    var wrote = /^(yes|received|confirmed|written|in writing)/i.test(String(d.written_confirmation || "").trim());
    var verbal = isBlank(d.instruction_method) || /verbal|phone|call|word|told|said/i.test(String(d.instruction_method));
    var delay = !isBlank(d.delay_impact) && !/^(no|nil|none|no delay|nothing)/i.test(String(d.delay_impact).trim());

    var rowsHtml = workers.length ? workers.map(function (w) {
      return "<tr><td>" + (w.name ? esc(w.name) : '<span class="ns">Not stated</span>') + "</td><td>" + (w.trade ? esc(w.trade) : "&ndash;") +
        '</td><td class="n">' + (w.hours != null ? w.hours : esc(w.raw || "")) + "</td></tr>";
    }).join("") : '<tr><td colspan="3"><span class="ns">Not stated</span></td></tr>';
    if (!workers.length) missing.push("Workers and hours");

    var html =
      '<div class="doc-head"><div><h3 id="doc-title">Variation notice</h3><div class="ref">' + esc(ref) + " &middot; logged " + esc(stamp) + "</div></div>" +
      '<span class="badge">Draft &middot; written confirmation required</span></div>' +

      '<section class="doc-sec"><h4>Job</h4><dl class="kv">' +
      '<div><dt>Project name / code</dt><dd>' + val(d.project, missing, "Project name or code") + "</dd></div>" +
      '<div><dt>Subcontractor</dt><dd>' + val(d.subcontractor, missing, "Subcontractor") + "</dd></div>" +
      '<div><dt>Reported by</dt><dd>' + val(d.reported_by, missing, "Who reported it") + "</dd></div>" +
      '<div><dt>Location / area</dt><dd>' + val(d.location, missing, "Location") + "</dd></div>" +
      "</dl></section>" +

      '<section class="doc-sec"><h4>Instruction</h4><dl class="kv">' +
      '<div><dt>Instructed by</dt><dd>' + val(d.instructed_by, missing, "Who instructed it") + "</dd></div>" +
      '<div><dt>How it was instructed</dt><dd>' + val(d.instruction_method, missing, "How it was instructed") + "</dd></div>" +
      '<div><dt>Reference (SI / RFI / email)</dt><dd>' + val(d.instruction_reference, missing, "Instruction reference") + "</dd></div>" +
      '<div><dt>Written confirmation</dt><dd>' + (isBlank(d.written_confirmation) ? "Not yet received" : esc(d.written_confirmation)) + "</dd></div>" +
      "</dl></section>" +

      '<section class="doc-sec"><h4>Description of variation</h4><p>' + val(d.description, missing, "Description of the work") + "</p>" +
      '<dl class="kv" style="margin-top:14px"><div class="full"><dt>Reason / cause</dt><dd>' + val(d.reason, missing, "Reason for the variation") + "</dd></div></dl></section>" +

      '<section class="doc-sec"><h4>Labour</h4><table><thead><tr><th>Worker</th><th>Trade</th><th class="n">Hours</th></tr></thead><tbody>' + rowsHtml + "</tbody>" +
      (totalTxt ? '<tfoot><tr><td colspan="2">Total labour</td><td class="n">' + esc(totalTxt) + "</td></tr></tfoot>" : "") + "</table></section>" +

      '<section class="doc-sec"><h4>Materials and plant</h4><dl class="kv">' +
      '<div><dt>Materials</dt><dd>' + val(d.materials, missing, "Materials") + "</dd></div>" +
      '<div><dt>Plant / equipment</dt><dd>' + val(d.plant, missing, "Plant or equipment") + "</dd></div>" +
      "</dl></section>" +

      '<section class="doc-sec"><h4>Time and cost</h4><dl class="kv">' +
      '<div><dt>Delay to the works</dt><dd>' + val(d.delay_impact, missing, "Delay impact") + "</dd></div>" +
      '<div><dt>Cost</dt><dd>To be priced from the labour, materials and plant above</dd></div>' +
      "</dl></section>" +

      '<div class="doc-foot">Drawn up from a recorded voice call. ' + (isSample ? "SAMPLE DATA, not from a real call. " : "") +
      "Demonstration only: this notice has not been sent or saved to any system.</div>";

    els.doc.innerHTML = html;

    /* notification */
    var shortDesc = isBlank(d.description) ? "variation" : String(d.description).trim().replace(/\s+/g, " ");
    if (shortDesc.length > 70) shortDesc = shortDesc.slice(0, 67).replace(/\s+\S*$/, "") + "...";
    var projTxt = isBlank(d.project) ? "project not stated" : String(d.project).trim();
    notifData = {
      subject: "Variation logged: " + projTxt + " | " + shortDesc + (totalTxt ? " | " + totalTxt : ""),
      lines: [
        "A variation has been logged from site and needs your attention.",
        "",
        "Job: " + projTxt,
        "Work: " + (isBlank(d.description) ? "not stated" : String(d.description).trim()),
        "Where: " + (isBlank(d.location) ? "not stated" : String(d.location).trim()),
        "Instructed by: " + (isBlank(d.instructed_by) ? "not stated" : String(d.instructed_by).trim()) + (isBlank(d.instruction_method) ? "" : " (" + String(d.instruction_method).trim() + ")"),
        "Labour: " + (workers.length ? workers.map(function (w) { return (w.name || "?") + (w.hours != null ? " " + w.hours + "h" : ""); }).join(", ") + (totalTxt ? " = " + totalTxt : "") : "not stated"),
        "Materials: " + (isBlank(d.materials) ? "not stated" : String(d.materials).trim()),
        "Delay: " + (isBlank(d.delay_impact) ? "not stated" : String(d.delay_impact).trim()),
        "",
        wrote ? "Written confirmation: received." : "Written confirmation: NOT yet received. Please chase before the work is priced."
      ],
      ref: ref, time: now.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })
    };
    drawNotif();

    /* checklist */
    var todo = [];
    if (!wrote) todo.push(['warn', "Get written confirmation" + (verbal ? " (the work was instructed verbally)" : "") + (isBlank(d.instructed_by) ? "" : " from " + esc(String(d.instructed_by).trim())) + ", such as a site instruction or an email."]);
    if (delay) todo.push(['warn', "Delay reported: check the contract's notice requirements for an extension of time."]);
    if (missing.length) todo.push(['warn', "Fill in the missing details: " + esc(missing.join(", ")) + "."]);
    todo.push(['', "Price the variation from the labour, materials and plant."]);
    todo.push(['', "Attach photos and a signed daywork sheet where the contract needs them."]);
    els.todo.innerHTML = "<h3>Still outstanding</h3><ul>" + todo.map(function (t) { return '<li class="' + t[0] + '">' + t[1] + "</li>"; }).join("") + "</ul>";

    /* transcript */
    els.transcript.innerHTML = (tr && tr.length) ? tr.map(function (t) {
      return '<li class="' + t.role + '"><b>' + (t.role === "you" ? "You" : "Site office") + "</b>" + esc(t.text) + "</li>";
    }).join("") : "<li>No transcript for the sample notice.</li>";

    setPanels("result");
    els.doc.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function drawNotif() {
    if (!notifData) return;
    var n = notifData;
    if (currentTab === "email") {
      els.notifBody.innerHTML = '<div class="mail"><div class="mail-h"><div><b>To:</b> Owner; Project Manager</div><div><b>From:</b> Site-office agent (demo)</div><div><b>Subject:</b> ' + esc(n.subject) + '</div></div><div class="mail-b">' + esc(n.lines.join("\n")) + "</div></div>";
    } else {
      var chat = n.lines.filter(function (l) { return l !== ""; });
      chat.splice(0, 1, "*Variation logged* (" + n.ref + ")");
      els.notifBody.innerHTML = '<div class="chat"><div class="bubble">' + esc(chat.join("\n")) + "<small>" + esc(n.time) + "</small></div></div>";
    }
  }
  document.querySelectorAll(".tabs button").forEach(function (b) {
    b.addEventListener("click", function () {
      currentTab = b.getAttribute("data-tab");
      document.querySelectorAll(".tabs button").forEach(function (x) { x.setAttribute("aria-selected", x === b ? "true" : "false"); });
      drawNotif();
    });
  });

  /* ---------- buttons ---------- */
  els.printBtn.addEventListener("click", function () { window.print(); });
  function reset() {
    setPanels("placeholder"); show(els.live, false); show(els.form, true); showErr(""); resetForm();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  els.againBtn.addEventListener("click", reset);
  els.retryBtn.addEventListener("click", reset);

  els.sampleBtn.addEventListener("click", function () {
    render({
      project: "PRJ-2041, Level 3 fit-out", subcontractor: "Sample Subcontractor Pty Ltd", reported_by: "Dave, foreman",
      location: "Level 3, east corridor", instructed_by: "Sam Patel, site supervisor (head contractor)", instruction_method: "Verbal on site",
      instruction_reference: "", written_confirmation: "", description: "Extra bulkhead framing and patching to the east corridor after the services layout changed.",
      reason: "Design change: services re-routed by another trade", workers: "John Smith | carpenter | 6; Mike Jones | labourer | 6; Tom Lee | carpenter | 4",
      materials: "12 sheets of plasterboard, framing and fixings", plant: "Scissor lift, half day", delay_impact: "About half a day lost on the corridor"
    }, [], true);
  });
})();
