const DEFAULT_BRANCH = 'main';
const CONFIG_PATH = 'site.config.json';
const SESSION_COOKIE = 'memoire_settings_session';
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const SESSION_CONTEXT = 'memoire-settings-session-v1';
const PBKDF2_ITERATIONS = 100_000;
const AUTH_DERIVE_SALT = 'memoire-settings-auth-v1';
const HMAC_DERIVE_SALT = 'memoire-settings-hmac-v1';
const MAX_BODY_BYTES = 64 * 1024;
const LOGIN_RATE_LIMIT_MAX_FAILURES = 10;
const LOGIN_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_RATE_LIMIT_MAX_IPS = 500;
const GITHUB_TIMEOUT_MS = 10_000;
const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=()';

const derivedSecretsCache = new Map();
const loginFailuresByIp = new Map();

class HttpError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/settings/login') {
      if (request.method === 'POST') return loginSettings(request, env);
      return methodNotAllowed('Use POST to sign in.', 'POST');
    }
    if (url.pathname === '/api/settings/logout') {
      if (request.method === 'POST') return logoutSettings(request);
      return methodNotAllowed('Use POST to sign out.', 'POST');
    }
    if (url.pathname === '/api/settings/session') {
      if (request.method === 'GET') return settingsSession(request, env);
      return methodNotAllowed('Use GET to check the settings session.', 'GET');
    }
    if (url.pathname === '/api/settings') {
      if (request.method === 'POST') return saveSettings(request, env);
      return methodNotAllowed('Use POST to save settings.', 'POST');
    }
    if (url.pathname.startsWith('/api/settings/')) {
      return json({ error: 'Settings endpoint not found.' }, 404);
    }
    const response = await env.ASSETS.fetch(request);
    return withResponseHeaders(url.pathname, response);
  }
};

function methodNotAllowed(error, allow) {
  const response = json({ error }, 405);
  response.headers.set('allow', allow);
  return response;
}

function applySecurityHeaders(headers) {
  if (!headers.has('x-content-type-options')) {
    headers.set('x-content-type-options', 'nosniff');
  }
  if (!headers.has('referrer-policy')) {
    headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  }
  if (!headers.has('x-frame-options')) {
    headers.set('x-frame-options', 'DENY');
  }
  if (!headers.has('permissions-policy')) {
    headers.set('permissions-policy', PERMISSIONS_POLICY);
  }
}

