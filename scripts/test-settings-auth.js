import assert from 'node:assert/strict';
import worker from '../static/_worker.js';

const origin = 'https://memoire.example';
const password = 'correct horse battery staple';
let assetFetchCalls = 0;
const env = {
  SETTINGS_PASSWORD: password,
  GITHUB_TOKEN: 'test-token',
  GITHUB_REPOSITORY: 'example/memoire',
  ASSETS: {
    fetch: () => {
      assetFetchCalls += 1;
      return new Response('asset', {
        headers: { 'cache-control': 'public, max-age=14400, must-revalidate' }
      });
    }
  }
};

const formRequest = (pathname, value, cookie = '', extraHeaders = {}) => {
  const form = new FormData();
  form.set('settingsPassword', value);
  return new Request(`${origin}${pathname}`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      origin,
      'sec-fetch-site': 'same-origin',
      ...(cookie ? { cookie } : {}),
      ...extraHeaders
    },
    body: form
  });
};

const immutableAsset = await worker.fetch(
  new Request(`${origin}/_app/immutable/chunks/app.HASH.js`),
  env
);
assert.equal(
  immutableAsset.headers.get('cache-control'),
  'public, max-age=31536000, immutable',
  'fingerprinted SvelteKit assets must stay in the browser cache for one year'
);

const ordinaryAsset = await worker.fetch(new Request(`${origin}/index.html`), env);
assert.equal(
  ordinaryAsset.headers.get('cache-control'),
  'public, max-age=14400, must-revalidate',
  'HTML and non-fingerprinted assets must retain the platform cache policy'
);
assert.equal(ordinaryAsset.headers.get('x-content-type-options'), 'nosniff');
assert.equal(ordinaryAsset.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
assert.equal(ordinaryAsset.headers.get('x-frame-options'), 'DENY');
assert.equal(ordinaryAsset.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=(), payment=()');

const beforeUnknownCalls = assetFetchCalls;
const unknownRoute = await worker.fetch(new Request(`${origin}/api/settings/unknown`), env);
assert.equal(unknownRoute.status, 404, 'unknown /api/settings/* routes must return fast JSON 404');
assert.match(unknownRoute.headers.get('content-type') || '', /^application\/json\b/i);
assert.equal(assetFetchCalls, beforeUnknownCalls, 'unknown /api/settings/* must not invoke ASSETS.fetch');

for (const [method, pathname] of [
  ['GET', '/api/settings/login'],
  ['GET', '/api/settings/logout'],
  ['DELETE', '/api/settings/session'],
  ['PUT', '/api/settings']
]) {
  const unsupported = await worker.fetch(new Request(`${origin}${pathname}`, { method }), env);
  assert.equal(unsupported.status, 405, `${method} ${pathname} must return 405`);
  assert.equal(assetFetchCalls, beforeUnknownCalls, `${method} ${pathname} must not invoke ASSETS.fetch`);
}

const crossOriginLogin = await worker.fetch(
  new Request(`${origin}/api/settings/login`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      origin: 'https://other.memoire.example',
      'sec-fetch-site': 'same-site'
    },
    body: new FormData()
  }),
  env
);
assert.equal(crossOriginLogin.status, 403, 'a sibling subdomain must not be able to submit the login form');

const wrong = await worker.fetch(formRequest('/api/settings/login', 'wrong password'), env);
assert.equal(wrong.status, 401, 'an incorrect password must remain unauthorized');
assert.equal(wrong.headers.get('set-cookie'), null, 'an incorrect password must not create a session');

const login = await worker.fetch(formRequest('/api/settings/login', password), env);
assert.equal(login.status, 200, 'the configured password must sign in');
assert.deepEqual(await login.json(), { authenticated: true });

