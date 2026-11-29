/**
 * Shared types for the AI-agent detection prototype.
 *
 * This is a heuristic *scoring* system, not a gate. No single signal below
 * is reliable on its own — extension-driven agents (Claude in Chrome,
 * Perplexity Comet, OpenAI Atlas) run inside the user's real, authenticated
 * Chrome, so header/UA/webdriver checks that catch classic bots mostly miss
 * them. Combine everything into a score and act on thresholds, not booleans.
 */

export type SignalCategory = 'network' | 'automation' | 'dom' | 'behavioral';

export interface AgentSignal {
  /** stable machine id, e.g. "webdriver-flag" */
  id: string;
  /** human label shown in the UI */
  label: string;
  category: SignalCategory;
  /** 0-1, how much this signal should move the overall score if active */
  weight: number;
  /** whether this signal is currently firing */
  active: boolean;
  /** free-text detail for debugging / audit logs */
  detail?: string;
}

export interface AgentDetectionResult {
  signals: AgentSignal[];
  /** weighted sum of active signals, 0-100 */
  score: number;
  verdict: 'human' | 'uncertain' | 'likely-agent';
  /** ISO timestamp of the last recompute */
  lastUpdated: string;
}

/**
 * Known DOM markers injected by specific agent extensions when they are
 * *actively* controlling the page (not merely installed). These are
 * vendor-specific, unofficial, and will drift as vendors ship updates —
 * treat this list as a starting point to maintain, not a finished one.
 */
export const KNOWN_AGENT_DOM_MARKERS: { vendor: string; selector: string }[] = [
  // Claude in Chrome shows a "Stop" control while it is driving the page.
  { vendor: 'claude-in-chrome', selector: '#claude-agent-stop-container' },
  { vendor: 'claude-in-chrome', selector: '#claude-agent-animation-styles' },
  // Add other vendors' observed markers here as you discover them, e.g.:
  // { vendor: 'perplexity-comet', selector: '[data-comet-agent-active]' },
];
