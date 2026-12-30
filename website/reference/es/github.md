---

title: Integración con GitHub
description: Workflows, casillas de revisión, cambios de baseline, forks y modelo de seguridad.
source: e21d857bb3c6
---

eyeshine informa en las pull requests y permite decidir sobre los cambios que rescata la IA sin salir de GitHub:

- un **resumen del job** y un **comentario** con los resultados de cada ejecución: las explicaciones completas de la IA y, una junto a otra, **la baseline, la captura y las diferencias**;
- un **estado de commit propio, `eyeshine/review`**: en rojo mientras un cambio rescatado por la IA espera revisión o se ha rechazado, y en verde cuando las personas lo han aprobado todo (conviértelo en obligatorio con la protección de ramas);
- **una casilla por decisión** en el comentario (nueva baseline, solo esta vez o fallo) y los comentarios `/eyeshine update`, `approve` y `reject`, que se comprueban con los permisos que la persona tiene en el repositorio. Una nueva baseline se sube a la rama de la pull request, y los tests visuales se ejecutan otra vez.

El job de tests no cambia: las comprobaciones rescatadas por la IA no lo hacen fallar. La revisión es una señal aparte, así que un reloj caprichoso nunca bloquea un merge y un cambio real nunca se mergea sin que nadie lo vea.

## Workflows

### 1. Tus tests visuales (pull_request)

```yaml
name: visual
on:
  pull_request:
  workflow_dispatch: # prueba las baselines aceptadas en la pull request
permissions:
  contents: write # imágenes del comentario (rama eyeshine-images); con "read" también funciona, sin imágenes
  pull-requests: write
  issues: write
  statuses: write
jobs:
  e2e:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: actions/setup-node@v7
        with: { node-version: 22 }
      - run: npm ci && npx playwright install --with-deps chromium
      - uses: eyeshine-dev/eyeshine@v1
        with:
          command: decisions # se respeta lo que ya se ha decidido en la pull request
      - run: npx playwright test
      - if: ${{ !cancelled() }}
        uses: eyeshine-dev/eyeshine@v1
```

`eyeshine github` (lo que ejecuta la acción) escribe el resumen del job, publica `eyeshine/review` en el último commit de la pull request y comenta los resultados. Las decisiones que ya se han tomado en la pull request se aplican a la nueva ejecución si la evidencia no ha cambiado (las mismas diferencias respecto a la misma baseline, enseñen lo que enseñen las zonas ignoradas); cualquier otra cosa necesita otra revisión.

**Un comentario por ejecución.** Los resultados distintos de los anteriores van en un comentario nuevo, que dice qué ha cambiado desde entonces (`home`: ai-rescued → passed). El comentario anterior se queda como historial, con sus imágenes y quién decidió qué, pero ya sin casillas y con un enlace al siguiente. Una ejecución con los mismos resultados actualiza el último comentario, así que los commits que no cambian nada visual no llenan la conversación.

**Las decisiones, antes de los tests.** `command: decisions` (`eyeshine github decisions`) trae las decisiones tomadas en la pull request. Mientras las diferencias sean las mismas, no se vuelve a preguntar a la IA: un modelo puede responder otra cosa la segunda vez, y un cambio aprobado fallaría. Sin este paso todo funciona, pero eso puede ocurrir.

**Imágenes.** GitHub no tiene una API para adjuntar imágenes a los comentarios, así que eyeshine sube la baseline, la captura y las diferencias de las comprobaciones que salen en el comentario a una rama propia (`eyeshine-images`, que se crea la primera vez; un commit por ejecución) y las enlaza por el sha del commit. En los repositorios privados las ven quienes tienen acceso. Sin `contents: write`, el comentario se publica sin imágenes. La rama solo contiene imágenes: bórrala o vacíala cuando quieras (los comentarios antiguos se quedarán sin ellas). Se desactivan con `images: "false"`.

