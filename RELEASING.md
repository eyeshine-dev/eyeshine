# Releasing

For maintainers. GitHub sends each version to npm and a person approves it, so that neither a stolen token nor a workflow
alone can publish.

## A new version

1. In a pull request, change the version in `packages/eyeshine/package.json` and `packages/eyeshine/src/version.ts`, and
   add its entry to [CHANGELOG.md](CHANGELOG.md). `pnpm release:check` says if something does not match.
2. Merge it, and push the tag from `main`:

   ```sh
   git tag v1.2.3 && git push origin v1.2.3
   ```

3. Wait for the **Release** and **Full matrix** workflows. Then approve the version on
   [npmjs.com](https://www.npmjs.com/), in **Staged Packages** of your account. A version such as `1.3.0-rc.0` gets the tag
   `next`, so `npm install eyeshine` does not give it to anybody.
4. For a stable version, move the tag that the workflows of the users name, and write the release:

   ```sh
   git tag -f v1 v1.2.3 && git push -f origin v1
   gh release create v1.2.3 --generate-notes
   ```

5. Follow the whole tutorial from npm, as a reader would:

   ```sh
   node website/scripts/tutorial.mjs --published
   ```

A published version cannot be replaced. If it is wrong, publish another one and `npm deprecate` the bad one.

## Once, to set it up

npm only trusts a workflow for a package that exists, so the first version goes from a computer:

```sh
pnpm release:check && cd packages/eyeshine && npm pack
npm login
npm publish ./eyeshine-<version>.tgz --tag latest
```

Then, on npmjs.com, in the settings of the package:

- **Trusted Publisher:** GitHub Actions, organization `eyeshine-dev`, repository `eyeshine`, workflow `release.yml`. Leave it
  without permission for `npm publish`: `npm stage publish` is enough. It expires if nothing is published with it in two
  days, so do it when the next version is ready.
- **Publishing access:** require two-factor authentication and disallow tokens.
