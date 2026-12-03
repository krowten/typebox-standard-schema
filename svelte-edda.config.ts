import { defineConfig } from 'svelte-edda'

const repository = 'https://github.com/krowten/typebox-standard-schema'

export default defineConfig({
  title: 'typebox-standard-schema',
  description:
    'Make every TypeBox 1.x schema a Standard Schema validator for tRPC, Hono, Elysia and TanStack Form, with readOnly/writeOnly projections and JSON Schema.',
  // `dist/` is the package build.
  outDir: 'dist-docs',
  publicDir: 'docs/_public',
  css: 'docs/_theme/theme.css',
  base: '/typebox-standard-schema/',
  site: 'https://krowten.github.io',
  repository,
  ogImage: 'og.png',
  nav: [
    { text: 'Docs', link: 'introduction.md' },
    { text: 'npm', link: 'https://www.npmjs.com/package/typebox-standard-schema' },
  ],
  sidebar: [
    {
      text: 'Guide',
      items: ['introduction.md', 'getting-started.md', 'tutorial.md', 'projections.md', 'composing.md', 'recursive.md', 'validation.md', 'custom-formats.md', 'adopting.md'],
    },
    {
      text: 'Frameworks',
      items: ['integrations.md', 'hono.md', 'trpc.md', 'elysia.md', 'sveltekit.md', 'tanstack-form.md', 'react-hook-form.md'],
    },
    { text: 'Ecosystem', items: ['json-schema.md', 'comparison.md'] },
    { text: 'Reference', items: ['api.md'] },
  ],
  head: page => page.slug === ''
    ? [`<script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'SoftwareSourceCode',
        'name': 'typebox-standard-schema',
        'url': page.url,
        'codeRepository': repository,
        'programmingLanguage': 'TypeScript',
        'runtimePlatform': ['Bun', 'Node.js'],
        'license': 'https://opensource.org/licenses/MIT',
        'author': { '@type': 'Person', 'name': 'krowten', 'url': 'https://github.com/krowten' },
      })}</script>`]
    : [],
})
