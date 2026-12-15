import { CROP_CATALOG, type CropCatalogItem } from '../data/cropCatalog.ts';
import {
  TIPOS_VARIABLE,
  type Alerta,
  type Cultivo,
  type Instalacion,
  type Medicion,
  type Sensor,
  type TipoVariable,
} from '../types/domain.ts';
import { isPhysicalSensorFailure } from './alertDiagnostics.ts';
import {
  calculateMttrStats,
  calculateVpd,
  type DateRangeBounds,
} from './analytics.ts';

export const VPD_PAIRING_WINDOW_MS = 300_000;
export const FROZEN_RUN_THRESHOLD = 6;
export const MIN_DELTA_SAMPLE = 5;
export const DEFAULT_OPTIMAL_VPD_RANGE = { min: 0.8, max: 1.2 } as const;

export interface SensorAnomaliesSummary {
  physicalFailureIds: Set<string>;
  frozenReadingIds: Set<string>;
  frozenSensorIds: Set<string>;
  physicalFailureCount: number;
  frozenReadingsCount: number;
  posiblesFallasSensor: number;
}

export interface RobustVariableStats {
  tipo_variable: TipoVariable;
  unidad: string;
  lecturasValidas: number;
  posiblesFallasSensor: number;
  min: number | null;
  promedio: number | null;
  max: number | null;
  p50: number | null;
  p95: number | null;
  porcentajeEnRango: number | null;
}

export interface SystemHistoricalVpdSummary {
  id_sistema: string;
  paresValidos: number;
  dpvPromedioKpa: number;
  dpvOptimoPct: number;
  rangoOptimo: { min: number; max: number };
}

export interface HistoricalVpdSummary {
  bySystem: Map<string, SystemHistoricalVpdSummary>;
  globalDpvOptimoPct: number | null;
  totalParesValidos: number;
}

export type DeltaTrend = 'improved' | 'worsened' | 'neutral' | 'insufficient_data';

export interface PeriodDeltaMetric {
  key: 'sla_cumplimiento' | 'alertas_criticas' | 'mttr_promedio' | 'fallas_sensor';
  label: string;
  currentValue: number | null;
  previousValue: number | null;
  delta: number | null;
  deltaPct: number | null;
  currentCount: number;
  previousCount: number;
  higherIsBetter: boolean;
  status: 'ok' | 'insufficient_data';
  trend: DeltaTrend;
}

export type CropTrafficLightColor = 'verde' | 'ambar' | 'rojo';

export interface CropTrafficLightRow {
  id_cultivo: string;
  id_sistema: string;
  nombre_planta: string;
  estado: Cultivo['estado'];
  diasDesdeSiembra: number | null;
  instalacionNombre: string;
  sinInstalacion: boolean;
  lecturasValidas: number;
  porcentajeEnRango: number | null;
  dpvOptimoPct: number | null;
  alertasCriticasActivas: number;
  semaforo: CropTrafficLightColor;
  forzadoPorAlertaCritica: boolean;
  diagnosticoAccion?: string;
}

