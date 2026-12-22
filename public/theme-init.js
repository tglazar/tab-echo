try {
  const saved = localStorage.getItem('tabecho_color_scheme');
  if (saved === 'light' || saved === 'dark') {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute('content', saved);
  }
  if (localStorage.getItem('tabecho_density') === 'compact') {
    document.documentElement.classList.add('density-compact');
  }
  const savedLang = localStorage.getItem('tabecho_language');
  if (savedLang === 'en' || savedLang === 'pl') {
    document.documentElement.lang = savedLang;
  } else {
    const navLang = typeof navigator !== 'undefined' ? navigator.language || '' : '';
    document.documentElement.lang = /^pl([-_]|$)/i.test(navLang) ? 'pl' : 'en';
  }
} catch {
  // Ignore storage errors when site data is restricted
}
