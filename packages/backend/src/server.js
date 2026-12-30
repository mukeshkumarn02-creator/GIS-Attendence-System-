const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const {
  ROOT_DIR,
  PORT,
  HOST,
  TOKEN_SECRET,
  DEFAULT_TRIAL_DAYS,
  PLANS,
  getPlanDefaults,
} = require('./config');
const {
  getMasterDb,
  getTenantDb,
  getTenantDbPath,
  getTenantSettings,
  logTenantAudit,
  logPlatformAudit,
  computeTenantState,
  getTenantDbStats,
  buildLeaveReport,
} = require('./db');
const {
  buildSheetName,
  getGoogleSheetsConfigStatus,
  syncOrgGoogleSheet,
  scheduleOrgGoogleSheetSync,
} = require('./googleSheets');
const {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  randomCode,
  sanitizeTenantCode,
} = require('./crypto');
const { evaluateGeofence, isValidCoordinate } = require('./gis');
const { indiaDate, indiaTime, evaluateAttendancePolicy } = require('./policy');

const APPS_DIR = path.join(ROOT_DIR, 'apps');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    ...extraHeaders,
  });
  res.end(body);
}

function sendCsv(res, filename, rows) {
  const escapeCell = (v) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = rows.map((r) => r.map(escapeCell).join(',')).join('\r\n');
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(csv);
}

function sendFileDownload(res, filePath, downloadName) {
  if (!fs.existsSync(filePath)) {
    return sendJson(res, 404, { ok: false, error: 'Database file not found' });
  }
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${downloadName}"`,
    'Content-Length': stat.size,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  fs.createReadStream(filePath).pipe(res);
}

