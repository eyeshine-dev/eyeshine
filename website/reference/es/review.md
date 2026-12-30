---

title: Revisar lo que rescata la IA
description: Aprobar, rechazar y actualizar; la interfaz de revisión y el editor de regiones.
source: 4d850c508439
---

Con `ai.rescue: "review"`, una comprobación que no pasa la comparación de píxeles, pero que la IA considera equivalente, queda como **`ai-rescued`**: el test pasa (en ámbar en los informes) y la ejecución anota una **revisión pendiente**.

```sh
eyeshine update <checkId...>               # el cambio se queda: la captura pasa a ser la baseline
eyeshine approve <checkId...>              # una diferencia puntual: se mantiene la baseline
eyeshine approve --all-pending --reason "anti-aliasing only"
eyeshine reject <checkId...> --reason "the badge is cut"   # es un fallo: las siguientes ejecuciones fallan
```

`approve` no cambia la baseline, a diferencia de otras herramientas. La aprobación se guarda en `.eyeshine`, que no está en Git, así que CI y las demás personas volverán a preguntar mientras la diferencia siga ahí. Cuando un cambio se queda, usa `update` y sube la imagen nueva.

- **Cambiar de idea:** decide otra vez, con otro comando u otro botón; cuenta la última decisión. Después de `update`, la imagen anterior sigue en Git hasta que subas la nueva: `git restore <baseline>`.
- Los comandos actúan sobre la última ejecución (`--run <id>` para otra) y reescriben su manifiesto y su informe HTML.
- El nombre de quien revisa sale de `--by`, `EYESHINE_REVIEWER` o `git config user.name`.
- Las decisiones van unidas a la evidencia: la baseline y los píxeles que han cambiado y que ninguna región cubre. Se guardan en `.eyeshine/reviews.json` y sirven para las siguientes ejecuciones mientras esas diferencias sean las mismas. Lo que cambia dentro de una región que pasa (un reloj ignorado, una oferta que acepta la IA) no las anula; cualquier otro cambio pide otra revisión. Si cambia el tamaño de la captura, la evidencia es la captura entera.
- Un rescate rechazado cuenta como fallo en todos los resúmenes y hace fallar el test en las siguientes ejecuciones con la misma evidencia.
- `update` también sirve para comprobaciones `failed` y `ai-rejected`.

## Comprobaciones que no se han podido ejecutar

Una comprobación que se rompe antes de poder compararse (la captura agota el tiempo, el elemento no existe, un archivo de regiones no es válido, la baseline no es una imagen legible) se registra con el estado **`error`** y el motivo, y la ejecución sale en rojo en todas partes: terminal, resumen del job, comentario de la pull request, informe e interfaz de revisión. No hay nada que aprobar ni rechazar: arregla la causa y vuelve a ejecutarla. Un reintento que sale bien sustituye al error. Si un test falla antes de llegar a su comprobación visual (por ejemplo, en `page.goto`), no hay comprobación que registrar: lo cuenta el propio runner.

## Interfaz de revisión

```sh
eyeshine ui            # imprime http://127.0.0.1:<port>/?token=… (añade --open para abrir el navegador)
```

- Lista de ejecuciones → comprobaciones que necesitan atención (filtros, búsqueda; `/` va al buscador) → detalle de la comprobación.
- Cuatro vistas para comparar: en paralelo, con deslizador, superpuestas (opacidad) y diferencias (`1`–`4`).
- Resultados de las regiones, avisos (selectores de región que no encuentran ningún elemento), veredictos de la IA y estado de revisión de cada comprobación.
- **Approve and make it the new baseline** (`u`), **Approve only this time, keep the current baseline** (`a`) y **Reject, it is a bug** (`r`), con un motivo opcional; «Approve N pending only this time» para toda la ejecución. `j` / `k` van a la comprobación siguiente / anterior.
- Desde una comprobación, **Edit regions** abre el editor de regiones sobre la captura de la ejecución (siguiente apartado); también permite probar reglas de IA.
- Solo se puede llegar al servidor desde este equipo; el token de la URL da acceso durante la sesión del navegador (DECISIONS.md D-022).

### Editar regiones

Desde una comprobación, **Edit regions** abre el editor sobre la captura de la ejecución (ruta `#/runs/<run>/checks/<check>/regions`).

