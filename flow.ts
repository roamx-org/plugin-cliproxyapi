// The gateway kind's sign-in: one method, the API key a person types, held on the server until a make or a sign-in
// again stores it.

import { invalid } from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import type { CredentialFlow } from "@earendil-works/pi-roam/v1/server/auth";
import { GatewayKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** What a header can carry: visible ASCII (a key has no spaces). */
const KEY = /^[\x21-\x7e]+$/;

/** The gateway kind's flow, named as the kind. */
export function gatewayFlow(): CredentialFlow {
	return {
		flow: flowOf(GatewayKind),
		methods: [{ method: "api_key", label: messages.message("keyLabel") }],
		// Its failures are this plugin's own words.
		failures: "own",
		run: async (interaction) => {
			const key = (await interaction.prompt({ type: "secret", message: "CLIProxyAPI API key" })).trim();
			if (!KEY.test(key)) {
				throw invalid("args", "cliproxyapi: not an API key", { message: messages.message("keyInvalid") });
			}
			return { type: "api_key", key };
		},
	};
}
