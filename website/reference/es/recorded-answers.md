---

title: Respuestas grabadas
description: Tu modelo responde en tu equipo y el CI repite sus respuestas, sin modelo ni clave.
source: c1bd2cbc8e01
---

Tu modelo responde en tu equipo y el CI repite sus respuestas. Así el CI no necesita modelo, ni clave, ni cupo, y el mismo cambio da siempre el mismo resultado.

Úsalas cuando solo tu equipo puede llegar al modelo (Ollama, llama.cpp), para las pull requests desde forks, que no reciben secretos, o si quieres que el CI dé siempre el mismo resultado.

**Cuándo no bastan.** Cada respuesta es sobre un cambio: esos píxeles exactos en la baseline y en la captura. Si el contenido cambia solo, como una oferta que viene de un servicio, cada una nueva es una pregunta nueva. Haz las pruebas con datos fijos o usa un modelo al que llegue el CI.

## Configuración

Envuelve tu proveedor en `replay`:

```ts
// eyeshine.config.ts
import { defineConfig } from "eyeshine";

export default defineConfig({
  ai: {
    provider: {
      type: "replay",
      record: {
        type: "openai-compatible",
        baseURL: "http://localhost:11434/v1", // Ollama
        model: "qwen3-vl:8b",
      },
    },
  },
});
```

| Opción        | Qué es                                          | Por defecto                         |
| ------------- | ----------------------------------------------- | ----------------------------------- |
| `record`      | Tu modelo: cualquiera de los otros proveedores  |                                     |
| `cassetteDir` | Carpeta de las respuestas. Súbela con tus tests | `eyeshine/cassettes`                |
| `mode`        | Cuándo se pregunta a tu modelo                  | `auto` en tu equipo, `replay` en CI |

| Modo     | Qué hace                                                                |
| -------- | ----------------------------------------------------------------------- |
| `auto`   | Usa la respuesta grabada. Si no hay, pregunta a tu modelo y la guarda   |
| `replay` | Solo usa respuestas grabadas y nunca pregunta. Si no hay, el test falla |
| `record` | Pregunta siempre a tu modelo y vuelve a guardar su respuesta            |

La variable `EYESHINE_AI_REPLAY` cambia el modo de una ejecución: `EYESHINE_AI_REPLAY=record npx playwright test`.

## Responde a lo que el CI no pudo preguntar

Cada sistema dibuja el texto a su manera, así que lo que grabas en un Mac no le sirve a un CI con Linux. No intentes que coincidan: responde a las preguntas del CI.

1. Sube tu cambio. Si no tiene una respuesta grabada, la comprobación falla y la ejecución guarda la pregunta, con sus imágenes.
2. Descarga las preguntas. Con la [acción](docs/github.md), el comentario de la pull request y el resumen del job tienen el enlace. En otro CI, guarda `.eyeshine/runs` como artefacto, también cuando los tests fallan.
3. Respóndelas en tu equipo, en la carpeta del proyecto:

   ```sh
   npx eyeshine record --from ~/Downloads/eyeshine-report-questions.zip
   ```

4. Haz commit de `eyeshine/cassettes` y súbelo. Los tests usan las respuestas sin preguntar a nadie.

- `--from` acepta el ZIP o una carpeta, porque algunos navegadores descomprimen lo que descargan. Sin él, el comando responde a las preguntas de la última ejecución en tu equipo.
- Un rechazo también se guarda, y entonces el test falla con la explicación. Para volver a preguntar, borra su archivo y repite el comando.
- Una respuesta que eyeshine no puede leer no se guarda.
- Usa la misma versión de eyeshine en tu equipo y en CI: otra puede preguntar de otra forma.
- `npx eyeshine record --export <dir>` copia ahí las preguntas de la última ejecución, para un CI que solo quiera publicar eso. La acción lo hace.

**También puedes no responder.** Si la captura es correcta, [acéptala como nueva baseline](docs/github.md#accepting-a-new-baseline): ya no hay diferencias, así que no hay nada que preguntar. Para un cambio suelto suele ser lo más rápido.

## Revísalas como el código

Cada respuesta es un archivo JSON con la pregunta, el modelo, lo que dijo y cuándo. Quien pueda editarlo puede convertir un rechazo en una aceptación, así que en una pull request mira `eyeshine/cassettes` igual que miras las baselines.

En una pull request desde un fork, las preguntas también las ha escrito el código del fork. Compara las capturas de su informe con lo que dice tu modelo antes de hacer commit de las respuestas.

Las respuestas que ya no usa ningún test no molestan. Para hacer limpieza, borra la carpeta y vuelve a responder a lo que pregunte el CI.
