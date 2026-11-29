import { useEffect, useRef, useState, useCallback } from 'react';
import { KNOWN_AGENT_DOM_MARKERS, type AgentDetectionResult, type AgentSignal } from './types';

const BEHAVIORAL_SAMPLE_SIZE = 24;
const RECOMPUTE_INTERVAL_MS = 1500;

/**
 * client-side heuristics for spotting an AI browsing agent (Claude in
 * Chrome, Comet, Atlas, Playwright/Selenium-style automation, etc.)
 * operating the *user's own* browser session.
 *
 * Usage:
 *   const { signals, score, verdict } = useAgentDetection();
 *
 * Treat `score` as one input to a bigger decision (step-up auth, extra
 * logging, read-only mode for sensitive actions) — never as a hard
 * block by itself. See README.md for why.
 */
export function useAgentDetection(): AgentDetectionResult {
  const [signals, setSignals] = useState<AgentSignal[]>([]);
  const [lastUpdated, setLastUpdated] = useState<string>(new Date().toISOString());

  // --- behavioral tracking state (mutable refs, not React state, since
  // these update on every mousemove/click and shouldn't trigger renders) ---
  const mousePoints = useRef<{ x: number; y: number; t: number }[]>([]);
  const clickTimestamps = useRef<number[]>([]);
  const domAgentMarkerSeen = useRef<string | null>(null);

  // --- one-shot static checks, re-read on every recompute tick since some
  // (like plugin count) can change after page load ---
  const computeStaticSignals = useCallback((): AgentSignal[] => {
    const nav = navigator as Navigator & { webdriver?: boolean };
    const result: AgentSignal[] = [];

    // Tier-1: no legitimate use case other than automation frameworks.
    result.push({
      id: 'webdriver-flag',
      label: 'navigator.webdriver is true',
      category: 'automation',
      weight: 0.3,
      active: nav.webdriver === true,
      detail: String(nav.webdriver),
    });

    // Headless/automated Chrome often exposes zero plugins, whereas a real
    // desktop Chrome profile almost always has at least the built-in PDF
    // plugin. Weak signal alone — many legitimate hardened browsers also
    // report zero — so it's weighted low.
    const pluginCount = navigator.plugins ? navigator.plugins.length : 0;
    result.push({
      id: 'zero-plugins',
      label: 'navigator.plugins is empty',
      category: 'automation',
      weight: 0.1,
      active: pluginCount === 0,
      detail: `plugin count: ${pluginCount}`,
    });

    // A genuine Chrome exposes a populated window.chrome object; some
    // automation stacks either omit it entirely or leave it hollow.
    const chromeObj = (window as unknown as { chrome?: Record<string, unknown> }).chrome;
    const looksHollow = !chromeObj || Object.keys(chromeObj).length === 0;
    result.push({
      id: 'hollow-window-chrome',
      label: 'window.chrome missing or empty',
      category: 'automation',
      weight: 0.15,
      active: looksHollow,
      detail: chromeObj ? `${Object.keys(chromeObj).length} keys` : 'undefined',
    });

    // DOM marker left by a known agent extension while it is *actively*
    // driving the page (set by the MutationObserver below).
    result.push({
      id: 'known-agent-dom-marker',
      label: 'Known agent control UI detected in DOM',
      category: 'dom',
      weight: 0.45,
      active: domAgentMarkerSeen.current !== null,
      detail: domAgentMarkerSeen.current ?? undefined,
    });

    // Behavioral: real human mouse paths have jitter/curvature; scripted
    // or agent-driven pointer events tend to move in unnaturally straight
    // lines or jump directly between points.
    const straightness = computeStraightnessRatio(mousePoints.current);
    result.push({
      id: 'low-mouse-jitter',
      label: 'Mouse movement is unusually straight/linear',
      category: 'behavioral',
      weight: 0.2,
      active: straightness !== null && straightness > 0.97,
      detail: straightness !== null ? `straightness ratio: ${straightness.toFixed(3)}` : 'insufficient data',
    });

    // Behavioral: click intervals that are suspiciously regular (low
    // variance) suggest scripted timing rather than human input.
    const clickRegularity = computeClickRegularity(clickTimestamps.current);
    result.push({
      id: 'regular-click-timing',
      label: 'Click timing is suspiciously regular',
      category: 'behavioral',
      weight: 0.15,
      active: clickRegularity !== null && clickRegularity < 0.08,
      detail: clickRegularity !== null ? `coefficient of variation: ${clickRegularity.toFixed(3)}` : 'insufficient data',
    });

    return result;
  }, []);

  // --- DOM mutation watcher for known agent control-UI markers ---
  useEffect(() => {
    const observer = new MutationObserver(() => {
      for (const marker of KNOWN_AGENT_DOM_MARKERS) {
        if (document.querySelector(marker.selector)) {
          domAgentMarkerSeen.current = `${marker.vendor} (${marker.selector})`;
          return;
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  // --- behavioral listeners ---
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      mousePoints.current.push({ x: e.clientX, y: e.clientY, t: performance.now() });
      if (mousePoints.current.length > BEHAVIORAL_SAMPLE_SIZE) {
        mousePoints.current.shift();
      }
    };
    const onClick = () => {
      clickTimestamps.current.push(performance.now());
      if (clickTimestamps.current.length > BEHAVIORAL_SAMPLE_SIZE) {
        clickTimestamps.current.shift();
      }
    };
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('click', onClick, { passive: true });
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('click', onClick);
    };
  }, []);

  // --- periodic recompute ---
  useEffect(() => {
    const tick = () => {
      setSignals(computeStaticSignals());
      setLastUpdated(new Date().toISOString());
    };
    tick();
    const id = window.setInterval(tick, RECOMPUTE_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [computeStaticSignals]);

  const score = Math.round(
    100 *
      Math.min(
        1,
        signals.filter((s) => s.active).reduce((sum, s) => sum + s.weight, 0)
      )
  );

  const verdict: AgentDetectionResult['verdict'] =
    score >= 55 ? 'likely-agent' : score >= 25 ? 'uncertain' : 'human';

  return { signals, score, verdict, lastUpdated };
}

/** 1.0 = perfectly straight line between first and last sampled point. */
function computeStraightnessRatio(points: { x: number; y: number; t: number }[]): number | null {
  if (points.length < 6) return null;
  let pathLength = 0;
  for (let i = 1; i < points.length; i++) {
    pathLength += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  const first = points[0];
  const last = points[points.length - 1];
  const directDistance = Math.hypot(last.x - first.x, last.y - first.y);
  if (pathLength === 0) return null;
  return directDistance / pathLength;
}

/** Coefficient of variation of click intervals; lower = more mechanically regular. */
function computeClickRegularity(timestamps: number[]): number | null {
  if (timestamps.length < 4) return null;
  const intervals = timestamps.slice(1).map((t, i) => t - timestamps[i]);
  const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  if (mean === 0) return null;
  const variance = intervals.reduce((a, b) => a + (b - mean) ** 2, 0) / intervals.length;
  const stdDev = Math.sqrt(variance);
  return stdDev / mean;
}
