import crypto from 'node:crypto';
import { getAdminFirestore, type AuthenticatedUser, type UserRole } from './authMiddleware.js';

const ALLOWED_ROLES: readonly UserRole[] = [
  'Administrador',
  'Supervisor',
  'Encargado de cultivo',
];

export interface RoleChangePolicyInput {
  actorUid: string;
  actorRol: string;
  targetUid: string;
  targetCurrentRol: string;
  nextRol: unknown;
  activeAdminCount: number;
}

export function isAllowedUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (ALLOWED_ROLES as readonly string[]).includes(value);
}

/**
 * Evalúa las reglas de autorización y seguridad para cambio de rol de usuario.
 * Lanza un error descriptivo si la operación viola el principio de mínimo privilegio o deja sin administradores.
 */
export function validateRoleChangePolicy(input: RoleChangePolicyInput): UserRole {
  if (input.actorRol !== 'Administrador') {
    throw new Error('Acceso denegado: solo un Administrador puede asignar o modificar roles.');
  }

  if (typeof input.targetUid !== 'string' || input.targetUid.trim().length === 0) {
    throw new Error('UID de usuario destino inválido.');
  }

  if (!isAllowedUserRole(input.nextRol)) {
    throw new Error(
      `Rol destino inválido ("${String(input.nextRol)}"). Roles permitidos: ${ALLOWED_ROLES.join(', ')}.`,
    );
  }

  const isSelfDemotion =
    input.actorUid === input.targetUid &&
    input.targetCurrentRol === 'Administrador' &&
    input.nextRol !== 'Administrador';

  if (isSelfDemotion && input.activeAdminCount <= 1) {
    throw new Error(
      'Operación bloqueada: no puedes degradar tu propio rol siendo el último Administrador activo.',
    );
  }

  return input.nextRol;
}

export interface AssignUserRoleResult {
  uid: string;
  previousRol: UserRole;
  rol: UserRole;
  updatedBy: string;
}

/**
 * Asigna o modifica el rol de un usuario existente en `usuarios/{uid}` usando Firebase Admin SDK
 * y registra el evento en `audit_logs`.
 */
export async function assignUserRoleByAdmin(
  actor: AuthenticatedUser,
  targetUid: string,
  nextRolInput: unknown,
): Promise<AssignUserRoleResult> {
  const cleanTargetUid = targetUid.trim();
  const firestore = getAdminFirestore();

  const targetRef = firestore.collection('usuarios').doc(cleanTargetUid);
  const targetSnap = await targetRef.get();
  if (!targetSnap.exists) {
    throw new Error(`El usuario "${cleanTargetUid}" no existe en Firestore.`);
  }

  const targetData = targetSnap.data() ?? {};
  const previousRol = isAllowedUserRole(targetData.rol)
    ? targetData.rol
    : 'Encargado de cultivo';

  const adminsSnap = await firestore
    .collection('usuarios')
    .where('rol', '==', 'Administrador')
    .get();

  const validatedRol = validateRoleChangePolicy({
    actorUid: actor.uid,
    actorRol: actor.rol,
    targetUid: cleanTargetUid,
    targetCurrentRol: previousRol,
    nextRol: nextRolInput,
    activeAdminCount: adminsSnap.size,
  });

  const timestamp = new Date().toISOString();
  const targetEmail = String(targetData.email ?? cleanTargetUid);
  const detalle = `Cambio de rol para ${targetEmail} (${cleanTargetUid}): ${previousRol} -> ${validatedRol}`;
  const hashEvento = crypto
    .createHash('sha256')
    .update(`${actor.uid}|CAMBIO_ROL_USUARIO|${detalle}|${timestamp}`)
    .digest('hex');

  const batch = firestore.batch();
  batch.update(targetRef, { rol: validatedRol });
  batch.set(firestore.collection('audit_logs').doc(), {
    uid: actor.uid,
    email: actor.email,
    rol: actor.rol,
    accion: 'CAMBIO_ROL_USUARIO',
    detalle,
    timestamp,
    hash_evento: hashEvento,
  });

  await batch.commit();

  return {
    uid: cleanTargetUid,
    previousRol,
    rol: validatedRol,
    updatedBy: actor.uid,
  };
}
