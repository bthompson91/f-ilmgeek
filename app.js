// f/ilmgeek web — Sunny 16 light meter (weather + camera).
// A companion to the f/ilmgeek Pebble watchface. No framework, no build
// step, no external JS. The Sunny 16 logic is a direct port of
// ~/workspace/pebble-lensman2/src/c/main.c (prv_condition, prv_exposure).
'use strict';

// ---------- Tables (verbatim from main.c) ----------
var F_LABELS = ['1.4', '2', '2.8', '4', '5.6', '8', '11', '16', '22'];
// f_stops = 10 * 2*log2(f) for f = 1.4..22.
var F_STOPS = [10, 20, 30, 40, 50, 60, 69, 80, 89];
// iso_stops = 10 * log2(ISO) for ISO 100..1600.
var ISO_LABELS = ['100', '200', '400', '800', '1600'];
var ISO_STOPS = [66, 76, 86, 96, 106];
// Shutter table: label + t_stops (-10 * log2(t), t in seconds),
// fastest first (index 0 = 1/4000) to slowest (index 17 = 30s).
var SHUTTERS = [
  { label: '1/4000', t: 120 }, { label: '1/2000', t: 110 },
  { label: '1/1000', t: 100 }, { label: '1/500', t: 90 },
  { label: '1/250', t: 80 }, { label: '1/125', t: 70 },
  { label: '1/60', t: 59 }, { label: '1/30', t: 49 },
  { label: '1/15', t: 39 }, { label: '1/8', t: 30 },
  { label: '1/4', t: 20 }, { label: '1/2', t: 10 },
  { label: '1s', t: 0 }, { label: '2s', t: -10 },
  { label: '4s', t: -20 }, { label: '8s', t: -30 },
  { label: '15s', t: -39 }, { label: '30s', t: -49 }
];

// ---------- Settings ----------
var SETTINGS_KEY = 'febble-web-settings';
var DEFAULTS = {
  isoIdx: 0,    // 0..4 -> ISO 100..1600
  mode: 0,      // 0 Auto, 1 Aperture priority, 2 Shutter priority
  aperIdx: 5,   // locked aperture (Av): 0..8 -> f/1.4..f/22
  shutIdx: 5,   // locked shutter (Tv): 0..17 -> 1/4000..30s
  fminIdx: 0,   // widest aperture allowed (default f/1.4)
  fmaxIdx: 8,   // narrowest aperture allowed (default f/22)
  tslowIdx: 17, // slowest shutter allowed (default 30s)
  tfastIdx: 0   // fastest shutter allowed (default 1/4000)
};
var settings = loadSettings();

function loadSettings() {
  var s = {};
  var k;
  for (k in DEFAULTS) { s[k] = DEFAULTS[k]; }
  try {
    var stored = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) || 'null');
    if (stored) {
      for (k in stored) {
        if (k in s) { s[k] = stored[k]; }
      }
    }
  } catch (e) { /* corrupted storage: fall back to defaults */ }
  return validateSettings(s);
}

function validateSettings(s) {
  function num(v, lo, hi, dflt) {
    v = parseInt(v, 10);
    if (isNaN(v) || v < lo || v > hi) { return dflt; }
    return v;
  }
  s.isoIdx = num(s.isoIdx, 0, 4, 0);
  s.mode = num(s.mode, 0, 2, 0);
  s.aperIdx = num(s.aperIdx, 0, 8, 5);
  s.shutIdx = num(s.shutIdx, 0, 17, 5);
  s.fminIdx = num(s.fminIdx, 0, 8, 0);
  s.fmaxIdx = num(s.fmaxIdx, 0, 8, 8);
  s.tslowIdx = num(s.tslowIdx, 0, 17, 17);
  s.tfastIdx = num(s.tfastIdx, 0, 17, 0);
  // A flipped min/max just means they were picked in the other order.
  if (s.fminIdx > s.fmaxIdx) { var t = s.fminIdx; s.fminIdx = s.fmaxIdx; s.fmaxIdx = t; }
  if (s.tfastIdx > s.tslowIdx) { var u = s.tfastIdx; s.tfastIdx = s.tslowIdx; s.tslowIdx = u; }
  return s;
}

function saveSettings() {
  try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
}

// ---------- Sunny 16 core (port of prv_condition / prv_exposure) ----------
function nearestF(fStops) {
  var best = 0, bestDiff = 1000;
  for (var i = 0; i < 9; i++) {
    var d = Math.abs(fStops - F_STOPS[i]);
    if (d < bestDiff) { bestDiff = d; best = i; }
  }
  return best;
}

function nearestShutter(tStops) {
  var best = 0, bestDiff = 1000;
  for (var i = 0; i < 18; i++) {
    var d = Math.abs(tStops - SHUTTERS[i].t);
    if (d < bestDiff) { bestDiff = d; best = i; }
  }
  return best;
}

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

