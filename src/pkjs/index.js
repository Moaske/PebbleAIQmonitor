// Air Quality - PebbleKit JS companion
// On each REQUEST from the watch: get GPS location, reverse-geocode it to a
// friendly place name, fetch Open-Meteo air-quality (current + hourly) and
// Open-Meteo weather (for temperature) in parallel, then send everything
// back to the watch in one AppMessage.
//
// Data source (setting "auto", the default): the OpenMeteo plugin (v1.3 or
// newer, installed in the Pebble app) supplies EVERYTHING - place name, current
// readings, the 24 h hourly forecast and the pollen graph - and no GPS or
// internet request is needed from this app. If the plugin is missing, too old,
// slow or failing, the app falls back to Open-Meteo directly (GPS + BigDataCloud
// + Open-Meteo), so it never depends on the plugin.
//
// Settings page: Clay (see config.js), driven manually so values are kept in
// localStorage, same pattern as WindSock.

var Clay = require('@rebble/clay');
var buildClayConfig = require('./config');

var NO_DATA = -999; // sentinel the watch renders as "--"

var PLUGIN_UUID = '25dadbd3-f061-44c3-b6c2-5d657aa9d2d0';
var PLUGIN_URL = 'https://apps.repebble.com/openmeteo_13d06d4a933e4bbab47c8756';
var PLUGIN_WAIT_MS = 6000;               // how long to wait for the plugin before falling back
var PLUGIN_MAX_AGE_MS = 35 * 60 * 1000;  // plugin refreshes every ~30 min; older data is not reused
var PLUGIN_RETRY_AFTER_ERROR_MS = 5 * 60 * 1000;

var DEFAULT_DATA_SOURCE = 'auto';  // 'auto' = plugin when available, else Open-Meteo direct
var DEFAULT_THEME = 'light';

// ---------------------------------------------------------------- storage

function lsGet(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}

function lsSet(key, value) {
  try { localStorage.setItem(key, value); } catch (e) { /* ignore */ }
}

// Clay wants a storage object; wrap localStorage so a flaky WebView (some iOS
// versions) degrades to memory instead of breaking the settings page.
var clayStorage = (function () {
  var mem = {};
  return {
    getItem: function (k) {
      try { var v = localStorage.getItem(k); if (v !== null) return v; } catch (e) { /* fall through */ }
      return mem.hasOwnProperty(k) ? mem[k] : null;
    },
    setItem: function (k, v) {
      mem[k] = String(v);
      try { localStorage.setItem(k, v); } catch (e) { /* memory copy is enough */ }
    },
    removeItem: function (k) {
      delete mem[k];
      try { localStorage.removeItem(k); } catch (e) { /* ignore */ }
    },
    clear: function () { mem = {}; }
  };
})();

function getDataSourceSetting() {
  var v = lsGet('data_source');
  return (v === 'auto' || v === 'direct') ? v : DEFAULT_DATA_SOURCE;
}

function getThemeSetting() {
  var v = lsGet('theme');
  return (v === 'light' || v === 'dark') ? v : DEFAULT_THEME;
}

function darkModeValue() {
  return getThemeSetting() === 'dark' ? 1 : 0;
}

function pad(n) {
  return n < 10 ? '0' + n : '' + n;
}

function sendError(code) {
  Pebble.sendAppMessage(
    { 'ERROR': code },
    function() {},
    function(e) { console.log('Failed to send error: ' + JSON.stringify(e)); }
  );
}

function r(v) {
  return (v === null || v === undefined) ? NO_DATA : Math.round(v);
}

function r10(v) {
  // one implied decimal place, e.g. 5.2 -> 52
  return (v === null || v === undefined) ? NO_DATA : Math.round(v * 10);
}

function nowLocalIso() {
  var now = new Date();
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' +
         pad(now.getDate()) + 'T' + pad(now.getHours()) + ':00';
}

function findStartIdx(times) {
  var nowIso = nowLocalIso();
  var startIdx = times.indexOf(nowIso);
  if (startIdx === -1) {
    startIdx = 0;
    var now = new Date();
    for (var i = 0; i < times.length; i++) {
      if (new Date(times[i]) >= now) { startIdx = i; break; }
    }
  }
  return startIdx;
}

