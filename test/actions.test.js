import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup } from './helpers/setup.js';

const CALLBACK =
  "curl 'http://localhost:4794/signin/callback' --data-raw 'state=ok&code=%7B%22access_token%22%3A%22tok%22%2C%22userId%22%3A%22u1%22%7D'";

test('a TV that is checked says what to do next, in red until it is ready', async (t) => {
  const { run } = await setup(t);
  const check = async (id) => {
    const answer = await run('check_tv', { address: `192.168.1.${id}` });
    assert.equal(answer.red, ![20, 40].includes(id), answer.en);
    return answer;
  };
  assert.match((await check(20)).en, /^Lounge \(192\.168\.1\.20\): Samsung TV, ready\./);
  assert.match((await check(21)).en, /Samsung TV, Developer Mode is off/);
  assert.match((await check(22)).fr, /mode développeur pour 192\.168\.1\.99/);
  assert.match((await check(23)).en, /2018 or newer/);
  assert.match((await check(24)).en, /no Samsung or LG TV answers/);
  assert.match((await check(40)).en, /LG TV, ready/);
  assert.match((await check(41)).en, /Now turn Key Server on/);
  assert.match((await check(42)).fr, /TV LG, le mode développeur est désactivé/);
  assert.match((await check(9)).fr, /aucune TV Samsung ou LG ne répond/);
});

