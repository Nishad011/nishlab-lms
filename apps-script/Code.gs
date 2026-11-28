/* NISHLAB LMS file service (Google Apps Script web app)
   - upload: stores a student's file in the owner's Drive (private folder per user)
   - download: returns a file only if Firestore security rules let the caller read the document that points to it
   - mailRecording: emails a new class recording to the batch's students (admin or batch trainer only)
   - notify: welcome mail + owner alert on signup, trainer-approved mail, batch-added mail (each sent once, caller verified by Firebase token)
   Deploy: Execute as Me, access Anyone. */
var PROJECT = 'nishlab-lms';
var API_KEY = 'AIzaSyANtAy5s9-IfcUzg1YnZZ4-xVtfpwpXCHw'; // Firebase web key (public by design)
var ROOT_NAME = 'NISHLAB LMS Uploads';
var MAX_BYTES = 20 * 1024 * 1024;
var EXT = ['stp','step','igs','iges','pdf','png','jpg','jpeg','zip','7z','rar','wbpz','dwg','dxf','sldprt','sldasm','slddrw','txt'];
var LMS_URL = 'https://lms.nishlabcreations.online/app.html';

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function doGet() { return out_({ ok: true, service: 'NISHLAB LMS files' }); }
function doPost(e) {
  try {
    var d = JSON.parse(e.postData.contents);
    if (d.action === 'upload') return out_(upload_(d));
    if (d.action === 'download') return out_(download_(d));
    if (d.action === 'mailRecording') return out_(mail_(d));
    if (d.action === 'notify') return out_(notify_(d));
    return out_({ ok: false, error: 'Unknown request.' });
  } catch (err) { return out_({ ok: false, error: String(err && err.message || err) }); }
}

function who_(token) {
  if (!token) return null;
  var r = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + API_KEY, { method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: token }), muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return null;
  var u = JSON.parse(r.getContentText()).users;
  return u && u[0] ? { uid: u[0].localId, email: u[0].email } : null;
}
// Reads a Firestore document as the caller, so the security rules decide what they may see.
function fsGet_(path, token) {
  var h = {}; if (token) h.Authorization = 'Bearer ' + token;
  var r = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents/' + path, { headers: h, muteHttpExceptions: true });
  return r.getResponseCode() === 200 ? JSON.parse(r.getContentText()) : null;
}
function val_(f) {
  if (!f) return '';
  if ('stringValue' in f) return f.stringValue;
  if ('booleanValue' in f) return f.booleanValue;
  if ('integerValue' in f) return Number(f.integerValue);
  if ('arrayValue' in f) return (f.arrayValue.values || []).map(val_);
  if ('mapValue' in f) { var o = {}, m = f.mapValue.fields || {}; for (var k in m) o[k] = val_(m[k]); return o; }
  return '';
}
function folderFor_(uid) {
  var p = PropertiesService.getScriptProperties(), rid = p.getProperty('ROOT'), root;
  try { root = rid ? DriveApp.getFolderById(rid) : null; } catch (e) { root = null; }
  if (!root) { var it = DriveApp.getFoldersByName(ROOT_NAME); root = it.hasNext() ? it.next() : DriveApp.createFolder(ROOT_NAME); p.setProperty('ROOT', root.getId()); }
  var sub = root.getFoldersByName(uid);
  return sub.hasNext() ? sub.next() : root.createFolder(uid);
}

