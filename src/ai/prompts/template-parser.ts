export type TemplateNode =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "var"; readonly path: string }
  | {
      readonly type: "if";
      readonly path: string;
      readonly consequent: readonly TemplateNode[];
      readonly alternate: readonly TemplateNode[];
    }
  | { readonly type: "each"; readonly path: string; readonly body: readonly TemplateNode[] }
  | { readonly type: "partial"; readonly name: string };

type Token =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "if_open"; readonly path: string }
  | { readonly type: "else" }
  | { readonly type: "if_close" }
  | { readonly type: "each_open"; readonly path: string }
  | { readonly type: "each_close" }
  | { readonly type: "partial"; readonly name: string }
  | { readonly type: "var"; readonly path: string };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let cursor = 0;

  while (cursor < source.length) {
    const open = source.indexOf("{{", cursor);
    if (open === -1) {
      tokens.push({ type: "text", value: source.slice(cursor) });
      break;
    }
    if (open > cursor) {
      tokens.push({ type: "text", value: source.slice(cursor, open) });
    }
    const close = source.indexOf("}}", open + 2);
    if (close === -1) {
      throw new SyntaxError("Unclosed template tag '{{'");
    }
    const rawTag = source.slice(open + 2, close).trim();
    cursor = close + 2;

    if (rawTag.startsWith("#if ")) {
      const path = rawTag.slice(4).trim();
      if (path.length === 0) throw new SyntaxError("Empty condition in {{#if}}");
      tokens.push({ type: "if_open", path });
    } else if (rawTag === "else") {
      tokens.push({ type: "else" });
    } else if (rawTag === "/if") {
      tokens.push({ type: "if_close" });
    } else if (rawTag.startsWith("#each ")) {
      const path = rawTag.slice(6).trim();
      if (path.length === 0) throw new SyntaxError("Empty iterable in {{#each}}");
      tokens.push({ type: "each_open", path });
    } else if (rawTag === "/each") {
      tokens.push({ type: "each_close" });
    } else if (rawTag.startsWith(">")) {
      const name = rawTag.slice(1).trim();
      if (name.length === 0) throw new SyntaxError("Empty partial name in {{> ...}}");
      tokens.push({ type: "partial", name });
    } else if (rawTag.length > 0) {
      tokens.push({ type: "var", path: rawTag });
    }
  }

  return tokens;
}

class TemplateParser {
  private readonly tokens: readonly Token[];
  private pos = 0;

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  parseProgram(): TemplateNode[] {
    const nodes = this.parseBlock(new Set());
    if (this.pos < this.tokens.length) {
      throw new SyntaxError(`Unexpected template tag: ${this.tokens[this.pos]!.type}`);
    }
    return nodes;
  }

  private parseBlock(stopOn: ReadonlySet<Token["type"]>): TemplateNode[] {
    const nodes: TemplateNode[] = [];

    while (this.pos < this.tokens.length) {
      const token = this.tokens[this.pos]!;
      if (stopOn.has(token.type)) {
        return nodes;
      }

      this.pos += 1;
      switch (token.type) {
        case "text":
          nodes.push({ type: "text", value: token.value });
          break;
        case "var":
          nodes.push({ type: "var", path: token.path });
          break;
        case "partial":
          nodes.push({ type: "partial", name: token.name });
          break;
        case "if_open": {
          const consequent = this.parseBlock(new Set(["else", "if_close"]));
          let alternate: TemplateNode[] = [];
          const next = this.tokens[this.pos];
          if (next?.type === "else") {
            this.pos += 1;
            alternate = this.parseBlock(new Set(["if_close"]));
          }
          if (this.tokens[this.pos]?.type !== "if_close") {
            throw new SyntaxError(`Unclosed {{#if ${token.path}}} block`);
          }
          this.pos += 1;
          nodes.push({ type: "if", path: token.path, consequent, alternate });
          break;
        }
        case "each_open": {
          const body = this.parseBlock(new Set(["each_close"]));
          if (this.tokens[this.pos]?.type !== "each_close") {
            throw new SyntaxError(`Unclosed {{#each ${token.path}}} block`);
          }
          this.pos += 1;
          nodes.push({ type: "each", path: token.path, body });
          break;
        }
        case "else":
        case "if_close":
        case "each_close":
          throw new SyntaxError(`Unexpected closing tag: ${token.type}`);
      }
    }

    return nodes;
  }
}

/** Parses a prompt template string into a recursive-descent AST. */
export function parsePromptTemplateAst(source: string): TemplateNode[] {
  return new TemplateParser(tokenize(source)).parseProgram();
}
