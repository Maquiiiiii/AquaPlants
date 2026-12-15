import type {
  Alerta,
  CausaRaizAlerta,
  Instalacion,
  Medicion,
  Sensor,
} from '../types/domain';

const ROOT_CAUSES: readonly CausaRaizAlerta[] = [
  'Obstrucción',
  'Fuga',
  'Sensor descalibrado',
  'Falla eléctrica',
  'Error de dosificación',
  'Otro',
];

export const MAX_CUSTOM_RANGE_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

export type AnalyticsPeriod = '24h' | '7d' | '30d' | 'custom';

export interface DateRangeBounds {
  startMs: number;
  endMs: number;
}

export function validateCustomDateRange(
  startDateStr: string,
  endDateStr: string,
  maxDays = MAX_CUSTOM_RANGE_DAYS,
): DateRangeBounds {
  if (!startDateStr || !endDateStr) {
    throw new Error('Debes indicar fecha de inicio y fecha de término.');
  }

  const startMs = Date.parse(`${startDateStr}T00:00:00.000Z`);
  const endMs = Date.parse(`${endDateStr}T23:59:59.999Z`);

  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    throw new Error('Formato de fecha personalizado inválido (usa YYYY-MM-DD).');
  }
  if (startMs > endMs) {
    throw new Error('La fecha de inicio no puede ser posterior a la fecha de término.');
  }

  const spanDays = (endMs - startMs) / DAY_MS;
  if (spanDays > maxDays) {
    throw new Error(
      `El rango personalizado no puede superar los ${maxDays} días (solicitado: ${Math.ceil(spanDays)} días).`,
    );
  }

  return { startMs, endMs };
}

export function getPeriodBounds(
  period: AnalyticsPeriod,
  customStart: string,
  customEnd: string,
  nowMs = Date.now(),
): DateRangeBounds {
  if (period === 'custom') {
    return validateCustomDateRange(customStart, customEnd);
  }
  const days = period === '24h' ? 1 : period === '7d' ? 7 : 30;
  return {
    startMs: nowMs - days * DAY_MS,
    endMs: nowMs,
  };
}

export interface MttrStats {
  n: number;
  averageMin: number | null;
  medianMin: number | null;
  p90Min: number | null;
}

export function calculateMttrStats(alertas: readonly Alerta[]): MttrStats {
  const durationsMin: number[] = [];

  for (const alerta of alertas) {
    if (alerta.estado !== 'Resuelta' || !alerta.resuelta_en) continue;
    const createdMs = Date.parse(alerta.timestamp);
    const resolvedMs = Date.parse(alerta.resuelta_en);
    if (Number.isNaN(createdMs) || Number.isNaN(resolvedMs)) continue;
    const diffMin = Math.max(0, (resolvedMs - createdMs) / 60_000);
    durationsMin.push(diffMin);
  }

  const n = durationsMin.length;
  if (n === 0) {
    return { n: 0, averageMin: null, medianMin: null, p90Min: null };
  }

  durationsMin.sort((a, b) => a - b);
  const sum = durationsMin.reduce((acc, val) => acc + val, 0);
  const averageMin = Number((sum / n).toFixed(1));

  const mid = Math.floor(n / 2);
  const medianRaw =
    n % 2 === 1 ? durationsMin[mid] : (durationsMin[mid - 1] + durationsMin[mid]) / 2;
  const medianMin = Number(medianRaw.toFixed(1));

  // Regla estadística: p90 requiere al menos 10 alertas resueltas
  let p90Min: number | null = null;
  if (n >= 10) {
    const p90Idx = Math.min(n - 1, Math.max(0, Math.ceil(0.9 * n) - 1));
    p90Min = Number(durationsMin[p90Idx].toFixed(1));
  }

  return { n, averageMin, medianMin, p90Min };
}

export interface SystemComplianceRow {
  id_sistema: string;
  nombre: string;
  n: number;
  inRangeCount: number;
  outOfRangeCount: number;
  compliancePct: number | null;
  outOfRangePct: number | null;
  fotoperiodoLogradoHoras: number | null;
  fotoperiodoPlanHoras: number | null;
}

