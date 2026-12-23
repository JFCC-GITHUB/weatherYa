const assert = require('assert');
const { dailyFromHourly, merge, HEAD } = require('../scripts/log-accuracy.js');
const hours = (d, n) => Array.from({ length: n }, (_, i) => `${d}T${String(i).padStart(2, '0')}:00`);
const time = [...hours('2026-01-01', 24), ...hours('2026-01-02', 23)];
assert.deepStrictEqual(dailyFromHourly({ time, temperature_2m_previous_day1: time.map((_, i) => i % 24), precipitation_previous_day1: time.map(() => 0.1) }),
    { '2026-01-01': { tmax: 23, tmin: 0, rain: 2.4 } });   // 不足 24 小時的日子不算
const one = merge('', ['2026-01-02,zhubei,a,1,1,0,2,2,0', '2026-01-01,zhubei,a,1,1,0,2,2,0']);
const two = merge(one, ['2026-01-01,zhubei,a,9,1,0,2,2,0']);
assert.strictEqual(two, `${HEAD}\n2026-01-01,zhubei,a,9,1,0,2,2,0\n2026-01-02,zhubei,a,1,1,0,2,2,0\n`);
console.log('ok   - log-accuracy');