// Condition from the weather code, cloud cover, and where the sun is
// right now. nowMin is minutes since midnight (local). Returns
// { label, fIdx } — fIdx indexes F_LABELS / F_STOPS.
function condition(wcode, cloud, isDay, sunrise, sunset, nowMin) {
  var sr = sunrise, ss = sunset;
  var haveSun = (sr > 0 && ss > 0 && ss > sr);
  if (haveSun) {
    // Evening: sunset, then dusk deepening into night.
    if (nowMin >= ss - 15 && nowMin < ss + 15) return { label: 'SUNSET', fIdx: 3 };
    if (nowMin >= ss + 15 && nowMin < ss + 45) return { label: 'DUSK', fIdx: 2 };
    if (nowMin >= ss + 45 && nowMin < ss + 90) return { label: 'DUSK', fIdx: 1 };
    if (nowMin >= ss + 90 || nowMin < sr - 90) return { label: 'NIGHT', fIdx: 0 };
    // Morning: dawn brightening into sunrise.
    if (nowMin >= sr - 90 && nowMin < sr - 45) return { label: 'DAWN', fIdx: 1 };
    if (nowMin >= sr - 45 && nowMin < sr - 15) return { label: 'DAWN', fIdx: 2 };
    if (nowMin >= sr - 15 && nowMin < sr + 15) return { label: 'SUNRISE', fIdx: 3 };
    // Golden hour: 15-60 min after sunrise / before sunset, clear-ish sky.
    if ((nowMin >= sr + 15 && nowMin < sr + 60) ||
        (nowMin >= ss - 60 && nowMin < ss - 15)) {
      if (wcode === 0) return { label: 'GOLDEN HOUR', fIdx: 6 };
      if (wcode === 1) return { label: 'GOLDEN HOUR', fIdx: 5 };
    }
  }
  // Daytime: Sunny 16 from the weather code.
  if (!haveSun && !isDay) return { label: 'NIGHT', fIdx: 0 };
  var code = wcode;
  if (code === 0) return { label: 'SUNNY', fIdx: 7 };
  if (code === 1) return { label: 'HAZY', fIdx: 6 };
  if (code === 2) return { label: 'CLOUDY', fIdx: 5 };
  if (code === 3) return cloud >= 90 ? { label: 'DULL', fIdx: 4 } : { label: 'OVERCAST', fIdx: 5 };
  if (code === 45 || code === 48) return { label: 'FOG', fIdx: 4 };
  if (code === 71 || code === 73 || code === 75 || code === 77 ||
      code === 85 || code === 86)
    return cloud < 50 ? { label: 'SNOW', fIdx: 8 } : { label: 'DULL', fIdx: 4 };
  if (code >= 51 && code <= 67) return { label: 'RAIN', fIdx: 4 };
  if (code >= 80 && code <= 82) return { label: 'RAIN', fIdx: 4 };
  if (code >= 95 && code <= 99) return { label: 'STORM', fIdx: 4 };
  return { label: 'OVERCAST', fIdx: 5 };
}

// Resolve an exposure from a light level (ev10 = 10 * EV at the chosen
// ISO, in the same x10 stop units as the C code) and the settings.
// autoFIdx is the f-stop Auto uses; when null, Auto derives the aperture
// from the light level instead (shutter stays 1/ISO).
// The limits bound the value the app PICKS (shutter in Av, aperture in
// Tv, both in Auto). A locked value is the user's explicit choice and
// is never clamped. Returns { fIdx, tIdx }.
function resolveExposure(ev10, autoFIdx, s) {
  var fIdx, tIdx;
  if (s.mode === 1) {
    // Aperture priority: aperture locked, shutter follows.
    fIdx = s.aperIdx;
    tIdx = nearestShutter(ev10 - F_STOPS[s.aperIdx]);
  } else if (s.mode === 2) {
    // Shutter priority: shutter locked, aperture follows.
    tIdx = s.shutIdx;
    fIdx = nearestF(ev10 - SHUTTERS[s.shutIdx].t);
  } else {
    // Auto: shutter 1/ISO (index 5 - ISO idx: 100 -> 1/125,
    // 200 -> 1/250, 400 -> 1/500, 800 -> 1/1000, 1600 -> 1/2000).
    tIdx = 5 - s.isoIdx;
    if (autoFIdx !== null && autoFIdx !== undefined) {
      fIdx = autoFIdx;
    } else {
      fIdx = nearestF(ev10 - SHUTTERS[tIdx].t);
    }
  }
  if (s.mode !== 1) { fIdx = clamp(fIdx, s.fminIdx, s.fmaxIdx); }
  if (s.mode !== 2) { tIdx = clamp(tIdx, s.tfastIdx, s.tslowIdx); }
  return { fIdx: fIdx, tIdx: tIdx };
}

// Sunny 16 Rule figure: ev10 from the condition's base f-stop, Auto uses it.
function weatherExposure(cond) {
  var ev10 = F_STOPS[cond.fIdx] + ISO_STOPS[settings.isoIdx];
  return resolveExposure(ev10, cond.fIdx, settings);
}

// ---------- Weather (Open-Meteo, no key) ----------
var FALLBACK_LAT = -37.8136, FALLBACK_LON = 144.9631; // Melbourne
var WEATHER_URL = 'https://api.open-meteo.com/v1/forecast';
var weather = null; // { wcode, cloud, isDay, temp, sunrise, sunset, updatedAt, fallback }
var weatherTimer = null, weatherRefetchTimer = null;

function timeToMinutes(iso) {
  // "2026-12-08T05:58" -> minutes since midnight (local, as returned).
  if (!iso || iso.length < 16) { return 0; }
  return parseInt(iso.substr(11, 2), 10) * 60 + parseInt(iso.substr(14, 2), 10);
}

