import { supabaseConfig } from './config.js';
import { createStorage } from './storage.js';
import {
  byChronology, demoRefuels, fuelNames, groupedByMonth, isRefuel, localDate,
  monthAt, priceForFuel, readRefuel, readingsFrom, summarize,
} from './metrics.js';
import {
  efficiencyUnit, euros, fillSpendingChart, fillTrends, formatDay, formatMonth, kilometers, priceUnit,
} from './charts.js';

const byId = id => document.getElementById(id);
const localKey = 'carnet-essence.refuels.v1';
const decimal = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 });
const samples = demoRefuels();
const monthPicker = byId('month-filter');
const fuelPicker = byId('fuel-filter');
const fillDialog = byId('fill-dialog');
const fillForm = byId('fill-form');
const authDialog = byId('auth-dialog');
const recoveryDialog = byId('recovery-dialog');
const configured = Boolean(supabaseConfig.url && supabaseConfig.publishableKey);

let storage = null;
let session = null;
let records = [];
let isDemo = true;
let recordsVersion = 0;
let loadingAccount = configured;
let accountLoadFailed = false;
let selectedMonth = 'all';
let selectedFuel = 'all';
let draftId = null;
let pendingSave = false;
let pendingAuth = false;
let refreshOnReconnect = false;

function node(tag, className, value) {
  const item = document.createElement(tag);
  item.className = className;
  if (value !== undefined) item.textContent = value;
  return item;
}

function status(id, value = '', tone = 'info') {
  const element = byId(id);
  element.textContent = value;
  element.dataset.tone = tone;
  element.hidden = !value;
}

function selectOption(value, label) {
  return new Option(label, value);
}

function readLocal() {
  const raw = localStorage.getItem(localKey);
  if (!raw) return [];
  const saved = JSON.parse(raw);
  if (!Array.isArray(saved) || !saved.every(isRefuel)) {
    throw new Error('Les données de ce navigateur sont illisibles.');
  }
  return saved;
}

function useLocalRecords() {
  try {
    records = readLocal();
    isDemo = records.length === 0;
  } catch {
    records = [];
    isDemo = true;
    status('app-status', 'Les données locales sont indisponibles. Vérifie que le navigateur autorise le stockage.', 'error');
  }
  if (isDemo) records = samples;
  selectedMonth = records.toSorted(byChronology).at(-1)?.filled_on.slice(0, 7) || 'all';
  selectedFuel = 'all';
}

function renderHistory(rows) {
  byId('metric-count').textContent = rows.length + (rows.length === 1 ? ' plein' : ' pleins');
  byId('history-empty').hidden = rows.length > 0;
  const items = document.createDocumentFragment();

  for (const row of rows.toReversed()) {
    const item = node('li', '');
    const main = node('div', 'record-main');
    const monthOnly = row.date_precision === 'month';
    const date = node('time', 'record-date', monthOnly
      ? formatMonth(row.month) + ' · jour non renseigné' : formatDay(row.filled_on));
    date.dateTime = monthOnly ? row.month : row.filled_on;
    main.append(node('strong', '', fuelNames[row.fuel_type]), date);
    const numbers = node('div', 'record-numbers numeric');
    numbers.append(node('strong', '', euros(row.total_cents)));
    if (row.price !== null) numbers.append(node('small', 'record-price', priceUnit(row.price)));

    const facts = [];
    if (row.is_full === false) facts.push('Remplissage partiel');
    if (row.liters !== null) facts.push(decimal.format(row.liters) + ' L');
    if (row.distance_since_previous_km !== null) facts.push(kilometers(row.distance_since_previous_km) + ' depuis le précédent');
    if (row.consumption !== null) {
      facts.push(efficiencyUnit(row.consumption) + (row.source === 'counter' ? ' au compteur' : ' calculés'));
    }
    if (row.note) facts.push(row.note);

    item.append(main, numbers);
    if (facts.length) item.append(node('small', 'record-facts', facts.join(' · ')));
    items.append(item);
  }
  byId('history-list').replaceChildren(items);
}

function updateFilters(rows, groups) {
  const months = [...groups.keys()];
  if (selectedMonth !== 'all' && !groups.has(selectedMonth)) months.push(selectedMonth);
  months.sort().reverse();
  monthPicker.replaceChildren(selectOption('all', 'Tous les mois'), ...months.map(month => selectOption(month, formatMonth(month))));
  monthPicker.value = selectedMonth;

  const fCodes = new Set(rows.map(row => row.fuel_type));
  if (selectedFuel !== 'all') fCodes.add(selectedFuel);
  const fuels = [...fCodes].sort((a, b) => fuelNames[a].localeCompare(fuelNames[b], 'fr-FR'));
  fuelPicker.replaceChildren(selectOption('all', 'Tous les carburants'), ...fuels.map(fuel => selectOption(fuel, fuelNames[fuel])));
  fuelPicker.value = selectedFuel;
}

