import type { Query, Schema } from 'mongoose';

/**
 * SRS §3.4 / CLAUDE.md §7: every query on a workspace-scoped collection must filter by
 * workspaceId. This plugin enforces that at runtime: a query without workspaceId throws before it
 * reaches MongoDB, so a forgotten scope fails loudly instead of leaking another tenant's data.
 *
 * The only bypass is the `unscopedAuthLookup` query option, exported as AUTH_LOOKUP_OPTIONS from
 * `src/auth/authLookups.ts`, which ESLint restricts to the auth module (deviation C13).
 */
export const UNSCOPED_AUTH_LOOKUP_OPTION = 'unscopedAuthLookup';

const QUERY_OPERATIONS = [
  'countDocuments',
  'deleteMany',
  'deleteOne',
  'distinct',
  'estimatedDocumentCount',
  'find',
  'findOne',
  'findOneAndDelete',
  'findOneAndReplace',
  'findOneAndUpdate',
  'replaceOne',
  'updateMany',
  'updateOne',
] as const;

export class UnscopedQueryError extends Error {
  constructor(modelName: string, operation: string) {
    super(
      `Unscoped ${operation} on ${modelName}: every query on a workspace-scoped collection must filter by workspaceId (SRS §3.4)`,
    );
    this.name = 'UnscopedQueryError';
  }
}

export function workspaceScopedPlugin(schema: Schema): void {
  schema.pre([...QUERY_OPERATIONS], function (this: Query<unknown, unknown>) {
    if (this.getOptions()[UNSCOPED_AUTH_LOOKUP_OPTION] === true) return;
    const filter = this.getFilter() as Record<string, unknown>;
    if (filter.workspaceId === undefined || filter.workspaceId === null) {
      // `op` (the operation name) exists on every Query at runtime but is not in the public types.
      const operation = (this as unknown as { op?: string }).op ?? 'query';
      throw new UnscopedQueryError(this.model.modelName, operation);
    }
  });
}
