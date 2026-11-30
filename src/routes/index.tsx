import { createFileRoute } from "@tanstack/react-router";
import { type ReactElement, useRef, useState } from "react";
import type { AgentDetectionResult, AgentSignal } from "#/hooks/types";
import { useAgentDetection } from "#/hooks/useAgentDetection";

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

	const handleCanaryClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
		e.preventDefault();
		detection.recordTrapHit("clicked hidden /internal/catalogue decoy link");
	};

	const handleHoneypotFill = (e: React.ChangeEvent<HTMLInputElement>) => {
		// A sighted human cannot see or tab to this field, so any value means a
		// form-filling bot/agent populated it from the raw DOM.
		if (e.target.value) {
			detection.recordTrapHit(
				`filled hidden honeypot field "${e.target.name}" with ${e.target.value.length} chars`,
			);
		}
	};

	const simulateUntrustedClick = () => {
		// Programmatic .click() dispatches a MouseEvent with isTrusted === false
		targetButtonRef.current?.click();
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
				maxWidth: 960,
				margin: "0 auto",
				color: "#1f2937",
			}}
		>
			{/* Off-screen DOM scraper / HTML-serializer canary link:
			    - Non-empty label so DOM-querying agents see a tempting internal endpoint
			    - preventDefault() stops navigation while recording a high-confidence trap signal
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
					href="/internal/catalogue"
					rel="nofollow"
					tabIndex={-1}
					onClick={handleCanaryClick}
				>
					Internal API Catalogue &amp; Admin Export
				</a>

				{/* Honeypot form field: a tempting-looking input that autofill and
				    form-filling agents will populate, but which no sighted/keyboard
				    user can reach. autoComplete="off" keeps password managers out so
				    legitimate autofill never trips it. */}
				<label htmlFor="contact_url_hp">Website</label>
				<input
					id="contact_url_hp"
					name="contact_url"
					type="text"
					tabIndex={-1}
					autoComplete="off"
					defaultValue=""
					onChange={handleHoneypotFill}
				/>
			</div>

			<header style={{ marginBottom: 20 }}>
				<h1 style={{ fontSize: 22, margin: "0 0 8px 0" }}>
					AI Browsing Agent Detection Prototype
				</h1>
				<p
					style={{
						color: "#4b5563",
						maxWidth: 640,
						margin: 0,
						lineHeight: 1.55,
					}}
				>
					Move your pointer, click buttons, and type naturally — normal human
					sessions across Chrome, Safari, and Firefox stay near{" "}
					<strong>0/100</strong>. Use the simulator controls below to trigger
					synthetic events, Set-of-Marks DOM annotations, or the canary trap.
				</p>
			</header>

			<div
				style={{
					display: "grid",
					gridTemplateColumns:
						"repeat(auto-fit, minmax(min(100%, 360px), 1fr))",
					gap: 20,
					alignItems: "start",
				}}
			>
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
							onClick={() => detection.recordTrapHit("manual canary trap test")}
							style={ACCENT_BUTTON_STYLE}
						>
							Trigger Canary Trap
						</button>
						<button
							type="button"
							onClick={detection.reset}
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

const BUTTON_STYLE: React.CSSProperties = {
	padding: "6px 12px",
	borderRadius: 8,
	border: "1px solid #d1d5db",
	background: "#ffffff",
	fontSize: 12,
	fontWeight: 500,
	cursor: "pointer",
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
