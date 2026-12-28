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
import { useAlerts } from "../lib/alerts";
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
  const { notify } = useAlerts();
  const [raw, setRaw] = useState("");
  const [defaultCondition, setDefaultCondition] = useState<GameCondition>("cib");
  const [isOwned, setIsOwned] = useState(true);
  const [results, setResults] = useState<QuickAddLookupResultItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [titleQueries, setTitleQueries] = useState<Record<string, string>>({});
  const [searchingCode, setSearchingCode] = useState<string | null>(null);
  const [addingCode, setAddingCode] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<Record<string, number>>({});
  const [batchProgress, setBatchProgress] = useState<{
    done: number;
    total: number;
    currentTitle: string;
  } | null>(null);

  const { data: groups } = useQuery({
    queryKey: ["groups"],
    queryFn: () => api.getGroups(),
  });

  const lookupMutation = useMutation({
    mutationFn: (opts?: { force?: boolean }) =>
      api.quickLookupCodes({
        raw,
        defaultCondition,
        ...(opts?.force ? { force: true } : {}),
      }),
    onSuccess: (data) => {
      setResults(data.items);
      setError(null);
      setNotice(null);
      const ready = data.items.filter((r) => r.status === "ready").length;
      const missing = data.items.filter((r) => r.status === "not_found").length;
      if (ready > 0) {
        notify(`Found ${ready} ${ready === 1 ? "item" : "items"}.`, "success");
      } else if (missing > 0) {
        notify(`No match found for ${missing} ${missing === 1 ? "code" : "codes"}.`, "warning");
      }
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : "Lookup failed";
      setError(msg);
      notify(msg, "error");
    },
  });

  const addMutation = useMutation({
    mutationFn: async () => {
      const ready = results.filter(
        (r) => r.status === "ready" && r.title && r.groupId != null,
      );
      let createdCount = 0;
      let lastCreatedId: number | null = null;
      let failedCount = 0;

      for (let i = 0; i < ready.length; i++) {
        const r = ready[i]!;
        setBatchProgress({
          done: i,
          total: ready.length,
          currentTitle: r.title!,
        });
        setAddingCode(r.code);
        try {
          const data = await api.quickAddItems({
            isOwned,
            items: [
              {
                code: r.code,
                codeType: r.codeType,
                title: r.title!,
                altTitle: r.altTitle,
                groupId: r.groupId!,
                region: r.region,
                condition: r.condition,
                releaseDate: r.releaseDate,
                description: r.description,
                genres: r.genres,
                coverUrl: r.coverUrl,
              },
            ],
          });
          const createdId = data.items[0]?.id ?? null;
          if (createdId) {
            lastCreatedId = createdId;
            setAddedIds((prev) => ({ ...prev, [r.code]: createdId }));
          }
          setResults((prev) =>
            prev.map((row) =>
              row.code === r.code
                ? {
                    ...row,
                    status: "duplicate",
                    existingItemId: createdId,
                    error: "Added to collection",
                  }
                : row,
            ),
          );
          createdCount += data.created;
        } catch (err) {
          failedCount += 1;
          setResults((prev) =>
            prev.map((row) =>
              row.code === r.code
                ? {
                    ...row,
                    error: err instanceof Error ? err.message : "Failed to add",
                  }
                : row,
            ),
          );
        }
      }

      setBatchProgress({
        done: ready.length,
        total: ready.length,
        currentTitle: "",
      });
      setAddingCode(null);
      return { createdCount, lastCreatedId, failedCount };
    },
    onSuccess: ({ createdCount, lastCreatedId, failedCount }) => {
      queryClient.invalidateQueries({ queryKey: ["items"] });
      queryClient.invalidateQueries({ queryKey: ["groups"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      setBatchProgress(null);
      if (failedCount > 0) {
        notify(
          `Added ${createdCount} items (${failedCount} failed).`,
          "warning",
        );
        return;
      }
      notify(
        `Added ${createdCount} ${createdCount === 1 ? "item" : "items"} to collection.`,
        "success",
      );
      if (createdCount === 1 && lastCreatedId) {
        navigate(`/items/${lastCreatedId}`);
        return;
      }
      navigate("/items");
    },
    onError: (err) => {
      setBatchProgress(null);
      setAddingCode(null);
      const msg = err instanceof Error ? err.message : "Failed to add items";
      setError(msg);
      notify(msg, "error");
    },
  });

  const readyItems = results.filter(
    (r) => r.status === "ready" && r.title && r.groupId != null,
  );
  const needsPlatformCount = results.filter(
    (r) => r.status === "ready" && r.title && r.groupId == null,
  ).length;
  const dupCount = results.filter((r) => r.status === "duplicate").length;
  const errCount = results.filter((r) => r.status === "not_found").length;

  async function handlePaste() {
    setError(null);
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) return;
      setRaw((prev) => (prev.trim() ? `${prev.trim()}\n${clip.trim()}` : clip.trim()));
    } catch {
      const msg = "Clipboard access denied — paste manually with Cmd/Ctrl+V.";
      setNotice(msg);
      notify(msg, "warning");
    }
  }

  function handleScanHint() {
    if ("BarcodeDetector" in window) {
      const msg = "Camera barcode scanning is ready in supported browsers — enter or paste EAN-13/UPC codes for now.";
      setNotice(msg);
      notify(msg, "info");
    } else {
      const msg = "This browser does not support BarcodeDetector — type or paste the EAN-13/UPC number directly.";
      setNotice(msg);
      notify(msg, "warning");
    }
  }

  function updateRowCondition(code: string, condition: GameCondition) {
    const wantsCart = condition === "cart_only" || condition === "loose";
    setResults((prev) =>
      prev.map((row) => {
        if (row.code !== code) return row;
        const nextCoverUrl = wantsCart
          ? (row.cartCoverUrl ?? row.boxCoverUrl ?? row.coverUrl)
          : (row.boxCoverUrl ?? row.cartCoverUrl ?? row.coverUrl);
        return { ...row, condition, coverUrl: nextCoverUrl };
      }),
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

  async function handleAddSingle(row: QuickAddLookupResultItem) {
    if (!row.title || row.groupId == null) return;
    setAddingCode(row.code);
    setError(null);
    try {
      const data = await api.quickAddItems({
        isOwned,
        items: [
          {
            code: row.code,
            codeType: row.codeType,
            title: row.title,
            altTitle: row.altTitle,
            groupId: row.groupId,
            region: row.region,
            condition: row.condition,
            releaseDate: row.releaseDate,
            description: row.description,
            genres: row.genres,
            coverUrl: row.coverUrl,
          },
        ],
      });
      queryClient.invalidateQueries({ queryKey: ["items"] });
      queryClient.invalidateQueries({ queryKey: ["groups"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      const createdId = data.items[0]?.id;
      if (createdId) {
        setAddedIds((prev) => ({ ...prev, [row.code]: createdId }));
      }
      setResults((prev) =>
        prev.map((r) =>
          r.code === row.code
            ? { ...r, status: "duplicate", existingItemId: createdId ?? null, error: "Added to collection" }
            : r,
        ),
      );
      notify(`Added "${row.title}" to collection.`, "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to add item";
      setError(msg);
      notify(msg, "error");
    } finally {
      setAddingCode(null);
    }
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
            onClick={() => lookupMutation.mutate(undefined)}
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
            onClick={() => lookupMutation.mutate({ force: true })}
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
              : `${readyItems.length} ready${needsPlatformCount > 0 ? ` · ${needsPlatformCount} pick platform` : ""} · ${dupCount} dup · ${errCount} error`}
          </span>
        </div>

        {batchProgress && (
          <div className="quick-add-progress-card">
            <div className="bulk-progress-label">
              <span>
                {batchProgress.currentTitle
                  ? `Adding ${batchProgress.currentTitle}`
                  : "Finishing…"}
              </span>
              <span className="meta">
                {batchProgress.done} / {batchProgress.total}
              </span>
            </div>
            <div className="bulk-progress-track">
              <div
                className="bulk-progress-fill bulk-progress-fill--scrape"
                style={{
                  width: `${
                    batchProgress.total > 0
                      ? Math.round((batchProgress.done / batchProgress.total) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}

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
              const isAdded = Boolean(addedIds[item.code]);
              const needsPlatform = item.status === "ready" && item.groupId == null;
              const badgeClass =
                isAdded
                  ? "badge quick-add-badge-ok"
                  : needsPlatform
                    ? "badge quick-add-badge-warn"
                    : item.status === "ready"
                      ? "badge quick-add-badge-ok"
                      : item.status === "duplicate"
                        ? "badge quick-add-badge-warn"
                        : "badge badge-pirate";
              const statusLabel =
                isAdded
                  ? "Added"
                  : needsPlatform
                    ? "Pick platform"
                    : item.status === "ready"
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
                      {item.altTitle && <span>{item.altTitle}</span>}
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
                        <button
                          type="button"
                          className="btn-primary with-icon quick-add-btn-sm"
                          disabled={item.groupId == null || addingCode === item.code || addMutation.isPending}
                          onClick={() => void handleAddSingle(item)}
                        >
                          <PlusIcon weight="bold" aria-hidden />
                          {addingCode === item.code ? "…" : "Add"}
                        </button>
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
            {readyItems.length > 0 && (
              <div className="quick-add-footer-bar">
                <button
                  type="button"
                  className="btn-primary with-icon quick-add-submit"
                  disabled={addMutation.isPending || addingCode !== null}
                  onClick={() => addMutation.mutate()}
                >
                  <PlusIcon weight="bold" aria-hidden />
                  {addMutation.isPending
                    ? "Adding all…"
                    : `Add all (${readyItems.length})`}
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
