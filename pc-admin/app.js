const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('gisPcToken') || '';
let tenant = null;

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtTimeIST(val, includeSec = false) {
  if (!val) return '—';
  const s = String(val).trim();
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) {
    const parts = s.split(':');
    const hh = parts[0].padStart(2, '0');
    const mm = parts[1].padStart(2, '0');
    const ss = (parts[2] || '00').padStart(2, '0');
    return includeSec ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      // Handle Google Sheets 1899-12-30 time epoch in UTC+5:30 cleanly
      const opts = {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      };
      if (includeSec) opts.second = '2-digit';
      return new Intl.DateTimeFormat('en-GB', opts).format(d);
    }
  }
  return s;
}

function fmtDateIN(val) {
  if (!val) return '—';
  const s = String(val).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(d);
  }
  return s;
}

function fmtDateTimeIN(val) {
  if (!val) return 'Not synced yet';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  const datePart = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
  const timePart = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
  return `${datePart}, ${timePart} IST`;
}

function showMsg(el, text, isErr = false) {
  el.innerHTML = `<div class="msg ${isErr ? 'err' : 'ok'}">${esc(text)}</div>`;
}

async function api(path, opts = {}) {
  try {
    return await window.gisApi(path, opts, token);
  } catch (err) {
    if (err.status === 401 && token) logout();
    throw err;
  }
}

function downloadCsv(filename, rows) {
  const escCell = (v) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = rows.map((r) => r.map(escCell).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
}

$('tabLoginBtn').onclick = () => {
  $('tabLoginBtn').classList.add('active');
  $('tabRegBtn').classList.remove('active');
  $('loginForm').classList.remove('hidden');
  $('regForm').classList.add('hidden');
};
$('tabRegBtn').onclick = () => {
  $('tabRegBtn').classList.add('active');
  $('tabLoginBtn').classList.remove('active');
  $('regForm').classList.remove('hidden');
  $('loginForm').classList.add('hidden');
};

$('loginSubmit').onclick = async () => {
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: $('loginEmail').value.trim(), password: $('loginPassword').value }),
    });
    enterApp(data.token, data.tenant);
  } catch (e) {
    showMsg($('authMsg'), e.message, true);
  }
};

$('regUseGpsBtn').onclick = () => {
  if (!navigator.geolocation) {
    $('regGpsMsg').textContent = 'Geolocation is not supported in this browser.';
    return;
  }
  $('regGpsMsg').textContent = 'Getting your GPS location...';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      $('regLat').value = pos.coords.latitude.toFixed(6);
      $('regLng').value = pos.coords.longitude.toFixed(6);
      $('regGpsMsg').textContent = `Location captured (accuracy ~${Math.round(pos.coords.accuracy)}m).`;
    },
    (err) => {
      $('regGpsMsg').textContent = `GPS error: ${err.message}`;
    },
    { enableHighAccuracy: true, timeout: 10000 }
  );
};

$('regSubmit').onclick = async () => {
  try {
    const payload = {
      orgName: $('regOrg').value.trim(),
      orgType: $('regOrgType').value,
      ownerName: $('regOwner').value.trim(),
      ownerMobile: $('regMobile').value.trim(),
      ownerEmail: $('regEmail').value.trim(),
      password: $('regPassword').value,
      address: $('regAddress').value.trim(),
    };
    const lat = Number($('regLat').value);
    const lng = Number($('regLng').value);
    if ($('regLat').value !== '' && $('regLng').value !== '' && Number.isFinite(lat) && Number.isFinite(lng)) {
      payload.latitude = lat;
      payload.longitude = lng;
      payload.radiusMeters = Math.max(10, Number($('regRange').value || 100));
    }
    const data = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    enterApp(data.token, data.tenant);
  } catch (e) {
    showMsg($('authMsg'), e.message, true);
  }
};

function enterApp(newToken, tenantData) {
  token = newToken;
  tenant = tenantData;
  localStorage.setItem('gisPcToken', token);
  $('authView').classList.add('hidden');
  $('appView').classList.remove('hidden');
  $('mDate').value = new Date().toISOString().slice(0, 10);
  loadDashboard();
}

function logout() {
  token = '';
  tenant = null;
  localStorage.removeItem('gisPcToken');
  $('appView').classList.add('hidden');
  $('authView').classList.remove('hidden');
}

$('logoutBtn').onclick = logout;

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.onclick = () => {
    const view = btn.dataset.view;
    document.querySelectorAll('.nav-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === view);
    });
    document.querySelectorAll('main > section').forEach((s) => s.classList.add('hidden'));
    $(`view-${view}`).classList.remove('hidden');
    if (view === 'dashboard') loadDashboard();
    if (view === 'employees') loadEmployees();
    if (view === 'zones') loadZones();
    if (view === 'attendance') loadAttendance();
    if (view === 'leaves') loadLeaves();
    if (view === 'settings') loadSettings();
    if (view === 'plan') renderPlan();
  };
});

