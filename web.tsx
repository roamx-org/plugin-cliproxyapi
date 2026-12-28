// The gateway kind on the page: its title and icon, its make form, its status line and its Settings part.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { LanIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { GatewayKind } from "./contract.ts";
import { GatewayMake } from "./gateway-make.tsx";
import { GatewaySettingsPart, GatewayStatus, SETTINGS_READ, STATUS_READ } from "./gateway-settings.tsx";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, GatewayKind, {
		title: messages.message("kindTitle"),
		icon: LanIcon,
		views: [],
		configuration: true,
		make: { component: GatewayMake },
		status: { component: GatewayStatus, read: STATUS_READ },
		settings: { component: GatewaySettingsPart, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
});