**Informe.** La acción sube el informe HTML de la ejecución, un solo archivo con sus imágenes dentro, como un artefacto que se abre en el navegador, y el comentario lo enlaza (`Open the full report`). Para abrirlo hace falta acceso al repositorio. Si varios jobs de un workflow usan la acción, dale a cada uno su propio `report-name`. Se desactiva con `report: "false"`; con `report-url` puedes enlazar un informe que publiques tú. El mismo informe está en todas las ejecuciones: `.eyeshine/runs/<id>/report.html`. Tiene un índice y un buscador; en un servidor que bloquee los scripts, solo funciona el índice.

Una ejecución de `workflow_dispatch` encuentra su pull request a partir de la rama.

**Pull requests desde forks.** GitHub les da un token de solo lectura, digan lo que digan los `permissions`, así que eyeshine no puede publicar el comentario, las imágenes ni el estado `eyeshine/review`. Los resultados están en el resumen del job; sube `.eyeshine/runs` como artefacto para ver las imágenes. Qué cambia:

- El paso falla mientras la ejecución tenga cambios rescatados por la IA sin revisar: sin el estado, nada más impediría mergear un cambio que nadie ha revisado. Si no hay nada que revisar, termina bien.
- Para aceptar un cambio así, alguien del proyecto abre el artefacto con `eyeshine ui --from <artifact.zip>`, acepta la captura como nueva baseline y la sube a la rama de la pull request.
- No hagas obligatorio `eyeshine/review` si aceptas pull requests desde forks: nunca llegaría. Haz obligatorio el job de los tests visuales.
- No cambies el workflow a `pull_request_target` para conseguir un token de escritura: ejecutaría con él el código del fork.

En las pull requests del propio repositorio, un token sin los permisos necesarios sigue siendo un error: corrige `permissions`.

### GitHub Copilot en GitHub Actions

GitHub no puede llegar a un modelo que está en tu equipo. A Copilot sí, también con su plan gratuito (`provider: { type: "github-copilot", model: "auto" }`):

