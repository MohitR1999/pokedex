---
status: approved
---
# Technical Spec: Pokemon listing and pagination

## 1. Summary
Implement a paginated Pokédex listing view in React + TypeScript backed by the public PokéAPI (`https://pokeapi.co/api/v2/pokemon`), managed with `@tanstack/react-query` v5, synchronized with the browser's `?page=` query parameter, displaying `#id` and `name` on display-only cards, and hardened against malformed inputs, untrusted resource URLs, and XSS.

---

## Target Files
Explicit allowlist of every file to create or modify (no wildcards):

- `package.json` — Add `"test": "vitest run"` script.
- `vitest.config.ts` — Configure Vitest with `jsdom` environment and `@vitejs/plugin-react`.
- `src/lib/pagination.ts` — Define `PAGE_SIZE`, `MAX_SAFE_PAGE`, `?page=` parsing/clamping helpers, offset/total-page math, and `history` URL synchronization helpers.
- `src/lib/pokeapi.ts` — Define PokéAPI response types, `https://pokeapi.co` resource URL validation & numeric `#id` extraction (`#?` fallback), and `fetchPokemonPage`.
- `src/App.tsx` — Provide self-contained `QueryClientProvider`, Pokédex listing container, display-only Pokémon cards (`#id` and `name`), loading/transition/empty/error states, `Previous`/`Next` pagination controls, and `popstate` listener.
- `src/App.css` — Style the responsive Pokédex card grid, pagination bar, and status/error banners.
- `tests/pokemon-listing.test.tsx` — Unit and React Testing Library integration tests covering FR-1..FR-4, EC-1..EC-4, and SEC-1..SEC-3.
- `tests/adversarial/pokemon-listing.adversarial.test.ts` — Adversarial exploit tests probing input clamping, untrusted/malformed resource URL parsing, and XSS payloads.

---

## 2. Architecture & Data/API Contracts

### 2.1 PokéAPI Request & Response Contract (`src/lib/pokeapi.ts`)
- **Endpoint:** `GET https://pokeapi.co/api/v2/pokemon?limit=20&offset=<offset>`
  - `limit` is fixed to `PAGE_SIZE = 20`.
  - `offset = (page - 1) * 20`, where `page` is already clamped to `[1, MAX_SAFE_PAGE]`.
- **Expected Raw Response (`PokeApiListResponse`):**
  ```ts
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
  ```
- **Normalized Domain Model (`PokemonListItem`, `PokemonPageData`):**
  ```ts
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
  ```
- **ID Extraction (No N+1 Requests):**
  - Instead of issuing 20 per-Pokémon detail requests per page, parse the numeric Pokédex ID from each `results[i].url`.
  - `extractPokemonId(rawUrl: string): number | null`:
    1. Parse with `new URL(rawUrl)` inside `try/catch`.
    2. Require `url.protocol === 'https:'`, `url.username === ''`, `url.password === ''`, and `url.origin === 'https://pokeapi.co'`.
    3. Match `url.pathname` strictly against `/^\/api\/v2\/pokemon\/(\d+)\/?$/`.
    4. Parse capture group as base-10 integer; accept only if `Number.isSafeInteger(id) && id > 0`.
  - If `results[i].url` is malformed or from an untrusted origin/protocol, set `id = null` and `displayId = '#?'` (never follow or render untrusted URLs).
- **Response Validation & Error Normalization:**
  - If `!response.ok`, throw `new Error(\`Failed to load Pokémon list (HTTP ${response.status})\`)`.
  - Parse JSON inside `try/catch`; verify payload is a non-null object with `Number.isSafeInteger(payload.count) && payload.count >= 0` and `Array.isArray(payload.results)`. Otherwise throw `new Error('Received malformed PokéAPI response')`.
  - Coerce each valid item with string `name` (fallback `'Unknown'` if non-string/empty) and string `url`; never attach raw response bodies or headers to thrown errors.

### 2.2 Pagination & URL Synchronization Contract (`src/lib/pagination.ts`)
- **Constants:**
  - `PAGE_SIZE = 20`
  - `MAX_SAFE_PAGE = 10_000`
