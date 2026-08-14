/**
 * Privacy-focused CI execution context for DeepSeek Harness agents.
 *
 * The plugin samples a fixed allowlist of GitHub Actions or GitLab CI
 * environment fields on the first step of each turn. A changed snapshot is
 * added as a durable plugin-sourced user message. Outside CI it is a no-op.
 *
 * @module dsh-ci-context
 */
import z from "@deepseek-ai/schemastery";
import "@deepseek-ai/cordis";
import { createUserMessage } from "@deepseek-ai/dsh-llm/message";
import { detectCiContext, renderCiContext } from "./context.js";

/** Cordis plugin name used by loader diagnostics and message attribution. */
export const name = "ci-context";
/** The agent registry that owns pre-step processing. */
export const inject = ["agents"];

/** Privacy controls for repository identity and clickable run URLs. */
export const Config = z.object({
	includeRepository: z.boolean().default(true),
	includeRunUrl: z.boolean().default(true),
});

/** Find this plugin's latest durable snapshot text in one session. */
export function latestInjectedText(events) {
	for (const event of [...events].reverse()) {
		if (event?.type !== "user/message") continue;
		const source = event.data?.source;
		if (source?.kind !== "plugin" || source.plugin !== name || source.form !== "snapshot") continue;
		const block = event.data.content?.[0];
		return block?.type === "text" ? block.text : undefined;
	}
	return undefined;
}

/** Create one durable source-attributed CI snapshot message. */
function snapshotMessage(text) {
	return createUserMessage({
		content: [{ type: "text", text }],
		source: {
			kind: "plugin",
			plugin: name,
			form: "snapshot",
			sections: [{ name, text }],
		},
	});
}

/**
 * Register a prepended first-step listener for the lifetime of `ctx`.
 * @param {import("@deepseek-ai/cordis").Context} ctx plugin context.
 * @param {{ includeRepository: boolean, includeRunUrl: boolean }} config validated privacy controls.
 */
export function apply(ctx, config) {
	ctx.on("agent/pre-step", async ({ agent, step, signal }, next) => {
		const decision = await next();
		if (decision.kind === "reject" || signal.aborted || step !== 1) return decision;
		const detected = detectCiContext(process.env);
		if (detected === undefined) return decision;
		const snapshot = renderCiContext(detected, config);
		if (latestInjectedText(agent.session.events) === snapshot) return decision;
		return {
			kind: "enter",
			messages: [snapshotMessage(snapshot), ...decision.messages],
		};
	}, { prepend: true });
}

export { detectCiContext, renderCiContext } from "./context.js";
