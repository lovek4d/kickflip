// A build's output as the try manager writes it (try.mjs). Some of it is written in a pipe's handler, where an error no
// one catches stops the hub.
// [A failed write of a build's output is logged, and the build goes on](../docs/adr/2026-12-31-1024-a-failed-write-of-a-builds-output-is-logged-and-the-build-goes-on.md)
import { addOutput, beginOutput, startOutput } from '../board/build-output.mjs';
import { buildLogFile } from '../board/build-script.mjs';

// Starts the output of a new build of key on board, with text as its first words. The first write that fails is logged,
// and none throws. → {file: its log, begin and add: build-output.mjs beginOutput and addOutput on it}
export function buildOutput(board, key, log, text = '') {
  const file = buildLogFile(board.dir, key);
  let told = false;
  const write = (work) => {
    try { work(); }
    catch (e) {
      if (!told) log(`build /${board.route} ${key}: its output can’t be saved: ${e.message}`);
      told = true;
    }
  };
  write(() => startOutput(board.dir, key, text));
  return {
    file,
    begin: () => write(() => beginOutput(file)),
    add: (chunk, options) => write(() => addOutput(file, chunk, options)),
  };
}