- **Pure Helpers:**
  - `parsePageParam(raw: string | null | undefined): number`
    - Trims `raw`; accepts only strict unsigned integer strings matching `/^\d+$/`.
    - Returns `1` for missing, empty, negative (`-5`), fractional (`1.5`), alphabetic (`abc`), scientific (`1e4`), or `<= 0` inputs.
    - Clamps valid positive integers to `[1, MAX_SAFE_PAGE]` (including overflow strings such as `999999` or non-safe integers -> clamped to `MAX_SAFE_PAGE`).
  - `computeTotalPages(count: number): number` -> `Math.max(1, Math.ceil(Math.max(0, count) / PAGE_SIZE))`
  - `clampPage(page: number, totalPages: number): number` -> `Math.min(Math.max(1, totalPages), Math.max(1, page))`
  - `computeOffset(page: number): number` -> `(Math.max(1, page) - 1) * PAGE_SIZE`
  - `readPageFromLocation(search: string): number` -> reads `new URLSearchParams(search).get('page')` via `parsePageParam`.
  - `buildPageSearch(page: number, currentSearch: string): string` -> updates `page` in `URLSearchParams(currentSearch)` and returns `?${params.toString()}`.
  - `syncPageUrl(page: number, mode: 'push' | 'replace'): void` -> updates `window.location` using `window.history.pushState` (for user `Previous`/`Next` navigation) or `window.history.replaceState` (for initial sanitization or out-of-range clamping) only when `?page=` differs from `String(page)`.

### 2.3 Query Management & UI Component Contract (`src/App.tsx`)
- **QueryClient Setup:**
  - `App` accepts optional `{ client?: QueryClient }` prop so production uses a lazily initialized `QueryClient` (`useState`) without modifying `src/main.tsx`, and tests can inject isolated `QueryClient` instances.
  - Default query options: `retry: false`, `refetchOnWindowFocus: false`, `staleTime: 60_000`.
- **Query Execution:**
  - `useQuery({ queryKey: ['pokemon', 'list', page], queryFn: ({ signal }) => fetchPokemonPage(page, signal), placeholderData: keepPreviousData, retry: false })`.
- **Out-of-Range Clamping After `count` Is Known:**
  - When `data` resolves and `page > data.totalPages`, clamp `page` to `data.totalPages`, update state, and call `syncPageUrl(data.totalPages, 'replace')` so both the UI and `?page=` URL stay synchronized.
  - Similarly, on mount, if the initial raw `?page=` param did not equal the parsed page (e.g., `?page=-5` or `?page=abc`), normalize via `syncPageUrl(parsedPage, 'replace')`.
- **Browser History (`popstate`):**
  - Subscribe to `window` `'popstate'` events and update `page` state via `readPageFromLocation(window.location.search)`.
- **Rendering States:**
  - **Initial Load (`isPending`):** Render accessible loading indicator (`role="status"`, e.g. `Loading Pokémon...`).
  - **Page Transition (`isFetching && !isPending && !isError`):** Keep previous page's 20 cards visible via `keepPreviousData` and show a non-blocking `"Updating page..."` status (`role="status"`).
  - **Error (`isError`):** Render inline error alert (`role="alert"`) with safe error message and a `<button type="button">Retry</button>` that calls `refetch()`.
  - **Empty (`!isPending && !isError && (data.count === 0 || data.items.length === 0)`):** Render clear empty-state message (`No Pokémon found.`) and keep `Previous` and `Next` buttons disabled.
  - **Cards (`FR-2`):**
    - Display-only `<article>` cards (no click handler, link, or detail modal; no sprite `<img>` elements).
    - Render `item.displayId` (`#1`, `#25`, or `#?`) and `item.name` as plain JSX text nodes.
  - **Pagination Bar (`FR-3`):**
    - `Previous` `<button type="button">`: disabled when `page <= 1` or empty (`data?.count === 0`).
    - Page indicator: `Page ${effectivePage} of ${totalPages}`.
    - `Next` `<button type="button">`: disabled when `page >= totalPages` or empty (`data?.count === 0`).

---

## 3. Zero-PII & Security Rules

1. **SEC-1 (Zero PII & Secrets):**
   - No authentication, user accounts, cookies, tokens, or PII fields (`address`, `api_key`, `authorization`, `dob`, `email`, `first_name`, `full_name`, `last_name`, `mrn`, `password`, `patient_id`, `phone`, `secret`, `ssn`, `token`) may appear in application code, error messages, logs, or test fixtures.
   - Never log raw API payloads or error objects to `console`.
