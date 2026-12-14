import crypto from 'node:crypto';

const MIN_HMAC_SECRET_LENGTH = 32;
const HEX_64_REGEX = /^[a-f0-9]{64}$/;

export interface TelemetryCanonicalPayload {
  id_sistema: string;
  id_dispositivo: string;
  id_sensor: string;
  tipo_variable: string;
  valor: number;
  unidad: string;
  timestamp: string;
  estado_conexion: string;
  alerta: boolean;
}

/**
 * Carga y valida el secreto HMAC exclusivo del servidor desde `TELEMETRY_HMAC_SECRET`.
 */
export function loadTelemetryHmacSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.TELEMETRY_HMAC_SECRET?.trim();
  if (!secret || secret.length < MIN_HMAC_SECRET_LENGTH) {
    throw new Error(
      `TELEMETRY_HMAC_SECRET debe estar configurado en el servidor con al menos ${MIN_HMAC_SECRET_LENGTH} caracteres.`,
    );
  }
  return secret;
}

/**
 * Serialización canónica determinista de una medición IoT para firma y verificación HMAC-SHA-256.
 */
export function serializeTelemetryCanonical(payload: TelemetryCanonicalPayload): string {
  return [
    payload.id_sistema,
    payload.id_dispositivo,
    payload.id_sensor,
    payload.tipo_variable,
    String(payload.valor),
    payload.unidad,
    payload.timestamp,
    payload.estado_conexion,
    String(payload.alerta),
  ].join('|');
}

/**
 * Calcula la firma HMAC-SHA-256 (64 caracteres hexadecimales en minúsculas) usando `TELEMETRY_HMAC_SECRET`.
 */
export function computeTelemetryHmac(payload: TelemetryCanonicalPayload, secret: string): string {
  const canonical = serializeTelemetryCanonical(payload);
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
}

/**
 * Verifica de forma resistente a ataques de temporización (`timingSafeEqual`)
 * que la firma almacenada corresponda al HMAC-SHA-256 del payload canónico.
 */
export function verifyTelemetryHmac(
  payload: TelemetryCanonicalPayload,
  providedHex: string,
  secret: string,
): boolean {
  if (typeof providedHex !== 'string' || !HEX_64_REGEX.test(providedHex)) {
    return false;
  }

  const expectedHex = computeTelemetryHmac(payload, secret);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(providedHex, 'hex');

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}
