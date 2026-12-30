const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('gisEmpToken') || '';
let deviceId = localStorage.getItem('gisEmpDeviceId') || '';
if (!deviceId) {
  deviceId = `DEV-${Date.now()}-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
  localStorage.setItem('gisEmpDeviceId', deviceId);
}
// Wipe any legacy frozen GPS cache immediately
try {
  localStorage.removeItem('gisLastGoodPos');
} catch {}

let state = { zones: [], lastPos: null, watchId: null };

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
function showMsg(el, text, isErr = false) {
  if (!el) return;
  el.innerHTML = `<div class="msg ${isErr ? 'err' : 'ok'}">${esc(text)}</div>`;
}
async function api(path, opts = {}) {
  return await window.gisApi(path, opts, token);
}

function calcDistanceMeters(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const R = 6371000;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isZoneActive(z) {
  return z && (z.active === true || Number(z.active) === 1 || String(z.active).toLowerCase() === 'true');
}

$('loginBtn').onclick = async () => {
  try {
    const data = await api('/api/auth/employee/login', {
      method: 'POST',
      body: JSON.stringify({
        tenantCode: $('orgCode').value.trim().toUpperCase(),
        employeeId: $('empId').value.trim().toUpperCase(),
        pin: $('empPin').value,
        deviceId,
      }),
    });
    token = data.token;
    localStorage.setItem('gisEmpToken', token);
    enterDash();
  } catch (e) {
    showMsg($('loginMsg'), e.message, true);
  }
};

function stopLiveGpsWatch() {
  if (state.watchId !== null && navigator.geolocation) {
    try {
      navigator.geolocation.clearWatch(state.watchId);
    } catch {}
  }
  state.watchId = null;
}

$('logoutBtn').onclick = () => {
  stopLiveGpsWatch();
  token = '';
  state.lastPos = null;
  localStorage.removeItem('gisEmpToken');
  $('dashView').classList.add('hidden');
  $('loginCard').classList.remove('hidden');
};

function drawRadar(zone, pos) {
  const canvas = $('radarCanvas');
  if (!canvas) return;
  const width = canvas.clientWidth || 380;
  const height = 220;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const c = canvas.getContext('2d');
  c.scale(dpr, dpr);
  c.fillStyle = '#f1f7fc';
  c.fillRect(0, 0, width, height);
  c.strokeStyle = '#dfe9f2';
  for (let x = 0; x < width; x += 28) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, height); c.stroke(); }
  for (let y = 0; y < height; y += 28) { c.beginPath(); c.moveTo(0, y); c.lineTo(width, y); c.stroke(); }
  if (!zone || !pos) {
    c.fillStyle = '#64748b';
    c.font = '600 13px system-ui';
    c.textAlign = 'center';
    c.fillText(zone ? 'Acquiring live phone GPS…' : 'No active office GPS zone configured', width / 2, height / 2);
    return;
  }
  const rad = Math.PI / 180, R = 6371000;
  const lat = Number(zone.latitude), lng = Number(zone.longitude);
  const uLat = pos.latitude, uLng = pos.longitude;
  const radius = Number(zone.radius_meters || 100);
  const east = R * (((uLng - lng + 540) % 360) - 180) * rad * Math.cos((lat + uLat) * rad / 2);
  const north = R * (uLat - lat) * rad;
  const pad = 34;
  const scale = Math.min((width / 2 - pad) / Math.max(radius, Math.abs(east), 1), (height / 2 - pad) / Math.max(radius, Math.abs(north), 1));
  const ox = width / 2, oy = height / 2;
  const ux = ox + east * scale, uy = oy - north * scale;
  c.beginPath(); c.arc(ox, oy, radius * scale, 0, Math.PI * 2); c.fillStyle = 'rgba(17,184,170,.18)'; c.fill();
  c.setLineDash([5, 4]); c.strokeStyle = '#08a99a'; c.lineWidth = 1.5; c.stroke();
  c.beginPath(); c.moveTo(ox, oy); c.lineTo(ux, uy); c.strokeStyle = '#2563eb'; c.stroke(); c.setLineDash([]);
  const dot = (x, y, col, label) => {
    c.beginPath(); c.arc(x, y, 7, 0, Math.PI * 2); c.fillStyle = col; c.fill();
    c.strokeStyle = '#fff'; c.lineWidth = 2.5; c.stroke();
    c.fillStyle = '#0f172a'; c.font = '700 11px system-ui'; c.textAlign = 'center'; c.fillText(label, x, y + 20);
  };
  dot(ox, oy, '#008f89', zone.name || 'Office');
  dot(ux, uy, '#2563eb', 'You');
}

function showPopup(title, text, isErr = false) {
  let pop = $('empCenterPopup');
  if (!pop) {
    pop = document.createElement('div');
    pop.id = 'empCenterPopup';
    pop.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:18px;';
    document.body.appendChild(pop);
  }
  const col = isErr ? '#dc2626' : '#16a34a';
  const bg = isErr ? '#fee2e2' : '#dcfce7';
  const icon = isErr ? '❌' : '✅';
  pop.innerHTML = `<div style="background:#fff;color:#0f172a;border-radius:16px;padding:22px 24px;width:min(360px,100%);text-align:center;box-shadow:0 24px 60px rgba(0,0,0,.35);border-top:5px solid ${col}">
    <div style="width:52px;height:52px;margin:0 auto 10px;border-radius:999px;background:${bg};display:flex;align-items:center;justify-content:center;font-size:26px">${icon}</div>
    <h3 style="margin:0 0 6px;font-size:18px;color:${col}">${esc(title)}</h3>
    <div id="empPopupBody" style="font-size:13px;line-height:1.5;color:#334155;margin-bottom:16px;white-space:pre-line">${esc(text)}</div>
    <button id="empPopupOk" class="${isErr ? 'btn-bad' : 'btn-ok'}" type="button" style="width:auto;min-width:110px;padding:10px 22px">OK</button>
  </div>`;
  pop.style.display = 'flex';
  const close = () => { pop.style.display = 'none'; };
  $('empPopupOk').onclick = close;
  pop.onclick = (e) => { if (e.target === pop) close(); };
}

function nearestZone(zones, pos) {
  if (!zones || !zones.length) return null;
  if (!pos) return zones[0];
  let best = zones[0], bestDist = Infinity;
  for (const z of zones) {
    const dist = calcDistanceMeters(pos.latitude, pos.longitude, Number(z.latitude), Number(z.longitude));
    if (dist < bestDist) { bestDist = dist; best = z; }
  }
  return best;
}

function getSelectedZones() {
  const selId = $('centerSelect') ? $('centerSelect').value : '';
  if (!selId) return state.zones;
  const chosen = state.zones.filter((z) => String(z.id) === String(selId));
  return chosen.length ? chosen : state.zones;
}

function getTargetZone(pos) {
  const pool = getSelectedZones();
  return nearestZone(pool, pos);
}

function ensureOfficeLocBox() {
  let box = $('officeLocBox');
  if (!box && $('radarCanvas') && $('radarCanvas').parentNode) {
    box = document.createElement('div');
    box.id = 'officeLocBox';
    box.style.cssText = 'margin-top:8px;padding:9px 11px;border-radius:11px;font-size:12px;line-height:1.45;border:1px solid #bfdbfe;background:#eff6ff;color:#1e3a8a;';
    $('radarCanvas').insertAdjacentElement('afterend', box);
  }
  return box;
}

function renderLocationDetails() {
  const activeZ = getTargetZone(state.lastPos);
  const officeBox = ensureOfficeLocBox();
  if (officeBox) {
    if (activeZ) {
      const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${activeZ.latitude},${activeZ.longitude}`)}`;
      officeBox.innerHTML =
        `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">` +
        `<span>🏢 <strong>Center Location:</strong> ${esc(activeZ.name)}</span>` +
        `<a href="${mapUrl}" target="_blank" rel="noopener" style="font-size:11px;font-weight:700;color:#2563eb;text-decoration:underline">🗺️ View Map</a>` +
        `</div>` +
        `<div>Lat: <b>${Number(activeZ.latitude).toFixed(6)}</b>, Lng: <b>${Number(activeZ.longitude).toFixed(6)}</b> • Allowed Range: <b>${Number(activeZ.radius_meters || 100)}m</b></div>`;
    } else {
      officeBox.innerHTML = `⚠️ <strong>Center Location:</strong> Koi active GPS location set/enabled nahi hai.`;
    }
  }

  if (state.lastPos) {
    const pos = state.lastPos;
    const acc = Math.round(pos.accuracy || 0);
    const dist = activeZ
      ? Math.round(calcDistanceMeters(pos.latitude, pos.longitude, Number(activeZ.latitude), Number(activeZ.longitude)))
      : null;
    const allowed = activeZ ? Number(activeZ.radius_meters || 100) : 0;
    const inside = activeZ ? dist <= allowed : false;

    if ($('geoBadge')) {
      $('geoBadge').className = activeZ ? (inside ? 'pill p-ok' : 'pill p-warn') : 'pill p-ok';
      $('geoBadge').textContent = activeZ
        ? (inside ? `✅ In Range (${dist}m)` : `${dist}m away`)
        : `±${acc}m`;
    }
    if ($('geoDetail')) {
      const coarseWarn =
        acc >= 500
          ? `<div style="margin-top:6px;padding:9px 10px;border-radius:8px;background:#fef3c7;border:1px solid #f59e0b;color:#78350f;font-size:11.5px;line-height:1.5">` +
            `⚠️ <strong>Android ne Exact GPS block rakha hai (±${acc}m Approximate Mode)!</strong> Isliye phone purana tower point de raha hai.<br/>` +
            `<strong>Installed App mein kaise theek karein (5 sec):</strong><br/>` +
            `1️⃣ Phone ki <b>Settings ⚙️ → Apps → Manage Apps → Chrome → Permissions → Location</b> kholein.<br/>` +
            `2️⃣ Neeche <b>"Use precise location" (सटीक लोकेशन)</b> switch ko <b>ON</b> karein (aur Airplane Mode OFF rakhein).<br/>` +
            `3️⃣ Wapas aakar neeche <b>🔄 Reset &amp; Refresh Live GPS</b> dabayein.` +
            `</div>`
          : '';
      const phoneMapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${pos.latitude},${pos.longitude}`)}`;
      $('geoDetail').innerHTML =
        `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">` +
        `<span>📱 <strong>Your Live Phone GPS:</strong> (±${acc}m)</span>` +
        `<span style="display:flex;gap:6px;align-items:center">` +
        `<a href="${phoneMapUrl}" target="_blank" rel="noopener" style="font-size:11px;font-weight:700;color:#2563eb">🗺️ Map</a>` +
        `<button type="button" onclick="navigator.clipboard?.writeText('${pos.latitude.toFixed(6)}, ${pos.longitude.toFixed(6)}');alert('Copied Phone GPS: ${pos.latitude.toFixed(6)}, ${pos.longitude.toFixed(6)}')" style="width:auto;padding:3px 8px;font-size:11px;border-radius:6px;background:#e2e8f0;color:#0f172a">📋 Copy</button>` +
        `</span>` +
        `</div>` +
        `<div>Lat: <b>${pos.latitude.toFixed(6)}</b>, Lng: <b>${pos.longitude.toFixed(6)}</b></div>` +
        (activeZ
          ? `<div style="color:${inside ? '#166534' : '#991b1b'};font-weight:700">${
              inside
                ? `✅ Inside Range (${dist}m / ${allowed}m allowed)`
                : `❌ Outside Range (${dist}m away — allowed ${allowed}m)`
            }</div>`
          : '') +
        coarseWarn;
    }
  }
  drawRadar(activeZ, state.lastPos);
}

