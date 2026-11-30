import { useCallback, useEffect, useState } from "react";
import type {
	FingerprintAnomaly,
	WebFingerprintComponents,
	WebFingerprintOptions,
	WebFingerprintResult,
} from "./types";

const PROBE_FONTS: {
	name: string;
	os?: "macOS" | "Windows" | "Linux";
}[] = [
	{ name: "Helvetica Neue", os: "macOS" },
	{ name: "Menlo", os: "macOS" },
	{ name: "Apple Color Emoji", os: "macOS" },
	{ name: "Geneva", os: "macOS" },
	{ name: "Segoe UI", os: "Windows" },
	{ name: "Consolas", os: "Windows" },
	{ name: "Calibri", os: "Windows" },
	{ name: "Cambria", os: "Windows" },
	{ name: "DejaVu Sans", os: "Linux" },
	{ name: "Liberation Sans", os: "Linux" },
	{ name: "Ubuntu", os: "Linux" },
	{ name: "Nimbus Roman", os: "Linux" },
	{ name: "Arial" },
	{ name: "Georgia" },
	{ name: "Courier New" },
];

/**
 * Client-side browser & hardware fingerprinting hook (`useWebFingerprint`).
 *
 * Collects stable entropy across 8 subsystems (Canvas 2D, WebGL hardware &
 * shader precision, OfflineAudioContext DSP, Navigator & High-Entropy Client
 * Hints, Display/Gamut media queries, Intl/Timezone, System Font metrics, and
 * JS Math engine floating-point behavior), hashes them into a deterministic
 * SHA-256 `fingerprintId`, and checks for cross-layer spoofing / headless VM
 * anomalies (e.g. canvas noise injection, OS vs. font/GPU mismatches).
 */
