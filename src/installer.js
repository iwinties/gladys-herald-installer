// The Herald installers of Samsung and LG TVs. Each one is the program of the
// Herald project, running in this container and listening on 127.0.0.1 only: no
// port is opened on the network, and Gladys is its only client.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { createLogger } from '@gladysassistant/integration-sdk';
import { UserError } from './text.js';

const START_TIMEOUT = 40_000;
// The states in which an installer no longer updates a TV by itself.
const STOPPED = ['attention', 'repair', 'boot_attention'];

/** What an installer refused, with its own code. Its text is only in English. */
export class InstallerError extends UserError {
  constructor(message, code) {
    super(message, `Réponse du programme d'installation : ${message}`);
    this.code = code;
  }
}

export class Installer {
  constructor({ name, command, args, port, directory }) {
    this.logger = createLogger({ name });
    this.command = command;
    this.args = [
      ...args,
      ...['serve', '--bind', '127.0.0.1', '--port', String(port), '--data-dir', directory],
    ];
    this.url = `http://127.0.0.1:${port}/api/`;
    this.directory = directory;
    this.jobs = new Map();
  }

  /** Was it used before? Then it keeps its TVs up to date from the start. */
  get used() {
    return existsSync(this.directory);
  }

  start() {
    this.starting ??= this.launch().catch((error) => {
      this.stop();
      throw error;
    });
    return this.starting;
  }

  async launch() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const child = spawn(this.command, this.args, {
      stdio: 'ignore',
      env: environment(this.directory),
    });
    this.child = child;
    const over = () => {
      if (this.child !== child) return;
      this.logger.warn('The installer stopped. It starts again when it is needed.');
      this.child = undefined;
      this.starting = undefined;
      this.jobs.clear();
    };
    child.on('error', over);
    child.on('exit', over);
    const limit = performance.now() + START_TIMEOUT;
    while (this.child === child && performance.now() < limit) {
      try {
        await fetch(`${this.url}info`);
        this.logger.info('The installer is ready');
        return;
      } catch {
        await sleep(250);
      }
    }
    throw new UserError(
      'The installer could not start. Try again.',
      "Le programme d'installation n'a pas pu démarrer. Réessayez.",
    );
  }

  stop() {
    const { child } = this;
    this.child = undefined;
    this.starting = undefined;
    child?.kill();
  }

  async request(route, body, options) {
    await this.start();
    return this.send(route, body, options);
  }

  async send(route, body, { timeout = 30_000 } = {}) {
    const response = await fetch(this.url + route, {
      method: body ? 'POST' : 'GET',
      headers: body && { 'Content-Type': 'application/json', 'X-Herald-Wizard': '1' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    }).catch(({ message }) => {
      this.logger.warn(`No answer from the installer: ${message}`);
      throw new UserError(
        'The installer did not answer. Try again.',
        "Le programme d'installation n'a pas répondu. Réessayez.",
      );
    });
    const result = await response.json();
    if (!response.ok || result.ok === false) {
      throw new InstallerError(
        String(result.error ?? result.attention ?? `Error ${response.status}`),
        result.code,
      );
    }
    return result;
  }

  /** Install, and wait for the end when it comes before the deadline. */
  async install(host, body, deadline) {
    const { jobId } = await this.request('install', body);
    this.jobs.set(host, { jobId, updates: body.autoUpdates });
    let job = await this.job(host);
    while (job.status === 'running' && performance.now() < deadline) {
      await sleep(500);
      job = await this.job(host);
    }
    return job;
  }

  async job(host) {
    const entry = this.jobs.get(host);
    const answer = await this.send(`jobs/${entry.jobId}`);
    const job = answer.job ?? answer;
    if (job.status === 'done' && entry.updates) {
      entry.updates = false;
      await this.keepUpToDate(host);
    }
    return job;
  }

  // An installer enrolls a TV by itself, except when updates were turned off
  // before, or stopped after a problem: it then waits for a decision.
  async keepUpToDate(host) {
    try {
      const { updates, disabled } = await this.send('auto-updates');
      const stopped = updates.find((tv) => tv.host === host && STOPPED.includes(tv.status));
      if (stopped) await this.send('auto-updates', { tv: stopped.tv, enabled: false });
      if (stopped || disabled.some((tv) => tv.host === host)) {
        await this.send('auto-updates', { tv: host, enabled: true });
      }
    } catch (error) {
      this.logger.warn(`Updates are not turned on: ${error.text?.en ?? error.message}`);
    }
  }

  /** The TVs kept up to date. */
  async installed() {
    const { updates } = await this.request('auto-updates');
    return updates.map(({ tv, host, version, status }) => ({
      id: tv,
      host,
      version,
      stopped: STOPPED.includes(status),
    }));
  }
}

// The access of this integration to Gladys is not the business of an installer.
function environment(home) {
  const inherited = Object.entries(process.env).filter(([key]) => !key.startsWith('GLADYS_'));
  return { ...Object.fromEntries(inherited), HOME: home, DOTNET_EnableDiagnostics: '0' };
}
