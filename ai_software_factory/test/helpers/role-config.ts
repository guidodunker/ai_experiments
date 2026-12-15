import type { RoundRoleConfig } from '../../src/workflow/config.ts'

/** Rollenkonfiguration für Schritt-Tests. Passt auch dort, wo nur `RoleConfig` verlangt ist. */
export function testRole(name: string, maxRounds = 3): RoundRoleConfig {
  return {
    backend: 'openrouter',
    model: 'test-model',
    modelSource: 'defaults',
    maxTurns: 10,
    maxBudgetUsd: 0.5,
    maxRounds,
    promptPath: `src/agents/prompts/${name}.md`,
    instructions: `Anweisungen für ${name}`,
  }
}