function renderBanners() {
  if (!tenant) return;
  $('sideOrgName').textContent = tenant.orgName;
  $('sideOrgCode').textContent = `${tenant.orgType || 'School'} • Code: ${tenant.tenantCode}`;
  $('infoCode').textContent = tenant.tenantCode;
  $('infoDb').textContent = tenant.dbFilename;
  $('infoAct').textContent = tenant.activationCode;
  renderGoogleSheetBox();

  const nb = $('noticeBanner');
  if (tenant.noticeMessage) {
    nb.classList.remove('hidden');
    nb.innerHTML = `<div><strong>📢 ${esc(tenant.noticeTitle || 'Notice')}:</strong> ${esc(tenant.noticeMessage)}</div>`;
  } else {
    nb.classList.add('hidden');
  }

  const pb = $('planBanner');
  if (!tenant.allowed) {
    pb.className = 'banner locked';
    pb.innerHTML = `<div><strong>⚠️ ${esc(tenant.blockMessage)}</strong></div>`;
  } else if (tenant.plan === 'trial') {
    pb.className = 'banner trial';
    pb.innerHTML = `<div><strong>⏱️ ${esc(tenant.planName)}:</strong> ${tenant.remainingDays} day(s) remaining • Limited to ${tenant.features.maxEmployees} employees &amp; ${tenant.features.maxGeofenceZones} GPS zone. Upgrade to Paid to unlock all features.</div>`;
  } else {
    pb.className = 'banner paid';
    pb.innerHTML = `<div><strong>✅ ${esc(tenant.planName)} Active:</strong> ${tenant.remainingDays} day(s) remaining • Full features unlocked!</div>`;
  }
}

function renderGoogleSheetBox() {
  if (!tenant) return;
  $('gsName').textContent = tenant.gsheetName || `${tenant.orgName} [${tenant.orgType || 'School'}] - Attendance DB (${tenant.tenantCode})`;
  const st = tenant.gsheetStatus || 'not_configured';
  if (st === 'synced') {
    $('gsStatus').innerHTML = `<span class="badge b-ok">Synced</span>`;
  } else if (st === 'error') {
    $('gsStatus').innerHTML = `<span class="badge b-bad">Sync Error</span>`;
  } else {
    $('gsStatus').innerHTML = `<span class="badge b-warn">Setup Needed</span>`;
  }
  $('gsLastSync').textContent = tenant.gsheetLastSync
    ? fmtDateTimeIN(tenant.gsheetLastSync)
    : 'Not synced yet';

  const openDash = $('dashOpenSheetLink');
  const openSet = $('setOpenSheetLink');
  if (tenant.gsheetUrl) {
    openDash.href = tenant.gsheetUrl;
    openDash.classList.remove('hidden');
    if (openSet) {
      openSet.href = tenant.gsheetUrl;
      openSet.classList.remove('hidden');
    }
  } else {
    openDash.classList.add('hidden');
    if (openSet) openSet.classList.add('hidden');
  }
}

async function triggerGoogleSheetSync(msgEl) {
  try {
    showMsg(msgEl, 'Syncing database to Google Sheet...');
    const data = await api('/api/tenant/google-sheet/sync', { method: 'POST' });
    if (data.tenant) {
      tenant = data.tenant;
      renderGoogleSheetBox();
    }
    if (data.result?.ok) {
      showMsg(msgEl, `Google Sheet synced: ${data.result.sheetName}`);
    } else {
      showMsg(msgEl, data.result?.message || data.result?.error || 'Could not sync Google Sheet yet.', true);
    }
  } catch (e) {
    showMsg(msgEl, e.message, true);
  }
}

$('dashSyncSheetBtn').onclick = () => triggerGoogleSheetSync($('dashGsMsg'));
$('syncGsheetOnlyBtn').onclick = () => triggerGoogleSheetSync($('gsSetMsg'));
$('saveGsheetBtn').onclick = async () => {
  try {
    const data = await api('/api/tenant/google-sheet/config', {
      method: 'PUT',
      body: JSON.stringify({
        webhookUrl: $('setGsheetWebhook').value.trim(),
        syncNow: true,
      }),
    });
    if (data.tenant) {
      tenant = data.tenant;
      renderGoogleSheetBox();
    }
    if (data.syncResult?.ok) {
      showMsg($('gsSetMsg'), `Saved & synced Google Sheet: ${data.syncResult.sheetName}`);
    } else {
      showMsg($('gsSetMsg'), data.syncResult?.message || data.syncResult?.error || 'Webhook saved.', !data.syncResult?.ok && Boolean(data.syncResult?.error));
    }
  } catch (e) {
    showMsg($('gsSetMsg'), e.message, true);
  }
};

async function loadDashboard() {
  const data = await api('/api/tenant/dashboard');
  tenant = data.tenant;
  renderBanners();
  const s = data.stats;
  const items = [
    ['Total Employees', `${s.employees} / ${tenant.features.maxEmployees}`],
    ['GPS Zones', `${s.zones} / ${tenant.features.maxGeofenceZones}`],
    ['Present Today', s.presentToday],
    ['Late Approvals Pending', s.latePending],
    ['Leave Requests Pending', s.leavePending],
    ['Plan Remaining', `${tenant.remainingDays ?? '—'} days`],
  ];
  $('dashStats').innerHTML = items.map(([k, v]) => `<div class="stat"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`).join('');
}