export function useWebFingerprint(
	options: WebFingerprintOptions = {},
): WebFingerprintResult {
	const { autoCollect = true } = options;

	const [loading, setLoading] = useState<boolean>(autoCollect);
	const [fingerprintId, setFingerprintId] = useState<string | null>(null);
	const [shortId, setShortId] = useState<string | null>(null);
	const [spoofRiskScore, setSpoofRiskScore] = useState<number>(0);
	const [components, setComponents] = useState<WebFingerprintComponents | null>(
		null,
	);
	const [anomalies, setAnomalies] = useState<FingerprintAnomaly[]>([]);
	const [collectedAt, setCollectedAt] = useState<string | null>(null);

	const refresh = useCallback(async () => {
		if (typeof window === "undefined" || typeof document === "undefined") {
			return;
		}
		setLoading(true);
		try {
			const [canvas, webgl, audio, navProfile, display, locale, fonts, math] =
				await Promise.all([
					collectCanvasFingerprint(),
					collectWebglFingerprint(),
					collectAudioFingerprint(),
					collectNavigatorFingerprint(),
					Promise.resolve(collectDisplayFingerprint()),
					Promise.resolve(collectLocaleFingerprint()),
					Promise.resolve(collectFontFingerprint()),
					collectMathFingerprint(),
				]);

			const nextComponents: WebFingerprintComponents = {
				canvas,
				webgl,
				audio,
				navigator: navProfile,
				display,
				locale,
				fonts,
				math,
			};

			// Compute master SHA-256 digest over stable device/browser entropy.
			// Display properties are left out: zoom and monitor changes alter them.
			const canonicalPayload = JSON.stringify({
				canvas: canvas.hash,
				webgl: webgl.hash,
				audio: audio.hash,
				ua: navProfile.userAgent,
				platform: navProfile.platform,
				cores: navProfile.hardwareConcurrency,
				memory: navProfile.deviceMemory,
				touch: navProfile.maxTouchPoints,
				arch: navProfile.architecture,
				bitness: navProfile.bitness,
				engine: navProfile.jsEngine,
				tz: locale.timezone,
				langs: locale.languages,
				fonts: fonts.hash,
				math: math.hash,
			});

			const fullHash = await sha256Hex(canonicalPayload);
			const nextAnomalies = evaluateFingerprintAnomalies(nextComponents);
			const nextRiskScore = computeAnomalyRiskScore(nextAnomalies);

			// A timed-out probe would yield a different ID for the same device
			const stable = audio.hash !== "timeout";
			setFingerprintId(stable ? fullHash : null);
			setShortId(stable ? `fp_${fullHash.slice(0, 12)}` : null);
			setComponents(nextComponents);
			setAnomalies(nextAnomalies);
			setSpoofRiskScore(nextRiskScore);
			setCollectedAt(new Date().toISOString());
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (autoCollect) {
			void refresh();
		}
	}, [autoCollect, refresh]);

	return {
		loading,
		fingerprintId,
		shortId,
		spoofRiskScore,
		components,
		anomalies,
		collectedAt,
		refresh,
	};
}

function renderTestCanvas(): string | null {
	try {
		const canvas = document.createElement("canvas");
		canvas.width = 240;
		canvas.height = 60;
		const ctx = canvas.getContext("2d");
		if (!ctx) return null;

		// Winding rule + gradient + blending + sub-pixel typography + emoji
		ctx.textBaseline = "alphabetic";
		ctx.fillStyle = "#f60";
		ctx.fillRect(100, 4, 62, 20);

		const grad = ctx.createLinearGradient(0, 0, 220, 0);
		grad.addColorStop(0, "#1a73e8");
		grad.addColorStop(0.5, "#0f9d58");
		grad.addColorStop(1, "#ea4335");

		ctx.fillStyle = grad;
		ctx.font = "15px 'Arial', sans-serif";
		ctx.fillText("Cwm fjordbank glyphs vext quiz, 😃", 4, 18);

		ctx.globalCompositeOperation = "multiply";
		ctx.fillStyle = "rgba(255, 0, 255, 0.7)";
		ctx.beginPath();
		ctx.arc(50, 38, 16, 0, Math.PI * 2, true);
		ctx.closePath();
		ctx.fill();

		ctx.fillStyle = "rgba(0, 255, 255, 0.7)";
		ctx.beginPath();
		ctx.arc(68, 38, 16, 0, Math.PI * 2, true);
		ctx.closePath();
		ctx.fill();

		ctx.beginPath();
		ctx.arc(59, 44, 18, 0, Math.PI * 2, true);
		ctx.arc(59, 44, 9, 0, Math.PI * 2, true);
		ctx.fill("evenodd");

		return canvas.toDataURL();
	} catch {
		return null;
	}
}

async function collectCanvasFingerprint(): Promise<
	WebFingerprintComponents["canvas"]
> {
	const firstRead = renderTestCanvas();
	const secondRead = renderTestCanvas();

	if (!firstRead) {
		return { hash: "unavailable", stableAcrossReads: true };
	}

	// Anti-detect browsers and canvas poisoners inject random per-call noise
	const stableAcrossReads = firstRead === secondRead;
	const hash = (await sha256Hex(firstRead)).slice(0, 16);
	return { hash, stableAcrossReads };
}

async function collectWebglFingerprint(): Promise<
	WebFingerprintComponents["webgl"]
> {
	try {
		const canvas = document.createElement("canvas");
		const gl =
			canvas.getContext("webgl2") ??
			canvas.getContext("webgl") ??
			(canvas.getContext("experimental-webgl") as WebGLRenderingContext | null);

		if (!gl) {
			return {
				hash: "unavailable",
				vendor: "unavailable",
				renderer: "unavailable",
				version: "unavailable",
				shadingLanguageVersion: "unavailable",
				maxTextureSize: 0,
				extensionsCount: 0,
			};
		}

		const debugExt = gl.getExtension("WEBGL_debug_renderer_info");
		const vendor = String(
			(debugExt
				? gl.getParameter(debugExt.UNMASKED_VENDOR_WEBGL)
				: gl.getParameter(gl.VENDOR)) ?? "unknown",
		);
		const renderer = String(
			(debugExt
				? gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL)
				: gl.getParameter(gl.RENDERER)) ?? "unknown",
		);
		const version = String(gl.getParameter(gl.VERSION) ?? "unknown");
		const shadingLanguageVersion = String(
			gl.getParameter(gl.SHADING_LANGUAGE_VERSION) ?? "unknown",
		);
		const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) ?? 0);
		const extensions = gl.getSupportedExtensions() ?? [];

		const highpFloat = gl.getShaderPrecisionFormat(
			gl.FRAGMENT_SHADER,
			gl.HIGH_FLOAT,
		);
		const precisionSig = highpFloat
			? `${highpFloat.precision}:${highpFloat.rangeMin}:${highpFloat.rangeMax}`
			: "none";

		// Promptly release the WebGL context so repeated calls don't exhaust browser context limits
		gl.getExtension("WEBGL_lose_context")?.loseContext();

		const raw = JSON.stringify({
			vendor,
			renderer,
			version,
			shadingLanguageVersion,
			maxTextureSize,
			precisionSig,
			extensions: [...extensions].sort(),
		});
		const hash = (await sha256Hex(raw)).slice(0, 16);

		return {
			hash,
			vendor,
			renderer,
			version,
			shadingLanguageVersion,
			maxTextureSize,
			extensionsCount: extensions.length,
		};
	} catch {
		return {
			hash: "error",
			vendor: "error",
			renderer: "error",
			version: "error",
			shadingLanguageVersion: "error",
			maxTextureSize: 0,
			extensionsCount: 0,
		};
	}
}

