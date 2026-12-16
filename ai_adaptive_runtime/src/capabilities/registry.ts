import { BUILTIN } from './builtin.ts';
import type { AnyCapability } from './types.ts';

export class CapabilityRegistry {
  readonly #capabilities = new Map<string, AnyCapability>();

  register(capability: AnyCapability): this {
    if (this.#capabilities.has(capability.name)) throw new Error(`Capability ${capability.name} ist bereits registriert`);
    this.#capabilities.set(capability.name, capability);
    return this;
  }

  get(name: string): AnyCapability | undefined {
    return this.#capabilities.get(name);
  }

  list(): AnyCapability[] {
    return [...this.#capabilities.values()];
  }
}

export function builtinCapabilities(): CapabilityRegistry {
  const registry = new CapabilityRegistry();
  for (const capability of BUILTIN) registry.register(capability);
  return registry;
}
