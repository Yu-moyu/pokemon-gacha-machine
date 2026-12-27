// 验证修复：旧版本坏缩略图应被自动作废并重建
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = process.argv[2] || '.';
const PAGE = process.argv[3] || 'http://localhost:8080/index.html?debug';
const badUrl = 'data:image/jpeg;base64,' + fs.readFileSync(out + '/old_thumb.jpg').toString('base64');
(async () => {
  const b = await puppeteer.launch({
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: 'new',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox', '--no-sandbox', '--window-size=1600,900'],
    defaultViewport: { width: 1600, height: 900, deviceScaleFactor: 1.5 },
  });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('pageerror', e.message.slice(0, 200)));
  p.on('console', m => { if (m.type() === 'warning') console.log('warn:', m.text().slice(0, 120)); });
  await p.goto(PAGE, { waitUntil: 'networkidle2', timeout: 180000 });
  for (let i = 0; i < 240; i++) { if (await p.evaluate(() => window.__mode) === 'IDLE') break; await sleep(500); }

  // 造出"老用户"的状态：旧库里存着坏图（版本号是旧的，甚至没有版本号）
  await p.evaluate(async (bad) => {
    localStorage.clear();
    const put = (dbName, recs) => new Promise(res => {
      try {
        const rq = indexedDB.open(dbName, 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore('t', { keyPath: 'id' });
        rq.onsuccess = () => {
          const db = rq.result;
          try {
            const tx = db.transaction('t', 'readwrite');
            for (const r of recs) tx.objectStore('t').put(r);
            tx.oncomplete = () => res(true);
            tx.onerror = () => res(false);
          } catch (e) { res(false); }
        };
        rq.onerror = () => res(false);
      } catch (e) { res(false); }
    });
    await put('gacha.cardthumbs', [
      { id: 'p001', url: bad },                       // 老库：无版本号
      { id: 'p002', url: bad, v: 1 },                // 新库但版本号是旧的
    ]);
    await put('gacha.cardthumbs2', [
      { id: 'p003', url: bad, v: 1 },                // 新库里的旧版本
      { id: 'p004', url: bad, v: 2 },                // 新版本，但图本身是坏的（考验空图兜底）
    ]);
    const ids = ['p001', 'p002', 'p003', 'p004'];
    __app.store.data.cards = ids.map((id, i) => ({ id, at: i }));
    return true;
  }, badUrl);

  await p.evaluate(() => __app.cardView.showWall());
  for (let i = 0; i < 160; i++) {
    const n = await p.evaluate(() => __app.cardView.faceUrls.size);
    if (n >= 4) break;
    await sleep(500);
  }
  await sleep(1200);
  const res = await p.evaluate(() => ({
    faceUrls: [...__app.cardView.faceUrls.entries()].map(([id, u]) => ({ id, len: u.length })),
    tiles: [...document.querySelectorAll('#wall .wcard img')].map(i => ({
      natural: [i.naturalWidth, i.naturalHeight], css: [i.clientWidth, i.clientHeight], same: i.src === __app.cardView.faceUrls.get(i.parentElement.dataset.id),
    })),
    dbNow: (() => { const o = {}; for (const k of ['gacha.cardthumbs', 'gacha.cardthumbs2']) o[k] = true; return o; })(),
  }));
  console.log(JSON.stringify(res));
  const badUsed = res.tiles.some(t => !t.same);
  console.log('仍有坏图残留:', badUsed);
  await p.screenshot({ path: out + '/wall_fixed.png' });
  await b.close();
  process.exit(badUsed ? 1 : 0);
})();
setTimeout(() => { console.log('HARD TIMEOUT'); process.exit(2); }, 300000);
