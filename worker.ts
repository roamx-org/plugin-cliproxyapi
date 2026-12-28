// The gateway kind on a session's worker: its harness entry, and its requests (`requests.ts`), loaded at the first one.
// The key comes from the server with each request.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { GatewayKind } from "./contract.ts";
import { gatewayProvider } from "./requests.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, GatewayKind);
	self.contribute(ModelProviderCode, [{ kind: GatewayKind.name, load: async () => gatewayProvider() }]);
});
