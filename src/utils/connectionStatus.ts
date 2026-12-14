import type { EstadoConexion, TipoVariable } from '../types/domain';

export const DEFAULT_INACTIVITY_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutos
export const CLOCK_SYNC_INTERVAL_MS = 5 * 60 * 1000; // Recalibración cada 5 minutos
export const CONNECTION_REFRESH_INTERVAL_MS = 30 * 1000; // Recálculo en UI cada 30 segundos

export const INACTIVITY_THRESHOLDS_MS: Record<TipoVariable, number> = {
  caudal: 5 * 60 * 1000,
  nutrientes: 5 * 60 * 1000,
  consumo_hidrico: 5 * 60 * 1000,
  fotoperiodo: 10 * 60 * 1000,
  temperatura: 5 * 60 * 1000,
  humedad: 5 * 60 * 1000,
  nivel_reservorio: 5 * 60 * 1000,
};

export interface ConnectionInferenceOptions {
  nowMs?: number;
  thresholdMs?: number;
  serverOffsetMs?: number;
}

function getDefaultHealthApiUrl(): string {
  const configured =
    typeof import.meta !== 'undefined' &&
    typeof import.meta.env?.VITE_CRYPTO_API_URL === 'string'
      ? import.meta.env.VITE_CRYPTO_API_URL.trim()
      : '';
  return (configured || 'http://localhost:4000').replace(/\/+$/, '');
}

/**
 * Mide el desfase entre el reloj del navegador y `serverTime` en `/health`,
 * compensando la latencia de red con `RTT / 2`.
 * Si `/health` falla, retorna `0` (respaldo limpio al reloj local).
 */
export async function measureServerClockOffsetMs(
  fetchImpl: typeof fetch | undefined = globalThis.fetch,
  baseUrl: string = getDefaultHealthApiUrl(),
): Promise<number> {
  if (!fetchImpl) {
    return 0;
  }

  try {
    const t0 = Date.now();
    const response = await fetchImpl(`${baseUrl}/health`, { method: 'GET' });
    const t1 = Date.now();
    if (!response.ok) {
      return 0;
    }

    const data = (await response.json().catch(() => null)) as { serverTime?: unknown } | null;
    if (!data || typeof data.serverTime !== 'string') {
      return 0;
    }

    const serverMs = Date.parse(data.serverTime);
    if (Number.isNaN(serverMs)) {
      return 0;
    }

    const rtt = Math.max(0, t1 - t0);
    return Math.round(serverMs + rtt / 2 - t1);
  } catch {
    return 0;
  }
}

/**
 * Evalúa si una instalación está `'En línea'` o `'Desconectado'` comparando
 * `ultima_comunicacion` contra la hora calibrada del servidor.
 * Regla determinista de frontera: `elapsedMs >= thresholdMs` -> `'Desconectado'`.
 */
export function inferConnectionStatus(
  ultimaComunicacion: string | undefined | null,
  options?: ConnectionInferenceOptions,
): EstadoConexion {
  if (typeof ultimaComunicacion !== 'string' || ultimaComunicacion.trim().length === 0) {
    return 'Desconectado';
  }

  const lastMs = Date.parse(ultimaComunicacion);
  if (Number.isNaN(lastMs)) {
    return 'Desconectado';
  }

  const thresholdMs = options?.thresholdMs ?? DEFAULT_INACTIVITY_THRESHOLD_MS;
  const serverOffsetMs = options?.serverOffsetMs ?? 0;
  const effectiveNowMs = (options?.nowMs ?? Date.now()) + serverOffsetMs;
  const elapsedMs = effectiveNowMs - lastMs;

  return elapsedMs >= thresholdMs ? 'Desconectado' : 'En línea';
}
