// The board commands an agent posts its own output to its task's thread with (thread-posts.mjs): visual add, answer post
// and reviewer post.
import fs from 'node:fs';
import { UsageError, refsWith } from './command-flags.mjs';
import { visualCheck } from './page-check.mjs';

const posts = () => import('./thread-posts.mjs');
// visual add, and artifact add, its old name.
const VISUAL_ADD = [['file/id'], ['file', 'title'], async (site, [key], f) => (await posts()).addVisual(site, key, f, visualCheck())];

export const POST_COMMANDS = {
  'visual add': VISUAL_ADD,
  'artifact add': VISUAL_ADD,
  'answer post': [['file/id'], ['file', '...ref'], async (site, [key], f) => {
    if (f.file === undefined) throw new UsageError('answer post needs --file <answer.md>');
    const words = fs.readFileSync(f.file, 'utf8');
    return (await posts()).postAnswer(site, key, { words, refs: refsWith(f, [words]) });
  }],
  'reviewer post': [['file/id'], ['file'], async (site, [key], f) => (await posts()).postFindings(site, key, f)],
};
