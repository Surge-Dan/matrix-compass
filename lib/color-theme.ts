export type ColorTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "daniel-creator-base:theme:v1";
export const THEME_CHANGE_EVENT = "creator-base:theme-change";

// Runs before the first paint; only these two validated values can reach the DOM.
export const THEME_INITIALIZATION_SCRIPT = `(function(){
  var preference = "system";
  try {
    var saved = window.localStorage.getItem("${THEME_STORAGE_KEY}");
    if (saved === "light" || saved === "dark") preference = saved;
  } catch (_) {}
  var root = document.documentElement;
  root.dataset.themePreference = preference;
  root.dataset.theme = preference === "system"
    ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
    : preference;
})();`;
