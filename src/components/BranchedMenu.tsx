import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import './BranchedMenu.css';

export interface BranchedMenuItem<T extends string = string> {
  id?: string;
  value: T;
  label: string;
  icon?: ReactNode;
  badge?: number;
  dividerBefore?: boolean;
  children?: BranchedMenuItem<T>[];
}

export interface BranchedMenuProps<T extends string = string> {
  items: BranchedMenuItem<T>[];
  activeValue?: T;
  defaultOpen?: number[];
  onSelect?: (value: T) => void;
  color?: string;
  accentColor?: string;
  lineColor?: string;
  drawDuration?: number;
  foldDuration?: number;
  trunk?: number;
  indent?: number;
  radius?: number;
  rowHeight?: number;
  className?: string;
}

const PAD = 6;
const MARK = 16;
const EMPTY_KIDS: readonly BranchedMenuItem<never>[] = [];

export default function BranchedMenu<T extends string = string>({
  items,
  activeValue,
  defaultOpen = [0, 1, 2],
  onSelect,
  color = '#F4F6F5',
  accentColor = '#22C55E',
  lineColor = '#2B4C3B',
  drawDuration = 400,
  foldDuration = 300,
  trunk = 12,
  indent = 32,
  radius = 8,
  rowHeight = 36,
  className = '',
}: BranchedMenuProps<T>) {
  const visibleItems = items.filter((item) => item.children && item.children.length > 0);

  const [internalActive, setInternalActive] = useState<T | undefined>(() => {
    for (const group of visibleItems) {
      if (group.children && group.children.length > 0) {
        return group.children[0].value;
      }
    }
    return undefined;
  });

  const currentActive = activeValue ?? internalActive;

  const [openIndices, setOpenIndices] = useState<number[]>(defaultOpen);
  const [markerTop, setMarkerTop] = useState<number | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const headRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeGroupIndex = visibleItems.findIndex((group) =>
    group.children?.some((kid) => kid.value === currentActive),
  );

  useEffect(() => {
    const syncMarker = () => {
      if (activeGroupIndex < 0) {
        setMarkerTop(null);
        return;
      }
      const headEl = headRefs.current[activeGroupIndex];
      const navEl = navRef.current;
      if (!headEl || !navEl) return;
      setMarkerTop(headEl.offsetTop + Math.round((headEl.offsetHeight - MARK) / 2));
    };

    const rafId = window.requestAnimationFrame(syncMarker);
    const observer =
      typeof ResizeObserver !== 'undefined' && navRef.current
        ? new ResizeObserver(syncMarker)
        : null;
    if (observer && navRef.current) {
      observer.observe(navRef.current);
    }
    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [activeGroupIndex, openIndices, visibleItems.length]);

  const toggleGroup = (idx: number) => {
    setOpenIndices((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx],
    );
  };

  const handleSelect = (val: T) => {
    if (activeValue === undefined) {
      setInternalActive(val);
    }
    onSelect?.(val);
  };

  const r = Math.min(radius, rowHeight / 2 - 2);
  const endX = indent - 8;
  const rowY = (k: number) => PAD + k * rowHeight + rowHeight / 2;
  const branch = (k: number) =>
    `M ${trunk} ${rowY(k) - r} A ${r} ${r} 0 0 0 ${trunk + r} ${rowY(k)} H ${endX}`;
  const reach = (k: number) =>
    `M ${trunk} 0 V ${rowY(k) - r} A ${r} ${r} 0 0 0 ${trunk + r} ${rowY(k)} H ${endX}`;
  const length = (k: number) =>
    rowY(k) - r + (Math.PI * r) / 2 + (endX - trunk - r);

  const cssVars = {
    '--bm-ink': color,
    '--bm-accent': accentColor,
    '--bm-line': lineColor,
    '--bm-draw': `${drawDuration}ms`,
    '--bm-fold': `${foldDuration}ms`,
    '--bm-ease-out': 'cubic-bezier(0.23, 1, 0.32, 1)',
  } as CSSProperties;

  return (
    <nav
      ref={navRef}
      aria-label="Navegación principal"
      className={`branched-menu ${className}`.trim()}
      style={cssVars}
    >
      <span
        aria-hidden="true"
        className="branched-menu__marker"
        style={{
          opacity: markerTop !== null ? 1 : 0,
          top: `${markerTop ?? 0}px`,
        }}
      />

      {visibleItems.map((group, idx) => {
        const kids = group.children ?? (EMPTY_KIDS as readonly BranchedMenuItem<T>[]);
        const isOpen = openIndices.includes(idx);
        const svgHeight = kids.length * rowHeight + PAD * 2;
        const baseTrunk = `M ${trunk} 0 V ${rowY(kids.length - 1) - r}`;

        return (
          <Fragment key={group.id ?? group.value}>
            {group.dividerBefore && <hr className="branched-menu__divider" />}
            <div className="branched-menu__group">
              <button
                ref={(el) => {
                  headRefs.current[idx] = el;
                }}
                type="button"
                data-open={isOpen ? 'true' : 'false'}
                data-active={idx === activeGroupIndex ? 'true' : 'false'}
                aria-expanded={isOpen}
                onClick={() => toggleGroup(idx)}
                className="branched-menu__head"
              >
                <span className="branched-menu__label">{group.label}</span>
              </button>

              <div className="branched-menu__body" data-open={isOpen ? 'true' : 'false'}>
                <div className="branched-menu__fold">
                  <svg
                    aria-hidden="true"
                    className="branched-menu__svg"
                    width={indent}
                    height={svgHeight}
                    viewBox={`0 0 ${indent} ${svgHeight}`}
                    fill="none"
                  >
                    <path
                      d={baseTrunk}
                      stroke="var(--bm-line)"
                      strokeWidth={1.5}
                      strokeLinecap="round"
                      fill="none"
                    />
                    {kids.map((kid, k) => (
                      <path
                        key={kid.id ?? kid.value}
                        d={branch(k)}
                        stroke="var(--bm-line)"
                        strokeWidth={1.5}
                        strokeLinecap="round"
                        fill="none"
                      />
                    ))}
                    {kids.map((kid, k) => {
                      const len = length(k);
                      return (
                        <path
                          key={`reach-${kid.id ?? kid.value}`}
                          d={reach(k)}
                          className="branched-menu__reach"
                          stroke="var(--bm-accent)"
                          strokeWidth={1.75}
                          strokeLinecap="round"
                          fill="none"
                          style={{
                            strokeDasharray: len,
                            strokeDashoffset: kid.value === currentActive ? 0 : len,
                          }}
                        />
                      );
                    })}
                  </svg>

                  <div
                    className="branched-menu__list"
                    style={{ paddingLeft: `${indent}px` }}
                  >
                    {kids.map((kid) => {
                      const isActive = kid.value === currentActive;
                      return (
                        <button
                          key={kid.id ?? kid.value}
                          type="button"
                          data-active={isActive ? 'true' : 'false'}
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => handleSelect(kid.value)}
                          className="branched-menu__item"
                          style={{ height: `${rowHeight}px` }}
                        >
                          {kid.icon && (
                            <span className="branched-menu__icon">{kid.icon}</span>
                          )}
                          <span className="branched-menu__label">{kid.label}</span>
                          {typeof kid.badge === 'number' && kid.badge > 0 && (
                            <span className="branched-menu__badge">{kid.badge}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </Fragment>
        );
      })}
    </nav>
  );
}
