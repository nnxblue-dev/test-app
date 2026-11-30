import { useCallback, useEffect, useRef, useState } from "react";
import {
	type AgentDetectionOptions,
	type AgentDetectionResult,
	type AgentSignal,
	type AgentVerdict,
	KNOWN_AGENT_ATTRIBUTE_PREFIXES,
	KNOWN_AGENT_DOM_MARKERS,
	KNOWN_AUTOMATION_GLOBALS,
} from "./types";

const MAX_POINTER_SAMPLES = 40;
const MAX_CLICK_TIMESTAMPS = 16;
const MAX_CENTER_OFFSETS = 8;
const DEFAULT_DECAY_HALF_LIFE_MS = 30_000;
const DEFAULT_RECOMPUTE_MS = 1_000;
const DECAY_FLOOR = 0.08;

interface PointerSample {
	x: number;
	y: number;
	t: number;
}

interface TriggerRecord {
	triggeredAt: number;
	detail: string;
}

/**
 * Client-side heuristic scoring hook for spotting AI browsing agents
 * (Claude in Chrome, Perplexity Comet, OpenAI Operator/Atlas, Browser-Use,
 * Playwright/CDP automation, etc.) operating inside a browser session.
 *
 * Treat `score` and `verdict` as inputs to progressive friction (step-up
 * confirmation, read-only guardrails, audit logging) rather than a hard block.
 */
