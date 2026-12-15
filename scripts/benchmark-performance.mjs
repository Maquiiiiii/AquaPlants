import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import {
  calculateMttrStats,
  computeSystemComplianceRows,
} from '../src/utils/analytics.ts';

const FIRESTORE_BATCH_MAX_OPS = 500;
const ES3_BASELINE_MS = 59_600;
const ANALYTICS_THRESHOLD_MS = 50;

function deriveMedicionDocId(clientEventId) {
  const digest = crypto.createHash('sha256').update(clientEventId.trim(), 'utf8').digest('hex').slice(0, 32);
  return `evt_${digest}`;
}

function deduplicateBatchByEventId(items) {
  const seen = new Set();
  const uniqueItems = [];
  let duplicateCount = 0;

  for (const item of items) {
    const id = typeof item.client_event_id === 'string' ? item.client_event_id.trim() : '';
    if (id.length > 0) {
      if (seen.has(id)) {
        duplicateCount += 1;
        continue;
      }
      seen.add(id);
    }
    uniqueItems.push(item);
  }

  return { uniqueItems, duplicateCount };
}

function chunkWriteOperations(ops, maxOpsPerBatch = FIRESTORE_BATCH_MAX_OPS) {
  const chunks = [];
  for (let i = 0; i < ops.length; i += maxOpsPerBatch) {
    chunks.push(ops.slice(i, i + maxOpsPerBatch));
  }
  return chunks;
}

function generateTelemetryBatch(size, duplicateRatio = 0.1) {
  const items = [];
  const uniqueTarget = Math.max(1, Math.floor(size * (1 - duplicateRatio)));
  const baseMs = Date.parse('2026-06-01T00:00:00.000Z');

  for (let i = 0; i < size; i += 1) {
    const eventIdx = i < uniqueTarget ? i : i % uniqueTarget;
    items.push({
      id_sensor: `sen-${(i % 4) + 1}`,
      id_sistema: `sis-${(i % 2) + 1}`,
      valor: 40 + (i % 45),
      timestamp: new Date(baseMs + i * 1000).toISOString(),
      estado_conexion: i % 5 === 0 ? 'Sincronizado Offline' : 'En línea',
      client_event_id: `evt-batch-${size}-${eventIdx}`,
    });
  }
  return items;
}

function runBatchPreparationBenchmark(batchSize) {
  const rawItems = generateTelemetryBatch(batchSize, 0.1);
  const t0 = performance.now();

  const { uniqueItems, duplicateCount } = deduplicateBatchByEventId(rawItems);

  // Preparación de operaciones de escritura (medición + posible alerta por umbral > 75)
  const writeOps = [];
  for (const item of uniqueItems) {
    const docId = deriveMedicionDocId(item.client_event_id);
    const hash = crypto
      .createHash('sha256')
      .update(`${item.id_sistema}|${item.id_sensor}|${item.valor}|${item.timestamp}`)
      .digest('hex');

    writeOps.push({
      collection: 'mediciones',
      docId,
      payload: { ...item, hash_integridad: hash },
    });

    if (item.valor > 75) {
      writeOps.push({
        collection: 'alertas',
        docId: `alr_${docId}`,
        payload: { id_sistema: item.id_sistema, id_sensor: item.id_sensor, valor_registrado: item.valor },
      });
    }
  }

  const writeBatchChunks = chunkWriteOperations(writeOps, FIRESTORE_BATCH_MAX_OPS);
  const elapsedMs = performance.now() - t0;

  return {
    batchSize,
    uniqueCount: uniqueItems.length,
    duplicateCount,
    totalWriteOps: writeOps.length,
    writeBatchCommits: writeBatchChunks.length,
    inMemoryPrepMs: Number(elapsedMs.toFixed(3)),
  };
}

