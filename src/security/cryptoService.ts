import { auth } from '../firebase/config';
import type { UserProfile, UserRole } from '../types/auth';

const DEFAULT_CRYPTO_API_URL = 'http://localhost:4000';

export interface CryptoDecryptItemResult {
  ok: boolean;
  value: string;
  keyVersion?: string;
  needsRotation?: boolean;
}

export interface CryptoServiceStatus {
  activeVersion: string;
  supportedVersions: string[];
  algorithm: string;
  kdf: string;
  iterations: number;
  saltBytes: number;
  ivBytes: number;
}

export interface CryptoRotateResult {
  activeVersion: string;
  inspected: number;
  rotated: number;
}

function getSubtleCrypto(): SubtleCrypto {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.subtle) {
    throw new Error('Web Crypto API (crypto.subtle) no está disponible en este entorno.');
  }
  return cryptoApi.subtle;
}

function getCryptoApiBaseUrl(): string {
  const configured = import.meta.env.VITE_CRYPTO_API_URL;
  if (typeof configured === 'string' && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, '');
  }
  return DEFAULT_CRYPTO_API_URL;
}

async function getBearerToken(): Promise<string> {
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new Error('Debes iniciar sesión para ejecutar operaciones criptográficas en el servidor.');
  }
  return currentUser.getIdToken();
}

async function callCryptoApi<TResponse>(
  path: string,
  options: { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown },
): Promise<TResponse> {
  const token = await getBearerToken();
  const baseUrl = getCryptoApiBaseUrl();

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: options.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new Error(
      `No se pudo conectar con el servicio criptográfico del servidor (${baseUrl}).`,
    );
  }

  const data = (await response.json().catch(() => null)) as
    | (TResponse & { error?: string })
    | null;

  if (!response.ok) {
    throw new Error(
      data?.error || `Error del servicio criptográfico (HTTP ${response.status}).`,
    );
  }

  if (!data) {
    throw new Error('Respuesta vacía del servicio criptográfico.');
  }

  return data;
}

/**
 * Solicita al servidor el cifrado AES-256-GCM de campos sensibles con la clave activa.
 * Solo usuarios con rol Administrador están autorizados por el backend.
 */
export async function encryptSensitiveFields(
  items: string[],
): Promise<{ encrypted: string[]; keyVersion: string }> {
  if (items.length === 0) {
    return { encrypted: [], keyVersion: '' };
  }
  return callCryptoApi<{ encrypted: string[]; keyVersion: string }>('/api/crypto/encrypt', {
    method: 'POST',
    body: { items },
  });
}

/**
 * Solicita al servidor el descifrado de payloads versionados (`v<N>:salt:iv:cipher`).
 * Solo usuarios autenticados con perfil autorizado pueden descifrar.
 */
export async function decryptSensitiveFields(
  payloads: string[],
): Promise<CryptoDecryptItemResult[]> {
  if (payloads.length === 0) {
    return [];
  }
  const result = await callCryptoApi<{ decrypted: CryptoDecryptItemResult[] }>(
    '/api/crypto/decrypt',
    {
      method: 'POST',
      body: { payloads },
    },
  );
  return result.decrypted;
}

export async function getCryptoServiceStatus(): Promise<CryptoServiceStatus> {
  return callCryptoApi<CryptoServiceStatus>('/api/crypto/status', { method: 'GET' });
}

export async function rotateServerMasterKeys(): Promise<CryptoRotateResult> {
  return callCryptoApi<CryptoRotateResult>('/api/crypto/rotate', {
    method: 'POST',
    body: {},
  });
}

export interface TelemetryIngestInput {
  id_sensor: string;
  valor: number;
  timestamp?: string;
  estado_conexion?: 'En línea' | 'Sincronizado Offline';
  client_event_id?: string;
}

export interface IngestBatchMetrics {
  elapsedMs: number;
  avgMsPerReading: number;
  inserted: number;
  deduplicated: number;
  alertsCreated: number;
}

export async function ingestTelemetryBatchWithMetrics<TResult>(
  measurements: TelemetryIngestInput[],
): Promise<{ results: TResult[]; metrics: IngestBatchMetrics }> {
  if (measurements.length === 0) {
    return {
      results: [],
      metrics: {
        elapsedMs: 0,
        avgMsPerReading: 0,
        inserted: 0,
        deduplicated: 0,
        alertsCreated: 0,
      },
    };
  }
  return callCryptoApi<{ results: TResult[]; metrics: IngestBatchMetrics }>(
    '/api/telemetry/ingest',
    {
      method: 'POST',
      body: { measurements },
    },
  );
}

export async function ingestTelemetryMeasurements<TResult>(
  measurements: TelemetryIngestInput[],
): Promise<TResult[]> {
  const response = await ingestTelemetryBatchWithMetrics<TResult>(measurements);
  return response.results;
}

export async function verifyTelemetrySignatures(
  medicionIds: string[],
): Promise<Record<string, boolean>> {
  if (medicionIds.length === 0) {
    return {};
  }
  const response = await callCryptoApi<{ results: Record<string, boolean> }>(
    '/api/telemetry/verify',
    {
      method: 'POST',
      body: { medicionIds },
    },
  );
  return response.results;
}

