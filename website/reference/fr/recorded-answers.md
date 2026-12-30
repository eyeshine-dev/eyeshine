---

title: Réponses enregistrées
description: Votre modèle répond sur votre machine et la CI répète ses réponses, sans modèle ni clé.
source: c1bd2cbc8e01
---

Votre modèle répond sur votre machine et la CI répète ses réponses. La CI n’a alors besoin ni de modèle, ni de clé, ni de quota, et un même changement donne toujours le même résultat.

Utilisez-les quand seule votre machine peut joindre le modèle (Ollama, llama.cpp), pour les pull requests depuis des forks, qui ne reçoivent pas les secrets, ou si vous voulez que la CI donne toujours le même résultat.

**Quand elles ne suffisent pas.** Chaque réponse porte sur un changement : ces pixels exacts dans la baseline et dans la capture. Si le contenu change tout seul, comme une offre fournie par un service, chaque nouvelle offre est une nouvelle question. Testez avec des données fixes, ou utilisez un modèle que la CI peut joindre.

## Configuration

Enveloppez votre fournisseur dans `replay` :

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

| Option        | Ce que c’est                                            | Par défaut                               |
| ------------- | ------------------------------------------------------- | ---------------------------------------- |
| `record`      | Votre modèle : n’importe lequel des autres fournisseurs |                                          |
| `cassetteDir` | Dossier des réponses. Versionnez-le avec vos tests      | `eyeshine/cassettes`                     |
| `mode`        | Quand votre modèle est interrogé                        | `auto` sur votre machine, `replay` en CI |

| Mode     | Ce qu’il fait                                                                                  |
| -------- | ---------------------------------------------------------------------------------------------- |
| `auto`   | Utilise la réponse enregistrée. S’il n’y en a pas, interroge votre modèle et l’enregistre      |
| `replay` | N’utilise que des réponses enregistrées, sans rien demander. S’il n’y en a pas, le test échoue |
| `record` | Interroge toujours votre modèle et enregistre de nouveau sa réponse                            |

La variable `EYESHINE_AI_REPLAY` change le mode d’une exécution : `EYESHINE_AI_REPLAY=record npx playwright test`.

## Répondre à ce que la CI n’a pas pu demander

Chaque système dessine le texte à sa façon : ce que vous enregistrez sur un Mac ne sert à rien à une CI sous Linux. N’essayez pas de les faire coïncider : répondez aux questions de la CI.

1. Poussez votre changement. S’il n’a pas de réponse enregistrée, la vérification échoue et l’exécution garde la question, avec ses images.
2. Téléchargez les questions. Avec l’[action](docs/github.md), le commentaire de la pull request et le résumé du job donnent le lien. Sur une autre CI, conservez `.eyeshine/runs` comme artefact, même quand les tests échouent.
3. Répondez-y sur votre machine, dans le dossier du projet :

   ```sh
   npx eyeshine record --from ~/Downloads/eyeshine-report-questions.zip
   ```

4. Versionnez `eyeshine/cassettes` et poussez. Les tests utilisent les réponses sans rien demander à personne.

- `--from` accepte le ZIP ou un dossier, car certains navigateurs décompressent ce qu’ils téléchargent. Sans lui, la commande répond aux questions de la dernière exécution sur votre machine.
- Un rejet est enregistré aussi, et le test échoue alors avec l’explication. Pour reposer la question, supprimez son fichier et relancez la commande.
- Une réponse qu’eyeshine ne peut pas lire n’est pas enregistrée.
- Utilisez la même version d’eyeshine sur votre machine et en CI : une autre peut poser la question autrement.
- `npx eyeshine record --export <dir>` y copie les questions de la dernière exécution, pour une CI qui ne veut publier qu’elles. L’action s’en charge.

**Vous pouvez aussi ne pas répondre.** Si la capture est correcte, [acceptez-la comme nouvelle baseline](docs/github.md#accepting-a-new-baseline) : il n’y a plus de différence, donc plus rien à demander. Pour un changement isolé, c’est souvent le plus rapide.

## Les relire comme du code

Chaque réponse est un fichier JSON avec la question, le modèle, ce qu’il a dit et quand. Quiconque peut le modifier peut transformer un rejet en acceptation : dans une pull request, regardez donc `eyeshine/cassettes` comme vous regardez les baselines.

Dans une pull request depuis un fork, c’est aussi le code du fork qui a écrit les questions. Comparez les captures de son rapport avec ce que dit votre modèle avant de versionner les réponses.

Les réponses qu’aucun test n’utilise plus ne gênent pas. Pour faire le ménage, supprimez le dossier et répondez de nouveau à ce que demande la CI.