function upload_(d) {
  var u = who_(d.token); if (!u) throw new Error('Please sign in again.');
  var name = String(d.name || 'file').replace(/[\\\/:*?"<>|]+/g, '_').slice(0, 120);
  var ext = name.split('.').pop().toLowerCase();
  if (EXT.indexOf(ext) < 0) throw new Error('That file type is not allowed.');
  var bytes = Utilities.base64Decode(d.data || '');
  if (!bytes.length) throw new Error('The file is empty.');
  if (bytes.length > MAX_BYTES) throw new Error('The file is larger than 20 MB.');
  var f = folderFor_(u.uid).createFile(Utilities.newBlob(bytes, d.mime || 'application/octet-stream', name));
  f.setDescription(u.uid);
  return { ok: true, fileId: f.getId() };
}

function download_(d) {
  var path = String(d.docPath || '');
  var course = /^courses\/[A-Za-z0-9_\-]+\/resources\/[A-Za-z0-9_\-]+$/.test(path);
  if (!course && !/^(submissions|portfolio)\/[A-Za-z0-9_\-]+$/.test(path)) throw new Error('Bad request.');
  var doc = fsGet_(path, d.token || '');
  if (!doc || !doc.fields) throw new Error('You do not have access to this file.');
  var fid = val_(doc.fields.fileId);
  if (!fid || fid !== d.fileId) throw new Error('This file is not attached to that record.');
  var f = DriveApp.getFileById(fid);
  if (!course && f.getDescription() !== val_(doc.fields.studentId)) throw new Error('This file does not belong to that student.');
  if (f.getSize() > MAX_BYTES) throw new Error('File too large.');
  var b = f.getBlob();
  return { ok: true, name: f.getName(), mime: b.getContentType(), data: Utilities.base64Encode(b.getBytes()) };
}

// Student contact details live in batches/{id}/roster (admin and batch trainer only); older batches may still carry them on the batch itself.
function roster_(bid, token, legacy) {
  var out = [], r = fsGet_('batches/' + bid + '/roster', token);
  ((r && r.documents) || []).forEach(function (d) {
    var f = d.fields || {}; out.push({ uid: val_(f.uid), name: val_(f.name), email: val_(f.email), phone: val_(f.phone) });
  });
  var have = {}; out.forEach(function (x) { have[x.uid] = 1; });
  (legacy || []).forEach(function (x) { if (x && x.uid && !have[x.uid]) out.push(x); });
  return out;
}

function esc_(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function mail_(d) {
  var u = who_(d.token); if (!u) throw new Error('Please sign in again.');
  var bid = String(d.batchId || ''); if (!/^[A-Za-z0-9_\-]+$/.test(bid)) throw new Error('Bad request.');
  var batch = fsGet_('batches/' + bid, d.token); if (!batch) throw new Error('Batch not found.');
  var fl = batch.fields || {}, allowed = val_(fl.trainerId) === u.uid;
  if (!allowed) { var me = fsGet_('users/' + u.uid, d.token); allowed = !!(me && me.fields && val_(me.fields.role) === 'admin'); }
  if (!allowed) throw new Error('Only the batch trainer or admin can email students.');
  var url = String(d.url || ''); if (!/^https:\/\/\S+$/.test(url)) throw new Error('Bad link.');
  var topic = String(d.topic || 'Class recording').slice(0, 140), date = String(d.date || '');
  var course = val_(fl.courseTitle) || 'your course', students = roster_(bid, d.token, val_(fl.students)), sent = 0, seen = {};
  students.forEach(function (s) {
    var em = s && s.email; if (!em || seen[em] || !/^\S+@\S+$/.test(em)) return; seen[em] = 1;
    var first = String(s.name || '').split(' ')[0] || 'there';
    MailApp.sendEmail({
      to: em, name: 'NISHLAB CREATIONS', replyTo: 'nishad@nishlabcreations.com',
      subject: 'New class recording: ' + topic,
      htmlBody: '<div style="font-family:Arial,sans-serif;font-size:15px;color:#1d1e42;max-width:520px">' +
        '<p>Hi ' + esc_(first) + ',</p><p>The recording of your <b>' + esc_(course) + '</b> class is ready' + (date ? ' (' + esc_(date) + ')' : '') + ':</p>' +
        '<p style="font-size:17px"><b>' + esc_(topic) + '</b></p>' +
        '<p><a href="' + esc_(url) + '" style="background:#7f4ce6;color:#fff;padding:10px 20px;border-radius:999px;text-decoration:none;display:inline-block">Watch recording</a></p>' +
        '<p style="color:#555">You can also find every recording in the LMS: <a href="' + LMS_URL + '#/b/' + esc_(bid) + '/rec">Class recordings</a>.</p>' +
        '<p>Keep practising,<br>NISHLAB CREATIONS</p></div>'
    });
    sent++;
  });
  return { ok: true, sent: sent };
}


/* ---------- notifications (signup, approval, batch added) ---------- */
var OWNER = 'nishad@nishlabcreations.com';
var SUPPORT_PHONE = '+91 84240 99617';
var BRAND_ADDR = 'Shop No.1, Fanta Galaxy, Antophill, Wadala East, Mumbai - 400037';

function once_(key) { // true the first time a key is seen, false afterwards
  var p = PropertiesService.getScriptProperties();
  if (p.getProperty(key)) return false;
  p.setProperty(key, String(Date.now()));
  return true;
}
function role_(f) { return f && f.fields ? String(val_(f.fields.role) || '') : ''; }

// Branded HTML shell shared by every notification mail.
function shell_(title, sub, body, cta) {
  var wa = 'https://wa.me/' + SUPPORT_PHONE.replace(/\D/g, '');
  return '<div style="margin:0;padding:24px 12px;background:#eef1f8;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#1c2540">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" align="center" style="max-width:600px;width:100%;background:#ffffff;border-radius:18px;overflow:hidden">' +
    '<tr><td style="background:#141b4d;background-image:linear-gradient(135deg,#141b4d 0%,#2a2f8f 60%,#4b3fd0 100%);padding:28px 32px">' +
    '<div style="font-size:19px;font-weight:700;letter-spacing:.4px;color:#ffffff">NISHLAB <span style="color:#ff6bb5">LMS</span></div>' +
    '<div style="font-size:11px;letter-spacing:1.6px;color:#b9c0ff;text-transform:uppercase;margin-top:2px">CAD &middot; CAE Training</div>' +
    '<h1 style="margin:22px 0 6px;font-size:26px;line-height:1.25;color:#ffffff;font-weight:700">' + title + '</h1>' +
    (sub ? '<p style="margin:0;font-size:15px;line-height:1.6;color:#d6dbff">' + sub + '</p>' : '') + '</td></tr>' +
    '<tr><td style="padding:22px 32px 6px;font-size:14.5px;line-height:1.6;color:#1c2540">' + body + '</td></tr>' +
    (cta ? '<tr><td style="padding:14px 32px 8px" align="center"><a href="' + esc_(cta[1]) + '" style="display:inline-block;background:#4b3fd0;background-image:linear-gradient(135deg,#3b35c4,#6a4bff);color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:13px 34px;border-radius:12px">' + esc_(cta[0]) + ' &rarr;</a></td></tr>' : '') +
    '<tr><td style="padding:16px 32px 6px" align="center"><p style="margin:0 0 10px;font-size:13.5px;color:#3a4468">Need help with login, software or your batch?</p>' +
    '<a href="' + wa + '" style="display:inline-block;background:#1fa855;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;padding:10px 24px;border-radius:10px">💬 WhatsApp us: ' + SUPPORT_PHONE + '</a></td></tr>' +
    '<tr><td style="padding:20px 32px 26px"><div style="border-top:1px solid #e6e9f8;padding-top:16px;text-align:center;font-size:12px;line-height:1.7;color:#8087a6">' +
    '<b style="color:#141b4d">NISHLAB CREATIONS</b> &middot; Online CAD / CAE Training Institute<br>' + BRAND_ADDR + '<br>' +
    '<a href="mailto:' + OWNER + '" style="color:#3b35c4;text-decoration:none">' + OWNER + '</a> &middot; <a href="https://nishlabcreations.online" style="color:#3b35c4;text-decoration:none">nishlabcreations.online</a><br>' +
    '<span style="font-size:11px">You are receiving this because of an account action on lms.nishlabcreations.online.</span></div></td></tr></table></div>';
}
function steps_(arr) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">' + arr.map(function (t, i) {
    return '<tr><td width="28" valign="top" style="padding:6px 0;font-weight:700;color:#6a4bff">' + (i + 1) + '</td><td style="padding:6px 0">' + t + '</td></tr>';
  }).join('') + '</table>';
}
function kv_(rows) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6ff;border:1px solid #dfe4fb;border-radius:14px;padding:6px 16px;margin:8px 0">' + rows.filter(function (r) { return r[1]; }).map(function (r) {
    return '<tr><td style="padding:7px 0;color:#6a7396;width:120px;font-size:14px">' + r[0] + '</td><td style="padding:7px 0;font-weight:600;font-size:14px">' + r[1] + '</td></tr>';
  }).join('') + '</table>';
}
function send_(to, subject, html, text) {
  MailApp.sendEmail({ to: to, name: 'NISHLAB CREATIONS', replyTo: OWNER, subject: subject, htmlBody: html, body: text || subject });
}

