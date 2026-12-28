// The request code and the address rule, without a Pi.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { Api, Model } from "@earendil-works/pi-roam/v1";
import { createModels, type ProviderStreams, type StreamOptions } from "@earendil-works/pi-roam/v1/worker";
import { gatewayProvider, nullStrict } from "../requests.ts";
import { normalizeBaseUrl } from "../settings.ts";
import { fakeGateway, KEY } from "./fake-gateway.ts";

/** What one request of API `api` was sent as. */
function sent(api: Api, options?: StreamOptions) {
	let seen: { model: Model<Api>; options: StreamOptions | undefined } | undefined;
	const record = (model: Model<Api>, _context: unknown, given: StreamOptions | undefined) => {
		seen = { model, options: given };
		return undefined;
	};
	const streams = () => ({ stream: record, streamSimple: record }) as unknown as ProviderStreams;
	const provider = gatewayProvider({
		"openai-completions": streams,
		"openai-responses": streams,
		"anthropic-messages": streams,
	});
	const model = { id: "m", api, baseUrl: "http://gw:8317/v1" } as Model<Api>;
	// Handed on as it is: the stand-in reads none of it.
	provider.streamSimple(model, {} as Parameters<typeof provider.streamSimple>[1], options);
	return seen!;
}

it("sends Claude requests to the root, the others to /v1", () => {
	assert.equal(sent("anthropic-messages").model.baseUrl, "http://gw:8317");
	assert.equal(sent("openai-responses").model.baseUrl, "http://gw:8317/v1");
	assert.equal(sent("openai-completions").model.baseUrl, "http://gw:8317/v1");
});

it("writes strict: null on Responses functions, after the caller's own hook", async () => {
	const { options, model } = sent("openai-responses", {
		onPayload: () => ({
			tools: [
				{ type: "function", name: "a", strict: false },
				{ type: "custom", name: "b" },
			],
		}),
	});
	assert.deepEqual(await options!.onPayload!({}, model), {
		tools: [
			{ type: "function", name: "a", strict: null },
			{ type: "custom", name: "b" },
		],
	});
	assert.equal(sent("openai-completions").options?.onPayload, undefined);
	assert.deepEqual(nullStrict({ input: [] }), { input: [] });
});

it("takes an http address, adding /v1 to a host alone", () => {
	assert.equal(normalizeBaseUrl(" http://localhost:8317/ "), "http://localhost:8317/v1");
	assert.equal(normalizeBaseUrl("https://gw.example/proxy/v1/"), "https://gw.example/proxy/v1");
	for (const bad of ["", "localhost:8317", "ftp://x/v1", "http://a:b@x/v1", "http://x/v1?key=1"]) {
		assert.equal(normalizeBaseUrl(bad), undefined, bad);
	}
});

it("reaches the gateway's own path for each API, with its key", async (t) => {
	const gateway = await fakeGateway();
	t.after(() => gateway.close());
	const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
	const model = (api: Api): Model<Api> => ({
		id: api,
		name: api,
		api,
		provider: "cliproxyapi",
		baseUrl: "http://elsewhere.invalid/v1",
		reasoning: false,
		input: ["text"],
		cost,
		contextWindow: 1000,
		maxTokens: 100,
		compat: { supportsStrictMode: false },
	});
	const apis = ["openai-completions", "openai-responses", "anthropic-messages"] as const;
	const models = createModels();
	models.setProvider({
		...gatewayProvider(),
		// As the server's `authorize` answers: the key with its own address.
		auth: {
			apiKey: {
				name: "key",
				resolve: async () => ({
					auth: { apiKey: KEY, headers: { Authorization: `Bearer ${KEY}` }, baseUrl: gateway.baseUrl },
				}),
			},
		},
		getModels: () => apis.map(model),
	});
	const parameters = { type: "object", properties: { a: { type: "string" } } } as never;
	for (const api of apis) {
		const stream = models.streamSimple(
			model(api),
			{
				messages: [{ role: "user", content: "hi", timestamp: 0 }],
				tools: [{ name: "tool", description: "a tool", parameters }],
			},
			{ maxRetries: 0 },
		);
		// The stand-in answers no completion: only what it was sent counts.
		await stream.result();
	}
	assert.deepEqual(
		gateway.seen.map(({ path }) => path.split("?")[0]),
		["/v1/chat/completions", "/v1/responses", "/v1/messages"],
	);
	for (const { headers } of gateway.seen) assert.equal(headers.authorization, `Bearer ${KEY}`);
	assert.equal(JSON.parse(gateway.seen[1]!.body).tools[0].strict, null);
});
