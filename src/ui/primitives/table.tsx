import { mergeProps, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link Table}. */
export interface TableProps extends JSX.HTMLAttributes<HTMLTableElement> {
  /** Additional classes merged onto the `<table>` element. */
  class?: string;
  /** Additional classes merged onto the scrollable outer wrapper `<div>`. */
  containerClass?: string;
}

/**
 * Native `<table>` inside a scrollable wrapper.
 *
 * @example
 * ```tsx
 * import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@pelen/kit/ui";
 *
 * export function ProvidersTable() {
 *   return (
 *     <Table>
 *       <TableCaption>Fallback ladder</TableCaption>
 *       <TableHeader>
 *         <TableRow>
 *           <TableHead>Provider</TableHead>
 *           <TableHead>Status</TableHead>
 *         </TableRow>
 *       </TableHeader>
 *       <TableBody>
 *         <TableRow>
 *           <TableCell>anthropic</TableCell>
 *           <TableCell>ready</TableCell>
 *         </TableRow>
 *       </TableBody>
 *     </Table>
 *   );
 * }
 * ```
 */
export function Table(props: TableProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class", "containerClass"]);
  return (
    <div class={cn("relative w-full overflow-auto", local.containerClass)}>
      <table class={cn("w-full caption-bottom text-sm", local.class)} {...rest} />
    </div>
  );
}

/** Props for {@link TableHeader}. */
export interface TableHeaderProps extends JSX.HTMLAttributes<HTMLTableSectionElement> {
  /** Additional classes merged onto the `<thead>` element. */
  class?: string;
}

/**
 * Table head section (`<thead>`).
 *
 * @example
 * ```tsx
 * import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@pelen/kit/ui";
 *
 * export function ProvidersTable() {
 *   return (
 *     <Table>
 *       <TableCaption>Fallback ladder</TableCaption>
 *       <TableHeader>
 *         <TableRow>
 *           <TableHead>Provider</TableHead>
 *           <TableHead>Status</TableHead>
 *         </TableRow>
 *       </TableHeader>
 *       <TableBody>
 *         <TableRow>
 *           <TableCell>anthropic</TableCell>
 *           <TableCell>ready</TableCell>
 *         </TableRow>
 *       </TableBody>
 *     </Table>
 *   );
 * }
 * ```
 */
export function TableHeader(props: TableHeaderProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <thead class={cn("[&_tr]:border-b", local.class)} {...rest} />;
}

/** Props for {@link TableBody}. */
export interface TableBodyProps extends JSX.HTMLAttributes<HTMLTableSectionElement> {
  /** Additional classes merged onto the `<tbody>` element. */
  class?: string;
}

/**
 * Table body section (`<tbody>`).
 *
 * @example
 * ```tsx
 * import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@pelen/kit/ui";
 *
 * export function ProvidersTable() {
 *   return (
 *     <Table>
 *       <TableCaption>Fallback ladder</TableCaption>
 *       <TableHeader>
 *         <TableRow>
 *           <TableHead>Provider</TableHead>
 *           <TableHead>Status</TableHead>
 *         </TableRow>
 *       </TableHeader>
 *       <TableBody>
 *         <TableRow>
 *           <TableCell>anthropic</TableCell>
 *           <TableCell>ready</TableCell>
 *         </TableRow>
 *       </TableBody>
 *     </Table>
 *   );
 * }
 * ```
 */
export function TableBody(props: TableBodyProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <tbody class={cn("[&_tr:last-child]:border-0", local.class)} {...rest} />;
}

/** Props for {@link TableRow}. */
export interface TableRowProps extends JSX.HTMLAttributes<HTMLTableRowElement> {
  /** Additional classes merged onto the `<tr>` element. */
  class?: string;
}

