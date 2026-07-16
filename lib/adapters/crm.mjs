import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';

// crm adapter (spec §4.2): read-only connection to the wholesaling CRM.
// Config maps tables → skills; cursor = max rowid per table. The same scan
// also auto-fills the Outcomes scoreboard from the deals table (§2.5).
//
// config.crmMap:      [{ table, skill, tsColumn, idColumn?, where? }]
// config.crmOutcomes: [{ table, kind, tsColumn, idColumn?, valueColumn?, noteColumn? }]

export function createCrmAdapter(config, appDb) {
  const insertOutcome = appDb.prepare(
    `INSERT INTO outcomes (ts, kind, value, note, source) VALUES (?, ?, ?, ?, 'crm')`
  );

  return {
    id: 'crm',

    scan(cursor) {
      const events = [];
      const notes = [];
      const cursors = cursor ? JSON.parse(cursor) : {};
      if (!config.crmDbPath || !existsSync(config.crmDbPath)) {
        return { events, cursor: JSON.stringify(cursors), notes: ['crm db not configured or missing'] };
      }

      let crm;
      try {
        crm = new DatabaseSync(config.crmDbPath, { readOnly: true });
      } catch (err) {
        return { events, cursor: JSON.stringify(cursors), notes: [`crm open failed: ${err.message}`] };
      }

      for (const map of config.crmMap ?? []) {
        const idCol = map.idColumn ?? 'id';
        const key = `${map.table}`;
        const since = cursors[key] ?? 0;
        let rows;
        try {
          rows = crm.prepare(
            `SELECT ${idCol} AS id, ${map.tsColumn} AS ts FROM ${map.table}
             WHERE ${idCol} > ?${map.where ? ` AND (${map.where})` : ''} ORDER BY ${idCol}`
          ).all(since);
        } catch (err) {
          notes.push(`${map.table}: ${err.message.split('\n')[0]}`);
          continue;
        }
        for (const r of rows) {
          if (!r.ts) continue;
          events.push({
            adapterId: 'crm',
            skillId: map.skill,
            externalId: `${map.table}:${r.id}`,
            ts: r.ts,
            meta: { table: map.table, rowId: r.id },
          });
          if (r.id > (cursors[key] ?? 0)) cursors[key] = r.id;
        }
      }

      // Outcomes are recorded, never earned (§2.5) — no XP path here.
      for (const map of config.crmOutcomes ?? []) {
        const idCol = map.idColumn ?? 'id';
        const key = `outcome:${map.table}`;
        const since = cursors[key] ?? 0;
        let rows;
        try {
          rows = crm.prepare(
            `SELECT ${idCol} AS id, ${map.tsColumn} AS ts,
                    ${map.valueColumn ? map.valueColumn : 'NULL'} AS value,
                    ${map.noteColumn ? map.noteColumn : 'NULL'} AS note
             FROM ${map.table} WHERE ${idCol} > ? ORDER BY ${idCol}`
          ).all(since);
        } catch (err) {
          notes.push(`${map.table}: ${err.message.split('\n')[0]}`);
          continue;
        }
        for (const r of rows) {
          if (!r.ts) continue;
          insertOutcome.run(new Date(r.ts).toISOString(), map.kind, r.value, r.note == null ? null : String(r.note));
          if (r.id > (cursors[key] ?? 0)) cursors[key] = r.id;
        }
      }

      crm.close();
      return { events, cursor: JSON.stringify(cursors), notes };
    },
  };
}