const setCookie = login.headers.get('set-cookie') || '';
assert.match(
  setCookie,
  /^memoire_settings_session=\d+\.[a-f0-9]{32}\.[A-Za-z0-9_-]+;\s*HttpOnly;\s*Secure;\s*SameSite=Strict;\s*Path=\/api\/settings/i,
  'login must create a dedicated signed session cookie with required attributes'
);
assert.doesNotMatch(setCookie, new RegExp(password, 'i'), 'the session cookie must not contain the admin password');

const cookie = setCookie.split(';', 1)[0];
const session = await worker.fetch(new Request(`${origin}/api/settings/session`, {
  headers: { accept: 'application/json', cookie }
}), env);
assert.equal(session.status, 200, 'the signed cookie must authenticate the session endpoint');
assert.deepEqual(await session.json(), { authenticated: true });

const [cookieName, cookieValue] = cookie.split('=', 2);
const [expiresAt, nonce, signature] = cookieValue.split('.');
const tamperedSignature = `${signature.startsWith('A') ? 'B' : 'A'}${signature.slice(1)}`;
const tamperedCookie = `${cookieName}=${expiresAt}.${nonce}.${tamperedSignature}`;
const tampered = await worker.fetch(new Request(`${origin}/api/settings/session`, {
  headers: { accept: 'application/json', cookie: tamperedCookie }
}), env);
assert.equal(tampered.status, 401, 'a modified session cookie must be rejected');

// Multi-cookie anti-tossing: a poisoned cookie earlier in the Cookie header must not block a valid one.
const tossedCookies = `${cookieName}=poisoned.bad.sig; ${tamperedCookie}; ${cookie}`;
const multiCookieSession = await worker.fetch(new Request(`${origin}/api/settings/session`, {
  headers: { accept: 'application/json', cookie: tossedCookies }
}), env);
assert.equal(multiCookieSession.status, 200, 'a valid cookie after poisoned cookies must authenticate');
assert.deepEqual(await multiCookieSession.json(), { authenticated: true });

// Logout endpoint
const crossOriginLogout = await worker.fetch(
  new Request(`${origin}/api/settings/logout`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      cookie,
      origin: 'https://other.memoire.example',
      'sec-fetch-site': 'same-site'
    }
  }),
  env
);
assert.equal(crossOriginLogout.status, 403, 'cross-origin logout must be rejected');

const logout = await worker.fetch(
  new Request(`${origin}/api/settings/logout`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      cookie,
      origin,
      'sec-fetch-site': 'same-origin'
    }
  }),
  env
);
assert.equal(logout.status, 200, 'same-origin POST /api/settings/logout must succeed');
assert.deepEqual(await logout.json(), { authenticated: false });
assert.equal(
  logout.headers.get('set-cookie'),
  'memoire_settings_session=; Max-Age=0; HttpOnly; Secure; SameSite=Strict; Path=/api/settings',
  'logout must expire the session cookie'
);

// 413 body cap (declared content-length + actual streamed body size)
const oversizedForm = new FormData();
oversizedForm.set('settingsPassword', 'a'.repeat(65 * 1024));
const oversizedLogin = await worker.fetch(
  new Request(`${origin}/api/settings/login`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      origin,
      'sec-fetch-site': 'same-origin'
    },
    body: oversizedForm
  }),
  env
);
assert.equal(oversizedLogin.status, 413, 'oversized login body must return 413');
assert.match(oversizedLogin.headers.get('content-type') || '', /^application\/json\b/i);

const declaredTooLarge = await worker.fetch(
  new Request(`${origin}/api/settings`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      cookie,
      origin,
      'sec-fetch-site': 'same-origin',
      'content-length': String(64 * 1024 + 1)
    },
    body: new FormData()
  }),
  env
);
assert.equal(declaredTooLarge.status, 413, 'declared content-length over 64 KiB must return 413');

// Streamed body without content-length over 64 KiB
const oversizedStream = new ReadableStream({
  start(controller) {
    controller.enqueue(new Uint8Array(64 * 1024 + 16));
    controller.close();
  }
});
const streamedTooLarge = await worker.fetch(
  new Request(`${origin}/api/settings`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      cookie,
      origin,
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/x-www-form-urlencoded'
    },
    body: oversizedStream,
    duplex: 'half'
  }),
  env
);
assert.equal(streamedTooLarge.status, 413, 'streamed body over 64 KiB must return 413');

