const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gis-att-test-'));
process.env.DATA_DIR = tmpDir;
process.env.DEV_ADMIN_EMAIL = 'dev@test.local';
process.env.DEV_ADMIN_PASSWORD = 'DevPassword123!';
process.env.DEFAULT_TRIAL_DAYS = '7';
process.env.GOOGLE_SHEETS_WEBHOOK_URL = '';
process.env.GOOGLE_SHEETS_WEBHOOK_SECRET = '';
process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = '';
process.env.GOOGLE_PRIVATE_KEY = '';

const { createServer } = require('../src/server');
const { getMasterDb, getTenantDbPath, closeAllDbs } = require('../src/db');

let server;
let baseUrl;

async function req(method, urlPath, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, data };
}

test.before(async () => {
  server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  closeAllDbs();
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
});

test('Full SaaS flow: isolated DB-per-tenant, 7-day trial limits, GPS geofence, device lock, paid unlock, expiry block', async () => {
  // 1. Register Org A (gets isolated DB + auto 7-day trial)
  const regA = await req('POST', '/api/auth/register', {
    orgName: 'Sunrise Public School',
    ownerName: 'Mukesh Admin',
    ownerEmail: 'admin@sunrise.test',
    ownerMobile: '9999900001',
    password: 'password123',
    latitude: 22.0797,
    longitude: 82.1409,
    radiusMeters: 150,
  });
  assert.equal(regA.status, 201);
  assert.equal(regA.data.tenant.plan, 'trial');
  assert.equal(regA.data.tenant.trialDays, 7);
  assert.equal(regA.data.tenant.features.excelExport, false);
  assert.equal(regA.data.tenant.features.leaveManagement, false);
  const codeA = regA.data.tenant.tenantCode;
  const tokenA = regA.data.token;
  assert.equal(fs.existsSync(getTenantDbPath(codeA)), true, 'Org A must have its own SQLite DB file');

  // 2. Register Org B (separate SQLite DB file)
  const regB = await req('POST', '/api/auth/register', {
    orgName: 'Riverdale Academy',
    ownerName: 'River Admin',
    ownerEmail: 'admin@riverdale.test',
    password: 'password123',
  });
  assert.equal(regB.status, 201);
  const codeB = regB.data.tenant.tenantCode;
  const tokenB = regB.data.token;
  assert.notEqual(codeA, codeB);
  assert.notEqual(getTenantDbPath(codeA), getTenantDbPath(codeB));
  assert.equal(fs.existsSync(getTenantDbPath(codeB)), true, 'Org B must have its own SQLite DB file');

  // 3. Add employee to Org A -> NOT visible in Org B (DB isolation check!)
  const addEmp = await req('POST', '/api/tenant/employees', {
    employeeId: 'EMP001',
    name: 'Rajesh Kumar',
    pin: '1234',
    role: 'Teacher',
  }, tokenA);
  assert.equal(addEmp.status, 201);

  const listA = await req('GET', '/api/tenant/employees', null, tokenA);
  const listB = await req('GET', '/api/tenant/employees', null, tokenB);
  assert.equal(listA.data.employees.length, 1);
  assert.equal(listB.data.employees.length, 0, 'Org B DB must not see Org A employees');

  // 4. Trial limit checks: second GPS zone blocked, CSV export blocked
  const zone2 = await req('POST', '/api/tenant/zones', {
    name: 'Second Branch',
    latitude: 22.09,
    longitude: 82.15,
    radiusMeters: 100,
  }, tokenA);
  assert.equal(zone2.status, 403);
  assert.equal(zone2.data.error, 'GEOFENCE_LOCKED');

  const csvTrial = await req('GET', '/api/tenant/export/csv', null, tokenA);
  assert.equal(csvTrial.status, 403);
  assert.equal(csvTrial.data.error, 'FEATURE_LOCKED');

  // 5. Employee login + device binding check
  const empLogin1 = await req('POST', '/api/auth/employee/login', {
    tenantCode: codeA,
    employeeId: 'EMP001',
    pin: '1234',
    deviceId: 'PHONE-AAA',
  });
  assert.equal(empLogin1.status, 200);
  const empToken = empLogin1.data.token;

  const empLoginOtherPhone = await req('POST', '/api/auth/employee/login', {
    tenantCode: codeA,
    employeeId: 'EMP001',
    pin: '1234',
    deviceId: 'PHONE-BBB',
  });
  assert.equal(empLoginOtherPhone.status, 403);
  assert.equal(empLoginOtherPhone.data.error, 'DEVICE_LOCKED');

  // 6. GPS geofence: outside check-in rejected, inside check-in succeeds (late -> Pending approval)
  const checkInFar = await req('POST', '/api/employee/attendance/check-in', {
    latitude: 22.5,
    longitude: 82.5,
    accuracy: 20,
    mockTime: '10:30:00',
  }, empToken);
  assert.equal(checkInFar.status, 400);
  assert.equal(checkInFar.data.error, 'OUTSIDE_GEOFENCE');

  const checkInNear = await req('POST', '/api/employee/attendance/check-in', {
    latitude: 22.0798,
    longitude: 82.1410,
    accuracy: 15,
    mockTime: '10:30:00',
  }, empToken);
  assert.equal(checkInNear.status, 200);
  assert.equal(checkInNear.data.policy.status, 'Pending approval');
  assert.equal(checkInNear.data.policy.lateApproval, 'Pending');

  // 7. Early checkout requires Half CL confirmation
  const checkoutNoConfirm = await req('POST', '/api/employee/attendance/check-out', {
    latitude: 22.0798,
    longitude: 82.1410,
    accuracy: 15,
    mockTime: '14:00:00',
  }, empToken);
  assert.equal(checkoutNoConfirm.status, 409);
  assert.equal(checkoutNoConfirm.data.error, 'EARLY_CHECKOUT_CONFIRMATION_REQUIRED');

  // 8. Leave request blocked on trial
  const leaveTrial = await req('POST', '/api/employee/leaves', {
    type: 'CL',
    fromDate: '2026-12-30',
    toDate: '2026-12-30',
    days: 1,
    reason: 'Personal work',
  }, empToken);
  assert.equal(leaveTrial.status, 403);
  assert.equal(leaveTrial.data.error, 'FEATURE_LOCKED');

  // 9. Developer Admin login & upgrade Org A to Pro Paid Plan (full unlock!)
  const devLogin = await req('POST', '/api/dev/login', {
    email: 'dev@test.local',
    password: 'DevPassword123!',
  });
  assert.equal(devLogin.status, 200);
  const devToken = devLogin.data.token;

  const up = await req('POST', `/api/dev/tenants/${codeA}/upgrade`, {
    plan: 'pro',
    periodDays: 365,
    amountInr: 4999,
    paymentRef: 'UPI-TEST-001',
  }, devToken);
  assert.equal(up.status, 200);
  assert.equal(up.data.tenant.plan, 'pro');
  assert.equal(up.data.tenant.features.excelExport, true);
  assert.equal(up.data.tenant.features.leaveManagement, true);

  // 10. Now CSV export, second GPS zone, and leave request ALL work!
  const csvPaid = await req('GET', '/api/tenant/export/csv', null, tokenA);
  assert.equal(csvPaid.status, 200);
  assert.match(csvPaid.data, /EMP001/);

  const zone2Paid = await req('POST', `/api/dev/tenants/${codeA}/zones`, {
    name: 'Second Branch',
    latitude: 22.09,
    longitude: 82.15,
    radiusMeters: 100,
  }, devToken);
  assert.equal(zone2Paid.status, 201);

  const leavePaid = await req('POST', '/api/employee/leaves', {
    type: 'CL',
    fromDate: '2026-12-30',
    toDate: '2026-12-30',
    days: 1,
    reason: 'Personal work',
  }, empToken);
  assert.equal(leavePaid.status, 201);

  // 11. Simulate Org B trial expired -> blocked server-side!
  const past = new Date(Date.now() - 86400000).toISOString();
  getMasterDb().prepare('UPDATE tenants SET trial_ends_at = ? WHERE tenant_code = ?').run(past, codeB);
  const expiredAdd = await req('POST', '/api/tenant/employees', {
    employeeId: 'EMP999',
    name: 'Should Fail',
    pin: '1234',
  }, tokenB);
  assert.equal(expiredAdd.status, 403);
  assert.equal(expiredAdd.data.error, 'TRIAL_EXPIRED');

  // 12. Developer Admin overview reflects tenants & revenue
  const overview = await req('GET', '/api/dev/overview', null, devToken);
  assert.equal(overview.status, 200);
  assert.equal(overview.data.summary.totalTenants, 2);
  assert.equal(overview.data.summary.paidTenants, 1);
  assert.equal(overview.data.summary.expiredTrials, 1);
  assert.equal(overview.data.summary.totalRevenueInr, 4999);
});

