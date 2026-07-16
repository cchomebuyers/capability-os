import { writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { dayKey } from './time.mjs';

// The in-app editor (spec §4.2): writes plain markdown files into vault/.
// It creates artifacts only — scoring is decided by the vault adapter on the
// next scan, so this is not an evidence-insertion path (§8.1). Whether a file
// scores (length, required fields, caps) is entirely the adapter's call.

const TYPES = ['note', 'reflection', 'model', 'applied', 'writing', 'contribution'];

function slugify(text) {
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return slug || 'entry';
}

function quote(value) {
  return `"${String(value).replace(/"/g, "'").replace(/\n/g, ' ')}"`;
}

export function buildVaultMarkdown(payload, now = Date.now()) {
  const { type } = payload;
  if (!TYPES.includes(type)) throw new Error(`unknown type: ${type}`);
  if (typeof payload.body !== 'string' || !payload.body.trim()) throw new Error('body is required');

  const lines = [`type: ${type}`, `created: ${dayKey(now)}`];
  if (type === 'model') {
    if (!payload.applied?.trim()) throw new Error('type model requires applied:');
    lines.push(`applied: ${quote(payload.applied.trim())}`);
  }
  if (type === 'writing') {
    lines.push(`status: ${payload.status === 'final' ? 'final' : 'draft'}`);
  }
  if (type === 'contribution') {
    if (!payload.skill?.trim() || !payload.evidence?.trim()) {
      throw new Error('type contribution requires skill: and evidence:');
    }
    lines.push(`skill: ${payload.skill.trim()}`);
    lines.push(`evidence: ${quote(payload.evidence.trim())}`);
  }

  const title = payload.title?.trim();
  const body = (title ? `# ${title}\n\n` : '') + payload.body.trim() + '\n';
  return {
    content: `---\n${lines.join('\n')}\n---\n${body}`,
    baseName: `${dayKey(now)}-${slugify(title || type)}`,
  };
}

export function writeVaultFile(vaultRoot, payload, now = Date.now()) {
  const { content, baseName } = buildVaultMarkdown(payload, now);
  let relPath = `${baseName}.md`;
  for (let i = 2; existsSync(join(vaultRoot, relPath)); i++) {
    relPath = `${baseName}-${i}.md`;
  }
  writeFileSync(join(vaultRoot, relPath), content);
  return { relPath };
}
