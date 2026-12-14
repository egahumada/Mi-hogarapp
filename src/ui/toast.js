let toastTimer = null;

export function showToast(message, { variant = 'default', duration = 2600 } = {}) {
  const root = document.getElementById('toast-root');
  if (!root) return;

  root.innerHTML = '';
  const el = document.createElement('div');
  el.className = `toast ${variant === 'error' ? 'is-error' : ''}`;
  el.setAttribute('role', 'status');
  el.textContent = message;
  root.appendChild(el);

  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.remove();
  }, duration);
}
