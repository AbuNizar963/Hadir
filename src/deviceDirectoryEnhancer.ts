import { backendEnabled, backendMe, getBackendEmployees } from "@/lib/backend";

const EMPLOYEE_DATA_TTL_MS = 30_000;
const ENHANCER_DEBOUNCE_MS = 120;

type EmployeeDirectoryRow = Awaited<
  ReturnType<typeof getBackendEmployees>
>[number];

let cachedRows: EmployeeDirectoryRow[] | null = null;
let cachedRowsAt = 0;
let rowsPromise: Promise<EmployeeDirectoryRow[]> | null = null;
let cachedOwner: boolean | null = null;
let ownerPromise: Promise<boolean> | null = null;

function deviceType(label: string): string {
  const value = label.toLowerCase();

  if (
    /iphone|android|pixel|samsung|redmi|xiaomi|oneplus|oppo|vivo|realme|huawei|honor|motorola|nokia|tecno|infinix/.test(
      value,
    )
  ) {
    return "📱 هاتف";
  }

  if (/ipad|tablet|لوحي/.test(value)) {
    return "▣ جهاز لوحي";
  }

  if (/windows|mac|linux|computer|pc/.test(value)) {
    return "🖥️ حاسوب";
  }

  return "◉ جهاز";
}

function makeBadge(
  text: string,
  tone: "primary" | "muted" = "muted",
): HTMLSpanElement {
  const badge = document.createElement("span");
  badge.className =
    tone === "primary"
      ? "inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary"
      : "inline-flex items-center rounded-full border border-border/60 bg-muted/50 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground";
  badge.textContent = text;
  return badge;
}

async function getDirectoryRows(): Promise<EmployeeDirectoryRow[]> {
  const now = Date.now();

  if (cachedRows && now - cachedRowsAt < EMPLOYEE_DATA_TTL_MS) {
    return cachedRows;
  }

  if (rowsPromise) {
    return rowsPromise;
  }

  rowsPromise = getBackendEmployees()
    .then((rows) => {
      cachedRows = Array.isArray(rows) ? rows : [];
      cachedRowsAt = Date.now();
      return cachedRows;
    })
    .finally(() => {
      rowsPromise = null;
    });

  return rowsPromise;
}

async function isOwner(): Promise<boolean> {
  if (cachedOwner !== null) {
    return cachedOwner;
  }

  if (ownerPromise) {
    return ownerPromise;
  }

  ownerPromise = backendMe()
    .then((me) => String(me?.user?.role || "").toLowerCase() === "owner")
    .catch(() => false)
    .then((value) => {
      cachedOwner = value;
      return value;
    })
    .finally(() => {
      ownerPromise = null;
    });

  return ownerPromise;
}

function enhanceEmployeeCard(
  card: HTMLElement,
  job: HTMLElement,
  employee: EmployeeDirectoryRow,
  owner: boolean,
): void {
  if (String(job.textContent?.trim() || "") !== String(employee.jobNumber)) {
    return;
  }

  card
    .querySelectorAll<HTMLElement>("[data-hadir-trusted-device]")
    .forEach((element) => element.remove());

  const oldTrusted = Array.from(card.querySelectorAll<HTMLElement>("span")).find(
    (element) => element.textContent?.trim() === "جهاز موثق",
  );

  oldTrusted?.remove();

  if (!card.querySelector("[data-hadir-device-details]")) {
    const details = document.createElement("div");
    details.dataset.hadirDeviceDetails = "true";
    details.className =
      "mt-1 flex max-w-full items-center gap-1 text-[10px] text-primary/90";

    const label = String(employee.deviceLabel || "غير مرتبط").trim();
    details.title = label;
    details.textContent = `${deviceType(label)} · ${label}`;
    job.parentElement?.appendChild(details);
  }

  const titleHost = job.parentElement;

  if (titleHost && !titleHost.querySelector("[data-hadir-employee-flags]")) {
    const flags = document.createElement("div");
    flags.dataset.hadirEmployeeFlags = "true";
    flags.className = "mt-2 flex flex-wrap items-center gap-1.5";

    if (employee.isVip) {
      flags.appendChild(makeBadge("⭐ VIP", "primary"));
    }

    if (employee.autoCheckIn) {
      flags.appendChild(makeBadge("تحضير تلقائي", "primary"));
    }

    if (employee.autoCheckOut) {
      flags.appendChild(makeBadge("انصراف تلقائي", "primary"));
    }

    if (!flags.childElementCount) {
      flags.appendChild(makeBadge("موظف عادي"));
    }

    titleHost.appendChild(flags);
  }

  card.querySelectorAll<HTMLButtonElement>("button").forEach((button) => {
    const text = button.textContent?.trim() || "";

    if (!/تحضير|انصراف|تلقائي|VIP/.test(text)) {
      return;
    }

    if (!owner) {
      button.disabled = true;
      button.title = "هذه الميزة متاحة للمالك فقط";
      button.setAttribute("aria-disabled", "true");
      button.classList.add("opacity-50", "cursor-not-allowed");
    }
  });
}

function enhanceEmployeeHomeNode(node: Node): void {
  if (!node.isConnected) return;

  const candidates: HTMLElement[] = [];
  if (node instanceof HTMLElement && node.matches("div")) {
    candidates.push(node);
  }

  if (node instanceof HTMLElement) {
    candidates.push(...node.querySelectorAll<HTMLElement>("div"));
  }

  for (const row of candidates) {
    if (
      row.dataset.hadirDeviceDetails ||
      row.textContent?.trim() !== "الجهاز"
    ) {
      continue;
    }

    const value =
      row.parentElement?.querySelector<HTMLElement>("div.font-semibold");

    if (!value || value.dataset.hadirDeviceDetails) {
      continue;
    }

    const label = value.textContent?.trim();

    if (!label || label === "غير مرتبط") {
      continue;
    }

    value.dataset.hadirDeviceDetails = "true";
    value.textContent = `${deviceType(label)} · ${label}`;
    value.title = label;
  }
}

