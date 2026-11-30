/* Хранилище на устройстве пользователя.
   Свои фото и предложенные точки лежат в памяти браузера (IndexedDB),
   на сервер ничего не уходит. Чтобы передать их автору сайта,
   пользователь выгружает файл и отправляет его в мессенджере. */
(function (g) {
  var DB = 'shanghai-past', STORE = 'items', mem = {}, dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise(function (res) {
      try {
        var rq = indexedDB.open(DB, 1);
        rq.onupgradeneeded = function () { rq.result.createObjectStore(STORE, { keyPath: 'id' }); };
        rq.onsuccess = function () { res(rq.result); };
        rq.onerror = function () { res(null); };
      } catch (e) { res(null); }
    });
    return dbp;
  }
  function tx(mode, fn) {
    return open().then(function (db) {
      if (!db) { var o = fn(null); return o ? o.result : undefined; }
      return new Promise(function (res, rej) {
        var t = db.transaction(STORE, mode), out = fn(t.objectStore(STORE));
        t.oncomplete = function () { res(out && out.result !== undefined ? out.result : undefined); };
        t.onerror = function () { rej(t.error); };
      });
    });
  }
  var Store = {
    all: function () {
      return tx('readonly', function (s) { return s ? s.getAll() : { result: Object.values(mem) }; })
        .then(function (a) { return (a || []).sort(function (x, y) { return x.created < y.created ? 1 : -1; }); });
    },
    put: function (item) {
      return tx('readwrite', function (s) { if (s) s.put(item); else mem[item.id] = item; });
    },
    del: function (id) {
      return tx('readwrite', function (s) { if (s) s.delete(id); else delete mem[id]; });
    },
    /* Мелкие настройки и отметки «был здесь» */
    get: function (k, d) { try { var v = localStorage.getItem('sp:' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('sp:' + k, JSON.stringify(v)); } catch (e) {} }
  };
  g.Store = Store;
})(window);
