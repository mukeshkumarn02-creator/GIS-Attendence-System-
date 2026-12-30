const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('gisAdminAppToken') || '';
let deviceId = localStorage.getItem('gisAdminDeviceId') || '';
if (!deviceId) {
  deviceId = `ADM-${Date.now()}-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
  localStorage.setItem('gisAdminDeviceId', deviceId);
}

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtDateIN(val) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(val || '').trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(val || '—');
}
function fmtTimeIST(val) {
  const s = String(val || '').trim();
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) return s;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(d);
  }
  return s || '—';
}
function sendLateWhatsApp(empId, empName, empMobile, dateStr, inTime, lateMin, orgName) {
  const digits = String(empMobile || '').replace(/\D/g, '');
  const waNum = digits.length === 10 ? `91${digits}` : digits;
  const msg = `⚠️ *Late Arrival Alert — ${orgName || 'Attendance'}*\n\nDear *${empName}* (${empId}),\nDate: *${fmtDateIN(dateStr)}*\nCheck-In Time: *${fmtTimeIST(inTime)} IST*\nLate By: *${lateMin || 0} min*\n\nPlease report on time.`;
  const url = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent(msg)}` : `https://wa.me/?text=${encodeURIComponent(msg)}`;
  window.open(url, '_blank');
}

async function api(path, opts = {}) {
  return await window.gisApi(path, opts, token);
}

$('loginBtn').onclick = async () => {
  try {
    const data = await api('/api/auth/employee/login', {
      method: 'POST',
      body: JSON.stringify({
        tenantCode: $('orgCode').value.trim().toUpperCase(),
        employeeId: $('empId').value.trim().toUpperCase(),
        pin: $('pin').value,
        deviceId,
        adminApp: true,
      }),
    });
    token = data.token;
    localStorage.setItem('gisAdminAppToken', token);
    currentAdminEmpId = data.employee?.employeeId || $('empId').value.trim().toUpperCase();
    localStorage.setItem('gisAdminEmpId', currentAdminEmpId);
    if ($('admAvatarTop')) $('admAvatarTop').src = data.employee?.photo || './icon-192.png';
    loadAll();
  } catch (e) {
    $('loginMsg').innerHTML = `<div class="msg">${esc(e.message)}</div>`;
  }
};

$('logoutBtn').onclick = () => {
  token = '';
  localStorage.removeItem('gisAdminAppToken');
  $('dashView').classList.add('hidden');
  $('loginCard').classList.remove('hidden');
};
$('refreshBtn').onclick = loadAll;

let cachedAdminAtt = [];
let cachedOrgName = '';
let currentAdminEmpId = localStorage.getItem('gisAdminEmpId') || '';

function compressPhotoUnder50KB(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 160;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size, size);
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        for (const q of [0.75, 0.6, 0.45, 0.35, 0.25]) {
          const out = canvas.toDataURL('image/jpeg', q);
          if (out.length <= 45000) return resolve(out);
        }
        resolve(canvas.toDataURL('image/jpeg', 0.2));
      };
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('Could not read photo file.'));
    reader.readAsDataURL(file);
  });
}

if ($('admPhotoInput')) {
  $('admPhotoInput').onchange = async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file || !currentAdminEmpId) return;
    try {
      $('admPhotoMsg').innerHTML = `<div class="muted" style="margin-top:6px">Compressing (&lt; 50KB) &amp; uploading...</div>`;
      const compressed = await compressPhotoUnder50KB(file);
      await api(`/api/tenant/employees/${encodeURIComponent(currentAdminEmpId)}/photo`, {
        method: 'PUT',
        body: JSON.stringify({ photo: compressed }),
      });
      if ($('admAvatarTop')) $('admAvatarTop').src = compressed;
      const kb = Math.round((compressed.length * 0.75) / 1024);
      $('admPhotoMsg').innerHTML = `<div class="muted" style="color:#16a34a;margin-top:6px">✅ Profile photo updated! (${kb} KB)</div>`;
    } catch (e) {
      $('admPhotoMsg').innerHTML = `<div class="muted" style="color:#dc2626;margin-top:6px">${esc(e.message)}</div>`;
    }
  };
}

