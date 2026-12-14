import crypto from 'node:crypto';
import { getAdminFirestore } from './authMiddleware.js';
import { assertSensorMatchesDeviceScope } from './deviceAuthService.js';
import { validateTelemetryDomain } from './domainValidation.js';
import {
  computeTelemetryHmac,
  verifyTelemetryHmac,
  type TelemetryCanonicalPayload,
} from './hmacEngine.js';

export const FIRESTORE_BATCH_MAX_OPS = 500;

export type EstadoMedicion = 'En línea' | 'Sincronizado Offline';
export type NivelAlerta = 'Crítica' | 'Advertencia';

export interface IngestMeasurementInput {
  id_sensor: string;
  valor: number;
  timestamp?: string;
  estado_conexion?: EstadoMedicion;
  client_event_id?: string;
}

interface SensorDoc {
  id_sensor: string;
  id_sistema: string;
  id_dispositivo: string;
  tipo_variable: string;
  unidad: string;
  umbral_min: number;
  umbral_max: number;
}

export interface PersistedMedicion extends TelemetryCanonicalPayload {
  id: string;
  hash_integridad: string;
}

export interface PersistedAlerta {
  id: string;
  id_sistema: string;
  id_sensor: string;
  tipo_variable: string;
  valor_registrado: number;
  umbral_superado: string;
  mensaje: string;
  nivel: NivelAlerta;
  estado: 'Activa';
  timestamp: string;
}

export interface IngestItemResult {
  medicion: PersistedMedicion;
  alertaCreada: PersistedAlerta | null;
  deduplicated?: boolean;
}

export interface IngestBatchMetrics {
  elapsedMs: number;
  avgMsPerReading: number;
  inserted: number;
  deduplicated: number;
  alertsCreated: number;
}

export interface IngestBatchResponse {
  results: IngestItemResult[];
  metrics: IngestBatchMetrics;
}

export interface DeviceIngestScope {
  id_dispositivo: string;
  id_sistema: string;
}

export function deriveMedicionDocId(clientEventId: string): string {
  const clean = clientEventId.trim();
  const digest = crypto.createHash('sha256').update(clean, 'utf8').digest('hex').slice(0, 32);
  return `evt_${digest}`;
}

export function deduplicateBatchByEventId<T extends { client_event_id?: string }>(
  items: readonly T[],
): { uniqueItems: T[]; duplicateIndices: Set<number> } {
  const seen = new Set<string>();
  const uniqueItems: T[] = [];
  const duplicateIndices = new Set<number>();

  items.forEach((item, idx) => {
    const rawId = typeof item.client_event_id === 'string' ? item.client_event_id.trim() : '';
    if (rawId.length > 0) {
      if (seen.has(rawId)) {
        duplicateIndices.add(idx);
        return;
      }
      seen.add(rawId);
    }
    uniqueItems.push(item);
  });

  return { uniqueItems, duplicateIndices };
}

export function chunkWriteOperations<T>(
  ops: readonly T[],
  maxOpsPerBatch = FIRESTORE_BATCH_MAX_OPS,
): T[][] {
  if (maxOpsPerBatch < 1) {
    throw new Error('maxOpsPerBatch debe ser >= 1.');
  }
  const chunks: T[][] = [];
  for (let i = 0; i < ops.length; i += maxOpsPerBatch) {
    chunks.push(ops.slice(i, i + maxOpsPerBatch));
  }
  return chunks;
}

export const RESERVOIR_CAVITATION_CRITICAL_PCT = 5;

