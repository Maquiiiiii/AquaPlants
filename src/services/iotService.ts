import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  updateDoc,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { logAuditEvent } from '../security/auditService';
import {
  ingestTelemetryBatchWithMetrics,
  ingestTelemetryMeasurements,
  sanitizeInput,
  type TelemetryIngestInput,
} from '../security/cryptoService';
import {
  decryptOfflinePayload,
  encryptOfflinePayload,
} from '../security/offlineCrypto';
import { chunkQueryIds, type AccessScope, type CrudActor } from './crudService';
import {
  CAUSAS_RAIZ_ALERTA,
  ESTADOS_ALERTA,
  ESTADOS_MEDICION,
  NIVELES_ALERTA,
  TIPOS_VARIABLE,
  type Alerta,
  type CausaRaizAlerta,
  type EstadoAlerta,
  type EstadoMedicion,
  type Medicion,
  type NivelAlerta,
  type Sensor,
  type StressTestResult,
  type TipoVariable,
} from '../types/domain';

const OFFLINE_QUEUE_STORAGE_KEY = 'aquaplants_offline_queue_v1';
const OFFLINE_SYNC_BATCH_LIMIT = 100;
const STRESS_TEST_TOTAL = 50;

interface OfflineMedicionPayload {
  client_event_id?: string;
  id_sistema: string;
  id_dispositivo: string;
  id_sensor: string;
  valor: number;
  timestamp: string;
}

function generateClientEventId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export interface ProcesarMedicionInput {
  id_sensor: string;
  valor: number;
  timestamp?: string;
  estado_conexion?: EstadoMedicion;
}

export interface ProcesarMedicionResult {
  medicion: Medicion;
  alertaCreada: Alerta | null;
}

export interface SincronizacionOfflineResult {
  sincronizadas: number;
  fallidas: number;
  alertasGeneradas: number;
}

function requireFirestore() {
  if (!db) {
    throw new Error('Cloud Firestore no está configurado.');
  }
  return db;
}

function isValidEnum<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

export function generarValorNormalAleatorio(umbralMin: number, umbralMax: number): number {
  return Number((umbralMin + Math.random() * (umbralMax - umbralMin)).toFixed(2));
}

/**
 * Envía una medición IoT al backend (`/api/telemetry/ingest`) para validación,
 * evaluación de umbrales, firma HMAC-SHA-256 y persistencia en Firestore.
 */
export async function procesarMedicion(
  input: ProcesarMedicionInput,
): Promise<ProcesarMedicionResult> {
  if (typeof input.valor !== 'number' || !Number.isFinite(input.valor)) {
    throw new Error('El valor de la medición debe ser un número finito válido.');
  }

  const results = await ingestTelemetryMeasurements<ProcesarMedicionResult>([
    {
      id_sensor: input.id_sensor,
      valor: input.valor,
      timestamp: input.timestamp,
      estado_conexion: input.estado_conexion ?? 'En línea',
    },
  ]);

  if (!results[0]) {
    throw new Error('El servidor no retornó la medición procesada.');
  }

  return results[0];
}

// ============================================================================
// COLA OFFLINE CIFRADA EN LOCALSTORAGE (AES-GCM)
// ============================================================================

function readEncryptedQueueFromStorage(): string[] {
  try {
    const raw = globalThis.localStorage.getItem(OFFLINE_QUEUE_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0);
  } catch {
    return [];
  }
}

function writeEncryptedQueueToStorage(items: string[]): void {
  if (items.length === 0) {
    globalThis.localStorage.removeItem(OFFLINE_QUEUE_STORAGE_KEY);
    return;
  }
  globalThis.localStorage.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(items));
}

export function obtenerCantidadColaOffline(): number {
  return readEncryptedQueueFromStorage().length;
}

export function obtenerColaOfflineCifrada(): string[] {
  return readEncryptedQueueFromStorage();
}

