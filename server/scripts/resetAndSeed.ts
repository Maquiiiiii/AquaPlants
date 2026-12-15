import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import admin from 'firebase-admin';
import { getAdminFirestore, initFirebaseAdmin } from '../dist/authMiddleware.js';
import {
  decryptWithKeyRing,
  encryptWithKeyRing,
  loadKeyRingFromEnv,
} from '../dist/cryptoEngine.js';
import {
  computeTelemetryHmac,
  loadTelemetryHmacSecret,
  verifyTelemetryHmac,
  type TelemetryCanonicalPayload,
} from '../dist/hmacEngine.js';
import {
  buildServerAuditEntry,
  loadAuditHmacSecret,
  verifyAuditHmac,
} from '../dist/auditEngine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Carga server/.env explícitamente independientemente del CWD desde el que se invoque
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const OPERATIONAL_COLLECTIONS = [
  'instalaciones',
  'cultivos',
  'sensores',
  'mediciones',
  'alertas',
  'audit_logs',
  'configuraciones',
  'umbrales_alerta',
  'dispositivos',
] as const;

const PROTECTED_COLLECTION = 'usuarios';

function assertConfirmWipeFlag(argv: string[]): void {
  if (!argv.includes('--confirm-wipe')) {
    console.error(
      [
        'ABORTADO: Falta el flag obligatorio --confirm-wipe.',
        'Este script elimina TODOS los documentos de las colecciones operacionales:',
        `  ${OPERATIONAL_COLLECTIONS.join(', ')}`,
        `(La colección "${PROTECTED_COLLECTION}" y Firebase Auth NO se modifican.)`,
        '',
        'Uso:',
        '  node --experimental-strip-types server/scripts/resetAndSeed.ts --confirm-wipe',
      ].join('\n'),
    );
    process.exit(1);
  }
}

async function wipeOperationalCollections(
  db: admin.firestore.Firestore,
): Promise<Record<string, number>> {
  const deletedCounts: Record<string, number> = {};

  for (const colName of OPERATIONAL_COLLECTIONS) {
    if (colName === (PROTECTED_COLLECTION as string)) {
      throw new Error(`Violación de seguridad: "${PROTECTED_COLLECTION}" está protegida.`);
    }
    const colRef = db.collection(colName);
    const countSnap = await colRef.count().get();
    const existingCount = countSnap.data().count;
    if (existingCount > 0) {
      await db.recursiveDelete(colRef);
    }
    deletedCounts[colName] = existingCount;
  }

  return deletedCounts;
}

async function commitInBatches(
  db: admin.firestore.Firestore,
  writes: Array<{ ref: admin.firestore.DocumentReference; data: Record<string, unknown> }>,
): Promise<void> {
  const BATCH_LIMIT = 450;
  for (let i = 0; i < writes.length; i += BATCH_LIMIT) {
    const batch = db.batch();
    const slice = writes.slice(i, i + BATCH_LIMIT);
    for (const item of slice) {
      batch.set(item.ref, item.data);
    }
    await batch.commit();
  }
}

