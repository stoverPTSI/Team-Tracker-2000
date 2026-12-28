/** Makes different spellings of a place name match: "Saint Petersburg" and "St. Petersburg" both give "st petersburg". */
export function placeKey(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
    .replace(/^(?:city|town|village) of /, '')
    .replace(/\bsaint\b/g, 'st').replace(/\bsainte\b/g, 'ste').replace(/\bmount\b/g, 'mt').replace(/\bfort\b/g, 'ft');
}
