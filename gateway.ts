// One gateway on the server (`Gateway`), shared by everyone holding its thing: its stored values, its key, its checks
// and the models it offers now.
//
// The key is bound to the address it was given for (`Login.baseUrl`). While the settings name another address there is
// no usable sign-in: nothing is sent, and `auth` always answers the key with its own address.
//
// Checks run one at a time: as the object goes live when the saved models are older than four hours, then every four
// hours while it is held, at once after a change of the settings or the sign-in, and by Refresh. A failed one keeps
// the models and is tried again after a quarter of an hour. An answer counts only while the address and the key it was
// asked with are still the ones in effect.

import {
	type Context,
	type Ctx,
	epochOf,
	type FacetHost,
	method,
	nul,
	obj,
	oneOf,
	type PersonId,
	type PiRoamPrincipal,
	PluginError,
	reportError,
	type Static,
	str,
	union,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	DEFAULT_PROMPT_CACHE,
	ModelCatalog,
	ModelId,
	type ModelInfo,
	ModelsRefreshedAt,
	PromptCache,
	ProviderId,
	RequestAuth,
} from "@earendil-works/pi-roam/v1/providers";
import { saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import {
	CheckSchedule,
	ModelRows,
	modelDefinition,
	modelInfo,
	modelRows,
	redactedAnswer,
} from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { GatewayKind, GatewayReport, ListedModels } from "./contract.ts";
import { messages } from "./messages.ts";
import type { MetadataCatalog } from "./metadata.ts";
import { cliproxyapiPlugin } from "./plugin.ts";
import { DEFAULT_SETTINGS, GatewaySettings, inScope, Scope } from "./settings.ts";
import { describe, keptMatches, type Matched, matchModels, NOTHING_MATCHED, plain, Sources } from "./sources.ts";
import { fetchCpaModelLimits, fetchCpaModels } from "./upstream/cpa.ts";

/** How long checked models are used before the gateway is asked again. */
const REFRESH_MS = 4 * 60 * 60_000;

/** How soon a failed check is tried again. */
const RETRY_MS = 15 * 60_000;

/** How long the gateway has for each answer. */
const GATEWAY_MS = 15_000;

/** The key in Secrets (`token`) and the address it was given for. */
const Login = obj({ token: str(), baseUrl: str() });
export type Login = Static<typeof Login>;

export const SettingsValue = cliproxyapiPlugin.thingValue(GatewayKind, "settings", {
	version: 1,
	schema: GatewaySettings,
	empty: DEFAULT_SETTINGS,
});
export const LoginValue = cliproxyapiPlugin.thingValue(GatewayKind, "login", {
	version: 1,
	schema: union([Login, nul()]),
	empty: null,
});
export const SourcesValue = cliproxyapiPlugin.thingValue(GatewayKind, "sources", {
	version: 1,
	schema: union([Sources, nul()]),
	empty: null,
});
/** A value of its own, not a field of the settings: gateways made before it keep theirs as they are. */
export const ScopeValue = cliproxyapiPlugin.thingValue(GatewayKind, "scope", {
	version: 1,
	schema: Scope,
	empty: [],
});
export const PromptCacheValue = cliproxyapiPlugin.thingValue(GatewayKind, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** One gateway (see the file's head). Server code of this plugin only. */
export const Gateway = cliproxyapiPlugin.local("gateway-object", {
	version: 2,
	params: { provider: ProviderId },
	members: {
		rows: ModelRows,
		status: oneOf("signedIn", "signInAgain"),
		catalog: ModelCatalog,
		refreshedAt: ModelsRefreshedAt,
		report: GatewayReport,
		/** Every model the gateway lists; the other members have the ones in its scope only. */
		listed: ListedModels,
		/** Model `model` as pi-ai's definition (`null`: not offered). */
		definition: method(obj({ model: ModelId }), unknown()),
		/** One request's key, headers and address; refused without a usable sign-in. */
		auth: method(obj({}), RequestAuth),
		/** Checks the gateway now; refused with why when it fails. */
		refresh: method(obj({})),
	},
});

/** Why the last checks failed. */
type Problems = { readonly gateway: string | null; readonly metadata: string | null };

/** What a check came to. */
type Outcome =
	| { readonly kind: "done" }
	| { readonly kind: "signedOut" }
	| { readonly kind: "superseded" }
	| { readonly kind: "failed"; readonly reason: string };

const NO_MODELS: ModelInfo[] = [];
const NONE_LISTED: ListedModels = [];

/** Serves `Gateway` on `host`, its checks reading models.dev through `metadata`. */
export function serveGateway(host: FacetHost<PiRoamPrincipal>, metadata: MetadataCatalog): void {
	host.serve(Gateway, ({ provider }, self) => {
		const thing = provider as Parameters<typeof SettingsValue.at>[1];
		const settings = SettingsValue.at(self, thing);
		const login = LoginValue.at(self, thing);
		const sources = SourcesValue.at(self, thing);
		const scope = ScopeValue.at(self, thing);
		const secrets = self.get(Secrets, {});
		const problems = self.writable<Problems>({ gateway: null, metadata: null });
		const schedule = new CheckSchedule();

		/** The sign-in for the address in the settings now; `null`: none. */
		const usable = (): Login | null => {
			const now = login.value.value;
			return now !== null && now.baseUrl === settings.value.value.baseUrl ? now : null;
		};
		const keyOf = (of: Login, context: Context) =>
			withSecret(secrets, { thing: provider, token: of.token }, keyFrom, context);

		const described = self.derive([settings.value, sources.value, scope.value], ([now, saved, chosen]) => {
			// Another address's models are never shown under this one.
			if (saved === null || saved.baseUrl !== now.baseUrl) return null;
			const { models, stats } = describe(saved, now);
			const offered = models.filter(({ id }) => inScope(chosen, id));
			return {
				listed: models
					.map(({ id, name }) => ({ model: id, name }))
					.sort((a, b) => a.name.localeCompare(b.name) || a.model.localeCompare(b.model)),
				infos: offered.map(modelInfo),
				definitions: Object.fromEntries(offered.map((model) => [model.id, modelDefinition(model)])),
				total: stats.total,
				enriched: stats.enriched,
				unmatched: stats.unmatchedModelIds,
				checkedAt: saved.checkedAt,
				metadataAt: saved.metadataAt,
			};
		});

		/** Counts the changes of the settings and the sign-in: a check that one overtook is followed by another at once. */
		let changes = 0;
		const checkOnce = async (context: Ctx<PiRoamPrincipal>, fresh: boolean): Promise<Outcome> => {
			const started = changes;
			const nextIn = (ms: number) => schedule.dueIn(changes === started ? ms : 0);
			const of = usable();
			if (of === null) return { kind: "signedOut" };
			const asked = settings.value.value;
			const signal = context.abortSignal;
			let key = "";
			try {
				key = await keyOf(of, context);
				const headers = requestHeaders(asked, key);
				const limitsAnswer = fetchCpaModelLimits(asked.baseUrl, headers, GATEWAY_MS, signal).catch(() => undefined);
				const models = await fetchCpaModels(asked.baseUrl, headers, GATEWAY_MS, signal);
				const limits = await limitsAnswer;
				const saved = sources.value.value;
				const last = saved !== null && saved.baseUrl === asked.baseUrl ? saved : null;
				// A gateway whose upstream sign-ins are all out for a moment lists nothing: the models stay.
				if (models.length === 0 && last !== null && last.models.length > 0) {
					throw new Error("the gateway listed no models; the last ones are kept");
				}
				let matched: Matched = NOTHING_MATCHED;
				let metadataProblem: string | null = null;
				if (asked.modelsDev) {
					try {
						const { catalog, at } = await metadata.read(fresh);
						matched = matchModels(models, catalog, asked, at);
					} catch (error) {
						metadataProblem = textOf(error);
						matched = last === null ? NOTHING_MATCHED : keptMatches(models, last);
					}
				}
				signal?.throwIfAborted();
				if (usable()?.token !== of.token || settings.value.value.baseUrl !== asked.baseUrl) {
					return { kind: "superseded" };
				}
				const next: Sources = plain({
					baseUrl: asked.baseUrl,
					checkedAt: Date.now(),
					models,
					limits: limits ?? last?.limits ?? {},
					...matched,
				});
				await sources.update(() => next, context);
				problems.set({ gateway: null, metadata: metadataProblem });
				// models.dev alone failing is tried again as soon as a failed check.
				nextIn(metadataProblem === null ? REFRESH_MS : RETRY_MS);
				return { kind: "done" };
			} catch (error) {
				if (signal?.aborted === true) throw error;
				const reason = redactedAnswer(textOf(error), key);
				problems.set({ ...problems.value, gateway: reason });
				nextIn(RETRY_MS);
				return { kind: "failed", reason };
			}
		};
		let line: Promise<unknown> = Promise.resolve();
		/** `checkOnce` after the checks asked for before; `fresh`: models.dev asked again too. */
		const check = (context: Ctx<PiRoamPrincipal>, fresh: boolean): Promise<Outcome> => {
			const run = line.then(() => checkOnce(context, fresh));
			line = run.catch(() => {});
			return run;
		};

		const changed = () => {
			changes++;
			schedule.dueAt(0);
		};
		// A routine's first call gives the value there already: no change.
		let settingsSeen = false;
		self.on(settings.value, async () => {
			if (settingsSeen) changed();
			settingsSeen = true;
		});
		let loginSeen = false;
		self.on(login.value, async () => {
			if (loginSeen) changed();
			loginSeen = true;
		});
		self.onLive((ctx) => {
			const saved = sources.value.value;
			const current = saved !== null && saved.baseUrl === settings.value.value.baseUrl;
			schedule.dueAt(current ? saved.checkedAt + REFRESH_MS : 0);
			return schedule.run(async () => {
				// Moved first: a change during the check makes the next one due at once.
				schedule.dueAt(Number.POSITIVE_INFINITY);
				const outcome = await check(ctx, false);
				if (outcome.kind === "failed") {
					reportError("cliproxyapi: the gateway's models were not refreshed", outcome.reason, ctx);
				}
			}, ctx);
		});

		return {
			rows: modelRows(
				self,
				self.derive([described], ([now]) => now?.infos ?? NO_MODELS),
			),
			status: self.derive([settings.value, login.value], ([now, key]) =>
				key !== null && key.baseUrl === now.baseUrl ? "signedIn" : "signInAgain",
			),
			catalog: self.derive(
				[described, problems],
				([now, { gateway }]): ModelCatalog =>
					now === null && gateway !== null
						? { kind: "failed", message: messages.message("notListed"), details: gateway }
						: { kind: "listed" },
			),
			refreshedAt: self.derive(
				[described],
				([now]): ModelsRefreshedAt =>
					now === null ? { kind: "never" } : { kind: "refreshed", at: epochOf(now.checkedAt) },
			),
			report: self.derive([described, problems], ([now, { gateway, metadata: metadataProblem }]) => ({
				total: now?.total ?? 0,
				enriched: now?.enriched ?? 0,
				unmatched: now?.unmatched ?? [],
				metadataAt: now?.metadataAt ?? null,
				problem: gateway,
				metadataProblem,
			})),
			listed: self.derive([described], ([now]) => now?.listed ?? NONE_LISTED),
			definition: async ({ model }) => {
				const definitions = described.value?.definitions;
				return definitions !== undefined && Object.hasOwn(definitions, model) ? definitions[model] : null;
			},
			auth: async (_args, ctx) => {
				const of = usable();
				if (of === null) throw refusal("sign-in-first", messages.message("signInFirst"));
				const now = settings.value.value;
				const key = await keyOf(of, ctx);
				// The key's own address, never the settings' as they may be by now.
				return { auth: { apiKey: key, headers: requestHeaders(now, key), baseUrl: of.baseUrl }, source: "API key" };
			},
			refresh: async (_args, ctx) => {
				const outcome = await check(ctx, true);
				if (outcome.kind === "failed") {
					throw refusal("refresh-failed", messages.message("refreshFailed"), outcome.reason);
				}
				if (outcome.kind === "signedOut") throw refusal("sign-in-first", messages.message("signInFirst"));
				if (outcome.kind === "superseded") throw refusal("address-moved", messages.message("addressMoved"));
				return null;
			},
		};
	});
}

/** The key in the bytes `saveKey` stored. */
function keyFrom(bytes: Uint8Array): string {
	return (JSON.parse(Buffer.from(bytes).toString("utf8")) as { readonly key: string }).key;
}

/** The headers of every request to the gateway: the settings' own, then the key's. */
function requestHeaders(settings: GatewaySettings, key: string): Record<string, string> {
	return { ...settings.headers, Authorization: `Bearer ${key}` };
}

/**
 * Takes `person`'s finished sign-in `attempt` and stores its key for gateway `provider` in Secrets; the token. The
 * caller selects it (`LoginValue`).
 */
export async function saveKey(
	{ person, attempt, provider }: { person: PersonId; attempt: AttemptId; provider: ProviderId },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<string> {
	const { token } = await saveSignInCredential(
		{ person, attempt, flow: flowOf(GatewayKind), thing: provider, binding: "unbound" },
		(credential) => ({ value: { key: (credential as { readonly key: string }).key }, metadata: null }),
		ctx,
	);
	return token;
}

/** A refusal in this plugin's words, `details` the cause's own text. */
export function refusal(code: string, message: ReturnType<typeof messages.message>, details?: string): PluginError {
	return new PluginError(cliproxyapiPlugin.id(code), `cliproxyapi: ${details ?? code}`, {
		message,
		...(details === undefined ? {} : { details }),
	});
}

function textOf(error: unknown): string {
	if (!(error instanceof Error)) return String(error);
	// fetch says "fetch failed"; its cause says why.
	const cause = error.cause instanceof Error ? error.cause.message : "";
	return cause === "" || error.message.includes(cause) ? error.message : `${error.message}: ${cause}`;
}
