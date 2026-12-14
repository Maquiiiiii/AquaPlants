import assert from 'node:assert/strict';
import test from 'node:test';
import type { Alerta, Sensor } from '../types/domain';
import {
  DEFAULT_EPISODE_MAX_GAP_MS,
  groupActiveAlerts,
} from './alertGrouping.ts';

function makeSensor(overrides: Partial<Sensor> = {}): Sensor {
  return {
    id: 'sen-doc-1',
    id_sensor: 'SEN-001',
    id_sistema: 'AQP-001',
    id_dispositivo: 'ESP32-01',
    tipo_variable: 'caudal',
    unidad: 'L/min',
    umbral_min: 10,
    umbral_max: 30,
    estado: 'Activo',
    ...overrides,
  };
}

function makeAlerta(overrides: Partial<Alerta> = {}): Alerta {
  return {
    id: 'al-1',
    id_sistema: 'AQP-001',
    id_sensor: 'SEN-001',
    tipo_variable: 'caudal',
    valor_registrado: 6,
    umbral_superado: 'Mín. 10 L/min',
    mensaje: 'Caudal bajo umbral',
    nivel: 'Advertencia',
    estado: 'Activa',
    timestamp: '2026-12-14T01:00:00.000Z',
    ...overrides,
  };
}

test('groupActiveAlerts agrupa alertas consecutivas del mismo sensor/variable/dirección dentro de maxGapMs', () => {
  const sensorsById = new Map([['SEN-001', makeSensor()]]);
  const alerts = [
    makeAlerta({
      id: 'a1',
      valor_registrado: 7,
      timestamp: '2026-12-14T01:00:00.000Z',
      nivel: 'Advertencia',
    }),
    makeAlerta({
      id: 'a2',
      valor_registrado: 4.5,
      timestamp: '2026-12-14T02:30:00.000Z',
      nivel: 'Crítica',
    }),
    makeAlerta({
      id: 'a3',
      valor_registrado: 6,
      timestamp: '2026-12-14T03:15:00.000Z',
      nivel: 'Advertencia',
    }),
  ];

  const groups = groupActiveAlerts(alerts, sensorsById);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].count, 3);
  assert.equal(groups[0].direccion, 'bajo');
  assert.equal(groups[0].peakAlert.id, 'a2');
  assert.equal(groups[0].peakAlert.valor_registrado, 4.5);
  assert.equal(groups[0].severity, 'Crítica');
  assert.equal(groups[0].firstTimestamp, '2026-12-14T01:00:00.000Z');
  assert.equal(groups[0].lastTimestamp, '2026-12-14T03:15:00.000Z');
  assert.equal(groups[0].durationMs, 2 * 3_600_000 + 15 * 60_000);
});

test('groupActiveAlerts separa en grupos distintos si cambia la dirección (bajo vs alto)', () => {
  const sensorsById = new Map([['SEN-001', makeSensor()]]);
  const alerts = [
    makeAlerta({
      id: 'low-1',
      valor_registrado: 5,
      timestamp: '2026-12-14T01:00:00.000Z',
    }),
    makeAlerta({
      id: 'high-1',
      valor_registrado: 42,
      timestamp: '2026-12-14T01:30:00.000Z',
      nivel: 'Crítica',
    }),
    makeAlerta({
      id: 'high-2',
      valor_registrado: 48,
      timestamp: '2026-12-14T02:00:00.000Z',
    }),
  ];

  const groups = groupActiveAlerts(alerts, sensorsById);
  assert.equal(groups.length, 2);

  const highGroup = groups.find((g) => g.direccion === 'alto');
  const lowGroup = groups.find((g) => g.direccion === 'bajo');
  assert.ok(highGroup);
  assert.ok(lowGroup);
  assert.equal(highGroup.count, 2);
  assert.equal(highGroup.peakAlert.id, 'high-2');
  assert.equal(highGroup.peakAlert.valor_registrado, 48);
  assert.equal(highGroup.severity, 'Crítica');
  assert.equal(lowGroup.count, 1);
});

test('groupActiveAlerts separa en episodios distintos si la brecha supera maxGapMs (ej. 3 días)', () => {
  const sensorsById = new Map([['SEN-001', makeSensor()]]);
  const alerts = [
    makeAlerta({
      id: 'ep1-a',
      valor_registrado: 8,
      timestamp: '2026-12-10T10:00:00.000Z',
    }),
    makeAlerta({
      id: 'ep1-b',
      valor_registrado: 6,
      timestamp: '2026-12-10T12:00:00.000Z',
    }),
    makeAlerta({
      id: 'ep2-a',
      valor_registrado: 5,
      timestamp: '2026-12-13T15:00:00.000Z',
    }),
  ];

  const groups = groupActiveAlerts(alerts, sensorsById, {
    maxGapMs: DEFAULT_EPISODE_MAX_GAP_MS,
  });

  assert.equal(groups.length, 2);
  // Más reciente primero
  assert.equal(groups[0].count, 1);
  assert.equal(groups[0].peakAlert.id, 'ep2-a');
  assert.equal(groups[1].count, 2);
  assert.equal(groups[1].peakAlert.id, 'ep1-b');
});

test('groupActiveAlerts mantiene grupos de 1 elemento intactos con durationMs 0', () => {
  const sensorsById = new Map([['SEN-002', makeSensor({ id_sensor: 'SEN-002', tipo_variable: 'temperatura', umbral_min: 18, umbral_max: 28 })]]);
  const alerts = [
    makeAlerta({
      id: 'single-1',
      id_sensor: 'SEN-002',
      tipo_variable: 'temperatura',
      valor_registrado: 33,
      timestamp: '2026-12-14T04:00:00.000Z',
    }),
  ];

  const groups = groupActiveAlerts(alerts, sensorsById);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].count, 1);
  assert.equal(groups[0].alerts.length, 1);
  assert.equal(groups[0].durationMs, 0);
  assert.equal(groups[0].peakAlert.id, 'single-1');
});
