/* app.js — واجهة التطبيق */
(function () {
  'use strict';

  var Repo = DB.Repo;
  var num = DB.num;

  var state = {
    items: [],
    moves: [],
    orders: [],
    balances: [],
    screen: 'home',
    editingItem: null,
    review: null
  };

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function fmt(n) {
    if (n == null || n === '' || isNaN(n)) return '—';
    var r = Math.round(n * 100) / 100;
    return r.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  function todayISO() {
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }
  function toast(msg, isErr) {
    var t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (isErr ? ' err' : '');
    t.hidden = false;
    clearTimeout(t._t);
    t._t = setTimeout(function () { t.hidden = true; }, isErr ? 4200 : 2600);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ================= التشغيل ================= */
  function boot() {
    Repo.isStarted().then(function (started) {
      if (!started) {
        $('#welcome').hidden = false;
        $('#shell').hidden = true;
      } else {
        enterApp();
      }
    });
    $('#btn-start').addEventListener('click', function () {
      Repo.start().then(enterApp);
    });
    bindStatic();
    registerSW();
    updateNet();
    window.addEventListener('online', updateNet);
    window.addEventListener('offline', updateNet);
  }

  function enterApp() {
    $('#welcome').hidden = true;
    $('#shell').hidden = false;
    fillWarehouseSelects();
    loadAll().then(function () {
      nav('home');
      var f = $('#move-form');
      if (f) f.date.value = todayISO();
    });
  }

  function loadAll() {
    return Promise.all([Repo.items(), Repo.moves(), Repo.orders(), Repo.balances()]).then(function (r) {
      state.items = r[0];
      state.moves = r[1].sort(function (a, b) { return (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''); });
      state.orders = r[2];
      state.balances = r[3];
      renderAll();
    });
  }

  function fillWarehouseSelects() {
    var opts = Repo.WAREHOUSES.map(function (w) { return '<option value="' + w.id + '">' + esc(w.name) + '</option>'; }).join('');
    $$('select[name="wh"]').forEach(function (s) {
      var keep = s.value;
      s.innerHTML = opts;
      if (keep) s.value = keep;
    });
    $('#home-wh').innerHTML = '<option value="">كل المخازن</option>' + opts;
    $('#moves-wh').innerHTML = '<option value="">كل المخازن</option>' + opts;
  }

  function registerSW() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () {});
      });
    }
  }
  function updateNet() {
    var dot = $('#net-dot');
    if (!dot) return;
    dot.className = 'dot' + (navigator.onLine ? '' : ' off');
    dot.title = navigator.onLine ? 'متصل' : 'من غير إنترنت — البيانات بتتحفظ عادي';
  }

  /* ================= التنقل ================= */
  var TITLES = { home: 'الرصيد', items: 'الأصناف', moves: 'الحركات', order: 'أوردر جديد', export: 'تصدير' };
  function nav(screen) {
    state.screen = screen;
    $$('.screen').forEach(function (s) { s.hidden = s.id !== 'screen-' + screen; });
    $$('.nav-item, .tab-item').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-screen') === screen);
    });
    $('#page-title').textContent = TITLES[screen] || '';
    if (screen === 'home') renderHome();
    if (screen === 'items') renderItems();
    if (screen === 'moves') renderMoves();
    if (screen === 'export') renderExport();
    window.scrollTo(0, 0);
  }

  function bindStatic() {
    $$('.nav-item, .tab-item').forEach(function (b) {
      b.addEventListener('click', function () { nav(b.getAttribute('data-screen')); });
    });
    $$('[data-goto]').forEach(function (b) {
      b.addEventListener('click', function () { nav(b.getAttribute('data-goto')); });
    });
    $('#item-form').addEventListener('submit', onItemSubmit);
    $('#item-cancel').addEventListener('click', function () { resetItemForm(); });
    $('#move-form').addEventListener('submit', onMoveSubmit);
    $('#home-search').addEventListener('input', renderHome);
    $('#home-wh').addEventListener('change', renderHome);
    $('#items-search').addEventListener('input', renderItems);
    $('#moves-wh').addEventListener('change', renderMoves);
    $('#moves-type').addEventListener('change', renderMoves);
    $('#moves-search').addEventListener('input', renderMoves);
    $('#move-form').wh.addEventListener('change', function () { fillMoveItems(); });
    bindOrder();
    bindExport();
  }

  /* ================= الرئيسية ================= */
  function renderAll() {
    if (state.screen === 'home') renderHome();
    if (state.screen === 'items') renderItems();
    if (state.screen === 'moves') { fillMoveItems(); renderMoves(); }
    if (state.screen === 'export') renderExport();
  }

  function renderHome() {
    var q = ($('#home-search').value || '').trim().toLowerCase();
    var wh = $('#home-wh').value;

    // كروت المخازن
    var cards = Repo.WAREHOUSES.map(function (w) {
      var rows = state.balances.filter(function (b) { return b.item.wh === w.id; });
      var neg = rows.filter(function (b) { return b.balance < 0; }).length;
      var movesOut = state.moves.filter(function (m) { return m.wh === w.id && m.type === 'out'; }).length;
      return '<div class="card' + (neg ? ' warn' : '') + '">' +
        '<div class="k">' + esc(w.name) + '</div>' +
        '<div class="v">' + fmt(rows.length) + ' <span class="s">صنف</span></div>' +
        '<div class="s">' + (neg ? neg + ' صنف رصيده بالسالب' : 'الأرصدة سليمة') + ' • ' + fmt(movesOut) + ' صرف</div>' +
        '</div>';
    }).join('');
    $('#wh-cards').innerHTML = cards;

    var rows = state.balances.filter(function (b) {
      if (wh && b.item.wh !== wh) return false;
      if (!q) return true;
      return (b.item.name || '').toLowerCase().indexOf(q) >= 0 || (b.item.code || '').toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) {
      return Repo.WAREHOUSES.findIndex(function (w) { return w.id === a.item.wh; }) - Repo.WAREHOUSES.findIndex(function (w) { return w.id === b.item.wh; }) ||
        (a.item.name || '').localeCompare(b.item.name || '', 'ar');
    });

    var tb = $('#home-table tbody');
    tb.innerHTML = rows.map(function (b) {
      var cls = b.balance < 0 ? 'neg' : (b.balance === 0 ? 'low' : '');
      return '<tr class="' + cls + '">' +
        '<td>' + esc(b.item.name) + '</td>' +
        '<td class="num">' + esc(b.item.code || '—') + '</td>' +
        '<td>' + esc(Repo.whName(b.item.wh)) + '</td>' +
        '<td>' + esc(b.item.unit || '') + '</td>' +
        '<td class="num">' + fmt(b.opening) + '</td>' +
        '<td class="num">' + fmt(b.inQty) + '</td>' +
        '<td class="num">' + fmt(b.outQty) + '</td>' +
        '<td class="num num-bal">' + fmt(b.balance) + '</td>' +
        '</tr>';
    }).join('');
    $('#home-empty').hidden = rows.length > 0;
    $('#home-table').closest('.table-wrap').hidden = rows.length === 0;
  }

  /* ================= الأصناف ================= */
  function renderItems() {
    var q = ($('#items-search').value || '').trim().toLowerCase();
    var rows = state.items.filter(function (it) {
      if (!q) return true;
      return (it.name || '').toLowerCase().indexOf(q) >= 0 || (it.code || '').toLowerCase().indexOf(q) >= 0;
    });
    var tb = $('#items-table tbody');
    tb.innerHTML = rows.map(function (it) {
      return '<tr>' +
        '<td>' + esc(it.name) + '</td>' +
        '<td class="num">' + esc(it.code || '—') + '</td>' +
        '<td>' + esc(Repo.whName(it.wh)) + '</td>' +
        '<td>' + esc(it.unit || '') + '</td>' +
        '<td class="num">' + fmt(num(it.opening)) + '</td>' +
        '<td class="row-gap">' +
        '<button class="btn btn-sm btn-ghost" data-edit-item="' + it.id + '">تعديل</button>' +
        '<button class="btn btn-sm btn-danger" data-del-item="' + it.id + '">حذف</button>' +
        '</td></tr>';
    }).join('');
    $$('[data-edit-item]').forEach(function (b) {
      b.addEventListener('click', function () { editItem(b.getAttribute('data-edit-item')); });
    });
    $$('[data-del-item]').forEach(function (b) {
      b.addEventListener('click', function () { deleteItem(b.getAttribute('data-del-item')); });
    });
  }

  function onItemSubmit(e) {
    e.preventDefault();
    var f = e.target;
    var item = state.editingItem || { id: null };
    item.name = f.name.value.trim();
    item.code = f.code.value.trim();
    item.wh = f.wh.value;
    item.unit = f.unit.value;
    item.opening = num(f.opening.value);
    if (!item.name) return toast('اكتب اسم الصنف', true);
    Repo.saveItem(item).then(function () {
      toast(state.editingItem ? 'تم تعديل الصنف' : 'تم حفظ الصنف');
      resetItemForm();
      return loadAll();
    });
  }
  function editItem(id) {
    var it = state.items.filter(function (x) { return x.id === id; })[0];
    if (!it) return;
    state.editingItem = it;
    var f = $('#item-form');
    f.name.value = it.name || '';
    f.code.value = it.code || '';
    f.wh.value = it.wh;
    f.unit.value = it.unit || 'قطعة';
    f.opening.value = num(it.opening);
    $('#item-submit').textContent = 'حفظ التعديل';
    $('#item-cancel').hidden = false;
    f.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function resetItemForm() {
    state.editingItem = null;
    var f = $('#item-form');
    f.reset();
    f.opening.value = '0';
    $('#item-submit').textContent = 'حفظ الصنف';
    $('#item-cancel').hidden = true;
  }
  function deleteItem(id) {
    var used = state.moves.filter(function (m) { return m.itemId === id; }).length;
    var msg = used ? 'الصنف عليه ' + used + ' حركة. متأكد إنك عايز تحذفه؟ (الحركات هتفضل في السجل)' : 'تحذف الصنف؟';
    if (!confirm(msg)) return;
    Repo.deleteItem(id).then(function () { toast('تم الحذف'); return loadAll(); });
  }

  /* ================= الحركات ================= */
  function fillMoveItems() {
    var wh = $('#move-form').wh.value;
    var sel = $('#move-form').itemId;
    var list = state.items.filter(function (i) { return i.wh === wh; });
    sel.innerHTML = list.length
      ? list.map(function (i) { return '<option value="' + i.id + '">' + esc(i.name) + (i.code ? ' — ' + esc(i.code) : '') + '</option>'; }).join('')
      : '<option value="">مفيش أصناف في المخزن ده</option>';
  }

  function onMoveSubmit(e) {
    e.preventDefault();
    var f = e.target;
    var itemId = f.itemId.value;
    if (!itemId) return toast('ضيف صنف الأول', true);
    var qty = num(f.qty.value);
    if (!(qty > 0)) return toast('الكمية لازم تكون أكبر من صفر', true);
    var item = state.items.filter(function (i) { return i.id === itemId; })[0];
    var m = {
      type: f.type.value,
      wh: item ? item.wh : f.wh.value,
      itemId: itemId,
      qty: qty,
      orderNo: f.orderNo.value.trim(),
      date: f.date.value || todayISO(),
      note: f.note.value.trim()
    };
    Repo.saveMove(m).then(function () {
      toast(m.type === 'in' ? 'تم تسجيل الوارد' : 'تم تسجيل الصرف');
      f.qty.value = '';
      f.note.value = '';
      f.orderNo.value = '';
      return loadAll();
    });
  }

  function renderMoves() {
    var wh = $('#moves-wh').value;
    var type = $('#moves-type').value;
    var q = ($('#moves-search').value || '').trim().toLowerCase();
    var byId = {};
    state.items.forEach(function (i) { byId[i.id] = i; });
    var rows = state.moves.filter(function (m) {
      if (wh && m.wh !== wh) return false;
      if (type && m.type !== type) return false;
      if (!q) return true;
      var it = byId[m.itemId];
      return ((it && it.name) || '').toLowerCase().indexOf(q) >= 0 || (m.orderNo || '').toLowerCase().indexOf(q) >= 0;
    });
    var tb = $('#moves-table tbody');
    tb.innerHTML = rows.map(function (m) {
      var it = byId[m.itemId];
      return '<tr>' +
        '<td class="num">' + esc(m.date || '') + '</td>' +
        '<td><span class="pill ' + (m.type === 'in' ? 'pill-in' : 'pill-out') + '">' + (m.type === 'in' ? 'وارد' : 'منصرف') + '</span></td>' +
        '<td>' + esc(it ? it.name : 'صنف محذوف') + '</td>' +
        '<td>' + esc(Repo.whName(m.wh)) + '</td>' +
        '<td class="num">' + fmt(num(m.qty)) + ' ' + esc(it ? it.unit : '') + '</td>' +
        '<td class="num">' + esc(m.orderNo || '—') + '</td>' +
        '<td>' + esc(m.note || '') + '</td>' +
        '<td><button class="btn btn-sm btn-danger" data-del-move="' + m.id + '">حذف</button></td>' +
        '</tr>';
    }).join('');
    $('#moves-empty').hidden = rows.length > 0;
    $('#moves-table').closest('.table-wrap').hidden = rows.length === 0;
    $$('[data-del-move]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!confirm('تحذف الحركة؟')) return;
        Repo.deleteMove(b.getAttribute('data-del-move')).then(function () { toast('تم الحذف'); return loadAll(); });
      });
    });
  }

  /* ================= أوردر جديد ================= */
  function bindOrder() {
    var dz = $('#dropzone');
    var fi = $('#file-input');
    dz.addEventListener('click', function () { fi.click(); });
    dz.addEventListener('dragover', function (e) { e.preventDefault(); dz.classList.add('drag'); });
    dz.addEventListener('dragleave', function () { dz.classList.remove('drag'); });
    dz.addEventListener('drop', function (e) {
      e.preventDefault(); dz.classList.remove('drag');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
    });
    fi.addEventListener('change', function () { if (fi.files[0]) handleFile(fi.files[0]); });
    $('#btn-manual-order').addEventListener('click', function () { startManualOrder(); });
    $('#btn-rescan').addEventListener('click', resetOrder);
    $('#btn-add-row').addEventListener('click', function () { addReviewRow(); });
    $('#btn-add-material').addEventListener('click', function () { addMaterialRow(); });
    $('#btn-save-order').addEventListener('click', saveOrder);
    $('#table-pick').addEventListener('change', function () {
      if (!state.review) return;
      state.review.activeTable = parseInt(this.value, 10) || 0;
      renderReviewTable();
      updateSaveSummary();
    });
  }

  function setScanStatus(text, pct, show) {
    var el = $('#scan-status');
    el.hidden = !show;
    if (show) {
      $('#scan-status-text').textContent = text + (pct ? ' ' + pct + '%' : '');
    }
  }

  function handleFile(file) {
    if (!/pdf|image/.test(file.type) && !/\.(pdf|png|jpe?g|webp|heic)$/i.test(file.name)) {
      return toast('الملف لازم يكون PDF أو صورة', true);
    }
    $('#order-review-panel').hidden = true;
    setScanStatus('بيقرا الملف…', 0, true);
    var t0 = Date.now();
    Reader.extract(file, function (stage, pct) { setScanStatus(stage, pct, true); })
      .then(function (res) {
        var parsed = Parser.parse(res.cells);
        parsed.source = res.source;
        parsed.fileName = file.name;
        parsed.ocrConfidence = res.confidence;
        parsed.ms = Date.now() - t0;
        setScanStatus('خلص القراءة', 100, false);
        openReview(parsed);
      })
      .catch(function (err) {
        setScanStatus('', 0, false);
        console.error(err);
        toast(err && err.message ? err.message : 'حصلت مشكلة في القراءة', true);
      });
  }

  function startManualOrder() {
    var parsed = {
      source: 'manual', fileName: '', header: {}, tables: [{
        title: 'إدخال يدوي', sizes: ['S', 'M', 'L', 'XL'], cols: [], rows: [], totals: null, grand: null
      }], materials: [], warnings: [], stats: {}
    };
    openReview(parsed);
  }

  function openReview(parsed) {
    var t = parsed.table || (parsed.tables && parsed.tables[0]) || { sizes: ['S', 'M', 'L', 'XL'], rows: [] };
    var h = parsed.header || {};
    var orderTotal = 0;
    if (t.grand && t.grand.values && t.grand.values.TOTAL && t.grand.values.TOTAL.v != null) {
      orderTotal = t.grand.values.TOTAL.v;
    } else if (t.totals && t.totals.values && t.totals.values.TOTAL && t.totals.values.TOTAL.v != null) {
      orderTotal = t.totals.values.TOTAL.v;
    } else {
      (t.rows || []).forEach(function (r) {
        orderTotal += (r.values && r.values.TOTAL && r.values.TOTAL.v) || 0;
      });
    }
    state.review = {
      source: parsed.source,
      fileName: parsed.fileName,
      stats: parsed.stats,
      warnings: parsed.warnings || [],
      tables: parsed.tables || [t],
      activeTable: (parsed.tables || []).indexOf(t) >= 0 ? (parsed.tables || []).indexOf(t) : 0,
      materials: (parsed.materials || []).map(function (m) {
        var qty = m.qty;
        var nm = m.name;
        if (m.perPc && orderTotal > 0) {
          qty = Math.round(m.qty * orderTotal * 100) / 100;
          nm = nm + ' (×' + fmt(orderTotal) + ')';
        }
        return {
          checked: true,
          name: nm,
          color: m.color,
          wh: guessWh(m.name),
          itemId: '',
          qty: qty,
          unit: m.unit || 'قطعة',
          newItem: true
        };
      })
    };
    // بيانات الأوردر
    var no = '';
    if (parsed.fileName) {
      var mm = parsed.fileName.match(/(\d{5,6})(?:-(\d{1,3})(?![\w]))?/);
      if (mm) no = mm[1] + (mm[2] ? '-' + mm[2] : '');
    }
    if (!no) no = h.style || '';
    $('#ord-no').value = no;
    $('#ord-style').value = h.style || '';
    $('#ord-po').value = h.po || '';
    $('#ord-date').value = toISODate(h.date) || todayISO();
    $('#ord-note').value = '';

    $('#order-upload-panel').hidden = false;
    $('#order-review-panel').hidden = false;

    var pick = $('#table-pick');
    if (state.review.tables.length > 1) {
      pick.hidden = false;
      pick.innerHTML = state.review.tables.map(function (tb, i) {
        return '<option value="' + i + '">' + esc((tb.title || 'جدول ' + (i + 1)) + ' — ' + tb.rows.length + ' صف') + '</option>';
      }).join('');
      pick.value = String(state.review.activeTable);
    } else {
      pick.hidden = true;
    }

    var flags = countFlags();
    var banner = $('#review-banner');
    var msgs = [];
    if (parsed.source === 'pdf') msgs.push('الملف اتقرا كنص مباشر من الـPDF (أدق حاجة).');
    if (parsed.source === 'pdf-ocr') msgs.push('الـPDF كان صورة ممسوحة، فاتقرا بـOCR — راجع الأرقام كويس.');
    if (parsed.source === 'image') msgs.push('الورقة اتقرت بـOCR — راجع الخانات الملوّنة.');
    if (state.review.warnings.length) msgs = msgs.concat(state.review.warnings.slice(0, 4));
    banner.hidden = msgs.length === 0;
    banner.innerHTML = msgs.map(esc).join('<br>');

    renderReviewTable();
    renderMaterials();
    updateSaveSummary();
    $('#order-review-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function toISODate(s) {
    if (!s) return '';
    var m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[0];
    var months = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    m = String(s).match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})/);
    if (m) {
      var mo = months[m[2].toLowerCase()];
      if (mo) return m[3] + '-' + String(mo).padStart(2, '0') + '-' + String(m[1]).padStart(2, '0');
    }
    m = String(s).match(/([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{4})/);
    if (m) {
      var mo2 = months[m[1].toLowerCase()];
      if (mo2) return m[3] + '-' + String(mo2).padStart(2, '0') + '-' + String(m[2]).padStart(2, '0');
    }
    m = String(s).match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
    if (m) {
      var y = m[3].length === 2 ? '20' + m[3] : m[3];
      return y + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[1]).padStart(2, '0');
    }
    return '';
  }

  function activeTable() {
    if (!state.review) return null;
    return state.review.tables[state.review.activeTable] || state.review.tables[0];
  }

  function renderReviewTable() {
    var t = activeTable();
    if (!t) return;
    var sizes = t.sizes.slice();
    var colSums = {};
    sizes.forEach(function (sg) {
      colSums[sg] = t.rows.reduce(function (a, r) { return a + ((r.values[sg] && r.values[sg].v) || 0); }, 0);
    });
    var grand = sizes.reduce(function (a, sg) { return a + colSums[sg]; }, 0);

    var html = '<thead><tr><th>اللون / البيان</th>';
    sizes.forEach(function (sg) { html += '<th class="num">' + esc(sg) + '</th>'; });
    html += '<th class="num">الإجمالي</th><th></th></tr></thead><tbody>';
    t.rows.forEach(function (row, ri) {
      html += '<tr data-row="' + ri + '">';
      html += '<td class="label-cell' + (row.flags && row.flags._row ? ' uncertain' : '') + '">' +
        '<textarea class="cell-input" rows="1" data-field="color" placeholder="لون">' + esc(row.color || row.label || '') + '</textarea></td>';
      sizes.forEach(function (sg) {
        var c = row.values[sg];
        var val = c && c.v != null ? c.v : '';
        var cls = row.flags && row.flags[sg] ? ' uncertain' : '';
        html += '<td class="' + cls + '"><input class="cell-input" data-field="v:' + esc(sg) + '" inputmode="decimal" value="' + esc(val) + '"></td>';
      });
      var tot = row.values.TOTAL;
      html += '<td class="total-cell' + (row.flags && row.flags.TOTAL ? ' uncertain' : '') + '">' +
        '<input class="cell-input" data-field="v:TOTAL" inputmode="decimal" value="' + esc(tot && tot.v != null ? tot.v : '') + '"></td>';
      html += '<td><button class="del-row" data-del-row="' + ri + '" title="حذف الصف">✕</button></td></tr>';
    });
    html += '</tbody><tfoot><tr><td>مجموع الجدول</td>';
    sizes.forEach(function (sg) { html += '<td class="num">' + fmt(colSums[sg]) + '</td>'; });
    html += '<td class="num">' + fmt(grand) + '</td><td></td></tr></tfoot>';

    var cards = t.rows.map(function (row, ri) {
      var inner = '<textarea class="cell-input rc-label" rows="1" data-field="color" placeholder="لون">' +
        esc(row.color || row.label || '') + '</textarea><div class="rc-grid">';
      sizes.forEach(function (sg) {
        var c = row.values[sg];
        var val = c && c.v != null ? c.v : '';
        var cls = row.flags && row.flags[sg] ? ' uncertain' : '';
        inner += '<label class="rc-size' + cls + '"><span>' + esc(sg) + '</span>' +
          '<input class="cell-input" data-field="v:' + esc(sg) + '" inputmode="decimal" value="' + esc(val) + '"></label>';
      });
      var tot = row.values.TOTAL;
      inner += '<label class="rc-size rc-total' + (row.flags && row.flags.TOTAL ? ' uncertain' : '') + '"><span>الإجمالي</span>' +
        '<input class="cell-input" data-field="v:TOTAL" inputmode="decimal" value="' + esc(tot && tot.v != null ? tot.v : '') + '"></label>';
      inner += '</div><button class="del-row" data-del-row="' + ri + '">حذف الصف</button>';
      return '<div class="rcard" data-row="' + ri + '">' + inner + '</div>';
    }).join('');

    var tbl = $('#review-table');
    tbl.innerHTML = html;
    var cardsEl = $('#review-cards');
    if (!cardsEl) {
      cardsEl = document.createElement('div');
      cardsEl.id = 'review-cards';
      cardsEl.className = 'review-cards';
      var wrap = $('#review-table-wrap') || tbl.parentNode;
      if (wrap && wrap.parentNode) wrap.parentNode.insertBefore(cardsEl, wrap.nextSibling);
      else document.body.appendChild(cardsEl);
    }
    cardsEl.innerHTML = cards;
    bindReviewInputs(tbl, t);
    bindReviewInputs($('#review-cards'), t);
    autoSizeAll(tbl);
    autoSizeAll($('#review-cards'));
  }

  function autoSize(el) {
    if (!el || el.tagName !== 'TEXTAREA') return;
    el.style.height = 'auto';
    el.style.height = Math.max(36, el.scrollHeight + 2) + 'px';
  }
  function autoSizeAll(root) {
    $$('textarea.cell-input', root).forEach(autoSize);
  }

  function bindReviewInputs(root, t) {
    $$('input.cell-input, textarea.cell-input', root).forEach(function (inp) {
      inp.addEventListener('change', function () { onReviewCellChange(t, inp); });
      if (inp.tagName === 'TEXTAREA') inp.addEventListener('input', function () { autoSize(inp); });
    });
    $$('[data-del-row]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var ri = parseInt(b.getAttribute('data-del-row'), 10);
        t.rows.splice(ri, 1);
        renderReviewTable();
        updateSaveSummary();
      });
    });
  }

  function onReviewCellChange(t, inp) {
    var holder = inp.closest('[data-row]');
    if (!holder) return;
    var ri = parseInt(holder.getAttribute('data-row'), 10);
    var row = t.rows[ri];
    if (!row) return;
    var field = inp.getAttribute('data-field');
    if (field === 'color') {
      row.color = inp.value.trim();
      row.label = row.color;
    } else {
      var key = field.slice(2);
      var v = Parser.parseNum(inp.value);
      row.values[key] = { v: v == null ? null : v, conf: 1 };
      if (key !== 'TOTAL') recomputeRowTotal(row, t.sizes);
    }
    row.flags = {};
    renderReviewTable();
    updateSaveSummary();
    var cardsBox = $('#review-cards');
    var visible = (cardsBox && cardsBox.offsetParent) ? '#review-cards' : '#review-table';
    var el = document.querySelector(visible + ' [data-row="' + ri + '"] [data-field="' + field + '"]');
    if (el) { el.focus(); if (el.tagName === 'INPUT') el.select(); }
  }

  function recomputeRowTotal(row, sizes) {
    var sum = 0, has = false;
    sizes.forEach(function (s) {
      var c = row.values[s];
      if (c && c.v != null) { sum += c.v; has = true; }
    });
    if (has) row.values.TOTAL = { v: sum, conf: 1 };
  }

  function addReviewRow() {
    var t = activeTable();
    if (!t) return;
    t.rows.push({ color: '', label: '', values: {}, flags: {} });
    renderReviewTable();
    updateSaveSummary();
  }

  function countFlags() {
    var n = 0;
    (state.review ? state.review.tables : []).forEach(function (t) {
      t.rows.forEach(function (r) {
        n += Object.keys(r.flags || {}).length;
      });
    });
    return n;
  }

  function guessWh(name) {
    var n = (name || '').toUpperCase();
    if (/FABRIC|ELASTIC|PIPING|INTERLINING|FUSING|TAPE|RIBBON|قماش|مطاط/.test(n)) return 'fabric';
    if (/THREAD|خيط/.test(n)) return 'thread';
    return 'acc';
  }

  function renderMaterials() {
    var tb = $('#materials-table tbody');
    var mats = state.review ? state.review.materials : [];
    if (!mats.length) {
      tb.innerHTML = '<tr><td colspan="7" class="muted" style="padding:14px">مفيش خامات اتقرت من الورقة. تقدر تضيف خامة بإيدك وتخصمها من المخزن.</td></tr>';
      return;
    }
    tb.innerHTML = mats.map(function (m, i) {
      var items = state.items.filter(function (it) { return it.wh === m.wh; });
      var opts = '<option value="">— صنف جديد —</option>' + items.map(function (it) {
        return '<option value="' + it.id + '"' + (m.itemId === it.id ? ' selected' : '') + '>' + esc(it.name) + '</option>';
      }).join('');
      var whOpts = Repo.WAREHOUSES.map(function (w) {
        return '<option value="' + w.id + '"' + (m.wh === w.id ? ' selected' : '') + '>' + esc(w.name) + '</option>';
      }).join('');
      return '<tr data-mat="' + i + '">' +
        '<td class="check-cell"><input type="checkbox" data-mf="checked"' + (m.checked ? ' checked' : '') + '></td>' +
        '<td class="label-cell"><input class="cell-input" data-mf="name" value="' + esc(m.name) + '"></td>' +
        '<td class="label-cell"><input class="cell-input" data-mf="color" value="' + esc(m.color || '') + '"></td>' +
        '<td><select class="sel" data-mf="wh">' + whOpts + '</select></td>' +
        '<td><select class="sel" data-mf="itemId">' + opts + '</select></td>' +
        '<td class="num"><input class="cell-input" data-mf="qty" inputmode="decimal" value="' + esc(m.qty) + '"></td>' +
        '<td class="label-cell"><input class="cell-input" data-mf="unit" value="' + esc(m.unit) + '"></td>' +
        '</tr>';
    }).join('');

    $$('#materials-table [data-mf]').forEach(function (el) {
      el.addEventListener('change', function () {
        var tr = el.closest('tr');
        var i = parseInt(tr.getAttribute('data-mat'), 10);
        var m = state.review.materials[i];
        var f = el.getAttribute('data-mf');
        if (f === 'checked') m.checked = el.checked;
        else if (f === 'qty') m.qty = num(el.value);
        else if (f === 'wh') { m.wh = el.value; m.itemId = ''; renderMaterials(); }
        else if (f === 'itemId') m.itemId = el.value;
        else m[f] = el.value;
        updateSaveSummary();
      });
    });
  }

  function addMaterialRow() {
    if (!state.review) return;
    state.review.materials.push({ checked: true, name: '', color: '', wh: 'acc', itemId: '', qty: 0, unit: 'قطعة' });
    renderMaterials();
    updateSaveSummary();
  }

  function updateSaveSummary() {
    var t = activeTable();
    var mats = state.review ? state.review.materials : [];
    var checked = mats.filter(function (m) { return m.checked && m.qty > 0 && (m.name || m.itemId); });
    var newItems = checked.filter(function (m) { return !m.itemId; }).length;
    var rows = t ? t.rows.filter(function (r) { return r.color || Object.keys(r.values).length; }).length : 0;
    var flags = countFlags();
    var txt = rows + ' صف في الأوردر • ' + checked.length + ' خامة هتتصرف';
    if (newItems) txt += ' (' + newItems + ' صنف جديد)';
    if (flags) txt += ' • ' + flags + ' خانة محتاجة مراجعة';
    $('#save-summary').textContent = txt;
    var badge = $('#review-flag-count');
    badge.hidden = flags === 0;
    badge.textContent = flags + ' محتاج مراجعة';
  }

  function saveOrder() {
    if (!state.review) return;
    var t = activeTable();
    var no = $('#ord-no').value.trim();
    if (!no) return toast('اكتب رقم الأوردر', true);
    var existing = state.orders.filter(function (o) { return o.no === no; })[0];
    if (existing && !confirm('فيه أوردر بنفس الرقم (' + no + '). تحفظ نسخة تانية؟')) return;

    var rows = t.rows.filter(function (r) { return (r.color || '').trim() || Object.keys(r.values).length; })
      .map(function (r) {
        var vals = {};
        t.sizes.forEach(function (s) { if (r.values[s] && r.values[s].v != null) vals[s] = r.values[s].v; });
        if (r.values.TOTAL && r.values.TOTAL.v != null) vals.TOTAL = r.values.TOTAL.v;
        return { color: r.color || r.label || '', style: r.style || '', po: r.po || '', values: vals };
      });

    var mats = state.review.materials.filter(function (m) { return m.checked && m.qty > 0 && (m.name || m.itemId); });
    var order = {
      no: no,
      style: $('#ord-style').value.trim(),
      po: $('#ord-po').value.trim(),
      date: $('#ord-date').value || todayISO(),
      note: $('#ord-note').value.trim(),
      source: state.review.source,
      sizes: t.sizes,
      rows: rows,
      materials: mats.map(function (m) { return { name: m.name, color: m.color, qty: m.qty, unit: m.unit, wh: m.wh, itemId: m.itemId || '' }; })
    };

    var movesToSave = [];
    var newItems = [];
    mats.forEach(function (m) {
      var itemId = m.itemId;
      if (!itemId) {
        var nm = (m.name || 'خامة').trim() + (m.color ? ' — ' + m.color : '');
        var item = { id: null, name: nm.slice(0, 80), code: '', wh: m.wh, unit: m.unit || 'قطعة', opening: 0 };
        newItems.push(item);
      }
      movesToSave.push({
        itemRef: itemId || null,
        newItem: itemId ? null : newItems.length - 1,
        type: 'out',
        wh: m.wh,
        qty: m.qty,
        orderNo: no,
        date: order.date,
        note: 'أوردر ' + no
      });
    });

    var chain = Promise.resolve();
    var createdItems = [];
    newItems.forEach(function (it) {
      chain = chain.then(function () { return Repo.saveItem(it).then(function (saved) { createdItems.push(saved); }); });
    });

    chain.then(function () {
      return Repo.saveOrder(order);
    }).then(function (savedOrder) {
      var seq = Promise.resolve();
      movesToSave.forEach(function (m) {
        seq = seq.then(function () {
          var itemId = m.itemRef;
          if (!itemId && m.newItem != null && createdItems[m.newItem]) itemId = createdItems[m.newItem].id;
          return Repo.saveMove({
            type: m.type, wh: m.wh, itemId: itemId, qty: m.qty,
            orderNo: m.orderNo, date: m.date, note: m.note, orderId: savedOrder.id
          });
        });
      });
      return seq;
    }).then(function () {
      toast('تم حفظ الأوردر ' + no + ' — اتصرف ' + movesToSave.length + ' خامة');
      resetOrder();
      return loadAll().then(function () { nav('home'); });
    }).catch(function (err) {
      console.error(err);
      toast('حصلت مشكلة في الحفظ', true);
    });
  }

  function resetOrder() {
    state.review = null;
    $('#order-review-panel').hidden = true;
    $('#file-input').value = '';
    setScanStatus('', 0, false);
    $('#review-banner').hidden = true;
  }

  /* ================= تصدير ================= */
  function bindExport() {
    $('#btn-export-all').addEventListener('click', function () { exportWorkbook('all'); });
    $('#btn-export-order').addEventListener('click', function () {
      var id = $('#export-order').value;
      if (!id) return toast('مفيش أوردرات لسه', true);
      exportOrder(id);
    });
    $('#btn-backup').addEventListener('click', backup);
    $('#btn-restore').addEventListener('click', function () { $('#restore-input').click(); });
    $('#restore-input').addEventListener('change', restore);
  }

  function renderExport() {
    var box = $('#export-wh');
    box.innerHTML = Repo.WAREHOUSES.map(function (w) {
      var n = state.balances.filter(function (b) { return b.item.wh === w.id; }).length;
      return '<button class="btn btn-ghost" data-export-wh="' + w.id + '">تصدير ' + esc(w.name) + ' (' + n + ' صنف)</button>';
    }).join('');
    $$('[data-export-wh]').forEach(function (b) {
      b.addEventListener('click', function () { exportWorkbook(b.getAttribute('data-export-wh')); });
    });
    var sel = $('#export-order');
    sel.innerHTML = state.orders.length
      ? state.orders.slice().reverse().map(function (o) {
        return '<option value="' + o.id + '">' + esc(o.no) + (o.style ? ' — ' + esc(o.style) : '') + ' (' + esc(o.date) + ')</option>';
      }).join('')
      : '<option value="">مفيش أوردرات</option>';
  }

  function balancesFor(wh) {
    return state.balances.filter(function (b) { return !wh || b.item.wh === wh; });
  }

  function exportWorkbook(wh) {
    Reader.loadXlsx().then(function (XLSX) {
      var wb = XLSX.utils.book_new();
      wb.Workbook = { Views: [{ RTL: true }] };
      var targets = wh === 'all' ? Repo.WAREHOUSES : Repo.WAREHOUSES.filter(function (w) { return w.id === wh; });
      targets.forEach(function (w) {
        var rows = balancesFor(w.id);
        var aoa = [['الكود', 'الصنف', 'الوحدة', 'رصيد افتتاحي', 'وارد', 'منصرف', 'الرصيد']];
        rows.forEach(function (b) {
          aoa.push([b.item.code || '', b.item.name, b.item.unit || '', b.opening, b.inQty, b.outQty, b.balance]);
        });
        var ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!cols'] = [{ wch: 12 }, { wch: 32 }, { wch: 10 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 14 }];
        XLSX.utils.book_append_sheet(wb, ws, w.name);

        var mv = [['التاريخ', 'النوع', 'الصنف', 'الكمية', 'الوحدة', 'رقم الأوردر', 'ملاحظة']];
        var byId = {};
        state.items.forEach(function (i) { byId[i.id] = i; });
        state.moves.filter(function (m) { return m.wh === w.id; }).forEach(function (m) {
          var it = byId[m.itemId];
          mv.push([m.date || '', m.type === 'in' ? 'وارد' : 'منصرف', it ? it.name : '', num(m.qty), it ? it.unit : '', m.orderNo || '', m.note || '']);
        });
        var ws2 = XLSX.utils.aoa_to_sheet(mv);
        ws2['!cols'] = [{ wch: 12 }, { wch: 10 }, { wch: 32 }, { wch: 10 }, { wch: 8 }, { wch: 14 }, { wch: 24 }];
        XLSX.utils.book_append_sheet(wb, ws2, (w.name + ' - حركات').slice(0, 28));
      });
      var name = 'مخازن-' + (wh === 'all' ? 'الكل' : Repo.whName(wh)) + '-' + todayISO() + '.xlsx';
      XLSX.writeFile(wb, name);
      toast('تم التصدير');
    }).catch(function () { toast('مش قادر أحمّل مكتبة الإكسل — محتاج نت أول مرة', true); });
  }

  function exportOrder(id) {
    var o = state.orders.filter(function (x) { return x.id === id; })[0];
    if (!o) return;
    Reader.loadXlsx().then(function (XLSX) {
      var wb = XLSX.utils.book_new();
      wb.Workbook = { Views: [{ RTL: true }] };
      var aoa = [['أوردر', o.no], ['الاستايل', o.style || ''], ['PO', o.po || ''], ['التاريخ', o.date || ''], ['ملاحظة', o.note || ''], []];
      var head = ['اللون'].concat(o.sizes || []).concat(['الإجمالي']);
      aoa.push(head);
      (o.rows || []).forEach(function (r) {
        var line = [r.color];
        (o.sizes || []).forEach(function (s) { line.push(r.values[s] != null ? r.values[s] : ''); });
        line.push(r.values.TOTAL != null ? r.values.TOTAL : '');
        aoa.push(line);
      });
      var tot = ['الإجمالي'];
      (o.sizes || []).forEach(function (s) {
        tot.push((o.rows || []).reduce(function (a, r) { return a + (r.values[s] || 0); }, 0));
      });
      tot.push((o.rows || []).reduce(function (a, r) { return a + (r.values.TOTAL || 0); }, 0));
      aoa.push(tot);
      aoa.push([]);
      aoa.push(['الخامات المصروفة', 'اللون', 'المخزن', 'الكمية', 'الوحدة']);
      (o.materials || []).forEach(function (m) {
        aoa.push([m.name, m.color || '', Repo.whName(m.wh), m.qty, m.unit || '']);
      });
      var ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!cols'] = [{ wch: 26 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }];
      XLSX.utils.book_append_sheet(wb, ws, 'أوردر ' + o.no);
      XLSX.writeFile(wb, 'أوردر-' + o.no + '.xlsx');
      toast('تم تصدير الأوردر');
    }).catch(function () { toast('مش قادر أحمّل مكتبة الإكسل — محتاج نت أول مرة', true); });
  }

  function backup() {
    Repo.exportAll().then(function (data) {
      var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'نسخة-مخازن-' + todayISO() + '.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      toast('تم تنزيل النسخة');
    });
  }

  function restore(e) {
    var file = e.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(reader.result);
        if (!confirm('الاسترجاع هيمسح البيانات الحالية ويحط بيانات النسخة. متأكد؟')) return;
        Repo.importAll(data).then(function () {
          toast('تم الاسترجاع');
          return loadAll();
        });
      } catch (err) { toast('الملف مش صالح', true); }
    };
    reader.readAsText(file);
  }

  /* ================= إقلاع ================= */
  document.addEventListener('DOMContentLoaded', boot);
})();
