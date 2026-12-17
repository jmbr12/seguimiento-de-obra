import { useEffect, useId, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  Filter,
  Loader2,
  MapPin,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  STATUS_META,
  type Front,
  type InspectionFilters,
  type InspectionStatus,
  type UserRole,
} from '../../types/domain';
import { apiClient } from '../../services/apiClient';

export interface InspectorOption {
  id: string;
  name: string;
}

export interface FilterPanelProps {
  filters: InspectionFilters;
  onChange: (next: InspectionFilters) => void;
  onReset: () => void;
  fronts: Front[];
  inspectors: InspectorOption[];
  userRole?: UserRole;
  totalCount: number;
  georefCount: number;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
}

const STATUS_OPTIONS: InspectionStatus[] = [
  'incidencia',
  'avance',
  'control_calidad',
  'pendiente',
];

function buildExportParams(
  filters: InspectionFilters,
): Record<string, string | undefined> {
  return {
    project_id: filters.project_id || undefined,
    front_id: filters.front_id || undefined,
    status: filters.status || undefined,
    user_id: filters.user_id || undefined,
    date_from: filters.date_from || undefined,
    date_to: filters.date_to || undefined,
    q: filters.q?.trim() || undefined,
    bbox: filters.bbox || undefined,
  };
}

function getTodayStamp(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function FilterPanel({
  filters,
  onChange,
  onReset,
  fronts,
  inspectors,
  userRole,
  totalCount,
  georefCount,
  isMobileOpen,
  onCloseMobile,
}: FilterPanelProps) {
  const searchId = useId();
  const frontId = useId();
  const inspectorId = useId();
  const dateFromId = useId();
  const dateToId = useId();

  const [exporting, setExporting] = useState<'geojson' | 'csv' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const canExport = userRole === 'jefe_unidad' || userRole === 'admin';

  const activeFilterCount = [
    filters.front_id,
    filters.status,
    filters.user_id,
    filters.date_from,
    filters.date_to,
    filters.q?.trim(),
  ].filter(Boolean).length;

  useEffect(() => {
    if (!isMobileOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseMobile();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMobileOpen, onCloseMobile]);

  const sortedFronts = [...fronts]
    .filter((f) => f.is_active)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'es'));

  const handleExport = async (format: 'geojson' | 'csv') => {
    setExportError(null);
    setExporting(format);
    try {
      const stamp = getTodayStamp();
      const path = format === 'geojson' ? '/exports/geojson' : '/exports/csv';
      const filename =
        format === 'geojson'
          ? `inspecciones_${stamp}.geojson`
          : `inspecciones_${stamp}.csv`;
      await apiClient.downloadProtectedFile(path, filename, buildExportParams(filters));
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo generar la exportación solicitada.';
      setExportError(msg);
    } finally {
      setExporting(null);
    }
  };

  const panelContent = (
    <div className="flex flex-col h-full bg-white text-slate-800">
      {/* Cabecera */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 shrink-0">
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-sky-700" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900">Filtros del visor</h2>
          {activeFilterCount > 0 && (
            <span className="inline-flex items-center justify-center rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-bold text-sky-800">
              {activeFilterCount}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Cerrar panel de filtros"
          className="lg:hidden rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Cuerpo desplazable de controles */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {/* Resumen cuantitativo */}
        <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2.5 text-xs">
          <div className="flex items-center justify-between text-slate-700">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <MapPin className="w-3.5 h-3.5 text-sky-700" aria-hidden="true" />
              Georreferenciadas
            </span>
            <span className="font-mono font-bold text-slate-900 tabular-nums">
              {georefCount}
            </span>
          </div>
          {totalCount > georefCount && (
            <p className="mt-1 text-[11px] text-slate-500">
              Total con filtros: <strong className="text-slate-700">{totalCount}</strong>{' '}
              ({totalCount - georefCount} sin coordenadas GPS / solo PK)
            </p>
          )}
        </div>

        {/* Búsqueda rápida por PK o texto */}
        <div>
          <label
            htmlFor={searchId}
            className="block text-xs font-semibold text-slate-700 mb-1.5"
          >
            Búsqueda rápida (PK o nota)
          </label>
          <div className="relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id={searchId}
              type="search"
              value={filters.q ?? ''}
              onChange={(e) => onChange({ ...filters, q: e.target.value })}
              placeholder="Ej. 12+450, drenaje, fisura…"
              className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
            />
          </div>
        </div>

        {/* Frente / Tramo */}
        <div>
          <label
            htmlFor={frontId}
            className="block text-xs font-semibold text-slate-700 mb-1.5"
          >
            Frente / Tramo
          </label>
          <select
            id={frontId}
            value={filters.front_id ?? ''}
            onChange={(e) =>
              onChange({ ...filters, front_id: e.target.value || undefined })
            }
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
          >
            <option value="">Todos los frentes</option>
            {sortedFronts.map((front) => (
              <option key={front.id} value={front.id}>
                {front.code} — {front.name}
              </option>
            ))}
          </select>
        </div>

        {/* Estado (chips táctiles) */}
        <fieldset>
          <legend className="block text-xs font-semibold text-slate-700 mb-1.5">
            Estado de inspección
          </legend>
          <div className="grid grid-cols-2 gap-1.5">
            {STATUS_OPTIONS.map((status) => {
              const meta = STATUS_META[status];
              const isSelected = filters.status === status;
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() =>
                    onChange({
                      ...filters,
                      status: isSelected ? undefined : status,
                    })
                  }
                  aria-pressed={isSelected}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition ${
                    isSelected
                      ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-white/80"
                    style={{ backgroundColor: meta.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{meta.label}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* Inspector */}
        <div>
          <label
            htmlFor={inspectorId}
            className="block text-xs font-semibold text-slate-700 mb-1.5"
          >
            Inspector
          </label>
          <select
            id={inspectorId}
            value={filters.user_id ?? ''}
            onChange={(e) =>
              onChange({ ...filters, user_id: e.target.value || undefined })
            }
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
          >
            <option value="">Todos los inspectores</option>
            {inspectors.map((insp) => (
              <option key={insp.id} value={insp.id}>
                {insp.name}
              </option>
            ))}
          </select>
        </div>

        {/* Rango de fechas */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label
              htmlFor={dateFromId}
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Desde
            </label>
            <input
              id={dateFromId}
              type="date"
              value={filters.date_from ?? ''}
              max={filters.date_to || undefined}
              onChange={(e) =>
                onChange({ ...filters, date_from: e.target.value || undefined })
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
            />
          </div>
          <div>
            <label
              htmlFor={dateToId}
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Hasta
            </label>
            <input
              id={dateToId}
              type="date"
              value={filters.date_to ?? ''}
              min={filters.date_from || undefined}
              onChange={(e) =>
                onChange({ ...filters, date_to: e.target.value || undefined })
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
            />
          </div>
        </div>

        {/* Botón limpiar filtros */}
        <button
          type="button"
          onClick={onReset}
          disabled={activeFilterCount === 0}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed transition"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          Limpiar filtros
        </button>

        {/* Exportación GIS/CSV (jefe_unidad y admin) */}
        {canExport && (
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <p className="text-xs font-semibold text-slate-700">
              Exportar datos filtrados
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleExport('geojson')}
                disabled={exporting !== null}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-700 px-2.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-60 transition"
              >
                {exporting === 'geojson' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>GeoJSON</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('csv')}
                disabled={exporting !== null}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-2.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 transition"
              >
                {exporting === 'csv' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                )}
                <span>CSV</span>
              </button>
            </div>
            {exportError && (
              <p
                role="alert"
                className="rounded-md bg-red-50 border border-red-200 px-2.5 py-1.5 text-[11px] text-red-700"
              >
                {exportError}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Barra lateral fija en escritorio */}
      <aside
        aria-label="Panel lateral de filtros"
        className="hidden lg:flex lg:w-80 lg:shrink-0 lg:flex-col border-r border-slate-200 bg-white h-full overflow-hidden"
      >
        {panelContent}
      </aside>

      {/* Hoja lateral (drawer) colapsable en móvil/tablet */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Filtros del visor"
        >
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 w-[min(20rem,88vw)] h-full shadow-2xl">
            {panelContent}
          </div>
        </div>
      )}
    </>
  );
}
