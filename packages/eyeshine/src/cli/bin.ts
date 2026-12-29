#!/usr/bin/env node
// Executable entry point of the `eyeshine` command.
import process from "node:process";
import { main } from "./main";

process.exitCode = await main(process.argv.slice(2), {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  cwd: process.cwd(),
  env: process.env,
});
