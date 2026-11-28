import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

export const Route = createFileRoute('/')({ component: Home })

interface ActivationHistoryEntry {
  id: number
  isActive: boolean
  hasBeenActive: boolean
  timestamp: number
  trigger: string
  previousDurationMs: number | null
}

interface OriginInstance {
  readonly opaque: boolean
  isSameOrigin(other: OriginInstance): boolean
  isSameSite(other: OriginInstance): boolean
}

interface OriginStatic {
  from(value: unknown): OriginInstance
}

type ReferrerRelation =
  | 'same-origin'
  | 'same-site'
  | 'cross-origin'
  | 'opaque'
  | 'none'

interface AccessSourceInfo {
  isRedirect: boolean
  redirectCount: number
  redirectDurationMs: number | null
  isReferral: boolean
  referrer: string
  referrerRelation: ReferrerRelation
  hasOpener: boolean
  navigationType: NavigationTimingType | 'unknown'
  summaryLabel: string
  summaryTone: 'redirect' | 'referral' | 'both' | 'direct'
}

function classifyReferrerRelation(referrer: string): ReferrerRelation {
  if (!referrer) return 'none'

  try {
    const OriginApi = (globalThis as { Origin?: OriginStatic }).Origin
    if (OriginApi) {
      const referrerOrigin = OriginApi.from(referrer)
      const currentOrigin = OriginApi.from(window)
      if (referrerOrigin.opaque || currentOrigin.opaque) return 'opaque'
      if (referrerOrigin.isSameOrigin(currentOrigin)) return 'same-origin'
      if (referrerOrigin.isSameSite(currentOrigin)) return 'same-site'
      return 'cross-origin'
    }

    const referrerUrl = new URL(referrer)
    const currentUrl = new URL(window.location.href)
    if (referrerUrl.origin === 'null' || currentUrl.origin === 'null') {
      return 'opaque'
    }
    return referrerUrl.origin === currentUrl.origin
      ? 'same-origin'
      : 'cross-origin'
  } catch {
    return 'opaque'
  }
}

function detectAccessSource(): AccessSourceInfo {
  const navEntry =
    typeof performance !== 'undefined'
      ? (performance.getEntriesByType('navigation')[0] as
          | PerformanceNavigationTiming
          | undefined)
      : undefined

  const redirectCount = navEntry?.redirectCount ?? 0
  const redirectDurationMs =
    navEntry && navEntry.redirectEnd > navEntry.redirectStart
      ? Math.round(navEntry.redirectEnd - navEntry.redirectStart)
      : null
  const isRedirect = redirectCount > 0

  const referrer = typeof document !== 'undefined' ? document.referrer : ''
  const referrerRelation = classifyReferrerRelation(referrer)
  const hasOpener = typeof window !== 'undefined' && window.opener !== null
  const isReferral = referrer.length > 0 || hasOpener
  const navigationType = navEntry?.type ?? 'unknown'

  let summaryLabel = 'Direct / No Signal'
  let summaryTone: AccessSourceInfo['summaryTone'] = 'direct'

  if (isRedirect && isReferral) {
    summaryLabel = 'Redirect & Referral'
    summaryTone = 'both'
  } else if (isRedirect) {
    summaryLabel = 'Redirect'
    summaryTone = 'redirect'
  } else if (referrer.length > 0) {
    summaryLabel =
      referrerRelation === 'same-origin'
        ? 'Same-Origin Referral'
        : referrerRelation === 'same-site'
          ? 'Same-Site Referral'
          : 'Cross-Origin Referral'
    summaryTone = 'referral'
  } else if (hasOpener) {
    summaryLabel = 'Referral (Window Opener)'
    summaryTone = 'referral'
  }

  return {
    isRedirect,
    redirectCount,
    redirectDurationMs,
    isReferral,
    referrer,
    referrerRelation,
    hasOpener,
    navigationType,
    summaryLabel,
    summaryTone,
  }
}

const ACTIVATION_EVENTS = [
  'pointerdown',
  'pointerup',
  'mousedown',
  'keydown',
  'touchend',
  'click',
] as const

