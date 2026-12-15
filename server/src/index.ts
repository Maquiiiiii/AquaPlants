import cors from 'cors';
import dotenv from 'dotenv';
import express, { type Response } from 'express';
import helmet from 'helmet';
import {
  getAdminFirestore,
  initFirebaseAdmin,
  requireRole,
  type AuthenticatedRequest,
  type UserRole,
} from './authMiddleware.js';
import {
  AES_GCM_IV_BYTES,
  PBKDF2_DIGEST,
  PBKDF2_ITERATIONS,
  SALT_BYTES,
  decryptWithKeyRing,
  encryptWithKeyRing,
  loadKeyRingFromEnv,
} from './cryptoEngine.js';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  createCultivoTx,
  createInstalacionTx,
  createSensorTx,
  deleteCultivoTx,
  deleteInstalacionTx,
  deleteSensorTx,
  updateCultivoTx,
  updateInstalacionTx,
  updateSensorTx,
} from './crudBackendService.js';
import {
  DeviceConflictError,
  DeviceScopeError,
  createAuthenticateIotDeviceMiddleware,
  provisionIotDevice,
  revokeIotDevice,
  type DeviceAuthenticatedRequest,
} from './deviceAuthService.js';
import { loadTelemetryHmacSecret } from './hmacEngine.js';
import {
  ingestTelemetryBatch,
  verifyTelemetryBatch,
  type IngestMeasurementInput,
} from './telemetryService.js';
import {
  assignUserResourcesByAdmin,
  assignUserRoleByAdmin,
  isPayloadAllowedForUser,
  listUsersForAdmin,
} from './adminRoleService.js';
import {
  checkAccountLoginStatus,
  clearAccountLoginFailures,
  getAdminSecurityPolicy,
  recordAccountLoginFailure,
  updateAdminSecurityPolicy,
} from './authSecurityService.js';
import {
  buildServerAuditEntry,
  canRoleRecordAuditAction,
  isAllowedClientAuditAction,
  loadAuditHmacSecret,
  recordServerAuditEvent,
  verifyAuditLogsBatch,
} from './auditEngine.js';
import { createRateLimiter } from './rateLimiter.js';

dotenv.config();

const PORT = Number(process.env.PORT ?? 4000);
const DEFAULT_CORS_ORIGINS =
  'http://localhost:5173,https://aquaplants-24f92.web.app,https://aquaplants-24f92.firebaseapp.com';
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS ?? process.env.CORS_ORIGIN ?? DEFAULT_CORS_ORIGINS)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const ALL_AUTHENTICATED_ROLES: readonly UserRole[] = [
  'Administrador',
  'Supervisor',
  'Encargado de cultivo',
];

const keyRing = loadKeyRingFromEnv(process.env);
const telemetryHmacSecret = loadTelemetryHmacSecret(process.env);
const auditHmacSecret = loadAuditHmacSecret(process.env);
const authenticateIotDevice = createAuthenticateIotDeviceMiddleware(telemetryHmacSecret);
initFirebaseAdmin();

const app = express();
app.set('trust proxy', 1);
app.use(helmet());
app.use(
  cors({
    origin: ALLOWED_ORIGINS.length === 1 ? ALLOWED_ORIGINS[0] : ALLOWED_ORIGINS,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Device-Id', 'X-Device-Key'],
  }),
);
app.use(express.json({ limit: '256kb' }));

const generalApiLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 120,
  message: 'Límite general de solicitudes excedido. Intenta en unos segundos.',
});

const authEndpointLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  maxRequests: 20,
  message: 'Demasiados intentos de autenticación desde esta IP. Intenta más tarde.',
});

app.use('/api', generalApiLimiter);
app.use('/api/auth', authEndpointLimiter);

app.get('/health', (_req, res: Response) => {
  res.json({
    ok: true,
    service: 'aquaplants-crypto-service',
    activeKeyVersion: keyRing.activeVersion,
    serverTime: new Date().toISOString(),
  });
});

/**
 * Consulta si una cuenta se encuentra bloqueada por intentos fallidos previos.
 */
app.post('/api/auth/login-status', async (req, res: Response) => {
  try {
    const body = req.body as { email?: unknown };
    const status = await checkAccountLoginStatus(body?.email);
    res.json(status);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Error al consultar estado de autenticación.';
    res.status(400).json({ error: message });
  }
});

