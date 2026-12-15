# Plataforma Web AquaPlants / AquaBrain

Plataforma web full-stack para el monitoreo, gestión operativa, telemetría IoT simulada, trazabilidad criptográfica e informes de gestión de cultivos aeropónicos **AquaPlants / AquaBrain**.

- **URL de Producción (Firebase Hosting):** https://aquaplants-24f92.web.app
- **Repositorio:** https://github.com/Maquiiiiii/AquaPlants

---

## Stack Tecnológico

- **Frontend (`src/`):** React 19 + Vite 8 + TypeScript (`"strict": true`), Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react`, `recharts` y estilos `@media print` para exportación PDF.
- **Backend (`server/`):** Node.js 24 + Express 4 + TypeScript + `firebase-admin` v13 + `helmet` + `cors` (sin secretos maestros ni llaves HMAC en el navegador).
- **Nube / Persistencia:** Firebase Authentication, Cloud Firestore y Firebase Hosting.

---

## Arquitectura Funcional y de Seguridad

1. **Autenticación, RBAC y Política de Bloqueo (`src/context/AuthContext.tsx`, `server/src/authSecurityService.ts`):**
   - Registro e inicio de sesión con Firebase Auth y recuperación de contraseña (`sendPasswordResetEmail`) sin enumeración de cuentas.
   - Control de acceso por roles (`Administrador`, `Supervisor`, `Encargado de cultivo`) y autorización granular por `instalaciones_asignadas` y `cultivos_asignados`.
   - Bloqueo por fuerza bruta centralizado en `auth_lockouts` y parametrizable desde el perfil `Administrador` (`configuraciones/seguridad_auth`), más rate limiting por IP en Express.
2. **Criptografía y Trazabilidad en Servidor (`server/src/cryptoEngine.ts`, `hmacEngine.ts`, `auditEngine.ts`):**
   - Cifrado simétrico **AES-256-GCM** con anillo de claves versionado (`v<N>:salt:iv:cipher`), sal aleatoria de 16 bytes por registro y **PBKDF2-HMAC-SHA256** (210,000 iteraciones).
   - Autenticidad de mediciones IoT (`mediciones`) y bitácora inmutable (`audit_logs`) mediante **HMAC-SHA-256** verificado con `crypto.timingSafeEqual` en backend.
   - Cola offline en cliente (`src/security/offlineCrypto.ts`) cifrada con `CryptoKey` AES-GCM no exportable en IndexedDB y sincronización idempotente por lotes (`<= 100` lecturas por solicitud usando `client_event_id`).
3. **CRUD Transaccional e Integridad (`server/src/crudBackendService.ts`):**
   - Operaciones transaccionales (`runTransaction`) para `instalaciones`, `cultivos` y `sensores`, garantizando unicidad 1:1 e integridad referencial (`409 Conflict` ante dependencias activas).
4. **Telemetría IoT, Dispositivos y Analítica (`server/src/deviceAuthService.ts`, `telemetryService.ts`):**
   - Autenticación separada de dispositivos IoT (`/api/iot/telemetry/ingest` con `X-Device-Id` + `X-Device-Key` almacenada como hash HMAC con sal en `dispositivos`).
   - Ingesta masiva optimizada mediante `writeBatch` (`<= 500` operaciones por commit).
   - Dashboard operativo (`DashboardMonitor.tsx`) e Informe de Gestión (`ManagementReport.tsx`) con suscripciones acotadas, detección automática de desconexión calibrada contra `/health`, VPD, Pearson y MTTR (mediana / p90).
5. **Reglas de Firestore (`firestore.rules`):**
   - Denegación por defecto, bloqueo de auto-escalamiento en `usuarios/{uid}`, inmutabilidad de `mediciones` y `audit_logs`, y resolución de `alertas` auditada con `causa_raiz` y `request.time`.
   - *Nota de esquema:* la colección `umbrales_alerta` se mantiene reservada en `firestore.rules` para compatibilidad con reglas desplegadas.

---

## Variables de Entorno

### Frontend (`.env`, basado en `.env.example`)

| Variable | Descripción |
| --- | --- |
| `VITE_FIREBASE_API_KEY` | API Key pública de la Web App en Firebase |
| `VITE_FIREBASE_AUTH_DOMAIN` | Dominio de autenticación (`<project-id>.firebaseapp.com`) |
| `VITE_FIREBASE_PROJECT_ID` | ID del proyecto Firebase |
| `VITE_FIREBASE_STORAGE_BUCKET` | Bucket de almacenamiento |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | ID del remitente de mensajería |
| `VITE_FIREBASE_APP_ID` | ID de la aplicación web |
| `VITE_CRYPTO_API_URL` | URL del backend Express (`http://localhost:4000` en desarrollo) |