function readJsonBody(req, maxBytes = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function getAuthPayload(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return verifyToken(token, TOKEN_SECRET);
}

function getTenantRow(tenantCode) {
  return getMasterDb()
    .prepare('SELECT * FROM tenants WHERE tenant_code = ?')
    .get(sanitizeTenantCode(tenantCode));
}

function requireTenantAuth(req, res, allowedRoles = ['tenant_admin', 'sub_admin']) {
  const auth = getAuthPayload(req);
  if (!auth || !allowedRoles.includes(auth.role)) {
    sendJson(res, 401, { ok: false, error: 'Authentication required. Please sign in.' });
    return null;
  }
  const tenant = getTenantRow(auth.tenantCode);
  if (!tenant) {
    sendJson(res, 404, { ok: false, error: 'Organization not found.' });
    return null;
  }
  const state = computeTenantState(tenant);
  return { auth, tenant, state, tenantDb: getTenantDb(tenant.tenant_code) };
}

function requireActiveTenant(res, state) {
  if (!state.allowed) {
    sendJson(res, 403, {
      ok: false,
      error: state.blockReason || 'ACCESS_BLOCKED',
      message: state.blockMessage || 'Subscription is inactive or expired.',
      tenant: {
        tenantCode: state.tenantCode,
        plan: state.plan,
        status: state.status,
        expiresAt: state.expiresAt,
        remainingDays: state.remainingDays,
      },
    });
    return false;
  }
  return true;
}

function requireFeature(res, state, featureKey, label) {
  if (!state.features[featureKey]) {
    sendJson(res, 403, {
      ok: false,
      error: 'FEATURE_LOCKED',
      feature: featureKey,
      message: `${label} is not available on your current plan (${state.planName}). Upgrade to a Paid Plan to unlock all features.`,
    });
    return false;
  }
  return true;
}

function requireDevAdmin(req, res) {
  const auth = getAuthPayload(req);
  if (!auth || auth.role !== 'developer_admin') {
    sendJson(res, 401, { ok: false, error: 'Developer Admin authentication required.' });
    return null;
  }
  return auth;
}

function sanitizeEmployeeRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    employeeId: row.employee_id,
    name: row.name,
    role: row.role,
    department: row.department || '',
    mobile: row.mobile || '',
    email: row.email || '',
    gender: row.gender || '',
    status: row.status,
    deviceBound: Boolean(row.device_id),
    firstLogin: row.first_login || '',
    annualCL: Number(row.annual_cl || 0),
    usedCL: Number(row.used_cl || 0),
    remainingCL: Math.max(0, Number(row.annual_cl || 0) - Number(row.used_cl || 0)),
    shiftStart: row.shift_start || '10:00',
    shiftEnd: row.shift_end || '16:00',
    relaxationMinutes: Number(row.relaxation_minutes || 0),
    adminEnabled: Boolean(row.admin_enabled),
    adminPermissions: safeJsonParse(row.admin_permissions, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function safeJsonParse(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function serveLandingPage(res) {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>GIS Attendance SaaS Platform</title>
  <style>
    :root { --bg:#071324; --card:#0f2038; --line:#1f3b63; --txt:#edf4ff; --mut:#97b1d4; --acc:#22c55e; --blu:#3b82f6; --amb:#f59e0b; --pur:#a855f7; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    body { margin:0; background:radial-gradient(circle at top,#123057,#071324 60%); color:var(--txt); min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px; }
    .wrap { max-width:980px; width:100%; }
    h1 { margin:0 0 8px; font-size:clamp(28px,4vw,42px); letter-spacing:-.02em; }
    p.sub { margin:0 0 28px; color:var(--mut); font-size:16px; line-height:1.5; }
    .badge { display:inline-block; background:rgba(34,197,94,.16); color:#86efac; border:1px solid rgba(34,197,94,.35); padding:5px 12px; border-radius:999px; font-size:12px; font-weight:700; margin-bottom:14px; }
    .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:16px; }
    a.card { text-decoration:none; color:var(--txt); background:var(--card); border:1px solid var(--line); border-radius:18px; padding:22px; transition:.2s transform,.2s border-color; display:flex; flex-direction:column; gap:8px; }
    a.card:hover { transform:translateY(-3px); border-color:var(--blu); }
    .icon { font-size:28px; }
    .card h2 { margin:0; font-size:18px; }
    .card p { margin:0; color:var(--mut); font-size:13px; line-height:1.5; }
    .tag { margin-top:auto; padding-top:10px; font-size:12px; font-weight:700; color:#93c5fd; }
    .meta { margin-top:26px; padding:16px 20px; background:rgba(15,32,56,.65); border:1px solid var(--line); border-radius:14px; color:var(--mut); font-size:13px; display:flex; flex-wrap:wrap; gap:14px; justify-content:space-between; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="badge">MULTI-TENANT GPS / GIS ATTENDANCE SYSTEM • DB-PER-TENANT</div>
    <h1>GIS Attendance SaaS Platform</h1>
    <p class="sub">Register your organization and instantly get your own isolated SQLite database with an automatic <strong>7-day limited trial</strong>. Upgrade to a full paid plan anytime from the Developer Admin panel to unlock every feature.</p>
    <div class="grid">
      <a class="card" href="/pc-admin/">
        <div class="icon">🖥️</div>
        <h2>PC Management Software</h2>
        <p>Register org, manage employees, GPS geofence zones, manual attendance, late approvals, leaves, CSV export & DB backups.</p>
        <div class="tag">Open PC Admin →</div>
      </a>
      <a class="card" href="/employee-app/">
        <div class="icon">📍</div>
        <h2>Employee GPS App</h2>
        <p>Live GPS location check-in/out with geofence radar map, device lock protection, attendance history & leave applications.</p>
        <div class="tag">Open Employee App →</div>
      </a>
      <a class="card" href="/admin-app/">
        <div class="icon">🛡️</div>
        <h2>Admin Monitor App</h2>
        <p>Mobile monitoring app for live today status, late approval decisions, leave approvals, and geofence inspection.</p>
        <div class="tag">Open Admin Monitor →</div>
      </a>
      <a class="card" href="/developer-admin/">
        <div class="icon">👑</div>
        <h2>Developer Admin Panel</h2>
        <p>Super Admin SaaS console: view all tenants & DB sizes, extend trials, upgrade to Paid (full unlock), toggle features & record payments.</p>
        <div class="tag">Open Developer Admin →</div>
      </a>
    </div>
    <div class="meta">
      <span>🗄️ Separate SQLite DB per Organization</span>
      <span>⏱️ Auto 7-Day Free Trial (Limited Features)</span>
      <span>💳 Full Unlock on Paid Upgrade</span>
      <span>🔒 Server-Side GPS & Device Lock</span>
    </div>
  </div>
</body>
</html>`;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

function serveStaticFile(res, baseDir, relPath) {
  const safeRel = relPath === '' || relPath === '/' ? 'index.html' : relPath.replace(/^\/+/, '');
  let target = path.resolve(baseDir, safeRel);
  if (!target.startsWith(path.resolve(baseDir))) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden' });
  }
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    target = path.join(target, 'index.html');
  }
  if (!fs.existsSync(target)) {
    return sendJson(res, 404, { ok: false, error: 'Not found' });
  }
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(target).pipe(res);
}

async function handleRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const method = req.method || 'GET';

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    });
    return res.end();
  }

  try {
    // ────────────────────────── HEALTH & PLANS ──────────────────────────
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        service: 'GIS Attendance Multi-Tenant SaaS API',
        version: '1.0.0',
        defaultTrialDays: DEFAULT_TRIAL_DAYS,
        now: new Date().toISOString(),
      });
    }

    if (pathname === '/api/plans' && method === 'GET') {
      return sendJson(res, 200, { ok: true, plans: Object.values(PLANS) });
    }

    // ────────────────────────── AUTH: REGISTER TENANT ──────────────────────────
    if (pathname === '/api/auth/register' && method === 'POST') {
      const body = await readJsonBody(req);
      const orgName = String(body.orgName || '').trim();
      const orgTypeRaw = String(body.orgType || 'School').trim();
      const orgType = ['School', 'Office', 'Institute', 'Other'].includes(orgTypeRaw) ? orgTypeRaw : 'School';
      const ownerName = String(body.ownerName || orgName).trim();
      const ownerEmail = String(body.ownerEmail || '').trim().toLowerCase();
      const ownerMobile = String(body.ownerMobile || '').trim();
      const address = String(body.address || '').trim();
      const password = String(body.password || '');
      const gsheetWebhookUrl = String(body.googleSheetWebhookUrl || '').trim();

      if (orgName.length < 2) {
        return sendJson(res, 400, { ok: false, error: 'Organization name is required (min 2 characters).' });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
        return sendJson(res, 400, { ok: false, error: 'Valid email address is required.' });
      }
      if (password.length < 6) {
        return sendJson(res, 400, { ok: false, error: 'Password must be at least 6 characters.' });
      }

      const master = getMasterDb();
      const existing = master
        .prepare('SELECT tenant_code FROM tenants WHERE owner_email = ?')
        .get(ownerEmail);
      if (existing) {
        return sendJson(res, 409, {
          ok: false,
          error: 'An organization is already registered with this email address.',
        });
      }

      let tenantCode = sanitizeTenantCode(body.tenantCode || '');
      if (!tenantCode || tenantCode.length < 3) {
        tenantCode = randomCode('ORG', 3);
      }
      const codeTaken = master
        .prepare('SELECT id FROM tenants WHERE tenant_code = ?')
        .get(tenantCode);
      if (codeTaken) {
        tenantCode = randomCode(tenantCode.slice(0, 6), 2);
      }

      const now = new Date();
      const trialDays = DEFAULT_TRIAL_DAYS;
      const trialEndsAt = new Date(now.getTime() + trialDays * 86400000).toISOString();
      const activationCode = randomCode('ACT', 4);
      const dbFilename = `${tenantCode}.sqlite`;
      const gsheetName = buildSheetName(orgName, tenantCode, orgType);
      const trialDefaults = getPlanDefaults('trial');

      master
        .prepare(
          `INSERT INTO tenants (
            tenant_code, org_name, org_type, address, owner_name, owner_email, owner_mobile,
            password_hash, activation_code, db_filename, gsheet_name, gsheet_webhook_url,
            gsheet_status, plan, status,
            trial_days, trial_ends_at, paid_until, features_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'not_configured', 'trial', 'active', ?, ?, NULL, ?, ?, ?)`
        )
        .run(
          tenantCode,
          orgName,
          orgType,
          address,
          ownerName,
          ownerEmail,
          ownerMobile,
          hashPassword(password),
          activationCode,
          dbFilename,
          gsheetName,
          gsheetWebhookUrl,
          trialDays,
          trialEndsAt,
          JSON.stringify(trialDefaults.features),
          now.toISOString(),
          now.toISOString()
        );

      // Provision isolated SQLite database file for this tenant immediately!
      const tenantDb = getTenantDb(tenantCode);
      if (isValidCoordinate(body.latitude, body.longitude)) {
        tenantDb
          .prepare(
            `INSERT INTO geofence_zones (name, latitude, longitude, radius_meters, max_accuracy_meters, active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
          )
          .run(
            `${orgName} Main Office`,
            Number(body.latitude),
            Number(body.longitude),
            Math.max(10, Number(body.radiusMeters || 100)),
            Math.max(10, Number(body.maxAccuracyMeters || 100)),
            now.toISOString(),
            now.toISOString()
          );
      }
      logTenantAudit(tenantDb, ownerEmail, 'TENANT_REGISTERED', `Created isolated DB ${dbFilename} (${orgType}) with ${trialDays}-day trial`);
      logPlatformAudit(ownerEmail, 'TENANT_REGISTERED', tenantCode, `${orgName} [${orgType}] (DB: ${dbFilename}, Trial: ${trialDays}d)`);

      // Automatically create the Google Sheet database named after the registered School/Office
      const googleSheet = await syncOrgGoogleSheet(tenantCode, 'registration');

      const tenant = getTenantRow(tenantCode);
      const state = computeTenantState(tenant);
      const token = signToken(
        { role: 'tenant_admin', tenantCode, email: ownerEmail, name: ownerName },
        TOKEN_SECRET
      );

      return sendJson(res, 201, { ok: true, token, tenant: state, googleSheet });
    }

    // ────────────────────────── AUTH: TENANT ADMIN LOGIN ──────────────────────────
    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const master = getMasterDb();
      const tenant = master.prepare('SELECT * FROM tenants WHERE owner_email = ?').get(email);
      if (!tenant || !verifyPassword(password, tenant.password_hash)) {
        return sendJson(res, 401, { ok: false, error: 'Invalid email or password.' });
      }
      const state = computeTenantState(tenant);
      const token = signToken(
        { role: 'tenant_admin', tenantCode: tenant.tenant_code, email: tenant.owner_email, name: tenant.owner_name },
        TOKEN_SECRET
      );
      return sendJson(res, 200, { ok: true, token, tenant: state });
    }

    // ────────────────────────── AUTH: EMPLOYEE / SUB-ADMIN LOGIN ──────────────────────────
    if (pathname === '/api/auth/employee/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const tenantCode = sanitizeTenantCode(body.tenantCode);
      const employeeId = String(body.employeeId || '').trim();
      const pin = String(body.pin || body.password || '');
      const deviceId = String(body.deviceId || '').trim();
      const forAdminApp = Boolean(body.adminApp);

      if (!tenantCode || !employeeId || !pin) {
        return sendJson(res, 400, { ok: false, error: 'Organization code, Employee ID, and PIN are required.' });
      }
      const tenant = getTenantRow(tenantCode);
      if (!tenant) {
        return sendJson(res, 404, { ok: false, error: 'Organization code not found.' });
      }
      const state = computeTenantState(tenant);
      if (!requireActiveTenant(res, state)) return;

      const tenantDb = getTenantDb(tenantCode);
      const emp = tenantDb
        .prepare('SELECT * FROM employees WHERE employee_id = ?')
        .get(employeeId);
      if (!emp || String(emp.status).toLowerCase() !== 'active' || !verifyPassword(pin, emp.pin_hash)) {
        return sendJson(res, 401, { ok: false, error: 'Invalid Employee ID or PIN.' });
      }

      // Device binding (1 phone = 1 ID) for BOTH Employee/Student App AND Admin Monitor App
      const settings = getTenantSettings(tenantDb);
      const deviceLockOn = settings.deviceLockEnabled !== 'false' && state.features.deviceLock !== false;
      if (deviceLockOn && deviceId) {
        if (emp.device_id && emp.device_id !== deviceId) {
          return sendJson(res, 403, {
            ok: false,
            error: 'DEVICE_LOCKED',
            message: 'This ID is bound to another mobile device. Ask your Admin to reset device binding.',
          });
        }
        const otherHolder = tenantDb
          .prepare('SELECT employee_id FROM employees WHERE device_id = ? AND employee_id != ?')
          .get(deviceId, employeeId);
        if (otherHolder) {
          return sendJson(res, 403, {
            ok: false,
            error: 'DEVICE_ASSIGNED',
            message: `This device is already bound to ${otherHolder.employee_id}.`,
          });
        }
        if (!emp.device_id) {
          const nowIso = new Date().toISOString();
          tenantDb
            .prepare('UPDATE employees SET device_id = ?, first_login = ?, updated_at = ? WHERE employee_id = ?')
            .run(deviceId, nowIso, nowIso, employeeId);
          emp.device_id = deviceId;
          emp.first_login = nowIso;
        }
      }

      if (forAdminApp) {
        const isRoleAdmin = /^(admin|principal|head|owner|manager)$/i.test(emp.role);
        if (!emp.admin_enabled && !isRoleAdmin) {
          return sendJson(res, 403, {
            ok: false,
            error: 'This employee does not have Admin Monitor access.',
          });
        }
        const token = signToken(
          {
            role: 'sub_admin',
            tenantCode,
            employeeId: emp.employee_id,
            deviceId,
            name: emp.name,
            permissions: safeJsonParse(emp.admin_permissions, ['*']),
          },
          TOKEN_SECRET,
          60 * 60 * 24 * 3650
        );
        logTenantAudit(tenantDb, emp.employee_id, 'ADMIN_APP_LOGIN', deviceId || 'mobile');
        return sendJson(res, 200, {
          ok: true,
          token,
          employee: sanitizeEmployeeRow(emp),
          tenant: state,
        });
      }

      const token = signToken(
        { role: 'employee', tenantCode, employeeId: emp.employee_id, deviceId, name: emp.name },
        TOKEN_SECRET,
        60 * 60 * 24 * 3650
      );
      logTenantAudit(tenantDb, emp.employee_id, 'EMPLOYEE_LOGIN', deviceId || 'web');
      return sendJson(res, 200, {
        ok: true,
        token,
        employee: sanitizeEmployeeRow(emp),
        tenant: state,
      });
    }

    // ────────────────────────── AUTH: DEVELOPER SUPER ADMIN LOGIN ──────────────────────────
    if (pathname === '/api/dev/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const admin = getMasterDb()
        .prepare('SELECT * FROM developer_admins WHERE email = ?')
        .get(email);
      if (!admin || !verifyPassword(password, admin.password_hash)) {
        return sendJson(res, 401, { ok: false, error: 'Invalid developer admin credentials.' });
      }
      const token = signToken(
        { role: 'developer_admin', email: admin.email, name: admin.name },
        TOKEN_SECRET,
        60 * 60 * 24
      );
      return sendJson(res, 200, {
        ok: true,
        token,
        admin: { email: admin.email, name: admin.name },
      });
    }

    // ────────────────────────── TENANT / PC ADMIN ROUTES ──────────────────────────
    if (pathname === '/api/tenant/me' && method === 'GET') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      return sendJson(res, 200, {
        ok: true,
        tenant: ctx.state,
        dbStats: getTenantDbStats(ctx.state.tenantCode),
      });
    }

    if (pathname === '/api/tenant/profile' && method === 'PUT') {
      const ctx = requireTenantAuth(req, res, ['tenant_admin']);
      if (!ctx) return;
      if (!requireActiveTenant(res, ctx.state)) return;
      const body = await readJsonBody(req);
      const nextOrg = body.orgName !== undefined && String(body.orgName).trim() ? String(body.orgName).trim() : ctx.tenant.org_name;
      const nextOwner = body.ownerName !== undefined && String(body.ownerName).trim() ? String(body.ownerName).trim() : ctx.tenant.owner_name;
      const nextMobile = body.ownerMobile !== undefined ? String(body.ownerMobile).trim() : ctx.tenant.owner_mobile;
      const nextAddr = body.address !== undefined ? String(body.address).trim() : ctx.tenant.address;
      let nextEmail = ctx.tenant.owner_email;
      if (body.ownerEmail !== undefined && String(body.ownerEmail).trim()) {
        const candidate = String(body.ownerEmail).trim().toLowerCase();
        const dup = getMasterDb().prepare('SELECT tenant_code FROM tenants WHERE owner_email = ? AND tenant_code != ?').get(candidate, ctx.state.tenantCode);
        if (dup) return sendJson(res, 409, { ok: false, error: 'This email is already used by another organization.' });
        nextEmail = candidate;
      }
      getMasterDb()
        .prepare('UPDATE tenants SET org_name = ?, owner_name = ?, owner_mobile = ?, owner_email = ?, address = ?, updated_at = ? WHERE tenant_code = ?')
        .run(nextOrg, nextOwner, nextMobile, nextEmail, nextAddr, new Date().toISOString(), ctx.state.tenantCode);
      const updated = computeTenantState(getTenantRow(ctx.state.tenantCode));
      logTenantAudit(ctx.tenantDb, ctx.auth.email, 'PROFILE_UPDATED', `${nextOrg} (${nextEmail})`);
      scheduleOrgGoogleSheetSync(ctx.state.tenantCode, 'profile_updated');
      return sendJson(res, 200, { ok: true, tenant: updated, message: 'Profile updated successfully.' });
    }

    if (pathname === '/api/tenant/dashboard' && method === 'GET') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      const today = indiaDate();
      const employees = ctx.tenantDb.prepare('SELECT COUNT(*) as c FROM employees').get().c;
      const zones = ctx.tenantDb.prepare('SELECT COUNT(*) as c FROM geofence_zones WHERE active = 1').get().c;
      const todayRows = ctx.tenantDb.prepare('SELECT * FROM attendance WHERE date = ?').all(today);
      const presentToday = todayRows.filter((r) => r.status === 'Present' || r.status === 'Half CL').length;
      const latePending = ctx.tenantDb
        .prepare("SELECT COUNT(*) as c FROM attendance WHERE late_approval = 'Pending'")
        .get().c;
      const leavePending = ctx.tenantDb
        .prepare("SELECT COUNT(*) as c FROM leave_applications WHERE status = 'Pending'")
        .get().c;

      return sendJson(res, 200, {
        ok: true,
        date: today,
        tenant: ctx.state,
        stats: {
          employees,
          zones,
          presentToday,
          checkedInToday: todayRows.length,
          latePending,
          leavePending,
        },
        dbStats: getTenantDbStats(ctx.state.tenantCode),
      });
    }

    if (pathname === '/api/tenant/employees' && method === 'GET') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      const rows = ctx.tenantDb
        .prepare('SELECT * FROM employees ORDER BY id DESC')
        .all()
        .map(sanitizeEmployeeRow);
      return sendJson(res, 200, { ok: true, employees: rows });
    }

    if (pathname === '/api/tenant/employees' && method === 'POST') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      if (!requireActiveTenant(res, ctx.state)) return;

      const count = ctx.tenantDb.prepare('SELECT COUNT(*) as c FROM employees').get().c;
      const limit = Number(ctx.state.features.maxEmployees || 10);
      if (count >= limit) {
        return sendJson(res, 403, {
          ok: false,
          error: 'LIMIT_REACHED',
          feature: 'maxEmployees',
          message: `Employee limit (${limit}) reached for ${ctx.state.planName}. Upgrade to a Paid Plan to add more employees.`,
        });
      }

      const body = await readJsonBody(req);
      const employeeId = String(body.employeeId || '').trim().toUpperCase();
      const name = String(body.name || '').trim();
      const pin = String(body.pin || body.password || '1234');
      if (!employeeId || !name) {
        return sendJson(res, 400, { ok: false, error: 'Employee ID and Name are required.' });
      }
      const existing = ctx.tenantDb
        .prepare('SELECT id FROM employees WHERE employee_id = ?')
        .get(employeeId);
      if (existing) {
        return sendJson(res, 409, { ok: false, error: `Employee ID ${employeeId} already exists.` });
      }

      const adminEnabled = body.adminEnabled ? 1 : 0;
      if (adminEnabled && !requireFeature(res, ctx.state, 'multiAdmin', 'Multi-Admin / Sub-Admin Access')) return;

      const now = new Date().toISOString();
      ctx.tenantDb
        .prepare(
          `INSERT INTO employees (
            employee_id, name, role, department, mobile, email, gender, pin_hash,
            status, annual_cl, used_cl, shift_start, shift_end, relaxation_minutes,
            admin_enabled, admin_permissions, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          employeeId,
          name,
          String(body.role || 'Employee'),
          String(body.department || ''),
          String(body.mobile || ''),
          String(body.email || ''),
          String(body.gender || ''),
          hashPassword(pin),
          String(body.status || 'Active'),
          Number(body.annualCL ?? 12),
          String(body.shiftStart || '10:00'),
          String(body.shiftEnd || '16:00'),
          Number(body.relaxationMinutes ?? 10),
          adminEnabled,
          JSON.stringify(Array.isArray(body.adminPermissions) ? body.adminPermissions : []),
          now,
          now
        );

      logTenantAudit(ctx.tenantDb, ctx.auth.email || ctx.auth.employeeId, 'EMPLOYEE_ADDED', `${employeeId} - ${name}`);
      scheduleOrgGoogleSheetSync(ctx.state.tenantCode, 'employee_added');
      const created = ctx.tenantDb.prepare('SELECT * FROM employees WHERE employee_id = ?').get(employeeId);
      return sendJson(res, 201, { ok: true, employee: sanitizeEmployeeRow(created) });
    }

    const empResetMatch = pathname.match(/^\/api\/tenant\/employees\/([^/]+)\/reset-device$/);
    if (empResetMatch && method === 'POST') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      if (!requireActiveTenant(res, ctx.state)) return;
      const empId = decodeURIComponent(empResetMatch[1]);
      ctx.tenantDb
        .prepare("UPDATE employees SET device_id = '', first_login = '', updated_at = ? WHERE employee_id = ?")
        .run(new Date().toISOString(), empId);
      logTenantAudit(ctx.tenantDb, ctx.auth.email || ctx.auth.employeeId, 'DEVICE_RESET', empId);
      scheduleOrgGoogleSheetSync(ctx.state.tenantCode, 'device_reset');
      return sendJson(res, 200, { ok: true, message: `Device binding reset for ${empId}.` });
    }

    const empAccessMatch = pathname.match(/^\/api\/tenant\/employees\/([^/]+)\/access$/);
    if (empAccessMatch && method === 'PUT') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      if (!requireActiveTenant(res, ctx.state)) return;
      const empId = decodeURIComponent(empAccessMatch[1]).toUpperCase();
      const emp = ctx.tenantDb.prepare('SELECT * FROM employees WHERE employee_id = ?').get(empId);
      if (!emp) return sendJson(res, 404, { ok: false, error: 'Employee not found.' });
      const body = await readJsonBody(req);
      const nextStatus = body.status !== undefined ? (body.status === 'Inactive' ? 'Inactive' : 'Active') : emp.status;
      const nextPinHash = body.pin !== undefined && String(body.pin).trim() !== '' ? hashPassword(String(body.pin).trim()) : emp.pin_hash;
      const nextAdmin = body.adminEnabled !== undefined ? (body.adminEnabled ? 1 : 0) : emp.admin_enabled;
      ctx.tenantDb
        .prepare('UPDATE employees SET status = ?, pin_hash = ?, admin_enabled = ?, updated_at = ? WHERE employee_id = ?')
        .run(nextStatus, nextPinHash, nextAdmin, new Date().toISOString(), empId);
      const updated = ctx.tenantDb.prepare('SELECT * FROM employees WHERE employee_id = ?').get(empId);
      logTenantAudit(ctx.tenantDb, ctx.auth.email || ctx.auth.employeeId, 'LOGIN_ACCESS_UPDATED', `${empId} -> ${nextStatus}`);
      scheduleOrgGoogleSheetSync(ctx.state.tenantCode, 'employee_access_updated');
      return sendJson(res, 200, { ok: true, employee: sanitizeEmployeeRow(updated), message: `Login access updated for ${empId}.` });
    }

    const empEditMatch = pathname.match(/^\/api\/tenant\/employees\/([^/]+)$/);
    if (empEditMatch && method === 'PUT') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      if (!requireActiveTenant(res, ctx.state)) return;
      const empId = decodeURIComponent(empEditMatch[1]).toUpperCase();
      const emp = ctx.tenantDb.prepare('SELECT * FROM employees WHERE employee_id = ?').get(empId);
      if (!emp) return sendJson(res, 404, { ok: false, error: 'Employee not found.' });
      const body = await readJsonBody(req);
      const nextName = body.name !== undefined && String(body.name).trim() ? String(body.name).trim() : emp.name;
      const nextMobile = body.mobile !== undefined ? String(body.mobile).trim() : emp.mobile;
      const nextRole = body.role !== undefined ? String(body.role).trim() : emp.role;
      const nextDept = body.department !== undefined ? String(body.department).trim() : emp.department;
      const nextStart = body.shiftStart !== undefined && String(body.shiftStart).trim() ? String(body.shiftStart).trim() : emp.shift_start;
      const nextEnd = body.shiftEnd !== undefined && String(body.shiftEnd).trim() ? String(body.shiftEnd).trim() : emp.shift_end;
      const nextAnnual = body.annualCL !== undefined && Number.isFinite(Number(body.annualCL)) ? Math.max(0, Number(body.annualCL)) : emp.annual_cl;
      const nextUsed = body.usedCL !== undefined && Number.isFinite(Number(body.usedCL)) ? Math.max(0, Number(body.usedCL)) : emp.used_cl;
      ctx.tenantDb
        .prepare('UPDATE employees SET name = ?, mobile = ?, role = ?, department = ?, shift_start = ?, shift_end = ?, annual_cl = ?, used_cl = ?, updated_at = ? WHERE employee_id = ?')
        .run(nextName, nextMobile, nextRole, nextDept, nextStart, nextEnd, nextAnnual, nextUsed, new Date().toISOString(), empId);
      const updated = ctx.tenantDb.prepare('SELECT * FROM employees WHERE employee_id = ?').get(empId);
      logTenantAudit(ctx.tenantDb, ctx.auth.email || ctx.auth.employeeId, 'EMPLOYEE_UPDATED', `${empId} - ${nextName} (CL ${nextUsed}/${nextAnnual})`);
      scheduleOrgGoogleSheetSync(ctx.state.tenantCode, 'employee_updated');
      return sendJson(res, 200, { ok: true, employee: sanitizeEmployeeRow(updated), message: 'Employee updated successfully.' });
    }

    const empDeleteMatch = pathname.match(/^\/api\/tenant\/employees\/([^/]+)$/);
    if (empDeleteMatch && method === 'DELETE') {
      const ctx = requireTenantAuth(req, res, ['tenant_admin']);
      if (!ctx) return;
      if (!requireActiveTenant(res, ctx.state)) return;
      const empId = decodeURIComponent(empDeleteMatch[1]);
      ctx.tenantDb.prepare('DELETE FROM employees WHERE employee_id = ?').run(empId);
      logTenantAudit(ctx.tenantDb, ctx.auth.email, 'EMPLOYEE_DELETED', empId);
      scheduleOrgGoogleSheetSync(ctx.state.tenantCode, 'employee_deleted');
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/tenant/zones' && method === 'GET') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      const zones = ctx.tenantDb.prepare('SELECT * FROM geofence_zones ORDER BY id DESC').all();
      return sendJson(res, 200, { ok: true, zones });
    }

    if (pathname === '/api/tenant/zones' && method === 'POST') {
      const ctx = requireTenantAuth(req, res, ['tenant_admin']);
      if (!ctx) return;
      if (!requireActiveTenant(res, ctx.state)) return;

      const body = await readJsonBody(req);
      const zoneCount = ctx.tenantDb.prepare('SELECT COUNT(*) as c FROM geofence_zones WHERE active = 1').get().c;
      if (zoneCount >= 1) {
        return sendJson(res, 403, {
          ok: false,
          error: 'GEOFENCE_LOCKED',
          message: 'GPS Location ek baar set ho chuka hai aur ab lock hai. Change karne ke liye Developer Admin se contact karein.',
        });
      }
      if (!isValidCoordinate(body.latitude, body.longitude)) {
        return sendJson(res, 400, { ok: false, error: 'Valid latitude and longitude are required.' });
      }
      const now = new Date().toISOString();
      const info = ctx.tenantDb
        .prepare(
          `INSERT INTO geofence_zones (name, latitude, longitude, radius_meters, max_accuracy_meters, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(
          String(body.name || 'Main Office').trim(),
          Number(body.latitude),
          Number(body.longitude),
          Math.max(10, Number(body.radiusMeters || 100)),
          Math.max(10, Number(body.maxAccuracyMeters || 100)),
          now,
          now
        );
      const created = ctx.tenantDb.prepare('SELECT * FROM geofence_zones WHERE id = ?').get(info.lastInsertRowid);
      logTenantAudit(ctx.tenantDb, ctx.auth.email, 'ZONE_ADDED', created.name);
      scheduleOrgGoogleSheetSync(ctx.state.tenantCode, 'zone_added');
      return sendJson(res, 201, { ok: true, zone: created });
    }

    const zoneToggleMatch = pathname.match(/^\/api\/tenant\/zones\/(\d+)\/toggle$/);
    if (zoneToggleMatch && method === 'PUT') {
      const ctx = requireTenantAuth(req, res, ['tenant_admin']);
      if (!ctx) return;
      if (!requireActiveTenant(res, ctx.state)) return;
      const zId = Number(zoneToggleMatch[1]);
      const z = ctx.tenantDb.prepare('SELECT * FROM geofence_zones WHERE id = ?').get(zId);
      if (!z) return sendJson(res, 404, { ok: false, error: 'Zone not found.' });
      const body = await readJsonBody(req);
      const nextActive = body.active ? 1 : 0;
      ctx.tenantDb.prepare('UPDATE geofence_zones SET active = ?, updated_at = ? WHERE id = ?').run(nextActive, new Date().toISOString(), zId);
      const updated = ctx.tenantDb.prepare('SELECT * FROM geofence_zones WHERE id = ?').get(zId);
      scheduleOrgGoogleSheetSync(ctx.state.tenantCode, 'zone_toggled');
      return sendJson(res, 200, { ok: true, zone: updated });
    }

    const zoneDeleteMatch = pathname.match(/^\/api\/tenant\/zones\/(\d+)$/);
    if (zoneDeleteMatch && method === 'DELETE') {
      return sendJson(res, 403, {
        ok: false,
        error: 'GEOFENCE_LOCKED',
        message: 'GPS Geofence zone lock hai. Sirf Developer Admin hi ise delete ya change kar sakta hai.',
      });
    }

    if (pathname === '/api/tenant/attendance' && method === 'GET') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      const dateFilter = url.searchParams.get('date');
      const empFilter = url.searchParams.get('employeeId');
      let sql = `
        SELECT a.*, e.name as employee_name, e.mobile as employee_mobile, e.department, e.role as employee_role
        FROM attendance a
        LEFT JOIN employees e ON e.employee_id = a.employee_id
        WHERE 1=1
      `;
      const params = [];
      if (dateFilter) {
        sql += ' AND a.date = ?';
        params.push(dateFilter);
      }
      if (empFilter) {
        sql += ' AND a.employee_id = ?';
        params.push(empFilter);
      }
      sql += ' ORDER BY a.date DESC, a.id DESC LIMIT 500';
      const rows = ctx.tenantDb.prepare(sql).all(...params);
      return sendJson(res, 200, { ok: true, attendance: rows });
    }

    if (pathname === '/api/tenant/attendance/manual' && method === 'POST') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      if (!requireActiveTenant(res, ctx.state)) return;
      const body = await readJsonBody(req);
      const employeeId = String(body.employeeId || '').trim().toUpperCase();
      const date = String(body.date || indiaDate()).slice(0, 10);
      const emp = ctx.tenantDb.prepare('SELECT * FROM employees WHERE employee_id = ?').get(employeeId);
      if (!emp) return sendJson(res, 404, { ok: false, error: 'Employee not found.' });

      const status = String(body.status || 'Present');
      const inTime = String(body.inTime || '');
      const outTime = String(body.outTime || '');
      const remarks = String(body.remarks || 'Manual entry by admin');
      const now = new Date().toISOString();
      const actor = ctx.auth.email || ctx.auth.employeeId;

      ctx.tenantDb
        .prepare(
          `INSERT INTO attendance (
            employee_id, date, status, in_time, out_time, remarks, manual,
            late_approval, updated_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, 'Approved', ?, ?)
          ON CONFLICT(employee_id, date) DO UPDATE SET
            status = excluded.status,
            in_time = excluded.in_time,
            out_time = excluded.out_time,
            remarks = excluded.remarks,
            manual = 1,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`
        )
        .run(employeeId, date, status, inTime, outTime, remarks, actor, now);

      logTenantAudit(ctx.tenantDb, actor, 'MANUAL_ATTENDANCE', `${employeeId} ${date} ${status}`);
      scheduleOrgGoogleSheetSync(ctx.state.tenantCode, 'manual_attendance');
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/tenant/attendance/review-late' && method === 'POST') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      if (!requireActiveTenant(res, ctx.state)) return;
      const body = await readJsonBody(req);
      const employeeId = String(body.employeeId || '').trim().toUpperCase();
      const date = String(body.date || '').slice(0, 10);
      const decision = body.decision === 'Approved' ? 'Approved' : 'Rejected';
      const note = String(body.note || '').trim();
      const existing = ctx.tenantDb
        .prepare('SELECT * FROM attendance WHERE employee_id = ? AND date = ?')
        .get(employeeId, date);
      if (!existing) return sendJson(res, 404, { ok: false, error: 'Attendance record not found.' });

      const newStatus = decision === 'Approved' ? (Number(existing.half_cl) > 0 ? 'Half CL' : 'Present') : 'Late rejected';
      const actor = ctx.auth.email || ctx.auth.employeeId;
      const combinedRemarks = [existing.remarks, `Late ${decision} by ${actor}: ${note || 'Reviewed'}`]
        .filter(Boolean)
        .join(' | ');
      ctx.tenantDb
        .prepare(
          'UPDATE attendance SET late_approval = ?, status = ?, remarks = ?, updated_by = ?, updated_at = ? WHERE id = ?'
        )
        .run(decision, newStatus, combinedRemarks, actor, new Date().toISOString(), existing.id);

      logTenantAudit(ctx.tenantDb, actor, 'LATE_REVIEW', `${employeeId} ${date} -> ${decision}`);
      scheduleOrgGoogleSheetSync(ctx.state.tenantCode, 'late_review');
      return sendJson(res, 200, { ok: true, status: newStatus, lateApproval: decision });
    }

    if (pathname === '/api/tenant/leaves' && method === 'GET') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      const leaves = ctx.tenantDb
        .prepare(
          `SELECT l.*, e.name as employee_name
           FROM leave_applications l
           LEFT JOIN employees e ON e.employee_id = l.employee_id
           ORDER BY l.id DESC`
        )
        .all();
      return sendJson(res, 200, { ok: true, leaves });
    }

    const leaveReviewMatch = pathname.match(/^\/api\/tenant\/leaves\/(\d+)\/review$/);
    if (leaveReviewMatch && method === 'POST') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      if (!requireActiveTenant(res, ctx.state)) return;
      if (!requireFeature(res, ctx.state, 'leaveManagement', 'Leave Management')) return;
      const leaveId = Number(leaveReviewMatch[1]);
      const body = await readJsonBody(req);
      const decision = body.status === 'Approved' ? 'Approved' : 'Rejected';
      const leave = ctx.tenantDb.prepare('SELECT * FROM leave_applications WHERE id = ?').get(leaveId);
      if (!leave) return sendJson(res, 404, { ok: false, error: 'Leave application not found.' });
      const actor = ctx.auth.email || ctx.auth.employeeId;
      ctx.tenantDb
        .prepare(
          'UPDATE leave_applications SET status = ?, admin_remarks = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?'
        )
        .run(decision, String(body.adminRemarks || ''), actor, new Date().toISOString(), leaveId);
      if (decision === 'Approved' && leave.type === 'CL' && leave.status !== 'Approved') {
        ctx.tenantDb
          .prepare('UPDATE employees SET used_cl = used_cl + ? WHERE employee_id = ?')
          .run(Number(leave.days || 1), leave.employee_id);
      }
      logTenantAudit(ctx.tenantDb, actor, 'LEAVE_REVIEW', `Leave #${leaveId} -> ${decision}`);
      scheduleOrgGoogleSheetSync(ctx.state.tenantCode, 'leave_review');
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/tenant/settings' && method === 'GET') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      return sendJson(res, 200, { ok: true, settings: getTenantSettings(ctx.tenantDb) });
    }

    if (pathname === '/api/tenant/settings' && method === 'PUT') {
      const ctx = requireTenantAuth(req, res, ['tenant_admin']);
      if (!ctx) return;
      if (!requireActiveTenant(res, ctx.state)) return;
      const body = await readJsonBody(req);
      const allowedKeys = ['officeStart', 'officeEnd', 'relaxationMinutes', 'selfieRequired', 'deviceLockEnabled', 'lateApprovalRequired'];
      const stmt = ctx.tenantDb.prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      );
      for (const k of allowedKeys) {
        if (body[k] !== undefined) stmt.run(k, String(body[k]));
      }
      logTenantAudit(ctx.tenantDb, ctx.auth.email, 'SETTINGS_UPDATED', JSON.stringify(body));
      scheduleOrgGoogleSheetSync(ctx.state.tenantCode, 'settings_updated');
      return sendJson(res, 200, { ok: true, settings: getTenantSettings(ctx.tenantDb) });
    }

    if (pathname === '/api/tenant/reports/leaves' && method === 'GET') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      const report = buildLeaveReport(ctx.tenantDb, {
        month: url.searchParams.get('month') || '',
        fromDate: url.searchParams.get('fromDate') || '',
        toDate: url.searchParams.get('toDate') || '',
      });
      return sendJson(res, 200, { ok: true, tenant: ctx.state.orgName, ...report });
    }

    if (pathname === '/api/tenant/export/leave-report.csv' && method === 'GET') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      const report = buildLeaveReport(ctx.tenantDb, {
        month: url.searchParams.get('month') || '',
        fromDate: url.searchParams.get('fromDate') || '',
        toDate: url.searchParams.get('toDate') || '',
      });
      const csvRows = [
        [
          'Employee ID', 'Name', 'Role', 'Department', 'Status', 'Device Bound',
          'Annual CL', 'Used CL', 'Remaining CL',
          'Approved Leaves', 'Approved Days', 'Pending Leaves', 'Pending Days',
          'Rejected Leaves', 'Half CL Count', 'Present Days', 'Late Count', 'Absent Days',
        ],
        ...report.rows.map((r) => [
          r.employeeId, r.name, r.role, r.department, r.status, r.deviceBound ? 'Yes' : 'No',
          r.annualCL, r.usedCL, r.remainingCL,
          r.approvedLeaves, r.approvedLeaveDays, r.pendingLeaves, r.pendingLeaveDays,
          r.rejectedLeaves, r.halfCLCount, r.presentDays, r.lateCount, r.absentDays,
        ]),
      ];
      return sendCsv(res, `${ctx.state.tenantCode}-leave-report.csv`, csvRows);
    }

    if (pathname === '/api/tenant/google-sheet/status' && method === 'GET') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      return sendJson(res, 200, {
        ok: true,
        googleSheet: {
          name: ctx.state.gsheetName || buildSheetName(ctx.state.orgName, ctx.state.tenantCode, ctx.state.orgType),
          spreadsheetId: ctx.state.gsheetId,
          spreadsheetUrl: ctx.state.gsheetUrl,
          status: ctx.state.gsheetStatus,
          lastSync: ctx.state.gsheetLastSync,
          error: ctx.state.gsheetError,
          customWebhookConfigured: Boolean(ctx.state.gsheetWebhookUrl),
        },
        config: getGoogleSheetsConfigStatus(ctx.tenant),
      });
    }

    if (pathname === '/api/tenant/google-sheet/config' && method === 'PUT') {
      const ctx = requireTenantAuth(req, res, ['tenant_admin']);
      if (!ctx) return;
      const body = await readJsonBody(req);
      const webhookUrl = String(body.webhookUrl || '').trim();
      if (webhookUrl && !/^https:\/\/script\.google\.com\//i.test(webhookUrl) && !/^http(s)?:\/\//i.test(webhookUrl)) {
        return sendJson(res, 400, { ok: false, error: 'Please enter a valid Google Apps Script Web App URL (https://...).' });
      }
      getMasterDb()
        .prepare('UPDATE tenants SET gsheet_webhook_url = ?, updated_at = ? WHERE tenant_code = ?')
        .run(webhookUrl, new Date().toISOString(), ctx.state.tenantCode);
      logTenantAudit(ctx.tenantDb, ctx.auth.email, 'GSHEET_CONFIG_UPDATED', webhookUrl ? 'Custom webhook set' : 'Custom webhook cleared');
      let syncResult = null;
      if (body.syncNow) {
        syncResult = await syncOrgGoogleSheet(ctx.state.tenantCode, 'config_updated');
      }
      const refreshed = computeTenantState(getTenantRow(ctx.state.tenantCode));
      return sendJson(res, 200, { ok: true, tenant: refreshed, syncResult });
    }

    if (pathname === '/api/tenant/google-sheet/sync' && method === 'POST') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      const result = await syncOrgGoogleSheet(ctx.state.tenantCode, 'manual_sync');
      const refreshed = computeTenantState(getTenantRow(ctx.state.tenantCode));
      return sendJson(res, 200, { ok: result.ok, result, tenant: refreshed });
    }

    if (pathname === '/api/tenant/export/csv' && method === 'GET') {
      const ctx = requireTenantAuth(req, res);
      if (!ctx) return;
      if (!requireActiveTenant(res, ctx.state)) return;
      if (!requireFeature(res, ctx.state, 'excelExport', 'Excel / CSV Attendance Export')) return;
      const rows = ctx.tenantDb
        .prepare(
          `SELECT a.date, a.employee_id, e.name, a.status, a.in_time, a.out_time,
                  a.in_zone_name, a.in_distance_m, a.late_minutes, a.overtime_minutes,
                  a.late_approval, a.remarks
           FROM attendance a
           LEFT JOIN employees e ON e.employee_id = a.employee_id
           ORDER BY a.date DESC, a.employee_id ASC`
        )
        .all();
      const csvRows = [
        ['Date', 'Employee ID', 'Name', 'Status', 'In Time', 'Out Time', 'GPS Zone', 'Distance (m)', 'Late (min)', 'Overtime (min)', 'Late Approval', 'Remarks'],
        ...rows.map((r) => [
          r.date, r.employee_id, r.name || '', r.status, r.in_time, r.out_time,
          r.in_zone_name, r.in_distance_m ?? '', r.late_minutes, r.overtime_minutes,
          r.late_approval, r.remarks,
        ]),
      ];
      return sendCsv(res, `${ctx.state.tenantCode}-attendance.csv`, csvRows);
    }

    if (pathname === '/api/tenant/backup/db' && method === 'GET') {
      const ctx = requireTenantAuth(req, res, ['tenant_admin']);
      if (!ctx) return;
      if (!requireActiveTenant(res, ctx.state)) return;
      if (!requireFeature(res, ctx.state, 'apiBackup', 'Isolated SQLite Database Backup Download')) return;
      const dbPath = getTenantDbPath(ctx.state.tenantCode);
      return sendFileDownload(res, dbPath, `${ctx.state.tenantCode}-backup.sqlite`);
    }

    if (pathname === '/api/tenant/audit' && method === 'GET') {
      const ctx = requireTenantAuth(req, res, ['tenant_admin']);
      if (!ctx) return;
      const logs = ctx.tenantDb.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 100').all();
      return sendJson(res, 200, { ok: true, logs });
    }

    // ────────────────────────── EMPLOYEE MOBILE APP ROUTES ──────────────────────────
    if (pathname.startsWith('/api/employee/')) {
      const auth = getAuthPayload(req);
      if (!auth || auth.role !== 'employee') {
        return sendJson(res, 401, { ok: false, error: 'Employee authentication required.' });
      }
      const tenant = getTenantRow(auth.tenantCode);
      if (!tenant) return sendJson(res, 404, { ok: false, error: 'Organization not found.' });
      const state = computeTenantState(tenant);
      if (!requireActiveTenant(res, state)) return;
      const tenantDb = getTenantDb(tenant.tenant_code);
      const emp = tenantDb.prepare('SELECT * FROM employees WHERE employee_id = ?').get(auth.employeeId);
      if (!emp || String(emp.status).toLowerCase() !== 'active') {
        return sendJson(res, 403, { ok: false, error: 'Employee account is inactive.' });
      }
      const zones = tenantDb.prepare('SELECT * FROM geofence_zones WHERE active = 1').all();
      const settings = getTenantSettings(tenantDb);
      if (settings.deviceLockEnabled !== 'false' && state.features.deviceLock !== false) {
        if (emp.device_id && auth.deviceId && emp.device_id !== auth.deviceId) {
          return sendJson(res, 403, {
            ok: false,
            error: 'DEVICE_LOCKED',
            message: 'This Employee ID is locked to another mobile device. Ask your Admin to Reset Device.',
          });
        }
      }

      if (pathname === '/api/employee/me' && method === 'GET') {
        const today = indiaDate();
        const todayRecord = tenantDb
          .prepare('SELECT * FROM attendance WHERE employee_id = ? AND date = ?')
          .get(emp.employee_id, today);
        return sendJson(res, 200, {
          ok: true,
          employee: sanitizeEmployeeRow(emp),
          tenant: state,
          zones,
          settings,
          today,
          todayRecord: todayRecord || null,
        });
      }

      if (pathname === '/api/employee/attendance/check-in' && method === 'POST') {
        if (state.features.employeeCheckIn === false) {
          return sendJson(res, 403, { ok: false, error: 'FEATURE_LOCKED', message: 'Check-In is currently disabled by Developer Admin.' });
        }
        const body = await readJsonBody(req);
        const geo = evaluateGeofence(body.latitude, body.longitude, body.accuracy, zones);
        if (!geo.ok) {
          return sendJson(res, 400, { ok: false, error: geo.reason, message: geo.message, geo });
        }

        const selfieData = String(body.selfieData || '');
        if (selfieData && !state.features.selfieVerification) {
          return sendJson(res, 403, {
            ok: false,
            error: 'FEATURE_LOCKED',
            feature: 'selfieVerification',
            message: 'Selfie verification requires a Paid Plan.',
          });
        }

        const today = indiaDate();
        const nowTime = body.mockTime || indiaTime();
        const existing = tenantDb
          .prepare('SELECT * FROM attendance WHERE employee_id = ? AND date = ?')
          .get(emp.employee_id, today);
        if (existing && existing.in_time) {
          return sendJson(res, 409, {
            ok: false,
            error: 'ALREADY_CHECKED_IN',
            message: `Already checked in today at ${existing.in_time}.`,
          });
        }

        const policy = evaluateAttendancePolicy({ in_time: nowTime }, emp, settings);
        const nowIso = new Date().toISOString();
        tenantDb
          .prepare(
            `INSERT INTO attendance (
              employee_id, date, status, in_time, in_lat, in_lng, in_accuracy,
              in_distance_m, in_zone_name, device_id, selfie_data, remarks,
              late_approval, late_minutes, overtime_minutes, updated_by, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            emp.employee_id,
            today,
            policy.status,
            nowTime,
            Number(body.latitude),
            Number(body.longitude),
            body.accuracy !== undefined ? Number(body.accuracy) : null,
            geo.distanceMeters,
            geo.zoneName,
            auth.deviceId || '',
            state.features.selfieVerification ? selfieData : '',
            String(body.remarks || ''),
            policy.lateApproval,
            policy.lateMinutes,
            policy.overtimeMinutes,
            emp.employee_id,
            nowIso
          );

        logTenantAudit(
          tenantDb,
          emp.employee_id,
          'GPS_CHECK_IN',
          `${today} ${nowTime} @ ${geo.zoneName} (${geo.distanceMeters}m)`
        );
        const record = tenantDb
          .prepare('SELECT * FROM attendance WHERE employee_id = ? AND date = ?')
          .get(emp.employee_id, today);
        scheduleOrgGoogleSheetSync(tenant.tenant_code, 'gps_check_in');
        return sendJson(res, 200, { ok: true, geo, policy, record });
      }

      if (pathname === '/api/employee/attendance/check-out' && method === 'POST') {
        if (state.features.employeeCheckOut === false) {
          return sendJson(res, 403, { ok: false, error: 'FEATURE_LOCKED', message: 'Check-Out is currently disabled by Developer Admin.' });
        }
        const body = await readJsonBody(req);
        const geo = evaluateGeofence(body.latitude, body.longitude, body.accuracy, zones);
        if (!geo.ok) {
          return sendJson(res, 400, { ok: false, error: geo.reason, message: geo.message, geo });
        }

        const today = indiaDate();
        const nowTime = body.mockTime || indiaTime();
        const existing = tenantDb
          .prepare('SELECT * FROM attendance WHERE employee_id = ? AND date = ?')
          .get(emp.employee_id, today);
        if (!existing || !existing.in_time) {
          return sendJson(res, 400, { ok: false, error: 'Check in first before checking out.' });
        }

        const policy = evaluateAttendancePolicy(
          {
            in_time: existing.in_time,
            out_time: nowTime,
            late_approval: existing.late_approval,
            early_checkout_confirmed: Boolean(body.earlyCheckoutConfirmed),
          },
          emp,
          settings
        );

        if (policy.needsEarlyConfirmation) {
          return sendJson(res, 409, {
            ok: false,
            error: 'EARLY_CHECKOUT_CONFIRMATION_REQUIRED',
            message: 'Checking out before shift end deducts 0.5 CL (Half CL). Confirm to continue.',
          });
        }

        const nowIso = new Date().toISOString();
        tenantDb
          .prepare(
            `UPDATE attendance SET
              out_time = ?, out_lat = ?, out_lng = ?, out_accuracy = ?, out_distance_m = ?,
              status = ?, early_checkout_confirmed = ?, half_cl = ?, overtime_minutes = ?,
              updated_by = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            nowTime,
            Number(body.latitude),
            Number(body.longitude),
            body.accuracy !== undefined ? Number(body.accuracy) : null,
            geo.distanceMeters,
            policy.status,
            body.earlyCheckoutConfirmed ? 1 : 0,
            policy.halfCL,
            policy.overtimeMinutes,
            emp.employee_id,
            nowIso,
            existing.id
          );

        const deltaCl = Number(policy.halfCL || 0) - Number(existing.half_cl || 0);
        if (deltaCl !== 0) {
          tenantDb
            .prepare('UPDATE employees SET used_cl = MAX(0, used_cl + ?) WHERE employee_id = ?')
            .run(deltaCl, emp.employee_id);
        }

        logTenantAudit(
          tenantDb,
          emp.employee_id,
          'GPS_CHECK_OUT',
          `${today} ${nowTime} @ ${geo.zoneName} (${geo.distanceMeters}m)`
        );
        const record = tenantDb.prepare('SELECT * FROM attendance WHERE id = ?').get(existing.id);
        scheduleOrgGoogleSheetSync(tenant.tenant_code, 'gps_check_out');
        return sendJson(res, 200, { ok: true, geo, policy, record });
      }

      if (pathname === '/api/employee/attendance/history' && method === 'GET') {
        const rows = tenantDb
          .prepare('SELECT * FROM attendance WHERE employee_id = ? ORDER BY date DESC LIMIT 60')
          .all(emp.employee_id);
        return sendJson(res, 200, { ok: true, history: rows });
      }

      if (pathname === '/api/employee/leaves' && method === 'GET') {
        const leaves = tenantDb
          .prepare('SELECT * FROM leave_applications WHERE employee_id = ? ORDER BY id DESC')
          .all(emp.employee_id);
        return sendJson(res, 200, { ok: true, leaves });
      }

      if (pathname === '/api/employee/leaves' && method === 'POST') {
        if (!requireFeature(res, state, 'leaveManagement', 'Leave Applications')) return;
        const body = await readJsonBody(req);
        const fromDate = String(body.fromDate || '').slice(0, 10);
        const toDate = String(body.toDate || fromDate).slice(0, 10);
        const days = Math.max(0.5, Number(body.days || 1));
        if (!fromDate) return sendJson(res, 400, { ok: false, error: 'From date is required.' });
        tenantDb
          .prepare(
            `INSERT INTO leave_applications (employee_id, type, from_date, to_date, days, reason, status, applied_at)
             VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?)`
          )
          .run(
            emp.employee_id,
            String(body.type || 'CL'),
            fromDate,
            toDate,
            days,
            String(body.reason || ''),
            new Date().toISOString()
          );
        scheduleOrgGoogleSheetSync(tenant.tenant_code, 'leave_applied');
        return sendJson(res, 201, { ok: true });
      }
    }

    // ────────────────────────── DEVELOPER ADMIN (SUPER ADMIN) ROUTES ──────────────────────────
    if (pathname.startsWith('/api/dev/')) {
      const dev = requireDevAdmin(req, res);
      if (!dev) return;
      const master = getMasterDb();

      if (pathname === '/api/dev/overview' && method === 'GET') {
        const all = master.prepare('SELECT * FROM tenants ORDER BY id DESC').all().map(computeTenantState);
        const payments = master.prepare('SELECT COALESCE(SUM(amount_inr), 0) as total FROM payments').get().total;
        const summary = {
          totalTenants: all.length,
          activeTrials: all.filter((t) => t.plan === 'trial' && t.allowed).length,
          expiredTrials: all.filter((t) => t.plan === 'trial' && t.expired).length,
          paidTenants: all.filter((t) => t.plan !== 'trial' && t.allowed).length,
          suspendedTenants: all.filter((t) => t.status !== 'active').length,
          totalRevenueInr: Number(payments || 0),
        };
        return sendJson(res, 200, { ok: true, summary, plans: Object.values(PLANS) });
      }

      if (pathname === '/api/dev/tenants' && method === 'GET') {
        const rows = master.prepare('SELECT * FROM tenants ORDER BY id DESC').all();
        const tenants = rows.map((r) => ({
          ...computeTenantState(r),
          dbStats: getTenantDbStats(r.tenant_code),
        }));
        return sendJson(res, 200, { ok: true, tenants });
      }

      const devUpgradeMatch = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/upgrade$/);
      if (devUpgradeMatch && method === 'POST') {
        const code = sanitizeTenantCode(decodeURIComponent(devUpgradeMatch[1]));
        const tenant = getTenantRow(code);
        if (!tenant) return sendJson(res, 404, { ok: false, error: 'Tenant not found.' });
        const body = await readJsonBody(req);
        const targetPlan = PLANS[body.plan] ? body.plan : 'pro';
        const planDef = getPlanDefaults(targetPlan);
        const periodDays = Math.max(1, Number(body.periodDays || planDef.durationDays || 365));
        const amountInr = Number(body.amountInr ?? planDef.priceInr);
        const paidUntil = new Date(Date.now() + periodDays * 86400000).toISOString();
        const now = new Date().toISOString();

        master
          .prepare(
            `UPDATE tenants SET
              plan = ?, status = 'active', paid_until = ?, features_json = ?,
              lock_message = '', updated_at = ?
             WHERE tenant_code = ?`
          )
          .run(targetPlan, paidUntil, JSON.stringify(planDef.features), now, code);

        master
          .prepare(
            `INSERT INTO payments (tenant_code, plan, amount_inr, payment_ref, notes, period_days, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            code,
            targetPlan,
            amountInr,
            String(body.paymentRef || randomCode('PAY', 3)),
            String(body.notes || 'Upgraded via Developer Admin'),
            periodDays,
            dev.email,
            now
          );

        logPlatformAudit(dev.email, 'TENANT_UPGRADED', code, `Plan: ${targetPlan}, ₹${amountInr}, ${periodDays} days`);
        scheduleOrgGoogleSheetSync(code, 'plan_upgraded');
        return sendJson(res, 200, { ok: true, tenant: computeTenantState(getTenantRow(code)) });
      }

      const devExtendMatch = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/extend-trial$/);
      if (devExtendMatch && method === 'POST') {
        const code = sanitizeTenantCode(decodeURIComponent(devExtendMatch[1]));
        const tenant = getTenantRow(code);
        if (!tenant) return sendJson(res, 404, { ok: false, error: 'Tenant not found.' });
        const body = await readJsonBody(req);
        const extraDays = Math.max(1, Math.min(365, Number(body.days || 7)));
        const existingMs = Date.parse(tenant.trial_ends_at || '');
        const baseMs = Number.isFinite(existingMs) && existingMs > Date.now() ? existingMs : Date.now();
        const newEnd = new Date(baseMs + extraDays * 86400000).toISOString();
        master
          .prepare("UPDATE tenants SET plan = 'trial', trial_ends_at = ?, trial_days = trial_days + ?, status = 'active', lock_message = '', updated_at = ? WHERE tenant_code = ?")
          .run(newEnd, extraDays, new Date().toISOString(), code);
        logPlatformAudit(dev.email, 'TRIAL_EXTENDED', code, `+${extraDays} days -> ${newEnd}`);
        return sendJson(res, 200, { ok: true, tenant: computeTenantState(getTenantRow(code)) });
      }

      const devStatusMatch = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/status$/);
      if (devStatusMatch && method === 'POST') {
        const code = sanitizeTenantCode(decodeURIComponent(devStatusMatch[1]));
        const tenant = getTenantRow(code);
        if (!tenant) return sendJson(res, 404, { ok: false, error: 'Tenant not found.' });
        const body = await readJsonBody(req);
        const status = body.status === 'suspended' ? 'suspended' : 'active';
        const lockMessage = status === 'suspended' ? String(body.lockMessage || 'Suspended by Developer Admin.') : '';
        master
          .prepare('UPDATE tenants SET status = ?, lock_message = ?, updated_at = ? WHERE tenant_code = ?')
          .run(status, lockMessage, new Date().toISOString(), code);
        logPlatformAudit(dev.email, 'TENANT_STATUS', code, `${status} ${lockMessage}`.trim());
        return sendJson(res, 200, { ok: true, tenant: computeTenantState(getTenantRow(code)) });
      }

      const devFeaturesMatch = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/features$/);
      if (devFeaturesMatch && method === 'PUT') {
        const code = sanitizeTenantCode(decodeURIComponent(devFeaturesMatch[1]));
        const tenant = getTenantRow(code);
        if (!tenant) return sendJson(res, 404, { ok: false, error: 'Tenant not found.' });
        const body = await readJsonBody(req);
        const current = safeJsonParse(tenant.features_json, {});
        const merged = { ...current, ...(body.features || {}) };
        master
          .prepare('UPDATE tenants SET features_json = ?, updated_at = ? WHERE tenant_code = ?')
          .run(JSON.stringify(merged), new Date().toISOString(), code);
        logPlatformAudit(dev.email, 'FEATURES_UPDATED', code, JSON.stringify(body.features || {}));
        return sendJson(res, 200, { ok: true, tenant: computeTenantState(getTenantRow(code)) });
      }

      const devNoticeMatch = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/notice$/);
      if (devNoticeMatch && method === 'POST') {
        const code = sanitizeTenantCode(decodeURIComponent(devNoticeMatch[1]));
        const tenant = getTenantRow(code);
        if (!tenant) return sendJson(res, 404, { ok: false, error: 'Tenant not found.' });
        const body = await readJsonBody(req);
        master
          .prepare('UPDATE tenants SET notice_title = ?, notice_message = ?, updated_at = ? WHERE tenant_code = ?')
          .run(String(body.title || ''), String(body.message || ''), new Date().toISOString(), code);
        logPlatformAudit(dev.email, 'NOTICE_SENT', code, String(body.title || ''));
        return sendJson(res, 200, { ok: true });
      }

      const devBackupMatch = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/backup$/);
      if (devBackupMatch && method === 'GET') {
        const code = sanitizeTenantCode(decodeURIComponent(devBackupMatch[1]));
        const dbPath = getTenantDbPath(code);
        return sendFileDownload(res, dbPath, `${code}.sqlite`);
      }

      const devSyncSheetMatch = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/google-sheet\/sync$/);
      if (devSyncSheetMatch && method === 'POST') {
        const code = sanitizeTenantCode(decodeURIComponent(devSyncSheetMatch[1]));
        const tenant = getTenantRow(code);
        if (!tenant) return sendJson(res, 404, { ok: false, error: 'Tenant not found.' });
        const result = await syncOrgGoogleSheet(code, 'developer_admin_sync');
        logPlatformAudit(dev.email, 'GSHEET_SYNC', code, result.ok ? `Synced ${result.sheetName}` : (result.error || result.status));
        return sendJson(res, 200, { ok: result.ok, result, tenant: computeTenantState(getTenantRow(code)) });
      }

      const devZonesMatch = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/zones$/);
      if (devZonesMatch && method === 'GET') {
        const code = sanitizeTenantCode(decodeURIComponent(devZonesMatch[1]));
        const tenant = getTenantRow(code);
        if (!tenant) return sendJson(res, 404, { ok: false, error: 'Tenant not found.' });
        const tenantDb = getTenantDb(code);
        const zones = tenantDb.prepare('SELECT * FROM geofence_zones ORDER BY id DESC').all();
        return sendJson(res, 200, { ok: true, zones });
      }

      if (devZonesMatch && method === 'POST') {
        const code = sanitizeTenantCode(decodeURIComponent(devZonesMatch[1]));
        const tenant = getTenantRow(code);
        if (!tenant) return sendJson(res, 404, { ok: false, error: 'Tenant not found.' });
        const body = await readJsonBody(req);
        if (!isValidCoordinate(body.latitude, body.longitude)) {
          return sendJson(res, 400, { ok: false, error: 'Valid latitude and longitude are required.' });
        }
        const tenantDb = getTenantDb(code);
        const now = new Date().toISOString();
        const zoneName = String(body.name || `${tenant.org_name} Main Location`).trim();
        const radiusMeters = Math.max(10, Number(body.radiusMeters || 100));
        const maxAccuracyMeters = Math.max(10, Number(body.maxAccuracyMeters || 100));
        const info = tenantDb
          .prepare(
            `INSERT INTO geofence_zones (name, latitude, longitude, radius_meters, max_accuracy_meters, active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
          )
          .run(zoneName, Number(body.latitude), Number(body.longitude), radiusMeters, maxAccuracyMeters, now, now);
        const zone = tenantDb.prepare('SELECT * FROM geofence_zones WHERE id = ?').get(info.lastInsertRowid);
        logTenantAudit(tenantDb, dev.email, 'DEV_ZONE_ADDED', `${zone.name} (${zone.latitude}, ${zone.longitude}, ${zone.radius_meters}m)`);
        logPlatformAudit(dev.email, 'DEV_ZONE_ADDED', code, `${zone.name} (${zone.latitude}, ${zone.longitude}, ${zone.radius_meters}m)`);
        scheduleOrgGoogleSheetSync(code, 'dev_zone_added');
        return sendJson(res, 201, { ok: true, zone });
      }

      const devZoneDeleteMatch = pathname.match(/^\/api\/dev\/tenants\/([^/]+)\/zones\/(\d+)$/);
      if (devZoneDeleteMatch && method === 'DELETE') {
        const code = sanitizeTenantCode(decodeURIComponent(devZoneDeleteMatch[1]));
        const zoneId = Number(devZoneDeleteMatch[2]);
        const tenant = getTenantRow(code);
        if (!tenant) return sendJson(res, 404, { ok: false, error: 'Tenant not found.' });
        const tenantDb = getTenantDb(code);
        tenantDb.prepare('DELETE FROM geofence_zones WHERE id = ?').run(zoneId);
        logPlatformAudit(dev.email, 'DEV_ZONE_DELETED', code, `Zone #${zoneId}`);
        scheduleOrgGoogleSheetSync(code, 'dev_zone_deleted');
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === '/api/dev/payments' && method === 'GET') {
        const payments = master.prepare('SELECT * FROM payments ORDER BY id DESC LIMIT 200').all();
        return sendJson(res, 200, { ok: true, payments });
      }

      const devPayDeleteMatch = pathname.match(/^\/api\/dev\/payments\/(\d+)$/);
      if (devPayDeleteMatch && method === 'DELETE') {
        const pid = Number(devPayDeleteMatch[1]);
        const row = master.prepare('SELECT * FROM payments WHERE id = ?').get(pid);
        if (!row) return sendJson(res, 404, { ok: false, error: 'Payment not found.' });
        master.prepare('DELETE FROM payments WHERE id = ?').run(pid);
        logPlatformAudit(dev.email, 'PAYMENT_DELETED', row.tenant_code, `Deleted/Refunded payment #${pid} ₹${row.amount_inr}`);
        return sendJson(res, 200, { ok: true, deletedId: pid });
      }

      if (pathname === '/api/dev/audit' && method === 'GET') {
        const logs = master.prepare('SELECT * FROM platform_audit ORDER BY id DESC LIMIT 200').all();
        return sendJson(res, 200, { ok: true, logs });
      }
    }

    // ────────────────────────── STATIC FRONTEND APPS ──────────────────────────
    if (pathname === '/' || pathname === '/index.html') {
      return serveLandingPage(res);
    }
    if (pathname.startsWith('/developer-admin')) {
      return serveStaticFile(res, path.join(APPS_DIR, 'developer-admin'), pathname.slice('/developer-admin'.length));
    }
    if (pathname.startsWith('/pc-admin')) {
      return serveStaticFile(res, path.join(APPS_DIR, 'pc-admin', 'web'), pathname.slice('/pc-admin'.length));
    }
    if (pathname.startsWith('/employee-app')) {
      return serveStaticFile(res, path.join(APPS_DIR, 'employee-app', 'www'), pathname.slice('/employee-app'.length));
    }
    if (pathname.startsWith('/admin-app')) {
      return serveStaticFile(res, path.join(APPS_DIR, 'admin-app', 'www'), pathname.slice('/admin-app'.length));
    }

    return sendJson(res, 404, { ok: false, error: 'Route not found' });
  } catch (err) {
    console.error('[SERVER ERROR]', err);
    return sendJson(res, 500, { ok: false, error: err.message || 'Internal server error' });
  }
}

function createServer() {
  getMasterDb();
  return http.createServer(handleRequest);
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`GIS Attendance SaaS Platform running on http://localhost:${PORT}`);
    console.log(`  - Hub Portal:       http://localhost:${PORT}/`);
    console.log(`  - PC Management:    http://localhost:${PORT}/pc-admin/`);
    console.log(`  - Employee App:     http://localhost:${PORT}/employee-app/`);
    console.log(`  - Admin Monitor:    http://localhost:${PORT}/admin-app/`);
    console.log(`  - Developer Admin:  http://localhost:${PORT}/developer-admin/`);
  });
}

module.exports = { createServer };
