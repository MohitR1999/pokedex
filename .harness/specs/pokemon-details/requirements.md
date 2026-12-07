---
status: approved
---
# Requirements: Pokemon Details

## 1. Overview & Scope
Provide an accessible Pokémon detail modal/drawer over the paginated Pokédex listing so visitors can inspect detailed attributes for any Pokémon and share or bookmark deep links via `?pokemon=<id>` while preserving `?page=<n>` on GitHub Pages (`/pokedex/`).

### In Scope
- Making valid Pokémon cards interactive so clicking/activating a card opens the detail modal/drawer
- Synchronizing the selected Pokémon ID with the `?pokemon=<id>` URL query parameter while preserving `?page=<n>` and supporting `pushState`, `replaceState`, and browser `popstate` (Back/Forward)
- Fetching individual Pokémon details from `GET https://pokeapi.co/api/v2/pokemon/{id}` via `@tanstack/react-query` v5
- Displaying official artwork / front sprite, `#id`, name, types, height & weight (formatted in `m` / `kg`), abilities (indicating hidden abilities), and 6 base stats (`HP`, `Attack`, `Defense`, `Sp. Atk`, `Sp. Def`, `Speed`, plus total)
- Handling loading, invalid/malformed `?pokemon=` parameters, `#?` (`id === null`) cards, HTTP/network/malformed errors with `Retry` and `Close`, and missing/failed/untrusted sprites

### Out of Scope
- Species flavor text, evolution chains, or moves lists (additional PokéAPI endpoints)
- Global search, filtering, or sorting
- User authentication, favorites, persistence, or user profiles
- Server-side path routing (all navigation remains compatible with static SPA hosting under `/pokedex/`)

---

## 2. Actors & Goals
- **Anonymous Visitor:** Unauthenticated browser user who wants to click a Pokémon card on any listing page to inspect its stats, types, physical measurements, abilities, and artwork, close or navigate back to the exact listing page (`?page=<n>`), or open/share a direct `?pokemon=<id>` URL.

---

## 3. Functional Requirements

### FR-1: Entry Point from Listing Cards
- Valid Pokémon cards (`id !== null`) in the listing grid MUST be keyboard- and pointer-accessible interactive controls (e.g., `<button>` inside or wrapping the card) that open the detail view for that Pokémon.
- Cards whose parsed ID is `null` (displayed as `#?` due to a malformed list resource URL) MUST remain non-interactive/disabled and MUST NOT open the detail view or mutate `?pokemon=`.

### FR-2: URL Query Synchronization (`?pokemon=`)
- Synchronize the active detail selection with the `?pokemon=<id>` query parameter using `window.history.pushState` when opening or closing via in-app controls, while preserving any existing `?page=<n>` parameter and other query state cleanly under `/pokedex/`.
- Subscribe to browser `popstate` events so browser Back/Forward transitions open, switch, or close the detail modal/drawer consistently with the URL.
- Opening the page directly with a valid `?pokemon=<id>` (with or without `?page=<n>`) MUST render the listing and automatically open the detail modal/drawer for `<id>`.

### FR-3: Modal / Drawer UX & Dismissal
- Render the detail view as an accessible modal/drawer (`role="dialog"`, `aria-modal="true"`, accessible label/title) layered over the listing without unmounting or losing the current listing page.
- Support closing via:
  1. An explicit **Close** button inside the dialog
  2. Pressing the `Escape` key
  3. Clicking the modal backdrop outside the dialog surface
  4. Browser Back navigation (`popstate`)
- Closing the modal/drawer removes `?pokemon=` from the URL while preserving `?page=<n>`.

### FR-4: Data Source & Querying
- Fetch detail data from `https://pokeapi.co/api/v2/pokemon/{id}` using `@tanstack/react-query` v5 (`['pokemon', 'detail', id]`), reusing cached results when revisiting the same Pokémon.
- Keep `retry: false` (avoid unbounded automatic retries; rely on manual `Retry`).

### FR-5: Detail Fields Displayed
The detail view MUST display the following fields normalized from `GET https://pokeapi.co/api/v2/pokemon/{id}`:
- **Pokédex ID & Name:** Formatted `#id` (e.g., `#25`) and Pokémon name.
- **Artwork / Sprite:** Prefer official artwork (`sprites.other['official-artwork'].front_default`) with fallback to `sprites.front_default` when valid and allowlisted; otherwise display an accessible placeholder.
- **Types:** Ordered list of the Pokémon's types.
- **Physical Measurements:** Height converted from decimeters to meters (`m`, e.g., `0.4 m`) and weight converted from hectograms to kilograms (`kg`, e.g., `6.0 kg`).
- **Abilities:** Ability names, clearly marking hidden abilities (`is_hidden === true`).
- **Base Stats:** All 6 base stats (`HP`, `Attack`, `Defense`, `Sp. Atk`, `Sp. Def`, `Speed`) with numeric values and a computed **Total** base stat sum.