function pickChartMonth(month) {
  selectedMonth = month;
  render();
  const nextButton = [...byId('month-chart').querySelectorAll('button')].find(button => button.dataset.month === month);
  nextButton?.focus({ preventScroll: true });
}

function render() {
  byId('mode-label').textContent = session ? 'Compte privé' : isDemo ? 'Démo' : 'Carnet local';
  byId('login-button').hidden = Boolean(session);
  byId('logout-button').hidden = !session;
  byId('app-loading').hidden = !loadingAccount;
  byId('dashboard').hidden = loadingAccount || accountLoadFailed;
  if (loadingAccount || accountLoadFailed) return;

  const readings = readingsFrom(records);
  const fuelReadings = selectedFuel === 'all' ? readings : readings.filter(row => row.fuel_type === selectedFuel);
  const groups = groupedByMonth(fuelReadings);
  const history = selectedMonth === 'all' ? fuelReadings : groups.get(selectedMonth) || [];
  const summary = summarize(history);
  const previousMonth = selectedMonth !== 'all' ? monthAt(selectedMonth, -1) : null;
  const previous = groups.get(previousMonth);
  const today = localDate();
  const monthInProgress = selectedMonth === today.slice(0, 7);
  const hasKnownPrice = row => row.fuel_type !== 'unknown' && row.price !== null;
  const pricedFuel = selectedFuel !== 'all' ? selectedFuel :
    (history.findLast(hasKnownPrice) || fuelReadings.findLast(hasKnownPrice))?.fuel_type;
  const averagePrice = priceForFuel(history, pricedFuel);
  const recordedDistances = history.filter(row => row.distance_since_previous_km !== null);
  const distance = recordedDistances.reduce((total, row) => total + row.distance_since_previous_km, 0);

  updateFilters(readings, groupedByMonth(readings));
  byId('metric-period').textContent = selectedMonth === 'all' ? 'Toutes les dépenses saisies' : formatMonth(selectedMonth);
  byId('metric-total').textContent = euros(summary.cents);
  const comparison = byId('metric-comparison');
  const hasUndatedEntry = row => row.date_precision === 'month';
  const canCompare = previous && (!monthInProgress ||
    (!previous.some(hasUndatedEntry) && !history.some(hasUndatedEntry)));
  comparison.hidden = !canCompare;
  if (canCompare) {
    const comparable = monthInProgress ? previous.filter(row => row.filled_on.slice(8) <= today.slice(8)) : previous;
    const delta = summary.cents - summarize(comparable).cents;
    const sign = delta < 0 ? '−' : delta > 0 ? '+' : '';
    const reference = monthInProgress ? ' par rapport à la même date en ' : ' par rapport à ';
    comparison.textContent = sign + euros(Math.abs(delta)) + reference + formatMonth(previousMonth).toLowerCase();
  }
  byId('metric-efficiency').textContent = summary.consumption === null ? '—' : efficiencyUnit(summary.consumption);
  const priceMetric = byId('metric-price');
  priceMetric.textContent = averagePrice === null ? '—' : priceUnit(averagePrice);
  const priceLabel = byId('metric-price-fuel');
  priceLabel.textContent = averagePrice === null ? '' : fuelNames[pricedFuel];
  priceLabel.hidden = averagePrice === null;
  byId('metric-cost-distance').textContent = summary.costFor100km === null ? '—' : euros(Math.round(summary.costFor100km * 100)) + ' / 100 km';
  byId('metric-distance').textContent = recordedDistances.length ? kilometers(distance) : '—';

  fillSpendingChart(byId('month-chart'), byId('month-chart-note'), groups, selectedMonth, pickChartMonth);
  fillTrends({
    efficiency: { slot: byId('efficiency-chart'), note: byId('efficiency-chart-note') },
    price: { slot: byId('price-chart'), note: byId('price-chart-note') },
  }, groups, selectedMonth, pricedFuel, fuelNames[pricedFuel]);
  renderHistory(history);
}

function updatePreview() {
  status('fill-error');
  try {
    const row = readRefuel(new FormData(fillForm), draftId);
    const now = new Date().toISOString();
    const previousRecords = isDemo ? [] : records.filter(record => record.id !== row.id);
    const readings = readingsFrom([...previousRecords, { ...row, created_at: now }]);
    const reading = readings.find(item => item.id === row.id);
    const facts = [];
    if (reading.liters !== null) facts.push(decimal.format(reading.liters) + ' L');
    if (reading.price !== null) facts.push(priceUnit(reading.price));
    if (reading.consumption !== null) {
      facts.push(efficiencyUnit(reading.consumption) + (reading.source === 'counter' ? ' au compteur' : ' calculés'));
    }
    status('fill-preview', facts.join(' · '));
  } catch {
    status('fill-preview');
  }
}

