export function numbered(items: string[]): string {
  return items.map((item, i) => `${i + 1}. ${item.trim()}`).join('\n')
}
