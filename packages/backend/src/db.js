const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const {
  DATA_DIR,
  TENANTS_DIR,
  MASTER_DB_PATH,
  DEV_ADMIN_EMAIL,
  DEV_ADMIN_PASSWORD,
  PLANS,
  DEFAULT_TRIAL_DAYS,
  getPlanDefaults,
} = require('./config');
const { hashPassword, sanitizeTenantCode } = require('./crypto');

let masterDb = null;
const tenantDbs = new Map();

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(TENANTS_DIR, { recursive: true });
}

function getMasterDb() {
  if (masterDb) return masterDb;
  ensureDirs();
  masterDb = new DatabaseSync(MASTER_DB_PATH);
  masterDb.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS developer_admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tenants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_code TEXT UNIQUE NOT NULL,
      org_name TEXT NOT NULL,
      org_type TEXT NOT NULL DEFAULT 'School',
      address TEXT DEFAULT '',
      owner_name TEXT NOT NULL,
      owner_email TEXT UNIQUE NOT NULL,
      owner_mobile TEXT DEFAULT '',
      password_hash TEXT NOT NULL,
      activation_code TEXT UNIQUE NOT NULL,
      db_filename TEXT NOT NULL,
      gsheet_name TEXT DEFAULT '',
      gsheet_id TEXT DEFAULT '',
      gsheet_url TEXT DEFAULT '',
      gsheet_webhook_url TEXT DEFAULT '',
      gsheet_status TEXT NOT NULL DEFAULT 'not_configured',
      gsheet_last_sync TEXT DEFAULT '',
      gsheet_error TEXT DEFAULT '',
      plan TEXT NOT NULL DEFAULT 'trial',
      status TEXT NOT NULL DEFAULT 'active',
      trial_days INTEGER NOT NULL DEFAULT 7,
      trial_ends_at TEXT,
      paid_until TEXT,
      features_json TEXT NOT NULL,
      lock_message TEXT DEFAULT '',
      notice_title TEXT DEFAULT '',
      notice_message TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_code TEXT NOT NULL,
      plan TEXT NOT NULL,
      amount_inr REAL NOT NULL DEFAULT 0,
      payment_ref TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      period_days INTEGER NOT NULL DEFAULT 365,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT DEFAULT '',
      details TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );
  `);

  // Migrate older master.sqlite databases safely
  const tenantCols = new Set(
    masterDb
      .prepare('PRAGMA table_info(tenants)')
      .all()
      .map((c) => c.name)
  );
  const migrations = [
    ['org_type', "TEXT NOT NULL DEFAULT 'School'"],
    ['gsheet_name', "TEXT DEFAULT ''"],
    ['gsheet_id', "TEXT DEFAULT ''"],
    ['gsheet_url', "TEXT DEFAULT ''"],
    ['gsheet_webhook_url', "TEXT DEFAULT ''"],
    ['gsheet_status', "TEXT NOT NULL DEFAULT 'not_configured'"],
    ['gsheet_last_sync', "TEXT DEFAULT ''"],
    ['gsheet_error', "TEXT DEFAULT ''"],
  ];
  for (const [col, def] of migrations) {
    if (!tenantCols.has(col)) {
      masterDb.exec(`ALTER TABLE tenants ADD COLUMN ${col} ${def}`);
    }
  }

  const existingAdmin = masterDb
    .prepare('SELECT id FROM developer_admins WHERE email = ?')
    .get(DEV_ADMIN_EMAIL);
  if (!existingAdmin) {
    masterDb
      .prepare(
        'INSERT INTO developer_admins (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)'
      )
      .run(
        DEV_ADMIN_EMAIL,
        'Developer Super Admin',
        hashPassword(DEV_ADMIN_PASSWORD),
        new Date().toISOString()
      );
  }

  return masterDb;
}

function getTenantDbPath(tenantCode) {
  const safe = sanitizeTenantCode(tenantCode);
  if (!safe) throw new Error('Invalid tenant code');
  return path.join(TENANTS_DIR, `${safe}.sqlite`);
}

function getTenantDb(tenantCode) {
  const safe = sanitizeTenantCode(tenantCode);
  if (!safe) throw new Error('Invalid tenant code');
  if (tenantDbs.has(safe)) return tenantDbs.get(safe);

  ensureDirs();
  const dbPath = getTenantDbPath(safe);
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Employee',
      department TEXT DEFAULT '',
      mobile TEXT DEFAULT '',
      email TEXT DEFAULT '',
      gender TEXT DEFAULT '',
      pin_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Active',
      device_id TEXT DEFAULT '',
      first_login TEXT DEFAULT '',
      annual_cl REAL NOT NULL DEFAULT 12,
      used_cl REAL NOT NULL DEFAULT 0,
      shift_start TEXT DEFAULT '10:00',
      shift_end TEXT DEFAULT '16:00',
      relaxation_minutes INTEGER NOT NULL DEFAULT 10,
      admin_enabled INTEGER NOT NULL DEFAULT 0,
      admin_permissions TEXT DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS geofence_zones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      radius_meters INTEGER NOT NULL DEFAULT 100,
      max_accuracy_meters INTEGER NOT NULL DEFAULT 100,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id TEXT NOT NULL,
      date TEXT NOT NULL,
      status TEXT NOT NULL,
      in_time TEXT DEFAULT '',
      out_time TEXT DEFAULT '',
      in_lat REAL,
      in_lng REAL,
      in_accuracy REAL,
      in_distance_m REAL,
      in_zone_name TEXT DEFAULT '',
      out_lat REAL,
      out_lng REAL,
      out_accuracy REAL,
      out_distance_m REAL,
      device_id TEXT DEFAULT '',
      selfie_data TEXT DEFAULT '',
      remarks TEXT DEFAULT '',
      manual INTEGER NOT NULL DEFAULT 0,
      late_approval TEXT NOT NULL DEFAULT 'Not required',
      late_minutes INTEGER NOT NULL DEFAULT 0,
      overtime_minutes INTEGER NOT NULL DEFAULT 0,
      early_checkout_confirmed INTEGER NOT NULL DEFAULT 0,
      half_cl REAL NOT NULL DEFAULT 0,
      updated_by TEXT DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE(employee_id, date)
    );

    CREATE TABLE IF NOT EXISTS leave_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'CL',
      from_date TEXT NOT NULL,
      to_date TEXT NOT NULL,
      days REAL NOT NULL,
      reason TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pending',
      admin_remarks TEXT DEFAULT '',
      applied_at TEXT NOT NULL,
      reviewed_by TEXT DEFAULT '',
      reviewed_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS holidays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      days REAL NOT NULL DEFAULT 1,
      type TEXT DEFAULT 'Public',
      remarks TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );
  `);

  // Seed default org settings if empty
  const defaultSettings = {
    officeStart: '10:00',
    officeEnd: '16:00',
    relaxationMinutes: '10',
    selfieRequired: 'false',
    deviceLockEnabled: 'true',
  };
  const upsertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
  );
  for (const [k, v] of Object.entries(defaultSettings)) {
    upsertSetting.run(k, v);
  }

  tenantDbs.set(safe, db);
  return db;
}

