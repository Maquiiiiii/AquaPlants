import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

interface AnimatedHeightPanelProps {
  children: ReactNode;
  className?: string;
}

export default function AnimatedHeightPanel({
  children,
  className = '',
}: AnimatedHeightPanelProps) {
  const innerRef = useRef<HTMLDivElement | null>(null);
  const fallbackTimerRef = useRef<number | null>(null);
  const [height, setHeight] = useState<number | undefined>(undefined);
  const [canAnimate, setCanAnimate] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);

  useLayoutEffect(() => {
    const innerEl = innerRef.current;
    if (!innerEl) return;

    const initialHeight = Math.ceil(innerEl.getBoundingClientRect().height);
    setHeight((prev) => (prev === initialHeight ? prev : initialHeight));

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let raf1 = 0;
    let raf2 = 0;
    if (!prefersReduced) {
      raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setCanAnimate(true);
        });
      });
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const nextHeight = Math.ceil(entry.contentRect.height);

      setHeight((prev) => {
        if (prev === nextHeight) return prev;
        if (prev !== undefined && !prefersReduced) {
          if (fallbackTimerRef.current !== null) {
            window.clearTimeout(fallbackTimerRef.current);
          }
          setIsTransitioning(true);
          fallbackTimerRef.current = window.setTimeout(() => {
            setIsTransitioning(false);
            fallbackTimerRef.current = null;
          }, 300);
        }
        return nextHeight;
      });
    });

    observer.observe(innerEl);

    return () => {
      observer.disconnect();
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    };
  }, []);

  return (
    <div
      style={{
        height: height !== undefined ? `${height}px` : undefined,
        transition: canAnimate ? 'height 260ms cubic-bezier(0.16, 1, 0.3, 1)' : 'none',
      }}
      onTransitionEnd={(e) => {
        if (e.propertyName === 'height') {
          if (fallbackTimerRef.current !== null) {
            window.clearTimeout(fallbackTimerRef.current);
            fallbackTimerRef.current = null;
          }
          setIsTransitioning(false);
        }
      }}
      className={`${isTransitioning ? 'overflow-hidden' : 'overflow-visible'} ${className}`}
    >
      <div ref={innerRef}>{children}</div>
    </div>
  );
}
