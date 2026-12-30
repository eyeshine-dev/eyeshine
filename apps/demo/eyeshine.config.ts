// eyeshine configuration of the demo. DEMO_AI chooses who answers the questions of the AI layer:
//
// - unset: recorded model answers ("cassettes" in eyeshine/cassettes), so the suite is deterministic and needs no model or
//   API key. To record new answers against a real vision model, run with
//     EYESHINE_AI_REPLAY=auto DEMO_LLM_URL=http://localhost:8080/v1 DEMO_LLM_MODEL=<model> [DEMO_LLM_KEY_ENV=<name of the
//     variable that holds the key>]
//   The recorded cassettes were produced with local vision models through an OpenAI-compatible server; each one names its
//   own.
// - "copilot": GitHub Copilot, which also works with its free plan (.github/workflows/visual.yml).
// - "off": no AI layer (scripts/browser-smoke.mjs).
import { defineConfig, type EyeshineConfig, type RegionRuleInput } from "eyeshine";
import rules from "./e2e/rules.json" with { type: "json" };

type Provider = NonNullable<EyeshineConfig["ai"]>["provider"];

const recorded: Provider = {
  type: "replay",
  cassetteDir: "eyeshine/cassettes",
  mode: "replay",
  record: {
    type: "openai-compatible",
    baseURL: process.env.DEMO_LLM_URL ?? "http://127.0.0.1:8080/v1",
    model: process.env.DEMO_LLM_MODEL ?? "qwen4-35b",
    ...(process.env.DEMO_LLM_KEY_ENV ? { apiKeyEnv: process.env.DEMO_LLM_KEY_ENV } : {}),
  },
};
const provider: Provider =
  process.env.DEMO_AI === "copilot" ? { type: "github-copilot", model: "auto" } : recorded;

export default defineConfig({
  baselinesDir: "eyeshine/baselines",
  regionsDir: "eyeshine/regions",
  outputDir: ".eyeshine",
  // For every check. A step that has its own rule for one of these elements keeps it.
  ignore: ["[data-testid=clock]", "[data-testid=date]"],
  regions: [rules.bookingButton as RegionRuleInput],
  ...(process.env.DEMO_AI === "off"
    ? {}
    : { ai: { provider, rescue: "review", explain: true, language: "en", timeoutMs: 120_000 } }),
});
