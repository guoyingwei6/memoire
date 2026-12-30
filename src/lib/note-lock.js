/**
 * Encrypted payload for a password-protected note.
 *
 * @typedef {object} LockedPayload
 * @property {1} v Payload format version.
 * @property {'AES-256-GCM'} alg Symmetric algorithm.
 * @property {'PBKDF2-SHA256'} kdf Key derivation function.
 * @property {number} iter PBKDF2 iteration count.
 * @property {string} salt PBKDF2 salt, base64.
 * @property {string} iv AES-GCM initialization vector, base64.
 * @property {string} data Ciphertext followed by the 16-byte GCM tag, base64.
 */

export const LOCKED_SUMMARY = 'This note is encrypted. Enter the password to read it.';
export const LOCK_PASSWORD_ENV = 'MOIRE_NOTES_PASSWORD';

const PBKDF2_ITERATIONS = 310_000;
const MIN_PBKDF2_ITERATIONS = 100_000;
const MAX_PBKDF2_ITERATIONS = 2_000_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

/** @type {Map<string, Readonly<LockedPayload>>} */
const deterministicCache = new Map();

/** @param {string} value @returns {Uint8Array<ArrayBuffer>} */
function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** @param {Uint8Array<ArrayBuffer>} bytes @returns {string} */
function bytesToBase64(bytes) {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

/** @param {string} value @returns {Promise<string>} */
async function sha256Hex(value) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  let hex = '';
  for (let index = 0; index < digest.length; index += 1) {
    hex += digest[index].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Derive deterministic salt and IV bytes from password, seed, and plaintext via HMAC-SHA256.
 *
 * @param {string} password
 * @param {string} seed
 * @param {string} plaintext
 * @returns {Promise<{ salt: Uint8Array<ArrayBuffer>, iv: Uint8Array<ArrayBuffer> }>}
 */
async function deriveDeterministicSaltAndIv(password, seed, plaintext) {
  const encoder = new TextEncoder();
  const hmacKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign(
      'HMAC',
      hmacKey,
      encoder.encode(`memoire-lock-v1:${seed}\0${plaintext}`)
    )
  );
  return {
    salt: mac.slice(0, SALT_BYTES),
    iv: mac.slice(SALT_BYTES, SALT_BYTES + IV_BYTES)
  };
}

/**
 * Derive an AES-256-GCM key from a password.
 *
 * @param {string} password
 * @param {Uint8Array<ArrayBuffer>} salt
 * @param {number} iterations
 * @returns {Promise<CryptoKey>}
 */
async function deriveKey(password, salt, iterations) {
  // Copy into a fresh ArrayBuffer-backed view for maximum WebCrypto compatibility.
  const saltBytes = new Uint8Array(salt);
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypt rendered note HTML (or a JSON envelope string) with a password.
 * Runs on the server at build time, so static output only ever contains ciphertext.
 *
 * @param {string} plaintext
 * @param {string} password
 * @param {{ deterministicSeed?: string }} [options]
 * @returns {Promise<LockedPayload>}
 */
export async function encryptNoteHtml(plaintext, password, options = {}) {
  const seed = typeof options?.deterministicSeed === 'string' && options.deterministicSeed.length > 0
    ? options.deterministicSeed
    : '';
  let cacheKey = '';
  if (seed) {
    cacheKey = await sha256Hex(`${password}\0${seed}\0${plaintext}`);
    const cached = deterministicCache.get(cacheKey);
    if (cached) return { ...cached };
  }

  const { salt, iv } = seed
    ? await deriveDeterministicSaltAndIv(password, seed, plaintext)
    : {
        salt: crypto.getRandomValues(new Uint8Array(SALT_BYTES)),
        iv: crypto.getRandomValues(new Uint8Array(IV_BYTES))
      };
  const key = await deriveKey(password, salt, PBKDF2_ITERATIONS);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, new TextEncoder().encode(plaintext))
  );
  /** @type {LockedPayload} */
  const payload = {
    v: 1,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iter: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    data: bytesToBase64(ciphertext)
  };
  if (cacheKey) {
    deterministicCache.set(cacheKey, Object.freeze(payload));
    return { ...payload };
  }
  return payload;
}

/**
 * Decrypt a locked note payload into its HTML and optional encrypted metadata envelope.
 * Rejects invalid iteration counts and wrong passwords (GCM authentication failure).
 *
 * @param {LockedPayload} payload
 * @param {string} password
 * @returns {Promise<{ html: string, wordCount?: number, readingMinutes?: number, imageCount?: number, tags?: string[] }>}
 */
export async function decryptNoteEnvelope(payload, password) {
  if (!payload || payload.v !== 1 || !payload.salt || !payload.iv || !payload.data) {
    throw new Error('Invalid locked payload');
  }
  if (!Number.isInteger(payload.iter) || payload.iter < MIN_PBKDF2_ITERATIONS || payload.iter > MAX_PBKDF2_ITERATIONS) {
    throw new Error('Invalid PBKDF2 iteration count');
  }
  const key = await deriveKey(password, base64ToBytes(payload.salt), payload.iter);
  const iv = new Uint8Array(base64ToBytes(payload.iv));
  const data = new Uint8Array(base64ToBytes(payload.data));
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, tagLength: 128 },
    key,
    data
  );
  const text = new TextDecoder().decode(plaintext);
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && typeof parsed.html === 'string') {
        return {
          html: parsed.html,
          wordCount: parsed.wordCount ?? 0,
          readingMinutes: parsed.readingMinutes ?? 0,
          imageCount: parsed.imageCount ?? 0,
          tags: Array.isArray(parsed.tags) ? parsed.tags : []
        };
      }
    } catch {
      // Fall back to returning legacy raw HTML content verbatim.
    }
  }
  return { html: text };
}

/**
 * Decrypt a locked note payload with the supplied password. Rejects when the
 * password is wrong (GCM authentication failure).
 *
 * @param {LockedPayload} payload
 * @param {string} password
 * @returns {Promise<string>}
 */
export async function decryptNote(payload, password) {
  return (await decryptNoteEnvelope(payload, password)).html;
}
