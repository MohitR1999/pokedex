import '@testing-library/jest-dom/vitest'
import { QueryClient } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../src/App'
import appCss from '../src/App.css?raw'
import {
  MAX_SAFE_PAGE,
  PAGE_SIZE,
  buildPageSearch,
  clampPage,
  computeOffset,
  computeTotalPages,
  parsePageParam,
  readPageFromLocation,
  syncPageUrl,
} from '../src/lib/pagination'
import { extractPokemonId, fetchPokemonPage } from '../src/lib/pokeapi'

describe('pagination constants and math', () => {
  it('exposes fixed PAGE_SIZE and MAX_SAFE_PAGE', () => {
    expect(PAGE_SIZE).toBe(20)
    expect(MAX_SAFE_PAGE).toBe(10_000)
  })

  it('parses valid positive integer page params and trims whitespace', () => {
    expect(parsePageParam('1')).toBe(1)
    expect(parsePageParam('3')).toBe(3)
    expect(parsePageParam(' 4 ')).toBe(4)
  })

  it('defaults malformed, non-positive, or non-integer page params to 1', () => {
    expect(parsePageParam(null)).toBe(1)
    expect(parsePageParam(undefined)).toBe(1)
    expect(parsePageParam('')).toBe(1)
    expect(parsePageParam('0')).toBe(1)
    expect(parsePageParam('-5')).toBe(1)
    expect(parsePageParam('1.5')).toBe(1)
    expect(parsePageParam('abc')).toBe(1)
    expect(parsePageParam('1e4')).toBe(1)
    expect(parsePageParam('+2')).toBe(1)
  })

  it('clamps overflow and unsafe integer page params to MAX_SAFE_PAGE', () => {
    expect(parsePageParam('999999')).toBe(MAX_SAFE_PAGE)
    expect(parsePageParam('99999999999999999999')).toBe(MAX_SAFE_PAGE)
  })

  it('computes totalPages, clamps page bounds, and computes offsets safely', () => {
    expect(computeTotalPages(0)).toBe(1)
    expect(computeTotalPages(1)).toBe(1)
    expect(computeTotalPages(20)).toBe(1)
    expect(computeTotalPages(21)).toBe(2)
    expect(computeTotalPages(1302)).toBe(66)
    expect(computeTotalPages(Number.NaN)).toBe(1)

    expect(clampPage(0, 10)).toBe(1)
    expect(clampPage(5, 10)).toBe(5)
    expect(clampPage(99, 10)).toBe(10)
    expect(clampPage(5, 0)).toBe(1)

    expect(computeOffset(1)).toBe(0)
    expect(computeOffset(3)).toBe(40)
    expect(computeOffset(0)).toBe(0)
    expect(computeOffset(Number.NaN)).toBe(0)
  })
})

describe('URL query reading and synchronization', () => {
  it('reads and sanitizes ?page= from location search', () => {
    expect(readPageFromLocation('')).toBe(1)
    expect(readPageFromLocation('?page=3')).toBe(3)
    expect(readPageFromLocation('?foo=bar&page=-2')).toBe(1)
  })

  it('builds search strings preserving unrelated query params', () => {
    expect(buildPageSearch(4, '?foo=bar&page=2')).toBe('?foo=bar&page=4')
    expect(buildPageSearch(2, '')).toBe('?page=2')
  })

  it('syncs window history via pushState/replaceState and skips no-op updates', () => {
    window.history.replaceState(null, '', '/?foo=bar&page=1')
    const pushSpy = vi.spyOn(window.history, 'pushState')
    const replaceSpy = vi.spyOn(window.history, 'replaceState')

    syncPageUrl(1, 'replace')
    expect(replaceSpy).not.toHaveBeenCalled()

    syncPageUrl(2, 'push')
    expect(pushSpy).toHaveBeenCalledTimes(1)
    expect(window.location.search).toBe('?foo=bar&page=2')

    syncPageUrl(5, 'replace')
    expect(replaceSpy).toHaveBeenCalledTimes(1)
    expect(window.location.search).toBe('?foo=bar&page=5')

    pushSpy.mockRestore()
    replaceSpy.mockRestore()
    window.history.replaceState(null, '', '/')
  })
})

