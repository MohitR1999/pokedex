---
status: approved
---
# Implementation Plan: Pokemon Details

## Planning Notes & Constraints
- **Target Files Allowlist (from `spec.md`):**
  - `src/lib/pagination.ts`
  - `src/lib/pokeapi.ts`
  - `src/App.tsx`
  - `src/App.css`
  - `tests/pokemon-details.test.tsx`
  - `tests/adversarial/pokemon-details.adversarial.test.ts`
- **Per-Milestone Guardrails:**
  - Every milestone starts with a failing test (**Red** -> **Green** -> **Refactor** -> **Verify**).
  - Every milestone modifies **at most 2 files** from the Target Files allowlist and stays compact (**<= 250 lines** total production + test diff per milestone).
  - Existing `tests/pokemon-listing.test.tsx` and `tests/adversarial/pokemon-listing.adversarial.test.ts` must remain untouched and passing.
- **SEC-1 Reminder:** Never use `parsed.password` (reject userinfo via `parsed.href.startsWith(\`\${origin}/\`)`), never use `console.*`, `dangerouslySetInnerHTML`, `.innerHTML`, or `.outerHTML` in `src/`, and never include sensitive/PII terms (`patient_id`, `mrn`, `ssn`, `dob`, `email`, `token`, `password`, `secret`, `api_key`, `authorization`) in `src/` or `tests/pokemon-details.test.tsx`.
- **Vite/TS Note:** `tsconfig.app.json` configures `"types": ["vite/client"]`, so CSS contract tests and static source scans in `tests/` can import raw text directly via `?raw` (for example, `import appCss from '../src/App.css?raw'`) without importing `node:fs` or `process`.

---

## Milestone 1: `?pokemon=` URL & ID Parsing/Sync Helpers
- **Files (2):** `tests/pokemon-details.test.tsx`, `src/lib/pagination.ts`
- **Spec Coverage:** `FR-2`, `EC-2`, `SEC-2`
- **Red:**
  - Create `tests/pokemon-details.test.tsx` with unit tests verifying:
    - `MAX_POKEMON_ID === 100_000`.
    - `parsePokemonIdParam` accepts base-10 integers in `[1, MAX_POKEMON_ID]` (trimming whitespace and normalizing `'025'` -> `25`) and returns `null` for non-strings, `''`, `'0'`, `'-5'`, `'1.5'`, `'abc'`, `'1e4'`, `'+2'`, `'100001'`, and unsafe integers.
    - `readPokemonIdFromLocation` returns the parsed ID for a single valid `?pokemon=` param and returns `null` when missing, invalid, or duplicated (`?pokemon=25&pokemon=99`).
    - `buildPokemonSearch` sets/replaces `pokemon` while preserving `?page=` and unrelated params, deletes `pokemon` when `null` or out-of-range, and returns `''` (no dangling `?`) when all params are removed.
    - `syncPokemonUrl(id, 'push' | 'replace')` preserves `?page=`, treats matching single-param URLs as no-ops, strips/normalizes invalid or duplicate `?pokemon=` params, and notifies `subscribePageSearch` listeners.
  - Run `npx vitest run tests/pokemon-details.test.tsx` and confirm it fails because the new exports do not exist yet.
- **Green:**
  - Implement and export `MAX_POKEMON_ID`, `parsePokemonIdParam`, `readPokemonIdFromLocation`, `buildPokemonSearch`, and `syncPokemonUrl` in `src/lib/pagination.ts`.
- **Refactor:**
  - Keep integer validation concise and ensure existing `parsePageParam` / `syncPageUrl` behavior is unchanged (`<= 140` lines diff).
- **Verify:**
  - `npx vitest run tests/pokemon-details.test.tsx`
  - `npm test`

---

