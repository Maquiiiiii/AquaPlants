import { useEffect, useState } from 'react';

export function useAnimatedModal(isOpen: boolean, exitDelayMs = 200) {
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isClosing, setIsClosing] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      setIsClosing(false);
      return;
    }

    if (!shouldRender) return;
    setIsClosing(true);
    const timer = window.setTimeout(() => {
      setShouldRender(false);
      setIsClosing(false);
    }, exitDelayMs);
    return () => window.clearTimeout(timer);
  }, [isOpen, shouldRender, exitDelayMs]);

  return { shouldRender, isClosing };
}
