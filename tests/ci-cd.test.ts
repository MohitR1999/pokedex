// @vitest-environment node
import { build } from 'vite'
import { describe, expect, it } from 'vitest'
import workflowRaw from '../.github/workflows/ci-cd.yml?raw'
import viteConfig from '../vite.config'

function section(raw: string, startMarker: string, endMarker?: string): string {
  const start = raw.indexOf(startMarker)
  if (start === -1) return ''
  const end = endMarker ? raw.indexOf(endMarker, start + startMarker.length) : -1
  return end === -1 ? raw.slice(start) : raw.slice(start, end)
}

function findIndexHtml(outputs: Awaited<ReturnType<typeof build>>): string {
  const bundles = Array.isArray(outputs) ? outputs : [outputs]
  for (const bundle of bundles) {
    if ('output' in bundle) {
      const htmlAsset = bundle.output.find(
        (chunk) => chunk.type === 'asset' && chunk.fileName === 'index.html',
      )
      if (htmlAsset && htmlAsset.type === 'asset' && typeof htmlAsset.source === 'string') {
        return htmlAsset.source
      }
    }
  }
  return ''
}

describe('Vite GitHub Pages subpath configuration', () => {
  it('sets base to /pokedex/ while preserving devtools serve-only and plugins', () => {
    const config = viteConfig as { base?: string; devtools?: { apply?: string }; plugins?: unknown[] }
    expect(config.base).toBe('/pokedex/')
    expect(config.devtools?.apply).toBe('serve')
    expect(Array.isArray(config.plugins) && config.plugins.length > 0).toBe(true)
  })

  it('emits index.html with /pokedex/ prefixed favicon and asset paths', async () => {
    const result = await build({ logLevel: 'silent', build: { write: false } })
    const html = findIndexHtml(result)
    expect(html).toContain('href="/pokedex/favicon.svg"')
    expect(html).toMatch(/\/pokedex\/assets\/[^"']+\.js/)
  })
})

describe('CI/CD workflow contract', () => {
  const onBlock = section(workflowRaw, '\non:', '\njobs:')
  const ciBlock = section(workflowRaw, '\n  ci:', '\n  deploy:')
  const deployBlock = section(workflowRaw, '\n  deploy:')

  it('triggers CI on PRs/pushes (and PR merges) to master plus workflow_dispatch without preview envs', () => {
    expect(onBlock).toMatch(/push:\s*\n\s*branches:\s*\n\s*-\s*master\b/)
    expect(onBlock).toMatch(/pull_request:\s*\n\s*branches:\s*\n\s*-\s*master\b/)
    expect(onBlock).toContain('workflow_dispatch:')
    expect(workflowRaw).not.toMatch(/staging|preview/i)
  })

  it('runs ci on Node 22 with npm ci, ordered gates, PR concurrency cancel, and master artifact upload', () => {
    expect(ciBlock).toContain('runs-on: ubuntu-latest')
    expect(ciBlock).not.toContain('matrix:')
    expect(ciBlock).toContain('group: ci-${{ github.event.pull_request.number || github.ref }}')
    expect(ciBlock).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' }}")
    expect(ciBlock).toContain('node-version: 22')
    expect(ciBlock).toContain("cache: 'npm'")

    const steps = ['run: npm ci', 'run: npm run lint', 'run: npm test', 'run: npm run build']
    const indices = steps.map((step) => ciBlock.indexOf(step))
    expect(indices.every((i) => i !== -1)).toBe(true)
    expect(indices).toEqual([...indices].sort((a, b) => a - b))

    expect(ciBlock).toContain('actions/upload-pages-artifact@')
    expect(ciBlock).toContain("if: (github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/master'")
    expect(ciBlock).toContain('path: dist')
  })

  it('gates deploy behind ci for master push/merge/dispatch into github-pages without cancelling', () => {
    expect(deployBlock).toContain('needs: ci')
    expect(deployBlock).toContain("if: (github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/master'")
    expect(deployBlock).toContain('name: github-pages')
    expect(deployBlock).toContain('url: ${{ steps.deployment.outputs.page_url }}')
    expect(deployBlock).toContain('group: github-pages')
    expect(deployBlock).toContain('cancel-in-progress: false')
    expect(deployBlock).toContain('actions/configure-pages@')
    expect(deployBlock).toContain('id: deployment')
    expect(deployBlock).toContain('actions/deploy-pages@')
    expect(deployBlock.indexOf('actions/configure-pages@')).toBeLessThan(
      deployBlock.indexOf('actions/deploy-pages@'),
    )
  })
})
