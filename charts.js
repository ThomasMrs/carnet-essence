import { monthAt, priceForFuel, summarize } from './metrics.js';

const whole = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const graphAmount = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2, useGrouping: false });
const decimal = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
const unitPrice = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const currency = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const shortMonth = new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' });
const fullMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayMonth = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const SVG = 'http://www.w3.org/2000/svg';

export const euros = cents => currency.format(cents / 100);
export const efficiencyUnit = value => decimal.format(value) + ' L/100 km';
export const priceUnit = value => unitPrice.format(value) + ' €/L';
export const kilometers = value => whole.format(value) + ' km';
export const formatDay = date => dayMonth.format(new Date(date + 'T12:00:00Z'));

export function formatMonth(month) {
  const name = fullMonth.format(new Date(month + '-01T12:00:00Z'));
  return name[0].toLocaleUpperCase('fr-FR') + name.slice(1);
}

function monthTick(month) {
  return shortMonth.format(new Date(month + '-01T12:00:00Z')).replace('.', '');
}

function element(tag, className, value) {
  const item = document.createElement(tag);
  item.className = className;
  if (value !== undefined) item.textContent = value;
  return item;
}

function visibleMonths(groups, selected) {
  const latest = [...groups.keys()].at(-1);
  if (!latest) return [];
  const first = groups.keys().next().value;
  const cutoff = selected !== 'all' && selected < monthAt(latest, -5) ? selected : latest;
  return Array.from({ length: 6 }, (_, index) => monthAt(cutoff, index - 5)).filter(month => month >= first);
}

export function showEmptyChart(slot, copy) {
  slot.replaceChildren(element('p', 'chart-empty', copy));
}

export function fillSpendingChart(slot, note, groups, selected, selectMonth) {
  const months = visibleMonths(groups, selected);
  note.textContent = 'Montants en euros. Sélectionne une barre pour retrouver les pleins du mois.';
  if (!months.length) {
    showEmptyChart(slot, 'Les dépenses apparaîtront après ton premier plein.');
    return;
  }
  const totals = months.map(month => summarize(groups.get(month) || []).cents);
  const ceiling = Math.max(...totals, 1);
  const plot = element('div', 'expense-plot');
  plot.style.setProperty('--chart-columns', String(months.length));
  plot.setAttribute('role', 'group');
  plot.setAttribute('aria-label', 'Dépenses par mois en euros');

  months.forEach((month, index) => {
    const total = totals[index];
    const button = element('button', 'expense-column');
    button.type = 'button';
    button.setAttribute('aria-label', formatMonth(month) + (total ? ', ' + euros(total) : ', aucun plein saisi'));
    button.setAttribute('aria-pressed', String(month === selected));
    button.dataset.month = month;
    button.style.setProperty('--bar-height', (total / ceiling * 100) + '%');
    const track = element('span', 'expense-track');
    track.append(element('span', 'expense-value', total ? graphAmount.format(total / 100) : '–'));
    track.append(element('span', 'expense-fill'));
    button.append(track, element('span', 'expense-month', monthTick(month)));
    button.addEventListener('click', () => selectMonth(month));
    plot.append(button);
  });
  slot.replaceChildren(plot);
}

function svgElement(tag, attributes) {
  const item = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) item.setAttribute(name, String(value));
  return item;
}

function lineChart(slot, note, points, format, description, emptyCopy) {
  if (!points.some(point => point.value !== null)) {
    note.textContent = description;
    showEmptyChart(slot, emptyCopy);
    return;
  }
  const values = points.filter(point => point.value !== null).map(point => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const margin = Math.max((max - min) * .18, max * .04);
  const low = Math.max(0, min - margin);
  const high = max + margin;
  const x = index => (index + .5) * 360 / points.length;
  const y = value => 9 + (high - value) * 99 / (high - low || 1);
  const canvas = svgElement('svg', { viewBox: '0 0 360 116', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  canvas.classList.add('trend-svg');
  [10, 59, 108].forEach(guide => canvas.append(svgElement('line', { class: 'trend-guide', x1: 0, x2: 360, y1: guide, y2: guide })));

  const plot = element('div', 'trend-plot');
  plot.style.setProperty('--chart-columns', String(points.length));
  const chartArea = element('div', 'trend-area');
  const hits = element('div', 'trend-hits');
  hits.setAttribute('role', 'group');
  hits.setAttribute('aria-label', description);
  const labels = element('div', 'trend-months');
  labels.setAttribute('aria-hidden', 'true');
  const dots = [];
  const buttons = [];
  let previous = null;

  points.forEach((point, index) => {
    labels.append(element('span', '', monthTick(point.month)));
    if (point.value === null) {
      hits.append(element('span', ''));
      dots.push(null);
      buttons.push(null);
      previous = null;
      return;
    }
    const position = { x: x(index), y: y(point.value) };
    if (previous) {
      canvas.append(svgElement('line', {
        class: 'trend-stroke', x1: previous.x, y1: previous.y, x2: position.x, y2: position.y,
      }));
    }
    previous = position;
    const dot = svgElement('circle', { class: 'trend-dot', cx: position.x, cy: position.y, r: 4.5 });
    dots.push(dot);
    const button = element('button', 'trend-hit');
    button.type = 'button';
    button.setAttribute('aria-label', formatMonth(point.month) + ', ' + format(point.value));
    button.addEventListener('click', () => selectPoint(index));
    button.addEventListener('focus', () => selectPoint(index));
    buttons.push(button);
    hits.append(button);
  });

  function selectPoint(index) {
    const point = points[index];
    for (let position = 0; position < points.length; position += 1) {
      dots[position]?.classList.toggle('is-current', position === index);
      buttons[position]?.setAttribute('aria-pressed', String(position === index));
    }
    note.textContent = formatMonth(point.month) + ' · ' + format(point.value) + ' · ' + description;
  }

  canvas.append(...dots.filter(Boolean));
  chartArea.append(canvas, hits);
  plot.append(chartArea, labels);
  slot.replaceChildren(plot);
  selectPoint(points.findLastIndex(point => point.value !== null));
}

export function fillTrends({ efficiency, price }, groups, selected, fuel, fuelName) {
  const months = visibleMonths(groups, selected);
  const efficiencyPoints = months.map(month => ({ month, value: summarize(groups.get(month) || []).consumption }));
  lineChart(efficiency.slot, efficiency.note, efficiencyPoints, efficiencyUnit, 'Moyenne des relevés', 'Ajoute une consommation compteur ou deux pleins complets avec le volume et la distance.');
  const pricePoints = months.map(month => ({ month, value: priceForFuel(groups.get(month) || [], fuel) }));
  lineChart(price.slot, price.note, pricePoints, priceUnit, fuelName || 'Moyenne au litre', 'Ajoute le prix au litre ou le volume pour suivre le prix de ce carburant.');
}