function formatClock(mins) {
  // 24h, hour not zero-padded: "SUNRISE 5:58" (matches the watchface).
  return Math.floor(mins / 60) + ':' + ('0' + (mins % 60)).slice(-2);
}

function formatTime(date) {
  return ('0' + date.getHours()).slice(-2) + ':' + ('0' + date.getMinutes()).slice(-2);
}

function fetchWeatherAt(lat, lon, fallback) {
  var url = WEATHER_URL + '?latitude=' + lat + '&longitude=' + lon +
    '&current=weather_code,cloud_cover,is_day,temperature_2m' +
    '&daily=sunrise,sunset&timezone=auto';
  setStatus('Fetching weather…');
  fetch(url).then(function (resp) {
    if (!resp.ok) { throw new Error('HTTP ' + resp.status); }
    return resp.json();
  }).then(function (data) {
    if (!data || !data.current) { throw new Error('no current block'); }
    var cur = data.current, daily = data.daily || {};
    weather = {
      wcode: cur.weather_code,
      cloud: cur.cloud_cover,
      isDay: cur.is_day,
      temp: (typeof cur.temperature_2m !== 'undefined') ? Math.round(cur.temperature_2m) : null,
      sunrise: (daily.sunrise && daily.sunrise.length) ? timeToMinutes(daily.sunrise[0]) : 0,
      sunset: (daily.sunset && daily.sunset.length) ? timeToMinutes(daily.sunset[0]) : 0,
      updatedAt: new Date(),
      fallback: !!fallback,
      lat: lat, lon: lon
    };
    renderWeather();
  }).catch(function (err) {
    setStatus('Weather unavailable (' + err.message + '). Check your connection, then refresh.');
  });
}

function fetchWeather() {
  if (!navigator.geolocation) {
    fetchWeatherAt(FALLBACK_LAT, FALLBACK_LON, true);
    return;
  }
  navigator.geolocation.getCurrentPosition(
    function (pos) { fetchWeatherAt(pos.coords.latitude, pos.coords.longitude, false); },
    function () { fetchWeatherAt(FALLBACK_LAT, FALLBACK_LON, true); },
    { timeout: 15000, maximumAge: 600000 }
  );
}

function setStatus(text) {
  var el = document.getElementById('w-status');
  if (el) { el.textContent = text; }
}

function nowMinutes() {
  var d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

function nextSunEvent() {
  // Returns "SUNRISE 5:58" / "SUNSET 20:12" for the next event (as on
  // the watchface), or null when the sun times are unknown.
  if (!weather || !(weather.sunrise > 0 && weather.sunset > 0 && weather.sunset > weather.sunrise)) {
    return null;
  }
  var now = nowMinutes();
  if (now < weather.sunrise) return 'SUNRISE ' + formatClock(weather.sunrise);
  if (now < weather.sunset) return 'SUNSET ' + formatClock(weather.sunset);
  return 'SUNRISE ' + formatClock(weather.sunrise); // tomorrow's, same clock time
}

function renderWeather() {
  if (!weather) { return; }
  var cond = condition(weather.wcode, weather.cloud, weather.isDay,
    weather.sunrise, weather.sunset, nowMinutes());
  var exp = weatherExposure(cond);
  setText('w-fstop', 'f/' + F_LABELS[exp.fIdx]);
  setText('w-shutter', SHUTTERS[exp.tIdx].label);
  setText('w-iso', 'ISO ' + ISO_LABELS[settings.isoIdx]);
  setText('w-mode-tag', settings.mode === 1 ? 'Av' : (settings.mode === 2 ? 'Tv' : ''));
  var condLine = cond.label;
  if (weather.temp !== null && weather.temp !== undefined) { condLine += ' ' + weather.temp + '°'; }
  setText('w-cond', condLine);
  var sun = nextSunEvent();
  setText('w-sun', sun || '—');
  var status = 'Updated ' + formatTime(weather.updatedAt);
  if (weather.fallback) { status += ' · Melbourne (location unavailable)'; }
  setStatus(status);
}

// ---------- Camera ----------
var cameraStream = null;

// Whether the camera is actually running (a stream with a live track).
function cameraRunning() {
  if (!cameraStream) { return false; }
  var tracks = cameraStream.getVideoTracks();
  return !!(tracks && tracks.length && tracks[0].readyState !== 'ended');
}

// All five buttons are always visible in a single row of five, above the
// preview; which ones apply is shown with disabled, never hidden.
// Refresh weather is not a camera action, so it is never disabled here.
// Camera stopped: only Use camera is enabled. Camera running: Use camera
// is disabled and the other three camera buttons are enabled.
function syncCameraButtons() {
  var running = cameraRunning();
  var start = document.getElementById('cam-start');
  var stop = document.getElementById('cam-stop');
  var photo = document.getElementById('cam-photo');
  var poll = document.getElementById('cam-poll');
  if (start) { start.disabled = running; }
  if (stop) { stop.disabled = !running; }
  if (photo) {
    photo.disabled = !running;
    photo.textContent = (photoCaptureInFlight || photoCaptureQueue > 0)
      ? 'Taking photo…' : 'Meter with photo';
  }
  if (poll) { poll.disabled = !running; }
}

function showCamError(msg) {
  var el = document.getElementById('cam-error');
  el.textContent = msg;
  el.hidden = false;
}

function hideCamError() {
  var el = document.getElementById('cam-error');
  el.hidden = true;
  el.textContent = '';
}

function startCamera() {
  hideCamError();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showCamError('This browser can’t open the camera here. Camera access needs a secure page (https or localhost) and a browser with getUserMedia — use the Sunny 16 Rule figure instead.');
    return;
  }
  var constraints = { audio: false, video: { facingMode: 'environment' } };
  navigator.mediaDevices.getUserMedia(constraints).then(function (stream) {
    cameraStream = stream;
    var video = document.getElementById('cam-video');
    video.srcObject = stream;
    video.play().catch(function () { /* play() can reject if not yet ready */ });
    document.getElementById('cam-placeholder').hidden = true;
    syncCameraButtons();
    updatePollButton();
  }).catch(function (err) {
    var msg;
    if (err && err.name === 'NotAllowedError') {
      msg = 'Camera access was denied. Allow camera access for this page (on iPhone: Settings → Safari → Camera, or tap the lock/address-bar icon), then try again.';
    } else if (err && err.name === 'NotFoundError') {
      msg = 'No camera was found on this device.';
    } else if (err && err.name === 'NotReadableError') {
      msg = 'The camera is in use by another app. Close it and try again.';
    } else if (err && err.name === 'OverconstrainedError') {
      msg = 'No rear camera is available on this device.';
    } else {
      msg = 'Couldn’t start the camera (' + (err && err.name ? err.name : 'unknown error') + '). Use the Sunny 16 Rule figure instead.';
    }
    showCamError(msg);
  });
}

