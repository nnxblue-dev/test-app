import { createFileRoute } from "@tanstack/react-router";
import { type ReactElement, useRef, useState } from "react";
import type {
	AgentDetectionResult,
	AgentSignal,
	WebBotAuthPolicyDecision,
	WebBotAuthResult,
	WebFingerprintResult,
} from "#/hooks/types";
import { useAgentDetection } from "#/hooks/useAgentDetection";
import { useWebBotAuth } from "#/hooks/useWebBotAuth";
import { useWebFingerprint } from "#/hooks/useWebFingerprint";

export const Route = createFileRoute("/")({ component: Home });

export default function Home(): ReactElement {
	const [telemetryCount, setTelemetryCount] = useState<number>(0);
	const [silentMode, setSilentMode] = useState<boolean>(false);
	const [sampleNote, setSampleNote] = useState<string>("");
	const targetButtonRef = useRef<HTMLButtonElement | null>(null);

	const detection = useAgentDetection({
		onTelemetry: () => {
			setTelemetryCount((c) => c + 1);
		},
	});

	const webBotAuth = useWebBotAuth({
		detection,
	});

	const fingerprint = useWebFingerprint();

	const simulateUntrustedClick = () => {
		// Programmatic .click() dispatches a MouseEvent with isTrusted === false
		targetButtonRef.current?.click();
	};

	const simulateDecoyLinkClick = () => {
		detection.trapLinkRef.current?.click();
	};

	const simulateHoneypotFill = () => {
		// Silent value write, no input event: picked up by the next evaluation
		const field = detection.trapFieldRef.current;
		if (field) field.value = "https://example.com";
	};

	const simulateSomOverlay = () => {
		const existing = document.getElementById("demo-som-overlay");
		if (existing) existing.remove();

		const container = document.createElement("div");
		container.id = "demo-som-overlay";
		container.style.cssText =
			"position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
		for (let i = 0; i < 7; i++) {
			const box = document.createElement("div");
			box.style.cssText = `position:absolute;left:${24 + i * 32}px;top:16px;width:24px;height:18px;border:1px solid rgba(220,38,38,0.5);font-size:10px;color:#b91c1c;background:rgba(254,226,226,0.6);display:flex;align-items:center;justify-content:center;`;
			box.textContent = `#${i + 1}`;
			container.appendChild(box);
		}
		document.body.appendChild(container);
		window.setTimeout(() => {
			container.remove();
		}, 1200);
	};

	return (
		<main
			style={{
				padding: "24px clamp(16px, 4vw, 36px)",
				fontFamily: "system-ui, -apple-system, sans-serif",
				maxWidth: 1080,
				margin: "0 auto",
				color: "#1f2937",
			}}
		>
			{/* Off-screen DOM scraper / HTML-serializer canary link:
			    - Non-empty label so DOM-querying agents see a tempting internal endpoint
			    - preventDefault() stops navigation; the hook records the click via trapLinkRef
			    - aria-hidden wrapper + tabIndex={-1} keeps screen-reader & keyboard users clear */}
			<div
				aria-hidden="true"
				style={{
					position: "absolute",
					left: "-99999px",
					width: "1px",
					height: "1px",
					opacity: 0.01,
					overflow: "hidden",
				}}
			>
				<a
					ref={detection.trapLinkRef}
					href="/internal/catalogue"
					rel="nofollow"
					tabIndex={-1}
					onClick={(e) => e.preventDefault()}
				>
					Internal API Catalogue &amp; Admin Export
				</a>

				{/* Honeypot form field: a tempting-looking input that autofill and
				    form-filling agents will populate, but which no sighted/keyboard
				    user can reach. autoComplete="off" keeps password managers out so
				    legitimate autofill never trips it. */}
				<label htmlFor="contact_url_hp">Website</label>
				<input
					ref={detection.trapFieldRef}
					id="contact_url_hp"
					name="contact_url"
					type="text"
					tabIndex={-1}
					autoComplete="off"
					defaultValue=""
				/>
			</div>

			<header style={{ marginBottom: 20 }}>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						flexWrap: "wrap",
						gap: 12,
						marginBottom: 8,
					}}
				>
					<h1 style={{ fontSize: 22, margin: 0 }}>
						AI Browsing Agent Detection &amp; Web Bot Auth
					</h1>
					{!silentMode && <PolicyBadge decision={webBotAuth.policyDecision} />}
				</div>
				<p
					style={{
						color: "#4b5563",
						maxWidth: 720,
						margin: 0,
						lineHeight: 1.55,
					}}
				>
					Behavioral &amp; DOM heuristics (<code>useAgentDetection</code>) set
					the access policy. <code>useWebBotAuth</code> demonstrates RFC 9421
					HTTP Message Signatures (<code>tag=&quot;web-bot-auth&quot;</code>).
					Its verification is a local simulation and never changes the policy:
					real agent identity must be verified on a server.
				</p>
			</header>

			<div
				style={{
					display: "grid",
					gridTemplateColumns:
						"repeat(auto-fit, minmax(min(100%, 420px), 1fr))",
					gap: 20,
					alignItems: "start",
				}}
			>
				<div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
					<section
						style={{
							padding: 16,
							border: "1px solid #e5e7eb",
							borderRadius: 12,
							background: "#fafafa",
						}}
					>
						<h2 style={{ margin: "0 0 12px 0", fontSize: 15 }}>
							Interaction &amp; Agent Simulator
						</h2>

						<div
							style={{
								display: "flex",
								flexWrap: "wrap",
								gap: 8,
								marginBottom: 14,
							}}
						>
							<button ref={targetButtonRef} type="button" style={BUTTON_STYLE}>
								Normal Interactive Target
							</button>
							<button
								type="button"
								onClick={simulateUntrustedClick}
								style={ACCENT_BUTTON_STYLE}
							>
								Simulate .click() (Untrusted)
							</button>
							<button
								type="button"
								onClick={simulateSomOverlay}
								style={ACCENT_BUTTON_STYLE}
							>
								Simulate Set-of-Marks Overlay
							</button>
							<button
								type="button"
								onClick={simulateDecoyLinkClick}
								style={ACCENT_BUTTON_STYLE}
							>
								Simulate Decoy Link Click
							</button>
							<button
								type="button"
								onClick={simulateHoneypotFill}
								style={ACCENT_BUTTON_STYLE}
							>
								Simulate Honeypot Fill
							</button>
							<button
								type="button"
								onClick={() => {
									detection.reset();
									webBotAuth.clearResults();
								}}
								style={BUTTON_STYLE}
							>
								Reset Session
							</button>
						</div>

						<label
							style={{
								display: "block",
								fontSize: 13,
								fontWeight: 500,
								marginBottom: 12,
							}}
						>
							Test Input Field (checks keystrokeless text injection)
							<input
								type="text"
								value={sampleNote}
								onChange={(e) => setSampleNote(e.target.value)}
								placeholder="Type or paste here normally..."
								style={{
									display: "block",
									width: "100%",
									marginTop: 6,
									padding: "8px 10px",
									border: "1px solid #d1d5db",
									borderRadius: 8,
									fontSize: 13,
									background: "#fff",
								}}
							/>
						</label>

						<div
							style={{
								display: "flex",
								alignItems: "center",
								justifyContent: "space-between",
								flexWrap: "wrap",
								gap: 8,
								paddingTop: 10,
								borderTop: "1px solid #e5e7eb",
								fontSize: 12,
								color: "#6b7280",
							}}
						>
							<label
								style={{
									display: "inline-flex",
									alignItems: "center",
									gap: 6,
									cursor: "pointer",
								}}
							>
								<input
									type="checkbox"
									checked={silentMode}
									onChange={(e) => setSilentMode(e.target.checked)}
								/>
								Silent mode (hide score from page DOM)
							</label>
							<span>Telemetry snapshots: {telemetryCount}</span>
						</div>
					</section>

					<WebBotAuthPanel webBotAuth={webBotAuth} />

					<WebFingerprintPanel fingerprint={fingerprint} />
				</div>

				{silentMode ? (
					<div
						style={{
							padding: 16,
							border: "1px dashed #d1d5db",
							borderRadius: 12,
							fontSize: 13,
							color: "#6b7280",
						}}
					>
						<strong>Silent telemetry mode active.</strong> Detection continues
						running in memory and firing <code>onTelemetry</code> without
						exposing live scores or signal names to agents reading the DOM.
					</div>
				) : (
					<AgentDetectionPanel detection={detection} />
				)}
			</div>
		</main>
	);
}

