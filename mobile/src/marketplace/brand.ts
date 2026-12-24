const marks = new Map([
  ['golden-jewel','/brands/golden-jewel.svg'],
  ['canal-cafe','/brands/canal-cafe.svg'],
  ['nile-table','/brands/nile-table.svg'],
  ['cedar-grill','/brands/cedar-grill.svg'],
]);

export function brandLogo(slug?: string | null, remote?: string | null) {
  return remote && remote !== '/assets/golden-jewel.svg' && !remote.startsWith('https://demo.invalid/') ? remote : marks.get(slug ?? '');
}

export function switchScheme(dark: boolean) {
  return dark ? 'light' as const : 'dark' as const;
}
