// @ts-check
// Member walking for the API Model (private helper of ../api-model.mjs): interface, class, enum and type-alias
// members, including hidden (own, non-exported) interfaces and aliases reached through heritage clauses, union
// and intersection arms, a bare alias reference or a conditional alias (via its resolved apparent type). Union arm members get `[<disc>=<literal>].` or `[<i>].` paths.
import ts from "typescript";
import { isOwnFile, locationOf, printFlat } from "./common.mjs";
import { buildDoc, mergeOverloadDoc } from "./tsdoc.mjs";

/** @typedef {import("../api-model.d.mts").ApiMember} ApiMember */
/** @typedef {import("../api-model.d.mts").ApiParam} ApiParam */
/** @typedef {import("./common.mjs").Ctx} Ctx */

/** Literal type text of property members whose declared type is a literal (discriminant candidates). */
const LITERAL_TYPES = /** @type {WeakMap<ApiMember, string>} */ (new WeakMap());

/**
 * @param {Ctx} ctx
 * @param {readonly ts.Declaration[]} decls
 * @returns {ApiMember[]}
 */
export function membersOf(ctx, decls) {
  return dedupeMembers(ctx, collectMembers(ctx, decls, "", new Set()));
}

/**
 * Collect own members across the merged declarations before walking any hidden bases.
 * @param {Ctx} ctx
 * @param {readonly ts.Declaration[]} decls
 * @param {string} prefix
 * @param {Set<ts.Symbol>} seen
 * @returns {ApiMember[]}
 */
function collectMembers(ctx, decls, prefix, seen) {
  const out = decls.flatMap((decl) => ownDeclMembers(ctx, decl, prefix, seen));
  // Shadow inherited declarations before pooling overloads, including at each hidden base level.
  const ownPaths = new Set(out.map((member) => member.path));
  for (const decl of decls) {
    if (!ts.isInterfaceDeclaration(decl)) continue;
    for (const clause of decl.heritageClauses ?? []) {
      for (const heritage of clause.types) {
        const inherited = hiddenMembers(ctx, ctx.checker.getSymbolAtLocation(heritage.expression), prefix, seen);
        out.push(...inherited.filter((member) => !ownPaths.has(member.path)));
      }
    }
  }
  return out;
}

/**
 * @param {Ctx} ctx
 * @param {ts.Declaration} decl
 * @param {string} prefix
 * @param {Set<ts.Symbol>} seen
 * @returns {ApiMember[]}
 */
function ownDeclMembers(ctx, decl, prefix, seen) {
  if (ts.isInterfaceDeclaration(decl)) return typeElementMembers(ctx, decl.members, prefix, seen);
  if (ts.isClassDeclaration(decl)) return classMembers(ctx, decl);
  if (ts.isTypeAliasDeclaration(decl)) return aliasMembers(ctx, decl.type, prefix, seen);
  if (ts.isEnumDeclaration(decl)) {
    return decl.members.map((m) => ({
      path: propertyNameText(m.name),
      kind: /** @type {const} */ ("enumMember"),
      type: m.initializer?.getText() ?? "",
      optional: false,
      readonly: true,
      discriminant: false,
      callable: false,
      doc: buildDoc(ctx, [m]),
      location: locationOf(ctx, m),
    }));
  }
  return [];
}

/**
 * @param {Ctx} ctx
 * @param {ts.ParameterDeclaration} node
 * @returns {ApiParam}
 */
export function paramFromNode(ctx, node) {
  const sf = node.getSourceFile();
  return {
    name: node.name.getText(sf),
    type: node.type ? printFlat(ctx, node.type) : ctx.checker.typeToString(ctx.checker.getTypeAtLocation(node)),
    optional: !!node.questionToken || !!node.initializer,
    binding: !ts.isIdentifier(node.name),
  };
}

/**
 * Parameters of a member declaration (method, constructor, call signature), pooled across overloads by dedupeMembers.
 * @param {Ctx} ctx
 * @param {ts.SignatureDeclarationBase} node
 * @returns {ApiParam[]}
 */
