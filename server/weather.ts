import type { BriefingWeather } from '../src/types/hub';

export class WeatherError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'WeatherError';
  }
}

export interface WeatherQuery {
  lat?: number;
  lon?: number;
  city?: string;
  tz?: string;
}

type FetchFn = typeof fetch;

const CACHE_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5000;
const cache = new Map<string, { at: number; value: BriefingWeather }>();

export function mapWmoCodeToCondition(code: number, isDay = 1): string {
  if (code === 0) return isDay ? 'Clear Sky' : 'Clear Night';
  if (code === 1) return 'Mostly Clear';
  if (code === 2) return 'Partly Cloudy';
  if (code === 3) return 'Overcast';
  if (code === 45 || code === 48) return 'Foggy';
  if (code >= 51 && code <= 55) return 'Light Drizzle';
  if (code === 56 || code === 57) return 'Freezing Drizzle';
  if (code >= 61 && code <= 65) return code === 65 ? 'Heavy Rain' : 'Light Rain';
  if (code === 66 || code === 67) return 'Freezing Rain';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code >= 80 && code <= 82) return 'Rain Showers';
  if (code === 85 || code === 86) return 'Snow Showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Mild';
}

const TIMEZONE_CITY_HINTS: Record<string, string> = {
  'America/Los_Angeles': 'Los Angeles',
  'America/New_York': 'New York',
  'America/Chicago': 'Chicago',
  'America/Denver': 'Denver',
  'America/Phoenix': 'Phoenix',
  'America/Toronto': 'Toronto',
  'Europe/London': 'London',
  'Europe/Paris': 'Paris',
  'Europe/Berlin': 'Berlin',
  'Asia/Kolkata': 'Hyderabad',
  'Asia/Calcutta': 'Kolkata',
  'Asia/Tokyo': 'Tokyo',
  'Asia/Singapore': 'Singapore',
  'Asia/Dubai': 'Dubai',
  'Australia/Sydney': 'Sydney',
};

export function inferFallbackCityFromTz(tz: string): string {
  if (TIMEZONE_CITY_HINTS[tz]) return TIMEZONE_CITY_HINTS[tz];
  const slashIdx = tz.indexOf('/');
  if (slashIdx !== -1) {
    const tail = tz.slice(slashIdx + 1).replace(/_/g, ' ').trim();
    if (tail && tail.length <= 40) return tail;
  }
  return 'London';
}

async function getJson<T>(url: string, fetchFn: FetchFn): Promise<T | null> {
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function reverseGeocode(lat: number, lon: number, fetchFn: FetchFn): Promise<string> {
  const data = await getJson<{
    city?: string;
    locality?: string;
    principalSubdivision?: string;
    countryCode?: string;
  }>(
    `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&localityLanguage=en`,
    fetchFn,
  );
  const primary = data?.city || data?.locality || data?.principalSubdivision;
  if (!data || !primary) return 'Local Weather';
  const secondary =
    data.principalSubdivision && data.principalSubdivision !== primary
      ? data.principalSubdivision
      : data.countryCode;
  return secondary ? `${primary}, ${secondary}` : primary;
}

export async function fetchWeather(
  query: WeatherQuery,
  fetchFn: FetchFn = fetch,
): Promise<BriefingWeather> {
  const hasCoords =
    typeof query.lat === 'number' &&
    typeof query.lon === 'number' &&
    Number.isFinite(query.lat) &&
    Number.isFinite(query.lon) &&
    Math.abs(query.lat) <= 90 &&
    Math.abs(query.lon) <= 180;

  const cityName = query.city?.trim().slice(0, 80) || '';
  const cacheKey = hasCoords
    ? `${query.lat!.toFixed(2)},${query.lon!.toFixed(2)}`
    : `city:${(cityName || inferFallbackCityFromTz(query.tz ?? '')).toLowerCase()}`;

  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;

  let latitude: number;
  let longitude: number;
  let location: string;

  if (hasCoords) {
    latitude = query.lat!;
    longitude = query.lon!;
    location = await reverseGeocode(latitude, longitude, fetchFn);
  } else {
    const name = cityName || inferFallbackCityFromTz(query.tz ?? '');
    const geo = await getJson<{
      results?: Array<{
        latitude: number;
        longitude: number;
        name: string;
        admin1?: string;
        country_code?: string;
      }>;
    }>(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=en&format=json`,
      fetchFn,
    );
    if (!geo) throw new WeatherError('Location lookup failed. Try another city.', 502);
    const match = geo.results?.[0];
    if (!match) throw new WeatherError(`Could not find location "${name}".`, 404);
    latitude = match.latitude;
    longitude = match.longitude;
    location = match.admin1
      ? `${match.name}, ${match.admin1}`
      : match.country_code
        ? `${match.name}, ${match.country_code}`
        : match.name;
  }

  const forecast = await getJson<{
    current?: {
      temperature_2m?: number;
      apparent_temperature?: number;
      relative_humidity_2m?: number;
      weather_code?: number;
      wind_speed_10m?: number;
      is_day?: number;
    };
    daily?: {
      temperature_2m_max?: number[];
      temperature_2m_min?: number[];
      precipitation_probability_max?: number[];
    };
  }>(
    `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
      `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`,
    fetchFn,
  );
  if (!forecast) throw new WeatherError('Live weather service unavailable right now.', 502);

  const cur = forecast.current;
  const daily = forecast.daily;
  if (!cur || typeof cur.temperature_2m !== 'number') {
    throw new WeatherError('Weather reading incomplete.', 502);
  }

  const rain = daily?.precipitation_probability_max?.[0];
  const value: BriefingWeather = {
    tempC: Math.round(cur.temperature_2m),
    feelsLikeC:
      typeof cur.apparent_temperature === 'number' ? Math.round(cur.apparent_temperature) : undefined,
    humidityPct:
      typeof cur.relative_humidity_2m === 'number' ? Math.round(cur.relative_humidity_2m) : undefined,
    condition: mapWmoCodeToCondition(cur.weather_code ?? 0, cur.is_day ?? 1),
    highC: Math.round(daily?.temperature_2m_max?.[0] ?? cur.temperature_2m),
    lowC: Math.round(daily?.temperature_2m_min?.[0] ?? cur.temperature_2m),
    windKmh: Math.round(cur.wind_speed_10m ?? 0),
    precipChancePct: typeof rain === 'number' ? Math.round(rain) : undefined,
    location,
    lat: latitude,
    lon: longitude,
  };

  cache.set(cacheKey, { at: Date.now(), value });
  return value;
}
