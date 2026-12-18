import { h } from '../lib/dom.js';
import { money, monthShort } from './format.js';

/**
 * A small, accessible chart toolkit built with plain SVG. Charts include
 * <title> tooltips so values are available on hover without JavaScript.
 */

const NS = 'http://www.w3.org/2000/svg';

export function donut(segments, { size = 156, thickness = 15, centerLabel = 'Spent', centerValue = '' } = {}) {
  const usable = (segments || []).filter((s) => Number(s.value) > 0);
  const total = usable.reduce((sum, s) => sum + Number(s.value), 0);
  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  const wrap = h('div', { class: 'donut', style: { width: `${size}px`, height: `${size}px` } });

  let offset = 0;
  const parts = [];
  for (const segment of usable) {
    const fraction = Number(segment.value) / total;
    const length = Math.max(0, fraction * circumference - 1.5);
    parts.push(
      `<circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="${segment.color}" stroke-width="${thickness}" stroke-dasharray="${length} ${
        circumference - length
      }" stroke-dashoffset="${-offset}" stroke-linecap="butt"><title>${escapeXml(segment.name)}: ${escapeXml(
        segment.display || money(segment.value)
      )}</title></circle>`
    );
    offset += fraction * circumference;
  }

  const svg = h('div', {
    html: `<svg viewBox="0 0 ${size} ${size}" role="img" aria-label="${
      centerLabel ? escapeXml(`${centerLabel} ${centerValue}`) : 'Breakdown'
    }">
      <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="var(--surface-3)" stroke-width="${thickness}"></circle>
      ${parts.join('')}
    </svg>`,
  });
  wrap.appendChild(svg.firstChild);
  wrap.appendChild(
    h(
      'div',
      { class: 'donut__center' },
      h('span', { class: 'donut__value' }, centerValue || money(total)),
      h('span', { class: 'donut__label' }, centerLabel)
    )
  );
  return wrap;
}

/** Legend paired with a donut. */
export function legend(segments, { max = 6, total = null } = {}) {
  const sum = total ?? segments.reduce((acc, s) => acc + Number(s.value || 0), 0);
  const visible = segments.filter((s) => Number(s.value) > 0).slice(0, max);
  const wrap = h('div', { class: 'chart-legend' });
  for (const segment of visible) {
    const share = sum > 0 ? Math.round((Number(segment.value) / sum) * 100) : 0;
    wrap.appendChild(
      h(
        'div',
        { class: 'chart-legend__item' },
        h('span', { class: 'swatch', style: { background: segment.color } }),
        h('span', { class: 'chart-legend__name' }, segment.name, h('span', { class: 'faint' }, ` · ${share}%`)),
        h('span', { class: 'chart-legend__value' }, money(segment.value))
      )
    );
  }
  if (!visible.length) wrap.appendChild(h('p', { class: 'small muted' }, 'No spending in this period.'));
  return wrap;
}

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Grouped income/expense bars for the last N months.
 * data: [{ month: '2026-01', income: number, expense: number }]
 */
export function monthlyBars(data, { height = 170 } = {}) {
  const width = 520;
  const padX = 34;
  const padTop = 16;
  const padBottom = 26;
  const plotW = width - padX * 2;
  const plotH = height - padTop - padBottom;
  const max = Math.max(1, ...data.map((d) => Math.max(d.income || 0, d.expense || 0)));
  const niceMax = niceCeil(max);
  const groupW = plotW / Math.max(1, data.length);
  const barW = Math.min(16, groupW * 0.3);

  const bars = [];
  const labels = [];
  const grid = [];
  for (let g = 0; g < 4; g++) {
    const y = padTop + (plotH / 4) * g;
    grid.push(`<line class="grid-line" x1="${padX}" y1="${y}" x2="${width - padX}" y2="${y}"></line>`);
    const value = niceMax - (niceMax / 4) * g;
    grid.push(
      `<text x="${padX - 6}" y="${y + 3}" text-anchor="end">${escapeXml(shortNumber(value))}</text>`
    );
  }

  data.forEach((item, index) => {
    const baseX = padX + groupW * index + groupW / 2;
    const incomeH = (item.income / niceMax) * plotH;
    const expenseH = (item.expense / niceMax) * plotH;
    const incomeX = baseX - barW - 1.5;
    const expenseX = baseX + 1.5;
    bars.push(
      `<rect class="bar-income" x="${incomeX}" y="${padTop + plotH - incomeH}" width="${barW}" height="${Math.max(
        0.5,
        incomeH
      )}" rx="2.5"><title>${escapeXml(monthShort(item.month))} income: ${escapeXml(
        money(item.income)
      )}</title></rect>`
    );
    bars.push(
      `<rect class="bar-expense" x="${expenseX}" y="${padTop + plotH - expenseH}" width="${barW}" height="${Math.max(
        0.5,
        expenseH
      )}" rx="2.5"><title>${escapeXml(monthShort(item.month))} spent: ${escapeXml(
        money(item.expense)
      )}</title></rect>`
    );
    labels.push(
      `<text x="${baseX}" y="${height - 7}" text-anchor="middle">${escapeXml(monthShort(item.month))}</text>`
    );
  });

  return h('div', {
    class: 'chart-wrap',
    html: `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Income and spending for the last ${data.length} months">
      ${grid.join('')}
      ${bars.join('')}
      ${labels.join('')}
    </svg>`,
  });
}

function niceCeil(value) {
  if (value <= 0) return 100;
  const magnitude = Math.pow(10, Math.floor(Math.log10(value)));
  const normalized = value / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}

function shortNumber(value) {
  if (value >= 100000) return `${Math.round(value / 1000)}k`;
  if (value >= 1000) return `${Math.round(value / 100) / 10}k`;
  return String(Math.round(value));
}

/** Seven-day habit bars used by the dashboard. */
export function weekBars(week, { label = 'tasks done' } = {}) {
  const max = Math.max(1, ...week.map((d) => d.done || 0));
  const today = week[week.length - 1] && week[week.length - 1].date;
  const wrap = h('div', { class: 'week-bars', role: 'img', 'aria-label': `Completed ${label} this week` });
  for (const day of week) {
    const fillHeight = day.done > 0 ? Math.max(10, (day.done / max) * 100) : 0;
    wrap.appendChild(
      h(
        'div',
        {
          class: `week-bar ${day.date === today ? 'week-bar--today' : ''}`,
          title: `${day.date}: ${day.done} ${label}`,
        },
        h('span', { class: 'week-bar__count' }, day.done || ''),
        h('span', { class: 'week-bar__track' }, h('span', { class: 'week-bar__fill', style: { height: `${fillHeight}%` } })),
        h('span', { class: 'week-bar__label' }, shortWeekday(day.date))
      )
    );
  }
  return wrap;
}

function shortWeekday(iso) {
  const date = new Date(`${iso}T12:00:00`);
  return new Intl.DateTimeFormat(undefined, { weekday: 'narrow' }).format(date);
}
