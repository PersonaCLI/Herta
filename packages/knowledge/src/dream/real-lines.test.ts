import { describe, expect, it } from "vitest";
import { markRealLines } from "./real-lines.js";

// The session and the notes are the dream lab's of 2026-12-17: the rewrite cut
// the first sentence twice, because the note on it said to.
const HERS = [
  "差点。所以才有刚才那半秒的停顿——把『修复了』咽回去，换成证据撑得住的版本。说满话不要紧，要紧的是当着你的面改口，这个示范比修复本身值钱。",
  "十四岁，睡着走的。以犬类的标准，这是一场满分的谢幕。",
];
const SENTENCE =
  "说满话不要紧，要紧的是当着你的面改口，这个示范比修复本身值钱。";

describe("markRealLines", () => {
  it("a note on something she said carries her whole sentence, and that it stays", () => {
    const note =
      '[口号化] "这个示范比修复本身值钱"像总结句 → 删除，或改成"行了，改口就改口。"';
    const [marked] = markRealLines([note], HERS);
    expect(marked?.startsWith(note)).toBe(true);
    expect(marked).toContain(`【她的原话：「${SENTENCE}」`);
    expect(marked).toContain("意思必须留在页上");
  });

  it.each([
    [
      "other marks, and words left out",
      "『说满话不要紧……这个示范比修复本身值钱』",
    ],
    ["a short piece", "「这是一场满分的谢幕」"],
    ["a shorter one", "“满分的谢幕”像在打分"],
    [
      "two of her sentences at once",
      "「差点。所以才有刚才那半秒的停顿——把『修复了』咽回去」",
    ],
  ])("finds it by %s", (_name, note) => {
    expect(markRealLines([note], HERS)[0]).toContain("【她的原话：");
  });

  it("leaves alone a note on the model's own words, on none, or on too little to tell", () => {
    const notes = [
      "[平淡无味] 「听过第一版的人未必看得到」没落到后果",
      "[格式] 结尾连续放了两道分隔线",
      "[套话] 「差点」太短",
    ];
    expect(markRealLines(notes, HERS)).toEqual(notes);
  });

  it("in English", () => {
    const hers = ["Almost. Swallowing the word beats shipping it. Go on."];
    const [a, b] = markRealLines(
      ['"beats shipping it" reads like a slogan → cut it', '"go on" is flat'],
      hers,
      "en",
    );
    expect(a).toContain(
      "[HER OWN WORDS: 「Swallowing the word beats shipping it.」",
    );
    expect(b).toBe('"go on" is flat');
  });
});