function forceDeviceResetLogout(reasonMsg) {
  stopLiveGpsWatch();
  token = '';
  state.lastPos = null;
  localStorage.removeItem('gisEmpToken');
  $('dashView').classList.add('hidden');
  $('loginCard').classList.remove('hidden');
  if (reasonMsg) {
    showMsg($('loginMsg'), reasonMsg, true);
    showPopup('Logged Out', reasonMsg, true);
  }
}

function applyZonesAndFeatures(meData) {
  if (!meData) return;
  const featsCheck = (meData.tenant && meData.tenant.features) || {};
  const lockOn = !(meData.settings && String(meData.settings.deviceLockEnabled) === 'false') && featsCheck.deviceLock !== false;
  if (meData.employee && String(meData.employee.status || 'Active').toLowerCase() !== 'active') {
    forceDeviceResetLogout('🚫 Aapka login access Admin dwara block kar diya gaya hai.');
    return false;
  }
  if (lockOn && meData.employee && meData.employee.deviceBound === false) {
    forceDeviceResetLogout('🔒 Admin ne aapka device Reset kar diya hai. Security ke liye kripya dobara login karein.');
    return false;
  }

  // Reverse to match PC Software order (newest updated/added first) & keep only enabled zones
  const reversed = [...(meData.zones || [])].reverse();
  state.zones = reversed.filter(isZoneActive);

  if ($('centerSelect')) {
    const prevSel = $('centerSelect').value;
    $('centerSelect').innerHTML =
      `<option value="">Auto (Nearest Enabled Center — ${state.zones.length} active)</option>` +
      state.zones
        .map(
          (z) =>
            `<option value="${esc(z.id)}">📍 ${esc(z.name)} (${z.radius_meters}m • ${Number(z.latitude).toFixed(4)}, ${Number(z.longitude).toFixed(4)})</option>`
        )
        .join('');
    if (prevSel && state.zones.some((z) => String(z.id) === String(prevSel))) {
      $('centerSelect').value = prevSel;
    } else if (state.zones.length === 1) {
      $('centerSelect').value = String(state.zones[0].id);
    }
    $('centerSelect').onchange = () => renderLocationDetails();
  }

  const feats = (meData.tenant && meData.tenant.features) || {};
  const allowIn = feats.employeeCheckIn !== false;
  const allowOut = feats.employeeCheckOut !== false;
  if ($('checkInBtn')) {
    $('checkInBtn').disabled = !allowIn;
    $('checkInBtn').style.opacity = allowIn ? '1' : '0.45';
    $('checkInBtn').textContent = allowIn ? '✅ Check In' : '🚫 Check In Disabled';
  }
  if ($('checkOutBtn')) {
    $('checkOutBtn').disabled = !allowOut;
    $('checkOutBtn').style.opacity = allowOut ? '1' : '0.45';
    $('checkOutBtn').textContent = allowOut ? '🚪 Check Out' : '🚫 Check Out Disabled';
  }

  renderLocationDetails();
  return true;
}

