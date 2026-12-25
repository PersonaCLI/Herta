/**
 * What a command's first word says about what it will run — the sets the
 * task-scoped approval cache (ADR 0026) and the classifier share.
 *
 * These lived with ADR 0030's project command rules, which derived and
 * matched persisted allow rules by the same shapes. The rules were removed
 * on 2026-10-10 (automatic review answers a recurring command now); the
 * sets stay, because the cache needs the same distinctions: bare `node`
 * would cover `node -e '<anything>'`, a wrapper would cover whatever it
 * wraps.
 */

/** Script interpreters. Bare argv[0] is an arbitrary-code grant, but
 *  interpreter + workspace script path constrains WHAT runs to a file the
 *  record's diffs track. The run_command classifier uses the SAME set to
 *  give these an honest `command_ask_interpreter` class instead of
 *  「未识别的命令」 — one source, so classification and caching can't drift. */
export const SCRIPT_INTERPRETERS: ReadonlySet<string> = new Set([
  "node",
  "nodejs",
  "python",
  "python2",
  "python3",
  // Windows' launcher, and the two that open no console: one remembered `py
  // build.py` covered `py -c '<anything>'` (2026-12-24).
  "pythonw",
  "py",
  "pyw",
  "pypy",
  "pypy3",
  "ruby",
  "perl",
  "deno",
  "bun",
  "qjs",
  "ts-node",
  "tsx",
  "jiti",
  "vite-node",
  "zx",
  "elixir",
  // One remembered `php artisan migrate` covered `php -r '<anything>'`
  // (2026-12-24).
  "php",
  "lua",
  "luajit",
  "rscript",
  "julia",
  "groovy",
  "tclsh",
  "expect",
  "osascript",
  // `java Any.java` runs a source file, as the others do.
  "java",
  "jbang",
  "jruby",
  "scala",
  "kotlin",
  "clojure",
  "clj",
  "ocaml",
  "runghc",
  "runhaskell",
  "erl",
  "escript",
  "guile",
  "racket",
  "sbcl",
  "octave",
  "texlua",
  "electron",
]);

/** Their own words that are no script: behind the first kind one stands
 *  (`deno run x.ts`, `java -jar x.jar`), behind the second kind code may
 *  (`isProjectTest` knows a plain `bun test`). Taken for the script itself, a
 *  remembered `deno eval` covered every later one. */
const SUBCOMMANDS: Readonly<
  Record<string, { readonly script: string; readonly code?: string }>
> = {
  bun: { script: "run", code: "exec repl test x" },
  deno: { script: "run serve bench compile task", code: "eval repl test x" },
  dotnet: { script: "exec fsi", code: "script" },
  java: { script: "-jar" },
  node: { script: "inspect" },
  tsx: { script: "watch", code: "repl" },
};

/** Programs whose job is to run ANOTHER program named by the words after
 *  their own options (`sudo rm …`, `timeout 5 node …`, `caffeinate -i npm
 *  …`). The ONE list: the run_command classifier's wrapper peel (its
 *  `EXEC_WRAPPERS` specs, a test holds the two equal), the bash lane's
 *  scope-opaque heads and the task cache all read it. Kept as three hand
 *  lists, they drifted — macOS's `caffeinate`, `arch` and `sandbox-exec` were
 *  in none, so `caffeinate rm -rf /` asked instead of blocking, and one
 *  remembered `caffeinate …` covered every later one (Mac findings
 *  2026-10-24, item 1); `watch`, `flock`, `strace` and the rest were peeled
 *  but cached by name. */
export const EXEC_WRAPPER_PROGRAMS: ReadonlySet<string> = new Set([
  "sudo",
  "doas",
  "pkexec",
  "env",
  "nice",
  "ionice",
  "nohup",
  "setsid",
  "stdbuf",
  "timeout",
  "xargs",
  "command",
  "builtin",
  "time",
  "su",
  "runuser",
  "chroot",
  "strace",
  "ltrace",
  "watch",
  "flock",
  "script",
  "taskset",
  "unshare",
  "busybox",
  "proot",
  // macOS (Mac findings 2026-10-24, item 1).
  "caffeinate",
  "arch",
  "sandbox-exec",
  // The pre-release review of 2026-10-30: each hid `rm -rf /` behind an
  // ask a remember could cover.
  "exec",
  "chrt",
  "unbuffer",
  "firejail",
  "nsenter",
  "systemd-run",
  "faketime",
  "fakeroot",
  "prlimit",
  "numactl",
  "bwrap",
  "valgrind",
  "xvfb-run",
  "ssh-agent",
  "wsl",
]);

