/** Eigener Zeichensatz: 16er-Raster, 1,5 Strich, eckige Enden wie bei einer Gravur. */
const P: Record<string, string> = {
  search: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM10.4 10.4 14 14',
  plus: 'M8 3v10M3 8h10', close: 'M4 4l8 8M12 4l-8 8', chevron: 'M6 4l4 4-4 4', down: 'M4 6l4 4 4-4', up: 'M4 10l4-4 4 4', bottom: 'M4 4l4 4 4-4M4 12h8', keys: 'M1.5 4h13v8.5h-13zM4 6.8h.01M6.7 6.8h.01M9.3 6.8h.01M12 6.8h.01M5 9.8h6', dots: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  board: 'M2 3h12v10H2zM5.2 6.2h.01M8 6.2h.01M10.8 6.2h.01M5.2 9.8h.01M8 9.8h.01M10.8 9.8h.01',
  sidebar: 'M2 3h12v10H2zM6 3v10', split: 'M2 3h12v10H2zM8 3v10', terminal: 'M2 3h12v10H2zM4.5 6l2 2-2 2M8.5 10h3',
  agents: 'M8 2v12M2.8 5l10.4 6M13.2 5 2.8 11', assets: 'M2 3h12v10H2zM2 11l3.5-3.5L8 10l2.5-3L14 10.5M5.5 5.8h.01',
  apps: 'M2 3h12v10H2zM2 6h12M7 8l3 1.7L7 11.4z', sitebin: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2ZM2 8h12M8 2c2.4 2.2 2.4 9.8 0 12M8 2c-2.4 2.2-2.4 9.8 0 12',
  links: 'M6.5 9.5l3-3M7 4.5l1.3-1.3a3 3 0 0 1 4.4 4.4L11.4 9M9 11.5l-1.3 1.3a3 3 0 0 1-4.4-4.4L4.6 7',
  contacts: 'M8 2.5a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4ZM2.8 13.5c.4-2.7 2.4-4 5.2-4s4.8 1.3 5.2 4', meetings: 'M8 2a2 2 0 0 0-2 2v4a2 2 0 0 0 4 0V4a2 2 0 0 0-2-2ZM3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2',
  files: 'M3.5 2.5v9.5H7M3.5 6H7M7 4.2h6.5v3.4H7zM7 10.2h6.5v3.4H7z', source: 'M5 4.5 1.8 8 5 11.5M11 4.5 14.2 8 11 11.5M9.2 3 6.8 13', wrap: 'M2 3.5h12M2 8h9.5a2.2 2.2 0 0 1 0 4.4H8M9.8 10.6 8 12.4l1.8 1.8M2 12.4h2.5',
  plans: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2ZM8 4.8V8l2.4 1.6',
  back: 'M10 3 5 8l5 5', forward: 'M6 3l5 5-5 5', reload: 'M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5', external: 'M9 3h4v4M13 3 7.5 8.5M11 9.5V13H3V5h3.5',
  copy: 'M6 6h7v7H6zM10 6V3H3v7h3', star: 'M8 2.2l1.7 3.7 4 .5-3 2.7.8 4L8 11.1l-3.5 2 .8-4-3-2.7 4-.5z', trash: 'M3 4.5h10M6 4.5V3h4v1.5M4.2 4.5 5 13.5h6l.8-9',
  eye: 'M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8ZM8 6.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Z', lock: 'M3.5 7h9v6.5h-9zM5.5 7V5a2.5 2.5 0 0 1 5 0v2',
  park: 'M3 2.5v11M3 3h8.5L9.5 6l2 3H3', gear: 'M8 5.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4ZM8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6 5 5M11 11l1.4 1.4M12.4 3.6 11 5M5 11l-1.4 1.4',
  cube: 'M8 1.8 13.5 5v6L8 14.2 2.5 11V5zM2.5 5 8 8.2 13.5 5M8 8.2v6',
  doc: 'M4 2h5l3 3v9H4zM9 2v3h3', folder: 'M2 4h4l1.5 1.5H14V13H2z', pen: 'M3 13l.7-3L11 2.8l2.2 2.2L6 12.3z', send: 'M8 13V3M4 7l4-4 4 4', stop: 'M4.5 4.5h7v7h-7z', flag: 'M4 2v12M4 3h8l-2 2.5L12 8H4',
  wide: 'M1.5 3.5h13v9h-13z', tablet: 'M3.5 2h9v12h-9zM7.2 11.8h1.6', phone: 'M5 2h6v12H5zM7.6 11.8h.8', rotate: 'M2.5 5.5h5V14h-5zM7.5 2.5H10a3 3 0 0 1 3 3v4M10.8 7.6 13 9.8l2.2-2.2',
  camera: 'M2 5h3l1-1.5h4L11 5h3v8H2zM8 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z', region: 'M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3M5.5 6.5h5v3h-5z', bring: 'M9.5 3H13v10H9.5M2.5 8h7M7 5.5 9.5 8 7 10.5',
  connect: 'M1.2 5.2h3.3v5.6H1.2zM11.5 5.2h3.3v5.6h-3.3zM5.4 8h5.2',
  chart: 'M2 13.5h12M4 11V8M8 11V3M12 11V6',
  give: 'M2.5 9v4.5h11V9M8 2.5V10M5 7l3 3 3-3', video: 'M2 4h8.5v8H2zM10.5 7 14 5v6l-3.5-2', sound: 'M3 6v4M6 4v8M9 2.5v11M12 5.5v5', play: 'M5 3l8 5-8 5z', pause: 'M5 3v10M11 3v10', keep: 'M8 14V9M4.5 9h7L10 6.5V2.5H6v4z', check: 'M3 8.5 6.5 12 13 4.5',
};
export type IconName = keyof typeof P;
export function Icon({ n, size = 16, fill }: { n: string; size?: number; fill?: boolean }) {
  const dots = n === 'dots';
  return <svg className="ico" width={size} height={size} viewBox="0 0 16 16" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={dots ? 2.4 : 1.5} strokeLinecap={dots || n === 'board' ? 'round' : 'square'} strokeLinejoin="miter" aria-hidden="true"><path d={P[n]} /></svg>;
}
