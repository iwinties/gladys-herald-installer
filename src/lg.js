// LG TVs. The Developer Mode app of the TV shows a passphrase, which opens the
// key it shares while its Key Server is on. Developer Mode ends after 1000 hours
// unless it is renewed: the installer does it every day while it is running.

import { InstallerError } from './installer.js';
import { UserError } from './text.js';

const PAIR_AGAIN = [
  'Check that the TV is on and that Key Server is on in its Developer Mode app, then enter its passphrase.',
  'Vérifiez que la TV est allumée et que Key Server est activé dans son application Developer Mode, puis saisissez sa passphrase.',
];

const WRONG_PASSPHRASE = [
  'Wrong passphrase. Capital letters matter.',
  'Passphrase incorrecte. Respectez les majuscules.',
];

const REFUSED = [
  'The TV refused the connection. Use "Check a TV" to see why.',
  'La TV a refusé la connexion. Utilisez « Vérifier une TV » pour savoir pourquoi.',
];

const CODES = {
  NO_STORED_KEY: PAIR_AGAIN,
  KEY_SERVER_OFF: PAIR_AGAIN,
  KEY_SERVER_HTTP_ERROR: PAIR_AGAIN,
  AUTH_FAILED: PAIR_AGAIN,
  INVALID_PASSPHRASE: WRONG_PASSPHRASE,
  INVALID_PASSPHRASE_FORMAT: WRONG_PASSPHRASE,
  CONNECTION_REFUSED: REFUSED,
  CONNECTION_TIMEOUT: REFUSED,
  UNSUPPORTED_RUNTIME: [
    'Herald does not support this TV: it needs an LG TV with webOS 22 or newer.',
    'Herald ne prend pas en charge cette TV : il faut une TV LG avec webOS 22 ou plus récent.',
  ],
  TV_JOB_CONFLICT: [
    'An installation is already running on this TV.',
    'Une installation est déjà en cours sur cette TV.',
  ],
};

export class Lg {
  constructor(installer) {
    this.installer = installer;
  }

  /** Did the TV share its key before? Then Key Server can stay off. */
  async known(host) {
    const { tvs } = await this.installer.request('tvs');
    return tvs.some((tv) => tv.host === host);
  }

  /** What is still missing on the TV, or nothing when it is not an LG. */
  async check(host) {
    const tv = await this.installer.request('probe', { tv: host });
    if (tv.sshDevMode?.open) {
      return tv.keyServerActive || (await this.known(host))
        ? {
            ok: true,
            en: `${host}: LG TV, ready. Continue with "Install on an LG TV".`,
            fr: `${host} : TV LG, prête. Continuez avec « Installer sur une TV LG ».`,
          }
        : {
            en: `${host}: LG TV, Developer Mode is on. Now turn Key Server on in the Developer Mode app of the TV.`,
            fr: `${host} : TV LG, le mode développeur est activé. Activez maintenant Key Server dans l'application Developer Mode de la TV.`,
          };
    }
    if (!tv.ssap?.reachable) return undefined;
    return {
      en: `${host}: LG TV, Developer Mode is off. Install the Developer Mode app of LG on the TV, sign in, and turn on Dev Mode Status. The TV restarts: then open the app again and turn on Key Server.`,
      fr: `${host} : TV LG, le mode développeur est désactivé. Installez l'application Developer Mode de LG sur la TV, connectez-vous, et activez Dev Mode Status. La TV redémarre : rouvrez alors l'application et activez Key Server.`,
    };
  }

  async install(host, { passphrase, autoUpdates, deadline }) {
    try {
      if (passphrase) {
        await this.installer.request('tvs/pair-key', { host, passphrase }, { timeout: 60_000 });
      }
      return await this.installer.install(host, { tv: host, autoUpdates }, deadline);
    } catch (error) {
      throw explain(error);
    }
  }

  /** Did Herald answer once installed? */
  started(job) {
    return !job.result?.attention;
  }

  explain(job) {
    return explain({ code: job.errorCode, message: job.error });
  }

  async uninstall(host) {
    try {
      await this.installer.request('tv/uninstall', { tv: host }, { timeout: 90_000 });
    } catch (error) {
      throw explain(error);
    }
  }

  /** The TVs kept up to date, with what is left of their Developer Mode. */
  async installed() {
    const { tvs } = await this.installer.request('devmode/status');
    return (await this.installer.installed()).map((tv) => {
      const seconds = tvs.find(({ id }) => id === tv.id)?.devMode?.remainSeconds;
      return { ...tv, days: seconds && Math.floor(seconds / 86_400) };
    });
  }
}

function explain({ code, message }) {
  const known = CODES[code];
  return known ? new UserError(...known) : new InstallerError(message, code);
}