/** A tool whose subcommand runs the program named behind it. */
interface Runner {
  /** The subcommands that do. */
  readonly subs?: readonly string[];
  /** Or every word that is none of the tool's own: the program itself. */
  readonly own?: ReadonlySet<string>;
  /** Its options that take the next word, in front of the subcommand or
   *  behind it. */
  readonly values?: readonly string[];
  /** Those that stand alone, beside {@link FLAGS}. */
  readonly flags?: readonly string[];
  /** Operands the subcommand takes first (`direnv exec DIR cmd`). */
  readonly operands?: number;
  /** How many words from this one on only say with what, or where, the rest
   *  runs (`mise exec node@20 cmd`, `yarn workspace web exec cmd`). */
  readonly skips?: (word: string, next: string) => number;
  /** The program is one of the project's own environment, as if its name
   *  stood alone. The others fetch what is not there. */
  readonly environment?: true;
}

const words = (text: string): string[] => text.trim().split(/\s+/);

/**
 * Options that stand alone in every tool below. One nobody lists may take the
 * next word: `npm --loglevel error exec x` was read as npm's subcommand
 * `error`, and rode a remembered `npm run build` (2026-12-24).
 */
const FLAGS: ReadonlySet<string> = new Set(
  words("-s --silent -q --quiet -v --verbose -y --yes --no-color --offline"),
);
const one =
  (word: RegExp) =>
  (w: string): number =>
    word.test(w) ? 1 : 0;

/** `<tool> <sub> CMD …`, in the project's environment. */
const within = (sub: string, values = "", more: Runner = {}): Runner => ({
  ...more,
  subs: words(sub),
  values: words(values),
  environment: true,
});

const NPM = {
  values: words("--prefix -w --workspace -p --package"),
  flags: words("--workspaces --include-workspace-root --if-present"),
};
const PNPM = {
  values: words("-C --dir --filter -F --filter-prod -p --package"),
  flags: words(
    "-r --recursive -w --workspace-root --parallel --stream --if-present",
  ),
  skips: one(/^(?:recursive|multi|m)$/),
};
const YARN = {
  values: words("--cwd -p --package --from --include --exclude -j --jobs"),
  skips: (w: string, next: string) =>
    w === "workspace"
      ? 2
      : Number((w === "workspaces" && next !== "info") || w === "foreach"),
};
const BUN = {
  values: words("--cwd --filter -F --env-file -p --package -r"),
  flags: words("-b --bun --hot --watch --smol --no-install --if-present"),
};
const CONDA = within(
  "run",
  "-n --name -p --prefix --cwd -r --root-prefix -e --env -a --attach",
  { flags: words("--no-capture-output --live-stream") },
);

