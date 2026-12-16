/**
 * PDF 本地压缩引擎（v2）
 * 依赖：vendor/pdf-lib.min.js（全局 PDFLib），vendor/pdf.min.js + pdf.worker.min.js（可选，页面渲染兜底）
 *
 * 三条路径：
 *  1. DCTDecode(JPEG) 图像 -> Canvas 重采样重编码（保文字层）
 *  2. FlateDecode 原始像素图像 -> 解码 -> Canvas 重编码（保文字层）
 *  3. 上述收益不足时 -> pdf.js 渲染页面为 JPEG 重建（覆盖 JPX/CCITT/纯矢量，文字层转图片）
 */
(function (global) {
  'use strict';

  var PDFLib = global.PDFLib;
  if (!PDFLib) throw new Error('pdf-lib 未加载，请检查 vendor/pdf-lib.min.js');

  var PDFDocument = PDFLib.PDFDocument;
  var PDFName = PDFLib.PDFName;
  var PDFArray = PDFLib.PDFArray;
  var PDFRawStream = PDFLib.PDFRawStream;
  var PDFRef = PDFLib.PDFRef;
  var decodePDFRawStream = PDFLib.decodePDFRawStream;

  // pdf.js worker 全局初始化（在 getDocument 前设置）
  if (global.pdfjsLib && global.pdfjsLib.GlobalWorkerOptions) {
    global.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  }

  /** 压缩档位 */
  var PRESETS = Object.freeze({
    light: { id: 'light', name: '保持清晰', maxDimension: 3000, quality: 0.86, minPixels: 200000, minGain: 0.90 },
    balanced: { id: 'balanced', name: '智能均衡', maxDimension: 2100, quality: 0.74, minPixels: 100000, minGain: 0.88 },
    strong: { id: 'strong', name: '极限压缩', maxDimension: 1400, quality: 0.58, minPixels: 40000, minGain: 0.85 }
  });

  function nameOf(obj) {
    return obj && typeof obj.asString === 'function' ? obj.asString().replace(/^\//, '') : null;
  }

  function filterNames(dict) {
    var f = dict.lookup(PDFName.of('Filter'));
    if (!f) return [];
    if (typeof f.asString === 'function') return [nameOf(f)];
    if (f instanceof PDFArray) {
      var out = [];
      for (var i = 0; i < f.size(); i++) out.push(nameOf(f.lookup(i, PDFName)));
      return out;
    }
    return [];
  }

  function nextTick() { return new Promise(function (r) { setTimeout(r, 0); }); }

  function decodeBitmap(blob) {
    if (typeof global.createImageBitmap === 'function') {
      return global.createImageBitmap(blob).catch(function () { return decodeViaImage(blob); });
    }
    return decodeViaImage(blob);
  }

  function decodeViaImage(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function (e) { URL.revokeObjectURL(url); reject(e); };
      img.src = url;
    });
  }

  function encodeJpeg(canvas, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob) return reject(new Error('JPEG 编码失败'));
        blob.arrayBuffer().then(function (buf) { resolve(new Uint8Array(buf)); }, reject);
      }, 'image/jpeg', quality);
    });
  }

  function makeCanvas(w, h) {
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, w); canvas.height = Math.max(1, h);
    return canvas;
  }

  function scaleSize(w, h, maxDim) {
    var longest = Math.max(w, h);
    if (longest <= maxDim) return { w: w, h: h };
    var s = maxDim / longest;
    return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
  }

  // ---------- FlateDecode 原始像素解码 ----------

  function paethPredictor(a, b, c) {
    var p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
  }

  function undoPngPredictor(data, rowBytes, bpp) {
    if (!rowBytes || !data.length) return data;
    var rows = Math.floor(data.length / (rowBytes + 1));
    if (rows * (rowBytes + 1) !== data.length) return data;
    var out = new Uint8Array(rows * rowBytes);
    var prev = new Uint8Array(rowBytes);
    for (var r = 0; r < rows; r++) {
      var filter = data[r * (rowBytes + 1)];
      var src = r * (rowBytes + 1) + 1;
      var dst = r * rowBytes;
      for (var x = 0; x < rowBytes; x++) {
        var raw = data[src + x];
        var left = x >= bpp ? out[dst + x - bpp] : 0;
        var up = prev[x];
        var upLeft = x >= bpp ? prev[x - bpp] : 0;
        var val;
        switch (filter) {
          case 0: val = raw; break;
          case 1: val = raw + left; break;
          case 2: val = raw + up; break;
          case 3: val = raw + ((left + up) >> 1); break;
          case 4: val = raw + paethPredictor(left, up, upLeft); break;
          default: val = raw;
        }
        out[dst + x] = val & 255;
      }
      prev = out.subarray(dst, dst + rowBytes);
    }
    return out;
  }

  function paramNumber(ctx, parms, key, fallback) {
    if (!parms) return fallback;
    var d = parms;
    if (parms instanceof PDFRef) d = ctx.lookup(parms);
    if (parms instanceof PDFArray) d = ctx.lookup(parms, 0);
    if (!d || typeof d.lookup !== 'function') return fallback;
    var v = d.lookup(PDFName.of(key));
    return v && typeof v.asNumber === 'function' ? v.asNumber() : fallback;
  }

  /** 把 FlateDecode 图像字节解码为 canvas；不支持的色彩空间返回 null */
  function decodeFlateToCanvas(ctx, contents, dict, width, height, maxDim) {
    var bpc = dict.lookup(PDFName.of('BitsPerComponent'));
    bpc = bpc && typeof bpc.asNumber === 'function' ? bpc.asNumber() : 8;
    if (bpc !== 8) return null; // 1/2/4/16bit 场景较少，交给页面渲染兜底

    var cs = dict.lookup(PDFName.of('ColorSpace'));
    var colors = 3;
    if (cs instanceof PDFName) {
      var n = nameOf(cs);
      if (n === 'DeviceGray') colors = 1;
      else if (n === 'DeviceRGB') colors = 3;
      else if (n === 'DeviceCMYK') colors = 4;
      else return null;
    } else if (cs instanceof PDFArray) {
      var first = nameOf(cs.lookup(0, PDFName));
      if (first === 'Indexed') return null; // 索引色交给渲染兜底
      if (first === 'DeviceN' || first === 'Separation') return null;
      return null;
    } else return null;

    var parms = dict.lookup(PDFName.of('DecodeParms'));
    var predictor = paramNumber(ctx, parms, 'Predictor', 1);
    var decoded = decodePDFRawStream({ dict: dict, contents: contents }).getBytes();

    if (predictor >= 10) {
      var cols = paramNumber(ctx, parms, 'Columns', width);
      var comps = paramNumber(ctx, parms, 'Colors', colors);
      var rowBytes = Math.ceil(cols * comps * bpc / 8);
      decoded = undoPngPredictor(decoded, rowBytes, Math.max(1, Math.ceil(comps * bpc / 8)));
    }

    var need = width * height * colors;
    if (decoded.length < need) return null;

    var size = scaleSize(width, height, maxDim);
    var srcCanvas = makeCanvas(width, height);
    var sctx = srcCanvas.getContext('2d');
    if (!sctx) return null;
    var imageData = sctx.createImageData(width, height);
    var out = imageData.data;
    var p = 0;
    for (var i = 0; i < width * height; i++) {
      if (colors === 1) {
        var g = decoded[p++];
        out[i * 4] = g; out[i * 4 + 1] = g; out[i * 4 + 2] = g;
      } else if (colors === 3) {
        out[i * 4] = decoded[p++]; out[i * 4 + 1] = decoded[p++]; out[i * 4 + 2] = decoded[p++];
      } else {
        var c = decoded[p++], m = decoded[p++], y = decoded[p++], k = decoded[p++];
        out[i * 4] = 255 * (1 - c / 255) * (1 - k / 255);
        out[i * 4 + 1] = 255 * (1 - m / 255) * (1 - k / 255);
        out[i * 4 + 2] = 255 * (1 - y / 255) * (1 - k / 255);
      }
      out[i * 4 + 3] = 255;
    }
    sctx.putImageData(imageData, 0, 0);

    var target = makeCanvas(size.w, size.h);
    var tctx = target.getContext('2d', { alpha: false });
    tctx.fillStyle = '#fff'; tctx.fillRect(0, 0, size.w, size.h);
    if ('imageSmoothingQuality' in tctx) tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(srcCanvas, 0, 0, size.w, size.h);
    return target;
  }

  // ---------- 路径 1+2：图像替换（保文字层） ----------

  function collectImages(ctx) {
    var list = [];
    ctx.enumerateIndirectObjects().forEach(function (entry) {
      var ref = entry[0], obj = entry[1];
      if (!(obj instanceof PDFRawStream)) return;
      var dict = obj.dict;
      if (nameOf(dict.lookup(PDFName.of('Subtype'))) !== 'Image') return;
      var w = dict.lookup(PDFName.of('Width')), h = dict.lookup(PDFName.of('Height'));
      if (!w || !h || typeof w.asNumber !== 'function' || typeof h.asNumber !== 'function') return;
      var filters = filterNames(dict);
      var kind = null;
      if (filters.indexOf('DCTDecode') >= 0) kind = 'jpeg';
      else if (filters.indexOf('FlateDecode') >= 0 && filters.indexOf('JPXDecode') < 0) kind = 'flate';
      if (!kind) return;
      list.push({ ref: ref, stream: obj, dict: dict, width: w.asNumber(), height: h.asNumber(), kind: kind, filters: filters });
    });
    return list;
  }

  async function replaceImages(pdfDoc, preset, onProgress) {
    var ctx = pdfDoc.context;
    var candidates = collectImages(ctx);
    var changed = 0, skipped = 0, failed = 0;
    replaceImages.lastError = [];

    for (var i = 0; i < candidates.length; i++) {
      var item = candidates[i];
      if (onProgress) onProgress({ phase: 'image', current: i + 1, total: candidates.length });
      try {
        var original = item.stream.getContents();
        if (!original || original.length < 512 || item.width * item.height < preset.minPixels) { skipped++; continue; }

        var canvas = null;
        if (item.kind === 'jpeg') {
          var bitmap = await decodeBitmap(new Blob([original], { type: 'image/jpeg' }));
          var size = scaleSize(item.width, item.height, preset.maxDimension);
          canvas = makeCanvas(size.w, size.h);
          var c = canvas.getContext('2d', { alpha: false });
          c.fillStyle = '#fff'; c.fillRect(0, 0, size.w, size.h);
          if ('imageSmoothingQuality' in c) c.imageSmoothingQuality = 'high';
          c.drawImage(bitmap, 0, 0, size.w, size.h);
          if (typeof bitmap.close === 'function') bitmap.close();
        } else {
          canvas = decodeFlateToCanvas(ctx, original, item.dict, item.width, item.height, preset.maxDimension);
          if (!canvas) { skipped++; continue; }
        }

        var encoded = await encodeJpeg(canvas, preset.quality);
        if (encoded.length >= original.length * preset.minGain) { skipped++; continue; }

        var newDict = ctx.obj({
          Type: 'XObject', Subtype: 'Image',
          Width: canvas.width, Height: canvas.height,
          ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode'
        });
        var smask = item.dict.lookup(PDFName.of('SMask'));
        if (smask) newDict.set(PDFName.of('SMask'), smask);
        ctx.assign(item.ref, PDFRawStream.of(newDict, encoded));
        changed++;
        if (i % 3 === 0) await nextTick();
      } catch (err) {
        failed++;
        if (replaceImages.lastError === undefined) replaceImages.lastError = [];
        replaceImages.lastError.push((item.kind || '?') + ': ' + (err && err.message ? err.message : err));
      }
    }
    return { imagesFound: candidates.length, imagesReplaced: changed, imagesSkipped: skipped, imagesFailed: failed, errors: replaceImages.lastError || [] };
  }

  // ---------- 路径 3：页面渲染重建（覆盖所有类型） ----------

  function rasterizePages(sourceBytes, preset, onProgress) {
    return new Promise(async function (resolve, reject) {
      var pdfjs = global.pdfjsLib;
      if (!pdfjs) return reject(new Error('pdf.js 未加载'));
      try {
        if (pdfjs.GlobalWorkerOptions) {
          pdfjs.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
        }
        var task = pdfjs.getDocument({
          data: sourceBytes.slice(0),
          disableFontFace: true,
          useSystemFonts: false,
          isEvalSupported: false
        });
        var pdf = await task.promise;
        var outDoc = await PDFDocument.create();
        for (var i = 1; i <= pdf.numPages; i++) {
          if (onProgress) onProgress({ phase: 'raster', current: i, total: pdf.numPages });
          var page = await pdf.getPage(i);
          var baseViewport = page.getViewport({ scale: 1 });
          var longest = Math.max(baseViewport.width, baseViewport.height);
          var scale = Math.min(2, preset.maxDimension / longest);
          var viewport = page.getViewport({ scale: scale });
          var canvas = makeCanvas(Math.round(viewport.width), Math.round(viewport.height));
          var ctx2d = canvas.getContext('2d', { alpha: false });
          ctx2d.fillStyle = '#fff'; ctx2d.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx2d, viewport: viewport }).promise;
          var jpg = await encodeJpeg(canvas, preset.quality);
          var newPage = outDoc.addPage([baseViewport.width, baseViewport.height]);
          var img = await outDoc.embedJpg(jpg);
          newPage.drawImage(img, { x: 0, y: 0, width: baseViewport.width, height: baseViewport.height });
          page.cleanup();
          if (i % 2 === 0) await nextTick();
        }
        await task.destroy();
        var output = await outDoc.save({ useObjectStreams: true });
        resolve(output);
      } catch (err) { reject(err); }
    });
  }

  // ---------- 主入口 ----------

  async function compressPDF(input, options, onProgress) {
    options = options || {};
    var preset = PRESETS[options.preset] || PRESETS.balanced;
    var sourceBytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    var allowRaster = options.allowRaster !== false;

    var pdfDoc;
    try { pdfDoc = await PDFDocument.load(sourceBytes); }
    catch (err) { throw new Error('无法解析该 PDF（可能已加密或文件损坏）：' + (err && err.message ? err.message : err)); }

    var imgStats = await replaceImages(pdfDoc, preset, onProgress);
    var lossless = await pdfDoc.save({ useObjectStreams: true });
    var stats = {
      preset: preset.id,
      mode: 'lossless',
      imagesFound: imgStats.imagesFound,
      imagesReplaced: imgStats.imagesReplaced,
      imagesSkipped: imgStats.imagesSkipped,
      imagesFailed: imgStats.imagesFailed,
      imageErrors: imgStats.errors,
      originalBytes: sourceBytes.length,
      outputBytes: lossless.length
    };

    var gain = 1 - lossless.length / sourceBytes.length;
    var result = lossless;
    var forceRaster = options.forceRaster === true; // 极限压缩档位可强制转图片

    // 图片型文档：DCT/Flate 已能压；原生 PDF / JPX / CCITT：保文字层路径收益不足时用渲染兜底
    if (allowRaster && global.pdfjsLib && (forceRaster || (gain < 0.12 && sourceBytes.length > 80 * 1024))) {
      try {
        var rasterBytes = await rasterizePages(sourceBytes, preset, onProgress);
        if (rasterBytes.length < lossless.length * (forceRaster ? 1.0 : 0.92)) {
          result = rasterBytes;
          stats.mode = 'raster';
          stats.outputBytes = rasterBytes.length;
          stats.textLayerPreserved = false;
        } else {
          stats.textLayerPreserved = true;
        }
      } catch (err) {
        stats.rasterError = err && err.message ? err.message : String(err);
        stats.textLayerPreserved = true;
      }
    } else {
      stats.textLayerPreserved = true;
    }

    return { data: result, stats: stats };
  }

  global.PDFCompressor = { compressPDF: compressPDF, PRESETS: PRESETS };
})(typeof window !== 'undefined' ? window : globalThis);
