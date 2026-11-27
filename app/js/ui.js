// ui.js — small shared helpers for the screens: escaping, dates, a toast,
// and the one place a figure turns into the words a person reads.

export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const dayLabel = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return DAYS[date.getDay()].slice(0, 3) + ' ' + d + ' ' + MONTHS_SHORT[m - 1];
};

export const daysInMonth = (key) => {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m, 0).getDate();
};

export const daysLeft = (key) => {
  const now = new Date();
  const [y, m] = key.split('-').map(Number);
  if (now.getFullYear() !== y || now.getMonth() + 1 !== m) return daysInMonth(key);
  return Math.max(0, daysInMonth(key) - now.getDate());
};

let toastTimer = null;
export const toast = (message) => {
  const node = document.getElementById('toast');
  if (!node) return;
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), 2600);
};

export const on = (root, selector, event, handler) => {
  root.addEventListener(event, (e) => {
    const target = e.target.closest(selector);
    if (target && root.contains(target)) handler(e, target);
  });
};

export const sampleBanner = (state) => state.sample
  ? `<p class="callout"><span class="sample-tag">Sample household</span> These figures are invented so the ledger has something to read. Change anything you like, or clear it all from <a href="#/data">Your data</a> and start from your own month.</p>`
  : '';
