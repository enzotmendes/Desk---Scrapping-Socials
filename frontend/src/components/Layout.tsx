import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import {
  Sparkles,
  Link,
  Repeat2,
  Users,
  TrendingUp,
  BarChart3,
  Youtube,
  Languages,
} from "lucide-react";
import { useNewAdsCount } from "@/hooks/useNewAdsCount";

type NavSection = {
  label: string;
  color: string;
  items: { to: string; label: string; icon: React.ElementType; adminOnly: boolean }[];
};

type NavItem = { to: string; label: string; icon: React.ElementType; adminOnly: boolean; permKey?: string };

const NAV_SECTIONS: (Omit<NavSection, "items"> & { items: NavItem[] })[] = [
  {
    label: "Instagram",
    color: "linear-gradient(135deg, #f472b6, #a855f7)",
    items: [
      { to: "/inspiracao", label: "Inspiração", icon: Sparkles, adminOnly: false, permKey: "inspiracao" },
      { to: "/scrapping", label: "Scrapping Específico", icon: Link, adminOnly: false, permKey: "scrapping" },
      { to: "/readaptados", label: "Readaptados", icon: Repeat2, adminOnly: false, permKey: "readaptados" },
      { to: "/transcritor-instagram", label: "Transcritor", icon: Languages, adminOnly: false, permKey: "scrapping" },
    ],
  },
  {
    label: "YouTube",
    color: "linear-gradient(135deg, #ef4444, #f97316)",
    items: [
      { to: "/youtube", label: "YouTube", icon: Youtube, adminOnly: false, permKey: "youtube" },
      { to: "/transcritor-youtube", label: "Transcritor", icon: Languages, adminOnly: false, permKey: "youtube" },
    ],
  },
  {
    label: "Facebook Ads",
    color: "linear-gradient(135deg, #2563eb, #38bdf8, #60a5fa)",
    items: [
      { to: "/ad-intelligence", label: "Ad Intelligence", icon: TrendingUp, adminOnly: false, permKey: "ad-intelligence" },
      { to: "/ad-intelligence/compare", label: "Comparar", icon: BarChart3, adminOnly: false, permKey: "ad-intelligence" },
    ],
  },
  {
    label: "Admin",
    color: "linear-gradient(135deg, #6b7280, #9ca3af)",
    items: [
      { to: "/usuarios", label: "Usuários", icon: Users, adminOnly: true },
    ],
  },
];

export default function Layout() {
  const { signOut, user, role, permissions } = useAuth();
  const newAdsCount = useNewAdsCount();

  return (
    <div className="flex h-screen overflow-hidden" style={{ background: "var(--bg)" }}>
      <div className="orbs">
        <div className="orb orb-1" />
        <div className="orb orb-2" />
        <div className="orb orb-3" />
        <div className="orb orb-4" />
        <div className="orb orb-5" />
      </div>

      <aside className="sidebar">
        <nav className="sidebar-nav">
          {NAV_SECTIONS.map((section) => {
            const visibleItems = section.items.filter((item) => {
              if (item.adminOnly) return role === "admin";
              if (item.permKey && role !== "admin") return permissions.includes(item.permKey);
              return true;
            });
            if (visibleItems.length === 0) return null;
            return (
              <div key={section.label}>
                <div className="nav-section-label" style={{ color: "transparent" }}>
                  <span
                    style={{
                      backgroundImage: section.color,
                      WebkitBackgroundClip: "text",
                      WebkitTextFillColor: "transparent",
                    }}
                  >
                    {section.label} |
                  </span>
                </div>
                {visibleItems.map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={to === "/ad-intelligence"}
                    className={({ isActive }) => `nav-item${isActive ? " active" : ""}`}
                  >
                    <Icon className="nav-icon" />
                    {label}
                    {to === "/ad-intelligence" && newAdsCount > 0 && (
                      <span
                        style={{
                          marginLeft: 8,
                          background: "var(--cr-grad)",
                          color: "white",
                          borderRadius: 10,
                          padding: "1px 7px",
                          fontSize: 11,
                          fontWeight: 700,
                          minWidth: 18,
                          textAlign: "center",
                          display: "inline-block",
                        }}
                      >
                        {newAdsCount}
                      </span>
                    )}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-foot">
          <div className="sidebar-user">
            <div className="user-avatar">
              {user?.email?.charAt(0).toUpperCase() || "U"}
            </div>
            <div style={{ flex: 1, overflow: "hidden" }}>
              <div className="user-email">{user?.email}</div>
            </div>
            <button className="user-logout" onClick={signOut}>Sair</button>
          </div>
        </div>
      </aside>

      <main className="flex-1 h-screen overflow-y-auto flex flex-col" style={{ position: "relative", zIndex: 1 }}>
        <Outlet />
      </main>
    </div>
  );
}
