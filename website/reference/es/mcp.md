---

title: Servidor MCP
description: Un servidor MCP de solo lectura para asistentes de IA.
source: 75775bbd330e
---

`eyeshine mcp` es un servidor de [Model Context Protocol](https://modelcontextprotocol.io) por stdio. Permite que un asistente de IA (Claude Code, VS Code, Cursor o cualquier cliente MCP) examine las ejecuciones de tus tests visuales: qué ha fallado, por qué, las imágenes y qué regiones describirían contenido dinámico legítimo.

Es de **solo lectura**. No hay ninguna herramienta para aprobar, rechazar o actualizar baselines: esas decisiones son de las personas (DECISIONS.md D-020). El asistente puede indicarte que uses `eyeshine ui` o `eyeshine approve`.

## Configuración

Ejecútalo desde la raíz del proyecto (donde está `eyeshine.config.*`); lee la misma configuración que los demás comandos.

```json
{
  "mcpServers": {
    "eyeshine": { "command": "npx", "args": ["eyeshine", "mcp"] }
  }
}
```

## Herramientas

| Herramienta        | Entrada                                                     | Devuelve                                                                                                 |
| ------------------ | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `list_runs`        | `limit` (de 1 a 100; por defecto, 10)                       | Ejecuciones terminadas, de la más nueva a la más antigua, con el recuento por estado                     |
| `get_run`          | `runId`                                                     | Resumen de la ejecución, las comprobaciones que no han pasado (mensaje, estado de revisión) y los avisos |
| `get_check`        | `runId`, `checkId`                                          | Estado, mensaje, avisos, resultados de las regiones, veredictos de la IA y estado de revisión            |
| `get_check_images` | `runId`, `checkId`, `kinds?` (`baseline`, `actual`, `diff`) | Imágenes PNG                                                                                             |
| `suggest_regions`  | `runId`, `checkId`                                          | Un archivo de regiones con una región de IA por cada zona cambiada, en píxeles CSS                       |

Todas las herramientas responden con texto para el modelo y con `structuredContent` para los clientes que lo usan. Si la ejecución o la comprobación no existen, o los argumentos no son válidos, se devuelve un error de herramienta (`isError: true`) para que el modelo pueda corregirse.

`suggest_regions` solo propone rectángulos. Los prompts son de relleno: revísalos, describe qué puede cambiar y qué debe seguir igual, y guarda el archivo en `regionsDir` (por defecto, `eyeshine/regions/<checkId>.json`).

## Protocolo

- Transporte: stdio, un mensaje JSON-RPC 2.0 por línea; por stdout solo salen mensajes del protocolo (los diagnósticos van a stderr).
- Ciclo de vida: `initialize` / `notifications/initialized`, versiones del protocolo 2025-11-25, 2025-06-18 y 2025-03-26 (la del cliente si es compatible; si no, la más nueva). También se atienden las peticiones que llegan sin el saludo inicial.
- Métodos: `tools/list`, `tools/call`, `ping`. Una herramienta desconocida es un error JSON-RPC (-32602).
- Los archivos se leen con el mismo aislamiento de rutas que la interfaz de revisión: solo los artefactos que están dentro del directorio de la ejecución.
