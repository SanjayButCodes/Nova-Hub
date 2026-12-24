// Runs before first paint so a dark theme never flashes light. Keep the key in sync with src/utils/theme.ts.
(function () {
  try {
    var pref = window.localStorage.getItem('nova_hub_theme_v1');
    var dark =
      pref === 'dark' ||
      ((pref === null || pref === 'auto') && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (dark) {
      var root = document.documentElement;
      root.classList.add('dark');
      root.style.colorScheme = 'dark';
    }
  } catch (e) {
    /* storage blocked: the app applies the theme after load */
  }
})();