function buildCurrentPayload(aq, weather) {
  var c = aq.current;
  var fields = [
    r(c.pm2_5), r(c.pm10), r(c.nitrogen_dioxide), r(c.ozone),
    r(weather.current.temperature_2m), r10(c.uv_index),
    r(c.european_aqi_pm2_5), r(c.european_aqi_pm10),
    r(c.european_aqi_nitrogen_dioxide), r(c.european_aqi_ozone),
    r(c.european_aqi)
  ];
  return fields.join(',');
}

function buildForecastPayload(aq, weather, startIdx) {
  var times = aq.hourly.time;
  var pm25 = aq.hourly.pm2_5, pm10 = aq.hourly.pm10;
  var no2 = aq.hourly.nitrogen_dioxide, o3 = aq.hourly.ozone;
  var uv = aq.hourly.uv_index;
  var temp = weather.hourly.temperature_2m;

  var endIdx = Math.min(startIdx + 24, times.length, temp.length);
  var rows = [];
  for (var j = startIdx; j < endIdx; j++) {
    var hour = parseInt(times[j].substring(11, 13), 10);
    rows.push([
      hour, r(pm25[j]), r(pm10[j]), r(no2[j]), r(o3[j]), r(temp[j]), r10(uv[j])
    ].join(','));
  }
  return rows.join('|');
}

function buildGraphPayload(aq, startIdx) {
  var times = aq.hourly.time;
  var alder = aq.hourly.alder_pollen;
  var birch = aq.hourly.birch_pollen;
  var olive = aq.hourly.olive_pollen;
  var grass = aq.hourly.grass_pollen;
  var mugwort = aq.hourly.mugwort_pollen;
  var ragweed = aq.hourly.ragweed_pollen;

  var endIdx = Math.min(startIdx + 24, times.length);
  var rows = [];
  var seasonActive = false;

  for (var j = startIdx; j < endIdx; j++) {
    var treesVal = sumSpecies([
      alder ? alder[j] : null, birch ? birch[j] : null, olive ? olive[j] : null
    ]);
    var grassVal = sumSpecies([grass ? grass[j] : null]);
    var weedsVal = sumSpecies([mugwort ? mugwort[j] : null, ragweed ? ragweed[j] : null]);

    if (treesVal !== null || grassVal !== null || weedsVal !== null) seasonActive = true;

    var hour = parseInt(times[j].substring(11, 13), 10);
    rows.push([
      hour,
      treesVal === null ? 0 : treesVal,
      grassVal === null ? 0 : grassVal,
      weedsVal === null ? 0 : weedsVal
    ].join(','));
  }

  return { season: seasonActive, payload: rows.join('|') };
}

// Sums whichever of the given species values are non-null. Returns null
// (not 0) if every value in the group is null/undefined, so a fully-absent
// category can be distinguished from a genuinely-zero one.
function sumSpecies(values) {
  var anyData = false;
  var total = 0;
  for (var i = 0; i < values.length; i++) {
    var v = values[i];
    if (v !== null && v !== undefined) {
      anyData = true;
      total += v;
    }
  }
  return anyData ? Math.round(total) : null;
}

function buildPollenCategoryPayload(aq) {
  var c = aq.current;
  var trees = sumSpecies([c.alder_pollen, c.birch_pollen, c.olive_pollen]);
  var grass = sumSpecies([c.grass_pollen]);
  var weeds = sumSpecies([c.mugwort_pollen, c.ragweed_pollen]);

  return [
    trees === null ? NO_DATA : trees,
    grass === null ? NO_DATA : grass,
    weeds === null ? NO_DATA : weeds
  ].join(',');
}

// ---------------------------------------------------------------- plugin source

