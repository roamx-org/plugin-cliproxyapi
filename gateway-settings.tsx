// A gateway's status line and Settings part: its models and their refresh, Sign in again, the prompt cache settings,
// and with Configure what models.dev described, the address, and how models are described (the rarer settings as JSON).

import { Button, Field, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	ErrorLine,
	InputRow,
	RefreshIcon,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useMessageText,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { ModelsRefreshedRow, ModelsRow, PromptCacheSettings } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import { GatewayKind, type GatewayReport } from "./contract.ts";
import { ScopeRow } from "./gateway-scope.tsx";
import { messages } from "./messages.ts";
import { type GatewaySettings, GatewaySettingsPatch, normalizeBaseUrl } from "./settings.ts";

export const STATUS_READ = ["info"] as const;
export const SETTINGS_READ = ["info", "models", "modelsRefreshedAt", "promptCache"] as const;

type SettingsProps = ThingSettingsProps<typeof GatewayKind, typeof SETTINGS_READ>;
type Configure = NonNullable<SettingsProps["held"]["can"]["configure"]>;

/** The status line under the gateway's name. */
export function GatewayStatus({ held }: ThingSettingsProps<typeof GatewayKind, typeof STATUS_READ>) {
	const { t } = useMessages(messages);
	const { status } = held.data.info;
	return <Text data-cliproxyapi-status={status}>{t(status === "signedIn" ? "signedIn" : "signInNeeded")}</Text>;
}

/** The Settings part (see the file's head). */
export function GatewaySettingsPart({ thing, held, readOnly }: SettingsProps) {
	const text = useMessageText();
	const { info, models, modelsRefreshedAt, promptCache } = held.data;
	const manage = readOnly ? undefined : held.can.manage;
	const refreshing = useAction(held.can.manage);
	const settings = useWatch(held.can.configure?.settings);
	const report = useWatch(held.can.configure?.report);
	const configure = held.can.configure;
	return (
		<Stack align="stretch" gap="small">
			<RowList data={{ "data-cliproxyapi-settings": "" }}>
				<ModelsRow models={models.rows} providerName={info.providerName} />
				<ModelsRefreshedRow
					refresh={
						manage === undefined
							? undefined
							: {
									run: () => void refreshing.run((ctx) => manage.refreshModels({}, ctx)),
									pending: refreshing.pending,
								}
					}
					refreshedAt={modelsRefreshedAt}
				/>
			</RowList>
			<ErrorLine text={refreshing.error} />
			{info.catalog.kind === "failed" && report === undefined ? (
				<ErrorLine text={text(info.catalog.message)} />
			) : null}
			{settings === undefined || readOnly ? null : <SignInAgain held={held} settings={settings} />}
			<PromptCacheSettings promptCache={promptCache} provider={thing} set={manage?.setPromptCache} />
			{settings === undefined || report === undefined || configure === undefined ? null : (
				<Configuration configure={configure} readOnly={readOnly} report={report} settings={settings} />
			)}
		</Stack>
	);
}

/** Sign in again, for the address shown: a change of it starts the form over. */
function SignInAgain({ held, settings }: { readonly held: SettingsProps["held"]; readonly settings: GatewaySettings }) {
	const { t } = useMessages(messages);
	const signIn = held.can.signIn;
	const action = useAction(signIn);
	if (signIn === undefined) return null;
	const { baseUrl } = settings;
	return (
		<div data-cliproxyapi-sign-in="">
			<SignInResume value="started-here">
				<SignInForm
					flow={flowOf(GatewayKind)}
					Icon={RefreshIcon}
					key={baseUrl}
					label={t("signInAgain")}
					name={held.data.info.providerName}
					onDone={(attempt) => void action.run((ctx) => signIn.signInAt({ attempt, baseUrl }, ctx))}
					press="row"
				/>
			</SignInResume>
			<ErrorLine text={action.error} />
		</div>
	);
}

type ConfigurationProps = {
	readonly configure: Configure;
	readonly settings: GatewaySettings;
	readonly report: GatewayReport;
	readonly readOnly: boolean;
};

/** What Configure shows and changes. */
function Configuration({ configure, settings, report, readOnly }: ConfigurationProps) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const change = (patch: GatewaySettingsPatch) => void action.run((ctx) => configure.change(patch, ctx));
	return (
		<>
			<RowHeading>{t("connection")}</RowHeading>
			<Address configure={configure} key={settings.baseUrl} readOnly={readOnly} saved={settings.baseUrl} />
			<RowHeading>{t("models")}</RowHeading>
			<RowList>
				<ScopeRow configure={configure} readOnly={readOnly} />
				<ValueRow
					data={{ "data-cliproxyapi-described": String(report.enriched) }}
					label={t("described")}
					value={t("describedCount", report.enriched, report.total)}
				/>
				<SwitchRow
					checked={settings.modelsDev}
					data={{ "data-cliproxyapi-models-dev": "" }}
					description={t("modelsDevHint")}
					disabled={action.pending}
					label={t("modelsDev")}
					onChange={readOnly ? undefined : (modelsDev) => change({ modelsDev })}
				/>
				<SwitchRow
					checked={settings.contextWindow === "full"}
					data={{ "data-cliproxyapi-full-context": "" }}
					description={t("fullContextHint")}
					disabled={action.pending}
					label={t("fullContext")}
					onChange={readOnly ? undefined : (full) => change({ contextWindow: full ? "full" : "canonical" })}
				/>
			</RowList>
			<ErrorLine text={action.error} />
			{report.unmatched.length === 0 ? null : <RowNote>{t("unmatched", report.unmatched.join(", "))}</RowNote>}
			<ErrorLine text={report.problem === null ? undefined : t("gatewayProblem", report.problem)} />
			<ErrorLine text={report.metadataProblem === null ? undefined : t("metadataProblem", report.metadataProblem)} />
			{readOnly ? null : <Advanced configure={configure} settings={settings} />}
		</>
	);
}

