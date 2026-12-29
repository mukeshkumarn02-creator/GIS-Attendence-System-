const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('gisAdminAppToken') || '';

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
        adminApp: true,
      }),
    });
    token = data.token;
    localStorage.setItem('gisAdminAppToken', token);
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

async function loadAll() {
  try {
    const [dash, att, lv] = await Promise.all([
      api('/api/tenant/dashboard'),
      api('/api/tenant/attendance'),
      api('/api/tenant/leaves'),
    ]);
    $('loginCard').classList.add('hidden');
    $('dashView').classList.remove('hidden');
    $('orgTitle').textContent = dash.tenant.orgName;
    $('adminMeta').textContent = `${dash.tenant.tenantCode} • ${dash.tenant.planName}`;

    $('statsRow').innerHTML = `
      <div class="stat"><b>${dash.stats.presentToday}</b><span class="muted">Present</span></div>
      <div class="stat"><b>${dash.stats.latePending}</b><span class="muted">Late Pend.</span></div>
      <div class="stat"><b>${dash.stats.leavePending}</b><span class="muted">Leaves</span></div>`;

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

    const today = att.attendance.filter((a) => a.date === dash.date);
    $('todayList').innerHTML = today.length
      ? today
          .map(
            (a) => `<div class="item">
              <strong>${esc(a.employee_id)} — ${esc(a.employee_name || '')}</strong>
              <div class="muted">In: ${esc(a.in_time ? fmtTimeIST(a.in_time) : '—')} | Out: ${esc(a.out_time ? fmtTimeIST(a.out_time) : '—')} • ${esc(a.status)}</div>
            </div>`
          )
          .join('')
      : '<div class="muted">No check-ins recorded today.</div>';
  } catch (e) {
    $('logoutBtn').click();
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

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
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

if (token) loadAll();
