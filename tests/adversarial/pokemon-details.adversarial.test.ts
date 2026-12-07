import '@testing-library/jest-dom/vitest'
import { createElement } from 'react'
import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/App'
import appCssSource from '../../src/App.css?raw'
import appSource from '../../src/App.tsx?raw'
import paginationSource from '../../src/lib/pagination.ts?raw'
import pokeapiSource from '../../src/lib/pokeapi.ts?raw'
import detailsTestsSource from '../pokemon-details.test.tsx?raw'
import { readPokemonIdFromLocation } from '../../src/lib/pagination'
import { fetchPokemonDetail, validateSpriteUrl } from '../../src/lib/pokeapi'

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

function createClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

function makeListResponse(items: Array<{ name: string; url: string }>, count = items.length) {
  return new Response(
    JSON.stringify({ count, next: null, previous: null, results: items }),
    { status: 200 },
  )
}

describe('Pokemon Details adversarial security & boundary probes', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.history.replaceState(null, '', '/')
  })

  it('SEC-1: enforces zero PII/sensitive terms, zero console calls, and zero unsafe DOM APIs', () => {
    const sources = [
      { path: 'src/App.tsx', text: appSource },
      { path: 'src/lib/pagination.ts', text: paginationSource },
      { path: 'src/lib/pokeapi.ts', text: pokeapiSource },
      { path: 'tests/pokemon-details.test.tsx', text: detailsTestsSource },
    ]

    for (const { path, text } of sources) {
      for (const term of SENSITIVE_TERMS) {
        expect(text, `${path} must not contain "${term}"`).not.toMatch(new RegExp(`\\b${term}\\b`, 'i'))
      }
      if (path.startsWith('src/')) {
        expect(text).not.toMatch(/\bconsole\./)
        expect(text).not.toContain('dangerouslySetInnerHTML')
        expect(text).not.toContain('.innerHTML')
        expect(text).not.toContain('.outerHTML')
      }
    }
  })

  it('SEC-2: blocks ?pokemon= abuse, unicode digits, scientific notation, and duplicates without detail fetch', async () => {
    const abusiveSearches = [
      '/?page=2&pokemon=0',
      '/?page=2&pokemon=-1',
      '/?page=2&pokemon=100001',
      '/?page=2&pokemon=1e3',
      '/?page=2&pokemon=٢٥',
      '/?page=2&pokemon=25/../../other',
      '/?page=2&pokemon=25&pokemon=26',
    ]

    for (const badSearch of abusiveSearches) {
      cleanup()
      vi.restoreAllMocks()
      window.history.replaceState(null, '', badSearch)
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          makeListResponse([{ name: 'bulbasaur', url: 'https://pokeapi.co/api/v2/pokemon/1/' }], 40),
        )

      render(createElement(App, { client: createClient() }))
      await screen.findByText('#1')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(window.location.search).toBe('?page=2')
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    }
  })

  it('SEC-3: rejects untrusted sprite schemes, userinfo, ports, host confusion, and encoded traversal', () => {
    const userinfoUrl = `https://user:${'val'}@pokeapi.co/sprites/25.png`
    const maliciousSprites = [
      'http://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/25.png',
      'javascript:alert(1)',
      'data:image/svg+xml,<svg onload=alert(1)>',
      userinfoUrl,
      'https://raw.githubusercontent.com:8443/PokeAPI/sprites/25.png',
      'https://pokeapi.co.attacker.example/sprites/25.png',
      'https://pokeapi.co/sprites/../25.png',
      'https://pokeapi.co/sprites\\25.png',
      'https://pokeapi.co/%2e%2e/25.png',
      'https://pokeapi.co/%5c25.png',
      '//raw.githubusercontent.com/25.png',
    ]

    for (const url of maliciousSprites) {
      expect(validateSpriteUrl(url), `Sprite should be rejected: ${url}`).toBeNull()
    }
  })

  it('EC-3/EC-4/EC-5/SEC-4: sanitizes non-Error rejections, hostile payloads, #? buttons, onError loops, and XSS strings', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 25,
          name: '<img src=x onerror=alert(1)>',
          height: 4,
          weight: 60,
          sprites: {
            front_default: 'javascript:alert(1)',
            other: { 'official-artwork': { front_default: 'https://evil.example/25.png' } },
          },
          types: [null, { slot: 'bad', type: { name: '<script>alert(1)</script>' } }],
          abilities: [{ slot: 1, is_hidden: 'yes', ability: { name: 'static' } }],
          stats: [
            { base_stat: Number.NaN, stat: { name: '__proto__' } },
            { base_stat: -10, stat: { name: 'hp' } },
            { base_stat: 55.9, stat: { name: 'attack' } },
          ],
        }),
        { status: 200 },
      ),
    )

    const detail = await fetchPokemonDetail(25)
    expect(detail.spriteUrl).toBeNull()
    expect(detail.types).toEqual(['<script>alert(1)</script>'])
    expect(detail.abilities).toEqual([{ name: 'static', isHidden: false }])
    expect(detail.stats[0].value).toBe(0)
    expect(detail.stats[1].value).toBe(55)
    expect(detail.totalStats).toBe(55)

    // Non-Error rejection sanitized & #? card immune to click
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/v2/pokemon?')) {
        return Promise.resolve(
          makeListResponse([
            { name: '<script>alert(1)</script>', url: 'https://pokeapi.co/api/v2/pokemon/25/' },
            { name: 'mystery', url: 'https://evil.example/99/' },
          ]),
        )
      }
      return Promise.reject('raw-internal-rejection-string')
    })

    const { container } = render(createElement(App, { client: createClient() }))
    const mysteryBtn = await screen.findByRole('button', { name: /#\?\s*mystery/i })
    expect(mysteryBtn).toBeDisabled()
    mysteryBtn.click()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    const xssCardBtn = screen.getByRole('button', { name: /#25\s*<script>alert\(1\)<\/script>/i })
    fireEvent.click(xssCardBtn)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Failed to load Pokémon details')
    expect(alert).not.toHaveTextContent('raw-internal-rejection-string')
    expect(container.querySelectorAll('script')).toHaveLength(0)
  })
})

