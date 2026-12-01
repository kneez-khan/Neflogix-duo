export const THEME_KEY = "mx_theme";

/** Inline, render-blocking script for <head>: sets html[data-theme] before first paint (no flash). */
export const THEME_BOOT = `(function(){try{var p=localStorage.getItem("${THEME_KEY}")||"system";var d=p==="dark"||(p==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.theme=d?"dark":"light";}catch(e){document.documentElement.dataset.theme="light";}})();`;