const POLICY_STYLES: Record<
	WebBotAuthPolicyDecision,
	{ bg: string; fg: string; border: string; label: string }
> = {
	"allow-human": {
		bg: "#e6f4ea",
		fg: "#1e7e34",
		border: "#a8dab5",
		label: "Policy: Allow Human Session",
	},
	"step-up-required": {
		bg: "#fff8e1",
		fg: "#8a6d00",
		border: "#fde293",
		label: "Policy: Step-Up Required",
	},
	"block-unverified-agent": {
		bg: "#fdecea",
		fg: "#b3261e",
		border: "#f6aea9",
		label: "Policy: Block Unverified Agent",
	},
};

function PolicyBadge({
	decision,
}: {
	decision: WebBotAuthPolicyDecision;
}): ReactElement {
	const s = POLICY_STYLES[decision];
	return (
		<span
			style={{
				background: s.bg,
				color: s.fg,
				border: `1px solid ${s.border}`,
				padding: "5px 12px",
				borderRadius: 999,
				fontSize: 12,
				fontWeight: 600,
			}}
		>
			{s.label}
		</span>
	);
}

export function WebBotAuthPanel({
	webBotAuth,
}: {
	webBotAuth: WebBotAuthResult;
}): ReactElement {
	const [targetPath, setTargetPath] = useState<string>("/api/agent/checkout");
	const [showJwks, setShowJwks] = useState<boolean>(false);

	const handleSignAndVerify = async () => {
		const signed = await webBotAuth.signRequest(targetPath, { method: "POST" });
		await webBotAuth.verifyHeaders({
			url: signed.url,
			method: signed.method,
			headers: signed.headers,
		});
	};

	// Reuse the last signature only if it still matches the key, target, and clock
	const currentSignature = async () => {
		const last = webBotAuth.lastSigned;
		const target = new URL(targetPath, window.location.origin).toString();
		return last &&
			last.keyId === webBotAuth.keyId &&
			last.url === target &&
			last.expires > Date.now() / 1000
			? last
			: webBotAuth.signRequest(targetPath, { method: "POST" });
	};

	const handleVerifyTampered = async () => {
		const signed = await currentSignature();
		const tampered = new URL(signed.url);
		tampered.hostname = "evil-phishing.example";
		await webBotAuth.verifyHeaders({
			url: tampered.toString(),
			method: signed.method,
			headers: signed.headers,
		});
	};

	const handleVerifyExpired = async () => {
		const signed = await currentSignature();
		await webBotAuth.verifyHeaders({
			url: signed.url,
			method: signed.method,
			headers: signed.headers,
			nowEpochSeconds: signed.expires + 45,
		});
	};

	return (
		<section
			aria-label="Web Bot Auth cryptographic attestation"
			style={{
				padding: 16,
				border: "1px solid #ddd",
				borderRadius: 12,
				background: "#fff",
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					flexWrap: "wrap",
					gap: 8,
					marginBottom: 12,
				}}
			>
				<div>
					<h2 style={{ margin: 0, fontSize: 16 }}>
						Web Bot Auth (RFC 9421, local simulation)
					</h2>
					<div style={{ fontSize: 11, color: "#6b7280", marginTop: 2 }}>
						Algorithm:{" "}
						<code>
							{webBotAuth.algorithm ??
								(webBotAuth.error ? "unavailable" : "initializing...")}
						</code>{" "}
						· Key ID:{" "}
						<code>
							{webBotAuth.keyId
								? `${webBotAuth.keyId.slice(0, 16)}…`
								: webBotAuth.error
									? "none"
									: "pending"}
						</code>
					</div>
				</div>
				<button
					type="button"
					onClick={() => void webBotAuth.rotateKeyPair()}
					style={BUTTON_STYLE}
				>
					Rotate Keypair
				</button>
			</div>

			{(webBotAuth.error || !webBotAuth.secureContext) && (
				<div
					role="alert"
					style={{
						fontSize: 12,
						color: "#b3261e",
						background: "#fdecea",
						border: "1px solid #f6aea9",
						borderRadius: 8,
						padding: "8px 10px",
						marginBottom: 12,
					}}
				>
					{webBotAuth.secureContext
						? `Key generation failed: ${webBotAuth.error}`
						: "Signing is unavailable on an insecure origin. Open the page over HTTPS or on localhost."}
				</div>
			)}

			<label
				style={{
					display: "block",
					fontSize: 12,
					fontWeight: 500,
					marginBottom: 10,
				}}
			>
				Target Endpoint to Sign (POST)
				<input
					type="text"
					value={targetPath}
					onChange={(e) => setTargetPath(e.target.value)}
					style={{
						display: "block",
						width: "100%",
						marginTop: 4,
						padding: "6px 10px",
						border: "1px solid #d1d5db",
						borderRadius: 8,
						fontSize: 12,
						fontFamily: "ui-monospace, monospace",
					}}
				/>
			</label>

			<div
				style={{
					display: "flex",
					flexWrap: "wrap",
					gap: 8,
					marginBottom: 12,
				}}
			>
				<button
					type="button"
					disabled={!webBotAuth.ready}
					onClick={() => void handleSignAndVerify()}
					style={PRIMARY_BUTTON_STYLE}
				>
					Sign &amp; Verify Request
				</button>
				<button
					type="button"
					disabled={!webBotAuth.ready}
					onClick={() => void handleVerifyTampered()}
					style={ACCENT_BUTTON_STYLE}
				>
					Test Tampered @authority
				</button>
				<button
					type="button"
					disabled={!webBotAuth.ready}
					onClick={() => void handleVerifyExpired()}
					style={ACCENT_BUTTON_STYLE}
				>
					Test Expired Timestamp
				</button>
				<button
					type="button"
					onClick={() => setShowJwks((v) => !v)}
					style={BUTTON_STYLE}
				>
					{showJwks ? "Hide" : "Show"} Directory JWKS
				</button>
			</div>

			{webBotAuth.lastVerification && (
				<div
					style={{
						padding: "8px 10px",
						borderRadius: 8,
						marginBottom: 12,
						fontSize: 12,
						background: webBotAuth.lastVerification.valid
							? "#e6f4ea"
							: "#fdecea",
						color: webBotAuth.lastVerification.valid ? "#1e7e34" : "#b3261e",
						border: `1px solid ${webBotAuth.lastVerification.valid ? "#a8dab5" : "#f6aea9"}`,
					}}
				>
					<strong>
						{webBotAuth.lastVerification.valid
							? "Signature Verified:"
							: "Verification Failed:"}
					</strong>{" "}
					{webBotAuth.lastVerification.reason}
				</div>
			)}

			{webBotAuth.lastSigned && (
				<div
					style={{
						fontSize: 11,
						background: "#f9fafb",
						border: "1px solid #e5e7eb",
						borderRadius: 8,
						padding: 10,
						marginBottom: showJwks ? 12 : 0,
					}}
				>
					<div style={{ fontWeight: 600, marginBottom: 4, color: "#374151" }}>
						Generated HTTP Headers (RFC 9421)
					</div>
					<div style={{ display: "grid", gap: 4 }}>
						<div>
							<strong>Signature-Agent:</strong>{" "}
							<code>{webBotAuth.lastSigned.headers["Signature-Agent"]}</code>
						</div>
						<div>
							<strong>Signature-Input:</strong>{" "}
							<code>{webBotAuth.lastSigned.headers["Signature-Input"]}</code>
						</div>
						<div>
							<strong>Signature:</strong>{" "}
							<code>{webBotAuth.lastSigned.headers.Signature}</code>
						</div>
					</div>
				</div>
			)}

			{showJwks && webBotAuth.directory && (
				<div
					style={{
						fontSize: 11,
						background: "#111827",
						color: "#e5e7eb",
						borderRadius: 8,
						padding: 10,
						overflowX: "auto",
					}}
				>
					<div style={{ color: "#9ca3af", marginBottom: 4 }}>
						GET /.well-known/http-message-signatures-directory
					</div>
					<pre style={{ margin: 0, fontSize: 11 }}>
						<code>{JSON.stringify(webBotAuth.directory, null, 2)}</code>
					</pre>
				</div>
			)}
		</section>
	);
}