function stopCamera() {
  stopPhotoPolling();
  photoCaptureQueue = 0; // cancel presses queued while a capture ran
  if (cameraStream) {
    cameraStream.getTracks().forEach(function (track) { track.stop(); });
    cameraStream = null;
  }
  var video = document.getElementById('cam-video');
  video.pause();
  video.srcObject = null;
  document.getElementById('cam-placeholder').hidden = false;
  syncCameraButtons();
  photoReading = null;
  document.getElementById('p-prompt').hidden = false;
  document.getElementById('p-readout').hidden = true;
  hidePhotoError();
}

// ---------- Photo meter (ImageCapture + EXIF) ----------
// A true reading: take a still photo and read the exposure the camera
// itself used (shutter, aperture, ISO) from the JPEG's EXIF data.
// Needs ImageCapture (iOS 18.4+). This is the figure the Camera EXIF
// panel shows; there is no live estimate meter any more.
var photoReading = null; // { ev100, fNumber, exposureTime, iso }

// --- Minimal EXIF reader (no libraries) ---
// Walk the JPEG segments to the APP1 Exif block, then read the Exif
// sub-IFD (tag 0x8769 in IFD0) for ExposureTime (0x829A), FNumber
// (0x829D) and ISOSpeedRatings (0x8827). Returns
// { fNumber, exposureTime, iso } or null when the EXIF or any of the
// three tags is missing.
function parseExifExposure(buf) {
  var view = new DataView(buf);
  if (view.byteLength < 4 || view.getUint16(0, false) !== 0xFFD8) { return null; }
  var off = 2;
  while (off + 4 <= view.byteLength) {
    if (view.getUint8(off) !== 0xFF) { return null; }
    var marker = view.getUint8(off + 1);
    if (marker === 0xFF) { off += 1; continue; } // padding byte
    if (marker === 0xDA || marker === 0xD9) { break; } // SOS / EOI
    var segLen = view.getUint16(off + 2, false);
    if (segLen < 2 || off + 2 + segLen > view.byteLength) { return null; }
    if (marker === 0xE1 && off + 10 <= view.byteLength &&
        view.getUint32(off + 4, false) === 0x45786966 && // "Exif"
        view.getUint16(off + 8, false) === 0x0000) {    // "\0\0"
      return parseTiffExposure(view, off + 10);
    }
    off += 2 + segLen;
  }
  return null;
}

function parseTiffExposure(view, tiffOff) {
  if (tiffOff + 8 > view.byteLength) { return null; }
  var little;
  var order = view.getUint16(tiffOff, false);
  if (order === 0x4949) { little = true; }       // "II"
  else if (order === 0x4D4D) { little = false; } // "MM"
  else { return null; }
  if (view.getUint16(tiffOff + 2, little) !== 42) { return null; }
  var ifd0Off = view.getUint32(tiffOff + 4, little);
  var subIfdOff = readIfdLong(view, tiffOff, ifd0Off, 0x8769, little);
  if (subIfdOff === null) { return null; }
  var fNum = readIfdRational(view, tiffOff, subIfdOff, 0x829D, little);
  var expTime = readIfdRational(view, tiffOff, subIfdOff, 0x829A, little);
  var iso = readIfdShort(view, tiffOff, subIfdOff, 0x8827, little);
  if (fNum === null || expTime === null || iso === null) { return null; }
  if (!(fNum > 0) || !(expTime > 0) || !(iso > 0)) { return null; }
  return { fNumber: fNum, exposureTime: expTime, iso: iso };
}

// One 12-byte IFD entry: { type, count, valueOff } (valueOff points at
// the 4-byte value/offset field), or null when the tag is absent.
function ifdEntry(view, tiffOff, ifdOff, tag, little) {
  if (ifdOff < 0 || tiffOff + ifdOff + 2 > view.byteLength) { return null; }
  var count = view.getUint16(tiffOff + ifdOff, little);
  for (var i = 0; i < count; i++) {
    var e = tiffOff + ifdOff + 2 + i * 12;
    if (e + 12 > view.byteLength) { return null; }
    if (view.getUint16(e, little) === tag) {
      return {
        type: view.getUint16(e + 2, little),
        count: view.getUint32(e + 4, little),
        valueOff: e + 8
      };
    }
  }
  return null;
}