2. **SEC-2 (Strict Input Bounds):**
   - `PAGE_SIZE` is hardcoded to `20` and never read from query parameters or user input.
   - `?page=` is validated with `/^\d+$/` and clamped to `[1, MAX_SAFE_PAGE]` before computing `offset` or calling `fetch`, and clamped to `[1, totalPages]` once `count` is known.
3. **SEC-3 (Safe Rendering & Trusted Resource Parsing):**
   - Render all API-derived values (`name`, `displayId`, error text) strictly as plain React JSX text nodes.
   - Never use `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, or dynamic script/HTML evaluation.
   - Parse `results[i].url` strictly via `new URL(...)` allowing only `https://pokeapi.co` (`https:` protocol, no userinfo), falling back to `displayId = '#?'` for any untrusted or malformed URL.

---

## 4. Verification Matrix

| Requirement / Rule | Verification Method | Target Test / Command | Expected Outcome |
|---|---|---|---|
| **FR-1** PokéAPI fetch (`limit=20&offset=0`, `@tanstack/react-query` v5) | Component integration test mocking `fetch` | `tests/pokemon-listing.test.tsx` | Requests `https://pokeapi.co/api/v2/pokemon?limit=20&offset=0` and renders 20 items |
| **FR-2** Card displays `#id` and `name`; display-only (no sprites) | Component DOM assertion | `tests/pokemon-listing.test.tsx` | Renders `#1`, `bulbasaur`, no `<img>` sprite tags, and no detail links/modals |
| **FR-3** `Previous` / `Next` controls & boundary disabling | User click simulation (`userEvent` / `fireEvent`) | `tests/pokemon-listing.test.tsx` | `Previous` disabled on page 1; clicking `Next` fetches `offset=20`; `Next` disabled on last page |
| **FR-4** `?page=` read on load, synced on click, `popstate` Back/Forward | Window location & `history` / `popstate` tests | `tests/pokemon-listing.test.tsx` | `/?page=3` fetches `offset=40`; clicking `Next` pushes `?page=4`; `popstate` updates view |
| **EC-1** Initial loading state & `keepPreviousData` transitions | Deferred `fetch` promise test | `tests/pokemon-listing.test.tsx` | Shows loading status initially; keeps page 1 cards visible + shows updating indicator during page 2 fetch |
| **EC-2** Malformed/out-of-range `?page=` (`-5`, `abc`, `1.5`, `999999`) | Unit tests (`pagination.ts`) + component test | `tests/pokemon-listing.test.tsx` | Invalid values sanitize to `1`; `999999` clamps to `MAX_SAFE_PAGE` then `totalPages` and syncs URL via `replaceState` |
| **EC-3** Empty API results (`count: 0`, `results: []`) | Mock empty payload | `tests/pokemon-listing.test.tsx` | Renders empty-state message; both `Previous` and `Next` are disabled |
| **EC-4** Network / HTTP error & `Retry` recovery | Reject `fetch` / return HTTP 500 then 200 | `tests/pokemon-listing.test.tsx` | Renders inline alert with `Retry` button promptly (no retry loop); clicking `Retry` recovers |
| **SEC-1** Zero PII / sensitive fields | Static/grep check + test fixture audit | `tests/adversarial/pokemon-listing.adversarial.test.ts` | No sensitive field names or secrets in source, errors, or tests |
| **SEC-2** Page/offset clamping & integer overflow protection | Adversarial boundary inputs (`0`, `-1`, `1e9`, `99999999999999999999`) | `tests/adversarial/pokemon-listing.adversarial.test.ts` | Offset stays bounded; never issues `NaN` or negative `offset` |
| **SEC-3** XSS string payloads & untrusted `results[].url` fallback | Render `<img src=x onerror=alert(1)>` as `name`; pass `javascript:` / untrusted host URLs | `tests/adversarial/pokemon-listing.adversarial.test.ts` | XSS payload rendered literally as inert text; untrusted URLs fall back to `displayId = '#?'` |
| **Typecheck, Lint, Build, Test Suite** | CLI verification | `npm run lint && npm run build && npm test` | All commands exit `0` with zero errors or skipped tests |
