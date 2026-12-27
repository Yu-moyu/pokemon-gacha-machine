// 高分屏回归：deviceScaleFactor≠1 时走一遍「扭蛋 → 开球 → 收藏成卡牌 → 收纳」，检查渲染视口有没有被弄坏
// node dpr_check.js <输出目录> [dpr]
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = process.argv[2] || '.';
const DPR = Number(process.argv[3] || 1.5);
const t0 = Date.now();
const log = (k, v) => console.log('[' + ((Date.now() - t0) / 1000).toFixed(1) + 's] ' + k, typeof v === 'string' ? v : JSON.stringify(v));
(async () => {
  const b = await puppeteer.launch({
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: 'new',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox', '--no-sandbox', '--window-size=1280,720'],
    defaultViewport: { width: 1280, height: 720, deviceScaleFactor: DPR },
  });
  const p = await b.newPage();
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') { errs.push(m.text().slice(0, 300)); log('console.error', m.text().slice(0, 300)); } });
  p.on('pageerror', e => { errs.push('pageerror: ' + e.message.slice(0, 300)); log('pageerror', e.message.slice(0, 300)); });
  await p.goto('http://localhost:8080/index.html', { waitUntil: 'networkidle2', timeout: 120000 });
  const mode = () => p.evaluate(() => window.__mode);
  const waitMode = async (m, n = 120) => { for (let i = 0; i < n; i++) { if (await mode() === m) return true; await sleep(500); } return false; };
  // 渲染视口（CSS 像素）+ 机器中心投到屏幕的位置
  const probe = () => p.evaluate(() => {
    const r = __app.renderer, v = new __app.THREE.Vector4();
    r.getViewport(v);
    const c = new __app.THREE.Vector3(0, 1.2, 0).project(__app.camera);
    return {
      viewport: [v.x, v.y, v.z, v.w], inner: [innerWidth, innerHeight],
      machineX: +((c.x * 0.5 + 0.5) * innerWidth).toFixed(1),
      machineY: +((-c.y * 0.5 + 0.5) * innerHeight).toFixed(1),
      dpr: r.getPixelRatio(),
    };
  });

  log('dpr', DPR);
  log('idle', await waitMode('IDLE', 240));
  await sleep(1500);
  log('before', await probe());
  await p.screenshot({ path: out + '/dpr_before.png' });

  await p.evaluate(() => { __api.startCrank(); __api.sim(3.4); });
  log('awaitPick', await waitMode('AWAIT_PICK'));
  await p.evaluate(() => { __api.enterFocus(); });
  // 球飞到画面中心是走真实帧的补间（0.7 s），软件渲染 + dpr 1.5 下可能好几秒才落位；
  // 还在飞的时候 openBall() 会被 focus.flying 挡掉，所以必须等落位再点
  for (let i = 0; i < 160; i++) { if (await p.evaluate(() => !__app.focus.flying)) break; await sleep(500); }
  await p.evaluate(() => { __api.openBall(); });
  log('pokemon', await waitMode('POKEMON'));
  await sleep(1500);
  await p.evaluate(() => { __api.openCard(); });
  for (let i = 0; i < 120; i++) { if (await p.evaluate(() => __app.cardView.active && __app.cardView.ready)) break; await sleep(500); }
  log('cardReady', await p.evaluate(() => ({ active: __app.cardView.active, ready: __app.cardView.ready, mode: window.__mode })));
  await p.screenshot({ path: out + '/dpr_card.png' });

  const id = await p.evaluate(() => __app.cardView.info.id);
  await p.evaluate(() => { __app.cardView.save(); });
  log('backToIdle', await waitMode('IDLE', 120));
  await sleep(2500);
  log('after', await probe());
  await p.screenshot({ path: out + '/dpr_after.png' });

  const url = await p.evaluate((cid) => __app.cardView.faceUrls.get(cid) || null, id);
  if (url) {
    fs.writeFileSync(out + '/dpr_thumb.jpg', Buffer.from(url.split(',')[1], 'base64'));
    log('thumb', '已写出 dpr_thumb.jpg (' + url.length + ' 字符)');
  } else log('thumb', '没有快照');
  log('errs', errs.length ? errs.join(' | ') : '无');
  await b.close();
  process.exit(0);
})();
setTimeout(() => { console.log('HARD TIMEOUT'); process.exit(2); }, 400000);
