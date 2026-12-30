---

title: Comandos
description: Todos los comandos de eyeshine y los sitios donde se revisan los cambios.
source: 383105fcae73
---

## Comandos

```text
eyeshine compare <baseline.png> <actual.png>   compara dos archivos PNG
eyeshine report [--single-file <file.html>]    informe HTML de una ejecución; en un solo archivo, con sus imágenes dentro
eyeshine approve | reject | update             decisiones de revisión
eyeshine ui                                    interfaz de revisión
eyeshine record [--pr <number>]                tu modelo responde a lo que el CI no pudo preguntar
eyeshine eval <dataset.json>                   puntúa un modelo de visión con pares etiquetados
eyeshine mcp                                   servidor MCP para asistentes de IA
eyeshine github [review]                       integración con GitHub Actions
```

`npx eyeshine --help` enumera todas las opciones.

**El informe.** Todas las ejecuciones escriben uno, en `.eyeshine/runs/<id>/report.html`. Primero salen las comprobaciones que necesitan atención, y el índice lleva a cada una. Para encontrar un test entre muchos, pulsa `/` y escribe parte de su título, su archivo, su proyecto o su identificador, en cualquier orden y sin acentos; Intro lleva al primer resultado.

## Revisión

| Dónde           | Cómo                                                                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Terminal        | `npx eyeshine update <check-id>`, `approve --all-pending --by <you>`, `reject <check-id>`                                                      |
| Navegador       | `npx eyeshine ui`: ejecuciones, vistas en paralelo, con deslizador, superpuestas o de diferencias, y las tres decisiones                       |
| Pull request    | Comentario con imágenes, una casilla por decisión y `/eyeshine approve`: [Integración con GitHub](docs/github.md)                              |
| Asistente de IA | `npx eyeshine mcp`: servidor MCP de solo lectura (ejecuciones, comprobaciones, imágenes, sugerencias de regiones): [Servidor MCP](docs/mcp.md) |

Una persona elige entre tres decisiones: **update** (el cambio se queda: la captura pasa a ser la baseline), **approve** (solo esta vez: la baseline no cambia) y **reject** (es un fallo).

Las decisiones van unidas a las diferencias sobre las que se tomaron: cualquier otro cambio necesita otra revisión, pero lo que se ignora (un reloj, un anuncio) no. Solo deciden las personas, nunca la IA. Más en [Revisar lo que rescata la IA](docs/review.md).