export function useAgentDetection(
	options: AgentDetectionOptions = {},
): AgentDetectionResult {
	const {
		decayHalfLifeMs = DEFAULT_DECAY_HALF_LIFE_MS,
		recomputeIntervalMs = DEFAULT_RECOMPUTE_MS,
		onTelemetry,
	} = options;

	const [signals, setSignals] = useState<AgentSignal[]>([]);
	const [score, setScore] = useState<number>(0);
	const [peakScore, setPeakScore] = useState<number>(0);
	const [lastUpdated, setLastUpdated] = useState<string>(() =>
		new Date().toISOString(),
	);

	// Mutable refs for high-frequency event streams so pointer/key events never re-render React directly
	const pointerSamples = useRef<PointerSample[]>([]);
	const linearStrokeCount = useRef<number>(0);
	const lastStrokeEvaluatedAt = useRef<number>(0);

	const lastPointerPos = useRef<{ x: number; y: number } | null>(null);
	const movesSinceLastClick = useRef<number>(0);
	const teleportStreak = useRef<number>(0);

	const clickTimestamps = useRef<number[]>([]);
	const centerOffsets = useRef<number[]>([]);
	const unfocusedStreak = useRef<number>(0);

	const lastKeydownAt = useRef<number>(0);
	const lastClipboardOrImeAt = useRef<number>(0);

	// Decoy elements: the host page renders them out of human reach and attaches these refs
	const trapLinkRef = useRef<HTMLAnchorElement | null>(null);
	const trapFieldRef = useRef<HTMLInputElement | null>(null);
	const lastTrapFieldValue = useRef<string>("");

	const domMarkerSeen = useRef<string | null>(null);
	const domAnnotationSeen = useRef<string | null>(null);
	const transientTriggers = useRef<Map<string, TriggerRecord>>(new Map());
	const peakScoreRef = useRef<number>(0);
	const onTelemetryRef = useRef(onTelemetry);
	onTelemetryRef.current = onTelemetry;

	const markTransient = useCallback((id: string, detail: string) => {
		transientTriggers.current.set(id, {
			triggeredAt: Date.now(),
			detail,
		});
	}, []);

	// Reads the live value, so scripted `input.value = ...` writes that fire no event
	// are still caught. Returns true when a new fill was recorded.
	const checkTrapField = useCallback(() => {
		const value = trapFieldRef.current?.value ?? "";
		if (value === lastTrapFieldValue.current) return false;
		lastTrapFieldValue.current = value;
		if (!value) return false;
		markTransient(
			"honeypot-field-filled",
			`hidden form field filled with ${value.length} chars`,
		);
		return true;
	}, [markTransient]);

	const computeSignals = useCallback((): AgentSignal[] => {
		if (typeof window === "undefined" || typeof navigator === "undefined") {
			return [];
		}

		checkTrapField();

		const now = Date.now();
		const nav = navigator as Navigator & {
			webdriver?: boolean;
			pdfViewerEnabled?: boolean;
			languages?: readonly string[];
			userAgentData?: {
				brands?: { brand: string; version: string }[];
				mobile?: boolean;
			};
		};

		const isChromium = detectChromium(nav);
		const isFinePointer = window.matchMedia("(pointer: fine)").matches;
		const isMobile =
			nav.userAgentData?.mobile === true ||
			/Android|iPhone|iPad|iPod/i.test(nav.userAgent);

		const resolveTransient = (
			id: string,
			label: string,
			category: AgentSignal["category"],
			weight: number,
			fallbackDetail = "no anomalies observed",
		): AgentSignal => {
			const record = transientTriggers.current.get(id);
			if (!record) {
				return {
					id,
					label,
					category,
					weight,
					effectiveWeight: 0,
					active: false,
					detail: fallbackDetail,
				};
			}
			const elapsed = Math.max(0, now - record.triggeredAt);
			const decay = 0.5 ** (elapsed / decayHalfLifeMs);
			const active = decay >= DECAY_FLOOR;
			const effectiveWeight = active ? Number((weight * decay).toFixed(3)) : 0;
			return {
				id,
				label,
				category,
				weight,
				effectiveWeight,
				active,
				lastTriggeredAt: record.triggeredAt,
				detail: active
					? `${record.detail} (${Math.round(elapsed / 1000)}s ago)`
					: `decayed: ${record.detail}`,
			};
		};

		const result: AgentSignal[] = [];

		// 1. navigator.webdriver
		const webdriverActive = nav.webdriver === true;
		result.push({
			id: "webdriver-flag",
			label: "navigator.webdriver is true",
			category: "automation",
			weight: 0.45,
			effectiveWeight: webdriverActive ? 0.45 : 0,
			active: webdriverActive,
			detail: String(Boolean(nav.webdriver)),
		});

		// 2. Automation globals (Playwright, ChromeDriver cdc_*, Puppeteer/Phantom)
		const foundGlobal = detectAutomationGlobal();
		result.push({
			id: "automation-globals",
			label: "Automation runtime globals detected",
			category: "automation",
			weight: 0.5,
			effectiveWeight: foundGlobal ? 0.5 : 0,
			active: foundGlobal !== null,
			detail: foundGlobal ?? "none",
		});

		// 3. Hollow window.chrome — gated on Chromium to avoid Safari/Firefox false positives
		const chromeObj = (
			window as unknown as { chrome?: Record<string, unknown> }
		).chrome;
		const hollowChrome =
			isChromium && (!chromeObj || Object.keys(chromeObj).length === 0);
		result.push({
			id: "hollow-window-chrome",
			label: "window.chrome missing or hollow on Chromium",
			category: "automation",
			weight: 0.15,
			effectiveWeight: hollowChrome ? 0.15 : 0,
			active: hollowChrome,
			detail: !isChromium
				? "non-Chromium browser (skipped)"
				: chromeObj
					? `${Object.keys(chromeObj).length} keys`
					: "undefined",
		});

		// 4. Empty plugins — gated on desktop Chromium where built-in PDF viewer plugins exist
		const pluginCount = nav.plugins ? nav.plugins.length : 0;
		const zeroPluginsSuspicious =
			isChromium &&
			!isMobile &&
			pluginCount === 0 &&
			nav.pdfViewerEnabled === false;
		result.push({
			id: "zero-plugins",
			label: "Desktop Chromium reports zero plugins & no PDF viewer",
			category: "automation",
			weight: 0.08,
			effectiveWeight: zeroPluginsSuspicious ? 0.08 : 0,
			active: zeroPluginsSuspicious,
			detail:
				!isChromium || isMobile
					? `skipped (${isMobile ? "mobile" : "non-Chromium"})`
					: `plugins: ${pluginCount}, pdfViewer: ${String(nav.pdfViewerEnabled)}`,
		});

		// 4b. Headless GPU — WebGL exposes a software rasterizer (SwiftShader/llvmpipe/Mesa).
		//     Passive: fires on load without any interaction, catching scrape-and-leave bots.
		const headlessRenderer = detectHeadlessRenderer();
		result.push({
			id: "headless-gpu",
			label: "WebGL reports a software/headless renderer",
			category: "automation",
			weight: 0.4,
			effectiveWeight: headlessRenderer ? 0.4 : 0,
			active: headlessRenderer !== null,
			detail: headlessRenderer ?? getWebglRenderer() ?? "unavailable",
		});

		// 4c. Headless / automation User-Agent substring (HeadlessChrome, Electron, PhantomJS)
		const headlessUa = /HeadlessChrome|PhantomJS|SlimerJS|Electron/i.exec(
			nav.userAgent,
		);
		result.push({
			id: "headless-ua",
			label: "User-Agent advertises a headless/automation runtime",
			category: "automation",
			weight: 0.5,
			effectiveWeight: headlessUa ? 0.5 : 0,
			active: headlessUa !== null,
			detail: headlessUa ? headlessUa[0] : "none",
		});

		// 4d. Empty navigator.languages — headless Chrome defaults to an empty list.
		//     Gated on Chromium desktop to avoid flagging privacy-hardened browsers.
		const languages = nav.languages;
		const emptyLanguages =
			isChromium &&
			!isMobile &&
			Array.isArray(languages) &&
			languages.length === 0;
		result.push({
			id: "empty-languages",
			label: "Desktop Chromium reports empty navigator.languages",
			category: "automation",
			weight: 0.2,
			effectiveWeight: emptyLanguages ? 0.2 : 0,
			active: emptyLanguages,
			detail:
				!isChromium || isMobile
					? `skipped (${isMobile ? "mobile" : "non-Chromium"})`
					: `languages: [${(languages ?? []).join(", ")}]`,
		});

		// 5. Known vendor DOM / ShadowRoot control markers
		const markerDetail = domMarkerSeen.current;
		result.push({
			id: "known-agent-dom-marker",
			label: "Known agent control UI or ShadowRoot detected",
			category: "dom",
			weight: 0.55,
			effectiveWeight: markerDetail ? 0.55 : 0,
			active: markerDetail !== null,
			detail: markerDetail ?? "none",
		});

		// 6. Set-of-Marks (SoM) overlays or batch data-* attribute annotations
		const annotationDetail = domAnnotationSeen.current;
		result.push({
			id: "agent-dom-annotation",
			label: "Set-of-Marks overlay or agent DOM attributes injected",
			category: "dom",
			weight: 0.45,
			effectiveWeight: annotationDetail ? 0.45 : 0,
			active: annotationDetail !== null,
			detail: annotationDetail ?? "none",
		});

		// 7. Untrusted DOM events (element.click() / dispatchEvent)
		result.push(
			resolveTransient(
				"untrusted-input-event",
				"Untrusted synthetic event (event.isTrusted === false)",
				"behavioral",
				0.6,
				"all observed events trusted",
			),
		);

		// 8. Teleporting cursor clicks (CDP Input.dispatchMouseEvent without approach path)
		result.push(
			resolveTransient(
				"teleporting-click",
				"Pointer clicked target without approach trajectory",
				"behavioral",
				0.35,
				isFinePointer
					? "normal pointer approach"
					: "coarse pointer / touch device (skipped)",
			),
		);

		// 9. Bounding-box geometric center-hit precision
		result.push(
			resolveTransient(
				"dead-center-click-bias",
				"Repeated clicks land on exact element bounding-box center",
				"behavioral",
				0.28,
				centerOffsets.current.length > 0
					? `mean center offset: ${mean(centerOffsets.current).toFixed(1)}px (${centerOffsets.current.length} samples)`
					: "awaiting interactive clicks",
			),
		);

		// 10. Interaction while tab/window is unfocused or hidden
		result.push(
			resolveTransient(
				"unfocused-interaction",
				"Page driven while tab is hidden or window unfocused",
				"behavioral",
				0.35,
				"inputs occurred while focused",
			),
		);

		// 11. Keystrokeless multi-char text injection
		result.push(
			resolveTransient(
				"keystrokeless-input",
				"Text inserted without keystrokes, paste, or IME composition",
				"behavioral",
				0.3,
				"normal typing / clipboard cadence",
			),
		);

		// 12. Collinear pointer strokes
		result.push(
			resolveTransient(
				"low-mouse-jitter",
				"Repeated long pointer strokes are mechanically straight",
				"behavioral",
				0.2,
				`collinear stroke streak: ${linearStrokeCount.current}`,
			),
		);

		// 13. Mechanically regular click cadence
		result.push(
			resolveTransient(
				"regular-click-timing",
				"Click intervals have unnaturally low variance",
				"behavioral",
				0.18,
				clickTimestamps.current.length >= 5
					? "human interval variance"
					: `samples: ${clickTimestamps.current.length}/5`,
			),
		);

		// 14. Off-screen decoy link
		result.push(
			resolveTransient(
				"decoy-link-clicked",
				"Hidden decoy link activated",
				"trap",
				0.65,
				"untouched",
			),
		);

		// 15. Off-screen honeypot form field
		result.push(
			resolveTransient(
				"honeypot-field-filled",
				"Hidden honeypot form field filled",
				"trap",
				0.65,
				"untouched",
			),
		);

		return result;
	}, [decayHalfLifeMs, checkTrapField]);

	const refreshNow = useCallback(() => {
		const nextSignals = computeSignals();
		const nextScore = computeNoisyOrScore(nextSignals);
		const nextPeak = Math.max(peakScoreRef.current, nextScore);
		peakScoreRef.current = nextPeak;
		const updatedIso = new Date().toISOString();

		setSignals(nextSignals);
		setScore(nextScore);
		setPeakScore(nextPeak);
		setLastUpdated(updatedIso);

		if (onTelemetryRef.current) {
			onTelemetryRef.current({
				signals: nextSignals,
				score: nextScore,
				peakScore: nextPeak,
				verdict: deriveVerdict(nextScore, nextPeak),
				lastUpdated: updatedIso,
			});
		}
	}, [computeSignals]);

	const reset = useCallback(() => {
		pointerSamples.current = [];
		linearStrokeCount.current = 0;
		lastPointerPos.current = null;
		movesSinceLastClick.current = 0;
		teleportStreak.current = 0;
		clickTimestamps.current = [];
		centerOffsets.current = [];
		unfocusedStreak.current = 0;
		domMarkerSeen.current = null;
		domAnnotationSeen.current = null;
		transientTriggers.current.clear();
		if (trapFieldRef.current) trapFieldRef.current.value = "";
		lastTrapFieldValue.current = "";
		peakScoreRef.current = 0;
		refreshNow();
	}, [refreshNow]);

	// --- DOM & ShadowRoot observer (runs immediately on mount + on mutations) ---
	useEffect(() => {
		const scanDomForAgents = () => {
			// 1. Check known selectors in light DOM and top-level open ShadowRoots
			for (const marker of KNOWN_AGENT_DOM_MARKERS) {
				if (queryLightOrOpenShadow(marker.selector)) {
					domMarkerSeen.current = `${marker.vendor} (${marker.selector})`;
					break;
				}
			}

			// 2. Check foreign ShadowRoot hosts injected outside #app
			if (!domMarkerSeen.current) {
				const foreignShadow = detectForeignShadowHost();
				if (foreignShadow) {
					domMarkerSeen.current = foreignShadow;
				}
			}

			// 3. Check agent attribute annotations or Set-of-Marks (SoM) overlay bursts
			if (!domAnnotationSeen.current) {
				const annotation = detectAgentDomAnnotations();
				if (annotation) {
					domAnnotationSeen.current = annotation;
				}
			}
		};

		scanDomForAgents();

		const observer = new MutationObserver((mutations) => {
			// Fast-path check on mutated attribute names first
			for (const m of mutations) {
				if (m.type === "attributes" && m.attributeName) {
					const attr = m.attributeName.toLowerCase();
					if (
						KNOWN_AGENT_ATTRIBUTE_PREFIXES.some((prefix) =>
							attr.startsWith(prefix),
						)
					) {
						domAnnotationSeen.current = `attribute stamped: ${attr}`;
					}
				}
			}
			scanDomForAgents();
		});

		observer.observe(document.documentElement, {
			childList: true,
			subtree: true,
			attributes: true,
		});

		return () => observer.disconnect();
	}, []);

	// --- Behavioral & interaction-physics listeners ---
	useEffect(() => {
		const evaluateStrokeIfReady = (samples: PointerSample[]) => {
			if (samples.length < 10) return;
			const first = samples[0];
			const last = samples[samples.length - 1];
			if (last.t - lastStrokeEvaluatedAt.current < 180) return;

			let pathLength = 0;
			for (let i = 1; i < samples.length; i++) {
				pathLength += Math.hypot(
					samples[i].x - samples[i - 1].x,
					samples[i].y - samples[i - 1].y,
				);
			}
			// Only judge substantial continuous strokes (>= 140px) so short flicks don't false-positive
			if (pathLength < 140) return;

			const directDistance = Math.hypot(last.x - first.x, last.y - first.y);
			// Ignore intentional back-and-forth loops where start & end converge
			if (directDistance < 80) return;

			const straightness = directDistance / pathLength;
			lastStrokeEvaluatedAt.current = last.t;

			if (straightness > 0.992) {
				linearStrokeCount.current += 1;
				if (linearStrokeCount.current >= 2) {
					markTransient(
						"low-mouse-jitter",
						`straightness ${straightness.toFixed(4)} across ${linearStrokeCount.current} strokes`,
					);
				}
			} else if (straightness < 0.96) {
				linearStrokeCount.current = Math.max(0, linearStrokeCount.current - 1);
			}
		};

		const onPointerMove = (e: PointerEvent) => {
			if (
				e.pointerType &&
				e.pointerType !== "mouse" &&
				e.pointerType !== "pen"
			) {
				return;
			}
			const now = performance.now();
			const prev =
				pointerSamples.current[pointerSamples.current.length - 1] ?? null;

			// Start a fresh stroke segment after a pause > 140ms
			if (prev && now - prev.t > 140) {
				evaluateStrokeIfReady(pointerSamples.current);
				pointerSamples.current = [];
			}

			pointerSamples.current.push({ x: e.clientX, y: e.clientY, t: now });
			if (pointerSamples.current.length > MAX_POINTER_SAMPLES) {
				evaluateStrokeIfReady(pointerSamples.current);
				pointerSamples.current.shift();
			}

			lastPointerPos.current = { x: e.clientX, y: e.clientY };
			movesSinceLastClick.current += 1;
		};

		const checkUnfocused = (eventType: string) => {
			if (document.visibilityState === "hidden") {
				markTransient(
					"unfocused-interaction",
					`${eventType} while document.visibilityState === "hidden"`,
				);
				return;
			}
			if (!document.hasFocus()) {
				unfocusedStreak.current += 1;
				// Require >= 2 unfocused interactions so clicking into an inactive window on macOS isn't flagged
				if (unfocusedStreak.current >= 2) {
					markTransient(
						"unfocused-interaction",
						`${unfocusedStreak.current} ${eventType} events while !document.hasFocus()`,
					);
				}
			} else {
				unfocusedStreak.current = 0;
			}
		};

		const onClick = (e: MouseEvent) => {
			if (!e.isTrusted) {
				markTransient(
					"untrusted-input-event",
					`untrusted click on <${(e.target as Element | null)?.tagName?.toLowerCase() ?? "unknown"}>`,
				);
			}

			checkUnfocused("click");

			// Traps refresh immediately so telemetry is sent before a bot can leave
			if (trapLinkRef.current?.contains(e.target as Node)) {
				markTransient("decoy-link-clicked", "clicked hidden decoy link");
				refreshNow();
			}

			const now = performance.now();
			clickTimestamps.current.push(now);
			if (clickTimestamps.current.length > MAX_CLICK_TIMESTAMPS) {
				clickTimestamps.current.shift();
			}

			const cv = computeClickRegularity(clickTimestamps.current);
			if (cv !== null && cv < 0.06) {
				markTransient(
					"regular-click-timing",
					`click interval CV ${cv.toFixed(3)} over ${clickTimestamps.current.length} clicks`,
				);
			}

			// Keyboard activation (Enter/Space) fires click with detail === 0 — never penalize keyboard a11y!
			if (e.detail === 0) return;

			const isFinePointer = window.matchMedia("(pointer: fine)").matches;
			if (isFinePointer) {
				const prevPos = lastPointerPos.current;
				const jumpDist = prevPos
					? Math.hypot(e.clientX - prevPos.x, e.clientY - prevPos.y)
					: Number.POSITIVE_INFINITY;

				// Physically impossible on a mouse/trackpad to jump > 35px with zero pointermove events
				if (movesSinceLastClick.current === 0 && jumpDist > 35) {
					teleportStreak.current += 1;
					if (prevPos !== null || teleportStreak.current >= 1) {
						markTransient(
							"teleporting-click",
							prevPos
								? `jumped ${Math.round(jumpDist)}px with 0 pointermove events`
								: `clicked (${Math.round(e.clientX)}, ${Math.round(e.clientY)}) with 0 prior pointermoves`,
						);
					}
				} else {
					teleportStreak.current = 0;
				}

				lastPointerPos.current = { x: e.clientX, y: e.clientY };
				movesSinceLastClick.current = 0;
			}

			// Bounding-box center-hit analysis on interactive targets
			const targetEl = (e.target as Element | null)?.closest?.(
				'button, a, input, select, textarea, [role="button"]',
			);
			if (targetEl) {
				const rect = targetEl.getBoundingClientRect();
				if (rect.width >= 36 && rect.height >= 20) {
					const centerX = rect.left + rect.width / 2;
					const centerY = rect.top + rect.height / 2;
					const offset = Math.hypot(e.clientX - centerX, e.clientY - centerY);
					centerOffsets.current.push(offset);
					if (centerOffsets.current.length > MAX_CENTER_OFFSETS) {
						centerOffsets.current.shift();
					}
					if (centerOffsets.current.length >= 3) {
						const avgOffset = mean(centerOffsets.current);
						if (avgOffset <= 1.5) {
							markTransient(
								"dead-center-click-bias",
								`avg offset ${avgOffset.toFixed(2)}px from exact center (${centerOffsets.current.length} clicks)`,
							);
						}
					}
				}
			}
		};

		const onKeyDown = (e: KeyboardEvent) => {
			if (!e.isTrusted) {
				markTransient("untrusted-input-event", "untrusted keydown event");
			}
			lastKeydownAt.current = performance.now();
			checkUnfocused("keydown");
		};

		const onPasteOrIme = () => {
			lastClipboardOrImeAt.current = performance.now();
		};

		const onInput = (e: Event) => {
			if (e.target === trapFieldRef.current && checkTrapField()) {
				refreshNow();
			}

			if (!e.isTrusted) {
				markTransient("untrusted-input-event", "untrusted input event");
				return;
			}
			checkUnfocused("input");

			const target = e.target as HTMLInputElement | HTMLTextAreaElement | null;
			if (!target) return;
			const tag = target.tagName;
			if (tag !== "INPUT" && tag !== "TEXTAREA") return;
			if (
				tag === "INPUT" &&
				/^(checkbox|radio|range|color|file|date|time|month|week)$/i.test(
					target.type,
				)
			) {
				return;
			}

			const inputEvt = e as InputEvent;
			// Only inspect plain insertText (excludes browser autofill insertReplacementText, paste, drop, historyUndo)
			if (
				inputEvt.inputType === "insertText" &&
				inputEvt.data &&
				inputEvt.data.length >= 4
			) {
				const now = performance.now();
				const sinceKey = now - lastKeydownAt.current;
				const sinceClipboard = now - lastClipboardOrImeAt.current;
				if (sinceKey > 250 && sinceClipboard > 250) {
					markTransient(
						"keystrokeless-input",
						`inserted ${inputEvt.data.length} chars via insertText with 0 keystrokes`,
					);
				}
			}
		};

		window.addEventListener("pointermove", onPointerMove, { passive: true });
		window.addEventListener("click", onClick, { capture: true, passive: true });
		window.addEventListener("keydown", onKeyDown, {
			capture: true,
			passive: true,
		});
		window.addEventListener("paste", onPasteOrIme, {
			capture: true,
			passive: true,
		});
		window.addEventListener("drop", onPasteOrIme, {
			capture: true,
			passive: true,
		});
		window.addEventListener("compositionend", onPasteOrIme, {
			capture: true,
			passive: true,
		});
		window.addEventListener("input", onInput, { capture: true, passive: true });

		return () => {
			window.removeEventListener("pointermove", onPointerMove);
			window.removeEventListener("click", onClick, { capture: true });
			window.removeEventListener("keydown", onKeyDown, { capture: true });
			window.removeEventListener("paste", onPasteOrIme, { capture: true });
			window.removeEventListener("drop", onPasteOrIme, { capture: true });
			window.removeEventListener("compositionend", onPasteOrIme, {
				capture: true,
			});
			window.removeEventListener("input", onInput, { capture: true });
		};
	}, [markTransient, checkTrapField, refreshNow]);

	// --- Periodic recompute ---
	useEffect(() => {
		refreshNow();
		const id = window.setInterval(refreshNow, recomputeIntervalMs);
		return () => window.clearInterval(id);
	}, [refreshNow, recomputeIntervalMs]);

	const verdict = deriveVerdict(score, peakScore);

	return {
		signals,
		score,
		peakScore,
		verdict,
		lastUpdated,
		trapLinkRef,
		trapFieldRef,
		reset,
	};
}

