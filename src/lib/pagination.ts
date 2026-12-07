export const PAGE_SIZE = 20
export const MAX_SAFE_PAGE = 10_000
export const MAX_POKEMON_ID = 100_000

/** Parse and clamp an external `page` query parameter into `[1, MAX_SAFE_PAGE]`. */
export function parsePageParam(raw: string | null | undefined): number {
  if (typeof raw !== 'string') {
    return 1
  }

  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) {
    return 1
  }

  const parsed = Number(trimmed)
  if (parsed === 0) {
    return 1
  }

  if (!Number.isSafeInteger(parsed) || parsed > MAX_SAFE_PAGE) {
    return MAX_SAFE_PAGE
  }

  return parsed
}

/** Compute the total number of pages for a given total item count, bounded to `[1, MAX_SAFE_PAGE]`. */
export function computeTotalPages(count: number): number {
  const safeCount = Number.isFinite(count) ? Math.max(0, count) : 0
  return Math.min(MAX_SAFE_PAGE, Math.max(1, Math.ceil(safeCount / PAGE_SIZE)))
}

/** Clamp a page number within `[1, totalPages]`. */
export function clampPage(page: number, totalPages: number): number {
  const safeTotal = Number.isFinite(totalPages) ? Math.max(1, Math.trunc(totalPages)) : 1
  const safePage = Number.isFinite(page) ? Math.trunc(page) : 1
  return Math.min(safeTotal, Math.max(1, safePage))
}

/** Compute the zero-based API offset for a bounded 1-based page number. */
export function computeOffset(page: number): number {
  const safePage = clampPage(page, MAX_SAFE_PAGE)
  return (safePage - 1) * PAGE_SIZE
}

/** Read and sanitize the `?page=` query parameter from a search string. */
export function readPageFromLocation(search: string): number {
  return parsePageParam(new URLSearchParams(search).get('page'))
}

/** Build an updated query string with `page` set while preserving other params. */
export function buildPageSearch(page: number, currentSearch: string): string {
  const safePage = clampPage(page, MAX_SAFE_PAGE)
  const params = new URLSearchParams(currentSearch)
  params.set('page', String(safePage))
  return `?${params.toString()}`
}

const urlListeners = new Set<() => void>()

function notifyUrlListeners(): void {
  for (const listener of urlListeners) {
    listener()
  }
}

/** Subscribe to `?page=` URL updates from `syncPageUrl` and browser `popstate`. */
export function subscribePageSearch(listener: () => void): () => void {
  urlListeners.add(listener)
  window.addEventListener('popstate', listener)
  return () => {
    urlListeners.delete(listener)
    window.removeEventListener('popstate', listener)
  }
}

function commitHistorySearch(nextSearch: string, mode: 'push' | 'replace'): void {
  const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`
  if (mode === 'push') {
    window.history.pushState(null, '', nextUrl)
  } else {
    window.history.replaceState(null, '', nextUrl)
  }
  notifyUrlListeners()
}

/** Synchronize `window.location` `?page=` via `pushState` or `replaceState` if changed. */
export function syncPageUrl(page: number, mode: 'push' | 'replace'): void {
  const safePage = clampPage(page, MAX_SAFE_PAGE)
  const currentParams = new URLSearchParams(window.location.search)
  const pageValues = currentParams.getAll('page')
  if (pageValues.length === 1 && pageValues[0] === String(safePage)) {
    return
  }

  commitHistorySearch(buildPageSearch(safePage, window.location.search), mode)
}

function normalizeValidPokemonId(pokemonId: number | null): number | null {
  return pokemonId !== null && Number.isSafeInteger(pokemonId) && pokemonId >= 1 && pokemonId <= MAX_POKEMON_ID
    ? pokemonId
    : null
}

/** Parse and validate an external `pokemon` query parameter into `[1, MAX_POKEMON_ID]`. */
export function parsePokemonIdParam(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string') {
    return null
  }
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) {
    return null
  }
  const parsed = Number(trimmed)
  return normalizeValidPokemonId(parsed)
}

/** Read a single valid `?pokemon=` ID from a location search string (returns `null` if missing or duplicated). */
export function readPokemonIdFromLocation(search: string): number | null {
  const values = new URLSearchParams(search).getAll('pokemon')
  return values.length === 1 ? parsePokemonIdParam(values[0]) : null
}

/** Build an updated query string with `?pokemon=` set or removed while preserving other params. */
export function buildPokemonSearch(pokemonId: number | null, currentSearch: string): string {
  const params = new URLSearchParams(currentSearch)
  const validId = normalizeValidPokemonId(pokemonId)
  if (validId === null) {
    params.delete('pokemon')
  } else {
    params.set('pokemon', String(validId))
  }
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

/** Synchronize `window.location` `?pokemon=` via `pushState` or `replaceState` if changed. */
export function syncPokemonUrl(pokemonId: number | null, mode: 'push' | 'replace'): void {
  const targetId = normalizeValidPokemonId(pokemonId)
  const values = new URLSearchParams(window.location.search).getAll('pokemon')
  if (
    (targetId === null && values.length === 0) ||
    (targetId !== null && values.length === 1 && values[0] === String(targetId))
  ) {
    return
  }

  commitHistorySearch(buildPokemonSearch(targetId, window.location.search), mode)
}
