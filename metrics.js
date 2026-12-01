export const fuelNames = Object.freeze({
  'sp95-e10': 'SP95-E10',
  sp95: 'SP95',
  sp98: 'SP98',
  gazole: 'Gazole',
  e85: 'Superéthanol E85',
  gpl: 'GPL',
  other: 'Autre carburant',
  unknown: 'Carburant non renseigné',
});

const fuelFamily = Object.freeze({
  'sp95-e10': 'gasoline',
  sp95: 'gasoline',
  sp98: 'gasoline',
  e85: 'gasoline',
  gazole: 'gazole',
  gpl: 'gpl',
  other: 'other',
});

const range = Object.freeze({
  total_cents: 100_000,
  volume_ml: 500_000,
  price_millis_per_liter: 20_000,
  distance_since_previous_km: 5_000,
  measured_consumption_hundredths: 10_000,
});

export function localDate(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return [date.getFullYear(), month, day].join('-');
}

export function monthAt(month, offset) {
  const [year, value] = month.split('-').map(Number);
  return new Date(Date.UTC(year, value - 1 + offset, 1)).toISOString().slice(0, 7);
}

function isDate(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isInRange(value, maximum) {
  return Number.isInteger(value) && value >= 1 && value <= maximum;
}

export function isRefuel(row) {
  return Boolean(row && typeof row === 'object' &&
    typeof row.id === 'string' && row.id &&
    isDate(row.filled_on) &&
    (row.date_precision === undefined || row.date_precision === 'day' ||
      (row.date_precision === 'month' && row.filled_on.endsWith('-01'))) &&
    (row.note == null || (typeof row.note === 'string' && [...row.note].length <= 240)) &&
    Object.hasOwn(fuelNames, row.fuel_type) &&
    (row.is_full === null || typeof row.is_full === 'boolean') &&
    typeof row.created_at === 'string' && Number.isFinite(Date.parse(row.created_at)) &&
    isInRange(row.total_cents, range.total_cents) &&
    Object.entries(range).slice(1).every(([key, maximum]) => row[key] === null || isInRange(row[key], maximum)));
}

function readUnits(raw, digits, max, label, required = false) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text && !required) return null;
  const result = /^(\d{1,6})(?:[,.](\d{1,3}))?$/.exec(text);
  if (!result || (result[2]?.length || 0) > digits) {
    throw new Error('Vérifie le champ « ' + label + ' ».');
  }
  const whole = Number(result[1]) * 10 ** digits;
  const fractional = Number((result[2] || '').padEnd(digits, '0'));
  const units = whole + fractional;
  if (!isInRange(units, max)) {
    const bound = (max / 10 ** digits).toLocaleString('fr-FR');
    throw new Error('Le champ « ' + label + ' » doit être supérieur à zéro et inférieur ou égal à ' + bound + '.');
  }
  return units;
}

export function readRefuel(form, id, today = localDate()) {
  const filledOn = form.get('filled_on');
  const fuelType = form.get('fuel_type');
  if (!isDate(filledOn) || filledOn > today) throw new Error('Choisis la date du plein, au plus tard aujourd’hui.');
  if (!Object.hasOwn(fuelFamily, fuelType)) throw new Error('Sélectionne un carburant.');

  const total = readUnits(form.get('total_eur'), 2, range.total_cents, 'Montant payé', true);
  let volume = readUnits(form.get('liters'), 3, range.volume_ml, 'Litres ajoutés');
  let price = readUnits(form.get('price_per_liter_eur'), 3, range.price_millis_per_liter, 'Prix au litre');

  if (volume !== null && price !== null && Math.abs(volume * price / 10_000 - total) > 10) {
    throw new Error('Le prix au litre et les litres saisis donnent un total différent. Vérifie le ticket ou laisse l’un des deux champs vide.');
  }
  if (volume === null && price !== null) {
    volume = Math.round(total * 10_000 / price);
    if (!isInRange(volume, range.volume_ml)) throw new Error('Le montant et le prix donnent un volume hors limites. Vérifie le ticket.');
  }
  if (price === null && volume !== null) {
    price = Math.round(total * 10_000 / volume);
    if (!isInRange(price, range.price_millis_per_liter)) throw new Error('Le montant et le volume donnent un prix au litre hors limites. Vérifie le ticket.');
  }

  return {
    id,
    filled_on: filledOn,
    fuel_type: fuelType,
    total_cents: total,
    volume_ml: volume,
    price_millis_per_liter: price,
    distance_since_previous_km: readUnits(form.get('distance_km'), 0, range.distance_since_previous_km, 'Distance depuis le plein précédent'),
    is_full: form.has('full_tank'),
    measured_consumption_hundredths: readUnits(form.get('consumption_l_per_100km'), 2, range.measured_consumption_hundredths, 'Consommation du compteur'),
  };
}

