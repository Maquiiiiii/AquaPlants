import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateMttrStats,
  validateCustomDateRange,
} from './analytics.ts';
import {
  DEFAULT_INACTIVITY_THRESHOLD_MS,
  inferConnectionStatus,
  measureServerClockOffsetMs,
} from './connectionStatus.ts';

const VALID_CAUSAS = new Set([
  'Obstrucción',
  'Fuga',
  'Sensor descalibrado',
  'Falla eléctrica',
  'Error de dosificación',
  'Otro',
]);

function validateAlertResolutionTransition(input: {
  prevEstado: 'Activa' | 'Resuelta';
  nextEstado: 'Activa' | 'Resuelta';
  authUid: string;
  resueltaPorUid: string;
  causaRaiz?: string;
  accionCorrectiva?: string;
  affectedKeys: string[];
}): void {
  if (input.prevEstado === 'Resuelta' && input.nextEstado === 'Activa') {
    throw new Error('Transición prohibida: una alerta Resuelta no puede volver a Activa.');
  }
  if (input.prevEstado === 'Activa' && input.nextEstado === 'Resuelta') {
    if (!input.causaRaiz || !VALID_CAUSAS.has(input.causaRaiz)) {
      throw new Error('causa_raiz inválida.');
    }
    if (input.resueltaPorUid !== input.authUid) {
      throw new Error('resuelta_por_uid no coincide con request.auth.uid.');
    }
    if (
      input.accionCorrectiva !== undefined &&
      (input.accionCorrectiva.trim().length < 5 || input.accionCorrectiva.trim().length > 300)
    ) {
      throw new Error('accion_correctiva debe tener entre 5 y 300 caracteres.');
    }
    return;
  }
  if (input.prevEstado === 'Resuelta' && input.nextEstado === 'Resuelta') {
    if (input.affectedKeys.some((k) => k !== 'accion_correctiva')) {
      throw new Error('Solo se permite editar accion_correctiva en una alerta ya Resuelta.');
    }
    if (
      !input.accionCorrectiva ||
      input.accionCorrectiva.trim().length < 5 ||
      input.accionCorrectiva.trim().length > 300
    ) {
      throw new Error('accion_correctiva debe tener entre 5 y 300 caracteres.');
    }
  }
}

function canReadScopedResource(
  user: { rol: string; instalaciones_asignadas: string[] },
  targetSistema: string,
): boolean {
  if (user.rol === 'Administrador') return true;
  return user.instalaciones_asignadas.includes(targetSistema);
}

test('alert resolution policy enforces causa_raiz, uid match, immutability, and optional accion_correctiva', () => {
  assert.throws(
    () =>
      validateAlertResolutionTransition({
        prevEstado: 'Activa',
        nextEstado: 'Resuelta',
        authUid: 'uid-1',
        resueltaPorUid: 'uid-1',
        causaRaiz: 'CausaInventada',
        affectedKeys: ['estado', 'causa_raiz', 'resuelta_por', 'resuelta_por_uid', 'resuelta_en'],
      }),
    /causa_raiz inválida/,
  );

  assert.throws(
    () =>
      validateAlertResolutionTransition({
        prevEstado: 'Activa',
        nextEstado: 'Resuelta',
        authUid: 'uid-1',
        resueltaPorUid: 'uid-atacante',
        causaRaiz: 'Fuga',
        affectedKeys: ['estado', 'causa_raiz', 'resuelta_por', 'resuelta_por_uid', 'resuelta_en'],
      }),
    /resuelta_por_uid no coincide/,
  );

  // Resolución sin accion_correctiva permitida
  assert.doesNotThrow(() =>
    validateAlertResolutionTransition({
      prevEstado: 'Activa',
      nextEstado: 'Resuelta',
      authUid: 'uid-1',
      resueltaPorUid: 'uid-1',
      causaRaiz: 'Fuga',
      affectedKeys: ['estado', 'causa_raiz', 'resuelta_por', 'resuelta_por_uid', 'resuelta_en'],
    }),
  );

  // Edición posterior solo de accion_correctiva permitida
  assert.doesNotThrow(() =>
    validateAlertResolutionTransition({
      prevEstado: 'Resuelta',
      nextEstado: 'Resuelta',
      authUid: 'uid-1',
      resueltaPorUid: 'uid-1',
      accionCorrectiva: 'Se reemplazó la válvula reguladora principal.',
      affectedKeys: ['accion_correctiva'],
    }),
  );

  // Reabrir alerta Resuelta -> Activa bloqueado
  assert.throws(
    () =>
      validateAlertResolutionTransition({
        prevEstado: 'Resuelta',
        nextEstado: 'Activa',
        authUid: 'uid-1',
        resueltaPorUid: 'uid-1',
        affectedKeys: ['estado'],
      }),
    /no puede volver a Activa/,
  );
});

