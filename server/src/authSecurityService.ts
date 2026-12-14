import crypto from 'node:crypto';
import {
  buildServerAuditEntry,
  computeAuditHmac,
  sanitizeAuditDetail,
  type AuditCanonicalPayload,
} from './auditEngine.js';
import { getAdminFirestore, type AuthenticatedUser } from './authMiddleware.js';

export const DEFAULT_MAX_FAILED_ATTEMPTS = 5;
export const DEFAULT_LOCKOUT_MINUTES = 15;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_EMAIL_LENGTH = 254;
const MAX_REASON_LENGTH = 120;

export interface AuthSecurityPolicy {
  maxFailedAttempts: number;
  lockoutMinutes: number;
}

export interface LockoutRecord {
  failedAttempts: number;
  lockedUntilMs: number | null;
  lastFailedAtMs: number;
}

export interface LockoutStatus {
  locked: boolean;
  remainingSeconds: number;
  failedAttempts: number;
  maxAttempts: number;
}

export function normalizeAndValidateEmail(rawEmail: unknown): string {
  if (typeof rawEmail !== 'string') {
    throw new Error('Correo electrónico requerido.');
  }
  const normalized = rawEmail.trim().toLowerCase();
  if (normalized.length === 0 || normalized.length > MAX_EMAIL_LENGTH || !EMAIL_REGEX.test(normalized)) {
    throw new Error('Formato de correo electrónico inválido.');
  }
  return normalized;
}

export function sanitizeLoginReason(rawReason: unknown): string {
  if (typeof rawReason !== 'string') {
    return 'Credenciales inválidas';
  }
  const cleaned = sanitizeAuditDetail(rawReason).slice(0, MAX_REASON_LENGTH);
  return cleaned || 'Credenciales inválidas';
}

export function hashEmailKey(normalizedEmail: string): string {
  return crypto.createHash('sha256').update(normalizedEmail, 'utf8').digest('hex');
}

export function computeLockoutStatus(
  record: LockoutRecord | null,
  policy: AuthSecurityPolicy,
  nowMs: number,
): LockoutStatus {
  if (!record) {
    return {
      locked: false,
      remainingSeconds: 0,
      failedAttempts: 0,
      maxAttempts: policy.maxFailedAttempts,
    };
  }

  if (record.lockedUntilMs !== null && nowMs < record.lockedUntilMs) {
    const remainingSeconds = Math.max(1, Math.ceil((record.lockedUntilMs - nowMs) / 1000));
    return {
      locked: true,
      remainingSeconds,
      failedAttempts: record.failedAttempts,
      maxAttempts: policy.maxFailedAttempts,
    };
  }

  // Si el bloqueo ya expiró, el contador vuelve a 0
  if (record.lockedUntilMs !== null && nowMs >= record.lockedUntilMs) {
    return {
      locked: false,
      remainingSeconds: 0,
      failedAttempts: 0,
      maxAttempts: policy.maxFailedAttempts,
    };
  }

  return {
    locked: false,
    remainingSeconds: 0,
    failedAttempts: record.failedAttempts,
    maxAttempts: policy.maxFailedAttempts,
  };
}

export function applyFailedAttempt(
  existing: LockoutRecord | null,
  policy: AuthSecurityPolicy,
  nowMs: number,
): { nextRecord: LockoutRecord; status: LockoutStatus; justLocked: boolean } {
  const currentStatus = computeLockoutStatus(existing, policy, nowMs);
  if (currentStatus.locked) {
    return {
      nextRecord: existing!,
      status: currentStatus,
      justLocked: false,
    };
  }

  const nextAttempts = currentStatus.failedAttempts + 1;
  const reachedLimit = nextAttempts >= policy.maxFailedAttempts;
  const lockedUntilMs = reachedLimit ? nowMs + policy.lockoutMinutes * 60_000 : null;

  const nextRecord: LockoutRecord = {
    failedAttempts: nextAttempts,
    lockedUntilMs,
    lastFailedAtMs: nowMs,
  };

  return {
    nextRecord,
    status: computeLockoutStatus(nextRecord, policy, nowMs),
    justLocked: reachedLimit,
  };
}

