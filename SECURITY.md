# Security policy

## Report a vulnerability

Please do not open a public issue. Use
[Report a vulnerability](https://github.com/eyeshine-dev/eyeshine/security/advisories/new) instead: only the maintainers
see it.

Say which version you use, how to reproduce the problem and what somebody could do with it. We will answer there, and
publish the fix together with an advisory. You will be credited, unless you prefer not to be.

## Supported versions

Fixes go into the latest version.

## What matters most

- **Pull requests:** the review workflow runs with a token that can write. A pull request, a comment or a page under
  test must never make it run code, accept a baseline or approve a change. See the
  [security model](docs/github.md#security-model).
- **The review UI:** only your computer can reach it, with the token of its address.
- **Files of a run:** the manifest, the images and the ZIP of a downloaded run may come from somebody else. Nothing
  outside their folder should be read or written.
- **What is sent to a model:** only what [the configuration](README.md#configuration) says, and never a key.
