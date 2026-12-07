---
status: approved
---
# Implementation Plan: Pokemon listing and pagination

## Overview
Decomposes [spec.md](./spec.md) into 9 atomic Red-Green-Refactor TDD milestones. Every milestone begins with a failing test/check (Red), implements the smallest change to pass (Green), refactors cleanly, and modifies at most **2 files** drawn strictly from `spec.md` 
## Target Files:
- `package.json`
- `vitest.config.ts`
- `src/lib/pagination.ts`
- `src/lib/pokeapi.ts`
- `src/App.tsx`
- `src/App.css`
- `tests/pokemon-listing.test.tsx`
- `tests/adversarial/pokemon-listing.adversarial.test.ts`

---

## Milestones

### Milestone 1: Configure Vitest Runner & `jsdom` Environment
- **Goal:** Enable `npm test` with Vitest + `jsdom` + `@vitejs/plugin-react` so subsequent milestones can execute unit and React Testing Library tests.
- **Files (2):** `package.json`, `vitest.config.ts`
- **Spec Traceability:** Test harness for `FR-1..FR-4`, `EC-1..EC-4`, `SEC-1..SEC-3`
- **Red:** Run `npm test` — fails because `"test"` script is not defined in `package.json` and `vitest.config.ts` does not exist.
- **Green:**
  - Add `"test": "vitest run"` to `scripts` in `package.json`.
  - Create `vitest.config.ts` importing `defineConfig` from `vitest/config` and `react` from `@vitejs/plugin-react`, setting `test: { environment: 'jsdom' }`.
