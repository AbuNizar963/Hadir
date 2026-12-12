export type HadirThemePreference = "light" | "dark" | "system";

const THEME_KEY = "hadir.theme";
const THEME_COLOR = {
  dark: "#0b0f14",
  light: "#f9fafb",
} as const;

function readPreference(): HadirThemePreference {
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    return saved === "light" || saved === "dark" || saved === "system"
      ? saved
      : "system";
  } catch {
    return "system";
  }
}

export function isDarkTheme(preference: HadirThemePreference): boolean {
  if (preference === "dark") return true;
  if (preference === "light") return false;

  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function applyTheme(preference: HadirThemePreference): void {
  if (typeof document === "undefined" || typeof window === "undefined") return;

  const dark = isDarkTheme(preference);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.style.colorScheme = dark ? "dark" : "light";
  root.dataset.themePreference = preference;

  document
    .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? THEME_COLOR.dark : THEME_COLOR.light);
}

/**
 * Initializes the appearance before React renders, including routes that do
 * not use the manager or employee navigation shells.
 */
export function initializeTheme(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  let preference = readPreference();
  applyTheme(preference);

  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onSystemThemeChange = () => {
    if (preference === "system") applyTheme("system");
  };
  media.addEventListener?.("change", onSystemThemeChange);

  // Keep open tabs in sync when the user changes the theme in another tab.
  window.addEventListener("storage", (event) => {
    if (event.key !== THEME_KEY) return;
    preference = readPreference();
    applyTheme(preference);
  });
}
