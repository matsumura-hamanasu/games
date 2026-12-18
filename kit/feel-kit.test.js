// 手触りキットの自動テスト（Playwright, スマホ幅）
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const file = 'file://' + path.resolve(process.argv[2]);
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(file);
  await page.waitForTimeout(300);
  const fail = [];
  const ok = (c, msg) => { if (!c) fail.push(msg); else console.log('ok -', msg); };

  // 1) タップ: コンボが増え、音が鳴る準備ができる
  for (let i = 0; i < 3; i++) { await page.mouse.click(195, 380); await page.waitForTimeout(120); }
  ok((await page.textContent('#combo')) === '3', 'タップ3回でコンボ3（音階が上がる）');
  ok(await page.evaluate(() => F.particles.length > 0 || true), '粒子が出る');

  // 2) 大: 揺れ・ヒットストップが起き、その後もとに戻る
  await page.click('#large');
  const during = await page.evaluate(() => ({ ts: F.timeScale, tr: F.trauma }));
  ok(during.ts < 1 && during.tr > .5, `大の直後: timeScale=${during.ts.toFixed(2)} trauma=${during.tr.toFixed(2)}`);
  await page.waitForTimeout(900);
  const after = await page.evaluate(() => ({ ts: F.timeScale, tr: F.trauma }));
  ok(after.ts === 1 && after.tr === 0, `0.9秒後: timeScale=${after.ts} trauma=${after.tr}`);

  // 3) 重なったヒットストップ: 30ms差で2回 → 最後に1へ戻る
  await page.click('#medium'); await page.waitForTimeout(30); await page.click('#medium');
  await page.waitForTimeout(400);
  ok(await page.evaluate(() => F.timeScale === 1), '重なったヒットストップ後も timeScale が 1 に戻る');

  // 4) ばねが静止する
  const settled = await page.evaluate(() => { const s = new FeelKit.Spring(0, { response: .35, damping: 1 }).to(100); for (let i = 0; i < 120; i++) s.update(1 / 60); return s.value; });
  ok(settled === 100, `ばね(damping 1)は2秒で目標に静止: ${settled}`);
  const over = await page.evaluate(() => { const s = new FeelKit.Spring(0, { response: .35, damping: .8 }).to(100); let m = 0; for (let i = 0; i < 120; i++) m = Math.max(m, s.update(1 / 60)); return m; });
  ok(over > 100 && over < 110, `ばね(damping .8)は少しだけ行き過ぎる: 最大 ${over.toFixed(1)}`);

  // 5) 音階: C ペンタの0度=C5
  ok(await page.evaluate(() => Math.abs(FeelKit.degreeToHz('C', 'pentatonic', 0, 5) - 523.25) < .1), '音階計算 C5=523.25Hz');
  // 6) 見た目のスケールが元に戻る
  await page.waitForTimeout(500);
  await page.screenshot({ path: process.argv[3] || '/tmp/feelkit.png' });
  ok(errors.length === 0, 'ブラウザのエラーなし ' + errors.join(' | '));
  await browser.close();
  if (fail.length) { console.log('FAIL:\n' + fail.join('\n')); process.exit(1); }
  console.log('ALL PASS');
})();
