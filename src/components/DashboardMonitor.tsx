import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BellRing,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Droplets,
  Edit3,
  RotateCcw,
  Sprout,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  LabelList,
  Legend,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  subscribeCultivos,
  subscribeInstalaciones,
  subscribeSensores,
  type CrudActor,
} from '../services/crudService';
import {
  actualizarAccionCorrectivaAlerta,
  resolverAlerta,
  subscribeAlertas,
  subscribeMediciones,
} from '../services/iotService';
import type { UserProfile } from '../types/auth';
import {
  CAUSAS_RAIZ_ALERTA,
  TIPOS_VARIABLE,
  type Alerta,
  type CausaRaizAlerta,
  type Cultivo,
  type Instalacion,
  type Medicion,
  type Sensor,
  type TipoVariable,
} from '../types/domain';
import {
  calculateVpd,
  computeSystemComplianceRows,
  computeWaterFlowCorrelation,
  computeWaterFlowPearsonR,
  getPeriodBounds,
  validateCustomDateRange,
  type AnalyticsPeriod,
  type VpdResult,
} from '../utils/analytics';
import {
  CLOCK_SYNC_INTERVAL_MS,
  CONNECTION_REFRESH_INTERVAL_MS,
  DEFAULT_INACTIVITY_THRESHOLD_MS,
  inferConnectionStatus,
  measureServerClockOffsetMs,
} from '../utils/connectionStatus';
import { groupActiveAlerts } from '../utils/alertGrouping';
import { computeCropProgress, computeHarvestCountdown } from '../data/cropCatalog';
import { useAnimatedModal } from '../hooks/useAnimatedModal';
import { formatVariableLabel, getVariableColor } from '../utils/formatters';
import AlertGroup from './AlertGroup';
import CustomSelect from './CustomSelect';

interface DashboardMonitorProps {
  profile: UserProfile | null;
  userUid: string;
  userEmail: string;
  onNavigateToCrud?: (tab: 'instalaciones' | 'cultivos' | 'sensores') => void;
}

type ChartTimePreset =
  | 'global'
  | '1h'
  | '3h'
  | '6h'
  | '12h'
  | '1d'
  | '3d'
  | '7d'
  | '14d'
  | '30d'
  | 'custom';
type ChartPointSeverity = 'optimo' | 'advertencia' | 'critica';

const GOLDEN_RATIO = 0.61803398875;
const SERIES_SATURATIONS = [62, 74, 52] as const;
const SERIES_LIGHTNESSES = [36, 46, 28] as const;

function getSensorSeriesColor(index: number, tipoVariable?: string): string {
  if (index === 0) return tipoVariable ? getVariableColor(tipoVariable) : 'hsl(146, 43%, 18%)';
  const hue = Math.round(65 + ((index * GOLDEN_RATIO) % 1) * 260);
  const sat = SERIES_SATURATIONS[index % 3];
  const light = SERIES_LIGHTNESSES[Math.floor(index / 3) % 3];
  return `hsl(${hue}, ${sat}%, ${light}%)`;
}

interface MultiSensorReadingMeta {
  id_sensor: string;
  id_sistema: string;
  instalacionNombre: string;
  cultivoNombre: string | null;
  estadoConexion: Medicion['estado_conexion'];
  valor: number;
  deltaPrev: number | null;
  unidad: string;
  rangeLabel: string | null;
  alerta: boolean;
  severity: ChartPointSeverity;
  deviationLabel: string;
  color: string;
  isIsolated?: boolean;
}

interface ChartPoint {
  timestampMs: number;
  hora: string;
  fullDateTime: string;
  timestamp: string;
  valor: number | null;
  deltaPrev?: number | null;
  id_sistema: string;
  instalacionNombre: string;
  cultivoNombre?: string | null;
  estadoConexion?: Medicion['estado_conexion'];
  id_sensor: string;
  unidad: string;
  rangeLabel?: string | null;
  alerta: boolean;
  severity: ChartPointSeverity;
  deviationLabel: string;
  isIsolated?: boolean;
  sensorMeta?: Record<string, MultiSensorReadingMeta>;
  [seriesKey: string]:
    | number
    | string
    | boolean
    | null
    | undefined
    | Record<string, MultiSensorReadingMeta>;
}

interface DrilldownPointInfo {
  id_sensor: string;
  id_sistema: string;
  instalacionNombre: string;
  sensor: Sensor | null;
  cultivo: Cultivo | null;
  cultivoProgressLabel: string | null;
  valor: number;
  unidad: string;
  fullDateTime: string;
  severity: ChartPointSeverity;
  deviationLabel: string;
  rangeLabel: string | null;
  activeAlerts: Alerta[];
}

function computeAdaptiveGapThresholdMs(timestampsMs: readonly number[]): number {
  if (timestampsMs.length < 2) return DEFAULT_INACTIVITY_THRESHOLD_MS;
  const intervals: number[] = [];
  for (let i = 1; i < timestampsMs.length; i += 1) {
    const diff = timestampsMs[i] - timestampsMs[i - 1];
    if (diff > 0) intervals.push(diff);
  }
  if (intervals.length === 0) return DEFAULT_INACTIVITY_THRESHOLD_MS;
  intervals.sort((a, b) => a - b);
  const mid = Math.floor(intervals.length / 2);
  const medianIntervalMs =
    intervals.length % 2 === 1
      ? intervals[mid]
      : (intervals[mid - 1] + intervals[mid]) / 2;
  return Math.max(DEFAULT_INACTIVITY_THRESHOLD_MS, medianIntervalMs * 2.5);
}

function formatSignedDelta(delta: number | null | undefined): string | null {
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return null;
  const rounded = Number(delta.toFixed(2));
  if (rounded === 0) return '0';
  return rounded > 0 ? `+${rounded}` : `${rounded}`;
}

function evaluateReadingSeverity(
  m: Medicion,
  thresholds: { umbralMin: number; umbralMax: number } | null,
): { severity: ChartPointSeverity; deviationLabel: string; inRange: boolean } {
  const unitLabel = formatUnit(m.unidad);
  if (thresholds && thresholds.umbralMin < thresholds.umbralMax) {
    const isCriticalReservoir =
      m.tipo_variable === 'nivel_reservorio' && m.valor <= 5;
    const belowMin = m.valor < thresholds.umbralMin;
    const aboveMax = m.valor > thresholds.umbralMax;

    if (!belowMin && !aboveMax && !isCriticalReservoir) {
      return {
        severity: 'optimo',
        deviationLabel: 'Dentro de rango',
        inRange: true,
      };
    }

    if (isCriticalReservoir) {
      return {
        severity: 'critica',
        deviationLabel: 'Nivel crítico (<= 5% cavitación)',
        inRange: false,
      };
    }

    const threshold = belowMin ? thresholds.umbralMin : thresholds.umbralMax;
    const diff = Math.abs(Number((m.valor - threshold).toFixed(2)));
    const rangeSpan = Math.max(
      Math.abs(thresholds.umbralMax - thresholds.umbralMin),
      1,
    );
    const base = Math.abs(threshold) > 0 ? Math.abs(threshold) : rangeSpan;
    const relDev = Math.abs(m.valor - threshold) / base;
    return {
      severity: relDev > 0.2 ? 'critica' : 'advertencia',
      deviationLabel: belowMin
        ? `-${diff} ${unitLabel} bajo mín. ${thresholds.umbralMin}`
        : `+${diff} ${unitLabel} sobre máx. ${thresholds.umbralMax}`,
      inRange: false,
    };
  }

  if (m.alerta) {
    return {
      severity: 'advertencia',
      deviationLabel: 'Fuera de rango',
      inRange: false,
    };
  }

  return {
    severity: 'optimo',
    deviationLabel: 'Dentro de rango',
    inRange: true,
  };
}

const MONTH_NAMES_ES = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
] as const;

function formatEditorialDateTime(timestamp: string): string {
  const parsedDate = new Date(timestamp);
  if (Number.isNaN(parsedDate.getTime())) return timestamp;
  const day = String(parsedDate.getDate()).padStart(2, '0');
  const month = MONTH_NAMES_ES[parsedDate.getMonth()];
  const time = parsedDate.toLocaleTimeString('es-CL', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return `${day} ${month} · ${time}`;
}

const VARIABLE_LABELS: Record<TipoVariable, string> = {
  caudal: 'Caudal',
  nutrientes: 'Nutrientes',
  consumo_hidrico: 'Consumo Hídrico',
  fotoperiodo: 'Fotoperiodo',
  temperatura: 'Temperatura',
  humedad: 'Humedad',
  nivel_reservorio: 'Nivel de Reservorio',
};

const PAGE_SIZE = 12;

function formatUnit(unidad: string): string {
  return unidad.replace(/Lmin/gi, 'L/min').replace(/\bhoras?\b/gi, 'h');
}

function formatAlertTimestamp(isoString: string): {
  relative: string;
  exact: string;
} {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return { relative: isoString, exact: isoString };
  }

  const now = new Date();
  const diffMs = Math.max(0, now.getTime() - date.getTime());
  const diffMin = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHours / 24);

  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  let relative: string;
  if (diffMin < 1) {
    relative = 'Hace menos de 1 min';
  } else if (diffMin < 60) {
    relative = `Hace ${diffMin} min`;
  } else if (diffHours < 24 && !isYesterday) {
    relative = `Hace ${diffHours} h`;
  } else if (isYesterday) {
    relative = 'Ayer';
  } else {
    relative = `Hace ${diffDays} días`;
  }

  const timePart = date.toLocaleTimeString('es-CL', {
    hour: '2-digit',
    minute: '2-digit',
  });
  const exact = isSameDay
    ? `Hoy, ${timePart}`
    : `${date.toLocaleDateString('es-CL', { day: '2-digit', month: 'short' })} · ${timePart}`;

  return { relative, exact };
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: ChartPoint }>;
}

function getSeverityBadge(severity: ChartPointSeverity): {
  style: string;
  label: string;
} {
  if (severity === 'critica') {
    return { style: 'bg-[#FAD5CE] text-[#5C1D16]', label: 'Fuera de rango' };
  }
  if (severity === 'advertencia') {
    return { style: 'bg-[#F3E5D8] text-[#5C3419]', label: 'Fuera de rango' };
  }
  return { style: 'bg-[#E2EFE6] text-[#1B432C]', label: 'Óptimo' };
}