async function syncZonesFromServer() {
  if (!token) return null;
  if (window.gisClearCache) window.gisClearCache();
  try {
    const meFresh = await api('/api/employee/me', { noCache: true });
    const ok = applyZonesAndFeatures(meFresh);
    return ok === false ? null : meFresh;
  } catch (e) {
    if (e && (e.status === 401 || e.status === 403)) {
      forceDeviceResetLogout(e.message || '🔒 Session expired or device reset by Admin. Please sign in again.');
      return null;
    }
    throw e;
  }
}

function isBetterGpsFix(candidate, current) {
  if (!current) return true;
  const ageMs = Date.now() - (current.ts || 0);
  // If current fix is sharp (<150m) and recent (<45s), don't overwrite it with a coarse ±2000m tower estimate!
  if (Number(current.accuracy || 9999) < 150 && Number(candidate.accuracy || 9999) >= 500 && ageMs < 45000) {
    return false;
  }
  return true;
}

function startLiveGpsWatch() {
  if (!navigator.geolocation || state.watchId !== null) return;
  try {
    state.watchId = navigator.geolocation.watchPosition(
      (p) => {
        const nextFix = {
          latitude: p.coords.latitude,
          longitude: p.coords.longitude,
          accuracy: p.coords.accuracy,
          ts: Date.now(),
        };
        if (isBetterGpsFix(nextFix, state.lastPos)) {
          state.lastPos = nextFix;
          renderLocationDetails();
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 0, timeout: 25000 }
    );
  } catch {}
}

function getLocation(forceFresh = false) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('GPS not supported on this device/browser.'));

    // Use very recent (< 8s) accurate satellite fix (< 150m) immediately when not forcing refresh
    if (
      !forceFresh &&
      state.lastPos &&
      state.lastPos.ts &&
      Date.now() - state.lastPos.ts < 8000 &&
      Number(state.lastPos.accuracy || 9999) <= 150
    ) {
      return resolve(state.lastPos);
    }

    if (forceFresh) {
      // Flush Chromium's internal last_position_ cache by stopping ALL active watchers first!
      stopLiveGpsWatch();
      state.lastPos = null;
    }

    let settled = false;
    let bestFix = null;
    let tempWatchId = null;

    const cleanup = () => {
      if (tempWatchId !== null) {
        try {
          navigator.geolocation.clearWatch(tempWatchId);
        } catch {}
        tempWatchId = null;
      }
      // Resume background live watcher after single-shot acquisition completes
      startLiveGpsWatch();
    };

    const finishOk = (fix) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (isBetterGpsFix(fix, state.lastPos)) state.lastPos = fix;
      resolve(state.lastPos || fix);
    };

    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    // Keep GPS hardware active via watchPosition so Android doesn't stop on the 0.2s ±2000m cell-tower fix!
    try {
      tempWatchId = navigator.geolocation.watchPosition(
        (p) => {
          const fix = {
            latitude: p.coords.latitude,
            longitude: p.coords.longitude,
            accuracy: p.coords.accuracy,
            ts: Date.now(),
          };
          if (!bestFix || Number(fix.accuracy || 9999) <= Number(bestFix.accuracy || 9999)) {
            bestFix = fix;
            if (isBetterGpsFix(fix, state.lastPos)) {
              state.lastPos = fix;
              renderLocationDetails();
            }
          }
          // Resolve immediately once we get a real GPS lock (<= 150m) OR we are already inside an active geofence!
          const inRangeNow = checkClientGeofence(fix, getSelectedZones()).ok;
          if (Number(fix.accuracy || 9999) <= 150 || inRangeNow) {
            finishOk(fix);
          }
        },
        (err) => {
          if (err && err.code === 1) {
            finishErr(
              new Error('Location permission DENIED. Browser address bar ke 🔒 Lock icon → Permissions → Location → Allow + Precise ON karein.')
            );
          }
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
      );
    } catch {}

    // After 9s of waiting for hardware GPS satellites, return best fix captured so far (or try network fallback)
    setTimeout(() => {
      if (settled) return;
      if (bestFix) return finishOk(bestFix);
      navigator.geolocation.getCurrentPosition(
        (p2) =>
          finishOk({
            latitude: p2.coords.latitude,
            longitude: p2.coords.longitude,
            accuracy: p2.coords.accuracy,
            ts: Date.now(),
          }),
        () => {
          if (state.lastPos && state.lastPos.ts && Date.now() - state.lastPos.ts < 45000) {
            return finishOk(state.lastPos);
          }
          finishErr(
            new Error('Live GPS signal nahi mil raha. Phone Location + Precise Location ON karein aur khuli jagah par Refresh GPS dabayein.')
          );
        },
        { enableHighAccuracy: false, maximumAge: 0, timeout: 8000 }
      );
    }, 9000);
  });
}

