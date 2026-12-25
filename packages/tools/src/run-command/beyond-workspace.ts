import { runnerSubcommand } from "@herta/core";
import { operandsOf, optionsEnd } from "./known-options.js";
import { interpreterName } from "./shell-names.js";

/**
 * Subcommands of build tools and package managers that reach past the
 * workspace (ADR 0026 amendment 2026-12-24).
 *
 * An approval "for this task" is remembered by the program: after one `cargo
 * fmt`, `cargo publish` ran with no card, and after `npm run build`, `npm
 * config set`. Named here, they leave the classes a remember covers. What asks
 * a registry, changes it or signs in to it is the network, as `npm install`
 * always was; what changes the user's own settings, or the tools all projects
 * share, is outside the workspace.
 */
export interface Reach {
  readonly kind: "registry" | "shared";
  readonly reason: string;
}

/** The verbs of one tool, each of one word or two. */
interface Verbs {
  readonly registry?: string;
  readonly shared?: string;
}

const NODE_REGISTRY = `install, i, add, ci, install-test, it, update, up,
  upgrade, audit, outdated, publish, unpublish, deprecate, undeprecate, dist-tag,
  dist-tags, owner, author, access, login, adduser, add-user, logout, token,
  profile, star, unstar, stars, hook, org, ogr, team, trust, view, info, show, v,
  search, s, se, find, ping, whoami, dedupe, ddp, self-update, cache add`;
const NODE_SHARED = `link, ln, unlink, set, edit, config set, config delete,
  config rm, config del, config unset, config edit, config fix, cache clean,
  cache clear, cache rm, cache delete, cache verify, cache check, cache npx,
  setup, store prune, store add, self-uninstall`;

const TOOLS: Readonly<Record<string, Verbs>> = {
  npm: {
    registry: `${NODE_REGISTRY}, in, ins, inst, insta, instal, isnt, isnta,
      isntal, isntall, clean-install, ic, install-clean, isntall-clean, cit,
      install-ci-test, clean-install-test, sit, udpate`,
    shared: NODE_SHARED,
  },
  pnpm: {
    registry: `${NODE_REGISTRY}, fetch, clean-install, ic, install-clean, env`,
    shared: NODE_SHARED,
  },
  yarn: {
    registry: `${NODE_REGISTRY}, upgrade-interactive, tag, global, npm,
      set version, plugin import, focus`,
    shared: NODE_SHARED,
  },
  bun: { registry: NODE_REGISTRY, shared: `${NODE_SHARED}, pm cache` },
  corepack: { registry: "enable, disable, install, use, up, prepare" },
  pip: {
    registry: "install, download, wheel, search, index",
    shared: `uninstall, config set, config unset, config edit, cache purge,
      cache remove`,
  },
  pipx: {
    registry: "install, install-all, inject, upgrade, upgrade-all, reinstall",
    shared: "uninstall, uninstall-all, ensurepath",
  },
  uv: {
    registry: `add, sync, lock, publish, auth, self, pip install, pip sync,
      pip compile, tool install, tool upgrade, python install, python upgrade`,
    shared: `cache clean, cache prune, tool uninstall, tool update-shell,
      python uninstall`,
  },
  poetry: {
    registry: "add, update, install, sync, lock, publish, self",
    shared: "config, cache clear",
  },
  pipenv: { registry: "install, update, upgrade, sync, lock" },
  pdm: {
    registry: "add, update, install, sync, lock, publish, self",
    shared: "config, cache clear",
  },
  hatch: { registry: "publish", shared: "config set" },
  flit: { registry: "publish" },
  twine: { registry: "upload, register" },
  conda: {
    registry: "install, create, update, upgrade",
    shared: `config, init, clean, remove, uninstall, rename, env remove,
      env create, env update, env config`,
  },
  cargo: {
    registry: `install, binstall, add, update, upgrade, fetch, vendor, publish,
      yank, owner, login, logout, search, info`,
    shared: "uninstall",
  },
  rustup: {
    registry: "install, update, toolchain, target, component, self",
    shared: "default, override, set, uninstall",
  },
  go: { registry: "get, install", shared: "telemetry on, telemetry local" },
  dotnet: {
    registry: `package add, package update, nuget push, nuget delete,
      tool install, tool update, tool restore, workload install,
      workload update, workload repair, workload restore, new install,
      new update`,
    shared: `nuget add, nuget remove, nuget update, nuget enable,
      nuget disable, nuget config, nuget locals, nuget trust, tool uninstall,
      workload uninstall, new uninstall, dev-certs, user-secrets set,
      user-secrets remove, user-secrets clear`,
  },
  nuget: {
    registry: "push, delete, install, restore, update",
    shared: "config, setapikey, sources, locals, trusted-signers",
  },
  gem: {
    registry: "install, update, fetch, push, yank, owner, signin, signout",
    shared: "uninstall, sources, cleanup, pristine",
  },
  bundle: { registry: "install, update, add, outdated" },
  composer: {
    registry: `install, i, update, u, upgrade, require, r, create-project,
      outdated, search, global, self-update, selfupdate, audit`,
    shared: "clear-cache, clearcache",
  },
  deno: { registry: "publish, install, i, add, upgrade", shared: "uninstall" },
  // What installs programs for the whole machine.
  ...Object.fromEntries(
    [
      "apk",
      "apt",
      "apt-get",
      "aptitude",
      "brew",
      "choco",
      "dnf",
      "flatpak",
      "port",
      "scoop",
      "snap",
      "winget",
      "yum",
      "zypper",
    ].map((name) => [
      name,
      {
        registry: `install, add, reinstall, upgrade, update, full-upgrade,
          dist-upgrade, tap, bundle, refresh, download, import, source`,
        shared: `uninstall, remove, rm, del, purge, autoremove, erase, untap,
          cleanup, clean, pin, unpin, link, unlink, services, config, bucket,
          reset, feature, hold`,
      },
    ]),
  ),
};

