const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('gisDevToken') || '';

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(path, { ...opts, headers });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401 && token) {
      logout();
    }
    throw new Error(data.message || data.error || 'Request failed');
  }
  return data;
}

function showMsg(el, text, isErr = false) {
  el.innerHTML = `<div class="msg ${isErr ? 'err' : 'ok'}">${esc(text)}</div>`;
}

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function fmtBytes(n) {
  const v = Number(n || 0);
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / (1024 * 1024)).toFixed(2)} MB`;
}

async function login() {
  try {
    const email = $('devEmail').value.trim();
    const password = $('devPassword').value;
    const data = await api('/api/dev/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    token = data.token;
    localStorage.setItem('gisDevToken', token);
    $('adminIdentity').textContent = `Signed in as ${data.admin.email}`;
    $('loginView').classList.add('hidden');
    $('appView').classList.remove('hidden');
    await loadAll();
  } catch (err) {
    showMsg($('loginMsg'), err.message, true);
  }
}

function logout() {
  token = '';
  localStorage.removeItem('gisDevToken');
  $('appView').classList.add('hidden');
  $('loginView').classList.remove('hidden');
}

async function loadAll() {
  try {
    const [ov, tRes, pRes, aRes] = await Promise.all([
      api('/api/dev/overview'),
      api('/api/dev/tenants'),
      api('/api/dev/payments'),
      api('/api/dev/audit'),
    ]);
    renderOverview(ov.summary);
    renderTenants(tRes.tenants);
    renderPayments(pRes.payments);
    renderAudit(aRes.logs);
  } catch (err) {
    console.error(err);
  }
}

function renderOverview(s) {
  const items = [
    ['Total Organizations', s.totalTenants, '#93c5fd'],
    ['Active 7-Day Trials', s.activeTrials, '#fcd34d'],
    ['Expired Trials', s.expiredTrials, '#fca5a5'],
    ['Paid Tenants', s.paidTenants, '#86efac'],
    ['Suspended', s.suspendedTenants, '#f87171'],
    ['Total Revenue', `₹${Number(s.totalRevenueInr || 0).toLocaleString('en-IN')}`, '#c084fc'],
  ];
  $('statsGrid').innerHTML = items
    .map(([k, v, c]) => `<div class="stat"><div class="k">${esc(k)}</div><div class="v" style="color:${c}">${esc(v)}</div></div>`)
    .join('');
}

function renderTenants(list) {
  if (!list.length) {
    $('tenantsBody').innerHTML = `<tr><td colspan="6" class="muted" style="text-align:center;padding:28px">No organizations registered yet. Register one from <a href="/pc-admin/" style="color:#93c5fd">PC Admin</a>.</td></tr>`;
    return;
  }
  $('tenantsBody').innerHTML = list
    .map((t) => {
      const statusBadge =
        t.status !== 'active'
          ? `<span class="badge b-bad">Suspended</span>`
          : t.expired
            ? `<span class="badge b-bad">Expired</span>`
            : t.plan === 'trial'
              ? `<span class="badge b-warn">Trial Active</span>`
              : `<span class="badge b-ok">Paid Active</span>`;

      const planBadge = t.plan === 'trial' ? 'b-warn' : 'b-pri';
      return `<tr>
        <td>
          <strong>${esc(t.orgName)}</strong> <span class="badge b-pri">${esc(t.orgType || 'School')}</span><br/>
          <span class="muted">Code: <code>${esc(t.tenantCode)}</code></span><br/>
          <span class="muted">Key: <code>${esc(t.activationCode)}</code></span>
        </td>
        <td>
          ${esc(t.ownerName)}<br/>
          <span class="muted">${esc(t.ownerEmail)}</span><br/>
          <span class="muted">${esc(t.ownerMobile || '—')}</span>
        </td>
        <td>
          <code>${esc(t.dbFilename)}</code><br/>
          <span class="muted">${fmtBytes(t.dbStats?.fileSizeBytes)} • ${t.dbStats?.employeeCount || 0} staff • ${t.dbStats?.attendanceCount || 0} logs</span><br/>
          ${
            t.gsheetUrl
              ? `<a href="${esc(t.gsheetUrl)}" target="_blank" style="color:#86efac;font-size:12px">Google Sheet: Synced ↗</a>`
              : `<span class="muted" style="font-size:12px">Google Sheet: ${esc(t.gsheetStatus || 'not_configured')}</span>`
          }
        </td>
        <td>
          <span class="badge ${planBadge}">${esc(t.planName)}</span><br/>
          <span class="muted">${t.remainingDays ?? '—'} day(s) left</span><br/>
          <span class="muted">Max ${t.features.maxEmployees} emp / ${t.features.maxGeofenceZones} GPS</span>
        </td>
        <td>${statusBadge}</td>
        <td>
          <div class="actions">
            <button class="btn-ok btn-sm" onclick="openUpgrade('${esc(t.tenantCode)}')">Upgrade Paid</button>
            <button class="btn-warn btn-sm" onclick="extendTrial('${esc(t.tenantCode)}', 7)">+7d Trial</button>
            <button class="btn-ghost btn-sm" onclick="openZones('${esc(t.tenantCode)}', '${esc(t.orgName)}')">GPS Location</button>
            <button class="btn-ghost btn-sm" onclick='openFeatures(${JSON.stringify(t).replace(/'/g, '&#39;')})'>Features</button>
            <button class="btn-ghost btn-sm" onclick="downloadDb('${esc(t.tenantCode)}')">DB Backup</button>
            <button class="btn-ghost btn-sm" onclick="syncTenantSheet('${esc(t.tenantCode)}')">Sync Sheet</button>
            <button class="btn-ghost btn-sm" onclick="openNotice('${esc(t.tenantCode)}')">Notice</button>
            ${
              t.status === 'active'
                ? `<button class="btn-bad btn-sm" onclick="toggleStatus('${esc(t.tenantCode)}','suspended')">Suspend</button>`
                : `<button class="btn-ok btn-sm" onclick="toggleStatus('${esc(t.tenantCode)}','active')">Activate</button>`
            }
          </div>
        </td>
      </tr>`;
    })
    .join('');
}

function renderPayments(list) {
  $('paymentsBody').innerHTML = list.length
    ? list
        .map(
          (p) => `<tr>
            <td>${fmtDate(p.created_at)}</td>
            <td><code>${esc(p.tenant_code)}</code></td>
            <td><span class="badge b-pri">${esc(p.plan)}</span></td>
            <td><strong>₹${Number(p.amount_inr || 0).toLocaleString('en-IN')}</strong></td>
            <td>${esc(p.period_days)}</td>
            <td><code>${esc(p.payment_ref)}</code></td>
            <td class="muted">${esc(p.notes)}</td>
          </tr>`
        )
        .join('')
    : `<tr><td colspan="7" class="muted" style="text-align:center;padding:24px">No payments recorded yet.</td></tr>`;
}

function renderAudit(list) {
  $('auditBody').innerHTML = list.length
    ? list
        .map(
          (a) => `<tr>
            <td class="muted">${fmtDate(a.created_at)}</td>
            <td>${esc(a.actor)}</td>
            <td><code>${esc(a.action)}</code></td>
            <td>${esc(a.target)}</td>
            <td class="muted">${esc(a.details)}</td>
          </tr>`
        )
        .join('')
    : `<tr><td colspan="5" class="muted" style="text-align:center;padding:24px">No audit logs yet.</td></tr>`;
}

function closeModal() {
  $('modalBg').classList.add('hidden');
}

function openUpgrade(code) {
  $('modalContent').innerHTML = `
    <h3>💳 Upgrade Tenant: ${esc(code)}</h3>
    <p class="muted">Upgrading unlocks full features immediately and records the payment.</p>
    <label>Select Paid Plan</label>
    <select id="upPlan">
      <option value="pro">Pro Paid Plan (200 emp, 10 GPS zones, All Features) — ₹4,999/yr</option>
      <option value="enterprise">Enterprise Unlimited (10,000 emp, 100 GPS zones) — ₹14,999/yr</option>
    </select>
    <label>Validity (Days)</label>
    <input id="upDays" type="number" value="365" min="1" />
    <label>Amount Received (INR)</label>
    <input id="upAmount" type="number" value="4999" min="0" />
    <label>Payment Reference / UPI / Invoice ID</label>
    <input id="upRef" placeholder="UPI-123456 / INV-001" />
    <label>Notes</label>
    <input id="upNotes" value="Full paid upgrade activated" />
    <div id="upMsg"></div>
    <div class="row-end">
      <button class="btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn-ok" id="upConfirm">Activate Paid Plan</button>
    </div>`;
  $('modalBg').classList.remove('hidden');
  $('upPlan').onchange = () => {
    $('upAmount').value = $('upPlan').value === 'enterprise' ? 14999 : 4999;
  };
  $('upConfirm').onclick = async () => {
    try {
      await api(`/api/dev/tenants/${encodeURIComponent(code)}/upgrade`, {
        method: 'POST',
        body: JSON.stringify({
          plan: $('upPlan').value,
          periodDays: Number($('upDays').value),
          amountInr: Number($('upAmount').value),
          paymentRef: $('upRef').value.trim(),
          notes: $('upNotes').value.trim(),
        }),
      });
      closeModal();
      await loadAll();
    } catch (e) {
      showMsg($('upMsg'), e.message, true);
    }
  };
}

async function openZones(code, orgName) {
  const data = await api(`/api/dev/tenants/${encodeURIComponent(code)}/zones`);
  const zones = data.zones || [];
  const rowsHtml = zones.length
    ? zones
        .map(
          (z) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px;border:1px solid #334155;border-radius:8px;margin-bottom:6px;gap:8px">
            <div style="font-size:12px">
              <strong>${esc(z.name)}</strong><br/>
              <span class="muted">${z.latitude}, ${z.longitude} • Range: ${z.radius_meters}m • Max Acc: ${z.max_accuracy_meters}m</span>
            </div>
            <button class="btn-bad btn-sm" onclick="deleteDevZone('${esc(code)}', '${esc(orgName)}', ${z.id})">Delete</button>
          </div>`
        )
        .join('')
    : `<div class="muted" style="font-size:12px;margin-bottom:10px">No GPS location set yet. Add one below.</div>`;

  $('modalContent').innerHTML = `
    <h3>📍 Set GPS Location &amp; Range: ${esc(orgName)}</h3>
    <p class="muted">Code: <code>${esc(code)}</code> — Location is optional at registration; you can set or update it here.</p>
    <div style="max-height:150px;overflow:auto;margin-bottom:10px">${rowsHtml}</div>
    <label>Zone / Campus Name</label>
    <input id="dzName" value="${esc(orgName)} Main Campus" />
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <div><label>Latitude</label><input id="dzLat" type="number" step="any" placeholder="22.0797" /></div>
      <div><label>Longitude</label><input id="dzLng" type="number" step="any" placeholder="82.1409" /></div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <div><label>Range (Meters)</label><input id="dzRad" type="number" min="10" value="100" /></div>
      <div><label>Max GPS Accuracy (Meters)</label><input id="dzAcc" type="number" min="10" value="100" /></div>
    </div>
    <div id="dzMsg"></div>
    <div class="row-end">
      <button class="btn-ghost" type="button" id="dzUseGps">Use My GPS</button>
      <button class="btn-ghost" type="button" onclick="closeModal()">Close</button>
      <button class="btn-ok" type="button" id="dzSave">Save Location</button>
    </div>`;
  $('modalBg').classList.remove('hidden');

  $('dzUseGps').onclick = () => {
    if (!navigator.geolocation) return showMsg($('dzMsg'), 'Geolocation not supported.', true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        $('dzLat').value = pos.coords.latitude.toFixed(6);
        $('dzLng').value = pos.coords.longitude.toFixed(6);
        showMsg($('dzMsg'), `Captured GPS (~${Math.round(pos.coords.accuracy)}m accuracy).`);
      },
      (err) => showMsg($('dzMsg'), err.message, true),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  $('dzSave').onclick = async () => {
    try {
      await api(`/api/dev/tenants/${encodeURIComponent(code)}/zones`, {
        method: 'POST',
        body: JSON.stringify({
          name: $('dzName').value.trim(),
          latitude: Number($('dzLat').value),
          longitude: Number($('dzLng').value),
          radiusMeters: Number($('dzRad').value),
          maxAccuracyMeters: Number($('dzAcc').value),
        }),
      });
      await openZones(code, orgName);
      await loadAll();
    } catch (e) {
      showMsg($('dzMsg'), e.message, true);
    }
  };
}