/** Combine active signal weights via Noisy-OR: P = 1 - Π(1 - w_i) */
function computeNoisyOrScore(signals: AgentSignal[]): number {
	const active = signals.filter((s) => s.active && s.effectiveWeight > 0);
	if (active.length === 0) return 0;
	const probHuman = active.reduce(
		(acc, s) => acc * (1 - Math.min(0.95, s.effectiveWeight)),
		1,
	);
	return Math.round((1 - probHuman) * 100);
}

function deriveVerdict(score: number, peakScore: number): AgentVerdict {
	// Retain session awareness if an agent burst recently peaked high
	const blended = Math.max(score, Math.round(peakScore * 0.75));
	if (blended >= 55) return "likely-agent";
	if (blended >= 25) return "uncertain";
	return "human";
}

function detectChromium(nav: {
	userAgent: string;
	userAgentData?: { brands?: { brand: string }[] };
}): boolean {
	if (nav.userAgentData?.brands?.length) {
		return nav.userAgentData.brands.some((b) =>
			/Chrom(ium|e)|Edge|Opera|Brave/i.test(b.brand),
		);
	}
	return (
		/\b(Chrome|CriOS|Chromium|Edg)\b/i.test(nav.userAgent) &&
		!/\bFirefox\b/i.test(nav.userAgent)
	);
}

