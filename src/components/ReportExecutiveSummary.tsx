import { Activity, AlertCircle, AlertTriangle, CheckCircle2, Database, Sprout, TrendingDown, TrendingUp } from 'lucide-react';
import type {
  CropTrafficLightColor,
  CropTrafficLightRow,
  DataReliabilitySummary,
  PeriodDeltaMetric,
} from '../utils/reportAnalytics';

export interface ResolutionRateKpi {
  currentRate: number | null;
  currentResolved: number;
  currentTotal: number;
  previousRate: number | null;
  previousTotal: number;
  deltaPp: number | null;
}

export interface ReportExecutiveSummaryProps {
  summaryLines: string[];
  deltas: PeriodDeltaMetric[];
  resolutionKpi: ResolutionRateKpi;
  trafficLight: CropTrafficLightRow[];
  reliability: DataReliabilitySummary;
}

function formatMetricValue(metric: PeriodDeltaMetric): string {
  if (metric.currentValue === null) return '—';
  if (metric.key === 'sla_cumplimiento') return `${metric.currentValue}%`;
  if (metric.key === 'mttr_promedio') return `${metric.currentValue} min`;
  return String(metric.currentValue);
}

function formatDeltaText(metric: PeriodDeltaMetric): string {
  if (metric.status === 'insufficient_data') {
    return `Datos insuficientes (n = ${metric.previousCount})`;
  }
  if (metric.delta === null) return 'Sin variación';
  const sign = metric.delta > 0 ? '+' : '';
  if (metric.key === 'sla_cumplimiento') return `${sign}${metric.delta} pp`;
  if (metric.key === 'mttr_promedio') return `${sign}${metric.delta} min`;
  return `${sign}${metric.delta}`;
}

function getTrendBadgeStyle(trend: PeriodDeltaMetric['trend']): string {
  if (trend === 'improved') return 'bg-[#E2EFE6] text-[#1B432C]';
  if (trend === 'worsened') return 'bg-[#FAD5CE] text-[#5C1D16]';
  return 'bg-[#F4F6F5] text-slate-600';
}

function getTrafficLightBadge(color: CropTrafficLightColor): {
  label: string;
  className: string;
  Icon: typeof CheckCircle2;
} {
  if (color === 'verde') {
    return { label: 'Óptimo', className: 'bg-[#E2EFE6] text-[#1B432C]', Icon: CheckCircle2 };
  }
  if (color === 'ambar') {
    return { label: 'Atención', className: 'bg-[#F3E5D8] text-[#5C3419]', Icon: AlertCircle };
  }
  return { label: 'Riesgo', className: 'bg-[#FAD5CE] text-[#5C1D16]', Icon: AlertTriangle };
}

function CropTrafficRowCard({ row }: { row: CropTrafficLightRow }) {
  const badge = getTrafficLightBadge(row.semaforo);
  const BadgeIcon = badge.Icon;

  return (
    <div className="print-break-inside-avoid flex flex-col justify-between gap-3 rounded-2xl bg-[#F8FAF9] p-4 sm:flex-row sm:items-center print:gap-1.5 print:p-2.5 print:text-xs">
      <div className="space-y-1 print:space-y-0.5">
        <div className="flex flex-wrap items-center gap-2 print:gap-1">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E3EFE8] px-2.5 py-0.5 text-sm font-semibold text-[#005A2B] print:px-2 print:text-xs">
            <Sprout className="h-3.5 w-3.5 shrink-0 print:h-3 print:w-3" strokeWidth={2} />
            {row.nombre_planta}
          </span>
          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold print:px-2 print:text-[10px] ${badge.className}`}>
            <BadgeIcon className="h-3 w-3 shrink-0" strokeWidth={2.2} aria-hidden="true" />
            {badge.label}
          </span>
          {row.forzadoPorAlertaCritica && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#FDF7F7] px-2.5 py-0.5 text-[11px] font-semibold text-[#9E2A2B] print:px-2 print:text-[10px]">
              <AlertTriangle className="h-3 w-3" />
              Alerta crítica activa
            </span>
          )}
          {row.sinInstalacion && (
            <span className="inline-flex rounded-full bg-[#EBEEEC] px-2.5 py-0.5 text-[11px] font-medium text-[#4B5852] print:px-2 print:text-[10px]">
              Sin instalación asignada
            </span>
          )}
        </div>

        <p className="text-xs font-medium text-[#3F4D46] tabular-nums print:text-[11px]">
          {row.instalacionNombre} · {row.estado}
          {row.diasDesdeSiembra !== null ? ` · Día ${row.diasDesdeSiembra}` : ''}
        </p>

        {(row.semaforo === 'rojo' || row.semaforo === 'ambar') && row.diagnosticoAccion && (
          <p
            className={`mt-1 inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-semibold print:px-2 print:py-0.5 print:text-[10px] ${
              row.semaforo === 'rojo'
                ? 'bg-[#FAD5CE]/70 text-[#5C1D16]'
                : 'bg-[#F3E5D8]/80 text-[#5C3419]'
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 print:h-3 print:w-3" />
            <span>{row.diagnosticoAccion}</span>
          </p>
        )}
      </div>

      <div className="grid grid-cols-3 gap-3 sm:text-right print:gap-2">
        <div>
          <p className="text-[11px] font-medium text-slate-500 print:text-[10px]">% En rango</p>
          <p className="text-sm font-bold text-slate-900 tabular-nums print:text-xs">
            {row.porcentajeEnRango !== null ? `${row.porcentajeEnRango}%` : '—'}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-medium text-slate-500 print:text-[10px]">DPV óptimo</p>
          <p className="text-sm font-bold text-slate-900 tabular-nums print:text-xs">
            {row.dpvOptimoPct !== null ? `${row.dpvOptimoPct}%` : 'Sin datos de DPV'}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-medium text-slate-500 print:text-[10px]">Críticas activas</p>
          <p
            className={`text-sm font-bold tabular-nums print:text-xs ${
              row.alertasCriticasActivas > 0 ? 'text-[#9E2A2B]' : 'text-[#1B432C]'
            }`}
          >
            {row.alertasCriticasActivas}
          </p>
        </div>
      </div>
    </div>
  );
}