const ALIASES: ReadonlyMap<string, string> = new Map([
  ["bundler", "bundle"],
  ["mamba", "conda"],
  ["micromamba", "conda"],
  ["pip3", "pip"],
]);

/** A verb: how it reaches out by itself, and with each second word. */
interface Verb {
  alone?: Reach["kind"];
  readonly second: Map<string, Reach["kind"]>;
}

const TABLE: ReadonlyMap<string, ReadonlyMap<string, Verb>> = new Map(
  Object.entries(TOOLS).map(([name, verbs]) => [name, tableOf(verbs)]),
);

function tableOf({ registry, shared }: Verbs): ReadonlyMap<string, Verb> {
  const out = new Map<string, Verb>();
  for (const [kind, list = ""] of [
    ["registry", registry],
    ["shared", shared],
  ] as const)
    for (const said of list.split(",")) {
      const [one = "", two] = said.trim().split(/\s+/);
      const verb: Verb = out.get(one) ?? { second: new Map() };
      out.set(one, verb);
      if (two === undefined) verb.alone ??= kind;
      else verb.second.set(two, kind);
    }
  return out;
}

/** npm's commands and the other names it has for them. */
const NPM_COMMANDS: readonly string[] = `access add add-user adduser audit
  author bugs c cache ci cit clean-install clean-install-test completion config
  create ddp dedupe deprecate diff dist-tag dist-tags docs doctor edit exec
  explain explore find find-dupes fund get help help-search hlep home hook i ic
  in info init innit ins inst insta instal install install-ci-test
  install-clean install-test isnt isnta isntal isntall isntall-clean issues it
  la link list ll ln login logout ls ogr org outdated owner pack ping pkg prefix
  profile prune publish query r rb rebuild remove repo restart rm root run
  run-script s sbom se search set show shrinkwrap sit star stars start stop t
  team test token trust tst udpate un undeprecate uninstall unlink unpublish
  unstar up update upgrade urn v verison version view whoami why x`.split(
  /\s+/,
);

/** The command npm takes a word for: it reads the start of a name as the whole
 *  while no other name starts so, `npm pub`, and a capital as a dash with a
 *  small letter, `npm distTag` (2026-12-25). */
export function npmCommand(said: string): string {
  const word = said.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
  if (word === "" || NPM_COMMANDS.includes(word)) return word;
  const [only = word, ...others] = NPM_COMMANDS.filter((c) =>
    c.startsWith(word),
  );
  return others.length === 0 ? only : word;
}

