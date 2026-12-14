import { useState } from 'react';
import { Activity, AlertCircle, Check, ChevronDown, ChevronUp } from 'lucide-react';
import {
  UNIDAD_POR_VARIABLE,
  type Alerta,
  type Cultivo,
  type Instalacion,
  type Sensor,
  type TipoVariable,
} from '../types/domain';
import { diagnoseAlert } from '../utils/alertDiagnostics';
import { MAX_GROUP_RESOLVE, type AlertGroupItem } from '../utils/alertGrouping';
import { formatVariableLabel } from '../utils/formatters';
import ActiveAlertRow from './ActiveAlertRow';

export interface AlertGroupProps {
  group: AlertGroupItem;
  instalacion?: Instalacion;
  cultivo?: Cultivo;
  sensor?: Sensor;
  variant: 'table' | 'card';
  formatTimestamp: (isoString: string) => { relative: string; exact: string };
  canResolve: boolean;
  onResolveSingle: (alerta: Alerta) => void;
  onResolveGroup: (alerts: Alerta[]) => void;
  onViewTrend: (
    alerta: Alerta,
    firstTimestamp?: string,
    lastTimestamp?: string,
  ) => void;
}

function formatUnit(unidad: string): string {
  return unidad.replace(/Lmin/gi, 'L/min').replace(/\bhoras?\b/gi, 'h');
}

function formatEpisodeDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return '< 1 min';
  const totalMinutes = Math.floor(durationMs / 60_000);
  if (totalMinutes < 1) return '< 1 min';
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${minutes}m`;
}

function formatCompactTimeRange(firstIso: string, lastIso: string): string {
  const formatPart = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleTimeString('es-CL', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  };
  return `${formatPart(firstIso)} – ${formatPart(lastIso)}`;
}

function computeDaysSinceSowing(fechaSiembra?: string): number | null {
  if (!fechaSiembra) return null;
  const parsed = Date.parse(fechaSiembra);
  if (Number.isNaN(parsed)) return null;
  const diffDays = Math.floor((Date.now() - parsed) / 86_400_000);
  return diffDays >= 0 ? diffDays : null;
}

export default function AlertGroup({
  group,
  instalacion,
  cultivo,
  sensor,
  variant,
  formatTimestamp,
  canResolve,
  onResolveSingle,
  onResolveGroup,
  onViewTrend,
}: AlertGroupProps) {
  const [expanded, setExpanded] = useState(false);

  if (group.alerts.length === 1) {
    const single = group.alerts[0];
    const ts = formatTimestamp(single.timestamp);
    return (
      <ActiveAlertRow
        alerta={single}
        instalacion={instalacion}
        cultivo={cultivo}
        sensor={sensor}
        variant={variant}
        timestampRelative={ts.relative}
        timestampExact={ts.exact}
        canResolve={canResolve}
        onResolve={onResolveSingle}
        onViewTrend={onViewTrend}
      />
    );
  }

  const peak = group.peakAlert;
  const diasDesdeSiembra = computeDaysSinceSowing(cultivo?.fecha_siembra);
  const rawUnit =
    sensor?.unidad ??
    UNIDAD_POR_VARIABLE[peak.tipo_variable as TipoVariable] ??
    '';
  const unitLabel = formatUnit(rawUnit);

  const diagnostic = diagnoseAlert({
    tipo_variable: peak.tipo_variable,
    valor: peak.valor_registrado,
    umbral_min: sensor?.umbral_min,
    umbral_max: sensor?.umbral_max,
    nivel: peak.nivel,
    nombrePlanta: cultivo?.nombre_planta ?? null,
    diasDesdeSiembra,
  });

  const instalacionText = instalacion
    ? `${instalacion.nombre} · ${group.id_sistema}`
    : `Instalación no encontrada (${group.id_sistema})`;

  const cultivoText = cultivo
    ? `${cultivo.nombre_planta} · ${cultivo.estado}${
        diasDesdeSiembra !== null ? ` · Día ${diasDesdeSiembra}` : ''
      }`
    : 'Sin cultivo vinculado';

  const thresholdLabel = sensor
    ? `Rango ${sensor.umbral_min}–${sensor.umbral_max}${unitLabel ? ` ${unitLabel}` : ''}`
    : formatUnit(peak.umbral_superado);

  const deviationBadge =
    diagnostic.desviacionPorcentajeUmbral !== null
      ? `${diagnostic.desviacionPorcentajeUmbral > 0 ? '+' : ''}${diagnostic.desviacionPorcentajeUmbral}%`
      : null;

  const resolvableSlice = group.alerts.slice(0, MAX_GROUP_RESOLVE);
  const resolvableCount = resolvableSlice.length;
  const durationLabel = formatEpisodeDuration(group.durationMs);
  const timeRangeLabel = formatCompactTimeRange(
    group.firstTimestamp,
    group.lastTimestamp,
  );
  const latestTs = formatTimestamp(group.lastTimestamp);

  const severityBadgeClass =
    group.severity === 'Crítica'
      ? 'bg-[#FAD5CE] text-[#5C1D16]'
      : 'bg-[#F3E5D8] text-[#5C3419]';

  const summaryActions = (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <button
        type="button"
        onClick={() => onViewTrend(peak, group.firstTimestamp, group.lastTimestamp)}
        className="inline-flex min-h-9 items-center justify-center gap-1 whitespace-nowrap rounded-full bg-[#E2EFE6] px-3 py-1.5 text-xs font-semibold text-[#1B432C] transition-colors duration-200 hover:bg-[#00753A] hover:text-white"
      >
        <Activity className="h-3.5 w-3.5" />
        Ver tendencia
      </button>

      {canResolve ? (
        <button
          type="button"
          onClick={() => onResolveGroup(resolvableSlice)}
          className="inline-flex min-h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-[#00753A] shadow-2xs transition-colors duration-200 hover:bg-[#00753A] hover:text-white"
        >
          <Check className="h-3.5 w-3.5" />
          Resolver grupo ({resolvableCount})
        </button>
      ) : (
        <span className="inline-flex rounded-full bg-[#F4F6F5] px-3 py-1 text-xs font-medium text-slate-500">
          Atención por encargado
        </span>
      )}
    </div>
  );

  if (variant === 'card') {
    return (
      <article className="rounded-2xl bg-white p-4 shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${severityBadgeClass}`}
            >
              {group.severity}
            </span>
            <span className="inline-flex items-center rounded-full bg-[#F4F6F5] px-2.5 py-0.5 text-xs font-semibold text-slate-800 tabular-nums">
              ×{group.count} eventos
            </span>
            {diagnostic.posibleFallaSensor && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#F3E5D8] px-2.5 py-0.5 text-[11px] font-semibold text-[#5C3419]">
                <AlertCircle className="h-3 w-3" />
                Verificar sensor
              </span>
            )}
          </div>
          <div className="text-right" title={`${group.firstTimestamp} → ${group.lastTimestamp}`}>
            <p className="text-xs font-semibold text-slate-800 tabular-nums">
              {timeRangeLabel}
            </p>
            <p className="text-[11px] text-slate-500 tabular-nums">
              Duración: {durationLabel} · {latestTs.relative}
            </p>
          </div>
        </div>

        <div className="mt-3 space-y-1">
          <p className="text-sm font-semibold text-slate-900 tabular-nums">
            {instalacionText}
          </p>
          <p className="text-xs font-medium text-slate-600 tabular-nums">
            {cultivoText}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            <span className="font-semibold text-slate-700">{group.id_sensor}</span> ·{' '}
            {formatVariableLabel(group.tipo_variable)}
          </p>
        </div>

        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-[#F4F6F5] px-3 py-2.5">
          <div>
            <p className="text-[11px] font-medium text-slate-500">Valor pico del episodio</p>
            <p className="text-base font-bold text-slate-900 tabular-nums">
              {peak.valor_registrado}{' '}
              <span className="text-xs font-semibold text-slate-500">{unitLabel}</span>
            </p>
            <p className="text-[11px] text-slate-500 tabular-nums">{thresholdLabel}</p>
          </div>
          {deviationBadge && (
            <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-700 tabular-nums">
              {deviationBadge}
            </span>
          )}
        </div>

        <div className="mt-3 space-y-1.5">
          <p className="text-xs font-semibold text-slate-800 tabular-nums">
            {diagnostic.resumenDesvio}
          </p>
          <p className="text-xs text-slate-600">
            {diagnostic.posiblesCausas[0] ?? formatVariableLabel(peak.mensaje)}
          </p>
          <p className="text-xs font-medium text-[#1B432C]">{diagnostic.accionSugerida}</p>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-full bg-[#F4F6F5] px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200/70"
          >
            {expanded ? 'Ocultar eventos' : `Ver ${group.count} eventos`}
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          {summaryActions}
        </div>

        {expanded && (
          <div className="mt-3 space-y-2 rounded-2xl bg-[#FDF7F7] p-2.5">
            {group.alerts.map((alerta) => {
              const ts = formatTimestamp(alerta.timestamp);
              return (
                <ActiveAlertRow
                  key={alerta.id}
                  alerta={alerta}
                  instalacion={instalacion}
                  cultivo={cultivo}
                  sensor={sensor}
                  variant="card"
                  timestampRelative={ts.relative}
                  timestampExact={ts.exact}
                  canResolve={canResolve}
                  onResolve={onResolveSingle}
                />
              );
            })}
          </div>
        )}
      </article>
    );
  }

  return (
    <>
      <tr className="align-top bg-[#FAF0F0]/45 transition-colors hover:bg-[#FAF0F0]/90">
        <td className="whitespace-nowrap px-3 py-3.5">
          <div className="flex flex-col items-start gap-1">
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${severityBadgeClass}`}
            >
              {group.severity}
            </span>
            <span className="inline-flex items-center rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-800 tabular-nums">
              ×{group.count} eventos
            </span>
            {diagnostic.posibleFallaSensor && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#F3E5D8] px-2 py-0.5 text-[11px] font-semibold text-[#5C3419]">
                <AlertCircle className="h-3 w-3" />
                Verificar sensor
              </span>
            )}
          </div>
        </td>

        <td className="px-3 py-3.5">
          <p className="text-sm font-semibold text-slate-900 tabular-nums">
            {instalacionText}
          </p>
          <p className="mt-0.5 text-xs font-medium text-slate-600 tabular-nums">
            {cultivoText}
          </p>
        </td>

        <td className="whitespace-nowrap px-3 py-3.5 text-slate-700">
          <span className="font-sans font-semibold text-slate-800 tabular-nums">
            {group.id_sensor}
          </span>{' '}
          · {formatVariableLabel(group.tipo_variable)}
        </td>

        <td className="whitespace-nowrap px-3 py-3.5">
          <p className="text-[11px] font-medium text-slate-500">Pico episodio</p>
          <div className="flex items-baseline gap-1.5">
            <p className="font-bold text-slate-900 tabular-nums">
              {peak.valor_registrado} {unitLabel}
            </p>
            {deviationBadge && (
              <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 tabular-nums">
                {deviationBadge}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-500 tabular-nums">{thresholdLabel}</p>
        </td>

        <td className="max-w-sm px-3 py-3.5 text-xs">
          <p className="font-semibold text-slate-800 tabular-nums">
            {diagnostic.resumenDesvio}
          </p>
          <p className="mt-0.5 text-slate-600">
            {diagnostic.posiblesCausas[0] ?? formatVariableLabel(peak.mensaje)}
          </p>
          <p className="mt-1 font-medium text-[#1B432C]">{diagnostic.accionSugerida}</p>
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow-2xs hover:bg-slate-100"
          >
            {expanded ? 'Ocultar eventos' : `Desplegar ${group.count} eventos`}
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        </td>

        <td
          title={`${group.firstTimestamp} → ${group.lastTimestamp}`}
          className="whitespace-nowrap px-3 py-3.5"
        >
          <p className="text-sm font-semibold text-slate-800 tabular-nums">
            {timeRangeLabel}
          </p>
          <p className="mt-0.5 text-xs font-medium text-slate-600 tabular-nums">
            Duración: {durationLabel}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">{latestTs.relative}</p>
        </td>

        <td className="whitespace-nowrap px-3 py-3.5 text-right">{summaryActions}</td>
      </tr>

      {expanded &&
        group.alerts.map((alerta) => {
          const ts = formatTimestamp(alerta.timestamp);
          return (
            <ActiveAlertRow
              key={alerta.id}
              alerta={alerta}
              instalacion={instalacion}
              cultivo={cultivo}
              sensor={sensor}
              variant="table"
              timestampRelative={ts.relative}
              timestampExact={ts.exact}
              canResolve={canResolve}
              onResolve={onResolveSingle}
            />
          );
        })}
    </>
  );
}
