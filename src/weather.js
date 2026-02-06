const https = require('https');

let weatherCache = null;
let cacheTime = 0;
const CACHE_DURATION = 60 * 60 * 1000; // 1 hour
let fetchInProgress = null;

// WMO Weather codes to descriptions
const WEATHER_CODES = {
    0: 'Clear', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
    45: 'Foggy', 48: 'Icy fog',
    51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle',
    61: 'Light rain', 63: 'Rain', 65: 'Heavy rain',
    71: 'Light snow', 73: 'Snow', 75: 'Heavy snow',
    80: 'Light showers', 81: 'Showers', 82: 'Heavy showers',
    95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Heavy thunderstorm'
};

function fetchOnce() {
    return new Promise((resolve) => {
        // Open-Meteo API - free, no key needed, fast
        const url = 'https://api.open-meteo.com/v1/forecast?latitude=31.77&longitude=35.21&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&timezone=Asia/Jerusalem';
        const req = https.get(url, (res) => {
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
        req.setTimeout(5000, () => {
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

    if (fetchInProgress) return fetchInProgress;

    fetchInProgress = (async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
            const data = await fetchOnce();
            if (data?.daily) {
                weatherCache = data;
                cacheTime = Date.now();
                console.log('[WEATHER] Fetched successfully');
                return data;
            }
            if (attempt === 0) console.log('[WEATHER] Retrying...');
        }
        console.error('[WEATHER] Failed to fetch weather data');
        return weatherCache;
    })();

    try {
        return await fetchInProgress;
    } finally {
        fetchInProgress = null;
    }
}

function formatDayWeather(daily, index) {
    const min = Math.round(daily.temperature_2m_min[index]);
    const max = Math.round(daily.temperature_2m_max[index]);
    const code = daily.weather_code[index];
    const rain = daily.precipitation_probability_max[index];
    const desc = WEATHER_CODES[code] || 'Unknown';

    let result = `${min}-${max}°C, ${desc}`;
    if (rain > 30) {
        result += ` (${rain}% rain)`;
    }
    return result;
}

async function getTodayWeather() {
    const data = await fetchWeatherData();
    if (!data?.daily) return 'Weather unavailable';
    return formatDayWeather(data.daily, 0);
}

async function getWeekForecast() {
    const data = await fetchWeatherData();
    if (!data?.daily?.time) return null;

    return data.daily.time.map((date, i) => {
        const d = new Date(date + 'T12:00:00');
        const dayName = d.toLocaleDateString('en-US', { weekday: 'short' });
        return `${date} (${dayName}): ${formatDayWeather(data.daily, i)}`;
    }).join('\n');
}

module.exports = { fetchWeatherData, getTodayWeather, getWeekForecast, formatDayWeather };
