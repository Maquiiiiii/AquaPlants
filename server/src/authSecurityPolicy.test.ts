import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyFailedAttempt,
  computeLockoutStatus,
  normalizeAndValidateEmail,
  sanitizeLoginReason,
  validateSecurityPolicyInput,
  type AuthSecurityPolicy,
} from './authSecurityService.js';
import { evaluateRateLimit, type RateLimitEntry } from './rateLimiter.js';

const POLICY: AuthSecurityPolicy = {
  maxFailedAttempts: 5,
  lockoutMinutes: 15,
};

test('applyFailedAttempt accumulates failures and locks account at threshold', () => {
  let record = null;
  let now = 1_000_000;

  for (let i = 1; i <= 4; i += 1) {
    const res = applyFailedAttempt(record, POLICY, now);
    record = res.nextRecord;
    assert.equal(res.justLocked, false);
    assert.equal(res.status.locked, false);
    assert.equal(res.status.failedAttempts, i);
  }

  const fifth = applyFailedAttempt(record, POLICY, now);
  assert.equal(fifth.justLocked, true);
  assert.equal(fifth.status.locked, true);
  assert.equal(fifth.status.failedAttempts, 5);
  assert.equal(fifth.status.remainingSeconds, 15 * 60);
});

test('computeLockoutStatus respects lockout expiration window', () => {
  const start = 1_000_000;
  const fifth = applyFailedAttempt(
    { failedAttempts: 4, lockedUntilMs: null, lastFailedAtMs: start - 1000 },
    POLICY,
    start,
  );

  // 10 minutos después sigue bloqueada (quedan 5 min = 300s)
  const midStatus = computeLockoutStatus(fifth.nextRecord, POLICY, start + 10 * 60_000);
  assert.equal(midStatus.locked, true);
  assert.equal(midStatus.remainingSeconds, 300);

  // 15 minutos después expira y reinicia
  const expiredStatus = computeLockoutStatus(fifth.nextRecord, POLICY, start + 15 * 60_000);
  assert.equal(expiredStatus.locked, false);
  assert.equal(expiredStatus.failedAttempts, 0);
  assert.equal(expiredStatus.remainingSeconds, 0);
});

test('evaluateRateLimit enforces maxRequests and returns 429 Retry-After', () => {
  const store = new Map<string, RateLimitEntry>();
  const now = 5_000_000;

  for (let i = 0; i < 3; i += 1) {
    const ok = evaluateRateLimit(store, '192.168.1.10', now, 60_000, 3);
    assert.equal(ok.allowed, true);
  }

  const blocked = evaluateRateLimit(store, '192.168.1.10', now + 1000, 60_000, 3);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 59);
});

test('normalizeAndValidateEmail and sanitizeLoginReason enforce strict bounds', () => {
  assert.equal(normalizeAndValidateEmail('  Admin@AquaPlants.CL '), 'admin@aquaplants.cl');
  assert.throws(() => normalizeAndValidateEmail('not-an-email'));
  assert.throws(() => normalizeAndValidateEmail(`${'a'.repeat(250)}@x.cl`));

  const cleaned = sanitizeLoginReason('<script>alert(1)</script> Credenciales inválidas');
  assert.equal(cleaned, 'alert(1) Credenciales inválidas');
});

test('validateSecurityPolicyInput accepts valid integer bounds and rejects invalid values', () => {
  assert.deepEqual(validateSecurityPolicyInput(3, 1), {
    max_intentos_fallidos: 3,
    tiempo_bloqueo_minutos: 1,
  });
  assert.deepEqual(validateSecurityPolicyInput(15, 120), {
    max_intentos_fallidos: 15,
    tiempo_bloqueo_minutos: 120,
  });

  assert.throws(() => validateSecurityPolicyInput(2, 15), /max_intentos_fallidos/);
  assert.throws(() => validateSecurityPolicyInput(16, 15), /max_intentos_fallidos/);
  assert.throws(() => validateSecurityPolicyInput(4.5, 15), /max_intentos_fallidos/);
  assert.throws(() => validateSecurityPolicyInput('5', 15), /max_intentos_fallidos/);
  assert.throws(() => validateSecurityPolicyInput(5, 0), /tiempo_bloqueo_minutos/);
  assert.throws(() => validateSecurityPolicyInput(5, 121), /tiempo_bloqueo_minutos/);
  assert.throws(() => validateSecurityPolicyInput(5, 10.5), /tiempo_bloqueo_minutos/);
});
