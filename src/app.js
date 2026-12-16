(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var state = { preset: 'balanced', items: [], seq: 0, busy: false };

  // 安卓原生环境：用 Capacitor 插件把文件写入文档目录并调起系统分享
  var Cap = null;
  var isAndroid = false;
  if (typeof window.capacitorExports !== 'undefined') {
    Cap = window.capacitorExports.Capacitor || {};
    if (window.capacitorExports.registerPlugin) Cap.registerPlugin = window.capacitorExports.registerPlugin;
    try { isAndroid = !!(Cap.getPlatform && Cap.getPlatform() === 'android'); } catch (e) {}
  }

  function fmtSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }

  function outputName(name) {
    return name.replace(/\.pdf$/i, '') + '-compressed.pdf';
  }

  function setText(el, value) { el.textContent = value; }

  function makeCard(item) {
    var el = document.createElement('div');
    el.className = 'item';
    // 模板为静态字符串，文件名等用户数据一律用 textContent 写入（防 XSS）
    el.innerHTML =
      '<div class="item-top">' +
        '<span class="file-icon">📄</span>' +
        '<span class="fname"></span>' +
        '<span class="status"></span>' +
      '</div>' +
      '<div class="sizes"></div>' +
      '<div class="bar"><i></i></div>' +
      '<div class="err" hidden></div>';
    setText(el.querySelector('.fname'), item.file.name);
    return el;
  }

  function renderItem(item) {
    var el = item.el;
    var statusEl = el.querySelector('.status');
    var sizesEl = el.querySelector('.sizes');
    var errEl = el.querySelector('.err');
    var barEl = el.querySelector('.bar');
    var fill = barEl.firstElementChild;

    statusEl.className = 'status';
    errEl.hidden = true;
    sizesEl.textContent = '';
    barEl.style.display = '';

    function addSpan(cls, text) {
      var s = document.createElement('span');
      s.className = cls;
      setText(s, text);
      sizesEl.appendChild(s);
    }

    if (item.status === 'done') {
      statusEl.classList.add('done');
      setText(statusEl, '✓ 完成');
      addSpan('old', fmtSize(item.stats.originalBytes));
      addSpan('new', fmtSize(item.stats.outputBytes));
      var cut = Math.round((1 - item.stats.outputBytes / item.stats.originalBytes) * 100);
      if (cut > 0) addSpan('ratio', '↓ ' + cut + '%');
      var modeText = item.stats.mode === 'raster' ? '页面重建（文字转图片）' :
        (item.stats.mode === 'lossless' ? '保文字层' : item.stats.mode);
      addSpan('detail', modeText + ' · 图像 ' + item.stats.imagesReplaced + '/' + item.stats.imagesFound +
        ' 张 · 档位：' + (window.PDFCompressor.PRESETS[item.stats.preset] || {}).name);
      fill.style.width = '100%';
    } else if (item.status === 'error') {
      statusEl.classList.add('error');
      setText(statusEl, '失败');
      addSpan('detail', fmtSize(item.file.size));
      errEl.hidden = false;
      setText(errEl, item.error);
      barEl.style.display = 'none';
    } else {
      statusEl.classList.add('busy');
      setText(statusEl, item.status === 'compressing' ? '压缩中 ' + item.progress + '%' :
        (item.status === 'reading' ? '读取中' : '排队中'));
      addSpan('detail', fmtSize(item.file.size));
      fill.style.width = (item.status === 'compressing' ? item.progress : 0) + '%';
    }

    var oldBtn = el.querySelector('button');
    if (oldBtn) oldBtn.remove();
    var btn = document.createElement('button');
    btn.className = 'btn btn-primary';
    if (item.status === 'done') {
      setText(btn, '下载压缩版');
      btn.onclick = function () { download(item); };
    } else if (item.status === 'error') {
      setText(btn, '重试');
      btn.onclick = function () { processItem(item); };
    } else {
      return;
    }
    el.appendChild(btn);
  }

  function updateProgress(item) {
    var fill = item.el.querySelector('.bar > i');
    if (fill) fill.style.width = item.progress + '%';
    var statusEl = item.el.querySelector('.status');
    if (statusEl) setText(statusEl, '压缩中 ' + item.progress + '%');
  }

  function renderAll() {
    var queue = $('queue');
    queue.textContent = '';
    if (!state.items.length) {
      var empty = document.createElement('div');
      empty.className = 'empty';
      setText(empty, '还没有文件，先添加几个 PDF 试试');
      queue.appendChild(empty);
    } else {
      state.items.forEach(function (item) { queue.appendChild(item.el); });
    }
    var doneCount = state.items.filter(function (i) { return i.status === 'done'; }).length;
    setText($('count'), state.items.length ? '(' + state.items.length + ' 个，' + doneCount + ' 个完成)' : '');
    $('clearBtn').disabled = !state.items.length || state.busy;
    $('downloadAllBtn').disabled = !doneCount;
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result).split(',')[1]); };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  async function download(item) {
    if (!item.result) return;
    var blob = new Blob([item.result.data], { type: 'application/pdf' });
    var name = outputName(item.file.name);

    if (isAndroid && Cap.registerPlugin) {
      try {
        var FS = Cap.registerPlugin('Filesystem');
        var written = await FS.writeFile({ path: name, data: await blobToBase64(blob), directory: 'DOCUMENTS' });
        var Share = Cap.registerPlugin('Share');
        await Share.share({ title: '压缩后的 PDF', files: [written.uri] });
        return;
      } catch (err) {
        console.warn('原生保存失败，改用浏览器下载', err);
      }
    }

    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  async function processItem(item) {
    state.busy = true;
    item.status = 'reading';
    item.progress = 0;
    item.error = '';
    renderItem(item);
    renderAll();
    try {
      var buffer = await item.file.arrayBuffer();
      item.status = 'compressing';
      renderItem(item);
      var result = await window.PDFCompressor.compressPDF(
        buffer,
        { preset: state.preset, forceRaster: $('deepOpt').checked },
        function (p) {
          item.progress = p.total ? Math.min(100, Math.round(p.current / p.total * 100)) : 0;
          updateProgress(item);
        }
      );
      item.result = result;
      item.stats = result.stats;
      item.status = 'done';
    } catch (err) {
      item.status = 'error';
      item.error = err && err.message ? err.message : String(err);
    }
    renderItem(item);
    state.busy = false;
    renderAll();
  }

  async function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList).filter(function (f) {
      return /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
    });
    if (!files.length) return;
    var added = [];
    files.forEach(function (file) {
      var item = { id: ++state.seq, file: file, status: 'queued', progress: 0 };
      item.el = makeCard(item);
      state.items.push(item);
      added.push(item);
    });
    renderAll();
    for (var i = 0; i < added.length; i++) await processItem(added[i]);
  }

  // 事件绑定
  $('drop').addEventListener('click', function () { $('fileInput').click(); });
  $('addBtn').addEventListener('click', function () { $('fileInput').click(); });
  $('fileInput').addEventListener('change', function (e) {
    addFiles(e.target.files);
    e.target.value = '';
  });
  ['dragenter', 'dragover'].forEach(function (ev) {
    $('drop').addEventListener(ev, function (e) { e.preventDefault(); $('drop').classList.add('over'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    $('drop').addEventListener(ev, function (e) { e.preventDefault(); $('drop').classList.remove('over'); });
  });
  $('drop').addEventListener('drop', function (e) { addFiles(e.dataTransfer.files); });

  $('presets').addEventListener('click', function (e) {
    var btn = e.target.closest('.preset');
    if (!btn) return;
    state.preset = btn.dataset.preset;
    Array.prototype.forEach.call($('presets').children, function (b) {
      b.classList.toggle('active', b === btn);
    });
  });

  $('clearBtn').addEventListener('click', function () {
    if (state.busy) return;
    state.items = [];
    renderAll();
  });

  $('downloadAllBtn').addEventListener('click', function () {
    var done = state.items.filter(function (i) { return i.status === 'done'; });
    if (isAndroid) {
      alert('安卓端请逐个点击文件卡片中的「下载压缩版」保存并分享');
      return;
    }
    done.forEach(function (item, idx) {
      setTimeout(function () { download(item); }, idx * 180);
    });
  });

  function updateBadge() {
    var badge = $('offlineBadge');
    setText(badge, navigator.onLine ? '● 离线可用' : '● 当前离线，照常工作');
  }
  window.addEventListener('online', updateBadge);
  window.addEventListener('offline', updateBadge);
  updateBadge();

  if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) {
    navigator.serviceWorker.register('./sw.js').catch(function () { /* file:// 下跳过 */ });
  }

  renderAll();
})();