export async function getAuthSecurityPolicy(): Promise<AuthSecurityPolicy> {
  const firestore = getAdminFirestore();
  try {
    const docSnap = await firestore.collection('configuraciones').doc('seguridad_auth').get();
    if (!docSnap.exists) {
      return {
        maxFailedAttempts: DEFAULT_MAX_FAILED_ATTEMPTS,
        lockoutMinutes: DEFAULT_LOCKOUT_MINUTES,
      };
    }

    const data = docSnap.data() ?? {};
    const maxRaw = Number(data.max_intentos_fallidos);
    const lockRaw = Number(data.tiempo_bloqueo_minutos);

    return {
      maxFailedAttempts:
        Number.isInteger(maxRaw) && maxRaw >= 1 && maxRaw <= 50
          ? maxRaw
          : DEFAULT_MAX_FAILED_ATTEMPTS,
      lockoutMinutes:
        Number.isFinite(lockRaw) && lockRaw >= 1 && lockRaw <= 1440
          ? lockRaw
          : DEFAULT_LOCKOUT_MINUTES,
    };
  } catch {
    return {
      maxFailedAttempts: DEFAULT_MAX_FAILED_ATTEMPTS,
      lockoutMinutes: DEFAULT_LOCKOUT_MINUTES,
    };
  }
}

export async function checkAccountLoginStatus(rawEmail: unknown): Promise<LockoutStatus> {
  const email = normalizeAndValidateEmail(rawEmail);
  const policy = await getAuthSecurityPolicy();
  const firestore = getAdminFirestore();
  const docSnap = await firestore.collection('auth_lockouts').doc(hashEmailKey(email)).get();

  const record: LockoutRecord | null = docSnap.exists
    ? {
        failedAttempts: Number(docSnap.data()?.failedAttempts ?? 0),
        lockedUntilMs:
          typeof docSnap.data()?.lockedUntilMs === 'number'
            ? (docSnap.data()?.lockedUntilMs as number)
            : null,
        lastFailedAtMs: Number(docSnap.data()?.lastFailedAtMs ?? 0),
      }
    : null;

  return computeLockoutStatus(record, policy, Date.now());
}

export async function recordAccountLoginFailure(
  rawEmail: unknown,
  rawReason: unknown,
  clientIp: string,
  auditHmacSecret: string,
): Promise<LockoutStatus> {
  const email = normalizeAndValidateEmail(rawEmail);
  const reason = sanitizeLoginReason(rawReason);
  const policy = await getAuthSecurityPolicy();
  const firestore = getAdminFirestore();
  const lockoutRef = firestore.collection('auth_lockouts').doc(hashEmailKey(email));
  const nowMs = Date.now();

  const outcome = await firestore.runTransaction(async (tx) => {
    const snap = await tx.get(lockoutRef);
    const existing: LockoutRecord | null = snap.exists
      ? {
          failedAttempts: Number(snap.data()?.failedAttempts ?? 0),
          lockedUntilMs:
            typeof snap.data()?.lockedUntilMs === 'number'
              ? (snap.data()?.lockedUntilMs as number)
              : null,
          lastFailedAtMs: Number(snap.data()?.lastFailedAtMs ?? 0),
        }
      : null;

    const result = applyFailedAttempt(existing, policy, nowMs);
    tx.set(lockoutRef, {
      ...result.nextRecord,
      emailHash: hashEmailKey(email),
    });
    return result;
  });

  const timestamp = new Date(nowMs).toISOString();
  const safeIp = sanitizeAuditDetail(clientIp || 'desconocida').slice(0, 64);

  const failPayload: AuditCanonicalPayload = {
    uid: 'NO_AUTENTICADO',
    email,
    rol: 'No autenticado',
    accion: 'LOGIN_FALLIDO',
    detalle: `Intento fallido (${outcome.status.failedAttempts}/${outcome.status.maxAttempts}) desde IP ${safeIp}: ${reason}`,
    timestamp,
  };

  await firestore.collection('audit_logs').add({
    ...failPayload,
    hash_evento: computeAuditHmac(failPayload, auditHmacSecret),
  });

  if (outcome.justLocked) {
    const lockPayload: AuditCanonicalPayload = {
      uid: 'NO_AUTENTICADO',
      email,
      rol: 'No autenticado',
      accion: 'CUENTA_BLOQUEADA',
      detalle: `Cuenta bloqueada temporalmente por ${policy.lockoutMinutes} min tras ${outcome.status.failedAttempts} intentos fallidos (IP ${safeIp})`,
      timestamp,
    };

    await firestore.collection('audit_logs').add({
      ...lockPayload,
      hash_evento: computeAuditHmac(lockPayload, auditHmacSecret),
    });
  }

  return outcome.status;
}