function openFill() {
  if (pendingSave) return;
  const dateField = byId('fill-filled-on');
  fillForm.reset();
  dateField.value = localDate();
  dateField.max = dateField.value;
  const lastKnownFuel = records.toSorted(byChronology).findLast(row => row.fuel_type !== 'unknown')?.fuel_type;
  byId('fill-fuel-type').value = selectedFuel === 'all' || selectedFuel === 'unknown'
    ? lastKnownFuel || 'sp95-e10' : selectedFuel;
  draftId = crypto.randomUUID();
  status('fill-error');
  status('fill-preview');
  fillDialog.showModal();
}

async function applySession(next, force = false) {
  const nextId = next?.user?.id || null;
  const previousId = session?.user?.id || null;
  if (!force && previousId === nextId) {
    session = next;
    return;
  }
  const version = ++recordsVersion;
  session = next;
  if (fillDialog.open) fillDialog.close();
  if (previousId !== nextId && recoveryDialog.open) recoveryDialog.close();
  accountLoadFailed = false;
  loadingAccount = Boolean(nextId);
  isDemo = false;
  records = [];
  if (!nextId) {
    useLocalRecords();
    render();
    return;
  }
  if (authDialog.open) authDialog.close();
  render();

  try {
    const result = await storage.listRefuels(nextId);
    if (version !== recordsVersion) return;
    if (!Array.isArray(result) || !result.every(isRefuel)) throw new Error('Invalid fuel log from the server.');
    records = result;
    refreshOnReconnect = false;
    selectedMonth = records.toSorted(byChronology).at(-1)?.filled_on.slice(0, 7) || 'all';
    selectedFuel = 'all';
    status('app-status');
  } catch {
    if (version !== recordsVersion) return;
    accountLoadFailed = true;
    refreshOnReconnect = true;
    status('app-status', 'Ton carnet n’a pas pu être chargé. Vérifie ta connexion et recharge la page.', 'error');
  } finally {
    if (version === recordsVersion) {
      loadingAccount = false;
      render();
    }
  }
}

function saveLocally(entry) {
  const all = readLocal();
  const stored = all.find(record => record.id === entry.id);
  if (stored) return all;
  localStorage.setItem(localKey, JSON.stringify([...all, entry]));
  return [...all, entry];
}

fillForm.addEventListener('input', updatePreview);
fillForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (pendingSave) return;
  let row;
  try {
    row = readRefuel(new FormData(fillForm), draftId);
  } catch (error) {
    status('fill-error', error.message, 'error');
    return;
  }

  pendingSave = true;
  const version = recordsVersion;
  const accountId = session?.user?.id;
  const submit = byId('fill-submit');
  submit.disabled = true;
  submit.textContent = 'Enregistrement…';
  status('fill-error');
  try {
    if (accountId) {
      const result = await storage.addRefuel(row, accountId);
      if (version !== recordsVersion) return;
      if (!isRefuel(result)) throw new Error('Invalid saved row from the server.');
      records = [...records.filter(record => record.id !== result.id), result];
    } else {
      records = saveLocally({ ...row, created_at: new Date().toISOString() });
      isDemo = false;
    }
    selectedMonth = row.filled_on.slice(0, 7);
    if (selectedFuel !== 'all' && selectedFuel !== row.fuel_type) selectedFuel = row.fuel_type;
    fillDialog.close();
    status('app-status', accountId ? 'Plein enregistré dans ton compte.' : 'Plein enregistré dans ce navigateur.');
    render();
  } catch (error) {
    if (version !== recordsVersion) return;
    const message = error.code === 'SESSION_CHANGED' || error.code === 'SESSION_MISSING'
      ? 'Le compte a changé pendant l’enregistrement. Ouvre le carnet du bon compte pour vérifier le plein.'
      : error.code === 'REFUEL_ID_CONFLICT'
      ? 'Une saisie a déjà été enregistrée. Ferme le formulaire et recharge ton historique avant de réessayer.'
      : accountId ? 'L’enregistrement a échoué. Vérifie ta connexion et réessaie.'
        : 'L’enregistrement a échoué. Vérifie que le stockage est autorisé dans ce navigateur.';
    status('fill-error', message, 'error');
  } finally {
    pendingSave = false;
    submit.disabled = false;
    submit.textContent = 'Enregistrer le plein';
  }
});

function showAuth() {
  status('auth-status');
  byId('auth-github').hidden = !(storage && supabaseConfig.githubEnabled);
  byId('auth-email-section').hidden = !(storage && supabaseConfig.emailEnabled);
  byId('auth-unavailable').hidden = Boolean(storage && (supabaseConfig.githubEnabled || supabaseConfig.emailEnabled));
  authDialog.showModal();
}

