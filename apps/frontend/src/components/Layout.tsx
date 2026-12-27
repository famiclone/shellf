import { useState } from "react";
import {
  FolderSimplePlusIcon,
  GameControllerIcon,
  GearIcon,
  HouseIcon,
  PlusIcon,
  StackIcon,
  TagIcon,
} from "@phosphor-icons/react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { BulkImportProvider, useBulkImport } from "./BulkImportProvider";
import { SettingsPanel } from "./SettingsPanel";
import "./Layout.css";

function LayoutShell() {
  const location = useLocation();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { t } = useI18n();
  const { openDrawer, activeBadgeCount } = useBulkImport();

  const nav = [
    { to: "/", label: t("nav.home"), icon: HouseIcon },
    { to: "/groups", label: t("nav.platforms"), icon: StackIcon },
    { to: "/items", label: t("nav.items"), icon: TagIcon, end: false },
    { to: "/items/new", label: t("nav.addGame"), icon: PlusIcon },
  ];

  return (
    <div className="layout" style={{ width: "100%" }}>
      <aside className="sidebar">
        <div className="sidebar-top">
          <div className="logo">
            <span className="logo-icon" aria-hidden>
              <GameControllerIcon weight="fill" />
            </span>
            <span className="logo-text">Shellf</span>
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
            onClick={() => setSettingsOpen(true)}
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