async function collectAudioFingerprint(): Promise<
	WebFingerprintComponents["audio"]
> {
	try {
		const OfflineCtx =
			window.OfflineAudioContext ??
			(
				window as unknown as {
					webkitOfflineAudioContext?: typeof OfflineAudioContext;
				}
			).webkitOfflineAudioContext;

		if (!OfflineCtx) {
			return { hash: "unavailable", sampleHash: null };
		}

		const context = new OfflineCtx(1, 5000, 44100);
		const oscillator = context.createOscillator();
		oscillator.type = "triangle";
		oscillator.frequency.setValueAtTime(10000, context.currentTime);

		const compressor = context.createDynamicsCompressor();
		compressor.threshold.setValueAtTime(-50, context.currentTime);
		compressor.knee.setValueAtTime(40, context.currentTime);
		compressor.ratio.setValueAtTime(12, context.currentTime);
		compressor.attack.setValueAtTime(0, context.currentTime);
		compressor.release.setValueAtTime(0.25, context.currentTime);

		oscillator.connect(compressor);
		compressor.connect(context.destination);
		oscillator.start(0);

		const renderedBuffer = await Promise.race([
			context.startRendering(),
			new Promise<null>((resolve) =>
				window.setTimeout(() => resolve(null), 5_000),
			),
		]);

		if (!renderedBuffer) {
			return { hash: "timeout", sampleHash: null };
		}

		const samples = renderedBuffer.getChannelData(0);
		let sum = 0;
		const sliceParts: string[] = [];
		for (let i = 4500; i < 5000; i++) {
			const val = Math.abs(samples[i]);
			sum += val;
			if (i % 25 === 0) {
				sliceParts.push(val.toFixed(7));
			}
		}

		const sampleHash = Number(sum.toFixed(6));
		const hash = (
			await sha256Hex(`${sampleHash}|${sliceParts.join(",")}`)
		).slice(0, 16);

		return { hash, sampleHash };
	} catch {
		return { hash: "unavailable", sampleHash: null };
	}
}

async function collectNavigatorFingerprint(): Promise<
	WebFingerprintComponents["navigator"]
> {
	const nav = navigator as Navigator & {
		deviceMemory?: number;
		pdfViewerEnabled?: boolean;
		userAgentData?: {
			getHighEntropyValues?: (
				hints: string[],
			) => Promise<Record<string, string | undefined>>;
		};
	};

	let architecture: string | undefined;
	let bitness: string | undefined;
	let platformVersion: string | undefined;

	if (nav.userAgentData?.getHighEntropyValues) {
		try {
			const hints = await nav.userAgentData.getHighEntropyValues([
				"architecture",
				"bitness",
				"platformVersion",
			]);
			architecture = hints.architecture;
			bitness = hints.bitness;
			platformVersion = hints.platformVersion;
		} catch {
			// Permission denied or unsupported hint
		}
	}

	return {
		userAgent: nav.userAgent,
		platform: nav.platform || "unknown",
		hardwareConcurrency: nav.hardwareConcurrency || 0,
		deviceMemory: nav.deviceMemory ?? null,
		maxTouchPoints: nav.maxTouchPoints ?? 0,
		pdfViewerEnabled: Boolean(nav.pdfViewerEnabled),
		cookieEnabled: Boolean(nav.cookieEnabled),
		architecture,
		bitness,
		platformVersion,
		jsEngine: detectJsEngine(),
	};
}

