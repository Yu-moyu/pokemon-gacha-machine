// 全流程自测：待机 → 排队满 5 停转 → 扭蛋 → 出货 → 聚焦 → 开球 → 卡牌 → 收纳 → 卡牌墙
// 软件渲染帧率很低，所以用 __api.sim() 把按帧推进的模拟快进
const puppeteer = require('puppeteer-core');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = process.argv[2] || '.';
const t0 = Date.now();
const log = (k, v) => console.log('[' + ((Date.now() - t0) / 1000).toFixed(1) + 's] ' + k, typeof v === 'string' ? v : JSON.stringify(v));
(async () => {
  const b = await puppeteer.launch({
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: 'new',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox', '--no-sandbox', '--window-size=1600,900'],
    defaultViewport: { width: 1600, height: 900, deviceScaleFactor: 1 },
  });
  const p = await b.newPage();
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') { errs.push(m.text().slice(0, 300)); log('console.error', m.text().slice(0, 300)); } });
  p.on('pageerror', e => { errs.push('pageerror: ' + e.message.slice(0, 300)); log('pageerror', e.message.slice(0, 300)); });
  await p.goto('http://localhost:8080/index.html?debug', { waitUntil: 'networkidle2', timeout: 120000 });
  const mode = () => p.evaluate(() => window.__mode);
  const waitMode = async (m, n = 60) => {
    for (let i = 0; i < n; i++) { if (await mode() === m) return true; await sleep(500); }
    return false;
  };
  const shot = async (n) => { await p.screenshot({ path: out + '/' + n + '.png' }); log('shot', n); };

  log('idle', await waitMode('IDLE', 240));
  log('conv0', await p.evaluate(() => __app.conveyor.info()));

  // 快进输送，直到顶部排满 5 颗
  log('queue5', await p.evaluate(() => {
    const c = __app.conveyor;
    let n = 0;
    while (c.queue.length < 5 && n < 6000) { c.update(0.02); n++; }
    for (let i = 0; i < 80; i++) c.update(0.02);
    return { steps: n, info: c.info() };
  }));
  await sleep(1500);
  await shot('f2_queue5');

  // 扭蛋：把手转 2.4 s + 定格 0.8 s（模拟快进），出货动画是实时的
  await p.evaluate(() => { window.__forceBall = 'p001'; __api.startCrank(); __api.sim(1.2); });
  await sleep(1200);
  await shot('f3_crank');
  await p.evaluate(() => __api.sim(2.2));
  log('afterCrank', await mode());
  log('awaitPick', await waitMode('AWAIT_PICK'));
  await sleep(1500);
  await shot('f4_tray');
  log('convAfterDispense', await p.evaluate(() => __app.conveyor.info()));

  await p.evaluate(() => __api.enterFocus());
  // 飞向画面中心是真实帧动画，等落位（代理可见）再截图
  for (let i = 0; i < 160; i++) {
    if (await p.evaluate(() => __app.focus.mode === 'focus' && __app.focus.hit.visible)) break;
    await sleep(500);
  }
  log('mode', await mode());
  await shot('f5_focus');

  await p.evaluate(() => __api.openBall());
  log('pokemon', await waitMode('POKEMON', 120));
  await sleep(1000);
  log('mode', await mode());
  await shot('f6_pokemon');

  await p.evaluate(() => __api.openCard());
  for (let i = 0; i < 160; i++) {
    if (await p.evaluate(() => __app.cardView.active && __app.cardView.ready)) break;
    await sleep(500);
  }
  log('card', await p.evaluate(() => ({ active: __app.cardView.active, ready: __app.cardView.ready, mode: window.__mode })));
  await shot('f7_card');

  await p.evaluate(() => __app.cardView.save());
  log('backToIdle', await waitMode('IDLE', 160));      // 没回到 IDLE 时卡牌包会被挡住
  log('afterSave', await p.evaluate(() => ({ mode: window.__mode, cards: __app.store.data.cards.length, collected: __app.store.data.collected.length })));
  await shot('f8_saved');

  await p.evaluate(() => __app.cardView.showWall());
  await sleep(2500);
  log('wall', await p.evaluate(() => ({ display: document.getElementById('wall').style.display, cards: document.querySelectorAll('#wall .wcard').length })));
  await shot('f9_wall');
  log('errs', errs.length ? errs.join(' | ') : '无');
  // headless 浏览器偶尔关不掉，别让脚本挂在 close 上
  await Promise.race([b.close(), sleep(4000)]);
  process.exit(errs.length ? 1 : 0);
})();
setTimeout(() => { console.log('HARD TIMEOUT'); process.exit(2); }, 600000);
