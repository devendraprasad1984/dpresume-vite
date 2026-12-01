"use client";
import {useCallback, useSyncExternalStore} from "react";

const STORAGE_KEY = "dp-theme";
const LIGHT = "light";
const DARK = "dark";
const DARK_QUERY = "(prefers-color-scheme: dark)";

const listeners = new Set();

const readStoredTheme = () => {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === LIGHT || stored === DARK ? stored : null;
  } catch {
    // Private browsing or disabled storage: fall back to the media query.
    return null;
  }
};

const systemTheme = () => (window.matchMedia?.(DARK_QUERY).matches ? DARK : LIGHT);

const getSnapshot = () => readStoredTheme() ?? systemTheme();
// Static HTML is rendered without a window; the inline script in app/layout.jsx
// sets data-theme before paint so there is no flash.
const getServerSnapshot = () => LIGHT;

const subscribe = (listener) => {
  listeners.add(listener);
  const query = window.matchMedia?.(DARK_QUERY);
  // Follow the OS only while the user has not made an explicit choice.
  const onSystemChange = () => {
    if (!readStoredTheme()) document.documentElement.setAttribute("data-theme", systemTheme());
    listener();
  };
  query?.addEventListener("change", onSystemChange);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    query?.removeEventListener("change", onSystemChange);
    window.removeEventListener("storage", listener);
  };
};

const applyTheme = (theme) => {
  document.documentElement.setAttribute("data-theme", theme);
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Persisting is best-effort only.
  }
  listeners.forEach((listener) => listener());
};

const useTheme = () => {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const toggleTheme = useCallback(() => {
    applyTheme(getSnapshot() === DARK ? LIGHT : DARK);
  }, []);

  return {theme, isDark: theme === DARK, toggleTheme};
};

export default useTheme;