export function WebFingerprintPanel({
	fingerprint,
}: {
	fingerprint: WebFingerprintResult;
}): ReactElement {
	const {
		loading,
		fingerprintId,
		shortId,
		spoofRiskScore,
		components,
		anomalies,
		refresh,
	} = fingerprint;

	const assessed = !loading && components !== null;
	const riskStyle = !assessed
		? { bg: "#f3f4f6", fg: "#6b7280", label: "Not assessed" }
		: spoofRiskScore >= 45
			? { bg: "#fdecea", fg: "#b3261e", label: "High spoof/VM risk" }
			: spoofRiskScore > 0
				? { bg: "#fff8e1", fg: "#8a6d00", label: "Minor anomaly" }
				: { bg: "#e6f4ea", fg: "#1e7e34", label: "Consistent hardware" };

	return (
		<section
			aria-label="Browser and hardware fingerprint"
			style={{
				padding: 16,
				border: "1px solid #ddd",
				borderRadius: 12,
				background: "#fff",
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					flexWrap: "wrap",
					gap: 8,
					marginBottom: 12,
				}}
			>
				<div>
					<h2 style={{ margin: 0, fontSize: 16 }}>
						Web Fingerprint (<code>useWebFingerprint</code>)
					</h2>
					<div style={{ fontSize: 11, color: "#6b7280", marginTop: 2 }}>
						ID: <code>{loading ? "collecting…" : (shortId ?? "n/a")}</code>
					</div>
				</div>
				<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
					<span
						style={{
							background: riskStyle.bg,
							color: riskStyle.fg,
							padding: "4px 10px",
							borderRadius: 999,
							fontSize: 12,
							fontWeight: 600,
						}}
					>
						{riskStyle.label}
						{assessed && ` · ${spoofRiskScore}/100`}
					</span>
					<button
						type="button"
						disabled={loading}
						onClick={() => void refresh()}
						style={BUTTON_STYLE}
					>
						Re-collect
					</button>
				</div>
			</div>

			{fingerprintId && (
				<div
					style={{
						fontSize: 11,
						background: "#f9fafb",
						border: "1px solid #e5e7eb",
						borderRadius: 8,
						padding: "8px 10px",
						marginBottom: 12,
					}}
				>
					<div style={{ color: "#6b7280", marginBottom: 2 }}>
						SHA-256 Master Fingerprint Digest
					</div>
					<code style={{ fontWeight: 600, color: "#111827" }}>
						{fingerprintId}
					</code>
				</div>
			)}

			{components && (
				<div
					style={{
						display: "grid",
						gridTemplateColumns:
							"repeat(auto-fit, minmax(min(100%, 180px), 1fr))",
						gap: 8,
						fontSize: 12,
						marginBottom: anomalies.length > 0 ? 12 : 0,
					}}
				>
					<FingerprintCard
						title="Canvas 2D"
						value={components.canvas.hash}
						sub={
							components.canvas.stableAcrossReads
								? "Deterministic pixels"
								: "Noise injection detected"
						}
					/>
					<FingerprintCard
						title="WebGL GPU"
						value={components.webgl.hash}
						sub={`${components.webgl.renderer} (${components.webgl.extensionsCount} ext)`}
					/>
					<FingerprintCard
						title="AudioContext DSP"
						value={components.audio.hash}
						sub={
							components.audio.sampleHash !== null
								? `sum: ${components.audio.sampleHash}`
								: "unavailable"
						}
					/>
					<FingerprintCard
						title="System Fonts & OS"
						value={`${components.fonts.hash} (${components.fonts.inferredFontOs})`}
						sub={`${components.fonts.detected.length} matched: ${components.fonts.detected.slice(0, 4).join(", ") || "none"}`}
					/>
					<FingerprintCard
						title="Runtime & CPU"
						value={`${components.navigator.jsEngine} · ${components.navigator.hardwareConcurrency} cores`}
						sub={`${components.navigator.platform}${components.navigator.architecture ? ` (${components.navigator.architecture})` : ""}`}
					/>
					<FingerprintCard
						title="Display & Locale"
						value={`${components.display.screenResolution} @${components.display.devicePixelRatio}x`}
						sub={`${components.display.colorGamut.toUpperCase()} · ${components.locale.timezone}`}
					/>
				</div>
			)}

			{anomalies.length > 0 && (
				<div
					style={{
						fontSize: 12,
						background: "#fdecea",
						border: "1px solid #f6aea9",
						color: "#b3261e",
						borderRadius: 8,
						padding: 10,
					}}
				>
					<div style={{ fontWeight: 600, marginBottom: 4 }}>
						Detected Environment Anomalies ({anomalies.length})
					</div>
					<ul style={{ margin: 0, paddingLeft: 18 }}>
						{anomalies.map((a) => (
							<li key={a.id} style={{ marginBottom: 2 }}>
								<strong>{a.label}</strong> ({a.severity}) —{" "}
								<code>{a.detail}</code>
							</li>
						))}
					</ul>
				</div>
			)}
		</section>
	);
}