function checkClientGeofence(pos, zones) {
  const active = (zones || []).filter(isZoneActive);
  if (!active.length) return { ok: false, message: 'No active GPS location configured in Software.' };
  let best = null;
  for (const z of active) {
    const dist = calcDistanceMeters(pos.latitude, pos.longitude, Number(z.latitude), Number(z.longitude));
    const radius = Number(z.radius_meters || 100);
    if (!best || dist < best.distanceMeters) best = { zoneName: z.name, distanceMeters: dist, radiusMeters: radius };
    if (dist <= radius) {
      return { ok: true, zoneName: z.name, distanceMeters: dist, radiusMeters: radius };
    }
  }
  return {
    ok: false,
    message: `You are ${Math.round(best.distanceMeters)}m away from ${best.zoneName} (allowed range: ${best.radiusMeters}m).`,
  };
}

async function refreshGps() {
  try {
    // Hard-reset live watcher & wipe old displayed position immediately
    stopLiveGpsWatch();
    state.lastPos = null;
    if ($('geoBadge')) {
      $('geoBadge').className = 'pill p-warn';
      $('geoBadge').textContent = 'Resetting GPS…';
    }
    if ($('geoDetail')) {
      $('geoDetail').innerHTML = '📱 <strong>Your Live Phone GPS:</strong> 📡 Purana cache clear karke naya satellite GPS signal liya ja raha hai (wait 3–9 sec)…';
    }
    await new Promise((r) => setTimeout(r, 80));
    const [, pos] = await Promise.all([
      syncZonesFromServer().catch(() => null),
      getLocation(true),
    ]);
    state.lastPos = pos;
    renderLocationDetails();
  } catch (e) {
    renderLocationDetails();
    if ($('geoBadge')) {
      $('geoBadge').className = 'pill p-bad';
      $('geoBadge').textContent = 'GPS Error';
    }
    if ($('geoDetail')) {
      $('geoDetail').innerHTML = `📱 <strong>Your Live Phone GPS:</strong> <span style="color:#991b1b">${esc(e.message)}</span>`;
    }
  }
}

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

