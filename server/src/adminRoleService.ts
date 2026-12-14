import { buildServerAuditEntry } from './auditEngine.js';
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
  auditHmacSecret: string,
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

  const targetEmail = String(targetData.email ?? cleanTargetUid);
  const detalle = `Cambio de rol para ${targetEmail} (${cleanTargetUid}): ${previousRol} -> ${validatedRol}`;
  const auditEntry = buildServerAuditEntry(
    actor,
    'CAMBIO_ROL_USUARIO',
    detalle,
    auditHmacSecret,
  );

  const batch = firestore.batch();
  batch.update(targetRef, { rol: validatedRol });
  batch.set(firestore.collection('audit_logs').doc(), auditEntry);

  await batch.commit();

  return {
    uid: cleanTargetUid,
    previousRol,
    rol: validatedRol,
    updatedBy: actor.uid,
  };
}

export const MAX_ASSIGNMENTS_PER_USER = 30;

function normalizeAssignmentList(input: unknown, fieldName: string): string[] {
  if (!Array.isArray(input)) {
    throw new Error(`"${fieldName}" debe ser un arreglo de identificadores.`);
  }
  const unique = new Set<string>();
  for (const item of input) {
    if (typeof item !== 'string' || item.trim().length === 0 || item.trim().length > 100) {
      throw new Error(
        `Cada elemento en "${fieldName}" debe ser un texto válido (1..100 caracteres).`,
      );
    }
    unique.add(item.trim());
  }
  if (unique.size > MAX_ASSIGNMENTS_PER_USER) {
    throw new Error(
      `"${fieldName}" no puede exceder ${MAX_ASSIGNMENTS_PER_USER} elementos por usuario.`,
    );
  }
  return Array.from(unique);
}

export function validateAssignmentsInput(
  instalacionesInput: unknown,
  cultivosInput: unknown,
): { instalaciones_asignadas: string[]; cultivos_asignados: string[] } {
  return {
    instalaciones_asignadas: normalizeAssignmentList(
      instalacionesInput,
      'instalaciones_asignadas',
    ),
    cultivos_asignados: normalizeAssignmentList(cultivosInput, 'cultivos_asignados'),
  };
}

export function isPayloadAllowedForUser(
  actorRol: UserRole,
  requestedPayloads: readonly string[],
  allowedLocationPayloads: ReadonlySet<string>,
): boolean {
  if (actorRol === 'Administrador') {
    return true;
  }
  return requestedPayloads.every(
    (payload) => typeof payload === 'string' && allowedLocationPayloads.has(payload),
  );
}

export interface AssignUserResourcesResult {
  uid: string;
  instalaciones_asignadas: string[];
  cultivos_asignados: string[];
  updatedBy: string;
}

/**
 * Actualiza las asignaciones granulares (`instalaciones_asignadas` y `cultivos_asignados`)
 * de un usuario en `usuarios/{uid}` y registra el evento en `audit_logs`.
 */
export async function assignUserResourcesByAdmin(
  actor: AuthenticatedUser,
  targetUid: string,
  instalacionesInput: unknown,
  cultivosInput: unknown,
  auditHmacSecret: string,
): Promise<AssignUserResourcesResult> {
  if (actor.rol !== 'Administrador') {
    throw new Error('Acceso denegado: solo un Administrador puede modificar asignaciones.');
  }

  const cleanTargetUid = targetUid.trim();
  if (!cleanTargetUid) {
    throw new Error('UID de usuario destino inválido.');
  }

  const validated = validateAssignmentsInput(instalacionesInput, cultivosInput);
  const firestore = getAdminFirestore();
  const targetRef = firestore.collection('usuarios').doc(cleanTargetUid);
  const targetSnap = await targetRef.get();

  if (!targetSnap.exists) {
    throw new Error(`El usuario "${cleanTargetUid}" no existe en Firestore.`);
  }

  const targetEmail = String(targetSnap.data()?.email ?? cleanTargetUid);
  const detalle = `Asignaciones actualizadas para ${targetEmail} (${cleanTargetUid}): instalaciones=[${validated.instalaciones_asignadas.join(', ')}], cultivos=[${validated.cultivos_asignados.join(', ')}]`;
  const auditEntry = buildServerAuditEntry(
    actor,
    'ACTUALIZAR_ASIGNACIONES_USUARIO',
    detalle,
    auditHmacSecret,
  );

  const batch = firestore.batch();
  batch.update(targetRef, {
    instalaciones_asignadas: validated.instalaciones_asignadas,
    cultivos_asignados: validated.cultivos_asignados,
  });
  batch.set(firestore.collection('audit_logs').doc(), auditEntry);
  await batch.commit();

  return {
    uid: cleanTargetUid,
    instalaciones_asignadas: validated.instalaciones_asignadas,
    cultivos_asignados: validated.cultivos_asignados,
    updatedBy: actor.uid,
  };
}