function formatWhatsAppNumber(mobile) {
  const digits = String(mobile || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

function openWhatsApp(mobile, message) {
  const num = formatWhatsAppNumber(mobile);
  const encoded = encodeURIComponent(message);
  const url = num ? `https://wa.me/${num}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
  window.open(url, '_blank');
}

function sendLateWhatsAppAlert(empId, empName, empMobile, dateStr, inTime, lateMin) {
  const msg = `⚠️ *Late Arrival Alert — ${tenant?.orgName || 'Attendance'}*\n\nDear *${empName}* (${empId}),\nDate: *${fmtDateIN(dateStr)}*\nCheck-In Time: *${fmtTimeIST(inTime, true)} IST*\nLate By: *${lateMin || 0} min*\n\nPlease report on time. Contact admin if you have a valid reason.`;
  openWhatsApp(empMobile, msg);
}

let cachedEmployees = [];
let cachedLeaveReportRows = [];

async function loadEmployees() {
  const data = await api('/api/tenant/employees');
  const emps = data.employees || [];
  cachedEmployees = emps;
  const active = emps.filter((e) => String(e.status).toLowerCase() === 'active').length;
  const bound = emps.filter((e) => e.deviceBound).length;
  const totalCl = emps.reduce((s, e) => s + Number(e.annualCL || 0), 0);
  const usedCl = emps.reduce((s, e) => s + Number(e.usedCL || 0), 0);
  const remCl = Math.max(0, totalCl - usedCl);
  $('empSummary').innerHTML = [
    ['Total Enrolled', emps.length],
    ['Active Staff', active],
    ['Device Bound', bound],
    ['Total Annual CL', totalCl],
    ['Used CL', usedCl],
    ['Remaining CL', remCl],
  ]
    .map(([k, v]) => `<div class="stat"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`)
    .join('');

  $('empBody').innerHTML = emps.length
    ? emps
        .map((e) => {
          const isActive = String(e.status).toLowerCase() === 'active';
          return `<tr>
            <td><code>${esc(e.employeeId)}</code></td>
            <td><strong>${esc(e.name)}</strong><br/><span class="muted">${esc(e.mobile)}</span></td>
            <td>${esc(e.role)}<br/><span class="muted">${esc(e.department)}</span></td>
            <td>${esc(fmtTimeIST(e.shiftStart))} - ${esc(fmtTimeIST(e.shiftEnd))} IST</td>
            <td>
              ${isActive ? `<span class="badge b-ok">Login Allowed</span>` : `<span class="badge b-bad">Login Blocked</span>`}
              ${e.adminEnabled ? `<br/><span class="badge b-pri" style="margin-top:3px">Admin App</span>` : ''}
            </td>
            <td>${e.deviceBound ? `<span class="badge b-ok">Bound</span>` : `<span class="badge b-warn">Unbound</span>`}</td>
            <td>${e.usedCL} / ${e.annualCL}</td>
            <td style="display:flex;gap:4px;flex-wrap:wrap">
              <button class="btn-pri btn-sm" onclick="editEmployee('${esc(e.employeeId)}')">Edit / CL</button>
              <button class="btn-ok btn-sm" onclick="copyEmpLogin('${esc(e.employeeId)}','${esc(e.name)}')">Copy Login</button>
              <button class="btn-ghost btn-sm" onclick="toggleEmpLogin('${esc(e.employeeId)}', ${isActive ? 'false' : 'true'})">${isActive ? 'Block Login' : 'Allow Login'}</button>
              <button class="btn-ghost btn-sm" onclick="changeEmpPin('${esc(e.employeeId)}')">Set PIN</button>
              <button class="btn-ghost btn-sm" onclick="toggleEmpAdmin('${esc(e.employeeId)}', ${e.adminEnabled ? 'false' : 'true'})">${e.adminEnabled ? 'Revoke Admin' : 'Give Admin'}</button>
              <button class="btn-ghost btn-sm" onclick="resetDevice('${esc(e.employeeId)}')">Reset Device</button>
              <button class="btn-bad btn-sm" onclick="delEmployee('${esc(e.employeeId)}')">Delete</button>
            </td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="8" class="muted" style="text-align:center">No employees yet. Add your first employee above.</td></tr>`;
}

$('addEmpBtn').onclick = async () => {
  try {
    const newId = $('empId').value.trim().toUpperCase();
    const newName = $('empName').value.trim();
    const newPin = $('empPin').value.trim() || '1234';
    await api('/api/tenant/employees', {
      method: 'POST',
      body: JSON.stringify({
        employeeId: newId,
        name: newName,
        pin: newPin,
        role: $('empRole').value.trim(),
        department: $('empDept').value.trim(),
        mobile: $('empMobile').value.trim(),
        shiftStart: $('empStart').value.trim(),
        shiftEnd: $('empEnd').value.trim(),
        annualCL: Number($('empAnnualCL')?.value || 12),
        adminEnabled: $('empAdmin').value === '1',
      }),
    });
    const appUrl = new URL('../employee-app/', window.location.href).href;
    $('empMsg').innerHTML = `<div class="msg ok">
      <strong>✅ Employee enrolled &amp; login access ready!</strong><br/>
      Org Code: <code>${esc(tenant.tenantCode)}</code> · Employee ID: <code>${esc(newId)}</code> · PIN: <code>${esc(newPin)}</code><br/>
      Employee App Link: <a href="${esc(appUrl)}" target="_blank" style="color:#93c5fd">${esc(appUrl)}</a>
    </div>`;
    $('empId').value = '';
    $('empName').value = '';
    loadEmployees();
  } catch (e) {
    showMsg($('empMsg'), e.message, true);
  }
};

function copyEmpLogin(empId, empName) {
  const appUrl = new URL('../employee-app/', window.location.href).href;
  const text = `Attendance App Login (${tenant.orgName})\nName: ${empName}\nApp Link: ${appUrl}\nOrg Code: ${tenant.tenantCode}\nEmployee ID: ${empId}\nPIN: (your assigned PIN)`;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => showMsg($('empMsg'), `Login details copied for ${empId}. Share on WhatsApp!`)).catch(() => prompt('Copy login details:', text));
  } else {
    prompt('Copy login details:', text);
  }
}

async function toggleEmpLogin(id, allow) {
  try {
    await api(`/api/tenant/employees/${encodeURIComponent(id)}/access`, {
      method: 'PUT',
      body: JSON.stringify({ status: allow ? 'Active' : 'Inactive' }),
    });
    showMsg($('empMsg'), allow ? `Login ALLOWED for ${id}.` : `Login BLOCKED for ${id}.`);
    loadEmployees();
  } catch (e) {
    showMsg($('empMsg'), e.message, true);
  }
}

async function changeEmpPin(id) {
  const newPin = prompt(`Enter new login PIN for ${id}:`);
  if (!newPin || !newPin.trim()) return;
  try {
    await api(`/api/tenant/employees/${encodeURIComponent(id)}/access`, {
      method: 'PUT',
      body: JSON.stringify({ pin: newPin.trim() }),
    });
    showMsg($('empMsg'), `New PIN set for ${id}: ${newPin.trim()}`);
  } catch (e) {
    showMsg($('empMsg'), e.message, true);
  }
}

async function toggleEmpAdmin(id, enable) {
  try {
    await api(`/api/tenant/employees/${encodeURIComponent(id)}/access`, {
      method: 'PUT',
      body: JSON.stringify({ adminEnabled: enable }),
    });
    showMsg($('empMsg'), enable ? `Mobile Admin App access GRANTED to ${id}.` : `Mobile Admin App access REMOVED from ${id}.`);
    loadEmployees();
  } catch (e) {
    showMsg($('empMsg'), e.message, true);
  }
}

async function editEmployee(id) {
  const emp = cachedEmployees.find((x) => x.employeeId === id);
  if (!emp) return;
  const name = prompt(`Edit Name for ${id}:`, emp.name);
  if (name === null) return;
  const mobile = prompt(`Edit Mobile No for ${id}:`, emp.mobile || '');
  if (mobile === null) return;
  const role = prompt(`Edit Role for ${id}:`, emp.role || 'Employee');
  if (role === null) return;
  const department = prompt(`Edit Department for ${id}:`, emp.department || '');
  if (department === null) return;
  const annualCL = prompt(`Edit Total Annual CL for ${id}:`, String(emp.annualCL ?? 12));
  if (annualCL === null) return;
  const usedCL = prompt(`Edit Used CL for ${id}:`, String(emp.usedCL ?? 0));
  if (usedCL === null) return;
  const shiftStart = prompt(`Shift Start (IST HH:mm) for ${id}:`, fmtTimeIST(emp.shiftStart || '10:00'));
  if (shiftStart === null) return;
  const shiftEnd = prompt(`Shift End (IST HH:mm) for ${id}:`, fmtTimeIST(emp.shiftEnd || '16:00'));
  if (shiftEnd === null) return;

  try {
    await api(`/api/tenant/employees/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: name.trim(),
        mobile: mobile.trim(),
        role: role.trim(),
        department: department.trim(),
        annualCL: Number(annualCL),
        usedCL: Number(usedCL),
        shiftStart: shiftStart.trim(),
        shiftEnd: shiftEnd.trim(),
      }),
    });
    showMsg($('empMsg'), `Updated ${id} (${name.trim()}) • CL: ${usedCL}/${annualCL}.`);
    loadEmployees();
  } catch (e) {
    showMsg($('empMsg'), e.message, true);
  }
}

