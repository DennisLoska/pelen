import { randomUUID } from "node:crypto";

import type { EvalCase, EvalCaseDraft, EvalModality } from "../../index.js";
import type { EvalCaseListFilter } from "./types.js";

export function caseMatchesModality(evalCase: EvalCase, modality: EvalModality): boolean {
  const inputArtifacts = evalCase.input.artifacts ?? [];
  const expectedArtifacts = evalCase.expected?.artifacts ?? [];
  const totalArtifacts = inputArtifacts.length + expectedArtifacts.length;
  if (totalArtifacts === 0) {
    return modality === "text";
  }
  return (
    inputArtifacts.some((artifact) => artifact.kind === modality) ||
    expectedArtifacts.some((artifact) => artifact.kind === modality)
  );
}

export function caseMatchesSearch(evalCase: EvalCase, needle: string): boolean {
  const haystacks: Array<string | undefined> = [
    evalCase.id,
    evalCase.externalId,
    evalCase.input.prompt,
    evalCase.input.systemPrompt,
    evalCase.expected?.text,
    evalCase.expected?.label,
    evalCase.expected?.rubric,
  ];
  if (evalCase.input.messages) {
    for (const msg of evalCase.input.messages) {
      haystacks.push(msg.content);
    }
  }
  if (evalCase.tags) {
    for (const tag of evalCase.tags) {
      haystacks.push(tag);
    }
  }
  return haystacks.some((value) => value !== undefined && value.toLowerCase().includes(needle));
}

export function applyCaseFilter(
  cases: readonly EvalCase[],
  filter?: EvalCaseListFilter,
): EvalCase[] {
  let filtered = [...cases];
  if (!filter) {
    return filtered;
  }

  if (filter.caseIds !== undefined) {
    const allowed = new Set(filter.caseIds);
    filtered = filtered.filter((item) => allowed.has(item.id));
  }

  if (filter.tags && filter.tags.length > 0) {
    const requiredTags = filter.tags;
    filtered = filtered.filter((item) => {
      const itemTags = item.tags ?? [];
      return requiredTags.every((tag) => itemTags.includes(tag));
    });
  }

  if (filter.modality !== undefined) {
    const targetModality = filter.modality;
    filtered = filtered.filter((item) => caseMatchesModality(item, targetModality));
  }

  if (filter.search !== undefined) {
    const needle = filter.search.trim().toLowerCase();
    if (needle.length > 0) {
      filtered = filtered.filter((item) => caseMatchesSearch(item, needle));
    }
  }

  if (filter.limit !== undefined && Number.isFinite(filter.limit)) {
    filtered = filtered.slice(0, Math.max(0, Math.floor(filter.limit)));
  }

  return filtered;
}

/**
 * Merges `drafts` into `byId` (matching by `externalId` first, then `id`), mutating `byId`
 * in place and returning a deduplicated array of cloned upserted cases keyed by `id`
 * (keeping the latest version per `id` so the returned array matches persisted store state).
 */
export function mergeUpsertedCases(
  byId: Map<string, EvalCase>,
  datasetId: string,
  drafts: readonly EvalCaseDraft[],
  now: string = new Date().toISOString(),
): EvalCase[] {
  const byExternalId = new Map<string, EvalCase>();
  for (const existingCase of byId.values()) {
    if (existingCase.externalId !== undefined) {
      byExternalId.set(existingCase.externalId, existingCase);
    }
  }

  const upsertedById = new Map<string, EvalCase>();

  for (const draft of drafts) {
    let existing: EvalCase | undefined;
    if (draft.externalId !== undefined) {
      existing = byExternalId.get(draft.externalId);
    }
    if (!existing && draft.id !== undefined) {
      existing = byId.get(draft.id);
    }

    const id = existing?.id ?? draft.id ?? randomUUID();
    const externalId = draft.externalId ?? existing?.externalId;
    const nextCase: EvalCase = {
      id,
      datasetId,
      ...(externalId !== undefined ? { externalId } : {}),
      input: structuredClone(draft.input),
      ...(draft.expected !== undefined ? { expected: structuredClone(draft.expected) } : {}),
      ...(draft.tags !== undefined ? { tags: [...draft.tags] } : {}),
      ...(draft.metadata !== undefined ? { metadata: structuredClone(draft.metadata) } : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    if (existing?.externalId !== undefined && existing.externalId !== externalId) {
      byExternalId.delete(existing.externalId);
    }
    byId.set(id, nextCase);
    if (externalId !== undefined) {
      byExternalId.set(externalId, nextCase);
    }
    upsertedById.set(id, structuredClone(nextCase));
  }

  return Array.from(upsertedById.values());
}
