/**
 * =====================================================================
 * GIS ATTENDANCE SAAS — COMPLETE GOOGLE SHEETS BACKEND (Code.gs)
 * =====================================================================
 * Works 100% serverless with GitHub Pages frontend!
 *
 * Architecture:
 *   1. Master Google Sheet (auto-created on first run, stored in Script Properties):
 *      - Tenants          (every registered School/Office + its Google Sheet URL/ID)
 *      - Developer_Admins (default: developer@gisattendance.local / ChangeMe@2026)
 *      - Payments         (upgrade & payment records)
 *      - Audit            (platform audit log)
 *
 *   2. Separate Google Sheet per School / Office (auto-created on registration):
 *      Named: "<Org Name> [School/Office] - Attendance DB (<TENANT_CODE>)"
 *      Tabs:
 *        - Organization_Info
 *        - Employees
 *        - Attendance
 *        - Leave_Applications
 *        - Leave_Report (auto-calculated!)
 *        - Geofence_Zones
 *        - Settings
 *
 * How to Update Deployment in Apps Script:
 *   1. Paste this entire file into Code.gs and Save (Ctrl+S).
 *   2. Click "Deploy" -> "Manage deployments" -> Edit (pencil icon)
 *      -> Version: "New version" -> Deploy!
 *   (That keeps the exact same /exec Web App URL!)
 */

var MASTER_SHEET_KEY = 'GIS_MASTER_SHEET_ID';
var DRIVE_FOLDER_ID = ''; // Optional: Drive folder ID for created sheets
var DEFAULT_TRIAL_DAYS = 7;
var DEFAULT_DEV_EMAIL = 'mukeshkumarn02@gmail.com';
var DEFAULT_DEV_PASSWORD = 'ChangeMe@2026';

var MASTER_TABS = {
  Tenants: [
    'tenant_code', 'org_name', 'org_type', 'address', 'owner_name', 'owner_email',
    'owner_mobile', 'password_hash', 'activation_code', 'gsheet_name', 'gsheet_id',
    'gsheet_url', 'plan', 'status', 'trial_days', 'trial_ends_at', 'paid_until',
    'features_json', 'lock_message', 'notice_title', 'notice_message', 'created_at', 'updated_at'
  ],
  Developer_Admins: ['email', 'name', 'password_hash', 'created_at'],
  Payments: ['id', 'tenant_code', 'plan', 'amount_inr', 'payment_ref', 'notes', 'period_days', 'created_by', 'created_at'],
  Audit: ['id', 'actor', 'action', 'target', 'details', 'created_at']
};

var TENANT_TABS = {
  Organization_Info: ['Field', 'Value'],
  Employees: [
    'employee_id', 'name', 'role', 'department', 'mobile', 'email', 'gender',
    'pin_hash', 'status', 'device_id', 'first_login', 'annual_cl', 'used_cl',
    'shift_start', 'shift_end', 'relaxation_minutes', 'admin_enabled', 'created_at', 'updated_at'
  ],
  Attendance: [
    'id', 'employee_id', 'date', 'status', 'in_time', 'out_time', 'in_lat', 'in_lng',
    'in_accuracy', 'in_distance_m', 'in_zone_name', 'out_lat', 'out_lng', 'out_accuracy',
    'out_distance_m', 'device_id', 'remarks', 'manual', 'late_approval', 'late_minutes',
    'overtime_minutes', 'early_checkout_confirmed', 'half_cl', 'updated_by', 'updated_at'
  ],
  Leave_Applications: [
    'id', 'employee_id', 'type', 'from_date', 'to_date', 'days', 'reason',
    'status', 'admin_remarks', 'applied_at', 'reviewed_by', 'reviewed_at'
  ],
  Leave_Report: [
    'Employee ID', 'Name', 'Role', 'Department', 'Status', 'Annual CL', 'Used CL',
    'Remaining CL', 'Approved Leaves', 'Approved Days', 'Pending Leaves', 'Pending Days',
    'Rejected Leaves', 'Half CL Count', 'Present Days', 'Late Count', 'Absent Days'
  ],
  Geofence_Zones: ['id', 'name', 'latitude', 'longitude', 'radius_meters', 'max_accuracy_meters', 'active', 'created_at', 'updated_at'],
  Settings: ['key', 'value']
};

var PLANS = {
  trial: {
    id: 'trial',
    name: '7-Day Free Trial',
    priceInr: 0,
    durationDays: DEFAULT_TRIAL_DAYS,
    features: {
      maxEmployees: 10,
      maxGeofenceZones: 1,
      selfieVerification: false,
      leaveManagement: true,
      excelExport: true,
      multiAdmin: false,
      apiBackup: true,
      customBranding: false,
      deviceLock: true,
      lateApproval: true
    }
  },
  pro: {
    id: 'pro',
    name: 'Pro Paid Plan',
    priceInr: 4999,
    durationDays: 365,
    features: {
      maxEmployees: 200,
      maxGeofenceZones: 10,
      selfieVerification: true,
      leaveManagement: true,
      excelExport: true,
      multiAdmin: true,
      apiBackup: true,
      customBranding: true,
      deviceLock: true,
      lateApproval: true
    }
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise Unlimited',
    priceInr: 14999,
    durationDays: 365,
    features: {
      maxEmployees: 10000,
      maxGeofenceZones: 100,
      selfieVerification: true,
      leaveManagement: true,
      excelExport: true,
      multiAdmin: true,
      apiBackup: true,
      customBranding: true,
      deviceLock: true,
      lateApproval: true
    }
  }
};

function doGet() {
  return jsonOut({
    ok: true,
    mode: 'full-sheets-backend',
    service: 'GIS Attendance SaaS — Google Sheets Backend',
    version: '2.0.0',
    tabs: Object.keys(TENANT_TABS)
  });
}

function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) || '{}';
    var req = JSON.parse(raw);

    // Backward compatibility with legacy Node sync mode
    if (req.action === 'create_org_sheet' || req.action === 'sync_org_sheet') {
      return handleLegacySync(req);
    }

    var method = String(req.method || 'GET').toUpperCase();
    var fullPath = String(req.path || '/api/health');
    var qIndex = fullPath.indexOf('?');
    var pathname = qIndex >= 0 ? fullPath.slice(0, qIndex) : fullPath;
    var query = parseQueryString(qIndex >= 0 ? fullPath.slice(qIndex + 1) : '');
    var body = req.body || {};
    var token = String(req.token || '').trim();

    var result = routeRequest(method, pathname, query, body, token);
    return jsonOut(result);
  } catch (err) {
    return jsonOut({
      ok: false,
      httpStatus: 500,
      error: String(err && err.message ? err.message : err)
    });
  }
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function parseQueryString(qs) {
  var out = {};
  if (!qs) return out;
  qs.split('&').forEach(function (pair) {
    if (!pair) return;
    var idx = pair.indexOf('=');
    var k = decodeURIComponent(idx >= 0 ? pair.slice(0, idx) : pair);
    var v = decodeURIComponent(idx >= 0 ? pair.slice(idx + 1) : '');
    out[k] = v;
  });
  return out;
}

// ─────────────────────── CRYPTO / TOKEN HELPERS ───────────────────────
function sha256Hex(str) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(str || ''), Utilities.Charset.UTF_8);
  return bytes.map(function (b) {
    var v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

function hashSecret(plain) {
  return 'sha256$' + sha256Hex('gis-att-v2$' + String(plain || ''));
}

function verifySecret(plain, stored) {
  return hashSecret(plain) === String(stored || '');
}

function getTokenSecret() {
  var props = PropertiesService.getScriptProperties();
  var s = props.getProperty('GIS_TOKEN_SECRET');
  if (!s) {
    s = Utilities.getUuid() + '-' + Utilities.getUuid();
    props.setProperty('GIS_TOKEN_SECRET', s);
  }
  return s;
}

function signToken(payload) {
  // Employee & Admin Monitor stay logged in on their bound phone until explicit Logout or Device Reset
  var ttlMs = (payload.role === 'employee' || payload.role === 'sub_admin') ? 3650 * 86400000 : 30 * 86400000;
  var exp = Date.now() + ttlMs;
  var data = Object.assign({}, payload, { exp: exp });
  var b64 = Utilities.base64EncodeWebSafe(JSON.stringify(data));
  var sig = Utilities.base64EncodeWebSafe(
    Utilities.computeHmacSha256Signature(b64, getTokenSecret())
  );
  return b64 + '.' + sig;
}

function verifyToken(token) {
  if (!token || token.indexOf('.') === -1) return null;
  var parts = token.split('.');
  if (parts.length !== 2) return null;
  var expected = Utilities.base64EncodeWebSafe(
    Utilities.computeHmacSha256Signature(parts[0], getTokenSecret())
  );
  if (expected !== parts[1]) return null;
  try {
    var decoded = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
    if (decoded.exp && Date.now() > decoded.exp) return null;
    return decoded;
  } catch (e) {
    return null;
  }
}

function randomCode(prefix, len) {
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var out = '';
  for (var i = 0; i < (len || 4); i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return prefix + out;
}

function sanitizeCode(v) {
  return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
}

// ─────────────────────── SPREADSHEET DB HELPERS ───────────────────────
function moveToFolderIfSet(fileId) {
  if (!DRIVE_FOLDER_ID) return;
  try {
    var folder = DriveApp.getFolderById(DRIVE_FOLDER_ID);
    DriveApp.getFileById(fileId).moveTo(folder);
  } catch (e) {}
}

function ensureTab(ss, tabName, headers) {
  var sh = ss.getSheetByName(tabName);
  if (!sh) {
    sh = ss.insertSheet(tabName);
  }
  if (sh.getLastRow() === 0 && headers && headers.length) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.getRange(1, 1, 1, headers.length)
      .setFontWeight('bold')
      .setBackground('#0f172a')
      .setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

function getMasterSS() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty(MASTER_SHEET_KEY);
  var ss = null;
  if (id) {
    try {
      ss = SpreadsheetApp.openById(id);
    } catch (e) {
      ss = null;
    }
  }
  if (!ss) {
    ss = SpreadsheetApp.create('GIS Attendance Master DB');
    id = ss.getId();
    props.setProperty(MASTER_SHEET_KEY, id);
    moveToFolderIfSet(id);
    Object.keys(MASTER_TABS).forEach(function (t) {
      ensureTab(ss, t, MASTER_TABS[t]);
    });
    var def = ss.getSheetByName('Sheet1');
    if (def && ss.getSheets().length > 1) {
      try { ss.deleteSheet(def); } catch (e) {}
    }
  } else {
    Object.keys(MASTER_TABS).forEach(function (t) {
      ensureTab(ss, t, MASTER_TABS[t]);
    });
  }

  // Ensure default Developer Admin exists
  var devs = readTable(ss, 'Developer_Admins');
  if (!devs.some(function (d) { return String(d.email).toLowerCase() === DEFAULT_DEV_EMAIL; })) {
    appendObj(ss, 'Developer_Admins', MASTER_TABS.Developer_Admins, {
      email: DEFAULT_DEV_EMAIL,
      name: 'Developer Super Admin',
      password_hash: hashSecret(DEFAULT_DEV_PASSWORD),
      created_at: new Date().toISOString()
    });
  }
  return ss;
}

function createTenantSS(orgName, orgType, tenantCode, ownerEmail) {
  var sheetName = String(orgName || 'Organization').trim().slice(0, 60) +
    ' [' + (orgType || 'School') + '] - Attendance DB (' + tenantCode + ')';
  var ss = SpreadsheetApp.create(sheetName);
  var id = ss.getId();
  moveToFolderIfSet(id);
  if (ownerEmail) {
    try { ss.addViewer(ownerEmail); } catch (e) {}
  }
  Object.keys(TENANT_TABS).forEach(function (t) {
    ensureTab(ss, t, TENANT_TABS[t]);
  });
  var def = ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > 1) {
    try { ss.deleteSheet(def); } catch (e) {}
  }

  // Default settings
  var settingsSh = ss.getSheetByName('Settings');
  settingsSh.getRange(2, 1, 6, 2).setValues([
    ['officeStart', '10:00'],
    ['officeEnd', '16:00'],
    ['relaxationMinutes', '10'],
    ['selfieRequired', 'false'],
    ['deviceLockEnabled', 'true'],
    ['lateApprovalRequired', 'false']
  ]);

  return { ss: ss, id: id, url: ss.getUrl(), name: ss.getName() };
}

function getTenantSS(tenantRow) {
  var ss = SpreadsheetApp.openById(tenantRow.gsheet_id);
  Object.keys(TENANT_TABS).forEach(function (t) {
    ensureTab(ss, t, TENANT_TABS[t]);
  });
  return ss;
}

function formatTimeIST(val) {
  if (!val && val !== 0) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, 'Asia/Kolkata', 'HH:mm');
  }
  var s = String(val).trim();
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    var d = new Date(s);
    if (!isNaN(d.getTime())) {
      return Utilities.formatDate(d, 'Asia/Kolkata', 'HH:mm');
    }
  }
  return s;
}