export async function encolarMedicionOffline(
  sensor: Sensor,
  valor: number,
): Promise<number> {
  if (typeof valor !== 'number' || !Number.isFinite(valor)) {
    throw new Error('El valor de la medición offline debe ser un número finito válido.');
  }

  const payload: OfflineMedicionPayload = {
    client_event_id: generateClientEventId(),
    id_sistema: sensor.id_sistema,
    id_dispositivo: sensor.id_dispositivo,
    id_sensor: sensor.id_sensor,
    valor,
    timestamp: new Date().toISOString(),
  };

  const encrypted = await encryptOfflinePayload(JSON.stringify(payload));
  const currentQueue = readEncryptedQueueFromStorage();
  const updatedQueue = [...currentQueue, encrypted];
  writeEncryptedQueueToStorage(updatedQueue);

  return updatedQueue.length;
}

export async function sincronizarColaOffline(
  actor: CrudActor,
): Promise<SincronizacionOfflineResult> {
  const queue = readEncryptedQueueFromStorage();
  if (queue.length === 0) {
    return { sincronizadas: 0, fallidas: 0, alertasGeneradas: 0 };
  }

  const validInputs: TelemetryIngestInput[] = [];
  const validCiphers: string[] = [];
  const remainingFailed: string[] = [];

  for (const cipherPayload of queue) {
    try {
      const decryptedJson = await decryptOfflinePayload(cipherPayload);
      const parsed = JSON.parse(decryptedJson) as Partial<OfflineMedicionPayload>;

      if (
        typeof parsed.id_sensor !== 'string' ||
        typeof parsed.valor !== 'number' ||
        !Number.isFinite(parsed.valor) ||
        typeof parsed.timestamp !== 'string'
      ) {
        throw new Error('Payload offline descifrado inválido.');
      }

      validInputs.push({
        id_sensor: parsed.id_sensor,
        valor: parsed.valor,
        timestamp: parsed.timestamp,
        estado_conexion: 'Sincronizado Offline',
        client_event_id:
          typeof parsed.client_event_id === 'string' && parsed.client_event_id.length > 0
            ? parsed.client_event_id
            : `${parsed.id_sensor}|${parsed.timestamp}|${parsed.valor}`,
      });
      validCiphers.push(cipherPayload);
    } catch {
      remainingFailed.push(cipherPayload);
    }
  }

  let sincronizadas = 0;
  let fallidas = remainingFailed.length;
  let alertasGeneradas = 0;
  let deduplicadas = 0;

  if (validInputs.length > 0) {
    for (let i = 0; i < validInputs.length; i += OFFLINE_SYNC_BATCH_LIMIT) {
      const inputChunk = validInputs.slice(i, i + OFFLINE_SYNC_BATCH_LIMIT);
      const cipherChunk = validCiphers.slice(i, i + OFFLINE_SYNC_BATCH_LIMIT);
      try {
        const { metrics } = await ingestTelemetryBatchWithMetrics<ProcesarMedicionResult>(inputChunk);
        sincronizadas += metrics.inserted;
        deduplicadas += metrics.deduplicated;
        alertasGeneradas += metrics.alertsCreated;
      } catch {
        fallidas += cipherChunk.length;
        remainingFailed.push(...cipherChunk);
      }
    }
  }

  writeEncryptedQueueToStorage(remainingFailed);

  await logAuditEvent({
    uid: actor.uid,
    email: actor.email,
    rol: actor.rol,
    accion: 'SINCRONIZACION_OFFLINE',
    detalle: `Sincronización offline completada: ${sincronizadas} insertadas, ${deduplicadas} deduplicadas, ${fallidas} fallidas, ${alertasGeneradas} alertas`,
  });

  return { sincronizadas: sincronizadas + deduplicadas, fallidas, alertasGeneradas };
}

// ============================================================================
// PRUEBA DE ESTRÉS (50 MEDICIONES CONSECUTIVAS EN LOTE WRITEBATCH)
// ============================================================================