const RUNNERS: Readonly<Record<string, readonly Runner[]>> = {
  direnv: [{ subs: ["exec"], operands: 1 }],
  npm: [
    { ...NPM, subs: ["exec", "x"] },
    { ...NPM, subs: ["explore"], operands: 1 },
  ],
  pnpm: [
    { ...PNPM, subs: ["exec", "dlx"] },
    // `pnpm eslint` is `pnpm exec eslint` where no script has that name, and
    // `pnpm bash -c …` bash (2026-12-24).
    {
      ...PNPM,
      own: new Set(
        words(`access add approve-builds audit author bin bugs c cache cat-file
          cat-index ci completion config create dedupe deploy deprecate dist-tag
          docs doctor edit env fetch find-hash get help home i ic ignored-builds
          import info init install install-clean install-test it la licenses link
          list ll ln login logout ls outdated owner pack ping patch
          patch-commit patch-remove pkg prefix profile prune publish r rb
          rebuild remove repo restart rm root run run-script s se search
          self-update server set set-script setup show star start stop store t
          team test token tst un undeprecate uni uninstall unlink unpublish up
          update upgrade v version view whoami why`),
      ),
      environment: true,
    },
  ],
  yarn: [
    { ...YARN, subs: ["exec", "dlx"] },
    // `yarn tsx -e x` and `yarn run tsx -e x` run a binary of the project,
    // and `yarn node -e x` node (2026-12-24).
    { ...YARN, subs: ["run"], environment: true },
    {
      ...YARN,
      own: new Set(
        words(`access add audit autoclean bin cache check config constraints
          create dedupe explain exec generate-lock-entry global help import info
          init install licenses link list login logout npm outdated owner pack
          patch patch-commit plugin policies publish rebuild remove restart
          search self-update set stage start stop tag team test unlink unplug
          up upgrade upgrade-interactive version versions why workspace
          workspaces`),
      ),
      environment: true,
    },
  ],
  cargo: [
    {
      // `cargo watch -s x` is `cargo-watch`, and x a command.
      own: new Set(
        words(`add b bench build c check clean clippy d doc fetch fix fmt
          generate-lockfile help info init install locate-project login logout
          metadata miri new nextest owner package pkgid publish r
          read-manifest remove report rm run rustc rustdoc search t test tree
          uninstall update vendor verify-project version yank`),
      ),
      values: words("--color --config -C -Z --manifest-path"),
      flags: words("--locked --frozen"),
      skips: one(/^\+/),
      environment: true,
    },
  ],
  lerna: [{ subs: ["exec"], values: words("--scope --ignore --concurrency") }],
  nx: [{ subs: ["exec"] }],
  bun: [
    { ...BUN, subs: ["x"] },
    // A script, a file, a binary of the project — or any program.
    { ...BUN, subs: ["run"], environment: true },
  ],
  uv: [
    within(
      "run",
      `--with --with-editable --with-requirements -w -p --python --extra
      --no-extra --group --no-group --only-group --package --env-file --directory
      --project --config-file --cache-dir --index --default-index -i --index-url
      --extra-index-url -f --find-links -P --upgrade-package --refresh-package
      --reinstall-package --no-binary-package --no-build-package -C
      --config-setting --color --exclude-newer --index-strategy
      --keyring-provider --link-mode --resolution --prerelease --fork-strategy
      --allow-insecure-host --python-platform`,
      {
        flags: words(`--no-sync --frozen --locked --isolated --active --dev
          --no-dev --all-extras --all-groups --no-project -m --module`),
      },
    ),
  ],
  poetry: [
    within("run", "-C --directory -P --project", {
      flags: words("-n --no-interaction --no-ansi"),
    }),
  ],
  pipenv: [within("run", "--python --pypi-mirror")],
  pdm: [within("run", "-c --config -p --project --venv")],
  hatch: [
    within("run", "-e --env -p --project --data-dir --cache-dir --config", {
      // `hatch run +py=3.12 test:unit`
      skips: one(/^\+/),
    }),
  ],
  rye: [within("run", "-f --pyproject --env-file")],
  rustup: [{ subs: ["run"], operands: 1, flags: ["--install"] }],
  bundle: [within("exec", "--gemfile")],
  bundler: [within("exec", "--gemfile")],
  conda: [CONDA],
  mamba: [CONDA],
  micromamba: [CONDA],
  mise: [
    within("exec x", "-C --cd -E --env -j --jobs", { skips: one(/^[^/]+@/) }),
  ],
  asdf: [within("exec")],
  rbenv: [within("exec")],
  pyenv: [within("exec")],
  nodenv: [within("exec")],
  fnm: [within("exec", "--using --fnm-dir --node-dist-mirror")],
  // Behind the version, and `node` may be one, stands any program.
  nvm: [{ subs: ["exec", "run"], skips: one(/^(?:v?\d[\d.]*|lts\/\S+)$/) }],
  volta: [within("run", "--node --npm --pnpm --yarn")],
};

/** The option that holds the whole command as one text. */
const COMMAND_TEXT = /^--?(?:c|call|command)(?:=|$)/;

interface RunnerCall {
  /** What it runs; null when that is one text, or nothing, or not to be
   *  told. */
  readonly command: string[] | null;
  readonly environment: boolean;
  /** Every option in front of it is one somebody here knows. */
  readonly sure: boolean;
}

