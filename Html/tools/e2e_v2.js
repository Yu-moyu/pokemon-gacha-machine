// 端到端：全部用真实鼠标点击走一遍
// （把手 → 托盘球 → 开球 → 合球 → 收藏栏重看 → 收藏成卡牌 → 收纳 → 卡牌包）
// 软件渲染只有 1 fps 左右：按帧推进的逻辑用 __api.sim() 快进，
// 真实点击必须等点击代理的世界矩阵跟到球上再点，否则射线打的是旧位置。
const puppeteer = require('puppeteer-core');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = process.argv[2] || '.';
const t0 = Date.now();
const log = (k, v) => console.log('[' + ((Date.now() - t0) / 1000).toFixed(1) + 's] ' + k,
  typeof v === 'string' ? v : JSON.stringify(v));
let failed = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail != null ? '  → ' + JSON.stringify(detail) : ''));
  if (!ok) failed++;
};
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
  await p.goto('http://localhost:8080/index.html', { waitUntil: 'networkidle2', timeout: 120000 });
  const mode = () => p.evaluate(() => window.__mode);
  const waitMode = async (m, n = 120) => { for (let i = 0; i < n; i++) { if (await mode() === m) return true; await sleep(500); } return false; };
  const shot = async (n) => { await p.screenshot({ path: out + '/' + n + '.png' }); log('shot', n); };
  // 把一个 three 坐标点投到屏幕上
  const project = (a) => p.evaluate((arr) => {
    const v = new __app.THREE.Vector3(arr[0], arr[1], arr[2]).project(__app.camera);
    return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight };
  }, a);
  // 等画面中心的球真的可点：代理可见，且世界矩阵已跟到球上
  const waitClickable = async (n = 200) => {
    for (let i = 0; i < n; i++) {
      const ok = await p.evaluate(() => {
        const fo = __app.focus;
        if (fo.mode !== 'focus' && fo.mode !== 'open') return false;
        if (!fo.hit.visible) return false;
        const e = fo.hit.matrixWorld.elements, h = fo.holder.position;
        return Math.hypot(e[12] - h.x, e[13] - h.y, e[14] - h.z) < 0.005;
      });
      if (ok) return true;
      await sleep(400);
    }
    return false;
  };

  log('idle', await waitMode('IDLE', 240));

  // 1) 点把手
  const crank = await project(await p.evaluate(() => __app.A.crank.pos));
  await p.mouse.click(crank.x, crank.y);
  await sleep(400);
  log('after crank click', await mode());
  await p.evaluate(() => __api.sim(3.4));           // 把手 2.4 s + 定格 0.8 s 按帧推进，这里快进
  const okPick = await waitMode('AWAIT_PICK', 120);
  check('出货后进入 AWAIT_PICK', okPick, { mode: await mode() });

  // 2) 点托盘里的球
  const tray = await project(await p.evaluate(() => __app.A.tray.stop));
  await p.mouse.click(tray.x, tray.y);
  await sleep(600);
  log('after tray click', await mode());

  // 3) 点画面中心的球 → 打开
  const c1 = await waitClickable();
  await p.mouse.click(800, 450);
  await sleep(600);
  log('after open click', await mode());
  const okPoke = await waitMode('POKEMON', 120);
  check('点中心能开球', c1 && okPoke, { clickable: c1, mode: await mode() });
  await shot('e2e_pokemon');

  // 4) 再点一次球的下半截 → 合上并收进右下角
  await waitClickable();
  // 合球点的是球的下半截：开球后小精灵站在球口上，屏幕中心是小精灵（点了是互动，不是合球）
  const ballLow = await p.evaluate(() => {
    const app = window.__app, f = app.focus, T = app.THREE;
    const R = f.hit.scale.x / 1.25;                 // 球的真实半径（点击代理放大 1.25 倍）
    const v = f.holder.position.clone(); v.y -= R * 0.55;
    v.project(app.camera);
    return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight };
  });
  await p.mouse.click(ballLow.x, ballLow.y);
  await sleep(600);
  log('after close click', await mode());
  const okIdle = await waitMode('IDLE', 160);
  const collected = await p.evaluate(() => ({ n: __app.store.data.collected.length, icons: document.querySelectorAll('.ballicon').length }));
  log('collected', collected);
  check('合球后收集 +1 并回到 IDLE', okIdle && collected.n === 1 && collected.icons === 1, collected);
  await shot('e2e_collected');

  // 5) 点右下角收藏栏的球 → 重新打开看
  const icon = await p.$('.ballicon');
  if (icon) await icon.click();
  const okReopen = await waitMode('POKEMON', 60);
  await sleep(1500);
  check('收藏栏能重看', okReopen, { mode: await mode() });
  await shot('e2e_reopen');

  // 6) 点「收藏」按钮 → 3D 卡牌
  const collect = await p.$('.side-btn.collect');
  if (collect) await collect.click();
  let cardReady = false;
  for (let i = 0; i < 160; i++) {
    if (await p.evaluate(() => __app.cardView.active && __app.cardView.ready)) { cardReady = true; break; }
    await sleep(500);
  }
  log('card', await p.evaluate(() => ({ active: __app.cardView.active, ready: __app.cardView.ready, mode: window.__mode })));
  check('点收藏能出卡牌', cardReady, { mode: await mode() });
  await shot('e2e_card');

  // 7) 点「收纳卡牌」
  const save = await p.$('.csave');
  if (save) await save.click();
  const okSaved = await waitMode('IDLE', 160);
  const afterSave = await p.evaluate(() => ({ cards: __app.store.data.cards.length, collected: __app.store.data.collected.length }));
  log('afterSave', afterSave);
  check('收纳后卡牌 +1、球不重复记账、回到 IDLE', okSaved && afterSave.cards === 1 && afterSave.collected === 1, afterSave);
  await shot('e2e_saved');

  // 8) 点卡牌包
  const pack = await p.$('#pack');
  if (pack) await pack.click();
  await sleep(1500);
  const wall = await p.evaluate(() => ({ display: document.getElementById('wall').style.display, cards: document.querySelectorAll('#wall .wcard').length }));
  log('wall', wall);
  check('卡牌墙能看到 1 张卡', wall.display === 'flex' && wall.cards === 1, wall);
  await shot('e2e_wall');

  check('零 console error / pageerror', errs.length === 0, errs.slice(0, 5));
  console.log('\n===== e2e_v2 ' + (failed ? 'FAILED(' + failed + ')' : 'ALL PASS') + ' =====');
  await b.close();
  process.exit(failed ? 1 : 0);
})();
setTimeout(() => { console.log('HARD TIMEOUT'); process.exit(2); }, 600000);
