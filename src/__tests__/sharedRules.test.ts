// Règles écrites des deux côtés : les cas de src/sharedRules.json sont rejoués ici et dans
// src-tauri/src/shared_rules.rs, pour que TS et Rust décident pareil.
import { describe, expect, it } from "vitest";
import rules from "../sharedRules.json";
import { contextWindow } from "../models";
import { validAgentName } from "../modules/review/agentForm";

describe("règles partagées avec le Rust", () => {
  it.each(rules.cases.contextWindow as [string, number | null][])("contextWindow(%s) = %s", (id, window) => {
    expect(contextWindow(id)).toBe(window);
  });

  it.each(rules.cases.agentName as [string, boolean][])("validAgentName(%j) = %s", (name, valid) => {
    expect(validAgentName(name)).toBe(valid);
  });
});