async function resetDevice(id) {
  await api(`/api/tenant/employees/${encodeURIComponent(id)}/reset-device`, { method: 'POST' });
  loadEmployees();
}
async function delEmployee(id) {
  if (!confirm(`Delete ${id}?`)) return;
  await api(`/api/tenant/employees/${encodeURIComponent(id)}`, { method: 'DELETE' });
  loadEmployees();
}

$('useGpsBtn').onclick = () => {
  if (!navigator.geolocation) return showMsg($('zoneMsg'), 'Geolocation not supported in this browser.', true);
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      $('zLat').value = pos.coords.latitude.toFixed(6);
      $('zLng').value = pos.coords.longitude.toFixed(6);
      showMsg($('zoneMsg'), `Captured GPS location (accuracy ~${Math.round(pos.coords.accuracy)}m).`);
    },
    (err) => showMsg($('zoneMsg'), `GPS Error: ${err.message}`, true),
    { enableHighAccuracy: true, timeout: 10000 }
  );
};

async function loadZones() {
  const data = await api('/api/tenant/zones');
  $('zoneBody').innerHTML = data.zones.length
    ? data.zones
        .map(
          (z) => `<tr>
            <td><strong>${esc(z.name)}</strong></td>
            <td>${z.latitude}</td>
            <td>${z.longitude}</td>
            <td>${z.radius_meters} m</td>
            <td>${z.max_accuracy_meters} m</td>
            <td><button class="btn-bad btn-sm" onclick="delZone(${z.id})">Delete</button></td>
          </tr>`
        )
        .join('')
    : `<tr><td colspan="6" class="muted" style="text-align:center">No GPS geofence zone configured yet.</td></tr>`;
}

