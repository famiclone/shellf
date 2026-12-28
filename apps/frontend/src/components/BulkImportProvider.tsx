import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type ReactNode,
} from "react";
import {
  ArrowsClockwiseIcon,
  CaretDownIcon,
  CaretUpIcon,
  CheckIcon,
  FolderSimplePlusIcon,
  GitMergeIcon,
  MagnifyingGlassIcon,
  StackIcon,
  UploadSimpleIcon,
  WarningIcon,
  XIcon,
} from "@phosphor-icons/react";
import { Link, useLocation } from "react-router-dom";
import {
  chunkRomUploadTasks,
  cleanRomSearchTitle,
  isSupportedRomFilename,
  kindHasFeature,
  resolveTargetGroup,
  traverseFileSystemEntries,
  type BulkImportSummary,
  type DroppedRomCandidate,
  type FileSystemEntryLike,
  type ImportQueueJobView,
  type UploadRomTask,
} from "@shellf/shared";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import "./BulkImport.css";

interface BulkImportContextValue {
  openFilePicker: (explicitGroupId?: number | null) => void;
  openDrawer: () => void;
  activeBadgeCount: number;
}

const BulkImportContext = createContext<BulkImportContextValue | null>(null);

export function useBulkImport() {
  const ctx = useContext(BulkImportContext);
  if (!ctx) {
    throw new Error("useBulkImport must be used within BulkImportProvider");
  }
  return ctx;
}

interface PendingUnmappedPrompt {
  mapped: UploadRomTask[];
  unmapped: DroppedRomCandidate[];
  ignoredCount: number;
}

interface UploadSessionState {
  active: boolean;
  done: number;
  total: number;
  ignoredCount: number;
  summary: BulkImportSummary;
  error: string | null;
}

const EMPTY_SUMMARY: BulkImportSummary = {
  created: 0,
  attachedToExisting: 0,
  skippedExactDuplicate: 0,
  flaggedConflict: 0,
  skippedUnsupported: 0,
};

function parseRouteExplicitGroupId(pathname: string): number | null {
  const match = pathname.match(/^\/(?:groups|platforms)\/(\d+)\/?$/);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isFinite(id) && id > 0 ? id : null;
}

function isDropzoneEnabledForRoute(pathname: string): boolean {
  if (pathname === "/" || pathname === "/items" || pathname === "/groups" || pathname === "/platforms") {
    return true;
  }
  return /^\/(?:groups|platforms)\/\d+\/?$/.test(pathname);
}

