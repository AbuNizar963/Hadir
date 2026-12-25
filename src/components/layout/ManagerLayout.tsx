import { getBackendApiUrl } from "@/lib/apiUrl";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { NavLink, useLocation, useNavigate, Link } from "react-router-dom";
import {
  Archive,
  BarChart3,
  Bell,
  Bot,
  AlertTriangle,
  CircleAlert,
  RefreshCw,
  CalendarDays,
  CheckCheck,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Palette,
  Settings,
  Sun,
  Trash2,
  Users,
  Wrench,
  X,
  CloudSun,
  Compass,
} from "lucide-react";
import Brand from "@/components/Brand";
import SessionWelcome from "@/components/SessionWelcome";
import "./ManagerLayout.css";
import { cn } from "@/lib/utils";
import {
  NOTIFICATIONS_CHANGED_EVENT,
  clearNotifications,
  getNotifications,
  markAllAsRead,
  markAsRead as markNotificationAsRead,
  removeNotification,
  syncNotificationsFromD1,
  type AppNotification,
} from "@/lib/notifications";
import { getManagerSession, setManagerSession } from "@/lib/storage";
import { backendLogout, getBackendSystemTimeZone } from "@/lib/backend";
import { getManagerPendingRequestCount } from "@/lib/manager-request-count";
import {
  getDiagnostics,
  clearDiagnostics,
  type DiagnosticEntry,
} from "@/lib/systemDiagnostics";
import { setSystemTimeZone } from "@/lib/systemTimezone";
import { applyTheme } from "@/lib/theme";
import { enableWebPush } from "@/lib/push";

const THEME_KEY = "hadir.theme";

type NotificationsChangedDetail = {
  notificationIds?: string[];
};

type ManagerNavItem = {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
  editRoles?: string[];
};

const NAV: ManagerNavItem[] = [
  {
    to: "/manager",
    label: "لوحة التحكم",
    icon: LayoutDashboard,
    end: true,
    editRoles: ["owner", "manager", "supervisor"],
  },
  {
    to: "/manager/employees",
    label: "الموظفون",
    icon: Users,
    editRoles: ["owner", "manager", "supervisor"],
  },
  {
    to: "/manager/workforce",
    label: "قوى العمل",
    icon: ClipboardCheck,
    editRoles: ["owner"],
  },
  {
    to: "/manager/requests",
    label: "الطلبات",
    icon: ClipboardList,
    editRoles: ["owner", "manager"],
  },
  {
    to: "/manager/audit",
    label: "التدقيق",
    icon: Wrench,
    editRoles: ["owner", "manager", "supervisor"],
  },
  {
    to: "/manager/reports",
    label: "التقارير",
    icon: BarChart3,
    editRoles: ["owner", "manager"],
  },
  {
    to: "/manager/daily-roster",
    label: "المناوبون يومياً",
    icon: CalendarDays,
    editRoles: ["owner", "manager"],
  },
  {
    to: "/manager/attendance-policies",
    label: "سياسات الحضور",
    icon: Settings,
    editRoles: ["owner"],
  },
  {
    to: "/manager/hr-reports",
    label: "تقارير الموارد البشرية",
    icon: ClipboardList,
    editRoles: ["owner", "manager"],
  },
  {
    to: "/manager/attendance-ledger",
    label: "سجل الحركة",
    icon: Clock3,
    editRoles: ["owner", "manager", "supervisor"],
  },
  {
    to: "/manager/report-archive",
    label: "أرشيف التقارير",
    icon: Archive,
    editRoles: ["owner", "manager"],
  },
  {
    to: "/manager/settings",
    label: "الإعدادات",
    icon: Settings,
    editRoles: ["owner"],
  },
];

async function loadServerNotifications(): Promise<AppNotification[]> {
  const synced = await syncNotificationsFromD1();
  if (!synced) throw new Error("تعذر مزامنة الإشعارات من الخادم.");
  return getNotifications();
}

function isManagerNotificationForUser(
  notification: AppNotification,
  currentUserId: string,
): boolean {
  return (
    notification.userId === currentUserId ||
    notification.userId === "manager" ||
    notification.userId === "admin" ||
    notification.userId === "all"
  );
}

function formatNotificationTime(value: string): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "وقت غير متاح";

  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  const relative = new Intl.RelativeTimeFormat("ar", { numeric: "auto" });

  if (elapsedSeconds < 60) return relative.format(-elapsedSeconds, "second");
  if (elapsedSeconds < 3600) return relative.format(-Math.floor(elapsedSeconds / 60), "minute");
  if (elapsedSeconds < 86400) return relative.format(-Math.floor(elapsedSeconds / 3600), "hour");
  if (elapsedSeconds < 604800) return relative.format(-Math.floor(elapsedSeconds / 86400), "day");

  return new Date(timestamp).toLocaleDateString("ar-SA", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function NotificationTypeMark({
  type,
  unread,
}: {
  type: AppNotification["type"];
  unread: boolean;
}) {
  const Icon =
    type === "success"
      ? CheckCheck
      : type === "warning"
        ? AlertTriangle
        : type === "error"
          ? CircleAlert
          : Bell;
  const tone =
    type === "success"
      ? "bg-emerald-500/10 text-emerald-600"
      : type === "warning"
        ? "bg-amber-500/10 text-amber-600"
        : type === "error"
          ? "bg-destructive/10 text-destructive"
          : "bg-primary/10 text-primary";

  return (
    <span className={cn("mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl", tone)}>
      <Icon className="h-4 w-4" aria-hidden="true" />
      <span className="sr-only">{unread ? "إشعار غير مقروء" : "إشعار مقروء"}</span>
    </span>
  );
}

function readTheme(): "light" | "dark" | "system" {
  if (typeof window === "undefined") return "system";

  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === "light" || value === "dark" || value === "system"
      ? value
      : "system";
  } catch {
    return "system";
  }
}

