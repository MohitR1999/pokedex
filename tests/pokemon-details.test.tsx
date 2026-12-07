import '@testing-library/jest-dom/vitest'
import { QueryClient } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../src/App'
import appCss from '../src/App.css?raw'
import {
  MAX_POKEMON_ID,
  buildPokemonSearch,
  parsePokemonIdParam,
  readPokemonIdFromLocation,
  subscribePageSearch,
  syncPokemonUrl,
} from '../src/lib/pagination'
import { fetchPokemonDetail, validateSpriteUrl } from '../src/lib/pokeapi'

describe('pokemon URL & ID helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    window.history.replaceState(null, '', '/')
  })

  it('parses valid base-10 pokemon IDs within [1, MAX_POKEMON_ID] and rejects invalid inputs', () => {
    expect(MAX_POKEMON_ID).toBe(100_000)
    expect(parsePokemonIdParam('1')).toBe(1)
    expect(parsePokemonIdParam(' 025 ')).toBe(25)
    expect(parsePokemonIdParam('100000')).toBe(100_000)

    for (const invalid of [null, undefined, '', '0', '-5', '1.5', 'abc', '1e4', '+2', '100001', '99999999999999999999']) {
      expect(parsePokemonIdParam(invalid)).toBeNull()
    }
  })

  it('reads single valid ?pokemon= param and rejects missing or duplicate params', () => {
    expect(readPokemonIdFromLocation('')).toBeNull()
    expect(readPokemonIdFromLocation('?page=2')).toBeNull()
    expect(readPokemonIdFromLocation('?page=2&pokemon=25')).toBe(25)
    expect(readPokemonIdFromLocation('?pokemon=25&pokemon=99')).toBeNull()
    expect(readPokemonIdFromLocation('?pokemon=abc')).toBeNull()
  })

  it('builds pokemon search strings preserving ?page= without leaving trailing ?', () => {
    expect(buildPokemonSearch(25, '?page=2&foo=bar')).toBe('?page=2&foo=bar&pokemon=25')
    expect(buildPokemonSearch(null, '?page=2&pokemon=25')).toBe('?page=2')
    expect(buildPokemonSearch(null, '?pokemon=25')).toBe('')
    expect(buildPokemonSearch(100_001, '?page=3&pokemon=25')).toBe('?page=3')
  })

  it('syncs window history via push/replace, skips no-ops, strips invalid/duplicates, and notifies listeners', () => {
    const listener = vi.fn()
    const unsubscribe = subscribePageSearch(listener)

    window.history.replaceState(null, '', '/?page=2&pokemon=25')
    const pushSpy = vi.spyOn(window.history, 'pushState')
    const replaceSpy = vi.spyOn(window.history, 'replaceState')

    syncPokemonUrl(25, 'replace')
    expect(replaceSpy).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()

    syncPokemonUrl(null, 'push')
    expect(pushSpy).toHaveBeenCalledTimes(1)
    expect(window.location.search).toBe('?page=2')
    expect(listener).toHaveBeenCalledTimes(1)

    syncPokemonUrl(null, 'replace')
    expect(replaceSpy).not.toHaveBeenCalled()

    window.history.replaceState(null, '', '/?page=2&pokemon=25&pokemon=99')
    syncPokemonUrl(null, 'replace')
    expect(window.location.search).toBe('?page=2')

    syncPokemonUrl(6, 'push')
    expect(window.location.search).toBe('?page=2&pokemon=6')

    unsubscribe()
  })
})

