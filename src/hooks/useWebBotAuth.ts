import { useCallback, useEffect, useRef, useState } from "react";
import type {
	SignedRequestArtifact,
	WebBotAuthAlgorithm,
	WebBotAuthDirectory,
	WebBotAuthDirectoryJwk,
	WebBotAuthHeaders,
	WebBotAuthOptions,
	WebBotAuthPolicyDecision,
	WebBotAuthResult,
	WebBotAuthVerificationResult,
} from "./types";

const DEFAULT_TTL_SECONDS = 300;
const DEFAULT_SIGNATURE_LABEL = "sig1";
const DEFAULT_DIRECTORY_PATH = "/.well-known/http-message-signatures-directory";

interface ActiveKeyMaterial {
	keyId: string;
	algorithm: WebBotAuthAlgorithm;
	privateKey: CryptoKey;
	publicKey: CryptoKey;
	publicJwk: WebBotAuthDirectoryJwk;
}

/**
 * React hook implementing the IETF Web Bot Auth profile over RFC 9421
 * (HTTP Message Signatures):
 * - Generates an asymmetric WebCrypto keypair (`Ed25519` with `ECDSA P-256` fallback)
 * - Computes the RFC 7638 SHA-256 JWK thumbprint (`keyid`) and exports a
 *   `.well-known/http-message-signatures-directory` JWKS payload
 * - Signs outgoing requests with `Signature-Agent`, `Signature-Input`
 *   (`tag="web-bot-auth"`), and `Signature` headers
 * - Verifies Web Bot Auth headers against this page's own key, as a local
 *   self-test of the signing code
 * - Derives an access policy from `useAgentDetection()` alone
 *
 * Local verification proves nothing about who is driving the page: the browser
 * holds both halves of the key. Real agent verification belongs on a server,
 * against separately trusted agent keys.
 */