test('an LG TV that shared its key is ready without Key Server', async (t) => {
  const { run } = await setup(t);
  const tv = { address: '192.168.1.41' };
  assert.equal((await run('check_tv', tv)).red, true);
  await run('install_lg', { ...tv, passphrase: 'ABC123' });
  const answer = await run('check_tv', tv);
  assert.equal(answer.red, false);
  assert.match(answer.fr, /TV LG, prête/);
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

test('several TVs each say whether they are ready', async (t) => {
  const answer = (id, headers) => ({ source_ip: `192.168.1.${id}`, source_port: 1900, headers });
  const lg = 'SERVER: WebOS/4.1.0 UPnP/1.0';
  const one = await setup(t, { ssdp: [answer(40, lg), answer(42, lg)] });
  const mixed = await one.run('check_tv');
  assert.equal(mixed.red, false);
  assert.match(mixed.en, /^✅ 192\.168\.1\.40.*\n❌ 192\.168\.1\.42/);

  const none = await setup(t, { ssdp: [answer(41, lg), answer(42, lg)] });
  assert.equal((await none.run('check_tv')).red, true);
});

test('no TV on the network is an error', async (t) => {
  const { run } = await setup(t);
  const answer = await run('check_tv');
  assert.equal(answer.red, true);
  assert.match(answer.fr, /^Aucune TV trouvée/);
});

// Gladys itself would only say "fields.address: required".
test('a field left empty is asked for in plain words', async (t) => {
  const { run } = await setup(t);
  for (const action of ['install_samsung', 'install_lg']) {
    const answer = await run(action);
    assert.equal(answer.red, true);
    assert.match(answer.fr, /Saisissez l'adresse IP de la TV/);
  }
  assert.match((await run('uninstall', { address: '192.168.1.40' })).fr, /^Choisissez la marque/);
  assert.match((await run('uninstall', { brand: 'lg' })).fr, /^Saisissez l'adresse IP/);
});

test('an address that is not one is refused before anything starts', async (t) => {
  const { run, installers } = await setup(t);
  for (const address of ['', '--help', 'http://192.168.1.20', '192.168.1.20/x', undefined]) {
    assert.match((await run('install_lg', { address })).en, /Enter the IP address/);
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
    const stopped = await run('show_installations');
    assert.equal(stopped.red, true);
    assert.match(stopped.en, /updates have stopped.*install Herald again/);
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
    (await run('install_samsung', { address: `192.168.1.${id}`, callback })).en;
  const lg = async (id, passphrase) =>
    (await run('install_lg', { address: `192.168.1.${id}`, passphrase })).en;

  // good-test: Samsung sends the token via HTTP POST, so pasting the bare return URL must
  // explain clearly that the address bar alone does not contain Samsung's sign-in data.
  const bare = await run('install_samsung', {
    address: '192.168.1.20',
    callback: 'http://localhost:4794/signin/callback',
  });
  assert.equal(bare.red, true);
  assert.match(bare.en, /only the return address.*background.*Step by step/);
  assert.match(bare.fr, /adresse de retour.*arrière-plan.*Pas à pas/);
  assert.match(await samsung(20, 'http://localhost:4794/'), /only the return address/);
  assert.match(await samsung(20, 'http://[::1]:4794/'), /only the return address/);
  assert.match(await samsung(20, 'BARE_BACKEND_TEST'), /only the return address/);
  assert.match(
    await samsung(20, 'not-a-valid-payload'),
    /Samsung did not accept this sign-in response/,
  );
  assert.match(await samsung(30), /needs a Samsung certificate/);
  assert.match(await samsung(31), /2018 or newer/);
  assert.match(await samsung(32), /refused the connection.*"Check a TV"/);
  assert.match(await samsung(33), /No space left on the TV/);
  assert.match(await samsung(35), /Another installation is running/);

  assert.match(await lg(40, 'WRONG1'), /^Wrong passphrase/);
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

test('Samsung check and install show compact version and privacy-safe diagnostics', async (t) => {
  const { run, installers } = await setup(t);

  const refusedCheck = await run('check_tv', { address: '203.0.113.25' });
  assert.equal(refusedCheck.red, false);
  assert.match(
    refusedCheck.en,
    /Tizen 5\.5, Herald is not responding on port 7979 \(connection_refused\)/,
  );
  assert.match(
    refusedCheck.fr,
    /Tizen 5\.5, Herald ne répond pas sur le port 7979 \(connection_refused\)/,
  );

  const runningCheck = await run('check_tv', { address: '203.0.113.26' });
  assert.equal(runningCheck.red, false);
  assert.match(runningCheck.en, /Tizen 5\.5, Herald 0\.6\.7 is running/);
  assert.match(runningCheck.fr, /Tizen 5\.5, Herald 0\.6\.7 fonctionne/);

  const okVersioned = await run('install_samsung', { address: '203.0.113.39' });
  assert.match(okVersioned.en, /^Herald 0\.6\.7 is installed on 203\.0\.113\.39\. Now pair/);
  assert.match(
    okVersioned.fr,
    /^Herald 0\.6\.7 est installé sur 203\.0\.113\.39\. Appairez maintenant/,
  );

  // Not started with diagnostics: both install_samsung and show_installations keep the diagnostic line
  // while merging with authoritative update status (including stopped updates).
  const diagInstall = await run('install_samsung', { address: '203.0.113.37' });
  const expectedDiag =
    'H1 T5.5 QE65TEST00 armv7 | R0.6.7 API4.0 v0.15.4 | PID 1234>1280 | 7979 refused 8s | pid_changed';
  assert.equal(diagInstall.red, false);
  assert.match(
    diagInstall.en,
    /Herald 0\.6\.7 is installed on 203\.0\.113\.37, but it did not respond after launch/,
  );
  assert.match(
    diagInstall.fr,
    /Herald 0\.6\.7 est installé sur 203\.0\.113\.37, mais il n'a pas répondu après le lancement/,
  );
  assert.ok(diagInstall.en.includes(expectedDiag), diagInstall.en);
  assert.ok(diagInstall.fr.includes(expectedDiag), diagInstall.fr);
  assert.ok(
    !/[\u2014\u2013]/.test(diagInstall.en) && !/[\u2014\u2013]/.test(diagInstall.fr),
    'no em/en dashes',
  );

  const shown = await run('show_installations');
  assert.ok(
    shown.en.includes(expectedDiag) && shown.en.includes('kept up to date'),
    `show_installations must merge update status and diagnostic: ${shown.en}`,
  );
  assert.ok(
    shown.fr.includes(expectedDiag) && shown.fr.includes('maintenu à jour'),
    `show_installations FR must merge update status and diagnostic: ${shown.fr}`,
  );

  // Stopping updates after a failed-to-start job must surface the red warning on both Samsung and LG,
  // and LG must keep its Developer Mode details untouched.
  await run('install_lg', { address: '203.0.113.36' });
  await installers.samsung.request('stop', { host: '203.0.113.37' });
  await installers.lg.request('stop', { host: '203.0.113.36' });
  const afterStop = await run('show_installations');
  assert.match(afterStop.en, /❌ 203\.0\.113\.37:.*updates have stopped.*Diagnostic:/);
  assert.ok(afterStop.en.includes(expectedDiag), afterStop.en);
  assert.match(afterStop.en, /❌ 203\.0\.113\.36:.*updates have stopped.*Developer Mode: 41 days/);

  // LaunchRejected preserves install guidance without leaking raw SDB errors.
  const launchRejected = await run('install_samsung', { address: '203.0.113.45' });
  assert.equal(launchRejected.red, true);
  assert.match(launchRejected.en, /Herald 0\.6\.7 is installed on the TV.*refused to start/);
  assert.match(launchRejected.fr, /Herald 0\.6\.7 est installé sur la TV.*refusé de le lancer/);
  assert.ok(
    launchRejected.en.includes('H1 T5.5 armv7 | R0.6.7 API4.0 | L:rejected | 7979 skipped'),
    launchRejected.en,
  );
  assert.ok(!launchRejected.en.includes('RAW_SDB_LAUNCH_ERR'), launchRejected.en);
  assert.ok(!launchRejected.fr.includes('RAW_SDB_LAUNCH_ERR'), launchRejected.fr);

  // Valid production PID ?->4321 format is preserved through strict grammar validation.
  const recheckOnlyPid = await run('install_samsung', { address: '203.0.113.46' });
  assert.ok(
    recheckOnlyPid.en.includes(
      'H1 T5.5 armv7 | R0.6.7 API4.0 | PID ?->4321 | 7979 refused 8s | running_pid',
    ),
    recheckOnlyPid.en,
  );

  // Unsafe summaries (IPv6, colon MAC, DUID, v-prefixed IPv4) and IPv4 fallback versions are rejected.
  const redacted = await run('install_samsung', { address: '203.0.113.38' });
  assert.ok(!redacted.en.includes('fe80::1') && !redacted.en.includes('aa:bb:cc'), redacted.en);
  assert.ok(!redacted.en.includes('198.51.100.1'), redacted.en);
  assert.ok(redacted.en.includes('H1 T5.5 R0.6.7 PID 4321'), redacted.en);

  const badLegacy = await run('install_samsung', { address: '203.0.113.47' });
  assert.ok(!badLegacy.en.includes('QE65TEST00'), badLegacy.en);
  assert.ok(!badLegacy.en.includes('203.0.113.9'), badLegacy.en);
  assert.ok(badLegacy.en.includes('H1 PID 5000'), badLegacy.en);

  // DUID-bearing prerelease versions on successful installs are also suppressed.
  const duidSuccess = await run('install_samsung', { address: '203.0.113.49' });
  assert.ok(!duidSuccess.en.includes('QE65TEST00'), duidSuccess.en);
  assert.match(duidSuccess.en, /^Herald is installed on 203\.0\.113\.49\./);

  // Numeric DUID matching launchedPid is excluded from both summary and older-payload fallback.
  const numericDuid = await run('install_samsung', { address: '203.0.113.50' });
  assert.ok(!numericDuid.en.includes('12345678'), numericDuid.en);
  assert.ok(!numericDuid.fr.includes('12345678'), numericDuid.fr);
  assert.ok(numericDuid.en.includes('H1 T9.0 R0.5.0 API9.0'), numericDuid.en);

  // LaunchRejected (including L:timeout) on an already-enrolled TV stays red with diagnostic in show_installations.
  const launchTimeout = await run('install_samsung', { address: '203.0.113.48' });
  assert.equal(launchTimeout.red, true);
  assert.ok(
    launchTimeout.en.includes('H1 T5.5 armv7 | R0.6.7 API4.0 | L:timeout | 7979 skipped'),
    launchTimeout.en,
  );
  const shownAfterLaunchFail = await run('show_installations');
  assert.match(
    shownAfterLaunchFail.en,
    /❌ 203\.0\.113\.48: Herald 0\.4\.2, kept up to date\. Automatic launch failed after install\. Open Herald on the TV\. Diagnostic: H1 T5\.5 armv7 \| R0\.6\.7 API4\.0 \| L:timeout \| 7979 skipped/,
  );
  assert.match(
    shownAfterLaunchFail.fr,
    /❌ 203\.0\.113\.48 : Herald 0\.4\.2, maintenu à jour\. Le lancement automatique a échoué après l'installation\. Ouvrez Herald sur la TV\. Diagnostic : H1 T5\.5 armv7 \| R0\.6\.7 API4\.0 \| L:timeout \| 7979 skipped/,
  );
});

test('uninstalls', async (t) => {
  const { run } = await setup(t);
  const tv = { address: '192.168.1.20' };
  await run('install_samsung', tv);
  assert.match((await run('uninstall', { brand: 'samsung', ...tv })).en, /removed from 192/);
  const { fr, red } = await run('show_installations');
  assert.deepEqual([fr, red], ["Rien n'est encore installé.", true]);
  assert.match((await run('uninstall', { brand: 'samsung', ...tv })).en, /refused the connection/);
  assert.match((await run('uninstall', { brand: 'lg', ...tv })).en, /Key Server is on/);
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
