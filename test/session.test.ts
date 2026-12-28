// A real session answering through a gateway: its worker takes the model's definition and each request's key from the
// server and asks the gateway itself.

import assert from "node:assert/strict";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	sessionOf,
	sleep,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner as machineOwner, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { GatewayKind } from "../contract.ts";
import { ANSWER, fakeGateway, fakeModelsDev, KEY } from "./fake-gateway.ts";
import { pluginCopy } from "./plugin-copy.ts";

it("answers through the gateway, on the Completions and the Messages API", async (t) => {
	const plugin = await pluginCopy();
	t.after(() => plugin.remove());
	t.after(fakeModelsDev({ up: true }));
	const gateway = await fakeGateway();
	t.after(() => gateway.close());
	const server = await testServer({ plugins: [plugin.dir] }, context);
	t.after(() => server.close(context));
	const owner = await machineOwner(server, context);
	const by = { kind: "person", person: owner.person } as const;
	const { pi, provider } = await server.host.root(async (ctx) => {
		const secrets = await ctx.get(Secrets, {});
		// A new Pi seeds its key vault after its start.
		while (!(await secrets.seal({ value: new Uint8Array(1) }, ctx).then(Boolean, () => false))) await sleep(20, ctx);
		const signIns = await ctx.get(CredentialSignIns, { person: owner.person });
		const attempt = await signIns.hold({ flow: flowOf(GatewayKind), credential: { type: "api_key", key: KEY } }, ctx);
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const input = { baseUrl: gateway.baseUrl, attempt };
		const { thing } = await makeThing(things, GatewayKind, { workspace: pi, name: "Gateway", input, by }, ctx);
		return { pi, provider: thing as ProviderId };
	}, context);
	await server.host.root(
		async (ctx) => {
			const ref = await ctx.get(GatewayKind.contract, { workspace: pi, thing: provider as never });
			await until(ref.modelsRefreshedAt, ({ kind }) => kind === "refreshed", within("the models", ctx));
		},
		context,
		{ principal: owner },
	);
	for (const [model, path] of [
		["house-model", "/v1/chat/completions"],
		["claude-opus-5-6", "/v1/messages"],
	] as const) {
		const session = await server.host.root(async (ctx) => {
			const choice = { provider, model: model as ModelId, thinking: "low" } as const;
			const made = await makeWorkspace(
				await ctx.get(Things, {}),
				SessionWorkspace,
				{ workspace: pi, name: model, input: { model: choice }, by },
				ctx,
			);
			return sessionOf(made.workspace);
		}, context);
		await server.host.root(
			async (ctx) => {
				const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
				const [row] = (await until(list.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
				const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
				const main = (await until(agent.main, (key) => key !== null, within("the conversation", ctx)))!;
				const feed = await ctx.get(AgentConversation, { session, conversation: main });
				await withTicks(feed, "send")!.submit({ parts: ["Hi"], whenBusy: "steer", requestId: uuidv7() }, ctx);
				await until(
					withTicks(feed, "read")!.view,
					(view) => JSON.stringify(view).includes(ANSWER),
					within(`${model}'s answer`, ctx),
				);
			},
			context,
			{ principal: owner },
		);
		const request = gateway.seen.find((one) => one.path.split("?")[0] === path);
		assert.ok(request !== undefined, `${model} asked at ${path}`);
		assert.equal(JSON.parse(request.body).model, model);
		assert.equal(request.headers.authorization, `Bearer ${KEY}`);
	}
	assert.deepEqual(server.errors, []);
});
