// 冒烟：页面能起来、没报错、输送在跑
const puppeteer = require('puppeteer-core');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: 'new',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox', '--no-sandbox', '--window-size=1600,900'],
    defaultViewport: { width: 1600, height: 900, deviceScaleFactor: 1 },
  });
  const p = await b.newPage();
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 400)); });
  p.on('pageerror', e => errs.push('pageerror: ' + e.message.slice(0, 400)));
  p.on('requestfailed', r => errs.push('reqfail: ' + r.url()));
  await p.goto('http://localhost:8080/index.html?debug', { waitUntil: 'networkidle2', timeout: 120000 });
  let mode = 'BOOT';
  for (let i = 0; i < 240; i++) { mode = await p.evaluate(() => window.__mode); if (mode === 'IDLE') break; await sleep(500); }
  await sleep(2000);
  const info = await p.evaluate(() => ({
    mode: window.__mode, fps: window.__fps,
    tris: window.__app ? window.__app.renderer.info.render.triangles : null,
    conv: window.__app ? window.__app.conveyor.info() : null,
    err: document.getElementById('err').textContent.slice(0, 800),
    hint: document.querySelector('#ui .hint').textContent,
  }));
  console.log('[smoke]', JSON.stringify(info));
  console.log('[errs]', errs.length ? errs.join(' | ') : '无');
  await p.screenshot({ path: process.argv[2] || 'smoke.png' });
  await b.close();
})();