export async function clearAccountLoginFailures(rawEmail: unknown): Promise<void> {
  const email = normalizeAndValidateEmail(rawEmail);
  const firestore = getAdminFirestore();
  await firestore.collection('auth_lockouts').doc(hashEmailKey(email)).delete();
}

export const MIN_POLICY_ATTEMPTS = 3;
export const MAX_POLICY_ATTEMPTS = 15;
export const MIN_POLICY_LOCKOUT_MINUTES = 1;
export const MAX_POLICY_LOCKOUT_MINUTES = 120;

export interface SecurityPolicyConfig {
  max_intentos_fallidos: number;
  tiempo_bloqueo_minutos: number;
  updated_at?: string;
  updated_by?: string;
}

export function validateSecurityPolicyInput(
  rawMaxAttempts: unknown,
  rawLockoutMinutes: unknown,
): { max_intentos_fallidos: number; tiempo_bloqueo_minutos: number } {
  if (
    typeof rawMaxAttempts !== 'number' ||
    !Number.isInteger(rawMaxAttempts) ||
    rawMaxAttempts < MIN_POLICY_ATTEMPTS ||
    rawMaxAttempts > MAX_POLICY_ATTEMPTS
  ) {
    throw new Error(
      `max_intentos_fallidos debe ser un entero entre ${MIN_POLICY_ATTEMPTS} y ${MAX_POLICY_ATTEMPTS}.`,
    );
  }

  if (
    typeof rawLockoutMinutes !== 'number' ||
    !Number.isInteger(rawLockoutMinutes) ||
    rawLockoutMinutes < MIN_POLICY_LOCKOUT_MINUTES ||
    rawLockoutMinutes > MAX_POLICY_LOCKOUT_MINUTES
  ) {
    throw new Error(
      `tiempo_bloqueo_minutos debe ser un entero entre ${MIN_POLICY_LOCKOUT_MINUTES} y ${MAX_POLICY_LOCKOUT_MINUTES}.`,
    );
  }

  return {
    max_intentos_fallidos: rawMaxAttempts,
    tiempo_bloqueo_minutos: rawLockoutMinutes,
  };
}

export async function getAdminSecurityPolicy(): Promise<SecurityPolicyConfig> {
  const firestore = getAdminFirestore();
  const docSnap = await firestore.collection('configuraciones').doc('seguridad_auth').get();
  if (!docSnap.exists) {
    return {
      max_intentos_fallidos: DEFAULT_MAX_FAILED_ATTEMPTS,
      tiempo_bloqueo_minutos: DEFAULT_LOCKOUT_MINUTES,
    };
  }

  const data = docSnap.data() ?? {};
  const policy = await getAuthSecurityPolicy();
  return {
    max_intentos_fallidos: policy.maxFailedAttempts,
    tiempo_bloqueo_minutos: policy.lockoutMinutes,
    updated_at: typeof data.updated_at === 'string' ? data.updated_at : undefined,
    updated_by: typeof data.updated_by === 'string' ? data.updated_by : undefined,
  };
}

export async function updateAdminSecurityPolicy(
  actor: AuthenticatedUser,
  rawMaxAttempts: unknown,
  rawLockoutMinutes: unknown,
  auditHmacSecret: string,
): Promise<SecurityPolicyConfig> {
  const validated = validateSecurityPolicyInput(rawMaxAttempts, rawLockoutMinutes);
  const firestore = getAdminFirestore();
  const nowIso = new Date().toISOString();

  const nextDoc: SecurityPolicyConfig = {
    ...validated,
    updated_at: nowIso,
    updated_by: actor.email || actor.uid,
  };

  const detalle = `Política de bloqueo actualizada: máx. ${validated.max_intentos_fallidos} intentos, bloqueo ${validated.tiempo_bloqueo_minutos} min`;
  const auditEntry = buildServerAuditEntry(
    actor,
    'ACTUALIZAR_POLITICA_SEGURIDAD',
    detalle,
    auditHmacSecret,
  );

  const batch = firestore.batch();
  batch.set(firestore.collection('configuraciones').doc('seguridad_auth'), nextDoc, {
    merge: true,
  });
  batch.set(firestore.collection('audit_logs').doc(), auditEntry);
  await batch.commit();

  return nextDoc;
}
