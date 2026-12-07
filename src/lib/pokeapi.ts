import {
  MAX_POKEMON_ID,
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

export interface PokemonAbility {
  name: string
  isHidden: boolean
}

export interface PokemonStat {
  key: 'hp' | 'attack' | 'defense' | 'special-attack' | 'special-defense' | 'speed'
  label: 'HP' | 'Attack' | 'Defense' | 'Sp. Atk' | 'Sp. Def' | 'Speed'
  value: number
}

export interface PokemonDetail {
  id: number
  displayId: string
  name: string
  spriteUrl: string | null
  types: string[]
  height: string
  weight: string
  abilities: PokemonAbility[]
  stats: PokemonStat[]
  totalStats: number
}

const TRUSTED_API_ORIGIN = 'https://pokeapi.co'
const TRUSTED_SPRITE_ORIGINS: ReadonlySet<string> = new Set([
  'https://raw.githubusercontent.com',
  'https://pokeapi.co',
])
const POKEMON_RESOURCE_PATH = /^\/api\/v2\/pokemon\/(\d+)\/?$/
const CANONICAL_STATS: ReadonlyArray<{ key: PokemonStat['key']; label: PokemonStat['label'] }> = [
  { key: 'hp', label: 'HP' },
  { key: 'attack', label: 'Attack' },
  { key: 'defense', label: 'Defense' },
  { key: 'special-attack', label: 'Sp. Atk' },
  { key: 'special-defense', label: 'Sp. Def' },
  { key: 'speed', label: 'Speed' },
]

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

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

/** Validate a PokéAPI sprite URL against trusted HTTPS origins without traversal or userinfo. */
export function validateSpriteUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') {
    return null
  }
  const trimmed = rawUrl.trim()
  if (
    trimmed === '' ||
    hasControlChar(trimmed) ||
    trimmed.includes('..') ||
    trimmed.includes('\\') ||
    /%2e|%5c/i.test(trimmed)
  ) {
    return null
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (
    parsed.protocol !== 'https:' ||
    !TRUSTED_SPRITE_ORIGINS.has(parsed.origin) ||
    !parsed.href.startsWith(`${parsed.origin}/`) ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    parsed.pathname.includes('..') ||
    parsed.pathname.includes('\\')
  ) {
    return null
  }

  return parsed.href
}

interface RawDetailPayload {
  id?: unknown
  name: string
  height: number
  weight: number
  sprites?: unknown
  types: unknown[]
  abilities: unknown[]
  stats: unknown[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isValidDetailResponse(payload: unknown): payload is RawDetailPayload {
  if (!isRecord(payload)) {
    return false
  }
  return (
    typeof payload.name === 'string' &&
    payload.name.trim() !== '' &&
    typeof payload.height === 'number' &&
    Number.isFinite(payload.height) &&
    payload.height >= 0 &&
    typeof payload.weight === 'number' &&
    Number.isFinite(payload.weight) &&
    payload.weight >= 0 &&
    Array.isArray(payload.types) &&
    Array.isArray(payload.abilities) &&
    Array.isArray(payload.stats)
  )
}

function sortBySlot(entries: unknown[]): Record<string, unknown>[] {
  return entries
    .filter(isRecord)
    .slice()
    .sort((a, b) => {
      const slotA = typeof a.slot === 'number' && Number.isFinite(a.slot) ? a.slot : Number.MAX_SAFE_INTEGER
      const slotB = typeof b.slot === 'number' && Number.isFinite(b.slot) ? b.slot : Number.MAX_SAFE_INTEGER
      return slotA - slotB
    })
}

function resolveSpriteUrl(sprites: unknown): string | null {
  if (!isRecord(sprites)) {
    return null
  }
  const other = isRecord(sprites.other) ? sprites.other : null
  const officialArtwork = other && isRecord(other['official-artwork']) ? other['official-artwork'] : null
  return (
    validateSpriteUrl(officialArtwork?.front_default) ??
    validateSpriteUrl(sprites.front_default) ??
    null
  )
}

function extractTypes(rawTypes: unknown[]): string[] {
  const types: string[] = []
  for (const entry of sortBySlot(rawTypes)) {
    if (isRecord(entry.type) && typeof entry.type.name === 'string' && entry.type.name.trim() !== '') {
      types.push(entry.type.name)
    }
  }
  return types
}

function extractAbilities(rawAbilities: unknown[]): PokemonAbility[] {
  const abilities: PokemonAbility[] = []
  for (const entry of sortBySlot(rawAbilities)) {
    if (
      isRecord(entry.ability) &&
      typeof entry.ability.name === 'string' &&
      entry.ability.name.trim() !== ''
    ) {
      abilities.push({
        name: entry.ability.name,
        isHidden: entry.is_hidden === true,
      })
    }
  }
  return abilities
}

function extractStats(rawStats: unknown[]): { stats: PokemonStat[]; totalStats: number } {
  const statValues = new Map<string, number>()
  for (const entry of rawStats) {
    if (
      isRecord(entry) &&
      isRecord(entry.stat) &&
      typeof entry.stat.name === 'string' &&
      typeof entry.base_stat === 'number' &&
      Number.isFinite(entry.base_stat)
    ) {
      statValues.set(entry.stat.name, Math.max(0, Math.trunc(entry.base_stat)))
    }
  }

  let totalStats = 0
  const stats = CANONICAL_STATS.map(({ key, label }) => {
    const value = statValues.get(key) ?? 0
    totalStats += value
    return { key, label, value }
  })

  return { stats, totalStats }
}

/** Fetch and normalize detailed attributes for a validated Pokédex ID. */
export async function fetchPokemonDetail(id: number, signal?: AbortSignal): Promise<PokemonDetail> {
  if (!Number.isSafeInteger(id) || id < 1 || id > MAX_POKEMON_ID) {
    throw new Error('Invalid Pokémon ID')
  }

  const response = await fetch(`${TRUSTED_API_ORIGIN}/api/v2/pokemon/${id}`, { signal })
  if (!response.ok) {
    throw new Error(`Failed to load Pokémon details (HTTP ${response.status})`)
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new Error('Received malformed PokéAPI response')
  }

  if (!isValidDetailResponse(payload)) {
    throw new Error('Received malformed PokéAPI response')
  }

  const resolvedId =
    typeof payload.id === 'number' && Number.isSafeInteger(payload.id) && payload.id >= 1
      ? payload.id
      : id
  const { stats, totalStats } = extractStats(payload.stats)

  return {
    id: resolvedId,
    displayId: `#${resolvedId}`,
    name: payload.name,
    spriteUrl: resolveSpriteUrl(payload.sprites),
    types: extractTypes(payload.types),
    height: `${(payload.height / 10).toFixed(1)} m`,
    weight: `${(payload.weight / 10).toFixed(1)} kg`,
    abilities: extractAbilities(payload.abilities),
    stats,
    totalStats,
  }
}
