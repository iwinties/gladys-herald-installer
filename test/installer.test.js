import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Installer } from '../src/installer.js';
import { createFakeInstaller } from './helpers/setup.js';

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'gladys-herald-installer-'));
  const installer = await createFakeInstaller('samsung', directory);
  t.after(async () => {
    installer.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  });
  return installer;
}

test('starts once for requests made together, in a private directory', async (t) => {
  const installer = await setup(t);
  assert.equal(installer.used, false);
  await Promise.all([installer.request('info'), installer.request('info')]);
  const { child } = installer;
  await installer.request('info');
  assert.equal(installer.child, child);
  assert.equal((await stat(installer.directory)).mode & 0o777, 0o700);
  assert.equal(installer.used, true);
});

test('starts again after a crash', async (t) => {
  const installer = await setup(t);
  await installer.request('info');
  const { child } = installer;
  const exit = once(child, 'exit');
  await assert.rejects(installer.request('crash'), {
    text: {
      en: 'The installer did not answer. Try again.',
      fr: "Le programme d'installation n'a pas répondu. Réessayez.",
    },
  });
  await exit;
  assert.ok(await installer.request('info'));
  assert.notEqual(installer.child, child);
});

test('does not give the access to Gladys to the installer', async (t) => {
  process.env.GLADYS_INTEGRATION_TOKEN = 'secret';
  t.after(() => delete process.env.GLADYS_INTEGRATION_TOKEN);
  const installer = await setup(t);
  const environment = await installer.request('environment');
  assert.equal(environment.GLADYS_INTEGRATION_TOKEN, undefined);
  assert.equal(environment.HOME, installer.directory);
  assert.equal(environment.PATH, process.env.PATH);
});

test('an installer that cannot start is an error in both languages', async (t) => {
  const { directory } = await setup(t);
  const installer = new Installer({ name: 'x', command: '/nowhere', args: [], port: 1, directory });
  await assert.rejects(installer.request('info'), {
    text: {
      en: 'The installer could not start. Try again.',
      fr: "Le programme d'installation n'a pas pu démarrer. Réessayez.",
    },
  });
});