function readIfdLong(view, tiffOff, ifdOff, tag, little) {
  var ent = ifdEntry(view, tiffOff, ifdOff, tag, little);
  if (!ent || ent.type !== 4 || ent.count !== 1) { return null; }
  return view.getUint32(ent.valueOff, little);
}

function readIfdRational(view, tiffOff, ifdOff, tag, little) {
  var ent = ifdEntry(view, tiffOff, ifdOff, tag, little);
  if (!ent || ent.type !== 5 || ent.count < 1) { return null; }
  var off = tiffOff + view.getUint32(ent.valueOff, little);
  if (off + 8 > view.byteLength) { return null; }
  var num = view.getUint32(off, little);
  var den = view.getUint32(off + 4, little);
  if (!den) { return null; }
  return num / den;
}

function readIfdShort(view, tiffOff, ifdOff, tag, little) {
  var ent = ifdEntry(view, tiffOff, ifdOff, tag, little);
  if (!ent || ent.type !== 3 || ent.count < 1) { return null; }
  var off;
  if (ent.count * 2 <= 4) { off = ent.valueOff; } // value stored inline
  else { off = tiffOff + view.getUint32(ent.valueOff, little); }
  if (off + 2 > view.byteLength) { return null; }
  return view.getUint16(off, little);
}

// EV at ISO 100 from the camera's own exposure: the light that makes
// the camera pick aperture N, shutter t at ISO S satisfies
// EV100 = log2(N^2 / t) + log2(S / 100).
function ev100FromExposure(fNumber, exposureTime, iso) {
  return Math.log2((fNumber * fNumber) / exposureTime) + Math.log2(iso / 100);
}

function fmtF(n) {
  var s = n.toFixed(1);
  return s.slice(-2) === '.0' ? s.slice(0, -2) : s;
}

function fmtShutterSeconds(t) {
  if (t >= 1) {
    var whole = Math.round(t * 10) / 10;
    return (whole % 1 === 0 ? whole.toFixed(0) : whole.toFixed(1)) + 's';
  }
  return '1/' + Math.round(1 / t);
}

function showPhotoError(msg) {
  var el = document.getElementById('photo-error');
  el.textContent = msg;
  el.hidden = false;
}

function hidePhotoError() {
  var el = document.getElementById('photo-error');
  el.hidden = true;
  el.textContent = '';
}

function renderPhoto() {
  if (!photoReading) { return; }
  // Re-resolve from the stored EV each time, so a settings change
  // (ISO, mode, limits) re-computes the figure.
  var ev10 = 10 * photoReading.ev100 + (ISO_STOPS[settings.isoIdx] - ISO_STOPS[0]);
  var exp = resolveExposure(ev10, null, settings);
  document.getElementById('p-prompt').hidden = true;
  document.getElementById('p-readout').hidden = false;
  setText('p-fstop', 'f/' + F_LABELS[exp.fIdx]);
  setText('p-shutter', SHUTTERS[exp.tIdx].label);
  setText('p-iso', 'ISO ' + ISO_LABELS[settings.isoIdx]);
  setText('p-mode-tag', settings.mode === 1 ? 'Av' : (settings.mode === 2 ? 'Tv' : ''));
  setText('p-raw', 'Camera used f/' + fmtF(photoReading.fNumber) + ', ' +
    fmtShutterSeconds(photoReading.exposureTime) + ', ISO ' + photoReading.iso);
  setText('p-ev', 'EV ' + photoReading.ev100.toFixed(1) +
    ' at ISO 100 · true reading from the camera’s own exposure');
}

function blobToArrayBuffer(blob) {
  if (blob.arrayBuffer) { return blob.arrayBuffer(); }
  return new Promise(function (resolve, reject) {
    var reader = new FileReader();
    reader.onload = function () { resolve(reader.result); };
    reader.onerror = function () { reject(reader.error || new Error('read failed')); };
    reader.readAsArrayBuffer(blob);
  });
}

// ---------- Photo meter polling ----------
// Polling re-takes the photo and re-reads the EXIF every 3 seconds.
// Each poll is a full photo capture, so this is a slow poll, not a
// smooth live feed. The interval is fixed.
var PHOTO_POLL_MS = 3000;
// Safety timeout for a single takePhoto: a capture that hangs must
// not block later presses forever.
var PHOTO_CAPTURE_TIMEOUT_MS = 10000;
// Delay before retrying a failed takePhoto once.
var PHOTO_RETRY_DELAY_MS = 500;
var photoPollTimer = null; // interval id while polling, else null
var photoPolling = false;
var photoCaptureInFlight = false; // a capture attempt is currently running
var photoCaptureQueue = 0;        // one-shot presses waiting for their turn

