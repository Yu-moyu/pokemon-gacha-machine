// 物理自测：Rapier 真的在跑吗？
//  - 页面零 console error / pageerror
//  - 扭蛋期间罩内球的平均位移 / 平均角位移都明显大于 0，停下后重新静止
//  - 球不会飞出球罩、不会掉到托盘面以下
//  - 走完 扭蛋 → 托盘球 → 开球 → 合球 → 收藏栏重看 → 卡牌收纳，回到 IDLE
//  - info() 里 dome 数量和开局一致；顶部队列满 5 颗时 speed = 0
// 用法：node tools/phys_check.js <截图输出目录>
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

// 位置 / 四元数快照
const snap = p => p.evaluate(() => window.__app.physics.domeBalls.map(e => {
  const t = e.body.translation(), r = e.body.rotation();
  return [t.x, t.y, t.z, r.x, r.y, r.z, r.w];
}));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const angle = (a, b) => {
  const d = a[3] * b[3] + a[4] * b[4] + a[5] * b[5] + a[6] * b[6];
  return 2 * Math.acos(Math.min(1, Math.abs(d)));
};
const stats = (a, b) => {
  let sumD = 0, sumA = 0, maxD = 0, maxA = 0;
  for (let i = 0; i < a.length; i++) {
    const d = dist(a[i], b[i]), g = angle(a[i], b[i]);
    sumD += d; sumA += g;
    maxD = Math.max(maxD, d); maxA = Math.max(maxA, g);
  }
  const n = a.length || 1;
  return { avgDisp: sumD / n, avgAngle: sumA / n, maxDisp: maxD, maxAngle: maxA, n };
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

  await p.goto('http://localhost:8080/index.html?debug', { waitUntil: 'networkidle2', timeout: 180000 });
  const mode = () => p.evaluate(() => window.__mode);
  const waitMode = async (m, n = 90) => {
    for (let i = 0; i < n; i++) { if (await mode() === m) return true; await sleep(500); }
    return false;
  };
  const project = (arr) => p.evaluate((a) => {
    const v = new __app.THREE.Vector3(a[0], a[1], a[2]).project(__app.camera);
    return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight };
  }, arr);
  const shot = async (n) => { await p.screenshot({ path: out + '/phys_' + n + '.png' }); log('shot', 'phys_' + n + '.png'); };

  log('idle', await waitMode('IDLE', 240));
  const info0 = await p.evaluate(() => __app.conveyor.info());
  log('info0', info0);
  const startDome = info0.dome;      // 开局罩内球数（出货会掉一颗、管道会补一颗）
  await shot('1_idle');

  // ---------- 1) 扭蛋：球到底动没动 ----------
  const before = await snap(p);
  const crank = await project(await p.evaluate(() => __app.A.crank.pos));
  await p.mouse.click(crank.x, crank.y);
  await sleep(400);
  log('after crank click', await mode());

  await p.evaluate(() => __api.sim(1.2));                 // 扭蛋中
  const mid = await snap(p);
  const s1 = stats(before, mid);
  log('during crank', { avgDisp: +s1.avgDisp.toFixed(4), avgAngle: +s1.avgAngle.toFixed(3), maxDisp: +s1.maxDisp.toFixed(4), maxAngle: +s1.maxAngle.toFixed(3) });
  await shot('2_crank');

  await p.evaluate(() => __api.sim(1.2));                 // 扭完（进入 SETTLE，桨叶停）
  const after = await snap(p);
  const s2 = stats(before, after);
  log('after crank', { avgDisp: +s2.avgDisp.toFixed(4), avgAngle: +s2.avgAngle.toFixed(3), maxDisp: +s2.maxDisp.toFixed(4), maxAngle: +s2.maxAngle.toFixed(3) });
  log('mode after crank', await mode());

  check('扭蛋期间平均位移 > 0.02 m', s1.avgDisp > 0.02, { avgDisp: +s1.avgDisp.toFixed(4) });
  check('扭蛋期间平均角位移 > 0.5 rad', s1.avgAngle > 0.5, { avgAngle: +s1.avgAngle.toFixed(3) });
  check('扭蛋期间最大角位移 > 2 rad（球在自己转）', s2.maxAngle > 2, { maxAngle: +s2.maxAngle.toFixed(3) });

  // ---------- 2) 停下后重新静止，且不越界 ----------
  await p.evaluate(() => { for (let i = 0; i < 150; i++) __app.physics.update(0.02); });   // 2.5 s 物理
  const rest = await p.evaluate(() => {
    const ph = __app.physics, A = __app.A;
    const c = A.dome.center;
    let maxDist = 0, minY = 1e9, maxSpeed = 0, sumSpeed = 0, maxSpin = 0;
    for (const e of ph.domeBalls) {
      const t = e.body.translation();
      maxDist = Math.max(maxDist, Math.hypot(t.x - c[0], t.y - c[1], t.z - c[2]));
      minY = Math.min(minY, t.y);
      const v = e.body.linvel(), w = e.body.angvel();
      const s = Math.hypot(v.x, v.y, v.z);
      maxSpeed = Math.max(maxSpeed, s); sumSpeed += s;
      maxSpin = Math.max(maxSpin, Math.hypot(w.x, w.y, w.z));
    }
    return {
      maxDist: +maxDist.toFixed(4), minY: +minY.toFixed(4), maxSpeed: +maxSpeed.toFixed(4),
      avgSpeed: +(sumSpeed / ph.domeBalls.length).toFixed(4), maxSpin: +maxSpin.toFixed(3),
      limit: +(A.dome.r - A.ball.r).toFixed(4), floorY: +(A.dome.floor + A.ball.r).toFixed(4),
      count: ph.domeBalls.length,
    };
  });
  log('settled', rest);
  check('球没飞出球罩', rest.maxDist <= rest.limit + 0.01, { maxDist: rest.maxDist, limit: rest.limit });
  check('球没掉到托盘面以下', rest.minY >= rest.floorY - 0.01, { minY: rest.minY, floorY: rest.floorY });
  check('停下后重新静止（平均速度 < 0.05 m/s）', rest.avgSpeed < 0.05, { avgSpeed: rest.avgSpeed });

  // ---------- 3) 出货：物理球滚到托盘 ----------
  await p.evaluate(() => __api.sim(0.9));                  // SETTLE 结束 → 出货
  log('mode after settle', await mode());
  const rolling = await p.evaluate(() => {
    const ch = __app.physics.chute;
    return ch ? { z: +ch.body.translation().z.toFixed(3), age: +ch.age.toFixed(2) } : null;
  });
  log('chute ball', rolling);
  await shot('3_rolling');

  const okPick = await waitMode('AWAIT_PICK', 120);
  log('awaitPick', okPick);
  check('出货后进入 AWAIT_PICK', okPick, { mode: await mode() });

  const trayPos = await p.evaluate(() => {
    const h = __app.focus.holder.position, s = __app.A.tray.stop;
    return { x: +h.x.toFixed(3), y: +h.y.toFixed(3), z: +h.z.toFixed(3), sx: s[0], sy: s[1], sz: s[2] };
  });
  log('tray ball', trayPos);
  check('球停在托盘停点附近', Math.hypot(trayPos.x - trayPos.sx, trayPos.y - trayPos.sy, trayPos.z - trayPos.sz) < 0.02, trayPos);
  await shot('4_tray');

  // ---------- 4) 开球 / 合球 / 收藏 / 卡牌 ----------
  const tray = await project(await p.evaluate(() => __app.A.tray.stop));
  await p.mouse.click(tray.x, tray.y);
  await sleep(600);
  log('after tray click', await mode());
  // 镜头推近走的是真实帧（软件渲染只有 1 fps 左右），必须等 focus 真的可点再点，
  // 固定 sleep 会点在还没就绪的球上
  // 只看 hit.visible 不够：软件渲染约 1 fps，代理的世界矩阵要等下一帧渲染才更新，
  // 点得太早射线打的是旧位置。必须等矩阵跟到球上再点。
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
  const clickable = await waitClickable();
  log('focus clickable', clickable);
  check('聚焦后精灵球可点击', clickable, { focusMode: await p.evaluate(() => __app.focus.mode) });
  await p.mouse.click(800, 450);
  await sleep(600);
  log('after open click', await mode());
  const okPoke = await waitMode('POKEMON', 90);
  log('pokemon', okPoke);
  await shot('5_open');
  await waitClickable();                                   // 合球前同样等代理到位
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
  const okIdle = await waitMode('IDLE', 120);
  log('backToIdle', okIdle);
  const collected = await p.evaluate(() => ({ n: __app.store.data.collected.length, icons: document.querySelectorAll('#ui .ballicon').length }));
  log('collected', collected);
  check('收集数 +1', collected.n === 1, collected);
  check('回到 IDLE', okIdle, { mode: await mode() });

  // 收藏栏重看
  const icon = await p.$('.ballicon');
  if (icon) await icon.click();
  const okReopen = await waitMode('POKEMON', 60);
  await sleep(1500);
  log('after reopen', { okReopen, mode: await mode() });
  await shot('6_reopen');
  check('收藏栏点开能重看', okReopen, { mode: await mode() });

  // 卡牌：只有 POKEMON 状态能进卡牌，收纳后回 IDLE
  await p.evaluate(() => __api.openCard());
  const cardReady = await (async () => {
    for (let i = 0; i < 160; i++) {
      if (await p.evaluate(() => __app.cardView.active && __app.cardView.ready)) return true;
      await sleep(500);
    }
    return false;
  })();
  log('cardReady', cardReady);
  check('卡牌入场完成', cardReady, { mode: await mode() });
  await shot('7_card');
  await p.evaluate(() => __app.cardView.save());
  const okSaved = await waitMode('IDLE', 160);
  const afterSave = await p.evaluate(() => ({
    mode: window.__mode,
    cards: __app.store.data.cards.length,
    collected: __app.store.data.collected.length,
  }));
  log('afterSave', afterSave);
  check('收纳后卡牌 +1 且回到 IDLE', okSaved && afterSave.cards === 1, afterSave);

  // 卡牌墙
  const pack = await p.$('#pack');
  if (pack) { await pack.click(); await sleep(1500); }
  const wall = await p.evaluate(() => ({
    display: document.getElementById('wall').style.display,
    cards: document.querySelectorAll('#wall .wcard').length,
  }));
  log('wall', wall);
  check('卡牌墙能看到 1 张卡', wall.display === 'flex' && wall.cards === 1, wall);
  await shot('8_wall');

  // ---------- 5) info() 数量 + 队列满停转 ----------
  const info = await p.evaluate(() => {
    const c = __app.conveyor;
    let n = 0;
    while (c.queue.length < 5 && n < 8000) { c.update(0.02); n++; }
    for (let i = 0; i < 60; i++) c.update(0.02);
    return { info: c.info(), steps: n };
  });
  log('info after flow', info);
  check('罩内球数量和开局一致（出货掉一颗、管道补一颗）', info.info.dome >= startDome - 2 && info.info.dome <= startDome + 2, { dome: info.info.dome, start: startDome });
  check('顶部队列满 5 颗时 speed = 0', info.info.queue >= 5 && info.info.speed === 0, { queue: info.info.queue, speed: info.info.speed });

  check('零 console error / pageerror', errs.length === 0, errs.slice(0, 5));

  console.log('\n===== phys_check ' + (failed ? 'FAILED(' + failed + ')' : 'ALL PASS') + ' =====');
  await b.close();
  process.exit(failed ? 1 : 0);
})();
setTimeout(() => { console.log('HARD TIMEOUT'); process.exit(2); }, 600000);
