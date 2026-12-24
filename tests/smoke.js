// 冒煙測試：用模擬的 API 回應在 Chromium 裡跑一遍頁面，任何斷言失敗就以非 0 結束。
// 用法：npm test    （需要 Chromium：npx playwright install chromium）
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
// 固定時間：模擬資料、瀏覽器與預期值用同一刻，測試跨整點也不會失敗。可用環境變數指定。
const NOW = Number(process.env.SMOKE_NOW) || Date.now();
const OFF=8*3600e3;
const pad=n=>String(n).padStart(2,'0');
const dkey=d=>`${d.getUTCFullYear()}-${pad(d.getUTCMonth()+1)}-${pad(d.getUTCDate())}`;
function tpeMidnight(daysBack){const t=new Date(NOW+OFF);return new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth(),t.getUTCDate()-daysBack));}
function mockForecast(u){
  const hourly=u.searchParams.get('hourly'); const past=+(u.searchParams.get('past_days')||0); const fd=+(u.searchParams.get('forecast_days')||7);
  const n=past+fd, start=tpeMidnight(past);
  const days=[...Array(n)].map((_,i)=>dkey(new Date(start.getTime()+i*864e5)));
  const model=u.searchParams.get('models')||'x'; const off=model.length%4;
  const daily={time:days,weathercode:days.map(()=>3),temperature_2m_max:days.map((_,i)=>24+off+Math.sin(i)*2),temperature_2m_min:days.map((_,i)=>17+off*.5+Math.sin(i)),apparent_temperature_max:days.map(()=>26),apparent_temperature_min:days.map(()=>17),precipitation_sum:days.map((_,i)=>i%3?0:2.4),windspeed_10m_max:days.map(()=>15),sunrise:days.map(x=>x+'T06:00'),sunset:days.map(x=>x+'T17:30')};
  const body={utc_offset_seconds:28800,timezone:'Asia/Taipei',daily};
  if(hourly){const t=[];const temp=[];for(let i=0;i<n*24;i++){const d=new Date(start.getTime()+i*36e5);t.push(`${dkey(d)}T${pad(d.getUTCHours())}:00`);temp.push(10+i%97/10);}
    body.hourly={time:t,temperature_2m:temp,apparent_temperature:temp.map(x=>x-1),precipitation:t.map((_,i)=>i%5?0:0.6),weathercode:t.map(()=>2),windspeed_10m:t.map(()=>12)};}
  return body;
}
function mockEnsemble(u){const past=+(u.searchParams.get('past_days')||0),fd=+(u.searchParams.get('forecast_days')||7),n=past+fd,start=tpeMidnight(past);
  const days=[...Array(n)].map((_,i)=>dkey(new Date(start.getTime()+i*864e5)));const daily={time:days};
  for(const base of ['temperature_2m_max','temperature_2m_min','precipitation_sum']){daily[base]=days.map((_,i)=>20+i%5);for(let m=1;m<=8;m++)daily[`${base}_member0${m}`]=days.map((_,i)=>(base==='precipitation_sum'?(m%2?2:0):20+i%5+m*.4));}
  return {daily};}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
function serve() {
  return new Promise(res => {
    const srv = http.createServer((q, r) => {
      const f = path.join(ROOT, q.url.split('?')[0] === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0]));
      if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.statusCode = 404; return r.end(); }
      r.setHeader('content-type', MIME[path.extname(f)] || 'application/octet-stream'); r.end(fs.readFileSync(f));
    }).listen(0, () => res(srv));
  });
}
function mockDetails() {
  const t = new Date(NOW + OFF), start = tpeMidnight(0), days = [0, 1].map(i => dkey(new Date(start.getTime() + i * 864e5)));
  const ht = [], pp = [];
  for (let i = 0; i < 48; i++) { const d = new Date(start.getTime() + i * 36e5); ht.push(`${dkey(d)}T${pad(d.getUTCHours())}:00`); pp.push(i % 10 * 8); }
  return { current: { time: `${dkey(t)}T${pad(t.getUTCHours())}:15`, relative_humidity_2m: 72, uv_index: 6.4 }, hourly: { time: ht, precipitation_probability: pp },
           daily: { uv_index_max: [7.2, 7], sunrise: days.map(x => x + 'T06:02'), sunset: days.map(x => x + 'T17:21') } };
}