export function useWebBotAuth(
	options: WebBotAuthOptions = {},
): WebBotAuthResult {
	const {
		agentDirectoryUrl: customDirectoryUrl,
		ttlSeconds = DEFAULT_TTL_SECONDS,
		signatureLabel = DEFAULT_SIGNATURE_LABEL,
		detection,
		allowedOrigins,
	} = options;

	const defaultOrigin =
		typeof window !== "undefined"
			? window.location.origin
			: "https://agent.example";
	const agentDirectoryUrl =
		customDirectoryUrl ?? `${defaultOrigin}${DEFAULT_DIRECTORY_PATH}`;

	const [ready, setReady] = useState<boolean>(false);
	const [secureContext, setSecureContext] = useState<boolean>(true);
	const [error, setError] = useState<string | null>(null);
	const [algorithm, setAlgorithm] = useState<WebBotAuthAlgorithm | null>(null);
	const [keyId, setKeyId] = useState<string | null>(null);
	const [directory, setDirectory] = useState<WebBotAuthDirectory | null>(null);
	const [lastSigned, setLastSigned] = useState<SignedRequestArtifact | null>(
		null,
	);
	const [lastVerification, setLastVerification] =
		useState<WebBotAuthVerificationResult | null>(null);

	// Shared by mount, signing, and rotation so they always agree on one key
	const keyPromiseRef = useRef<Promise<ActiveKeyMaterial> | null>(null);
	const trustedKeysRef = useRef<
		Map<string, { publicKey: CryptoKey; algorithm: WebBotAuthAlgorithm }>
	>(new Map());
	// Accepted nonces mapped to their expiry, to reject replays
	const seenNoncesRef = useRef<Map<string, number>>(new Map());

	const createKey = useCallback((): Promise<ActiveKeyMaterial> => {
		const generate = async () => {
			if (!window.isSecureContext || !window.crypto?.subtle) {
				setSecureContext(false);
				throw new Error(
					"Web Bot Auth needs a secure context (HTTPS or localhost)",
				);
			}
			return generateWebBotKeyMaterial();
		};

		const pending: Promise<ActiveKeyMaterial> = generate().then((material) => {
			// A newer rotation started while this one was generating: use that key
			if (keyPromiseRef.current !== pending && keyPromiseRef.current) {
				return keyPromiseRef.current;
			}

			trustedKeysRef.current.clear();
			trustedKeysRef.current.set(material.keyId, {
				publicKey: material.publicKey,
				algorithm: material.algorithm,
			});
			setSecureContext(true);
			setError(null);
			setAlgorithm(material.algorithm);
			setKeyId(material.keyId);
			setDirectory({
				purpose: "web-bot-auth",
				keys: [material.publicJwk],
			});
			setLastSigned(null);
			setLastVerification(null);
			setReady(true);
			return material;
		});

		keyPromiseRef.current = pending;
		pending.catch((err: unknown) => {
			if (keyPromiseRef.current !== pending) return;
			keyPromiseRef.current = null;
			setReady(false);
			setError(err instanceof Error ? err.message : String(err));
		});
		return pending;
	}, []);

	const ensureKey = useCallback(
		() => keyPromiseRef.current ?? createKey(),
		[createKey],
	);

	const rotateKeyPair = useCallback(async () => {
		// Failures are reported through `error`
		await createKey().catch(() => {});
	}, [createKey]);

	const clearResults = useCallback(() => {
		setLastSigned(null);
		setLastVerification(null);
	}, []);

	useEffect(() => {
		ensureKey().catch(() => {});
	}, [ensureKey]);

	const signRequest = useCallback(
		async (
			url: string,
			init?: { method?: string; expiresInSeconds?: number },
		): Promise<SignedRequestArtifact> => {
			const material = await ensureKey();

			const parsedUrl = new URL(
				url,
				typeof window !== "undefined"
					? window.location.origin
					: "https://example.com",
			);
			const method = (init?.method ?? "GET").toUpperCase();
			const authority = parsedUrl.host;
			// RFC 9421 §2.2: "@path" excludes the query; "@query" is "?" when empty
			const path = parsedUrl.pathname;
			const query = parsedUrl.search || "?";

			const created = Math.floor(Date.now() / 1000);
			const expires = created + (init?.expiresInSeconds ?? ttlSeconds);
			const nonce = generateRandomNonce(16);

			const quotedAgentDir = quoteStructuredString(agentDirectoryUrl);
			const coveredComponents = [
				"@authority",
				"@method",
				"@path",
				"@query",
				"signature-agent",
			];
			const signatureParams = buildSignatureParams({
				components: coveredComponents,
				created,
				expires,
				nonce,
				keyId: material.keyId,
				algorithm: material.algorithm,
				tag: "web-bot-auth",
			});

			const signatureBase = buildSignatureBase({
				components: coveredComponents,
				values: {
					"@authority": authority,
					"@method": method,
					"@path": path,
					"@query": query,
					"signature-agent": quotedAgentDir,
				},
				signatureParams,
			});

			const sigBytes = await signBytes(
				material.privateKey,
				material.algorithm,
				new TextEncoder().encode(signatureBase),
			);
			const base64Sig = bytesToBase64(new Uint8Array(sigBytes));

			const headers: WebBotAuthHeaders = {
				"Signature-Agent": quotedAgentDir,
				"Signature-Input": `${signatureLabel}=${signatureParams}`,
				Signature: `${signatureLabel}=:${base64Sig}:`,
			};

			const artifact: SignedRequestArtifact = {
				method,
				url: parsedUrl.toString(),
				authority,
				path,
				label: signatureLabel,
				keyId: material.keyId,
				algorithm: material.algorithm,
				created,
				expires,
				nonce,
				signatureBase,
				headers,
			};

			setLastSigned(artifact);
			return artifact;
		},
		[agentDirectoryUrl, ensureKey, signatureLabel, ttlSeconds],
	);

	const verifyHeaders = useCallback(
		async (input: {
			url: string;
			method?: string;
			headers: WebBotAuthHeaders;
			nowEpochSeconds?: number;
		}): Promise<WebBotAuthVerificationResult> => {
			const verifiedAt = new Date().toISOString();
			const fail = (
				reason: string,
				partial?: Partial<WebBotAuthVerificationResult>,
			): WebBotAuthVerificationResult => {
				const res: WebBotAuthVerificationResult = {
					valid: false,
					reason,
					verifiedAt,
					...partial,
				};
				setLastVerification(res);
				return res;
			};

			const sigAgentHeader = input.headers["Signature-Agent"]?.trim();
			const sigInputHeader = input.headers["Signature-Input"]?.trim();
			const sigHeader = input.headers.Signature?.trim();

			if (!sigAgentHeader || !sigInputHeader || !sigHeader) {
				return fail(
					"Missing required Web Bot Auth headers (Signature-Agent, Signature-Input, or Signature)",
				);
			}

			const parsedInput = parseSignatureInput(sigInputHeader);
			if (!parsedInput) {
				return fail("Malformed RFC 9421 Signature-Input header syntax");
			}

			const {
				label,
				signatureParams,
				components,
				created,
				expires,
				nonce,
				keyId: incomingKeyId,
				alg,
				tag,
			} = parsedInput;

			const cleanDirectoryUrl = unquoteStructuredString(sigAgentHeader);

			if (tag !== "web-bot-auth") {
				return fail(
					`Invalid signature tag "${tag ?? "missing"}" (expected "web-bot-auth")`,
					{
						keyId: incomingKeyId,
						agentDirectoryUrl: cleanDirectoryUrl,
						coveredComponents: components,
					},
				);
			}

			if (
				!components.includes("@authority") ||
				!components.includes("signature-agent")
			) {
				return fail(
					'Web Bot Auth profile requires covering at least "@authority" and "signature-agent"',
					{
						keyId: incomingKeyId,
						agentDirectoryUrl: cleanDirectoryUrl,
						coveredComponents: components,
					},
				);
			}

			const now = input.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
			if (created === undefined || expires === undefined) {
				return fail(
					"Missing required created or expires timestamp parameters",
					{
						keyId: incomingKeyId,
						agentDirectoryUrl: cleanDirectoryUrl,
						coveredComponents: components,
					},
				);
			}

			if (created > now + 30) {
				return fail(
					`Signature created timestamp (${created}) is in the future`,
					{
						keyId: incomingKeyId,
						created,
						expires,
						agentDirectoryUrl: cleanDirectoryUrl,
						coveredComponents: components,
					},
				);
			}

			if (now >= expires) {
				return fail(
					`Signature expired ${now - expires}s ago (expires=${expires}, now=${now})`,
					{
						keyId: incomingKeyId,
						created,
						expires,
						agentDirectoryUrl: cleanDirectoryUrl,
						coveredComponents: components,
					},
				);
			}

			if (!incomingKeyId) {
				return fail("Missing keyid parameter in Signature-Input", {
					created,
					expires,
					agentDirectoryUrl: cleanDirectoryUrl,
					coveredComponents: components,
				});
			}

			const trustedKey = trustedKeysRef.current.get(incomingKeyId);
			if (!trustedKey) {
				return fail(
					`Unknown or untrusted keyid "${incomingKeyId}" in directory`,
					{
						keyId: incomingKeyId,
						created,
						expires,
						agentDirectoryUrl: cleanDirectoryUrl,
						coveredComponents: components,
					},
				);
			}

			if (alg && alg !== trustedKey.algorithm) {
				return fail(
					`Algorithm mismatch: header declared "${alg}" but key is "${trustedKey.algorithm}"`,
					{
						keyId: incomingKeyId,
						algorithm: trustedKey.algorithm,
						created,
						expires,
						agentDirectoryUrl: cleanDirectoryUrl,
						coveredComponents: components,
					},
				);
			}

			const sigBytes = parseSignatureBytes(sigHeader, label);
			if (!sigBytes) {
				return fail(
					`Malformed Signature header or label mismatch for "${label}"`,
					{
						keyId: incomingKeyId,
						algorithm: trustedKey.algorithm,
						created,
						expires,
						agentDirectoryUrl: cleanDirectoryUrl,
						coveredComponents: components,
					},
				);
			}

			const parsedUrl = new URL(
				input.url,
				typeof window !== "undefined"
					? window.location.origin
					: "https://example.com",
			);
			const method = (input.method ?? "GET").toUpperCase();
			const authority = parsedUrl.host;

			const reconstructedBase = buildSignatureBase({
				components,
				values: {
					"@authority": authority,
					"@method": method,
					"@path": parsedUrl.pathname,
					"@query": parsedUrl.search || "?",
					"@target-uri": parsedUrl.toString(),
					"signature-agent": sigAgentHeader,
				},
				signatureParams,
			});

			const cryptoValid = await verifyBytes(
				trustedKey.publicKey,
				trustedKey.algorithm,
				sigBytes,
				new TextEncoder().encode(reconstructedBase),
			);

			if (!cryptoValid) {
				return fail(
					"Cryptographic signature verification failed (payload or @authority tampered)",
					{
						keyId: incomingKeyId,
						algorithm: trustedKey.algorithm,
						created,
						expires,
						nonce,
						agentDirectoryUrl: cleanDirectoryUrl,
						coveredComponents: components,
					},
				);
			}

			// Checked and recorded with no await in between, so concurrent replays lose
			const nowSeconds = Math.floor(Date.now() / 1000);
			for (const [key, expiry] of seenNoncesRef.current) {
				if (expiry <= nowSeconds) seenNoncesRef.current.delete(key);
			}
			const replayKey = `${incomingKeyId}:${nonce ?? reconstructedBase}`;
			if (seenNoncesRef.current.has(replayKey)) {
				return fail("Replayed signature: this nonce was already accepted", {
					keyId: incomingKeyId,
					algorithm: trustedKey.algorithm,
					created,
					expires,
					nonce,
					agentDirectoryUrl: cleanDirectoryUrl,
					coveredComponents: components,
				});
			}
			seenNoncesRef.current.set(replayKey, expires);

			const success: WebBotAuthVerificationResult = {
				valid: true,
				reason: `Verified RFC 9421 ${trustedKey.algorithm} signature for keyid "${incomingKeyId.slice(0, 12)}…"`,
				keyId: incomingKeyId,
				algorithm: trustedKey.algorithm,
				agentDirectoryUrl: cleanDirectoryUrl,
				created,
				expires,
				nonce,
				coveredComponents: components,
				verifiedAt,
			};
			setLastVerification(success);
			return success;
		},
		[],
	);

	const authenticatedFetch = useCallback(
		async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
			const request = input instanceof Request ? input : null;
			const target = new URL(
				request ? request.url : input.toString(),
				document.baseURI,
			);

			// Never send the agent signature to an origin that wasn't approved
			const origins = allowedOrigins ?? [window.location.origin];
			if (!origins.includes(target.origin)) {
				return window.fetch(input, init);
			}

			const signed = await signRequest(target.toString(), {
				method: init?.method ?? request?.method ?? "GET",
			});
			// Passing `headers` to fetch replaces a Request's own, so start from them
			const mergedHeaders = new Headers(init?.headers ?? request?.headers);
			mergedHeaders.set("Signature-Agent", signed.headers["Signature-Agent"]);
			mergedHeaders.set("Signature-Input", signed.headers["Signature-Input"]);
			mergedHeaders.set("Signature", signed.headers.Signature);

			return window.fetch(input, {
				...init,
				headers: mergedHeaders,
			});
		},
		[allowedOrigins, signRequest],
	);

	const policyDecision = derivePolicyDecision(detection);

	return {
		ready,
		secureContext,
		error,
		algorithm,
		keyId,
		agentDirectoryUrl,
		directory,
		lastSigned,
		lastVerification,
		policyDecision,
		rotateKeyPair,
		clearResults,
		signRequest,
		verifyHeaders,
		authenticatedFetch,
	};
}

