import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';

/**
 * Prueba de carga real contra `/api/iot/telemetry/ingest`.
 *
 * Variables de entorno:
 *   LOAD_TEST_API_URL          URL base del backend (default: http://localhost:4000)
 *   LOAD_TEST_DEVICES_JSON     Arreglo JSON de dispositivos:
 *                              [{"id_dispositivo":"dev-1","api_key":"...","sensors":["sen-1","sen-2"]}]
 *   LOAD_TEST_DEVICE_ID        (Alternativa simple) ID de dispositivo
 *   LOAD_TEST_DEVICE_KEY       (Alternativa simple) API Key del dispositivo
 *   LOAD_TEST_SENSOR_IDS       (Alternativa simple) Lista separada por comas de id_sensor
 *   LOAD_TEST_TOTAL_READINGS   Total de lecturas a enviar (default: 200)
 *   LOAD_TEST_BATCH_SIZE       Lecturas por solicitud HTTP, 1..100 (default: 25)
 *   LOAD_TEST_CONCURRENCY      Solicitudes simultáneas (default: 4)
 */

function parsePositiveInt(raw, fallback, max = Number.MAX_SAFE_INTEGER) {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

function loadDeviceConfigs() {
  const rawJson = process.env.LOAD_TEST_DEVICES_JSON?.trim();
  if (rawJson) {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new Error('LOAD_TEST_DEVICES_JSON debe ser un arreglo JSON no vacío.');
    }
    return parsed.map((entry, idx) => {
      if (!entry?.id_dispositivo || !entry?.api_key || !Array.isArray(entry.sensors) || entry.sensors.length === 0) {
        throw new Error(`Dispositivo inválido en LOAD_TEST_DEVICES_JSON[${idx}].`);
      }
      return {
        id_dispositivo: String(entry.id_dispositivo).trim(),
        api_key: String(entry.api_key).trim(),
        sensors: entry.sensors.map((s) => String(s).trim()).filter(Boolean),
      };
    });
  }

  const singleId = process.env.LOAD_TEST_DEVICE_ID?.trim();
  const singleKey = process.env.LOAD_TEST_DEVICE_KEY?.trim();
  const rawSensors = process.env.LOAD_TEST_SENSOR_IDS?.trim();

  if (singleId && singleKey && rawSensors) {
    const sensors = rawSensors.split(',').map((s) => s.trim()).filter(Boolean);
    if (sensors.length > 0) {
      return [{ id_dispositivo: singleId, api_key: singleKey, sensors }];
    }
  }

  throw new Error(
    'Faltan credenciales de dispositivos. Define LOAD_TEST_DEVICES_JSON o bien LOAD_TEST_DEVICE_ID, LOAD_TEST_DEVICE_KEY y LOAD_TEST_SENSOR_IDS.',
  );
}

function percentile(sortedValues, p) {
  if (sortedValues.length === 0) return 0;
  const idx = Math.ceil((p / 100) * sortedValues.length) - 1;
  const clamped = Math.max(0, Math.min(idx, sortedValues.length - 1));
  return Number(sortedValues[clamped].toFixed(2));
}

function buildWorkQueue(devices, totalReadings, batchSize) {
  const perDeviceBuckets = new Map(devices.map((d) => [d.id_dispositivo, []]));
  const baseMs = Date.now();

  for (let i = 0; i < totalReadings; i += 1) {
    const device = devices[i % devices.length];
    const sensorId = device.sensors[i % device.sensors.length];
    const valor = Number((20 + (i % 50) + (i % 10) * 0.1).toFixed(2));

    perDeviceBuckets.get(device.id_dispositivo).push({
      id_sensor: sensorId,
      valor,
      timestamp: new Date(baseMs + i).toISOString(),
      estado_conexion: 'En línea',
      client_event_id: `loadtest-${crypto.randomUUID()}`,
    });
  }

  const tasks = [];
  for (const device of devices) {
    const items = perDeviceBuckets.get(device.id_dispositivo);
    for (let i = 0; i < items.length; i += batchSize) {
      tasks.push({
        device,
        measurements: items.slice(i, i + batchSize),
      });
    }
  }
  return tasks;
}

