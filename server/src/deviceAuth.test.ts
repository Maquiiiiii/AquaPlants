import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  DeviceScopeError,
  assertDeviceAuthState,
  assertSensorMatchesDeviceScope,
  hashDeviceApiKey,
  verifyDeviceApiKeyHash,
  type DeviceRecord,
} from './deviceAuthService.js';

const PEPPER = 'TelemetryPepperSecretForAquaPlantsDevices2026!';

test('hashDeviceApiKey and verifyDeviceApiKeyHash validate salted HMAC hashes', () => {
  const rawKey = crypto.randomBytes(32).toString('hex');
  const hash1 = hashDeviceApiKey(rawKey, PEPPER);
  const hash2 = hashDeviceApiKey(rawKey, PEPPER);

  assert.notEqual(hash1, hash2);
  assert.equal(verifyDeviceApiKeyHash(rawKey, hash1, PEPPER), true);
  assert.equal(verifyDeviceApiKeyHash(`${rawKey}0`, hash1, PEPPER), false);
});

test('assertDeviceAuthState rejects invalid key and revoked devices', () => {
  const rawKey = crypto.randomBytes(32).toString('hex');
  const activeRecord: DeviceRecord = {
    id_dispositivo: 'AQUABRAIN-101',
    id_sistema: 'AQP-101',
    nombre: 'Controlador Torre Norte',
    estado: 'Activo',
    api_key_hash: hashDeviceApiKey(rawKey, PEPPER),
    fecha_creacion: '2026-12-13T22:00:00.000Z',
    ultima_comunicacion: '2026-12-13T22:00:00.000Z',
  };

  const authed = assertDeviceAuthState(activeRecord, rawKey, PEPPER);
  assert.equal(authed.id_dispositivo, 'AQUABRAIN-101');

  assert.throws(
    () => assertDeviceAuthState(activeRecord, 'wrong-key', PEPPER),
    /Credencial de dispositivo IoT inválida/,
  );

  const revokedRecord: DeviceRecord = { ...activeRecord, estado: 'Revocado' };
  assert.throws(
    () => assertDeviceAuthState(revokedRecord, rawKey, PEPPER),
    /revocado o inactivo/,
  );
});

test('assertSensorMatchesDeviceScope rejects cross-device or cross-system spoofing', () => {
  const scope = { id_dispositivo: 'AQUABRAIN-101', id_sistema: 'AQP-101' };

  assert.doesNotThrow(() =>
    assertSensorMatchesDeviceScope(
      { id_dispositivo: 'AQUABRAIN-101', id_sistema: 'AQP-101' },
      scope,
    ),
  );

  assert.throws(
    () =>
      assertSensorMatchesDeviceScope(
        { id_dispositivo: 'AQUABRAIN-102', id_sistema: 'AQP-101' },
        scope,
      ),
    DeviceScopeError,
  );

  assert.throws(
    () =>
      assertSensorMatchesDeviceScope(
        { id_dispositivo: 'AQUABRAIN-101', id_sistema: 'AQP-999' },
        scope,
      ),
    DeviceScopeError,
  );
});