function detectAutomationGlobal(): string | null {
	const win = window as unknown as Record<string, unknown>;
	for (const key of KNOWN_AUTOMATION_GLOBALS) {
		if (key in win && win[key] !== undefined) {
			return `window.${key}`;
		}
	}
	// ChromeDriver injects cdc_* / $cdc_* properties on window or document
	for (const prop of Object.getOwnPropertyNames(window)) {
		if (/^\$?cdc_/i.test(prop)) return `window.${prop}`;
	}
	for (const prop of Object.getOwnPropertyNames(document)) {
		if (/^\$?cdc_/i.test(prop)) return `document.${prop}`;
	}
	return null;
}

// WebGL context creation is relatively expensive, so the unmasked renderer
// string is read once and memoized for the lifetime of the page.
let cachedWebglRenderer: string | null | undefined;

function getWebglRenderer(): string | null {
	if (cachedWebglRenderer !== undefined) return cachedWebglRenderer;
	if (typeof document === "undefined") {
		cachedWebglRenderer = null;
		return null;
	}
	try {
		const canvas = document.createElement("canvas");
		const gl = (canvas.getContext("webgl") ||
			canvas.getContext("experimental-webgl")) as WebGLRenderingContext | null;
		if (!gl) {
			cachedWebglRenderer = null;
			return null;
		}
		const ext = gl.getExtension("WEBGL_debug_renderer_info");
		cachedWebglRenderer = ext
			? (gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string)
			: (gl.getParameter(gl.RENDERER) as string);
	} catch {
		cachedWebglRenderer = null;
	}
	return cachedWebglRenderer ?? null;
}

