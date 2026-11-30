/**
 * Shared types and marker catalogs for the AI-agent detection and
 * Web Bot Auth (RFC 9421 HTTP Message Signatures) hooks.
 *
 * This is a heuristic *scoring* system (`useAgentDetection`), shipped with a
 * client-side signing demo (`useWebBotAuth`, `tag="web-bot-auth"`). Telling
 * verified agents apart from unverified automation needs server-side
 * verification against separately trusted keys.
 */

import type { RefObject } from "react";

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
		snapshot: Omit<
			AgentDetectionResult,
			"trapLinkRef" | "trapFieldRef" | "reset"
		>,
	) => void;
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
	/** Attach to an off-screen decoy link; clicks on it raise a trap signal */
	trapLinkRef: RefObject<HTMLAnchorElement | null>;
	/** Attach to an off-screen, uncontrolled input; any value raises a trap signal */
	trapFieldRef: RefObject<HTMLInputElement | null>;
	/** Clear accumulated behavioral/trap history (useful for testing) */
	reset: () => void;
}

/**
 * RFC 9421 signature algorithm identifiers used by Web Bot Auth.
 */
export type WebBotAuthAlgorithm = "ed25519" | "ecdsa-p256-sha256";

/**
 * Standard HTTP headers produced and consumed by the Web Bot Auth profile
 * (RFC 9421 + draft-meunier-web-bot-auth-architecture).
 */
export interface WebBotAuthHeaders {
	"Signature-Agent": string;
	"Signature-Input": string;
	Signature: string;
}

export interface SignedRequestArtifact {
	method: string;
	url: string;
	authority: string;
	path: string;
	label: string;
	keyId: string;
	algorithm: WebBotAuthAlgorithm;
	created: number;
	expires: number;
	nonce: string;
	signatureBase: string;
	headers: WebBotAuthHeaders;
}

export interface WebBotAuthVerificationResult {
	valid: boolean;
	reason: string;
	keyId?: string;
	algorithm?: WebBotAuthAlgorithm;
	agentDirectoryUrl?: string;
	created?: number;
	expires?: number;
	nonce?: string;
	coveredComponents?: string[];
	verifiedAt: string;
}

export type WebBotAuthPolicyDecision =
	| "allow-human"
	| "step-up-required"
	| "block-unverified-agent";

export interface WebBotAuthDirectoryJwk extends JsonWebKey {
	kid: string;
	use: "sig";
	alg: string;
}

export interface WebBotAuthDirectory {
	purpose: "web-bot-auth";
	keys: WebBotAuthDirectoryJwk[];
}

export interface WebBotAuthOptions {
	/**
	 * URL of the agent operator's `.well-known/http-message-signatures-directory`.
	 * Defaults to `${window.location.origin}/.well-known/http-message-signatures-directory`.
	 */
	agentDirectoryUrl?: string;
	/** Signature validity window in seconds. Defaults to 300 (5 minutes). */
	ttlSeconds?: number;
	/** Signature label in `Signature-Input` and `Signature`. Defaults to "sig1". */
	signatureLabel?: string;
	/** Optional detection result used to compute the access policy. */
	detection?: Pick<AgentDetectionResult, "score" | "peakScore" | "verdict">;
	/**
	 * Origins `authenticatedFetch` may sign requests to. Requests elsewhere are
	 * sent unmodified. Defaults to the page's own origin.
	 */
	allowedOrigins?: string[];
}

