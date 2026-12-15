import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Language } from '../utils/i18n';

export type ThemePreference = 'auto' | 'light' | 'dark';

export interface GeoCoords {
  lat: number;
  lng: number;
  updatedAt: number;
}

export interface AutoThemeResult {
  theme: 'light' | 'dark';
  source: 'gps' | 'system' | 'clock';
  sunriseStr?: string;
  sunsetStr?: string;
  detail: string;
}

/**
 * Formats latitude and longitude with proper hemisphere labels (N/S, E/O/W).
 */
export function formatGeoCoords(coords: GeoCoords, lang: Language = 'de'): string {
  const latDir = coords.lat >= 0 ? 'N' : 'S';
  const lngDir = coords.lng >= 0 ? (lang === 'de' ? 'O' : 'E') : 'W';
  const fmt = (val: number) => {
    const abs = Math.abs(val);
    return lang === 'de' ? String(abs).replace('.', ',') : String(abs);
  };
  return `${fmt(coords.lat)}° ${latDir}, ${fmt(coords.lng)}° ${lngDir}`;
}

/**
 * Calculates exact astronomical sunrise and sunset for a given date, latitude and longitude.
 * Evaluates UTC day offsets (-1, 0, +1) to select the solar cycle centered on the local solar day,
 * avoiding UTC midnight wrap-around bugs in Asia/Oceania and the Americas.
 */
export function getSolarDayNight(date: Date, lat: number, lng: number): {
  sunrise: Date;
  sunset: Date;
  isDay: boolean;
} {
  const nowMs = date.getTime();
  const baseUtcMidnightMs = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const latRad = (lat * Math.PI) / 180;

  let bestNoonDiff = Infinity;
  let bestSunriseMs = nowMs;
  let bestSunsetMs = nowMs;

  for (const dayOffset of [-1, 0, 1]) {
    const dayMidnightMs = baseUtcMidnightMs + dayOffset * 86_400_000;
    const d = new Date(dayMidnightMs);
    const startOfYearUtc = Date.UTC(d.getUTCFullYear(), 0, 0);
    const dayOfYear = Math.floor((dayMidnightMs - startOfYearUtc) / 86_400_000);

    const b = ((2 * Math.PI) / 365) * (dayOfYear - 81);
    const declination = 23.45 * Math.sin(b);
    const decRad = (declination * Math.PI) / 180;

    const cosHourAngle = -Math.tan(latRad) * Math.tan(decRad);
    const clampedCos = Math.max(-1, Math.min(1, cosHourAngle));
    const hourAngle = (Math.acos(clampedCos) * 180) / Math.PI;

    const eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
    const solarNoonUtcHours = 12 - lng / 15 - eot / 60;
    const noonMs = dayMidnightMs + solarNoonUtcHours * 3_600_000;
    const diff = Math.abs(nowMs - noonMs);

    if (diff < bestNoonDiff) {
      bestNoonDiff = diff;
      const halfDayMs = (hourAngle / 15) * 3_600_000;
      bestSunriseMs = noonMs - halfDayMs;
      bestSunsetMs = noonMs + halfDayMs;
    }
  }

  const sunrise = new Date(bestSunriseMs);
  const sunset = new Date(bestSunsetMs);
  const isDay = nowMs >= bestSunriseMs && nowMs < bestSunsetMs;

  return { sunrise, sunset, isDay };
}

function getStoredGeoCoords(): GeoCoords | null {
  try {
    const raw = localStorage.getItem('science_iq_user_coords');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.lat === 'number' && typeof parsed?.lng === 'number') {
        return parsed;
      }
    }
  } catch {
    // Ignore errors
  }
  return null;
}

function getStoredThemePref(): ThemePreference {
  try {
    const stored = localStorage.getItem('science_iq_theme_preference');
    if (stored === 'light' || stored === 'dark' || stored === 'auto') {
      return stored;
    }
  } catch {
    // Ignore localStorage errors
  }
  return 'auto';
}

/**
 * Computes theme automatically with 3-tier intelligence:
 * 1. Exact GPS solar calculation (if coordinates available)
 * 2. Operating system / browser dark mode schedule (prefers-color-scheme)
 * 3. Seasonal clock threshold (adjusted for winter/summer day lengths)
 */
