// 验证空图兜底：把卡挪出相机范围，快照应该是空图并被拒绝
const puppeteer = require('puppeteer-core');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: 'new',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox', '--no-sandbox', '--window-size=1280,720'],
    defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1.5 },
  });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('pageerror', e.message.slice(0, 200)));
  await p.goto('http://localhost:8080/index.html?debug', { waitUntil: 'networkidle2', timeout: 180000 });
  for (let i = 0; i < 240; i++) { if (await p.evaluate(() => window.__mode) === 'IDLE') break; await sleep(500); }
  await p.evaluate(async () => { await __app.cardView.open({ id: 'p001', name: '皮卡丘', dex: 25 }); });
  for (let i = 0; i < 120; i++) { if (await p.evaluate(() => __app.cardView.ready)) break; await sleep(500); }

  const res = await p.evaluate(() => {
    const cv = __app.cardView;
    const good = cv._snapshotCard();                       // 正常情况下要有图
    const p0 = cv.holder.position.clone();
    cv.holder.position.set(100, 0, 0);                      // 把卡挪出画面 → 拍到空图
    const blank = cv._snapshotCard();
    cv.holder.position.copy(p0);
    const after = cv._snapshotCard();                      // 挪回来后应该又能拍到
    return { goodLen: good ? good.length : null, blankLen: blank ? blank.length : null, afterLen: after ? after.length : null };
  });
  console.log(JSON.stringify(res));
  const ok = res.goodLen > 20000 && res.blankLen === null && res.afterLen > 20000;
  console.log(ok ? '空图兜底 PASS' : '空图兜底 FAIL');
  await b.close();
  process.exit(ok ? 0 : 1);
})();
setTimeout(() => { console.log('HARD TIMEOUT'); process.exit(2); }, 300000);
