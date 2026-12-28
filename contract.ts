// The gateway kind (`local.cliproxyapi.gateway`): a model provider over one CLIProxyAPI instance. A person makes it
// with its address and key; its models are the gateway's own, discovered and refreshed on the server. The key stays in
// Secrets and is only ever sent to the address the person signed in for.

import { arr, editor, int, method, nul, num, obj, opt, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { cliproxyapiPlugin } from "./plugin.ts";
import { GatewaySettings, GatewaySettingsPatch, Scope } from "./settings.ts";

/**
 * What the last checks found: how many models are listed, how many models.dev describes, the ids it doesn't
 * (candidates for `modelAliases`), when models.dev last answered (`null`: never), and why the last check of the
 * gateway or of models.dev failed (`null`: it didn't).
 */
export const GatewayReport = obj({
	total: int(),
	enriched: int(),
	unmatched: arr(str()),
	metadataAt: union([num(), nul()]),
	problem: union([str(), nul()]),
	metadataProblem: union([str(), nul()]),
});

/** What the last checks found (see `GatewayReport`). */
export type GatewayReport = Static<typeof GatewayReport>;

/** Every model a gateway lists, offered or not: its id and name, by name. */
export const ListedModels = arr(obj({ model: str(), name: str() }));

/** Every model a gateway lists (see `ListedModels`). */
export type ListedModels = Static<typeof ListedModels>;

/**
 * A CLIProxyAPI gateway, version 1. Beside a model provider's members: Configure (Admin's: its maker) gives its `settings`, the
 * `report` and `change`; Sign in (Admin's, people) gives `signInAt`, the caller's finished sign-in for the address
 * they saw (`baseUrl`: refused when it is another by now). A new address keeps the key from being sent until then.
 */
export const GatewayKindV1 = cliproxyapiPlugin.thing("gateway", {
	implements: ModelProvider,
	version: 1,
	// A person signs in; an agent asks.
	make: { atLeast: editor, for: "people" },
	state: { settings: GatewaySettings, report: GatewayReport },
	methods: {
		change: method(GatewaySettingsPatch, GatewaySettings),
		signInAt: method(obj({ attempt: AttemptId, baseUrl: str({ max: 2000 }) })),
	},
	ticks: {
		configure: { label: messages.message("tickConfigure"), gives: ["settings", "report", "change"] },
		signIn: { label: messages.message("tickSignIn"), gives: ["signInAt"], for: "people" },
	},
	input: obj({ baseUrl: str({ min: 1, max: 2000 }), attempt: opt(AttemptId) }),
});

/**
 * A CLIProxyAPI gateway. Version 2 added its scope, for Configure: the models it offers (`scope`), those there are to
 * choose from (`listed`), and `setScope`. A model left out is gone from pickers and refused to every session.
 */
export const GatewayKind = GatewayKindV1.evolve((e) =>
	e
		.addState("scope", Scope)
		.addState("listed", ListedModels)
		.addMethod("setScope", obj({ models: Scope }), nul())
		.changeTick("configure", { gives: ["settings", "report", "change", "scope", "listed", "setScope"] }),
);
