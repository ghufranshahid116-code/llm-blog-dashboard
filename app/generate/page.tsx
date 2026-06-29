'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useForm } from 'react-hook-form'
import {
  PlayCircle,
  RefreshCw,
  Calendar,
  CheckSquare,
  Square,
} from 'lucide-react'
import {
  sportsApi,
  UpcomingGame,
  GeneratePreviewsResponse,
  GenerateTaskResult,
} from '../../lib/api'
import { useBlogs } from '../../hooks/useBlogs'
import LoadingSpinner from '../../components/LoadingSpinner'
import StatusBadge from '../../components/StatusBadge'
import toast from 'react-hot-toast'

const MAX_GAME_IDS = 100

interface GenerateFormData {
  blogs: string[]
  sport: string
}

const useSports = () => {
  const [sports, setSports] = useState<{ name: string; title: string }[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const fetchSports = async () => {
      try {
        const data = await sportsApi.getSports()
        setSports(data || [])
      } catch (error) {
        console.error('Failed to fetch sports', error)
        setSports([])
      } finally {
        setLoading(false)
      }
    }
    fetchSports()
  }, [])

  return { sports, loading }
}

function formatCommenceTime(iso: string) {
  const date = new Date(iso.endsWith('Z') ? iso : `${iso}Z`)
  return date.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })
}

function formatAmericanOdds(value: number) {
  return value > 0 ? `+${value}` : `${value}`
}

function isTaskTerminal(status: string) {
  const s = status.toUpperCase()
  return s === 'COMPLETED' || s === 'FAILED' || s === 'CANCELLED'
}

function GameListSkeleton() {
  return (
    <div className="space-y-2 animate-pulse">
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="h-16 bg-gray-100 rounded-lg" />
      ))}
    </div>
  )
}

