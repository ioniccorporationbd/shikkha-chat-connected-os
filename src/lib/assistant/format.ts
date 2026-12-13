/**
 * Clean an assistant answer for plain-text display.
 *
 * The AI assistant renders answers as plain text (no markdown engine), but the
 * model sometimes emits markdown/HTML emphasis that then shows up literally in
 * the bubble — e.g. `**1319**`, `</strong>`, `<strong>…</strong>`, `**Resolved**`.
 * The screenshot bug: "inside the answer there is **".
 *
 * We strip that markup at render time so answers always look clean, regardless
 * of what the model returned. This is additive and defensive — it never touches
 * user-typed text (only assistant messages are passed through it), and it keeps
 * real ERP data (ids, amounts, dates) verbatim.
 */
export function cleanAnswerText(input: string): string {
  if (!input) return input;

  let out = input;

  // 1) Drop inline HTML emphasis/layout tags that leaked as literal text.
  //    Only a known, safe set — never arbitrary "<...>", so ERP data is safe.
  out = out.replace(
    /<\/?(?:strong|b|em|i|u|s|del|mark|code|pre|span|div|p|br|h[1-6])\b[^>]*>/gi,
    "",
  );

  // 2) Markdown bold / italic / inline-code markers → keep the inner text.
  out = out.replace(/\*\*([^]+?)\*\*/g, "$1"); // **bold**
  out = out.replace(/__([^]+?)__/g, "$1"); // __bold__
  out = out.replace(/`([^`]+)`/g, "$1"); // `code`

  // 3) Remove any stray leftover bold markers (unbalanced ** or __).
  out = out.replace(/\*\*/g, "");
  out = out.replace(/__/g, "");

  // 4) Markdown headings (`#`, `##`, `###` …) and blockquote caret at line start.
  out = out.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "");
  out = out.replace(/^[ \t]{0,3}>[ \t]?/gm, "");

  // 5) Tidy: collapse runs of 3+ blank lines left behind by tag removal, and
  //    trim trailing spaces on each line.
  out = out.replace(/[ \t]+$/gm, "");
  out = out.replace(/\n{3,}/g, "\n\n");

  return out.trim();
}
