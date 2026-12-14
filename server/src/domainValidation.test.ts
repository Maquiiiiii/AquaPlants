import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isValidIsoTimestamp,
  isValidPhysicalRange,
  isValidUnitForVariable,
  validateTelemetryDomain,
} from './domainValidation.js';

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
