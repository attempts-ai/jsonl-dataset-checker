// Removes a build folder before it is rebuilt, so a deleted source file leaves nothing behind.
import { rmSync } from 'node:fs';

for (const folder of process.argv.slice(2)) {
  if (!['dist', '.test-build'].includes(folder)) throw new Error(`refusing to remove ${folder}`);
  rmSync(new URL(`../${folder}`, import.meta.url), { recursive: true, force: true });
}