async function deleteDevZone(code, orgName, zoneId) {
  await api(`/api/dev/tenants/${encodeURIComponent(code)}/zones/${zoneId}`, { method: 'DELETE' });
  await openZones(code, orgName);
  await loadAll();
}

function openFeatures(t) {
  const f = t.features || {};
  const boolKeys = [
    ['selfieVerification', 'Selfie Verification'],
    ['leaveManagement', 'Leave Management'],
    ['excelExport', 'Excel / CSV Export'],
    ['multiAdmin', 'Multi-Admin Access'],
    ['apiBackup', 'DB Backup Download'],
    ['customBranding', 'Custom Branding'],
    ['deviceLock', 'Device Lock'],
    ['lateApproval', 'Late Approval'],
  ];
  $('modalContent').innerHTML = `
    <h3>⚙️ Feature Flags: ${esc(t.tenantCode)}</h3>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <div><label>Max Employees</label><input id="fMaxEmp" type="number" value="${Number(f.maxEmployees || 10)}" /></div>
      <div><label>Max GPS Zones</label><input id="fMaxZones" type="number" value="${Number(f.maxGeofenceZones || 1)}" /></div>
    </div>
    <div class="check-grid">
      ${boolKeys
        .map(
          ([k, label]) =>
            `<label class="check-item"><input type="checkbox" data-fkey="${k}" ${f[k] ? 'checked' : ''} /> ${esc(label)}</label>`
        )
        .join('')}
    </div>
    <div id="fMsg"></div>
    <div class="row-end">
      <button class="btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn-pri" id="fSave">Save Feature Overrides</button>
    </div>`;
  $('modalBg').classList.remove('hidden');
  $('fSave').onclick = async () => {
    try {
      const features = {
        maxEmployees: Number($('fMaxEmp').value),
        maxGeofenceZones: Number($('fMaxZones').value),
      };
      $('modalContent').querySelectorAll('[data-fkey]').forEach((cb) => {
        features[cb.dataset.fkey] = cb.checked;
      });
      await api(`/api/dev/tenants/${encodeURIComponent(t.tenantCode)}/features`, {
        method: 'PUT',
        body: JSON.stringify({ features }),
      });
      closeModal();
      await loadAll();
    } catch (e) {
      showMsg($('fMsg'), e.message, true);
    }
  };
}