export default function ReportExecutiveSummary({
  summaryLines,
  deltas,
  resolutionKpi,
  trafficLight,
  reliability,
}: ReportExecutiveSummaryProps) {
  const linkedCrops = trafficLight.filter((c) => !c.sinInstalacion);
  const unlinkedCrops = trafficLight.filter((c) => c.sinInstalacion);

  return (
    <div className="space-y-5">
      {/* Bloque A — Conclusiones ejecutivas automáticas */}
      <div className="print-break-inside-avoid rounded-3xl bg-[#E2EFE6]/70 p-5">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#1B432C]" strokeWidth={2} />
          <h3 className="text-sm font-bold text-[#1B432C]">
            Resumen Ejecutivo del Período
          </h3>
        </div>
        <ul className="mt-2.5 space-y-1.5 text-sm font-medium text-[#1B432C]">
          {summaryLines.map((line, idx) => (
            <li key={idx} className="leading-relaxed">
              • {line}
            </li>
          ))}
        </ul>
      </div>

      {/* Bloque B — Tarjetas KPI Ejecutivas con Delta vs. período anterior */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5 print:grid-cols-3">
        {deltas.map((metric) => {
          const badgeStyle = getTrendBadgeStyle(metric.trend);
          const deltaLabel = formatDeltaText(metric);
          return (
            <div
              key={metric.key}
              className="print-break-inside-avoid rounded-3xl bg-white p-5 shadow-[0_2px_12px_rgba(15,23,42,0.03)]"
            >
              <p className="text-xs font-semibold text-slate-500">{metric.label}</p>
              <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                {formatMetricValue(metric)}
              </p>

              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${badgeStyle}`}
                >
                  {metric.trend === 'improved' && <TrendingUp className="h-3 w-3" />}
                  {metric.trend === 'worsened' && <TrendingDown className="h-3 w-3" />}
                  {deltaLabel}
                </span>
              </div>

              <p className="mt-2 text-[11px] font-medium text-slate-500 tabular-nums">
                Cobertura: n = {metric.currentCount} actual · n = {metric.previousCount} previo
              </p>
            </div>
          );
        })}

        {/* KPI Ejecutivo consolidado: Tasa de resolución de alertas */}
        <div className="print-break-inside-avoid rounded-3xl bg-white p-5 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
          <p className="text-xs font-semibold text-slate-500">Tasa de Resolución</p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {resolutionKpi.currentTotal === 0
              ? 'Sin alertas'
              : `${resolutionKpi.currentRate}%`}
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {resolutionKpi.deltaPp === null ? (
              <span className="inline-flex items-center rounded-full bg-[#F4F6F5] px-2.5 py-0.5 text-xs font-semibold text-slate-600 tabular-nums">
                Sin datos previos
              </span>
            ) : (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${
                  resolutionKpi.deltaPp > 0
                    ? 'bg-[#E2EFE6] text-[#1B432C]'
                    : resolutionKpi.deltaPp < 0
                      ? 'bg-[#FAD5CE] text-[#5C1D16]'
                      : 'bg-[#F4F6F5] text-slate-600'
                }`}
              >
                {resolutionKpi.deltaPp > 0 && <TrendingUp className="h-3 w-3" />}
                {resolutionKpi.deltaPp < 0 && <TrendingDown className="h-3 w-3" />}
                {resolutionKpi.deltaPp > 0 ? '+' : ''}
                {resolutionKpi.deltaPp} pp vs. período anterior
              </span>
            )}
          </div>

          <p className="mt-2 text-[11px] font-medium text-slate-500 tabular-nums">
            {resolutionKpi.currentResolved}/{resolutionKpi.currentTotal} resueltas · n ={' '}
            {resolutionKpi.previousTotal} previo
          </p>
        </div>
      </div>

      {/* Bloque D — Confiabilidad de Datos (cierra Página 1 en impresión) */}
      <div className="print-break-inside-avoid rounded-3xl bg-white p-5 shadow-[0_2px_12px_rgba(15,23,42,0.03)] print:break-after-page">
        <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-[#00753A]" strokeWidth={1.75} />
            <h3 className="text-sm font-semibold text-slate-900">
              Confiabilidad de Datos del Período
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="rounded-full bg-[#E2EFE6] px-3 py-1 font-semibold text-[#1B432C] tabular-nums">
              En línea: {reliability.enLineaPct !== null ? `${reliability.enLineaPct}%` : '—'}
            </span>
            <span className="rounded-full bg-[#F3E5D8] px-3 py-1 font-semibold text-[#5C3419] tabular-nums">
              Sincronizado Offline:{' '}
              {reliability.offlinePct !== null ? `${reliability.offlinePct}%` : '—'}
            </span>
            <span
              className={`rounded-full px-3 py-1 font-semibold tabular-nums ${
                reliability.posiblesFallasSensor > 0
                  ? 'bg-[#FAD5CE] text-[#5C1D16]'
                  : 'bg-[#F4F6F5] text-slate-700'
              }`}
            >
              Posibles fallas de sensor: {reliability.posiblesFallasSensor}
            </span>
            <span className="rounded-full bg-[#F4F6F5] px-3 py-1 font-semibold text-slate-700 tabular-nums">
              Sin reporte en período: {reliability.instalacionesSinReportar.length}
            </span>
          </div>
        </div>

        <p className="mt-2 text-[11px] text-slate-500">
          Las lecturas físicamente imposibles se excluyen de mínimos, máximos, promedios, percentiles y % En rango para evitar sesgos estadísticos.
          {reliability.instalacionesSinReportar.length > 0 && (
            <>
              {' '}
              Instalaciones sin reporte:{' '}
              {reliability.instalacionesSinReportar
                .map((i) => `${i.nombre} (${i.id_sistema})`)
                .join(', ')}
              .
            </>
          )}
        </p>
      </div>

      {/* Bloque C — Semáforo por Cultivo */}
      <div className="rounded-3xl bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)] print:p-4">
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#00753A]" strokeWidth={1.75} />
            <h3 className="text-base font-semibold text-slate-900">
              Semáforo Operativo por Cultivo ({trafficLight.length})
            </h3>
          </div>
          <p className="text-xs font-medium text-slate-500 tabular-nums print:text-[10px]">
            ≥ 90% Óptimo · 70–89.9% Atención · &lt; 70% o Crítica activa: Riesgo
          </p>
        </div>

        {trafficLight.length === 0 ? (
          <p className="mt-4 rounded-2xl bg-[#F4F6F5] px-4 py-6 text-center text-sm text-slate-600">
            No hay cultivos registrados en el alcance seleccionado.
          </p>
        ) : (
          <div className="mt-4 space-y-2.5 print:mt-3 print:grid print:grid-cols-2 print:gap-2 print:space-y-0">
            {linkedCrops.map((row) => (
              <CropTrafficRowCard key={row.id_cultivo} row={row} />
            ))}

            {unlinkedCrops.length > 0 && (
              <div className="mt-3 space-y-2 pt-2 print:col-span-2 print:mt-1 print:grid print:grid-cols-2 print:gap-2 print:space-y-0">
                <p className="text-xs font-semibold tracking-wider text-slate-500 uppercase print:col-span-2">
                  Cultivos sin instalación asignada ({unlinkedCrops.length})
                </p>
                {unlinkedCrops.map((row) => (
                  <CropTrafficRowCard key={row.id_cultivo} row={row} />
                ))}
              </div>
            )}
          </div>
        )}

        <p className="mt-3 text-[11px] text-slate-500 print:text-[10px]">
          Nota: El DPV histórico se estima con temperatura del aire y humedad relativa emparejadas en ventana de 5 min; el % En rango se evalúa contra los umbrales vigentes de cada sensor.
        </p>
      </div>
    </div>
  );
}
