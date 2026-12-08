import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { formatSkillsForPrompt, loadSkillsFromDir } from "@earendil-works/pi-coding-agent";

const skillUrl = new URL("../skills/a2ui/SKILL.md", import.meta.url);
const skillText = readFileSync(skillUrl, "utf8");

test("Pi discovers the generic a2ui skill as an agent-invocable user-decision workflow", () => {
  const loaded = loadSkillsFromDir({ dir: fileURLToPath(new URL("../skills", import.meta.url)), source: "test" });
  assert.deepEqual(loaded.diagnostics, []);
  assert.deepEqual(
    loaded.skills.map(({ name }) => name),
    ["a2ui"],
  );
  const skill = loaded.skills[0]!;
  assert.equal(skill.filePath, fileURLToPath(skillUrl));
  assert.equal(skill.disableModelInvocation, false);
  assert.match(skill.description, /ask_user/);
  assert.match(skill.description, /user decision/);
  assert.match(skill.description, /even if the user did not request a UI/);
  assert.match(skill.description, /Not for ordinary answers/);
  assert.match(formatSkillsForPrompt(loaded.skills), /<name>a2ui<\/name>/);
});

test("the core skill does not assume Pi host metadata, terminal keys or a component catalog", () => {
  assert.doesNotMatch(
    skillText,
    /urn:pi:|\bVStack\b|\bSelectList\b|\bSettingsList\b|Input\.submit|Ctrl\+|a2ui-context|liveSurfaces/,
  );
  assert.match(skillText, /list_a2ui_catalogs/);
  assert.match(skillText, /present_a2ui/);
  assert.match(skillText, /update_a2ui/);
  assert.match(skillText, /deleteSurface/);
});

test("skill references and their catalog-specific examples resolve relative to their own files", () => {
  const references = [...skillText.matchAll(/\]\(([^)]+\.md)\)/g)];
  assert.ok(references.length > 0);
  let exampleCount = 0;
  for (const reference of references) {
    const referenceUrl = new URL(reference[1]!, skillUrl);
    const text = readFileSync(referenceUrl, "utf8");
    for (const link of text.matchAll(/\]\(([^)]+\.json)\)/g)) {
      const spec = JSON.parse(readFileSync(new URL(link[1]!, referenceUrl), "utf8"));
      assert.equal(typeof spec.title, "string");
      assert.ok(Array.isArray(spec.messages));
      assert.equal(typeof spec.messages[0]?.createSurface?.catalogId, "string");
      exampleCount++;
    }
  }
  assert.ok(exampleCount > 0);
});

test("the a2ui skill ships valid replay cases for user decisions, ordinary answers and unavailable tools", () => {
  const fixtures = JSON.parse(readFileSync(new URL("../skills/a2ui/evals/evals.json", import.meta.url), "utf8")) as {
    skill_name: string;
    evals: Array<{ id: number; prompt: string; expected_output: string; files: unknown[]; assertions: string[] }>;
  };
  assert.equal(fixtures.skill_name, "a2ui");
  assert.ok(fixtures.evals.length >= 3);
  assert.equal(new Set(fixtures.evals.map(({ id }) => id)).size, fixtures.evals.length);
  for (const fixture of fixtures.evals) {
    assert.ok(fixture.prompt.length > 0);
    assert.ok(fixture.expected_output.length > 0);
    assert.ok(Array.isArray(fixture.files));
    assert.ok(fixture.assertions.length > 0);
  }
});