export function BulkImportProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const queryClient = useQueryClient();
  const { t } = useI18n();

  const routeGroupId = useMemo(
    () => parseRouteExplicitGroupId(location.pathname),
    [location.pathname],
  );
  const dropEnabled = useMemo(
    () => isDropzoneEnabledForRoute(location.pathname),
    [location.pathname],
  );

  const [isDragging, setIsDragging] = useState(false);
  const [isScanningDrop, setIsScanningDrop] = useState(false);
  const [toastNotice, setToastNotice] = useState<string | null>(null);
  const [unmappedPrompt, setUnmappedPrompt] =
    useState<PendingUnmappedPrompt | null>(null);
  const [fallbackGroupId, setFallbackGroupId] = useState<number | "">("");

  const [uploadState, setUploadState] = useState<UploadSessionState | null>(
    null,
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMinimized, setDrawerMinimized] = useState(false);
  const [activeTab, setActiveTab] = useState<"progress" | "review">("progress");

  const [editingJobId, setEditingJobId] = useState<number | null>(null);
  const [customSearchText, setCustomSearchText] = useState("");

  const dragCounterRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pickerExplicitGroupRef = useRef<number | null>(null);

  const { data: groups } = useQuery({
    queryKey: ["groups"],
    queryFn: () => api.getGroups(),
  });

  const { data: kinds } = useQuery({
    queryKey: ["kinds"],
    queryFn: api.getKinds,
  });

  const romCapableGroups = useMemo(() => {
    if (!groups) return [];
    if (!kinds?.length) return groups;
    const kindMap = new Map(kinds.map((k) => [k.id, k]));
    const filtered = groups.filter((g) => {
      if (!g.kindId) return true;
      const k = kindMap.get(g.kindId);
      return k ? kindHasFeature(k.features, "rom") : true;
    });
    return filtered.length > 0 ? filtered : groups;
  }, [groups, kinds]);

  const targetGroupObj = useMemo(
    () =>
      routeGroupId
        ? (groups?.find((g) => g.id === routeGroupId) ?? null)
        : null,
    [groups, routeGroupId],
  );

  const { data: queueStatus } = useQuery({
    queryKey: ["import-queue-status"],
    queryFn: api.getImportQueueStatus,
    refetchInterval: (query) => {
      const data = query.state.data;
      const busy =
        uploadState?.active ||
        (data != null &&
          (data.counts.pending > 0 || data.counts.processing > 0));
      return busy ? 2500 : false;
    },
  });

  const prevScrapeSnapshotRef = useRef<string>("");
  useEffect(() => {
    if (!queueStatus) return;
    const { completed, conflict, unmatched, failed } = queueStatus.counts;
    const snap = `${completed}:${conflict}:${unmatched}:${failed}`;
    if (
      prevScrapeSnapshotRef.current &&
      prevScrapeSnapshotRef.current !== snap
    ) {
      queryClient.invalidateQueries({ queryKey: ["items"] });
      queryClient.invalidateQueries({ queryKey: ["groups"] });
      queryClient.invalidateQueries({ queryKey: ["tags"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    }
    prevScrapeSnapshotRef.current = snap;
  }, [queueStatus, queryClient]);

  const runChunkedUpload = useCallback(
    async (tasks: UploadRomTask[], ignoredCount: number) => {
      if (tasks.length === 0) return;

      setDrawerOpen(true);
      setDrawerMinimized(false);
      setActiveTab("progress");
      setUploadState({
        active: true,
        done: 0,
        total: tasks.length,
        ignoredCount,
        summary: { ...EMPTY_SUMMARY },
        error: null,
      });

      const chunks = chunkRomUploadTasks(tasks);
      let uploadedSoFar = 0;
      const runningSummary: BulkImportSummary = { ...EMPTY_SUMMARY };

      try {
        for (const chunk of chunks) {
          const response = await api.bulkImportRoms(chunk);
          uploadedSoFar += chunk.length;
          runningSummary.created += response.summary.created;
          runningSummary.attachedToExisting +=
            response.summary.attachedToExisting;
          runningSummary.skippedExactDuplicate +=
            response.summary.skippedExactDuplicate;
          runningSummary.flaggedConflict += response.summary.flaggedConflict;
          runningSummary.skippedUnsupported +=
            response.summary.skippedUnsupported;

          setUploadState({
            active: uploadedSoFar < tasks.length,
            done: uploadedSoFar,
            total: tasks.length,
            ignoredCount,
            summary: { ...runningSummary },
            error: null,
          });

          queryClient.invalidateQueries({ queryKey: ["items"] });
          queryClient.invalidateQueries({ queryKey: ["groups"] });
          queryClient.invalidateQueries({ queryKey: ["import-queue-status"] });
        }

        queryClient.invalidateQueries({ queryKey: ["dashboard"] });
        if (runningSummary.flaggedConflict > 0) {
          setActiveTab("review");
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setUploadState((prev) =>
          prev
            ? {
                ...prev,
                active: false,
                error: message,
              }
            : null,
        );
      }
    },
    [queryClient],
  );

  const handleCandidatesReady = useCallback(
    (
      romFiles: DroppedRomCandidate[],
      ignoredCount: number,
      explicitGroupId: number | null,
    ) => {
      if (romFiles.length === 0) {
        if (ignoredCount > 0) {
          setToastNotice(
            t("bulkImport.noSupportedRoms", { ignored: ignoredCount }),
          );
        }
        return;
      }

      const candidateGroups = romCapableGroups;
      const mapped: UploadRomTask[] = [];
      const unmapped: DroppedRomCandidate[] = [];

      for (const item of romFiles) {
        const gid = resolveTargetGroup(
          item.relativePath,
          candidateGroups,
          explicitGroupId,
        );
        if (gid != null) {
          mapped.push({
            file: item.file,
            groupId: gid,
            relativePath: item.relativePath,
          });
        } else {
          unmapped.push(item);
        }
      }

      if (unmapped.length > 0) {
        setFallbackGroupId(candidateGroups[0]?.id ?? "");
        setUnmappedPrompt({ mapped, unmapped, ignoredCount });
        return;
      }

      void runChunkedUpload(mapped, ignoredCount);
    },
    [romCapableGroups, runChunkedUpload, t],
  );

  const onDragEnter = useCallback(
    (e: ReactDragEvent<HTMLDivElement>) => {
      if (!dropEnabled) return;
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      dragCounterRef.current += 1;
      setIsDragging(true);
    },
    [dropEnabled],
  );

  const onDragOver = useCallback(
    (e: ReactDragEvent<HTMLDivElement>) => {
      if (!dropEnabled) return;
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    [dropEnabled],
  );

  const onDragLeave = useCallback(
    (e: ReactDragEvent<HTMLDivElement>) => {
      if (!dropEnabled) return;
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) {
        setIsDragging(false);
      }
    },
    [dropEnabled],
  );

  const onDrop = useCallback(
    async (e: ReactDragEvent<HTMLDivElement>) => {
      if (!dropEnabled) return;
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      e.stopPropagation();

      dragCounterRef.current = 0;
      setIsDragging(false);
      setToastNotice(null);

      // Collect DataTransfer entries synchronously BEFORE any `await`
      const dtItems = Array.from(e.dataTransfer.items ?? []);
      const entries: FileSystemEntryLike[] = [];
      for (const dtItem of dtItems) {
        if (dtItem.kind !== "file") continue;
        const webkitEntry = (
          dtItem as DataTransferItem & {
            webkitGetAsEntry?: () => FileSystemEntryLike | null;
          }
        ).webkitGetAsEntry?.();
        if (webkitEntry) entries.push(webkitEntry);
      }
      const fallbackFiles = Array.from(e.dataTransfer.files ?? []);

      setIsScanningDrop(true);
      try {
        if (entries.length > 0) {
          const traversed = await traverseFileSystemEntries(entries);
          handleCandidatesReady(
            traversed.romFiles,
            traversed.ignoredCount,
            routeGroupId,
          );
        } else {
          const romFiles: DroppedRomCandidate[] = [];
          let ignoredCount = 0;
          for (const file of fallbackFiles) {
            const rel =
              (file as File & { webkitRelativePath?: string })
                .webkitRelativePath || file.name;
            if (isSupportedRomFilename(file.name)) {
              romFiles.push({ file, relativePath: rel });
            } else {
              ignoredCount += 1;
            }
          }
          handleCandidatesReady(romFiles, ignoredCount, routeGroupId);
        }
      } finally {
        setIsScanningDrop(false);
      }
    },
    [dropEnabled, handleCandidatesReady, routeGroupId],
  );

  const openFilePicker = useCallback(
    (explicitGroupId?: number | null) => {
      pickerExplicitGroupRef.current =
        explicitGroupId !== undefined ? explicitGroupId : routeGroupId;
      fileInputRef.current?.click();
    },
    [routeGroupId],
  );

  const onFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const selected = Array.from(e.target.files ?? []);
      e.target.value = "";
      if (selected.length === 0) return;

      const romFiles: DroppedRomCandidate[] = [];
      let ignoredCount = 0;
      for (const file of selected) {
        const rel =
          (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
          file.name;
        if (isSupportedRomFilename(file.name)) {
          romFiles.push({ file, relativePath: rel });
        } else {
          ignoredCount += 1;
        }
      }
      handleCandidatesReady(
        romFiles,
        ignoredCount,
        pickerExplicitGroupRef.current,
      );
    },
    [handleCandidatesReady],
  );

  const resolveMutation = useMutation({
    mutationFn: ({
      jobId,
      action,
      query,
    }: {
      jobId: number;
      action: "keep_both" | "merge_into_existing" | "retry_scrape" | "dismiss";
      query?: string;
    }) => api.resolveImportJob(jobId, { action, query }),
    onSuccess: () => {
      setEditingJobId(null);
      setCustomSearchText("");
      queryClient.invalidateQueries({ queryKey: ["import-queue-status"] });
      queryClient.invalidateQueries({ queryKey: ["items"] });
      queryClient.invalidateQueries({ queryKey: ["groups"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });

  const clearCompletedMutation = useMutation({
    mutationFn: api.clearCompletedImportJobs,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["import-queue-status"] });
    },
  });

  const dismissProblemsMutation = useMutation({
    mutationFn: api.dismissProblemImportJobs,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["import-queue-status"] });
    },
  });

  const counts = queueStatus?.counts;
  const activeScrapeCount = (counts?.pending ?? 0) + (counts?.processing ?? 0);
  const reviewCount =
    (counts?.conflict ?? 0) + (counts?.unmatched ?? 0) + (counts?.failed ?? 0);
  const activeBadgeCount =
    (uploadState?.active ? 1 : 0) + activeScrapeCount + reviewCount;

  const shouldShowWidget =
    drawerOpen ||
    Boolean(uploadState?.active) ||
    activeScrapeCount > 0 ||
    reviewCount > 0;

  const scrapeTotal = counts
    ? counts.pending +
      counts.processing +
      counts.completed +
      counts.unmatched +
      counts.conflict +
      counts.failed
    : 0;
  const scrapeDone = counts
    ? counts.completed + counts.unmatched + counts.conflict + counts.failed
    : 0;

  const contextValue = useMemo<BulkImportContextValue>(
    () => ({
      openFilePicker,
      openDrawer: () => {
        setDrawerOpen(true);
        setDrawerMinimized(false);
      },
      activeBadgeCount,
    }),
    [openFilePicker, activeBadgeCount],
  );

  function renderProblemJob(job: ImportQueueJobView) {
    const itemTitle = job.item?.title ?? `#${job.itemId}`;
    const romName = job.item?.romFilename;
    const isEditing = editingJobId === job.id;

    return (
      <div key={job.id} className="bulk-review-row">
        <div className="bulk-review-main">
          <div className="bulk-review-title-line">
            <span
              className={`bulk-status-badge bulk-status-${job.status}`}
            >
              {job.status === "conflict"
                ? t("bulkImport.conflictBadge")
                : job.status === "unmatched"
                  ? t("bulkImport.unmatchedBadge")
                  : t("bulkImport.failedBadge")}
            </span>
            <Link to={`/items/${job.itemId}`} className="bulk-review-link">
              {itemTitle}
            </Link>
            {job.item?.groupName && (
              <span className="bulk-review-group">{job.item.groupName}</span>
            )}
          </div>

          {romName && <div className="bulk-review-filename">{romName}</div>}

          {job.status === "conflict" && job.conflictItem && (
            <div className="bulk-review-conflict-note">
              <WarningIcon weight="fill" aria-hidden />
              <span>
                {t("bulkImport.conflictsWith", {
                  title: job.conflictItem.title,
                })}
              </span>
            </div>
          )}

          {job.error && (
            <div className="bulk-review-error">{job.error}</div>
          )}
        </div>

        {job.status === "conflict" ? (
          <div className="bulk-review-actions">
            {job.conflictItemId && (
              <button
                type="button"
                className="btn-danger bulk-btn-sm with-icon"
                disabled={resolveMutation.isPending}
                onClick={() =>
                  resolveMutation.mutate({
                    jobId: job.id,
                    action: "merge_into_existing",
                  })
                }
              >
                <GitMergeIcon aria-hidden />
                {t("bulkImport.mergeDuplicate")}
              </button>
            )}
            <button
              type="button"
              className="btn-secondary bulk-btn-sm with-icon"
              disabled={resolveMutation.isPending}
              onClick={() =>
                resolveMutation.mutate({
                  jobId: job.id,
                  action: "keep_both",
                })
              }
            >
              <CheckIcon aria-hidden />
              {t("bulkImport.keepSeparate")}
            </button>
            <button
              type="button"
              className="btn-secondary bulk-btn-sm with-icon"
              disabled={resolveMutation.isPending}
              onClick={() =>
                resolveMutation.mutate({
                  jobId: job.id,
                  action: "dismiss",
                })
              }
            >
              <XIcon aria-hidden />
              {t("bulkImport.dismiss")}
            </button>
          </div>
        ) : (
          <div className="bulk-review-actions-col">
            {!isEditing ? (
              <div className="bulk-review-actions">
                <button
                  type="button"
                  className="btn-secondary bulk-btn-sm with-icon"
                  onClick={() => {
                    setEditingJobId(job.id);
                    setCustomSearchText(
                      job.searchQuery || cleanRomSearchTitle(itemTitle),
                    );
                  }}
                >
                  <MagnifyingGlassIcon aria-hidden />
                  {t("bulkImport.fixMatch")}
                </button>
                <button
                  type="button"
                  className="btn-secondary bulk-btn-sm with-icon"
                  disabled={resolveMutation.isPending}
                  onClick={() =>
                    resolveMutation.mutate({
                      jobId: job.id,
                      action: "retry_scrape",
                    })
                  }
                >
                  <ArrowsClockwiseIcon aria-hidden />
                  {t("bulkImport.retryScrape")}
                </button>
                <button
                  type="button"
                  className="btn-secondary bulk-btn-sm with-icon"
                  disabled={resolveMutation.isPending}
                  onClick={() =>
                    resolveMutation.mutate({
                      jobId: job.id,
                      action: "dismiss",
                    })
                  }
                >
                  <XIcon aria-hidden />
                  {t("bulkImport.dismiss")}
                </button>
              </div>
            ) : (
              <form
                className="bulk-fix-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  resolveMutation.mutate({
                    jobId: job.id,
                    action: "retry_scrape",
                    query: customSearchText.trim() || undefined,
                  });
                }}
              >
                <input
                  value={customSearchText}
                  onChange={(e) => setCustomSearchText(e.target.value)}
                  placeholder={t("bulkImport.searchPlaceholder")}
                  autoFocus
                />
                <button
                  type="submit"
                  className="btn-primary bulk-btn-sm"
                  disabled={resolveMutation.isPending}
                >
                  {t("bulkImport.retryScrape")}
                </button>
                <button
                  type="button"
                  className="btn-secondary bulk-btn-sm"
                  onClick={() => setEditingJobId(null)}
                >
                  {t("common.cancel")}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <BulkImportContext.Provider value={contextValue}>
      <div
        className="bulk-drop-shell"
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {children}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          style={{ display: "none" }}
          onChange={onFileInputChange}
        />

        {(isDragging || isScanningDrop) && (
          <div className="bulk-drop-overlay" role="status" aria-live="polite">
            <div className="bulk-drop-card">
              <div className="bulk-drop-icon" aria-hidden>
                <FolderSimplePlusIcon />
              </div>
              <h2>
                {isScanningDrop
                  ? t("bulkImport.scanningEntries")
                  : targetGroupObj
                    ? t("bulkImport.dropTitleGroup", {
                        group: targetGroupObj.name,
                      })
                    : t("bulkImport.dropTitle")}
              </h2>
              <p>{t("bulkImport.dropSubtitle")}</p>
            </div>
          </div>
        )}

        {toastNotice && (
          <div className="bulk-toast" role="status">
            <span>{toastNotice}</span>
            <button
              type="button"
              className="bulk-icon-btn"
              onClick={() => setToastNotice(null)}
              aria-label={t("common.close")}
            >
              <XIcon />
            </button>
          </div>
        )}

        {unmappedPrompt && (
          <div className="bulk-modal-backdrop" role="dialog" aria-modal="true">
            <div className="bulk-modal card">
              <h3>{t("bulkImport.unmappedTitle")}</h3>
              <p className="bulk-modal-text">
                {t("bulkImport.unmappedBody", {
                  unmapped: unmappedPrompt.unmapped.length,
                })}
                {unmappedPrompt.mapped.length > 0
                  ? ` ${t("bulkImport.mappedReady", {
                      mapped: unmappedPrompt.mapped.length,
                    })}`
                  : ""}
              </p>

              <div className="bulk-unmapped-preview">
                {unmappedPrompt.unmapped.slice(0, 5).map((u, idx) => (
                  <code key={`${u.relativePath}-${idx}`}>{u.relativePath}</code>
                ))}
                {unmappedPrompt.unmapped.length > 5 && (
                  <span>+{unmappedPrompt.unmapped.length - 5}…</span>
                )}
              </div>

              <div className="form-group" style={{ marginTop: "0.85rem" }}>
                <label>{t("bulkImport.selectFallbackGroup")}</label>
                <select
                  value={fallbackGroupId}
                  onChange={(e) =>
                    setFallbackGroupId(
                      e.target.value ? Number(e.target.value) : "",
                    )
                  }
                >
                  <option value="">{t("addGame.selectPlatform")}</option>
                  {romCapableGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="actions" style={{ marginTop: "1rem", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn-primary with-icon"
                  disabled={fallbackGroupId === ""}
                  onClick={() => {
                    const gid = Number(fallbackGroupId);
                    const combined: UploadRomTask[] = [
                      ...unmappedPrompt.mapped,
                      ...unmappedPrompt.unmapped.map((u) => ({
                        file: u.file,
                        groupId: gid,
                        relativePath: u.relativePath,
                      })),
                    ];
                    const ignored = unmappedPrompt.ignoredCount;
                    setUnmappedPrompt(null);
                    void runChunkedUpload(combined, ignored);
                  }}
                >
                  <UploadSimpleIcon aria-hidden />
                  {t("bulkImport.importAll", {
                    count:
                      unmappedPrompt.mapped.length +
                      unmappedPrompt.unmapped.length,
                  })}
                </button>

                {unmappedPrompt.mapped.length > 0 && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      const onlyMapped = unmappedPrompt.mapped;
                      const ignored = unmappedPrompt.ignoredCount;
                      setUnmappedPrompt(null);
                      void runChunkedUpload(onlyMapped, ignored);
                    }}
                  >
                    {t("bulkImport.skipUnmapped", {
                      count: unmappedPrompt.unmapped.length,
                    })}
                  </button>
                )}

                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setUnmappedPrompt(null)}
                >
                  {t("common.cancel")}
                </button>
              </div>
            </div>
          </div>
        )}

        {shouldShowWidget && (
          <aside
            className={`bulk-drawer ${drawerMinimized ? "bulk-drawer--minimized" : ""}`}
            aria-label={t("bulkImport.widgetTitle")}
          >
            <header className="bulk-drawer-header">
              <div
                className="bulk-drawer-title"
                onClick={() => setDrawerMinimized((m) => !m)}
              >
                <StackIcon aria-hidden />
                <span>{t("bulkImport.widgetTitle")}</span>
                {activeBadgeCount > 0 && (
                  <span className="bulk-header-pill">{activeBadgeCount}</span>
                )}
              </div>
              <div className="bulk-drawer-controls">
                <button
                  type="button"
                  className="bulk-icon-btn"
                  onClick={() => setDrawerMinimized((m) => !m)}
                  aria-label={
                    drawerMinimized
                      ? t("bulkImport.expand")
                      : t("bulkImport.minimize")
                  }
                >
                  {drawerMinimized ? <CaretUpIcon /> : <CaretDownIcon />}
                </button>
                {!uploadState?.active && activeScrapeCount === 0 && (
                  <button
                    type="button"
                    className="bulk-icon-btn"
                    onClick={() => {
                      setDrawerOpen(false);
                      setUploadState(null);
                    }}
                    aria-label={t("common.close")}
                  >
                    <XIcon />
                  </button>
                )}
              </div>
            </header>

            {!drawerMinimized && (
              <div className="bulk-drawer-body">
                <div className="bulk-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "progress"}
                    className={`bulk-tab ${activeTab === "progress" ? "active" : ""}`}
                    onClick={() => setActiveTab("progress")}
                  >
                    {t("bulkImport.tabProgress")}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "review"}
                    className={`bulk-tab ${activeTab === "review" ? "active" : ""}`}
                    onClick={() => setActiveTab("review")}
                  >
                    {t("bulkImport.tabReview", { count: reviewCount })}
                  </button>
                </div>

                {activeTab === "progress" ? (
                  <div className="bulk-progress-pane">
                    {uploadState && (
                      <div className="bulk-progress-block">
                        <div className="bulk-progress-label">
                          <span>
                            {uploadState.active
                              ? t("bulkImport.uploadingProgress", {
                                  done: uploadState.done,
                                  total: uploadState.total,
                                })
                              : t("bulkImport.uploadComplete", {
                                  total: uploadState.total,
                                })}
                          </span>
                          <span>
                            {Math.round(
                              (uploadState.done / Math.max(1, uploadState.total)) *
                                100,
                            )}
                            %
                          </span>
                        </div>
                        <div className="bulk-progress-track">
                          <div
                            className="bulk-progress-fill"
                            style={{
                              width: `${Math.min(
                                100,
                                (uploadState.done /
                                  Math.max(1, uploadState.total)) *
                                  100,
                              )}%`,
                            }}
                          />
                        </div>

                        <div className="bulk-stat-chips">
                          <span className="badge">
                            {t("bulkImport.statCreated", {
                              count: uploadState.summary.created,
                            })}
                          </span>
                          {uploadState.summary.attachedToExisting > 0 && (
                            <span className="badge">
                              {t("bulkImport.statAttached", {
                                count: uploadState.summary.attachedToExisting,
                              })}
                            </span>
                          )}
                          {uploadState.summary.skippedExactDuplicate > 0 && (
                            <span className="badge">
                              {t("bulkImport.statSkipped", {
                                count: uploadState.summary.skippedExactDuplicate,
                              })}
                            </span>
                          )}
                          {uploadState.summary.flaggedConflict > 0 && (
                            <span className="badge bulk-badge-warn">
                              {t("bulkImport.statConflicts", {
                                count: uploadState.summary.flaggedConflict,
                              })}
                            </span>
                          )}
                        </div>

                        {uploadState.ignoredCount > 0 && (
                          <div className="bulk-muted-note">
                            {t("bulkImport.ignoredNonRom", {
                              count: uploadState.ignoredCount,
                            })}
                          </div>
                        )}

                        {uploadState.error && (
                          <div className="bulk-review-error">
                            {uploadState.error}
                          </div>
                        )}
                      </div>
                    )}

                    {counts && (scrapeTotal > 0 || activeScrapeCount > 0) && (
                      <div className="bulk-progress-block">
                        <div className="bulk-progress-label">
                          <span>
                            {activeScrapeCount > 0
                              ? t("bulkImport.scrapingProgress", {
                                  done: scrapeDone,
                                  total: scrapeTotal,
                                })
                              : t("bulkImport.scrapeIdle", {
                                  completed: counts.completed,
                                })}
                          </span>
                          {scrapeTotal > 0 && (
                            <span>
                              {Math.round((scrapeDone / scrapeTotal) * 100)}%
                            </span>
                          )}
                        </div>
                        <div className="bulk-progress-track">
                          <div
                            className="bulk-progress-fill bulk-progress-fill--scrape"
                            style={{
                              width: `${
                                scrapeTotal > 0
                                  ? Math.min(100, (scrapeDone / scrapeTotal) * 100)
                                  : 0
                              }%`,
                            }}
                          />
                        </div>

                        {queueStatus.activeJobs.length > 0 && (
                          <div className="bulk-active-list">
                            {queueStatus.activeJobs.slice(0, 3).map((job) => (
                              <div key={job.id} className="bulk-active-item">
                                <span className="bulk-pulse-dot" aria-hidden />
                                <span className="bulk-active-title">
                                  {job.item?.title ?? `#${job.itemId}`}
                                </span>
                                {job.item?.groupName && (
                                  <span className="bulk-review-group">
                                    {job.item.groupName}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {counts.completed > 0 && activeScrapeCount === 0 && (
                          <div style={{ marginTop: "0.55rem" }}>
                            <button
                              type="button"
                              className="btn-secondary bulk-btn-sm"
                              disabled={clearCompletedMutation.isPending}
                              onClick={() => clearCompletedMutation.mutate()}
                            >
                              {t("bulkImport.clearCompleted")}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="bulk-review-pane">
                    {queueStatus && queueStatus.problemJobs.length > 0 && (
                        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "0.5rem" }}>
                          <button
                            type="button"
                            className="btn-secondary bulk-btn-sm with-icon"
                            disabled={dismissProblemsMutation.isPending}
                            onClick={() => dismissProblemsMutation.mutate()}
                          >
                            <XIcon aria-hidden />
                            {t("bulkImport.clearProblems")}
                          </button>
                        </div>
                      )}
                    {!queueStatus || queueStatus.problemJobs.length === 0 ? (
                      <p className="bulk-muted-note">
                        {t("bulkImport.reviewEmpty")}
                      </p>
                    ) : (
                      queueStatus.problemJobs.map(renderProblemJob)
                    )}
                  </div>
                )}
              </div>
            )}
          </aside>
        )}
      </div>
    </BulkImportContext.Provider>
  );
}
