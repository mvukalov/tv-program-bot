import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';

const StateSchema = z.object({
  ownerChatId: z.number().nullable().default(null),
  /** Starred programmes by Programme.id. */
  stars: z
    .record(
      z.string(),
      z.object({
        starredAt: z.number(),
        handled: z.record(z.string(), z.enum(['sent', 'skipped'])).default({}),
      }),
    )
    .default({}),
});

export type BotState = z.infer<typeof StateSchema>;

/** The whole state lives in one small JSON file, rewritten atomically on every change. */
export class StateStore {
  readonly state: BotState;

  constructor(private readonly path: string) {
    this.state = StateSchema.parse(existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {});
  }

  save(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.state, null, 2)}\n`);
    renameSync(tmp, this.path);
  }
}