- **Refactor:** Keep `vitest.config.ts` minimal (no Vite devtools plugin needed in tests) and confirm ESLint/TypeScript pass.
- **Verify:** `npm run lint && npm run build` (and confirm `npm test` invokes `vitest run` cleanly, ready for Milestone 2's first test).

---

### Milestone 2: Pagination Constants, `?page=` Parsing & Offset Math
- **Goal:** Implement strict unsigned integer `?page=` parsing, safe upper-bound clamping (`MAX_SAFE_PAGE = 10_000`), total-page math, and offset computation.
- **Files (2):** `tests/pokemon-listing.test.tsx`, `src/lib/pagination.ts`
- **Spec Traceability:** `FR-4`, `EC-2`, `SEC-2`
- **Red:**
  - Create `tests/pokemon-listing.test.tsx` with unit tests for `PAGE_SIZE` (`20`), `MAX_SAFE_PAGE` (`10_000`), `parsePageParam` (valid `'1'`, `'3'`, trimmed `' 4 '`; invalid `null`, `''`, `'0'`, `'-5'`, `'1.5'`, `'abc'`, `'1e4'`, `'+2'` -> `1`; overflow `'999999'`, `'99999999999999999999'` -> `10_000`), `computeTotalPages`, `clampPage`, and `computeOffset`.
  - Run `npm test` — fails because `src/lib/pagination.ts` does not exist.
- **Green:** Implement `PAGE_SIZE`, `MAX_SAFE_PAGE`, `parsePageParam`, `computeTotalPages`, `clampPage`, and `computeOffset` in `src/lib/pagination.ts`. Run `npm test` — passes.
- **Refactor:** Guard numeric helpers (`computeTotalPages`, `clampPage`, `computeOffset`) against `NaN`/`Infinity` and add concise docstrings.
- **Verify:** `npm test && npm run lint`

---

### Milestone 3: URL Query Reading & History Synchronization Helpers
- **Goal:** Read `?page=` from `location.search`, build updated query strings without clobbering unrelated params, and sync `window.history` (`pushState` / `replaceState`) idempotently.
- **Files (2):** `tests/pokemon-listing.test.tsx`, `src/lib/pagination.ts`
- **Spec Traceability:** `FR-4`, `EC-2`
- **Red:**
  - Add unit tests in `tests/pokemon-listing.test.tsx` for `readPageFromLocation`, `buildPageSearch` (preserves unrelated params like `?foo=bar`), and `syncPageUrl` (`push` calls `history.pushState`, `replace` calls `history.replaceState`, and skips history mutation when `?page=` already matches `String(page)`).
  - Run `npm test` — fails because the functions are not exported yet.
- **Green:** Implement `readPageFromLocation`, `buildPageSearch`, and `syncPageUrl` in `src/lib/pagination.ts`. Run `npm test` — passes.
- **Refactor:** Share `URLSearchParams` parsing and keep `syncPageUrl` free of side effects when the URL already matches.
- **Verify:** `npm test && npm run lint`

---

### Milestone 4: Trusted PokéAPI Resource URL Validation & ID Extraction
- **Goal:** Parse numeric Pokémon IDs strictly from trusted `https://pokeapi.co/api/v2/pokemon/<id>/` URLs without N+1 requests, falling back to `null` for malformed or untrusted URLs.
- **Files (2):** `tests/pokemon-listing.test.tsx`, `src/lib/pokeapi.ts`
- **Spec Traceability:** `FR-2`, `SEC-3`
- **Red:**
  - Add unit tests in `tests/pokemon-listing.test.tsx` for `extractPokemonId`: accepts `https://pokeapi.co/api/v2/pokemon/1/` and `https://pokeapi.co/api/v2/pokemon/25`, rejects `http://`, userinfo (`https://user:pass@pokeapi.co/...`), untrusted hosts (`https://pokeapi.co.evil.com/...`), `javascript:alert(1)`, non-numeric paths, and `0`/unsafe integers (returning `null`).
  - Run `npm test` — fails because `src/lib/pokeapi.ts` does not exist.
- **Green:** Create `src/lib/pokeapi.ts` exporting `PokeApiNamedResource`, `PokeApiListResponse`, `PokemonListItem`, `PokemonPageData`, and `extractPokemonId`. Run `npm test` — passes.
- **Refactor:** Keep `extractPokemonId` flat with early returns.
- **Verify:** `npm test && npm run lint`

---

### Milestone 5: `fetchPokemonPage` Request, Normalization & Error Sanitization
- **Goal:** Fetch `GET https://pokeapi.co/api/v2/pokemon?limit=20&offset=<offset>`, normalize items (`displayId: '#<id>'` or `'#?'`, `name` fallback `'Unknown'`), validate payload shape, and throw sanitized errors.
- **Files (2):** `tests/pokemon-listing.test.tsx`, `src/lib/pokeapi.ts`
- **Spec Traceability:** `FR-1`, `EC-3`, `EC-4`, `SEC-1`, `SEC-2`, `SEC-3`
- **Red:**
  - Add unit tests in `tests/pokemon-listing.test.tsx` mocking `globalThis.fetch` for `fetchPokemonPage(page, signal)`: verifies exact `limit=20&offset=40` URL for `page=3` and `AbortSignal` forwarding; normalizes `#25` and `#?` fallback; handles empty `{ count: 0, results: [] }`; throws `Failed to load Pokémon list (HTTP 500)` without leaking body content; throws `Received malformed PokéAPI response` on invalid JSON or malformed fields.
  - Run `npm test` — fails.
- **Green:** Implement `fetchPokemonPage` in `src/lib/pokeapi.ts` using `PAGE_SIZE`, `MAX_SAFE_PAGE`, `computeOffset`, and `computeTotalPages` from `./pagination`. Run `npm test` — passes.
- **Refactor:** Extract `isValidListResponse` and `normalizePokemonItem` helpers in `src/lib/pokeapi.ts`.
- **Verify:** `npm test && npm run lint`

---

### Milestone 6: Pokédex Listing View, Display-Only Cards & Loading/Empty/Error States
- **Goal:** Replace the Vite starter `App.tsx` with a self-contained `QueryClientProvider` (`retry: false`, `refetchOnWindowFocus: false`, `staleTime: 60_000`) and listing view supporting initial loading, display-only `#id` + `name` cards, empty state, and error + `Retry`.
- **Files (2):** `tests/pokemon-listing.test.tsx`, `src/App.tsx`
- **Spec Traceability:** `FR-1`, `FR-2`, `EC-1`, `EC-3`, `EC-4`, `SEC-1`, `SEC-3`
- **Red:**
  - Add React Testing Library integration tests in `tests/pokemon-listing.test.tsx` (importing `@testing-library/jest-dom/vitest`, injecting an isolated `QueryClient` via `<App client={...} />`, and calling `cleanup()` in `afterEach`):
    - Initial `isPending` renders `role="status"` (`Loading Pokémon...`).
    - Resolved 20-item response renders 20 display-only `<article>` cards with `#1` and `bulbasaur`, zero `<img>` tags, zero detail links/modals, and `Page 1 of <totalPages>`.
    - Empty response (`count: 0, results: []`) renders `No Pokémon found.` with disabled `Previous` and `Next`.
    - HTTP 500 / network error renders `role="alert"` promptly (single fetch call, no retry loop) and clicking `Retry` recovers.
  - Run `npm test` — fails against the starter `src/App.tsx`.
- **Green:** Implement `App({ client })` and `PokedexListing` in `src/App.tsx` using semantic class hooks (`.pokedex-app`, `.pokemon-grid`, `.pokemon-card`, `.pagination-bar`, `.status-banner`, `.error-banner`). Run `npm test` — passes.
- **Refactor:** Remove unused starter asset imports from `src/App.tsx` and keep rendering states clearly separated.
- **Verify:** `npm test && npm run lint && npm run build`

---

### Milestone 7: Pagination Controls, `keepPreviousData` Transitions, URL Sync & `popstate`
- **Goal:** Wire `Previous`/`Next` pagination, `keepPreviousData` non-blocking `"Updating page..."` state, `?page=` read/push/replace synchronization, post-fetch `totalPages` clamping, and browser `popstate` navigation.
- **Files (2):** `tests/pokemon-listing.test.tsx`, `src/App.tsx`
- **Spec Traceability:** `FR-3`, `FR-4`, `EC-1`, `EC-2`, `SEC-2`
- **Red:**
  - Add RTL integration tests in `tests/pokemon-listing.test.tsx`:
    - `Previous` is disabled on page 1; clicking `Next` requests `offset=20`, keeps page 1 cards visible with `"Updating page..."` (`role="status"`), pushes `?page=2`, and disables `Next` on the last page.
    - Loading at `/?page=3` fetches `offset=40`.
    - Loading with `?page=-5` or `?page=abc` sanitizes to page 1 via `replaceState`; loading with `?page=999999` clamps to `totalPages` once `count` resolves and updates `?page=` via `replaceState`.
    - Dispatching `window` `popstate` updates the active page and displayed cards.
  - Run `npm test` — fails.
- **Green:** Add `keepPreviousData`, `replaceState` normalization/clamping effects, `pushState` navigation handlers, and `popstate` listener in `src/App.tsx`. Run `npm test` — passes.
- **Refactor:** Consolidate `Previous`/`Next` click logic into a single `goToPage(nextPage)` helper and verify effect dependencies satisfy `eslint-plugin-react-hooks`.
- **Verify:** `npm test && npm run lint && npm run build`

---

### Milestone 8: Responsive Pokédex Styling & Legacy CSS Cleanup
- **Goal:** Replace starter Vite CSS with responsive Pokédex grid, card, pagination bar, and status/error banner styles matching the semantic classes in `src/App.tsx`.
- **Files (2):** `tests/pokemon-listing.test.tsx`, `src/App.css`
- **Spec Traceability:** `FR-2`, `FR-3`
- **Red:**
  - Add a CSS contract test in `tests/pokemon-listing.test.tsx` reading `src/App.css` (`readFileSync(new URL('../src/App.css', import.meta.url), 'utf8')`) asserting it defines `.pokedex-app`, `.pokemon-grid`, `.pokemon-card`, `.pagination-bar`, `.status-banner`, and `.error-banner` and removes starter selectors (`.hero`, `.ticks`).
  - Run `npm test` — fails against starter `src/App.css`.
- **Green:** Rewrite `src/App.css` with responsive grid layout, card styling, accessible focus styles on buttons, and status/error banner styling. Run `npm test` — passes.
- **Refactor:** Keep CSS concise without dead rules or unused selectors.
- **Verify:** `npm test && npm run lint && npm run build`

---

### Milestone 9: Adversarial Red-Team Exploit Verification (`SEC-1`, `SEC-2`, `SEC-3`)
- **Goal:** Execute dedicated adversarial exploit tests probing PII/secret hygiene, integer/offset boundary attacks, XSS payloads, and untrusted PokéAPI resource URLs.
- **Files (1, or 2 if hardening is needed):** `tests/adversarial/pokemon-listing.adversarial.test.ts` (plus at most 1 production file from `## Target Files` if a probe uncovers a defect)
- **Spec Traceability:** `SEC-1`, `SEC-2`, `SEC-3`
- **Red:**
  - Create `tests/adversarial/pokemon-listing.adversarial.test.ts` probing:
    1. **SEC-1 (Zero PII / Unsafe DOM):** Scan `src/App.tsx`, `src/lib/pagination.ts`, `src/lib/pokeapi.ts`, and `tests/pokemon-listing.test.tsx` to assert zero sensitive terms (`patient_id`, `mrn`, `ssn`, `dob`, `email`, `token`, `password`, `secret`, `api_key`, `authorization`), zero `console.` calls, and zero `dangerouslySetInnerHTML`/`innerHTML`/`outerHTML`.
    2. **SEC-2 (Offset & Integer Bounds):** Probe `parsePageParam`, `computeOffset`, and `App` with `'0'`, `'-1'`, `'1e9'`, `'99999999999999999999'`, `'NaN'`, `'Infinity'`, `'1;offset=999'`, asserting `offset` is always finite, `>= 0`, `<= (MAX_SAFE_PAGE - 1) * PAGE_SIZE`, and `limit=20` cannot be bypassed.
    3. **SEC-3 (XSS & Untrusted URLs):** Render `<img src=x onerror=alert(1)>` and `<script>alert(1)</script>` as Pokémon `name` via `App` and verify literal text rendering with zero injected DOM elements; test `extractPokemonId` and `fetchPokemonPage` against `javascript:alert(1)`, `http://pokeapi.co/api/v2/pokemon/1/`, `https://user@pokeapi.co/api/v2/pokemon/1/`, `https://pokeapi.co.evil.com/api/v2/pokemon/1/`, and traversal (`https://pokeapi.co/api/v2/pokemon/1/../2/`), verifying `null` / `'#?'`.
  - Run `npx vitest run tests/adversarial/pokemon-listing.adversarial.test.ts` — if any probe fails (Red), fix the defect in the corresponding single `src/lib/*` or `src/App.tsx` file.
- **Green:** Confirm `npx vitest run tests/adversarial/pokemon-listing.adversarial.test.ts` passes with all exploit probes blocked.
- **Refactor:** Verify adversarial test file has no PII/secrets in fixtures and satisfies `eslint`.
- **Verify:** `npm run lint && npm run build && npm test`

---

## Final Verification Checklist
- [ ] `npm run lint` exits `0` with zero warnings/errors.
- [ ] `npm run build` (`tsc -b && vite build`) exits `0`.
- [ ] `npm test` runs all tests in `tests/pokemon-listing.test.tsx` and `tests/adversarial/pokemon-listing.adversarial.test.ts` and exits `0` with zero skipped or relaxed assertions.
- [ ] `/red-team` (`adversarial-breaker`) run against the completed implementation confirms `SEC-1`, `SEC-2`, and `SEC-3` hold.
- [ ] Diff review confirms all modified/created files are strictly within `spec.md` `## Target Files` and each milestone stayed compact (`<= 2` files per milestone, `<= 250` lines per diff).