- Elige un tipo en la barra (Ignore, Tolerance, Displacement, AI rule) y arrastra sobre la captura para dibujar una región. Arrastra una región para moverla y sus tiradores para cambiar su tamaño; las flechas mueven la región seleccionada 1 px (con Mayús, 10 px); Supr o Retroceso la borran.
- El panel lateral enumera las regiones en el orden en que se aplican; el formulario edita la seleccionada: nombre, tipo y los ajustes de ese tipo (Maximum shift en las de desplazamiento, Allowed difference en las de tolerancia y desplazamiento, Rule for the AI en las de IA). El margen (Padding) está en **More options**. En una región de desplazamiento, un recuadro discontinuo enseña hasta dónde puede moverse. Las reglas escritas en el código del test o en la configuración no aparecen en la lista; las regiones de la ejecución se dibujan discontinuas como contexto.
- Las zonas que han cambiado en la ejecución tienen un contorno: rojo = sin cubrir, ámbar = cubierta en parte, verde = cubierta por las regiones que estás editando. La línea de encima de la captura las cuenta. La vista previa es solo geométrica: las regiones se aplican en la siguiente ejecución.
- **Suggest from changes** añade una región de IA por cada zona cambiada que aún no esté cubierta; hay que escribir la regla de cada una antes de guardar.
- **Save** escribe `<regionsDir>/<checkId>.json` (por defecto, `eyeshine/regions/`), el mismo archivo de regiones que cargan los runners para esa comprobación; súbelo con los tests. Guardar una lista vacía borra el archivo. No se puede guardar mientras una región tenga un problema (por ejemplo, una región de IA sin regla). **Revert** vuelve a lo último guardado; si sales del editor con cambios sin guardar, te pregunta antes.

#### Probar una regla de IA

Con una región de IA seleccionada, **Try this rule** pregunta al modelo configurado (la sección `ai` de la configuración) por esa región de las capturas de la ejecución, antes de guardar. Se activa cuando la región tiene una regla.

La respuesta enseña el resultado (Accepted; Rejected; Unsure, con una confianza menor que `ai.minConfidence`; No change, cuando no ha cambiado ningún píxel dentro de la región y no se pregunta al modelo; o Error), con la confianza, la explicación del modelo, el proveedor, el modelo y el tiempo (o «from the cache»), y la petición exacta que se ha enviado.

La prueba envía la misma petición que enviaría el runner para esa región (el mismo recorte, el mismo prompt y el mismo modelo) y guarda la respuesta en la misma caché de veredictos. Por eso, con `ai.cache` activado (lo está por defecto), la siguiente ejecución la reutiliza; con la caché desactivada se vuelve a preguntar al modelo, y puede responder otra cosa. Con [respuestas grabadas](docs/recorded-answers.md) no hay esa caché: la respuesta se graba y la siguiente ejecución la repite. Ponle nombre a la región: las que no lo tienen se etiquetan de forma distinta en una prueba y en una ejecución, así que no comparten la respuesta. Las regiones del código que se solapan con la que pruebas pueden cambiar la imagen de diferencias que ve el modelo.

Al cambiar la regla (o la región) se borra la respuesta; si vuelves al texto que probaste, aparece de nuevo.

Cada prueba es una petición real al modelo con tu clave, y solo empieza al pulsar el botón; el servidor hace una prueba cada vez. Sin una sección `ai`, el botón explica que la IA no está configurada; si falta una clave, se dice el nombre de su variable.

Ejemplo comprobado: en la ejecución `price-change` de la demo, con el modelo local, la regla «The prices must not change.» se rechazó (confianza 0,99) y «Prices may change; the item name and the layout must stay the same.» se aceptó (0,97). Con la segunda regla guardada, la siguiente ejecución pasó reproduciendo la respuesta grabada, sin modelo y sin clave.

Ejemplo comprobado: en la variante `price-change` de la demo cambia el precio del café con leche; al dibujar encima una región Ignore y guardarla, la siguiente ejecución pasó, porque la región absorbió los 66 píxeles que habían cambiado. Ignorar un precio es solo para la demostración; en un proyecto real, un cambio de precio es una regresión que hay que corregir o aceptar como nueva baseline.

El editor solo escribe el archivo de regiones de una comprobación que pertenece a una ejecución, con el mismo esquema que usan los runners, y necesita el mismo token y las mismas protecciones de origen que las decisiones de revisión.

### Revisar en tu equipo una ejecución de CI

Descarga el artefacto de la ejecución (el directorio `.eyeshine` que sube tu workflow) y ábrelo desde tu copia del repositorio:

```sh
eyeshine ui --from ~/Downloads/eyeshine-report.zip   # o un directorio ya descomprimido
```

Las ejecuciones se leen del artefacto (un ZIP se descomprime en un directorio temporal, que se borra al cerrar la interfaz); al aceptar una captura como nueva baseline, se escribe en **tu copia del repositorio**, con la huella de la máquina de CI (`eyeshine/baselines/chromium-…-linux/`), lista para subirla. Las entradas del ZIP se comprueban antes de descomprimir (sin rutas absolutas ni `..`, y con límites de tamaño y de compresión).

Si apruebas el mismo ruido una y otra vez, conviértelo en una regla de región (una región de IA para el contenido dinámico, una de tolerancia para el ruido de dibujado) en vez de revisarlo cada vez.
