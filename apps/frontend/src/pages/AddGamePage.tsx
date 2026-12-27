import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  PlusIcon,
} from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import {
  kindHasFeature,
  parseRomFilename,
  type Region,
} from "@shellf/shared";
import { QuickAddByCode } from "../components/QuickAddByCode";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";

export function AddGamePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const [mode, setMode] = useState<"quick" | "manual">("quick");
  const [groupId, setGroupId] = useState<number | "">("");
  const [title, setTitle] = useState("");
  const [romFile, setRomFile] = useState<File | null>(null);
  const [detectedRegion, setDetectedRegion] = useState<Region | null>(null);
  const [autoScrape, setAutoScrape] = useState(true);
  const [error, setError] = useState("");

  const { data: groups } = useQuery({
    queryKey: ["groups"],
    queryFn: () => api.getGroups(),
  });

  const { data: kinds } = useQuery({
    queryKey: ["kinds"],
    queryFn: api.getKinds,
  });

  const selectedGroup = groups?.find((g) => g.id === groupId);
  const selectedKind =
    (selectedGroup?.kindId
      ? kinds?.find((k) => k.id === selectedGroup.kindId)
      : undefined) ?? kinds?.find((k) => k.slug === "game");
  const hasRomFeature = kindHasFeature(selectedKind?.features, "rom");
  const showScrape = kindHasFeature(selectedKind?.features, "scrape");

  const submitMutation = useMutation({
    mutationFn: async () => {
      const parsedFromRom = romFile ? parseRomFilename(romFile.name) : null;
      const resolvedTitle = (title.trim() || parsedFromRom?.title || "").trim();
      const resolvedRegion = detectedRegion ?? parsedFromRom?.region ?? null;

      const created = await api.createItem({
        groupId: Number(groupId),
        title: resolvedTitle,
        region: resolvedRegion,
      });

      if (romFile && hasRomFeature) {
        await api.uploadRom(created.id, romFile);
      }

      if (autoScrape && showScrape) {
        try {
          await api.scrapeItem(created.id);
        } catch {
          // Non-fatal: keep newly created digital item if scraper credentials are unset or offline.
        }
      }

      return created;
    },
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["items"] });
      queryClient.invalidateQueries({ queryKey: ["groups"] });
      queryClient.invalidateQueries({ queryKey: ["tags"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      navigate(`/items/${created.id}`);
    },
    onError: (err) => setError((err as Error).message),
  });

  function handleRomChange(file: File | null) {
    setRomFile(file);
    if (!file) {
      setDetectedRegion(null);
      return;
    }
    const parsed = parseRomFilename(file.name);
    setDetectedRegion(parsed.region);
    if (!title.trim()) {
      setTitle(parsed.title);
    }
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!groupId) {
      setError(t("addGame.errorTitlePlatform"));
      return;
    }
    const fallbackRomTitle = romFile ? parseRomFilename(romFile.name).title : "";
    if (!title.trim() && !fallbackRomTitle.trim()) {
      setError(t("addGame.errorTitlePlatform"));
      return;
    }
    setError("");
    submitMutation.mutate();
  }

  return (
    <div>
      <header className="page-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1>{mode === "quick" ? "Quick Add by Code" : t("addGame.title")}</h1>
          <p>
            {mode === "quick"
              ? "Paste serial codes (SLPS, DMG, SHVC, NUS) or barcodes (EAN-13 / UPC) to auto-detect platform, region & metadata."
              : t("addGame.subtitle")}
          </p>
        </div>
        <div className="genre-chip-row">
          <button
            type="button"
            className={mode === "quick" ? "genre-chip active" : "genre-chip"}
            onClick={() => setMode("quick")}
          >
            Quick Add by Code
          </button>
          <button
            type="button"
            className={mode === "manual" ? "genre-chip active" : "genre-chip"}
            onClick={() => setMode("manual")}
          >
            Manual Form
          </button>
        </div>
      </header>

      {mode === "quick" ? (
        <QuickAddByCode />
      ) : (
      <form className="card" style={{ maxWidth: 520 }} onSubmit={handleSubmit}>
        <div className="form-group">
          <label>{t("addGame.platformLabel")}</label>
          <select
            value={groupId}
            onChange={(e) => {
              setGroupId(e.target.value ? Number(e.target.value) : "");
            }}
          >
            <option value="">{t("addGame.selectPlatform")}</option>
            {groups?.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </div>

        {hasRomFeature && (
          <div className="form-group">
            <label>{t("addGame.romLabel")}</label>
            <input
              type="file"
              onChange={(e) => handleRomChange(e.target.files?.[0] ?? null)}
            />
            <p className="settings-hint" style={{ marginTop: "0.35rem" }}>
              {t("addGame.romOptionalHint")}
            </p>
          </div>
        )}

        <div className="form-group">
          <label>{t("addGame.titleLabel")}</label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Contra"
          />
        </div>

        {showScrape && (
          <div className="form-group">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={autoScrape}
                onChange={(e) => setAutoScrape(e.target.checked)}
              />
              {t("addGame.autoScrape")}
            </label>
            <p className="settings-hint" style={{ marginTop: "0.25rem" }}>
              {t("addGame.autoScrapeHint")}
            </p>
          </div>
        )}

        <button
          type="submit"
          className="btn-primary with-icon"
          disabled={submitMutation.isPending}
        >
          <PlusIcon aria-hidden />
          {submitMutation.isPending ? t("addGame.creating") : t("addGame.submit")}
        </button>

        {error && <p className="error">{error}</p>}
      </form>
      )}
    </div>
  );
}
