import { useCallback, useEffect, useState } from "react";
import { api } from "./lib/api.ts";
import type { NavTabId, PublicUser } from "./lib/types.ts";
import { getVisibleNavTabs, NAV_TAB_LABELS } from "./lib/ui-helpers.ts";
import { ConnectorsPage } from "./pages/ConnectorsPage.tsx";
import { InfraQueuePage } from "./pages/InfraQueuePage.tsx";
import { LoginPage } from "./pages/LoginPage.tsx";
import { MonitoringPage } from "./pages/MonitoringPage.tsx";
import { OffboardingPage } from "./pages/OffboardingPage.tsx";
import { OnboardingPage } from "./pages/OnboardingPage.tsx";
import { TemplatesPage } from "./pages/TemplatesPage.tsx";

interface SummaryCounts {
  activeOffboards: number;
  scheduledOffboards: number;
  openInfraTasks: number;
}

function defaultTabForRole(role: PublicUser["role"]): NavTabId {
  return role === "INFRA" ? "infra" : "monitoring";
}

function renderActivePage(
  activeTab: NavTabId,
  user: PublicUser,
  onDataChanged: () => void,
) {
  switch (activeTab) {
    case "monitoring":
      return (
        <MonitoringPage userRole={user.role} onDataChanged={onDataChanged} />
      );
    case "onboarding":
      return (
        <OnboardingPage userRole={user.role} onDataChanged={onDataChanged} />
      );
    case "offboarding":
      return <OffboardingPage onDataChanged={onDataChanged} />;
    case "infra":
      return <InfraQueuePage onDataChanged={onDataChanged} />;
    case "templates":
      return <TemplatesPage />;
    case "connectors":
      return <ConnectorsPage />;
  }
}

export function App() {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeTab, setActiveTab] = useState<NavTabId>("monitoring");
  const [counts, setCounts] = useState<SummaryCounts>({
    activeOffboards: 0,
    scheduledOffboards: 0,
    openInfraTasks: 0,
  });

  const refreshSummary = useCallback(async (currentUser: PublicUser) => {
    try {
      const monitoring = await api.listOffboardingMonitoring();
      const activeOffboards = monitoring.filter(
        (m) => m.subject.status === "OFFBOARDING_IN_PROGRESS",
      ).length;
      const scheduledOffboards = monitoring.filter(
        (m) => m.subject.status === "OFFBOARDING_SCHEDULED",
      ).length;

      let openInfraTasks = 0;
      if (currentUser.role === "INFRA" || currentUser.role === "ADMIN") {
        const infraTasks = await api.listInfraTasks();
        openInfraTasks = infraTasks.length;
      }

      setCounts({ activeOffboards, scheduledOffboards, openInfraTasks });
    } catch {
      // Summary badges refresh silently without blocking active page views
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getMe()
      .then((res) => {
        if (!active) return;
        setUser(res.user);
        setActiveTab(defaultTabForRole(res.user.role));
        void refreshSummary(res.user);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setCheckingAuth(false);
      });
    return () => {
      active = false;
    };
  }, [refreshSummary]);

  function handleLoginSuccess(loggedInUser: PublicUser): void {
    setUser(loggedInUser);
    setActiveTab(defaultTabForRole(loggedInUser.role));
    void refreshSummary(loggedInUser);
  }

  async function handleLogout(): Promise<void> {
    await api.logout().catch(() => undefined);
    setUser(null);
  }

  if (checkingAuth) {
    return (
      <main className="login-wrap">
        <div className="panel">Memeriksa sesi masuk...</div>
      </main>
    );
  }

  if (!user) {
    return <LoginPage onSuccess={handleLoginSuccess} />;
  }

  const visibleTabs = getVisibleNavTabs(user.role);
  const effectiveTab = visibleTabs.includes(activeTab)
    ? activeTab
    : (visibleTabs[0] ?? "monitoring");

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <span className="brand-title">ONBOARDER</span>
            <span className="badge badge-danger">
              Offboard Aktif: {counts.activeOffboards}
            </span>
            <span className="badge badge-warn">
              Terjadwal: {counts.scheduledOffboards}
            </span>
          </div>

          <div className="topbar-meta">
            <span className="field-hint">
              {user.fullName} ({user.role})
            </span>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => void handleLogout()}
            >
              Keluar
            </button>
          </div>
        </div>
      </header>

      <div className="app-layout">
        <aside className="sidebar" aria-label="Menu Utama">
          <nav>
            <ul className="nav-list">
              {visibleTabs.map((tab) => {
                const isActive = effectiveTab === tab;
                return (
                  <li key={tab}>
                    <button
                      type="button"
                      className={
                        isActive ? "nav-button is-active" : "nav-button"
                      }
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => setActiveTab(tab)}
                    >
                      <span>{NAV_TAB_LABELS[tab]}</span>
                      {tab === "infra" && (
                        <span className="badge badge-info">
                          {counts.openInfraTasks}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
        </aside>

        <main className="main-content">
          {renderActivePage(effectiveTab, user, () => {
            void refreshSummary(user);
          })}
        </main>
      </div>
    </div>
  );
}