export function byChronology(left, right) {
  return left.filled_on.localeCompare(right.filled_on) ||
    Date.parse(left.created_at) - Date.parse(right.created_at) ||
    left.id.localeCompare(right.id);
}

export function readingsFrom(refuels) {
  const undatedMonths = new Set(refuels.filter(row => row.date_precision === 'month')
    .map(row => row.filled_on.slice(0, 7)));
  let previous;
  return [...refuels].sort(byChronology).map(row => {
    const month = row.filled_on.slice(0, 7);
    const distance = row.distance_since_previous_km;
    const liters = row.volume_ml === null ? null : row.volume_ml / 1_000;
    const price = row.price_millis_per_liter === null ? null : row.price_millis_per_liter / 1_000;
    let consumption = null;
    let source = null;
    if (row.measured_consumption_hundredths !== null) {
      consumption = row.measured_consumption_hundredths / 100;
      source = 'counter';
    } else if (previous?.is_full && row.is_full && distance && liters &&
      fuelFamily[row.fuel_type] && fuelFamily[previous.fuel_type] === fuelFamily[row.fuel_type] &&
      !undatedMonths.has(month) && !undatedMonths.has(previous.month)) {
      consumption = liters * 100 / distance;
      source = 'refills';
    }
    previous = {
      ...row,
      month,
      liters,
      price,
      consumption,
      source,
      costFor100km: consumption !== null && price !== null ? consumption * price : null,
    };
    return previous;
  });
}

function weightedDistanceMetric(rows, key) {
  const eligible = rows.filter(row => row[key] !== null);
  const withDistances = eligible.filter(row => row.distance_since_previous_km !== null);
  if (withDistances.length) {
    const distance = withDistances.reduce((total, row) => total + row.distance_since_previous_km, 0);
    return withDistances.reduce((total, row) => total + row[key] * row.distance_since_previous_km, 0) / distance;
  }
  return eligible.length ? eligible.reduce((total, row) => total + row[key], 0) / eligible.length : null;
}

export function priceForFuel(rows, fuel) {
  if (!Object.hasOwn(fuelFamily, fuel)) return null;
  const relevant = rows.filter(row => row.fuel_type === fuel && row.liters !== null && row.price !== null);
  const liters = relevant.reduce((total, row) => total + row.liters, 0);
  return liters ? relevant.reduce((total, row) => total + row.total_cents, 0) / 100 / liters : null;
}

export function summarize(rows) {
  return {
    cents: rows.reduce((total, row) => total + row.total_cents, 0),
    consumption: weightedDistanceMetric(rows, 'consumption'),
    costFor100km: weightedDistanceMetric(rows, 'costFor100km'),
  };
}

export function groupedByMonth(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.month)) groups.set(row.month, []);
    groups.get(row.month).push(row);
  }
  return groups;
}

export function demoRefuels() {
  const latest = localDate().slice(0, 7);
  const examples = [
    [-5, '06', 36500, 622, 1.762],
    [-5, '22', 39700, 648, 1.799],
    [-4, '10', 34400, 596, 1.708],
    [-4, '26', 41900, 669, 1.721],
    [-3, '09', 40600, 632, 1.683],
    [-3, '20', 39800, 687, 1.717],
    [-2, '07', 35200, 676, 1.674],
    [-2, '22', 39900, 692, 1.699],
    [-1, '04', 39300, 682, 1.755],
    [-1, '18', 46500, 749, 1.809],
    [0, '01', 37800, 686, 1.743],
  ];
  return examples.map(([offset, day, volume, distance, price], index) => {
    const date = monthAt(latest, offset) + '-' + day;
    return {
      id: 'example-' + (index + 1),
      filled_on: date,
      fuel_type: 'sp95-e10',
      total_cents: Math.round(volume * price / 10),
      price_millis_per_liter: Math.round(price * 1_000),
      volume_ml: volume,
      distance_since_previous_km: distance,
      is_full: true,
      measured_consumption_hundredths: null,
      created_at: date + 'T12:00:00Z',
    };
  });
}