### Backend (`server/.env`, basado en `server/.env.example`)

| Variable | Descripción |
| --- | --- |
| `PORT` | Puerto HTTP del servicio Express (default `4000`) |
| `CORS_ORIGIN` | Orígenes permitidos separados por coma |
| `CRYPTO_ACTIVE_KEY_VERSION` | Versión activa del anillo de claves (ej. `v1`) |
| `CRYPTO_MASTER_KEYS_JSON` | JSON con claves maestras (`{"v1":"..."}`, mín. 32 chars) |
| `FIREBASE_PROJECT_ID` | ID del proyecto Firebase (`aquaplants-24f92`) |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | JSON de Service Account en una línea (opcional si usa ADC) |
| `TELEMETRY_HMAC_SECRET` | Secreto HMAC-SHA-256 para telemetría y hash de API Keys (mín. 32 chars) |
| `AUDIT_HMAC_SECRET` | Secreto HMAC-SHA-256 para eventos de `audit_logs` (mín. 32 chars) |

---

## Requisitos Previos e Instalación

- **Node.js** >= 24 LTS y **npm** >= 10
- **Java JDK 21+** (requerido por Firebase Emulator Suite para `npm run test:rules`)
- **Firebase CLI** (`npm install -g firebase-tools`)

```bash
# 1. Instalar dependencias de frontend y backend con lockfile exacto
npm ci
cd server && npm ci && cd ..

# 2. Configurar variables de entorno locales
cp .env.example .env
cp server/.env.example server/.env
```

---

## Comandos Principales

```bash
# Desarrollo local (ejecutar en terminales separadas)
cd server && npm run dev
npm run dev

# Linter y build estricto de producción
npm run lint
npm run build

# Pruebas unitarias de backend (42 tests) y utilidades de frontend (24 tests)
cd server && npm test
node --test src/utils/*.test.ts

# Pruebas de reglas de seguridad con Firebase Emulator (requiere Java 21+)
npm run test:rules

# Benchmark de procesamiento en memoria (< 50 ms analítica)
npm run benchmark

# Prueba de carga real contra /api/iot/telemetry/ingest (requiere backend activo y dispositivo aprovisionado)
LOAD_TEST_API_URL="http://localhost:4000" \
LOAD_TEST_DEVICES_JSON='[{"id_dispositivo":"dev-1","api_key":"<API_KEY>","sensors":["sen-1"]}]' \
LOAD_TEST_TOTAL_READINGS=200 \
node scripts/load-test-telemetry.mjs
```

---

## Operación, Respaldo y Plan de Mantención (ES4)

### 1. Monitoreo de Salud del Backend
- **Endpoint de salud:** `GET /health` retorna `{ ok: true, service: "aquaplants-crypto-service", activeKeyVersion, serverTime }`.
- Se recomienda configurar sondeos cada 60 segundos desde la plataforma de despliegue (Cloud Run / Render) y alertas ante respuestas distintas de HTTP 200 o picos de códigos `429` / `500`.

### 2. Respaldo y Restauración de Cloud Firestore
Programar exportaciones periódicas hacia un bucket de Cloud Storage (`gs://<BUCKET_RESPALDOS_AQUAPLANTS>`):

```bash
# Exportación completa de colecciones productivas
gcloud firestore export gs://<BUCKET_RESPALDOS_AQUAPLANTS>/backups/$(date +%Y-%m-%d) \
  --project=aquaplants-24f92

# Restauración ante contingencia (sobre ambiente de recuperación o colección específica)
gcloud firestore import gs://<BUCKET_RESPALDOS_AQUAPLANTS>/backups/YYYY-MM-DD \
  --project=aquaplants-24f92
```

### 3. Rotación de Claves Maestras AES-256-GCM
1. Agregar la nueva clave al anillo en `server/.env` manteniendo la anterior para lectura:
   `CRYPTO_MASTER_KEYS_JSON={"v1":"<clave_anterior>","v2":"<nueva_clave_min_32_chars>"}`
2. Actualizar `CRYPTO_ACTIVE_KEY_VERSION=v2` y reiniciar el backend.
3. Ejecutar la rotación desde la vista **Auditoría** (perfil `Administrador`) o vía `POST /api/crypto/rotate`, lo cual re-cifra `ubicacion_cifrada` y `token_dispositivo_cifrado` en `instalaciones` y deja trazabilidad `ROTACION_CLAVE_MAESTRA` en `audit_logs`.
4. Una vez verificado `rotated == inspected` o sin registros `v1`, retirar `"v1"` del anillo.

### 4. Despliegue de Frontend y Reglas
```bash
firebase deploy --only firestore:rules,firestore:indexes,hosting --project aquaplants-24f92
```