async function main(): Promise<void> {
  assertConfirmWipeFlag(process.argv.slice(2));

  const keyRing = loadKeyRingFromEnv(process.env);
  const telemetrySecret = loadTelemetryHmacSecret(process.env);
  const auditSecret = loadAuditHmacSecret(process.env);

  initFirebaseAdmin();
  const db = getAdminFirestore();

  console.log('1. Limpiando colecciones operacionales (usuarios intacta)...');
  const deletedCounts = await wipeOperationalCollections(db);

  const nowMs = Date.now();
  const MINUTE_MS = 60_000;
  const DAY_MS = 86_400_000;

  const isoAt = (offsetMs: number) => new Date(nowMs + offsetMs).toISOString();

  // -------------------------------------------------------------------------
  // 1. INSTALACIONES (3) — AQP-003 queda sin cultivo intencionalmente
  // -------------------------------------------------------------------------
  const instalacionesSeed = [
    {
      id_sistema: 'AQP-001',
      nombre: 'Invernadero Norte',
      ubicacionPlain: 'Sector Norte · Nave A1 · Curicó',
      tokenPlain: 'aqp_tok_norte_001_v1',
      estado_conexion: 'En línea',
      ultima_comunicacion: isoAt(-2 * MINUTE_MS),
    },
    {
      id_sistema: 'AQP-002',
      nombre: 'Torre Vertical Central',
      ubicacionPlain: 'Módulo Central · Torre B2 · Curicó',
      tokenPlain: 'aqp_tok_central_002_v1',
      estado_conexion: 'En línea',
      ultima_comunicacion: isoAt(-3 * MINUTE_MS),
    },
    {
      id_sistema: 'AQP-003',
      nombre: 'Invernadero Piloto Sur',
      ubicacionPlain: 'Sector Sur · Piloto C1 · Curicó',
      tokenPlain: 'aqp_tok_sur_003_v1',
      estado_conexion: 'En línea',
      ultima_comunicacion: isoAt(-4 * MINUTE_MS),
    },
  ];

  const instalacionWrites: Array<{
    ref: admin.firestore.DocumentReference;
    data: Record<string, unknown>;
  }> = [];

  for (const inst of instalacionesSeed) {
    const ubicacionCifrada = await encryptWithKeyRing(inst.ubicacionPlain, keyRing);
    const tokenCifrado = await encryptWithKeyRing(inst.tokenPlain, keyRing);
    instalacionWrites.push({
      ref: db.collection('instalaciones').doc(inst.id_sistema),
      data: {
        id_sistema: inst.id_sistema,
        nombre: inst.nombre,
        ubicacion_cifrada: ubicacionCifrada,
        token_dispositivo_cifrado: tokenCifrado,
        estado_conexion: inst.estado_conexion,
        ultima_comunicacion: inst.ultima_comunicacion,
      },
    });
  }

  // -------------------------------------------------------------------------
  // 2. CULTIVOS (2) — AQP-001 (24 días), AQP-002 (48 días), AQP-003 sin cultivo
  // -------------------------------------------------------------------------
  const cultivosSeed = [
    {
      id_cultivo: 'CUL-001',
      id_sistema: 'AQP-001',
      nombre_planta: 'Lechuga Romana',
      fecha_siembra: new Date(nowMs - 24 * DAY_MS).toISOString().slice(0, 10),
      estado: 'Activo',
    },
    {
      id_cultivo: 'CUL-002',
      id_sistema: 'AQP-002',
      nombre_planta: 'Albahaca Genovesa',
      fecha_siembra: new Date(nowMs - 48 * DAY_MS).toISOString().slice(0, 10),
      estado: 'En cosecha',
    },
  ];

  const cultivoWrites = cultivosSeed.map((c) => ({
    ref: db.collection('cultivos').doc(c.id_cultivo),
    data: c,
  }));

  // -------------------------------------------------------------------------
  // 3. SENSORES (12) — Cubre las 7 variables + multi-sensor 'ALL' + DPV
  // -------------------------------------------------------------------------
  const sensoresSeed = [
    // AQP-001: DPV (temperatura + humedad), 2x caudal (modo 'ALL'), nutrientes, nivel_reservorio, fotoperiodo
    {
      id_sensor: 'SEN-TEMP-01',
      id_sistema: 'AQP-001',
      id_dispositivo: 'ESP32-AQP001',
      tipo_variable: 'temperatura',
      unidad: '°C',
      umbral_min: 18,
      umbral_max: 28,
      estado: 'Activo',
    },
    {
      id_sensor: 'SEN-HUM-01',
      id_sistema: 'AQP-001',
      id_dispositivo: 'ESP32-AQP001',
      tipo_variable: 'humedad',
      unidad: '%',
      umbral_min: 50,
      umbral_max: 78,
      estado: 'Activo',
    },
    {
      id_sensor: 'SEN-CAU-01',
      id_sistema: 'AQP-001',
      id_dispositivo: 'ESP32-AQP001',
      tipo_variable: 'caudal',
      unidad: 'L/min',
      umbral_min: 10,
      umbral_max: 25,
      estado: 'Activo',
    },
    {
      id_sensor: 'SEN-CAU-02',
      id_sistema: 'AQP-001',
      id_dispositivo: 'ESP32-AQP001',
      tipo_variable: 'caudal',
      unidad: 'L/min',
      umbral_min: 10,
      umbral_max: 25,
      estado: 'Activo',
    },
    {
      id_sensor: 'SEN-NUT-01',
      id_sistema: 'AQP-001',
      id_dispositivo: 'ESP32-AQP001',
      tipo_variable: 'nutrientes',
      unidad: 'ppm',
      umbral_min: 700,
      umbral_max: 1200,
      estado: 'Activo',
    },
    {
      id_sensor: 'SEN-NIV-01',
      id_sistema: 'AQP-001',
      id_dispositivo: 'ESP32-AQP001',
      tipo_variable: 'nivel_reservorio',
      unidad: '%',
      umbral_min: 20,
      umbral_max: 95,
      estado: 'Activo',
    },
    {
      id_sensor: 'SEN-FOT-01',
      id_sistema: 'AQP-001',
      id_dispositivo: 'ESP32-AQP001',
      tipo_variable: 'fotoperiodo',
      unidad: 'horas',
      umbral_min: 12,
      umbral_max: 16,
      estado: 'Activo',
    },
    // AQP-002: temperatura, humedad, consumo_hidrico, caudal
    {
      id_sensor: 'SEN-TEMP-02',
      id_sistema: 'AQP-002',
      id_dispositivo: 'ESP32-AQP002',
      tipo_variable: 'temperatura',
      unidad: '°C',
      umbral_min: 18,
      umbral_max: 29,
      estado: 'Activo',
    },
    {
      id_sensor: 'SEN-HUM-02',
      id_sistema: 'AQP-002',
      id_dispositivo: 'ESP32-AQP002',
      tipo_variable: 'humedad',
      unidad: '%',
      umbral_min: 55,
      umbral_max: 80,
      estado: 'Activo',
    },
    {
      id_sensor: 'SEN-CON-02',
      id_sistema: 'AQP-002',
      id_dispositivo: 'ESP32-AQP002',
      tipo_variable: 'consumo_hidrico',
      unidad: 'L',
      umbral_min: 20,
      umbral_max: 80,
      estado: 'Activo',
    },
    {
      id_sensor: 'SEN-CAU-03',
      id_sistema: 'AQP-002',
      id_dispositivo: 'ESP32-AQP002',
      tipo_variable: 'caudal',
      unidad: 'L/min',
      umbral_min: 8,
      umbral_max: 22,
      estado: 'Activo',
    },
    // AQP-003: caudal (sin cultivo vinculado)
    {
      id_sensor: 'SEN-CAU-04',
      id_sistema: 'AQP-003',
      id_dispositivo: 'ESP32-AQP003',
      tipo_variable: 'caudal',
      unidad: 'L/min',
      umbral_min: 10,
      umbral_max: 24,
      estado: 'Activo',
    },
  ];

  const sensorWrites = sensoresSeed.map((s) => ({
    ref: db.collection('sensores').doc(s.id_sensor),
    data: s,
  }));

  // -------------------------------------------------------------------------
  // 4. MEDICIONES HISTÓRICAS (~96 lecturas firmadas con TELEMETRY_HMAC_SECRET)
  // -------------------------------------------------------------------------
  const medicionesWrites: Array<{
    ref: admin.firestore.DocumentReference;
    data: Record<string, unknown>;
  }> = [];

  const pushMedicion = (
    docId: string,
    sensor: (typeof sensoresSeed)[number],
    valor: number,
    timestamp: string,
    alerta: boolean,
  ) => {
    const payload: TelemetryCanonicalPayload = {
      id_sistema: sensor.id_sistema,
      id_dispositivo: sensor.id_dispositivo,
      id_sensor: sensor.id_sensor,
      tipo_variable: sensor.tipo_variable,
      valor: Number(valor.toFixed(2)),
      unidad: sensor.unidad,
      timestamp,
      estado_conexion: 'En línea',
      alerta,
    };
    const hash_integridad = computeTelemetryHmac(payload, telemetrySecret);
    medicionesWrites.push({
      ref: db.collection('mediciones').doc(docId),
      data: {
        ...payload,
        hash_integridad,
      },
    });
  };

  let medSeq = 1;

  // Series recientes (últimas 36 horas) para los 12 sensores
  for (const sensor of sensoresSeed) {
    const mid = (sensor.umbral_min + sensor.umbral_max) / 2;
    const span = (sensor.umbral_max - sensor.umbral_min) * 0.25;

    for (let step = 0; step < 7; step += 1) {
      // En SEN-CAU-01 dejamos un hueco > 10 min entre step 3 y 4 (p. ej. 45 min)
      const baseMinutesAgo =
        sensor.id_sensor === 'SEN-CAU-01' && step >= 4
          ? (6 - step) * 4 + 45
          : sensor.id_sensor === 'SEN-CAU-01'
            ? (6 - step) * 4
            : (6 - step) * 240;

      const wave = Math.sin(step * 0.9 + medSeq * 0.3) * span;
      const val = Number((mid + wave).toFixed(2));
      pushMedicion(
        `MED-${String(medSeq++).padStart(4, '0')}`,
        sensor,
        val,
        isoAt(-baseMinutesAgo * MINUTE_MS),
        false,
      );
    }
  }

  // Bloque hace 4 días en AQP-002 (temperatura) para validar ajuste automático en Ver tendencia
  const tempAqp002 = sensoresSeed.find((s) => s.id_sensor === 'SEN-TEMP-02')!;
  const fourDaysValues = [25.4, 27.1, 29.8, 31.5, 33.2, 28.4];
  fourDaysValues.forEach((val, idx) => {
    const offsetMs = -(4 * DAY_MS) + idx * 30 * MINUTE_MS;
    pushMedicion(
      `MED-${String(medSeq++).padStart(4, '0')}`,
      tempAqp002,
      val,
      isoAt(offsetMs),
      val > tempAqp002.umbral_max,
    );
  });

  // Lecturas recientes de nivel_reservorio en AQP-001 reflejando el episodio crítico
  const nivAqp001 = sensoresSeed.find((s) => s.id_sensor === 'SEN-NIV-01')!;
  [4.8, 4.2, 3.1, 3.9].forEach((val, idx) => {
    const offsetMs = -(110 - idx * 30) * MINUTE_MS;
    pushMedicion(
      `MED-${String(medSeq++).padStart(4, '0')}`,
      nivAqp001,
      val,
      isoAt(offsetMs),
      true,
    );
  });

  // -------------------------------------------------------------------------
  // 5. ALERTAS ACTIVAS (8)
  // -------------------------------------------------------------------------
  const activeAlertsSeed = [
    // Grupo recurrente x4 en las últimas 2h (AQP-001, nivel_reservorio <= 5%, pico 3.1%)
    {
      id: 'ALT-ACT-01',
      id_sistema: 'AQP-001',
      id_sensor: 'SEN-NIV-01',
      tipo_variable: 'nivel_reservorio',
      valor_registrado: 4.8,
      umbral_superado: 'Mín. 20 %',
      mensaje: 'Nivel crítico de reservorio',
      nivel: 'Crítica',
      estado: 'Activa',
      timestamp: isoAt(-110 * MINUTE_MS),
    },
    {
      id: 'ALT-ACT-02',
      id_sistema: 'AQP-001',
      id_sensor: 'SEN-NIV-01',
      tipo_variable: 'nivel_reservorio',
      valor_registrado: 4.2,
      umbral_superado: 'Mín. 20 %',
      mensaje: 'Nivel crítico de reservorio',
      nivel: 'Crítica',
      estado: 'Activa',
      timestamp: isoAt(-80 * MINUTE_MS),
    },
    {
      id: 'ALT-ACT-03',
      id_sistema: 'AQP-001',
      id_sensor: 'SEN-NIV-01',
      tipo_variable: 'nivel_reservorio',
      valor_registrado: 3.1,
      umbral_superado: 'Mín. 20 %',
      mensaje: 'Nivel crítico de reservorio',
      nivel: 'Crítica',
      estado: 'Activa',
      timestamp: isoAt(-50 * MINUTE_MS),
    },
    {
      id: 'ALT-ACT-04',
      id_sistema: 'AQP-001',
      id_sensor: 'SEN-NIV-01',
      tipo_variable: 'nivel_reservorio',
      valor_registrado: 3.9,
      umbral_superado: 'Mín. 20 %',
      mensaje: 'Nivel crítico de reservorio',
      nivel: 'Crítica',
      estado: 'Activa',
      timestamp: isoAt(-20 * MINUTE_MS),
    },
    // Episodio antiguo separado x2 hace 4 días (AQP-002, temperatura alta)
    {
      id: 'ALT-ACT-05',
      id_sistema: 'AQP-002',
      id_sensor: 'SEN-TEMP-02',
      tipo_variable: 'temperatura',
      valor_registrado: 31.5,
      umbral_superado: 'Máx. 29 °C',
      mensaje: 'Temperatura sobre umbral máximo',
      nivel: 'Advertencia',
      estado: 'Activa',
      timestamp: isoAt(-(4 * DAY_MS) + 90 * MINUTE_MS),
    },
    {
      id: 'ALT-ACT-06',
      id_sistema: 'AQP-002',
      id_sensor: 'SEN-TEMP-02',
      tipo_variable: 'temperatura',
      valor_registrado: 33.2,
      umbral_superado: 'Máx. 29 °C',
      mensaje: 'Temperatura sobre umbral máximo',
      nivel: 'Crítica',
      estado: 'Activa',
      timestamp: isoAt(-(4 * DAY_MS) + 120 * MINUTE_MS),
    },
    // Alerta individual de posible falla de sensor (AQP-001, humedad > 100%)
    {
      id: 'ALT-ACT-07',
      id_sistema: 'AQP-001',
      id_sensor: 'SEN-HUM-01',
      tipo_variable: 'humedad',
      valor_registrado: 115,
      umbral_superado: 'Máx. 78 %',
      mensaje: 'Lectura de humedad fuera de rango físico',
      nivel: 'Crítica',
      estado: 'Activa',
      timestamp: isoAt(-15 * MINUTE_MS),
    },
    // Alerta individual sin cultivo (AQP-003, caudal bajo)
    {
      id: 'ALT-ACT-08',
      id_sistema: 'AQP-003',
      id_sensor: 'SEN-CAU-04',
      tipo_variable: 'caudal',
      valor_registrado: 4.2,
      umbral_superado: 'Mín. 10 L/min',
      mensaje: 'Caudal por debajo del mínimo',
      nivel: 'Advertencia',
      estado: 'Activa',
      timestamp: isoAt(-10 * MINUTE_MS),
    },
  ];

  // -------------------------------------------------------------------------
  // 6. ALERTAS RESUELTAS (5 en los últimos 15 días, resuelta_en > timestamp)
  // -------------------------------------------------------------------------
  const resolvedAlertsSeed = [
    {
      id: 'ALT-RES-01',
      id_sistema: 'AQP-001',
      id_sensor: 'SEN-CAU-01',
      tipo_variable: 'caudal',
      valor_registrado: 6.4,
      umbral_superado: 'Mín. 10 L/min',
      mensaje: 'Caudal bajo umbral mínimo',
      nivel: 'Advertencia',
      estado: 'Resuelta',
      createdOffsetMs: -(12 * DAY_MS),
      resolvedDurationMin: 45,
      causa_raiz: 'Obstrucción',
      accion_correctiva: 'Limpieza de filtro de malla y purga de goteros principales.',
    },
    {
      id: 'ALT-RES-02',
      id_sistema: 'AQP-002',
      id_sensor: 'SEN-CON-02',
      tipo_variable: 'consumo_hidrico',
      valor_registrado: 96,
      umbral_superado: 'Máx. 80 L',
      mensaje: 'Consumo hídrico sobre umbral',
      nivel: 'Crítica',
      estado: 'Resuelta',
      createdOffsetMs: -(9 * DAY_MS),
      resolvedDurationMin: 70,
      causa_raiz: 'Fuga',
      accion_correctiva: 'Reemplazo de acople rápido en colector de retorno.',
    },
    {
      id: 'ALT-RES-03',
      id_sistema: 'AQP-001',
      id_sensor: 'SEN-NUT-01',
      tipo_variable: 'nutrientes',
      valor_registrado: 1380,
      umbral_superado: 'Máx. 1200 ppm',
      mensaje: 'Concentración de nutrientes elevada',
      nivel: 'Advertencia',
      estado: 'Resuelta',
      createdOffsetMs: -(7 * DAY_MS),
      resolvedDurationMin: 30,
      causa_raiz: 'Error de dosificación',
      accion_correctiva: 'Recalibración de pulso dosificador y dilución controlada.',
    },
    {
      id: 'ALT-RES-04',
      id_sistema: 'AQP-002',
      id_sensor: 'SEN-HUM-02',
      tipo_variable: 'humedad',
      valor_registrado: 42,
      umbral_superado: 'Mín. 55 %',
      mensaje: 'Humedad relativa baja',
      nivel: 'Advertencia',
      estado: 'Resuelta',
      createdOffsetMs: -(5 * DAY_MS),
      resolvedDurationMin: 95,
      causa_raiz: 'Sensor descalibrado',
      accion_correctiva: 'Limpieza de sonda capacitiva y verificación con higrómetro patrón.',
    },
    {
      id: 'ALT-RES-05',
      id_sistema: 'AQP-001',
      id_sensor: 'SEN-FOT-01',
      tipo_variable: 'fotoperiodo',
      valor_registrado: 9.5,
      umbral_superado: 'Mín. 12 horas',
      mensaje: 'Déficit de fotoperiodo acumulado',
      nivel: 'Crítica',
      estado: 'Resuelta',
      createdOffsetMs: -(2 * DAY_MS),
      resolvedDurationMin: 60,
      causa_raiz: 'Falla eléctrica',
      accion_correctiva: 'Reemplazo de contactor en tablero de luminarias LED.',
    },
  ];

  const alertaWrites = [
    ...activeAlertsSeed.map((a) => ({
      ref: db.collection('alertas').doc(a.id),
      data: {
        id_sistema: a.id_sistema,
        id_sensor: a.id_sensor,
        tipo_variable: a.tipo_variable,
        valor_registrado: a.valor_registrado,
        umbral_superado: a.umbral_superado,
        mensaje: a.mensaje,
        nivel: a.nivel,
        estado: a.estado,
        timestamp: a.timestamp,
      },
    })),
    ...resolvedAlertsSeed.map((a) => {
      const createdMs = nowMs + a.createdOffsetMs;
      const resolvedMs = createdMs + a.resolvedDurationMin * MINUTE_MS;
      return {
        ref: db.collection('alertas').doc(a.id),
        data: {
          id_sistema: a.id_sistema,
          id_sensor: a.id_sensor,
          tipo_variable: a.tipo_variable,
          valor_registrado: a.valor_registrado,
          umbral_superado: a.umbral_superado,
          mensaje: a.mensaje,
          nivel: a.nivel,
          estado: a.estado,
          timestamp: new Date(createdMs).toISOString(),
          causa_raiz: a.causa_raiz,
          resuelta_por: 'admin@aquaplants.cl',
          resuelta_por_uid: 'seed-admin-uid',
          resuelta_en: admin.firestore.Timestamp.fromMillis(resolvedMs),
          accion_correctiva: a.accion_correctiva,
        },
      };
    }),
  ];

  // -------------------------------------------------------------------------
  // 7. AUDIT_LOGS firmados con AUDIT_HMAC_SECRET
  // -------------------------------------------------------------------------
  const seedActor = {
    uid: 'seed-admin-uid',
    email: 'admin@aquaplants.cl',
    rol: 'Administrador' as const,
    instalaciones_asignadas: ['AQP-001', 'AQP-002', 'AQP-003'],
    cultivos_asignados: ['CUL-001', 'CUL-002'],
  };

  const auditSeeds = [
    {
      accion: 'CREAR_INSTALACION',
      detalle: 'Sembrado de instalaciones AQP-001, AQP-002 y AQP-003 con cifrado AES-GCM',
      timestamp: isoAt(-15 * MINUTE_MS),
    },
    {
      accion: 'RESOLVER_ALERTA',
      detalle: 'Cierre trazable de 5 alertas históricas para calibración de MTTR',
      timestamp: isoAt(-12 * MINUTE_MS),
    },
    {
      accion: 'INGESTA_TELEMETRIA_LOTE',
      detalle: `Sembrado de ${medicionesWrites.length} mediciones firmadas con HMAC-SHA-256`,
      timestamp: isoAt(-8 * MINUTE_MS),
    },
  ];

  const auditWrites = auditSeeds.map((entry, idx) => ({
    ref: db.collection('audit_logs').doc(`AUD-SEED-${String(idx + 1).padStart(3, '0')}`),
    data: buildServerAuditEntry(
      seedActor,
      entry.accion,
      entry.detalle,
      auditSecret,
      entry.timestamp,
    ) as unknown as Record<string, unknown>,
  }));

  const allWrites = [
    ...instalacionWrites,
    ...cultivoWrites,
    ...sensorWrites,
    ...medicionesWrites,
    ...alertaWrites,
    ...auditWrites,
  ];

  console.log('2. Escribiendo dataset de prueba en Firestore...');
  await commitInBatches(db, allWrites);

  // -------------------------------------------------------------------------
  // 8. AUTOVERIFICACIÓN CRIPTOGRÁFICA (decryptWithKeyRing, verifyTelemetryHmac, verifyAuditHmac)
  // -------------------------------------------------------------------------
  console.log('3. Ejecutando autoverificación criptográfica...');

  for (const instWrite of instalacionWrites) {
    const decUb = await decryptWithKeyRing(
      instWrite.data.ubicacion_cifrada as string,
      keyRing,
    );
    const decTok = await decryptWithKeyRing(
      instWrite.data.token_dispositivo_cifrado as string,
      keyRing,
    );
    if (!decUb.plainText || !decTok.plainText) {
      throw new Error('Falló la autoverificación AES-GCM en instalaciones.');
    }
  }

  for (const medWrite of medicionesWrites) {
    const d = medWrite.data;
    const ok = verifyTelemetryHmac(
      {
        id_sistema: d.id_sistema as string,
        id_dispositivo: d.id_dispositivo as string,
        id_sensor: d.id_sensor as string,
        tipo_variable: d.tipo_variable as string,
        valor: d.valor as number,
        unidad: d.unidad as string,
        timestamp: d.timestamp as string,
        estado_conexion: d.estado_conexion as string,
        alerta: d.alerta as boolean,
      },
      d.hash_integridad as string,
      telemetrySecret,
    );
    if (!ok) {
      throw new Error(`Falló verifyTelemetryHmac en medición ${medWrite.ref.id}.`);
    }
  }

  for (const audWrite of auditWrites) {
    const d = audWrite.data;
    const ok = verifyAuditHmac(
      {
        uid: d.uid as string,
        email: d.email as string,
        rol: d.rol as string,
        accion: d.accion as string,
        detalle: d.detalle as string,
        timestamp: d.timestamp as string,
      },
      d.hash_evento as string,
      auditSecret,
    );
    if (!ok) {
      throw new Error(`Falló verifyAuditHmac en audit_log ${audWrite.ref.id}.`);
    }
  }

  console.log('\n=== RESUMEN DE RESET & SEED ===');
  console.log('Documentos eliminados (usuarios NO tocada):', deletedCounts);
  console.log('Documentos creados:', {
    instalaciones: instalacionWrites.length,
    cultivos: cultivoWrites.length,
    sensores: sensorWrites.length,
    mediciones: medicionesWrites.length,
    alertas_activas: activeAlertsSeed.length,
    alertas_resueltas: resolvedAlertsSeed.length,
    audit_logs: auditWrites.length,
  });
  console.log(
    `Autoverificación criptográfica: OK (${instalacionWrites.length} instalaciones AES-GCM, ${medicionesWrites.length} mediciones HMAC, ${auditWrites.length} audit_logs HMAC).`,
  );
}

main().catch((err) => {
  console.error('Error en resetAndSeed:', err);
  process.exit(1);
});
