import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { buildServerAuditEntry } from './auditEngine.js';
import { getAdminFirestore, type AuthenticatedUser } from './authMiddleware.js';

const DEVICE_SALT_BYTES = 16;
const HEX_64_REGEX = /^[a-f0-9]{64}$/;

export type DeviceStatus = 'Activo' | 'Revocado';

export interface DeviceRecord {
  id_dispositivo: string;
  id_sistema: string;
  nombre: string;
  estado: DeviceStatus;
  api_key_hash: string;
  fecha_creacion: string;
  ultima_comunicacion: string;
}

export interface AuthenticatedDevice {
  id_dispositivo: string;
  id_sistema: string;
  nombre: string;
  estado: DeviceStatus;
}

export interface DeviceAuthenticatedRequest extends Request {
  iotDevice?: AuthenticatedDevice;
}

export class DeviceConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeviceConflictError';
  }
}

export class DeviceScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeviceScopeError';
  }
}

export function hashDeviceApiKey(apiKey: string, pepperSecret: string): string {
  const saltHex = crypto.randomBytes(DEVICE_SALT_BYTES).toString('hex');
  const digestHex = crypto
    .createHmac('sha256', `${pepperSecret}:${saltHex}`)
    .update(apiKey, 'utf8')
    .digest('hex');
  return `${saltHex}:${digestHex}`;
}

