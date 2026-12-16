import { readFileSync } from 'node:fs';

export const SPEC_V1 = readFileSync(new URL('../../usecases/order-management/spec-v1.yaml', import.meta.url), 'utf8');
