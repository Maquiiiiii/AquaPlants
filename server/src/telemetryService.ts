import { getAdminFirestore } from './authMiddleware.js';
import { assertSensorMatchesDeviceScope } from './deviceAuthService.js';
import { validateTelemetryDomain } from './domainValidation.js';
import {
  computeTelemetryHmac,
  verifyTelemetryHmac,
  type TelemetryCanonicalPayload,
} from './hmacEngine.js';

export type EstadoMedicion = 'En línea' | 'Sincronizado Offline';
export type NivelAlerta = 'Crítica' | 'Advertencia';

export interface IngestMeasurementInput {
  id_sensor: string;
  valor: number;
  timestamp?: string;
  estado_conexion?: EstadoMedicion;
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
}

function evaluarUmbralSensor(
  sensor: SensorDoc,
  valor: number,
): { umbralSuperado: string; nivel: NivelAlerta; mensaje: string } | null {
  const belowMin = valor < sensor.umbral_min;
  const aboveMax = valor > sensor.umbral_max;

  if (!belowMin && !aboveMax) {
    return null;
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

export interface DeviceIngestScope {
  id_dispositivo: string;
  id_sistema: string;
}

/**
 * Procesa, firma con HMAC-SHA-256 y persiste un lote de mediciones IoT usando Firebase Admin SDK.
 */
export async function ingestTelemetryBatch(
  items: IngestMeasurementInput[],
  hmacSecret: string,
  deviceScope?: DeviceIngestScope,
): Promise<IngestItemResult[]> {
  const firestore = getAdminFirestore();

  const uniqueSensorCodes = Array.from(new Set(items.map((item) => item.id_sensor.trim())));
  const sensorCache = new Map<string, SensorDoc>();

  for (const code of uniqueSensorCodes) {
    const snap = await firestore
      .collection('sensores')
      .where('id_sensor', '==', code)
      .limit(1)
      .get();

    if (snap.empty) {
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
  }

  const batch = firestore.batch();
  const results: IngestItemResult[] = [];
  const latestSystemTimestamp = new Map<string, string>();

  for (const item of items) {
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
    const medicionRef = firestore.collection('mediciones').doc();
    const medicionDoc = {
      ...canonicalPayload,
      hash_integridad: hashIntegridad,
    };
    batch.set(medicionRef, medicionDoc);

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
      batch.set(alertaRef, alertaDoc);
      alertaCreada = { id: alertaRef.id, ...alertaDoc };
    }

    const prevTs = latestSystemTimestamp.get(sensor.id_sistema);
    if (!prevTs || timestamp > prevTs) {
      latestSystemTimestamp.set(sensor.id_sistema, timestamp);
    }

    results.push({
      medicion: { id: medicionRef.id, ...medicionDoc },
      alertaCreada,
    });
  }

  for (const [idSistema, timestamp] of latestSystemTimestamp.entries()) {
    const instSnap = await firestore
      .collection('instalaciones')
      .where('id_sistema', '==', idSistema)
      .limit(1)
      .get();

    if (!instSnap.empty) {
      batch.update(instSnap.docs[0].ref, {
        ultima_comunicacion: timestamp,
        estado_conexion: 'En línea',
      });
    }
  }

  if (deviceScope) {
    const latestDeviceTs =
      latestSystemTimestamp.get(deviceScope.id_sistema) ?? new Date().toISOString();
    batch.update(firestore.collection('dispositivos').doc(deviceScope.id_dispositivo), {
      ultima_comunicacion: latestDeviceTs,
    });
  }

  await batch.commit();
  return results;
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
