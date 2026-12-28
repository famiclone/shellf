import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  ArrowClockwiseIcon,
  ArrowLeftIcon,
  ArrowSquareOutIcon,
  ArrowsClockwiseIcon,
  CameraIcon,
  CheckIcon,
  DownloadSimpleIcon,
  FileCodeIcon,
  FileTextIcon,
  FloppyDiskIcon,
  GameControllerIcon,
  ImageIcon,
  PlayIcon,
  PlusIcon,
  TrashIcon,
  UploadSimpleIcon,
} from "@phosphor-icons/react";
import { Link, useParams } from "react-router-dom";
import {
  GAME_CONDITIONS,
  getBoxArtAspectRatio,
  kindHasFeature,
  isWishlistKind,
  LEGACY_REGION_MAP,
  nextCoverRotation,
  normalizeCoverRotation,
  pricechartingKeyForCondition,
  type GameCondition,
  type MediaType,
  type PriceChartingPriceKey,
  type Region,
} from "@shellf/shared";
import { EmulatorView } from "../components/EmulatorView";
import { GameActionsMenu } from "../components/GameActionsMenu";
import { GameDownloadMenu } from "../components/GameDownloadMenu";
import { GamePatchesPanel } from "../components/GamePatchesPanel";
import { useAlerts } from "../lib/alerts";
import { api, getItemCover, getItemTagList } from "../lib/api";
import { BoxArtImage } from "../components/BoxArtImage";
import { ImageLightbox, type LightboxImageItem } from "../components/ImageLightbox";
import { useI18n, type MessageKey } from "../lib/i18n";

type AttachedFile = {
  key: string;
  label: string;
  sublabel: string;
  href: string;
  kind: "rom" | MediaType | "patch" | "save";
  previewUrl?: string;
};