export function computeSystemComplianceRows(
  instalaciones: readonly Instalacion[],
  sensores: readonly Sensor[],
  mediciones: readonly Medicion[],
): SystemComplianceRow[] {
  const sensorMap = new Map<string, Sensor>();
  for (const s of sensores) {
    sensorMap.set(s.id_sensor, s);
  }

  return instalaciones.map((inst) => {
    const sysSensors = sensores.filter((s) => s.id_sistema === inst.id_sistema);
    const hasDefinedThresholds = sysSensors.some(
      (s) => Number.isFinite(s.umbral_min) && Number.isFinite(s.umbral_max) && s.umbral_min < s.umbral_max,
    );

    const sysReadings = mediciones.filter((m) => m.id_sistema === inst.id_sistema);
    let evaluated = 0;
    let inRange = 0;

    let fotoSum = 0;
    let fotoCount = 0;

    for (const m of sysReadings) {
      const sensor = sensorMap.get(m.id_sensor);
      if (!sensor || sensor.umbral_min >= sensor.umbral_max) continue;
      evaluated += 1;
      if (m.valor >= sensor.umbral_min && m.valor <= sensor.umbral_max) {
        inRange += 1;
      }
      if (m.tipo_variable === 'fotoperiodo') {
        fotoSum += m.valor;
        fotoCount += 1;
      }
    }

    const fotoSensor = sysSensors.find((s) => s.tipo_variable === 'fotoperiodo');
    const fotoperiodoLogradoHoras =
      fotoCount > 0 ? Number((fotoSum / fotoCount).toFixed(1)) : null;
    const fotoperiodoPlanHoras = fotoSensor ? fotoSensor.umbral_max : null;

    if (!hasDefinedThresholds || evaluated === 0) {
      return {
        id_sistema: inst.id_sistema,
        nombre: inst.nombre,
        n: evaluated,
        inRangeCount: inRange,
        outOfRangeCount: evaluated - inRange,
        compliancePct: null,
        outOfRangePct: null,
        fotoperiodoLogradoHoras,
        fotoperiodoPlanHoras,
      };
    }

    const compliancePct = Number(((inRange / evaluated) * 100).toFixed(1));
    const outOfRangePct = Number((100 - compliancePct).toFixed(1));

    return {
      id_sistema: inst.id_sistema,
      nombre: inst.nombre,
      n: evaluated,
      inRangeCount: inRange,
      outOfRangeCount: evaluated - inRange,
      compliancePct,
      outOfRangePct,
      fotoperiodoLogradoHoras,
      fotoperiodoPlanHoras,
    };
  });
}

export interface WaterFlowPoint {
  bucket: string;
  consumo_hidrico: number | null;
  caudal: number | null;
}

export function computeWaterFlowCorrelation(mediciones: readonly Medicion[]): WaterFlowPoint[] {
  const buckets = new Map<
    string,
    { label: string; consumoSum: number; consumoN: number; caudalSum: number; caudalN: number }
  >();

  const sorted = [...mediciones].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  for (const m of sorted) {
    if (m.tipo_variable !== 'consumo_hidrico' && m.tipo_variable !== 'caudal') continue;
    const d = new Date(m.timestamp);
    if (Number.isNaN(d.getTime())) continue;
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const sortKey = `${yyyy}-${mm}-${dd} ${hh}:00`;
    const displayLabel = `${dd}/${mm} ${hh}:00`;

    const current = buckets.get(sortKey) ?? {
      label: displayLabel,
      consumoSum: 0,
      consumoN: 0,
      caudalSum: 0,
      caudalN: 0,
    };

    if (m.tipo_variable === 'consumo_hidrico') {
      current.consumoSum += m.valor;
      current.consumoN += 1;
    } else {
      current.caudalSum += m.valor;
      current.caudalN += 1;
    }
    buckets.set(sortKey, current);
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-24)
    .map(([, acc]) => ({
      bucket: acc.label,
      consumo_hidrico: acc.consumoN > 0 ? Number((acc.consumoSum / acc.consumoN).toFixed(2)) : null,
      caudal: acc.caudalN > 0 ? Number((acc.caudalSum / acc.caudalN).toFixed(2)) : null,
    }));
}

export interface PearsonCorrelationResult {
  r: number | null;
  n: number;
}

export function computeWaterFlowPearsonR(
  points: readonly WaterFlowPoint[],
): PearsonCorrelationResult {
  const pairs: Array<{ x: number; y: number }> = [];
  for (const p of points) {
    if (
      p.consumo_hidrico !== null &&
      p.caudal !== null &&
      Number.isFinite(p.consumo_hidrico) &&
      Number.isFinite(p.caudal)
    ) {
      pairs.push({ x: p.consumo_hidrico, y: p.caudal });
    }
  }

  const n = pairs.length;
  if (n < 5) {
    return { r: null, n };
  }

  const meanX = pairs.reduce((acc, p) => acc + p.x, 0) / n;
  const meanY = pairs.reduce((acc, p) => acc + p.y, 0) / n;

  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (const p of pairs) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }

  if (varX <= 0 || varY <= 0) {
    return { r: null, n };
  }

  const r = cov / Math.sqrt(varX * varY);
  if (!Number.isFinite(r)) {
    return { r: null, n };
  }

  return { r: Number(r.toFixed(2)), n };
}

