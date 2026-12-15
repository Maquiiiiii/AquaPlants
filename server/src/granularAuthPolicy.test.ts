import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_ASSIGNMENTS_PER_USER,
  isPayloadAllowedForUser,
  validateAssignmentsInput,
} from './adminRoleService.js';

test('validateAssignmentsInput deduplicates valid IDs and enforces max 30 items', () => {
  const result = validateAssignmentsInput(['SYS-01', 'SYS-01', 'SYS-02'], ['CUL-01']);
  assert.deepEqual(result.instalaciones_asignadas, ['SYS-01', 'SYS-02']);
  assert.deepEqual(result.cultivos_asignados, ['CUL-01']);

  const tooMany = Array.from({ length: MAX_ASSIGNMENTS_PER_USER + 1 }, (_, i) => `SYS-${i}`);
  assert.throws(() => validateAssignmentsInput(tooMany, []), /no puede exceder 30/);
  assert.throws(() => validateAssignmentsInput('SYS-01', []), /debe ser un arreglo/);
});

test('isPayloadAllowedForUser restricts non-admin decryption to assigned ubicacion_cifrada only', () => {
  const allowedLocations = new Set(['v1:salt:iv:ubicacion-sys-01']);
  const hardwareTokenCipher = 'v1:salt:iv:token-dispositivo-sys-01';
  const unassignedLocationCipher = 'v1:salt:iv:ubicacion-sys-99';

  assert.equal(
    isPayloadAllowedForUser('Supervisor', ['v1:salt:iv:ubicacion-sys-01'], allowedLocations),
    true,
  );
  assert.equal(
    isPayloadAllowedForUser('Encargado de cultivo', [hardwareTokenCipher], allowedLocations),
    false,
  );
  assert.equal(
    isPayloadAllowedForUser('Supervisor', [unassignedLocationCipher], allowedLocations),
    false,
  );
  assert.equal(
    isPayloadAllowedForUser(
      'Administrador',
      [hardwareTokenCipher, unassignedLocationCipher],
      allowedLocations,
    ),
    true,
  );
});