$('addZoneBtn').onclick = async () => {
  try {
    await api('/api/tenant/zones', {
      method: 'POST',
      body: JSON.stringify({
        name: $('zName').value.trim(),
        latitude: Number($('zLat').value),
        longitude: Number($('zLng').value),
        radiusMeters: Number($('zRad').value),
        maxAccuracyMeters: Number($('zAcc').value),
      }),
    });
    showMsg($('zoneMsg'), 'GPS geofence zone saved.');
    loadZones();
  } catch (e) {
    showMsg($('zoneMsg'), e.message, true);
  }
};

async function delZone(id) {
  await api(`/api/tenant/zones/${id}`, { method: 'DELETE' });
  loadZones();
}

async function loadAttendance(dateFilter = '') {
  const qs = dateFilter ? `?date=${encodeURIComponent(dateFilter)}` : '';
  const data = await api(`/api/tenant/attendance${qs}`);
  $('attBody').innerHTML = data.attendance.length
    ? data.attendance
        .map(
          (a) => `<tr>
            <td>${esc(fmtDateIN(a.date))}</td>
            <td><strong>${esc(a.employee_id)}</strong><br/><span class="muted">${esc(a.employee_name || '')}</span></td>
            <td>${esc(a.in_time ? fmtTimeIST(a.in_time, true) : '—')}</td>
            <td>${esc(a.out_time ? fmtTimeIST(a.out_time, true) : '—')}</td>
            <td>${esc(a.in_zone_name || (a.manual ? 'Manual' : '—'))}<br/><span class="muted">${a.in_distance_m != null ? `${Math.round(a.in_distance_m)}m` : ''}</span></td>
            <td><span class="badge ${a.status === 'Present' ? 'b-ok' : a.status === 'Pending approval' ? 'b-warn' : 'b-bad'}">${esc(a.status)}</span></td>
            <td>
              ${
                a.late_approval === 'Pending'
                  ? `<button class="btn-ok btn-sm" onclick="reviewLate('${esc(a.employee_id)}','${esc(a.date)}','Approved')">Approve</button>
                     <button class="btn-bad btn-sm" onclick="reviewLate('${esc(a.employee_id)}','${esc(a.date)}','Rejected')">Reject</button>
                     <button class="btn-ghost btn-sm" onclick="sendLateWhatsAppAlert('${esc(a.employee_id)}','${esc(a.employee_name || '')}','${esc(a.employee_mobile || '')}','${esc(a.date)}','${esc(a.in_time || '')}',${Number(a.late_minutes || 0)})">💬 WhatsApp</button>`
                  : `<span class="muted">${esc(a.late_approval)}</span>${
                      Number(a.late_minutes || 0) > 0
                        ? ` <button class="btn-ghost btn-sm" onclick="sendLateWhatsAppAlert('${esc(a.employee_id)}','${esc(a.employee_name || '')}','${esc(a.employee_mobile || '')}','${esc(a.date)}','${esc(a.in_time || '')}',${Number(a.late_minutes || 0)})">💬</button>`
                        : ''
                    }`
              }
            </td>
          </tr>`
        )
        .join('')
    : `<tr><td colspan="7" class="muted" style="text-align:center">No attendance records found.</td></tr>`;
}

$('attFilterBtn').onclick = () => loadAttendance($('attFilterDate').value);
$('attClearBtn').onclick = () => {
  $('attFilterDate').value = '';
  loadAttendance();
};

