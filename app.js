/* 동림주류 거래처 관리 지도 — app logic */
(function () {
  'use strict';
  var D = window.CLIENTS, G = window.GEO;
  var ITEMS = D.items;
  var EMPS = D.employees;
  var EMP = {};
  EMPS.forEach(function (e) { EMP[e.s] = e; });

  var TODAY = D.generated || '2026-12-17';
  var DEC_START = '2026-12-01';
  var ST = { all: '전체', d7: '최근 7일', dec: '12월 거래', old: '30일+ 미거래' };

  var B = { lon0: 127.52, lon1: 129.43, lat0: 34.62, lat1: 35.96 };
  function merc(lat) { return Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * 180 / Math.PI; }
  function WX(lng) { return lng; }
  function WY(lat) { return -merc(lat); }
  function latOf(cy) { return (2 * Math.atan(Math.exp(-cy * Math.PI / 180)) - Math.PI / 2) * 180 / Math.PI; }

  var box = document.getElementById('mapbox');
  var cv = document.getElementById('pins');
  var ctx = cv.getContext('2d');
  var world = document.getElementById('world');
  var cardsEl = document.getElementById('cards');
  var sheet = document.getElementById('sheet');
  var sheetBody = document.getElementById('sheetBody');
  var scrim = document.getElementById('scrim');
  var qEl = document.getElementById('q');

  var state = { tab: 'map', staff: '전체', region: '전체', status: 'all', q: '', sel: null, sort: 'recent' };
  var view = { k: 1, cx: (B.lon0 + B.lon1) / 2, cy: (WY(B.lat0) + WY(B.lat1)) / 2 };
  var W = 0, H = 0, s0 = 1, dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  var C = { emp: {}, byId: {} };
  var hits = [], raf = 0, LIST = [], shown = 0;

  ITEMS.forEach(function (it) { C.byId[it.id] = it; });

  /* ---------------- 세부 동네(읍·면·동) 레이어 ---------------- */
  var DR = window.DONGS || {};
  var DONGS = DR.dongs || [], SGGS = DR.sggs || [], DASSIGN = DR.assign || {};
  DONGS.forEach(function (d) { d.k = d.lab + ' ' + d.n; });
  ITEMS.forEach(function (it) { it.dong = DASSIGN[it.id] || ''; });

  /* ---------------- 거리 · 기준점 ---------------- */
  var REF = null;               // { lat,lng,acc,kind:'gps'|'dong',label,sub }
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
    C.paper = g('--paper2'); C.accent = g('--accent'); C.sea = g('--sea'); C.gps = g('--gps') || '#1c6eb4';
    C.emp = {};
    EMPS.forEach(function (e) { C.emp[e.s] = g('--e-' + e.s) || '#8b949b'; });
  }

  /* ---------------- basemap ---------------- */
  var NS = 'http://www.w3.org/2000/svg';
  function buildBase() {
    var frag = document.createDocumentFragment();
    G.feats.forEach(function (f) {
      var d = '';
      f.r.forEach(function (r) {
        d += 'M';
        for (var i = 0; i < r.length; i++) d += (i ? 'L' : '') + r[i][0].toFixed(5) + ' ' + WY(r[i][1]).toFixed(5);
        d += 'Z';
      });
      var p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('class', f.p === '부산' ? 'busan' : f.p === '경남' ? 'gyeongnam' : 'other');
      frag.appendChild(p);
    });
    world.appendChild(frag);
  }

  /* ---------------- view ---------------- */
  function measure() {
    W = box.clientWidth || 320; H = box.clientHeight || 240;
    s0 = Math.min(W / (B.lon1 - B.lon0), H / (WY(B.lat0) - WY(B.lat1))) * 0.95;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  }
  function applyView() {
    var s = s0 * view.k;
    var halfW = W / (2 * s), halfH = H / (2 * s);
    document.getElementById('basemap').setAttribute('viewBox',
      (view.cx - halfW).toFixed(6) + ' ' + (view.cy - halfH).toFixed(6) + ' ' + (2 * halfW).toFixed(6) + ' ' + (2 * halfH).toFixed(6));
  }
  function clampView() {
    var s = s0 * view.k;
    var halfW = W / (2 * s), halfH = H / (2 * s);
    var cxm = (B.lon0 + B.lon1) / 2, cym = (WY(B.lat0) + WY(B.lat1)) / 2;
    var bw = (B.lon1 - B.lon0) / 2, bh = (WY(B.lat0) - WY(B.lat1)) / 2;
    var mx = Math.max(0, bw - halfW * 0.92), my = Math.max(0, bh - halfH * 0.92);
    view.cx = Math.min(cxm + mx, Math.max(cxm - mx, view.cx));
    view.cy = Math.min(cym + my, Math.max(cym - my, view.cy));
  }
  function render() {
    if (raf) return;
    raf = requestAnimationFrame(function () {
      raf = 0;
      if (!isFinite(view.k)) view.k = 1;
      if (view.k < 1) view.k = 1;
      if (view.k > 30) view.k = 30;
      clampView(); applyView(); draw();
    });
  }

  /* ---------------- drawing ---------------- */
  var ROADS = [
    [[129.04, 35.16], [129.05, 35.28], [129.12, 35.4], [129.22, 35.5]],
    [[129.05, 35.16], [128.96, 35.21], [128.88, 35.24], [128.72, 35.22], [128.63, 35.19], [128.56, 35.15], [128.47, 35.0], [128.42, 34.9]],
    [[128.66, 35.22], [128.45, 35.24], [128.28, 35.22], [128.13, 35.2], [128.05, 35.05], [128.05, 34.95], [128.28, 34.9], [128.4, 34.87]],
    [[128.88, 35.25], [128.78, 35.38], [128.75, 35.49], [128.66, 35.6]],
    [[129.05, 35.2], [128.9, 35.13], [128.78, 35.13], [128.7, 35.05], [128.62, 34.9]],
    [[129.04, 35.28], [128.95, 35.32], [128.88, 35.25]],
    [[128.6, 35.2], [128.52, 35.32], [128.5, 35.5], [128.42, 35.68]],
    [[128.13, 35.2], [128.02, 35.33], [127.92, 35.48], [127.9, 35.7]]
  ];

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawGrid(s) {
    var step = view.k < 1.6 ? 0.2 : view.k < 3 ? 0.1 : view.k < 7 ? 0.05 : view.k < 16 ? 0.02 : 0.01;
    var lonA = view.cx - (W / 2) / s, lonB = view.cx + (W / 2) / s;
    var latA = latOf(view.cy + (H / 2) / s), latB = latOf(view.cy - (H / 2) / s);
    ctx.save();
    ctx.strokeStyle = C.line; ctx.globalAlpha = 0.4; ctx.lineWidth = 1;
    ctx.beginPath();
    for (var ln = Math.ceil(lonA / step) * step; ln < lonB; ln += step) {
      var x = Math.round(W / 2 + (WX(ln) - view.cx) * s) + 0.5;
      ctx.moveTo(x, 0); ctx.lineTo(x, H);
    }
    for (var la = Math.ceil(latA / step) * step; la < latB; la += step) {
      var y = Math.round(H / 2 + (WY(la) - view.cy) * s) + 0.5;
      ctx.moveTo(0, y); ctx.lineTo(W, y);
    }
    ctx.stroke(); ctx.restore();
  }

  function drawRoads(s) {
    ctx.save();
    ctx.strokeStyle = C.ink3; ctx.globalAlpha = 0.3; ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ROADS.forEach(function (pts) {
      var p = pts.map(function (q) { return [W / 2 + (WX(q[0]) - view.cx) * s, H / 2 + (WY(q[1]) - view.cy) * s]; });
      ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]);
      for (var i = 1; i < p.length - 1; i++) {
        var mx = (p[i][0] + p[i + 1][0]) / 2, my = (p[i][1] + p[i + 1][1]) / 2;
        ctx.quadraticCurveTo(p[i][0], p[i][1], mx, my);
      }
      ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
      ctx.stroke();
    });
    ctx.restore();
  }

  function haloText(txt, x, y, font, fill, alpha) {
    ctx.save();
    ctx.font = font; ctx.lineJoin = 'round'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.4; ctx.strokeStyle = C.paper; ctx.globalAlpha = 0.88 * (alpha == null ? 1 : alpha);
    ctx.strokeText(txt, x, y);
    ctx.globalAlpha = (alpha == null ? 1 : alpha); ctx.fillStyle = fill; ctx.fillText(txt, x, y);
    ctx.restore();
  }

  /* --- 라벨 충돌 배치기 --- */
  var AVOID = [];
  function overlayRects() {
    var br = box.getBoundingClientRect(), out = [];
    ['.mleft', '.mapctl'].forEach(function (sel) {
      var el = document.querySelector(sel);
      if (!el) return;
      var r = el.getBoundingClientRect();
      if (!r.width || r.bottom < br.top || r.top > br.bottom) return;
      out.push({ x0: r.left - br.left - 3, y0: r.top - br.top - 3, x1: r.right - br.left + 3, y1: r.bottom - br.top + 3 });
    });
    return out;
  }
  function Place(keep) { this.items = []; if (keep) this.items = keep; }
  Place.prototype.free = function (x, y, w, h, bubbles) {
    var p = 3;
    if (x - w / 2 < p || x + w / 2 > W - p || y - h / 2 < p || y + h / 2 > H - p) return false;
    for (var a = 0; a < AVOID.length; a++) {
      var r = AVOID[a];
      if (x + w / 2 > r.x0 && x - w / 2 < r.x1 && y + h / 2 > r.y0 && y - h / 2 < r.y1) return false;
    }
    for (var i = 0; i < this.items.length; i++) {
      var q = this.items[i];
      if (Math.abs(q.x - x) < (q.w + w) / 2 + 4 && Math.abs(q.y - y) < (q.h + h) / 2 + 2.5) return false;
    }
    if (bubbles) for (var j = 0; j < bubbles.length; j++) {
      var b = bubbles[j];
      if (Math.hypot(b.x - x, b.y - y) < b.r + h * 0.72 + 2) return false;
    }
    return true;
  };
  Place.prototype.take = function (x, y, w, h, txt) { this.items.push({ x: x, y: y, w: w, h: h, t: txt || '' }); };
  Place.prototype.sameNear = function (txt, x, y) {
    for (var i = 0; i < this.items.length; i++) {
      var q = this.items[i];
      if (q.t === txt && Math.abs(q.x - x) < 90 && Math.abs(q.y - y) < 70) return true;
    }
    return false;
  };

  function labelBox(txt, size, weight, opts) {
    opts = opts || {};
    var font = (weight || 800) + ' ' + size.toFixed(1) + 'px Pretendard, sans-serif';
    ctx.save(); ctx.font = font;
    var tw = ctx.measureText(txt).width;
    var w = tw + (opts.padX == null ? 2 : opts.padX), h = size * 1.25;
    ctx.restore();
    return { font: font, tw: tw, w: w, h: h };
  }

  /* 시·군 / 구·시 / 읍·면·동을 줌에 따라 단계적으로 그린다 */
  var geoPlace = null;
  function drawGeoLabels(s, bubbles) {
    var k = view.k;
    var place = new Place();
    geoPlace = place;

    // 줌이 높을 수록 세부 이름을 먼저 배치(우선권)
    var cityFade = k <= 2.6 ? 1 : Math.max(0, 1 - (k - 2.6) / 1.5);
    var sggAlpha = Math.min(1, Math.max(0, (k - 1.35) / 0.5));
    var dongAlpha = Math.min(1, Math.max(0, (k - 2.15) / 0.55));

    var tiers = [];
    if (cityFade > 0.02) tiers.push('city');
    if (sggAlpha > 0.02) tiers.push('sgg');
    if (dongAlpha > 0.02) tiers.push('dong');
    if (k >= 3.0) tiers.reverse();

    tiers.forEach(function (tier) {
      if (tier === 'city') drawCityTier(s, bubbles, place, cityFade);
      else if (tier === 'sgg') drawSggTier(s, bubbles, place, sggAlpha);
      else drawDongTier(s, bubbles, place, dongAlpha);
    });
  }

  function drawCityTier(s, bubbles, place, alpha) {
    var k = view.k;
    var list = G.labels.slice().sort(function (a, b) {
      var ra = a[4] === 'major' ? 0 : 1, rb = b[4] === 'major' ? 0 : 1;
      return ra - rb || b[3] - a[3];
    });
    list.forEach(function (lb) {
      if (lb[4] === 'county' && k < 1.7) return;
      var bx = W / 2 + (WX(lb[1]) - view.cx) * s, by = H / 2 + (WY(lb[2]) - view.cy) * s;
      if (bx < -60 || bx > W + 60 || by < -30 || by > H + 30) return;
      var size = (lb[4] === 'major' ? 12.4 : lb[4] === 'city' ? 11.4 : 10.4);
      if (view.k > 2.2) size *= 1.08;
      var box = labelBox(lb[0], size, 800, { padX: 12 });
      var best = null;
      var cands = [[bx, by], [bx, by - 16], [bx, by + 16], [bx, by - 30], [bx, by + 30]];
      for (var c = 0; c < cands.length && !best; c++) {
        if (place.free(cands[c][0], cands[c][1], box.w, box.h + 6, bubbles)) best = cands[c];
      }
      if (!best) return;
      place.take(best[0], best[1], box.w, box.h + 6);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = C.paper;
      roundRect(best[0] - box.w / 2, best[1] - (box.h + 6) / 2, box.w, box.h + 6, 5); ctx.fill();
      ctx.globalAlpha = alpha * 0.9;
      ctx.strokeStyle = C.line; ctx.lineWidth = 0.8;
      roundRect(best[0] - box.w / 2, best[1] - (box.h + 6) / 2, box.w, box.h + 6, 5); ctx.stroke();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = lb[4] === 'major' ? C.ink : C.ink2;
      ctx.font = box.font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(lb[0], best[0], best[1] + 0.5);
      ctx.restore();
    });
  }

  function drawSggTier(s, bubbles, place, alpha) {
    var k = view.k;
    var size = Math.min(13.5, 10.2 + Math.max(0, k - 1.4) * 0.9);
    var list = SGGS.slice().sort(function (a, b) { return b.c - a.c; });
    list.forEach(function (g) {
      var bx = W / 2 + (WX(g.lng) - view.cx) * s, by = H / 2 + (WY(g.lat) - view.cy) * s;
      if (bx < -50 || bx > W + 50 || by < -24 || by > H + 24) return;
      var txt = g.lab;
      var box = labelBox(txt, size, 800, { padX: 10 });
      var best = null;
      var cands = [[bx, by], [bx, by - 15], [bx, by + 15], [bx - 26, by], [bx + 26, by]];
      for (var c = 0; c < cands.length && !best; c++) {
        if (place.free(cands[c][0], cands[c][1], box.w, box.h + 5, bubbles)) best = cands[c];
      }
      if (!best) return;
      place.take(best[0], best[1], box.w, box.h + 5);
      ctx.save();
      ctx.globalAlpha = alpha * 0.86;
      ctx.fillStyle = C.paper;
      roundRect(best[0] - box.w / 2, best[1] - (box.h + 5) / 2, box.w, box.h + 5, 4); ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = C.ink2;
      ctx.font = box.font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(txt, best[0], best[1] + 0.5);
      ctx.restore();
    });
  }

  function drawDongTier(s, bubbles, place, alpha) {
    var k = view.k;
    var size = Math.min(12.6, 9.6 + Math.max(0, k - 2.2) * 0.55);
    var byScale = Math.max(0, 1 - (k - 2.2) * 0.22);
    var list = DONGS.slice().sort(function (a, b) { return b.c * (1 + byScale) - a.c * (1 + byScale); });
    list.forEach(function (g) {
      var bx = W / 2 + (WX(g.lng) - view.cx) * s, by = H / 2 + (WY(g.lat) - view.cy) * s;
      if (bx < -40 || bx > W + 40 || by < -20 || by > H + 20) return;
      var txt = g.n;
      if (place.sameNear(txt, bx, by)) return;
      var box = labelBox(txt, size, 700, { padX: 4 });
      var best = null;
      var cands = [[bx, by], [bx, by - 13], [bx, by + 13], [bx - 24, by], [bx + 24, by], [bx, by - 25], [bx, by + 25]];
      for (var c = 0; c < cands.length && !best; c++) {
        if (place.free(cands[c][0], cands[c][1], box.w, box.h, bubbles)) best = cands[c];
      }
      if (!best) return;
      place.take(best[0], best[1], box.w, box.h, txt);
      haloText(txt, best[0], best[1], box.font, C.ink3, alpha);
    });
  }

  function clusterR(n) { return 8.5 + Math.min(6, Math.pow(n, 0.5) * 1.1); }

  function groupOffsets(list) {
    var map = {}, out = [];
    list.forEach(function (p) {
      var k = p.it.lat.toFixed(4) + ',' + p.it.lng.toFixed(4);
      (map[k] = map[k] || []).push(p);
    });
    Object.keys(map).forEach(function (k) {
      var g = map[k], n = g.length;
      if (n === 1) { out.push(g[0]); return; }
      var r = n > 6 ? 13 : 10;
      g.forEach(function (p, i) {
        var a = -Math.PI / 2 + i * 2 * Math.PI / n;
        p.ox = Math.cos(a) * r; p.oy = Math.sin(a) * r;
        out.push(p);
      });
    });
    return out;
  }

  function layoutPins(s) {
    var list = current(), pts = [];
    list.forEach(function (it) {
      var x = W / 2 + (WX(it.lng) - view.cx) * s, y = H / 2 + (WY(it.lat) - view.cy) * s;
      if (x < -40 || x > W + 40 || y < -40 || y > H + 40) return;
      pts.push({ it: it, x: x, y: y, ox: 0, oy: 0 });
    });
    pts = groupOffsets(pts);
    if (view.k < 4 && pts.length > 1) {
      var cell = view.k < 2 ? 46 : 34, grid = {}, cl = [];
      pts.forEach(function (p) {
        var gx = Math.floor((p.x + p.ox) / cell), gy = Math.floor((p.y + p.oy) / cell);
        var k = gx + ',' + gy;
        if (!grid[k]) { grid[k] = { n: 0, sx: 0, sy: 0, items: [] }; cl.push(grid[k]); }
        var g = grid[k]; g.n++; g.sx += p.x + p.ox; g.sy += p.y + p.oy; g.items.push(p.it);
      });
      cl = mergeClusters(cl);
      pts = cl.map(function (g) {
        return { x: g.sx / g.n, y: g.sy / g.n, ox: 0, oy: 0, n: g.n, items: g.items, it: g.n === 1 ? g.items[0] : null };
      });
    }
    return pts;
  }

  function mergeClusters(cl) {
    for (var pass = 0; pass < 8; pass++) {
      var merged = false;
      for (var i = 0; i < cl.length; i++) {
        if (!cl[i]) continue;
        for (var j = i + 1; j < cl.length; j++) {
          if (!cl[j]) continue;
          var a = cl[i], b = cl[j];
          var d = Math.hypot(a.sx / a.n - b.sx / b.n, a.sy / a.n - b.sy / b.n);
          if (d < (clusterR(a.n) + clusterR(b.n)) * 0.92) {
            a.n += b.n; a.sx += b.sx; a.sy += b.sy; a.items = a.items.concat(b.items);
            cl[j] = null; merged = true;
          }
        }
      }
      cl = cl.filter(function (x) { return !!x; });
      if (!merged) break;
    }
    return cl;
  }

  function drawPins(pts, s) {
    hits = pts;
    var showLetter = view.k >= 3.2;
    // rings for same-spot groups are drawn as clusters already
    pts.forEach(function (p) {
      if (p.n && p.n > 1) {
        var tally = {}, best = '', bn = -1;
        p.items.forEach(function (i) { tally[i.s] = (tally[i.s] || 0) + 1; });
        Object.keys(tally).forEach(function (k) { if (tally[k] > bn) { bn = tally[k]; best = k; } });
        var col = C.emp[best] || C.ink3, r = clusterR(p.n);
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 6.2832);
        ctx.fillStyle = col; ctx.globalAlpha = 0.93; ctx.fill(); ctx.globalAlpha = 1;
        ctx.lineWidth = 1.8; ctx.strokeStyle = C.paper; ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.font = '800 ' + (p.n > 9 ? 9.5 : 10.5) + 'px "JetBrains Mono", monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(p.n), p.x, p.y + 0.5);
        return;
      }
      var it = p.it, col = C.emp[it.s] || C.ink3;
      var x = p.x + p.ox, y = p.y + p.oy;
      var sel = it.id === state.sel;
      if (sel) {
        ctx.beginPath(); ctx.arc(x, y, 14, 0, 6.2832);
        ctx.fillStyle = col; ctx.globalAlpha = 0.18; ctx.fill(); ctx.globalAlpha = 1;
      }
      var r = showLetter ? 6.2 : sel ? 5.4 : 4.1;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832);
      ctx.fillStyle = col; ctx.fill();
      ctx.lineWidth = showLetter ? 1.6 : sel ? 2.4 : 1.6;
      ctx.strokeStyle = C.paper; ctx.stroke();
      if (showLetter) {
        ctx.fillStyle = '#fff';
        ctx.font = '700 7.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(it.s, x, y + 0.4);
      }
    });
    var sp = pts.filter(function (p) { return p.it && p.it.id === state.sel; })[0];
    if (sp) {
      var it2 = sp.it, x2 = sp.x + sp.ox, y2 = sp.y + sp.oy;
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.font = '800 12px Pretendard, sans-serif';
      var ly = y2 + 18;
      if (ly > H - 34) ly = y2 - 34;
      var nm = it2.name;
      while (ctx.measureText(nm).width > W - 40 && nm.length > 3) nm = nm.slice(0, -2);
      if (nm !== it2.name) nm += '…';
      var tw = ctx.measureText(nm).width;
      ctx.fillStyle = C.paper; ctx.globalAlpha = 0.95;
      roundRect(x2 - tw / 2 - 7, ly - 3, tw + 14, 20, 6); ctx.fill(); ctx.globalAlpha = 1;
      ctx.strokeStyle = C.line; ctx.lineWidth = 1;
      roundRect(x2 - tw / 2 - 7, ly - 3, tw + 14, 20, 6); ctx.stroke();
      ctx.fillStyle = C.ink; ctx.fillText(nm, x2, ly + 1);
    }
  }

  /* --- 상호명 라벨 (고배율) --- */
  function drawStoreLabels(pts, s, place) {
    if (view.k < 5.0) return;
    var maxN = view.k >= 9 ? 42 : view.k >= 6.5 ? 28 : 14;
    var cand = pts.filter(function (p) { return p.it; }).map(function (p) {
      var dx = p.x + p.ox - W / 2, dy = p.y + p.oy - H / 2;
      return { p: p, it: p.it, c: Math.hypot(dx, dy), sel: p.it.id === state.sel };
    });
    cand.sort(function (a, b) {
      if (a.sel !== b.sel) return a.sel ? -1 : 1;
      return a.c - b.c;
    });
    var size = view.k >= 7 ? 10.6 : 9.8;
    cand.slice(0, maxN).forEach(function (o) {
      var it = o.it;
      var x = o.p.x + o.p.ox, y = o.p.y + o.p.oy;
      var nm = it.name;
      var box = labelBox(nm, size, 800, { padX: 8 });
      if (box.w > W * 0.62) {
        while (nm.length > 3 && labelBox(nm + '…', size, 800, { padX: 8 }).w > W * 0.5) nm = nm.slice(0, -1);
        nm += '…';
        box = labelBox(nm, size, 800, { padX: 8 });
      }
      var cands = [[x, y + 11], [x, y - 11], [x, y + 22], [x, y - 22], [x + box.w / 2 + 8, y], [x - box.w / 2 - 8, y]];
      var best = null;
      for (var c = 0; c < cands.length && !best; c++) {
        if (place.free(cands[c][0], cands[c][1], box.w, box.h, null)) best = cands[c];
      }
      if (!best) return;
      place.take(best[0], best[1], box.w, box.h);
      ctx.save();
      ctx.globalAlpha = 0.86; ctx.fillStyle = C.paper;
      roundRect(best[0] - box.w / 2 + 1, best[1] - box.h / 2 - 0.5, box.w - 2, box.h + 1, 3.5); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = o.sel ? C.accent : C.ink;
      ctx.font = box.font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(nm, best[0], best[1] + 0.5);
      ctx.restore();
    });
  }

  /* --- 내 위치 / 기준점 표시 --- */
  function drawRef(s, part) {
    if (!REF) return;
    var x = W / 2 + (WX(REF.lng) - view.cx) * s, y = H / 2 + (WY(REF.lat) - view.cy) * s;
    if (x < -80 || x > W + 80 || y < -80 || y > H + 80) return;
    var mPerPx = 111320 * Math.cos(latOf(view.cy) * Math.PI / 180) / s;
    if (part === 'ring') {
      var acc = REF.kind === 'gps' ? Math.max(REF.acc || 0, 60) : 300;
      var rAcc = acc / mPerPx;
      ctx.save();
      if (rAcc > 11) {
        ctx.beginPath(); ctx.arc(x, y, Math.min(rAcc, Math.max(W, H) * 1.4), 0, 6.2832);
        ctx.fillStyle = C.gps; ctx.globalAlpha = REF.kind === 'gps' ? 0.1 : 0.06; ctx.fill();
        ctx.globalAlpha = REF.kind === 'gps' ? 0.34 : 0.2;
        ctx.setLineDash([4, 4]); ctx.lineWidth = 1; ctx.strokeStyle = C.gps; ctx.stroke();
      }
      var r1 = 1000 / mPerPx;
      ctx.setLineDash([]);
      if (r1 > 26) {
        ctx.beginPath(); ctx.arc(x, y, r1, 0, 6.2832);
        ctx.globalAlpha = 0.18; ctx.setLineDash([2, 5]); ctx.lineWidth = 1; ctx.strokeStyle = C.gps; ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.5;
        ctx.font = '600 9px "JetBrains Mono", monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillStyle = C.gps; ctx.fillText('1km', x + r1 * 0.7, y - r1 * 0.7);
      }
      ctx.restore();
      return;
    }
    ctx.save();
    if (REF.kind === 'gps') {
      ctx.beginPath(); ctx.arc(x, y, 15, 0, 6.2832);
      ctx.fillStyle = C.gps; ctx.globalAlpha = 0.18; ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(x, y, 6.4, 0, 6.2832);
      ctx.fillStyle = C.gps; ctx.fill();
      ctx.lineWidth = 2.4; ctx.strokeStyle = '#fff'; ctx.stroke();
    } else {
      ctx.beginPath(); ctx.arc(x, y, 5.4, 0, 6.2832);
      ctx.fillStyle = C.accent; ctx.fill();
      ctx.lineWidth = 2.2; ctx.strokeStyle = C.paper; ctx.stroke();
    }
    ctx.restore();
  }

  function drawScale(s) {
    var kmPerPx = 111.32 * Math.cos(latOf(view.cy) * Math.PI / 180) / s;
    var opts = [1, 2, 5, 10, 20, 50, 100], pick = 10;
    for (var i = 0; i < opts.length; i++) {
      var px = opts[i] / kmPerPx;
      if (px >= 44 && px <= 110) { pick = opts[i]; break; }
      if (px < 44) pick = opts[i];
    }
    var wpx = Math.round(Math.min(120, pick / kmPerPx));
    var bar = document.querySelector('#scale i');
    if (bar) bar.style.width = wpx + 'px';
    var t = document.getElementById('scaleTxt');
    if (t) t.textContent = pick + 'km';
  }

  function draw() {
    var s = s0 * view.k;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    AVOID = overlayRects();
    var lay = layoutPins(s);
    var bubbles = [];
    lay.forEach(function (p) {
      if (p.n && p.n > 1) bubbles.push({ x: p.x, y: p.y, r: clusterR(p.n) });
      else if (p.it) bubbles.push({ x: p.x + p.ox, y: p.y + p.oy, r: 6.5 });
    });
    drawGrid(s);
    drawRoads(s);
    drawRoute(s);
    drawRef(s, 'ring');
    drawPins(lay, s);
    drawGeoLabels(s, bubbles);
    drawStoreLabels(lay, s, geoPlace);
    drawRouteLabels(s);
    drawRef(s, 'dot');
    drawScale(s);
    var onScreen = 0;
    for (var q = 0; q < lay.length; q++) {
      var px = lay[q].x + lay[q].ox, py = lay[q].y + lay[q].oy;
      if (px > 6 && px < W - 6 && py > 6 && py < H - 6) onScreen++;
    }
    updateMapHint(onScreen);
    queueArea();
  }

  /* ---------------- filtering ---------------- */
  function hay(it) {
    return [it.name, it.rep, it.addr, it.addr1, it.addr2, it.s, it.sn, it.id, it.jong, it.up, it.sgg, it.region, it.dong]
      .filter(Boolean).join(' ').toLowerCase();
  }
  function statusOk(it) {
    if (state.status === 'all') return true;
    var d = it.days;
    if (state.status === 'd7') return d != null && d <= 7;
    if (state.status === 'dec') return !!it.last && it.last >= DEC_START;
    if (state.status === 'old') return d == null || d >= 30;
    return true;
  }
  function pass(it, skip) {
    if (state.q && hay(it).indexOf(state.q) < 0) return false;
    if (skip !== 'staff' && state.staff !== '전체' && it.s !== state.staff) return false;
    if (skip !== 'region' && state.region !== '전체' && it.region !== state.region) return false;
    if (skip !== 'status' && !statusOk(it)) return false;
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
    var rowT = document.getElementById('rowStatus');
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
    var save = state.status;
    rowT.innerHTML = '<span class="lab">거래</span>' +
      Object.keys(ST).map(function (k) {
        state.status = k;
        var n = ITEMS.filter(function (i) { return pass(i, null); }).length;
        return chipHTML(k, ST[k], save === k, n, null, n === 0 && save !== k, false);
      }).join('');
    state.status = save;
    [rowS, rowR, rowT].forEach(centerActive);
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
      '<div class="c-top"><span class="c-stamp">' + esc(it.s) + '</span>' +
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
      f.textContent = '동림주류 거래처 현황 ' + TODAY + ' 기준 · ' + LIST.length + '곳 표시 · 좌표는 주소 기반(구글 지오코딩).';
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
      cardsEl.innerHTML = '<div class="empty"><b>조건에 맞는 거래처가 없습니다</b>검색어나 사원·지역·거래 필터를 바꿔 보세요.</div>';
    } else {
      appendCards(BATCH);
    }
    markSelected();
    renderLegend();
    updateMapHint();
  }

  function updateMapHint(onScreen) {
    var msg = document.getElementById('mapmsg');
    if (!msg) return;
    if (!LIST.length) {
      msg.textContent = '표시할 거래처가 없습니다';
      msg.style.display = 'block';
      return;
    }
    if (onScreen == null) { msg.style.display = 'none'; return; }
    if (view.k >= 2.6 && !onScreen) {
      msg.textContent = '이 근처엔 거래처가 없어요 · 지도를 옮겨 보세요';
      msg.style.display = 'block';
      return;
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
  function addrHref(addr) {
    return 'https://m.map.naver.com/search2/search.naver?query=' + encodeURIComponent(addr || '');
  }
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
    var wcls = 'badge ' + w.cls;
    var tel = (it.tel || '').replace(/[^0-9+]/g, '');
    var hp = (it.hp || '').replace(/[^0-9+]/g, '');
    var memoVal = getMemo(it.id);
    var refDist = distOf(it);
    var addrFull = (it.addr || '').replace(/\s+/g, ' ').trim();
    var addr1 = tidyAddr(it.addr1 || it.addr);
    var addrFull = tidyAddr(addrFull) || addrFull;
    var addr2 = (it.addr2 || '').trim();
    if (addr2 && addr1.indexOf(addr2.replace(/[()]/g, '')) >= 0) addr2 = '';
    if (addr2 && addr1.replace(/\s/g, '').indexOf(addr2.replace(/[()\s]/g, '')) >= 0) addr2 = '';
    var telLinks = '';
    if (it.tel) telLinks += '<a class="lnk" href="tel:' + tel + '"><svg viewBox="0 0 24 24"><path d="M6.5 3h3l1.5 4-2 1.5a12 12 0 0 0 5.5 5.5L16 12l4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 3.5 5.2 2 2 0 0 1 5.5 3z"/></svg>' + esc(it.tel) + '</a>';
    if (it.hp) telLinks += '<a class="lnk" href="tel:' + hp + '"><svg viewBox="0 0 24 24"><rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M11 18.5h2"/></svg>' + esc(it.hp) + '</a>';
    var navUrl = navUrls(it);

    sheetBody.innerHTML =
      '<div class="sh-top">' +
      '<div class="sh-stamp" style="--cc:var(--e-' + it.s + ')"><b>' + esc(it.s) + '</b><span>' + esc(it.sn) + '</span></div>' +
      '<div style="min-width:0"><div class="sh-name">' + esc(it.name) + '</div>' +
      '<p class="sh-sub"><span class="mono">' + esc(it.id) + '</span> · ' + esc(it.sgg + (it.dong ? ' ' + it.dong : '')) + '</p></div>' +
      '<button class="sh-x" id="shClose" type="button" aria-label="닫기">✕</button></div>' +
      '<div class="sh-badges"><span class="' + wcls + '">' + daysTxt(it) + (it.last ? ' · ' + it.last : '') + '</span>' +
      (it.region ? '<span class="badge k">' + esc(it.region) + '</span>' : '') +
      (it.up ? '<span class="badge k">' + esc(it.up) + '</span>' : '') +
      (it.jong ? '<span class="badge k">' + esc(it.jong) + '</span>' : '') + '</div>' +
      routeSumHTML(it) +
      '<iframe id="gmapFrame" title="거래처 위치 지도" style="width:100%;height:210px;border:0;border-radius:12px"></iframe>' +
      '<p class="mapnote">지도는 구글 지도 기준입니다. 주소를 복사해 내비게이션에 붙여넣어도 됩니다.</p>' +
      '<dl class="facts">' +
      '<dt>담당</dt><dd style="color:var(--e-' + it.s + ');font-weight:800">' + esc(it.s + ' · ' + it.sn) + '</dd>' +
      '<dt>대표자</dt><dd>' + (it.rep ? esc(it.rep) : '-') + '</dd>' +
      '<dt>지역</dt><dd>' + esc(it.sgg + (it.dong ? ' · ' + it.dong : '')) + '</dd>' +
      (refDist != null ? '<dt>거리</dt><dd><span class="mono" style="color:var(--gps)">' + fmtDist(refDist) + '</span> · ' + (REF.kind === 'gps' ? '내 위치' : esc(REF.label)) + '에서 직선거리</dd>' : '') +
      '<dt>최종거래</dt><dd>' + (it.last ? '<span class="mono">' + it.last + '</span> · ' + daysTxt(it) : '기록 없음') + '</dd>' +
      '</dl>' +
      '<div class="addrbox"><div class="row"><span class="tag">주소</span><span class="val" id="addrText">' + esc(addrFull) + '</span></div>' +
      (addr2 ? '<div class="row"><span class="tag">참고</span><span class="val">' + esc(addr2) + '</span></div>' : '') + '</div>' +
      '<div class="navbox">' +
      '<div class="nav-h">길 안내</div>' +
      '<button class="navbtn go" id="navOnMap" type="button">' +
      '<svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/></svg>지도에서 경로 보기</button>' +
      '<div class="navrow">' +
      '<a class="navbtn" id="navNaver" href="' + navUrl.naver + '">네이버 길찾기</a>' +
      '<a class="navbtn" id="navKakao" href="' + navUrl.kakao + '">카카오 길찾기</a>' +
      '<a class="navbtn" id="navGoogle" href="' + navUrl.google + '">구글 길찾기</a>' +
      '</div>' +
      '<div class="navbtns">' +
      '<button class="lnk primary" id="copyAddr" type="button"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>주소 복사</button>' +
      telLinks +
      '<a class="lnk" href="' + addrHref(addr1 || addrFull) + '">네이버지도</a>' +
      '</div>' +
      '<p class="navnote">누르면 도착지가 자동으로 들어간 길찾기가 열립니다. 티맵·아이나비 등 다른 내비는 <b>주소 복사</b> 후 붙여넣으세요.</p>' +
      '</div>' +
      (it.note ? '<div class="note"><b>비고</b>' + esc(it.note) + '</div>' : '') +
      '<div class="memo-wrap"><h4>영업 메모 · 이 기기에 자동 저장</h4>' +
      '<textarea class="memo" id="memo" placeholder="예: 사장님 성함, 사케 5종 입고 문의, 재방문일, 대금 결제일">' + esc(memoVal) + '</textarea>' +
      '<div class="saved" id="saved">저장됨</div></div>';

    var f = document.getElementById('gmapFrame');
    if (f) f.src = 'https://maps.google.com/maps?q=' + it.lat.toFixed(6) + ',' + it.lng.toFixed(6) + '&z=16&output=embed';

    document.getElementById('shClose').addEventListener('click', closeDetail);
    document.getElementById('copyAddr').addEventListener('click', function () {
      copyText(addrFull, '주소 복사 완료', document.getElementById('addrText'));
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

    // 지도 이동
    var s = s0 * view.k;
    var sx = W / 2 + (WX(it.lng) - view.cx) * s, sy = H / 2 + (WY(it.lat) - view.cy) * s;
    if (view.k < 4 || sx < 18 || sx > W - 18 || sy < 18 || sy > H - 18) {
      animateTo(it.lng, WY(it.lat), Math.max(view.k, 5));
    }
    sheet.classList.add('on'); sheet.setAttribute('aria-hidden', 'false');
    document.body.classList.add('open');
    scrim.classList.add('on');
    highlightCard(it.id);
    draw();
  }
  function closeDetail() {
    sheet.classList.remove('on'); sheet.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('open');
    scrim.classList.remove('on');
    state.sel = null;
    markSelected();
    draw();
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
    fitRoute();
    toast('경로를 그렸어요 · ' + routeLine(ROUTE.m, ROUTE.min));
  }
  function closeRoute(quiet) {
    if (!ROUTE) return;
    ROUTE = null;
    box.classList.remove('routing');
    draw();
    if (!quiet) toast('경로 안내를 닫았어요');
  }
  function fitRoute() {
    if (!ROUTE) return;
    var f = ROUTE.from, t = ROUTE.to;
    var x0 = Math.min(f.lng, t.lng), x1 = Math.max(f.lng, t.lng);
    var y0 = Math.min(f.lat, t.lat), y1 = Math.max(f.lat, t.lat);
    var padX = Math.max(0.0045, (x1 - x0) * 0.22), padY = Math.max(0.0045, (y1 - y0) * 0.22);
    x0 -= padX; x1 += padX; y0 -= padY; y1 += padY;
    var cx = (x0 + x1) / 2, cy = (WY(y0) + WY(y1)) / 2;
    var bw = Math.max(0.002, x1 - x0), bh = Math.max(0.002, WY(y0) - WY(y1));
    var k = Math.min(W / (bw * s0), H / (bh * s0)) * 0.8;
    animateTo(cx, cy, Math.max(1.1, Math.min(30, k)));
  }

  function routeGeom(s) {
    var a = { x: W / 2 + (WX(ROUTE.from.lng) - view.cx) * s, y: H / 2 + (WY(ROUTE.from.lat) - view.cy) * s };
    var b = { x: W / 2 + (WX(ROUTE.to.lng) - view.cx) * s, y: H / 2 + (WY(ROUTE.to.lat) - view.cy) * s };
    var dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
    var bend = Math.min(54, d * 0.15);
    return { a: a, b: b, d: d, c: { x: (a.x + b.x) / 2 - dy / d * bend, y: (a.y + b.y) / 2 + dx / d * bend } };
  }
  function qPoint(g, t) {
    var u = 1 - t;
    return { x: u * u * g.a.x + 2 * u * t * g.c.x + t * t * g.b.x,
      y: u * u * g.a.y + 2 * u * t * g.c.y + t * t * g.b.y };
  }
  function drawRoute(s) {
    if (!ROUTE) return;
    var g = routeGeom(s);
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(g.a.x, g.a.y); ctx.quadraticCurveTo(g.c.x, g.c.y, g.b.x, g.b.y);
    ctx.lineWidth = 8; ctx.strokeStyle = C.paper; ctx.globalAlpha = 0.7; ctx.stroke();
    ctx.globalAlpha = 1; ctx.lineWidth = 3.4; ctx.strokeStyle = C.accent;
    ctx.setLineDash([9, 7]); ctx.stroke(); ctx.setLineDash([]);
    var steps = Math.max(2, Math.min(9, Math.round(g.d / 74)));
    for (var i = 1; i < steps; i++) {
      var t = i / steps, p = qPoint(g, t), q = qPoint(g, Math.min(1, t + 0.02));
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(q.y - p.y, q.x - p.x));
      ctx.beginPath(); ctx.moveTo(5.2, 0); ctx.lineTo(-3.6, 4.4); ctx.lineTo(-3.6, -4.4); ctx.closePath();
      ctx.fillStyle = C.accent; ctx.fill(); ctx.restore();
    }
    /* 출발 */
    ctx.beginPath(); ctx.arc(g.a.x, g.a.y, 13, 0, 6.2832);
    ctx.fillStyle = C.gps; ctx.globalAlpha = 0.16; ctx.fill(); ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.arc(g.a.x, g.a.y, 6.4, 0, 6.2832);
    ctx.fillStyle = C.gps; ctx.fill(); ctx.lineWidth = 2.4; ctx.strokeStyle = C.paper; ctx.stroke();
    /* 도착 */
    ctx.beginPath(); ctx.arc(g.b.x, g.b.y, 15, 0, 6.2832);
    ctx.fillStyle = C.accent; ctx.globalAlpha = 0.16; ctx.fill(); ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.arc(g.b.x, g.b.y, 6.6, 0, 6.2832);
    ctx.fillStyle = C.accent; ctx.fill(); ctx.lineWidth = 2.4; ctx.strokeStyle = C.paper; ctx.stroke();
    ctx.restore();
  }
  function pill(txt, x, y, col, above) {
    ctx.save(); ctx.font = '800 10.5px Pretendard, sans-serif';
    var maxW = W - 64;
    while (txt.length > 4 && ctx.measureText(txt).width + 12 > maxW) txt = txt.slice(0, -1);
    if (ctx.measureText(txt).width + 12 > maxW) txt = txt.slice(0, 4) + '…';
    var w = ctx.measureText(txt).width + 12, h = 18;
    var bx = Math.max(4, Math.min(W - w - 4, x - w / 2));
    var by = above ? y - h - 4 : y + 4;
    by = Math.max(4, Math.min(H - h - 4, by));
    /* 지도 우측 조작 버튼(.mapctl) 밑으로는 라벨을 넣지 않는다 */
    if (by < 268) bx = Math.max(4, Math.min(W - 52 - w, bx));
    ctx.globalAlpha = 0.95; ctx.fillStyle = C.paper;
    roundRect(bx, by, w, h, 6); ctx.fill(); ctx.globalAlpha = 1;
    ctx.strokeStyle = col; ctx.lineWidth = 1.2; roundRect(bx, by, w, h, 6); ctx.stroke();
    ctx.fillStyle = col; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(txt, bx + 6, by + h / 2 + 0.5);
    ctx.restore();
  }
  function drawRouteLabels(s) {
    if (!ROUTE) return;
    var g = routeGeom(s);
    pill(ROUTE.from.kind === 'gps' ? '출발 · 내 위치' : '출발 · ' + ROUTE.from.label, g.a.x, g.a.y, C.gps, true);
    var nm = ROUTE.to.name;
    ctx.save(); ctx.font = '800 10.5px Pretendard, sans-serif';
    while (nm.length > 3 && ctx.measureText('도착 · ' + nm).width + 12 > W - 20) nm = nm.slice(0, -1);
    if (nm !== ROUTE.to.name) nm += '…';
    ctx.restore();
    pill('도착 · ' + nm, g.b.x, g.b.y, C.accent, false);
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
      var old = mine.slice().sort(function (a, b) { return (b.days == null ? 99999 : b.days) - (a.days == null ? 99999 : a.days); }).slice(0, 3);
      return '<article class="scard" data-s="' + esc(e.s) + '" style="--cc:var(--e-' + e.s + ')">' +
        '<div class="sc-top"><span class="sc-letter">' + esc(e.s) + '</span>' +
        '<div class="sc-who"><b>' + esc(e.name) + '</b><small>' + mine.length + '곳</small></div>' +
        '<span class="sc-go">지도 보기 →</span></div>' +
        '<div class="sc-bar"><i class="b7" style="width:' + (c7 / n * 100).toFixed(1) + '%"></i>' +
        '<i class="bm" style="width:' + (cMid / n * 100).toFixed(1) + '%"></i>' +
        '<i class="bo" style="width:' + (cOld / n * 100).toFixed(1) + '%"></i></div>' +
        '<div class="sc-nums"><span>최근 7일<b>' + c7 + '</b></span><span>12월<b>' + cDec + '</b></span><span>30일+<b>' + cOld + '</b></span></div>' +
        '<div class="sc-regions">' + tops.map(function (t) {
          return '<span>' + esc(t) + ' <b>' + sggCount[t] + '</b></span>';
        }).join('') + '</div>' +
        '<div class="sc-top5">오래된 곳: ' + old.map(function (o) {
          return esc(o.name) + ' <b>' + gapTxt(o.days) + '</b>';
        }).join(' · ') + '</div>' +
        '</article>';
    }).join('');
    document.getElementById('staffGrid').innerHTML = html;
  }

  /* ---------------- zoom ---------------- */
  function zoomAt(px, py, factor) {
    var s = s0 * view.k;
    var wx = view.cx + (px - W / 2) / s, wy = view.cy + (py - H / 2) / s;
    var k2 = Math.min(30, Math.max(1, view.k * factor));
    var s2 = s0 * k2;
    view.cx = wx - (px - W / 2) / s2;
    view.cy = wy - (py - H / 2) / s2;
    view.k = k2;
    render();
  }
  function animateTo(lng, cy, k) {
    var from = { cx: view.cx, cy: view.cy, k: view.k };
    var to = { cx: lng, cy: cy, k: k };
    var t0 = performance.now(), dur = 340;
    function step(t) {
      var e = Math.min(1, Math.max(0, (t - t0) / dur)), u = Math.max(0, Math.min(1, 1 - Math.pow(1 - e, 3)));
      view.cx = from.cx + (to.cx - from.cx) * u;
      view.cy = from.cy + (to.cy - from.cy) * u;
      view.k = from.k + (to.k - from.k) * u;
      render();
      if (e < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  function bboxOf(list) {
    if (!list.length) return null;
    var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    list.forEach(function (i) {
      if (i.lng < x0) x0 = i.lng; if (i.lng > x1) x1 = i.lng;
      if (i.lat < y0) y0 = i.lat; if (i.lat > y1) y1 = i.lat;
    });
    return { x0: x0 - 0.012, x1: x1 + 0.012, y0: y0 - 0.01, y1: y1 + 0.01 };
  }
  function fitTo(list) {
    var b = bboxOf(list);
    if (!b) return;
    var cx = (b.x0 + b.x1) / 2;
    var cy = (WY(b.y0) + WY(b.y1)) / 2;
    var bw = Math.max(0.012, b.x1 - b.x0), bh = Math.max(0.012, WY(b.y0) - WY(b.y1));
    var k = Math.min(W / (bw * s0), H / (bh * s0)) * 0.86;
    animateTo(cx, cy, Math.max(1.15, Math.min(20, k)));
  }
  function zoomAll() {
    animateTo((B.lon0 + B.lon1) / 2, (WY(B.lat0) + WY(B.lat1)) / 2, 1);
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
    for (var i = 0; i < G.feats.length; i++) {
      var f = G.feats[i];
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
    var lat = latOf(view.cy), lng = view.cx;
    var f = featAt(lng, lat);
    var nd = nearestDong(lat, lng);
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
    if (view.k <= 1.22) {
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
    updateLocChip();
    updateSortAvailability();
    renderList();
    draw();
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
    updateLocChip();
    updateSortAvailability();
    if (state.sort === 'near') setSort('recent');
    else renderList();
    draw();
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
    if (ROUTE) return;                  // 경로 화면은 fitRoute가 맞춘 그대로 둠
    var k = Math.max(view.k, 24);
    animateTo(lng, WY(lat), k);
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
    var cLat = REF ? REF.lat : latOf(view.cy), cLng = REF ? REF.lng : view.cx;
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

  /* ---------------- interaction: map ---------------- */
  var drag = null, pointers = {}, pinch0 = 0, moved = 0;
  box.addEventListener('pointerdown', function (e) {
    if (e.target.closest('.mapctl') || e.target.closest('.loc-chip') || e.target.closest('.area-badge') || e.target.closest('.routebar')) return;
    pointers[e.pointerId] = e;
    if (box.setPointerCapture) box.setPointerCapture(e.pointerId);
    if (Object.keys(pointers).length === 1) {
      drag = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy };
      moved = 0; box.classList.add('drag');
    } else if (Object.keys(pointers).length === 2) {
      var k = Object.keys(pointers);
      pinch0 = dist(pointers[k[0]], pointers[k[1]]);
      drag = null;
    }
  });
  function dist(a, b) { return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); }
  box.addEventListener('pointermove', function (e) {
    if (!pointers[e.pointerId]) return;
    pointers[e.pointerId] = e;
    var ids = Object.keys(pointers);
    if (ids.length === 2 && pinch0) {
      var d = dist(pointers[ids[0]], pointers[ids[1]]);
      if (d > 0) {
        var rect = box.getBoundingClientRect();
        var mx = (pointers[ids[0]].clientX + pointers[ids[1]].clientX) / 2 - rect.left;
        var my = (pointers[ids[0]].clientY + pointers[ids[1]].clientY) / 2 - rect.top;
        zoomAt(mx, my, d / pinch0);
        pinch0 = d;
      }
      return;
    }
    if (!drag) return;
    var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    moved = Math.max(moved, Math.hypot(dx, dy));
    var s = s0 * view.k;
    view.cx = drag.cx - dx / s;
    view.cy = drag.cy - dy / s;
    render();
  });
  function endPointer(e) {
    delete pointers[e.pointerId];
    if (Object.keys(pointers).length < 2) pinch0 = 0;
    if (drag && Object.keys(pointers).length === 0) {
      box.classList.remove('drag');
      if (moved < 7) tapAt(e.clientX, e.clientY);
      drag = null;
    }
  }
  box.addEventListener('pointerup', endPointer);
  box.addEventListener('pointercancel', endPointer);
  box.addEventListener('wheel', function (e) {
    e.preventDefault();
    var rect = box.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0016));
  }, { passive: false });

  function tapAt(clientX, clientY) {
    var rect = box.getBoundingClientRect();
    var x = clientX - rect.left, y = clientY - rect.top;
    var best = null, bd = 20;
    hits.forEach(function (p) {
      var d = Math.hypot(p.x + p.ox - x, p.y + p.oy - y);
      if (d < bd) { bd = d; best = p; }
    });
    if (!best) return;
    if (best.n && best.n > 1) {
      var lngs = best.items.map(function (i) { return i.lng; }), lats = best.items.map(function (i) { return i.lat; });
      var x0 = Math.min.apply(null, lngs) - 0.02, x1 = Math.max.apply(null, lngs) + 0.02;
      var y0 = Math.min.apply(null, lats) - 0.015, y1 = Math.max.apply(null, lats) + 0.015;
      var cx = (x0 + x1) / 2, cy = (WY(y0) + WY(y1)) / 2;
      var k = Math.min(W / ((x1 - x0) * s0), H / ((WY(y0) - WY(y1)) * s0)) * 0.9;
      animateTo(cx, cy, Math.max(view.k * 1.8, Math.min(18, k)));
      return;
    }
    openDetail(best.it);
  }

  document.getElementById('zin').addEventListener('click', function () { zoomAt(W / 2, H / 2, 1.7); });
  document.getElementById('zout').addEventListener('click', function () { zoomAt(W / 2, H / 2, 1 / 1.7); });
  document.getElementById('zreset').addEventListener('click', function () { zoomAll(); });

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
    if (state.tab === 'staff') closeDetail();
    else render();
  });

  document.querySelector('.filters').addEventListener('click', function (e) {
    var b = e.target.closest('.chip'); if (!b || b.disabled) return;
    var row = b.parentNode.id, v = b.dataset.v;
    if (row === 'rowStaff') state.staff = v;
    else if (row === 'rowRegion') state.region = v;
    else if (row === 'rowStatus') state.status = v;
    renderChips(); renderList(); render();
    if (row !== 'rowStatus' && (state.staff !== '전체' || state.region !== '전체')) fitTo(current());
    else if (state.staff === '전체' && state.region === '전체') zoomAll();
  });

  var qTimer = 0;
  qEl.addEventListener('input', function () {
    document.getElementById('searchBox').classList.toggle('hasq', qEl.value.length > 0);
    clearTimeout(qTimer);
    qTimer = setTimeout(function () {
      state.q = qEl.value.trim().toLowerCase();
      renderList(); render();
    }, 130);
  });
  document.getElementById('qClear').addEventListener('click', function () {
    qEl.value = ''; state.q = '';
    document.getElementById('searchBox').classList.remove('hasq');
    renderList(); render(); qEl.focus();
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
    if (!silent) draw();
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
      animateTo(REF.lng, WY(REF.lat), Math.max(view.k, 8));
      locate();
    } else locate();
  });
  document.getElementById('locChipX').addEventListener('click', function (e) {
    e.stopPropagation();
    clearRef();
    toast('내 위치 표시를 꿨어요');
  });
  document.getElementById('locChip').addEventListener('click', function () {
    if (REF) animateTo(REF.lng, WY(REF.lat), Math.max(view.k, 18));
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
    if (!ROUTE) animateTo(lng, WY(lat), Math.max(view.k, 18));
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
    renderChips(); renderList(); render();
    fitTo(current());
  });

  scrim.addEventListener('click', closeDetail);
  document.getElementById('rbClose').addEventListener('click', function (e) {
    e.stopPropagation();
    closeRoute();
  });
  document.getElementById('routebar').addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (sheet.classList.contains('on')) closeDetail();
    else if (ROUTE) closeRoute();
  });

  /* ---------------- boot ---------------- */
  function renderAll() { renderChips(); renderList(); render(); }
  function boot() {
    document.getElementById('hdDate').textContent = TODAY.replace(/-/g, '.');
    document.getElementById('stampN').textContent = ITEMS.length;
    document.getElementById('tabMapN').textContent = ITEMS.length;
    document.getElementById('tabStaffN').textContent = EMPS.length;
    readPalette();
    buildBase();
    measure();
    renderStaff();
    renderAll();
    updateLocChip();
    updateSortAvailability();
    updateArea();
    if (window.ResizeObserver) new ResizeObserver(function () { measure(); render(); }).observe(box);
    else window.addEventListener('resize', function () { measure(); render(); });
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onTheme = function () { readPalette(); renderLegend(); draw(); };
      if (mq.addEventListener) mq.addEventListener('change', onTheme);
      else if (mq.addListener) mq.addListener(onTheme);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
