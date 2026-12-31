// Wires the SDK to the installers. index.js runs it, the tests give it a fake
// Gladys and their own installers.

import { createLogger } from '@gladysassistant/integration-sdk';
import { Installer } from './installer.js';
import { Lg } from './lg.js';
import { Samsung } from './samsung.js';
import { UserError, answer, together } from './text.js';

const logger = createLogger({ name: 'installer' });

const SCAN_SECONDS = 4;
// An action of Gladys lasts two minutes at most.
const ANSWER_WITHIN = 105_000;

const text = (value) => String(value ?? '').trim();

function readHost(input) {
  const host = text(input);
  // The installers check it again: this one gives a message for the user.
  if (!/^[a-z0-9][a-z0-9.-]{0,252}$/i.test(host)) {
    throw new UserError(
      'Enter the IP address of the TV, for example 192.168.1.20.',
      "Saisissez l'adresse IP de la TV, par exemple 192.168.1.20.",
    );
  }
  return host;
}

export function createInstallers(directory = '/data') {
  return {
    samsung: new Installer({
      name: 'samsung',
      command: 'dotnet',
      args: ['/opt/samsung/herald-tizen-installer.dll'],
      port: 8799,
      directory: `${directory}/samsung`,
    }),
    lg: new Installer({
      name: 'lg',
      command: 'node',
      args: ['/opt/lg/app/cli.mjs'],
      port: 8798,
      directory: `${directory}/lg`,
    }),
  };
}

