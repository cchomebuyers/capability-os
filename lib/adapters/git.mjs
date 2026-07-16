import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { globToRegExp, matchesAny } from '../glob.mjs';

// git adapter (spec §4.2): qualifying commit = non-merge, ≥1 file changed,
// message ≥10 chars. Commits map to `systems`; commits touching any path
// matching aiSkillGlobs map to `ai_skills`. The 3/repo/day cap is enforced
// at ingest (engine), where capped events store effective_xp = 0.
//
// Cursor: JSON { [repoPath]: lastCommitIso }. Scans overlap the cursor by
// 2 days; UNIQUE(adapter_id, external_id) makes rescans idempotent.

const REC = '\x02';
const FIELD = '\x01';

function parseLog(output) {
  const commits = [];
  for (const record of output.split(REC)) {
    if (!record.trim()) continue;
    const [hash, iso, rest] = splitN(record, FIELD, 3);
    if (!hash || !iso || rest === undefined) continue;
    const sep = rest.indexOf(FIELD);
    if (sep === -1) continue;
    const message = rest.slice(0, sep);
    const files = rest.slice(sep + 1).split('\n').map((l) => l.trim()).filter(Boolean);
    commits.push({ hash: hash.trim(), iso: iso.trim(), message, files });
  }
  return commits;
}

function splitN(str, sep, n) {
  const parts = [];
  let rest = str;
  for (let i = 0; i < n - 1; i++) {
    const idx = rest.indexOf(sep);
    if (idx === -1) break;
    parts.push(rest.slice(0, idx));
    rest = rest.slice(idx + 1);
  }
  parts.push(rest);
  return parts;
}

export function createGitAdapter(config) {
  const globs = (config.aiSkillGlobs || []).map(globToRegExp);
  return {
    id: 'git',

    scan(cursor) {
      const cursors = cursor ? JSON.parse(cursor) : {};
      const events = [];
      const notes = [];

      for (const repo of config.repos || []) {
        if (!existsSync(join(repo, '.git'))) {
          notes.push(`repo skipped (no .git): ${repo}`);
          continue;
        }
        const args = [
          'log', '--no-merges', '--reverse',
          `--pretty=format:${REC}%H${FIELD}%aI${FIELD}%B${FIELD}`,
          '--name-only',
        ];
        if (cursors[repo]) {
          const since = new Date(new Date(cursors[repo]).getTime() - 2 * 86400000);
          args.push(`--since=${since.toISOString()}`);
        }
        let output;
        try {
          output = execFileSync('git', args, { cwd: repo, maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' });
        } catch (err) {
          notes.push(`repo failed: ${repo}: ${err.message.split('\n')[0]}`);
          continue;
        }

        let maxIso = cursors[repo] || '';
        for (const c of parseLog(output)) {
          if (c.iso > maxIso) maxIso = c.iso;
          if (c.files.length < 1) continue;
          if (c.message.trim().length < 10) continue;
          const skillId = c.files.some((f) => matchesAny(f, globs)) ? 'ai_skills' : 'systems';
          events.push({
            adapterId: 'git',
            skillId,
            externalId: c.hash,
            ts: c.iso,
            meta: {
              repo,
              subject: c.message.split('\n')[0].slice(0, 200),
              filesChanged: c.files.length,
            },
          });
        }
        if (maxIso) cursors[repo] = maxIso;
      }

      return { events, cursor: JSON.stringify(cursors), notes };
    },
  };
}