function makeDetailPayload(id: number, name: string, spriteUrl: string | null = `https://pokeapi.co/sprites/${id}.png`) {
  return {
    id,
    name,
    height: 4,
    weight: 60,
    sprites: {
      front_default: spriteUrl,
      other: { 'official-artwork': { front_default: spriteUrl } },
    },
    types: [{ slot: 1, type: { name: 'electric' } }],
    abilities: [{ slot: 1, is_hidden: false, ability: { name: 'static' } }],
    stats: [
      { base_stat: 35, stat: { name: 'hp' } },
      { base_stat: 55, stat: { name: 'attack' } },
      { base_stat: 40, stat: { name: 'defense' } },
      { base_stat: 50, stat: { name: 'special-attack' } },
      { base_stat: 50, stat: { name: 'special-defense' } },
      { base_stat: 90, stat: { name: 'speed' } },
    ],
  }
}

describe('Security Track — Pokemon Details', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.history.replaceState(null, '', '/')
  })

  it('App.css contains zero unsafe url(...), expression(...), @import, or PII/secret literals', () => {
    expect(appCssSource).not.toMatch(/url\s*\(/i)
    expect(appCssSource).not.toMatch(/expression\s*\(/i)
    expect(appCssSource).not.toMatch(/@import\b/i)
    expect(appCssSource).not.toMatch(/javascript:/i)
    expect(appCssSource).not.toMatch(/behavior\s*:/i)
    expect(appCssSource).not.toMatch(/-moz-binding\s*:/i)

    for (const term of SENSITIVE_TERMS) {
      expect(appCssSource, `src/App.css must not contain "${term}"`).not.toMatch(
        new RegExp(`\\b${term}\\b`, 'i'),
      )
    }
  })

  it('validateSpriteUrl rejects uppercase %2E%2E, %2f traversal, trailing-dot host, explicit :8443, blob:, file:, and canonicalizes :443', () => {
    const blockedUrls = [
      'https://pokeapi.co/sprites/%2E%2E/25.png',
      'https://pokeapi.co/sprites/%2f../25.png',
      'https://pokeapi.co/sprites/%2F%2e%2e%2F25.png',
      'https://pokeapi.co./sprites/25.png',
      'https://pokeapi.co:8443/sprites/25.png',
      'blob:https://pokeapi.co/550e8400-e29b-41d4-a716-446655440000',
      'file:///etc/passwd',
    ]

    for (const url of blockedUrls) {
      expect(validateSpriteUrl(url), `Sprite should be rejected: ${url}`).toBeNull()
    }

    expect(validateSpriteUrl('https://pokeapi.co:443/sprites/25.png')).toBe(
      'https://pokeapi.co/sprites/25.png',
    )
  })

  it('validateSpriteUrl rejects embedded control chars and newlines', () => {
    for (const url of [
      'https://poke\napi.co/sprites/25.png',
      'https://pokeapi.co/sprites/\r25.png',
      'https://pokeapi.co/sprites/\t25.png',
    ]) {
      expect(validateSpriteUrl(url), `Control-char URL should be rejected: ${JSON.stringify(url)}`).toBeNull()
    }
  })

  it('validateSpriteUrl rejects null bytes', () => {
    expect(validateSpriteUrl('https://pokeapi.co/sprites/25\u0000.png')).toBeNull()
  })

  it('validateSpriteUrl rejects query string smuggling', () => {
    expect(validateSpriteUrl('https://pokeapi.co/sprites/25.png?next=https://evil.example')).toBeNull()
  })

  it('fetchPokemonDetail rejects NaN, Infinity, -Infinity, 9007199254740992, and 25.5 before calling fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const invalidIds = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 9007199254740992, 25.5]

    for (const badId of invalidIds) {
      await expect(fetchPokemonDetail(badId)).rejects.toThrow('Invalid Pokémon ID')
    }

    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('fetchPokemonDetail rejects non-finite height/weight and safely normalizes null sprites, non-object types/abilities, and non-finite/negative stats', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        id: 25,
        name: 'pikachu',
        height: Number.POSITIVE_INFINITY,
        weight: 60,
        sprites: null,
        types: [],
        abilities: [],
        stats: [],
      }),
    } as unknown as Response)

    await expect(fetchPokemonDetail(25)).rejects.toThrow('Received malformed PokéAPI response')

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        id: 25,
        name: 'pikachu',
        height: 4,
        weight: Number.NaN,
        sprites: null,
        types: [],
        abilities: [],
        stats: [],
      }),
    } as unknown as Response)

    await expect(fetchPokemonDetail(25)).rejects.toThrow('Received malformed PokéAPI response')

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        id: 25,
        name: 'pikachu',
        height: 4,
        weight: 60,
        sprites: null,
        types: [123],
        abilities: [null],
        stats: [
          { base_stat: Number.POSITIVE_INFINITY, stat: { name: 'hp' } },
          { base_stat: Number.NEGATIVE_INFINITY, stat: { name: 'attack' } },
          { base_stat: -25, stat: { name: 'defense' } },
        ],
      }),
    } as unknown as Response)

    const normalized = await fetchPokemonDetail(25)
    expect(normalized.spriteUrl).toBeNull()
    expect(normalized.types).toEqual([])
    expect(normalized.abilities).toEqual([])
    expect(normalized.stats.map((s) => s.value)).toEqual([0, 0, 0, 0, 0, 0])
    expect(normalized.totalStats).toBe(0)
  })

  it('handles malformed percent-encoding and non-integer ?pokemon= params safely without detail fetch', async () => {
    expect(() => readPokemonIdFromLocation('?pokemon=%E0%A4%A')).not.toThrow()
    expect(readPokemonIdFromLocation('?pokemon=%E0%A4%A')).toBeNull()

    for (const badSearch of [
      '/?page=2&pokemon=%E0%A4%A',
      '/?page=2&pokemon=%2B25',
      '/?page=2&pokemon=25.5',
      '/?page=2&pokemon=9007199254740992',
    ]) {
      cleanup()
      vi.restoreAllMocks()
      window.history.replaceState(null, '', badSearch)
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          makeListResponse([{ name: 'bulbasaur', url: 'https://pokeapi.co/api/v2/pokemon/1/' }], 40),
        )

      render(createElement(App, { client: createClient() }))
      await screen.findByText('#1')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(window.location.search).toBe('?page=2')
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    }
  })
})