function sendEmpReportWa(empId, empName, empMobile, dateStr, inTime, outTime, status, lateMin) {
  const digits = String(empMobile || '').replace(/\D/g, '');
  const waNum = digits.length === 10 ? `91${digits}` : digits;
  const msg = `📋 *Daily Attendance Update — ${cachedOrgName}*\n\n👤 *${empName}* (${empId})\nDate: *${fmtDateIN(dateStr)}*\nIn Time: *${inTime ? fmtTimeIST(inTime) + ' IST' : '—'}*\nOut Time: *${outTime ? fmtTimeIST(outTime) + ' IST' : '—'}*\nStatus: *${status}*${Number(lateMin || 0) > 0 ? `\nLate By: *${lateMin} min*` : ''}\n\n_Powered by SoumyaInfotech | 9776016457_`;
  const url = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent(msg)}` : `https://wa.me/?text=${encodeURIComponent(msg)}`;
  window.open(url, '_blank');
}

function toIsoDateIST(val) {
  if (!val) return '';
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    }
  }
  return s.slice(0, 10);
}

function renderDateWiseAttendance(targetDate) {
  const list = cachedAdminAtt.filter((a) => toIsoDateIST(a.date) === targetDate);
  $('todayList').innerHTML = list.length
    ? list
        .map(
          (a) => `<div class="item">
            <strong>${esc(a.employee_id)} — ${esc(a.employee_name || '')}</strong>
            <div class="muted">${esc(fmtDateIN(a.date))} • In: ${esc(a.in_time ? fmtTimeIST(a.in_time) : '—')} | Out: ${esc(a.out_time ? fmtTimeIST(a.out_time) : '—')} • <b>${esc(a.status)}</b>${Number(a.late_minutes || 0) > 0 ? ` (${a.late_minutes}m late)` : ''}</div>
            <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">
              <button class="btn-ok" style="background:#16a34a;padding:6px 10px;font-size:11px;width:auto" onclick="sendEmpReportWa('${esc(a.employee_id)}','${esc(a.employee_name || '')}','${esc(a.employee_mobile || '')}','${esc(a.date)}','${esc(a.in_time || '')}','${esc(a.out_time || '')}','${esc(a.status)}',${Number(a.late_minutes || 0)})">💬 Send Report / Notification</button>
            </div>
          </div>`
        )
        .join('')
    : `<div class="muted">No attendance records on ${esc(fmtDateIN(targetDate))}.</div>`;
}

