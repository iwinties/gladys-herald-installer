// Samsung TVs. An app needs a certificate of Samsung made for the TV it goes
// to: the user signs in to Samsung, and gives us the sign-in response Samsung sends.

import { InstallerError } from './installer.js';
import { UserError } from './text.js';

const PROFILE = 'default';

const REBOOT = {
  en: 'Then restart the TV: hold the Power button for 5 seconds until the logo appears.',
  fr: "Redémarrez ensuite la TV : maintenez le bouton Marche pendant 5 secondes jusqu'à voir le logo.",
};

const NEW_CERTIFICATE = [
  'This TV needs a Samsung certificate. Sign in with the link above, then paste the sign-in response (see "Step by step").',
  "Cette TV a besoin d'un certificat Samsung. Connectez-vous avec le lien ci-dessus, puis collez la réponse de connexion (voir « Pas à pas »).",
];

const BARE_CALLBACK_URL = [
  'That is only the return address (http://localhost:4794/signin/callback), without Samsung\'s sign-in data. Samsung sends it in the background, not in the address bar. Follow "Step by step" to copy it.',
  "Ce n'est que l'adresse de retour (http://localhost:4794/signin/callback), sans les données de connexion de Samsung. Samsung les envoie en arrière-plan, pas dans la barre d'adresse. Suivez « Pas à pas » pour la copier.",
];

const REFUSED = [
  'The TV refused the connection. Use "Check a TV" to see why.',
  'La TV a refusé la connexion. Utilisez « Vérifier une TV » pour savoir pourquoi.',
];

const BLOCKERS = {
  SdbError: REFUSED,
  NeedsCertificate: NEW_CERTIFICATE,
  NeedsDuidExpansion: NEW_CERTIFICATE,
  CertExpired: NEW_CERTIFICATE,
  TvTooOld: [
    'Herald does not support this TV: it needs a Samsung TV of 2018 or newer.',
    'Herald ne prend pas en charge cette TV : il faut une TV Samsung de 2018 ou plus récente.',
  ],
  AuthorCertificateMismatch: [
    'Herald was installed on this TV with another certificate. Uninstall it from the TV, then try again.',
    'Herald a été installé sur cette TV avec un autre certificat. Désinstallez-le de la TV, puis réessayez.',
  ],
};

export class Samsung {
  constructor(installer) {
    this.installer = installer;
  }

  /** What is still missing on the TV, or nothing when it is not a Samsung. */
  async check(ip) {
    const { tv } = await this.installer.request('probe', { ip });
    const { state, tvDeveloperIp: host } = tv.readiness;
    const name = tv.displayName && tv.displayName !== ip ? `${tv.displayName} (${ip})` : ip;
    if (state === 'Unreachable') return undefined;
    if (state === 'Ready') {
      const details = formatCheckDetails(tv);
      return {
        ok: true,
        en: `${name}: Samsung TV, ready.${details.en} Continue with "Install on a Samsung TV".`,
        fr: `${name} : TV Samsung, prête.${details.fr} Continuez avec « Installer sur une TV Samsung ».`,
      };
    }
    if (state === 'UnsupportedTizenVersion') {
      const [en, fr] = BLOCKERS.TvTooOld;
      return { en: `${name}: ${en}`, fr: `${name} : ${fr}` };
    }
    // Only Herald answered: it can be on any brand.
    if (!tv.restInfo && !tv.sdbCapabilities) return undefined;
    if (state === 'DeveloperModeOff') {
      return {
        en: `${name}: Samsung TV, Developer Mode is off. Open Apps on the TV, type 12345, turn it on and enter the IP address of Gladys. ${REBOOT.en}`,
        fr: `${name} : TV Samsung, le mode développeur est désactivé. Ouvrez Apps sur la TV, tapez 12345, activez-le et saisissez l'adresse IP de Gladys. ${REBOOT.fr}`,
      };
    }
    // The address of Gladys on the network is unknown in here: the user compares.
    return {
      en: `${name}: Samsung TV in Developer Mode for ${host ?? 'no address'}, but it refuses the connection. This must be the IP address of Gladys: if it is not, type 12345 in Apps and correct it. ${REBOOT.en}`,
      fr: `${name} : TV Samsung en mode développeur pour ${host ?? 'aucune adresse'}, mais elle refuse la connexion. Ce doit être l'adresse IP de Gladys : sinon, tapez 12345 dans Apps et corrigez-la. ${REBOOT.fr}`,
    };
  }

  async install(host, { callback, autoUpdates, deadline }) {
    if (callback) {
      if (isBareCallbackUrl(callback)) {
        throw new UserError(...BARE_CALLBACK_URL);
      }
      try {
        const body = {
          callbackInput: callback,
          tvIp: host,
          profile: PROFILE,
          authorName: 'Herald',
        };
        await this.installer.request('oauth/complete', body, { timeout: 60_000 });
      } catch (error) {
        throw explain(error);
      }
    }
    const body = { tvIp: host, profile: PROFILE, autoUpdates };
    return this.installer.install(host, body, deadline);
  }

  /** Did Herald answer once installed? */
  started(job) {
    return Boolean(job.result?.heraldInfo);
  }

