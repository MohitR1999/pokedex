// @vitest-environment node
import { build } from 'vite'
import { describe, expect, it } from 'vitest'
import workflowRaw from '../../.github/workflows/ci-cd.yml?raw'
import indexHtmlRaw from '../../index.html?raw'
import faviconSvgRaw from '../../public/favicon.svg?raw'
import appCssRaw from '../../src/App.css?raw'
import appSource from '../../src/App.tsx?raw'
import indexCssRaw from '../../src/index.css?raw'
import paginationSource from '../../src/lib/pagination.ts?raw'
import pokeapiSource from '../../src/lib/pokeapi.ts?raw'
import viteConfig from '../../vite.config'
import viteConfigRaw from '../../vite.config.ts?raw'

function sliceSection(raw: string, start: string, end?: string): string {
  const from = raw.indexOf(start)
  if (from === -1) return ''
  const to = end ? raw.indexOf(end, from + start.length) : -1
  return to === -1 ? raw.slice(from) : raw.slice(from, to)
}

interface SimulatedEvent {
  eventName: 'push' | 'pull_request' | 'workflow_dispatch'
  ref: string
  baseRef?: string
  pullRequestNumber?: number
  ciSucceeded?: boolean
}

function evaluateMasterDeployGuard(
  guardExpression: string,
  event: SimulatedEvent,
): boolean {
  const normalized = guardExpression.replace(/^if:\s*/, '').trim()
  const expectedExpr =
    "(github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/master'"
  if (normalized !== expectedExpr) {
    throw new Error(`Unexpected guard expression: ${normalized}`)
  }

  const ciOk = event.ciSucceeded ?? true
  return (
    ciOk &&
    (event.eventName === 'push' || event.eventName === 'workflow_dispatch') &&
    event.ref === 'refs/heads/master'
  )
}

function evaluateCiConcurrency(event: SimulatedEvent): {
  group: string
  cancelInProgress: boolean
} {
  const key = event.pullRequestNumber ? String(event.pullRequestNumber) : event.ref
  return {
    group: `ci-${key}`,
    cancelInProgress: event.eventName === 'pull_request',
  }
}

