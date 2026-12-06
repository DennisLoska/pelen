// vitest-axe@0.1 ships extensionless type re-exports and no `exports` map, so its
// `vitest-axe/matchers` subpath cannot be resolved under NodeNext. Point the
// specifier at the fully-specified declaration file instead.
declare module "vitest-axe/matchers" {
  export { toHaveNoViolations } from "vitest-axe/dist/matchers.js";
}