/**
 * Registra un intento de inicio de sesión fallido en `auth_lockouts` y firma `LOGIN_FALLIDO`
 * (y `CUENTA_BLOQUEADA` si alcanza el límite) en `audit_logs` con HMAC-SHA-256.
 */
app.post('/api/auth/login-failure', async (req, res: Response) => {
  try {
    const body = req.body as { email?: unknown; reason?: unknown };
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const status = await recordAccountLoginFailure(
      body?.email,
      body?.reason,
      clientIp,
      auditHmacSecret,
    );
    res.json(status);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Error al registrar intento fallido.';
    res.status(400).json({ error: message });
  }
});

/**
 * Reinicia el contador de intentos fallidos tras autenticación exitosa con Firebase ID Token.
 */
app.post(
  '/api/auth/login-success',
  requireRole(ALL_AUTHENTICATED_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      await clearAccountLoginFailures(req.authUser!.email);
      res.json({ ok: true });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al limpiar contador de intentos.';
      res.status(500).json({ error: message });
    }
  },
);

app.get(
  '/api/crypto/status',
  requireRole(ALL_AUTHENTICATED_ROLES),
  (_req: AuthenticatedRequest, res: Response) => {
    res.json({
      activeVersion: keyRing.activeVersion,
      supportedVersions: Object.keys(keyRing.keys),
      algorithm: 'AES-256-GCM',
      kdf: `PBKDF2-HMAC-${PBKDF2_DIGEST.toUpperCase()}`,
      iterations: PBKDF2_ITERATIONS,
      saltBytes: SALT_BYTES,
      ivBytes: AES_GCM_IV_BYTES,
    });
  },
);

/**
 * Cifra campos sensibles usando la clave maestra activa del servidor (solo Administrador).
 */
app.post(
  '/api/crypto/encrypt',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = req.body as { items?: unknown };
      if (!Array.isArray(body?.items) || body.items.length === 0 || body.items.length > 50) {
        res.status(400).json({ error: 'Se requiere "items" (arreglo de 1 a 50 textos).' });
        return;
      }

      const plainItems: string[] = [];
      for (const item of body.items) {
        if (typeof item !== 'string' || item.trim().length === 0 || item.length > 500) {
          res.status(400).json({ error: 'Cada elemento a cifrar debe ser texto no vacío (<= 500 chars).' });
          return;
        }
        plainItems.push(item);
      }

      const encrypted = await Promise.all(
        plainItems.map((plainText) => encryptWithKeyRing(plainText, keyRing)),
      );

      res.json({
        encrypted,
        keyVersion: keyRing.activeVersion,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error al cifrar datos.';
      res.status(500).json({ error: message });
    }
  },
);

/**
 * Descifra payloads versionados para perfiles autenticados autorizados.
 * Soporta descifrado de versiones anteriores presentes en el anillo de claves.
 */
app.post(
  '/api/crypto/decrypt',
  requireRole(ALL_AUTHENTICATED_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = req.body as { payloads?: unknown };
      if (!Array.isArray(body?.payloads) || body.payloads.length > 200) {
        res.status(400).json({ error: 'Se requiere "payloads" (arreglo de hasta 200 elementos).' });
        return;
      }

      const payloads = body.payloads.filter((p): p is string => typeof p === 'string');

      // Autorización granular: usuarios no-Administrador solo pueden descifrar
      // `ubicacion_cifrada` de sus instalaciones asignadas (jamás `token_dispositivo_cifrado`).
      const actor = req.authUser!;
      if (actor.rol !== 'Administrador') {
        const nonEmptyPayloads = payloads.filter((p) => p.trim().length > 0);
        if (nonEmptyPayloads.length > 0) {
          if (actor.instalaciones_asignadas.length === 0) {
            res.status(403).json({
              error: 'Acceso denegado: no tienes instalaciones asignadas para descifrar.',
            });
            return;
          }

          const firestore = getAdminFirestore();
          const allowedLocations = new Set<string>();
          for (let i = 0; i < actor.instalaciones_asignadas.length; i += 30) {
            const chunk = actor.instalaciones_asignadas.slice(i, i + 30);
            const snap = await firestore
              .collection('instalaciones')
              .where('id_sistema', 'in', chunk)
              .get();
            for (const docSnap of snap.docs) {
              const ubicacion = docSnap.data()?.ubicacion_cifrada;
              if (typeof ubicacion === 'string' && ubicacion.length > 0) {
                allowedLocations.add(ubicacion);
              }
            }
          }

          if (!isPayloadAllowedForUser(actor.rol, nonEmptyPayloads, allowedLocations)) {
            res.status(403).json({
              error:
                'Acceso denegado: solo puedes descifrar ubicaciones de tus instalaciones asignadas (tokens de hardware bloqueados).',
            });
            return;
          }
        }
      }

      const results = await Promise.all(
        body.payloads.map(async (payload) => {
          if (typeof payload !== 'string' || payload.trim().length === 0) {
            return { ok: false, value: '', error: 'Payload vacío o inválido.' };
          }
          try {
            const decrypted = await decryptWithKeyRing(payload, keyRing);
            return {
              ok: true,
              value: decrypted.plainText,
              keyVersion: decrypted.keyVersion,
              needsRotation: decrypted.needsRotation,
            };
          } catch {
            return {
              ok: false,
              value: 'Error de descifrado: clave criptográfica inválida o payload corrupto.',
            };
          }
        }),
      );

      res.json({ decrypted: results });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error al descifrar datos.';
      res.status(500).json({ error: message });
    }
  },
);

