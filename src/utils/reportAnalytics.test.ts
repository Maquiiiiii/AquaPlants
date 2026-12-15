import assert from 'node:assert/strict';
import test from 'node:test';
import { computeCropProgress, computeHarvestCountdown } from '../data/cropCatalog.ts';
import type { Alerta, Cultivo, Instalacion, Medicion, Sensor } from '../types/domain';
import {
  buildExecutiveSummaryLines,
  computeCropTrafficLight,
  computeDataReliability,
  computeHistoricalVpdSummary,
  computePeriodDeltas,
  computeRobustVariableStats,
  detectSensorAnomalies,
  getPreviousPeriodBounds,
} from './reportAnalytics.ts';

function makeSensor(overrides: Partial<Sensor> = {}): Sensor {
  return {
    id: 'sen-1',
    id_sensor: 'SEN-01',
    id_sistema: 'AQP-001',
    id_dispositivo: 'ESP-01',
    tipo_variable: 'temperatura',
    unidad: '°C',
    umbral_min: 18,
    umbral_max: 28,
    estado: 'Activo',
    ...overrides,
  };
}

function makeMedicion(overrides: Partial<Medicion> = {}): Medicion {
  return {
    id: 'med-1',
    id_sistema: 'AQP-001',
    id_dispositivo: 'ESP-01',
    id_sensor: 'SEN-01',
    tipo_variable: 'temperatura',
    valor: 22,
    unidad: '°C',
    timestamp: '2026-12-14T00:00:00.000Z',
    estado_conexion: 'En línea',
    alerta: false,
    hash_integridad: 'h',
    ...overrides,
  };
}

function makeCultivo(overrides: Partial<Cultivo> = {}): Cultivo {
  return {
    id: 'cul-1',
    id_cultivo: 'CUL-001',
    id_sistema: 'AQP-001',
    nombre_planta: 'Lechuga hidropónica',
    fecha_siembra: '2026-11-20',
    estado: 'Activo',
    ...overrides,
  };
}

function makeInstalacion(overrides: Partial<Instalacion> = {}): Instalacion {
  return {
    id: 'inst-1',
    id_sistema: 'AQP-001',
    nombre: 'Invernadero Norte',
    ubicacion_cifrada: 'enc',
    token_dispositivo_cifrado: 'tok',
    estado_conexion: 'En línea',
    ultima_comunicacion: '2026-12-14T04:00:00.000Z',
    ...overrides,
  };
}

function makeAlerta(overrides: Partial<Alerta> = {}): Alerta {
  return {
    id: 'al-1',
    id_sistema: 'AQP-001',
    id_sensor: 'SEN-01',
    tipo_variable: 'temperatura',
    valor_registrado: 32,
    umbral_superado: 'Máx. 28 °C',
    mensaje: 'Temperatura alta',
    nivel: 'Crítica',
    estado: 'Activa',
    timestamp: '2026-12-14T02:00:00.000Z',
    ...overrides,
  };
}

test('computeRobustVariableStats maneja período vacío y n = 1 y todos iguales', () => {
  const sensores = [makeSensor()];
  const emptyStats = computeRobustVariableStats([], sensores);
  const tempEmpty = emptyStats.find((s) => s.tipo_variable === 'temperatura')!;
  assert.equal(tempEmpty.lecturasValidas, 0);
  assert.equal(tempEmpty.p50, null);
  assert.equal(tempEmpty.p95, null);
  assert.equal(tempEmpty.porcentajeEnRango, null);

  const singleStats = computeRobustVariableStats([makeMedicion({ valor: 23.5 })], sensores);
  const tempSingle = singleStats.find((s) => s.tipo_variable === 'temperatura')!;
  assert.equal(tempSingle.lecturasValidas, 1);
  assert.equal(tempSingle.p50, 23.5);
  assert.equal(tempSingle.p95, 23.5);
  assert.equal(tempSingle.porcentajeEnRango, 100);

  const equalReadings = Array.from({ length: 6 }, (_, i) =>
    makeMedicion({
      id: `eq-${i}`,
      valor: 21,
      timestamp: new Date(Date.UTC(2026, 11, 14, 0, i)).toISOString(),
    }),
  );
  const equalStats = computeRobustVariableStats(equalReadings, sensores);
  const tempEqual = equalStats.find((s) => s.tipo_variable === 'temperatura')!;
  assert.equal(tempEqual.p50, 21);
  assert.equal(tempEqual.p95, 21);
});