var PLUGIN_SOURCES = {
  weather: {
    category: 'weather', item: 'location',
    properties: ['name', 'temperature', 'uv_index', 'utc_offset', 'hourly_temperature']
  },
  air: {
    category: 'air', item: 'quality',
    properties: ['european_aqi', 'pm2_5', 'pm10', 'nitrogen_dioxide', 'ozone',
                 'european_aqi_pm2_5', 'european_aqi_pm10', 'european_aqi_nitrogen_dioxide', 'european_aqi_ozone',
                 'hourly_pm2_5', 'hourly_pm10', 'hourly_nitrogen_dioxide', 'hourly_ozone']
  },
  pollen: {
    category: 'pollen', item: 'forecast',
    properties: ['available', 'trees', 'grass', 'weeds', 'hourly_trees', 'hourly_grass', 'hourly_weeds']
  }
};

var pluginState = {};
Object.keys(PLUGIN_SOURCES).forEach(function (k) {
  pluginState[k] = { subscribed: false, latest: null, latestAt: 0, lastErrorAt: 0, waiters: [] };
});

// 'ok' | 'outdated' | 'missing' | 'error' | 'unsupported' - remembered so the
// settings page can show it and offer the right button.
function setPluginStatus(status, detail) {
  lsSet('plugin_status', status);
  lsSet('plugin_status_detail', detail || '');
}

function getPluginStatus() {
  var s = lsGet('plugin_status');
  return (s === 'ok' || s === 'outdated' || s === 'missing' || s === 'error' || s === 'unsupported') ? s : 'unknown';
}

function pluginSupported() {
  return typeof Pebble.subscribeToSource === 'function';
}

function flushWaiters(key, result) {
  var list = pluginState[key].waiters;
  pluginState[key].waiters = [];
  for (var i = 0; i < list.length; i++) {
    list[i](result);
  }
}

function propNumber(props, name) {
  var p = props && props[name];
  var v = p && p.numericValue && p.numericValue.value;
  return typeof v === 'number' ? v : null;
}

function propText(props, name) {
  var p = props && props[name];
  if (!p) return null;
  if (p.longText && p.longText.text) return p.longText.text;
  if (p.shortText && p.shortText.text) return p.shortText.text;
  return null;
}

// One hourly series from the plugin: {start, step, values}, or null.
function readSeries(props, name) {
  var prop = props && props[name];
  if (!prop) return null;
  var s = prop.series || prop;
  var nv = s.numericValue;
  if (!nv || !nv.values || !nv.values.length) return null;
  var start = typeof s.start === 'number' ? s.start : prop.start;
  if (typeof start !== 'number') {
    // The plugin's hourly series begin at local midnight today.
    var midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    start = Math.round(midnight.getTime() / 1000);
  }
  return { start: start, step: s.stepSec || prop.stepSec || 3600, values: nv.values };
}

function handlePluginData(key, data) {
  var st = pluginState[key];
  var inst = data && data.instances && data.instances[0];
  var props = inst && inst.properties;
  if (!props) {
    st.latest = null;
    flushWaiters(key, null);
    return;
  }
  // Plugin versions before 1.3 have no hourly air quality - treat as
  // "outdated" so the settings page offers the update.
  if (key === 'air' && !readSeries(props, 'hourly_pm2_5')) {
    console.log('OpenMeteo plugin answered, but without hourly air quality - update the plugin to 1.3');
    setPluginStatus('outdated');
    lsSet('plugin_outdated_at', String(Date.now()));
    st.latest = null;
    flushWaiters(key, null);
    return;
  }
  if (key === 'air') setPluginStatus('ok');
  st.latest = props;
  st.latestAt = Date.now();
  flushWaiters(key, props);
}

function handlePluginError(key, err) {
  var st = pluginState[key];
  var code = (err && err.code) || 'UNKNOWN';
  var message = (err && err.message) || '';
  console.log('OpenMeteo plugin error (' + key + '): ' + code + ' ' + message);
  st.subscribed = false;   // allow a fresh subscribe later
  st.lastErrorAt = Date.now();
  st.latest = null;
  // Pollen is Europe-only and optional: its failure never changes the status.
  if (key !== 'pollen') {
    if (/open-meteo|network|timeout/i.test(message)) {
      // Installed but could not reach the internet: not a "missing plugin" case.
    } else if (code === 'PERMISSION_DENIED') {
      setPluginStatus('error', code);
    } else {
      setPluginStatus('missing', code);
    }
  }
  flushWaiters(key, null);
}

