import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decryptWithKeyRing,
  encryptWithKeyRing,
  loadKeyRingFromEnv,
  type KeyRing,
} from './cryptoEngine.js';

const KEY_V1 = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
const KEY_V2 = 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2';

test('encryptWithKeyRing produces v<N>:salt:iv:cipher with unique random salt/iv per call', async () => {
  const keyRing: KeyRing = { activeVersion: 'v1', keys: { v1: KEY_V1 } };

  const c1 = await encryptWithKeyRing('Invernadero Norte - Sector A', keyRing);
  const c2 = await encryptWithKeyRing('Invernadero Norte - Sector A', keyRing);

  assert.notEqual(c1, c2);
  assert.ok(c1.startsWith('v1:'));
  assert.ok(c1.length <= 1000);

  const parts = c1.split(':');
  assert.equal(parts.length, 4);
  assert.equal(Buffer.from(parts[1], 'base64').length, 16);
  assert.equal(Buffer.from(parts[2], 'base64').length, 12);

  const dec = await decryptWithKeyRing(c1, keyRing);
  assert.equal(dec.plainText, 'Invernadero Norte - Sector A');
  assert.equal(dec.keyVersion, 'v1');
  assert.equal(dec.needsRotation, false);
});

test('key rotation: v2 decrypts v1 payloads with needsRotation=true and encrypts new ones as v2', async () => {
  const ringV1: KeyRing = { activeVersion: 'v1', keys: { v1: KEY_V1 } };
  const legacyCipher = await encryptWithKeyRing('Ubicación Histórica v1', ringV1);

  const ringV2: KeyRing = {
    activeVersion: 'v2',
    keys: { v1: KEY_V1, v2: KEY_V2 },
  };

  const decLegacy = await decryptWithKeyRing(legacyCipher, ringV2);
  assert.equal(decLegacy.plainText, 'Ubicación Histórica v1');
  assert.equal(decLegacy.keyVersion, 'v1');
  assert.equal(decLegacy.needsRotation, true);

  const newCipher = await encryptWithKeyRing('Ubicación Nueva v2', ringV2);
  assert.ok(newCipher.startsWith('v2:'));

  const decNew = await decryptWithKeyRing(newCipher, ringV2);
  assert.equal(decNew.plainText, 'Ubicación Nueva v2');
  assert.equal(decNew.keyVersion, 'v2');
  assert.equal(decNew.needsRotation, false);
});

test('loadKeyRingFromEnv validates key length and active version', () => {
  const ring = loadKeyRingFromEnv({
    CRYPTO_ACTIVE_KEY_VERSION: 'v2',
    CRYPTO_MASTER_KEYS_JSON: JSON.stringify({ v1: KEY_V1, v2: KEY_V2 }),
  });
  assert.equal(ring.activeVersion, 'v2');
  assert.equal(Object.keys(ring.keys).length, 2);

  assert.throws(() =>
    loadKeyRingFromEnv({
      CRYPTO_ACTIVE_KEY_VERSION: 'v1',
      CRYPTO_MASTER_KEYS_JSON: JSON.stringify({ v1: 'too_short' }),
    }),
  );
});
