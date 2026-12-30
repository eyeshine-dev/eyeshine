// Provider-agnostic interface for vision-capable language models.

export type ContentPart =
  | { type: "text"; text: string }
  | {
      type: "image";
      /** PNG-encoded image. */
      png: Uint8Array;
      /** Optional caption placed right before the image (e.g. "Baseline", "Actual"). */
      label?: string;
      /** The request can be answered without it: a provider with a limit of images leaves it out first. */
      optional?: true;
    };

export interface VisionRequest {
  /**
   * Identity of what is judged. Images show it with context around (an overview, a margin) that can change on every
   * run without mattering, such as an ignored clock. When set, recorded answers are found by it instead of the images.
   */
  evidenceKey?: string;
  /** System instructions. */
  system: string;
  /** User message content, in order. */
  parts: ContentPart[];
  /** JSON Schema the answer must follow (providers use structured output when available). */
  responseSchema?: Record<string, unknown>;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface VisionResponse {
  /** Raw text returned by the model (expected to contain a JSON object). */
  text: string;
  usage?: { inputTokens?: number; outputTokens?: number };
  /** Model that answered, when the provider chose it (VisionModel.model is then a name such as "auto"). */
  model?: string;
}

export interface VisionModel {
  /** Provider id, e.g. "openai-compatible", "anthropic", "gemini", "github-copilot", "replay". */
  readonly provider: string;
  /** Model id as sent to the provider. */
  readonly model: string;
  /** Temperature chosen by the user; missing with the default one. Answers to another temperature are not reused. */
  readonly temperature?: number;
  /** The answer that is already recorded, without asking anybody; null when there is none (replay provider only). */
  recorded?(request: VisionRequest): Promise<VisionResponse | null>;
  complete(request: VisionRequest): Promise<VisionResponse>;
}
