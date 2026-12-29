/**
 * Guard for configured regular expressions, run before they are compiled.
 *
 * It rejects one shape: an unbounded quantifier (`*`, `+`, `{n,}`) on a group that itself
 * contains an unbounded quantifier, as in `(a+)+`. That is the usual cause of exponential
 * backtracking. This is a guard against that class, not a proof of safety: overlapping
 * alternations (`(a|a)*`), large bounded repeats (`(a+){1,99}`, `(a{1,99})+`) and
 * polynomial patterns (`a*a*b`) still pass. Some harmless patterns such as `(,\w+)*` are rejected.
 */

/** Completes a sentence about a rejected pattern and tells its author what to change. */
export const NESTED_QUANTIFIER_REASON =
  "has nested unbounded quantifiers, as in (a+)+, which can take exponential time. " +
  "Rewrite it without the repeated group: use a+ for (a+)+, or, if repeated spaces are fine, [\\w\\s]* for (\\w+\\s?)*. " +
  "Only if every repeat starts with a separator that the inner part cannot match, limit the inner part " +
  "to the longest value you expect instead, as in (,\\w{1,64})* for (,\\w+)*.";

const UNBOUNDED_QUANTIFIER = /[*+]|\{\d+,\}/y;

/**
 * Whether `pattern` applies an unbounded quantifier to a group that contains one.
 *
 * Never throws: broken syntax is left for the `RegExp` constructor to report.
 */
export function hasNestedUnboundedQuantifier(pattern: string, flags = ""): boolean {
  // Only the `v` flag allows a character class inside another one.
  const nestedClasses = flags.includes("v");
  /** One entry per open group: whether it contains an unbounded quantifier so far. */
  const openGroups: boolean[] = [];
  let classDepth = 0;
  let closedGroupRepeats = false;

  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index];
    // True only for the token directly after a group that contains an unbounded quantifier.
    const afterRepeatingGroup = closedGroupRepeats;
    closedGroupRepeats = false;

    if (char === "\\") {
      index += 2;
      continue;
    }
    if (classDepth > 0) {
      if (char === "]") classDepth -= 1;
      else if (char === "[" && nestedClasses) classDepth += 1;
      index += 1;
      continue;
    }

    UNBOUNDED_QUANTIFIER.lastIndex = index;
    const quantifier = UNBOUNDED_QUANTIFIER.exec(pattern);
    if (quantifier) {
      if (afterRepeatingGroup) return true;
      if (openGroups.length > 0) openGroups[openGroups.length - 1] = true;
      index += quantifier[0].length;
      continue;
    }

    if (char === "[") {
      classDepth = 1;
    } else if (char === "(") {
      openGroups.push(false);
    } else if (char === ")") {
      closedGroupRepeats = openGroups.pop() ?? false;
      // A group inherits the quantifiers of the groups and lookarounds inside it.
      if (closedGroupRepeats && openGroups.length > 0) openGroups[openGroups.length - 1] = true;
    }
    // `?` needs no case: as a quantifier, lazy marker or group prefix it never repeats without a limit.
    index += 1;
  }
  return false;
}
