// The gateway kind on a real Pi: Pi Roam's cases for every model provider, then what is this kind's own: what its models
// are made from, that its key only ever goes to the address it was given for, and what outlives an outage.

import assert from "node:assert/strict";
import { after, before, describe, it, type TestContext } from "node:test";
import {
	type Api,
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type Model,
	type PiRoamPrincipal,
	type Reference,
	sleep,
	until,
} from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { ModelDefinitions } from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	ids,
	modelProviderCases,
	type PagePerson,
	Place,
	person,
	TEST_PLACES,
	type TestServer,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { GatewayKind, GatewayKindV1 } from "../contract.ts";
import { type FakeGateway, fakeGateway, fakeModelsDev, KEY } from "./fake-gateway.ts";
import { pluginCopy } from "./plugin-copy.ts";

let plugin: Awaited<ReturnType<typeof pluginCopy>>;
const modelsDev = { up: true };
let restoreFetch: () => void;
before(async () => {
	plugin = await pluginCopy();
	restoreFetch = fakeModelsDev(modelsDev);
});
after(async () => {
	restoreFetch();
	await plugin.remove();
});

type World = Awaited<ReturnType<typeof world>>;

/** A Pi with a place, its people and session, and a gateway that `maker` made there with `key`. */
async function world(t: TestContext, { key = KEY }: { key?: string } = {}) {
	modelsDev.up = true;
	const gateway: FakeGateway = await fakeGateway();
	t.after(() => gateway.close());
	const server: TestServer = await testServer({ plugins: [plugin.dir, TEST_PLACES] }, context);
	t.after(() => server.close(context));
	await vaultReady(server);
	const things = await thingsStore(server.host, context);
	const by = { kind: "plugin", plugin: ids.plugin("test.maker") } as const;
	const workspace = await things.makeWorkspace(
		{ kind: Place.name, workspace: things.pi, name: "Team", input: {}, by },
		context,
	);
	const session = ids.session("s1");
	await things.setRole({ workspace, party: { kind: "agent", session }, role: "editor", source: by, by }, context);
	const maker = await person(server, { name: "Mia", in: [workspace] }, context);
	const reader = await person(server, { name: "Rae", in: [workspace], role: "viewer" }, context);
	const outsider = await person(server, { name: "Oz" }, context);
	const provider = await server.host.root(async (ctx) => {
		const attempt = await finished(maker, key, ctx);
		const { thing } = await makeThing(
			await ctx.get(Things, {}),
			GatewayKind,
			{
				workspace,
				name: "Gateway",
				input: { baseUrl: gateway.baseUrl, attempt },
				by: { kind: "person", person: maker.person },
			},
			ctx,
		);
		return thing as ProviderId;
	}, context);
	return {
		server,
		gateway,
		workspace,
		provider,
		maker,
		reader,
		outsider,
		agent: { kind: "worker", session } as const,
	};
}

/** Waits for the key vault a new Pi seeds after its start: until then Secrets stores nothing. */
async function vaultReady(server: TestServer): Promise<void> {
	await server.host.root(async (ctx) => {
		const secrets = await ctx.get(Secrets, {});
		for (;;) {
			try {
				await secrets.seal({ value: new Uint8Array(1) }, ctx);
				return;
			} catch {
				await sleep(20, ctx);
			}
		}
	}, context);
}

/** A finished sign-in of `who` with `key`, as their page leaves one. */
async function finished(who: PagePerson, key: string, ctx: Ctx<PiRoamPrincipal>) {
	const signIns = await ctx.get(CredentialSignIns, { person: who.person });
	return signIns.hold({ flow: flowOf(GatewayKind), credential: { type: "api_key", key } }, ctx);
}