describe('extractPokemonId', () => {
  it('extracts positive integer IDs from trusted PokéAPI resource URLs', () => {
    expect(extractPokemonId('https://pokeapi.co/api/v2/pokemon/1/')).toBe(1)
    expect(extractPokemonId('https://pokeapi.co/api/v2/pokemon/25')).toBe(25)
  })

  it('rejects untrusted protocols, userinfo, foreign hosts, non-numeric paths, and invalid IDs', () => {
    expect(extractPokemonId('http://pokeapi.co/api/v2/pokemon/1/')).toBeNull()
    expect(extractPokemonId('https://user:pass@pokeapi.co/api/v2/pokemon/1/')).toBeNull()
    expect(extractPokemonId('https://pokeapi.co.evil.com/api/v2/pokemon/1/')).toBeNull()
    expect(extractPokemonId('javascript:alert(1)')).toBeNull()
    expect(extractPokemonId('https://pokeapi.co/api/v2/pokemon/pikachu/')).toBeNull()
    expect(extractPokemonId('https://pokeapi.co/api/v2/pokemon/0/')).toBeNull()
    expect(extractPokemonId('https://pokeapi.co/api/v2/pokemon/99999999999999999999/')).toBeNull()
    expect(extractPokemonId('not-a-url')).toBeNull()
  })
})

describe('fetchPokemonPage', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('requests exact limit=20&offset=40 for page 3 with AbortSignal and normalizes items', async () => {
    const controller = new AbortController()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          count: 45,
          next: null,
          previous: null,
          results: [
            { name: 'pikachu', url: 'https://pokeapi.co/api/v2/pokemon/25/' },
            { name: '', url: 'http://evil.example/pokemon/99/' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    const result = await fetchPokemonPage(3, controller.signal)
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://pokeapi.co/api/v2/pokemon?limit=20&offset=40',
      { signal: controller.signal },
    )
    expect(result).toEqual({
      count: 45,
      totalPages: 3,
      items: [
        { id: 25, displayId: '#25', name: 'pikachu' },
        { id: null, displayId: '#?', name: 'Unknown' },
      ],
    })
  })

  it('normalizes empty results cleanly', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ count: 0, next: null, previous: null, results: [] }), {
        status: 200,
      }),
    )

    await expect(fetchPokemonPage(1)).resolves.toEqual({
      count: 0,
      totalPages: 1,
      items: [],
    })
  })

  it('throws sanitized HTTP error without leaking response body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('internal stack trace details', { status: 500 }),
    )

    await expect(fetchPokemonPage(1)).rejects.toThrow('Failed to load Pokémon list (HTTP 500)')
  })

  it('throws malformed error on invalid JSON or unexpected payload shape', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('not-json', { status: 200 }))
    await expect(fetchPokemonPage(1)).rejects.toThrow('Received malformed PokéAPI response')

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ count: -1, results: 'bad' }), { status: 200 }),
    )
    await expect(fetchPokemonPage(1)).rejects.toThrow('Received malformed PokéAPI response')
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
          name: id === 1 ? 'bulbasaur' : `pokemon-${id}`,
          url: `https://pokeapi.co/api/v2/pokemon/${id}/`,
        }
      }),
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  })
}

describe('App Pokédex listing states', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.history.replaceState(null, '', '/')
  })

  it('shows initial loading status then renders 20 display-only cards with #id and name', async () => {
    let resolveFetch!: (value: Response) => void
    const pendingFetch = new Promise<Response>((resolve) => {
      resolveFetch = resolve
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockReturnValueOnce(pendingFetch)

    render(<App client={createTestQueryClient()} />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading Pokémon...')

    resolveFetch(makePokemonResponse(40, 1, 20))

    const cards = await screen.findAllByRole('article')
    expect(cards).toHaveLength(20)
    expect(screen.getByText('#1')).toBeInTheDocument()
    expect(screen.getByText('bulbasaur')).toBeInTheDocument()
    expect(screen.queryAllByRole('img')).toHaveLength(0)
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://pokeapi.co/api/v2/pokemon?limit=20&offset=0',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
  })

  it('renders empty state with disabled Previous and Next buttons', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(makePokemonResponse(0, 1, 0))

    render(<App client={createTestQueryClient()} />)

    expect(await screen.findByText('No Pokémon found.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
  })

  it('renders inline error alert promptly on failure and recovers on Retry', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('oops', { status: 500 }))
      .mockResolvedValueOnce(makePokemonResponse(20, 1, 20))

    render(<App client={createTestQueryClient()} />)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Failed to load Pokémon list (HTTP 500)')
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() => {
      expect(screen.getAllByRole('article')).toHaveLength(20)
    })
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })
})