/**
 * Rota los registros existentes de `instalaciones` hacia `keyRing.activeVersion` (solo Administrador).
 */
app.post(
  '/api/crypto/rotate',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const firestore = getAdminFirestore();
      const snapshot = await firestore.collection('instalaciones').get();

      let inspected = 0;
      let rotated = 0;
      const batch = firestore.batch();

      for (const docSnap of snapshot.docs) {
        inspected += 1;
        const data = docSnap.data();
        const ubicacionCifrada = String(data.ubicacion_cifrada ?? '');
        const tokenCifrado = String(data.token_dispositivo_cifrado ?? '');

        let nextUbicacion = ubicacionCifrada;
        let nextToken = tokenCifrado;
        let docNeedsUpdate = false;

        if (ubicacionCifrada) {
          const decUbicacion = await decryptWithKeyRing(ubicacionCifrada, keyRing);
          if (decUbicacion.needsRotation) {
            nextUbicacion = await encryptWithKeyRing(decUbicacion.plainText, keyRing);
            docNeedsUpdate = true;
          }
        }

        if (tokenCifrado) {
          const decToken = await decryptWithKeyRing(tokenCifrado, keyRing);
          if (decToken.needsRotation) {
            nextToken = await encryptWithKeyRing(decToken.plainText, keyRing);
            docNeedsUpdate = true;
          }
        }

        if (docNeedsUpdate) {
          batch.update(docSnap.ref, {
            ubicacion_cifrada: nextUbicacion,
            token_dispositivo_cifrado: nextToken,
          });
          rotated += 1;
        }
      }

      if (rotated > 0) {
        const actor = req.authUser!;
        const detalle = `Rotación criptográfica ejecutada hacia ${keyRing.activeVersion}: ${rotated}/${inspected} instalaciones re-cifradas`;
        const auditEntry = buildServerAuditEntry(
          actor,
          'ROTACION_CLAVE_MAESTRA',
          detalle,
          auditHmacSecret,
        );

        const auditRef = firestore.collection('audit_logs').doc();
        batch.set(auditRef, auditEntry);

        await batch.commit();
      }

      res.json({
        activeVersion: keyRing.activeVersion,
        inspected,
        rotated,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error durante la rotación de claves.';
      res.status(500).json({ error: message });
    }
  },
);

/**
 * Ingesta y firma HMAC-SHA-256 de mediciones IoT en servidor (solo Administrador).
 */
app.post(
  '/api/telemetry/ingest',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = req.body as { measurements?: unknown };
      if (
        !Array.isArray(body?.measurements) ||
        body.measurements.length === 0 ||
        body.measurements.length > 100
      ) {
        res.status(400).json({
          error: 'Se requiere "measurements" (arreglo de 1 a 100 mediciones).',
        });
        return;
      }

      const validated: IngestMeasurementInput[] = [];
      for (const item of body.measurements) {
        if (!item || typeof item !== 'object') {
          res.status(400).json({ error: 'Cada medición debe ser un objeto válido.' });
          return;
        }
        const candidate = item as Record<string, unknown>;
        if (
          typeof candidate.id_sensor !== 'string' ||
          candidate.id_sensor.trim().length === 0 ||
          typeof candidate.valor !== 'number' ||
          !Number.isFinite(candidate.valor)
        ) {
          res.status(400).json({
            error: 'Cada medición requiere "id_sensor" (texto) y "valor" (número finito).',
          });
          return;
        }

        validated.push({
          id_sensor: candidate.id_sensor.trim(),
          valor: candidate.valor,
          timestamp: typeof candidate.timestamp === 'string' ? candidate.timestamp : undefined,
          estado_conexion:
            candidate.estado_conexion === 'Sincronizado Offline'
              ? 'Sincronizado Offline'
              : 'En línea',
          client_event_id:
            typeof candidate.client_event_id === 'string' ? candidate.client_event_id : undefined,
        });
      }

      const batchResponse = await ingestTelemetryBatch(validated, telemetryHmacSecret);
      res.status(201).json(batchResponse);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al procesar la ingesta de telemetría.';
      res.status(400).json({ error: message });
    }
  },
);

