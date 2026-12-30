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

function toIsoDateIST(val) {
  if (!val) return '';
  const s = String(val).trim();
  const mIso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (mIso) return s;
  const mIn = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (mIn) return `${mIn[3]}-${mIn[2]}-${mIn[1]}`;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(d);
    }
  }
  return s.slice(0, 10);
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

function showCenterPopup(text, isErr = false) {
  let pop = $('gisCenterPopup');
  if (!pop) {
    pop = document.createElement('div');
    pop.id = 'gisCenterPopup';
    pop.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:18px;';
    document.body.appendChild(pop);
  }
  const color = isErr ? '#dc2626' : '#16a34a';
  const bg = isErr ? '#fee2e2' : '#dcfce7';
  const icon = isErr ? '❌' : '✅';
  const heading = isErr ? 'Action Failed' : 'Success';
  pop.innerHTML = `<div style="background:#fff;color:#0f172a;border-radius:16px;padding:24px 26px;width:min(400px,100%);text-align:center;box-shadow:0 24px 60px rgba(0,0,0,.35);border-top:5px solid ${color}">
    <div style="width:52px;height:52px;margin:0 auto 10px;border-radius:999px;background:${bg};display:flex;align-items:center;justify-content:center;font-size:26px">${icon}</div>
    <h3 style="margin:0 0 8px;font-size:18px;color:${color}">${heading}</h3>
    <div style="font-size:13px;line-height:1.5;color:#334155;margin-bottom:18px;word-break:break-word">${esc(text)}</div>
    <button id="gisCenterPopupOk" class="${isErr ? 'btn-bad' : 'btn-ok'}" type="button" style="min-width:110px">OK</button>
  </div>`;
  pop.style.display = 'flex';
  const close = () => { pop.style.display = 'none'; };
  $('gisCenterPopupOk').onclick = close;
  pop.onclick = (e) => { if (e.target === pop) close(); };
  $('gisCenterPopupOk').focus();
}

function showMsg(el, text, isErr = false, popup = true) {
  if (el) el.innerHTML = `<div class="msg ${isErr ? 'err' : 'ok'}">${esc(text)}</div>`;
  if (popup && text && !/^(Preparing|Syncing)/i.test(String(text).trim())) {
    showCenterPopup(text, isErr);
  }
}

function setBusyBanner(text) {
  let el = $('gisBusyToast');
  if (!text) {
    if (el) el.style.display = 'none';
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = 'gisBusyToast';
    el.style.cssText = 'position:fixed;top:16px;right:16px;z-index:100001;background:#0f172a;color:#fff;padding:10px 16px;border-radius:10px;font-size:13px;font-weight:700;box-shadow:0 12px 30px rgba(0,0,0,.35);border-left:4px solid #38bdf8;';
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.style.display = 'block';
}

async function api(path, opts = {}) {
  const isWrite = String(opts.method || 'GET').toUpperCase() !== 'GET';
  if (isWrite) setBusyBanner('⏳ Processing request... Please wait.');
  try {
    return await window.gisApi(path, opts, token);
  } catch (err) {
    if (err.status === 401 && token) logout();
    throw err;
  } finally {
    if (isWrite) setBusyBanner('');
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
if ($('logoutTopBtn')) $('logoutTopBtn').onclick = logout;

function applyMenuLayout(mode) {
  const layout = $('appView');
  if (!layout) return;
  const chosen = mode === 'horizontal' ? 'horizontal' : 'sidebar';
  layout.classList.toggle('mode-sidebar', chosen === 'sidebar');
  layout.classList.toggle('mode-horizontal', chosen === 'horizontal');
  localStorage.setItem('gisMenuLayout', chosen);
}

function applyTheme(mode) {
  const isDark = mode === 'dark';
  document.body.classList.toggle('theme-dark', isDark);
  localStorage.setItem('gisTheme', isDark ? 'dark' : 'light');
  if ($('themeSwitchSideBtn')) {
    $('themeSwitchSideBtn').textContent = isDark ? '☀️ Light Theme' : '🌙 Dark Theme';
  }
  if ($('themeSwitchTopBtn')) {
    $('themeSwitchTopBtn').textContent = isDark ? '☀️ Light' : '🌙 Dark';
  }
}

applyTheme(localStorage.getItem('gisTheme') || 'light');
if ($('themeSwitchSideBtn')) {
  $('themeSwitchSideBtn').onclick = () =>
    applyTheme(document.body.classList.contains('theme-dark') ? 'light' : 'dark');
}
if ($('themeSwitchTopBtn')) {
  $('themeSwitchTopBtn').onclick = () =>
    applyTheme(document.body.classList.contains('theme-dark') ? 'light' : 'dark');
}

applyMenuLayout(localStorage.getItem('gisMenuLayout') || 'sidebar');
if ($('menuSwitchSideBtn')) {
  $('menuSwitchSideBtn').onclick = () => applyMenuLayout('horizontal');
}
if ($('menuSwitchTopBtn')) {
  $('menuSwitchTopBtn').onclick = () => applyMenuLayout('sidebar');
}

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
    if (view === 'att-report') loadAttendanceReport();
    if (view === 'leaves') loadLeaves();
    if (view === 'mobile-apps') renderBanners();
    if (view === 'settings') loadSettings();
    if (view === 'plan') renderPlan();
  };
});

function hasFeature(key) {
  const f = (tenant && tenant.features) || {};
  return f[key] !== false;
}

function applyFeatureFlags() {
  if (!tenant) return;
  const menuMap = {
    employees: 'menuEmployees',
    zones: 'menuZones',
    attendance: 'menuAttendance',
    'att-report': 'menuAttReport',
    leaves: 'menuLeaves',
    settings: 'menuSettings',
    plan: 'menuPlan',
  };
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const view = btn.dataset.view;
    if (menuMap[view]) {
      btn.classList.toggle('hidden', !hasFeature(menuMap[view]));
    }
  });
  const toggleId = (id, flag) => {
    const el = $(id);
    if (el) el.classList.toggle('hidden', !hasFeature(flag));
  };
  toggleId('arPrintBtn', 'printReport');
  toggleId('arCsvBtn', 'excelExport');
  toggleId('arWaBtn', 'whatsappAlerts');
  toggleId('lrExportCsvBtn', 'excelExport');
  toggleId('exportCsvBtn', 'excelExport');
  toggleId('downloadDbBtn', 'apiBackup');
  toggleId('empBulkCard', 'employeeBulkUpload');
  toggleId('empExportExcelBtn', 'excelExport');
}

