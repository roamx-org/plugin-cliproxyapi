// The gateway kind's request code on a session's worker: pi-ai's, by each model's API (`gatewayProvider`), with the two
// things CLIProxyAPI needs of its own: Claude requests go to the root without `/v1` (pi-ai adds `/v1/messages`), and
// Responses function tools say `strict: null`, which keeps their optional arguments optional.

import type { Api, Model, Provider } from "@earendil-works/pi-roam/v1";
import {
	anthropicMessagesApi,
	openAICompletionsApi,
	openAIResponsesApi,
	type ProviderStreams,
	type StreamOptions,
} from "@earendil-works/pi-roam/v1/worker";
import { PROVIDER_TYPE } from "./provider-type.ts";

const FACTORIES = {
	"openai-completions": openAICompletionsApi,
	"openai-responses": openAIResponsesApi,
	"anthropic-messages": anthropicMessagesApi,
} as const satisfies Record<string, () => ProviderStreams>;

type GatewayApi = keyof typeof FACTORIES;

/** The request code; `factories` stands in for pi-ai's in a test. */
export function gatewayProvider(factories: Record<GatewayApi, () => ProviderStreams> = FACTORIES): Provider {
	const made = new Map<string, ProviderStreams>();
	const streams = (api: Api): ProviderStreams => {
		const known = made.get(api);
		if (known !== undefined) return known;
		if (!Object.hasOwn(factories, api)) throw new Error(`cliproxyapi: no request code for the API ${api}`);
		const streams = factories[api as GatewayApi]();
		made.set(api, streams);
		return streams;
	};
	return {
		id: PROVIDER_TYPE,
		name: "CLIProxyAPI",
		auth: { apiKey: { name: "API key", resolve: async () => undefined } },
		chatApis: Object.keys(factories) as Api[],
		getModels: () => [],
		stream: (model, context, options) =>
			streams(model.api).stream(addressed(model), context, withNullStrict(model, options)),
		streamSimple: (model, context, options) =>
			streams(model.api).streamSimple(addressed(model), context, withNullStrict(model, options)),
	};
}

/** `model` at the address its API's client takes. */
export function addressed<A extends Api>(model: Model<A>): Model<A> {
	if (model.api !== "anthropic-messages") return model;
	return { ...model, baseUrl: model.baseUrl.replace(/\/+$/, "").replace(/\/v1$/, "") };
}

/** `options` whose payload hook, after the caller's own, writes `strict: null` on a Responses request's functions. */
function withNullStrict<O extends StreamOptions>(model: Model<Api>, options: O | undefined): O | undefined {
	if (model.api !== "openai-responses") return options;
	const asked = options?.onPayload;
	const onPayload: StreamOptions["onPayload"] = async (payload, sent) => {
		const changed = await asked?.(payload, sent);
		return nullStrict(changed === undefined ? payload : changed);
	};
	// A spread of `O` widens to its fields; `onPayload` is one of a stream's options.
	return { ...options, onPayload } as O;
}

/** `payload` with `strict: null` on each function tool. */
export function nullStrict(payload: unknown): unknown {
	if (!isRecord(payload) || !Array.isArray(payload.tools)) return payload;
	return {
		...payload,
		tools: payload.tools.map((tool: unknown) =>
			isRecord(tool) && tool.type === "function" ? { ...tool, strict: null } : tool,
		),
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