// Deliberately ignores local verification results (see the hook's doc comment)
function derivePolicyDecision(
	detection: WebBotAuthOptions["detection"],
): WebBotAuthPolicyDecision {
	if (!detection || detection.verdict === "human") {
		return "allow-human";
	}
	if (detection.verdict === "uncertain") {
		return "step-up-required";
	}
	return "block-unverified-agent";
}

async function generateWebBotKeyMaterial(): Promise<ActiveKeyMaterial> {
	const subtle = window.crypto.subtle;

	// Prefer Ed25519 per RFC 9421 & Web Bot Auth draft; fall back to ECDSA P-256
	try {
		const pair = (await subtle.generateKey({ name: "Ed25519" }, true, [
			"sign",
			"verify",
		])) as CryptoKeyPair;
		const exported = await subtle.exportKey("jwk", pair.publicKey);
		const keyId = await computeJwkThumbprint(exported);
		return {
			keyId,
			algorithm: "ed25519",
			privateKey: pair.privateKey,
			publicKey: pair.publicKey,
			publicJwk: {
				kty: exported.kty ?? "OKP",
				crv: exported.crv ?? "Ed25519",
				x: exported.x,
				kid: keyId,
				use: "sig",
				alg: "EdDSA",
			},
		};
	} catch {
		const pair = await subtle.generateKey(
			{ name: "ECDSA", namedCurve: "P-256" },
			true,
			["sign", "verify"],
		);
		const exported = await subtle.exportKey("jwk", pair.publicKey);
		const keyId = await computeJwkThumbprint(exported);
		return {
			keyId,
			algorithm: "ecdsa-p256-sha256",
			privateKey: pair.privateKey,
			publicKey: pair.publicKey,
			publicJwk: {
				kty: exported.kty ?? "EC",
				crv: exported.crv ?? "P-256",
				x: exported.x,
				y: exported.y,
				kid: keyId,
				use: "sig",
				alg: "ES256",
			},
		};
	}
}