async function main() {
  const apiUrl = (process.env.LOAD_TEST_API_URL?.trim() || 'http://localhost:4000').replace(/\/+$/, '');
  const totalReadings = parsePositiveInt(process.env.LOAD_TEST_TOTAL_READINGS, 200);
  const batchSize = parsePositiveInt(process.env.LOAD_TEST_BATCH_SIZE, 25, 100);
  const concurrency = parsePositiveInt(process.env.LOAD_TEST_CONCURRENCY, 4, 32);

  let devices;
  try {
    devices = loadDeviceConfigs();
  } catch (err) {
    console.error(`[ERROR] ${err instanceof Error ? err.message : String(err)}`);
    console.error(
      'Ejemplo: LOAD_TEST_DEVICES_JSON=\'[{"id_dispositivo":"dev-1","api_key":"<KEY>","sensors":["sen-1"]}]\' node scripts/load-test-telemetry.mjs',
    );
    process.exit(1);
  }

  const tasks = buildWorkQueue(devices, totalReadings, batchSize);
  const latenciesMs = [];
  let successfulReadings = 0;
  let failedReadings = 0;
  let failedRequests = 0;
  let nextTaskIdx = 0;

  const tStart = performance.now();

  async function worker() {
    while (true) {
      const idx = nextTaskIdx;
      nextTaskIdx += 1;
      if (idx >= tasks.length) break;

      const task = tasks[idx];
      const reqStart = performance.now();
      try {
        const res = await fetch(`${apiUrl}/api/iot/telemetry/ingest`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Device-Id': task.device.id_dispositivo,
            'X-Device-Key': task.device.api_key,
          },
          body: JSON.stringify({ measurements: task.measurements }),
        });

        const elapsed = performance.now() - reqStart;
        latenciesMs.push(elapsed);

        if (!res.ok) {
          failedRequests += 1;
          failedReadings += task.measurements.length;
        } else {
          const data = await res.json().catch(() => null);
          const inserted = Number(data?.metrics?.inserted ?? task.measurements.length);
          const deduplicated = Number(data?.metrics?.deduplicated ?? 0);
          successfulReadings += inserted + deduplicated;
        }
      } catch {
        latenciesMs.push(performance.now() - reqStart);
        failedRequests += 1;
        failedReadings += task.measurements.length;
      }
    }
  }

  const workerCount = Math.min(concurrency, tasks.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const totalElapsedMs = Number((performance.now() - tStart).toFixed(2));
  const totalElapsedSec = Math.max(totalElapsedMs / 1000, 0.001);
  const sortedLatencies = [...latenciesMs].sort((a, b) => a - b);

  const summary = {
    endpoint: `${apiUrl}/api/iot/telemetry/ingest`,
    devicesCount: devices.length,
    totalSent: totalReadings,
    successfulReadings,
    failedReadings,
    totalRequests: tasks.length,
    failedRequests,
    errorRatePct: Number(((failedReadings / totalReadings) * 100).toFixed(2)),
    totalElapsedMs,
    throughputReqPerSec: Number((tasks.length / totalElapsedSec).toFixed(2)),
    throughputReadingsPerSec: Number((successfulReadings / totalElapsedSec).toFixed(2)),
    p50LatencyMs: percentile(sortedLatencies, 50),
    p95LatencyMs: percentile(sortedLatencies, 95),
    maxLatencyMs: sortedLatencies.length > 0 ? Number(sortedLatencies[sortedLatencies.length - 1].toFixed(2)) : 0,
  };

  console.log('\n=== RESULTADO PRUEBA DE CARGA TELEMETRÍA IoT ===');
  console.table([summary]);
  console.log(JSON.stringify(summary, null, 2));

  if (failedReadings > 0 || failedRequests > 0) {
    process.exit(1);
  }
}

void main();
