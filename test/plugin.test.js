import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { Config, apply, latestInjectedText, name } from "../lib/index.js";

const CI_KEYS = [
	"CI",
	"GITHUB_ACTIONS",
	"GITHUB_REPOSITORY",
	"GITHUB_EVENT_NAME",
	"GITHUB_REF_TYPE",
	"GITHUB_REF_NAME",
	"GITHUB_HEAD_REF",
	"GITHUB_BASE_REF",
	"GITHUB_SHA",
	"GITHUB_WORKFLOW",
	"GITHUB_JOB",
	"GITHUB_RUN_ID",
	"GITHUB_RUN_ATTEMPT",
	"GITHUB_SERVER_URL",
	"GITLAB_CI",
	"CI_PROJECT_PATH",
	"CI_PIPELINE_SOURCE",
	"CI_COMMIT_REF_NAME",
	"CI_COMMIT_BRANCH",
	"CI_COMMIT_TAG",
	"CI_COMMIT_SHA",
	"CI_PIPELINE_NAME",
	"CI_JOB_NAME",
	"CI_PIPELINE_ID",
	"CI_PIPELINE_URL",
	"CI_JOB_URL",
	"CI_MERGE_REQUEST_SOURCE_BRANCH_NAME",
	"CI_MERGE_REQUEST_TARGET_BRANCH_NAME",
];

const originalEnvironment = new Map(CI_KEYS.map((key) => [key, process.env[key]]));

function clearCiEnvironment() {
	for (const key of CI_KEYS) delete process.env[key];
}

afterEach(() => {
	clearCiEnvironment();
	for (const [key, value] of originalEnvironment) {
		if (value !== undefined) process.env[key] = value;
	}
});

function harness(configInput = {}) {
	const listeners = [];
	const ctx = {
		on(event, listener, options) {
			listeners.push({ event, listener, options });
		},
	};
	apply(ctx, Config(configInput));
	const registered = listeners.find((entry) => entry.event === "agent/pre-step");
	assert.ok(registered);
	assert.equal(registered.options.prepend, true);
	return registered.listener;
}

function agent(events = []) {
	return { session: { events } };
}

function enter(messages = []) {
	return { kind: "enter", messages };
}

async function run(listener, currentAgent, options = {}) {
	const signal = options.signal ?? new AbortController().signal;
	return listener(
		{ agent: currentAgent, turn: 1, step: options.step ?? 1, signal },
		async () => options.decision ?? enter(),
	);
}

function persist(currentAgent, decision, time = Date.now()) {
	for (const message of decision.messages) currentAgent.session.events.push({ type: "user/message", data: message, time });
}

test("Config fills privacy defaults", () => {
	assert.deepEqual(Config({}), { includeRepository: true, includeRunUrl: true });
});

test("injects one sourced snapshot and deduplicates unchanged CI state", async () => {
	clearCiEnvironment();
	process.env.GITHUB_ACTIONS = "true";
	process.env.GITHUB_REPOSITORY = "owner/repo";
	process.env.GITHUB_REF_TYPE = "branch";
	process.env.GITHUB_REF_NAME = "main";
	process.env.GITHUB_SHA = "abcdef1234567890abcdef1234567890abcdef12";
	const listener = harness();
	const currentAgent = agent();

	const first = await run(listener, currentAgent);
	assert.equal(first.messages.length, 1);
	const message = first.messages[0];
	assert.equal(message.role, "user");
	assert.equal(message.source.kind, "plugin");
	assert.equal(message.source.plugin, name);
	assert.equal(message.source.form, "snapshot");
	assert.equal(message.source.sections[0].text, message.content[0].text);
	persist(currentAgent, first);
	assert.equal(latestInjectedText(currentAgent.session.events), message.content[0].text);

	const second = await run(listener, currentAgent);
	assert.equal(second.messages.length, 0);

	process.env.GITHUB_REF_NAME = "release";
	const changed = await run(listener, currentAgent);
	assert.equal(changed.messages.length, 1);
	assert.ok(changed.messages[0].content[0].text.includes('ref_name: "release"'));
});

test("privacy config removes repository and run URL from the snapshot", async () => {
	clearCiEnvironment();
	process.env.GITHUB_ACTIONS = "true";
	process.env.GITHUB_REPOSITORY = "private/repo";
	process.env.GITHUB_RUN_ID = "12";
	process.env.GITHUB_SERVER_URL = "https://github.com";
	const decision = await run(harness({ includeRepository: false, includeRunUrl: false }), agent());
	const text = decision.messages[0].content[0].text;
	assert.ok(!text.includes("private/repo"));
	assert.ok(!text.includes("run_url"));
});

test("outside CI, later steps, rejection, and abort are no-ops", async () => {
	clearCiEnvironment();
	const listener = harness();
	assert.equal((await run(listener, agent())).messages.length, 0);

	process.env.CI = "true";
	assert.equal((await run(listener, agent(), { step: 2 })).messages.length, 0);
	assert.equal((await run(listener, agent(), { decision: { kind: "reject" } })).kind, "reject");

	const controller = new AbortController();
	controller.abort();
	assert.equal((await run(listener, agent(), { signal: controller.signal })).messages.length, 0);
});
