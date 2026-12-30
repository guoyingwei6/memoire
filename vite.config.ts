import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { parseIndexNoteConfiguration } from './src/lib/config/index-note.js';

const base = (process.env.BASE_PATH || '').replace(/\/+$/, '');

const rootIndexPath = fileURLToPath(new URL('./content/index.md', import.meta.url));
const virtualRootConfig = 'virtual:moire-root-index';
const resolvedVirtualRootConfig = `\0${virtualRootConfig}`;

const siteConfigPath = fileURLToPath(new URL('./site.config.json', import.meta.url));
const virtualSiteSettings = 'virtual:moire-site-settings';
const resolvedVirtualSiteSettings = `\0${virtualSiteSettings}`;

type JsonObject = Record<string, unknown>;

const invalid = (path: string, expectation: string): never => {
  throw new Error(`Invalid site.config.json: ${path} ${expectation}`);
};

const objectAt = (value: unknown, path: string): JsonObject => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return invalid(path, 'must be an object');
  }
  return value as JsonObject;
};

const stringAt = (object: JsonObject, key: string, path: string): string => {
  const value = object[key];
  if (typeof value !== 'string') return invalid(`${path}.${key}`, 'must be a string');
  return value.trim();
};

const requiredStringAt = (object: JsonObject, key: string, path: string): string => {
  const value = stringAt(object, key, path);
  if (!value) return invalid(`${path}.${key}`, 'must not be empty');
  return value;
};

const booleanAt = (object: JsonObject, key: string, path: string): boolean => {
  const value = object[key];
  if (typeof value !== 'boolean') return invalid(`${path}.${key}`, 'must be true or false');
  return value;
};

const optionalLangAt = (object: JsonObject, key: string, path: string): string => {
  const value = object[key];
  if (value === undefined) return 'en';
  if (typeof value !== 'string') return invalid(`${path}.${key}`, 'must be a string');
  const trimmed = value.trim();
  if (!trimmed) return 'en';
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(trimmed)) {
    return invalid(`${path}.${key}`, 'must be a valid BCP 47 language tag');
  }
  return trimmed;
};

const colorSchemeFromBackground = (hex: string): 'light' | 'dark' => {
  const raw = hex.slice(1);
  const expanded = raw.length === 3 || raw.length === 4
    ? [...raw].map((char) => char + char).join('')
    : raw;
  const alpha = expanded.length === 8 ? Number.parseInt(expanded.slice(6, 8), 16) / 255 : 1;
  if (alpha < 0.85) return 'light';
  const linear = (channel: number) => {
    const normalized = channel / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  const r = Number.parseInt(expanded.slice(0, 2), 16);
  const g = Number.parseInt(expanded.slice(2, 4), 16);
  const b = Number.parseInt(expanded.slice(4, 6), 16);
  const luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  return luminance < 0.35 ? 'dark' : 'light';
};

const normalizeHttpsUrl = (value: string, path: string): string => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return invalid(path, 'must be a valid https URL');
  }

  if (url.protocol !== 'https:' || url.username || url.password) {
    return invalid(path, 'must be an https URL without embedded credentials');
  }
  return url.href.replace(/\/$/, '');
};

const normalizeSiteUrl = (value: string): string => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return invalid('site.domain', 'must be a complete https URL');
  }

  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    return invalid('site.domain', 'must be an https URL without credentials, query, or hash');
  }

  const pathname = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '');
  return `${url.origin}${pathname}`;
};

const normalizeProfile = (
  value: string,
  path: string,
  host: string,
  usernamePattern: RegExp
): string => {
  if (!value) return '';
  if (/^https:\/\//i.test(value)) return normalizeHttpsUrl(value, path);
  if (/^[a-z][a-z\d+.-]*:/i.test(value) || value.includes('/')) {
    return invalid(path, 'must be a username or complete https URL');
  }

  const username = value.replace(/^@/, '');
  if (!usernamePattern.test(username)) return invalid(path, 'contains an invalid username');
  return `https://${host}/${username}`;
};

const normalizeOptionalHttpsUrl = (value: string, path: string): string => (
  value ? normalizeHttpsUrl(value, path) : ''
);

const normalizeEmail = (value: string): string => {
  if (!value) return '';
  const address = value.replace(/^mailto:/i, '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    return invalid('social.email', 'must be a public email address');
  }
  return address;
};

const colorAt = (object: JsonObject, key: string): string => {
  const value = requiredStringAt(object, key, 'colors');
  if (!/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)) {
    return invalid(`colors.${key}`, 'must be a 3, 4, 6, or 8 digit hex color');
  }
  return value;
};