export default function GeneratePage() {
  const [isAsync, setIsAsync] = useState(true)
  const [generating, setGenerating] = useState(false)

  const today = new Date()
  const tomorrow = new Date(today)
  tomorrow.setDate(today.getDate() + 1)

  const [fromDate, setFromDate] = useState(today.toISOString().split('T')[0])
  const [toDate, setToDate] = useState(tomorrow.toISOString().split('T')[0])

  const [upcomingGames, setUpcomingGames] = useState<UpcomingGame[]>([])
  const [gamesLoading, setGamesLoading] = useState(false)
  const [gamesError, setGamesError] = useState<string | null>(null)
  const [selectedGameIds, setSelectedGameIds] = useState<Set<string>>(new Set())
  const prevSportRef = useRef<string>('')

  const [activeTaskId, setActiveTaskId] = useState<string | null>(null)
  const [taskStatus, setTaskStatus] = useState<string | null>(null)
  const [taskResult, setTaskResult] = useState<GenerateTaskResult | null>(null)
  const [taskError, setTaskError] = useState<string | null>(null)
  const [lastGenerateResponse, setLastGenerateResponse] =
    useState<GeneratePreviewsResponse | null>(null)

  const { register, handleSubmit, watch, setValue } = useForm<GenerateFormData>({
    defaultValues: { sport: '' },
  })
  const { data: blogs, isLoading: blogsLoading } = useBlogs()
  const { sports, loading: sportsLoading } = useSports()

  useEffect(() => {
    if (sports.length > 0 && !watch('sport')) {
      setValue('sport', sports[0].name)
    }
  }, [sports, setValue, watch])

  const selectedBlogs = watch('blogs') || []
  const selectedSport = watch('sport') || sports[0]?.name || ''

  const blogCount = selectedBlogs.length

  const optionalBlogId =
    selectedBlogs.length === 1
      ? blogs?.find((b) => b.name === selectedBlogs[0])?.id
      : undefined

  const eligibleGames = upcomingGames.filter((g) => g.has_odds)
  const selectedCount = selectedGameIds.size
  const estimatedArticles = selectedCount * blogCount

  const loadGames = useCallback(async () => {
    if (!selectedSport || !fromDate || !toDate) return

    setGamesLoading(true)
    setGamesError(null)
    try {
      const data = await sportsApi.getUpcomingGames({
        sport: selectedSport,
        from_date: fromDate,
        to_date: toDate,
        ...(optionalBlogId ? { blog_id: optionalBlogId } : {}),
      })
      setUpcomingGames(data.games || [])
      setSelectedGameIds((prev) => {
        const validIds = new Set((data.games || []).map((g) => g.id))
        const next = new Set<string>()
        prev.forEach((id) => {
          if (validIds.has(id)) next.add(id)
        })
        return next
      })
    } catch (error: any) {
      const message =
        error?.response?.data?.detail ||
        error?.response?.data?.message ||
        error?.message ||
        'Failed to load games'
      setGamesError(typeof message === 'string' ? message : 'Failed to load games')
      setUpcomingGames([])
    } finally {
      setGamesLoading(false)
    }
  }, [selectedSport, fromDate, toDate, optionalBlogId])

  // Clear selections when sport changes
  useEffect(() => {
    if (prevSportRef.current && prevSportRef.current !== selectedSport) {
      setSelectedGameIds(new Set())
    }
    prevSportRef.current = selectedSport
  }, [selectedSport])

  // Debounced auto-load when filters change
  useEffect(() => {
    if (!selectedSport || !fromDate || !toDate) return
    const timer = setTimeout(loadGames, 300)
    return () => clearTimeout(timer)
  }, [selectedSport, fromDate, toDate, optionalBlogId, loadGames])

  // Poll active task
  useEffect(() => {
    if (!activeTaskId) return

    let interval: ReturnType<typeof setInterval>

    const poll = async () => {
      try {
        const data = await sportsApi.getTaskStatus(activeTaskId)
        setTaskStatus(data.status)
        if (data.result) setTaskResult(data.result)
        if (data.error) setTaskError(data.error)

        if (isTaskTerminal(data.status)) {
          clearInterval(interval)
          if (data.status.toUpperCase() === 'COMPLETED') {
            toast.success('Generation completed')
            loadGames()
          } else if (data.status.toUpperCase() === 'FAILED') {
            toast.error(data.error || 'Generation failed')
          }
        }
      } catch {
        clearInterval(interval)
        toast.error('Failed to fetch task status')
      }
    }

    poll()
    interval = setInterval(poll, 2000)
    return () => clearInterval(interval)
  }, [activeTaskId, loadGames])

  const toggleGame = (game: UpcomingGame) => {
    if (!game.has_odds) return
    setSelectedGameIds((prev) => {
      const next = new Set(prev)
      if (next.has(game.id)) {
        next.delete(game.id)
      } else {
        if (next.size >= MAX_GAME_IDS) {
          toast.error(`Maximum ${MAX_GAME_IDS} games per request`)
          return prev
        }
        next.add(game.id)
      }
      return next
    })
  }

  const selectAllEligible = () => {
    const ids = eligibleGames.slice(0, MAX_GAME_IDS).map((g) => g.id)
    setSelectedGameIds(new Set(ids))
    if (eligibleGames.length > MAX_GAME_IDS) {
      toast(`Selected first ${MAX_GAME_IDS} games (API limit)`, { icon: 'ℹ️' })
    }
  }

  const clearSelection = () => setSelectedGameIds(new Set())

  const onSubmit = async (data: GenerateFormData) => {
    if (!data.blogs?.length) {
      toast.error('Select at least one blog to generate')
      return
    }

    const gameIds = Array.from(selectedGameIds)
    if (gameIds.length === 0) {
      toast.error('Select at least one game to generate')
      return
    }

    setGenerating(true)
    setActiveTaskId(null)
    setTaskStatus(null)
    setTaskResult(null)
    setTaskError(null)
    setLastGenerateResponse(null)

    try {
      const payload = {
        sport: data.sport,
        blogs: data.blogs,
        from_date: fromDate,
        to_date: toDate,
        game_ids: gameIds,
      }

      const response = isAsync
        ? await sportsApi.generatePreviews(payload)
        : await sportsApi.generatePreviewsSync(payload)

      setLastGenerateResponse(response)

      if (isAsync && response.task_id) {
        setActiveTaskId(response.task_id)
        setTaskStatus(response.status)
        toast.success(
          response.estimated_articles != null
            ? `Started — up to ${response.estimated_articles} articles (${response.game_count} games)`
            : `${data.sport.toUpperCase()} preview generation started`
        )
      } else {
        toast.success(`${data.sport.toUpperCase()} previews generated`)
      }
    } catch (error: any) {
      console.error('Generation failed:', error)
      const message =
        error?.response?.data?.detail ||
        error?.response?.data?.message ||
        'Generation failed'
      toast.error(typeof message === 'string' ? message : 'Generation failed')
    } finally {
      setGenerating(false)
    }
  }

  const taskInProgress =
    !!activeTaskId && !!taskStatus && !isTaskTerminal(taskStatus)

  const canGenerate =
    !gamesLoading &&
    !generating &&
    selectedBlogs.length > 0 &&
    selectedCount > 0 &&
    !taskInProgress

  if (sportsLoading || blogsLoading) {
    return (
      <div className="flex justify-center py-12">
        <LoadingSpinner size="lg" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Generate Previews</h1>
        <p className="text-gray-600">
          Select specific games to generate AI-powered previews and control LLM cost
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <div className="card">
            <div className="flex space-x-4 mb-6">
              <button
                type="button"
                onClick={() => setIsAsync(true)}
                className={`flex-1 py-3 px-4 rounded-lg text-center font-medium transition-colors ${
                  isAsync
                    ? 'bg-primary-600 text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                <div className="flex items-center justify-center space-x-2">
                  <RefreshCw className="w-4 h-4" />
                  <span>Async Generation</span>
                </div>
                <p className="text-xs mt-1 opacity-75">Background task</p>
              </button>
            </div>

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Select Sport
                </label>
                <select
                  {...register('sport')}
                  className="w-full p-2 border border-gray-300 rounded-lg"
                >
                  {sports.map((sport) => (
                    <option key={sport.name} value={sport.name}>
                      {sport.title || sport.name.toUpperCase()}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Game Date Range
                </label>
                <div className="grid grid-cols-2 gap-4">
                  <div className="relative">
                    <Calendar className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                    <input
                      type="date"
                      value={fromDate}
                      onChange={(e) => setFromDate(e.target.value)}
                      className="w-full pl-10 p-2 border border-gray-300 rounded-lg focus:ring-primary-500 focus:border-primary-500"
                      required
                    />
                  </div>
                  <div className="relative">
                    <Calendar className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                    <input
                      type="date"
                      value={toDate}
                      onChange={(e) => setToDate(e.target.value)}
                      className="w-full pl-10 p-2 border border-gray-300 rounded-lg focus:ring-primary-500 focus:border-primary-500"
                      required
                    />
                  </div>
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  Games within this local date range are fetched from the Odds API.
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Select Blogs
                </label>
                <p className="text-sm text-gray-600 mb-3">
                  Select at least one blog. Choose exactly one to see
                  &quot;Already generated&quot; badges on games.
                </p>
                <div className="space-y-2 max-h-60 overflow-y-auto p-2 border border-gray-200 rounded-lg">
                  {blogs?.map((blog) => (
                    <label
                      key={blog.id}
                      className="flex items-center p-3 hover:bg-gray-50 rounded-lg cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        value={blog.name}
                        {...register('blogs')}
                        className="h-4 w-4 text-primary-600 rounded focus:ring-primary-500"
                      />
                      <div className="ml-3">
                        <span className="text-sm font-medium text-gray-900">
                          {blog.name}
                        </span>
                        <p className="text-xs text-gray-500 truncate">{blog.url}</p>
                      </div>
                      <span
                        className={`ml-auto px-2 py-1 text-xs rounded-full ${
                          blog.active
                            ? 'bg-green-100 text-green-800'
                            : 'bg-gray-100 text-gray-800'
                        }`}
                      >
                        {blog.active ? 'Active' : 'Inactive'}
                      </span>
                    </label>
                  ))}
                </div>
                <div className="mt-2 text-sm text-gray-500">
                  Selected: {selectedBlogs.length} of {blogs?.length ?? 0} blogs
                  {selectedBlogs.length === 0 && (
                    <span className="text-amber-600 ml-1">
                      — select at least one to continue
                    </span>
                  )}
                </div>
              </div>

              {/* Game picker */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-sm font-medium text-gray-700">
                    Select Games
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={selectAllEligible}
                      disabled={gamesLoading || eligibleGames.length === 0}
                      className="text-xs text-primary-600 hover:text-primary-700 disabled:opacity-50 flex items-center gap-1"
                    >
                      <CheckSquare className="w-3.5 h-3.5" />
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={clearSelection}
                      disabled={gamesLoading || selectedCount === 0}
                      className="text-xs text-gray-600 hover:text-gray-800 disabled:opacity-50 flex items-center gap-1"
                    >
                      <Square className="w-3.5 h-3.5" />
                      Clear All
                    </button>
                    <button
                      type="button"
                      onClick={loadGames}
                      disabled={gamesLoading}
                      className="text-xs text-gray-600 hover:text-gray-800 disabled:opacity-50"
                    >
                      Reload
                    </button>
                  </div>
                </div>

                {gamesError && (
                  <div className="mb-2 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                    {gamesError}
                  </div>
                )}

                <div className="border border-gray-200 rounded-lg max-h-80 overflow-y-auto">
                  {gamesLoading ? (
                    <div className="p-3">
                      <GameListSkeleton />
                    </div>
                  ) : upcomingGames.length === 0 ? (
                    <div className="p-6 text-center text-sm text-gray-500">
                      No games found for this sport and date range.
                    </div>
                  ) : (
                    <div className="divide-y divide-gray-100">
                      {upcomingGames.map((game) => {
                        const checked = selectedGameIds.has(game.id)
                        const disabled = !game.has_odds

                        return (
                          <label
                            key={game.id}
                            className={`flex items-start gap-3 p-3 cursor-pointer ${
                              disabled
                                ? 'opacity-60 cursor-not-allowed bg-gray-50'
                                : 'hover:bg-gray-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={disabled}
                              onChange={() => toggleGame(game)}
                              className="mt-1 h-4 w-4 text-primary-600 rounded focus:ring-primary-500 disabled:cursor-not-allowed"
                            />
                            <div className="flex-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-medium text-gray-900">
                                  {game.away_team} @ {game.home_team}
                                </span>
                                {!game.has_odds && (
                                  <span className="px-2 py-0.5 text-xs rounded-full bg-orange-100 text-orange-800">
                                    No odds
                                  </span>
                                )}
                                {game.has_article === true && (
                                  <span className="px-2 py-0.5 text-xs rounded-full bg-blue-100 text-blue-800">
                                    Already generated
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-gray-500 mt-0.5">
                                {formatCommenceTime(game.commence_time)}
                              </p>
                              {game.moneyline &&
                                Object.keys(game.moneyline).length > 0 && (
                                  <p className="text-xs text-gray-600 mt-1">
                                    ML:{' '}
                                    {Object.entries(game.moneyline)
                                      .map(
                                        ([team, odds]) =>
                                          `${team} ${formatAmericanOdds(odds)}`
                                      )
                                      .join(' · ')}
                                  </p>
                                )}
                            </div>
                          </label>
                        )
                      })}
                    </div>
                  )}
                </div>

                {!gamesLoading && upcomingGames.length > 0 && (
                  <p className="text-xs text-gray-500 mt-1">
                    {upcomingGames.length} games loaded · {eligibleGames.length}{' '}
                    with odds · {selectedCount} selected
                    {eligibleGames.length > MAX_GAME_IDS &&
                      ` (max ${MAX_GAME_IDS} per request)`}
                  </p>
                )}
              </div>

              {/* Cost estimate */}
              {selectedCount > 0 && (
                <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg">
                  <p className="text-sm font-medium text-blue-900">
                    Generating {selectedCount} game{selectedCount !== 1 ? 's' : ''}{' '}
                    × {blogCount} blog{blogCount !== 1 ? 's' : ''} = up to{' '}
                    {estimatedArticles} article{estimatedArticles !== 1 ? 's' : ''}
                  </p>
                  {lastGenerateResponse?.estimated_articles != null && (
                    <p className="text-xs text-blue-700 mt-1">
                      API estimate: {lastGenerateResponse.estimated_articles} articles
                      from {lastGenerateResponse.game_count} games
                    </p>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={!canGenerate}
                className="w-full btn-primary py-3 flex items-center justify-center space-x-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <PlayCircle className="w-5 h-5" />
                <span>
                  {generating
                    ? 'Starting...'
                    : taskInProgress
                      ? 'Task in progress...'
                      : isAsync
                        ? 'Start Async Generation'
                        : 'Start Sync Generation'}
                </span>
              </button>
            </form>
          </div>
        </div>

        <div className="space-y-6">
          <div className="card">
            <h3 className="text-lg font-semibold text-gray-900 mb-4">
              Generation Details
            </h3>
            <div className="space-y-3">
              <div className="flex justify-between">
                <span className="text-gray-600">Mode</span>
                <span className="font-medium">
                  {isAsync ? 'Asynchronous' : 'Synchronous'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Blogs</span>
                <span className="font-medium">
                  {selectedBlogs.length || '—'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Sport</span>
                <span className="font-medium">{selectedSport.toUpperCase()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Date Range</span>
                <span className="font-medium">
                  {fromDate === toDate ? fromDate : `${fromDate} → ${toDate}`}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Games Selected</span>
                <span className="font-medium">{selectedCount}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Est. Articles</span>
                <span className="font-medium">{estimatedArticles || '—'}</span>
              </div>
            </div>
          </div>

          {activeTaskId && (
            <div className="card">
              <h3 className="text-lg font-semibold text-gray-900 mb-4">Task Status</h3>
              <div className="space-y-3 text-sm">
                <div>
                  <span className="text-gray-600">Task ID: </span>
                  <span className="font-mono text-xs">{activeTaskId.slice(0, 12)}…</span>
                </div>
                {taskStatus && (
                  <div className="flex items-center gap-2">
                    <span className="text-gray-600">Status:</span>
                    <StatusBadge status={taskStatus.toUpperCase()} />
                  </div>
                )}
                {taskError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded text-red-700">
                    {taskError}
                  </div>
                )}
                {taskResult && isTaskTerminal(taskStatus || '') && (
                  <div className="p-3 bg-gray-50 border border-gray-200 rounded space-y-1">
                    {taskResult.articles_created != null && (
                      <p>
                        <span className="text-gray-600">Articles created: </span>
                        <span className="font-medium">{taskResult.articles_created}</span>
                      </p>
                    )}
                    {taskResult.processed_games != null && (
                      <p>
                        <span className="text-gray-600">Games processed: </span>
                        <span className="font-medium">
                          {taskResult.processed_games}
                          {taskResult.requested_games != null &&
                            ` / ${taskResult.requested_games}`}
                        </span>
                      </p>
                    )}
                    {taskResult.skipped_no_odds != null &&
                      taskResult.skipped_no_odds > 0 && (
                        <p className="text-orange-700">
                          Skipped (no odds): {taskResult.skipped_no_odds}
                        </p>
                      )}
                    {taskResult.not_found_game_ids &&
                      taskResult.not_found_game_ids.length > 0 && (
                        <p className="text-red-700">
                          Game IDs not found:{' '}
                          {taskResult.not_found_game_ids.join(', ')}
                        </p>
                      )}
                    {taskResult.blogs && taskResult.blogs.length > 0 && (
                      <p>
                        <span className="text-gray-600">Blogs: </span>
                        {taskResult.blogs.join(', ')}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