function nodeParams(ctx, node) {
  return node.parameters.filter((p) => !(ts.isIdentifier(p.name) && p.name.text === "this")).map((p) => paramFromNode(ctx, p));
}

/**
 * Members of a hidden (own, non-exported) interface or type alias; exported types have their own page and are
 * never inlined. `seen` holds the hidden symbols on the current walk path only (cycle guard): a hidden type is
 * inlined at every use, and only a self-reference stops the walk.
 * @param {Ctx} ctx
 * @param {ts.Symbol | undefined} symbol
 * @param {string} prefix
 * @param {Set<ts.Symbol>} seen
 * @returns {ApiMember[]}
 */
function hiddenMembers(ctx, symbol, prefix, seen) {
  const target = symbol && symbol.flags & ts.SymbolFlags.Alias ? ctx.checker.getAliasedSymbol(symbol) : symbol;
  if (!target || seen.has(target) || ctx.recs.has(target)) return [];
  seen.add(target);
  const decls = (target.declarations ?? []).filter((decl) =>
    (ts.isInterfaceDeclaration(decl) || ts.isTypeAliasDeclaration(decl))
    && isOwnFile(ctx.root, decl.getSourceFile().fileName)
  );
  const out = collectMembers(ctx, decls, prefix, seen);
  seen.delete(target);
  return out;
}

/**
 * Public class members plus the constructor; get accessors are properties (readonly without a setter).
 * @param {Ctx} ctx
 * @param {ts.ClassDeclaration} decl
 * @returns {ApiMember[]}
 */
function classMembers(ctx, decl) {
  /** @type {ApiMember[]} */
  const out = [];
  const setters = new Set(decl.members.filter(ts.isSetAccessorDeclaration).map((m) => propertyNameText(m.name)));
  const getters = new Set(decl.members.filter(ts.isGetAccessorDeclaration).map((m) => propertyNameText(m.name)));
  for (const member of decl.members) {
    if (member.name && ts.isPrivateIdentifier(member.name)) continue;
    if (ts.getCombinedModifierFlags(member) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) continue;
    const base = memberBase(ctx, member);
    if (ts.isConstructorDeclaration(member)) {
      out.push({ path: "constructor", kind: "constructor", type: printMember(ctx, member), ...base, params: nodeParams(ctx, member) });
    } else if (ts.isPropertyDeclaration(member)) {
      out.push({ path: propertyNameText(member.name), kind: "property", type: member.type ? printFlat(ctx, member.type) : "", ...base });
    } else if (ts.isMethodDeclaration(member)) {
      out.push({ path: propertyNameText(member.name), kind: "method", type: printMember(ctx, member), ...base, params: nodeParams(ctx, member), returnKind: returnKindOf(member) });
    } else if (ts.isGetAccessorDeclaration(member)) {
      const name = propertyNameText(member.name);
      out.push({ path: name, kind: "property", type: member.type ? printFlat(ctx, member.type) : "", ...base, readonly: !setters.has(name) });
    } else if (ts.isSetAccessorDeclaration(member)) {
      const name = propertyNameText(member.name);
      if (getters.has(name)) continue;
      const valueType = member.parameters[0]?.type;
      out.push({ path: name, kind: "property", type: valueType ? printFlat(ctx, valueType) : "", ...base });
    } else if (ts.isIndexSignatureDeclaration(member)) {
      out.push({ path: "[key]", kind: "index", type: printMember(ctx, member), ...base });
    }
  }
  return out;
}

/**
 * @param {Ctx} ctx
 * @param {readonly ts.TypeElement[]} members
 * @param {string} prefix
 * @param {Set<ts.Symbol>} seen
 * @returns {ApiMember[]}
 */
