/**
 * Shared types and marker catalogs for the AI-agent detection hook.
 *
 * This is a heuristic *scoring* system, not a hard gate. No single signal
 * is reliable on its own — extension- and CDP-driven agents (Claude in
 * Chrome, Perplexity Comet, OpenAI Operator/Atlas, Browser-Use, Playwright
 * MCP) run inside the user's real, authenticated Chrome profile, so classic
 * bot checks (`navigator.webdriver`, missing plugins) often stay quiet.
 * Combine multiple orthogonal layers (automation globals, DOM side-effects,
 * interaction physics, and canary traps) with Noisy-OR probability fusion.
 */

export type SignalCategory = "automation" | "dom" | "behavioral" | "trap";

export type AgentVerdict = "human" | "uncertain" | "likely-agent";

export interface AgentSignal {
	/** Stable machine id, e.g. "webdriver-flag" */
	id: string;
	/** Human-readable label shown in debug/admin UI */
	label: string;
	category: SignalCategory;
	/** Base probability weight (0–1) when freshly triggered */
	weight: number;
	/** Current decay-adjusted weight (0–1) contributing to live score */
	effectiveWeight: number;
	/** Whether this signal is currently contributing to the live score */
	active: boolean;
	/** Epoch timestamp (ms) when this signal last fired */
	lastTriggeredAt?: number;
	/** Free-text diagnostic detail for debugging / audit logs */
	detail?: string;
}

export interface AgentDetectionOptions {
	/** Half-life (ms) for transient behavioral signals. Defaults to 30_000 (30s). */
	decayHalfLifeMs?: number;
	/** Polling/recompute interval (ms). Defaults to 1_000. */
	recomputeIntervalMs?: number;
	/** Optional silent telemetry callback invoked whenever the score updates. */
	onTelemetry?: (
		snapshot: Omit<AgentDetectionResult, "recordTrapHit" | "reset">,
	) => void;
}

export interface AgentDetectionOptions {
	/** Half-life (ms) for transient behavioral signals. Defaults to 30_000 (30s). */
	decayHalfLifeMs?: number;
	/** Polling/recompute interval (ms). Defaults to 1_000. */
	recomputeIntervalMs?: number;
	/** Optional silent telemetry callback invoked whenever the score updates. */
	onTelemetry?: (snapshot: Omit<AgentDetectionResult, "recordTrapHit" | "reset">) => void;
}

export interface AgentDetectionResult {
	signals: AgentSignal[];
	/** Live Noisy-OR combined score, 0–100 */
	score: number;
	/** Highest score observed during this page session, 0–100 */
	peakScore: number;
	/** Verdict derived from live/session evidence */
	verdict: AgentVerdict;
	/** ISO timestamp of the last recompute */
	lastUpdated: string;
	/** Manually record an interaction with a canary / honeypot control */
	recordTrapHit: (detail?: string) => void;
	/** Clear accumulated behavioral/trap history (useful for testing) */
	reset: () => void;
}

/**
 * Known DOM markers injected by specific agent extensions or frameworks when
 * they are *actively* controlling or annotating the page.
 */
export const KNOWN_AGENT_DOM_MARKERS: { vendor: string; selector: string }[] = [
	{ vendor: "claude-in-chrome", selector: "#claude-agent-stop-container" },
	{ vendor: "claude-in-chrome", selector: "#claude-agent-animation-styles" },
	{ vendor: "perplexity-comet", selector: "[data-comet-agent-active]" },
	{ vendor: "playwright-overlay", selector: "x-pw-glass" },
	{ vendor: "browser-use", selector: "#playwright-highlight-container" },
	{ vendor: "skyvern-som", selector: "[data-skyvern-id]" },
];

/**
 * Attribute prefixes stamped onto interactive elements by DOM/AXTree agents
 * while indexing actionable controls.
 */
export const KNOWN_AGENT_ATTRIBUTE_PREFIXES: string[] = [
	"data-agent-",
	"data-pw-",
	"data-playwright-",
	"data-browser-use-",
	"data-stagehand-",
	"__playwright",
];

/**
 * Global window properties left behind by browser automation runtimes.
 */
export const KNOWN_AUTOMATION_GLOBALS: string[] = [
	"__playwright__binding__",
	"__pwInitScripts",
	"domAutomation",
	"domAutomationController",
	"_phantom",
	"__nightmare",
	"callPhantom",
];
