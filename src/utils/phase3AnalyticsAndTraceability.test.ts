import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateMttrByRootCause,
  calculateMttrStats,
  calculateVpd,
  computeWaterFlowCorrelation,
  computeWaterFlowPearsonR,
  validateCustomDateRange,
} from './analytics.ts';
import { buildCsvContent } from './csvExport.ts';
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

test('calculateVpd classifies all 4 agronomic bands and returns null on invalid inputs', () => {
  // 1. Riesgo fúngico (< 0.4 kPa): 20 °C, 90% RH -> SVP ~2.338, VPD ~0.23 kPa
  const fungal = calculateVpd(20, 90);
  assert.ok(fungal !== null);
  assert.equal(fungal.kpa, 0.23);
  assert.equal(fungal.status, 'riesgo_fungico');

  // 2. Óptimo (0.4..1.2 kPa): 22 °C, 65% RH -> SVP ~2.643, VPD ~0.93 kPa
  const optimal = calculateVpd(22, 65);
  assert.ok(optimal !== null);
  assert.equal(optimal.kpa, 0.93);
  assert.equal(optimal.status, 'optimo');

  // 3. Demanda alta (> 1.2..1.6 kPa): 24 °C, 52% RH -> SVP ~2.983, VPD ~1.43 kPa
  const highDemand = calculateVpd(24, 52);
  assert.ok(highDemand !== null);
  assert.equal(highDemand.kpa, 1.43);
  assert.equal(highDemand.status, 'demanda_alta');

  // 4. Estrés hídrico (> 1.6 kPa): 30 °C, 40% RH -> SVP ~4.243, VPD ~2.55 kPa
  const stress = calculateVpd(30, 40);
  assert.ok(stress !== null);
  assert.equal(stress.kpa, 2.55);
  assert.equal(stress.status, 'estres_hidrico');

  // Inválidos
  assert.equal(calculateVpd(null, 60), null);
  assert.equal(calculateVpd(22, undefined), null);
  assert.equal(calculateVpd(Number.NaN, 60), null);
  assert.equal(calculateVpd(22, Number.POSITIVE_INFINITY), null);
  assert.equal(calculateVpd(22, -1), null);
  assert.equal(calculateVpd(22, 100.1), null);
  assert.equal(calculateVpd(-237.3, 50), null);
});

test('calculateMttrByRootCause groups resolved alerts, ignores unresolved/negative durations, and sorts descending', () => {
  const baseMs = Date.parse('2026-12-14T00:00:00.000Z');
  const mkResolved = (
    id: string,
    causa_raiz: 'Fuga' | 'Obstrucción' | 'Falla eléctrica',
    diffMin: number,
  ) => ({
    id,
    id_sistema: 'AQP-101',
    id_sensor: 'SEN-101',
    tipo_variable: 'caudal',
    valor_registrado: 1,
    umbral_superado: 'Mínimo (2)',
    mensaje: 'test',
    nivel: 'Crítica' as const,
    estado: 'Resuelta' as const,
    causa_raiz,
    timestamp: new Date(baseMs).toISOString(),
    resuelta_en: new Date(baseMs + diffMin * 60_000).toISOString(),
  });

  const alerts = [
    // Fuga: 10, 20, 90 -> avg 40.0, median 20.0
    mkResolved('a-1', 'Fuga', 10),
    mkResolved('a-2', 'Fuga', 20),
    mkResolved('a-3', 'Fuga', 90),
    // Falla eléctrica: 50, 70 -> avg 60.0, median 60.0
    mkResolved('a-4', 'Falla eléctrica', 50),
    mkResolved('a-5', 'Falla eléctrica', 70),
    // Duración negativa descartada
    mkResolved('a-neg', 'Obstrucción', -15),
    // Alerta activa ignorada
    {
      ...mkResolved('a-act', 'Obstrucción', 120),
      estado: 'Activa' as const,
      resuelta_en: undefined,
    },
  ];

  const grouped = calculateMttrByRootCause(alerts);
  assert.equal(grouped.length, 2);
  assert.deepEqual(grouped[0], {
    causaRaiz: 'Falla eléctrica',
    count: 2,
    avgMinutes: 60,
    medianMinutes: 60,
  });
  assert.deepEqual(grouped[1], {
    causaRaiz: 'Fuga',
    count: 3,
    avgMinutes: 40,
    medianMinutes: 20,
  });
});

