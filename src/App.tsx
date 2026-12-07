import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  QueryClient,
  QueryClientProvider,
  keepPreviousData,
  useQuery,
} from '@tanstack/react-query'
import './App.css'
import {
  clampPage,
  readPageFromLocation,
  readPokemonIdFromLocation,
  subscribePageSearch,
  syncPageUrl,
  syncPokemonUrl,
} from './lib/pagination'
import { fetchPokemonDetail, fetchPokemonPage } from './lib/pokeapi'

interface AppProps {
  client?: QueryClient
}

function createDefaultQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
        staleTime: 60_000,
      },
    },
  })
}

function getLocationSearch(): string {
  return window.location.search
}

function PokemonDetailDialog({
  pokemonId,
  onClose,
}: {
  pokemonId: number
  onClose: () => void
}) {
  const [failedSpriteUrl, setFailedSpriteUrl] = useState<string | null>(null)

  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ['pokemon', 'detail', pokemonId],
    queryFn: ({ signal }) => fetchPokemonDetail(pokemonId, signal),
    retry: false,
    staleTime: 60_000,
  })

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const showSprite = data?.spriteUrl !== null && data?.spriteUrl !== undefined && failedSpriteUrl !== data.spriteUrl

  return (
    <div
      className="detail-backdrop"
      data-testid="detail-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <section className="detail-dialog" role="dialog" aria-modal="true" aria-labelledby="detail-dialog-title">
        <header className="detail-header">
          <h2 id="detail-dialog-title">
            {data ? `${data.displayId} ${data.name}` : `#${pokemonId}`}
          </h2>
          <button type="button" className="detail-close-btn" onClick={onClose}>
            Close
          </button>
        </header>

        {isPending && (
          <p className="status-banner" role="status">
            Loading Pokémon details...
          </p>
        )}

        {isError && (
          <div className="error-banner" role="alert">
            <p>{error instanceof Error ? error.message : 'Failed to load Pokémon details'}</p>
            <button type="button" onClick={() => void refetch()}>
              Retry
            </button>
          </div>
        )}

        {!isPending && !isError && data && (
          <div className="detail-body">
            {showSprite ? (
              <img
                className="detail-sprite"
                src={data.spriteUrl!}
                alt={data.name}
                onError={() => setFailedSpriteUrl(data.spriteUrl)}
              />
            ) : (
              <div
                className="detail-sprite-placeholder"
                role="img"
                aria-label={`${data.name} artwork unavailable`}
              >
                No image available
              </div>
            )}

            <div className="detail-types" aria-label="Types">
              {data.types.map((typeName) => (
                <span className="detail-chip" key={typeName}>
                  {typeName}
                </span>
              ))}
            </div>

            <dl className="detail-measurements">
              <div>
                <dt>Height</dt>
                <dd>{data.height}</dd>
              </div>
              <div>
                <dt>Weight</dt>
                <dd>{data.weight}</dd>
              </div>
            </dl>

            <section aria-label="Abilities">
              <h3>Abilities</h3>
              <ul className="detail-abilities">
                {data.abilities.map((ability) => (
                  <li className="detail-chip" key={`${ability.name}-${ability.isHidden ? 'h' : 'n'}`}>
                    {ability.isHidden ? `${ability.name} (Hidden)` : ability.name}
                  </li>
                ))}
              </ul>
            </section>

            <section aria-label="Base Stats">
              <h3>Base Stats</h3>
              <ul className="detail-stats">
                {data.stats.map((stat) => (
                  <li className="detail-stat-row" key={stat.key}>
                    <span className="detail-stat-label">{stat.label}</span>
                    <span className="detail-stat-value">{stat.value}</span>
                    <div className="detail-stat-bar">
                      <div
                        className="detail-stat-fill"
                        style={{ width: `${Math.min(100, Math.round((stat.value / 255) * 100))}%` }}
                      />
                    </div>
                  </li>
                ))}
                <li className="detail-stats-total">
                  <span>Total</span>
                  <span>{data.totalStats}</span>
                </li>
              </ul>
            </section>
          </div>
        )}
      </section>
    </div>
  )
}