function openNotice(code) {
  $('modalContent').innerHTML = `
    <h3>📢 Push Notice: ${esc(code)}</h3>
    <label>Title</label>
    <input id="nTitle" placeholder="Subscription Reminder" />
    <label>Message</label>
    <textarea id="nBody" rows="3" placeholder="Enter message shown in tenant PC/mobile apps"></textarea>
    <div class="row-end">
      <button class="btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn-pri" id="nSend">Send Notice</button>
    </div>`;
  $('modalBg').classList.remove('hidden');
  $('nSend').onclick = async () => {
    await api(`/api/dev/tenants/${encodeURIComponent(code)}/notice`, {
      method: 'POST',
      body: JSON.stringify({ title: $('nTitle').value.trim(), message: $('nBody').value.trim() }),
    });
    closeModal();
    await loadAll();
  };
}

async function extendTrial(code, days) {
  if (!confirm(`Extend trial for ${code} by ${days} days?`)) return;
  await api(`/api/dev/tenants/${encodeURIComponent(code)}/extend-trial`, {
    method: 'POST',
    body: JSON.stringify({ days }),
  });
  await loadAll();
}

async function toggleStatus(code, status) {
  let lockMessage = '';
  if (status === 'suspended') {
    lockMessage = prompt('Enter suspension / lock message:', 'Account suspended. Contact Developer Support.') || '';
  }
  await api(`/api/dev/tenants/${encodeURIComponent(code)}/status`, {
    method: 'POST',
    body: JSON.stringify({ status, lockMessage }),
  });
  await loadAll();
}

async function downloadDb(code) {
  const res = await fetch(`/api/dev/tenants/${encodeURIComponent(code)}/backup`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return alert('Could not download backup.');
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${code}.sqlite`;
  a.click();
}

async function syncTenantSheet(code) {
  const data = await api(`/api/dev/tenants/${encodeURIComponent(code)}/google-sheet/sync`, {
    method: 'POST',
  });
  if (data.result?.ok) {
    alert(`Google Sheet synced: ${data.result.sheetName}`);
  } else {
    alert(data.result?.message || data.result?.error || 'Google Sheet sync not configured.');
  }
  await loadAll();
}

document.querySelectorAll('.tab').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
    btn.classList.add('active');
    ['tenants', 'payments', 'audit'].forEach((t) => {
      $(`tab-${t}`).classList.toggle('hidden', t !== btn.dataset.tab);
    });
  };
});

$('loginBtn').onclick = login;
$('logoutBtn').onclick = logout;
$('refreshBtn').onclick = loadAll;
$('modalBg').onclick = (e) => {
  if (e.target === $('modalBg')) closeModal();
};

if (token) {
  $('loginView').classList.add('hidden');
  $('appView').classList.remove('hidden');
  loadAll();
}
