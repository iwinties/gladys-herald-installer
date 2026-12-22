import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup } from './helpers/setup.js';

const CALLBACK = 'http://localhost:4794/signin/callback?code=secret-code';

test('a TV that is checked says what to do next', async (t) => {
  const { run } = await setup(t);
  const check = async (id) => run('check_tv', { address: `192.168.1.${id}` });
  assert.match((await check(20)).en, /^Lounge \(192\.168\.1\.20\): Samsung TV, ready\./);
  assert.match((await check(21)).en, /Samsung TV, Developer Mode is off/);
  assert.match((await check(22)).fr, /mode développeur pour 192\.168\.1\.99/);
  assert.match((await check(23)).en, /2018 or newer/);
  assert.match((await check(24)).en, /no Samsung or LG TV answers/);
  assert.match((await check(40)).en, /LG TV, ready/);
  assert.match((await check(41)).en, /Turn Key Server on/);
  assert.match((await check(42)).fr, /TV LG, le mode développeur est désactivé/);
  assert.match((await check(9)).fr, /aucune TV Samsung ou LG ne répond/);
});

test('without an address, Gladys looks for the TVs', async (t) => {
  const answer = (id, headers) => ({ source_ip: `192.168.1.${id}`, source_port: 1900, headers });
  const ssdp = [
    answer(1, 'SERVER: Linux UPnP/1.0 Router/1.0'),
    answer(20, 'SERVER: SHP, UPnP/1.0, Samsung UPnP SDK/1.0'),
    // A TV answers once per service.
    answer(40, 'ST: urn:lge-com:service:webos-second-screen:1'),
    answer(40, 'SERVER: WebOS/4.1.0 UPnP/1.0'),
    // Something else of Samsung.
    answer(9, 'SERVER: Samsung/1.0'),
  ];
  const { run } = await setup(t, { ssdp });
  const { en, fr } = await run('check_tv', { address: '' });
  assert.equal(en.split('\n').length, 2);
  assert.match(en, /Samsung TV, ready[^]*LG TV, ready/);
  assert.match(fr, /TV Samsung, prête[^]*TV LG, prête/);
});

test('no TV on the network is an error in both languages', async (t) => {
  const { run } = await setup(t);
  assert.match((await run('check_tv')).error, /No TV found.* \/ Aucune TV trouvée/);
});

test('an address that is not one is refused before anything starts', async (t) => {
  const { run, installers } = await setup(t);
  for (const address of ['', '--help', 'http://192.168.1.20', '192.168.1.20/x', undefined]) {
    assert.match((await run('install_lg', { address })).error, /Enter the IP address/);
  }
  assert.equal(installers.lg.used, false);
});

test('installs on a Samsung TV after signing in', async (t) => {
  const { run, requests } = await setup(t);
  const answer = await run('install_samsung', { address: '192.168.1.20', callback: CALLBACK });
  assert.match(answer.en, /Herald is installed on 192\.168\.1\.20\. Now pair the TV/);
  assert.deepEqual(requests('samsung'), [
    {
      route: 'oauth/complete',
      body: {
        callbackInput: CALLBACK,
        tvIp: '192.168.1.20',
        profile: 'default',
        authorName: 'Herald',
      },
    },
    { route: 'install', body: { tvIp: '192.168.1.20', profile: 'default', autoUpdates: true } },
  ]);
  assert.equal(
    (await run('show_installations')).en,
    '192.168.1.20: Herald 0.4.2, kept up to date.',
  );
});

test('installs on an LG TV with its passphrase', async (t) => {
  const { run, requests } = await setup(t);
  const answer = await run('install_lg', { address: '192.168.1.40', passphrase: ' ABC123 ' });
  assert.match(answer.fr, /Herald est installé sur 192\.168\.1\.40/);
  assert.deepEqual(requests('lg'), [
    { route: 'tvs/pair-key', body: { host: '192.168.1.40', passphrase: 'ABC123' } },
    { route: 'install', body: { tv: '192.168.1.40', autoUpdates: true } },
  ]);
  assert.equal(
    (await run('show_installations')).en,
    '192.168.1.40: Herald 0.4.2, kept up to date. Developer Mode: 41 days left, renewed every day.',
  );
});

test('a TV that is already known needs no secret, and can stay as it is', async (t) => {
  const { run, requests } = await setup(t);
  await run('install_samsung', { address: '192.168.1.20', callback: '', auto_updates: false });
  await run('install_lg', { address: '192.168.1.40', auto_updates: false });
  assert.deepEqual(
    [...requests('samsung'), ...requests('lg')].map(({ route, body }) => [route, body.autoUpdates]),
    [
      ['install', false],
      ['install', false],
    ],
  );
  const { en } = await run('show_installations');
  assert.match(en, /installed on 192\.168\.1\.20[^]*installed on 192\.168\.1\.40/);
});