/**
 * RFC 7638 JWK SHA-256 Thumbprint computation (lexicographically sorted required keys).
 */
async function computeJwkThumbprint(jwk: JsonWebKey): Promise<string> {
	let canonical: string;
	if (jwk.kty === "OKP") {
		canonical = JSON.stringify({
			crv: jwk.crv,
			kty: jwk.kty,
			x: jwk.x,
		});
	} else {
		canonical = JSON.stringify({
			crv: jwk.crv,
			kty: jwk.kty,
			x: jwk.x,
			y: jwk.y,
		});
	}
	const digest = await window.crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(canonical),
	);
	return bytesToBase64Url(new Uint8Array(digest));
}

function buildSignatureParams(params: {
	components: string[];
	created: number;
	expires: number;
	nonce: string;
	keyId: string;
	algorithm: WebBotAuthAlgorithm;
	tag: string;
}): string {
	const list = params.components.map((c) => `"${c}"`).join(" ");
	return `(${list});created=${params.created};expires=${params.expires};nonce="${params.nonce}";keyid="${params.keyId}";alg="${params.algorithm}";tag="${params.tag}"`;
}

/**
 * RFC 9421 §2.5 Canonical Signature Base Builder.
 */
function buildSignatureBase(input: {
	components: string[];
	values: Record<string, string>;
	signatureParams: string;
}): string {
	const lines: string[] = [];
	for (const comp of input.components) {
		const val = input.values[comp] ?? "";
		lines.push(`"${comp}": ${val}`);
	}
	lines.push(`"@signature-params": ${input.signatureParams}`);
	return lines.join("\n");
}