function ConnectionBadge({ status }: { status?: Medicion['estado_conexion'] }) {
  if (!status) return null;
  const isOffline = status === 'Sincronizado Offline';
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
        isOffline ? 'bg-[#F3E5D8] text-[#5C3419]' : 'bg-[#E2EFE6] text-[#1B432C]'
      }`}
    >
      {status}
    </span>
  );
}

function CropMiniPill({ nombre }: { nombre: string | null | undefined }) {
  if (nombre) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#E3EFE8] px-2 py-0.5 text-[10px] font-semibold text-[#005A2B]">
        <Sprout className="h-2.5 w-2.5 shrink-0" strokeWidth={2} />
        {nombre}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-[#EBEEEC] px-2 py-0.5 text-[10px] font-medium text-[#4B5852]">
      Sin cultivo vinculado
    </span>
  );
}

function TelemetryTooltipCard({
  point,
  onSelectPoint,
  isPinned = false,
  onUnpin,
}: {
  point: ChartPoint;
  onSelectPoint?: (point: ChartPoint, preferredSensorId?: string) => void;
  isPinned?: boolean;
  onUnpin?: () => void;
}) {
  if (point.sensorMeta) {
    const entries = Object.values(point.sensorMeta).sort((a, b) =>
      a.id_sensor.localeCompare(b.id_sensor),
    );
    if (entries.length === 0) return null;

    return (
      <div className="w-72 max-w-xs rounded-2xl bg-white/98 px-3 py-3 shadow-xl backdrop-blur-xs">
        <div className="flex items-center justify-between gap-2 px-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <p className="truncate text-[11px] font-medium text-slate-500 tabular-nums">
              {point.fullDateTime}
            </p>
            {isPinned && (
              <span className="shrink-0 rounded-full bg-[#E2EFE6] px-2 py-0.5 text-[10px] font-semibold text-[#1B432C]">
                Fijado
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!isPinned && <ConnectionBadge status={entries[0].estadoConexion} />}
            {isPinned && onUnpin && (
              <button
                type="button"
                aria-label="Cerrar tarjeta fijada"
                onClick={(e) => {
                  e.stopPropagation();
                  onUnpin();
                }}
                className="flex h-5 w-5 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        <div className="custom-scrollbar mt-2 max-h-64 space-y-1 overflow-y-auto pr-0.5">
          {entries.map((entry) => {
            const badge = getSeverityBadge(entry.severity);
            const deltaText = formatSignedDelta(entry.deltaPrev);
            return (
              <div
                key={entry.id_sensor}
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPoint?.(point, entry.id_sensor);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelectPoint?.(point, entry.id_sensor);
                  }
                }}
                className="group cursor-pointer rounded-lg border-t border-slate-100 px-2.5 py-2 transition-colors first:border-t-0 hover:bg-slate-100 active:bg-slate-200/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00753A]/30"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: entry.color }}
                      aria-hidden="true"
                    />
                    <CropMiniPill nombre={entry.cultivoNombre} />
                    <p className="truncate text-[11px] font-semibold text-slate-700">
                      {entry.instalacionNombre} ·{' '}
                      <span className="tabular-nums">{entry.id_sensor}</span>
                    </p>
                  </div>
                </div>
                <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2 pl-4">
                  <div className="flex items-baseline gap-1.5">
                    <p className="text-sm font-bold text-slate-900 tabular-nums">
                      {entry.valor}{' '}
                      <span className="text-[11px] font-semibold text-slate-500">
                        {formatUnit(entry.unidad)}
                      </span>
                    </p>
                    {deltaText !== null && (
                      <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                        ({deltaText})
                      </span>
                    )}
                  </div>
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.style}`}
                  >
                    {badge.label}
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 pl-4 text-[11px] text-slate-500 tabular-nums">
                  <div className="flex flex-wrap items-center gap-x-2">
                    {entry.rangeLabel && <span>{entry.rangeLabel}</span>}
                    {entry.severity !== 'optimo' && (
                      <span className="font-medium text-slate-700">{entry.deviationLabel}</span>
                    )}
                  </div>
                  <span className="text-[10px] font-semibold text-[#00753A] opacity-0 transition-opacity group-hover:opacity-100">
                    Ver detalle →
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (point.valor === null) return null;

  const badge = getSeverityBadge(point.severity);
  const deltaText = formatSignedDelta(point.deltaPrev);

  return (
    <div className="w-72 max-w-xs rounded-2xl bg-white/98 px-3 py-3 shadow-xl backdrop-blur-xs">
      <div className="flex items-center justify-between gap-2 px-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <p className="truncate text-[11px] font-medium text-slate-500 tabular-nums">
            {point.fullDateTime}
          </p>
          {isPinned && (
            <span className="shrink-0 rounded-full bg-[#E2EFE6] px-2 py-0.5 text-[10px] font-semibold text-[#1B432C]">
              Fijado
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!isPinned && <ConnectionBadge status={point.estadoConexion} />}
          {isPinned && onUnpin && (
            <button
              type="button"
              aria-label="Cerrar tarjeta fijada"
              onClick={(e) => {
                e.stopPropagation();
                onUnpin();
              }}
              className="flex h-5 w-5 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
      <div
        role="button"
        tabIndex={0}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPoint?.(point);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            onSelectPoint?.(point);
          }
        }}
        className="group mt-1.5 cursor-pointer rounded-lg px-2.5 py-2 transition-colors hover:bg-slate-100 active:bg-slate-200/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00753A]/30"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <CropMiniPill nombre={point.cultivoNombre} />
          <p className="text-xs font-semibold text-slate-700">
            {point.instalacionNombre} · <span className="tabular-nums">{point.id_sensor}</span>
          </p>
        </div>
        <div className="mt-1.5 flex items-baseline gap-2">
          <p className="text-lg font-bold text-slate-900 tabular-nums">
            {point.valor}{' '}
            <span className="text-xs font-semibold text-slate-500">
              {formatUnit(point.unidad)}
            </span>
          </p>
          {deltaText !== null && (
            <span className="rounded-full bg-[#F4F6F5] px-2 py-0.5 text-[11px] font-semibold text-slate-600 tabular-nums">
              {deltaText}
            </span>
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${badge.style}`}>
              {badge.label}
            </span>
            {point.rangeLabel && (
              <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                {point.rangeLabel}
              </span>
            )}
            {point.severity !== 'optimo' && (
              <span className="text-[11px] font-medium text-slate-700 tabular-nums">
                · {point.deviationLabel}
              </span>
            )}
          </div>
          <span className="text-[10px] font-semibold text-[#00753A] opacity-0 transition-opacity group-hover:opacity-100">
            Ver detalle →
          </span>
        </div>
      </div>
    </div>
  );
}

function TelemetryTooltip({
  active,
  payload,
  onSelectPoint,
  suppressHover,
}: CustomTooltipProps & {
  onSelectPoint?: (point: ChartPoint, preferredSensorId?: string) => void;
  suppressHover?: boolean;
}) {
  const point = payload?.[0]?.payload;
  if (suppressHover || !active || !point) return null;
  return <TelemetryTooltipCard point={point} onSelectPoint={onSelectPoint} />;
}

export default function DashboardMonitor({
  profile,
  userUid,
  userEmail,
  onNavigateToCrud,
}: DashboardMonitorProps) {
  const actor: CrudActor = {
    uid: userUid,
    email: profile?.email ?? userEmail,
    rol: profile?.rol ?? 'Encargado de cultivo',
  };
  const canResolveAlerts =
    profile?.rol === 'Administrador' || profile?.rol === 'Encargado de cultivo';

  // Colecciones en tiempo real
  const [instalaciones, setInstalaciones] = useState<Instalacion[]>([]);
  const [cultivos, setCultivos] = useState<Cultivo[]>([]);
  const [sensores, setSensores] = useState<Sensor[]>([]);
  const [mediciones, setMediciones] = useState<Medicion[]>([]);
  const [alertas, setAlertas] = useState<Alerta[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'error' | 'ok';
    text: string;
  } | null>(null);

  // Contexto macro en header + estado local de vistas
  const [filterSistema, setFilterSistema] = useState<string>('Todas');
  const [chartVariableTab, setChartVariableTab] = useState<TipoVariable>('caudal');
  const [measurementsScope, setMeasurementsScope] = useState<'all' | 'out_of_range'>('all');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [confirmResolveAll, setConfirmResolveAll] = useState(false);
  const [isResolvingAll, setIsResolvingAll] = useState(false);

  // Reloj del servidor y recálculo dinámico cada 30s
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [clockTickMs, setClockTickMs] = useState(() => Date.now());

  // Analítica agronómica reservada para Supervisor / Administrador
  const isManagementAnalytics =
    profile?.rol === 'Supervisor' || profile?.rol === 'Administrador';
  const [analyticsPeriod, setAnalyticsPeriod] = useState<AnalyticsPeriod>('7d');
  const [customStartDate, setCustomStartDate] = useState(() => {
    const d = new Date(Date.now() - 7 * 86_400_000);
    return d.toISOString().slice(0, 10);
  });
  const [customEndDate, setCustomEndDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );

  // Filtro temporal y sensor local del gráfico de Tendencia de Telemetría IoT
  const [chartSensorId, setChartSensorId] = useState<string>('');
  const [hiddenChartSensorIds, setHiddenChartSensorIds] = useState<string[]>([]);
  const [hoveredChartSensorId, setHoveredChartSensorId] = useState<string | null>(null);
  const [chartZoomDomain, setChartZoomDomain] = useState<[number, number] | null>(null);
  const [isPanningChart, setIsPanningChart] = useState(false);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const panDragRef = useRef<{
    active: boolean;
    startX: number;
    startDomain: [number, number];
  } | null>(null);
  const dragStartClientXRef = useRef(0);
  const dragDistanceRef = useRef(0);
  const lastPointerRelRef = useRef<{ x: number; y: number }>({ x: 120, y: 120 });
  const pinnedCardRef = useRef<HTMLDivElement | null>(null);
  const [pinnedTooltip, setPinnedTooltip] = useState<{
    point: ChartPoint;
    x: number;
    y: number;
    openUpward: boolean;
  } | null>(null);
  const [drilldownPoint, setDrilldownPoint] = useState<DrilldownPointInfo | null>(null);
  const { shouldRender: isDrilldownMounted, isClosing: isDrilldownClosing } =
    useAnimatedModal(Boolean(drilldownPoint));
  const [chartTimePreset, setChartTimePreset] = useState<ChartTimePreset>('global');
  const [chartCustomMode, setChartCustomMode] = useState<'hours' | 'days' | 'dates'>('days');
  const [chartCustomHours, setChartCustomHours] = useState<string>('6');
  const [chartCustomDays, setChartCustomDays] = useState<string>('7');
  const [chartCustomStart, setChartCustomStart] = useState(() => {
    const d = new Date(Date.now() - 7 * 86_400_000);
    return d.toISOString().slice(0, 10);
  });
  const [chartCustomEnd, setChartCustomEnd] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );

  // Modal accesible de resolución de alertas y edición de acción correctiva
  const [resolveModalState, setResolveModalState] = useState<{
    mode: 'single' | 'batch' | 'edit_action';
    alerts: Alerta[];
    causaRaiz: CausaRaizAlerta;
    accionCorrectiva: string;
    error: string | null;
    busy: boolean;
  } | null>(null);
  const [cachedResolveModal, setCachedResolveModal] = useState<typeof resolveModalState>(null);
  const activeResolveModal = resolveModalState ?? cachedResolveModal;
  const { shouldRender: isResolveModalMounted, isClosing: isResolveModalClosing } =
    useAnimatedModal(Boolean(resolveModalState));

  useEffect(() => {
    if (resolveModalState) setCachedResolveModal(resolveModalState);
  }, [resolveModalState]);

  // Refs para navegación rápida desde las tarjetas KPI
  const telemetryRef = useRef<HTMLDivElement | null>(null);
  const alertsRef = useRef<HTMLElement | null>(null);
  const measurementsRef = useRef<HTMLElement | null>(null);
  const resolveAllRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!profile) return;
    const unsubInst = subscribeInstalaciones(
      (items) => {
        setInstalaciones(items);
        setInitialLoading(false);
      },
      (err) => {
        setStreamError(err);
        setInitialLoading(false);
      },
      profile,
    );
    const unsubCult = subscribeCultivos(setCultivos, setStreamError, profile);
    const unsubSen = subscribeSensores(setSensores, setStreamError, profile);
    const unsubMed = subscribeMediciones(300, setMediciones, setStreamError, profile);
    const unsubAle = subscribeAlertas(200, setAlertas, setStreamError, profile);

    return () => {
      unsubInst();
      unsubCult();
      unsubSen();
      unsubMed();
      unsubAle();
    };
  }, [profile]);

  // Calibración periódica de reloj contra /health (cada 5 min) y refresco de estado cada 30s
  useEffect(() => {
    let cancelled = false;
    const syncClock = () => {
      void measureServerClockOffsetMs().then((offset) => {
        if (!cancelled) setServerOffsetMs(offset);
      });
    };
    syncClock();
    const syncTimer = window.setInterval(syncClock, CLOCK_SYNC_INTERVAL_MS);
    const tickTimer = window.setInterval(() => {
      setClockTickMs(Date.now());
    }, CONNECTION_REFRESH_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(syncTimer);
      window.clearInterval(tickTimer);
    };
  }, []);

  // Cierre inteligente del popover "Resolver todas" (clic fuera, Escape o 6000ms)
  useEffect(() => {
    if (!confirmResolveAll) return;

    const handleMouseDown = (event: MouseEvent) => {
      if (
        resolveAllRef.current &&
        !resolveAllRef.current.contains(event.target as Node)
      ) {
        setConfirmResolveAll(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setConfirmResolveAll(false);
      }
    };

    const timer = window.setTimeout(() => {
      setConfirmResolveAll(false);
    }, 6000);

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [confirmResolveAll]);

  const filteredInstalaciones = useMemo(
    () =>
      filterSistema === 'Todas'
        ? instalaciones
        : instalaciones.filter((i) => i.id_sistema === filterSistema),
    [instalaciones, filterSistema],
  );

  const filteredCultivos = useMemo(
    () =>
      filterSistema === 'Todas'
        ? cultivos
        : cultivos.filter((c) => c.id_sistema === filterSistema),
    [cultivos, filterSistema],
  );

  const filteredSensores = useMemo(
    () =>
      filterSistema === 'Todas'
        ? sensores
        : sensores.filter((s) => s.id_sistema === filterSistema),
    [sensores, filterSistema],
  );

  const resumen = useMemo(() => {
    const enLinea = filteredInstalaciones.filter(
      (i) =>
        inferConnectionStatus(i.ultima_comunicacion, {
          nowMs: clockTickMs,
          serverOffsetMs,
        }) === 'En línea',
    ).length;
    const cultivosActivos = filteredCultivos.filter((c) => c.estado === 'Activo').length;
    const sensoresActivos = filteredSensores.filter((s) => s.estado === 'Activo').length;
    const alertasActivas = alertas.filter(
      (a) =>
        a.estado === 'Activa' &&
        (filterSistema === 'Todas' || a.id_sistema === filterSistema),
    );
    const alertasResueltas = alertas
      .filter(
        (a) =>
          a.estado === 'Resuelta' &&
          (filterSistema === 'Todas' || a.id_sistema === filterSistema),
      )
      .slice(0, 6);

    return {
      totalInstalaciones: filteredInstalaciones.length,
      enLinea,
      cultivosActivos,
      sensoresActivos,
      alertasActivas,
      alertasResueltas,
    };
  }, [
    filteredInstalaciones,
    filteredCultivos,
    filteredSensores,
    alertas,
    filterSistema,
    clockTickMs,
    serverOffsetMs,
  ]);

  const currentVpd = useMemo<{
    vpd: VpdResult;
    temp: number;
    hum: number;
  } | null>(() => {
    const bySystem = new Map<string, { temp?: number; hum?: number }>();

    for (const m of mediciones) {
      if (filterSistema !== 'Todas' && m.id_sistema !== filterSistema) continue;
      if (m.tipo_variable !== 'temperatura' && m.tipo_variable !== 'humedad') continue;

      const entry = bySystem.get(m.id_sistema) ?? {};
      if (
        m.tipo_variable === 'temperatura' &&
        entry.temp === undefined &&
        Number.isFinite(m.valor) &&
        m.valor > -237.3
      ) {
        entry.temp = m.valor;
      } else if (
        m.tipo_variable === 'humedad' &&
        entry.hum === undefined &&
        Number.isFinite(m.valor) &&
        m.valor >= 0 &&
        m.valor <= 100
      ) {
        entry.hum = m.valor;
      }
      bySystem.set(m.id_sistema, entry);

      if (entry.temp !== undefined && entry.hum !== undefined) {
        const vpd = calculateVpd(entry.temp, entry.hum);
        if (vpd) {
          return { vpd, temp: entry.temp, hum: entry.hum };
        }
      }
    }

    return null;
  }, [mediciones, filterSistema]);

  const { globalPeriodBounds, periodMediciones, periodError } = useMemo(() => {
    try {
      const bounds = getPeriodBounds(
        analyticsPeriod,
        customStartDate,
        customEndDate,
        clockTickMs + serverOffsetMs,
      );
      const filtered = mediciones.filter((m) => {
        if (filterSistema !== 'Todas' && m.id_sistema !== filterSistema) return false;
        const ts = Date.parse(m.timestamp);
        return !Number.isNaN(ts) && ts >= bounds.startMs && ts <= bounds.endMs;
      });
      return {
        globalPeriodBounds: bounds,
        periodMediciones: filtered,
        periodError: null as string | null,
      };
    } catch (err) {
      return {
        globalPeriodBounds: null,
        periodMediciones: [] as Medicion[],
        periodError: err instanceof Error ? err.message : 'Rango de fechas inválido.',
      };
    }
  }, [analyticsPeriod, customStartDate, customEndDate, mediciones, filterSistema, clockTickMs, serverOffsetMs]);

  const analyticsMediciones = useMemo(
    () => (isManagementAnalytics ? periodMediciones.slice(0, 500) : []),
    [isManagementAnalytics, periodMediciones],
  );

  const complianceRows = useMemo(
    () =>
      isManagementAnalytics
        ? computeSystemComplianceRows(filteredInstalaciones, filteredSensores, analyticsMediciones)
        : [],
    [isManagementAnalytics, filteredInstalaciones, filteredSensores, analyticsMediciones],
  );

  const correlationSeries = useMemo(
    () => (isManagementAnalytics ? computeWaterFlowCorrelation(analyticsMediciones) : []),
    [isManagementAnalytics, analyticsMediciones],
  );

  const correlationPearson = useMemo(
    () => computeWaterFlowPearsonR(correlationSeries),
    [correlationSeries],
  );

  // Alertas activas visibles según la Instalación seleccionada en el header (desacoplado del gráfico)
  const filteredActiveAlerts = resumen.alertasActivas;

  const instalacionesById = useMemo(
    () => new Map(instalaciones.map((inst) => [inst.id_sistema, inst])),
    [instalaciones],
  );

  const activeCultivoBySystem = useMemo(() => {
    const map = new Map<string, Cultivo>();
    for (const c of cultivos) {
      const existing = map.get(c.id_sistema);
      if (!existing || (existing.estado !== 'Activo' && c.estado === 'Activo')) {
        map.set(c.id_sistema, c);
      }
    }
    return map;
  }, [cultivos]);

  const sensorsById = useMemo(
    () => new Map(sensores.map((sen) => [sen.id_sensor, sen])),
    [sensores],
  );

  const groupedActiveAlerts = useMemo(
    () => groupActiveAlerts(filteredActiveAlerts, sensorsById),
    [filteredActiveAlerts, sensorsById],
  );

  // Lote seguro para "Resolver lote": coincide exactamente con Alertas Activas visibles
  const batchResolvableAlerts = useMemo(() => {
    if (filteredActiveAlerts.length <= 1) return [] as Alerta[];
    if (filterSistema !== 'Todas') {
      return filteredActiveAlerts;
    }
    const uniqueSensors = new Set(filteredActiveAlerts.map((a) => a.id_sensor));
    return uniqueSensors.size === 1 ? filteredActiveAlerts : [];
  }, [filteredActiveAlerts, filterSistema]);

  const filteredMediciones = useMemo(() => {
    return mediciones.filter((m) => filterSistema === 'Todas' || m.id_sistema === filterSistema);
  }, [mediciones, filterSistema]);

  const effectiveChartVariable: TipoVariable = chartVariableTab;

  const { chartTimeBounds, chartTimeError } = useMemo(() => {
    const effectiveNowMs = clockTickMs + serverOffsetMs;
    const hourMs = 3_600_000;
    const dayMs = 86_400_000;

    if (chartTimePreset === 'global') {
      if (periodError || !globalPeriodBounds) {
        return {
          chartTimeBounds: null,
          chartTimeError: periodError ?? 'Rango global inválido.',
        };
      }
      return { chartTimeBounds: globalPeriodBounds, chartTimeError: null as string | null };
    }

    if (chartTimePreset === 'custom') {
      if (chartCustomMode === 'hours') {
        const parsedHours = Number(chartCustomHours);
        if (!Number.isInteger(parsedHours) || parsedHours < 1 || parsedHours > 72) {
          return {
            chartTimeBounds: null,
            chartTimeError: 'La cantidad de horas debe ser un entero entre 1 y 72.',
          };
        }
        return {
          chartTimeBounds: { startMs: effectiveNowMs - parsedHours * hourMs, endMs: effectiveNowMs },
          chartTimeError: null as string | null,
        };
      }
      if (chartCustomMode === 'days') {
        const parsedDays = Number(chartCustomDays);
        if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 90) {
          return {
            chartTimeBounds: null,
            chartTimeError: 'La cantidad de días debe ser un entero entre 1 y 90.',
          };
        }
        return {
          chartTimeBounds: { startMs: effectiveNowMs - parsedDays * dayMs, endMs: effectiveNowMs },
          chartTimeError: null as string | null,
        };
      }
      try {
        const bounds = validateCustomDateRange(chartCustomStart, chartCustomEnd);
        return { chartTimeBounds: bounds, chartTimeError: null as string | null };
      } catch (err) {
        return {
          chartTimeBounds: null,
          chartTimeError: err instanceof Error ? err.message : 'Rango de fechas inválido.',
        };
      }
    }

    const hoursMap: Record<'1h' | '3h' | '6h' | '12h', number> = {
      '1h': 1,
      '3h': 3,
      '6h': 6,
      '12h': 12,
    };
    if (chartTimePreset in hoursMap) {
      const hours = hoursMap[chartTimePreset as keyof typeof hoursMap];
      return {
        chartTimeBounds: { startMs: effectiveNowMs - hours * hourMs, endMs: effectiveNowMs },
        chartTimeError: null as string | null,
      };
    }

    const daysMap: Record<'1d' | '3d' | '7d' | '14d' | '30d', number> = {
      '1d': 1,
      '3d': 3,
      '7d': 7,
      '14d': 14,
      '30d': 30,
    };
    const days = daysMap[chartTimePreset as keyof typeof daysMap];
    return {
      chartTimeBounds: { startMs: effectiveNowMs - days * dayMs, endMs: effectiveNowMs },
      chartTimeError: null as string | null,
    };
  }, [
    chartTimePreset,
    chartCustomMode,
    chartCustomHours,
    chartCustomDays,
    chartCustomStart,
    chartCustomEnd,
    globalPeriodBounds,
    periodError,
    clockTickMs,
    serverOffsetMs,
  ]);

  const chartSensorsForVariable = useMemo(() => {
    return [...filteredSensores]
      .filter((s) => s.tipo_variable === effectiveChartVariable)
      .sort((a, b) => a.id_sensor.localeCompare(b.id_sensor));
  }, [filteredSensores, effectiveChartVariable]);

  // Sensor 100% local al gráfico: por defecto 'ALL' cuando hay 2+ sensores
  const activeChartSensorId = useMemo(() => {
    if (chartSensorsForVariable.length >= 2) {
      if (
        chartSensorId === 'ALL' ||
        chartSensorsForVariable.some((s) => s.id_sensor === chartSensorId)
      ) {
        return chartSensorId;
      }
      return 'ALL';
    }
    if (chartSensorsForVariable.length === 1) return chartSensorsForVariable[0].id_sensor;
    const firstReading = filteredMediciones.find(
      (m) => m.tipo_variable === effectiveChartVariable,
    );
    return firstReading?.id_sensor ?? null;
  }, [chartSensorId, chartSensorsForVariable, filteredMediciones, effectiveChartVariable]);

  const isMultiSensorMode =
    activeChartSensorId === 'ALL' && chartSensorsForVariable.length >= 2;

  const chartSensorSeries = useMemo(() => {
    const instNameMap = new Map(instalaciones.map((i) => [i.id_sistema, i.nombre]));
    return chartSensorsForVariable.map((sensor, index) => ({
      sensor,
      index,
      color: getSensorSeriesColor(index, sensor.tipo_variable),
      dataKey: `series_${sensor.id_sensor}`,
      instalacionNombre:
        instNameMap.get(sensor.id_sistema) ?? sensor.id_sistema,
    }));
  }, [chartSensorsForVariable, instalaciones]);

  const visibleChartSensorSeries = useMemo(() => {
    const visible = chartSensorSeries.filter(
      (item) => !hiddenChartSensorIds.includes(item.sensor.id_sensor),
    );
    return visible.length > 0 ? visible : chartSensorSeries;
  }, [chartSensorSeries, hiddenChartSensorIds]);

  const chartMediciones = useMemo(() => {
    if (!chartTimeBounds) return [] as Medicion[];
    const visibleIds = isMultiSensorMode
      ? new Set(visibleChartSensorSeries.map((item) => item.sensor.id_sensor))
      : null;
    return filteredMediciones.filter((m) => {
      if (m.tipo_variable !== effectiveChartVariable) return false;
      if (visibleIds) {
        if (!visibleIds.has(m.id_sensor)) return false;
      } else if (activeChartSensorId && m.id_sensor !== activeChartSensorId) {
        return false;
      }
      const ts = Date.parse(m.timestamp);
      return !Number.isNaN(ts) && ts >= chartTimeBounds.startMs && ts <= chartTimeBounds.endMs;
    });
  }, [
    filteredMediciones,
    effectiveChartVariable,
    activeChartSensorId,
    isMultiSensorMode,
    visibleChartSensorSeries,
    chartTimeBounds,
  ]);

  // Determina umbrales de referencia para el gráfico según sensor activo o consenso multi-sensor
  const { referenceThresholds, hasIndividualThresholds, chartUnitBadge } = useMemo(() => {
    if (isMultiSensorMode) {
      const activeList = visibleChartSensorSeries.map((item) => item.sensor);
      const first = activeList[0];
      if (!first) {
        return {
          referenceThresholds: null,
          hasIndividualThresholds: false,
          chartUnitBadge: null as string | null,
        };
      }
      const allSameThresholds = activeList.every(
        (s) => s.umbral_min === first.umbral_min && s.umbral_max === first.umbral_max,
      );
      if (allSameThresholds) {
        return {
          referenceThresholds: {
            umbralMin: first.umbral_min,
            umbralMax: first.umbral_max,
            unidad: first.unidad,
          },
          hasIndividualThresholds: false,
          chartUnitBadge: first.unidad,
        };
      }
      return {
        referenceThresholds: null,
        hasIndividualThresholds: true,
        chartUnitBadge: first.unidad,
      };
    }

    if (activeChartSensorId) {
      const exactSensor = sensores.find(
        (s) =>
          s.id_sensor === activeChartSensorId && s.tipo_variable === effectiveChartVariable,
      );
      if (exactSensor) {
        return {
          referenceThresholds: {
            umbralMin: exactSensor.umbral_min,
            umbralMax: exactSensor.umbral_max,
            unidad: exactSensor.unidad,
          },
          hasIndividualThresholds: false,
          chartUnitBadge: exactSensor.unidad,
        };
      }
    }

    const matchingSensor = chartSensorsForVariable[0];
    if (matchingSensor) {
      return {
        referenceThresholds: {
          umbralMin: matchingSensor.umbral_min,
          umbralMax: matchingSensor.umbral_max,
          unidad: matchingSensor.unidad,
        },
        hasIndividualThresholds: false,
        chartUnitBadge: matchingSensor.unidad,
      };
    }

    return {
      referenceThresholds: null,
      hasIndividualThresholds: false,
      chartUnitBadge: null as string | null,
    };
  }, [
    isMultiSensorMode,
    visibleChartSensorSeries,
    activeChartSensorId,
    effectiveChartVariable,
    sensores,
    chartSensorsForVariable,
  ]);

  // Serie temporal ordenada con cortes por inactividad adaptativos (mediana * 2.5, mín. 5 min) en serie única o pivoteo por timestampMs en modo ALL
  const { chartData, chartStats, chartSpanMs } = useMemo(() => {
    const instNameMap = new Map(instalaciones.map((i) => [i.id_sistema, i.nombre]));
    const sorted = [...chartMediciones]
      .map((m) => ({ m, tsMs: Date.parse(m.timestamp) }))
      .filter((item) => !Number.isNaN(item.tsMs))
      .sort((a, b) => a.tsMs - b.tsMs);

    if (sorted.length === 0) {
      return {
        chartData: [] as ChartPoint[],
        chartStats: null,
        realChartPointsCount: 0,
        chartSpanMs: 0,
      };
    }

    const spanMs = sorted[sorted.length - 1].tsMs - sorted[0].tsMs;
    const prevValueBySensor = new Map<string, number>();

    if (isMultiSensorMode) {
      const seriesMap = new Map(
        chartSensorSeries.map((item) => [item.sensor.id_sensor, item]),
      );

      // Identifica lecturas aisladas por sensor usando umbral adaptativo propio
      const readingsBySensor = new Map<string, number[]>();
      for (const item of sorted) {
        const arr = readingsBySensor.get(item.m.id_sensor) ?? [];
        arr.push(item.tsMs);
        readingsBySensor.set(item.m.id_sensor, arr);
      }
      const isolatedSet = new Set<string>();
      for (const [sensorId, timestamps] of readingsBySensor.entries()) {
        const sensorGapThresholdMs = computeAdaptiveGapThresholdMs(timestamps);
        for (let i = 0; i < timestamps.length; i += 1) {
          const prevGap =
            i === 0 ||
            timestamps[i] - timestamps[i - 1] > sensorGapThresholdMs;
          const nextGap =
            i === timestamps.length - 1 ||
            timestamps[i + 1] - timestamps[i] > sensorGapThresholdMs;
          if (prevGap && nextGap) {
            isolatedSet.add(`${sensorId}::${timestamps[i]}`);
          }
        }
      }

      const groupedByTs = new Map<number, typeof sorted>();
      for (const item of sorted) {
        const bucket = groupedByTs.get(item.tsMs);
        if (bucket) {
          bucket.push(item);
        } else {
          groupedByTs.set(item.tsMs, [item]);
        }
      }

      let sum = 0;
      let minVal = Number.POSITIVE_INFINITY;
      let maxVal = Number.NEGATIVE_INFINITY;
      let inRangeCount = 0;
      let anomaliesCount = 0;

      const points: ChartPoint[] = [];

      for (const [tsMs, bucket] of groupedByTs.entries()) {
        const d = new Date(tsMs);
        const hora = d.toLocaleTimeString('es-CL', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
        const fullDateTime = d.toLocaleString('es-CL', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        });

        const firstM = bucket[0].m;
        const point: ChartPoint = {
          timestampMs: tsMs,
          hora,
          fullDateTime,
          timestamp: firstM.timestamp,
          valor: null,
          id_sistema: firstM.id_sistema,
          instalacionNombre: '',
          id_sensor: '',
          unidad: firstM.unidad,
          alerta: false,
          severity: 'optimo',
          deviationLabel: '',
          sensorMeta: {},
        };

        for (const { m } of bucket) {
          const seriesInfo = seriesMap.get(m.id_sensor);
          const sensorThresholds = seriesInfo
            ? {
                umbralMin: seriesInfo.sensor.umbral_min,
                umbralMax: seriesInfo.sensor.umbral_max,
              }
            : null;
          const evalResult = evaluateReadingSeverity(m, sensorThresholds);
          if (evalResult.inRange) {
            inRangeCount += 1;
          } else {
            anomaliesCount += 1;
          }

          sum += m.valor;
          if (m.valor < minVal) minVal = m.valor;
          if (m.valor > maxVal) maxVal = m.valor;

          const prevVal = prevValueBySensor.get(m.id_sensor);
          const deltaPrev =
            typeof prevVal === 'number'
              ? Number((m.valor - prevVal).toFixed(2))
              : null;
          prevValueBySensor.set(m.id_sensor, m.valor);

          const instName = instNameMap.get(m.id_sistema);
          const instalacionLabel = instName
            ? `${m.id_sistema} · ${instName}`
            : m.id_sistema;
          const cultivoNombre =
            activeCultivoBySystem.get(m.id_sistema)?.nombre_planta ?? null;
          const unitLabel = formatUnit(m.unidad);
          const rangeLabel =
            sensorThresholds && sensorThresholds.umbralMin < sensorThresholds.umbralMax
              ? `Rango ${sensorThresholds.umbralMin}–${sensorThresholds.umbralMax}${unitLabel ? ` ${unitLabel}` : ''}`
              : null;

          point[`series_${m.id_sensor}`] = m.valor;
          if (point.sensorMeta) {
            point.sensorMeta[m.id_sensor] = {
              id_sensor: m.id_sensor,
              id_sistema: m.id_sistema,
              instalacionNombre: instalacionLabel,
              cultivoNombre,
              estadoConexion: m.estado_conexion,
              valor: m.valor,
              deltaPrev,
              unidad: m.unidad,
              rangeLabel,
              alerta: m.alerta,
              severity: evalResult.severity,
              deviationLabel: evalResult.deviationLabel,
              color: seriesInfo?.color ?? 'hsl(146, 43%, 18%)',
              isIsolated: isolatedSet.has(`${m.id_sensor}::${tsMs}`),
            };
          }
        }

        points.push(point);
      }

      const totalReal = sorted.length;
      const latest = sorted[totalReal - 1].m;
      const compliancePct = Number(((inRangeCount / totalReal) * 100).toFixed(1));

      return {
        chartData: points,
        chartStats: {
          latestValue: latest.valor,
          unidad: formatUnit(latest.unidad),
          avgValue: Number((sum / totalReal).toFixed(2)),
          minValue: Number(minVal.toFixed(2)),
          maxValue: Number(maxVal.toFixed(2)),
          compliancePct,
          anomaliesCount,
          totalReal,
        },
        realChartPointsCount: totalReal,
        chartSpanMs: spanMs,
      };
    }

    const gapThresholdMs = computeAdaptiveGapThresholdMs(sorted.map((item) => item.tsMs));
    const singleRangeLabel =
      referenceThresholds && referenceThresholds.umbralMin < referenceThresholds.umbralMax
        ? `Rango ${referenceThresholds.umbralMin}–${referenceThresholds.umbralMax}${formatUnit(referenceThresholds.unidad) ? ` ${formatUnit(referenceThresholds.unidad)}` : ''}`
        : null;

    const points: ChartPoint[] = [];

    let sum = 0;
    let minVal = Number.POSITIVE_INFINITY;
    let maxVal = Number.NEGATIVE_INFINITY;
    let inRangeCount = 0;
    let anomaliesCount = 0;

    for (let i = 0; i < sorted.length; i += 1) {
      const { m, tsMs } = sorted[i];
      if (i > 0) {
        const prevMs = sorted[i - 1].tsMs;
        if (tsMs - prevMs > gapThresholdMs) {
          points.push({
            timestampMs: prevMs + 1,
            hora: '',
            fullDateTime: '',
            timestamp: '',
            valor: null,
            id_sistema: m.id_sistema,
            instalacionNombre: '',
            id_sensor: m.id_sensor,
            unidad: m.unidad,
            alerta: false,
            severity: 'optimo',
            deviationLabel: '',
          });
        }
      }

      const d = new Date(tsMs);
      const hora = d.toLocaleTimeString('es-CL', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      const fullDateTime = d.toLocaleString('es-CL', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });

      const evalResult = evaluateReadingSeverity(m, referenceThresholds);
      if (evalResult.inRange) {
        inRangeCount += 1;
      } else {
        anomaliesCount += 1;
      }

      sum += m.valor;
      if (m.valor < minVal) minVal = m.valor;
      if (m.valor > maxVal) maxVal = m.valor;

      const prevVal = prevValueBySensor.get(m.id_sensor);
      const deltaPrev =
        typeof prevVal === 'number'
          ? Number((m.valor - prevVal).toFixed(2))
          : null;
      prevValueBySensor.set(m.id_sensor, m.valor);

      const instName = instNameMap.get(m.id_sistema);
      const cultivoNombre =
        activeCultivoBySystem.get(m.id_sistema)?.nombre_planta ?? null;
      points.push({
        timestampMs: tsMs,
        hora,
        fullDateTime,
        timestamp: m.timestamp,
        valor: m.valor,
        deltaPrev,
        id_sistema: m.id_sistema,
        instalacionNombre: instName ? `${m.id_sistema} · ${instName}` : m.id_sistema,
        cultivoNombre,
        estadoConexion: m.estado_conexion,
        id_sensor: m.id_sensor,
        unidad: m.unidad,
        rangeLabel: singleRangeLabel,
        alerta: m.alerta,
        severity: evalResult.severity,
        deviationLabel: evalResult.deviationLabel,
      });
    }

    // Marca puntos normales aislados (vecino anterior y siguiente null o inexistentes)
    for (let i = 0; i < points.length; i += 1) {
      if (points[i].valor === null) continue;
      const prevNull = i === 0 || points[i - 1].valor === null;
      const nextNull = i === points.length - 1 || points[i + 1].valor === null;
      if (prevNull && nextNull) {
        points[i].isIsolated = true;
      }
    }

    const totalReal = sorted.length;
    const latest = sorted[totalReal - 1].m;
    const compliancePct = Number(((inRangeCount / totalReal) * 100).toFixed(1));

    return {
      chartData: points,
      chartStats: {
        latestValue: latest.valor,
        unidad: formatUnit(latest.unidad),
        avgValue: Number((sum / totalReal).toFixed(2)),
        minValue: Number(minVal.toFixed(2)),
        maxValue: Number(maxVal.toFixed(2)),
        compliancePct,
        anomaliesCount,
        totalReal,
      },
      realChartPointsCount: totalReal,
      chartSpanMs: spanMs,
    };
  }, [
    chartMediciones,
    instalaciones,
    activeCultivoBySystem,
    referenceThresholds,
    isMultiSensorMode,
    chartSensorSeries,
  ]);

  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el || chartData.length < 2) return;

    const fullMin = chartData[0].timestampMs;
    const fullMax = chartData[chartData.length - 1].timestampMs;
    const fullSpan = fullMax - fullMin;
    if (fullSpan <= 0) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.deltaY === 0) return;

      const rect = el.getBoundingClientRect();
      const ratio = rect.width > 0 ? Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) : 0.5;

      setChartZoomDomain((prev) => {
        const [curMin, curMax] = prev ?? [fullMin, fullMax];
        const curSpan = curMax - curMin;
        const factor = e.deltaY < 0 ? 0.8 : 1.25;
        const minSpan = Math.min(fullSpan, Math.max(60_000, fullSpan * 0.02));
        const nextSpan = Math.max(minSpan, Math.min(fullSpan, curSpan * factor));

        if (nextSpan >= fullSpan * 0.99) {
          return null;
        }

        const anchor = curMin + curSpan * ratio;
        let nextMin = anchor - nextSpan * ratio;
        let nextMax = nextMin + nextSpan;

        if (nextMin < fullMin) {
          nextMin = fullMin;
          nextMax = fullMin + nextSpan;
        }
        if (nextMax > fullMax) {
          nextMax = fullMax;
          nextMin = Math.max(fullMin, fullMax - nextSpan);
        }

        return [nextMin, nextMax];
      });
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, [chartData]);

  useEffect(() => {
    if (!pinnedTooltip) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinnedTooltip(null);
      }
    };
    const handleScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && pinnedCardRef.current?.contains(target)) {
        return;
      }
      setPinnedTooltip(null);
    };
    const handleResize = () => setPinnedTooltip(null);

    window.addEventListener('keydown', handleEsc);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('keydown', handleEsc);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
    };
  }, [pinnedTooltip]);

  function pinTooltipAtPoint(point: ChartPoint, coord?: { x?: number; y?: number }) {
    const container = chartContainerRef.current;
    const rect = container?.getBoundingClientRect();
    const width = rect?.width ?? 600;
    const height = rect?.height ?? 288;
    const rawX = typeof coord?.x === 'number' ? coord.x : lastPointerRelRef.current.x;
    const rawY = typeof coord?.y === 'number' ? coord.y : lastPointerRelRef.current.y;

    const clientX = (rect?.left ?? 0) + Math.max(12, Math.min(rawX, Math.max(12, width - 12)));
    const clientY = (rect?.top ?? 0) + Math.max(12, Math.min(rawY, Math.max(12, height - 12)));

    const cardWidth = 288;
    const cardHeightEst = 300;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

    const preferLeft = clientX + 12 + cardWidth > vw - 12;
    const x = preferLeft
      ? Math.max(12, clientX - 12 - cardWidth)
      : Math.min(vw - cardWidth - 12, clientX + 12);

    const openUpward = clientY + 12 + cardHeightEst > vh - 12 || rawY > height / 2;
    const y = openUpward
      ? Math.max(12 + cardHeightEst, clientY - 10)
      : Math.min(vh - cardHeightEst - 12, Math.max(12, clientY + 10));

    setPinnedTooltip({
      point,
      x,
      y,
      openUpward,
    });
  }

  function openDrilldownFromPoint(point: ChartPoint, preferredSensorId?: string) {
    let pickedIdSensor = point.id_sensor;
    let pickedIdSistema = point.id_sistema;
    let pickedInstNombre = point.instalacionNombre;
    let pickedValor = typeof point.valor === 'number' ? point.valor : 0;
    let pickedUnidad = point.unidad;
    let pickedSeverity = point.severity;
    let pickedDeviation = point.deviationLabel;
    let pickedRangeLabel = point.rangeLabel ?? null;

    if (isMultiSensorMode && point.sensorMeta) {
      const metas = Object.values(point.sensorMeta);
      const preferred = preferredSensorId ? point.sensorMeta[preferredSensorId] : undefined;
      const prioritized =
        preferred ??
        [...metas].sort((a, b) => {
          const rank = (s: ChartPointSeverity) =>
            s === 'critica' ? 0 : s === 'advertencia' ? 1 : 2;
          return rank(a.severity) - rank(b.severity);
        })[0];

      if (prioritized) {
        pickedIdSensor = prioritized.id_sensor;
        pickedIdSistema = prioritized.id_sistema;
        pickedInstNombre = prioritized.instalacionNombre;
        pickedValor = prioritized.valor;
        pickedUnidad = prioritized.unidad;
        pickedSeverity = prioritized.severity;
        pickedDeviation = prioritized.deviationLabel;
        pickedRangeLabel = prioritized.rangeLabel;
      }
    }

    const sensorObj = sensores.find((s) => s.id_sensor === pickedIdSensor) ?? null;
    const cultivoObj = activeCultivoBySystem.get(pickedIdSistema) ?? null;
    const progress = cultivoObj
      ? computeCropProgress(
          cultivoObj.nombre_planta,
          cultivoObj.fecha_siembra,
          cultivoObj.estado,
          undefined,
          cultivoObj.diasCiclo,
        )
      : null;
    const sensorAlerts = alertas.filter(
      (a) => a.id_sensor === pickedIdSensor && a.estado === 'Activa',
    );

    setDrilldownPoint({
      id_sensor: pickedIdSensor,
      id_sistema: pickedIdSistema,
      instalacionNombre: pickedInstNombre,
      sensor: sensorObj,
      cultivo: cultivoObj,
      cultivoProgressLabel: progress?.label ?? null,
      valor: pickedValor,
      unidad: pickedUnidad,
      fullDateTime: point.fullDateTime,
      severity: pickedSeverity,
      deviationLabel: pickedDeviation,
      rangeLabel:
        pickedRangeLabel ??
        (sensorObj
          ? `${sensorObj.umbral_min}–${sensorObj.umbral_max} ${formatUnit(sensorObj.unidad)}`
          : null),
      activeAlerts: sensorAlerts,
    });
  }

  function formatChartAxisTick(tsMs: number): string {
    if (!Number.isFinite(tsMs)) return '';
    const d = new Date(tsMs);
    if (Number.isNaN(d.getTime())) return '';
    const effectiveSpanMs =
      chartTimeBounds ? Math.min(chartSpanMs || chartTimeBounds.endMs - chartTimeBounds.startMs, chartTimeBounds.endMs - chartTimeBounds.startMs) : chartSpanMs;
    if (effectiveSpanMs <= 3_600_000) {
      return d.toLocaleTimeString('es-CL', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
    }
    if (effectiveSpanMs <= 86_400_000) {
      return d.toLocaleTimeString('es-CL', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    }
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const time = d.toLocaleTimeString('es-CL', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    return `${day}/${month} ${time}`;
  }

  const scopedMediciones = useMemo(() => {
    if (measurementsScope === 'all') return periodMediciones;
    return periodMediciones.filter((m) => {
      const sensor = sensores.find((s) => s.id_sensor === m.id_sensor);
      if (sensor) {
        return m.valor < sensor.umbral_min || m.valor > sensor.umbral_max;
      }
      return m.alerta;
    });
  }, [periodMediciones, measurementsScope, sensores]);

  const totalPages = Math.max(1, Math.ceil(scopedMediciones.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedMediciones = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return scopedMediciones.slice(start, start + PAGE_SIZE);
  }, [scopedMediciones, safePage]);

  function openResolveSingleModal(alerta: Alerta) {
    setActionFeedback(null);
    if (!canResolveAlerts) {
      setActionFeedback({
        type: 'error',
        text: 'Tu perfil no tiene permisos para resolver alertas.',
      });
      return;
    }
    setResolveModalState({
      mode: 'single',
      alerts: [alerta],
      causaRaiz: 'Obstrucción',
      accionCorrectiva: '',
      error: null,
      busy: false,
    });
  }

  function openResolveBatchModal() {
    setActionFeedback(null);
    if (!canResolveAlerts || batchResolvableAlerts.length === 0) return;
    setConfirmResolveAll(false);
    setResolveModalState({
      mode: 'batch',
      alerts: batchResolvableAlerts,
      causaRaiz: 'Obstrucción',
      accionCorrectiva: '',
      error: null,
      busy: false,
    });
  }

  function openResolveGroupModal(alerts: Alerta[]) {
    setActionFeedback(null);
    if (!canResolveAlerts || alerts.length === 0) return;
    setConfirmResolveAll(false);
    setResolveModalState({
      mode: 'batch',
      alerts,
      causaRaiz: 'Obstrucción',
      accionCorrectiva: '',
      error: null,
      busy: false,
    });
  }

  function handleViewAlertTrend(
    alerta: Alerta,
    firstTimestamp?: string,
    lastTimestamp?: string,
  ) {
    if ((TIPOS_VARIABLE as readonly string[]).includes(alerta.tipo_variable)) {
      setChartVariableTab(alerta.tipo_variable as TipoVariable);
    }
    setHiddenChartSensorIds([]);
    setHoveredChartSensorId(null);
    setChartSensorId(alerta.id_sensor);

    const rawStart = Date.parse(firstTimestamp ?? alerta.timestamp);
    const rawEnd = Date.parse(lastTimestamp ?? alerta.timestamp);
    if (!Number.isNaN(rawStart) && !Number.isNaN(rawEnd)) {
      const epStartMs = Math.min(rawStart, rawEnd);
      const epEndMs = Math.max(rawStart, rawEnd);
      const inCurrentBounds =
        chartTimeBounds !== null &&
        epStartMs >= chartTimeBounds.startMs &&
        epEndMs <= chartTimeBounds.endMs;

      if (!inCurrentBounds) {
        const effectiveNowMs = clockTickMs + serverOffsetMs;
        const candidatePresets: Array<{ preset: ChartTimePreset; ms: number }> = [
          { preset: '1h', ms: 3_600_000 },
          { preset: '3h', ms: 3 * 3_600_000 },
          { preset: '6h', ms: 6 * 3_600_000 },
          { preset: '12h', ms: 12 * 3_600_000 },
          { preset: '1d', ms: 86_400_000 },
          { preset: '3d', ms: 3 * 86_400_000 },
          { preset: '7d', ms: 7 * 86_400_000 },
          { preset: '14d', ms: 14 * 86_400_000 },
          { preset: '30d', ms: 30 * 86_400_000 },
        ];
        const matchingPreset =
          epEndMs <= effectiveNowMs + 60_000
            ? candidatePresets.find((c) => epStartMs >= effectiveNowMs - c.ms)
            : undefined;

        if (matchingPreset) {
          setChartTimePreset(matchingPreset.preset);
        } else {
          const dayMs = 86_400_000;
          setChartTimePreset('custom');
          setChartCustomMode('dates');
          setChartCustomStart(new Date(epStartMs - dayMs).toISOString().slice(0, 10));
          setChartCustomEnd(new Date(epEndMs + dayMs).toISOString().slice(0, 10));
        }
      }
    }

    telemetryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function openEditActionModal(alerta: Alerta) {
    setActionFeedback(null);
    if (!canResolveAlerts) return;
    setResolveModalState({
      mode: 'edit_action',
      alerts: [alerta],
      causaRaiz: alerta.causa_raiz ?? 'Otro',
      accionCorrectiva: alerta.accion_correctiva ?? '',
      error: null,
      busy: false,
    });
  }

  async function handleSubmitResolveModal(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!resolveModalState) return;
    const cleanAction = resolveModalState.accionCorrectiva.trim();

    if (
      resolveModalState.mode === 'edit_action' &&
      (cleanAction.length < 5 || cleanAction.length > 300)
    ) {
      setResolveModalState((prev) =>
        prev
          ? { ...prev, error: 'La acción correctiva debe tener entre 5 y 300 caracteres.' }
          : null,
      );
      return;
    }

    if (
      resolveModalState.mode !== 'edit_action' &&
      cleanAction.length > 0 &&
      (cleanAction.length < 5 || cleanAction.length > 300)
    ) {
      setResolveModalState((prev) =>
        prev
          ? { ...prev, error: 'Si ingresas acción correctiva, debe tener entre 5 y 300 caracteres.' }
          : null,
      );
      return;
    }

    setResolveModalState((prev) => (prev ? { ...prev, busy: true, error: null } : null));
    setIsResolvingAll(resolveModalState.mode === 'batch');
    try {
      if (resolveModalState.mode === 'edit_action') {
        const target = resolveModalState.alerts[0];
        await actualizarAccionCorrectivaAlerta(target.id, target.id_sensor, cleanAction, actor);
        setActionFeedback({
          type: 'ok',
          text: `Acción correctiva actualizada en alerta ${target.id_sensor}.`,
        });
      } else {
        await Promise.all(
          resolveModalState.alerts.map((a) =>
            resolverAlerta(a.id, a.id_sensor, actor, {
              causa_raiz: resolveModalState.causaRaiz,
              ...(cleanAction.length > 0 ? { accion_correctiva: cleanAction } : {}),
            }),
          ),
        );
        setActionFeedback({
          type: 'ok',
          text:
            resolveModalState.alerts.length === 1
              ? `Alerta ${resolveModalState.alerts[0].id_sensor} marcada como Resuelta (${resolveModalState.causaRaiz}).`
              : `${resolveModalState.alerts.length} alertas marcadas como Resueltas (${resolveModalState.causaRaiz}).`,
        });
      }
      setResolveModalState(null);
    } catch (error) {
      setResolveModalState((prev) =>
        prev
          ? {
              ...prev,
              busy: false,
              error: error instanceof Error ? error.message : 'Error al procesar alerta.',
            }
          : null,
      );
    } finally {
      setIsResolvingAll(false);
    }
  }

  return (
    <section className="view-stagger space-y-6">
      {/* Encabezado de vista + Contexto Macro (Instalación y Período global) */}
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">
            Dashboard Operativo en Tiempo Real
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Supervisión en tiempo real del estado hídrico, nutrientes y alertas de tus cultivos
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full sm:w-60">
            <label
              htmlFor="dash-header-sistema"
              className="mb-1.5 block text-[11px] font-semibold tracking-wider text-slate-500 uppercase"
            >
              Instalación
            </label>
            <CustomSelect
              id="dash-header-sistema"
              value={filterSistema}
              onChange={(val) => {
                setFilterSistema(val);
                setCurrentPage(1);
              }}
              options={[
                { value: 'Todas', label: 'Todas las instalaciones' },
                ...instalaciones.map((inst) => ({
                  value: inst.id_sistema,
                  code: inst.id_sistema,
                  label: inst.nombre,
                })),
              ]}
            />
          </div>

          <div className="w-full sm:w-52">
            <label
              htmlFor="dash-header-periodo"
              className="mb-1.5 block text-[11px] font-semibold tracking-wider text-slate-500 uppercase"
            >
              Período global
            </label>
            <CustomSelect
              id="dash-header-periodo"
              value={analyticsPeriod}
              onChange={(val) => {
                setAnalyticsPeriod(val as AnalyticsPeriod);
                setCurrentPage(1);
              }}
              options={[
                { value: '24h', label: 'Últimas 24 horas' },
                { value: '7d', label: 'Últimos 7 días' },
                { value: '30d', label: 'Últimos 30 días' },
                { value: 'custom', label: 'Personalizado (máx. 90d)' },
              ]}
            />
          </div>

          {analyticsPeriod === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-white px-3 py-2 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
              <input
                type="date"
                aria-label="Fecha inicio global"
                value={customStartDate}
                onChange={(e) => {
                  setCustomStartDate(e.target.value);
                  setCurrentPage(1);
                }}
                className="rounded-xl border border-slate-200 bg-[#F4F6F5] px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#00753A] focus:bg-white focus:outline-none"
              />
              <span className="text-xs text-slate-400">–</span>
              <input
                type="date"
                aria-label="Fecha término global"
                value={customEndDate}
                onChange={(e) => {
                  setCustomEndDate(e.target.value);
                  setCurrentPage(1);
                }}
                className="rounded-xl border border-slate-200 bg-[#F4F6F5] px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#00753A] focus:bg-white focus:outline-none"
              />
            </div>
          )}
        </div>
      </div>

      {periodError && (
        <p
          role="alert"
          className="rounded-2xl bg-[#FDF7F7] px-4 py-3 text-xs font-medium text-[#9E2A2B]"
        >
          {periodError}
        </p>
      )}

      {streamError && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          Error de sincronización en tiempo real: {streamError}
        </p>
      )}

      {actionFeedback && (
        <p
          role={actionFeedback.type === 'error' ? 'alert' : 'status'}
          className={`rounded-xl px-4 py-3 text-sm ${
            actionFeedback.type === 'error'
              ? 'bg-red-50 text-red-700'
              : 'bg-emerald-50 text-emerald-900'
          }`}
        >
          {actionFeedback.text}
        </p>
      )}

      {/* 1. GRILLA DE 5 KPIs EN SUPERFICIES TONALES PASTEL */}
      {initialLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:gap-6 xl:grid-cols-5">
          {[1, 2, 3, 4, 5].map((idx) => (
            <div
              key={idx}
              className="h-36 animate-pulse rounded-3xl bg-slate-200/70 p-5"
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:gap-6 xl:grid-cols-5">
          {/* KPI 1: Instalaciones Activas */}
          <button
            type="button"
            disabled={!onNavigateToCrud}
            onClick={() => onNavigateToCrud?.('instalaciones')}
            className={`flex h-full w-full flex-col justify-between rounded-3xl bg-[#DCE7E1] p-5 text-left text-[#1D3B2C] outline-none transition-transform duration-200 ease-out focus-visible:ring-2 focus-visible:ring-[#00753A]/30 ${
              onNavigateToCrud
                ? 'cursor-pointer hover:-translate-y-1 active:translate-y-0'
                : 'cursor-default'
            }`}
          >
            <div className="flex w-full items-center justify-between">
              <span className="rounded-full bg-[#C4D6CC] px-3 py-1 text-xs font-semibold tracking-tight text-[#1D3B2C]">
                En línea
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#C4D6CC] text-[#1D3B2C]">
                <Building2 className="h-4 w-4" strokeWidth={2} />
              </span>
            </div>
            <div className="mt-6 w-full">
              <p className="text-base font-semibold tracking-tight">Instalaciones Activas</p>
              <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums">
                {resumen.enLinea}{' '}
                <span className="text-base font-semibold text-[#1D3B2C]/75">
                  / {resumen.totalInstalaciones}
                </span>
              </p>
              <p className="mt-1 min-h-[1.25rem] text-xs font-medium text-[#1D3B2C]/75 tabular-nums" aria-hidden="true" />
            </div>
          </button>

          {/* KPI 2: Cultivos Activos */}
          <button
            type="button"
            disabled={!onNavigateToCrud}
            onClick={() => onNavigateToCrud?.('cultivos')}
            className={`flex h-full w-full flex-col justify-between rounded-3xl bg-[#E2EFE6] p-5 text-left text-[#1B432C] outline-none transition-transform duration-200 ease-out focus-visible:ring-2 focus-visible:ring-[#00753A]/30 ${
              onNavigateToCrud
                ? 'cursor-pointer hover:-translate-y-1 active:translate-y-0'
                : 'cursor-default'
            }`}
          >
            <div className="flex w-full items-center justify-between">
              <span className="rounded-full bg-[#C9E0D1] px-3 py-1 text-xs font-semibold tracking-tight text-[#1B432C]">
                En producción
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#C9E0D1] text-[#1B432C]">
                <Sprout className="h-4 w-4" strokeWidth={2} />
              </span>
            </div>
            <div className="mt-6 w-full">
              <p className="text-base font-semibold tracking-tight">Cultivos Activos</p>
              <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums">
                {resumen.cultivosActivos}{' '}
                <span className="text-sm font-medium text-[#1B432C]/75">
                  {resumen.cultivosActivos === 1 ? 'cultivo' : 'cultivos'}
                </span>
              </p>
              <p className="mt-1 min-h-[1.25rem] truncate text-xs font-medium text-[#1B432C]/80 tabular-nums">
                {(() => {
                  const nowMs = clockTickMs + serverOffsetMs;
                  const candidates = cultivos
                    .filter((c) => {
                      if (c.estado === 'Inactivo') return false;
                      if (filterSistema !== 'Todas' && c.id_sistema !== filterSistema) return false;
                      return true;
                    })
                    .map((c) => ({
                      cultivo: c,
                      countdown: computeHarvestCountdown(
                        c.nombre_planta,
                        c.fecha_siembra,
                        c.estado,
                        nowMs,
                      ),
                    }))
                    .filter((item) => item.countdown.daysRemaining !== null)
                    .sort(
                      (a, b) =>
                        (a.countdown.daysRemaining ?? Number.POSITIVE_INFINITY) -
                        (b.countdown.daysRemaining ?? Number.POSITIVE_INFINITY),
                    );

                  const nearest = candidates[0];
                  return nearest
                    ? `Próxima: ${nearest.cultivo.nombre_planta} · ${nearest.countdown.compactLabel}`
                    : '';
                })()}
              </p>
            </div>
          </button>

          {/* KPI 3: Sensores Monitoreados */}
          <button
            type="button"
            disabled={!onNavigateToCrud}
            onClick={() => onNavigateToCrud?.('sensores')}
            className={`flex h-full w-full flex-col justify-between rounded-3xl bg-[#E7ECE0] p-5 text-left text-[#2F3E22] outline-none transition-transform duration-200 ease-out focus-visible:ring-2 focus-visible:ring-[#00753A]/30 ${
              onNavigateToCrud
                ? 'cursor-pointer hover:-translate-y-1 active:translate-y-0'
                : 'cursor-default'
            }`}
          >
            <div className="flex w-full items-center justify-between">
              <span className="rounded-full bg-[#D3DBC7] px-3 py-1 text-xs font-semibold tracking-tight text-[#2F3E22]">
                Operativos
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#D3DBC7] text-[#2F3E22]">
                <Cpu className="h-4 w-4" strokeWidth={2} />
              </span>
            </div>
            <div className="mt-6 w-full">
              <p className="text-base font-semibold tracking-tight">Sensores Monitoreados</p>
              <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums">
                {resumen.sensoresActivos}{' '}
                <span className="text-sm font-medium text-[#2F3E22]/75">
                  {resumen.sensoresActivos === 1 ? 'sensor' : 'sensores'}
                </span>
              </p>
              <p className="mt-1 min-h-[1.25rem] text-xs font-medium text-[#2F3E22]/75 tabular-nums" aria-hidden="true" />
            </div>
          </button>

          {/* KPI 4: Alertas Activas */}
          <button
            type="button"
            onClick={() => alertsRef.current?.scrollIntoView({ behavior: 'smooth' })}
            className={`w-full cursor-pointer rounded-3xl p-5 text-left outline-none transition-transform duration-200 ease-out hover:-translate-y-1 focus-visible:ring-2 focus-visible:ring-[#00753A]/30 active:translate-y-0 ${
              resumen.alertasActivas.length > 0
                ? 'bg-[#F3E5D8] text-[#5C3419]'
                : 'bg-[#DFF0EA] text-[#164234]'
            }`}
          >
            <div className="mb-6 flex items-center justify-between">
              <span
                className={`rounded-full px-3 py-1 text-xs font-semibold tracking-tight ${
                  resumen.alertasActivas.length > 0
                    ? 'bg-[#E6CEB8] text-[#5C3419]'
                    : 'bg-[#C5E2D8] text-[#164234]'
                }`}
              >
                {resumen.alertasActivas.length > 0 ? 'Atención' : 'Sin alertas'}
              </span>
              <span
                className={`flex h-8 w-8 items-center justify-center rounded-full ${
                  resumen.alertasActivas.length > 0
                    ? 'bg-[#E6CEB8] text-[#5C3419]'
                    : 'bg-[#C5E2D8] text-[#164234]'
                }`}
              >
                {resumen.alertasActivas.length > 0 ? (
                  <BellRing className="h-4 w-4" strokeWidth={2} />
                ) : (
                  <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                )}
              </span>
            </div>
            <p className="text-base font-semibold tracking-tight">Alertas Activas</p>
            <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums">
              {resumen.alertasActivas.length}{' '}
              <span
                className={`text-sm font-medium ${
                  resumen.alertasActivas.length > 0
                    ? 'text-[#5C3419]/75'
                    : 'text-[#164234]/75'
                }`}
              >
                {resumen.alertasActivas.length === 1 ? 'pendiente' : 'pendientes'}
              </span>
            </p>
          </button>

          {/* KPI 5: DPV Actual (kPa) */}
          {(() => {
            const status = currentVpd?.vpd.status;
            const cardTone =
              status === 'optimo'
                ? 'bg-[#E2EFE6] text-[#1B432C]'
                : status === 'estres_hidrico'
                  ? 'bg-[#FDF7F7] text-[#9E2A2B]'
                  : status === 'riesgo_fungico' || status === 'demanda_alta'
                    ? 'bg-[#F3E5D8] text-[#5C3419]'
                    : 'bg-[#F4F6F5] text-slate-700';
            const badgeTone =
              status === 'optimo'
                ? 'bg-[#C9E0D1] text-[#1B432C]'
                : status === 'estres_hidrico'
                  ? 'bg-[#FAD5CE] text-[#5C1D16]'
                  : status === 'riesgo_fungico' || status === 'demanda_alta'
                    ? 'bg-[#E6CEB8] text-[#5C3419]'
                    : 'bg-slate-200/80 text-slate-600';

            return (
              <button
                type="button"
                title="Ver tendencia de temperatura y humedad en telemetría"
                aria-label="Ver tendencia de temperatura y humedad en telemetría"
                onClick={() => {
                  const hasTempSensor = filteredSensores.some(
                    (s) => s.tipo_variable === 'temperatura',
                  );
                  const hasHumSensor = filteredSensores.some(
                    (s) => s.tipo_variable === 'humedad',
                  );
                  const targetVar: TipoVariable = hasTempSensor
                    ? 'temperatura'
                    : hasHumSensor
                      ? 'humedad'
                      : 'temperatura';
                  setChartVariableTab(targetVar);
                  setHiddenChartSensorIds([]);
                  setHoveredChartSensorId(null);
                  setChartSensorId('');
                  telemetryRef.current?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'start',
                  });
                }}
                className={`w-full cursor-pointer rounded-3xl p-5 text-left outline-none transition-transform duration-200 ease-out hover:-translate-y-1 focus-visible:ring-2 focus-visible:ring-[#00753A]/30 active:translate-y-0 ${cardTone}`}
              >
                <div className="mb-6 flex items-center justify-between gap-2">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold tracking-tight ${badgeTone}`}
                  >
                    {currentVpd ? currentVpd.vpd.label : 'Sin lecturas'}
                  </span>
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${badgeTone}`}
                  >
                    <Droplets className="h-4 w-4" strokeWidth={2} />
                  </span>
                </div>
                <p className="text-base font-semibold tracking-tight">DPV Actual (kPa)</p>
                {currentVpd ? (
                  <>
                    <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums">
                      {currentVpd.vpd.kpa.toFixed(2)}{' '}
                      <span className="text-sm font-medium opacity-75">kPa</span>
                    </p>
                    <p className="mt-1 text-xs font-medium opacity-80 tabular-nums">
                      T: {currentVpd.temp} °C · HR: {currentVpd.hum} %
                    </p>
                  </>
                ) : (
                  <>
                    <p className="mt-1 text-xl font-bold tracking-tight">No disponible</p>
                    <p className="mt-1 text-xs font-medium opacity-80">
                      Requiere sensores de Temperatura y Humedad con lecturas
                    </p>
                  </>
                )}
              </button>
            );
          })()}
        </div>
      )}

      {/* 2. PANEL DE ALERTAS ACTIVAS CON ACCIÓN DIRECTA Y ROL RBAC (ARRIBA DEL GRÁFICO) */}
      {filteredActiveAlerts.length === 0 ? (
        <section
          ref={alertsRef}
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#E2EFE6]/75 px-4 py-2.5 text-xs font-semibold text-[#1B432C]"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#00753A]" strokeWidth={2} />
            Todos los sistemas en rango · 0 alertas activas
          </span>
        </section>
      ) : (
        <section
          ref={alertsRef}
          className="rounded-3xl bg-[#FDF7F7] p-6 shadow-[0_2px_12px_rgba(185,28,28,0.03)]"
        >
          <div className="mb-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-[#B9382C]" strokeWidth={1.75} />
              <h3 className="text-base font-semibold text-slate-900">
                Alertas Activas ({filteredActiveAlerts.length})
              </h3>
            </div>

            <div className="flex items-center gap-2">
              {batchResolvableAlerts.length > 1 && canResolveAlerts && (
                <div ref={resolveAllRef} className="relative inline-block">
                  {confirmResolveAll && (
                    <div
                      role="dialog"
                      aria-label="Confirmar resolución masiva de alertas"
                      className="auth-stagger-rise absolute right-0 bottom-full z-30 mb-2.5 w-64 origin-bottom-right rounded-2xl bg-white p-3.5 shadow-xl transition-all duration-200 ease-out"
                    >
                      <p className="mb-2.5 text-xs leading-snug font-semibold text-slate-800">
                        ¿Resolver las {batchResolvableAlerts.length} alertas del alcance seleccionado?
                      </p>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={isResolvingAll}
                          onClick={() => setConfirmResolveAll(false)}
                          className="rounded-xl px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 disabled:opacity-50"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={isResolvingAll}
                          onClick={openResolveBatchModal}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#00753A] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#00612F] disabled:opacity-60"
                        >
                          Continuar
                        </button>
                      </div>
                      <span
                        aria-hidden="true"
                        className="absolute -bottom-1.5 right-6 h-3 w-3 rotate-45 bg-white"
                      />
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={isResolvingAll}
                    aria-expanded={confirmResolveAll}
                    onClick={() => setConfirmResolveAll((prev) => !prev)}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                      confirmResolveAll
                        ? 'bg-[#F5DCDC] text-[#8A1F1F]'
                        : 'text-[#9E2A2B] hover:bg-[#F9EAEA]'
                    }`}
                  >
                    Resolver lote ({batchResolvableAlerts.length})
                  </button>
                </div>
              )}
              {!canResolveAlerts && (
                <span className="rounded-full bg-[#F9EAEA] px-2.5 py-1 text-xs font-medium text-[#9E2A2B]">
                  Solo lectura ({profile?.rol ?? 'Supervisor'})
                </span>
              )}
            </div>
          </div>

          {/* Vista móvil y tablet (< 1280px, incluye 1024px con sidebar): tarjetas apiladas */}
          <div className="space-y-3 xl:hidden">
            {groupedActiveAlerts.map((group) => (
              <AlertGroup
                key={group.key}
                group={group}
                instalacion={instalacionesById.get(group.id_sistema)}
                cultivo={activeCultivoBySystem.get(group.id_sistema)}
                sensor={sensorsById.get(group.id_sensor)}
                variant="card"
                formatTimestamp={formatAlertTimestamp}
                canResolve={canResolveAlerts}
                onResolveSingle={openResolveSingleModal}
                onResolveGroup={openResolveGroupModal}
                onViewTrend={handleViewAlertTrend}
              />
            ))}
          </div>

          {/* Vista desktop (>= 1280px): tabla compacta de 5 columnas */}
          <div className="hidden overflow-x-auto xl:block">
            <table className="w-full table-auto border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#F5E2E2] text-xs font-semibold tracking-wider text-[#8C3B36]/80 uppercase">
                  <th className="px-3 py-2.5">Cultivo / Instalación</th>
                  <th className="px-3 py-2.5">Lectura / Sensor</th>
                  <th className="px-3 py-2.5">Diagnóstico</th>
                  <th className="px-3 py-2.5">Fecha / Hora</th>
                  <th className="px-3 py-2.5 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F5E2E2]">
                {groupedActiveAlerts.map((group) => (
                  <AlertGroup
                    key={group.key}
                    group={group}
                    instalacion={instalacionesById.get(group.id_sistema)}
                    cultivo={activeCultivoBySystem.get(group.id_sistema)}
                    sensor={sensorsById.get(group.id_sensor)}
                    variant="table"
                    formatTimestamp={formatAlertTimestamp}
                    canResolve={canResolveAlerts}
                    onResolveSingle={openResolveSingleModal}
                    onResolveGroup={openResolveGroupModal}
                    onViewTrend={handleViewAlertTrend}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 3. GRÁFICO DE LÍNEAS EN RECHARTS CON IDENTIDAD AQUAPLANTS (CONTROLES 100% LOCALES) */}
      <section
        ref={telemetryRef}
        className="relative z-30 overflow-visible rounded-3xl bg-white p-5 shadow-[0_2px_12px_rgba(15,23,42,0.03)]"
      >
        <div className="mb-4 flex flex-col gap-3">
          {/* Fila 1: Título + unidad a la izquierda; Selector de sensor (o badge h-10) + ventana temporal a la derecha */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Activity className="h-4 w-4 shrink-0 text-[#00753A]" strokeWidth={1.75} />
              <h3 className="text-base font-semibold text-slate-900">
                Tendencia de Telemetría IoT
              </h3>
              {chartUnitBadge && (
                <span className="rounded-full bg-[#DCE7E1]/70 px-2.5 py-0.5 text-xs font-medium text-[#1D3B2C]">
                  {formatUnit(chartUnitBadge)}
                </span>
              )}
              {isMultiSensorMode && hasIndividualThresholds && (
                <span className="rounded-full bg-[#F4F6F5] px-2.5 py-0.5 text-[11px] font-medium text-slate-500">
                  Umbrales individuales por sensor
                </span>
              )}
              {chartZoomDomain && (
                <button
                  type="button"
                  onClick={() => setChartZoomDomain(null)}
                  className="inline-flex items-center gap-1 rounded-full bg-[#E2EFE6] px-2.5 py-0.5 text-[11px] font-semibold text-[#1B432C] transition-colors hover:bg-[#C9E0D1]"
                >
                  <RotateCcw className="h-3 w-3" />
                  Restablecer zoom
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {chartSensorsForVariable.length > 1 ? (
                <div className="min-w-[220px]">
                  <CustomSelect
                    aria-label="Sensor del gráfico"
                    value={activeChartSensorId ?? 'ALL'}
                    onChange={(nextVal) => {
                      setChartSensorId(nextVal);
                      setHoveredChartSensorId(null);
                      setChartZoomDomain(null);
                      setPinnedTooltip(null);
                    }}
                    options={[
                      { value: 'ALL', label: 'Todos los sensores' },
                      ...chartSensorsForVariable.map((sen) => ({
                        value: sen.id_sensor,
                        code: sen.id_sensor,
                        label:
                          instalaciones.find((i) => i.id_sistema === sen.id_sistema)?.nombre ??
                          sen.id_sistema,
                      })),
                    ]}
                  />
                </div>
              ) : (
                activeChartSensorId && (
                  <span className="inline-flex h-10 items-center rounded-xl bg-[#F4F6F5] px-3 text-xs font-semibold text-slate-700 tabular-nums">
                    {activeChartSensorId}
                  </span>
                )
              )}

              <div className="min-w-[160px]">
                <CustomSelect
                  aria-label="Ventana temporal del gráfico"
                  value={chartTimePreset}
                  onChange={(val) => setChartTimePreset(val as ChartTimePreset)}
                  options={[
                    { value: 'global', label: 'Filtro global' },
                    { value: '1h', label: 'Última 1 hora' },
                    { value: '3h', label: 'Últimas 3 horas' },
                    { value: '6h', label: 'Últimas 6 horas' },
                    { value: '12h', label: 'Últimas 12 horas' },
                    { value: '1d', label: '1 día (24h)' },
                    { value: '3d', label: '3 días' },
                    { value: '7d', label: '7 días' },
                    { value: '14d', label: '14 días' },
                    { value: '30d', label: '30 días' },
                    { value: 'custom', label: 'Personalizado' },
                  ]}
                />
              </div>
            </div>
          </div>

          {/* Controles compactos de ventana personalizada debajo de la Fila 1 */}
          {chartTimePreset === 'custom' && (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-[#F4F6F5] px-4 py-2.5">
              <div className="inline-flex rounded-xl bg-white p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setChartCustomMode('hours')}
                  className={`rounded-lg px-3 py-1 font-medium transition-colors ${
                    chartCustomMode === 'hours'
                      ? 'bg-[#E2EFE6] font-semibold text-[#1B432C]'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Horas
                </button>
                <button
                  type="button"
                  onClick={() => setChartCustomMode('days')}
                  className={`rounded-lg px-3 py-1 font-medium transition-colors ${
                    chartCustomMode === 'days'
                      ? 'bg-[#E2EFE6] font-semibold text-[#1B432C]'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Días
                </button>
                <button
                  type="button"
                  onClick={() => setChartCustomMode('dates')}
                  className={`rounded-lg px-3 py-1 font-medium transition-colors ${
                    chartCustomMode === 'dates'
                      ? 'bg-[#E2EFE6] font-semibold text-[#1B432C]'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Rango de fechas
                </button>
              </div>

              {chartCustomMode === 'hours' ? (
                <div className="flex items-center gap-2">
                  <label htmlFor="chart-custom-hours" className="text-xs font-semibold text-slate-700">
                    Últimas horas (1–72):
                  </label>
                  <input
                    id="chart-custom-hours"
                    type="number"
                    min={1}
                    max={72}
                    step={1}
                    value={chartCustomHours}
                    onChange={(e) => setChartCustomHours(e.target.value)}
                    className="w-24 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 tabular-nums focus:border-[#00753A] focus:outline-none"
                  />
                </div>
              ) : chartCustomMode === 'days' ? (
                <div className="flex items-center gap-2">
                  <label htmlFor="chart-custom-days" className="text-xs font-semibold text-slate-700">
                    Últimos días (1–90):
                  </label>
                  <input
                    id="chart-custom-days"
                    type="number"
                    min={1}
                    max={90}
                    step={1}
                    value={chartCustomDays}
                    onChange={(e) => setChartCustomDays(e.target.value)}
                    className="w-24 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 tabular-nums focus:border-[#00753A] focus:outline-none"
                  />
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="chart-custom-start" className="text-xs font-semibold text-slate-700">
                    Desde
                  </label>
                  <input
                    id="chart-custom-start"
                    type="date"
                    value={chartCustomStart}
                    onChange={(e) => setChartCustomStart(e.target.value)}
                    className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#00753A] focus:outline-none"
                  />
                  <label htmlFor="chart-custom-end" className="text-xs font-semibold text-slate-700">
                    Hasta
                  </label>
                  <input
                    id="chart-custom-end"
                    type="date"
                    value={chartCustomEnd}
                    onChange={(e) => setChartCustomEnd(e.target.value)}
                    className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#00753A] focus:outline-none"
                  />
                </div>
              )}
            </div>
          )}

          {/* Fila 2: Pestañas dedicadas exclusivamente a las 7 variables */}
          <div className="w-full overflow-x-auto">
            <div
              role="tablist"
              aria-label="Variable del gráfico"
              className="inline-flex min-w-max gap-1 rounded-xl bg-slate-100/80 p-1"
            >
              {TIPOS_VARIABLE.map((v) => {
                const active = effectiveChartVariable === v;
                return (
                  <button
                    key={v}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setChartVariableTab(v);
                      setHiddenChartSensorIds([]);
                      setHoveredChartSensorId(null);
                    }}
                    className={`rounded-lg px-2.5 py-1 text-xs whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-[#00753A] font-semibold text-white shadow-xs'
                        : 'font-medium text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {VARIABLE_LABELS[v]}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Leyenda interactiva en modo multi-sensor ('ALL') */}
        {isMultiSensorMode && (
          <div className="mb-3 flex flex-wrap items-center gap-1.5">
            {chartSensorSeries.map((series) => {
              const isHidden = hiddenChartSensorIds.includes(series.sensor.id_sensor);
              const isHovered = hoveredChartSensorId === series.sensor.id_sensor;
              const isOnlyVisible =
                !isHidden && visibleChartSensorSeries.length <= 1;

              return (
                <button
                  key={series.sensor.id_sensor}
                  type="button"
                  aria-pressed={!isHidden}
                  onClick={() => {
                    if (isOnlyVisible) return;
                    setHiddenChartSensorIds((prev) =>
                      prev.includes(series.sensor.id_sensor)
                        ? prev.filter((id) => id !== series.sensor.id_sensor)
                        : [...prev, series.sensor.id_sensor],
                    );
                    if (hoveredChartSensorId === series.sensor.id_sensor) {
                      setHoveredChartSensorId(null);
                    }
                  }}
                  onMouseEnter={() => {
                    if (!isHidden) setHoveredChartSensorId(series.sensor.id_sensor);
                  }}
                  onMouseLeave={() => {
                    setHoveredChartSensorId((prev) =>
                      prev === series.sensor.id_sensor ? null : prev,
                    );
                  }}
                  title={
                    isOnlyVisible
                      ? 'Al menos un sensor debe permanecer visible'
                      : isHidden
                        ? `Mostrar ${series.sensor.id_sensor}`
                        : `Ocultar ${series.sensor.id_sensor}`
                  }
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all ${
                    isHidden
                      ? 'border-slate-200 bg-[#F4F6F5] text-slate-400 line-through opacity-60'
                      : isHovered
                        ? 'border-slate-300 bg-white text-slate-900 shadow-xs'
                        : 'border-slate-200/80 bg-white text-slate-700 hover:border-slate-300'
                  }`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: series.color }}
                    aria-hidden="true"
                  />
                  <span className="tabular-nums">{series.sensor.id_sensor}</span>
                  <span className="text-slate-400">·</span>
                  <span className="max-w-[140px] truncate">{series.instalacionNombre}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Mini-resumen estadístico de la serie filtrada */}
        {!chartTimeError && chartStats && (
          <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <div className="rounded-2xl bg-[#F4F6F5] px-4 py-2.5">
              <p className="text-[11px] font-medium text-slate-500">Último valor</p>
              <p className="mt-0.5 text-base font-bold text-slate-900 tabular-nums">
                {chartStats.latestValue}{' '}
                <span className="text-xs font-medium text-slate-500">{chartStats.unidad}</span>
              </p>
            </div>
            <div className="rounded-2xl bg-[#F4F6F5] px-4 py-2.5">
              <p className="text-[11px] font-medium text-slate-500">Promedio</p>
              <p className="mt-0.5 text-base font-bold text-slate-900 tabular-nums">
                {chartStats.avgValue}{' '}
                <span className="text-xs font-medium text-slate-500">{chartStats.unidad}</span>
              </p>
            </div>
            <div className="rounded-2xl bg-[#F4F6F5] px-4 py-2.5">
              <p className="text-[11px] font-medium text-slate-500">Mín–Máx real</p>
              <p className="mt-0.5 text-base font-bold text-slate-900 tabular-nums">
                {chartStats.minValue} – {chartStats.maxValue}{' '}
                <span className="text-xs font-medium text-slate-500">{chartStats.unidad}</span>
              </p>
            </div>
            <div
              className={`rounded-2xl px-4 py-2.5 ${
                chartStats.anomaliesCount > 0 ? 'bg-[#F3E5D8]' : 'bg-[#E2EFE6]'
              }`}
            >
              <p
                className={`text-[11px] font-medium ${
                  chartStats.anomaliesCount > 0 ? 'text-[#5C3419]/80' : 'text-[#1B432C]/80'
                }`}
              >
                Cumplimiento
              </p>
              <p
                className={`mt-0.5 text-sm font-bold tabular-nums ${
                  chartStats.anomaliesCount > 0 ? 'text-[#5C3419]' : 'text-[#1B432C]'
                }`}
              >
                {chartStats.compliancePct}% · {chartStats.anomaliesCount}{' '}
                {chartStats.anomaliesCount === 1 ? 'anomalía' : 'anomalías'} de{' '}
                {chartStats.totalReal}
              </p>
            </div>
          </div>
        )}

        {chartTimeError ? (
          <div
            role="alert"
            className="rounded-2xl bg-[#FDF7F7] px-4 py-8 text-center text-sm font-medium text-[#9E2A2B]"
          >
            {chartTimeError}
          </div>
        ) : chartData.length === 0 ? (
          <div className="rounded-2xl bg-[#F4F6F5] py-12 text-center">
            <p className="text-sm font-medium text-slate-700">
              No hay mediciones de {VARIABLE_LABELS[effectiveChartVariable]} para la ventana temporal seleccionada.
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Amplía los días del filtro, cambia de sensor o genera telemetría en Simulador de Campo.
            </p>
          </div>
        ) : (
          <div
            ref={chartContainerRef}
            onMouseDown={(e) => {
              dragStartClientXRef.current = e.clientX;
              dragDistanceRef.current = 0;
              if (!chartZoomDomain || e.button !== 0) return;
              panDragRef.current = {
                active: true,
                startX: e.clientX,
                startDomain: chartZoomDomain,
              };
              setIsPanningChart(true);
            }}
            onMouseMove={(e) => {
              const rect = chartContainerRef.current?.getBoundingClientRect();
              if (rect) {
                lastPointerRelRef.current = {
                  x: e.clientX - rect.left,
                  y: e.clientY - rect.top,
                };
              }
              dragDistanceRef.current = Math.max(
                dragDistanceRef.current,
                Math.abs(e.clientX - dragStartClientXRef.current),
              );
              const drag = panDragRef.current;
              const container = chartContainerRef.current;
              if (!drag?.active || !container || chartData.length < 2) return;
              const fullMin = chartData[0].timestampMs;
              const fullMax = chartData[chartData.length - 1].timestampMs;
              const width = Math.max(container.clientWidth, 1);
              const [origMin, origMax] = drag.startDomain;
              const span = origMax - origMin;
              const dx = e.clientX - drag.startX;
              const shiftMs = -(dx / width) * span;
              let nextMin = origMin + shiftMs;
              let nextMax = origMax + shiftMs;
              if (nextMin < fullMin) {
                nextMin = fullMin;
                nextMax = fullMin + span;
              }
              if (nextMax > fullMax) {
                nextMax = fullMax;
                nextMin = fullMax - span;
              }
              setChartZoomDomain([nextMin, nextMax]);
            }}
            onMouseUp={() => {
              panDragRef.current = null;
              setIsPanningChart(false);
            }}
            onMouseLeave={() => {
              panDragRef.current = null;
              setIsPanningChart(false);
            }}
            className={`relative h-72 w-full select-none ${
              chartZoomDomain
                ? isPanningChart
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
                : 'cursor-zoom-in'
            }`}
          >
            <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    key={`${effectiveChartVariable}-${activeChartSensorId ?? 'all'}`}
                    data={chartData}
                    margin={{ top: 12, right: 20, left: 0, bottom: 4 }}
                    onClick={(chartState) => {
                      if (dragDistanceRef.current >= 5) return;
                      const st = chartState as {
                        activePayload?: Array<{ payload?: ChartPoint }>;
                        activeCoordinate?: { x?: number; y?: number };
                      } | null;
                      const payload = st?.activePayload?.[0]?.payload;
                      if (payload) {
                        pinTooltipAtPoint(payload, st?.activeCoordinate);
                      }
                    }}
                  >
                    <defs>
                      <linearGradient id="aquaplantsAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={getVariableColor(effectiveChartVariable)} stopOpacity={0.22} />
                        <stop offset="100%" stopColor={getVariableColor(effectiveChartVariable)} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="#F1F5F9" />
                    <XAxis
                      dataKey="timestampMs"
                      type="number"
                      scale="time"
                      domain={chartZoomDomain ?? ['dataMin', 'dataMax']}
                      allowDataOverflow={Boolean(chartZoomDomain)}
                      tickFormatter={formatChartAxisTick}
                      minTickGap={48}
                      dy={8}
                      tick={{ fill: '#64748B', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      width={60}
                      dx={-6}
                      tick={{ fill: '#64748B', fontSize: 12 }}
                      axisLine={false}
                      tickLine={false}
                    />
                {referenceThresholds && (
                  <ReferenceArea
                    y1={referenceThresholds.umbralMin}
                    y2={referenceThresholds.umbralMax}
                    fill="#DCE7E1"
                    fillOpacity={0.42}
                    strokeOpacity={0}
                  />
                )}
                {referenceThresholds && (
                  <ReferenceLine
                    y={referenceThresholds.umbralMin}
                    stroke="#00753A"
                    strokeOpacity={0.45}
                    strokeDasharray="4 4"
                    label={{
                      value: `Mín ${referenceThresholds.umbralMin}`,
                      position: 'insideBottomLeft',
                      fill: '#1B432C',
                      fontSize: 10,
                    }}
                  />
                )}
                {referenceThresholds && (
                  <ReferenceLine
                    y={referenceThresholds.umbralMax}
                    stroke="#00753A"
                    strokeOpacity={0.45}
                    strokeDasharray="4 4"
                    label={{
                      value: `Máx ${referenceThresholds.umbralMax}`,
                      position: 'insideTopLeft',
                      fill: '#1B432C',
                      fontSize: 10,
                    }}
                  />
                )}
                <Tooltip
                  wrapperStyle={{ pointerEvents: 'auto', zIndex: 50 }}
                  isAnimationActive={false}
                  content={
                    <TelemetryTooltip
                      onSelectPoint={(pt, sensorId) => {
                        setPinnedTooltip(null);
                        openDrilldownFromPoint(pt, sensorId);
                      }}
                      suppressHover={Boolean(pinnedTooltip)}
                    />
                  }
                />
                {isMultiSensorMode ? (
                  visibleChartSensorSeries.map((series) => {
                    const isFocused = hoveredChartSensorId === series.sensor.id_sensor;
                    const isDimmed =
                      hoveredChartSensorId !== null &&
                      hoveredChartSensorId !== series.sensor.id_sensor;
                    const seriesOpacity = isDimmed ? 0.2 : 1;

                    return (
                      <Area
                        key={series.sensor.id_sensor}
                        type="monotone"
                        dataKey={series.dataKey}
                        name={series.sensor.id_sensor}
                        stroke={series.color}
                        strokeWidth={isFocused ? 2.5 : 2}
                        strokeOpacity={seriesOpacity}
                        fill="none"
                        fillOpacity={0}
                        connectNulls={true}
                        isAnimationActive={false}
                        dot={(dotProps) => {
                          const { cx, cy, payload, index } = dotProps as {
                            cx?: number;
                            cy?: number;
                            payload?: ChartPoint;
                            index?: number;
                          };
                          const meta = payload?.sensorMeta?.[series.sensor.id_sensor];
                          if (
                            typeof cx !== 'number' ||
                            typeof cy !== 'number' ||
                            !meta
                          ) {
                            return <g key={`empty-${series.sensor.id_sensor}-${index ?? 0}`} />;
                          }
                          if (meta.severity === 'critica') {
                            return (
                              <circle
                                key={`dot-${series.sensor.id_sensor}-${index}`}
                                cx={cx}
                                cy={cy}
                                r={4.5}
                                fill="#DC2626"
                                fillOpacity={seriesOpacity}
                                stroke="#FFFFFF"
                                strokeOpacity={seriesOpacity}
                                strokeWidth={1.5}
                              />
                            );
                          }
                          if (meta.severity === 'advertencia') {
                            return (
                              <circle
                                key={`dot-${series.sensor.id_sensor}-${index}`}
                                cx={cx}
                                cy={cy}
                                r={4}
                                fill="#D97706"
                                fillOpacity={seriesOpacity}
                                stroke="#FFFFFF"
                                strokeOpacity={seriesOpacity}
                                strokeWidth={1.5}
                              />
                            );
                          }
                          if (meta.isIsolated) {
                            return (
                              <circle
                                key={`dot-${series.sensor.id_sensor}-${index}`}
                                cx={cx}
                                cy={cy}
                                r={3.5}
                                fill={series.color}
                                fillOpacity={seriesOpacity}
                                stroke="#FFFFFF"
                                strokeOpacity={seriesOpacity}
                                strokeWidth={1.5}
                              />
                            );
                          }
                          return <g key={`hidden-${series.sensor.id_sensor}-${index ?? 0}`} />;
                        }}
                        activeDot={{
                          r: 5,
                          fill: series.color,
                          stroke: '#FFFFFF',
                          strokeWidth: 2,
                          cursor: 'pointer',
                          onClick: (_event: unknown, dotData: unknown) => {
                            if (dragDistanceRef.current >= 5) return;
                            const d = dotData as { payload?: ChartPoint; cx?: number; cy?: number } | undefined;
                            if (d?.payload) {
                              pinTooltipAtPoint(d.payload, { x: d.cx, y: d.cy });
                            }
                          },
                        }}
                      />
                    );
                  })
                ) : (
                  <Area
                    type="monotone"
                    dataKey="valor"
                    stroke={getVariableColor(effectiveChartVariable)}
                    strokeWidth={2.5}
                    fill="url(#aquaplantsAreaGrad)"
                    connectNulls={false}
                    dot={(dotProps) => {
                      const { cx, cy, payload, index } = dotProps as {
                        cx?: number;
                        cy?: number;
                        payload?: ChartPoint;
                        index?: number;
                      };
                      if (
                        typeof cx !== 'number' ||
                        typeof cy !== 'number' ||
                        !payload ||
                        payload.valor === null
                      ) {
                        return <g key={`empty-${index ?? 0}`} />;
                      }
                      if (payload.severity === 'critica') {
                        return (
                          <circle
                            key={`dot-${index}`}
                            cx={cx}
                            cy={cy}
                            r={4.5}
                            fill="#DC2626"
                            stroke="#FFFFFF"
                            strokeWidth={1.5}
                          />
                        );
                      }
                      if (payload.severity === 'advertencia') {
                        return (
                          <circle
                            key={`dot-${index}`}
                            cx={cx}
                            cy={cy}
                            r={4}
                            fill="#D97706"
                            stroke="#FFFFFF"
                            strokeWidth={1.5}
                          />
                        );
                      }
                      if (payload.isIsolated) {
                        return (
                          <circle
                            key={`dot-${index}`}
                            cx={cx}
                            cy={cy}
                            r={3.5}
                            fill="#00753A"
                            stroke="#FFFFFF"
                            strokeWidth={1.5}
                          />
                        );
                      }
                      return <g key={`hidden-${index ?? 0}`} />;
                    }}
                    activeDot={{
                      r: 5,
                      fill: getVariableColor(effectiveChartVariable),
                      stroke: '#FFFFFF',
                      strokeWidth: 2,
                      cursor: 'pointer',
                      onClick: (_event: unknown, dotData: unknown) => {
                        if (dragDistanceRef.current >= 5) return;
                        const d = dotData as { payload?: ChartPoint; cx?: number; cy?: number } | undefined;
                        if (d?.payload) {
                          pinTooltipAtPoint(d.payload, { x: d.cx, y: d.cy });
                        }
                      },
                    }}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
            {pinnedTooltip &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  ref={pinnedCardRef}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    position: 'fixed',
                    left: pinnedTooltip.x,
                    top: pinnedTooltip.y,
                    transform: pinnedTooltip.openUpward ? 'translateY(-100%)' : undefined,
                  }}
                  className="z-[9999]"
                >
                  <TelemetryTooltipCard
                    point={pinnedTooltip.point}
                    isPinned={true}
                    onUnpin={() => setPinnedTooltip(null)}
                    onSelectPoint={(pt, sensorId) => {
                      setPinnedTooltip(null);
                      openDrilldownFromPoint(pt, sensorId);
                    }}
                  />
                </div>,
                document.body,
              )}
          </div>
        )}
      </section>

      {/* 5. TABLA DE HISTÓRICO DE MEDICIONES */}
      <section
        ref={measurementsRef}
        className="relative z-10 rounded-3xl bg-white shadow-[0_2px_12px_rgba(15,23,42,0.03)]"
      >
        <div className="flex flex-col justify-between gap-3 border-b border-slate-100 px-6 py-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#00753A]" strokeWidth={1.75} />
            <h3 className="text-base font-semibold text-slate-900">
              Histórico de Mediciones ({scopedMediciones.length})
            </h3>
          </div>

          <div
            role="tablist"
            aria-label="Filtrar mediciones por rango"
            className="inline-flex self-start rounded-xl bg-[#F4F6F5] p-1 text-xs sm:self-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={measurementsScope === 'all'}
              onClick={() => {
                setMeasurementsScope('all');
                setCurrentPage(1);
              }}
              className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                measurementsScope === 'all'
                  ? 'bg-white font-semibold text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Todas
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={measurementsScope === 'out_of_range'}
              onClick={() => {
                setMeasurementsScope('out_of_range');
                setCurrentPage(1);
              }}
              className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                measurementsScope === 'out_of_range'
                  ? 'bg-white font-semibold text-[#5C3419] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Fuera de rango
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full table-fixed border-collapse text-left text-sm">
            <colgroup>
              <col className="w-[22%]" />
              <col className="w-[24%]" />
              <col className="w-[24%]" />
              <col className="w-[16%]" />
              <col className="w-[14%]" />
            </colgroup>
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/60 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                <th className="px-5 py-3">Fecha y hora</th>
                <th className="px-5 py-3">Instalación</th>
                <th className="px-5 py-3">Sensor / Variable</th>
                <th className="px-5 py-3 text-left">Valor</th>
                <th className="px-5 py-3 text-right">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginatedMediciones.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-sm text-slate-500">
                    No hay mediciones registradas para los filtros actuales.
                  </td>
                </tr>
              ) : (
                paginatedMediciones.map((m) => {
                  const readableDate = formatEditorialDateTime(m.timestamp);

                  const sensor = sensores.find((s) => s.id_sensor === m.id_sensor);
                  const instalacion = instalaciones.find((inst) => inst.id_sistema === m.id_sistema);
                  const isAboveMax = sensor ? m.valor > sensor.umbral_max : m.alerta;
                  const isBelowMin = sensor ? m.valor < sensor.umbral_min : false;
                  const isOutOfRange = isAboveMax || isBelowMin;
                  const unitLabel = formatUnit(m.unidad);

                  return (
                    <tr key={m.id} className="hover:bg-slate-50/70">
                      <td
                        title={m.timestamp}
                        className="truncate whitespace-nowrap px-5 py-3 text-xs text-slate-600 tabular-nums"
                      >
                        {readableDate}
                      </td>
                      <td
                        title={
                          instalacion?.nombre
                            ? `${m.id_sistema} · ${instalacion.nombre}`
                            : m.id_sistema
                        }
                        className="truncate whitespace-nowrap px-5 py-3 font-sans font-medium text-slate-800 tabular-nums"
                      >
                        {m.id_sistema}
                        {instalacion?.nombre && (
                          <span className="font-normal text-slate-600">
                            {' '}
                            · {instalacion.nombre}
                          </span>
                        )}
                      </td>
                      <td className="truncate whitespace-nowrap px-5 py-3 text-slate-700">
                        <span className="font-sans font-medium text-slate-800 tabular-nums">
                          {m.id_sensor}
                        </span>{' '}
                        · {formatVariableLabel(m.tipo_variable)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-left tabular-nums">
                        {isOutOfRange ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#F3E5D8] px-2.5 py-0.5 text-xs font-semibold text-[#5C3419]">
                            <span>{isBelowMin ? '↓' : '↑'}</span>
                            <span>
                              {m.valor} {unitLabel}
                            </span>
                          </span>
                        ) : (
                          <span className="font-semibold text-slate-900">
                            {m.valor} {unitLabel}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right">
                        <span
                          className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${
                            m.estado_conexion === 'En línea'
                              ? 'bg-[#E2EFE6] text-[#1B432C]'
                              : 'bg-[#F3E5D8] text-[#5C3419]'
                          }`}
                        >
                          {m.estado_conexion}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Paginación de 12 filas por página */}
        {scopedMediciones.length > 0 && (
          <div className="flex flex-col items-center justify-between gap-3 border-t border-slate-100 px-6 py-3.5 text-xs text-slate-600 sm:flex-row">
            <p className="tabular-nums">
              Mostrando {(safePage - 1) * PAGE_SIZE + 1}–
              {Math.min(safePage * PAGE_SIZE, scopedMediciones.length)} de{' '}
              {scopedMediciones.length} mediciones
            </p>
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded-xl border-0 bg-[#F4F6F5] px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-[#E6EAE8] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Anterior
              </button>
              <span className="px-1 font-medium tabular-nums">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 rounded-xl border-0 bg-[#F4F6F5] px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-[#E6EAE8] disabled:cursor-not-allowed disabled:opacity-40"
              >
                Siguiente
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* ALERTAS RESUELTAS RECIENTES (EDICIÓN DE ACCIÓN CORRECTIVA) */}
      {resumen.alertasResueltas.length > 0 && (
        <section className="rounded-3xl bg-white p-5 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#00753A]" />
              <h3 className="text-base font-semibold text-slate-900">
                Alertas Resueltas Recientes ({resumen.alertasResueltas.length})
              </h3>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {resumen.alertasResueltas.map((alerta) => (
              <div
                key={alerta.id}
                className="flex items-start justify-between gap-3 rounded-2xl bg-[#F4F6F5] p-4"
              >
                <div className="min-w-0 space-y-1 text-xs">
                  <p className="font-semibold text-slate-900 tabular-nums">
                    {alerta.id_sistema} · {alerta.id_sensor} ({alerta.causa_raiz ?? 'Sin causa'})
                  </p>
                  <p className="text-slate-600">
                    {alerta.accion_correctiva
                      ? alerta.accion_correctiva
                      : 'Sin acción correctiva registrada'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Resuelta por {alerta.resuelta_por ?? 'Operador'}
                  </p>
                </div>
                {canResolveAlerts && (
                  <button
                    type="button"
                    onClick={() => openEditActionModal(alerta)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-[#00753A] shadow-2xs hover:bg-[#E2EFE6]"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    {alerta.accion_correctiva ? 'Editar acción' : 'Agregar acción'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ANALÍTICA AGRONÓMICA AVANZADA (EXCLUSIVO SUPERVISOR / ADMINISTRADOR) */}
      {isManagementAnalytics && (
        <section className="space-y-5 rounded-3xl bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-[#00753A]" />
              <h3 className="text-base font-semibold text-slate-900">
                Analítica Agronómica Comparativa
              </h3>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Vista gerencial para {profile?.rol} · Sincronizada con el contexto global del encabezado
            </p>
          </div>

          {periodError && (
            <p role="alert" className="rounded-xl bg-[#FDF7F7] px-3.5 py-2 text-xs font-medium text-[#9E2A2B]">
              {periodError}
            </p>
          )}

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            {/* Gráfico 1: Comparativa Multi-Instalación Normalizada */}
            <div className="rounded-2xl bg-[#F4F6F5] p-4">
              <h4 className="text-sm font-semibold text-slate-900">
                Cumplimiento de Rango Objetivo por Instalación (%)
              </h4>
              <p className="mb-3 text-xs text-slate-500">
                Meta SLA: 90% · Verde ≥ 90% · Ámbar 75–89.9% · Rojo &lt; 75% (opacidad reducida si n &lt; 15)
              </p>
              <div className="h-[240px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    margin={{ top: 22, right: 12, left: 0, bottom: 0 }}
                    data={complianceRows.map((row) => ({
                      label: `${row.id_sistema} (n=${row.n})`,
                      id_sistema: row.id_sistema,
                      n: row.n,
                      cumplimiento: row.compliancePct ?? 0,
                      hasData: row.compliancePct !== null,
                      isLowSample: row.n < 15,
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis domain={[0, 100]} unit="%" width={48} tick={{ fontSize: 11, fill: '#475569' }} />
                    <ReferenceLine
                      y={90}
                      stroke="#1B432C"
                      strokeDasharray="4 4"
                      label={{
                        value: 'Meta 90%',
                        position: 'insideTopRight',
                        fill: '#1B432C',
                        fontSize: 10,
                        fontWeight: 600,
                      }}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const item = payload[0].payload as {
                          id_sistema: string;
                          n: number;
                          cumplimiento: number;
                          hasData: boolean;
                          isLowSample: boolean;
                        };
                        return (
                          <div className="rounded-xl bg-white px-3 py-2 text-xs shadow-lg">
                            <p className="font-semibold text-slate-900">{item.id_sistema}</p>
                            <p className="mt-0.5 text-slate-700 tabular-nums">
                              % En rango:{' '}
                              <span className="font-bold">
                                {item.hasData ? `${item.cumplimiento}%` : 'Sin rango definido'}
                              </span>{' '}
                              (n = {item.n})
                            </p>
                            {item.isLowSample && (
                              <p className="mt-0.5 font-semibold text-[#5C3419]">
                                Muestra baja (n &lt; 15)
                              </p>
                            )}
                          </div>
                        );
                      }}
                    />
                    <Bar dataKey="cumplimiento" name="% En rango" radius={[8, 8, 0, 0]}>
                      <LabelList
                        dataKey="cumplimiento"
                        position="top"
                        formatter={(val: unknown) => `${val}%`}
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          fill: '#1E293B',
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      />
                      {complianceRows.map((row) => {
                        const pct = row.compliancePct ?? 0;
                        const barColor =
                          pct >= 90 ? '#00753A' : pct >= 75 ? '#E6A608' : '#9E2A2B';
                        return (
                          <Cell
                            key={row.id_sistema}
                            fill={barColor}
                            fillOpacity={row.n < 15 ? 0.5 : 0.95}
                          />
                        );
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {complianceRows.map((row) => (
                  <span
                    key={row.id_sistema}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 tabular-nums"
                  >
                    <span>
                      {row.id_sistema}:{' '}
                      {row.compliancePct === null
                        ? 'Sin rango definido'
                        : `${row.compliancePct}% (n = ${row.n})`}
                      {row.fotoperiodoLogradoHoras !== null && row.fotoperiodoPlanHoras !== null
                        ? ` · Luz ${row.fotoperiodoLogradoHoras}/${row.fotoperiodoPlanHoras}h`
                        : ''}
                    </span>
                    {row.compliancePct !== null && row.n < 15 && (
                      <span className="rounded-full bg-[#F3E5D8] px-1.5 py-0.5 text-[10px] font-semibold text-[#5C3419]">
                        Muestra baja
                      </span>
                    )}
                  </span>
                ))}
              </div>
            </div>

            {/* Gráfico 2: Correlación Caudal vs Consumo Hídrico */}
            <div className="rounded-2xl bg-[#F4F6F5] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-slate-900">
                  Correlación Caudal vs. Consumo Hídrico
                </h4>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                    correlationPearson.r !== null
                      ? 'bg-[#E2EFE6] text-[#1B432C]'
                      : 'bg-[#F3E5D8] text-[#5C3419]'
                  }`}
                >
                  {correlationPearson.r !== null
                    ? `r = ${correlationPearson.r} (n = ${correlationPearson.n})`
                    : 'Muestra insuficiente'}
                </span>
              </div>
              <p className="mb-3 text-xs text-slate-500">
                Barras: Consumo hídrico (L) · Línea: Caudal (L/min) — No constituye diagnóstico definitivo
              </p>
              <div className="h-[240px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={correlationSeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="bucket" tick={{ fontSize: 10, fill: '#475569' }} />
                    <YAxis
                      yAxisId="left"
                      width={56}
                      unit=" L"
                      tick={{ fontSize: 11, fill: '#475569' }}
                    />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      width={68}
                      unit=" L/min"
                      tick={{ fontSize: 11, fill: '#475569' }}
                    />
                    <Tooltip />
                    <Legend
                      wrapperStyle={{ fontSize: 11 }}
                      formatter={(value) => (
                        <span className="font-medium text-slate-800">{value}</span>
                      )}
                    />
                    <Bar
                      yAxisId="left"
                      dataKey="consumo_hidrico"
                      name="Consumo hídrico (L)"
                      fill={getVariableColor('consumo_hidrico')}
                      fillOpacity={0.75}
                      radius={[6, 6, 0, 0]}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="caudal"
                      name="Caudal (L/min)"
                      stroke={getVariableColor('caudal')}
                      strokeWidth={2}
                      dot={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* MODAL CON PORTAL PARA RESOLUCIÓN DE ALERTAS / ACCIÓN CORRECTIVA */}
      {isResolveModalMounted &&
        activeResolveModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="resolve-alert-modal-title"
            className={`fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs ${
              isResolveModalClosing ? 'animate-backdrop-out pointer-events-none' : 'animate-backdrop-in'
            }`}
            onClick={() => {
              if (!activeResolveModal.busy) setResolveModalState(null);
            }}
          >
            <form
              onSubmit={(e) => void handleSubmitResolveModal(e)}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-md space-y-4 rounded-3xl bg-white p-6 shadow-xl ${
                isResolveModalClosing ? 'animate-modal-out' : 'animate-modal-in'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3
                    id="resolve-alert-modal-title"
                    className="text-base font-bold text-slate-900"
                  >
                    {activeResolveModal.mode === 'edit_action'
                      ? 'Editar Acción Correctiva'
                      : activeResolveModal.mode === 'batch'
                        ? `Resolver ${activeResolveModal.alerts.length} alertas en lote`
                        : 'Resolver Alerta con Trazabilidad'}
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    {activeResolveModal.mode === 'batch'
                      ? `Se cerrarán ${activeResolveModal.alerts.length} alertas del mismo alcance con esta causa raíz.`
                      : `Sensor ${activeResolveModal.alerts[0]?.id_sensor} (${activeResolveModal.alerts[0]?.id_sistema})`}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={activeResolveModal.busy}
                  onClick={() => setResolveModalState(null)}
                  aria-label="Cerrar modal"
                  className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {activeResolveModal.mode !== 'edit_action' && (
                <div>
                  <label
                    htmlFor="alert-causa-raiz"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    Causa raíz (obligatoria)
                  </label>
                  <CustomSelect
                    id="alert-causa-raiz"
                    value={activeResolveModal.causaRaiz}
                    onChange={(nextVal) =>
                      setResolveModalState((prev) =>
                        prev ? { ...prev, causaRaiz: nextVal as CausaRaizAlerta } : null,
                      )
                    }
                    options={CAUSAS_RAIZ_ALERTA.map((causa) => ({
                      value: causa,
                      label: causa,
                    }))}
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="alert-accion-correctiva"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  Acción correctiva{' '}
                  {activeResolveModal.mode === 'edit_action' ? '(5–300 caracteres)' : '(opcional)'}
                </label>
                <textarea
                  id="alert-accion-correctiva"
                  rows={3}
                  maxLength={300}
                  value={activeResolveModal.accionCorrectiva}
                  onChange={(e) =>
                    setResolveModalState((prev) =>
                      prev ? { ...prev, accionCorrectiva: e.target.value, error: null } : null,
                    )
                  }
                  placeholder="Ej. Limpieza de boquillas en línea principal y verificación de presión."
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#00753A] focus:outline-none"
                />
              </div>

              {activeResolveModal.error && (
                <p role="alert" className="rounded-xl bg-[#FDF7F7] px-3 py-2 text-xs font-medium text-[#9E2A2B]">
                  {activeResolveModal.error}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={activeResolveModal.busy}
                  onClick={() => setResolveModalState(null)}
                  className="rounded-xl px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={activeResolveModal.busy}
                  className="rounded-xl bg-[#00753A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#00612F] disabled:opacity-50"
                >
                  {activeResolveModal.busy
                    ? 'Guardando...'
                    : activeResolveModal.mode === 'edit_action'
                      ? 'Guardar acción'
                      : 'Confirmar resolución'}
                </button>
              </div>
            </form>
          </div>,
          document.body,
        )}

      {isDrilldownMounted &&
        drilldownPoint &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="drilldown-modal-title"
            className={`fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px] ${
              isDrilldownClosing ? 'animate-backdrop-out' : 'animate-backdrop-in'
            }`}
            onClick={(e) => {
              if (e.target === e.currentTarget) setDrilldownPoint(null);
            }}
          >
            <div
              className={`w-full max-w-md space-y-4 rounded-3xl bg-white p-6 shadow-2xl ${
                isDrilldownClosing ? 'animate-modal-out' : 'animate-modal-in'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span
                    className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      drilldownPoint.severity === 'critica'
                        ? 'bg-[#FAD5CE] text-[#5C1D16]'
                        : drilldownPoint.severity === 'advertencia'
                          ? 'bg-[#F3E5D8] text-[#5C3419]'
                          : 'bg-[#E2EFE6] text-[#1B432C]'
                    }`}
                  >
                    {drilldownPoint.severity === 'critica'
                      ? 'Lectura crítica'
                      : drilldownPoint.severity === 'advertencia'
                        ? 'Advertencia'
                        : 'En rango óptimo'}
                  </span>
                  <h4
                    id="drilldown-modal-title"
                    className="mt-1.5 text-base font-bold text-slate-900"
                  >
                    Diagnóstico de Lectura · {drilldownPoint.id_sensor}
                  </h4>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {drilldownPoint.fullDateTime}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDrilldownPoint(null)}
                  aria-label="Cerrar diagnóstico"
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-2xl bg-[#F4F6F5] p-4 text-xs">
                <div>
                  <p className="text-slate-500">Valor medido</p>
                  <p className="mt-0.5 text-lg font-bold text-slate-900 tabular-nums">
                    {drilldownPoint.valor} {formatUnit(drilldownPoint.unidad)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Rango configurado</p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-800 tabular-nums">
                    {drilldownPoint.rangeLabel ?? 'Sin umbral'}
                  </p>
                </div>
                <div className="col-span-2">
                  <p className="text-slate-500">Desviación</p>
                  <p className="mt-0.5 font-semibold text-slate-800">
                    {drilldownPoint.deviationLabel}
                  </p>
                </div>
              </div>

              <div className="space-y-2 text-xs text-slate-700">
                <p>
                  <span className="font-semibold text-slate-900">Sensor:</span>{' '}
                  {drilldownPoint.id_sensor} ·{' '}
                  {drilldownPoint.sensor
                    ? `${formatVariableLabel(drilldownPoint.sensor.tipo_variable)} (${drilldownPoint.sensor.estado})`
                    : 'No registrado'}
                </p>
                <p>
                  <span className="font-semibold text-slate-900">Instalación:</span>{' '}
                  {drilldownPoint.instalacionNombre} ({drilldownPoint.id_sistema})
                </p>
                <p>
                  <span className="font-semibold text-slate-900">Cultivo asociado:</span>{' '}
                  {drilldownPoint.cultivo
                    ? `${drilldownPoint.cultivo.nombre_planta} · ${drilldownPoint.cultivo.estado}${
                        drilldownPoint.cultivoProgressLabel
                          ? ` (${drilldownPoint.cultivoProgressLabel})`
                          : ''
                      }`
                    : 'Sin cultivo asignado'}
                </p>
                {drilldownPoint.activeAlerts.length > 0 && (
                  <p className="rounded-xl bg-red-50 px-3 py-2 font-medium text-red-700">
                    {drilldownPoint.activeAlerts.length} alerta(s) activa(s) en este sensor:{' '}
                    {drilldownPoint.activeAlerts[0].mensaje}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                {onNavigateToCrud && (
                  <button
                    type="button"
                    onClick={() => {
                      setDrilldownPoint(null);
                      onNavigateToCrud('sensores');
                    }}
                    className="rounded-xl bg-[#F4F6F5] px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-200/80"
                  >
                    Ir a Gestión de Operaciones
                  </button>
                )}
                {(drilldownPoint.severity !== 'optimo' ||
                  drilldownPoint.activeAlerts.length > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setDrilldownPoint(null);
                      alertsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className="rounded-xl bg-[#00753A] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#00612F]"
                  >
                    Ir a Alertas
                  </button>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </section>
  );
}