// Race a promise against a timeout. If the promise does not settle
// within ms, reject with a TimeoutError. The clearTimeout is guarded:
// some hosts (and the test harness) may not provide it.
function withTimeout(promise, ms, label) {
  return new Promise(function (resolve, reject) {
    var settled = false;
    var timer = setTimeout(function () {
      if (!settled) {
        settled = true;
        var err = new Error(label || 'timed out');
        err.name = 'TimeoutError';
        reject(err);
      }
    }, ms);
    promise.then(function (v) {
      if (!settled) {
        settled = true;
        if (typeof clearTimeout === 'function') { clearTimeout(timer); }
        resolve(v);
      }
    }, function (e) {
      if (!settled) {
        settled = true;
        if (typeof clearTimeout === 'function') { clearTimeout(timer); }
        reject(e);
      }
    });
  });
}

// Take one photo, with a safety timeout. A fresh ImageCapture is
// created from the live track on every call, so a stale instance can
// never poison a capture or a retry. Resolves with the photo blob, or
// rejects (TimeoutError if the camera never responds). Never returns
// a promise that hangs forever.
function takeOnePhoto() {
  var live = cameraStream ? cameraStream.getVideoTracks() : null;
  if (!live || !live.length || live[0].readyState === 'ended') {
    var gone = new Error('camera gone');
    gone.name = 'CameraGone';
    return Promise.reject(gone);
  }
  if (typeof ImageCapture === 'undefined') {
    return Promise.reject(new Error('ImageCapture unavailable'));
  }
  var capture;
  try {
    capture = new ImageCapture(live[0]);
  } catch (e) {
    return Promise.reject(e);
  }
  if (typeof capture.takePhoto !== 'function') {
    return Promise.reject(new Error('takePhoto not supported'));
  }
  var p;
  try {
    p = capture.takePhoto();
  } catch (e) {
    return Promise.reject(e);
  }
  if (!p || typeof p.then !== 'function') {
    return Promise.reject(new Error('takePhoto did not return a promise'));
  }
  return withTimeout(p, PHOTO_CAPTURE_TIMEOUT_MS, 'takePhoto timed out');
}

// One capture attempt: take a photo (retrying once after a short
// delay for a transient failure, e.g. the camera being busy), read
// its EXIF, and update the reading. Resolves to 'ok' (reading
// updated), 'error' (message already shown), 'no-camera' (no stream)
// or 'camera-gone' (track ended). Never rejects and never throws:
// a failed attempt is a status, not an exception, so the in-flight
// flag is always cleared by the caller.
function doPhotoCaptureAttempt() {
  if (!cameraStream) { return Promise.resolve('no-camera'); }
  var tracks = cameraStream.getVideoTracks();
  if (!tracks || !tracks.length || tracks[0].readyState === 'ended') {
    return Promise.resolve('camera-gone');
  }
  if (typeof ImageCapture === 'undefined') {
    showPhotoError('Photo metering isn’t supported in this browser — it needs ImageCapture (iOS 18.4 or later, or another browser with ImageCapture). The Sunny 16 Rule figure still works.');
    return Promise.resolve('error');
  }
  hidePhotoError();
  // One attempt, plus a single retry for a transient failure. A
  // permission denial is not retried (it will not succeed), and a
  // camera that is gone is not retried either.
  return takeOnePhoto()
    .catch(function (err) {
      if (err && (err.name === 'CameraGone' || err.name === 'NotAllowedError')) { throw err; }
      return new Promise(function (resolve) { setTimeout(resolve, PHOTO_RETRY_DELAY_MS); })
        .then(takeOnePhoto);
    })
    .then(function (blob) { return blobToArrayBuffer(blob); })
    .then(function (buf) {
      // The camera may have stopped while the photo was in flight;
      // don't resurrect a reading after that.
      var live = cameraStream ? cameraStream.getVideoTracks() : null;
      if (!live || !live.length || live[0].readyState === 'ended') {
        return 'camera-gone';
      }
      var exp = parseExifExposure(buf);
      if (!exp) {
        showPhotoError('The photo had no usable exposure data — the camera didn’t record shutter, aperture or ISO in it. Try again, or use the Sunny 16 Rule figure.');
        return 'error';
      }
      var ev100 = clamp(ev100FromExposure(exp.fNumber, exp.exposureTime, exp.iso), -6, 22);
      photoReading = {
        ev100: ev100,
        fNumber: exp.fNumber,
        exposureTime: exp.exposureTime,
        iso: exp.iso
      };
      renderPhoto();
      return 'ok';
    })
    .catch(function (err) {
      if (err && err.name === 'CameraGone') { return 'camera-gone'; }
      var msg;
      if (err && err.name === 'NotAllowedError') {
        msg = 'The photo couldn’t be taken — camera access was denied. Allow camera access and try again.';
      } else if (err && (err.name === 'NotFoundError' || err.name === 'NotReadableError')) {
        msg = 'The camera is no longer available. Start it again and retry.';
      } else if (err && err.name === 'TimeoutError') {
        msg = 'The camera didn’t respond in time. Try again — the Sunny 16 Rule figure still works.';
      } else {
        msg = 'Couldn’t take the photo (' + (err && err.name ? err.name : 'unknown error') + '). The Sunny 16 Rule figure still works.';
      }
      showPhotoError(msg);
      return 'error';
    });
}

// Request a capture. source is 'press' (the user tapped
// "Meter with photo") or 'poll' (the 3-second poll tick).
// A press is never lost: if a capture is already running, the press
// is queued and a capture happens right after the current one
// finishes. A poll tick is skipped when busy — it tries again on the
// next tick. Returns a promise of the status ('ok' / 'error' /
// 'no-camera' / 'camera-gone' / 'skipped').
function requestPhotoCapture(source) {
  if (photoCaptureInFlight) {
    if (source === 'press') { photoCaptureQueue += 1; }
    return Promise.resolve('skipped');
  }
  return startPhotoCapture(source);
}