test('buildCsvContent emits UTF-8 BOM, RFC 4180 escaping, accents, and safe CSV injection neutralization', () => {
  const csv = buildCsvContent(
    ['Instalación', 'Observación', 'Temperatura (°C)', 'Fórmula'],
    [
      [
        'Invernadero "Norte", Sector 1',
        'Riego óptimo\ncon tildes áéíóú',
        -5.25,
        '=CMD("calc")',
      ],
      ['AQP-02', '+SUM(A1:A2)', 22.5, '-1+1'],
      ['AQP-03', '@HYPERLINK("http://x")', null, undefined],
    ],
  );

  assert.ok(csv.startsWith('\uFEFF'));
  const expected = [
    'Instalación,Observación,Temperatura (°C),Fórmula',
    '"Invernadero ""Norte"", Sector 1","Riego óptimo\ncon tildes áéíóú",-5.25,"\'=CMD(""calc"")"',
    'AQP-02,\'+SUM(A1:A2),22.5,\'-1+1',
    'AQP-03,"\'@HYPERLINK(""http://x"")",,',
  ].join('\r\n');

  assert.equal(csv, `\uFEFF${expected}`);
});

test('computeWaterFlowPearsonR handles small samples, zero variance, and valid correlation', () => {
  const tooFew = computeWaterFlowPearsonR([
    { bucket: '01/12 08:00', consumo_hidrico: 10, caudal: 2 },
    { bucket: '01/12 09:00', consumo_hidrico: 20, caudal: 4 },
    { bucket: '01/12 10:00', consumo_hidrico: 30, caudal: 6 },
    { bucket: '01/12 11:00', consumo_hidrico: 40, caudal: 8 },
  ]);
  assert.equal(tooFew.r, null);
  assert.equal(tooFew.n, 4);

  const zeroVar = computeWaterFlowPearsonR([
    { bucket: '01/12 08:00', consumo_hidrico: 10, caudal: 5 },
    { bucket: '01/12 09:00', consumo_hidrico: 10, caudal: 5 },
    { bucket: '01/12 10:00', consumo_hidrico: 10, caudal: 5 },
    { bucket: '01/12 11:00', consumo_hidrico: 10, caudal: 5 },
    { bucket: '01/12 12:00', consumo_hidrico: 10, caudal: 5 },
  ]);
  assert.equal(zeroVar.r, null);
  assert.equal(zeroVar.n, 5);

  const positive = computeWaterFlowPearsonR([
    { bucket: '01/12 08:00', consumo_hidrico: 10, caudal: 2 },
    { bucket: '01/12 09:00', consumo_hidrico: 20, caudal: 4 },
    { bucket: '01/12 10:00', consumo_hidrico: 30, caudal: 6 },
    { bucket: '01/12 11:00', consumo_hidrico: 40, caudal: 8 },
    { bucket: '01/12 12:00', consumo_hidrico: 50, caudal: 10 },
  ]);
  assert.equal(positive.r, 1);
  assert.equal(positive.n, 5);
});

test('computeWaterFlowCorrelation formats DD/MM HH:00 and preserves chronological order across months', () => {
  const baseMed = {
    id_sistema: 'sis-1',
    id_dispositivo: 'dev-1',
    id_sensor: 'sen-1',
    estado_conexion: 'En línea' as const,
    alerta: false,
    hash_integridad: 'a'.repeat(64),
  };

  const points = computeWaterFlowCorrelation([
    {
      ...baseMed,
      id: 'm2',
      tipo_variable: 'caudal',
      valor: 12,
      unidad: 'L/min',
      timestamp: '2026-12-01T10:15:00Z',
    },
    {
      ...baseMed,
      id: 'm1',
      tipo_variable: 'consumo_hidrico',
      valor: 45,
      unidad: 'L',
      timestamp: '2026-11-30T22:15:00Z',
    },
  ]);

  assert.equal(points.length, 2);
  assert.match(points[0].bucket, /^30\/11 /);
  assert.match(points[1].bucket, /^01\/12 /);
});