function notify_(d) {
  var u = who_(d.token); if (!u) throw new Error('Please sign in again.');
  var type = String(d.type || '');
  if (type === 'signup') return nSignup_(u, d);
  if (type === 'approved') return nApproved_(u, d);
  if (type === 'batchAdded') return nBatch_(u, d);
  throw new Error('Unknown notification.');
}

// Sent by the new user's own browser right after sign-up. Goes only to the signed-in address.
function nSignup_(u, d) {
  var me = fsGet_('users/' + u.uid, d.token);
  if (!me || !me.fields) throw new Error('Account not ready yet.');
  var role = role_(me), name = String(val_(me.fields.name) || 'there'), phone = String(val_(me.fields.phone) || '');
  var first = esc_(name.split(' ')[0] || 'there');
  if (!u.email || !/^\S+@\S+$/.test(u.email)) throw new Error('No email on this account.');
  if (!once_('wel_' + u.uid)) return { ok: true, sent: 0 };
  var lms = LMS_URL;
  if (role === 'trainer') {
    send_(u.email, 'Your NISHLAB trainer account is waiting for approval',
      shell_('Welcome, ' + first + '!', 'Your trainer account has been created.',
        '<p>Our admin will review and approve it shortly. You will get another email the moment it is approved. After that you can see your batches, mark attendance, add recordings and review student work.</p>' +
        steps_(['Keep your phone handy, we may call to confirm your details.', 'Once approved, sign in and open <b>Batches</b>.', 'Add the class meeting link in your batch <i>Settings</i>.']), ['Open the LMS', lms]));
    send_(OWNER, 'Trainer waiting for approval: ' + name,
      shell_('New trainer signup', 'Approval needed',
        kv_([['Name', esc_(name)], ['Email', esc_(u.email)], ['Phone', esc_(phone || '-')]]) + '<p>Open People &rarr; Trainers and press <b>Approve</b>.</p>', ['Review trainer', lms + '#/people/trainers']));
  } else {
    send_(u.email, 'Welcome to NISHLAB LMS, ' + name.split(' ')[0],
      shell_('Welcome, ' + first + '! 🎉', 'Your learning account is ready.',
        '<p>Everything for your course lives here: the day-wise plan, class recordings, assignments, attendance and your certificate.</p>' +
        '<p><b>Next steps</b></p>' + steps_([
          '<b>Wait for your batch:</b> we add you to your batch and send the class timing and meeting link. If you have already paid, this happens within a day.',
          '<b>Install the course software</b> before Day 1. Install guides and links are under <i>Course resources</i> in your dashboard.',
          '<b>Check your setup:</b> laptop or PC with 8 GB RAM or more, a mouse, headphones and a stable internet connection.',
          '<b>Complete your profile</b> with your name exactly as it should appear on your certificate.']) +
        '<div style="background:#fff8ec;border:1px solid #f6dfae;border-radius:14px;padding:14px 18px;margin:14px 0;font-size:13.5px;line-height:1.65;color:#4b3b10"><b style="color:#7a5200">4 habits of top students</b><br>&bull; Attend live and on time, attendance is tracked<br>&bull; Practise the same day and submit that day\'s assignment<br>&bull; Name files clearly (Name_Day3.sldprt) and keep a backup<br>&bull; Stuck? Ask in class or message us early</div>', ['Open my dashboard', lms]));
    send_(OWNER, 'New student signup: ' + name,
      shell_('New student signup', 'Add them to a batch',
        kv_([['Name', esc_(name)], ['Email', esc_(u.email)], ['Phone', esc_(phone || '-')]]) + '<p>Open a batch &rarr; Students &rarr; Add student. They get the batch mail automatically.</p>', ['Open students', lms + '#/people/students']));
  }
  return { ok: true, sent: 1 };
}

