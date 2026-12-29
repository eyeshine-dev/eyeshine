import { defineConfig } from "eyeshine";

export default defineConfig({
  ai: {
    provider: {
      type: "openai-compatible",
      baseURL: "http://localhost:11434/v1", // Ollama
      model: "qwen3-vl:8b",
    },
  },
});