## Milestone 2: Sprite URL Validation & `fetchPokemonDetail` Client
- **Files (2):** `tests/pokemon-details.test.tsx`, `src/lib/pokeapi.ts`
- **Spec Coverage:** `FR-5`, `EC-3`, `EC-4`, `SEC-1`, `SEC-2`, `SEC-3`
- **Red:**
  - Add unit tests in `tests/pokemon-details.test.tsx` verifying:
    - `validateSpriteUrl` allows only `https://raw.githubusercontent.com/...` and `https://pokeapi.co/...` with `parsed.href.startsWith(\`\${origin}/\`)`, and rejects `http:`, `javascript:`, `data:`, untrusted origins, userinfo (`@`), ports, `..`, `\`, `%2e`, `%5c`, and non-strings.
    - `fetchPokemonDetail(id, signal)` rejects invalid IDs (`0`, `-1`, `100_001`, `1.5`) with `'Invalid Pokémon ID'` without calling `fetch`.
    - `fetchPokemonDetail` calls `GET https://pokeapi.co/api/v2/pokemon/{id}` with `{ signal }`, prefers `sprites.other['official-artwork'].front_default` over `sprites.front_default`, falls back to `null` when missing/untrusted, formats `#id`, metric `height` (`m`) and `weight` (`kg`), sorts `types` and `abilities` by `slot` (marking `isHidden`), and returns the 6 canonical `stats` in fixed order with exact `totalStats`.
    - Throws `'Failed to load Pokémon details (HTTP <status>)'` on `!response.ok` (never leaking body text) and `'Received malformed PokéAPI response'` on invalid JSON or invalid payload shape.
  - Run `npx vitest run tests/pokemon-details.test.tsx` and confirm the new tests fail.
- **Green:**
  - Export `PokemonAbility`, `PokemonStat`, `PokemonDetail`, `validateSpriteUrl`, and `fetchPokemonDetail` in `src/lib/pokeapi.ts` (reusing `MAX_POKEMON_ID` from `./pagination` and `TRUSTED_API_ORIGIN`).
  - Enforce `SEC-1`: reject userinfo via `parsed.href.startsWith(\`\${parsed.origin}/\`)` without touching `.password`, and use zero `console.*` calls.
- **Refactor:**
  - Use a table-driven canonical stat list (`hp`, `attack`, `defense`, `special-attack`, `special-defense`, `speed`) and a small slot-sorting helper (`<= 220` lines diff).
- **Verify:**
  - `npx vitest run tests/pokemon-details.test.tsx`
  - `npm test`

---

## Milestone 3: Interactive Listing Cards, URL Sync, & Modal Dismissal Shell
- **Files (2):** `tests/pokemon-details.test.tsx`, `src/App.tsx`
- **Spec Coverage:** `FR-1`, `FR-2`, `FR-3`, `EC-1`, `EC-2`, `EC-5`
- **Red:**
  - Add React Testing Library integration tests in `tests/pokemon-details.test.tsx` verifying:
    - Listing cards render `<button type="button" className="pokemon-card-button">` inside each `<article className="pokemon-card">` while keeping `20` `role="article"`, `0` `role="link"`, and `0` `role="img"` elements when closed.
    - `#?` cards (`item.id === null`) render a `disabled` button that never triggers detail fetches or URL changes.
    - Clicking a valid card pushes `?pokemon=<id>` (preserving `?page=2`), mounts `<section role="dialog" aria-modal="true" aria-labelledby="detail-dialog-title">`, shows `role="status"` (`Loading Pokémon details...`) while pending, and closes cleanly via **Close**, `Escape`, backdrop click (not inner dialog click), and `popstate` (removing `?pokemon=` while preserving `?page=2` or clearing `?` at root).
    - Deep link `?page=2&pokemon=25` fetches page 2 and opens `#25`; invalid/duplicate/out-of-bounds `?pokemon=` is stripped via `replaceState` (preserving `?page=2`) with zero detail `fetch` calls; non-canonical `?pokemon=025` normalizes to `?pokemon=25`.
  - Run `npx vitest run tests/pokemon-details.test.tsx` and confirm these integration tests fail.