if ($('empPhotoInput')) {
  $('empPhotoInput').onchange = async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    try {
      showMsg($('photoMsg'), 'Compressing photo (< 50KB) & uploading...');
      const compressed = await compressPhotoUnder50KB(file);
      await api('/api/employee/profile/photo', {
        method: 'PUT',
        body: JSON.stringify({ photo: compressed }),
      });
      if ($('empAvatarTop')) $('empAvatarTop').src = compressed;
      const kb = Math.round((compressed.length * 0.75) / 1024);
      showMsg($('photoMsg'), `✅ Profile photo updated! (${kb} KB)`);
    } catch (e) {
      showMsg($('photoMsg'), e.message, true);
    }
  };
}

async function enterDash() {
  try {
    const me = await api('/api/employee/me', { noCache: true });
    $('loginCard').classList.add('hidden');
    $('dashView').classList.remove('hidden');

    $('userName').textContent = me.employee.name;
    $('userMeta').textContent = `${me.employee.employeeId} • ${me.tenant.orgName} (${me.tenant.tenantCode})`;
    if ($('empAvatarTop')) $('empAvatarTop').src = me.employee.photo || './icon-192.png';

    const okEnter = applyZonesAndFeatures(me);
    if (okEnter === false) return;

    const feats = (me.tenant && me.tenant.features) || {};
    const allowIn = feats.employeeCheckIn !== false;
    const allowOut = feats.employeeCheckOut !== false;
    if (!allowIn || !allowOut) {
      showMsg($('actionMsg'), `${!allowIn ? 'Check-In' : ''}${!allowIn && !allowOut ? ' & ' : ''}${!allowOut ? 'Check-Out' : ''} is currently disabled by Developer Admin.`, true);
    }

    const tb = $('trialBanner');
    if (me.tenant.plan === 'trial') {
      tb.classList.remove('hidden');
      tb.textContent = `⏱️ Free Trial: ${me.tenant.remainingDays} day(s) remaining. Some features (Leave, Selfie) require Paid Plan.`;
    } else {
      tb.classList.add('hidden');
    }

    startLiveGpsWatch();
    await loadHistory();
    refreshGps();
  } catch (e) {
    $('logoutBtn').click();
    showMsg($('loginMsg'), e.message, true);
  }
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

async function loadHistory() {
  const data = await api('/api/employee/attendance/history', { noCache: true });
  const todayIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const cutoffDate = new Date(`${todayIso}T12:00:00Z`);
  cutoffDate.setUTCDate(cutoffDate.getUTCDate() - 29);
  const cutoffIso = cutoffDate.toISOString().slice(0, 10);

  const monthRows = (data.history || [])
    .filter((h) => {
      const iso = toIsoDateIST(h.date);
      return iso && iso >= cutoffIso && iso <= todayIso;
    })
    .sort((a, b) => toIsoDateIST(b.date).localeCompare(toIsoDateIST(a.date)));

  const present = monthRows.filter((h) => h.status === 'Present' || h.status === 'Half CL').length;
  const late = monthRows.filter((h) => Number(h.late_minutes || 0) > 0 || h.status === 'Pending approval').length;
  const absent = monthRows.filter((h) => h.status === 'Absent').length;

  if ($('histSummary')) {
    $('histSummary').innerHTML = `
      <div style="background:#dcfce7;color:#166534;padding:8px;border-radius:10px;text-align:center;font-size:11px"><div style="font-size:18px;font-weight:800">${present}</div>Present</div>
      <div style="background:#fef3c7;color:#92400e;padding:8px;border-radius:10px;text-align:center;font-size:11px"><div style="font-size:18px;font-weight:800">${late}</div>Late</div>
      <div style="background:#fee2e2;color:#991b1b;padding:8px;border-radius:10px;text-align:center;font-size:11px"><div style="font-size:18px;font-weight:800">${absent}</div>Absent</div>`;
  }

  $('histList').innerHTML = monthRows.length
    ? monthRows
        .map((h) => {
          const lateMin = Number(h.late_minutes || 0);
          const otMin = Number(h.overtime_minutes || 0);
          const zoneInfo = h.in_zone_name ? `${h.in_zone_name}${h.in_distance_m != null ? ` (${Math.round(h.in_distance_m)}m)` : ''}` : (h.manual ? 'Manual' : '');
          const extra = [
            lateMin > 0 ? `Late: ${lateMin}m` : '',
            otMin > 0 ? `OT: ${otMin}m` : '',
            zoneInfo,
          ].filter(Boolean).join(' • ');
          return `<div class="hist-item">
            <div>
              <strong>${esc(fmtDateIN(toIsoDateIST(h.date)))}</strong>
              <div class="muted">In: ${esc(h.in_time ? fmtTimeIST(h.in_time) : '—')} IST | Out: ${esc(h.out_time ? fmtTimeIST(h.out_time) : '—')} IST</div>
              ${extra ? `<div class="muted" style="font-size:11px;margin-top:2px">${esc(extra)}</div>` : ''}
            </div>
            <span class="pill ${h.status === 'Present' ? 'p-ok' : h.status === 'Pending approval' || h.status === 'Half CL' ? 'p-warn' : 'p-bad'}">${esc(h.status)}</span>
          </div>`;
        })
        .join('')
    : '<div class="muted">Pichhle 1 mahine (30 days) mein koi punching record nahi mila.</div>';
}

if ($('refreshHistBtn')) $('refreshHistBtn').onclick = () => loadHistory();

$('refreshGpsBtn').onclick = refreshGps;

$('checkInBtn').onclick = async () => {
  try {
    // Always sync latest Software Office Locations AND fresh Phone GPS before validating!
    const [pos] = await Promise.all([
      getLocation(false),
      syncZonesFromServer().catch(() => null),
    ]);
    state.lastPos = pos;
    renderLocationDetails();

    const targetZones = getSelectedZones();
    const check = checkClientGeofence(pos, targetZones);
    if (!check.ok) {
      showMsg($('actionMsg'), check.message, true);
      showPopup('Check-In Failed', check.message, true);
      return;
    }

    const nowIst = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).format(new Date());
    const initText = `Time: ${nowIst} IST • ${check.zoneName} (${Math.round(check.distanceMeters)}m)\nSyncing to server...`;
    showPopup('Checked In Successfully!', initText, false);
    showMsg($('actionMsg'), `✅ Checked In at ${nowIst} IST (${check.zoneName}, ${Math.round(check.distanceMeters)}m). Syncing...`);

    const punchPayload = {
      latitude: pos.latitude,
      longitude: pos.longitude,
      accuracy: Math.min(Number(pos.accuracy || 10), 25),
    };

    api('/api/employee/attendance/check-in', { method: 'POST', body: JSON.stringify(punchPayload) })
      .then((res) => {
        const doneText = `Time: ${nowIst} IST • ${res.geo.zoneName} (${Math.round(res.geo.distanceMeters)}m)\nStatus: ${res.policy.status} • Synced!`;
        if ($('empPopupBody')) $('empPopupBody').textContent = doneText;
        showMsg($('actionMsg'), `✅ Checked in & synced! Status: ${res.policy.status} (${Math.round(res.geo.distanceMeters)}m from ${res.geo.zoneName}).`);
        loadHistory();
      })
      .catch((e) => {
        showPopup('Sync Failed', e.message, true);
        showMsg($('actionMsg'), e.message, true);
      });
  } catch (e) {
    showMsg($('actionMsg'), e.message, true);
    showPopup('GPS Error', e.message, true);
  }
};

