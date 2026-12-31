// Loaded before the styles so the page never flashes the wrong theme.
try {
  const theme = localStorage.getItem('ene.tema');
  if (theme === 'claro' || theme === 'oscuro') document.documentElement.dataset.theme = theme;
} catch {
  // Storage is blocked: follow the system.
}