function withResponseHeaders(pathname, response) {
  const headers = new Headers(response.headers);
  applySecurityHeaders(headers);
  if (response.ok && pathname.startsWith('/_app/immutable/')) {
    headers.set('cache-control', 'public, max-age=31536000, immutable');
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

async function saveSettings(request, env = {}) {
  const wantsHtml = acceptsHtml(request);
  if (!isSameOriginMutation(request)) {
    return settingsResponse(request, wantsHtml, { error: 'Cross-origin settings requests are not allowed.' }, 403);
  }
  try {
    const token = env.GITHUB_TOKEN;
    const password = env.SETTINGS_PASSWORD;
    const rawRepository = String(env.GITHUB_REPOSITORY || '').trim();
    const branch = env.GITHUB_BRANCH || DEFAULT_BRANCH;

    if (!password) {
      return settingsResponse(request, wantsHtml, { error: 'Settings API is not configured. Missing SETTINGS_PASSWORD.' }, 501);
    }
    if (!(await hasValidSettingsSession(request, password))) {
      return settingsResponse(request, wantsHtml, { error: 'Your settings session has expired. Sign in again.' }, 401);
    }
    if (!token) {
      return settingsResponse(request, wantsHtml, { error: 'Settings API is not configured. Missing GITHUB_TOKEN.' }, 501);
    }
    if (!rawRepository) {
      return settingsResponse(request, wantsHtml, { error: 'Settings API is not configured. Missing GITHUB_REPOSITORY.' }, 501);
    }

    const repository = normalizeRepository(rawRepository);
    const form = await readBoundedFormData(request);

    let current = await readConfig({ repository, branch, token });
    const initialConfigContent = `${JSON.stringify(current.config, null, 2)}\n`;
    let next = updateConfig(current.config, form);
    let content = `${JSON.stringify(next, null, 2)}\n`;

    if (content === initialConfigContent) {
      return settingsResponse(request, wantsHtml, {
        message: 'No settings changed.',
        commit: current.sha
      });
    }

    let result;
    try {
      result = await writeConfig({
        repository,
        branch,
        token,
        sha: current.sha,
        content,
        message: 'Update site settings'
      });
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 409) throw error;
      current = await readConfig({ repository, branch, token });
      const latestConfigContent = `${JSON.stringify(current.config, null, 2)}\n`;
      if (latestConfigContent !== initialConfigContent) {
        throw new HttpError('Settings changed remotely while you were editing. Reload /settings/ and try again.', 409);
      }
      result = await writeConfig({
        repository,
        branch,
        token,
        sha: current.sha,
        content,
        message: 'Update site settings'
      });
    }

    return settingsResponse(request, wantsHtml, {
      message: 'Saved. Redeploying…',
      commit: result.commit?.sha || null
    });
  } catch (error) {
    if (error instanceof HttpError && error.status === 413) {
      return json({ error: error.message }, 413);
    }
    if (error instanceof HttpError && error.status === 409) {
      return settingsResponse(request, wantsHtml, { error: error.message }, 409);
    }
    const message = error instanceof Error ? error.message : 'Unknown settings error.';
    return settingsResponse(request, wantsHtml, { error: message }, 400);
  }
}

async function loginSettings(request, env = {}) {
  const wantsHtml = acceptsHtml(request);
  if (!isSameOriginMutation(request)) {
    return loginResponse(request, wantsHtml, { error: 'Cross-origin settings requests are not allowed.' }, 403);
  }
  const password = env.SETTINGS_PASSWORD;
  if (!password) {
    return loginResponse(request, wantsHtml, { error: 'Settings login is not configured.' }, 501);
  }

  const clientIp = (request.headers.get('cf-connecting-ip') || '').trim();
  const retryAfter = getRateLimitRetryAfter(clientIp);
  if (retryAfter > 0) {
    const response = json({ error: 'Too many failed sign-in attempts. Try again later.' }, 429);
    response.headers.set('retry-after', String(retryAfter));
    return response;
  }

  try {
    const form = await readBoundedFormData(request);
    const candidate = String(form.get('settingsPassword') || '');
    const [expected, actual] = await Promise.all([
      deriveSecrets(password),
      deriveAuthDigest(candidate)
    ]);
    if (!constantTimeEqual(actual, expected.authDigest)) {
      recordLoginFailure(clientIp);
      return loginResponse(request, wantsHtml, { error: 'Incorrect password.' }, 401);
    }

    clearLoginFailures(clientIp);
    const session = await createSettingsSession(String(password));
    return loginResponse(
      request,
      wantsHtml,
      { authenticated: true },
      200,
      settingsSessionCookie(session)
    );
  } catch (error) {
    if (error instanceof HttpError && error.status === 413) {
      return json({ error: error.message }, 413);
    }
    return loginResponse(request, wantsHtml, { error: 'Unable to sign in.' }, 400);
  }
}

function logoutSettings(request) {
  if (!isSameOriginMutation(request)) {
    return json({ error: 'Cross-origin settings requests are not allowed.' }, 403);
  }
  const response = json({ authenticated: false }, 200);
  response.headers.set('set-cookie', expiredSessionCookie());
  return response;
}

async function settingsSession(request, env = {}) {
  const password = env.SETTINGS_PASSWORD;
  if (!password) return json({ error: 'Settings login is not configured.' }, 501);
  const authenticated = await hasValidSettingsSession(request, String(password));
  return json({ authenticated }, authenticated ? 200 : 401);
}

async function createSettingsSession(secret) {
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const nonce = crypto.randomUUID().replaceAll('-', '');
  const payload = `${expiresAt}.${nonce}`;
  const signature = await signSession(payload, secret);
  return `${payload}.${signature}`;
}

async function hasValidSettingsSession(request, secret) {
  const values = readSessionCookies(request.headers.get('cookie'));
  if (values.length === 0) return false;
  const nowSeconds = Math.floor(Date.now() / 1000);
  for (const value of values) {
    const parts = value.split('.');
    if (parts.length !== 3) continue;

    const [expiresAtText, nonce, signature] = parts;
    if (!/^\d+$/.test(expiresAtText) || !/^[a-f0-9]{32}$/i.test(nonce) || !signature) continue;
    const expiresAt = Number(expiresAtText);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= nowSeconds) continue;

    const payload = `${expiresAtText}.${nonce}`;
    if (await verifySession(payload, signature, secret)) return true;
  }
  return false;
}

