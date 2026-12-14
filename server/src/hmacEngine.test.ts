import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  computeTelemetryHmac,
  loadTelemetryHmacSecret,
  serializeTelemetryCanonical,
  verifyTelemetryHmac,
  type TelemetryCanonicalPayload,
} from './hmacEngine.js';

const TEST_HMAC_SECRET = 'HmacSecretForAquaPlantsTelemetry2026SuperStrongKey!';

const BASE_PAYLOAD: TelemetryCanonicalPayload = {
  id_sistema: 'SYS-01',
  id_dispositivo: 'DEV-01',
  id_sensor: 'SEN-CAU-01',
  tipo_variable: 'caudal',
  valor: 12.45,
  unidad: 'L/min',
  timestamp: '2026-12-13T21:00:00.000Z',
  estado_conexion: 'En línea',
  alerta: false,
};

test('computeTelemetryHmac and verifyTelemetryHmac succeed on intact payload', () => {
  const hmac = computeTelemetryHmac(BASE_PAYLOAD, TEST_HMAC_SECRET);
  assert.match(hmac, /^[a-f0-9]{64}$/);
  assert.equal(verifyTelemetryHmac(BASE_PAYLOAD, hmac, TEST_HMAC_SECRET), true);
});

test('verifyTelemetryHmac rejects tampering of valor, timestamp, or id_sensor', () => {
  const hmac = computeTelemetryHmac(BASE_PAYLOAD, TEST_HMAC_SECRET);

  assert.equal(
    verifyTelemetryHmac({ ...BASE_PAYLOAD, valor: 12.46 }, hmac, TEST_HMAC_SECRET),
    false,
  );
  assert.equal(
    verifyTelemetryHmac(
      { ...BASE_PAYLOAD, timestamp: '2026-12-13T21:00:00.001Z' },
      hmac,
      TEST_HMAC_SECRET,
    ),
    false,
  );
  assert.equal(
    verifyTelemetryHmac({ ...BASE_PAYLOAD, id_sensor: 'SEN-CAU-02' }, hmac, TEST_HMAC_SECRET),
    false,
  );
});

test('verifyTelemetryHmac rejects plain unkeyed SHA-256 64-char hex digest', () => {
  const plainSha256 = crypto
    .createHash('sha256')
    .update(serializeTelemetryCanonical(BASE_PAYLOAD), 'utf8')
    .digest('hex');

  assert.match(plainSha256, /^[a-f0-9]{64}$/);
  assert.equal(verifyTelemetryHmac(BASE_PAYLOAD, plainSha256, TEST_HMAC_SECRET), false);
});

test('loadTelemetryHmacSecret enforces minimum 32-char secret length', () => {
  assert.equal(loadTelemetryHmacSecret({ TELEMETRY_HMAC_SECRET: TEST_HMAC_SECRET }), TEST_HMAC_SECRET);
  assert.throws(() => loadTelemetryHmacSecret({ TELEMETRY_HMAC_SECRET: 'short_key' }));
});