describe('validateSpriteUrl & fetchPokemonDetail', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('allows only trusted HTTPS sprite origins and rejects traversal, userinfo, and unsafe schemes', () => {
    expect(
      validateSpriteUrl(
        'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/25.png',
      ),
    ).toBe(
      'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/25.png',
    )
    expect(validateSpriteUrl('https://pokeapi.co/media/sprites/25.png')).toBe(
      'https://pokeapi.co/media/sprites/25.png',
    )

    for (const bad of [
      null,
      undefined,
      '',
      '   ',
      'http://raw.githubusercontent.com/25.png',
      'javascript:alert(1)',
      'data:image/png;base64,AAA',
      'https://evil.example/25.png',
      'https://pokeapi.co.evil.com/25.png',
      'https://user:val@pokeapi.co/25.png',
      'https://pokeapi.co:8443/25.png',
      'https://pokeapi.co/sprites/../25.png',
      'https://pokeapi.co/sprites\\25.png',
      'https://pokeapi.co/%2e%2e/25.png',
      'https://pokeapi.co/%5c25.png',
    ]) {
      expect(validateSpriteUrl(bad)).toBeNull()
    }
  })

  it('rejects invalid pokemon IDs before issuing fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    for (const invalidId of [0, -1, 100_001, 1.5]) {
      await expect(fetchPokemonDetail(invalidId)).rejects.toThrow('Invalid Pokémon ID')
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('fetches pokemon detail, prefers official artwork, formats m/kg, sorts types/abilities, and maps 6 stats', async () => {
    const controller = new AbortController()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 25,
          name: 'pikachu',
          height: 4,
          weight: 60,
          sprites: {
            front_default: 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/25.png',
            other: {
              'official-artwork': {
                front_default:
                  'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/25.png',
              },
            },
          },
          types: [
            { slot: 2, type: { name: 'flying' } },
            { slot: 1, type: { name: 'electric' } },
          ],
          abilities: [
            { slot: 3, is_hidden: true, ability: { name: 'lightning-rod' } },
            { slot: 1, is_hidden: false, ability: { name: 'static' } },
          ],
          stats: [
            { base_stat: 90, stat: { name: 'speed' } },
            { base_stat: 35, stat: { name: 'hp' } },
            { base_stat: 55, stat: { name: 'attack' } },
            { base_stat: 40, stat: { name: 'defense' } },
            { base_stat: 50, stat: { name: 'special-attack' } },
            { base_stat: 50, stat: { name: 'special-defense' } },
          ],
        }),
        { status: 200 },
      ),
    )

    const detail = await fetchPokemonDetail(25, controller.signal)
    expect(fetchSpy).toHaveBeenCalledWith('https://pokeapi.co/api/v2/pokemon/25', {
      signal: controller.signal,
    })
    expect(detail).toEqual({
      id: 25,
      displayId: '#25',
      name: 'pikachu',
      spriteUrl:
        'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/25.png',
      types: ['electric', 'flying'],
      height: '0.4 m',
      weight: '6.0 kg',
      abilities: [
        { name: 'static', isHidden: false },
        { name: 'lightning-rod', isHidden: true },
      ],
      stats: [
        { key: 'hp', label: 'HP', value: 35 },
        { key: 'attack', label: 'Attack', value: 55 },
        { key: 'defense', label: 'Defense', value: 40 },
        { key: 'special-attack', label: 'Sp. Atk', value: 50 },
        { key: 'special-defense', label: 'Sp. Def', value: 50 },
        { key: 'speed', label: 'Speed', value: 90 },
      ],
      totalStats: 320,
    })
  })

  it('falls back to front_default or null when artwork is missing/untrusted and sanitizes HTTP/malformed errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 1,
          name: 'bulbasaur',
          height: 7,
          weight: 69,
          sprites: {
            front_default: 'https://pokeapi.co/media/sprites/1.png',
            other: { 'official-artwork': { front_default: 'http://evil.example/1.png' } },
          },
          types: [{ slot: 1, type: { name: 'grass' } }],
          abilities: [],
          stats: [],
        }),
        { status: 200 },
      ),
    )

    const fallbackDetail = await fetchPokemonDetail(1)
    expect(fallbackDetail.spriteUrl).toBe('https://pokeapi.co/media/sprites/1.png')

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('not found body', { status: 404 }))
    await expect(fetchPokemonDetail(99999)).rejects.toThrow('Failed to load Pokémon details (HTTP 404)')

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('bad-json', { status: 200 }))
    await expect(fetchPokemonDetail(1)).rejects.toThrow('Received malformed PokéAPI response')

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ name: '', height: -1, weight: 10 }), { status: 200 }),
    )
    await expect(fetchPokemonDetail(1)).rejects.toThrow('Received malformed PokéAPI response')
  })
})

