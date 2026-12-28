import { useQuery } from "@tanstack/react-query";
import { MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { api, getItemCover, getItemTagList } from "../lib/api";
import { useI18n } from "../lib/i18n";

interface GlobalSearchProps {
  onSelect?: () => void;
  autoFocus?: boolean;
}

const MAX_DROPDOWN_RESULTS = 8;

function extractYear(releaseDate?: string | null): string | null {
  if (!releaseDate) return null;
  const m = releaseDate.match(/\b(19\d{2}|20\d{2})\b/);
  return m?.[1] ?? null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlightMatch(text: string, query: string): ReactNode {
  const terms = Array.from(
    new Set(query.trim().split(/\s+/).filter(Boolean)),
  ).sort((a, b) => b.length - a.length);
  if (terms.length === 0 || !text) return text;

  const re = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
  const parts = text.split(re);
  if (parts.length === 1) return text;

  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="global-search-mark">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

export function GlobalSearch({ onSelect, autoFocus = false }: GlobalSearchProps) {
  const navigate = useNavigate();
  const { t } = useI18n();
  const [value, setValue] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(value.trim());
    }, 200);
    return () => clearTimeout(timer);
  }, [value]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, []);

  const { data: results = [], isFetching } = useQuery({
    queryKey: ["items", "global-search", debounced],
    queryFn: () => api.getItems({ search: debounced }),
    enabled: debounced.length > 0,
    staleTime: 15_000,
  });

  const visibleResults = results.slice(0, MAX_DROPDOWN_RESULTS);
  const showDropdown = open && debounced.length > 0;

  useEffect(() => {
    setActiveIndex(-1);
  }, [debounced]);

  function openItem(id: number) {
    setOpen(false);
    setValue("");
    setDebounced("");
    onSelect?.();
    navigate(`/items/${id}`);
  }

  function openAllResults() {
    const q = value.trim();
    if (!q) return;
    setOpen(false);
    onSelect?.();
    navigate(`/items?search=${encodeURIComponent(q)}`);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      setOpen(false);
      inputRef.current?.blur();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      if (visibleResults.length > 0) {
        setActiveIndex((prev) => (prev + 1) % visibleResults.length);
      }
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (visibleResults.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? visibleResults.length - 1 : prev - 1));
      }
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const picked = activeIndex >= 0 ? visibleResults[activeIndex] : null;
      if (picked) {
        openItem(picked.id);
      } else {
        openAllResults();
      }
    }
  }

  return (
    <div className="global-search" ref={containerRef}>
      <div className="global-search-input-wrap">
        <MagnifyingGlassIcon className="global-search-icon" aria-hidden />
        <input
          ref={inputRef}
          type="search"
          className="global-search-input"
          value={value}
          placeholder={t("search.placeholder")}
          aria-label={t("search.placeholder")}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setValue(e.target.value);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
        />
        {value ? (
          <button
            type="button"
            className="global-search-clear"
            aria-label={t("common.close")}
            onClick={() => {
              setValue("");
              setDebounced("");
              inputRef.current?.focus();
            }}
          >
            <XIcon aria-hidden />
          </button>
        ) : (
          <kbd className="global-search-kbd">⌘K</kbd>
        )}
      </div>

      {showDropdown && (
        <div className="global-search-dropdown" role="listbox">
          {isFetching && visibleResults.length === 0 ? (
            <div className="global-search-empty">{t("common.loading")}</div>
          ) : visibleResults.length === 0 ? (
            <div className="global-search-empty">{t("search.noResults")}</div>
          ) : (
            <>
              {visibleResults.map((item, idx) => {
                const cover = getItemCover(item);
                const year = extractYear(item.scrapedMetadata?.releaseDate);
                const tags = getItemTagList(item).slice(0, 2);
                const meta = [item.catalogId, year, item.group?.name]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={idx === activeIndex}
                    className={`global-search-item ${idx === activeIndex ? "is-active" : ""}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => openItem(item.id)}
                  >
                    <span className="global-search-thumb">
                      {cover ? <img src={cover} alt="" /> : "?"}
                    </span>
                    <span className="global-search-body">
                      <span className="global-search-title">
                        {highlightMatch(item.title, debounced)}
                      </span>
                      {item.altTitle && (
                        <span className="global-search-alt">
                          {highlightMatch(item.altTitle, debounced)}
                        </span>
                      )}
                      {(meta || tags.length > 0) && (
                        <span className="global-search-meta">
                          {highlightMatch(meta, debounced)}
                          {tags.map((tag) => (
                            <span key={tag.slug ?? tag.name} className="global-search-tag">
                              {highlightMatch(tag.name, debounced)}
                            </span>
                          ))}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                className="global-search-footer"
                onClick={openAllResults}
              >
                {t("search.viewAll", { count: results.length })}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
