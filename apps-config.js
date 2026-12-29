/**
 * Shared Backend Bridge for GitHub Pages (100% Serverless Google Sheets Backend)
 * Uses CORS-safe text/plain POST to Google Apps Script Web App.
 */
(function () {
  window.GIS_BACKEND_URL =
    window.GIS_BACKEND_URL ||
    localStorage.getItem('gisBackendUrl') ||
    'https://script.google.com/macros/s/AKfycbx-MY07UybulTWUYAej2PO8n31popka6e06nfsfXQUNv7-ojtA8FUGEi_P_9rMRsVFKQg/exec';

  var _memCache = new Map();
  var CACHE_TTL_MS = 60 * 1000; // 60s fast tab-switching cache

  window.gisClearCache = function () {
    _memCache.clear();
    try {
      Object.keys(sessionStorage).forEach(function (k) {
        if (k.indexOf('gisCache:') === 0) sessionStorage.removeItem(k);
      });
    } catch (e) {}
  };

  window.gisApi = async function gisApi(path, opts, token) {
    var options = opts || {};
    var method = String(options.method || 'GET').toUpperCase();
    var bodyObj = {};
    if (options.body) {
      try {
        bodyObj = typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
      } catch (e) {
        bodyObj = {};
      }
    }

    var backendUrl = String(window.GIS_BACKEND_URL || '').trim();
    var cacheKey = 'gisCache:' + (token || '').slice(-12) + ':' + path;

    // Clear cache on any write so data is always 100% fresh after edits
    if (method !== 'GET') {
      window.gisClearCache();
    } else if (!options.noCache) {
      var memHit = _memCache.get(cacheKey);
      if (memHit && Date.now() - memHit.t < CACHE_TTL_MS) {
        return memHit.d;
      }
      try {
        var ssRaw = sessionStorage.getItem(cacheKey);
        if (ssRaw) {
          var ssHit = JSON.parse(ssRaw);
          if (ssHit && Date.now() - ssHit.t < CACHE_TTL_MS) {
            _memCache.set(cacheKey, ssHit);
            return ssHit.d;
          }
        }
      } catch (e) {}
    }

    if (!backendUrl) {
      var headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
      if (token) headers.Authorization = 'Bearer ' + token;
      var localRes = await fetch(path, Object.assign({}, options, { headers: headers }));
      var localData = await localRes.json();
      if (!localRes.ok) {
        var err = new Error(localData.message || localData.error || 'Request failed');
        err.status = localRes.status;
        throw err;
      }
      return localData;
    }

    // Google Apps Script Web App (CORS-safe simple request)
    var res = await fetch(backendUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      body: JSON.stringify({
        method: method,
        path: path,
        token: token || '',
        body: bodyObj,
      }),
    });

    var text = await res.text();
    var data;
    try {
      data = JSON.parse(text);
    } catch (parseErr) {
      throw new Error('Backend returned unexpected response. Make sure Code.gs v2 is deployed as Web App (Anyone).');
    }

    if (data.ok === false || (data.httpStatus && data.httpStatus >= 400)) {
      var apiErr = new Error(data.message || data.error || 'Request failed');
      apiErr.status = data.httpStatus || 400;
      throw apiErr;
    }

    if (method === 'GET' && !options.noCache) {
      var entry = { t: Date.now(), d: data };
      _memCache.set(cacheKey, entry);
      try {
        sessionStorage.setItem(cacheKey, JSON.stringify(entry));
      } catch (e) {}
    }
    return data;
  };
})();