---

## 4. Edge Cases & Failure Modes

### EC-1: Detail Loading State
- While `GET https://pokeapi.co/api/v2/pokemon/{id}` is in flight, render an accessible loading indicator (`role="status"`) inside the open dialog along with a working **Close** button, `Escape` key, and backdrop dismissal.

### EC-2: Invalid, Malformed, or Out-of-Bounds `?pokemon=` Parameters
- Non-numeric, empty, fractional, `NaN`, `<= 0`, duplicate, or out-of-bounds (`> 100_000`) `?pokemon=` query values MUST NOT trigger a network request.
- Strip invalid `?pokemon=` parameters cleanly via `window.history.replaceState`, keeping the user on the listing and preserving valid `?page=<n>` without breaking pagination.

### EC-3: API & Network Errors (404, 5xx, Network, Malformed JSON)
- If fetching `GET https://pokeapi.co/api/v2/pokemon/{id}` fails (including HTTP `404` for nonexistent IDs within `1..100_000`, HTTP `5xx`, network error, or malformed/invalid JSON payload), display an inline error message (`role="alert"`) inside the dialog with both a **Retry** button (re-triggering the detail query) and a **Close** button.

### EC-4: Missing or Failing Sprites
- If neither `official-artwork` nor `front_default` provides a valid allowlisted URL, or if the `<img>` fails to load (`onError`), display an accessible fallback placeholder (with no infinite `onError` retry loop).

### EC-5: Non-Interactive `#?` Listing Cards
- Listing items with `id === null` (`#?`) MUST remain non-interactive/disabled so users cannot trigger an invalid detail request.

---

## 5. Security, Input & PII Boundaries

### SEC-1: Zero PII & No Authentication
- The feature involves no authentication, accounts, tokens, or PII (`patient_id`, `mrn`, `ssn`, `dob`, `email`, `token`).
- Application code, error messages, and tests MUST NOT collect, store, or log PII or secrets.

### SEC-2: Strict Input Bounds & URL Validation
- Validate `?pokemon=` strictly as a base-10 positive integer within `[1, 100_000]` before constructing `https://pokeapi.co/api/v2/pokemon/${id}` or issuing any network request.
- Reject/strip path traversal, extra query segments, negative numbers, zero, non-digits, and values exceeding `100_000`.

### SEC-3: Sprite Origin Allowlist
- Validate sprite image URLs via `new URL(...)` and allow only `https:` URLs whose origin is strictly `https://raw.githubusercontent.com` or `https://pokeapi.co` (with no `..` traversal or non-HTTPS schemes such as `http:`, `javascript:`, or `data:`).
- Untrusted or malformed sprite URLs MUST be discarded and replaced by the fallback placeholder.

### SEC-4: Safe Rendering (XSS Prevention)
- Render all API-sourced strings (Pokémon name, types, abilities, stat labels, error messages) exclusively as plain React JSX text nodes.
- Never use `dangerouslySetInnerHTML` or raw HTML injection.

---

## 6. Acceptance Criteria
1. Clicking or keyboard-activating a valid Pokémon card opens an accessible modal/drawer showing official artwork / front sprite, `#id`, name, types, height (`m`), weight (`kg`), abilities (marking hidden abilities), and 6 base stats plus total.
2. Opening the detail modal updates the URL with `?pokemon=<id>` while preserving `?page=<n>`; closing via **Close**, `Escape`, backdrop click, or browser Back removes `?pokemon=` and restores the listing at the preserved `?page=<n>`.
3. Direct navigation to `?page=2&pokemon=25` renders page `2` and opens Pikachu's (`#25`) detail modal immediately.
4. Cards with `#?` (`id === null`) are non-interactive/disabled and do not open the modal or update `?pokemon=`.
5. Invalid or out-of-bounds `?pokemon=` parameters (e.g., `?pokemon=0`, `?pokemon=-5`, `?pokemon=abc`, `?pokemon=100001`) are stripped via `replaceState` without issuing a detail API request and without breaking `?page=`.
6. Detail fetch failures (`404`, `5xx`, network failure, malformed payload) render an inline alert inside the dialog with working **Retry** and **Close** actions.
7. Missing, failed, or non-allowlisted sprite URLs render an accessible fallback placeholder without an `onError` loop.
8. Zero PII, secrets, raw HTML rendering, or untrusted sprite origins appear in implementation or tests.
