import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  canRoleRecordAuditAction,
  computeAuditHmac,
  isAllowedClientAuditAction,
  loadAuditHmacSecret,
  serializeAuditCanonical,
  verifyAuditHmac,
  type AuditCanonicalPayload,
} from './auditEngine.js';

const TEST_AUDIT_SECRET = 'AuditHmacSecretForAquaPlantsLogs2026SuperStrongKey!';

const BASE_AUDIT: AuditCanonicalPayload = {
  uid: 'uid-admin-1',
  email: 'admin@aquaplants.cl',
  rol: 'Administrador',
  accion: 'CREAR_INSTALACION',
  detalle: 'Instalación SYS-01 creada',
  timestamp: '2026-12-13T21:30:00.000Z',
};

test('computeAuditHmac and verifyAuditHmac succeed on intact audit payload', () => {
  const hmac = computeAuditHmac(BASE_AUDIT, TEST_AUDIT_SECRET);
  assert.match(hmac, /^[a-f0-9]{64}$/);
  assert.equal(verifyAuditHmac(BASE_AUDIT, hmac, TEST_AUDIT_SECRET), true);
});

test('verifyAuditHmac rejects tampering of accion, rol, or timestamp', () => {
  const hmac = computeAuditHmac(BASE_AUDIT, TEST_AUDIT_SECRET);

  assert.equal(
    verifyAuditHmac({ ...BASE_AUDIT, accion: 'ELIMINAR_INSTALACION' }, hmac, TEST_AUDIT_SECRET),
    false,
  );
  assert.equal(
    verifyAuditHmac({ ...BASE_AUDIT, rol: 'Encargado de cultivo' }, hmac, TEST_AUDIT_SECRET),
    false,
  );
  assert.equal(
    verifyAuditHmac(
      { ...BASE_AUDIT, timestamp: '2026-12-13T21:30:00.001Z' },
      hmac,
      TEST_AUDIT_SECRET,
    ),
    false,
  );
});

test('verifyAuditHmac rejects plain unkeyed SHA-256 64-char hex digest', () => {
  const plainSha256 = crypto
    .createHash('sha256')
    .update(serializeAuditCanonical(BASE_AUDIT), 'utf8')
    .digest('hex');

  assert.match(plainSha256, /^[a-f0-9]{64}$/);
  assert.equal(verifyAuditHmac(BASE_AUDIT, plainSha256, TEST_AUDIT_SECRET), false);
});

test('client audit action catalog and RBAC matrix enforce least privilege', () => {
  assert.equal(isAllowedClientAuditAction('CAMBIO_ROL_USUARIO'), false);
  assert.equal(isAllowedClientAuditAction('CREAR_INSTALACION'), true);

  assert.equal(canRoleRecordAuditAction('Encargado de cultivo', 'LOGIN_EXITOSO'), true);
  assert.equal(canRoleRecordAuditAction('Encargado de cultivo', 'RESOLVER_ALERTA'), true);
  assert.equal(canRoleRecordAuditAction('Encargado de cultivo', 'CREAR_INSTALACION'), false);
  assert.equal(canRoleRecordAuditAction('Encargado de cultivo', 'GENERAR_INFORME_GESTION'), false);

  assert.equal(canRoleRecordAuditAction('Supervisor', 'GENERAR_INFORME_GESTION'), true);
  assert.equal(canRoleRecordAuditAction('Supervisor', 'RESOLVER_ALERTA'), false);
  assert.equal(canRoleRecordAuditAction('Supervisor', 'CREAR_INSTALACION'), false);

  assert.equal(canRoleRecordAuditAction('Administrador', 'CREAR_INSTALACION'), true);
});

test('loadAuditHmacSecret enforces minimum 32-char secret length', () => {
  assert.equal(loadAuditHmacSecret({ AUDIT_HMAC_SECRET: TEST_AUDIT_SECRET }), TEST_AUDIT_SECRET);
  assert.throws(() => loadAuditHmacSecret({ AUDIT_HMAC_SECRET: 'too_short' }));
});
