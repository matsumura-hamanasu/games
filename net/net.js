/* グミゲーム公開版ネット層
   claude.ai の claude.use('room'|'db'|'user') と同じ呼び方を、アカウント不要の公開MQTTブローカーで再現する。
   claude.ai の中（window.claude がある）では何もしない。送るのは「ゲームの状態・ニックネーム・ランダムなID」だけ。 */
(function () {
  'use strict';
  if (window.claude && typeof window.claude.use === 'function') return;
  var Q = new URLSearchParams(location.search);
  var BROKERS = Q.get('broker') ? Q.get('broker').split(',') : [
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://broker.emqx.io:8084/mqtt',
    'wss://test.mosquitto.org:8081/mqtt'
  ];
  var APP = String(window.GG_APP || 'game').replace(/[^a-z0-9_-]/gi, '');
  var NS = (Q.get('ns') || 'gumigames-k7q2') + '/' + APP + '/';
  var LS = {};
  try { LS = window.localStorage || {}; } catch (e) { LS = {}; }
  function lsGet(k) { try { return LS.getItem ? LS.getItem(k) : null; } catch (e) { return null; } }
  function lsSet(k, v) { try { LS.setItem && LS.setItem(k, v); } catch (e) {} }
  function rid(n) { var s = '', a = 'abcdefghijkmnpqrstuvwxyz23456789'; var r = new Uint8Array(n); (crypto || window.msCrypto).getRandomValues(r); for (var i = 0; i < n; i++) s += a[r[i] % a.length]; return s; }
  var UID = lsGet('gg_uid'); if (!UID || !/^u_[a-z0-9]{12,}$/.test(UID)) { UID = 'u_' + rid(16); lsSet('gg_uid', UID); }
  /* 自動の名前の形。ここを変えたらトップページの AUTO も直す */
  var NAMES1 = ['いちご', 'ぶどう', 'レモン', 'ソーダ', 'メロン', 'もも', 'りんご', 'コーラ', 'みかん', 'マンゴー'];
  var NAMES2 = ['グミ', 'くま', 'つぶ', 'まる', 'ぷに'];
  var NAME = lsGet('gg_name');
  if (!NAME) { var r0 = new Uint8Array(3); crypto.getRandomValues(r0); NAME = NAMES1[r0[0] % NAMES1.length] + NAMES2[r0[1] % NAMES2.length] + (10 + r0[2] % 90); lsSet('gg_name', NAME); }
  var PEER = rid(16);
  var COLORS = ['#ff4f6d', '#ff8a2f', '#f5b800', '#3cc26b', '#1fb3c9', '#3d7bff', '#8a5cff', '#e0559e'];
  function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }
  function colorOf(id) { return COLORS[hash(String(id)) % COLORS.length]; }
  function avatarOf(id, name) {
    var c = colorOf(id), ch = (name || '?').trim().charAt(0) || '?';
    ch = ch.replace(/[&<>"']/g, '');
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="' + c + '"/><text x="20" y="27" font-size="20" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="#fff">' + ch + '</text></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  function cleanName(s) { s = String(s || '').replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, '').trim().slice(0, 12); return s; }
  var nameCache = {}; nameCache[UID] = NAME;

  /* ---------- 接続：複数の公開ブローカーに同時につなぎ、同じものを全部に送る（片方が落ちても、人によって別のサーバーに分かれても遊べる） ---------- */
  var isConn = false, connWaiters = [], connListeners = [];
  var subs = {}; // topic -> Set of handlers
  var conns = [];
  var RATE = { 'broker.emqx.io': 8 }; // このサーバーは1接続あたり毎秒10件ほどで間引くので控えめに
  function setConn(v) { if (isConn === v) return; isConn = v; connListeners.slice().forEach(function (f) { try { f(v); } catch (e) {} }); if (v) { var w = connWaiters; connWaiters = []; w.forEach(function (f) { f(); }); } }
  function anyOk() { return conns.some(function (x) { return x.ok; }); }
  function whenConn(ms) { return new Promise(function (res, rej) { if (isConn) return res(); var t = setTimeout(function () { var i = connWaiters.indexOf(ok); if (i >= 0) connWaiters.splice(i, 1); rej(err('upstream_error', 'not connected')); }, ms || 10000); function ok() { clearTimeout(t); res(); } connWaiters.push(ok); }); }
  function err(code, msg) { var e = new Error(msg || code); e.code = code; return e; }
  function live() { return conns.filter(function (x) { return x.ok; }); }
  function allDone(n, cb) { if (!cb) return function () {}; if (n <= 0) { cb(); return function () {}; } return function () { if (--n === 0) cb(); }; }
  var client = {
    subscribe: function (t, o, cb) { var L = live(), d = allDone(L.length, cb); L.forEach(function (x) { x.c.subscribe(t, o || { qos: 0 }, d); }); },
    unsubscribe: function (t, cb) { var L = live(), d = allDone(L.length, cb); L.forEach(function (x) { x.c.unsubscribe(t, d); }); },
    publish: function (t, payload, o, cb) {
      o = o || { qos: 0 }; var L = live(), done = false, n = L.length, fails = 0;
      if (!n) { cb && cb(new Error('offline')); return; }
      L.forEach(function (x) {
        if (o.lossy && x.rate) { var now = Date.now(); x.tok = Math.min(x.rate, x.tok + (now - x.at) / 1000 * x.rate); x.at = now; if (x.tok < 1) { if (--n === 0 && !done && cb) { done = true; cb(); } return; } x.tok -= 1; }
        x.c.publish(t, payload, { qos: o.qos || 0, retain: !!o.retain }, function (e) { if (e) fails++; if (--n === 0 && !done && cb) { done = true; cb(fails === L.length ? e : null); } });
      });
    }
  };
  function dispatch(topic, buf, pkt) {
    var hs = subs[topic]; var wild = [];
    Object.keys(subs).forEach(function (k) { if (k !== topic && match(k, topic)) wild.push(k); });
    if (!hs && !wild.length) return;
    var s = buf.length ? buf.toString() : '';
    var o = null; if (s) { try { o = JSON.parse(s); } catch (e) { return; } }
    var call = function (set) { set.forEach(function (f) { try { f(topic, o, pkt && pkt.retain); } catch (e) { console.warn(e); } }); };
    if (hs) call(hs); wild.forEach(function (k) { call(subs[k]); });
  }
  function connect() {
    if (!window.mqtt) { console.warn('[gg] mqtt lib missing'); return; }
    BROKERS.forEach(function (url) {
      var host = url.split('/')[2].split(':')[0];
      var x = { url: url, ok: false, rate: RATE[host] || 0, tok: RATE[host] || 0, at: Date.now() };
      x.c = window.mqtt.connect(url, { clientId: 'gg_' + PEER + '_' + rid(4), clean: true, keepalive: 30, connectTimeout: 8000, reconnectPeriod: 3000, protocolVersion: 4 });
      conns.push(x);
      x.c.on('connect', function () {
        x.ok = true;
        var ts = Object.keys(subs); if (ts.length) x.c.subscribe(ts, { qos: 0 });
        var was = isConn; setConn(true);
        x.c.publish(NS + 'u/' + UID, JSON.stringify({ name: NAME }), { qos: 1, retain: true });
        Object.keys(rooms).forEach(function (k) { rooms[k]._hello(); });
      });
      var down = function () { x.ok = false; setConn(anyOk()); };
      x.c.on('close', down); x.c.on('offline', down); x.c.on('error', function () {});
      x.c.on('message', dispatch);
    });
  }
  function match(pat, t) {
    var p = pat.split('/'), s = t.split('/');
    for (var i = 0; i < p.length; i++) { if (p[i] === '#') return true; if (p[i] !== '+' && p[i] !== s[i]) return false; }
    return p.length === s.length;
  }
  function sub(topic, fn) {
    var first = !subs[topic]; if (first) subs[topic] = new Set(); subs[topic].add(fn);
    return new Promise(function (res) {
      if (!first) return res();
      if (isConn) client.subscribe(topic, { qos: 0 }, function () { res(); }); else res();
    });
  }
  function unsub(topic, fn) { var s = subs[topic]; if (!s) return; s.delete(fn); if (!s.size) { delete subs[topic]; if (isConn) client.unsubscribe(topic); } }
  function pub(topic, obj, opts) {
    if (!isConn) return false;
    client.publish(topic, obj == null ? '' : JSON.stringify(obj), opts || { qos: 0 });
    return true;
  }

  /* ---------- プロフィール（ニックネームだけ） ---------- */
  function pubProfile() { pub(NS + 'u/' + UID, { name: NAME }, { qos: 1, retain: true }); }
  function setName(n) { n = cleanName(n); if (!n) return; NAME = n; nameCache[UID] = n; lsSet('gg_name', n); lsSet('gg_name_ok', '1'); pubProfile(); Object.keys(rooms).forEach(function (k) { rooms[k]._beat(true); }); }

  /* ---------- room ---------- */
  var rooms = {};
  function frozen(o) { return Object.freeze(o); }
  function makeRoom(name) {
    var topic = NS + 'r/' + name;
    var me = { presence: frozen({}), updatedAt: Date.now() };
    var others = {}; // peer -> {by, presence, updatedAt, seen, nm}
    var peerL = [], topicL = {}, connL = [], left = false, snap = frozen([]);
    var pend = { joined: {}, left: {}, updated: {} }, flushT = 0, sendT = 0, lastSend = 0, dirty = false, seq = 0, lastSeq = {};
    function senderOf(peer, by) { return { peer: peer, by: by || null, isMe: by === UID, sameTab: peer === PEER, kind: 'viewer', guest: false }; }
    function mkPeer(peer, rec) { var s = senderOf(peer, rec.by); s.presence = rec.presence; s.updatedAt = rec.updatedAt; return frozen(s); }
    var peerObjs = {};
    function rebuild() {
      var arr = [];
      peerObjs[PEER] = peerObjs[PEER] && peerObjs[PEER].presence === me.presence ? peerObjs[PEER] : mkPeer(PEER, { by: UID, presence: me.presence, updatedAt: me.updatedAt });
      arr.push(peerObjs[PEER]);
      Object.keys(others).forEach(function (p) { var r = others[p]; if (!peerObjs[p] || peerObjs[p].presence !== r.presence) peerObjs[p] = mkPeer(p, r); arr.push(peerObjs[p]); });
      Object.keys(peerObjs).forEach(function (p) { if (p !== PEER && !others[p]) delete peerObjs[p]; });
      snap = frozen(arr);
    }
    function schedule() { if (flushT) return; flushT = setTimeout(flush, 16); }
    function flush() {
      flushT = 0; rebuild();
      var ch = { peers: snap, joined: [], left: [], updated: [] };
      Object.keys(pend.joined).forEach(function (p) { if (peerObjs[p]) ch.joined.push(peerObjs[p]); });
      Object.keys(pend.left).forEach(function (p) { ch.left.push(pend.left[p]); });
      Object.keys(pend.updated).forEach(function (p) { if (peerObjs[p] && !pend.joined[p]) ch.updated.push(peerObjs[p]); });
      ch.joined = frozen(ch.joined); ch.left = frozen(ch.left); ch.updated = frozen(ch.updated);
      pend = { joined: {}, left: {}, updated: {} };
      peerL.slice().forEach(function (f) { try { f(ch); } catch (e) { console.warn(e); } });
    }
    function onMsg(t, o) {
      if (left || !o || typeof o !== 'object' || typeof o.peer !== 'string' || o.peer === PEER) return;
      var p = o.peer.slice(0, 40), by = typeof o.by === 'string' ? o.by.slice(0, 40) : null;
      if (typeof o.q === 'number') { if (lastSeq[p] !== undefined && o.q <= lastSeq[p]) return; lastSeq[p] = o.q; } // 2つのサーバーから届く同じ物・古い物は捨てる
      if (typeof o.nm === 'string' && by) nameCache[by] = cleanName(o.nm);
      if (o.k === 'b') { if (others[p]) { pend.left[p] = peerObjs[p] || mkPeer(p, others[p]); delete others[p]; delete pend.joined[p]; schedule(); } delete lastSeq[p]; return; }
      if (o.k === 'e') { if (typeof o.topic !== 'string') return; var hs = topicL[o.topic]; if (hs) { var m = senderOf(p, by); m.topic = o.topic; m.data = o.data; frozen(m); hs.slice().forEach(function (f) { try { f(m); } catch (e) { console.warn(e); } }); } if (!others[p]) pingHello(); return; }
      if (o.k === 'p' || o.k === 'h') {
        var pres = o.presence && typeof o.presence === 'object' && !Array.isArray(o.presence) ? o.presence : {};
        var r = others[p];
        if (!r) { r = others[p] = { by: by, presence: frozen(deepFreeze(pres)), updatedAt: Date.now(), seen: Date.now() }; pend.joined[p] = 1; delete pend.left[p]; schedule(); }
        else {
          r.seen = Date.now(); r.by = by;
          var js = JSON.stringify(pres); if (js !== r.js) { r.presence = frozen(deepFreeze(pres)); r.updatedAt = Date.now(); pend.updated[p] = 1; schedule(); }
          r.js = js;
        }
        if (!r.js) r.js = JSON.stringify(pres);
        if (o.k === 'h') beat(true); // 新しく来た人には自分の状態をすぐ返す
      }
    }
    var helloAt = 0;
    function pingHello() { if (Date.now() - helloAt < 3000) return; helloAt = Date.now(); send('h'); }
    function send(k) { lastSend = Date.now(); dirty = false; pub(topic, { k: k || 'p', q: ++seq, peer: PEER, by: UID, nm: NAME, presence: me.presence }, { qos: 0, lossy: k === 'p' && Date.now() - fullAt < 1500 ? true : false }); if (k !== 'p' || Date.now() - fullAt >= 1500) fullAt = Date.now(); }
    var fullAt = 0;
    function beat(force) {
      if (left) return;
      var gap = Date.now() - lastSend;
      if (force && gap < 50) { dirty = true; if (!sendT) sendT = setTimeout(function () { sendT = 0; if (dirty) send('p'); }, 50 - gap); return; }
      send('p');
    }
    var hb = setInterval(function () {
      if (left) return;
      if (Date.now() - lastSend > 1800) send('p');
      var now = Date.now(); Object.keys(others).forEach(function (p) { if (now - others[p].seen > 7000) { pend.left[p] = peerObjs[p] || mkPeer(p, others[p]); delete others[p]; schedule(); } });
    }, 1000);
    var R = {
      name: name,
      emit: function (tp, data) {
        if (left) return Promise.reject(err('invalid_argument', 'left'));
        if (typeof tp !== 'string' || !/^[a-z][a-z0-9_.-]{0,47}$/.test(tp)) return Promise.reject(err('invalid_argument', 'topic'));
        var js; try { js = JSON.stringify(data === undefined ? null : data); } catch (e) { return Promise.reject(err('invalid_argument', 'json')); }
        if (js.length > 4096) return Promise.reject(err('invalid_argument', 'data over 4 KiB'));
        if (pub(topic, { k: 'e', q: ++seq, peer: PEER, by: UID, nm: NAME, topic: tp, data: data })) {
          var hs = topicL[tp]; if (hs) { var m = senderOf(PEER, UID); m.topic = tp; m.data = data; frozen(m); setTimeout(function () { hs.slice().forEach(function (f) { try { f(m); } catch (e) {} }); }, 0); }
        }
        return Promise.resolve();
      },
      on: function (tp, fn) { if (typeof fn !== 'function') throw new TypeError('handler'); (topicL[tp] = topicL[tp] || []).push(fn); return function () { var a = topicL[tp]; if (a) { var i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } }; },
      presence: function (patch) {
        if (left) return Promise.reject(err('invalid_argument', 'left'));
        if (!patch || typeof patch !== 'object') return Promise.reject(err('invalid_argument', 'patch'));
        var n = {}; Object.keys(me.presence).forEach(function (k) { n[k] = me.presence[k]; });
        Object.keys(patch).forEach(function (k) { if (patch[k] === null) delete n[k]; else n[k] = patch[k]; });
        var js; try { js = JSON.stringify(n); } catch (e) { return Promise.reject(err('invalid_argument', 'json')); }
        if (js.length > 4096) return Promise.reject(err('invalid_argument', 'presence over 4 KiB'));
        me.presence = frozen(deepFreeze(JSON.parse(js))); me.updatedAt = Date.now();
        pend.updated[PEER] = 1; schedule(); beat(true);
        return Promise.resolve();
      },
      peers: function () { return snap; },
      onPeers: function (fn) {
        if (typeof fn !== 'function') throw new TypeError('handler');
        peerL.push(fn);
        setTimeout(function () { rebuild(); var ch = { peers: snap, joined: snap, left: frozen([]), updated: frozen([]) }; try { fn(ch); } catch (e) { console.warn(e); } }, 0);
        return function () { var i = peerL.indexOf(fn); if (i >= 0) peerL.splice(i, 1); };
      },
      connected: function () { return isConn && !left; },
      onConnection: function (fn) { connL.push(fn); setTimeout(function () { fn(isConn); }, 0); return function () { var i = connL.indexOf(fn); if (i >= 0) connL.splice(i, 1); }; },
      leave: function () {
        if (left) return Promise.resolve(); left = true; clearInterval(hb);
        pub(topic, { k: 'b', q: ++seq, peer: PEER, by: UID }); unsub(topic, onMsg); delete rooms[name];
        peerL = []; topicL = {}; return Promise.resolve();
      },
      _hello: function () { if (!left) { helloAt = Date.now(); send('h'); } },
      _beat: function (f) { beat(f); },
      _bye: function () { if (!left) pub(topic, { k: 'b', q: ++seq, peer: PEER, by: UID }); },
      _sub: function () { return sub(topic, onMsg); }
    };
    connListeners.push(function (v) { connL.slice().forEach(function (f) { try { f(v); } catch (e) {} }); });
    rebuild();
    return R;
  }
  function deepFreeze(o) { if (o && typeof o === 'object') { Object.keys(o).forEach(function (k) { deepFreeze(o[k]); }); Object.freeze(o); } return o; }
  function getRoom(name) {
    if (rooms[name]) return Promise.resolve(rooms[name]);
    var R = makeRoom(name); rooms[name] = R;
    return R._sub().then(function () { if (isConn) R._hello(); return R; });
  }
  var lobby = null;
  var roomApi = null;
  function buildRoomApi() {
    var L = makeRoom('_lobby'); rooms['_lobby'] = L; L._sub().then(function () { if (isConn) L._hello(); });
    roomApi = frozen({
      emit: L.emit, on: L.on, presence: L.presence, peers: L.peers, onPeers: L.onPeers, connected: L.connected, onConnection: L.onConnection,
      join: function (name) {
        if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9_.-]{0,47}$/.test(name)) return Promise.reject(err('invalid_argument', 'room name'));
        return whenConn(10000).then(function () { return getRoom(name); });
      },
      sendToClaudeSession: function () { return Promise.reject(err('claude_unavailable')); },
      canSendToClaudeSession: function () { return Promise.resolve('off'); }
    });
    return roomApi;
  }
  window.addEventListener('pagehide', function () { Object.keys(rooms).forEach(function (k) { rooms[k]._bye(); }); });

  /* ---------- db（ランキング用。ブローカーの保持メッセージに1ドキュメント=1トピックで保存） ---------- */
  var localDocs = {}; // path -> data|null  （自分が書いた直後の値）
  function okPath(p, even) { if (typeof p !== 'string') return false; var s = p.split('/'); if (s.some(function (x) { return !/^[A-Za-z0-9_.-]{1,64}$/.test(x); })) return false; return even ? s.length % 2 === 0 : s.length % 2 === 1; }
  function DocSnap(path, data) {
    var id = path.split('/').pop(), d = data == null ? undefined : deepFreeze(JSON.parse(JSON.stringify(data)));
    return frozen({ id: id, ref: docRef(path), exists: d !== undefined, data: function () { return d; }, get: function (f) { return d ? d[f] : undefined; }, metadata: frozen({ fromCache: false, hasPendingWrites: false }) });
  }
  function readTopic(t, wild, ms) {
    return whenConn(8000).then(function () {
      return new Promise(function (res) {
        var got = {}, done = false;
        var at = {};
        function h(topic, o, ret) { var rel = topic.slice((NS + 'db/').length), t = o && +o.at || 0; if (at[rel] !== undefined && t < at[rel]) return; at[rel] = t; if (o && typeof o === 'object' && 'v' in o) got[rel] = o.v; else delete got[rel]; }
        function fin() { if (done) return; done = true; unsub(t, h); res(got); }
        subs[t] = subs[t] || new Set(); var first = subs[t].size === 0; subs[t].add(h);
        var after = function () { setTimeout(fin, wild ? 900 : 600); };
        if (first) client.subscribe(t, { qos: 1 }, after);
        else { // 既に購読中だと保持メッセージが来ないので購読し直す
          client.unsubscribe(t, function () { client.subscribe(t, { qos: 1 }, after); });
        }
        setTimeout(fin, ms || 4000);
      });
    });
  }
  function docRef(path) {
    return frozen({
      id: path.split('/').pop(), path: path,
      get: function () {
        if (!okPath(path, true)) return Promise.reject(err('invalid_argument', 'path'));
        return readTopic(NS + 'db/' + path, false).then(function (g) { var v = path in localDocs ? localDocs[path] : g[path]; return DocSnap(path, v); }, function () { return DocSnap(path, path in localDocs ? localDocs[path] : undefined); });
      },
      set: function (data, opt) {
        if (!okPath(path, true)) return Promise.reject(err('invalid_argument', 'path'));
        var js; try { js = JSON.stringify({ v: data, at: Date.now() }); } catch (e) { return Promise.reject(err('invalid_argument', 'json')); }
        if (js.length > 8192) return Promise.reject(err('invalid_argument', 'too big'));
        var doIt = function (v) { localDocs[path] = v; return whenConn(8000).then(function () { return new Promise(function (res, rej) { client.publish(NS + 'db/' + path, JSON.stringify({ v: v, at: Date.now() }), { qos: 1, retain: true }, function (e) { e ? rej(err('upstream_error', String(e))) : res(); }); }); }); };
        if (opt && opt.merge) return this.get().then(function (s) { var o = Object.assign({}, s.exists ? s.data() : {}, data); return doIt(o); });
        return doIt(data);
      },
      update: function (patch) { var self = this; return self.get().then(function (s) { if (!s.exists) throw err('not_found'); return self.set(Object.assign({}, s.data(), patch)); }); },
      delete: function () { localDocs[path] = null; return whenConn(8000).then(function () { client.publish(NS + 'db/' + path, '', { qos: 1, retain: true }); }); },
      onSnapshot: function (fn, onErr) {
        var t = NS + 'db/' + path, h = function (topic, o) { fn(DocSnap(path, o && 'v' in o ? o.v : undefined)); };
        sub(t, h); this.get().then(fn, function () {});
        return function () { unsub(t, h); };
      }
    });
  }
  function query(path, wh, ob, lim) {
    function run(all) {
      var rows = Object.keys(all).filter(function (k) { return k.split('/').length === path.split('/').length + 1 && all[k] != null; }).map(function (k) { return DocSnap(k, all[k]); });
      wh.forEach(function (w) { rows = rows.filter(function (s) { var v = s.data()[w[0]], x = w[2]; switch (w[1]) { case '==': return v === x; case '!=': return v !== x; case '<': return v < x; case '<=': return v <= x; case '>': return v > x; case '>=': return v >= x; case 'in': return Array.isArray(x) && x.indexOf(v) >= 0; case 'array-contains': return Array.isArray(v) && v.indexOf(x) >= 0; default: return true; } }); });
      ob.forEach(function (o) { rows = rows.filter(function (s) { return s.data()[o[0]] !== undefined; }); });
      if (ob.length) rows.sort(function (a, b) { for (var i = 0; i < ob.length; i++) { var f = ob[i][0], d = ob[i][1] === 'desc' ? -1 : 1, x = a.data()[f], y = b.data()[f]; if (x < y) return -d; if (x > y) return d; } return 0; });
      if (lim != null) rows = rows.slice(0, lim);
      var docs = frozen(rows);
      return frozen({ docs: docs, size: docs.length, empty: !docs.length, forEach: function (f) { docs.forEach(f); }, metadata: frozen({ fromCache: false }) });
    }
    function merged(g) { var all = Object.assign({}, g); Object.keys(localDocs).forEach(function (k) { if (k.indexOf(path + '/') === 0) all[k] = localDocs[k]; }); return all; }
    return frozen({
      where: function (f, op, v) { return query(path, wh.concat([[f, op, v]]), ob, lim); },
      orderBy: function (f, d) { return query(path, wh, ob.concat([[f, d || 'asc']]), lim); },
      limit: function (n) { return query(path, wh, ob, n); },
      doc: function (id) { return docRef(path + '/' + (id || rid(20))); },
      add: function (data) { var r = docRef(path + '/' + rid(20)); return r.set(data).then(function () { return r; }); },
      get: function () {
        if (!okPath(path, false)) return Promise.reject(err('invalid_argument', 'path'));
        return readTopic(NS + 'db/' + path + '/+', true).then(function (g) { return run(merged(g)); });
      },
      onSnapshot: function (fn) {
        var cur = {}, t = NS + 'db/' + path + '/+', tm = 0;
        var h = function (topic, o) { var rel = topic.slice((NS + 'db/').length); if (o && 'v' in o) cur[rel] = o.v; else delete cur[rel]; clearTimeout(tm); tm = setTimeout(function () { fn(run(merged(cur))); }, 50); };
        this.get().then(function (s) { s.docs.forEach(function (d) { cur[path + '/' + d.id] = d.data(); }); fn(s); sub(t, h); }, function () {});
        return function () { unsub(t, h); };
      }
    });
  }
  var dbApi = frozen({
    doc: function (p) { return docRef(p); },
    collection: function (p) { return query(p, [], [], null); }
  });

  /* ---------- user ---------- */
  function profile(id) { var n = nameCache[id] || ''; return frozen({ id: id, name: n, avatarUrl: avatarOf(id, n), color: colorOf(id), email: null, isMe: id === UID, guest: false, roles: null }); }
  var userApi = frozen({
    isOwner: function () { return Promise.resolve(false); },
    canEdit: function () { return Promise.resolve(false); },
    can: function (n) { return Promise.resolve(n === 'data.write'); },
    id: function () { return Promise.resolve(UID); },
    name: function () { return Promise.resolve(NAME); },
    avatarUrl: function () { return Promise.resolve(avatarOf(UID, NAME)); },
    email: function () { return Promise.resolve(null); },
    me: function () { return Promise.resolve(frozen({ id: UID, name: NAME, avatarUrl: avatarOf(UID, NAME), color: colorOf(UID), email: null, isOwner: false, canEdit: false })); },
    search: function () { return Promise.resolve([]); },
    profiles: function (ids) {
      maybeAskName();
      ids = Array.isArray(ids) ? ids : [ids];
      ids = ids.filter(function (x, i) { return typeof x === 'string' && ids.indexOf(x) === i; });
      var miss = ids.filter(function (id) { return !(id in nameCache) && /^u_[a-z0-9]{8,40}$/.test(id); }).slice(0, 60);
      var finish = function () { var o = {}; ids.forEach(function (id) { o[id] = profile(id); }); return o; };
      if (!miss.length || !isConn) return Promise.resolve(finish());
      return new Promise(function (res) {
        var ts = miss.map(function (id) { return NS + 'u/' + id; }), done = false;
        var h = function (topic, o) { var id = topic.split('/').pop(); if (o && typeof o.name === 'string') nameCache[id] = cleanName(o.name); };
        ts.forEach(function (t) { subs[t] = subs[t] || new Set(); subs[t].add(h); });
        var fin = function () { if (done) return; done = true; ts.forEach(function (t) { unsub(t, h); }); miss.forEach(function (id) { if (!(id in nameCache)) nameCache[id] = ''; }); res(finish()); };
        client.subscribe(ts, { qos: 0 }, function () { setTimeout(fin, 500); });
        setTimeout(fin, 2500);
      });
    }
  });

  /* ---------- 名前を決める小さなシート（初めて部屋に入るときだけ） ---------- */
  var asked = false;
  function maybeAskName() {
    if (asked || lsGet('gg_name_ok') || !document.body) return; asked = true;
    var css = '#ggName{position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:2147483000;width:min(92vw,380px);background:#fff;color:#2a1630;border-radius:20px;box-shadow:0 12px 40px rgba(40,10,40,.35);padding:14px 14px 12px;font:600 15px/1.4 system-ui,-apple-system,"Hiragino Sans",sans-serif;animation:ggIn .25s ease-out}'
      + '@keyframes ggIn{from{transform:translate(-50%,30px);opacity:0}}@media (prefers-reduced-motion:reduce){#ggName{animation:none}}'
      + '#ggName p{margin:0 0 8px}#ggName small{display:block;font-weight:500;color:#7a6280;margin-top:6px;font-size:12px}#ggName div{display:flex;gap:8px}'
      + '#ggName input{flex:1;min-width:0;font:600 16px system-ui,sans-serif;padding:10px 12px;border:2px solid #f0d4e4;border-radius:12px;color:inherit;background:#fff8fb}'
      + '#ggName button{min-height:44px;padding:0 16px;border:0;border-radius:12px;background:#ff4f86;color:#fff;font:800 15px system-ui,sans-serif;cursor:pointer}#ggName input:focus-visible,#ggName button:focus-visible{outline:3px solid #3d7bff;outline-offset:2px}';
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    var el = document.createElement('form'); el.id = 'ggName'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'オンラインで使う名前');
    el.innerHTML = '<p>オンラインで表示する名前</p><div><input id="ggNameIn" maxlength="12" autocomplete="off" enterkeyhint="done"><button type="submit">OK</button></div><small>本名は入れないでね。名前はトップページでいつでも変えられます</small>';
    document.body.appendChild(el);
    var inp = el.querySelector('input'); inp.value = NAME;
    var close = function () { if (el.parentNode) el.parentNode.removeChild(el); };
    el.addEventListener('submit', function (e) { e.preventDefault(); setName(inp.value || NAME); close(); });
    /* 答えずに閉じた時は 'auto'（もう聞かない。名前は自動のまま。自分で決めた時の '1' と分ける。トップページが読む） */
    setTimeout(function () { if (document.activeElement !== inp && el.parentNode) { if (!lsGet('gg_name_ok')) lsSet('gg_name_ok', 'auto'); close(); } }, 12000);
  }

  /* ---------- 公開API ---------- */
  var started = false;
  function start() { if (started) return; started = true; connect(); }
  var api = { room: function () { start(); return roomApi || buildRoomApi(); }, db: function () { start(); return dbApi; }, user: function () { start(); return userApi; } };
  window.claude = Object.freeze({
    use: function (n) {
      return new Promise(function (res) { setTimeout(function () { res(api[n] ? api[n]() : null); }, 0); });
    }
  });
  window.ggNet = { setName: setName, name: function () { return NAME; }, uid: UID, peer: PEER, connected: function () { return isConn; }, ns: NS };
})();
