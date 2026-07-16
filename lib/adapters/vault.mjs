import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import { dateToTs } from '../time.mjs';

// vault adapter (spec §4.2): markdown files with YAML frontmatter.
// - body ≥200 chars, else not scored
// - type: model requires non-empty `applied:`; type: writing requires
//   `status: final`; type: contribution requires `skill:` + `evidence:` (§3.5)
// - externalId = path + first-seen content hash; a path that already has an
//   evidence event is never re-scored, so edits are free (§4.2)
// - 5 scored files/day cap and 2 contributions/month cap enforced at ingest

const TYPE_TO_SKILL = {
  note: 'notes',
  reflection: 'reflection',
  model: 'mental_models',
  applied: 'applied_knowledge',
  writing: 'writing',
  // contribution: skill comes from frontmatter `skill:` (base XP 40, §3.5)
};

const CONTRIBUTION_BASE_XP = 40;
const MIN_BODY_CHARS = 200;

export function parseFrontmatter(raw) {
  if (!raw.startsWith('---')) return null;
  const end = raw.indexOf('\n---', 3);
  if (end === -1) return null;
  const block = raw.slice(raw.indexOf('\n') + 1, end);
  const body = raw.slice(raw.indexOf('\n', end + 1) + 1);
  const fields = {};
  for (const line of block.split('\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key) fields[key] = value;
  }
  return { fields, body };
}

function listMarkdownFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.')) continue;
      const full = join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (name.endsWith('.md')) out.push({ full, mtime: st.mtime });
    }
  };
  walk(root);
  return out;
}

export function createVaultAdapter(config, db) {
  const root = config.vaultPath;
  const knownSkill = db.prepare('SELECT 1 FROM skills WHERE id = ?');
  const pathScored = db.prepare(
    `SELECT 1 FROM evidence_events
     WHERE adapter_id = 'vault' AND json_extract(meta, '$.path') = ?`
  );

  return {
    id: 'vault',

    scan(_cursor) {
      const events = [];
      const notes = [];
      if (!existsSync(root)) return { events, cursor: new Date().toISOString(), notes: [`vault path missing: ${root}`] };

      for (const { full, mtime } of listMarkdownFiles(root)) {
        const relPath = relative(root, full);
        if (pathScored.get(relPath)) continue; // already scored; edits never re-score

        const raw = readFileSync(full, 'utf8');
        const parsed = parseFrontmatter(raw);
        if (!parsed) { notes.push(`${relPath}: no frontmatter`); continue; }
        const { fields, body } = parsed;
        const type = fields.type;

        if (!type || (!TYPE_TO_SKILL[type] && type !== 'contribution')) {
          notes.push(`${relPath}: unknown type '${type ?? ''}'`);
          continue;
        }
        if (body.trim().length < MIN_BODY_CHARS) {
          notes.push(`${relPath}: body under ${MIN_BODY_CHARS} chars, not scored`);
          continue;
        }
        if (type === 'model' && !fields.applied) {
          notes.push(`${relPath}: type model requires non-empty applied:`);
          continue;
        }
        if (type === 'writing' && fields.status !== 'final') {
          notes.push(`${relPath}: type writing requires status: final`);
          continue;
        }

        let skillId;
        let baseXp;
        if (type === 'contribution') {
          if (!fields.skill || !fields.evidence) {
            notes.push(`${relPath}: type contribution requires skill: and evidence:`);
            continue;
          }
          if (!knownSkill.get(fields.skill)) {
            notes.push(`${relPath}: contribution names unknown skill '${fields.skill}'`);
            continue;
          }
          skillId = fields.skill;
          baseXp = CONTRIBUTION_BASE_XP;
        } else {
          skillId = TYPE_TO_SKILL[type];
        }

        const ts = /^\d{4}-\d{2}-\d{2}$/.test(fields.created ?? '')
          ? dateToTs(fields.created)
          : mtime.toISOString();
        const hash = createHash('sha256').update(raw).digest('hex');

        events.push({
          adapterId: 'vault',
          skillId,
          externalId: `${relPath}#${hash}`,
          ts,
          baseXp,
          meta: { path: relPath, type, ...(type === 'contribution' ? { evidence: fields.evidence } : {}) },
        });
      }

      return { events, cursor: new Date().toISOString(), notes };
    },
  };
}