/**
 * Ingesta de telemetría exclusiva para dispositivos IoT autenticados mediante X-Device-Id y X-Device-Key.
 */
app.post(
  '/api/iot/telemetry/ingest',
  authenticateIotDevice,
  async (req: DeviceAuthenticatedRequest, res: Response) => {
    try {
      const device = req.iotDevice!;
      const body = req.body as { measurements?: unknown };
      if (
        !Array.isArray(body?.measurements) ||
        body.measurements.length === 0 ||
        body.measurements.length > 100
      ) {
        res.status(400).json({
          error: 'Se requiere "measurements" (arreglo de 1 a 100 mediciones).',
        });
        return;
      }

      const validated: IngestMeasurementInput[] = [];
      for (const item of body.measurements) {
        if (!item || typeof item !== 'object') {
          res.status(400).json({ error: 'Cada medición debe ser un objeto válido.' });
          return;
        }
        const candidate = item as Record<string, unknown>;
        if (
          typeof candidate.id_sensor !== 'string' ||
          candidate.id_sensor.trim().length === 0 ||
          typeof candidate.valor !== 'number' ||
          !Number.isFinite(candidate.valor)
        ) {
          res.status(400).json({
            error: 'Cada medición requiere "id_sensor" (texto) y "valor" (número finito).',
          });
          return;
        }

        validated.push({
          id_sensor: candidate.id_sensor.trim(),
          valor: candidate.valor,
          timestamp: typeof candidate.timestamp === 'string' ? candidate.timestamp : undefined,
          estado_conexion:
            candidate.estado_conexion === 'Sincronizado Offline'
              ? 'Sincronizado Offline'
              : 'En línea',
          client_event_id:
            typeof candidate.client_event_id === 'string' ? candidate.client_event_id : undefined,
        });
      }

      const batchResponse = await ingestTelemetryBatch(validated, telemetryHmacSecret, {
        id_dispositivo: device.id_dispositivo,
        id_sistema: device.id_sistema,
      });
      res.status(201).json(batchResponse);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al procesar la ingesta IoT.';
      const status = error instanceof DeviceScopeError ? 403 : 400;
      res.status(status).json({ error: message });
    }
  },
);

/**
 * Aprovisiona un nuevo dispositivo IoT y retorna su API Key en texto plano una sola vez (solo Administrador).
 */
app.post(
  '/api/admin/devices',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = req.body as {
        id_dispositivo?: unknown;
        id_sistema?: unknown;
        nombre?: unknown;
      };
      if (
        typeof body?.id_dispositivo !== 'string' ||
        typeof body?.id_sistema !== 'string' ||
        typeof body?.nombre !== 'string'
      ) {
        res.status(400).json({
          error: 'Se requieren "id_dispositivo", "id_sistema" y "nombre".',
        });
        return;
      }

      const provisioned = await provisionIotDevice(
        req.authUser!,
        {
          id_dispositivo: body.id_dispositivo,
          id_sistema: body.id_sistema,
          nombre: body.nombre,
        },
        telemetryHmacSecret,
        auditHmacSecret,
      );
      res.status(201).json(provisioned);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al aprovisionar dispositivo IoT.';
      const status = error instanceof DeviceConflictError ? 409 : 400;
      res.status(status).json({ error: message });
    }
  },
);

/**
 * Revoca las credenciales de un dispositivo IoT activo (solo Administrador).
 */
app.patch(
  '/api/admin/devices/:id_dispositivo/revoke',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const idDispositivo =
        typeof req.params.id_dispositivo === 'string' ? req.params.id_dispositivo : '';
      const result = await revokeIotDevice(req.authUser!, idDispositivo, auditHmacSecret);
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al revocar dispositivo IoT.';
      const status = message.includes('no existe') ? 404 : 400;
      res.status(status).json({ error: message });
    }
  },
);

