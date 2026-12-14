/*
 * app.js — 声轨 iOS 前端交互层
 * 与 native-shim.js 暴露的 window.Native 桥接配套。
 * 负责：搜索结果、播放页、收藏/历史、歌单、主题、歌词、选项面板。
 */
'use strict';

(function () {
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };

  var LS = {
    fav: 'soundtrack.favorites.v1',
    his: 'soundtrack.history.v1',
    playlist: 'soundtrack.playlists.v1',
    theme: 'soundtrack.theme.v1',
    mode: 'soundtrack.mode.v1',
    speed: 'soundtrack.speed.v1'
  };

  var THEMES = [
    { id: 'ocean', name: '深海', color: '#3d7bff' },
    { id: 'violet', name: '星紫', color: '#8b5cf6' },
    { id: 'rose', name: '暮玫', color: '#f43f7e' },
    { id: 'amber', name: '琥珀', color: '#f59e0b' },
    { id: 'mint', name: '薄荷', color: '#10b981' }
  ];

  var SPEEDS = [0.75, 1, 1.25, 1.5, 2];
  var TIMERS = [0, 10, 20, 30, 45, 60];
  var MODES = ['顺序', '随机', '单曲'];

  function load(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; }
    catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }

  var favorites = load(LS.fav, []);
  var history = load(LS.his, []);
  var playlists = load(LS.playlist, []);
  var themeId = load(LS.theme, 'ocean');
  var playMode = load(LS.mode, 0);
  var speed = load(LS.speed, 1);

  var results = [];
  var currentTrack = null;
  var nowPlaying = { playing: false, position: 0, duration: 0, title: '', artist: '', cover: '' };
  var lyricLines = [];
  var lyricActive = -1;
  var currentLyricKey = '';
  var activePlaylistId = null;
  var sourceCandidates = [];
  var seeking = false;
  var toastTimer = null;

  /* ---------------- 工具 ---------------- */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtTime(ms) {
    ms = Math.max(0, Math.round((ms || 0) / 1000));
    var m = Math.floor(ms / 60), s = ms % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function keyOf(t) {
    return t && (t.hash || ((t.title || '') + '|' + (t.artist || '')));
  }
  function sameTrack(a, b) { return !!a && !!b && keyOf(a) === keyOf(b); }
  function slim(t) {
    return {
      hash: t.hash || '', hq: t.hq || '', title: t.title || '未知曲目',
      artist: t.artist || '', album: t.album || '', cover: t.cover || '',
      duration: t.duration || 0, source: t.source || ''
    };
  }
  function toast(msg) {
    var el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2400);
  }
  function setTheme(id) {
    var t = THEMES.filter(function (x) { return x.id === id; })[0] || THEMES[0];
    themeId = t.id;
    document.documentElement.setAttribute('data-theme', t.id);
    document.documentElement.style.setProperty('--accent', t.color);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', '#07090D');
    save(LS.theme, t.id);
    renderThemes();
  }

  /* ---------------- 页面与面板 ---------------- */

  function switchTab(name) {
    $$('.tabbar button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-tab') === name);
    });
    $$('.page').forEach(function (p) { p.classList.toggle('on', p.id === 'pg-' + name); });
    $('#scroll').scrollTop = 0;
  }

  function openSheet(id) {
    $$('.sheet-mask').forEach(function (m) { m.classList.remove('on'); });
    $$('.sheet').forEach(function (s) { s.classList.remove('on'); });
    var sheet = $(id), mask = $(id + 'Mask');
    if (sheet) sheet.classList.add('on');
    if (mask) mask.classList.add('on');
  }
  function closeSheets() {
    $$('.sheet-mask').forEach(function (m) { m.classList.remove('on'); });
    $$('.sheet').forEach(function (s) { s.classList.remove('on'); });
  }

  function openPlayer() {
    $('#player').classList.add('on');
    renderLyrics();
  }
  function closePlayer() { $('#player').classList.remove('on'); }

  /* ---------------- 列表渲染 ---------------- */

  function trackRow(t, opts) {
    opts = opts || {};
    var src = ({ migu: '咪咕', kugou: '酷狗', qq: 'QQ', soda: '汽水' })[t.source] || '音源';
    var idx = opts.index == null ? -1 : opts.index;
    var fav = isFav(t);
    return '<div class="row" data-idx="' + idx + '" data-key="' + esc(keyOf(t)) + '">' +
      (idx >= 0 ? '<span class="row-n">' + (idx + 1) + '</span>' : '') +
      '<div class="row-main"><div class="row-name">' + esc(t.title) + '</div>' +
      '<div class="row-artist">' + esc(t.artist || '未知歌手') + ' · ' + src + '</div></div>' +
      '<button class="row-fav' + (fav ? ' on' : '') + '" data-fav="' + esc(keyOf(t)) + '" aria-label="收藏">' +
      '<svg viewBox="0 0 24 24"><path d="M12 20.3l-1.5-1.4C5.4 14.2 2 11.1 2 7.3 2 4.4 4.3 2 7.3 2c1.7 0 3.3.8 4.7 2.2C13.4 2.8 15 2 16.7 2 19.7 2 22 4.4 22 7.3c0 3.8-3.4 6.9-8.5 11.6L12 20.3z"/></svg></button>' +
      '</div>';
  }

  function isFav(t) {
    var k = keyOf(t);
    return favorites.some(function (f) { return keyOf(f) === k; });
  }
  function toggleFav(t) {
    if (!t) return;
    var k = keyOf(t), i = -1;
    favorites.forEach(function (f, n) { if (keyOf(f) === k) i = n; });
    if (i >= 0) { favorites.splice(i, 1); toast('已取消收藏'); }
    else { favorites.unshift(slim(t)); toast('已收藏'); }
    save(LS.fav, favorites);
    refreshAllLists();
    updateStats();
  }

  function renderResults() {
    var box = $('#resList');
    if (!results.length) {
      box.innerHTML = '';
      $('#resEmpty').classList.remove('hide');
      return;
    }
    $('#resEmpty').classList.add('hide');
    box.innerHTML = results.map(function (t, i) { return trackRow(t, { index: i }); }).join('');
  }

  function renderFavorites() {
    $('#favList').innerHTML = favorites.map(function (t, i) { return trackRow(t, { index: i }); }).join('');
    $('#favEmpty').classList.toggle('hide', favorites.length > 0);
    $('#favCount').textContent = favorites.length + ' 首';
  }

  function renderHistory() {
    $('#hisList').innerHTML = history.slice(0, 100).map(function (t, i) { return trackRow(t, { index: i }); }).join('');
    $('#hisEmpty').classList.toggle('hide', history.length > 0);
    $('#hisCount').textContent = history.length + ' 首';
  }

  function pushHistory(t) {
    if (!t) return;
    var k = keyOf(t);
    history = history.filter(function (h) { return keyOf(h) !== k; });
    history.unshift(slim(t));
    if (history.length > 300) history = history.slice(0, 300);
    save(LS.his, history);
    renderHistory();
    updateStats();
  }

  function updateStats() {
    $('#statFav').textContent = favorites.length;
    $('#statHis').textContent = history.length;
  }

  function renderThemes() {
    $('#themes').innerHTML = THEMES.map(function (t) {
      return '<button class="theme-chip' + (t.id === themeId ? ' on' : '') + '" data-theme="' + t.id + '">' +
        '<span class="swatch" style="background:' + t.color + '"></span>' + t.name + '</button>';
    }).join('');
  }

  function renderPlaylists() {
    $('#plLib').innerHTML = playlists.map(function (p) {
      return '<div class="row pl-row" data-pl="' + esc(p.id) + '">' +
        '<div class="row-main"><div class="row-name">' + esc(p.name) + '</div>' +
        '<div class="row-artist">' + (p.tracks || []).length + ' 首</div></div></div>';
    }).join('');
    $('#plEmpty').classList.toggle('hide', playlists.length > 0);
    $('#plCount').textContent = playlists.length + ' 个';
  }

  function renderPlaylistDetail() {
    var pl = playlists.filter(function (p) { return p.id === activePlaylistId; })[0];
    if (!pl) return;
    $('#plTitle').textContent = pl.name;
    $('#plSub').textContent = (pl.tracks || []).length + ' 首';
    $('#plTracks').innerHTML = (pl.tracks || []).map(function (t, i) { return trackRow(t, { index: i }); }).join('');
  }

  function renderQueue() {
    var data;
    try { data = JSON.parse(Native.queueList()); } catch (e) { data = { index: -1, tracks: [] }; }
    var tracks = data.tracks || [];
    $('#queueList').innerHTML = tracks.map(function (t, i) {
      return '<div class="row q-row' + (i === data.index ? ' on' : '') + '" data-qi="' + i + '">' +
        '<span class="row-n">' + (i + 1) + '</span>' +
        '<div class="row-main"><div class="row-name">' + esc(t.title) + '</div>' +
        '<div class="row-artist">' + esc(t.artist || '') + '</div></div>' +
        '<button class="q-del" data-qdel="' + i + '">×</button></div>';
    }).join('');
    $('#queueEmpty').classList.toggle('hide', tracks.length > 0);
    $('#queueVal').textContent = tracks.length + ' 首';
  }

  function renderSources(list) {
    sourceCandidates = list || [];
    $('#sourceList').innerHTML = sourceCandidates.map(function (t, i) {
      var src = ({ migu: '咪咕', kugou: '酷狗', qq: 'QQ', soda: '汽水' })[t.source] || '音源';
      return '<div class="row" data-si="' + i + '"><div class="row-main">' +
        '<div class="row-name">' + esc(t.title) + '</div>' +
        '<div class="row-artist">' + esc(t.artist || '') + ' · ' + src + '</div></div></div>';
    }).join('');
    $('#sourceEmpty').classList.toggle('hide', sourceCandidates.length > 0);
  }

  function refreshAllLists() {
    renderResults();
    renderFavorites();
    renderHistory();
    renderPlaylists();
    if ($('#pg-pl').classList.contains('on')) renderPlaylistDetail();
  }

  /* ---------------- 播放 ---------------- */

  function playList(list, index) {
    if (!list || !list.length) return;
    try { Native.playQueue(JSON.stringify(list.map(slim)), index || 0); }
    catch (e) { toast('播放队列失败'); }
  }

  function applyState(s) {
    nowPlaying = s;
    var has = !!s.title;
    $('#mini').classList.toggle('hide', !has);
    $('#miniT').textContent = s.title || '未在播放';
    $('#miniS').textContent = s.artist || '搜一首歌开始';
    $('#mini').classList.toggle('playing', !!s.playing);

    $('#pTitle').textContent = s.title || '未在播放';
    $('#pArtist').textContent = s.artist || '搜一首歌开始';
    $('#pSrc').textContent = s.remote ? '在线音源' : '正在播放';
    var coverStyle = s.cover ? 'background-image:url(' + JSON.stringify(s.cover) + ')' : '';
    $('#pCover').style.cssText = coverStyle;
    $('#pBg').style.cssText = coverStyle;
    $('#pCoverTxt').style.display = s.cover ? 'none' : '';
    $('#pFav').classList.toggle('on', has && favorites.some(function (f) { return keyOf(f) === (s.hash || (s.title + '|' + s.artist)); }));

    $('#pCur').textContent = fmtTime(s.position);
    $('#pDur').textContent = fmtTime(s.duration);
    if (!seeking) $('#pSeek').value = s.duration ? Math.round(s.position / s.duration * 1000) : 0;
    $('#miniLine').style.width = (s.duration ? (s.position / s.duration * 100) : 0) + '%';
    $('#pToggle').classList.toggle('playing', !!s.playing);
    $('#miniToggle').classList.toggle('playing', !!s.playing);
    $('#speedVal').textContent = Number(s.speed || speed).toFixed(2).replace(/0$/, '') + '×';
    $('#modeVal').textContent = MODES[s.mode || 0];
    $('#timerVal').textContent = s.timer ? s.timer + ' 分' : '关闭';

    highlightLyric(s.position || 0);
  }

  /* ---------------- 歌词 ---------------- */

  function parseLyrics(text) {
    var out = [];
    if (!text) return out;
    var lines = String(text).split(/\r?\n/);
    var krcMode = /<\d+,\d+>/.test(text);

    lines.forEach(function (line) {
      if (krcMode) {
        var re = /<(\d+),(\d+)>([^<]*)/g, m, words = [], first = -1;
        while ((m = re.exec(line)) !== null) {
          if (first < 0) first = Number(m[1]);
          if (m[3]) words.push({ t: Number(m[1]), ch: m[3] });
        }
        if (words.length) out.push({ t: first, text: words.map(function (w) { return w.ch; }).join('') });
        return;
      }
      var matches = line.match(/\[(\d+):(\d+(?:\.\d+)?)\]/g);
      var body = line.replace(/\[(\d+):(\d+(?:\.\d+)?)\]/g, '').trim();
      if (!matches || !body) return;
      matches.forEach(function (tag) {
        var p = tag.match(/\[(\d+):(\d+(?:\.\d+)?)\]/);
        var t = Number(p[1]) * 60000 + Math.floor(Number(p[2]) * 1000);
        out.push({ t: t, text: body });
      });
    });
    out.sort(function (a, b) { return a.t - b.t; });
    return out;
  }

  function renderLyrics(text) {
    if (typeof text === 'string') {
      lyricLines = parseLyrics(text);
      lyricActive = -1;
    }
    var box = $('#lyricBox');
    if (!lyricLines.length) {
      box.innerHTML = '<div class="lyric-empty">暂无歌词</div>';
      return;
    }
    box.innerHTML = lyricLines.map(function (l, i) {
      return '<div class="lyric-line" data-li="' + i + '">' + esc(l.text) + '</div>';
    }).join('');
    highlightLyric(nowPlaying.position || 0);
  }

  function highlightLyric(pos) {
    if (!lyricLines.length) return;
    var idx = 0;
    for (var i = 0; i < lyricLines.length; i++) {
      if (lyricLines[i].t <= pos + 250) idx = i; else break;
    }
    if (idx === lyricActive) return;
    lyricActive = idx;
    $$('#lyricBox .lyric-line').forEach(function (el, i) {
      el.classList.toggle('on', i === idx);
    });
    var activeEl = $('#lyricBox .lyric-line[data-li="' + idx + '"]');
    if (activeEl && activeEl.scrollIntoView) {
      try { activeEl.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
    }
  }

  /* ---------------- 选项面板 ---------------- */

  function showOptions(kind) {
    var chips = [], title = '选项';
    if (kind === 'mode') {
      title = '播放模式';
      chips = MODES.map(function (name, i) {
        return { label: name, on: playMode === i, fn: function () {
          playMode = i; save(LS.mode, i); Native.setMode(i); $('#modeVal').textContent = name; toast('已切换为' + name);
        } };
      });
    } else if (kind === 'speed') {
      title = '播放倍速';
      chips = SPEEDS.map(function (v) {
        return { label: v.toFixed(2).replace(/0$/, '') + '×', on: speed === v, fn: function () {
          speed = v; save(LS.speed, v); Native.setSpeed(v); $('#speedVal').textContent = v + '×';
        } };
      });
    } else if (kind === 'timer') {
      title = '定时关闭';
      chips = TIMERS.map(function (m) {
        return { label: m ? m + ' 分' : '关闭', on: (nowPlaying.timer || 0) === m, fn: function () {
          Native.setTimer(m); $('#timerVal').textContent = m ? m + ' 分' : '关闭'; toast(m ? m + ' 分钟后停止' : '已关闭定时');
        } };
      });
    } else if (kind === 'eq') {
      title = '音效';
      chips = [{ label: '标准', on: true, fn: function () { toast('iOS 版暂不支持均衡器'); } }];
    } else {
      return;
    }
    $('#optTitle').textContent = title;
    $('#optChips').innerHTML = chips.map(function (c, i) {
      return '<button class="opt-chip' + (c.on ? ' on' : '') + '" data-oi="' + i + '">' + c.label + '</button>';
    }).join('');
    $('#optChips')._chips = chips;
    openSheet('#optSheet');
  }

  /* ---------------- 桥接回调 ---------------- */

  window.onSearchResult = function (q, list) {
    results = Array.isArray(list) ? list : [];
    $('#resTitle').textContent = q ? '“' + q + '” 的结果' : '发现';
    $('#resHint').textContent = results.length + ' 首 · 酷狗/咪咕';
    renderResults();
  };

  window.onState = function (s) {
    applyState(s || {});
    if (s && s.title && s.title !== lastLoggedTitle) {
      lastLoggedTitle = s.title;
      var t = results.concat(favorites, history).filter(function (x) { return x.title === s.title; })[0];
      if (t) pushHistory(t);
      var k = keyOf(t || { title: s.title, artist: s.artist });
      if (k && k !== currentLyricKey) {
        currentLyricKey = k;
        lyricLines = []; lyricActive = -1;
        try { Native.lyricFor(k); } catch (e) {}
      }
    }
  };
  var lastLoggedTitle = '';

  window.onError = function (msg) { toast(msg || '出错了'); };

  window.onLyric = function (key, text) {
    if (key === currentLyricKey) renderLyrics(text || '');
  };

  window.onCacheCleared = function () { toast('缓存已清理'); };

  window.onPlaylistImport = function (res) {
    var tracks = res && Array.isArray(res.tracks) ? res.tracks : [];
    if (!tracks.length) { toast('没解析出歌曲，换个链接试试'); return; }
    var name = (res && res.title) || ('导入歌单 ' + new Date().toLocaleDateString());
    playlists.unshift({ id: 'p' + Date.now(), name: name, tracks: tracks.map(slim) });
    save(LS.playlist, playlists);
    renderPlaylists();
    closeSheets();
    toast('已导入 ' + tracks.length + ' 首');
  };

  /* ---------------- 事件绑定 ---------------- */

  function bind() {
    $$('.tabbar button').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
    });

    var q = $('#q');
    q.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { q.blur(); doSearch(q.value); }
    });
    $('#qClear').addEventListener('click', function () { q.value = ''; results = []; renderResults(); q.focus(); });

    (function renderChips() {
      var words = ['晴天', '孤勇者', '起风了', '稻香', '热处理'];
      $('#chips').innerHTML = words.map(function (w) { return '<button class="chip">' + w + '</button>'; }).join('');
      $$('#chips .chip').forEach(function (c) {
        c.addEventListener('click', function () { q.value = c.textContent; doSearch(c.textContent); });
      });
    })();

    document.addEventListener('click', function (e) {
      var favBtn = e.target.closest('[data-fav]');
      if (favBtn) {
        e.stopPropagation();
        var k = favBtn.getAttribute('data-fav');
        var all = results.concat(favorites, history);
        var t = all.filter(function (x) { return keyOf(x) === k; })[0];
        toggleFav(t || { hash: k, title: k });
        return;
      }
      var row = e.target.closest('.row[data-idx]');
      if (row && !e.target.closest('[data-fav]')) playRow(row);
    });

    function playRow(row) {
      var idx = Number(row.getAttribute('data-idx'));
      var page = row.closest('.page');
      var list;
      if (page && page.id === 'pg-fav') list = favorites;
      else if (page && page.id === 'pg-me') list = history;
      else if (page && page.id === 'pg-pl') {
        var pl = playlists.filter(function (p) { return p.id === activePlaylistId; })[0];
        list = pl ? pl.tracks : [];
      } else list = results;
      playList(list, idx);
      openPlayer();
    }

    $('#btnTheme').addEventListener('click', function () {
      var i = THEMES.map(function (t) { return t.id; }).indexOf(themeId);
      setTheme(THEMES[(i + 1) % THEMES.length].id);
      toast('主题：' + themeId);
    });

    $('#themes').addEventListener('click', function (e) {
      var b = e.target.closest('[data-theme]');
      if (b) setTheme(b.getAttribute('data-theme'));
    });

    $('#favList').addEventListener('click', function (e) {
      var b = e.target.closest('[data-fav]');
      if (b) { e.stopPropagation(); toggleFav(favorites.filter(function (t) { return keyOf(t) === b.getAttribute('data-fav'); })[0]); }
    });

    $('#hisList').addEventListener('click', function (e) {
      var b = e.target.closest('[data-fav]');
      if (b) { e.stopPropagation(); toggleFav(history.filter(function (t) { return keyOf(t) === b.getAttribute('data-fav'); })[0]); }
    });

    $('#miniToggle').addEventListener('click', function (e) { e.stopPropagation(); Native.toggle(); });
    $('#miniNext').addEventListener('click', function (e) { e.stopPropagation(); Native.next(); });
    $('#mini').addEventListener('click', function () { openPlayer(); });

    $('#pDown').addEventListener('click', closePlayer);
    $('#pToggle').addEventListener('click', function () { Native.toggle(); });
    $('#pPrev').addEventListener('click', function () { Native.prev(); });
    $('#pNext').addEventListener('click', function () { Native.next(); });
    $('#pFav').addEventListener('click', function () {
      var t = { hash: nowPlaying.hash, title: nowPlaying.title, artist: nowPlaying.artist, cover: nowPlaying.cover };
      toggleFav(t);
    });
    $('#pAdd').addEventListener('click', function () { renderPlaylistAdd(); openSheet('#plAddSheet'); });

    $('#pSeek').addEventListener('input', function () { seeking = true; });
    $('#pSeek').addEventListener('change', function () {
      var v = Number($('#pSeek').value);
      if (nowPlaying.duration) Native.seek(Math.round(nowPlaying.duration * v / 1000));
      seeking = false;
    });

    $('#optMode').addEventListener('click', function () { showOptions('mode'); });
    $('#optSpeed').addEventListener('click', function () { showOptions('speed'); });
    $('#optTimer').addEventListener('click', function () { showOptions('timer'); });
    $('#optEq').addEventListener('click', function () { showOptions('eq'); });
    $('#optQueue').addEventListener('click', function () { renderQueue(); openSheet('#queueSheet'); });
    $('#optSource').addEventListener('click', function () {
      $('#sourceList').innerHTML = '';
      $('#sourceEmpty').classList.remove('hide');
      openSheet('#sourceSheet');
      try {
        var p = Native.listSources(nowPlaying.title || '', nowPlaying.artist || '');
        Promise.resolve(p).then(function (json) {
          var list;
          try { list = JSON.parse(json); } catch (e) { list = []; }
          renderSources(list);
        }).catch(function () { $('#sourceEmpty').textContent = '查找失败'; });
      } catch (e) { $('#sourceEmpty').textContent = '查找失败'; }
    });

    $('#optChips').addEventListener('click', function (e) {
      var b = e.target.closest('[data-oi]');
      if (!b) return;
      var chips = $('#optChips')._chips || [];
      var c = chips[Number(b.getAttribute('data-oi'))];
      if (c && c.fn) c.fn();
      closeSheets();
    });

    $('#queueList').addEventListener('click', function (e) {
      var del = e.target.closest('[data-qdel]');
      if (del) { Native.removeQueue(Number(del.getAttribute('data-qdel'))); renderQueue(); return; }
      var row = e.target.closest('[data-qi]');
      if (row) { Native.playQueueAt(Number(row.getAttribute('data-qi'))); closeSheets(); openPlayer(); }
    });
    $('#queueClear').addEventListener('click', function () { Native.clearQueue(); renderQueue(); });

    $('#sourceList').addEventListener('click', function (e) {
      var row = e.target.closest('[data-si]');
      if (!row) return;
      var cand = sourceCandidates[Number(row.getAttribute('data-si'))];
      if (!cand) return;
      var data;
      try { data = JSON.parse(Native.queueList()); } catch (er) { data = { tracks: [], index: 0 }; }
      var tracks = data.tracks || [];
      if (data.index >= 0 && tracks[data.index]) {
        tracks[data.index] = Object.assign(tracks[data.index], slim(cand));
        playList(tracks, data.index);
      }
      closeSheets();
      toast('已切换到：' + (cand.source || '其他音源'));
    });

    $$('.sheet-mask').forEach(function (m) { m.addEventListener('click', closeSheets); });
    $$('.sheet-x').forEach(function (b) { b.addEventListener('click', closeSheets); });

    $('#btnImport').addEventListener('click', function () { openSheet('#importSheet'); });
    $('#importGo').addEventListener('click', function () {
      var v = $('#importInput').value.trim();
      if (!v) { toast('先粘贴链接或清单'); return; }
      Native.importPlaylist(v);
      $('#importInput').value = '';
    });

    $('#btnCache').addEventListener('click', function () { Native.clearCache(); });
    $('#btnClear').addEventListener('click', function () {
      history = []; save(LS.his, history); renderHistory(); updateStats(); toast('播放记录已清空');
    });
    $('#btnQuit').addEventListener('click', function () { Native.clearQueue(); Native.quit(); closePlayer(); toast('已停止播放'); });

    $('#plNew').addEventListener('click', function () { createPlaylist('新建歌单 ' + (playlists.length + 1)); });
    $('#plBack').addEventListener('click', function () { switchTab('me'); });
    $('#plPlayAll').addEventListener('click', function () {
      var pl = playlists.filter(function (p) { return p.id === activePlaylistId; })[0];
      if (pl) { playList(pl.tracks, 0); openPlayer(); }
    });
    $('#plRename').addEventListener('click', function () {
      var pl = playlists.filter(function (p) { return p.id === activePlaylistId; })[0];
      if (!pl) return;
      var name = window.prompt('歌单名称', pl.name);
      if (name && name.trim()) { pl.name = name.trim(); save(LS.playlist, playlists); renderPlaylistDetail(); renderPlaylists(); }
    });
    $('#plDel').addEventListener('click', function () {
      playlists = playlists.filter(function (p) { return p.id !== activePlaylistId; });
      save(LS.playlist, playlists); renderPlaylists(); switchTab('me'); toast('歌单已删除');
    });

    $('#plLib').addEventListener('click', function (e) {
      var row = e.target.closest('[data-pl]');
      if (!row) return;
      activePlaylistId = row.getAttribute('data-pl');
      renderPlaylistDetail();
      $$('.page').forEach(function (p) { p.classList.remove('on'); });
      $('#pg-pl').classList.add('on');
      $('#scroll').scrollTop = 0;
    });

    $('#plAddGo').addEventListener('click', function () {
      var name = $('#plAddInput').value.trim();
      if (name) { createPlaylist(name); $('#plAddInput').value = ''; }
    });
    $('#plAddList').addEventListener('click', function (e) {
      var row = e.target.closest('[data-addpl]');
      if (!row) return;
      var pl = playlists.filter(function (p) { return p.id === row.getAttribute('data-addpl'); })[0];
      if (!pl || !nowPlaying.title) return;
      if (!pl.tracks.some(function (t) { return keyOf(t) === keyOf(nowPlaying); })) {
        pl.tracks.push(slim({ hash: nowPlaying.hash, title: nowPlaying.title, artist: nowPlaying.artist, cover: nowPlaying.cover }));
        save(LS.playlist, playlists); toast('已加入歌单');
      } else toast('已在歌单里');
      closeSheets();
    });
  }

  function createPlaylist(name) {
    var pl = { id: 'p' + Date.now(), name: name, tracks: [] };
    playlists.unshift(pl);
    save(LS.playlist, playlists);
    renderPlaylists();
    activePlaylistId = pl.id;
    renderPlaylistDetail();
    $$('.page').forEach(function (p) { p.classList.remove('on'); });
    $('#pg-pl').classList.add('on');
  }

  function renderPlaylistAdd() {
    $('#plAddList').innerHTML = playlists.map(function (p) {
      return '<div class="row" data-addpl="' + esc(p.id) + '"><div class="row-main">' +
        '<div class="row-name">' + esc(p.name) + '</div></div></div>';
    }).join('') || '<div class="queue-empty">还没有歌单，先新建一个</div>';
  }

  function doSearch(q) {
    if (!q) return;
    $('#resTitle').textContent = '搜索中…';
    $('#resHint').textContent = '咪咕 / 酷狗';
    $('#resEmpty').classList.add('hide');
    try { Native.search(q); } catch (e) { toast('搜索失败'); }
  }

  /* ---------------- 启动 ---------------- */

  function init() {
    setTheme(themeId);
    try { Native.setMode(playMode); Native.setSpeed(speed); } catch (e) {}
    renderFavorites();
    renderHistory();
    renderPlaylists();
    updateStats();
    renderQueue();
    bind();
    var st;
    try { st = JSON.parse(Native.state()); } catch (e) { st = {}; }
    applyState(st || {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