test('updates turned off, or stopped, come back with a new installation', async (t) => {
  const { run, installers } = await setup(t);
  const brands = { samsung: '192.168.1.20', lg: '192.168.1.40' };
  for (const [brand, address] of Object.entries(brands)) {
    const install = (fields) => run(`install_${brand}`, { address, ...fields });
    const upToDate = async () =>
      /0\.4\.2, kept up to date/.test((await run('show_installations')).en);
    await install({ auto_updates: false });
    assert.equal(await upToDate(), false);
    await install();
    assert.equal(await upToDate(), true, brand);

    await installers[brand].request('stop', { host: address });
    assert.match(
      (await run('show_installations')).en,
      /updates have stopped.*install Herald again/,
    );
    await install();
    assert.equal(await upToDate(), true, brand);

    await run('uninstall', { brand, address });
    assert.equal((await run('show_installations')).en, 'Nothing is installed yet.');
    await install();
    assert.equal(await upToDate(), true, brand);
    await run('uninstall', { brand, address });
  }
});

test('each known problem has its own message', async (t) => {
  const { run } = await setup(t);
  const samsung = async (id, callback) =>
    (await run('install_samsung', { address: `192.168.1.${id}`, callback })).error;
  const lg = async (id, passphrase) =>
    (await run('install_lg', { address: `192.168.1.${id}`, passphrase })).error;

  assert.match(await samsung(20, 'http://localhost:4794/'), /Samsung did not accept this address/);
  assert.match(await samsung(30), /needs a Samsung certificate.* \/ .*certificat Samsung/);
  assert.match(await samsung(31), /2018 or newer/);
  assert.match(await samsung(32), /refused the connection.*"Check a TV"/);
  assert.match(await samsung(33), /No space left on the TV/);
  assert.match(await samsung(35), /Another installation is running/);

  assert.match(await lg(40, 'WRONG1'), /Wrong passphrase.* \/ Passphrase incorrecte/);
  assert.match(await lg(30), /Key Server is on/);
  assert.match(await lg(31), /webOS 22 or newer/);
  assert.match(await lg(32), /refused the connection.*"Check a TV"/);
  assert.match(await lg(33), /No space left on the TV/);
  assert.match(await lg(35), /already running on this TV/);

  const { en, fr } = await run('show_installations');
  assert.match(en, /192\.168\.1\.31: Herald does not support this TV/);
  assert.match(fr, /192\.168\.1\.30 : Vérifiez que la TV est allumée/);
});

test('a long installation goes on after the answer', async (t) => {
  const { run } = await setup(t, { answerWithin: 700 });
  const { en } = await run('install_samsung', { address: '192.168.1.34' });
  assert.match(en, /Still installing on 192\.168\.1\.34\. Run "Show the installations"/);
  assert.match((await run('show_installations')).fr, /toujours en cours sur 192\.168\.1\.34/);
});

test('a TV where Herald did not start says to open it', async (t) => {
  const { run } = await setup(t);
  const tv = { address: '192.168.1.36' };
  assert.match((await run('install_samsung', tv)).en, /Open it on the TV, then pair/);
  assert.match((await run('install_lg', tv)).fr, /Ouvrez-le sur la TV, puis appairez/);
});

test('uninstalls', async (t) => {
  const { run } = await setup(t);
  const tv = { address: '192.168.1.20' };
  await run('install_samsung', tv);
  assert.match((await run('uninstall', { brand: 'samsung', ...tv })).en, /removed from 192/);
  assert.equal((await run('show_installations')).fr, "Rien n'est encore installé.");
  assert.match(
    (await run('uninstall', { brand: 'samsung', ...tv })).error,
    /refused the connection/,
  );
  assert.match((await run('uninstall', { brand: 'lg', ...tv })).error, /Key Server is on/);
});

test('nothing starts before it is needed, and what was used starts again', async (t) => {
  const { app, installers, run } = await setup(t);
  await app.start();
  assert.equal((await run('show_installations')).en, 'Nothing is installed yet.');
  assert.equal(installers.samsung.child, undefined);
  await run('install_samsung', { address: '192.168.1.20' });
  installers.samsung.stop();
  await app.start();
  assert.ok(installers.samsung.child);
  assert.equal(installers.lg.child, undefined);
});