function formatDateIST(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, 'Asia/Kolkata', 'yyyy-MM-dd');
  }
  return String(val).slice(0, 10);
}

function readTable(ss, tabName) {
  var sh = ss.getSheetByName(tabName);
  if (!sh) return [];
  var values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  var headers = values[0].map(String);
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    if (row.every(function (v) { return v === '' || v === null; })) continue;
    var obj = { _rowIndex: i + 1 };
    for (var j = 0; j < headers.length; j++) {
      var h = headers[j];
      var val = row[j];
      if (val instanceof Date) {
        if (h === 'shift_start' || h === 'shift_end' || h === 'in_time' || h === 'out_time') {
          val = Utilities.formatDate(val, 'Asia/Kolkata', h === 'in_time' || h === 'out_time' ? 'HH:mm:ss' : 'HH:mm');
        } else if (h === 'date' || h === 'from_date' || h === 'to_date') {
          val = Utilities.formatDate(val, 'Asia/Kolkata', 'yyyy-MM-dd');
        } else {
          val = val.toISOString();
        }
      }
      obj[h] = val;
    }
    rows.push(obj);
  }
  return rows;
}

function appendObj(ss, tabName, headers, obj) {
  var sh = ensureTab(ss, tabName, headers);
  var row = headers.map(function (h) {
    var v = obj[h];
    return v === undefined || v === null ? '' : v;
  });
  sh.appendRow(row);
}

function updateRowObj(ss, tabName, headers, rowIndex, obj) {
  var sh = ensureTab(ss, tabName, headers);
  var row = headers.map(function (h) {
    var v = obj[h];
    return v === undefined || v === null ? '' : v;
  });
  sh.getRange(rowIndex, 1, 1, headers.length).setValues([row]);
}

function deleteRowByIndex(ss, tabName, rowIndex) {
  var sh = ss.getSheetByName(tabName);
  if (sh && rowIndex >= 2) sh.deleteRow(rowIndex);
}

function nextId(rows) {
  var max = 0;
  rows.forEach(function (r) {
    var n = Number(r.id || 0);
    if (n > max) max = n;
  });
  return max + 1;
}

function readSettings(tenantSS) {
  var rows = readTable(tenantSS, 'Settings');
  var out = {
    officeStart: '10:00',
    officeEnd: '16:00',
    relaxationMinutes: '10',
    selfieRequired: 'false',
    deviceLockEnabled: 'true',
    lateApprovalRequired: 'false'
  };
  rows.forEach(function (r) {
    if (r.key) out[String(r.key)] = String(r.value);
  });
  return out;
}

function writeSettings(tenantSS, obj) {
  var sh = ensureTab(tenantSS, 'Settings', TENANT_TABS.Settings);
  var cur = readSettings(tenantSS);
  Object.keys(obj).forEach(function (k) { cur[k] = String(obj[k]); });
  var rows = [['key', 'value']];
  Object.keys(cur).forEach(function (k) { rows.push([k, cur[k]]); });
  sh.clearContents();
  sh.getRange(1, 1, rows.length, 2).setValues(rows);
  return cur;
}

function logAudit(masterSS, actor, action, target, details) {
  var rows = readTable(masterSS, 'Audit');
  appendObj(masterSS, 'Audit', MASTER_TABS.Audit, {
    id: nextId(rows),
    actor: String(actor || 'system'),
    action: String(action || ''),
    target: String(target || ''),
    details: String(details || ''),
    created_at: new Date().toISOString()
  });
}

// ─────────────────────── GIS & IST POLICY ───────────────────────
function indiaDate() {
  return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
}

function indiaTime() {
  return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'HH:mm:ss');
}

