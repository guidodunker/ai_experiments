import type { ProviderFactory } from '../spi/types.ts';
import { sqliteProviderFactory } from './sqlite.ts';

export const defaultProviderFactories: Record<string, ProviderFactory> = {
  sqlite: sqliteProviderFactory,
};