async function signSession(payload, secret) {
  const { hmacKey } = await deriveSecrets(secret);
  const signature = await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(`${SESSION_CONTEXT}:${payload}`));
  return base64UrlEncode(new Uint8Array(signature));
}

async function verifySession(payload, signature, secret) {
  let bytes;
  try {
    bytes = base64UrlDecode(signature);
  } catch {
    return false;
  }
  const { hmacKey } = await deriveSecrets(secret);
  return crypto.subtle.verify(
    'HMAC',
    hmacKey,
    bytes,
    new TextEncoder().encode(`${SESSION_CONTEXT}:${payload}`)
  );
}

async function deriveSecrets(secret) {
  const text = String(secret);
  const cacheKey = await sha256Hex(text);
  const cached = derivedSecretsCache.get(cacheKey);
  if (cached) return cached;

  const encoder = new TextEncoder();
  const promise = (async () => {
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      encoder.encode(text),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const [authBits, hmacBits] = await Promise.all([
      crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(AUTH_DERIVE_SALT), iterations: PBKDF2_ITERATIONS },
        keyMaterial,
        256
      ),
      crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(HMAC_DERIVE_SALT), iterations: PBKDF2_ITERATIONS },
        keyMaterial,
        256
      )
    ]);
    const authDigest = new Uint8Array(authBits);
    const hmacKey = await crypto.subtle.importKey(
      'raw',
      hmacBits,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify']
    );
    return { authDigest, hmacKey };
  })();

  if (derivedSecretsCache.size >= 16) {
    const oldestKey = derivedSecretsCache.keys().next().value;
    if (oldestKey !== undefined) derivedSecretsCache.delete(oldestKey);
  }
  derivedSecretsCache.set(cacheKey, promise);
  try {
    return await promise;
  } catch (error) {
    derivedSecretsCache.delete(cacheKey);
    throw error;
  }
}

async function deriveAuthDigest(candidate) {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(String(candidate)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(AUTH_DERIVE_SALT), iterations: PBKDF2_ITERATIONS },
    keyMaterial,
    256
  );
  return new Uint8Array(bits);
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqual(left, right) {
  const leftBytes = left instanceof Uint8Array ? left : new Uint8Array(left);
  const rightBytes = right instanceof Uint8Array ? right : new Uint8Array(right);
  if (leftBytes.byteLength !== rightBytes.byteLength) return false;
  if (typeof crypto?.subtle?.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(leftBytes, rightBytes);
  }
  let difference = 0;
  for (let index = 0; index < leftBytes.byteLength; index += 1) {
    difference |= leftBytes[index] ^ rightBytes[index];
  }
  return difference === 0;
}