function generateAnalyticsDataset(numReadings, numAlerts) {
  const instalaciones = [
    {
      id_sistema: 'sis-1',
      nombre: 'Invernadero Norte',
      ubicacion_cifrada: 'enc:1',
      token_dispositivo_cifrado: 'enc:t1',
      estado_conexion: 'En línea',
      ultima_comunicacion: '2026-06-10T12:00:00.000Z',
    },
    {
      id_sistema: 'sis-2',
      nombre: 'Invernadero Sur',
      ubicacion_cifrada: 'enc:2',
      token_dispositivo_cifrado: 'enc:t2',
      estado_conexion: 'En línea',
      ultima_comunicacion: '2026-06-10T12:00:00.000Z',
    },
  ];

  const sensores = [
    {
      id_sensor: 'sen-1',
      id_sistema: 'sis-1',
      id_dispositivo: 'dev-1',
      tipo_variable: 'caudal',
      unidad: 'L/min',
      umbral_min: 10,
      umbral_max: 80,
      estado: 'Activo',
    },
    {
      id_sensor: 'sen-2',
      id_sistema: 'sis-1',
      id_dispositivo: 'dev-1',
      tipo_variable: 'fotoperiodo',
      unidad: 'horas',
      umbral_min: 12,
      umbral_max: 18,
      estado: 'Activo',
    },
    {
      id_sensor: 'sen-3',
      id_sistema: 'sis-2',
      id_dispositivo: 'dev-2',
      tipo_variable: 'nutrientes',
      unidad: 'ppm',
      umbral_min: 500,
      umbral_max: 1500,
      estado: 'Activo',
    },
    {
      id_sensor: 'sen-4',
      id_sistema: 'sis-2',
      id_dispositivo: 'dev-2',
      tipo_variable: 'caudal',
      unidad: 'L/min',
      umbral_min: 15,
      umbral_max: 90,
      estado: 'Activo',
    },
  ];

  const baseMs = Date.parse('2026-06-01T00:00:00.000Z');
  const mediciones = new Array(numReadings);
  for (let i = 0; i < numReadings; i += 1) {
    const sensor = sensores[i % sensores.length];
    const valor =
      sensor.tipo_variable === 'nutrientes'
        ? 600 + (i % 1000)
        : sensor.tipo_variable === 'fotoperiodo'
          ? 14 + (i % 4)
          : 20 + (i % 70);

    mediciones[i] = {
      id: `med-${i}`,
      id_sistema: sensor.id_sistema,
      id_dispositivo: sensor.id_dispositivo,
      id_sensor: sensor.id_sensor,
      tipo_variable: sensor.tipo_variable,
      valor,
      unidad: sensor.unidad,
      timestamp: new Date(baseMs + i * 60_000).toISOString(),
      estado_conexion: 'En línea',
      alerta: valor > sensor.umbral_max,
      hash_integridad: '0'.repeat(64),
    };
  }

  const alertas = new Array(numAlerts);
  for (let i = 0; i < numAlerts; i += 1) {
    const createdMs = baseMs + i * 120_000;
    const isResolved = i % 5 !== 0; // 80% resueltas
    const durationMin = 5 + ((i * 7) % 120);
    alertas[i] = {
      id: `ale-${i}`,
      id_sistema: i % 2 === 0 ? 'sis-1' : 'sis-2',
      id_sensor: i % 2 === 0 ? 'sen-1' : 'sen-3',
      tipo_variable: 'caudal',
      valor_registrado: 95,
      umbral_superado: 'max > 80',
      mensaje: 'Umbral superado',
      nivel: i % 3 === 0 ? 'Crítica' : 'Advertencia',
      estado: isResolved ? 'Resuelta' : 'Activa',
      timestamp: new Date(createdMs).toISOString(),
      ...(isResolved
        ? {
            causa_raiz: 'Fuga',
            resuelta_por: 'Operador QA',
            resuelta_por_uid: 'qa-uid',
            resuelta_en: new Date(createdMs + durationMin * 60_000).toISOString(),
          }
        : {}),
    };
  }

  return { instalaciones, sensores, mediciones, alertas };
}

