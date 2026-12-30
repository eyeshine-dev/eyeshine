---

title: Regiones y configuración
description: Tipos de región, eyeshine.config.ts y lo que puede hacer la IA.
source: 6b837d166acd
---

## Regiones

| Tipo           | Úsala para                                                                  | Opciones                                                    |
| -------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `ignore`       | Contenido que nunca importa (anuncios, avatares)                            |                                                             |
| `tolerance`    | Zonas que pueden cambiar un poco                                            | `maxDiffRatio` (obligatoria)                                |
| `displacement` | Elementos que pueden moverse (botones flotantes, avisos)                    | `maxShift` (obligatoria), `maxDiffRatio` (por defecto, `0`) |
| `ai`           | Contenido que puede cambiar siguiendo una regla (relojes, precios, ofertas) | `prompt` (obligatoria)                                      |

- Cada región necesita un `selector` o un `rect` (`x`, `y`, `width`, `height`) y admite `name`, `padding` (píxeles CSS que se añaden alrededor; por defecto, `0`) y `optional`.
- Lo que una región ignora deja de probarse: compruébalo con una aserción normal (que el reloj está ahí y enseña una hora).
- `maxDiffRatio` es la parte de los píxeles de la región que puede ser distinta, de `0` a `1`: `0.05` es un 5 %.
- `maxShift` es la distancia, en píxeles CSS, que puede moverse el elemento en cualquier dirección, de `1` a `500`. También se tienen en cuenta el hueco que deja y su sombra (`box-shadow`): no hace falta `padding` para eso.

Las reglas van en el test (`regions`, `ignore`) o en un archivo aparte, `eyeshine/regions/<check-id>.json`, para poder editarlas sin tocar el test. Si un selector no encuentra ningún elemento en la página, la comprobación no falla, pero todos los resúmenes e informes lo avisan, porque un selector mal escrito no protege nada. Añade `optional: true` a la región cuando sea normal que el elemento no esté.

Si algo está en muchas páginas, como un reloj en la cabecera, escribe la regla una sola vez en la configuración, con `ignore` o `regions`. Se aplica a todas las comprobaciones que tengan el elemento, y una regla de un test para el mismo `selector` la sustituye. Estas reglas necesitan un `selector`. Cuando una comprobación no coincide y una de estas reglas no ha encontrado nada en ninguna página, el resumen lo dice.

## Configuración

`eyeshine.config.ts` (o `.mts`, `.js`, `.mjs`, `.json`), en la raíz del proyecto. Todo es opcional; sin un bloque `ai`, eyeshine es totalmente determinista.

```ts
import { defineConfig } from "eyeshine";

export default defineConfig({
  baselinesDir: "eyeshine/baselines", // en Git
  outputDir: ".eyeshine", // ejecuciones e informes (añádelo a .gitignore)
  comparison: { threshold: 0.1, maxDiffRatio: 0 },
  ignore: ["[data-testid=clock]"], // en todas las comprobaciones
  regions: [{ type: "displacement", selector: ".chat", maxShift: 20 }], // en todas las comprobaciones
  ai: {
    provider: {
      type: "openai-compatible",
      baseURL: "http://localhost:11434/v1", // Ollama, llama.cpp, vLLM, OpenAI…
      model: "qwen2.5vl:7b",
      apiKeyEnv: "OPENAI_API_KEY", // el NOMBRE de la variable, nunca la clave
      temperature: 0, // el valor por defecto
    },
    rescue: "review", // "off" | "review" (pasa en ámbar y lo aprueba una persona) | "pass"
    explain: true, // explica todas las diferencias que queden
  },
});
```

**GitHub Copilot.** `provider: { type: "github-copilot", model: "auto" }` usa tu plan de Copilot, también el gratuito. Instala su SDK junto a eyeshine: `npm install --save-dev @microsoft/copilot-sdk` (unos 250 MB).

- Con `auto`, Copilot elige el modelo de cada pregunta, y los informes dicen cuál ha respondido. El plan gratuito solo permite esto. Con un plan de pago puedes indicar un modelo.
- Inicia sesión con la variable que indiques en `apiKeyEnv`; si no indicas ninguna, con `COPILOT_GITHUB_TOKEN`, `GH_TOKEN` o `GITHUB_TOKEN`; y si tampoco existen, con tu sesión del comando `copilot` o `gh`.
- En GitHub Actions: [Integración con GitHub](docs/github.md#github-copilot-on-github-actions).
- Se rechaza un modelo que no pueda ver imágenes, y también su respuesta cuando lo ha elegido Copilot.
- En los planes individuales, gratuitos o no, GitHub puede entrenar sus modelos con lo que recibe, capturas incluidas, salvo que [lo desactives](https://docs.github.com/en/copilot/how-tos/manage-your-account/manage-policies).
- El SDK no permite ajustar la temperatura, así que la misma pregunta puede tener respuestas algo distintas. La caché de veredictos se queda con la primera.

**Temperatura.** eyeshine pregunta con temperatura `0`, para que las respuestas se repitan lo más posible. Cámbiala con `temperature`, de `0` a `2`, en cualquier proveedor menos GitHub Copilot.

- `0` no promete las mismas palabras cada vez: un modelo puede explicar la misma decisión de formas distintas. Lo que hace que un resultado se repita es la caché de veredictos en tu equipo y las respuestas grabadas en CI.
- Muchos modelos de razonamiento solo aceptan su propia temperatura. Cuando uno rechaza el valor por defecto, eyeshine vuelve a preguntar sin él. Si rechaza un valor que has elegido tú, verás su error.
- Google recomienda `1` para Gemini 3 y, a partir de Gemini 3.6 Flash, sus modelos ignoran cualquier valor.

**Solo con un modelo en tu equipo.** Envuelve el proveedor: `provider: { type: "replay", record: <provider> }`. Tu modelo responde en tu equipo, sus respuestas se guardan en `eyeshine/cassettes` y el CI las repite. Cuando el CI tiene una pregunta sin respuesta, `npx eyeshine record --pr <number>` la responde en tu equipo: [Respuestas grabadas](docs/recorded-answers.md).

**Qué se envía al modelo.** Solo cuando una comprobación no coincide con su baseline: recortes de las zonas que han cambiado o de las regiones de IA y, para rescatar una comprobación, una copia reducida de toda la captura. Las regiones `ignore` pueden aparecer en ellos; usa `stabilize.hide` para lo que nunca deba enviarse. Sin un bloque `ai`, nada sale de tu equipo. No hay telemetría.

**Qué puede hacer la IA.** Una región de IA que el modelo rechaza hace fallar la comprobación (`ai-rejected`): la regla de quien escribe el test siempre manda. Un rescate de la imagen completa solo acepta diferencias que una persona no puede ver y, con `rescue: "review"`, necesita la aprobación de una persona. Si la IA falla o duda, se mantiene el resultado determinista. [Evaluación de la IA](docs/ai-eval.md) explica cómo medir un modelo con tus propias capturas usando `eyeshine eval`.