// Admin approves a trainer. The target must really be approved in Firestore before we say so.
function nApproved_(u, d) {
  var tid = String(d.uid || ''); if (!/^[A-Za-z0-9]+$/.test(tid)) throw new Error('Bad request.');
  var me = fsGet_('users/' + u.uid, d.token);
  if (role_(me) !== 'admin') throw new Error('Only the admin can send this.');
  var t = fsGet_('users/' + tid, d.token);
  if (!t || !t.fields || role_(t) !== 'trainer' || val_(t.fields.isApproved) !== true) throw new Error('That trainer is not approved.');
  var em = String(val_(t.fields.email) || ''); if (!/^\S+@\S+$/.test(em)) throw new Error('No email for that trainer.');
  if (!once_('apr_' + tid)) return { ok: true, sent: 0 };
  var name = String(val_(t.fields.name) || 'there');
  send_(em, 'Your NISHLAB trainer account is approved',
    shell_('You are approved, ' + esc_(name.split(' ')[0]) + '! ✅', 'Your trainer account is now active.',
      '<p>You can now sign in and start teaching:</p>' + steps_(['Open <b>Batches</b> to see the batches assigned to you.', 'Add the class meeting link in the batch <i>Settings</i> (one link for the whole course).', 'Mark attendance after every class and add the recording in the <i>Recordings</i> tab.', 'Review submissions in the <i>Submissions</i> tab.']), ['Sign in', LMS_URL]));
  return { ok: true, sent: 1 };
}