function renderBanners() {
  if (!tenant) return;
  $('sideOrgName').textContent = tenant.orgName;
  $('sideOrgCode').textContent = `${tenant.orgType || 'School'} • Code: ${tenant.tenantCode}`;
  $('infoCode').textContent = tenant.tenantCode;
  $('infoDb').textContent = tenant.dbFilename;
  $('infoAct').textContent = tenant.activationCode;
  const adminAppUrl = new URL(`../admin-app/?org=${encodeURIComponent(tenant.tenantCode)}`, window.location.href).href;
  const empAppUrl = new URL(`../employee-app/?org=${encodeURIComponent(tenant.tenantCode)}`, window.location.href).href;
  if ($('dashAdminQr')) {
    $('dashAdminQr').src = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&margin=6&data=${encodeURIComponent(adminAppUrl)}`;
  }
  if ($('dashEmpQr')) {
    $('dashEmpQr').src = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&margin=6&data=${encodeURIComponent(empAppUrl)}`;
  }
  if ($('shareAdminQrBtn')) {
    $('shareAdminQrBtn').onclick = () => openWhatsApp('', `🛡️ *Admin Mobile Monitor App*\nOrg: *${tenant.orgName}*\nOrg Code: *${tenant.tenantCode}*\n\nOpen & Install: ${adminAppUrl}\n\n_Control daily In/Out, date-wise reports, late & leave approvals on mobile._`);
  }
  if ($('shareEmpQrBtn')) {
    $('shareEmpQrBtn').onclick = () => openWhatsApp('', `📍 *Employee GPS Attendance App*\nOrg: *${tenant.orgName}*\nOrg Code: *${tenant.tenantCode}*\n\nOpen & Install: ${empAppUrl}`);
  }
  renderGoogleSheetBox();
  applyFeatureFlags();
  if (typeof applyCustomBranding === 'function') applyCustomBranding();

  const nb = $('noticeBanner');
  if (tenant.noticeMessage) {
    nb.classList.remove('hidden');
    let parsed = null;
    try {
      const tmp = JSON.parse(tenant.noticeMessage);
      if (tmp && tmp.__gisNotice) parsed = tmp;
    } catch {}
    if (parsed) {
      const upiId = parsed.upiId || '9776016457@ybl';
      const amt = Number(parsed.amountInr || 0);
      const upiLink = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent('SoumyaInfotech')}${amt > 0 ? `&am=${encodeURIComponent(amt)}` : ''}&cu=INR&tn=${encodeURIComponent(tenant.noticeTitle || 'Maintenance')}`;
      const qrImg = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&margin=6&data=${encodeURIComponent(upiLink)}`;
      const waProof = `https://wa.me/919776016457?text=${encodeURIComponent(`Payment Screenshot / Inquiry\nOrg: ${tenant.orgName} (${tenant.tenantCode})\nFor: ${tenant.noticeTitle || 'Maintenance / Space Cost'}${amt > 0 ? `\nAmount: Rs.${amt}` : ''}`)}`;
      nb.style.borderColor = parsed.type === 'maintenance' ? '#f59e0b' : '#93c5fd';
      nb.style.background = parsed.type === 'maintenance' ? '#fffbeb' : '#dbeafe';
      nb.style.color = '#0f172a';
      nb.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;width:100%;flex-wrap:wrap">
        <div style="flex:1;min-width:240px">
          <div style="font-size:15px;font-weight:800;margin-bottom:4px">📢 ${esc(tenant.noticeTitle || 'Notification')}${amt > 0 ? ` <span class="badge b-warn" style="font-size:13px">₹${amt.toLocaleString('en-IN')}</span>` : ''}</div>
          <div style="font-size:13px;line-height:1.5;color:#1e293b">${esc(parsed.message || '')}</div>
          <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            ${parsed.showQr ? `<span style="font-size:12px;font-weight:700">UPI: <code>${esc(upiId)}</code></span>
              <a href="${upiLink}"><button class="btn-pri btn-sm" type="button">Pay via UPI App</button></a>
              <button class="btn-ghost btn-sm" type="button" onclick="navigator.clipboard?.writeText('${esc(upiId)}');alert('UPI ID copied: ${esc(upiId)}')">Copy UPI</button>` : ''}
            <a href="${waProof}" target="_blank"><button class="btn-ok btn-sm" type="button">💬 Send Screenshot (WhatsApp)</button></a>
          </div>
        </div>
        ${parsed.showQr ? `<div style="background:#fff;border:1px solid #cbd5e1;border-radius:10px;padding:6px;text-align:center">
          <img src="${qrImg}" alt="UPI QR ${esc(upiId)}" style="display:block;width:120px;height:120px" />
          <div style="font-size:10px;font-weight:700;color:#0f172a;margin-top:2px">${amt > 0 ? `₹${amt}` : 'Scan to Pay'}</div>
        </div>` : ''}
      </div>`;

      // Mandatory in-app notification banner & unclosable popup (no browser Allow/Block prompt!)

      // Unclosable Full-Screen Payment Lock Popup (until UTR verified + Developer Unlock Code entered)
      const unlockedKey = `gisUnlocked:${parsed.sentAt || parsed.unlockCode || ''}`;
      const existingOverlay = $('gisPayLockOverlay');
      if (parsed.lockPopup && localStorage.getItem(unlockedKey) !== 'true') {
        if (!existingOverlay) {
          const ov = document.createElement('div');
          ov.id = 'gisPayLockOverlay';
          ov.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,.92);display:flex;align-items:center;justify-content:center;padding:18px;overflow-y:auto;';
          const prevUtr = localStorage.getItem(`gisSubmittedUtr:${unlockedKey}`) || '';
          ov.innerHTML = `<div style="background:#fff;color:#0f172a;border-radius:18px;padding:24px;width:min(540px,100%);box-shadow:0 24px 60px rgba(0,0,0,.5);border:3px solid #f59e0b">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
              <h2 style="margin:0;font-size:19px;color:#0f172a">🔒 ${esc(tenant.noticeTitle || 'Payment Required')}</h2>
              ${amt > 0 ? `<span style="background:#fef3c7;color:#92400e;border:1px solid #f59e0b;padding:4px 12px;border-radius:999px;font-size:15px;font-weight:800">₹${amt.toLocaleString('en-IN')}</span>` : ''}
            </div>
            <p style="margin:10px 0 12px;font-size:13px;line-height:1.5;color:#334155">${esc(parsed.message || '')}</p>
            <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;padding:12px;margin-bottom:14px">
              <div style="background:#fff;border:1px solid #cbd5e1;border-radius:10px;padding:6px">
                <img src="${qrImg}" alt="UPI QR" style="display:block;width:140px;height:140px" />
              </div>
              <div style="flex:1;min-width:180px;font-size:13px;line-height:1.7">
                <div><strong>UPI ID:</strong> <code>${esc(upiId)}</code></div>
                <div><strong>Amount:</strong> ₹${amt.toLocaleString('en-IN')}</div>
                <div><strong>Org:</strong> ${esc(tenant.orgName)} (${esc(tenant.tenantCode)})</div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
                  <a href="${upiLink}"><button class="btn-pri btn-sm" type="button">Pay via UPI App</button></a>
                  <button class="btn-ghost btn-sm" type="button" onclick="navigator.clipboard?.writeText('${esc(upiId)}');alert('UPI ID copied: ${esc(upiId)}')">Copy UPI</button>
                </div>
              </div>
            </div>
            <div style="border-top:1px solid #e2e8f0;padding-top:12px;margin-bottom:12px">
              <label style="margin:0 0 4px">Step 1: Enter Payment UTR / Transaction ID</label>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <input id="lockUtrInput" placeholder="e.g. 436289123456" value="${esc(prevUtr)}" style="flex:1;min-width:180px" />
                <button id="lockSubmitUtrBtn" class="btn-ok" type="button">Submit UTR &amp; WhatsApp Developer</button>
              </div>
              <div id="lockUtrStatus" style="margin-top:8px">${prevUtr ? `<div class="msg ok">⏳ <strong>UTR Submitted (${esc(prevUtr)})!</strong> Wait for a few hours for activation (<strong>within 24 Hours</strong>). Developer will verify and send your Unlock Code on WhatsApp.</div>` : ''}</div>
            </div>
            <div style="border-top:1px solid #e2e8f0;padding-top:12px">
              <label style="margin:0 0 4px">Step 2: Enter Unlock Code (Received from Developer)</label>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <input id="lockUnlockInput" placeholder="e.g. PAY-XXXXXX" style="flex:1;min-width:180px;text-transform:uppercase;font-weight:700" />
                <button id="lockUnlockBtn" class="btn-pri" type="button">🔓 Verify &amp; Unlock Software</button>
              </div>
              <div id="lockUnlockMsg"></div>
            </div>
            <div style="margin-top:14px;padding-top:8px;border-top:1px solid #cbd5e1;text-align:center;font-size:10px;color:#64748b">Powered by SoumyaInfotech | Support: 9776016457 | www.stardot.co.in</div>
          </div>`;
          document.body.appendChild(ov);

          $('lockSubmitUtrBtn').onclick = async () => {
            const utr = $('lockUtrInput').value.trim();
            if (utr.length < 4) {
              $('lockUtrStatus').innerHTML = `<div class="msg err">Please enter a valid UTR / Transaction ID.</div>`;
              return;
            }
            localStorage.setItem(`gisSubmittedUtr:${unlockedKey}`, utr);
            $('lockUtrStatus').innerHTML = `<div class="msg ok">⏳ <strong>UTR Submitted (${esc(utr)})!</strong> Please <strong>wait for a few hours for activation (Maximum 24 Hours)</strong>. Developer will verify your payment and send the Unlock Code on WhatsApp.</div>`;

            // Save UTR + Unlock Code directly to Developer Admin (hidden from customer!)
            api('/api/tenant/payment/submit-utr', {
              method: 'POST',
              body: JSON.stringify({
                utr,
                amountInr: amt,
                title: tenant.noticeTitle || 'Maintenance / Space Cost',
                unlockCode: parsed.unlockCode || '',
              }),
            }).catch(() => {});

            // Obfuscated verification key (customer cannot read the actual Unlock Code)
            const hiddenKey = parsed.unlockCode
              ? btoa(String(parsed.unlockCode)).split('').reverse().join('')
              : '';
            const waText = `💰 *Maintenance / Space Cost Payment Submitted*\n\nOrg: *${tenant.orgName}*\nOrg Code: *${tenant.tenantCode}*\nAmount: *₹${amt}*\nUTR No: *${utr}*${hiddenKey ? `\nDev Verify Key: \`${hiddenKey}\`` : ''}\n\nPlease verify payment in Developer Admin and send the Unlock Code.`;
            window.open(`https://wa.me/919776016457?text=${encodeURIComponent(waText)}`, '_blank');
          };

          $('lockUnlockBtn').onclick = () => {
            const entered = $('lockUnlockInput').value.trim().toUpperCase();
            const expected = String(parsed.unlockCode || '').trim().toUpperCase();
            if (!entered || (expected && entered !== expected)) {
              $('lockUnlockMsg').innerHTML = `<div class="msg err">❌ Invalid Unlock Code. Please check the code sent by Developer.</div>`;
              return;
            }
            localStorage.setItem(unlockedKey, 'true');
            ov.remove();
            nb.classList.add('hidden');
            alert('✅ Software unlocked! Thank you for your payment.');
          };
        }
      } else if (existingOverlay) {
        existingOverlay.remove();
      }
      if (localStorage.getItem(unlockedKey) === 'true') {
        nb.classList.add('hidden');
      }
    } else {
      nb.innerHTML = `<div><strong>📢 ${esc(tenant.noticeTitle || 'Notice')}:</strong> ${esc(tenant.noticeMessage)}</div>`;
    }
  } else {
    nb.classList.add('hidden');
    const oldOverlay = $('gisPayLockOverlay');
    if (oldOverlay) oldOverlay.remove();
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
  if (!tenant || !$('gsName')) return;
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

if ($('dashSyncSheetBtn')) $('dashSyncSheetBtn').onclick = () => triggerGoogleSheetSync($('dashGsMsg'));
if ($('syncGsheetOnlyBtn')) $('syncGsheetOnlyBtn').onclick = () => triggerGoogleSheetSync($('gsSetMsg'));
if ($('saveGsheetBtn')) {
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
}

async function loadCloudBranding() {
  try {
    const res = await api('/api/tenant/branding');
    const b = res.branding || {};
    if (b.brandName) localStorage.setItem('gisBrandName', b.brandName);
    if (b.brandColor) localStorage.setItem('gisBrandColor', b.brandColor);
    if (b.brandLogo) {
      localStorage.setItem('gisBrandIcon192', b.brandLogo);
      localStorage.setItem('gisBrandIcon512', b.brandLogo);
    }
    applyCustomBranding();
  } catch {}
}

function drawDashBarChart(canvas, daysData) {
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 420;
  const h = 190;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const c = canvas.getContext('2d');
  c.scale(dpr, dpr);
  c.clearRect(0, 0, w, h);

  const padL = 28, padR = 12, padT = 18, padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxVal = Math.max(1, ...daysData.map((d) => d.present + d.late + d.absent));

  // Grid lines
  c.strokeStyle = '#e2e8f0';
  c.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4;
    c.beginPath(); c.moveTo(padL, y); c.lineTo(w - padR, y); c.stroke();
  }

  const slot = plotW / Math.max(1, daysData.length);
  const bw = Math.min(26, slot * 0.56);

  daysData.forEach((d, idx) => {
    const cx = padL + slot * idx + slot / 2;
    const x = cx - bw / 2;
    let yCursor = padT + plotH;

    const seg = (val, color) => {
      if (!val) return;
      const sh = (val / maxVal) * plotH;
      c.fillStyle = color;
      c.fillRect(x, yCursor - sh, bw, sh);
      yCursor -= sh;
    };
    seg(d.present, '#16a34a');
    seg(d.late, '#f59e0b');
    seg(d.absent, '#dc2626');

    c.fillStyle = '#475569';
    c.font = '600 10px system-ui, sans-serif';
    c.textAlign = 'center';
    c.fillText(d.label, cx, h - 14);
  });

  // Legend
  const lg = [['#16a34a', 'Present'], ['#f59e0b', 'Late/Half CL'], ['#dc2626', 'Absent']];
  let lx = padL;
  c.font = '600 10px system-ui, sans-serif';
  c.textAlign = 'left';
  lg.forEach(([col, txt]) => {
    c.fillStyle = col; c.fillRect(lx, 4, 8, 8);
    c.fillStyle = '#334155'; c.fillText(txt, lx + 12, 12);
    lx += c.measureText(txt).width + 26;
  });
}

