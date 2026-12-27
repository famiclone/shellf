import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  BarcodeIcon,
  CameraIcon,
  ClipboardTextIcon,
  GameControllerIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  TrashIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import {
  GAME_CONDITIONS,
  type GameCondition,
  type QuickAddLookupResultItem,
} from "@shellf/shared";
import { api } from "../lib/api";

const SUPPORTED_PREFIXES = [
  "SLPS / SCPS",
  "DMG / AGB",
  "SHVC / SNS",
  "NUS",
  "NES / HVC",
  "EAN-13 / UPC",
];

const CONDITION_SHORT_LABELS: Record<GameCondition, string> = {
  cib: "CIB",
  loose: "Loose",
  sealed: "Sealed",
  cart_only: "Cart",
  manual_only: "Manual",
};

const QUICK_CONDITIONS: GameCondition[] = ["cib", "loose", "sealed", "cart_only"];

export function QuickAddByCode() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [raw, setRaw] = useState("");
  const [defaultCondition, setDefaultCondition] = useState<GameCondition>("cib");
  const [isOwned, setIsOwned] = useState(true);
  const [results, setResults] = useState<QuickAddLookupResultItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [titleQueries, setTitleQueries] = useState<Record<string, string>>({});
  const [searchingCode, setSearchingCode] = useState<string | null>(null);

  const { data: groups } = useQuery({
    queryKey: ["groups"],
    queryFn: () => api.getGroups(),
  });

  const lookupMutation = useMutation({
    mutationFn: () =>
      api.quickLookupCodes({
        raw,
        defaultCondition,
      }),
    onSuccess: (data) => {
      setResults(data.items);
      setError(null);
      setNotice(null);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Lookup failed");
    },
  });

  const addMutation = useMutation({
    mutationFn: () => {
      const ready = results.filter(
        (r) => r.status === "ready" && r.title && r.groupId != null,
      );
      return api.quickAddItems({
        isOwned,
        items: ready.map((r) => ({
          code: r.code,
          title: r.title!,
          groupId: r.groupId!,
          region: r.region,
          condition: r.condition,
          releaseDate: r.releaseDate,
          description: r.description,
          genres: r.genres,
          coverUrl: r.coverUrl,
        })),
      });
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["items"] });
      queryClient.invalidateQueries({ queryKey: ["groups"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      if (data.items.length === 1 && data.items[0]) {
        navigate(`/items/${data.items[0].id}`);
        return;
      }
      navigate("/items");
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Failed to add items");
    },
  });

  const readyItems = results.filter(
    (r) => r.status === "ready" && r.title && r.groupId != null,
  );
  const dupCount = results.filter((r) => r.status === "duplicate").length;
  const errCount = results.filter((r) => r.status === "not_found").length;

  async function handlePaste() {
    setError(null);
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) return;
      setRaw((prev) => (prev.trim() ? `${prev.trim()}\n${clip.trim()}` : clip.trim()));
    } catch {
      setNotice("Clipboard access denied — paste manually with Cmd/Ctrl+V.");
    }
  }

  function handleScanHint() {
    if ("BarcodeDetector" in window) {
      setNotice("Camera barcode scanning is ready in supported browsers — enter or paste EAN-13/UPC codes for now.");
    } else {
      setNotice("This browser does not support BarcodeDetector — type or paste the EAN-13/UPC number directly.");
    }
  }

  function updateRowCondition(code: string, condition: GameCondition) {
    setResults((prev) =>
      prev.map((row) => (row.code === code ? { ...row, condition } : row)),
    );
  }

  function updateRowGroup(code: string, groupId: number) {
    const grp = groups?.find((g) => g.id === groupId);
    setResults((prev) =>
      prev.map((row) =>
        row.code === code
          ? {
              ...row,
              groupId,
              groupSlug: grp?.slug ?? row.groupSlug,
              groupName: grp?.name ?? row.groupName,
            }
          : row,
      ),
    );
  }

  function removeRow(code: string) {
    setResults((prev) => prev.filter((row) => row.code !== code));
  }

  async function handleTitleSearch(row: QuickAddLookupResultItem) {
    const query = (titleQueries[row.code] ?? "").trim();
    if (!query) return;
    setSearchingCode(row.code);
    setError(null);
    try {
      const { item } = await api.quickLookupByTitle({
        code: row.code,
        codeType: row.codeType,
        title: query,
        groupId: row.groupId,
        groupSlug: row.groupSlug,
        region: row.region,
        condition: row.condition,
      });
      setResults((prev) => prev.map((r) => (r.code === row.code ? item : r)));
    } catch (err) {
      setResults((prev) =>
        prev.map((r) =>
          r.code === row.code
            ? { ...r, error: err instanceof Error ? err.message : "Not found" }
            : r,
        ),
      );
    } finally {
      setSearchingCode(null);
    }
  }

  return (
    <div className="quick-add-grid">
      {/* Left: Code & Barcode Input */}
      <section className="card quick-add-input-card">
        <div className="quick-add-card-header">
          <BarcodeIcon size={20} weight="regular" className="quick-add-accent-icon" aria-hidden />
          <h2>Catalog Code or Barcode</h2>
        </div>

        <textarea
          className="quick-add-textarea"
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          rows={6}
          placeholder={
            "DMG-AAUE-USA loose\nSHVC-P-ACTJ cib\n4902370505160 sealed\nSerial code or EAN/UPC + optional condition…"
          }
        />

        <div className="quick-add-actions-row">
          <button type="button" className="btn-secondary with-icon quick-add-btn-sm" onClick={handlePaste}>
            <ClipboardTextIcon aria-hidden />
            Paste from clipboard
          </button>
          <button type="button" className="btn-secondary with-icon quick-add-btn-sm" onClick={handleScanHint}>
            <CameraIcon aria-hidden />
            Scan barcode
          </button>
        </div>

        <div className="quick-add-defaults">
          <span className="quick-add-label">Default Condition</span>
          <div className="genre-chip-row">
            {QUICK_CONDITIONS.map((cond) => (
              <button
                key={cond}
                type="button"
                className={defaultCondition === cond ? "genre-chip active" : "genre-chip"}
                onClick={() => setDefaultCondition(cond)}
              >
                {CONDITION_SHORT_LABELS[cond]}
              </button>
            ))}
          </div>

          <span className="quick-add-label" style={{ marginTop: "0.5rem" }}>
            Add As
          </span>
          <div className="genre-chip-row">
            <button
              type="button"
              className={isOwned ? "genre-chip active" : "genre-chip"}
              onClick={() => setIsOwned(true)}
            >
              Owned
            </button>
            <button
              type="button"
              className={!isOwned ? "genre-chip active" : "genre-chip"}
              onClick={() => setIsOwned(false)}
            >
              Wishlist
            </button>
          </div>
        </div>

        {readyItems.length > 0 ? (
          <button
            type="button"
            className="btn-primary with-icon quick-add-submit"
            disabled={addMutation.isPending}
            onClick={() => addMutation.mutate()}
          >
            <PlusIcon weight="bold" aria-hidden />
            {addMutation.isPending
              ? "Adding…"
              : `Add ${readyItems.length} found ${readyItems.length === 1 ? "item" : "items"}`}
          </button>
        ) : (
          <button
            type="button"
            className="btn-primary with-icon quick-add-submit"
            disabled={!raw.trim() || lookupMutation.isPending}
            onClick={() => lookupMutation.mutate()}
          >
            <MagnifyingGlassIcon weight="bold" aria-hidden />
            {lookupMutation.isPending ? "Looking up…" : "Look up codes"}
          </button>
        )}

        {results.length > 0 && !lookupMutation.isPending && (
          <button
            type="button"
            className="btn-secondary with-icon quick-add-submit"
            disabled={!raw.trim()}
            onClick={() => lookupMutation.mutate()}
          >
            <MagnifyingGlassIcon aria-hidden />
            Re-scan codes
          </button>
        )}

        <div className="quick-add-prefixes">
          {SUPPORTED_PREFIXES.map((pref) => (
            <span key={pref} className="badge">
              {pref}
            </span>
          ))}
        </div>

        {notice && <p className="meta" style={{ fontSize: "0.8rem" }}>{notice}</p>}
        {error && <p className="error">{error}</p>}
      </section>

      {/* Right: Detected Items Preview */}
      <section className="card quick-add-preview-card">
        <div className="section-card-header">
          <h2 style={{ margin: 0, fontSize: "1.05rem" }}>Detected Items</h2>
          <span className={readyItems.length > 0 ? "badge quick-add-badge-ok" : "badge"}>
            {results.length === 0
              ? "0 items"
              : `${readyItems.length} ready · ${dupCount} dup · ${errCount} error`}
          </span>
        </div>

        {lookupMutation.isPending ? (
          <div className="quick-add-empty">
            <MagnifyingGlassIcon size={28} aria-hidden />
            <strong>Resolving codes via ScreenScraper…</strong>
            <span className="meta">Checking duplicates and auto-detecting platforms.</span>
          </div>
        ) : results.length === 0 ? (
          <div className="quick-add-empty">
            <BarcodeIcon size={32} aria-hidden />
            <strong>No codes entered yet</strong>
            <span className="meta">
              Type or paste serial codes or EAN-13/UPC barcodes on the left. Matches appear here before saving.
            </span>
          </div>
        ) : (
          <div className="quick-add-results">
            {results.map((item) => {
              const badgeClass =
                item.status === "ready"
                  ? "badge quick-add-badge-ok"
                  : item.status === "duplicate"
                    ? "badge quick-add-badge-warn"
                    : "badge badge-pirate";
              const statusLabel =
                item.status === "ready"
                  ? "Ready"
                  : item.status === "duplicate"
                    ? "Duplicate"
                    : "Not found";

              return (
                <div
                  key={item.code}
                  className={`quick-add-row quick-add-row--${item.status}`}
                >
                  <div className="quick-add-row-thumb">
                    {item.coverUrl ? (
                      <img src={item.coverUrl} alt="" />
                    ) : item.status === "not_found" ? (
                      <WarningCircleIcon weight="fill" className="quick-add-err-icon" aria-hidden />
                    ) : (
                      <GameControllerIcon className="quick-add-accent-icon" aria-hidden />
                    )}
                  </div>

                  <div className="quick-add-row-body">
                    <div className="quick-add-row-title">
                      <span>{item.title ?? "No ScreenScraper match"}</span>
                      <span className={badgeClass}>{statusLabel}</span>
                    </div>
                    <div className="quick-add-row-meta">
                      <code>{item.code}</code>
                      {item.codeType === "barcode" && <span className="badge">EAN/UPC</span>}
                      {item.region && <span>{item.region}</span>}
                      {item.error && <span className="quick-add-row-error">{item.error}</span>}
                    </div>
                    {item.status === "not_found" && (
                      <div className="quick-add-fallback-search">
                        <input
                          type="text"
                          placeholder="Search by title (e.g. Baseball)…"
                          value={titleQueries[item.code] ?? ""}
                          onChange={(e) =>
                            setTitleQueries((prev) => ({
                              ...prev,
                              [item.code]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void handleTitleSearch(item);
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="btn-secondary with-icon quick-add-btn-sm"
                          disabled={
                            searchingCode === item.code ||
                            !(titleQueries[item.code] ?? "").trim()
                          }
                          onClick={() => void handleTitleSearch(item)}
                        >
                          <MagnifyingGlassIcon aria-hidden />
                          {searchingCode === item.code ? "…" : "Search"}
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="quick-add-row-controls">
                    {item.status === "ready" && (
                      <>
                        <select
                          aria-label="Condition"
                          className="quick-add-select"
                          value={item.condition}
                          onChange={(e) =>
                            updateRowCondition(item.code, e.target.value as GameCondition)
                          }
                        >
                          {GAME_CONDITIONS.map((cond) => (
                            <option key={cond} value={cond}>
                              {CONDITION_SHORT_LABELS[cond]}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Platform"
                          className="quick-add-select"
                          value={item.groupId ?? ""}
                          onChange={(e) => updateRowGroup(item.code, Number(e.target.value))}
                        >
                          <option value="">Platform…</option>
                          {groups?.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                    <button
                      type="button"
                      className="quick-add-icon-btn"
                      aria-label="Remove"
                      onClick={() => removeRow(item.code)}
                    >
                      <TrashIcon aria-hidden />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
