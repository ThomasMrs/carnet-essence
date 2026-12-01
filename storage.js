const SDK_URL = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js";
const SDK_INTEGRITY = "sha384-52qrr4g2otI6DO3GY9aVkrMvpcIQmZsUFXzMF3SqV/x7cWDxfdXmNBaNj1lio1MV";
const TABLE = "refuels";
const PAGE_SIZE = 200;
const COLUMNS = [
  "id", "filled_on", "fuel_type", "total_cents", "volume_ml", "price_millis_per_liter",
  "distance_since_previous_km", "is_full", "measured_consumption_hundredths", "created_at",
  "date_precision", "note"
].join(",");
const FUEL_TYPES = new Set(["sp95-e10", "sp95", "sp98", "gazole", "e85", "gpl", "other"]);
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
let sdkPromise;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function unwrap({ data, error }) {
  if (error) throw error;
  return data;
}

function readPublicUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw fail("SUPABASE_CONFIG", "URL Supabase invalide.");
  }

  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  const supportedProtocol = parsed.protocol === "https:" || (loopback && parsed.protocol === "http:");
  if (!supportedProtocol || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== "/") {
    throw fail("SUPABASE_CONFIG", "Indique l’URL de base du projet Supabase.");
  }

  return parsed.origin;
}

function isBrowserKey(key) {
  if (typeof key !== "string") return false;
  if (/^sb_publishable_[\w-]+$/.test(key)) return true;

  // Local and older Supabase projects can still issue legacy anon JWTs.
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) return false;
  try {
    const payload = key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload)).role === "anon";
  } catch {
    return false;
  }
}

function loadClient() {
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SDK_URL;
      script.integrity = SDK_INTEGRITY;
      script.crossOrigin = "anonymous";
      script.addEventListener("load", () => {
        if (typeof globalThis.supabase?.createClient === "function") {
          resolve(globalThis.supabase.createClient);
        } else {
          reject(fail("SUPABASE_LOAD", "Le client Supabase est indisponible."));
        }
      }, { once: true });
      script.addEventListener("error", () => {
        script.remove();
        reject(fail("SUPABASE_LOAD", "Le chargement de Supabase a échoué. Vérifie ta connexion."));
      }, { once: true });
      document.head.append(script);
    }).catch(error => {
      sdkPromise = undefined;
      throw error;
    });
  }

  return sdkPromise;
}

function isDate(value) {
  if (typeof value !== "string" || !DATE.test(value) || value.startsWith("0000")) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function positiveInteger(value, max, label, optional) {
  if (optional && value == null) return null;
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw fail("REFUEL_INPUT", label + " est hors des valeurs acceptées.");
  }

  return value;
}

function createRefuelPayload(entry) {
  if (!entry || typeof entry.id !== "string" || !UUID.test(entry.id) ||
      !isDate(entry.filled_on) || !FUEL_TYPES.has(entry.fuel_type) || typeof entry.is_full !== "boolean") {
    throw fail("REFUEL_INPUT", "Vérifie la date, le carburant et le type de remplissage.");
  }

  return {
    id: entry.id.toLowerCase(),
    filled_on: entry.filled_on,
    fuel_type: entry.fuel_type,
    total_cents: positiveInteger(entry.total_cents, 100000, "Le montant", false),
    volume_ml: positiveInteger(entry.volume_ml, 500000, "Le volume", true),
    price_millis_per_liter: positiveInteger(entry.price_millis_per_liter, 20000, "Le prix au litre", true),
    distance_since_previous_km: positiveInteger(entry.distance_since_previous_km, 5000, "La distance", true),
    is_full: entry.is_full,
    measured_consumption_hundredths: positiveInteger(entry.measured_consumption_hundredths, 10000, "La consommation", true)
  };
}

