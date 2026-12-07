import {
  MAX_SAFE_PAGE,
  PAGE_SIZE,
  clampPage,
  computeOffset,
  computeTotalPages,
} from './pagination'

export interface PokeApiNamedResource {
  name: string
  url: string
}

export interface PokeApiListResponse {
  count: number
  next: string | null
  previous: string | null
  results: PokeApiNamedResource[]
}

export interface PokemonListItem {
  id: number | null
  displayId: string
  name: string
}

export interface PokemonPageData {
  count: number
  totalPages: number
  items: PokemonListItem[]
}

const TRUSTED_API_ORIGIN = 'https://pokeapi.co'
const POKEMON_RESOURCE_PATH = /^\/api\/v2\/pokemon\/(\d+)\/?$/

/** Extract a positive safe Pokédex ID from a trusted PokéAPI resource URL. */
export function extractPokemonId(rawUrl: string): number | null {
  if (typeof rawUrl !== 'string' || rawUrl.includes('..')) {
    return null
  }

  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return null
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.origin !== TRUSTED_API_ORIGIN ||
    !parsed.href.startsWith(`${TRUSTED_API_ORIGIN}/`) ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    return null
  }

  const match = POKEMON_RESOURCE_PATH.exec(parsed.pathname)
  if (!match) {
    return null
  }

  const id = Number.parseInt(match[1], 10)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

function isValidListResponse(payload: unknown): payload is PokeApiListResponse {
  if (typeof payload !== 'object' || payload === null) {
    return false
  }
  const candidate = payload as Record<string, unknown>
  return (
    typeof candidate.count === 'number' &&
    Number.isSafeInteger(candidate.count) &&
    candidate.count >= 0 &&
    Array.isArray(candidate.results)
  )
}

function normalizePokemonItem(rawItem: unknown): PokemonListItem {
  const item = typeof rawItem === 'object' && rawItem !== null ? (rawItem as Record<string, unknown>) : {}
  const name = typeof item.name === 'string' && item.name.trim() !== '' ? item.name : 'Unknown'
  const id = typeof item.url === 'string' ? extractPokemonId(item.url) : null
  return {
    id,
    displayId: id !== null ? `#${id}` : '#?',
    name,
  }
}

/** Fetch and normalize a bounded page of Pokémon from the public PokéAPI. */
export async function fetchPokemonPage(page: number, signal?: AbortSignal): Promise<PokemonPageData> {
  const safePage = clampPage(page, MAX_SAFE_PAGE)
  const offset = computeOffset(safePage)
  const url = `${TRUSTED_API_ORIGIN}/api/v2/pokemon?limit=${PAGE_SIZE}&offset=${offset}`

  const response = await fetch(url, { signal })
  if (!response.ok) {
    throw new Error(`Failed to load Pokémon list (HTTP ${response.status})`)
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new Error('Received malformed PokéAPI response')
  }

  if (!isValidListResponse(payload)) {
    throw new Error('Received malformed PokéAPI response')
  }

  return {
    count: payload.count,
    totalPages: computeTotalPages(payload.count),
    items: payload.results.map(normalizePokemonItem),
  }
}