1. Crea un [token de permisos específicos](https://github.com/settings/personal-access-tokens/new?name=eyeshine&description=Copilot+for+visual+tests&expires_in=90&user_copilot_requests=read) de tu cuenta personal. El único permiso que necesita es **Copilot Requests** (permisos de la cuenta).
2. Guárdalo como el secreto `COPILOT_GITHUB_TOKEN` del repositorio.
3. Añádelo al paso que ejecuta los tests, y a ningún otro:

   ```yaml
   - run: npx playwright test
     env:
       COPILOT_GITHUB_TOKEN: ${{ secrets.COPILOT_GITHUB_TOKEN }}
   ```

- Las preguntas cuentan en el plan de quien creó el token. Si se agota el cupo, las regiones de IA que hayan cambiado fallan: nunca se aceptan sin una respuesta.
- En un repositorio de una organización que paga Copilot no hace falta token: añade `copilot-requests: write` a los `permissions` y `GITHUB_TOKEN: ${{ github.token }}` al `env` del paso.
- Las pull requests desde forks no reciben secretos. Usa para ellas [respuestas grabadas](docs/recorded-answers.md), o para todas las ejecuciones si quieres siempre el mismo resultado. Este repositorio hace las dos cosas: `.github/workflows/visual.yml`.

### Un modelo en tu propio equipo

Con [respuestas grabadas](docs/recorded-answers.md), tu modelo responde en tu equipo y GitHub repite lo que dijo. Si un cambio aún no tiene respuesta, su comprobación falla y la acción sube las preguntas como el artefacto `<report-name>-questions`. El comentario y el resumen del job tienen el enlace y dicen cómo responder:

```sh
npx eyeshine record --from ~/Downloads/eyeshine-report-questions.zip
```

En un monorepo, indica en `working-directory` de la acción el directorio que contiene los tests visuales.

### 2. Casillas y comandos de revisión (issue_comment)

```yaml
name: visual review
on:
  issue_comment:
    types: [created, edited]
permissions:
  contents: write # cambios de baseline: un commit en la rama de la pull request
  actions: write # lanza los tests visuales de una nueva baseline
  pull-requests: write
  issues: write
  statuses: write
concurrency:
  group: eyeshine-review-${{ github.event.issue.number }}
jobs:
  review:
    if: github.event.issue.pull_request && contains(github.event.comment.body, '/eyeshine')
    runs-on: ubuntu-latest
    steps:
      - uses: eyeshine-dev/eyeshine@v1
        with:
          command: review
          dispatch-workflow: visual.yml # nombre del archivo del primer workflow
```

`created` atiende los comandos; `edited`, las casillas (marcar una casilla edita el comentario). Este workflow **nunca descarga ni ejecuta el código de la pull request**: ejecuta el paquete publicado y lee lo que necesita del comentario del bot. Es importante porque los workflows de `issue_comment` se ejecutan con un token de escritura, también en las pull requests desde forks.

## Revisar

En el comentario de la última ejecución, cada comprobación rescatada por la IA enseña la explicación de la IA, las tres imágenes y:

```text
Review: ⏳ awaiting review
- [ ] Approve and make it the new baseline
- [ ] Approve only this time, keep the current baseline
- [ ] Reject, it is a bug
```

- **Nueva baseline** (la primera), para un cambio que se queda: mira [Aceptar una nueva baseline](#accepting-a-new-baseline).
- **Solo esta vez** (la segunda), para una diferencia puntual. La baseline no cambia y la decisión se guarda en esta pull request, así que, si la diferencia sigue ahí, la siguiente pull request volverá a preguntar.

Marca **Approve only this time** o **Reject**: el bot anota la decisión y actualiza la línea (`✅ approved by …`) y `eyeshine/review`. La casilla se queda marcada: enseña la decisión actual.

**Cambiar de idea.** Desmarca la casilla para retirar la decisión, o marca otra para sustituirla. Con una baseline nueva funciona igual: mira [Deshacer una baseline](#taking-a-baseline-back). Usa el último comentario: los anteriores ya no tienen casillas. También puedes comentar:

```text
/eyeshine approve                         aprueba, solo esta vez, todos los cambios rescatados que esperan revisión
/eyeshine approve <check-id> [...]        aprueba algunas comprobaciones (sus identificadores están en el comentario)
/eyeshine update <check-id> [...]         convierte las capturas nuevas en baselines
/eyeshine reject <check-id> -- <reason>   rechaza con un motivo: el estado de revisión sigue en rojo
/eyeshine undo <check-id> [...]           retira la decisión o recupera la baseline anterior
```

- Solo deciden las personas con permiso **write**, **maintain** o **admin**. Los bots nunca, y la IA tampoco.
- Quien abre la pull request puede revisar sus propios cambios visuales, así que una sola persona puede terminar el trabajo. Exigir que otra apruebe la pull request es cosa de la protección de ramas; para exigirlo también en los cambios visuales, usa `allow-self-approval: "false"`.
- Una decisión va unida a la huella de la evidencia. Si un push posterior cambia las diferencias, la decisión deja de valer y la comprobación vuelve a esperar revisión.
- El título y los recuentos del comentario se actualizan con cada decisión.
- Una comprobación que falla (`failed`, `ai-rejected`) no tiene «solo esta vez»: corrígela o acepta la captura como nueva baseline.

### Aceptar una nueva baseline

Las comprobaciones que fallan, las rechazadas, las rescatadas y las nuevas tienen la casilla **Approve and make it the new baseline** (si se han publicado las imágenes). Márcala, o comenta `/eyeshine update <check-id> [...]`: el bot sube la captura a la rama de la pull request como nueva baseline (un commit, `eyeshine: accept … new baseline(s)`), marca la casilla con `committed in <sha> by <you>` y deja `eyeshine/review` pendiente en el commit nuevo. Puedes aceptar más baselines sin esperar a los tests.

GitHub nunca lanza por sí solo los workflows de un commit hecho por otro workflow: esperan a que alguien con permiso de escritura pulse **Approve workflows to run** al final de la pull request. Con `dispatch-workflow`, eyeshine lanza los tests visuales (ese workflow necesita el evento `workflow_dispatch`, y el de revisión, `actions: write`). Tus otros workflows siguen esperando a ese botón; si lo pulsas, los tests visuales se ejecutan por segunda vez. Sin `dispatch-workflow`, el comentario pide que lo pulses.

- Hace falta permiso **write** (quien abre la pull request puede actualizar la suya) y `contents: write` en el workflow de revisión. Si la protección de ramas prohíbe los push de GitHub Actions, no se puede (el bot dice por qué).
- No se permite en pull requests desde **forks** (el token no puede subir nada a ellos): descarga el artefacto de la ejecución y usa `eyeshine ui --from <artifact.zip>` en tu equipo.
- No se permite si la rama tiene commits posteriores a los resultados: espera a la nueva ejecución.
- La captura es la misma imagen que se publicó en el comentario, así que se sube exactamente lo que has visto.

### Deshacer una baseline

Desmarca la casilla, marca otra de la misma comprobación o comenta `/eyeshine undo <check-id>`: el bot recupera la imagen anterior con otro commit (o borra la nueva, si no había ninguna) y vuelve a lanzar los tests visuales.

Cuando los tests ya pasan con la baseline nueva, su comprobación deja de salir en los resultados. El comentario enumera entonces las **baselines aceptadas en esta pull request**, cada una con su casilla, hasta que se mergea. Después, cámbialas con Git.

- Necesita el mismo permiso que aceptarla.
- No se permite si el archivo ya no es la captura aceptada, porque otro commit lo ha cambiado: ese cambio se perdería.

## Modelo de seguridad

- Solo se confía en el comentario si lo ha escrito el bot: los comentarios de otras personas que lo imiten se ignoran, así que nadie puede falsificar una aprobación con un comentario.
- Al marcar o desmarcar una casilla, del comentario editado solo se leen las casillas. Las decisiones se anotan sobre el comentario tal como lo escribió el bot, que se restaura antes, así que editar los datos ocultos a la vez que se marca una casilla no cambia nada. Las casillas marcadas sin permiso, o Approve y Reject a la vez, se deshacen y se responde.
- Las decisiones se guardan codificadas en el comentario de la última ejecución, junto con la lista de comprobaciones que se pueden revisar y el commit que se probó. Una revisión nunca pone en verde un commit que aún no se ha probado: si haces un push mientras se anota una decisión, la aplicará la siguiente ejecución.
- Las explicaciones de la IA se escriben como texto sin formato (una página bajo test podría intentar que el modelo escribiera enlaces, imágenes o menciones). El texto de los comentarios aparece como código en las respuestas del bot.
- Las personas con permiso de escritura pueden editar cualquier comentario, también los del bot; el historial del comentario es tan fiable como tu lista de personas con ese permiso.
- Los cambios de baseline solo escriben archivos `.png` en las rutas que calcula el job de tests (validadas: sin `..` y nada dentro de `.github/` ni `.git/`), solo en la rama de la pull request de este repositorio, solo para el commit que se probó y solo como avance rápido.
- La acción pasa sus parámetros al script con variables de entorno, nunca por interpolación.

## Sin la acción

```sh
npx eyeshine github [--report-url <url>] [--no-comment] [--no-images] [--images-branch <name>] [--bot-login <login>]
npx eyeshine github decisions [--bot-login <login>]
npx eyeshine github review [--disallow-self-approval] [--bot-login <login>] [--dispatch-workflow <file>]
```

Indica `--bot-login` (o `EYESHINE_BOT_LOGIN`) cuando los comentarios los escriba una GitHub App o un token personal en lugar de `github-actions[bot]`.
