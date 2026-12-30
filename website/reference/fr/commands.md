---

title: Commandes
description: Toutes les commandes d’eyeshine et les endroits où l’on relit les changements.
source: 3dc286cce070
---

## Commandes

```text
eyeshine compare <baseline.png> <actual.png>   compare deux fichiers PNG
eyeshine report [--single-file <file.html>]    rapport HTML d’une exécution ; en un seul fichier, avec ses images à l’intérieur
eyeshine approve | reject | update             décisions de relecture
eyeshine ui                                    interface de relecture
eyeshine record [--from <dir|zip>]             votre modèle répond à ce que la CI n’a pas pu demander
eyeshine eval <dataset.json>                   note un modèle de vision sur des paires étiquetées
eyeshine mcp                                   serveur MCP pour les assistants d’IA
eyeshine github [review]                       intégration avec GitHub Actions
```

`npx eyeshine --help` énumère toutes les options.

**Le rapport.** Chaque exécution en écrit un, dans `.eyeshine/runs/<id>/report.html`. Les vérifications qui demandent de l’attention viennent en premier, et l’index mène à chacune. Pour trouver un test parmi beaucoup d’autres, appuyez sur `/` et écrivez une partie de son titre, de son fichier, de son projet ou de son identifiant, dans n’importe quel ordre et sans accents ; Entrée mène au premier résultat.

## Relecture

| Où             | Comment                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Terminal       | `npx eyeshine update <check-id>`, `approve --all-pending --by <you>`, `reject <check-id>`                                                  |
| Navigateur     | `npx eyeshine ui` : exécutions, vues côte à côte, avec curseur, superposées ou en différences, et les trois décisions                      |
| Pull request   | Commentaire avec images, une case par décision et `/eyeshine approve` : [Intégration avec GitHub](docs/github.md)                          |
| Assistant d’IA | `npx eyeshine mcp` : serveur MCP en lecture seule (exécutions, vérifications, images, suggestions de régions) : [Serveur MCP](docs/mcp.md) |

Une personne choisit entre trois décisions : **update** (le changement reste : la capture devient la baseline), **approve** (seulement cette fois : la baseline ne change pas) et **reject** (c’est un bug).

Les décisions sont liées aux différences sur lesquelles elles ont été prises : tout autre changement demande une nouvelle relecture, mais pas ce qui est ignoré (une horloge, une publicité). Seules les personnes décident, jamais l’IA. Plus de détails dans [Relire ce que l’IA a sauvé](docs/review.md).
