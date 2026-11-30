import {
  LayoutDashboard,
  MessageSquare,
  UserCheck,
  UserPlus,
  MonitorSmartphone,
  Megaphone,
  ShieldAlert,
  KeyRound,
  Flag,
  UserX,
  LifeBuoy,
  LogIn,
  Stethoscope,
} from "lucide-react";
import type { ComponentType } from "react";
import type { UserPermissions } from "@/lib/api-client";

const can = (perm: string) => (p: UserPermissions) =>
  p.role === "admin" || p.permissions.includes(perm);
const superAdmin = (p: UserPermissions) => p.role === "admin";
const anyAdmin = (p: UserPermissions) => p.role === "admin" || p.role === "sub_admin";

export type NavItem = {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  value: string;
  canView: (p: UserPermissions) => boolean;
  // Hidden (not removed) while the "PIN login" switch is off.
  requiresPinLogin?: boolean;
};

export type NavSection = { label: string; items: NavItem[] };

// Grouped left-sidebar navigation. Sections render only when at least one of
// their items is visible to the current admin.
export const NAV_SECTIONS: NavSection[] = [
  {
    label: "Overview",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, value: "dashboard", canView: can("dashboard") },
    ],
  },
  {
    label: "Chats",
    items: [
      { href: "/dashboard/manage-chats", label: "Manage Chats", icon: MessageSquare, value: "chats", canView: can("manage-chats") },
      { href: "/dashboard/reports", label: "Reports", icon: Flag, value: "reports", canView: can("manage-chats") },
      { href: "/dashboard/diagnostics", label: "Diagnostics", icon: Stethoscope, value: "diagnostics", canView: can("manage-chats") },
    ],
  },
  {
    label: "Requests",
    items: [
      { href: "/dashboard/new-users-requests", label: "New Users", icon: UserPlus, value: "new-users", canView: can("admin-management") },
      { href: "/dashboard/device-requests", label: "Device Requests", icon: MonitorSmartphone, value: "device-requests", canView: can("admin-management") },
      { href: "/dashboard/pin-reset-requests", label: "Reset PIN Requests", icon: KeyRound, value: "pin-reset-requests", canView: superAdmin, requiresPinLogin: true },
    ],
  },
  {
    label: "Accounts",
    items: [
      { href: "/dashboard/deleted-accounts", label: "Deleted Accounts", icon: UserX, value: "deleted-accounts", canView: anyAdmin },
      { href: "/dashboard/recovery-requests", label: "Recovery Requests", icon: LifeBuoy, value: "recovery-requests", canView: superAdmin },
    ],
  },
  {
    label: "Settings",
    items: [
      { href: "/dashboard/login-methods", label: "Login Methods", icon: LogIn, value: "login-methods", canView: superAdmin },
      { href: "/dashboard/marquee-banner", label: "Marquee Banner", icon: Megaphone, value: "marquee-banner", canView: superAdmin },
      { href: "/dashboard/admin-pin-usage", label: "Admin PIN Usage", icon: ShieldAlert, value: "admin-pin-usage", canView: superAdmin },
    ],
  },
];

// Surfaced in the TOP BAR rather than the sidebar — managing other admins is a
// distinct, high-level action.
export const TOPBAR_ITEMS: NavItem[] = [
  { href: "/dashboard/admin-management", label: "Admin Management", icon: UserCheck, value: "admins", canView: can("admin-management") },
];

// Flat list (sidebar + top bar) for active-route detection.
export const ALL_NAV_ITEMS: NavItem[] = [
  ...NAV_SECTIONS.flatMap((s) => s.items),
  ...TOPBAR_ITEMS,
];
