import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

interface TabsContextValue {
  value: string;
  setValue: (value: string) => void;
  baseId: string;
}

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabsContext() {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error("Tabs components must be used within <Tabs>");
  return ctx;
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const handler = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  return reduced;
}

interface TabsProps {
  value: string;
  onValueChange: (value: string) => void;
  children: ReactNode;
  className?: string;
}

export function Tabs({ value, onValueChange, children, className = "" }: TabsProps) {
  const rawId = useId();
  const baseId = useMemo(
    () => rawId.replace(/[^a-zA-Z0-9_-]/g, "") || "tabs",
    [rawId]
  );
  const ctx = useMemo(
    () => ({ value, setValue: onValueChange, baseId }),
    [value, onValueChange, baseId]
  );

  return (
    <TabsContext.Provider value={ctx}>
      <div className={className}>{children}</div>
    </TabsContext.Provider>
  );
}

interface TabListProps {
  children: ReactNode;
  className?: string;
}

export function TabList({ children, className = "" }: TabListProps) {
  const { value } = useTabsContext();
  const prefersReducedMotion = usePrefersReducedMotion();
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [indicator, setIndicator] = useState({ x: 0, scaleX: 0 });

  // Re-measure synchronously whenever the active tab changes.
  // useLayoutEffect runs before paint so the indicator's new transform is
  // committed in the same frame — no visible flicker, no extra render.
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const active = content.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!active) return;

    const x = active.offsetLeft;
    const w = active.offsetWidth;
    const total = content.offsetWidth;
    if (w > 0 && total > 0) {
      setIndicator({ x, scaleX: w / total });
    }
  }, [value]);

  // Re-measure on resize or when a tab's label changes (e.g., counts update).
  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const recalc = () => {
      const active = content.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!active) return;
      const x = active.offsetLeft;
      const w = active.offsetWidth;
      const total = content.offsetWidth;
      if (w > 0 && total > 0) {
        setIndicator({ x, scaleX: w / total });
      }
    };
    const ro = new ResizeObserver(recalc);
    ro.observe(content);
    content.querySelectorAll('[role="tab"]').forEach((t) => ro.observe(t));
    return () => ro.disconnect();
  }, []);

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;

    const tabs = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="tab"]:not([disabled])'
      )
    );
    if (tabs.length === 0) return;

    let currentIndex = tabs.findIndex((tab) => tab === document.activeElement);
    if (currentIndex === -1) {
      currentIndex = tabs.findIndex(
        (tab) => tab.getAttribute("aria-selected") === "true"
      );
    }
    if (currentIndex === -1) currentIndex = 0;

    let nextIndex = currentIndex;
    switch (e.key) {
      case "ArrowRight":
        nextIndex = (currentIndex + 1) % tabs.length;
        break;
      case "ArrowLeft":
        nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = tabs.length - 1;
        break;
    }

    e.preventDefault();
    const nextTab = tabs[nextIndex];
    nextTab.focus();
    nextTab.click();
  };

  // Transform-only transition class — GPU-accelerated via will-change.
  const transitionClass = prefersReducedMotion
    ? ""
    : "transition-transform duration-150 ease-out will-change-transform";

  return (
    <div className={`relative ${className}`}>
      {/* Scroll wrapper — horizontal scroll on mobile, no visible scrollbar */}
      <div
        role="tablist"
        aria-orientation="horizontal"
        onKeyDown={handleKeyDown}
        className="overflow-x-auto whitespace-nowrap no-scrollbar px-2 pr-3 scroll-px-3 border-b border-[#30363d]"
      >
        {/* Content — sized to its own width so offsetWidth drives the indicator math */}
        <div
          ref={contentRef}
          className="relative flex items-center gap-1 sm:gap-3 text-xs sm:text-sm min-w-max"
        >
          {children}

          {/* Single shared sliding indicator — transform-only animation.
              width:100% × scaleX(activeTabWidth / contentWidth) = exact tab width.
              translate3d(offsetLeft) positions it under the active tab.
              origin-left ensures scaleX grows from the left edge. */}
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute bottom-0 left-0 h-0.5 w-full origin-left rounded-full bg-[#f78166] ${transitionClass}`}
            style={{
              transform: `translate3d(${indicator.x}px, 0, 0) scaleX(${indicator.scaleX})`,
            }}
          />
        </div>
      </div>

      {/* Subtle right-edge fade on narrow viewports — pointer-events-none so clicks pass through */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 w-4 bg-gradient-to-l from-[#0d1117]/90 to-transparent sm:hidden"
      />
    </div>
  );
}

interface TabProps {
  value: string;
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
  disabled?: boolean;
}

export function Tab({
  value,
  children,
  icon,
  className = "",
  disabled = false,
}: TabProps) {
  const { value: selectedValue, setValue, baseId } = useTabsContext();
  const selected = selectedValue === value;
  const tabId = `${baseId}-tab-${value}`;
  const panelId = `${baseId}-panel-${value}`;

  return (
    <button
      type="button"
      role="tab"
      id={tabId}
      aria-selected={selected}
      aria-controls={panelId}
      tabIndex={selected ? 0 : -1}
      disabled={disabled}
      onClick={() => setValue(value)}
      className={`group flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-2.5 min-h-[44px] transition-colors duration-150 ease-out shrink-0 whitespace-nowrap select-none rounded-t-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#58a6ff] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d1117] ${
        selected ? "text-white font-semibold" : "text-[#8b949e] hover:text-white"
      } ${disabled ? "opacity-50 cursor-not-allowed" : ""} ${className}`}
    >
      {icon}
      <span>{children}</span>
    </button>
  );
}

interface TabPanelsProps {
  children: ReactNode;
  className?: string;
}

export function TabPanels({ children, className = "" }: TabPanelsProps) {
  // No height animation, no layout measurements, no transition-all.
  // Panels switch instantly so the indicator animation is never blocked.
  return <div className={className}>{children}</div>;
}

interface TabPanelProps {
  value: string;
  children: ReactNode;
  className?: string;
}

export function TabPanel({ value, children, className = "" }: TabPanelProps) {
  const { value: selectedValue, baseId } = useTabsContext();
  const selected = selectedValue === value;
  const tabId = `${baseId}-tab-${value}`;
  const panelId = `${baseId}-panel-${value}`;

  return (
    <div
      role="tabpanel"
      id={panelId}
      aria-labelledby={tabId}
      hidden={!selected}
      className={className}
    >
      {children}
    </div>
  );
}