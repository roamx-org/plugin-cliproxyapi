// The gateway on the page: its make form waits for an address and a key and proposes the host as its name; Settings
// shows what it is and changes it, the advanced settings checked as typed.

import assert from "node:assert/strict";
import { it } from "node:test";
import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { MakeState } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { GatewayMake } from "../gateway-make.tsx";

it("asks for an address and a key before it can be made", async () => {
	const page = await componentPage({ as: "owner" });
	const told: MakeState<unknown>[] = [];
	page.render(
		<GatewayMake
			blocked={false}
			onState={(state) => void told.push(state)}
			prefill={undefined}
			workspace={PI_WORKSPACE as WorkspaceId}
		/>,
	);
	const address = () => page.screen.findByRole("textbox", { name: "Address" });
	await address();
	await waitFor(() => assert.deepEqual(told.at(-1), { kind: "missing", line: "Enter the gateway's API key" }));
	await page.user.clear(await address());
	await page.user.type(await address(), "nonsense");
	await waitFor(() => assert.match(JSON.stringify(told.at(-1)), /http or https address/));
	await page.user.clear(await address());
	await page.user.type(await address(), "http://gw.test:8317");
	const key = await waitFor(() => {
		const field = document.querySelector<HTMLInputElement>("input[type=password]");
		assert.ok(field !== null, "the key's field");
		return field;
	});
	await page.user.type(key, "sk-test");
	await page.user.keyboard("{Enter}");
	await waitFor(() => {
		const state = told.at(-1);
		assert.equal(state?.kind, "ready");
		assert.equal(state.name, "gw.test:8317");
		assert.equal((state.input as { baseUrl: string }).baseUrl, "http://gw.test:8317/v1");
	});
});
