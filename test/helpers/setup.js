import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { createApp } from '../../src/app.js';
import { Installer } from '../../src/installer.js';

const script = fileURLToPath(new URL('fake-installer.js', import.meta.url));

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export async function createFakeInstaller(name, directory) {
  return new Installer({
    name,
    command: process.execPath,
    args: [script, name],
    port: await freePort(),
    directory: join(directory, name),
  });
}

/** The integration, with an installer of each brand that touches no TV. */
export async function setup(t, { ssdp = [], answerWithin } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'gladys-herald-installer-'));
  const installers = {
    samsung: await createFakeInstaller('samsung', directory),
    lg: await createFakeInstaller('lg', directory),
  };
  const gladys = createFakeGladys({ scanResults: { ssdp } });
  const app = createApp(gladys, { installers, answerWithin });
  t.after(async () => {
    for (const installer of Object.values(installers)) installer.stop();
    await gladys.disconnect();
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  });
  await gladys.connect();

  /** The English and French answers of an action, or its error. */
  async function run(action, fields) {
    const ack = await gladys.fake.action(action, fields);
    return ack.success ? ack.data.message : { error: ack.error };
  }
  /** What an installer was asked, in order. */
  const requests = (brand) => {
    const file = join(directory, brand, 'requests');
    if (!existsSync(file)) return [];
    return readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => {
        const space = line.indexOf(' ');
        return { route: line.slice(0, space), body: JSON.parse(line.slice(space)) };
      });
  };
  return { app, installers, run, requests, directory };
}
