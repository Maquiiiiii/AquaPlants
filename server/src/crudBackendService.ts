import crypto from 'node:crypto';
import { buildServerAuditEntry } from './auditEngine.js';
import { getAdminFirestore, type AuthenticatedUser } from './authMiddleware.js';
import { encryptWithKeyRing, type KeyRing } from './cryptoEngine.js';
import {
  isValidPhysicalRange,
  isValidUnitForVariable,
  isValidVariableType,
} from './domainValidation.js';

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

const ESTADOS_CONEXION = ['En línea', 'Desconectado'] as const;
const ESTADOS_CULTIVO = ['Activo', 'En cosecha', 'Inactivo'] as const;
const ESTADOS_SENSOR = ['Activo', 'Inactivo'] as const;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function requireCleanText(value: unknown, label: string, maxLen = 150): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ValidationError(`El campo "${label}" es obligatorio.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLen) {
    throw new ValidationError(`El campo "${label}" excede el largo máximo (${maxLen}).`);
  }
  return trimmed;
}

export function assertNoSlashDocId(value: unknown, label: string): string {
  const clean = requireCleanText(value, label, 100);
  if (clean.includes('/')) {
    throw new ValidationError(`El campo "${label}" no puede contener el carácter "/".`);
  }
  return clean;
}

export function buildSensorLockId(idSistema: string, tipoVariable: string): string {
  return `${idSistema}__${tipoVariable}`;
}

export function checkInstalacionDeleteDependencies(
  counts: { cultivos: number; sensores: number; dispositivos: number },
  idSistema: string,
): void {
  const blockers: string[] = [];
  if (counts.cultivos > 0) blockers.push(`${counts.cultivos} cultivo(s)`);
  if (counts.sensores > 0) blockers.push(`${counts.sensores} sensor(es)`);
  if (counts.dispositivos > 0) blockers.push(`${counts.dispositivos} dispositivo(s) IoT`);

  if (blockers.length > 0) {
    throw new ConflictError(
      `No se puede eliminar la instalación "${idSistema}" porque tiene dependencias activas: ${blockers.join(', ')}.`,
    );
  }
}

export function computeCultivoLockTransition(
  prev: { id_sistema: string; estado: string } | null,
  next: { id_sistema: string; estado: string } | null,
): { releaseLockId: string | null; acquireLockId: string | null } {
  const prevLock = prev && prev.estado !== 'Inactivo' && prev.id_sistema ? prev.id_sistema : null;
  const nextLock = next && next.estado !== 'Inactivo' && next.id_sistema ? next.id_sistema : null;

  if (prevLock === nextLock) {
    return { releaseLockId: null, acquireLockId: null };
  }
  return { releaseLockId: prevLock, acquireLockId: nextLock };
}

export function computeSensorLockTransition(
  prev: { id_sistema: string; tipo_variable: string } | null,
  next: { id_sistema: string; tipo_variable: string } | null,
): { releaseLockId: string | null; acquireLockId: string | null } {
  const prevLock =
    prev && prev.id_sistema && prev.tipo_variable
      ? buildSensorLockId(prev.id_sistema, prev.tipo_variable)
      : null;
  const nextLock =
    next && next.id_sistema && next.tipo_variable
      ? buildSensorLockId(next.id_sistema, next.tipo_variable)
      : null;

  if (prevLock === nextLock) {
    return { releaseLockId: null, acquireLockId: null };
  }
  return { releaseLockId: prevLock, acquireLockId: nextLock };
}

async function resolveInstalacionRef(idSistema: string) {
  const firestore = getAdminFirestore();
  const byIdRef = firestore.collection('instalaciones').doc(idSistema);
  const byIdSnap = await byIdRef.get();
  if (byIdSnap.exists) {
    return byIdRef;
  }
  const byFieldSnap = await firestore
    .collection('instalaciones')
    .where('id_sistema', '==', idSistema)
    .limit(1)
    .get();
  return byFieldSnap.empty ? null : byFieldSnap.docs[0].ref;
}

// ============================================================================
// INSTALACIONES (TRANSACCIONALES)
// ============================================================================

export async function createInstalacionTx(
  actor: AuthenticatedUser,
  input: { id_sistema?: unknown; nombre?: unknown; ubicacion?: unknown; estado_conexion?: unknown },
  keyRing: KeyRing,
  auditHmacSecret: string,
): Promise<{ id: string }> {
  const idSistema = assertNoSlashDocId(input.id_sistema, 'ID Sistema');
  const nombre = requireCleanText(input.nombre, 'Nombre', 150);
  const ubicacion = requireCleanText(input.ubicacion, 'Ubicación', 500);
  if (
    typeof input.estado_conexion !== 'string' ||
    !(ESTADOS_CONEXION as readonly string[]).includes(input.estado_conexion)
  ) {
    throw new ValidationError('Estado de conexión inválido.');
  }

  const rawToken = `AQP-DEV-${crypto.randomBytes(16).toString('hex').toUpperCase()}`;
  const [ubicacionCifrada, tokenCifrado] = await Promise.all([
    encryptWithKeyRing(ubicacion, keyRing),
    encryptWithKeyRing(rawToken, keyRing),
  ]);

  const firestore = getAdminFirestore();
  const docRef = firestore.collection('instalaciones').doc(idSistema);
  const ultimaComunicacion = new Date().toISOString();

  await firestore.runTransaction(async (tx) => {
    const existingSnap = await tx.get(docRef);
    const dupQuery = await tx.get(
      firestore.collection('instalaciones').where('id_sistema', '==', idSistema).limit(1),
    );
    if (existingSnap.exists || !dupQuery.empty) {
      throw new ConflictError(`El código "${idSistema}" ya existe en instalaciones.`);
    }

    tx.set(docRef, {
      id_sistema: idSistema,
      nombre,
      ubicacion_cifrada: ubicacionCifrada,
      token_dispositivo_cifrado: tokenCifrado,
      estado_conexion: input.estado_conexion,
      ultima_comunicacion: ultimaComunicacion,
    });

    const auditEntry = buildServerAuditEntry(
      actor,
      'CREAR_INSTALACION',
      `Instalación ${idSistema} (${nombre}) creada transaccionalmente con AES-GCM`,
      auditHmacSecret,
    );
    tx.set(firestore.collection('audit_logs').doc(), auditEntry);
  });

  return { id: idSistema };
}

export async function updateInstalacionTx(
  actor: AuthenticatedUser,
  docId: string,
  input: { id_sistema?: unknown; nombre?: unknown; ubicacion?: unknown; estado_conexion?: unknown },
  keyRing: KeyRing,
  auditHmacSecret: string,
): Promise<{ id: string }> {
  const cleanDocId = assertNoSlashDocId(docId, 'ID Documento');
  const idSistema = assertNoSlashDocId(input.id_sistema, 'ID Sistema');
  const nombre = requireCleanText(input.nombre, 'Nombre', 150);
  const ubicacion = requireCleanText(input.ubicacion, 'Ubicación', 500);
  if (
    typeof input.estado_conexion !== 'string' ||
    !(ESTADOS_CONEXION as readonly string[]).includes(input.estado_conexion)
  ) {
    throw new ValidationError('Estado de conexión inválido.');
  }

  const ubicacionCifrada = await encryptWithKeyRing(ubicacion, keyRing);
  const fallbackTokenCipher = await encryptWithKeyRing(
    `AQP-DEV-${crypto.randomBytes(16).toString('hex').toUpperCase()}`,
    keyRing,
  );

  const firestore = getAdminFirestore();
  const docRef = firestore.collection('instalaciones').doc(cleanDocId);
  const ultimaComunicacion = new Date().toISOString();

  await firestore.runTransaction(async (tx) => {
    const existingSnap = await tx.get(docRef);
    if (!existingSnap.exists) {
      throw new NotFoundError('La instalación que intentas actualizar no existe.');
    }

    const dupQuery = await tx.get(
      firestore.collection('instalaciones').where('id_sistema', '==', idSistema).limit(2),
    );
    const hasConflict = dupQuery.docs.some((d) => d.id !== cleanDocId);
    if (hasConflict) {
      throw new ConflictError(`El código "${idSistema}" ya existe en instalaciones.`);
    }

    const existingToken = String(existingSnap.data()?.token_dispositivo_cifrado ?? '');
    tx.update(docRef, {
      id_sistema: idSistema,
      nombre,
      ubicacion_cifrada: ubicacionCifrada,
      token_dispositivo_cifrado: existingToken || fallbackTokenCipher,
      estado_conexion: input.estado_conexion,
      ultima_comunicacion: ultimaComunicacion,
    });

    const auditEntry = buildServerAuditEntry(
      actor,
      'ACTUALIZAR_INSTALACION',
      `Instalación ${idSistema} (${nombre}) actualizada transaccionalmente`,
      auditHmacSecret,
    );
    tx.set(firestore.collection('audit_logs').doc(), auditEntry);
  });

  return { id: cleanDocId };
}

export async function deleteInstalacionTx(
  actor: AuthenticatedUser,
  docId: string,
  auditHmacSecret: string,
): Promise<{ id: string }> {
  const cleanDocId = assertNoSlashDocId(docId, 'ID Documento');
  const firestore = getAdminFirestore();
  const docRef = firestore.collection('instalaciones').doc(cleanDocId);

  await firestore.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    if (!snap.exists) {
      throw new NotFoundError('La instalación que intentas eliminar no existe.');
    }

    const idSistema = String(snap.data()?.id_sistema ?? cleanDocId);
    const [cultivosSnap, sensoresSnap, dispositivosSnap] = await Promise.all([
      tx.get(firestore.collection('cultivos').where('id_sistema', '==', idSistema)),
      tx.get(firestore.collection('sensores').where('id_sistema', '==', idSistema)),
      tx.get(
        firestore
          .collection('dispositivos')
          .where('id_sistema', '==', idSistema)
          .where('estado', '==', 'Activo'),
      ),
    ]);

    checkInstalacionDeleteDependencies(
      {
        cultivos: cultivosSnap.size,
        sensores: sensoresSnap.size,
        dispositivos: dispositivosSnap.size,
      },
      idSistema,
    );

    tx.delete(docRef);
    const auditEntry = buildServerAuditEntry(
      actor,
      'ELIMINAR_INSTALACION',
      `Instalación ${idSistema} eliminada con verificación de integridad referencial`,
      auditHmacSecret,
    );
    tx.set(firestore.collection('audit_logs').doc(), auditEntry);
  });

  return { id: cleanDocId };
}

// ============================================================================
// CULTIVOS (TRANSACCIONALES + LOCK 1:1 POR SISTEMA)
// ============================================================================

export async function createCultivoTx(
  actor: AuthenticatedUser,
  input: {
    id_cultivo?: unknown;
    id_sistema?: unknown;
    nombre_planta?: unknown;
    fecha_siembra?: unknown;
    estado?: unknown;
    diasCiclo?: unknown;
  },
  auditHmacSecret: string,
): Promise<{ id: string }> {
  const idCultivo = assertNoSlashDocId(input.id_cultivo, 'ID Cultivo');
  const idSistema = assertNoSlashDocId(input.id_sistema, 'ID Sistema');
  const nombrePlanta = requireCleanText(input.nombre_planta, 'Nombre de Planta', 150);
  const fechaSiembra = requireCleanText(input.fecha_siembra, 'Fecha de Siembra', 64);

  if (!DATE_REGEX.test(fechaSiembra)) {
    throw new ValidationError('La fecha de siembra debe tener formato YYYY-MM-DD.');
  }
  if (
    typeof input.estado !== 'string' ||
    !(ESTADOS_CULTIVO as readonly string[]).includes(input.estado)
  ) {
    throw new ValidationError('Estado de cultivo inválido.');
  }

  let diasCiclo: number | undefined;
  if (input.diasCiclo !== undefined && input.diasCiclo !== null) {
    const num = Number(input.diasCiclo);
    if (!Number.isFinite(num) || num <= 0 || num > 3650) {
      throw new ValidationError('diasCiclo debe ser un número mayor a 0 (máx. 3650 días).');
    }
    diasCiclo = Math.round(num);
  }

  const estado = input.estado;
  const instRef = await resolveInstalacionRef(idSistema);
  if (!instRef) {
    throw new ValidationError(`La instalación "${idSistema}" no existe en Firestore.`);
  }

  const firestore = getAdminFirestore();
  const cultivoRef = firestore.collection('cultivos').doc(idCultivo);
  const { acquireLockId } = computeCultivoLockTransition(null, { id_sistema: idSistema, estado });

  await firestore.runTransaction(async (tx) => {
    const [existingSnap, dupQuery, instSnap] = await Promise.all([
      tx.get(cultivoRef),
      tx.get(firestore.collection('cultivos').where('id_cultivo', '==', idCultivo).limit(1)),
      tx.get(instRef),
    ]);

    if (!instSnap.exists) {
      throw new ValidationError(`La instalación "${idSistema}" no existe en Firestore.`);
    }
    if (existingSnap.exists || !dupQuery.empty) {
      throw new ConflictError(`El código "${idCultivo}" ya existe en cultivos.`);
    }

    if (acquireLockId) {
      const lockRef = firestore.collection('locks_cultivo_sistema').doc(acquireLockId);
      const lockSnap = await tx.get(lockRef);
      if (lockSnap.exists) {
        throw new ConflictError(
          `La instalación "${idSistema}" ya posee un cultivo activo (exclusividad 1:1).`,
        );
      }
      tx.set(lockRef, {
        id_sistema: idSistema,
        id_cultivo: idCultivo,
        updatedAt: new Date().toISOString(),
      });
    }

    tx.set(cultivoRef, {
      id_cultivo: idCultivo,
      id_sistema: idSistema,
      nombre_planta: nombrePlanta,
      fecha_siembra: fechaSiembra,
      estado,
      ...(diasCiclo !== undefined ? { diasCiclo } : {}),
    });

    const auditEntry = buildServerAuditEntry(
      actor,
      'CREAR_CULTIVO',
      `Cultivo ${idCultivo} (${nombrePlanta}) asociado a ${idSistema}`,
      auditHmacSecret,
    );
    tx.set(firestore.collection('audit_logs').doc(), auditEntry);
  });

  return { id: idCultivo };
}

export async function updateCultivoTx(
  actor: AuthenticatedUser,
  docId: string,
  input: {
    id_cultivo?: unknown;
    id_sistema?: unknown;
    nombre_planta?: unknown;
    fecha_siembra?: unknown;
    estado?: unknown;
    diasCiclo?: unknown;
  },
  auditHmacSecret: string,
): Promise<{ id: string }> {
  const cleanDocId = assertNoSlashDocId(docId, 'ID Documento');
  const idCultivo = assertNoSlashDocId(input.id_cultivo, 'ID Cultivo');
  const idSistema = assertNoSlashDocId(input.id_sistema, 'ID Sistema');
  const nombrePlanta = requireCleanText(input.nombre_planta, 'Nombre de Planta', 150);
  const fechaSiembra = requireCleanText(input.fecha_siembra, 'Fecha de Siembra', 64);

  if (!DATE_REGEX.test(fechaSiembra)) {
    throw new ValidationError('La fecha de siembra debe tener formato YYYY-MM-DD.');
  }
  if (
    typeof input.estado !== 'string' ||
    !(ESTADOS_CULTIVO as readonly string[]).includes(input.estado)
  ) {
    throw new ValidationError('Estado de cultivo inválido.');
  }

  let diasCiclo: number | undefined;
  if (input.diasCiclo !== undefined && input.diasCiclo !== null) {
    const num = Number(input.diasCiclo);
    if (!Number.isFinite(num) || num <= 0 || num > 3650) {
      throw new ValidationError('diasCiclo debe ser un número mayor a 0 (máx. 3650 días).');
    }
    diasCiclo = Math.round(num);
  }

  const estado = input.estado;
  const instRef = await resolveInstalacionRef(idSistema);
  if (!instRef) {
    throw new ValidationError(`La instalación "${idSistema}" no existe en Firestore.`);
  }

  const firestore = getAdminFirestore();
  const cultivoRef = firestore.collection('cultivos').doc(cleanDocId);

  await firestore.runTransaction(async (tx) => {
    const [existingSnap, dupQuery, instSnap] = await Promise.all([
      tx.get(cultivoRef),
      tx.get(firestore.collection('cultivos').where('id_cultivo', '==', idCultivo).limit(2)),
      tx.get(instRef),
    ]);

    if (!existingSnap.exists) {
      throw new NotFoundError('El cultivo que intentas actualizar no existe.');
    }
    if (!instSnap.exists) {
      throw new ValidationError(`La instalación "${idSistema}" no existe en Firestore.`);
    }
    if (dupQuery.docs.some((d) => d.id !== cleanDocId)) {
      throw new ConflictError(`El código "${idCultivo}" ya existe en cultivos.`);
    }

    const prevData = existingSnap.data() ?? {};
    const { releaseLockId, acquireLockId } = computeCultivoLockTransition(
      {
        id_sistema: String(prevData.id_sistema ?? ''),
        estado: String(prevData.estado ?? 'Inactivo'),
      },
      { id_sistema: idSistema, estado },
    );

    if (acquireLockId) {
      const nextLockRef = firestore.collection('locks_cultivo_sistema').doc(acquireLockId);
      const nextLockSnap = await tx.get(nextLockRef);
      if (nextLockSnap.exists && String(nextLockSnap.data()?.id_cultivo ?? '') !== cleanDocId) {
        throw new ConflictError(
          `La instalación "${idSistema}" ya posee un cultivo activo (exclusividad 1:1).`,
        );
      }
      tx.set(nextLockRef, {
        id_sistema: idSistema,
        id_cultivo: idCultivo,
        updatedAt: new Date().toISOString(),
      });
    }

    if (releaseLockId) {
      tx.delete(firestore.collection('locks_cultivo_sistema').doc(releaseLockId));
    }

    tx.update(cultivoRef, {
      id_cultivo: idCultivo,
      id_sistema: idSistema,
      nombre_planta: nombrePlanta,
      fecha_siembra: fechaSiembra,
      estado,
      ...(diasCiclo !== undefined ? { diasCiclo } : {}),
    });

    const auditEntry = buildServerAuditEntry(
      actor,
      'ACTUALIZAR_CULTIVO',
      `Cultivo ${idCultivo} (${nombrePlanta}) actualizado transaccionalmente`,
      auditHmacSecret,
    );
    tx.set(firestore.collection('audit_logs').doc(), auditEntry);
  });

  return { id: cleanDocId };
}

export async function deleteCultivoTx(
  actor: AuthenticatedUser,
  docId: string,
  auditHmacSecret: string,
): Promise<{ id: string }> {
  const cleanDocId = assertNoSlashDocId(docId, 'ID Documento');
  const firestore = getAdminFirestore();
  const cultivoRef = firestore.collection('cultivos').doc(cleanDocId);

  await firestore.runTransaction(async (tx) => {
    const snap = await tx.get(cultivoRef);
    if (!snap.exists) {
      throw new NotFoundError('El cultivo que intentas eliminar no existe.');
    }

    const prevData = snap.data() ?? {};
    const idCultivo = String(prevData.id_cultivo ?? cleanDocId);
    const { releaseLockId } = computeCultivoLockTransition(
      {
        id_sistema: String(prevData.id_sistema ?? ''),
        estado: String(prevData.estado ?? 'Inactivo'),
      },
      null,
    );

    if (releaseLockId) {
      tx.delete(firestore.collection('locks_cultivo_sistema').doc(releaseLockId));
    }

    tx.delete(cultivoRef);
    const auditEntry = buildServerAuditEntry(
      actor,
      'ELIMINAR_CULTIVO',
      `Cultivo ${idCultivo} eliminado`,
      auditHmacSecret,
    );
    tx.set(firestore.collection('audit_logs').doc(), auditEntry);
  });

  return { id: cleanDocId };
}

// ============================================================================
// SENSORES (TRANSACCIONALES + LOCK 1:1 POR SISTEMA + VARIABLE)
// ============================================================================

function validateSensorFields(input: {
  tipo_variable?: unknown;
  unidad?: unknown;
  umbral_min?: unknown;
  umbral_max?: unknown;
  estado?: unknown;
}) {
  if (!isValidVariableType(input.tipo_variable)) {
    throw new ValidationError('Tipo de variable de sensor inválido.');
  }
  const unidad = requireCleanText(input.unidad, 'Unidad', 32);
  if (!isValidUnitForVariable(input.tipo_variable, unidad)) {
    throw new ValidationError(
      `La unidad "${unidad}" no corresponde a la variable "${input.tipo_variable}".`,
    );
  }
  if (
    typeof input.umbral_min !== 'number' ||
    typeof input.umbral_max !== 'number' ||
    !Number.isFinite(input.umbral_min) ||
    !Number.isFinite(input.umbral_max)
  ) {
    throw new ValidationError('Los umbrales deben ser números válidos.');
  }
  if (
    !isValidPhysicalRange(input.tipo_variable, input.umbral_min) ||
    !isValidPhysicalRange(input.tipo_variable, input.umbral_max)
  ) {
    throw new ValidationError(
      `Umbrales fuera de rango físico permitido para "${input.tipo_variable}".`,
    );
  }
  if (input.umbral_min >= input.umbral_max) {
    throw new ValidationError('El umbral mínimo debe ser estrictamente menor que el umbral máximo.');
  }
  if (
    typeof input.estado !== 'string' ||
    !(ESTADOS_SENSOR as readonly string[]).includes(input.estado)
  ) {
    throw new ValidationError('Estado de sensor inválido.');
  }

  return {
    tipo_variable: input.tipo_variable,
    unidad,
    umbral_min: input.umbral_min,
    umbral_max: input.umbral_max,
    estado: input.estado,
  };
}

export async function createSensorTx(
  actor: AuthenticatedUser,
  input: {
    id_sensor?: unknown;
    id_sistema?: unknown;
    id_dispositivo?: unknown;
    tipo_variable?: unknown;
    unidad?: unknown;
    umbral_min?: unknown;
    umbral_max?: unknown;
    estado?: unknown;
  },
  auditHmacSecret: string,
): Promise<{ id: string }> {
  const idSensor = assertNoSlashDocId(input.id_sensor, 'ID Sensor');
  const idSistema = assertNoSlashDocId(input.id_sistema, 'ID Sistema');
  const idDispositivo = requireCleanText(input.id_dispositivo, 'ID Dispositivo', 100);
  const validated = validateSensorFields(input);

  const instRef = await resolveInstalacionRef(idSistema);
  if (!instRef) {
    throw new ValidationError(`La instalación "${idSistema}" no existe en Firestore.`);
  }

  const firestore = getAdminFirestore();
  const sensorRef = firestore.collection('sensores').doc(idSensor);
  const { acquireLockId } = computeSensorLockTransition(null, {
    id_sistema: idSistema,
    tipo_variable: validated.tipo_variable,
  });

  await firestore.runTransaction(async (tx) => {
    const [existingSnap, dupQuery, instSnap] = await Promise.all([
      tx.get(sensorRef),
      tx.get(firestore.collection('sensores').where('id_sensor', '==', idSensor).limit(1)),
      tx.get(instRef),
    ]);

    if (!instSnap.exists) {
      throw new ValidationError(`La instalación "${idSistema}" no existe en Firestore.`);
    }
    if (existingSnap.exists || !dupQuery.empty) {
      throw new ConflictError(`El código "${idSensor}" ya existe en sensores.`);
    }

    if (acquireLockId) {
      const lockRef = firestore.collection('locks_sensor_variable').doc(acquireLockId);
      const lockSnap = await tx.get(lockRef);
      if (lockSnap.exists) {
        throw new ConflictError(
          `La instalación "${idSistema}" ya tiene un sensor de "${validated.tipo_variable}" (exclusividad 1:1).`,
        );
      }
      tx.set(lockRef, {
        id_sistema: idSistema,
        tipo_variable: validated.tipo_variable,
        id_sensor: idSensor,
        updatedAt: new Date().toISOString(),
      });
    }

    tx.set(sensorRef, {
      id_sensor: idSensor,
      id_sistema: idSistema,
      id_dispositivo: idDispositivo,
      ...validated,
    });

    const auditEntry = buildServerAuditEntry(
      actor,
      'CREAR_SENSOR',
      `Sensor ${idSensor} (${validated.tipo_variable}) asociado a ${idSistema}`,
      auditHmacSecret,
    );
    tx.set(firestore.collection('audit_logs').doc(), auditEntry);
  });

  return { id: idSensor };
}

export async function updateSensorTx(
  actor: AuthenticatedUser,
  docId: string,
  input: {
    id_sensor?: unknown;
    id_sistema?: unknown;
    id_dispositivo?: unknown;
    tipo_variable?: unknown;
    unidad?: unknown;
    umbral_min?: unknown;
    umbral_max?: unknown;
    estado?: unknown;
  },
  auditHmacSecret: string,
): Promise<{ id: string }> {
  const cleanDocId = assertNoSlashDocId(docId, 'ID Documento');
  const idSensor = assertNoSlashDocId(input.id_sensor, 'ID Sensor');
  const idSistema = assertNoSlashDocId(input.id_sistema, 'ID Sistema');
  const idDispositivo = requireCleanText(input.id_dispositivo, 'ID Dispositivo', 100);
  const validated = validateSensorFields(input);

  const instRef = await resolveInstalacionRef(idSistema);
  if (!instRef) {
    throw new ValidationError(`La instalación "${idSistema}" no existe en Firestore.`);
  }

  const firestore = getAdminFirestore();
  const sensorRef = firestore.collection('sensores').doc(cleanDocId);

  await firestore.runTransaction(async (tx) => {
    const [existingSnap, dupQuery, instSnap] = await Promise.all([
      tx.get(sensorRef),
      tx.get(firestore.collection('sensores').where('id_sensor', '==', idSensor).limit(2)),
      tx.get(instRef),
    ]);

    if (!existingSnap.exists) {
      throw new NotFoundError('El sensor que intentas actualizar no existe.');
    }
    if (!instSnap.exists) {
      throw new ValidationError(`La instalación "${idSistema}" no existe en Firestore.`);
    }
    if (dupQuery.docs.some((d) => d.id !== cleanDocId)) {
      throw new ConflictError(`El código "${idSensor}" ya existe en sensores.`);
    }

    const prevData = existingSnap.data() ?? {};
    const { releaseLockId, acquireLockId } = computeSensorLockTransition(
      {
        id_sistema: String(prevData.id_sistema ?? ''),
        tipo_variable: String(prevData.tipo_variable ?? ''),
      },
      { id_sistema: idSistema, tipo_variable: validated.tipo_variable },
    );

    if (acquireLockId) {
      const nextLockRef = firestore.collection('locks_sensor_variable').doc(acquireLockId);
      const nextLockSnap = await tx.get(nextLockRef);
      if (nextLockSnap.exists && String(nextLockSnap.data()?.id_sensor ?? '') !== cleanDocId) {
        throw new ConflictError(
          `La instalación "${idSistema}" ya tiene un sensor de "${validated.tipo_variable}" (exclusividad 1:1).`,
        );
      }
      tx.set(nextLockRef, {
        id_sistema: idSistema,
        tipo_variable: validated.tipo_variable,
        id_sensor: idSensor,
        updatedAt: new Date().toISOString(),
      });
    }

    if (releaseLockId) {
      tx.delete(firestore.collection('locks_sensor_variable').doc(releaseLockId));
    }

    tx.update(sensorRef, {
      id_sensor: idSensor,
      id_sistema: idSistema,
      id_dispositivo: idDispositivo,
      ...validated,
    });

    const auditEntry = buildServerAuditEntry(
      actor,
      'ACTUALIZAR_SENSOR',
      `Sensor ${idSensor} (${validated.tipo_variable}) actualizado transaccionalmente`,
      auditHmacSecret,
    );
    tx.set(firestore.collection('audit_logs').doc(), auditEntry);
  });

  return { id: cleanDocId };
}

export async function deleteSensorTx(
  actor: AuthenticatedUser,
  docId: string,
  auditHmacSecret: string,
): Promise<{ id: string }> {
  const cleanDocId = assertNoSlashDocId(docId, 'ID Documento');
  const firestore = getAdminFirestore();
  const sensorRef = firestore.collection('sensores').doc(cleanDocId);

  await firestore.runTransaction(async (tx) => {
    const snap = await tx.get(sensorRef);
    if (!snap.exists) {
      throw new NotFoundError('El sensor que intentas eliminar no existe.');
    }

    const prevData = snap.data() ?? {};
    const idSensor = String(prevData.id_sensor ?? cleanDocId);
    const { releaseLockId } = computeSensorLockTransition(
      {
        id_sistema: String(prevData.id_sistema ?? ''),
        tipo_variable: String(prevData.tipo_variable ?? ''),
      },
      null,
    );

    if (releaseLockId) {
      tx.delete(firestore.collection('locks_sensor_variable').doc(releaseLockId));
    }

    tx.delete(sensorRef);
    const auditEntry = buildServerAuditEntry(
      actor,
      'ELIMINAR_SENSOR',
      `Sensor ${idSensor} eliminado`,
      auditHmacSecret,
    );
    tx.set(firestore.collection('audit_logs').doc(), auditEntry);
  });

  return { id: cleanDocId };
}