export function evaluarUmbralSensor(
  sensor: SensorDoc,
  valor: number,
): { umbralSuperado: string; nivel: NivelAlerta; mensaje: string } | null {
  const isCriticalReservoirLow =
    sensor.tipo_variable === 'nivel_reservorio' && valor <= RESERVOIR_CAVITATION_CRITICAL_PCT;

  const belowMin = valor < sensor.umbral_min;
  const aboveMax = valor > sensor.umbral_max;

  if (!belowMin && !aboveMax && !isCriticalReservoirLow) {
    return null;
  }

  if (isCriticalReservoirLow) {
    const threshold = Math.max(sensor.umbral_min, RESERVOIR_CAVITATION_CRITICAL_PCT);
    return {
      umbralSuperado: `Nivel crítico (<= ${RESERVOIR_CAVITATION_CRITICAL_PCT}%)`,
      nivel: 'Crítica',
      mensaje: `Sensor ${sensor.id_sensor} (nivel_reservorio) registró ${valor} ${sensor.unidad}, riesgo de cavitación de bomba (umbral <= ${threshold} ${sensor.unidad}).`,
    };
  }

  const threshold = belowMin ? sensor.umbral_min : sensor.umbral_max;
  const span = Math.max(Math.abs(sensor.umbral_max - sensor.umbral_min), 1);
  const base = Math.abs(threshold) > 0 ? Math.abs(threshold) : span;
  const desvioRelativo = Math.abs(valor - threshold) / base;
  const nivel: NivelAlerta = desvioRelativo > 0.2 ? 'Crítica' : 'Advertencia';

  const umbralSuperado = belowMin
    ? `Mínimo (${sensor.umbral_min})`
    : `Máximo (${sensor.umbral_max})`;

  const direccion = belowMin ? 'debajo del mínimo' : 'encima del máximo';
  const mensaje = `Sensor ${sensor.id_sensor} (${sensor.tipo_variable}) registró ${valor} ${sensor.unidad}, por ${direccion} (${threshold} ${sensor.unidad}).`;

  return { umbralSuperado, nivel, mensaje };
}

type WriteOp =
  | { type: 'set'; ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> }
  | { type: 'update'; ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> };

/**
 * Procesa, deduplica por `client_event_id`, firma con HMAC-SHA-256 y persiste en lotes `writeBatch` (≤ 500 ops).
 */