export default function ManagerLayout({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const nav = useNavigate();
  const location = useLocation();
  const managerNavRef = useRef<HTMLElement>(null);
  const managerSession = getManagerSession();
  const currentRole = managerSession?.role || "manager";
  const currentUserId = String(
    (managerSession as any)?.accountId ||
      (managerSession as any)?.cacheScopeId ||
      (managerSession as any)?.id ||
      (managerSession as any)?.userId ||
      "",
  );
  const topbarRef = useRef<HTMLDivElement>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState(true);
  const [notificationsRefreshing, setNotificationsRefreshing] = useState(false);
  const [notificationFilter, setNotificationFilter] = useState<"all" | "unread">("all");
  const [notificationError, setNotificationError] = useState("");
  const [pendingRequestsCount, setPendingRequestsCount] = useState<number | null>(null);
  const [showNotifications, setShowNotifications] = useState(false);
  const notificationTriggerRef = useRef<HTMLButtonElement>(null);
  const notificationPanelRef = useRef<HTMLElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark" | "system">(readTheme());
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticEntry[]>([]);
  const [diagnosticFilter, setDiagnosticFilter] = useState<"all" | "error" | "warning" | "info">("all");
  const [diagnosticSearch, setDiagnosticSearch] = useState("");

  useEffect(() => {
    if (!showNotifications) return;

    const panel = notificationPanelRef.current;
    const notificationTrigger = notificationTriggerRef.current;
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const getFocusableElements = () =>
      Array.from(
        panel?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ) || [],
      ).filter((element) => element.getAttribute("aria-hidden") !== "true");

    const focusable = getFocusableElements();
    (focusable[0] || panel)?.focus();

    const handleDialogKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setShowNotifications(false);
        return;
      }

      if (event.key !== "Tab") return;

      const elements = getFocusableElements();
      if (!elements.length) {
        event.preventDefault();
        panel?.focus();
        return;
      }

      const first = elements[0];
      const last = elements[elements.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && (active === first || !panel?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !panel?.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleDialogKeyDown);
    return () => {
      document.removeEventListener("keydown", handleDialogKeyDown);
      const focusTarget = notificationTrigger || previousFocus;
      focusTarget?.focus();
    };
  }, [showNotifications]);

  useEffect(() => {
    if (!currentUserId) return;
    let active = true;
    void getBackendSystemTimeZone()
      .then(({ timezone }) => {
        if (active) setSystemTimeZone(timezone);
      })
      .catch((error) =>
        console.warn("تعذر تحميل المنطقة الزمنية للنظام:", error),
      );
    return () => {
      active = false;
    };
  }, [currentUserId]);

  useEffect(() => {
    const navElement = managerNavRef.current;
    const activeLink =
      navElement?.querySelector<HTMLElement>('a[aria-current="page"]');

    activeLink?.scrollIntoView({
      behavior: "auto",
      block: "nearest",
      inline: "center",
    });
  }, [location.pathname]);

  useEffect(() => {
    const el = topbarRef.current;
    if (!el) return;

    const sync = () => {
      const rect = el.getBoundingClientRect();
      document.documentElement.style.setProperty(
        "--hadir-manager-topbar-h",
        `${Math.max(0, Math.ceil(rect.bottom))}px`,
      );
    };

    sync();
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    observer?.observe(el);
    window.addEventListener("resize", sync);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, []);

  useEffect(() => {
    let lastScrollY = window.scrollY;

    const onScroll = () => {
      const currentScrollY = window.scrollY;
      if (menuOpen && currentScrollY > lastScrollY + 2) {
        setMenuOpen(false);
        setThemeMenuOpen(false);
      }
      lastScrollY = currentScrollY;
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [menuOpen]);

  useEffect(() => {
    let active = true;
    let fallbackTimer: number | undefined;
    let inFlight = false;
    let queued = false;

    const scheduleFallback = () => {
      if (!active) return;

      window.clearTimeout(fallbackTimer);
      if (document.visibilityState !== "visible") return;

      fallbackTimer = window.setTimeout(() => void load(), 120000);
    };

    const load = async () => {
      if (inFlight) {
        queued = true;
        return;
      }

      inFlight = true;
      try {
        const server = await loadServerNotifications();
        if (active) {
          setNotifications(
            server.filter((notification) => isManagerNotificationForUser(notification, currentUserId)),
          );
          setNotificationError("");
        }
      } catch {
        try {
          const all = getNotifications();
          if (active) {
            setNotifications(
              all.filter((notification) => isManagerNotificationForUser(notification, currentUserId)),
            );
            setNotificationError("تعذر الاتصال بخادم الإشعارات. تُعرض آخر نسخة محفوظة.");
          }
        } catch {
          if (active) setNotifications([]);
        }
      } finally {
        inFlight = false;
        if (active) setNotificationsLoading(false);
        if (queued) {
          queued = false;
          void load();
        }
        scheduleFallback();
      }
    };

    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };

    const onNotificationsChanged = (event: Event) => {
      const detail = (event as CustomEvent<NotificationsChangedDetail>).detail;
      const ids = Array.isArray(detail?.notificationIds)
        ? detail.notificationIds.map(String).filter(Boolean)
        : [];

      if (ids.length > 0) {
        setNotifications((current) =>
          current.map((notification) =>
            ids.includes(notification.id)
              ? { ...notification, read: true }
              : notification,
          ),
        );
      }

      const all = getNotifications();
      setNotifications(
        Array.isArray(all)
          ? all.filter((notification) => isManagerNotificationForUser(notification, currentUserId))
          : [],
      );
    };

    const onStorage = (event: StorageEvent) => {
      if (
        event.key === "hadir.api.token.admin" ||
        event.key === "managerAuth"
      ) {
        refresh();
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void load();
      } else {
        window.clearTimeout(fallbackTimer);
      }
    };

    void load();
    window.addEventListener("hadir:cloud-data-changed", refresh);
    window.addEventListener("hadir:d1-view-changed", refresh);
    window.addEventListener(
      NOTIFICATIONS_CHANGED_EVENT,
      onNotificationsChanged,
    );
    window.addEventListener("online", refresh);
    window.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("storage", onStorage);

    return () => {
      active = false;
      window.clearTimeout(fallbackTimer);
      window.removeEventListener("hadir:cloud-data-changed", refresh);
      window.removeEventListener("hadir:d1-view-changed", refresh);
      window.removeEventListener(
        NOTIFICATIONS_CHANGED_EVENT,
        onNotificationsChanged,
      );
      window.removeEventListener("online", refresh);
      window.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("storage", onStorage);
    };
  }, [currentUserId]);

  useEffect(() => {
    if (currentRole !== "owner" && currentRole !== "manager") {
      setPendingRequestsCount(null);
      return;
    }

    let active = true;
    let inFlight = false;
    let queued = false;
    let timer: number | undefined;

    const schedule = () => {
      window.clearTimeout(timer);
      if (active && document.visibilityState === "visible") {
        timer = window.setTimeout(() => void refresh(), 120000);
      }
    };

    const refresh = async () => {
      if (inFlight) {
        queued = true;
        return;
      }

      inFlight = true;
      try {
        const count = await getManagerPendingRequestCount();
        if (active) setPendingRequestsCount(count);
      } catch (error) {
        // Keep the last verified count instead of displaying a false zero.
        console.warn("تعذر تحديث عدّاد الطلبات:", error);
      } finally {
        inFlight = false;
        schedule();
        if (queued && active) {
          queued = false;
          void refresh();
        }
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") void refresh();
      else window.clearTimeout(timer);
    };

    void refresh();
    window.addEventListener("hadir:manager-requests-changed", refresh);
    window.addEventListener("hadir:cloud-data-changed", refresh);
    window.addEventListener("hadir:d1-view-changed", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener("hadir:manager-requests-changed", refresh);
      window.removeEventListener("hadir:cloud-data-changed", refresh);
      window.removeEventListener("hadir:d1-view-changed", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [currentRole, currentUserId, location.pathname]);

  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Theme persistence is optional when browser storage is unavailable.
    }
  }, [theme]);

  useEffect(() => {
    if (theme !== "system") return;

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    media.addEventListener?.("change", onChange);

    return () => media.removeEventListener?.("change", onChange);
  }, [theme]);

  const unreadCount = useMemo(
    () => notifications.filter((notification) => !notification.read).length,
    [notifications],
  );
  const orderedNotifications = useMemo(
    () =>
      [...notifications].sort(
        (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
      ),
    [notifications],
  );
  const visibleNotifications = useMemo(
    () =>
      notificationFilter === "unread"
        ? orderedNotifications.filter((notification) => !notification.read)
        : orderedNotifications,
    [notificationFilter, orderedNotifications],
  );

  const filteredDiagnostics = useMemo(() => {
    const query = diagnosticSearch.trim().toLocaleLowerCase();
    return diagnostics.filter((entry) => {
      if (diagnosticFilter !== "all" && entry.level !== diagnosticFilter) return false;
      if (!query) return true;
      return [
        entry.code,
        entry.message,
        entry.operation,
        entry.phase,
        entry.route,
        entry.requestId,
        entry.errorName,
      ].some((value) => String(value || "").toLocaleLowerCase().includes(query));
    });
  }, [diagnostics, diagnosticFilter, diagnosticSearch]);

  const closeTransient = () => {
    setMenuOpen(false);
    setThemeMenuOpen(false);
    setShowNotifications(false);
    setShowDiagnostics(false);
  };

  const logout = () => {
    closeTransient();
    localStorage.removeItem("managerAuth");
    backendLogout();
    setManagerSession(null);
    nav("/manager/login");
  };

  const filteredNav = NAV.filter(
    (item) => !item.editRoles || item.editRoles.includes(currentRole),
  );

  const openDiagnostics = () => {
    setDiagnostics(getDiagnostics());
    setShowDiagnostics(true);
    setMenuOpen(false);
    setThemeMenuOpen(false);
    setShowNotifications(false);
    const apiUrl = getBackendApiUrl();
    const authToken = localStorage.getItem("hadir.api.token.admin") || "";
    if (!apiUrl || !authToken) return;
    void fetch(`${apiUrl.replace(/\/$/, "")}/api/diagnostics/events`, {
      headers: { authorization: `Bearer ${authToken}` },
      credentials: "include",
      cache: "no-store",
    }).then(async (response) => {
      if (!response.ok) return [];
      const rows = await response.json() as Array<{
        code: string; level: DiagnosticEntry["level"]; phase: string;
        operation: string; route: string; requestId?: string | null;
        firstSeen: string; lastSeen: string; count: number;
      }>;
      return rows.map((row): DiagnosticEntry => ({
        schemaVersion: 1,
        service: "frontend",
        phase: row.phase || "frontend",
        outcome: "failed",
        id: `server:${row.code}:${row.operation}:${row.route}`,
        timestamp: row.lastSeen,
        level: row.level,
        code: row.code,
        message: `حادثة خادمية مجمعة · ${row.count} مرة`,
        operation: row.operation,
        route: row.route,
        requestId: row.requestId || undefined,
        count: row.count,
        firstSeen: row.firstSeen,
        lastSeen: row.lastSeen,
      }));
    }).then((remote) => {
      if (remote.length) setDiagnostics((current) => [
        ...remote,
        ...current.filter((entry) => !entry.id.startsWith("server:")),
      ]);
    }).catch(() => {
      // The local diagnostic log remains available when the API is offline.
    });
  };

  const notificationRoute = (notification: AppNotification) => {
    const text = `${notification.title} ${notification.body}`.toLowerCase();

    if (
      notification.type === "error" ||
      text.includes("خطأ") ||
      text.includes("فشل")
    ) {
      return "/manager/audit";
    }

    if (
      text.includes("طلب") ||
      text.includes("إجازة") ||
      text.includes("استئذان") ||
      text.includes("انصراف")
    ) {
      return "/manager/requests";
    }

    if (text.includes("تقرير") || text.includes("report")) {
      return "/manager/reports";
    }

    if (text.includes("موظف") || text.includes("employee")) {
      return "/manager/employees";
    }

    if (text.includes("إعداد") || text.includes("settings")) {
      return "/manager/settings";
    }

    return null;
  };

  const notificationTitle = (notification: AppNotification) => {
    if (notification.title === "طلب موظف جديد") {
      const match = notification.body.match(/طلب\s+(استئذان|إجازة|انصراف)/);
      return match ? `طلب ${match[1]} جديد` : notification.title;
    }

    return notification.title;
  };

  const reloadNotifications = useCallback(async () => {
    setNotificationsRefreshing(true);
    setNotificationError("");
    try {
      const server = await loadServerNotifications();
      setNotifications(
        server.filter((notification) => isManagerNotificationForUser(notification, currentUserId)),
      );
    } catch {
      const all = getNotifications();
      setNotifications(
        all.filter((notification) => isManagerNotificationForUser(notification, currentUserId)),
      );
      setNotificationError("تعذر تحديث الإشعارات من الخادم. تُعرض آخر نسخة محفوظة.");
    } finally {
      setNotificationsRefreshing(false);
      setNotificationsLoading(false);
    }
  }, [currentUserId]);

  const setThemeAndKeepMenu = (value: "light" | "dark" | "system") => {
    setTheme(value);
    setThemeMenuOpen(false);
  };

  const handleReadNotification = async (id: string) => {
    setNotificationError("");
    setNotifications((current) =>
      current.map((notification) =>
        notification.id === id ? { ...notification, read: true } : notification,
      ),
    );

    try {
      await markNotificationAsRead(id);
    } catch {
      await reloadNotifications();
      setNotificationError("تعذر حفظ حالة القراءة. أعد المحاولة عند عودة الاتصال.");
    }
  };

  const handleReadAllNotifications = async () => {
    setNotificationError("");
    setNotifications((current) =>
      current.map((notification) => ({ ...notification, read: true })),
    );

    try {
      await markAllAsRead([currentUserId, "manager", "admin", "all", ""]);
    } catch {
      await reloadNotifications();
      setNotificationError("تعذر تعليم جميع الإشعارات كمقروءة.");
    }
  };

  const handleClearNotifications = async () => {
    if (!notifications.length || !window.confirm("هل تريد حذف جميع إشعارات هذا الحساب؟")) {
      return;
    }

    setNotificationError("");
    try {
      await clearNotifications([currentUserId, "manager", "admin", "all", ""]);
      setNotifications(
        getNotifications().filter((notification) =>
          isManagerNotificationForUser(notification, currentUserId),
        ),
      );
    } catch {
      await reloadNotifications();
      setNotificationError("تعذر حذف الإشعارات. لم يتم تأكيد الحذف من الخادم.");
    }
  };

  const handleRemoveNotification = async (id: string) => {
    setNotificationError("");
    try {
      await removeNotification(id);
      setNotifications((current) =>
        current.filter((notification) => notification.id !== id),
      );
    } catch {
      await reloadNotifications();
      setNotificationError("تعذر حذف هذا الإشعار.");
    }
  };

  const utilityButton = (to: string, label: string, Icon: typeof CloudSun) => (
    <Link
      to={to}
      onClick={closeTransient}
      title={label}
      aria-label={label}
      className="manager-tool group flex h-12 w-20 shrink-0 flex-col items-center justify-center border border-border/70 bg-background/70 text-foreground/85 transition hover:border-primary/40 hover:bg-primary/5 hover:text-primary"
    >
      <Icon className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
      <span className="mt-0.5 text-[11px] font-semibold leading-none">
        {label}
      </span>
    </Link>
  );

  return (
    <div
      className="manager-shell min-h-screen bg-background text-foreground"
      dir="rtl"
    >
      <div
        ref={topbarRef}
        className="manager-topbar sticky top-0 z-[60] border-b border-border/70 bg-background/95 backdrop-blur-md"
      >
        <div className="manager-brand-row mx-auto flex max-w-7xl items-center justify-between gap-3 px-2 sm:px-4">
          <Link
            to="/manager"
            aria-label="حاضر"
            onClick={closeTransient}
            className="shrink-0"
          >
            <Brand />
          </Link>

          <nav
            className="flex items-center gap-1.5 overflow-x-auto"
            aria-label="أدوات النظام"
          >
            <button
              type="button"
              title="القائمة"
              aria-label="القائمة"
              aria-expanded={menuOpen}
              onClick={() => {
                setMenuOpen((value) => !value);
                setThemeMenuOpen(false);
                setShowNotifications(false);
                setShowDiagnostics(false);
              }}
              className="manager-tool group flex h-12 w-20 shrink-0 flex-col items-center justify-center border border-border/70 bg-background/70 transition hover:border-primary/40 hover:bg-primary/5 hover:text-primary"
            >
              {menuOpen ? (
                <X className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Menu className="h-5 w-5" aria-hidden="true" />
              )}
              <span className="mt-0.5 text-[11px] font-semibold leading-none">
                القائمة
              </span>
            </button>

            <button
              ref={notificationTriggerRef}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={showNotifications}
              onClick={() => {
                if (managerSession?.accountId) {
                  void enableWebPush(String(managerSession.accountId));
                }
                setShowNotifications(true);
                void reloadNotifications();
                setMenuOpen(false);
                setThemeMenuOpen(false);
                setShowDiagnostics(false);
              }}
              title="الإشعارات"
              aria-label="الإشعارات"
              className="manager-tool group relative flex h-12 w-20 shrink-0 flex-col items-center justify-center border border-border/70 bg-background/70 text-foreground/85 transition hover:border-primary/40 hover:bg-primary/5 hover:text-primary"
            >
              <Bell className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
              <span className="mt-0.5 text-[11px] font-semibold leading-none">
                الإشعارات
              </span>
              {unreadCount > 0 && (
                <span className="absolute right-0 top-0 z-10 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </button>

            {utilityButton("/weather", "الطقس", CloudSun)}
            {utilityButton("/prayer", "القبلة", Compass)}
            {utilityButton("/ai", "المساعد", Bot)}
          </nav>
        </div>

        <div className="border-t border-border/60">
          <nav
            ref={managerNavRef}
            className="manager-nav mx-auto flex max-w-7xl items-stretch gap-1 overflow-x-auto px-2 py-1.5 sm:justify-center sm:px-4"
            aria-label="إدارة النظام"
          >
            {filteredNav.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end as any}
                  onClick={closeTransient}
                  aria-label={item.label}
                  title={item.label}
                  className={({ isActive }) =>
                    cn(
                      "relative flex min-w-[86px] shrink-0 flex-col items-center justify-center rounded-xl px-2 py-1.5 text-center transition",
                      isActive
                        ? "bg-primary/15 text-primary ring-1 ring-primary/35 shadow-sm"
                        : "text-foreground/80 hover:bg-secondary hover:text-foreground",
                    )
                  }
                >
                  <Icon
                    className="h-5 w-5"
                    strokeWidth={1.9}
                    aria-hidden="true"
                  />
                  <span className="mt-1 whitespace-nowrap text-[11px] font-semibold leading-none">
                    {item.label}
                  </span>
                  {item.to === "/manager/requests" &&
                    pendingRequestsCount !== null &&
                    pendingRequestsCount > 0 && (
                      <span
                        className="absolute right-0 top-0 z-10 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground"
                        aria-label={`${pendingRequestsCount} طلبات بانتظار المراجعة`}
                      >
                        {pendingRequestsCount > 99 ? "99+" : pendingRequestsCount}
                      </span>
                    )}
                </NavLink>
              );
            })}
          </nav>
        </div>
      </div>

      {menuOpen && (
        <div
          className="manager-utility-menu fixed left-0 right-0 z-[70] border-b border-border/60 bg-card/98 shadow-lg"
          dir="rtl"
        >
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-start gap-2 px-3 py-2">
            {currentRole === "owner" && (
              <button
                type="button"
                onClick={openDiagnostics}
                className="rounded-lg px-3 py-2 text-sm font-semibold text-primary hover:bg-secondary"
              >
                <Wrench className="mr-1 inline h-4 w-4" />
                سجل الأخطاء (
                {
                  getDiagnostics().filter((entry) => entry.level === "error")
                    .length
                }
                )
              </button>
            )}

            <div className="relative">
              <button
                type="button"
                onClick={() => setThemeMenuOpen((value) => !value)}
                aria-expanded={themeMenuOpen}
                className="rounded-lg px-3 py-2 text-sm font-semibold hover:bg-secondary"
              >
                <Palette className="mr-1 inline h-4 w-4" />
                المظهر
              </button>

              {themeMenuOpen && (
                <div className="absolute right-0 top-full z-50 mt-1 w-48 rounded-xl border border-border bg-card p-1 shadow-xl">
                  <button
                    onClick={() => setThemeAndKeepMenu("dark")}
                    className={cn(
                      "w-full rounded-lg px-3 py-2 text-right text-sm hover:bg-secondary",
                      theme === "dark" && "bg-primary/10 text-primary",
                    )}
                  >
                    <Moon className="mr-2 inline h-4 w-4" />
                    داكن
                  </button>
                  <button
                    onClick={() => setThemeAndKeepMenu("light")}
                    className={cn(
                      "w-full rounded-lg px-3 py-2 text-right text-sm hover:bg-secondary",
                      theme === "light" && "bg-primary/10 text-primary",
                    )}
                  >
                    <Sun className="mr-2 inline h-4 w-4" />
                    فاتح
                  </button>
                  <button
                    onClick={() => setThemeAndKeepMenu("system")}
                    className={cn(
                      "w-full rounded-lg px-3 py-2 text-right text-sm hover:bg-secondary",
                      theme === "system" && "bg-primary/10 text-primary",
                    )}
                  >
                    <Monitor className="mr-2 inline h-4 w-4" />
                    تلقائي
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={logout}
              className="rounded-lg px-3 py-2 text-sm font-semibold text-destructive hover:bg-destructive/10"
            >
              <LogOut className="mr-1 inline h-4 w-4" />
              تسجيل خروج
            </button>
          </div>
        </div>
      )}

      <header
        className="manager-page-header mx-auto max-w-7xl border-b border-border/40 px-4 pb-4 pt-5 sm:px-6 lg:px-10"
        aria-label={title}
      >
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="manager-page-header-copy" aria-hidden="true">
            <div className="text-xs font-semibold tracking-widest text-muted-foreground mono">
              HADIR · {currentRole.toUpperCase()}
            </div>
            <h1 className="mt-1 text-xl font-extrabold tracking-tight sm:text-2xl">
              {title}
            </h1>
            {subtitle && (
              <div className="page-subtitle mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
                {subtitle}
              </div>
            )}
          </div>
          {actions && (
            <div className="manager-page-header-actions">{actions}</div>
          )}
        </div>
      </header>

      <main
        className="manager-content mx-auto w-full max-w-7xl px-4 pb-16 pt-5 sm:px-6 lg:px-10"
        aria-label={title}
      >
        {children}
      </main>

      <SessionWelcome />

      {showNotifications && (
        <div
          className="manager-notification-overlay fixed inset-0 z-[100] flex items-start justify-start bg-black/45 p-3 sm:p-5"
          role="presentation"
          onClick={() => setShowNotifications(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setShowNotifications(false);
          }}
        >
          <section
            ref={notificationPanelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="manager-notification-title"
            className="manager-notification-panel mt-0 flex w-[25rem] max-w-[calc(100vw-1.5rem)] max-h-[82vh] flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-2xl ring-1 ring-primary/20"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="shrink-0 border-b border-border/60 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                      <Bell className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div>
                      <h2 id="manager-notification-title" className="font-extrabold">
                        مركز الإشعارات
                      </h2>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {unreadCount > 0
                          ? `${unreadCount} إشعارات غير مقروءة`
                          : "أنت على اطلاع بكل جديد"}
                      </p>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNotifications(false)}
                  className="rounded-lg p-2 text-muted-foreground transition hover:bg-secondary hover:text-foreground"
                  aria-label="إغلاق مركز الإشعارات"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 flex items-center gap-1 rounded-xl bg-secondary/70 p-1">
                <button
                  type="button"
                  aria-pressed={notificationFilter === "all"}
                  onClick={() => setNotificationFilter("all")}
                  className={cn(
                    "flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-bold transition",
                    notificationFilter === "all"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  الكل
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] tabular-nums">
                    {notifications.length}
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={notificationFilter === "unread"}
                  onClick={() => setNotificationFilter("unread")}
                  className={cn(
                    "flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-bold transition",
                    notificationFilter === "unread"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  غير المقروءة
                  <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] tabular-nums text-primary">
                    {unreadCount}
                  </span>
                </button>
              </div>

              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  disabled={unreadCount === 0}
                  onClick={() => void handleReadAllNotifications()}
                  className="flex min-h-9 flex-1 items-center justify-center gap-2 rounded-lg bg-secondary px-3 py-2 text-xs font-semibold transition hover:bg-secondary/80 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <CheckCheck className="h-4 w-4" />
                  تعليم الكل كمقروء
                </button>
                <button
                  type="button"
                  onClick={() => void reloadNotifications()}
                  disabled={notificationsRefreshing}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border text-muted-foreground transition hover:bg-secondary disabled:opacity-50"
                  aria-label="تحديث الإشعارات"
                  title="تحديث"
                >
                  <RefreshCw className={cn("h-4 w-4", notificationsRefreshing && "animate-spin")} />
                </button>
                <button
                  type="button"
                  disabled={notifications.length === 0}
                  onClick={() => void handleClearNotifications()}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-destructive/25 text-destructive transition hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-40"
                  aria-label="حذف جميع الإشعارات"
                  title="حذف الكل"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              {notificationError && (
                <p role="alert" className="mt-3 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                  {notificationError}
                </p>
              )}
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
              {notificationsLoading && notifications.length === 0 ? (
                <div className="space-y-2 p-2" aria-live="polite">
                  {[0, 1, 2].map((item) => (
                    <div key={item} className="animate-pulse rounded-xl border border-border/60 p-4">
                      <div className="h-3 w-2/5 rounded bg-muted" />
                      <div className="mt-3 h-3 w-full rounded bg-muted" />
                      <div className="mt-2 h-3 w-3/4 rounded bg-muted" />
                    </div>
                  ))}
                  <p className="text-center text-xs text-muted-foreground">جارٍ تحميل الإشعارات…</p>
                </div>
              ) : visibleNotifications.length === 0 ? (
                <div className="flex min-h-48 flex-col items-center justify-center px-5 py-8 text-center">
                  <span className="grid h-12 w-12 place-items-center rounded-2xl bg-secondary text-muted-foreground">
                    <Bell className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <p className="mt-3 text-sm font-bold">
                    {notificationFilter === "unread"
                      ? "لا توجد إشعارات غير مقروءة"
                      : "لا توجد إشعارات حتى الآن"}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    ستظهر هنا التحديثات والتنبيهات الجديدة عند وصولها.
                  </p>
                </div>
              ) : (
                <ul className="space-y-1" aria-live="polite">
                  {visibleNotifications.map((notification) => (
                    <li
                      key={notification.id}
                      className={cn(
                        "group flex items-start gap-1 rounded-xl border border-transparent p-1 transition",
                        !notification.read && "border-primary/10 bg-primary/[0.055]",
                        "hover:border-border/70 hover:bg-secondary/50",
                      )}
                    >
                      <button
                        type="button"
                        onClick={async () => {
                          await handleReadNotification(notification.id);
                          setShowNotifications(false);
                          if (notification.title === "تنبيه صحة النظام") {
                            openDiagnostics();
                            return;
                          }
                          const route = notificationRoute(notification);
                          if (route) nav(route);
                        }}
                        className="flex min-w-0 flex-1 items-start gap-3 rounded-lg p-3 text-right"
                      >
                        <NotificationTypeMark type={notification.type} unread={!notification.read} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-start justify-between gap-2">
                            <span className="line-clamp-2 text-sm font-bold leading-5">
                              {notificationTitle(notification)}
                            </span>
                            {!notification.read && (
                              <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="غير مقروء" />
                            )}
                          </span>
                          <span className="mt-1 block whitespace-pre-wrap break-words text-xs leading-5 text-muted-foreground">
                            {notification.body}
                          </span>
                          <span className="mt-2 flex items-center gap-1 text-[10px] text-muted-foreground">
                            <Clock3 className="h-3 w-3" aria-hidden="true" />
                            {formatNotificationTime(notification.createdAt)}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        title="حذف الإشعار"
                        aria-label={`حذف إشعار: ${notificationTitle(notification)}`}
                        onClick={() => void handleRemoveNotification(notification.id)}
                        className="mt-2 rounded-lg p-2 text-muted-foreground opacity-70 transition hover:bg-destructive/10 hover:text-destructive focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <footer className="shrink-0 border-t border-border/60 px-4 py-2 text-center text-[10px] text-muted-foreground">
              تُحفظ الإشعارات لمدة 30 يوماً
            </footer>
          </section>
        </div>
      )}

      {showDiagnostics && (
        <div
          className="fixed inset-0 z-[90] flex items-start justify-center overflow-auto bg-black/50 p-4"
          role="presentation"
          onClick={() => setShowDiagnostics(false)}
        >
          <div
            dir="rtl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="manager-diagnostics-title"
            tabIndex={-1}
            className="mt-8 w-full max-w-3xl rounded-2xl border border-primary/30 bg-card p-5 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold mono text-primary">
                  DIAGNOSTICS · MANAGER ACCESS
                </div>
                <h2 id="manager-diagnostics-title" className="mt-1 text-xl font-extrabold">
                  سجل أخطاء النظام
                </h2>
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowDiagnostics(false)}
              >
                إغلاق
              </button>
            </div>

            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl border bg-background px-3 py-2">
                <div className="text-[11px] text-muted-foreground">إجمالي الوقائع</div>
                <div className="mt-1 text-lg font-black tabular-nums">
                  {diagnostics.reduce((total, entry) => total + (entry.count || 1), 0)}
                </div>
              </div>
              <div className="rounded-xl border bg-background px-3 py-2">
                <div className="text-[11px] text-muted-foreground">الأخطاء</div>
                <div className="mt-1 text-lg font-black tabular-nums text-destructive">
                  {diagnostics.filter((entry) => entry.level === "error").reduce((total, entry) => total + (entry.count || 1), 0)}
                </div>
              </div>
              <div className="rounded-xl border bg-background px-3 py-2">
                <div className="text-[11px] text-muted-foreground">تحذيرات</div>
                <div className="mt-1 text-lg font-black tabular-nums">
                  {diagnostics.filter((entry) => entry.level === "warning").reduce((total, entry) => total + (entry.count || 1), 0)}
                </div>
              </div>
              <div className="rounded-xl border bg-background px-3 py-2">
                <div className="text-[11px] text-muted-foreground">السجلات المجمعة</div>
                <div className="mt-1 text-lg font-black tabular-nums">{diagnostics.length}</div>
              </div>
            </div>
            <div className="mb-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px_auto]">
              <input
                value={diagnosticSearch}
                onChange={(event) => setDiagnosticSearch(event.target.value)}
                placeholder="ابحث بالرمز أو العملية أو المسار أو رقم المتابعة"
                aria-label="البحث في تشخيصات النظام"
                className="min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm"
              />
              <select
                value={diagnosticFilter}
                onChange={(event) => setDiagnosticFilter(event.target.value as typeof diagnosticFilter)}
                aria-label="تصفية مستوى الخطأ"
                className="rounded-lg border border-border bg-background px-3 py-2 text-sm"
              >
                <option value="all">كل المستويات</option>
                <option value="error">الأخطاء</option>
                <option value="warning">التحذيرات</option>
                <option value="info">المعلومات</option>
              </select>
              <button
                type="button"
                className="btn-secondary text-xs"
                onClick={() => {
                  setDiagnosticFilter("all");
                  setDiagnosticSearch("");
                  setDiagnostics(getDiagnostics());
                }}
              >
                تحديث وإعادة ضبط
              </button>
            </div>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-muted-foreground">
                عرض {filteredDiagnostics.length} من {diagnostics.length} سجلاً
              </span>
              <span className="mr-auto text-[11px] text-muted-foreground">
                يعرض السجل المحلي والحوادث المجمعة المحفوظة في الخادم؛ ولا يخلطها بسجل التدقيق التجاري.
              </span>
              <button
                type="button"
                className="btn-secondary text-xs"
                onClick={() => {
                  const payload = {
                    schema: "hadir.frontend-diagnostics-export.v1",
                    exportedAt: new Date().toISOString(),
                    filters: { level: diagnosticFilter, search: diagnosticSearch.trim() || null },
                    count: filteredDiagnostics.length,
                    entries: filteredDiagnostics,
                  };
                  const blob = new Blob([JSON.stringify(payload, null, 2)], {
                    type: "application/json;charset=utf-8",
                  });
                  const objectUrl = URL.createObjectURL(blob);
                  const link = document.createElement("a");
                  link.href = objectUrl;
                  link.download = `hadir-diagnostics-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
                  link.click();
                  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
                }}
              >
                تصدير السجلات المعروضة
              </button>
              <button
                type="button"
                className="btn-secondary text-xs"
                onClick={() => {
                  clearDiagnostics();
                  setDiagnostics([]);
                }}
              >
                مسح السجل
              </button>
            </div>

            {diagnostics.length === 0 ? (
              <div className="rounded-xl border p-5 text-sm text-muted-foreground">
                لا توجد أخطاء مسجلة حاليًا.
              </div>
            ) : filteredDiagnostics.length === 0 ? (
              <div className="rounded-xl border p-5 text-sm text-muted-foreground">
                لا توجد سجلات تطابق البحث أو مستوى الخطورة المحدد.
              </div>
            ) : (
              <div className="max-h-[65vh] space-y-2 overflow-auto">
                {filteredDiagnostics.map((diagnostic) => (
                  <details
                    key={diagnostic.id}
                    className="rounded-xl border bg-secondary/20 p-3"
                  >
                    <summary className="cursor-pointer text-sm">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <b className="mono">{diagnostic.code}</b>
                        <span className="text-muted-foreground">{diagnostic.phase}</span>
                        <span className="text-muted-foreground">
                          {new Date(diagnostic.lastSeen || diagnostic.timestamp).toLocaleString("ar-SA")}
                        </span>
                        {(diagnostic.count || 1) > 1 && (
                          <span className="rounded-md border px-1.5 py-0.5 text-[10px] font-bold">
                            ×{diagnostic.count}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-muted-foreground">{diagnostic.message}</div>
                    </summary>
                    <pre
                      dir="ltr"
                      className="mt-3 overflow-auto whitespace-pre-wrap break-words text-[11px] mono"
                    >
                      {JSON.stringify(
                        {
                          schemaVersion: diagnostic.schemaVersion,
                          service: diagnostic.service,
                          level: diagnostic.level,
                          code: diagnostic.code,
                          phase: diagnostic.phase,
                          operation: diagnostic.operation,
                          outcome: diagnostic.outcome,
                          actorRole: diagnostic.actorRole,
                          timestamp: diagnostic.timestamp,
                          firstSeen: diagnostic.firstSeen || diagnostic.timestamp,
                          lastSeen: diagnostic.lastSeen || diagnostic.timestamp,
                          count: diagnostic.count || 1,
                          requestId: diagnostic.requestId,
                          lastRequestId: diagnostic.lastRequestId,
                          route: diagnostic.route,
                          durationMs: diagnostic.durationMs,
                          message: diagnostic.message,
                          errorName: diagnostic.errorName,
                          errorMessage: diagnostic.errorMessage,
                          context: diagnostic.context,
                        },
                        null,
                        2,
                      )}
                    </pre>
                  </details>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
