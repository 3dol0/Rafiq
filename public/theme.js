(() => {
  const root = document.documentElement;
  const themeColor = document.querySelector('meta[name="theme-color"]');
  const storageKey = 'rafeeq.theme';

  function applyTheme(theme) {
    root.dataset.theme = theme;
    themeColor.content = theme === 'dark' ? '#101713' : '#f6f5ef';
  }

  let theme = 'light';
  try {
    if (localStorage.getItem(storageKey) === 'dark') theme = 'dark';
  } catch {
    // The theme can still change for this page when browser storage is disabled.
  }
  applyTheme(theme);

  document.addEventListener(
    'DOMContentLoaded',
    () => {
      const toggle = document.getElementById('theme-toggle');
      const icon = toggle.querySelector('use');
      function updateButton() {
        const dark = theme === 'dark';
        toggle.setAttribute('aria-pressed', String(dark));
        toggle.title = dark ? 'فعّل الوضع النهاري' : 'فعّل الوضع الليلي';
        icon.setAttribute('href', dark ? '#icon-sun' : '#icon-moon');
      }
      updateButton();
      toggle.addEventListener('click', () => {
        theme = theme === 'dark' ? 'light' : 'dark';
        applyTheme(theme);
        updateButton();
        try {
          localStorage.setItem(storageKey, theme);
        } catch {
          // The current choice still applies to this page.
        }
      });
    },
    { once: true },
  );
})();
