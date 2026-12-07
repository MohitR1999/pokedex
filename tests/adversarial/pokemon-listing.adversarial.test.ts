import '@testing-library/jest-dom/vitest'
import { createElement } from 'react'
import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/App'
import appSource from '../../src/App.tsx?raw'
import paginationSource from '../../src/lib/pagination.ts?raw'
import pokeapiSource from '../../src/lib/pokeapi.ts?raw'
import pokemonListingTestsSource from '../pokemon-listing.test.tsx?raw'
import { MAX_SAFE_PAGE, PAGE_SIZE, computeOffset, parsePageParam, readPageFromLocation } from '../../src/lib/pagination'
import { extractPokemonId, fetchPokemonPage } from '../../src/lib/pokeapi'

const SENSITIVE_TERMS = [
  'patient_id',
  'mrn',
  'ssn',
  'dob',
  'email',
  'token',
  'password',
  'secret',
  'api_key',
  'authorization',
]

describe('Adversarial security & boundary verification', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.history.replaceState(null, '', '/')
  })

  it('SEC-1: enforces zero PII/sensitive fields, zero console calls, and zero unsafe DOM APIs', () => {
    const filesToScan = [
      { relPath: 'src/App.tsx', content: appSource },
      { relPath: 'src/lib/pagination.ts', content: paginationSource },
      { relPath: 'src/lib/pokeapi.ts', content: pokeapiSource },
      { relPath: 'tests/pokemon-listing.test.tsx', content: pokemonListingTestsSource },
    ]

    for (const { relPath, content } of filesToScan) {
      for (const term of SENSITIVE_TERMS) {
        expect(content, `${relPath} must not contain "${term}"`).not.toMatch(
          new RegExp(`\\b${term}\\b`, 'i'),
        )
      }

      if (relPath.startsWith('src/')) {
        expect(content).not.toMatch(/\bconsole\./)
        expect(content).not.toContain('dangerouslySetInnerHTML')
        expect(content).not.toContain('.innerHTML')
        expect(content).not.toContain('.outerHTML')
      }
    }
  })

  it('SEC-2: clamps adversarial page inputs and locks limit=20 against query injection', async () => {
    const adversarialInputs = [
      '0',
      '-1',
      '1e9',
      '99999999999999999999',
      'NaN',
      'Infinity',
      '1;offset=999',
      '1&limit=9999',
    ]

    for (const input of adversarialInputs) {
      const parsed = parsePageParam(input)
      const offset = computeOffset(parsed)
      expect(Number.isSafeInteger(parsed)).toBe(true)
      expect(parsed).toBeGreaterThanOrEqual(1)
      expect(parsed).toBeLessThanOrEqual(MAX_SAFE_PAGE)
      expect(Number.isSafeInteger(offset)).toBe(true)
      expect(offset).toBeGreaterThanOrEqual(0)
      expect(offset).toBeLessThanOrEqual((MAX_SAFE_PAGE - 1) * PAGE_SIZE)
    }

    window.history.replaceState(null, '', '/?page=2&limit=5000&offset=99999')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          count: 40,
          next: null,
          previous: null,
          results: [{ name: 'ivysaur', url: 'https://pokeapi.co/api/v2/pokemon/2/' }],
        }),
        { status: 200 },
      ),
    )

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(createElement(App, { client }))

    expect(await screen.findByText('#2')).toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://pokeapi.co/api/v2/pokemon?limit=20&offset=20',
      expect.anything(),
    )
  })

  it('SEC-3: renders XSS payloads as inert text and rejects untrusted/traversal URLs', async () => {
    const xssName = '<img src=x onerror=alert(1)>'
    const scriptName = '<script>alert(1)</script>'

    const maliciousUrls = [
      'javascript:alert(1)',
      'http://pokeapi.co/api/v2/pokemon/1/',
      'https://user@pokeapi.co/api/v2/pokemon/1/',
      'https://pokeapi.co.evil.com/api/v2/pokemon/1/',
      'https://pokeapi.co/api/v2/pokemon/1/../2/',
      '//pokeapi.co/api/v2/pokemon/1/',
    ]

    for (const url of maliciousUrls) {
      expect(extractPokemonId(url), `URL should be rejected: ${url}`).toBeNull()
    }

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          count: 2,
          next: null,
          previous: null,
          results: [
            { name: xssName, url: 'javascript:alert(1)' },
            { name: scriptName, url: 'https://pokeapi.co.evil.com/api/v2/pokemon/99/' },
          ],
        }),
        { status: 200 },
      ),
    )

    const normalized = await fetchPokemonPage(1)
    expect(normalized.items).toEqual([
      { id: null, displayId: '#?', name: xssName },
      { id: null, displayId: '#?', name: scriptName },
    ])

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          count: 2,
          next: null,
          previous: null,
          results: [
            { name: xssName, url: 'javascript:alert(1)' },
            { name: scriptName, url: 'https://pokeapi.co.evil.com/api/v2/pokemon/99/' },
          ],
        }),
        { status: 200 },
      ),
    )

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(createElement(App, { client }))

    expect(await screen.findByText(xssName)).toBeInTheDocument()
    expect(screen.getByText(scriptName)).toBeInTheDocument()
    expect(screen.getAllByText('#?')).toHaveLength(2)
    expect(container.querySelectorAll('img')).toHaveLength(0)
    expect(container.querySelectorAll('script')).toHaveLength(0)
  })
})