function main() {
  console.log('================================================================================');
  console.log(' AQUAPLANTS / AQUABRAIN - BENCHMARK DE RENDIMIENTO Y CARGA (FASE 4 / ES4)');
  console.log('================================================================================');
  console.log('Nota metodológica:');
  console.log('  * Las mediciones locales corresponden exclusivamente a TIEMPO DE PROCESAMIENTO');
  console.log('    EN MEMORIA / PREPARACION DE LOTES (deduplicación client_event_id, hash SHA-256,');
  console.log('    particionamiento writeBatch y agregación analítica en cliente/servidor).');
  console.log('  * La latencia de red hacia Cloud Firestore en producción es adicional y depende');
  console.log('    del RTT por cada commit de writeBatch (<= 500 ops), frente a 50/200 round-trips');
  console.log(`    secuenciales en el baseline ES3 (${(ES3_BASELINE_MS / 1000).toFixed(1)} s).\n`);

  // 1. Benchmark de preparación e ingesta por lotes (50 y 200 lecturas)
  const batch50 = runBatchPreparationBenchmark(50);
  const batch200 = runBatchPreparationBenchmark(200);

  console.log('1) PREPARACIÓN EN MEMORIA Y PARTICIONAMIENTO writeBatch (SIN LATENCIA DE RED FIRESTORE)');
  console.table([
    {
      Escenario: 'Lote 50 lecturas (10% dup)',
      Lecturas_Entrada: batch50.batchSize,
      Unicas: batch50.uniqueCount,
      Deduplicadas: batch50.duplicateCount,
      Ops_Totales: batch50.totalWriteOps,
      Commits_writeBatch: batch50.writeBatchCommits,
      Prep_Memoria_ms: batch50.inMemoryPrepMs,
      Red_Firestore_Prod: 'No medida (1 RTT estimado)',
    },
    {
      Escenario: 'Lote 200 lecturas (10% dup)',
      Lecturas_Entrada: batch200.batchSize,
      Unicas: batch200.uniqueCount,
      Deduplicadas: batch200.duplicateCount,
      Ops_Totales: batch200.totalWriteOps,
      Commits_writeBatch: batch200.writeBatchCommits,
      Prep_Memoria_ms: batch200.inMemoryPrepMs,
      Red_Firestore_Prod: 'No medida (1 RTT estimado)',
    },
  ]);

  // 2. Benchmark analítico en memoria (5.000 lecturas y 500 alertas)
  const { instalaciones, sensores, mediciones, alertas } = generateAnalyticsDataset(5000, 500);

  const tMttr0 = performance.now();
  const mttrStats = calculateMttrStats(alertas);
  const mttrMs = Number((performance.now() - tMttr0).toFixed(3));

  const tComp0 = performance.now();
  const complianceRows = computeSystemComplianceRows(instalaciones, sensores, mediciones);
  const complianceMs = Number((performance.now() - tComp0).toFixed(3));

  const totalAnalyticsMs = Number((mttrMs + complianceMs).toFixed(3));

  console.log('\n2) CÁLCULO ANALÍTICO EN MEMORIA (5.000 LECTURAS + 500 ALERTAS)');
  console.table([
    {
      Operacion_En_Memoria: 'calculateMttrStats (mediana / p90)',
      Volumen: `${alertas.length} alertas (${mttrStats.n} resueltas)`,
      Resultado_Muestra: `med=${mttrStats.medianMin}m, p90=${mttrStats.p90Min}m`,
      Tiempo_Memoria_ms: mttrMs,
      Umbral_Objetivo_ms: `< ${ANALYTICS_THRESHOLD_MS}`,
      Estado: mttrMs < ANALYTICS_THRESHOLD_MS ? 'PASS' : 'FAIL',
    },
    {
      Operacion_En_Memoria: 'computeSystemComplianceRows',
      Volumen: `${mediciones.length} lecturas / ${instalaciones.length} sistemas`,
      Resultado_Muestra: complianceRows
        .map((r) => `${r.id_sistema}: ${r.compliancePct}%`)
        .join(' | '),
      Tiempo_Memoria_ms: complianceMs,
      Umbral_Objetivo_ms: `< ${ANALYTICS_THRESHOLD_MS}`,
      Estado: complianceMs < ANALYTICS_THRESHOLD_MS ? 'PASS' : 'FAIL',
    },
    {
      Operacion_En_Memoria: 'Total Analítica Fase 3 (en memoria)',
      Volumen: '5.000 lecturas + 500 alertas',
      Resultado_Muestra: '2 KPIs agregados',
      Tiempo_Memoria_ms: totalAnalyticsMs,
      Umbral_Objetivo_ms: `< ${ANALYTICS_THRESHOLD_MS}`,
      Estado: totalAnalyticsMs < ANALYTICS_THRESHOLD_MS ? 'PASS' : 'FAIL',
    },
  ]);

  assert.ok(
    totalAnalyticsMs < ANALYTICS_THRESHOLD_MS,
    `El cálculo analítico en memoria (${totalAnalyticsMs} ms) superó el umbral de ${ANALYTICS_THRESHOLD_MS} ms`,
  );
  console.log(`\n[OK] Verificación de umbral analítico en memoria aprobada (${totalAnalyticsMs} ms < ${ANALYTICS_THRESHOLD_MS} ms).`);
}

main();