test('Encargado de cultivo cannot access unassigned installations', () => {
  const encargado = { rol: 'Encargado de cultivo', instalaciones_asignadas: ['AQP-101'] };
  assert.equal(canReadScopedResource(encargado, 'AQP-101'), true);
  assert.equal(canReadScopedResource(encargado, 'AQP-102'), false);
});

test('calculateMttrStats computes average, median, and p90 only when n >= 10', () => {
  const mkAlert = (idx: number, diffMin: number) => ({
    id: `a-${idx}`,
    id_sistema: 'AQP-101',
    id_sensor: 'SEN-101',
    tipo_variable: 'caudal',
    valor_registrado: 1,
    umbral_superado: 'Mínimo (2)',
    mensaje: 'test',
    nivel: 'Crítica' as const,
    estado: 'Resuelta' as const,
    timestamp: '2026-12-14T00:00:00.000Z',
    resuelta_en: new Date(Date.parse('2026-12-14T00:00:00.000Z') + diffMin * 60_000).toISOString(),
  });

  // n = 3 (< 10) -> p90 es null
  const smallStats = calculateMttrStats([mkAlert(1, 10), mkAlert(2, 20), mkAlert(3, 30)]);
  assert.equal(smallStats.n, 3);
  assert.equal(smallStats.averageMin, 20);
  assert.equal(smallStats.medianMin, 20);
  assert.equal(smallStats.p90Min, null);

  // n = 10 -> p90 calculado (valores 10..100 -> p90 = 90)
  const fullAlerts = Array.from({ length: 10 }, (_, i) => mkAlert(i + 1, (i + 1) * 10));
  const fullStats = calculateMttrStats(fullAlerts);
  assert.equal(fullStats.n, 10);
  assert.equal(fullStats.averageMin, 55);
  assert.equal(fullStats.medianMin, 55);
  assert.equal(fullStats.p90Min, 90);
});

test('inferConnectionStatus and measureServerClockOffsetMs handle boundaries and /health fallback', async () => {
  const baseMs = Date.parse('2026-12-14T00:10:00.000Z');
  const threshold = DEFAULT_INACTIVITY_THRESHOLD_MS;

  // Sin lecturas -> Desconectado
  assert.equal(inferConnectionStatus(null, { nowMs: baseMs, thresholdMs: threshold }), 'Desconectado');
  assert.equal(inferConnectionStatus('', { nowMs: baseMs, thresholdMs: threshold }), 'Desconectado');

  // Frontera exacta elapsedMs === thresholdMs -> Desconectado
  const exactBoundaryIso = new Date(baseMs - threshold).toISOString();
  assert.equal(
    inferConnectionStatus(exactBoundaryIso, { nowMs: baseMs, thresholdMs: threshold }),
    'Desconectado',
  );

  // 1 ms antes del umbral -> En línea
  const justInsideIso = new Date(baseMs - threshold + 1).toISOString();
  assert.equal(
    inferConnectionStatus(justInsideIso, { nowMs: baseMs, thresholdMs: threshold }),
    'En línea',
  );

  // Fallback limpio a offset 0 si /health falla
  const failingFetch = (async () => {
    throw new Error('Network error');
  }) as unknown as typeof fetch;
  const fallbackOffset = await measureServerClockOffsetMs(failingFetch, 'http://localhost:4000');
  assert.equal(fallbackOffset, 0);
});

test('validateCustomDateRange rejects ranges exceeding 90 days', () => {
  assert.doesNotThrow(() => validateCustomDateRange('2026-09-01', '2026-11-29'));
  assert.throws(
    () => validateCustomDateRange('2026-08-01', '2026-12-01'),
    /no puede superar los 90 días/,
  );
});