function pruneFailures(timestamps, now) {
  const cutoff = now - LOGIN_RATE_LIMIT_WINDOW_MS;
  let start = 0;
  while (start < timestamps.length && timestamps[start] <= cutoff) start += 1;
  return start > 0 ? timestamps.slice(start) : timestamps;
}

function getRateLimitRetryAfter(ip, now = Date.now()) {
  if (!ip) return 0;
  const existing = loginFailuresByIp.get(ip);
  if (!existing) return 0;
  const active = pruneFailures(existing, now);
  if (active.length === 0) {
    loginFailuresByIp.delete(ip);
    return 0;
  }
  if (active !== existing) loginFailuresByIp.set(ip, active);
  if (active.length < LOGIN_RATE_LIMIT_MAX_FAILURES) return 0;
  const retryMs = active[0] + LOGIN_RATE_LIMIT_WINDOW_MS - now;
  return Math.max(1, Math.ceil(retryMs / 1000));
}

function recordLoginFailure(ip, now = Date.now()) {
  if (!ip) return;
  const existing = loginFailuresByIp.get(ip);
  const active = existing ? pruneFailures(existing, now) : [];
  active.push(now);
  if (loginFailuresByIp.has(ip)) {
    loginFailuresByIp.delete(ip);
  } else if (loginFailuresByIp.size >= LOGIN_RATE_LIMIT_MAX_IPS) {
    for (const [key, list] of loginFailuresByIp) {
      if (pruneFailures(list, now).length === 0) loginFailuresByIp.delete(key);
    }
    if (loginFailuresByIp.size >= LOGIN_RATE_LIMIT_MAX_IPS) {
      const oldestIp = loginFailuresByIp.keys().next().value;
      if (oldestIp !== undefined) loginFailuresByIp.delete(oldestIp);
    }
  }
  loginFailuresByIp.set(ip, active);
}

function clearLoginFailures(ip) {
  if (!ip) return;
  loginFailuresByIp.delete(ip);
}

async function readBoundedFormData(request) {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader.trim());
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      throw new HttpError('Request body is too large.', 413);
    }
  }
  if (!request.body) return new FormData();
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        throw new HttpError('Request body is too large.', 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const headers = new Headers();
  const contentType = request.headers.get('content-type');
  if (contentType) headers.set('content-type', contentType);
  return new Response(buffer, { headers }).formData();
}

function readSessionCookies(cookieHeader) {
  const values = [];
  for (const part of String(cookieHeader || '').split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === SESSION_COOKIE) {
      const value = part.slice(separator + 1).trim();
      if (value) values.push(value);
    }
  }
  return values;
}

function settingsSessionCookie(value) {
  return `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/api/settings; Max-Age=${SESSION_TTL_SECONDS}`;
}

function expiredSessionCookie() {
  return `${SESSION_COOKIE}=; Max-Age=0; HttpOnly; Secure; SameSite=Strict; Path=/api/settings`;
}

function isSameOriginMutation(request) {
  const requestOrigin = new URL(request.url).origin;
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  return origin === requestOrigin && (!fetchSite || fetchSite === 'same-origin');
}

