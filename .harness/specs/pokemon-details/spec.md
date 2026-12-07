---
status: approved
---
# Technical Spec: Pokemon Details

## 1. Overview & Architecture
Extend the static SPA Pokédex (`/pokedex/`-compatible) with an accessible Pokémon detail modal (`role="dialog"`, `aria-modal="true"`) synchronized with the `?pokemon=<id>` URL query parameter while preserving `?page=<n>` pagination state.

- Listing cards with valid Pokédex IDs (`item.id !== null`) contain an interactive `<button type="button">` inside each `<article className="pokemon-card">` so existing listing semantics (`role="article"`, zero `<a>` links, zero `<img>` tags in the listing grid) remain intact.
- Cards with `item.id === null` (`#?`) render a disabled control and never trigger detail navigation or API requests.
- Selecting a Pokémon pushes `?pokemon=<id>` via `window.history.pushState` (preserving `?page=<n>`). Closing via **Close**, `Escape`, backdrop click, or browser `popstate` removes `?pokemon=` while preserving `?page=<n>`.
- `PokemonDetailDialog` queries `GET https://pokeapi.co/api/v2/pokemon/{id}` through `@tanstack/react-query` v5 (`['pokemon', 'detail', pokemonId]`, `retry: false`) and renders normalized artwork/sprite, `#id`, name, types, metric height/weight (`m`/`kg`), abilities (marking hidden abilities), and 6 base stats plus total.

---

## Target Files
- `src/lib/pagination.ts` — Export `MAX_POKEMON_ID = 100_000`, `parsePokemonIdParam`, `readPokemonIdFromLocation`, `buildPokemonSearch`, and `syncPokemonUrl` (preserving `?page=` and unrelated query params, omitting trailing `?` when empty, and notifying `urlListeners`).
- `src/lib/pokeapi.ts` — Export `PokemonAbility`, `PokemonStat`, `PokemonDetail`, `validateSpriteUrl`, and `fetchPokemonDetail(id, signal)`.
- `src/App.tsx` — Make valid listing cards interactive `<button type="button">` controls, keep `#?` cards disabled, integrate `?pokemon=` URL reading/normalization (`replaceState` strips invalid/duplicate `?pokemon=` while preserving `?page=`), and render `PokemonDetailDialog`.
- `src/App.css` — Style interactive/disabled card buttons, modal backdrop, dialog surface, header/close controls, sprite & placeholder container, type/ability chips, and base stat bars/total row.
- `tests/pokemon-details.test.tsx` — Unit and React Testing Library integration tests covering `FR-1..FR-5`, `EC-1..EC-5`, and `SEC-1..SEC-4`.
- `tests/adversarial/pokemon-details.adversarial.test.ts` — Red-team adversarial exploit tests for `?pokemon=` bounds/injection, duplicate query params, sprite origin/scheme/traversal bypasses, `onError` loop prevention, `#?` disabled state, XSS payloads, and zero-PII/unsafe-DOM static scans.

---

## 2. Data & API Contracts

### 2.1 URL & ID Contracts (`src/lib/pagination.ts`)
- **Constant:** `export const MAX_POKEMON_ID = 100_000`
- **`parsePokemonIdParam(raw: string | null | undefined): number | null`**
  - Returns `null` if `raw` is not a string, or if `raw.trim()` does not match `/^\d+$/`.
  - Parses base-10 `Number(trimmed)`; returns `null` if `!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_POKEMON_ID`.
  - Returns the valid integer in `[1, MAX_POKEMON_ID]`.
- **`readPokemonIdFromLocation(search: string): number | null`**
  - Uses `new URLSearchParams(search).getAll('pokemon')`.
  - Returns `null` if `values.length !== 1` (rejects missing or duplicate `?pokemon=` params so duplicates never trigger a detail fetch).
  - Returns `parsePokemonIdParam(values[0])`.
- **`buildPokemonSearch(pokemonId: number | null, currentSearch: string): string`**
  - Copies `new URLSearchParams(currentSearch)`.
  - If `pokemonId === null`, deletes `'pokemon'`.
  - Otherwise validates `pokemonId` (`Number.isSafeInteger(pokemonId) && pokemonId >= 1 && pokemonId <= MAX_POKEMON_ID`); if valid, calls `params.set('pokemon', String(pokemonId))`, else deletes `'pokemon'`.
  - Preserves `?page=` and all other query parameters.
  - Returns `params.toString() ? `?${params.toString()}` : ''` (never leaves a dangling `?` when all params are removed).