function drawDashDonutChart(canvas, present, late, absent, unmarked) {
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 360;
  const h = 190;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const c = canvas.getContext('2d');
  c.scale(dpr, dpr);
  c.clearRect(0, 0, w, h);

  const total = Math.max(1, present + late + absent + unmarked);
  const slices = [
    { label: 'Present', val: present, color: '#16a34a' },
    { label: 'Late/Half CL', val: late, color: '#f59e0b' },
    { label: 'Absent', val: absent, color: '#dc2626' },
    { label: 'Not Marked', val: unmarked, color: '#cbd5e1' },
  ];
  const cx = Math.min(100, w * 0.3);
  const cy = h / 2;
  const r = 64;
  let ang = -Math.PI / 2;
  slices.forEach((s) => {
    if (!s.val) return;
    const sweep = (s.val / total) * Math.PI * 2;
    c.beginPath();
    c.arc(cx, cy, r, ang, ang + sweep);
    c.lineWidth = 22;
    c.strokeStyle = s.color;
    c.stroke();
    ang += sweep;
  });
  c.fillStyle = '#0f172a';
  c.font = '800 20px system-ui, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(`${Math.round(((present + late) / total) * 100)}%`, cx, cy - 6);
  c.fillStyle = '#64748b';
  c.font = '600 10px system-ui, sans-serif';
  c.fillText('Attended', cx, cy + 12);

  // Legend right side
  const lx = cx + r + 32;
  let ly = cy - 42;
  c.textAlign = 'left';
  slices.forEach((s) => {
    c.fillStyle = s.color; c.fillRect(lx, ly - 5, 10, 10);
    c.fillStyle = '#0f172a'; c.font = '600 12px system-ui, sans-serif';
    c.fillText(`${s.label}: ${s.val}`, lx + 16, ly);
    ly += 26;
  });
}

let cachedDashAtt = [];
let cachedDashEmps = [];
let dashTodayIso = '';

function renderDashAttendance(targetDate) {
  const dayRows = cachedDashAtt.filter((a) => toIsoDateIST(a.date) === targetDate);
  const photoMap = new Map(cachedDashEmps.map((e) => [e.employeeId, e.photo || './icon-192.png']));

  const present = dayRows.filter((a) => a.status === 'Present' && !(Number(a.late_minutes || 0) > 0)).length;
  const late = dayRows.filter((a) => a.status === 'Half CL' || a.status === 'Pending approval' || Number(a.late_minutes || 0) > 0).length;
  const absent = dayRows.filter((a) => a.status === 'Absent').length;
  const unmarked = Math.max(0, cachedDashEmps.length - dayRows.length);

  drawDashDonutChart($('dashDonutChart'), present, late, absent, unmarked);

  if ($('dashAttBody')) {
    $('dashAttBody').innerHTML = dayRows.length
      ? dayRows
          .map(
            (a) => `<tr>
              <td>
                <div style="display:flex;align-items:center;gap:8px">
                  <img src="${esc(photoMap.get(String(a.employee_id)) || './icon-192.png')}" alt="Photo" style="width:30px;height:30px;border-radius:999px;object-fit:cover;border:1px solid var(--line)" />
                  <div><strong>${esc(a.employee_name || a.employee_id)}</strong><br/><span class="muted">${esc(a.employee_id)}</span></div>
                </div>
              </td>
              <td>${esc(a.in_time ? fmtTimeIST(a.in_time, true) : '—')}</td>
              <td>${esc(a.out_time ? fmtTimeIST(a.out_time, true) : '—')}</td>
              <td>${Number(a.late_minutes || 0) > 0 ? `<span class="badge b-warn">${a.late_minutes}m</span>` : '0'}</td>
              <td><span class="badge ${a.status === 'Present' ? 'b-ok' : a.status === 'Absent' ? 'b-bad' : 'b-warn'}">${esc(a.status)}</span></td>
              <td class="muted">${esc(a.in_zone_name || (a.manual ? 'Manual' : '—'))}</td>
            </tr>`
          )
          .join('')
      : `<tr><td colspan="6" class="muted" style="text-align:center">No attendance records for ${esc(fmtDateIN(targetDate))}.</td></tr>`;
  }
}

