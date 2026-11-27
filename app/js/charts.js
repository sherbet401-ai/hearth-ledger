// charts.js — every chart in Hearth Ledger is drawn here as plain SVG.
// No chart library, no canvas, no remote asset: the shapes are arithmetic.

import { money, pct } from './store.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const niceMax = (value) => {
  if (value <= 0) return 100;
  const pow = Math.pow(10, Math.floor(Math.log10(value)));
  const scaled = value / pow;
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10;
  return step * pow;
};

/** Horizontal bars: where the month's money went, category by category. */
export const barChart = ({ rows, width = 520, rowHeight = 28, labelWidth = 132, currency = 'USD' }) => {
  const data = rows.slice(0, 8);
  if (!data.length) {
    return '<p class="empty">No spending recorded for this month yet. Add an expense and the chart fills in.</p>';
  }
  const height = data.length * rowHeight + 26;
  const plotWidth = width - labelWidth - 76;
  const max = niceMax(Math.max(...data.map((r) => r.amount)));
  const bars = data.map((r, i) => {
    const y = i * rowHeight + 10;
    const w = Math.max(2, Math.round((r.amount / max) * plotWidth));
    const color = (r.category && r.category.color) || '#b0512f';
    return `<g>
      <text x="0" y="${y + 13}" class="label">${esc(r.category ? r.category.name : 'Uncategorised')}</text>
      <rect x="${labelWidth}" y="${y + 3}" width="${plotWidth}" height="13" rx="3" fill="#e8dfcc"></rect>
      <rect x="${labelWidth}" y="${y + 3}" width="${w}" height="13" rx="3" fill="${color}">
        <title>${esc(r.category ? r.category.name : '')}: ${esc(money(r.amount, currency))}</title>
      </rect>
      <text x="${width - 4}" y="${y + 13}" text-anchor="end" class="value">${esc(money(r.amount, currency))}</text>
    </g>`;
  }).join('');
  return `<svg class="chart" data-testid="chart-spending" data-chart="spending" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="spend-title spend-desc" preserveAspectRatio="xMidYMin meet">
    <title id="spend-title">Spending by category this month</title>
    <desc id="spend-desc">A bar for each category, longest first. ${esc(data.map((r) => (r.category ? r.category.name : '') + ' ' + money(r.amount, currency)).join(', '))}.</desc>
    ${bars}
    <line class="axis" x1="${labelWidth}" y1="${height - 12}" x2="${width}" y2="${height - 12}"></line>
  </svg>`;
};

/** A donut of what the month's limits are made of, with the spent share marked. */
export const donutChart = ({ parts, total, spent, width = 230, currency = 'USD' }) => {
  const radius = 78;
  const thickness = 24;
  const cx = width / 2, cy = width / 2;
  const sum = total || parts.reduce((s, p) => s + p.value, 0);
  if (!sum) {
    return '<p class="empty">Set a limit on a category and this ring shows how your month is divided.</p>';
  }
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const arcs = parts.map((p) => {
    const share = p.value / sum;
    const dash = Math.max(0, share * circumference - 2);
    const seg = `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="${p.color}" stroke-width="${thickness}"
      stroke-dasharray="${dash} ${circumference - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})">
      <title>${esc(p.label)}: ${esc(money(p.value, currency))}</title></circle>`;
    offset += share * circumference;
    return seg;
  }).join('');
  const sharePct = total > 0 ? Math.round((spent / total) * 100) : 0;
  return `<svg class="chart" data-testid="chart-budget-mix" data-chart="budget-mix" viewBox="0 0 ${width} ${width}" role="img" aria-labelledby="mix-title mix-desc" style="max-width:${width}px;margin:0 auto">
    <title id="mix-title">How this month's limits are divided</title>
    <desc id="mix-desc">${esc(parts.map((p) => p.label + ' ' + money(p.value, currency)).join(', '))}. Spent so far: ${sharePct}% of the total.</desc>
    <circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="#e8dfcc" stroke-width="${thickness}"></circle>
    ${arcs}
    <text x="${cx}" y="${cy - 4}" text-anchor="middle" class="value" style="font-size:22px">${sharePct}%</text>
    <text x="${cx}" y="${cy + 16}" text-anchor="middle">of the plan spent</text>
  </svg>`;
};

/** Income against spending, month by month, as two filled bands. */
export const trendChart = ({ months, income, spending, width = 560, height = 200, currency = 'USD' }) => {
  if (!months.length) return '';
  const padL = 8, padR = 8, padT = 14, padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const max = niceMax(Math.max(1, ...income, ...spending));
  const x = (i) => padL + (months.length === 1 ? plotW / 2 : (i * plotW) / (months.length - 1));
  const y = (v) => padT + plotH - (v / max) * plotH;

  const path = (series) => series.map((v, i) => (i === 0 ? 'M' : 'L') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
  const area = (series) => `${path(series)} L${x(series.length - 1).toFixed(1)} ${padT + plotH} L${padL} ${padT + plotH} Z`;

  const labels = months.map((m, i) =>
    `<text x="${x(i).toFixed(1)}" y="${height - 8}" text-anchor="middle">${esc(m)}</text>`).join('');
  const dots = (series, color) => series.map((v, i) =>
    `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="2.6" fill="${color}"><title>${esc(months[i])}: ${esc(money(v, currency))}</title></circle>`).join('');

  return `<svg class="chart" data-testid="chart-trend" data-chart="trend" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="trend-title trend-desc">
    <title id="trend-title">Income and spending, last six months</title>
    <desc id="trend-desc">Income: ${esc(income.map((v, i) => months[i] + ' ' + money(v, currency)).join(', '))}. Spending: ${esc(spending.map((v, i) => months[i] + ' ' + money(v, currency)).join(', '))}.</desc>
    <g class="axis"><line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}"></line></g>
    <path d="${area(income)}" fill="#cfdcc9" opacity="0.55"></path>
    <path d="${area(spending)}" fill="#e7c3b5" opacity="0.55"></path>
    <path d="${path(income)}" fill="none" stroke="#4f6f52" stroke-width="2"></path>
    <path d="${path(spending)}" fill="none" stroke="#b0512f" stroke-width="2"></path>
    ${dots(income, '#4f6f52')}
    ${dots(spending, '#b0512f')}
    ${labels}
  </svg>
  <div class="legend">
    <span><i style="background:#4f6f52"></i>Income</span>
    <span><i style="background:#b0512f"></i>Spending</span>
  </div>`;
};

/** A thin progress meter used inline in budget and goal rows. */
export const meter = (used, limit, { testid = 'budget-progress', label = '' } = {}) => {
  const share = limit > 0 ? used / limit : 0;
  const widthPct = Math.max(0, Math.min(100, Math.round(share * 100)));
  const cls = share > 1 ? 'over' : share > 0.85 ? 'warn' : '';
  const now = Math.min(100, Math.round(share * 100));
  return `<div class="bar" role="progressbar" data-testid="${testid}" aria-valuenow="${now}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(label)}">
    <i class="${cls}" style="width:${widthPct}%"></i>
  </div>`;
};

export { pct };