/** What a runner's line runs. Null for any other line. */
function runnerCall(argv: readonly string[]): RunnerCall | null {
  const name = binaryBasename(argv[0] ?? "");
  const runners = Object.hasOwn(RUNNERS, name) ? RUNNERS[name] : undefined;
  let sure = true;
  for (const runner of runners ?? []) {
    const alone = new Set([...FLAGS, ...(runner.flags ?? [])]);
    sure = true;
    /** Where the first word from here on stands that is neither an option nor
     *  skipped; null behind an option whose value is the command. */
    const past = (from: number): number | null => {
      let i = from;
      while (i < argv.length) {
        const word = argv[i] as string;
        const skipped = runner.skips?.(word, argv[i + 1] ?? "") ?? 0;
        if (skipped > 0) i += skipped;
        else if (word === "--") return i + 1;
        else if (!word.startsWith("-") || word === "-") break;
        else if (runner.values?.includes(word)) i += 2;
        else if (COMMAND_TEXT.test(word)) return null;
        else {
          sure &&= alone.has(word) || word.includes("=");
          i += 1;
        }
      }
      return i;
    };
    const environment = runner.environment === true;
    const sub = past(1);
    // `npm -c x exec` is `npm exec -c x` (2026-12-24).
    if (sub === null) return { environment, command: null, sure: false };
    const said = argv[sub];
    if (said === undefined) continue;
    // `npm --force true exec x`: the option's value.
    if (said === "true" || said === "false") sure = false;
    if (runner.own?.has(said) === false)
      return { environment, command: argv.slice(sub), sure };
    if (runner.subs?.includes(said) !== true) continue;
    const at = past(sub + 1 + (runner.operands ?? 0));
    const command = at === null ? [] : argv.slice(at);
    return { environment, command: command.length > 0 ? command : null, sure };
  }
  return sure ? null : { environment: false, command: null, sure };
}

/**
 * The command a package manager's run-a-binary subcommand runs — `pnpm exec
 * rm -rf /` runs `rm -rf /`, and so does `uv run rm -rf /` — or null for any
 * other line. Read as a wrapper by the block peel. A `-c` body (`npm exec -c
 * '…'`) is not an argv: null, and other classes judge it.
 */
export function packageExecCommand(argv: readonly string[]): string[] | null {
  return runnerCall(argv)?.command ?? null;
}

/** A package manager's line from its subcommand on. */
export interface Subcommand {
  readonly words: string[];
  /** Every option in front is one somebody here knows. Behind another, the
   *  first word may be that one's value and not the subcommand. */
  readonly sure: boolean;
}

/**
 * The words of a package manager's line from its subcommand on, behind the
 * options it takes first (`npm --prefix web exec x`) and what only says where
 * (`yarn workspace web add x`). Null behind the option that holds the whole
 * command (`npm -c x exec`), and for any other program.
 */
export function runnerSubcommand(argv: readonly string[]): Subcommand | null {
  const name = binaryBasename(argv[0] ?? "");
  const [runner] = Object.hasOwn(RUNNERS, name) ? (RUNNERS[name] ?? []) : [];
  if (runner === undefined) return null;
  const alone = new Set([...FLAGS, ...(runner.flags ?? [])]);
  let sure = true;
  let i = 1;
  for (; i < argv.length; ) {
    const word = argv[i] as string;
    const next = argv[i + 1] ?? "";
    const skipped = runner.skips?.(word, next) ?? 0;
    if (skipped > 0) i += skipped;
    else if (!word.startsWith("-")) break;
    else if (COMMAND_TEXT.test(word)) return null;
    else if (runner.values?.includes(word) === true) {
      // npm's `-p` is `--parseable` but for `exec`; and some of them leave
      // an option behind them alone.
      sure &&= word !== "-p" && (next === "--" || !next.startsWith("-"));
      // None takes a `--` for its value: `npm --prefix -- publish`.
      i += next === "--" ? 1 : 2;
    } else {
      sure &&= word === "--" || alone.has(word) || word.includes("=");
      i += 1;
    }
  }
  // `npm --yes true publish`: the option's value.
  if (/^(?:true|false|null)$/.test(argv[i] ?? "")) sure = false;
  return { words: argv.slice(i), sure };
}