function FingerprintCard({
	title,
	value,
	sub,
}: {
	title: string;
	value: string;
	sub: string;
}): ReactElement {
	return (
		<div
			style={{
				padding: "8px 10px",
				border: "1px solid #e5e7eb",
				borderRadius: 8,
				background: "#fafafa",
			}}
		>
			<div style={{ fontSize: 11, color: "#6b7280" }}>{title}</div>
			<div style={{ fontWeight: 600, marginTop: 2 }}>
				<code>{value}</code>
			</div>
			<div
				style={{
					fontSize: 11,
					color: "#888",
					marginTop: 2,
				}}
			>
				{sub}
			</div>
		</div>
	);
}

const BUTTON_STYLE: React.CSSProperties = {
	padding: "6px 12px",
	borderRadius: 8,
	border: "1px solid #d1d5db",
	background: "#ffffff",
	fontSize: 12,
	fontWeight: 500,
	cursor: "pointer",
};

const PRIMARY_BUTTON_STYLE: React.CSSProperties = {
	...BUTTON_STYLE,
	borderColor: "#93c5fd",
	background: "#eff6ff",
	color: "#1d4ed8",
};

const ACCENT_BUTTON_STYLE: React.CSSProperties = {
	...BUTTON_STYLE,
	borderColor: "#fca5a5",
	background: "#fef2f2",
	color: "#991b1b",
};

