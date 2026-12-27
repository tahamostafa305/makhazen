/* db.js — طبقة التخزين. كل البيانات محلية على الجهاز (IndexedDB).
   ملاحظة للمستقبل: كل التعامل مع البيانات بيمر من هنا (Repo.*).
   لو احتاجنا حساب مشترك بعدين، بنستبدل الطبقة دي بواحدة بتكلم سيرفر
   (Supabase مثلاً) بنفس الأسماء، وباقي التطبيق مايتغيرش. */
(function (root) {
  'use strict';

  var WAREHOUSES = [
    { id: 'acc', name: 'اكسسوار', color: '#0e7c66' },
    { id: 'fabric', name: 'قماش', color: '#7c5c0e' },
    { id: 'thread', name: 'خيوط', color: '#0e5a7c' }
  ];

  var DB_NAME = 'makhazen';
  var DB_VER = 1;
  var _db = null;
  var _mem = null; // fallback لو IndexedDB مش متاح

  function open() {
    if (_db) return Promise.resolve(_db);
    return new Promise(function (resolve, reject) {
      if (!root.indexedDB) return reject(new Error('no-idb'));
      var req = root.indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('moves')) db.createObjectStore('moves', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('orders')) db.createObjectStore('orders', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
      };
      req.onsuccess = function () { _db = req.result; resolve(_db); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function tx(store, mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(store, mode);
        var s = t.objectStore(store);
        var out;
        try { out = fn(s); } catch (err) { reject(err); return; }
        t.oncomplete = function () { resolve(out && out.result !== undefined ? out.result : out); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error || new Error('aborted')); };
      });
    }).catch(function (err) {
      // fallback في الذاكرة (مثلاً وضع التصفح الخاص)
      if (!_mem) _mem = { items: {}, moves: {}, orders: {}, meta: {} };
      return memOp(_mem, store, mode, fn);
    });
  }

  function memOp(mem, store, mode, fn) {
    var fake = {
      put: function (v) { mem[store][v.id || v.k] = v; return { result: v }; },
      add: function (v) { mem[store][v.id || v.k] = v; return { result: v }; },
      delete: function (k) { delete mem[store][k]; return { result: k }; },
      get: function (k) { return { result: mem[store][k] }; },
      getAll: function () { return { result: Object.keys(mem[store]).map(function (k) { return mem[store][k]; }) }; },
      clear: function () { mem[store] = {}; return { result: true }; }
    };
    return Promise.resolve(fn(fake));
  }

  function uid(prefix) {
    return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function getAll(store) {
    return tx(store, 'readonly', function (s) { return s.getAll(); }).then(function (r) { return r || []; });
  }
  function put(store, val) {
    return tx(store, 'readwrite', function (s) { return s.put(val); }).then(function () { return val; });
  }
  function del(store, id) {
    return tx(store, 'readwrite', function (s) { return s.delete(id); });
  }
  function clearStore(store) {
    return tx(store, 'readwrite', function (s) { return s.clear(); });
  }

  /* ---------- الواجهة العليا ---------- */
  var Repo = {
    WAREHOUSES: WAREHOUSES,
    uid: uid,
    whName: function (id) {
      for (var i = 0; i < WAREHOUSES.length; i++) if (WAREHOUSES[i].id === id) return WAREHOUSES[i].name;
      return id || '—';
    },

    isStarted: function () { return getAll('meta').then(function (rows) {
      for (var i = 0; i < rows.length; i++) if (rows[i].k === 'started' && rows[i].v) return true;
      return false;
    }); },
    start: function () { return put('meta', { k: 'started', v: true, at: new Date().toISOString() }); },

    items: function () { return getAll('items'); },
    saveItem: function (item) {
      if (!item.id) item.id = uid('itm');
      item.updatedAt = new Date().toISOString();
      return put('items', item);
    },
    deleteItem: function (id) { return del('items', id); },

    moves: function () { return getAll('moves'); },
    saveMove: function (m) {
      if (!m.id) m.id = uid('mov');
      m.createdAt = m.createdAt || new Date().toISOString();
      return put('moves', m);
    },
    deleteMove: function (id) { return del('moves', id); },

    orders: function () { return getAll('orders'); },
    saveOrder: function (o) {
      if (!o.id) o.id = uid('ord');
      o.createdAt = o.createdAt || new Date().toISOString();
      return put('orders', o);
    },
    deleteOrder: function (id) { return del('orders', id); },

    /* الأرصدة: افتتاحي + وارد − منصرف */
    balances: function () {
      return Promise.all([Repo.items(), Repo.moves()]).then(function (r) {
        var items = r[0], moves = r[1];
        var map = {};
        items.forEach(function (it) {
          map[it.id] = {
            item: it, opening: num(it.opening), inQty: 0, outQty: 0, balance: num(it.opening), moves: 0
          };
        });
        moves.forEach(function (m) {
          var row = map[m.itemId];
          if (!row) return;
          if (m.type === 'in') row.inQty += num(m.qty); else row.outQty += num(m.qty);
          row.moves++;
        });
        return Object.keys(map).map(function (k) {
          var r2 = map[k];
          r2.balance = r2.opening + r2.inQty - r2.outQty;
          return r2;
        });
      });
    },

    exportAll: function () {
      return Promise.all([getAll('items'), getAll('moves'), getAll('orders')]).then(function (r) {
        return { app: 'makhazen', version: 1, exportedAt: new Date().toISOString(), items: r[0], moves: r[1], orders: r[2] };
      });
    },
    importAll: function (data) {
      if (!data || !data.items) return Promise.reject(new Error('ملف غير صالح'));
      return Promise.all([clearStore('items'), clearStore('moves'), clearStore('orders')]).then(function () {
        return Promise.all(
          (data.items || []).map(function (x) { return put('items', x); })
            .concat((data.moves || []).map(function (x) { return put('moves', x); }))
            .concat((data.orders || []).map(function (x) { return put('orders', x); }))
        );
      }).then(function () { return Repo.start(); });
    }
  };

  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }

  root.DB = { Repo: Repo, num: num, uid: uid };
})(typeof window !== 'undefined' ? window : globalThis);
