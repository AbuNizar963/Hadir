import { createPortal } from "react-dom";
import { getBackendApiUrl } from "@/lib/apiUrl";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type TouchEvent as ReactTouchEvent } from "react";
import {
  BriefcaseBusiness,
  Building2,
  Check,
  ImagePlus,
  Pencil,
  Plus,
  Trash2,
  ChevronDown,
  CircleHelp,
} from "lucide-react";
import type { Settings } from "@/types";
import { getSettings } from "@/lib/storage";
import { deleteBackendSpecialty, getBackendSettings, renameBackendSpecialty, saveBackendSettings } from "@/lib/backend";
import { setD1View } from "@/lib/d1View";
import { compressProfileImageDataUrl } from "@/lib/imageCompression";

const normalizeSpecialtyName = (value: string) =>
  value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase();

const clean = (values: string[]) => {
  const seen = new Set<string>();
  return values.reduce<string[]>((result, value) => {
    const trimmed = value.normalize("NFC").trim().replace(/\s+/g, " ");
    const key = normalizeSpecialtyName(trimmed);
    if (trimmed && !seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
    return result;
  }, []);
};
const COMPANY_LOGO_API = getBackendApiUrl("/api/company/logo");

function currentCompanyLogoUrl(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, window.location.origin);
    if (url.pathname === "/api/company/logo") {
      url.searchParams.set("v", String(Date.now()));
      return url.toString();
    }
  } catch {
    // Fall through to the server-provided URL.
  }
  return value;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error("صيغة الشعار غير صالحة.");
  const mime =
    /^data:([^;]+);base64$/i.exec(dataUrl.slice(0, comma))?.[1] || "image/webp";
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function adminToken() {
  return localStorage.getItem("hadir.api.token.admin") || "";
}

async function uploadCompanyLogo(dataUrl: string) {
  const form = new FormData();
  form.append("file", dataUrlToBlob(dataUrl), "company-logo.webp");
  const token = adminToken();
  const r = await fetch(COMPANY_LOGO_API, {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
    body: form,
    credentials: "include",
    cache: "no-store",
  });
  const d = (await r.json().catch(() => ({}))) as {
    url?: string;
    error?: string;
  };
  if (!r.ok || typeof d.url !== "string")
    throw new Error(d.error || "تعذر حفظ شعار الشركة في R2.");
  return d.url;
}

async function deleteCompanyLogo() {
  const token = adminToken();
  const r = await fetch(COMPANY_LOGO_API, {
    method: "DELETE",
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
    credentials: "include",
    cache: "no-store",
  });
  const d = (await r.json().catch(() => ({}))) as {
    error?: string;
    settingsCleaned?: boolean;
  };
  if (!r.ok) throw new Error(d.error || "تعذر إزالة الشعار من R2.");
  return d;
}