export async function ingestTelemetryBatch(
  items: IngestMeasurementInput[],
  hmacSecret: string,
  deviceScope?: DeviceIngestScope,
): Promise<IngestBatchResponse> {
  const startMs = performance.now();
  const firestore = getAdminFirestore();

  const uniqueSensorCodes = Array.from(new Set(items.map((item) => item.id_sensor.trim())));
  const sensorSnaps = await Promise.all(
    uniqueSensorCodes.map((code) =>
      firestore.collection('sensores').where('id_sensor', '==', code).limit(1).get(),
    ),
  );

  const sensorCache = new Map<string, SensorDoc>();
  uniqueSensorCodes.forEach((code, idx) => {
    const snap = sensorSnaps[idx];
    if (!snap || snap.empty) {
      throw new Error(`El sensor "${code}" no existe en Firestore.`);
    }
    const data = snap.docs[0].data();
    sensorCache.set(code, {
      id_sensor: String(data.id_sensor ?? ''),
      id_sistema: String(data.id_sistema ?? ''),
      id_dispositivo: String(data.id_dispositivo ?? ''),
      tipo_variable: String(data.tipo_variable ?? 'caudal'),
      unidad: String(data.unidad ?? ''),
      umbral_min: Number(data.umbral_min ?? 0),
      umbral_max: Number(data.umbral_max ?? 0),
    });
  });

  // Pre-verificación de idempotencia en Firestore para items con client_event_id
  const { duplicateIndices } = deduplicateBatchByEventId(items);
  const idempotentRefs: Array<{
    idx: number;
    docId: string;
    ref: FirebaseFirestore.DocumentReference;
  }> = [];

  items.forEach((item, idx) => {
    if (duplicateIndices.has(idx)) return;
    const rawEventId = typeof item.client_event_id === 'string' ? item.client_event_id.trim() : '';
    if (rawEventId.length > 0) {
      const docId = deriveMedicionDocId(rawEventId);
      idempotentRefs.push({
        idx,
        docId,
        ref: firestore.collection('mediciones').doc(docId),
      });
    }
  });

  const existingByIdx = new Map<number, PersistedMedicion>();
  if (idempotentRefs.length > 0) {
    const existingSnaps = await firestore.getAll(...idempotentRefs.map((entry) => entry.ref));
    existingSnaps.forEach((snap, pos) => {
      if (snap.exists) {
        const data = snap.data() ?? {};
        existingByIdx.set(idempotentRefs[pos].idx, {
          id: snap.id,
          id_sistema: String(data.id_sistema ?? ''),
          id_dispositivo: String(data.id_dispositivo ?? ''),
          id_sensor: String(data.id_sensor ?? ''),
          tipo_variable: String(data.tipo_variable ?? ''),
          valor: Number(data.valor ?? 0),
          unidad: String(data.unidad ?? ''),
          timestamp: String(data.timestamp ?? ''),
          estado_conexion: String(data.estado_conexion ?? 'Sincronizado Offline'),
          alerta: Boolean(data.alerta),
          hash_integridad: String(data.hash_integridad ?? ''),
        });
      }
    });
  }

  const writeOps: WriteOp[] = [];
  const results: IngestItemResult[] = [];
  const latestSystemTimestamp = new Map<string, string>();
  let inserted = 0;
  let deduplicated = 0;
  let alertsCreated = 0;

  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    const sensor = sensorCache.get(item.id_sensor.trim());
    if (!sensor) {
      throw new Error(`El sensor "${item.id_sensor}" no fue encontrado.`);
    }

    if (deviceScope) {
      assertSensorMatchesDeviceScope(sensor, deviceScope);
    }

    const timestamp =
      typeof item.timestamp === 'string' && item.timestamp.trim().length > 0
        ? item.timestamp.trim()
        : new Date().toISOString();
    const estadoConexion: EstadoMedicion =
      item.estado_conexion === 'Sincronizado Offline' ? 'Sincronizado Offline' : 'En línea';

    validateTelemetryDomain({
      tipo_variable: sensor.tipo_variable,
      unidad: sensor.unidad,
      valor: item.valor,
      timestamp,
    });

    if (duplicateIndices.has(idx) || existingByIdx.has(idx)) {
      deduplicated += 1;
      const existingMed = existingByIdx.get(idx);
      results.push({
        medicion: existingMed ?? {
          id: item.client_event_id ? deriveMedicionDocId(item.client_event_id) : 'dedup',
          id_sistema: sensor.id_sistema,
          id_dispositivo: sensor.id_dispositivo,
          id_sensor: sensor.id_sensor,
          tipo_variable: sensor.tipo_variable,
          valor: item.valor,
          unidad: sensor.unidad,
          timestamp,
          estado_conexion: estadoConexion,
          alerta: false,
          hash_integridad: '',
        },
        alertaCreada: null,
        deduplicated: true,
      });
      continue;
    }

    const evaluacion = evaluarUmbralSensor(sensor, item.valor);
    const alertaActiva = evaluacion !== null;

    const canonicalPayload: TelemetryCanonicalPayload = {
      id_sistema: sensor.id_sistema,
      id_dispositivo: sensor.id_dispositivo,
      id_sensor: sensor.id_sensor,
      tipo_variable: sensor.tipo_variable,
      valor: item.valor,
      unidad: sensor.unidad,
      timestamp,
      estado_conexion: estadoConexion,
      alerta: alertaActiva,
    };

    const hashIntegridad = computeTelemetryHmac(canonicalPayload, hmacSecret);
    const rawEventId = typeof item.client_event_id === 'string' ? item.client_event_id.trim() : '';
    const medicionRef =
      rawEventId.length > 0
        ? firestore.collection('mediciones').doc(deriveMedicionDocId(rawEventId))
        : firestore.collection('mediciones').doc();

    const medicionDoc = {
      ...canonicalPayload,
      hash_integridad: hashIntegridad,
    };
    writeOps.push({ type: 'set', ref: medicionRef, data: medicionDoc });
    inserted += 1;

    let alertaCreada: PersistedAlerta | null = null;
    if (evaluacion) {
      const alertaRef = firestore.collection('alertas').doc();
      const alertaDoc = {
        id_sistema: sensor.id_sistema,
        id_sensor: sensor.id_sensor,
        tipo_variable: sensor.tipo_variable,
        valor_registrado: item.valor,
        umbral_superado: evaluacion.umbralSuperado,
        mensaje: evaluacion.mensaje,
        nivel: evaluacion.nivel,
        estado: 'Activa' as const,
        timestamp,
      };
      writeOps.push({ type: 'set', ref: alertaRef, data: alertaDoc });
      alertaCreada = { id: alertaRef.id, ...alertaDoc };
      alertsCreated += 1;
    }

    const prevTs = latestSystemTimestamp.get(sensor.id_sistema);
    if (!prevTs || timestamp > prevTs) {
      latestSystemTimestamp.set(sensor.id_sistema, timestamp);
    }

    results.push({
      medicion: { id: medicionRef.id, ...medicionDoc },
      alertaCreada,
      deduplicated: false,
    });
  }

  if (inserted > 0) {
    const sysEntries = Array.from(latestSystemTimestamp.entries());
    const instSnaps = await Promise.all(
      sysEntries.map(([idSistema]) =>
        firestore.collection('instalaciones').where('id_sistema', '==', idSistema).limit(1).get(),
      ),
    );
    sysEntries.forEach(([, ts], i) => {
      const snap = instSnaps[i];
      if (snap && !snap.empty) {
        writeOps.push({
          type: 'update',
          ref: snap.docs[0].ref,
          data: { ultima_comunicacion: ts, estado_conexion: 'En línea' },
        });
      }
    });

    if (deviceScope) {
      const latestDeviceTs =
        latestSystemTimestamp.get(deviceScope.id_sistema) ?? new Date().toISOString();
      writeOps.push({
        type: 'update',
        ref: firestore.collection('dispositivos').doc(deviceScope.id_dispositivo),
        data: { ultima_comunicacion: latestDeviceTs },
      });
    }

    const opChunks = chunkWriteOperations(writeOps, FIRESTORE_BATCH_MAX_OPS);
    for (const chunk of opChunks) {
      const batch = firestore.batch();
      for (const op of chunk) {
        if (op.type === 'set') {
          batch.set(op.ref, op.data);
        } else {
          batch.update(op.ref, op.data);
        }
      }
      await batch.commit();
    }
  }

  const elapsedMs = Number((performance.now() - startMs).toFixed(2));
  const avgMsPerReading =
    items.length > 0 ? Number((elapsedMs / items.length).toFixed(2)) : 0;

  return {
    results,
    metrics: {
      elapsedMs,
      avgMsPerReading,
      inserted,
      deduplicated,
      alertsCreated,
    },
  };
}

