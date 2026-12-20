"use client";

import { useSyncExternalStore } from "react";
import { THEME_CHANGE_EVENT, THEME_STORAGE_KEY, type ColorTheme } from "../../lib/color-theme";

function currentTheme(): ColorTheme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function subscribeToTheme(notify: () => void) {
  const root = document.documentElement;
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const applyPreference = (saved: string | null) => {
    const preference = saved === "dark" || saved === "light" ? saved : "system";
    root.dataset.themePreference = preference;
    root.dataset.theme = preference === "system" ? (system.matches ? "dark" : "light") : preference;
    notify();
  };
  const onSystemChange = () => {
    if (root.dataset.themePreference === "system") applyPreference(null);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) applyPreference(event.newValue);
  };
  if (!root.dataset.theme) {
    let saved: string | null = null;
    try { saved = window.localStorage.getItem(THEME_STORAGE_KEY); } catch { /* Current-page switching still works without storage. */ }
    applyPreference(saved);
  }
  system.addEventListener("change", onSystemChange);
  window.addEventListener("storage", onStorage);
  window.addEventListener(THEME_CHANGE_EVENT, notify);
  return () => {
    system.removeEventListener("change", onSystemChange);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(THEME_CHANGE_EVENT, notify);
  };
}

function toggleTheme() {
  const next: ColorTheme = currentTheme() === "dark" ? "light" : "dark";
  const root = document.documentElement;
  root.dataset.theme = next;
  root.dataset.themePreference = next;
  try { window.localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* Keep the selection for this page when storage is unavailable. */ }
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
}

const serverTheme = (): ColorTheme => "light";

export function useColorTheme() {
  const theme = useSyncExternalStore(subscribeToTheme, currentTheme, serverTheme);
  return { theme, toggleTheme };
}

export function ThemeToggle({ theme, onToggle, className = "" }: {
  theme: ColorTheme;
  onToggle(): void;
  className?: string;
}) {
  const isDark = theme === "dark";
  const label = isDark ? "切换浅色模式" : "切换深色模式";
  return (
    <button type="button" className={`theme-toggle ${className}`.trim()} aria-label={label} aria-pressed={isDark} title={label} onClick={onToggle}>
      <svg className="theme-toggle-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {isDark ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42m0-14.14-1.42 1.42m-11.3 11.3-1.42 1.42" /></> : <path d="M20.9 13.1A9 9 0 0 1 10.9 3.1a9 9 0 1 0 10 10Z" />}
      </svg>
      <span className="theme-toggle-label">{isDark ? "浅色模式" : "深色模式"}</span>
    </button>
  );
}