function ensurePluginSubscription(key) {
  var st = pluginState[key];
  if (st.subscribed) return;
  if (!pluginSupported()) {
    setPluginStatus('unsupported');
    return;
  }
  st.subscribed = true;
  var def = PLUGIN_SOURCES[key];
  try {
    Pebble.subscribeToSource({
      plugin: PLUGIN_UUID,
      category: def.category,
      item: def.item,
      properties: def.properties,
      onData: function (data) { handlePluginData(key, data); },
      onError: function (err) { handlePluginError(key, err); }
    });
  } catch (e) {
    console.log('subscribeToSource threw: ' + e);
    st.subscribed = false;
    st.lastErrorAt = Date.now();
    if (key !== 'pollen') setPluginStatus('missing', 'EXCEPTION');
  }
}

// Calls back with the plugin's properties for one source, or null if the
// plugin is unavailable or does not answer within PLUGIN_WAIT_MS.
function getPluginProps(key, callback) {
  var st = pluginState[key];
  if (!pluginSupported()) {
    setPluginStatus('unsupported');
    callback(null);
    return;
  }
  if (st.latest && (Date.now() - st.latestAt) < PLUGIN_MAX_AGE_MS) {
    callback(st.latest);
    return;
  }
  if (st.lastErrorAt && (Date.now() - st.lastErrorAt) < PLUGIN_RETRY_AFTER_ERROR_MS && !st.subscribed) {
    callback(null); // failed very recently - don't make the user wait again
    return;
  }

  var done = false;
  var timer = setTimeout(function () {
    if (done) return;
    done = true;
    console.log('OpenMeteo plugin (' + key + ') did not answer in time; falling back');
    callback(null);
  }, PLUGIN_WAIT_MS);
  st.waiters.push(function (result) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    callback(result);
  });
  ensurePluginSubscription(key);
}

// Asks all three plugin sources in parallel and calls back once with
// {weather, air, pollen} (each a properties object or null).
function getPluginBundle(callback) {
  var bundle = { weather: null, air: null, pollen: null };
  var pending = 3;
  Object.keys(bundle).forEach(function (key) {
    getPluginProps(key, function (props) {
      bundle[key] = props;
      pending--;
      if (pending === 0) callback(bundle);
    });
  });
}

function hourAt(timeSec, offsetMin) {
  if (typeof offsetMin === 'number') {
    var s = timeSec + offsetMin * 60;
    return Math.floor((((s % 86400) + 86400) % 86400) / 3600);
  }
  return new Date(timeSec * 1000).getHours();
}

function seriesValue(series, j) {
  var v = series && series.values[j];
  return typeof v === 'number' ? v : null;
}