- **`syncPokemonUrl(pokemonId: number | null, mode: 'push' | 'replace'): void`**
  - Normalizes `targetId`: valid integer in `[1, MAX_POKEMON_ID]` or `null`.
  - Inspects `new URLSearchParams(window.location.search).getAll('pokemon')`:
    - No-op return if `targetId === null && values.length === 0`.
    - No-op return if `targetId !== null && values.length === 1 && values[0] === String(targetId)`.
  - Computes `nextUrl = `${window.location.pathname}${buildPokemonSearch(targetId, window.location.search)}${window.location.hash}``.
  - Calls `window.history.pushState(null, '', nextUrl)` or `window.history.replaceState(null, '', nextUrl)`.
  - Calls `notifyUrlListeners()` so `useSyncExternalStore(subscribePageSearch, ...)` re-renders synchronously.

#### URL Synchronization Edge Cases
| Scenario | Initial Search | Behavior | Resulting Search |
| :--- | :--- | :--- | :--- |
| Valid deep link with page | `?page=2&pokemon=25` | Renders page 2 + opens `#25` modal | `?page=2&pokemon=25` |
| Invalid page + valid pokemon | `?page=abc&pokemon=25` | Page effect normalizes `?page=1` preserving `?pokemon=25` | `?page=1&pokemon=25` |
| Valid page + invalid pokemon | `?page=2&pokemon=abc` | Strips `pokemon` via `replaceState`, no detail fetch | `?page=2` |
| Out-of-bounds pokemon | `?page=2&pokemon=100001` | Strips `pokemon` via `replaceState`, no detail fetch | `?page=2` |
| Zero / negative pokemon | `?pokemon=0` / `?pokemon=-5` | Strips `pokemon` via `replaceState`, no detail fetch | `''` |
| Duplicate pokemon params | `?page=2&pokemon=25&pokemon=99` | `readPokemonIdFromLocation` returns `null`, strips via `replaceState` | `?page=2` |
| Non-canonical integer | `?pokemon=025` or `?pokemon=%2025%20` | `pokemonId = 25`; `replaceState` normalizes param value | `?pokemon=25` |
| Close from page 2 | `?page=2&pokemon=25` | `syncPokemonUrl(null, 'push')` | `?page=2` |
| Close from root | `?pokemon=25` | `syncPokemonUrl(null, 'push')` | `''` (path `/` or `/pokedex/`) |

### 2.2 PokéAPI Detail Contract (`src/lib/pokeapi.ts`)
- **Endpoint:** `GET https://pokeapi.co/api/v2/pokemon/{id}`
- **Trusted Sprite Origins:**
  ```ts
  const TRUSTED_SPRITE_ORIGINS = [
    'https://raw.githubusercontent.com',
    'https://pokeapi.co',
  ] as const
  ```
- **Exported Types:**
  ```ts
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
  ```
- **`validateSpriteUrl(rawUrl: unknown): string | null`**
  - Rejects non-strings, empty/whitespace strings, and raw strings containing `'..'`, `'\\'`, `'%2e'` (case-insensitive), or `'%5c'` (case-insensitive).
  - Parses via `new URL(trimmed)`.
  - Requires `parsed.protocol === 'https:'`, `TRUSTED_SPRITE_ORIGINS.includes(parsed.origin)`, and `parsed.href.startsWith(`${parsed.origin}/`)` (blocks userinfo and host confusion).
  - Rejects `parsed.pathname.includes('..')` or `parsed.pathname.includes('\\')`.
  - Returns `parsed.href`.