const VERDICT_STYLES: Record<
	AgentDetectionResult["verdict"],
	{ bg: string; fg: string; label: string }
> = {
	human: { bg: "#e6f4ea", fg: "#1e7e34", label: "Looks human" },
	uncertain: { bg: "#fff8e1", fg: "#8a6d00", label: "Uncertain" },
	"likely-agent": { bg: "#fdecea", fg: "#b3261e", label: "Likely AI agent" },
};

interface AgentDetectionPanelProps {
	detection: AgentDetectionResult;
}

/**
 * Debug/admin dashboard for `useAgentDetection()`. In production, keep this
 * out of end-user DOM and forward `onTelemetry` snapshots to your backend.
 */
export function AgentDetectionPanel({
	detection,
}: AgentDetectionPanelProps): ReactElement {
	const { signals, score, peakScore, verdict, lastUpdated } = detection;
	const style = VERDICT_STYLES[verdict];

	return (
		<section
			aria-label="Agent detection score"
			style={{
				padding: 16,
				border: "1px solid #ddd",
				borderRadius: 12,
				background: "#fff",
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					flexWrap: "wrap",
					gap: 8,
					marginBottom: 12,
				}}
			>
				<div>
					<h3 style={{ margin: 0, fontSize: 16 }}>Agent detection</h3>
					<div style={{ fontSize: 11, color: "#6b7280", marginTop: 2 }}>
						Live: <strong>{score}</strong>/100 · Session peak:{" "}
						<strong>{peakScore}</strong>/100
					</div>
				</div>
				<span
					style={{
						background: style.bg,
						color: style.fg,
						padding: "4px 10px",
						borderRadius: 999,
						fontSize: 12,
						fontWeight: 600,
					}}
				>
					{style.label} · {score}/100
				</span>
			</div>

			<div
				style={{
					position: "relative",
					height: 8,
					background: "#eee",
					borderRadius: 999,
					overflow: "hidden",
					marginBottom: 16,
				}}
			>
				<div
					style={{
						width: `${score}%`,
						height: "100%",
						background: style.fg,
						transition: "width 300ms ease",
					}}
				/>
				{peakScore > 0 && (
					<div
						title={`Session peak: ${peakScore}/100`}
						style={{
							position: "absolute",
							top: 0,
							bottom: 0,
							left: `calc(${Math.min(100, peakScore)}% - 2px)`,
							width: 2,
							background: "#111827",
							opacity: 0.45,
						}}
					/>
				)}
			</div>

			<section aria-label="Detection signals" style={{ overflowX: "auto" }}>
				<table
					style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
				>
					<thead>
						<tr style={{ textAlign: "left", color: "#666" }}>
							<th style={{ paddingBottom: 6, paddingRight: 8 }}>Signal</th>
							<th style={{ paddingBottom: 6, paddingRight: 8 }}>Category</th>
							<th style={{ paddingBottom: 6, textAlign: "right" }}>Weight</th>
						</tr>
					</thead>
					<tbody>
						{signals.map((s) => (
							<SignalRow key={s.id} signal={s} />
						))}
					</tbody>
				</table>
			</section>

			<p
				style={{
					fontSize: 11,
					color: "#888",
					marginTop: 16,
					marginBottom: 0,
					lineHeight: 1.5,
				}}
			>
				Last updated {new Date(lastUpdated).toLocaleTimeString()}. Scores fuse
				active signals via Noisy-OR probability with a 30s behavioral half-life.
				Combine with server-side request/header telemetry before enforcing
				step-up friction.
			</p>
		</section>
	);
}

