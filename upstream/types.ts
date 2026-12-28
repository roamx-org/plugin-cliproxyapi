import type { Api, Model } from "@earendil-works/pi-roam/v1";

export type ThinkingLevelMap = NonNullable<Model<Api>["thinkingLevelMap"]>;

export type InputModality = "text" | "image";

export interface ProviderModelOverride {
	reasoning?: boolean;
	contextWindow?: number;
	maxTokens?: number;
}

export type ProviderModelOverrides = Record<string, ProviderModelOverride>;
/** Which context window the Codex GPT families publish (see `codexContextWindow`). */
export type ContextWindowMode = "canonical" | "full";

export interface ModelsDevReasoningOption {
	type?: string;
	values?: string[];
}

export interface ModelsDevMetadata {
	id: string;
	/** models.dev provider key retained for owner-hint matching. */
	sourceProvider?: string;
	name?: string;
	reasoning?: boolean;
	reasoning_options?: ModelsDevReasoningOption[];
	canonical_model_id?: string;
	modalities?: {
		input?: string[];
		output?: string[];
	};
	limit?: {
		context?: number;
		output?: number;
	};
	cost?: {
		input?: number;
		output?: number;
		cache_read?: number;
		cache_write?: number;
		tiers?: Array<{
			input?: number;
			output?: number;
			cache_read?: number;
			cache_write?: number;
			tier?: {
				type?: string;
				size?: number;
			};
		}>;
	};
}

export type ModelsDevCatalog = Record<string, ModelsDevMetadata>;

export interface ProviderModelConfigLike {
	id: string;
	name: string;
	reasoning: boolean;
	api?: Api;
	baseUrl?: string;
	compat?: Model<Api>["compat"];
	thinkingLevelMap?: ThinkingLevelMap;
	input: InputModality[];
	cost: {
		input: number;
		output: number;
		cacheRead: number;
		cacheWrite: number;
		tiers?: Array<{
			inputTokensAbove: number;
			input: number;
			output: number;
			cacheRead: number;
			cacheWrite: number;
		}>;
	};
	contextWindow: number;
	maxTokens: number;
}