/**
 * Table row (`<tr>`) with hover highlight.
 *
 * @example
 * ```tsx
 * import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@pelen/kit/ui";
 *
 * export function ProvidersTable() {
 *   return (
 *     <Table>
 *       <TableCaption>Fallback ladder</TableCaption>
 *       <TableHeader>
 *         <TableRow>
 *           <TableHead>Provider</TableHead>
 *           <TableHead>Status</TableHead>
 *         </TableRow>
 *       </TableHeader>
 *       <TableBody>
 *         <TableRow>
 *           <TableCell>anthropic</TableCell>
 *           <TableCell>ready</TableCell>
 *         </TableRow>
 *       </TableBody>
 *     </Table>
 *   );
 * }
 * ```
 */
export function TableRow(props: TableRowProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <tr class={cn("border-b border-border transition-colors hover:bg-muted/50", local.class)} {...rest} />
  );
}

/** Props for {@link TableHead}. */
export interface TableHeadProps extends JSX.ThHTMLAttributes<HTMLTableCellElement> {
  /** Header cell scope. @default "col" */
  scope?: "col" | "row" | "colgroup" | "rowgroup";
  /** Additional classes merged onto the `<th>` element. */
  class?: string;
}

/**
 * Column header cell (`<th>`).
 *
 * @example
 * ```tsx
 * import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@pelen/kit/ui";
 *
 * export function ProvidersTable() {
 *   return (
 *     <Table>
 *       <TableCaption>Fallback ladder</TableCaption>
 *       <TableHeader>
 *         <TableRow>
 *           <TableHead>Provider</TableHead>
 *           <TableHead>Status</TableHead>
 *         </TableRow>
 *       </TableHeader>
 *       <TableBody>
 *         <TableRow>
 *           <TableCell>anthropic</TableCell>
 *           <TableCell>ready</TableCell>
 *         </TableRow>
 *       </TableBody>
 *     </Table>
 *   );
 * }
 * ```
 */
export function TableHead(props: TableHeadProps): JSX.Element {
  const merged = mergeProps({ scope: "col" as const }, props);
  const [local, rest] = splitProps(merged, ["class"]);
  return (
    <th
      class={cn("h-10 px-2 text-left align-middle font-medium text-muted-foreground", local.class)}
      {...rest}
    />
  );
}

/** Props for {@link TableCell}. */
export interface TableCellProps extends JSX.TdHTMLAttributes<HTMLTableCellElement> {
  /** Additional classes merged onto the `<td>` element. */
  class?: string;
}

/**
 * Data cell (`<td>`).
 *
 * @example
 * ```tsx
 * import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@pelen/kit/ui";
 *
 * export function ProvidersTable() {
 *   return (
 *     <Table>
 *       <TableCaption>Fallback ladder</TableCaption>
 *       <TableHeader>
 *         <TableRow>
 *           <TableHead>Provider</TableHead>
 *           <TableHead>Status</TableHead>
 *         </TableRow>
 *       </TableHeader>
 *       <TableBody>
 *         <TableRow>
 *           <TableCell>anthropic</TableCell>
 *           <TableCell>ready</TableCell>
 *         </TableRow>
 *       </TableBody>
 *     </Table>
 *   );
 * }
 * ```
 */
export function TableCell(props: TableCellProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <td class={cn("p-2 align-middle", local.class)} {...rest} />;
}

/** Props for {@link TableCaption}. */
export interface TableCaptionProps extends JSX.HTMLAttributes<HTMLTableCaptionElement> {
  /** Additional classes merged onto the `<caption>` element. */
  class?: string;
}

/**
 * Accessible table caption (`<caption>`).
 *
 * @example
 * ```tsx
 * import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@pelen/kit/ui";
 *
 * export function ProvidersTable() {
 *   return (
 *     <Table>
 *       <TableCaption>Fallback ladder</TableCaption>
 *       <TableHeader>
 *         <TableRow>
 *           <TableHead>Provider</TableHead>
 *           <TableHead>Status</TableHead>
 *         </TableRow>
 *       </TableHeader>
 *       <TableBody>
 *         <TableRow>
 *           <TableCell>anthropic</TableCell>
 *           <TableCell>ready</TableCell>
 *         </TableRow>
 *       </TableBody>
 *     </Table>
 *   );
 * }
 * ```
 */
export function TableCaption(props: TableCaptionProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <caption class={cn("mt-4 text-sm text-muted-foreground", local.class)} {...rest} />;
}