// Admin or the batch trainer adds a student to a batch. Batch details come from Firestore as the caller.
function nBatch_(u, d) {
  var bid = String(d.batchId || ''), sid = String(d.uid || '');
  if (!/^[A-Za-z0-9_\-]+$/.test(bid) || !/^[A-Za-z0-9]+$/.test(sid)) throw new Error('Bad request.');
  var batch = fsGet_('batches/' + bid, d.token); if (!batch) throw new Error('Batch not found.');
  var fl = batch.fields || {}, allowed = val_(fl.trainerId) === u.uid;
  if (!allowed) allowed = role_(fsGet_('users/' + u.uid, d.token)) === 'admin';
  if (!allowed) throw new Error('Only the batch trainer or admin can send this.');
  if ((val_(fl.studentIds) || []).indexOf(sid) < 0) throw new Error('That student is not in this batch.');
  var stu = roster_(bid, d.token, val_(fl.students)).filter(function (s) { return s && s.uid === sid; })[0];
  if (!stu || !/^\S+@\S+$/.test(stu.email || '')) throw new Error('No email for that student.');
  if (!once_('bat_' + bid + '_' + sid)) return { ok: true, sent: 0 };
  var name = String(stu.name || 'there'), course = val_(fl.courseTitle) || 'your course', meet = String(val_(fl.meetLink) || '');
  var start = String(val_(fl.startDate) || ''), startTxt = start;
  try { if (/^\d{4}-\d{2}-\d{2}$/.test(start)) startTxt = Utilities.formatDate(new Date(start + 'T12:00:00+05:30'), 'Asia/Kolkata', 'EEE, d MMM yyyy'); } catch (e) {}
  var meetHtml = /^https:\/\/\S+$/.test(meet) ? '<a href="' + esc_(meet) + '" style="color:#3b35c4;font-weight:700;text-decoration:none">Join the live class &rarr;</a><br><span style="font-size:12px;color:#6a7396;font-weight:400">Same link for every class. Save it.</span>' : 'We will share it before Day 1';
  send_(stu.email, 'You are added to ' + (val_(fl.name) || course),
    shell_('You are in, ' + esc_(name.split(' ')[0]) + '! 🚀', 'You have been added to your batch.',
      kv_([['Batch', esc_(val_(fl.name) || course)], ['Starts', esc_(startTxt)], ['Timing', esc_(val_(fl.timing))], ['Trainer', esc_(val_(fl.trainerName))], ['Class link', meetHtml]]) +
      '<p><b>Before your first class</b></p>' + steps_(['Install the course software. Guides are under <i>Course resources</i>.', 'Test the class link 10 minutes early on Day 1 with mic and headphones working.', 'Open the <i>Day-wise plan</i> to see every lecture and task.']),
      ['Open my batch', LMS_URL + '#/b/' + bid]));
  return { ok: true, sent: 1 };
}

/** Run once from the editor to preview the welcome mail. Sends to the owner address only. */
function testNotify() {
  send_(OWNER, '[TEST] Welcome mail preview', shell_('Welcome, Demo! 🎉', 'Your learning account is ready.', '<p>This is a preview.</p>' + steps_(['Step one', 'Step two']), ['Open my dashboard', LMS_URL]));
}