interface UserAgentBrand {
  brand: string
  version: string
}

interface NavigatorWithUAData extends Navigator {
  userAgentData?: {
    brands?: UserAgentBrand[]
  }
}

interface HeadlessInfo {
  isHeadless: boolean
  matchedSignals: string[]
  webdriver: boolean
  userAgent: string
  uaBrands: string[]
  outerSize: string
  languages: string[]
  pluginsCount: number
  automationGlobals: string[]
}

const HEADLESS_UA_PATTERN =
  /HeadlessChrome|HeadlessEdg|PhantomJS|Playwright|Puppeteer|Selenium/i

const AUTOMATION_GLOBALS = [
  '__playwright__binding__',
  '__pwInitScripts',
  '__puppeteer_evaluation_script__',
  'callPhantom',
  '_phantom',
  '__nightmare',
  'domAutomation',
  'domAutomationController',
] as const

function detectHeadless(): HeadlessInfo {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as NavigatorWithUAData)
      : undefined
  const webdriver = nav?.webdriver === true
  const userAgent = nav?.userAgent ?? ''
  const uaBrands =
    nav?.userAgentData?.brands?.map((item) => item.brand) ?? []
  const outerWidth = typeof window !== 'undefined' ? window.outerWidth : 0
  const outerHeight = typeof window !== 'undefined' ? window.outerHeight : 0
  const outerSize = `${outerWidth} × ${outerHeight}`
  const languages = nav?.languages ? Array.from(nav.languages) : []
  const pluginsCount = nav?.plugins?.length ?? 0

  const automationGlobals: string[] = []
  if (typeof window !== 'undefined') {
    for (const key of AUTOMATION_GLOBALS) {
      if (key in window) {
        automationGlobals.push(key)
      }
    }
  }
  if (typeof document !== 'undefined') {
    for (const key of Object.keys(document)) {
      if (key.startsWith('cdc_') || key.startsWith('$cdc_')) {
        automationGlobals.push(key)
      }
    }
  }

  const matchedSignals: string[] = []
  if (webdriver) {
    matchedSignals.push('navigator.webdriver === true')
  }
  if (HEADLESS_UA_PATTERN.test(userAgent)) {
    matchedSignals.push('headless/automation token in User-Agent')
  }
  if (uaBrands.some((brand) => /headless/i.test(brand))) {
    matchedSignals.push('Headless brand in navigator.userAgentData')
  }
  if (
    typeof window !== 'undefined' &&
    outerWidth === 0 &&
    outerHeight === 0
  ) {
    matchedSignals.push('outerWidth/outerHeight are 0')
  }
  if (automationGlobals.length > 0) {
    matchedSignals.push(`automation globals (${automationGlobals.join(', ')})`)
  }
  if (nav && languages.length === 0) {
    matchedSignals.push('navigator.languages is empty')
  }

  return {
    isHeadless: matchedSignals.length > 0,
    matchedSignals,
    webdriver,
    userAgent,
    uaBrands,
    outerSize,
    languages,
    pluginsCount,
    automationGlobals,
  }
}

interface SummaryTileProps {
  label: string
  value: string
  detail: string
  tone: 'positive' | 'warning' | 'neutral'
}