/** Programs that run what their arguments say. Shells and `-c`-style
 *  wrappers execute arbitrary bodies; env/xargs/sudo-alikes exec their
 *  arguments; npx/make fetch or dispatch code the argv doesn't name. A
 *  remembered approval of any of these is an arbitrary-execution grant, so
 *  the task cache never keys one (audit 2026-08-05, S5: approving
 *  `timeout 600 npm run build` silently pre-approved `timeout 5 node -e
 *  '<payload>'` for the rest of the task). */
export const RUNS_ITS_ARGUMENTS: ReadonlySet<string> = new Set([
  ...words("sh bash zsh dash ksh mksh yash ash fish csh tcsh"),
  ...words("cmd powershell pwsh wscript cscript mshta wmic forfiles rundll32"),
  ...words("npx pnpx bunx uvx corepack make start"),
  // Each takes a command line, or a program of its own language, as a word.
  ...words("parallel entr nodemon watchexec concurrently cross-env"),
  ...words("pm2 forever regsvr32 installutil"),
  // What opens a file runs one that is a program.
  ...words("open xdg-open cygstart explorer wslview gio"),
  ...words("cross-env-shell dotenv dotenvx doppler infisical tmux screen"),
  ...words("gdb lldb vim vi nvim ex ed emacs r irb pry ghci jshell iex op"),
  ...words("nix nix-shell nix-env xcrun"),
  ...EXEC_WRAPPER_PROGRAMS,
]);

/**
 * Programs whose name does not say how far they reach. One approval by name
 * covered `certutil -addstore root` after `certutil -decode`, `code tunnel`
 * after `code --list-extensions` and the private keys after `gpg
 * --list-keys` (2026-12-24): each use is asked about. A build tool stays
 * remembered by its name (ADR 0026); what one of those reaches beyond the
 * project is the classifier's to say (`beyond-workspace.ts`).
 */
const REACHES_THE_MACHINE: ReadonlySet<string> = new Set([
  // Keys and passwords.
  ...words("gpg gpg2 openssl ssh-keygen ssh-add ssh-copy-id certutil certreq"),
  ...words("cmdkey keyring keytool secret-tool pass bw security vaultcmd"),
  ...words("gopass lpass kwallet-query age sops klist ksetup setspn"),
  // What another program put on the clipboard, and what the screen shows.
  ...words("clip xclip xsel wl-copy wl-paste pbcopy pbpaste screencapture"),
  // The settings of Windows, of a Mac, of Linux.
  ...words("netsh reg regedit sc net net1 schtasks at batch crontab powercfg"),
  ...words("bcdedit dism icacls takeown cacls attrib fsutil vssadmin diskpart"),
  ...words("wevtutil route msiexec psexec psexec64 auditpol manage-bde"),
  ...words("repair-bde winrm winrs w32tm bcdboot bootsect chkdsk chkntfs"),
  ...words("cipher cleanmgr defrag djoin dsregcmd fltmc format gpupdate label"),
  ...words("lodctr unlodctr logman mofcomp mountvol netcfg nltest odbcconf"),
  ...words("openfiles pnputil pkgmgr printui reagentc recover regini sdbinst"),
  ...words("secedit sfc subst usoclient verifier wbadmin wecutil wpr wusa"),
  ...words("networksetup scutil systemsetup launchctl pmset tmutil spctl"),
  ...words("csrutil defaults dscl dseditgroup sysadminctl hdiutil diskutil"),
  ...words("softwareupdate codesign xattr profiles xcode-select nvram bless"),
  ...words(
    "kextload kextunload kmutil fdesetup dsenableroot pkgutil installer",
  ),
  ...words("automator shortcuts mdfind mdutil pfctl scselect smbutil"),
  ...words("systemctl loginctl timedatectl hostnamectl localectl nmcli ip"),
  ...words("ifconfig iptables ip6tables nft ufw firewall-cmd sysctl modprobe"),
  ...words("mount umount useradd usermod groupadd passwd chsh gsettings dconf"),
  ...words("update-alternatives alternatives service chkconfig update-rc.d"),
  ...words("rc-service rc-update initctl machinectl coredumpctl busctl"),
  ...words("resolvectl journalctl dbus-send logrotate ldconfig hwclock atrm"),
  ...words("chattr setcap setfacl setenforce setsebool semanage chcon"),
  ...words("auditctl userdel adduser deluser groupdel groupmod"),
  ...words("addgroup delgroup chpasswd chage gpasswd swapon swapoff losetup"),
  ...words("cryptsetup dmsetup lvm lvremove vgremove pvremove mdadm fdisk"),
  ...words("sfdisk gdisk parted wipefs blkdiscard hdparm fstrim tune2fs fsck"),
  ...words("btrfs zfs zpool efibootmgr grub-install update-grub dracut"),
  ...words("mkinitcpio update-initramfs insmod rmmod depmod kexec netplan"),
  ...words("ifup ifdown iw iwconfig ethtool tc ipset wg wg-quick arp"),
  ...words("dhclient xdg-settings xdg-mime"),
  // What installs programs for the whole machine, and what sets its files up.
  ...words("brew port apt apt-get aptitude apk dnf yum zypper pacman flatpak"),
  ...words("snap choco scoop winget dpkg rpm chezmoi stow"),
  // What picks the versions of the user's tools. `mise exec node@20 npm test`
  // is npm's all the same.
  ...words("direnv mise rtx asdf nvm fnm volta pyenv rbenv nodenv jenv sdk"),
  // An editor installs extensions and opens a tunnel.
  ...words("code code-insiders codium cursor windsurf zed subl"),
  // An archive says by itself where its files go.
  ...words("cpio pax"),
]);