async function signBytes(
	privateKey: CryptoKey,
	algorithm: WebBotAuthAlgorithm,
	payload: Uint8Array<ArrayBuffer>,
): Promise<ArrayBuffer> {
	if (algorithm === "ed25519") {
		return window.crypto.subtle.sign({ name: "Ed25519" }, privateKey, payload);
	}
	return window.crypto.subtle.sign(
		{ name: "ECDSA", hash: "SHA-256" },
		privateKey,
		payload,
	);
}

async function verifyBytes(
	publicKey: CryptoKey,
	algorithm: WebBotAuthAlgorithm,
	signature: Uint8Array<ArrayBuffer>,
	payload: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
	try {
		if (algorithm === "ed25519") {
			return await window.crypto.subtle.verify(
				{ name: "Ed25519" },
				publicKey,
				signature,
				payload,
			);
		}
		return await window.crypto.subtle.verify(
			{ name: "ECDSA", hash: "SHA-256" },
			publicKey,
			signature,
			payload,
		);
	} catch {
		return false;
	}
}

interface ParsedSignatureInput {
	label: string;
	signatureParams: string;
	components: string[];
	created?: number;
	expires?: number;
	nonce?: string;
	keyId?: string;
	alg?: WebBotAuthAlgorithm;
	tag?: string;
}

