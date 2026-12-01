/* Шанхай. Взгляд в прошлое: карта, карточки мест, сравнение фото,
   «я здесь», компас, маршруты, свои фото и выгрузка файлом. */
(function () {
  'use strict';

  var S = {
    data: null, points: [], byId: {}, routes: [],
    view: 'list', sel: null, route: null,
    me: null, heading: null, compassOn: false,
    base: Store.get('base', null), tone: Store.get('tone', 'dark'),
    visited: Store.get('visited', {}), items: [], mode: {}, filter: 'all'
  };
  var map, tiles, pins = {}, cone, meMark, routeLine, userPins = [];
  var $ = function (q, el) { return (el || document).querySelector(q); };
  var view = $('#view');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg) {
    var t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(function () { t.hidden = true; }, 3200);
  }
  function fmtDist(m) { return m < 950 ? Math.round(m / 10) * 10 + ' м' : (m / 1000).toFixed(m < 9500 ? 1 : 0).replace('.', ',') + ' км'; }
  /* Координаты для показа на текущей подложке */
  function P(lat, lng) { return S.base === 'amap' ? Geo.wgs2gcj(lat, lng) : [lat, lng]; }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  /* ---------- Карта ---------- */
  var BASES = {
    osm: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', opt: { maxZoom: 19, attribution: '© участники OpenStreetMap' } },
    amap: { url: 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}', opt: { maxZoom: 18, subdomains: '1234', attribution: '© 高德地图 AutoNavi' } }
  };

  function initMap() {
    var c = S.data.center;
    map = L.map('map', { zoomControl: false, attributionControl: true }).setView(P(c[0], c[1]), S.data.zoom || 14);
    map.attributionControl.setPrefix('');
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    setBase(S.base || 'osm', true);
    setTone(S.tone);
    map.on('click', function () { $('#layerMenu').hidden = true; });
    var zc = function () { $('#map').classList.toggle('z-low', map.getZoom() < 15); };
    map.on('zoomend', zc); zc();
    if (!S.base) probeOsm();
  }
  /* Если обычная карта не грузится (типичная ситуация в Китае без VPN), переключаемся на китайскую */
  function probeOsm() {
    var done = false, img = new Image();
    var fail = function () { if (done) return; done = true; setBase('amap'); toast('Обычная карта не загрузилась, включена китайская'); };
    var timer = setTimeout(fail, 4500);
    img.onload = function () { done = true; clearTimeout(timer); };
    img.onerror = function () { clearTimeout(timer); fail(); };
    img.src = 'https://tile.openstreetmap.org/14/13720/6692.png?probe=' + Date.now();
  }
  function setBase(name, silent) {
    var center = map.getCenter(), old = S.base, z = map.getZoom();
    var cw = old === 'amap' ? Geo.gcj2wgs(center.lat, center.lng) : [center.lat, center.lng];
    S.base = name;
    if (!silent) Store.set('base', name);
    if (tiles) map.removeLayer(tiles);
    tiles = L.tileLayer(BASES[name].url, BASES[name].opt).addTo(map);
    map.setMaxZoom(BASES[name].opt.maxZoom);
    map.setView(P(cw[0], cw[1]), Math.min(z, BASES[name].opt.maxZoom), { animate: false });
    drawPins(); drawCone(); drawMe(); drawRoute();
    syncMenu();
  }
  function setTone(t) { S.tone = t; Store.set('tone', t); document.body.dataset.tone = t; syncMenu(); }
  function syncMenu() {
    document.querySelectorAll('#layerMenu input').forEach(function (i) {
      i.checked = (i.name === 'base' && i.value === S.base) || (i.name === 'tone' && i.value === S.tone);
    });
  }

  function pinIcon(p, cls) {
    return L.divIcon({
      className: '', iconSize: [34, 34], iconAnchor: [17, 17],
      html: '<div class="pin ' + (cls || '') + (S.visited[p.id] ? ' is-seen' : '') + (S.sel === p.id ? ' is-sel' : '') +
        '" style="--h:' + (p.heading || 0) + 'deg">' + (p.heading == null ? '' : '<i></i>') + '<b></b></div>'
    });
  }
  function drawPins() {
    Object.keys(pins).forEach(function (k) { map.removeLayer(pins[k]); });
    pins = {};
    S.points.forEach(function (p) {
      pins[p.id] = L.marker(P(p.lat, p.lng), { icon: pinIcon(p), title: p.title, keyboard: true })
        .addTo(map).on('click', function () { pick(p.id); });
    });
    userPins.forEach(function (m) { map.removeLayer(m); });
    userPins = S.items.filter(function (i) { return i.kind === 'point' && i.lat != null; }).map(function (i) {
      return L.marker(P(i.lat, i.lng), { icon: pinIcon({ id: i.id, heading: i.heading }, 'is-mine'), title: i.title })
        .addTo(map).on('click', function () { setView('mine'); });
    });
  }
  function refreshPin(id) { if (pins[id]) pins[id].setIcon(pinIcon(S.byId[id])); }

  /* Сектор обзора: откуда и куда смотреть */
  function drawCone() {
    if (cone) { map.removeLayer(cone); cone = null; }
    var p = S.byId[S.sel];
    if (!p || p.heading == null) return;
    var fov = p.fov || 60, r = p.range || 160, pts = [P(p.lat, p.lng)];
    for (var a = -fov / 2; a <= fov / 2 + 0.01; a += fov / 12) {
      var o = Geo.offset([p.lat, p.lng], p.heading + a, r); pts.push(P(o[0], o[1]));
    }
    cone = L.polygon(pts, { className: 'cone', weight: 1.5, interactive: false }).addTo(map);
  }
  function drawMe() {
    if (meMark) { map.removeLayer(meMark); meMark = null; }
    if (!S.me) return;
    meMark = L.marker(P(S.me.lat, S.me.lng), {
      interactive: false, zIndexOffset: 900,
      icon: L.divIcon({ className: '', iconSize: [22, 22], iconAnchor: [11, 11], html: '<div class="me"></div>' })
    }).addTo(map);
  }
  function drawRoute() {
    if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
    var r = S.route && S.routes.filter(function (x) { return x.id === S.route; })[0];
    if (!r) return;
    var ll = r.stops.map(function (id) { var p = S.byId[id]; return p && P(p.lat, p.lng); }).filter(Boolean);
    routeLine = L.polyline(ll, { className: 'route-line', weight: 3, dashArray: '2 8', interactive: false }).addTo(map);
  }

  /* ---------- Геолокация и компас ---------- */
  function locate(pan) {
    if (!navigator.geolocation) return toast('Этот браузер не умеет определять местоположение');
    toast('Определяю местоположение…');
    navigator.geolocation.getCurrentPosition(function (pos) {
      S.me = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy };
      drawMe();
      if (pan) map.setView(P(S.me.lat, S.me.lng), Math.max(map.getZoom(), 16));
      if (S.view === 'list' || S.view === 'point') render();
      if (!locate.watch) {
        locate.watch = navigator.geolocation.watchPosition(function (q) {
          S.me = { lat: q.coords.latitude, lng: q.coords.longitude, acc: q.coords.accuracy }; drawMe(); updDist();
        }, function () {}, { enableHighAccuracy: true, maximumAge: 5000 });
      }
    }, function (e) {
      toast(e.code === 1 ? 'Нет разрешения на геолокацию. Разрешите её в настройках браузера' : 'Не получилось определить местоположение');
    }, { enableHighAccuracy: true, timeout: 12000 });
  }
  function updDist() {
    var p = S.byId[S.sel], el = $('#distLine');
    if (el && p && S.me) el.textContent = 'До точки съёмки ' + fmtDist(Geo.dist([S.me.lat, S.me.lng], [p.lat, p.lng]));
  }
  function startCompass() {
    var on = function (e) {
      var d = null;
      if (typeof e.webkitCompassHeading === 'number') d = e.webkitCompassHeading;
      else if (e.absolute && e.alpha != null) d = 360 - e.alpha;
      if (d == null) return;
      S.heading = (d + 360) % 360; S.compassOn = true; updCompass();
    };
    var attach = function () {
      window.addEventListener('deviceorientationabsolute', on);
      window.addEventListener('deviceorientation', on);
      setTimeout(function () { if (!S.compassOn) toast('Компас недоступен на этом устройстве. Ориентируйтесь по стрелке на карте'); }, 2500);
    };
    var D = window.DeviceOrientationEvent;
    if (!D) return toast('Компас недоступен на этом устройстве');
    if (typeof D.requestPermission === 'function') {
      D.requestPermission().then(function (r) { if (r === 'granted') attach(); else toast('Нет разрешения на датчик движения'); })
        .catch(function () { toast('Не получилось включить компас'); });
    } else attach();
  }
  function updCompass() {
    var p = S.byId[S.sel], dial = $('#dial');
    if (!dial || !p || p.heading == null) return;
    var arrow = $('.dial-arrow', dial), north = $('.dial-n', dial), txt = $('#dialTxt');
    if (S.compassOn) {
      var diff = ((p.heading - S.heading + 540) % 360) - 180;
      arrow.style.transform = 'rotate(' + diff + 'deg)';
      north.style.transform = 'rotate(' + (-S.heading) + 'deg)';
      var ok = Math.abs(diff) < 12;
      dial.classList.toggle('is-ok', ok);
      txt.textContent = ok ? 'Вы смотрите туда же, куда смотрел фотограф' :
        'Повернитесь ' + (diff > 0 ? 'направо' : 'налево') + ' на ' + Math.round(Math.abs(diff)) + '°';
    } else {
      arrow.style.transform = 'rotate(' + p.heading + 'deg)';
      north.style.transform = '';
    }
  }

  /* ---------- Панель ---------- */
  function setView(v, keep) {
    S.view = v;
    if (v !== 'point' && !keep) { var old = S.sel; S.sel = null; if (old) refreshPin(old); drawCone(); if (location.hash) history.replaceState(null, '', location.pathname + location.search); }
    if (v !== 'routes' && S.route && v !== 'point') { S.route = null; drawRoute(); }
    render();
    view.scrollTop = 0;
    syncTabs(); drawPeek();
  }
  /* На телефоне карта и панель с информацией занимают экран по очереди */
  function isMobile() { return window.matchMedia('(max-width: 899px)').matches; }
  function sheet(open) { document.body.classList.toggle('sheet-open', open); syncTabs(); drawPeek(); }
  function syncTabs() {
    var onMap = isMobile() && !document.body.classList.contains('sheet-open');
    var cur = S.view === 'point' ? (S.route ? 'routes' : 'list') : S.view;
    document.querySelectorAll('.tab').forEach(function (t) {
      t.classList.toggle('is-on', 'screen' in t.dataset ? onMap : (!onMap && t.dataset.view === cur));
    });
  }
  /* Короткая плашка выбранного места поверх карты */
  function drawPeek() {
    var el = $('#peek'), p = S.byId[S.sel];
    if (!p || !isMobile() || document.body.classList.contains('sheet-open')) { el.hidden = true; return; }
    el.innerHTML = '<button class="peek-btn" data-card>' +
      '<img alt="" src="' + esc(p.old.thumb || p.old.src) + '">' +
      '<span class="peek-main"><span class="peek-t">' + esc(p.title) + '</span>' +
      '<span class="peek-s">' + esc(p.old.year) + (S.me ? ', ' + fmtDist(Geo.dist([S.me.lat, S.me.lng], [p.lat, p.lng])) : '') + '</span></span>' +
      '<span class="peek-go">Фото и история</span></button>';
    el.hidden = false;
  }
  function pick(id) {
    if (!isMobile()) return openPoint(id);
    var old = S.sel; S.sel = id; S.view = 'point';
    if (old) refreshPin(old); refreshPin(id); drawCone();
    history.replaceState(null, '', '#p=' + encodeURIComponent(id));
    render(); view.scrollTop = 0; sheet(false);
    map.setView(P(S.byId[id].lat, S.byId[id].lng), Math.max(map.getZoom(), 16), { animate: true });
  }
  function render() {
    if (document.body.classList.contains('is-full')) fullscreen(false);
    if (S.view === 'point') return renderPoint();
    if (S.view === 'routes') return renderRoutes();
    if (S.view === 'mine') return renderMine();
    renderList();
  }

  function rowHtml(p, n) {
    var d = S.me ? fmtDist(Geo.dist([S.me.lat, S.me.lng], [p.lat, p.lng])) : '';
    return '<li><button class="row" data-open="' + esc(p.id) + '">' +
      (n ? '<span class="row-n">' + n + '</span>' : '') +
      '<img class="row-img" loading="lazy" alt="" src="' + esc(p.old.thumb || p.old.src) + '">' +
      '<span class="row-main"><span class="row-t">' + esc(p.title) + '</span>' +
      '<span class="row-s">' + esc(p.old.year) + (p.title_zh ? ', ' + esc(p.title_zh) : '') + '</span></span>' +
      '<span class="row-side">' + (S.visited[p.id] ? '<span class="seen" title="Был здесь">был</span>' : '') +
      (d ? '<span class="row-d">' + d + '</span>' : '') + '</span></button></li>';
  }
  function renderList() {
    var F = { all: function () { return true; }, old: function (p) { return p.era !== 'new'; }, 'new': function (p) { return p.era === 'new'; }, todo: function (p) { return !S.visited[p.id]; } };
    var pts = S.points.filter(F[S.filter] || F.all);
    var chip = function (k, t) { return '<button data-filter="' + k + '" class="' + (S.filter === k ? 'is-on' : '') + '">' + t + '</button>'; };
    if (S.me) pts.sort(function (a, b) { return Geo.dist([S.me.lat, S.me.lng], [a.lat, a.lng]) - Geo.dist([S.me.lat, S.me.lng], [b.lat, b.lng]); });
    var seen = S.points.filter(function (p) { return S.visited[p.id]; }).length;
    view.innerHTML =
      '<div class="intro"><p>Старые фотографии Шанхая на карте. Откройте место, сдвиньте ползунок и сравните с тем, что там сейчас. ' +
      'У каждой точки указано, где встать и куда смотреть.</p>' +
      '<p class="count">' + S.points.length + ' мест' + (seen ? ', посещено ' + seen : '') +
      (S.me ? ', ближайшие сверху' : '') + '</p></div>' +
      '<div class="seg seg-filter">' + chip('all', 'Все') + chip('old', 'До 1949') + chip('new', '1980–90-е') + chip('todo', 'Где не был') + '</div>' +
      (pts.length ? '<ul class="rows">' + pts.map(function (p) { return rowHtml(p); }).join('') + '</ul>' : '<p class="empty">Вы побывали везде. Снимите фильтр, чтобы увидеть все места.</p>') +
      '<div class="offline" id="offline"></div>' +
      '<p class="fine">Фотографии взяты из открытых архивов, источник и лицензия указаны в каждой карточке. ' +
      'Точки съёмки определены по снимкам и могут расходиться с реальными на десятки метров.</p>';
    drawOffline();
  }

  function cmpHtml(p, now, mode) {
    var o = p.old, ar = (o.w || 4) + ' / ' + (o.h || 3);
    if (!now) {
      return '<figure class="solo" style="aspect-ratio:' + ar + '"><img src="' + esc(o.src) + '" alt="' + esc(p.title + ', ' + o.year) + '">' +
        '<span class="tag tag-old">' + esc(o.year) + '</span></figure>' +
        '<p class="hint">Современного кадра с этой точки пока нет. Снимите свой, он появится под ползунком.</p>';
    }
    if (mode === 'side') {
      return '<div class="side">' +
        '<figure><img src="' + esc(o.src) + '" alt="' + esc(p.title + ', ' + o.year) + '"><span class="tag tag-old">' + esc(o.year) + '</span></figure>' +
        '<figure><img src="' + esc(now.src) + '" alt="' + esc(p.title + ', ' + now.year) + '"><span class="tag tag-now">' + esc(now.year) + '</span></figure></div>';
    }
    return '<div class="cmp" id="cmp" style="aspect-ratio:' + ar + ';--x:100%">' +
      '<img class="cmp-now" src="' + esc(now.src) + '" alt="' + esc(p.title + ', ' + now.year) + '">' +
      '<img class="cmp-old" src="' + esc(o.src) + '" alt="' + esc(p.title + ', ' + o.year) + '">' +
      '<span class="tag tag-old">' + esc(o.year) + '</span><span class="tag tag-now">' + esc(now.year) + '</span>' +
      '<div class="cmp-line"><span></span></div>' +
      '<input type="range" min="0" max="100" value="100" step="0.1" aria-label="Ползунок сравнения: влево современный вид, вправо старое фото"></div>';
  }
  function credit(lbl, x) {
    if (!x) return '';
    var who = [x.credit, x.license].filter(Boolean).join(', ');
    return '<li>' + lbl + ': ' + esc(who || 'автор неизвестен') +
      (x.source ? ', <a href="' + esc(x.source) + '" target="_blank" rel="noopener">источник</a>' : '') + '</li>';
  }
  function renderPoint() {
    var p = S.byId[S.sel]; if (!p) return setView('list');
    var mine = S.items.filter(function (i) { return i.kind === 'photo' && i.pointId === p.id; });
    var src = S.mode[p.id + ':src'] || (mine.length ? 'mine' : 'base');
    var now = src === 'mine' && mine.length ? { src: mine[0].img, year: 'ваше фото', aligned: true } : p.now;
    var mode = S.mode[p.id] || (now && now.aligned ? 'slide' : 'side');
    var r = S.route && S.routes.filter(function (x) { return x.id === S.route; })[0];
    var idx = r ? r.stops.indexOf(p.id) : -1;
    var q = encodeURIComponent(p.title_zh || p.title);

    view.innerHTML =
      '<article class="card">' +
      '<button class="back" data-back>' + (r ? 'К маршруту' : 'Все места') + '</button>' +
      '<h2 class="card-t">' + esc(p.title) + '</h2>' +
      '<p class="card-s">' + [p.title_zh, p.old_name ? 'раньше: ' + p.old_name : ''].filter(Boolean).map(esc).join(', ') + '</p>' +
      cmpHtml(p, now, mode) +
      (now ? '<div class="seg">' +
        '<button data-mode="slide" class="' + (mode === 'slide' ? 'is-on' : '') + '">Ползунок</button>' +
        '<button data-mode="side" class="' + (mode === 'side' ? 'is-on' : '') + '">Рядом</button>' +
        (mine.length && p.now ? '<span class="seg-gap"></span><button data-src="base" class="' + (src === 'base' ? 'is-on' : '') + '">Из базы</button>' +
          '<button data-src="mine" class="' + (src === 'mine' ? 'is-on' : '') + '">Моё</button>' : '') + '</div>' : '') +
      '<div class="seg"><button data-full>Во весь экран</button><button data-share>Поделиться местом</button></div>' +
      (now && !now.aligned && mode === 'slide' ? '<p class="hint">Современный снимок сделан с другого ракурса, под ползунком совпадёт только примерно.</p>' : '') +

      '<section class="where">' +
      (p.heading == null ? '' :
        '<div class="dial" id="dial"><div class="dial-n"><span>С</span></div><div class="dial-arrow"></div></div>') +
      '<div class="where-txt"><h3>Где встать и куда смотреть</h3>' +
      '<p>' + esc(p.stand || '') + '</p>' +
      (p.heading == null ? '' : '<p id="dialTxt" class="where-dir">Смотреть на ' + Geo.windName(p.heading) + ', азимут ' + Math.round(p.heading) + '°</p>') +
      '<p id="distLine" class="where-dist"></p></div>' +
      '<div class="acts">' +
      '<button class="btn" data-show>Показать на карте</button>' +
      (p.heading == null ? '' : '<button class="btn" data-compass>Включить компас</button>') +
      '<a class="btn" target="_blank" rel="noopener" href="https://uri.amap.com/marker?position=' + p.lng + ',' + p.lat + '&name=' + q + '&coordinate=wgs84&callnative=1">Маршрут в Amap</a>' +
      '<a class="btn" target="_blank" rel="noopener" href="https://maps.apple.com/?ll=' + p.lat + ',' + p.lng + '&q=' + q + '">Apple Maps</a>' +
      '</div></section>' +

      '<p class="story">' + esc(p.text || '') + '</p>' +

      '<div class="acts acts-main">' +
      '<button class="btn btn-seen' + (S.visited[p.id] ? ' is-on' : '') + '" data-seen>' + (S.visited[p.id] ? 'Был здесь' : 'Отметить «был здесь»') + '</button>' +
      '<label class="btn btn-add">Добавить своё фото<input type="file" accept="image/*" data-addphoto hidden></label>' +
      '</div>' +

      (idx >= 0 ? '<div class="pager">' +
        (idx > 0 ? '<button class="btn" data-open="' + esc(r.stops[idx - 1]) + '">Предыдущая</button>' : '<span></span>') +
        '<span>' + (idx + 1) + ' из ' + r.stops.length + '</span>' +
        (idx < r.stops.length - 1 ? '<button class="btn" data-open="' + esc(r.stops[idx + 1]) + '">Следующая</button>' : '<span></span>') + '</div>' : '') +

      '<ul class="credits">' + credit('Старое фото', p.old) + credit('Современное фото', p.now) + '</ul>' +
      '</article>';

    var cmp = $('#cmp');
    if (cmp) $('input', cmp).addEventListener('input', function (e) { cmp.style.setProperty('--x', e.target.value + '%'); });
    updCompass(); updDist();
  }

  function renderRoutes() {
    var r = S.route && S.routes.filter(function (x) { return x.id === S.route; })[0];
    if (!r) {
      view.innerHTML = '<div class="intro"><p>Готовые прогулки: точки идут в порядке обхода.</p></div><ul class="routes">' +
        S.routes.map(function (x) {
          return '<li><button class="route" data-route="' + esc(x.id) + '"><span class="route-t">' + esc(x.title) + '</span>' +
            '<span class="route-m">' + x.stops.length + ' точек, ' + esc(x.length) + ', ' + esc(x.time) + '</span>' +
            '<span class="route-d">' + esc(x.desc) + '</span></button></li>';
        }).join('') + '</ul>';
      return;
    }
    view.innerHTML = '<button class="back" data-route="">Все маршруты</button>' +
      '<h2 class="card-t">' + esc(r.title) + '</h2><p class="card-s">' + r.stops.length + ' точек, ' + esc(r.length) + ', ' + esc(r.time) + '</p>' +
      '<p class="story">' + esc(r.desc) + '</p>' +
      '<div class="acts only-mobile"><button class="btn" data-screen>Показать маршрут на карте</button></div>' +
      '<ol class="rows">' + r.stops.map(function (id, i) { return S.byId[id] ? rowHtml(S.byId[id], i + 1) : ''; }).join('') + '</ol>' +
      '<p class="fine">Линия на карте показывает порядок обхода, а не точный путь по улицам.</p>';
  }

  /* ---------- Свои фото ---------- */
  function renderMine() {
    var author = Store.get('author', '');
    view.innerHTML =
      '<div class="intro"><p>Здесь лежат ваши фото и предложенные места. Они хранятся только на этом устройстве. ' +
      'Чтобы они попали на сайт для всех, выгрузите файл и отправьте его автору в любом мессенджере.</p></div>' +
      '<label class="field">Ваше имя для подписи<input id="author" type="text" autocomplete="name" value="' + esc(author) + '" placeholder="Например, Саша"></label>' +
      '<div class="acts acts-main">' +
      '<button class="btn btn-add" data-newpoint>Предложить новое место</button>' +
      '<button class="btn" data-export ' + (S.items.length ? '' : 'disabled') + '>Выгрузить и отправить файл</button>' +
      '<label class="btn">Загрузить файл<input type="file" accept=".json,application/json" data-import hidden></label>' +
      '</div>' +
      (S.items.length ? '<ul class="mine">' + S.items.map(function (i) {
        var p = i.pointId && S.byId[i.pointId];
        return '<li><img alt="" src="' + esc(i.img || i.imgOld || '') + '"><div><b>' +
          esc(i.kind === 'point' ? 'Новое место: ' + (i.title || 'без названия') : (p ? p.title : 'Фото')) + '</b>' +
          '<span>' + esc((i.author ? i.author + ', ' : '') + new Date(i.created).toLocaleDateString('ru-RU')) + '</span>' +
          (i.note ? '<span>' + esc(i.note) + '</span>' : '') + '</div>' +
          '<button class="btn btn-del" data-del="' + esc(i.id) + '">Удалить</button></li>';
      }).join('') + '</ul>' : '<p class="empty">Пока пусто. Откройте любое место и нажмите «Добавить своё фото» или предложите новое место.</p>');
    $('#author').addEventListener('change', function (e) { Store.set('author', e.target.value.trim()); });
  }

  function loadImg(src) {
    return new Promise(function (res, rej) { var i = new Image(); i.onload = function () { res(i); }; i.onerror = rej; i.src = src; });
  }
  function fileToImg(file) {
    var url = URL.createObjectURL(file);
    return loadImg(url).then(function (i) { return i; }, function () { throw new Error('Не получилось открыть фото. Попробуйте формат JPEG'); });
  }
  function shrink(img, max) {
    var k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    var c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.84);
  }
  function modal(html) { var m = $('#modal'); m.innerHTML = '<div class="modal-box">' + html + '</div>'; m.hidden = false; return m; }
  function closeModal() { var m = $('#modal'); m.hidden = true; m.innerHTML = ''; }

  /* Совмещение своего кадра со старым снимком */
  function alignEditor(p, img) {
    var o = p.old, W = 1400, H = Math.round(W * (o.h || 3) / (o.w || 4));
    var m = modal(
      '<h2>Совместите кадр</h2>' +
      '<p>Двигайте своё фото пальцем, меняйте масштаб и поворот, пока здания не совпадут со старым снимком.</p>' +
      '<div class="al-stage" style="aspect-ratio:' + W + '/' + H + '"><canvas width="' + W + '" height="' + H + '"></canvas>' +
      '<img class="al-old" alt="" src="' + esc(o.src) + '"></div>' +
      '<label class="rng">Старое фото поверх<input type="range" id="alOp" min="0" max="100" value="50"></label>' +
      '<label class="rng">Масштаб<input type="range" id="alSc" min="-100" max="100" value="0"></label>' +
      '<label class="rng">Поворот<input type="range" id="alRo" min="-150" max="150" value="0"></label>' +
      '<div class="acts"><button class="btn" data-x>Отмена</button><button class="btn btn-add" data-ok>Сохранить</button></div>');
    var cv = $('canvas', m), ctx = cv.getContext('2d'), stage = $('.al-stage', m), oldEl = $('.al-old', m);
    var base = Math.max(W / img.naturalWidth, H / img.naturalHeight), st = { s: 1, tx: 0, ty: 0, r: 0 };
    function draw() {
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      ctx.save(); ctx.translate(W / 2 + st.tx, H / 2 + st.ty); ctx.rotate(st.r * Math.PI / 180); ctx.scale(base * st.s, base * st.s);
      ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2); ctx.restore();
    }
    draw();
    $('#alOp', m).oninput = function (e) { oldEl.style.opacity = e.target.value / 100; };
    $('#alSc', m).oninput = function (e) { st.s = Math.pow(3, e.target.value / 100); draw(); };
    $('#alRo', m).oninput = function (e) { st.r = e.target.value / 10; draw(); };
    var ptr = {}, pinch = 0;
    stage.addEventListener('pointerdown', function (e) { stage.setPointerCapture(e.pointerId); ptr[e.pointerId] = [e.clientX, e.clientY]; pinch = 0; });
    stage.addEventListener('pointermove', function (e) {
      if (!ptr[e.pointerId]) return;
      var k = W / stage.clientWidth, ids = Object.keys(ptr), prev = ptr[e.pointerId];
      if (ids.length === 1) { st.tx += (e.clientX - prev[0]) * k; st.ty += (e.clientY - prev[1]) * k; }
      ptr[e.pointerId] = [e.clientX, e.clientY];
      if (ids.length === 2) {
        var a = ptr[ids[0]], b = ptr[ids[1]], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch) { st.s = Math.max(0.3, Math.min(4, st.s * d / pinch)); $('#alSc', m).value = Math.log(st.s) / Math.log(3) * 100; }
        pinch = d;
      }
      draw();
    });
    var up = function (e) { delete ptr[e.pointerId]; pinch = 0; };
    stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
    $('[data-x]', m).onclick = closeModal;
    $('[data-ok]', m).onclick = function () {
      var item = {
        id: uid(), kind: 'photo', pointId: p.id, img: cv.toDataURL('image/jpeg', 0.84), aligned: true,
        author: Store.get('author', ''), created: new Date().toISOString(),
        lat: S.me ? S.me.lat : null, lng: S.me ? S.me.lng : null, acc: S.me ? Math.round(S.me.acc) : null,
        heading: S.compassOn ? Math.round(S.heading) : null
      };
      Store.put(item).then(reloadItems).then(function () {
        closeModal(); S.mode[p.id + ':src'] = 'mine'; S.mode[p.id] = 'slide'; render();
        toast('Фото сохранено на этом устройстве. Отправить его автору можно в разделе «Мои фото»');
      });
    };
  }

  function newPointForm() {
    var m = modal(
      '<h2>Новое место</h2>' +
      '<label class="field">Название<input id="npT" type="text" placeholder="Что это за место"></label>' +
      '<label class="field">Что здесь было или что на фото<textarea id="npN" rows="3"></textarea></label>' +
      '<fieldset class="field"><legend>Где это</legend>' +
      '<label><input type="radio" name="npPos" value="me" ' + (S.me ? 'checked' : 'disabled') + '> Там, где я сейчас' + (S.me ? '' : ' (сначала нажмите «Я здесь»)') + '</label>' +
      '<label><input type="radio" name="npPos" value="map" ' + (S.me ? '' : 'checked') + '> В центре карты</label></fieldset>' +
      '<label class="field">Куда смотреть<select id="npH"><option value="">не знаю</option>' +
      (S.compassOn ? '<option value="' + Math.round(S.heading) + '" selected>как сейчас направлен телефон</option>' : '') +
      ['север', 'северо-восток', 'восток', 'юго-восток', 'юг', 'юго-запад', 'запад', 'северо-запад'].map(function (w, i) { return '<option value="' + i * 45 + '">на ' + w + '</option>'; }).join('') +
      '</select></label>' +
      '<label class="field">Старое фото, если есть<input id="npOld" type="file" accept="image/*"></label>' +
      '<label class="field">Современное фото<input id="npNow" type="file" accept="image/*"></label>' +
      '<div class="acts"><button class="btn" data-x>Отмена</button><button class="btn btn-add" data-ok>Сохранить</button></div>');
    $('[data-x]', m).onclick = closeModal;
    $('[data-ok]', m).onclick = function () {
      var title = $('#npT', m).value.trim();
      if (!title) return toast('Введите название места');
      var pos = $('input[name=npPos]:checked', m).value, c = map.getCenter();
      var ll = pos === 'me' && S.me ? [S.me.lat, S.me.lng] : (S.base === 'amap' ? Geo.gcj2wgs(c.lat, c.lng) : [c.lat, c.lng]);
      var h = $('#npH', m).value, fo = $('#npOld', m).files[0], fn = $('#npNow', m).files[0];
      var get = function (f) { return f ? fileToImg(f).then(function (i) { return shrink(i, 1600); }) : Promise.resolve(null); };
      Promise.all([get(fo), get(fn)]).then(function (im) {
        return Store.put({
          id: uid(), kind: 'point', title: title, note: $('#npN', m).value.trim(), lat: ll[0], lng: ll[1],
          heading: h === '' ? null : +h, imgOld: im[0], img: im[1], author: Store.get('author', ''), created: new Date().toISOString()
        });
      }).then(reloadItems).then(function () { closeModal(); drawPins(); render(); toast('Место сохранено на этом устройстве'); })
        .catch(function (e) { toast(e.message || 'Не получилось сохранить'); });
    };
  }

  function exportFile() {
    var author = Store.get('author', '') || 'без-имени';
    var body = { format: 'shanghai-past-contribution', version: 1, city: S.data.id, author: author, exported: new Date().toISOString(), items: S.items };
    var name = 'shanghai-past_' + author.replace(/[^\wа-яё-]+/gi, '_') + '_' + new Date().toISOString().slice(0, 10) + '.json';
    var blob = new Blob([JSON.stringify(body)], { type: 'application/json' });
    var file; try { file = new File([blob], name, { type: 'application/json' }); } catch (e) {}
    var save = function () {
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
      toast('Файл ' + name + ' сохранён. Отправьте его автору в мессенджере');
    };
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: 'Фото для карты Шанхая' }).catch(function (e) { if (e && e.name !== 'AbortError') save(); });
    } else save();
  }
  function importFile(file) {
    file.text().then(function (t) {
      var d = JSON.parse(t);
      if (d.format !== 'shanghai-past-contribution' || !Array.isArray(d.items)) throw new Error('bad');
      return Promise.all(d.items.map(function (i) { i.imported = true; if (!i.author) i.author = d.author; return Store.put(i); })).then(function () { return d.items.length; });
    }).then(function (n) { return reloadItems().then(function () { drawPins(); render(); toast('Загружено записей: ' + n); }); })
      .catch(function () { toast('Это не файл выгрузки с этого сайта'); });
  }
  function reloadItems() { return Store.all().then(function (a) { S.items = a; }); }

  /* Фото во весь экран: тот же ползунок или пара снимков, но на всю ширину и высоту */
  function fullscreen(on) {
    var box = $('.cmp') || $('.side') || $('.solo'); if (!box) return;
    document.body.classList.toggle('is-full', on);
    box.classList.toggle('is-full', on);
    var x = $('#unfull'); if (x) x.remove();
    if (on) { x = document.createElement('button'); x.id = 'unfull'; x.className = 'unfull'; x.dataset.unfull = ''; x.textContent = 'Закрыть'; document.body.appendChild(x); }
  }
  function sharePlace(p) {
    var url = location.origin + location.pathname + '#p=' + encodeURIComponent(p.id);
    if (navigator.share) navigator.share({ title: p.title + ': Шанхай тогда и сейчас', url: url }).catch(function () {});
    else if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { toast('Ссылка скопирована'); }, function () { toast(url); });
    else toast(url);
  }

  /* Работа без сети: все фото складываются в память браузера */
  function drawOffline() {
    var el = $('#offline'); if (!el) return;
    if (!('caches' in window) || !('serviceWorker' in navigator)) { el.innerHTML = ''; return; }
    var st = Store.get('offline', null);
    el.innerHTML = st === S.points.length
      ? '<p class="fine">Фото сохранены на устройстве: карточки откроются и без сети. Сама карта без сети не подгружается.</p>'
      : '<button class="btn" data-offline>Сохранить фото для работы без сети (около 20 МБ)</button>' +
        '<p class="fine">Пригодится на месте при плохой связи. Лучше делать по Wi-Fi.</p>';
  }
  function saveOffline() {
    var urls = [];
    S.points.forEach(function (p) { urls.push(p.old.src); if (p.old.thumb) urls.push(p.old.thumb); if (p.now) urls.push(p.now.src); });
    var el = $('#offline'), done = 0, failed = 0;
    caches.open('sp-img-v1').then(function (c) {
      var next = function () {
        if (!urls.length) {
          if (!failed) Store.set('offline', S.points.length);
          toast(failed ? 'Не удалось сохранить ' + failed + ' фото, попробуйте ещё раз' : 'Все фото сохранены на устройстве');
          return drawOffline();
        }
        var u = urls.shift();
        return c.match(u).then(function (hit) { return hit || fetch(u).then(function (r) { if (!r.ok) throw 0; return c.put(u, r); }); })
          .then(function () { done++; }, function () { failed++; })
          .then(function () { if (el) el.innerHTML = '<p class="fine">Сохраняю фото: ' + done + ' из ' + (done + urls.length + failed) + '</p>'; return next(); });
      };
      return next();
    }).catch(function () { toast('Браузер не дал сохранить фото'); });
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(function () {});

  /* ---------- Действия ---------- */
  function openPoint(id, noPan) {
    var p = S.byId[id]; if (!p) return;
    var old = S.sel; S.sel = id; S.view = 'point';
    if (old) refreshPin(old); refreshPin(id); drawCone();
    history.replaceState(null, '', '#p=' + encodeURIComponent(id));
    render(); view.scrollTop = 0; sheet(true);
    if (!noPan) focusPoint(p);
  }
  function focusPoint(p) {
    map.setView(P(p.lat, p.lng), Math.max(map.getZoom(), 17), { animate: true });
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-filter],[data-full],[data-unfull],[data-share],[data-offline],[data-screen],[data-card],[data-view],[data-open],[data-back],[data-mode],[data-src],[data-show],[data-compass],[data-seen],[data-route],[data-del],[data-export],[data-newpoint]');
    if (!t) return;
    var d = t.dataset, p = S.byId[S.sel];
    if ('filter' in d) { S.filter = d.filter; render(); }
    else if ('full' in d) fullscreen(true);
    else if ('unfull' in d) fullscreen(false);
    else if ('share' in d) sharePlace(p);
    else if ('offline' in d) saveOffline();
    else if ('screen' in d) sheet(false);
    else if ('card' in d) sheet(true);
    else if ('view' in d) { setView(d.view); sheet(true); }
    else if ('open' in d) openPoint(d.open);
    else if ('back' in d) setView(S.route ? 'routes' : 'list', false);
    else if ('mode' in d) { S.mode[p.id] = d.mode; render(); }
    else if ('src' in d) { S.mode[p.id + ':src'] = d.src; render(); }
    else if ('show' in d) { sheet(false); focusPoint(p); }
    else if ('compass' in d) startCompass();
    else if ('seen' in d) {
      if (S.visited[p.id]) delete S.visited[p.id]; else S.visited[p.id] = new Date().toISOString().slice(0, 10);
      Store.set('visited', S.visited); refreshPin(p.id); render();
    }
    else if ('route' in d) {
      S.route = d.route || null; drawRoute(); render(); view.scrollTop = 0; syncTabs();
      var r = S.route && S.routes.filter(function (x) { return x.id === S.route; })[0];
      if (r) map.fitBounds(L.latLngBounds(r.stops.map(function (id) { var q = S.byId[id]; return P(q.lat, q.lng); })).pad(0.25));
    }
    else if ('del' in d) { Store.del(d.del).then(reloadItems).then(function () { drawPins(); render(); toast('Удалено'); }); }
    else if ('export' in d) exportFile();
    else if ('newpoint' in d) newPointForm();
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.matches('[data-addphoto]') && t.files[0]) {
      var p = S.byId[S.sel];
      fileToImg(t.files[0]).then(function (img) { alignEditor(p, img); }).catch(function (er) { toast(er.message); });
      t.value = '';
    } else if (t.matches('[data-import]') && t.files[0]) { importFile(t.files[0]); t.value = ''; }
    else if (t.name === 'base') setBase(t.value);
    else if (t.name === 'tone') setTone(t.value);
  });
  $('#btnLocate').addEventListener('click', function () { locate(true); });
  $('#btnLayers').addEventListener('click', function () { var m = $('#layerMenu'); m.hidden = !m.hidden; });
  window.addEventListener('resize', function () { syncTabs(); drawPeek(); });
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape') { if (document.body.classList.contains('is-full')) fullscreen(false); else if (!$('#modal').hidden) closeModal(); else $('#layerMenu').hidden = true; } });

  /* ---------- Запуск ---------- */
  fetch('data/shanghai.json').then(function (r) { return r.json(); }).then(function (d) {
    S.data = d; S.points = d.points; S.routes = d.routes || [];
    d.points.forEach(function (p) { S.byId[p.id] = p; });
    return reloadItems();
  }).then(function () {
    initMap(); render(); syncTabs();
    var m = /^#p=(.+)$/.exec(location.hash);
    if (m && S.byId[decodeURIComponent(m[1])]) openPoint(decodeURIComponent(m[1]));
  }).catch(function () {
    view.innerHTML = '<p class="empty">Не получилось загрузить список мест. Проверьте соединение и обновите страницу.</p>';
  });
})();