function normalizeRepository(raw) {
  let value = String(raw || '').trim();
  if (!value) return '';
  value = value.replace(/^https:\/\/github\.com\//i, '');
  value = value.replace(/\/+$/, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  const match = value.match(/^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/);
  if (!match || match[2] === '.' || match[2] === '..') {
    throw new Error('Invalid GITHUB_REPOSITORY setting. Expected owner/repo.');
  }
  return value;
}

function updateConfig(config, form) {
  const next = structuredClone(config);
  next.site = object(next.site, 'site');
  next.social = object(next.social, 'social');
  next.colors = object(next.colors, 'colors');
  next.features = object(next.features, 'features');
  next.navigation = Array.isArray(next.navigation) ? next.navigation : [];

  next.site.title = requiredText(form, 'site.title');
  next.site.author = requiredText(form, 'site.author');
  next.site.description = requiredText(form, 'site.description');
  next.site.domain = siteUrl(requiredText(form, 'site.domain'));
  next.site.logoEmoji = requiredText(form, 'site.logoEmoji');
  if (form.has('site.lang')) {
    const hadLang = Object.prototype.hasOwnProperty.call(config.site || {}, 'lang') && Boolean(config.site.lang);
    const lang = optionalLang(form, 'site.lang');
    if (!lang || (!hadLang && lang.toLowerCase() === 'en')) {
      delete next.site.lang;
    } else {
      next.site.lang = lang;
    }
  }
  next.site.rtl = checked(form, 'site.rtl');

  next.social.twitter = optionalProfile(form, 'social.twitter', /^[A-Za-z\d_]{1,15}$/);
  next.social.instagram = optionalProfile(form, 'social.instagram', /^[A-Za-z\d._]{1,30}$/);
  next.social.github = optionalProfile(form, 'social.github', /^(?!-)[A-Za-z\d-]{1,39}(?<!-)$/);
  next.social.youtube = optionalUrl(form, 'social.youtube');
  next.social.mastodon = optionalUrl(form, 'social.mastodon');
  next.social.email = optionalEmail(form, 'social.email');

  next.colors.background = color(requiredText(form, 'colors.background'), 'Background color');
  next.colors.text = color(requiredText(form, 'colors.text'), 'Text color');
  next.colors.secondary = color(requiredText(form, 'colors.secondary'), 'Secondary text color');
  next.colors.link = color(requiredText(form, 'colors.link'), 'Link color');

  if (form.has('features.usePositiveToggles')) {
    next.features.qrCode = checked(form, 'features.qrCode');
    next.features.tags = checked(form, 'features.tags');
    next.features.archive = checked(form, 'features.archive');
  } else {
    next.features.qrCode = !checked(form, 'features.hideQrCode');
    next.features.tags = !checked(form, 'features.hideTags');
    next.features.archive = !checked(form, 'features.hideArchive');
  }
  next.features.folderName = checked(form, 'features.folderName');
  next.features.previousNext = checked(form, 'features.previousNext');
  next.features.footer = checked(form, 'features.footer');
  next.features.metadata = checked(form, 'features.metadata');

  validateNavigation(next.navigation);
  return next;
}

async function readConfig({ repository, branch, token }) {
  const url = `https://api.github.com/repos/${repository}/contents/${CONFIG_PATH}?ref=${encodeURIComponent(branch)}`;
  const response = await github(url, { token });
  const payload = await response.json();
  if (!payload.sha || !payload.content) throw new Error('GitHub did not return site.config.json content.');
  const decoded = decodeBase64(String(payload.content).replace(/\s+/g, ''));
  return { config: JSON.parse(decoded), sha: payload.sha };
}

async function writeConfig({ repository, branch, token, sha, content, message }) {
  const url = `https://api.github.com/repos/${repository}/contents/${CONFIG_PATH}`;
  const response = await github(url, {
    token,
    method: 'PUT',
    body: JSON.stringify({
      message,
      content: encodeBase64(content),
      sha,
      branch
    })
  });
  return response.json();
}

async function github(url, { token, method = 'GET', body } = {}) {
  const maxAttempts = method === 'GET' ? 2 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'user-agent': 'memoire-settings'
        },
        body,
        signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS)
      });
    } catch (error) {
      if (attempt < maxAttempts) continue;
      const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      throw new Error(
        isTimeout
          ? 'GitHub API request timed out. Please try again.'
          : 'GitHub API network request failed. Please try again.'
      );
    }
    if (response.ok) return response;
    if (
      method === 'GET'
      && attempt < maxAttempts
      && (response.status === 502 || response.status === 503 || response.status === 504)
    ) {
      continue;
    }
    throw new HttpError(
      `GitHub API request failed (HTTP ${response.status}). Verify GITHUB_TOKEN permissions and repository settings.`,
      response.status
    );
  }
}