function parseSignatureInput(header: string): ParsedSignatureInput | null {
	const eqIdx = header.indexOf("=");
	if (eqIdx <= 0) return null;

	const label = header.slice(0, eqIdx).trim();
	const signatureParams = header.slice(eqIdx + 1).trim();

	const parenMatch = signatureParams.match(/^\(([^)]*)\)(.*)$/);
	if (!parenMatch) return null;

	const rawComponents = parenMatch[1].trim();
	const rawParams = parenMatch[2];

	const components: string[] = [];
	for (const match of rawComponents.matchAll(/"([^"]+)"/g)) {
		components.push(match[1]);
	}
	if (components.length === 0) return null;

	const result: ParsedSignatureInput = {
		label,
		signatureParams,
		components,
	};

	for (const part of rawParams.split(";")) {
		const trimmed = part.trim();
		if (!trimmed) continue;
		const [k, ...rest] = trimmed.split("=");
		const key = k.trim();
		const rawVal = rest.join("=").trim();
		const unquoted = unquoteStructuredString(rawVal);

		if (key === "created") {
			const num = Number.parseInt(rawVal, 10);
			if (!Number.isNaN(num)) result.created = num;
		} else if (key === "expires") {
			const num = Number.parseInt(rawVal, 10);
			if (!Number.isNaN(num)) result.expires = num;
		} else if (key === "nonce") {
			result.nonce = unquoted;
		} else if (key === "keyid") {
			result.keyId = unquoted;
		} else if (key === "alg") {
			if (unquoted === "ed25519" || unquoted === "ecdsa-p256-sha256") {
				result.alg = unquoted;
			}
		} else if (key === "tag") {
			result.tag = unquoted;
		}
	}

	return result;
}

function parseSignatureBytes(
	header: string,
	expectedLabel: string,
): Uint8Array<ArrayBuffer> | null {
	const prefix = `${expectedLabel}=`;
	if (!header.startsWith(prefix)) return null;
	const value = header.slice(prefix.length).trim();
	const match = value.match(/^:([A-Za-z0-9+/=]+):$/);
	if (!match) return null;
	try {
		return base64ToBytes(match[1]);
	} catch {
		return null;
	}
}

function quoteStructuredString(value: string): string {
	const trimmed = value.trim();
	if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
		return trimmed;
	}
	return `"${trimmed.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function unquoteStructuredString(value: string): string {
	const trimmed = value.trim();
	if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
		return trimmed.slice(1, -1);
	}
	return trimmed;
}

function generateRandomNonce(byteLength: number): string {
	const bytes = new Uint8Array(byteLength);
	window.crypto.getRandomValues(bytes);
	return bytesToBase64Url(bytes);
}

function bytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i++) {
		binary += String.fromCharCode(bytes[i]);
	}
	return window.btoa(binary);
}

function bytesToBase64Url(bytes: Uint8Array): string {
	return bytesToBase64(bytes)
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/g, "");
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
	const binary = window.atob(base64);
	const buffer = new ArrayBuffer(binary.length);
	const bytes = new Uint8Array(buffer);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}
