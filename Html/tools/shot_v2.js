// 场景预览截图：node shot_v2.js [输出png] [query] [宽] [高]
const puppeteer = require('puppeteer-core');
const out = process.argv[2] || 'preview.png';
const query = process.argv[3] || '';
const W = Number(process.argv[4] || 1600);
const H = Number(process.argv[5] || 900);
(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: 'new',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox',
           '--no-sandbox', '--window-size=' + W + ',' + H],
    defaultViewport: { width: W, height: H, deviceScaleFactor: 1 },
  });
  const page = await browser.newPage();
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('[' + m.type() + ']', m.text().slice(0, 300)); });
  page.on('pageerror', e => console.log('[pageerror]', e.message.slice(0, 300)));
  page.on('requestfailed', r => console.log('[reqfail]', r.url()));
  await page.goto('http://localhost:8080/preview.html' + (query ? '?' + query : ''), { waitUntil: 'networkidle2', timeout: 90000 });
  let ok = false;
  for (let i = 0; i < 180; i++) {
    if (await page.evaluate(() => window.__ready === true)) { ok = true; break; }
    await new Promise(r => setTimeout(r, 500));
  }
  await new Promise(r => setTimeout(r, 1200));
  const info = await page.evaluate(() => ({
    tris: window.__app ? window.__app.renderer.info.render.triangles : null,
    calls: window.__app ? window.__app.renderer.info.render.calls : null,
    err: document.getElementById('err').textContent.slice(0, 600),
  }));
  console.log('[info]', JSON.stringify(info), 'ready=' + ok);
  await page.screenshot({ path: out });
  await browser.close();
})();