export function createApp(
  gladys,
  { installers = createInstallers(), answerWithin = ANSWER_WITHIN } = {},
) {
  const brands = { samsung: new Samsung(installers.samsung), lg: new Lg(installers.lg) };

  /** Say where an installation is, or throw what went wrong. */
  function report(brand, host, job) {
    if (job.status === 'running') {
      return {
        en: `Still installing on ${host}. Run "Show the installations" in a minute.`,
        fr: `Installation toujours en cours sur ${host}. Lancez « Voir les installations » dans une minute.`,
      };
    }
    if (job.status !== 'done') throw brands[brand].explain(job);
    if (typeof brands[brand].report === 'function') {
      return brands[brand].report(host, job);
    }
    if (!brands[brand].started(job)) {
      return {
        en: `Herald is installed on ${host}. Open it on the TV, then pair the TV in the Herald integration.`,
        fr: `Herald est installé sur ${host}. Ouvrez-le sur la TV, puis appairez la TV dans l'intégration Herald.`,
      };
    }
    return {
      en: `Herald is installed on ${host}. Now pair the TV in the Herald integration.`,
      fr: `Herald est installé sur ${host}. Appairez maintenant la TV dans l'intégration Herald.`,
    };
  }

  /** What is still missing on a TV, or nothing when it is neither brand. */
  async function check(host) {
    const found = await Promise.all(Object.values(brands).map((brand) => brand.check(host)));
    return found.find(Boolean);
  }

  async function checkTv({ address }) {
    if (text(address)) {
      const host = readHost(address);
      const found = (await check(host)) ?? {
        en: `${host}: no Samsung or LG TV answers. Check that the TV is on, and its address in its network settings.`,
        fr: `${host} : aucune TV Samsung ou LG ne répond. Vérifiez que la TV est allumée, et son adresse dans ses paramètres réseau.`,
      };
      return together([found]);
    }
    // Containers cannot search the network: Gladys does it. It takes a single
    // search target, so everything answers, and the headers tell the brand.
    const answers = await gladys.scanNetwork('ssdp', { timeoutSeconds: SCAN_SECONDS });
    const branded = answers.filter(({ headers }) => /samsung|lge-com|webos/i.test(headers));
    const hosts = [...new Set(branded.map(({ source_ip: ip }) => ip))];
    const messages = (await Promise.all(hosts.map(check))).filter(Boolean);
    if (messages.length === 0) {
      throw new UserError(
        'No TV found. Turn it on and try again, or enter its address.',
        'Aucune TV trouvée. Allumez-la et réessayez, ou saisissez son adresse.',
      );
    }
    return together(messages);
  }

  /** The TVs of one brand: what goes on, what failed, and what is there. */
  async function listTvs(brand) {
    const installer = installers[brand];
    const messages = new Map();
    const jobDiagnostics = new Map();
    for (const host of installer.jobs.keys()) {
      try {
        const job = await installer.job(host);
        if (
          typeof brands[brand].diagnostic === 'function' &&
          job.status === 'done' &&
          !brands[brand].started(job)
        ) {
          const diag = brands[brand].diagnostic(job);
          if (diag) jobDiagnostics.set(host, diag);
        }
        messages.set(host, { ok: true, ...report(brand, host, job) });
      } catch (error) {
        const { en, fr } = error.text ?? { en: error.message, fr: error.message };
        messages.set(host, { en: `${host}: ${en}`, fr: `${host} : ${fr}` });
      }
    }
    for (const { host, version, days, stopped } of await brands[brand].installed()) {
      const state = stopped
        ? {
            en: 'updates have stopped. Use "Check a TV", then install Herald again.',
            fr: 'les mises à jour sont arrêtées. Utilisez « Vérifier une TV », puis réinstallez Herald.',
          }
        : { en: 'kept up to date.', fr: 'maintenu à jour.' };
      const mode = days && {
        en: ` Developer Mode: ${days} days left, renewed every day.`,
        fr: ` Mode développeur : ${days} jours restants, renouvelé chaque jour.`,
      };
      const diag = jobDiagnostics.get(host);
      const diagNote = diag && {
        en: ` Herald did not respond after launch. Diagnostic: ${diag}`,
        fr: ` Herald n'a pas répondu après le lancement. Diagnostic : ${diag}`,
      };
      messages.set(host, {
        ok: !stopped,
        en: `${host}: Herald ${version}, ${state.en}${mode?.en ?? ''}${diagNote?.en ?? ''}`,
        fr: `${host} : Herald ${version}, ${state.fr}${mode?.fr ?? ''}${diagNote?.fr ?? ''}`,
      });
    }
    return [...messages.values()];
  }

  async function installations() {
    const used = Object.keys(installers).filter((brand) => installers[brand].used);
    const messages = (await Promise.all(used.map(listTvs))).flat();
    if (messages.length === 0) {
      throw new UserError('Nothing is installed yet.', "Rien n'est encore installé.");
    }
    return together(messages);
  }

  const install = (brand, readOptions) => async (fields) => {
    const deadline = performance.now() + answerWithin;
    const host = readHost(fields.address);
    const autoUpdates = fields.auto_updates !== false;
    const job = await brands[brand].install(host, {
      autoUpdates,
      deadline,
      ...readOptions(fields),
    });
    logger.info(`Installation (${brand}): ${job.status}`);
    return report(brand, host, job);
  };

  const actions = {
    check_tv: checkTv,
    install_samsung: install('samsung', ({ callback }) => ({ callback: text(callback) })),
    install_lg: install('lg', ({ passphrase }) => ({ passphrase: text(passphrase) })),
    show_installations: installations,
    uninstall: async ({ brand, address }) => {
      if (!brands[brand]) {
        throw new UserError('Choose the brand of the TV.', 'Choisissez la marque de la TV.');
      }
      const host = readHost(address);
      await brands[brand].uninstall(host);
      installers[brand].jobs.delete(host);
      return {
        en: `Herald is removed from ${host}.`,
        fr: `Herald est supprimé de ${host}.`,
      };
    },
  };
  for (const [key, run] of Object.entries(actions)) {
    gladys.onAction(key, (fields) => answer(() => run(fields ?? {})));
  }
  gladys.on('connected', () =>
    gladys
      .setConnectionStatus(true)
      .catch((error) => logger.error('The status could not be published', error)),
  );
  gladys.handleShutdown(() => {
    for (const installer of Object.values(installers)) installer.stop();
  });

  return {
    actions,
    /** TVs already set up are updated, and renewed, from the start. */
    async start() {
      const used = Object.values(installers).filter((installer) => installer.used);
      await Promise.all(
        used.map((installer) => installer.start().catch((error) => logger.error(error.message))),
      );
    },
  };
}
