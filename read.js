/* read.js — استخراج نص/خانات من PDF أو صورة.
   PDF: pdf.js (نص مباشر + إحداثيات). لو الـPDF ممسوح (مفيش طبقة نص) → OCR.
   صورة: Tesseract.js بـeng. */
(function (root) {
  'use strict';

  var CDN = {
    pdf: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js',
    pdfWorker: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js',
    tess: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
    tessWorker: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
    tessCore: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1',
    tessLang: 'https://tessdata.projectnaptha.com/4.0.0',
    xlsx: 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'
  };

  var loaded = {};
  function loadScript(url) {
    if (loaded[url]) return loaded[url];
    loaded[url] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = url; s.async = true;
      s.onload = function () { resolve(true); };
      s.onerror = function () { reject(new Error('مش قادر أحمّل مكتبة القراءة — اتأكد إن فيه نت أول مرة')); };
      document.head.appendChild(s);
    });
    return loaded[url];
  }

  function loadPdf() {
    return loadScript(CDN.pdf).then(function () {
      if (root.pdfjsLib && root.pdfjsLib.GlobalWorkerOptions) {
        root.pdfjsLib.GlobalWorkerOptions.workerSrc = CDN.pdfWorker;
      }
      return root.pdfjsLib;
    });
  }

  function loadXlsx() {
    return loadScript(CDN.xlsx).then(function () { return root.XLSX; });
  }

  var workerPromise = null;
  function getTessWorker(onProgress) {
    if (workerPromise) return workerPromise;
    workerPromise = loadScript(CDN.tess).then(function () {
      return root.Tesseract.createWorker('eng', 1, {
        workerPath: CDN.tessWorker,
        corePath: CDN.tessCore,
        langPath: CDN.tessLang,
        logger: function (m) {
          if (onProgress && m && m.status) onProgress(m);
        },
        errorHandler: function (e) { console.warn('tesseract', e); }
      });
    }).then(function (worker) {
      return worker.setParameters({ preserve_interword_spaces: '1' }).then(function () { return worker; });
    });
    return workerPromise;
  }

  /* ---------- PDF ---------- */
  function pdfToCells(arrayBuffer, onProgress) {
    return loadPdf().then(function (pdfjsLib) {
      var task = pdfjsLib.getDocument({ data: arrayBuffer, useSystemFonts: true });
      return task.promise.then(function (pdf) {
        var pages = Math.min(pdf.numPages, 6);
        var allCells = [];
        var totalChars = 0;
        var chain = Promise.resolve();
        var pageHeights = [];
        for (var p = 1; p <= pages; p++) {
          (function (pNum) {
            chain = chain.then(function () {
              return pdf.getPage(pNum).then(function (page) {
                var vp = page.getViewport({ scale: 1 });
                pageHeights.push(vp.height);
                return page.getTextContent().then(function (tc) {
                  var offsetY = 0;
                  for (var k = 0; k < pageHeights.length - 1; k++) offsetY += pageHeights[k] + 12;
                  tc.items.forEach(function (it) {
                    var str = it.str;
                    if (!str || !str.trim()) return;
                    totalChars += str.trim().length;
                    var tr = it.transform || [1, 0, 0, 1, 0, 0];
                    var h = it.height || Math.abs(tr[3]) || 10;
                    var x = tr[4];
                    var yTop = offsetY + (vp.height - tr[5] - h);
                    allCells.push({
                      t: str,
                      x: x,
                      y: yTop,
                      w: it.width || (str.length * h * 0.5),
                      h: h,
                      conf: 1
                    });
                  });
                  if (onProgress) onProgress(Math.round((pNum / pages) * 100));
                });
              });
            });
          })(p);
        }
        return chain.then(function () {
          return { cells: allCells, chars: totalChars, numPages: pdf.numPages, needsOcr: totalChars < 40 * Math.min(pdf.numPages, 2) };
        });
      });
    });
  }

  /* ---------- صورة ---------- */
  function fileToImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { resolve({ img: img, url: url }); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('مش قادر أفتح الصورة')); };
      img.src = url;
    });
  }

  /* تحضير الصورة للـOCR: تكبير لدقة عالية + تدرج رمادي + تباين + ثنائية (Otsu) */
  function preprocess(img, targetWidth) {
    var natW = img.width || 1000;
    var target = targetWidth || 3000;
    var scale = target / natW;
    if (scale < 1.6) scale = 1.6;
    if (scale > 4) scale = 4;
    var w = Math.round(natW * scale);
    var h = Math.round((img.height || 1000) * scale);
    var maxPix = 10000000;
    if (w * h > maxPix) {
      var k = Math.sqrt(maxPix / (w * h));
      w = Math.round(w * k); h = Math.round(h * k);
    }
    var canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    var data = ctx.getImageData(0, 0, w, h);
    var d = data.data;
    var n = d.length / 4;
    var gray = new Uint8ClampedArray(n);
    var hist = new Uint32Array(256);
    var min = 255, max = 0;
    for (var i = 0, j = 0; i < d.length; i += 4, j++) {
      var g = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      gray[j] = g;
      if (g < min) min = g;
      if (g > max) max = g;
    }
    var range = Math.max(1, max - min);
    for (var m = 0; m < n; m++) {
      var v = (gray[m] - min) * (255 / range);
      v = v < 0 ? 0 : (v > 255 ? 255 : v);
      gray[m] = v;
      hist[v | 0]++;
    }
    var total = n, sum = 0;
    for (var t = 0; t < 256; t++) sum += t * hist[t];
    var sumB = 0, wB = 0, maxVar = -1, thr = 128;
    for (var t2 = 0; t2 < 256; t2++) {
      wB += hist[t2];
      if (!wB) continue;
      var wF = total - wB;
      if (!wF) break;
      sumB += t2 * hist[t2];
      var mB = sumB / wB, mF = (sum - sumB) / wF;
      var between = wB * wF * (mB - mF) * (mB - mF);
      if (between > maxVar) { maxVar = between; thr = t2; }
    }
    // تفتيح الخلفية وتغميق النص مع الحفاظ على الحروف الرمادية
    for (var p2 = 0, k2 = 0; k2 < n; k2++, p2 += 4) {
      var gv = gray[k2];
      var out = gv > 200 ? 255 : (gv < 85 ? 0 : gv);
      d[p2] = d[p2 + 1] = d[p2 + 2] = out;
      d[p2 + 3] = 255;
    }
    ctx.putImageData(data, 0, 0);
    return canvas;
  }

  function canvasToBlob(canvas) {
    return new Promise(function (resolve) { canvas.toBlob(resolve, 'image/png'); });
  }

  function ocrCells(imageLike, onProgress) {
    return getTessWorker(onProgress).then(function (worker) {
      return worker.recognize(imageLike, {}, { text: true, blocks: true, hocr: false, tsv: false }).then(function (res) {
        var data = res.data || {};
        var cells = [];
        function push(w) {
          if (!w || !w.text || !String(w.text).trim()) return;
          var b = w.bbox || {};
          cells.push({
            t: w.text,
            x: b.x0 || 0,
            y: b.y0 || 0,
            w: (b.x1 - b.x0) || String(w.text).length * 8,
            h: (b.y1 - b.y0) || 12,
            conf: (w.confidence == null ? 80 : w.confidence) / 100
          });
        }
        if (Array.isArray(data.words)) {
          data.words.forEach(push);
        } else if (Array.isArray(data.blocks)) {
          data.blocks.forEach(function (b) {
            (b.paragraphs || []).forEach(function (p) {
              (p.lines || []).forEach(function (l) { (l.words || []).forEach(push); });
            });
          });
        } else if (Array.isArray(data.lines)) {
          data.lines.forEach(function (l) { (l.words || []).forEach(push); });
        }
        return { cells: cells, text: data.text || '', confidence: data.confidence || 0 };
      });
    });
  }

  /* ---------- الواجهة ---------- */
  async function extract(file, onStage) {
    var name = (file.name || '').toLowerCase();
    var isPdf = file.type === 'application/pdf' || /\.pdf$/.test(name);

    if (isPdf) {
      onStage && onStage('بيقرا الـPDF…', 5);
      var buf = await file.arrayBuffer();
      var res = await pdfToCells(buf, function (p) { onStage && onStage('بيقرا صفحات الـPDF…', p); });
      if (!res.needsOcr && res.cells.length > 8) {
        return { source: 'pdf', cells: res.cells, text: res.cells.map(function (c) { return c.t; }).join(' '), confidence: 1 };
      }
      // PDF ممسوح → نحوّله صورة ونعمل OCR
      onStage && onStage('الـPDF ده صورة ممسوحة — بحوّله وأقراه بـOCR…', 10);
      var imgs = await pdfToCanvasImage(buf);
      var out = await ocrCells(imgs[0], function (m) {
        if (m.status === 'recognizing text') onStage && onStage('بيقرا الصورة…', Math.round(m.progress * 100));
      });
      return { source: 'pdf-ocr', cells: out.cells, text: out.text, confidence: out.confidence };
    }

    onStage && onStage('بحضّر الصورة…', 5);
    var f = await fileToImage(file);
    var canvas = preprocess(f.img, 2400);
    URL.revokeObjectURL(f.url);
    var blob = await canvasToBlob(canvas);
    onStage && onStage('بيحمّل محرك القراءة (أول مرة بس)…', 10);
    var o = await ocrCells(blob, function (m) {
      if (m.status === 'recognizing text') onStage && onStage('بيقرا الورقة…', Math.round(m.progress * 100));
      else if (m.status && /loading|initializ/i.test(m.status)) onStage && onStage('بيجهّز محرك القراءة…', 15);
    });
    return { source: 'image', cells: o.cells, text: o.text, confidence: o.confidence };
  }

  function pdfToCanvasImage(buf) {
    return loadPdf().then(function (pdfjsLib) {
      return pdfjsLib.getDocument({ data: buf }).promise.then(function (pdf) {
        var pages = Math.min(pdf.numPages, 2);
        var chain = Promise.resolve();
        var canvases = [];
        for (var i = 1; i <= pages; i++) {
          (function (n) {
            chain = chain.then(function () {
              return pdf.getPage(n).then(function (page) {
                var vp = page.getViewport({ scale: 3 });
                var c = document.createElement('canvas');
                c.width = vp.width; c.height = vp.height;
                var ctx = c.getContext('2d');
                ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
                return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () { canvases.push(c); });
              });
            });
          })(i);
        }
        return chain.then(function () { return canvases; });
      });
    });
  }

  root.Reader = { extract: extract, loadXlsx: loadXlsx, CDN: CDN };
})(typeof window !== 'undefined' ? window : globalThis);
