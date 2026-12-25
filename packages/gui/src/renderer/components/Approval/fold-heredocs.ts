import type { LineSpan } from "@herta/core";

/**
 * Fold heredoc BODIES out of a shell command for the approval card.
 *
 * 板砖 writes files as `cat > path <<'EOF' … EOF`, and the card used to show
 * the whole file inline as "the command" — a wall of monospace under
 * 未识别的命令, cut off at the well's cap (owner 2026-08-17). The rule attaches
 * the write as a DIFF, so the command box can show the shell line and fold the
 * body: `cat > src/server.mjs <<'EOF'` / `⋯ 24 行，内容见下方差异 ⋯` / `EOF`.
 *
 * Which lines those are is the rule's to say (`shownByDiff`). The card looked
 * for them itself until 2026-12-24, and could take a line of commands for the
 * text of a file. The verbatim command is still what the resolver holds and
 * what the CLI prints.
 */
export function foldHeredocs(
  command: string,
  bodies: readonly LineSpan[],
  marker: (lines: number) => string,
): string {
  const lines = command.split("\n");
  // From the end, so that the places in front stay where they are.
  for (const { start, end } of [...bodies].sort((a, b) => b.start - a.start))
    if (end > start) lines.splice(start, end - start, marker(end - start));
  return lines.join("\n");
}