test('School/Office Google Sheet auto-database creation, sync, and Leave Report CSV', async () => {
  const http = require('http');
  const receivedCalls = [];
  const mockWebhookServer = http.createServer((rq, rs) => {
    let raw = '';
    rq.on('data', (c) => (raw += c));
    rq.on('end', () => {
      const payload = JSON.parse(raw || '{}');
      receivedCalls.push(payload);
      const id = payload.spreadsheetId || 'MOCK_SHEET_12345';
      rs.writeHead(200, { 'Content-Type': 'application/json' });
      rs.end(
        JSON.stringify({
          ok: true,
          spreadsheetId: id,
          spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}`,
          spreadsheetName: payload.spreadsheetName,
        })
      );
    });
  });
  await new Promise((resolve) => mockWebhookServer.listen(0, '127.0.0.1', resolve));
  const mockUrl = `http://127.0.0.1:${mockWebhookServer.address().port}/exec`;

  try {
    // 1. Register an Office with a Google Sheet webhook URL
    const reg = await req('POST', '/api/auth/register', {
      orgName: 'Apex Tech Office',
      orgType: 'Office',
      ownerName: 'Priya Sharma',
      ownerEmail: 'priya@apextech.test',
      ownerMobile: '9876500000',
      password: 'password123',
      googleSheetWebhookUrl: mockUrl,
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.tenant.orgType, 'Office');
    assert.match(reg.data.tenant.gsheetName, /Apex Tech Office \[Office\] - Attendance DB/);
    assert.equal(reg.data.tenant.gsheetStatus, 'synced');
    assert.equal(reg.data.tenant.gsheetId, 'MOCK_SHEET_12345');
    assert.equal(reg.data.googleSheet.ok, true);
    assert.equal(receivedCalls.length, 1);
    assert.equal(receivedCalls[0].action, 'create_org_sheet');
    assert.deepEqual(Object.keys(receivedCalls[0].tabs).sort(), [
      'Attendance',
      'Employees',
      'Geofence_Zones',
      'Leave_Applications',
      'Leave_Report',
      'Organization_Info',
      'Settings',
    ]);

    const officeToken = reg.data.token;

    // 2. Enroll an employee
    const addEmp = await req('POST', '/api/tenant/employees', {
      employeeId: 'OFF001',
      name: 'Amit Verma',
      role: 'Manager',
      department: 'Operations',
      annualCL: 15,
      pin: '4321',
    }, officeToken);
    assert.equal(addEmp.status, 201);

    // 3. Add manual attendance (Absent + Half CL)
    await req('POST', '/api/tenant/attendance/manual', {
      employeeId: 'OFF001',
      date: '2026-12-28',
      status: 'Absent',
    }, officeToken);
    await req('POST', '/api/tenant/attendance/manual', {
      employeeId: 'OFF001',
      date: '2026-12-29',
      status: 'Half CL',
      inTime: '10:00:00',
      outTime: '14:00:00',
    }, officeToken);

    // 4. Verify Leave Report JSON
    const lr = await req('GET', '/api/tenant/reports/leaves?month=2026-12', null, officeToken);
    assert.equal(lr.status, 200);
    assert.equal(lr.data.summary.totalEmployees, 1);
    assert.equal(lr.data.summary.totalAnnualCL, 15);
    assert.equal(lr.data.rows[0].employeeId, 'OFF001');
    assert.equal(lr.data.rows[0].absentDays, 1);
    assert.equal(lr.data.rows[0].halfCLCount, 1);
    assert.equal(lr.data.rows[0].presentDays, 1);

    // 5. Verify Leave Report CSV download
    const lrCsv = await req('GET', '/api/tenant/export/leave-report.csv?month=2026-12', null, officeToken);
    assert.equal(lrCsv.status, 200);
    assert.match(lrCsv.data, /OFF001,Amit Verma/);
    assert.match(lrCsv.data, /Annual CL,Used CL,Remaining CL/);

    // 6. Trigger manual Google Sheet sync & verify updated Employees + Leave_Report tabs are sent
    const syncRes = await req('POST', '/api/tenant/google-sheet/sync', {}, officeToken);
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.data.ok, true);
    const lastCall = receivedCalls[receivedCalls.length - 1];
    assert.equal(lastCall.action, 'sync_org_sheet');
    assert.equal(lastCall.tabs.Employees.length, 2); // header + OFF001
    assert.equal(lastCall.tabs.Leave_Report.length, 2); // header + OFF001
  } finally {
    await new Promise((resolve) => mockWebhookServer.close(resolve));
  }
});
