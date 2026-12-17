import exifr from 'exifr';

export interface ExtractedExifInfo {
  lon_wgs84: number | null;
  lat_wgs84: number | null;
  altitude_m: number | null;
  captured_at: string | null;
  raw: Record<string, unknown> | null;
}

export interface ProcessedImageResult {
  blob: Blob;
  filename: string;
  mimeType: string;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  widthPx: number | null;
  heightPx: number | null;
  originalQuality: boolean;
  exif: ExtractedExifInfo;
}

const MAX_DIMENSION_PX = 2048;
const JPEG_QUALITY = 0.82;

function isValidCoordinate(lon: unknown, lat: unknown): boolean {
  if (typeof lon !== 'number' || typeof lat !== 'number') {
    return false;
  }
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
    return false;
  }
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
    return false;
  }
  // Evitar coordenada nula (0, 0) típica de cámaras sin fijación satelital
  if (Math.abs(lon) < 0.00001 && Math.abs(lat) < 0.00001) {
    return false;
  }
  return true;
}

function toIsoDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'string') {
    const normalized = value.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3');
    const parsed = new Date(normalized);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return null;
}

/**
 * Extrae metadatos EXIF y coordenadas GPS ANTES de cualquier compresión en canvas.
 */
export async function extractExifMetadata(file: File): Promise<ExtractedExifInfo> {
  try {
    const parsed = (await exifr.parse(file, {
      gps: true,
      tiff: true,
      exif: true,
      translateValues: true,
    })) as Record<string, unknown> | undefined;

    let lat: number | null =
      typeof parsed?.latitude === 'number' ? parsed.latitude : null;
    let lon: number | null =
      typeof parsed?.longitude === 'number' ? parsed.longitude : null;

    if (!isValidCoordinate(lon, lat)) {
      const gpsOnly = (await exifr.gps(file).catch(() => null)) as
        | { latitude?: number; longitude?: number }
        | null;
      if (gpsOnly && isValidCoordinate(gpsOnly.longitude, gpsOnly.latitude)) {
        lon = gpsOnly.longitude ?? null;
        lat = gpsOnly.latitude ?? null;
      } else {
        lon = null;
        lat = null;
      }
    }

    let altitudeM: number | null = null;
    if (typeof parsed?.GPSAltitude === 'number' && Number.isFinite(parsed.GPSAltitude)) {
      const altRef = parsed.GPSAltitudeRef;
      const isBelowSeaLevel = altRef === 1 || altRef === '1';
      altitudeM = Number((isBelowSeaLevel ? -parsed.GPSAltitude : parsed.GPSAltitude).toFixed(2));
    }

    const capturedAt =
      toIsoDate(parsed?.DateTimeOriginal) ||
      toIsoDate(parsed?.CreateDate) ||
      toIsoDate(parsed?.ModifyDate) ||
      null;

    const cleanRaw: Record<string, unknown> = {};
    if (parsed) {
      const allowedKeys = [
        'Make',
        'Model',
        'LensModel',
        'Orientation',
        'DateTimeOriginal',
        'GPSImgDirection',
        'GPSHPositioningError',
        'FNumber',
        'ExposureTime',
        'ISO',
      ];
      for (const key of allowedKeys) {
        const val = parsed[key];
        if (val !== undefined && val !== null) {
          cleanRaw[key] = val instanceof Date ? val.toISOString() : val;
        }
      }
    }

    if (lon !== null && lat !== null) {
      cleanRaw.latitude = Number(lat.toFixed(7));
      cleanRaw.longitude = Number(lon.toFixed(7));
    }
    if (altitudeM !== null) {
      cleanRaw.altitude_m = altitudeM;
    }

    return {
      lon_wgs84: lon !== null ? Number(lon.toFixed(7)) : null,
      lat_wgs84: lat !== null ? Number(lat.toFixed(7)) : null,
      altitude_m: altitudeM,
      captured_at: capturedAt,
      raw: Object.keys(cleanRaw).length > 0 ? cleanRaw : null,
    };
  } catch {
    return {
      lon_wgs84: null,
      lat_wgs84: null,
      altitude_m: null,
      captured_at: null,
      raw: null,
    };
  }
}