function parseMinutes(val) {
  var m = /^(\d{1,2}):(\d{2})/.exec(String(val || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function evaluatePolicy(rec, emp, settings) {
  var start = parseMinutes(emp.shift_start || settings.officeStart || '10:00');
  var end = parseMinutes(emp.shift_end || settings.officeEnd || '16:00');
  var grace = Number(emp.relaxation_minutes || settings.relaxationMinutes || 0);
  var arrival = parseMinutes(rec.in_time);
  var departure = parseMinutes(rec.out_time);
  var late = arrival !== null && start !== null && arrival > start + grace;
  var early = departure !== null && end !== null && departure < end;
  var confirmedEarly = rec.early_checkout_confirmed === true || rec.early_checkout_confirmed === 1 || String(rec.early_checkout_confirmed) === 'true';
  var halfCL = early && confirmedEarly ? 0.5 : 0;
  var lateApprovalIn = String(rec.late_approval || '');
  var approved = lateApprovalIn === 'Approved';
  var rejected = lateApprovalIn === 'Rejected';
  var approvalRequired = String(settings.lateApprovalRequired || 'false') === 'true';
  var status = late && approvalRequired && !approved
    ? (rejected ? 'Late rejected' : 'Pending approval')
    : (halfCL ? 'Half CL' : 'Present');
  return {
    status: status,
    halfCL: halfCL,
    lateMinutes: arrival === null || start === null ? 0 : Math.max(0, arrival - (start + grace)),
    overtimeMinutes: departure === null || end === null ? 0 : Math.max(0, departure - end),
    lateApproval: late && approvalRequired
      ? (approved ? 'Approved' : (rejected ? 'Rejected' : 'Pending'))
      : 'Not required',
    earlyCheckout: early,
    needsEarlyConfirmation: early && !halfCL
  };
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  var R = 6371000;
  var rad = Math.PI / 180;
  var dLat = (lat2 - lat1) * rad;
  var dLng = (lng2 - lng1) * rad;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function evaluateGeofence(lat, lng, accuracy, zones) {
  var uLat = Number(lat), uLng = Number(lng);
  if (!isFinite(uLat) || !isFinite(uLng) || Math.abs(uLat) > 90 || Math.abs(uLng) > 180) {
    return { ok: false, reason: 'INVALID_GPS', message: 'Invalid GPS coordinates.' };
  }
  var activeZones = zones.filter(function (z) { return z.active === true || Number(z.active) === 1 || String(z.active) === 'true'; });
  if (!activeZones.length) {
    return { ok: false, reason: 'NO_ZONE', message: 'GPS location has not been set yet. Ask Developer Admin to set your School/Office GPS location.' };
  }
  var best = null;
  for (var i = 0; i < activeZones.length; i++) {
    var z = activeZones[i];
    var dist = haversineMeters(uLat, uLng, Number(z.latitude), Number(z.longitude));
    var radius = Number(z.radius_meters || 100);
    var maxAcc = Number(z.max_accuracy_meters || 100);
    if (!best || dist < best.distanceMeters) {
      best = { zoneName: z.name, distanceMeters: dist, radiusMeters: radius, maxAccuracyMeters: maxAcc };
    }
    if (dist <= radius) {
      return { ok: true, zoneName: z.name, distanceMeters: dist, radiusMeters: radius };
    }
  }
  return {
    ok: false,
    reason: 'OUTSIDE_GEOFENCE',
    message: 'You are ' + Math.round(best.distanceMeters) + 'm away from ' + best.zoneName + ' (allowed range: ' + best.radiusMeters + 'm).'
  };
}

// ─────────────────────── STATE & LEAVE REPORT ───────────────────────
function safeJson(str, fb) {
  try { return JSON.parse(str || '{}'); } catch (e) { return fb; }
}

function computeTenantState(t) {
  var planDef = PLANS[t.plan] || PLANS.trial;
  var overrides = safeJson(t.features_json, {});
  var features = Object.assign({}, planDef.features, overrides);
  var now = Date.now();
  var expiryIso = t.plan === 'trial' ? t.trial_ends_at : t.paid_until;
  var expiryMs = expiryIso ? Date.parse(expiryIso) : NaN;
  var expired = isFinite(expiryMs) && now > expiryMs;
  var remainingDays = isFinite(expiryMs) ? Math.max(0, Math.ceil((expiryMs - now) / 86400000)) : null;
  var suspended = String(t.status || 'active') !== 'active';
  var allowed = !suspended && !expired;
  var blockReason = suspended ? 'TENANT_SUSPENDED' : (expired ? (t.plan === 'trial' ? 'TRIAL_EXPIRED' : 'SUBSCRIPTION_EXPIRED') : null);
  var blockMessage = suspended ? (t.lock_message || 'Account suspended.') : (expired ? 'Subscription/trial expired. Contact Developer Admin.' : '');
  return {
    tenantCode: String(t.tenant_code),
    orgName: String(t.org_name),
    orgType: String(t.org_type || 'School'),
    address: String(t.address || ''),
    ownerName: String(t.owner_name || ''),
    ownerEmail: String(t.owner_email || ''),
    ownerMobile: String(t.owner_mobile || ''),
    activationCode: String(t.activation_code || ''),
    dbFilename: String(t.gsheet_name || '') + ' (Google Sheet)',
    gsheetName: String(t.gsheet_name || ''),
    gsheetId: String(t.gsheet_id || ''),
    gsheetUrl: String(t.gsheet_url || ''),
    gsheetStatus: t.gsheet_id ? 'synced' : 'not_configured',
    gsheetLastSync: String(t.updated_at || ''),
    plan: String(t.plan || 'trial'),
    planName: planDef.name,
    status: String(t.status || 'active'),
    trialDays: Number(t.trial_days || DEFAULT_TRIAL_DAYS),
    trialEndsAt: t.trial_ends_at || null,
    paidUntil: t.paid_until || null,
    expiresAt: expiryIso || null,
    remainingDays: remainingDays,
    expired: expired,
    allowed: allowed,
    blockReason: blockReason,
    blockMessage: blockMessage,
    features: features,
    lockMessage: String(t.lock_message || ''),
    noticeTitle: String(t.notice_title || ''),
    noticeMessage: String(t.notice_message || ''),
    createdAt: String(t.created_at || ''),
    updatedAt: String(t.updated_at || '')
  };
}

function readPhotoMap(tenantSS) {
  var rows = readTable(tenantSS, 'Settings');
  var out = {};
  rows.forEach(function (r) {
    var k = String(r.key || '');
    if (k.indexOf('photo_') === 0) {
      out[k.slice(6).toUpperCase()] = String(r.value || '');
    }
  });
  return out;
}

function sanitizeEmployee(e, photoMap) {
  var annual = Number(e.annual_cl || 0);
  var used = Number(e.used_cl || 0);
  var eid = String(e.employee_id).toUpperCase();
  return {
    employeeId: String(e.employee_id),
    name: String(e.name),
    role: String(e.role || 'Employee'),
    department: String(e.department || ''),
    mobile: String(e.mobile || ''),
    email: String(e.email || ''),
    gender: String(e.gender || ''),
    status: String(e.status || 'Active'),
    deviceBound: Boolean(e.device_id),
    firstLogin: String(e.first_login || ''),
    annualCL: annual,
    usedCL: used,
    remainingCL: Math.max(0, annual - used),
    shiftStart: formatTimeIST(e.shift_start || '10:00'),
    shiftEnd: formatTimeIST(e.shift_end || '16:00'),
    relaxationMinutes: Number(e.relaxation_minutes || 10),
    adminEnabled: e.admin_enabled === true || Number(e.admin_enabled) === 1 || String(e.admin_enabled) === 'true',
    photo: (photoMap && photoMap[eid]) || '',
    createdAt: String(e.created_at || ''),
    updatedAt: String(e.updated_at || '')
  };
}

function buildLeaveReport(tenantSS, month) {
  var emps = readTable(tenantSS, 'Employees');
  var leaves = readTable(tenantSS, 'Leave_Applications');
  var atts = readTable(tenantSS, 'Attendance');
  var m = String(month || '').slice(0, 7);

  if (m) {
    leaves = leaves.filter(function (l) { return String(l.from_date).slice(0, 7) === m || String(l.to_date).slice(0, 7) === m; });
    atts = atts.filter(function (a) { return String(a.date).slice(0, 7) === m; });
  }

  var sum = {
    totalEmployees: emps.length,
    activeEmployees: 0,
    deviceBoundEmployees: 0,
    totalAnnualCL: 0,
    totalUsedCL: 0,
    totalRemainingCL: 0,
    totalApprovedRequests: 0,
    totalPendingRequests: 0,
    totalRejectedRequests: 0,
    totalApprovedLeaveDays: 0,
    totalHalfCLDays: 0,
    totalAbsentDays: 0
  };

  var rows = emps.map(function (e) {
    var eid = String(e.employee_id);
    var eLeaves = leaves.filter(function (l) { return String(l.employee_id) === eid; });
    var eAtt = atts.filter(function (a) { return String(a.employee_id) === eid; });
    var app = eLeaves.filter(function (l) { return l.status === 'Approved'; });
    var pen = eLeaves.filter(function (l) { return l.status === 'Pending'; });
    var rej = eLeaves.filter(function (l) { return l.status === 'Rejected'; });
    var appDays = app.reduce(function (s, l) { return s + Number(l.days || 0); }, 0);
    var penDays = pen.reduce(function (s, l) { return s + Number(l.days || 0); }, 0);
    var halfCount = eAtt.filter(function (a) { return Number(a.half_cl || 0) > 0 || a.status === 'Half CL'; }).length;
    var halfDays = eAtt.reduce(function (s, a) { return s + Number(a.half_cl || (a.status === 'Half CL' ? 0.5 : 0)); }, 0);
    var present = eAtt.filter(function (a) { return a.status === 'Present' || a.status === 'Half CL'; }).length;
    var absent = eAtt.filter(function (a) { return a.status === 'Absent'; }).length;
    var late = eAtt.filter(function (a) { return Number(a.late_minutes || 0) > 0 || a.late_approval === 'Pending'; }).length;
    var annual = Number(e.annual_cl || 0);
    var used = Number(e.used_cl || 0);
    var rem = Math.max(0, annual - used);

    if (String(e.status).toLowerCase() === 'active') sum.activeEmployees++;
    if (e.device_id) sum.deviceBoundEmployees++;
    sum.totalAnnualCL += annual;
    sum.totalUsedCL += used;
    sum.totalRemainingCL += rem;
    sum.totalApprovedRequests += app.length;
    sum.totalPendingRequests += pen.length;
    sum.totalRejectedRequests += rej.length;
    sum.totalApprovedLeaveDays += appDays;
    sum.totalHalfCLDays += halfDays;
    sum.totalAbsentDays += absent;

    return {
      employeeId: eid,
      name: String(e.name),
      mobile: String(e.mobile || ''),
      role: String(e.role || 'Employee'),
      department: String(e.department || ''),
      status: String(e.status || 'Active'),
      deviceBound: Boolean(e.device_id),
      annualCL: annual,
      usedCL: used,
      remainingCL: rem,
      approvedLeaves: app.length,
      approvedLeaveDays: appDays,
      pendingLeaves: pen.length,
      pendingLeaveDays: penDays,
      rejectedLeaves: rej.length,
      halfCLCount: halfCount,
      halfCLDays: halfDays,
      presentDays: present,
      absentDays: absent,
      lateCount: late
    };
  });

  return { filter: { month: m }, summary: sum, rows: rows };
}

function refreshTenantDerivedTabs(tenantRow, tenantSS) {
  var state = computeTenantState(tenantRow);
  var report = buildLeaveReport(tenantSS, '');
  var zones = readTable(tenantSS, 'Geofence_Zones');

  // Update Organization_Info tab
  var infoSh = ensureTab(tenantSS, 'Organization_Info', TENANT_TABS.Organization_Info);
  var infoRows = [
    ['Field', 'Value'],
    ['Organization Name', state.orgName],
    ['Organization Type', state.orgType],
    ['Organization Code', state.tenantCode],
    ['Owner / Principal', state.ownerName],
    ['Email', state.ownerEmail],
    ['Mobile', state.ownerMobile],
    ['Address', state.address],
    ['Plan', state.planName],
    ['Status', state.status],
    ['Trial Ends At', state.trialEndsAt || ''],
    ['Paid Until', state.paidUntil || ''],
    ['Total Employees', report.summary.totalEmployees],
    ['Total GPS Zones', zones.length],
    ['Last Updated', new Date().toISOString()]
  ];
  infoSh.clearContents();
  infoSh.getRange(1, 1, infoRows.length, 2).setValues(infoRows);

  // Update Leave_Report tab
  var lrSh = ensureTab(tenantSS, 'Leave_Report', TENANT_TABS.Leave_Report);
  var lrRows = [TENANT_TABS.Leave_Report].concat(report.rows.map(function (r) {
    return [
      r.employeeId, r.name, r.role, r.department, r.status,
      r.annualCL, r.usedCL, r.remainingCL,
      r.approvedLeaves, r.approvedLeaveDays,
      r.pendingLeaves, r.pendingLeaveDays,
      r.rejectedLeaves, r.halfCLCount, r.presentDays, r.lateCount, r.absentDays
    ];
  }));
  lrSh.clearContents();
  lrSh.getRange(1, 1, lrRows.length, TENANT_TABS.Leave_Report.length).setValues(lrRows);
}

// ─────────────────────── MAIN ROUTER ───────────────────────
function fail(status, error, message) {
  return { ok: false, httpStatus: status, error: error, message: message || error };
}

function findTenant(masterSS, code) {
  var c = sanitizeCode(code);
  return readTable(masterSS, 'Tenants').find(function (t) { return sanitizeCode(t.tenant_code) === c; }) || null;
}

function routeRequest(method, pathname, query, body, token) {
  if (pathname === '/api/health') {
    return { ok: true, mode: 'full-sheets-backend', now: new Date().toISOString() };
  }
  if (pathname === '/api/plans') {
    return { ok: true, plans: Object.keys(PLANS).map(function (k) { return PLANS[k]; }) };
  }

  var masterSS = getMasterSS();

  // ── REGISTER SCHOOL / OFFICE ──
  if (pathname === '/api/auth/register' && method === 'POST') {
    var orgName = String(body.orgName || '').trim();
    var orgType = String(body.orgType || 'School').trim();
    var ownerName = String(body.ownerName || orgName).trim();
    var ownerEmail = String(body.ownerEmail || '').trim().toLowerCase();
    var ownerMobile = String(body.ownerMobile || '').trim();
    var address = String(body.address || '').trim();
    var password = String(body.password || '');

    if (orgName.length < 2) return fail(400, 'School/Office name is required.');
    if (!ownerEmail || ownerEmail.indexOf('@') === -1) return fail(400, 'Valid email address is required.');
    if (password.length < 6) return fail(400, 'Password must be at least 6 characters.');

    var allTenants = readTable(masterSS, 'Tenants');
    if (allTenants.some(function (t) { return String(t.owner_email).toLowerCase() === ownerEmail; })) {
      return fail(409, 'An organization is already registered with this email.');
    }

    var tenantCode = randomCode('ORG', 4);
    var activationCode = randomCode('ACT', 4);
    var now = new Date();
    var trialEndsAt = new Date(now.getTime() + DEFAULT_TRIAL_DAYS * 86400000).toISOString();

    var created = createTenantSS(orgName, orgType, tenantCode, ownerEmail);

    var tenantRow = {
      tenant_code: tenantCode,
      org_name: orgName,
      org_type: orgType,
      address: address,
      owner_name: ownerName,
      owner_email: ownerEmail,
      owner_mobile: ownerMobile,
      password_hash: hashSecret(password),
      activation_code: activationCode,
      gsheet_name: created.name,
      gsheet_id: created.id,
      gsheet_url: created.url,
      plan: 'trial',
      status: 'active',
      trial_days: DEFAULT_TRIAL_DAYS,
      trial_ends_at: trialEndsAt,
      paid_until: '',
      features_json: JSON.stringify(PLANS.trial.features),
      lock_message: '',
      notice_title: '',
      notice_message: '',
      created_at: now.toISOString(),
      updated_at: now.toISOString()
    };
    appendObj(masterSS, 'Tenants', MASTER_TABS.Tenants, tenantRow);

    // Optional GPS location at registration
    if (body.latitude !== undefined && body.longitude !== undefined && body.latitude !== '' && body.longitude !== '') {
      var lat = Number(body.latitude), lng = Number(body.longitude);
      if (isFinite(lat) && isFinite(lng)) {
        appendObj(created.ss, 'Geofence_Zones', TENANT_TABS.Geofence_Zones, {
          id: 1,
          name: orgName + ' Main Location',
          latitude: lat,
          longitude: lng,
          radius_meters: Math.max(10, Number(body.radiusMeters || 100)),
          max_accuracy_meters: Math.max(10, Number(body.maxAccuracyMeters || 100)),
          active: 1,
          created_at: now.toISOString(),
          updated_at: now.toISOString()
        });
      }
    }

    refreshTenantDerivedTabs(tenantRow, created.ss);
    logAudit(masterSS, ownerEmail, 'TENANT_REGISTERED', tenantCode, orgName + ' [' + orgType + ']');

    var authToken = signToken({ role: 'tenant_admin', tenantCode: tenantCode, email: ownerEmail, name: ownerName });
    return { ok: true, token: authToken, tenant: computeTenantState(tenantRow) };
  }

  // ── PC ADMIN LOGIN ──
  if (pathname === '/api/auth/login' && method === 'POST') {
    var email = String(body.email || '').trim().toLowerCase();
    var pwd = String(body.password || '');
    var t = readTable(masterSS, 'Tenants').find(function (x) { return String(x.owner_email).toLowerCase() === email; });
    if (!t || !verifySecret(pwd, t.password_hash)) return fail(401, 'Invalid email or password.');
    var tok = signToken({ role: 'tenant_admin', tenantCode: t.tenant_code, email: t.owner_email, name: t.owner_name });
    return { ok: true, token: tok, tenant: computeTenantState(t) };
  }

  // ── EMPLOYEE / SUB-ADMIN LOGIN ──
  if (pathname === '/api/auth/employee/login' && method === 'POST') {
    var code = sanitizeCode(body.tenantCode);
    var empId = String(body.employeeId || '').trim().toUpperCase();
    var pin = String(body.pin || body.password || '');
    var deviceId = String(body.deviceId || '').trim();
    var forAdmin = Boolean(body.adminApp);
    if (!code || !empId || !pin) return fail(400, 'Organization Code, Employee ID, and PIN are required.');

    var tRow = findTenant(masterSS, code);
    if (!tRow) return fail(404, 'Organization code not found.');
    var st = computeTenantState(tRow);
    if (!st.allowed) return fail(403, st.blockReason, st.blockMessage);

    var tSS = getTenantSS(tRow);
    var emps = readTable(tSS, 'Employees');
    var emp = emps.find(function (x) { return String(x.employee_id).toUpperCase() === empId; });
    if (!emp || String(emp.status).toLowerCase() !== 'active' || !verifySecret(pin, emp.pin_hash)) {
      return fail(401, 'Invalid Employee ID or PIN.');
    }

    var settings = readSettings(tSS);
    if (settings.deviceLockEnabled !== 'false' && st.features.deviceLock !== false && deviceId) {
      if (emp.device_id && String(emp.device_id) !== deviceId) {
        return fail(403, 'DEVICE_LOCKED', 'This ID is locked to another mobile device. Ask Admin to Reset Device.');
      }
      var other = emps.find(function (x) { return String(x.device_id) === deviceId && String(x.employee_id).toUpperCase() !== empId; });
      if (other) return fail(403, 'DEVICE_ASSIGNED', 'This mobile device is already bound to ' + other.employee_id + '.');
      if (!emp.device_id) {
        emp.device_id = deviceId;
        emp.first_login = new Date().toISOString();
        emp.updated_at = emp.first_login;
        updateRowObj(tSS, 'Employees', TENANT_TABS.Employees, emp._rowIndex, emp);
      }
    }

    if (forAdmin) {
      var isRoleAdmin = /^(admin|principal|head|owner|manager)$/i.test(String(emp.role || ''));
      var adminOn = emp.admin_enabled === true || Number(emp.admin_enabled) === 1;
      if (!adminOn && !isRoleAdmin) return fail(403, 'This employee does not have Admin Monitor access.');
      return {
        ok: true,
        token: signToken({ role: 'sub_admin', tenantCode: code, employeeId: emp.employee_id, deviceId: deviceId, name: emp.name }),
        employee: sanitizeEmployee(emp),
        tenant: st
      };
    }

    return {
      ok: true,
      token: signToken({ role: 'employee', tenantCode: code, employeeId: emp.employee_id, deviceId: deviceId, name: emp.name }),
      employee: sanitizeEmployee(emp),
      tenant: st
    };
  }

  // ── DEVELOPER ADMIN LOGIN ──
  if (pathname === '/api/dev/login' && method === 'POST') {
    var dEmail = String(body.email || '').trim().toLowerCase();
    var dPwd = String(body.password || '');
    var dev = readTable(masterSS, 'Developer_Admins').find(function (x) { return String(x.email).toLowerCase() === dEmail; });
    if (!dev || !verifySecret(dPwd, dev.password_hash)) return fail(401, 'Invalid developer admin credentials.');
    return {
      ok: true,
      token: signToken({ role: 'developer_admin', email: dev.email, name: dev.name }),
      admin: { email: dev.email, name: dev.name }
    };
  }

  var auth = verifyToken(token);

  // ── TENANT / PC ADMIN ROUTES ──
  if (pathname.indexOf('/api/tenant/') === 0) {
    if (!auth || (auth.role !== 'tenant_admin' && auth.role !== 'sub_admin')) {
      return fail(401, 'Authentication required. Please sign in.');
    }
    var tenantRow = findTenant(masterSS, auth.tenantCode);
    if (!tenantRow) return fail(404, 'Organization not found.');
    var state = computeTenantState(tenantRow);
    var tenantSS = getTenantSS(tenantRow);
    if (auth.role === 'sub_admin' && auth.deviceId) {
      var subEmp = readTable(tenantSS, 'Employees').find(function (x) { return String(x.employee_id) === String(auth.employeeId); });
      var tSet = readSettings(tenantSS);
      if (!subEmp || String(subEmp.status).toLowerCase() !== 'active') {
        return fail(401, 'Account disabled or removed.');
      }
      if (tSet.deviceLockEnabled !== 'false' && state.features.deviceLock !== false) {
        if (!subEmp.device_id || String(subEmp.device_id) !== String(auth.deviceId)) {
          return fail(401, 'DEVICE_RESET', 'This device binding was reset or moved to another phone. Please sign in again.');
        }
      }
    }

    if (pathname === '/api/tenant/me' && method === 'GET') {
      return { ok: true, tenant: state };
    }

    if (pathname === '/api/tenant/profile' && method === 'PUT') {
      if (!state.allowed) return fail(403, state.blockReason, state.blockMessage);
      if (body.orgName !== undefined && String(body.orgName).trim()) tenantRow.org_name = String(body.orgName).trim();
      if (body.ownerName !== undefined && String(body.ownerName).trim()) tenantRow.owner_name = String(body.ownerName).trim();
      if (body.ownerMobile !== undefined) tenantRow.owner_mobile = String(body.ownerMobile).trim();
      if (body.address !== undefined) tenantRow.address = String(body.address).trim();
      if (body.ownerEmail !== undefined && String(body.ownerEmail).trim()) {
        var newEm = String(body.ownerEmail).trim().toLowerCase();
        var dup = readTable(masterSS, 'Tenants').find(function (x) {
          return String(x.owner_email).toLowerCase() === newEm && String(x.tenant_code) !== String(tenantRow.tenant_code);
        });
        if (dup) return fail(409, 'This email address is already used by another organization.');
        tenantRow.owner_email = newEm;
      }
      tenantRow.updated_at = new Date().toISOString();
      updateRowObj(masterSS, 'Tenants', MASTER_TABS.Tenants, tenantRow._rowIndex, tenantRow);
      refreshTenantDerivedTabs(tenantRow, tenantSS);
      return { ok: true, tenant: computeTenantState(tenantRow), message: 'Profile updated successfully.' };
    }

    if (pathname === '/api/tenant/dashboard' && method === 'GET') {
      var today = indiaDate();
      var empsAll = readTable(tenantSS, 'Employees');
      var zonesAll = readTable(tenantSS, 'Geofence_Zones');
      var attsAll = readTable(tenantSS, 'Attendance');
      var leavesAll = readTable(tenantSS, 'Leave_Applications');
      var todayRows = attsAll.filter(function (a) { return String(a.date).slice(0, 10) === today; });
      return {
        ok: true,
        date: today,
        tenant: state,
        stats: {
          employees: empsAll.length,
          zones: zonesAll.length,
          presentToday: todayRows.filter(function (r) { return r.status === 'Present' || r.status === 'Half CL'; }).length,
          checkedInToday: todayRows.length,
          latePending: attsAll.filter(function (r) { return r.late_approval === 'Pending'; }).length,
          leavePending: leavesAll.filter(function (l) { return l.status === 'Pending'; }).length
        }
      };
    }

    if (pathname === '/api/tenant/employees' && method === 'GET') {
      var pMap = readPhotoMap(tenantSS);
      return { ok: true, employees: readTable(tenantSS, 'Employees').reverse().map(function (e) { return sanitizeEmployee(e, pMap); }) };
    }

    var mEmpPhoto = pathname.match(/^\/api\/tenant\/employees\/([^/]+)\/photo$/);
    if (mEmpPhoto && method === 'PUT') {
      var pTarget = decodeURIComponent(mEmpPhoto[1]).toUpperCase();
      var photoStr = String(body.photo || '');
      if (photoStr.length > 48000) return fail(400, 'Photo must be under 50KB after compression.');
      var obj = {};
      obj['photo_' + pTarget] = photoStr;
      writeSettings(tenantSS, obj);
      return { ok: true, employeeId: pTarget, photo: photoStr };
    }

    if (pathname === '/api/tenant/employees' && method === 'POST') {
      if (!state.allowed) return fail(403, state.blockReason, state.blockMessage);
      var curEmps = readTable(tenantSS, 'Employees');
      if (curEmps.length >= Number(state.features.maxEmployees || 10)) {
        return fail(403, 'LIMIT_REACHED', 'Employee limit reached. Upgrade your plan.');
      }
      var newId = String(body.employeeId || '').trim().toUpperCase();
      var newName = String(body.name || '').trim();
      if (!newId || !newName) return fail(400, 'Employee ID and Name are required.');
      if (curEmps.some(function (e) { return String(e.employee_id).toUpperCase() === newId; })) {
        return fail(409, 'Employee ID ' + newId + ' already exists.');
      }
      var nowIso = new Date().toISOString();
      var empObj = {
        employee_id: newId,
        name: newName,
        role: String(body.role || 'Employee'),
        department: String(body.department || ''),
        mobile: String(body.mobile || ''),
        email: String(body.email || ''),
        gender: String(body.gender || ''),
        pin_hash: hashSecret(body.pin || body.password || '1234'),
        status: String(body.status || 'Active'),
        device_id: '',
        first_login: '',
        annual_cl: Number(body.annualCL === undefined ? 12 : body.annualCL),
        used_cl: 0,
        shift_start: "'" + String(body.shiftStart || '10:00').trim(),
        shift_end: "'" + String(body.shiftEnd || '16:00').trim(),
        relaxation_minutes: Number(body.relaxationMinutes === undefined ? 10 : body.relaxationMinutes),
        admin_enabled: body.adminEnabled ? 1 : 0,
        created_at: nowIso,
        updated_at: nowIso
      };
      appendObj(tenantSS, 'Employees', TENANT_TABS.Employees, empObj);
      refreshTenantDerivedTabs(tenantRow, tenantSS);
      return { ok: true, employee: sanitizeEmployee(empObj) };
    }

    var mReset = pathname.match(/^\/api\/tenant\/employees\/([^/]+)\/reset-device$/);
    if (mReset && method === 'POST') {
      var targetId = decodeURIComponent(mReset[1]).toUpperCase();
      var foundE = readTable(tenantSS, 'Employees').find(function (e) { return String(e.employee_id).toUpperCase() === targetId; });
      if (foundE) {
        foundE.device_id = '';
        foundE.first_login = '';
        foundE.updated_at = new Date().toISOString();
        updateRowObj(tenantSS, 'Employees', TENANT_TABS.Employees, foundE._rowIndex, foundE);
      }
      return { ok: true, message: 'Device binding reset for ' + targetId };
    }

    var mEditEmp = pathname.match(/^\/api\/tenant\/employees\/([^/]+)$/);
    if (mEditEmp && method === 'PUT') {
      if (!state.allowed) return fail(403, state.blockReason, state.blockMessage);
      var eId = decodeURIComponent(mEditEmp[1]).toUpperCase();
      var eRow = readTable(tenantSS, 'Employees').find(function (e) { return String(e.employee_id).toUpperCase() === eId; });
      if (!eRow) return fail(404, 'Employee not found.');
      if (body.name !== undefined && String(body.name).trim()) eRow.name = String(body.name).trim();
      if (body.mobile !== undefined) eRow.mobile = String(body.mobile).trim();
      if (body.role !== undefined) eRow.role = String(body.role).trim();
      if (body.department !== undefined) eRow.department = String(body.department).trim();
      if (body.shiftStart !== undefined && String(body.shiftStart).trim()) eRow.shift_start = "'" + String(body.shiftStart).trim();
      if (body.shiftEnd !== undefined && String(body.shiftEnd).trim()) eRow.shift_end = "'" + String(body.shiftEnd).trim();
      if (body.annualCL !== undefined && isFinite(Number(body.annualCL))) eRow.annual_cl = Math.max(0, Number(body.annualCL));
      if (body.usedCL !== undefined && isFinite(Number(body.usedCL))) eRow.used_cl = Math.max(0, Number(body.usedCL));
      eRow.updated_at = new Date().toISOString();
      updateRowObj(tenantSS, 'Employees', TENANT_TABS.Employees, eRow._rowIndex, eRow);
      refreshTenantDerivedTabs(tenantRow, tenantSS);
      return { ok: true, employee: sanitizeEmployee(eRow), message: 'Employee updated successfully.' };
    }

    var mAccess = pathname.match(/^\/api\/tenant\/employees\/([^/]+)\/access$/);
    if (mAccess && method === 'PUT') {
      if (!state.allowed) return fail(403, state.blockReason, state.blockMessage);
      var aId = decodeURIComponent(mAccess[1]).toUpperCase();
      var empA = readTable(tenantSS, 'Employees').find(function (e) { return String(e.employee_id).toUpperCase() === aId; });
      if (!empA) return fail(404, 'Employee not found.');
      if (body.status !== undefined) empA.status = body.status === 'Inactive' ? 'Inactive' : 'Active';
      if (body.pin !== undefined && String(body.pin).trim() !== '') empA.pin_hash = hashSecret(String(body.pin).trim());
      if (body.adminEnabled !== undefined) empA.admin_enabled = body.adminEnabled ? 1 : 0;
      empA.updated_at = new Date().toISOString();
      updateRowObj(tenantSS, 'Employees', TENANT_TABS.Employees, empA._rowIndex, empA);
      refreshTenantDerivedTabs(tenantRow, tenantSS);
      return { ok: true, employee: sanitizeEmployee(empA), message: 'Login access updated for ' + aId };
    }

    var mDelEmp = pathname.match(/^\/api\/tenant\/employees\/([^/]+)$/);
    if (mDelEmp && method === 'DELETE') {
      var dId = decodeURIComponent(mDelEmp[1]).toUpperCase();
      var fEmp = readTable(tenantSS, 'Employees').find(function (e) { return String(e.employee_id).toUpperCase() === dId; });
      if (fEmp) {
        deleteRowByIndex(tenantSS, 'Employees', fEmp._rowIndex);
        refreshTenantDerivedTabs(tenantRow, tenantSS);
      }
      return { ok: true };
    }

    if (pathname === '/api/tenant/zones' && method === 'GET') {
      return { ok: true, zones: readTable(tenantSS, 'Geofence_Zones').reverse() };
    }

    if (pathname === '/api/tenant/zones' && method === 'POST') {
      if (!state.allowed) return fail(403, state.blockReason, state.blockMessage);
      var zList = readTable(tenantSS, 'Geofence_Zones');
      if (zList.length >= 1) {
        return fail(403, 'GEOFENCE_LOCKED', 'GPS Location ek baar set ho chuka hai aur ab lock hai. Change karne ke liye Developer Admin se contact karein.');
      }
      var zLat = Number(body.latitude), zLng = Number(body.longitude);
      if (!isFinite(zLat) || !isFinite(zLng)) return fail(400, 'Valid latitude and longitude are required.');
      var zNow = new Date().toISOString();
      var zObj = {
        id: nextId(zList),
        name: String(body.name || 'Main Location').trim(),
        latitude: zLat,
        longitude: zLng,
        radius_meters: Math.max(10, Number(body.radiusMeters || 100)),
        max_accuracy_meters: Math.max(10, Number(body.maxAccuracyMeters || 100)),
        active: 1,
        created_at: zNow,
        updated_at: zNow
      };
      appendObj(tenantSS, 'Geofence_Zones', TENANT_TABS.Geofence_Zones, zObj);
      refreshTenantDerivedTabs(tenantRow, tenantSS);
      return { ok: true, zone: zObj };
    }

    var mToggleZone = pathname.match(/^\/api\/tenant\/zones\/(\d+)\/toggle$/);
    if (mToggleZone && method === 'PUT') {
      if (!state.allowed) return fail(403, state.blockReason, state.blockMessage);
      var tz = readTable(tenantSS, 'Geofence_Zones').find(function (z) { return Number(z.id) === Number(mToggleZone[1]); });
      if (!tz) return fail(404, 'GPS zone not found.');
      var nextActive = body.active ? 1 : 0;
      tz.active = nextActive;
      tz.updated_at = new Date().toISOString();
      updateRowObj(tenantSS, 'Geofence_Zones', TENANT_TABS.Geofence_Zones, tz._rowIndex, tz);
      refreshTenantDerivedTabs(tenantRow, tenantSS);
      return { ok: true, zone: tz, message: tz.name + (nextActive ? ' enabled.' : ' disabled.') };
    }

    var mDelZone = pathname.match(/^\/api\/tenant\/zones\/(\d+)$/);
    if (mDelZone && method === 'DELETE') {
      return fail(403, 'GEOFENCE_LOCKED', 'GPS Geofence zone lock hai. Sirf Developer Admin hi ise delete ya change kar sakta hai.');
    }

    if (pathname === '/api/tenant/attendance' && method === 'GET') {
      var empMap = {};
      readTable(tenantSS, 'Employees').forEach(function (e) { empMap[String(e.employee_id)] = e; });
      var rows = readTable(tenantSS, 'Attendance').map(function (a) {
        var e = empMap[String(a.employee_id)] || {};
        a.date = String(a.date).slice(0, 10);
        a.employee_name = e.name || '';
        a.employee_mobile = e.mobile || '';
        a.department = e.department || '';
        return a;
      });
      if (query.date) rows = rows.filter(function (a) { return a.date === query.date; });
      if (query.employeeId) rows = rows.filter(function (a) { return String(a.employee_id) === query.employeeId; });
      rows.reverse();
      return { ok: true, attendance: rows };
    }

    if (pathname === '/api/tenant/attendance/manual' && method === 'POST') {
      var mEmpId = String(body.employeeId || '').trim().toUpperCase();
      if (!mEmpId) return fail(400, 'Please select an employee.');
      var mDate = String(body.date || indiaDate()).slice(0, 10);
      var allA = readTable(tenantSS, 'Attendance');
      var ex = allA.find(function (a) { return String(a.employee_id).toUpperCase() === mEmpId && String(a.date).slice(0, 10) === mDate; });
      var actor = auth.email || auth.employeeId;
      var mNow = new Date().toISOString();
      var rec = ex || { id: nextId(allA), employee_id: mEmpId, date: "'" + mDate };
      rec.status = String(body.status || 'Present');
      rec.in_time = body.inTime ? "'" + String(body.inTime).trim() : '';
      rec.out_time = body.outTime ? "'" + String(body.outTime).trim() : '';
      rec.remarks = String(body.remarks || 'Manual entry');
      rec.manual = 1;
      rec.late_approval = 'Approved';
      rec.half_cl = rec.status === 'Half CL' ? 0.5 : 0;
      rec.updated_by = actor;
      rec.updated_at = mNow;
      if (ex) updateRowObj(tenantSS, 'Attendance', TENANT_TABS.Attendance, ex._rowIndex, rec);
      else appendObj(tenantSS, 'Attendance', TENANT_TABS.Attendance, rec);
      refreshTenantDerivedTabs(tenantRow, tenantSS);
      return { ok: true };
    }

    var mDelAtt = pathname.match(/^\/api\/tenant\/attendance\/(\d+)$/);
    if (mDelAtt && method === 'DELETE') {
      var attId = Number(mDelAtt[1]);
      var delRow = readTable(tenantSS, 'Attendance').find(function (a) { return Number(a.id) === attId; });
      if (!delRow) return fail(404, 'Attendance record not found.');
      deleteRowByIndex(tenantSS, 'Attendance', delRow._rowIndex);
      refreshTenantDerivedTabs(tenantRow, tenantSS);
      return { ok: true, deletedId: attId };
    }

    if (pathname === '/api/tenant/attendance/review-late' && method === 'POST') {
      var lEmpId = String(body.employeeId || '').trim().toUpperCase();
      var lDate = String(body.date || '').slice(0, 10);
      var dec = body.decision === 'Approved' ? 'Approved' : 'Rejected';
      var lRec = readTable(tenantSS, 'Attendance').find(function (a) {
        return String(a.employee_id).toUpperCase() === lEmpId && String(a.date).slice(0, 10) === lDate;
      });
      if (!lRec) return fail(404, 'Attendance record not found.');
      lRec.late_approval = dec;
      lRec.status = dec === 'Approved' ? (Number(lRec.half_cl) > 0 ? 'Half CL' : 'Present') : 'Late rejected';
      lRec.updated_by = auth.email || auth.employeeId;
      lRec.updated_at = new Date().toISOString();
      updateRowObj(tenantSS, 'Attendance', TENANT_TABS.Attendance, lRec._rowIndex, lRec);
      refreshTenantDerivedTabs(tenantRow, tenantSS);
      return { ok: true, status: lRec.status, lateApproval: dec };
    }

    if (pathname === '/api/tenant/leaves' && method === 'GET') {
      var eMap = {};
      readTable(tenantSS, 'Employees').forEach(function (e) { eMap[String(e.employee_id)] = e; });
      var lRows = readTable(tenantSS, 'Leave_Applications').map(function (l) {
        l.from_date = String(l.from_date).slice(0, 10);
        l.to_date = String(l.to_date).slice(0, 10);
        l.employee_name = (eMap[String(l.employee_id)] || {}).name || '';
        return l;
      }).reverse();
      return { ok: true, leaves: lRows };
    }

    var mRevLeave = pathname.match(/^\/api\/tenant\/leaves\/(\d+)\/review$/);
    if (mRevLeave && method === 'POST') {
      var lid = Number(mRevLeave[1]);
      var lDecision = body.status === 'Approved' ? 'Approved' : 'Rejected';
      var lv = readTable(tenantSS, 'Leave_Applications').find(function (l) { return Number(l.id) === lid; });
      if (!lv) return fail(404, 'Leave application not found.');
      var prev = lv.status;
      lv.status = lDecision;
      lv.admin_remarks = String(body.adminRemarks || '');
      lv.reviewed_by = auth.email || auth.employeeId;
      lv.reviewed_at = new Date().toISOString();
      updateRowObj(tenantSS, 'Leave_Applications', TENANT_TABS.Leave_Applications, lv._rowIndex, lv);
      if (lDecision === 'Approved' && String(lv.type) === 'CL' && prev !== 'Approved') {
        var empL = readTable(tenantSS, 'Employees').find(function (e) { return String(e.employee_id) === String(lv.employee_id); });
        if (empL) {
          empL.used_cl = Number(empL.used_cl || 0) + Number(lv.days || 1);
          updateRowObj(tenantSS, 'Employees', TENANT_TABS.Employees, empL._rowIndex, empL);
        }
      }
      refreshTenantDerivedTabs(tenantRow, tenantSS);
      return { ok: true };
    }

    if (pathname === '/api/tenant/reports/leaves' && method === 'GET') {
      return Object.assign({ ok: true, tenant: state.orgName }, buildLeaveReport(tenantSS, query.month || ''));
    }

    if (pathname === '/api/tenant/settings' && method === 'GET') {
      return { ok: true, settings: readSettings(tenantSS) };
    }
    if (pathname === '/api/tenant/settings' && method === 'PUT') {
      return { ok: true, settings: writeSettings(tenantSS, body) };
    }

    if (pathname === '/api/tenant/branding' && method === 'GET') {
      var bs = readSettings(tenantSS);
      return {
        ok: true,
        branding: {
          brandName: bs.brandName || '',
          brandColor: bs.brandColor || '#2563eb',
          brandLogo: bs.brandLogo || ''
        }
      };
    }

    if (pathname === '/api/tenant/branding' && method === 'PUT') {
      var bUpdate = {};
      if (body.brandName !== undefined) bUpdate.brandName = String(body.brandName || '').trim().slice(0, 80);
      if (body.brandColor !== undefined) bUpdate.brandColor = String(body.brandColor || '#2563eb').trim().slice(0, 20);
      if (body.brandLogo !== undefined) {
        var logoStr = String(body.brandLogo || '');
        if (logoStr.length > 45000) {
          return fail(400, 'Logo image is too large. Please upload a smaller image.');
        }
        bUpdate.brandLogo = logoStr;
      }
      var saved = writeSettings(tenantSS, bUpdate);
      return {
        ok: true,
        branding: {
          brandName: saved.brandName || '',
          brandColor: saved.brandColor || '#2563eb',
          brandLogo: saved.brandLogo || ''
        }
      };
    }

    if (pathname === '/api/tenant/google-sheet/sync' && method === 'POST') {
      refreshTenantDerivedTabs(tenantRow, tenantSS);
      tenantRow.updated_at = new Date().toISOString();
      updateRowObj(masterSS, 'Tenants', MASTER_TABS.Tenants, tenantRow._rowIndex, tenantRow);
      return {
        ok: true,
        result: { ok: true, sheetName: state.gsheetName, spreadsheetUrl: state.gsheetUrl },
        tenant: computeTenantState(tenantRow)
      };
    }

    if (pathname === '/api/tenant/payment/submit-utr' && method === 'POST') {
      var utrNo = String(body.utr || '').trim();
      var payAmt = Math.max(0, Number(body.amountInr || 0));
      var payTitle = String(body.title || 'Maintenance / Space Cost').trim();
      var unlockCode = String(body.unlockCode || '').trim().toUpperCase();
      if (!utrNo) return fail(400, 'UTR number is required.');
      var pAll = readTable(masterSS, 'Payments');
      appendObj(masterSS, 'Payments', MASTER_TABS.Payments, {
        id: nextId(pAll),
        tenant_code: state.tenantCode,
        plan: state.plan || 'maintenance',
        amount_inr: payAmt,
        payment_ref: utrNo,
        notes: 'UTR_PENDING | ' + payTitle + (unlockCode ? ' | UNLOCK:' + unlockCode : ''),
        period_days: 30,
        created_by: state.ownerEmail,
        created_at: new Date().toISOString()
      });
      logAudit(masterSS, state.ownerEmail, 'UTR_SUBMITTED', state.tenantCode, 'UTR: ' + utrNo + ' Rs.' + payAmt + (unlockCode ? ' Unlock:' + unlockCode : ''));
      return { ok: true, utr: utrNo };
    }

    return fail(404, 'Tenant route not found: ' + pathname);
  }

  // ── EMPLOYEE MOBILE APP ROUTES ──
  if (pathname.indexOf('/api/employee/') === 0) {
    if (!auth || auth.role !== 'employee') return fail(401, 'Employee authentication required.');
    var eTenant = findTenant(masterSS, auth.tenantCode);
    if (!eTenant) return fail(404, 'Organization not found.');
    var eState = computeTenantState(eTenant);
    if (!eState.allowed) return fail(403, eState.blockReason, eState.blockMessage);
    var eSS = getTenantSS(eTenant);
    var empRow = readTable(eSS, 'Employees').find(function (x) { return String(x.employee_id) === String(auth.employeeId); });
    if (!empRow) return fail(403, 'Employee account not found.');
    var eZones = readTable(eSS, 'Geofence_Zones');
    var eSettings = readSettings(eSS);
    if (eSettings.deviceLockEnabled !== 'false' && eState.features.deviceLock !== false) {
      if (!empRow.device_id || (auth.deviceId && String(empRow.device_id) !== String(auth.deviceId))) {
        return fail(401, 'DEVICE_RESET', 'This device was reset or moved to another mobile. Please sign in again.');
      }
    }
    if (String(empRow.status).toLowerCase() !== 'active') {
      return fail(401, 'ACCOUNT_BLOCKED', 'Your login access has been blocked by Admin.');
    }

    if (pathname === '/api/employee/me' && method === 'GET') {
      var td = indiaDate();
      var tdRec = readTable(eSS, 'Attendance').find(function (a) {
        return String(a.employee_id) === String(empRow.employee_id) && String(a.date).slice(0, 10) === td;
      });
      var empPhotoMap = readPhotoMap(eSS);
      return {
        ok: true,
        employee: sanitizeEmployee(empRow, empPhotoMap),
        tenant: eState,
        zones: eZones,
        settings: eSettings,
        today: td,
        todayRecord: tdRec || null
      };
    }

    if (pathname === '/api/employee/profile/photo' && method === 'PUT') {
      var ePhoto = String(body.photo || '');
      if (ePhoto.length > 48000) return fail(400, 'Photo must be under 50KB after compression.');
      var pObj = {};
      pObj['photo_' + String(empRow.employee_id).toUpperCase()] = ePhoto;
      writeSettings(eSS, pObj);
      return { ok: true, photo: ePhoto };
    }

    if (pathname === '/api/employee/attendance/check-in' && method === 'POST') {
      if (eState.features.employeeCheckIn === false) {
        return fail(403, 'FEATURE_LOCKED', 'Check-In is currently disabled by Developer Admin.');
      }
      var geo = evaluateGeofence(body.latitude, body.longitude, body.accuracy, eZones);
      if (!geo.ok) return fail(400, geo.reason, geo.message);
      var dToday = indiaDate();
      var tNow = body.mockTime || indiaTime();
      var allAtt = readTable(eSS, 'Attendance');
      var existing = allAtt.find(function (a) {
        return String(a.employee_id) === String(empRow.employee_id) && String(a.date).slice(0, 10) === dToday;
      });
      if (existing && existing.in_time) return fail(409, 'ALREADY_CHECKED_IN', 'Already checked in today at ' + existing.in_time);
      var pol = evaluatePolicy({ in_time: tNow }, empRow, eSettings);
      var attObj = {
        id: nextId(allAtt),
        employee_id: empRow.employee_id,
        date: dToday,
        status: pol.status,
        in_time: tNow,
        out_time: '',
        in_lat: Number(body.latitude),
        in_lng: Number(body.longitude),
        in_accuracy: Number(body.accuracy || 0),
        in_distance_m: Math.round(geo.distanceMeters),
        in_zone_name: geo.zoneName,
        device_id: auth.deviceId || '',
        remarks: String(body.remarks || ''),
        manual: 0,
        late_approval: pol.lateApproval,
        late_minutes: pol.lateMinutes,
        overtime_minutes: pol.overtimeMinutes,
        early_checkout_confirmed: 0,
        half_cl: 0,
        updated_by: empRow.employee_id,
        updated_at: new Date().toISOString()
      };
      appendObj(eSS, 'Attendance', TENANT_TABS.Attendance, attObj);
      refreshTenantDerivedTabs(eTenant, eSS);
      return { ok: true, geo: geo, policy: pol, record: attObj };
    }

    if (pathname === '/api/employee/attendance/check-out' && method === 'POST') {
      if (eState.features.employeeCheckOut === false) {
        return fail(403, 'FEATURE_LOCKED', 'Check-Out is currently disabled by Developer Admin.');
      }
      var geoOut = evaluateGeofence(body.latitude, body.longitude, body.accuracy, eZones);
      if (!geoOut.ok) return fail(400, geoOut.reason, geoOut.message);
      var oToday = indiaDate();
      var oTime = body.mockTime || indiaTime();
      var exOut = readTable(eSS, 'Attendance').find(function (a) {
        return String(a.employee_id) === String(empRow.employee_id) && String(a.date).slice(0, 10) === oToday;
      });
      if (!exOut || !exOut.in_time) return fail(400, 'Check in first before checking out.');
      var polOut = evaluatePolicy({
        in_time: exOut.in_time,
        out_time: oTime,
        late_approval: exOut.late_approval,
        early_checkout_confirmed: Boolean(body.earlyCheckoutConfirmed)
      }, empRow, eSettings);
      if (polOut.needsEarlyConfirmation) {
        return fail(409, 'EARLY_CHECKOUT_CONFIRMATION_REQUIRED', 'Checking out before shift end deducts 0.5 CL (Half CL). Confirm to continue.');
      }
      var deltaCl = Number(polOut.halfCL || 0) - Number(exOut.half_cl || 0);
      exOut.out_time = oTime;
      exOut.out_lat = Number(body.latitude);
      exOut.out_lng = Number(body.longitude);
      exOut.out_accuracy = Number(body.accuracy || 0);
      exOut.out_distance_m = Math.round(geoOut.distanceMeters);
      exOut.status = polOut.status;
      exOut.early_checkout_confirmed = body.earlyCheckoutConfirmed ? 1 : 0;
      exOut.half_cl = polOut.halfCL;
      exOut.overtime_minutes = polOut.overtimeMinutes;
      exOut.updated_by = empRow.employee_id;
      exOut.updated_at = new Date().toISOString();
      updateRowObj(eSS, 'Attendance', TENANT_TABS.Attendance, exOut._rowIndex, exOut);
      if (deltaCl !== 0) {
        empRow.used_cl = Math.max(0, Number(empRow.used_cl || 0) + deltaCl);
        updateRowObj(eSS, 'Employees', TENANT_TABS.Employees, empRow._rowIndex, empRow);
      }
      refreshTenantDerivedTabs(eTenant, eSS);
      return { ok: true, geo: geoOut, policy: polOut, record: exOut };
    }

    if (pathname === '/api/employee/attendance/history' && method === 'GET') {
      var hist = readTable(eSS, 'Attendance').filter(function (a) {
        return String(a.employee_id) === String(empRow.employee_id);
      }).map(function (a) { a.date = String(a.date).slice(0, 10); return a; }).reverse();
      return { ok: true, history: hist };
    }

    if (pathname === '/api/employee/leaves' && method === 'POST') {
      var lvAll = readTable(eSS, 'Leave_Applications');
      var fDate = String(body.fromDate || '').slice(0, 10);
      if (!fDate) return fail(400, 'From date is required.');
      appendObj(eSS, 'Leave_Applications', TENANT_TABS.Leave_Applications, {
        id: nextId(lvAll),
        employee_id: empRow.employee_id,
        type: String(body.type || 'CL'),
        from_date: fDate,
        to_date: String(body.toDate || fDate).slice(0, 10),
        days: Math.max(0.5, Number(body.days || 1)),
        reason: String(body.reason || ''),
        status: 'Pending',
        admin_remarks: '',
        applied_at: new Date().toISOString(),
        reviewed_by: '',
        reviewed_at: ''
      });
      refreshTenantDerivedTabs(eTenant, eSS);
      return { ok: true };
    }

    return fail(404, 'Employee route not found.');
  }

  // ── DEVELOPER SUPER ADMIN ROUTES ──
  if (pathname.indexOf('/api/dev/') === 0) {
    if (!auth || auth.role !== 'developer_admin') return fail(401, 'Developer Admin authentication required.');

    if (pathname === '/api/dev/overview' && method === 'GET') {
      var tStates = readTable(masterSS, 'Tenants').map(computeTenantState);
      var pays = readTable(masterSS, 'Payments');
      var rev = pays.reduce(function (s, p) { return s + Number(p.amount_inr || 0); }, 0);
      return {
        ok: true,
        summary: {
          totalTenants: tStates.length,
          activeTrials: tStates.filter(function (t) { return t.plan === 'trial' && t.allowed; }).length,
          expiredTrials: tStates.filter(function (t) { return t.plan === 'trial' && t.expired; }).length,
          paidTenants: tStates.filter(function (t) { return t.plan !== 'trial' && t.allowed; }).length,
          suspendedTenants: tStates.filter(function (t) { return t.status !== 'active'; }).length,
          totalRevenueInr: rev
        }
      };
    }

    if (pathname === '/api/dev/tenants' && method === 'GET') {
      var list = readTable(masterSS, 'Tenants').reverse().map(function (r) {
        var st = computeTenantState(r);
        var stats = { fileSizeBytes: 0, employeeCount: 0, attendanceCount: 0, zoneCount: 0 };
        try {
          var s = getTenantSS(r);
          stats.employeeCount = readTable(s, 'Employees').length;
          stats.attendanceCount = readTable(s, 'Attendance').length;
          stats.zoneCount = readTable(s, 'Geofence_Zones').length;
        } catch (e) {}
        return Object.assign({}, st, { dbStats: stats });
      });
      return { ok: true, tenants: list };
    }

    if (pathname === '/api/dev/payments' && method === 'GET') {
      return { ok: true, payments: readTable(masterSS, 'Payments').reverse() };
    }

    var mDelPay = pathname.match(/^\/api\/dev\/payments\/(\d+)$/);
    if (mDelPay && method === 'DELETE') {
      var pid = Number(mDelPay[1]);
      var pRow = readTable(masterSS, 'Payments').find(function (p) { return Number(p.id) === pid; });
      if (!pRow) return fail(404, 'Payment record not found.');
      deleteRowByIndex(masterSS, 'Payments', pRow._rowIndex);
      logAudit(masterSS, auth.email, 'PAYMENT_DELETED', pRow.tenant_code, 'Deleted/Refunded payment #' + pid + ' Rs.' + pRow.amount_inr);
      return { ok: true, deletedId: pid };
    }

    if (pathname === '/api/dev/audit' && method === 'GET') {
      return { ok: true, logs: readTable(masterSS, 'Audit').reverse().slice(0, 200) };
    }

    if (pathname === '/api/dev/change-password' && method === 'POST') {
      var curPwd = String(body.currentPassword || '');
      var newPwd = String(body.newPassword || '');
      if (newPwd.length < 6) return fail(400, 'New password must be at least 6 characters.');
      var devRows = readTable(masterSS, 'Developer_Admins');
      var meDev = devRows.find(function (x) { return String(x.email).toLowerCase() === String(auth.email).toLowerCase(); });
      if (!meDev || !verifySecret(curPwd, meDev.password_hash)) {
        return fail(401, 'Current password is incorrect.');
      }
      meDev.password_hash = hashSecret(newPwd);
      updateRowObj(masterSS, 'Developer_Admins', MASTER_TABS.Developer_Admins, meDev._rowIndex, meDev);
      logAudit(masterSS, auth.email, 'DEV_PASSWORD_CHANGED', auth.email, 'Developer password updated');
      return { ok: true, message: 'Password updated successfully.' };
    }

    var mDevResetPwd = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/reset-password$/);
    if (mDevResetPwd && method === 'POST') {
      var rpRow = findTenant(masterSS, decodeURIComponent(mDevResetPwd[1]));
      if (!rpRow) return fail(404, 'Tenant not found.');
      var rpNew = String(body.newPassword || 'School@123').trim();
      if (rpNew.length < 6) return fail(400, 'Password must be at least 6 characters.');
      rpRow.password_hash = hashSecret(rpNew);
      rpRow.updated_at = new Date().toISOString();
      updateRowObj(masterSS, 'Tenants', MASTER_TABS.Tenants, rpRow._rowIndex, rpRow);
      logAudit(masterSS, auth.email, 'TENANT_PASSWORD_RESET', rpRow.tenant_code, 'Admin login password reset by Developer');
      return {
        ok: true,
        tenantCode: rpRow.tenant_code,
        email: rpRow.owner_email,
        newPassword: rpNew,
        message: 'Password reset successfully for ' + rpRow.org_name
      };
    }

    var mDevUp = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/upgrade$/);
    if (mDevUp && method === 'POST') {
      var uRow = findTenant(masterSS, decodeURIComponent(mDevUp[1]));
      if (!uRow) return fail(404, 'Tenant not found.');
      var pKey = PLANS[body.plan] ? body.plan : 'pro';
      var pDef = PLANS[pKey];
      var pDays = Math.max(1, Number(body.periodDays || pDef.durationDays || 365));
      var amt = Number(body.amountInr === undefined ? pDef.priceInr : body.amountInr);
      var pNow = new Date().toISOString();
      uRow.plan = pKey;
      uRow.status = 'active';
      uRow.paid_until = new Date(Date.now() + pDays * 86400000).toISOString();
      uRow.features_json = JSON.stringify(pDef.features);
      uRow.lock_message = '';
      uRow.updated_at = pNow;
      updateRowObj(masterSS, 'Tenants', MASTER_TABS.Tenants, uRow._rowIndex, uRow);
      appendObj(masterSS, 'Payments', MASTER_TABS.Payments, {
        id: nextId(readTable(masterSS, 'Payments')),
        tenant_code: uRow.tenant_code,
        plan: pKey,
        amount_inr: amt,
        payment_ref: String(body.paymentRef || randomCode('PAY', 3)),
        notes: String(body.notes || 'Upgraded via Developer Admin'),
        period_days: pDays,
        created_by: auth.email,
        created_at: pNow
      });
      logAudit(masterSS, auth.email, 'TENANT_UPGRADED', uRow.tenant_code, pKey + ' Rs.' + amt);
      return { ok: true, tenant: computeTenantState(uRow) };
    }

    var mDevExt = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/extend-trial$/);
    if (mDevExt && method === 'POST') {
      var xRow = findTenant(masterSS, decodeURIComponent(mDevExt[1]));
      if (!xRow) return fail(404, 'Tenant not found.');
      var addDays = Math.max(1, Math.min(365, Number(body.days || 7)));
      var existingMs = Date.parse(String(xRow.trial_ends_at || ''));
      var baseMs = isFinite(existingMs) && existingMs > Date.now() ? existingMs : Date.now();
      var newEndIso = new Date(baseMs + addDays * 86400000).toISOString();
      xRow.plan = 'trial';
      xRow.trial_ends_at = newEndIso;
      xRow.trial_days = Number(xRow.trial_days || 7) + addDays;
      xRow.status = 'active';
      xRow.lock_message = '';
      xRow.updated_at = new Date().toISOString();
      updateRowObj(masterSS, 'Tenants', MASTER_TABS.Tenants, xRow._rowIndex, xRow);
      logAudit(masterSS, auth.email, 'TRIAL_EXTENDED', xRow.tenant_code, '+' + addDays + ' days -> ' + newEndIso);
      return { ok: true, tenant: computeTenantState(xRow) };
    }

    var mDevSt = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/status$/);
    if (mDevSt && method === 'POST') {
      var sRow = findTenant(masterSS, decodeURIComponent(mDevSt[1]));
      if (!sRow) return fail(404, 'Tenant not found.');
      sRow.status = body.status === 'suspended' ? 'suspended' : 'active';
      sRow.lock_message = sRow.status === 'suspended' ? String(body.lockMessage || 'Suspended by Developer Admin.') : '';
      sRow.updated_at = new Date().toISOString();
      updateRowObj(masterSS, 'Tenants', MASTER_TABS.Tenants, sRow._rowIndex, sRow);
      logAudit(masterSS, auth.email, 'TENANT_STATUS', sRow.tenant_code, sRow.status);
      return { ok: true, tenant: computeTenantState(sRow) };
    }

    var mDevFeat = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/features$/);
    if (mDevFeat && method === 'PUT') {
      var fRow = findTenant(masterSS, decodeURIComponent(mDevFeat[1]));
      if (!fRow) return fail(404, 'Tenant not found.');
      var merged = Object.assign({}, safeJson(fRow.features_json, {}), body.features || {});
      fRow.features_json = JSON.stringify(merged);
      fRow.updated_at = new Date().toISOString();
      updateRowObj(masterSS, 'Tenants', MASTER_TABS.Tenants, fRow._rowIndex, fRow);
      return { ok: true, tenant: computeTenantState(fRow) };
    }

    var mDevNotice = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/notice$/);
    if (mDevNotice && method === 'POST') {
      var nRow = findTenant(masterSS, decodeURIComponent(mDevNotice[1]));
      if (!nRow) return fail(404, 'Tenant not found.');
      nRow.notice_title = String(body.title || '');
      nRow.notice_message = String(body.message || '');
      nRow.updated_at = new Date().toISOString();
      updateRowObj(masterSS, 'Tenants', MASTER_TABS.Tenants, nRow._rowIndex, nRow);
      return { ok: true };
    }

    var mDevZones = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/zones$/);
    if (mDevZones && method === 'GET') {
      var zt = findTenant(masterSS, decodeURIComponent(mDevZones[1]));
      if (!zt) return fail(404, 'Tenant not found.');
      return { ok: true, zones: readTable(getTenantSS(zt), 'Geofence_Zones').reverse() };
    }
    if (mDevZones && method === 'POST') {
      var ztAdd = findTenant(masterSS, decodeURIComponent(mDevZones[1]));
      if (!ztAdd) return fail(404, 'Tenant not found.');
      var lat = Number(body.latitude), lng = Number(body.longitude);
      if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        return fail(400, 'Invalid coordinates: Latitude must be -90 to 90 and Longitude must be -180 to 180.');
      }
      var zSS = getTenantSS(ztAdd);
      var zAll = readTable(zSS, 'Geofence_Zones');
      var nowZ = new Date().toISOString();
      var zNameIn = String(body.name || ztAdd.org_name + ' Main Location').trim();
      var existingSame = zAll.find(function (z) { return String(z.name).trim().toLowerCase() === zNameIn.toLowerCase(); });
      if (existingSame) {
        existingSame.name = zNameIn;
        existingSame.latitude = lat;
        existingSame.longitude = lng;
        existingSame.radius_meters = Math.max(10, Number(body.radiusMeters || 100));
        existingSame.max_accuracy_meters = Math.max(10, Number(body.maxAccuracyMeters || 100));
        existingSame.updated_at = nowZ;
        updateRowObj(zSS, 'Geofence_Zones', TENANT_TABS.Geofence_Zones, existingSame._rowIndex, existingSame);
        refreshTenantDerivedTabs(ztAdd, zSS);
        logAudit(masterSS, auth.email, 'DEV_ZONE_UPDATED', ztAdd.tenant_code, existingSame.name + ' (' + lat + ',' + lng + ',' + existingSame.radius_meters + 'm)');
        return { ok: true, zone: existingSame };
      }
      var zNew = {
        id: nextId(zAll),
        name: zNameIn,
        latitude: lat,
        longitude: lng,
        radius_meters: Math.max(10, Number(body.radiusMeters || 100)),
        max_accuracy_meters: Math.max(10, Number(body.maxAccuracyMeters || 100)),
        active: 1,
        created_at: nowZ,
        updated_at: nowZ
      };
      appendObj(zSS, 'Geofence_Zones', TENANT_TABS.Geofence_Zones, zNew);
      refreshTenantDerivedTabs(ztAdd, zSS);
      logAudit(masterSS, auth.email, 'DEV_ZONE_ADDED', ztAdd.tenant_code, zNew.name + ' (' + lat + ',' + lng + ',' + zNew.radius_meters + 'm)');
      return { ok: true, zone: zNew };
    }

    var mDevZoneDel = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/zones\/(\d+)$/);
    if (mDevZoneDel && method === 'PUT') {
      var ztEdit = findTenant(masterSS, decodeURIComponent(mDevZoneDel[1]));
      if (!ztEdit) return fail(404, 'Tenant not found.');
      var zsEdit = getTenantSS(ztEdit);
      var targetEdit = readTable(zsEdit, 'Geofence_Zones').find(function (z) { return Number(z.id) === Number(mDevZoneDel[2]); });
      if (!targetEdit) return fail(404, 'Zone not found.');
      if (body.name !== undefined && String(body.name).trim()) targetEdit.name = String(body.name).trim();
      if (body.latitude !== undefined) {
        var editLat = Number(body.latitude);
        if (!isFinite(editLat) || Math.abs(editLat) > 90) return fail(400, 'Latitude must be between -90 and 90.');
        targetEdit.latitude = editLat;
      }
      if (body.longitude !== undefined) {
        var editLng = Number(body.longitude);
        if (!isFinite(editLng) || Math.abs(editLng) > 180) return fail(400, 'Longitude must be between -180 and 180.');
        targetEdit.longitude = editLng;
      }
      if (body.radiusMeters !== undefined && isFinite(Number(body.radiusMeters))) targetEdit.radius_meters = Math.max(10, Number(body.radiusMeters));
      if (body.maxAccuracyMeters !== undefined && isFinite(Number(body.maxAccuracyMeters))) targetEdit.max_accuracy_meters = Math.max(10, Number(body.maxAccuracyMeters));
      if (body.active !== undefined) targetEdit.active = body.active ? 1 : 0;
      targetEdit.updated_at = new Date().toISOString();
      updateRowObj(zsEdit, 'Geofence_Zones', TENANT_TABS.Geofence_Zones, targetEdit._rowIndex, targetEdit);
      refreshTenantDerivedTabs(ztEdit, zsEdit);
      logAudit(masterSS, auth.email, 'DEV_ZONE_UPDATED', ztEdit.tenant_code, targetEdit.name + ' (' + targetEdit.latitude + ',' + targetEdit.longitude + ',' + targetEdit.radius_meters + 'm)');
      return { ok: true, zone: targetEdit };
    }
    if (mDevZoneDel && method === 'DELETE') {
      var ztDel = findTenant(masterSS, decodeURIComponent(mDevZoneDel[1]));
      if (!ztDel) return fail(404, 'Tenant not found.');
      var zsDel = getTenantSS(ztDel);
      var targetZ = readTable(zsDel, 'Geofence_Zones').find(function (z) { return Number(z.id) === Number(mDevZoneDel[2]); });
      if (targetZ) deleteRowByIndex(zsDel, 'Geofence_Zones', targetZ._rowIndex);
      return { ok: true };
    }

    var mDevSync = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/google-sheet\/sync$/);
    if (mDevSync && method === 'POST') {
      var syRow = findTenant(masterSS, decodeURIComponent(mDevSync[1]));
      if (!syRow) return fail(404, 'Tenant not found.');
      refreshTenantDerivedTabs(syRow, getTenantSS(syRow));
      return { ok: true, result: { ok: true, sheetName: syRow.gsheet_name, spreadsheetUrl: syRow.gsheet_url } };
    }

    return fail(404, 'Developer route not found: ' + pathname);
  }

  return fail(404, 'Route not found: ' + pathname);
}

