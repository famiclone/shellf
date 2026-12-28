import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { useEffect, useState, type FormEvent } from "react";
import {
  FolderOpenIcon,
  GameControllerIcon,
  MagnifyingGlassIcon,
  MoonIcon,
  SlidersHorizontalIcon,
  SunIcon,
  XIcon,
} from "@phosphor-icons/react";
import type { RomLibraryScanResult } from "@shellf/shared";
import { api } from "../lib/api";
import { useI18n, type Locale, type MessageKey } from "../lib/i18n";
import { useTheme, type Theme } from "../lib/theme";

interface SettingsPanelProps {
  open: boolean;
  onClose: () => void;
}

type SettingsSection = "general" | "scraper" | "library" | "emulator";

const SECTIONS: Array<{
  id: SettingsSection;
  labelKey: MessageKey;
  icon: typeof SlidersHorizontalIcon;
}> = [
  { id: "general", labelKey: "settings.section.general", icon: SlidersHorizontalIcon },
  { id: "scraper", labelKey: "settings.section.scraper", icon: MagnifyingGlassIcon },
  { id: "library", labelKey: "settings.section.library", icon: FolderOpenIcon },
  { id: "emulator", labelKey: "settings.section.emulator", icon: GameControllerIcon },
];

export function SettingsPanel({ open, onClose }: SettingsPanelProps) {
  const queryClient = useQueryClient();
  const { theme, setTheme } = useTheme();
  const { locale, setLocale, t } = useI18n();
  const [section, setSection] = useState<SettingsSection>("general");

  const [softname, setSoftname] = useState("shellf");
  const [devId, setDevId] = useState("");
  const [devPassword, setDevPassword] = useState("");
  const [passwordConfigured, setPasswordConfigured] = useState(false);
  const [ssId, setSsId] = useState("");
  const [ssPassword, setSsPassword] = useState("");
  const [userConfigured, setUserConfigured] = useState(false);
  const [emulatorJson, setEmulatorJson] = useState("{}");
  const [emulatorError, setEmulatorError] = useState<string | null>(null);
  const [scraperError, setScraperError] = useState<string | null>(null);
  const [libraryPath, setLibraryPath] = useState("");
  const [libraryEnabled, setLibraryEnabled] = useState(true);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<RomLibraryScanResult | null>(null);
  const [cacheResult, setCacheResult] = useState<{ checked: number; updated: number } | null>(null);
  const [enqueueResult, setEnqueueResult] = useState<{ queued: number; skipped: number } | null>(null);
  const [cancelResult, setCancelResult] = useState<{ cancelled: number } | null>(null);

  const { data: settings, isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: () => api.getSettings(),
    enabled: open,
  });

  const saveMutation = useMutation({
    mutationFn: api.updateSettings,
    onSuccess: (data) => {
      queryClient.setQueryData(["settings"], data);
      setTheme(data.theme as Theme);
      setLocale(data.locale as Locale);
      setSoftname(data.screenscraper.softname);
      setDevId(data.screenscraper.devId);
      setPasswordConfigured(data.screenscraper.configured);
      setDevPassword("");
      setSsId(data.screenscraper.ssId);
      setUserConfigured(data.screenscraper.userConfigured);
      setSsPassword("");
      setEmulatorJson(JSON.stringify(data.emulator ?? {}, null, 2));
      setLibraryPath(data.romLibrary.path ?? "");
      setLibraryEnabled(data.romLibrary.enabled !== false);
      setEmulatorError(null);
      setScraperError(null);
      setLibraryError(null);
    },
  });

  const scanMutation = useMutation({
    mutationFn: api.scanRomLibrary,
    onSuccess: (result) => {
      setScanResult(result);
      setLibraryError(null);
      queryClient.invalidateQueries({ queryKey: ["items"] });
      queryClient.invalidateQueries({ queryKey: ["groups"] });
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (err) => {
      setLibraryError(err instanceof Error ? err.message : t("common.requestError"));
    },
  });

  const localizeMediaMutation = useMutation({
    mutationFn: api.localizeScrapedMedia,
    onSuccess: (result) => {
      setCacheResult(result);
      setScraperError(null);
      queryClient.invalidateQueries({ queryKey: ["items"] });
      queryClient.invalidateQueries({ queryKey: ["item"] });
      queryClient.invalidateQueries({ queryKey: ["groups"] });
    },
    onError: (err) => {
      setScraperError(err instanceof Error ? err.message : t("common.requestError"));
    },
  });

  const enqueueMetadataMutation = useMutation({
    mutationFn: api.enqueueMissingMetadata,
    onSuccess: (result) => {
      setEnqueueResult(result);
      setCancelResult(null);
      setScraperError(null);
      queryClient.invalidateQueries({ queryKey: ["importQueue"] });
    },
    onError: (err) => {
      setScraperError(err instanceof Error ? err.message : t("common.requestError"));
    },
  });

  const cancelScrapeQueueMutation = useMutation({
    mutationFn: api.cancelScrapeQueue,
    onSuccess: (result) => {
      setCancelResult(result);
      setEnqueueResult(null);
      setScraperError(null);
      queryClient.invalidateQueries({ queryKey: ["importQueue"] });
    },
    onError: (err) => {
      setScraperError(err instanceof Error ? err.message : t("common.requestError"));
    },
  });

  useEffect(() => {
    if (!settings) return;
    setSoftname(settings.screenscraper.softname);
    setDevId(settings.screenscraper.devId);
    setPasswordConfigured(settings.screenscraper.configured);
    setDevPassword("");
    setSsId(settings.screenscraper.ssId);
    setUserConfigured(settings.screenscraper.userConfigured);
    setSsPassword("");
    setEmulatorJson(JSON.stringify(settings.emulator ?? {}, null, 2));
    setLibraryPath(settings.romLibrary.path ?? "");
    setLibraryEnabled(settings.romLibrary.enabled !== false);
  }, [settings]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) setSection("general");
  }, [open]);

  function saveGeneral(patch: { theme?: Theme; locale?: Locale }) {
    if (patch.theme) setTheme(patch.theme);
    if (patch.locale) setLocale(patch.locale);
    saveMutation.mutate(patch);
  }

  function saveScraper(event: FormEvent) {
    event.preventDefault();
    setScraperError(null);
    saveMutation.mutate(
      {
        screenscraper: {
          softname: softname.trim() || "shellf",
          devId: devId.trim(),
          ...(devPassword ? { devPassword } : {}),
          ssId: ssId.trim(),
          ...(ssPassword ? { ssPassword } : {}),
        },
      },
      {
        onError: (err) => {
          setScraperError(err instanceof Error ? err.message : t("common.requestError"));
        },
      },
    );
  }

  function saveLibrary(event: FormEvent) {
    event.preventDefault();
    setLibraryError(null);
    saveMutation.mutate(
      {
        romLibrary: {
          path: libraryPath.trim(),
          enabled: libraryEnabled,
        },
      },
      {
        onError: (err) => {
          setLibraryError(err instanceof Error ? err.message : t("common.requestError"));
        },
      },
    );
  }

  function saveEmulator(event: FormEvent) {
    event.preventDefault();
    setEmulatorError(null);
    try {
      const parsed = JSON.parse(emulatorJson) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        setEmulatorError(t("settings.emulatorInvalidJson"));
        return;
      }
      saveMutation.mutate(
        { emulator: parsed as Record<string, unknown> },
        {
          onError: (err) => {
            setEmulatorError(
              err instanceof Error ? err.message : t("common.requestError"),
            );
          },
        },
      );
    } catch {
      setEmulatorError(t("settings.emulatorInvalidJson"));
    }
  }

  if (!open) return null;

  return createPortal(
    <div className="settings-overlay" role="presentation" onClick={onClose}>
      <div
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="settings-header">
          <h2 id="settings-title">{t("settings.title")}</h2>
          <button
            type="button"
            className="settings-close"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            <XIcon aria-hidden />
          </button>
        </header>

        <div className="settings-layout">
          <nav className="settings-nav" aria-label={t("settings.title")}>
            {SECTIONS.map(({ id, labelKey, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`settings-nav-item with-icon ${section === id ? "active" : ""}`}
                aria-current={section === id ? "page" : undefined}
                onClick={() => setSection(id)}
              >
                <Icon aria-hidden />
                {t(labelKey)}
              </button>
            ))}
          </nav>

          <div className="settings-body">
            {isLoading && !settings ? (
              <p className="settings-hint">{t("common.loading")}</p>
            ) : null}

            {section === "general" && (
              <>
                <section className="settings-section">
                  <h3>{t("settings.language")}</h3>
                  <p className="settings-hint">{t("settings.languageHint")}</p>
                  <div
                    className="theme-toggle"
                    role="group"
                    aria-label={t("settings.languageAria")}
                  >
                    {(["en", "uk"] as const).map((value) => (
                      <button
                        key={value}
                        type="button"
                        className={`theme-toggle-btn ${locale === value ? "active" : ""}`}
                        aria-pressed={locale === value}
                        disabled={saveMutation.isPending}
                        onClick={() => saveGeneral({ locale: value })}
                      >
                        {value === "en" ? t("settings.langEn") : t("settings.langUk")}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="settings-section">
                  <h3>{t("settings.theme")}</h3>
                  <p className="settings-hint">{t("settings.themeHint")}</p>
                  <div
                    className="theme-toggle"
                    role="group"
                    aria-label={t("settings.themeAria")}
                  >
                    {(["dark", "light"] as const).map((value) => (
                      <button
                        key={value}
                        type="button"
                        className={`theme-toggle-btn with-icon ${theme === value ? "active" : ""}`}
                        aria-pressed={theme === value}
                        disabled={saveMutation.isPending}
                        onClick={() => saveGeneral({ theme: value })}
                      >
                        {value === "dark" ? <MoonIcon weight="fill" aria-hidden /> : <SunIcon aria-hidden />}
                        {value === "dark"
                          ? t("settings.themeDark")
                          : t("settings.themeLight")}
                      </button>
                    ))}
                  </div>
                </section>
              </>
            )}

            {section === "scraper" && (
              <section className="settings-section settings-section-wide">
                <h3>{t("settings.section.scraper")}</h3>
                <p className="settings-hint">{t("settings.scraperHint")}</p>
                <form className="settings-form" onSubmit={saveScraper}>
                  <label className="settings-field">
                    <span>{t("settings.scraperSoftname")}</span>
                    <input
                      type="text"
                      value={softname}
                      onChange={(e) => setSoftname(e.target.value)}
                      autoComplete="off"
                    />
                  </label>
                  <label className="settings-field">
                    <span>{t("settings.scraperDevId")}</span>
                    <input
                      type="text"
                      value={devId}
                      onChange={(e) => setDevId(e.target.value)}
                      autoComplete="off"
                    />
                  </label>
                  <label className="settings-field">
                    <span>{t("settings.scraperDevPassword")}</span>
                    <input
                      type="password"
                      value={devPassword}
                      onChange={(e) => setDevPassword(e.target.value)}
                      placeholder={
                        passwordConfigured
                          ? t("settings.scraperPasswordConfigured")
                          : undefined
                      }
                      autoComplete="new-password"
                    />
                  </label>
                  <label className="settings-field">
                    <span>{t("settings.scraperUserId")}</span>
                    <input
                      type="text"
                      value={ssId}
                      onChange={(e) => setSsId(e.target.value)}
                      autoComplete="off"
                    />
                  </label>
                  <label className="settings-field">
                    <span>{t("settings.scraperUserPassword")}</span>
                    <input
                      type="password"
                      value={ssPassword}
                      onChange={(e) => setSsPassword(e.target.value)}
                      placeholder={
                        userConfigured
                          ? t("settings.scraperPasswordConfigured")
                          : undefined
                      }
                      autoComplete="new-password"
                    />
                  </label>
                  {scraperError && <p className="error">{scraperError}</p>}
                  {cacheResult && (
                    <p className="settings-hint">
                      {t("settings.scraperCacheResult", {
                        updated: cacheResult.updated,
                        checked: cacheResult.checked,
                      })}
                    </p>
                  )}
                  {enqueueResult && (
                    <p className="settings-hint">
                      {t("settings.scraperEnqueueResult", {
                        queued: enqueueResult.queued,
                        skipped: enqueueResult.skipped,
                      })}
                    </p>
                  )}
                  {cancelResult && (
                    <p className="settings-hint">
                      {t("settings.scraperCancelResult", {
                        cancelled: cancelResult.cancelled,
                      })}
                    </p>
                  )}
                  <div className="actions" style={{ gap: "0.5rem", flexWrap: "wrap" }}>
                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={saveMutation.isPending}
                    >
                      {saveMutation.isPending ? t("common.saving") : t("common.save")}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={
                        enqueueMetadataMutation.isPending || saveMutation.isPending
                      }
                      onClick={() => enqueueMetadataMutation.mutate()}
                    >
                      {enqueueMetadataMutation.isPending
                        ? t("settings.scraperEnqueuingMetadata")
                        : t("settings.scraperEnqueueMetadata")}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={
                        cancelScrapeQueueMutation.isPending || saveMutation.isPending
                      }
                      onClick={() => cancelScrapeQueueMutation.mutate()}
                    >
                      {cancelScrapeQueueMutation.isPending
                        ? t("settings.scraperCancellingQueue")
                        : t("settings.scraperCancelQueue")}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={localizeMediaMutation.isPending || saveMutation.isPending}
                      onClick={() => localizeMediaMutation.mutate()}
                    >
                      {localizeMediaMutation.isPending
                        ? t("settings.scraperCachingMedia")
                        : t("settings.scraperCacheMedia")}
                    </button>
                  </div>
                </form>
              </section>
            )}

            {section === "library" && (
              <section className="settings-section settings-section-wide">
                <h3>{t("settings.section.library")}</h3>
                <p className="settings-hint">{t("settings.libraryHint")}</p>
                <form className="settings-form" onSubmit={saveLibrary}>
                  <label className="settings-field">
                    <span>{t("settings.libraryPath")}</span>
                    <input
                      type="text"
                      value={libraryPath}
                      onChange={(e) => setLibraryPath(e.target.value)}
                      placeholder={t("settings.libraryPathPlaceholder")}
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </label>
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={libraryEnabled}
                      onChange={(e) => setLibraryEnabled(e.target.checked)}
                    />
                    {t("settings.libraryEnabled")}
                  </label>
                  {settings?.romLibrary.effectivePath && (
                    <p className="settings-hint">
                      {t("settings.libraryEffective")}:{" "}
                      <code>{settings.romLibrary.effectivePath}</code>
                    </p>
                  )}
                  {libraryError && <p className="error">{libraryError}</p>}
                  {scanResult && (
                    <p className="settings-hint">
                      {t("settings.libraryScanResult", {
                        created: scanResult.created,
                        skipped: scanResult.skipped,
                      })}
                      {scanResult.errors.length > 0
                        ? ` — ${scanResult.errors.slice(0, 3).join("; ")}`
                        : ""}
                    </p>
                  )}
                  <div className="actions" style={{ gap: "0.5rem" }}>
                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={saveMutation.isPending}
                    >
                      {saveMutation.isPending ? t("common.saving") : t("common.save")}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={scanMutation.isPending || saveMutation.isPending}
                      onClick={() => {
                        if (!libraryPath.trim() && !settings?.romLibrary.effectivePath) {
                          setLibraryError(t("settings.libraryScanNoPath"));
                          return;
                        }
                        scanMutation.mutate();
                      }}
                    >
                      {scanMutation.isPending
                        ? t("settings.libraryScanning")
                        : t("settings.libraryScan")}
                    </button>
                  </div>
                </form>
              </section>
            )}

            {section === "emulator" && (
              <section className="settings-section settings-section-wide">
                <h3>{t("settings.section.emulator")}</h3>
                <p className="settings-hint">{t("settings.emulatorHint")}</p>
                <form className="settings-form" onSubmit={saveEmulator}>
                  <label className="settings-field">
                    <span>{t("settings.emulatorJson")}</span>
                    <textarea
                      className="settings-json"
                      value={emulatorJson}
                      onChange={(e) => setEmulatorJson(e.target.value)}
                      spellCheck={false}
                      rows={16}
                    />
                  </label>
                  {emulatorError && <p className="error">{emulatorError}</p>}
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={saveMutation.isPending}
                  >
                    {saveMutation.isPending ? t("common.saving") : t("common.save")}
                  </button>
                </form>
              </section>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