// Builds the full AppMessage from the plugin bundle. Throws when the plugin
// lacks what the app needs, so the caller falls back to Open-Meteo direct.
function buildMessageFromPlugin(b) {
  if (!b.air || !b.weather) throw new Error('PLUGIN_INCOMPLETE');
  var a = b.air, w = b.weather;

  var pm25 = propNumber(a, 'pm2_5'), pm10 = propNumber(a, 'pm10');
  var no2 = propNumber(a, 'nitrogen_dioxide'), o3 = propNumber(a, 'ozone');
  var overall = propNumber(a, 'european_aqi');
  var temp = propNumber(w, 'temperature');
  if (pm25 === null || overall === null || temp === null) throw new Error('NO_CURRENT');

  var current = [
    r(pm25), r(pm10), r(no2), r(o3), r(temp), r10(propNumber(w, 'uv_index')),
    r(propNumber(a, 'european_aqi_pm2_5')), r(propNumber(a, 'european_aqi_pm10')),
    r(propNumber(a, 'european_aqi_nitrogen_dioxide')), r(propNumber(a, 'european_aqi_ozone')),
    r(overall)
  ].join(',');

  var offsetMin = propNumber(w, 'utc_offset');
  var hp25 = readSeries(a, 'hourly_pm2_5'), hp10 = readSeries(a, 'hourly_pm10');
  var hno2 = readSeries(a, 'hourly_nitrogen_dioxide'), ho3 = readSeries(a, 'hourly_ozone');
  var htemp = readSeries(w, 'hourly_temperature');
  if (!hp25 || !hp10 || !hno2 || !ho3) throw new Error('NO_HOURLY');

  var step = hp25.step;
  var idx = Math.floor((Date.now() / 1000 - hp25.start) / step);
  if (idx < 0) idx = 0;
  var end = Math.min(idx + 24, hp25.values.length);

  // Forecast rows: hour,pm25,pm10,no2,o3,temp,uv10 (temp/uv are not shown on
  // the forecast screen any more; sent as "no data" when absent).
  var rows = [];
  for (var j = idx; j < end; j++) {
    var tempH = htemp ? seriesValue(htemp, j) : null;
    rows.push([
      hourAt(hp25.start + j * step, offsetMin),
      r(seriesValue(hp25, j)), r(seriesValue(hp10, j)), r(seriesValue(hno2, j)), r(seriesValue(ho3, j)),
      r(tempH), NO_DATA
    ].join(','));
  }
  if (!rows.length) throw new Error('NO_ROWS');

  // Pollen: graph + category values (Europe, in season). A missing pollen
  // source or property simply means "no pollen data", like the direct path.
  var season = false, graphRows = [];
  var pollenCategory = [NO_DATA, NO_DATA, NO_DATA].join(',');
  if (b.pollen) {
    var p = b.pollen;
    pollenCategory = [r(propNumber(p, 'trees')), r(propNumber(p, 'grass')), r(propNumber(p, 'weeds'))].join(',');
    var ht = readSeries(p, 'hourly_trees'), hg = readSeries(p, 'hourly_grass'), hw = readSeries(p, 'hourly_weeds');
    if (ht || hg || hw) {
      var ref = ht || hg || hw;
      var pidx = Math.floor((Date.now() / 1000 - ref.start) / ref.step);
      if (pidx < 0) pidx = 0;
      var pend = Math.min(pidx + 24, ref.values.length);
      for (var k = pidx; k < pend; k++) {
        var tv = seriesValue(ht, k), gv = seriesValue(hg, k), wv = seriesValue(hw, k);
        if (tv !== null || gv !== null || wv !== null) season = true;
        graphRows.push([
          hourAt(ref.start + k * ref.step, offsetMin),
          tv === null ? 0 : Math.round(tv),
          gv === null ? 0 : Math.round(gv),
          wv === null ? 0 : Math.round(wv)
        ].join(','));
      }
    }
  }

  return {
    'LOCATION_NAME': propText(w, 'name') || 'Unknown location',
    'CURRENT_DATA': current,
    'FORECAST_DATA': rows.join('|'),
    'POLLEN_SEASON': season ? 1 : 0,
    'GRAPH_DATA': graphRows.join('|'),
    'POLLEN_CATEGORY_DATA': pollenCategory,
    'DARK_MODE': darkModeValue()
  };
}

function sendFromPlugin(bundle) {
  var message = buildMessageFromPlugin(bundle);
  Pebble.sendAppMessage(
    message,
    function () { console.log('Air quality data sent (OpenMeteo plugin)'); },
    function (e) { console.log('Send failed: ' + JSON.stringify(e)); }
  );
}

function fetchLocationName(lat, lon, callback) {
  var url = 'https://api.bigdatacloud.net/data/reverse-geocode-client' +
            '?latitude=' + lat + '&longitude=' + lon + '&localityLanguage=en';
  var xhr = new XMLHttpRequest();
  xhr.onload = function() {
    if (xhr.status === 200) {
      try {
        var data = JSON.parse(xhr.responseText);
        var name = data.locality || data.city || data.principalSubdivision || 'Unknown location';
        callback(name);
      } catch (e) {
        callback('Unknown location');
      }
    } else {
      callback('Unknown location');
    }
  };
  xhr.onerror = function() { callback('Unknown location'); };
  xhr.timeout = 10000;
  xhr.ontimeout = function() { callback('Unknown location'); };
  xhr.open('GET', url);
  xhr.send();
}

