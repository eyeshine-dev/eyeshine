// Scoring of AI verdicts against labelled examples (`eyeshine eval`).
// The key safety metric is the false-rescue rate: real regressions the AI would wave through.

export interface EvalCase {
  id: string;
  /** Ground truth: should the AI accept the actual screenshot as equivalent to the baseline? */
  expected: "equivalent" | "different";
}

export interface EvalOutcome {
  caseId: string;
  /** Model label, e.g. "openai-compatible/qwen4-35b". */
  model: string;
  /** Model answer; null when the call failed or the answer was invalid. */
  answer: { equivalent: boolean; confidence: number } | null;
  latencyMs: number;
  error?: string;
}

export interface EvalMetrics {
  model: string;
  /** Outcomes of this model. */
  total: number;
  /** Outcomes with an answer. */
  answered: number;
  /** Outcomes without an answer. */
  errors: number;
  /** Expected equivalent and accepted. */
  truePasses: number;
  /** Expected equivalent, answered, not accepted. */
  falseRejects: number;
  /** Expected different, answered, not accepted. */
  trueRejects: number;
  /** Expected different and accepted (a regression the AI would hide). */
  falseRescues: number;
  /** Answered outcomes whose case is expected different. */
  differentAnswered: number;
  /** (truePasses + trueRejects) / answered; 0 when nothing was answered. */
  accuracy: number;
  /** falseRescues / differentAnswered; 0 when differentAnswered is 0. */
  falseRescueRate: number;
  /** Mean latencyMs over all outcomes of the model, Math.round-ed; 0 when there are none. */
  meanLatencyMs: number;
}

/** Mutable per-model accumulator used while tallying outcomes. */
interface EvalTally {
  model: string;
  total: number;
  answered: number;
  errors: number;
  truePasses: number;
  falseRejects: number;
  trueRejects: number;
  falseRescues: number;
  differentAnswered: number;
  latencySum: number;
}

/**
 * Scores outcomes per model. An answer is "accepted" when `answer.equivalent === true` and
 * `answer.confidence >= minConfidence`.
 * @returns one EvalMetrics per model, sorted by falseRescueRate ascending, then accuracy descending, then model name
 *   ascending.
 * @throws {TypeError} `Unknown eval case: <caseId>` when an outcome refers to a case that is not in `cases`.
 * @throws {RangeError} when minConfidence is outside 0..1.
 */
export function scoreEval(
  cases: readonly EvalCase[],
  outcomes: readonly EvalOutcome[],
  minConfidence: number,
): EvalMetrics[] {
  if (!(minConfidence >= 0 && minConfidence <= 1)) {
    throw new RangeError(`minConfidence must be within 0..1, got ${String(minConfidence)}`);
  }
  const expected = new Map(cases.map((c) => [c.id, c.expected]));
  const tallies = new Map<string, EvalTally>();
  for (const outcome of outcomes) {
    const truth = expected.get(outcome.caseId);
    if (truth === undefined) {
      throw new TypeError(`Unknown eval case: ${outcome.caseId}`);
    }
    let tally = tallies.get(outcome.model);
    if (tally === undefined) {
      tally = {
        model: outcome.model,
        total: 0,
        answered: 0,
        errors: 0,
        truePasses: 0,
        falseRejects: 0,
        trueRejects: 0,
        falseRescues: 0,
        differentAnswered: 0,
        latencySum: 0,
      };
      tallies.set(outcome.model, tally);
    }
    tally.total += 1;
    tally.latencySum += outcome.latencyMs;
    const answer = outcome.answer;
    if (answer === null) {
      tally.errors += 1;
      continue;
    }
    tally.answered += 1;
    const accepted = answer.equivalent && answer.confidence >= minConfidence;
    if (truth === "equivalent") {
      if (accepted) tally.truePasses += 1;
      else tally.falseRejects += 1;
    } else {
      tally.differentAnswered += 1;
      if (accepted) tally.falseRescues += 1;
      else tally.trueRejects += 1;
    }
  }
  return [...tallies.values()]
    .map((tally): EvalMetrics => {
      const accuracy = tally.answered ? (tally.truePasses + tally.trueRejects) / tally.answered : 0;
      const falseRescueRate = tally.differentAnswered ? tally.falseRescues / tally.differentAnswered : 0;
      const meanLatencyMs = tally.total ? Math.round(tally.latencySum / tally.total) : 0;
      return {
        model: tally.model,
        total: tally.total,
        answered: tally.answered,
        errors: tally.errors,
        truePasses: tally.truePasses,
        falseRejects: tally.falseRejects,
        trueRejects: tally.trueRejects,
        falseRescues: tally.falseRescues,
        differentAnswered: tally.differentAnswered,
        accuracy,
        falseRescueRate,
        meanLatencyMs,
      };
    })
    .sort(
      (a, b) =>
        a.falseRescueRate - b.falseRescueRate ||
        b.accuracy - a.accuracy ||
        (a.model < b.model ? -1 : a.model > b.model ? 1 : 0),
    );
}

/**
 * Markdown table of metrics (in the given order), lines joined with "\n", no trailing newline:
 *
 * ```
 * | Model | Accuracy | False rescues | False rejects | Errors | Mean latency |
 * | --- | ---: | ---: | ---: | ---: | ---: |
 * | <model> | <accuracy × 100, 1 decimal>% | <falseRescueRate × 100, 1 decimal>% (<falseRescues>/<differentAnswered>) | <falseRejects> | <errors> | <meanLatencyMs> ms |
 * ```
 *
 * Pipe characters in model names are escaped as `\|`. An empty list gives only the two header lines.
 */
export function formatEvalTable(metrics: readonly EvalMetrics[]): string {
  const header = "| Model | Accuracy | False rescues | False rejects | Errors | Mean latency |";
  const separator = "| --- | ---: | ---: | ---: | ---: | ---: |";
  const rows = metrics.map(
    (m) =>
      `| ${m.model.replaceAll("|", "\\|")} | ${(m.accuracy * 100).toFixed(1)}% | ${(
        m.falseRescueRate * 100
      ).toFixed(1)}% (${m.falseRescues}/${m.differentAnswered}) | ${m.falseRejects} | ${m.errors} | ${
        m.meanLatencyMs
      } ms |`,
  );
  return [header, separator, ...rows].join("\n");
}