function getTenantSettings(tenantDb) {
  const rows = tenantDb.prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}

function logTenantAudit(tenantDb, actor, action, details = '') {
  tenantDb
    .prepare(
      'INSERT INTO audit_log (actor, action, details, created_at) VALUES (?, ?, ?, ?)'
    )
    .run(String(actor || 'system'), String(action), String(details || ''), new Date().toISOString());
}

function logPlatformAudit(actor, action, target = '', details = '') {
  const db = getMasterDb();
  db.prepare(
    'INSERT INTO platform_audit (actor, action, target, details, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(String(actor || 'system'), String(action), String(target || ''), String(details || ''), new Date().toISOString());
}

function computeTenantState(tenant) {
  if (!tenant) return null;
  const defaults = getPlanDefaults(tenant.plan);
  let overrides = {};
  try {
    overrides = JSON.parse(tenant.features_json || '{}');
  } catch {
    overrides = {};
  }
  const features = { ...defaults.features, ...overrides };
  const now = Date.now();
  const expiryIso = tenant.plan === 'trial' ? tenant.trial_ends_at : tenant.paid_until;
  const expiryMs = expiryIso ? Date.parse(expiryIso) : null;
  const expired = expiryMs !== null && Number.isFinite(expiryMs) && now > expiryMs;
  const remainingDays =
    expiryMs !== null && Number.isFinite(expiryMs)
      ? Math.max(0, Math.ceil((expiryMs - now) / 86400000))
      : null;

  const suspended = tenant.status !== 'active';
  const allowed = !suspended && !expired;

  let blockReason = null;
  let blockMessage = '';
  if (suspended) {
    blockReason = 'TENANT_SUSPENDED';
    blockMessage = tenant.lock_message || 'Organization account is suspended. Contact support.';
  } else if (expired) {
    blockReason = tenant.plan === 'trial' ? 'TRIAL_EXPIRED' : 'SUBSCRIPTION_EXPIRED';
    blockMessage =
      tenant.plan === 'trial'
        ? 'Your 7-day free trial has expired. Upgrade to a Paid Plan to continue.'
        : 'Your paid subscription has expired. Renew to unlock access.';
  }

  return {
    tenantCode: tenant.tenant_code,
    orgName: tenant.org_name,
    orgType: tenant.org_type || 'School',
    address: tenant.address || '',
    ownerName: tenant.owner_name,
    ownerEmail: tenant.owner_email,
    ownerMobile: tenant.owner_mobile || '',
    activationCode: tenant.activation_code,
    dbFilename: tenant.db_filename,
    gsheetName: tenant.gsheet_name || '',
    gsheetId: tenant.gsheet_id || '',
    gsheetUrl: tenant.gsheet_url || '',
    gsheetWebhookUrl: tenant.gsheet_webhook_url || '',
    gsheetStatus: tenant.gsheet_status || 'not_configured',
    gsheetLastSync: tenant.gsheet_last_sync || '',
    gsheetError: tenant.gsheet_error || '',
    plan: tenant.plan,
    planName: defaults.name,
    status: tenant.status,
    trialDays: tenant.trial_days || DEFAULT_TRIAL_DAYS,
    trialEndsAt: tenant.trial_ends_at || null,
    paidUntil: tenant.paid_until || null,
    expiresAt: expiryIso || null,
    remainingDays,
    expired,
    allowed,
    blockReason,
    blockMessage,
    features,
    lockMessage: tenant.lock_message || '',
    noticeTitle: tenant.notice_title || '',
    noticeMessage: tenant.notice_message || '',
    createdAt: tenant.created_at,
    updatedAt: tenant.updated_at,
  };
}

function buildLeaveReport(tenantDb, options = {}) {
  const fromDate = options.fromDate ? String(options.fromDate).slice(0, 10) : '';
  const toDate = options.toDate ? String(options.toDate).slice(0, 10) : '';
  const month = options.month ? String(options.month).slice(0, 7) : '';

  const employees = tenantDb.prepare('SELECT * FROM employees ORDER BY employee_id ASC').all();

  let leaveSql = 'SELECT * FROM leave_applications WHERE 1=1';
  const leaveParams = [];
  if (month) {
    leaveSql += ' AND (substr(from_date, 1, 7) = ? OR substr(to_date, 1, 7) = ?)';
    leaveParams.push(month, month);
  } else {
    if (fromDate) {
      leaveSql += ' AND to_date >= ?';
      leaveParams.push(fromDate);
    }
    if (toDate) {
      leaveSql += ' AND from_date <= ?';
      leaveParams.push(toDate);
    }
  }
  const leaves = tenantDb.prepare(leaveSql).all(...leaveParams);

  let attSql = 'SELECT * FROM attendance WHERE 1=1';
  const attParams = [];
  if (month) {
    attSql += ' AND substr(date, 1, 7) = ?';
    attParams.push(month);
  } else {
    if (fromDate) {
      attSql += ' AND date >= ?';
      attParams.push(fromDate);
    }
    if (toDate) {
      attSql += ' AND date <= ?';
      attParams.push(toDate);
    }
  }
  const attRows = tenantDb.prepare(attSql).all(...attParams);

  const leavesByEmp = new Map();
  for (const l of leaves) {
    if (!leavesByEmp.has(l.employee_id)) leavesByEmp.set(l.employee_id, []);
    leavesByEmp.get(l.employee_id).push(l);
  }
  const attByEmp = new Map();
  for (const a of attRows) {
    if (!attByEmp.has(a.employee_id)) attByEmp.set(a.employee_id, []);
    attByEmp.get(a.employee_id).push(a);
  }

  let totalAnnualCL = 0;
  let totalUsedCL = 0;
  let totalRemainingCL = 0;
  let totalApprovedRequests = 0;
  let totalPendingRequests = 0;
  let totalRejectedRequests = 0;
  let totalApprovedLeaveDays = 0;
  let totalHalfCLDays = 0;
  let totalAbsentDays = 0;
  let activeEmployees = 0;
  let deviceBoundEmployees = 0;

  const rows = employees.map((e) => {
    const empLeaves = leavesByEmp.get(e.employee_id) || [];
    const empAtt = attByEmp.get(e.employee_id) || [];

    const approved = empLeaves.filter((l) => l.status === 'Approved');
    const pending = empLeaves.filter((l) => l.status === 'Pending');
    const rejected = empLeaves.filter((l) => l.status === 'Rejected');

    const approvedLeaveDays = approved.reduce((sum, l) => sum + Number(l.days || 0), 0);
    const pendingLeaveDays = pending.reduce((sum, l) => sum + Number(l.days || 0), 0);
    const halfCLCount = empAtt.filter((a) => Number(a.half_cl || 0) > 0 || a.status === 'Half CL').length;
    const halfCLDays = empAtt.reduce((sum, a) => sum + Number(a.half_cl || (a.status === 'Half CL' ? 0.5 : 0)), 0);
    const presentDays = empAtt.filter((a) => a.status === 'Present' || a.status === 'Half CL').length;
    const absentDays = empAtt.filter((a) => a.status === 'Absent').length;
    const lateCount = empAtt.filter((a) => Number(a.late_minutes || 0) > 0 || a.late_approval === 'Pending').length;

    const annualCL = Number(e.annual_cl || 0);
    const usedCL = Number(e.used_cl || 0);
    const remainingCL = Math.max(0, annualCL - usedCL);

    totalAnnualCL += annualCL;
    totalUsedCL += usedCL;
    totalRemainingCL += remainingCL;
    totalApprovedRequests += approved.length;
    totalPendingRequests += pending.length;
    totalRejectedRequests += rejected.length;
    totalApprovedLeaveDays += approvedLeaveDays;
    totalHalfCLDays += halfCLDays;
    totalAbsentDays += absentDays;
    if (String(e.status).toLowerCase() === 'active') activeEmployees += 1;
    if (e.device_id) deviceBoundEmployees += 1;

    return {
      employeeId: e.employee_id,
      name: e.name,
      role: e.role,
      department: e.department || '',
      mobile: e.mobile || '',
      status: e.status,
      deviceBound: Boolean(e.device_id),
      annualCL,
      usedCL,
      remainingCL,
      approvedLeaves: approved.length,
      approvedLeaveDays,
      pendingLeaves: pending.length,
      pendingLeaveDays,
      rejectedLeaves: rejected.length,
      halfCLCount,
      halfCLDays,
      presentDays,
      absentDays,
      lateCount,
    };
  });

  return {
    filter: { month, fromDate, toDate },
    summary: {
      totalEmployees: employees.length,
      activeEmployees,
      deviceBoundEmployees,
      totalAnnualCL,
      totalUsedCL,
      totalRemainingCL,
      totalApprovedRequests,
      totalPendingRequests,
      totalRejectedRequests,
      totalApprovedLeaveDays,
      totalHalfCLDays,
      totalAbsentDays,
    },
    rows,
  };
}

function getTenantDbStats(tenantCode) {
  const dbPath = getTenantDbPath(tenantCode);
  let fileSizeBytes = 0;
  try {
    fileSizeBytes = fs.statSync(dbPath).size;
  } catch {
    fileSizeBytes = 0;
  }
  const db = getTenantDb(tenantCode);
  const employeeCount = db.prepare('SELECT COUNT(*) as c FROM employees').get().c;
  const attendanceCount = db.prepare('SELECT COUNT(*) as c FROM attendance').get().c;
  const zoneCount = db.prepare('SELECT COUNT(*) as c FROM geofence_zones WHERE active = 1').get().c;
  return { fileSizeBytes, employeeCount, attendanceCount, zoneCount };
}

function closeAllDbs() {
  for (const db of tenantDbs.values()) {
    try {
      db.close();
    } catch {}
  }
  tenantDbs.clear();
  if (masterDb) {
    try {
      masterDb.close();
    } catch {}
    masterDb = null;
  }
}

module.exports = {
  getMasterDb,
  getTenantDb,
  getTenantDbPath,
  getTenantSettings,
  logTenantAudit,
  logPlatformAudit,
  computeTenantState,
  getTenantDbStats,
  buildLeaveReport,
  closeAllDbs,
  PLANS,
};