- **`fetchPokemonDetail(id: number, signal?: AbortSignal): Promise<PokemonDetail>`**
  - Validates `Number.isSafeInteger(id) && id >= 1 && id <= MAX_POKEMON_ID`; throws `new Error('Invalid Pokémon ID')` before calling `fetch` if invalid.
  - Calls `fetch(`${TRUSTED_API_ORIGIN}/api/v2/pokemon/${id}`, { signal })`.
  - On `!response.ok`: throws `new Error(`Failed to load Pokémon details (HTTP ${response.status})`)` (never leaks response body).
  - On `response.json()` parse error or invalid payload shape: throws `new Error('Received malformed PokéAPI response')`.
  - Payload shape validation requires an object with:
    - non-empty string `name`
    - finite non-negative `height` and `weight` numbers
    - `Array.isArray(types)`, `Array.isArray(abilities)`, `Array.isArray(stats)`
  - Normalization rules:
    - `id`: positive safe integer `candidate.id` if valid, otherwise `id`; `displayId`: `#${resolvedId}`.
    - `spriteUrl`: `validateSpriteUrl(sprites?.other?.['official-artwork']?.front_default) ?? validateSpriteUrl(sprites?.front_default) ?? null`.
    - `types`: ordered by numeric `slot` ascending when present; extracts non-empty `entry.type.name` strings.
    - `height`: `${(candidate.height / 10).toFixed(1)} m` (decimeters to meters, e.g. `4` -> `'0.4 m'`).
    - `weight`: `${(candidate.weight / 10).toFixed(1)} kg` (hectograms to kilograms, e.g. `60` -> `'6.0 kg'`).
    - `abilities`: ordered by numeric `slot` ascending when present; extracts `{ name: entry.ability.name, isHidden: Boolean(entry.is_hidden) }` for entries with non-empty `entry.ability.name`.
    - `stats`: canonical 6-entry array in fixed order:
      - `hp` -> `'HP'`
      - `attack` -> `'Attack'`
      - `defense` -> `'Defense'`
      - `special-attack` -> `'Sp. Atk'`
      - `special-defense` -> `'Sp. Def'`
      - `speed` -> `'Speed'`
      Values are `Math.max(0, Math.trunc(base_stat))` when `Number.isFinite(base_stat)`, else `0`.
    - `totalStats`: exact sum of the 6 `stats` values.

---

## 3. UI & Component Behavior (`src/App.tsx`, `src/App.css`)

### 3.1 Listing Card Interaction
- Each item in `.pokemon-grid` remains wrapped in `<article className="pokemon-card">`:
  - When `item.id !== null`: renders `<button type="button" className="pokemon-card-button" onClick={() => openPokemon(item.id)}>` containing `<span className="pokemon-id">{item.displayId}</span>` and `<h2 className="pokemon-name">{item.name}</h2>`.
  - When `item.id === null` (`#?`): renders `<button type="button" className="pokemon-card-button" disabled>` containing `<span className="pokemon-id">{item.displayId}</span>` and `<h2 className="pokemon-name">{item.name}</h2>` so it is non-interactive (`toBeDisabled()` passes) and never mutates `?pokemon=`.
- Preserves existing listing contract: `20` `role="article"` elements, `0` `role="link"` elements, and `0` `role="img"` elements when the detail modal is closed.

### 3.2 `PokemonDetailDialog` Component
- Mounted when `pokemonId !== null`, layered above `<main className="pokedex-app">` without unmounting the listing or altering `page` state.
- **Query:** `useQuery({ queryKey: ['pokemon', 'detail', pokemonId], queryFn: ({ signal }) => fetchPokemonDetail(pokemonId, signal), retry: false })`.
- **Structure & Dismissal:**
  - Backdrop `<div className="detail-backdrop" data-testid="detail-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>`.
  - Dialog `<section className="detail-dialog" role="dialog" aria-modal="true" aria-labelledby="detail-dialog-title">`.
  - Header contains `<h2 id="detail-dialog-title">` (e.g. `#${pokemonId}` while loading/errored, and `${data.displayId} ${data.name}` when loaded) and `<button type="button" className="detail-close-btn" onClick={onClose}>Close</button>`.
  - `useEffect` registers a `keydown` listener on `window` that calls `onClose()` when `event.key === 'Escape'`.
- **States:**
  - **Loading (`isPending`):** renders `<p className="status-banner" role="status">Loading Pokémon details...</p>` alongside the working **Close** button.
  - **Error (`isError`):** renders `<div className="error-banner" role="alert">` with `<p>{error instanceof Error ? error.message : 'Failed to load Pokémon details'}</p>` and `<button type="button" onClick={() => void refetch()}>Retry</button>`, alongside **Close**.
  - **Loaded (`data`):**
    - Artwork/Sprite: tracks `failedSpriteUrl` in local `useState<string | null>(null)`. If `data.spriteUrl !== null && failedSpriteUrl !== data.spriteUrl`, renders `<img className="detail-sprite" src={data.spriteUrl} alt={data.name} onError={() => setFailedSpriteUrl(data.spriteUrl)} />`. Otherwise renders `<div className="detail-sprite-placeholder" role="img" aria-label={`${data.name} artwork unavailable`}>No image available</div>`. Unmounting `<img>` on first `onError` prevents infinite retry loops.
    - Types list (`.detail-types` / `.detail-chip`).
    - Measurements: Height (`data.height`) and Weight (`data.weight`).
    - Abilities list (`.detail-abilities`), visibly marking hidden abilities (`(Hidden)` when `ability.isHidden`).
    - Base stats list (`.detail-stats`) showing all 6 stats (`HP`, `Attack`, `Defense`, `Sp. Atk`, `Sp. Def`, `Speed`), numeric values, proportional progress bars, and `Total` (`data.totalStats`).

