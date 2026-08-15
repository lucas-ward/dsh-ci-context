import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("declares an installable DSH bundle", async () => {
	const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
	const patch = await readFile(new URL("../cordis.patch.yml", import.meta.url), "utf8");

	assert.equal(packageJson.dsh?.bundle?.patch, "./cordis.patch.yml");
	assert.ok(packageJson.files.includes("cordis.patch.yml"));
	assert.match(patch, /id: ci-context/);
	assert.match(patch, /name: dsh-ci-context/);
});
