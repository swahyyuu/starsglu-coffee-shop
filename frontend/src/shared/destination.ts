/** Display labels for order destinations (`T01`–`T20` tables plus `COUNTER` / `TAKE_AWAY`). */
const DESTINATION_LABELS: Record<string, string> = {
  COUNTER: 'Counter',
  TAKE_AWAY: 'Take Away',
};

export function formatDestination(tableCode: string): string {
  return DESTINATION_LABELS[tableCode] ?? tableCode;
}

export function isTableDestination(tableCode: string): boolean {
  return !(tableCode in DESTINATION_LABELS);
}