/** Behind one of these stands a name of the project's own. */
const RUNS_BY_NAME: ReadonlySet<string> = new Set([
  "run",
  "run-script",
  "exec",
  "x",
  "dlx",
  "test",
  "t",
  "start",
]);
/** What an npm-like tool only looks up, `-g` or not. */
const LOOKS: ReadonlySet<string> = new Set([
  "ls",
  "list",
  "ll",
  "la",
  "root",
  "prefix",
  "bin",
  "why",
  "explain",
  "get",
  "config",
  "help",
]);
const NODE_TOOLS: ReadonlySet<string> = new Set(["npm", "pnpm", "yarn", "bun"]);

const CONTAINER_TOOLS: ReadonlySet<string> = new Set([
  "docker",
  "docker-compose",
  "nerdctl",
  "podman",
  "podman-compose",
]);
/** The words in front of a container tool's verb: `docker image ls`. */
const CONTAINER_GROUPS =
  /^(?:builder|buildx|compose|config|container|context|image|manifest|network|node|plugin|secret|service|stack|swarm|system|volume)$/;
const CONTAINER_LOOKS =
  /^(?:config|df|diff|events|help|history|images|info|inspect|list|logs|ls|port|ps|show|stats|top|version)$/;

const shared = (what: string): Reach => ({
  kind: "shared",
  reason: `${what} changes the user's own settings or tools, not this project`,
});
const registry = (what: string): Reach => ({
  kind: "registry",
  reason: `${what} reaches a registry`,
});

/** An operand of a tool's line, and whether an option stands right in front
 *  of it, whose value it may be. */
interface Operand {
  readonly word: string;
  readonly mayBeValue: boolean;
}

/** The words of a line that may be the tool's verb, and those behind them. */
interface Said {
  readonly operands: readonly Operand[];
  /** Nothing but options stands on the line. */
  readonly bare: boolean;
  /** How many of the first ones may be the verb: all of them behind an option
   *  nobody here knows, which may take the next word. */
  readonly verbs: number;
}

/**
 * A `--` in front of a verb is passed over, and between its two words:
 * `npm -- publish`, `pip config -- set`. Each was remembered with `npm run
 * build` or `pip list` (2026-12-25).
 */
function saidOf(name: string, given: readonly string[]): Said {
  // `cargo +nightly publish`: the toolchain is no verb.
  const own = given.filter((a) => !/^\+\w/.test(a));
  const known = runnerSubcommand([name, ...own]);
  const sure = known?.sure ?? own[0]?.startsWith("-") !== true;
  const words = (sure && known !== null ? known.words : own).filter(
    (a) => a !== "--",
  );
  const isOption = (a: string | undefined): boolean =>
    a !== undefined && a !== "-" && a.startsWith("-");
  const operands = words.flatMap((word, i) =>
    isOption(word) ? [] : [{ word, mayBeValue: isOption(words[i - 1]) }],
  );
  const verbs = sure ? 1 : operands.length;
  const asCommand = (word: string): string => {
    const command = name === "npm" ? npmCommand(word) : word;
    return command === "c" && /^p?npm$/.test(name) ? "config" : command;
  };
  const named = operands.map((o, i) =>
    i < verbs ? { ...o, word: asCommand(o.word) } : o,
  );
  // What such a verb is given is the project's.
  const stop = named.findIndex(
    (o, i) => RUNS_BY_NAME.has(o.word) && (sure ? i === 0 : !o.mayBeValue),
  );
  return {
    operands: stop === -1 ? named : named.slice(0, stop),
    bare: named.length === 0,
    verbs,
  };
}

/** What the table has for a line. */
function listedReach(
  given: string,
  verbs: ReadonlyMap<string, Verb>,
  said: Said,
): Reach | null {
  const last = new Map(said.operands.map(({ word }, i) => [word, i]));
  for (const [i, { word }] of said.operands.slice(0, said.verbs).entries()) {
    const verb = verbs.get(word);
    if (verb === undefined) continue;
    const next = said.operands[i + 1];
    // `npm config --location user set`: behind an option the second word may
    // be any later one.
    const two = [...verb.second.keys()].find(
      (w) =>
        next?.word === w ||
        (next?.mayBeValue === true && (last.get(w) ?? 0) > i),
    );
    const kind = two === undefined ? verb.alone : verb.second.get(two);
    if (kind === undefined) continue;
    const what = `${given} ${two === undefined ? word : `${word} ${two}`}`;
    return kind === "registry" ? registry(what) : shared(what);
  }
  return null;
}

