/* 동림주류 거래처 관리 지도 — app logic
   지도: Leaflet 1.9.4 + OpenStreetMap 타일(maxZoom 19) + leaflet.markercluster + Esri 위성 (무료·키 없음)
   데이터: data.js (window.CLIENTS), dongs.js (window.DONGS), geo.js (window.GEO) */
(function () {
  'use strict';
  var D = window.CLIENTS, G = window.GEO || { feats: [] };
  var ITEMS = D.items;
  var EMPS = D.employees;
  /* 사원 코드 표시 — 엑셀 원본 코드(A~Z) 대신 기존 순서 그대로 아라비아 숫자(1~12)로 쓴다.
     원본 코드는 data.js에 그대로 남겨 두고, 화면 표시·필터·색·정렬은 모두 숫자 코드로 맞춘다. */
  var CODE_NO = {};
  EMPS.forEach(function (e, i) {
    CODE_NO[e.s] = String(i + 1);
    e.s = String(i + 1);
  });
  ITEMS.forEach(function (it) { if (CODE_NO[it.s]) it.s = CODE_NO[it.s]; });
  var EMP = {};
  EMPS.forEach(function (e) { EMP[e.s] = e; });

  var TODAY = D.generated || '2026-12-30';
  var DEC_START = '2026-12-01';

  /* 지도 설정 — 부산·경남 신규 업장 지도와 같은 무료 지도 구조 */
  var OSM_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  var OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
  var BACKUP_URL = 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';
  var BACKUP_ATTR = OSM_ATTR + ' &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>';
  var SAT_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
  var SAT_ATTR = 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community';
  var REFERRER = 'strict-origin-when-cross-origin';
  var MAX_ZOOM = 19;
  var CENTER = [35.16, 128.55];

  /* ---------------- elements ---------------- */
  var box = document.getElementById('mapbox');
  var mapEl = document.getElementById('map');
  var mainEl = document.querySelector('main');
  var listSecEl = document.getElementById('listSec');
  var jumpEl = document.getElementById('listJump');
  var viewFab = document.getElementById('viewFab');
  var mapLoading = document.getElementById('mapLoading');
  var cardsEl = document.getElementById('cards');
  var sheet = document.getElementById('sheet');
  var sheetBody = document.getElementById('sheetBody');
  var scrim = document.getElementById('scrim');
  var qEl = document.getElementById('q');

  var state = { tab: 'map', staff: '전체', region: '전체', q: '', sel: null, sort: 'recent' };
  var C = { emp: {}, byId: {} };
  var LIST = [], shown = 0;

  ITEMS.forEach(function (it) { C.byId[it.id] = it; });

  /* ---------------- 세부 동네(읍·면·동) 레이어 ---------------- */
  var DR = window.DONGS || {};
  var DONGS = DR.dongs || [], SGGS = DR.sggs || [], DASSIGN = DR.assign || {};
  DONGS.forEach(function (d) { d.k = d.lab + ' ' + d.n; });
  ITEMS.forEach(function (it) { it.dong = DASSIGN[it.id] || ''; });

  /* ---------------- 거리 · 기준점 ---------------- */
  var REF = null;               // { lat,lng,acc,kind:'gps'|'dong',label }
  function haversine(aLat, aLng, bLat, bLng) {
    var R = 6371008.8, rad = Math.PI / 180;
    var dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  function fmtDist(m) {
    if (m == null || isNaN(m)) return '';
    if (m < 1000) return Math.max(10, Math.round(m / 10) * 10) + 'm';
    if (m < 10000) return (m / 1000).toFixed(1).replace('.0', '') + 'km';
    return Math.round(m / 1000) + 'km';
  }

  /* 길 안내: 직선거리에 도로 보정계수 1.35, 평균 시속 35km로 대략 추정 */
  var ROAD_FACTOR = 1.35, DRIVE_KMH = 35;
  function routeM(straight) { return straight == null ? null : straight * ROAD_FACTOR; }
  function etaMin(straight) {
    if (straight == null) return null;
    return Math.max(1, Math.round((straight * ROAD_FACTOR / 1000) / DRIVE_KMH * 60));
  }
  function distKmTxt(m) {
    if (m == null || isNaN(m)) return '';
    if (m < 950) return Math.max(10, Math.round(m / 10) * 10) + 'm';
    if (m < 100000) return (m / 1000).toFixed(1) + 'km';
    return Math.round(m / 1000) + 'km';
  }
  function routeLine(m, min) {
    return distKmTxt(m) + ' · 차로 ' + etaTxt(min);
  }
  function etaTxt(min) {
    if (min == null || isNaN(min)) return '';
    if (min < 60) return '약 ' + min + '분';
    var h = Math.floor(min / 60), m = min % 60;
    return '약 ' + h + '시간' + (m ? ' ' + m + '분' : '');
  }
  /* 외부 지도 앱에서 위치 바로 열기 */
  function placeUrls(it) {
    var lat = it.lat.toFixed(6), lng = it.lng.toFixed(6), nm = encodeURIComponent(it.name || '');
    var q = encodeURIComponent(((it.name || '') + ' ' + (tidyAddr(it.addr1 || it.addr) || '')).trim());
    return {
      kakao: 'https://map.kakao.com/link/map/' + nm + ',' + lat + ',' + lng,
      naver: 'https://m.map.naver.com/search2/search.naver?query=' + q,
      google: 'https://www.google.com/maps/search/?api=1&query=' + lat + ',' + lng
    };
  }
  /* 외부 내비 길찾기 주소 (도착지 자동 지정) */
  function navUrls(it) {
    var lat = it.lat.toFixed(6), lng = it.lng.toFixed(6), nm = encodeURIComponent(it.name || '');
    return {
      naver: 'https://map.naver.com/p/directions/-/' + lng + ',' + lat + ',' + nm + ',/-/car',
      kakao: 'https://map.kakao.com/link/to/' + nm + ',' + lat + ',' + lng,
      google: 'https://www.google.com/maps/dir/?api=1&destination=' + lat + ',' + lng + '&travelmode=driving'
    };
  }
  function distOf(it) {
    if (!REF) return null;
    return haversine(REF.lat, REF.lng, it.lat, it.lng);
  }

  /* ---------------- helpers ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function md(s) { return s ? s.slice(5, 7) + '.' + s.slice(8, 10) : ''; }
  function todayStr() { return TODAY.slice(5, 7) + '.' + TODAY.slice(8, 10); }
  function when(it) {
    if (it.days == null) return { txt: '기록없음', cls: 'no' };
    if (it.days === 0) return { txt: '오늘', cls: 'd7' };
    if (it.days <= 7) return { txt: it.days + '일전', cls: 'd7' };
    if (it.days < 30) return { txt: md(it.last), cls: 'dm' };
    return { txt: md(it.last), cls: 'old' };
  }
  function gapTxt(d) {
    if (d == null) return '기록없음';
    if (d === 0) return '오늘';
    if (d < 31) return d + '일';
    if (d < 365) return Math.floor(d / 30) + '개월';
    return (d / 365).toFixed(1).replace('.0', '') + '년';
  }
  function daysTxt(it) {
    if (it.days == null) return '거래기록 없음';
    if (it.days === 0) return '오늘 거래';
    return it.days + '일 전';
  }
  function tidyAddr(a) {
    var s = String(a || '').replace(/\s+/g, ' ').trim();
    var open = s.lastIndexOf('(');
    if (open > 0 && s.indexOf(')', open) < 0) s = s.slice(0, open).trim();
    s = s.replace(/\s*\([^)]*\)\s*$/, '').trim();
    return s.replace(/[,\s]+$/, '');
  }
  function shortAddr(it) {
    return tidyAddr(it.addr1 || it.addr) || it.addr || '';
  }
  function memoKey(id) { return 'donglim_memo_' + id; }
  function getMemo(id) {
    try {
      var raw = localStorage.getItem(memoKey(id));
      if (!raw) return '';
      try { var v = JSON.parse(raw); return (v && typeof v === 'object') ? String(v.m || '') : String(v); }
      catch (e) { return raw; }
    } catch (e) { return ''; }
  }
  function saveMemo(id, val) {
    try { localStorage.setItem(memoKey(id), JSON.stringify({ m: val, t: Date.now() })); } catch (e) { }
  }
  var toastTid = 0;
  function toast(msg) {
    var t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toastTid);
    toastTid = setTimeout(function () { t.classList.remove('on'); }, 1900);
  }
  function selectNode(el) {
    if (!el) return false;
    try {
      var r = document.createRange();
      r.selectNodeContents(el);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      return true;
    } catch (e) { return false; }
  }
  function copyText(text, okMsg, node, badMsg) {
    if (!text) { toast('복사할 내용이 없어요'); return; }
    var ok = false;
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      ok = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (e) { ok = false; }
    if (ok) { toast(okMsg); return; }
    if (badMsg) { selectNode(node); toast(badMsg); return; }
    if (selectNode(node)) toast('주소를 선택했어요 — 뜨는 복사 버튼을 눌러 주세요');
    else toast('길게 눌러 주소를 복사해 주세요');
  }

  /* ---------------- palette ---------------- */
  function readPalette() {
    var cs = getComputedStyle(document.documentElement);
    function g(n) { return cs.getPropertyValue(n).trim(); }
    C.ink = g('--ink'); C.ink2 = g('--ink2'); C.ink3 = g('--ink3'); C.line = g('--line');
    C.paper = g('--paper2'); C.accent = g('--accent'); C.gps = g('--gps') || '#0B63C4';
    C.emp = {};
    EMPS.forEach(function (e) { C.emp[e.s] = g('--e-' + e.s) || '#767f87'; });
  }
  var FALLBACK_COL = {
    '1': '#d33f3f', '2': '#e07a1f', '3': '#c2a01a', '4': '#7ba428', '5': '#2f9e57', '6': '#12a08f',
    '7': '#2b82c9', '8': '#5a5ed0', '9': '#8f4bc4', '10': '#cf3f9c', '11': '#a05a3a', '12': '#767f87'
  };
  function empColor(s) { return C.emp[s] || FALLBACK_COL[s] || '#767f87'; }

  /* ---------------- 지도 (Leaflet + OSM + Esri 위성) ---------------- */
  var km = {
    ready: false, map: null, clusterer: null, markers: [], byId: {},
    baseLayer: null, satLayer: null, mode: 'normal',
    tileErrors: 0, backupUsed: false, tileTid: 0,
    iconBase: {}, iconSel: {}, selId: null,
    refMarker: null, refCircle: null, routeLayers: []
  };

  function pinDataUri(color, label, sel) {
    var txt = String(label);
    var fs = txt.length > 1 ? 12.5 : 15;
    var ring = sel ? '<circle cx="18" cy="17" r="16" fill="none" stroke="#002D6B" stroke-width="2.4" stroke-dasharray="4 3"/>' : '';
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="46" viewBox="0 0 36 46">' + ring +
      '<path d="M18 2C9.7 2 3 8.7 3 17c0 11.2 15 26.5 15 26.5S33 28.2 33 17C33 8.7 26.3 2 18 2z" fill="' + color +
      '" stroke="#ffffff" stroke-width="' + (sel ? 3 : 2.4) + '"/>' +
      '<text x="18" y="' + (17 + fs * 0.36).toFixed(1) + '" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="' + fs +
      '" font-weight="800" fill="#ffffff">' + txt + '</text></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  function iconFor(it, sel) {
    var cache = sel ? km.iconSel : km.iconBase;
    var key = it.s;
    if (cache[key]) return cache[key];
    var ic = L.icon({
      iconUrl: pinDataUri(empColor(it.s), it.s, sel),
      iconSize: sel ? [44, 56] : [36, 46],
      iconAnchor: sel ? [22, 54] : [18, 44],
      className: 'kpin-icon'
    });
    cache[key] = ic;
    return ic;
  }

  function hideLoadingSoon() {
    if (km.tileTid) { clearTimeout(km.tileTid); km.tileTid = 0; }
    if (mapLoading) mapLoading.hidden = true;
  }
  function onBaseTileError() {
    km.tileErrors += 1;
    if (km.tileErrors >= 4 && !km.backupUsed && km.ready) switchToBackupTiles();
  }
  function makeBaseLayer(url, attr) {
    var layer = L.tileLayer(url, {
      subdomains: url.indexOf('openstreetmap.org') >= 0 ? 'abc' : 'abcd',
      maxZoom: MAX_ZOOM,
      attribution: attr,
      referrerPolicy: REFERRER,
      crossOrigin: false,
      detectRetina: false
    });
    layer.on('tileerror', onBaseTileError);
    layer.on('tileload', hideLoadingSoon);
    return layer;
  }
  function switchToBackupTiles() {
    if (!km.ready || km.backupUsed) return;
    km.backupUsed = true;
    try { km.map.removeLayer(km.baseLayer); } catch (e) {}
    km.baseLayer = makeBaseLayer(BACKUP_URL, BACKUP_ATTR);
    if (km.mode === 'normal') km.baseLayer.addTo(km.map);
    toast('기본 지도 서버가 원활하지 않아 대체 지도로 바꿨어요');
  }
  function mapFailMsg() {
    if (!mapLoading) return;
    mapLoading.hidden = false;
    mapLoading.textContent = '지도를 불러오지 못했어요 · 인터넷 연결을 확인하고 새로고침해 주세요. (아래 목록은 그대로 쓸 수 있어요)';
  }

  function initMap() {
    if (!window.L || typeof window.L.map !== 'function') { mapFailMsg(); return; }
    try {
      km.map = L.map(mapEl, {
        center: CENTER, zoom: 9, minZoom: 6, maxZoom: MAX_ZOOM,
        zoomControl: false, attributionControl: true, preferCanvas: false, tap: true
      });
      km.map.attributionControl.setPrefix(false);
      km.map.attributionControl.setPosition('bottomleft');
      km.baseLayer = makeBaseLayer(OSM_URL, OSM_ATTR);
      km.satLayer = L.tileLayer(SAT_URL, {
        maxZoom: MAX_ZOOM, attribution: SAT_ATTR, referrerPolicy: REFERRER, crossOrigin: false
      });
      km.baseLayer.addTo(km.map);
      km.mode = 'normal';

      if (typeof L.markerClusterGroup === 'function') {
        km.clusterer = L.markerClusterGroup({
          maxClusterRadius: 52,
          showCoverageOnHover: false,
          spiderfyOnMaxZoom: true,
          disableClusteringAtZoom: 18,
          zoomToBoundsOnClick: true,
          animate: true,
          iconCreateFunction: function (cluster) {
            var n = cluster.getChildCount();
            var size = n >= 100 ? 56 : n >= 10 ? 48 : 40;
            return L.divIcon({
              html: '<div class="cluster-in" style="width:' + size + 'px;height:' + size + 'px">' + n + '</div>',
              className: 'cluster-wrap',
              iconSize: L.point(size, size)
            });
          }
        });
        km.map.addLayer(km.clusterer);
      }

      km.ready = true;
      if (mapLoading) mapLoading.hidden = true;
      km.map.on('moveend', onMapMoved);
      km.map.on('zoomend', onMapMoved);
      km.tileTid = setTimeout(function () { if (mapLoading) mapLoading.hidden = true; }, 2000);
      setTimeout(function () { try { km.map.invalidateSize(); } catch (e) {} }, 80);
      updateTypeBtn();
    } catch (err) {
      mapFailMsg();
    }
  }
  function onMapMoved() { queueArea(); updateMapHint(); }

  function updateTypeBtn() {
    var b = document.getElementById('ztype'), t = document.getElementById('ztypeTxt');
    if (!b) return;
    var sat = km.mode === 'sat';
    b.classList.toggle('sat', sat);
    t.textContent = sat ? '일반' : '위성';
    b.setAttribute('aria-label', sat ? '일반 지도로 보기' : '위성 지도로 보기');
  }
  function setMapMode(mode) {
    if (!km.ready) return;
    if (mode === 'sat') {
      if (km.map.hasLayer(km.baseLayer)) km.map.removeLayer(km.baseLayer);
      km.satLayer.addTo(km.map);
    } else {
      if (km.map.hasLayer(km.satLayer)) km.map.removeLayer(km.satLayer);
      km.baseLayer.addTo(km.map);
    }
    km.mode = mode;
    updateTypeBtn();
  }

  function renderMarkers() {
    if (!km.ready) return;
    if (km.clusterer) km.clusterer.clearLayers();
    else km.markers.forEach(function (m) { try { km.map.removeLayer(m); } catch (e) {} });
    km.markers = []; km.byId = {}; km.selId = null;
    var ms = [];
    LIST.forEach(function (it) {
      if (!isFinite(it.lat) || !isFinite(it.lng)) return;
      var sel = it.id === state.sel;
      var m = L.marker([it.lat, it.lng], {
        icon: iconFor(it, sel),
        title: it.name + ' · ' + it.s + ' ' + it.sn,
        keyboard: false,
        riseOnHover: true
      });
      m.on('click', function () { openDetail(it); });
      km.byId[it.id] = m;
      if (sel) { km.selId = it.id; m.setZIndexOffset(1000); }
      ms.push(m);
    });
    km.markers = ms;
    if (km.clusterer) {
      if (ms.length) km.clusterer.addLayers(ms);
    } else {
      ms.forEach(function (m) { m.addTo(km.map); });
    }
    updateMapHint();
  }
  function setSelMarker(id) {
    if (!km.ready) return;
    if (km.selId && km.byId[km.selId]) {
      var pm = km.byId[km.selId], pit = C.byId[km.selId];
      pm.setIcon(iconFor(pit, false));
      pm.setZIndexOffset(0);
    }
    km.selId = null;
    if (id && km.byId[id]) {
      var m = km.byId[id], it = C.byId[id];
      m.setIcon(iconFor(it, true));
      m.setZIndexOffset(1000);
      km.selId = id;
    }
  }

  function fitList(list, maxZoom) {
    if (!km.ready) return;
    list = list || LIST;
    if (!list.length) { updateMapHint(); return; }
    if (list.length === 1) {
      km.map.setView([list[0].lat, list[0].lng], 17, { animate: true });
      return;
    }
    var pts = list.map(function (it) { return [it.lat, it.lng]; });
    km.map.fitBounds(L.latLngBounds(pts), { padding: [28, 28], maxZoom: maxZoom || 13, animate: true, duration: 0.35 });
  }
  function fitAll() { fitList(LIST, 11); }
  function fitCurrent() {
    if (!km.ready) return;
    var filterOnly = state.staff !== '전체' || state.region !== '전체';
    if (!filterOnly && !state.q) { fitAll(); return; }
    fitList(LIST, (state.q && !filterOnly) ? 14 : 13);
  }

  /* 상세 시트를 열 때: 매장을 건물 단위(17+)로 확대하고, 모바일이면 시트 위쪽에 보이게 올린다 */
  function focusStore(it) {
    if (!km.ready) return;
    var z = Math.max(km.map.getZoom(), 17);
    km.map.setView([it.lat, it.lng], z, { animate: false });
    if (window.innerWidth < 900) {
      var p = km.map.latLngToContainerPoint([it.lat, it.lng]);
      var targetY = Math.round(km.map.getSize().y * 0.30);
      var dy = Math.round(p.y - targetY);
      if (dy > 2) km.map.panBy([0, dy], { animate: true });
    }
  }

  function updateRefMarker() {
    if (!km.ready) return;
    if (km.refMarker) { try { km.map.removeLayer(km.refMarker); } catch (e) {} km.refMarker = null; }
    if (km.refCircle) { try { km.map.removeLayer(km.refCircle); } catch (e) {} km.refCircle = null; }
    if (!REF) return;
    var ll = [REF.lat, REF.lng];
    if (REF.kind === 'gps' && REF.acc) {
      km.refCircle = L.circle(ll, {
        radius: Math.min(Math.max(REF.acc, 15), 600), color: '#0B63C4', weight: 1,
        fillColor: '#0B63C4', fillOpacity: 0.12, interactive: false
      }).addTo(km.map);
    }
    km.refMarker = L.circleMarker(ll, {
      radius: 8, color: '#ffffff', weight: 3, fillColor: '#0B63C4', fillOpacity: 1, interactive: false
    }).addTo(km.map);
    km.refMarker.bindTooltip(REF.kind === 'gps' ? '내 위치' : REF.label + ' 기준', {
      permanent: true, direction: 'top', className: 'me-tip', offset: [0, -10]
    });
  }

  function clearRouteLayers() {
    if (km.ready && km.routeLayers.length) {
      km.routeLayers.forEach(function (l) { try { km.map.removeLayer(l); } catch (e) {} });
    }
    km.routeLayers = [];
  }
  function drawRouteLayers() {
    clearRouteLayers();
    if (!ROUTE || !km.ready) return;
    var f = ROUTE.from, t = ROUTE.to;
    km.routeLayers.push(L.polyline([[f.lat, f.lng], [t.lat, t.lng]], {
      color: '#00439A', weight: 4, opacity: 0.92, dashArray: '9 7', lineCap: 'round'
    }).addTo(km.map));
    km.routeLayers.push(L.circleMarker([f.lat, f.lng], {
      radius: 8, color: '#ffffff', weight: 3, fillColor: '#0B63C4', fillOpacity: 1
    }).addTo(km.map));
    km.routeLayers.push(L.circleMarker([t.lat, t.lng], {
      radius: 9, color: '#ffffff', weight: 3, fillColor: '#00439A', fillOpacity: 1
    }).addTo(km.map));
    km.map.fitBounds(L.latLngBounds([[f.lat, f.lng], [t.lat, t.lng]]), {
      padding: [64, 64], maxZoom: 14, animate: true, duration: 0.4
    });
  }

  /* ---------------- filtering ---------------- */
  function hay(it) {
    return [it.name, it.rep, it.addr, it.addr1, it.addr2, it.s, it.sn, it.id, it.jong, it.up, it.sgg, it.region, it.dong]
      .filter(Boolean).join(' ').toLowerCase();
  }
  function pass(it, skip) {
    if (state.q && hay(it).indexOf(state.q) < 0) return false;
    if (skip !== 'staff' && state.staff !== '전체' && it.s !== state.staff) return false;
    if (skip !== 'region' && state.region !== '전체' && it.region !== state.region) return false;
    return true;
  }
  function current() { return ITEMS.filter(function (it) { return pass(it, null); }); }

  function sortFn(a, b) {
    if (state.sort === 'name') return a.name.localeCompare(b.name, 'ko');
    if (state.sort === 'near') {
      var ma = distOf(a), mb = distOf(b);
      if (ma != null && mb != null && Math.abs(ma - mb) > 10) return ma - mb;
      return a.name.localeCompare(b.name, 'ko');
    }
    var da = a.days == null ? 99999 : a.days, db = b.days == null ? 99999 : b.days;
    if (da !== db) return state.sort === 'old' ? db - da : da - db;
    return a.name.localeCompare(b.name, 'ko');
  }

  /* ---------------- chips ---------------- */
  function chipHTML(val, label, active, n, color, disabled, dot) {
    return '<button type="button" class="chip' + (active ? ' on' : '') + '" data-v="' + esc(val) + '"' +
      (disabled ? ' disabled' : '') + '>' +
      (dot ? '<i style="--cc:' + color + '"></i>' : '') +
      esc(label) + (n == null ? '' : ' <em>' + n + '</em>') + '</button>';
  }
  function renderChips() {
    var rowS = document.getElementById('rowStaff');
    var rowR = document.getElementById('rowRegion');
    rowS.innerHTML = '<span class="lab">사원</span>' +
      chipHTML('전체', '전체', state.staff === '전체', ITEMS.filter(function (i) { return pass(i, 'staff'); }).length, null, false, false) +
      EMPS.map(function (e) {
        var n = ITEMS.filter(function (i) { return pass(i, 'staff') && i.s === e.s; }).length;
        return chipHTML(e.s, e.s + ' ' + e.name, state.staff === e.s, n, 'var(--e-' + e.s + ')', n === 0 && state.staff !== e.s, true);
      }).join('');
    rowR.innerHTML = '<span class="lab">지역</span>' +
      D.regions.map(function (r) {
        var n = ITEMS.filter(function (i) { return pass(i, 'region') && (r === '전체' || i.region === r); }).length;
        return chipHTML(r, r, state.region === r, n, null, n === 0 && state.region !== r, false);
      }).join('');
    [rowS, rowR].forEach(centerActive);
  }
  function centerActive(row) {
    var el = row.querySelector('.chip.on');
    if (!el || row.scrollWidth <= row.clientWidth) return;
    var target = el.offsetLeft - (row.clientWidth - el.offsetWidth) / 2;
    row.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
  }

  /* ---------------- legend ---------------- */
  function renderLegend() {
    var html = EMPS.map(function (e) {
      var n = 0;
      for (var i = 0; i < LIST.length; i++) if (LIST[i].s === e.s) n++;
      if (!n) return '';
      return '<span class="lg"><i style="--cc:var(--e-' + e.s + ')"></i>' + esc(e.s + ' ' + e.name) + ' <b>' + n + '</b></span>';
    }).join('');
    document.getElementById('legend').innerHTML = html || '<span class="lg">표시할 거래처가 없습니다</span>';
  }

  /* ---------------- list ---------------- */
  function cardHTML(it) {
    var w = when(it);
    var hasMemo = !!getMemo(it.id);
    var dm = distOf(it);
    var loc = it.dong ? ((it.sgg || '').split(' ').pop() + ' ' + it.dong) : (it.sgg || '');
    return '<article class="card" data-id="' + esc(it.id) + '" style="--cc:var(--e-' + it.s + ')">' +
      '<div class="c-top"><span class="c-stamp' + (String(it.s).length > 1 ? ' two' : '') + '">' + esc(it.s) + '</span>' +
      '<span class="c-name">' + esc(it.name) + '</span>' +
      (hasMemo ? '<span class="c-memo" title="메모 있음">✎</span>' : '') +
      (dm != null ? '<span class="c-dist">' + fmtDist(dm) + '</span>' : '') +
      '<span class="c-when ' + w.cls + '">' + w.txt + '</span></div>' +
      '<div class="c-sub">' +
      (loc ? '<span class="c-dong">' + esc(loc) + '</span>' : '') +
      '<span style="color:var(--e-' + it.s + ');font-weight:800">' + esc(it.s + ' ' + it.sn) + '</span>' +
      (it.rep ? '<span class="sep">·</span><span class="rep">대표 <b>' + esc(it.rep) + '</b></span>' : '') +
      (it.jong ? '<span class="sep">·</span><span>' + esc(it.jong.split(',')[0]) + '</span>' : '') +
      '</div>' +
      '<div class="c-addr">' + esc(shortAddr(it)) + '</div>' +
      '</article>';
  }
  var BATCH = 70;
  function appendCards(n) {
    var more = cardsEl.querySelector('.more');
    if (more) more.remove();
    var end = Math.min(LIST.length, shown + n);
    var html = '';
    for (var i = shown; i < end; i++) html += cardHTML(LIST[i]);
    var frag = document.createElement('div');
    frag.innerHTML = html;
    var before = shown;
    while (frag.firstChild) cardsEl.appendChild(frag.firstChild);
    shown = end;
    if (shown < LIST.length) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'more';
      b.textContent = '더 보기 (' + (LIST.length - shown) + ')';
      cardsEl.appendChild(b);
    } else {
      var f = document.createElement('div');
      f.className = 'footnote';
      f.textContent = '동림주류 거래처 현황 ' + TODAY + ' 기준 · ' + LIST.length + '곳 표시 · 좌표는 주소 기반(지오코딩).';
      cardsEl.appendChild(f);
    }
    if (before === 0) cardsEl.scrollTop = 0;
  }
  function renderList() {
    LIST = current().sort(sortFn);
    document.getElementById('lcount').textContent = LIST.length;
    shown = 0;
    cardsEl.innerHTML = '';
    if (!LIST.length) {
      cardsEl.innerHTML = '<div class="empty"><b>조건에 맞는 거래처가 없습니다</b>검색어나 사원·지역 필터를 바꿔 보세요.</div>';
    } else {
      appendCards(BATCH);
    }
    markSelected();
    renderLegend();
    renderMarkers();
    updateViewToggle();
  }

  /* ---------------- 목록 진입 바 · 지도↔목록 전환 알약(모바일) ----------------
     모바일은 main이 스크롤 컨테이너고, 지도가 화면 양보를 잘 안 해 목록이 잘 안 내려오던 문제를 막는다.
     - 손잡이 바(#listJump): 누르면 목록 헤더로 스무스 스크롤, 위로 밀면 그대로 페이지 스크롤(pan-y)
     - 알약(#viewFab): 지도가 크게 보일 땐 ‘📋 목록 N곳’, 목록에 들어가면 ‘🗺️ 지도 보기’로 자동 전환(1탭 왕복) */
  var viewMode = 'listTop';
  var scrollRaf = 0;

  function scrollToList() {
    if (!mainEl || !listSecEl) return;
    var top = mainEl.scrollTop + (listSecEl.getBoundingClientRect().top - mainEl.getBoundingClientRect().top) - 2;
    top = Math.max(0, Math.round(top));
    try { mainEl.scrollTo({ top: top, behavior: 'smooth' }); }
    catch (e) { mainEl.scrollTop = top; }
  }
  function scrollToMap() {
    if (!mainEl) return;
    try { mainEl.scrollTo({ top: 0, behavior: 'smooth' }); }
    catch (e) { mainEl.scrollTop = 0; }
  }
  function updateViewToggle() {
    var inList = false;
    if (mainEl && listSecEl) {
      var mr = mainEl.getBoundingClientRect();
      var lt = listSecEl.getBoundingClientRect().top;
      /* 목록 헤더가 main 영역 위꼭대기 30% 안으로 들어오면 ‘목록 안’으로 본다 */
      inList = (lt - mr.top) <= mainEl.clientHeight * 0.30;
    }
    viewMode = inList ? 'inList' : 'listTop';
    if (viewFab) {
      viewFab.classList.toggle('to-map', inList);
      viewFab.dataset.mode = inList ? 'map' : 'list';
      viewFab.setAttribute('aria-label', inList ? '지도 위로 이동' : '거래처 목록으로 이동');
      var ico = document.getElementById('viewFabIco'), txt = document.getElementById('viewFabTxt');
      if (ico) ico.textContent = inList ? '🗺️' : '📋';
      if (txt) txt.textContent = inList ? '지도 보기' : ('목록 ' + LIST.length + '곳');
    }
    if (jumpEl) {
      var jn = document.getElementById('jumpN');
      if (jn) jn.textContent = LIST.length;
    }
  }
  function onMainScroll() {
    if (scrollRaf) return;
    var raf = window.requestAnimationFrame || function (f) { return setTimeout(f, 40); };
    scrollRaf = raf(function () { scrollRaf = 0; updateViewToggle(); });
  }
  if (mainEl) mainEl.addEventListener('scroll', onMainScroll, { passive: true });
  if (jumpEl) jumpEl.addEventListener('click', scrollToList);
  if (viewFab) viewFab.addEventListener('click', function () {
    if (viewMode === 'inList') scrollToMap(); else scrollToList();
  });

  function updateMapHint() {
    var msg = document.getElementById('mapmsg');
    if (!msg) return;
    if (!LIST.length) {
      msg.textContent = '표시할 거래처가 없습니다';
      msg.style.display = 'block';
      return;
    }
    if (!km.ready) { msg.style.display = 'none'; return; }
    if (km.map.getZoom() >= 12) {
      var b = km.map.getBounds(), found = false;
      for (var i = 0; i < LIST.length; i++) {
        if (b.contains([LIST[i].lat, LIST[i].lng])) { found = true; break; }
      }
      if (!found) {
        msg.textContent = '이 근처엔 거래처가 없어요 · 지도를 옮겨 보세요';
        msg.style.display = 'block';
        return;
      }
    }
    msg.style.display = 'none';
  }

  function markSelected() {
    Array.prototype.forEach.call(cardsEl.querySelectorAll('.card.sel'), function (c) { c.classList.remove('sel'); });
    if (!state.sel) return;
    var el = cardsEl.querySelector('[data-id="' + state.sel + '"]');
    if (el) el.classList.add('sel');
  }
  function highlightCard(id) {
    markSelected();
    var el = cardsEl.querySelector('[data-id="' + id + '"]');
    if (!el) { // 카드가 아직 그려지지 않았으면 더 그린 뒤 다시
      var idx = -1;
      for (var i = 0; i < LIST.length; i++) if (LIST[i].id === id) { idx = i; break; }
      if (idx >= 0) while (shown <= idx) appendCards(BATCH);
      el = cardsEl.querySelector('[data-id="' + id + '"]');
    }
    if (el) {
      el.classList.add('sel');
      var top = el.offsetTop - cardsEl.offsetTop - 8;
      cardsEl.scrollTo({ top: top, behavior: 'smooth' });
    }
  }

  /* ---------------- detail ---------------- */
  /* 상세 시트 상단: 내 위치/기준 동네에서의 거리·예상 차량 시간 */
  function routeSumHTML(it) {
    var st = distOf(it);
    if (st == null) {
      return '<div class="route-sum" id="routeSum"><span class="rs-i">🧭</span>' +
        '<span class="rs-t">출발지를 잡으면 <b>거리·차량 시간</b>이 나옵니다.</span>' +
        '<button class="rs-b" id="rsSetRef" type="button">출발지 잡기</button></div>';
    }
    var from = REF.kind === 'gps' ? '내 위치' : REF.label;
    return '<div class="route-sum" id="routeSum"><span class="rs-i">🧭</span>' +
      '<span class="rs-t"><b>' + esc(from) + '</b>에서 <b>' + distKmTxt(routeM(st)) + '</b>' +
      '<span class="rs-eta">차로 ' + etaTxt(etaMin(st)) + '</span></span></div>';
  }
  function openDetail(it) {
    state.sel = it.id;
    var w = when(it);
    var tel = (it.tel || '').replace(/[^0-9+]/g, '');
    var hp = (it.hp || '').replace(/[^0-9+]/g, '');
    var memoVal = getMemo(it.id);
    var refDist = distOf(it);
    var addrFull = tidyAddr((it.addr || '').replace(/\s+/g, ' ').trim()) || ((it.addr || '').trim());
    var addr2 = (it.addr2 || '').trim();
    if (addr2 && addrFull.indexOf(addr2.replace(/[()]/g, '')) >= 0) addr2 = '';
    if (addr2 && addrFull.replace(/\s/g, '').indexOf(addr2.replace(/[()\s]/g, '')) >= 0) addr2 = '';
    var navUrl = navUrls(it);
    var place = placeUrls(it);

    var callBtns = '';
    if (it.tel) {
      callBtns += '<a class="actbtn call" id="callTel" href="tel:' + tel + '">' +
        '<svg viewBox="0 0 24 24"><path d="M6.5 3h3l1.5 4-2 1.5a12 12 0 0 0 5.5 5.5L16 12l4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 3.5 5.2 2 2 0 0 1 5.5 3z"/></svg>' +
        '<span>전화 <small>' + esc(it.tel) + '</small></span></a>';
    }
    if (it.hp) {
      callBtns += '<a class="actbtn call" id="callHp" href="tel:' + hp + '">' +
        '<svg viewBox="0 0 24 24"><rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M11 18.5h2"/></svg>' +
        '<span>휴대폰 <small>' + esc(it.hp) + '</small></span></a>';
    }
    if (!callBtns) callBtns = '<div class="actbtn" style="opacity:.55;cursor:default;grid-column:1/-1">등록된 전화번호가 없어요</div>';

    var infoText = [it.name, '담당 ' + it.s + ' ' + it.sn, '주소 ' + addrFull,
      (it.tel ? '전화 ' + it.tel : ''), (it.hp ? '휴대폰 ' + it.hp : '')].filter(Boolean).join('\n');

    sheetBody.innerHTML =
      '<div class="sh-top">' +
      '<div class="sh-stamp" style="--cc:var(--e-' + it.s + ')"><b' + (String(it.s).length > 1 ? ' class="two"' : '') + '>' + esc(it.s) + '</b><span>' + esc(it.sn) + '</span></div>' +
      '<div style="min-width:0"><div class="sh-name">' + esc(it.name) + '</div>' +
      '<p class="sh-sub"><span class="mono">' + esc(it.id) + '</span> · ' + esc(it.sgg + (it.dong ? ' ' + it.dong : '')) + '</p></div>' +
      '<button class="sh-x" id="shClose" type="button" aria-label="닫기">✕</button></div>' +
      '<div class="sh-badges"><span class="' + ('badge ' + w.cls) + '">' + daysTxt(it) + (it.last ? ' · ' + it.last : '') + '</span>' +
      (it.region ? '<span class="badge k">' + esc(it.region) + '</span>' : '') +
      (it.up ? '<span class="badge k">' + esc(it.up) + '</span>' : '') +
      (it.jong ? '<span class="badge k">' + esc(it.jong) + '</span>' : '') + '</div>' +
      routeSumHTML(it) +
      '<div class="openmap">' +
      '<a class="omap kakao" id="openKakao" href="' + place.kakao + '" target="_blank" rel="noopener">카카오맵</a>' +
      '<a class="omap naver" id="openNaver" href="' + place.naver + '" target="_blank" rel="noopener">네이버지도</a>' +
      '<a class="omap google" id="openGoogle" href="' + place.google + '" target="_blank" rel="noopener">구글지도</a>' +
      '</div>' +
      '<dl class="facts">' +
      '<dt>담당</dt><dd><span class="staffbadge" style="--cc:var(--e-' + it.s + ')">' + esc(it.s) + '</span><b style="color:var(--e-' + it.s + ')">' + esc(it.s + ' · ' + it.sn) + '</b></dd>' +
      '<dt>대표자</dt><dd>' + (it.rep ? esc(it.rep) : '-') + '</dd>' +
      '<dt>지역</dt><dd>' + esc(it.sgg + (it.dong ? ' · ' + it.dong : '')) + '</dd>' +
      (it.tel ? '<dt>전화</dt><dd><a class="mono" href="tel:' + tel + '">' + esc(it.tel) + '</a></dd>' : '') +
      (it.hp ? '<dt>휴대폰</dt><dd><a class="mono" href="tel:' + hp + '">' + esc(it.hp) + '</a></dd>' : '') +
      (refDist != null ? '<dt>거리</dt><dd><span class="mono" style="color:var(--gps)">' + fmtDist(refDist) + '</span> · ' + (REF.kind === 'gps' ? '내 위치' : esc(REF.label)) + '에서 직선거리</dd>' : '') +
      '<dt>최종거래</dt><dd>' + (it.last ? '<span class="mono">' + it.last + '</span> · ' + daysTxt(it) : '기록 없음') + '</dd>' +
      '</dl>' +
      '<div class="addrbox"><div class="row"><span class="tag">주소</span><span class="val" id="addrText">' + esc(addrFull) + '</span></div>' +
      (addr2 ? '<div class="row"><span class="tag">참고</span><span class="val">' + esc(addr2) + '</span></div>' : '') + '</div>' +
      '<div class="actrow">' + callBtns + '</div>' +
      '<div class="actrow">' +
      '<button class="actbtn" id="copyAddr" type="button"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>주소 복사</button>' +
      '<button class="actbtn" id="copyInfo" type="button"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>정보 복사</button>' +
      '</div>' +
      '<div class="navbox">' +
      '<div class="nav-h">길 안내</div>' +
      '<button class="navbtn go" id="navOnMap" type="button">' +
      '<svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/></svg>지도에서 경로 보기</button>' +
      '<div class="navrow">' +
      '<a class="navbtn" id="navNaver" href="' + navUrl.naver + '" target="_blank" rel="noopener">네이버 길찾기</a>' +
      '<a class="navbtn" id="navKakao" href="' + navUrl.kakao + '" target="_blank" rel="noopener">카카오 길찾기</a>' +
      '<a class="navbtn" id="navGoogle" href="' + navUrl.google + '" target="_blank" rel="noopener">구글 길찾기</a>' +
      '</div>' +
      '<p class="navnote">누르면 도착지가 자동으로 들어간 길찾기가 열립니다. 티맵·아이나비 등 다른 내비는 <b>주소 복사</b> 후 붙여넣으세요.</p>' +
      '</div>' +
      (it.note ? '<div class="note"><b>비고</b>' + esc(it.note) + '</div>' : '') +
      '<div class="memo-wrap"><h4>영업 메모 · 이 기기에 자동 저장</h4>' +
      '<textarea class="memo" id="memo" placeholder="예: 사장님 성함, 사케 5종 입고 문의, 재방문일, 대금 결제일">' + esc(memoVal) + '</textarea>' +
      '<div class="saved" id="saved">저장됨</div></div>';

    document.getElementById('shClose').addEventListener('click', closeDetail);
    document.getElementById('copyAddr').addEventListener('click', function () {
      copyText(addrFull, '주소 복사 완료', document.getElementById('addrText'));
    });
    document.getElementById('copyInfo').addEventListener('click', function () {
      copyText(infoText, '거래처 정보 복사 완료', document.getElementById('addrText'));
    });
    var navOnMap = document.getElementById('navOnMap');
    if (navOnMap) navOnMap.addEventListener('click', function () { startRoute(it); });
    var rsSetRef = document.getElementById('rsSetRef');
    if (rsSetRef) rsSetRef.addEventListener('click', function () {
      PENDING = it;
      toast('출발지를 잡으면 바로 경로를 그릴게요');
      locate();
    });

    var memo = document.getElementById('memo');
    var tid = 0;
    function save() {
      saveMemo(it.id, memo.value);
      var s = document.getElementById('saved');
      if (s) { s.classList.add('on'); setTimeout(function () { s.classList.remove('on'); }, 1100); }
      var card = cardsEl.querySelector('[data-id="' + it.id + '"]');
      if (card) {
        var top = card.querySelector('.c-top');
        var mark = card.querySelector('.c-memo');
        if (memo.value.trim() && !mark && top) {
          var sp = document.createElement('span');
          sp.className = 'c-memo'; sp.title = '메모 있음'; sp.textContent = '✎';
          top.insertBefore(sp, top.querySelector('.c-when'));
        } else if (!memo.value.trim() && mark) {
          mark.remove();
        }
      }
    }
    memo.addEventListener('input', function () { clearTimeout(tid); tid = setTimeout(save, 400); });
    memo.addEventListener('blur', save);

    // 지도 이동 + 선택 핀 강조
    focusStore(it);
    setSelMarker(it.id);
    sheet.classList.add('on'); sheet.setAttribute('aria-hidden', 'false');
    document.body.classList.add('open');
    scrim.classList.add('on');
    highlightCard(it.id);
    updateMapHint();
  }
  function closeDetail() {
    sheet.classList.remove('on'); sheet.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('open');
    scrim.classList.remove('on');
    state.sel = null;
    setSelMarker(null);
    markSelected();
    updateMapHint();
  }
  /* 시트만 닫기(선택·경로는 유지) */
  function hideSheet() {
    sheet.classList.remove('on'); sheet.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('open');
    scrim.classList.remove('on');
  }

  /* ---------------- 길 안내 (지도 위 경로) ---------------- */
  var ROUTE = null;      // { to, from:{lat,lng,label,kind}, straight, m, min }
  var PENDING = null;    // 출발지가 없어 기다리는 거래처

  function startRoute(it) {
    if (!it) return;
    if (!REF) {
      PENDING = it;
      hideSheet();
      toast('출발지를 먼저 잡을게요 — 경로는 그대로 이어서 그립니다');
      locate();
      return;
    }
    hideSheet();
    setRoute(it, REF);
  }
  function setRoute(it, from) {
    var st = haversine(from.lat, from.lng, it.lat, it.lng);
    ROUTE = {
      to: it, straight: st, m: routeM(st), min: etaMin(st),
      from: { lat: from.lat, lng: from.lng, label: from.label, kind: from.kind }
    };
    var bar = document.getElementById('routebar');
    if (bar) {
      document.getElementById('rbDist').textContent = distKmTxt(ROUTE.m);
      document.getElementById('rbTime').textContent = '차로 ' + etaTxt(ROUTE.min);
      document.getElementById('rbSub').innerHTML =
        '<em>' + esc(from.kind === 'gps' ? '내 위치' : from.label) + '</em><i>→</i>' + esc(it.name);
      box.classList.add('routing');
    }
    state.sel = it.id;
    markSelected();
    setSelMarker(it.id);
    drawRouteLayers();
    toast('경로를 그렸어요 · ' + routeLine(ROUTE.m, ROUTE.min));
  }
  function closeRoute(quiet) {
    if (!ROUTE) return;
    ROUTE = null;
    box.classList.remove('routing');
    clearRouteLayers();
    if (!quiet) toast('경로 안내를 닫았어요');
  }

  /* ---------------- staff panel ---------------- */
  function renderStaff() {
    var sum = document.getElementById('staffSum');
    var nAll = ITEMS.length;
    var n7 = ITEMS.filter(function (i) { return i.days != null && i.days <= 7; }).length;
    var nDec = ITEMS.filter(function (i) { return i.last && i.last >= DEC_START; }).length;
    var nOld = ITEMS.filter(function (i) { return i.days == null || i.days >= 30; }).length;
    sum.innerHTML = '<span>전체<b>' + nAll + '</b></span><span>최근 7일<b>' + n7 + '</b></span><span>12월 거래<b>' + nDec + '</b></span><span>30일+ 미거래<b>' + nOld + '</b></span>';

    var html = EMPS.map(function (e) {
      var mine = ITEMS.filter(function (i) { return i.s === e.s; });
      var c7 = mine.filter(function (i) { return i.days != null && i.days <= 7; }).length;
      var cDec = mine.filter(function (i) { return i.last && i.last >= DEC_START; }).length;
      var cOld = mine.filter(function (i) { return i.days == null || i.days >= 30; }).length;
      var cMid = mine.length - c7 - cOld;
      if (cMid < 0) cMid = 0;
      var n = mine.length || 1;
      var sggCount = {};
      mine.forEach(function (i) { sggCount[i.sgg] = (sggCount[i.sgg] || 0) + 1; });
      var tops = Object.keys(sggCount).sort(function (a, b) { return sggCount[b] - sggCount[a]; }).slice(0, 3);
      return '<article class="scard" data-s="' + esc(e.s) + '" style="--cc:var(--e-' + e.s + ')">' +
        '<div class="sc-top"><span class="sc-letter' + (String(e.s).length > 1 ? ' two' : '') + '">' + esc(e.s) + '</span>' +
        '<div class="sc-who"><b>' + esc(e.name) + '</b><small>' + mine.length + '곳</small></div>' +
        '<span class="sc-go">지도 보기 →</span></div>' +
        '<div class="sc-bar"><i class="b7" style="width:' + (c7 / n * 100).toFixed(1) + '%"></i>' +
        '<i class="bm" style="width:' + (cMid / n * 100).toFixed(1) + '%"></i>' +
        '<i class="bo" style="width:' + (cOld / n * 100).toFixed(1) + '%"></i></div>' +
        '<div class="sc-nums"><span>최근 7일<b>' + c7 + '</b></span><span>12월<b>' + cDec + '</b></span><span>30일+<b>' + cOld + '</b></span></div>' +
        '<div class="sc-regions">' + tops.map(function (t) {
          return '<span>' + esc(t) + ' <b>' + sggCount[t] + '</b></span>';
        }).join('') + '</div>' +
        '</article>';
    }).join('');
    document.getElementById('staffGrid').innerHTML = html;
  }

  /* ---------------- 현재 지역 배지 ---------------- */
  var AREA_T = 0, AREA_TIMER = 0;
  function inRing(r, x, y) {
    var inside = false;
    for (var i = 0, j = r.length - 1; i < r.length; j = i++) {
      var xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function featAt(lng, lat) {
    var feats = (G && G.feats) || [];
    for (var i = 0; i < feats.length; i++) {
      var f = feats[i];
      for (var k = 0; k < f.r.length; k++) if (inRing(f.r[k], lng, lat)) return f;
    }
    return null;
  }
  function niceSgg(n) {
    return String(n || '').replace(/^(.+?시)(.+구)$/, '$1 $2');
  }
  function featLabel(f) {
    if (!f) return '';
    var n = niceSgg(f.n);
    if (/부산|대구|울산|인천|광주|대전|서울/.test(f.p) && n.indexOf(f.p) !== 0) return f.p + ' ' + n;
    return n;
  }
  function nearestDong(lat, lng) {
    var best = null, bd = 1e12;
    for (var i = 0; i < DONGS.length; i++) {
      var d = DONGS[i];
      var m = haversine(lat, lng, d.lat, d.lng);
      if (m < bd) { bd = m; best = d; }
    }
    return best ? { d: best, m: bd } : null;
  }
  function areaInfo() {
    var c = km.ready ? km.map.getCenter() : { lat: CENTER[0], lng: CENTER[1] };
    var f = featAt(c.lng, c.lat);
    var nd = nearestDong(c.lat, c.lng);
    var sgg = f ? featLabel(f) : '';
    var dong = '';
    if (nd && nd.m < 2800) dong = nd.d.n;
    if (!sgg && nd) sgg = niceSgg(nd.d.lab);
    return { sgg: sgg, dong: dong };
  }
  function queueArea() {
    var now = Date.now();
    if (now - AREA_T < 130) {
      if (!AREA_TIMER) AREA_TIMER = setTimeout(function () { AREA_TIMER = 0; updateArea(); }, 150);
      return;
    }
    AREA_T = now;
    updateArea();
  }
  function updateArea() {
    var main = document.getElementById('abMain'), sub = document.getElementById('abSub');
    if (!km.ready || km.map.getZoom() < 10) {
      main.textContent = '부산·경남';
      sub.textContent = '전체 보기';
      return;
    }
    var a = areaInfo();
    var txt = [a.sgg, a.dong].filter(Boolean).join(' ');
    main.textContent = txt || '부산·경남';
    sub.textContent = txt ? '일대' : '전체';
  }

  /* ---------------- 기준점(내 위치) ---------------- */
  var gpsBtn = document.getElementById('zgps');
  var SORT_LABEL = { recent: '최근거래순', old: '오래된순', name: '상호순', near: '가까운순' };

  function setRef(r) {
    REF = r;
    updateRefMarker();
    updateLocChip();
    updateSortAvailability();
    renderList();
    if (ROUTE) {
      setRoute(ROUTE.to, REF);          // 출발지가 바뀌면 경로를 새 기준점으로 다시
    } else if (PENDING) {
      var pend = PENDING; PENDING = null;
      hideSheet();
      setRoute(pend, REF);
    }
  }
  function clearRef() {
    REF = null;
    PENDING = null;
    if (ROUTE) closeRoute(true);
    updateRefMarker();
    updateLocChip();
    updateSortAvailability();
    if (state.sort === 'near') setSort('recent');
    else renderList();
  }
  function updateLocChip() {
    var chip = document.getElementById('locChip');
    if (!REF) { chip.hidden = true; gpsBtn.classList.remove('ongps'); gpsBtn.setAttribute('aria-label', '내 위치(GPS)'); return; }
    chip.hidden = false;
    document.getElementById('locChipTxt').textContent =
      (REF.kind === 'gps' ? '📍 내 위치 · ' : '📍 기준 동네 · ') + REF.label;
    gpsBtn.classList.toggle('ongps', REF.kind === 'gps');
    gpsBtn.setAttribute('aria-label', REF.kind === 'gps' ? '내 위치 다시 잡기' : '내 위치(GPS)');
  }
  function updateSortAvailability() {
    var b = document.getElementById('sortNear');
    if (!b) return;
    b.classList.toggle('locked', !REF);
    var note = document.getElementById('sortNearNote');
    if (note) note.textContent = REF ? '' : 'GPS 먼저';
  }
  function applyGps(lat, lng, acc) {
    var nd = nearestDong(lat, lng);
    var f = featAt(lng, lat);
    var label;
    if (nd && nd.m < 2200) label = nd.d.lab + ' ' + nd.d.n;
    else if (f) label = featLabel(f) + ' 부근';
    else if (nd) label = nd.d.lab + ' ' + nd.d.n;
    else label = '현재 위치';
    setRef({ lat: lat, lng: lng, acc: acc, kind: 'gps', label: label });
    toast('내 위치를 잡았어요 · ' + label);
    if (state.sort !== 'near') setSort('near', true);
    if (ROUTE) return;                  // 경로 화면은 경로 경계에 맞춘 그대로 둠
    if (km.ready) km.map.setView([lat, lng], Math.max(km.map.getZoom(), 16), { animate: true });
  }
  function locate() {
    if (!navigator.geolocation) { gpsFail('이 기기에서 위치 기능을 쓸 수 없어요'); return; }
    if (gpsBtn.classList.contains('busy')) return;
    gpsBtn.classList.add('busy');
    navigator.geolocation.getCurrentPosition(function (pos) {
      gpsBtn.classList.remove('busy');
      var c = pos.coords;
      if (!c || !isFinite(c.latitude) || !isFinite(c.longitude)) { gpsFail('위치를 찾지 못했어요'); return; }
      applyGps(c.latitude, c.longitude, c.accuracy || 0);
    }, function (err) {
      gpsBtn.classList.remove('busy');
      var code = err && err.code;
      gpsFail(code === 1 ? '위치 권한이 꺼져 있어요' : code === 3 ? '위치를 잡는 데 시간이 걸리네요' : '위치를 찾지 못했어요');
    }, { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 });
  }
  function gpsFail(msg) {
    toast(msg + ' — 동네로 기준점을 잡을 수 있어요');
    setTimeout(openPicker, 260);
  }

  /* ---------------- 동네 선택 시트 ---------------- */
  var picker = document.getElementById('picker');
  var pkScrim = document.getElementById('pkScrim');
  function openPicker() {
    document.getElementById('pkQ').value = '';
    renderPicker('');
    var t = document.getElementById('pkTitle'), d = document.getElementById('pkDesc');
    if (t) t.textContent = PENDING ? '출발 동네 고르기' : '동네로 내 위치 잡기';
    if (d) d.innerHTML = PENDING
      ? 'GPS를 쓸 수 없을 때, 출발 동네를 고르면 그 동네에서 거래처까지 <b>경로를 바로 그려드려요.</b>'
      : 'GPS를 쓸 수 없을 때, 기준 동네를 고르면 그 동네에서 가까운 거래처 순으로 보여드려요.';
    picker.classList.add('on'); picker.setAttribute('aria-hidden', 'false');
    pkScrim.classList.add('on');
  }
  function closePicker() {
    picker.classList.remove('on'); picker.setAttribute('aria-hidden', 'true');
    pkScrim.classList.remove('on');
  }
  function renderPicker(q) {
    var cLat = REF ? REF.lat : (km.ready ? km.map.getCenter().lat : CENTER[0]);
    var cLng = REF ? REF.lng : (km.ready ? km.map.getCenter().lng : CENTER[1]);
    var list = DONGS.map(function (d) {
      return { d: d, m: haversine(cLat, cLng, d.lat, d.lng) };
    });
    if (q) list = list.filter(function (o) { return (o.d.n + ' ' + o.d.lab).indexOf(q) >= 0; });
    list.sort(function (a, b) { return b.d.c - a.d.c || a.m - b.m; });

    var groups = [], gi = {};
    list.forEach(function (o) {
      if (!gi[o.d.lab]) { gi[o.d.lab] = { lab: o.d.lab, rows: [], m: o.m, c: 0 }; groups.push(gi[o.d.lab]); }
      gi[o.d.lab].rows.push(o);
      gi[o.d.lab].c += o.d.c;
    });
    groups.sort(function (a, b) { return b.c - a.c; });
    var html = '<button type="button" class="pk-row pk-gps" id="pkGps"><span class="pk-gps-i">' +
      '<svg viewBox="0 0 24 24" style="width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round"><circle cx="12" cy="12" r="3.2"></circle><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3"></path></svg>' +
      '</span><b>내 위치(GPS)로 다시 잡기</b></button>' +
      groups.map(function (g) {
        return '<div class="pk-sgg">' + esc(g.lab) + '</div>' + g.rows.sort(function (a, b) {
          return b.d.c - a.d.c || a.m - b.m;
        }).map(function (o) {
          return '<button type="button" class="pk-row" data-lat="' + o.d.lat + '" data-lng="' + o.d.lng + '" data-lab="' + esc(o.d.lab) + '" data-n="' + esc(o.d.n) + '">' +
            '<span class="pk-dot"></span><b>' + esc(o.d.n) + '</b>' +
            (REF ? '<span class="pk-d">' + fmtDist(o.m) + '</span>' : '') +
            '<span class="pk-n">' + o.d.c + '곳</span></button>';
        }).join('');
      }).join('');
    document.getElementById('pkList').innerHTML = html || '<div class="pk-sgg">찾는 동네가 없어요</div>';
  }

  /* ---------------- events: map controls ---------------- */
  document.getElementById('zin').addEventListener('click', function () { if (km.ready) km.map.zoomIn(); });
  document.getElementById('zout').addEventListener('click', function () { if (km.ready) km.map.zoomOut(); });
  document.getElementById('zreset').addEventListener('click', function () { fitCurrent(); });
  document.getElementById('ztype').addEventListener('click', function () {
    if (!km.ready) return;
    setMapMode(km.mode === 'normal' ? 'sat' : 'normal');
  });

  /* ---------------- 전체화면 지도 토글 ---------------- */
  var fullOn = false;
  function setFull(force) {
    var on = (typeof force === 'boolean') ? force : !fullOn;
    if (on === fullOn) return;
    fullOn = on;
    box.classList.toggle('full', fullOn);
    document.body.classList.toggle('mapfull', fullOn);
    var b = document.getElementById('zfull'), t = document.getElementById('zfullTxt');
    if (b) {
      b.classList.toggle('on', fullOn);
      b.setAttribute('aria-pressed', fullOn ? 'true' : 'false');
      b.setAttribute('aria-label', fullOn ? '전체화면 닫기(축소)' : '전체화면으로 보기');
      b.title = fullOn ? '축소' : '전체화면';
    }
    if (t) t.textContent = fullOn ? '축소' : '전체화면';
    var kick = function () { if (km.ready) { try { km.map.invalidateSize(); } catch (e) {} } };
    kick();
    if (window.requestAnimationFrame) requestAnimationFrame(kick);
    setTimeout(kick, 80);
    setTimeout(kick, 240);
    if (fullOn) toast('전체화면 지도 · 오른쪽 위 ‘축소’를 누르면 돌아와요');
  }
  document.getElementById('zfull').addEventListener('click', function () { setFull(); });

  /* ---------------- events: tabs & filters ---------------- */
  document.querySelector('.tabs').addEventListener('click', function (e) {
    var b = e.target.closest('.tab'); if (!b) return;
    state.tab = b.dataset.tab;
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      t.classList.toggle('on', t === b);
      t.setAttribute('aria-selected', t === b ? 'true' : 'false');
    });
    document.body.classList.toggle('tab-map', state.tab === 'map');
    document.body.classList.toggle('tab-staff', state.tab === 'staff');
    document.querySelector('.filters').style.display = state.tab === 'staff' ? 'none' : '';
    document.querySelector('header.hd .search').style.display = state.tab === 'staff' ? 'none' : '';
    if (state.tab === 'staff') { closeDetail(); if (fullOn) setFull(false); }
    else setTimeout(function () { if (km.ready) { try { km.map.invalidateSize(); } catch (err) {} } updateViewToggle(); }, 60);
  });

  document.querySelector('.filters').addEventListener('click', function (e) {
    var b = e.target.closest('.chip'); if (!b || b.disabled) return;
    var row = b.parentNode.id, v = b.dataset.v;
    if (row === 'rowStaff') state.staff = v;
    else if (row === 'rowRegion') state.region = v;
    renderChips(); renderList();
    fitCurrent();
  });

  var qTimer = 0;
  qEl.addEventListener('input', function () {
    document.getElementById('searchBox').classList.toggle('hasq', qEl.value.length > 0);
    clearTimeout(qTimer);
    qTimer = setTimeout(function () {
      state.q = qEl.value.trim().toLowerCase();
      renderList();
      fitCurrent();
    }, 130);
  });
  document.getElementById('qClear').addEventListener('click', function () {
    qEl.value = ''; state.q = '';
    document.getElementById('searchBox').classList.remove('hasq');
    renderList(); fitCurrent(); qEl.focus();
  });

  var sortBtn = document.getElementById('sortBtn');
  var sortMenu = document.getElementById('sortMenu');
  function setSort(v, silent) {
    if (v === 'near' && !REF) { locate(); return; }
    state.sort = v;
    document.getElementById('sortTxt').textContent = SORT_LABEL[v];
    sortBtn.classList.toggle('near', v === 'near');
    Array.prototype.forEach.call(sortMenu.querySelectorAll('button'), function (b) {
      b.classList.toggle('on', b.dataset.sort === v);
    });
    closeSort();
    renderList();
  }
  function openSort() {
    updateSortAvailability();
    Array.prototype.forEach.call(sortMenu.querySelectorAll('button'), function (b) {
      b.classList.toggle('on', b.dataset.sort === state.sort);
    });
    sortMenu.hidden = false; sortBtn.setAttribute('aria-expanded', 'true');
  }
  function closeSort() { sortMenu.hidden = true; sortBtn.setAttribute('aria-expanded', 'false'); }
  sortBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    if (sortMenu.hidden) openSort(); else closeSort();
  });
  sortMenu.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    e.stopPropagation();
    setSort(b.dataset.sort);
  });
  document.addEventListener('click', function () { if (!sortMenu.hidden) closeSort(); });

  gpsBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    if (REF && REF.kind === 'gps') {
      if (km.ready) km.map.setView([REF.lat, REF.lng], Math.max(km.map.getZoom(), 16), { animate: true });
      locate();
    } else locate();
  });
  document.getElementById('locChipX').addEventListener('click', function (e) {
    e.stopPropagation();
    clearRef();
    toast('내 위치 표시를 꿨어요');
  });
  document.getElementById('locChip').addEventListener('click', function () {
    if (REF && km.ready) km.map.setView([REF.lat, REF.lng], Math.max(km.map.getZoom(), 16), { animate: true });
  });
  document.getElementById('areaBadge').addEventListener('click', function () { openPicker(); });

  /* 동네 선택 시트 */
  document.getElementById('pkClose').addEventListener('click', function () { PENDING = null; closePicker(); });
  pkScrim.addEventListener('click', function () { PENDING = null; closePicker(); });
  document.getElementById('pkQ').addEventListener('input', function () {
    renderPicker(this.value.trim());
  });
  document.getElementById('pkList').addEventListener('click', function (e) {
    if (e.target.closest('#pkGps')) { closePicker(); setTimeout(locate, 220); return; }
    var b = e.target.closest('.pk-row'); if (!b) return;
    var lat = parseFloat(b.dataset.lat), lng = parseFloat(b.dataset.lng);
    closePicker();
    setRef({ lat: lat, lng: lng, acc: 300, kind: 'dong', label: b.dataset.lab + ' ' + b.dataset.n });
    setSort('near', true);
    if (!ROUTE) { if (km.ready) km.map.setView([lat, lng], Math.max(km.map.getZoom(), 15), { animate: true }); }
    else toast(b.dataset.lab + ' ' + b.dataset.n + ' 기준으로 경로를 다시 그렸어요');
  });

  cardsEl.addEventListener('click', function (e) {
    if (e.target.closest('.more')) { appendCards(BATCH); return; }
    var c = e.target.closest('.card'); if (!c) return;
    var it = C.byId[c.dataset.id];
    if (it) openDetail(it);
  });

  document.getElementById('staffGrid').addEventListener('click', function (e) {
    var c = e.target.closest('.scard'); if (!c) return;
    state.staff = c.dataset.s;
    var tab = document.querySelector('.tab[data-tab="map"]');
    tab.click();
    renderChips(); renderList();
    fitCurrent();
  });

  scrim.addEventListener('click', closeDetail);
  document.getElementById('rbClose').addEventListener('click', function (e) {
    e.stopPropagation();
    closeRoute();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (sheet.classList.contains('on')) closeDetail();
    else if (ROUTE) closeRoute();
    else if (fullOn) setFull(false);
  });

  /* ---------------- boot ---------------- */
  function renderAll() { renderChips(); renderList(); }
  function boot() {
    var elStamp = document.getElementById('stampN');
    if (elStamp) elStamp.textContent = ITEMS.length;
    document.getElementById('tabMapN').textContent = ITEMS.length;
    document.getElementById('tabStaffN').textContent = EMPS.length;
    readPalette();
    initMap();
    renderStaff();
    renderAll();
    updateLocChip();
    updateSortAvailability();
    fitAll();
    updateArea();
    updateViewToggle();
    if (window.ResizeObserver) {
      new ResizeObserver(function () { if (km.ready) { try { km.map.invalidateSize(); } catch (e) {} } }).observe(box);
    } else {
      window.addEventListener('resize', function () { if (km.ready) { try { km.map.invalidateSize(); } catch (e) {} } });
    }
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onTheme = function () {
        readPalette();
        km.iconBase = {}; km.iconSel = {};
        renderLegend(); renderMarkers();
      };
      if (mq.addEventListener) mq.addEventListener('change', onTheme);
      else if (mq.addListener) mq.addListener(onTheme);
    }
  }
  /* 검증·디버그용 핸들 (화면에는 영향 없음) */
  window.__curly = {
    km: km, state: state, C: C,
    list: function () { return LIST; },
    fitCurrent: fitCurrent, fitAll: fitAll, openDetail: openDetail, setMapMode: setMapMode,
    setFull: setFull, isFull: function () { return fullOn; },
    scrollToList: scrollToList, scrollToMap: scrollToMap, updateViewToggle: updateViewToggle,
    viewMode: function () { return viewMode; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