/**
 * Verifica la autenticidad HMAC-SHA-256 de las mediciones almacenadas en Firestore.
 */
export async function verifyTelemetryBatch(
  medicionIds: string[],
  hmacSecret: string,
): Promise<Record<string, boolean>> {
  const firestore = getAdminFirestore();
  const uniqueIds = Array.from(new Set(medicionIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    return {};
  }

  const refs = uniqueIds.map((id) => firestore.collection('mediciones').doc(id));
  const snapshots = await firestore.getAll(...refs);
  const verificationMap: Record<string, boolean> = {};

  for (const docSnap of snapshots) {
    if (!docSnap.exists) {
      verificationMap[docSnap.id] = false;
      continue;
    }

    const data = docSnap.data() ?? {};
    const payload: TelemetryCanonicalPayload = {
      id_sistema: String(data.id_sistema ?? ''),
      id_dispositivo: String(data.id_dispositivo ?? ''),
      id_sensor: String(data.id_sensor ?? ''),
      tipo_variable: String(data.tipo_variable ?? ''),
      valor: Number(data.valor),
      unidad: String(data.unidad ?? ''),
      timestamp: String(data.timestamp ?? ''),
      estado_conexion: String(data.estado_conexion ?? ''),
      alerta: Boolean(data.alerta),
    };

    const providedHex = String(data.hash_integridad ?? '');
    verificationMap[docSnap.id] =
      Number.isFinite(payload.valor) && verifyTelemetryHmac(payload, providedHex, hmacSecret);
  }

  return verificationMap;
}
