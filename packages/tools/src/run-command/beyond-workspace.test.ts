import { describe, expect, it } from "vitest";
import { npmCommand, reachBeyond } from "./beyond-workspace.js";

const kind = (line: string): string | null =>
  reachBeyond(line.split(" "))?.kind ?? null;

describe("reachBeyond — a verb that reaches past the workspace (2026-12-24)", () => {
  it("asks a registry, changes it, or signs in to it", () => {
    for (const line of [
      "npm install",
      "npm publish",
      "npm --tag next publish",
      "npm dist-tag add a b",
      "npm.cmd login",
      "pnpm add x",
      "yarn",
      "yarn upgrade",
      "bun add x",
      "cargo publish",
      "cargo +nightly publish",
      "cargo login",
      "uv pip install x",
      "uv publish",
      "pip3.12 install x",
      "poetry publish",
      "gem push x",
      "twine upload x",
      "dotnet nuget push x",
      "dotnet add src/App.csproj package Serilog",
      "gradlew :lib:publishToMavenLocal",
      "mvn deploy",
      "go get x",
      "gem exec x",
      "apt-get install x",
      "winget upgrade x",
    ])
      expect(kind(line), line).toBe("registry");
  });

  it("whatever stands in front of the verb (2026-12-25)", () => {
    for (const line of [
      "npm -- publish",
      "npm --silent -- publish",
      "npm --prefix pkg -- publish",
      "pnpm -r -- publish",
      "yarn -- publish",
      "cargo --color always publish",
    ])
      expect(kind(line), line).toBe("registry");
    expect(kind("pip --log -- config set a b")).toBe("shared");
    expect(kind("cmake --build out -- install")).toBe("shared");
  });

  it("tells an option's value from the verb (2026-12-25)", () => {
    for (const line of [
      "npm --prefix auth test",
      "npm --prefix publish test",
      "npm -w auth run build",
      "npm --prefix=auth run build",
      "pnpm --filter publish build",
      "yarn workspace publish build",
      "yarn workspaces info",
      "poetry -C publish build",
      "cargo --color always build",
    ])
      expect(kind(line), line).toBeNull();
    for (const line of [
      "npm --prefix web publish",
      "npm --prefix -- publish",
      "npm -w --tag x publish",
      // `-p` is `--parseable` here.
      "npm -p publish",
      "npm --yes true publish",
      "npm --yes null publish",
      // Its value has the name of a verb.
      "npm --loglevel run publish",
      "apt-get -o x install a",
      "pnpm recursive publish",
      "yarn workspace web add a",
      "yarn workspaces foreach -A npm publish",
      "yarn --cwd web",
      "poetry -C lib publish",
      "cargo +nightly --color always publish",
      "go -C web install a",
      "mvn test deploy",
      "gradle test publish",
    ])
      expect(kind(line), line).toBe("registry");
    expect(kind("go -C web env -w A=b")).toBe("shared");
    expect(kind("npm --loglevel get uninstall -g a")).toBe("shared");
  });

  it("reads a verb of two words with something between them (2026-12-25)", () => {
    for (const line of [
      "npm config -- set a b",
      "npm c -- edit",
      "npm config --location user set a b",
      "npm config del a",
      "npm c rm a",
      "npm cache check",
      "pnpm config -- set a b",
      "yarn config -- set a b",
      "pip config -- set a b",
      "pip config --user set a b",
      "pip cache -- purge",
      "uv cache --cache-dir x clean",
      "conda env -- create",
      "hatch config -- set a b",
    ])
      expect(kind(line), line).toBe("shared");
    expect(kind("dotnet nuget --verbosity q push a")).toBe("registry");
    for (const line of ["npm config get set-this", "npm config list", "npm c"])
      expect(kind(line), line).toBeNull();
  });

  it("knows each way to say that all projects share it (2026-12-25)", () => {
    for (const line of [
      "npm uninstall -gf a",
      "npm uninstall -global a",
      "npm uninstall --location user a",
      "npm uninstall -L global a",
    ])
      expect(kind(line), line).toBe("shared");
    expect(kind("npm uninstall --location project a")).toBeNull();
    expect(kind("npm run build -- -g")).toBeNull();
  });

  it("npm takes the start of a verb for the whole (2026-12-25)", () => {
    for (const line of [
      "npm pub",
      "npm publis",
      "npm --silent unpub x",
      "npm distTag add a b",
      "npm addUser",
    ])
      expect(kind(line), line).toBe("registry");
    expect(kind("npm conf set a b")).toBe("shared");
    expect(reachBeyond(["npm", "pub"])?.reason).toBe(
      "npm publish reaches a registry",
    );
    expect(["exe", "cre", "ini", "tes", "run", "un"].map(npmCommand)).toEqual([
      "exec",
      "create",
      "init",
      "test",
      "run",
      "un",
    ]);
    // Two start so, or none does.
    expect(["ex", "re", "web", ""].map(npmCommand)).toEqual([
      "ex",
      "re",
      "web",
      "",
    ]);
  });

  it("changes the user's own settings, or what all projects share", () => {
    for (const line of [
      "npm config set script-shell ./x",
      "npm link",
      "npm uninstall -g x",
      "npm --global uninstall x",
      "npm uninstall --location=user x",
      "pnpm store prune",
      "poetry config a b",
      "conda config --add a b",
      "go env -w A=b",
      "go clean -modcache",
      "brew uninstall x",
      "gem uninstall x",
      "docker run x",
      "docker compose up",
      "docker compose run app sh",
      "docker rm x",
      "docker -H tcp://x ps",
      "podman system prune",
      "pip uninstall x",
      "conda rename a b",
      "conda env remove -n x",
      "go telemetry on",
      "go clean -testcache",
      "gem pristine x",
      "composer config -g a b",
      "cmake --install out",
      "cmake --build out --target install",
      "ninja install",
      "mvn dependency:purge-local-repository",
    ])
      expect(kind(line), line).toBe("shared");
  });

  it("leaves what stays in the project to its program", () => {
    for (const line of [
      "npm run build",
      "npm run publish",
      "npm test",
      "npm uninstall x",
      "npm version patch",
      "npm ls -g",
      "npm config get registry",
      "npm run -s -- publish",
      "npm --silent test -- publish",
      "npm pac",
      "pnpm run deploy",
      "yarn build",
      "yarn --version",
      "cargo build",
      "cargo run -- publish",
      "cargo run --release -- publish",
      "cargo fmt",
      "go mod tidy",
      "go env",
      "go build ./...",
      "uv run pytest",
      "pip list",
      "dotnet build",
      "dotnet restore",
      "mvn package",
      // Every module of a build that has several goes by way of it.
      "mvn install",
      "go clean",
      "conda env list",
      "composer config a b",
      "cmake --build out",
      "ninja",
      "gradle build",
      "docker",
      "docker ps",
      "docker image ls",
      "docker compose logs",
      "git push",
      "constructor install",
    ])
      expect(kind(line), line).toBeNull();
  });

  it("says what the verb does", () => {
    expect(reachBeyond(["cargo", "publish"])?.reason).toBe(
      "cargo publish reaches a registry",
    );
    expect(reachBeyond(["npm", "config", "set", "a", "b"])?.reason).toBe(
      "npm config set changes the user's own settings or tools, not this project",
    );
  });
});
