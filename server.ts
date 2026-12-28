// The gateway kind on the server: what a gateway is for one caller, over the one object that keeps it (`gateway.ts`),
// its make with the maker's own key, its models' definitions for sessions, and its sign-in flow.

import { defineFacet, invalid, type JsonValue, type PersonId } from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import type { ModelProviderInfo, ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { CredentialFlows } from "@earendil-works/pi-roam/v1/server/auth";
import { ModelDefinitions, setPromptCache } from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { GatewayKind } from "./contract.ts";
import { gatewayFlow } from "./flow.ts";
import {
	Gateway,
	LoginValue,
	PromptCacheValue,
	refusal,
	ScopeValue,
	SettingsValue,
	SourcesValue,
	saveKey,
	serveGateway,
} from "./gateway.ts";
import { messages } from "./messages.ts";
import { MetadataCatalog } from "./metadata.ts";
import { PROVIDER_TYPE } from "./provider-type.ts";
import { DEFAULT_SETTINGS, normalizeBaseUrl } from "./settings.ts";

export default defineFacet((host, self) => {
	serveGateway(host, new MetadataCatalog());
	thingServer(host, GatewayKind, {
		// Device policy may restrict making gateways, as every model provider.
		policy: { restrict: {} },
		values: [SettingsValue, LoginValue, SourcesValue, ScopeValue, PromptCacheValue],
		implement: ({ thing, caller, self }) => {
			const gateway = self.get(Gateway, { provider: thing });
			const secrets = self.get(Secrets, {});
			const settings = SettingsValue.at(self, thing);
			const login = LoginValue.at(self, thing);
			const scope = ScopeValue.at(self, thing);
			const promptCache = PromptCacheValue.at(self, thing);
			/** The caller's finished sign-in becomes the key for the address `baseUrl`, the one in the settings now. */
			const signIn = async (attempt: AttemptId, baseUrl: string, ctx: Parameters<typeof login.update>[1]) => {
				const person = personOf(caller);
				if (settings.value.value.baseUrl !== baseUrl) {
					throw refusal("address-moved", messages.message("addressMoved"));
				}
				const token = await saveKey({ person, attempt, provider: thing }, ctx);
				let displaced: string | undefined;
				await login.update((now) => {
					displaced = now?.token;
					return { token, baseUrl };
				}, ctx);
				if (displaced !== undefined) await secrets.remove({ thing, token: displaced }, ctx);
				return null;
			};
			return {
				info: self.derive(
					[gateway.status, gateway.catalog],
					([status, catalog]): ModelProviderInfo => ({
						providerType: PROVIDER_TYPE as ProviderTypeId,
						providerName: "CLIProxyAPI",
						method: "api_key",
						status,
						catalog,
					}),
				),
				// Read whole: a model list shows every model of its provider.
				models: self.list("models", gateway.rows).value,
				modelsRefreshedAt: self.derive([gateway.refreshedAt], ([at]) => at),
				promptCache: promptCache.value,
				settings: () => settings.value,
				report: () => self.derive([gateway.report], ([report]) => report),
				scope: () => scope.value,
				listed: () => self.derive([gateway.listed], ([listed]) => listed),
				setScope: ({ models }, ctx) => scope.update(() => [...new Set(models)], ctx),
				authorize: (_args, ctx) => gateway.auth({}, ctx),
				refreshModels: (_args, ctx) => gateway.refresh({}, ctx),
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
				signInAgain: ({ attempt }, ctx) => signIn(attempt, settings.value.value.baseUrl, ctx),
				signInAt: ({ attempt, baseUrl }, ctx) => signIn(attempt, baseUrl, ctx),
				change: async ({ baseUrl, ...patch }, ctx) => {
					const address = baseUrl === undefined ? undefined : addressOf(baseUrl);
					checkHeaders(patch.headers);
					let committed = settings.value.value;
					await settings.update((now) => {
						committed = {
							baseUrl: address ?? now.baseUrl,
							headers: patch.headers ?? now.headers,
							modelsDev: patch.modelsDev ?? now.modelsDev,
							metadataFallbackProvider:
								patch.metadataFallbackProvider === undefined
									? now.metadataFallbackProvider
									: patch.metadataFallbackProvider,
							contextWindow: patch.contextWindow ?? now.contextWindow,
							modelAliases: patch.modelAliases ?? now.modelAliases,
							modelOverrides: patch.modelOverrides ?? now.modelOverrides,
							grammarToolModels: patch.grammarToolModels ?? now.grammarToolModels,
						};
						// Copied: `now` is the transaction's draft, which ends with it.
						committed = JSON.parse(JSON.stringify(committed)) as typeof committed;
						return committed;
					}, ctx);
					return committed;
				},
			};
		},
		/** Stores the maker's key for the address given, before the commit that makes the gateway. */
		making: async ({ thing, input, by }, ctx) => {
			const person = personOf(by);
			const baseUrl = addressOf(input.baseUrl);
			if (input.attempt === undefined) throw needsPerson();
			const token = await saveKey({ person, attempt: input.attempt, provider: thing }, ctx);
			await SettingsValue.start(thing, { ...DEFAULT_SETTINGS, baseUrl }, ctx);
			await LoginValue.start(thing, { token, baseUrl }, ctx);
		},
	});
	self.contribute(CredentialFlows, [gatewayFlow()]);
	self.contribute(ModelDefinitions, [
		{
			kind: GatewayKind.name,
			definition: async (provider, model, ctx) => {
				const gateway = await ctx.get(Gateway, { provider });
				// The definitions are plain JSON (`modelDefinition` made them; `unknown` in the schema).
				return ((await gateway.definition({ model }, ctx)) ?? undefined) as JsonValue | undefined;
			},
		},
	]);
});

/** Only a person supplies a gateway's key. */
function personOf(by: { readonly kind: string; readonly person?: PersonId }): PersonId {
	if (by.kind !== "person" || by.person === undefined) throw needsPerson();
	return by.person;
}

function needsPerson() {
	return invalid("args", "cliproxyapi: a person signs in to a gateway", { message: messages.message("keyNeeded") });
}

function addressOf(address: string): string {
	const normal = normalizeBaseUrl(address);
	if (normal === undefined) {
		throw invalid("args", "cliproxyapi: not a gateway's address", { message: messages.message("addressInvalid") });
	}
	return normal;
}

/** Refuses headers a request can't carry, and one that would replace the key's. */
function checkHeaders(headers: Readonly<Record<string, string>> | undefined): void {
	for (const [name, value] of Object.entries(headers ?? {})) {
		const sendable = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) && /^[\t\x20-\x7e]*$/.test(value);
		if (!sendable || ["authorization", "x-api-key"].includes(name.toLowerCase())) {
			throw invalid("args", "cliproxyapi: a header can't be used", { message: messages.message("headerInvalid") });
		}
	}
}