function makePokemonResponse(count: number, startId: number, length = 20) {
  return new Response(
    JSON.stringify({
      count,
      next: null,
      previous: null,
      results: Array.from({ length }, (_, index) => {
        const id = startId + index
        return {
          name: `pokemon-${id}`,
          url: `https://pokeapi.co/api/v2/pokemon/${id}/`,
        }
      }),
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

function createAdversarialQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  })
}

describe('Security Track adversarial probes', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.history.replaceState(null, '', '/')
  })

  it('rejects encoded/backslash path traversal, query/hash smuggling, port overrides, and unsafe IDs', () => {
    const traversalAndSmugglingUrls = [
      'https://pokeapi.co/api/v2/pokemon/%2e%2e/1/',
      'https://pokeapi.co/api/v2/pokemon/%2E%2E/',
      'https://pokeapi.co/api/v2/pokemon/1%2f..',
      'https://pokeapi.co/api/v2/pokemon/1\\..\\2/',
      'https://pokeapi.co/api/v2/pokemon/1\\2/',
      'https://pokeapi.co/api/v2/pokemon/1%5c2/',
      'https://pokeapi.co/api/v2/pokemon/1/?extra=1',
      'https://pokeapi.co/api/v2/pokemon/1/#fragment',
      'https://pokeapi.co:8443/api/v2/pokemon/1/',
      'https://pokeapi.co/api/v2/pokemon/9007199254740992/',
      'https://pokeapi.co/api/v2/pokemon/0/',
    ]

    for (const url of traversalAndSmugglingUrls) {
      expect(extractPokemonId(url), `Expected null for ${url}`).toBeNull()
    }
  })

  it('handles malformed percent-encoding in location.search without throwing', () => {
    expect(() => readPageFromLocation('?page=%E0%A4%A')).not.toThrow()
    expect(readPageFromLocation('?page=%E0%A4%A')).toBe(1)
    expect(readPageFromLocation('?page=abc&page=5')).toBe(1)
  })

  it('normalizes duplicate ?page=1&page=999999 query params on mount', async () => {
    window.history.replaceState(null, '', '/?page=1&page=999999')
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(makePokemonResponse(40, 1, 20))

    render(createElement(App, { client: createAdversarialQueryClient() }))
    expect(await screen.findByText('#1')).toBeInTheDocument()

    expect(window.location.search).toBe('?page=1')
  })

  it('normalizes non-Error fetch rejections to a safe fallback alert message', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce('raw-internal-rejection-string')

    render(createElement(App, { client: createAdversarialQueryClient() }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Failed to load Pokémon list')
    expect(alert).not.toHaveTextContent('raw-internal-rejection-string')
  })

  it('resists prototype pollution keys and malformed array entries in PokéAPI JSON', async () => {
    const rawPayload =
      '{"count":3,"__proto__":{"polluted":true},"results":[null,123,{"name":"   ","url":"bad"},{"name":"__proto__","url":"https://pokeapi.co/api/v2/pokemon/1/","constructor":{"prototype":{"polluted":true}}}]}'

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(rawPayload, { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )

    const parsed = await fetchPokemonPage(1)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(parsed.items).toEqual([
      { id: null, displayId: '#?', name: 'Unknown' },
      { id: null, displayId: '#?', name: 'Unknown' },
      { id: null, displayId: '#?', name: 'Unknown' },
      { id: 1, displayId: '#1', name: '__proto__' },
    ])

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(rawPayload, { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    render(createElement(App, { client: createAdversarialQueryClient() }))
    expect(await screen.findByText('__proto__')).toBeInTheDocument()
    expect(screen.getAllByText('Unknown')).toHaveLength(3)
  })

  it('renders extended HTML/XSS injection payloads strictly as inert text nodes', async () => {
    const payloads = ['<svg onload=alert(1)>', '"><script>alert(1)</script>', 'javascript:alert(1)']
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          count: payloads.length,
          next: null,
          previous: null,
          results: payloads.map((name, idx) => ({
            name,
            url: `https://pokeapi.co/api/v2/pokemon/${idx + 1}/`,
          })),
        }),
        { status: 200 },
      ),
    )

    const { container } = render(createElement(App, { client: createAdversarialQueryClient() }))
    for (const payload of payloads) {
      expect(await screen.findByText(payload)).toBeInTheDocument()
    }
    expect(container.querySelectorAll('svg, script, img, a')).toHaveLength(0)
  })
})

