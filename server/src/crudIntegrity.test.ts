import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ConflictError,
  ValidationError,
  assertNoSlashDocId,
  buildSensorLockId,
  checkInstalacionDeleteDependencies,
  computeCultivoLockTransition,
  computeSensorLockTransition,
} from './crudBackendService.js';

test('assertNoSlashDocId rejects slash characters to protect Firestore doc paths', () => {
  assert.equal(assertNoSlashDocId('AQP-101', 'ID Sistema'), 'AQP-101');
  assert.throws(() => assertNoSlashDocId('AQP/101', 'ID Sistema'), ValidationError);
});

test('computeCultivoLockTransition enforces 1:1 lock acquire/release across create, update, and delete', () => {
  assert.deepEqual(
    computeCultivoLockTransition(null, { id_sistema: 'AQP-101', estado: 'Activo' }),
    { releaseLockId: null, acquireLockId: 'AQP-101' },
  );

  assert.deepEqual(
    computeCultivoLockTransition(null, { id_sistema: 'AQP-101', estado: 'Inactivo' }),
    { releaseLockId: null, acquireLockId: null },
  );

  assert.deepEqual(
    computeCultivoLockTransition(
      { id_sistema: 'AQP-101', estado: 'Activo' },
      { id_sistema: 'AQP-102', estado: 'En cosecha' },
    ),
    { releaseLockId: 'AQP-101', acquireLockId: 'AQP-102' },
  );

  assert.deepEqual(
    computeCultivoLockTransition(
      { id_sistema: 'AQP-101', estado: 'Activo' },
      { id_sistema: 'AQP-101', estado: 'Inactivo' },
    ),
    { releaseLockId: 'AQP-101', acquireLockId: null },
  );
  assert.deepEqual(
    computeCultivoLockTransition({ id_sistema: 'AQP-101', estado: 'Activo' }, null),
    { releaseLockId: 'AQP-101', acquireLockId: null },
  );
});

test('computeSensorLockTransition enforces 1:1 composite lock (id_sistema + tipo_variable)', () => {
  const lockId = buildSensorLockId('AQP-101', 'caudal');
  assert.equal(lockId, 'AQP-101__caudal');

  assert.deepEqual(
    computeSensorLockTransition(null, { id_sistema: 'AQP-101', tipo_variable: 'caudal' }),
    { releaseLockId: null, acquireLockId: 'AQP-101__caudal' },
  );

  assert.deepEqual(
    computeSensorLockTransition(
      { id_sistema: 'AQP-101', tipo_variable: 'caudal' },
      { id_sistema: 'AQP-101', tipo_variable: 'nutrientes' },
    ),
    { releaseLockId: 'AQP-101__caudal', acquireLockId: 'AQP-101__nutrientes' },
  );
});

test('checkInstalacionDeleteDependencies blocks deletion with 409 Conflict when dependencies exist', () => {
  assert.doesNotThrow(() =>
    checkInstalacionDeleteDependencies({ cultivos: 0, sensores: 0, dispositivos: 0 }, 'AQP-101'),
  );

  assert.throws(
    () =>
      checkInstalacionDeleteDependencies(
        { cultivos: 1, sensores: 2, dispositivos: 1 },
        'AQP-101',
      ),
    (err: unknown) =>
      err instanceof ConflictError &&
      err.message.includes('1 cultivo(s)') &&
      err.message.includes('2 sensor(es)') &&
      err.message.includes('1 dispositivo(s) IoT'),
  );
});
