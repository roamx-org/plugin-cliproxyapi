// Runs the page tests (`npm run test:page`) from a copy of the plugin whose `node_modules` lies beside it, not in it:
// see `plugin-copy.ts`.

import { spawnSync } from "node:child_process";
import { symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pluginCopy } from "./plugin-copy.ts";

const copy = await pluginCopy({ tests: true });
try {
	await symlink(fileURLToPath(new URL("../node_modules", import.meta.url)), join(dirname(copy.dir), "node_modules"));
	const { status } = spawnSync(
		process.execPath,
		[
			"--disable-warning=ExperimentalWarning",
			"--import",
			"@earendil-works/pi-roam/v1/testing/register",
			"--test",
			"--test-timeout=120000",
			"--test-force-exit",
			"test/*.test.tsx",
		],
		{ cwd: copy.dir, stdio: "inherit" },
	);
	process.exitCode = status ?? 1;
} finally {
	await copy.remove();
}