function mapCrudErrorStatus(error: unknown): number {
  if (error instanceof ConflictError) return 409;
  if (error instanceof NotFoundError) return 404;
  if (error instanceof ValidationError) return 400;
  return 500;
}

// CRUD Transaccional de Instalaciones, Cultivos y Sensores (exclusivo Administrador)
app.post(
  '/api/crud/instalaciones',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await createInstalacionTx(req.authUser!, req.body ?? {}, keyRing, auditHmacSecret);
      res.status(201).json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error creando instalación.';
      res.status(mapCrudErrorStatus(error)).json({ error: message });
    }
  },
);

app.put(
  '/api/crud/instalaciones/:docId',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const docId = typeof req.params.docId === 'string' ? req.params.docId : '';
      const result = await updateInstalacionTx(
        req.authUser!,
        docId,
        req.body ?? {},
        keyRing,
        auditHmacSecret,
      );
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error actualizando instalación.';
      res.status(mapCrudErrorStatus(error)).json({ error: message });
    }
  },
);

app.delete(
  '/api/crud/instalaciones/:docId',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const docId = typeof req.params.docId === 'string' ? req.params.docId : '';
      const result = await deleteInstalacionTx(req.authUser!, docId, auditHmacSecret);
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error eliminando instalación.';
      res.status(mapCrudErrorStatus(error)).json({ error: message });
    }
  },
);

app.post(
  '/api/crud/cultivos',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await createCultivoTx(req.authUser!, req.body ?? {}, auditHmacSecret);
      res.status(201).json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error creando cultivo.';
      res.status(mapCrudErrorStatus(error)).json({ error: message });
    }
  },
);

app.put(
  '/api/crud/cultivos/:docId',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const docId = typeof req.params.docId === 'string' ? req.params.docId : '';
      const result = await updateCultivoTx(req.authUser!, docId, req.body ?? {}, auditHmacSecret);
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error actualizando cultivo.';
      res.status(mapCrudErrorStatus(error)).json({ error: message });
    }
  },
);

app.delete(
  '/api/crud/cultivos/:docId',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const docId = typeof req.params.docId === 'string' ? req.params.docId : '';
      const result = await deleteCultivoTx(req.authUser!, docId, auditHmacSecret);
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error eliminando cultivo.';
      res.status(mapCrudErrorStatus(error)).json({ error: message });
    }
  },
);

app.post(
  '/api/crud/sensores',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await createSensorTx(req.authUser!, req.body ?? {}, auditHmacSecret);
      res.status(201).json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error creando sensor.';
      res.status(mapCrudErrorStatus(error)).json({ error: message });
    }
  },
);

app.put(
  '/api/crud/sensores/:docId',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const docId = typeof req.params.docId === 'string' ? req.params.docId : '';
      const result = await updateSensorTx(req.authUser!, docId, req.body ?? {}, auditHmacSecret);
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error actualizando sensor.';
      res.status(mapCrudErrorStatus(error)).json({ error: message });
    }
  },
);

app.delete(
  '/api/crud/sensores/:docId',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const docId = typeof req.params.docId === 'string' ? req.params.docId : '';
      const result = await deleteSensorTx(req.authUser!, docId, auditHmacSecret);
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error eliminando sensor.';
      res.status(mapCrudErrorStatus(error)).json({ error: message });
    }
  },
);

/**
 * Verifica en servidor la autenticidad HMAC-SHA-256 de mediciones almacenadas en Firestore (solo Administrador).
 */
app.post(
  '/api/telemetry/verify',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = req.body as { medicionIds?: unknown };
      if (!Array.isArray(body?.medicionIds) || body.medicionIds.length > 200) {
        res.status(400).json({
          error: 'Se requiere "medicionIds" (arreglo de hasta 200 IDs).',
        });
        return;
      }

      const ids = body.medicionIds.filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0,
      );
      const results = await verifyTelemetryBatch(ids, telemetryHmacSecret);
      res.json({ results, algorithm: 'HMAC-SHA-256' });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al verificar firmas HMAC-SHA-256.';
      res.status(500).json({ error: message });
    }
  },
);

/**
 * Lista los usuarios registrados para gestión RBAC (exclusivo Administrador).
 */
app.get(
  '/api/admin/users',
  requireRole(['Administrador']),
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const users = await listUsersForAdmin();
      res.json({ users });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al listar los usuarios.';
      res.status(500).json({ error: message });
    }
  },
);