export interface RootCauseCount {
  causa: CausaRaizAlerta;
  total: number;
}

export function computeRootCauseDistribution(alertas: readonly Alerta[]): RootCauseCount[] {
  const counts = new Map<CausaRaizAlerta, number>();
  for (const causa of ROOT_CAUSES) {
    counts.set(causa, 0);
  }
  for (const a of alertas) {
    if (a.estado === 'Resuelta' && a.causa_raiz) {
      counts.set(a.causa_raiz, (counts.get(a.causa_raiz) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries()).map(([causa, total]) => ({ causa, total }));
}

export type VpdStatus = 'riesgo_fungico' | 'optimo' | 'demanda_alta' | 'estres_hidrico';

export interface VpdResult {
  kpa: number;
  status: VpdStatus;
  label: string;
}

/**
 * Calcula el Déficit de Presión de Vapor (VPD, kPa) mediante la ecuación de Tetens.
 * Evalúa las bandas sobre el valor `kpa` redondeado a 2 decimales.
 */
export function calculateVpd(
  tempC: number | null | undefined,
  humidityPct: number | null | undefined,
): VpdResult | null {
  if (
    tempC === null ||
    tempC === undefined ||
    humidityPct === null ||
    humidityPct === undefined ||
    !Number.isFinite(tempC) ||
    !Number.isFinite(humidityPct) ||
    humidityPct < 0 ||
    humidityPct > 100 ||
    tempC <= -237.3
  ) {
    return null;
  }

  const svpKpa = 0.61078 * Math.exp((17.27 * tempC) / (tempC + 237.3));
  const rawVpd = svpKpa * (1 - humidityPct / 100);
  if (!Number.isFinite(rawVpd)) {
    return null;
  }

  const kpa = Number(Math.max(0, rawVpd).toFixed(2));

  if (kpa < 0.4) {
    return { kpa, status: 'riesgo_fungico', label: 'Riesgo fúngico' };
  }
  if (kpa <= 1.2) {
    return { kpa, status: 'optimo', label: 'Óptimo' };
  }
  if (kpa <= 1.6) {
    return { kpa, status: 'demanda_alta', label: 'Demanda alta' };
  }
  return { kpa, status: 'estres_hidrico', label: 'Estrés hídrico' };
}

export interface RootCauseMttrRow {
  causaRaiz: string;
  count: number;
  avgMinutes: number;
  medianMinutes: number;
}

/**
 * Agrupa alertas resueltas con marcas temporales válidas por `causa_raiz` y calcula
 * conteo, promedio y mediana de resolución (min), ordenado descendentemente por `avgMinutes`.
 */
export function calculateMttrByRootCause(alertas: readonly Alerta[]): RootCauseMttrRow[] {
  const groups = new Map<string, number[]>();

  for (const alerta of alertas) {
    if (alerta.estado !== 'Resuelta' || !alerta.resuelta_en) continue;
    const createdMs = Date.parse(alerta.timestamp);
    const resolvedMs = Date.parse(alerta.resuelta_en);
    if (Number.isNaN(createdMs) || Number.isNaN(resolvedMs) || resolvedMs < createdMs) {
      continue;
    }

    const diffMin = (resolvedMs - createdMs) / 60_000;
    const key = alerta.causa_raiz ?? 'Sin causa';
    const list = groups.get(key);
    if (list) {
      list.push(diffMin);
    } else {
      groups.set(key, [diffMin]);
    }
  }

  const rows: RootCauseMttrRow[] = [];
  for (const [causaRaiz, durations] of groups.entries()) {
    durations.sort((a, b) => a - b);
    const count = durations.length;
    const sum = durations.reduce((acc, val) => acc + val, 0);
    const avgMinutes = Number((sum / count).toFixed(1));
    const mid = Math.floor(count / 2);
    const medianRaw =
      count % 2 === 1 ? durations[mid] : (durations[mid - 1] + durations[mid]) / 2;
    const medianMinutes = Number(medianRaw.toFixed(1));

    rows.push({ causaRaiz, count, avgMinutes, medianMinutes });
  }

  return rows.sort((a, b) => b.avgMinutes - a.avgMinutes);
}
