import crypto from 'node:crypto';
import { getAdminFirestore, type AuthenticatedUser, type UserRole } from './authMiddleware.js';

const MIN_AUDIT_SECRET_LENGTH = 32;
const HEX_64_REGEX = /^[a-f0-9]{64}$/;
const MAX_DETAIL_LENGTH = 500;

export const CLIENT_AUDIT_ACTION_ROLES = {
  REGISTRO_USUARIO: ['Administrador', 'Supervisor', 'Encargado de cultivo'],
  LOGIN_EXITOSO: ['Administrador', 'Supervisor', 'Encargado de cultivo'],
  LOGOUT: ['Administrador', 'Supervisor', 'Encargado de cultivo'],
  CREAR_INSTALACION: ['Administrador'],
  ACTUALIZAR_INSTALACION: ['Administrador'],
  ELIMINAR_INSTALACION: ['Administrador'],
  CREAR_CULTIVO: ['Administrador'],
  ACTUALIZAR_CULTIVO: ['Administrador'],
  ELIMINAR_CULTIVO: ['Administrador'],
  CREAR_SENSOR: ['Administrador'],
  ACTUALIZAR_SENSOR: ['Administrador'],
  ELIMINAR_SENSOR: ['Administrador'],
  SINCRONIZACION_OFFLINE: ['Administrador'],
  PRUEBA_ESTRES_IOT: ['Administrador'],
  CARGAR_DATOS_SEMILLA: ['Administrador'],
  RESOLVER_ALERTA: ['Administrador', 'Encargado de cultivo'],
  REABRIR_ALERTA: ['Administrador', 'Encargado de cultivo'],
  GENERAR_INFORME_GESTION: ['Administrador', 'Supervisor'],
} as const satisfies Record<string, readonly UserRole[]>;

export type ClientAuditAction = keyof typeof CLIENT_AUDIT_ACTION_ROLES;

export interface AuditCanonicalPayload {
  uid: string;
  email: string;
  rol: string;
  accion: string;
  detalle: string;
  timestamp: string;
}

export interface PersistedAuditEntry extends AuditCanonicalPayload {
  id?: string;
  hash_evento: string;
}

export function loadAuditHmacSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.AUDIT_HMAC_SECRET?.trim();
  if (!secret || secret.length < MIN_AUDIT_SECRET_LENGTH) {
    throw new Error(
      `AUDIT_HMAC_SECRET debe estar configurado en el servidor con al menos ${MIN_AUDIT_SECRET_LENGTH} caracteres.`,
    );
  }
  return secret;
}

export function isAllowedClientAuditAction(accion: unknown): accion is ClientAuditAction {
  return (
    typeof accion === 'string' &&
    Object.prototype.hasOwnProperty.call(CLIENT_AUDIT_ACTION_ROLES, accion)
  );
}

export function canRoleRecordAuditAction(rol: UserRole, accion: ClientAuditAction): boolean {
  const allowedRoles: readonly UserRole[] = CLIENT_AUDIT_ACTION_ROLES[accion];
  return allowedRoles.includes(rol);
}

export function sanitizeAuditDetail(input: string): string {
  if (typeof input !== 'string') {
    return '';
  }
  let cleaned = input;
  let previous: string;
  do {
    previous = cleaned;
    cleaned = cleaned.replace(/<[^>]*>/g, '');
  } while (cleaned !== previous);

  return cleaned.replace(/[<>"'/]/g, '').trim().slice(0, MAX_DETAIL_LENGTH);
}

/**
 * Serialización canónica determinista de un evento de auditoría:
 * `uid|email|rol|accion|detalle|timestamp`
 */
export function serializeAuditCanonical(payload: AuditCanonicalPayload): string {
  return [
    payload.uid,
    payload.email,
    payload.rol,
    payload.accion,
    payload.detalle,
    payload.timestamp,
  ].join('|');
}

export function computeAuditHmac(payload: AuditCanonicalPayload, secret: string): string {
  const canonical = serializeAuditCanonical(payload);
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
}

export function verifyAuditHmac(
  payload: AuditCanonicalPayload,
  providedHex: string,
  secret: string,
): boolean {
  if (typeof providedHex !== 'string' || !HEX_64_REGEX.test(providedHex)) {
    return false;
  }

  const expectedHex = computeAuditHmac(payload, secret);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(providedHex, 'hex');

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function buildServerAuditEntry(
  actor: AuthenticatedUser,
  accion: string,
  detalle: string,
  secret: string,
  timestamp: string = new Date().toISOString(),
): PersistedAuditEntry {
  const cleanDetalle = sanitizeAuditDetail(detalle) || 'Sin detalle';
  const canonicalPayload: AuditCanonicalPayload = {
    uid: actor.uid,
    email: actor.email,
    rol: actor.rol,
    accion,
    detalle: cleanDetalle,
    timestamp,
  };

  return {
    ...canonicalPayload,
    hash_evento: computeAuditHmac(canonicalPayload, secret),
  };
}

export async function recordServerAuditEvent(
  actor: AuthenticatedUser,
  accion: string,
  detalle: string,
  secret: string,
): Promise<PersistedAuditEntry> {
  const firestore = getAdminFirestore();
  const entry = buildServerAuditEntry(actor, accion, detalle, secret);
  const ref = await firestore.collection('audit_logs').add(entry);
  return {
    id: ref.id,
    ...entry,
  };
}

export async function verifyAuditLogsBatch(
  logIds: string[],
  secret: string,
): Promise<Record<string, boolean>> {
  const firestore = getAdminFirestore();
  const uniqueIds = Array.from(new Set(logIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    return {};
  }

  const refs = uniqueIds.map((id) => firestore.collection('audit_logs').doc(id));
  const snapshots = await firestore.getAll(...refs);
  const results: Record<string, boolean> = {};

  for (const docSnap of snapshots) {
    if (!docSnap.exists) {
      results[docSnap.id] = false;
      continue;
    }

    const data = docSnap.data() ?? {};
    const payload: AuditCanonicalPayload = {
      uid: String(data.uid ?? ''),
      email: String(data.email ?? ''),
      rol: String(data.rol ?? ''),
      accion: String(data.accion ?? ''),
      detalle: String(data.detalle ?? ''),
      timestamp: String(data.timestamp ?? ''),
    };

    const providedHex = String(data.hash_evento ?? '');
    results[docSnap.id] = verifyAuditHmac(payload, providedHex, secret);
  }

  return results;
}
