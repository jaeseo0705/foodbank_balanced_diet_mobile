// Public holidays that fall on weekdays (substitute holidays and election days included).
// Weekends are handled separately. Source: 우주항공청 월력요항 (2026, 2027) and 「관공서의 공휴일에 관한 규정」.
// 2028 is worked out in advance from the rules and must be checked against its 월력요항 (published mid-2027).
// Add each new year here; a missing year is treated as having weekend days off only.
export const publicHolidays = new Set([
  // 2026
  '2026-01-01', '2026-02-16', '2026-02-17', '2026-02-18', '2026-03-02', '2026-05-01', '2026-05-05', '2026-05-25',
  '2026-06-03', '2026-07-17', '2026-08-17', '2026-09-24', '2026-09-25', '2026-10-05', '2026-10-09', '2026-12-25',
  // 2027
  '2027-01-01', '2027-02-08', '2027-02-09', '2027-03-01', '2027-05-03', '2027-05-05', '2027-05-13', '2027-07-19',
  '2027-08-16', '2027-09-14', '2027-09-15', '2027-09-16', '2027-10-04', '2027-10-11', '2027-12-27',
  // 2028 (provisional)
  '2028-01-25', '2028-01-26', '2028-01-27', '2028-03-01', '2028-04-12', '2028-05-01', '2028-05-02', '2028-05-05',
  '2028-06-06', '2028-07-17', '2028-08-15', '2028-10-02', '2028-10-03', '2028-10-04', '2028-10-05', '2028-10-09', '2028-12-25',
]);
/** Saturday, Sunday or a public holiday: no distribution that day. */
export function isDayOff(date: string): boolean {
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(time) && ([0, 6].includes(new Date(time).getUTCDay()) || publicHolidays.has(date));
}
