// The plugin's sources in a temporary folder, for `testServer`: the builder takes no file under a `node_modules` inside
// a plugin's folder, where this repository's own development copy of Pi Roam (and its contracts) lies.

import { cp, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** Copies the plugin (with `tests`: its tests too); its folder and how to remove it. */
export async function pluginCopy({ tests = false } = {}): Promise<{ readonly dir: string; remove(): Promise<void> }> {
	const leftOut = new Set(["node_modules", ".git", ...(tests ? [] : ["test"])]);
	const parent = await realpath(await mkdtemp(join(tmpdir(), "cliproxyapi-plugin-")));
	const dir = join(parent, "cliproxyapi");
	await cp(ROOT, dir, { recursive: true, filter: (path) => !leftOut.has(basename(path)) });
	return { dir, remove: () => rm(parent, { recursive: true, force: true }) };
}