export function computeAutoTheme(coords: GeoCoords | null, lang: 'de' | 'en' = 'de'): AutoThemeResult {
  const now = new Date();

  // 1. If GPS coordinates are available, compute exact astronomical sunrise/sunset
  if (coords && typeof coords.lat === 'number' && typeof coords.lng === 'number') {
    const { sunrise, sunset, isDay } = getSolarDayNight(now, coords.lat, coords.lng);
    const sunriseStr = sunrise.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const sunsetStr = sunset.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return {
      theme: isDay ? 'light' : 'dark',
      source: 'gps',
      sunriseStr,
      sunsetStr,
      detail:
        lang === 'de'
          ? `GPS: Sonnenaufgang ${sunriseStr}, Sonnenuntergang ${sunsetStr} (${isDay ? 'Tag = Hell' : 'Nacht = Dunkel'})`
          : `GPS: Sunrise ${sunriseStr}, Sunset ${sunsetStr} (${isDay ? 'Day = Light' : 'Night = Dark'})`,
    };
  }

  // 2. Check system / OS theme preference (Android scheduled dark mode / Linux theme)
  if (typeof window !== 'undefined' && window.matchMedia) {
    const isSystemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isSystemLight = window.matchMedia('(prefers-color-scheme: light)').matches;
    if (isSystemDark || isSystemLight) {
      return {
        theme: isSystemDark ? 'dark' : 'light',
        source: 'system',
        detail:
          lang === 'de'
            ? `System / Browser: Orientiert am Betriebssystem (${isSystemDark ? 'Dunkelmodus' : 'Hellmodus'})`
            : `System / Browser: Matched to OS theme (${isSystemDark ? 'Dark Mode' : 'Light Mode'})`,
      };
    }
  }

  // 3. Fallback to seasonal clock hour (Winter: 07:00 - 17:30, Summer: 06:00 - 20:30)
  const month = now.getMonth();
  const isWinterHalf = month >= 9 || month <= 2; // Oct - March
  const dayStart = isWinterHalf ? 7 : 6;
  const dayEnd = isWinterHalf ? 17.5 : 20.5;
  const currentHour = now.getHours() + now.getMinutes() / 60;
  const isDay = currentHour >= dayStart && currentHour < dayEnd;
  const dayEndStr = `${Math.floor(dayEnd)}:${dayEnd % 1 ? '30' : '00'}`;

  return {
    theme: isDay ? 'light' : 'dark',
    source: 'clock',
    detail:
      lang === 'de'
        ? `Ortszeit (${isDay ? 'Tag = Hell' : 'Nacht = Dunkel'}, Richtwert ${dayStart}:00–${dayEndStr})`
        : `Local Time (${isDay ? 'Day = Light' : 'Night = Dark'}, approx ${dayStart}:00–${dayEndStr})`,
  };
}

export function useAutoTheme(lang: Language) {
  const [themePref, setThemePref] = useState<ThemePreference>(getStoredThemePref);
  const [geoCoords, setGeoCoords] = useState<GeoCoords | null>(getStoredGeoCoords);
  const [isLocating, setIsLocating] = useState<boolean>(false);
  const [locationStatus, setLocationStatus] = useState<string | null>(null);
  const [autoThemeInfo, setAutoThemeInfo] = useState<AutoThemeResult>(() =>
    computeAutoTheme(getStoredGeoCoords(), lang)
  );

  const effectiveTheme: 'light' | 'dark' = themePref === 'auto' ? autoThemeInfo.theme : themePref;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (effectiveTheme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [effectiveTheme]);

  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleStatusClear = useCallback((delayMs = 4000) => {
    if (statusTimerRef.current !== null) {
      clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = setTimeout(() => {
      statusTimerRef.current = null;
      setLocationStatus(null);
    }, delayMs);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) {
        clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const update = () => {
      const next = computeAutoTheme(geoCoords, lang);
      setAutoThemeInfo((prev) =>
        prev.theme === next.theme &&
        prev.source === next.source &&
        prev.detail === next.detail &&
        prev.sunriseStr === next.sunriseStr &&
        prev.sunsetStr === next.sunsetStr
          ? prev
          : next
      );
    };
    update();
    if (themePref !== 'auto') return;

    const timer = setInterval(update, 60000);

    let mql: MediaQueryList | null = null;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      mql = window.matchMedia('(prefers-color-scheme: dark)');
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', update);
      } else if (typeof mql.addListener === 'function') {
        mql.addListener(update);
      }
    }

    return () => {
      clearInterval(timer);
      if (mql) {
        if (typeof mql.removeEventListener === 'function') {
          mql.removeEventListener('change', update);
        } else if (typeof mql.removeListener === 'function') {
          mql.removeListener(update);
        }
      }
    };
  }, [geoCoords, lang, themePref]);

  const requestGeoLocation = useCallback(
    (e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setLocationStatus(
          lang === 'de'
            ? 'Standortbestimmung wird von diesem Browser nicht unterstützt.'
            : 'Geolocation is not supported by this browser.'
        );
        scheduleStatusClear(4000);
        return;
      }

      if (statusTimerRef.current !== null) {
        clearTimeout(statusTimerRef.current);
        statusTimerRef.current = null;
      }
      setIsLocating(true);
      setLocationStatus(lang === 'de' ? 'Standort wird ermittelt…' : 'Locating…');

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setIsLocating(false);
          const coords: GeoCoords = {
            lat: Math.round(pos.coords.latitude * 100) / 100,
            lng: Math.round(pos.coords.longitude * 100) / 100,
            updatedAt: Date.now(),
          };
          setGeoCoords(coords);
          try {
            localStorage.setItem('science_iq_user_coords', JSON.stringify(coords));
          } catch {}
          setAutoThemeInfo(computeAutoTheme(coords, lang));
          setLocationStatus(
            lang === 'de'
              ? `Standort aktiv: ${formatGeoCoords(coords, 'de')}`
              : `Location active: ${formatGeoCoords(coords, 'en')}`
          );
          scheduleStatusClear(4000);
        },
        (err) => {
          setIsLocating(false);
          console.warn('Geolocation prompt error / denied:', err);
          setLocationStatus(
            lang === 'de'
              ? 'Standort nicht verfügbar – nutze System-/Ortszeit.'
              : 'Location unavailable – using system/local time.'
          );
          scheduleStatusClear(4000);
        },
        { timeout: 10000, enableHighAccuracy: false }
      );
    },
    [lang, scheduleStatusClear]
  );

  const handleSelectTheme = useCallback((mode: ThemePreference) => {
    setThemePref(mode);
    try {
      localStorage.setItem('science_iq_theme_preference', mode);
    } catch {}
  }, []);

  return {
    themePref,
    geoCoords,
    isLocating,
    locationStatus,
    autoThemeInfo,
    effectiveTheme,
    requestGeoLocation,
    handleSelectTheme,
  };
}
