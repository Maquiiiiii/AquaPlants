import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isAllowedUserRole,
  mapUserDocForAdmin,
  validateAssignmentsInput,
  validateRoleChangePolicy,
} from './adminRoleService.js';

test('validateRoleChangePolicy rejects non-Administrador actors', () => {
  assert.throws(
    () =>
      validateRoleChangePolicy({
        actorUid: 'user-1',
        actorRol: 'Encargado de cultivo',
        targetUid: 'user-2',
        targetCurrentRol: 'Encargado de cultivo',
        nextRol: 'Administrador',
        activeAdminCount: 1,
      }),
    /solo un Administrador/,
  );

  assert.throws(
    () =>
      validateRoleChangePolicy({
        actorUid: 'user-1',
        actorRol: 'Supervisor',
        targetUid: 'user-2',
        targetCurrentRol: 'Encargado de cultivo',
        nextRol: 'Supervisor',
        activeAdminCount: 1,
      }),
    /solo un Administrador/,
  );
});

test('validateRoleChangePolicy rejects invalid target roles', () => {
  assert.equal(isAllowedUserRole('SuperAdmin'), false);
  assert.equal(isAllowedUserRole('Administrador'), true);

  assert.throws(
    () =>
      validateRoleChangePolicy({
        actorUid: 'admin-1',
        actorRol: 'Administrador',
        targetUid: 'user-2',
        targetCurrentRol: 'Encargado de cultivo',
        nextRol: 'SuperAdmin',
        activeAdminCount: 1,
      }),
    /Rol destino inválido/,
  );
});

test('validateRoleChangePolicy blocks self-demotion of any Administrador regardless of admin count', () => {
  assert.throws(
    () =>
      validateRoleChangePolicy({
        actorUid: 'admin-1',
        actorRol: 'Administrador',
        targetUid: 'admin-1',
        targetCurrentRol: 'Administrador',
        nextRol: 'Encargado de cultivo',
        activeAdminCount: 1,
      }),
    /no puede degradar su propio rol/,
  );

  assert.throws(
    () =>
      validateRoleChangePolicy({
        actorUid: 'admin-1',
        actorRol: 'Administrador',
        targetUid: 'admin-1',
        targetCurrentRol: 'Administrador',
        nextRol: 'Supervisor',
        activeAdminCount: 3,
      }),
    /no puede degradar su propio rol/,
  );
});

test('validateRoleChangePolicy allows valid role elevation for other users', () => {
  const promoted = validateRoleChangePolicy({
    actorUid: 'admin-1',
    actorRol: 'Administrador',
    targetUid: 'user-2',
    targetCurrentRol: 'Encargado de cultivo',
    nextRol: 'Administrador',
    activeAdminCount: 1,
  });
  assert.equal(promoted, 'Administrador');
});

test('mapUserDocForAdmin projects only table fields and strips internal metadata', () => {
  const mapped = mapUserDocForAdmin('uid-123', {
    uid: 'uid-123',
    nombre: 'Ana Cultivos',
    email: 'ana@aquaplants.cl',
    rol: 'Encargado de cultivo',
    instalaciones_asignadas: ['AQP-01', 'AQP-01', 'AQP-02'],
    cultivos_asignados: ['CUL-01'],
    fecha_creacion: '2026-12-14T00:00:00.000Z',
    internalSecretToken: 'should-not-leak',
    ipHistory: ['127.0.0.1'],
  });

  assert.deepEqual(Object.keys(mapped).sort(), [
    'cultivos_asignados',
    'email',
    'fecha_creacion',
    'instalaciones_asignadas',
    'nombre',
    'rol',
    'uid',
  ]);
  assert.deepEqual(mapped.instalaciones_asignadas, ['AQP-01', 'AQP-02']);
});

test('validateAssignmentsInput deduplicates and enforces list types', () => {
  const result = validateAssignmentsInput(['AQP-01', ' AQP-01 ', 'AQP-02'], ['CUL-01']);
  assert.deepEqual(result.instalaciones_asignadas, ['AQP-01', 'AQP-02']);
  assert.deepEqual(result.cultivos_asignados, ['CUL-01']);
  assert.throws(() => validateAssignmentsInput('AQP-01', []), /debe ser un arreglo/);
});