describe('Logic Track — Pokemon Details', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.history.replaceState(null, '', '/')
  })

  it('normalizes combined malformed params /?page=-5&pokemon=abc to ?page=1 with no detail fetch', async () => {
    window.history.replaceState(null, '', '/?page=-5&pokemon=abc')
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        makeListResponse([{ name: 'bulbasaur', url: 'https://pokeapi.co/api/v2/pokemon/1/' }], 40),
      )

    render(createElement(App, { client: createClient() }))
    expect(await screen.findByText('#1')).toBeInTheDocument()
    await waitFor(() => {
      expect(window.location.search).toBe('?page=1')
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('normalizes non-canonical /?page=02&pokemon=025 to ?page=2&pokemon=25 and opens #25', async () => {
    window.history.replaceState(null, '', '/?page=02&pokemon=025')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/v2/pokemon?')) {
        return Promise.resolve(
          makeListResponse([{ name: 'pikachu', url: 'https://pokeapi.co/api/v2/pokemon/25/' }], 40),
        )
      }
      return Promise.resolve(new Response(JSON.stringify(makeDetailPayload(25, 'pikachu')), { status: 200 }))
    })

    render(createElement(App, { client: createClient() }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: '#25 pikachu' })).toBeInTheDocument()
    await waitFor(() => {
      expect(window.location.search).toBe('?page=2&pokemon=25')
    })
    expect(fetchSpy).toHaveBeenCalledWith('https://pokeapi.co/api/v2/pokemon?limit=20&offset=20', expect.anything())
    expect(fetchSpy).toHaveBeenCalledWith('https://pokeapi.co/api/v2/pokemon/25', expect.anything())
  })

  it('clamps out-of-range /?page=999999&pokemon=25 to totalPages via replaceState WITHOUT losing ?pokemon=25', async () => {
    window.history.replaceState(null, '', '/?page=999999&pokemon=25')
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('offset=199980')) {
        return Promise.resolve(makeListResponse([], 60))
      }
      if (url.includes('offset=40')) {
        return Promise.resolve(
          makeListResponse([{ name: 'zubat', url: 'https://pokeapi.co/api/v2/pokemon/41/' }], 60),
        )
      }
      return Promise.resolve(new Response(JSON.stringify(makeDetailPayload(25, 'pikachu')), { status: 200 }))
    })

    render(createElement(App, { client: createClient() }))

    expect(await screen.findByText('#41')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: '#25 pikachu' })).toBeInTheDocument()
    await waitFor(() => {
      expect(window.location.search).toBe('?page=3&pokemon=25')
    })
    expect(screen.getByText('Page 3 of 3')).toBeInTheDocument()
  })

  it('prevents duplicate pushState entries and duplicate detail fetches on synchronous double-click of a card button', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/v2/pokemon?')) {
        return Promise.resolve(
          makeListResponse([{ name: 'pikachu', url: 'https://pokeapi.co/api/v2/pokemon/25/' }], 20),
        )
      }
      return Promise.resolve(new Response(JSON.stringify(makeDetailPayload(25, 'pikachu')), { status: 200 }))
    })
    const pushSpy = vi.spyOn(window.history, 'pushState')

    render(createElement(App, { client: createClient() }))
    const cardBtn = await screen.findByRole('button', { name: /#25\s*pikachu/i })

    act(() => {
      cardBtn.click()
      cardBtn.click()
    })

    expect(await screen.findByRole('heading', { name: '#25 pikachu' })).toBeInTheDocument()
    expect(pushSpy).toHaveBeenCalledTimes(1)
    expect(window.location.search).toBe('?pokemon=25')
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('does not dismiss PokemonDetailDialog on non-Escape keys (Enter, Tab, a)', async () => {
    window.history.replaceState(null, '', '/?pokemon=25')
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/v2/pokemon?')) {
        return Promise.resolve(
          makeListResponse([{ name: 'pikachu', url: 'https://pokeapi.co/api/v2/pokemon/25/' }], 20),
        )
      }
      return Promise.resolve(new Response(JSON.stringify(makeDetailPayload(25, 'pikachu')), { status: 200 }))
    })

    render(createElement(App, { client: createClient() }))
    expect(await screen.findByRole('heading', { name: '#25 pikachu' })).toBeInTheDocument()

    for (const key of ['Enter', 'Tab', 'a']) {
      fireEvent.keyDown(window, { key })
    }

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(window.location.search).toBe('?pokemon=25')
  })

  it('renders #24 sprite cleanly after #25 sprite onError failure and popstate switch to #24', async () => {
    window.history.replaceState(null, '', '/?pokemon=25')
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/v2/pokemon?')) {
        return Promise.resolve(
          makeListResponse([
            { name: 'arbok', url: 'https://pokeapi.co/api/v2/pokemon/24/' },
            { name: 'pikachu', url: 'https://pokeapi.co/api/v2/pokemon/25/' },
          ]),
        )
      }
      if (url.endsWith('/api/v2/pokemon/24')) {
        return Promise.resolve(new Response(JSON.stringify(makeDetailPayload(24, 'arbok')), { status: 200 }))
      }
      return Promise.resolve(new Response(JSON.stringify(makeDetailPayload(25, 'pikachu')), { status: 200 }))
    })

    render(createElement(App, { client: createClient() }))
    const pikachuImg = await screen.findByRole('img', { name: 'pikachu' })
    fireEvent.error(pikachuImg)
    expect(screen.getByRole('img', { name: 'pikachu artwork unavailable' })).toBeInTheDocument()

    act(() => {
      window.history.pushState(null, '', '/?pokemon=24')
      fireEvent(window, new PopStateEvent('popstate'))
    })

    const arbokImg = await screen.findByRole('img', { name: 'arbok' })
    expect(arbokImg).toHaveAttribute('src', 'https://pokeapi.co/sprites/24.png')
  })

  it('resets failedSpriteUrl when navigating via popstate from #25 (failed) -> #24 -> back to #25', async () => {
    window.history.replaceState(null, '', '/?pokemon=25')
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/v2/pokemon?')) {
        return Promise.resolve(
          makeListResponse([
            { name: 'arbok', url: 'https://pokeapi.co/api/v2/pokemon/24/' },
            { name: 'pikachu', url: 'https://pokeapi.co/api/v2/pokemon/25/' },
          ]),
        )
      }
      if (url.endsWith('/api/v2/pokemon/24')) {
        return Promise.resolve(new Response(JSON.stringify(makeDetailPayload(24, 'arbok')), { status: 200 }))
      }
      return Promise.resolve(new Response(JSON.stringify(makeDetailPayload(25, 'pikachu')), { status: 200 }))
    })

    render(createElement(App, { client: createClient() }))
    const pikachuImg = await screen.findByRole('img', { name: 'pikachu' })
    fireEvent.error(pikachuImg)
    expect(screen.getByRole('img', { name: 'pikachu artwork unavailable' })).toBeInTheDocument()

    act(() => {
      window.history.pushState(null, '', '/?pokemon=24')
      fireEvent(window, new PopStateEvent('popstate'))
    })
    expect(await screen.findByRole('img', { name: 'arbok' })).toBeInTheDocument()

    act(() => {
      window.history.pushState(null, '', '/?pokemon=25')
      fireEvent(window, new PopStateEvent('popstate'))
    })
    expect(await screen.findByRole('heading', { name: '#25 pikachu' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'pikachu' })).toHaveAttribute(
      'src',
      'https://pokeapi.co/sprites/25.png',
    )
  })

  it('strips invalid ?pokemon=abc via replaceState on popstate to ?page=2&pokemon=abc while keeping ?page=2', async () => {
    window.history.replaceState(null, '', '/?page=2&pokemon=25')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/v2/pokemon?')) {
        return Promise.resolve(
          makeListResponse([{ name: 'pikachu', url: 'https://pokeapi.co/api/v2/pokemon/25/' }], 40),
        )
      }
      return Promise.resolve(new Response(JSON.stringify(makeDetailPayload(25, 'pikachu')), { status: 200 }))
    })

    render(createElement(App, { client: createClient() }))
    expect(await screen.findByRole('heading', { name: '#25 pikachu' })).toBeInTheDocument()
    const callsBeforePopstate = fetchSpy.mock.calls.length

    act(() => {
      window.history.pushState(null, '', '/?page=2&pokemon=abc')
      fireEvent(window, new PopStateEvent('popstate'))
    })

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(window.location.search).toBe('?page=2')
    })
    expect(fetchSpy).toHaveBeenCalledTimes(callsBeforePopstate)
  })

  it('ignores stale pending detail fetch for #25 resolving after closing and opening #1', async () => {
    let resolvePikachu!: (value: Response) => void
    const pendingPikachu = new Promise<Response>((resolve) => {
      resolvePikachu = resolve
    })

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/v2/pokemon?')) {
        return Promise.resolve(
          makeListResponse([
            { name: 'bulbasaur', url: 'https://pokeapi.co/api/v2/pokemon/1/' },
            { name: 'pikachu', url: 'https://pokeapi.co/api/v2/pokemon/25/' },
          ]),
        )
      }
      if (url.endsWith('/api/v2/pokemon/25')) {
        return pendingPikachu
      }
      return Promise.resolve(new Response(JSON.stringify(makeDetailPayload(1, 'bulbasaur')), { status: 200 }))
    })

    render(createElement(App, { client: createClient() }))
    const pikachuBtn = await screen.findByRole('button', { name: /#25\s*pikachu/i })
    fireEvent.click(pikachuBtn)

    expect(await screen.findByRole('status')).toHaveTextContent('Loading Pokémon details...')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /#1\s*bulbasaur/i }))
    expect(await screen.findByRole('heading', { name: '#1 bulbasaur' })).toBeInTheDocument()

    await act(async () => {
      resolvePikachu(new Response(JSON.stringify(makeDetailPayload(25, 'pikachu')), { status: 200 }))
      await Promise.resolve()
    })

    expect(screen.getByRole('heading', { name: '#1 bulbasaur' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '#25 pikachu' })).not.toBeInTheDocument()
  })
})