$('checkOutBtn').onclick = async () => {
  try {
    const [pos] = await Promise.all([
      getLocation(false),
      syncZonesFromServer().catch(() => null),
    ]);
    state.lastPos = pos;
    renderLocationDetails();

    const checkOutGeo = checkClientGeofence(pos, getSelectedZones());
    if (!checkOutGeo.ok) {
      showMsg($('actionMsg'), checkOutGeo.message, true);
      showPopup('Check-Out Failed', checkOutGeo.message, true);
      return;
    }
    const punchPayload = {
      latitude: pos.latitude,
      longitude: pos.longitude,
      accuracy: Math.min(Number(pos.accuracy || 10), 25),
    };
    const res = await api('/api/employee/attendance/check-out', { method: 'POST', body: JSON.stringify(punchPayload) });
    showPopup('Checked Out Successfully!', `Status: ${res.policy.status}`, false);
    showMsg($('actionMsg'), `Checked out! Status: ${res.policy.status}`);
    loadHistory();
  } catch (e) {
    if (String(e.message).includes('0.5 CL')) {
      if (confirm(`${e.message}\n\nProceed with Half CL checkout?`)) {
        const res = await api('/api/employee/attendance/check-out', {
          method: 'POST',
          body: JSON.stringify({
            latitude: state.lastPos.latitude,
            longitude: state.lastPos.longitude,
            accuracy: Math.min(Number(state.lastPos.accuracy || 10), 25),
            earlyCheckoutConfirmed: true,
          }),
        });
        showPopup('Checked Out (Half CL)', `Status: ${res.policy.status}`, false);
        showMsg($('actionMsg'), `Checked out with Half CL (${res.policy.status}).`);
        loadHistory();
        return;
      }
    }
    showMsg($('actionMsg'), e.message, true);
    showPopup('Check-Out Failed', e.message, true);
  }
};