async function decodeImageForCanvas(
  file: File
): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
      });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback a elemento HTMLImageElement
    }
  }

  const objectUrl = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error('No se pudo decodificar la fotografía seleccionada.'));
    element.src = objectUrl;
  });

  return {
    source: img,
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    cleanup: () => URL.revokeObjectURL(objectUrl),
  };
}

function buildNormalizedFilename(originalName: string, forceJpg: boolean): string {
  const base = originalName
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 48) || 'captura_obra';
  if (forceJpg) {
    return `${base}.jpg`;
  }
  const extMatch = originalName.match(/\.([a-zA-Z0-9]{2,5})$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
  return `${base}.${ext}`;
}

/**
 * Procesa la foto del inspector:
 * 1. Lee EXIF y GPS antes de comprimir.
 * 2. Si `originalQuality` es false (por defecto), redimensiona a <= 2048 px y JPEG 0.82.
 * 3. Si `originalQuality` es true, conserva el archivo intacto sin recompresión.
 */
export async function processCaptureImage(
  file: File,
  options: { originalQuality?: boolean } = {}
): Promise<ProcessedImageResult> {
  const originalQuality = Boolean(options.originalQuality);
  const exif = await extractExifMetadata(file);

  if (originalQuality) {
    let widthPx: number | null = null;
    let heightPx: number | null = null;
    try {
      const decoded = await decodeImageForCanvas(file);
      widthPx = decoded.width;
      heightPx = decoded.height;
      decoded.cleanup();
    } catch {
      // Continuar sin dimensiones si el formato nativo no decodifica en canvas (ej. HEIC en algunos navegadores)
    }

    return {
      blob: file,
      filename: buildNormalizedFilename(file.name, false),
      mimeType: file.type || 'image/jpeg',
      originalSizeBytes: file.size,
      compressedSizeBytes: file.size,
      widthPx,
      heightPx,
      originalQuality: true,
      exif,
    };
  }

  let decoded: { source: CanvasImageSource; width: number; height: number; cleanup: () => void };
  try {
    decoded = await decodeImageForCanvas(file);
  } catch {
    // Si el navegador no puede decodificar la imagen en canvas, conservar original para no bloquear la captura
    return {
      blob: file,
      filename: buildNormalizedFilename(file.name, false),
      mimeType: file.type || 'image/jpeg',
      originalSizeBytes: file.size,
      compressedSizeBytes: file.size,
      widthPx: null,
      heightPx: null,
      originalQuality: true,
      exif,
    };
  }

  try {
    const { width, height, source } = decoded;
    const maxSide = Math.max(width, height);
    const scale = maxSide > MAX_DIMENSION_PX ? MAX_DIMENSION_PX / maxSide : 1;
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Contexto gráfico no disponible en este navegador.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(source, 0, 0, targetWidth, targetHeight);

    const compressedBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('Error al comprimir la imagen a JPEG.'));
          }
        },
        'image/jpeg',
        JPEG_QUALITY
      );
    });

    // Si el JPEG comprimido fuese más pesado que un archivo pequeño original, usar el menor
    const useCompressed = compressedBlob.size < file.size || scale < 1;
    const finalBlob = useCompressed ? compressedBlob : file;

    return {
      blob: finalBlob,
      filename: buildNormalizedFilename(file.name, useCompressed),
      mimeType: useCompressed ? 'image/jpeg' : file.type || 'image/jpeg',
      originalSizeBytes: file.size,
      compressedSizeBytes: finalBlob.size,
      widthPx: useCompressed ? targetWidth : width,
      heightPx: useCompressed ? targetHeight : height,
      originalQuality: false,
      exif,
    };
  } finally {
    decoded.cleanup();
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}
