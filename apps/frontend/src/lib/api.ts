import type {
  BulkImportResponse,
  CreateGroupInput,
  CreateItemInput,
  CreateKindInput,
  CreateTagInput,
  DashboardStats,
  Game,
  Group,
  ImportQueueStatusResponse,
  Item,
  Kind,
  MediaSource,
  Platform,
  PublicAppSettings,
  QuickAddLookupResultItem,
  GameCondition,
  Region,
  ResolveImportJobInput,
  Tag,
  ScrapePreviewInput,
  ScrapePreviewResult,
  RomLibraryScanResult,
  UpdateAppSettingsInput,
  UpdateGroupInput,
  UpdateItemInput,
  UploadRomTask,
} from "@shellf/shared";

const API_BASE = "/api";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    const raw = (err as { error?: unknown }).error;
    const message =
      typeof raw === "string"
        ? raw
        : raw != null
          ? JSON.stringify(raw)
          : res.statusText || "Request failed";
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  getSettings: () => request<PublicAppSettings>("/settings"),
  updateSettings: (data: UpdateAppSettingsInput) =>
    request<PublicAppSettings>("/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  scanRomLibrary: () =>
    request<RomLibraryScanResult>("/settings/rom-library/scan", {
      method: "POST",
    }),

  getKinds: () => request<Kind[]>("/kinds"),
  createKind: (data: CreateKindInput) =>
    request<Kind>("/kinds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),

  getGroups: (params?: { kindId?: number }) => {
    const q = new URLSearchParams();
    if (params?.kindId) q.set("kindId", String(params.kindId));
    const qs = q.toString();
    return request<Group[]>(`/groups${qs ? `?${qs}` : ""}`);
  },
  getGroup: (id: number) => request<Group>(`/groups/${id}`),
  createGroup: (data: CreateGroupInput) =>
    request<Group>("/groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  updateGroup: (id: number, data: UpdateGroupInput) =>
    request<Group>(`/groups/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  getDashboard: () => request<DashboardStats>("/groups/stats/dashboard"),

  getTags: () => request<Tag[]>("/tags"),
  createTag: (data: CreateTagInput) =>
    request<Tag>("/tags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  deleteTag: (id: number) =>
    request<{ ok: boolean }>(`/tags/${id}`, { method: "DELETE" }),

  getItems: (params?: {
    groupId?: number;
    platformId?: number;
    search?: string;
    tag?: string;
    tagId?: number;
    isOwned?: boolean;
  }) => {
    const q = new URLSearchParams();
    const groupId = params?.groupId ?? params?.platformId;
    if (groupId) q.set("groupId", String(groupId));
    if (params?.search) q.set("search", params.search);
    if (params?.tag) q.set("tag", params.tag);
    if (params?.tagId) q.set("tagId", String(params.tagId));
    if (params?.isOwned !== undefined) q.set("isOwned", String(params.isOwned));
    const qs = q.toString();
    return request<Item[]>(`/items${qs ? `?${qs}` : ""}`);
  },
  getItem: (id: number) => request<Item>(`/items/${id}`),
  createItem: (data: CreateItemInput | Record<string, unknown>) =>
    request<Item>("/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  updateItem: (id: number, data: UpdateItemInput | Record<string, unknown>) =>
    request<Item>(`/items/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  deleteItem: (id: number) =>
    request<{ ok: boolean }>(`/items/${id}`, { method: "DELETE" }),
  deleteRom: (id: number) =>
    request<{ ok: boolean }>(`/items/${id}/rom`, { method: "DELETE" }),
  uploadRom: (id: number, file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<Item>(`/items/${id}/rom`, { method: "POST", body: fd });
  },
  uploadMedia: (
    id: number,
    file: File,
    type: string,
    replace?: boolean,
    source?: MediaSource,
  ) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("type", type);
    if (source) fd.append("source", source);
    const qs = replace ? "?replace=true" : "";
    return request<unknown>(`/items/${id}/media${qs}`, { method: "POST", body: fd });
  },
  deleteMedia: (itemId: number, assetId: number) =>
    request<{ ok: boolean }>(`/items/${itemId}/media/${assetId}`, {
      method: "DELETE",
    }),
  /** Clears box media and scraped coverUrl so no ScreenScraper fallback remains. */
  clearCover: (id: number) =>
    request<Item>(`/items/${id}/cover`, { method: "DELETE" }),
  getMediaUrl: (itemId: number, assetId: number) =>
    `/api/items/${itemId}/media/${assetId}`,
  getRomDownloadUrl: (id: number, patchId?: number, inline?: boolean) => {
    const q = new URLSearchParams();
    if (patchId) q.set("patchId", String(patchId));
    if (inline) q.set("inline", "1");
    const qs = q.toString();
    return `/api/items/${id}/rom${qs ? `?${qs}` : ""}`;
  },
  getPackDownloadUrl: (id: number) => `/api/items/${id}/pack`,
  getPlayInfo: (id: number, patchId?: number) =>
    request<{ romUrl: string; core: string; title: string }>(
      `/items/${id}/play${patchId ? `?patchId=${patchId}` : ""}`,
    ),
  getPatches: (id: number) =>
    request<Array<{ id: number; name: string; format: string }>>(
      `/items/${id}/patches`,
    ),
  uploadPatch: (id: number, file: File, name?: string) => {
    const fd = new FormData();
    fd.append("file", file);
    if (name) fd.append("name", name);
    return request<unknown>(`/items/${id}/patches`, { method: "POST", body: fd });
  },
  deletePatch: (itemId: number, patchId: number) =>
    request<{ ok: boolean }>(`/items/${itemId}/patches/${patchId}`, {
      method: "DELETE",
    }),
  getSaves: (id: number) =>
    request<
      Array<{
        id: number;
        name: string;
        format: string;
        originalFilename: string;
        size: number;
      }>
    >(`/items/${id}/saves`),
  uploadSave: (id: number, file: File, name?: string) => {
    const fd = new FormData();
    fd.append("file", file);
    if (name) fd.append("name", name);
    return request<unknown>(`/items/${id}/saves`, { method: "POST", body: fd });
  },
  deleteSave: (itemId: number, saveId: number) =>
    request<{ ok: boolean }>(`/items/${itemId}/saves/${saveId}`, {
      method: "DELETE",
    }),
  getSaveDownloadUrl: (itemId: number, saveId: number) =>
    `/api/items/${itemId}/saves/${saveId}`,
  scrapeItem: (id: number) =>
    request<Item>(`/items/${id}/scrape`, { method: "POST" }),
  scrapePreview: (data: ScrapePreviewInput) =>
    request<ScrapePreviewResult>("/items/scrape-preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  syncItemPrices: (id: number) =>
    request<Item>(`/items/${id}/prices/sync`, { method: "POST" }),

  bulkImportRoms: (tasks: UploadRomTask[]) => {
    const fd = new FormData();
    const metadata = tasks.map((t) => ({
      groupId: t.groupId,
      relativePath: t.relativePath,
    }));
    for (const task of tasks) {
      fd.append("files", task.file);
    }
    fd.append("metadata", JSON.stringify(metadata));
    return request<BulkImportResponse>("/items/bulk-import", {
      method: "POST",
      body: fd,
    });
  },
  getImportQueueStatus: () =>
    request<ImportQueueStatusResponse>("/import-queue/status"),
  resolveImportJob: (jobId: number, data: ResolveImportJobInput) =>
    request<{ ok: boolean; action: string; mergedIntoItemId?: number }>(
      `/import-queue/${jobId}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      },
    ),
  clearCompletedImportJobs: () =>
    request<{ ok: boolean; deleted: number }>("/import-queue/clear-completed", {
      method: "POST",
    }),
  dismissProblemImportJobs: () =>
    request<{ ok: boolean; deleted: number }>("/import-queue/dismiss-problems", {
      method: "POST",
    }),
  localizeScrapedMedia: () =>
    request<{ checked: number; updated: number }>("/items/localize-media", {
      method: "POST",
    }),
  enqueueMissingMetadata: () =>
    request<{ queued: number; skipped: number }>("/items/enqueue-missing-metadata", {
      method: "POST",
    }),
  cancelScrapeQueue: () =>
    request<{ cancelled: number }>("/items/cancel-scrape-queue", {
      method: "POST",
    }),
  quickLookupCodes: (data: {
    raw: string;
    defaultCondition: GameCondition;
    force?: boolean;
  }) =>
    request<{ items: QuickAddLookupResultItem[] }>("/items/quick-lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  quickLookupByTitle: (data: {
    code: string;
    codeType: "serial" | "barcode" | "url";
    title: string;
    groupId?: number | null;
    groupSlug?: string | null;
    region?: Region | null;
    condition: GameCondition;
  }) =>
    request<{ item: QuickAddLookupResultItem }>("/items/quick-lookup-title", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  quickAddItems: (data: {
    isOwned: boolean;
    items: Array<{
      code: string;
      codeType?: "serial" | "barcode" | "url";
      title: string;
      altTitle?: string | null;
      groupId: number;
      region?: Region | null;
      condition: GameCondition;
      releaseDate?: string | null;
      description?: string | null;
      genres?: string[];
      coverUrl?: string | null;
    }>;
  }) =>
    request<{
      created: number;
      items: Array<{ id: number; title: string; catalogId: string | null }>;
    }>("/items/quick-add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),

  /** @deprecated Use getGroups */
  getPlatforms: () => api.getGroups() as Promise<Platform[]>,
  /** @deprecated Use getGroup */
  getPlatform: (id: number) => api.getGroup(id) as Promise<Platform>,
  /** @deprecated Use getItems */
  getGames: (params?: { platformId?: number; groupId?: number; search?: string }) =>
    api.getItems(params) as Promise<Game[]>,
  /** @deprecated Use getItem */
  getGame: (id: number) => api.getItem(id) as Promise<Game>,
  /** @deprecated Use createItem */
  createGame: (data: Record<string, unknown>) =>
    api.createItem(data) as Promise<Game>,
  /** @deprecated Use updateItem */
  updateGame: (id: number, data: Record<string, unknown>) =>
    api.updateItem(id, data) as Promise<Game>,
  /** @deprecated Use deleteItem */
  deleteGame: (id: number) => api.deleteItem(id),
  /** @deprecated Use scrapeItem */
  scrapeGame: (id: number) => api.scrapeItem(id) as Promise<Game>,
};

export function getItemCover(item: Item | Game): string | null {
  const userBox = item.mediaAssets?.find(
    (m) => m.type === "box" && m.source !== "scraped",
  );
  if (userBox) return api.getMediaUrl(item.id, userBox.id);

  const media = item.scrapedMetadata?.media;
  const wantsCartArt =
    item.condition === "cart_only" || item.condition === "loose";
  const conditionCover = wantsCartArt ? media?.support2dUrl : media?.box2dUrl;
  if (conditionCover) return conditionCover;

  if (!wantsCartArt) {
    const scrapedBox = item.mediaAssets?.find(
      (m) => m.type === "box" && m.source === "scraped",
    );
    if (scrapedBox) return api.getMediaUrl(item.id, scrapedBox.id);
  }

  if (!item.isOwned && item.scrapedMetadata?.coverUrl) {
    return item.scrapedMetadata.coverUrl;
  }
  if (item.scrapedMetadata?.coverUrl) return item.scrapedMetadata.coverUrl;
  const fallbackScrapedBox = item.mediaAssets?.find(
    (m) => m.type === "box" && m.source === "scraped",
  );
  if (fallbackScrapedBox) return api.getMediaUrl(item.id, fallbackScrapedBox.id);
  return null;
}

export function getItemTagList(item: Item | Game): Array<{ name: string; slug?: string }> {
  if (item.tags?.length) {
    return item.tags.map((t) => ({ name: t.name, slug: t.slug }));
  }
  return (item.genres ?? []).map((name) => ({ name }));
}

/** @deprecated Use getItemCover */
export const getGameCover = getItemCover;