function detectJsEngine(): WebFingerprintComponents["navigator"]["jsEngine"] {
	const win = window as unknown as Record<string, unknown>;
	if ("chrome" in win || "opr" in win) {
		return "V8";
	}
	if ("InstallTrigger" in win || "mozInnerScreenX" in win) {
		return "SpiderMonkey";
	}
	if ("webkitConvertPointFromPageToNode" in win || "safari" in win) {
		return "JavaScriptCore";
	}
	// Fallback stack trace inspection
	try {
		throw new Error("probe");
	} catch (err) {
		const stack = (err as Error).stack ?? "";
		if (stack.includes("    at ")) return "V8";
		if (stack.includes("@")) {
			return /safari|applewebkit/i.test(navigator.userAgent) &&
				!/chrome|chromium/i.test(navigator.userAgent)
				? "JavaScriptCore"
				: "SpiderMonkey";
		}
	}
	return "unknown";
}

function collectDisplayFingerprint(): WebFingerprintComponents["display"] {
	const s = window.screen;
	const colorGamut: WebFingerprintComponents["display"]["colorGamut"] =
		window.matchMedia("(color-gamut: rec2020)").matches
			? "rec2020"
			: window.matchMedia("(color-gamut: p3)").matches
				? "p3"
				: window.matchMedia("(color-gamut: srgb)").matches
					? "srgb"
					: "unknown";

	const hdrSupported = window.matchMedia("(dynamic-range: high)").matches;
	const pointerType: WebFingerprintComponents["display"]["pointerType"] =
		window.matchMedia("(pointer: fine)").matches
			? "fine"
			: window.matchMedia("(pointer: coarse)").matches
				? "coarse"
				: "none";

	return {
		screenResolution: `${s.width}x${s.height}`,
		availResolution: `${s.availWidth}x${s.availHeight}`,
		outerWindow: `${window.outerWidth}x${window.outerHeight}`,
		colorDepth: s.colorDepth || 0,
		devicePixelRatio: Number((window.devicePixelRatio || 1).toFixed(2)),
		colorGamut,
		hdrSupported,
		pointerType,
	};
}

function collectLocaleFingerprint(): WebFingerprintComponents["locale"] {
	let timezone = "unknown";
	try {
		timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "unknown";
	} catch {
		// Fallback
	}
	return {
		timezone,
		utcOffsetMinutes: new Date().getTimezoneOffset(),
		languages: [...(navigator.languages ?? [navigator.language])],
	};
}

function collectFontFingerprint(): WebFingerprintComponents["fonts"] {
	if (!document.body) {
		return { hash: "unavailable", detected: [], inferredFontOs: "ambiguous" };
	}

	const baseFonts = ["monospace", "sans-serif", "serif"] as const;
	const container = document.createElement("div");
	container.setAttribute("aria-hidden", "true");
	container.style.cssText =
		"position:absolute;left:-99999px;top:-99999px;visibility:hidden;pointer-events:none;";

	const span = document.createElement("span");
	span.style.fontSize = "72px";
	span.style.fontStyle = "normal";
	span.style.fontWeight = "normal";
	span.style.letterSpacing = "normal";
	span.style.lineBreak = "auto";
	span.style.lineHeight = "normal";
	span.style.textTransform = "none";
	span.style.textAlign = "left";
	span.style.whiteSpace = "nowrap";
	span.textContent = "mmmmmmmmmmlliWW";
	container.appendChild(span);
	document.body.appendChild(container);

	const baseDimensions: Record<string, { w: number; h: number }> = {};
	for (const base of baseFonts) {
		span.style.fontFamily = base;
		baseDimensions[base] = {
			w: span.offsetWidth,
			h: span.offsetHeight,
		};
	}

	const detected: string[] = [];
	const osCounts = { macOS: 0, Windows: 0, Linux: 0 };

	for (const font of PROBE_FONTS) {
		let matched = false;
		for (const base of baseFonts) {
			span.style.fontFamily = `'${font.name}', ${base}`;
			if (
				span.offsetWidth !== baseDimensions[base].w ||
				span.offsetHeight !== baseDimensions[base].h
			) {
				matched = true;
				break;
			}
		}
		if (matched) {
			detected.push(font.name);
			if (font.os) {
				osCounts[font.os] += 1;
			}
		}
	}

	container.remove();

	let inferredFontOs: WebFingerprintComponents["fonts"]["inferredFontOs"] =
		"ambiguous";
	if (osCounts.macOS >= 2 && osCounts.Windows === 0 && osCounts.Linux === 0) {
		inferredFontOs = "macOS";
	} else if (osCounts.Windows >= 2 && osCounts.macOS === 0) {
		inferredFontOs = "Windows";
	} else if (
		osCounts.Linux >= 1 &&
		osCounts.macOS === 0 &&
		osCounts.Windows === 0
	) {
		inferredFontOs = "Linux";
	} else if (
		osCounts.macOS > osCounts.Windows &&
		osCounts.macOS > osCounts.Linux
	) {
		inferredFontOs = "macOS";
	} else if (
		osCounts.Windows > osCounts.macOS &&
		osCounts.Windows > osCounts.Linux
	) {
		inferredFontOs = "Windows";
	}

	const hash = simpleFnv1aHex(detected.join("|"));
	return {
		hash,
		detected,
		inferredFontOs,
	};
}