function typeElementMembers(ctx, members, prefix, seen) {
  /** @type {ApiMember[]} */
  const out = [];
  for (const member of members) {
    const base = memberBase(ctx, member);
    if (ts.isPropertySignature(member)) {
      const path = `${prefix}${propertyNameText(member.name)}`;
      const nested = member.type && nestedObjectType(member.type);
      /** @type {ApiMember} */
      const property = { path, kind: "property", type: nested ? "{ … }" : member.type ? printFlat(ctx, member.type) : "any", ...base };
      if (member.type && ts.isLiteralTypeNode(unwrapType(member.type))) LITERAL_TYPES.set(property, member.type.getText());
      out.push(property);
      if (nested) out.push(...aliasMembers(ctx, nested, `${path}.`, seen));
    } else if (ts.isMethodSignature(member)) {
      const path = `${prefix}${propertyNameText(member.name)}`;
      out.push({ path, kind: "method", type: printMember(ctx, member), ...base, params: nodeParams(ctx, member), returnKind: returnKindOf(member) });
    } else if (ts.isCallSignatureDeclaration(member)) {
      out.push({ path: `${prefix}(call)`, kind: "call", type: printMember(ctx, member), ...base, params: nodeParams(ctx, member), returnKind: returnKindOf(member) });
    } else if (ts.isConstructSignatureDeclaration(member)) {
      out.push({ path: `${prefix}(new)`, kind: "call", type: printMember(ctx, member), ...base, params: nodeParams(ctx, member) });
    } else if (ts.isIndexSignatureDeclaration(member)) {
      out.push({ path: `${prefix}[key]`, kind: "index", type: printMember(ctx, member), ...base });
    }
  }
  return out;
}

/**
 * Members of an inline or hidden object type: type literals, intersections, references to hidden interfaces and
 * aliases, and union arms (labelled by a discriminant whose literal values are unique across arms, else by index).
 * @param {Ctx} ctx
 * @param {ts.TypeNode} typeNode
 * @param {string} prefix
 * @param {Set<ts.Symbol>} seen
 * @returns {ApiMember[]}
 */
function aliasMembers(ctx, typeNode, prefix, seen) {
  const node = unwrapType(typeNode);
  if (ts.isTypeLiteralNode(node)) return typeElementMembers(ctx, node.members, prefix, seen);
  if (ts.isIntersectionTypeNode(node)) return node.types.flatMap((t) => aliasMembers(ctx, t, prefix, seen));
  if (ts.isTypeReferenceNode(node)) return hiddenMembers(ctx, ctx.checker.getSymbolAtLocation(node.typeName), prefix, seen);
  if (ts.isConditionalTypeNode(node)) return conditionalMembers(ctx, node, prefix, seen);
  if (!ts.isUnionTypeNode(node)) return [];
  const arms = node.types.map(unwrapType).filter((t) => !isNullishType(t));
  if (arms.length === 1) return aliasMembers(ctx, /** @type {ts.TypeNode} */ (arms[0]), prefix, seen);
  const armMembers = arms.map((arm) => aliasMembers(ctx, arm, "", seen));
  const populated = armMembers.filter((members) => members.length > 0);
  const candidates = populated.length > 1 ? discriminantNames(populated) : [];
  const discriminant = candidates.find((name) => {
    const values = populated.map((members) => literalOf(members, name));
    return new Set(values).size === values.length;
  });
  return armMembers.flatMap((members, index) => {
    const label = discriminant ? `[${discriminant}=${literalOf(members, discriminant)}]` : `[${index}]`;
    return members.map((member) => ({
      ...member,
      path: `${prefix}${label}.${member.path}`,
      discriminant: member.discriminant || candidates.includes(member.path),
    }));
  });
}

/**
 * Properties of a conditional type's resolved apparent type (for a deferred conditional, the union of its branches,
 * so only properties common to every branch). Only signatures declared in own type literals or hidden interfaces and
 * aliases count; optionality comes from the resolved property (optional when any branch makes it optional).
 * @param {Ctx} ctx
 * @param {ts.ConditionalTypeNode} node
 * @param {string} prefix
 * @param {Set<ts.Symbol>} seen
 * @returns {ApiMember[]}
 */