/** Returns the renderer string when it names a software rasterizer used by headless browsers. */
function detectHeadlessRenderer(): string | null {
	const renderer = getWebglRenderer();
	if (!renderer) return null;
	return /swiftshader|llvmpipe|mesa offscreen|software|microsoft basic render/i.test(
		renderer,
	)
		? renderer
		: null;
}

function queryLightOrOpenShadow(selector: string): boolean {
	if (document.querySelector(selector)) return true;
	const topLevelNodes = document.body ? Array.from(document.body.children) : [];
	for (const el of topLevelNodes) {
		if (el.id === "app") continue;
		if (el.shadowRoot?.querySelector(selector)) return true;
	}
	return false;
}

function detectForeignShadowHost(): string | null {
	if (!document.body) return null;
	for (const el of Array.from(document.body.children)) {
		if (el.id === "app" || el.tagName === "SCRIPT" || el.tagName === "STYLE") {
			continue;
		}
		const tag = el.tagName.toLowerCase();
		// Ignore TanStack devtools or Vite error overlay during local development
		if (
			tag.includes("tanstack") ||
			tag.includes("vite-") ||
			el.id.includes("tanstack")
		) {
			continue;
		}
		if (el.shadowRoot) {
			return `open ShadowRoot on <${tag}${el.id ? `#${el.id}` : ""}>`;
		}
	}
	return null;
}

