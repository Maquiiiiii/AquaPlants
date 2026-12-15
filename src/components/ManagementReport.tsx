import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  Printer,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { logAuditEvent, subscribeAuditLogs } from '../security/auditService';
import { verifyTelemetrySignatures } from '../security/cryptoService';
import {
  subscribeCultivos,
  subscribeInstalaciones,
  subscribeSensores,
} from '../services/crudService';
import {
  subscribeAlertas,
  subscribeMediciones,
} from '../services/iotService';
import type { AuditLogEntry, UserProfile } from '../types/auth';
import {
  UNIDAD_POR_VARIABLE,
  type Alerta,
  type Cultivo,
  type Instalacion,
  type Medicion,
  type Sensor,
  type TipoVariable,
} from '../types/domain';
import {
  calculateMttrByRootCause,
  calculateMttrStats,
  computeRootCauseDistribution,
  computeSystemComplianceRows,
  getPeriodBounds,
  type AnalyticsPeriod,
} from '../utils/analytics';
import { downloadCsv } from '../utils/csvExport';
import {
  CLOCK_SYNC_INTERVAL_MS,
  CONNECTION_REFRESH_INTERVAL_MS,
  inferConnectionStatus,
  measureServerClockOffsetMs,
} from '../utils/connectionStatus';
import { formatVariableLabel } from '../utils/formatters';
import {
  buildExecutiveSummaryLines,
  computeCropTrafficLight,
  computeDataReliability,
  computeHistoricalVpdSummary,
  computePeriodDeltas,
  computeRobustVariableStats,
  getPreviousPeriodBounds,
} from '../utils/reportAnalytics';
import {
  computeCropProgress,
  computeHarvestCountdown,
  computeHarvestEstimate,
  findCropByName,
} from '../data/cropCatalog';
import CustomSelect from './CustomSelect';
import ReportExecutiveSummary, { type ResolutionRateKpi } from './ReportExecutiveSummary';

interface ManagementReportProps {
  profile: UserProfile | null;
  userUid: string;
  userEmail: string;
}

const ACTION_LABELS: Record<string, string> = {
  REGISTRO_USUARIO: 'Registro de usuario',
  LOGIN_EXITOSO: 'Inicio de sesión',
  LOGOUT: 'Cierre de sesión',
  CREAR_INSTALACION: 'Creación de instalación',
  ACTUALIZAR_INSTALACION: 'Actualización de instalación',
  ELIMINAR_INSTALACION: 'Eliminación de instalación',
  CREAR_CULTIVO: 'Registro de cultivo',
  ACTUALIZAR_CULTIVO: 'Actualización de cultivo',
  ELIMINAR_CULTIVO: 'Eliminación de cultivo',
  CREAR_SENSOR: 'Alta de sensor',
  ACTUALIZAR_SENSOR: 'Actualización de sensor',
  ELIMINAR_SENSOR: 'Baja de sensor',
  SINCRONIZACION_OFFLINE: 'Sincronización sin conexión',
  PRUEBA_ESTRES_IOT: 'Prueba de carga operativa',
  RESOLVER_ALERTA: 'Resolución de alerta',
  REABRIR_ALERTA: 'Reapertura de alerta',
  CARGAR_DATOS_SEMILLA: 'Carga de datos iniciales',
  GENERAR_INFORME_GESTION: 'Emisión de informe',
};

const MONTH_NAMES_ES = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
] as const;

function formatUnit(raw: string): string {
  if (raw === 'Lmin') return 'L/min';
  if (raw === 'horas') return 'h';
  return raw;
}