  /** Format a completed Samsung install result with version and compact diagnostics. */
  report(host, job) {
    const result = job.result ?? {};
    const started = this.started(job);
    const version = sanitizeToken(
      started ? (result.heraldInfo?.version ?? result.packageVersion) : result.packageVersion,
      20,
    );
    const versionSuffix = version ? ` ${version}` : '';
    if (started) {
      return {
        en: `Herald${versionSuffix} is installed on ${host}. Now pair the TV in the Herald integration.`,
        fr: `Herald${versionSuffix} est installé sur ${host}. Appairez maintenant la TV dans l'intégration Herald.`,
      };
    }

    const diag = formatDiagnosticSummary(result);
    if (diag) {
      return {
        en: `Herald${versionSuffix} is installed on ${host}, but it did not respond after launch. Open it on the TV, then pair the TV in the Herald integration. If it closes again, share this diagnostic: ${diag}`,
        fr: `Herald${versionSuffix} est installé sur ${host}, mais il n'a pas répondu après le lancement. Ouvrez-le sur la TV, puis appairez la TV dans l'intégration Herald. S'il se ferme à nouveau, partagez ce diagnostic : ${diag}`,
      };
    }

    return {
      en: `Herald${versionSuffix} is installed on ${host}. Open it on the TV, then pair the TV in the Herald integration.`,
      fr: `Herald${versionSuffix} est installé sur ${host}. Ouvrez-le sur la TV, puis appairez la TV dans l'intégration Herald.`,
    };
  }

  explain(job) {
    const [en, fr] = BLOCKERS[job.blocker] ?? [];
    return en ? new UserError(en, fr) : explain(new InstallerError(job.error));
  }

  async uninstall(host) {
    try {
      await this.installer.request('tv/uninstall', { tvIp: host }, { timeout: 90_000 });
    } catch (error) {
      throw explain(error);
    }
  }

  installed() {
    return this.installer.installed();
  }
}

function sanitizeToken(value, maxLen = 24) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return undefined;
  return /^[A-Za-z0-9._-]+$/.test(trimmed) ? trimmed : undefined;
}

function sanitizeSummary(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 160) return undefined;
  if (!/^[A-Za-z0-9._|:> -]+$/.test(trimmed)) return undefined;
  // Never emit IPv4 addresses or user-identifying secrets in the shareable diagnostic line.
  if (/\b\d{1,3}(?:\.\d{1,3}){3}\b/.test(trimmed)) return undefined;
  return trimmed;
}

function formatCheckDetails(tv) {
  const platform = sanitizeToken(tv.platformVersion ?? tv.sdbCapabilities?.platformVersion, 16);
  const runningVersion = sanitizeToken(tv.heraldInfo?.version, 20);
  const probeOutcome = sanitizeToken(tv.heraldProbe?.outcome, 24);
  const enParts = [];
  const frParts = [];
  if (platform) {
    enParts.push(`Tizen ${platform}`);
    frParts.push(`Tizen ${platform}`);
  }
  if (runningVersion) {
    enParts.push(`Herald ${runningVersion} is running`);
    frParts.push(`Herald ${runningVersion} fonctionne`);
  } else if (probeOutcome && probeOutcome !== 'ok' && probeOutcome !== 'skipped') {
    enParts.push(`Herald is not responding on port 7979 (${probeOutcome})`);
    frParts.push(`Herald ne répond pas sur le port 7979 (${probeOutcome})`);
  }
  if (enParts.length === 0) return { en: '', fr: '' };
  return { en: ` ${enParts.join(', ')}.`, fr: ` ${frParts.join(', ')}.` };
}

function formatDiagnosticSummary(result) {
  const fromInstaller = sanitizeSummary(result?.diagnostics?.summary);
  if (fromInstaller) return fromInstaller;

  // Compact allowlisted fallback for older installer binaries without diagnostics.summary.
  const parts = [];
  const platform = sanitizeToken(result?.tvPlatformVersion, 16);
  const pkgVer = sanitizeToken(result?.packageVersion, 20);
  const apiVer = sanitizeToken(result?.packageApiVersion, 16);
  const pid =
    Number.isInteger(result?.launchedPid) && result.launchedPid > 0 ? result.launchedPid : null;
  if (platform) parts.push(`T${platform}`);
  if (pkgVer) parts.push(`R${pkgVer}`);
  if (apiVer) parts.push(`API${apiVer}`);
  if (pid) parts.push(`PID ${pid}`);
  return parts.length > 0 ? `H1 ${parts.join(' ')}` : undefined;
}

function isBareCallbackUrl(value) {
  if (!/^https?:\/\/\S+$/i.test(value)) return false;
  try {
    const url = new URL(value);
    if (url.search.length > 1 || url.hash.length > 1) return false;
    const path = url.pathname.replace(/\/+$/, '').toLowerCase();
    const host = url.hostname.toLowerCase();
    return (
      path === '/signin/callback' ||
      (url.port === '4794' &&
        (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1'))
    );
  } catch {
    return false;
  }
}

function explain(error) {
  if (/SDB connection|connecting to SDB/i.test(error.message)) {
    return new UserError(...REFUSED);
  }
  if (
    error.code === 'bare_callback_url' ||
    /bare return address|no sign-in data/i.test(error.message)
  ) {
    return new UserError(...BARE_CALLBACK_URL);
  }
  if (/callback|oauth|access.?token/i.test(error.message)) {
    return new UserError(
      'Samsung did not accept this sign-in response. Sign in again, copy the response (see "Step by step"), and paste it at once.',
      "Samsung n'a pas accepté cette réponse de connexion. Connectez-vous à nouveau, copiez la réponse (voir « Pas à pas »), et collez-la aussitôt.",
    );
  }
  return error;
}
