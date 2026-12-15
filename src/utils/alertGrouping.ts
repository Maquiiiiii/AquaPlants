import type { Alerta, NivelAlerta, Sensor } from '../types/domain';
import { diagnoseAlert, type AlertDirection } from './alertDiagnostics.ts';

export const DEFAULT_EPISODE_MAX_GAP_MS = 6 * 60 * 60 * 1000;
export const MAX_GROUP_RESOLVE = 50;

export interface AlertGroupItem {
  key: string;
  id_sistema: string;
  id_sensor: string;
  tipo_variable: string;
  direccion: AlertDirection;
  alerts: Alerta[];
  count: number;
  peakAlert: Alerta;
  firstTimestamp: string;
  lastTimestamp: string;
  durationMs: number;
  severity: NivelAlerta;
}

export interface GroupActiveAlertsOptions {
  maxGapMs?: number;
}

function parseTimestampMs(timestamp: string): number {
  const parsed = Date.parse(timestamp);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function selectPeakAlert(alerts: Alerta[], direccion: AlertDirection): Alerta {
  if (alerts.length === 1) return alerts[0];

  if (direccion === 'bajo') {
    return alerts.reduce((best, curr) =>
      curr.valor_registrado < best.valor_registrado ? curr : best,
    );
  }

  if (direccion === 'alto') {
    return alerts.reduce((best, curr) =>
      curr.valor_registrado > best.valor_registrado ? curr : best,
    );
  }

  // En dirección indeterminada o en rango, priorizar la alerta más reciente
  return alerts[alerts.length - 1];
}

function resolveGroupSeverity(alerts: Alerta[]): NivelAlerta {
  return alerts.some((a) => a.nivel === 'Crítica') ? 'Crítica' : 'Advertencia';
}

export function groupActiveAlerts(
  alerts: Alerta[],
  sensorsById: Map<string, Sensor>,
  options?: GroupActiveAlertsOptions,
): AlertGroupItem[] {
  if (alerts.length === 0) return [];

  const maxGapMs =
    typeof options?.maxGapMs === 'number' && options.maxGapMs >= 0
      ? options.maxGapMs
      : DEFAULT_EPISODE_MAX_GAP_MS;

  interface EnrichedEntry {
    alerta: Alerta;
    tsMs: number;
    direccion: AlertDirection;
  }

  const buckets = new Map<string, EnrichedEntry[]>();

  for (const alerta of alerts) {
    const sensor = sensorsById.get(alerta.id_sensor);
    const diag = diagnoseAlert({
      tipo_variable: alerta.tipo_variable,
      valor: alerta.valor_registrado,
      umbral_min: sensor?.umbral_min,
      umbral_max: sensor?.umbral_max,
      nivel: alerta.nivel,
    });

    const bucketKey = `${alerta.id_sistema}::${alerta.id_sensor}::${alerta.tipo_variable}::${diag.direccion}`;
    const entry: EnrichedEntry = {
      alerta,
      tsMs: parseTimestampMs(alerta.timestamp),
      direccion: diag.direccion,
    };

    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.push(entry);
    } else {
      buckets.set(bucketKey, [entry]);
    }
  }

  const groups: AlertGroupItem[] = [];

  for (const [bucketKey, entries] of buckets.entries()) {
    const sorted = [...entries].sort((a, b) => a.tsMs - b.tsMs);

    let episodeStart = 0;
    for (let i = 1; i <= sorted.length; i += 1) {
      const isEnd = i === sorted.length;
      const gapExceeded =
        !isEnd && sorted[i].tsMs - sorted[i - 1].tsMs > maxGapMs;

      if (isEnd || gapExceeded) {
        const slice = sorted.slice(episodeStart, i);
        const episodeAlerts = slice.map((item) => item.alerta);
        const firstEntry = slice[0];
        const lastEntry = slice[slice.length - 1];
        const direccion = firstEntry.direccion;
        const firstAlert = firstEntry.alerta;

        groups.push({
          key: `${bucketKey}::${firstEntry.tsMs}::${firstAlert.id}`,
          id_sistema: firstAlert.id_sistema,
          id_sensor: firstAlert.id_sensor,
          tipo_variable: firstAlert.tipo_variable,
          direccion,
          alerts: episodeAlerts,
          count: episodeAlerts.length,
          peakAlert: selectPeakAlert(episodeAlerts, direccion),
          firstTimestamp: firstAlert.timestamp,
          lastTimestamp: lastEntry.alerta.timestamp,
          durationMs: Math.max(0, lastEntry.tsMs - firstEntry.tsMs),
          severity: resolveGroupSeverity(episodeAlerts),
        });

        episodeStart = i;
      }
    }
  }

  // Ordenar episodios de más reciente a más antiguo
  return groups.sort(
    (a, b) =>
      parseTimestampMs(b.lastTimestamp) - parseTimestampMs(a.lastTimestamp),
  );
}