// Per-IP sliding-window rate limiter + reset on success
const rateLimitIp = '203.0.113.10';
for (let attempt = 1; attempt <= 10; attempt += 1) {
  const res = await worker.fetch(
    formRequest('/api/settings/login', 'wrong password', '', { 'cf-connecting-ip': rateLimitIp }),
    env
  );
  assert.equal(res.status, 401, `failure ${attempt} from ${rateLimitIp} must return 401`);
}
const throttled = await worker.fetch(
  formRequest('/api/settings/login', password, '', { 'cf-connecting-ip': rateLimitIp }),
  env
);
assert.equal(throttled.status, 429, '11th attempt after 10 failures must return 429 even with correct password');
assert(Number(throttled.headers.get('retry-after')) > 0, '429 response must include positive Retry-After header');

const otherIpLogin = await worker.fetch(
  formRequest('/api/settings/login', password, '', { 'cf-connecting-ip': '203.0.113.11' }),
  env
);
assert.equal(otherIpLogin.status, 200, 'rate limit for one IP must not block another IP');

const resetIp = '203.0.113.12';
for (let attempt = 1; attempt <= 9; attempt += 1) {
  const res = await worker.fetch(
    formRequest('/api/settings/login', 'wrong password', '', { 'cf-connecting-ip': resetIp }),
    env
  );
  assert.equal(res.status, 401);
}
const resetSuccess = await worker.fetch(
  formRequest('/api/settings/login', password, '', { 'cf-connecting-ip': resetIp }),
  env
);
assert.equal(resetSuccess.status, 200, 'valid login before reaching limit must succeed and reset bucket');
for (let attempt = 1; attempt <= 10; attempt += 1) {
  const res = await worker.fetch(
    formRequest('/api/settings/login', 'wrong password', '', { 'cf-connecting-ip': resetIp }),
    env
  );
  assert.equal(res.status, 401, `post-reset failure ${attempt} must return 401`);
}
const postResetThrottled = await worker.fetch(
  formRequest('/api/settings/login', 'wrong password', '', { 'cf-connecting-ip': resetIp }),
  env
);
assert.equal(postResetThrottled.status, 429, '11th post-reset failure must return 429');

const unauthenticatedSave = await worker.fetch(
  new Request(`${origin}/api/settings`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      origin,
      'sec-fetch-site': 'same-origin'
    },
    body: new FormData()
  }),
  env
);
assert.equal(unauthenticatedSave.status, 401, 'settings writes must require an authenticated session');

const crossOriginSave = await worker.fetch(
  new Request(`${origin}/api/settings`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      cookie,
      origin: 'https://other.memoire.example',
      'sec-fetch-site': 'same-site'
    },
    body: new FormData()
  }),
  env
);
assert.equal(crossOriginSave.status, 403, 'a sibling subdomain must not be able to save with an active cookie');

const currentConfig = {
  site: {
    title: 'Memoire',
    author: 'Memoire',
    description: 'Notes published from Apple Notes.',
    domain: 'https://memoire.example',
    logoEmoji: '📌',
    rtl: false
  },
  social: {
    twitter: '',
    instagram: '',
    github: '',
    youtube: '',
    mastodon: '',
    email: ''
  },
  colors: {
    background: '#fffef2',
    text: '#000000',
    secondary: '#555555',
    link: '#dda832'
  },
  navigation: [{ label: 'Home', icon: '🏠', href: '/' }],
  features: {
    qrCode: false,
    tags: true,
    archive: true,
    folderName: false,
    previousNext: true,
    footer: true,
    metadata: true
  }
};