function detectAgentDomAnnotations(): string | null {
	// 1. Check interactive elements for stamped agent indexing attributes
	const interactive = document.querySelectorAll(
		"button, a, input, select, textarea",
	);
	const sampleLimit = Math.min(interactive.length, 60);
	for (let i = 0; i < sampleLimit; i++) {
		const attrs = interactive[i].attributes;
		for (let j = 0; j < attrs.length; j++) {
			const name = attrs[j].name.toLowerCase();
			if (
				KNOWN_AGENT_ATTRIBUTE_PREFIXES.some((prefix) => name.startsWith(prefix))
			) {
				return `element attribute "${name}"`;
			}
		}
	}

	// 2. Detect Set-of-Marks (SoM) high-z-index bounding-box overlay bursts
	if (!document.body) return null;
	let overlayBoxCount = 0;
	for (const el of Array.from(document.body.children)) {
		if (el.id === "app" || !(el instanceof HTMLElement)) continue;
		const style = window.getComputedStyle(el);
		const zIndex = Number.parseInt(style.zIndex || "0", 10);
		if (
			(style.position === "fixed" || style.position === "absolute") &&
			style.pointerEvents === "none" &&
			zIndex >= 999_999
		) {
			// Either many sibling boxes or a single container packed with >= 6 bounding-box children
			if (el.children.length >= 6) {
				return `SoM overlay container (<${el.tagName.toLowerCase()}> with ${el.children.length} boxes)`;
			}
			overlayBoxCount += 1;
		}
	}
	if (overlayBoxCount >= 6) {
		return `SoM overlay burst (${overlayBoxCount} high-z-index boxes)`;
	}

	return null;
}

/** Coefficient of variation of click intervals; lower = more mechanically regular. */
function computeClickRegularity(timestamps: number[]): number | null {
	if (timestamps.length < 5) return null;
	const intervals = timestamps.slice(1).map((t, i) => t - timestamps[i]);
	const avg = mean(intervals);
	// Ignore rapid human double/triple click bursts
	if (avg < 120) return null;
	const variance =
		intervals.reduce((acc, dt) => acc + (dt - avg) ** 2, 0) / intervals.length;
	return Math.sqrt(variance) / avg;
}

function mean(values: number[]): number {
	if (values.length === 0) return 0;
	return values.reduce((a, b) => a + b, 0) / values.length;
}
