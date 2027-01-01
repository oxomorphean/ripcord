import type { Locale, Words } from "@/lib/words";

export function Header({
  words,
  locale,
  outside,
  onOutside,
  onLocale,
  onHome,
}: {
  words: Words;
  locale: Locale;
  /** Whether the page shows what everyone else sees, or null where there is nothing to switch. */
  outside: boolean | null;
  onOutside: (outside: boolean) => void;
  onLocale: () => void;
  onHome: () => void;
}) {
  return (
    <header>
      <button className="brand" onClick={onHome}>
        <Mark /> Ripcord
      </button>
      <div className="header-side">
        {outside !== null && (
          <div className="viewer" role="group" aria-label={words.view}>
            <button aria-pressed={!outside} onClick={() => onOutside(false)}>
              {words.you}
            </button>
            <button aria-pressed={outside} onClick={() => onOutside(true)}>
              {words.outside}
            </button>
          </div>
        )}
        <button
          className="locale"
          onClick={onLocale}
          lang={locale === "en" ? "vi" : "en"}
          aria-label={locale === "en" ? "Tiếng Việt (VI)" : "English (EN)"}
        >
          {locale === "en" ? "VI" : "EN"}
        </button>
      </div>
    </header>
  );
}

function Mark() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path d="M2.5 11a9.5 9.5 0 0 1 19 0Z" fill="var(--gold)" />
      <path
        d="M2.5 11 12 21.5 21.5 11M12 11v10.5"
        fill="none"
        stroke="var(--ink)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}