const saveForm = new FormData();
saveForm.set('site.title', currentConfig.site.title);
saveForm.set('site.author', currentConfig.site.author);
saveForm.set('site.description', 'Updated through the authenticated settings test.');
saveForm.set('site.domain', currentConfig.site.domain);
saveForm.set('site.logoEmoji', currentConfig.site.logoEmoji);
saveForm.set('colors.background', currentConfig.colors.background);
saveForm.set('colors.text', currentConfig.colors.text);
saveForm.set('colors.secondary', currentConfig.colors.secondary);
saveForm.set('colors.link', currentConfig.colors.link);
saveForm.set('features.hideQrCode', 'on');
saveForm.set('features.previousNext', 'on');
saveForm.set('features.footer', 'on');
saveForm.set('features.metadata', 'on');

const originalFetch = globalThis.fetch;
let writtenConfig = null;
let lastGithubUrl = '';
let activeRemoteConfig = currentConfig;
globalThis.fetch = async (url, options = {}) => {
  lastGithubUrl = String(url);
  if ((options.method || 'GET') === 'GET') {
    return Response.json({
      sha: 'config-sha',
      content: Buffer.from(`${JSON.stringify(activeRemoteConfig, null, 2)}\n`).toString('base64')
    });
  }
  writtenConfig = JSON.parse(Buffer.from(JSON.parse(options.body).content, 'base64').toString('utf8'));
  return Response.json({ commit: { sha: 'saved-commit-sha' } });
};

