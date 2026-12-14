import assert from 'node:assert/strict';
import test from 'node:test';
import { isAllowedUserRole, validateRoleChangePolicy } from './adminRoleService.js';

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

test('validateRoleChangePolicy blocks self-demotion of the last active Administrador', () => {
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
    /último Administrador activo/,
  );
});

test('validateRoleChangePolicy allows valid role elevation and self-demotion when another admin exists', () => {
  const promoted = validateRoleChangePolicy({
    actorUid: 'admin-1',
    actorRol: 'Administrador',
    targetUid: 'user-2',
    targetCurrentRol: 'Encargado de cultivo',
    nextRol: 'Administrador',
    activeAdminCount: 1,
  });
  assert.equal(promoted, 'Administrador');

  const demoted = validateRoleChangePolicy({
    actorUid: 'admin-1',
    actorRol: 'Administrador',
    targetUid: 'admin-1',
    targetCurrentRol: 'Administrador',
    nextRol: 'Supervisor',
    activeAdminCount: 2,
  });
  assert.equal(demoted, 'Supervisor');
});
