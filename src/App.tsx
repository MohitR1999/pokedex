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
  subscribePageSearch,
  syncPageUrl,
} from './lib/pagination'
import { fetchPokemonPage } from './lib/pokeapi'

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

function PokedexListing() {
  const search = useSyncExternalStore(subscribePageSearch, getLocationSearch)
  const page = readPageFromLocation(search)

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
              <span className="pokemon-id">{item.displayId}</span>
              <h2 className="pokemon-name">{item.name}</h2>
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
