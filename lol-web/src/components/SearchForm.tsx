import { FormEvent, useEffect, useRef, useState } from "react";
import { PLATFORMS } from "../format";
import { MatrixLoader } from "./Loader";

export interface SearchTarget {
  riotId: string;
  platform: string;
}

// Aceita "nome#tag" e "nome-tag" (formato das URLs do op.gg).
export function normalizeRiotId(raw: string): string | null {
  const value = raw.trim();
  const sep = value.includes("#") ? value.lastIndexOf("#") : value.lastIndexOf("-");
  if (sep <= 0 || sep === value.length - 1) return null;
  const name = value.slice(0, sep).trim();
  const tag = value.slice(sep + 1).trim();
  if (name.length < 3 || name.length > 16 || tag.length < 3 || tag.length > 5) return null;
  return `${name}#${tag}`;
}

export function SearchForm({
  initial,
  onSearch,
  large = false,
  autoFocus = false,
  busy = false,
}: {
  initial?: SearchTarget;
  onSearch: (t: SearchTarget) => void;
  large?: boolean;
  autoFocus?: boolean;
  busy?: boolean;
}) {
  const [text, setText] = useState(initial?.riotId ?? "");
  const [platform, setPlatform] = useState(initial?.platform ?? "br1");
  const [error, setError] = useState<string | null>(null);
  const [shaking, setShaking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setText(initial?.riotId ?? "");
    setPlatform(initial?.platform ?? "br1");
  }, [initial?.riotId, initial?.platform]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const riotId = normalizeRiotId(text);
    if (!riotId) {
      setError("Use o formato nome#tag, por exemplo zero respect#0000.");
      setShaking(false);
      requestAnimationFrame(() => setShaking(true));
      inputRef.current?.focus();
      return;
    }
    setError(null);
    onSearch({ riotId, platform });
  }

  return (
    <form className={`search ${large ? "search--large" : ""}`} onSubmit={submit} noValidate>
      <div
        className={`search-field t-input ${error ? "is-error" : ""} ${shaking ? "is-shaking" : ""}`}
        onAnimationEnd={() => setShaking(false)}
      >
        <label className="sr-only" htmlFor="platform">
          Servidor
        </label>
        <select
          id="platform"
          className="search-platform"
          value={platform}
          onChange={(e) => setPlatform(e.target.value)}
        >
          {PLATFORMS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="riot-id">
          Riot ID
        </label>
        <input
          ref={inputRef}
          id="riot-id"
          className="search-input"
          type="search"
          placeholder="Nome do jogador + #tag"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          value={text}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "riot-id-error" : undefined}
          onChange={(e) => {
            setText(e.target.value);
            if (error) setError(null);
          }}
        />
        <button
          className={`btn btn--primary search-submit ${busy ? "is-busy" : ""}`}
          type="submit"
          aria-busy={busy}
        >
          {busy && <MatrixLoader variant="scan" rounded={false} />}
          <span key={busy ? "busy" : "idle"} className="search-submit-label">
            {busy ? "Buscando" : "Pesquisar"}
          </span>
        </button>
      </div>
      {error && (
        <p className="field-error" id="riot-id-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