function SummaryTile({ label, value, detail, tone }: SummaryTileProps) {
  const toneClasses =
    tone === 'positive'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
      : tone === 'warning'
        ? 'border-amber-200 bg-amber-50 text-amber-950'
        : 'border-slate-200 bg-white text-slate-900'

  const dotClasses =
    tone === 'positive'
      ? 'bg-emerald-600'
      : tone === 'warning'
        ? 'bg-amber-600'
        : 'bg-slate-400'

  return (
    <div className={`rounded-md border p-3 ${toneClasses}`}>
      <div className="text-xs font-semibold uppercase tracking-wide opacity-75">
        {label}
      </div>
      <div className="mt-1.5 flex items-center gap-2 text-lg font-bold">
        <span
          aria-hidden="true"
          className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotClasses}`}
        />
        <span>{value}</span>
      </div>
      <div className="mt-1 truncate font-mono text-xs opacity-75">{detail}</div>
    </div>
  )
}

function formatTimestamp(timestamp: number): string {
  const date = new Date(timestamp)
  const time = date.toLocaleTimeString(undefined, {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const ms = String(date.getMilliseconds()).padStart(3, '0')
  return `${time}.${ms}`
}

function formatDuration(durationMs: number | null): string {
  if (durationMs === null) return '—'
  if (durationMs < 1000) return `${durationMs}ms`
  return `${(durationMs / 1000).toFixed(2)}s`
}

function Home() {
  const [accessSource, setAccessSource] = useState<AccessSourceInfo | null>(
    null,
  )
  const [headlessInfo, setHeadlessInfo] = useState<HeadlessInfo | null>(null)
  const [isSupported, setIsSupported] = useState<boolean | null>(null)
  const [isActive, setIsActive] = useState<boolean | null>(null)
  const [hasBeenActive, setHasBeenActive] = useState<boolean | null>(null)
  const [history, setHistory] = useState<ActivationHistoryEntry[]>([])

  const lastActiveRef = useRef<boolean | null>(null)
  const lastHasBeenActiveRef = useRef<boolean | null>(null)
  const lastTimestampRef = useRef<number | null>(null)
  const nextIdRef = useRef(0)

  useEffect(() => {
    setAccessSource(detectAccessSource())
    setHeadlessInfo(detectHeadless())
  }, [])

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('userActivation' in navigator)) {
      setIsSupported(false)
      return
    }

    setIsSupported(true)

    const recordIfChanged = (source: string) => {
      const currentActive = navigator.userActivation.isActive
      const currentHasBeenActive = navigator.userActivation.hasBeenActive
      if (
        lastActiveRef.current === currentActive &&
        lastHasBeenActiveRef.current === currentHasBeenActive
      ) {
        return
      }

      const now = Date.now()
      const previousDurationMs =
        lastTimestampRef.current === null
          ? null
          : now - lastTimestampRef.current
      const trigger =
        source === 'poll'
          ? lastActiveRef.current === true && !currentActive
            ? 'expired'
            : 'poll'
          : source

      lastActiveRef.current = currentActive
      lastHasBeenActiveRef.current = currentHasBeenActive
      lastTimestampRef.current = now
      nextIdRef.current += 1

      const entry: ActivationHistoryEntry = {
        id: nextIdRef.current,
        isActive: currentActive,
        hasBeenActive: currentHasBeenActive,
        timestamp: now,
        trigger,
        previousDurationMs,
      }

      setIsActive(currentActive)
      setHasBeenActive(currentHasBeenActive)
      setHistory((prev) => [entry, ...prev])
    }

    recordIfChanged('initial')

    const handleEvent = (event: Event) => {
      recordIfChanged(event.type)
    }

    for (const eventName of ACTIVATION_EVENTS) {
      window.addEventListener(eventName, handleEvent, {
        capture: true,
        passive: true,
      })
    }

    const intervalId = window.setInterval(() => {
      recordIfChanged('poll')
    }, 50)

    return () => {
      for (const eventName of ACTIVATION_EVENTS) {
        window.removeEventListener(eventName, handleEvent, { capture: true })
      }
      window.clearInterval(intervalId)
    }
  }, [])

  const isActiveCount = history.filter((entry) => entry.isActive).length
  const hasActiveCount = isActiveCount > 0

  return (
    <div className="p-8">
      <h1 className="text-4xl font-bold">Welcome to TanStack Start</h1>
      <p className="mt-4 text-lg">
        Edit <code>src/routes/index.tsx</code> to get started.
      </p>

      <div className="mt-8 max-w-4xl rounded-lg border border-slate-200 bg-slate-50 p-6">
        <h2 className="text-xl font-semibold text-slate-900">
          Indicators Summary
        </h2>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <SummaryTile
            label="Redirect"
            value={
              accessSource === null
                ? 'Checking...'
                : accessSource.isRedirect
                  ? 'Yes'
                  : 'No'
            }
            detail={
              accessSource === null
                ? '...'
                : `hops: ${accessSource.redirectCount}`
            }
            tone={accessSource?.isRedirect ? 'warning' : 'neutral'}
          />
          <SummaryTile
            label="Referral"
            value={
              accessSource === null
                ? 'Checking...'
                : accessSource.isReferral
                  ? 'Yes'
                  : 'No'
            }
            detail={
              accessSource === null
                ? '...'
                : accessSource.referrer
                  ? accessSource.referrerRelation
                  : accessSource.hasOpener
                    ? 'window.opener'
                    : 'none'
            }
            tone={accessSource?.isReferral ? 'positive' : 'neutral'}
          />
          <SummaryTile
            label="isActive count > 0"
            value={
              isSupported === false
                ? 'Unsupported'
                : isActive === null
                  ? 'Checking...'
                  : hasActiveCount
                    ? 'Yes'
                    : 'No'
            }
            detail={
              isSupported === false
                ? 'n/a'
                : `count: ${isActiveCount} (now: ${isActive === null ? '...' : String(isActive)})`
            }
            tone={hasActiveCount ? 'positive' : 'neutral'}
          />
          <SummaryTile
            label="hasBeenActive"
            value={
              isSupported === false
                ? 'Unsupported'
                : hasBeenActive === null
                  ? 'Checking...'
                  : hasBeenActive
                    ? 'True'
                    : 'False'
            }
            detail={isSupported === false ? 'n/a' : 'sticky activation'}
            tone={hasBeenActive ? 'positive' : 'neutral'}
          />
          <SummaryTile
            label="Headless"
            value={
              headlessInfo === null
                ? 'Checking...'
                : headlessInfo.isHeadless
                  ? 'Yes'
                  : 'No'
            }
            detail={
              headlessInfo === null
                ? '...'
                : headlessInfo.matchedSignals.length > 0
                  ? `${headlessInfo.matchedSignals.length} signal(s)`
                  : 'no signals'
            }
            tone={headlessInfo?.isHeadless ? 'warning' : 'neutral'}
          />
        </div>
      </div>

      <div className="mt-6 max-w-4xl rounded-lg border border-slate-200 bg-slate-50 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-xl font-semibold text-slate-900">
            Headless / Automation Detection
          </h2>

          <span
            className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold ${
              headlessInfo?.isHeadless
                ? 'bg-amber-100 text-amber-900'
                : 'bg-emerald-100 text-emerald-900'
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-2.5 w-2.5 rounded-full ${
                headlessInfo?.isHeadless ? 'bg-amber-600' : 'bg-emerald-600'
              }`}
            />
            {headlessInfo === null
              ? 'Checking...'
              : headlessInfo.isHeadless
                ? `Headless / Automated (${headlessInfo.matchedSignals.length} signal${headlessInfo.matchedSignals.length === 1 ? '' : 's'})`
                : 'Not Headless'}
          </span>
        </div>

        <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-md border border-slate-200 bg-white p-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              <code>navigator.webdriver</code>
            </dt>
            <dd className="mt-1 font-mono text-sm text-slate-900">
              {headlessInfo === null
                ? 'Checking...'
                : String(headlessInfo.webdriver)}
            </dd>
          </div>

          <div className="rounded-md border border-slate-200 bg-white p-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Outer Window Size
            </dt>
            <dd className="mt-1 font-mono text-sm text-slate-900">
              {headlessInfo ? headlessInfo.outerSize : 'Checking...'}
            </dd>
          </div>

          <div className="rounded-md border border-slate-200 bg-white p-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              <code>navigator.languages</code> &amp; Plugins
            </dt>
            <dd className="mt-1 font-mono text-sm text-slate-900">
              {headlessInfo === null
                ? 'Checking...'
                : `${headlessInfo.languages.length > 0 ? headlessInfo.languages.join(', ') : 'Empty'} · plugins: ${headlessInfo.pluginsCount}`}
            </dd>
          </div>

          <div className="rounded-md border border-slate-200 bg-white p-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Matched Signals
            </dt>
            <dd className="mt-1 font-mono text-sm text-slate-900">
              {headlessInfo === null
                ? 'Checking...'
                : headlessInfo.matchedSignals.length > 0
                  ? headlessInfo.matchedSignals.join('; ')
                  : 'None'}
            </dd>
          </div>

          <div className="rounded-md border border-slate-200 bg-white p-3 sm:col-span-2">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              User-Agent &amp; UA-CH Brands
            </dt>
            <dd className="mt-1 break-all font-mono text-xs text-slate-900">
              {headlessInfo === null ? (
                'Checking...'
              ) : (
                <>
                  <div>{headlessInfo.userAgent || 'Unavailable'}</div>
                  {headlessInfo.uaBrands.length > 0 && (
                    <div className="mt-1 text-slate-600">
                      Brands: {headlessInfo.uaBrands.join(', ')}
                    </div>
                  )}
                </>
              )}
            </dd>
          </div>
        </dl>
      </div>

      <div className="mt-6 max-w-4xl rounded-lg border border-slate-200 bg-slate-50 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-xl font-semibold text-slate-900">
            Access Source (Redirect / Referral)
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold ${
                accessSource?.summaryTone === 'both'
                  ? 'bg-purple-100 text-purple-900'
                  : accessSource?.summaryTone === 'redirect'
                    ? 'bg-amber-100 text-amber-900'
                    : accessSource?.summaryTone === 'referral'
                      ? 'bg-indigo-100 text-indigo-900'
                      : 'bg-slate-200 text-slate-800'
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-2.5 w-2.5 rounded-full ${
                  accessSource?.summaryTone === 'both'
                    ? 'bg-purple-600'
                    : accessSource?.summaryTone === 'redirect'
                      ? 'bg-amber-600'
                      : accessSource?.summaryTone === 'referral'
                        ? 'bg-indigo-600'
                        : 'bg-slate-500'
                }`}
              />
              {accessSource ? accessSource.summaryLabel : 'Checking...'}
            </span>

            {accessSource && (
              <>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${
                    accessSource.isRedirect
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  Redirect: {accessSource.isRedirect ? 'Yes' : 'No'}
                </span>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${
                    accessSource.isReferral
                      ? 'bg-indigo-100 text-indigo-900'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  Referral: {accessSource.isReferral ? 'Yes' : 'No'}
                </span>
              </>
            )}
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-md border border-slate-200 bg-white p-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              HTTP Redirect (<code>redirectCount</code>)
            </dt>
            <dd className="mt-1 font-mono text-sm text-slate-900">
              {accessSource === null
                ? 'Checking...'
                : accessSource.isRedirect
                  ? `Yes (${accessSource.redirectCount} hop${accessSource.redirectCount === 1 ? '' : 's'}${accessSource.redirectDurationMs !== null ? `, ${accessSource.redirectDurationMs}ms` : ''})`
                  : 'No (0)'}
            </dd>
          </div>

          <div className="rounded-md border border-slate-200 bg-white p-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Referrer (<code>document.referrer</code>)
            </dt>
            <dd className="mt-1 break-all font-mono text-sm text-slate-900">
              {accessSource === null
                ? 'Checking...'
                : accessSource.referrer
                  ? `${accessSource.referrer} (${accessSource.referrerRelation})`
                  : 'None (empty)'}
            </dd>
          </div>

          <div className="rounded-md border border-slate-200 bg-white p-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Navigation Type
            </dt>
            <dd className="mt-1 font-mono text-sm text-slate-900">
              {accessSource ? accessSource.navigationType : 'Checking...'}
            </dd>
          </div>

          <div className="rounded-md border border-slate-200 bg-white p-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Window Opener (<code>window.opener</code>)
            </dt>
            <dd className="mt-1 font-mono text-sm text-slate-900">
              {accessSource === null
                ? 'Checking...'
                : accessSource.hasOpener
                  ? 'Present'
                  : 'None'}
            </dd>
          </div>
        </dl>

        <p className="mt-3 text-xs text-slate-500">
          Note: Browsers report <code>redirectCount</code> as <code>0</code> if
          any hop in a redirect chain is cross-origin, and{' '}
          <code>document.referrer</code> is empty when stripped by{' '}
          <code>Referrer-Policy</code> or <code>rel=&quot;noreferrer&quot;</code>
          .
        </p>
      </div>

      <div className="mt-6 max-w-4xl rounded-lg border border-slate-200 bg-slate-50 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-xl font-semibold text-slate-900">
            <code>navigator.userActivation</code> Status
          </h2>

          {isSupported === false ? (
            <span className="inline-flex items-center rounded-full bg-amber-100 px-3 py-1 text-sm font-medium text-amber-900">
              Unsupported in this browser
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold ${
                  isActive
                    ? 'bg-emerald-100 text-emerald-900'
                    : 'bg-slate-200 text-slate-800'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-2.5 w-2.5 rounded-full ${
                    isActive ? 'bg-emerald-600' : 'bg-slate-500'
                  }`}
                />
                <code>isActive</code>:{' '}
                {isActive === null ? 'checking...' : String(isActive)}
              </span>

              <span
                className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold ${
                  hasBeenActive
                    ? 'bg-sky-100 text-sky-900'
                    : 'bg-slate-200 text-slate-800'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-2.5 w-2.5 rounded-full ${
                    hasBeenActive ? 'bg-sky-600' : 'bg-slate-500'
                  }`}
                />
                <code>hasBeenActive</code>:{' '}
                {hasBeenActive === null
                  ? 'checking...'
                  : String(hasBeenActive)}
              </span>
            </div>
          )}
        </div>

        <p className="mt-2 text-sm text-slate-600">
          Interact with the page (click, tap, or press a key) to trigger
          transient (<code>isActive</code>) and sticky (
          <code>hasBeenActive</code>) user activation. Total recorded entries:{' '}
          {history.length}
        </p>

        <div className="mt-4 overflow-x-auto rounded-md border border-slate-200 bg-white">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">
              Historical navigator.userActivation isActive and hasBeenActive
              status transitions
            </caption>
            <thead className="border-b border-slate-200 bg-slate-100 text-xs font-semibold uppercase tracking-wide text-slate-700">
              <tr>
                <th scope="col" className="px-4 py-2.5">
                  #
                </th>
                <th scope="col" className="px-4 py-2.5">
                  isActive
                </th>
                <th scope="col" className="px-4 py-2.5">
                  hasBeenActive
                </th>
                <th scope="col" className="px-4 py-2.5">
                  Timestamp
                </th>
                <th scope="col" className="px-4 py-2.5">
                  Trigger
                </th>
                <th scope="col" className="px-4 py-2.5">
                  Prev State Duration
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {history.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-4 text-center text-slate-500"
                  >
                    No historical data recorded yet.
                  </td>
                </tr>
              ) : (
                history.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2 font-mono text-slate-600">
                      {entry.id}
                    </td>
                    <td className="px-4 py-2 font-mono font-semibold">
                      <span
                        className={
                          entry.isActive ? 'text-emerald-700' : 'text-slate-700'
                        }
                      >
                        {String(entry.isActive)}
                      </span>
                    </td>
                    <td className="px-4 py-2 font-mono font-semibold">
                      <span
                        className={
                          entry.hasBeenActive
                            ? 'text-sky-700'
                            : 'text-slate-700'
                        }
                      >
                        {String(entry.hasBeenActive)}
                      </span>
                    </td>
                    <td className="px-4 py-2 font-mono text-slate-700">
                      {formatTimestamp(entry.timestamp)}
                    </td>
                    <td className="px-4 py-2 font-mono text-slate-700">
                      {entry.trigger}
                    </td>
                    <td className="px-4 py-2 font-mono text-slate-600">
                      {formatDuration(entry.previousDurationMs)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
