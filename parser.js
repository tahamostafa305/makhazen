/* parser.js — قراءة جدول الأوردر من نص مستخرج (PDF أو OCR).
   المدخل: خانات فيها نص وإحداثيات: [{t, x, y, w, h, conf}]
   المخرج: { header, tables, materials, warnings } */
(function (root) {
  'use strict';

  var SIZE_TOKENS = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', '1X', '2X', '3X', '4X', '5X', '6X', '7X', '8X', 'S/M', 'M/L', 'L/XL'];
  var TOTAL_TOKENS = ['TOTAL', 'TTL', 'TOT', 'QTY', 'الاجمالي', 'الإجمالي'];

  var SECTION_WORDS = [
    'FABRIC', 'THREAD', 'ELASTIC', 'ACCESSORIES', 'ACCESSORY', 'LABEL', 'LABELS',
    'PIPING', 'PACKING', 'CARTON', 'POLY', 'STICKER', 'STICKERS', 'BUTTON', 'BUTTONS',
    'ZIP', 'ZIPPER', 'HANG TAG', 'HANGER', 'NICKEL', 'FUSING', 'INTERLINING',
    'CUTTING QTY', 'ORDER QTY', 'DESIGN', 'SIZE SET NOTES', 'APPROVAL', 'PACKING LIST',
    'MAIN LABEL', 'CARE LABEL', 'SIZE LABEL', 'BODY STICKERS', 'LOT STICKERS'
  ];

  var HEADING_RE = /^(FABRIC|THREAD|ELASTIC|ACCESSORIES|ACCESSORY|LABELS?|PIPING|PACKING|CARTON|POLY ?BAG|STICKERS?|BUTTONS?|ZIP+ERS?|HANG ?TAG|HANGER|NICKEL|FUSING|INTERLINING|CUTTING QTY|ORDER QTY|DESIGN|SIZE SET NOTES|APPROVAL|MAIN LABEL|CARE LABEL|SIZE LABEL|BODY STICKERS|LOT STICKERS)\b/i;

  function norm(s) {
    return String(s == null ? '' : s)
      .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
      .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); })
      .replace(/[\u200e\u200f\u202a-\u202e]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function upper(s) { return norm(s).toUpperCase(); }

  /* رقم من نص: بيتعامل مع الفواصل والمسافات والأخطاء الشائعة في OCR */
  function parseNum(raw) {
    if (raw == null) return null;
    var s = norm(raw);
    if (!s) return null;
    if (!/\d/.test(s)) return null;
    if (/^[0-9OolISs.,\s]+$/.test(s) && /[OolISs]/.test(s)) {
      s = s.replace(/[Oo]/g, '0').replace(/[lI]/g, '1').replace(/[Ss](?=\d|$)/g, '5');
    }
    var neg = /^\(.*\)$/.test(s);
    s = s.replace(/[()%]/g, '').trim();
    // مسافة كفاصل آلاف: 1 602
    s = s.replace(/(\d)[\s\u00a0]+(?=\d{3}(?!\d))/g, '$1').replace(/\s/g, '');
    var lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
    if (lc >= 0 && ld >= 0) {
      var decSep = lc > ld ? ',' : '.';
      var thSep = decSep === ',' ? '.' : ',';
      s = s.split(thSep).join('');
      if (decSep === ',') s = s.replace(',', '.');
    } else if (lc >= 0 || ld >= 0) {
      var sep = lc >= 0 ? ',' : '.';
      var parts = s.split(sep);
      if (parts.length > 1 && parts.slice(1).every(function (x) { return x.length === 3; })) s = parts.join('');
      else if (parts.length === 2) s = parts[0] + '.' + parts[1];
      else s = parts.join('');
    }
    var n = parseFloat(s);
    if (!isFinite(n)) return null;
    return neg ? -n : n;
  }

  function isNumCell(t) {
    var s = norm(t);
    if (!s) return false;
    if (!/\d/.test(s)) return false;
    return /^[-+()0-9OolISs.,\s%]+$/.test(s) && /^[\dOolISs(]/.test(s);
  }

  /* ---------- تجميع الخانات في سطور ---------- */
  function buildLines(cells) {
    var arr = (cells || []).filter(function (c) { return c && c.t != null && String(c.t).trim() !== ''; })
      .map(function (c) {
        return { t: norm(c.t), x: +c.x || 0, y: +c.y || 0, w: +c.w || (String(c.t).length * 5), h: +c.h || 10, conf: c.conf == null ? 1 : +c.conf };
      })
      .sort(function (a, b) { return a.y - b.y || a.x - b.x; });

    var lines = [];
    var cur = null;
    arr.forEach(function (c) {
      var tol = Math.max(3.2, (c.h || 10) * 0.55);
      if (!cur || Math.abs(c.y - cur.y) > tol) {
        cur = { y: c.y, cells: [c] };
        lines.push(cur);
      } else {
        cur.cells.push(c);
        cur.y = (cur.y * (cur.cells.length - 1) + c.y) / cur.cells.length;
      }
    });
    lines.forEach(function (l) {
      l.cells.sort(function (a, b) { return a.x - b.x; });
      l.text = l.cells.map(function (c) { return c.t; }).join(' ').replace(/\s+/g, ' ').trim();
      l.conf = l.cells.reduce(function (s, c) { return Math.min(s, c.conf); }, 1);
    });
    return lines;
  }

  function centerX(c) { return c.x + (c.w || 0) / 2; }

  function isSizeToken(t) {
    var u = upper(t).replace(/[^A-Z0-9/]/g, '');
    return SIZE_TOKENS.indexOf(u) >= 0;
  }
  function isTotalToken(t) {
    var u = upper(t);
    return TOTAL_TOKENS.indexOf(u) >= 0 || /^TOTAL/.test(u);
  }

  /* هل السطر ده هيدر لجدول مقاسات؟ */
  function asSizeHeader(line) {
    var sizes = [];
    var totalCell = null;
    line.cells.forEach(function (c) {
      var u = upper(c.t).replace(/[^A-Z0-9/]/g, '');
      if (isSizeToken(u)) sizes.push({ key: u, x: centerX(c), cell: c });
      else if (isTotalToken(u)) totalCell = { key: 'TOTAL', x: centerX(c), cell: c };
    });
    if (sizes.length >= 2 && (totalCell || sizes.length >= 3)) {
      // لازم يكونوا مرتبين أفقيًا
      sizes.sort(function (a, b) { return a.x - b.x; });
      return { sizes: sizes, total: totalCell };
    }
    return null;
  }

  function findTitle(lines, idx) {
    for (var i = idx - 1; i >= Math.max(0, idx - 4); i--) {
      var t = lines[i].text;
      if (!t) continue;
      if (/\d/.test(t)) continue;
      if (t.length > 46) continue;
      if (asSizeHeader(lines[i])) continue;
      return t;
    }
    return '';
  }

  /* ---------- استخراج الجداول ---------- */
  function extractTables(lines) {
    var tables = [];
    for (var i = 0; i < lines.length; i++) {
      var hdr = asSizeHeader(lines[i]);
      if (!hdr) continue;
      var table = {
        title: findTitle(lines, i),
        headerIndex: i,
        sizes: hdr.sizes.map(function (x) { return x.key; }),
        cols: hdr.sizes.concat(hdr.total ? [hdr.total] : []),
        rows: [],
        totals: null,
        grand: null
      };
      var firstX = hdr.sizes[0].x;
      var noNum = 0;
      var pending = [];
      var lastRowLine = -9;
      var j = i + 1;
      for (; j < lines.length; j++) {
        var ln = lines[j];
        if (asSizeHeader(ln)) break;
        var textOnly = ln.cells.every(function (c) { return !isNumCell(c.t); });
        if (textOnly) {
          if (HEADING_RE.test(ln.text) && ln.text.length < 60) break;
          noNum++;
          if (noNum >= 4) break;
          if (/^#VALUE/i.test(ln.text)) continue;
          if (ln.text.length < 2) continue;
          if (table.rows.length && j - 1 === lastRowLine) {
            var last = table.rows[table.rows.length - 1];
            last.color = (last.color ? last.color + ' ' : '') + ln.text;
            lastRowLine = j;
          } else {
            pending.push(ln.text);
          }
          continue;
        }
        noNum = 0;
        var values = {};
        var used = {};
        var labelParts = [];
        ln.cells.forEach(function (c) {
          var cx = centerX(c);
          if (cx < firstX - 12) { labelParts.push(c.t); return; }
          if (!isNumCell(c.t)) { labelParts.push(c.t); return; }
          var best = null, bestD = 1e9;
          table.cols.forEach(function (col) {
            var d = Math.abs(col.x - cx);
            if (d < bestD) { bestD = d; best = col; }
          });
          if (best && bestD <= 90 && !used[best.key]) {
            used[best.key] = true;
            values[best.key] = { v: parseNum(c.t), conf: c.conf, raw: c.t };
          } else {
            labelParts.push(c.t);
          }
        });

        // لو فيه رقم زيادة على يمين آخر عمود ومفيش عمود إجمالي → اعتبره الإجمالي
        if (!hdr.total && labelParts.length && values) {
          var numsLeft = labelParts.filter(function (x) { return isNumCell(x); });
          if (numsLeft.length) {
            var lastNum = parseNum(numsLeft[numsLeft.length - 1]);
            if (lastNum != null) {
              values.TOTAL = { v: lastNum, conf: 1, raw: numsLeft[numsLeft.length - 1] };
              labelParts = labelParts.filter(function (x) { return x !== numsLeft[numsLeft.length - 1]; });
            }
          }
        }
        var label = (pending.join(' ') + ' ' + labelParts.join(' ')).replace(/\s+/g, ' ').trim();
        pending = [];
        var isTotal = /^(GRAND\s*TOTAL|TOTAL|TOTALS?)\b/i.test(label) || /^GRAND/i.test(label);
        var row = { label: label, color: '', style: '', po: '', values: values, isTotal: isTotal, conf: ln.conf };

        if (isTotal) {
          row.kind = /GRAND/i.test(label) ? 'grand' : 'total';
          if (row.kind === 'grand') table.grand = row; else table.totals = table.totals || row;
        } else {
          var words = label.split(' ');
          var texts = [], nums = [];
          words.forEach(function (w) { if (/^\d{4,}$/.test(w)) nums.push(w); else texts.push(w); });
          if (nums[0]) row.style = nums[0];
          if (nums[1]) row.po = nums[1];
          var typeWord = '';
          var kept = texts.filter(function (w) {
            if (!typeWord && /^(MISSY|PLUS|ALL|MEN|WOMEN|KIDS|BOYS|GIRLS|LADIES)$/i.test(w)) { typeWord = w; return false; }
            return true;
          });
          if (typeWord) row.type = typeWord;
          row.color = fixLabel(kept.join(' '));
          row.color = row.color.replace(/^[-–]\s*/, '').trim();
          table.rows.push(row);
          lastRowLine = j;
        }
      }
      if (table.rows.length) tables.push(table);
      i = j - 1;
    }
    return tables;
  }

  // لو اللابل جاي مقفول بين قوسين الأول، ننقله آخر الاسم
  function fixLabel(t) {
    var s = String(t || '').trim();
    var m = s.match(/^(\([^)]*\))\s*(.*)$/);
    if (m && m[2]) return (m[2] + ' ' + m[1]).trim();
    return s;
  }

  /* ---------- جدول تقديري لما عنوان المقاسات ميتقراش (صور/OCR) ---------- */
  var SIZE_BY_COUNT = {
    3: ['S', 'M', 'L'],
    4: ['S', 'M', 'L', 'XL'],
    5: ['XS', 'S', 'M', 'L', 'XL'],
    6: ['XS', 'S', 'M', 'L', 'XL', 'XXL'],
    7: ['XS', 'S', 'M', 'L', 'XL', '2X', '3X'],
    8: ['XS', 'S', 'M', 'L', 'XL', '1X', '2X', '3X'],
    9: ['XS', 'S', 'M', 'L', 'XL', '1X', '2X', '3X', '4X'],
    10: ['XXS', 'XS', 'S', 'M', 'L', 'XL', '1X', '2X', '3X', '4X']
  };

  function guessTable(lines) {
    var rows = [];
    lines.forEach(function (ln) {
      var nums = [], texts = [];
      ln.cells.forEach(function (c) {
        if (isNumCell(c.t)) {
          var v = parseNum(c.t);
          if (v != null) nums.push({ v: v, x: centerX(c), conf: c.conf });
        } else if (c.t && !/^[|\[\]\-–—_.\s]+$/.test(c.t)) texts.push(c.t);
      });
      if (nums.length >= 3) rows.push({ line: ln, nums: nums, texts: texts });
    });
    if (rows.length < 2) return null;

    var groups = [];
    rows.forEach(function (r) {
      var last = groups[groups.length - 1];
      if (last && Math.abs(last.count - r.nums.length) <= 1) { last.rows.push(r); last.count = r.nums.length; }
      else groups.push({ count: r.nums.length, rows: [r] });
    });
    groups.sort(function (a, b) { return (b.rows.length - a.rows.length) || (b.count - a.count); });
    if (!groups[0] || groups[0].rows.length < 2) return null;
    rows = groups[0].rows;

    var xs = [];
    rows.forEach(function (r) { r.nums.forEach(function (n) { xs.push(n.x); }); });
    xs.sort(function (a, b) { return a - b; });
    var clusters = [];
    xs.forEach(function (x) {
      var last = clusters[clusters.length - 1];
      if (!last || Math.abs(x - last.sum / last.n) > 45) clusters.push({ sum: x, n: 1 });
      else { last.sum += x; last.n++; }
    });
    var cols = clusters.map(function (c) { return c.sum / c.n; }).sort(function (a, b) { return a - b; });
    if (cols.length < 3 || cols.length > 11) return null;

    var hasTotal = false;
    var hits = 0, tries = 0;
    rows.forEach(function (r) {
      var lastNum = null, rest = 0;
      r.nums.forEach(function (n) {
        var bi = 0, bd = 1e9;
        cols.forEach(function (cx, i) { var d = Math.abs(cx - n.x); if (d < bd) { bd = d; bi = i; } });
        if (bd > 90) return;
        if (bi === cols.length - 1) lastNum = n.v; else rest += n.v;
      });
      if (lastNum != null && rest > 0) { tries++; if (Math.abs(lastNum - rest) <= Math.max(1, rest * 0.02)) hits++; }
    });
    if (tries >= 2 && hits / tries >= 0.6) hasTotal = true;
    if (!hasTotal && cols.length >= 4) {
      var lastVals = [], otherVals = [];
      rows.forEach(function (r) {
        r.nums.forEach(function (n) {
          var bi = 0, bd = 1e9;
          cols.forEach(function (cx, i) { var d = Math.abs(cx - n.x); if (d < bd) { bd = d; bi = i; } });
          if (bd > 90) return;
          if (bi === cols.length - 1) lastVals.push(n.v); else otherVals.push(n.v);
        });
      });
      var med = function (a) { if (!a.length) return 0; a = a.slice().sort(function (x, y) { return x - y; }); return a[Math.floor(a.length / 2)]; };
      var mLast = med(lastVals), mOther = med(otherVals);
      if (mOther > 0 && mLast > mOther * 2.2) hasTotal = true;
    }
    var sizeCols = hasTotal ? cols.slice(0, -1) : cols;
    var names = SIZE_BY_COUNT[sizeCols.length] || sizeCols.map(function (_, i) { return 'عمود ' + (i + 1); });
    var table = { title: 'جدول متوقع (راجع المقاسات)', sizes: names.slice(), cols: [], rows: [], totals: null, grand: null, guessed: true };
    rows.forEach(function (r) {
      var values = {};
      r.nums.forEach(function (n) {
        var bi = 0, bd = 1e9;
        cols.forEach(function (cx, i) { var d = Math.abs(cx - n.x); if (d < bd) { bd = d; bi = i; } });
        if (bd > 90) return;
        if (hasTotal && bi === cols.length - 1) {
          values.TOTAL = { v: n.v, conf: Math.min(n.conf == null ? 0.5 : n.conf, 0.6) };
        } else if (bi < sizeCols.length) {
          var key = names[bi];
          if (!values[key]) values[key] = { v: n.v, conf: Math.min(n.conf == null ? 0.5 : n.conf, 0.6) };
        }
      });
      if (!Object.keys(values).length) return;
      var label = r.texts.join(' ').replace(/\s+/g, ' ').trim();
      var style = '', po = '';
      var keep = [];
      label.split(' ').forEach(function (t) {
        if (/^\d{4,}$/.test(t)) { if (!style) style = t; else if (!po) po = t; }
        else keep.push(t);
      });
      table.rows.push({
        label: fixLabel(keep.join(' ')), color: fixLabel(keep.join(' ')), style: style, po: po,
        values: values, flags: { _row: 'مقاسات متوقعة — راجعها' }, conf: 0.5, guessed: true
      });
    });
    return table.rows.length >= 2 ? table : null;
  }

  /* ---------- الخامات ---------- */
  var MATERIAL_SECTION_RE = /^(FABRIC|THREAD|ELASTIC|ACCESSORIES|ACCESSORY|LABELS?|PIPING|PACKING|CARTON|POLY ?BAG|STICKERS?|BUTTONS?|ZIP+ERS?|HANG ?TAG|HANGER|NICKEL|FUSING|INTERLINING|MAIN LABEL|CARE LABEL|SIZE LABEL|BODY STICKERS|LOT STICKERS|PACKING)\b/i;
  var COLOR_WORDS = ['BLACK','WHITE','NAVY','BROWN','MINK','DAMSON','IVORY','RED','BLUE','GREEN','GREY','GRAY','BEIGE','PINK','YELLOW','SILVER','GOLD','ALMOND','OLIVE','CREAM','TAN','PURPLE','ORANGE','BURGUNDY','KHAKI','MURDUM','SIYAH','LACIVERT','KAHVE','VIZON','CAGLA','CAMEL','STONE','SAND'];

  function extractMaterials(lines) {
    var out = [];
    var current = null;
    var STOP_RE = /^(SIZE SET NOTES|GENERAL NOTES|APPROVAL|PATTERN CHANGES|QUANTITIES|CUTTING TICKET|SIZE SET ORDER)\b/i;
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].text;
      if (!t) continue;
      if (STOP_RE.test(t)) { current = null; continue; }
      var digits = (t.match(/\d/g) || []).length;
      var m = t.match(MATERIAL_SECTION_RE);
      if (!m) {
        var kw = t.toUpperCase().match(/\b(ELASTIC|FABRIC|THREAD|LABELS?|BUTTONS?|ZIP+ERS?)\b/);
        if (kw && t.length < 34 && !/\d{3,}/.test(t)) m = kw;
      }
      if (!m && digits === 0 && t.length < 60) {
        var kw2 = t.toUpperCase().match(/\b(ACCESSORIES|ACCESSORY|LABELS|FABRIC|THREAD|ELASTIC|PIPING|PACKING|CARTON|STICKERS|NICKEL|FUSING|INTERLINING)\b/);
        if (kw2) m = kw2;
      }
      var isHeading = m && t.length < 70 && digits <= 2 && (t === t.toUpperCase() || t.length < 60);
      if (isHeading && /\d/.test(t) && !/QTY|LABEL|STICKER/i.test(t)) isHeading = false;
      if (isHeading) { current = { name: m[1].toUpperCase(), lines: [] }; out.push(current); continue; }
      if (current) current.lines.push(lines[i]);
    }

    var materials = [];
    out.forEach(function (sec) {
      sec.lines.forEach(function (ln) {
        if (/^TOTAL/i.test(ln.text)) return;
        var nums = [];
        var texts = [];
        ln.cells.forEach(function (c) {
          var v = parseNum(c.t);
          if (isNumCell(c.t) && v != null) nums.push(v);
          else if (c.t && !/^[#\-\s]+$/.test(c.t)) texts.push(c.t);
        });
        texts = texts.filter(function (x) { return !/^ALL$/i.test(x) && x.length > 1; });

        if (nums.length < 2) {
          if (nums.length === 1 && nums[0] > 0 && nums[0] <= 20 && texts.length >= 1) {
            materials.push({
              name: sec.name + ' — ' + texts[0],
              color: '', qty: nums[0], unit: 'قطعة', perPc: true, raw: ln.text, conf: ln.conf
            });
          }
          return;
        }
        var qty = nums[nums.length - 1];
        var cleanTexts = texts.filter(function (x) { return !/#VALUE/i.test(x) && !/^\d+(\.\d+)?CM$/i.test(x); });
        if (!cleanTexts.length) return;
        var lastText = cleanTexts[cleanTexts.length - 1];
        var isColor = COLOR_WORDS.indexOf(String(lastText).toUpperCase().split(' ')[0]) >= 0 || cleanTexts.length >= 4;
        var color = isColor ? lastText : '';
        var desc = cleanTexts.filter(function (x) { return x !== color; })[0] || '';
        if (desc && !sec.itemName && !/^\d/.test(desc)) sec.itemName = desc;
        var name = sec.name + (desc ? ' — ' + desc : (sec.itemName ? ' — ' + sec.itemName : (color ? ' — ' + color : '')));
        materials.push({
          name: name.slice(0, 80), color: color, qty: qty,
          unit: guessUnit(sec.name), perPc: false, raw: ln.text, conf: ln.conf
        });
      });
    });
    var seen = {};
    return materials.filter(function (x) {
      if (!(x.qty > 0)) return false;
      var k = x.name + '|' + x.color + '|' + x.qty;
      if (seen[k]) return false;
      seen[k] = 1;
      return true;
    });
  }

  function guessUnit(name) {
    var n = (name || '').toUpperCase();
    if (/FABRIC|ELASTIC|PIPING|INTERLINING|FUSING|TAPE|RIBBON/.test(n)) return 'متر';
    if (/THREAD/.test(n)) return 'كون';
    if (/POLY ?BAG|CARTON|CTN/.test(n)) return 'قطعة';
    return 'قطعة';
  }

  /* ---------- الهيدر ---------- */
  function extractHeader(lines) {
    var full = lines.map(function (l) { return l.text; }).join('\n');
    var H = {};
    var m;

    if ((m = full.match(/STYLE\s*#\s*:?\s*([A-Z0-9][A-Z0-9\-]*\d[A-Z0-9\-]*)/i))) H.style = m[1];
    if ((m = full.match(/MISSY\s+STYLE\s*\/\s*PO\s+(\d+)\s*\/\s*PO\s*(\d+)/i))) { H.style = m[1]; H.po = m[2]; }
    if (!H.style && (m = full.match(/\bSTYLE\s*:?\s*([A-Z0-9\-]*\d[A-Z0-9\-]*)/i))) H.style = m[1];
    if (!H.po && (m = full.match(/\bPO\s*#?\s*:?\s*(\d{4,})/i))) H.po = m[1];
    if ((m = full.match(/DESCRIPTION\s*:?\s*([A-Z0-9 .\-\/&]+)/i))) H.description = m[1].trim();
    if ((m = full.match(/ORDER\s*QTY\s*:?\s*([\d,.\s]+)/i))) H.orderQty = parseNum(m[1]);
    if ((m = full.match(/\b(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4})\b/))) H.date = norm(m[1]);
    if (!H.date && (m = full.match(/\b(\d{1,2}\s+(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\s+\d{4})\b/i))) H.date = norm(m[1]);
    if (!H.date && (m = full.match(/\b((?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\s+\d{1,2},?\s+\d{4})\b/i))) H.date = norm(m[1]);
    if ((m = full.match(/COLORS?\s+([A-Z][A-Z0-9 ()\/&.,\-]{2,40})/))) H.colors = norm(m[1]);
    if ((m = full.match(/PRODUCT\s+([A-Z][A-Z \/]{2,20})/))) H.product = norm(m[1]);
    return H;
  }

  /* ---------- التحقق وعلامات المراجعة ---------- */
  function validate(tables, warnings) {
    tables.forEach(function (t, ti) {
      var pushWarn = function (w) { if (ti === 0) warnings.push(w); };
      t.rows.forEach(function (row) {
        row.flags = {};
        var sum = 0, has = 0;
        t.sizes.forEach(function (s) {
          var cell = row.values[s];
          if (cell && cell.v != null) { sum += cell.v; has++; }
          if (cell && cell.conf != null && cell.conf < 0.82) row.flags[s] = 'قراءة مش مؤكدة';
        });
        var tot = row.values.TOTAL;
        if (has && tot && tot.v != null && Math.abs(sum - tot.v) > 0.5) {
          row.flags.TOTAL = 'المجموع مش مطابق (' + fmt(sum) + ')';
          t.sizes.forEach(function (s2) { if (row.values[s2] && row.values[s2].v != null) row.flags[s2] = 'راجع الرقم'; });
          pushWarn('صف «' + (row.color || row.label) + '»: مجموع المقاسات ' + fmt(sum) + ' لكن خانة الإجمالي ' + fmt(tot.v));
        }
        if (!has) row.flags._row = 'مفيش أرقام';
        if (!row.color && !row.label) row.flags._row = 'الصف من غير اسم';
        if (!t.sizes.length) pushWarn('مفيش صف مقاسات واضح');
      });
      // مراجعة إجمالي الجدول مقابل مجموع الصفوف
      if (t.grand && t.grand.values && t.grand.values.TOTAL && t.grand.values.TOTAL.v != null) {
        var sumAll = t.rows.reduce(function (a, r) {
          var s2 = 0;
          t.sizes.forEach(function (k) { if (r.values[k] && r.values[k].v != null) s2 += r.values[k].v; });
          return a + s2;
        }, 0);
        if (sumAll > 0 && Math.abs(sumAll - t.grand.values.TOTAL.v) > 0.5) {
          pushWarn('الإجمالي العام (' + fmt(t.grand.values.TOTAL.v) + ') مش مطابق لمجموع الصفوف (' + fmt(sumAll) + ')');
        }
      }
    });
  }

  function fmt(n) {
    if (n == null) return '—';
    return (Math.round(n * 100) / 100).toLocaleString('en-US');
  }

  /* ---------- الواجهة ---------- */
  function parse(cells, opts) {
    opts = opts || {};
    var lines = buildLines(cells);
    var header = extractHeader(lines);
    var tables = extractTables(lines);
    var materials = extractMaterials(lines);
    var warnings = [];
    if (!tables.length) {
      var g = guessTable(lines);
      if (g) {
        tables = [g];
        warnings.push('عنوان المقاسات مش واضح في الورقة، فجمعت الأرقام في أعمدة وسمّيتها بالتخمين — راجع المقاسات في الجدول');
      }
    }
    if (!tables.length) warnings.push('مقدرتش ألاقي جدول مقاسات × كمية واضح — راجع البيانات بإيدك');
    validate(tables, warnings);

    // ترتيب الجداول: جدول الأوردر الأول، وبعده الأكبر
    tables.sort(function (a, b) {
      var rank = function (t) { return /ORDER\s*QTY|DESIGN/i.test(t.title || '') ? 0 : 1; };
      return rank(a) - rank(b) || b.rows.length - a.rows.length;
    });

    var best = tables[0] || null;
    return {
      header: header,
      tables: tables,
      table: best,
      materials: materials,
      warnings: warnings,
      stats: {
        lines: lines.length,
        cells: (cells || []).length,
        tables: tables.length,
        lowConfCells: (cells || []).filter(function (c) { return c.conf != null && c.conf < 0.82; }).length
      }
    };
  }

  root.Parser = {
    parse: parse,
    parseNum: parseNum,
    buildLines: buildLines,
    norm: norm,
    fmt: fmt,
    SIZE_TOKENS: SIZE_TOKENS
  };
})(typeof window !== 'undefined' ? window : globalThis);
