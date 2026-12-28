// A stand-in CLIProxyAPI on a loopback port, and models.dev's answer in this process (`fakeModelsDev`).

import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

export const KEY = "sk-gateway-test-key";

export type Seen = { readonly path: string; readonly headers: IncomingHttpHeaders; readonly body: string };

export type FakeGateway = {
	readonly baseUrl: string;
	/** Every request so far. */
	readonly seen: Seen[];
	/** What the next answers are made from. */
	readonly state: {
		models: { id: string; owned_by: string }[];
		status: number;
		/** Awaited before the model list is answered. */
		gate?: Promise<void>;
	};
	close(): Promise<void>;
};

export const MODELS = [
	{ id: "claude-opus-5-6", owned_by: "anthropic" },
	{ id: "gpt-6.3-astra", owned_by: "openai" },
	{ id: "house-model", owned_by: "someone" },
];

/** What every completion says. */
export const ANSWER = "Hello from the gateway.";

const ANSWERS: Record<string, readonly (object | string)[]> = {
	"/v1/chat/completions": [
		{ id: "c1", choices: [{ index: 0, delta: { role: "assistant", content: ANSWER }, finish_reason: null }] },
		{
			id: "c1",
			choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
			usage: { prompt_tokens: 3, completion_tokens: 5, total_tokens: 8 },
		},
		"[DONE]",
	],
	"/v1/messages": [
		{
			type: "message_start",
			message: {
				id: "m1",
				type: "message",
				role: "assistant",
				model: "claude-opus-5-6",
				content: [],
				stop_reason: null,
				usage: { input_tokens: 3, output_tokens: 0 },
			},
		},
		{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
		{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: ANSWER } },
		{ type: "content_block_stop", index: 0 },
		{ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } },
		{ type: "message_stop" },
	],
};

export async function fakeGateway(): Promise<FakeGateway> {
	const seen: Seen[] = [];
	const state: FakeGateway["state"] = { models: [...MODELS], status: 200 };
	const server = createServer(async (request, response) => {
		let body = "";
		for await (const chunk of request) body += chunk;
		const url = new URL(request.url ?? "/", "http://gateway");
		seen.push({ path: url.pathname + url.search, headers: request.headers, body });
		const answer = (status: number, value: unknown) => {
			response.writeHead(status, { "content-type": "application/json" });
			response.end(JSON.stringify(value));
		};
		if (request.headers.authorization !== `Bearer ${KEY}`) {
			return answer(401, { error: `bad ${request.headers.authorization}` });
		}
		if (state.status !== 200) return answer(state.status, { error: "down" });
		if (url.pathname === "/v1/models" && url.searchParams.has("client_version")) {
			return answer(200, {
				models: [{ slug: "house-model", supported_reasoning_levels: ["low", "high"], context_window: 64_000 }],
			});
		}
		if (url.pathname === "/v1/models") await state.gate;
		if (url.pathname === "/v1/models") return answer(200, { object: "list", data: state.models });
		if (url.pathname === "/v1beta/models") {
			return answer(200, {
				models: [
					{
						name: "models/claude-opus-5-6",
						inputTokenLimit: 400_000,
						outputTokenLimit: 64_000,
						supportedInputModalities: ["TEXT", "IMAGE"],
					},
				],
			});
		}
		const events = ANSWERS[url.pathname];
		if (events !== undefined) {
			response.writeHead(200, { "content-type": "text/event-stream" });
			for (const event of events) {
				const name = typeof event === "object" && "type" in event ? `event: ${event.type}\n` : "";
				response.write(`${name}data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`);
			}
			return response.end();
		}
		return answer(404, { error: "none" });
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
		seen,
		state,
		close: () =>
			new Promise((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
}

export const CATALOG = {
	anthropic: {
		models: {
			"claude-opus-5-6": {
				id: "claude-opus-5-6",
				name: "Claude Opus 5.6",
				reasoning: true,
				reasoning_options: [{ type: "effort", values: ["low", "medium", "high", "max"] }],
				modalities: { input: ["text", "image"] },
				limit: { context: 1_000_000, output: 128_000 },
				cost: { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25 },
			},
		},
	},
	openai: {
		models: {
			"gpt-6.3-astra": {
				id: "gpt-6.3-astra",
				name: "GPT-6.3 Astra",
				reasoning: true,
				modalities: { input: ["text"] },
				limit: { context: 1_050_000, output: 128_000 },
				cost: { input: 2, output: 10 },
			},
		},
	},
};

/** Answers models.dev in this process, `state.up` false: it fails; the rest of `fetch` stays. Answers the undo. */
export function fakeModelsDev(state: { up: boolean }): () => void {
	const real = globalThis.fetch;
	globalThis.fetch = async (input, init) => {
		const url = input instanceof Request ? input.url : String(input);
		if (!url.startsWith("https://models.dev/")) return real(input, init);
		return state.up ? Response.json(CATALOG) : new Response("down", { status: 503 });
	};
	return () => {
		globalThis.fetch = real;
	};
}