---

## 4. Security & Zero-PII Rules
- **SEC-1 (Zero PII, Zero Secrets, Zero Unsafe DOM/Logging):**
  - No authentication, tokens, or PII (`patient_id`, `mrn`, `ssn`, `dob`, `email`, `token`, `password`, `secret`, `api_key`, `authorization`) in `src/` or `tests/`.
  - Note: `validateSpriteUrl` and `extractPokemonId` MUST reject userinfo via `parsed.href.startsWith(`${origin}/`)` rather than accessing `.password`, and `src/` MUST NOT contain `console.*`, `dangerouslySetInnerHTML`, `.innerHTML`, or `.outerHTML` (enforced by static source scans).
- **SEC-2 (Strict Input Bounds):**
  - `?pokemon=` MUST be a base-10 safe positive integer in `[1, 100_000]`, non-duplicate, before entering React Query or constructing `https://pokeapi.co/api/v2/pokemon/${id}`.
- **SEC-3 (Sprite Origin Allowlist):**
  - Only `https://raw.githubusercontent.com` and `https://pokeapi.co` over `https:` with no userinfo, no `..`, no backslashes, and no `javascript:`/`data:`/`http:` schemes.
- **SEC-4 (XSS Prevention):**
  - All PokéAPI-sourced strings (`name`, `types`, `abilities`, error text) are rendered strictly as plain React JSX text nodes.

---

## 5. Verification Matrix

| Requirement | Test Coverage | Expected Verification |
| :--- | :--- | :--- |
| `FR-1` Interactive valid cards & `#?` disabled | `tests/pokemon-details.test.tsx` | Clicking/activating valid card opens dialog; `#?` button is `disabled` and does not fetch or mutate URL |
| `FR-2` `?pokemon=` URL sync, `?page=` preservation, `popstate`, deep links | `tests/pokemon-details.test.tsx` | Opening/closing pushes/removes `?pokemon=` while preserving `?page=2`; `popstate` opens/switches/closes; direct `?page=2&pokemon=25` loads page 2 + opens `#25` |
| `FR-3` Dialog accessibility & 4 dismissal paths | `tests/pokemon-details.test.tsx` | `role="dialog"`, `aria-modal="true"`; closes via **Close**, `Escape`, backdrop click (not inner dialog click), and `popstate` |
| `FR-4` React Query caching & `retry: false` | `tests/pokemon-details.test.tsx` | Key `['pokemon', 'detail', id]`; revisiting cached Pokémon triggers 0 extra fetches; errors do not auto-retry |
| `FR-5` Detail fields & formatting | `tests/pokemon-details.test.tsx` | Official artwork preferred, `front_default` fallback, `#id`, name, ordered types, `m`/`kg` formatting, hidden abilities, 6 stats + `Total` |
| `EC-1` Loading state with Close/Escape/backdrop | `tests/pokemon-details.test.tsx` | `role="status"` shown while pending; **Close**, `Escape`, and backdrop dismiss cleanly |
| `EC-2` Invalid/malformed/duplicate/out-of-bounds `?pokemon=` | `tests/pokemon-details.test.tsx` & `tests/adversarial/pokemon-details.adversarial.test.ts` | Stripped via `replaceState`, preserves `?page=`, zero detail `fetch` calls |
| `EC-3` Detail 404/5xx/network/malformed JSON + Retry/Close | `tests/pokemon-details.test.tsx` & `tests/adversarial/pokemon-details.adversarial.test.ts` | `role="alert"` with **Retry** (re-fetches and recovers) and **Close**; non-Error rejections sanitized |
| `EC-4` Missing/failing/untrusted sprites & no `onError` loop | `tests/pokemon-details.test.tsx` & `tests/adversarial/pokemon-details.adversarial.test.ts` | Placeholder shown when missing, untrusted, or after single `onError` event without looping |
| `EC-5` Non-interactive `#?` cards | `tests/pokemon-details.test.tsx` & `tests/adversarial/pokemon-details.adversarial.test.ts` | Disabled `<button>` cannot open modal or trigger fetch |
| `SEC-1..SEC-4` Zero PII, ID bounds, sprite allowlist, XSS inertness | `tests/adversarial/pokemon-details.adversarial.test.ts` | Static source scan passes; traversal/scheme/userinfo/port bypasses rejected; `<script>`/`<img onerror>` rendered as text |
| Regression compatibility | `npm test -- --watchAll=false` | All existing `tests/pokemon-listing.test.tsx` and `tests/adversarial/pokemon-listing.adversarial.test.ts` tests remain green |