try {
  const authenticatedSave = await worker.fetch(
    new Request(`${origin}/api/settings`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        cookie: tossedCookies,
        origin,
        'sec-fetch-site': 'same-origin'
      },
      body: saveForm
    }),
    env
  );
  assert.equal(authenticatedSave.status, 200, 'a valid signed session must be able to save settings');
  assert.deepEqual(await authenticatedSave.json(), {
    message: 'Saved. Redeploying…',
    commit: 'saved-commit-sha'
  });
  assert.equal(
    writtenConfig?.site?.description,
    'Updated through the authenticated settings test.',
    'the authenticated save must send the validated config to GitHub'
  );
  assert.equal(authenticatedSave.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(authenticatedSave.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(authenticatedSave.headers.get('x-frame-options'), 'DENY');

  // Omitted site.lang preservation when submitting 'en' on a config without site.lang
  const enLangForm = new FormData();
  for (const [key, value] of saveForm.entries()) enLangForm.set(key, value);
  enLangForm.set('site.lang', 'en');
  const enLangSave = await worker.fetch(
    new Request(`${origin}/api/settings`, {
      method: 'POST',
      headers: { accept: 'application/json', cookie, origin, 'sec-fetch-site': 'same-origin' },
      body: enLangForm
    }),
    env
  );
  assert.equal(enLangSave.status, 200);
  assert.equal('lang' in writtenConfig.site, false, 'omitted site.lang must stay omitted when submitting en');

  // When existing site.lang is set (e.g. zh-CN), submitting 'en' writes it explicitly.
  activeRemoteConfig = { ...currentConfig, site: { ...currentConfig.site, lang: 'zh-CN' } };
  const switchToEnSave = await worker.fetch(
    new Request(`${origin}/api/settings`, {
      method: 'POST',
      headers: { accept: 'application/json', cookie, origin, 'sec-fetch-site': 'same-origin' },
      body: enLangForm
    }),
    env
  );
  assert.equal(switchToEnSave.status, 200);
  assert.equal(writtenConfig.site.lang, 'en', 'existing site.lang must update to en when explicitly changed');
  activeRemoteConfig = currentConfig;

  const positiveForm = new FormData();
  for (const [key, value] of saveForm.entries()) {
    if (key !== 'features.hideQrCode') positiveForm.set(key, value);
  }
  positiveForm.set('site.lang', 'zh-CN');
  positiveForm.set('social.twitter', '@memoire_app');
  positiveForm.set('social.instagram', 'https://instagram.com/memoire.app');
  positiveForm.set('social.github', 'memoire-dev');
  positiveForm.set('features.usePositiveToggles', '1');
  positiveForm.set('features.qrCode', 'on');
  positiveForm.set('features.tags', 'on');
  const positiveSave = await worker.fetch(
    new Request(`${origin}/api/settings`, {
      method: 'POST',
      headers: { accept: 'application/json', cookie, origin, 'sec-fetch-site': 'same-origin' },
      body: positiveForm
    }),
    env
  );
  assert.equal(positiveSave.status, 200);
  assert.equal(writtenConfig?.site?.lang, 'zh-CN');
  assert.equal(writtenConfig?.features?.qrCode, true);
  assert.equal(writtenConfig?.features?.tags, true);
  assert.equal(writtenConfig?.features?.archive, false);

  const clearLangForm = new FormData();
  for (const [key, value] of positiveForm.entries()) clearLangForm.set(key, value);
  clearLangForm.set('site.lang', '');
  const clearLangSave = await worker.fetch(
    new Request(`${origin}/api/settings`, {
      method: 'POST',
      headers: { accept: 'application/json', cookie, origin, 'sec-fetch-site': 'same-origin' },
      body: clearLangForm
    }),
    env
  );
  assert.equal(clearLangSave.status, 200);
  assert.equal('lang' in writtenConfig.site, false, 'empty site.lang must delete next.site.lang');

  // GITHUB_REPOSITORY URL normalization
  const urlRepoSave = await worker.fetch(
    new Request(`${origin}/api/settings`, {
      method: 'POST',
      headers: { accept: 'application/json', cookie, origin, 'sec-fetch-site': 'same-origin' },
      body: saveForm
    }),
    { ...env, GITHUB_REPOSITORY: '  https://github.com/example/memoire.git  ' }
  );
  assert.equal(urlRepoSave.status, 200);
  assert.equal(
    lastGithubUrl,
    'https://api.github.com/repos/example/memoire/contents/site.config.json',
    'GITHUB_REPOSITORY URL and .git suffix must be normalized to owner/repo'
  );

  const invalidRepoSave = await worker.fetch(
    new Request(`${origin}/api/settings`, {
      method: 'POST',
      headers: { accept: 'application/json', cookie, origin, 'sec-fetch-site': 'same-origin' },
      body: saveForm
    }),
    { ...env, GITHUB_REPOSITORY: 'not-a-valid-repo' }
  );
  assert.equal(invalidRepoSave.status, 400, 'invalid GITHUB_REPOSITORY must be rejected');

  // 409 Conflict automatic SHA re-read & retry
  let getCalls = 0;
  let putCalls = 0;
  const seenShas = [];
  globalThis.fetch = async (_url, options = {}) => {
    const method = options.method || 'GET';
    if (method === 'GET') {
      getCalls += 1;
      return Response.json({
        sha: getCalls === 1 ? 'stale-sha' : 'fresh-sha',
        content: Buffer.from(`${JSON.stringify(currentConfig, null, 2)}\n`).toString('base64')
      });
    }
    putCalls += 1;
    const payload = JSON.parse(options.body);
    seenShas.push(payload.sha);
    if (putCalls === 1) {
      return new Response('conflict', { status: 409 });
    }
    return Response.json({ commit: { sha: 'retry-commit-sha' } });
  };
  const conflictRetrySave = await worker.fetch(
    new Request(`${origin}/api/settings`, {
      method: 'POST',
      headers: { accept: 'application/json', cookie, origin, 'sec-fetch-site': 'same-origin' },
      body: saveForm
    }),
    env
  );
  assert.equal(conflictRetrySave.status, 200, 'PUT 409 conflict must re-GET latest SHA and retry once');
  assert.deepEqual(await conflictRetrySave.json(), {
    message: 'Saved. Redeploying…',
    commit: 'retry-commit-sha'
  });
  assert.equal(getCalls, 2);
  assert.equal(putCalls, 2);
  assert.deepEqual(seenShas, ['stale-sha', 'fresh-sha']);

  // 409 Conflict with concurrently modified remote site.config.json must fail with 409 instead of clobbering
  let remoteChangedGets = 0;
  let remoteChangedPuts = 0;
  globalThis.fetch = async (_url, options = {}) => {
    const method = options.method || 'GET';
    if (method === 'GET') {
      remoteChangedGets += 1;
      const bodyConfig = remoteChangedGets === 1
        ? currentConfig
        : { ...currentConfig, site: { ...currentConfig.site, title: 'Concurrent Edit' } };
      return Response.json({
        sha: remoteChangedGets === 1 ? 'stale-sha' : 'concurrent-sha',
        content: Buffer.from(`${JSON.stringify(bodyConfig, null, 2)}\n`).toString('base64')
      });
    }
    remoteChangedPuts += 1;
    return new Response('conflict', { status: 409 });
  };
  const concurrentConflictSave = await worker.fetch(
    new Request(`${origin}/api/settings`, {
      method: 'POST',
      headers: { accept: 'application/json', cookie, origin, 'sec-fetch-site': 'same-origin' },
      body: saveForm
    }),
    env
  );
  assert.equal(concurrentConflictSave.status, 409, 'PUT 409 with changed remote config must return 409 without overwriting');
  assert.equal(remoteChangedGets, 2);
  assert.equal(remoteChangedPuts, 1);

  // Restore standard mock for validation tests
  globalThis.fetch = async (_url, options = {}) => {
    if ((options.method || 'GET') === 'GET') {
      return Response.json({
        sha: 'config-sha',
        content: Buffer.from(`${JSON.stringify(currentConfig, null, 2)}\n`).toString('base64')
      });
    }
    return Response.json({ commit: { sha: 'saved-commit-sha' } });
  };

  for (const [field, value] of [
    ['site.lang', 'invalid lang!'],
    ['site.description', 'x'.repeat(501)],
    ['social.twitter', 'too-long-or-hyphenated'],
    ['social.instagram', 'bad handle!'],
    ['social.github', '-leading-dash']
  ]) {
    const invalidForm = new FormData();
    for (const [key, entry] of saveForm.entries()) invalidForm.set(key, entry);
    invalidForm.set(field, value);
    const invalidResponse = await worker.fetch(
      new Request(`${origin}/api/settings`, {
        method: 'POST',
        headers: { accept: 'application/json', cookie, origin, 'sec-fetch-site': 'same-origin' },
        body: invalidForm
      }),
      env
    );
    assert.equal(invalidResponse.status, 400, `${field}=${value.slice(0, 20)} must be rejected`);
  }

  globalThis.fetch = async () => new Response('secret upstream trace', { status: 403 });
  const upstreamErrorResponse = await worker.fetch(
    new Request(`${origin}/api/settings`, {
      method: 'POST',
      headers: { accept: 'application/json', cookie, origin, 'sec-fetch-site': 'same-origin' },
      body: saveForm
    }),
    env
  );
  assert.equal(upstreamErrorResponse.status, 400);
  const upstreamErrorBody = await upstreamErrorResponse.json();
  assert.match(upstreamErrorBody.error, /HTTP 403/);
  assert.doesNotMatch(upstreamErrorBody.error, /secret upstream trace/);

  const { GITHUB_REPOSITORY: _omittedRepo, ...envWithoutRepo } = env;
  const missingRepoSave = await worker.fetch(
    new Request(`${origin}/api/settings`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        cookie,
        origin,
        'sec-fetch-site': 'same-origin'
      },
      body: new FormData()
    }),
    envWithoutRepo
  );
  assert.equal(missingRepoSave.status, 501, 'saveSettings must return 501 when GITHUB_REPOSITORY is omitted');
  assert.match((await missingRepoSave.json()).error, /Missing GITHUB_REPOSITORY/);
} finally {
  globalThis.fetch = originalFetch;
}

console.log('Settings authentication tests passed.');
