import { useState } from "react";

// Imagem quadrada do Data Dragon. Se o arquivo nao existir (ex.: item antigo
// que saiu do jogo), mostra so o quadro vazio em vez de um icone quebrado.
export function Icon({
  src,
  title,
  size,
  className = "",
  rounded = false,
}: {
  src: string | null;
  title?: string;
  size: number;
  className?: string;
  rounded?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size };
  const cls = `icon ${rounded ? "icon--round" : ""} ${className}`;

  if (!src || broken) {
    return <span className={`${cls} icon--empty`} style={style} title={title} aria-hidden={!title} />;
  }
  return (
    <img
      className={cls}
      style={style}
      src={src}
      alt={title ?? ""}
      title={title}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      onError={() => setBroken(true)}
    />
  );
}
