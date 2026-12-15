import { useLayoutEffect, useRef } from "react";

export const QUEUES: { id: number | undefined; label: string }[] = [
  { id: undefined, label: "Todas" },
  { id: 420, label: "Solo/Duo" },
  { id: 440, label: "Flex" },
  { id: 400, label: "Normal" },
  { id: 450, label: "ARAM" },
];

export function QueueTabs({
  value,
  onChange,
}: {
  value: number | undefined;
  onChange: (queue: number | undefined) => void;
}) {
  return <SlidingTabs label="Fila" options={QUEUES} value={value} onChange={onChange} />;
}

// Controle segmentado com a "pilula" deslizando entre as abas
// (transitions.dev: Tabs sliding).
export function SlidingTabs<T>({
  label,
  options,
  value,
  onChange,
  className = "",
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const firstPaint = useRef(true);

  useLayoutEffect(() => {
    const bar = barRef.current;
    const pill = pillRef.current;
    if (!bar || !pill) return;

    const moveTo = (animate: boolean) => {
      const tab = bar.querySelector<HTMLButtonElement>('.t-tab[aria-selected="true"]');
      if (!tab) return;
      if (!animate) {
        const prev = pill.style.transition;
        pill.style.transition = "none";
        pill.style.transform = `translateX(${tab.offsetLeft}px)`;
        pill.style.width = `${tab.offsetWidth}px`;
        void pill.offsetWidth;
        pill.style.transition = prev;
      } else {
        pill.style.transform = `translateX(${tab.offsetLeft}px)`;
        pill.style.width = `${tab.offsetWidth}px`;
      }
    };

    moveTo(!firstPaint.current);
    firstPaint.current = false;

    const onResize = () => moveTo(false);
    window.addEventListener("resize", onResize);
    // A fonte variavel pode carregar depois e mudar a largura das abas.
    document.fonts?.ready.then(() => moveTo(false));
    return () => window.removeEventListener("resize", onResize);
  }, [value]);

  return (
    <div className={`t-tabs ${className}`} role="tablist" aria-label={label} ref={barRef}>
      <span className="t-tabs-pill" aria-hidden="true" ref={pillRef} />
      {options.map((q) => (
        <button
          key={q.label}
          className="t-tab"
          role="tab"
          aria-selected={q.id === value}
          onClick={() => q.id !== value && onChange(q.id)}
        >
          {q.label}
        </button>
      ))}
    </div>
  );
}
