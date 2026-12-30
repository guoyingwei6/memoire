import type { Handle } from '@sveltejs/kit/hooks';
import { config } from '../moire.config';

const escapeAttr = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

const themeStyle = `color-scheme: ${config.colorScheme}; --page-bg: ${config.colors.background}; --text: ${config.colors.text}; --secondary: ${config.colors.secondary}; --accent: ${config.colors.link};`;

export const handle: Handle = ({ event, resolve }) =>
  resolve(event, {
    transformPageChunk: ({ html }) =>
      html
        .replace('%memoire.lang%', () => escapeAttr(config.lang))
        .replace('%memoire.dir%', () => (config.rtl ? 'rtl' : 'ltr'))
        .replace('%memoire.theme%', () => escapeAttr(themeStyle))
  });