async function loadAll() {
  try {
    const [dash, att, lv, empsRes, zonesRes] = await Promise.all([
      api('/api/tenant/dashboard', { noCache: true }),
      api('/api/tenant/attendance', { noCache: true }),
      api('/api/tenant/leaves', { noCache: true }),
      api('/api/tenant/employees', { noCache: true }).catch(() => ({ employees: [] })),
      api('/api/tenant/zones', { noCache: true }).catch(() => ({ zones: [] })),
    ]);
    cachedAdminAtt = att.attendance || [];
    cachedOrgName = dash.tenant.orgName || '';
    const emps = empsRes.employees || [];
    const zones = zonesRes.zones || [];
    const activeZonesCount = zones.filter((z) => z.active === true || Number(z.active) === 1 || String(z.active) === 'true').length;
    const todayAbsent = cachedAdminAtt.filter((a) => toIsoDateIST(a.date) === dash.date && a.status === 'Absent').length;
    $('loginCard').classList.add('hidden');
    $('dashView').classList.remove('hidden');
    $('orgTitle').textContent = dash.tenant.orgName;
    $('adminMeta').textContent = `${dash.tenant.tenantCode} • ${dash.tenant.planName}`;

    $('statsRow').innerHTML = `
      <div class="stat"><b>${emps.length}</b><span class="muted">Staff</span></div>
      <div class="stat"><b>${dash.stats.presentToday}</b><span class="muted">Present</span></div>
      <div class="stat"><b>${todayAbsent}</b><span class="muted">Absent</span></div>
      <div class="stat"><b>${dash.stats.latePending}</b><span class="muted">Late Pend.</span></div>
      <div class="stat"><b>${dash.stats.leavePending}</b><span class="muted">Leaves</span></div>
      <div class="stat"><b>${activeZonesCount}/${zones.length}</b><span class="muted">GPS On</span></div>`;

    if ($('zoneToggleList')) {
      $('zoneToggleList').innerHTML = zones.length
        ? zones
            .map((z) => {
              const isAct = z.active === true || Number(z.active) === 1 || String(z.active) === 'true';
              const mapLink = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${z.latitude},${z.longitude}`)}`;
              return `<div class="item" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <div>
                  <strong>${esc(z.name)}</strong>
                  <div class="muted">${z.radius_meters}m range • ${isAct ? '<b style="color:#16a34a">Enabled</b>' : '<b style="color:#dc2626">Disabled</b>'} • <a href="${mapLink}" target="_blank" style="color:#0284c7">🗺️ Map</a></div>
                </div>
                <button class="${isAct ? 'btn-bad' : 'btn-ok'}" style="width:auto;padding:6px 10px;font-size:11px" onclick="toggleAdminZone(${z.id}, ${isAct ? 'false' : 'true'})">${isAct ? 'Disable' : 'Enable'}</button>
              </div>`;
            })
            .join('')
        : '<div class="muted">No GPS zones configured yet.</div>';
    }

    if ($('staffMonitorList')) {
      $('staffMonitorList').innerHTML = emps.length
        ? emps
            .map((e) => {
              const isAct = String(e.status).toLowerCase() === 'active';
              return `<div class="item">
                <div style="display:flex;align-items:center;gap:8px">
                  <img src="${esc(e.photo || './icon-192.png')}" alt="Photo" style="width:34px;height:34px;border-radius:999px;object-fit:cover;border:1px solid #cbd5e1;flex-shrink:0" />
                  <div style="min-width:0;flex:1">
                    <strong>${esc(e.employeeId)} — ${esc(e.name)}</strong>
                    <div class="muted">${esc(e.role)} • CL: ${e.usedCL}/${e.annualCL} • ${e.deviceBound ? 'Locked' : 'Unbound'} • ${isAct ? '<b style="color:#16a34a">Allowed</b>' : '<b style="color:#dc2626">Blocked</b>'}</div>
                  </div>
                </div>
                <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">
                  <button class="${isAct ? 'btn-bad' : 'btn-ok'}" style="width:auto;padding:5px 9px;font-size:11px" onclick="toggleStaffAccess('${esc(e.employeeId)}', ${isAct ? 'false' : 'true'})">${isAct ? 'Block' : 'Allow'}</button>
                  <button class="btn-ghost" style="width:auto;padding:5px 9px;font-size:11px" onclick="resetStaffDevice('${esc(e.employeeId)}')">Reset Device</button>
                </div>
              </div>`;
            })
            .join('')
        : '<div class="muted">No employees enrolled yet.</div>';
    }

    const late = att.attendance.filter((a) => a.late_approval === 'Pending');
    $('lateList').innerHTML = late.length
      ? late
          .map(
            (a) => `<div class="item">
              <strong>${esc(a.employee_id)} — ${esc(a.employee_name || '')}</strong>
              <div class="muted">${esc(fmtDateIN(a.date))} • In: ${esc(a.in_time ? fmtTimeIST(a.in_time) : '—')} (${a.late_minutes} min late)</div>
              <div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap">
                <button class="btn-ok" onclick="reviewLate('${esc(a.employee_id)}','${esc(a.date)}','Approved')">Approve</button>
                <button class="btn-bad" onclick="reviewLate('${esc(a.employee_id)}','${esc(a.date)}','Rejected')">Reject</button>
                <button class="btn-ok" style="background:#16a34a" onclick="sendLateWhatsApp('${esc(a.employee_id)}','${esc(a.employee_name || '')}','${esc(a.employee_mobile || '')}','${esc(a.date)}','${esc(a.in_time || '')}',${Number(a.late_minutes || 0)},'${esc(dash.tenant.orgName)}')">💬 WhatsApp Alert</button>
              </div>
            </div>`
          )
          .join('')
      : '<div class="muted">No pending late approvals.</div>';

    const pendingLeaves = lv.leaves.filter((l) => l.status === 'Pending');
    $('leaveList').innerHTML = pendingLeaves.length
      ? pendingLeaves
          .map(
            (l) => `<div class="item">
              <strong>${esc(l.employee_id)} — ${esc(l.employee_name || '')}</strong>
              <div class="muted">${esc(fmtDateIN(l.from_date))} to ${esc(fmtDateIN(l.to_date))} • ${esc(l.reason)}</div>
              <div style="display:flex;gap:8px;margin-top:6px">
                <button class="btn-ok" onclick="reviewLeave(${l.id},'Approved')">Approve</button>
                <button class="btn-bad" onclick="reviewLeave(${l.id},'Rejected')">Reject</button>
              </div>
            </div>`
          )
          .join('')
      : '<div class="muted">No pending leave requests.</div>';

    if ($('filterDate')) {
      if (!$('filterDate').value) $('filterDate').value = dash.date;
      renderDateWiseAttendance($('filterDate').value);
      $('filterDate').onchange = () => renderDateWiseAttendance($('filterDate').value);
    }
    if ($('todayDateBtn')) {
      $('todayDateBtn').onclick = () => {
        $('filterDate').value = dash.date;
        renderDateWiseAttendance(dash.date);
      };
    }
    if ($('sendDailyWaBtn')) {
      $('sendDailyWaBtn').onclick = () => {
        const d = $('filterDate').value || dash.date;
        const rows = cachedAdminAtt.filter((a) => toIsoDateIST(a.date) === d);
        const lines = rows.map((a) => `• ${a.employee_id} ${a.employee_name || ''}: In ${a.in_time ? fmtTimeIST(a.in_time) : '—'} | Out ${a.out_time ? fmtTimeIST(a.out_time) : '—'} | ${a.status}`).join('\n');
        const msg = `📋 *Daily Attendance Report — ${cachedOrgName}*\nDate: *${fmtDateIN(d)}*\nTotal: *${rows.length}*\n\n${lines || 'No records'}\n\n_Powered by SoumyaInfotech | 9776016457_`;
        window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
      };
    }
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      $('logoutBtn').click();
      $('loginMsg').innerHTML = `<div class="msg">${esc(e.message)}</div>`;
    }
  }
}