// Start a capture and, when it settles, drain the queue. The
// in-flight flag is cleared in a finally-style handler (both the
// fulfilment and the rejection branch), so a hung, failed or
// throwing capture can never wedge the button.
function startPhotoCapture(source) {
  photoCaptureInFlight = true;
  updatePhotoButton();
  var attempt;
  try {
    attempt = doPhotoCaptureAttempt();
  } catch (e) {
    attempt = Promise.resolve('error');
    showPhotoError('Couldn’t take the photo (' + (e && e.message ? e.message : 'unknown error') + '). The Sunny 16 Rule figure still works.');
  }
  if (!attempt || typeof attempt.then !== 'function') {
    attempt = Promise.resolve('error');
  }
  return attempt.then(function (result) {
    finishPhotoCapture();
    if (source === 'press') {
      if (result === 'no-camera') {
        showPhotoError('Start the camera first, then tap “Meter with photo”.');
      } else if (result === 'camera-gone') {
        showPhotoError('The camera is no longer running. Start it again and retry.');
      }
    }
    return result;
  }, function (err) {
    // doPhotoCaptureAttempt should never reject, but if anything
    // unexpected throws, still clear the flag and drain the queue.
    finishPhotoCapture();
    showPhotoError('Couldn’t take the photo (' + (err && err.message ? err.message : 'unknown error') + '). The Sunny 16 Rule figure still works.');
    return 'error';
  });
}

function finishPhotoCapture() {
  photoCaptureInFlight = false;
  updatePhotoButton();
  // Drain the queue: a press that arrived while this capture ran
  // gets its capture right away.
  if (photoCaptureQueue > 0) {
    photoCaptureQueue -= 1;
    startPhotoCapture('press');
  }
}

// The photo button stays enabled while the camera runs: a disabled
// button swallows clicks, so a press during a capture would be lost
// before the page ever saw it. Instead the button shows
// "Taking photo…" while a capture (or a queued press) is pending, and
// every press is queued. Its disabled state only reflects whether the
// camera is running at all — it is never forced enabled here, so no
// path can leave it enabled when the camera is stopped.
function updatePhotoButton() {
  syncCameraButtons();
}

// One-shot button: every press is accepted. If a capture is already
// running, the press is queued and a capture happens right after it
// finishes — a press is never silently lost. Harmless while polling
// is on: it just takes a reading without disturbing the poll cycle.
function meterWithPhoto() {
  requestPhotoCapture('press');
}

function updatePollButton() {
  var btn = document.getElementById('cam-poll');
  btn.textContent = photoPolling ? 'Poll: on' : 'Poll: off';
  btn.classList.toggle('polling', photoPolling);
  btn.disabled = !cameraRunning();
}

function photoPollTick() {
  if (!photoPolling) { return; }
  requestPhotoCapture('poll').then(function (result) {
    if ((result === 'no-camera' || result === 'camera-gone') && photoPolling) {
      stopPhotoPolling();
      showPhotoError('The camera stopped, so photo polling stopped. Start the camera again to resume polling.');
    }
    // 'ok', 'error' and 'skipped' keep polling: a failed capture is
    // transient (e.g. one photo with no EXIF), so the next tick
    // tries again.
  });
}

function startPhotoPolling() {
  if (photoPolling) { return; }
  if (!cameraStream) {
    showPhotoError('Start the camera first, then turn polling on.');
    return;
  }
  var tracks = cameraStream.getVideoTracks();
  if (!tracks || !tracks.length || tracks[0].readyState === 'ended') {
    showPhotoError('The camera is no longer running. Start it again and retry.');
    return;
  }
  photoPolling = true;
  updatePollButton();
  photoPollTimer = setInterval(photoPollTick, PHOTO_POLL_MS);
  photoPollTick(); // immediate reading, then every 3s
}

function stopPhotoPolling() {
  if (photoPollTimer) { clearInterval(photoPollTimer); photoPollTimer = null; }
  photoPolling = false;
  updatePollButton();
}

function togglePhotoPoll() {
  if (photoPolling) { stopPhotoPolling(); } else { startPhotoPolling(); }
}

// ---------- Settings panels (tap a figure value to open) ----------
// The settings live behind taps on the figure values: aperture opens
// the aperture panel (mode + locked aperture + aperture limits),
// shutter opens the shutter panel (mode + locked shutter + shutter
// limits), ISO opens the ISO picker. Only one panel is open at a
// time; the panel overlays the figures, so opening one never moves
// the buttons or preview and never makes the page taller.
var openPanelName = null; // 'aper' | 'shut' | 'iso' | null

function openPanel(name) {
  openPanelName = name;
  document.getElementById('panel-overlay').hidden = false;
  document.getElementById('panel-aper').hidden = (name !== 'aper');
  document.getElementById('panel-shut').hidden = (name !== 'shut');
  document.getElementById('panel-iso').hidden = (name !== 'iso');
  var tabs = document.getElementsByClassName('panel-tab');
  for (var i = 0; i < tabs.length; i++) {
    tabs[i].classList.toggle('on', tabs[i].getAttribute('data-panel') === name);
  }
  syncPanelState();
}