function collectAffectedCards(records: MutationRecord[]): Set<HTMLElement> {
  const cards = new Set<HTMLElement>();

  const addCard = (element: Element) => {
    const card = element.closest<HTMLElement>("article");
    if (card) cards.add(card);
  };

  for (const record of records) {
    if (
      record.addedNodes.length > 0 &&
      Array.from(record.addedNodes).every(
        (node) =>
          node instanceof HTMLElement &&
          (node.hasAttribute("data-hadir-device-details") ||
            node.hasAttribute("data-hadir-employee-flags")),
      )
    ) {
      continue;
    }

    if (record.type === "characterData") {
      if (record.target.parentElement) addCard(record.target.parentElement);
      continue;
    }

    if (record.target instanceof Element) addCard(record.target);

    for (const node of record.addedNodes) {
      if (!(node instanceof HTMLElement)) continue;
      if (node.matches("article")) cards.add(node);
      node.querySelectorAll<HTMLElement>("article").forEach((card) => {
        cards.add(card);
      });
      addCard(node);
    }
  }

  return cards;
}

async function enhanceEmployeeCards(cards: Set<HTMLElement>): Promise<void> {
  if (!backendEnabled || !cards.size) return;

  const candidates = Array.from(cards).filter((card) => card.isConnected);
  if (!candidates.length) return;

  const [rows, owner] = await Promise.all([
    getDirectoryRows().catch(() => [] as EmployeeDirectoryRow[]),
    isOwner(),
  ]);

  if (!rows.length || !isDirectoryRoute()) return;

  const employeesByJobNumber = new Map(
    rows.map((employee) => [String(employee.jobNumber), employee]),
  );

  for (const card of candidates) {
    if (!card.isConnected) continue;

    const job = Array.from(card.querySelectorAll<HTMLElement>(".mono")).find(
      (element) =>
        employeesByJobNumber.has(String(element.textContent?.trim() || "")),
    );

    if (!job) continue;

    const employee = employeesByJobNumber.get(
      String(job.textContent?.trim() || ""),
    );

    if (employee) {
      enhanceEmployeeCard(card, job, employee, owner);
    }
  }
}

function isDirectoryRoute(): boolean {
  return location.pathname.includes("/manager/employees");
}

function isEmployeeHomeRoute(): boolean {
  return location.pathname.startsWith("/employee");
}

export function installDeviceDirectoryEnhancer(): () => void {
  const root = document.getElementById("root");
  if (!root) return () => undefined;

  let timer: number | undefined;
  let disposed = false;
  let activePath = location.pathname;
  let pendingCards = new Set<HTMLElement>();
  let pendingHomeNodes = new Set<Node>();

  const flush = () => {
    window.clearTimeout(timer);

    timer = window.setTimeout(() => {
      if (disposed) return;

      const cards = pendingCards;
      const homeNodes = pendingHomeNodes;
      pendingCards = new Set<HTMLElement>();
      pendingHomeNodes = new Set<Node>();

      if (isDirectoryRoute()) {
        void enhanceEmployeeCards(cards);
      }

      if (isEmployeeHomeRoute()) {
        homeNodes.forEach(enhanceEmployeeHomeNode);
      }
    }, ENHANCER_DEBOUNCE_MS);
  };

  const activateCurrentRoute = () => {
    const pathname = location.pathname;
    if (pathname === activePath) return;

    activePath = pathname;
    pendingCards.clear();
    pendingHomeNodes.clear();

    if (isDirectoryRoute()) {
      root.querySelectorAll<HTMLElement>("article").forEach((card) => {
        pendingCards.add(card);
      });
      flush();
    } else {
      window.clearTimeout(timer);
    }
  };

  const observer = new MutationObserver((records) => {
    if (disposed) return;

    activateCurrentRoute();

    if (isDirectoryRoute()) {
      collectAffectedCards(records).forEach((card) => {
        pendingCards.add(card);
      });
      if (pendingCards.size) flush();
      return;
    }

    if (isEmployeeHomeRoute()) {
      for (const record of records) {
        if (record.type === "characterData") {
          if (record.target.parentNode) {
            pendingHomeNodes.add(record.target.parentNode);
          }
          continue;
        }

        for (const node of record.addedNodes) {
          if (node instanceof HTMLElement) pendingHomeNodes.add(node);
        }
      }

      if (pendingHomeNodes.size) flush();
    }
  });

  observer.observe(root, { childList: true, subtree: true, characterData: true });

  if (isDirectoryRoute()) {
    root.querySelectorAll<HTMLElement>("article").forEach((card) => {
      pendingCards.add(card);
    });
    flush();
  } else if (isEmployeeHomeRoute()) {
    pendingHomeNodes.add(root);
    flush();
  }

  const onNavigation = () => {
    const previousPath = activePath;
    activateCurrentRoute();
    if (previousPath !== activePath && isEmployeeHomeRoute()) {
      pendingHomeNodes.add(root);
      flush();
    }
  };

  window.addEventListener("popstate", onNavigation);
  window.addEventListener("pushstate", onNavigation);
  window.addEventListener("replacestate", onNavigation);

  return () => {
    disposed = true;
    window.clearTimeout(timer);
    observer.disconnect();
    pendingCards.clear();
    pendingHomeNodes.clear();
    window.removeEventListener("popstate", onNavigation);
    window.removeEventListener("pushstate", onNavigation);
    window.removeEventListener("replacestate", onNavigation);
  };
}
