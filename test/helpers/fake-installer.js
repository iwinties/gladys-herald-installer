// Stands in for the installer of one brand. It is a real process, started with
// the same arguments. What a TV does depends on its address: 192.168.1.<case>.

import { createServer } from 'node:http';
import { appendFileSync } from 'node:fs';

const [brand, , , bind, , port, , directory] = process.argv.slice(2);

const failures = {
  samsung: {
    30: { blocker: 'NeedsCertificate', error: 'No certificate' },
    31: { blocker: 'TvTooOld', error: 'Tizen 3.0' },
    32: { blocker: 'SdbError', error: 'closed' },
    33: { blocker: 'InstallFailed', error: 'No space left on the TV' },
  },
  lg: {
    30: { errorCode: 'NO_STORED_KEY', error: 'No key' },
    31: { errorCode: 'UNSUPPORTED_RUNTIME', error: 'Node.js 8' },
    32: { errorCode: 'CONNECTION_REFUSED', error: 'closed' },
    33: { errorCode: 'INSTALL_FAILED', error: 'No space left on the TV' },
  },
}[brand];

const probes = {
  samsung: {
    20: { readiness: { state: 'Ready' }, displayName: 'Lounge', restInfo: {} },
    21: { readiness: { state: 'DeveloperModeOff' }, restInfo: {} },
    22: { readiness: { state: 'WrongHostIp', tvDeveloperIp: '192.168.1.99' }, restInfo: {} },
    23: { readiness: { state: 'UnsupportedTizenVersion' }, restInfo: {} },
    // Herald runs there, but on a TV of another brand.
    24: { readiness: { state: 'DeveloperModeOff' } },
    25: {
      readiness: { state: 'Ready' },
      displayName: 'Den',
      platformVersion: '5.5',
      heraldProbe: { outcome: 'connection_refused' },
      restInfo: {},
    },
    26: {
      readiness: { state: 'Ready' },
      displayName: 'Studio',
      platformVersion: '5.5',
      heraldInfo: { version: '0.6.7' },
      heraldProbe: { outcome: 'ok' },
      restInfo: {},
    },
  },
  lg: {
    40: { ssap: { reachable: true }, sshDevMode: { open: true }, keyServerActive: true },
    41: { ssap: { reachable: true }, sshDevMode: { open: true }, keyServerActive: false },
    42: { ssap: { reachable: true }, sshDevMode: { open: false } },
  },
}[brand];

const updates = new Map();
const paired = new Set();
// Like the real ones, it remembers that updates were turned off.
const disabled = new Set();
const idOf = (host) => (brand === 'lg' ? `id-${host}` : host);
const enroll = (host) => updates.set(host, { tv: idOf(host), host, status: 'scheduled' });
const jobs = new Map();

const refuse = (status, error, code) => Object.assign(new Error(error), { status, code });