function cursorCondition({ filled_on, created_at, id }) {
  if (!isDate(filled_on) || !TIMESTAMP.test(created_at) || !UUID.test(id)) {
    throw fail("REFUEL_RESPONSE", "Le serveur a renvoyé un historique invalide.");
  }

  return [
    "filled_on.gt." + filled_on,
    "and(filled_on.eq." + filled_on + ",created_at.gt." + created_at + ")",
    "and(filled_on.eq." + filled_on + ",created_at.eq." + created_at + ",id.gt." + id + ")"
  ].join(",");
}

export async function createStorage(config, options = {}) {
  const url = readPublicUrl(config.url);
  if (!isBrowserKey(config.publishableKey)) {
    throw fail("SUPABASE_CONFIG", "Une clé Supabase publiable est requise.");
  }

  const createClient = options.createClient ?? await loadClient();
  const redirectTo = options.redirectTo ?? new URL(location.pathname, location.origin).href;
  const client = createClient(url, config.publishableKey, {
    auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true, flowType: "pkce" }
  });

  async function getSession() {
    return unwrap(await client.auth.getSession()).session;
  }

  async function requireUser(expectedUserId) {
    const session = await getSession();
    if (!session?.user?.id) {
      throw fail("SESSION_MISSING", "Connecte-toi pour accéder à ton carnet.");
    }

    if (session.user.id !== expectedUserId) {
      throw fail("SESSION_CHANGED", "Le compte a changé. Relance l’action depuis le carnet actif.");
    }
  }

  function requireEmail() {
    if (!config.emailEnabled) {
      throw fail("EMAIL_DISABLED", "La connexion par e-mail est indisponible.");
    }
  }

  return {
    getSession,
    subscribeAuth(callback) {
      const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
        queueMicrotask(() => callback(event, session));
      });
      return () => subscription.unsubscribe();
    },
    async signInGithub() {
      unwrap(await client.auth.signInWithOAuth({ provider: "github", options: { redirectTo } }));
    },
    async signInEmail(email, password) {
      requireEmail();
      return unwrap(await client.auth.signInWithPassword({ email, password })).session;
    },
    async signUp(email, password) {
      requireEmail();
      return unwrap(await client.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo } }));
    },
    async resetPassword(email) {
      requireEmail();
      // The recovery link must be opened in the browser that requested it, which holds the PKCE verifier.
      unwrap(await client.auth.resetPasswordForEmail(email, { redirectTo }));
    },
    async updatePassword(password, expectedUserId) {
      requireEmail();
      await requireUser(expectedUserId);
      return unwrap(await client.auth.updateUser({ password })).user;
    },
    async signOut() {
      unwrap(await client.auth.signOut({ scope: "local" }));
    },
    async listRefuels(expectedUserId) {
      await requireUser(expectedUserId);
      const rows = [];
      let cursor;
      do {
        let request = client.from(TABLE).select(COLUMNS).eq("user_id", expectedUserId)
          .order("filled_on").order("created_at").order("id").limit(PAGE_SIZE);
        if (cursor) request = request.or(cursorCondition(cursor));

        const page = unwrap(await request);
        await requireUser(expectedUserId);
        rows.push(...page);
        cursor = page.at(-1);
      } while (cursor);

      return rows;
    },
    async addRefuel(entry, expectedUserId) {
      const payload = createRefuelPayload(entry);
      await requireUser(expectedUserId);
      const result = await client.from(TABLE).insert({ ...payload, user_id: expectedUserId }).select(COLUMNS).single();
      if (result.error?.code !== "23505") {
        const saved = unwrap(result);
        await requireUser(expectedUserId);
        return saved;
      }

      await requireUser(expectedUserId);
      const existing = unwrap(await client.from(TABLE).select(COLUMNS)
        .eq("user_id", expectedUserId).eq("id", payload.id).maybeSingle());
      await requireUser(expectedUserId);
      if (existing && Object.entries(payload).every(([key, value]) => existing[key] === value)) return existing;

      throw fail("REFUEL_ID_CONFLICT", "Ce plein a déjà été enregistré avec des données différentes.");
    }
  };
}