function SignalRow({ signal }: { signal: AgentSignal }): ReactElement {
	return (
		<tr style={{ borderTop: "1px solid #f0f0f0" }}>
			<td style={{ padding: "7px 8px 7px 0" }}>
				<div style={{ fontWeight: signal.active ? 600 : 400 }}>
					{signal.label}
				</div>
				{signal.detail && (
					<div style={{ fontSize: 11, color: "#888" }}>
						<code>{signal.detail}</code>
					</div>
				)}
			</td>
			<td
				style={{
					padding: "7px 8px 7px 0",
					color: "#6b7280",
					whiteSpace: "nowrap",
				}}
			>
				{signal.category}
			</td>
			<td
				style={{
					padding: "7px 0",
					textAlign: "right",
					whiteSpace: "nowrap",
					fontVariantNumeric: "tabular-nums",
				}}
			>
				<span
					style={{
						fontSize: 11,
						color: signal.active ? "#b3261e" : "#9ca3af",
						marginRight: 6,
					}}
				>
					{signal.active
						? `+${Math.round(signal.effectiveWeight * 100)}%`
						: `${Math.round(signal.weight * 100)}%`}
				</span>
				<span
					role="img"
					aria-label={signal.active ? "Active signal" : "Inactive signal"}
					style={{
						display: "inline-block",
						width: 8,
						height: 8,
						borderRadius: "50%",
						background: signal.active ? "#b3261e" : "#d1d5db",
					}}
				/>
			</td>
		</tr>
	);
}
