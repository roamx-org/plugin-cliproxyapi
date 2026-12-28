// A gateway's settings: their schemas, their defaults and the one rule for its address. Data only: every facet
// imports it.

import { arr, bool, int, map, nul, obj, oneOf, opt, type Static, str, union } from "@earendil-works/pi-roam/v1";

/** A model id or a models.dev key, as a settings record names it. */
const Name = str({ min: 1, max: 300 });

/** What a person fixes of one model, over what the gateway and models.dev say. */
export const ModelOverride = obj({
	reasoning: opt(bool()),
	contextWindow: opt(int({ min: 1, max: 100_000_000 })),
	maxTokens: opt(int({ min: 1, max: 100_000_000 })),
});

/**
 * How models are read and described, all but the address: plain headers sent with every request, whether models.dev is
 * asked, the models.dev provider used for a model nothing else matches (`null`: none), whether the Codex GPT families
 * keep pi's conservative context windows (`canonical`) or publish the whole one (`full`), models.dev keys by model id
 * (`modelAliases`), overrides by model id, and the Responses models sent grammar tools.
 */
const Described = {
	headers: map(str({ max: 8000 })),
	modelsDev: bool(),
	metadataFallbackProvider: union([Name, nul()]),
	contextWindow: oneOf("canonical", "full"),
	modelAliases: map(Name),
	modelOverrides: map(ModelOverride),
	grammarToolModels: arr(Name),
};

/**
 * The models a gateway offers, by id, of those it lists; none: all of them. An id it doesn't list now stays, for when it
 * does again.
 */
export const Scope = arr(Name);

/** The models a gateway offers (see `Scope`). */
export type Scope = Static<typeof Scope>;

/** Whether `scope` offers model `model`. */
export function inScope(scope: Scope, model: string): boolean {
	return scope.length === 0 || scope.includes(model);
}

/** A gateway's settings: its address (`normalizeBaseUrl`'s) and how its models are described (see `Described`). */
export const GatewaySettings = obj({ baseUrl: str({ max: 2000 }), ...Described });

/** A gateway's settings (see `GatewaySettings`). */
export type GatewaySettings = Static<typeof GatewaySettings>;

/** A change of a gateway's settings: each field given replaces the one there, the others stay. */
export const GatewaySettingsPatch = obj({
	baseUrl: opt(str({ min: 1, max: 2000 })),
	headers: opt(Described.headers),
	modelsDev: opt(Described.modelsDev),
	metadataFallbackProvider: opt(Described.metadataFallbackProvider),
	contextWindow: opt(Described.contextWindow),
	modelAliases: opt(Described.modelAliases),
	modelOverrides: opt(Described.modelOverrides),
	grammarToolModels: opt(Described.grammarToolModels),
});

/** A change of a gateway's settings (see `GatewaySettingsPatch`). */
export type GatewaySettingsPatch = Static<typeof GatewaySettingsPatch>;

/** A new gateway's settings, its address still to be given. */
export const DEFAULT_SETTINGS: GatewaySettings = {
	baseUrl: "",
	headers: {},
	modelsDev: true,
	metadataFallbackProvider: "openrouter",
	contextWindow: "canonical",
	modelAliases: {},
	modelOverrides: {},
	grammarToolModels: [],
};

/** CLIProxyAPI's own default address. */
export const DEFAULT_ADDRESS = "http://localhost:8317/v1";

/**
 * `address` as a gateway's OpenAI-compatible root: http or https, no sign-in, query or fragment in it, no trailing
 * slash, `/v1` added when it names a host alone; `undefined` when it is no such address.
 */
export function normalizeBaseUrl(address: string): string | undefined {
	const url = URL.parse(address.trim());
	if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) return undefined;
	if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return undefined;
	const path = url.pathname.replace(/\/+$/, "");
	return `${url.origin}${path === "" ? "/v1" : path}`;
}