describe('App pagination, transitions, URL sync, and popstate', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.history.replaceState(null, '', '/')
  })

  it('paginates Next/Previous with keepPreviousData, disables at boundaries, and updates ?page=', async () => {
    let resolvePage2!: (value: Response) => void
    const page2Promise = new Promise<Response>((resolve) => {
      resolvePage2 = resolve
    })

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makePokemonResponse(40, 1, 20))
      .mockReturnValueOnce(page2Promise)

    render(<App client={createTestQueryClient()} />)
    await screen.findByText('#1')

    const prevBtn = screen.getByRole('button', { name: 'Previous' })
    const nextBtn = screen.getByRole('button', { name: 'Next' })
    expect(prevBtn).toBeDisabled()
    expect(nextBtn).toBeEnabled()

    fireEvent.click(nextBtn)

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Updating page...')
    })
    expect(screen.getByText('#1')).toBeInTheDocument()
    expect(window.location.search).toBe('?page=2')
    expect(fetchSpy).toHaveBeenLastCalledWith(
      'https://pokeapi.co/api/v2/pokemon?limit=20&offset=20',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )

    resolvePage2(makePokemonResponse(40, 21, 20))

    await screen.findByText('#21')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
    expect(prevBtn).toBeEnabled()
    expect(nextBtn).toBeDisabled()

    fireEvent.click(prevBtn)
    await screen.findByText('#1')
    expect(window.location.search).toBe('?page=1')
  })

  it('reads initial ?page=3 and fetches offset=40', async () => {
    window.history.replaceState(null, '', '/?page=3')
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makePokemonResponse(80, 41, 20))

    render(<App client={createTestQueryClient()} />)

    expect(await screen.findByText('#41')).toBeInTheDocument()
    expect(screen.getByText('Page 3 of 4')).toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://pokeapi.co/api/v2/pokemon?limit=20&offset=40',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
  })

  it('sanitizes malformed initial ?page= and clamps out-of-range page after count resolves', async () => {
    window.history.replaceState(null, '', '/?page=-5')
    const replaceSpy = vi.spyOn(window.history, 'replaceState')
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makePokemonResponse(40, 1, 20))

    render(<App client={createTestQueryClient()} />)
    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(window.location.search).toBe('?page=1')
    expect(replaceSpy).toHaveBeenCalled()
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://pokeapi.co/api/v2/pokemon?limit=20&offset=0',
      expect.anything(),
    )

    cleanup()
    vi.restoreAllMocks()

    window.history.replaceState(null, '', '/?page=999999')
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makePokemonResponse(60, 1, 0))
      .mockResolvedValueOnce(makePokemonResponse(60, 41, 20))

    render(<App client={createTestQueryClient()} />)
    expect(await screen.findByText('#41')).toBeInTheDocument()
    await waitFor(() => {
      expect(window.location.search).toBe('?page=3')
    })
    expect(screen.getByText('Page 3 of 3')).toBeInTheDocument()
  })

  it('updates page and cards on browser popstate', async () => {
    window.history.replaceState(null, '', '/?page=1')
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makePokemonResponse(60, 1, 20))
      .mockResolvedValueOnce(makePokemonResponse(60, 21, 20))

    render(<App client={createTestQueryClient()} />)
    expect(await screen.findByText('#1')).toBeInTheDocument()

    window.history.pushState(null, '', '/?page=2')
    fireEvent(window, new PopStateEvent('popstate'))

    expect(await screen.findByText('#21')).toBeInTheDocument()
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument()
  })
})

describe('App.css layout contract', () => {
  it('defines Pokédex layout classes and removes Vite starter selectors', () => {
    for (const selector of [
      '.pokedex-app',
      '.pokemon-grid',
      '.pokemon-card',
      '.pagination-bar',
      '.status-banner',
      '.error-banner',
    ]) {
      expect(appCss).toContain(selector)
    }
    expect(appCss).not.toContain('.hero')
    expect(appCss).not.toContain('.ticks')
  })
})
