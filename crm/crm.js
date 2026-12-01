/* NISHLAB CRM — counsellor + admin lead desk
   Firebase project: nishlab-lms (same logins as the LMS)
   Collections: leads/{phoneDigits}, leads/{id}/activity/{auto}, crm/config, users/{uid}  */
(function () {
  "use strict";
  var auth = firebase.auth(), db = firebase.firestore(), FV = firebase.firestore.FieldValue;
  var view = document.getElementById("view");
  var ME = null, ADMIN = false, LEADS = [], TEAM = [], CFG = null, OPEN_ID = null, LIMIT = 150;
  var F = { q: "", stage: "open", source: "", course: "", who: "", sort: "due" };
  /* clean URLs: /crm/leads, /crm/team ... (no # and no .html). BASE is "/crm/" on the LMS host and "/" on a dedicated CRM host. */
  var BASE = location.pathname.indexOf("/crm/") === 0 ? "/crm/" : "/";
  var ROUTES = ["today", "leads", "add", "import", "team", "settings", "interns"];
  var ALL = [], INTERNS = [];
  var IF = { q: "", st: "all", role: "" };
  var HIRE = [{ k: "applied", t: "Applied" }, { k: "screening", t: "Screening" }, { k: "selected", t: "Selected" }, { k: "joined", t: "Joined" }, { k: "rejected", t: "Rejected" }];
  function isIntern(l) { return l.kind === "intern" || l.course === "Intern / Counsellor applicant"; }
  function toPath(r) { var k = String(r).replace(/^#\/?/, ""); return BASE + (ROUTES.indexOf(k) >= 0 ? k : "today"); }
  function curKey() {
    var p = location.pathname; if (p.indexOf(BASE) === 0) p = p.slice(BASE.length);
    p = p.replace(/\/+$/, "").replace(/\.html$/, "");
    return ROUTES.indexOf(p) >= 0 ? p : "today";
  }
  function curHash() { var k = curKey(); return k === "today" ? "#/" : "#/" + k; }
  function normalizeUrl() {
    var h = location.hash;
    if (h && h.indexOf("#/") === 0) history.replaceState(null, "", toPath(h));
    else { var want = toPath("#/" + (curKey() === "today" ? "" : curKey())); if (location.pathname !== want) history.replaceState(null, "", want + location.search); }
  }
  function fixLinks(root) {
    Array.prototype.forEach.call((root || document).querySelectorAll('a[href^="#/"]'), function (a) {
      var r = a.getAttribute("href"); a.setAttribute("data-r", r); a.setAttribute("href", toPath(r));
    });
  }
  function nav(r) { history.pushState(null, "", toPath(r)); route(); }
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[data-r]");
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
    e.preventDefault(); nav(a.getAttribute("data-r"));
  });

  var STAGES = [
    { k: "new", t: "New" }, { k: "noanswer", t: "No answer" }, { k: "interested", t: "Interested" },
    { k: "demo", t: "Demo booked" }, { k: "followup", t: "Follow-up" }, { k: "converted", t: "Converted" }, { k: "lost", t: "Lost" }
  ];
  var SOURCES = ["WhatsApp ad", "Instagram", "Facebook", "Website", "Enrollment form", "UrbanPro", "Referral", "College / TPO", "Walk-in", "Other"];
  var LOST = ["Fees too high", "Not interested", "Joined another institute", "Wrong number", "Not reachable (many tries)", "Timing doesn't suit", "Other"];
  var DEFAULT_CFG = {
    enrollLink: "https://payments.nishlabcreations.online",
    incentive: 0,
    courses: [
      { name: "AutoCAD Complete", fee: 5999 }, { name: "SolidWorks Complete", fee: 7999 },
      { name: "Advanced SolidWorks – SPM Design Engineering", fee: 15000 }, { name: "ANSYS Complete", fee: 11999 },
      { name: "CATIA V5", fee: 7999 }, { name: "Creo Parametric", fee: 9999 }, { name: "Fusion 360", fee: 5999 },
      { name: "KeyShot", fee: 3999 }, { name: "Python for Engineers", fee: 3999 }, { name: "Advanced Excel / VBA", fee: 3999 }
    ],
    templates: [
      { t: "Pehla message", b: "Hi {name} 👋 Main {me}, NISHLAB CREATIONS se. Aapne {course} course ke baare me enquiry ki thi. Kya abhi 5 minute baat kar sakte hain? Course, timing aur fees sab samjha denge." },
      { t: "Call nahi laga", b: "Hi {name}, humne aapko {course} course ke liye call kiya tha par baat nahi ho payi. Aapko kab call karein? Ya koi sawaal ho to yahin WhatsApp pe pooch lijiye 🙂" },
      { t: "Fees + enroll link", b: "Hi {name}, {course} ki fees {fee} hai (one-time). Live online classes, recordings, daily assignments aur certificate included hain.\nEnroll karne ke liye: {link}" },
      { t: "Demo reminder", b: "Hi {name}, aapka NISHLAB free demo aaj hai. Apna time confirm kar dijiye, hum Google Meet link bhej denge." },
      { t: "Follow-up", b: "Hi {name}, {course} ke baare me kuch socha? Nayi batch jald start ho rahi hai aur seats limited hain. Koi sawaal ho to bataiye 🙂" },
      { t: "Payment reminder", b: "Hi {name}, aapki {course} seat hold pe hai. Payment complete karne ke liye: {link}\nPayment ke baad screenshot form me upload kar dijiye." }
    ]
  };

  /* ---------- helpers ---------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function today() { return ymd(new Date()); }
  function addDays(n) { var d = new Date(); d.setDate(d.getDate() + n); return ymd(d); }
  function month() { return today().slice(0, 7); }
  function money(n) { return "₹" + Number(n || 0).toLocaleString("en-IN"); }
  function toDate(t) { return !t ? null : t.toDate ? t.toDate() : t.seconds ? new Date(t.seconds * 1000) : new Date(t); }
  function when(t) {
    var d = toDate(t); if (!d) return "";
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) + ", " + d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  }
  function dayLabel(s) {
    if (!s) return "";
    var t = today();
    if (s < t) return '<span class="due-bad">Overdue · ' + esc(shortDate(s)) + "</span>";
    if (s === t) return '<span class="due-today">Today</span>';
    if (s === addDays(1)) return "Tomorrow";
    return esc(shortDate(s));
  }
  function shortDate(s) { var p = s.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString("en-IN", { day: "numeric", month: "short" }); }
  function digits(p) {
    var d = String(p || "").replace(/\D/g, "");
    if (d.length === 11 && d[0] === "0") d = "91" + d.slice(1);
    if (d.length === 10) d = "91" + d;
    return d.length >= 11 && d.length <= 15 ? d : "";
  }
  function prettyPhone(d) { return d && d.indexOf("91") === 0 && d.length === 12 ? "+91 " + d.slice(2, 7) + " " + d.slice(7) : "+" + d; }
  function stageName(k) { var s = STAGES.filter(function (x) { return x.k === k; })[0]; return s ? s.t : k; }
  function isOpen(l) { return l.stage !== "converted" && l.stage !== "lost"; }
  function first(n) { return String(n || "").trim().split(/\s+/)[0] || ""; }
  function feeOf(course) { var c = (CFG.courses || []).filter(function (x) { return x.name === course; })[0]; return c ? money(c.fee) : ""; }
  function toast(t, bad) {
    var el = document.createElement("div"); el.className = "toast" + (bad ? " err" : ""); el.textContent = t;
    document.body.appendChild(el); setTimeout(function () { el.remove(); }, bad ? 5000 : 2600);
  }
  function friendly(e) {
    var c = (e && e.code) || "";
    if (/permission-denied/.test(c)) return "Permission denied. If you are the admin, publish the latest Firestore rules (firestore.rules in the LMS repo).";
    if (/unavailable|network/.test(c)) return "No internet connection. Try again.";
    return (e && e.message) || "Something went wrong.";
  }
  function teamName(uid) { if (!uid) return "Unassigned"; if (uid === ME.uid) return ME.name || "Me"; var u = TEAM.filter(function (x) { return x.id === uid; })[0]; return u ? u.name : "Unknown"; }
  function fill(tpl, l) {
    return tpl.replace(/\{name\}/g, first(l.name) || "")
      .replace(/\{course\}/g, l.course || "CAD/CAE")
      .replace(/\{fee\}/g, feeOf(l.course) || "")
      .replace(/\{link\}/g, CFG.enrollLink || "")
      .replace(/\{me\}/g, first(ME.name));
  }
  function waLink(l, text) { return "https://wa.me/" + l.id + (text ? "?text=" + encodeURIComponent(text) : ""); }
  function activeTeam() { return TEAM.filter(function (u) { return u.role === "counsellor" && u.isApproved && u.crmActive !== false; }); }
  function openCounts() {
    var m = {}; activeTeam().forEach(function (u) { m[u.id] = 0; });
    LEADS.forEach(function (l) { if (isOpen(l) && m[l.assignedTo] != null) m[l.assignedTo]++; });
    return m;
  }
  function pickLeastLoaded(m) {
    var best = "", n = Infinity;
    Object.keys(m).forEach(function (k) { if (m[k] < n) { n = m[k]; best = k; } });
    if (best) m[best]++;
    return best;
  }
  function courseOptions(sel, withBlank) {
    return (withBlank ? '<option value="">Not decided</option>' : "") + (CFG.courses || []).map(function (c) {
      return '<option' + (c.name === sel ? " selected" : "") + ">" + esc(c.name) + "</option>";
    }).join("") + (sel && !(CFG.courses || []).some(function (c) { return c.name === sel; }) ? "<option selected>" + esc(sel) + "</option>" : "");
  }
  function opts(list, sel) { return list.map(function (x) { return "<option" + (x === sel ? " selected" : "") + ">" + esc(x) + "</option>"; }).join(""); }
  function log(id, type, text) {
    return db.collection("leads/" + id + "/activity").add({ type: type, text: text, by: ME.uid, byName: ME.name || ME.email, at: FV.serverTimestamp() });
  }
  function patch(id, data) {
    data.updatedAt = FV.serverTimestamp(); data.updatedBy = ME.uid;
    return db.doc("leads/" + id).update(data);
  }

  /* ---------- boot ---------- */
  auth.onAuthStateChanged(async function (u) {
    if (!u) { location.href = BASE; return; }
    try {
      var s = await db.doc("users/" + u.uid).get();
      var p = s.exists ? s.data() : null;
      ME = Object.assign({ uid: u.uid, email: u.email }, p || {});
      showWho();
      if (!p) return gate("No profile found", "Your login works but there is no team profile for " + u.email + ". Ask the admin.");
      ADMIN = p.role === "admin";
      if (!ADMIN && p.role !== "counsellor") return gate("CRM is for the NISHLAB team", 'This account is a ' + esc(p.role) + ' account. Students and trainers use the <a href="../app.html">LMS</a>.');
      if (!ADMIN && !p.isApproved) return gate("Waiting for approval", "Your counsellor account is created. The admin will approve it shortly, then refresh this page.");
      if (!ADMIN && p.crmActive === false) return gate("Access paused", "Your CRM access is paused. Talk to the admin.");
      var c = await db.doc("crm/config").get();
      CFG = Object.assign({}, DEFAULT_CFG, c.exists ? c.data() : {});
      if (ADMIN) {
        var us = await db.collection("users").where("role", "in", ["counsellor", "admin"]).get();
        TEAM = us.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
        if (!c.exists) db.doc("crm/config").set(DEFAULT_CFG).catch(function () {});
      }
      normalizeUrl();
      buildNav();
      listen();
      window.addEventListener("popstate", route);
    } catch (e) { view.innerHTML = '<div class="err-box">' + esc(friendly(e)) + "</div>"; }
  });
  function gate(t, html) { view.innerHTML = '<div class="card" style="max-width:560px;margin:30px auto"><h2>' + esc(t) + '</h2><p class="muted" style="margin-top:8px">' + html + "</p></div>"; }
  function showWho() {
    $("#who").hidden = false;
    $("#userName").textContent = ME.name || ME.email;
    $("#roleChip").textContent = ME.role === "admin" ? "Admin" : "Counsellor";
    $("#avatar").textContent = String(ME.name || ME.email || "?").trim().split(/\s+/).map(function (w) { return w[0]; }).slice(0, 2).join("").toUpperCase();
    $("#signOut").onclick = function () { auth.signOut().then(function () { location.href = BASE; }); };
  }
  function buildNav() {
    var items = [["#/", "🏠", "Today"], ["#/leads", "📋", "Leads"], ["#/add", "➕", "Add"]];
    if (ADMIN) items.push(["#/interns", "🎓", "Interns"], ["#/import", "📥", "Import"], ["#/team", "👥", "Team"], ["#/settings", "⚙️", "Settings"]);
    $("#nav").innerHTML = items.map(function (i) { return '<a href="' + i[0] + '">' + i[2] + "</a>"; }).join("");
    $("#bnav").innerHTML = items.map(function (i) { return '<a href="' + i[0] + '"><span aria-hidden="true">' + i[1] + "</span>" + i[2] + "</a>"; }).join("");
    fixLinks(document);
  }
  var firstLoad = true;
  function listen() {
    var q = ADMIN ? db.collection("leads") : db.collection("leads").where("assignedTo", "==", ME.uid);
    q.onSnapshot(function (s) {
      ALL = s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      LEADS = ALL.filter(function (l) { return !isIntern(l); });
      INTERNS = ALL.filter(isIntern);
      if (firstLoad) { firstLoad = false; route(); return; }
      var h = curHash();
      var typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && view.contains(document.activeElement);
      if ((h === "#/" || h === "#/leads" || h === "#/team" || h === "#/interns") && !typing) route(true);
    }, function (e) { view.innerHTML = '<div class="err-box">' + esc(friendly(e)) + "</div>"; });
  }
  function route(keepScroll) {
    var h = curHash();
    $$(".cnav a, .cbottom a").forEach(function (a) { a.setAttribute("aria-current", a.getAttribute("data-r") === h ? "page" : "false"); });
    var y = window.scrollY;
    try {
      if (h === "#/leads") pageLeads();
      else if (h === "#/add") pageAdd();
      else if (h === "#/interns" && ADMIN) pageInterns();
      else if (h === "#/import" && ADMIN) pageImport();
      else if (h === "#/team" && ADMIN) pageTeam();
      else if (h === "#/settings" && ADMIN) pageSettings();
      else pageToday();
    } catch (e) { view.innerHTML = '<div class="err-box">' + esc(friendly(e)) + "</div>"; }
    fixLinks(view);
    if (keepScroll === true) window.scrollTo(0, y); else window.scrollTo(0, 0);
  }

  /* ---------- lead card ---------- */
  function card(l) {
    var meta = ['<span class="st st-' + esc(l.stage) + '">' + esc(stageName(l.stage)) + "</span>"];
    if (l.course) meta.push(esc(l.course));
    if (l.source) meta.push("· " + esc(l.source));
    if (l.nextFollowUp && isOpen(l)) meta.push("· 📅 " + dayLabel(l.nextFollowUp));
    if (ADMIN) meta.push("· 👤 " + esc(teamName(l.assignedTo)));
    return '<div class="lead" role="button" tabindex="0" data-id="' + esc(l.id) + '">' +
      '<div><div class="nm">' + esc(l.name || "No name") + '</div><div class="small muted">' + esc(prettyPhone(l.id)) + "</div></div>" +
      '<div class="acts"><a class="icon-btn call" data-call="' + esc(l.id) + '" href="tel:+' + esc(l.id) + '" aria-label="Call">📞</a>' +
      '<a class="icon-btn wa" data-wa="' + esc(l.id) + '" href="' + esc(waLink(l)) + '" target="_blank" rel="noopener" aria-label="WhatsApp">💬</a></div>' +
      '<div class="meta">' + meta.join(" ") + "</div></div>";
  }
  function list(arr, emptyText) {
    if (!arr.length) return '<div class="empty">' + esc(emptyText) + "</div>";
    return '<div class="leads">' + arr.map(card).join("") + "</div>";
  }
  function wireCards(root) {
    $$(".lead", root).forEach(function (el) {
      el.onclick = function () { openLead(el.dataset.id); };
      el.onkeydown = function (e) { if (e.key === "Enter") openLead(el.dataset.id); };
    });
    $$("[data-call]", root).forEach(function (a) { a.onclick = function (e) { e.stopPropagation(); quickContact(a.dataset.call, "call"); }; });
    $$("[data-wa]", root).forEach(function (a) { a.onclick = function (e) { e.stopPropagation(); quickContact(a.dataset.wa, "whatsapp"); }; });
  }
  function quickContact(id, type) {
    var l = byId(id); if (!l) return;
    patch(id, { lastContactAt: FV.serverTimestamp(), contactCount: FV.increment(1) }).catch(function () {});
    log(id, type, type === "call" ? "Called" : "Opened WhatsApp chat").catch(function () {});
  }
  function byId(id) { return ALL.filter(function (l) { return l.id === id; })[0]; }

  /* ---------- Today ---------- */
  function pageToday() {
    var t = today(), m = month();
    var open = LEADS.filter(isOpen);
    var mine = ADMIN ? open : open;
    var overdue = mine.filter(function (l) { return l.nextFollowUp && l.nextFollowUp < t; }).sort(byDue);
    var due = mine.filter(function (l) { return l.nextFollowUp === t; });
    var fresh = mine.filter(function (l) { return l.stage === "new"; }).sort(byNewest);
    var freshRest = fresh.filter(function (l) { return !(l.nextFollowUp && l.nextFollowUp <= t); });
    var conv = LEADS.filter(function (l) { return l.stage === "converted" && l.convertedMonth === m; });
    var myConv = ADMIN ? conv : conv;
    var revenue = myConv.reduce(function (a, l) { return a + (Number(l.amount) || 0); }, 0);
    var html = '<div class="phead"><div><h1>Hi ' + esc(first(ME.name) || "there") + ' 👋</h1><p>' +
      (ADMIN ? "All leads across the team." : "Your leads and follow-ups for today.") + '</p></div><a class="btn" href="#/add">+ Add lead</a></div>' +
      '<div class="kpis">' +
      '<a class="kpi bad" href="#/leads" data-f="overdue"><b>' + overdue.length + "</b><small>Overdue follow-ups</small></a>" +
      '<a class="kpi warn" href="#/leads" data-f="today"><b>' + due.length + "</b><small>Due today</small></a>" +
      '<a class="kpi" href="#/leads" data-f="new"><b>' + fresh.length + "</b><small>New, not contacted</small></a>" +
      '<div class="kpi ok"><b>' + myConv.length + "</b><small>Admissions this month" + (revenue ? " · " + money(revenue) : "") +
      (!ADMIN && CFG.incentive ? "<br>Incentive: " + money(myConv.length * CFG.incentive) : "") + "</small></div></div>";
    if (ADMIN) {
      var un = open.filter(function (l) { return !l.assignedTo; }).length;
      if (un) html += '<div class="warn-box" style="margin-bottom:14px">' + un + ' open leads are not assigned to anyone. <a href="#/import">Assign them</a> from Import → "Assign unassigned leads".</div>';
      html += teamTable(true);
    }
    html += '<div class="sec-t"><h3>Overdue</h3></div>' + list(overdue, "Nothing overdue. 👍") +
      '<div class="sec-t"><h3>Today</h3></div>' + list(due, "No follow-ups planned for today.") +
      '<div class="sec-t"><h3>New leads to contact</h3></div>' + list(freshRest.slice(0, 30), fresh.length ? "All new leads are in the lists above." : "No new leads waiting.");
    view.innerHTML = html;
    wireCards(view);
    $$("[data-f]", view).forEach(function (a) { a.onclick = function () { F.stage = a.dataset.f; }; });
  }
  function byDue(a, b) { return (a.nextFollowUp || "9999") < (b.nextFollowUp || "9999") ? -1 : 1; }
  function byNewest(a, b) { return (toDate(b.createdAt) || 0) - (toDate(a.createdAt) || 0); }
  function byUpdated(a, b) { return (toDate(b.updatedAt) || 0) - (toDate(a.updatedAt) || 0); }

  /* ---------- Leads ---------- */
  function filtered() {
    var t = today(), q = F.q.toLowerCase().trim(), qd = q.replace(/\D/g, "");
    var arr = LEADS.filter(function (l) {
      if (F.stage === "open" && !isOpen(l)) return false;
      if (F.stage === "overdue" && !(isOpen(l) && l.nextFollowUp && l.nextFollowUp < t)) return false;
      if (F.stage === "today" && !(isOpen(l) && l.nextFollowUp === t)) return false;
      if (STAGES.some(function (s) { return s.k === F.stage; }) && l.stage !== F.stage) return false;
      if (F.source && l.source !== F.source) return false;
      if (F.course && l.course !== F.course) return false;
      if (F.who && (l.assignedTo || "none") !== F.who) return false;
      if (q) {
        var hay = [l.name, l.course, l.city, l.email, l.lastNote, l.source].join(" ").toLowerCase();
        if (hay.indexOf(q) < 0 && !(qd.length >= 4 && l.id.indexOf(qd) >= 0)) return false;
      }
      return true;
    });
    arr.sort(F.sort === "new" ? byNewest : F.sort === "updated" ? byUpdated : function (a, b) {
      var x = isOpen(a) && a.nextFollowUp ? a.nextFollowUp : "9999", y = isOpen(b) && b.nextFollowUp ? b.nextFollowUp : "9999";
      return x === y ? byNewest(a, b) : x < y ? -1 : 1;
    });
    return arr;
  }
  function pageLeads() {
    var t = today();
    var count = function (fn) { return LEADS.filter(fn).length; };
    var tabs = [["open", "Open", count(isOpen)], ["overdue", "Overdue", count(function (l) { return isOpen(l) && l.nextFollowUp && l.nextFollowUp < t; })],
      ["today", "Today", count(function (l) { return isOpen(l) && l.nextFollowUp === t; })]]
      .concat(STAGES.map(function (s) { return [s.k, s.t, count(function (l) { return l.stage === s.k; })]; }))
      .concat([["all", "All", LEADS.length]]);
    var arr = filtered();
    var srcs = SOURCES.concat(LEADS.map(function (l) { return l.source; })).filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    view.innerHTML = '<div class="phead"><div><h1>Leads</h1><p>' + arr.length + " shown</p></div>" +
      '<div class="row"><a class="btn" href="#/add">+ Add lead</a>' + (ADMIN ? '<button class="btn line" id="csv" type="button">Export CSV</button>' : "") + "</div></div>" +
      '<div class="stage-tabs">' + tabs.map(function (x) { return '<button type="button" data-s="' + x[0] + '" aria-pressed="' + (F.stage === x[0]) + '">' + esc(x[1]) + " · " + x[2] + "</button>"; }).join("") + "</div>" +
      '<div class="filters"><input id="q" type="search" placeholder="Search name, number, course, note" value="' + esc(F.q) + '">' +
      '<select id="fsrc"><option value="">All sources</option>' + opts(srcs, F.source) + "</select>" +
      '<select id="fcourse"><option value="">All courses</option>' + courseOptions(F.course) + "</select>" +
      (ADMIN ? '<select id="fwho"><option value="">Everyone</option><option value="none"' + (F.who === "none" ? " selected" : "") + ">Unassigned</option>" +
        TEAM.map(function (u) { return '<option value="' + esc(u.id) + '"' + (F.who === u.id ? " selected" : "") + ">" + esc(u.name) + "</option>"; }).join("") + "</select>" : "") +
      '<select id="fsort"><option value="due"' + (F.sort === "due" ? " selected" : "") + '>Follow-up date</option><option value="new"' + (F.sort === "new" ? " selected" : "") + '>Newest</option><option value="updated"' + (F.sort === "updated" ? " selected" : "") + ">Recently updated</option></select></div>" +
      '<div id="lst">' + list(arr.slice(0, LIMIT), "No leads match.") + "</div>" +
      (arr.length > LIMIT ? '<p style="text-align:center;margin-top:14px"><button class="btn line" id="more" type="button">Show more</button></p>' : "");
    // if a filter was set from code to a value that is not a course, keep the page usable
    if (F.course && !$("#fcourse").value) F.course = "";
    wireCards(view);
    $$(".stage-tabs button", view).forEach(function (b) { b.onclick = function () { F.stage = b.dataset.s; LIMIT = 150; pageLeads(); }; });
    var qT;
    $("#q").oninput = function (e) { clearTimeout(qT); qT = setTimeout(function () { F.q = e.target.value; refreshList(); }, 200); };
    $("#fsrc").onchange = function (e) { F.source = e.target.value; pageLeads(); };
    $("#fcourse").onchange = function (e) { F.course = e.target.value; pageLeads(); };
    $("#fsort").onchange = function (e) { F.sort = e.target.value; pageLeads(); };
    if ($("#fwho")) $("#fwho").onchange = function (e) { F.who = e.target.value; pageLeads(); };
    if ($("#more")) $("#more").onclick = function () { LIMIT += 150; pageLeads(); };
    if ($("#csv")) $("#csv").onclick = function () { exportCsv(arr); };
  }
  function refreshList() { var arr = filtered(); $("#lst").innerHTML = list(arr.slice(0, LIMIT), "No leads match."); $(".phead p", view).textContent = arr.length + " shown"; wireCards($("#lst")); }
  function exportCsv(arr) {
    var cols = ["Name", "Phone", "Course", "Source", "City", "Email", "Stage", "Follow-up", "Assigned to", "Amount", "Lost reason", "Last note", "Created"];
    var rows = arr.map(function (l) {
      return [l.name, "+" + l.id, l.course, l.source, l.city, l.email, stageName(l.stage), l.nextFollowUp, teamName(l.assignedTo), l.amount || "", l.lostReason || "", l.lastNote || "", toDate(l.createdAt) ? ymd(toDate(l.createdAt)) : ""];
    });
    var csv = [cols].concat(rows).map(function (r) { return r.map(function (v) { v = String(v == null ? "" : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(","); }).join("\n");
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" }));
    a.download = "nishlab-leads-" + today() + ".csv"; a.click();
  }


  /* ---------- Interns (admin only): job applicants kept apart from students ---------- */
  function roleOf(l) {
    if (l.internRole) return l.internRole;
    var t = String(l.lastNote || "");
    if (/digital marketing/i.test(t)) return "Digital Marketing";
    if (/student management/i.test(t)) return "Student Management";
    if (/counsell?or/i.test(t)) return "Academic Counsellor";
    return "Not specified";
  }
  function hireOf(l) { return l.hireStage || "applied"; }
  function internsFiltered() {
    var q = IF.q.toLowerCase().trim(), qd = q.replace(/\D/g, "");
    return INTERNS.filter(function (l) {
      if (IF.st !== "all" && hireOf(l) !== IF.st) return false;
      if (IF.role && roleOf(l) !== IF.role) return false;
      if (q) { var hay = [l.name, l.lastNote, roleOf(l)].join(" ").toLowerCase(); if (hay.indexOf(q) < 0 && !(qd.length >= 4 && l.id.indexOf(qd) >= 0)) return false; }
      return true;
    }).sort(byNewest);
  }
  function internCard(l) {
    return '<div class="lead" data-iid="' + esc(l.id) + '"><div><div class="nm">' + esc(l.name || "No name") + '</div><div class="small muted">' + esc(prettyPhone(l.id)) + "</div></div>" +
      '<div class="acts"><a class="icon-btn call" href="tel:+' + esc(l.id) + '" aria-label="Call">📞</a>' +
      '<a class="icon-btn wa" href="' + esc(waLink(l)) + '" target="_blank" rel="noopener" aria-label="WhatsApp">💬</a></div>' +
      '<div class="meta"><span class="st st-new">' + esc(roleOf(l)) + "</span> " +
      '<select class="hire" data-hid="' + esc(l.id) + '" aria-label="Status" style="margin:0 6px">' + HIRE.map(function (h) { return '<option value="' + h.k + '"' + (hireOf(l) === h.k ? " selected" : "") + ">" + h.t + "</option>"; }).join("") + "</select>" +
      (l.lastContact ? "· last contact " + esc(l.lastContact) : "") +
      (l.lastNote ? '<div class="small muted" style="margin-top:6px;white-space:normal">' + esc(String(l.lastNote).slice(0, 160)) + "</div>" : "") + "</div></div>";
  }
  function pageInterns() {
    var count = function (k) { return INTERNS.filter(function (l) { return hireOf(l) === k; }).length; };
    var roles = ["Digital Marketing", "Academic Counsellor", "Student Management", "Not specified"];
    var arr = internsFiltered();
    view.innerHTML = '<div class="phead"><div><h1>Interns</h1><p>Job applicants — kept separate from students and leads. ' + arr.length + " shown</p></div></div>" +
      '<div class="stage-tabs">' + [["all", "All", INTERNS.length]].concat(HIRE.map(function (h) { return [h.k, h.t, count(h.k)]; })).map(function (x) {
        return '<button type="button" data-hs="' + x[0] + '" aria-pressed="' + (IF.st === x[0]) + '">' + esc(x[1]) + " · " + x[2] + "</button>"; }).join("") + "</div>" +
      '<div class="filters"><input id="iq" type="search" placeholder="Search name, number, note" value="' + esc(IF.q) + '">' +
      '<select id="irole"><option value="">All roles</option>' + opts(roles, IF.role) + "</select></div>" +
      '<div id="ilst">' + (arr.length ? '<div class="leads">' + arr.slice(0, 200).map(internCard).join("") + "</div>" : '<div class="empty">No applicants match.</div>') + "</div>";
    $$(".stage-tabs button", view).forEach(function (b) { b.onclick = function () { IF.st = b.dataset.hs; pageInterns(); }; });
    $("#irole").onchange = function (e) { IF.role = e.target.value; pageInterns(); };
    var qT; $("#iq").oninput = function (e) { clearTimeout(qT); qT = setTimeout(function () { IF.q = e.target.value; pageInterns(); $("#iq").focus(); }, 250); };
    $$(".hire", view).forEach(function (sel) {
      sel.onclick = function (e) { e.stopPropagation(); };
      sel.onchange = function () {
        var id = sel.dataset.hid, v = sel.value;
        patch(id, { hireStage: v }).then(function () { toast("Saved"); }).catch(function (e) { toast(friendly(e), true); });
        log(id, "note", "Intern status → " + v).catch(function () {});
      };
    });
  }

  /* ---------- Add lead ---------- */
  function assignSelect(id, def) {
    var ac = activeTeam();
    return '<div class="field"><label class="lbl" for="' + id + '">Assign to</label><select id="' + id + '">' +
      '<option value="auto"' + (def === "auto" ? " selected" : "") + ">Auto (counsellor with fewest open leads)</option>" +
      ac.map(function (u) { return '<option value="' + esc(u.id) + '">' + esc(u.name) + "</option>"; }).join("") +
      '<option value="' + esc(ME.uid) + '">Me (' + esc(ME.name || "admin") + ")</option>" +
      '<option value="">Unassigned</option></select></div>';
  }
  function pageAdd() {
    view.innerHTML = '<div class="phead"><div><h1>Add lead</h1><p>One number = one lead. Duplicates are caught automatically.</p></div></div>' +
      '<form class="card" id="af" style="max-width:620px" novalidate>' +
      '<div class="grid2"><div class="field"><label class="lbl" for="an">Name</label><input id="an" autocomplete="off"></div>' +
      '<div class="field"><label class="lbl" for="ap">WhatsApp / phone *</label><input id="ap" type="tel" inputmode="tel" placeholder="98765 43210"></div></div>' +
      '<div class="grid2"><div class="field"><label class="lbl" for="ac">Course interested in</label><select id="ac">' + courseOptions("", true) + "</select></div>" +
      '<div class="field"><label class="lbl" for="as">Source</label><select id="as">' + opts(SOURCES, "WhatsApp ad") + "</select></div></div>" +
      '<div class="grid2"><div class="field"><label class="lbl" for="aci">City</label><input id="aci"></div>' +
      '<div class="field"><label class="lbl" for="ae">Email</label><input id="ae" type="email" inputmode="email"></div></div>' +
      '<div class="grid2"><div class="field"><label class="lbl" for="af2">First follow-up</label><input id="af2" type="date" value="' + today() + '"></div>' +
      (ADMIN ? assignSelect("aa", "auto") : "<div></div>") + "</div>" +
      '<div class="field"><label class="lbl" for="ano">Note</label><textarea id="ano" placeholder="What did they ask? Timing, budget, background…"></textarea></div>' +
      '<div id="amsg" hidden></div><button class="btn" id="ago" type="submit">Save lead</button></form>';
    $("#af").onsubmit = async function (e) {
      e.preventDefault();
      var m = $("#amsg"), show = function (t, ok) { m.hidden = false; m.className = ok ? "ok-box" : "err-box"; m.innerHTML = t; };
      var id = digits($("#ap").value);
      if (!id) return show("Enter a valid phone number (10 digits, or with country code).");
      $("#ago").disabled = true;
      try {
        var ex = null, other = false;
        try { var s = await db.doc("leads/" + id).get(); if (s.exists) ex = s; } catch (err) { if (/permission/.test(err.code || "")) other = true; else throw err; }
        if (other) { $("#ago").disabled = false; return show("This number is already in the CRM with another counsellor. Ask the admin if it should move to you."); }
        if (ex) {
          $("#ago").disabled = false;
          show('This number is already a lead: <b>' + esc(ex.data().name || prettyPhone(id)) + "</b> (" + esc(teamName(ex.data().assignedTo)) + '). <button class="btn sm line" type="button" id="openEx">Open it</button>');
          $("#openEx").onclick = function () { openLead(id); };
          return;
        }
        var assignTo = ME.uid;
        if (ADMIN) { var v = $("#aa").value; assignTo = v === "auto" ? (pickLeastLoaded(openCounts()) || ME.uid) : v; }
        var note = $("#ano").value.trim();
        var b = db.batch();
        b.set(db.doc("leads/" + id), {
          name: $("#an").value.trim(), course: $("#ac").value, source: $("#as").value, city: $("#aci").value.trim(), email: $("#ae").value.trim(),
          stage: "new", nextFollowUp: $("#af2").value || today(), assignedTo: assignTo, lastNote: note, contactCount: 0,
          createdAt: FV.serverTimestamp(), createdBy: ME.uid, updatedAt: FV.serverTimestamp(), updatedBy: ME.uid
        });
        b.set(db.collection("leads/" + id + "/activity").doc(), { type: "created", text: "Lead added" + (ADMIN && assignTo !== ME.uid ? " and assigned to " + teamName(assignTo) : "") + (note ? ". Note: " + note : ""), by: ME.uid, byName: ME.name || ME.email, at: FV.serverTimestamp() });
        await b.commit();
        toast("Lead saved");
        $("#af").reset(); $("#af2").value = today(); m.hidden = true;
        $("#ago").disabled = false;
        if (assignTo === ME.uid) openLead(id);
      } catch (err) { $("#ago").disabled = false; show(esc(friendly(err))); }
    };
  }

  /* ---------- Lead sheet ---------- */
  function closeSheet() { OPEN_ID = null; $("#sheet").hidden = true; $("#sheetBg").hidden = true; document.body.style.overflow = ""; route(true); }
  $("#sheetBg").onclick = closeSheet;
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && OPEN_ID) closeSheet(); });

  async function openLead(id, editMode) {
    var l = byId(id);
    if (!l) { try { var s = await db.doc("leads/" + id).get(); if (s.exists) l = Object.assign({ id: id }, s.data()); } catch (e) {} }
    if (!l) return toast("Lead not found", true);
    OPEN_ID = id;
    var sh = $("#sheet");
    sh.hidden = false; $("#sheetBg").hidden = false; document.body.style.overflow = "hidden";
    if (editMode) return editSheet(l);
    var isConv = l.stage === "converted", isLost = l.stage === "lost";
    sh.innerHTML = '<button class="btn line sm x" type="button" id="shx">✕ Close</button>' +
      "<h2>" + esc(l.name || "No name") + '</h2><p class="muted">' + esc(prettyPhone(l.id)) + ' · <span class="st st-' + esc(l.stage) + '">' + esc(stageName(l.stage)) + "</span></p>" +
      '<div class="big-acts"><a class="btn call" id="bcall" href="tel:+' + esc(l.id) + '">📞 Call</a><a class="btn wa" id="bwa" target="_blank" rel="noopener" href="' + esc(waLink(l)) + '">💬 WhatsApp</a></div>' +
      '<label class="lbl">Stage</label><div class="stage-pick">' + STAGES.map(function (s) { return '<button type="button" data-st="' + s.k + '" aria-pressed="' + (l.stage === s.k) + '">' + esc(s.t) + "</button>"; }).join("") + "</div>" +
      '<div id="convBox" class="card" style="margin-bottom:14px" ' + (isConv ? "" : "hidden") + '><div class="grid2"><div class="field"><label class="lbl" for="cc">Course joined</label><select id="cc">' + courseOptions(l.course, true) + '</select></div><div class="field"><label class="lbl" for="camt">Amount paid (₹)</label><input id="camt" type="number" inputmode="numeric" value="' + esc(l.amount || "") + '"></div></div><button class="btn sm" id="convSave" type="button">Save admission</button></div>' +
      '<div id="lostBox" class="card" style="margin-bottom:14px" ' + (isLost ? "" : "hidden") + '><div class="field"><label class="lbl" for="lr">Reason</label><select id="lr">' + opts(LOST, l.lostReason || LOST[0]) + '</select></div><button class="btn sm danger" id="lostSave" type="button">Mark as lost</button></div>' +
      (isOpen(l) ? '<label class="lbl" for="fu">Next follow-up</label><div class="row" style="margin-bottom:14px"><input id="fu" type="date" style="flex:1 1 150px;width:auto" value="' + esc(l.nextFollowUp || "") + '">' +
        '<button class="btn line sm" type="button" data-d="1">Tomorrow</button><button class="btn line sm" type="button" data-d="3">+3 days</button><button class="btn line sm" type="button" data-d="7">+1 week</button></div>' : "") +
      '<label class="lbl" for="nt">Add note</label><textarea id="nt" placeholder="What happened on the call? Their questions, budget, timing…"></textarea>' +
      '<p style="margin:8px 0 18px"><button class="btn sm" id="ntSave" type="button">Save note</button></p>' +
      '<details style="margin-bottom:16px"><summary class="lbl" style="cursor:pointer">WhatsApp messages (tap to send)</summary><div class="tpl" style="margin-top:8px">' +
      (CFG.templates || []).map(function (t, i) { return '<a href="' + esc(waLink(l, fill(t.b, l))) + '" target="_blank" rel="noopener" data-tpl="' + i + '"><b>' + esc(t.t) + "</b>" + esc(fill(t.b, l)).replace(/\n/g, "<br>") + "</a>"; }).join("") + "</div></details>" +
      '<dl class="kv"><dt>Course</dt><dd>' + esc(l.course || "—") + (feeOf(l.course) ? " · " + esc(feeOf(l.course)) : "") + "</dd><dt>Source</dt><dd>" + esc(l.source || "—") + "</dd><dt>City</dt><dd>" + esc(l.city || "—") + "</dd><dt>Email</dt><dd>" + esc(l.email || "—") + "</dd>" +
      "<dt>Counsellor</dt><dd>" + esc(teamName(l.assignedTo)) + "</dd><dt>Contacted</dt><dd>" + (l.contactCount || 0) + " times" + (l.lastContactAt ? " · last " + esc(when(l.lastContactAt)) : "") + "</dd><dt>Added</dt><dd>" + esc(when(l.createdAt)) + "</dd>" +
      (isConv ? "<dt>Paid</dt><dd>" + esc(money(l.amount)) + "</dd>" : "") + (isLost ? "<dt>Lost reason</dt><dd>" + esc(l.lostReason || "") + "</dd>" : "") + "</dl>" +
      '<p class="row" style="margin-bottom:18px"><button class="btn line sm" id="edit" type="button">Edit details</button>' +
      (ADMIN ? '<select id="reas" style="width:auto;flex:1 1 180px"><option value="">Move to…</option>' + activeTeam().concat(TEAM.filter(function (u) { return u.id === ME.uid; })).map(function (u) { return '<option value="' + esc(u.id) + '">' + esc(u.name) + "</option>"; }).join("") + '</select><button class="btn danger sm" id="del" type="button">Delete</button>' : "") + "</p>" +
      '<h3 style="margin-bottom:10px">History</h3><ul class="tl" id="tl"><li class="muted">Loading…</li></ul>';
    $("#shx").onclick = closeSheet;
    $("#bcall").onclick = function () { quickContact(id, "call"); };
    $("#bwa").onclick = function () { quickContact(id, "whatsapp"); };
    $$("[data-tpl]", sh).forEach(function (a) {
      a.onclick = function () {
        patch(id, { lastContactAt: FV.serverTimestamp(), contactCount: FV.increment(1) }).catch(function () {});
        log(id, "whatsapp", "Sent WhatsApp: " + CFG.templates[+a.dataset.tpl].t).then(loadHistory).catch(function () {});
      };
    });
    $$("[data-st]", sh).forEach(function (b) {
      b.onclick = async function () {
        var st = b.dataset.st;
        $$("[data-st]", sh).forEach(function (x) { x.setAttribute("aria-pressed", x === b); });
        $("#convBox").hidden = st !== "converted"; $("#lostBox").hidden = st !== "lost";
        if (st === "converted" || st === "lost" || st === l.stage) return;
        var data = { stage: st };
        if (st === "demo" && !l.nextFollowUp) data.nextFollowUp = today();
        await save(data, "Stage: " + stageName(l.stage) + " → " + stageName(st));
      };
    });
    $("#convSave").onclick = function () {
      var amt = Number($("#camt").value);
      if (!amt) return toast("Enter the amount paid", true);
      save({ stage: "converted", course: $("#cc").value || l.course || "", amount: amt, convertedAt: FV.serverTimestamp(), convertedMonth: month(), nextFollowUp: "" },
        "🎉 Admission: " + ($("#cc").value || l.course || "course") + " · " + money(amt));
    };
    $("#lostSave").onclick = function () { save({ stage: "lost", lostReason: $("#lr").value, nextFollowUp: "" }, "Marked lost: " + $("#lr").value); };
    if ($("#fu")) {
      $("#fu").onchange = function (e) { if (e.target.value) save({ nextFollowUp: e.target.value }, "Follow-up set for " + shortDate(e.target.value)); };
      $$("[data-d]", sh).forEach(function (b) { b.onclick = function () { var d = addDays(+b.dataset.d); save({ nextFollowUp: d }, "Follow-up set for " + shortDate(d)); }; });
    }
    $("#ntSave").onclick = async function () {
      var t = $("#nt").value.trim(); if (!t) return;
      $("#ntSave").disabled = true;
      try { await patch(id, { lastNote: t }); await log(id, "note", t); $("#nt").value = ""; toast("Note saved"); loadHistory(); }
      catch (e) { toast(friendly(e), true); }
      $("#ntSave").disabled = false;
    };
    $("#edit").onclick = function () { editSheet(byId(id) || l); };
    if ($("#reas")) $("#reas").onchange = function (e) {
      var to = e.target.value; if (!to) return;
      save({ assignedTo: to }, "Moved to " + teamName(to));
    };
    if ($("#del")) $("#del").onclick = async function () {
      if (!confirm("Delete this lead and its history? This cannot be undone.")) return;
      try {
        var acts = await db.collection("leads/" + id + "/activity").get();
        var b = db.batch(); acts.docs.forEach(function (d) { b.delete(d.ref); }); b.delete(db.doc("leads/" + id)); await b.commit();
        toast("Lead deleted"); closeSheet();
      } catch (e) { toast(friendly(e), true); }
    };
    async function save(data, text) {
      try { await patch(id, data); await log(id, "update", text); toast("Saved"); openLead(id); }
      catch (e) { toast(friendly(e), true); }
    }
    async function loadHistory() {
      try {
        var s = await db.collection("leads/" + id + "/activity").orderBy("at", "desc").limit(60).get();
        if (OPEN_ID !== id || !$("#tl")) return;
        $("#tl").innerHTML = s.docs.length ? s.docs.map(function (d) {
          var a = d.data(); return "<li>" + esc(a.text) + "<small>" + esc(a.byName || "") + " · " + esc(when(a.at) || "just now") + "</small></li>";
        }).join("") : '<li class="muted">No history yet.</li>';
      } catch (e) { if ($("#tl")) $("#tl").innerHTML = '<li class="muted">' + esc(friendly(e)) + "</li>"; }
    }
    loadHistory();
  }
  function editSheet(l) {
    var sh = $("#sheet");
    sh.innerHTML = '<button class="btn line sm x" type="button" id="shx">✕ Close</button><h2>Edit lead</h2><p class="muted" style="margin-bottom:14px">' + esc(prettyPhone(l.id)) + " (the number can't be changed — add a new lead for a new number)</p>" +
      '<div class="field"><label class="lbl" for="en">Name</label><input id="en" value="' + esc(l.name) + '"></div>' +
      '<div class="field"><label class="lbl" for="ec">Course</label><select id="ec">' + courseOptions(l.course, true) + "</select></div>" +
      '<div class="field"><label class="lbl" for="es">Source</label><select id="es">' + opts(SOURCES.indexOf(l.source) < 0 && l.source ? SOURCES.concat([l.source]) : SOURCES, l.source) + "</select></div>" +
      '<div class="grid2"><div class="field"><label class="lbl" for="eci">City</label><input id="eci" value="' + esc(l.city) + '"></div><div class="field"><label class="lbl" for="ee">Email</label><input id="ee" type="email" value="' + esc(l.email) + '"></div></div>' +
      '<div class="row"><button class="btn" id="esave" type="button">Save</button><button class="btn line" id="eback" type="button">Back</button></div>';
    $("#shx").onclick = closeSheet;
    $("#eback").onclick = function () { openLead(l.id); };
    $("#esave").onclick = async function () {
      try {
        await patch(l.id, { name: $("#en").value.trim(), course: $("#ec").value, source: $("#es").value, city: $("#eci").value.trim(), email: $("#ee").value.trim() });
        await log(l.id, "update", "Details edited"); toast("Saved"); openLead(l.id);
      } catch (e) { toast(friendly(e), true); }
    };
  }

  /* ---------- Import (admin) ---------- */
  function csvRows(text) {
    var rows = [], row = [], cur = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === ",") { row.push(cur); cur = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
      else cur += ch;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return c.trim(); }); });
  }
  // CSV exported from Excel/Sheets with a header row (Phone + any of Name, Email, Course, Source, Stage, Follow-up, Amount, Converted month, Note)
  function parseHeaderCsv(text) {
    var rows = csvRows(text.replace(/^\ufeff/, "")); if (rows.length < 2) return null;
    var h = rows[0].map(function (x) { return x.trim().toLowerCase(); });
    var col = function (re) { for (var i = 0; i < h.length; i++) if (re.test(h[i])) return i; return -1; };
    var ip = col(/phone|whatsapp|mobile|number/), is = col(/^stage|status/);
    if (ip < 0 || is < 0) return null;
    var idx = { name: col(/name/), email: col(/mail/), course: col(/course/), source: col(/source/), fu: col(/follow/), amt: col(/amount|paid/), cm: col(/converted/), note: col(/note/) };
    var keys = STAGES.map(function (s) { return s.k; });
    return rows.slice(1).map(function (r) {
      var g = function (i) { return i >= 0 ? String(r[i] || "").trim() : ""; };
      var st = g(is).toLowerCase(); var stObj = STAGES.filter(function (s) { return s.k === st || s.t.toLowerCase() === st; })[0];
      return { raw: g(ip), name: g(idx.name), email: g(idx.email), course: g(idx.course), source: g(idx.source), stage: stObj ? stObj.k : "new",
        nextFollowUp: /^\d{4}-\d{2}-\d{2}$/.test(g(idx.fu)) ? g(idx.fu) : "", amount: Number(g(idx.amt).replace(/[^\d.]/g, "")) || 0,
        convertedMonth: /^\d{4}-\d{2}$/.test(g(idx.cm)) ? g(idx.cm) : "", note: g(idx.note), full: true };
    }).filter(function (x) { return keys.indexOf(x.stage) >= 0; });
  }
  function parseLines(text) {
    var full = parseHeaderCsv(text); if (full) return full;
    var out = [];
    if (/BEGIN:VCARD/i.test(text)) {
      text.split(/END:VCARD/i).forEach(function (card) {
        var fn = (card.match(/^FN[^:]*:(.*)$/mi) || [])[1] || "";
        var tel = (card.match(/^(?:item\d+\.)?TEL[^:]*:(.*)$/mi) || [])[1] || "";
        if (tel) out.push({ name: fn.trim(), raw: tel, course: "" });
      });
      return out;
    }
    text.split(/\r?\n/).forEach(function (line) {
      if (!line.trim()) return;
      var m = line.match(/\+?\d[\d\s\-().]{8,}\d/);
      if (!m) return;
      var rest = line.replace(m[0], " ").split(/[,\t;|]/).map(function (x) { return x.replace(/^["'\s]+|["'\s]+$/g, ""); }).filter(Boolean);
      var course = "", name = "";
      rest.forEach(function (part) {
        var c = matchCourse(part);
        if (c && !course) course = c; else if (!name) name = part;
      });
      out.push({ name: name, raw: m[0], course: course });
    });
    return out;
  }
  function matchCourse(s) {
    var t = s.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!t) return "";
    var keys = [["spm", "Advanced SolidWorks – SPM Design Engineering"], ["solidwork", "SolidWorks Complete"], ["autocad", "AutoCAD Complete"], ["ansys", "ANSYS Complete"],
      ["catia", "CATIA V5"], ["creo", "Creo Parametric"], ["fusion", "Fusion 360"], ["keyshot", "KeyShot"], ["python", "Python for Engineers"], ["excel", "Advanced Excel / VBA"]];
    for (var i = 0; i < keys.length; i++) if (t.indexOf(keys[i][0]) >= 0 && (CFG.courses || []).some(function (c) { return c.name === keys[i][1]; })) return keys[i][1];
    var exact = (CFG.courses || []).filter(function (c) { return c.name.toLowerCase().replace(/[^a-z0-9]/g, "") === t; })[0];
    return exact ? exact.name : "";
  }
  function pageImport() {
    var un = LEADS.filter(function (l) { return isOpen(l) && !l.assignedTo; });
    view.innerHTML = '<div class="phead"><div><h1>Import leads</h1><p>Paste numbers from WhatsApp, Excel or a contacts file. Duplicates are skipped.</p></div></div>' +
      '<div class="card"><div class="field"><label class="lbl" for="it">Paste here — one lead per line: name, number, course (any order)</label>' +
      '<textarea id="it" style="min-height:180px" placeholder="Rahul Sharma, 98765 43210, SolidWorks\n+91 91234 56789\nPriya | 9988776655 | AutoCAD"></textarea></div>' +
      '<div class="field"><label class="lbl" for="if">…or choose a file (.csv, .txt or contacts .vcf)</label><input id="if" type="file" accept=".csv,.txt,.vcf,text/csv,text/plain,text/vcard"></div>' +
      '<div class="grid2"><div class="field"><label class="lbl" for="isrc">Source</label><select id="isrc">' + opts(SOURCES, "WhatsApp ad") + "</select></div>" + assignSelect("iasg", "auto") + "</div>" +
      '<div class="row"><button class="btn line" id="iprev" type="button">Preview</button><button class="btn" id="igo" type="button" disabled>Import</button></div><div id="ires" style="margin-top:14px"></div></div>' +
      '<div class="card"><h3>Assign unassigned leads</h3><p class="muted" style="margin:6px 0 12px">' + un.length + " open leads have no counsellor. Share them out evenly between active counsellors.</p>" +
      '<button class="btn line" id="spread" type="button"' + (un.length && activeTeam().length ? "" : " disabled") + ">Share out " + un.length + " leads</button></div>";
    var rows = [];
    $("#if").onchange = function (e) { var f = e.target.files[0]; if (!f) return; var r = new FileReader(); r.onload = function () { $("#it").value = r.result; preview(); }; r.readAsText(f); };
    $("#iprev").onclick = preview;
    function preview() {
      var have = {}; LEADS.forEach(function (l) { have[l.id] = 1; });
      var seen = {}, dup = 0, bad = 0;
      rows = [];
      parseLines($("#it").value).forEach(function (r) {
        var id = digits(r.raw);
        if (!id) { bad++; return; }
        if (have[id] || seen[id]) { dup++; return; }
        seen[id] = 1; r.id = id; rows.push(r);
      });
      var stc = {}; rows.forEach(function (r) { stc[r.stage || "new"] = (stc[r.stage || "new"] || 0) + 1; });
      $("#ires").innerHTML = '<p><b>' + rows.length + " new</b> (" + Object.keys(stc).map(function (k) { return stageName(k) + " " + stc[k]; }).join(", ") + ") · " + dup + " already in CRM / repeated · " + bad + " invalid numbers</p>" +
        (rows.length ? '<div class="scroll-x" style="max-height:300px;overflow-y:auto;margin-top:10px"><table class="t"><tr><th>Name</th><th>Phone</th><th>Course</th></tr>' +
          rows.slice(0, 300).map(function (r) { return "<tr><td>" + esc(r.name || "—") + "</td><td>" + esc(prettyPhone(r.id)) + "</td><td>" + esc(r.course || "—") + "</td></tr>"; }).join("") + "</table></div>" : "");
      $("#igo").disabled = !rows.length;
    }
    $("#igo").onclick = async function () {
      if (!rows.length) return;
      var mode = $("#iasg").value, src = $("#isrc").value, counts = openCounts();
      if (mode === "auto" && !Object.keys(counts).length) mode = "";
      $("#igo").disabled = true; $("#igo").textContent = "Importing…";
      try {
        var ops = rows.map(function (r) {
          var to = r.stage === "converted" ? "" : mode === "auto" ? pickLeastLoaded(counts) : mode;
          return { r: r, to: to };
        });
        for (var i = 0; i < ops.length; i += 200) {
          var b = db.batch();
          ops.slice(i, i + 200).forEach(function (o) {
            var r = o.r, f = r.full, stg = f ? r.stage : "new";
            var doc = { name: r.name || "", course: r.course || "", source: (f && r.source) || src, city: "", email: r.email || "", stage: stg,
              nextFollowUp: f ? (stg === "converted" || stg === "lost" ? "" : r.nextFollowUp) : today(), assignedTo: stg === "converted" ? "" : o.to,
              lastNote: r.note || "", contactCount: 0, createdAt: FV.serverTimestamp(), createdBy: ME.uid, updatedAt: FV.serverTimestamp(), updatedBy: ME.uid };
            if (stg === "converted") { doc.amount = r.amount || 0; if (r.convertedMonth) doc.convertedMonth = r.convertedMonth; }
            b.set(db.doc("leads/" + r.id), doc);
            b.set(db.collection("leads/" + r.id + "/activity").doc(), { type: "created", text: "Imported (" + doc.source + ")" + (doc.assignedTo ? ", assigned to " + teamName(doc.assignedTo) : "") + (r.note ? ". Note: " + r.note : ""), by: ME.uid, byName: ME.name || ME.email, at: FV.serverTimestamp() });
          });
          await b.commit();
        }
        toast(rows.length + " leads imported");
        nav("#/leads");
      } catch (e) { toast(friendly(e), true); $("#igo").disabled = false; $("#igo").textContent = "Import"; }
    };
    $("#spread").onclick = async function () {
      var counts = openCounts(); if (!Object.keys(counts).length) return;
      $("#spread").disabled = true;
      try {
        for (var i = 0; i < un.length; i += 200) {
          var b = db.batch();
          un.slice(i, i + 200).forEach(function (l) {
            var to = pickLeastLoaded(counts);
            b.update(db.doc("leads/" + l.id), { assignedTo: to, updatedAt: FV.serverTimestamp(), updatedBy: ME.uid });
            b.set(db.collection("leads/" + l.id + "/activity").doc(), { type: "update", text: "Assigned to " + teamName(to), by: ME.uid, byName: ME.name || ME.email, at: FV.serverTimestamp() });
          });
          await b.commit();
        }
        toast("Leads shared out"); pageImport();
      } catch (e) { toast(friendly(e), true); $("#spread").disabled = false; }
    };
  }

  /* ---------- Team (admin) ---------- */
  function stats(uid) {
    var t = today(), m = month(), mine = LEADS.filter(function (l) { return l.assignedTo === uid; });
    var conv = mine.filter(function (l) { return l.stage === "converted" && l.convertedMonth === m; });
    return {
      open: mine.filter(isOpen).length,
      overdue: mine.filter(function (l) { return isOpen(l) && l.nextFollowUp && l.nextFollowUp < t; }).length,
      fresh: mine.filter(function (l) { return l.stage === "new"; }).length,
      conv: conv.length, rev: conv.reduce(function (a, l) { return a + (Number(l.amount) || 0); }, 0)
    };
  }
  function teamTable(compact) {
    var people = TEAM.filter(function (u) { return u.role === "counsellor" ? u.isApproved : true; });
    if (!people.length) return "";
    return '<div class="card" style="margin-bottom:6px"><h3 style="margin-bottom:8px">Team this month</h3><div class="scroll-x"><table class="t"><tr><th>Name</th><th>Open</th><th>Overdue</th><th>Not contacted</th><th>Admissions</th><th>Revenue</th>' + (CFG.incentive ? "<th>Incentive</th>" : "") + "</tr>" +
      people.map(function (u) {
        var s = stats(u.id);
        return "<tr><td>" + esc(u.name) + (u.role === "admin" ? ' <span class="chip">admin</span>' : "") + (u.crmActive === false ? ' <span class="chip warn">paused</span>' : "") + "</td><td>" + s.open + '</td><td class="' + (s.overdue ? "due-bad" : "") + '">' + s.overdue + "</td><td>" + s.fresh + "</td><td><b>" + s.conv + "</b></td><td>" + money(s.rev) + "</td>" + (CFG.incentive ? "<td>" + money(s.conv * CFG.incentive) + "</td>" : "") + "</tr>";
      }).join("") + "</table></div></div>";
  }
  function pageTeam() {
    var cs = TEAM.filter(function (u) { return u.role === "counsellor"; });
    var pending = cs.filter(function (u) { return !u.isApproved; });
    var base = location.origin + BASE;
    view.innerHTML = '<div class="phead"><div><h1>Team</h1><p>Counsellors sign up at <b>' + esc(base) + '</b> → "New counsellor". Approve them here.</p></div><button class="btn line" id="reload" type="button">Refresh</button></div>' +
      (pending.length ? '<div class="card" style="margin-bottom:14px"><h3>Waiting for approval</h3>' + pending.map(function (u) {
        return '<div class="row" style="justify-content:space-between;margin-top:10px"><div><b>' + esc(u.name) + '</b><div class="small muted">' + esc(u.email) + (u.phone ? " · " + esc(u.phone) : "") + '</div></div><div class="row"><button class="btn sm" data-ok="' + esc(u.id) + '" type="button">Approve</button><button class="btn danger sm" data-no="' + esc(u.id) + '" type="button">Reject</button></div></div>';
      }).join("") + "</div>" : "") +
      teamTable() +
      '<div class="card" style="margin-top:14px"><h3 style="margin-bottom:8px">Counsellors</h3>' + (cs.filter(function (u) { return u.isApproved; }).map(function (u) {
        var paused = u.crmActive === false;
        return '<div class="row" style="justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--line)"><div><b>' + esc(u.name) + "</b> " + (paused ? '<span class="chip warn">paused</span>' : '<span class="chip ok">active</span>') + '<div class="small muted">' + esc(u.email) + (u.phone ? " · " + esc(u.phone) : "") + "</div></div>" +
          '<div class="row"><button class="btn line sm" data-pause="' + esc(u.id) + '" type="button">' + (paused ? "Resume" : "Pause") + '</button><button class="btn line sm" data-move="' + esc(u.id) + '" type="button">Move open leads…</button><button class="btn danger sm" data-no="' + esc(u.id) + '" type="button">Remove</button></div></div>';
      }).join("") || '<p class="muted">No approved counsellors yet.</p>') + '<p class="small muted" style="margin-top:10px">Pause = no new auto-assigned leads and no CRM access. Remove = access taken away; their leads stay and can be moved.</p></div>';
    $("#reload").onclick = reloadTeam;
    $$("[data-ok]", view).forEach(function (b) { b.onclick = function () { setUser(b.dataset.ok, { isApproved: true, crmActive: true }, "Approved"); }; });
    $$("[data-no]", view).forEach(function (b) { b.onclick = function () { if (confirm("Remove CRM access for this person?")) setUser(b.dataset.no, { isApproved: false, crmActive: false }, "Access removed"); }; });
    $$("[data-pause]", view).forEach(function (b) {
      b.onclick = function () { var u = TEAM.filter(function (x) { return x.id === b.dataset.pause; })[0]; setUser(u.id, { crmActive: u.crmActive === false }, u.crmActive === false ? "Resumed" : "Paused"); };
    });
    $$("[data-move]", view).forEach(function (b) { b.onclick = function () { moveLeads(b.dataset.move); }; });
  }
  async function reloadTeam() {
    var us = await db.collection("users").where("role", "in", ["counsellor", "admin"]).get();
    TEAM = us.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
    route(true);
  }
  async function setUser(uid, data, msg) {
    try { await db.doc("users/" + uid).update(data); toast(msg); await reloadTeam(); } catch (e) { toast(friendly(e), true); }
  }
  async function moveLeads(from) {
    var open = LEADS.filter(function (l) { return l.assignedTo === from && isOpen(l); });
    if (!open.length) return toast("No open leads to move");
    var others = activeTeam().filter(function (u) { return u.id !== from; });
    var choice = prompt("Move " + open.length + " open leads from " + teamName(from) + ".\nType a number:\n0 = share evenly between others\n" + others.map(function (u, i) { return (i + 1) + " = " + u.name; }).join("\n") + "\n" + (others.length + 1) + " = me");
    if (choice == null || choice === "") return;
    var n = parseInt(choice, 10), counts = openCounts(); delete counts[from];
    if (isNaN(n) || n < 0 || n > others.length + 1) return toast("Not a valid choice", true);
    if (n === 0 && !Object.keys(counts).length) return toast("No other active counsellors", true);
    try {
      for (var i = 0; i < open.length; i += 200) {
        var b = db.batch();
        open.slice(i, i + 200).forEach(function (l) {
          var to = n === 0 ? pickLeastLoaded(counts) : n === others.length + 1 ? ME.uid : others[n - 1].id;
          b.update(db.doc("leads/" + l.id), { assignedTo: to, updatedAt: FV.serverTimestamp(), updatedBy: ME.uid });
          b.set(db.collection("leads/" + l.id + "/activity").doc(), { type: "update", text: "Moved from " + teamName(from) + " to " + teamName(to), by: ME.uid, byName: ME.name || ME.email, at: FV.serverTimestamp() });
        });
        await b.commit();
      }
      toast(open.length + " leads moved");
    } catch (e) { toast(friendly(e), true); }
  }

  /* ---------- Settings (admin) ---------- */
  function pageSettings() {
    view.innerHTML = '<div class="phead"><div><h1>Settings</h1><p>Courses, fees, enroll link, incentive and WhatsApp messages for the whole team.</p></div></div>' +
      '<div class="card"><div class="grid2"><div class="field"><label class="lbl" for="sl">Enroll / payment link</label><input id="sl" value="' + esc(CFG.enrollLink) + '"></div>' +
      '<div class="field"><label class="lbl" for="si">Incentive per admission (₹, 0 = hide)</label><input id="si" type="number" inputmode="numeric" value="' + esc(CFG.incentive || 0) + '"></div></div>' +
      '<div class="field"><label class="lbl" for="sc">Courses — one per line: Course name | fee</label><textarea id="sc" style="min-height:200px">' + esc((CFG.courses || []).map(function (c) { return c.name + " | " + c.fee; }).join("\n")) + "</textarea></div>" +
      '<div class="field"><label class="lbl" for="stp">WhatsApp messages — start each with "## Title". You can use {name} {course} {fee} {link} {me}</label><textarea id="stp" style="min-height:320px">' +
      esc((CFG.templates || []).map(function (t) { return "## " + t.t + "\n" + t.b; }).join("\n\n")) + "</textarea></div>" +
      '<button class="btn" id="ssave" type="button">Save settings</button></div>';
    $("#ssave").onclick = async function () {
      var courses = $("#sc").value.split(/\n/).map(function (line) {
        var p = line.split("|"); var name = (p[0] || "").trim(); var fee = Number(String(p[1] || "").replace(/[^\d.]/g, ""));
        return name ? { name: name, fee: fee || 0 } : null;
      }).filter(Boolean);
      var templates = [], cur = null;
      $("#stp").value.split(/\n/).forEach(function (line) {
        if (/^##\s*/.test(line)) { cur = { t: line.replace(/^##\s*/, "").trim(), b: "" }; templates.push(cur); }
        else if (cur) cur.b += (cur.b ? "\n" : "") + line;
      });
      templates.forEach(function (t) { t.b = t.b.trim(); });
      templates = templates.filter(function (t) { return t.t && t.b; });
      var data = { enrollLink: $("#sl").value.trim(), incentive: Number($("#si").value) || 0, courses: courses, templates: templates };
      try { await db.doc("crm/config").set(data, { merge: true }); CFG = Object.assign({}, CFG, data); toast("Settings saved"); }
      catch (e) { toast(friendly(e), true); }
    };
  }
})();
