import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

/** Publish only a completely written and flushed snapshot; keep the last good file on failure. */
export function writeDurableFile(target: string, data: Buffer) {
  const directory = path.dirname(target);
  fs.mkdirSync(directory, { recursive: true });
  const temporary = `${target}.tmp-${randomUUID()}`;
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(temporary, "wx", 0o600);
    let offset = 0;
    while (offset < data.length) {
      const written = fs.writeSync(
        descriptor,
        data,
        offset,
        data.length - offset,
      );
      if (
        !Number.isInteger(written) ||
        written <= 0 ||
        written > data.length - offset
      ) {
        throw new Error(
          "Incomplete local disk write; the previous snapshot was retained.",
        );
      }
      offset += written;
    }
    if (fs.fstatSync(descriptor).size !== data.length)
      throw new Error("Local snapshot size verification failed.");
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporary, target);
    if (process.platform !== "win32") {
      const parent = fs.openSync(directory, "r");
      try {
        fs.fsyncSync(parent);
      } finally {
        fs.closeSync(parent);
      }
    }
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}