function fetchAirQuality(lat, lon, callback) {
  var url = 'https://air-quality-api.open-meteo.com/v1/air-quality' +
            '?latitude=' + lat + '&longitude=' + lon +
            '&current=pm2_5,pm10,nitrogen_dioxide,ozone,uv_index,european_aqi,' +
            'european_aqi_pm2_5,european_aqi_pm10,european_aqi_nitrogen_dioxide,european_aqi_ozone,' +
            'alder_pollen,birch_pollen,grass_pollen,mugwort_pollen,olive_pollen,ragweed_pollen' +
            '&hourly=pm2_5,pm10,nitrogen_dioxide,ozone,uv_index,' +
            'alder_pollen,birch_pollen,grass_pollen,mugwort_pollen,olive_pollen,ragweed_pollen' +
            '&timezone=auto&forecast_days=2';

  var xhr = new XMLHttpRequest();
  xhr.onload = function() {
    if (xhr.status === 200) {
      try {
        callback(null, JSON.parse(xhr.responseText));
      } catch (e) {
        callback('PARSE_ERR');
      }
    } else {
      callback('HTTP_' + xhr.status);
    }
  };
  xhr.onerror = function() { callback('NET_ERR'); };
  xhr.timeout = 15000;
  xhr.ontimeout = function() { callback('TIMEOUT'); };
  xhr.open('GET', url);
  xhr.send();
}

function fetchWeather(lat, lon, callback) {
  var url = 'https://api.open-meteo.com/v1/forecast' +
            '?latitude=' + lat + '&longitude=' + lon +
            '&current=temperature_2m&hourly=temperature_2m' +
            '&temperature_unit=celsius&timezone=auto&forecast_days=2';

  var xhr = new XMLHttpRequest();
  xhr.onload = function() {
    if (xhr.status === 200) {
      try {
        callback(null, JSON.parse(xhr.responseText));
      } catch (e) {
        callback('PARSE_ERR');
      }
    } else {
      callback('HTTP_' + xhr.status);
    }
  };
  xhr.onerror = function() { callback('NET_ERR'); };
  xhr.timeout = 15000;
  xhr.ontimeout = function() { callback('TIMEOUT'); };
  xhr.open('GET', url);
  xhr.send();
}

// Request entry point: plugin first (when selected), Open-Meteo direct as the
// fallback - and as the only source when "direct" is chosen.
function handleRequest() {
  console.log('REQUEST: source=' + getDataSourceSetting() + ' plugin=' + getPluginStatus());
  if (getDataSourceSetting() !== 'auto') {
    fetchAndSend();
    return;
  }
  // An old plugin only answers once per subscription, so waiting for it again
  // would just add the full wait to every refresh. While it is known to be
  // outdated (re-checked every 10 minutes, and flipped back to 'ok' as soon
  // as the updated plugin delivers data) go straight to Open-Meteo.
  var outdatedAt = parseInt(lsGet('plugin_outdated_at') || '0', 10);
  if (getPluginStatus() === 'outdated' && (Date.now() - outdatedAt) < 10 * 60 * 1000) {
    console.log('OpenMeteo plugin is outdated; using Open-Meteo direct');
    fetchAndSend();
    return;
  }
  getPluginBundle(function (bundle) {
    try {
      sendFromPlugin(bundle);
      return;
    } catch (e) {
      console.log('Plugin data unusable (' + e + '); falling back to Open-Meteo direct');
    }
    fetchAndSend();
  });
}

