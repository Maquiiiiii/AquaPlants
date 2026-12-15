import assert from 'node:assert/strict';
import test from 'node:test';
import { diagnoseAlert } from './alertDiagnostics.ts';
import type { TipoVariable } from '../types/domain';

const ALL_VARIABLES: Array<{
  variable: TipoVariable;
  min: number;
  max: number;
  lowVal: number;
  highVal: number;
}> = [
  { variable: 'caudal', min: 10, max: 30, lowVal: 6.5, highVal: 42 },
  { variable: 'nutrientes', min: 600, max: 1200, lowVal: 450, highVal: 1500 },
  { variable: 'consumo_hidrico', min: 20, max: 80, lowVal: 12, highVal: 95 },
  { variable: 'fotoperiodo', min: 12, max: 16, lowVal: 8, highVal: 20 },
  { variable: 'temperatura', min: 18, max: 28, lowVal: 12, highVal: 34 },
  { variable: 'humedad', min: 50, max: 75, lowVal: 35, highVal: 88 },
  { variable: 'nivel_reservorio', min: 25, max: 90, lowVal: 15, highVal: 96 },
];

test('diagnoseAlert cubre las 7 variables en dirección bajo y alto con hipótesis y contexto', () => {
  for (const item of ALL_VARIABLES) {
    const low = diagnoseAlert({
      tipo_variable: item.variable,
      valor: item.lowVal,
      umbral_min: item.min,
      umbral_max: item.max,
      nivel: 'Advertencia',
      nombrePlanta: 'Lechuga Hidropónica',
    });

    assert.equal(low.direccion, 'bajo', `${item.variable} bajo`);
    assert.equal(low.posibleFallaSensor, false);
    assert.ok((low.desviacionAbsoluta ?? 0) < 0);
    assert.ok(low.posiblesCausas.length >= 2 && low.posiblesCausas.length <= 3);
    assert.ok(low.posiblesCausas.every((c) => c.toLowerCase().includes('posible')));
    assert.match(low.impactoCultivo, /Lechuga Hidropónica/);
    assert.ok(low.accionSugerida.length > 0);

    const high = diagnoseAlert({
      tipo_variable: item.variable,
      valor: item.highVal,
      umbral_min: item.min,
      umbral_max: item.max,
      nivel: 'Crítica',
      nombrePlanta: 'Albahaca Genovesa',
    });

    assert.equal(high.direccion, 'alto', `${item.variable} alto`);
    assert.equal(high.posibleFallaSensor, false);
    assert.ok((high.desviacionAbsoluta ?? 0) > 0);
    assert.ok(high.posiblesCausas.length >= 2 && high.posiblesCausas.length <= 3);
    assert.match(high.impactoCultivo, /Albahaca Genovesa/);
    assert.match(high.resumenDesvio, /^Crítica:/);
    assert.match(high.accionSugerida, /^Acción prioritaria:/);
  }
});

test('diagnoseAlert detecta riesgo de cavitación / trabajo en seco cuando nivel_reservorio <= 5', () => {
  const res = diagnoseAlert({
    tipo_variable: 'nivel_reservorio',
    valor: 4,
    umbral_min: 20,
    umbral_max: 90,
    nivel: 'Crítica',
    nombrePlanta: 'Tomate Cherry',
  });

  assert.equal(res.direccion, 'bajo');
  assert.equal(res.posibleFallaSensor, false);
  assert.match(res.impactoCultivo, /cavitaci[oó]n|trabajo en seco/i);
  assert.match(res.accionSugerida, /bomba|cavitaci[oó]n/i);
});

test('diagnoseAlert interpreta fotoperiodo bajo y alto como horas acumuladas de luz', () => {
  const low = diagnoseAlert({
    tipo_variable: 'fotoperiodo',
    valor: 6,
    umbral_min: 12,
    umbral_max: 16,
    nivel: 'Advertencia',
  });
  const high = diagnoseAlert({
    tipo_variable: 'fotoperiodo',
    valor: 21,
    umbral_min: 12,
    umbral_max: 16,
    nivel: 'Advertencia',
  });

  assert.match(low.posiblesCausas.join(' '), /horas acumuladas de luz/i);
  assert.match(low.impactoCultivo, /lum[ií]nico acumulado/i);
  assert.match(high.posiblesCausas.join(' '), /horas acumuladas de luz/i);
  assert.match(high.impactoCultivo, /lum[ií]nico acumulado/i);
});

