---

title: Serveur MCP
description: Un serveur MCP en lecture seule pour les assistants d’IA.
source: 75775bbd330e
---

`eyeshine mcp` est un serveur [Model Context Protocol](https://modelcontextprotocol.io) sur stdio. Il permet à un assistant d’IA (Claude Code, VS Code, Cursor ou tout client MCP) d’examiner les exécutions de vos tests visuels : ce qui a échoué, pourquoi, les images, et quelles régions décriraient un contenu dynamique légitime.

Il est en **lecture seule**. Aucun outil ne permet d’approuver, de rejeter ou de mettre à jour des baselines : ces décisions sont réservées aux personnes (DECISIONS.md D-020). L’assistant peut vous orienter vers `eyeshine ui` ou `eyeshine approve`.

## Mise en place

Lancez-le depuis la racine du projet (là où se trouve `eyeshine.config.*`) ; il lit la même configuration que les autres commandes.

```json
{
  "mcpServers": {
    "eyeshine": { "command": "npx", "args": ["eyeshine", "mcp"] }
  }
}
```

## Outils

| Outil              | Entrée                                                      | Renvoie                                                                                                                |
| ------------------ | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `list_runs`        | `limit` (de 1 à 100, 10 par défaut)                         | Les exécutions terminées, de la plus récente à la plus ancienne, avec le nombre de vérifications par statut            |
| `get_run`          | `runId`                                                     | Le résumé de l’exécution, les vérifications qui ne sont pas passées (message, état de relecture) et les avertissements |
| `get_check`        | `runId`, `checkId`                                          | Statut, message, avertissements, résultats des régions, verdicts de l’IA et état de relecture                          |
| `get_check_images` | `runId`, `checkId`, `kinds?` (`baseline`, `actual`, `diff`) | Des images PNG                                                                                                         |
| `suggest_regions`  | `runId`, `checkId`                                          | Un fichier de régions avec une région d’IA par zone modifiée, en pixels CSS                                            |

Chaque outil répond avec du texte pour le modèle et avec `structuredContent` pour les clients qui l’utilisent. Une exécution ou une vérification inconnue et des arguments non valides sont signalés comme des erreurs d’outil (`isError: true`), pour que le modèle puisse se corriger.

`suggest_regions` ne propose que des rectangles. Les prompts sont provisoires : relisez-les, décrivez ce qui peut changer et ce qui doit rester identique, puis enregistrez le fichier dans `regionsDir` (`eyeshine/regions/<checkId>.json` par défaut).

## Protocole

- Transport : stdio, un message JSON-RPC 2.0 par ligne ; stdout ne transporte que des messages du protocole (les diagnostics vont sur stderr).
- Cycle de vie : `initialize` / `notifications/initialized`, versions du protocole 2025-11-25, 2025-06-18 et 2025-03-26 (celle du client si elle est prise en charge, sinon la plus récente). Les requêtes envoyées sans cet échange initial sont aussi traitées.
- Méthodes : `tools/list`, `tools/call`, `ping`. Un outil inconnu est une erreur JSON-RPC (-32602).
- Les fichiers sont lus avec le même isolement des chemins que l’interface de relecture : seulement les artefacts situés dans le dossier de l’exécution.
