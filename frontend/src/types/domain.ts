/**
 * Tipos de dominio compartidos entre la PWA de captura y el Visor GIS.
 * Alineados con los esquemas de la API REST (/api/v1) y el modelo PostGIS.
 */

export type UserRole = 'inspector' | 'jefe_unidad' | 'admin';

export type InspectionStatus =
  | 'incidencia'
  | 'avance'
  | 'control_calidad'
  | 'pendiente';

export type LocationSource =
  | 'exif_gps'
  | 'browser_gps'
  | 'manual_map'
  | 'pk_only'
  | 'none';

export interface StatusMeta {
  label: string;
  color: string;
  bgClass: string;
  textClass: string;
}

export const STATUS_META: Record<InspectionStatus, StatusMeta> = {
  incidencia: {
    label: 'Incidencia',
    color: '#dc2626',
    bgClass: 'bg-red-100 border-red-300',
    textClass: 'text-red-800',
  },
  avance: {
    label: 'Avance',
    color: '#16a34a',
    bgClass: 'bg-green-100 border-green-300',
    textClass: 'text-green-800',
  },
  control_calidad: {
    label: 'Control de Calidad',
    color: '#2563eb',
    bgClass: 'bg-blue-100 border-blue-300',
    textClass: 'text-blue-800',
  },
  pendiente: {
    label: 'Pendiente',
    color: '#d97706',
    bgClass: 'bg-amber-100 border-amber-300',
    textClass: 'text-amber-800',
  },
};

export const LOCATION_SOURCE_META: Record<
  LocationSource,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  exif_gps: {
    label: 'GPS EXIF de la fotografía',
    shortLabel: 'EXIF GPS',
    badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  },
  browser_gps: {
    label: 'GPS del dispositivo',
    shortLabel: 'GPS móvil',
    badgeClass: 'bg-sky-100 text-sky-900 border-sky-300',
  },
  manual_map: {
    label: 'Ubicación marcada en mapa',
    shortLabel: 'Manual mapa',
    badgeClass: 'bg-indigo-100 text-indigo-900 border-indigo-300',
  },
  pk_only: {
    label: 'Referenciada solo por PK / tramo',
    shortLabel: 'Solo PK',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
  },
  none: {
    label: 'Sin ubicación georreferenciada',
    shortLabel: 'Sin GPS',
    badgeClass: 'bg-slate-200 text-slate-800 border-slate-300',
  },
};

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  inspector: 'Inspector de campo',
  jefe_unidad: 'Jefe de unidad',
  admin: 'Administrador',
};

export interface User {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface Project {
  id: string;
  code: string;
  slug: string;
  name: string;
  projected_srid: number;
  default_center_lon?: number | null;
  default_center_lat?: number | null;
  default_zoom: number;
  is_active?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface Front {
  id: string;
  project_id: string;
  code: string;
  slug: string;
  name: string;
  sort_order: number;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface Inspection {
  id: string;
  short_code: string;
  client_uuid: string;
  project_id: string;
  front_id: string;
  front_name: string;
  front_code: string;
  user_id: string;
  inspector_name: string;
  pk_raw: string | null;
  pk_meters: number | null;
  status: InspectionStatus;
  note: string;
  captured_at: string;
  synced_at: string;
  lon_wgs84: number | null;
  lat_wgs84: number | null;
  x_utm: number | null;
  y_utm: number | null;
  projected_srid: number;
  altitude_m: number | null;
  gps_accuracy_m: number | null;
  location_source: LocationSource;
  photo_url: string;
  thumb_url: string;
  file_size_bytes: number;
  width_px: number | null;
  height_px: number | null;
  exif_metadata: Record<string, unknown> | null;
}

export interface InspectionGeoJSONProperties {
  id: string;
  short_code: string;
  project_id: string;
  front_id: string;
  front_name: string;
  front_code: string;
  user_id: string;
  inspector_name: string;
  pk_raw: string | null;
  pk_meters: number | null;
  status: InspectionStatus;
  note: string;
  captured_at: string;
  lon_wgs84: number | null;
  lat_wgs84: number | null;
  x_utm: number | null;
  y_utm: number | null;
  projected_srid: number;
  location_source: LocationSource;
  thumb_url: string;
  photo_url: string;
}

export interface InspectionGeoJSONFeature {
  type: 'Feature';
  id?: string;
  geometry: {
    type: 'Point';
    coordinates: [number, number];
  };
  properties: InspectionGeoJSONProperties;
}

export interface InspectionGeoJSONCollection {
  type: 'FeatureCollection';
  features: InspectionGeoJSONFeature[];
}

export interface InspectionListResponse {
  items: Inspection[];
  total: number;
  limit: number;
  offset: number;
}

export interface InspectionFilters {
  project_id?: string;
  front_id?: string;
  status?: InspectionStatus | '';
  user_id?: string;
  date_from?: string;
  date_to?: string;
  q?: string;
  bbox?: string;
}

export type ReferenceLayerType = 'geojson' | 'wms';

export interface ReferenceLayer {
  id: string;
  project_id: string;
  name: string;
  layer_type: ReferenceLayerType;
  source_url?: string | null;
  wms_layers?: string | null;
  geojson_payload?: Record<string, unknown> | null;
  style_config: Record<string, unknown>;
  visible_default: boolean;
  created_at?: string;
}

export type PendingSyncStatus = 'pending' | 'syncing' | 'error' | 'auth_paused';

export interface PendingCapture {
  client_uuid: string;
  project_id: string;
  front_id: string;
  front_name: string;
  front_code: string;
  pk_raw: string | null;
  status: InspectionStatus;
  note: string;
  captured_at: string;
  lon_wgs84: number | null;
  lat_wgs84: number | null;
  altitude_m: number | null;
  gps_accuracy_m: number | null;
  location_source: LocationSource;
  photo_blob: Blob;
  photo_filename: string;
  photo_mime: string;
  original_size_bytes: number;
  compressed_size_bytes: number;
  width_px: number | null;
  height_px: number | null;
  original_quality: boolean;
  client_exif: Record<string, unknown> | null;
  sync_status: PendingSyncStatus;
  retry_count: number;
  next_retry_at: number;
  last_error: string | null;
  created_at_local: number;
}
