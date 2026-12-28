// Which of the gateway's models are offered: a row saying how many, opening a searchable checklist. The picks are saved
// together: a model left out stops answering at once in the sessions using it, so no half-made choice takes effect.

import { Button, Stack } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	CheckRow,
	ErrorLine,
	NeurologyIcon,
	type Owned,
	RowList,
	RowNote,
	RowSheet,
	SearchField,
	useAction,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { ListedModels } from "./contract.ts";
import { messages } from "./messages.ts";
import { inScope, type Scope } from "./settings.ts";

/** Configure's members the row uses. */
type ScopeAccess = Owned & {
	readonly scope: NonNullable<Parameters<typeof useWatch<Scope>>[0]>;
	readonly listed: NonNullable<Parameters<typeof useWatch<ListedModels>>[0]>;
	readonly setScope: (args: { readonly models: Scope }, context: Context) => Promise<unknown>;
};

/** "Offered models  16 of 80 ›" (see the file's head). */
export function ScopeRow({ configure, readOnly }: { readonly configure: ScopeAccess; readonly readOnly: boolean }) {
	const { t } = useMessages(messages);
	const scope = useWatch(configure.scope);
	const listed = useWatch(configure.listed);
	const [open, setOpen] = useState(false);
	if (scope === undefined || listed === undefined) return null;
	const offered = listed.filter(({ model }) => inScope(scope, model)).length;
	return (
		<>
			<ValueRow
				data={{ "data-cliproxyapi-scope": String(scope.length) }}
				description={t("offeredHint")}
				label={t("offered")}
				onChoose={readOnly ? undefined : () => setOpen(true)}
				value={scope.length === 0 ? t("offeredAll") : t("offeredCount", offered, listed.length)}
			/>
			{open ? (
				<RowSheet
					data={{ "data-cliproxyapi-scope-sheet": "" }}
					Icon={NeurologyIcon}
					line={t("offeredHint")}
					onClose={() => setOpen(false)}
					title={t("offered")}
				>
					{({ close }) => <ScopeForm configure={configure} listed={listed} onDone={close} saved={scope} />}
				</RowSheet>
			) : null}
		</>
	);
}

/** The checklist: nothing ticked is all models. */
function ScopeForm({
	configure,
	listed,
	saved,
	onDone,
}: {
	readonly configure: ScopeAccess;
	readonly listed: ListedModels;
	readonly saved: Scope;
	readonly onDone: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const [draft, setDraft] = useState<Scope>(saved);
	const [query, setQuery] = useState("");
	const known = new Set(listed.map(({ model }) => model));
	// A saved model the gateway doesn't list now can still be taken out.
	const gone = saved.filter((model) => !known.has(model)).map((model) => ({ model, name: model }));
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const shown = [...listed, ...gone].filter(({ model, name }) => {
		const text = `${name} ${model}`.toLowerCase();
		return words.every((word) => text.includes(word));
	});
	const changed = draft.length !== saved.length || draft.some((model) => !saved.includes(model));
	const describe = (row: ListedModels[number]) =>
		!known.has(row.model) ? t("scopeGone") : row.name === row.model ? undefined : row.model;
	return (
		<Stack align="stretch" gap="small">
			<RowNote>{t("scopeNote")}</RowNote>
			<SearchField autoFocus={false} onChange={setQuery} placeholder={t("scopeSearch")} value={query} />
			<Stack align="end">
				<Button
					data-cliproxyapi-scope-save=""
					disabled={!changed}
					onClick={async () => {
						const done = await action.run((ctx) => configure.setScope({ models: draft }, ctx));
						if (done.kind === "done") onDone();
					}}
					pending={action.pending}
				>
					{t("save")}
				</Button>
			</Stack>
			<ErrorLine text={action.error} />
			<RowList>
				{words.length > 0 ? null : (
					<CheckRow
						checked={draft.length === 0}
						data={{ "data-cliproxyapi-scope-all": "" }}
						description={t("scopeAllHint")}
						disabled={action.pending}
						label={t("scopeAll")}
						onChange={() => setDraft([])}
					/>
				)}
				{shown.map((row) => (
					<CheckRow
						checked={draft.includes(row.model)}
						data={{ "data-cliproxyapi-scope-model": row.model }}
						description={describe(row)}
						disabled={action.pending}
						key={row.model}
						label={row.name}
						onChange={(on) =>
							setDraft((now) => (on ? [...now, row.model] : now.filter((model) => model !== row.model)))
						}
					/>
				))}
			</RowList>
			{shown.length === 0 ? <RowNote>{t("scopeNoMatch")}</RowNote> : null}
		</Stack>
	);
}
