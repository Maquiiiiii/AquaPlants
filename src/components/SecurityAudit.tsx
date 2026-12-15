import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileKey2,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  fetchAuditLogsPage,
  subscribeLocalAuditEvents,
} from '../security/auditService';
import {
  fetchAdminSecurityPolicy,
  fetchAdminUsers,
  saveAdminSecurityPolicy,
  updateAdminUserAssignments,
  updateAdminUserRole,
  verifyAuditLogSignatures,
  verifyTelemetrySignatures,
} from '../security/cryptoService';
import { subscribeInstalaciones } from '../services/crudService';
import { fetchMedicionesPage } from '../services/iotService';
import {
  USER_ROLES,
  type AuditLogEntry,
  type UserProfile,
  type UserRole,
} from '../types/auth';
import type { Instalacion, Medicion } from '../types/domain';
import { formatVariableLabel } from '../utils/formatters';
import CustomSelect from './CustomSelect';

interface SecurityAuditProps {
  profile: UserProfile | null;
}

const ACTION_LABELS: Record<string, string> = {
  REGISTRO_USUARIO: 'Registro de usuario',
  LOGIN_EXITOSO: 'Inicio de sesión',
  LOGIN_FALLIDO: 'Intento de acceso fallido',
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
  ROTACION_CLAVE_MAESTRA: 'Rotación de clave maestra',
  CAMBIO_ROL_USUARIO: 'Cambio de rol de usuario',
  ACTUALIZAR_ASIGNACIONES_USUARIO: 'Actualización de asignaciones',
  CUENTA_BLOQUEADA: 'Cuenta bloqueada por fuerza bruta',
  REGISTRAR_DISPOSITIVO_IOT: 'Registro de dispositivo IoT',
  REVOCAR_DISPOSITIVO_IOT: 'Revocación de dispositivo IoT',
  ACTUALIZAR_POLITICA_SEGURIDAD: 'Actualización de política de bloqueo',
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

function formatEditorialDateTime(timestamp: string): string {
  const parsedDate = new Date(timestamp);
  if (Number.isNaN(parsedDate.getTime())) return timestamp;
  const day = String(parsedDate.getDate()).padStart(2, '0');
  const month = MONTH_NAMES_ES[parsedDate.getMonth()];
  const time = parsedDate.toLocaleTimeString('es-CL', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${day} ${month} · ${time}`;
}

function formatAuditDetail(detalle: string): string {
  return detalle
    .replace(/\bconsumo_hidrico\b/gi, formatVariableLabel('consumo_hidrico'))
    .replace(/\bfotoperiodo\b/gi, formatVariableLabel('fotoperiodo'))
    .replace(/\bcaudal\b/gi, formatVariableLabel('caudal'))
    .replace(/\bnutrientes\b/gi, formatVariableLabel('nutrientes'));
}

const PAGE_SIZE = 10;

function getActionBadgeClass(accion: string): string {
  if (accion.includes('FALLID') || accion.includes('ELIMINAR') || accion.includes('BLOQUE')) {
    return 'bg-[#FDF7F7] text-[#9E2A2B]';
  }
  if (
    accion.includes('LOGIN') ||
    accion.includes('LOGOUT') ||
    accion.includes('INFORME') ||
    accion.includes('REABRIR')
  ) {
    return 'bg-[#F3E5D8] text-[#5C3419]';
  }
  return 'bg-[#E2EFE6] text-[#1B432C]';
}

interface InstallationMultiSelectProps {
  instalaciones: Instalacion[];
  selectedIds: string[];
  disabled?: boolean;
  onToggle: (idSistema: string) => void;
  onClear: () => void;
}

function normalizeMultiSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function InstallationMultiSelect({
  instalaciones,
  selectedIds,
  disabled = false,
  onToggle,
  onClear,
}: InstallationMultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [isRendered, setIsRendered] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    openUpward: boolean;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const showSearch = instalaciones.length > 4;

  const filteredInstalaciones = useMemo(() => {
    if (!showSearch) return instalaciones;
    const q = normalizeMultiSearch(searchQuery.trim());
    if (!q) return instalaciones;
    return instalaciones.filter(
      (inst) =>
        normalizeMultiSearch(inst.id_sistema).includes(q) ||
        normalizeMultiSearch(inst.nombre).includes(q),
    );
  }, [instalaciones, searchQuery, showSearch]);

  const closeMenu = useCallback(() => {
    setOpen(false);
    setSearchQuery('');
  }, []);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const estimatedHeight = Math.min(
      320,
      Math.max(110, filteredInstalaciones.length * 40 + (showSearch ? 96 : 52)),
    );
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUpward = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

    setMenuPos({
      top: openUpward ? rect.top - 6 : rect.bottom + 6,
      left: rect.left,
      width: Math.max(rect.width, 260),
      openUpward,
    });
  }, [filteredInstalaciones.length, showSearch]);

  useLayoutEffect(() => {
    if (open) {
      setIsRendered(true);
      setIsClosing(false);
      updatePosition();
      return;
    }

    if (!isRendered) return;
    setIsClosing(true);
    const timer = window.setTimeout(() => {
      setIsRendered(false);
      setIsClosing(false);
      setMenuPos(null);
    }, 160);
    return () => window.clearTimeout(timer);
  }, [open, isRendered, updatePosition]);

  useEffect(() => {
    if (!open) return;

    let focusRaf = 0;
    if (showSearch) {
      focusRaf = window.requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    }

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const inTrigger = containerRef.current?.contains(target) ?? false;
      const inMenu = menuRef.current?.contains(target) ?? false;
      if (!inTrigger && !inMenu) {
        closeMenu();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeMenu();
        triggerRef.current?.focus();
      }
    };

    const handleReposition = () => updatePosition();

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      if (focusRaf) window.cancelAnimationFrame(focusRaf);
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, showSearch, closeMenu, updatePosition]);

  const triggerLabel = useMemo(() => {
    if (selectedIds.length === 0) return 'Sin instalaciones';
    if (selectedIds.length <= 2) {
      return selectedIds
        .map((id) => {
          const found = instalaciones.find((inst) => inst.id_sistema === id);
          return found ? `${found.id_sistema} · ${found.nombre}` : id;
        })
        .join(', ');
    }
    return `${selectedIds.length} instalaciones asignadas`;
  }, [instalaciones, selectedIds]);

  return (
    <div ref={containerRef} className="relative w-full min-w-[230px] max-w-[300px]">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          if (open) {
            closeMenu();
          } else {
            setOpen(true);
          }
        }}
        className="flex w-full items-center justify-between gap-2 rounded-xl border-0 bg-[#F4F6F5] px-3.5 py-2.5 text-left text-xs font-medium text-slate-800 outline-none transition-colors hover:bg-[#ECF0EE] focus-visible:ring-2 focus-visible:ring-[#00753A]/30 disabled:cursor-not-allowed disabled:opacity-55"
      >
        <span
          className={`min-w-0 flex-1 truncate ${
            selectedIds.length === 0 ? 'text-slate-400' : 'text-slate-800'
          }`}
        >
          {triggerLabel}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-500 transition-transform duration-200 ${
            open ? 'rotate-180' : ''
          }`}
          strokeWidth={1.75}
        />
      </button>

      {isRendered &&
        menuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: 'fixed',
              top: menuPos.top,
              left: menuPos.left,
              width: menuPos.width,
              transform: menuPos.openUpward ? 'translateY(-100%)' : undefined,
            }}
            className={`z-[9999] flex max-h-80 flex-col overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-xl ${
              menuPos.openUpward ? 'origin-bottom' : 'origin-top'
            } ${isClosing ? 'dropdown-panel-exit' : 'dropdown-panel-enter'}`}
          >
            {showSearch && (
              <div className="sticky top-0 z-10 border-b border-slate-100 bg-white px-2.5 py-2">
                <div className="flex items-center gap-2 rounded-xl bg-[#F4F6F5] px-3 py-1.5 focus-within:bg-[#ECF0EE]">
                  <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={2} />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar por código o nombre..."
                    aria-label="Buscar por código o nombre"
                    className="min-w-0 flex-1 bg-transparent text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:outline-none"
                  />
                  {searchQuery.length > 0 && (
                    <button
                      type="button"
                      aria-label="Limpiar búsqueda"
                      onClick={() => {
                        setSearchQuery('');
                        searchInputRef.current?.focus();
                      }}
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-700"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <ul role="listbox" aria-multiselectable="true" className="custom-scrollbar flex-1 overflow-y-auto py-1.5">
              {filteredInstalaciones.length === 0 ? (
                <li className="px-3.5 py-3 text-center text-xs text-slate-400">
                  Sin coincidencias para «{searchQuery.trim()}»
                </li>
              ) : (
                filteredInstalaciones.map((inst) => {
                  const selected = selectedIds.includes(inst.id_sistema);
                  return (
                    <li key={inst.id_sistema} role="none">
                      <label className="flex cursor-pointer items-center gap-2.5 px-3.5 py-2 text-xs transition-colors hover:bg-slate-50">
                        <input
                          type="checkbox"
                          checked={selected}
                          disabled={disabled}
                          onChange={() => onToggle(inst.id_sistema)}
                          className="sr-only"
                        />
                        <span
                          aria-hidden="true"
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                            selected
                              ? 'border-[#00753A] bg-[#00753A] text-white'
                              : 'border-slate-300 bg-white text-transparent'
                          }`}
                        >
                          <Check className="h-3 w-3" strokeWidth={2.5} />
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums">
                            {inst.id_sistema}
                          </span>
                          <span className="ml-1.5 font-medium text-slate-800">{inst.nombre}</span>
                        </span>
                      </label>
                    </li>
                  );
                })
              )}
            </ul>

            <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-3 py-2">
              <span className="text-[11px] text-slate-500 tabular-nums">
                {selectedIds.length} seleccionadas
              </span>
              <button
                type="button"
                disabled={disabled || selectedIds.length === 0}
                onClick={onClear}
                className="rounded-lg px-2 py-1 text-[11px] font-semibold text-[#00753A] transition-colors hover:bg-[#E2EFE6] disabled:cursor-not-allowed disabled:opacity-40"
              >
                Limpiar selección
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

export default function SecurityAudit({ profile }: SecurityAuditProps) {
  const [cloudLogs, setCloudLogs] = useState<AuditLogEntry[]>([]);
  const [localLogs, setLocalLogs] = useState<AuditLogEntry[]>([]);
  const [instalaciones, setInstalaciones] = useState<Instalacion[]>([]);
  const [mediciones, setMediciones] = useState<Medicion[]>([]);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [integrityMap, setIntegrityMap] = useState<Record<string, boolean>>({});
  const [auditIntegrityMap, setAuditIntegrityMap] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [auditCursor, setAuditCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreAudit, setHasMoreAudit] = useState(false);
  const [loadingMoreAudit, setLoadingMoreAudit] = useState(false);

  const [medCursor, setMedCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreMed, setHasMoreMed] = useState(false);
  const [loadingMoreMed, setLoadingMoreMed] = useState(false);

  const [policyMaxAttempts, setPolicyMaxAttempts] = useState<string>('5');
  const [policyLockoutMinutes, setPolicyLockoutMinutes] = useState<string>('15');
  const [policyLoading, setPolicyLoading] = useState(false);
  const [policySaving, setPolicySaving] = useState(false);
  const [policyFeedback, setPolicyFeedback] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);

  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersDrafts, setUsersDrafts] = useState<
    Record<string, { rol: UserRole; instalaciones_asignadas: string[] }>
  >({});
  const [savingUserUid, setSavingUserUid] = useState<string | null>(null);
  const [rbacFeedback, setRbacFeedback] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);

  const [actionFilter, setActionFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [userSearchQuery, setUserSearchQuery] = useState<string>('');
  const [userRoleFilter, setUserRoleFilter] = useState<'ALL' | UserRole>('ALL');

  const verifyNewMedicionIds = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0 || profile?.rol !== 'Administrador') return;
      try {
        const verified = await verifyTelemetrySignatures(ids);
        setIntegrityMap((prev) => ({ ...prev, ...verified }));
      } catch {
        setIntegrityMap((prev) => ({
          ...prev,
          ...Object.fromEntries(ids.map((id) => [id, false])),
        }));
      }
    },
    [profile?.rol],
  );

  const verifyNewAuditIds = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0 || profile?.rol !== 'Administrador') return;
      try {
        const verified = await verifyAuditLogSignatures(ids);
        setAuditIntegrityMap((prev) => ({ ...prev, ...verified }));
      } catch {
        setAuditIntegrityMap((prev) => ({
          ...prev,
          ...Object.fromEntries(ids.map((id) => [id, false])),
        }));
      }
    },
    [profile?.rol],
  );

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;
    const unsubLocal = subscribeLocalAuditEvents(setLocalLogs);
    const unsubInst = subscribeInstalaciones(setInstalaciones, setStreamError, profile);

    void (async () => {
      try {
        const [auditPage, medPage] = await Promise.all([
          profile.rol === 'Administrador'
            ? fetchAuditLogsPage(25, null)
            : Promise.resolve({ items: [], nextCursor: null, hasMore: false }),
          fetchMedicionesPage(25, null, profile),
        ]);
        if (cancelled) return;

        setCloudLogs(auditPage.items);
        setAuditCursor(auditPage.nextCursor);
        setHasMoreAudit(auditPage.hasMore);

        setMediciones(medPage.items);
        setMedCursor(medPage.nextCursor);
        setHasMoreMed(medPage.hasMore);

        setIntegrityMap({});
        setAuditIntegrityMap({});
        void verifyNewMedicionIds(medPage.items.map((m) => m.id));
        void verifyNewAuditIds(
          auditPage.items.map((l) => l.id).filter((id): id is string => typeof id === 'string'),
        );
      } catch (err) {
        if (!cancelled) {
          setStreamError(
            err instanceof Error ? err.message : 'Error cargando datos paginados de auditoría.',
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      unsubLocal();
      unsubInst();
    };
  }, [profile, verifyNewAuditIds, verifyNewMedicionIds]);

  useEffect(() => {
    if (profile?.rol !== 'Administrador') return;
    let cancelled = false;
    setPolicyLoading(true);
    void fetchAdminSecurityPolicy()
      .then((cfg) => {
        if (cancelled) return;
        setPolicyMaxAttempts(String(cfg.max_intentos_fallidos));
        setPolicyLockoutMinutes(String(cfg.tiempo_bloqueo_minutos));
      })
      .catch(() => {
        // Mantener valores actuales si el servicio no está disponible
      })
      .finally(() => {
        if (!cancelled) setPolicyLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [profile?.rol]);

  const loadUsersForRbac = useCallback(async () => {
    if (profile?.rol !== 'Administrador') return;
    setUsersLoading(true);
    try {
      const users = await fetchAdminUsers();
      setUsersList(users);
      const nextDrafts: Record<string, { rol: UserRole; instalaciones_asignadas: string[] }> = {};
      for (const u of users) {
        nextDrafts[u.uid] = {
          rol: u.rol,
          instalaciones_asignadas: [...u.instalaciones_asignadas],
        };
      }
      setUsersDrafts(nextDrafts);
    } catch (err) {
      setRbacFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error al cargar listado de usuarios.',
      });
    } finally {
      setUsersLoading(false);
    }
  }, [profile?.rol]);

  useEffect(() => {
    void loadUsersForRbac();
  }, [loadUsersForRbac]);

  function sameStringSet(a: readonly string[], b: readonly string[]): boolean {
    if (a.length !== b.length) return false;
    const setB = new Set(b);
    return a.every((item) => setB.has(item));
  }

  function handleToggleUserInstallation(uid: string, idSistema: string) {
    setRbacFeedback(null);
    setUsersDrafts((prev) => {
      const current = prev[uid];
      if (!current) return prev;
      const exists = current.instalaciones_asignadas.includes(idSistema);
      const nextList = exists
        ? current.instalaciones_asignadas.filter((id) => id !== idSistema)
        : [...current.instalaciones_asignadas, idSistema];
      return {
        ...prev,
        [uid]: {
          ...current,
          instalaciones_asignadas: nextList,
        },
      };
    });
  }

  function handleClearUserInstallations(uid: string) {
    setRbacFeedback(null);
    setUsersDrafts((prev) => {
      const current = prev[uid];
      if (!current) return prev;
      return {
        ...prev,
        [uid]: {
          ...current,
          instalaciones_asignadas: [],
        },
      };
    });
  }

  async function handleSaveUserRbac(userRow: UserProfile) {
    const draft = usersDrafts[userRow.uid];
    if (!draft) return;

    const hasRoleChange = draft.rol !== userRow.rol;
    const hasAssignmentsChange =
      draft.rol === 'Encargado de cultivo' &&
      !sameStringSet(draft.instalaciones_asignadas, userRow.instalaciones_asignadas);

    if (!hasRoleChange && !hasAssignmentsChange) return;

    setRbacFeedback(null);
    setSavingUserUid(userRow.uid);
    try {
      if (hasRoleChange) {
        await updateAdminUserRole(userRow.uid, draft.rol);
      }
      if (hasAssignmentsChange) {
        await updateAdminUserAssignments(
          userRow.uid,
          draft.instalaciones_asignadas,
          userRow.cultivos_asignados,
        );
      }
      await loadUsersForRbac();
      setRbacFeedback({
        type: 'ok',
        text: `Permisos actualizados para ${userRow.email || userRow.nombre}.`,
      });
    } catch (err) {
      setRbacFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error al actualizar permisos del usuario.',
      });
    } finally {
      setSavingUserUid(null);
    }
  }

  async function handleSaveSecurityPolicy(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPolicyFeedback(null);
    const maxAttempts = Number(policyMaxAttempts);
    const lockMinutes = Number(policyLockoutMinutes);

    if (!Number.isInteger(maxAttempts) || maxAttempts < 3 || maxAttempts > 15) {
      setPolicyFeedback({
        type: 'error',
        text: 'El máximo de intentos fallidos debe ser un entero entre 3 y 15.',
      });
      return;
    }
    if (!Number.isInteger(lockMinutes) || lockMinutes < 1 || lockMinutes > 120) {
      setPolicyFeedback({
        type: 'error',
        text: 'El tiempo de bloqueo debe ser un entero entre 1 y 120 minutos.',
      });
      return;
    }

    setPolicySaving(true);
    try {
      const saved = await saveAdminSecurityPolicy(maxAttempts, lockMinutes);
      setPolicyMaxAttempts(String(saved.max_intentos_fallidos));
      setPolicyLockoutMinutes(String(saved.tiempo_bloqueo_minutos));
      setPolicyFeedback({
        type: 'ok',
        text: `Política guardada: ${saved.max_intentos_fallidos} intentos / ${saved.tiempo_bloqueo_minutos} min de bloqueo.`,
      });
    } catch (err) {
      setPolicyFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error al guardar política de bloqueo.',
      });
    } finally {
      setPolicySaving(false);
    }
  }

  async function handleLoadMoreMediciones() {
    if (!profile || !medCursor || loadingMoreMed) return;
    setLoadingMoreMed(true);
    try {
      const page = await fetchMedicionesPage(25, medCursor, profile);
      const newIds: string[] = [];
      setMediciones((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const appended = page.items.filter((m) => !existingIds.has(m.id));
        appended.forEach((m) => newIds.push(m.id));
        return [...prev, ...appended];
      });
      setMedCursor(page.nextCursor);
      setHasMoreMed(page.hasMore);
      if (newIds.length > 0) {
        await verifyNewMedicionIds(newIds);
      }
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : 'Error cargando más mediciones.');
    } finally {
      setLoadingMoreMed(false);
    }
  }

  async function handleLoadMoreAuditLogs() {
    if (!profile || !auditCursor || loadingMoreAudit) return;
    setLoadingMoreAudit(true);
    try {
      const page = await fetchAuditLogsPage(25, auditCursor);
      const newIds: string[] = [];
      setCloudLogs((prev) => {
        const existingIds = new Set(prev.map((l) => l.id));
        const appended = page.items.filter((l) => !l.id || !existingIds.has(l.id));
        appended.forEach((l) => {
          if (l.id) newIds.push(l.id);
        });
        return [...prev, ...appended];
      });
      setAuditCursor(page.nextCursor);
      setHasMoreAudit(page.hasMore);
      if (newIds.length > 0) {
        await verifyNewAuditIds(newIds);
      }
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : 'Error cargando más eventos.');
    } finally {
      setLoadingMoreAudit(false);
    }
  }

  const { auditLogs, localOnlyIds } = useMemo(() => {
    const cloudIds = new Set(cloudLogs.map((l) => l.id));
    const cloudHashes = new Set(cloudLogs.map((l) => l.hash_evento));
    const merged: AuditLogEntry[] = [...cloudLogs];
    const localIds = new Set<string>();

    for (const local of localLogs) {
      const localKey = local.id ?? local.hash_evento;
      if ((!local.id || !cloudIds.has(local.id)) && !cloudHashes.has(local.hash_evento)) {
        merged.push(local);
        localIds.add(localKey);
      }
    }

    merged.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return { auditLogs: merged, localOnlyIds: localIds };
  }, [cloudLogs, localLogs]);

  const verifiedCount = useMemo(
    () => mediciones.filter((m) => integrityMap[m.id] !== false).length,
    [mediciones, integrityMap],
  );
  const integrityPct =
    mediciones.length > 0 ? Math.round((verifiedCount / mediciones.length) * 100) : 100;
  const allIntact = verifiedCount === mediciones.length;

  const encryptedCount = useMemo(
    () =>
      instalaciones.filter(
        (i) => Boolean(i.ubicacion_cifrada) && Boolean(i.token_dispositivo_cifrado),
      ).length,
    [instalaciones],
  );

  const uniqueActions = useMemo(() => {
    const set = new Set<string>();
    for (const log of auditLogs) {
      set.add(log.accion);
    }
    return Array.from(set).sort();
  }, [auditLogs]);

  const instNameMap = useMemo(
    () => new Map(instalaciones.map((inst) => [inst.id_sistema, inst.nombre])),
    [instalaciones],
  );

  const hasActiveUserFilter = userSearchQuery.trim().length > 0 || userRoleFilter !== 'ALL';

  const filteredUsers = useMemo(() => {
    const q = normalizeMultiSearch(userSearchQuery.trim());
    return usersList.filter((u) => {
      if (userRoleFilter !== 'ALL' && u.rol !== userRoleFilter) return false;
      if (!q) return true;
      const instText = u.instalaciones_asignadas
        .map((id) => `${id} ${instNameMap.get(id) ?? ''}`)
        .join(' ');
      const haystack = normalizeMultiSearch(`${u.nombre} ${u.email} ${u.rol} ${instText}`);
      return haystack.includes(q);
    });
  }, [usersList, userSearchQuery, userRoleFilter, instNameMap]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

    return auditLogs.filter((log) => {
      if (actionFilter !== 'ALL' && log.accion !== actionFilter) return false;
      if (!q) return true;
      const hay = `${log.email} ${log.rol} ${log.accion} ${log.detalle}`
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [auditLogs, actionFilter, searchQuery]);

  async function handleCopyHash(id: string, hash: string) {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      setCopiedId(null);
    }
  }

  return (
    <section className="view-stagger space-y-6">
      {/* Encabezado */}
      <div>
        <h2 className="text-xl font-bold tracking-tight text-slate-900">
          Auditoría y Seguridad Criptográfica
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Evidencia en vivo de cifrado AES-GCM 256-bit, firmas SHA-256 y bitácora inmutable de
          eventos
        </p>
      </div>

      {streamError && (
        <p role="alert" className="rounded-2xl border-0 bg-[#FDF7F7] px-4 py-3 text-sm text-[#9E2A2B]">
          {streamError}
        </p>
      )}

      {profile?.rol === 'Administrador' && (
        <form
          onSubmit={(e) => void handleSaveSecurityPolicy(e)}
          className="rounded-3xl border-0 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)]"
        >
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-slate-900">
                Política de Bloqueo y Fuerza Bruta
              </h3>
              <p className="text-xs text-slate-500">
                Parámetros activos en <span className="font-mono">configuraciones/seguridad_auth</span>{' '}
                aplicados en tiempo real por el servidor
              </p>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label
                  htmlFor="policy-max-attempts"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Máx. intentos fallidos (3–15)
                </label>
                <input
                  id="policy-max-attempts"
                  type="number"
                  min={3}
                  max={15}
                  step={1}
                  disabled={policyLoading || policySaving}
                  value={policyMaxAttempts}
                  onChange={(e) => {
                    setPolicyMaxAttempts(e.target.value);
                    setPolicyFeedback(null);
                  }}
                  className="w-36 rounded-xl border border-slate-200 bg-[#F4F6F5] px-3 py-2 text-sm font-medium text-slate-900 tabular-nums focus:border-[#00753A] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="policy-lockout-minutes"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Tiempo de bloqueo (1–120 min)
                </label>
                <input
                  id="policy-lockout-minutes"
                  type="number"
                  min={1}
                  max={120}
                  step={1}
                  disabled={policyLoading || policySaving}
                  value={policyLockoutMinutes}
                  onChange={(e) => {
                    setPolicyLockoutMinutes(e.target.value);
                    setPolicyFeedback(null);
                  }}
                  className="w-36 rounded-xl border border-slate-200 bg-[#F4F6F5] px-3 py-2 text-sm font-medium text-slate-900 tabular-nums focus:border-[#00753A] focus:bg-white focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={policyLoading || policySaving}
                className="rounded-xl bg-[#00753A] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#005E2E] disabled:opacity-50"
              >
                {policySaving ? 'Guardando...' : 'Guardar política'}
              </button>
            </div>
          </div>

          {policyFeedback && (
            <p
              role={policyFeedback.type === 'error' ? 'alert' : undefined}
              className={`mt-3 rounded-xl px-3.5 py-2 text-xs font-medium ${
                policyFeedback.type === 'ok'
                  ? 'bg-[#E2EFE6] text-[#1B432C]'
                  : 'bg-[#FDF7F7] text-[#9E2A2B]'
              }`}
            >
              {policyFeedback.text}
            </p>
          )}
        </form>
      )}

      {profile?.rol === 'Administrador' && (
        <div className="rounded-3xl border-0 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
          <div className="mb-4 flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Gestión de Usuarios y Roles (RBAC)
              </h3>
              <p className="text-xs text-slate-500">
                Asigna roles y delimita las instalaciones visibles para cada Encargado de cultivo
              </p>
            </div>
            <span className="inline-flex self-start rounded-full bg-[#F4F6F5] px-3 py-1 text-xs font-semibold text-slate-700 tabular-nums sm:self-auto">
              {hasActiveUserFilter
                ? `${filteredUsers.length} de ${usersList.length} usuarios`
                : `${usersList.length} ${usersList.length === 1 ? 'usuario' : 'usuarios'}`}
            </span>
          </div>

          {usersList.length > 0 && (
            <div className="mb-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <div className="flex flex-1 items-center gap-2 rounded-xl bg-[#F4F6F5] px-3.5 py-2 focus-within:bg-[#ECF0EE]">
                <Search className="h-4 w-4 shrink-0 text-slate-400" strokeWidth={2} />
                <input
                  type="text"
                  value={userSearchQuery}
                  onChange={(e) => setUserSearchQuery(e.target.value)}
                  placeholder="Buscar por nombre, correo, rol o instalación..."
                  aria-label="Buscar usuarios"
                  className="min-w-0 flex-1 bg-transparent text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:outline-none"
                />
                {userSearchQuery.length > 0 && (
                  <button
                    type="button"
                    aria-label="Limpiar texto de búsqueda"
                    onClick={() => setUserSearchQuery('')}
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-700"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="w-full sm:w-44">
                <CustomSelect
                  value={userRoleFilter}
                  ariaLabel="Filtrar por rol"
                  onChange={(val) => setUserRoleFilter(val as 'ALL' | UserRole)}
                  options={[
                    { value: 'ALL', label: 'Todos' },
                    { value: 'Administrador', label: 'Admin' },
                    { value: 'Supervisor', label: 'Supervisor' },
                    { value: 'Encargado de cultivo', label: 'Encargado' },
                  ]}
                />
              </div>

              {hasActiveUserFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setUserSearchQuery('');
                    setUserRoleFilter('ALL');
                  }}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#F4F6F5] px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-200/70"
                >
                  <X className="h-3.5 w-3.5" />
                  Limpiar
                </button>
              )}
            </div>
          )}

          {rbacFeedback && (
            <p
              role={rbacFeedback.type === 'error' ? 'alert' : 'status'}
              className={`mb-4 rounded-2xl border-0 px-4 py-2.5 text-xs font-medium ${
                rbacFeedback.type === 'ok'
                  ? 'bg-[#E2EFE6] text-[#1B432C]'
                  : 'bg-[#FDF7F7] text-[#9E2A2B]'
              }`}
            >
              {rbacFeedback.text}
            </p>
          )}

          {usersLoading && usersList.length === 0 ? (
            <div className="space-y-2.5">
              {[1, 2, 3].map((idx) => (
                <div key={idx} className="h-12 animate-pulse rounded-2xl bg-slate-100" />
              ))}
            </div>
          ) : usersList.length === 0 ? (
            <p className="rounded-2xl border-0 bg-[#F4F6F5] px-4 py-6 text-center text-sm text-slate-500">
              No hay usuarios registrados para administrar.
            </p>
          ) : filteredUsers.length === 0 ? (
            <p className="rounded-2xl border-0 bg-[#F4F6F5] px-4 py-6 text-center text-sm text-slate-500">
              No se encontraron usuarios que coincidan con la búsqueda
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="bg-slate-50/70 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                    <th className="px-4 py-3">Usuario</th>
                    <th className="px-4 py-3">Rol</th>
                    <th className="px-4 py-3">Instalaciones asignadas</th>
                    <th className="px-4 py-3 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.map((u) => {
                    const draft = usersDrafts[u.uid] ?? {
                      rol: u.rol,
                      instalaciones_asignadas: u.instalaciones_asignadas,
                    };
                    const isSelf = u.uid === profile.uid;
                    const isSaving = savingUserUid === u.uid;
                    const hasRoleChange = draft.rol !== u.rol;
                    const hasAssignmentsChange =
                      draft.rol === 'Encargado de cultivo' &&
                      !sameStringSet(draft.instalaciones_asignadas, u.instalaciones_asignadas);
                    const hasChanges = hasRoleChange || hasAssignmentsChange;

                    return (
                      <tr key={u.uid} className="align-top hover:bg-slate-50/70">
                        <td className="px-4 py-3.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-semibold text-slate-900">
                              {u.nombre}
                            </span>
                            {isSelf && (
                              <span className="rounded-full bg-[#E2EFE6] px-2 py-0.5 text-[10px] font-semibold text-[#1B432C]">
                                Tu cuenta
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500">{u.email}</p>
                        </td>

                        <td className="min-w-[210px] px-4 py-3.5">
                          <CustomSelect
                            value={draft.rol}
                            disabled={isSelf || isSaving}
                            onChange={(nextRol) => {
                              setRbacFeedback(null);
                              setUsersDrafts((prev) => ({
                                ...prev,
                                [u.uid]: {
                                  ...(prev[u.uid] ?? draft),
                                  rol: nextRol as UserRole,
                                },
                              }));
                            }}
                            options={USER_ROLES.map((r) => ({
                              value: r,
                              label: r,
                            }))}
                          />
                        </td>

                        <td className="px-4 py-3.5">
                          {draft.rol === 'Encargado de cultivo' ? (
                            instalaciones.length === 0 ? (
                              <span className="text-xs text-slate-500">
                                No hay instalaciones registradas.
                              </span>
                            ) : (
                              <InstallationMultiSelect
                                instalaciones={instalaciones}
                                selectedIds={draft.instalaciones_asignadas}
                                disabled={isSaving}
                                onToggle={(idSistema) =>
                                  handleToggleUserInstallation(u.uid, idSistema)
                                }
                                onClear={() => handleClearUserInstallations(u.uid)}
                              />
                            )
                          ) : (
                            <span className="inline-flex rounded-full bg-[#DCE7E1] px-3 py-1 text-xs font-semibold text-[#1D3B2C]">
                              Acceso global
                            </span>
                          )}
                        </td>

                        <td className="whitespace-nowrap px-4 py-3.5 text-right">
                          <button
                            type="button"
                            disabled={!hasChanges || savingUserUid !== null}
                            onClick={() => void handleSaveUserRbac(u)}
                            className="rounded-full bg-[#00753A] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#00612F] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {isSaving ? 'Guardando...' : 'Guardar'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* BLOQUE 1: 4 TARJETAS KPI TONALES */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-3xl bg-[#DCE7E1] p-5">
          <div className="flex items-center justify-between">
            <span className="rounded-full bg-[#C4D6CC] px-3 py-1 text-xs font-semibold text-[#1D3B2C]">
              Bitácora inmutable
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#C4D6CC] text-[#1D3B2C]">
              <FileKey2 className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-4 text-2xl font-bold text-[#1D3B2C] tabular-nums">{auditLogs.length}</p>
          <p className="mt-1 text-xs font-medium text-[#1D3B2C]/80">Eventos auditados</p>
        </div>

        <div className={`rounded-3xl p-5 ${allIntact ? 'bg-[#E2EFE6]' : 'bg-[#FDF7F7]'}`}>
          <div className="flex items-center justify-between">
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                allIntact ? 'bg-[#C9E0D1] text-[#1B432C]' : 'bg-[#FAD5CE] text-[#5C1D16]'
              }`}
            >
              HMAC-SHA-256 en servidor
            </span>
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full ${
                allIntact ? 'bg-[#C9E0D1] text-[#1B432C]' : 'bg-[#FAD5CE] text-[#5C1D16]'
              }`}
            >
              {allIntact ? (
                <ShieldCheck className="h-4 w-4" />
              ) : (
                <ShieldAlert className="h-4 w-4" />
              )}
            </span>
          </div>
          <p
            className={`mt-4 text-2xl font-bold tabular-nums ${
              allIntact ? 'text-[#1B432C]' : 'text-[#9E2A2B]'
            }`}
          >
            {integrityPct}% · {verifiedCount}/{mediciones.length}
          </p>
          <p
            className={`mt-1 text-xs font-medium ${
              allIntact ? 'text-[#1B432C]/80' : 'text-[#9E2A2B]/80'
            }`}
          >
            Integridad de mediciones
          </p>
        </div>

        <div className="rounded-3xl bg-[#D3DBC7]/70 p-5">
          <div className="flex items-center justify-between">
            <span className="rounded-full bg-[#C0CCA9] px-3 py-1 text-xs font-semibold text-[#2F3E22]">
              PBKDF2 + AES-GCM
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#C0CCA9] text-[#2F3E22]">
              <Lock className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-4 text-2xl font-bold text-[#2F3E22] tabular-nums">
            {encryptedCount}/{instalaciones.length}
          </p>
          <p className="mt-1 text-xs font-medium text-[#2F3E22]/80">Cifrado en reposo 256-bit</p>
        </div>

        <div className="rounded-3xl bg-[#F3E5D8] p-5">
          <div className="flex items-center justify-between">
            <span className="rounded-full bg-[#E6CEB8] px-3 py-1 text-xs font-semibold text-[#5C3419]">
              RBAC Activo
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E6CEB8] text-[#5C3419]">
              <UserCheck className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-4 truncate text-base font-bold text-[#5C3419]">
            {profile?.rol ?? 'Sin rol'}
          </p>
          <p className="mt-1 truncate text-xs font-medium text-[#5C3419]/80">
            {profile?.email ?? 'Sesión verificada'}
          </p>
        </div>
      </div>

      {/* BLOQUE 2: VERIFICACIÓN CRIPTOGRÁFICA EN VIVO (2 COLUMNAS) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Izquierda: Evidencia AES-GCM */}
        <div className="space-y-4 rounded-3xl border-0 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[#E2EFE6] text-[#1B432C]">
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Evidencia de Cifrado en Reposo (AES-GCM)
              </h3>
              <p className="text-xs text-slate-500">
                Datos sensibles cifrados en Firestore y descifrados vía servidor autorizado
              </p>
            </div>
          </div>

          {instalaciones.length === 0 ? (
            <p className="text-sm text-slate-500">No hay instalaciones registradas.</p>
          ) : (
            <div className="custom-scrollbar max-h-[340px] space-y-3 overflow-y-auto pr-1">
              {instalaciones.map((inst) => (
                <div key={inst.id} className="space-y-2 rounded-2xl bg-[#F4F6F5] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-900 tabular-nums">
                      {inst.id_sistema} · {inst.nombre}
                    </p>
                    <span className="rounded-full bg-[#E2EFE6] px-2.5 py-0.5 text-[11px] font-semibold text-[#1B432C]">
                      Descifrado autorizado
                    </span>
                  </div>
                  <p className="text-xs text-slate-700">
                    <span className="font-medium text-slate-500">Ubicación legible:</span>{' '}
                    {inst.ubicacion_descifrada ?? 'No disponible'}
                  </p>
                  <p className="truncate text-[11px] text-slate-500 tabular-nums">
                    <span className="font-medium text-slate-600">Ubicación cifrada:</span>{' '}
                    {inst.ubicacion_cifrada}
                  </p>
                  <p className="truncate text-[11px] text-slate-500 tabular-nums">
                    <span className="font-medium text-slate-600">Token cifrado:</span>{' '}
                    {inst.token_dispositivo_cifrado}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Derecha: Verificador de Firmas SHA-256 */}
        <div className="space-y-4 rounded-3xl border-0 bg-white p-6 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[#DCE7E1] text-[#1D3B2C]">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Verificador de Autenticidad HMAC-SHA-256
              </h3>
              <p className="text-xs text-slate-500">
                Validación criptográfica en servidor con secreto HMAC y timingSafeEqual
              </p>
            </div>
          </div>

          {mediciones.length === 0 ? (
            <p className="text-sm text-slate-500">No hay lecturas registradas.</p>
          ) : (
            <div className="custom-scrollbar max-h-[340px] space-y-2.5 overflow-y-auto pr-1">
              {mediciones.map((m) => {
                const isValid = integrityMap[m.id] !== false;
                return (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-3 rounded-2xl bg-[#F4F6F5] px-4 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-900 tabular-nums">
                        {m.id_sensor} · {m.valor} {m.unidad === 'Lmin' ? 'L/min' : m.unidad}
                      </p>
                      <p
                        title={m.hash_integridad}
                        className="mt-0.5 truncate text-xs text-slate-500 tabular-nums"
                      >
                        {m.hash_integridad}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          isValid
                            ? 'bg-[#E2EFE6] text-[#1B432C]'
                            : 'bg-[#FDF7F7] text-[#9E2A2B]'
                        }`}
                      >
                        {isValid ? (
                          <>
                            <CheckCircle2 className="h-3 w-3" />
                            Auténtica · HMAC válido
                          </>
                        ) : (
                          <>
                            <ShieldAlert className="h-3 w-3" />
                            Alteración detectada
                          </>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyHash(m.id, m.hash_integridad)}
                        aria-label="Copiar firma HMAC-SHA-256"
                        className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-slate-500 transition-colors hover:text-[#00753A]"
                      >
                        {copiedId === m.id ? (
                          <Check className="h-3.5 w-3.5 text-[#00753A]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
              {hasMoreMed && (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    disabled={loadingMoreMed}
                    onClick={() => void handleLoadMoreMediciones()}
                    className="inline-flex items-center gap-2 rounded-full bg-[#F4F6F5] px-4 py-2 text-xs font-semibold text-[#1B432C] transition-colors hover:bg-[#E2EFE6] disabled:opacity-50"
                  >
                    {loadingMoreMed ? 'Cargando...' : 'Cargar más mediciones'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* BLOQUE 3: BITÁCORA INMUTABLE DE AUDITORÍA (audit_logs) */}
      <div className="rounded-3xl border-0 bg-white shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
        <div className="flex flex-col justify-between gap-3 px-6 py-4 lg:flex-row lg:items-center">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Bitácora Inmutable de Auditoría ({filteredLogs.length})
            </h3>
            <p className="text-xs text-slate-500">
              Registro cronológico protegido contra modificaciones o eliminaciones
            </p>
          </div>

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="w-full sm:w-64">
              <CustomSelect
                value={actionFilter}
                onChange={(val) => {
                  setActionFilter(val);
                  setCurrentPage(1);
                }}
                options={[
                  { value: 'ALL', label: 'Todas las acciones' },
                  ...uniqueActions.map((acc) => ({
                    value: acc,
                    label: `${ACTION_LABELS[acc] ?? acc} · ${acc}`,
                  })),
                ]}
              />
            </div>

            <div className="flex w-full items-center gap-2 rounded-2xl border-0 bg-[#F4F6F5] px-3.5 py-2 transition-all focus-within:bg-white focus-within:shadow-xs sm:w-64">
              <Search className="h-4 w-4 shrink-0 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Buscar usuario o detalle..."
                aria-label="Buscar en bitácora"
                className="w-full border-0 bg-transparent text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Limpiar búsqueda"
                  className="rounded-full p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full table-fixed border-collapse text-left text-sm">
            <colgroup>
              <col className="w-[16%]" />
              <col className="w-[20%]" />
              <col className="w-[20%]" />
              <col className="w-[28%]" />
              <col className="w-[16%]" />
            </colgroup>
            <thead>
              <tr className="bg-slate-50/70 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                <th className="px-5 py-3">Fecha y hora</th>
                <th className="px-5 py-3">Acción</th>
                <th className="px-5 py-3">Usuario / Rol</th>
                <th className="px-5 py-3">Detalle</th>
                <th className="px-5 py-3 text-right">Firma HMAC-SHA-256</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-sm text-slate-500">
                    No hay eventos registrados para los filtros actuales.
                  </td>
                </tr>
              ) : (
                filteredLogs
                  .slice(
                    (Math.min(currentPage, Math.max(1, Math.ceil(filteredLogs.length / PAGE_SIZE))) -
                      1) *
                      PAGE_SIZE,
                    Math.min(currentPage, Math.max(1, Math.ceil(filteredLogs.length / PAGE_SIZE))) *
                      PAGE_SIZE,
                  )
                  .map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td
                      title={log.timestamp}
                      className="truncate whitespace-nowrap px-5 py-3 text-xs text-slate-600 tabular-nums"
                    >
                      {formatEditorialDateTime(log.timestamp)}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${getActionBadgeClass(
                            log.accion,
                          )}`}
                        >
                          {ACTION_LABELS[log.accion] ?? log.accion}
                        </span>
                        {localOnlyIds.has(log.id ?? log.hash_evento) && (
                          <span className="inline-flex rounded-full bg-[#F3E5D8] px-2 py-0.5 text-[10px] font-semibold text-[#5C3419]">
                            Buffer local
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="truncate px-5 py-3 text-xs text-slate-700">
                      <span className="font-medium text-slate-900">{log.email}</span>
                      <span className="block text-[11px] text-slate-500">{log.rol}</span>
                    </td>
                    <td
                      className="truncate px-5 py-3 text-xs text-slate-600"
                      title={formatAuditDetail(log.detalle)}
                    >
                      {formatAuditDetail(log.detalle)}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex flex-col items-end gap-0.5">
                        <span
                          title={log.hash_evento}
                          className="inline-block max-w-[7.5rem] truncate text-xs text-slate-500 tabular-nums"
                        >
                          {log.hash_evento}
                        </span>
                        {log.id && !localOnlyIds.has(log.id) && log.id in auditIntegrityMap && (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              auditIntegrityMap[log.id]
                                ? 'bg-[#E2EFE6] text-[#1B432C]'
                                : 'bg-[#FDF7F7] text-[#9E2A2B]'
                            }`}
                          >
                            {auditIntegrityMap[log.id] ? 'HMAC válido' : 'Alterado'}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {filteredLogs.length > 0 && (() => {
          const totalPages = Math.max(1, Math.ceil(filteredLogs.length / PAGE_SIZE));
          const safePage = Math.min(currentPage, totalPages);
          return (
            <div className="flex flex-col items-center justify-between gap-3 px-6 py-3.5 text-xs text-slate-600 sm:flex-row">
              <p className="tabular-nums">
                Mostrando {(safePage - 1) * PAGE_SIZE + 1}–
                {Math.min(safePage * PAGE_SIZE, filteredLogs.length)} de {filteredLogs.length}{' '}
                eventos
              </p>
              <div className="inline-flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-full border-0 bg-[#F4F6F5] px-3.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-[#E2EFE6] hover:text-[#1B432C] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Anterior
                </button>
                <span className="px-1 font-medium tabular-nums">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-full border-0 bg-[#F4F6F5] px-3.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-[#E2EFE6] hover:text-[#1B432C] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Siguiente
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
                {hasMoreAudit && (
                  <button
                    type="button"
                    disabled={loadingMoreAudit}
                    onClick={() => void handleLoadMoreAuditLogs()}
                    className="inline-flex items-center gap-1 rounded-full border-0 bg-[#E2EFE6] px-3.5 py-1.5 text-xs font-semibold text-[#1B432C] transition-colors hover:bg-[#C9E0D1] disabled:opacity-50"
                  >
                    {loadingMoreAudit ? 'Cargando...' : 'Cargar más'}
                  </button>
                )}
              </div>
            </div>
          );
        })()}
      </div>
    </section>
  );
}
