// Aplica el tema guardado (claro / oscuro / automático) antes de pintar el panel.
(() => {
  const mq = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    const mode = localStorage.getItem('theme') || 'light';
    document.documentElement.classList.toggle('dark', mode === 'dark' || (mode === 'auto' && mq.matches));
  };
  apply();
  mq.addEventListener('change', apply);
  window.applyTheme = apply;
})();
