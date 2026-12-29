const crypto = require('crypto');
const {
  GOOGLE_SHEETS_WEBHOOK_URL,
  GOOGLE_SHEETS_WEBHOOK_SECRET,
  GOOGLE_SERVICE_ACCOUNT_EMAIL,
  GOOGLE_PRIVATE_KEY,
  GOOGLE_DRIVE_FOLDER_ID,
} = require('./config');
const {
  getMasterDb,
  getTenantDb,
  getTenantSettings,
  computeTenantState,
  buildLeaveReport,
  logTenantAudit,
} = require('./db');

const SHEET_TABS = [
  'Organization_Info',
  'Employees',
  'Attendance',
  'Leave_Applications',
  'Leave_Report',
  'Geofence_Zones',
  'Settings',
];

function buildSheetName(orgName, tenantCode, orgType = 'School') {
  const cleanOrg = String(orgName || 'Organization')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  const typeLabel = String(orgType || 'School').trim() || 'School';
  return `${cleanOrg} [${typeLabel}] - Attendance DB (${tenantCode})`;
}

function getEffectiveMode(tenant) {
  const webhookUrl = String(tenant?.gsheet_webhook_url || GOOGLE_SHEETS_WEBHOOK_URL || '').trim();
  if (webhookUrl) {
    return { mode: 'webhook', webhookUrl };
  }
  if (GOOGLE_SERVICE_ACCOUNT_EMAIL && GOOGLE_PRIVATE_KEY) {
    return { mode: 'service_account' };
  }
  return { mode: 'none' };
}

function getGoogleSheetsConfigStatus(tenant = null) {
  const eff = getEffectiveMode(tenant);
  return {
    configured: eff.mode !== 'none',
    mode: eff.mode,
    usingCustomWebhook: Boolean(tenant?.gsheet_webhook_url),
    globalWebhookConfigured: Boolean(GOOGLE_SHEETS_WEBHOOK_URL),
    serviceAccountConfigured: Boolean(GOOGLE_SERVICE_ACCOUNT_EMAIL && GOOGLE_PRIVATE_KEY),
    driveFolderConfigured: Boolean(GOOGLE_DRIVE_FOLDER_ID),
  };
}

