---
status: approved
---
# Requirements: Pokemon listing and pagination

## 1. Overview & Scope
Provide a paginated Pokédex listing view backed by the public PokéAPI so visitors can browse Pokémon page by page.

### In Scope
- Fetching paginated Pokémon entries from the public PokéAPI (`https://pokeapi.co/api/v2/pokemon`)
- Classic `Previous` / `Next` pagination controls with a fixed page size of `20`
- Synchronizing the active page number with the URL `?page=` query parameter
- Loading, transition, empty, error/retry, and out-of-range page handling

### Out of Scope
- Pokémon detail view, modal, or navigation on card click
- Search, sorting, or type/ability filtering
- Configurable page-size selector
- User authentication, favorites, persistence, or user profiles

---

## 2. Actors & Goals
- **Anonymous Visitor:** Unauthenticated browser user who wants to browse Pokémon in Pokédex order, move forward/backward across pages of 20 Pokémon, and bookmark or share a URL pointing to a specific `?page=` number.

---

## 3. Functional Requirements

### FR-1: Data Source & Querying
- Fetch Pokémon list pages from `https://pokeapi.co/api/v2/pokemon?limit=20&offset=<offset>`, where `offset = (page - 1) * 20`.
- Manage server state, caching, and transitions via `@tanstack/react-query` v5.

### FR-2: Pokémon Card Display
Each Pokémon card in the listing MUST display:
- **Pokédex ID (`#id`):** Numeric identifier formatted with `#` (e.g., `#1`, `#25`).
- **Name:** Pokémon name rendered cleanly as text.
- Cards are display-only (clicking a card does not open a detail view).

### FR-3: Pagination Controls
- Fixed page size of **20** Pokémon per page (`PAGE_SIZE = 20`).
- Provide classic **Previous** and **Next** controls along with a clear page indicator (e.g., `Page X of Y`).
- `Previous` MUST be disabled on page `1`.
- `Next` MUST be disabled on the last page (`page >= totalPages`) or when total count is `0`.

### FR-4: URL Query Synchronization (`?page=`)
- On initial load, read `?page=` from `window.location.search` (defaulting to page `1` if absent or invalid).
- When the user navigates via `Previous` / `Next`, update the URL `?page=` query parameter (preserving valid history navigation such as browser Back/Forward via `popstate` if applicable).
- Keep the URL synchronized when an out-of-range page is clamped to a valid page.

---

## 4. Edge Cases & Failure Modes

### EC-1: Initial Load & Page Transitions
- **Initial Load:** Display an accessible loading indicator/skeleton while the first page request is in flight.
- **Page Transitions:** Keep previous page data visible while fetching the next/previous page (`keepPreviousData` / `placeholderData`) and show a non-blocking loading/fetching indicator so layout does not flash empty between pages.

### EC-2: Out-of-Range or Malformed Page Parameters
- Non-numeric, empty, fractional, `NaN`, `<= 0`, or excessively large `?page=` values MUST be sanitized/clamped to positive integer bounds.
- Before total count is known, invalid/non-positive values default to `1`.
- Once `count` is known (`totalPages = Math.max(1, Math.ceil(count / 20))`), any requested `page > totalPages` MUST be clamped to `totalPages` (and reflected in the UI/URL).

### EC-3: Empty Results
- If the API returns `count === 0` or an empty `results` array, display a clear empty-state message and keep pagination controls disabled.

### EC-4: Network / API Errors & Rate Limits
- If a PokéAPI request fails (network error, HTTP 4xx/5xx, malformed JSON), display an inline error message and a **Retry** button that re-triggers the failed query.
- Avoid unbounded automatic retries; surface the error promptly with manual recovery.

---

## 5. Security, Input & PII Boundaries

### SEC-1: Zero PII & No Authentication
- The feature involves no authentication, accounts, tokens, or PII (`patient_id`, `mrn`, `ssn`, `dob`, `email`, `token`).
- Application code, error messages, and tests MUST NOT collect, store, or log PII or secrets.

### SEC-2: Input Bounds & Sanitization
- Strictly clamp `page` and `limit` query parameters to safe positive integer bounds (`limit` fixed at `20`; `page` clamped to `[1, MAX_SAFE_PAGE]` and `[1, totalPages]` once `count` is available) before computing `offset` or issuing network requests.

### SEC-3: Safe Rendering (XSS Prevention)
- Render all API-sourced strings (Pokémon names, IDs, status/error labels) exclusively as plain React text nodes.
- Never use `dangerouslySetInnerHTML` or raw HTML injection.

---

## 6. Acceptance Criteria
1. Visiting the app loads page `1` (20 Pokémon) from `https://pokeapi.co/api/v2/pokemon?limit=20&offset=0` and renders each card with `#id` and `name`
2. Clicking `Next` and `Previous` updates the displayed page, disables at boundaries (`page === 1` and `page === totalPages`), and updates `?page=` in the URL.
3. Loading `/?page=3` directly fetches `offset=40&limit=20` and displays page `3`.
4. Visiting `/?page=-5`, `/?page=abc`, or `/?page=999999` clamps safely to valid page bounds `[1, totalPages]`.
5. Page transitions preserve previous data while indicating loading state.
6. API failure renders an inline error state with a working `Retry` button.
7. Missing, failed, or non-allowlisted sprite URLs render a safe fallback placeholder.
8. No PII, secrets, raw HTML rendering, or untrusted URLs are present in implementation or tests.
