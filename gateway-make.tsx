// The gateway's make form: its address, then its key through Auth's sign-in form. Make waits for both; the name
// proposed is the address's host.

import type { InputOf } from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { InputRow, type MakeProps, RowList, RowNote, useMakeState, useMessages } from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { useState } from "react";
import { GatewayKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { DEFAULT_ADDRESS, normalizeBaseUrl } from "./settings.ts";

export function GatewayMake({ onState, blocked, prefill }: MakeProps<InputOf<typeof GatewayKind>>) {
	const { t } = useMessages(messages);
	const [address, setAddress] = useState(prefill?.baseUrl ?? DEFAULT_ADDRESS);
	const [attempt, setAttempt] = useState<AttemptId | undefined>(undefined);
	const baseUrl = normalizeBaseUrl(address);
	useMakeState(onState, () => {
		if (baseUrl === undefined) return { kind: "missing", line: t("addressInvalid") };
		if (attempt === undefined) return { kind: "missing", line: t("finishSignIn") };
		return { kind: "ready", input: { baseUrl, attempt }, name: new URL(baseUrl).host };
	}, [baseUrl, attempt, t]);
	return (
		<div data-cliproxyapi-make="" inert={blocked}>
			<RowList>
				<InputRow
					data={{ "data-cliproxyapi-make-address": "" }}
					label={t("address")}
					onChange={setAddress}
					placeholder={DEFAULT_ADDRESS}
					value={address}
				/>
			</RowList>
			<RowNote>{t("anyKeyHint")}</RowNote>
			{/* Only a sign-in started here: another form's key was given for another address. */}
			<SignInResume value="started-here">
				<SignInForm
					flow={flowOf(GatewayKind)}
					name={t("kindTitle")}
					onDone={setAttempt}
					onUndone={() => setAttempt(undefined)}
					press="choices"
				/>
			</SignInResume>
		</div>
	);
}