function PokedexListing() {
  const search = useSyncExternalStore(subscribePageSearch, getLocationSearch)
  const page = readPageFromLocation(search)
  const pokemonId = readPokemonIdFromLocation(search)

  const { data, isPending, isFetching, isPlaceholderData, isError, error, refetch } = useQuery({
    queryKey: ['pokemon', 'list', page],
    queryFn: ({ signal }) => fetchPokemonPage(page, signal),
    placeholderData: keepPreviousData,
    retry: false,
  })

  const totalPages = data?.totalPages ?? 1
  const effectivePage = data ? clampPage(page, totalPages) : page
  const needsClamp = data !== undefined && page > totalPages

  useEffect(() => {
    const pageValues = new URLSearchParams(search).getAll('page')
    if (pageValues.length > 1 || (pageValues.length === 1 && pageValues[0] !== String(page))) {
      syncPageUrl(page, 'replace')
    }
  }, [search, page])

  useEffect(() => {
    if (needsClamp) {
      syncPageUrl(effectivePage, 'replace')
    }
  }, [needsClamp, effectivePage])

  useEffect(() => {
    const pokemonValues = new URLSearchParams(search).getAll('pokemon')
    if (
      pokemonValues.length > 1 ||
      (pokemonValues.length === 1 && pokemonValues[0] !== (pokemonId !== null ? String(pokemonId) : ''))
    ) {
      syncPokemonUrl(pokemonId, 'replace')
    }
  }, [search, pokemonId])

  const isUpdating = (isFetching || needsClamp) && !isPending && !isError
  const isEmpty =
    !isPending &&
    !isError &&
    data !== undefined &&
    (data.count === 0 || (!needsClamp && !isPlaceholderData && !isFetching && data.items.length === 0))

  const goToPage = (nextPage: number) => {
    const bounded = clampPage(nextPage, totalPages)
    if (bounded === effectivePage) {
      return
    }
    syncPageUrl(bounded, 'push')
  }

  return (
    <main className="pokedex-app">
      <header className="pokedex-header">
        <h1>Pokédex</h1>
      </header>

      {isPending && (
        <p className="status-banner" role="status">
          Loading Pokémon...
        </p>
      )}

      {isUpdating && (
        <p className="status-banner" role="status">
          Updating page...
        </p>
      )}

      {isError && (
        <div className="error-banner" role="alert">
          <p>{error instanceof Error ? error.message : 'Failed to load Pokémon list'}</p>
          <button type="button" onClick={() => void refetch()}>
            Retry
          </button>
        </div>
      )}

      {isEmpty && <p className="status-banner">No Pokémon found.</p>}

      {!isPending && !isError && !isEmpty && data && (
        <section className="pokemon-grid" aria-label="Pokémon list">
          {data.items.map((item, index) => (
            <article className="pokemon-card" key={`${item.displayId}-${item.name}-${index}`}>
              <button
                type="button"
                className="pokemon-card-button"
                disabled={item.id === null}
                onClick={() => {
                  if (item.id !== null) {
                    syncPokemonUrl(item.id, 'push')
                  }
                }}
              >
                <span className="pokemon-id">{item.displayId}</span>
                <h2 className="pokemon-name">{item.name}</h2>
              </button>
            </article>
          ))}
        </section>
      )}

      <nav className="pagination-bar" aria-label="Pagination">
        <button
          type="button"
          disabled={effectivePage <= 1 || isEmpty}
          onClick={() => goToPage(effectivePage - 1)}
        >
          Previous
        </button>
        <span>{`Page ${effectivePage} of ${totalPages}`}</span>
        <button
          type="button"
          disabled={effectivePage >= totalPages || isEmpty}
          onClick={() => goToPage(effectivePage + 1)}
        >
          Next
        </button>
      </nav>

      {pokemonId !== null && (
        <PokemonDetailDialog
          key={pokemonId}
          pokemonId={pokemonId}
          onClose={() => syncPokemonUrl(null, 'push')}
        />
      )}
    </main>
  )
}

function App({ client }: AppProps) {
  const [defaultClient] = useState(createDefaultQueryClient)

  return (
    <QueryClientProvider client={client ?? defaultClient}>
      <PokedexListing />
    </QueryClientProvider>
  )
}

export default App