const ACC_ERR = { ecmwf_ifs025: 0.4, icon_seamless: 0.6, jma_seamless: 0.8, gfs_global: 1.2 };
function mockPrevRuns(u) {
  const m = u.searchParams.get('models'), start = tpeMidnight(7), t = [], a = [], f = [];
  for (let i = 0; i < 8 * 24; i++) { const d = new Date(start.getTime() + i * 36e5); t.push(`${dkey(d)}T${pad(d.getUTCHours())}:00`); a.push(20); f.push(m in ACC_ERR ? 20 + (i % 2 ? 1 : -1) * ACC_ERR[m] : null); }
  return { utc_offset_seconds: 28800, hourly: { time: t, temperature_2m: a, temperature_2m_previous_day1: f } };
}

(async () => {
  const srv = await serve(), base = `http://localhost:${srv.address().port}/RetroWeather.html`;
  const browser = await chromium.launch({ args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
  // 裝置時區故意設成紐約、資料是台北當地時間：驗證頁面不依賴瀏覽器時區
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, timezoneId: 'America/New_York', geolocation: { latitude: 24.83, longitude: 121.01 }, permissions: ['geolocation'] });
  await ctx.clock.setFixedTime(NOW);
  let apiDown = false, mainHits = 0;
  const json = (r, o) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
  await ctx.route('https://api.open-meteo.com/**', r => {
    if (apiDown) return r.abort();
    const u = new URL(r.request().url());
    if (u.searchParams.get('current')) return json(r, mockDetails());
    if ((u.searchParams.get('hourly') || '').includes('weathercode')) mainHits++;
    json(r, mockForecast(u));
  });
  await ctx.route('https://ensemble-api.open-meteo.com/**', r => apiDown ? r.abort() : json(r, mockEnsemble(new URL(r.request().url()))));
  await ctx.route('https://previous-runs-api.open-meteo.com/**', r => json(r, mockPrevRuns(new URL(r.request().url()))));
  await ctx.route('https://air-quality-api.open-meteo.com/**', r => json(r, { current: { us_aqi: 58 } }));
  await ctx.route('https://nominatim.openstreetmap.org/**', r => json(r, { address: { city: 'Zhubei' } }));
  // CDN 全部擋掉：頁面必須只靠 repo 裡的函式庫運作
  for (const pat of ['https://cdn.jsdelivr.net/**', 'https://unpkg.com/**', 'https://cdn.tailwindcss.com/**', 'https://api.rainviewer.com/**', 'https://api.librewxr.net/**', 'https://tile.openstreetmap.org/**', 'https://fonts.googleapis.com/**']) await ctx.route(pat, r => r.abort());

  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base);
  await page.waitForSelector('#cmp-table table', { state: 'attached', timeout: 60000 });
  await page.waitForTimeout(1000);
  const text = s => page.textContent(s);
  const visible = () => page.evaluate(() => [...document.querySelectorAll('section[data-tab]')].filter(s => getComputedStyle(s).display !== 'none').map(s => s.dataset.sec).join(','));
  const checks = [];
  const check = (name, fn) => checks.push([name, fn]);

  check('時區：目前溫度與 12 小時起點用地點當地時間', async () => {
    const hr = new Date(NOW + OFF).getUTCHours();
    assert.strictEqual(await text('#curr-temp'), String(Math.round(10 + (48 + hr) % 97 / 10)));
    assert.strictEqual(await page.evaluate(() => STATE.charts.h.data.labels[0]), hr + ':00');
  });
  check('語言列四個按鈕都是單行', async () => {
    const hs = await page.$$eval('#btn-zh,#btn-ja,#btn-en,#style-btn,#theme-btn', x => x.map(e => Math.round(e.getBoundingClientRect().height)));
    assert.ok(hs.every(h => h <= 36), 'heights ' + hs);
    assert.strictEqual(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
  });
  check('分頁：概覽 / 模式 / 14日', async () => {
    assert.strictEqual(await visible(), 'details,h12,d8');
    await page.click('#tabbar button[data-tab=md]'); assert.strictEqual(await visible(), 'cmp,acc,ens');
    await page.click('#tabbar button[data-tab=d14]'); assert.strictEqual(await visible(), 'd14');
    assert.strictEqual(await page.$$eval('#list-14d > div', x => x.length), 14);
    await page.click('#tabbar button[data-tab=ov]');
  });
  check('準確度排行：由小到大、無資料的模式被標註、°F 單位換算', async () => {
    await page.click('#tabbar button[data-tab=md]');
    await page.waitForFunction(() => document.querySelectorAll('#acc-list > div').length > 0, null, { timeout: 20000 });
    const rows = await page.$$eval('#acc-list > div', x => x.map(e => e.innerText.replace(/\s+/g, ' ').trim()));
    assert.deepStrictEqual(rows.map(r => r.split(' ')[1]), ['ECMWF', 'ICON', 'JMA', 'GFS']);
    assert.ok(rows[0].endsWith('0.4°') && rows[3].endsWith('1.2°'), rows.join(' | '));
    assert.ok((await text('#acc-msg')).includes('AIFS'));
    await page.click('#tabbar button[data-tab=ov]');
  });
  check('詳細資訊與摘要', async () => {
    const tiles = await page.$$eval('#details-grid .mini-tile', x => x.map(e => e.innerText));
    assert.strictEqual(tiles.length, 6); assert.ok(tiles[0].includes('72%') && tiles[5].includes('58'));
    assert.ok((await text('#daily-summary')).length > 5);
  });
  check('°F 切換不重新請求 API；切回 °C', async () => {
    // 頁面是由「原始 °C」換算再四捨五入，所以預期值也要由原始值算，不能由已四捨五入的 °C 算
    const hr = new Date(NOW + OFF).getUTCHours(), raw = 10 + (48 + hr) % 97 / 10, before = mainHits;
    await page.click('button[aria-label=settings]');
    try {
      await page.click('#unit-btn-F'); await page.waitForTimeout(800);
      assert.strictEqual(Number(await text('#curr-temp')), Math.round(raw * 9 / 5 + 32));
      await page.click('#unit-btn-C'); await page.waitForTimeout(500);
      assert.strictEqual(Number(await text('#curr-temp')), Math.round(raw)); assert.strictEqual(mainHits, before);
    } finally { await page.click('#ui-set-close'); }
  });
  check('深色模式切換', async () => {
    await page.click('#theme-btn'); assert.ok(await page.evaluate(() => document.documentElement.classList.contains('dark')));
    await page.click('#theme-btn');
  });
  check('像素風圖表：六張圖都有畫，線的位置仍符合數值', async () => {
    await page.click('#tabbar button[data-tab=md]'); await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      const near = (c, x, y, hex) => {   // (x, y) 附近 ±3px 是否有該顏色的實心方格
        const k = c.currentDevicePixelRatio, d = c.ctx.getImageData((x - 3) * k, (y - 3) * k, 7 * k, 7 * k).data;
        const [R, G, B] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
        for (let i = 0; i < d.length; i += 4) if (d[i] === R && d[i + 1] === G && d[i + 2] === B && d[i + 3] === 255) return true;
        return false;
      };
      const out = {};
      for (const k of ['h', 'd', 'ch', 'cl', 'e', 'er']) {
        const c = STATE.charts[k]; c.stop(); c.options.animation = false; c.resize(360, 240); c.update(); c.stop(); c.draw();   // 測試時鐘是凍結的，動畫不會自己跑完
        const i = c.data.datasets.findIndex(s => (k === 'er' || s.type !== 'bar') && /^#/.test(s.borderColor) && !s.borderDash?.length), p = c.getDatasetMeta(i).data, col = c.data.datasets[i].borderColor;
        out[k] = c.getDatasetMeta(i).type === 'bar' ? near(c, p[0].x, p[0].y, col) : [1, 2, 3].every(j => near(c, (p[j].x + p[j + 1].x) / 2, (p[j].y + p[j + 1].y) / 2, col));
      }
      return out;
    });
    assert.deepStrictEqual(r, { h: true, d: true, ch: true, cl: true, e: true, er: true });
    await page.click('#tabbar button[data-tab=ov]');
  });
  check('風格開關：預設像素，可切回平滑，重新載入後記住', async () => {
    const look = p => p.evaluate(() => { const c = STATE.charts.d; return { px: isPixel(), pressed: document.getElementById('style-btn').getAttribute('aria-pressed'), radius: getComputedStyle(document.querySelector('.stat-card')).borderRadius, tension: c.getDatasetMeta(1).dataset.options.tension, bar: c.getDatasetMeta(0).data[0].options.borderRadius }; });
    const pixel = { px: true, pressed: 'true', radius: '0px', tension: 0, bar: 0 }, smooth = { px: false, pressed: 'false', radius: '24px', tension: 0.4, bar: 4 };
    assert.deepStrictEqual(await look(page), pixel);
    await page.click('#style-btn'); assert.deepStrictEqual(await look(page), smooth);
    const p2 = await ctx.newPage(); p2.on('pageerror', e => errors.push(e.message)); await p2.goto(base);
    await p2.waitForFunction(() => STATE.charts.d, null, { timeout: 20000 });
    assert.deepStrictEqual(await look(p2), smooth); await p2.close();
    await page.click('#style-btn'); assert.deepStrictEqual(await look(page), pixel);
  });
  check('天空背景：各種天氣日夜都畫得出來，且動畫會改變畫面', async () => {
    await page.waitForFunction(() => document.body.classList.contains('sky-on') && SKY.scene, null, { timeout: 20000 });
    const shots = await page.evaluate(async () => {
      SKY.lowPower = true; updateSkyMotion();   // 停掉計時器，由測試自己走格
      const out = [], snap = () => { renderSky(); return SKY.renderer.domElement.toDataURL(); };
      for (const [wx, day] of [['clear', true], ['overcast', true], ['rain', true], ['thunder', true], ['snow', true], ['clear', false], ['rain', false]]) {
        await setSky(wx, day);
        const a = snap(); for (let i = 0; i < 15; i++) SKY.step();
        out.push({ wx, day, a, moved: a !== snap(), dark: document.body.classList.contains('sky-dark') });
      }
      return out;
    });
    assert.strictEqual(new Set(shots.map(s => s.a)).size, shots.length);
    for (const s of shots) { assert.ok(s.moved, `${s.wx} 沒有動`); assert.strictEqual(s.dark, !s.day); }
    const strikes = await page.evaluate(async () => {   // 25 秒內的閃電次數：要有，但不能連閃
      await setSky('thunder', true);
      const bolt = SKY.scene.getObjectByName('bolt'); let n = 0, was = bolt.visible;
      const still = was; for (let i = 0; i < 312; i++) { SKY.step(); if (bolt.visible && !was) n++; was = bolt.visible; }
      return { still, n };
    });
    assert.ok(strikes.still && strikes.n >= 2 && strikes.n <= 5, JSON.stringify(strikes));
    const [w, cw] = await page.$eval('#sky', c => [c.width, c.clientWidth]); assert.strictEqual(w, Math.ceil(cw / 4));
  });
  check('天空背景：頁面開著時跟著當地時間變化，且全天文字對比足夠', async () => {
    const at = async min => { await ctx.clock.setFixedTime(tpeMidnight(0).getTime() - OFF + min * 60e3); return page.evaluate(() => {
      const old = SKY.scene; tickSky();
      const px = [...SKY.scene.children[0].material.map.image.data], ink = document.body.classList.contains('sky-dark') ? '#F8FAFC' : '#0F172A';
      const lum = c => c.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
      const L = lum([1, 3, 5].map(i => parseInt(ink.slice(i, i + 2), 16)));
      const contrast = Math.min(...[...Array(8)].map((_, i) => { const l = lum(px.slice(i * 4, i * 4 + 3)); return (Math.max(l, L) + 0.05) / (Math.min(l, L) + 0.05); }));
      return { px: px.join(), contrast, rebuilt: old !== SKY.scene, day: SKY.isDay, wx: document.getElementById('curr-wx').innerText };
    }); };
    try {
      for (const wx of ['partly', 'overcast']) {
        await page.evaluate(w => { SKY.wx = w; drawSky(); }, wx);
        for (let m = 0; m < 1440; m += 15) { const r = await at(m); assert.ok(r.contrast >= 4.5, `${wx} ${m} 分 對比 ${r.contrast.toFixed(2)}`); }
      }
      // 模擬資料：06:00 日出、17:30 日落
      const noon = await at(720), late = await at(1045), dusk = await at(1055), night = await at(1320);
      assert.ok(noon.day && late.day && !dusk.day && !night.day);
      assert.ok(!late.rebuilt && dusk.rebuilt && !night.rebuilt);
      assert.strictEqual(new Set([noon, late, dusk, night].map(r => r.px)).size, 4);
      assert.notStrictEqual(late.wx, dusk.wx);
    } finally { await ctx.clock.setFixedTime(NOW); await page.evaluate(() => refresh()); }
  });
  check('天空背景：低耗電（rAF 30fps）與減少動態效果時停止動畫，恢復後重新開始', async () => {
    const probe = ms => page.evaluate(async ms => { window.requestAnimationFrame = f => setTimeout(() => f(performance.now()), ms); await probeLowPower(); return !!SKY.timer; }, ms);
    const running = () => page.evaluate(() => !!SKY.timer);
    assert.strictEqual(await probe(10), true);
    assert.strictEqual(await probe(34), false);
    assert.strictEqual(await probe(10), true);
    await page.emulateMedia({ reducedMotion: 'reduce' }); await page.waitForTimeout(200); assert.strictEqual(await running(), false);
    await page.emulateMedia({ reducedMotion: null }); await page.waitForTimeout(200); assert.strictEqual(await running(), true);
  });
  check('切換語言後分頁名稱更新', async () => {
    await page.click('#btn-en'); await page.waitForTimeout(500);
    assert.strictEqual((await page.$$eval('#tabbar button', x => x.map(e => e.innerText))).join('/'), 'Overview/Models/14 Days');
    await page.click('#btn-zh');
  });
  check('Tailwind 編譯版樣式有生效', async () => {
    assert.ok(await page.evaluate(() => [...document.styleSheets].some(s => (s.href || '').endsWith('tailwind.css'))));
    assert.strictEqual(await page.$eval('.stat-card.bg-blue-600', e => getComputedStyle(e).borderTopWidth), '0px');
  });
  check('根網址轉到 RetroWeather.html，並保留參數', async () => {
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(base.replace('RetroWeather.html', '?a=1'));
    await p.waitForURL(/RetroWeather\.html\?a=1$/); await p.close();
  });
  check('帶傘提醒：有雨才出現', async () => {
    const tip = () => text('#umbrella');
    await page.evaluate(() => { STATE.rain12 = 0; renderDetails(null, null); });
    assert.strictEqual(await tip(), '');
    await page.evaluate(() => { STATE.rain12 = 1.5; renderDetails(null, null); });
    assert.ok((await tip()).includes('帶傘'));
    const at = p => page.evaluate(p => { STATE.rain12 = 0; renderDetails({ current: { time: '2026-01-01T10:00' }, hourly: { time: ['2026-01-01T10:00'], precipitation_probability: [p] } }, null); }, p);
    await at(49); assert.strictEqual(await tip(), '');
    await at(50); assert.ok((await tip()).includes('帶傘'));
  });
  check('穿搭提醒：分級與溫差門檻', async () => {
    const at = (a, b) => page.evaluate(([a, b]) => outfit(a, b), [a, b]);
    assert.ok((await at(30, 25)).includes('防曬'));
    assert.ok((await at(29.9, 25)).includes('短袖即可'));
    assert.ok((await at(18, 11)).includes('薄長袖') && !(await at(18, 11)).includes('溫差'));
    assert.ok((await at(11.9, 3.9)).includes('厚外套') && (await at(11.9, 3.9)).includes('溫差'));
    assert.strictEqual(await at(null, 3), '');
    assert.ok((await text('#outfit')).length > 2);
  });
  check('雷達：優先 LibreWXR（含預測），故障時退回 RainViewer', async () => {
    const now = Math.floor(NOW / 1000);
    const maps = (nowcast, age = 0) => ({ host: 'https://radar.test', radar: { past: [{ time: now - age - 600, path: '/a' }, { time: now - age, path: '/b' }], nowcast } });
    await ctx.route('https://radar.test/**', r => r.fulfill({ contentType: 'image/png', body: fs.readFileSync(path.join(ROOT, 'icon-512.png')) }));
    const libre = 'https://api.librewxr.net/**', rv = 'https://api.rainviewer.com/**';
    const open = async () => {
      // 清掉上一次的圖層，才能確定讀到的是這次載入的結果
      await page.evaluate(() => { RADAR.layers.forEach(l => l && RADAR.map.removeLayer(l)); RADAR.layers = []; });
      await page.click('button[aria-label=radar]');
      await page.waitForFunction(() => RADAR.layers.some(Boolean) && document.querySelector('#radar-map .leaflet-control-attribution').textContent.match(/LibreWXR|RainViewer/));
      const got = await page.evaluate(() => [RADAR.frames.length, document.querySelector('#radar-map .leaflet-control-attribution').textContent]);
      await page.click('#ui-radar-close'); return got;
    };
    await ctx.route(libre, r => json(r, maps([{ time: now + 600, path: '/c' }])));
    await ctx.route(rv, r => json(r, maps([])));
    let [n, credit] = await open();
    assert.strictEqual(n, 3); assert.ok(credit.includes('LibreWXR') && credit.includes('OpenStreetMap contributors'), credit);
    await ctx.route(libre, r => json(r, maps([], 7200)));       // 資料過期
    [n, credit] = await open(); assert.ok(n === 2 && credit.includes('RainViewer') && !credit.includes('LibreWXR'), credit);
    await ctx.route(libre, r => r.abort());                      // 服務掛掉
    [n, credit] = await open(); assert.ok(credit.includes('RainViewer'), credit);
  });
  check('定位失敗時顯示提示，切到固定地點就消失', async () => {
    const denied = await browser.newContext();   // 沒給 geolocation 權限
    await denied.route('**/*', r => r.request().url().startsWith('http://localhost') ? r.continue() : r.abort());
    const p = await denied.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(base);
    await p.waitForFunction(() => document.getElementById('geo-note').innerText.length > 0, null, { timeout: 20000 });
    await p.evaluate(() => switchLocation('zhubei'));
    assert.strictEqual(await p.textContent('#geo-note'), '');
    await denied.close();
  });
  check('地名搜尋結果不會被當成 HTML', async () => {
    const bad = '<img src=x onerror="window.pwned=1">';
    await ctx.route('https://geocoding-api.open-meteo.com/**', r => json(r, { results: [{ name: bad, country: bad, latitude: 1, longitude: 2 }] }));
    await page.click('#location-bar ~ button.btn-add-loc');
    await page.fill('#search-input', 'x'); await page.press('#search-input', 'Enter');
    await page.waitForSelector('#search-results > .bg-slate-50');
    assert.strictEqual(await page.$$eval('#search-results img', x => x.length), 0);
    assert.ok((await text('#search-results')).includes(bad));
    await page.click('#ui-cancel');
  });
  check('離線：網站與 API 都斷時，仍能重新開啟並顯示快取', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready);
    apiDown = true;
    srv.closeAllConnections(); srv.close();      // 只剩 Service Worker 的快取
    const p2 = await ctx.newPage(); p2.on('pageerror', e => errors.push(e.message));
    await p2.goto(base);
    await p2.waitForFunction(() => document.getElementById('stale-note').innerText.length > 0, null, { timeout: 40000 });
    assert.ok((await p2.textContent('#curr-temp')).trim() !== '--');
    await p2.waitForFunction(() => document.body.classList.contains('sky-on'), null, { timeout: 20000 }); await p2.close();
  });

  let failed = 0;
  for (const [name, fn] of checks) {
    try { await fn(); console.log('ok   -', name); } catch (e) { failed++; console.log('FAIL -', name, '\n      ', String(e.message).split('\n')[0]); }
  }
  if (errors.length) { failed++; console.log('FAIL - 頁面錯誤:', errors); }
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
