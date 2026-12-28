import { useEffect, useState } from "react";
import {
  FolderSimplePlusIcon,
  GameControllerIcon,
  GearIcon,
  HouseIcon,
  ListIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  StackIcon,
  TagIcon,
  XIcon,
} from "@phosphor-icons/react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { BulkImportProvider, useBulkImport } from "./BulkImportProvider";
import { GlobalSearch } from "./GlobalSearch";
import { SettingsPanel } from "./SettingsPanel";
import "./Layout.css";

function LayoutShell() {
  const location = useLocation();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const { t } = useI18n();
  const { openDrawer, activeBadgeCount } = useBulkImport();

  useEffect(() => {
    setMobileNavOpen(false);
    setMobileSearchOpen(false);
  }, [location.pathname]);

  const nav = [
    { to: "/", label: t("nav.home"), icon: HouseIcon },
    { to: "/groups", label: t("nav.platforms"), icon: StackIcon },
    { to: "/items", label: t("nav.items"), icon: TagIcon, end: false },
    { to: "/items/new", label: t("nav.addGame"), icon: PlusIcon },
  ];

  return (
    <div className="layout" style={{ width: "100%" }}>
      <header className="mobile-topbar">
        <Link to="/" className="mobile-topbar-logo">
          <span className="logo-icon" aria-hidden>
            <GameControllerIcon weight="fill" />
          </span>
          <span className="logo-text">Shellf</span>
        </Link>
        <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
          <button
            type="button"
            className="mobile-menu-btn"
            aria-label={t("search.placeholder")}
            aria-expanded={mobileSearchOpen}
            onClick={() => setMobileSearchOpen((open) => !open)}
          >
            <MagnifyingGlassIcon aria-hidden />
          </button>
          <button
            type="button"
            className="mobile-menu-btn"
            aria-label="Toggle navigation"
            aria-expanded={mobileNavOpen}
            onClick={() => setMobileNavOpen((open) => !open)}
          >
            <ListIcon aria-hidden />
          </button>
        </div>
      </header>
      {mobileSearchOpen && (
        <div className="mobile-search-bar">
          <GlobalSearch autoFocus onSelect={() => setMobileSearchOpen(false)} />
        </div>
      )}
      {mobileNavOpen && (
        <div
          className="sidebar-backdrop"
          aria-hidden
          onClick={() => setMobileNavOpen(false)}
        />
      )}
      <aside className={mobileNavOpen ? "sidebar is-open" : "sidebar"}>
        <div className="sidebar-top">
          <div className="logo">
            <span className="logo-icon" aria-hidden>
              <GameControllerIcon weight="fill" />
            </span>
            <span className="logo-text">Shellf</span>
            <button
              type="button"
              className="sidebar-close-btn"
              aria-label="Close navigation"
              onClick={() => setMobileNavOpen(false)}
            >
              <XIcon aria-hidden />
            </button>
          </div>
          <div className="sidebar-search">
            <GlobalSearch />
          </div>
          <nav>
            {nav.map((item) => {
              const Icon = item.icon;
              const active =
                item.to === "/items"
                  ? location.pathname === "/items"
                  : location.pathname === item.to ||
                    (item.to !== "/" && location.pathname.startsWith(item.to));
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={active ? "nav-link active" : "nav-link"}
                >
                  <Icon
                    weight={
                      active
                        ? item.to === "/items/new"
                          ? "bold"
                          : "fill"
                        : "regular"
                    }
                    aria-hidden
                  />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="sidebar-footer">
          {activeBadgeCount > 0 && (
            <button
              type="button"
              className="nav-link settings-btn"
              onClick={openDrawer}
              style={{ justifyContent: "space-between" }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.55rem" }}>
                <FolderSimplePlusIcon aria-hidden />
                {t("bulkImport.importBtn")}
              </span>
              <span className="bulk-header-pill">{activeBadgeCount}</span>
            </button>
          )}
          <button
            type="button"
            className="nav-link settings-btn"
            onClick={() => {
              setMobileNavOpen(false);
              setSettingsOpen(true);
            }}
          >
            <GearIcon weight={settingsOpen ? "fill" : "regular"} aria-hidden />
            {t("nav.settings")}
          </button>
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
      <SettingsPanel open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}

export function Layout() {
  return (
    <BulkImportProvider>
      <LayoutShell />
    </BulkImportProvider>
  );
}
