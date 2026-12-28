// models.dev's catalog for every gateway's checks (`MetadataCatalog`): one download shared by checks at the same time
// and kept a few minutes, so a run of settings changes downloads it once, then let go (it is several megabytes).

import { fetchModelsDevCatalog } from "./upstream/models-dev.ts";
import type { ModelsDevCatalog } from "./upstream/types.ts";

/** How long models.dev has to answer. */
const TIMEOUT_MS = 60_000;

/** How long an answer is kept. */
const KEEP_MS = 5 * 60_000;

export type MetadataAnswer = { readonly catalog: ModelsDevCatalog; readonly at: number };

export class MetadataCatalog {
	#answer: Promise<MetadataAnswer> | undefined;

	/** models.dev's catalog: the one kept (never with `fresh`: a person's Refresh), else downloaded now. */
	read(fresh: boolean): Promise<MetadataAnswer> {
		if (!fresh && this.#answer !== undefined) return this.#answer;
		const answer = fetchModelsDevCatalog(TIMEOUT_MS).then((catalog) => ({ catalog, at: Date.now() }));
		this.#answer = answer;
		const forget = () => {
			if (this.#answer === answer) this.#answer = undefined;
		};
		answer.then(() => setTimeout(forget, KEEP_MS).unref(), forget);
		return answer;
	}
}