$('saveManualBtn').onclick = async () => {
  try {
    await api('/api/tenant/attendance/manual', {
      method: 'POST',
      body: JSON.stringify({
        employeeId: $('mEmpId').value.trim(),
        date: $('mDate').value,
        status: $('mStatus').value,
        inTime: $('mIn').value.trim(),
        outTime: $('mOut').value.trim(),
        remarks: $('mRem').value.trim(),
      }),
    });
    showMsg($('attMsg'), 'Attendance record saved.');
    loadAttendance();
  } catch (e) {
    showMsg($('attMsg'), e.message, true);
  }
};

async function reviewLate(empId, date, decision) {
  await api('/api/tenant/attendance/review-late', {
    method: 'POST',
    body: JSON.stringify({ employeeId: empId, date, decision, note: `${decision} from PC Admin` }),
  });
  loadAttendance($('attFilterDate').value);
}

async function loadLeaveReport(month = '') {
  const qs = month ? `?month=${encodeURIComponent(month)}` : '';
  const data = await api(`/api/tenant/reports/leaves${qs}`);
  const s = data.summary || {};
  $('lrStats').innerHTML = [
    ['Enrolled Staff', s.totalEmployees ?? 0],
    ['Annual CL Pool', s.totalAnnualCL ?? 0],
    ['Used CL', s.totalUsedCL ?? 0],
    ['Remaining CL', s.totalRemainingCL ?? 0],
    ['Pending Requests', s.totalPendingRequests ?? 0],
    ['Approved Leave Days', s.totalApprovedLeaveDays ?? 0],
    ['Half CL Days', s.totalHalfCLDays ?? 0],
    ['Absent Days', s.totalAbsentDays ?? 0],
  ]
    .map(([k, v]) => `<div class="stat"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`)
    .join('');

  const rows = data.rows || [];
  cachedLeaveReportRows = rows;
  $('lrBody').innerHTML = rows.length
    ? rows
        .map(
          (r) => `<tr>
            <td><strong>${esc(r.employeeId)}</strong><br/><span class="muted">${esc(r.name)}</span></td>
            <td>${esc(r.role)}<br/><span class="muted">${esc(r.department || '—')}</span></td>
            <td>${r.annualCL}</td>
            <td>${r.usedCL}</td>
            <td><strong>${r.remainingCL}</strong></td>
            <td>${r.approvedLeaves} (${r.approvedLeaveDays}d)</td>
            <td>${r.pendingLeaves} (${r.pendingLeaveDays}d)</td>
            <td>${r.rejectedLeaves}</td>
            <td>${r.halfCLCount}</td>
            <td>${r.presentDays}</td>
            <td>${r.lateCount}</td>
            <td>${r.absentDays}</td>
            <td style="display:flex;gap:4px;flex-wrap:wrap">
              <button class="btn-ghost btn-sm" onclick="printEmployeeReport('${esc(r.employeeId)}')">🖨️ Print</button>
              <button class="btn-ok btn-sm" onclick="whatsappEmployeeReport('${esc(r.employeeId)}')">💬 WhatsApp</button>
            </td>
          </tr>`
        )
        .join('')
    : `<tr><td colspan="13" class="muted" style="text-align:center">No employees enrolled yet.</td></tr>`;
}

function whatsappEmployeeReport(empId) {
  const r = cachedLeaveReportRows.find((x) => x.employeeId === empId);
  if (!r) return;
  const period = $('lrMonth').value ? $('lrMonth').value : 'All Time';
  const msg = `📊 *Employee Attendance & Leave Report*\n*${tenant?.orgName || 'Organization'}* (${tenant?.tenantCode || ''})\nPeriod: *${period}*\n\n👤 *${r.name}* (${r.employeeId})\nRole: ${r.role}${r.department ? ` / ${r.department}` : ''}\n\n✅ Present Days: *${r.presentDays}*\n❌ Absent Days: *${r.absentDays}*\n⏰ Late Count: *${r.lateCount}*\n🌓 Half CL Count: *${r.halfCLCount}*\n\n📅 Annual CL: *${r.annualCL}*\n📉 Used CL: *${r.usedCL}*\n💚 Remaining CL: *${r.remainingCL}*\nApproved Leaves: *${r.approvedLeaves} (${r.approvedLeaveDays}d)*\nPending Leaves: *${r.pendingLeaves} (${r.pendingLeaveDays}d)*\n\nGenerated on ${fmtDateTimeIN(new Date().toISOString())}`;
  openWhatsApp(r.mobile || '', msg);
}

