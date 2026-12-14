import crypto from 'node:crypto';
import { promisify } from 'node:util';

const pbkdf2Async = promisify(crypto.pbkdf2);

export const PBKDF2_ITERATIONS = 210_000;
export const PBKDF2_DIGEST = 'sha256';
export const SALT_BYTES = 16;
export const AES_GCM_IV_BYTES = 12;
export const AES_GCM_TAG_BYTES = 16;
export const AES_256_KEY_BYTES = 32;
const MIN_MASTER_KEY_LENGTH = 32;
const VERSION_PATTERN = /^v[1-9]\d*$/;

export interface KeyRing {
  activeVersion: string;
  keys: Record<string, string>;
}

export interface DecryptResult {
  plainText: string;
  keyVersion: string;
  needsRotation: boolean;
}

/**
 * Carga y valida el anillo de claves maestras desde variables de entorno exclusivas del servidor.
 * Soporta `CRYPTO_MASTER_KEYS_JSON` (mapa `{ "v1": "...", "v2": "..." }`) y `CRYPTO_ACTIVE_KEY_VERSION`.
 */
export function loadKeyRingFromEnv(env: NodeJS.ProcessEnv = process.env): KeyRing {
  const activeVersion = (env.CRYPTO_ACTIVE_KEY_VERSION ?? 'v1').trim();
  if (!VERSION_PATTERN.test(activeVersion)) {
    throw new Error(
      `CRYPTO_ACTIVE_KEY_VERSION inválido ("${activeVersion}"). Debe seguir el formato v1, v2, ...`,
    );
  }

  const keys: Record<string, string> = {};
  const rawJson = env.CRYPTO_MASTER_KEYS_JSON?.trim();

  if (rawJson) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new Error('CRYPTO_MASTER_KEYS_JSON no es un JSON válido.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('CRYPTO_MASTER_KEYS_JSON debe ser un objeto {"v1": "..."}.');
    }
    for (const [version, secret] of Object.entries(parsed)) {
      if (typeof secret === 'string' && secret.trim().length > 0) {
        keys[version.trim()] = secret;
      }
    }
  }

  // Soporte adicional para variables individuales CRYPTO_MASTER_KEY_V1, CRYPTO_MASTER_KEY_V2, etc.
  for (const [envKey, envValue] of Object.entries(env)) {
    const match = /^CRYPTO_MASTER_KEY_V([1-9]\d*)$/.exec(envKey);
    if (match && typeof envValue === 'string' && envValue.trim().length > 0) {
      keys[`v${match[1]}`] = envValue;
    }
  }

  for (const [version, secret] of Object.entries(keys)) {
    if (!VERSION_PATTERN.test(version)) {
      throw new Error(`Versión de clave inválida en el anillo: "${version}".`);
    }
    if (secret.length < MIN_MASTER_KEY_LENGTH) {
      throw new Error(
        `La clave maestra "${version}" debe tener al menos ${MIN_MASTER_KEY_LENGTH} caracteres.`,
      );
    }
  }

  if (!keys[activeVersion]) {
    throw new Error(
      `La versión activa "${activeVersion}" no existe en CRYPTO_MASTER_KEYS_JSON ni en CRYPTO_MASTER_KEY_${activeVersion.toUpperCase()}.`,
    );
  }

  return { activeVersion, keys };
}

async function deriveAes256Key(masterSecret: string, salt: Buffer): Promise<Buffer> {
  return pbkdf2Async(masterSecret, salt, PBKDF2_ITERATIONS, AES_256_KEY_BYTES, PBKDF2_DIGEST);
}

/**
 * Cifra un texto plano con AES-256-GCM usando la clave activa del servidor,
 * sal aleatoria de 16 bytes por registro y PBKDF2-HMAC-SHA256 (210,000 iteraciones).
 * Formato de salida: `v<N>:<base64(salt)>:<base64(iv)>:<base64(ciphertext+tag)>`
 */
export async function encryptWithKeyRing(plainText: string, keyRing: KeyRing): Promise<string> {
  const masterSecret = keyRing.keys[keyRing.activeVersion];
  if (!masterSecret) {
    throw new Error(`Clave maestra activa "${keyRing.activeVersion}" no disponible.`);
  }

  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(AES_GCM_IV_BYTES);
  const derivedKey = await deriveAes256Key(masterSecret, salt);

  const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const cipherWithTag = Buffer.concat([encrypted, authTag]);

  return [
    keyRing.activeVersion,
    salt.toString('base64'),
    iv.toString('base64'),
    cipherWithTag.toString('base64'),
  ].join(':');
}

/**
 * Descifra un payload versionado `v<N>:<base64(salt)>:<base64(iv)>:<base64(ciphertext+tag)>`.
 * Permite descifrar registros antiguos mientras la versión exista en el anillo de claves.
 */
export async function decryptWithKeyRing(
  cipherPayload: string,
  keyRing: KeyRing,
): Promise<DecryptResult> {
  if (typeof cipherPayload !== 'string') {
    throw new Error('Payload cifrado inválido.');
  }

  const parts = cipherPayload.split(':');
  if (parts.length !== 4) {
    throw new Error('Formato de payload cifrado no soportado (se esperaba vN:salt:iv:cipher).');
  }

  const [keyVersion, saltB64, ivB64, cipherWithTagB64] = parts;
  if (!VERSION_PATTERN.test(keyVersion)) {
    throw new Error(`Versión de clave inválida en payload: "${keyVersion}".`);
  }

  const masterSecret = keyRing.keys[keyVersion];
  if (!masterSecret) {
    throw new Error(`La clave para la versión "${keyVersion}" no está cargada en el servidor.`);
  }

  const salt = Buffer.from(saltB64, 'base64');
  const iv = Buffer.from(ivB64, 'base64');
  const cipherWithTag = Buffer.from(cipherWithTagB64, 'base64');

  if (salt.length !== SALT_BYTES || iv.length !== AES_GCM_IV_BYTES) {
    throw new Error('Longitud de salt o IV inválida.');
  }
  if (cipherWithTag.length <= AES_GCM_TAG_BYTES) {
    throw new Error('Payload cifrado truncado o corrupto.');
  }

  const ciphertext = cipherWithTag.subarray(0, cipherWithTag.length - AES_GCM_TAG_BYTES);
  const authTag = cipherWithTag.subarray(cipherWithTag.length - AES_GCM_TAG_BYTES);

  const derivedKey = await deriveAes256Key(masterSecret, salt);
  const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey, iv);
  decipher.setAuthTag(authTag);

  const plainBuffer = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return {
    plainText: plainBuffer.toString('utf8'),
    keyVersion,
    needsRotation: keyVersion !== keyRing.activeVersion,
  };
}
