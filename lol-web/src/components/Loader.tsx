import { CSSProperties } from "react";

// Matrix dot loader do transitions.dev: 16 pontos, cada um com um atraso
// (--d, em ms) no mesmo ciclo de cor. A variante e so a tabela de atrasos.
const CORNERS = [0, 3, 12, 15];
const RING = [1, 2, 7, 11, 14, 13, 8, 4];
const INNER = [5, 6, 9, 10];
const TWINKLE = [7, 2, 11, 5, 14, 9, 0, 12, 3, 15, 6, 10, 13, 1, 8, 4];
const CYCLE = 1200; // igual a --matrix-cycle

type Variant = "scan" | "twinkle" | "orbit" | "pulse";

function dotStyle(variant: Variant, idx: number): CSSProperties | undefined {
  const col = idx % 4;
  let d: number | null = null;
  if (variant === "scan") d = col * (CYCLE / 10);
  else if (variant === "twinkle") d = TWINKLE[idx] * (CYCLE / 16);
  else if (variant === "orbit") {
    const k = RING.indexOf(idx);
    if (k === -1) return { animation: "none" }; // o centro fica parado sob o anel
    d = k * (CYCLE / 8);
  } else if (variant === "pulse") d = (INNER.includes(idx) ? 0 : 1) * (CYCLE * 0.16);
  return d === null ? undefined : ({ "--d": String(Math.round(d)) } as CSSProperties);
}

export function MatrixLoader({
  variant = "orbit",
  rounded = true,
  size = "sm",
  className = "",
}: {
  variant?: Variant;
  rounded?: boolean;
  size?: "sm" | "lg";
  className?: string;
}) {
  return (
    <span className={`t-matrix matrix--${size} ${className}`} data-variant={variant} aria-hidden="true">
      {Array.from({ length: 16 }, (_, idx) =>
        rounded && CORNERS.includes(idx) ? (
          <i key={idx} className="is-gap" />
        ) : (
          <i key={idx} style={dotStyle(variant, idx)} />
        ),
      )}
    </span>
  );
}

// Linha de status enquanto a pesquisa roda: loader + texto com brilho.
export function SearchStatus({ text }: { text: string }) {
  return (
    <p className="search-status" role="status" aria-live="polite">
      <MatrixLoader variant="orbit" size="lg" />
      <span className="t-shimmer" data-text={text}>
        {text}
      </span>
    </p>
  );
}