export interface DataReliabilitySummary {
  totalLecturas: number;
  enLineaPct: number | null;
  offlinePct: number | null;
  posiblesFallasSensor: number;
  sensoresCongelados: string[];
  instalacionesSinReportar: Array<{ id_sistema: string; nombre: string }>;
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function round1(value: number): number {
  return Number(value.toFixed(1));
}

function computeLinearQuantile(sortedAsc: readonly number[], q: number): number | null {
  if (sortedAsc.length === 0) return null;
  if (sortedAsc.length === 1) return round2(sortedAsc[0]);
  const pos = (sortedAsc.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return round2(sortedAsc[lo]);
  const interp = sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (pos - lo);
  return round2(interp);
}

/**
 * Detecta lecturas físicamente imposibles y sensores con valor congelado (>= 6 lecturas
 * consecutivas idénticas, excluyendo fotoperiodo).
 */
export function detectSensorAnomalies(
  mediciones: readonly Medicion[],
): SensorAnomaliesSummary {
  const physicalFailureIds = new Set<string>();
  const frozenReadingIds = new Set<string>();
  const frozenSensorIds = new Set<string>();

  const bySensor = new Map<string, Array<{ m: Medicion; tsMs: number }>>();

  for (const m of mediciones) {
    if (isPhysicalSensorFailure(m.tipo_variable, m.valor)) {
      physicalFailureIds.add(m.id);
      continue;
    }
    const tsMs = Date.parse(m.timestamp);
    if (Number.isNaN(tsMs)) continue;
    const list = bySensor.get(m.id_sensor);
    if (list) {
      list.push({ m, tsMs });
    } else {
      bySensor.set(m.id_sensor, [{ m, tsMs }]);
    }
  }

  for (const [sensorId, items] of bySensor.entries()) {
    if (items.length < FROZEN_RUN_THRESHOLD) continue;
    items.sort((a, b) => a.tsMs - b.tsMs);

    let runStart = 0;
    for (let i = 1; i <= items.length; i += 1) {
      const sameRun =
        i < items.length &&
        items[i].m.tipo_variable !== 'fotoperiodo' &&
        items[i - 1].m.tipo_variable !== 'fotoperiodo' &&
        items[i].m.valor === items[i - 1].m.valor;

      if (!sameRun) {
        const runLength = i - runStart;
        if (runLength >= FROZEN_RUN_THRESHOLD && items[runStart].m.tipo_variable !== 'fotoperiodo') {
          frozenSensorIds.add(sensorId);
          for (let j = runStart; j < i; j += 1) {
            frozenReadingIds.add(items[j].m.id);
          }
        }
        runStart = i;
      }
    }
  }

  const allAnomalyIds = new Set([...physicalFailureIds, ...frozenReadingIds]);

  return {
    physicalFailureIds,
    frozenReadingIds,
    frozenSensorIds,
    physicalFailureCount: physicalFailureIds.size,
    frozenReadingsCount: frozenReadingIds.size,
    posiblesFallasSensor: allAnomalyIds.size,
  };
}

/**
 * Estadística robusta por variable excluyendo lecturas físicamente imposibles
 * de min, promedio, max, p50, p95 y % En rango.
 */
export function computeRobustVariableStats(
  mediciones: readonly Medicion[],
  sensores: readonly Sensor[],
): RobustVariableStats[] {
  const sensorMap = new Map(sensores.map((s) => [s.id_sensor, s]));
  const anomalies = detectSensorAnomalies(mediciones);
  const grouped = new Map<TipoVariable, Medicion[]>();

  for (const v of TIPOS_VARIABLE) {
    grouped.set(v, []);
  }
  for (const m of mediciones) {
    const arr = grouped.get(m.tipo_variable);
    if (arr) arr.push(m);
  }

  return TIPOS_VARIABLE.map((tipo) => {
    const allForVar = grouped.get(tipo) ?? [];
    const validReadings: Medicion[] = [];
    let physicalFailures = 0;

    for (const m of allForVar) {
      if (anomalies.physicalFailureIds.has(m.id)) {
        physicalFailures += 1;
      } else {
        validReadings.push(m);
      }
    }

    const firstUnit =
      validReadings[0]?.unidad ??
      allForVar[0]?.unidad ??
      sensores.find((s) => s.tipo_variable === tipo)?.unidad ??
      '';

    if (validReadings.length === 0) {
      return {
        tipo_variable: tipo,
        unidad: firstUnit,
        lecturasValidas: 0,
        posiblesFallasSensor: physicalFailures,
        min: null,
        promedio: null,
        max: null,
        p50: null,
        p95: null,
        porcentajeEnRango: null,
      };
    }

    const valuesAsc = validReadings.map((m) => m.valor).sort((a, b) => a - b);
    const sum = valuesAsc.reduce((acc, v) => acc + v, 0);

    let evaluableCount = 0;
    let inRangeCount = 0;

    for (const m of validReadings) {
      const sen = sensorMap.get(m.id_sensor);
      if (sen && sen.umbral_min < sen.umbral_max) {
        evaluableCount += 1;
        if (m.valor >= sen.umbral_min && m.valor <= sen.umbral_max) {
          inRangeCount += 1;
        }
      } else {
        evaluableCount += 1;
        if (!m.alerta) inRangeCount += 1;
      }
    }

    return {
      tipo_variable: tipo,
      unidad: firstUnit,
      lecturasValidas: validReadings.length,
      posiblesFallasSensor: physicalFailures,
      min: round2(valuesAsc[0]),
      promedio: round2(sum / valuesAsc.length),
      max: round2(valuesAsc[valuesAsc.length - 1]),
      p50: computeLinearQuantile(valuesAsc, 0.5),
      p95: computeLinearQuantile(valuesAsc, 0.95),
      porcentajeEnRango:
        evaluableCount > 0 ? round1((inRangeCount / evaluableCount) * 100) : null,
    };
  });
}

function resolveCropOptimalVpdRange(
  nombrePlanta: string | undefined,
  cropCatalog: readonly CropCatalogItem[],
): { min: number; max: number } {
  if (!nombrePlanta) return { ...DEFAULT_OPTIMAL_VPD_RANGE };
  const normalized = nombrePlanta.trim().toLowerCase();
  const match = cropCatalog.find(
    (c) => c.nombre.trim().toLowerCase() === normalized,
  );
  if (match?.dpv_optimo && match.dpv_optimo.min < match.dpv_optimo.max) {
    return { ...match.dpv_optimo };
  }
  return { ...DEFAULT_OPTIMAL_VPD_RANGE };
}

/**
 * Calcula DPV histórico emparejando temperatura y humedad de la misma instalación
 * dentro de 5 minutos (300_000 ms), filtrando antes lecturas físicamente imposibles.
 */
export function computeHistoricalVpdSummary(
  mediciones: readonly Medicion[],
  sensores: readonly Sensor[],
  cultivos: readonly Cultivo[],
  cropCatalog: readonly CropCatalogItem[] = CROP_CATALOG,
): HistoricalVpdSummary {
  const bySystem = new Map<string, SystemHistoricalVpdSummary>();
  const systemIds = new Set<string>();

  for (const s of sensores) systemIds.add(s.id_sistema);
  for (const m of mediciones) systemIds.add(m.id_sistema);

  let totalPairs = 0;
  let totalOptimalPairs = 0;

  for (const idSistema of systemIds) {
    const hasTempSensor = sensores.some(
      (s) => s.id_sistema === idSistema && s.tipo_variable === 'temperatura',
    );
    const hasHumSensor = sensores.some(
      (s) => s.id_sistema === idSistema && s.tipo_variable === 'humedad',
    );
    if (!hasTempSensor || !hasHumSensor) continue;

    // Filtrar lecturas físicamente imposibles antes de emparejar
    const temps = mediciones
      .filter(
        (m) =>
          m.id_sistema === idSistema &&
          m.tipo_variable === 'temperatura' &&
          !isPhysicalSensorFailure('temperatura', m.valor),
      )
      .map((m) => ({ valor: m.valor, tsMs: Date.parse(m.timestamp) }))
      .filter((item) => !Number.isNaN(item.tsMs))
      .sort((a, b) => a.tsMs - b.tsMs);

    const hums = mediciones
      .filter(
        (m) =>
          m.id_sistema === idSistema &&
          m.tipo_variable === 'humedad' &&
          !isPhysicalSensorFailure('humedad', m.valor),
      )
      .map((m) => ({ valor: m.valor, tsMs: Date.parse(m.timestamp) }))
      .filter((item) => !Number.isNaN(item.tsMs))
      .sort((a, b) => a.tsMs - b.tsMs);

    if (temps.length === 0 || hums.length === 0) continue;

    const systemCrop =
      cultivos.find((c) => c.id_sistema === idSistema && c.estado === 'Activo') ??
      cultivos.find((c) => c.id_sistema === idSistema);
    const rangoOptimo = resolveCropOptimalVpdRange(
      systemCrop?.nombre_planta,
      cropCatalog,
    );

    let vpdSum = 0;
    let pairs = 0;
    let optimalCount = 0;
    let humIdx = 0;

    for (const t of temps) {
      while (
        humIdx + 1 < hums.length &&
        Math.abs(hums[humIdx + 1].tsMs - t.tsMs) <=
          Math.abs(hums[humIdx].tsMs - t.tsMs)
      ) {
        humIdx += 1;
      }
      const nearestHum = hums[humIdx];
      if (Math.abs(nearestHum.tsMs - t.tsMs) > VPD_PAIRING_WINDOW_MS) {
        continue;
      }

      const vpd = calculateVpd(t.valor, nearestHum.valor);
      if (!vpd) continue;

      pairs += 1;
      vpdSum += vpd.kpa;
      if (vpd.kpa >= rangoOptimo.min && vpd.kpa <= rangoOptimo.max) {
        optimalCount += 1;
      }
    }

    if (pairs === 0) continue;

    totalPairs += pairs;
    totalOptimalPairs += optimalCount;

    bySystem.set(idSistema, {
      id_sistema: idSistema,
      paresValidos: pairs,
      dpvPromedioKpa: round2(vpdSum / pairs),
      dpvOptimoPct: round1((optimalCount / pairs) * 100),
      rangoOptimo,
    });
  }

  return {
    bySystem,
    globalDpvOptimoPct:
      totalPairs > 0 ? round1((totalOptimalPairs / totalPairs) * 100) : null,
    totalParesValidos: totalPairs,
  };
}

export function getPreviousPeriodBounds(bounds: DateRangeBounds): DateRangeBounds {
  const span = Math.max(0, bounds.endMs - bounds.startMs);
  return {
    startMs: bounds.startMs - span,
    endMs: bounds.startMs,
  };
}

function buildTrend(
  delta: number | null,
  higherIsBetter: boolean,
  status: 'ok' | 'insufficient_data',
): DeltaTrend {
  if (status === 'insufficient_data' || delta === null) {
    return 'insufficient_data';
  }
  if (Math.abs(delta) < 0.05) return 'neutral';
  const isIncrease = delta > 0;
  return isIncrease === higherIsBetter ? 'improved' : 'worsened';
}

function computeComplianceRate(
  mediciones: readonly Medicion[],
  sensores: readonly Sensor[],
): { rate: number | null; validCount: number } {
  const sensorMap = new Map(sensores.map((s) => [s.id_sensor, s]));
  let validCount = 0;
  let inRange = 0;

  for (const m of mediciones) {
    if (isPhysicalSensorFailure(m.tipo_variable, m.valor)) continue;
    validCount += 1;
    const sen = sensorMap.get(m.id_sensor);
    if (sen && sen.umbral_min < sen.umbral_max) {
      if (m.valor >= sen.umbral_min && m.valor <= sen.umbral_max) inRange += 1;
    } else if (!m.alerta) {
      inRange += 1;
    }
  }

  return {
    rate: validCount > 0 ? round1((inRange / validCount) * 100) : null,
    validCount,
  };
}

export function computePeriodDeltas(input: {
  currentMediciones: readonly Medicion[];
  previousMediciones: readonly Medicion[];
  currentAlertas: readonly Alerta[];
  previousAlertas: readonly Alerta[];
  sensores: readonly Sensor[];
}): PeriodDeltaMetric[] {
  const currSla = computeComplianceRate(input.currentMediciones, input.sensores);
  const prevSla = computeComplianceRate(input.previousMediciones, input.sensores);
  const slaStatus: 'ok' | 'insufficient_data' =
    currSla.rate !== null &&
    prevSla.rate !== null &&
    prevSla.validCount >= MIN_DELTA_SAMPLE
      ? 'ok'
      : 'insufficient_data';
  const slaDelta =
    slaStatus === 'ok' && currSla.rate !== null && prevSla.rate !== null
      ? round1(currSla.rate - prevSla.rate)
      : null;

  const currCritical = input.currentAlertas.filter((a) => a.nivel === 'Crítica').length;
  const prevCritical = input.previousAlertas.filter((a) => a.nivel === 'Crítica').length;
  const critHasSample = input.previousMediciones.length >= MIN_DELTA_SAMPLE || prevCritical > 0;
  const critStatus: 'ok' | 'insufficient_data' = critHasSample ? 'ok' : 'insufficient_data';
  const critDelta = critStatus === 'ok' ? currCritical - prevCritical : null;
  const critDeltaPct =
    critStatus === 'ok' && prevCritical > 0
      ? round1(((currCritical - prevCritical) / prevCritical) * 100)
      : null;

  const currMttr = calculateMttrStats(input.currentAlertas);
  const prevMttr = calculateMttrStats(input.previousAlertas);
  const mttrStatus: 'ok' | 'insufficient_data' =
    currMttr.averageMin !== null &&
    prevMttr.averageMin !== null &&
    prevMttr.n >= 1
      ? 'ok'
      : 'insufficient_data';
  const mttrDelta =
    mttrStatus === 'ok' && currMttr.averageMin !== null && prevMttr.averageMin !== null
      ? round1(currMttr.averageMin - prevMttr.averageMin)
      : null;
  const mttrDeltaPct =
    mttrStatus === 'ok' &&
    mttrDelta !== null &&
    prevMttr.averageMin !== null &&
    prevMttr.averageMin > 0
      ? round1((mttrDelta / prevMttr.averageMin) * 100)
      : null;

  const currAnom = detectSensorAnomalies(input.currentMediciones).posiblesFallasSensor;
  const prevAnom = detectSensorAnomalies(input.previousMediciones).posiblesFallasSensor;
  const anomStatus: 'ok' | 'insufficient_data' =
    input.previousMediciones.length >= MIN_DELTA_SAMPLE ? 'ok' : 'insufficient_data';
  const anomDelta = anomStatus === 'ok' ? currAnom - prevAnom : null;

  return [
    {
      key: 'sla_cumplimiento',
      label: 'Cumplimiento SLA',
      currentValue: currSla.rate,
      previousValue: prevSla.rate,
      delta: slaDelta,
      deltaPct: slaDelta,
      currentCount: currSla.validCount,
      previousCount: prevSla.validCount,
      higherIsBetter: true,
      status: slaStatus,
      trend: buildTrend(slaDelta, true, slaStatus),
    },
    {
      key: 'alertas_criticas',
      label: 'Alertas Críticas',
      currentValue: currCritical,
      previousValue: prevCritical,
      delta: critDelta,
      deltaPct: critDeltaPct,
      currentCount: input.currentAlertas.length,
      previousCount: input.previousAlertas.length,
      higherIsBetter: false,
      status: critStatus,
      trend: buildTrend(critDelta, false, critStatus),
    },
    {
      key: 'mttr_promedio',
      label: 'MTTR Promedio (min)',
      currentValue: currMttr.averageMin,
      previousValue: prevMttr.averageMin,
      delta: mttrDelta,
      deltaPct: mttrDeltaPct,
      currentCount: currMttr.n,
      previousCount: prevMttr.n,
      higherIsBetter: false,
      status: mttrStatus,
      trend: buildTrend(mttrDelta, false, mttrStatus),
    },
    {
      key: 'fallas_sensor',
      label: 'Posibles fallas de sensor',
      currentValue: currAnom,
      previousValue: prevAnom,
      delta: anomDelta,
      deltaPct: null,
      currentCount: input.currentMediciones.length,
      previousCount: input.previousMediciones.length,
      higherIsBetter: false,
      status: anomStatus,
      trend: buildTrend(anomDelta, false, anomStatus),
    },
  ];
}

function buildTrafficLightDiagnosis(
  semaforo: CropTrafficLightColor,
  activeAlerts: readonly Alerta[],
  sysMediciones: readonly Medicion[],
  sysSensores: readonly Sensor[],
  slaRate: number | null,
  dpvOptimoPct: number | null,
): string | undefined {
  if (semaforo === 'verde') return undefined;

  if (activeAlerts.length > 0) {
    const prioritized = [...activeAlerts].sort((a, b) => {
      if (a.nivel !== b.nivel) return a.nivel === 'Crítica' ? -1 : 1;
      return b.timestamp.localeCompare(a.timestamp);
    })[0];

    const v = prioritized.valor_registrado;
    const isLow = prioritized.umbral_superado.toLowerCase().includes('mín') ||
      prioritized.umbral_superado.toLowerCase().includes('crítico');

    switch (prioritized.tipo_variable) {
      case 'caudal':
        return isLow
          ? `Caudal bajo (${v} L/min) → Revisar bomba, filtros o boquillas`
          : `Caudal excesivo (${v} L/min) → Regular válvula o revisar fuga`;
      case 'temperatura':
        return isLow
          ? `Temperatura baja (${v} °C) → Ajustar calefacción / cierre térmico`
          : `Temperatura alta (${v} °C) → Activar ventilación o sombreado`;
      case 'humedad':
        return isLow
          ? `Humedad baja (${v}%) → Activar nebulización`
          : `Humedad alta (${v}%) → Reforzar ventilación / deshumidificación`;
      case 'nutrientes':
        return `Nutrientes fuera de rango (${v}) → Calibrar solución nutritiva`;
      case 'nivel_reservorio':
        return isLow
          ? `Reservorio crítico (${v}%) → Rellenar estanque de inmediato`
          : `Nivel de reservorio elevado (${v}%) → Revisar válvula de llenado`;
      case 'fotoperiodo':
        return `Fotoperíodo alterado (${v} h) → Verificar temporizador LED`;
      case 'consumo_hidrico':
        return `Consumo hídrico anómalo (${v} L) → Inspeccionar estanque y líneas`;
      default:
        return `${prioritized.tipo_variable} fuera de rango (${v}) → Inspeccionar sensor ${prioritized.id_sensor}`;
    }
  }

  if (slaRate !== null && slaRate < 90 && sysMediciones.length > 0) {
    const sensorMap = new Map(sysSensores.map((s) => [s.id_sensor, s]));
    const outOfRangeByVar = new Map<string, number>();
    for (const m of sysMediciones) {
      const sen = sensorMap.get(m.id_sensor);
      if (!sen) continue;
      if (m.valor < sen.umbral_min || m.valor > sen.umbral_max) {
        outOfRangeByVar.set(m.tipo_variable, (outOfRangeByVar.get(m.tipo_variable) ?? 0) + 1);
      }
    }
    const top = Array.from(outOfRangeByVar.entries()).sort((a, b) => b[1] - a[1])[0];
    if (top) {
      return `Cumplimiento ${slaRate}% (${top[0]} fuera de rango en ${top[1]} lecturas) → Ajustar umbrales o dosificación`;
    }
  }

  if (slaRate === null) {
    return 'Sin lecturas recientes → Verificar enlace o asignar sensores';
  }
  if (dpvOptimoPct === null) {
    return 'Sin lecturas de DPV → Vincular sensor de temperatura y humedad';
  }
  return undefined;
}

export function computeCropTrafficLight(input: {
  cultivos: readonly Cultivo[];
  instalaciones: readonly Instalacion[];
  sensores: readonly Sensor[];
  mediciones: readonly Medicion[];
  alertas: readonly Alerta[];
  vpdSummary?: HistoricalVpdSummary;
  nowMs?: number;
}): CropTrafficLightRow[] {
  const nowMs = input.nowMs ?? Date.now();
  const instMap = new Map(input.instalaciones.map((i) => [i.id_sistema, i]));
  const vpd =
    input.vpdSummary ??
    computeHistoricalVpdSummary(input.mediciones, input.sensores, input.cultivos);

  return input.cultivos.map((cultivo) => {
    const inst = instMap.get(cultivo.id_sistema);
    const sinInstalacion = !inst;

    const siembraMs = Date.parse(cultivo.fecha_siembra);
    const diasDesdeSiembra =
      !Number.isNaN(siembraMs) && nowMs >= siembraMs
        ? Math.floor((nowMs - siembraMs) / 86_400_000)
        : null;

    const sysMediciones = input.mediciones.filter(
      (m) => m.id_sistema === cultivo.id_sistema,
    );
    const sysSensores = input.sensores.filter(
      (s) => s.id_sistema === cultivo.id_sistema,
    );
    const sla = computeComplianceRate(sysMediciones, sysSensores);

    const sysActiveAlerts = input.alertas.filter(
      (a) => a.id_sistema === cultivo.id_sistema && a.estado === 'Activa',
    );
    const alertasCriticasActivas = sysActiveAlerts.filter(
      (a) => a.nivel === 'Crítica',
    ).length;

    let semaforo: CropTrafficLightColor = 'rojo';
    if (alertasCriticasActivas > 0) {
      semaforo = 'rojo';
    } else if (sla.rate === null) {
      semaforo = 'ambar';
    } else if (sla.rate >= 90) {
      semaforo = 'verde';
    } else if (sla.rate >= 70) {
      semaforo = 'ambar';
    } else {
      semaforo = 'rojo';
    }

    const dpvOptimoPct = vpd.bySystem.get(cultivo.id_sistema)?.dpvOptimoPct ?? null;
    const diagnosticoAccion = buildTrafficLightDiagnosis(
      semaforo,
      sysActiveAlerts,
      sysMediciones,
      sysSensores,
      sla.rate,
      dpvOptimoPct,
    );

    return {
      id_cultivo: cultivo.id_cultivo,
      id_sistema: cultivo.id_sistema,
      nombre_planta: cultivo.nombre_planta,
      estado: cultivo.estado,
      diasDesdeSiembra,
      instalacionNombre: inst
        ? `${inst.nombre} (${cultivo.id_sistema})`
        : `Sin instalación (${cultivo.id_sistema})`,
      sinInstalacion,
      lecturasValidas: sla.validCount,
      porcentajeEnRango: sla.rate,
      dpvOptimoPct,
      alertasCriticasActivas,
      semaforo,
      forzadoPorAlertaCritica: alertasCriticasActivas > 0,
      ...(diagnosticoAccion ? { diagnosticoAccion } : {}),
    };
  });
}

export function computeDataReliability(
  mediciones: readonly Medicion[],
  instalaciones: readonly Instalacion[],
): DataReliabilitySummary {
  const anomalies = detectSensorAnomalies(mediciones);
  const totalLecturas = mediciones.length;

  let enLinea = 0;
  let offline = 0;
  const reportingSystems = new Set<string>();

  for (const m of mediciones) {
    reportingSystems.add(m.id_sistema);
    if (m.estado_conexion === 'Sincronizado Offline') {
      offline += 1;
    } else {
      enLinea += 1;
    }
  }

  const instalacionesSinReportar = instalaciones
    .filter((i) => !reportingSystems.has(i.id_sistema))
    .map((i) => ({ id_sistema: i.id_sistema, nombre: i.nombre }));

  return {
    totalLecturas,
    enLineaPct: totalLecturas > 0 ? round1((enLinea / totalLecturas) * 100) : null,
    offlinePct: totalLecturas > 0 ? round1((offline / totalLecturas) * 100) : null,
    posiblesFallasSensor: anomalies.posiblesFallasSensor,
    sensoresCongelados: Array.from(anomalies.frozenSensorIds),
    instalacionesSinReportar,
  };
}

export function buildExecutiveSummaryLines(input: {
  deltas: readonly PeriodDeltaMetric[];
  trafficLight: readonly CropTrafficLightRow[];
  reliability: DataReliabilitySummary;
}): string[] {
  const lines: string[] = [];

  const slaDelta = input.deltas.find((d) => d.key === 'sla_cumplimiento');
  if (slaDelta?.status === 'ok' && slaDelta.delta !== null && slaDelta.currentValue !== null) {
    const sign = slaDelta.delta > 0 ? '+' : '';
    const verb =
      slaDelta.trend === 'improved'
        ? 'mejoró'
        : slaDelta.trend === 'worsened'
          ? 'descendió'
          : 'se mantuvo estable en';
    lines.push(
      `El cumplimiento SLA global ${verb} ${slaDelta.currentValue}% (${sign}${slaDelta.delta} pp frente al período anterior).`,
    );
  } else if (slaDelta?.currentValue !== null && slaDelta?.currentValue !== undefined) {
    lines.push(
      `El cumplimiento SLA actual se ubica en ${slaDelta.currentValue}% (sin muestra previa suficiente para comparativa).`,
    );
  } else {
    lines.push('No se registran lecturas válidas en el período seleccionado para evaluar cumplimiento SLA.');
  }

  const redCrops = input.trafficLight.filter((c) => c.semaforo === 'rojo');
  if (redCrops.length > 0) {
    const topRisk = [...redCrops].sort(
      (a, b) => b.alertasCriticasActivas - a.alertasCriticasActivas,
    )[0];
    lines.push(
      `Mayor riesgo operativo en ${topRisk.nombre_planta} (${topRisk.instalacionNombre}) con ${topRisk.alertasCriticasActivas} alertas críticas activas.`,
    );
  } else if (input.trafficLight.length > 0) {
    lines.push(
      `Los ${input.trafficLight.length} cultivos monitoreados operan sin estado crítico en el período.`,
    );
  }

  if (input.reliability.posiblesFallasSensor > 0 || input.reliability.instalacionesSinReportar.length > 0) {
    lines.push(
      `Confiabilidad: ${input.reliability.posiblesFallasSensor} lecturas marcadas como posible falla de sensor y ${input.reliability.instalacionesSinReportar.length} instalaciones sin reporte.`,
    );
  }

  return lines.slice(0, 3);
}
