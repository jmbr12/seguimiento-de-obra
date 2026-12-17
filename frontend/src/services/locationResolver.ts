import type { LocationSource } from '../types/domain';
import type { ExtractedExifInfo } from './imageProcessor';

export interface ResolvedLocation {
  lon_wgs84: number | null;
  lat_wgs84: number | null;
  altitude_m: number | null;
  gps_accuracy_m: number | null;
  location_source: LocationSource;
  warning?: string;
}

const LAST_POSITION_STORAGE_KEY = 'seguimiento_obra_last_position_v1';

export interface StoredCoordinate {
  lon: number;
  lat: number;
  updatedAt: number;
}

export function saveLastKnownCoordinate(lon: number, lat: number): void {
  try {
    const payload: StoredCoordinate = {
      lon: Number(lon.toFixed(6)),
      lat: Number(lat.toFixed(6)),
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(LAST_POSITION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignorar en modo privado restringido
  }
}

export function getLastKnownCoordinate(): StoredCoordinate | null {
  try {
    const raw = window.localStorage.getItem(LAST_POSITION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<StoredCoordinate>;
    if (
      typeof parsed.lon === 'number' &&
      typeof parsed.lat === 'number' &&
      Number.isFinite(parsed.lon) &&
      Number.isFinite(parsed.lat)
    ) {
      return {
        lon: parsed.lon,
        lat: parsed.lat,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function requestBrowserGeolocation(timeoutMs = 5000): Promise<ResolvedLocation> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      resolve({
        lon_wgs84: null,
        lat_wgs84: null,
        altitude_m: null,
        gps_accuracy_m: null,
        location_source: 'none',
        warning: 'El dispositivo no expone geolocalización web.',
      });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lon = Number(position.coords.longitude.toFixed(7));
        const lat = Number(position.coords.latitude.toFixed(7));
        const altitudeM =
          typeof position.coords.altitude === 'number' &&
          Number.isFinite(position.coords.altitude)
            ? Number(position.coords.altitude.toFixed(2))
            : null;
        const accuracyM =
          typeof position.coords.accuracy === 'number' &&
          Number.isFinite(position.coords.accuracy)
            ? Number(position.coords.accuracy.toFixed(1))
            : null;

        saveLastKnownCoordinate(lon, lat);

        resolve({
          lon_wgs84: lon,
          lat_wgs84: lat,
          altitude_m: altitudeM,
          gps_accuracy_m: accuracyM,
          location_source: 'browser_gps',
        });
      },
      (error) => {
        let warning = 'No se pudo obtener señal GPS en 5 s.';
        if (error.code === error.PERMISSION_DENIED) {
          warning = 'Permiso de ubicación denegado en el navegador.';
        } else if (error.code === error.POSITION_UNAVAILABLE) {
          warning = 'Posición GPS no disponible (interior, túnel o sin señal).';
        } else if (error.code === error.TIMEOUT) {
          warning = 'Tiempo de espera agotado al obtener GPS (5 s).';
        }

        resolve({
          lon_wgs84: null,
          lat_wgs84: null,
          altitude_m: null,
          gps_accuracy_m: null,
          location_source: 'none',
          warning,
        });
      },
      {
        enableHighAccuracy: true,
        timeout: timeoutMs,
        maximumAge: 15000,
      }
    );
  });
}

/**
 * Resuelve la ubicación siguiendo la jerarquía de 3 niveles:
 * 1) GPS EXIF de la foto
 * 2) Geolocation API del dispositivo (timeout 5 s, alta precisión)
 * 3) Fallback explícito a `pk_only` (si hay PK) o `none` (para marcar en mapa o completar PK)
 */
export async function resolveCaptureLocation(
  exif: ExtractedExifInfo | null,
  options: { pkRaw?: string; timeoutMs?: number } = {}
): Promise<ResolvedLocation> {
  if (
    exif &&
    exif.lon_wgs84 !== null &&
    exif.lat_wgs84 !== null &&
    Number.isFinite(exif.lon_wgs84) &&
    Number.isFinite(exif.lat_wgs84)
  ) {
    saveLastKnownCoordinate(exif.lon_wgs84, exif.lat_wgs84);
    return {
      lon_wgs84: exif.lon_wgs84,
      lat_wgs84: exif.lat_wgs84,
      altitude_m: exif.altitude_m,
      gps_accuracy_m: null,
      location_source: 'exif_gps',
    };
  }

  const browserGeo = await requestBrowserGeolocation(options.timeoutMs ?? 5000);
  if (browserGeo.lon_wgs84 !== null && browserGeo.lat_wgs84 !== null) {
    return browserGeo;
  }

  const hasPk = Boolean(options.pkRaw && options.pkRaw.trim().length > 0);
  return {
    lon_wgs84: null,
    lat_wgs84: null,
    altitude_m: null,
    gps_accuracy_m: null,
    location_source: hasPk ? 'pk_only' : 'none',
    warning: browserGeo.warning,
  };
}
