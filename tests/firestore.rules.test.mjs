import fs from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';

const PROJECT_ID = 'aquaplants-rules-test';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');
const VALID_HASH = 'a'.repeat(64);
const BASE_TS = '2026-06-01T10:00:00.000Z';

function getEmulatorHostPort() {
  const raw = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  const [host, portStr] = raw.split(':');
  return { host: host || '127.0.0.1', port: Number(portStr || 8080) };
}

let testEnv;

before(async () => {
  const rules = fs.readFileSync(RULES_PATH, 'utf8');
  const { host, port } = getEmulatorHostPort();
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules, host, port },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();

    await setDoc(doc(db, 'usuarios', 'admin-uid'), {
      uid: 'admin-uid',
      nombre: 'Admin Principal',
      email: 'admin@aquaplants.cl',
      rol: 'Administrador',
      fecha_creacion: BASE_TS,
      instalaciones_asignadas: [],
      cultivos_asignados: [],
    });

    await setDoc(doc(db, 'usuarios', 'encargado-uid'), {
      uid: 'encargado-uid',
      nombre: 'Encargado Uno',
      email: 'encargado@aquaplants.cl',
      rol: 'Encargado de cultivo',
      fecha_creacion: BASE_TS,
      instalaciones_asignadas: ['sis-1'],
      cultivos_asignados: ['cul-1'],
    });

    await setDoc(doc(db, 'instalaciones', 'sis-1'), {
      id_sistema: 'sis-1',
      nombre: 'Invernadero Norte',
      ubicacion_cifrada: 'enc:loc-1',
      token_dispositivo_cifrado: 'enc:tok-1',
      estado_conexion: 'En línea',
      ultima_comunicacion: BASE_TS,
    });

    await setDoc(doc(db, 'instalaciones', 'sis-2'), {
      id_sistema: 'sis-2',
      nombre: 'Invernadero Sur',
      ubicacion_cifrada: 'enc:loc-2',
      token_dispositivo_cifrado: 'enc:tok-2',
      estado_conexion: 'En línea',
      ultima_comunicacion: BASE_TS,
    });

    await setDoc(doc(db, 'cultivos', 'cul-1'), {
      id_cultivo: 'cul-1',
      id_sistema: 'sis-1',
      nombre_planta: 'Lechuga Hidropónica',
      fecha_siembra: '2026-05-01',
      estado: 'Activo',
    });

    await setDoc(doc(db, 'sensores', 'sen-1'), {
      id_sensor: 'sen-1',
      id_sistema: 'sis-1',
      id_dispositivo: 'dev-1',
      tipo_variable: 'caudal',
      unidad: 'L/min',
      umbral_min: 10,
      umbral_max: 80,
      estado: 'Activo',
    });

    await setDoc(doc(db, 'dispositivos', 'dev-1'), {
      id_dispositivo: 'dev-1',
      id_sistema: 'sis-1',
      api_key_hash: VALID_HASH,
    });

    await setDoc(doc(db, 'audit_logs', 'log-1'), {
      uid: 'admin-uid',
      email: 'admin@aquaplants.cl',
      rol: 'Administrador',
      accion: 'LOGIN',
      detalle: 'Inicio de sesión',
      timestamp: BASE_TS,
      hash_evento: VALID_HASH,
    });

    await setDoc(doc(db, 'mediciones', 'med-1'), {
      id_sistema: 'sis-1',
      id_dispositivo: 'dev-1',
      id_sensor: 'sen-1',
      tipo_variable: 'caudal',
      valor: 42,
      unidad: 'L/min',
      timestamp: BASE_TS,
      estado_conexion: 'En línea',
      alerta: false,
      hash_integridad: VALID_HASH,
    });

    await setDoc(doc(db, 'mediciones', 'med-2'), {
      id_sistema: 'sis-2',
      id_dispositivo: 'dev-2',
      id_sensor: 'sen-2',
      tipo_variable: 'caudal',
      valor: 95,
      unidad: 'L/min',
      timestamp: BASE_TS,
      estado_conexion: 'En línea',
      alerta: true,
      hash_integridad: VALID_HASH,
    });

    await setDoc(doc(db, 'alertas', 'ale-1'), {
      id_sistema: 'sis-1',
      id_sensor: 'sen-1',
      tipo_variable: 'caudal',
      valor_registrado: 95,
      umbral_superado: 'max > 80',
      mensaje: 'Caudal sobre umbral máximo',
      nivel: 'Crítica',
      estado: 'Activa',
      timestamp: BASE_TS,
    });

    await setDoc(doc(db, 'alertas', 'ale-2'), {
      id_sistema: 'sis-2',
      id_sensor: 'sen-2',
      tipo_variable: 'caudal',
      valor_registrado: 99,
      umbral_superado: 'max > 80',
      mensaje: 'Caudal crítico en sistema 2',
      nivel: 'Crítica',
      estado: 'Activa',
      timestamp: BASE_TS,
    });

    await setDoc(doc(db, 'alertas', 'ale-resuelta'), {
      id_sistema: 'sis-1',
      id_sensor: 'sen-1',
      tipo_variable: 'caudal',
      valor_registrado: 92,
      umbral_superado: 'max > 80',
      mensaje: 'Alerta ya resuelta',
      nivel: 'Advertencia',
      estado: 'Resuelta',
      timestamp: BASE_TS,
      causa_raiz: 'Fuga',
      resuelta_por: 'Encargado Uno',
      resuelta_por_uid: 'encargado-uid',
      resuelta_en: '2026-06-01T11:00:00.000Z',
    });
  });
});