async function loadDashboard() {
  const [data, attRes, empRes] = await Promise.all([
    api('/api/tenant/dashboard'),
    api('/api/tenant/attendance').catch(() => ({ attendance: [] })),
    api('/api/tenant/employees').catch(() => ({ employees: [] })),
  ]);
  tenant = data.tenant;
  dashTodayIso = data.date || new Date().toISOString().slice(0, 10);
  cachedDashAtt = attRes.attendance || [];
  cachedDashEmps = empRes.employees || [];
  cachedEmployees = cachedDashEmps;

  renderBanners();
  loadCloudBranding();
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

  // Build 7-day trend data
  const daysData = [];
  const baseDate = new Date(`${dashTodayIso}T12:00:00Z`);
  for (let i = 6; i >= 0; i--) {
    const dt = new Date(baseDate.getTime() - i * 86400000);
    const iso = dt.toISOString().slice(0, 10);
    const rows = cachedDashAtt.filter((a) => toIsoDateIST(a.date) === iso);
    daysData.push({
      label: `${iso.slice(8, 10)}/${iso.slice(5, 7)}`,
      present: rows.filter((a) => a.status === 'Present' && !(Number(a.late_minutes || 0) > 0)).length,
      late: rows.filter((a) => a.status === 'Half CL' || a.status === 'Pending approval' || Number(a.late_minutes || 0) > 0).length,
      absent: rows.filter((a) => a.status === 'Absent').length,
    });
  }
  drawDashBarChart($('dashBarChart'), daysData);

  if ($('dashAttDate')) {
    if (!$('dashAttDate').value) $('dashAttDate').value = dashTodayIso;
    renderDashAttendance($('dashAttDate').value);
    $('dashAttDate').onchange = () => renderDashAttendance($('dashAttDate').value);
  } else {
    renderDashAttendance(dashTodayIso);
  }
  if ($('dashAttTodayBtn')) {
    $('dashAttTodayBtn').onclick = () => {
      $('dashAttDate').value = dashTodayIso;
      renderDashAttendance(dashTodayIso);
    };
  }
  if ($('dashRefreshBtn')) {
    $('dashRefreshBtn').onclick = () => loadDashboard();
  }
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
            <td>
              <div style="display:flex;align-items:center;gap:8px">
                <img src="${esc(e.photo || './icon-192.png')}" alt="Photo" style="width:36px;height:36px;border-radius:999px;object-fit:cover;border:1px solid var(--line);flex-shrink:0;background:#e2e8f0" />
                <div><strong>${esc(e.name)}</strong><br/><span class="muted">${esc(e.mobile)}</span></div>
              </div>
            </td>
            <td>${esc(e.role)}<br/><span class="muted">${esc(e.department)}</span></td>
            <td>${esc(fmtTimeIST(e.shiftStart))} - ${esc(fmtTimeIST(e.shiftEnd))} IST</td>
            <td>
              ${isActive ? `<span class="badge b-ok">Login Allowed</span>` : `<span class="badge b-bad">Login Blocked</span>`}
              ${e.adminEnabled ? `<br/><span class="badge b-pri" style="margin-top:3px">Admin App</span>` : ''}
            </td>
            <td>${e.deviceBound ? `<span class="badge b-ok">Bound</span>` : `<span class="badge b-warn">Unbound</span>`}</td>
            <td>${e.usedCL} / ${e.annualCL}</td>
            <td style="display:flex;gap:4px;flex-wrap:wrap">
              ${hasFeature('employeeEdit') ? `<button class="btn-pri btn-sm" onclick="editEmployee('${esc(e.employeeId)}')">Edit / CL</button>` : ''}
              ${hasFeature('qrCode') ? `<button class="btn-ok btn-sm" onclick="showEmpQr('${esc(e.employeeId)}','${esc(e.name)}','${esc(e.mobile || '')}')">📱 QR</button>` : ''}
              <button class="btn-ok btn-sm" onclick="copyEmpLogin('${esc(e.employeeId)}','${esc(e.name)}')">Copy Login</button>
              <button class="btn-ghost btn-sm" onclick="toggleEmpLogin('${esc(e.employeeId)}', ${isActive ? 'false' : 'true'})">${isActive ? 'Block Login' : 'Allow Login'}</button>
              <button class="btn-ghost btn-sm" onclick="changeEmpPin('${esc(e.employeeId)}')">Set PIN</button>
              ${hasFeature('multiAdmin') ? `<button class="btn-ghost btn-sm" onclick="toggleEmpAdmin('${esc(e.employeeId)}', ${e.adminEnabled ? 'false' : 'true'})">${e.adminEnabled ? 'Revoke Admin' : 'Give Admin'}</button>` : ''}
              <button class="btn-ghost btn-sm" onclick="resetDevice('${esc(e.employeeId)}')">Reset Device</button>
              ${hasFeature('employeeDelete') ? `<button class="btn-bad btn-sm" onclick="delEmployee('${esc(e.employeeId)}')">Delete</button>` : ''}
            </td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="8" class="muted" style="text-align:center">No employees yet. Add your first employee above.</td></tr>`;
}

if ($('addEmpBtn')) {
  // Bulk Upload / Sample / Export wiring
}

const EMP_EXCEL_HEADERS = [
  'Employee ID',
  'Full Name',
  'PIN',
  'Role',
  'Department',
  'Mobile',
  'Shift Start',
  'Shift End',
  'Annual CL',
  'Admin App (Yes/No)',
];

function downloadEmpSampleExcel() {
  const sampleRows = [
    EMP_EXCEL_HEADERS,
    ['EMP101', 'Amit Kumar', '1234', 'Teacher', 'Math', '9876543210', '10:00', '16:00', 12, 'No'],
    ['EMP102', 'Priya Das', '1234', 'Staff', 'Office', '9876500001', '10:00', '16:00', 12, 'No'],
  ];
  if (window.XLSX) {
    const ws = window.XLSX.utils.aoa_to_sheet(sampleRows);
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, 'Employees');
    window.XLSX.writeFile(wb, 'Employee_Bulk_Upload_Sample.xlsx');
    showMsg($('empBulkMsg'), '✅ Sample Excel (Employee_Bulk_Upload_Sample.xlsx) downloaded! Fill karke upload karein.');
  } else {
    downloadCsv('Employee_Bulk_Upload_Sample.csv', sampleRows);
    showMsg($('empBulkMsg'), '✅ Sample CSV (Employee_Bulk_Upload_Sample.csv) downloaded!');
  }
}

async function exportEmployeesExcel() {
  try {
    if (!cachedEmployees || !cachedEmployees.length) {
      const data = await api('/api/tenant/employees', { noCache: true });
      cachedEmployees = data.employees || [];
    }
    const rows = [
      EMP_EXCEL_HEADERS.concat(['Used CL', 'Status', 'Device Bound']),
      ...cachedEmployees.map((e) => [
        e.employeeId,
        e.name,
        '',
        e.role || '',
        e.department || '',
        e.mobile || '',
        fmtTimeIST(e.shiftStart || '10:00'),
        fmtTimeIST(e.shiftEnd || '16:00'),
        Number(e.annualCL ?? 12),
        e.adminEnabled ? 'Yes' : 'No',
        Number(e.usedCL ?? 0),
        e.status || 'Active',
        e.deviceBound ? 'Yes' : 'No',
      ]),
    ];
    const stamp = new Date().toISOString().slice(0, 10);
    const code = tenant?.tenantCode || 'ORG';
    if (window.XLSX) {
      const ws = window.XLSX.utils.aoa_to_sheet(rows);
      const wb = window.XLSX.utils.book_new();
      window.XLSX.utils.book_append_sheet(wb, ws, 'Employees');
      window.XLSX.writeFile(wb, `Employees_${code}_${stamp}.xlsx`);
      showMsg($('empBulkMsg'), `✅ Exported ${cachedEmployees.length} employees to Employees_${code}_${stamp}.xlsx`);
    } else {
      downloadCsv(`Employees_${code}_${stamp}.csv`, rows);
      showMsg($('empBulkMsg'), `✅ Exported ${cachedEmployees.length} employees to CSV.`);
    }
  } catch (e) {
    showMsg($('empBulkMsg'), e.message, true);
  }
}

function parseSimpleCsv(text) {
  const lines = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (!lines.length) return [];
  const parseLine = (line) => {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if (ch === ',' && !inQ) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = parseLine(lines[0]);
  return lines.slice(1).map((ln) => {
    const vals = parseLine(ln);
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = vals[idx] ?? ''; });
    return obj;
  });
}

function pickCol(row, candidates) {
  const keys = Object.keys(row || {});
  for (const c of candidates) {
    const hit = keys.find((k) => k.trim().toLowerCase().replace(/[^a-z0-9]/g, '') === c);
    if (hit !== undefined && String(row[hit] ?? '').trim() !== '') return String(row[hit]).trim();
  }
  return '';
}

async function handleEmpBulkUpload(file) {
  if (!file) return;
  if (!hasFeature('employeeBulkUpload')) {
    return showMsg($('empBulkMsg'), 'Excel Bulk Upload is disabled by Developer Admin.', true);
  }
  try {
    setBusyBanner('⏳ Reading Excel / CSV file...');
    let rawRows = [];
    if (/\.csv$/i.test(file.name) && !window.XLSX) {
      rawRows = parseSimpleCsv(await file.text());
    } else if (window.XLSX) {
      const buf = await file.arrayBuffer();
      const wb = window.XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.SheetNames[0];
      rawRows = window.XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { defval: '' });
    } else {
      throw new Error('Excel reader load nahi hua. Internet check karein ya .csv file upload karein.');
    }

    if (!rawRows.length) {
      throw new Error('File mein koi employee data nahi mila. Sample Excel download karke format check karein.');
    }

    const parsed = rawRows
      .map((r) => ({
        employeeId: pickCol(r, ['employeeid', 'empid', 'id', 'code']).toUpperCase(),
        name: pickCol(r, ['fullname', 'name', 'employeename', 'empname']),
        pin: pickCol(r, ['pin', 'loginpin', 'password']) || '1234',
        role: pickCol(r, ['role', 'designation', 'post']) || 'Employee',
        department: pickCol(r, ['department', 'dept', 'section']),
        mobile: pickCol(r, ['mobile', 'phone', 'mobileno', 'contact']),
        shiftStart: pickCol(r, ['shiftstart', 'intime', 'start']) || '10:00',
        shiftEnd: pickCol(r, ['shiftend', 'outtime', 'end']) || '16:00',
        annualCL: Number(pickCol(r, ['annualcl', 'cl', 'totalcl']) || 12),
        adminEnabled: /^(1|yes|true|y)$/i.test(pickCol(r, ['adminappyesno', 'adminapp', 'admin', 'adminenabled'])),
      }))
      .filter((x) => x.employeeId && x.name);

    if (!parsed.length) {
      throw new Error('Valid rows nahi mile. "Employee ID" aur "Full Name" column zaroor bharein.');
    }

    if (!confirm(`Found ${parsed.length} employee(s) in "${file.name}".\n\nStart Bulk Upload? (Duplicate IDs will be skipped safely.)`)) {
      return;
    }

    let okCount = 0;
    let skipCount = 0;
    const errors = [];

    for (let i = 0; i < parsed.length; i++) {
      const emp = parsed[i];
      setBusyBanner(`⏳ Uploading ${i + 1} / ${parsed.length}: ${emp.employeeId}...`);
      try {
        await api('/api/tenant/employees', {
          method: 'POST',
          body: JSON.stringify(emp),
        });
        okCount++;
      } catch (err) {
        skipCount++;
        errors.push(`${emp.employeeId}: ${err.message}`);
      }
    }

    if (window.gisClearCache) window.gisClearCache();
    await loadEmployees();
    const summary = `Bulk Upload Complete!\n✅ Added: ${okCount}\n⚠️ Skipped / Failed: ${skipCount}${errors.length ? `\n\nDetails:\n${errors.slice(0, 6).join('\n')}${errors.length > 6 ? `\n... +${errors.length - 6} more` : ''}` : ''}`;
    showMsg($('empBulkMsg'), summary, okCount === 0 && skipCount > 0, true);
  } catch (e) {
    showMsg($('empBulkMsg'), e.message, true);
  } finally {
    setBusyBanner('');
    if ($('empBulkFileInput')) $('empBulkFileInput').value = '';
  }
}

if ($('empSampleExcelBtn')) $('empSampleExcelBtn').onclick = downloadEmpSampleExcel;
if ($('empExportExcelBtn')) $('empExportExcelBtn').onclick = exportEmployeesExcel;
if ($('empBulkFileInput')) {
  $('empBulkFileInput').onchange = (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (file) handleEmpBulkUpload(file);
  };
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
    showCenterPopup(`✅ Employee ${newName} (${newId}) successfully added!\nOrg Code: ${tenant.tenantCode}\nPIN: ${newPin}`, false);
    $('empId').value = '';
    $('empName').value = '';
    loadEmployees();
  } catch (e) {
    showMsg($('empMsg'), e.message, true);
  }
};

function copyEmpLogin(empId, empName) {
  const appUrl = new URL(`../employee-app/?org=${encodeURIComponent(tenant.tenantCode)}&emp=${encodeURIComponent(empId)}`, window.location.href).href;
  const text = `Attendance App Login (${tenant.orgName})\nName: ${empName}\nApp Link (Auto-Fill): ${appUrl}\nOrg Code: ${tenant.tenantCode}\nEmployee ID: ${empId}\nPIN: (your assigned PIN)`;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => showMsg($('empMsg'), `Login details copied for ${empId}. Share on WhatsApp!`)).catch(() => prompt('Copy login details:', text));
  } else {
    prompt('Copy login details:', text);
  }
}

function showEmpQr(empId, empName, empMobile) {
  const appUrl = new URL(`../employee-app/?org=${encodeURIComponent(tenant.tenantCode)}&emp=${encodeURIComponent(empId)}`, window.location.href).href;
  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=8&data=${encodeURIComponent(appUrl)}`;
  const win = window.open('', '_blank', 'width=460,height=640');
  if (!win) return alert('Please allow popups to view/print the QR card.');
  win.document.write(`<!doctype html><html><head><title>QR Card - ${esc(empName)}</title>
  <style>
    body{font-family:system-ui,Segoe UI,sans-serif;background:#f1f5f9;margin:0;padding:20px;display:flex;justify-content:center}
    .card{background:#fff;border:2px solid #0f172a;border-radius:16px;padding:22px;width:360px;text-align:center;box-shadow:0 12px 30px rgba(0,0,0,.1)}
    h2{margin:0 0 4px;font-size:18px;color:#0f172a}
    .sub{font-size:12px;color:#475569;margin-bottom:14px}
    .qr{border:1px solid #cbd5e1;border-radius:12px;padding:8px;display:inline-block;background:#fff}
    .qr img{display:block;width:220px;height:220px}
    .info{background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px;margin:14px 0;font-size:13px;line-height:1.6}
    .btns{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:10px}
    button{cursor:pointer;border:none;border-radius:8px;padding:8px 14px;font-weight:600;font-size:12px}
    .b-pri{background:#2563eb;color:#fff}.b-ok{background:#16a34a;color:#fff}
    .footer{margin-top:16px;padding-top:8px;border-top:1px solid #cbd5e1;font-size:10px;color:#64748b}
    @media print{body{background:#fff;padding:0}.btns{display:none}}
  </style></head><body>
  <div class="card">
    <h2>${esc(tenant.orgName)}</h2>
    <div class="sub">Scan QR to open Employee GPS Attendance App</div>
    <div class="qr"><img src="${qrUrl}" alt="Employee App QR Code" /></div>
    <div class="info">
      <strong>${esc(empName)}</strong><br/>
      Org Code: <strong>${esc(tenant.tenantCode)}</strong><br/>
      Employee ID: <strong>${esc(empId)}</strong>
    </div>
    <div style="font-size:10px;color:#64748b;word-break:break-all">${esc(appUrl)}</div>
    <div class="btns">
      <button class="b-pri" onclick="window.print()">🖨️ Print QR</button>
      <button class="b-ok" onclick="window.open('https://wa.me/${formatWhatsAppNumber(empMobile)}?text=' + encodeURIComponent('📱 *Employee Attendance App Link*\\nOrg: ${esc(tenant.orgName)}\\nName: ${esc(empName)}\\nOrg Code: ${esc(tenant.tenantCode)}\\nEmployee ID: ${esc(empId)}\\n\\nOpen Link: ${appUrl}\\nQR Code: ${qrUrl}'), '_blank')">💬 WhatsApp</button>
    </div>
    <div class="footer">Powered by SoumyaInfotech | Contact: 9776016457 | www.stardot.co.in</div>
  </div>
  </body></html>`);
  win.document.close();
  win.focus();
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

  let modal = $('gisEditEmpModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'gisEditEmpModal';
    modal.style.cssText = 'position:fixed;inset:0;z-index:99990;background:rgba(15,23,42,.6);display:flex;align-items:center;justify-content:center;padding:18px;overflow-y:auto;';
    document.body.appendChild(modal);
  }
  modal.innerHTML = `<div style="background:#fff;color:#0f172a;border-radius:16px;padding:24px;width:min(540px,100%);box-shadow:0 24px 60px rgba(0,0,0,.35)">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
      <h3 style="margin:0;font-size:18px">✏️ Edit Employee Details — <code>${esc(id)}</code></h3>
      <button id="eeCloseBtn" class="btn-ghost btn-sm" type="button">✕</button>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div><label style="margin-top:0">Full Name</label><input id="eeName" value="${esc(emp.name)}" /></div>
      <div><label style="margin-top:0">Mobile Number</label><input id="eeMobile" value="${esc(emp.mobile || '')}" /></div>
      <div><label style="margin-top:0">Role</label><input id="eeRole" value="${esc(emp.role || 'Employee')}" /></div>
      <div><label style="margin-top:0">Department</label><input id="eeDept" value="${esc(emp.department || '')}" /></div>
      <div><label style="margin-top:0">Shift Start (IST HH:mm)</label><input id="eeStart" value="${esc(fmtTimeIST(emp.shiftStart || '10:00'))}" /></div>
      <div><label style="margin-top:0">Shift End (IST HH:mm)</label><input id="eeEnd" value="${esc(fmtTimeIST(emp.shiftEnd || '16:00'))}" /></div>
      <div><label style="margin-top:0">Total Annual CL</label><input id="eeAnnualCL" type="number" step="0.5" min="0" value="${Number(emp.annualCL ?? 12)}" /></div>
      <div><label style="margin-top:0">Used CL</label><input id="eeUsedCL" type="number" step="0.5" min="0" value="${Number(emp.usedCL ?? 0)}" /></div>
    </div>
    <div id="eeErr"></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:18px">
      <button id="eeCancelBtn" class="btn-ghost" type="button">Cancel</button>
      <button id="eeSaveBtn" class="btn-ok" type="button">💾 Save Changes</button>
    </div>
  </div>`;
  modal.style.display = 'flex';

  const closeModal = () => { modal.style.display = 'none'; };
  $('eeCloseBtn').onclick = closeModal;
  $('eeCancelBtn').onclick = closeModal;
  modal.onclick = (e) => { if (e.target === modal) closeModal(); };

  $('eeSaveBtn').onclick = async () => {
    const name = $('eeName').value.trim();
    if (!name) {
      $('eeErr').innerHTML = `<div class="msg err">Full Name is required.</div>`;
      return;
    }
    const annualCL = Math.max(0, Number($('eeAnnualCL').value || 0));
    const usedCL = Math.max(0, Number($('eeUsedCL').value || 0));
    try {
      await api(`/api/tenant/employees/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          name,
          mobile: $('eeMobile').value.trim(),
          role: $('eeRole').value.trim(),
          department: $('eeDept').value.trim(),
          shiftStart: $('eeStart').value.trim(),
          shiftEnd: $('eeEnd').value.trim(),
          annualCL,
          usedCL,
        }),
      });
      closeModal();
      showMsg($('empMsg'), `Updated ${id} (${name}) • CL: ${usedCL}/${annualCL}.`);
      loadEmployees();
    } catch (e) {
      $('eeErr').innerHTML = `<div class="msg err">${esc(e.message)}</div>`;
    }
  };
}

async function resetDevice(id) {
  if (!confirm(`Reset bound mobile device for ${id}?\n\nPurane phone se employee auto-logout ho jayega aur naye phone par login kar sakega.`)) return;
  try {
    await api(`/api/tenant/employees/${encodeURIComponent(id)}/reset-device`, { method: 'POST' });
    if (window.gisClearCache) window.gisClearCache();
    showMsg($('empMsg'), `✅ Device reset successful for ${id}! Ab employee naye phone par login kar sakta hai (purana phone auto-logout ho jayega).`);
    await loadEmployees();
  } catch (e) {
    showMsg($('empMsg'), e.message, true);
  }
}
async function delEmployee(id) {
  if (!confirm(`Delete employee ${id}?`)) return;
  try {
    await api(`/api/tenant/employees/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (window.gisClearCache) window.gisClearCache();
    showMsg($('empMsg'), `✅ Employee ${id} deleted successfully.`);
    await loadEmployees();
  } catch (e) {
    showMsg($('empMsg'), e.message, true);
  }
}

$('useGpsBtn').onclick = () => {
  if (!navigator.geolocation) return showMsg($('zoneMsg'), 'Geolocation not supported in this browser.', true);
  const onOk = (pos) => {
    $('zLat').value = pos.coords.latitude.toFixed(6);
    $('zLng').value = pos.coords.longitude.toFixed(6);
    showMsg($('zoneMsg'), `✅ Captured GPS location (accuracy ~${Math.round(pos.coords.accuracy)}m).`);
  };
  navigator.geolocation.getCurrentPosition(
    onOk,
    () => {
      navigator.geolocation.getCurrentPosition(
        onOk,
        (err2) => showMsg($('zoneMsg'), `GPS Error: ${err2.message}. Turn ON Location or enter Latitude/Longitude manually.`, true),
        { enableHighAccuracy: false, timeout: 12000, maximumAge: 120000 }
      );
    },
    { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
  );
};

async function loadZones() {
  const data = await api('/api/tenant/zones', { noCache: true });
  const zones = data.zones || [];
  const locked = zones.length >= 1;
  const addBtn = $('addZoneBtn');
  const gpsBtn = $('useGpsBtn');
  if (addBtn) addBtn.disabled = locked;
  if (gpsBtn) gpsBtn.disabled = locked;
  ['zName', 'zLat', 'zLng', 'zRad', 'zAcc'].forEach((id) => {
    if ($(id)) $(id).disabled = locked;
  });
  if (locked) {
    showMsg($('zoneMsg'), '🔒 GPS Geofence Zone ek baar set ho chuka hai aur ab LOCKED hai. Change ya delete karne ke liye Developer Admin se contact karein.', true, false);
  } else if ($('zoneMsg')) {
    $('zoneMsg').innerHTML = '';
  }

  $('zoneBody').innerHTML = zones.length
    ? zones
        .map((z) => {
          const isActive = z.active === true || Number(z.active) === 1 || String(z.active) === 'true';
          const mapLink = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${z.latitude},${z.longitude}`)}`;
          return `<tr>
            <td><strong>${esc(z.name)}</strong><br/>${isActive ? `<span class="badge b-ok">✅ Enabled</span>` : `<span class="badge b-bad">⛔ Disabled</span>`}</td>
            <td>${z.latitude}</td>
            <td>${z.longitude}</td>
            <td>${z.radius_meters} m</td>
            <td>${z.max_accuracy_meters} m</td>
            <td style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
              <a href="${mapLink}" target="_blank" rel="noopener"><button class="btn-ghost btn-sm" type="button">🗺️ View Map</button></a>
              <button class="${isActive ? 'btn-bad' : 'btn-ok'} btn-sm" onclick="toggleZone(${z.id}, ${isActive ? 'false' : 'true'})">${isActive ? 'Disable' : 'Enable'}</button>
              <span class="badge b-warn">🔒 Edit Locked</span>
            </td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="6" class="muted" style="text-align:center">No GPS geofence zone configured yet. You can set it ONCE above.</td></tr>`;
}

async function toggleZone(id, enable) {
  try {
    await api(`/api/tenant/zones/${id}/toggle`, {
      method: 'PUT',
      body: JSON.stringify({ active: enable }),
    });
    showMsg($('zoneMsg'), enable ? '✅ GPS Location ENABLED.' : '⛔ GPS Location DISABLED.');
    loadZones();
  } catch (e) {
    showMsg($('zoneMsg'), e.message, true);
  }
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
  try {
    await api(`/api/tenant/zones/${id}`, { method: 'DELETE' });
    showMsg($('zoneMsg'), `✅ GPS Zone #${id} deleted.`);
    await loadZones();
  } catch (e) {
    showMsg($('zoneMsg'), e.message, true);
  }
}

async function loadAttendance(dateFilter = '') {
  const qs = dateFilter ? `?date=${encodeURIComponent(dateFilter)}` : '';
  const [data, empRes] = await Promise.all([
    api(`/api/tenant/attendance${qs}`),
    api('/api/tenant/employees').catch(() => ({ employees: cachedEmployees || [] })),
  ]);
  const emps = empRes.employees || [];
  cachedEmployees = emps;
  if ($('mEmpId') && $('mEmpId').tagName === 'SELECT') {
    const prev = $('mEmpId').value;
    $('mEmpId').innerHTML = emps.length
      ? emps.map((e) => `<option value="${esc(e.employeeId)}">${esc(e.employeeId)} — ${esc(e.name)}</option>`).join('')
      : `<option value="">No employees enrolled</option>`;
    if (prev && emps.some((e) => e.employeeId === prev)) $('mEmpId').value = prev;
  }
  $('attBody').innerHTML = data.attendance.length
    ? data.attendance
        .map(
          (a) => {
            const empObj = cachedEmployees.find((x) => x.employeeId === String(a.employee_id).toUpperCase());
            const dispName = a.employee_name || (empObj ? empObj.name : '') || '(Unknown / Blank)';
            const dispId = a.employee_id || '—';
            return `<tr>
            <td>${esc(fmtDateIN(a.date))}</td>
            <td><strong>${esc(dispId)}</strong><br/><span class="muted">${esc(dispName)}</span></td>
            <td>${esc(a.in_time ? fmtTimeIST(a.in_time, true) : '—')}</td>
            <td>${esc(a.out_time ? fmtTimeIST(a.out_time, true) : '—')}</td>
            <td>${esc(a.in_zone_name || (a.manual ? 'Manual' : '—'))}<br/><span class="muted">${a.in_distance_m != null ? `${Math.round(a.in_distance_m)}m` : ''}</span></td>
            <td><span class="badge ${a.status === 'Present' ? 'b-ok' : a.status === 'Pending approval' ? 'b-warn' : 'b-bad'}">${esc(a.status)}</span></td>
            <td>
              ${
                a.late_approval === 'Pending'
                  ? `<button class="btn-ok btn-sm" onclick="reviewLate('${esc(a.employee_id)}','${esc(a.date)}','Approved')">Approve</button>
                     <button class="btn-bad btn-sm" onclick="reviewLate('${esc(a.employee_id)}','${esc(a.date)}','Rejected')">Reject</button>
                     ${hasFeature('whatsappAlerts') ? `<button class="btn-ghost btn-sm" onclick="sendLateWhatsAppAlert('${esc(a.employee_id)}','${esc(dispName)}','${esc(a.employee_mobile || '')}','${esc(a.date)}','${esc(a.in_time || '')}',${Number(a.late_minutes || 0)})">💬 WhatsApp</button>` : ''}`
                  : `<span class="muted">${esc(a.late_approval)}</span>${
                      hasFeature('whatsappAlerts') && Number(a.late_minutes || 0) > 0
                        ? ` <button class="btn-ghost btn-sm" onclick="sendLateWhatsAppAlert('${esc(a.employee_id)}','${esc(dispName)}','${esc(a.employee_mobile || '')}','${esc(a.date)}','${esc(a.in_time || '')}',${Number(a.late_minutes || 0)})">💬</button>`
                        : ''
                    }`
              }
              <button class="btn-bad btn-sm" onclick="deleteAttendanceRecord(${Number(a.id || 0)})" title="Delete record">🗑️</button>
            </td>
          </tr>`;
          }
        )
        .join('')
    : `<tr><td colspan="7" class="muted" style="text-align:center">No attendance records found.</td></tr>`;
}

async function deleteAttendanceRecord(id) {
  if (!id) return showMsg($('attMsg'), 'Cannot delete record without ID.', true);
  if (!confirm(`Delete attendance record #${id}?`)) return;
  try {
    await api(`/api/tenant/attendance/${id}`, { method: 'DELETE' });
    showMsg($('attMsg'), `Deleted attendance record #${id}.`);
    loadAttendance($('attFilterDate').value);
  } catch (e) {
    showMsg($('attMsg'), e.message, true);
  }
}

$('attFilterBtn').onclick = () => loadAttendance($('attFilterDate').value);
$('attClearBtn').onclick = () => {
  $('attFilterDate').value = '';
  loadAttendance();
};

$('saveManualBtn').onclick = async () => {
  const empId = $('mEmpId').value.trim();
  if (!empId) return showMsg($('attMsg'), 'Please select an employee first.', true);
  try {
    await api('/api/tenant/attendance/manual', {
      method: 'POST',
      body: JSON.stringify({
        employeeId: empId,
        date: $('mDate').value,
        status: $('mStatus').value,
        inTime: $('mIn').value.trim(),
        outTime: $('mOut').value.trim(),
        remarks: $('mRem').value.trim(),
      }),
    });
    showMsg($('attMsg'), `Attendance saved for ${empId}.`);
    loadAttendance();
  } catch (e) {
    showMsg($('attMsg'), e.message, true);
  }
};

async function reviewLate(empId, date, decision) {
  try {
    await api('/api/tenant/attendance/review-late', {
      method: 'POST',
      body: JSON.stringify({ employeeId: empId, date, decision, note: `${decision} from PC Admin` }),
    });
    showMsg($('attMsg'), `✅ Late request for ${empId} (${fmtDateIN(date)}) ${decision}.`);
    await loadAttendance($('attFilterDate').value);
  } catch (e) {
    showMsg($('attMsg'), e.message, true);
  }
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
              ${hasFeature('printReport') ? `<button class="btn-ghost btn-sm" onclick="printEmployeeReport('${esc(r.employeeId)}')">🖨️ Print</button>` : ''}
              ${hasFeature('whatsappAlerts') ? `<button class="btn-ok btn-sm" onclick="whatsappEmployeeReport('${esc(r.employeeId)}')">💬 WhatsApp</button>` : ''}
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
  <div style="margin-top:28px;padding-top:8px;border-top:1px solid #cbd5e1;text-align:center;font-size:10px;color:#64748b">Powered by SoumyaInfotech | Contact for Support: 9776016457 | Web: www.stardot.co.in</div>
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

// ───────────────────── ONTIME-STYLE ATTENDANCE REPORT ─────────────────────
let cachedAttReportRows = [];
let cachedAttReportSummary = [];

function setArDatesByMode(mode) {
  const now = new Date();
  const toIso = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };
  if (mode === 'daily') {
    const t = toIso(now);
    $('arFrom').value = t;
    $('arTo').value = t;
  } else if (mode === 'weekly') {
    const from = new Date(now.getTime() - 6 * 86400000);
    $('arFrom').value = toIso(from);
    $('arTo').value = toIso(now);
  } else if (mode === 'monthly') {
    const from = new Date(now.getFullYear(), now.getMonth(), 1);
    $('arFrom').value = toIso(from);
    $('arTo').value = toIso(now);
  }
}

if ($('arMode')) {
  $('arMode').onchange = () => {
    setArDatesByMode($('arMode').value);
    loadAttendanceReport();
  };
}
if ($('arApplyBtn')) $('arApplyBtn').onclick = () => loadAttendanceReport();
['arEmp', 'arStatus', 'arFrom', 'arTo'].forEach((id) => {
  if ($(id)) $(id).onchange = () => loadAttendanceReport();
});

async function loadAttendanceReport() {
  if (!$('arFrom').value || !$('arTo').value) {
    setArDatesByMode($('arMode').value || 'monthly');
  }
  const [attData, empData] = await Promise.all([
    api('/api/tenant/attendance'),
    api('/api/tenant/employees'),
  ]);
  const emps = empData.employees || [];
  cachedEmployees = emps;

  // Populate employee dropdown preserving current choice
  const sel = $('arEmp');
  const prevEmp = sel.value;
  sel.innerHTML = `<option value="">All Employees (Total)</option>` +
    emps.map((e) => `<option value="${esc(e.employeeId)}">${esc(e.employeeId)} — ${esc(e.name)}</option>`).join('');
  sel.value = prevEmp;

  const fromDate = $('arFrom').value || '';
  const toDate = $('arTo').value || '';
  const empFilter = $('arEmp').value || '';
  const statusFilter = $('arStatus').value || '';

  const filtered = (attData.attendance || []).filter((a) => {
    if (!String(a.employee_id || '').trim()) return false; // skip old corrupted blank rows
    const d = toIsoDateIST(a.date);
    if (fromDate && d < fromDate) return false;
    if (toDate && d > toDate) return false;
    if (empFilter && String(a.employee_id).toUpperCase() !== empFilter.toUpperCase()) return false;
    if (statusFilter === 'Late') {
      if (!(Number(a.late_minutes || 0) > 0 || a.late_approval === 'Pending')) return false;
    } else if (statusFilter && String(a.status) !== statusFilter) {
      return false;
    }
    return true;
  });

  // Sort oldest to newest (Ontime register style)
  filtered.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.employee_id).localeCompare(String(b.employee_id)));
  cachedAttReportRows = filtered;

  const present = filtered.filter((a) => a.status === 'Present' || a.status === 'Half CL').length;
  const absent = filtered.filter((a) => a.status === 'Absent').length;
  const lateCount = filtered.filter((a) => Number(a.late_minutes || 0) > 0 || a.late_approval === 'Pending').length;
  const halfCl = filtered.filter((a) => a.status === 'Half CL' || Number(a.half_cl || 0) > 0).length;
  const totalLateMin = filtered.reduce((s, a) => s + Number(a.late_minutes || 0), 0);
  const totalOtMin = filtered.reduce((s, a) => s + Number(a.overtime_minutes || 0), 0);

  $('arStats').innerHTML = [
    ['Total Logs', filtered.length],
    ['Present', present],
    ['Absent', absent],
    ['Late Arrivals', lateCount],
    ['Half CL', halfCl],
    ['Total Late Min', totalLateMin],
    ['Total OT Min', totalOtMin],
  ]
    .map(([k, v]) => `<div class="stat"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`)
    .join('');

  $('arBody').innerHTML = filtered.length
    ? filtered
        .map(
          (a, idx) => `<tr>
            <td>${idx + 1}</td>
            <td><strong>${esc(fmtDateIN(a.date))}</strong></td>
            <td><code>${esc(a.employee_id)}</code></td>
            <td><strong>${esc(a.employee_name || '')}</strong><br/><span class="muted">${esc(a.department || '')}</span></td>
            <td>${esc(a.in_time ? fmtTimeIST(a.in_time, true) : '—')}</td>
            <td>${esc(a.out_time ? fmtTimeIST(a.out_time, true) : '—')}</td>
            <td>${Number(a.late_minutes || 0) > 0 ? `<span class="badge b-warn">${a.late_minutes}m</span>` : '0'}</td>
            <td>${Number(a.overtime_minutes || 0) > 0 ? `<span class="badge b-pri">${a.overtime_minutes}m</span>` : '0'}</td>
            <td><span class="badge ${a.status === 'Present' ? 'b-ok' : a.status === 'Absent' ? 'b-bad' : 'b-warn'}">${esc(a.status)}</span></td>
            <td>${esc(a.in_zone_name || (a.manual ? 'Manual' : '—'))}</td>
            <td class="muted">${esc(a.remarks || '')}</td>
          </tr>`
        )
        .join('')
    : `<tr><td colspan="11" class="muted" style="text-align:center">No attendance records found for selected filters.</td></tr>`;

  // Employee-wise summary
  const map = new Map();
  filtered.forEach((a) => {
    const id = String(a.employee_id);
    if (!map.has(id)) {
      map.set(id, {
        employeeId: id,
        name: a.employee_name || id,
        mobile: a.employee_mobile || '',
        present: 0,
        absent: 0,
        lateCount: 0,
        lateMin: 0,
        otMin: 0,
        halfCl: 0,
        total: 0,
      });
    }
    const s = map.get(id);
    s.total += 1;
    if (a.status === 'Present' || a.status === 'Half CL') s.present += 1;
    if (a.status === 'Absent') s.absent += 1;
    if (a.status === 'Half CL' || Number(a.half_cl || 0) > 0) s.halfCl += 1;
    if (Number(a.late_minutes || 0) > 0 || a.late_approval === 'Pending') s.lateCount += 1;
    s.lateMin += Number(a.late_minutes || 0);
    s.otMin += Number(a.overtime_minutes || 0);
  });
  const sumRows = Array.from(map.values()).sort((a, b) => a.employeeId.localeCompare(b.employeeId));
  cachedAttReportSummary = sumRows;
  $('arSumBody').innerHTML = sumRows.length
    ? sumRows
        .map(
          (s) => `<tr>
            <td><code>${esc(s.employeeId)}</code></td>
            <td><strong>${esc(s.name)}</strong></td>
            <td>${s.present}</td>
            <td>${s.absent}</td>
            <td>${s.lateCount}</td>
            <td>${s.lateMin}</td>
            <td>${s.otMin}</td>
            <td>${s.halfCl}</td>
            <td><strong>${s.total}</strong></td>
          </tr>`
        )
        .join('')
    : `<tr><td colspan="9" class="muted" style="text-align:center">No summary data.</td></tr>`;
}

if ($('arCsvBtn')) {
  $('arCsvBtn').onclick = () => {
    const rows = [
      ['#', 'Date (DD/MM/YYYY)', 'Employee ID', 'Name', 'Department', 'In Time (IST)', 'Out Time (IST)', 'Late (Min)', 'Overtime (Min)', 'Status', 'Zone', 'Remarks'],
      ...cachedAttReportRows.map((a, i) => [
        i + 1, fmtDateIN(a.date), a.employee_id, a.employee_name || '', a.department || '',
        a.in_time ? fmtTimeIST(a.in_time, true) : '', a.out_time ? fmtTimeIST(a.out_time, true) : '',
        Number(a.late_minutes || 0), Number(a.overtime_minutes || 0), a.status, a.in_zone_name || '', a.remarks || '',
      ]),
    ];
    downloadCsv(`${tenant?.tenantCode || 'ORG'}-attendance-report.csv`, rows);
  };
}

if ($('arWaBtn')) {
  $('arWaBtn').onclick = () => {
    const empId = $('arEmp').value;
    const period = `${fmtDateIN($('arFrom').value)} to ${fmtDateIN($('arTo').value)}`;
    if (empId) {
      const s = cachedAttReportSummary.find((x) => x.employeeId === empId);
      const emp = cachedEmployees.find((x) => x.employeeId === empId);
      if (!s) return alert('No records for selected employee.');
      const msg = `📋 *Attendance Report — ${tenant?.orgName || ''}*\nPeriod: *${period}*\n\n👤 *${s.name}* (${s.employeeId})\n✅ Present: *${s.present}*\n❌ Absent: *${s.absent}*\n⏰ Late Count: *${s.lateCount}* (${s.lateMin} min)\n🕒 Overtime: *${s.otMin} min*\n🌓 Half CL: *${s.halfCl}*\nTotal Logs: *${s.total}*\n\nGenerated: ${fmtDateTimeIN(new Date().toISOString())}\n_Powered by SoumyaInfotech | 9776016457 | www.stardot.co.in_`;
      openWhatsApp(emp?.mobile || s.mobile || '', msg);
    } else {
      const lines = cachedAttReportSummary.slice(0, 20).map((s) => `• ${s.employeeId} ${s.name}: P=${s.present}, A=${s.absent}, Late=${s.lateCount}(${s.lateMin}m)`).join('\n');
      const msg = `📋 *Total Attendance Report — ${tenant?.orgName || ''}*\nPeriod: *${period}*\n\n${lines || 'No records'}\n\nGenerated: ${fmtDateTimeIN(new Date().toISOString())}\n_Powered by SoumyaInfotech | 9776016457 | www.stardot.co.in_`;
      openWhatsApp('', msg);
    }
  };
}

if ($('arPrintBtn')) {
  $('arPrintBtn').onclick = () => {
    const period = `${fmtDateIN($('arFrom').value)} to ${fmtDateIN($('arTo').value)}`;
    const printedAt = fmtDateTimeIN(new Date().toISOString());
    const empLabel = $('arEmp').value || 'All Employees';
    const statusLabel = $('arStatus').value || 'All Status';
    const win = window.open('', '_blank', 'width=960,height=720');
    if (!win) return alert('Please allow popups to print report.');
    const tableRows = cachedAttReportRows
      .map(
        (a, i) => `<tr>
          <td>${i + 1}</td>
          <td>${esc(fmtDateIN(a.date))}</td>
          <td>${esc(a.employee_id)}</td>
          <td>${esc(a.employee_name || '')}</td>
          <td>${esc(a.in_time ? fmtTimeIST(a.in_time, true) : '—')}</td>
          <td>${esc(a.out_time ? fmtTimeIST(a.out_time, true) : '—')}</td>
          <td>${Number(a.late_minutes || 0)}</td>
          <td>${Number(a.overtime_minutes || 0)}</td>
          <td>${esc(a.status)}</td>
          <td>${esc(a.in_zone_name || (a.manual ? 'Manual' : '—'))}</td>
        </tr>`
      )
      .join('');
    const sumHtml = cachedAttReportSummary
      .map(
        (s) => `<tr>
          <td>${esc(s.employeeId)}</td>
          <td>${esc(s.name)}</td>
          <td>${s.present}</td>
          <td>${s.absent}</td>
          <td>${s.lateCount}</td>
          <td>${s.lateMin}</td>
          <td>${s.otMin}</td>
          <td>${s.halfCl}</td>
          <td>${s.total}</td>
        </tr>`
      )
      .join('');
    win.document.write(`<!doctype html><html><head><title>Attendance Report - ${esc(tenant?.orgName || '')}</title>
    <style>
      body{font-family:system-ui,Segoe UI,sans-serif;padding:22px;color:#0f172a;font-size:12px}
      h1{margin:0 0 2px;font-size:20px}
      .meta{color:#475569;margin-bottom:12px;font-size:11px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;border-bottom:2px solid #0f172a;padding-bottom:8px}
      table{width:100%;border-collapse:collapse;margin:10px 0 18px}
      th,td{border:1px solid #94a3b8;padding:6px 8px;text-align:left}
      th{background:#e2e8f0;font-size:11px;text-transform:uppercase}
      h3{margin:14px 0 6px;font-size:13px}
      .footer{margin-top:26px;padding-top:8px;border-top:1px solid #94a3b8;text-align:center;font-size:10px;color:#475569}
      @media print{.no-print{display:none}}
    </style></head><body>
    <h1>${esc(tenant?.orgName || 'Organization')} — Attendance Report</h1>
    <div class="meta">
      <span><strong>Period:</strong> ${esc(period)} | <strong>Employee:</strong> ${esc(empLabel)} | <strong>Status:</strong> ${esc(statusLabel)}</span>
      <span><strong>Printed On:</strong> ${esc(printedAt)}</span>
    </div>
    <h3>Detailed Attendance Register</h3>
    <table>
      <thead><tr><th>#</th><th>Date</th><th>Emp ID</th><th>Name</th><th>In (IST)</th><th>Out (IST)</th><th>Late(m)</th><th>OT(m)</th><th>Status</th><th>Zone</th></tr></thead>
      <tbody>${tableRows || '<tr><td colspan="10" style="text-align:center">No records</td></tr>'}</tbody>
    </table>
    <h3>Employee-Wise Summary</h3>
    <table>
      <thead><tr><th>Emp ID</th><th>Name</th><th>Present</th><th>Absent</th><th>Late</th><th>Late(m)</th><th>OT(m)</th><th>Half CL</th><th>Total</th></tr></thead>
      <tbody>${sumHtml || '<tr><td colspan="9" style="text-align:center">No summary</td></tr>'}</tbody>
    </table>
    <div class="no-print" style="text-align:right;margin-top:12px"><button onclick="window.print()" style="padding:8px 18px;font-size:13px;cursor:pointer">🖨️ Print</button></div>
    <div class="footer">Powered by SoumyaInfotech | Contact for Support: 9776016457 | Web: www.stardot.co.in</div>
    </body></html>`);
    win.document.close();
    win.focus();
  };
}

function syncClInputsFromSelected() {
  const sel = $('clEmpSelect');
  if (!sel) return;
  const row = cachedLeaveReportRows.find((r) => r.employeeId === sel.value);
  if (row) {
    $('clAnnualInput').value = row.annualCL ?? 12;
    $('clUsedInput').value = row.usedCL ?? 0;
  }
}

async function saveClFromPanel(annualVal, usedVal) {
  const empId = $('clEmpSelect')?.value;
  if (!empId) return showMsg($('clMsg'), 'Please select an employee first.', true);
  try {
    await api(`/api/tenant/employees/${encodeURIComponent(empId)}`, {
      method: 'PUT',
      body: JSON.stringify({
        annualCL: Math.max(0, Number(annualVal)),
        usedCL: Math.max(0, Number(usedVal)),
      }),
    });
    showMsg($('clMsg'), `✅ CL updated for ${empId}: Annual ${annualVal}, Used ${usedVal}, Remaining ${Math.max(0, Number(annualVal) - Number(usedVal))}`);
    await loadLeaveReport($('lrMonth').value);
    syncClInputsFromSelected();
  } catch (e) {
    showMsg($('clMsg'), e.message, true);
  }
}

if ($('clEmpSelect')) $('clEmpSelect').onchange = syncClInputsFromSelected;
if ($('clSaveBtn')) $('clSaveBtn').onclick = () => saveClFromPanel($('clAnnualInput').value, $('clUsedInput').value);
if ($('clAddOneBtn')) $('clAddOneBtn').onclick = () => saveClFromPanel(Number($('clAnnualInput').value || 0) + 1, Number($('clUsedInput').value || 0));
if ($('clUseHalfBtn')) $('clUseHalfBtn').onclick = () => saveClFromPanel(Number($('clAnnualInput').value || 0), Number($('clUsedInput').value || 0) + 0.5);
if ($('clUseOneBtn')) $('clUseOneBtn').onclick = () => saveClFromPanel(Number($('clAnnualInput').value || 0), Number($('clUsedInput').value || 0) + 1);

async function loadLeaves() {
  await loadLeaveReport($('lrMonth').value);
  if ($('clEmpSelect')) {
    const prev = $('clEmpSelect').value;
    $('clEmpSelect').innerHTML = cachedLeaveReportRows.length
      ? cachedLeaveReportRows.map((r) => `<option value="${esc(r.employeeId)}">${esc(r.employeeId)} — ${esc(r.name)} (Rem: ${r.remainingCL})</option>`).join('')
      : `<option value="">No employees yet</option>`;
    if (prev && cachedLeaveReportRows.some((r) => r.employeeId === prev)) $('clEmpSelect').value = prev;
    syncClInputsFromSelected();
  }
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
  $('setStart').value = s.officeStart ? fmtTimeIST(s.officeStart) : '10:00';
  $('setEnd').value = s.officeEnd ? fmtTimeIST(s.officeEnd) : '16:00';
  $('setGrace').value = s.relaxationMinutes || '10';
  $('setLock').value = s.deviceLockEnabled === 'false' ? 'false' : 'true';
  if ($('setLateApproval')) $('setLateApproval').value = s.lateApprovalRequired === 'true' ? 'true' : 'false';
  if ($('backupPrefix')) {
    $('backupPrefix').value = localStorage.getItem('gisBackupPrefix') || `${tenant?.tenantCode || 'GIS'}-Backup`;
  }
  if (tenant) {
    if ($('profOrgName')) $('profOrgName').value = tenant.orgName || '';
    if ($('profOwnerName')) $('profOwnerName').value = tenant.ownerName || '';
    if ($('profMobile')) $('profMobile').value = tenant.ownerMobile || '';
    if ($('profEmail')) $('profEmail').value = tenant.ownerEmail || '';
    if ($('profAddress')) $('profAddress').value = tenant.address || '';
  }
  renderGoogleSheetBox();
}

if ($('saveProfileBtn')) {
  $('saveProfileBtn').onclick = async () => {
    try {
      const data = await api('/api/tenant/profile', {
        method: 'PUT',
        body: JSON.stringify({
          orgName: $('profOrgName').value.trim(),
          ownerName: $('profOwnerName').value.trim(),
          ownerMobile: $('profMobile').value.trim(),
          ownerEmail: $('profEmail').value.trim(),
          address: $('profAddress').value.trim(),
        }),
      });
      if (data.tenant) {
        tenant = data.tenant;
        renderBanners();
      }
      showMsg($('profMsg'), '✅ Profile details updated successfully!');
    } catch (e) {
      showMsg($('profMsg'), e.message, true);
    }
  };
}

let customBackupDirHandle = null;

async function saveBackupFile(filename, content, mimeType) {
  if (customBackupDirHandle) {
    try {
      const fileHandle = await customBackupDirHandle.getFileHandle(filename, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(content);
      await writable.close();
      return `Saved to custom folder "${customBackupDirHandle.name}" → ${filename}`;
    } catch (err) {
      // Fallback to browser download if folder permission revoked
    }
  }
  const blob = new Blob([content], { type: mimeType });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  return `Downloaded: ${filename}`;
}

function getBackupPrefix() {
  const raw = ($('backupPrefix')?.value || `${tenant?.tenantCode || 'GIS'}-Backup`).trim();
  const safe = raw.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-') || 'GIS-Backup';
  localStorage.setItem('gisBackupPrefix', raw);
  return safe;
}

if ($('pickBackupFolderBtn')) {
  $('pickBackupFolderBtn').onclick = async () => {
    if (!window.showDirectoryPicker) {
      return showMsg($('expMsg'), 'Custom folder picker Chrome/Edge desktop browser mein supported hai. Default browser Downloads folder use hoga.', true);
    }
    try {
      customBackupDirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
      if ($('backupFolderLabel')) {
        $('backupFolderLabel').textContent = `Selected Folder: ${customBackupDirHandle.name}`;
      }
      showMsg($('expMsg'), `Custom backup folder selected: "${customBackupDirHandle.name}"`);
    } catch (e) {
      if (e.name !== 'AbortError') showMsg($('expMsg'), e.message, true);
    }
  };
}

if ($('backupFullJsonBtn')) {
  $('backupFullJsonBtn').onclick = async () => {
    try {
      showMsg($('expMsg'), 'Preparing full backup...');
      const [empRes, attRes, lvRes, lrRes, zRes, setRes] = await Promise.all([
        api('/api/tenant/employees'),
        api('/api/tenant/attendance'),
        api('/api/tenant/leaves'),
        api('/api/tenant/reports/leaves'),
        api('/api/tenant/zones'),
        api('/api/tenant/settings'),
      ]);
      const payload = {
        exportedAt: new Date().toISOString(),
        exportedAtIST: fmtDateTimeIN(new Date().toISOString()),
        organization: tenant,
        employees: empRes.employees || [],
        attendance: attRes.attendance || [],
        leaves: lvRes.leaves || [],
        leaveReport: lrRes,
        geofenceZones: zRes.zones || [],
        settings: setRes.settings || {},
      };
      const stamp = new Date().toISOString().slice(0, 10);
      const filename = `${getBackupPrefix()}-${stamp}.json`;
      const resultMsg = await saveBackupFile(filename, JSON.stringify(payload, null, 2), 'application/json');
      showMsg($('expMsg'), `✅ Full Backup Complete! ${resultMsg}`);
    } catch (e) {
      showMsg($('expMsg'), e.message, true);
    }
  };
}

if ($('backupLeaveCsvBtn')) {
  $('backupLeaveCsvBtn').onclick = async () => {
    try {
      const data = await api('/api/tenant/reports/leaves');
      const rows = [
        ['Employee ID', 'Name', 'Role', 'Department', 'Status', 'Annual CL', 'Used CL', 'Remaining CL', 'Approved Leaves', 'Approved Days', 'Pending Leaves', 'Pending Days', 'Rejected Leaves', 'Half CL Count', 'Present Days', 'Late Count', 'Absent Days'],
        ...(data.rows || []).map((r) => [
          r.employeeId, r.name, r.role, r.department, r.status,
          r.annualCL, r.usedCL, r.remainingCL, r.approvedLeaves, r.approvedLeaveDays,
          r.pendingLeaves, r.pendingLeaveDays, r.rejectedLeaves, r.halfCLCount, r.presentDays, r.lateCount, r.absentDays,
        ]),
      ];
      const escCell = (v) => (/[",\n\r]/.test(String(v ?? '')) ? `"${String(v ?? '').replace(/"/g, '""')}"` : String(v ?? ''));
      const csv = rows.map((r) => r.map(escCell).join(',')).join('\r\n');
      const stamp = new Date().toISOString().slice(0, 10);
      const msg = await saveBackupFile(`${getBackupPrefix()}-CL-Leave-${stamp}.csv`, csv, 'text/csv;charset=utf-8;');
      showMsg($('expMsg'), `✅ ${msg}`);
    } catch (e) {
      showMsg($('expMsg'), e.message, true);
    }
  };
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

if ($('exportCsvBtn')) {
  $('exportCsvBtn').onclick = async () => {
    try {
      const data = await api('/api/tenant/attendance');
      const rows = [
        ['Date', 'Employee ID', 'Name', 'Status', 'In Time', 'Out Time', 'GPS Zone', 'Distance (m)', 'Late (min)', 'Overtime (min)', 'Late Approval', 'Remarks'],
        ...(data.attendance || []).map((r) => [
          fmtDateIN(r.date), r.employee_id, r.employee_name || '', r.status,
          r.in_time ? fmtTimeIST(r.in_time, true) : '', r.out_time ? fmtTimeIST(r.out_time, true) : '',
          r.in_zone_name || '', r.in_distance_m ?? '', r.late_minutes || 0, r.overtime_minutes || 0,
          r.late_approval || '', r.remarks || '',
        ]),
      ];
      const escCell = (v) => (/[",\n\r]/.test(String(v ?? '')) ? `"${String(v ?? '').replace(/"/g, '""')}"` : String(v ?? ''));
      const csv = rows.map((r) => r.map(escCell).join(',')).join('\r\n');
      const stamp = new Date().toISOString().slice(0, 10);
      const msg = await saveBackupFile(`${getBackupPrefix()}-Attendance-${stamp}.csv`, csv, 'text/csv;charset=utf-8;');
      showMsg($('expMsg'), `✅ ${msg}`);
    } catch (e) {
      showMsg($('expMsg'), e.message, true);
    }
  };
}

if ($('downloadDbBtn')) {
  $('downloadDbBtn').onclick = async () => {
    if (tenant && tenant.gsheetUrl) {
      window.open(tenant.gsheetUrl, '_blank');
      return showMsg($('expMsg'), 'Opened database sheet in a new tab.');
    }
    return showMsg($('expMsg'), 'Database backup is available after sync.', true);
  };
}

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

// Dynamic Custom Launcher Icon & PWA Manifest per School/Office
function generateInitialsIcon(name, bgHex, size = 192) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bgHex || '#2563eb';
  ctx.fillRect(0, 0, size, size);
  const words = String(name || 'GIS').trim().split(/\s+/).filter(Boolean);
  const initials = (words.length >= 2 ? words[0][0] + words[1][0] : (words[0] || 'G').slice(0, 2)).toUpperCase();
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${Math.round(size * 0.4)}px system-ui, Segoe UI, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initials, size / 2, size / 2 + size * 0.03);
  return canvas.toDataURL('image/png');
}

function resizeImageToIcon(dataUrl, size, mimeType = 'image/png', quality = 0.9) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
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
      resolve(canvas.toDataURL(mimeType, quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

let currentManifestBlobUrl = '';

function applyCustomBranding() {
  const appName = localStorage.getItem('gisBrandName') || (tenant ? `${tenant.orgName} Attendance` : 'GIS Attendance Admin');
  const shortName = appName.slice(0, 12);
  const color = localStorage.getItem('gisBrandColor') || '#2563eb';
  const icon192 = localStorage.getItem('gisBrandIcon192') || generateInitialsIcon(tenant?.orgName || appName, color, 192);
  const icon512 = localStorage.getItem('gisBrandIcon512') || generateInitialsIcon(tenant?.orgName || appName, color, 512);

  document.title = appName;

  // Favicon
  let fav = document.querySelector('link[rel="icon"]');
  if (!fav) {
    fav = document.createElement('link');
    fav.rel = 'icon';
    document.head.appendChild(fav);
  }
  fav.href = icon192;

  // Dynamic manifest for custom installed launcher icon & name
  const manifestObj = {
    name: appName,
    short_name: shortName,
    description: `${appName} — GIS Attendance System`,
    start_url: window.location.href.split('?')[0],
    display: 'standalone',
    background_color: '#0f172a',
    theme_color: color,
    icons: [
      { src: icon192, sizes: '192x192', type: 'image/png' },
      { src: icon512, sizes: '512x512', type: 'image/png' },
    ],
  };
  if (currentManifestBlobUrl) URL.revokeObjectURL(currentManifestBlobUrl);
  currentManifestBlobUrl = URL.createObjectURL(new Blob([JSON.stringify(manifestObj)], { type: 'application/manifest+json' }));
  let mLink = document.querySelector('link[rel="manifest"]');
  if (!mLink) {
    mLink = document.createElement('link');
    mLink.rel = 'manifest';
    document.head.appendChild(mLink);
  }
  mLink.href = currentManifestBlobUrl;

  if ($('brandAppName')) $('brandAppName').value = appName;
  if ($('brandColor')) $('brandColor').value = color;
  if ($('brandIconPreview')) $('brandIconPreview').src = icon192;
  if ($('sideBrandLogo')) $('sideBrandLogo').src = icon192;
  if ($('topBrandLogo')) $('topBrandLogo').src = icon192;
  if ($('topOrgName') && tenant) $('topOrgName').textContent = tenant.orgName;
  if ($('brandingCard')) $('brandingCard').classList.toggle('hidden', !hasFeature('customBranding'));
}

if ($('saveBrandingBtn')) {
  $('saveBrandingBtn').onclick = async () => {
    try {
      const name = ($('brandAppName').value || (tenant ? `${tenant.orgName} Attendance` : 'GIS Attendance')).trim();
      const color = $('brandColor').value || '#2563eb';
      const fileInput = $('brandLogoFile');
      localStorage.setItem('gisBrandName', name);
      localStorage.setItem('gisBrandColor', color);

      let cloudLogo = localStorage.getItem('gisBrandIcon192') || '';
      if (fileInput && fileInput.files && fileInput.files[0]) {
        const reader = new FileReader();
        const rawUrl = await new Promise((res, rej) => {
          reader.onload = () => res(reader.result);
          reader.onerror = rej;
          reader.readAsDataURL(fileInput.files[0]);
        });
        const [i192, i512, compactCloud] = await Promise.all([
          resizeImageToIcon(rawUrl, 192, 'image/png'),
          resizeImageToIcon(rawUrl, 512, 'image/png'),
          resizeImageToIcon(rawUrl, 128, 'image/jpeg', 0.8),
        ]);
        localStorage.setItem('gisBrandIcon192', i192);
        localStorage.setItem('gisBrandIcon512', i512);
        cloudLogo = compactCloud;
      } else if (!cloudLogo) {
        const gen192 = generateInitialsIcon(name, color, 192);
        localStorage.setItem('gisBrandIcon192', gen192);
        localStorage.setItem('gisBrandIcon512', generateInitialsIcon(name, color, 512));
        cloudLogo = await resizeImageToIcon(gen192, 128, 'image/jpeg', 0.8);
      }

      // Save permanently to cloud (Google Sheets Settings tab) so every login on any device shows Logo + Name!
      await api('/api/tenant/branding', {
        method: 'PUT',
        body: JSON.stringify({
          brandName: name,
          brandColor: color,
          brandLogo: cloudLogo.length <= 44000 ? cloudLogo : '',
        }),
      });
      applyCustomBranding();
      showMsg($('brandMsg'), '✅ Logo & App Name cloud mein permanently save ho gaye! Ab kisi bhi PC/mobile se login karne par aapka Logo aur Name dikhega.');
    } catch (e) {
      showMsg($('brandMsg'), e.message, true);
    }
  };
}

if ($('resetBrandingBtn')) {
  $('resetBrandingBtn').onclick = () => {
    ['gisBrandName', 'gisBrandColor', 'gisBrandIcon192', 'gisBrandIcon512'].forEach((k) => localStorage.removeItem(k));
    applyCustomBranding();
    showMsg($('brandMsg'), 'Default branding restored.');
  };
}

applyCustomBranding();

if ($('refreshZonesBtn')) {
  $('refreshZonesBtn').onclick = () => loadZones();
}
window.addEventListener('focus', () => {
  if (token && $('view-zones') && !$('view-zones').classList.contains('hidden')) {
    loadZones().catch(() => {});
  }
});

// PWA Install / Download App button (always visible for Desktop shortcut)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .register('./sw.js?v=10')
    .then((reg) => reg.update().catch(() => {}))
    .catch(() => {});
}
let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
});
async function handleInstallClick() {
  if (!deferredInstallPrompt) {
    return alert('Desktop shortcut / App install karne ke liye:\n\nChrome/Edge mein address bar ke right side par "Install" icon par click karein\n(ya Menu ⋮ → Cast, save, and share → Install page as app / Create shortcut → Open as window).');
  }
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
}
if ($('installAppBtn')) $('installAppBtn').onclick = handleInstallClick;
if ($('installTopBtn')) $('installTopBtn').onclick = handleInstallClick;

if (token) {
  api('/api/tenant/me')
    .then((d) => enterApp(token, d.tenant))
    .catch(() => logout());
}