export default function CompanySpecialtiesPanel() {
  const [items, setItems] = useState<string[]>([]);
  const [value, setValue] = useState("");
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const [brandName, setBrandName] = useState("");
  const [brandLogo, setBrandLogo] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [dragNotice, setDragNotice] = useState<string | null>(null);
  const dragIndexRef = useRef<number | null>(null);
  const dragItemsRef = useRef<string[]>([]);
  const dragOriginalItemsRef = useRef<string[]>([]);
  const dragPointerIdRef = useRef<number | null>(null);
  const pendingDragRef = useRef<{
    pointerId: number;
    index: number;
    startX: number;
    startY: number;
  } | null>(null);
  const dragHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchDragCleanupRef = useRef<(() => void) | null>(null);
  const touchPositionRef = useRef<{ x: number; y: number } | null>(null);
  const autoScrollFrameRef = useRef<number | null>(null);
  const specialtyScrollContainerRef = useRef<HTMLElement | null>(null);

  function clearPendingSpecialtyDrag() {
    if (dragHoldTimerRef.current !== null) {
      clearTimeout(dragHoldTimerRef.current);
      dragHoldTimerRef.current = null;
    }
    pendingDragRef.current = null;
  }

  function showDragNotice(text: string, duration = 2600) {
    if (dragNoticeTimerRef.current !== null) {
      clearTimeout(dragNoticeTimerRef.current);
      dragNoticeTimerRef.current = null;
    }
    setDragNotice(text);
    if (duration > 0) {
      dragNoticeTimerRef.current = setTimeout(() => {
        setDragNotice(null);
        dragNoticeTimerRef.current = null;
      }, duration);
    }
  }

  const applyRemoteSettings = (remote: Settings) => {
    setD1View({
      settings: remote,
      locations: remote.locations || [],
      admins: remote.adminAccounts || [],
    });
    if (typeof window !== "undefined")
      window.dispatchEvent(new Event("hadir:settings-changed"));
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      const local = getSettings();
      if (alive) {
        setItems(clean(local.specialties || []));
        setBrandName(local.brandName || "");
        setBrandLogo(currentCompanyLogoUrl(local.brandLogo));
      }
      try {
        const remote = await getBackendSettings();
        if (!alive) return;
        if (Array.isArray(remote?.specialties))
          setItems(clean(remote.specialties));
        if (remote?.brandName !== undefined)
          setBrandName(String(remote.brandName || ""));
        if (remote?.brandLogo !== undefined)
          setBrandLogo(currentCompanyLogoUrl(remote.brandLogo));
        applyRemoteSettings(remote);
      } catch {
        if (alive)
          setMessage(
            "تعذر تحميل الهوية المركزية، لم يتم تغيير البيانات المحلية.",
          );
      } finally {
        if (alive) setHydrated(true);
      }
    })();
    return () => {
      alive = false;
      if (dragHoldTimerRef.current !== null) {
        clearTimeout(dragHoldTimerRef.current);
        dragHoldTimerRef.current = null;
      }
      pendingDragRef.current = null;
      touchDragCleanupRef.current?.();
      touchDragCleanupRef.current = null;
      if (autoScrollFrameRef.current !== null) cancelAnimationFrame(autoScrollFrameRef.current);
      autoScrollFrameRef.current = null;
      touchPositionRef.current = null;
      specialtyScrollContainerRef.current = null;
      if (dragNoticeTimerRef.current !== null) {
        clearTimeout(dragNoticeTimerRef.current);
        dragNoticeTimerRef.current = null;
      }
    };
  }, []);

  async function persist(patch: Partial<Settings>): Promise<boolean> {
    if (saving || !hydrated) return false;
    setSaving(true);
    setMessage(null);
    try {
      const current = getSettings();
      const next: Settings = { ...current, ...patch };
      if (patch.specialties) next.specialties = clean(patch.specialties);
      if (patch.brandName !== undefined)
        next.brandName = String(patch.brandName || "").trim();
      await saveBackendSettings(patch);
      const remote = await getBackendSettings();
      applyRemoteSettings(remote);
      setItems(clean(remote.specialties || []));
      setBrandName(remote.brandName || "");
      setBrandLogo(currentCompanyLogoUrl(remote.brandLogo));
      setMessage("تم الحفظ مركزيًا بنجاح");
      return true;
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "تعذر مزامنة الإعداد مع الخادم",
      );
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function removeSpecialty(name: string) {
    if (saving || !hydrated) return;
    setSaving(true);
    setMessage(null);
    try {
      const result = await deleteBackendSpecialty(name);
      setItems((current) =>
        current.filter(
          (item) => normalizeSpecialtyName(item) !== normalizeSpecialtyName(name),
        ),
      );
      if (typeof window !== "undefined")
        window.dispatchEvent(new Event("hadir:settings-changed"));
      try {
        const remote = await getBackendSettings();
        applyRemoteSettings(remote);
        setItems(clean(remote.specialties || []));
      } catch {
        // The delete endpoint has already updated the employee assignments and
        // the central specialty list atomically; keep the confirmed local state.
      }
      setMessage(
        `تم حذف الاختصاص وإلغاء ارتباطه من ${result.updatedEmployees} موظف. أصبحت خانة الاختصاص لديهم «غير محدد» عند عدم وجود اختصاص آخر.`,
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "تعذر حذف الاختصاص من الموظفين.");
    } finally {
      setSaving(false);
    }
  }

  async function handleLogo(file: File | undefined) {
    if (!file || saving || !hydrated) return;
    if (!file.type.startsWith("image/")) {
      setMessage("يرجى اختيار ملف صورة صالح.");
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const raw = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          typeof reader.result === "string"
            ? resolve(reader.result)
            : reject(new Error("تعذر قراءة الصورة"));
        reader.onerror = () => reject(new Error("تعذر قراءة الصورة"));
        reader.readAsDataURL(file);
      });
      const compressed = await compressProfileImageDataUrl(raw, {
        maxWidth: 768,
        maxHeight: 768,
        quality: 0.84,
        type: "image/webp",
        maxBytes: 100 * 1024,
      });
      const uploadedUrl = await uploadCompanyLogo(compressed);
      setBrandLogo(uploadedUrl);
      if (typeof window !== "undefined")
        window.dispatchEvent(new Event("hadir:settings-changed"));
      try {
        const remote = await getBackendSettings();
        const refreshed = { ...remote, brandLogo: uploadedUrl } as Settings;
        applyRemoteSettings(refreshed);
        setBrandName(refreshed.brandName || "");
      } catch {
        // Keep the uploaded logo visible if the settings read is temporarily unavailable.
      }
      setMessage("تم تحديث الشعار تلقائيًا.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "تعذر حفظ الشعار");
    } finally {
      setSaving(false);
    }
  }

  async function removeLogo() {
    if (saving || !hydrated) return;
    setSaving(true);
    setMessage(null);
    try {
      // R2 deletion is authoritative. Clear the UI immediately after the
      // successful DELETE and do not let a stale D1 response restore the old logo.
      const result = await deleteCompanyLogo();
      setBrandLogo(null);
      if (typeof window !== "undefined")
        window.dispatchEvent(new Event("hadir:settings-changed"));

      try {
        const remote = await getBackendSettings();
        const refreshed = { ...remote, brandLogo: null } as Settings;
        applyRemoteSettings(refreshed);
        setBrandName(refreshed.brandName || "");
        setBrandLogo(null);
      } catch {
        // R2 deletion already succeeded; keep the logo removed locally even
        // if D1 is temporarily unavailable or still serving an older setting.
      }
      setMessage(
        result.settingsCleaned === false
          ? "تم حذف الشعار من R2، لكن تعذر تنظيف مرجعه في D1. أعد المحاولة لاحقًا."
          : "تم حذف الشعار نهائيًا من R2 وتحديث الواجهة.",
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "تعذر إزالة الشعار");
    } finally {
      setSaving(false);
    }
  }

  function beginSpecialtyDrag(event: PointerEvent<HTMLDivElement>, index: number) {
    if (event.pointerType === "touch") return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest("button, input, textarea, select, a, [contenteditable='true']")
    ) return;
    if (
      saving ||
      !hydrated ||
      event.button !== 0 ||
      dragPointerIdRef.current !== null ||
      pendingDragRef.current !== null
    ) return;

    event.preventDefault();
    clearPendingSpecialtyDrag();
    const pointerId = event.pointerId;
    const card = event.currentTarget;
    pendingDragRef.current = {
      pointerId,
      index,
      startX: event.clientX,
      startY: event.clientY,
    };
    card.setPointerCapture(pointerId);

    // Activate only after a stationary, deliberate half-second press.
    dragHoldTimerRef.current = setTimeout(() => {
      const pending = pendingDragRef.current;
      if (!pending || pending.pointerId !== pointerId) return;
      pendingDragRef.current = null;
      dragHoldTimerRef.current = null;
      dragPointerIdRef.current = pointerId;
      dragIndexRef.current = index;
      dragItemsRef.current = [...items];
      dragOriginalItemsRef.current = [...items];
      setDraggingIndex(index);
      showDragNotice("وضع ترتيب الاختصاصات مفعّل — حرّك البطاقة إلى مكانها ثم أفلت للحفظ.", 0);
    }, 500);
  }

  function findSpecialtyScrollContainer() {
    const list = document.querySelector<HTMLElement>("[data-specialty-list]");
    let ancestor = list?.parentElement ?? null;
    while (ancestor && ancestor !== document.body && ancestor !== document.documentElement) {
      const overflowY = window.getComputedStyle(ancestor).overflowY;
      if (
        /(auto|scroll|overlay)/.test(overflowY) &&
        ancestor.scrollHeight > ancestor.clientHeight + 2
      ) return ancestor;
      ancestor = ancestor.parentElement;
    }
    return null;
  }

  function autoScrollDuringDrag(clientY: number) {
    const edgeSize = 88;
    const maxSpeed = 18;
    const scrollContainer = specialtyScrollContainerRef.current;
    const bounds = scrollContainer?.getBoundingClientRect();
    const visibleTop = Math.max(0, bounds?.top ?? 0);
    const visibleBottom = Math.min(window.innerHeight, bounds?.bottom ?? window.innerHeight);
    let delta = 0;
    if (clientY < visibleTop + edgeSize) {
      const distance = visibleTop + edgeSize - clientY;
      delta = -Math.min(maxSpeed, Math.max(2, Math.ceil(distance / 5)));
    } else if (clientY > visibleBottom - edgeSize) {
      const distance = clientY - (visibleBottom - edgeSize);
      delta = Math.min(maxSpeed, Math.max(2, Math.ceil(distance / 5)));
    }
    if (delta === 0) return false;

    const before = scrollContainer ? scrollContainer.scrollTop : window.scrollY;
    if (scrollContainer) scrollContainer.scrollBy({ top: delta, behavior: "auto" });
    else window.scrollBy({ top: delta, behavior: "auto" });
    const after = scrollContainer ? scrollContainer.scrollTop : window.scrollY;
    return Math.abs(after - before) > 0;
  }

  function continueTouchAutoScroll(touchId: number) {
    if (autoScrollFrameRef.current !== null) return;
    const tick = () => {
      const position = touchPositionRef.current;
      if (dragPointerIdRef.current !== touchId || !position) {
        autoScrollFrameRef.current = null;
        return;
      }
      const scrolled = autoScrollDuringDrag(position.y);
      reorderSpecialtyAtPoint(position.x, position.y);
      autoScrollFrameRef.current = scrolled ? requestAnimationFrame(tick) : null;
    };
    autoScrollFrameRef.current = requestAnimationFrame(tick);
  }

  function animateSpecialtyReorder(fromIndex: number, toIndex: number) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const list = document.querySelector<HTMLElement>("[data-specialty-list]");
    if (!list) return;
    const lowerIndex = Math.min(fromIndex, toIndex);
    const upperIndex = Math.max(fromIndex, toIndex);
    const cards = Array.from(list.querySelectorAll<HTMLElement>("[data-specialty-index]"))
      .filter((card) => {
        const index = Number(card.dataset.specialtyIndex);
        return index >= lowerIndex && index <= upperIndex;
      });
    const first = new Map<HTMLElement, DOMRect>();
    cards.forEach((card) => first.set(card, card.getBoundingClientRect()));

    requestAnimationFrame(() => {
      cards.forEach((card) => {
        const before = first.get(card);
        if (!before) return;
        const after = card.getBoundingClientRect();
        const deltaY = before.top - after.top;
        if (Math.abs(deltaY) < 1 || after.bottom < -120 || after.top > window.innerHeight + 120) return;
        card.getAnimations().forEach((animation) => animation.cancel());
        card.animate(
          [{ transform: `translate3d(0, ${deltaY}px, 0)` }, { transform: "translate3d(0, 0, 0)" }],
          { duration: 150, easing: "cubic-bezier(0.2, 0, 0, 1)" },
        );
      });
    });
  }

  function reorderSpecialtyAtPoint(clientX: number, clientY: number) {
    const currentIndex = dragIndexRef.current;
    if (currentIndex === null) return;
    const target = document.elementFromPoint(clientX, clientY)
      ?.closest<HTMLElement>("[data-specialty-index]");
    if (!target) return;
    const targetIndex = Number(target.dataset.specialtyIndex);
    if (
      !Number.isInteger(targetIndex) ||
      targetIndex < 0 ||
      targetIndex >= dragItemsRef.current.length
    ) return;
    const bounds = target.getBoundingClientRect();
    const insertAfter = clientY >= bounds.top + bounds.height / 2;
    let insertionIndex = targetIndex + (insertAfter ? 1 : 0);
    if (insertionIndex > currentIndex) insertionIndex -= 1;
    insertionIndex = Math.max(0, Math.min(insertionIndex, dragItemsRef.current.length - 1));
    if (insertionIndex === currentIndex) return;
    const next = [...dragItemsRef.current];
    const [moved] = next.splice(currentIndex, 1);
    next.splice(insertionIndex, 0, moved);
    animateSpecialtyReorder(currentIndex, insertionIndex);
    dragItemsRef.current = next;
    dragIndexRef.current = insertionIndex;
    setItems(next);
    setDraggingIndex(insertionIndex);
  }

  function beginSpecialtyTouch(event: ReactTouchEvent<HTMLDivElement>, index: number) {
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest("button, input, textarea, select, a, [contenteditable='true']")
    ) return;
    if (event.touches.length !== 1 || saving || !hydrated || dragPointerIdRef.current !== null || pendingDragRef.current !== null) return;
    const touch = event.touches[0];
    const touchId = touch.identifier;
    pendingDragRef.current = { pointerId: touchId, index, startX: touch.clientX, startY: touch.clientY };
    dragHoldTimerRef.current = setTimeout(() => {
      const pending = pendingDragRef.current;
      if (!pending || pending.pointerId !== touchId) return;
      pendingDragRef.current = null;
      dragHoldTimerRef.current = null;
      dragPointerIdRef.current = touchId;
      dragIndexRef.current = index;
      dragItemsRef.current = [...items];
      dragOriginalItemsRef.current = [...items];
      setDraggingIndex(index);
      showDragNotice("وضع ترتيب الاختصاصات مفعّل — حرّك البطاقة إلى مكانها ثم أفلت للحفظ.", 0);

      const onTouchMove = (touchEvent: TouchEvent) => {
        const activeTouch = Array.from(touchEvent.touches).find((item) => item.identifier === touchId);
        if (!activeTouch || dragPointerIdRef.current !== touchId) return;
        if (touchEvent.cancelable) touchEvent.preventDefault();
        touchPositionRef.current = { x: activeTouch.clientX, y: activeTouch.clientY };
        continueTouchAutoScroll(touchId);
      }
      const onTouchEnd = (touchEvent: TouchEvent) => {
        const ended = Array.from(touchEvent.changedTouches).some((item) => item.identifier === touchId);
        if (!ended) return;
        cleanupTouchListeners();
        void finishSpecialtyDrag();
      };
      const onTouchCancel = (touchEvent: TouchEvent) => {
        const cancelled = Array.from(touchEvent.changedTouches).some((item) => item.identifier === touchId);
        if (!cancelled) return;
        cleanupTouchListeners();
        cancelSpecialtyDrag();
      };
      const cleanupTouchListeners = () => {
        if (autoScrollFrameRef.current !== null) cancelAnimationFrame(autoScrollFrameRef.current);
        autoScrollFrameRef.current = null;
        touchPositionRef.current = null;
        specialtyScrollContainerRef.current = null;
        document.removeEventListener("touchmove", onTouchMove);
        document.removeEventListener("touchend", onTouchEnd);
        document.removeEventListener("touchcancel", onTouchCancel);
        if (touchDragCleanupRef.current === cleanupTouchListeners) touchDragCleanupRef.current = null;
      };
      touchDragCleanupRef.current?.();
      specialtyScrollContainerRef.current = findSpecialtyScrollContainer();
      touchDragCleanupRef.current = cleanupTouchListeners;
      document.addEventListener("touchmove", onTouchMove, { passive: false });
      document.addEventListener("touchend", onTouchEnd);
      document.addEventListener("touchcancel", onTouchCancel);
    }, 500);
  }

  function trackPendingSpecialtyTouch(event: ReactTouchEvent<HTMLDivElement>) {
    const pending = pendingDragRef.current;
    if (!pending) return;
    const touch = Array.from(event.touches).find((item) => item.identifier === pending.pointerId);
    if (!touch) return;
    touchPositionRef.current = { x: touch.clientX, y: touch.clientY };
    if (Math.hypot(touch.clientX - pending.startX, touch.clientY - pending.startY) > 10) {
      clearPendingSpecialtyDrag();
    }
  }

  function endPendingSpecialtyTouch(event: ReactTouchEvent<HTMLDivElement>) {
    const pending = pendingDragRef.current;
    if (!pending) return;
    const ended = Array.from(event.changedTouches).some((item) => item.identifier === pending.pointerId);
    if (ended) clearPendingSpecialtyDrag();
  }

  function moveSpecialtyDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "touch") return;
    const pending = pendingDragRef.current;
    if (pending?.pointerId === event.pointerId) {
      const distance = Math.hypot(event.clientX - pending.startX, event.clientY - pending.startY);
      if (distance > 8) clearPendingSpecialtyDrag();
      return;
    }
    if (dragPointerIdRef.current !== event.pointerId) return;
    autoScrollDuringDrag(event.clientY);
    reorderSpecialtyAtPoint(event.clientX, event.clientY);
  }

  async function finishSpecialtyDrag(event?: PointerEvent<HTMLDivElement>) {
    if (event?.pointerType === "touch") return;
    const pending = pendingDragRef.current;
    if (event && pending?.pointerId === event.pointerId) {
      clearPendingSpecialtyDrag();
      return;
    }
    if (event && dragPointerIdRef.current !== event.pointerId) return;
    if (dragIndexRef.current === null) return;

    const next = [...dragItemsRef.current];
    const changed = next.some(
      (item, index) => item !== dragOriginalItemsRef.current[index],
    );
    dragIndexRef.current = null;
    dragPointerIdRef.current = null;
    setDraggingIndex(null);
    if (!changed) {
      showDragNotice("لم يتغير ترتيب الاختصاصات.");
      return;
    }

    showDragNotice("جارٍ تثبيت ترتيب الاختصاصات…", 0);
    const saved = await persist({ specialties: next });
    if (!saved) setItems([...dragOriginalItemsRef.current]);
    showDragNotice(
      saved
        ? "تم تثبيت ترتيب الاختصاصات بنجاح."
        : "تعذر حفظ الترتيب؛ أُعيدت القائمة إلى ترتيبها السابق.",
    );
  }

  function cancelSpecialtyDrag(event?: PointerEvent<HTMLDivElement>) {
    if (event?.pointerType === "touch") return;
    touchDragCleanupRef.current?.();
    const pending = pendingDragRef.current;
    if (event && pending?.pointerId === event.pointerId) {
      clearPendingSpecialtyDrag();
      return;
    }
    if (event && dragPointerIdRef.current !== event.pointerId) return;
    if (dragIndexRef.current === null) return;
    setItems([...dragOriginalItemsRef.current]);
    dragIndexRef.current = null;
    dragPointerIdRef.current = null;
    setDraggingIndex(null);
    showDragNotice("أُلغي تحريك الاختصاص، ولم يتغير الترتيب.");
  }

  function handleSpecialtyDragKeyDown(event: KeyboardEvent<HTMLDivElement>, index: number) {
    if (saving || !hydrated || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const targetIndex = index + (event.key === "ArrowUp" ? -1 : 1);
    if (targetIndex < 0 || targetIndex >= items.length) return;
    const next = [...items];
    [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
    setItems(next);
    void persist({ specialties: next });
  }

  const add = () => {
    const v = value.normalize("NFC").trim().replace(/\s+/g, " ");
    if (!v || saving || !hydrated) return;
    const key = normalizeSpecialtyName(v);
    if (items.some((item) => normalizeSpecialtyName(item) === key)) {
      setMessage("هذا الاختصاص موجود بالفعل. لا يمكن إضافة الاسم نفسه مرتين.");
      return;
    }
    void persist({ specialties: [...items, v] }).then((saved) => {
      if (saved) setValue("");
    });
  };

  const beginSpecialtyEdit = (index: number) => {
    if (saving || !hydrated) return;
    setEditingIndex(index);
    setEditingValue(items[index] || "");
  };

  const saveSpecialtyEdit = async (index: number) => {
    const nextName = editingValue.normalize("NFC").trim().replace(/\s+/g, " ");
    const previousName = items[index];
    if (!nextName) {
      setMessage("اكتب اسم الاختصاص قبل الحفظ.");
      return;
    }
    const normalizedName = normalizeSpecialtyName(nextName);
    const alreadyExists = items.some(
      (item, itemIndex) =>
        itemIndex !== index &&
        normalizeSpecialtyName(item) === normalizedName,
    );
    if (alreadyExists) {
      setMessage("هذا الاختصاص موجود بالفعل.");
      return;
    }
    if (normalizeSpecialtyName(previousName) === normalizedName) {
      setEditingIndex(null);
      setEditingValue("");
      return;
    }

    setSaving(true);
    setMessage(null);
    const next = [...items];
    next[index] = nextName;
    try {
      const result = await renameBackendSpecialty(previousName, nextName);
      setItems(next);
      applyRemoteSettings({ ...getSettings(), specialties: next });
      setEditingIndex(null);
      setEditingValue("");
      setMessage(
        `تم تغيير اسم الاختصاص وتحديث بيانات ${result.updatedEmployees} موظفًا مرتبطًا.`,
      );
      try {
        const remote = await getBackendSettings();
        applyRemoteSettings(remote);
        setItems(clean(remote.specialties || next));
      } catch {
        // The atomic rename already succeeded on the server; retain the updated UI.
      }
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "تعذر تغيير اسم الاختصاص للموظفين المرتبطين.",
      );
    } finally {
      setSaving(false);
    }
  };

  const displayedLogo = brandLogo;

  return (
    <>
    <details
      className="hud-card group overflow-hidden border-primary/20 bg-gradient-to-br from-card via-card to-primary/5 shadow-lg shadow-primary/5"
      open
    >
      <summary className="list-none cursor-pointer select-none border-b border-border/60 bg-primary/[0.04] px-5 py-4 sm:px-7">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm">
              <Building2 className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-bold text-primary mono">
                  IDENTITY · الهوية
                </span>
                <span className="rounded-full border border-primary/20 bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
                  D1 + R2
                </span>
              </div>
              <h2 className="mt-0.5 text-base font-black tracking-tight">
                هوية الشركة والجهة
              </h2>
              <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                اسم وشعار الجهة والتخصصات المستخدمة عبر نظام حاضر.
              </p>
            </div>
          </div>
          <ChevronDown
            className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </div>
      </summary>
      <div className="border-t-0 p-5 sm:p-7">
        <section className="overflow-hidden rounded-2xl border border-border/70 bg-background/35 p-4 shadow-sm sm:p-5" aria-label="هوية الشركة">
          <div className="flex flex-col items-center text-center">
            <div className="grid h-28 w-28 place-items-center overflow-hidden rounded-2xl border border-primary/15 bg-gradient-to-br from-primary/10 via-background to-background shadow-inner sm:h-32 sm:w-32">
              {displayedLogo ? (
                <img
                  src={displayedLogo}
                  alt={brandName.trim() || "شعار الشركة"}
                  className="h-full w-full object-contain p-3"
                />
              ) : (
                <ImagePlus
                  className="h-9 w-9 text-muted-foreground/40"
                  aria-hidden="true"
                />
              )}
            </div>
            <div className="mt-3 text-sm font-black">شعار الشركة</div>
            <div className="mt-3 flex items-center justify-center gap-2">
              <label
                className={`grid h-10 w-10 cursor-pointer place-items-center rounded-xl border border-border bg-background text-primary shadow-sm transition hover:border-primary/40 hover:bg-primary/10 ${saving || !hydrated ? "pointer-events-none opacity-50" : ""}`}
                title="تعديل الشعار"
                aria-label="تعديل الشعار"
              >
                <Pencil className="h-4 w-4" />
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  disabled={saving || !hydrated}
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0];
                    e.currentTarget.value = "";
                    void handleLogo(f);
                  }}
                />
              </label>
              <button
                type="button"
                disabled={saving || !hydrated || !brandLogo}
                onClick={() => void removeLogo()}
                className="grid h-10 w-10 place-items-center rounded-xl border border-border bg-background text-destructive shadow-sm transition hover:border-destructive/40 hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-40"
                title="حذف الشعار"
                aria-label="حذف الشعار"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-5 h-px w-full bg-border/70" />
            <label className="mt-4 block w-full text-right text-xs font-bold text-muted-foreground">
              اسم الشركة / الجهة
              <div className="relative mt-2">
                <input
                  type="text"
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void persist({ brandName: brandName.trim() });
                    }
                  }}
                  maxLength={120}
                  className="input h-12 w-full rounded-xl pl-12"
                  placeholder="مثال: شركة أو مؤسسة"
                />
                <button
                  type="button"
                  disabled={saving || !hydrated || !brandName.trim()}
                  onClick={() => void persist({ brandName: brandName.trim() })}
                  className="absolute left-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-primary transition hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-40"
                  title="حفظ اسم الشركة"
                  aria-label="حفظ اسم الشركة"
                >
                  <Check className="h-4 w-4" />
                </button>
              </div>
            </label>
            {saving && (
              <div className="mt-2 text-[11px] text-primary">جارٍ الحفظ…</div>
            )}
          </div>
        </section>
        <div className="mt-5 border-t border-border/60 pt-5">
          <div className="flex w-full min-w-0 items-center gap-3">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary">
              <BriefcaseBusiness className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-black">تخصصات العمل</h3>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                تُستخدم عند إضافة الموظفين وفي التقارير. اضغط مطولًا على بطاقة الاختصاص نصف ثانية، ثم حرّك البطاقة وأفلتها لتثبيت ترتيبها.
              </p>
            </div>
          </div>
          <div className="mt-4 w-full min-w-0">
              <div className="flex w-full min-w-0 gap-2">
                <input
                  type="text"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      add();
                    }
                  }}
                  placeholder="إضافة تخصص جديد"
                  className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"
                />
                <button
                  type="button"
                  disabled={
                    saving ||
                    !hydrated ||
                    !value.trim() ||
                    items.includes(value.trim())
                  }
                  onClick={add}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-black text-primary-foreground disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  إضافة
                </button>
              </div>
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-primary/20 bg-primary/[0.06] px-3 py-3 text-xs leading-6 text-foreground" role="note">
                <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/15 text-primary" aria-label="إرشادات الاستخدام" title="إرشادات الاستخدام">
                  <CircleHelp className="h-4 w-4" aria-hidden="true" />
                </span>
                <span>اضغط مطولًا، اسحب، ثم أفلت لتثبيت الترتيب.</span>
              </div>
              <div className="mt-3 grid w-full min-w-0 gap-2.5" data-specialty-list aria-label="ترتيب تخصصات العمل">
                {items.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                    لا توجد تخصصات مضافة بعد.
                  </div>
                ) : (
                  items.map((item, index) => (
                    <div
                      key={item}
                      data-specialty-index={index}
                      role="group"
                      tabIndex={saving || !hydrated ? -1 : 0}
                      aria-label={`الاختصاص ${item}. اضغط مطولًا نصف ثانية لإعادة الترتيب. استخدم مفتاحي السهم للأعلى والأسفل عند التركيز.`}
                      aria-roledescription="عنصر قابل لإعادة الترتيب"
                      aria-keyshortcuts="ArrowUp ArrowDown"
                      className={`flex w-full min-w-0 select-none items-center gap-2 rounded-xl border border-transparent bg-background/50 px-2.5 py-2 transition-[background-color,border-color,box-shadow] duration-150 ease-out sm:gap-3 sm:px-3 sm:cursor-grab ${draggingIndex === index ? "z-10 border-primary bg-primary/15 shadow-lg ring-1 ring-primary/20 sm:cursor-grabbing" : "hover:border-border/70 hover:bg-background"}`}
                      onPointerDown={(event) => beginSpecialtyDrag(event, index)}
                      onPointerMove={moveSpecialtyDrag}
                      onPointerUp={(event) => void finishSpecialtyDrag(event)}
                      onPointerCancel={(event) => cancelSpecialtyDrag(event)}
                      onLostPointerCapture={(event) => cancelSpecialtyDrag(event)}
                      onTouchStart={(event) => beginSpecialtyTouch(event, index)}
                      onTouchMove={trackPendingSpecialtyTouch}
                      onTouchEnd={endPendingSpecialtyTouch}
                      onTouchCancel={endPendingSpecialtyTouch}
                      onContextMenu={(event) => {
                        if (dragPointerIdRef.current !== null) event.preventDefault();
                      }}
                      style={{ touchAction: "pan-y pinch-zoom", WebkitTouchCallout: "none" }}
                      onKeyDown={(event) => {
                        if (event.target !== event.currentTarget) return;
                        if (event.key === "Escape") cancelSpecialtyDrag();
                        else handleSpecialtyDragKeyDown(event, index);
                      }}
                      title="اضغط مطولًا نصف ثانية على البطاقة ثم حرّكها لإعادة الترتيب"
                    >
                      {editingIndex === index ? (
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          <input
                            autoFocus
                            type="text"
                            value={editingValue}
                            maxLength={100}
                            disabled={saving}
                            onChange={(event) =>
                              setEditingValue(event.target.value)
                            }
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                void saveSpecialtyEdit(index);
                              } else if (event.key === "Escape") {
                                setEditingIndex(null);
                                setEditingValue("");
                              }
                            }}
                            aria-label={`تعديل اسم الاختصاص ${item}`}
                            className="h-10 min-w-0 flex-1 rounded-lg border border-primary/50 bg-background px-2 text-sm font-semibold outline-none focus:ring-2 focus:ring-primary/20"
                          />
                          <button
                            type="button"
                            disabled={saving || !editingValue.trim()}
                            onClick={() => void saveSpecialtyEdit(index)}
                            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground disabled:opacity-40"
                            aria-label="حفظ اسم الاختصاص"
                            title="حفظ"
                          >
                            <Check className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                              setEditingIndex(null);
                              setEditingValue("");
                            }}
                            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border bg-background text-muted-foreground"
                            aria-label="إلغاء تعديل الاختصاص"
                            title="إلغاء"
                          >
                            <span aria-hidden="true" className="text-lg leading-none">
                              ×
                            </span>
                          </button>
                        </div>
                      ) : (
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span className="shrink-0 text-xs font-semibold tabular-nums text-muted-foreground">{index + 1}.</span>
                          <span className="min-w-0 flex-1 truncate whitespace-nowrap text-sm font-bold leading-6" title={item} dir="auto">{item}</span>
                          <button
                            type="button"
                            disabled={saving || !hydrated}
                            onClick={() => beginSpecialtyEdit(index)}
                            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border bg-background text-primary transition-colors hover:bg-primary/10 disabled:opacity-40"
                            aria-label={`تعديل تخصص ${item}`}
                            title="تعديل الاسم"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={saving || !hydrated}
                        onClick={() => void removeSpecialty(item)}
                        className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border bg-background text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-30"
                        aria-label={`حذف تخصص ${item}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
          </div>
        </div>
      </div>
      {message && (
        <div className="border-t border-border/60 bg-background/40 px-5 py-3 text-[11px] font-semibold text-muted-foreground sm:px-7">
          {message}
        </div>
      )}
    </details>
    {dragNotice && createPortal(
      <div
        className="pointer-events-none fixed inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))] z-[2147483000] flex justify-center px-4"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <div className="max-w-[min(94vw,38rem)] rounded-2xl border border-primary-foreground/20 bg-primary px-5 py-3 text-center text-sm font-extrabold leading-6 text-primary-foreground shadow-2xl shadow-black/30 backdrop-blur-md">
          {dragNotice}
        </div>
      </div>,
      document.body,
    )}
    </>
  );
}