function closePanel() {
  openPanelName = null;
  document.getElementById('panel-overlay').hidden = true;
}

function togglePanel(name) {
  if (openPanelName === name) { closePanel(); } else { openPanel(name); }
}

function setMode(mode) {
  settings.mode = mode;
  saveSettings();
  syncPanelState();
  renderAll();
}

// Keep every mode button (both panels), every ISO button, and the
// lock rows in sync with the settings: a lock row only shows when
// its mode is the active one.
function syncPanelState() {
  var modeBtns = document.getElementsByClassName('mode-btn');
  for (var i = 0; i < modeBtns.length; i++) {
    modeBtns[i].classList.toggle('on',
      parseInt(modeBtns[i].getAttribute('data-mode'), 10) === settings.mode);
  }
  var isoBtns = document.getElementsByClassName('iso-btn');
  for (var j = 0; j < isoBtns.length; j++) {
    isoBtns[j].classList.toggle('on',
      parseInt(isoBtns[j].getAttribute('data-iso'), 10) === settings.isoIdx);
  }
  document.getElementById('aper-lock-row').hidden = (settings.mode !== 1);
  document.getElementById('shut-lock-row').hidden = (settings.mode !== 2);
}

function bindPanels() {
  // Figure values are the tap targets (Sunny 16 and Camera EXIF both).
  var taps = document.getElementsByClassName('tap');
  for (var i = 0; i < taps.length; i++) {
    (function (el) {
      var name = el.getAttribute('data-panel');
      el.addEventListener('click', function () { togglePanel(name); });
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); togglePanel(name); }
      });
    })(taps[i]);
  }
  // Tabs switch panels without closing; the × and the backdrop close.
  var tabs = document.getElementsByClassName('panel-tab');
  for (var j = 0; j < tabs.length; j++) {
    (function (el) {
      el.addEventListener('click', function () { openPanel(el.getAttribute('data-panel')); });
    })(tabs[j]);
  }
  document.getElementById('panel-close').addEventListener('click', closePanel);
  document.getElementById('panel-overlay').addEventListener('click', function (e) {
    if (e.target === this) { closePanel(); }
  });
  // Mode segmented buttons (one set in each of the aperture/shutter panels).
  var modeBtns = document.getElementsByClassName('mode-btn');
  for (var k = 0; k < modeBtns.length; k++) {
    (function (el) {
      el.addEventListener('click', function () {
        setMode(parseInt(el.getAttribute('data-mode'), 10) || 0);
      });
    })(modeBtns[k]);
  }
  // ISO picker buttons.
  var isoBtns = document.getElementsByClassName('iso-btn');
  for (var m = 0; m < isoBtns.length; m++) {
    (function (el) {
      el.addEventListener('click', function () {
        settings.isoIdx = parseInt(el.getAttribute('data-iso'), 10) || 0;
        saveSettings();
        syncPanelState();
        renderAll();
      });
    })(isoBtns[m]);
  }
}

// ---------- Settings UI ----------
function setText(id, text) {
  var el = document.getElementById(id);
  if (el) { el.textContent = text; }
}

function bindSettings() {
  // The limit/lock selects live inside the panels now, but they are
  // the same selects with the same ids, so this wiring is unchanged.
  var aper = document.getElementById('set-aper');
  aper.value = String(settings.aperIdx);
  aper.addEventListener('change', function () {
    settings.aperIdx = parseInt(aper.value, 10);
    saveSettings(); renderAll();
  });

  var shut = document.getElementById('set-shut');
  shut.value = String(settings.shutIdx);
  shut.addEventListener('change', function () {
    settings.shutIdx = parseInt(shut.value, 10);
    saveSettings(); renderAll();
  });

  bindLimit('set-fmin', 'fminIdx');
  bindLimit('set-fmax', 'fmaxIdx');
  bindLimit('set-tslow', 'tslowIdx');
  bindLimit('set-tfast', 'tfastIdx');
}

function bindLimit(id, key) {
  var el = document.getElementById(id);
  el.value = String(settings[key]);
  el.addEventListener('change', function () {
    settings[key] = parseInt(el.value, 10);
    settings = validateSettings(settings);
    // Re-sync the dropdowns in case the range was flipped.
    document.getElementById('set-fmin').value = String(settings.fminIdx);
    document.getElementById('set-fmax').value = String(settings.fmaxIdx);
    document.getElementById('set-tslow').value = String(settings.tslowIdx);
    document.getElementById('set-tfast').value = String(settings.tfastIdx);
    saveSettings(); renderAll();
  });
}

function renderAll() {
  renderWeather();
  renderPhoto();
}

// ---------- Init ----------
document.getElementById('w-refresh').addEventListener('click', function () { fetchWeather(); });
document.getElementById('cam-start').addEventListener('click', startCamera);
document.getElementById('cam-stop').addEventListener('click', stopCamera);
document.getElementById('cam-photo').addEventListener('click', meterWithPhoto);
document.getElementById('cam-poll').addEventListener('click', togglePhotoPoll);
window.addEventListener('pagehide', stopCamera);

bindSettings();
bindPanels();
syncPanelState();
fetchWeather();
// The condition depends on the time of day, so re-render every minute
// even between weather fetches; refetch the weather every 30 minutes.
weatherTimer = setInterval(renderWeather, 60 * 1000);
weatherRefetchTimer = setInterval(fetchWeather, 30 * 60 * 1000);
