/*
 * Runs before the page paints so the saved theme never flashes.
 * Kept as a classic (non-module) script for that reason.
 */
(function () {
  try {
    var pref = localStorage.getItem('campusdesk:theme');
    var systemDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var theme = pref === 'light' || pref === 'dark' ? pref : systemDark ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.themePreference = pref || 'system';
  } catch (err) {
    document.documentElement.dataset.theme = 'light';
  }
})();
