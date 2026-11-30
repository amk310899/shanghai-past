/* Пересчёт координат.
   В базе все точки хранятся в обычной системе WGS-84 (как в GPS).
   Китайские карты (Amap) нарисованы в сдвинутой системе GCJ-02,
   поэтому перед показом на них координаты нужно пересчитать. */
(function (g) {
  var PI = Math.PI, A = 6378245.0, EE = 0.00669342162296594323;

  function tLat(x, y) {
    var r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
    r += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3;
    r += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3;
    return r;
  }
  function tLng(x, y) {
    var r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
    r += (20 * Math.sin(x * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3;
    r += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3;
    return r;
  }
  function delta(lat, lng) {
    var dLat = tLat(lng - 105, lat - 35), dLng = tLng(lng - 105, lat - 35);
    var rad = lat / 180 * PI, magic = Math.sin(rad);
    magic = 1 - EE * magic * magic;
    var s = Math.sqrt(magic);
    dLat = (dLat * 180) / ((A * (1 - EE)) / (magic * s) * PI);
    dLng = (dLng * 180) / (A / s * Math.cos(rad) * PI);
    return [dLat, dLng];
  }
  function wgs2gcj(lat, lng) { var d = delta(lat, lng); return [lat + d[0], lng + d[1]]; }
  function gcj2wgs(lat, lng) { var d = delta(lat, lng); return [lat - d[0], lng - d[1]]; }

  /* Расстояние в метрах между двумя точками. */
  function dist(a, b) {
    var R = 6371000, p1 = a[0] * PI / 180, p2 = b[0] * PI / 180;
    var dp = p2 - p1, dl = (b[1] - a[1]) * PI / 180;
    var h = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  /* Точка на расстоянии m метров от start по азимуту deg (0 = север, 90 = восток). */
  function offset(start, deg, m) {
    var R = 6371000, br = deg * PI / 180, la = start[0] * PI / 180, lo = start[1] * PI / 180, d = m / R;
    var la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(br));
    var lo2 = lo + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
    return [la2 * 180 / PI, lo2 * 180 / PI];
  }
  var WINDS = ['север', 'северо-восток', 'восток', 'юго-восток', 'юг', 'юго-запад', 'запад', 'северо-запад'];
  function windName(deg) { return WINDS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]; }

  g.Geo = { wgs2gcj: wgs2gcj, gcj2wgs: gcj2wgs, dist: dist, offset: offset, windName: windName };
})(window);