function conditionalMembers(ctx, node, prefix, seen) {
  const { checker } = ctx;
  const apparent = checker.getApparentType(checker.getTypeFromTypeNode(node));
  return checker.getPropertiesOfType(apparent).flatMap((property) => {
    const optional = !!(property.flags & ts.SymbolFlags.Optional);
    const decls = (property.declarations ?? []).filter(
      /** @returns {decl is ts.PropertySignature | ts.MethodSignature} */ (decl) =>
        (ts.isPropertySignature(decl) || ts.isMethodSignature(decl)) &&
        isOwnFile(ctx.root, decl.getSourceFile().fileName) &&
        !hasExportedOwner(ctx, decl),
    );
    // Branches may declare the same property; dedupeMembers keeps the first, so put a branch that does not exclude
    // it (typed only `never` / `undefined`) first.
    decls.sort((a, b) => Number(isExclusionDecl(a)) - Number(isExclusionDecl(b)));
    return typeElementMembers(ctx, decls, prefix, seen).map((member) =>
      member.path === `${prefix}${property.name}` ? { ...member, optional } : member,
    );
  });
}

/**
 * A property signature typed only with `never` / `undefined` (an exclusion marker in a conditional or union branch).
 * @param {ts.PropertySignature | ts.MethodSignature} decl
 */
function isExclusionDecl(decl) {
  if (!ts.isPropertySignature(decl) || !decl.type) return false;
  const node = unwrapType(decl.type);
  const arms = ts.isUnionTypeNode(node) ? node.types.map(unwrapType) : [node];
  return arms.every((t) => t.kind === ts.SyntaxKind.NeverKeyword || t.kind === ts.SyntaxKind.UndefinedKeyword);
}

/**
 * Whether the nearest enclosing interface or type alias is an exported (documented elsewhere) symbol.
 * @param {Ctx} ctx
 * @param {ts.Node} decl
 */
function hasExportedOwner(ctx, decl) {
  for (let node = decl.parent; node; node = node.parent) {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
      const symbol = ctx.checker.getSymbolAtLocation(node.name);
      return symbol !== undefined && ctx.recs.has(symbol);
    }
  }
  return false;
}

/**
 * Top-level property names with a literal type in every arm, in first-arm order.
 * @param {ApiMember[][]} arms Arm members with arm-relative paths.
 * @returns {string[]}
 */
function discriminantNames(arms) {
  const [first, ...rest] = arms.map((members) => new Set(members.filter((m) => LITERAL_TYPES.has(m)).map((m) => m.path)));
  return [...(first ?? [])].filter((name) => rest.every((props) => props.has(name)));
}

/**
 * @param {ApiMember[]} members
 * @param {string} name
 */
function literalOf(members, name) {
  const member = members.find((m) => m.path === name);
  return member ? (LITERAL_TYPES.get(member) ?? "") : "";
}

/**
 * The inline object type a property carries (type literal, or union/intersection with one), minus nullish arms.
 * @param {ts.TypeNode} typeNode
 * @returns {ts.TypeNode | undefined}
 */
function nestedObjectType(typeNode) {
  let node = unwrapType(typeNode);
  if (ts.isUnionTypeNode(node)) {
    const arms = node.types.map(unwrapType).filter((t) => !isNullishType(t));
    if (arms.length === 1) node = /** @type {ts.TypeNode} */ (arms[0]);
  }
  if (ts.isTypeLiteralNode(node)) return node;
  if ((ts.isUnionTypeNode(node) || ts.isIntersectionTypeNode(node)) && node.types.some((t) => ts.isTypeLiteralNode(unwrapType(t)))) {
    return node;
  }
  return undefined;
}

/**
 * @param {ts.TypeNode} node
 * @returns {ts.TypeNode}
 */
function unwrapType(node) {
  let current = node;
  while (ts.isParenthesizedTypeNode(current)) current = current.type;
  return current;
}

/**
 * @param {ts.TypeNode} node
 */
function isNullishType(node) {
  if (node.kind === ts.SyntaxKind.UndefinedKeyword) return true;
  return ts.isLiteralTypeNode(node) && node.literal.kind === ts.SyntaxKind.NullKeyword;
}

/**
 * @param {ts.PropertyName | ts.BindingName} name
 */
function propertyNameText(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) || ts.isPrivateIdentifier(name)) {
    return name.text;
  }
  return name.getText();
}