- **Green:**
  - Update `src/App.tsx` to wrap card content in `<button type="button" className="pokemon-card-button">` (`disabled` when `item.id === null`), read/normalize `?pokemon=` from `search` via `readPokemonIdFromLocation` + `useEffect`, implement `openPokemon`/`closePokemon` using `syncPokemonUrl`, and add `PokemonDetailDialog` with `useQuery({ queryKey: ['pokemon', 'detail', pokemonId], queryFn: ({ signal }) => fetchPokemonDetail(pokemonId, signal), retry: false })`, `Escape` handler, backdrop click, header + **Close**, and loading state.
- **Refactor:**
  - Keep `PokedexListing` focused on list + URL state and `PokemonDetailDialog` self-contained (`<= 180` lines diff).
- **Verify:**
  - `npx vitest run tests/pokemon-details.test.tsx`
  - `npm test`

---

## Milestone 4: Full Detail Rendering, React Query Caching, Error Retry, & Sprite Fallback
- **Files (2):** `tests/pokemon-details.test.tsx`, `src/App.tsx`
- **Spec Coverage:** `FR-4`, `FR-5`, `EC-3`, `EC-4`, `SEC-4`
- **Red:**
  - Add React Testing Library tests in `tests/pokemon-details.test.tsx` verifying:
    - Loaded dialog renders artwork `<img className="detail-sprite" src={...} alt={name}>`, `#id name`, ordered `.detail-types` chips, metric height/weight, `.detail-abilities` with `(Hidden)` marker when `isHidden`, and all 6 base stats (`HP`, `Attack`, `Defense`, `Sp. Atk`, `Sp. Def`, `Speed`) plus `Total`.
    - Revisiting a previously opened Pokémon resolves from React Query cache (`['pokemon', 'detail', id]`) with 0 additional detail `fetch` calls; failed detail requests do not auto-retry (`retry: false`).
    - 404/5xx/network/malformed JSON responses render `<div className="error-banner" role="alert">` with **Retry** (re-fetches and recovers) and **Close**.
    - Missing/untrusted sprite renders `<div className="detail-sprite-placeholder" role="img" aria-label="<name> artwork unavailable">No image available</div>`; firing `error` on `<img>` switches to the placeholder by unmounting `<img>` (preventing infinite `onError` retry loops).
  - Run `npx vitest run tests/pokemon-details.test.tsx` and confirm these tests fail.
- **Green:**
  - Complete `PokemonDetailDialog` in `src/App.tsx` with `failedSpriteUrl` state (`useState<string | null>(null)`), error alert + **Retry**, sprite/placeholder switch, types list, metric height/weight, abilities list, and 6 base stats + `Total` row using plain React JSX text nodes (`SEC-4`).
- **Refactor:**
  - Extract small presentation helpers or keep JSX flat with early state branches (`<= 180` lines diff).
- **Verify:**
  - `npx vitest run tests/pokemon-details.test.tsx`
  - `npm test`

---

## Milestone 5: Modal & Interactive Card Styling + CSS Contract Tests
- **Files (2):** `tests/pokemon-details.test.tsx`, `src/App.css`
- **Spec Coverage:** `src/App.css` Target File contract (`pokemon-card-button`, modal backdrop, dialog surface, sprite/placeholder, chips, stat bars)
- **Red:**
  - Add CSS contract tests in `tests/pokemon-details.test.tsx` importing `appCss` via `import appCss from '../src/App.css?raw'` (enabled by `vite/client` in `tsconfig.app.json`) asserting that `src/App.css` defines rules for `.pokemon-card-button`, `.pokemon-card-button:disabled`, `.detail-backdrop`, `.detail-dialog`, `.detail-header`, `.detail-close-btn`, `.detail-sprite`, `.detail-sprite-placeholder`, `.detail-types`, `.detail-chip`, `.detail-abilities`, `.detail-stats`, `.detail-stat-bar`, and `.detail-stats-total`.
  - Run `npx vitest run tests/pokemon-details.test.tsx` and confirm the CSS contract test fails.
