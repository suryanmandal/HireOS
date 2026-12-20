"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  BookOpen,
  FileCheck2,
  ClipboardList,
  FileSearch,
  Home,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  ShieldCheck,
  X,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Badge } from "@/components/ui/Badge";
import { ROLE_HOME, ROLE_LABEL, type UserRole } from "@/lib/types";

const ALL_ROLES: UserRole[] = ["candidate", "recruiter", "employee"];

interface NavItem {
  href: string;
  label: string;
  icon: React.ReactNode;
  roles: UserRole[];
}

const NAV_ITEMS: NavItem[] = [
  {
    href: "/dashboard",
    label: "Dashboard",
    icon: <LayoutDashboard className="h-4 w-4" aria-hidden="true" />,
    roles: ["recruiter"],
  },
  {
    href: "/screener",
    label: "ATS Screener",
    icon: <FileSearch className="h-4 w-4" aria-hidden="true" />,
    roles: ["recruiter"],
  },
  {
    href: "/pipeline",
    label: "Pipeline",
    icon: <ClipboardList className="h-4 w-4" aria-hidden="true" />,
    roles: ["recruiter"],
  },
  {
    href: "/copilot",
    label: "HR Policy Copilot",
    icon: <BookOpen className="h-4 w-4" aria-hidden="true" />,
    roles: ["recruiter", "employee"],
  },
  {
    href: "/candidate",
    label: "My Resume Score",
    icon: <FileCheck2 className="h-4 w-4" aria-hidden="true" />,
    roles: ["candidate"],
  },
];

export function AppShell({
  title,
  subtitle,
  actions,
  requiredRole,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  /** Single role, or several roles allowed on this page (e.g. copilot). */
  requiredRole?: UserRole | UserRole[];
  children: React.ReactNode;
}) {
  const { user, loading, enterGuestMode, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  const allowedRoles: UserRole[] | null = requiredRole
    ? Array.isArray(requiredRole)
      ? requiredRole
      : [requiredRole]
    : null;
  // Stable key so the effect below does not refire on array identity changes.
  const allowedRolesKey = allowedRoles ? allowedRoles.join(",") : "";

  useEffect(() => {
    if (loading) return;
    const allowed = allowedRolesKey
      ? (allowedRolesKey.split(",") as UserRole[])
      : null;
    if (!user) {
      const targetGuestRole: UserRole = allowed?.[0] ?? "employee";
      void enterGuestMode(targetGuestRole);
      return;
    }
    if (allowed && !allowed.includes(user.role)) {
      if (user.isGuest) {
        void enterGuestMode(allowed[0]);
      } else {
        router.replace(ROLE_HOME[user.role]);
      }
    }
  }, [user, loading, allowedRolesKey, enterGuestMode, router]);

  if (
    loading ||
    !user ||
    (allowedRoles && !allowedRoles.includes(user.role))
  ) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] flex items-center justify-center">
        <p className="text-[13px] font-medium text-[#4B5563]">
          Preparing HireOS workspace...
        </p>
      </div>
    );
  }

  const visibleLinks = NAV_ITEMS.filter((item) => item.roles.includes(user.role));

  async function handleSwitchGuestRole(nextRole: UserRole) {
    await enterGuestMode(nextRole);
    router.push(ROLE_HOME[nextRole]);
  }

  const otherGuestRoles = ALL_ROLES.filter((role) => role !== user.role);

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-[#F9FAFB] px-3 py-5">
      <div>
        <div className="flex items-center justify-between px-2.5 pb-5 border-b border-[#E5E7EB]">
          <Link href="/" className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-[6px] bg-[#18181B] text-[#FFFFFF]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <span className="block text-[14px] font-semibold tracking-[-0.01em] text-[#111827]">
                HireOS
              </span>
              <span className="block text-[11px] font-medium text-[#9CA3AF]">
                Autonomous ATS & RAG
              </span>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
            className="rounded-[6px] p-1 text-[#4B5563] hover:bg-[#F3F4F6] lg:hidden"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <nav aria-label="Workspace navigation" className="mt-5 space-y-1">
          <Link
            href="/"
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-[13px] font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] border border-transparent transition-colors"
          >
            <Home className="h-4 w-4 text-[#9CA3AF]" aria-hidden="true" />
            <span>Home</span>
          </Link>

          {visibleLinks.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-[13px] font-medium transition-colors ${
                  active
                    ? "bg-[#FFFFFF] text-[#111827] border border-[#E5E7EB]"
                    : "text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] border border-transparent"
                }`}
              >
                <span className={active ? "text-[#111827]" : "text-[#9CA3AF]"}>
                  {item.icon}
                </span>
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-[#E5E7EB] pt-4 px-2 space-y-2.5">
        <div>
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-[13px] font-medium text-[#111827]">
              {user.fullName}
            </p>
            <Badge
              tone={
                user.role === "recruiter"
                  ? "interactive"
                  : user.role === "candidate"
                    ? "success"
                    : "neutral"
              }
            >
              {ROLE_LABEL[user.role]}
            </Badge>
          </div>
          <p className="mt-0.5 truncate text-[12px] text-[#9CA3AF]">
            {user.isGuest ? "Open workspace mode" : user.email}
          </p>
        </div>

        {user.isGuest ? (
          <>
            {otherGuestRoles.map((role) => (
              <button
                key={role}
                type="button"
                onClick={() => void handleSwitchGuestRole(role)}
                className="flex w-full items-center justify-center gap-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1.5 text-[12px] font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Switch to {ROLE_LABEL[role]}</span>
              </button>
            ))}
            <Link
              href="/login"
              className="flex w-full items-center justify-center gap-1.5 rounded-[6px] bg-[#18181B] px-3 py-1.5 text-[12px] font-medium text-[#FFFFFF] hover:bg-[#27272A] transition-colors"
            >
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign in / Sign up</span>
            </Link>
          </>
        ) : (
          <button
            type="button"
            onClick={logout}
            className="flex w-full items-center justify-center gap-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1.5 text-[13px] font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#FFFFFF] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 border-r border-[#E5E7EB] bg-[#F9FAFB] lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#111827]/20"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-64 border-r border-[#E5E7EB] bg-[#F9FAFB]">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col bg-[#FFFFFF]">
        <header className="sticky top-0 z-20 border-b border-[#E5E7EB] bg-[#FFFFFF] px-4 py-4 sm:px-8">
          <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                className="rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] p-2 text-[#4B5563] hover:bg-[#F3F4F6] lg:hidden"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
              </button>
              <div>
                <h1 className="text-[24px] leading-[32px] font-semibold tracking-[-0.02em] text-[#111827]">
                  {title}
                </h1>
                {subtitle && (
                  <p className="mt-0.5 text-[14px] leading-[22px] text-[#4B5563]">
                    {subtitle}
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {actions}
              {user.isGuest && (
                <Link
                  href="/login"
                  className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[13px] font-medium text-[#111827] hover:bg-[#F3F4F6] transition-colors"
                >
                  <LogIn className="h-3.5 w-3.5 text-[#4B5563]" aria-hidden="true" />
                  <span>Sign in / Sign up</span>
                </Link>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-8">
          <div className="mx-auto max-w-[1360px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