export async function ejecutarPruebaEstres(
  sensor: Sensor,
  actor: CrudActor,
  onProgress?: (completadas: number, total: number) => void,
): Promise<StressTestResult> {
  const startMs = performance.now();
  const range = Math.max(sensor.umbral_max - sensor.umbral_min, 1);
  const baseEpoch = Date.now();

  const batchInputs: TelemetryIngestInput[] = Array.from({ length: STRESS_TEST_TOTAL }, (_, i) => {
    const isOutOfRange = (i + 1) % 10 === 0;
    const simulatedRaw = isOutOfRange
      ? sensor.umbral_max + Math.max(range * 0.3, 1)
      : sensor.umbral_min + ((i % 9) + 1) * (range / 10);

    return {
      id_sensor: sensor.id_sensor,
      valor: Number(simulatedRaw.toFixed(2)),
      timestamp: new Date(baseEpoch + i).toISOString(),
      estado_conexion: 'En línea',
      client_event_id: generateClientEventId(),
    };
  });

  let exitosas = 0;
  let fallidas = 0;
  let alertasGeneradas = 0;

  try {
    const { metrics } = await ingestTelemetryBatchWithMetrics<ProcesarMedicionResult>(batchInputs);
    exitosas = metrics.inserted + metrics.deduplicated;
    alertasGeneradas = metrics.alertsCreated;
  } catch {
    fallidas = STRESS_TEST_TOTAL;
  }

  onProgress?.(STRESS_TEST_TOTAL, STRESS_TEST_TOTAL);

  const tiempoTotalMs = Number((performance.now() - startMs).toFixed(2));
  const latenciaPromedioMs = Number((tiempoTotalMs / STRESS_TEST_TOTAL).toFixed(2));

  await logAuditEvent({
    uid: actor.uid,
    email: actor.email,
    rol: actor.rol,
    accion: 'PRUEBA_ESTRES_IOT',
    detalle: `Prueba estrés (${STRESS_TEST_TOTAL} mediciones en lote) en ${sensor.id_sensor}: ${exitosas} OK, ${fallidas} fallidas, ${alertasGeneradas} alertas, ${tiempoTotalMs} ms`,
  });

  return {
    totalSolicitadas: STRESS_TEST_TOTAL,
    exitosas,
    fallidas,
    alertasGeneradas,
    tiempoTotalMs,
    latenciaPromedioMs,
    ejecutadaEn: new Date().toISOString(),
  };
}

// ============================================================================
// SUSCRIPCIONES EN TIEMPO REAL Y GESTIÓN DE ALERTAS
// ============================================================================

export function subscribeMediciones(
  maxRecords: number | null,
  onData: (items: Medicion[]) => void,
  onError: (message: string) => void,
  accessScope?: AccessScope | null,
): Unsubscribe {
  if (!db) {
    onError('Firestore no está configurado.');
    return () => {};
  }

  const isAdminScope = !accessScope || accessScope.rol === 'Administrador';
  const sysChunks = isAdminScope ? [] : chunkQueryIds(accessScope?.instalaciones_asignadas ?? []);

  if (!isAdminScope && sysChunks.length === 0) {
    onData([]);
    return () => {};
  }

  const firestore = db;
  const queries = isAdminScope
    ? [
        maxRecords !== null && maxRecords > 0
          ? query(collection(firestore, 'mediciones'), orderBy('timestamp', 'desc'), limit(maxRecords))
          : query(collection(firestore, 'mediciones'), orderBy('timestamp', 'desc')),
      ]
    : sysChunks.map((chunk) =>
        maxRecords !== null && maxRecords > 0
          ? query(collection(firestore, 'mediciones'), where('id_sistema', 'in', chunk), limit(maxRecords))
          : query(collection(firestore, 'mediciones'), where('id_sistema', 'in', chunk)),
      );

  const chunkResults = new Map<number, Medicion[]>();
  const emitMerged = () => {
    const merged = new Map<string, Medicion>();
    for (const list of chunkResults.values()) {
      for (const item of list) {
        merged.set(item.id, item);
      }
    }
    const sorted = Array.from(merged.values()).sort((a, b) =>
      b.timestamp.localeCompare(a.timestamp),
    );
    onData(maxRecords !== null && maxRecords > 0 ? sorted.slice(0, maxRecords) : sorted);
  };

  const unsubs = queries.map((q, chunkIdx) =>
    onSnapshot(
      q,
      (snapshot) => {
        const items: Medicion[] = snapshot.docs.map((docSnap) => {
          const data = docSnap.data();
          const tipo: TipoVariable = isValidEnum(data.tipo_variable, TIPOS_VARIABLE)
            ? data.tipo_variable
            : 'caudal';
          const estado: EstadoMedicion = isValidEnum(data.estado_conexion, ESTADOS_MEDICION)
            ? data.estado_conexion
            : 'En línea';

          return {
            id: docSnap.id,
            id_sistema: String(data.id_sistema ?? ''),
            id_dispositivo: String(data.id_dispositivo ?? ''),
            id_sensor: String(data.id_sensor ?? ''),
            tipo_variable: tipo,
            valor: Number(data.valor ?? 0),
            unidad: String(data.unidad ?? ''),
            timestamp: String(data.timestamp ?? ''),
            estado_conexion: estado,
            alerta: Boolean(data.alerta),
            hash_integridad: String(data.hash_integridad ?? ''),
          };
        });
        chunkResults.set(chunkIdx, items);
        emitMerged();
      },
      (error) => {
        onError(`Error leyendo mediciones en tiempo real: ${error.message}`);
      },
    ),
  );

  return () => {
    unsubs.forEach((unsub) => unsub());
  };
}

