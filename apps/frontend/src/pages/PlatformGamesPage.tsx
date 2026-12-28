import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  FloppyDiskIcon,
  FolderSimplePlusIcon,
  PencilSimpleIcon,
  PlusIcon,
  XIcon,
} from "@phosphor-icons/react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  getBoxArtAspectRatio,
  isWishlistKind,
  kindHasFeature,
  LEGACY_REGION_MAP,
  type GameCondition,
  type Region,
} from "@shellf/shared";
import { api, getItemCover, getItemTagList } from "../lib/api";
import { BoxArtImage } from "../components/BoxArtImage";
import { useBulkImport } from "../components/BulkImportProvider";
import { PhotoGrid } from "../components/PhotoGrid";
import { useI18n, type MessageKey } from "../lib/i18n";
import {
  OwnershipFilterTabs,
  TagFilterChips,
  ownershipToQueryBoolean,
  parseOwnershipParam,
  type OwnershipFilter,
} from "./ItemsPage";

export function PlatformGamesPage() {
  const { id } = useParams<{ id: string }>();
  const groupId = Number(id);
  const { t } = useI18n();
  const { openFilePicker } = useBulkImport();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTag = searchParams.get("tag") ?? "";
  const ownership = parseOwnershipParam(searchParams.get("isOwned"));
  const isOwnedParam = ownershipToQueryBoolean(ownership);

  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [kindId, setKindId] = useState<number | "">("");
  const [emulatorCore, setEmulatorCore] = useState("");
  const [formError, setFormError] = useState("");

  const { data: group } = useQuery({
    queryKey: ["group", groupId],
    queryFn: () => api.getGroup(groupId),
    enabled: !!groupId,
  });

  const { data: kinds } = useQuery({
    queryKey: ["kinds"],
    queryFn: api.getKinds,
  });

  const { data: items, isLoading, error } = useQuery({
    queryKey: [
      "items",
      { groupId, tag: activeTag || undefined, isOwned: isOwnedParam },
    ],
    queryFn: () =>
      api.getItems({
        groupId,
        ...(activeTag ? { tag: activeTag } : {}),
        ...(isOwnedParam !== undefined ? { isOwned: isOwnedParam } : {}),
      }),
    enabled: !!groupId,
  });

  useEffect(() => {
    if (!group || editing) return;
    setName(group.name);
    setKindId(group.kindId ?? "");
    setEmulatorCore(group.emulatorCore ?? "");
  }, [group, editing]);

  const updateMutation = useMutation({
    mutationFn: () =>
      api.updateGroup(groupId, {
        name: name.trim(),
        kindId: Number(kindId),
        emulatorCore: emulatorCore.trim() || null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["group", groupId] });
      queryClient.invalidateQueries({ queryKey: ["groups"] });
      queryClient.invalidateQueries({ queryKey: ["items"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      setEditing(false);
      setFormError("");
    },
    onError: (err) => setFormError((err as Error).message),
  });

  const groupTags = useMemo(() => {
    const map = new Map<string, { id: number; name: string; slug: string }>();
    for (const item of items ?? []) {
      for (const tag of item.tags ?? []) {
        map.set(tag.slug, tag);
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);

  const { data: allGroupItems } = useQuery({
    queryKey: ["items", { groupId, forTags: true }],
    queryFn: () => api.getItems({ groupId }),
    enabled: !!groupId,
  });

  const chipTags = useMemo(() => {
    const map = new Map<string, { id: number; name: string; slug: string }>();
    for (const item of allGroupItems ?? items ?? []) {
      for (const tag of item.tags ?? []) {
        map.set(tag.slug, tag);
      }
    }
    if (activeTag && !map.has(activeTag)) {
      map.set(activeTag, { id: -1, name: activeTag, slug: activeTag });
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [allGroupItems, items, activeTag]);

  useEffect(() => {
    if (!editing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !updateMutation.isPending) {
        setEditing(false);
        setFormError("");
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [editing, updateMutation.isPending]);

  function startEdit() {
    if (!group) return;
    setName(group.name);
    setKindId(group.kindId ?? "");
    setEmulatorCore(group.emulatorCore ?? "");
    setFormError("");
    setEditing(true);
  }

  function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setFormError(t("platforms.createErrorName"));
      return;
    }
    if (kindId === "") {
      setFormError(t("platforms.createErrorKind"));
      return;
    }
    updateMutation.mutate();
  }

  if (isLoading) return <p>{t("common.loading")}</p>;
  if (error) return <p className="error">{(error as Error).message}</p>;

  const coverAspect = getBoxArtAspectRatio(group?.slug);
  const groupKind = kinds?.find((k) => k.id === group?.kindId);
  const kindName = groupKind?.name;
  const supportsRom = !groupKind || kindHasFeature(groupKind.features, "rom");

  return (
    <div>
      <header className="page-header" style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1>{group?.name ?? t("platformGames.fallbackTitle")}</h1>
          <p>
            {kindName ? `${kindName} · ` : ""}
            {t("platformGames.inCollection", { count: items?.length ?? 0 })}
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn-secondary with-icon" onClick={startEdit}>
            <PencilSimpleIcon aria-hidden />
            {t("platformGames.edit")}
          </button>
          {supportsRom && (
            <button
              type="button"
              className="btn-secondary with-icon"
              onClick={() => openFilePicker(groupId)}
            >
              <FolderSimplePlusIcon aria-hidden />
              {t("bulkImport.importBtn")}
            </button>
          )}
          <Link to="/items/new" className="btn-primary with-icon">
            <PlusIcon weight="bold" aria-hidden />
            {t("platformGames.addGame")}
          </Link>
        </div>
      </header>

      {editing &&
        createPortal(
          <div
            className="confirm-overlay"
            role="presentation"
            onClick={() => {
              if (!updateMutation.isPending) {
                setEditing(false);
                setFormError("");
              }
            }}
          >
            <form
              className="confirm-dialog card"
              role="dialog"
              aria-modal="true"
              aria-labelledby="edit-group-title"
              style={{ maxWidth: 480, width: "100%" }}
              onClick={(event) => event.stopPropagation()}
              onSubmit={handleSave}
            >
              <div className="section-card-header" style={{ marginBottom: "1rem" }}>
                <h3 id="edit-group-title" style={{ margin: 0 }}>
                  {t("platformGames.edit")}
                </h3>
                <button
                  type="button"
                  className="bulk-icon-btn"
                  aria-label={t("common.cancel")}
                  disabled={updateMutation.isPending}
                  onClick={() => {
                    setEditing(false);
                    setFormError("");
                  }}
                >
                  <XIcon aria-hidden />
                </button>
              </div>
              <div className="form-group">
                <label>{t("platforms.createName")}</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("platforms.createNamePlaceholder")}
                  autoFocus
                />
              </div>
              <div className="form-group">
                <label>{t("platforms.createKind")}</label>
                <select
                  value={kindId}
                  onChange={(e) => setKindId(e.target.value ? Number(e.target.value) : "")}
                  required
                >
                  <option value="">{t("platforms.createKindRequired")}</option>
                  {kinds?.map((kind) => (
                    <option key={kind.id} value={kind.id}>
                      {kind.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label>{t("platforms.createEmulatorCore")}</label>
                <input
                  value={emulatorCore}
                  onChange={(e) => setEmulatorCore(e.target.value)}
                  placeholder="nes"
                />
              </div>
              {formError && <p className="error">{formError}</p>}
              <div className="confirm-dialog-actions">
                <button
                  type="button"
                  className="btn-secondary with-icon"
                  onClick={() => {
                    setEditing(false);
                    setFormError("");
                  }}
                  disabled={updateMutation.isPending}
                >
                  <XIcon aria-hidden />
                  {t("common.cancel")}
                </button>
                <button
                  type="submit"
                  className="btn-primary with-icon"
                  disabled={updateMutation.isPending}
                >
                  <FloppyDiskIcon aria-hidden />
                  {updateMutation.isPending ? t("common.saving") : t("common.save")}
                </button>
              </div>
            </form>
          </div>,
          document.body,
        )}

      <div className="tag-filter-bar tag-filter-bar--compact">
        <OwnershipFilterTabs
          value={ownership}
          onChange={(next: OwnershipFilter) => {
            const params: Record<string, string> = {};
            if (activeTag) params.tag = activeTag;
            if (next === "owned") params.isOwned = "true";
            if (next === "digital") params.isOwned = "false";
            setSearchParams(params);
          }}
        />
      </div>

      <TagFilterChips
        activeTag={activeTag}
        tags={chipTags.length ? chipTags : groupTags}
        onSelect={(slug) => {
          const params: Record<string, string> = {};
          if (slug) params.tag = slug;
          if (ownership === "owned") params.isOwned = "true";
          if (ownership === "digital") params.isOwned = "false";
          setSearchParams(params);
        }}
      />

      {!items?.length ? (
        <div className="empty-state">
          <p>{activeTag ? t("items.emptyTag") : t("platformGames.empty")}</p>
          <Link to="/items/new" className="btn-primary with-icon" style={{ marginTop: "1rem" }}>
            <PlusIcon aria-hidden />
            {t("platformGames.addGame")}
          </Link>
        </div>
      ) : (
        <PhotoGrid>
          {items.map((item) => {
            const cover = getItemCover(item);
            const tagList = getItemTagList(item);
            return (
              <Link key={item.id} to={`/items/${item.id}`} className="game-card">
                <div
                  className="game-card-cover"
                  style={{ ["--cover-aspect" as string]: coverAspect }}
                >
                  {cover ? (
                    <BoxArtImage
                      src={cover}
                      alt={item.title}
                      aspectRatio={coverAspect}
                      rotation={item.coverRotation}
                      layout="intrinsic"
                    />
                  ) : (
                    <span className="placeholder">?</span>
                  )}
                </div>
                <div className="game-card-body">
                  <h3>{item.title}</h3>
                  <div className="meta">
                    {item.region && (
                      <span>
                        {t(
                          `region.${(LEGACY_REGION_MAP[item.region] ?? item.region) as Region}` as MessageKey,
                        )}
                        {item.isOwned && item.condition ? " · " : ""}
                      </span>
                    )}
                    {item.isOwned &&
                      item.condition &&
                      t(`condition.${item.condition as GameCondition}` as MessageKey)}
                    {item.isOwned && item.isPirate && (
                      <span className="badge badge-pirate" style={{ marginLeft: "0.35rem" }}>
                        {t("game.pirateBadge")}
                      </span>
                    )}
                    {isWishlistKind(item.kind) && (
                      <span className="badge badge-wishlist" style={{ marginLeft: "0.35rem" }}>
                        {t("game.wishlistBadge")}
                      </span>
                    )}
                  </div>
                  {tagList.length > 0 && (
                    <div className="genre-chip-row game-card-genres">
                      {tagList.slice(0, 3).map((tag) => (
                        <span key={tag.slug ?? tag.name} className="badge">
                          {tag.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </Link>
            );
          })}
        </PhotoGrid>
      )}
    </div>
  );
}