export function GameDetailPage() {
  const { id } = useParams<{ id: string }>();
  const itemId = Number(id);
  const queryClient = useQueryClient();
  const romInputRef = useRef<HTMLInputElement>(null);
  const saveInputRef = useRef<HTMLInputElement>(null);
  const copyPhotoInputRef = useRef<HTMLInputElement>(null);
  const [selectedPatchId, setSelectedPatchId] = useState<number | undefined>();
  const [selectedSaveId, setSelectedSaveId] = useState<number | undefined>();
  const [showEmulator, setShowEmulator] = useState(false);
  const [priceSyncError, setPriceSyncError] = useState("");
  const [scrapeError, setScrapeError] = useState("");
  const [photoDropActive, setPhotoDropActive] = useState(false);

  // Physical copy editable state
  const [purchasePrice, setPurchasePrice] = useState("");
  const [currency, setCurrency] = useState("UAH");
  const [catalogId, setCatalogId] = useState("");
  const [notes, setNotes] = useState("");
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [showPhysicalCopyPanel] = useState(false);

  const { t, numberLocale, locale } = useI18n();
  const { notify } = useAlerts();

  const uploadRomMutation = useMutation({
    mutationFn: (file: File) => api.uploadRom(itemId, file),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["item", itemId] });
      queryClient.invalidateQueries({ queryKey: ["items"] });
      notify("ROM uploaded.", "success");
    },
    onError: (err) => notify((err as Error).message, "error"),
  });

  const { data: game, isLoading, error } = useQuery({
    queryKey: ["item", itemId],
    queryFn: () => api.getItem(itemId),
    enabled: !!itemId,
  });

  useEffect(() => {
    if (!game) return;
    setPurchasePrice(game.purchasePrice != null ? String(game.purchasePrice) : "");
    setCurrency(game.currency || "UAH");
    setCatalogId(game.catalogId ?? "");
    setNotes(game.notes ?? "");
  }, [game]);

  const invalidateItemAndLists = () => {
    queryClient.invalidateQueries({ queryKey: ["item", itemId] });
    queryClient.invalidateQueries({ queryKey: ["items"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const patchItemMutation = useMutation({
    mutationFn: (data: Record<string, unknown>) => api.updateItem(itemId, data),
    onSuccess: (updated) => {
      queryClient.setQueryData(["item", itemId], updated);
      invalidateItemAndLists();
    },
  });

  const scrapeMutation = useMutation({
    mutationFn: () => api.scrapeItem(itemId),
    onSuccess: (updated) => {
      setScrapeError("");
      queryClient.setQueryData(["item", itemId], updated);
      queryClient.invalidateQueries({ queryKey: ["tags"] });
      invalidateItemAndLists();
      notify("ScreenScraper metadata synced.", "success");
    },
    onError: (err) => {
      const msg = (err as Error).message;
      setScrapeError(msg);
      notify(msg, "error");
    },
  });

  const uploadCopyPhotosMutation = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) {
        await api.uploadMedia(itemId, file, "photo", false, "user_photo");
      }
    },
    onSuccess: () => invalidateItemAndLists(),
  });

  const deleteCopyPhotoMutation = useMutation({
    mutationFn: (assetId: number) => api.deleteMedia(itemId, assetId),
    onSuccess: () => invalidateItemAndLists(),
  });

  const saveMutation = useMutation({
    mutationFn: (file: File) => api.uploadSave(itemId, file),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["item", itemId] }),
  });

  const deleteSaveMutation = useMutation({
    mutationFn: (saveId: number) => api.deleteSave(itemId, saveId),
    onSuccess: (_, saveId) => {
      if (selectedSaveId === saveId) setSelectedSaveId(undefined);
      queryClient.invalidateQueries({ queryKey: ["item", itemId] });
    },
  });

  const syncPrices = useMutation({
    mutationFn: () => api.syncItemPrices(itemId),
    onSuccess: () => {
      setPriceSyncError("");
      invalidateItemAndLists();
      notify("PriceCharting prices updated.", "success");
    },
    onError: (err) => {
      const msg = (err as Error).message;
      setPriceSyncError(msg);
      notify(msg, "error");
    },
  });

  const rotateCover = useMutation({
    mutationFn: (coverRotation: number) => api.updateItem(itemId, { coverRotation }),
    onSuccess: () => invalidateItemAndLists(),
  });

  if (isLoading) return <p>{t("common.loading")}</p>;
  if (error || !game) {
    return (
      <p className="error">
        {(error as Error)?.message ?? t("common.gameNotFound")}
      </p>
    );
  }

  const features = game.kind?.features;
  const isWishlist = isWishlistKind(game.kind);
  const isOwned = Boolean(game.isOwned);
  const hasRom = kindHasFeature(features, "rom");
  const hasEmulator = kindHasFeature(features, "emulator");
  const hasPatches = kindHasFeature(features, "patches");
  const hasSaves = kindHasFeature(features, "saves");
  const hasScrape = kindHasFeature(features, "scrape");

  const group = game.group;
  const cover = getItemCover(game);
  const coverAspect = getBoxArtAspectRatio(group?.slug);
  const coverRotation = normalizeCoverRotation(game.coverRotation);
  const canPlay = hasEmulator && hasRom && !!game.romFile && !!group?.emulatorCore;
  const hasPack =
    !!game.romFile ||
    (game.mediaAssets?.length ?? 0) > 0 ||
    (game.patches?.length ?? 0) > 0 ||
    (game.saves?.length ?? 0) > 0;

  const userCopyPhotos = (game.mediaAssets ?? []).filter(
    (m) => (m.source ?? "user_photo") === "user_photo" && m.type === "photo",
  );

  const scrapedMedia = game.scrapedMetadata?.media;
  const referenceArtwork = [
    scrapedMedia?.screenshotUrl
      ? { key: "ss", url: scrapedMedia.screenshotUrl, label: "Screenshot" }
      : null,
    scrapedMedia?.titleScreenUrl
      ? { key: "title", url: scrapedMedia.titleScreenUrl, label: "Title" }
      : null,
    scrapedMedia?.support2dUrl
      ? { key: "cart", url: scrapedMedia.support2dUrl, label: "Cart / Media" }
      : null,
    scrapedMedia?.marqueeUrl
      ? { key: "marquee", url: scrapedMedia.marqueeUrl, label: "Logo" }
      : null,
  ].filter(Boolean) as Array<{ key: string; url: string; label: string }>;

  const attachedFiles: AttachedFile[] = [];
  if (hasRom && game.romFile) {
    attachedFiles.push({
      key: `rom-${game.romFile.id}`,
      label: game.romFile.originalFilename,
      sublabel: "ROM",
      href: api.getRomDownloadUrl(itemId, selectedPatchId),
      kind: "rom",
    });
  }
  for (const asset of game.mediaAssets ?? []) {
    const isUserPhysicalAsset = (asset.source ?? "user_photo") === "user_photo";
    // Keep user physical photos inside "My Copy Photos" and hide when !isOwned
    if (!isOwned && isUserPhysicalAsset) continue;
    if (isUserPhysicalAsset && asset.type === "photo") continue;
    const href = api.getMediaUrl(itemId, asset.id);
    attachedFiles.push({
      key: `media-${asset.id}`,
      label: asset.originalFilename,
      sublabel: t(`media.${asset.type}` as MessageKey),
      href,
      kind: asset.type,
      previewUrl: asset.mimeType.startsWith("image/") ? href : undefined,
    });
  }
  if (hasPatches) {
    for (const patch of game.patches ?? []) {
      attachedFiles.push({
        key: `patch-${patch.id}`,
        label: patch.originalFilename || patch.name,
        sublabel: `${t("assets.patches")} · ${patch.format.toUpperCase()}`,
        href: api.getRomDownloadUrl(itemId, patch.id),
        kind: "patch",
      });
    }
  }
  if (hasSaves) {
    for (const save of game.saves ?? []) {
      attachedFiles.push({
        key: `save-${save.id}`,
        label: save.originalFilename || save.name,
        sublabel: t("assets.saves"),
        href: api.getSaveDownloadUrl(itemId, save.id),
        kind: "save",
      });
    }
  }

  function fileIcon(kind: AttachedFile["kind"]) {
    switch (kind) {
      case "rom":
        return <GameControllerIcon aria-hidden />;
      case "box":
        return <ImageIcon aria-hidden />;
      case "photo":
        return <CameraIcon aria-hidden />;
      case "manual":
        return <FileTextIcon aria-hidden />;
      case "patch":
        return <FileCodeIcon aria-hidden />;
      case "save":
        return <FloppyDiskIcon aria-hidden />;
    }
  }

  function handleSavePhysicalDetails(event: React.FormEvent) {
    event.preventDefault();
    patchItemMutation.mutate({
      purchasePrice: purchasePrice.trim() !== "" ? Number(purchasePrice) : null,
      currency: currency || "UAH",
      catalogId: catalogId.trim() || null,
      notes: notes.trim() || null,
    });
  }

  function handleDropCopyPhotos(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setPhotoDropActive(false);
    const files = Array.from(event.dataTransfer.files).filter((f) =>
      f.type.startsWith("image/"),
    );
    if (files.length > 0) {
      uploadCopyPhotosMutation.mutate(files);
    }
  }

  const tagList = getItemTagList(game);
  const meta = game.scrapedMetadata;

  const lightboxImages: LightboxImageItem[] = [
    ...(cover ? [{ url: cover, label: game.title }] : []),
    ...referenceArtwork
      .filter((art) => art.url !== cover)
      .map((art) => ({ url: art.url, label: art.label })),
    ...userCopyPhotos.map((photo) => ({
      url: api.getMediaUrl(itemId, photo.id),
      label: photo.originalFilename,
    })),
  ];

  function openLightboxForUrl(url: string) {
    const idx = lightboxImages.findIndex((img) => img.url === url);
    setLightboxIndex(idx >= 0 ? idx : 0);
  }

  return (
    <div>
      <header className="page-header" style={{ marginBottom: "1rem" }}>
        <Link to={`/groups/${game.groupId}`} className="with-icon" style={{ fontSize: "0.875rem" }}>
          <ArrowLeftIcon aria-hidden />
          {group?.name}
        </Link>
      </header>

      <div className="game-detail">
        <div>
          <div
            className="cover-large"
            style={{ ["--cover-aspect" as string]: coverAspect }}
          >
            {cover ? (
              <>
                <button
                  type="button"
                  className="cover-lightbox-trigger"
                  aria-label={game.title}
                  onClick={() => openLightboxForUrl(cover)}
                >
                  <BoxArtImage
                    src={cover}
                    alt={game.title}
                    aspectRatio={coverAspect}
                    rotation={coverRotation}
                    layout="intrinsic"
                  />
                </button>
                <button
                  type="button"
                  className="cover-rotate-btn"
                  title={t("game.rotateCover")}
                  aria-label={t("game.rotateCover")}
                  disabled={rotateCover.isPending}
                  onClick={() =>
                    rotateCover.mutate(nextCoverRotation(coverRotation))
                  }
                >
                  <ArrowClockwiseIcon aria-hidden />
                </button>
              </>
            ) : (
              <div className="empty-state">{t("game.noCover")}</div>
            )}
          </div>

          <div className="cover-badges">
            {group?.name && <span className="badge">{group.name}</span>}
            {game.region && (
              <span className="badge badge-wishlist">
                {t(`region.${(LEGACY_REGION_MAP[game.region] ?? game.region) as Region}` as MessageKey)}
              </span>
            )}
            {game.condition && (
              <span className="badge quick-add-badge-ok">
                {t(`condition.${game.condition as GameCondition}` as MessageKey)}
              </span>
            )}
            {game.isPirate && (
              <span className="badge badge-pirate">{t("game.pirateBadge")}</span>
            )}
          </div>

          <div className="cover-actions">
            {hasRom && (
              <input
                ref={romInputRef}
                type="file"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) uploadRomMutation.mutate(file);
                }}
              />
            )}
            {canPlay ? (
              <button
                type="button"
                className="btn-primary with-icon cover-play-btn"
                onClick={() => {
                  setShowEmulator(true);
                  requestAnimationFrame(() => {
                    document
                      .getElementById("emulator-section")
                      ?.scrollIntoView({ behavior: "smooth", block: "center" });
                  });
                }}
              >
                <PlayIcon weight="fill" aria-hidden />
                {t("game.play")}
              </button>
            ) : hasRom && !game.romFile ? (
              <button
                type="button"
                className="btn-secondary with-icon cover-play-btn"
                disabled={uploadRomMutation.isPending}
                onClick={() => romInputRef.current?.click()}
              >
                <UploadSimpleIcon aria-hidden />
                {uploadRomMutation.isPending ? "Uploading…" : "Upload ROM"}
              </button>
            ) : (
              <GameDownloadMenu
                gameId={itemId}
                patchId={selectedPatchId}
                hasRom={hasRom && !!game.romFile}
                hasPack={hasPack}
              />
            )}
            <GameActionsMenu
              gameId={itemId}
              groupId={game.groupId}
              gameTitle={game.title}
              align={
                canPlay || (hasRom && !game.romFile) || hasPack ? "end" : "start"
              }
              romDownloadUrl={
                canPlay && hasRom && game.romFile
                  ? api.getRomDownloadUrl(itemId, selectedPatchId)
                  : null
              }
              packDownloadUrl={
                canPlay && hasPack ? api.getPackDownloadUrl(itemId) : null
              }
              onScrape={hasScrape ? () => scrapeMutation.mutate() : undefined}
              scraping={scrapeMutation.isPending}
            />
          </div>
          {scrapeMutation.isPending && (
            <div className="cover-status-pill" role="status" aria-live="polite">
              <ArrowsClockwiseIcon className="is-spinning" aria-hidden />
              <span>{t("game.scraping")}</span>
            </div>
          )}
          {scrapeError && <p className="error">{scrapeError}</p>}
        </div>

        <div>
          <div className="detail-title-row detail-title-row--inline">
            <div>
              <h1 style={{ fontSize: "1.75rem", fontWeight: 700, letterSpacing: "-0.02em", margin: 0 }}>
                {game.title}
              </h1>
              {game.altTitle && game.altTitle !== game.title && (
                <p className="detail-alt-title">{game.altTitle}</p>
              )}
              {meta?.title && meta.title !== game.title && meta.title !== game.altTitle && (
                <p className="detail-alt-title">{meta.title}</p>
              )}
              {(() => {
                const parts = [
                  game.catalogId,
                  meta?.publisher,
                  meta?.releaseDate?.match(/\b(19\d{2}|20\d{2})\b/)?.[1],
                  meta?.developer && meta.developer !== meta.publisher ? meta.developer : null,
                ].filter(Boolean);
                return parts.length > 0 ? (
                  <p className="detail-meta-line">{parts.join(" · ")}</p>
                ) : null;
              })()}
            </div>
            {!isWishlist && (
              <label className={`owned-toggle-pill ${isOwned ? "is-owned" : ""}`}>
                <input
                  type="checkbox"
                  checked={isOwned}
                  disabled={patchItemMutation.isPending}
                  onChange={(e) =>
                    patchItemMutation.mutate({ isOwned: e.target.checked })
                  }
                />
                <span>{t("game.ownedToggle")}</span>
              </label>
            )}
          </div>

          <div className="card" style={{ marginBottom: "1rem" }}>
            <h3 style={{ marginBottom: "0.75rem" }}>{t("game.info")}</h3>
            <dl
              style={{
                display: "grid",
                gridTemplateColumns: "140px 1fr",
                gap: "0.5rem",
                fontSize: "0.9rem",
              }}
            >
              <dt style={{ color: "var(--text-muted)" }}>{t("common.platform")}</dt>
              <dd>{group?.name}</dd>
              {game.kind && (
                <>
                  <dt style={{ color: "var(--text-muted)" }}>{t("common.kind")}</dt>
                  <dd>{game.kind.name}</dd>
                </>
              )}
              {game.region && (
                <>
                  <dt style={{ color: "var(--text-muted)" }}>{t("game.region")}</dt>
                  <dd>
                    {t(
                      `region.${(LEGACY_REGION_MAP[game.region] ?? game.region) as Region}` as MessageKey,
                    )}
                  </dd>
                </>
              )}
              {meta?.releaseDate && (
                <>
                  <dt style={{ color: "var(--text-muted)" }}>{t("game.releaseDate")}</dt>
                  <dd>{meta.releaseDate}</dd>
                </>
              )}
              {meta?.developer && (
                <>
                  <dt style={{ color: "var(--text-muted)" }}>{t("game.developer")}</dt>
                  <dd>{meta.developer}</dd>
                </>
              )}
              {meta?.publisher && (
                <>
                  <dt style={{ color: "var(--text-muted)" }}>{t("game.publisher")}</dt>
                  <dd>{meta.publisher}</dd>
                </>
              )}
              {meta?.players && (
                <>
                  <dt style={{ color: "var(--text-muted)" }}>{t("game.players")}</dt>
                  <dd>{meta.players}</dd>
                </>
              )}
              {meta?.rating != null && (
                <>
                  <dt style={{ color: "var(--text-muted)" }}>{t("game.rating")}</dt>
                  <dd>★ {meta.rating} / 10</dd>
                </>
              )}
              {tagList.length > 0 && (
                <>
                  <dt style={{ color: "var(--text-muted)" }}>{t("game.tags")}</dt>
                  <dd>
                    <div className="genre-chip-row">
                      {tagList.map((tag) => (
                        <Link
                          key={tag.slug ?? tag.name}
                          to={tag.slug ? `/items?tag=${encodeURIComponent(tag.slug)}` : "/items"}
                          className="badge"
                        >
                          {tag.name}
                        </Link>
                      ))}
                    </div>
                  </dd>
                </>
              )}
              {isWishlist && game.purchasePrice != null && (
                <>
                  <dt style={{ color: "var(--text-muted)" }}>{t("game.targetPrice")}</dt>
                  <dd>
                    {game.purchasePrice.toLocaleString(numberLocale)}{" "}
                    {game.currency ?? "UAH"}
                  </dd>
                </>
              )}
              {hasRom && game.romFile && (
                <>
                  <dt style={{ color: "var(--text-muted)" }}>ROM</dt>
                  <dd style={{ fontFamily: "var(--mono)", fontSize: "0.75rem" }}>
                    CRC: {game.romFile.crc32}
                  </dd>
                </>
              )}
            </dl>
            {isWishlist && game.notes && (
              <p style={{ marginTop: "1rem", fontSize: "0.9rem", color: "var(--text-muted)" }}>
                {game.notes}
              </p>
            )}
          </div>

          {meta?.description && (
            <div className="card" style={{ marginBottom: "1rem" }}>
              <h3 style={{ marginBottom: "0.75rem" }}>{t("game.description")}</h3>
              <p style={{ fontSize: "0.9rem", whiteSpace: "pre-wrap" }}>
                {meta.description}
              </p>
            </div>
          )}

          {referenceArtwork.length > 0 && (
            <div className="card" style={{ marginBottom: "1rem" }}>
              <h3 style={{ marginBottom: "0.75rem" }}>{t("game.referenceMedia")}</h3>
              <div className="reference-media-strip">
                {referenceArtwork.map((art) => (
                  <button
                    key={art.key}
                    type="button"
                    className="reference-media-tile"
                    title={art.label}
                    onClick={() => openLightboxForUrl(art.url)}
                  >
                    <img src={art.url} alt={art.label} loading="lazy" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {!isWishlist && isOwned && (
            <section className="card physical-copy-panel" style={{ marginBottom: "1rem" }}>
              {/* Physical copy form & PriceCharting temporarily hidden on detail page (editable via Edit) */}
              {showPhysicalCopyPanel && (
              <div className="section-card-header">
                <h3>{t("game.physicalCopy")}</h3>
              </div>
              )}

              {showPhysicalCopyPanel && (
              <div className="physical-copy-grid">
                <form className="physical-copy-form" onSubmit={handleSavePhysicalDetails}>
                  <div className="form-group">
                    <label>{t("game.condition")}</label>
                    <select
                      value={game.condition ?? ""}
                      onChange={(e) =>
                        patchItemMutation.mutate({
                          condition: (e.target.value as GameCondition) || null,
                        })
                      }
                    >
                      <option value="">{t("common.notSpecified")}</option>
                      {GAME_CONDITIONS.map((c) => (
                        <option key={c} value={c}>
                          {t(`condition.${c}` as MessageKey)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="form-group">
                    <label>{t("editGame.purchasePrice")}</label>
                    <div style={{ display: "flex", gap: "0.5rem" }}>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={purchasePrice}
                        onChange={(e) => setPurchasePrice(e.target.value)}
                        style={{ flex: 1 }}
                      />
                      <select
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value)}
                        style={{ width: 88 }}
                      >
                        <option value="UAH">UAH</option>
                        <option value="USD">USD</option>
                        <option value="EUR">EUR</option>
                        <option value="JPY">JPY</option>
                      </select>
                    </div>
                  </div>

                  <div className="form-group">
                    <label>{t("game.catalogId")}</label>
                    <input
                      value={catalogId}
                      onChange={(e) => setCatalogId(e.target.value)}
                      placeholder={t("editGame.catalogIdPlaceholder")}
                      spellCheck={false}
                      autoCapitalize="characters"
                    />
                  </div>

                  <div className="form-group">
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={Boolean(game.isPirate)}
                        onChange={(e) =>
                          patchItemMutation.mutate({ isPirate: e.target.checked })
                        }
                      />
                      {t("editGame.isPirate")}
                    </label>
                  </div>

                  <div className="form-group">
                    <label>{t("editGame.notes")}</label>
                    <textarea
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                    />
                  </div>

                  <button
                    type="submit"
                    className="btn-primary with-icon"
                    disabled={patchItemMutation.isPending}
                  >
                    <FloppyDiskIcon aria-hidden />
                    {patchItemMutation.isPending
                      ? t("common.saving")
                      : t("game.savePhysical")}
                  </button>
                </form>

                <div className="physical-copy-valuation">
                  <div className="section-card-header" style={{ marginBottom: "0.75rem" }}>
                    <h4 style={{ margin: 0 }}>{t("game.prices")}</h4>
                    <button
                      type="button"
                      className="btn-secondary with-icon"
                      disabled={syncPrices.isPending}
                      onClick={() => syncPrices.mutate()}
                    >
                      <ArrowsClockwiseIcon aria-hidden />
                      {syncPrices.isPending ? t("game.priceSyncing") : t("game.priceSync")}
                    </button>
                  </div>

                  {priceSyncError && (
                    <p className="error" style={{ marginBottom: "0.75rem" }}>
                      {priceSyncError}
                    </p>
                  )}

                  {(() => {
                    const pc = meta?.pricecharting;
                    if (!pc) {
                      return (
                        <p style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>
                          {t("dashboard.noMarketPrices")}
                        </p>
                      );
                    }
                    const activeKey = pricechartingKeyForCondition(
                      game.condition as GameCondition | null,
                    );
                    const rows: Array<{
                      key: PriceChartingPriceKey;
                      label: string;
                      value: number | null;
                    }> = [
                      { key: "loose", label: t("game.priceLoose"), value: pc.loose },
                      { key: "cib", label: t("game.priceCib"), value: pc.cib },
                      { key: "newPrice", label: t("game.priceNew"), value: pc.newPrice },
                      { key: "boxOnly", label: t("game.priceBoxOnly"), value: pc.boxOnly },
                      {
                        key: "manualOnly",
                        label: t("game.priceManualOnly"),
                        value: pc.manualOnly ?? null,
                      },
                    ];
                    return (
                      <div>
                        <div className="price-condition-list">
                          {rows.map((row) => {
                            const active = activeKey === row.key;
                            return (
                              <div
                                key={row.key}
                                className={`price-condition-row${active ? " is-active" : ""}`}
                              >
                                <span className="price-condition-row__label">
                                  {row.label}
                                  {active && (
                                    <span className="badge price-condition-row__badge">
                                      {t("game.priceYourCondition")}
                                    </span>
                                  )}
                                </span>
                                <span className="price-condition-row__value">
                                  {row.value != null
                                    ? `$${row.value.toLocaleString(numberLocale, {
                                        minimumFractionDigits: 2,
                                        maximumFractionDigits: 2,
                                      })}`
                                    : "—"}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                        <div
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            gap: "0.5rem 1rem",
                            marginTop: "0.65rem",
                            fontSize: "0.8rem",
                            color: "var(--text-muted)",
                          }}
                        >
                          <a
                            href={pc.url}
                            target="_blank"
                            rel="noreferrer"
                            className="with-icon"
                          >
                            <ArrowSquareOutIcon aria-hidden />
                            {t("game.priceOpen")}
                          </a>
                          <span>
                            {t("game.priceSyncedAt", {
                              date: new Date(pc.syncedAt).toLocaleString(numberLocale),
                            })}
                          </span>
                        </div>
                        {pc.productName && (
                          <p
                            style={{
                              margin: "0.35rem 0 0",
                              fontSize: "0.8rem",
                              color: "var(--text-muted)",
                            }}
                          >
                            {pc.productName}
                            {pc.consoleName ? ` · ${pc.consoleName}` : ""}
                          </p>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>
              )}

              <div className="my-copy-photos-section">
                <h4>{t("game.myCopyPhotos")}</h4>
                <div
                  className={`my-copy-dropzone ${photoDropActive ? "is-dragging" : ""}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => copyPhotoInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      copyPhotoInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setPhotoDropActive(true);
                  }}
                  onDragLeave={() => setPhotoDropActive(false)}
                  onDrop={handleDropCopyPhotos}
                >
                  <UploadSimpleIcon aria-hidden />
                  <span>{t("game.myCopyPhotosDropzone")}</span>
                  <input
                    ref={copyPhotoInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      if (files.length > 0) {
                        uploadCopyPhotosMutation.mutate(files);
                      }
                      e.target.value = "";
                    }}
                  />
                </div>

                {userCopyPhotos.length > 0 ? (
                  <div className="my-copy-photo-grid">
                    {userCopyPhotos.map((photo) => {
                      const url = api.getMediaUrl(itemId, photo.id);
                      return (
                        <div key={photo.id} className="my-copy-photo-card">
                          <button
                            type="button"
                            className="my-copy-photo-trigger"
                            aria-label={photo.originalFilename}
                            onClick={() => openLightboxForUrl(url)}
                          >
                            <img src={url} alt={photo.originalFilename} loading="lazy" />
                          </button>
                          <button
                            type="button"
                            className="my-copy-photo-delete"
                            title={t("common.delete")}
                            aria-label={t("common.delete")}
                            disabled={deleteCopyPhotoMutation.isPending}
                            onClick={() => deleteCopyPhotoMutation.mutate(photo.id)}
                          >
                            <TrashIcon aria-hidden />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginTop: "0.5rem" }}>
                    {t("game.myCopyPhotosEmpty")}
                  </p>
                )}
              </div>
            </section>
          )}

          {attachedFiles.length > 0 && (
            <div className="card" style={{ marginBottom: "1rem" }}>
              <h3 style={{ marginBottom: "0.75rem" }}>{t("game.files")}</h3>
              <div className="file-icon-grid">
                {attachedFiles.map((file) => (
                  <a
                    key={file.key}
                    href={file.href}
                    target="_blank"
                    rel="noreferrer"
                    className={`file-icon-tile${file.previewUrl ? " file-icon-tile--preview" : ""}`}
                    title={file.label}
                  >
                    {file.previewUrl ? (
                      <span className="file-icon-tile__preview">
                        <img src={file.previewUrl} alt={file.label} />
                      </span>
                    ) : (
                      <span className="file-icon-tile__icon">{fileIcon(file.kind)}</span>
                    )}
                    <span className="file-icon-tile__label">{file.label}</span>
                    <span className="file-icon-tile__meta">{file.sublabel}</span>
                  </a>
                ))}
              </div>
            </div>
          )}

          <div className="game-play-row" id="emulator-section">
            {hasEmulator && (
              <EmulatorView
                itemId={itemId}
                core={group?.emulatorCore ?? ""}
                patchId={selectedPatchId}
                saveId={selectedSaveId}
                locale={locale}
                active={showEmulator}
                canPlay={canPlay}
                onToggle={() => setShowEmulator((v) => !v)}
              />
            )}

            {hasPatches && (
              <GamePatchesPanel
                gameId={itemId}
                patches={game.patches ?? []}
                selectedPatchId={selectedPatchId}
                onSelectPatchId={setSelectedPatchId}
              />
            )}

            {hasSaves && (
              <div className="card">
                <div className="section-card-header">
                  <h3>{t("game.saves")}</h3>
                  <button
                    className="btn-secondary with-icon"
                    onClick={() => saveInputRef.current?.click()}
                  >
                    <PlusIcon aria-hidden />
                    {t("game.addSave")}
                  </button>
                  <input
                    ref={saveInputRef}
                    type="file"
                    accept=".srm,.sav"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) saveMutation.mutate(file);
                      e.target.value = "";
                    }}
                  />
                </div>

                {game.saves && game.saves.length > 0 ? (
                  <ul className="patch-list">
                    {game.saves.map((save) => (
                      <li key={save.id} className="patch-item">
                        <div>
                          <strong>{save.name}</strong>
                          <span className="badge" style={{ marginLeft: "0.5rem" }}>
                            {save.format.toUpperCase()}
                          </span>
                          {selectedSaveId === save.id && (
                            <span className="badge" style={{ marginLeft: "0.5rem" }}>
                              ✓
                            </span>
                          )}
                        </div>
                        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                          <button
                            className="btn-secondary with-icon"
                            style={{ padding: "0.3rem 0.6rem", fontSize: "0.8rem" }}
                            onClick={() =>
                              setSelectedSaveId(
                                selectedSaveId === save.id ? undefined : save.id,
                              )
                            }
                          >
                            <CheckIcon aria-hidden />
                            {t("game.select")}
                          </button>
                          <a
                            href={api.getSaveDownloadUrl(itemId, save.id)}
                            className="btn-secondary with-icon"
                            style={{ padding: "0.3rem 0.6rem", fontSize: "0.8rem" }}
                          >
                            <DownloadSimpleIcon aria-hidden />
                            {t("common.download")}
                          </a>
                          <button
                            className="btn-danger with-icon"
                            style={{ padding: "0.3rem 0.6rem", fontSize: "0.8rem" }}
                            onClick={() => deleteSaveMutation.mutate(save.id)}
                          >
                            <TrashIcon aria-hidden />
                            {t("common.delete")}
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p style={{ color: "var(--text-muted)", fontSize: "0.875rem", marginTop: "0.5rem" }}>
                    {t("game.noSaves")}
                  </p>
                )}
                {selectedSaveId && (
                  <p style={{ marginTop: "0.5rem", fontSize: "0.8rem", color: "var(--accent)" }}>
                    {t("game.saveSelected", { id: selectedSaveId })}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <ImageLightbox
        images={lightboxImages}
        index={lightboxIndex}
        onChangeIndex={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
      />
    </div>
  );
}
