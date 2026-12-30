---

title: Régions et configuration
description: Les types de région, eyeshine.config.ts et ce que l’IA peut faire.
source: 6b837d166acd
---

## Régions

| Type           | À utiliser pour                                                                    | Options                                                   |
| -------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `ignore`       | Le contenu qui ne compte jamais (publicités, avatars)                              |                                                           |
| `tolerance`    | Les zones qui peuvent différer un peu                                              | `maxDiffRatio` (obligatoire)                              |
| `displacement` | Les éléments qui peuvent bouger (boutons flottants, notifications)                 | `maxShift` (obligatoire), `maxDiffRatio` (`0` par défaut) |
| `ai`           | Le contenu qui peut changer dans le cadre d’une règle (horloges, prix, promotions) | `prompt` (obligatoire)                                    |

- Chaque région a besoin d’un `selector` ou d’un `rect` (`x`, `y`, `width`, `height`) et accepte `name`, `padding` (des pixels CSS ajoutés autour, `0` par défaut) et `optional`.
- Ce qu’une région ignore n’est plus testé : vérifiez-le avec une assertion classique (que l’horloge est là et affiche une heure).
- `maxDiffRatio` est la part des pixels de la région qui peut différer, de `0` à `1` : `0.05` correspond à 5 %.
- `maxShift` est la distance, en pixels CSS, dont l’élément peut bouger dans toutes les directions, de `1` à `500`. La place qu’il a quittée et son ombre (`box-shadow`) sont aussi prises en compte : aucun `padding` n’est nécessaire pour cela.

Les règles vont dans le test (`regions`, `ignore`) ou dans un fichier à part, `eyeshine/regions/<check-id>.json`, pour pouvoir les modifier sans toucher au test. Un sélecteur qui ne trouve aucun élément dans la page ne fait pas échouer la vérification, mais tous les résumés et rapports le signalent, car un sélecteur mal écrit ne protège rien. Ajoutez `optional: true` à la région quand il est normal que l’élément soit absent.

Pour ce qui est présent sur beaucoup de pages, comme une horloge dans l’en-tête, écrivez la règle une seule fois dans la configuration, avec `ignore` ou `regions`. Elle s’applique à toutes les vérifications qui ont l’élément, et une règle d’un test pour le même `selector` la remplace. Ces règles ont besoin d’un `selector`. Quand une vérification diffère et que l’une de ces règles n’a rien trouvé dans aucune page, le résumé le dit.

## Configuration

`eyeshine.config.ts` (ou `.mts`, `.js`, `.mjs`, `.json`), à la racine du projet. Tout est facultatif ; sans bloc `ai`, eyeshine est entièrement déterministe.

```ts
import { defineConfig } from "eyeshine";

export default defineConfig({
  baselinesDir: "eyeshine/baselines", // dans Git
  outputDir: ".eyeshine", // exécutions et rapports (à ajouter à .gitignore)
  comparison: { threshold: 0.1, maxDiffRatio: 0 },
  ignore: ["[data-testid=clock]"], // dans toutes les vérifications
  regions: [{ type: "displacement", selector: ".chat", maxShift: 20 }], // dans toutes les vérifications
  ai: {
    provider: {
      type: "openai-compatible",
      baseURL: "http://localhost:11434/v1", // Ollama, llama.cpp, vLLM, OpenAI…
      model: "qwen2.5vl:7b",
      apiKeyEnv: "OPENAI_API_KEY", // le NOM de la variable, jamais la clé
      temperature: 0, // la valeur par défaut
    },
    rescue: "review", // "off" | "review" (passe en ambre, une personne approuve) | "pass"
    explain: true, // explique toutes les différences restantes
  },
});
```

**GitHub Copilot.** `provider: { type: "github-copilot", model: "auto" }` utilise votre offre Copilot, y compris la gratuite. Installez son SDK à côté d’eyeshine : `npm install --save-dev @microsoft/copilot-sdk` (environ 250 Mo).

- Avec `auto`, Copilot choisit le modèle de chaque question, et les rapports disent lequel a répondu. L’offre gratuite ne permet que cela. Avec une offre payante, vous pouvez indiquer un modèle.
- Il se connecte avec la variable indiquée dans `apiKeyEnv` ; à défaut, avec `COPILOT_GITHUB_TOKEN`, `GH_TOKEN` ou `GITHUB_TOKEN` ; à défaut encore, avec votre session de la commande `copilot` ou `gh`.
- Sur GitHub Actions : [Intégration avec GitHub](docs/github.md#github-copilot-on-github-actions).
- Un modèle qui ne voit pas les images est refusé, et sa réponse aussi quand c’est Copilot qui l’a choisi.
- Dans les offres individuelles, gratuites ou non, GitHub peut entraîner ses modèles avec ce qu’il reçoit, captures comprises, sauf si vous [le désactivez](https://docs.github.com/en/copilot/how-tos/manage-your-account/manage-policies).
- Le SDK n’a pas de réglage de température : la même question peut donc recevoir des réponses légèrement différentes. Le cache des verdicts garde la première.

**Température.** eyeshine interroge le modèle avec une température de `0`, pour que les réponses se répètent autant que possible. Changez-la avec `temperature`, de `0` à `2`, chez tous les fournisseurs sauf GitHub Copilot.

- `0` ne promet pas les mêmes mots à chaque fois : un modèle peut expliquer la même décision de plusieurs façons. Ce qui rend un résultat répétable, c’est le cache des verdicts sur votre machine et les réponses enregistrées en CI.
- Beaucoup de modèles de raisonnement n’acceptent que leur propre température. Quand l’un d’eux refuse la valeur par défaut, eyeshine repose la question sans elle. S’il refuse une valeur que vous avez choisie, vous voyez son erreur.
- Google recommande `1` pour Gemini 3 et, à partir de Gemini 3.6 Flash, ses modèles ignorent toute valeur.

**Seulement un modèle sur votre machine.** Enveloppez le fournisseur : `provider: { type: "replay", record: <provider> }`. Votre modèle répond sur votre machine, ses réponses sont enregistrées dans `eyeshine/cassettes` et la CI les répète. Quand la CI a une question sans réponse, `npx eyeshine record --pr <number>` y répond sur votre machine : [Réponses enregistrées](docs/recorded-answers.md).

**Ce qui est envoyé au modèle.** Seulement quand une vérification diffère de sa baseline : des extraits des zones modifiées ou des régions d’IA et, pour sauver une vérification, une copie réduite de toute la capture. Les régions `ignore` peuvent y apparaître ; utilisez `stabilize.hide` pour ce qui ne doit jamais être envoyé. Sans bloc `ai`, rien ne sort de votre machine. Il n’y a aucune télémétrie.

**Ce que l’IA peut faire.** Une région d’IA que le modèle rejette fait échouer la vérification (`ai-rejected`) : la règle de l’auteur du test l’emporte toujours. Un sauvetage de l’image entière n’accepte que des différences qu’une personne ne peut pas voir et, avec `rescue: "review"`, il lui faut l’approbation d’une personne. Si l’IA échoue ou hésite, le résultat déterministe est conservé. [Évaluation de l’IA](docs/ai-eval.md) explique comment mesurer un modèle sur vos propres captures avec `eyeshine eval`.