function object(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Invalid ${name} settings.`);
  }
  return value;
}

function requiredText(form, name) {
  const value = optionalText(form, name);
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function optionalText(form, name) {
  const value = String(form.get(name) || '').trim();
  if (value.length > 500) throw new Error(`${name} must be 500 characters or fewer.`);
  return value;
}

function optionalLang(form, name) {
  const value = optionalText(form, name);
  if (!value) return '';
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(value)) {
    throw new Error(`${name} must be a valid BCP 47 language tag.`);
  }
  return value;
}

function optionalProfile(form, name, usernamePattern) {
  const value = optionalText(form, name);
  if (!value) return '';
  if (/^https:\/\//i.test(value)) return optionalUrl(form, name);
  if (/^[a-z][a-z\d+.-]*:/i.test(value) || value.includes('/')) {
    throw new Error(`${name} must be a username or complete https URL.`);
  }
  const username = value.replace(/^@/, '');
  if (!usernamePattern.test(username)) {
    throw new Error(`${name} contains an invalid username.`);
  }
  return value;
}

function checked(form, name) {
  return form.has(name);
}

function siteUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Site domain must be a complete https URL.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Site domain must be an https URL without credentials, query, or hash.');
  }
  const pathname = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '');
  return `${url.origin}${pathname}`;
}

function optionalUrl(form, name) {
  const value = optionalText(form, name);
  if (!value) return '';
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be a complete https URL.`);
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error(`${name} must be an https URL without credentials.`);
  }
  return url.href.replace(/\/$/, '');
}

function optionalEmail(form, name) {
  const value = optionalText(form, name).replace(/^mailto:/i, '');
  if (!value) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error(`${name} must be a valid public email address.`);
  return value;
}

function color(value, label) {
  const normalized = value.trim();
  if (!/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(normalized)) {
    throw new Error(`${label} must be a 3, 4, 6, or 8 digit hex color.`);
  }
  return normalized;
}

function validateNavigation(navigation) {
  if (!Array.isArray(navigation) || navigation.length === 0) throw new Error('navigation must remain a non-empty array.');
}

function json(body, status = 200) {
  const headers = new Headers({
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8'
  });
  applySecurityHeaders(headers);
  return new Response(JSON.stringify(body, null, 2), { status, headers });
}

function acceptsHtml(request) {
  const accept = request.headers.get('accept') || '';
  return accept.includes('text/html');
}

function settingsResponse(request, wantsHtml, body, status = 200) {
  if (!wantsHtml) return json(body, status);
  const url = new URL('/settings/', request.url);
  if (body.error) {
    url.searchParams.set('error', String(body.error));
  } else {
    url.searchParams.set('saved', '1');
    if (body.commit) url.searchParams.set('commit', String(body.commit));
  }
  const headers = new Headers({
    'cache-control': 'no-store',
    location: url.toString()
  });
  applySecurityHeaders(headers);
  return new Response(null, { status: 303, headers });
}

function loginResponse(request, wantsHtml, body, status = 200, cookie = '') {
  if (!wantsHtml) {
    const response = json(body, status);
    if (cookie) response.headers.set('set-cookie', cookie);
    return response;
  }

  const url = new URL('/settings/', request.url);
  if (body.error) url.searchParams.set('loginError', String(body.error));
  const headers = new Headers({
    'cache-control': 'no-store',
    location: url.toString()
  });
  applySecurityHeaders(headers);
  if (cookie) headers.set('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
}

function encodeBase64(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.slice(index, index + 0x8000));
  }
  return btoa(binary);
}

function decodeBase64(value) {
  const binary = atob(value);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function base64UrlEncode(bytes) {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.slice(index, index + 0x8000));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function base64UrlDecode(value) {
  const normalized = value.replaceAll('-', '+').replaceAll('_', '/');
  const padding = '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(`${normalized}${padding}`);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
