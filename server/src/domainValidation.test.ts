import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isValidIsoTimestamp,
  isValidPhysicalRange,
  isValidUnitForVariable,
  validateTelemetryDomain,
} from './domainValidation.js';
import { evaluarUmbralSensor } from './telemetryService.js';

test('validateTelemetryDomain accepts valid physical ranges, units, and ISO-8601 timestamps', () => {
  assert.doesNotThrow(() =>
    validateTelemetryDomain({
      tipo_variable: 'caudal',
      unidad: 'L/min',
      valor: 4.8,
      timestamp: '2026-12-13T21:45:00.123Z',
    }),
  );

  assert.doesNotThrow(() =>
    validateTelemetryDomain({
      tipo_variable: 'fotoperiodo',
      unidad: 'horas',
      valor: 16,
      timestamp: '2026-12-13T21:45:00-03:00',
    }),
  );

  assert.doesNotThrow(() =>
    validateTelemetryDomain({
      tipo_variable: 'temperatura',
      unidad: '°C',
      valor: 22.5,
      timestamp: '2026-12-13T21:45:00Z',
    }),
  );
});

test('validateTelemetryDomain rejects out-of-range physical values', () => {
  assert.equal(isValidPhysicalRange('caudal', -0.1), false);
  assert.equal(isValidPhysicalRange('caudal', 501), false);
  assert.equal(isValidPhysicalRange('fotoperiodo', 25), false);
  assert.equal(isValidPhysicalRange('temperatura', -20), false);

  assert.throws(
    () =>
      validateTelemetryDomain({
        tipo_variable: 'fotoperiodo',
        unidad: 'horas',
        valor: 28,
        timestamp: '2026-12-13T21:45:00Z',
      }),
    /fuera de rango físico/,
  );
});

test('validateTelemetryDomain rejects incoherent units for variable type', () => {
  assert.equal(isValidUnitForVariable('caudal', 'ppm'), false);
  assert.equal(isValidUnitForVariable('nutrientes', 'L/min'), false);
  assert.equal(isValidUnitForVariable('nutrientes', 'ppm'), true);
  assert.equal(isValidUnitForVariable('nutrientes', 'mS/cm'), true);

  assert.throws(
    () =>
      validateTelemetryDomain({
        tipo_variable: 'caudal',
        unidad: 'ppm',
        valor: 5,
        timestamp: '2026-12-13T21:45:00Z',
      }),
    /Unidad "ppm" incoherente/,
  );
});

test('validateTelemetryDomain rejects malformed ISO-8601 timestamps', () => {
  assert.equal(isValidIsoTimestamp('2026-12-13'), false);
  assert.equal(isValidIsoTimestamp('13/12/2026 21:45'), false);
  assert.equal(isValidIsoTimestamp('2026-12-13T21:45:00Z'), true);

  assert.throws(
    () =>
      validateTelemetryDomain({
        tipo_variable: 'consumo_hidrico',
        unidad: 'L',
        valor: 25,
        timestamp: '2026-12-13',
      }),
    /formato ISO-8601 estricto/,
  );
});

test('validateTelemetryDomain accepts humedad and nivel_reservorio in 0..100%', () => {
  assert.doesNotThrow(() =>
    validateTelemetryDomain({
      tipo_variable: 'humedad',
      unidad: '%',
      valor: 68.5,
      timestamp: '2026-12-14T02:00:00Z',
    }),
  );

  assert.doesNotThrow(() =>
    validateTelemetryDomain({
      tipo_variable: 'nivel_reservorio',
      unidad: '%',
      valor: 100,
      timestamp: '2026-12-14T02:00:00Z',
    }),
  );
});

test('validateTelemetryDomain rejects percentages outside 0..100 for humedad and nivel_reservorio', () => {
  assert.equal(isValidPhysicalRange('humedad', -0.1), false);
  assert.equal(isValidPhysicalRange('humedad', 100.1), false);
  assert.equal(isValidPhysicalRange('nivel_reservorio', -1), false);
  assert.equal(isValidPhysicalRange('nivel_reservorio', 101), false);

  assert.throws(
    () =>
      validateTelemetryDomain({
        tipo_variable: 'humedad',
        unidad: '%',
        valor: 105,
        timestamp: '2026-12-14T02:00:00Z',
      }),
    /fuera de rango físico/,
  );

  assert.throws(
    () =>
      validateTelemetryDomain({
        tipo_variable: 'nivel_reservorio',
        unidad: 'L',
        valor: 50,
        timestamp: '2026-12-14T02:00:00Z',
      }),
    /Unidad "L" incoherente/,
  );
});

test('evaluarUmbralSensor triggers Crítica alert when nivel_reservorio <= 5%', () => {
  const sensor = {
    id_sensor: 'SEN-HCSR04-01',
    id_sistema: 'sis-1',
    id_dispositivo: 'dev-1',
    tipo_variable: 'nivel_reservorio',
    unidad: '%',
    umbral_min: 6,
    umbral_max: 95,
  };

  const atFive = evaluarUmbralSensor(sensor, 5);
  assert.ok(atFive);
  assert.equal(atFive.nivel, 'Crítica');
  assert.match(atFive.mensaje, /cavitación/);

  const atZero = evaluarUmbralSensor(sensor, 0);
  assert.ok(atZero);
  assert.equal(atZero.nivel, 'Crítica');

  // Valor normal dentro de rango (> 5 y <= umbral_max) no dispara alerta
  assert.equal(evaluarUmbralSensor(sensor, 50), null);
});