/** Whether npm and its like are told to work on what all projects share. */
const isEverywhere = (args: readonly string[]): boolean =>
  args.some(
    (a, i) =>
      /^(?:-[A-Za-z]*g[A-Za-z]*|-+global|-+location=(?:global|user))$/.test(
        a,
      ) ||
      (/^(?:-+location|-L)$/.test(a) &&
        /^(?:global|user)$/.test(args[i + 1] ?? "")),
  );

/** How a command of one of these tools reaches past the workspace, or null. */
export function reachBeyond(argv: readonly string[]): Reach | null {
  const given = interpreterName(argv[0] ?? "").replace(/\.(?:cmd|bat)$/, "");
  const name = ALIASES.get(given) ?? given;
  const own = argv.slice(1);
  // Its options, up to the `--` that ends them.
  const args =
    own[0]?.startsWith("-") === true
      ? own.filter((a) => a !== "--")
      : own.slice(0, optionsEnd(own));
  const said = saidOf(name, own);
  const words = said.operands.map((o) => o.word);
  const [verb] = words;
  const mayBeVerb = words.slice(0, said.verbs);

  const listed = TABLE.get(name);
  const reach = listed && listedReach(given, listed, said);
  if (reach) return reach;
  if (NODE_TOOLS.has(name)) {
    // A bare `yarn` installs.
    if (name === "yarn" && said.bare)
      return args.some((a) => /^(?:-v|-h|--version|--help)$/.test(a))
        ? null
        : registry("yarn");
    const changes = mayBeVerb.find((w) => !LOOKS.has(w));
    if (changes !== undefined && isEverywhere(args))
      return shared(`${given} ${changes} --global`);
  }
  if (CONTAINER_TOOLS.has(name)) {
    const all = operandsOf(args);
    const at = CONTAINER_GROUPS.test(all[0] ?? "") && all.length > 1 ? 1 : 0;
    const looks =
      all.length === 0 ||
      // An option in front may point it at another machine.
      (args[0]?.startsWith("-") === false &&
        CONTAINER_LOOKS.test(all[at] ?? ""));
    return looks
      ? null
      : {
          kind: "shared",
          reason: `${given} ${all.slice(0, at + 1).join(" ")} acts on this machine's containers, not on the project's files`,
        };
  }
  switch (name) {
    case "go":
      if (mayBeVerb.includes("env") && args.some((a) => /^--?[wu]$/.test(a)))
        return shared("go env -w");
      if (
        mayBeVerb.includes("clean") &&
        args.some((a) => /^--?(?:\w*cache|i)$/.test(a))
      )
        return shared("go clean of a shared cache");
      return null;
    case "dotnet":
      // `dotnet add src/App.csproj package Serilog`
      return verb === "add" && words.includes("package")
        ? registry("dotnet add package")
        : null;
    // It fetches the gem that is not there.
    case "gem":
      return operandsOf(args)[0] === "exec" ? registry("gem exec") : null;
    case "composer":
      return mayBeVerb.includes("config") &&
        args.some((a) => /^(?:-g|--global)$/.test(a))
        ? shared("composer config --global")
        : null;
    case "cmake":
    case "ninja":
    case "meson":
      return args.some((a) => /^(?:--install|(?:un)?install)$/.test(a)) ||
        args.some((a) => /^(?:-t|--target=?)(?:un)?install\b/.test(a))
        ? shared(`${given} install`)
        : null;
    // `mvn install` puts the project's own artifact into the user's local
    // repository: what every build of more than one module does.
    case "mvn":
    case "mvnw":
      if (operandsOf(args).some((w) => /:purge-local-repository$/.test(w)))
        return shared(`${given} purge-local-repository`);
      return operandsOf(args).some((w) => /^(?:deploy|release)\b/.test(w))
        ? registry(`${given} deploy`)
        : null;
    case "gradle":
    case "gradlew":
      return operandsOf(args).some((w) => /(?:^|:)(?:publish|upload)/i.test(w))
        ? registry(`${given} publish`)
        : null;
    default:
      return null;
  }
}