function formatEditorialDateTime(timestamp: string | Date): string {
  const parsedDate = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (Number.isNaN(parsedDate.getTime())) return String(timestamp);
  const day = String(parsedDate.getDate()).padStart(2, '0');
  const month = MONTH_NAMES_ES[parsedDate.getMonth()];
  const time = parsedDate.toLocaleTimeString('es-CL', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${day} ${month} · ${time}`;
}

function getAgronomicRecommendation(alerta: Alerta): string {
  const varKey = alerta.tipo_variable.trim().toLowerCase();
  const isBelowMin = alerta.umbral_superado.toLowerCase().includes('mín');

  if (varKey === 'caudal') {
    return isBelowMin
      ? 'Riego insuficiente: revisar bomba, filtros o boquillas obstruidas para evitar estrés hídrico en las plantas.'
      : 'Caudal excesivo: verificar válvula reguladora o posibles fugas en línea.';
  }
  if (varKey === 'consumo_hidrico') {
    return 'Variación en consumo de agua: revisar nivel del estanque y demanda hídrica de los cultivos.';
  }
  if (varKey === 'nutrientes') {
    return 'Concentración de nutrientes fuera de rango: calibrar solución nutritiva (ppm) para proteger el desarrollo radicular.';
  }
  if (varKey === 'fotoperiodo') {
    return 'Ciclo de iluminación alterado: revisar temporizadores de luz para mantener el fotoperíodo óptimo.';
  }
  if (varKey === 'temperatura') {
    return 'Temperatura fuera de rango: ajustar ventilación o climatización del invernadero.';
  }
  if (varKey === 'humedad') {
    return 'Humedad ambiental (AHT10) fuera de rango: revisar ventilación, nebulización o deshumidificadores para prevenir hongos o estrés hídrico.';
  }
  if (varKey === 'nivel_reservorio') {
    return isBelowMin || alerta.valor_registrado <= 5
      ? 'Nivel crítico de reservorio (HC-SR04): rellenar estanque de inmediato para evitar cavitación y daño en la bomba.'
      : 'Nivel de reservorio elevado: revisar válvula de llenado o flotador para evitar rebalse.';
  }
  return 'Revisar el estado operativo del sensor y las condiciones del invernadero.';
}

export default function ManagementReport({
  profile,
  userUid,
  userEmail,
}: ManagementReportProps) {
  const [instalaciones, setInstalaciones] = useState<Instalacion[]>([]);
  const [cultivos, setCultivos] = useState<Cultivo[]>([]);
  const [sensores, setSensores] = useState<Sensor[]>([]);
  const [mediciones, setMediciones] = useState<Medicion[]>([]);
  const [alertas, setAlertas] = useState<Alerta[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [verifiedCount, setVerifiedCount] = useState<number>(0);
  const [reportGeneratedAt, setReportGeneratedAt] = useState<Date>(() => new Date());
  const [refreshing, setRefreshing] = useState(false);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [clockTickMs, setClockTickMs] = useState(() => Date.now());
  const [filterSistema, setFilterSistema] = useState<string>('Todas');
  const [analyticsPeriod, setAnalyticsPeriod] = useState<AnalyticsPeriod>('7d');
  const [customStartDate, setCustomStartDate] = useState(() => {
    const d = new Date(Date.now() - 7 * 86_400_000);
    return d.toISOString().slice(0, 10);
  });
  const [customEndDate, setCustomEndDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );

  useEffect(() => {
    if (!profile) return;
    const unsubInst = subscribeInstalaciones(setInstalaciones, setStreamError, profile);
    const unsubCult = subscribeCultivos(setCultivos, setStreamError, profile);
    const unsubSen = subscribeSensores(setSensores, setStreamError, profile);
    const unsubMed = subscribeMediciones(500, setMediciones, setStreamError, profile);
    const unsubAle = subscribeAlertas(200, setAlertas, setStreamError, profile);
    const unsubLog =
      profile.rol === 'Administrador'
        ? subscribeAuditLogs(300, setAuditLogs, setStreamError)
        : (() => {
            setAuditLogs([]);
            return () => {};
          })();

    return () => {
      unsubInst();
      unsubCult();
      unsubSen();
      unsubMed();
      unsubAle();
      unsubLog();
    };
  }, [profile]);

  useEffect(() => {
    let cancelled = false;
    const syncClock = () => {
      void measureServerClockOffsetMs().then((offset) => {
        if (!cancelled) setServerOffsetMs(offset);
      });
    };
    syncClock();
    const syncTimer = window.setInterval(syncClock, CLOCK_SYNC_INTERVAL_MS);
    const tickTimer = window.setInterval(() => {
      setClockTickMs(Date.now());
    }, CONNECTION_REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(syncTimer);
      window.clearInterval(tickTimer);
    };
  }, []);

  const { periodBounds, periodError } = useMemo(() => {
    try {
      const bounds = getPeriodBounds(
        analyticsPeriod,
        customStartDate,
        customEndDate,
        clockTickMs + serverOffsetMs,
      );
      return { periodBounds: bounds, periodError: null as string | null };
    } catch (err) {
      return {
        periodBounds: null,
        periodError: err instanceof Error ? err.message : 'Rango de fechas inválido.',
      };
    }
  }, [analyticsPeriod, customStartDate, customEndDate, clockTickMs, serverOffsetMs]);

  const filteredInstalaciones = useMemo(
    () =>
      filterSistema === 'Todas'
        ? instalaciones
        : instalaciones.filter((i) => i.id_sistema === filterSistema),
    [instalaciones, filterSistema],
  );

  const filteredCultivos = useMemo(
    () =>
      filterSistema === 'Todas'
        ? cultivos
        : cultivos.filter((c) => c.id_sistema === filterSistema),
    [cultivos, filterSistema],
  );

  const filteredSensores = useMemo(
    () =>
      filterSistema === 'Todas'
        ? sensores
        : sensores.filter((s) => s.id_sistema === filterSistema),
    [sensores, filterSistema],
  );

  const filteredMediciones = useMemo(() => {
    if (!periodBounds) return [] as Medicion[];
    return mediciones.filter((m) => {
      if (filterSistema !== 'Todas' && m.id_sistema !== filterSistema) return false;
      const ts = Date.parse(m.timestamp);
      return !Number.isNaN(ts) && ts >= periodBounds.startMs && ts <= periodBounds.endMs;
    });
  }, [mediciones, filterSistema, periodBounds]);

  const filteredAlertas = useMemo(() => {
    if (!periodBounds) return [] as Alerta[];
    return alertas.filter((a) => {
      if (filterSistema !== 'Todas' && a.id_sistema !== filterSistema) return false;
      const ts = Date.parse(a.timestamp);
      return !Number.isNaN(ts) && ts >= periodBounds.startMs && ts <= periodBounds.endMs;
    });
  }, [alertas, filterSistema, periodBounds]);

  const previousPeriodBounds = useMemo(
    () => (periodBounds ? getPreviousPeriodBounds(periodBounds) : null),
    [periodBounds],
  );

  const previousMediciones = useMemo(() => {
    if (!previousPeriodBounds) return [] as Medicion[];
    return mediciones.filter((m) => {
      if (filterSistema !== 'Todas' && m.id_sistema !== filterSistema) return false;
      const ts = Date.parse(m.timestamp);
      return (
        !Number.isNaN(ts) &&
        ts >= previousPeriodBounds.startMs &&
        ts < previousPeriodBounds.endMs
      );
    });
  }, [mediciones, filterSistema, previousPeriodBounds]);

  const previousAlertas = useMemo(() => {
    if (!previousPeriodBounds) return [] as Alerta[];
    return alertas.filter((a) => {
      if (filterSistema !== 'Todas' && a.id_sistema !== filterSistema) return false;
      const ts = Date.parse(a.timestamp);
      return (
        !Number.isNaN(ts) &&
        ts >= previousPeriodBounds.startMs &&
        ts < previousPeriodBounds.endMs
      );
    });
  }, [alertas, filterSistema, previousPeriodBounds]);

  const historicalVpdSummary = useMemo(
    () =>
      computeHistoricalVpdSummary(
        filteredMediciones,
        filteredSensores,
        filteredCultivos,
      ),
    [filteredMediciones, filteredSensores, filteredCultivos],
  );

  const periodDeltas = useMemo(
    () =>
      computePeriodDeltas({
        currentMediciones: filteredMediciones,
        previousMediciones,
        currentAlertas: filteredAlertas,
        previousAlertas,
        sensores: filteredSensores,
      }),
    [
      filteredMediciones,
      previousMediciones,
      filteredAlertas,
      previousAlertas,
      filteredSensores,
    ],
  );

  const cropTrafficLight = useMemo(
    () =>
      computeCropTrafficLight({
        cultivos: filteredCultivos,
        instalaciones: filteredInstalaciones,
        sensores: filteredSensores,
        mediciones: filteredMediciones,
        alertas: filteredAlertas,
        vpdSummary: historicalVpdSummary,
        nowMs: clockTickMs + serverOffsetMs,
      }),
    [
      filteredCultivos,
      filteredInstalaciones,
      filteredSensores,
      filteredMediciones,
      filteredAlertas,
      historicalVpdSummary,
      clockTickMs,
      serverOffsetMs,
    ],
  );

  const dataReliability = useMemo(
    () => computeDataReliability(filteredMediciones, filteredInstalaciones),
    [filteredMediciones, filteredInstalaciones],
  );

  const executiveSummaryLines = useMemo(
    () =>
      buildExecutiveSummaryLines({
        deltas: periodDeltas,
        trafficLight: cropTrafficLight,
        reliability: dataReliability,
      }),
    [periodDeltas, cropTrafficLight, dataReliability],
  );

  const complianceRows = useMemo(
    () =>
      computeSystemComplianceRows(
        filteredInstalaciones,
        filteredSensores,
        filteredMediciones,
      ),
    [filteredInstalaciones, filteredSensores, filteredMediciones],
  );

  const mttrStats = useMemo(() => calculateMttrStats(filteredAlertas), [filteredAlertas]);
  const mttrByRootCause = useMemo(
    () => calculateMttrByRootCause(filteredAlertas),
    [filteredAlertas],
  );
  const rootCauseData = useMemo(
    () => computeRootCauseDistribution(filteredAlertas),
    [filteredAlertas],
  );
  const resolvedAlertsTrace = useMemo(
    () => filteredAlertas.filter((a) => a.estado === 'Resuelta'),
    [filteredAlertas],
  );
  const alertHealthSummary = useMemo(() => {
    const criticas = filteredAlertas.filter((a) => a.nivel === 'Crítica').length;
    const advertencias = filteredAlertas.filter((a) => a.nivel === 'Advertencia').length;
    const activas = filteredAlertas.filter((a) => a.estado === 'Activa').length;
    const resueltas = filteredAlertas.filter((a) => a.estado === 'Resuelta').length;
    return { criticas, advertencias, activas, resueltas };
  }, [filteredAlertas]);

  useEffect(() => {
    let cancelled = false;
    async function verifyAll() {
      if (filteredMediciones.length === 0) {
        if (!cancelled) setVerifiedCount(0);
        return;
      }
      if (profile?.rol !== 'Administrador') {
        if (!cancelled) {
          setVerifiedCount(
            filteredMediciones.filter((m) => /^[a-f0-9]{64}$/.test(m.hash_integridad)).length,
          );
        }
        return;
      }
      try {
        const ids = filteredMediciones.slice(0, 200).map((m) => m.id);
        const results = await verifyTelemetrySignatures(ids);
        if (!cancelled) {
          setVerifiedCount(Object.values(results).filter(Boolean).length);
        }
      } catch {
        if (!cancelled) {
          setVerifiedCount(0);
        }
      }
    }
    void verifyAll();
    return () => {
      cancelled = true;
    };
  }, [filteredMediciones, profile?.rol]);

  const variableStats = useMemo(
    () => computeRobustVariableStats(filteredMediciones, filteredSensores),
    [filteredMediciones, filteredSensores],
  );

  const alertSummary = useMemo(() => {
    const total = filteredAlertas.length;
    const activas = filteredAlertas.filter((a) => a.estado === 'Activa').length;
    const resueltas = filteredAlertas.filter((a) => a.estado === 'Resuelta').length;
    const tasaResolucion = total > 0 ? Math.round((resueltas / total) * 100) : 100;
    return { total, activas, resueltas, tasaResolucion };
  }, [filteredAlertas]);

  const resolutionKpi: ResolutionRateKpi = useMemo(() => {
    const currentTotal = filteredAlertas.length;
    const currentResolved = filteredAlertas.filter((a) => a.estado === 'Resuelta').length;
    const currentRate =
      currentTotal > 0 ? Math.round((currentResolved / currentTotal) * 100) : null;

    const previousTotal = previousAlertas.length;
    const previousResolved = previousAlertas.filter((a) => a.estado === 'Resuelta').length;
    const previousRate =
      previousTotal > 0 ? Math.round((previousResolved / previousTotal) * 100) : null;

    const deltaPp =
      currentRate !== null && previousRate !== null ? currentRate - previousRate : null;

    return {
      currentRate,
      currentResolved,
      currentTotal,
      previousRate,
      previousTotal,
      deltaPp,
    };
  }, [filteredAlertas, previousAlertas]);

  const planVsRealRows = useMemo(() => {
    const complianceBySystem = new Map(complianceRows.map((r) => [r.id_sistema, r]));
    const instNameBySystem = new Map(
      filteredInstalaciones.map((i) => [i.id_sistema, i.nombre]),
    );
    const nowMs = clockTickMs + serverOffsetMs;

    return filteredCultivos
      .filter((c) => c.estado !== 'Inactivo')
      .map((cult) => {
        const matchedCrop = findCropByName(cult.nombre_planta);
        const progress = computeCropProgress(
          cult.nombre_planta,
          cult.fecha_siembra,
          cult.estado,
          nowMs,
          cult.diasCiclo,
        );
        const countdown = computeHarvestCountdown(
          cult.nombre_planta,
          cult.fecha_siembra,
          cult.estado,
          nowMs,
          cult.diasCiclo,
        );
        const harvestWindow = matchedCrop
          ? computeHarvestEstimate(matchedCrop, cult.fecha_siembra)
          : null;
        let customHarvestLabel: string | null = null;
        if (cult.diasCiclo && cult.diasCiclo > 0) {
          const parsedStart = Date.parse(`${cult.fecha_siembra}T00:00:00.000Z`);
          if (!Number.isNaN(parsedStart)) {
            const estDate = new Intl.DateTimeFormat('es-CL', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
              timeZone: 'UTC',
            }).format(new Date(parsedStart + Math.round(cult.diasCiclo) * 86_400_000));
            customHarvestLabel = `${estDate} (${Math.round(cult.diasCiclo)} d)`;
          }
        }
        const sysCompliance = complianceBySystem.get(cult.id_sistema);

        const hasWaterSensor = filteredSensores.some(
          (s) => s.id_sistema === cult.id_sistema && s.tipo_variable === 'consumo_hidrico',
        );
        const waterReadings = filteredMediciones.filter(
          (m) => m.id_sistema === cult.id_sistema && m.tipo_variable === 'consumo_hidrico',
        );
        const waterTotalL =
          waterReadings.length > 0
            ? Number(waterReadings.reduce((acc, m) => acc + m.valor, 0).toFixed(1))
            : null;

        let waterStatusLabel = 'Sin sensor';
        if (hasWaterSensor) {
          waterStatusLabel =
            waterTotalL !== null ? `${waterTotalL} L` : 'Sin lecturas';
        }

        return {
          id: cult.id,
          id_cultivo: cult.id_cultivo,
          nombre_planta: cult.nombre_planta,
          estado: cult.estado,
          fecha_siembra: cult.fecha_siembra,
          instalacionLabel: cult.id_sistema
            ? `${instNameBySystem.get(cult.id_sistema) ?? cult.id_sistema} (${cult.id_sistema})`
            : 'Sin instalación',
          progressLabel: progress ? progress.label : 'Especie personalizada',
          isNearHarvest: progress?.isNearHarvest ?? false,
          countdownLabel: countdown.label,
          countdownStatus: countdown.status,
          harvestLabel:
            customHarvestLabel ??
            (harvestWindow
              ? `${harvestWindow.minDateLabel} – ${harvestWindow.maxDateLabel}`
              : 'Especie personalizada'),
          compliancePct: sysCompliance?.compliancePct ?? null,
          waterStatusLabel,
          hasWaterValue: hasWaterSensor && waterTotalL !== null,
        };
      });
  }, [
    filteredCultivos,
    filteredInstalaciones,
    filteredSensores,
    filteredMediciones,
    complianceRows,
    clockTickMs,
    serverOffsetMs,
  ]);

  const integrityRate = useMemo(() => {
    if (filteredMediciones.length === 0) return 100;
    return Math.round((verifiedCount / filteredMediciones.length) * 100);
  }, [filteredMediciones.length, verifiedCount]);

  const actionBreakdown = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const log of auditLogs) {
      counts[log.accion] = (counts[log.accion] ?? 0) + 1;
    }
    return Object.entries(counts)
      .map(([accion, count]) => ({
        accion,
        label: ACTION_LABELS[accion] ?? formatVariableLabel(accion),
        count,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [auditLogs]);

  async function handleRefreshCut() {
    setRefreshing(true);
    setReportGeneratedAt(new Date());
    try {
      await logAuditEvent({
        uid: userUid,
        email: profile?.email ?? userEmail,
        rol: profile?.rol ?? 'Encargado de cultivo',
        accion: 'GENERAR_INFORME_GESTION',
        detalle: `Corte ejecutivo actualizado (${filteredInstalaciones.length} instalaciones, ${filteredMediciones.length} lecturas)`,
      });
    } finally {
      setRefreshing(false);
    }
  }

  function handleExportMedicionesCsv() {
    if (periodError || filteredMediciones.length === 0) return;
    const todayStr = new Date().toISOString().slice(0, 10);
    const headers = [
      'Fecha y hora',
      'Código instalación',
      'Sensor',
      'Variable',
      'Valor',
      'Unidad',
      'Estado conexión',
      'Fuera de rango',
    ];
    const rows = filteredMediciones.map((m) => [
      m.timestamp,
      m.id_sistema,
      m.id_sensor,
      formatVariableLabel(m.tipo_variable),
      m.valor,
      formatUnit(m.unidad),
      m.estado_conexion,
      m.alerta ? 'Sí' : 'No',
    ]);
    downloadCsv(`aquaplants-mediciones-${todayStr}.csv`, headers, rows);
  }

  function handleExportAlertasCsv() {
    if (periodError || filteredAlertas.length === 0) return;
    const todayStr = new Date().toISOString().slice(0, 10);
    const headers = [
      'Fecha alerta',
      'Código instalación',
      'Sensor',
      'Variable',
      'Criticidad',
      'Estado',
      'Valor registrado',
      'Umbral superado',
      'Causa raíz',
      'Responsable',
      'Fecha cierre',
      'Acción correctiva',
    ];
    const rows = filteredAlertas.map((a) => [
      a.timestamp,
      a.id_sistema,
      a.id_sensor,
      formatVariableLabel(a.tipo_variable),
      a.nivel,
      a.estado,
      a.valor_registrado,
      a.umbral_superado,
      a.causa_raiz ?? '',
      a.resuelta_por ?? '',
      a.resuelta_en ?? '',
      a.accion_correctiva ?? '',
    ]);
    downloadCsv(`aquaplants-alertas-${todayStr}.csv`, headers, rows);
  }

  function handlePrint() {
    window.print();
  }

  const operationStable = alertSummary.activas === 0;

  return (
    <section className="view-stagger print-only-container space-y-6 print:mb-0 print:px-[14mm] print:py-[12mm]">
      {/* Encabezado editorial exclusivo para impresión / PDF */}
      <div className="mb-6 hidden flex-col items-center text-center print:flex">
        <p className="text-lg font-bold tracking-tight text-[#1B432C]">AquaPlants · AquaBrain</p>
        <p className="mt-0.5 text-xs font-medium tracking-wide text-slate-500">
          Monitoreo y Gestión Agrícola
        </p>
      </div>

      {/* Encabezado ejecutivo y acciones */}
      <div className="print-break-inside-avoid flex flex-col justify-between gap-4 rounded-3xl border-0 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)] sm:flex-row sm:items-center">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[#E2EFE6] text-[#1B432C]">
              <FileText className="h-4 w-4" />
            </div>
            <h2 className="text-xl font-bold tracking-tight text-slate-900">
              Informe de Gestión Operativa
            </h2>
            <span
              className={`rounded-full px-3 py-0.5 text-xs font-semibold ${
                operationStable
                  ? 'bg-[#E2EFE6] text-[#1B432C]'
                  : 'bg-[#F3E5D8] text-[#5C3419]'
              }`}
            >
              {operationStable ? 'Operación estable' : 'Requiere atención'}
            </span>
          </div>
          <p className="text-xs text-slate-500 tabular-nums">
            Emitido el {formatEditorialDateTime(reportGeneratedAt)} · Responsable:{' '}
            <span className="font-medium text-slate-700">{profile?.email ?? userEmail}</span> ·{' '}
            <span className="rounded-full bg-[#F4F6F5] px-2 py-0.5 font-medium text-slate-600">
              {profile?.rol ?? 'Encargado de cultivo'}
            </span>
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefreshCut()}
            className="inline-flex items-center gap-2 rounded-full border-0 bg-[#E2EFE6] px-4 py-2 text-xs font-semibold text-[#1B432C] transition-colors hover:bg-[#D2E6D8] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Actualizar corte
          </button>
          <button
            type="button"
            disabled={Boolean(periodError) || filteredMediciones.length === 0}
            onClick={handleExportMedicionesCsv}
            className="print:hidden inline-flex items-center gap-2 rounded-full border-0 bg-[#F4F6F5] px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-[#E2EFE6] hover:text-[#1B432C] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar Mediciones (CSV)
          </button>
          <button
            type="button"
            disabled={Boolean(periodError) || filteredAlertas.length === 0}
            onClick={handleExportAlertasCsv}
            className="print:hidden inline-flex items-center gap-2 rounded-full border-0 bg-[#F4F6F5] px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-[#E2EFE6] hover:text-[#1B432C] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar Alertas (CSV)
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-2 rounded-full border-0 bg-[#00753A] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#00612F]"
          >
            <Printer className="h-3.5 w-3.5" />
            Exportar / Imprimir PDF
          </button>
        </div>
      </div>

      {/* Filtros unificados (CustomSelect) */}
      <div className="no-print print:hidden space-y-3 rounded-3xl border-0 bg-white p-5 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label
              htmlFor="report-filter-sistema"
              className="mb-1.5 block text-[11px] font-semibold tracking-wider text-slate-500 uppercase"
            >
              Instalación
            </label>
            <CustomSelect
              id="report-filter-sistema"
              value={filterSistema}
              onChange={setFilterSistema}
              options={[
                { value: 'Todas', label: 'Todas las instalaciones' },
                ...instalaciones.map((inst) => ({
                  value: inst.id_sistema,
                  code: inst.id_sistema,
                  label: inst.nombre,
                })),
              ]}
            />
          </div>

          <div>
            <label
              htmlFor="report-filter-periodo"
              className="mb-1.5 block text-[11px] font-semibold tracking-wider text-slate-500 uppercase"
            >
              Período
            </label>
            <CustomSelect
              id="report-filter-periodo"
              value={analyticsPeriod}
              onChange={(val) => setAnalyticsPeriod(val as AnalyticsPeriod)}
              options={[
                { value: '24h', label: 'Últimas 24 horas' },
                { value: '7d', label: 'Últimos 7 días' },
                { value: '30d', label: 'Últimos 30 días' },
                { value: 'custom', label: 'Personalizado (máx. 90 días)' },
              ]}
            />
          </div>

          {analyticsPeriod === 'custom' && (
            <>
              <div>
                <label
                  htmlFor="report-custom-start"
                  className="mb-1.5 block text-[11px] font-semibold tracking-wider text-slate-500 uppercase"
                >
                  Fecha inicio
                </label>
                <input
                  id="report-custom-start"
                  type="date"
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-[#F4F6F5] px-3 py-2 text-sm text-slate-800 focus:border-[#00753A] focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="report-custom-end"
                  className="mb-1.5 block text-[11px] font-semibold tracking-wider text-slate-500 uppercase"
                >
                  Fecha término
                </label>
                <input
                  id="report-custom-end"
                  type="date"
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-[#F4F6F5] px-3 py-2 text-sm text-slate-800 focus:border-[#00753A] focus:bg-white focus:outline-none"
                />
              </div>
            </>
          )}
        </div>

        {periodError && (
          <p role="alert" className="rounded-xl bg-[#FDF7F7] px-3.5 py-2 text-xs font-medium text-[#9E2A2B]">
            {periodError}
          </p>
        )}
      </div>

      {streamError && (
        <p role="alert" className="rounded-2xl border-0 bg-[#FDF7F7] px-4 py-3 text-sm text-[#9E2A2B]">
          {streamError}
        </p>
      )}

      {!periodError && (
        <ReportExecutiveSummary
          summaryLines={executiveSummaryLines}
          deltas={periodDeltas}
          resolutionKpi={resolutionKpi}
          trafficLight={cropTrafficLight}
          reliability={dataReliability}
        />
      )}

      {/* Plan vs. Real por Ciclo de Cultivo */}
      <div className="print-break-inside-avoid rounded-3xl border-0 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
          <h3 className="text-base font-semibold text-slate-900">
            Plan vs. Real por Ciclo de Cultivo ({planVsRealRows.length})
          </h3>
          <p className="text-xs font-medium text-slate-500">
            Avance fenológico estimado vs. cumplimiento de banda óptima y consumo hídrico del período
          </p>
        </div>
        <div className="print-table-wrapper mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="bg-slate-50/70 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                <th className="px-4 py-3">Cultivo / Instalación</th>
                <th className="px-4 py-3">Avance del ciclo</th>
                <th className="px-4 py-3">Ventana estimada de cosecha</th>
                <th className="px-4 py-3 text-right">% Banda óptima</th>
                <th className="px-4 py-3 text-right">Consumo hídrico</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {planVsRealRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-sm text-slate-500">
                    No hay cultivos activos o en cosecha en el alcance seleccionado.
                  </td>
                </tr>
              ) : (
                planVsRealRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">
                        {row.nombre_planta}{' '}
                        <span className="font-normal text-slate-500 tabular-nums">
                          ({row.id_cultivo})
                        </span>
                      </p>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {row.instalacionLabel} · Siembra: {row.fecha_siembra}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          row.isNearHarvest
                            ? 'bg-[#E2EFE6] text-[#1B432C]'
                            : 'bg-[#F4F6F5] text-slate-700'
                        }`}
                      >
                        {row.progressLabel}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600 tabular-nums">
                      <p>{row.harvestLabel}</p>
                      {row.countdownStatus !== 'unknown' && (
                        <p
                          className={`mt-0.5 font-semibold ${
                            row.countdownStatus === 'in_window'
                              ? 'text-[#1B432C]'
                              : row.countdownStatus === 'overdue'
                                ? 'text-[#5C3419]'
                                : 'text-slate-500'
                          }`}
                        >
                          {row.countdownLabel}
                        </p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-semibold text-slate-900 tabular-nums">
                      {row.compliancePct !== null ? `${row.compliancePct}%` : '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right text-xs tabular-nums">
                      <span
                        className={
                          row.hasWaterValue
                            ? 'font-semibold text-slate-900'
                            : 'text-slate-500'
                        }
                      >
                        {row.waterStatusLabel}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 1. Resumen Operativo por Instalación */}
      <div className="print-break-inside-avoid rounded-3xl border-0 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
        <h3 className="text-base font-semibold text-slate-900">
          1. Resumen Operativo por Instalación
        </h3>
        <div className="print-table-wrapper mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="bg-slate-50/70 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                <th className="px-4 py-3">Código</th>
                <th className="px-4 py-3">Instalación</th>
                <th className="px-4 py-3">Ubicación</th>
                <th className="px-4 py-3 text-right">Cultivos</th>
                <th className="px-4 py-3 text-right">Sensores</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-4 py-3 text-right">Última lectura</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredInstalaciones.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-sm text-slate-500">
                    No hay instalaciones registradas.
                  </td>
                </tr>
              ) : (
                filteredInstalaciones.map((inst) => {
                  const cultCount = filteredCultivos.filter((c) => c.id_sistema === inst.id_sistema).length;
                  const senCount = filteredSensores.filter((s) => s.id_sistema === inst.id_sistema).length;
                  const lastMed = filteredMediciones.find((m) => m.id_sistema === inst.id_sistema);
                  const liveStatus = inferConnectionStatus(inst.ultima_comunicacion, {
                    nowMs: clockTickMs,
                    serverOffsetMs,
                  });
                  return (
                    <tr key={inst.id} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-4 py-3 font-sans font-medium text-slate-800 tabular-nums">
                        {inst.id_sistema}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">{inst.nombre}</td>
                      <td className="px-4 py-3 text-slate-600">
                        {inst.ubicacion_descifrada ?? 'Sin ubicación'}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700 tabular-nums">
                        {cultCount}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700 tabular-nums">
                        {senCount}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                            liveStatus === 'En línea'
                              ? 'bg-[#E2EFE6] text-[#1B432C]'
                              : 'bg-[#F3E5D8] text-[#5C3419]'
                          }`}
                        >
                          {liveStatus}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right text-xs text-slate-600 tabular-nums">
                        {lastMed ? formatEditorialDateTime(lastMed.timestamp) : 'Sin lecturas'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 2. Estadísticas por Variable Monitoreada */}
      <div className="print-break-inside-avoid rounded-3xl border-0 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
        <h3 className="text-base font-semibold text-slate-900">
          2. Estadísticas por Variable Monitoreada
        </h3>
        <div className="print-table-wrapper mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="bg-slate-50/70 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                <th className="px-4 py-3">Variable</th>
                <th className="px-4 py-3">Unidad</th>
                <th className="px-4 py-3 text-right">Lecturas válidas</th>
                <th className="px-4 py-3 text-right">Mín / Máx</th>
                <th className="px-4 py-3 text-right">Mediana (p50) / Ref.</th>
                <th className="px-4 py-3 text-right">% En rango (SLA)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {variableStats.map((row) => {
                const unitText = formatUnit(row.unidad || UNIDAD_POR_VARIABLE[row.tipo_variable]);
                const slaBadgeClass =
                  row.porcentajeEnRango === null
                    ? 'bg-[#F4F6F5] text-slate-500'
                    : row.porcentajeEnRango >= 90
                      ? 'bg-[#E2EFE6] text-[#1B432C]'
                      : row.porcentajeEnRango >= 70
                        ? 'bg-[#F3E5D8] text-[#5C3419]'
                        : 'bg-[#FAD5CE] text-[#5C1D16]';

                return (
                  <tr key={row.tipo_variable} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {formatVariableLabel(row.tipo_variable)}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{unitText}</td>
                    <td className="px-4 py-3 text-right text-slate-700 tabular-nums">
                      <span className="font-semibold text-slate-900">{row.lecturasValidas}</span>
                      {row.posiblesFallasSensor > 0 && (
                        <p className="mt-0.5 text-[11px] font-medium text-[#9E2A2B]">
                          +{row.posiblesFallasSensor}{' '}
                          {row.posiblesFallasSensor === 1 ? 'falla excluida' : 'fallas excluidas'}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-700 tabular-nums">
                      {row.min !== null && row.max !== null ? `${row.min} – ${row.max}` : '—'}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <span className="font-semibold text-slate-900">
                        {row.p50 !== null ? row.p50 : '—'}
                      </span>
                      {row.promedio !== null && row.p95 !== null && (
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          Prom: {row.promedio} · p95: {row.p95}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${slaBadgeClass}`}
                      >
                        {row.porcentajeEnRango !== null ? `${row.porcentajeEnRango}%` : '—'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. Indicadores de Gestión de Alertas */}
      <div className="print-break-inside-avoid rounded-3xl border-0 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
        <h3 className="text-base font-semibold text-slate-900">
          3. Indicadores de Gestión de Alertas
        </h3>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="rounded-2xl bg-[#F4F6F5] p-4">
            <p className="text-xs font-medium text-slate-500">Total histórico</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              {alertSummary.total}
            </p>
          </div>
          <div className="rounded-2xl bg-[#FDF7F7] p-4">
            <p className="text-xs font-medium text-[#9E2A2B]/80">Alertas activas</p>
            <p className="mt-1 text-2xl font-bold text-[#9E2A2B] tabular-nums">
              {alertSummary.activas}
            </p>
          </div>
          <div className="rounded-2xl bg-[#E2EFE6] p-4">
            <p className="text-xs font-medium text-[#1B432C]/80">Alertas resueltas</p>
            <p className="mt-1 text-2xl font-bold text-[#1B432C] tabular-nums">
              {alertSummary.resueltas}
            </p>
          </div>
          <div className="rounded-2xl bg-[#DCE7E1] p-4">
            <p className="text-xs font-medium text-[#1D3B2C]/80">Tasa de resolución</p>
            <p className="mt-1 text-2xl font-bold text-[#1D3B2C] tabular-nums">
              {alertSummary.tasaResolucion}%
            </p>
          </div>
          <div className="col-span-2 rounded-2xl bg-[#F4F6F5] p-4 sm:col-span-1">
            <p className="text-xs font-medium text-slate-500">MTTR (Tiempo medio)</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              {mttrStats.averageMin !== null ? `${mttrStats.averageMin} min` : 'Sin datos'}
            </p>
          </div>
        </div>

        {/* Atención Prioritaria en Cultivos */}
        {(() => {
          const activeAlerts = filteredAlertas.filter((a) => a.estado === 'Activa');
          if (activeAlerts.length === 0) {
            return (
              <div className="mt-4 flex items-center gap-2.5 rounded-2xl bg-[#E2EFE6]/60 px-4 py-3 text-xs font-medium text-[#1B432C]">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#00753A]" />
                <span>
                  Todos los cultivos operan dentro de sus rangos hídricos, nutricionales y
                  lumínicos óptimos.
                </span>
              </div>
            );
          }

          const grouped = new Map<string, { latest: Alerta; count: number; values: number[] }>();
          for (const alerta of activeAlerts) {
            const key = `${alerta.id_sistema}::${alerta.id_sensor}`;
            const existing = grouped.get(key);
            if (!existing) {
              grouped.set(key, {
                latest: alerta,
                count: 1,
                values: [alerta.valor_registrado],
              });
            } else {
              existing.count += 1;
              existing.values.push(alerta.valor_registrado);
              if (alerta.timestamp > existing.latest.timestamp) {
                existing.latest = alerta;
              }
            }
          }
          const groupedAlerts = Array.from(grouped.values());

          return (
            <div className="mt-5 space-y-3">
              <h4 className="text-xs font-semibold tracking-wider text-[#9E2A2B] uppercase">
                Atención Prioritaria en Cultivos ({groupedAlerts.length})
              </h4>
              <div className="space-y-2.5">
                {groupedAlerts.map(({ latest, count, values }) => {
                  const inst = filteredInstalaciones.find((i) => i.id_sistema === latest.id_sistema);
                  const instName = inst?.nombre ?? latest.id_sistema;
                  const sensorObj = filteredSensores.find((s) => s.id_sensor === latest.id_sensor);
                  const rawUnit =
                    sensorObj?.unidad ??
                    UNIDAD_POR_VARIABLE[latest.tipo_variable as TipoVariable] ??
                    '';
                  const unit = formatUnit(rawUnit);
                  const exposedCrops = filteredCultivos
                    .filter((c) => c.id_sistema === latest.id_sistema && c.estado === 'Activo')
                    .map((c) => c.nombre_planta);
                  const distinctValues = new Set(values.map((v) => v.toFixed(1)));
                  const hasMultipleValues = distinctValues.size > 1;
                  const minVal = Math.min(...values);
                  const maxVal = Math.max(...values);

                  return (
                    <div key={`${latest.id_sistema}-${latest.id_sensor}`} className="rounded-2xl bg-[#FDF7F7] p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <p className="text-xs font-semibold text-slate-900 tabular-nums">
                            {latest.id_sistema} · {instName} — Sensor {latest.id_sensor}
                          </p>
                          {count > 1 && (
                            <span className="rounded-full bg-[#F3E5D8] px-2 py-0.5 text-[11px] font-medium text-[#5C3419] tabular-nums">
                              {count} incidencias activas
                            </span>
                          )}
                        </div>
                        <span className="ml-auto inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-[#9E2A2B] tabular-nums">
                          {hasMultipleValues
                            ? `Última: ${latest.valor_registrado.toFixed(1)}`
                            : `${formatVariableLabel(latest.tipo_variable)}: ${latest.valor_registrado.toFixed(1)}`}
                          {unit ? ` ${unit}` : ''}
                        </span>
                      </div>
                      {hasMultipleValues && (
                        <p className="mt-1 text-[11px] font-medium text-[#9E2A2B] tabular-nums">
                          Rango detectado: {minVal.toFixed(1)} – {maxVal.toFixed(1)}
                          {unit ? ` ${unit}` : ''}
                        </p>
                      )}
                      <p className="mt-1.5 text-xs text-slate-600">
                        <span className="font-medium text-slate-700">Cultivos expuestos:</span>{' '}
                        {exposedCrops.length > 0
                          ? exposedCrops.join(', ')
                          : 'Sin cultivos asignados'}
                      </p>
                      <p className="mt-1 text-xs font-medium text-[#5C3419]">
                        {getAgronomicRecommendation(latest)}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}
      </div>

      {/* 4. Control y Trazabilidad Operativa */}
      <div className="print-break-inside-avoid rounded-3xl border-0 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)] print:mb-0">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-[#00753A]" />
          <h3 className="text-base font-semibold text-slate-900">
            4. Control y Trazabilidad Operativa
          </h3>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl bg-[#F4F6F5] p-4">
            <p className="text-xs font-medium text-slate-500">Eventos registrados en bitácora</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              {auditLogs.length}
            </p>
          </div>
          <div className="rounded-2xl bg-[#E2EFE6] p-4">
            <p className="text-xs font-medium text-[#1B432C]/80">Lecturas íntegras verificadas</p>
            <p className="mt-1 text-2xl font-bold text-[#1B432C] tabular-nums">
              {integrityRate}%
            </p>
          </div>
          <div className="rounded-2xl bg-[#DCE7E1] p-4">
            <p className="text-xs font-medium text-[#1D3B2C]/80">Movimientos operativos</p>
            <p className="mt-1 text-2xl font-bold text-[#1D3B2C] tabular-nums">
              {actionBreakdown.length}
            </p>
          </div>
        </div>

        {actionBreakdown.length > 0 && (
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {actionBreakdown.map((item) => (
              <div
                key={item.accion}
                className="flex items-center justify-between rounded-2xl bg-[#F4F6F5] px-4 py-2.5 text-xs"
              >
                <span className="inline-flex items-center gap-2 font-medium text-slate-700">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#00753A]" />
                  {item.label}
                </span>
                <span className="font-semibold text-slate-900 tabular-nums">{item.count}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 5. Cumplimiento de Banda Óptima (Time in Range 100%) */}
      <div className="print-break-inside-avoid rounded-3xl border-0 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
        <h3 className="text-base font-semibold text-slate-900">
          5. Cumplimiento de Banda Óptima (Time in Range 100%)
        </h3>
        <p className="mt-1 text-xs text-slate-500">
          Porcentaje de lecturas dentro vs. fuera de rango por instalación
        </p>
        <div className="mt-4 h-[280px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={complianceRows
                .filter((r) => r.compliancePct !== null)
                .map((r) => ({
                  sistema: `${r.id_sistema} (n=${r.n})`,
                  dentro: r.compliancePct ?? 0,
                  fuera: r.outOfRangePct ?? 0,
                }))}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="sistema" tick={{ fontSize: 11, fill: '#475569' }} />
              <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11, fill: '#475569' }} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar
                dataKey="dentro"
                stackId="tir"
                name="% Dentro de rango"
                fill="#00753A"
                isAnimationActive={false}
              />
              <Bar
                dataKey="fuera"
                stackId="tir"
                name="% Fuera de rango"
                fill="#9E2A2B"
                radius={[6, 6, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 6. Salud Operativa de Alertas y MTTR */}
      <div className="print-break-inside-avoid rounded-3xl border-0 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
        <h3 className="text-base font-semibold text-slate-900">
          6. Salud Operativa de Alertas y MTTR (n = {mttrStats.n} resueltas)
        </h3>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-2xl bg-[#F4F6F5] p-4">
            <p className="text-xs font-medium text-slate-500">Distribución Criticidad</p>
            <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
              {alertHealthSummary.criticas} Críticas · {alertHealthSummary.advertencias} Adv.
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {alertHealthSummary.activas} activas · {alertHealthSummary.resueltas} resueltas
            </p>
          </div>

          <div className="rounded-2xl bg-[#E2EFE6] p-4">
            <p className="text-xs font-medium text-[#1B432C]/80">MTTR Promedio</p>
            <p className="mt-1 text-xl font-bold text-[#1B432C] tabular-nums">
              {mttrStats.averageMin !== null ? `${mttrStats.averageMin} min` : 'Sin datos'}
            </p>
          </div>

          <div className="rounded-2xl bg-[#DCE7E1] p-4">
            <p className="text-xs font-medium text-[#1D3B2C]/80">MTTR Mediana</p>
            <p className="mt-1 text-xl font-bold text-[#1D3B2C] tabular-nums">
              {mttrStats.medianMin !== null ? `${mttrStats.medianMin} min` : 'Sin datos'}
            </p>
          </div>

          <div className="rounded-2xl bg-[#F3E5D8] p-4">
            <p className="text-xs font-medium text-[#5C3419]/80">MTTR Percentil 90 (p90)</p>
            <p className="mt-1 text-base font-bold text-[#5C3419] tabular-nums">
              {mttrStats.p90Min !== null
                ? `${mttrStats.p90Min} min`
                : `Datos insuficientes (n = ${mttrStats.n})`}
            </p>
          </div>
        </div>

        <div className="mt-5 h-[260px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rootCauseData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="causa" tick={{ fontSize: 11, fill: '#475569' }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
              <Tooltip />
              <Bar
                dataKey="total"
                name="Alertas resueltas"
                fill="#1B432C"
                radius={[8, 8, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Desglose de MTTR por Causa Raíz */}
        <div className="mt-6">
          <h4 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
            Desglose de MTTR por Causa Raíz (ordenado por promedio descendente)
          </h4>
          <div className="print-table-wrapper mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="bg-slate-50/70 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  <th className="px-4 py-2.5">Causa raíz</th>
                  <th className="px-4 py-2.5 text-right">Alertas resueltas</th>
                  <th className="px-4 py-2.5 text-right">Mediana</th>
                  <th className="px-4 py-2.5 text-right">Promedio</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {mttrByRootCause.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-5 text-center text-slate-500">
                      No hay alertas resueltas en el período filtrado para calcular MTTR por causa raíz.
                    </td>
                  </tr>
                ) : (
                  mttrByRootCause.map((row) => (
                    <tr key={row.causaRaiz} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-medium text-slate-900">{row.causaRaiz}</td>
                      <td className="px-4 py-2.5 text-right text-slate-700 tabular-nums">
                        {row.count}
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-700 tabular-nums">
                        {row.medianMinutes} min
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-[#1B432C] tabular-nums">
                        {row.avgMinutes} min
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* 7. Tabla de Trazabilidad de Alertas Resueltas */}
      <div className="print-break-inside-avoid rounded-3xl border-0 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)] print:mb-0">
        <h3 className="text-base font-semibold text-slate-900">
          7. Trazabilidad de Alertas Resueltas ({resolvedAlertsTrace.length})
        </h3>
        <div className="print-table-wrapper mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="bg-slate-50/70 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                <th className="px-3 py-2.5">Instalación</th>
                <th className="px-3 py-2.5">Variable</th>
                <th className="px-3 py-2.5">Criticidad</th>
                <th className="px-3 py-2.5">Causa raíz</th>
                <th className="px-3 py-2.5">Responsable</th>
                <th className="px-3 py-2.5">Resuelta en</th>
                <th className="px-3 py-2.5 text-right">Respuesta</th>
                <th className="px-3 py-2.5">Acción correctiva</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {resolvedAlertsTrace.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                    No hay alertas resueltas con trazabilidad registrada.
                  </td>
                </tr>
              ) : (
                resolvedAlertsTrace.map((a) => {
                  const startMs = Date.parse(a.timestamp);
                  const endMs = a.resuelta_en ? Date.parse(a.resuelta_en) : Number.NaN;
                  const diffMin =
                    !Number.isNaN(startMs) && !Number.isNaN(endMs)
                      ? `${Math.max(0, Number(((endMs - startMs) / 60_000).toFixed(1)))} min`
                      : '—';
                  return (
                    <tr key={a.id}>
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-900 tabular-nums">
                        {a.id_sistema}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">
                        {formatVariableLabel(a.tipo_variable)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">{a.nivel}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-[#1B432C]">
                        {a.causa_raiz ?? 'No registrada'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">
                        {a.resuelta_por ?? '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-600 tabular-nums">
                        {a.resuelta_en ? formatEditorialDateTime(a.resuelta_en) : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold text-slate-800 tabular-nums">
                        {diffMin}
                      </td>
                      <td className="max-w-xs px-3 py-2.5 text-slate-600">
                        {a.accion_correctiva ?? 'Sin detalle'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