/** argv[0] normalized for SET MEMBERSHIP checks only (dir + `.exe` stripped,
 *  the ending of Windows' other programs too — `npx.cmd` was remembered by
 *  that name, 2026-12-24 — lowercased, and the version off a name such as
 *  `python3.12`). */
export function binaryBasename(a0: string): string {
  const base = (a0.split(/[\\/]/).pop() ?? a0).toLowerCase();
  return base
    .replace(/\.(?:exe|cmd|bat|com|ps1)$/, "")
    .replace(/^((?:python|pypy|pip)\d)\.?\d+$/, "$1")
    .replace(/^(node|ruby|perl|php|lua|luajit|bash|zsh|ksh)-?\d[\d.]*$/, "$1");
}

/** A path outside the workspace, or an address the program fetches. */
const ELSEWHERE =
  /^(?:[A-Za-z]:|[\\/~]|[\w+.-]+:\/\/|(?:npm|jsr|node|data|file|blob):)/;

function escapesWorkspace(operand: string): boolean {
  return (
    ELSEWHERE.test(operand) ||
    operand === ".." ||
    operand.includes("../") ||
    operand.includes("..\\")
  );
}

/** The words with which `dotnet` runs a file. With any other it builds the
 *  project. */
const DOTNET_RUNS = /^(?:exec|fsi|script)$|\.(?:dll|cs|csx|fsx)$/i;

/** Whether an interpreter runs what the line names: `node x.mjs`, `dotnet
 *  app.dll`. */
export function isInterpreted([a0 = "", a1 = ""]: readonly string[]): boolean {
  const name = binaryBasename(a0);
  return name === "dotnet"
    ? DOTNET_RUNS.test(a1)
    : SCRIPT_INTERPRETERS.has(name);
}

/** `deno test`, `bun test`: the project's own tests, as `npm test` is.
 *  With a word that names tests elsewhere they are not. */
export function isProjectTest(argv: readonly string[]): boolean {
  const [a0 = "", a1, ...rest] = argv;
  return (
    /^(?:deno|bun)$/.test(binaryBasename(a0)) &&
    a1 === "test" &&
    !rest.some((a) => escapesWorkspace(a.replace(/^--?[\w-]+=/, "")))
  );
}

/**
 * The pinned `<interpreter> <workspace-script>` an argv runs —
 * `["node", "scripts/stats.mjs"]`, `["deno", "run", "x.ts"]` — or null: not
 * an interpreter, a flag operand (`-e`, `-c`, `-m`, `--eval`), or a script
 * outside the workspace. The script path is what constrains what runs.
 */
export function pinnedScript(
  argv: readonly unknown[],
): readonly string[] | null {
  if (!argv.every((a): a is string => typeof a === "string")) return null;
  if (!isInterpreted(argv)) return null;
  const [a0 = "", a1 = ""] = argv;
  const name = binaryBasename(a0);
  const { script = "", code = "" } = SUBCOMMANDS[name] ?? {};
  if (words(code).includes(a1)) return null;
  // `py -3.12 build.py` says which python.
  const version = /^pyw?$/.test(name) && /^-\d[\d.]*(?:-\d+)?$/.test(a1);
  const at = version || words(script).includes(a1) ? 2 : 1;
  const file = argv[at] ?? "";
  return file === "" || file.startsWith("-") || escapesWorkspace(file)
    ? null
    : argv.slice(0, at + 1);
}

