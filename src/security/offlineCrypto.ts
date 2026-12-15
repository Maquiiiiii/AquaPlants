const DB_NAME = 'aquaplants-offline-keystore';
const DB_VERSION = 1;
const STORE_NAME = 'keys';
const OFFLINE_KEY_ID = 'offline-queue-aes-gcm-v1';
const OFFLINE_PAYLOAD_PREFIX = 'local-v1';
const AES_GCM_IV_BYTES = 12;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

let cachedOfflineKeyPromise: Promise<CryptoKey> | null = null;

function getSubtleCrypto(): SubtleCrypto {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.subtle) {
    throw new Error('Web Crypto API (crypto.subtle) no está disponible para la cola offline.');
  }
  return cryptoApi.subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new Error('Formato Base64 inválido en payload offline.');
  }
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function openKeystoreDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof globalThis.indexedDB === 'undefined') {
      reject(new Error('IndexedDB no está disponible en este navegador.'));
      return;
    }

    const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('No se pudo abrir IndexedDB para claves offline.'));
  });
}

function readStoredKey(db: IDBDatabase): Promise<CryptoKey | null> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(OFFLINE_KEY_ID);
    req.onsuccess = () => {
      const val: unknown = req.result;
      resolve(val instanceof CryptoKey ? val : null);
    };
    req.onerror = () => reject(req.error ?? new Error('Error leyendo clave offline en IndexedDB.'));
  });
}

function writeStoredKey(db: IDBDatabase, key: CryptoKey): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(key, OFFLINE_KEY_ID);
    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error ?? new Error('Error guardando clave offline en IndexedDB.'));
  });
}

/**
 * Obtiene o genera una CryptoKey AES-256-GCM no exportable persistida en IndexedDB.
 * Sobrevive a reinicios del navegador sin exponer material de clave ni depender del servidor.
 */
async function getOrCreateOfflineKey(): Promise<CryptoKey> {
  if (cachedOfflineKeyPromise) {
    return cachedOfflineKeyPromise;
  }

  cachedOfflineKeyPromise = (async () => {
    const subtle = getSubtleCrypto();
    const db = await openKeystoreDb();
    try {
      const existing = await readStoredKey(db);
      if (existing) {
        return existing;
      }

      const generated = await subtle.generateKey(
        { name: 'AES-GCM', length: 256 },
        false, // No exportable: ni JS ni DevTools pueden extraer los bytes de la clave
        ['encrypt', 'decrypt'],
      );
      await writeStoredKey(db, generated);
      return generated;
    } finally {
      db.close();
    }
  })();

  try {
    return await cachedOfflineKeyPromise;
  } catch (error) {
    cachedOfflineKeyPromise = null;
    throw error;
  }
}

/**
 * Cifra un payload JSON de la cola offline usando la CryptoKey persistida en IndexedDB.
 * Formato: `local-v1:<base64(iv)>:<base64(ciphertext)>`
 */
export async function encryptOfflinePayload(plainText: string): Promise<string> {
  const subtle = getSubtleCrypto();
  const key = await getOrCreateOfflineKey();
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(AES_GCM_IV_BYTES)));

  const cipherBuffer = await subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    textEncoder.encode(plainText),
  );

  return `${OFFLINE_PAYLOAD_PREFIX}:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(cipherBuffer))}`;
}

/**
 * Descifra un payload de la cola offline almacenado en localStorage usando la CryptoKey de IndexedDB.
 */
export async function decryptOfflinePayload(cipherPayload: string): Promise<string> {
  if (typeof cipherPayload !== 'string') {
    throw new Error('Payload offline inválido.');
  }

  const parts = cipherPayload.split(':');
  if (parts.length !== 3 || parts[0] !== OFFLINE_PAYLOAD_PREFIX || !parts[1] || !parts[2]) {
    throw new Error('Formato de payload offline no reconocido.');
  }

  const iv = base64ToBytes(parts[1]);
  if (iv.length !== AES_GCM_IV_BYTES) {
    throw new Error('IV offline inválido.');
  }

  const cipherBytes = base64ToBytes(parts[2]);
  if (cipherBytes.length === 0) {
    throw new Error('Ciphertext offline vacío.');
  }

  const subtle = getSubtleCrypto();
  const key = await getOrCreateOfflineKey();
  const plainBuffer = await subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
  return textDecoder.decode(plainBuffer);
}
