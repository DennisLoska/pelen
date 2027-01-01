import { constants } from "node:fs";
import { lstat, open, type FileHandle } from "node:fs/promises";

// Zero where the platform has no such flag. `O_NONBLOCK` keeps a FIFO from blocking `open`.
const NO_FOLLOW_FLAG = constants.O_NOFOLLOW ?? 0;
const READ_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | NO_FOLLOW_FLAG;
/** How often a read without `O_NOFOLLOW` starts over when the file is replaced while it opens. */
const MAX_OPEN_ATTEMPTS = 5;

export function getFsErrorCode(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

/** Opens a file for reading, or throws `irregular()` when the last path component is a symlink or not a regular file. */
export async function openRegularFile(
  filePath: string,
  irregular: (cause?: unknown) => Error,
): Promise<FileHandle> {
  let handle: FileHandle | undefined;
  try {
    for (let attempt = 1; ; attempt += 1) {
      // Without the flag, `open` follows a symlink: check the entry first, then that the same file was opened.
      const entry = NO_FOLLOW_FLAG === 0 ? await lstat(filePath, { bigint: true }) : undefined;
      if (entry && !entry.isFile()) {
        throw irregular();
      }
      handle = await open(filePath, READ_FLAGS);
      const opened = await handle.stat({ bigint: true });
      if (!opened.isFile()) {
        throw irregular();
      }
      if (!entry || (entry.dev === opened.dev && entry.ino === opened.ino)) {
        return handle;
      }
      // Usually a concurrent save that renamed a new file into place. A symlink fails the next check.
      if (attempt === MAX_OPEN_ATTEMPTS) {
        throw irregular();
      }
      await handle.close();
      handle = undefined;
    }
  } catch (err) {
    await handle?.close().catch(() => {});
    // `O_NOFOLLOW` reports a symlink as the last path component with this code.
    throw getFsErrorCode(err) === "ELOOP" ? irregular(err) : err;
  }
}
