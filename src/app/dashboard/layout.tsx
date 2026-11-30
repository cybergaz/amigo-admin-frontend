"use client";

import Header from "@/components/common/header";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useEffect } from "react";
import { api_client, type UserPermissions } from "@/lib/api-client";
import BouncingBalls from "@/components/ui/bouncing-balls";
import {
  NAV_SECTIONS,
  TOPBAR_ITEMS,
  type NavItem,
  type NavSection,
} from "@/lib/nav-items";
import { loadPinLoginEnabled, onPinLoginChanged } from "@/lib/auth-methods";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [userPermissions, setUserPermissions] = useState<UserPermissions | null>(null);
  const [loading, setLoading] = useState(true);
  // Hides PIN-only nav items while the "PIN login" switch is off (super admin only).
  const [pinLoginEnabled, setPinLoginEnabled] = useState(true);
  // Mobile sidebar drawer.
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    fetchUserPermissions();
  }, []);

  useEffect(() => onPinLoginChanged(setPinLoginEnabled), []);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  const fetchUserPermissions = async () => {
    try {
      const response = await api_client.getUserPermissions();
      if (response.success && response.data) {
        setUserPermissions(response.data);
        if (response.data.role === "admin") {
          setPinLoginEnabled(await loadPinLoginEnabled());
        }
      }
    } catch (error) {
      console.error("Failed to fetch user permissions:", error);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <BouncingBalls balls={4} className=" fill-black stroke-black" animation="animate-bounce-md" />
      </div>
    );
  }

  const isVisible = (i: NavItem) =>
    userPermissions != null &&
    i.canView(userPermissions) &&
    (pinLoginEnabled || !i.requiresPinLogin);

  const sections: NavSection[] = userPermissions
    ? NAV_SECTIONS.map((s) => ({ ...s, items: s.items.filter(isVisible) })).filter(
        (s) => s.items.length > 0,
      )
    : [];
  const topbarItems = userPermissions ? TOPBAR_ITEMS.filter(isVisible) : [];

  const SidebarNav = () => (
    <nav className="flex flex-col gap-6 p-4">
      {sections.map((section) => (
        <div key={section.label}>
          <p className="px-3 mb-1 text-[11px] font-semibold uppercase tracking-wider text-accent-gray/60">
            {section.label}
          </p>
          <div className="flex flex-col gap-0.5">
            {section.items.map(({ href, label, icon: Icon }) => {
              const active = pathname === href;
              return (
                <Link
                  key={href}
                  href={href}
                  className={cn(
                    "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                    active
                      ? "bg-accent-rblue-dark/10 text-accent-rblue-dark"
                      : "text-accent-gray hover:bg-gray-100 hover:text-gray-900",
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  const adminTopbar =
    topbarItems.length > 0 ? (
      <div className="flex items-center gap-1">
        {topbarItems.map(({ href, label, icon: Icon }) => {
          const active = pathname === href;
          return (
            <Link
              key={href}
              href={href}
              title={label}
              className={cn(
                "inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors",
                active
                  ? "border-accent-rblue-dark/30 bg-accent-rblue-dark/10 text-accent-rblue-dark"
                  : "border-gray-200 text-gray-700 hover:bg-gray-50",
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="hidden md:inline">{label}</span>
            </Link>
          );
        })}
      </div>
    ) : null;

  return (
    <>
      <Header
        className="sticky top-0 z-40"
        onMenuClick={() => setDrawerOpen(true)}
        right={adminTopbar}
      />

      <div className="flex">
        {/* Desktop sidebar: sticks below the 4rem header, scrolls on its own. */}
        <aside className="hidden lg:block w-64 shrink-0 border-r border-gray-200 bg-white sticky top-16 h-[calc(100vh-4rem)] overflow-y-auto">
          <SidebarNav />
        </aside>

        {/* Mobile drawer */}
        {drawerOpen && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <div
              className="absolute inset-0 bg-black/40"
              onClick={() => setDrawerOpen(false)}
              aria-hidden
            />
            <div className="absolute left-0 top-0 h-full w-72 max-w-[85vw] overflow-y-auto bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
                <span className="font-semibold text-gray-900">Menu</span>
                <button
                  onClick={() => setDrawerOpen(false)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100"
                  aria-label="Close menu"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <SidebarNav />
            </div>
          </div>
        )}

        <main className="flex-1 min-w-0">{children}</main>
      </div>
    </>
  );
}