// Legacy Node sync handler (kept for backward compatibility)
function handleLegacySync(payload) {
  var ss = payload.spreadsheetId ? SpreadsheetApp.openById(payload.spreadsheetId) : SpreadsheetApp.create(payload.spreadsheetName || 'Attendance DB');
  var tabsData = payload.tabs || {};
  Object.keys(TENANT_TABS).forEach(function (tabName) {
    var sh = ensureTab(ss, tabName, TENANT_TABS[tabName]);
    var rows = tabsData[tabName];
    if (Array.isArray(rows) && rows.length > 0 && Array.isArray(rows[0])) {
      var colCount = rows[0].length;
      sh.clearContents();
      var normalized = rows.map(function (r) {
        var row = Array.isArray(r) ? r.slice(0, colCount) : [];
        while (row.length < colCount) row.push('');
        return row;
      });
      sh.getRange(1, 1, normalized.length, colCount).setValues(normalized);
      sh.getRange(1, 1, 1, colCount).setFontWeight('bold').setBackground('#0f172a').setFontColor('#ffffff');
      sh.setFrozenRows(1);
    }
  });
  return jsonOut({ ok: true, spreadsheetId: ss.getId(), spreadsheetUrl: ss.getUrl(), spreadsheetName: ss.getName() });
}