test('detectSensorAnomalies excluye NaN/valores imposibles de p50/p95/% En rango y detecta valor congelado (>=6, excluyendo fotoperiodo)', () => {
  const sensores = [
    makeSensor({ id_sensor: 'SEN-HUM', tipo_variable: 'humedad', unidad: '%', umbral_min: 50, umbral_max: 80 }),
    makeSensor({ id_sensor: 'SEN-FOT', tipo_variable: 'fotoperiodo', unidad: 'horas', umbral_min: 12, umbral_max: 16 }),
  ];

  const meds: Medicion[] = [
    makeMedicion({ id: 'h-bad-1', id_sensor: 'SEN-HUM', tipo_variable: 'humedad', valor: 130, unidad: '%' }),
    makeMedicion({ id: 'h-bad-2', id_sensor: 'SEN-HUM', tipo_variable: 'humedad', valor: Number.NaN, unidad: '%' }),
    // 6 valores congelados válidos físicamente (60%)
    ...Array.from({ length: 6 }, (_, i) =>
      makeMedicion({
        id: `h-ok-${i}`,
        id_sensor: 'SEN-HUM',
        tipo_variable: 'humedad',
        valor: 60,
        unidad: '%',
        timestamp: new Date(Date.UTC(2026, 11, 14, 1, i)).toISOString(),
      }),
    ),
    // 6 valores iguales en fotoperiodo NO deben marcarse como congelados
    ...Array.from({ length: 6 }, (_, i) =>
      makeMedicion({
        id: `f-ok-${i}`,
        id_sensor: 'SEN-FOT',
        tipo_variable: 'fotoperiodo',
        valor: 14,
        unidad: 'horas',
        timestamp: new Date(Date.UTC(2026, 11, 14, 1, i)).toISOString(),
      }),
    ),
  ];

  const anomalies = detectSensorAnomalies(meds);
  assert.equal(anomalies.physicalFailureCount, 2);
  assert.equal(anomalies.frozenSensorIds.has('SEN-HUM'), true);
  assert.equal(anomalies.frozenSensorIds.has('SEN-FOT'), false);

  const stats = computeRobustVariableStats(meds, sensores);
  const humStats = stats.find((s) => s.tipo_variable === 'humedad')!;
  assert.equal(humStats.lecturasValidas, 6);
  assert.equal(humStats.posiblesFallasSensor, 2);
  assert.equal(humStats.p50, 60);
  assert.equal(humStats.p95, 60);
  assert.equal(humStats.max, 60);
  assert.equal(humStats.porcentajeEnRango, 100);
});