export async function postServerAuditEvent<TEntry>(
  accion: string,
  detalle: string,
): Promise<TEntry> {
  const response = await callCryptoApi<{ entry: TEntry }>('/api/audit/events', {
    method: 'POST',
    body: { accion, detalle },
  });
  return response.entry;
}

export async function verifyAuditLogSignatures(
  logIds: string[],
): Promise<Record<string, boolean>> {
  if (logIds.length === 0) {
    return {};
  }
  const response = await callCryptoApi<{ results: Record<string, boolean> }>(
    '/api/audit/verify',
    {
      method: 'POST',
      body: { logIds },
    },
  );
  return response.results;
}

export interface AccountLockoutStatus {
  locked: boolean;
  remainingSeconds: number;
  failedAttempts: number;
  maxAttempts: number;
}

async function callPublicAuthApi<TResponse>(
  path: string,
  body: unknown,
): Promise<TResponse | null> {
  const baseUrl = getCryptoApiBaseUrl();
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return null;
  }

  const data = (await response.json().catch(() => null)) as
    | (TResponse & { error?: string })
    | null;

  if (response.status === 429) {
    throw new Error(
      data?.error || 'Demasiadas solicitudes desde esta IP. Intenta nuevamente más tarde.',
    );
  }

  if (!response.ok || !data) {
    return null;
  }

  return data;
}

export async function checkAccountLoginStatus(
  email: string,
): Promise<AccountLockoutStatus | null> {
  return callPublicAuthApi<AccountLockoutStatus>('/api/auth/login-status', { email });
}

export async function reportAccountLoginFailure(
  email: string,
  reason: string,
): Promise<AccountLockoutStatus | null> {
  return callPublicAuthApi<AccountLockoutStatus>('/api/auth/login-failure', { email, reason });
}

export async function reportAccountLoginSuccess(): Promise<void> {
  await callCryptoApi<{ ok: boolean }>('/api/auth/login-success', {
    method: 'POST',
    body: {},
  });
}

export async function callServerCrudApi<TResponse>(
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<TResponse> {
  return callCryptoApi<TResponse>(path, { method, body });
}

export interface AdminSecurityPolicy {
  max_intentos_fallidos: number;
  tiempo_bloqueo_minutos: number;
  updated_at?: string;
  updated_by?: string;
}

export async function fetchAdminSecurityPolicy(): Promise<AdminSecurityPolicy> {
  return callCryptoApi<AdminSecurityPolicy>('/api/admin/security-policy', {
    method: 'GET',
  });
}

export async function saveAdminSecurityPolicy(
  max_intentos_fallidos: number,
  tiempo_bloqueo_minutos: number,
): Promise<AdminSecurityPolicy> {
  return callCryptoApi<AdminSecurityPolicy>('/api/admin/security-policy', {
    method: 'PUT',
    body: { max_intentos_fallidos, tiempo_bloqueo_minutos },
  });
}

export async function fetchAdminUsers(): Promise<UserProfile[]> {
  const response = await callCryptoApi<{ users: UserProfile[] }>('/api/admin/users', {
    method: 'GET',
  });
  return response.users;
}

export async function updateAdminUserRole(
  targetUid: string,
  rol: UserRole,
): Promise<{ uid: string; previousRol: UserRole; rol: UserRole; updatedBy: string }> {
  return callCryptoApi<{
    uid: string;
    previousRol: UserRole;
    rol: UserRole;
    updatedBy: string;
  }>(`/api/admin/users/${encodeURIComponent(targetUid)}/role`, {
    method: 'PATCH',
    body: { rol },
  });
}

export async function updateAdminUserAssignments(
  targetUid: string,
  instalaciones_asignadas: string[],
  cultivos_asignados: string[],
): Promise<{
  uid: string;
  instalaciones_asignadas: string[];
  cultivos_asignados: string[];
  updatedBy: string;
}> {
  return callCryptoApi<{
    uid: string;
    instalaciones_asignadas: string[];
    cultivos_asignados: string[];
    updatedBy: string;
  }>(`/api/admin/users/${encodeURIComponent(targetUid)}/assignments`, {
    method: 'PATCH',
    body: { instalaciones_asignadas, cultivos_asignados },
  });
}

/**
 * Genera el digest hexadecimal en minúsculas usando SHA-256.
 */
export async function generateSHA256Hash(payload: string): Promise<string> {
  const subtle = getSubtleCrypto();
  const data = new TextEncoder().encode(payload);
  const digestBuffer = await subtle.digest('SHA-256', data);
  const digestBytes = new Uint8Array(digestBuffer);

  return Array.from(digestBytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Sanitiza entradas de texto eliminando etiquetas HTML (<[^>]*>),
 * caracteres peligrosos (<, >, ", ', /) y espacios extremos.
 */
export function sanitizeInput(input: string): string {
  if (typeof input !== 'string') {
    return '';
  }

  let cleaned = input;
  let previous: string;
  do {
    previous = cleaned;
    cleaned = cleaned.replace(/<[^>]*>/g, '');
  } while (cleaned !== previous);

  return cleaned.replace(/[<>"'/]/g, '').trim();
}