function holding<T>(
	w: World,
	principal: PiRoamPrincipal,
	fn: (ref: Reference<typeof GatewayKind.contract>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return w.server.host.root(
		async (ctx) =>
			fn(await ctx.get(GatewayKind.contract, { workspace: w.workspace, thing: w.provider as never }), ctx),
		context,
		{ principal },
	);
}

/** Waits until the gateway's models were read once. */
async function listed(w: World) {
	await holding(w, w.maker, (ref) =>
		until(ref.modelsRefreshedAt, ({ kind }) => kind === "refreshed", within("the first check", context)),
	);
}

function definitionOf(w: World, model: string): Promise<Model<Api> | undefined> {
	return w.server.host.root(async (ctx) => {
		const source = (await w.server.host.registry(ModelDefinitions, ctx)).value.get(GatewayKind.name)!.value;
		return (await source.definition(w.provider, model as ModelId, ctx)) as unknown as Model<Api> | undefined;
	}, context);
}

modelProviderCases("a CLIProxyAPI gateway", async (t) => {
	const w = await world(t);
	return { ...w, host: w.server.host, Kind: GatewayKind };
});

describe("a gateway's models", () => {
	it("come from the gateway, its limits and models.dev, each on the API it needs", async (t) => {
		const w = await world(t);
		await listed(w);
		const claude = (await definitionOf(w, "claude-opus-5-6"))!;
		assert.equal(claude.name, "Claude Opus 5.6");
		assert.equal(claude.api, "anthropic-messages");
		assert.deepEqual([claude.contextWindow, claude.maxTokens], [400_000, 64_000], "the gateway's limits win");
		assert.deepEqual(claude.input, ["text", "image"]);
		assert.equal(claude.cost.cacheWrite, 6.25);
		assert.equal(claude.thinkingLevelMap?.xhigh, null);
		assert.deepEqual(claude.compat, { supportsStrictMode: false, forceAdaptiveThinking: true });
		const gpt = (await definitionOf(w, "gpt-6.3-astra"))!;
		assert.equal(gpt.api, "openai-responses");
		assert.equal(gpt.contextWindow, 272_000, "conservative until Full context is on");
		const house = (await definitionOf(w, "house-model"))!;
		assert.equal(house.api, "openai-completions");
		assert.deepEqual([house.reasoning, house.contextWindow], [true, 64_000], "the gateway's capabilities");
		assert.equal(await definitionOf(w, "toString"), undefined);
		await holding(w, w.maker, async (ref, ctx) => {
			const report = await until(ref.report!, ({ total }) => total === 3, within("the report", ctx));
			assert.deepEqual([report.enriched, report.unmatched], [2, ["house-model"]]);
		});
	});

	it("follow a change of the settings", async (t) => {
		const w = await world(t);
		await listed(w);
		await holding(w, w.maker, async (ref, ctx) => {
			await ref.change!(
				{
					contextWindow: "full",
					modelAliases: { "house-model": "openai/gpt-6.3-astra" },
					modelOverrides: { "claude-opus-5-6": { maxTokens: 1000 } },
					grammarToolModels: ["gpt-6.3-astra"],
				},
				ctx,
			);
			await until(ref.report!, ({ enriched }) => enriched === 3, within("the alias", ctx));
		});
		assert.equal((await definitionOf(w, "claude-opus-5-6"))!.maxTokens, 1000);
		const gpt = (await definitionOf(w, "gpt-6.3-astra"))!;
		assert.equal(gpt.contextWindow, 1_050_000);
		assert.deepEqual(gpt.compat, { supportsStrictMode: false, supportsOpenAIGrammarTools: true });
		assert.equal((await definitionOf(w, "house-model"))!.cost.output, 10);
	});

	it("follow a change made while a check runs", async (t) => {
		const w = await world(t);
		await listed(w);
		await holding(w, w.maker, async (ref, ctx) => {
			const gate = Promise.withResolvers<void>();
			w.gateway.state.gate = gate.promise;
			const asked = w.gateway.seen.length;
			const refresh = ref.refreshModels!({}, ctx);
			while (w.gateway.seen.length === asked) await sleep(5, ctx);
			await ref.change!({ modelAliases: { "house-model": "openai/gpt-6.3-astra" } }, ctx);
			gate.resolve();
			await refresh;
			await until(ref.report!, ({ enriched }) => enriched === 3, within("the check after it", ctx));
		});
	});

	it("stay through an outage of the gateway or models.dev, which the report names", async (t) => {
		const w = await world(t);
		await listed(w);
		modelsDev.up = false;
		await holding(w, w.maker, async (ref, ctx) => {
			w.gateway.state.models.pop();
			await ref.refreshModels!({}, ctx);
			const report = await until(
				ref.report!,
				(now) => now.metadataProblem !== null && now.total === 2,
				within("models.dev", ctx),
			);
			assert.deepEqual([report.total, report.enriched], [2, 2], "the saved descriptions still apply");
			w.gateway.state.status = 500;
			await assert.rejects(ref.refreshModels!({}, ctx), { code: "local.cliproxyapi.refresh-failed" });
			assert.equal(ref.report!.value.total, 2);
			assert.match(ref.report!.value.problem!, /HTTP 500/);
			w.gateway.state.status = 200;
			w.gateway.state.models = [];
			await assert.rejects(ref.refreshModels!({}, ctx), "an empty list replaces nothing");
			assert.equal(ref.report!.value.total, 2);
		});
	});
});

describe("a gateway's scope", () => {
	it("offers the chosen models only, over a refresh, and all of them again", async (t) => {
		const w = await world(t);
		await listed(w);
		const offered = (count: number) =>
			holding(w, w.agent, async (ref, ctx) => {
				const { rows } = await until(ref.models, (list) => list.rows.length === count, within("the models", ctx));
				return rows.map(({ model }) => model as string);
			});
		await holding(w, w.maker, async (ref, ctx) => {
			await ref.setScope!({ models: ["gpt-6.3-astra", "gpt-6.3-astra", "not-there-yet"] }, ctx);
			await until(ref.scope!, (scope) => scope.length === 2, within("the scope", ctx));
			await ref.refreshModels!({}, ctx);
		});
		assert.deepEqual(await offered(1), ["gpt-6.3-astra"]);
		assert.equal(await definitionOf(w, "claude-opus-5-6"), undefined, "no session gets a model left out");
		assert.ok(await definitionOf(w, "gpt-6.3-astra"));
		await holding(w, w.maker, async (ref, ctx) => {
			const all = await until(ref.listed!, (list) => list.length === 3, within("every model", ctx));
			assert.deepEqual(
				all.map(({ name }) => name),
				["Claude Opus 5.6", "GPT-6.3 Astra", "house-model"],
			);
			// A chosen model the gateway starts to list is offered then.
			w.gateway.state.models.push({ id: "not-there-yet", owned_by: "someone" });
			await ref.refreshModels!({}, ctx);
		});
		await offered(2);
		await holding(w, w.maker, (ref, ctx) => ref.setScope!({ models: [] }, ctx));
		assert.equal((await offered(4)).length, 4);
	});

	it("is its Admins' alone, and a holder of version 1 still works", async (t) => {
		const w = await world(t);
		await listed(w);
		for (const principal of [w.reader, w.agent]) {
			await holding(w, principal, async (ref) => {
				assert.deepEqual([ref.scope, ref.listed, ref.setScope], [undefined, undefined, undefined]);
			});
		}
		await w.server.host.root(
			async (ctx) => {
				const params = { workspace: w.workspace, thing: w.provider as never };
				const old = await ctx.get(GatewayKindV1.contract, params);
				await until(old.settings!, ({ baseUrl }) => baseUrl === w.gateway.baseUrl, within("its settings", ctx));
			},
			context,
			{ principal: w.maker },
		);
	});
});

describe("a gateway's key", () => {
	it("goes only to the address it was given for, until a sign-in for the new one", async (t) => {
		const w = await world(t);
		await listed(w);
		const other = await fakeGateway();
		t.after(() => other.close());
		await holding(w, w.agent, async (ref, ctx) => {
			const { auth } = await ref.authorize!({}, ctx);
			assert.equal(auth.apiKey, KEY);
			assert.equal(auth.baseUrl, w.gateway.baseUrl);
		});
		await holding(w, w.maker, async (ref, ctx) => {
			await ref.change!({ baseUrl: other.baseUrl }, ctx);
			await until(ref.info, ({ status }) => status === "signInAgain", within("the new address", ctx));
			await assert.rejects(ref.refreshModels!({}, ctx), { code: "local.cliproxyapi.sign-in-first" });
		});
		await holding(w, w.agent, async (ref, ctx) => {
			await assert.rejects(ref.authorize!({}, ctx), { code: "local.cliproxyapi.sign-in-first" });
		});
		assert.equal(other.seen.length, 0, "nothing was sent there");
		await holding(w, w.maker, async (ref, ctx) => {
			// The host's root signs in as the server: the attempt is the maker's own.
			const attempt = await w.server.host.root((root) => finished(w.maker, KEY, root), context);
			await assert.rejects(ref.signInAt!({ attempt, baseUrl: w.gateway.baseUrl }, ctx), {
				code: "local.cliproxyapi.address-moved",
			});
			await ref.signInAt!({ attempt, baseUrl: other.baseUrl }, ctx);
			await until(ref.info, ({ status }) => status === "signedIn", within("the sign-in", ctx));
			await until(ref.modelsRefreshedAt, ({ kind }) => kind === "refreshed", within("its models", ctx));
		});
		assert.ok(other.seen.length > 0);
	});

	it("is never in what a refused check says", async (t) => {
		const w = await world(t, { key: "sk-wrong-key" });
		await holding(w, w.maker, async (ref, ctx) => {
			const info = await until(ref.info, ({ catalog }) => catalog.kind === "failed", within("the refusal", ctx));
			assert.match(JSON.stringify(info), /401/);
			assert.doesNotMatch(JSON.stringify([info, ref.report!.value]), /sk-wrong-key/);
		});
	});

	it("can't be replaced by a header, and settings and sign-in are the maker's", async (t) => {
		const w = await world(t);
		await holding(w, w.maker, async (ref, ctx) => {
			await assert.rejects(ref.change!({ headers: { authorization: "Bearer other" } }, ctx));
			await assert.rejects(ref.change!({ baseUrl: "file:///etc/passwd" }, ctx));
		});
		for (const principal of [w.reader, w.agent]) {
			await holding(w, principal, async (ref) => {
				assert.deepEqual([ref.settings, ref.change, ref.signInAt], [undefined, undefined, undefined]);
			});
		}
	});
});