export function verifyDeviceApiKeyHash(
  apiKey: string,
  storedHash: string,
  pepperSecret: string,
): boolean {
  if (typeof apiKey !== 'string' || apiKey.length === 0 || typeof storedHash !== 'string') {
    return false;
  }

  const parts = storedHash.split(':');
  if (parts.length !== 2) {
    return false;
  }

  const [saltHex, expectedHex] = parts;
  if (!/^[a-f0-9]{32}$/.test(saltHex) || !HEX_64_REGEX.test(expectedHex)) {
    return false;
  }

  const actualHex = crypto
    .createHmac('sha256', `${pepperSecret}:${saltHex}`)
    .update(apiKey, 'utf8')
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = Buffer.from(actualHex, 'hex');

  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function assertDeviceAuthState(
  record: DeviceRecord | null,
  apiKey: string,
  pepperSecret: string,
): AuthenticatedDevice {
  if (!record) {
    throw new Error('Dispositivo IoT no registrado.');
  }
  if (record.estado !== 'Activo') {
    throw new Error('Dispositivo IoT revocado o inactivo.');
  }
  if (!verifyDeviceApiKeyHash(apiKey, record.api_key_hash, pepperSecret)) {
    throw new Error('Credencial de dispositivo IoT inválida.');
  }

  return {
    id_dispositivo: record.id_dispositivo,
    id_sistema: record.id_sistema,
    nombre: record.nombre,
    estado: record.estado,
  };
}

export function assertSensorMatchesDeviceScope(
  sensor: { id_sistema: string; id_dispositivo: string },
  scope: { id_sistema: string; id_dispositivo: string },
): void {
  if (
    sensor.id_dispositivo !== scope.id_dispositivo ||
    sensor.id_sistema !== scope.id_sistema
  ) {
    throw new DeviceScopeError(
      `Acceso denegado: el dispositivo "${scope.id_dispositivo}" (${scope.id_sistema}) no puede reportar datos del dispositivo "${sensor.id_dispositivo}" (${sensor.id_sistema}).`,
    );
  }
}

export async function provisionIotDevice(
  actor: AuthenticatedUser,
  input: { id_dispositivo: string; id_sistema: string; nombre: string },
  pepperSecret: string,
  auditHmacSecret: string,
): Promise<{ device: Omit<DeviceRecord, 'api_key_hash'>; apiKey: string }> {
  const idDispositivo = input.id_dispositivo.trim();
  const idSistema = input.id_sistema.trim();
  const nombre = input.nombre.trim();

  if (!idDispositivo || idDispositivo.length > 100 || idDispositivo.includes('/')) {
    throw new Error('id_dispositivo inválido (1..100 caracteres, sin "/").');
  }
  if (!idSistema || idSistema.length > 100 || idSistema.includes('/')) {
    throw new Error('id_sistema inválido.');
  }
  if (!nombre || nombre.length > 120) {
    throw new Error('nombre inválido (1..120 caracteres).');
  }

  const firestore = getAdminFirestore();

  const instSnap = await firestore.collection('instalaciones').doc(idSistema).get();
  if (!instSnap.exists) {
    const instByField = await firestore
      .collection('instalaciones')
      .where('id_sistema', '==', idSistema)
      .limit(1)
      .get();
    if (instByField.empty) {
      throw new Error(`La instalación "${idSistema}" no existe en Firestore.`);
    }
  }

  const deviceRef = firestore.collection('dispositivos').doc(idDispositivo);
  const existing = await deviceRef.get();
  if (existing.exists) {
    throw new DeviceConflictError(
      `El dispositivo "${idDispositivo}" ya está registrado. Revócalo antes de re-aprovisionar.`,
    );
  }

  const apiKey = crypto.randomBytes(32).toString('hex');
  const apiKeyHash = hashDeviceApiKey(apiKey, pepperSecret);
  const nowIso = new Date().toISOString();

  const docData: DeviceRecord = {
    id_dispositivo: idDispositivo,
    id_sistema: idSistema,
    nombre,
    estado: 'Activo',
    api_key_hash: apiKeyHash,
    fecha_creacion: nowIso,
    ultima_comunicacion: nowIso,
  };

  const auditEntry = buildServerAuditEntry(
    actor,
    'REGISTRAR_DISPOSITIVO_IOT',
    `Dispositivo IoT ${idDispositivo} (${nombre}) aprovisionado para instalación ${idSistema}`,
    auditHmacSecret,
  );

  const batch = firestore.batch();
  batch.set(deviceRef, docData);
  batch.set(firestore.collection('audit_logs').doc(), auditEntry);
  await batch.commit();

  const { api_key_hash: _omitted, ...publicDevice } = docData;
  return { device: publicDevice, apiKey };
}

export async function revokeIotDevice(
  actor: AuthenticatedUser,
  idDispositivo: string,
  auditHmacSecret: string,
): Promise<{ id_dispositivo: string; estado: DeviceStatus }> {
  const cleanId = idDispositivo.trim();
  if (!cleanId || cleanId.includes('/')) {
    throw new Error('id_dispositivo inválido.');
  }

  const firestore = getAdminFirestore();
  const deviceRef = firestore.collection('dispositivos').doc(cleanId);
  const snap = await deviceRef.get();
  if (!snap.exists) {
    throw new Error(`El dispositivo "${cleanId}" no existe.`);
  }

  const auditEntry = buildServerAuditEntry(
    actor,
    'REVOCAR_DISPOSITIVO_IOT',
    `Dispositivo IoT ${cleanId} revocado por Administrador`,
    auditHmacSecret,
  );

  const batch = firestore.batch();
  batch.update(deviceRef, { estado: 'Revocado' });
  batch.set(firestore.collection('audit_logs').doc(), auditEntry);
  await batch.commit();

  return { id_dispositivo: cleanId, estado: 'Revocado' };
}

export function createAuthenticateIotDeviceMiddleware(pepperSecret: string) {
  return async (
    req: DeviceAuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const rawDeviceId = req.header('X-Device-Id')?.trim();
      const rawDeviceKey = req.header('X-Device-Key')?.trim();

      if (!rawDeviceId || !rawDeviceKey || rawDeviceId.includes('/')) {
        res.status(401).json({
          error: 'Cabeceras X-Device-Id y X-Device-Key requeridas para autenticar dispositivo IoT.',
        });
        return;
      }

      const firestore = getAdminFirestore();
      const snap = await firestore.collection('dispositivos').doc(rawDeviceId).get();
      const record = snap.exists ? (snap.data() as DeviceRecord) : null;

      req.iotDevice = assertDeviceAuthState(record, rawDeviceKey, pepperSecret);
      next();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error de autenticación de dispositivo IoT.';
      res.status(401).json({ error: message });
    }
  };
}