test('diagnoseAlert prioriza posibleFallaSensor ante valores físicamente imposibles', () => {
  const cases: Array<{ variable: TipoVariable; valor: number | null }> = [
    { variable: 'caudal', valor: -2 },
    { variable: 'nutrientes', valor: -10 },
    { variable: 'consumo_hidrico', valor: -0.5 },
    { variable: 'humedad', valor: 105 },
    { variable: 'humedad', valor: -1 },
    { variable: 'nivel_reservorio', valor: 110 },
    { variable: 'fotoperiodo', valor: 26 },
    { variable: 'temperatura', valor: -25 },
    { variable: 'temperatura', valor: 85 },
    { variable: 'temperatura', valor: Number.NaN },
    { variable: 'caudal', valor: null },
  ];

  for (const c of cases) {
    const res = diagnoseAlert({
      tipo_variable: c.variable,
      valor: c.valor,
      umbral_min: 10,
      umbral_max: 50,
      nivel: 'Crítica',
    });
    assert.equal(res.posibleFallaSensor, true, `${c.variable}=${String(c.valor)}`);
    assert.equal(res.direccion, 'indeterminado');
    assert.equal(res.desviacionAbsoluta, null);
    assert.match(res.accionSugerida, /sensor|cableado/i);
  }
});

test('diagnoseAlert maneja casos borde: bordes exactos, umbral 0, umbral_min === umbral_max, rango invertido y sin nombrePlanta', () => {
  // Borde exacto mínimo y máximo
  const atMin = diagnoseAlert({
    tipo_variable: 'temperatura',
    valor: 18,
    umbral_min: 18,
    umbral_max: 28,
    nivel: 'Advertencia',
  });
  assert.equal(atMin.direccion, 'en_rango');
  assert.equal(atMin.desviacionAbsoluta, 0);

  const atMax = diagnoseAlert({
    tipo_variable: 'temperatura',
    valor: 28,
    umbral_min: 18,
    umbral_max: 28,
    nivel: 'Advertencia',
  });
  assert.equal(atMax.direccion, 'en_rango');
  assert.equal(atMax.desviacionAbsoluta, 0);

  // umbral_min === umbral_max: desviacionRelativaRango debe ser null
  const zeroSpan = diagnoseAlert({
    tipo_variable: 'caudal',
    valor: 15,
    umbral_min: 10,
    umbral_max: 10,
    nivel: 'Advertencia',
  });
  assert.equal(zeroSpan.direccion, 'alto');
  assert.equal(zeroSpan.desviacionAbsoluta, 5);
  assert.equal(zeroSpan.desviacionRelativaRango, null);

  // Umbral en 0: desviacionPorcentajeUmbral debe ser null (sin división por cero)
  const zeroThreshold = diagnoseAlert({
    tipo_variable: 'temperatura',
    valor: -3.5,
    umbral_min: 0,
    umbral_max: 25,
    nivel: 'Advertencia',
  });
  assert.equal(zeroThreshold.direccion, 'bajo');
  assert.equal(zeroThreshold.desviacionAbsoluta, -3.5);
  assert.equal(zeroThreshold.desviacionPorcentajeUmbral, null);
  assert.equal(zeroThreshold.desviacionRelativaRango, -0.14);

  // Rango invertido (umbral_min > umbral_max): indeterminado y desviaciones null
  const inverted = diagnoseAlert({
    tipo_variable: 'humedad',
    valor: 60,
    umbral_min: 80,
    umbral_max: 40,
    nivel: 'Advertencia',
  });
  assert.equal(inverted.direccion, 'indeterminado');
  assert.equal(inverted.posibleFallaSensor, false);
  assert.equal(inverted.desviacionAbsoluta, null);
  assert.equal(inverted.desviacionPorcentajeUmbral, null);
  assert.equal(inverted.desviacionRelativaRango, null);

  // Sin nombrePlanta y con diasDesdeSiembra
  const genericCrop = diagnoseAlert({
    tipo_variable: 'nutrientes',
    valor: 1400,
    umbral_min: 600,
    umbral_max: 1200,
    nivel: 'Advertencia',
    nombrePlanta: null,
    diasDesdeSiembra: 18,
  });
  assert.match(genericCrop.impactoCultivo, /el cultivo activo/);
  assert.match(genericCrop.impactoCultivo, /día 18 desde siembra/);
});
