// @ts-check
/** Usage or configuration failure: the CLI exits 2. */
export class DocsConfigError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "DocsConfigError";
  }
}