export function subscribeAlertas(
  maxRecords: number | null,
  onData: (items: Alerta[]) => void,
  onError: (message: string) => void,
  accessScope?: AccessScope | null,
): Unsubscribe {
  if (!db) {
    onError('Firestore no está configurado.');
    return () => {};
  }

  const isAdminScope = !accessScope || accessScope.rol === 'Administrador';
  const sysChunks = isAdminScope ? [] : chunkQueryIds(accessScope?.instalaciones_asignadas ?? []);

  if (!isAdminScope && sysChunks.length === 0) {
    onData([]);
    return () => {};
  }

  const firestore = db;
  const queries = isAdminScope
    ? [
        maxRecords !== null && maxRecords > 0
          ? query(collection(firestore, 'alertas'), orderBy('timestamp', 'desc'), limit(maxRecords))
          : query(collection(firestore, 'alertas'), orderBy('timestamp', 'desc')),
      ]
    : sysChunks.map((chunk) =>
        maxRecords !== null && maxRecords > 0
          ? query(collection(firestore, 'alertas'), where('id_sistema', 'in', chunk), limit(maxRecords))
          : query(collection(firestore, 'alertas'), where('id_sistema', 'in', chunk)),
      );

  const chunkResults = new Map<number, Alerta[]>();
  const emitMerged = () => {
    const merged = new Map<string, Alerta>();
    for (const list of chunkResults.values()) {
      for (const item of list) {
        merged.set(item.id, item);
      }
    }
    const sorted = Array.from(merged.values()).sort((a, b) =>
      b.timestamp.localeCompare(a.timestamp),
    );
    onData(maxRecords !== null && maxRecords > 0 ? sorted.slice(0, maxRecords) : sorted);
  };

  const unsubs = queries.map((q, chunkIdx) =>
    onSnapshot(
      q,
      (snapshot) => {
        const items: Alerta[] = snapshot.docs.map((docSnap) => mapAlertaDoc(docSnap));
        chunkResults.set(chunkIdx, items);
        emitMerged();
      },
      (error) => {
        onError(`Error leyendo alertas en tiempo real: ${error.message}`);
      },
    ),
  );

  return () => {
    unsubs.forEach((unsub) => unsub());
  };
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

function mapMedicionDoc(docSnap: QueryDocumentSnapshot<DocumentData>): Medicion {
  const data = docSnap.data();
  const tipo: TipoVariable = isValidEnum(data.tipo_variable, TIPOS_VARIABLE)
    ? data.tipo_variable
    : 'caudal';
  const estado: EstadoMedicion = isValidEnum(data.estado_conexion, ESTADOS_MEDICION)
    ? data.estado_conexion
    : 'En línea';

  return {
    id: docSnap.id,
    id_sistema: String(data.id_sistema ?? ''),
    id_dispositivo: String(data.id_dispositivo ?? ''),
    id_sensor: String(data.id_sensor ?? ''),
    tipo_variable: tipo,
    valor: Number(data.valor ?? 0),
    unidad: String(data.unidad ?? ''),
    timestamp: String(data.timestamp ?? ''),
    estado_conexion: estado,
    alerta: Boolean(data.alerta),
    hash_integridad: String(data.hash_integridad ?? ''),
  };
}

function normalizeTimestampToIso(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  if (value && typeof value === 'object') {
    if ('toDate' in value && typeof (value as { toDate: unknown }).toDate === 'function') {
      const date = (value as { toDate: () => Date }).toDate();
      if (!Number.isNaN(date.getTime())) {
        return date.toISOString();
      }
    }
    if ('seconds' in value && typeof (value as { seconds: unknown }).seconds === 'number') {
      const ms = (value as { seconds: number }).seconds * 1000;
      const date = new Date(ms);
      if (!Number.isNaN(date.getTime())) {
        return date.toISOString();
      }
    }
  }
  return undefined;
}

function mapAlertaDoc(docSnap: QueryDocumentSnapshot<DocumentData>): Alerta {
  const data = docSnap.data();
  const nivel: NivelAlerta = isValidEnum(data.nivel, NIVELES_ALERTA)
    ? data.nivel
    : 'Advertencia';
  const estado: EstadoAlerta = isValidEnum(data.estado, ESTADOS_ALERTA)
    ? data.estado
    : 'Activa';
  const causaRaiz: CausaRaizAlerta | undefined = isValidEnum(
    data.causa_raiz,
    CAUSAS_RAIZ_ALERTA,
  )
    ? data.causa_raiz
    : undefined;

  return {
    id: docSnap.id,
    id_sistema: String(data.id_sistema ?? ''),
    id_sensor: String(data.id_sensor ?? ''),
    tipo_variable: String(data.tipo_variable ?? ''),
    valor_registrado: Number(data.valor_registrado ?? 0),
    umbral_superado: String(data.umbral_superado ?? ''),
    mensaje: String(data.mensaje ?? ''),
    nivel,
    estado,
    timestamp: normalizeTimestampToIso(data.timestamp) ?? String(data.timestamp ?? ''),
    ...(causaRaiz ? { causa_raiz: causaRaiz } : {}),
    ...(typeof data.resuelta_por === 'string' ? { resuelta_por: data.resuelta_por } : {}),
    ...(typeof data.resuelta_por_uid === 'string'
      ? { resuelta_por_uid: data.resuelta_por_uid }
      : {}),
    ...(normalizeTimestampToIso(data.resuelta_en)
      ? { resuelta_en: normalizeTimestampToIso(data.resuelta_en) }
      : {}),
    ...(typeof data.accion_correctiva === 'string'
      ? { accion_correctiva: data.accion_correctiva }
      : {}),
  };
}

export async function fetchMedicionesPage(
  pageSize = 25,
  cursor?: QueryDocumentSnapshot<DocumentData> | null,
  accessScope?: AccessScope | null,
): Promise<CursorPage<Medicion>> {
  const firestore = requireFirestore();
  const isAdminScope = !accessScope || accessScope.rol === 'Administrador';
  const assignedSystems = isAdminScope ? [] : (accessScope?.instalaciones_asignadas ?? []);

  if (!isAdminScope && assignedSystems.length === 0) {
    return { items: [], nextCursor: null, hasMore: false };
  }

  const safeLimit = Math.max(1, Math.min(pageSize, 100));
  const constraints = [
    ...(!isAdminScope
      ? [where('id_sistema', 'in', assignedSystems.slice(0, 30))]
      : []),
    orderBy('timestamp', 'desc'),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(safeLimit + 1),
  ];

  const snap = await getDocs(query(collection(firestore, 'mediciones'), ...constraints));
  const hasMore = snap.docs.length > safeLimit;
  const pageDocs = hasMore ? snap.docs.slice(0, safeLimit) : snap.docs;

  return {
    items: pageDocs.map(mapMedicionDoc),
    nextCursor: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
    hasMore,
  };
}

export async function fetchAlertasPage(
  pageSize = 25,
  cursor?: QueryDocumentSnapshot<DocumentData> | null,
  accessScope?: AccessScope | null,
): Promise<CursorPage<Alerta>> {
  const firestore = requireFirestore();
  const isAdminScope = !accessScope || accessScope.rol === 'Administrador';
  const assignedSystems = isAdminScope ? [] : (accessScope?.instalaciones_asignadas ?? []);

  if (!isAdminScope && assignedSystems.length === 0) {
    return { items: [], nextCursor: null, hasMore: false };
  }

  const safeLimit = Math.max(1, Math.min(pageSize, 100));
  const constraints = [
    ...(!isAdminScope
      ? [where('id_sistema', 'in', assignedSystems.slice(0, 30))]
      : []),
    orderBy('timestamp', 'desc'),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(safeLimit + 1),
  ];

  const snap = await getDocs(query(collection(firestore, 'alertas'), ...constraints));
  const hasMore = snap.docs.length > safeLimit;
  const pageDocs = hasMore ? snap.docs.slice(0, safeLimit) : snap.docs;

  return {
    items: pageDocs.map(mapAlertaDoc),
    nextCursor: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
    hasMore,
  };
}

export interface ResolverAlertaInput {
  causa_raiz: CausaRaizAlerta;
  accion_correctiva?: string;
}

export async function resolverAlerta(
  alertaId: string,
  idSensor: string,
  actor: CrudActor,
  resolution: ResolverAlertaInput,
): Promise<void> {
  const firestore = requireFirestore();
  if (!isValidEnum(resolution.causa_raiz, CAUSAS_RAIZ_ALERTA)) {
    throw new Error('Debes seleccionar una causa raíz válida para resolver la alerta.');
  }

  const cleanAction =
    typeof resolution.accion_correctiva === 'string'
      ? sanitizeInput(resolution.accion_correctiva)
      : '';

  if (cleanAction.length > 0 && (cleanAction.length < 5 || cleanAction.length > 300)) {
    throw new Error('La acción correctiva debe tener entre 5 y 300 caracteres.');
  }

  const updatePayload: Record<string, unknown> = {
    estado: 'Resuelta',
    causa_raiz: resolution.causa_raiz,
    resuelta_por: sanitizeInput(actor.email) || actor.uid,
    resuelta_por_uid: actor.uid,
    resuelta_en: serverTimestamp(),
  };

  if (cleanAction.length > 0) {
    updatePayload.accion_correctiva = cleanAction;
  }

  await updateDoc(doc(firestore, 'alertas', alertaId), updatePayload);

  await logAuditEvent({
    uid: actor.uid,
    email: actor.email,
    rol: actor.rol,
    accion: 'RESOLVER_ALERTA',
    detalle: `Alerta ${alertaId} (sensor ${sanitizeInput(idSensor)}) resuelta — Causa raíz: ${resolution.causa_raiz}`,
  });
}

export async function actualizarAccionCorrectivaAlerta(
  alertaId: string,
  idSensor: string,
  accionCorrectiva: string,
  actor: CrudActor,
): Promise<void> {
  const firestore = requireFirestore();
  const cleanAction = sanitizeInput(accionCorrectiva);
  if (cleanAction.length < 5 || cleanAction.length > 300) {
    throw new Error('La acción correctiva debe tener entre 5 y 300 caracteres.');
  }

  await updateDoc(doc(firestore, 'alertas', alertaId), {
    accion_correctiva: cleanAction,
  });

  await logAuditEvent({
    uid: actor.uid,
    email: actor.email,
    rol: actor.rol,
    accion: 'RESOLVER_ALERTA',
    detalle: `Acción correctiva actualizada en alerta ${alertaId} (sensor ${sanitizeInput(idSensor)})`,
  });
}