function buildOrgSheetsPayload(tenantRow, tenantDb) {
  const state = computeTenantState(tenantRow);
  const settings = getTenantSettings(tenantDb);
  const employees = tenantDb.prepare('SELECT * FROM employees ORDER BY employee_id ASC').all();
  const zones = tenantDb.prepare('SELECT * FROM geofence_zones ORDER BY id ASC').all();
  const attendance = tenantDb
    .prepare(
      `SELECT a.*, e.name as employee_name, e.department
       FROM attendance a
       LEFT JOIN employees e ON e.employee_id = a.employee_id
       ORDER BY a.date DESC, a.employee_id ASC
       LIMIT 2000`
    )
    .all();
  const leaves = tenantDb
    .prepare(
      `SELECT l.*, e.name as employee_name, e.department
       FROM leave_applications l
       LEFT JOIN employees e ON e.employee_id = l.employee_id
       ORDER BY l.id DESC
       LIMIT 2000`
    )
    .all();
  const leaveReport = buildLeaveReport(tenantDb);
  const nowIso = new Date().toISOString();

  return {
    spreadsheetName: state.gsheetName || buildSheetName(state.orgName, state.tenantCode, state.orgType),
    spreadsheetId: state.gsheetId || '',
    tenantCode: state.tenantCode,
    orgName: state.orgName,
    orgType: state.orgType || 'School',
    ownerEmail: state.ownerEmail,
    syncedAt: nowIso,
    tabs: {
      Organization_Info: [
        ['Field', 'Value'],
        ['Organization Name', state.orgName],
        ['Organization Type', state.orgType || 'School'],
        ['Organization Code', state.tenantCode],
        ['Owner / Principal / Admin', state.ownerName],
        ['Email', state.ownerEmail],
        ['Mobile', state.ownerMobile || ''],
        ['Address', state.address || ''],
        ['Plan', state.planName],
        ['Status', state.status],
        ['Trial Ends At', state.trialEndsAt || ''],
        ['Paid Until', state.paidUntil || ''],
        ['Total Enrolled Employees', leaveReport.summary.totalEmployees],
        ['Total Active Employees', leaveReport.summary.activeEmployees],
        ['Total GPS Zones', zones.length],
        ['SQLite DB File', state.dbFilename],
        ['Activation Code', state.activationCode],
        ['Registered At', state.createdAt],
        ['Last Synced At', nowIso],
      ],
      Employees: [
        [
          'Employee ID',
          'Name',
          'Role',
          'Department',
          'Mobile',
          'Email',
          'Gender',
          'Status',
          'Device Bound',
          'Shift Start',
          'Shift End',
          'Grace (Min)',
          'Annual CL',
          'Used CL',
          'Remaining CL',
          'Admin Monitor Access',
          'Enrolled At',
        ],
        ...employees.map((e) => [
          e.employee_id,
          e.name,
          e.role,
          e.department || '',
          e.mobile || '',
          e.email || '',
          e.gender || '',
          e.status,
          e.device_id ? 'Yes' : 'No',
          e.shift_start || '10:00',
          e.shift_end || '16:00',
          Number(e.relaxation_minutes || 0),
          Number(e.annual_cl || 0),
          Number(e.used_cl || 0),
          Math.max(0, Number(e.annual_cl || 0) - Number(e.used_cl || 0)),
          e.admin_enabled ? 'Yes' : 'No',
          e.created_at || '',
        ]),
      ],
      Attendance: [
        [
          'Date',
          'Employee ID',
          'Employee Name',
          'Department',
          'Status',
          'In Time',
          'Out Time',
          'GPS Zone',
          'Distance (m)',
          'Late (Min)',
          'Overtime (Min)',
          'Half CL',
          'Late Approval',
          'Manual Entry',
          'Remarks',
          'Updated By',
          'Updated At',
        ],
        ...attendance.map((a) => [
          a.date,
          a.employee_id,
          a.employee_name || '',
          a.department || '',
          a.status,
          a.in_time || '',
          a.out_time || '',
          a.in_zone_name || '',
          a.in_distance_m ?? '',
          Number(a.late_minutes || 0),
          Number(a.overtime_minutes || 0),
          Number(a.half_cl || 0),
          a.late_approval || '',
          a.manual ? 'Yes' : 'No',
          a.remarks || '',
          a.updated_by || '',
          a.updated_at || '',
        ]),
      ],
      Leave_Applications: [
        [
          'Leave ID',
          'Employee ID',
          'Employee Name',
          'Department',
          'Leave Type',
          'From Date',
          'To Date',
          'Days',
          'Reason',
          'Status',
          'Admin Remarks',
          'Applied At',
          'Reviewed By',
          'Reviewed At',
        ],
        ...leaves.map((l) => [
          l.id,
          l.employee_id,
          l.employee_name || '',
          l.department || '',
          l.type,
          l.from_date,
          l.to_date,
          Number(l.days || 0),
          l.reason || '',
          l.status,
          l.admin_remarks || '',
          l.applied_at || '',
          l.reviewed_by || '',
          l.reviewed_at || '',
        ]),
      ],
      Leave_Report: [
        [
          'Employee ID',
          'Name',
          'Role',
          'Department',
          'Status',
          'Annual CL',
          'Used CL',
          'Remaining CL',
          'Approved Leaves',
          'Approved Days',
          'Pending Leaves',
          'Pending Days',
          'Rejected Leaves',
          'Half CL Count',
          'Present Days',
          'Late Count',
          'Absent Days',
        ],
        ...leaveReport.rows.map((r) => [
          r.employeeId,
          r.name,
          r.role,
          r.department,
          r.status,
          r.annualCL,
          r.usedCL,
          r.remainingCL,
          r.approvedLeaves,
          r.approvedLeaveDays,
          r.pendingLeaves,
          r.pendingLeaveDays,
          r.rejectedLeaves,
          r.halfCLCount,
          r.presentDays,
          r.lateCount,
          r.absentDays,
        ]),
      ],
      Geofence_Zones: [
        ['Zone ID', 'Name', 'Latitude', 'Longitude', 'Radius (m)', 'Max Accuracy (m)', 'Active', 'Created At'],
        ...zones.map((z) => [
          z.id,
          z.name,
          z.latitude,
          z.longitude,
          z.radius_meters,
          z.max_accuracy_meters,
          z.active ? 'Yes' : 'No',
          z.created_at || '',
        ]),
      ],
      Settings: [
        ['Key', 'Value'],
        ...Object.entries(settings).map(([k, v]) => [k, v]),
      ],
    },
  };
}

