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
import { formatVariableLabel } from '../utils/formatters';

export interface ActiveAlertRowProps {
  alerta: Alerta;
  instalacion?: Instalacion;
  cultivo?: Cultivo;
  sensor?: Sensor;
  variant: 'table' | 'card';
  timestampRelative: string;
  timestampExact: string;
  canResolve: boolean;
  onResolve: (alerta: Alerta) => void;
  onViewTrend?: (
    alerta: Alerta,
    firstTimestamp?: string,
    lastTimestamp?: string,
  ) => void;
}

function formatUnit(unidad: string): string {
  return unidad.replace(/Lmin/gi, 'L/min').replace(/\bhoras?\b/gi, 'h');
}

function computeDaysSinceSowing(fechaSiembra?: string): number | null {
  if (!fechaSiembra) return null;
  const parsed = Date.parse(fechaSiembra);
  if (Number.isNaN(parsed)) return null;
  const diffDays = Math.floor((Date.now() - parsed) / 86_400_000);
  return diffDays >= 0 ? diffDays : null;
}

export default function ActiveAlertRow({
  alerta,
  instalacion,
  cultivo,
  sensor,
  variant,
  timestampRelative,
  timestampExact,
  canResolve,
  onResolve,
  onViewTrend,
}: ActiveAlertRowProps) {
  const [showImpact, setShowImpact] = useState(false);

  const diasDesdeSiembra = computeDaysSinceSowing(cultivo?.fecha_siembra);
  const rawUnit =
    sensor?.unidad ??
    UNIDAD_POR_VARIABLE[alerta.tipo_variable as TipoVariable] ??
    '';
  const unitLabel = formatUnit(rawUnit);

  const diagnostic = diagnoseAlert({
    tipo_variable: alerta.tipo_variable,
    valor: alerta.valor_registrado,
    umbral_min: sensor?.umbral_min,
    umbral_max: sensor?.umbral_max,
    nivel: alerta.nivel,
    nombrePlanta: cultivo?.nombre_planta ?? null,
    diasDesdeSiembra,
  });

  const isOrphanSensor = !sensor;
  const thresholdLabel = sensor
    ? `Rango ${sensor.umbral_min}–${sensor.umbral_max}${unitLabel ? ` ${unitLabel}` : ''}`
    : formatUnit(alerta.umbral_superado);

  const deviationBadge =
    diagnostic.desviacionPorcentajeUmbral !== null
      ? `${diagnostic.desviacionPorcentajeUmbral > 0 ? '+' : ''}${diagnostic.desviacionPorcentajeUmbral}%`
      : null;

  const summaryText =
    isOrphanSensor && !diagnostic.posibleFallaSensor && diagnostic.direccion === 'indeterminado'
      ? formatVariableLabel(alerta.mensaje)
      : diagnostic.resumenDesvio;

  const hypothesisText =
    isOrphanSensor && !diagnostic.posibleFallaSensor && diagnostic.direccion === 'indeterminado'
      ? 'Sensor no encontrado en catálogo; usando umbral registrado en la alerta.'
      : (diagnostic.posiblesCausas[0] ?? formatVariableLabel(alerta.mensaje));

  const instalacionText = instalacion
    ? `${instalacion.nombre} · ${alerta.id_sistema}`
    : `Instalación no encontrada (${alerta.id_sistema})`;

  const cultivoText = cultivo
    ? `${cultivo.nombre_planta} · ${cultivo.estado}${
        diasDesdeSiembra !== null ? ` · Día ${diasDesdeSiembra}` : ''
      }`
    : 'Sin cultivo vinculado';

  const severityBadgeClass =
    alerta.nivel === 'Crítica'
      ? 'bg-[#FAD5CE] text-[#5C1D16]'
      : 'bg-[#F3E5D8] text-[#5C3419]';

  const actionControls = (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {onViewTrend && (
        <button
          type="button"
          onClick={() => onViewTrend(alerta)}
          className="inline-flex min-h-9 items-center justify-center gap-1 whitespace-nowrap rounded-full bg-[#E2EFE6] px-3 py-1.5 text-xs font-semibold text-[#1B432C] transition-colors duration-200 hover:bg-[#00753A] hover:text-white"
        >
          <Activity className="h-3.5 w-3.5" />
          Ver tendencia
        </button>
      )}
      {canResolve ? (
        <button
          type="button"
          onClick={() => onResolve(alerta)}
          className="inline-flex min-h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-[#00753A] shadow-2xs transition-colors duration-200 hover:bg-[#00753A] hover:text-white"
        >
          <Check className="h-3.5 w-3.5" />
          Resolver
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
              {alerta.nivel}
            </span>
            {diagnostic.posibleFallaSensor && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#F3E5D8] px-2.5 py-0.5 text-[11px] font-semibold text-[#5C3419]">
                <AlertCircle className="h-3 w-3" />
                Verificar sensor
              </span>
            )}
          </div>
          <div className="text-right" title={alerta.timestamp}>
            <p className="text-xs font-semibold text-slate-800">{timestampRelative}</p>
            <p className="text-[11px] text-slate-500 tabular-nums">{timestampExact}</p>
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
            <span className="font-semibold text-slate-700">{alerta.id_sensor}</span> ·{' '}
            {formatVariableLabel(alerta.tipo_variable)}
          </p>
        </div>

        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-[#F4F6F5] px-3 py-2.5">
          <div>
            <p className="text-base font-bold text-slate-900 tabular-nums">
              {alerta.valor_registrado}{' '}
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
            {summaryText}
          </p>
          <p className="text-xs text-slate-600">{hypothesisText}</p>
          <p className="text-xs font-medium text-[#1B432C]">{diagnostic.accionSugerida}</p>

          <button
            type="button"
            aria-expanded={showImpact}
            onClick={() => setShowImpact((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#00753A] hover:underline"
          >
            {showImpact ? 'Ocultar impacto' : 'Ver impacto en cultivo'}
            {showImpact ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>

          {showImpact && (
            <p className="rounded-xl bg-[#F4F6F5] px-3 py-2 text-xs text-slate-700">
              {diagnostic.impactoCultivo}
            </p>
          )}
        </div>

        <div className="mt-3 flex justify-end">{actionControls}</div>
      </article>
    );
  }

  return (
    <tr className="align-top transition-colors hover:bg-[#FAF0F0]/80">
      <td className="whitespace-nowrap px-3 py-3.5">
        <div className="flex flex-col items-start gap-1">
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${severityBadgeClass}`}
          >
            {alerta.nivel}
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
          {alerta.id_sensor}
        </span>{' '}
        · {formatVariableLabel(alerta.tipo_variable)}
      </td>

      <td className="whitespace-nowrap px-3 py-3.5">
        <div className="flex items-baseline gap-1.5">
          <p className="font-bold text-slate-900 tabular-nums">
            {alerta.valor_registrado} {unitLabel}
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
        <p className="font-semibold text-slate-800 tabular-nums">{summaryText}</p>
        <p className="mt-0.5 text-slate-600">{hypothesisText}</p>
        <p className="mt-1 font-medium text-[#1B432C]">{diagnostic.accionSugerida}</p>
        <button
          type="button"
          aria-expanded={showImpact}
          onClick={() => setShowImpact((prev) => !prev)}
          className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#00753A] hover:underline"
        >
          {showImpact ? 'Ocultar impacto' : 'Ver impacto'}
          {showImpact ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </button>
        {showImpact && (
          <p className="mt-1.5 rounded-xl bg-white/90 px-2.5 py-1.5 text-[11px] text-slate-700">
            {diagnostic.impactoCultivo}
          </p>
        )}
      </td>

      <td title={alerta.timestamp} className="whitespace-nowrap px-3 py-3.5">
        <p className="text-sm font-semibold text-slate-800">{timestampRelative}</p>
        <p className="mt-0.5 text-xs text-slate-500 tabular-nums">{timestampExact}</p>
      </td>

      <td className="whitespace-nowrap px-3 py-3.5 text-right">{actionControls}</td>
    </tr>
  );
}