test('computeHistoricalVpdSummary empareja dentro de 5 min, filtra fallas previas y retorna null si falta sensor', () => {
  const sensores = [
    makeSensor({ id_sensor: 'T1', id_sistema: 'AQP-001', tipo_variable: 'temperatura' }),
    makeSensor({ id_sensor: 'H1', id_sistema: 'AQP-001', tipo_variable: 'humedad', unidad: '%', umbral_min: 50, umbral_max: 80 }),
    // AQP-002 solo tiene temperatura (sin humedad)
    makeSensor({ id_sensor: 'T2', id_sistema: 'AQP-002', tipo_variable: 'temperatura' }),
  ];

  const cultivos = [
    makeCultivo({ id_sistema: 'AQP-001', nombre_planta: 'Lechuga hidropónica' }),
    makeCultivo({ id: 'cul-2', id_cultivo: 'CUL-002', id_sistema: 'AQP-002', nombre_planta: 'Albahaca' }),
  ];

  const meds: Medicion[] = [
    // Par válido dentro de 2 min: T=22°C, HR=65% -> VPD ~0.92 kPa (en 0.8-1.2 kPa)
    makeMedicion({ id: 't-ok', id_sensor: 'T1', tipo_variable: 'temperatura', valor: 22, timestamp: '2026-12-14T02:00:00.000Z' }),
    makeMedicion({ id: 'h-ok', id_sensor: 'H1', tipo_variable: 'humedad', valor: 65, timestamp: '2026-12-14T02:02:00.000Z' }),
    // Falla física de humedad en medio (120%): debe filtrarse antes de emparejar
    makeMedicion({ id: 'h-bad', id_sensor: 'H1', tipo_variable: 'humedad', valor: 120, timestamp: '2026-12-14T02:00:30.000Z' }),
    // Par fuera de ventana (> 5 min): T a las 03:00, H a las 03:10
    makeMedicion({ id: 't-far', id_sensor: 'T1', tipo_variable: 'temperatura', valor: 24, timestamp: '2026-12-14T03:00:00.000Z' }),
    makeMedicion({ id: 'h-far', id_sensor: 'H1', tipo_variable: 'humedad', valor: 60, timestamp: '2026-12-14T03:10:00.000Z' }),
    // AQP-002 sin sensor de humedad
    makeMedicion({ id: 't2', id_sistema: 'AQP-002', id_sensor: 'T2', tipo_variable: 'temperatura', valor: 23, timestamp: '2026-12-14T02:00:00.000Z' }),
  ];

  const summary = computeHistoricalVpdSummary(meds, sensores, cultivos);
  assert.equal(summary.totalParesValidos, 1);
  assert.equal(summary.bySystem.get('AQP-001')?.paresValidos, 1);
  assert.equal(summary.bySystem.get('AQP-001')?.dpvOptimoPct, 100);
  assert.equal(summary.bySystem.get('AQP-002') ?? null, null);
});

test('getPreviousPeriodBounds y computePeriodDeltas respetan MIN_DELTA_SAMPLE y polaridad de negocio', () => {
  const bounds = { startMs: 1_000_000, endMs: 2_000_000 };
  const prev = getPreviousPeriodBounds(bounds);
  assert.equal(prev.startMs, 0);
  assert.equal(prev.endMs, 1_000_000);

  const sensores = [makeSensor()];
  const currentMed = Array.from({ length: 6 }, (_, i) =>
    makeMedicion({ id: `cm-${i}`, valor: 22 }),
  );

  // Período previo vacío -> insufficient_data
  const insufficient = computePeriodDeltas({
    currentMediciones: currentMed,
    previousMediciones: [],
    currentAlertas: [makeAlerta()],
    previousAlertas: [],
    sensores,
  });
  const slaIns = insufficient.find((d) => d.key === 'sla_cumplimiento')!;
  assert.equal(slaIns.status, 'insufficient_data');
  assert.equal(slaIns.trend, 'insufficient_data');
  assert.equal(slaIns.previousCount, 0);
  assert.equal(slaIns.currentCount, 6);

  // Período previo con >= 5 lecturas y menos alertas críticas antes -> aumento de alertas = 'worsened'
  const prevMed = Array.from({ length: 6 }, (_, i) =>
    makeMedicion({ id: `pm-${i}`, valor: i === 0 ? 35 : 22 }),
  );
  const withPrev = computePeriodDeltas({
    currentMediciones: currentMed,
    previousMediciones: prevMed,
    currentAlertas: [makeAlerta({ id: 'c1' }), makeAlerta({ id: 'c2' })],
    previousAlertas: [makeAlerta({ id: 'p1' })],
    sensores,
  });

  const slaOk = withPrev.find((d) => d.key === 'sla_cumplimiento')!;
  assert.equal(slaOk.status, 'ok');
  assert.equal(slaOk.higherIsBetter, true);
  assert.equal(slaOk.trend, 'improved');

  const critOk = withPrev.find((d) => d.key === 'alertas_criticas')!;
  assert.equal(critOk.higherIsBetter, false);
  assert.equal(critOk.delta, 1);
  assert.equal(critOk.trend, 'worsened');
});

