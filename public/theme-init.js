try {
  const saved = localStorage.getItem('tabecho_color_scheme');
  if (saved === 'light' || saved === 'dark') {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute('content', saved);
  }
  if (localStorage.getItem('tabecho_density') === 'compact') {
    document.documentElement.classList.add('density-compact');
  }
} catch {
  // Ignore storage errors when site data is restricted
}
