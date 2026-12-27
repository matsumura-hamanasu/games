/* グミゲーム「データ引きつぎ」
   iPhone では Safari とホーム画面に追加したアプリで保存場所（localStorage）が別になる。機種変更でも消える。
   このスクリプトは、この端末に保存されている全グミゲームの進み具合をまとめて別の場所へ移す。
     ・6けたの「引きつぎ番号」: 公開MQTTブローカーに暗号化して一時保存（retained、10分で無効、受け取ったら消す）
     ・「引きつぎコード」: 文字列をコピーして、相手側ではりつける（同じiPhone内ならネットなしでも移せる）
   受け取る側は、入るデータといまのデータを見比べて確認してから上書きし、再読み込みする。上書き前のデータは「もとにもどす」で戻せる。
   入口: ポータルのボタン、各ゲームの「他のグミゲームで遊ぶ」シート、ホーム画面アプリを初めて開いた時の案内、?xfer=1。
   ゲーム本体は書きかえない。読み書きするのは localStorage だけ。 */
(function () {
  'use strict';
  if (window.ggTransfer) return;
  var Q = new URLSearchParams(location.search);
  var BROKERS = Q.get('broker') ? Q.get('broker').split(',') : [
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://broker.emqx.io:8084/mqtt',
    'wss://test.mosquitto.org:8081/mqtt'
  ];
  var NS = (Q.get('xns') || 'gumigames-k7q2') + '/xfer/';
  var APP = String(window.GG_APP || 'portal').replace(/[^a-z0-9_-]/gi, '');
  var TTL = 10 * 60e3;
  var FONT = '"M PLUS Rounded 1c",system-ui,"Hiragino Sans",sans-serif';
  var BASE = APP === 'portal' ? './' : '../';
  /* 端末ごとのID（オンライン対戦で同じ人が2台に分かれないよう、移さない） */
  var SKIP = /^(gg_uid|ggfb_uid|ggxfer_.*)$/;
  var GAMES = [
    { p: 'gummy-game', n: 'グミ・ショット', c: '#ff5f6d', keys: /^(gs3|gummySnd)/, all: 184 },
    { p: 'gummy-fps', n: 'グミファイト', c: '#3d7bff', keys: /^gummybr-/ },
    { p: 'gumi-bridge', n: 'グミのびーる橋', c: '#ffb81c', keys: /^gumi-bridge/, all: 168 },
    { p: 'gummy-stick', n: 'くっつきグミ', c: '#8a5cff', keys: /^kuttsuki-gummy/, all: 200 },
    { p: 'gummy-escape', n: 'ぷるぷる脱出', c: '#1fb3c9', keys: /^purupuru-escape/, all: 88 }
  ];
  var HOME = { 'gummy-fps': 'title' };

  /* ---------- 保存データ ---------- */
  function LS() { try { return window.localStorage; } catch (e) { return null; } }
  function snapshot() {
    var s = LS(), d = {}; if (!s) return d;
    for (var i = 0; i < s.length; i++) { var k = s.key(i); if (k == null || SKIP.test(k)) continue; var v = s.getItem(k); if (v != null) d[k] = v; }
    return d;
  }
  function J(d, k) { try { return JSON.parse(d[k] || 'null'); } catch (e) { return null; } }
  function cnt(o) { return o && typeof o === 'object' ? Object.keys(o).filter(function (k) { return /^\d+$/.test(k) && o[k]; }).length : 0; }
  /* ポータルの「○/○ クリア」と同じ読み方 */
  var PROG = {
    'gummy-game': function (d) { return cnt(J(d, 'gs3')); },
    'gummy-fps': function (d) { var s = J(d, 'gummybr-stats'); return s && s.g ? s.g | 0 : (J(d, 'gummybr-best') ? 1 : 0); },
    'gumi-bridge': function (d) { return cnt(J(d, 'gumi-bridge')); },
    'gummy-stick': function (d) { return cnt((J(d, 'kuttsuki-gummy-v1') || {}).stars); },
    'gummy-escape': function (d) { return cnt((J(d, 'purupuru-escape') || {}).cleared); }
  };
  function prog(g, d) { var n = 0; try { n = PROG[g.p](d) || 0; } catch (e) {} var has = Object.keys(d).some(function (k) { return g.keys.test(k); }); return { n: n, has: has || n > 0 }; }
  function progText(g, p) { if (!p.has) return 'データなし'; if (!p.n) return 'あそんだ記録あり'; return g.all ? p.n + '面クリア' : p.n + '回プレイ'; }
  function hasGameData(d) { d = d || snapshot(); return GAMES.some(function (g) { return prog(g, d).has; }); }
  /* 進んだ記録があるか（ゲームは開いただけで空の保存を作ることがあるので、クリア数などで見る） */
  function hasProgress(d) { d = d || snapshot(); return GAMES.some(function (g) { return prog(g, d).n > 0; }); }

  /* ---------- 文字列化（圧縮 → base64url）と暗号化 ---------- */
  function b64u(u8) { var s = ''; for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function unb64u(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  function pipe(u8, T) { var st = new Blob([u8]).stream().pipeThrough(new T('deflate-raw')); return new Response(st).arrayBuffer().then(function (b) { return new Uint8Array(b); }); }
  function pack(obj) {
    var raw = new TextEncoder().encode(JSON.stringify(obj));
    if (window.CompressionStream) return pipe(raw, CompressionStream).then(function (z) { return 'z' + b64u(z); }).catch(function () { return 'j' + b64u(raw); });
    return Promise.resolve('j' + b64u(raw));
  }
  function unpack(s) {
    s = String(s || '').trim();
    var f = s.charAt(0), body = s.slice(1);
    return Promise.resolve().then(function () {
      var u = unb64u(body);
      if (f === 'z') { if (!window.DecompressionStream) throw new Error('old'); return pipe(u, DecompressionStream); }
      if (f === 'j') return u;
      throw new Error('fmt');
    }).then(function (u) { return JSON.parse(new TextDecoder().decode(u)); });
  }
  var CODE_HEAD = 'GUMI1.';
  function sha(s) { return crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(function (b) { return new Uint8Array(b); }); }
  function hex(u) { return Array.prototype.map.call(u, function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }
  function topicOf(num) { return sha('gumi-xfer-topic|' + num).then(function (h) { return NS + hex(h).slice(0, 24); }); }
  function keyOf(num) { return sha('gumi-xfer-key|' + num).then(function (h) { return crypto.subtle.importKey('raw', h, 'AES-GCM', false, ['encrypt', 'decrypt']); }); }
  function seal(num, text) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return keyOf(num).then(function (k) { return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, new TextEncoder().encode(text)); })
      .then(function (ct) { return JSON.stringify({ v: 1, iv: b64u(iv), c: b64u(new Uint8Array(ct)) }); });
  }
  function open_(num, payload) {
    var o = JSON.parse(payload);
    return keyOf(num).then(function (k) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(o.iv) }, k, unb64u(o.c)); })
      .then(function (pt) { return new TextDecoder().decode(pt); });
  }
  function makeBundle() { return { v: 1, at: Date.now(), from: APP, d: snapshot() }; }
  function okBundle(b) { return b && b.v === 1 && b.d && typeof b.d === 'object' && !Array.isArray(b.d); }

  /* ---------- MQTT ---------- */
  var conns = null;
  function rid(n) { var s = '', a = 'abcdefghijkmnpqrstuvwxyz23456789', r = crypto.getRandomValues(new Uint8Array(n)); for (var i = 0; i < n; i++) s += a[r[i] % a.length]; return s; }
  function loadMqtt() {
    if (window.mqtt) return Promise.resolve();
    return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = BASE + 'net/mqtt.min.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
  }
  function brokers() {
    if (conns) return Promise.resolve(conns);
    return loadMqtt().then(function () {
      if (conns) return conns;
      conns = BROKERS.map(function (url) {
        var c = window.mqtt.connect(url, { clientId: 'ggx_' + rid(10), clean: true, keepalive: 30, connectTimeout: 8000, reconnectPeriod: 4000, protocolVersion: 4 });
        c.on('error', function () {});
        c.on('message', function (t, buf, pk) { handlers.forEach(function (h) { h(t, buf, pk, c); }); });
        return c;
      });
      return conns;
    });
  }
  var handlers = [];
  function onConn(c, f) { if (c.connected) f(); else c.once('connect', f); }
  function pubAll(topic, payload, retain) {
    return brokers().then(function (cs) {
      return new Promise(function (res) {
        var done = false, left = cs.length;
        var t = setTimeout(function () { if (!done) { done = true; res(false); } }, 12000);
        cs.forEach(function (c) {
          onConn(c, function () {
            c.publish(topic, payload, { qos: 1, retain: !!retain }, function (err) {
              left--;
              if (!err && !done) { done = true; clearTimeout(t); res(true); }
              else if (left <= 0 && !done) { done = true; clearTimeout(t); res(false); }
            });
          });
        });
      });
    });
  }
  function subAll(topic) { return brokers().then(function (cs) { cs.forEach(function (c) { function go() { c.subscribe(topic, { qos: 1 }); } onConn(c, go); c.on('connect', go); }); return cs; }); }
  function unsubAll(topic) { if (conns) conns.forEach(function (c) { try { c.unsubscribe(topic); } catch (e) {} }); }

  /* 送る側: 番号を作って暗号化したデータを置く。受け取られたら ok が来る */
  var sending = null;
  function startSend(onState) {
    stopSend();
    var num = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
    var me = { num: num, exp: Date.now() + TTL, topic: '', done: false };
    sending = me;
    return Promise.all([topicOf(num), pack(makeBundle())]).then(function (a) {
      me.topic = a[0];
      return seal(num, JSON.stringify({ exp: me.exp, z: a[1] }));
    }).then(function (payload) {
      if (sending !== me) return;
      handlers.push(me.h = function (t, buf) {
        if (t !== me.topic + '/ok' || me.done) return;
        me.done = true; clearRetained(me.topic); onState('got');
      });
      return subAll(me.topic + '/ok').then(function () { return pubAll(me.topic, payload, true); }).then(function (ok) {
        if (sending !== me) return;
        onState(ok ? 'ready' : 'fail', me);
        me.timer = setTimeout(function () { if (!me.done) { clearRetained(me.topic); onState('expired'); } }, TTL);
      });
    }).catch(function () { onState('fail', me); });
  }
  function stopSend() {
    var s = sending; sending = null; if (!s) return;
    clearTimeout(s.timer); if (s.h) handlers = handlers.filter(function (h) { return h !== s.h; });
    if (s.topic) { unsubAll(s.topic + '/ok'); if (!s.done) clearRetained(s.topic); }
  }
  function clearRetained(topic) { pubAll(topic, '', true); }

  /* 受け取る側: 番号から場所を出して、置いてあるデータを読む */
  function fetchByNumber(num) {
    return topicOf(num).then(function (topic) {
      return new Promise(function (res, rej) {
        var got = false, h;
        var t = setTimeout(function () { fin(); rej(new Error('notfound')); }, 9000);
        function fin() { clearTimeout(t); handlers = handlers.filter(function (x) { return x !== h; }); unsubAll(topic); }
        handlers.push(h = function (tp, buf) {
          if (tp !== topic || got || !buf || !buf.length) return;
          open_(num, String(buf)).then(function (txt) {
            if (got) return;
            var o = JSON.parse(txt);
            if (!o || !(o.exp > Date.now())) { clearRetained(topic); return; }
            got = true; fin(); res({ z: o.z, topic: topic });
          }).catch(function () {});
        });
        subAll(topic).catch(function (e) { fin(); rej(e); });
      });
    }).then(function (r) { return unpack(r.z).then(function (b) { if (!okBundle(b)) throw new Error('fmt'); b._topic = r.topic; return b; }); });
  }
  function fetchByCode(code) {
    code = String(code || '').replace(/\s+/g, '');
    var i = code.indexOf(CODE_HEAD); if (i < 0) return Promise.reject(new Error('fmt'));
    return unpack(code.slice(i + CODE_HEAD.length)).then(function (b) { if (!okBundle(b)) throw new Error('fmt'); return b; });
  }
  function makeCode() { return pack(makeBundle()).then(function (z) { return CODE_HEAD + z; }); }

  /* 遊び始めた作の印 gg_played {作:1} は全作で1つのキーなので、丸ごと入れかえると、来たデータにない作（この端末のデータが残る作）の印まで消える。
     来た印に、この端末の印を足す。ただし、この端末のクリアが来たデータで0に置きかわる作は足さない（つづきが無いのに「つづき」と出さない）。
     足すものがなければ null（来たデータのまま） */
  function mergePlayed(mine, inc) {
    function marks(d) {
      var o = J(d, 'gg_played'), r = {};
      GAMES.forEach(function (g) { if (o && typeof o === 'object' && o[g.p] === 1) r[g.p] = 1; });
      return r;
    }
    var m = marks(mine), r = marks(inc), last = J(mine, 'gg_last'), add = false;
    GAMES.forEach(function (g) {
      if (r[g.p] || !(m[g.p] || (last && last.g === g.p))) return;
      var c = prog(g, inc); if (c.has && !c.n && prog(g, mine).n) return;
      r[g.p] = 1; add = true;
    });
    return add ? JSON.stringify(r) : null;
  }
  /* 上書き: いまのデータを控えてから入れかえ、再読み込み。読み込み中にゲームが古いデータを書き戻さないよう、この後の保存は止める */
  function apply(b) {
    var s = LS(); if (!s) return false;
    var before = snapshot();
    try { s.setItem('ggxfer_backup', JSON.stringify({ at: Date.now(), d: before })); } catch (e) {}
    var incoming = b.d;
    try {
      /* 来たデータにあるゲームは、そのゲームの古いキーを先に消す（残りがまざらないように） */
      GAMES.forEach(function (g) {
        if (!Object.keys(incoming).some(function (k) { return g.keys.test(k); })) return;
        Object.keys(before).forEach(function (k) { if (g.keys.test(k)) s.removeItem(k); });
      });
      Object.keys(incoming).forEach(function (k) { if (!SKIP.test(k) && typeof incoming[k] === 'string') s.setItem(k, incoming[k]); });
      var pl = mergePlayed(before, incoming); if (pl) s.setItem('gg_played', pl);
    } catch (e) {
      restore(before); return false;
    }
    if (b._topic) { pubAll(b._topic + '/ok', '1', false); clearRetained(b._topic); }
    freeze();
    return true;
  }
  function restore(d) {
    var s = LS(); if (!s) return;
    Object.keys(snapshot()).forEach(function (k) { s.removeItem(k); });
    Object.keys(d).forEach(function (k) { try { s.setItem(k, d[k]); } catch (e) {} });
  }
  function backup() { try { var o = JSON.parse(LS().getItem('ggxfer_backup') || 'null'); return o && o.d && Date.now() - o.at < 30 * 864e5 ? o : null; } catch (e) { return null; } }
  function freeze() {
    try { var P = Storage.prototype, noop = function () {}; P.setItem = noop; P.removeItem = noop; P.clear = noop; } catch (e) {}
  }
  function reloadSoon() { setTimeout(function () { location.replace(location.pathname + location.search.replace(/([?&])xfer=1&?/, '$1').replace(/[?&]$/, '') + location.hash); }, 1300); }

  /* ---------- 見た目 ---------- */
  var css = '' +
    '.ggx-back{position:fixed;inset:0;z-index:2147483003;background:rgba(30,12,36,.42);opacity:0;transition:opacity .2s}.ggx-back.on{opacity:1}' +
    '.ggx-sheet{position:fixed;left:0;right:0;bottom:0;z-index:2147483004;max-width:520px;margin:0 auto;max-height:min(90vh,760px);max-height:min(90dvh,760px);display:flex;flex-direction:column;background:#fff8fb;color:#2a1630;border-radius:24px 24px 0 0;box-shadow:0 -8px 30px rgba(30,12,36,.25);transform:translateY(105%);transition:transform .32s cubic-bezier(.23,1,.32,1);font:500 15px/1.5 ' + FONT + ';padding-bottom:env(safe-area-inset-bottom,0px);text-align:left}' +
    '.ggx-sheet.on{transform:none}.ggx-sheet *{box-sizing:border-box}.ggx-sheet [hidden]{display:none!important}' +
    '.ggx-grab{width:44px;height:5px;border-radius:3px;background:#e7cfdc;margin:8px auto 0;flex:none}' +
    '.ggx-hd{display:flex;align-items:center;gap:8px;padding:8px 8px 4px 18px;flex:none;touch-action:none}' +
    '.ggx-hd h2{flex:1;margin:0;font-size:19px;font-weight:800}' +
    '.ggx-x{width:44px;height:44px;border:0;border-radius:50%;background:transparent;color:#7a6280;cursor:pointer;display:grid;place-items:center;flex:none}.ggx-x svg{width:22px;height:22px}' +
    '.ggx-tabs{display:flex;gap:4px;margin:2px 14px 0;padding:4px;background:#f6e3ee;border-radius:999px;flex:none}' +
    '.ggx-tab{flex:1;height:42px;padding:0 4px;border:0;border-radius:999px;background:transparent;color:#7a6280;font:800 15px/1 ' + FONT + ';cursor:pointer;white-space:nowrap;transition:background .15s,color .15s}' +
    '.ggx-tab[aria-selected=true]{background:#fff;color:#2a1630;box-shadow:0 2px 0 rgba(42,22,48,.08)}' +
    '.ggx-body{overflow:auto;padding:14px 16px 16px;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}' +
    '.ggx-lead{margin:0 0 12px;color:#5a4060;font-size:14px;line-height:1.6}' +
    '.ggx-list{display:grid;gap:6px;margin:0 0 14px;padding:10px 12px;background:#fff;border-radius:18px;box-shadow:0 3px 0 #f2cfe0}' +
    '.ggx-row{display:flex;align-items:center;gap:10px;min-height:28px;font-size:14px}.ggx-row i{width:12px;height:12px;border-radius:50%;flex:none}' +
    '.ggx-row b{flex:1;font-weight:800}.ggx-row span{color:#7a6280;font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums}' +
    '.ggx-row .up{color:#e0337a}.ggx-row .arr{color:#b79bb5;margin:0 4px}' +
    '.ggx-btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:54px;padding:0 18px;border:0;border-radius:999px;background:#ff4f86;color:#fff;font:800 17px/1.2 ' + FONT + ';box-shadow:0 4px 0 #d9336a;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:transform .12s,box-shadow .12s;touch-action:manipulation}' +
    '.ggx-btn:active{transform:translateY(3px);box-shadow:0 1px 0 #d9336a}.ggx-btn:disabled{opacity:.5}' +
    '.ggx-btn.sub{background:#fff;color:#2a1630;box-shadow:0 3px 0 #f0d4e4,inset 0 0 0 2px #f0d4e4;font-size:15px;min-height:48px}.ggx-btn.sub:active{box-shadow:0 1px 0 #f0d4e4,inset 0 0 0 2px #f0d4e4}' +
    '.ggx-btn svg{width:20px;height:20px;flex:none}' +
    '.ggx-gap{height:10px}.ggx-or{display:flex;align-items:center;gap:10px;margin:16px 0 10px;color:#9a8098;font-size:12px;font-weight:800}.ggx-or::before,.ggx-or::after{content:"";flex:1;height:2px;background:#f0d4e4;border-radius:1px}' +
    '.ggx-num{margin:4px 0 6px;text-align:center;font:900 46px/1.1 ' + FONT + ';letter-spacing:.08em;font-variant-numeric:tabular-nums;color:#2a1630;user-select:all;-webkit-user-select:all}' +
    '.ggx-num span{display:inline-block;animation:ggxPop .42s cubic-bezier(.34,1.56,.64,1) backwards}' +
    '@keyframes ggxPop{from{transform:scale(.3) translateY(10px);opacity:0}}' +
    '.ggx-sub{margin:0 0 12px;text-align:center;color:#7a6280;font-size:13px;font-weight:700}' +
    '.ggx-card{padding:16px 14px 14px;margin:0 0 12px;background:#fff;border-radius:22px;box-shadow:0 3px 0 #f2cfe0}' +
    '.ggx-wait{display:flex;align-items:center;justify-content:center;gap:8px;color:#7a6280;font-size:14px;font-weight:700}' +
    '.ggx-wait i{width:8px;height:8px;border-radius:50%;background:#ff8fb1;animation:ggxDot 1s infinite}.ggx-wait i:nth-child(2){animation-delay:.15s}.ggx-wait i:nth-child(3){animation-delay:.3s}' +
    '@keyframes ggxDot{0%,80%,100%{transform:scale(.6);opacity:.5}40%{transform:scale(1);opacity:1}}' +
    '.ggx-in{display:block;width:100%;height:64px;padding:0 10px;border:3px solid #f0d4e4;border-radius:20px;background:#fff;color:#2a1630;font:900 34px/1 ' + FONT + ';letter-spacing:.3em;text-align:center;outline:none;font-variant-numeric:tabular-nums}' +
    '.ggx-in:focus{border-color:#ff8fb1}.ggx-in::placeholder{color:#e3cdd9;letter-spacing:.3em}' +
    '.ggx-ta{display:block;width:100%;height:84px;padding:10px 12px;border:2px solid #f0d4e4;border-radius:16px;background:#fff;color:#2a1630;font:500 16px/1.4 ui-monospace,monospace;outline:none;resize:none;word-break:break-all}' +
    '.ggx-ta:focus{border-color:#ff8fb1}' +
    '.ggx-err{min-height:20px;margin:8px 0 0;color:#d92a5c;font-size:13px;font-weight:800;text-align:center}' +
    '.ggx-warn{margin:0 0 12px;padding:10px 12px;border-radius:14px;background:#fff1d6;color:#7a4b00;font-size:13px;font-weight:700;line-height:1.55}' +
    '.ggx-tip{margin:14px 0 0;padding:10px 12px;border-radius:14px;background:#f6e3ee;color:#5a4060;font-size:13px;line-height:1.6}.ggx-tip b{color:#2a1630}' +
    '.ggx-done{text-align:center;padding:18px 0 8px}.ggx-done .ok{display:inline-grid;place-items:center;width:76px;height:76px;border-radius:50%;background:#3cc26b;color:#fff;animation:ggxPop .5s cubic-bezier(.34,1.56,.64,1)}' +
    '.ggx-done .ok svg{width:40px;height:40px}.ggx-done h3{margin:12px 0 4px;font-size:20px}.ggx-done p{margin:0;color:#7a6280;font-size:14px}' +
    '.ggx-link{display:block;margin:14px auto 0;padding:8px 10px;border:0;background:none;color:#7a6280;font:700 13px/1.3 ' + FONT + ';text-decoration:underline;cursor:pointer}' +
    '.ggx-toast{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 24px);z-index:2147483005;transform:translate(-50%,20px);opacity:0;padding:10px 16px;border-radius:999px;background:#2a1630;color:#fff;font:700 14px/1.3 ' + FONT + ';transition:transform .25s cubic-bezier(.23,1,.32,1),opacity .2s;pointer-events:none;max-width:90vw;text-align:center}.ggx-toast.on{transform:translate(-50%,0);opacity:1}' +
    /* ホーム画面アプリを初めて開いた時の案内 */
    '.ggx-nag{position:fixed;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom,0px) + 14px);z-index:2147482995;max-width:440px;margin:0 auto;display:flex;align-items:center;gap:10px;padding:10px 8px 10px 14px;border-radius:20px;background:#fff;color:#2a1630;box-shadow:0 4px 0 rgba(42,22,48,.16),0 10px 24px rgba(42,22,48,.22);font:500 13px/1.4 ' + FONT + ';animation:ggxUp .4s cubic-bezier(.23,1,.32,1)}' +
    '.ggx-nag[hidden]{display:none}.ggx-nag b{display:block;font-size:14px;font-weight:800}.ggx-nag .tx{flex:1;min-width:0}' +
    '.ggx-nag .go{flex:none;height:40px;padding:0 14px;border:0;border-radius:999px;background:#ff4f86;color:#fff;font:800 14px/1 ' + FONT + ';box-shadow:0 3px 0 #d9336a;cursor:pointer}' +
    '.ggx-nag .no{flex:none;width:36px;height:40px;border:0;background:none;color:#9a8098;cursor:pointer;display:grid;place-items:center}.ggx-nag .no svg{width:18px;height:18px}' +
    '@keyframes ggxUp{from{transform:translateY(30px);opacity:0}}' +
    '.ggx-sheet button:focus-visible,.ggx-nag button:focus-visible{outline:3px solid #3d7bff;outline-offset:2px}' +
    '@media (prefers-reduced-motion:reduce){.ggx-sheet,.ggx-back{transition:none}.ggx-num span,.ggx-done .ok,.ggx-nag{animation:none}}';

  var ICO = {
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="3"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
    paste: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"><rect x="5" y="5" width="14" height="16" rx="3"/><path d="M9 5V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1M9 11h6M9 15h4"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
    get: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6"/></svg>',
    swap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h13l-3-3M20 16H7l3 3"/></svg>'
  };
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function btn(c, ico, text, fn) { var b = el('button', c); b.type = 'button'; if (ico) b.innerHTML = ico; b.appendChild(el('span', '', text)); b.addEventListener('click', fn); return b; }

  var AC = null;
  function snd(kind) {
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)();
      if (AC.state === 'suspended') AC.resume();
      var t = AC.currentTime;
      var notes = kind === 'win' ? [660, 880, 1320] : kind === 'err' ? [300, 220] : [660, 990];
      notes.forEach(function (f, i) {
        var o = AC.createOscillator(), g = AC.createGain(), s = t + i * (kind === 'win' ? .09 : .06);
        o.type = kind === 'err' ? 'triangle' : 'sine'; o.frequency.setValueAtTime(f, s);
        g.gain.setValueAtTime(.0001, s); g.gain.exponentialRampToValueAtTime(.12, s + .01); g.gain.exponentialRampToValueAtTime(.0001, s + .16);
        o.connect(g); g.connect(AC.destination); o.start(s); o.stop(s + .18);
      });
    } catch (e) {}
    try { navigator.vibrate && navigator.vibrate(kind === 'win' ? [10, 40, 20] : kind === 'err' ? [30, 30, 30] : 8); } catch (e) {}
  }

  var back, sheet, body, tabBtns = {}, cur = 'send', isOpen = false, toastEl, lastFocus, view = null, cdTimer = 0;
  function toast(t) { toastEl.textContent = t; toastEl.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(function () { toastEl.classList.remove('on'); }, 2800); }
  function build() {
    if (sheet) return;
    var st = el('style'); st.textContent = css; document.head.appendChild(st);
    toastEl = el('div', 'ggx-toast'); toastEl.setAttribute('role', 'status'); document.body.appendChild(toastEl);
    back = el('div', 'ggx-back'); back.hidden = true; back.addEventListener('click', close);
    sheet = el('div', 'ggx-sheet'); sheet.hidden = true;
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-labelledby', 'ggx-h');
    sheet.appendChild(el('div', 'ggx-grab'));
    var hd = el('div', 'ggx-hd'); var h = el('h2', '', 'データ引きつぎ'); h.id = 'ggx-h'; hd.appendChild(h);
    var x = el('button', 'ggx-x'); x.type = 'button'; x.setAttribute('aria-label', 'とじる'); x.innerHTML = ICO.x; x.addEventListener('click', close); hd.appendChild(x);
    sheet.appendChild(hd);
    var tabs = el('div', 'ggx-tabs'); tabs.setAttribute('role', 'tablist');
    [['send', 'ここから送る'], ['get', 'ここに受け取る']].forEach(function (a) {
      var b = el('button', 'ggx-tab', a[1]); b.type = 'button'; b.setAttribute('role', 'tab');
      b.addEventListener('click', function () { if (cur !== a[0]) { snd('tap'); show(a[0]); } });
      tabBtns[a[0]] = b; tabs.appendChild(b);
    });
    sheet.appendChild(tabs);
    body = el('div', 'ggx-body'); sheet.appendChild(body);
    document.body.appendChild(back); document.body.appendChild(sheet);
    /* 下にスワイプでとじる */
    var y0 = null, dy = 0, t0 = 0;
    [sheet.querySelector('.ggx-grab'), hd].forEach(function (hh) {
      hh.style.touchAction = 'none';
      hh.addEventListener('pointerdown', function (e) { if (e.target.closest('.ggx-x')) return; y0 = e.clientY; dy = 0; t0 = performance.now(); sheet.style.transition = 'none'; hh.setPointerCapture && hh.setPointerCapture(e.pointerId); });
      hh.addEventListener('pointermove', function (e) { if (y0 == null) return; var d = e.clientY - y0; dy = Math.max(0, d); sheet.style.transform = 'translateY(' + (d < 0 ? d * .2 : dy) + 'px)'; });
      function up() { if (y0 == null) return; y0 = null; sheet.style.transition = ''; var v = dy / Math.max(1, performance.now() - t0); sheet.style.transform = ''; if (dy > 110 || v > .6) close(); }
      hh.addEventListener('pointerup', up); hh.addEventListener('pointercancel', up);
    });
    document.addEventListener('keydown', function (e) { if (isOpen && e.key === 'Escape') close(); });
    /* ゲーム側のタップ・キー処理へ伝わらないようにする */
    ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'click', 'keydown', 'keyup'].forEach(function (ev) {
      [back, sheet].forEach(function (n) { n.addEventListener(ev, function (e) { if (ev === 'keydown' && e.key === 'Escape') return; e.stopPropagation(); }, ev.indexOf('touch') === 0 ? { passive: true } : false); });
    });
  }
  function isStandalone() { return navigator.standalone === true || (window.matchMedia && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches)); }
  function where() { return isStandalone() ? 'ホーム画面のアプリ' : 'ブラウザ（Safari など）'; }
  function other() { return isStandalone() ? 'Safari' : 'ホーム画面のアプリ'; }

  function listRows(d, cmp) {
    var box = el('div', 'ggx-list');
    GAMES.forEach(function (g) {
      var p = prog(g, d);
      if (cmp && !p.has) return;
      var r = el('div', 'ggx-row'); var i = el('i'); i.style.background = g.c; r.appendChild(i); r.appendChild(el('b', '', g.n));
      if (cmp) {
        var now = prog(g, cmp), s = el('span');
        s.appendChild(document.createTextNode(progText(g, now))); s.appendChild(el('span', 'arr', '→'));
        var nx = el('span', p.n > now.n ? 'up' : '', progText(g, p)); s.appendChild(nx); r.appendChild(s);
      } else r.appendChild(el('span', '', progText(g, p)));
      box.appendChild(r);
    });
    if (!box.children.length) { var r = el('div', 'ggx-row'); r.appendChild(el('b', '', 'ゲームのデータはありません')); box.appendChild(r); }
    return box;
  }
  function clear() { clearInterval(cdTimer); body.textContent = ''; }
  function show(tab) {
    cur = tab; view = tab;
    Object.keys(tabBtns).forEach(function (k) { tabBtns[k].setAttribute('aria-selected', k === tab ? 'true' : 'false'); });
    if (tab === 'send') { stopSend(); renderSend(); } else { stopSend(); renderGet(); }
    body.scrollTop = 0;
  }

  /* ---- 送る ---- */
  function renderSend() {
    clear();
    var d = snapshot();
    body.appendChild(el('p', 'ggx-lead', hasGameData(d) ? 'この' + where() + 'に入っている全ゲームの進み具合を、' + other() + 'や別のスマホへ移します。'
      : 'この' + where() + 'には、まだ送るデータがありません。ゲームを1回遊ぶと送れます。もらう時は、上の「ここに受け取る」へ。'));
    body.appendChild(listRows(d));
    var go = btn('ggx-btn', ICO.send, '引きつぎ番号を出す', function () { snd('tap'); renderNumber(); });
    if (!hasGameData(d)) go.disabled = true;
    body.appendChild(go);
    body.appendChild(el('div', 'ggx-or', 'ネットがない時・番号がうまくいかない時'));
    var cp = btn('ggx-btn sub', ICO.copy, '引きつぎコードをコピー', function () {
      snd('tap');
      makeCode().then(function (code) { return copyText(code); }).then(function (ok) {
        if (ok) { toast('コピーしました'); renderCopied(); } else toast('コピーできませんでした');
      });
    });
    if (!hasGameData(d)) cp.disabled = true;
    body.appendChild(cp);
    var tip = el('p', 'ggx-tip');
    tip.innerHTML = '<b>同じiPhoneで</b>Safari とホーム画面のアプリの間で移すなら、コードをコピー →もう片方で「ここに受け取る」→「はりつけ」がいちばんかんたんです。';
    body.appendChild(tip);
  }
  function renderCopied() {
    clear();
    var dn = el('div', 'ggx-done'); var ok = el('div', 'ok'); ok.innerHTML = ICO.copy; dn.appendChild(ok);
    dn.appendChild(el('h3', '', 'コードをコピーしました'));
    dn.appendChild(el('p', '', other() + 'でグミゲームを開き、「データ引きつぎ」→「ここに受け取る」→「コードをはりつけ」をおしてね。'));
    body.appendChild(dn);
    body.appendChild(el('div', 'ggx-gap'));
    body.appendChild(btn('ggx-btn sub', null, 'もどる', function () { snd('tap'); renderSend(); }));
  }
  function renderNumber() {
    clear();
    var card = el('div', 'ggx-card');
    card.appendChild(el('p', 'ggx-sub', '引きつぎ番号'));
    var num = el('div', 'ggx-num'); num.setAttribute('aria-live', 'polite'); card.appendChild(num);
    var sub = el('p', 'ggx-sub', ''); card.appendChild(sub);
    var wait = el('div', 'ggx-wait'); wait.innerHTML = '<i></i><i></i><i></i>'; wait.appendChild(el('span', '', '番号を用意しています')); card.appendChild(wait);
    body.appendChild(card);
    body.appendChild(el('p', 'ggx-lead', other() + 'や別のスマホでグミゲームを開き、「データ引きつぎ」→「ここに受け取る」にこの番号を入れてね。'));
    body.appendChild(btn('ggx-btn sub', null, 'やめる', function () { snd('tap'); stopSend(); renderSend(); }));
    var myView = view = {};
    startSend(function (state, me) {
      if (view !== myView || !isOpen) return;
      if (state === 'ready') {
        num.textContent = '';
        (me.num.slice(0, 3) + ' ' + me.num.slice(3)).split('').forEach(function (ch, i) { var s = el('span', '', ch === ' ' ? '\u2009' : ch); s.style.animationDelay = (i * 45) + 'ms'; num.appendChild(s); });
        num.setAttribute('aria-label', me.num.split('').join(' '));
        snd('tap');
        wait.lastChild.textContent = '相手が入れるのを待っています';
        var tick = function () { var s = Math.max(0, Math.round((me.exp - Date.now()) / 1000)); sub.textContent = 'あと ' + Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2) + ' 使えます'; };
        tick(); cdTimer = setInterval(tick, 1000);
      } else if (state === 'got') {
        clear(); snd('win');
        var dn = el('div', 'ggx-done'); var ok = el('div', 'ok'); ok.innerHTML = ICO.ok; dn.appendChild(ok);
        dn.appendChild(el('h3', '', '受け取ってもらえました！')); dn.appendChild(el('p', '', 'このあとは向こうで遊べます。ここのデータもそのまま残っています。'));
        body.appendChild(dn); body.appendChild(el('div', 'ggx-gap'));
        body.appendChild(btn('ggx-btn', null, 'とじる', function () { snd('tap'); close(); }));
      } else if (state === 'expired') {
        clearInterval(cdTimer); num.textContent = '------'; sub.textContent = '時間切れです'; wait.lastChild.textContent = 'もう一度番号を出してね';
        wait.querySelectorAll('i').forEach(function (i) { i.style.display = 'none'; });
        card.appendChild(btn('ggx-btn', ICO.send, 'もう一度出す', function () { snd('tap'); renderNumber(); }));
      } else {
        snd('err'); num.textContent = ''; sub.textContent = '';
        wait.textContent = 'つながりませんでした。電波のよい所でもう一度、またはコードのコピーを使ってね。';
        card.appendChild(el('div', 'ggx-gap'));
        card.appendChild(btn('ggx-btn', null, 'もう一度', function () { snd('tap'); renderNumber(); }));
      }
    });
  }

  /* ---- 受け取る ---- */
  function renderGet(prefill) {
    clear();
    body.appendChild(el('p', 'ggx-lead', 'もう片方（' + other() + 'など）で「ここから送る」→「引きつぎ番号を出す」をおして、出た6けたを入れてね。'));
    var inp = el('input', 'ggx-in'); inp.type = 'text'; inp.inputMode = 'numeric'; inp.maxLength = 7; inp.placeholder = '000000';
    inp.autocomplete = 'off'; inp.setAttribute('aria-label', '引きつぎ番号（6けた）'); inp.setAttribute('enterkeyhint', 'go'); inp.pattern = '[0-9]*';
    if (prefill) inp.value = prefill;
    body.appendChild(inp);
    var err = el('p', 'ggx-err'); err.setAttribute('role', 'alert'); body.appendChild(err);
    var go = btn('ggx-btn', ICO.get, '受け取る', submit);
    body.appendChild(go);
    function digits() { return inp.value.replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }).replace(/\D/g, '').slice(0, 6); }
    function sync() { var v = digits(); if (inp.value !== v) inp.value = v; go.disabled = v.length !== 6; err.textContent = ''; }
    inp.addEventListener('input', function () { sync(); if (digits().length === 6) inp.blur(); });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter' && digits().length === 6) submit(); });
    sync();
    function submit() {
      var v = digits(); if (v.length !== 6) return;
      snd('tap'); go.disabled = true; inp.disabled = true; err.textContent = '';
      go.lastChild.textContent = 'さがしています…';
      var myView = view = {};
      fetchByNumber(v).then(function (b) { if (view === myView) renderConfirm(b); }).catch(function (e) {
        if (view !== myView) return;
        snd('err'); inp.disabled = false; go.disabled = false; go.lastChild.textContent = '受け取る';
        err.textContent = e && e.message === 'notfound' ? '番号が見つかりません。数字と、送る側の画面が開いたままかを確かめてね。' : 'うまく読めませんでした。もう一度ためしてね。';
      });
    }
    body.appendChild(el('div', 'ggx-or', 'コードをコピーしてきた時'));
    var ta = el('textarea', 'ggx-ta'); ta.placeholder = 'GUMI1. ではじまるコードをここにはりつけ'; ta.setAttribute('aria-label', '引きつぎコード'); ta.hidden = true;
    var pasteErr = el('p', 'ggx-err'); pasteErr.setAttribute('role', 'alert');
    var pb = btn('ggx-btn sub', ICO.paste, 'コードをはりつけ', function () {
      snd('tap');
      var rd = navigator.clipboard && navigator.clipboard.readText ? navigator.clipboard.readText() : Promise.reject();
      rd.then(useCode).catch(function () { ta.hidden = false; pb.hidden = true; ta.focus(); });
    });
    ta.addEventListener('input', function () { if (ta.value.indexOf(CODE_HEAD) >= 0) useCode(ta.value); });
    function useCode(text) {
      if (String(text || '').indexOf(CODE_HEAD) < 0) { ta.hidden = false; pb.hidden = true; pasteErr.textContent = 'コピーしたコードが見つかりません。下の欄に長押しで「ペースト」してね。'; return; }
      fetchByCode(text).then(renderConfirm).catch(function () { snd('err'); ta.hidden = false; pasteErr.textContent = 'コードが途中で切れているようです。もう一度コピーしてね。'; });
    }
    body.appendChild(pb); body.appendChild(ta); body.appendChild(pasteErr);
    var bk = backup();
    if (bk) {
      var u = el('button', 'ggx-link', '前に受け取る前のデータにもどす（' + new Date(bk.at).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' }) + '）');
      u.type = 'button'; u.addEventListener('click', function () { snd('tap'); renderUndo(bk); });
      body.appendChild(u);
    }
  }
  function renderConfirm(b) {
    clear(); view = 'confirm'; snd('tap');
    var mine = snapshot();
    body.appendChild(el('p', 'ggx-lead', 'このデータを入れますか？（いま → 入れたあと）'));
    body.appendChild(listRows(b.d, mine));
    var lost = GAMES.filter(function (g) { var a = prog(g, mine), c = prog(g, b.d); return c.has && a.n > c.n; });
    var w = el('p', 'ggx-warn');
    w.textContent = lost.length
      ? '注意: ' + lost.map(function (g) { return g.n; }).join('・') + ' は、いまの方が進んでいます。入れると来たデータに置きかわります（あとで「もとにもどす」もできます）。'
      : 'ここに入っているデータは、来たデータに置きかわります。あとで「もとにもどす」で戻せます。';
    body.appendChild(w);
    body.appendChild(btn('ggx-btn', ICO.get, '上書きして入れる', function () {
      if (!apply(b)) { snd('err'); toast('保存できませんでした。容量がいっぱいかも'); return; }
      snd('win'); renderApplied('引きつぎ完了！');
    }));
    body.appendChild(el('div', 'ggx-gap'));
    body.appendChild(btn('ggx-btn sub', null, 'やめる', function () { snd('tap'); show('get'); }));
  }
  function renderApplied(title) {
    clear(); view = 'done';
    var dn = el('div', 'ggx-done'); var ok = el('div', 'ok'); ok.innerHTML = ICO.ok; dn.appendChild(ok);
    dn.appendChild(el('h3', '', title)); dn.appendChild(el('p', '', 'ゲームを読みなおしています…'));
    body.appendChild(dn);
    reloadSoon();
  }
  function renderUndo(bk) {
    clear(); view = 'undo';
    body.appendChild(el('p', 'ggx-lead', '前に受け取る前のデータにもどしますか？（いま → もどしたあと）'));
    body.appendChild(listRows(bk.d, snapshot()));
    body.appendChild(btn('ggx-btn', ICO.swap, 'もとにもどす', function () {
      var nowD = snapshot();
      restore(bk.d);
      try { LS().setItem('ggxfer_backup', JSON.stringify({ at: Date.now(), d: nowD })); } catch (e) {}
      freeze(); snd('win'); renderApplied('もどしました');
    }));
    body.appendChild(el('div', 'ggx-gap'));
    body.appendChild(btn('ggx-btn sub', null, 'やめる', function () { snd('tap'); show('get'); }));
  }

  function copyText(t) {
    var ok = function () { return true; };
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t).then(ok).catch(fallback);
    return Promise.resolve(fallback());
    function fallback() {
      try { var a = el('textarea'); a.value = t; a.setAttribute('readonly', ''); a.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px'; document.body.appendChild(a); a.select(); a.setSelectionRange(0, t.length); var r = document.execCommand('copy'); a.remove(); return r; } catch (e) { return false; }
    }
  }

  function open(tab) {
    build();
    if (window.ggMoreGames && window.ggMoreGames.close) try { window.ggMoreGames.close(); } catch (e) {}
    hideNag(true);
    if (!isOpen) {
      isOpen = true; lastFocus = document.activeElement;
      back.hidden = false; sheet.hidden = false; [back, sheet].forEach(function (n) { n.style.pointerEvents = ''; n.inert = false; });
      requestAnimationFrame(function () { requestAnimationFrame(function () { back.classList.add('on'); sheet.classList.add('on'); }); });
    }
    view = null;
    show(tab === 'get' || tab === 'send' ? tab : (isStandalone() && !hasProgress() ? 'get' : 'send'));
  }
  function close() {
    if (!isOpen) return; isOpen = false; view = null;
    stopSend(); clearInterval(cdTimer);
    back.classList.remove('on'); sheet.classList.remove('on'); if (window.ggShut) window.ggShut([back, sheet]);
    setTimeout(function () { if (!isOpen) { back.hidden = true; sheet.hidden = true; } }, 330);
    if (lastFocus && lastFocus.focus) try { lastFocus.focus({ preventScroll: true }); } catch (e) {}
  }

  /* ---------- ホーム画面アプリを初めて開いた時（データが空）の案内 ---------- */
  var nag = null, nagOff = false;
  function nagWanted() {
    if (nagOff || isOpen) return false;
    if (!(isStandalone() || Q.get('xfernag') === '1')) return false;
    try { if (LS().getItem('ggxfer_nag')) return false; } catch (e) { return false; }
    if (hasProgress()) return false;
    if (APP === 'portal') return true;
    return visible(document.getElementById(HOME[APP] || 'home'));
  }
  function buildNag() {
    build();
    nag = el('div', 'ggx-nag'); nag.hidden = true; nag.setAttribute('role', 'region'); nag.setAttribute('aria-label', 'データ引きつぎの案内');
    var tx = el('div', 'tx'); tx.appendChild(el('b', '', 'Safariで遊んだデータがある？')); tx.appendChild(el('span', '', '進み具合をこのアプリに引きつげます'));
    nag.appendChild(tx);
    var go = el('button', 'go', '引きつぐ'); go.type = 'button'; go.addEventListener('click', function () { snd('tap'); open('get'); });
    var no = el('button', 'no'); no.type = 'button'; no.setAttribute('aria-label', '案内をとじる'); no.innerHTML = ICO.x;
    no.addEventListener('click', function () { snd('tap'); hideNag(true); });
    nag.appendChild(go); nag.appendChild(no);
    ['pointerdown', 'touchstart', 'mousedown'].forEach(function (ev) { nag.addEventListener(ev, function (e) { e.stopPropagation(); }, { passive: true }); });
    document.body.appendChild(nag);
  }
  function hideNag(forever) {
    if (forever) { nagOff = true; try { LS().setItem('ggxfer_nag', '1'); } catch (e) {} }
    if (nag) nag.hidden = true;
  }
  function visible(e) {
    if (!e || !e.isConnected) return false;
    if (e.hidden || e.getAttribute('aria-hidden') === 'true') return false;
    for (var n = e; n && n.nodeType === 1; n = n.parentElement) { var cs = getComputedStyle(n); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < .15) return false; }
    var r = e.getBoundingClientRect(); return r.width > 40 && r.height > 40 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  }
  /* タイトル画面のボタンに重ならない高さを探す（下から順に、重なったらそのボタンの上へ） */
  function placeNag() {
    if (!nag || nag.hidden) return;
    var H = APP === 'portal' ? null : document.getElementById(HOME[APP] || 'home');
    var nr = nag.getBoundingClientRect(), h = nr.height, pad = 8;
    var sb = 0; try { sb = parseFloat(getComputedStyle(probe).paddingBottom) || 0; } catch (e) {}
    var y = innerHeight - sb - 14 - h, els = [];
    if (H) H.querySelectorAll('button,a,[role=button],input,select').forEach(function (b) {
      if (b.closest('.ggx-nag,.ggmo-fab,.ggfb-fab')) return;
      var r = b.getBoundingClientRect();
      if (r.width < 16 || r.height < 16 || r.height > innerHeight * .5 || r.bottom <= 0 || r.top >= innerHeight) return;
      if (r.right <= nr.left || r.left >= nr.right) return;
      for (var n = b; n && n.nodeType === 1; n = n.parentElement) { var cs = getComputedStyle(n); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < .15 || cs.pointerEvents === 'none') return; }
      els.push(r);
    });
    for (var k = 0; k < 8; k++) {
      var hit = els.filter(function (r) { return r.bottom > y - pad && r.top < y + h + pad; });
      if (!hit.length) break;
      y = Math.min.apply(null, hit.map(function (r) { return r.top; })) - pad - h;
    }
    y = Math.max(innerHeight * .3, y);
    var t = Math.round(y) + 'px';
    if (nag.style.top !== t) { nag.style.top = t; nag.style.bottom = 'auto'; }
  }
  var probe = null;
  function nagTick() {
    var on = nagWanted();
    if (on && !nag) { buildNag(); probe = el('div'); probe.style.cssText = 'position:fixed;left:0;bottom:0;width:0;height:0;visibility:hidden;padding-bottom:env(safe-area-inset-bottom,0px)'; document.body.appendChild(probe); }
    if (nag && nag.hidden === on) nag.hidden = !on;
    if (on) placeNag();
  }

  function init() {
    window.ggTransfer = { open: open, close: close, _t: { snapshot: snapshot, makeCode: makeCode, fetchByCode: fetchByCode, apply: apply, unpack: unpack } };
    nagTick(); setInterval(nagTick, 500);
    if (Q.get('xfer') === '1') setTimeout(function () { open(); }, 300);
  }
  window.ggTransfer = { open: function (t) { if (document.body) open(t); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