/** git's own words that change or read a repository: what "later git
 *  commands" on the card means. Any other may start a program, one the line
 *  names among them: `git merge-index rm -a`, `git send-email
 *  --smtp-server=./x`, an alias (2026-12-24). */
const GIT_WORDS: ReadonlySet<string> = new Set(
  words(`add am apply archive bisect blame branch bundle cat-file check-ignore
    checkout checkout-index cherry cherry-pick clean clone commit commit-tree
    config count-objects describe diff fetch for-each-ref format-patch fsck gc
    grep hash-object init log ls-files ls-tree merge merge-base merge-file
    merge-tree mv notes pack-refs prune pull push range-diff read-tree rebase
    reflog remote repack replace reset restore rev-list rev-parse revert rm
    shortlog show show-branch show-ref sparse-checkout stage stash status
    submodule switch symbolic-ref tag update-index update-ref whatchanged
    worktree write-tree`),
);
/** Its options that only say where it works, or how it prints. */
const GIT_PLACES = words("-C --git-dir --work-tree --namespace");
const GIT_MOVES =
  /^(?:-p|-P|--(?:no-pager|paginate|no-optional-locks|literal-pathspecs)|--(?:git-dir|work-tree|namespace)=.*)$/s;

/** The name alone stands for what was found to be so. */
function isPlainGit(argv: readonly string[]): boolean {
  let i = 1;
  for (;;) {
    const word = argv[i];
    if (word === undefined) return true;
    if (GIT_PLACES.includes(word)) i += 2;
    else if (GIT_MOVES.test(word)) i += 1;
    else return GIT_WORDS.has(word);
  }
}

/** A variable set for one command, in front of its program. */
const SETS = /^[A-Za-z_]\w*=/;
/** The same, as {@link programScope} writes them. */
const SET_IN_FRONT = /^(?:[A-Za-z_]\w*=(?:'[^']*'|[^\s'])* )+/;

function asWritten(assignment: string): string {
  const at = assignment.indexOf("=") + 1;
  const value = assignment.slice(at);
  return /^[\w@%+=:,./-]*$/.test(value)
    ? assignment
    : `${assignment.slice(0, at)}'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * What an approval of this command is remembered by (ADR 0026): its
 * program's name, where that says what runs. An interpreter is pinned to its
 * script. What runs in the project's environment counts as itself behind the
 * words before it (`uv run pytest`): the name of the tool alone covered `uv
 * run python -c '<anything>'` (2026-12-24). Variables set in front of it are
 * kept with their values. Undefined when the name could cover anything.
 */
export function programScope(argv: readonly string[]): string | undefined {
  const [a0 = ""] = argv;
  if (a0 === "") return undefined;
  if (SETS.test(a0)) {
    // A scope this function made, or the words of a command.
    const made = argv.length === 1 ? (SET_IN_FRONT.exec(a0)?.[0] ?? "") : null;
    const at = argv.findIndex((word) => !SETS.test(word));
    const inFront = made ?? `${argv.slice(0, at).map(asWritten).join(" ")} `;
    const inner =
      made === ""
        ? undefined
        : programScope(
            made === null ? argv.slice(at) : [a0.slice(made.length)],
          );
    return inner === undefined ? undefined : `${inFront}${inner}`;
  }
  const run = runnerCall(argv);
  if (run !== null) {
    const { command, environment, sure } = run;
    if (command === null || !environment || !sure) return undefined;
    const inner = programScope(command);
    return inner === undefined
      ? undefined
      : [...argv.slice(0, argv.length - command.length), inner].join(" ");
  }
  if (isProjectTest(argv)) return `${a0} test`;
  if (isInterpreted(argv)) return pinnedScript(argv)?.join(" ");
  const name = binaryBasename(a0);
  if (RUNS_ITS_ARGUMENTS.has(name) || REACHES_THE_MACHINE.has(name))
    return undefined;
  return name === "git" && !isPlainGit(argv) ? undefined : a0;
}