function makeListResponse(count: number, items: Array<{ name: string; url: string }>) {
  return new Response(
    JSON.stringify({ count, next: null, previous: null, results: items }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

function makeTwentyPokemonList(startId = 1, count = 40) {
  return makeListResponse(
    count,
    Array.from({ length: 20 }, (_, i) => {
      const id = startId + i
      return {
        name: id === 1 ? 'bulbasaur' : id === 25 ? 'pikachu' : `pokemon-${id}`,
        url: `https://pokeapi.co/api/v2/pokemon/${id}/`,
      }
    }),
  )
}

function makeDetailResponse(id: number, name = 'pikachu', overrides: Record<string, unknown> = {}) {
  return new Response(
    JSON.stringify({
      id,
      name,
      height: 4,
      weight: 60,
      sprites: {
        front_default: `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${id}.png`,
        other: {
          'official-artwork': {
            front_default: `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${id}.png`,
          },
        },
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
      ...overrides,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

function createTestClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
}

describe('Interactive cards, ?pokemon= URL sync, and modal dismissal', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.history.replaceState(null, '', '/')
  })

  it('renders interactive card buttons, keeps #? disabled, and preserves listing semantics', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeListResponse(2, [
        { name: 'bulbasaur', url: 'https://pokeapi.co/api/v2/pokemon/1/' },
        { name: 'mystery', url: 'https://evil.example/pokemon/99/' },
      ]),
    )

    render(<App client={createTestClient()} />)
    await screen.findByText('#1')

    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    expect(screen.queryAllByRole('img')).toHaveLength(0)

    const validBtn = screen.getByRole('button', { name: /#1\s*bulbasaur/i })
    const disabledBtn = screen.getByRole('button', { name: /#\?\s*mystery/i })
    expect(validBtn).toBeEnabled()
    expect(disabledBtn).toBeDisabled()

    fireEvent.click(disabledBtn)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(window.location.search).toBe('')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('opens loading dialog on card click and dismisses via Close, Escape, backdrop, and popstate preserving ?page=', async () => {
    window.history.replaceState(null, '', '/?page=2')
    let resolveDetail!: (res: Response) => void
    const pendingDetail = new Promise<Response>((resolve) => {
      resolveDetail = resolve
    })

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/v2/pokemon?')) {
        return Promise.resolve(makeTwentyPokemonList(21, 60))
      }
      return pendingDetail
    })

    render(<App client={createTestClient()} />)
    const cardBtn = await screen.findByRole('button', { name: /#25\s*pikachu/i })

    fireEvent.click(cardBtn)
    expect(window.location.search).toBe('?page=2&pokemon=25')

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(screen.getByRole('status')).toHaveTextContent('Loading Pokémon details...')

    // Clicking inside dialog surface does NOT close it
    fireEvent.click(dialog)
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    // Close button removes ?pokemon= and preserves ?page=2
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(window.location.search).toBe('?page=2')

    // Reopen and close via Escape
    resolveDetail(makeDetailResponse(25, 'pikachu'))
    fireEvent.click(cardBtn)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(window.location.search).toBe('?page=2')

    // Reopen and close via backdrop click
    fireEvent.click(cardBtn)
    const backdrop = screen.getByTestId('detail-backdrop')
    fireEvent.click(backdrop)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(window.location.search).toBe('?page=2')

    // Browser popstate opens and closes dialog
    window.history.pushState(null, '', '/?page=2&pokemon=25')
    fireEvent(window, new PopStateEvent('popstate'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    window.history.pushState(null, '', '/?page=2')
    fireEvent(window, new PopStateEvent('popstate'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens deep-linked ?page=2&pokemon=25, normalizes ?pokemon=025, and strips invalid/duplicate ?pokemon= without detail fetch', async () => {
    window.history.replaceState(null, '', '/?page=2&pokemon=025')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/v2/pokemon?')) {
        return Promise.resolve(makeTwentyPokemonList(21, 60))
      }
      return Promise.resolve(makeDetailResponse(25, 'pikachu'))
    })

    render(<App client={createTestClient()} />)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    await waitFor(() => {
      expect(window.location.search).toBe('?page=2&pokemon=25')
    })
    expect(fetchSpy).toHaveBeenCalledWith('https://pokeapi.co/api/v2/pokemon/25', expect.anything())

    // Closing from root clears ? without leaving trailing '?'
    cleanup()
    vi.restoreAllMocks()
    window.history.replaceState(null, '', '/?pokemon=25')
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/v2/pokemon?')) {
        return Promise.resolve(makeTwentyPokemonList(1, 20))
      }
      return Promise.resolve(makeDetailResponse(25, 'pikachu'))
    })
    render(<App client={createTestClient()} />)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(window.location.search).toBe('')

    // Invalid, duplicate, and out-of-bounds ?pokemon= are stripped via replaceState with 0 detail fetches
    for (const badSearch of ['/?page=2&pokemon=abc', '/?page=2&pokemon=100001', '/?page=2&pokemon=25&pokemon=99']) {
      cleanup()
      vi.restoreAllMocks()
      window.history.replaceState(null, '', badSearch)
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(makeTwentyPokemonList(21, 60))

      render(<App client={createTestClient()} />)
      await screen.findByText('#21')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(window.location.search).toBe('?page=2')
      expect(spy).toHaveBeenCalledTimes(1)
    }
  })
})

describe('Full detail rendering, caching, error retry, and sprite fallback', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.history.replaceState(null, '', '/')
  })

  it('renders artwork, types, measurements, hidden abilities, 6 stats + total, and caches revisits', async () => {
    let detailFetchCount = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/v2/pokemon?')) {
        return Promise.resolve(makeTwentyPokemonList(21, 60))
      }
      detailFetchCount += 1
      return Promise.resolve(
        makeDetailResponse(25, 'pikachu', {
          types: [
            { slot: 2, type: { name: 'flying' } },
            { slot: 1, type: { name: 'electric' } },
          ],
          abilities: [
            { slot: 2, is_hidden: true, ability: { name: 'lightning-rod' } },
            { slot: 1, is_hidden: false, ability: { name: 'static' } },
          ],
        }),
      )
    })

    window.history.replaceState(null, '', '/?page=2')
    render(<App client={createTestClient()} />)
    const cardBtn = await screen.findByRole('button', { name: /#25\s*pikachu/i })
    fireEvent.click(cardBtn)

    const img = await screen.findByRole('img', { name: 'pikachu' })
    expect(img).toHaveClass('detail-sprite')
    expect(img).toHaveAttribute(
      'src',
      'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/25.png',
    )
    expect(screen.getByRole('heading', { name: '#25 pikachu' })).toBeInTheDocument()
    expect(screen.getByText('electric')).toBeInTheDocument()
    expect(screen.getByText('flying')).toBeInTheDocument()
    expect(screen.getByText('0.4 m')).toBeInTheDocument()
    expect(screen.getByText('6.0 kg')).toBeInTheDocument()
    expect(screen.getByText('static')).toBeInTheDocument()
    expect(screen.getByText(/lightning-rod\s*\(Hidden\)/)).toBeInTheDocument()
    for (const label of ['HP', 'Attack', 'Defense', 'Sp. Atk', 'Sp. Def', 'Speed']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
    expect(screen.getByText('Total')).toBeInTheDocument()
    expect(screen.getByText('320')).toBeInTheDocument()
    expect(detailFetchCount).toBe(1)

    // Close and revisit -> served from React Query cache with 0 extra fetches
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(cardBtn)
    expect(await screen.findByRole('heading', { name: '#25 pikachu' })).toBeInTheDocument()
    expect(detailFetchCount).toBe(1)
  })

  it('renders inline error alert on detail failure without auto-retry and recovers on Retry', async () => {
    let detailAttempts = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/v2/pokemon?')) {
        return Promise.resolve(makeTwentyPokemonList(21, 60))
      }
      detailAttempts += 1
      if (detailAttempts === 1) {
        return Promise.resolve(new Response('not found', { status: 404 }))
      }
      return Promise.resolve(makeDetailResponse(25, 'pikachu'))
    })

    window.history.replaceState(null, '', '/?page=2&pokemon=25')
    render(<App client={createTestClient()} />)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveClass('error-banner')
    expect(alert).toHaveTextContent('Failed to load Pokémon details (HTTP 404)')
    expect(detailAttempts).toBe(1)
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('heading', { name: '#25 pikachu' })).toBeInTheDocument()
    expect(detailAttempts).toBe(2)
  })

  it('renders fallback placeholder for missing sprites and unmounts img on first onError without looping', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/v2/pokemon?')) {
        return Promise.resolve(makeTwentyPokemonList(21, 60))
      }
      if (url.endsWith('/24')) {
        return Promise.resolve(
          makeDetailResponse(24, 'arbok', {
            sprites: { front_default: null, other: {} },
          }),
        )
      }
      return Promise.resolve(makeDetailResponse(25, 'pikachu'))
    })

    window.history.replaceState(null, '', '/?page=2&pokemon=24')
    render(<App client={createTestClient()} />)
    expect(await screen.findByRole('img', { name: 'arbok artwork unavailable' })).toHaveClass(
      'detail-sprite-placeholder',
    )

    // Switch to #25 and trigger onError on <img>
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(await screen.findByRole('button', { name: /#25\s*pikachu/i }))

    const pikachuImg = await screen.findByRole('img', { name: 'pikachu' })
    fireEvent.error(pikachuImg)

    expect(await screen.findByRole('img', { name: 'pikachu artwork unavailable' })).toHaveTextContent(
      'No image available',
    )
    expect(screen.queryByRole('img', { name: 'pikachu' })).not.toBeInTheDocument()
  })
})

describe('Detail modal & interactive card CSS contract', () => {
  it('defines styles for interactive card buttons, modal backdrop/dialog, sprite placeholder, chips, and stat bars', () => {
    for (const selector of [
      '.pokemon-card-button',
      '.pokemon-card-button:disabled',
      '.detail-backdrop',
      '.detail-dialog',
      '.detail-header',
      '.detail-close-btn',
      '.detail-sprite',
      '.detail-sprite-placeholder',
      '.detail-types',
      '.detail-chip',
      '.detail-abilities',
      '.detail-stats',
      '.detail-stat-bar',
      '.detail-stats-total',
    ]) {
      expect(appCss).toContain(selector)
    }
  })
})