function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getServiceAccountAccessToken() {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: GOOGLE_SERVICE_ACCOUNT_EMAIL,
      scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.file',
      aud: 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );
  const unsigned = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = signer
    .sign(GOOGLE_PRIVATE_KEY)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  const jwt = `${unsigned}.${signature}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(tokenData.error_description || tokenData.error || 'Failed to authenticate Google Service Account.');
  }
  return tokenData.access_token;
}

async function syncViaWebhook(webhookUrl, payload, action) {
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'follow',
    body: JSON.stringify({
      action,
      secret: GOOGLE_SHEETS_WEBHOOK_SECRET || undefined,
      ...payload,
    }),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Google Apps Script returned non-JSON response (HTTP ${res.status}).`);
  }
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Google Sheets webhook failed (HTTP ${res.status}).`);
  }
  return {
    spreadsheetId: data.spreadsheetId || payload.spreadsheetId || '',
    spreadsheetUrl: data.spreadsheetUrl || '',
    spreadsheetName: data.spreadsheetName || payload.spreadsheetName,
  };
}

async function syncViaServiceAccount(payload) {
  const token = await getServiceAccountAccessToken();
  const authHeaders = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  let spreadsheetId = payload.spreadsheetId;
  let spreadsheetUrl = spreadsheetId ? `https://docs.google.com/spreadsheets/d/${spreadsheetId}` : '';

  if (!spreadsheetId) {
    const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        properties: { title: payload.spreadsheetName },
        sheets: SHEET_TABS.map((title) => ({ properties: { title } })),
      }),
    });
    const created = await createRes.json();
    if (!createRes.ok || !created.spreadsheetId) {
      throw new Error(created.error?.message || 'Failed to create Google Sheet.');
    }
    spreadsheetId = created.spreadsheetId;
    spreadsheetUrl = created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;

    // Optionally move to configured Google Drive folder
    if (GOOGLE_DRIVE_FOLDER_ID) {
      await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}?addParents=${encodeURIComponent(GOOGLE_DRIVE_FOLDER_ID)}&fields=id`,
        { method: 'PATCH', headers: authHeaders }
      ).catch(() => {});
    }

    // Optionally share read-only with the registered owner email
    if (payload.ownerEmail) {
      await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}/permissions`,
        {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            type: 'user',
            role: 'reader',
            emailAddress: payload.ownerEmail,
          }),
        }
      ).catch(() => {});
    }
  }

  // Clear existing ranges first so deleted rows don't linger
  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
    {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        ranges: SHEET_TABS.map((tab) => `${tab}!A1:Z5000`),
      }),
    }
  ).catch(() => {});

  // Write all tabs
  const updateRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: SHEET_TABS.map((tab) => ({
          range: `${tab}!A1`,
          values: payload.tabs[tab] || [],
        })),
      }),
    }
  );
  const updated = await updateRes.json();
  if (!updateRes.ok) {
    throw new Error(updated.error?.message || 'Failed to update Google Sheet tabs.');
  }

  return {
    spreadsheetId,
    spreadsheetUrl,
    spreadsheetName: payload.spreadsheetName,
  };
}

