/** US states (plus DC and Puerto Rico): postal code → name, for the Visitors map. */
export const US_STATES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
  RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
  PR: 'Puerto Rico',
};

const BY_NAME = new Map(Object.entries(US_STATES).map(([code, name]) => [name.toLowerCase(), code]));

/**
 * A US state as { name, code }, from whatever the edge sent: Cloudflare sends
 * the name ('Oregon') and a code ('OR'), Vercel only the code.
 */
export function usState(region: string, code: string): { name: string; code: string } {
  const c = code.trim().toUpperCase().replace(/^US-/, '');
  if (US_STATES[c]) return { name: US_STATES[c]!, code: c };
  const r = region.trim();
  if (US_STATES[r.toUpperCase()]) return { name: US_STATES[r.toUpperCase()]!, code: r.toUpperCase() };
  const byName = BY_NAME.get(r.toLowerCase());
  return byName ? { name: US_STATES[byName]!, code: byName } : { name: r, code: c };
}