/** The address, saved with Enter or Save. */
function Address({
	configure,
	saved,
	readOnly,
}: {
	readonly configure: Configure;
	readonly saved: string;
	readonly readOnly: boolean;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const [draft, setDraft] = useState(saved);
	const next = normalizeBaseUrl(draft);
	if (readOnly) {
		return (
			<RowList>
				<ValueRow label={t("address")} value={saved} />
			</RowList>
		);
	}
	const save = () => {
		if (next !== undefined && next !== saved) void action.run((ctx) => configure.change({ baseUrl: next }, ctx));
	};
	return (
		<>
			<RowList>
				<InputRow
					data={{ "data-cliproxyapi-address": "" }}
					description={t("addressHint")}
					end={
						draft === saved ? undefined : (
							<Button
								data-cliproxyapi-address-save=""
								disabled={next === undefined || next === saved}
								onClick={save}
								pending={action.pending}
							>
								{t("save")}
							</Button>
						)
					}
					label={t("address")}
					onChange={setDraft}
					onSubmit={save}
					value={draft}
				/>
			</RowList>
			<ErrorLine text={next === undefined ? t("addressInvalid") : action.error} />
		</>
	);
}

/** The settings the JSON editor holds. */
const ADVANCED = [
	"headers",
	"metadataFallbackProvider",
	"modelAliases",
	"modelOverrides",
	"grammarToolModels",
] as const satisfies readonly (keyof GatewaySettings)[];

/** The rarer settings as JSON, checked as typed. */
function Advanced({ configure, settings }: { readonly configure: Configure; readonly settings: GatewaySettings }) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const saved = JSON.stringify(Object.fromEntries(ADVANCED.map((name) => [name, settings[name]])), null, 2);
	const [draft, setDraft] = useState<string | undefined>(undefined);
	const checked = checkedPatch(draft ?? saved);
	return (
		<Stack align="stretch" gap="small">
			<RowHeading>{t("advanced")}</RowHeading>
			<Field.Root>
				<Field.Label>{t("advancedHint")}</Field.Label>
				<TextArea
					data-cliproxyapi-advanced=""
					monospace
					onValueChange={(value: string) => setDraft(value)}
					readOnly={action.pending}
					rows={12}
					spellCheck={false}
					value={draft ?? saved}
				/>
			</Field.Root>
			<ErrorLine text={checked.kind === "ok" ? action.error : t(checked.kind, checked.why)} />
			<Stack align="end">
				<Button
					data-cliproxyapi-advanced-save=""
					disabled={checked.kind !== "ok" || draft === undefined || draft === saved}
					onClick={async () => {
						if (checked.kind !== "ok") return;
						const done = await action.run((ctx) => configure.change(checked.patch, ctx));
						if (done.kind === "done") setDraft(undefined);
					}}
					pending={action.pending}
				>
					{t("save")}
				</Button>
			</Stack>
		</Stack>
	);
}

/** `draft` as a change of the advanced settings, or why it is none; the server checks it again. */
function checkedPatch(
	draft: string,
):
	| { readonly kind: "ok"; readonly patch: GatewaySettingsPatch }
	| { readonly kind: "notJson" | "notSettings"; readonly why: string } {
	let parsed: unknown;
	try {
		parsed = JSON.parse(draft);
	} catch (error) {
		return { kind: "notJson", why: (error as SyntaxError).message };
	}
	const problem = checkValue(GatewaySettingsPatch, parsed);
	if (problem !== undefined) return { kind: "notSettings", why: problem };
	const other = Object.keys(parsed as object).find((name) => !(ADVANCED as readonly string[]).includes(name));
	if (other !== undefined) return { kind: "notSettings", why: other };
	return { kind: "ok", patch: parsed as GatewaySettingsPatch };
}
