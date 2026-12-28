// What a gateway's models are made from (`Sources`): its own answers and the models.dev entries matched to them, kept
// per gateway so a restart or an outage still lists them; and the models made from them (`describe`). The matching
// needs models.dev's whole catalog, so it runs at a check and only its result is kept.

import {
	type Api,
	arr,
	bool,
	type Model,
	map,
	nul,
	num,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { PROVIDER_TYPE } from "./provider-type.ts";
import type { GatewaySettings } from "./settings.ts";
import type { CpaModel } from "./upstream/cpa.ts";
import { findMetadataMatch } from "./upstream/matching.ts";
import { type BuildProviderModelsStats, buildProviderModels, type MetadataMatches } from "./upstream/provider.ts";
import type { ModelsDevCatalog, ModelsDevMetadata, ProviderModelConfigLike } from "./upstream/types.ts";

const Prices = {
	input: opt(num()),
	output: opt(num()),
	cache_read: opt(num()),
	cache_write: opt(num()),
};

/** A models.dev entry, the fields a model is made from. */
const Metadata = obj({
	id: str(),
	sourceProvider: opt(str()),
	name: opt(str()),
	reasoning: opt(bool()),
	reasoning_options: opt(arr(obj({ type: opt(str()), values: opt(arr(str())) }))),
	canonical_model_id: opt(str()),
	modalities: opt(obj({ input: opt(arr(str())) })),
	limit: opt(obj({ context: opt(num()), output: opt(num()) })),
	cost: opt(
		obj({ ...Prices, tiers: opt(arr(obj({ ...Prices, tier: opt(obj({ type: opt(str()), size: opt(num()) })) }))) }),
	),
});

/** What a gateway's models are made from (see the file's head); `baseUrl` is the address that answered. */
export const Sources = obj({
	baseUrl: str(),
	checkedAt: num(),
	models: arr(
		obj({
			id: str(),
			object: opt(str()),
			owned_by: opt(str()),
			created: opt(num()),
			supported_reasoning_levels: opt(arr(str())),
			context_window: opt(num()),
			max_tokens: opt(num()),
			input_modalities: opt(arr(str())),
		}),
	),
	limits: map(obj({ contextWindow: opt(num()), maxTokens: opt(num()), input: opt(arr(oneOf("text", "image"))) })),
	matches: map(
		obj({
			metadataId: str(),
			method: oneOf(
				"alias",
				"exact",
				"owner-prefix",
				"owner-hint",
				"suffix",
				"normalized-suffix",
				"provider-fallback",
			),
		}),
	),
	metadata: map(Metadata),
	metadataAt: union([num(), nul()]),
});

/** What a gateway's models are made from (see `Sources`). */
export type Sources = Static<typeof Sources>;

/** The part of `Sources` models.dev gives. */
export type Matched = Pick<Sources, "matches" | "metadata" | "metadataAt">;

/** Nothing matched. Never changed. */
export const NOTHING_MATCHED: Matched = { matches: {}, metadata: {}, metadataAt: null };

/** The entries of models.dev's `catalog` that describe `models` under `settings`, fetched at `at`. */
export function matchModels(
	models: readonly CpaModel[],
	catalog: ModelsDevCatalog,
	settings: Pick<GatewaySettings, "modelAliases" | "metadataFallbackProvider">,
	at: number,
): Matched {
	const matches: MetadataMatches = {};
	const metadata: Record<string, Static<typeof Metadata>> = {};
	const keep = (key: string | undefined) => {
		const entry = key !== undefined && Object.hasOwn(catalog, key) ? catalog[key] : undefined;
		if (key !== undefined && entry !== undefined) metadata[key] = slim(entry);
	};
	for (const model of models) {
		const found = findMetadataMatch(model, catalog, settings.modelAliases, settings.metadataFallbackProvider);
		if (found === undefined) continue;
		matches[model.id] = { metadataId: found.metadataId, method: found.method };
		keep(found.metadataId);
		// The thinking levels may be the canonical entry's.
		keep(found.metadata.canonical_model_id);
	}
	return { matches, metadata, metadataAt: at };
}

/** The matches of `last` that still name one of `models`, for a check models.dev didn't answer. */
export function keptMatches(models: readonly CpaModel[], last: Matched): Matched {
	const ids = new Set(models.map(({ id }) => id));
	const matches = Object.fromEntries(Object.entries(last.matches).filter(([id]) => ids.has(id)));
	// By name: `last` may be a whole `Sources`, whose models are not the ones just read.
	return { matches, metadata: last.metadata, metadataAt: last.metadataAt };
}

/** `value` as strict JSON: properties that are `undefined` left out. */
export function plain<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

/** models.dev's `entry` with the fields `Metadata` keeps, each only when it has the type expected (wire input). */
function slim(entry: ModelsDevMetadata): Static<typeof Metadata> {
	const { cost, limit } = entry;
	return plain({
		id: entry.id,
		sourceProvider: text(entry.sourceProvider),
		name: text(entry.name),
		reasoning: typeof entry.reasoning === "boolean" ? entry.reasoning : undefined,
		reasoning_options: Array.isArray(entry.reasoning_options)
			? entry.reasoning_options.map((option) => ({ type: text(option?.type), values: texts(option?.values) }))
			: undefined,
		canonical_model_id: text(entry.canonical_model_id),
		modalities: { input: texts(entry.modalities?.input) },
		limit: { context: positive(limit?.context), output: positive(limit?.output) },
		cost: {
			...prices(cost),
			tiers: Array.isArray(cost?.tiers)
				? cost.tiers.map((tier) => ({
						...prices(tier),
						tier: { type: text(tier?.tier?.type), size: positive(tier?.tier?.size) },
					}))
				: undefined,
		},
	});
}

type PricesLike = { input?: unknown; output?: unknown; cache_read?: unknown; cache_write?: unknown };

function prices(of: PricesLike | undefined) {
	return {
		input: price(of?.input),
		output: price(of?.output),
		cache_read: price(of?.cache_read),
		cache_write: price(of?.cache_write),
	};
}

const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const texts = (value: unknown) =>
	Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : undefined;
const price = (value: unknown) =>
	typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
const positive = (value: unknown) =>
	typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;

/** pi-ai's definitions of the models `sources` lists, as `settings` describe them, and how models.dev matched them. */
export function describe(
	sources: Sources,
	settings: GatewaySettings,
): { readonly models: Model<Api>[]; readonly stats: BuildProviderModelsStats } {
	const { models, stats } = buildProviderModels(
		sources.models,
		sources.metadata,
		sources.matches,
		settings.contextWindow,
		settings.modelOverrides,
		sources.limits,
	);
	const grammar = new Set(settings.grammarToolModels);
	return { models: models.map((model) => definition(model, settings.baseUrl, grammar.has(model.id))), stats };
}

/** `model` as pi-ai's definition, its requests to the gateway at `baseUrl`. */
function definition(model: ProviderModelConfigLike, baseUrl: string, grammar: boolean): Model<Api> {
	const api = model.api ?? "openai-completions";
	return plain({
		...model,
		api,
		provider: PROVIDER_TYPE,
		baseUrl,
		compat: {
			// pi's strict rewrite makes every property required, which breaks tools with optional arguments here.
			supportsStrictMode: false,
			// Effort goes in the top-level `output_config`. Per-message effort stays off: the gateway refuses it.
			...(api === "anthropic-messages" ? { forceAdaptiveThinking: true } : {}),
			...(api === "openai-responses" && grammar ? { supportsOpenAIGrammarTools: true } : {}),
		},
	}) as Model<Api>;
}