- **Green:**
  - Update `src/App.css` with styles for interactive/disabled card buttons, fixed backdrop & accessible dialog surface, header/close button, sprite & placeholder box, type/ability chips, and proportional stat bars + total row while preserving existing `.pokemon-card`, `.pagination-bar`, and `.error-banner` rules.
- **Refactor:**
  - Share focus-visible and button styling cleanly across controls (`<= 180` lines diff).
- **Verify:**
  - `npx vitest run tests/pokemon-details.test.tsx`
  - `npm test`

---

## Milestone 6: Adversarial Security & Boundary Verification Suite
- **Files (2):** `tests/adversarial/pokemon-details.adversarial.test.ts`, `src/lib/pokeapi.ts` (only if adversarial edge-case probes uncover a hardening gap; otherwise `tests/adversarial/pokemon-details.adversarial.test.ts` alone)
- **Spec Coverage:** `SEC-1`, `SEC-2`, `SEC-3`, `SEC-4`, `EC-2`, `EC-3`, `EC-4`, `EC-5`
- **Red:**
  - Create `tests/adversarial/pokemon-details.adversarial.test.ts` probing:
    - **SEC-1 static source scan** (via `?raw` imports of `src/App.tsx`, `src/lib/pagination.ts`, `src/lib/pokeapi.ts`, and `tests/pokemon-details.test.tsx`) confirming zero PII/secret terms, zero `console.*`, and zero `dangerouslySetInnerHTML`/`.innerHTML`/`.outerHTML`.
    - **SEC-2 `?pokemon=` abuse:** negative/zero, `100001`, scientific notation, unicode digits, duplicate `?pokemon=`, and URL injection payloads never trigger detail `fetch` and are stripped via `replaceState` while preserving `?page=`.
    - **SEC-3 sprite allowlist bypasses:** `http:`, `javascript:`, `data:`, userinfo (`https://user:pass@pokeapi.co/...` constructed programmatically without literal sensitive term in `tests/pokemon-details.test.tsx`), port confusion (`:8443`), host confusion (`pokeapi.co.evil.com`), `..`, `\`, `%2e`, `%5c`.
    - **EC-3 / EC-4 / EC-5 / SEC-4 resilience:** non-Error rejections sanitized, malformed/hostile `types`/`abilities`/`stats` payloads (non-numeric `slot`, non-finite `base_stat`, `__proto__` stat name) handled safely without crashing, `#?` disabled button immune to click/dispatch, single `onError` unmount stops retry loops, and `<script>` / `<img onerror=...>` payloads in PokéAPI strings render strictly as inert text nodes.
  - Run `npx vitest run tests/adversarial/pokemon-details.adversarial.test.ts`.
- **Green:**
  - Fix any boundary or sanitization gap exposed by the adversarial tests in `src/lib/pokeapi.ts` (or confirm all adversarial probes pass against the hardened implementation from Milestones 1–4).
- **Refactor:**
  - Ensure `tests/adversarial/pokemon-details.adversarial.test.ts` stays concise (`<= 240` lines), deterministic, and clean of unused imports.
- **Verify:**
  - `npx vitest run tests/adversarial/pokemon-details.adversarial.test.ts`

---

## Final Verification Checklist
- [ ] `npm run lint` passes with 0 errors/warnings.
- [ ] `npm test` (`vitest run`) passes all test suites (`pokemon-listing`, `pokemon-details`, and both adversarial suites) with 0 skipped or failing tests.
- [ ] `npm run build` (`tsc -b && vite build`) succeeds cleanly.
- [ ] Run `/red-team pokemon-details` (`adversarial-breaker`) to independently verify security and state boundaries before finalizing.
- [ ] Confirm `git diff --stat` touches only the 6 files listed in `spec.md` `## Target Files`.
