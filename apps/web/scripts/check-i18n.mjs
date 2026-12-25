import ts from "typescript";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Product names, protocol identifiers and names in the language picker are invariant.
const invariant = new Set(["Airlock", "CoinGecko API", "Solana", "Solana RPC", "Phantom", "sk-or-…", "× CoinGecko (", "× CoinGecko ·", "× Helius ·", "× Solana RPC", "Solscan", "GitHub", "USDC", "Polski", "English", "/start"]);
const attributes = new Set(["title", "aria-label", "aria-description", "aria-valuetext", "placeholder", "alt", "label"]);
const issues = [];

function lint(file) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  function check(node, value) {
    const text = value.trim();
    if (!/\p{L}/u.test(text) || /^\d+ × CoinGecko · \d+ × RPC · [a-f0-9]+$/.test(text) || invariant.has(text)) return;
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    issues.push(file + ":" + line + " — add EN and PL translations for " + JSON.stringify(text));
  }
  function localized(node) {
    for (let p = node.parent; p; p = p.parent) {
      if (ts.isConditionalExpression(p) && /\b(pl|lang)\b/.test(p.condition.getText(source))) return true;
      if (ts.isFunctionLike(p)) break;
    }
    return false;
  }
  function expression(n) {
    if (ts.isStringLiteralLike(n)) check(n, n.text);
    if (ts.isTemplateExpression(n)) {
      check(n.head, n.head.text);
      for (const part of n.templateSpans) check(part.literal, part.literal.text);
    }
    if (ts.isConditionalExpression(n) && !/\b(pl|lang)\b/.test(n.condition.getText(source))) {
      expression(n.whenTrue);
      expression(n.whenFalse);
    }
    if (ts.isParenthesizedExpression(n)) expression(n.expression);
    if (ts.isBinaryExpression(n) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken)) expression(n.right);
  }
  function visit(n) {
    if (ts.isJsxText(n) && !localized(n)) check(n, n.text);
    if (ts.isJsxAttribute(n) && attributes.has(n.name.getText(source)) && n.initializer && !localized(n)) {
      const value = ts.isJsxExpression(n.initializer) ? n.initializer.expression : n.initializer;
      if (value) expression(value);
    }
    if (ts.isJsxExpression(n) && !ts.isJsxAttribute(n.parent) && n.expression && !localized(n)) expression(n.expression);
    ts.forEachChild(n, visit);
  }
  visit(source);
}

for (const dir of ["app", "components", "lib"]) {
  for (const file of readdirSync(dir, {recursive:true})) {
    if (file.endsWith(".tsx")) lint(join(dir, file));
  }
}
const reports = readFileSync("lib/agentCopy.ts", "utf8");
const gates = readFileSync("../../packages/shared/src/gates.ts", "utf8");
for (const [,id,label] of gates.matchAll(/\bc\("([^"]+)", "([^"]+)"/g)) {
  if (!reports.includes(JSON.stringify(label))) issues.push("Missing Polish report condition " + id);
}
if (issues.length) {
  console.error(issues.join("\n"));
  process.exitCode = 1;
} else console.log("EN/PL interface check passed.");