$('applyLeaveBtn').onclick = async () => {
  try {
    await api('/api/employee/leaves', {
      method: 'POST',
      body: JSON.stringify({
        type: 'CL',
        fromDate: $('lFrom').value,
        toDate: $('lTo').value || $('lFrom').value,
        days: 1,
        reason: $('lReason').value.trim(),
      }),
    });
    showMsg($('leaveMsg'), 'Leave application submitted.');
    $('lReason').value = '';
  } catch (e) {
    showMsg($('leaveMsg'), e.message, true);
  }
};

// Auto-sync Software Office Location whenever app comes to foreground or every 30s while open
window.addEventListener('focus', () => {
  if (token) syncZonesFromServer().catch(() => {});
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && token) {
    syncZonesFromServer().catch(() => {});
    startLiveGpsWatch();
  }
});
setInterval(() => {
  if (token && document.visibilityState === 'visible') {
    syncZonesFromServer().catch(() => {});
  }
}, 30000);

if ('serviceWorker' in navigator) {
  let refreshingSw = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshingSw) return;
    refreshingSw = true;
    window.location.reload();
  });
  navigator.serviceWorker
    .register('./sw.js?v=9')
    .then((reg) => {
      reg.update().catch(() => {});
    })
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

// Auto-fill Org Code & Employee ID when opened from Employee QR Code
try {
  const qs = new URLSearchParams(window.location.search);
  const qOrg = qs.get('org');
  const qEmp = qs.get('emp');
  if (qOrg && $('orgCode')) $('orgCode').value = qOrg.trim().toUpperCase();
  if (qEmp && $('empId')) $('empId').value = qEmp.trim().toUpperCase();
  if (qOrg && qEmp && $('empPin')) $('empPin').focus();
} catch {}

if (token) enterDash();