test('computeCropTrafficLight fuerza rojo por alerta crítica activa y marca sinInstalacion', () => {
  const instalaciones = [makeInstalacion({ id_sistema: 'AQP-001' })];
  const sensores = [makeSensor({ id_sistema: 'AQP-001' })];
  const cultivos = [
    makeCultivo({ id_cultivo: 'C1', id_sistema: 'AQP-001', nombre_planta: 'Lechuga' }),
    makeCultivo({ id: 'c2', id_cultivo: 'C2', id_sistema: 'AQP-999', nombre_planta: 'Menta' }),
  ];
  // 100% en rango, pero con 1 alerta Crítica activa -> debe forzar 'rojo'
  const mediciones = [makeMedicion({ id_sistema: 'AQP-001', valor: 22 })];
  const alertas = [makeAlerta({ id_sistema: 'AQP-001', estado: 'Activa', nivel: 'Crítica' })];

  const rows = computeCropTrafficLight({
    cultivos,
    instalaciones,
    sensores,
    mediciones,
    alertas,
    nowMs: Date.parse('2026-12-14T00:00:00.000Z'),
  });

  const row1 = rows.find((r) => r.id_cultivo === 'C1')!;
  assert.equal(row1.porcentajeEnRango, 100);
  assert.equal(row1.semaforo, 'rojo');
  assert.equal(row1.forzadoPorAlertaCritica, true);
  assert.equal(row1.sinInstalacion, false);
  assert.equal(row1.diasDesdeSiembra, 24);

  const rowOrphan = rows.find((r) => r.id_cultivo === 'C2')!;
  assert.equal(rowOrphan.sinInstalacion, true);

  const reliability = computeDataReliability(mediciones, [
    makeInstalacion({ id_sistema: 'AQP-001' }),
    makeInstalacion({ id: 'i2', id_sistema: 'AQP-002', nombre: 'Torre B' }),
  ]);
  assert.equal(reliability.instalacionesSinReportar.length, 1);
  assert.equal(reliability.instalacionesSinReportar[0].id_sistema, 'AQP-002');

  const lines = buildExecutiveSummaryLines({
    deltas: computePeriodDeltas({
      currentMediciones: mediciones,
      previousMediciones: [],
      currentAlertas: alertas,
      previousAlertas: [],
      sensores,
    }),
    trafficLight: rows,
    reliability,
  });
  assert.ok(lines.length >= 2 && lines.length <= 3);
});

test('computeCropProgress y computeHarvestCountdown respetan diasCiclo personalizado (42 días)', () => {
  const fechaSiembra = '2026-11-01';
  const day10Ms = Date.parse('2026-11-11T00:00:00.000Z');
  const day42Ms = Date.parse('2026-12-13T00:00:00.000Z');

  const progressDay10 = computeCropProgress('Especie Personalizada', fechaSiembra, 'Activo', day10Ms, 42);
  assert.deepEqual(progressDay10, {
    label: 'Día 10 de 42',
    isNearHarvest: false,
  });

  const countdownDay10 = computeHarvestCountdown('Especie Personalizada', fechaSiembra, 'Activo', day10Ms, 42);
  assert.equal(countdownDay10.status, 'in_progress');
  assert.equal(countdownDay10.daysRemaining, 32);

  const progressDay42 = computeCropProgress('Especie Personalizada', fechaSiembra, 'Activo', day42Ms, 42);
  assert.deepEqual(progressDay42, {
    label: 'Próximo a cosecha',
    isNearHarvest: true,
  });

  const countdownDay42 = computeHarvestCountdown('Especie Personalizada', fechaSiembra, 'Activo', day42Ms, 42);
  assert.equal(countdownDay42.status, 'in_window');
  assert.equal(countdownDay42.daysRemaining, 0);
});
