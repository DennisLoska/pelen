/** One Starter App source file. */
export interface TemplateFile {
  path: string;
  content: string;
}
/** A package.json shape, as far as the template build reads it. */
export interface TemplatePackageJson {
  scripts?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}
export function expectedRange(name: string, rootPkg: TemplatePackageJson, demoPkg: TemplatePackageJson): string;
export function collectTemplateFiles(dir?: string): TemplateFile[];
export function renderTemplateModule(files: readonly TemplateFile[]): string;
export function findRangeDrifts(
  templatePkg: TemplatePackageJson,
  rootPkg: TemplatePackageJson,
  demoPkg: TemplatePackageJson,
): string[];
export function findTemplateProblems(templatePkg: TemplatePackageJson, files: readonly TemplateFile[]): string[];