const routes = {
  info: () => ({ version: '0.0.0' }),
  probe({ ip, tv }) {
    const found = probes[(ip ?? tv).split('.').at(-1)];
    if (brand === 'lg') return found ?? { ssap: { reachable: false }, sshDevMode: { open: false } };
    return { tv: { readiness: { state: 'Unreachable' }, displayName: ip, ...found } };
  },
  'oauth/complete'({ callbackInput }) {
    if (callbackInput === 'BARE_BACKEND_TEST') {
      throw refuse(400, 'Samsung OAuth callback URL has no sign-in data', 'bare_callback_url');
    }
    if (!callbackInput.includes('code=') && !callbackInput.includes('access_token')) {
      throw refuse(400, 'The callback has no access token');
    }
    return {};
  },
  tvs: () => ({ tvs: [...paired].map((host) => ({ id: idOf(host), host })) }),
  'tvs/pair-key'({ host, passphrase }) {
    if (passphrase === 'WRONG1') throw refuse(400, 'Failed to decrypt', 'INVALID_PASSPHRASE');
    paired.add(host);
    return {};
  },
  install({ tvIp, tv, autoUpdates }) {
    const host = tvIp ?? tv;
    const id = host.split('.').at(-1);
    if (id === '35') throw refuse(409, 'Another installation is running', 'TV_JOB_CONFLICT');
    const jobId = `job-${host}`;
    const failed = failures[id];
    // This one never ends.
    const status = id === '34' ? 'running' : failed ? 'failed' : 'done';
    // Herald does not start by itself on 36 (legacy), 37 (rich diagnostics), 38 (unsafe IP diag), 39 (versioned ok).
    let result = { heraldInfo: {} };
    if (id === '36') {
      result = { attention: 'Launch Herald' };
    } else if (id === '37') {
      result = {
        packageVersion: '0.6.7',
        packageApiVersion: '4.0',
        tvPlatformVersion: '5.5',
        launchedPid: 1234,
        diagnostics: {
          summary:
            'H1 T5.5 Q70TEST armv7 | R0.6.7 API4.0 v0.15.4 | PID 1234>1280 | 7979 refused 8s | pid_changed',
        },
      };
    } else if (id === '38') {
      result = {
        packageVersion: '0.6.7',
        tvPlatformVersion: '5.5',
        launchedPid: 4321,
        diagnostics: { summary: 'bad 192.168.1.38 leak' },
      };
    } else if (id === '39') {
      result = {
        packageVersion: '0.6.7',
        heraldInfo: { version: '0.6.7' },
      };
    }
    jobs.set(jobId, { polls: 0, answer: { jobId, status, ...failed, result } });
    if (!autoUpdates) {
      updates.delete(host);
      disabled.add(host);
    } else if (status === 'done' && !updates.has(host) && !disabled.has(host)) {
      enroll(host);
    }
    return { jobId };
  },
  'auto-updates'({ tv, enabled } = {}) {
    const host = tv?.replace('id-', '');
    if (enabled) {
      if (updates.has(host)) throw refuse(409, 'Already enrolled', 'UPDATE_BLOCKED');
      disabled.delete(host);
      enroll(host);
    } else if (host) {
      updates.delete(host);
      disabled.add(host);
    }
    return {
      updates: [...updates.values()].map((entry) => ({ ...entry, version: '0.4.2' })),
      disabled: [...disabled].map((name) => ({ tv: idOf(name), host: name })),
    };
  },
  // Only for the tests: what a failed update leaves behind.
  stop({ host }) {
    updates.get(host).status = 'attention';
    return {};
  },
  'devmode/status': () => ({
    tvs: [...updates.values()].map(({ tv }) => ({
      id: tv,
      devMode: { remainSeconds: 41.5 * 86_400 },
    })),
  }),
  'tv/uninstall'({ tvIp, tv }) {
    const host = tvIp ?? tv;
    if (!updates.delete(host)) throw refuse(500, 'SDB connection failed', 'AUTH_FAILED');
    disabled.add(host);
    return {};
  },
};

function answer(route, body) {
  if (!route.startsWith('jobs/')) return routes[route](body || undefined);
  const job = jobs.get(route.slice('jobs/'.length));
  job.polls += 1;
  const now = job.polls === 1 ? { ...job.answer, status: 'running' } : job.answer;
  return brand === 'lg' ? { job: now } : now;
}

createServer(async (request, response) => {
  let text = '';
  for await (const chunk of request) text += chunk;
  const route = request.url.slice('/api/'.length);
  const json = (status, value) => response.writeHead(status).end(JSON.stringify(value));
  if (text) appendFileSync(`${directory}/requests`, `${route} ${text}\n`);
  if (route === 'crash') process.exit(1);
  if (route === 'environment') return json(200, process.env);
  if (request.method === 'POST' && request.headers['x-herald-wizard'] !== '1') {
    return json(403, { error: 'Missing header' });
  }
  try {
    json(200, answer(route, text && JSON.parse(text)));
  } catch (error) {
    json(error.status ?? 500, { ok: false, code: error.code, error: error.message });
  }
}).listen(Number(port), bind);