describe('Logic Track adversarial probes', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.history.replaceState(null, '', '/')
  })

  it('caps navigation at MAX_SAFE_PAGE when API returns Number.MAX_SAFE_INTEGER count', async () => {
    window.history.replaceState(null, '', `/?page=${MAX_SAFE_PAGE}`)
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(makePokemonResponse(Number.MAX_SAFE_INTEGER, 199_981, 20))

    render(createElement(App, { client: createAdversarialQueryClient() }))
    expect(await screen.findByText('#199981')).toBeInTheDocument()

    const nextBtn = screen.getByRole('button', { name: 'Next' })
    expect(nextBtn).toBeDisabled()

    fireEvent.click(nextBtn)
    expect(window.location.search).toBe(`?page=${MAX_SAFE_PAGE}`)
    expect(screen.queryByText(`Page ${MAX_SAFE_PAGE + 1}`)).not.toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('does not flash empty-state message while clamped page is fetching after out-of-range ?page=999999', async () => {
    window.history.replaceState(null, '', '/?page=999999')
    let resolvePage3!: (value: Response) => void
    const pendingPage3 = new Promise<Response>((resolve) => {
      resolvePage3 = resolve
    })

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makePokemonResponse(60, 1, 0))
      .mockReturnValueOnce(pendingPage3)

    render(createElement(App, { client: createAdversarialQueryClient() }))

    await waitFor(() => {
      expect(window.location.search).toBe('?page=3')
    })
    expect(screen.queryByText('No Pokémon found.')).not.toBeInTheDocument()

    resolvePage3(makePokemonResponse(60, 41, 20))
    expect(await screen.findByText('#41')).toBeInTheDocument()
  })

  it('recovers via Retry when initial ?page=999999 succeeds but clamped page 3 fetch fails', async () => {
    window.history.replaceState(null, '', '/?page=999999')
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makePokemonResponse(60, 1, 0))
      .mockResolvedValueOnce(new Response('upstream failure', { status: 500 }))
      .mockResolvedValueOnce(makePokemonResponse(60, 41, 20))

    render(createElement(App, { client: createAdversarialQueryClient() }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Failed to load Pokémon list (HTTP 500)')
    expect(screen.queryByText('No Pokémon found.')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('#41')).toBeInTheDocument()
    expect(screen.getByText('Page 3 of 3')).toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })

  it('keeps clamped page at 3 if count grows later after ?page=999999 was clamped to 3', async () => {
    window.history.replaceState(null, '', '/?page=999999')
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makePokemonResponse(60, 1, 0))
      .mockResolvedValueOnce(makePokemonResponse(60, 41, 20))
      .mockResolvedValueOnce(makePokemonResponse(100, 1, 0))
      .mockResolvedValueOnce(makePokemonResponse(100, 41, 20))

    const client = createAdversarialQueryClient()
    render(createElement(App, { client }))

    expect(await screen.findByText('#41')).toBeInTheDocument()
    await waitFor(() => {
      expect(window.location.search).toBe('?page=3')
    })

    await client.invalidateQueries()

    await waitFor(() => {
      expect(fetchSpy.mock.calls.length).toBeGreaterThanOrEqual(3)
    })
    expect(window.location.search).toBe('?page=3')
    expect(screen.getByText('Page 3 of 5')).toBeInTheDocument()
  })

  it('renders bounded page indicator when initial ?page=999999 fetch fails before count is known', async () => {
    window.history.replaceState(null, '', '/?page=999999')
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('down', { status: 500 }))

    render(createElement(App, { client: createAdversarialQueryClient() }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Failed to load Pokémon list (HTTP 500)')
    expect(window.location.search).toBe(`?page=${MAX_SAFE_PAGE}`)
    expect(screen.getByText(`Page ${MAX_SAFE_PAGE} of 1`)).toBeInTheDocument()
  })

  it('prevents double-advance or duplicate history entries on synchronous double-click of Next', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makePokemonResponse(60, 1, 20))
      .mockResolvedValueOnce(makePokemonResponse(60, 21, 20))

    const pushSpy = vi.spyOn(window.history, 'pushState')

    render(createElement(App, { client: createAdversarialQueryClient() }))
    expect(await screen.findByText('#1')).toBeInTheDocument()

    const nextBtn = screen.getByRole('button', { name: 'Next' })
    act(() => {
      nextBtn.click()
      nextBtn.click()
    })

    expect(await screen.findByText('#21')).toBeInTheDocument()
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument()
    expect(window.location.search).toBe('?page=2')
    expect(pushSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('normalizes invalid ?page=-999 URL on popstate events', async () => {
    window.history.replaceState(null, '', '/?page=2')
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makePokemonResponse(60, 21, 20))
      .mockResolvedValueOnce(makePokemonResponse(60, 1, 20))

    render(createElement(App, { client: createAdversarialQueryClient() }))
    expect(await screen.findByText('#21')).toBeInTheDocument()

    window.history.pushState(null, '', '/?page=-999')
    fireEvent(window, new PopStateEvent('popstate'))

    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
    expect(window.location.search).toBe('?page=1')
  })

  it('clamps out-of-range ?page=999999 on popstate events', async () => {
    window.history.replaceState(null, '', '/?page=2')
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makePokemonResponse(60, 21, 20))
      .mockResolvedValueOnce(makePokemonResponse(60, 1, 0))
      .mockResolvedValueOnce(makePokemonResponse(60, 41, 20))

    render(createElement(App, { client: createAdversarialQueryClient() }))
    expect(await screen.findByText('#21')).toBeInTheDocument()

    window.history.pushState(null, '', '/?page=999999')
    fireEvent(window, new PopStateEvent('popstate'))

    expect(await screen.findByText('#41')).toBeInTheDocument()
    await waitFor(() => {
      expect(window.location.search).toBe('?page=3')
    })
    expect(screen.getByText('Page 3 of 3')).toBeInTheDocument()
  })
})
