// 每天記錄各模式「前一天的預測」與共同實況，寫進 CSV。見 docs/auto-model-plan.md。
// 用法：node scripts/log-accuracy.js accuracy.csv
// shortcut: 實況用 ERA5 再分析（約晚 5 天、非實測，且偏向 ECMWF 系）；有中央氣象署金鑰後改用測站觀測。
const fs = require('fs');

const PLACE = { name: 'zhubei', lat: 24.8388, lon: 121.0043 };   // 只記固定地點，不記使用者 GPS
const MODELS = ['jma_seamless', 'ecmwf_ifs025', 'gfs_global', 'icon_seamless', 'ecmwf_aifs025_single'];
const DAYS = 30;   // 每次重算最近 30 天，漏跑或實況晚到都會自動補齊
const HEAD = 'date,place,model,tmax_fcst,tmin_fcst,rain_fcst,tmax_obs,tmin_obs,rain_obs';

const round = v => Math.round(v * 10) / 10;

// 逐時預測 → 每日 {tmax,tmin,rain}；缺任何一小時的日子不算
function dailyFromHourly(h) {
    const days = {};
    h.time.forEach((t, i) => {
        const temp = h.temperature_2m_previous_day1[i], rain = h.precipitation_previous_day1[i];
        if (temp == null || rain == null) return;
        (days[t.slice(0, 10)] ||= []).push([temp, rain]);
    });
    return Object.fromEntries(Object.entries(days).filter(([, v]) => v.length === 24).map(([d, v]) => [d, {
        tmax: Math.max(...v.map(x => x[0])), tmin: Math.min(...v.map(x => x[0])), rain: round(v.reduce((s, x) => s + x[1], 0))
    }]));
}

// 以 date+place+model 為鍵更新；舊資料保留
function merge(csv, rows) {
    const byKey = new Map();
    for (const line of [...csv.split('\n').slice(1), ...rows]) if (line) byKey.set(line.split(',').slice(0, 3).join(','), line);
    return [HEAD, ...[...byKey.keys()].sort().map(k => byKey.get(k))].join('\n') + '\n';
}

async function getJson(url) {
    for (let i = 0; ; i++) {
        try {
            const j = await (await fetch(url)).json();
            if (j.error) throw new Error(j.reason);
            return j;
        } catch (e) {
            if (i === 3) throw e;
            await new Promise(r => setTimeout(r, 5000 * (i + 1)));
        }
    }
}

async function main(file) {
    const at = `latitude=${PLACE.lat}&longitude=${PLACE.lon}&timezone=Asia%2FTaipei`;
    const day = n => new Date(Date.now() + 8 * 3600e3 - n * 864e5).toISOString().slice(0, 10);
    const obs = (await getJson(`https://archive-api.open-meteo.com/v1/archive?${at}&start_date=${day(DAYS)}&end_date=${day(1)}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&models=era5_seamless`)).daily;
    const rows = [], failed = [];
    for (const model of MODELS) {
        try {
            const j = await getJson(`https://previous-runs-api.open-meteo.com/v1/forecast?${at}&hourly=temperature_2m_previous_day1,precipitation_previous_day1&past_days=${DAYS}&forecast_days=1&models=${model}`);
            const fc = dailyFromHourly(j.hourly);
            let n = 0;
            obs.time.forEach((d, i) => {
                const f = fc[d], o = [obs.temperature_2m_max[i], obs.temperature_2m_min[i], obs.precipitation_sum[i]];
                if (f && o.every(v => v != null)) { rows.push([d, PLACE.name, model, f.tmax, f.tmin, f.rain, ...o].join(',')); n++; }
            });
            console.log(model, n, 'days');
            if (!n) failed.push(model);
        } catch (e) { console.log(model, 'FAILED:', e.message); failed.push(model); }
    }
    if (failed.length) console.log(`::warning::no data for ${failed.join(', ')}`);
    if (!rows.length) throw new Error('nothing recorded');
    fs.writeFileSync(file, merge(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', rows));
}

module.exports = { dailyFromHourly, merge, HEAD };
if (require.main === module) main(process.argv[2] || 'accuracy.csv').catch(e => { console.error(e.message); process.exit(1); });