async function collectMathFingerprint(): Promise<
	WebFingerprintComponents["math"]
> {
	const values = [
		Math.acos(0.123456789012345),
		Math.asin(0.123456789012345),
		Math.atan(0.5),
		Math.atanh(0.5),
		Math.cbrt(100),
		Math.cos(21 * Math.LN2),
		Math.cosh(1),
		Math.expm1(1),
		Math.hypot(1, 2, 3),
		Math.log1p(10),
		Math.sin(-1e100),
		Math.sinh(1),
		Math.tan(-1e300),
	].map((v) => v.toString());

	const hash = (await sha256Hex(values.join("|"))).slice(0, 16);
	return { hash };
}

/**
 * Cross-layer consistency audit: detects contradictions between claimed
 * User-Agent/Platform and actual hardware, GPU, fonts, canvas, and viewport.
 */
function evaluateFingerprintAnomalies(
	c: WebFingerprintComponents,
): FingerprintAnomaly[] {
	const anomalies: FingerprintAnomaly[] = [];
	const ua = c.navigator.userAgent;

	// 1. Canvas anti-detect pixel noise injection
	if (!c.canvas.stableAcrossReads) {
		anomalies.push({
			id: "canvas-noise-poisoning",
			label:
				"Canvas output varies across identical renders (anti-detect noise)",
			severity: "high",
			detail: "Two identical 2D canvas draws returned different data URLs",
		});
	}

	// 2. Software / virtualized WebGL renderer
	if (
		/SwiftShader|llvmpipe|softpipe|Mesa OffScreen|Software Rasterizer|VirtualBox|VMware/i.test(
			c.webgl.renderer,
		)
	) {
		anomalies.push({
			id: "software-webgl-renderer",
			label: "WebGL reports a software or virtualized GPU rasterizer",
			severity: "high",
			detail: c.webgl.renderer,
		});
	}

	// 3. Claimed OS vs. WebGL GPU architecture contradiction
	const claimsMac = /Macintosh|Mac OS X/i.test(ua);
	const claimsWindows = /Windows NT/i.test(ua);
	if (claimsMac && /Direct3D|D3D11|llvmpipe|Mesa/i.test(c.webgl.renderer)) {
		anomalies.push({
			id: "os-gpu-mismatch",
			label:
				"User-Agent claims macOS, but WebGL renderer is non-Apple/Direct3D/Mesa",
			severity: "high",
			detail: `UA: macOS vs Renderer: ${c.webgl.renderer}`,
		});
	} else if (
		claimsWindows &&
		/Apple M[1-9]|Apple GPU/i.test(c.webgl.renderer)
	) {
		anomalies.push({
			id: "os-gpu-mismatch",
			label: "User-Agent claims Windows, but WebGL renderer is Apple Silicon",
			severity: "high",
			detail: `UA: Windows vs Renderer: ${c.webgl.renderer}`,
		});
	}

	// 4. Claimed OS vs. installed system font metrics contradiction (common in Linux Docker bots spoofing Mac/Win UA)
	if (
		claimsMac &&
		(c.fonts.inferredFontOs === "Linux" || c.fonts.inferredFontOs === "Windows")
	) {
		anomalies.push({
			id: "os-font-mismatch",
			label: "User-Agent claims macOS, but system fonts match Linux/Windows",
			severity: "medium",
			detail: `inferred font OS: ${c.fonts.inferredFontOs} (${c.fonts.detected.join(", ") || "none"})`,
		});
	} else if (
		claimsWindows &&
		(c.fonts.inferredFontOs === "Linux" || c.fonts.inferredFontOs === "macOS")
	) {
		anomalies.push({
			id: "os-font-mismatch",
			label: "User-Agent claims Windows, but system fonts match Linux/macOS",
			severity: "medium",
			detail: `inferred font OS: ${c.fonts.inferredFontOs} (${c.fonts.detected.join(", ") || "none"})`,
		});
	}

	// 5. Claimed browser family vs. underlying JS engine contradiction
	const claimsChromeOrEdge =
		/\b(Chrome|Chromium|Edg)\b/i.test(ua) && !/\bFirefox\b/i.test(ua);
	const claimsFirefox = /\bFirefox\b/i.test(ua);
	if (
		claimsChromeOrEdge &&
		c.navigator.jsEngine !== "V8" &&
		c.navigator.jsEngine !== "unknown"
	) {
		anomalies.push({
			id: "ua-engine-mismatch",
			label: "User-Agent claims Chromium, but runtime JS engine is not V8",
			severity: "high",
			detail: `detected JS engine: ${c.navigator.jsEngine}`,
		});
	} else if (
		claimsFirefox &&
		c.navigator.jsEngine !== "SpiderMonkey" &&
		c.navigator.jsEngine !== "unknown"
	) {
		anomalies.push({
			id: "ua-engine-mismatch",
			label:
				"User-Agent claims Firefox, but runtime JS engine is not SpiderMonkey",
			severity: "high",
			detail: `detected JS engine: ${c.navigator.jsEngine}`,
		});
	}

	// 6. Headless window geometry (0x0 outer dimensions)
	if (
		window.outerWidth === 0 ||
		window.outerHeight === 0 ||
		window.screen.width === 0 ||
		window.screen.height === 0
	) {
		anomalies.push({
			id: "headless-window-geometry",
			label: "Zero-sized window.outerWidth/outerHeight or screen dimensions",
			severity: "high",
			detail: `outer: ${c.display.outerWindow}, screen: ${c.display.screenResolution}`,
		});
	}

	// 7. Implausible VM / container CPU core count
	if (
		c.navigator.hardwareConcurrency > 0 &&
		c.navigator.hardwareConcurrency <= 1
	) {
		anomalies.push({
			id: "low-hardware-concurrency",
			label:
				"Single-core hardwareConcurrency (common in minimal container VMs)",
			severity: "low",
			detail: `hardwareConcurrency: ${c.navigator.hardwareConcurrency}`,
		});
	}

	return anomalies;
}

