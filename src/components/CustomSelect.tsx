import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface CustomSelectOption {
  value: string;
  label: string;
  code?: string;
  group?: string;
}

interface CustomSelectProps {
  id?: string;
  value: string;
  onChange: (nextValue: string) => void;
  options: CustomSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  hasError?: boolean;
  ariaLabel?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptySearchText?: string;
}

interface MenuPosition {
  top: number;
  left: number;
  width: number;
  openUpward: boolean;
}

function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export default function CustomSelect({
  id,
  value,
  onChange,
  options,
  placeholder = 'Selecciona una opción',
  disabled = false,
  hasError = false,
  ariaLabel,
  searchable = false,
  searchPlaceholder = 'Buscar...',
  emptySearchText,
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const [isRendered, setIsRendered] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedOption = options.find((opt) => opt.value === value);

  const filteredOptions = useMemo(() => {
    if (!searchable) return options;
    const normalizedQuery = normalizeSearchText(searchQuery.trim());
    if (!normalizedQuery) return options;

    return options.filter((opt) => {
      const labelMatch = normalizeSearchText(opt.label).includes(normalizedQuery);
      const codeMatch = opt.code
        ? normalizeSearchText(opt.code).includes(normalizedQuery)
        : false;
      const groupMatch = opt.group
        ? normalizeSearchText(opt.group).includes(normalizedQuery)
        : false;
      return labelMatch || codeMatch || groupMatch;
    });
  }, [options, searchable, searchQuery]);

  const closeMenu = useCallback(() => {
    setOpen(false);
    setSearchQuery('');
    setHighlightedIndex(0);
  }, []);

  const selectOption = useCallback(
    (nextVal: string) => {
      onChange(nextVal);
      closeMenu();
    },
    [onChange, closeMenu],
  );

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const estimatedMenuHeight = Math.min(
      searchable ? 290 : 240,
      Math.max(searchable ? 92 : 48, filteredOptions.length * 38 + (searchable ? 56 : 16)),
    );
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUpward = spaceBelow < estimatedMenuHeight && spaceAbove > spaceBelow;

    setMenuPos({
      top: openUpward ? rect.top - 6 : rect.bottom + 6,
      left: rect.left,
      width: rect.width,
      openUpward,
    });
  }, [filteredOptions.length, searchable]);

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
    if (searchable) {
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
  }, [open, searchable, closeMenu, updatePosition]);

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === 'Enter') {
      if (open) {
        event.preventDefault();
        closeMenu();
      }
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (options.length === 0) return;
      const currentIdx = options.findIndex((o) => o.value === value);
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const nextIdx =
        currentIdx === -1
          ? 0
          : (currentIdx + delta + options.length) % options.length;
      onChange(options[nextIdx].value);
    }
  };

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu();
      triggerRef.current?.focus();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filteredOptions.length === 0) return;
      setHighlightedIndex((prev) => (prev + 1) % filteredOptions.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filteredOptions.length === 0) return;
      setHighlightedIndex(
        (prev) => (prev - 1 + filteredOptions.length) % filteredOptions.length,
      );
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (filteredOptions.length === 0) return;
      const targetIdx = Math.min(highlightedIndex, filteredOptions.length - 1);
      const targetOpt = filteredOptions[targetIdx];
      if (targetOpt) {
        selectOption(targetOpt.value);
        triggerRef.current?.focus();
      }
    }
  };

  const safeHighlightedIndex =
    filteredOptions.length > 0
      ? Math.min(highlightedIndex, filteredOptions.length - 1)
      : 0;

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          if (open) {
            closeMenu();
          } else {
            setHighlightedIndex(0);
            setOpen(true);
          }
        }}
        onKeyDown={handleTriggerKeyDown}
        className={`flex w-full items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium outline-none transition-colors focus:outline-none disabled:cursor-not-allowed disabled:opacity-55 ${
          hasError
            ? 'border border-red-500 bg-red-50/40 text-slate-900'
            : 'border-0 bg-[#F4F6F5] text-slate-800 hover:bg-[#ECF0EE]'
        }`}
      >
        <span className={`min-w-0 flex-1 truncate ${selectedOption ? 'text-slate-800' : 'text-slate-400'}`}>
          {selectedOption ? (
            selectedOption.code ? (
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  title={selectedOption.code}
                  className="max-w-[5.5rem] shrink-0 truncate font-mono text-xs tracking-tight text-slate-400 tabular-nums"
                >
                  {selectedOption.code}
                </span>
                <span className="min-w-0 flex-1 truncate">{selectedOption.label}</span>
              </span>
            ) : (
              selectedOption.label
            )
          ) : (
            placeholder
          )}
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
            className={`z-[9999] flex flex-col overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-xl ${
              menuPos.openUpward ? 'origin-bottom' : 'origin-top'
            } ${isClosing ? 'dropdown-panel-exit' : 'dropdown-panel-enter'} ${
              searchable ? 'max-h-72' : 'max-h-60'
            }`}
          >
            {searchable && (
              <div className="sticky top-0 z-10 bg-white px-2.5 pt-2.5 pb-1.5">
                <div className="flex items-center gap-2 rounded-xl bg-[#F4F6F5] px-3 py-1.5 focus-within:bg-[#ECF0EE]">
                  <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={2} />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setHighlightedIndex(0);
                    }}
                    onKeyDown={handleSearchKeyDown}
                    placeholder={searchPlaceholder}
                    aria-label={searchPlaceholder}
                    className="min-w-0 flex-1 bg-transparent text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:outline-none"
                  />
                  {searchQuery.length > 0 && (
                    <button
                      type="button"
                      aria-label="Limpiar búsqueda"
                      onClick={() => {
                        setSearchQuery('');
                        setHighlightedIndex(0);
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

            <ul
              role="listbox"
              className="custom-scrollbar flex-1 overflow-y-auto py-1.5"
            >
              {filteredOptions.length === 0 ? (
                <li className="px-3.5 py-3 text-center text-xs text-slate-400">
                  {searchable && searchQuery.trim().length > 0
                    ? emptySearchText ?? `No se encontraron resultados para «${searchQuery.trim()}»`
                    : 'Sin opciones disponibles'}
                </li>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = searchable && idx === safeHighlightedIndex;
                  const prevGroup = idx > 0 ? filteredOptions[idx - 1].group : undefined;
                  const showGroupHeader = Boolean(opt.group && opt.group !== prevGroup);

                  return (
                    <li key={opt.value} role="none">
                      {showGroupHeader && (
                        <div
                          role="presentation"
                          className="px-3.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400"
                        >
                          {opt.group}
                        </div>
                      )}
                      <button
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => {
                          if (searchable) setHighlightedIndex(idx);
                        }}
                        onClick={() => selectOption(opt.value)}
                        className={`flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-sm transition-colors ${
                          isSelected
                            ? 'bg-[#E2EFE6] font-semibold text-[#1B432C]'
                            : isHighlighted
                              ? 'bg-slate-100/80 text-slate-900'
                              : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className="min-w-0 flex-1">
                          {opt.code ? (
                            <span className="flex min-w-0 items-center gap-2.5">
                              <span
                                title={opt.code}
                                className={`max-w-[5.5rem] shrink-0 truncate font-mono text-xs tracking-tight tabular-nums ${
                                  isSelected ? 'text-[#1B432C]/75' : 'text-slate-400'
                                }`}
                              >
                                {opt.code}
                              </span>
                              <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                            </span>
                          ) : (
                            <span className="block truncate">{opt.label}</span>
                          )}
                        </span>
                        {isSelected && (
                          <Check className="h-4 w-4 shrink-0 text-[#1B432C]" strokeWidth={2} />
                        )}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </div>,
          document.body,
        )}
    </div>
  );
}