export interface WebBotAuthResult {
	/** Whether WebCrypto key material is initialized and ready */
	ready: boolean;
	/** Whether the current browsing context supports WebCrypto (`window.isSecureContext`) */
	secureContext: boolean;
	/** Why key generation failed, if it did */
	error: string | null;
	/** Active RFC 9421 algorithm ("ed25519" or fallback "ecdsa-p256-sha256") */
	algorithm: WebBotAuthAlgorithm | null;
	/** RFC 7638 SHA-256 JWK thumbprint identifying the active public key */
	keyId: string | null;
	/** Agent directory URL advertised in the `Signature-Agent` header */
	agentDirectoryUrl: string;
	/** Exported `.well-known/http-message-signatures-directory` JWKS payload */
	directory: WebBotAuthDirectory | null;
	/** Most recently signed HTTP request artifact */
	lastSigned: SignedRequestArtifact | null;
	/** Most recent verification result */
	lastVerification: WebBotAuthVerificationResult | null;
	/** Access policy from `useAgentDetection`; local verification never changes it */
	policyDecision: WebBotAuthPolicyDecision;
	/** Generate a fresh ephemeral WebCrypto signing keypair */
	rotateKeyPair: () => Promise<void>;
	/** Forget the last signed request and verification result */
	clearResults: () => void;
	/** Sign a target request URL and method according to RFC 9421 `tag="web-bot-auth"` */
	signRequest: (
		url: string,
		init?: { method?: string; expiresInSeconds?: number },
	) => Promise<SignedRequestArtifact>;
	/** Verify a set of Web Bot Auth headers against a target request URL/method and directory keys */
	verifyHeaders: (input: {
		url: string;
		method?: string;
		headers: WebBotAuthHeaders;
		nowEpochSeconds?: number;
	}) => Promise<WebBotAuthVerificationResult>;
	/** Drop-in `fetch` wrapper that attaches RFC 9421 Web Bot Auth signature headers */
	authenticatedFetch: (
		input: RequestInfo | URL,
		init?: RequestInit,
	) => Promise<Response>;
}

export interface FingerprintAnomaly {
	id: string;
	label: string;
	severity: "low" | "medium" | "high";
	detail: string;
}

export interface WebFingerprintComponents {
	canvas: {
		hash: string;
		stableAcrossReads: boolean;
	};
	webgl: {
		hash: string;
		vendor: string;
		renderer: string;
		version: string;
		shadingLanguageVersion: string;
		maxTextureSize: number;
		extensionsCount: number;
	};
	audio: {
		hash: string;
		sampleHash: number | null;
	};
	navigator: {
		userAgent: string;
		platform: string;
		hardwareConcurrency: number;
		deviceMemory: number | null;
		maxTouchPoints: number;
		pdfViewerEnabled: boolean;
		cookieEnabled: boolean;
		architecture?: string;
		bitness?: string;
		platformVersion?: string;
		jsEngine: "V8" | "SpiderMonkey" | "JavaScriptCore" | "unknown";
	};
	display: {
		screenResolution: string;
		availResolution: string;
		outerWindow: string;
		colorDepth: number;
		devicePixelRatio: number;
		colorGamut: "rec2020" | "p3" | "srgb" | "unknown";
		hdrSupported: boolean;
		pointerType: "fine" | "coarse" | "none";
	};
	locale: {
		timezone: string;
		utcOffsetMinutes: number;
		languages: string[];
	};
	fonts: {
		hash: string;
		detected: string[];
		inferredFontOs: "macOS" | "Windows" | "Linux" | "ambiguous";
	};
	math: {
		hash: string;
	};
}

export interface WebFingerprintOptions {
	/** Automatically compute fingerprint on mount. Defaults to true. */
	autoCollect?: boolean;
}

export interface WebFingerprintResult {
	/** Whether fingerprint collection is currently running */
	loading: boolean;
	/**
	 * Deterministic 64-character SHA-256 hex digest of stable browser entropy.
	 * Null when a probe timed out, since the digest would not be repeatable.
	 */
	fingerprintId: string | null;
	/** Compact prefixed identifier for headers/logs, e.g. "fp_8f3a1c90e4b2" */
	shortId: string | null;
	/** Spoofing / headless VM anomaly risk score (0–100; 0 = consistent hardware profile) */
	spoofRiskScore: number;
	/** Collected subsystem components and hashes */
	components: WebFingerprintComponents | null;
	/** Environment consistency & anti-detect spoofing anomalies */
	anomalies: FingerprintAnomaly[];
	/** ISO timestamp when the fingerprint was computed */
	collectedAt: string | null;
	/** Re-run fingerprint collection */
	refresh: () => Promise<void>;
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
