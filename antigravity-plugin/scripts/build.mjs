import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distDir = resolve(rootDir, 'dist')
const sidecarDistDir = resolve(rootDir, 'sidecars/backlinks_console/dist')

rmSync(distDir, { recursive: true, force: true })
mkdirSync(distDir, { recursive: true })
rmSync(sidecarDistDir, { recursive: true, force: true })
mkdirSync(sidecarDistDir, { recursive: true })

const dshShimPlugin = {
  name: 'dsh-shims',
  setup(build) {
    build.onResolve({ filter: /^@deepseek-ai\/dsh-llm$/ }, () => ({
      path: resolve(rootDir, 'src/shims/dsh-llm.ts'),
    }))
    build.onResolve({ filter: /^@deepseek-ai\/dsh-home-paths$/ }, () => ({
      path: resolve(rootDir, 'src/shims/dsh-home-paths.ts'),
    }))
  },
}

// 1. Build self-contained MCP App HTML (`dist/console.html`)
const uiBundle = await esbuild.build({
  entryPoints: [resolve(rootDir, 'src/ui/app.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  minify: true,
})

const uiJs = uiBundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
const uiCss = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8')
const uiTemplate = readFileSync(resolve(rootDir, 'src/ui/template.html'), 'utf8')

const singleFileHtml = uiTemplate
  .replace('/* __INLINE_STYLES__ */', () => uiCss)
  .replace('// __INLINE_SCRIPT__', () => uiJs)

writeFileSync(resolve(distDir, 'console.html'), singleFileHtml, 'utf8')

// 2. Build standalone MCP Server (`dist/mcp-server.cjs`)
await esbuild.build({
  entryPoints: [resolve(rootDir, 'src/mcp-server.ts')],
  outfile: resolve(distDir, 'mcp-server.cjs'),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: ['node22'],
  sourcemap: false,
  external: ['playwright-core'],
  plugins: [dshShimPlugin],
  banner: {
    js: [
      '#!/usr/bin/env node',
      '// Resolve playwright-core across plugin node_modules or monorepo parent node_modules',
      '(() => {',
      '  const Module = require("node:module");',
      '  const path = require("node:path");',
      '  const extraPaths = [',
      '    path.resolve(__dirname, "..", "node_modules"),',
      '    path.resolve(__dirname, "..", "..", "node_modules"),',
      '  ];',
      '  const orig = Module._nodeModulePaths;',
      '  Module._nodeModulePaths = function(from) {',
      '    return [...orig.call(this, from), ...extraPaths];',
      '  };',
      '})();',
    ].join('\n'),
  },
})

// 3. Build Plugin Sidecar Web Server (`sidecars/backlinks_console/dist/main.mjs`)
await esbuild.build({
  entryPoints: [resolve(rootDir, 'src/sidecar-server.ts')],
  outfile: resolve(sidecarDistDir, 'main.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: ['node22'],
  sourcemap: false,
  external: ['sidecar_sdk'],
  plugins: [dshShimPlugin],
})

console.log('Built dist/console.html, dist/mcp-server.cjs, and sidecars/backlinks_console/dist/main.mjs')
