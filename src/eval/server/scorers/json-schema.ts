import {
  FORBIDDEN_PATH_SEGMENTS,
  MAX_JSON_SCHEMA_DEPTH,
  MAX_REGEX_LENGTH,
  deepEqual,
  isRecord,
} from "./helpers.js";
import { NESTED_QUANTIFIER_REASON, hasNestedUnboundedQuantifier } from "./safe-regex.js";

function matchesSchemaType(value: unknown, expectedType: string): boolean {
  switch (expectedType) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "object":
      return isRecord(value);
    case "array":
      return Array.isArray(value);
    case "null":
      return value === null;
    default:
      return false;
  }
}

function validateJsonSchemaNode(
  value: unknown,
  schema: Record<string, unknown>,
  path: string,
  depth: number,
  errors: string[],
): void {
  if (depth > MAX_JSON_SCHEMA_DEPTH) {
    errors.push(`Maximum JSON schema depth (${MAX_JSON_SCHEMA_DEPTH}) exceeded at ${path}.`);
    return;
  }

  if (Object.hasOwn(schema, "type")) {
    const declaredType = schema.type;
    if (typeof declaredType === "string") {
      if (!matchesSchemaType(value, declaredType)) {
        errors.push(`Expected ${declaredType} at ${path}.`);
        return;
      }
    } else if (Array.isArray(declaredType)) {
      const types = declaredType.filter((t): t is string => typeof t === "string");
      if (types.length > 0 && !types.some((t) => matchesSchemaType(value, t))) {
        errors.push(`Expected one of [${types.join(", ")}] at ${path}.`);
        return;
      }
    }
  }

  if (Object.hasOwn(schema, "const")) {
    if (!deepEqual(value, schema.const)) {
      errors.push(`Value at ${path} does not match const constraint.`);
    }
  }

  if (Object.hasOwn(schema, "enum") && Array.isArray(schema.enum)) {
    const matched = schema.enum.some((candidate) => deepEqual(value, candidate));
    if (!matched) {
      errors.push(`Value at ${path} is not in allowed enum values.`);
    }
  }

  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) {
      errors.push(`String at ${path} is shorter than minLength ${schema.minLength}.`);
    }
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) {
      errors.push(`String at ${path} exceeds maxLength ${schema.maxLength}.`);
    }
    if (typeof schema.pattern === "string") {
      if (schema.pattern.length > MAX_REGEX_LENGTH) {
        errors.push(`Schema regex pattern at ${path} exceeds maximum length (${MAX_REGEX_LENGTH}).`);
      } else if (hasNestedUnboundedQuantifier(schema.pattern)) {
        errors.push(`Schema regex pattern at ${path} ${NESTED_QUANTIFIER_REASON}`);
      } else {
        try {
          const re = new RegExp(schema.pattern);
          if (!re.test(value)) {
            errors.push(`String at ${path} does not match required pattern.`);
          }
        } catch {
          errors.push(`Invalid regex pattern in schema at ${path}.`);
        }
      }
    }
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      errors.push(`Number at ${path} (${value}) is below minimum ${schema.minimum}.`);
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      errors.push(`Number at ${path} (${value}) exceeds maximum ${schema.maximum}.`);
    }
    if (typeof schema.exclusiveMinimum === "number" && value <= schema.exclusiveMinimum) {
      errors.push(`Number at ${path} (${value}) must be > ${schema.exclusiveMinimum}.`);
    }
    if (typeof schema.exclusiveMaximum === "number" && value >= schema.exclusiveMaximum) {
      errors.push(`Number at ${path} (${value}) must be < ${schema.exclusiveMaximum}.`);
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) {
      errors.push(`Array at ${path} has fewer than minItems (${schema.minItems}).`);
    }
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
      errors.push(`Array at ${path} exceeds maxItems (${schema.maxItems}).`);
    }
    if (Object.hasOwn(schema, "items") && isRecord(schema.items)) {
      for (let i = 0; i < value.length; i += 1) {
        validateJsonSchemaNode(value[i], schema.items, `${path}[${i}]`, depth + 1, errors);
      }
    }
  }

  if (isRecord(value)) {
    if (Object.hasOwn(schema, "required") && Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (typeof reqKey !== "string") {
          continue;
        }
        if (FORBIDDEN_PATH_SEGMENTS.has(reqKey) || !Object.hasOwn(value, reqKey)) {
          errors.push(`Missing required property "${reqKey}" at ${path}.`);
        }
      }
    }

    const properties =
      Object.hasOwn(schema, "properties") && isRecord(schema.properties)
        ? schema.properties
        : undefined;

    if (properties !== undefined) {
      for (const propKey of Object.keys(properties)) {
        if (FORBIDDEN_PATH_SEGMENTS.has(propKey)) {
          continue;
        }
        const propSchema = properties[propKey];
        if (!isRecord(propSchema)) {
          continue;
        }
        if (Object.hasOwn(value, propKey)) {
          validateJsonSchemaNode(
            value[propKey],
            propSchema,
            `${path}.${propKey}`,
            depth + 1,
            errors,
          );
        }
      }
    }

    if (Object.hasOwn(schema, "additionalProperties")) {
      const additional = schema.additionalProperties;
      for (const key of Object.keys(value)) {
        if (
          properties !== undefined &&
          !FORBIDDEN_PATH_SEGMENTS.has(key) &&
          Object.hasOwn(properties, key)
        ) {
          continue;
        }
        if (additional === false) {
          errors.push(`Unexpected additional property "${key}" at ${path}.`);
        } else if (isRecord(additional)) {
          validateJsonSchemaNode(value[key], additional, `${path}.${key}`, depth + 1, errors);
        }
      }
    }
  }
}

/**
 * Validates a JSON value against a dependency-free JSON Schema subset.
 *
 * @param value - Parsed JSON value to validate.
 * @param schema - JSON Schema object.
 * @returns Human-readable error messages with `$`-rooted paths; empty when the value conforms.
 * @remarks Supports `type`, `const`, `enum`, `minLength`, `maxLength`, `pattern`, `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `minItems`, `maxItems`, `items`, `required`, `properties` and `additionalProperties`. Nesting is limited to 16 levels and patterns to 512 characters without nested unbounded quantifiers such as `(a+)+`; `$ref` and combinators are not supported.
 * @example
 * ```ts
 * import { validateJsonSchema } from "@pelen/kit/eval/server";
 *
 * const errors = validateJsonSchema(
 *   { label: "billing", confidence: 1.4 },
 *   {
 *     type: "object",
 *     required: ["label"],
 *     properties: { confidence: { type: "number", maximum: 1 } },
 *   },
 * );
 * // errors: ["Number at $.confidence (1.4) exceeds maximum 1."]
 * ```
 */
export function validateJsonSchema(value: unknown, schema: Record<string, unknown>): string[] {
  const errors: string[] = [];
  validateJsonSchemaNode(value, schema, "$", 0, errors);
  return errors;
}