/**
 * `"void"` when a method or call signature returns `void`, `never` or `Promise<void>`; `"value"` otherwise.
 * @param {ts.SignatureDeclarationBase} signature
 * @returns {"void" | "value"}
 */
function returnKindOf(signature) {
  let type = signature.type;
  if (type && ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) && type.typeName.text === "Promise") {
    type = type.typeArguments?.length === 1 ? type.typeArguments[0] : undefined;
    return type?.kind === ts.SyntaxKind.VoidKeyword ? "void" : "value";
  }
  return type?.kind === ts.SyntaxKind.VoidKeyword || type?.kind === ts.SyntaxKind.NeverKeyword ? "void" : "value";
}

/**
 * @param {Ctx} ctx
 * @param {ts.Node} member
 */
function printMember(ctx, member) {
  return printFlat(ctx, member).replace(/;$/, "");
}

/**
 * @param {Ctx} ctx
 * @param {ts.Node} member
 * @returns {Pick<ApiMember, "optional" | "readonly" | "discriminant" | "callable" | "doc" | "location">}
 */
function memberBase(ctx, member) {
  const node = /** @type {{ questionToken?: ts.Node }} */ (member);
  const modifiers = ts.canHaveModifiers(member) ? (ts.getModifiers(member) ?? []) : [];
  return {
    optional: !!node.questionToken,
    readonly: modifiers.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword),
    discriminant: false,
    callable: isCallableMember(ctx, member),
    doc: buildDoc(ctx, [member]),
    location: locationOf(ctx, member),
  };
}

/**
 * Methods, call/construct signatures and constructors, or properties whose non-nullable type has call signatures.
 * @param {Ctx} ctx
 * @param {ts.Node} member
 */
function isCallableMember(ctx, member) {
  if (
    ts.isMethodSignature(member) || ts.isMethodDeclaration(member) || ts.isCallSignatureDeclaration(member) ||
    ts.isConstructSignatureDeclaration(member) || ts.isConstructorDeclaration(member)
  ) {
    return true;
  }
  /** @type {ts.TypeNode | undefined} */
  let typeNode;
  if (ts.isPropertySignature(member) || ts.isPropertyDeclaration(member) || ts.isGetAccessorDeclaration(member)) typeNode = member.type;
  else if (ts.isSetAccessorDeclaration(member)) typeNode = member.parameters[0]?.type;
  if (!typeNode) return false;
  const { checker } = ctx;
  const type = checker.getNonNullableType(checker.getTypeFromTypeNode(typeNode));
  return checker.getSignaturesOfType(type, ts.SignatureKind.Call).length > 0;
}

/**
 * Keeps one member per path, pooling signatures and parameters independently of documentation.
 * The first documented overload supplies the primary doc and location.
 * @param {Ctx} ctx
 * @param {ApiMember[]} members
 * @returns {ApiMember[]}
 */
function dedupeMembers(ctx, members) {
  /** @type {Map<string, ApiMember>} */
  const byPath = new Map();
  for (const member of members) {
    const existing = byPath.get(member.path);
    if (!existing) {
      byPath.set(member.path, member);
      continue;
    }
    const overload = existing.kind === member.kind && existing.params !== undefined && member.params !== undefined;
    if (overload && existing.type !== member.type) {
      const signatures = existing.signatures ??= [existing.type];
      if (!signatures.includes(member.type)) signatures.push(member.type);
    }
    // A member returns void only when every overload does.
    if (existing.returnKind !== undefined && member.returnKind !== undefined && member.returnKind !== "void") {
      existing.returnKind = "value";
    }
    if (existing.params && member.params) {
      for (const param of member.params) {
        if (!existing.params.some((p) => p.name === param.name)) existing.params.push(param);
      }
    }
    if (!ctx.docSources.has(member.doc)) continue;
    if (!ctx.docSources.has(existing.doc)) {
      existing.doc = member.doc;
      existing.location = member.location;
      continue;
    }
    mergeOverloadDoc(ctx, existing.doc, member.doc, overload);
  }
  return [...byPath.values()];
}