function printEmployeeReport(empId) {
  const r = cachedLeaveReportRows.find((x) => x.employeeId === empId);
  if (!r) return;
  const period = $('lrMonth').value ? $('lrMonth').value : 'All Time';
  const win = window.open('', '_blank', 'width=760,height=600');
  if (!win) return alert('Please allow popups to print the employee report.');
  win.document.write(`<!doctype html><html><head><title>Report - ${esc(r.name)}</title>
  <style>body{font-family:system-ui,sans-serif;padding:28px;color:#0f172a}h1{margin:0 0 4px;font-size:22px}.sub{color:#475569;margin-bottom:18px}table{width:100%;border-collapse:collapse;margin-top:14px}th,td{border:1px solid #cbd5e1;padding:9px 12px;text-align:left}th{background:#f1f5f9}.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px}.box{background:#f8fafc;border:1px solid #e2e8f0;padding:10px;border-radius:8px}@media print{button{display:none}}</style>
  </head><body>
  <h1>${esc(tenant?.orgName || 'Organization')}</h1>
  <div class="sub">${esc(tenant?.orgType || 'School')} • Code: ${esc(tenant?.tenantCode || '')} • Period: <strong>${esc(period)}</strong> • Generated: ${esc(fmtDateTimeIN(new Date().toISOString()))}</div>
  <div class="grid">
    <div class="box"><strong>Employee Name:</strong> ${esc(r.name)}<br/><strong>Employee ID:</strong> ${esc(r.employeeId)}</div>
    <div class="box"><strong>Role / Dept:</strong> ${esc(r.role)} / ${esc(r.department || '—')}<br/><strong>Mobile:</strong> ${esc(r.mobile || '—')}</div>
  </div>
  <table>
    <tr><th>Metric</th><th>Value</th></tr>
    <tr><td>Present Days</td><td><strong>${r.presentDays}</strong></td></tr>
    <tr><td>Absent Days</td><td><strong>${r.absentDays}</strong></td></tr>
    <tr><td>Late Arrivals</td><td><strong>${r.lateCount}</strong></td></tr>
    <tr><td>Half CL Count</td><td><strong>${r.halfCLCount}</strong></td></tr>
    <tr><td>Annual CL</td><td><strong>${r.annualCL}</strong></td></tr>
    <tr><td>Used CL</td><td><strong>${r.usedCL}</strong></td></tr>
    <tr><td>Remaining CL</td><td><strong>${r.remainingCL}</strong></td></tr>
    <tr><td>Approved Leaves</td><td>${r.approvedLeaves} (${r.approvedLeaveDays} days)</td></tr>
    <tr><td>Pending Leaves</td><td>${r.pendingLeaves} (${r.pendingLeaveDays} days)</td></tr>
    <tr><td>Rejected Leaves</td><td>${r.rejectedLeaves}</td></tr>
  </table>
  <p style="margin-top:24px;text-align:right"><button onclick="window.print()" style="padding:8px 18px;font-size:14px;cursor:pointer">🖨️ Print Report</button></p>
  </body></html>`);
  win.document.close();
  win.focus();
}

$('lrFilterBtn').onclick = () => loadLeaveReport($('lrMonth').value);
$('lrClearBtn').onclick = () => {
  $('lrMonth').value = '';
  loadLeaveReport('');
};
$('lrExportCsvBtn').onclick = async () => {
  try {
    const month = $('lrMonth').value;
    const qs = month ? `?month=${encodeURIComponent(month)}` : '';
    const data = await api(`/api/tenant/reports/leaves${qs}`);
    const rows = [
      ['Employee ID', 'Name', 'Role', 'Department', 'Status', 'Device Bound', 'Annual CL', 'Used CL', 'Remaining CL', 'Approved Leaves', 'Approved Days', 'Pending Leaves', 'Pending Days', 'Rejected Leaves', 'Half CL Count', 'Present Days', 'Late Count', 'Absent Days'],
      ...(data.rows || []).map((r) => [
        r.employeeId, r.name, r.role, r.department, r.status, r.deviceBound ? 'Yes' : 'No',
        r.annualCL, r.usedCL, r.remainingCL, r.approvedLeaves, r.approvedLeaveDays,
        r.pendingLeaves, r.pendingLeaveDays, r.rejectedLeaves, r.halfCLCount, r.presentDays, r.lateCount, r.absentDays,
      ]),
    ];
    downloadCsv(`${tenant.tenantCode}-leave-report${month ? `-${month}` : ''}.csv`, rows);
    showMsg($('leaveMsg'), 'Leave report CSV downloaded.');
  } catch (e) {
    showMsg($('leaveMsg'), e.message, true);
  }
};

async function loadLeaves() {
  await loadLeaveReport($('lrMonth').value);
  const data = await api('/api/tenant/leaves');
  $('leaveBody').innerHTML = data.leaves.length
    ? data.leaves
        .map(
          (l) => `<tr>
            <td><strong>${esc(l.employee_id)}</strong><br/><span class="muted">${esc(l.employee_name || '')}</span></td>
            <td>${esc(l.type)}</td>
            <td>${esc(fmtDateIN(l.from_date))} to ${esc(fmtDateIN(l.to_date))}</td>
            <td>${l.days}</td>
            <td>${esc(l.reason)}</td>
            <td><span class="badge ${l.status === 'Approved' ? 'b-ok' : l.status === 'Rejected' ? 'b-bad' : 'b-warn'}">${esc(l.status)}</span></td>
            <td>
              ${
                l.status === 'Pending'
                  ? `<button class="btn-ok btn-sm" onclick="reviewLeave(${l.id},'Approved')">Approve</button>
                     <button class="btn-bad btn-sm" onclick="reviewLeave(${l.id},'Rejected')">Reject</button>`
                  : '—'
              }
            </td>
          </tr>`
        )
        .join('')
    : `<tr><td colspan="7" class="muted" style="text-align:center">No leave applications yet.</td></tr>`;
}