function computeAnomalyRiskScore(anomalies: FingerprintAnomaly[]): number {
	if (anomalies.length === 0) return 0;
	const weights: Record<FingerprintAnomaly["severity"], number> = {
		high: 0.45,
		medium: 0.28,
		low: 0.12,
	};
	const probConsistent = anomalies.reduce(
		(acc, a) => acc * (1 - weights[a.severity]),
		1,
	);
	return Math.round((1 - probConsistent) * 100);
}

async function sha256Hex(input: string): Promise<string> {
	if (typeof window !== "undefined" && window.crypto?.subtle) {
		const digest = await window.crypto.subtle.digest(
			"SHA-256",
			new TextEncoder().encode(input),
		);
		const bytes = new Uint8Array(digest);
		let hex = "";
		for (let i = 0; i < bytes.length; i++) {
			hex += bytes[i].toString(16).padStart(2, "0");
		}
		return hex;
	}
	return simpleFnv1aHex(input).padEnd(64, "0");
}

function simpleFnv1aHex(input: string): string {
	let h1 = 0x811c9dc5;
	let h2 = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		const ch = input.charCodeAt(i);
		h1 ^= ch;
		h1 = Math.imul(h1, 0x01000193);
		h2 ^= ch ^ (i & 0xff);
		h2 = Math.imul(h2, 0x01000193);
	}
	return (
		(h1 >>> 0).toString(16).padStart(8, "0") +
		(h2 >>> 0).toString(16).padStart(8, "0")
	);
}
