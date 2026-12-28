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