async function reviewLeave(id, status) {
  try {
    await api(`/api/tenant/leaves/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ status, adminRemarks: `${status} via PC Admin` }),
    });
    showMsg($('leaveMsg'), `Leave ${status}.`);
    loadLeaves();
  } catch (e) {
    showMsg($('leaveMsg'), e.message, true);
  }
}

async function loadSettings() {
  const data = await api('/api/tenant/settings');
  const s = data.settings;
  $('setStart').value = s.officeStart || '10:00';
  $('setEnd').value = s.officeEnd || '16:00';
  $('setGrace').value = s.relaxationMinutes || '10';
  $('setLock').value = s.deviceLockEnabled === 'false' ? 'false' : 'true';
  if ($('setLateApproval')) $('setLateApproval').value = s.lateApprovalRequired === 'true' ? 'true' : 'false';
  if (tenant && $('setGsheetWebhook')) {
    $('setGsheetWebhook').value = tenant.gsheetWebhookUrl || '';
  }
  renderGoogleSheetBox();
}

$('saveSettingsBtn').onclick = async () => {
  try {
    await api('/api/tenant/settings', {
      method: 'PUT',
      body: JSON.stringify({
        officeStart: $('setStart').value.trim(),
        officeEnd: $('setEnd').value.trim(),
        relaxationMinutes: $('setGrace').value,
        deviceLockEnabled: $('setLock').value === 'true',
        lateApprovalRequired: $('setLateApproval') ? $('setLateApproval').value === 'true' : false,
      }),
    });
    showMsg($('setMsg'), 'Settings saved.');
  } catch (e) {
    showMsg($('setMsg'), e.message, true);
  }
};

$('exportCsvBtn').onclick = async () => {
  try {
    const data = await api('/api/tenant/attendance');
    const rows = [
      ['Date', 'Employee ID', 'Name', 'Status', 'In Time', 'Out Time', 'GPS Zone', 'Distance (m)', 'Late (min)', 'Overtime (min)', 'Late Approval', 'Remarks'],
      ...(data.attendance || []).map((r) => [
        r.date, r.employee_id, r.employee_name || '', r.status, r.in_time || '', r.out_time || '',
        r.in_zone_name || '', r.in_distance_m ?? '', r.late_minutes || 0, r.overtime_minutes || 0,
        r.late_approval || '', r.remarks || '',
      ]),
    ];
    downloadCsv(`${tenant.tenantCode}-attendance.csv`, rows);
    showMsg($('expMsg'), 'CSV downloaded.');
  } catch (e) {
    showMsg($('expMsg'), e.message, true);
  }
};

$('downloadDbBtn').onclick = async () => {
  if (tenant && tenant.gsheetUrl) {
    window.open(tenant.gsheetUrl, '_blank');
    return showMsg($('expMsg'), 'Opened your Google Sheet Database in a new tab.');
  }
  return showMsg($('expMsg'), 'Google Sheet database is linked after syncing.', true);
};

function renderPlan() {
  const f = tenant?.features || {};
  const list = [
    ['Max Employees', f.maxEmployees],
    ['Max GPS Geofence Zones', f.maxGeofenceZones],
    ['GPS Device Lock', f.deviceLock ? 'Unlocked' : 'Locked'],
    ['Late Approval Workflow', f.lateApproval ? 'Unlocked' : 'Locked'],
    ['Selfie Verification', f.selfieVerification ? 'Unlocked' : 'Locked (Paid)'],
    ['Leave Management', f.leaveManagement ? 'Unlocked' : 'Locked (Paid)'],
    ['CSV / Excel Export', f.excelExport ? 'Unlocked' : 'Locked (Paid)'],
    ['Multi-Admin Mobile App', f.multiAdmin ? 'Unlocked' : 'Locked (Paid)'],
    ['SQLite DB Backup Download', f.apiBackup ? 'Unlocked' : 'Locked (Paid)'],
    ['Custom Branding', f.customBranding ? 'Unlocked' : 'Locked (Paid)'],
  ];
  $('planFeaturesGrid').innerHTML = list
    .map(([k, v]) => {
      const locked = String(v).includes('Locked');
      return `<div class="feat-item"><span>${esc(k)}</span><span class="badge ${locked ? 'b-bad' : 'b-ok'}">${esc(v)}</span></div>`;
    })
    .join('');
}

// PWA Install / Download App button
let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  const btn = $('installAppBtn');
  if (btn) btn.classList.remove('hidden');
});
if ($('installAppBtn')) {
  $('installAppBtn').onclick = async () => {
    if (!deferredInstallPrompt) {
      return alert('In Chrome/Edge, click the Install icon in the address bar (or Menu → Save and share → Install page as app).');
    }
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    $('installAppBtn').classList.add('hidden');
  };
}

if (token) {
  api('/api/tenant/me')
    .then((d) => enterApp(token, d.tenant))
    .catch(() => logout());
}
