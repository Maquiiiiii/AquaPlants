import type { NextFunction, Request, Response } from 'express';
import admin from 'firebase-admin';

export type UserRole = 'Administrador' | 'Supervisor' | 'Encargado de cultivo';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  rol: UserRole;
  instalaciones_asignadas: string[];
  cultivos_asignados: string[];
}

function normalizeIdArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const unique = new Set<string>();
  for (const item of value) {
    if (typeof item === 'string' && item.trim().length > 0) {
      unique.add(item.trim());
    }
  }
  return Array.from(unique);
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthenticatedUser;
}

const VALID_ROLES = new Set<UserRole>(['Administrador', 'Supervisor', 'Encargado de cultivo']);

let firebaseInitialized = false;

/**
 * Inicializa Firebase Admin SDK una sola vez usando `FIREBASE_SERVICE_ACCOUNT_JSON`
 * o Application Default Credentials (ADC) con `FIREBASE_PROJECT_ID`.
 */
export function initFirebaseAdmin(): void {
  if (firebaseInitialized || admin.apps.length > 0) {
    firebaseInitialized = true;
    return;
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || 'aquaplants-24f92';
  const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();

  if (rawServiceAccount) {
    let parsed: admin.ServiceAccount;
    try {
      parsed = JSON.parse(rawServiceAccount) as admin.ServiceAccount;
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON no contiene un JSON válido.');
    }
    admin.initializeApp({
      credential: admin.credential.cert(parsed),
      projectId,
    });
  } else {
    admin.initializeApp({
      credential: admin.credential.applicationDefault(),
      projectId,
    });
  }

  firebaseInitialized = true;
}

export function getAdminFirestore(): admin.firestore.Firestore {
  initFirebaseAdmin();
  return admin.firestore();
}

/**
 * Middleware de autenticación y control de acceso basado en roles (RBAC).
 * Verifica el Firebase ID Token y consulta el rol autoritativo en `usuarios/{uid}`.
 */
export function requireRole(allowedRoles: readonly UserRole[]) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      initFirebaseAdmin();
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Token de autenticación Bearer requerido.' });
        return;
      }

      const idToken = authHeader.slice('Bearer '.length).trim();
      if (!idToken) {
        res.status(401).json({ error: 'Token de autenticación vacío.' });
        return;
      }

      const decoded = await admin.auth().verifyIdToken(idToken);
      const userDoc = await admin.firestore().collection('usuarios').doc(decoded.uid).get();

      if (!userDoc.exists) {
        res.status(403).json({ error: 'Perfil de usuario no encontrado en Firestore.' });
        return;
      }

      const data = userDoc.data();
      const rol = data?.rol as UserRole | undefined;
      if (!rol || !VALID_ROLES.has(rol)) {
        res.status(403).json({ error: 'El usuario no posee un rol válido asignado.' });
        return;
      }

      if (!allowedRoles.includes(rol)) {
        res.status(403).json({
          error: `Acceso denegado: el rol "${rol}" no está autorizado para esta operación.`,
        });
        return;
      }

      req.authUser = {
        uid: decoded.uid,
        email: typeof decoded.email === 'string' ? decoded.email : String(data?.email ?? ''),
        rol,
        instalaciones_asignadas: normalizeIdArray(data?.instalaciones_asignadas),
        cultivos_asignados: normalizeIdArray(data?.cultivos_asignados),
      };
      next();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error de autenticación.';
      res.status(401).json({ error: `Token inválido o expirado: ${message}` });
    }
  };
}
