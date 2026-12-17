import { z } from 'zod';

const TypeName = z.string().regex(/^[A-Z][A-Za-z0-9]*$/, 'Name in PascalCase erwartet');
const FieldName = z.string().regex(/^[a-z][A-Za-z0-9]*$/, 'Feldname in camelCase erwartet');
const JsonRecord = z.record(z.string(), z.json());

const Scenario = z.strictObject({
  given: z.record(TypeName, z.array(JsonRecord)).default({}),
  when: z.strictObject({
    operation: TypeName,
    as: z.string().min(1),
    input: JsonRecord.default({}),
  }),
  then: z.strictObject({
    rejected: z.boolean().default(false),
    error: z.string().optional(),
    unchanged: z.boolean().default(false),
    expect: z.array(z.string()).default([]),
  }),
});

export const SpecSourceSchema = z.strictObject({
  application: TypeName,
  version: z.string().min(1),
  entities: z.record(TypeName, z.record(z.string(), z.union([z.string(), z.boolean()]))),
  rules: z.record(TypeName, z.strictObject({ appliesTo: z.array(TypeName).min(1), text: z.string().min(1) })).default({}),
  operations: z.record(
    TypeName,
    z.strictObject({
      input: z.record(FieldName, z.union([z.string(), z.array(z.record(FieldName, z.string())).length(1)])).default({}),
      require: z.array(z.string()).default([]),
      effect: z.array(z.string()).min(1),
      emits: z.array(TypeName).default([]),
      returns: z.string().optional(),
    }),
  ),
  invariants: z.record(z.string().regex(/^[a-z][a-z0-9-]*$/, 'Invariantenname in kebab-case erwartet'), z.string()).default({}),
  policies: z.record(TypeName, z.strictObject({ roles: z.array(z.string().min(1)).min(1) })).default({}),
  scenarios: z.record(TypeName, Scenario).default({}),
  search: z.record(TypeName, z.array(FieldName).min(1)).default({}),
});

export type SpecSource = z.infer<typeof SpecSourceSchema>;
