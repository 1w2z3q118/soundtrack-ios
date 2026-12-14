/*
 * native-shim.js — iOS/WKWebView 内的 Native 桥接层
 * 复刻安卓 MainActivity Bridge 暴露给前端的 window.Native，
 * 内部直接调用纯 JS 音源层（player.js / sources/*），播放用 Web <audio>。
 * 这样现有前端 app.js 几乎无需改动即可在 iOS 壳内运行。
 *
 * 加载顺序（index.html 内）：
 *   ./src/net.js → ./src/sources/migu.js → kugou.js → qq.js → soda.js
 *   → ./src/sources/playlist.js → ./src/player.js → ./src/native-shim.js
 */
(function (global) {
  'use strict';

  var Net = global.Net;
  var Migu = global.Migu;
  var Kugou = global.Kugou;
  var QQ = global.QQ;
  var Soda = global.Soda;
  var Playlist = global.Playlist;
  var Player = global.Player;

  /* ---------------- Capacitor 原生 HTTP 适配器 ----------------
   * capacitor.config.json 里 CapacitorHttp.enabled=true 会把 window.fetch
   *  整体替换为原生请求；这里再显式接管文本请求，确保 Referer/UA 原样透传。
   * 二进制（咪咕流）继续走已被 patch 的 fetch，拿到真正的 ArrayBuffer。
   * 浏览器预览环境没有 Capacitor 插件，transport 保持 null，退回普通 fetch。
   */
  (function setupHttpAdapter() {
    var Cap = global.Capacitor;
    var http = Cap && Cap.Plugins && Cap.Plugins.CapacitorHttp;
    if (!http || !Net || typeof Net.setTransport !== 'function') return;

    function textOf(r) {
      if (!r || !(r.status >= 200 && r.status < 300)) return null;
      if (typeof r.data === 'string') return r.data;
      try { return JSON.stringify(r.data); } catch (e) { return null; }
    }

    Net.setTransport({
      get: async function (url, headers) {
        try {
          return textOf(await http.get({ url: url, headers: headers || {},
            connectTimeout: 15000, readTimeout: 20000 }));
        } catch (e) { return null; }
      },
      post: async function (url, headers, body) {
        try {
          return textOf(await http.post({ url: url, headers: headers || {}, data: body,
            connectTimeout: 15000, readTimeout: 20000 }));
        } catch (e) { return null; }
      },
      bytes: async function (url, headers) {
        try {
          // window.fetch 已被 CapacitorHttp 接管，原生层发请求，不受 WKWebView CORS 限制
          var resp = await fetch(url, { method: 'GET', headers: headers || {}, redirect: 'follow' });
          return resp.ok ? await resp.arrayBuffer() : null;
        } catch (e) { return null; }
      }
    });
  })();

  var audio = new Audio();
  audio.preload = 'auto';
  // 原生壳里设为 anonymous 让 CapacitorHttp 接管；浏览器网页版不设，否则音频直链会被 CORS 拦
  if (global.Capacitor) audio.crossOrigin = 'anonymous';

  var state = {
    queue: [],
    index: -1,
    mode: 0,        // 0 顺序 1 随机 2 单曲
    speed: 1,
    timerMin: 0,
    timerHandle: null,
    resolving: false
  };

  function emitState(extra) {
    var t = state.index >= 0 ? state.queue[state.index] : null;
    var s = {
      playing: !audio.paused && !audio.ended,
      position: Math.round(audio.currentTime * 1000),
      duration: Math.round((audio.duration || 0) * 1000),
      speed: state.speed,
      timer: state.timerMin,
      mode: state.mode
    };
    if (t) {
      s.title = t.title; s.artist = t.artist || ''; s.album = t.album || '';
      s.cover = t.cover || ''; s.hash = t.hash || '';
      s.mid = t.mid || ''; s.remote = true;
    }
    if (extra) for (var k in extra) s[k] = extra[k];
    syncMediaSession(s);
    if (typeof global.onState === 'function') global.onState(s);
  }

  /* ---------------- 锁屏 / 控制中心元数据（iOS 15+ Media Session） ---------------- */
  var lastMediaKey = '';
  function syncMediaSession(s) {
    try {
      var nav = global.navigator;
      if (!nav || !nav.mediaSession || typeof global.MediaMetadata === 'undefined') return;
      var key = (s.title || '') + '|' + (s.artist || '');
      if (key !== lastMediaKey) {
        lastMediaKey = key;
        nav.mediaSession.metadata = new global.MediaMetadata({
          title: s.title || '声轨',
          artist: s.artist || '',
          album: s.album || '',
          artwork: s.cover ? [{ src: s.cover, sizes: '512x512', type: 'image/jpeg' }] : []
        });
      }
      nav.mediaSession.playbackState = s.playing ? 'playing' : 'paused';
    } catch (e) {}
  }

  (function setupMediaActions() {
    try {
      var ms = global.navigator && global.navigator.mediaSession;
      if (!ms || typeof ms.setActionHandler !== 'function') return;
      ms.setActionHandler('play', function () { audio.play().catch(function () {}); emitState(); });
      ms.setActionHandler('pause', function () { audio.pause(); emitState(); });
      ms.setActionHandler('previoustrack', prev);
      ms.setActionHandler('nexttrack', next);
      ms.setActionHandler('seekto', function (d) {
        if (isFinite(audio.duration)) audio.currentTime = Math.max(0, Number(d.seekTime) || 0);
        emitState();
      });
    } catch (e) {}
  })();

  function pushError(msg) {
    if (typeof global.onError === 'function') global.onError(msg);
  }

  /* ---------------- 播放控制 ---------------- */

  async function playAt(i) {
    if (i < 0 || i >= state.queue.length) return;
    state.index = i;
    var t = state.queue[i];
    state.resolving = true;
    emitState();
    var res = await Player.resolveTrack(t);
    state.resolving = false;
    if (res.error) { pushError(res.error); return; }
    t.uri = res.uri;
    t.mid = res.qqMid || t.mid;
    t.sodaTid = res.sodaTid || t.sodaTid;
    if (!t.cover && res.cover) t.cover = res.cover;
    audio.playbackRate = state.speed;
    audio.src = res.uri;
    try { await audio.play(); } catch (e) { pushError('播放失败：' + (e && e.message || e)); }
    emitState();
  }

  function next() {
    if (!state.queue.length) return;
    if (state.mode === 1) {
      var r = Math.floor(Math.random() * state.queue.length);
      playAt(r);
    } else if (state.index < state.queue.length - 1) {
      playAt(state.index + 1);
    }
  }

  function prev() {
    if (!state.queue.length) return;
    if (state.index > 0) playAt(state.index - 1);
    else playAt(0);
  }

  audio.addEventListener('timeupdate', function () { emitState(); });
  audio.addEventListener('ended', function () {
    if (state.mode === 2) { audio.currentTime = 0; audio.play(); }
    else next();
  });
  audio.addEventListener('error', function () {
    if (audio.src) pushError('音源加载失败，换一首试试');
  });

  /* ---------------- 搜索 ---------------- */

  function mergeDedup(list) {
    var seen = {}, out = [];
    list.forEach(function (x) {
      var k = x.hash || (x.title + '|' + x.artist);
      if (seen[k]) return;
      seen[k] = 1;
      out.push(x);
    });
    return out;
  }

  async function search(q) {
    var parts = await Promise.all([
      Migu.search(q).catch(function () { return []; }),
      Kugou.search(q).catch(function () { return []; })
    ]);
    var arr = mergeDedup(parts[0].concat(parts[1]));
    if (typeof global.onSearchResult === 'function') global.onSearchResult(q, arr);
  }

  /* ---------------- 队列 ---------------- */

  function playQueue(json, qi) {
    var slim;
    try { slim = JSON.parse(json); } catch (e) { return; }
    if (!Array.isArray(slim) || !slim.length) return;
    state.queue = slim;
    playAt(qi >= 0 ? qi : 0);
  }

  function queueList() {
    return JSON.stringify({ index: state.index, tracks: state.queue });
  }

  function playQueueAt(i) { if (i >= 0 && i < state.queue.length) playAt(i); }
  function removeQueue(i) {
    if (i < 0 || i >= state.queue.length) return;
    state.queue.splice(i, 1);
    if (state.index === i) playAt(Math.min(i, state.queue.length - 1));
    else if (i < state.index) state.index--;
    emitState();
  }
  function clearQueue() { state.queue = []; state.index = -1; audio.pause(); audio.removeAttribute('src'); emitState(); }

  /* ---------------- 歌词 ---------------- */

  function lyricKeyOf(t) { return t.hash || ((t.title || '') + '|' + (t.artist || '')); }

  async function lyricFor(hash) {
    var t = state.index >= 0 ? state.queue[state.index] : null;
    if (!t) return;
    var ly = await Player.lyricFor(t);
    var text = ly.krc || ly.lrc || '';
    if (typeof global.onLyric === 'function') global.onLyric(lyricKeyOf(t), text);
  }

  async function lyricByMid(mid) {
    var lrc = await QQ.lyric(mid);
    var t = state.index >= 0 ? state.queue[state.index] : null;
    var key = t ? lyricKeyOf(t) : ('mid|' + mid);
    if (typeof global.onLyric === 'function') global.onLyric(key, lrc);
  }

  async function lyricBySong(title, artist) {
    var lrc = '';
    try {
      var mid = await QQ.findMid(title, artist);
      if (mid) lrc = await QQ.lyric(mid);
    } catch (e) {}
    if (!lrc) {
      try {
        var cand = await Soda.findOriginal(title, artist);
        if (cand) lrc = await Soda.lyric(cand.tid);
      } catch (e) {}
    }
    if (typeof global.onLyric === 'function') global.onLyric(title + '|' + artist, lrc);
  }

  /* ---------------- 换源候选 ---------------- */

  async function listSources(title, artist) {
    var parts = await Promise.all([
      Migu.search(title + ' ' + artist).catch(function () { return []; }),
      Kugou.search(title + ' ' + artist).catch(function () { return []; })
    ]);
    var arr = mergeDedup(parts[0].concat(parts[1])).map(function (x) {
      return { hash: x.hash, hq: x.hq, title: x.title, artist: x.artist, album: x.album,
        cover: x.cover, duration: x.duration, source: x.source };
    });
    return JSON.stringify(arr);
  }

  /* ---------------- 倍速 / 定时 / 模式 / 音效 ---------------- */

  function setSpeed(v) { state.speed = Number(v) || 1; audio.playbackRate = state.speed; emitState(); }

  function setTimer(min) {
    state.timerMin = Number(min) || 0;
    if (state.timerHandle) { clearTimeout(state.timerHandle); state.timerHandle = null; }
    if (state.timerMin > 0) {
      state.timerHandle = setTimeout(function () { audio.pause(); emitState(); }, state.timerMin * 60 * 1000);
    }
    emitState();
  }

  function setMode(m) { state.mode = Number(m) || 0; emitState(); }

  // iOS 无公开 EQ/BassBoost API：第一版空实现
  function presetNames() { return '[]'; }
  function setPreset() {}
  function setBass() {}

  /* ---------------- 缓存 / 歌单 / 状态 ---------------- */

  function cacheBytes() { return 0; }
  function clearCache() {
    if (typeof global.onCacheCleared === 'function') global.onCacheCleared({ freed: '0 B', now: '0 B' });
  }

  async function importPlaylist(v) {
    var res = await Playlist.parse(v);
    if (typeof global.onPlaylistImport === 'function') global.onPlaylistImport(res);
  }

  function stateJson() {
    var t = state.index >= 0 ? state.queue[state.index] : null;
    return JSON.stringify({
      playing: !audio.paused, position: Math.round(audio.currentTime * 1000),
      duration: Math.round((audio.duration || 0) * 1000),
      title: t ? t.title : '', artist: t ? t.artist : '', album: t ? t.album : '',
      cover: t ? t.cover : '', hash: t ? t.hash : '',
      speed: state.speed, timer: state.timerMin, mode: state.mode
    });
  }

  function quit() { /* Web 壳无法退出 App，留空 */ }

  global.Native = {
    search: search,
    playQueue: playQueue,
    queueList: queueList,
    playQueueAt: playQueueAt,
    removeQueue: removeQueue,
    clearQueue: clearQueue,
    lyricFor: lyricFor,
    lyricByMid: lyricByMid,
    lyricBySong: lyricBySong,
    seek: function (ms) { if (isFinite(audio.duration)) audio.currentTime = Math.max(0, ms) / 1000; },
    listSources: listSources,
    presetNames: presetNames,
    setPreset: setPreset,
    setBass: setBass,
    setSpeed: setSpeed,
    setTimer: setTimer,
    setMode: setMode,
    toggle: function () { audio.paused ? audio.play() : audio.pause(); emitState(); },
    next: next,
    prev: prev,
    cacheBytes: cacheBytes,
    clearCache: clearCache,
    importPlaylist: importPlaylist,
    state: stateJson,
    quit: quit
  };
})(typeof window !== 'undefined' ? window : globalThis);