async function reviewLate(empId, date, decision) {
  await api('/api/tenant/attendance/review-late', {
    method: 'POST',
    body: JSON.stringify({ employeeId: empId, date, decision, note: 'Mobile Admin Review' }),
  });
  loadAll();
}

async function reviewLeave(id, status) {
  try {
    await api(`/api/tenant/leaves/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
    loadAll();
  } catch (e) {
    alert(e.message);
  }
}

async function toggleAdminZone(id, enable) {
  try {
    await api(`/api/tenant/zones/${id}/toggle`, {
      method: 'PUT',
      body: JSON.stringify({ active: enable }),
    });
    loadAll();
  } catch (e) {
    alert(e.message);
  }
}

async function toggleStaffAccess(empId, allow) {
  try {
    await api(`/api/tenant/employees/${encodeURIComponent(empId)}/access`, {
      method: 'PUT',
      body: JSON.stringify({ status: allow ? 'Active' : 'Inactive' }),
    });
    loadAll();
  } catch (e) {
    alert(e.message);
  }
}

async function resetStaffDevice(empId) {
  if (!confirm(`Reset bound mobile device for ${empId}?`)) return;
  try {
    await api(`/api/tenant/employees/${encodeURIComponent(empId)}/reset-device`, { method: 'POST' });
    alert(`Device reset for ${empId}.`);
    loadAll();
  } catch (e) {
    alert(e.message);
  }
}

if ('serviceWorker' in navigator) {
  let refreshingAdmSw = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshingAdmSw) return;
    refreshingAdmSw = true;
    window.location.reload();
  });
  navigator.serviceWorker
    .register('./sw.js?v=7')
    .then((reg) => reg.update().catch(() => {}))
    .catch(() => {});
}
let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if ($('installAppBtn')) {
    $('installAppBtn').textContent = '⬇️ Tap Here to Install App (1-Click)';
    $('installAppBtn').style.background = '#16a34a';
  }
});
if ($('installAppBtn')) {
  $('installAppBtn').onclick = async () => {
    if (!deferredInstallPrompt) {
      return alert('1-Click Install: Chrome/Edge address bar ke Install icon par click karein (ya Mobile menu ⋮ → Add to Home screen / Install app).');
    }
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
  };
}

// Auto-fill Org Code from Admin Monitor QR Code
try {
  const qOrg = new URLSearchParams(window.location.search).get('org');
  if (qOrg && $('orgCode')) $('orgCode').value = qOrg.trim().toUpperCase();
} catch {}

if (token) loadAll();