describe('Firestore Security Rules - Emulator Suite', () => {
  it('rechaza auto-escalada de rol o auto-asignación de instalaciones_asignadas en usuarios/{uid}', async () => {
    const encargadoDb = testEnv.authenticatedContext('encargado-uid', {
      email: 'encargado@aquaplants.cl',
    }).firestore();

    await assertFails(
      updateDoc(doc(encargadoDb, 'usuarios', 'encargado-uid'), {
        rol: 'Administrador',
      }),
    );

    await assertFails(
      updateDoc(doc(encargadoDb, 'usuarios', 'encargado-uid'), {
        instalaciones_asignadas: ['sis-1', 'sis-2'],
      }),
    );

    const nuevoDb = testEnv.authenticatedContext('nuevo-uid', {
      email: 'nuevo@aquaplants.cl',
    }).firestore();

    await assertFails(
      setDoc(doc(nuevoDb, 'usuarios', 'nuevo-uid'), {
        uid: 'nuevo-uid',
        nombre: 'Usuario Malicioso',
        email: 'nuevo@aquaplants.cl',
        rol: 'Administrador',
        fecha_creacion: BASE_TS,
        instalaciones_asignadas: ['sis-1'],
        cultivos_asignados: [],
      }),
    );
  });

  it('aplica aislamiento real por rol: Encargado de cultivo no lee fuera de instalaciones_asignadas', async () => {
    const encargadoDb = testEnv.authenticatedContext('encargado-uid').firestore();
    const adminDb = testEnv.authenticatedContext('admin-uid').firestore();

    // Permitido dentro de sis-1
    await assertSucceeds(getDoc(doc(encargadoDb, 'instalaciones', 'sis-1')));
    await assertSucceeds(getDoc(doc(encargadoDb, 'mediciones', 'med-1')));
    await assertSucceeds(getDoc(doc(encargadoDb, 'alertas', 'ale-1')));

    // Denegado fuera de instalaciones_asignadas (sis-2)
    await assertFails(getDoc(doc(encargadoDb, 'instalaciones', 'sis-2')));
    await assertFails(getDoc(doc(encargadoDb, 'mediciones', 'med-2')));
    await assertFails(getDoc(doc(encargadoDb, 'alertas', 'ale-2')));

    // Administrador sí puede leer sis-2
    await assertSucceeds(getDoc(doc(adminDb, 'instalaciones', 'sis-2')));
    await assertSucceeds(getDoc(doc(adminDb, 'mediciones', 'med-2')));
    await assertSucceeds(getDoc(doc(adminDb, 'alertas', 'ale-2')));
  });

  it('rechaza escrituras directas desde cliente en colecciones protegidas', async () => {
    const adminDb = testEnv.authenticatedContext('admin-uid').firestore();

    await assertFails(
      setDoc(doc(adminDb, 'instalaciones', 'sis-3'), {
        id_sistema: 'sis-3',
        nombre: 'Nuevo',
        ubicacion_cifrada: 'x',
        token_dispositivo_cifrado: 'y',
        estado_conexion: 'En línea',
        ultima_comunicacion: BASE_TS,
      }),
    );
    await assertFails(deleteDoc(doc(adminDb, 'instalaciones', 'sis-1')));

    await assertFails(
      setDoc(doc(adminDb, 'cultivos', 'cul-2'), {
        id_cultivo: 'cul-2',
        id_sistema: 'sis-1',
        nombre_planta: 'Albahaca',
        fecha_siembra: '2026-06-01',
        estado: 'Activo',
      }),
    );
    await assertFails(updateDoc(doc(adminDb, 'cultivos', 'cul-1'), { estado: 'Inactivo' }));

    await assertFails(
      setDoc(doc(adminDb, 'sensores', 'sen-2'), {
        id_sensor: 'sen-2',
        id_sistema: 'sis-1',
        id_dispositivo: 'dev-1',
        tipo_variable: 'caudal',
        unidad: 'L/min',
        umbral_min: 10,
        umbral_max: 80,
        estado: 'Activo',
      }),
    );
    await assertFails(deleteDoc(doc(adminDb, 'sensores', 'sen-1')));

    await assertFails(
      setDoc(doc(adminDb, 'mediciones', 'med-3'), {
        id_sistema: 'sis-1',
        id_dispositivo: 'dev-1',
        id_sensor: 'sen-1',
        tipo_variable: 'caudal',
        valor: 50,
        unidad: 'L/min',
        timestamp: BASE_TS,
        estado_conexion: 'En línea',
        alerta: false,
        hash_integridad: VALID_HASH,
      }),
    );
    await assertFails(deleteDoc(doc(adminDb, 'mediciones', 'med-1')));

    await assertFails(
      setDoc(doc(adminDb, 'audit_logs', 'log-2'), {
        uid: 'admin-uid',
        email: 'admin@aquaplants.cl',
        rol: 'Administrador',
        accion: 'TEST',
        detalle: 'Intento cliente',
        timestamp: BASE_TS,
        hash_evento: VALID_HASH,
      }),
    );
    await assertFails(deleteDoc(doc(adminDb, 'audit_logs', 'log-1')));

    await assertFails(
      setDoc(doc(adminDb, 'dispositivos', 'dev-2'), {
        id_dispositivo: 'dev-2',
        id_sistema: 'sis-1',
        api_key_hash: VALID_HASH,
      }),
    );
    await assertFails(updateDoc(doc(adminDb, 'dispositivos', 'dev-1'), { id_sistema: 'sis-2' }));
  });

  it('valida reglas de resolución e inmutabilidad en alertas', async () => {
    const encargadoDb = testEnv.authenticatedContext('encargado-uid').firestore();

    // Rechaza si resuelta_por_uid !== request.auth.uid
    await assertFails(
      updateDoc(doc(encargadoDb, 'alertas', 'ale-1'), {
        estado: 'Resuelta',
        causa_raiz: 'Fuga',
        resuelta_por: 'Otro Usuario',
        resuelta_por_uid: 'admin-uid',
        resuelta_en: serverTimestamp(),
      }),
    );

    // Rechaza si causa_raiz es inválida
    await assertFails(
      updateDoc(doc(encargadoDb, 'alertas', 'ale-1'), {
        estado: 'Resuelta',
        causa_raiz: 'CausaInventada',
        resuelta_por: 'Encargado Uno',
        resuelta_por_uid: 'encargado-uid',
        resuelta_en: serverTimestamp(),
      }),
    );

    // Rechaza transición Resuelta -> Activa
    await assertFails(
      updateDoc(doc(encargadoDb, 'alertas', 'ale-resuelta'), {
        estado: 'Activa',
      }),
    );

    // Acepta cierre con serverTimestamp() sin accion_correctiva
    await assertSucceeds(
      updateDoc(doc(encargadoDb, 'alertas', 'ale-1'), {
        estado: 'Resuelta',
        causa_raiz: 'Fuga',
        resuelta_por: 'Encargado Uno',
        resuelta_por_uid: 'encargado-uid',
        resuelta_en: serverTimestamp(),
      }),
    );

    // Acepta edición posterior exclusiva de accion_correctiva en alerta ya Resuelta
    await assertSucceeds(
      updateDoc(doc(encargadoDb, 'alertas', 'ale-resuelta'), {
        accion_correctiva: 'Se selló la unión de tubería principal.',
      }),
    );

    // Rechaza editar otro campo junto con accion_correctiva en alerta ya Resuelta
    await assertFails(
      updateDoc(doc(encargadoDb, 'alertas', 'ale-resuelta'), {
        causa_raiz: 'Otro',
        accion_correctiva: 'Se selló la unión de tubería principal.',
      }),
    );
  });
});
