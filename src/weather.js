const https = require('https');

let weatherCache = null;
let cacheTime = 0;
const CACHE_DURATION = 60 * 60 * 1000; // 1 hour
let fetchInProgress = null; // prevent concurrent fetches

function fetchOnce() {
    return new Promise((resolve) => {
        const req = https.get('https://wttr.in/Jerusalem?format=j1', (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    resolve(JSON.parse(data));
                } catch (e) {
                    console.error('[WEATHER] Parse error:', e.message);
                    resolve(null);
                }
            });
        });
        req.on('error', (e) => {
            console.error('[WEATHER] Request error:', e.message);
            resolve(null);
        });
        req.setTimeout(10000, () => {
            console.error('[WEATHER] Request timeout');
            req.destroy();
            resolve(null);
        });
    });
}

async function fetchWeatherData() {
    const now = Date.now();
    if (weatherCache && (now - cacheTime) < CACHE_DURATION) {
        return weatherCache;
    }

    // If a fetch is already in progress, wait for it instead of starting another
    if (fetchInProgress) return fetchInProgress;

    fetchInProgress = (async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
            const data = await fetchOnce();
            if (data) {
                weatherCache = data;
                cacheTime = Date.now();
                console.log('[WEATHER] Fetched successfully');
                return data;
            }
            if (attempt === 0) console.log('[WEATHER] Retrying...');
        }
        console.error('[WEATHER] Failed to fetch weather data');
        return weatherCache; // stale cache fallback
    })();

    try {
        return await fetchInProgress;
    } finally {
        fetchInProgress = null;
    }
}

function formatDayWeather(day) {
    const min = day.mintempC;
    const max = day.maxtempC;
    const desc = day.hourly?.[4]?.weatherDesc?.[0]?.value || 'Unknown';
    const rainChance = Math.max(...day.hourly.map(h => parseInt(h.chanceofrain) || 0));

    let result = `${min}-${max}°C, ${desc}`;
    if (rainChance > 30) {
        result += ` (${rainChance}% rain)`;
    }
    return result;
}

async function getTodayWeather() {
    const data = await fetchWeatherData();
    if (!data?.weather?.[0]) return 'Weather unavailable';
    return formatDayWeather(data.weather[0]);
}

async function getWeekForecast() {
    const data = await fetchWeatherData();
    if (!data?.weather) return null;

    const today = new Date();
    return data.weather.map((day, i) => {
        const d = new Date(today);
        d.setDate(today.getDate() + i);
        const dayName = d.toLocaleDateString('en-US', { weekday: 'short' });
        const dateStr = d.toISOString().split('T')[0];
        return `${dateStr} (${dayName}): ${formatDayWeather(day)}`;
    }).join('\n');
}

module.exports = { fetchWeatherData, getTodayWeather, getWeekForecast, formatDayWeather };