async function syncOrgGoogleSheet(tenantCode, reason = 'manual_sync') {
  const master = getMasterDb();
  const tenantRow = master.prepare('SELECT * FROM tenants WHERE tenant_code = ?').get(tenantCode);
  if (!tenantRow) {
    return { ok: false, status: 'not_found', error: 'Organization not found.' };
  }

  const sheetName =
    tenantRow.gsheet_name || buildSheetName(tenantRow.org_name, tenantRow.tenant_code, tenantRow.org_type);
  const eff = getEffectiveMode(tenantRow);
  const nowIso = new Date().toISOString();

  if (eff.mode === 'none') {
    master
      .prepare(
        `UPDATE tenants SET
          gsheet_name = ?, gsheet_status = 'not_configured', gsheet_error = '', updated_at = ?
         WHERE tenant_code = ?`
      )
      .run(sheetName, nowIso, tenantCode);
    return {
      ok: false,
      status: 'not_configured',
      sheetName,
      message:
        'Google Sheets integration is not configured yet. Add GOOGLE_SHEETS_WEBHOOK_URL (or Service Account credentials) in .env or connect a Webhook URL in Settings.',
    };
  }

  const tenantDb = getTenantDb(tenantCode);
  const payload = buildOrgSheetsPayload(tenantRow, tenantDb);
  payload.spreadsheetName = sheetName;
  payload.reason = reason;
  const action = tenantRow.gsheet_id ? 'sync_org_sheet' : 'create_org_sheet';

  try {
    const result =
      eff.mode === 'webhook'
        ? await syncViaWebhook(eff.webhookUrl, payload, action)
        : await syncViaServiceAccount(payload);

    master
      .prepare(
        `UPDATE tenants SET
          gsheet_name = ?, gsheet_id = ?, gsheet_url = ?, gsheet_status = 'synced',
          gsheet_last_sync = ?, gsheet_error = '', updated_at = ?
         WHERE tenant_code = ?`
      )
      .run(
        result.spreadsheetName || sheetName,
        result.spreadsheetId || tenantRow.gsheet_id || '',
        result.spreadsheetUrl || tenantRow.gsheet_url || '',
        nowIso,
        nowIso,
        tenantCode
      );

    logTenantAudit(
      tenantDb,
      'google-sheets',
      tenantRow.gsheet_id ? 'GSHEET_SYNCED' : 'GSHEET_CREATED',
      `${result.spreadsheetName || sheetName} (${reason})`
    );

    return {
      ok: true,
      status: 'synced',
      mode: eff.mode,
      sheetName: result.spreadsheetName || sheetName,
      spreadsheetId: result.spreadsheetId || tenantRow.gsheet_id || '',
      spreadsheetUrl: result.spreadsheetUrl || tenantRow.gsheet_url || '',
      lastSync: nowIso,
    };
  } catch (err) {
    const errMsg = String(err.message || err).slice(0, 500);
    master
      .prepare(
        `UPDATE tenants SET
          gsheet_name = ?, gsheet_status = 'error', gsheet_error = ?, updated_at = ?
         WHERE tenant_code = ?`
      )
      .run(sheetName, errMsg, nowIso, tenantCode);
    return {
      ok: false,
      status: 'error',
      mode: eff.mode,
      sheetName,
      error: errMsg,
    };
  }
}

function scheduleOrgGoogleSheetSync(tenantCode, reason = 'auto_sync') {
  const master = getMasterDb();
  const tenantRow = master.prepare('SELECT * FROM tenants WHERE tenant_code = ?').get(tenantCode);
  if (!tenantRow) return;
  const eff = getEffectiveMode(tenantRow);
  if (eff.mode === 'none') return;

  setImmediate(() => {
    syncOrgGoogleSheet(tenantCode, reason).catch((err) => {
      console.error(`[GSHEET AUTO-SYNC ERROR] ${tenantCode} (${reason}):`, err.message);
    });
  });
}

module.exports = {
  SHEET_TABS,
  buildSheetName,
  getGoogleSheetsConfigStatus,
  buildOrgSheetsPayload,
  syncOrgGoogleSheet,
  scheduleOrgGoogleSheetSync,
};