describe('CI/CD adversarial security track', () => {
  const headerBlock = sliceSection(workflowRaw, 'name:', '\njobs:')
  const ciBlock = sliceSection(workflowRaw, '\n  ci:', '\n  deploy:')
  const deployBlock = sliceSection(workflowRaw, '\n  deploy:')

  it('SEC-1: enforces least-privilege GITHUB_TOKEN and job-scoped OIDC without custom secrets', () => {
    expect(headerBlock).toMatch(/permissions:\s*\n\s*contents:\s*read\b/)
    expect(headerBlock).not.toMatch(
      /pages:\s*write|id-token:\s*write|contents:\s*write|actions:\s*write|packages:\s*write|write-all/,
    )
    expect(ciBlock).not.toMatch(/\bpermissions:/)
    expect(ciBlock).not.toMatch(/pages:\s*write|id-token:\s*write|contents:\s*write|write-all/)
    expect(deployBlock).toMatch(
      /permissions:\s*\n\s*contents:\s*read\s*\n\s*pages:\s*write\s*\n\s*id-token:\s*write/,
    )
    expect(deployBlock).not.toMatch(/contents:\s*write|write-all/)
    expect(workflowRaw).not.toMatch(/\$\{\{\s*secrets\.|GITHUB_TOKEN_PAT|SSH_KEY|personal_access_token/i)
  })

  it('SEC-2: restricts uses: to official actions/* pinned major versions and blocks unpinned branches, docker://, and ./ actions', () => {
    const usesLines = workflowRaw
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /(?:^|-\s+)uses:/.test(line))

    expect(usesLines.length).toBeGreaterThanOrEqual(5)
    for (const line of usesLines) {
      expect(line, `Forbidden docker:// or local ./ action: ${line}`).not.toMatch(
        /uses:\s*(?:docker:\/\/|\.\/)/,
      )
      expect(line, `Mutable branch ref not allowed: ${line}`).not.toMatch(/@(?:main|master|latest)\b/)
      expect(line, `Action must be official actions/* with explicit version: ${line}`).toMatch(
        /uses:\s+actions\/[A-Za-z0-9_.-]+@(?:v\d+(?:\.\d+\.\d+)?|[0-9a-f]{40})(?:\s+#.*)?$/,
      )
    }

    expect(workflowRaw).toContain('actions/checkout@v7')
    expect(workflowRaw).toContain('actions/setup-node@v7')
    expect(workflowRaw).toContain('actions/upload-pages-artifact@v5')
    expect(workflowRaw).toContain('actions/configure-pages@v5')
    expect(workflowRaw).toContain('actions/deploy-pages@v5')
  })

  it('SEC-3: blocks dangerous triggers, env overrides, multiline shell scripts, and ${{ }} injection in run:', () => {
    expect(workflowRaw).not.toMatch(
      /\b(pull_request_target|workflow_run|issue_comment|discussion_comment|repository_dispatch|schedule)\b/,
    )
    expect(workflowRaw).not.toMatch(/^\s*env:/m)
    expect(workflowRaw).not.toMatch(/\b(NODE_OPTIONS|NPM_CONFIG_|LD_PRELOAD)\b/)

    const runLines = workflowRaw
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('run:') || line.startsWith('- run:'))

    expect(runLines).toEqual([
      'run: npm ci',
      'run: npm run lint',
      'run: npm test',
      'run: npm run build',
    ])
    for (const line of runLines) {
      expect(line).not.toMatch(/\$\{\{|\bcurl\b|\bwget\b|\beval\b|\bbash\b|\bsh\b|\$\(|`|\|/)
    }
  })

  it('SEC-4: disables persist-credentials on actions/checkout before executing npm ci and tests', () => {
    const checkoutStep = sliceSection(ciBlock, '- name: Checkout', '- name: Setup Node.js')
    expect(checkoutStep).toContain('actions/checkout@')
    expect(
      checkoutStep,
      'actions/checkout should set with: persist-credentials: false so GITHUB_TOKEN is not left in .git/config during npm ci/test',
    ).toMatch(/persist-credentials:\s*false\b/)
  })

  it('SEC-5: restricts upload-pages-artifact to dist/ and verifies built bundle contains no secrets or traversal', async () => {
    const uploadStep = sliceSection(ciBlock, '- name: Upload Pages artifact')
    expect(uploadStep).toMatch(/with:\s*\n\s*path:\s*dist\s*$/)
    expect(uploadStep).not.toMatch(/path:\s*(?:\.|\/|\.\.|\.\/)/)

    const result = await build({ logLevel: 'silent', build: { write: false } })
    const bundles = Array.isArray(result) ? result : [result]

    for (const bundle of bundles) {
      if (!('output' in bundle)) continue
      for (const item of bundle.output) {
        expect(item.fileName).not.toMatch(/^\//)
        expect(item.fileName).not.toContain('..')
        expect(item.fileName).not.toMatch(/\.env|\.pem|\.key|\.sqlite|\.git/i)

        if (item.type === 'chunk') {
          expect(item.code).not.toContain('@vitejs/devtools')
          expect(item.code).not.toMatch(/\b(patient_id|mrn|ssn|dob|api_key|private_key)\b/i)
        }
      }
    }
  })

  it('SEC-6: contains zero PII, secrets, dotenv, or key material references across workflow and build config', () => {
    const sanitizedWorkflow = workflowRaw.replace(/\bid-token\b/g, 'oidc-perm')
    const sensitiveTerms = [
      'patient_id',
      'mrn',
      'ssn',
      'dob',
      'email',
      'password',
      'api_key',
      'authorization',
      'address',
      'phone',
      'first_name',
      'last_name',
      'full_name',
      'token',
      'secret',
    ]

    for (const content of [sanitizedWorkflow, viteConfigRaw, indexHtmlRaw]) {
      expect(content).not.toMatch(/\.env\b|\.pem\b|\.key\b|\.sqlite/i)
      for (const term of sensitiveTerms) {
        expect(content).not.toMatch(new RegExp(`\\b${term}\\b`, 'i'))
      }
    }
  })
})

describe('CI/CD adversarial logic track', () => {
  const onBlock = sliceSection(workflowRaw, '\non:', '\njobs:')
  const ciBlock = sliceSection(workflowRaw, '\n  ci:', '\n  deploy:')
  const deployBlock = sliceSection(workflowRaw, '\n  deploy:')

  it('LOGIC-1: targets primary branch master cleanly without ignore/filter bypasses or closed PR triggers', () => {
    expect(onBlock).toMatch(/push:\s*\n\s*branches:\s*\n\s*-\s*master\b/)
    expect(onBlock).toMatch(/pull_request:\s*\n\s*branches:\s*\n\s*-\s*master\b/)
    expect(onBlock).not.toMatch(/\b(main|branches-ignore|paths-ignore)\b/)
    expect(onBlock).not.toMatch(/types:\s*\[?[^\n]*closed/)
  })

  it('LOGIC-2: enforces exact guard precedence, gate failure blocking, and concurrency semantics across all GitHub events', () => {
    const uploadStep = sliceSection(ciBlock, '- name: Upload Pages artifact')
    const uploadIf = uploadStep.match(/if:\s*[^\n]+/)?.[0] ?? ''
    const deployIf = deployBlock.match(/if:\s*[^\n]+/)?.[0] ?? ''

    expect(uploadIf).toBe(
      "if: (github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/master'",
    )
    expect(deployIf).toBe(uploadIf)
    expect(uploadIf).not.toMatch(/\b(always|failure|cancelled)\s*\(/)
    expect(deployIf).not.toMatch(/\b(always|failure|cancelled)\s*\(/)
    expect(deployBlock).toContain('needs: ci')
    expect(deployBlock).toMatch(/concurrency:\s*\n\s*group:\s*github-pages\s*\n\s*cancel-in-progress:\s*false/)

    // Direct push & PR merges (merge commit, squash, rebase) on master deploy & queue cleanly
    const masterPush: SimulatedEvent = { eventName: 'push', ref: 'refs/heads/master' }
    expect(evaluateCiConcurrency(masterPush)).toEqual({
      group: 'ci-refs/heads/master',
      cancelInProgress: false,
    })
    expect(evaluateMasterDeployGuard(uploadIf, masterPush)).toBe(true)
    expect(evaluateMasterDeployGuard(deployIf, masterPush)).toBe(true)

    // Manual workflow_dispatch on master shares master queue and deploys
    const masterDispatch: SimulatedEvent = { eventName: 'workflow_dispatch', ref: 'refs/heads/master' }
    expect(evaluateCiConcurrency(masterDispatch)).toEqual({
      group: 'ci-refs/heads/master',
      cancelInProgress: false,
    })
    expect(evaluateMasterDeployGuard(uploadIf, masterDispatch)).toBe(true)
    expect(evaluateMasterDeployGuard(deployIf, masterDispatch)).toBe(true)

    // Unmerged / fork / closed PRs targeting master cancel superseded CI runs and never upload or deploy
    const prEvent: SimulatedEvent = {
      eventName: 'pull_request',
      ref: 'refs/pull/42/merge',
      baseRef: 'master',
      pullRequestNumber: 42,
    }
    expect(evaluateCiConcurrency(prEvent)).toEqual({
      group: 'ci-42',
      cancelInProgress: true,
    })
    expect(evaluateMasterDeployGuard(uploadIf, prEvent)).toBe(false)
    expect(evaluateMasterDeployGuard(deployIf, prEvent)).toBe(false)

    // Non-master dispatches, tags, and lookalike branch names are strictly blocked
    for (const blocked of [
      { eventName: 'workflow_dispatch', ref: 'refs/heads/feature/pokedex' },
      { eventName: 'push', ref: 'refs/tags/v1.0.0' },
      { eventName: 'push', ref: 'refs/heads/main' },
      { eventName: 'push', ref: 'refs/heads/master-backup' },
      { eventName: 'push', ref: 'refs/heads/master', ciSucceeded: false },
    ] satisfies SimulatedEvent[]) {
      expect(evaluateMasterDeployGuard(uploadIf, blocked)).toBe(false)
      expect(evaluateMasterDeployGuard(deployIf, blocked)).toBe(false)
    }
  })

  it('LOGIC-3: enforces /pokedex/ subpath integrity across Vite config, built HTML, public/favicon.svg, CSS, and pagination', async () => {
    const config = viteConfig as { base?: string }
    expect(config.base).toBe('/pokedex/')
    expect(config.base).toMatch(/^\/[a-z0-9-]+\/$/)

    expect(faviconSvgRaw).toContain('<svg')

    // Source files must not hardcode root-relative /assets/ or /icons.svg URLs outside index.html Vite entries
    for (const source of [appSource, appCssRaw, indexCssRaw, paginationSource, pokeapiSource]) {
      expect(source).not.toMatch(/["'(]\/(?:assets|favicon\.svg|icons\.svg)/)
    }

    // Pagination preserves pathname so /pokedex/?page=2 never resets to /?page=2
    expect(paginationSource).toContain('${window.location.pathname}')
    expect(indexHtmlRaw).toContain('href="/favicon.svg"')

    const result = await build({ logLevel: 'silent', build: { write: false } })
    const bundles = Array.isArray(result) ? result : [result]
    let html = ''
    const assetFileNames: string[] = []

    for (const bundle of bundles) {
      if (!('output' in bundle)) continue
      for (const item of bundle.output) {
        assetFileNames.push(item.fileName)
        if (item.type === 'asset' && item.fileName === 'index.html' && typeof item.source === 'string') {
          html = item.source
        }
      }
    }

    expect(html).not.toBe('')
    const rootRelAttrs = [...html.matchAll(/\b(?:href|src)="(\/[^"]+)"/g)].map((m) => m[1])
    expect(rootRelAttrs.length).toBeGreaterThanOrEqual(3)
    for (const attr of rootRelAttrs) {
      expect(attr.startsWith('/pokedex/'), `Unprefixed root-relative URL in built HTML: ${attr}`).toBe(
        true,
      )
    }
    expect(assetFileNames.some((name) => /^assets\/index-.*\.js$/.test(name))).toBe(true)
    expect(assetFileNames.some((name) => /^assets\/index-.*\.css$/.test(name))).toBe(true)
  })
})