const navigationAt = (value: unknown) => {
  if (!Array.isArray(value) || value.length === 0) {
    return invalid('navigation', 'must be a non-empty array');
  }

  const seen = new Set<string>();
  return value.map((entry, index) => {
    const path = `navigation[${index}]`;
    const item = objectAt(entry, path);
    const label = requiredStringAt(item, 'label', path);
    const icon = requiredStringAt(item, 'icon', path);
    const href = requiredStringAt(item, 'href', path);

    if (!href.startsWith('/') || href.startsWith('//') || href.includes('\\') || /[?#]/.test(href)) {
      return invalid(`${path}.href`, 'must be a local path beginning with one slash and without query or hash');
    }

    const segments = href.split('/').filter(Boolean);
    if (segments.some((segment) => segment === '.' || segment === '..')) {
      return invalid(`${path}.href`, 'must not contain dot path segments');
    }

    const normalized = href === '/' ? '/' : `/${segments.join('/')}${href.endsWith('/') ? '/' : ''}`;
    if (seen.has(normalized)) return invalid(`${path}.href`, 'must be unique');
    seen.add(normalized);
    return { label, icon, href: normalized };
  });
};

const validateSiteSettings = (value: unknown) => {
  const root = objectAt(value, 'root');
  const site = objectAt(root.site, 'site');
  const social = objectAt(root.social, 'social');
  const colors = objectAt(root.colors, 'colors');
  const features = objectAt(root.features, 'features');

  const validatedColors = {
    background: colorAt(colors, 'background'),
    text: colorAt(colors, 'text'),
    secondary: colorAt(colors, 'secondary'),
    link: colorAt(colors, 'link')
  };

  return {
    settings: {
      site: {
        title: requiredStringAt(site, 'title', 'site'),
        author: requiredStringAt(site, 'author', 'site'),
        description: requiredStringAt(site, 'description', 'site'),
        domain: normalizeSiteUrl(requiredStringAt(site, 'domain', 'site')),
        logoEmoji: requiredStringAt(site, 'logoEmoji', 'site'),
        lang: optionalLangAt(site, 'lang', 'site'),
        rtl: booleanAt(site, 'rtl', 'site')
      },
      social: {
        twitter: normalizeProfile(stringAt(social, 'twitter', 'social'), 'social.twitter', 'twitter.com', /^[A-Za-z\d_]{1,15}$/),
        instagram: normalizeProfile(stringAt(social, 'instagram', 'social'), 'social.instagram', 'instagram.com', /^[A-Za-z\d._]{1,30}$/),
        github: normalizeProfile(stringAt(social, 'github', 'social'), 'social.github', 'github.com', /^(?!-)[A-Za-z\d-]{1,39}(?<!-)$/),
        youtube: normalizeOptionalHttpsUrl(stringAt(social, 'youtube', 'social'), 'social.youtube'),
        mastodon: normalizeOptionalHttpsUrl(stringAt(social, 'mastodon', 'social'), 'social.mastodon'),
        email: normalizeEmail(stringAt(social, 'email', 'social'))
      },
      colors: validatedColors,
      navigation: navigationAt(root.navigation),
      features: {
        qrCode: booleanAt(features, 'qrCode', 'features'),
        tags: booleanAt(features, 'tags', 'features'),
        archive: booleanAt(features, 'archive', 'features'),
        previousNext: booleanAt(features, 'previousNext', 'features'),
        footer: booleanAt(features, 'footer', 'features'),
        metadata: booleanAt(features, 'metadata', 'features'),
        folderName: booleanAt(features, 'folderName', 'features')
      }
    },
    colorScheme: colorSchemeFromBackground(validatedColors.background)
  };
};

function siteSettingsConfigPlugin(): Plugin {
  return {
    name: 'moire-site-settings-config',
    resolveId(id) {
      return id === virtualSiteSettings ? resolvedVirtualSiteSettings : null;
    },
    load(id) {
      if (id !== resolvedVirtualSiteSettings) return null;
      if (!existsSync(siteConfigPath)) {
        throw new Error('Missing site.config.json.');
      }
      this.addWatchFile(siteConfigPath);
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(siteConfigPath, 'utf8'));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Invalid site.config.json: ${message}`);
      }
      const { settings, colorScheme } = validateSiteSettings(parsed);
      return [
        `export const colorScheme = ${JSON.stringify(colorScheme)};`,
        `export default ${JSON.stringify(settings)};`
      ].join('\n');
    }
  };
}

function rootIndexConfigPlugin(): Plugin {
  return {
    name: 'moire-root-index-config',
    resolveId(id) {
      return id === virtualRootConfig ? resolvedVirtualRootConfig : null;
    },
    load(id) {
      if (id !== resolvedVirtualRootConfig) return null;
      if (!existsSync(rootIndexPath)) {
        throw new Error('Missing generated content/index.md; run "pnpm run notes:prepare" first.');
      }
      this.addWatchFile(rootIndexPath);
      const { menu, properties, issues } = parseIndexNoteConfiguration(readFileSync(rootIndexPath, 'utf8'));
      const hiddenKeys = new Set(['password', '密码', 'locked', '锁定', 'private']);
      const publicProperties = Object.fromEntries(
        Object.entries(properties).filter(([key]) => !hiddenKeys.has(key))
      );
      return `export default ${JSON.stringify({ menu, properties: publicProperties, issues })};`;
    }
  };
}

export default defineConfig({
  plugins: [
    siteSettingsConfigPlugin(),
    rootIndexConfigPlugin(),
    sveltekit({
      adapter: adapter({ fallback: '404.html' }),
      prerender: {
        entries: ['*', '/search.json'],
        handleUnseenRoutes: ({ routes }) => {
          const unexpected = routes.filter((route) => route !== '/tags/[tag]');
          if (unexpected.length) {
            throw new Error(`Unprerendered routes: ${unexpected.join(', ')}`);
          }
        }
      },
      paths: {
        base: base as '' | `/${string}`,
        relative: false
      }
    })
  ],
  server: {
    fs: {
      allow: ['.']
    }
  }
});