/**
 * Asigna o modifica el rol de un usuario existente (exclusivo Administrador).
 */
app.patch(
  '/api/admin/users/:uid/role',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const targetUid = typeof req.params.uid === 'string' ? req.params.uid : '';
      const body = req.body as { rol?: unknown };
      const result = await assignUserRoleByAdmin(
        req.authUser!,
        targetUid,
        body?.rol,
        auditHmacSecret,
      );
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al actualizar el rol del usuario.';
      const status = message.includes('no existe') ? 404 : 400;
      res.status(status).json({ error: message });
    }
  },
);

/**
 * Asigna o actualiza `instalaciones_asignadas` y `cultivos_asignados` de un usuario (exclusivo Administrador).
 */
app.patch(
  '/api/admin/users/:uid/assignments',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const targetUid = typeof req.params.uid === 'string' ? req.params.uid : '';
      const body = req.body as {
        instalaciones_asignadas?: unknown;
        cultivos_asignados?: unknown;
      };
      const result = await assignUserResourcesByAdmin(
        req.authUser!,
        targetUid,
        body?.instalaciones_asignadas ?? [],
        body?.cultivos_asignados ?? [],
        auditHmacSecret,
      );
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al actualizar asignaciones del usuario.';
      const status = message.includes('no existe') ? 404 : 400;
      res.status(status).json({ error: message });
    }
  },
);

/**
 * Consulta la política de bloqueo por fuerza bruta (exclusivo Administrador).
 */
app.get(
  '/api/admin/security-policy',
  requireRole(['Administrador']),
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const policy = await getAdminSecurityPolicy();
      res.json(policy);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al obtener política de seguridad.';
      res.status(500).json({ error: message });
    }
  },
);

/**
 * Actualiza los parámetros de bloqueo por fuerza bruta en `configuraciones/seguridad_auth` (exclusivo Administrador).
 */
app.put(
  '/api/admin/security-policy',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = req.body as {
        max_intentos_fallidos?: unknown;
        tiempo_bloqueo_minutos?: unknown;
      };
      const updated = await updateAdminSecurityPolicy(
        req.authUser!,
        body?.max_intentos_fallidos,
        body?.tiempo_bloqueo_minutos,
        auditHmacSecret,
      );
      res.json(updated);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al actualizar política de seguridad.';
      res.status(400).json({ error: message });
    }
  },
);

/**
 * Registra un evento de auditoría autenticado con catálogo cerrado por rol y firma HMAC-SHA-256.
 * La identidad, el rol autoritativo y el timestamp se estampan exclusivamente en el servidor.
 */
app.post(
  '/api/audit/events',
  requireRole(ALL_AUTHENTICATED_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const actor = req.authUser!;
      const body = req.body as { accion?: unknown; detalle?: unknown };

      if (!isAllowedClientAuditAction(body?.accion)) {
        res.status(400).json({
          error: 'Acción de auditoría no permitida o fuera del catálogo autorizado.',
        });
        return;
      }

      if (!canRoleRecordAuditAction(actor.rol, body.accion)) {
        res.status(403).json({
          error: `Acceso denegado: el rol "${actor.rol}" no está autorizado para registrar "${body.accion}".`,
        });
        return;
      }

      const detalle = typeof body?.detalle === 'string' ? body.detalle : '';
      const entry = await recordServerAuditEvent(actor, body.accion, detalle, auditHmacSecret);
      res.status(201).json({ entry });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al registrar evento de auditoría.';
      res.status(500).json({ error: message });
    }
  },
);

/**
 * Verifica en servidor la autenticidad HMAC-SHA-256 de registros en `audit_logs` (solo Administrador).
 */
app.post(
  '/api/audit/verify',
  requireRole(['Administrador']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = req.body as { logIds?: unknown };
      if (!Array.isArray(body?.logIds) || body.logIds.length > 200) {
        res.status(400).json({
          error: 'Se requiere "logIds" (arreglo de hasta 200 IDs).',
        });
        return;
      }

      const ids = body.logIds.filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0,
      );
      const results = await verifyAuditLogsBatch(ids, auditHmacSecret);
      res.json({ results, algorithm: 'HMAC-SHA-256' });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al verificar eventos de auditoría.';
      res.status(500).json({ error: message });
    }
  },
);

app.listen(PORT, () => {
  console.log(
    `[aquaplants-crypto-service] Escuchando en puerto ${PORT} (versión activa: ${keyRing.activeVersion})`,
  );
});