function fetchAndSend() {
  navigator.geolocation.getCurrentPosition(
    function(pos) {
      var lat = pos.coords.latitude.toFixed(4);
      var lon = pos.coords.longitude.toFixed(4);

      var locationName = null;
      var aqData = null, weatherData = null;
      var fetchErr = null;
      var pending = 3;

      function maybeSend() {
        pending--;
        if (pending > 0) { return; }
        if (fetchErr) {
          sendError(fetchErr);
          return;
        }

        var startIdx = findStartIdx(aqData.hourly.time);
        var graph = buildGraphPayload(aqData, startIdx);

        console.log('Source: Open-Meteo direct');

        Pebble.sendAppMessage(
          {
            'LOCATION_NAME': locationName || 'Unknown location',
            'CURRENT_DATA': buildCurrentPayload(aqData, weatherData),
            'FORECAST_DATA': buildForecastPayload(aqData, weatherData, startIdx),
            'POLLEN_SEASON': graph.season ? 1 : 0,
            'GRAPH_DATA': graph.payload,
            'POLLEN_CATEGORY_DATA': buildPollenCategoryPayload(aqData),
            'DARK_MODE': darkModeValue()
          },
          function() { console.log('Air quality data sent'); },
          function(e) { console.log('Send failed: ' + JSON.stringify(e)); }
        );
      }

      fetchLocationName(lat, lon, function(name) {
        locationName = name;
        maybeSend();
      });

      fetchAirQuality(lat, lon, function(err, data) {
        if (err) { fetchErr = err; } else { aqData = data; }
        maybeSend();
      });

      fetchWeather(lat, lon, function(err, data) {
        if (err) { fetchErr = err; } else { weatherData = data; }
        maybeSend();
      });
    },
    function() { sendError('GPS_ERR'); },
    { timeout: 15000, maximumAge: 60000, enableHighAccuracy: false }
  );
}

// ---------------------------------------------------------------- settings page (Clay)

function buildClay() {
  // Pre-fill the page with the saved values (Clay reads them from storage).
  clayStorage.setItem('clay-settings', JSON.stringify({
    DataSource: getDataSourceSetting(),
    Theme: getThemeSetting()
  }));

  var config = buildClayConfig({
    pluginStatus: getPluginStatus(),
    pluginUrl: PLUGIN_URL
  });
  return new Clay(config, null, { autoHandleEvents: false, storageImpl: clayStorage });
}

var activeClay = null;

Pebble.addEventListener('showConfiguration', function () {
  activeClay = buildClay();
  Pebble.openURL(activeClay.generateUrl());
});

function settingValue(raw, key) {
  var x = raw[key];
  return (x && typeof x === 'object' && 'value' in x) ? x.value : x;
}

Pebble.addEventListener('webviewclosed', function (e) {
  if (!e || !e.response) return;
  try {
    var clay = activeClay || buildClay();
    var raw = clay.getSettings(e.response, false);
    console.log('Settings saved: ' + JSON.stringify(raw));

    var before = getDataSourceSetting();
    var source = settingValue(raw, 'DataSource');
    if (source === 'auto' || source === 'direct') lsSet('data_source', source);

    var theme = settingValue(raw, 'Theme');
    if (theme === 'light' || theme === 'dark') lsSet('theme', theme);

    // Theme changes apply on the watch immediately, without a refetch.
    Pebble.sendAppMessage(
      { 'DARK_MODE': darkModeValue() },
      function () {},
      function (err) { console.log('Theme send failed: ' + JSON.stringify(err)); }
    );

    // A different data source: fetch and send fresh data right away, so the
    // watch updates without pressing Select.
    if (getDataSourceSetting() !== before) {
      handleRequest();
    }
  } catch (err) {
    console.log('Config parse error: ' + err);
  }
});

// ---------------------------------------------------------------- lifecycle

Pebble.addEventListener('ready', function() {
  console.log('Air Quality JS ready');
  // Check the plugin in the background on every start, whichever data source
  // is selected, so the status line on the settings page is always current
  // (e.g. right after the plugin was installed or updated).
  ensurePluginSubscription('weather');
  ensurePluginSubscription('air');
  ensurePluginSubscription('pollen');
});

Pebble.addEventListener('appmessage', function(e) {
  if (e.payload && e.payload.REQUEST) {
    handleRequest();
  }
});