async function authAction(action, button, onError) {
  if (pendingAuth || !storage) return;
  pendingAuth = true;
  button.disabled = true;
  try {
    await action();
  } catch (error) {
    onError(error);
  } finally {
    button.disabled = false;
    pendingAuth = false;
  }
}

byId('auth-github').addEventListener('click', event => {
  status('auth-status');
  void authAction(() => storage.signInGithub(), event.currentTarget, () =>
    status('auth-status', 'Impossible d’ouvrir GitHub. Vérifie ta connexion et réessaie.', 'error'));
});

byId('auth-form').addEventListener('submit', event => {
  event.preventDefault();
  status('auth-status');
  const data = new FormData(event.currentTarget);
  const email = String(data.get('email')).trim();
  const password = String(data.get('password'));
  const signup = event.submitter?.id === 'auth-signup';
  void authAction(async () => {
    if (signup) {
      const created = await storage.signUp(email, password);
      if (created.session) await applySession(created.session);
      else status('auth-status', 'Si cette adresse peut être inscrite, un lien de confirmation arrive. Ouvre-le dans ce navigateur.');
    } else {
      const signedIn = await storage.signInEmail(email, password);
      if (signedIn) await applySession(signedIn);
    }
  }, event.submitter || byId('auth-signin'), () => status('auth-status',
    signup ? 'Inscription indisponible. Vérifie l’adresse e-mail et réessaie.' :
      'Connexion refusée. Vérifie tes identifiants et, si nécessaire, confirme ton adresse e-mail.', 'error'));
});

byId('auth-reset').addEventListener('click', event => {
  const field = byId('auth-email');
  if (!field.reportValidity()) return;
  status('auth-status');
  void authAction(async () => {
    await storage.resetPassword(field.value.trim());
    status('auth-status', 'Si un compte est associé à cette adresse, un lien arrive. Ouvre-le dans ce navigateur.');
  }, event.currentTarget, () => status('auth-status', 'Le lien n’a pas pu être envoyé. Réessaie dans quelques instants.', 'error'));
});

byId('recovery-form').addEventListener('submit', event => {
  event.preventDefault();
  status('recovery-error');
  const password = String(new FormData(event.currentTarget).get('password'));
  const accountId = session?.user?.id;
  void authAction(async () => {
    await storage.updatePassword(password, accountId);
    if (accountId !== session?.user?.id) return;
    recoveryDialog.close();
    status('app-status', 'Mot de passe mis à jour.');
  }, event.submitter || byId('recovery-submit'), () =>
    status('recovery-error', 'Le mot de passe n’a pas pu être enregistré. Demande un nouveau lien de récupération.', 'error'));
});

byId('logout-button').addEventListener('click', event => {
  void authAction(async () => {
    await storage.signOut();
    await applySession(null);
    status('app-status', 'Tu es déconnecté.');
  }, event.currentTarget, () => status('app-status', 'La déconnexion n’a pas abouti. Vérifie ta connexion et réessaie.', 'error'));
});

document.querySelectorAll('[data-close-dialog]').forEach(button => {
  button.addEventListener('click', () => {
    const dialog = button.closest('dialog');
    if (dialog !== fillDialog || !pendingSave) dialog.close();
  });
});
fillDialog.addEventListener('cancel', event => {
  if (pendingSave) event.preventDefault();
});
byId('add-fill').addEventListener('click', openFill);
byId('login-button').addEventListener('click', showAuth);

monthPicker.addEventListener('change', () => {
  selectedMonth = monthPicker.value;
  render();
});
fuelPicker.addEventListener('change', () => {
  selectedFuel = fuelPicker.value;
  render();
});
window.addEventListener('storage', event => {
  if (!session && event.key === localKey) {
    useLocalRecords();
    render();
  }
});
window.addEventListener('online', () => {
  if (session && refreshOnReconnect) void applySession(session, true);
});

async function initializeStorage() {
  if (!configured) return;
  try {
    storage = await createStorage(supabaseConfig);
    storage.subscribeAuth((event, updatedSession) => {
      setTimeout(() => {
        void applySession(updatedSession);
        if (event === 'PASSWORD_RECOVERY') {
          byId('recovery-form').reset();
          status('recovery-error');
          if (!recoveryDialog.open) recoveryDialog.showModal();
        }
      }, 0);
    });
    await applySession(await storage.getSession());
  } catch {
    status('app-status', 'La connexion au service est indisponible. Tu peux toujours utiliser le carnet local.', 'error');
  } finally {
    if (!session) {
      loadingAccount = false;
      render();
    }
  }
}

useLocalRecords();
render();
void initializeStorage();
