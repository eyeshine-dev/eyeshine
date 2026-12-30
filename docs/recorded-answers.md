# Recorded answers

Your model answers on your computer, and CI repeats its answers. CI then needs no model, no key and no allowance, and the
same change always gets the same result.

Use them when only your computer can reach the model (Ollama, llama.cpp), for pull requests from forks, which get no
secrets, or when you want CI to give the same result every time.

**When they are not enough.** Each answer is about one change: those exact pixels in the baseline and in the capture. If
the content changes by itself, such as an offer that comes from a service, every new one is a new question. Test with fixed
data, or use a model that CI can reach.

## Set it up

Wrap your provider in `replay`:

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

| Option        | What it is                                       | Default                                 |
| ------------- | ------------------------------------------------ | --------------------------------------- |
| `record`      | Your model: any of the other providers           |                                         |
| `cassetteDir` | Folder of the answers. Commit it with your tests | `eyeshine/cassettes`                    |
| `mode`        | When your model is asked                         | `auto` on your computer, `replay` on CI |

| Mode     | What it does                                                           |
| -------- | ---------------------------------------------------------------------- |
| `auto`   | Uses the recorded answer. Without one, asks your model and saves it    |
| `replay` | Only uses recorded answers and never asks. Without one, the test fails |
| `record` | Always asks your model and saves its answer again                      |

The variable `EYESHINE_AI_REPLAY` changes the mode of one run: `EYESHINE_AI_REPLAY=record npx playwright test`.

## Answer what CI could not ask

Every system draws text in its own way, so what you record on a Mac is of no use to CI on Linux. Do not try to match them:
answer the questions of CI.

1. Push your change. When it has no recorded answer, the check fails and the run saves the question, with its pictures. The
   [action](github.md) uploads it.
2. On your computer, in the folder of the project, run the command that the comment of the pull request gives you:

   ```sh
   npx eyeshine record --pr 7
   ```

3. Commit `eyeshine/cassettes` and push. The tests use the answers without asking anybody.

`--pr` takes the number of the pull request or its address. It reads the questions of its last commit with your session of
[`gh`](https://cli.github.com), or with the token in `GH_TOKEN`, and changes nothing on GitHub. A number is looked up in the
Git remote `upstream`, else in `origin`.

### Without the gh command

The comment and the summary of the job also link the questions. Download them and pass the file, or the folder if your
browser has unzipped it:

```sh
npx eyeshine record --from ~/Downloads/eyeshine-report-questions.zip
```

On another CI, keep `.eyeshine/runs` as an artifact, also when the tests fail, and use it in the same way.
`npx eyeshine record --export <dir>` copies only the questions of the latest run there, for a CI that wants to publish
nothing else.

### Good to know

- Without options, `npx eyeshine record` answers the questions of the latest run on your computer.
- A rejection is saved too, and the test then fails with the explanation. To ask again, delete its file and repeat the
  command.
- An answer that eyeshine cannot read is not saved.
- Use the same version of eyeshine on your computer and on CI: another one may ask in a different way.

**You can also not answer.** If the capture is right, [accept it as the new baseline](github.md#accepting-a-new-baseline):
nothing differs any more, so there is nothing to ask. For a single change it is often the quickest.

## Review them like code

Each answer is a JSON file with the question, the model, what it said and when. Whoever can edit it can turn a rejection
into an acceptance, so look at `eyeshine/cassettes` in a pull request as you look at the baselines.

In a pull request from a fork, the code of the fork also wrote the questions. Compare the captures of its report with what
your model says before you commit the answers.

Answers that no test uses any more do no harm. To clean up, delete the folder and answer again what CI asks.
